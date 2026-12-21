// 核弹防御（用户 2026-12-04）：shard2/W31N51 被 W34N53 核弹瞄准 (38,37)。
// 规则（官方文档 + wiki）：落地时房里所有 creep 被抹掉（无视 rampart）；
// 结构伤害 中心 10M / 5x5 周边 5M —— 但**rampart 会吸收伤害、保住其上的
// 建筑**，所以关键是把落点 5x5 内建筑上的 rampart 修到抗伤阈值以上。
//
// 本测试锁定：
//   ① 全可见房间在 250 tick 内登记核弹撤离，并保持到落地后 3 tick；
//   ② station_defense.nukeEvacTick：按路径选出口、撤到安全邻房并原地待命；
//   ③ civilianSpawnPaused / nukeEvacActive：撤离期间暂停民用补员；
//   ④ 251 tick 和 exclusive deadline 提供明确的负对照；
//   ⑤ 抢修走**常规修墙**（用户 2026-12-04）：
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
        LOOK_CREEPS: "creep", LOOK_POWER_CREEPS: "powerCreep",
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
        roomExits: {},
        Game: {time: 1000, cpu: {bucket: 10000}, shard: {name: "shard2"}, rooms: {},
            map: {describeExits: roomName => ctx.roomExits[roomName] || {1: "W31N52", 7: "W30N51"}}},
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
    ctx.Creep.prototype.move = function (direction) {
        this.moveCalls = this.moveCalls || [];
        this.moveCalls.push(direction);
        return 0;
    };
    ctx.Creep.prototype.pull = function () { return 0; };
    if(ctx.Game.shard?.name==="shard2")ctx.Memory.fortresses={W31N51:require("./fortress-fixture.cjs").fortress};
    vm.runInNewContext(`Array.prototype.head = function () { return this.length ? this[0] : undefined; };`, ctx);
    vm.runInNewContext(source, ctx, {filename: "station_defense.js"});
    return ctx;
}

function makeRoom(ctx, {name = "W31N51", nukes = [], hostiles = [], exits = null} = {}) {
    let nukeScans = 0;
    const room = {
        name, my: true, memory: {},
        nukeScans: () => nukeScans,
        storage: {pos: makePos(38, 37, name), store: {energy: 60000}},
        getHostileCreeps: () => hostiles,
        creeps: () => [],
        tower: [], spawn: [], extension: [],
        find(type) {
            if (type === ctx.FIND_NUKES) { nukeScans++; return nukes; }
            if (exits && exits[type]) return exits[type];
            if (type === ctx.FIND_EXIT_TOP) return [makePos(25, 0, name)];
            if (type === ctx.FIND_EXIT_RIGHT) return [makePos(49, 25, name)];
            if (type === ctx.FIND_EXIT_BOTTOM) return [makePos(25, 49, name)];
            if (type === ctx.FIND_EXIT_LEFT) return [makePos(0, 25, name)];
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
        room, spawning: false, pos: makePos(x, y, room.name),
        store: {energy: 500, getCapacity: () => 550, getFreeCapacity: () => 50},
        ticksToLive: 1000,
        lastTask: () => null, lastTaskObj: () => null,
    });
    creep.pos.findClosestByPath = function (targets, options) {
        creep.findClosestByPathCalls = creep.findClosestByPathCalls || [];
        creep.findClosestByPathCalls.push({targets, options});
        return creep.pathChoice || targets[0] || null;
    };
    creep.cancelOrderCalls = [];
    creep.cancelOrder = function (kind) { this.cancelOrderCalls.push(kind); return 0; };
    return creep;
}

function setRoomExits(ctx, roomName, exits) {
    ctx.roomExits[roomName] = exits;
}

