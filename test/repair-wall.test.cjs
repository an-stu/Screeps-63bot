/**
 * 修 rampart 必须先看**本房**能量够不够（用户 2026-10-13）。
 *
 * 原来 `getRepairWorkerLimit` 里唯一的能量判据是 `energy < 1000000` ⇒ **只把编制降到 1**，
 * 于是「storage 只有几万」的房照样永远保留一只修墙 worker。修墙是纯消耗
 *（1 能量换 100 血，RCL8 满血 3 亿 ⇒ 单墙约 300 万能量，是一房 storage 的几十倍），
 * 所以能量不足时应该**一只都不派**。
 *
 * 2026-11-07 语义收窄（用户：「阈值控制生产而不是动作，要么别 spawn 要么正常工作」）：
 * 能量闸只管**生产侧**（needBuildWall 出兵 / getRepairWorkerLimit 编制）；
 * **动作侧**（needBuildWallWorkerFree，把空闲 worker 派去修墙）不再看能量 ——
 * 已出生的 worker 只看「墙是否低于目标」，storage 中途跌穿 10 万也不打断
 * （否则就是 E41S23 那种出生时修得起、干到一半闸关了 ⇒ 原地站桩的挂机循环）。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "modules/station_defense.js"), "utf8");

// lodash 的数组扩展在游戏里由全局加载提供，宿主 realm 也要有（源码用了 .head()）
if (!Array.prototype.head) {
    Object.defineProperty(Array.prototype, "head", {
        value: function () { return this.length ? this[0] : undefined; },
        enumerable: false, configurable: true, writable: true,
    });
}

function load({ storage = undefined, wallHits = undefined, marketSettings = {}, shard = "shard3" } = {}) {
    const wall = wallHits === undefined ? null : { id: "wall1", hits: wallHits };
    const ctx = {
        console: { log() {} },
        Creep: function () {},
        STRUCTURE_RAMPART: "rampart",
        STRUCTURE_WALL: "constructedWall",
        FIND_MY_STRUCTURES: 105,
        FIND_HOSTILE_CREEPS: 106,
        ATTACK: "attack",
        RANGED_ATTACK: "ranged_attack",
        RESOURCE_ENERGY: "energy",
        ERR_NOT_IN_RANGE: -9,
        ERR_NO_PATH: -2,
        RoomPosition: function (x, y, roomName) {
            this.x = x; this.y = y; this.roomName = roomName;
            this.getRangeTo = t => {
                let o = t.pos || t;
                return Math.max(Math.abs(this.x - o.x), Math.abs(this.y - o.y));
            };
            this.isEqualTo = t => {
                let o = t.pos || t;
                return this.x === o.x && this.y === o.y && this.roomName === o.roomName;
            };
        },
        Game: {
            time: 1000, cpu: { bucket: 10000 },
            shard: { name: shard },
            getObjectById: id => (id === "wall1" ? wall : null),
        },
        Memory: { marketSettings, rooms: {} },
        UtilsTask: {task: (target, taskName) => ({taskName, id: target.id})},
        global: null,
    };
    // 与线上一致：shard3 = isSaveCpu（20 CPU 口径），shard2 不是
    ctx.isSaveCpu = shard === "shard3";
    ctx.global = ctx;
    if(ctx.Game.shard?.name==="shard2")ctx.Memory.fortresses={W31N51:require("./fortress-fixture.cjs").fortress};
    vm.runInNewContext(src, ctx, { filename: "station_defense.js" });
    ctx.wall = wall;
    return ctx;
}

function makeRoom(ctx, { name = "E53S21", level = 8, storageEnergy = 50000, hasStorage = true } = {}) {
    return {
        name, level, memory: {},
        storage: hasStorage ? { store: { energy: storageEnergy } } : undefined,
        getHostileCreeps: () => [],
    };
}

{
    const ctx = load();
    const S = ctx.StationDefense;

    // ① 门槛：只看本房 storage
    assert.equal(S.repairWallAffordable(makeRoom(ctx, { storageEnergy: 200000 })), true,
        "storage 20 万 → 养得起");
    assert.equal(S.repairWallAffordable(makeRoom(ctx, { storageEnergy: 50000 })), false,
        "storage 5 万 → 养不起（原来照样派 1 只）");
    assert.equal(S.repairWallAffordable(makeRoom(ctx, { storageEnergy: 99999 })), false, "差一点也不行");
    assert.equal(S.repairWallAffordable(makeRoom(ctx, { hasStorage: false })), false,
        "还没起 storage 的房：先发展经济");
    assert.equal(S.repairWallAffordable(undefined), false, "拿不到房间不能炸");

    // ② 阈值可覆盖
    const ctx2 = load({ marketSettings: { repairWallEnergyFloor: 1000 } });
    assert.equal(ctx2.StationDefense.repairWallAffordable(makeRoom(ctx2, { storageEnergy: 5000 })), true,
        "Memory.marketSettings.repairWallEnergyFloor 可覆盖");
}

{
    // ③ getRepairWorkerLimit：能量不足 → **0**（workerManager 那条出兵路径就此断开）
    const ctx = load();
    const S = ctx.StationDefense;
    S.needRepairWallMap["E53S21"] = ["wall1"];
    const poor = makeRoom(ctx, { name: "E53S21", storageEnergy: 46019 });
    assert.equal(S.getRepairWorkerLimit(poor), 0,
        "storage 4.6 万（实测 E53S21）→ 一只都不派");

    // ④ 能量够时维持原行为：storage < 100 万 → 1 只
    const rich = makeRoom(ctx, { name: "E53S21", storageEnergy: 200000 });
    assert.equal(S.getRepairWorkerLimit(rich), 1, "能量够但不到 100 万 → 仍然 1 只");

    // ⑤ storage ≥ 100 万且墙只有目标 60% 以下 → 2 只
    const ctx3 = load({ wallHits: 100000000 });   // RCL8 目标 3 亿，10 亿血 = 目标 33%
    const S3 = ctx3.StationDefense;
    S3.needRepairWallMap["E53S21"] = ["wall1"];
    const veryRich = makeRoom(ctx3, { storageEnergy: 2000000 });
    assert.equal(S3.getRepairWorkerLimit(veryRich), 2, "storage ≥100 万且墙远低于目标 → 2 只");
}

{
    // ⑤b 用户 2026-12-17：能量过多 → RCL8 满级房多修墙。shard2 按 storage 分档
    // （≥15 万 2 只、≥25 万 3 只、≥40 万 4 只）；shard3/isSaveCpu 维持原口径不加人。
    const tiers = load({ wallHits: 100000000, shard: "shard2" });
    const T = tiers.StationDefense;
    T.needRepairWallMap["E53S21"] = ["wall1"];
    const at = e => makeRoom(tiers, { name: "E53S21", storageEnergy: e });
    assert.equal(T.getRepairWorkerLimit(at(149999)), 1, "15 万以下仍是 1 只");
    assert.equal(T.getRepairWorkerLimit(at(150000)), 2, "15 万 → 2 只");
    assert.equal(T.getRepairWorkerLimit(at(250000)), 3, "25 万 → 3 只");
    assert.equal(T.getRepairWorkerLimit(at(400000)), 4, "40 万 → 4 只");

    const s3 = load({ wallHits: 100000000, shard: "shard3" });
    s3.StationDefense.needRepairWallMap["E53S21"] = ["wall1"];
    assert.equal(s3.StationDefense.getRepairWorkerLimit(makeRoom(s3, { name: "E53S21", storageEnergy: 500000 })), 1,
        "shard3（isSaveCpu）不按能量分档加人（20 CPU 维持原口径）");
}

{
    // ⑥ 两个入口的**分工**（2026-11-07 语义）：
    //    needBuildWall（生产侧）保留能量闸 —— 穷房不许开启修墙战役；
    //    needBuildWallWorkerFree（动作侧）**不设能量闸** —— 已出生的 worker 只看
    //    「墙是否低于目标」，穷房也不能把它拦下来（否则就是 E41S23 的站桩循环）。
    const ctx = load({ wallHits: 100000000 });     // 墙远低于 RCL8 目标 3 亿
    const S = ctx.StationDefense;
    S.needRepairWallMap["E53S21"] = ["wall1"];

    const poor = makeRoom(ctx, { name: "E53S21", storageEnergy: 46019 });
    assert.equal(S.getRepairWorkerLimit(poor), 0, "穷房编制 0（生产闸）");
    assert.equal(S.needBuildWall(poor), false, "穷房：不该出兵修墙（生产闸）");
    assert.equal(S.needBuildWallWorkerFree(poor), true,
        "穷房：已出生的 worker 照常派去修墙（动作不受阈值控制，否则干到一半闸关 ⇒ 站桩）");

    const rich = makeRoom(ctx, { name: "E53S21", storageEnergy: 500000 });
    assert.equal(S.needBuildWall(rich), true, "有钱的房墙有缺口 → 照常修");
    assert.equal(S.needBuildWallWorkerFree(rich), true, "有钱的房照常派空闲 worker");
}

{
    // ⑦ 调用点仍在（只测 helper 抓不到「helper 在、但没人调」）
    const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
    assert.ok(/if \(!pro\.repairWallAffordable\(room\)\) return 0;/.test(codeOnly),
        "getRepairWorkerLimit 必须先过能量闸");
    assert.equal((codeOnly.match(/if \(!pro\.repairWallAffordable\(room\)\) return false;/g) || []).length, 1,
        "只有生产侧 needBuildWall 挂能量闸；动作侧 needBuildWallWorkerFree 必须无闸（2026-11-07）");
    // 动作侧必须保留「墙低于目标」判据本身（不能把动作闸整个删成 true）
    const fn = codeOnly.slice(codeOnly.indexOf("needBuildWallWorkerFree(room)"),
        codeOnly.indexOf("generatorRepairTask(room, creep)"));
    // 2026-12-04：缺口判断走 firstWallNeedingRepair（每墙目标 = RCL 目标 + 该墙
    // 核弹伤害）；动作侧判据不变。
    assert.ok(fn.includes("firstWallNeedingRepair"), "needBuildWallWorkerFree 仍要判断墙缺口（每墙目标）");
    assert.ok(!fn.includes("repairWallAffordable"), "needBuildWallWorkerFree 不得再挂能量闸");
}

// ⑧ 特殊防守房 shard2/W31N51：RCL6 目标 29M、能量闸放宽、允许 boost；
//    2026-12-03 起不再给特殊编制（修墙/worker/upgrader 数量走普通公式）。
{
    const ctx = load({ shard: "shard2", wallHits: 160000 });
    const S = ctx.StationDefense;
    S.needRepairWallMap["W31N51"] = ["wall1"];
    const room = makeRoom(ctx, { name: "W31N51", level: 6, storageEnergy: 86401 });
    assert.equal(S.wallHitsTarget(room), 29000000, "W31N51 RCL6 rampart 目标 29M");
    assert.equal(S.repairWallAffordable(room), true, "特殊房能量闸放宽到 3 万");
    assert.equal(S.getRepairWorkerLimit(room), 2, "特殊房不再特批编制：缺口大按普通公式 2 只");
    assert.equal(S.repairWorkerBoost(room), true, "特殊房允许 worker boost");
    assert.equal(S.minUpgraderCount(room), 0, "特殊房不再强制 upgrader 数量");
    assert.equal(S.minUpgraderCount(makeRoom(ctx, {name: "E53S21", level: 6, storageEnergy: 86401})), 0,
        "普通房不强制 upgrader 数量");
    assert.equal(S.needBuildWall(room), true);
    assert.equal(S.needBuildWallWorkerFree(room), true);

    const poor = makeRoom(ctx, { name: "W31N51", level: 6, storageEnergy: 29000 });
    assert.equal(S.repairWallAffordable(poor), false, "低于特殊房 3 万门槛仍不派");
    assert.equal(S.getRepairWorkerLimit(poor), 0);

    const normal = makeRoom(ctx, { name: "E53S21", level: 6, storageEnergy: 86401 });
    assert.equal(S.wallHitsTarget(normal), 500000, "普通房 RCL6 仍是 50 万");
    assert.equal(S.repairWallAffordable(normal), false, "普通房仍按 10 万能量闸");

    const s3 = load({ shard: "shard3", wallHits: 160000 });
    s3.StationDefense.needRepairWallMap["W31N51"] = ["wall1"];
    const shard3Room = makeRoom(s3, { name: "W31N51", level: 6, storageEnergy: 86401 });
    assert.equal(s3.StationDefense.wallHitsTarget(shard3Room), 500000,
        "特殊防守只作用于 shard2，不能误伤 shard3 同名房");
    assert.equal(s3.StationDefense.minUpgraderCount(shard3Room), 0,
        "shard3 同名房不启用 3 upgrader 特殊编制");
    assert.equal(s3.StationDefense.repairTargetForWall(shard3Room, {pos: {x: 36, y: 31}}), 500000,
        "同一坐标在 shard3 不增加外墙目标");

    assert.equal(S.wallHitsTarget(makeRoom(ctx, { name: "W31N51", level: 7 })), 29000000,
        "RCL7 不回落");
    assert.equal(S.wallHitsTarget(makeRoom(ctx, { name: "W31N51", level: 8 })), 150000000,
        "RCL8 默认 150M 更高，保持 150M");
}

// ⑧b 修墙目标分配：允许同修一面墙（用户 2026-12-03），各自记忆固定目标。
{
    const ctx = load({shard: "shard2"});
    const S = ctx.StationDefense;
    const walls = {
        w1: {id: "w1", hits: 100, hitsMax: 30000000},
        w2: {id: "w2", hits: 200, hitsMax: 30000000},
    };
    ctx.Game.getObjectById = id => walls[id] || null;
    const c1 = {name: "a", memory: {}, store: {energy: 100}};
    const c2 = {name: "b", memory: {}, store: {energy: 100}};
    const c3 = {name: "c", memory: {}, store: {energy: 100}};
    const room = {
        name: "W31N51", level: 6,
        storage: {store: {energy: 60000}},
        creeps: () => [c1, c2, c3],
    };
    S.needRepairWallMap["W31N51"] = ["w1", "w2"];
    const t1 = S.generatorRepairTask(room, c1);
    const t2 = S.generatorRepairTask(room, c2);
    const t3 = S.generatorRepairTask(room, c3);
    assert.equal(t1.length, 1);
    assert.equal(t2.length, 1);
    assert.equal(t3.length, 1);
    assert.equal(t1[0].id, "w1");
    assert.equal(t2[0].id, "w1", "允许重复修同一面 rampart（不再按名字序拆散）");
    assert.equal(t3[0].id, "w1", "第三只也可以加入同一面墙");
    assert.equal(c1.memory.repairWallTarget, "w1");
    assert.equal(c2.memory.repairWallTarget, "w1");
}

// ⑧c 已有 repairWall 任务撞同一面墙：保留各自目标，不再改派/等待。
{
    const ctx = load({shard: "shard2"});
    const S = ctx.StationDefense;
    const p = (x, y) => new ctx.RoomPosition(x, y, "W31N51");
    const w1 = {id: "w1", structureType: "rampart", hits: 100, hitsMax: 30000000, pos: p(35, 31)};
    const w2 = {id: "w2", structureType: "rampart", hits: 200, hitsMax: 30000000, pos: p(36, 31)};
    ctx.Game.getObjectById = id => ({w1, w2}[id] || null);
    const t1 = {taskName: "repairWall", id: "w1", x: 35, y: 31};
    const t2 = {taskName: "repairWall", id: "w1", x: 35, y: 31};
    const c1 = {name: "a", room: null, memory: {tasks: [t1]}};
    const c2 = {name: "b", room: null, memory: {tasks: [t2]}};
    const room = {
        name: "W31N51", level: 6, storage: {store: {energy: 60000}},
        creeps: () => [c1, c2],
    };
    c1.room = room;
    c2.room = room;
    S.needRepairWallMap["W31N51"] = ["w1", "w2"];
    assert.equal(S.repairWallClaim(c1, t1), true, "保留原目标");
    assert.equal(S.repairWallClaim(c2, t2), true, "同墙第二只也保留原目标（允许重复）");
    assert.equal(t2.id, "w1", "不再改派到别的墙（改派是反复横跳的根因）");
    assert.equal(t2.x, 35);
    const t3 = {taskName: "repairWall", id: "w1", x: 35, y: 31};
    c2.memory.tasks = [t3];
    S.needRepairWallMap["W31N51"] = ["w1"];
    assert.equal(S.repairWallClaim(c2, t3), true, "只剩一面墙也允许继续修");
}

// ⑨ 修墙站位在主房侧（用户 2026-11-30 W31N51）：从北侧绕到 rampart 的
//    worker 不能再停在墙外修；要走到 storage/controller 一侧、range≤3 的格子。
{
    const ctx = load();
    const S = ctx.StationDefense;
    const p = (x, y) => new ctx.RoomPosition(x, y, "W31N51");
    const base = {pos: p(38, 37)};
    const room = {name: "W31N51", storage: base};
    const obj = {id: "r1", structureType: "rampart", room, pos: p(45, 28)};
    const outside = {pos: p(46, 26), memory: {}};
    const stand = S.repairWallApproachPos(outside, obj);
    assert.ok(stand, "墙外方向的 worker 必须得到一个主房侧站位");
    assert.ok(stand.getRangeTo(obj.pos) <= 3, "站位必须在 repair 范围 3 内");
    assert.ok(stand.getRangeTo(base.pos) < obj.pos.getRangeTo(base.pos),
        "站位必须比 rampart 更靠近主房（不能停在墙外）");
    assert.deepEqual(outside.memory.repairWallStand && {
        x: outside.memory.repairWallStand.x, y: outside.memory.repairWallStand.y,
    }, {x: stand.x, y: stand.y}, "站位应缓存，避免每 tick 扫 7×7");

    assert.equal(S.repairWallApproachPos({pos: p(44, 31), memory: {}}, obj), null,
        "已经在主房一侧（range 内）不折腾");
    assert.equal(S.repairWallApproachPos({pos: p(46, 26), memory: {}},
        {id: "road1", structureType: "road", room, pos: p(45, 28)}), null,
        "道路维修不受修墙侧位逻辑影响");

    // 同墙多工：站位要错开（用户 2026-12-03），只有没空位时才共用
    const a = {pos: p(46, 26), memory: {}};
    const b = {pos: p(47, 26), memory: {}};
    const crowded = {name: "W31N51", storage: base, creeps: () => [a, b]};
    const wall = {id: "r2", structureType: "rampart", room: crowded, pos: p(45, 28)};
    const sa = S.repairWallApproachPos(a, wall);
    const sb = S.repairWallApproachPos(b, wall);
    if (sa && sb && sa.x === sb.x && sa.y === sb.y) {
        // 若第一只的缓存 key 不同（复用旧 rampart），重新按同一面墙各选一次
        a.memory = {}; b.memory = {};
        const sa2 = S.repairWallApproachPos(a, wall);
        const sb2 = S.repairWallApproachPos(b, wall);
        assert.ok(sa2 && sb2);
        assert.notEqual(sa2.x + ":" + sa2.y, sb2.x + ":" + sb2.y,
            "同一面 rampart 的两只 worker 必须分到不同工作格");
    }
    assert.ok(sa && sb);
    assert.notEqual(sa.x + ":" + sa.y, sb.x + ":" + sb.y,
        "同一面 rampart 的两只 worker 必须分到不同工作格");
}

// ⑩ 警戒期间的 repairWall 任务必须实际 moveTo 一个区内核心侧 stand；
//    旧 memory 中的墙外缓存坐标不可直接复用，且不能回退到普通 range:3。
{
    const ctx = load({ shard: "shard2" });
    const S = ctx.StationDefense;
    const p = (x, y) => new ctx.RoomPosition(x, y, "W31N51");
    const base = {pos: p(38, 37), store: {energy: 60000}};
    const armed = {getActiveBodyparts: type => type === "attack" ? 1 : 0};
    const room = {
        name: "W31N51", my: true, memory: {}, storage: base,
        getHostileCreeps: () => [armed],
    };
    const wall = {id: "r1", structureType: "rampart", room, pos: p(45, 28), hits: 100, hitsMax: 30000000};
    ctx.Game.rooms = {W31N51: room};
    ctx.Memory.rooms.W31N51 = room.memory;
    const creep = {
        memory: {role: "worker", roomName: "W31N51", repairWallStand: {key: "r1", x: 46, y: 27}},
        room, pos: p(46, 26), store: {energy: 100}, ticksToLive: 100,
        lastTaskObj: () => wall,
        repair: () => ctx.ERR_NOT_IN_RANGE,
        moveToCalls: [],
        moveTo(target, options) { this.moveToCalls.push({target, options}); return 0; },
    };
    ctx.Creep.prototype.repairWall.call(creep);
    assert.equal(creep.moveToCalls.length, 1, "本 tick 只发一个内侧站位移动意图");
    const intent = creep.moveToCalls[0];
    assert.ok(S.inSafeZone(room, intent.target), "真实 moveTo 目标必须在安全区内");
    assert.ok(intent.target.getRangeTo(base.pos) < wall.pos.getRangeTo(base.pos),
        "真实 moveTo 目标必须在 storage 一侧");
    assert.equal(intent.options.range, 0, "按所选内侧格子走，而非只按 rampart range=3");
    assert.equal(creep.memory.repairWallStand.x, intent.target.x,
        "墙外 cached stand 要替换成安全区内侧坐标");
}

// An in-progress trip must yield immediately to a higher-priority wall and
// must not keep spending energy on a perimeter tile already at 39M.
{
    const ctx = load({shard: "shard2"});
    const room = makeRoom(ctx, {name: "W31N51", level: 7});
    const pos = (x, y) => new ctx.RoomPosition(x, y, room.name);
    const walls = {
        interior: {id: "interior", structureType: "rampart", pos: pos(38, 37), hits: 12_000_000, hitsMax: 100_000_000},
        outer: {id: "outer", structureType: "rampart", pos: pos(36, 31), hits: 30_000_000, hitsMax: 100_000_000},
        road: {id: "road", structureType: "road", pos: pos(37, 34), hits: 500, hitsMax: 5_000},
    };
    ctx.Game.getObjectById = id => walls[id];
    ctx.StationDefense.needRepairWallMap[room.name] = ["interior", "outer"];
    ctx.StationDefense.repairWallApproachPos = () => null;
    const task = {taskName: "repairWall", roomName: room.name, id: "interior", x: 38, y: 37};
    let currentTask = {taskName: "repairWall", roomName: room.name, id: "road"};
    const repairs = [];
    const creep = {room, memory: {}, store: {energy: 100},
        lastTask: () => currentTask, lastTaskObj: () => walls[currentTask.id],
        repair: wall => repairs.push(wall.id), popTask() { this.popped = true; }};
    ctx.Creep.prototype.repairWall.call(creep);
    assert.deepEqual(repairs, ["road"],
        "cleanBuild 复用 repairWall 修路，不能截走道路维修");
    repairs.length = 0;
    currentTask = task;
    ctx.Creep.prototype.repairWall.call(creep);
    assert.equal(task.id, "outer", "旧的内墙任务切到外墙");
    assert.deepEqual([task.x, task.y], [36, 31], "任务缓存坐标也要随目标更新");
    assert.deepEqual(repairs, ["outer"]);
    room.memory = {safeRecovery:true};
    walls.interior.hits = 5400;
    ctx.Creep.prototype.repairWall.call(creep);
    assert.equal(task.id, "interior", "fragile cover preempts a pinned outer repair after construction");
    assert.equal(repairs.pop(), "interior");
    walls.interior.hits = 20000;
    ctx.Creep.prototype.repairWall.call(creep);
    assert.equal(repairs.pop(), "outer", "return to perimeter at the safety floor");
    room.memory.safeRecovery = false;
    walls.interior.hits = 5400;
    ctx.Creep.prototype.repairWall.call(creep);
    assert.equal(repairs.pop(), "outer", "ordinary priorities remain unchanged");
    walls.interior.hits = 12_000_000;
    walls.outer.hits = 39_000_000;
    ctx.Creep.prototype.repairWall.call(creep);
    assert.deepEqual(repairs, ["outer", "interior"], "外墙达标后恢复内墙任务");
    walls.interior.hits = 29_000_000;
    ctx.Creep.prototype.repairWall.call(creep);
    assert.equal(creep.popped, true, "所有目标达到计划值即结束，不一路修到 hitsMax");
    assert.deepEqual(repairs, ["outer", "interior"]);
}

console.log("rampart repair energy-floor checks passed");

// Keep a stable destination across the storage-distance contour.
{
    const ctx = load();
    const pos = (x,y) => new ctx.RoomPosition(x,y,"E53S21");
    const room = {name:"E53S21",storage:{pos:pos(6,14)}};
    const wall = {id:"wall",structureType:"rampart",room,pos:pos(18,26)};
    const worker = {room, memory:{repairWallStand:{key:"wall",x:15,y:23}}};
    for (const y of [26,25,24]) {
        worker.pos = pos(11,y);
        const stand = ctx.StationDefense.repairWallApproachPos(worker,wall);
        assert.deepEqual([stand?.x,stand?.y],[15,23]);
    }
    worker.pos = pos(15,23);
    assert.equal(ctx.StationDefense.repairWallApproachPos(worker,wall),null);
}
