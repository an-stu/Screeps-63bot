/**
 * 外矿搬运「单侧死锁」：一个矿点容器顶格压死 keeper，另一个矿点正常循环，
 * 而车永远只服务后者（2026-11-15 12:xx 实测 W26N59）。
 *
 * 现场（连续 3 次采样，跨度 445 tick）：
 *   · 矿点 (29,4)  容器 **2000/2000 一直满**、keeper 满仓站桩、源从 2,680 回满 3,000
 *     ⇒ 那面源 100% 空转；
 *   · 矿点 (27,29) 容器 440 → 1,082 正常循环，车（1,600 容量）往返这一侧。
 *
 * 根因：`harvestEnergyOuterCarry` 的动态改绑（0.78.225）只写了**一个方向**——
 * `storeEmpty()` 那一刻，若「本矿点容器 < 400 而别的矿点 ≥ 800」才改绑。
 * 而这只车的静态绑定是 (27,29)，它每次空手时 (27,29) 都已经 ≥ 400
 * ⇒ 那条分支结构上不可达，(29,4) 的 2,000 永远没人搬。
 * 反方向（「别的矿点顶格了、keeper 被容器顶死」）从来没有判据。
 *
 * 修法：把触发条件做成双向，并保留原有语义：
 *   ① 本矿点 < 400  ⇒ 阈值仍是 800（原行为，一个字节都不变）；
 *   ② 本矿点 ≥ 400 但别的矿点 ≥ 1900（容器 2,000 的 95%）⇒ 才改绑到顶格那一侧，
 *      且要求明显更满（≥ 本矿点 +200），防止两个都接近顶格时来回倒腾。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "modules", "station_sources.js"), "utf8");

function load() {
    const ctx = {
        console,
        Memory: { rooms: {}, creeps: {}, flags: {}, marketSettings: {} },
        Game: {
            time: 1000, rooms: {}, creeps: {}, flags: {}, powerCreeps: {},
            cpu: { bucket: 10000, limit: 20, getUsed: () => 0 },
            shard: { name: "shard3" }, map: {}, constructionSites: {},
            getObjectById: id => (ctx.__objs && ctx.__objs[id]) || null,
        },
        Creep: function () {}, Room: function () {}, RoomPosition: function () {},
        PathFinder: { search: () => ({ path: [] }) },
        MemorySegment: {},
        Utils: {}, UtilsTask: {}, StationCarry: {}, StationHive: {}, StationLab: {},
        StationFactory: {}, StationWork: {}, StationTower: {}, StationMineral: {},
        StationUpgrade: {}, ManagerCreeps: {}, ManagerFlags: {}, StrategyPowerBank: {},
        StrategyOuterHarvest: {}, StrategyHighLevel: {}, HelperVisual: {},
        HelperCpuUsed: { start: () => 0, end: () => 0 },
        isCpuFeatureEnabled: () => true, isSaveCpu: false, MIN_CPU: false,
        __objs: {},
    };
    const C = {
        OK: 0, ERR_FULL: -8, ERR_NOT_ENOUGH_RESOURCES: -6, ERR_TIRED: -11,
        CARRY_CAPACITY: 50,
        RESOURCE_ENERGY: "energy", RESOURCE_POWER: "power",
        STRUCTURE_CONTAINER: "container", STRUCTURE_ROAD: "road", STRUCTURE_LINK: "link",
        STRUCTURE_STORAGE: "storage", STRUCTURE_LAB: "lab", STRUCTURE_SPAWN: "spawn",
        STRUCTURE_TERMINAL: "terminal", STRUCTURE_TOWER: "tower",
        STRUCTURE_EXTRACTOR: "extractor", STRUCTURE_NUKER: "nuker",
        STRUCTURE_OBSERVER: "observer", STRUCTURE_POWER_SPAWN: "powerSpawn",
        STRUCTURE_FACTORY: "factory", STRUCTURE_WALL: "constructedWall",
        STRUCTURE_RAMPART: "rampart", STRUCTURE_EXTENSION: "extension",
        STRUCTURE_INVADER_CORE: "invaderCore",
        WORK: "work", CARRY: "carry", MOVE: "move", ATTACK: "attack", HEAL: "heal",
        RANGED_ATTACK: "ranged_attack", TOUGH: "tough", CLAIM: "claim",
        TERRAIN_MASK_WALL: 1,
    };
    Object.assign(ctx, C);
    ctx.FIND_STRUCTURES = 101; ctx.FIND_MY_STRUCTURES = 111; ctx.FIND_SOURCES = 105;
    ctx.FIND_CREEPS = 102; ctx.FIND_HOSTILE_CREEPS = 103; ctx.FIND_DROPPED_RESOURCES = 108;
    ctx.FIND_CONSTRUCTION_SITES = 107; ctx.FIND_MINERALS = 106; ctx.FIND_TOMBSTONES = 109;
    ctx.global = ctx;
    vm.runInNewContext(src, ctx, { filename: "station_sources.js" });
    return ctx;
}

const ROOM = "W26N59";
const MINE_A = "mineA";   // 静态绑定这一侧
const MINE_B = "mineB";   // 顶格那一侧
const HOME = "W25N59";

/**
 * 搭一个外矿房：两个矿点、各自一个容器。
 * @param {number} eA 本矿点容器能量
 * @param {number} eB 另一矿点容器能量
 */