// ① 全可见房扫描不因前面的安静房提前返回；普通房也按本房核弹独立登记。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const safeGeneric = makeRoom(ctx, {name: "E56S29", nukes: []});
    const genericNukes = [{pos: makePos(10, 10, "E57S29"), timeToLand: 250}];
    const genericThreat = makeRoom(ctx, {name: "E57S29", nukes: genericNukes});
    const specialNukes = [
        {pos: makePos(38, 37), timeToLand: 17},
        {pos: makePos(36, 38), timeToLand: 80},
        {pos: makePos(40, 37), timeToLand: 251},
        {pos: makePos(30, 30), timeToLand: 9000},
    ];
    const special = makeRoom(ctx, {nukes: specialNukes});
    const visible = [safeGeneric, genericThreat, special];

    S.prepareNukeEvacuation(visible);
    assert.equal(safeGeneric.nukeScans(), 1);
    assert.equal(genericThreat.nukeScans(), 1, "前一间安静房不得让扫描提前返回");
    assert.equal(special.nukeScans(), 1);
    assert.equal(S.nukeEvacActive(safeGeneric), false, "无核弹的普通房保持正常运行");
    assert.equal(S.nukeEvacActive(genericThreat), true,
        "全可见普通房有 imminence 时也进入撤离窗口");
    assert.equal(S.nukeEvacActive(special), true);
    assert.equal(S.civilianSpawnPaused(genericThreat), true,
        "撤离期 civilianSpawnPaused 暂停补员");
    assert.equal(S.spawnAllowedDuringAlert(genericThreat, "worker"), false,
        "撤离期间即使平时白名单角色也不得孵化");
    assert.equal(S.spawnAllowedDuringAlert(safeGeneric, "worker"), true,
        "无核弹普通房不被全局误挡");
    assert.equal(ctx.Memory.nukeEvacuation.E57S29, 1253,
        "250 tick 边界触发，截止点 = 落地 + 3（exclusive）");
    assert.equal(ctx.Memory.nukeEvacuation.W31N51, 1083,
        "两发近弹取较晚落地时间，251/远弹不提前拉长窗口");
    assert.equal(special.nukeScans(), 1,
        "同一 tick 的 active 查询复用本 tick 的 nuke 扫描");
    S.prepareNukeEvacuation(visible);
    assert.deepEqual(visible.map(room => room.nukeScans()), [1, 1, 1],
        "同一 tick 重入 prepare 也只扫描每个可见房一次");

    const safeUnit = makeCreep(ctx, safeGeneric, 20, 20);
    assert.equal(S.nukeEvacTick(safeUnit), false,
        "其他房有核弹，不得让无核弹的普通房单位撤离");
    assert.deepEqual(safeUnit.cancelOrderCalls, [], "安静房不取消原移动");

    // 下一 tick 各房恰好重新扫描一次；递减后的 TTL 保持已登记端点不漂移。
    ctx.Game.time++;
    genericNukes[0].timeToLand--;
    specialNukes.forEach(nuke => nuke.timeToLand--);
    S.prepareNukeEvacuation(visible);
    assert.deepEqual(visible.map(room => room.nukeScans()), [2, 2, 2]);
    assert.equal(ctx.Memory.nukeEvacuation.W31N51, 1254,
        "原 251 tick 的后续核弹进入窗口后延长到其落地 + 3");

    // Verify the room-level guard is wired into the actual spawn entry points.
    const hiveSrc = fs.readFileSync(path.join(root, "modules/station_hive.js"), "utf8");
    assert.ok(/trySpawn\(room, targetRoomName, body, role, tasks, ops\) \{[\s\S]{0,800}spawnAllowedDuringAlert\(room, role\)/.test(hiveSrc),
        "StationHive.trySpawn 必须经过核弹期间全角色暂停闸");
    const upgradeSrc = fs.readFileSync(path.join(root, "modules/station_upgrade.js"), "utf8");
    assert.ok(/trySpawnUpgrader\(room\) \{[\s\S]*?civilianSpawnPaused\?\.\(room\)/.test(upgradeSrc),
        "upgrader 补员须经过 civilianSpawnPaused");
    const sourcesSrc = fs.readFileSync(path.join(root, "modules/station_sources.js"), "utf8");
    assert.ok(/trySpawnOuterHarKeeper\(roomName, spawnRoom\) \{[\s\S]*?civilianSpawnPaused\?\.\(spawnRoom\)/.test(sourcesSrc),
        "外矿 keeper 补员须经过 civilianSpawnPaused");
    assert.ok(/trySpawnOuterMineralKeeper\(roomName, spawnRoom\) \{[\s\S]*?civilianSpawnPaused\?\.\(spawnRoom\)/.test(sourcesSrc),
        "外矿 mineral keeper 补员须经过 civilianSpawnPaused");
    const highLevelSrc = fs.readFileSync(path.join(root, "modules/strategy_highLevel.js"), "utf8");
    assert.ok(/workerManager\(room\) \{[\s\S]*?nukeEvacActive\(room\)/.test(highLevelSrc),
        "worker 补员前置门须直接尊重 nukeEvacActive");
    assert.ok(/trySpawnCarrier\(room\) \{[\s\S]*?nukeEvacActive\(room\)/.test(highLevelSrc),
        "carrier 补员前置门须直接尊重 nukeEvacActive");
}

// ② 按路径选出口而非几何距离/硬编码邻房；警戒期仍允许紧急撤离。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    ctx.Game.time = 3000;
    const north = makePos(25, 0, "W31N51");
    const east = makePos(49, 17, "W31N51");
    const south = makePos(25, 49, "W31N51");
    const west = makePos(0, 25, "W31N51");
    const nukes = [{pos: makePos(38, 37), timeToLand: 4}];
    const armed = {getActiveBodyparts: part => part === "attack" ? 1 : 0};
    const room = makeRoom(ctx, {nukes, hostiles: [armed], exits: {
        [ctx.FIND_EXIT_TOP]: [north], [ctx.FIND_EXIT_RIGHT]: [east],
        [ctx.FIND_EXIT_BOTTOM]: [south], [ctx.FIND_EXIT_LEFT]: [west],
    }});
    setRoomExits(ctx, "W31N51", {1: "W31N52", 3: "E32N51", 5: "W31S51", 7: "W30N51"});
    S.prepareNukeEvacuation([room]);
    assert.equal(S.safeZoneActive(room), true, "武装敌人激活既有 safeZone 警戒");

    const creep = makeCreep(ctx, room, 38, 37);
    creep.memory.tasks = [{taskName: "haul", target: "legacy-task"}];
    const originalTasks = creep.memory.tasks.slice();
    creep.pathChoice = east; // 故意选几何上不近的东出口，验证调用路径引擎。
    assert.equal(S.nukeEvacTick(creep), true);
    assert.equal(creep.findClosestByPathCalls.length, 1);
    assert.equal(creep.findClosestByPathCalls[0].options.maxRooms, 1,
        "出口寻路只限于当前一房");
    assert.equal(creep.findClosestByPathCalls[0].targets.length, 4,
        "路径候选是各方向可用出口格");
    assert.equal(creep.nativeMoveToCalls.length, 1,
        "safeZone 不能把核弹紧急移动改写成回核心区");
    const borderMove = creep.nativeMoveToCalls[0];
    assert.equal(borderMove.target.x, 49);
    assert.equal(borderMove.target.y, 17);
    assert.ok(borderMove.target instanceof ctx.RoomPosition,
        "边界目标应是原生 RoomPosition");
    assert.equal(borderMove.target.roomName, "W31N51",
        "先走到所选源房边界格，不直接 moveTo 相邻房中心");
    assert.equal(borderMove.options.range, 0);
    assert.equal(borderMove.options.maxRooms, 1);
    assert.deepEqual(creep.memory.tasks, originalTasks, "撤离不改写既有任务栈");
    assert.deepEqual(creep.cancelOrderCalls, ["move"], "撤离先取消较早提交的移动 intent");

    // 到边界后跨房使用方向 move；落地时核弹对象消失也继续在邻房待命。
    ctx.Game.time++;
    nukes[0].timeToLand--;
    creep.pos.x = 49;
    creep.pos.y = 17;
    S.prepareNukeEvacuation([room]);
    assert.equal(S.nukeEvacTick(creep), true);
    assert.deepEqual(creep.moveCalls, [3], "在东侧边界格用 east 方向 move 跨房");

    const shelter = makeRoom(ctx, {name: "E32N51", nukes: []});
    creep.room = shelter;
    creep.pos.roomName = shelter.name;
    creep.pos.x = 0;
    ctx.Game.time++;
    nukes.splice(0, nukes.length); // 落地后房间内不再看见核弹对象。
    S.prepareNukeEvacuation([room, shelter]);
    assert.equal(S.nukeEvacActive(room), true, "落地后 grace 期仍有效");
    assert.equal(S.nukeEvacTick(creep), true, "原撤离单位在相邻房继续 hold");
    const inward = creep.nativeMoveToCalls[1];
    assert.equal(inward.target.roomName, "E32N51");
    assert.equal(inward.target.x, 25);
    assert.equal(inward.target.y, 25);
    assert.equal(inward.options.range, 21,
        "避难点距离出口至少 3 格（中心 range 21）");
    assert.deepEqual(creep.memory.tasks, originalTasks);

    // 已站在避难区内就停车；任务仍保留，旧移动每 tick 都取消。
    creep.pos.x = 25;
    creep.pos.y = 25;
    ctx.Game.time++;
    S.prepareNukeEvacuation([room, shelter]);
    assert.equal(S.nukeEvacTick(creep), true);
    assert.equal(creep.nativeMoveToCalls.length, 2, "在安全内区不继续重发中心移动");
    assert.deepEqual(creep.cancelOrderCalls, ["move", "move", "move", "move"]);
    assert.deepEqual(creep.memory.tasks, originalTasks);
}

// 停车点落在单格走廊时继续向内走，避免先到单位堵住唯一出口。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const origin = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 30}]});
    const shelter = makeRoom(ctx, {name: "W30N51"});
    ctx.TERRAIN_MASK_WALL = 1;
    ctx.OBSTACLE_OBJECT_TYPES = [];
    shelter.getTerrain = () => ({get: (x, y) => (x >= 8 || y === 25) ? 0 : 1});
    const unit = makeCreep(ctx, shelter, 4, 25);
    unit.memory._nukeEvac = {origin: origin.name};
    S.prepareNukeEvacuation([origin, shelter]);
    assert.equal(S.nukeEvacTick(unit), true);
    assert.equal(unit.nativeMoveToCalls[0].options.range, 20,
        "已离边界四格但仍在单格走廊时，必须继续让出道路");
    unit.pos.x = 7;
    ctx.Game.time++;
    assert.equal(S.nukeEvacTick(unit), true);
    assert.equal(unit.nativeMoveToCalls.length, 2, "有数个开格但在出口喉咙上时仍不能停车");
    unit.pos.x = 9;
    ctx.Game.time++;
    assert.equal(S.nukeEvacTick(unit), true);
    assert.equal(unit.nativeMoveToCalls.length, 2, "进入宽敞区后停车");
}

// 两只已停车单位留下的唯一通道，第三只不能再把它堵上。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const origin = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 30}]});
    const shelter = makeRoom(ctx, {name: "W30N51"});
    ctx.TERRAIN_MASK_WALL = 1;
    ctx.OBSTACLE_OBJECT_TYPES = [];
    ctx.LOOK_STRUCTURES = "structure";
    shelter.getTerrain = () => ({get: (x, y) => (x >= 9 || y === 25) ? 0 : 1});
    shelter.lookForAt = (type, x, y) => type === "creep" && x === 9 && (y === 24 || y === 25)
        ? [{my: true, memory: {_nukeEvac: {origin: origin.name, parked: {roomName: shelter.name, x, y}}}}] : [];
    const unit = makeCreep(ctx, shelter, 9, 26);
    unit.memory._nukeEvac = {origin: origin.name};
    S.prepareNukeEvacuation([origin, shelter]);
    assert.equal(S.nukeEvacTick(unit), true);
    assert.equal(unit.nativeMoveToCalls.length, 1, "第三只不能封死通道，继续向宽敞处走");
    assert.equal(unit.memory._nukeEvac.parked, undefined);
}

// ③ 无撤离状态的外房单位若正要跨入核弹房，也先在共享边境退到安全距离。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    ctx.Game.time = 4000;
    const target = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 20}]});
    const neighbor = makeRoom(ctx, {name: "W31N52", nukes: []});
    setRoomExits(ctx, "W31N52", {5: "W31N51", 1: "W31N53"});
    S.prepareNukeEvacuation([target, neighbor]);
    const returner = makeCreep(ctx, neighbor, 24, 48, "outerHarvestEnergyCarrier");
    returner.memory.roomName = "E56S29"; // 与核弹房无关的原任务 home。
    returner.memory.tasks = [{taskName: "return-home", roomName: "E56S29"}];
    const originalTasks = returner.memory.tasks.slice();
    assert.equal(S.nukeEvacTick(returner), true,
        "共享边界一格内识别相邻的活动核弹房并临时拦截回程");
    assert.equal(returner.nativeMoveToCalls.length, 1);
    assert.equal(returner.nativeMoveToCalls[0].target.roomName, "W31N52");
    assert.equal(returner.nativeMoveToCalls[0].target.x, 25);
    assert.equal(returner.nativeMoveToCalls[0].target.y, 25);
    assert.equal(returner.nativeMoveToCalls[0].options.range, 21);
    assert.deepEqual(returner.memory.tasks, originalTasks, "无关回程任务保留，不被撤离改写");
}

