// 核弹防御（用户 2026-12-04）：shard2/W31N51 被 W34N53 核弹瞄准 (38,37)。
// 规则（官方文档 + wiki）：落地时房里所有 creep 被抹掉（无视 rampart）；
// 结构伤害 中心 10M / 5x5 周边 5M —— 但**rampart 会吸收伤害、保住其上的
// 建筑**，所以关键是把落点 5x5 内建筑上的 rampart 修到抗伤阈值以上。
//
// 本测试锁定：
//   ① station_defense.nukeEvacTick：落地前 120 tick 全员撤到相邻房；
//   ② civilianSpawnPaused / nukeEvacActive：临近落地暂停民用补员；
//   ③ 抢修走**常规修墙**（用户 2026-12-04）：
//        · 塔不参与核弹抢修（不烧塔能量）；
//        · 不设核弹特批编制（repairWorkerCap 仍按配置 4，无 10 只专线）；
//        · 排序由 station_defense.update 的既有逻辑完成：
//          rampart hits 减去核弹打击值（中心 10M / 5x5 环 5M）后升序，
//          最薄弱的墙排最前。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");

// 宿主 realm 也要补 head()：测试里直接赋值的 needRepairWallMap 是宿主数组。
if (!Array.prototype.head) {
    Object.defineProperty(Array.prototype, "head", {
        value: function () { return this.length ? this[0] : undefined; },
        enumerable: false, configurable: true, writable: true,
    });
}

function makePos(x, y, roomName = "W31N51") {
    return {x, y, roomName,
        getRangeTo(t) { const o = t.pos || t;
            return Math.max(Math.abs(this.x - o.x), Math.abs(this.y - o.y)); },
        isEqualTo(t) { const o = t.pos || t;
            return this.x === o.x && this.y === o.y && this.roomName === o.roomName; }};
}

function loadDefense() {
    const source = fs.readFileSync(path.join(root, "modules/station_defense.js"), "utf8");
    const ctx = {
        console: {log() {}},
        Creep: function () {},
        STRUCTURE_RAMPART: "rampart",
        STRUCTURE_TOWER: "tower",
        STRUCTURE_SPAWN: "spawn",
        STRUCTURE_EXTENSION: "extension",
        FIND_MY_STRUCTURES: 105,
        FIND_HOSTILE_CREEPS: 106,
        FIND_NUKES: 117,
        FIND_EXIT_TOP: 1, FIND_EXIT_RIGHT: 3, FIND_EXIT_BOTTOM: 5, FIND_EXIT_LEFT: 7,
        ATTACK: "attack", RANGED_ATTACK: "ranged_attack",
        RESOURCE_ENERGY: "energy",
        ERR_NO_PATH: -2, ERR_NOT_IN_RANGE: -9, ERR_BUSY: -4,
        RoomPosition: function (x, y, roomName) {
            this.x = x; this.y = y; this.roomName = roomName;
            this.getRangeTo = t => Math.max(Math.abs(this.x - (t.pos || t).x),
                Math.abs(this.y - (t.pos || t).y));
            this.isEqualTo = t => this.x === (t.pos || t).x && this.y === (t.pos || t).y
                && this.roomName === (t.pos || t).roomName;
        },
        PathFinder: {CostMatrix: class { constructor() { this.values = new Map(); }
            set(x, y, v) { this.values.set(x + "," + y, v); } get(x, y) { return this.values.get(x + "," + y) || 0; }
            clone() { const c = new this.constructor(); c.values = new Map(this.values); return c; } }},
        Game: {time: 1000, cpu: {bucket: 10000}, shard: {name: "shard2"}, rooms: {},
            map: {describeExits: () => ({1: "W31N52", 7: "W30N51"})}},
        Memory: {marketSettings: {}, rooms: {}},
        global: null,
    };
    ctx.global = ctx;
    ctx.RoomPosition.prototype.walkable = () => true;
    ctx.Creep.prototype.originMoveTo = function (target, options) {
        this.nativeMoveToCalls = this.nativeMoveToCalls || [];
        this.nativeMoveToCalls.push({target, options});
        return 0;
    };
    ctx.Creep.prototype.moveTo = function (...args) { return this.originMoveTo(...args); };
    ctx.Creep.prototype.$moveTo = function (...args) { return this.originMoveTo(...args); };
    ctx.Creep.prototype.move = function () { return 0; };
    ctx.Creep.prototype.pull = function () { return 0; };
    vm.runInNewContext(`Array.prototype.head = function () { return this.length ? this[0] : undefined; };`, ctx);
    vm.runInNewContext(source, ctx, {filename: "station_defense.js"});
    return ctx;
}