function setup(eA, eB, options) {
    options = options || {};
    const ctx = load();
    const contA = { pos: { x: 29, y: 5, roomName: ROOM }, store: { energy: eA } };
    const contB = { pos: { x: 27, y: 30, roomName: ROOM }, store: { energy: eB } };
    ctx.__objs = { contA, contB };
    const dataA = {
        id: MINE_A, roomName: ROOM, x: 29, y: 4, container: "contA",
        carryNeed: 21, carryNeedAt: ctx.Game.time, pathTime: 100, pathOriginRoom: HOME,
        carryCreeps: options.carryCreepsA || ["c1", "c1"],
    };
    const dataB = {
        id: MINE_B, roomName: ROOM, x: 27, y: 29, container: "contB",
        carryNeed: 21, carryNeedAt: ctx.Game.time, pathTime: 100, pathOriginRoom: HOME,
        carryCreeps: options.carryCreepsB || ["c1", "c1"],
    };
    // 源码用 data[STRUCTURE_CONTAINER] 取容器 id
    dataA.container = "contA";
    dataA[ctx.STRUCTURE_CONTAINER] = "contA";
    dataB[ctx.STRUCTURE_CONTAINER] = "contB";
    const station = {};
    station[MINE_A] = dataA;
    station[MINE_B] = dataB;
    ctx.Memory.rooms[ROOM] = { stationSources: station };
    if (ctx.StationSources) ctx.StationSources.stationName = "stationSources";

    const task = { taskName: "harvestEnergyOuterCarry", id: MINE_A, roomName: ROOM, x: 29, y: 4, stationId: MINE_A };
    function assignedCreep(id, mineId, carryParts, extra) {
        extra = extra || {};
        const assignedTask = {
            taskName: "harvestEnergyOuterCarry", id: mineId, roomName: ROOM,
            x: mineId === MINE_A ? 29 : 27, y: mineId === MINE_A ? 4 : 29,
            stationId: mineId,
        };
        return {
            id, name: id,
            memory: { roomName: HOME, tasks: [assignedTask] },
            room: { name: extra.roomName || HOME },
            spawning: !!extra.spawning,
            ticksToLive: extra.ticksToLive === undefined ? 1400 : extra.ticksToLive,
            body: { length: extra.bodyLength || carryParts * 2 + (extra.workParts || 0) },
            getPartCnt: part => part === ctx.CARRY ? carryParts : part === ctx.WORK ? (extra.workParts || 0) : 0,
            getActiveBodyparts: part => part === ctx.CARRY ? carryParts : part === ctx.WORK ? (extra.workParts || 0) : 0,
            storeEmpty: () => true,
            headTask: () => assignedTask,
            lastTask: () => assignedTask,
        };
    }
    const supportersA = (options.supportersA || [{ id: "supportA", carryParts: 21 }])
        .map(s => assignedCreep(s.id, MINE_A, s.carryParts, s));
    const supportersB = (options.supportersB || [])
        .map(s => assignedCreep(s.id, MINE_B, s.carryParts, s));
    const creep = {
        id: "c1",
        name: "c1",
        storeEmpty: () => true,
        headTask: () => task,
        execLastTask: () => "exec",
        goTo: () => "go",
        // 不关心装卸/走位（本用例只测「换不换边」），给足以让函数走完的分支桩
        store: { [ctx.RESOURCE_ENERGY]: 0, getFreeCapacity: () => 1600 },
        memory: { roomName: HOME, tasks: [task] },
        ticksToLive: options.candidateTtl === undefined ? 1400 : options.candidateTtl,
        body: { length: 8 },
        getPartCnt: part => part === ctx.CARRY ? (options.candidateCarryParts || 3)
            : part === ctx.WORK ? (options.candidateWorkParts || 0) : 0,
        getActiveBodyparts: part => part === ctx.CARRY ? (options.candidateCarryParts || 3)
            : part === ctx.WORK ? (options.candidateWorkParts || 0) : 0,
        room: { name: ROOM },
        pos: { x: 28, y: 5, roomName: ROOM, isNearTo: () => false, inRangeTo: () => false },
    };
    let homeRoster = [creep, ...supportersA, ...supportersB];
    if (options.duplicateSupporterId) {
        const duplicate = homeRoster.find(c => c.id === options.duplicateSupporterId);
        if (duplicate) homeRoster.push(duplicate);
    }
    const home = {
        name: HOME,
        creeps: (role, includeSpawning) => {
            assert.equal(role, "outerHarvestEnergyCarrier");
            assert.equal(includeSpawning, false);
            return homeRoster;
        },
    };
    ctx.Game.rooms[HOME] = home;
    ctx.Game.creeps = Object.fromEntries(homeRoster.map(c => [c.name, c]));
    // 改绑决策之后才会走到的辅助函数，桩掉，避免用例依赖走位/待命逻辑
    ctx.StationSources.outerCarryShouldHold = () => false;
    ctx.StationSources.moveOuterCarrierOnRoad = () => false;
    return { ctx, creep, task, dataA, dataB, home, homeRoster, supportersA, supportersB };
}