// ④ 负对照：251 tick 和远核弹都还不触发；清理 deadline 后撤离立即结束。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    ctx.Game.time = 5000;
    const nuke = {pos: makePos(10, 10, "E56S29"), timeToLand: 251};
    const room = makeRoom(ctx, {name: "E56S29", nukes: [nuke]});
    const creep = makeCreep(ctx, room, 20, 20);
    S.prepareNukeEvacuation([room]);
    assert.equal(S.nukeEvacActive(room), false, "251 tick 不得提前启动撤离");
    assert.equal(S.nukeEvacTick(creep), false, "过早时保留正常任务移动");
    assert.deepEqual(creep.cancelOrderCalls, []);

    // 截止点是 exclusive：截至 landing+2 保持，到 landing+3 精确清除。
    nuke.timeToLand = 2;
    ctx.Game.time = 5100;
    S.prepareNukeEvacuation([room]);
    assert.equal(ctx.Memory.nukeEvacuation.E56S29, 5105);
    assert.equal(S.nukeEvacTick(creep), true, "deadline 内的单位开始撤离");
    nuke.timeToLand = 1;
    ctx.Game.time = 5101;
    S.prepareNukeEvacuation([room]);
    nuke.timeToLand = 0;
    ctx.Game.time = 5102;
    S.prepareNukeEvacuation([room]);
    nuke.timeToLand = -1;
    ctx.Game.time = 5103;
    S.prepareNukeEvacuation([room]);
    assert.equal(S.nukeEvacActive(room), true, "落地后第 2 tick 仍在撤离窗口");
    assert.equal(S.nukeEvacTick(creep), true, "落地后 grace 期仍继续撤离/hold");
    nuke.timeToLand = undefined;
    ctx.Game.time = 5105;
    S.prepareNukeEvacuation([room]);
    assert.equal(S.nukeEvacActive(room), false, "exclusive endpoint 到时撤离结束");
    assert.equal(S.nukeEvacTick(creep), false, "清理 endpoint 后 nukeEvacTick 必须恢复正常");
    assert.equal(creep.memory._nukeEvac, undefined, "单位撤离状态在窗口结束后清除");
    assert.equal(ctx.Memory.nukeEvacuation, undefined, "过期房间状态从 Memory 清理");
}