function makeRoom(ctx, {nukes = [], hostiles = []} = {}) {
    const room = {
        name: "W31N51", my: true, memory: {},
        storage: {pos: makePos(38, 37), store: {energy: 60000}},
        getHostileCreeps: () => hostiles,
        creeps: () => [],
        tower: [], spawn: [], extension: [],
        find(type) {
            if (type === ctx.FIND_NUKES) return nukes;
            if (type === ctx.FIND_EXIT_TOP) return [makePos(25, 0)];
            if (type === ctx.FIND_EXIT_LEFT) return [makePos(0, 25)];
            if (type === ctx.FIND_MY_STRUCTURES) return [];
            if (type === ctx.FIND_HOSTILE_CREEPS) return hostiles;
            return [];
        },
    };
    ctx.Game.rooms[room.name] = room;
    ctx.Memory.rooms[room.name] = room.memory;
    return room;
}

function makeCreep(ctx, room, x, y, role = "worker") {
    const creep = new ctx.Creep();
    Object.assign(creep, {
        name: role + "-1", memory: {role, roomName: room.name, tasks: []},
        room, spawning: false, pos: makePos(x, y),
        store: {energy: 500, getCapacity: () => 550, getFreeCapacity: () => 50},
        ticksToLive: 1000,
        lastTask: () => null, lastTaskObj: () => null,
    });
    return creep;
}

// ① 核弹临近 ⇒ 全员撤到最近出口对应的相邻房；平时不打扰。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const room = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 100}]});
    const creep = makeCreep(ctx, room, 30, 10);
    assert.equal(S.nukeEvacTick(creep), true, "timeToLand≤120 必须撤离");
    assert.equal(creep.nativeMoveToCalls.length, 1);
    assert.equal(creep.nativeMoveToCalls[0].target.roomName, "W31N52",
        "向北最近 ⇒ 撤到北侧相邻房");

    const far = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 5000}]});
    const calm = makeCreep(ctx, far, 30, 10);
    assert.equal(S.nukeEvacTick(calm), false, "还早则不打扰（正常任务继续）");

    // 非特殊房不套用。
    const other = {name: "E56S29", my: true, memory: {}, find: () => []};
    ctx.Game.rooms.E56S29 = other;
    const normal = makeCreep(ctx, other, 10, 10);
    normal.memory.roomName = "E56S29";
    assert.equal(S.nukeEvacTick(normal), false, "普通房不撤离");
}

// ② 临近落地暂停民用补员。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const room = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 60}]});
    assert.equal(S.nukeEvacActive(room), true, "nukeEvacActive 为 true");
    assert.equal(S.civilianSpawnPaused(room), true, "临近落地暂停民用补员");
    const far = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 9000}]});
    assert.equal(S.nukeEvacActive(far), false);
    assert.equal(S.civilianSpawnPaused(far), false, "平时不暂停");
}