// ① 保留旧的反方向阈值 700→2000。home.creeps 里有一只 21-CARRY 支持车，
// 候选离开后旧矿点仍正好覆盖 carryNeed；目标缺车，即使容器满也可改绑。
{
    const { ctx, creep, task, dataA, dataB } = setup(700, 2000);
    ctx.Creep.prototype.harvestEnergyOuterCarry.call(creep);
    assert.equal(task.id, MINE_B,
        "另一矿点容器顶格 2000、本侧 700 且旧源仍有 21 CARRY 覆盖时必须改绑");
    assert.equal(dataA.carryCreeps.length, 0, "改绑必须移除旧源的全部重复登记");
    assert.equal(dataB.carryCreeps.length, 1, "目标源只登记候选一次");
    assert.equal(dataB.carryCreeps[0], "c1", "目标源登记当前候选");
}

// ② 负对照：另一侧只有 1000（还没顶格）⇒ 不许动。这是旧行为，必须原样保留
{
    const { ctx, creep, task } = setup(700, 1000);
    ctx.Creep.prototype.harvestEnergyOuterCarry.call(creep);
    assert.equal(task.id, MINE_A, "另一侧没顶格时不该改绑，否则车会在两个矿点之间来回倒腾");
}

// ③ 负对照：两侧都接近顶格（1900 / 2000）⇒ 差距不足 200，不许动
{
    const { ctx, creep, task } = setup(1900, 2000);
    ctx.Creep.prototype.harvestEnergyOuterCarry.call(creep);
    assert.equal(task.id, MINE_A, "两侧都在 1900 以上时改绑收益小于一次往返，必须按滞回不动");
}

// ④ 保留旧的正向阈值 100→900，但只在有 donor surplus 时改绑。
{
    const { ctx, creep, task } = setup(100, 900);
    ctx.Creep.prototype.harvestEnergyOuterCarry.call(creep);
    assert.equal(task.id, MINE_B, "本矿点 100、目标 900 且旧源仍有 21 CARRY 覆盖时保留 0.78.225 的正向行为");
}

// ⑤ 两侧都没货（0 / 100）⇒ 不许动（阈值防抖，两辆空车不许互相倒腾）
{
    const { ctx, creep, task } = setup(0, 100);
    ctx.Creep.prototype.harvestEnergyOuterCarry.call(creep);
    assert.equal(task.id, MINE_A, "两侧都没货时不许改绑");
}