// ⑤ 常规修墙 + 无特批（用户 2026-12-04）：塔不碰核弹；核弹在途也不改编制。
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

// ⑥ W31N51：先让核弹防护不足的墙安全，再修外墙，最后才补内墙常规耐久。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const walls = {
        c: {id: "c", structureType: "rampart", pos: makePos(38, 37), hits: 324491, hitsMax: 30000000},
        r1: {id: "r1", structureType: "rampart", pos: makePos(37, 35), hits: 206041, hitsMax: 30000000},
        r2: {id: "r2", structureType: "rampart", pos: makePos(39, 38), hits: 206841, hitsMax: 30000000},
        n1: {id: "n1", structureType: "rampart", pos: makePos(45, 28), hits: 20305201, hitsMax: 100000000},
    };
    ctx.Game.getObjectById = id => walls[id] || null;
    ctx.UtilsTask = {task: (obj, name) => ({id: obj.id, taskName: name})};
    S.needRepairWallMap["W31N51"] = ["c", "r1", "r2", "n1"];
    const makeWorker = (wallId) => ({name: "w", memory: {repairWallTarget: wallId}});

    const room = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 40000}]});
    room.level = 7;

    assert.equal(S.firstWallNeedingRepair(room).id, "c", "生产侧也优先发现核弹防护缺口");
    assert.equal(S.generatorRepairTask(room, makeWorker("n1"))[0].id, "c",
        "粘在圈外 (45,28) 20.3M 的 worker 必须改派到有效值最低的中心墙");
    assert.equal(S.generatorRepairTask(room, makeWorker("c"))[0].id, "c", "已在最低墙上的不动");
    assert.equal(S.generatorRepairTask(room, makeWorker("r2"))[0].id, "c",
        "按 ram.hits - nuke.damage 最小切换（r2 有效值远高于中心）");

    room.memory.safeRecovery=true;
    walls.n1.hits=1900;
    assert.equal(S.firstWallNeedingRepair(room).id,"n1");
    walls.n1.pos=makePos(39,38);
    assert.equal(S.firstWallNeedingRepair(room).id,"n1","a future blast does not prevent decay before impact");
    walls.n1.pos=makePos(45,28);
    walls.n1.hits=20305201;
    walls.c.hits = 12000000;
    assert.equal(S.generatorRepairTask(room, makeWorker("c"))[0].id, "r1",
        "中心修到 12M 保余量后让位给下一面（环 r1）");
    walls.r1.hits = 6000000;
    walls.r2.hits = 6000000;
    assert.equal(S.generatorRepairTask(room, makeWorker("r1"))[0].id, "n1",
        "所有核弹墙已经足够吸收伤害时，即使旧目标更薄也必须让位给外墙");
    assert.equal(S.firstWallNeedingRepair(room).id, "n1", "生产和派工必须看到同一优先级");
    assert.equal(S.repairTargetForWall(room, walls.n1), 39_000_000, "外墙从 29M 提到 39M");
    assert.equal(S.repairTargetForWall(room, {...walls.n1, hitsMax: 30_000_000}), 30_000_000,
        "实际修复上限不能高于这面墙的 hitsMax");
    assert.equal(S.repairTargetForWall(room, walls.c), 30_000_000,
        "同样不能要求内墙达到物理上限以上");
    walls.n1.hits = 39_000_000;
    assert.equal(S.generatorRepairTask(room, makeWorker("r1"))[0].id, "r1",
        "外墙实际达标后继续维护内墙，内墙并非永久停修");
    walls.n1.hits = 20_305_201;

    const calm = makeRoom(ctx, {nukes: []});
    calm.level = 7;
    assert.equal(S.generatorRepairTask(calm, makeWorker("r2"))[0].id, "n1",
        "即使没有核弹，常规修墙也先外墙");
    walls.n1.hits = 39_000_000;
    assert.equal(S.generatorRepairTask(calm, makeWorker("r2"))[0].id, "r2",
        "两面墙有效值几乎相等（<=25 万滞回）时保留原目标，不来回横跳");
    assert.equal(S.generatorRepairTask(calm, makeWorker("n1"))[0].id, "r1",
        "外墙达标后，内墙按 hits 最小选");
    walls.n1.hits = 20_305_201;
    // 双弹叠在同一格（现场 2026-12-04：78,600,390 与 78,624,84x 两发都瞄
    // (38,37)）：中心总伤害 20M ⇒ 保护阈值 24M，12.1M 的中心墙必须重新
    // 进候选且排最前（固定 12M 阈值会把它错误地排除掉）。
    walls.c.hits = 12124441;
    const double = makeRoom(ctx, {nukes: [
        {pos: makePos(38, 37), timeToLand: 40000},
        {pos: makePos(38, 37), timeToLand: 20000},
    ]});
    double.level = 7;
    assert.equal(S.generatorRepairTask(double, makeWorker("n1"))[0].id, "c",
        "双弹叠加：中心墙 12.1M 无法吸收 20M 攻击 ⇒ 优先于外墙");
    walls.r1.hits = walls.r2.hits = 11_000_000;
    walls.c.hits = 20_100_000;
    assert.equal(S.generatorRepairTask(double, makeWorker("n1"))[0].id, "c",
        "离抗弹线只有 10 万血时仍需补自然衰减余量");
    assert.equal(S.nukeRepairActive(double), true, "衰减余量也能触发核弹维修补员例外");
    walls.c.hits = 20_200_000;
    assert.equal(S.generatorRepairTask(double, makeWorker("c"))[0].id, "n1",
        "抗弹余量足够后恢复外墙优先");
    assert.equal(S.nukeRepairActive(double), false);
    // 用户 2026-12-04：「减去 nuke.damage 之后仍 > RCL 需要的 ram，都要修」
    // —— 中心墙 30M 虽已超过裸目标 29M，但吃一发 10M 后只剩 20M，
    // 修复目标应为 39M，必须继续修。
    walls.c.hits = 30000000;
    walls.c.hitsMax = 100000000;
    S.needRepairWallMap["W31N51"] = ["c"];
    const oneNuke = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 40000}]});
    oneNuke.level = 7;
    assert.equal(S.generatorRepairTask(oneNuke, makeWorker("c"))[0].id, "c",
        "30M 的中心墙在单弹下仍低于 29M+10M=39M ⇒ 继续修");
    assert.equal(S.needBuildWallWorkerFree(oneNuke), true, "动作侧同判据");
    walls.c.hits = 39000000;
    assert.equal(S.generatorRepairTask(oneNuke, makeWorker("c")).length, 0,
        "39M 达到 29M+10M 后移出候选");
    delete S.needRepairWallMap["W31N51"];
}