// ③ 常规修墙 + 无特批（用户 2026-12-04）：塔不碰核弹；核弹在途也不改编制。
{
    const towerSrc = fs.readFileSync(path.join(root, "modules/station_tower.js"), "utf8");
    assert.ok(!/FIND_NUKES|nukeRepairTarget/.test(towerSrc),
        "塔不得参与核弹抢修（用户：不需要 tower 浪费能量，有 worker）");

    const defenseSrc = fs.readFileSync(path.join(root, "modules/station_defense.js"), "utf8");
    assert.ok(!/NUKE_REPAIR_WORKERS|nukeRepairTick|nukeRepairTarget/.test(defenseSrc),
        "不得保留核弹特批编制/扎堆抢修专线（用户：正常修）");

    // 排序逻辑保持既有实现：hits 减去核弹伤害后升序。
    assert.ok(/sort\(\(a, b\) => a\.hits - \(nukeHitsMap\[a\.id\] \|\| 0\) - b\.hits \+ \(nukeHitsMap\[b\.id\] \|\| 0\)\)/.test(defenseSrc),
        "needRepairWallMap 必须按 hits-核弹伤害 升序排（中心 10M / 环 5M 抵扣在前）");

    // 行为层（用户 2026-12-04）：nuke 存在 ⇒ W31N51 worker 默认 3 只
    // （repairWorkerCap 给 workerStorageCap 的地板；直到不存在 nuke 才回普通规则）。
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const room = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 40000}]});
    assert.equal(S.repairWorkerCap(room), 3, "核弹在途 ⇒ 默认 3 只 worker");
    const noNuke = makeRoom(ctx, {nukes: []});
    assert.equal(S.repairWorkerCap(noNuke), 0, "无核弹 ⇒ 回普通规则（无特批地板）");
}

// ④ 先修低 hits 墙（用户 2026-12-04）：排序值 = hits - 核弹打击值；
//    核弹期不许粘在圈外的旧墙，修到保护阈值（中心 12M / 环 6M）后让位。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const walls = {
        c: {id: "c", structureType: "rampart", pos: makePos(38, 37), hits: 324491, hitsMax: 30000000},
        r1: {id: "r1", structureType: "rampart", pos: makePos(37, 35), hits: 206041, hitsMax: 30000000},
        r2: {id: "r2", structureType: "rampart", pos: makePos(39, 38), hits: 206841, hitsMax: 30000000},
        n1: {id: "n1", structureType: "rampart", pos: makePos(45, 28), hits: 20305201, hitsMax: 30000000},
    };
    ctx.Game.getObjectById = id => walls[id] || null;
    ctx.UtilsTask = {task: (obj, name) => ({id: obj.id, taskName: name})};
    S.needRepairWallMap["W31N51"] = ["c", "r1", "r2", "n1"];
    const makeWorker = (wallId) => ({name: "w", memory: {repairWallTarget: wallId}});

    const room = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 40000}]});
    room.level = 6;

    assert.equal(S.generatorRepairTask(room, makeWorker("n1"))[0].id, "c",
        "粘在圈外 (45,28) 20.3M 的 worker 必须改派到有效值最低的中心墙");
    assert.equal(S.generatorRepairTask(room, makeWorker("c"))[0].id, "c", "已在最低墙上的不动");
    assert.equal(S.generatorRepairTask(room, makeWorker("r2"))[0].id, "c",
        "按 ram.hits - nuke.damage 最小切换（r2 有效值远高于中心）");

    walls.c.hits = 12000000;
    assert.equal(S.generatorRepairTask(room, makeWorker("c"))[0].id, "r1",
        "中心修到 12M 保余量后让位给下一面（环 r1）");
    walls.r1.hits = 6000000;
    walls.r2.hits = 6000000;
    assert.equal(S.generatorRepairTask(room, makeWorker("r1"))[0].id, "r1",
        "没有保护阈值：核弹墙按 hits-伤害 有效值排序继续修（r1 有效值 1M < 中心 2M）");

    const calm = makeRoom(ctx, {nukes: []});
    calm.level = 6;
    assert.equal(S.generatorRepairTask(calm, makeWorker("r2"))[0].id, "r2",
        "两面墙有效值几乎相等（<=25 万滞回）时保留原目标，不来回横跳");
    assert.equal(S.generatorRepairTask(calm, makeWorker("n1"))[0].id, "r1",
        "无核弹也按 hits 最小选（15M 的旧目标会切到 6M 的那面）");
    // 双弹叠在同一格（现场 2026-12-04：78,600,390 与 78,624,84x 两发都瞄
    // (38,37)）：中心总伤害 20M ⇒ 保护阈值 24M，12.1M 的中心墙必须重新
    // 进候选且排最前（固定 12M 阈值会把它错误地排除掉）。
    walls.c.hits = 12124441;
    const double = makeRoom(ctx, {nukes: [
        {pos: makePos(38, 37), timeToLand: 40000},
        {pos: makePos(38, 37), timeToLand: 20000},
    ]});
    double.level = 6;
    assert.equal(S.generatorRepairTask(double, makeWorker("n1"))[0].id, "c",
        "双弹叠加：中心墙 12.1M < 24M 保护目标 ⇒ 仍是最小有效值目标");
    // 用户 2026-12-04：「减去 nuke.damage 之后仍 > RCL 需要的 ram，都要修」
    // —— 中心墙 30M 虽已超过裸目标 29M，但吃一发 10M 后只剩 20M，
    // 修复目标应为 39M，必须继续修。
    walls.c.hits = 30000000;
    S.needRepairWallMap["W31N51"] = ["c"];
    const oneNuke = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 40000}]});
    oneNuke.level = 6;
    assert.equal(S.generatorRepairTask(oneNuke, makeWorker("c"))[0].id, "c",
        "30M 的中心墙在单弹下仍低于 29M+10M=39M ⇒ 继续修");
    assert.equal(S.needBuildWallWorkerFree(oneNuke), true, "动作侧同判据");
    walls.c.hits = 39000000;
    assert.equal(S.generatorRepairTask(oneNuke, makeWorker("c")).length, 0,
        "39M 达到 29M+10M 后移出候选");
    delete S.needRepairWallMap["W31N51"];
}