// ⑥ 途中不改绑：车还没到矿区（pos 不在任务房）⇒ 即使别处顶格也不换边（防半路掉头）。
{
    const { ctx, creep, task } = setup(700, 2000);
    creep.pos.roomName = "W26N58";   // 还在路上
    ctx.Creep.prototype.harvestEnergyOuterCarry.call(creep);
    assert.equal(task.id, MINE_A, "空车在途中不得改绑：先按绑定抵达矿区再决策（防反复横跳）");
}

// ⑧ 容器满不等于目标缺运力：目标已有 33 CARRY、carryNeed 只有 21 时不换绑。
{
    const { ctx, creep, task } = setup(100, 2000, {
        supportersB: [{ id: "target33", carryParts: 33 }],
    });
    ctx.Creep.prototype.harvestEnergyOuterCarry.call(creep);
    assert.equal(task.id, MINE_A, "目标已有 33 CARRY 对 21 的需求，满容器也不应继续塞车");
}

// ⑨ 不允许把旧源留在需求以下：候选离开后只有 20/21 CARRY，目标再满也不换。
{
    const { ctx, creep, task } = setup(100, 2000, {
        supportersA: [{ id: "supportA20", carryParts: 20 }],
    });
    ctx.Creep.prototype.harvestEnergyOuterCarry.call(creep);
    assert.equal(task.id, MINE_A, "候选离开会令旧源跌到 20/21 CARRY，必须留在原源");
}

// ⑩ home.creeps 是人员口径：重复 roster 项、过期爬和 carryCreeps 的鬼登记
// 都不能伪造 donor surplus。
{
    const { ctx, creep, task, dataA } = setup(100, 2000, {
        supportersA: [
            { id: "supportA18", carryParts: 18 },
            { id: "expiredA3", carryParts: 3, ticksToLive: 1 },
        ],
        duplicateSupporterId: "supportA18",
        carryCreepsA: ["c1", "c1", "supportA18", "supportA18", "expiredA3", "ghost", "ghost"],
    });
    ctx.Creep.prototype.harvestEnergyOuterCarry.call(creep);
    assert.equal(task.id, MINE_A,
        "旧源有效剩余只有 18/21 CARRY；重复对象、过期爬和鬼登记不能补足需求");
    assert.deepEqual(dataA.carryCreeps,
        ["c1", "c1", "supportA18", "supportA18", "expiredA3", "ghost", "ghost"],
        "拒绝改绑时不应改动任何登记");
}

// ⑪ 同一 home 的在途与 spawning assignments 仍覆盖旧源，不能只数驻留/非孵化爬。
{
    const { ctx, creep, task } = setup(700, 2000, {
        supportersA: [
            { id: "transitA11", carryParts: 11, roomName: "W26N58" },
            { id: "spawningA10", carryParts: 10, spawning: true, ticksToLive: undefined },
        ],
    });
    ctx.Creep.prototype.harvestEnergyOuterCarry.call(creep);
    assert.equal(task.id, MINE_B,
        "home.creeps 中在途 11 + spawning 10 CARRY 仍計入舊源的 21 CARRY 覆蓋");
}

// ⑫ 带 WORK 的修路车不做永久改绑，即使其他搬运条件全部满足。
{
    const { ctx, creep, task, dataA, dataB } = setup(100, 2000, { candidateWorkParts: 1 });
    ctx.Creep.prototype.harvestEnergyOuterCarry.call(creep);
    assert.equal(task.id, MINE_A, "WORK candidate 不应永久改绑");
    assert.equal(dataA.carryCreeps.length, 2, "WORK candidate 保留旧源登记");
    assert.equal(dataB.carryCreeps.length, 2, "WORK candidate 不应污染目标登记");
}

// ⑦ 改绑冷却：刚改绑过的车（400 tick 内）不许再换边；冷却期满后恢复。
{
    const { ctx, creep, task } = setup(700, 2000);
    task.rebindAt = ctx.Game.time - 10;   // 刚改绑不久
    ctx.Creep.prototype.harvestEnergyOuterCarry.call(creep);
    assert.equal(task.id, MINE_A, "改绑后 400 tick 内不得再改绑（防到达新矿点后立刻换回去）");
    task.rebindAt = ctx.Game.time - 401;  // 冷却过期
    ctx.Creep.prototype.harvestEnergyOuterCarry.call(creep);
    assert.equal(task.id, MINE_B, "冷却期满后按条件正常改绑");
    assert.equal(task.rebindAt, ctx.Game.time, "改绑时记录 rebindAt 冷却起点");
}

console.log("outer carry overflow rebalance checks passed");