// ⑦ 核弹抢修判据（nukeRepairActive = 有核弹且 5x5 内 rampart 未达标）：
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

// ⑧ 核弹期修墙能量地板降到 5k：30k 地板会在半程掐断修墙工补员。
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

// ⑨ W31N51 仅有安全内墙待维护时把修墙补员放缓至一只。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const walls = {c: {id: "c", structureType: "rampart", pos: makePos(38, 37), hits: 4000000, hitsMax: 30000000}};
    ctx.Game.getObjectById = id => walls[id] || null;
    S.needRepairWallMap["W31N51"] = ["c"];
    const room = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 40000}]});
    room.level = 6;
    assert.equal(S.getRepairWorkerLimit(room), 3, "核弹防护不足 ⇒ 允许补到 3 只");
    walls.c.hits = 12000000;
    assert.equal(S.getRepairWorkerLimit(room), 1, "核弹还在但只剩安全内墙维护 ⇒ 只补 1 只");
    const calm = makeRoom(ctx, {nukes: []});
    calm.level = 6;
    assert.equal(S.getRepairWorkerLimit(calm), 1, "没有 nuke、且只剩内墙时也只补 1 只");
    delete S.needRepairWallMap["W31N51"];
}

// ⑩ 核弹落点 5x5 内的重要建筑（含 lab / factory）必须补 rampart 工地，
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