// ⑤ 核弹抢修判据（nukeRepairActive = 有核弹且 5x5 内 rampart 未达标）：
//    2026-12-04 起只影响修墙（worker 编制 +2 / upgraderStarved 例外），
//    升级本身完全不受核弹影响。
{
    const upgSrc = fs.readFileSync(path.join(root, "modules/station_upgrade.js"), "utf8");
    assert.ok(!/nukeUpgradePaused/.test(upgSrc),
        "升级不得挂核弹暂停（用户：不要暂停升级，正常升级就行，来得及）");

    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const walls = {c: {id: "c", structureType: "rampart", pos: makePos(38, 37), hits: 4858241, hitsMax: 30000000}};
    ctx.Game.getObjectById = id => walls[id] || null;
    S.needRepairWallMap["W31N51"] = ["c"];
    const room = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 40000}]});
    assert.equal(S.nukeRepairActive(room), true, "核弹墙未达标 ⇒ 抢修中");
    assert.equal(S.nukeRepairActive(makeRoom(ctx, {nukes: []})), false, "无核弹 ⇒ 不干预");
    assert.equal(S.nukeRepairActive(null), false, "空输入不炸");
}

// ⑥ 核弹期修墙能量地板降到 5k：30k 地板会在半程掐断修墙工补员。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const room = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 40000}]});
    room.storage.store.energy = 20000;
    assert.equal(S.repairWallAffordable(room), true, "核弹在途 + 2 万库存 ⇒ 继续派修墙工");
    const calm = makeRoom(ctx, {nukes: []});
    calm.storage.store.energy = 20000;
    assert.equal(S.repairWallAffordable(calm), false, "平时 2 万低于 3 万地板 ⇒ 不派");
}

