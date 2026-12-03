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

    // 行为层：核弹在途，repairWorkerCap 不放开（W31N51 自 2026-12-03 起无特批编制）。
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const room = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 40000}]});
    assert.equal(S.repairWorkerCap(room), 0, "核弹在途也没有特批编制（走普通公式）");
    const noNuke = makeRoom(ctx, {nukes: []});
    assert.equal(S.repairWorkerCap(noNuke), 0, "无核弹时同值（正常编制）");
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
    assert.equal(S.generatorRepairTask(room, makeWorker("r2"))[0].id, "r2",
        "圈内的墙允许各自保留（不来回横跳）");

    walls.c.hits = 12000000;
    assert.equal(S.generatorRepairTask(room, makeWorker("c"))[0].id, "r1",
        "中心修到 12M 保余量后让位给下一面（环 r1）");
    walls.r1.hits = 6000000;
    walls.r2.hits = 6000000;
    assert.equal(S.generatorRepairTask(room, makeWorker("r1"))[0].id, "n1",
        "三面核弹墙都达标后回到常规维护目标");

    const calm = makeRoom(ctx, {nukes: []});
    calm.level = 6;
    assert.equal(S.generatorRepairTask(calm, makeWorker("n1"))[0].id, "n1",
        "无核弹时保持原有粘滞行为（正常修）");
    delete S.needRepairWallMap["W31N51"];
}

// ⑤ 核弹期升级暂停（用户 2026-12-04 能量账）：本地收入 ~20/tick 撑不起
//    升级 25-30 + 修墙 ~22 同时进行；暂停升级、能量全给修墙；控制器降级
//    计时实测 12 万 > 核弹窗口 4.95 万，全程停也不降级，另留 1.5 万续命阀。
{
    const upgSrc = fs.readFileSync(path.join(root, "modules/station_upgrade.js"), "utf8");
    const guard = /if \(pro\.nukeUpgradePaused\(room\)\) return/.test(upgSrc)
        && /spawnUpgrader\(room\) \{[\s\S]{0,300}nukeUpgradePaused/.test(upgSrc)
        && /rescueIdleUpgraders\(room\) \{[\s\S]{0,120}nukeUpgradePaused/.test(upgSrc)
        && /generatorUpgradeTask\(room\) \{\s*if \(pro\.nukeUpgradePaused\(room\)\) return \[\];/.test(upgSrc)
        && /generatorUpgradeKeeperTask\(room\) \{\s*if \(pro\.nukeUpgradePaused\(room\)\) return \[\];/.test(upgSrc)
        && /generatorFillEnergyTask\(roomName, carryCap\) \{[\s\S]{0,400}nukeUpgradePaused/.test(upgSrc);
    assert.ok(guard, "孵化/救援/升级任务/升级补给四处都必须挂 nukeUpgradePaused");

    const method = upgSrc.match(/\n {4}nukeUpgradePaused\(room\) \{[\s\S]*?\n {4}\},/);
    assert.ok(method, "nukeUpgradePaused 必须存在");
    const ctx = {FIND_NUKES: 117, Game: {time: 1}};
    vm.runInNewContext("var pro = {" + method[0] + "\n};", ctx, {filename: "nukeUpgradePaused.js"});
    const paused = room => ctx.pro.nukeUpgradePaused(room);
    const nuked = (ttlDown) => ({controller: {ticksToDowngrade: ttlDown},
        find: t => t === 117 ? [{pos: makePos(38, 37), timeToLand: 40000}] : []});
    assert.equal(paused(nuked(120000)), true, "核弹在途且计时充足 ⇒ 升级暂停");
    assert.equal(paused(nuked(12000)), false, "降级计时 < 15k ⇒ 放行续命（任意升级即重置）");
    assert.equal(paused({controller: {ticksToDowngrade: 120000}, find: () => []}), false,
        "无核弹 ⇒ 正常升级");
    assert.equal(paused({controller: {}}, undefined), false, "空输入不炸");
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

console.log("nuke defense checks passed");