{
    const ctx=loadDefense(),S=ctx.StationDefense;
    const early={pos:makePos(39,38),timeToLand:17000};
    const late={pos:makePos(38,37),timeToLand:40000};
    const room=makeRoom(ctx,{nukes:[early,late]});
    room.level=8;room.terminal={my:true,store:{energy:50000}};
    room.memory.conserveWhenIsolated=true;
    ctx.Game.rooms.other={name:"other",controller:{my:true},terminal:{my:true}};
    ctx.Game.map.hasTerminalConnection=()=>false;
    const wall={id:"cover",structureType:"rampart",pos:early.pos,hits:10500000,hitsMax:300000000};
    ctx.Game.getObjectById=()=>wall;
    S.needRepairWallMap[room.name]=[wall.id];
    assert.equal(S.conserving(room),true);
    assert.equal(S.repairTargetForWall(room,wall),10200000);
    assert.equal(S.firstWallNeedingRepair(room),undefined);
    assert.equal(S.nukeRepairActive(room),false);
    late.timeToLand=17999;
    assert.equal(S.repairTargetForWall(room,wall),15200000);
    assert.equal(S.firstWallNeedingRepair(room),wall);
    assert.equal(S.nukeRepairActive(room),true);
    ctx.Game.time+=25;
    ctx.Game.map.hasTerminalConnection=()=>true;
    assert.equal(S.conserving(room),false);
    assert.ok(S.repairTargetForWall(room,wall)>15200000);
}