// ⑦ nuke 存在期间 W31N51 worker 默认 3 只，直到不存在 nuke 才回普通公式。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const walls = {c: {id: "c", structureType: "rampart", pos: makePos(38, 37), hits: 4000000, hitsMax: 30000000}};
    ctx.Game.getObjectById = id => walls[id] || null;
    S.needRepairWallMap["W31N51"] = ["c"];
    const room = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 40000}]});
    room.level = 6;
    assert.equal(S.getRepairWorkerLimit(room), 3, "nuke 在途 ⇒ worker 默认 3 只");
    walls.c.hits = 12000000;
    assert.equal(S.getRepairWorkerLimit(room), 3, "nuke 还在 ⇒ 仍 3 只（不因子墙达标回退）");
    const calm = makeRoom(ctx, {nukes: []});
    calm.level = 6;
    assert.equal(S.getRepairWorkerLimit(calm), 2, "没有 nuke ⇒ 回普通公式（缺口大 2 只）");
    delete S.needRepairWallMap["W31N51"];
}

// ⑧ 核弹落点 5x5 内的重要建筑（含 lab / factory）必须补 rampart 工地，
//    且常规镀金不再被「本房已有工地」挡住（用户 2026-12-04）。
{
    const src = fs.readFileSync(path.join(root, "modules/station_defense.js"), "utf8");
    const helper = src.match(/\nfunction nukeBlastRampartPositions\(room, nukes\) \{[\s\S]*?\n\}/);
    assert.ok(helper, "nukeBlastRampartPositions 必须存在");
    const constants = {
        STRUCTURE_SPAWN: "spawn", STRUCTURE_TERMINAL: "terminal", STRUCTURE_STORAGE: "storage",
        STRUCTURE_TOWER: "tower", STRUCTURE_POWER_SPAWN: "powerSpawn", STRUCTURE_FACTORY: "factory",
        STRUCTURE_NUKER: "nuker", STRUCTURE_LAB: "lab", STRUCTURE_RAMPART: "rampart",
        LOOK_STRUCTURES: "structures", LOOK_CONSTRUCTION_SITES: "sites",
    };
    const ctx = constants;
    vm.runInNewContext(helper[0].replace(/^\n/, "") + "\nthis.f = nukeBlastRampartPositions;", ctx, {filename: "nukeBlast.js"});
    const buildings = {
        "40,37": [{structureType: "factory", my: true}],
        "38,37": [{structureType: "storage", my: true}, {structureType: "rampart", my: true}],
        "39,38": [{structureType: "extension", my: true}],
        "37,38": [{structureType: "lab", my: true}],
        "36,36": [{structureType: "lab", my: true}],
        "38,39": [{structureType: "tower", my: true}],
    };
    const sites = {"36,36": [{}]};
    const room = {
        lookForAt(type, x, y) {
            return type === "structures" ? (buildings[x + "," + y] || [])
                : (sites[x + "," + y] || []);
        },
    };
    const nukes = [{pos: makePos(38, 37), timeToLand: 40000}];
    const got = Array.from(ctx.f(room, nukes), p => p.x + "," + p.y).sort();
    assert.deepEqual(got, ["37,38", "40,37"],
        "只补：无 rampart 的重要建筑格（factory/lab）；已有 rampart / 普通建筑 / 有工地 / 塔（不值得，2026-12-04）都跳过");
    assert.equal(ctx.f(room, []).length, 0, "无核弹 ⇒ 不扫");

    // 常规镀金：force 参数必须传 true（本房有工地也要给覆盖建筑补 rampart）
    assert.ok(/createWallOrRampart\(e\.pos, STRUCTURE_RAMPART, true\)/.test(src),
        "cover 镀金必须 force=true（不被 hasConSite 挡住）");
    // 塔保留在常规镀金清单（用户 2026-12-04：塔可以打人，别删）
    assert.ok(/let rampartCover = \[STRUCTURE_SPAWN, STRUCTURE_TERMINAL, STRUCTURE_STORAGE, STRUCTURE_TOWER,/.test(src),
        "rampartCover 必须保留 STRUCTURE_TOWER");
    assert.ok(/nukeBlastRampartPositions\(room, nukes\)/.test(src), "update() 必须调用落点扫描");
}

console.log("nuke defense checks passed");