{
    const ctx=loadDefense(), S=ctx.StationDefense;
    delete ctx.Memory.fortresses;
    assert.equal(S.specialConfig(makeRoom(ctx)),undefined);
    const room=makeRoom(ctx,{name:"E1S2"});
    room.level=8;
    room.controller={my:true};
    ctx.Game.flags={};
    assert.equal(S.conserving(room),false,"first terminal is still being built");
    const terminal={my:true,store:{energy:10000}};
    room.terminal=terminal;
    ctx.Game.map.hasTerminalConnection=()=>false;
    assert.equal(S.conserving(room),false,"only terminal on shard");
    ctx.Game.rooms.peer={name:"peer",controller:{my:true},terminal:{my:true}};
    ctx.Game.time+=25;
    assert.equal(S.conserving(room),true);
    const wall={id:"plain",pos:makePos(10,11,room.name),hits:6000000,hitsMax:300000000};
    ctx.Game.getObjectById=()=>wall;
    S.needRepairWallMap[room.name]=[wall.id];
    assert.equal(S.repairTargetForWall(room,wall),5000000);
    assert.equal(S.firstWallNeedingRepair(room),undefined);
    assert.equal(S.generatorRepairTask(room).length,0);
    ctx.Game.map.hasTerminalConnection=()=>true;
    ctx.Game.time+=25;
    assert.equal(S.conserving(room),false);
    terminal.isActive=()=>false;
    assert.equal(S.conserving(room),true);
    delete room.terminal;
    assert.equal(S.conserving(room),true);
    room.memory.conserveWhenIsolated=false;
    assert.equal(S.conserving(room),false);
    const pos={roomName:room.name};
    ctx.Game.flags.conserve_E1S2={pos};
    assert.equal(S.conserving(room),true);
    room.memory.meleeDefense={safeZone:{minX:9,maxX:15,minY:9,maxY:15},sectors:{gate:{tiles:[[10,11]]}}};
    ctx.Game.flags.fortress_E1S2={pos,memory:{}};
    assert.ok(S.specialConfig(room).perimeterTiles.has("10,11"));
    delete ctx.Game.flags.fortress_E1S2;
    assert.equal(S.specialConfig(room),undefined);
    room.controller.my=false;
    assert.equal(S.conserving(room),false);
}
