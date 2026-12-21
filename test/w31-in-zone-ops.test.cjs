/**
 * W31N51 警戒期区内运营（用户 2026-12-03）：
 *   「carrier 正常内部运营，只是不离开安全区 —— 填 hive、填塔照常进行，
 *    甚至 worker 可以继续修墙。」
 *
 * 现场（shard2 tick 78527645）：zGeneral 10 只 T3 hydralisk 驻在东墙外，
 * rampart 5.39M/30M 持续掉血，两塔 0/110 能量；房内 1 carrier + 1 keeper
 * 被安全区拦下后只回 anchor 站桩，storage 8 万能量没人补塔/hive，spawn 冻结。
 *
 * 本文件锁定两件事：
 *   ① 被拦下的载能民用爬先做区内后勤（塔 <300 → hive → 塔 <800，满了倒回
 *      storage），空手爬回核心取能；区内任务仍走原任务链，不被接管。
 *   ② spawn 侧：警戒期修墙工上限 1 只（spawn 留给 carrier）；workerManager
 *      修墙分支在 0 upgrader 时也要能出工（旧逻辑被 upgraderStarved 自锁）。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");

// ── ① station_defense 区内后勤 ─────────────────────────────────────────────
function loadDefense(shard = "shard2") {
    const source = fs.readFileSync(path.join(root, "modules/station_defense.js"), "utf8");
    const ctx = {
        console: {log() {}},
        Creep: function () {},
        STRUCTURE_RAMPART: "rampart",
        STRUCTURE_LAB: "lab",
        STRUCTURE_TOWER: "tower",
        STRUCTURE_SPAWN: "spawn",
        STRUCTURE_EXTENSION: "extension",
        FIND_MY_STRUCTURES: 105,
        FIND_HOSTILE_CREEPS: 106,
        ATTACK: "attack",
        RANGED_ATTACK: "ranged_attack",
        RESOURCE_ENERGY: "energy",
        ERR_NO_PATH: -2,
        ERR_NOT_IN_RANGE: -9,
        ERR_BUSY: -4,
        RoomPosition: function (x, y, roomName) {
            this.x = x; this.y = y; this.roomName = roomName;
            this.getRangeTo = target => Math.max(Math.abs(this.x - (target.pos || target).x),
                Math.abs(this.y - (target.pos || target).y));
            this.isEqualTo = target => this.x === (target.pos || target).x
                && this.y === (target.pos || target).y
                && this.roomName === (target.pos || target).roomName;
        },
        PathFinder: {CostMatrix: class CostMatrix {
            constructor() { this.values = new Map(); }
            set(x, y, value) { this.values.set(`${x},${y}`, value); }
            get(x, y) { return this.values.get(`${x},${y}`) || 0; }
            clone() {
                let copy = new this.constructor();
                copy.values = new Map(this.values);
                return copy;
            }
        }},
        Game: {time: 1000, cpu: {bucket: 10000}, shard: {name: shard}, rooms: {},
            getObjectById: id => ctx.__objects[id] || null},
        Memory: {marketSettings: {}, rooms: {}},
        global: null,
        __objects: {},
    };
    ctx.global = ctx;
    ctx.RoomPosition.prototype.walkable = function () { return true; };
    ctx.Creep.prototype.originMoveTo = function (target, options) {
        this.nativeMoveToCalls = this.nativeMoveToCalls || [];
        this.nativeMoveToCalls.push({target, options});
        return 0;
    };
    ctx.Creep.prototype.moveTo = function (...args) {
        this.optimizedMoveToCalls = (this.optimizedMoveToCalls || 0) + 1;
        return this.originMoveTo(...args);
    };
    ctx.Creep.prototype.$moveTo = function (...args) {
        return this.originMoveTo(...args);
    };
    ctx.Creep.prototype.move = function (direction) {
        this.nativeMoveCalls = this.nativeMoveCalls || [];
        this.nativeMoveCalls.push(direction);
        return 0;
    };
    ctx.Creep.prototype.pull = function () { return 0; };
    if(ctx.Game.shard?.name==="shard2")ctx.Memory.fortresses={W31N51:require("./fortress-fixture.cjs").fortress};
    vm.runInNewContext(`Array.prototype.head = function () { return this.length ? this[0] : undefined; };`, ctx);
    vm.runInNewContext(source, ctx, {filename: "station_defense.js"});
    return ctx;
}

function pos(x, y, roomName = "W31N51") {
    return {x, y, roomName,
        getRangeTo(target) { return Math.max(Math.abs(this.x - (target.pos || target).x),
            Math.abs(this.y - (target.pos || target).y)); },
        isEqualTo(target) { return this.x === (target.pos || target).x
            && this.y === (target.pos || target).y
            && this.roomName === (target.pos || target).roomName; }};
}

function structure(kind, x, y, energy, extra = {}) {
    return Object.assign({
        id: kind + x + y, structureType: kind, pos: pos(x, y),
        store: {energy}, energyCapacity: extra.capacity || 1000,
        hits: 5000, hitsMax: 5000,
    }, extra);
}

function makeRoom(ctx, hostiles = [], structs = {}) {
    const room = {
        name: "W31N51", my: true, level: 6, memory: {},
        storage: {pos: pos(38, 37), store: {energy: 60000}},
        getHostileCreeps: () => hostiles,
        creeps: () => [],
        tower: structs.towers || [],
        spawn: structs.spawns || [],
        extension: structs.extensions || [],
        find(type, opts) {
            if (type !== ctx.FIND_MY_STRUCTURES) return [];
            const ramparts = structs.ramparts || [];
            return opts && opts.filter ? ramparts.filter(opts.filter) : ramparts.slice();
        },
    };
    ctx.Game.rooms[room.name] = room;
    ctx.Memory.rooms[room.name] = room.memory;
    return room;
}

const armed = {getActiveBodyparts: type => type === "attack" ? 1 : 0};

function makeCreep(ctx, role, x, y, room, task, options = {}) {
    const creep = new ctx.Creep();
    Object.assign(creep, {
        name: role + "-1",
        memory: {role, roomName: room.name, tasks: []},
        room, spawning: false,
        pos: pos(x, y, room.name),
        ticksToLive: 100,
        store: {energy: options.energy || 0,
            getCapacity: () => options.capacity === undefined ? 1500 : options.capacity,
            getFreeCapacity: () => (options.capacity === undefined ? 1500 : options.capacity)
                - (options.energy || 0)},
        lastTask: () => task,
        lastTaskObj: () => options.obj || null,
        transferCalls: [], withdrawCalls: [], repairCalls: [],
        transfer(target, resource) { this.transferCalls.push([target, resource]); return 0; },
        withdraw(target, resource) { this.withdrawCalls.push([target, resource]); return 0; },
        repair(target) { this.repairCalls.push(target); return 0; },
    });
    return creep;
}

// 载能 carrier 任务被安全区拦下（目标在邻房）→ 先补核心区最空的塔，
// 不再站到 storage 上等警戒结束。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const towerA = structure("tower", 43, 33, 0);
    const towerB = structure("tower", 45, 35, 110);
    const room = makeRoom(ctx, [armed], {towers: [towerA, towerB]});
    const carrier = makeCreep(ctx, "carrier", 42, 33, room,
        {roomName: "W31N52", x: 25, y: 25}, {energy: 500});
    assert.equal(S.safeZoneTick(carrier), true);
    assert.equal(carrier.transferCalls.length, 1, "载能 carrier 必须干活（hive 无缺口时补塔），而不是站桩");
    assert.equal(carrier.transferCalls[0][0], towerA, "先补能量最低（打不出几发）的塔");
    assert.equal(carrier.transferCalls[0][1], "energy");
    assert.equal(carrier.nativeMoveToCalls || 0, 0, "已在塔边：直接 transfer，不发移动");
}

// 空手 carrier 被拦下 → 回核心 storage 取能，而不是去 anchor 发呆。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const room = makeRoom(ctx, [armed], {towers: [structure("tower", 43, 33, 0)]});
    const carrier = makeCreep(ctx, "carrier", 38, 36, room,
        {roomName: "W31N52", x: 25, y: 25}, {energy: 0});
    assert.equal(S.safeZoneTick(carrier), true);
    assert.equal(carrier.withdrawCalls.length, 1, "空手 carrier 必须从 storage 取能");
    assert.equal(carrier.withdrawCalls[0][0], room.storage);
    assert.equal(carrier.withdrawCalls[0][1], "energy");
}

// 被打时 hive 优先（用户 2026-12-03「不要一直补塔，先补 hive」）：
// 塔没满也先补 spawn/extension，hive 满了才轮到塔。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const tower = structure("tower", 43, 33, 600);
    const spawn = structure("spawn", 37, 35, 0, {capacity: 300});
    const room = makeRoom(ctx, [armed], {towers: [tower], spawns: [spawn]});
    const carrier = makeCreep(ctx, "carrier", 37, 36, room,
        {roomName: "W31N52", x: 25, y: 25}, {energy: 500});
    assert.equal(S.safeZoneTick(carrier), true);
    assert.equal(carrier.transferCalls.length, 1);
    assert.equal(carrier.transferCalls[0][0], spawn, "hive 有空缺时先补 hive（spawn/extension），塔让后");
}

// 塔都满了 → 再补 hive（spawn/extension），保证 spawn 不断粮。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const towerA = structure("tower", 43, 33, 1000);
    const spawn = structure("spawn", 37, 35, 100, {capacity: 300});
    const extension = structure("extension", 36, 36, 0, {capacity: 50});
    const room = makeRoom(ctx, [armed], {towers: [towerA], spawns: [spawn], extensions: [extension]});
    const carrier = makeCreep(ctx, "carrier", 36, 35, room,
        {roomName: "W31N52", x: 25, y: 25}, {energy: 500});
    assert.equal(S.safeZoneTick(carrier), true);
    assert.equal(carrier.transferCalls.length, 1);
    assert.equal(carrier.transferCalls[0][0], spawn, "塔满后才填 spawn（hive）");
}

// fillRes 指向升级容器（区内但非防御目标）：警戒期只做补墙/填 hive/填塔，
// 其余任务一律转区内后勤（现场：升级容器 (45,28) 的补给会卡在 delivery (45,27)）。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const tower = structure("tower", 43, 33, 0);
    const room = makeRoom(ctx, [armed], {towers: [tower]});
    const container = structure("container", 45, 28, 0, {capacity: 2000});
    ctx.__objects[container.id] = container;
    const carrier = makeCreep(ctx, "carrier", 42, 33, room,
        {taskName: "fillRes", resType: "energy", id: container.id,
            roomName: "W31N51", x: 45, y: 28},
        {energy: 500, obj: container});
    assert.equal(S.safeZoneTick(carrier), true);
    assert.equal(carrier.transferCalls.length, 1, "非防御目标（升级容器）改做区内后勤（补塔）");
    assert.equal(carrier.transferCalls[0][0], tower);
}

// 防御目标放行：向区内塔/spawn/extension 的 fillRes 仍走原任务链。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const tower = structure("tower", 43, 33, 100, {capacity: 1000});
    const room = makeRoom(ctx, [armed], {towers: [tower]});
    const carrier = makeCreep(ctx, "carrier", 42, 33, room,
        {taskName: "fillRes", resType: "energy", id: tower.id,
            roomName: "W31N51", x: 43, y: 33},
        {energy: 500, obj: tower});
    assert.equal(S.safeZoneTick(carrier), false, "向塔/ hive 的补给是警戒期允许的运营");
    assert.equal(carrier.transferCalls.length, 0, "放行时不在安全闸里重复发动作");
}

// carrier 全灭 + hive 见底：载能 worker 先帮 hive 补能（否则付不起替补
// carrier 的体型，警戒拖得越久房间越空）；有 carrier 时 worker 回到修墙。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const tower = structure("tower", 43, 33, 1000);
    const spawn = structure("spawn", 37, 35, 0, {capacity: 300});
    const ramp = {structureType: "rampart", my: true, pos: pos(45, 28),
        hits: 100, hitsMax: 30000000};
    const room = makeRoom(ctx, [armed], {towers: [tower], spawns: [spawn], ramparts: [ramp]});
    room.energyAvailable = 500;
    room.energyCapacityAvailable = 2300;
    const worker = makeCreep(ctx, "worker", 38, 36, room,
        {roomName: "W31N51", id: "wall"}, {energy: 500, obj: {pos: pos(45, 28)}});
    assert.equal(S.safeZoneTick(worker), true);
    assert.equal(worker.transferCalls.length, 1, "无 carrier 且 hive 见底时 worker 先补 hive");
    assert.equal(worker.transferCalls[0][0], spawn);
    assert.equal(worker.repairCalls.length, 0, "补 hive 优先于修墙（没人孵替补 carrier 就断粮）");

    room.creeps = role => role === "carrier" ? [{}] : [];
    const worker2 = makeCreep(ctx, "worker", 38, 36, room,
        {roomName: "W31N51", id: "wall"}, {energy: 500, obj: {pos: pos(45, 28)}});
    assert.equal(S.safeZoneTick(worker2), true);
    assert.ok(worker2.repairCalls.length + (worker2.nativeMoveToCalls || []).length > 0,
        "有 carrier 时 worker 继续修墙");
    assert.equal(worker2.transferCalls.length, 0, "有 carrier 时 worker 不抢 hive 补给");
}

// 警戒期修墙工编制：只留 1 只，spawn 优先补 carrier；和平期恢复按缺口拉满。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const room = makeRoom(ctx, [armed]);
    const wall = {id: "wall1", hits: 5390000, hitsMax: 30000000};
    ctx.__objects.wall1 = wall;
    // 外层数组不带 VM context 的 Array.prototype.head，单独补上。
    const wallIds = ["wall1"];
    wallIds.head = () => wallIds[0];
    S.needRepairWallMap = {W31N51: wallIds};
    assert.equal(S.getRepairWorkerLimit(room), 2, "警戒期修墙工上限 2 只（兼顾 carrier 补给）");

    room.getHostileCreeps = () => [];
    room.memory._w31SafeZoneUntil = undefined;
    ctx.Game.time += 51;
    assert.equal(S.getRepairWorkerLimit(room), 2, "和平期也按普通公式（缺口大 2 只），不再特批 4 只");
}

// ── ② workerManager：警戒期 0 upgrader 也要能孵修墙工 ─────────────────────
function loadHighLevel({alert}) {
    const spawns = [];
    const counts = {
        worker: [], carrier: [{body: [{type: "carry"}]}],
        upgrader: [], harvestEnergyKeeper: [{}],
    };
    const ctx = {
        console: {log() {}},
        Memory: {rooms: {}, marketSettings: {}},
        Game: {time: 1000, cpu: {bucket: 10000}, shard: {name: "shard2"},
            creeps: {}, rooms: {}, flags: {}, map: {}},
        _: {values: o => Object.keys(o || {}).map(k => o[k])},
        CARRY: "carry", MOVE: "move", WORK: "work", RESOURCE_ENERGY: "energy",
        BODYPART_COST: {move: 50, work: 100, carry: 50},
        OK: 0, LOCAL_SHARD_NAME: "shard2", MIN_CPU: false, WORKER_ENERGY_FLOOR: 10000,
        StationHive: {
            HiveNeedToFill: () => false,
            trySpawn: (...args) => { spawns.push(args); return "creep"; },
            isEnergyAbundant: () => true,
            getClosestSpawnRoom: () => null,
        },
        StationWork: {getMiddleLevelWorkerBodyConfig: () => ["work", "carry", "move"]},
        StationCarry: {getCarrierBodyConfig: () => ["carry"]},
        StationDefense: {
            needBuildWall: () => true,
            safeZoneActive: () => alert,
            repairWorkerCap: () => 4,
            repairWorkerBoost: () => false,
            getRepairWorkerLimit: () => alert ? 1 : 4,
        },
        StationUpgrade: {},
        StationSources: {stationName: "stationSources"},
        ManagerRooms: null,
        Utils: {getBodyEnergyNeed: body => (body || []).length * 50},
        UtilsTask: {
            task: (obj, taskName, regFun, ops) => Object.assign(
                {taskName, id: obj && obj.id, roomName: obj && obj.pos && obj.pos.roomName}, ops || {}),
            taskData: (taskName, regFun, ops) => Object.assign({taskName}, ops || {}),
        },
        HelperError: {catchError: fn => fn()},
        Logger: {log() {}},
        isCpuFeatureEnabled: () => true,
    };
    ctx.global = ctx;
    vm.createContext(ctx);
    vm.runInContext(`Array.prototype.head = function () { return this.length ? this[0] : undefined; };`, ctx);
    vm.runInContext(fs.readFileSync(path.join(root, "modules/strategy_highLevel.js"), "utf8"),
        ctx, {filename: "strategy_highLevel.js"});
    const room = {
        name: "W31N51", level: 6, my: true,
        controller: {level: 6, my: true},
        energyAvailable: 2300, energyCapacityAvailable: 2300,
        getEnergyAvailable: () => 2300,
        spawn: [{}], source: [{}], link: [], extension: [], constructionSite: [],
        storage: {id: "st", store: {energy: 60000}},
        terminal: null,
        creeps: role => counts[role] || [],
        flags: () => ({head: () => undefined}),
    };
    return {P: ctx.global.StrategyHighLevel, room, spawns};
}

// 正对照：警戒中、0 upgrader、修墙有缺口 → 必须孵修墙 worker。
{
    const {P, room, spawns} = loadHighLevel({alert: true});
    P.workerManager(room);
    assert.equal(spawns.length, 1, "警戒期 0 upgrader 时修墙工必须能孵（旧逻辑自锁）");
    assert.equal(spawns[0][3], "worker");
}

// 负对照：非警戒（upgraderStarved 生效）→ 维持旧行为，不孵。
{
    const {P, room, spawns} = loadHighLevel({alert: false});
    P.workerManager(room);
    assert.equal(spawns.length, 0, "和平期仍先保证 upgrader，不因修墙饿死升级");
}

// 警戒期出兵白名单（用户 2026-12-03）：只允许 carrier / worker / 防守爬。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const room = makeRoom(ctx, [armed]);
    for (const role of ["carrier", "worker", "team", "raL1", "outerHarvestDefenser", "meleeSentry", "atk2", "heal2"]) {
        assert.equal(S.spawnAllowedDuringAlert(room, role), true, role + " 警戒期应允许孵化");
    }
    for (const role of ["upgrader", "harvestEnergyKeeper", "harvestMineralKeeper", "reserver",
        "raL6", "crossShardBuilder", "outerHarvestEnergyCarrier", "scouter", "claimer"]) {
        assert.equal(S.spawnAllowedDuringAlert(room, role), false, role + " 警戒期不得孵化");
    }
    room.getHostileCreeps = () => [];
    room.memory._w31SafeZoneUntil = undefined;
    ctx.Game.time += 51;
    assert.equal(S.spawnAllowedDuringAlert(room, "upgrader"), true, "警戒解除后恢复全角色");
    assert.equal(S.spawnAllowedDuringAlert({name: "W31N52"}, "upgrader"), true,
        "普通房不受白名单限制");
}

// StationHive.trySpawn 必须真的接这道闸（源码 pin）。
{
    const hive = fs.readFileSync(path.join(root, "modules/station_hive.js"), "utf8");
    assert.ok(/spawnAllowedDuringAlert\(room, role\)/.test(hive),
        "trySpawn 必须调用 StationDefense.spawnAllowedDuringAlert");
}

console.log("W31N51 in-zone operation checks passed");

// A loaded civilian must build an interior recovery site before routine
// repair, even with a stale repair task already on top of its stack.
for (const role of ["worker","crossShardBuilder"]) {
    const ctx=loadDefense();
    vm.runInNewContext("(()=>{"+fs.readFileSync(path.join(root,"modules/station_work.js"),"utf8")+"})()",ctx);
    const room=makeRoom(ctx,[armed],{spawns:[structure("spawn",37,35,300)],
        ramparts:[structure("rampart",33,37,0,{hits:650000,hitsMax:300000000})]});
    const ext=structure("extension",38,35,0,{my:true,progress:50,progressTotal:3000});
    const storage=structure("storage",38,37,0,{my:true});
    const terminal=structure("terminal",39,38,0,{my:true});
    room.storage=null;
    room.constructionSite=[structure("extension",47,42,0,{progress:2500,progressTotal:3000}),
        structure("extension",36,35,0),storage,terminal,ext];
    const creep=makeCreep(ctx,role,36,36,room,{taskName:"repairWall"},{energy:50});
    const built=[];
    creep.build=t=>{built.push(t);return 0};
    assert.equal(ctx.StationDefense.safeZoneTick(creep),true);
    assert.deepEqual(built,[ext],"ignore exposed extension and finish the in-progress interior site");
    assert.equal(creep.repairCalls.length,0);
    room.extension=[{},{}];
    delete room._recoveryInside;
    assert.equal(ctx.StationWork.recoverySite(room,p=>ctx.StationDefense.inSafeZone(room,p)),ext);
    const spawn=structure("spawn",39,35,0,{my:true});
    room.constructionSite=[storage,terminal,spawn];
    delete room._recoveryInside;
    assert.equal(ctx.StationWork.recoverySite(room,p=>ctx.StationDefense.inSafeZone(room,p)),spawn);
    room.constructionSite=[storage,terminal];
    delete room._recoveryInside;
    assert.equal(ctx.StationWork.recoverySite(room,p=>ctx.StationDefense.inSafeZone(room,p)),terminal);
    room.constructionSite=[storage];
    delete room._recoveryInside;
    assert.equal(ctx.StationWork.recoverySite(room,p=>ctx.StationDefense.inSafeZone(room,p)),storage);
}

{
    const ctx=loadDefense();
    Object.assign(ctx,{FIND_DROPPED_RESOURCES:101,FIND_RUINS:102,FIND_TOMBSTONES:103});
    ctx.StationWork={recoverySite:()=>({structureType:"spawn"})};
    const room=makeRoom(ctx,[armed]);
    room.storage=null;
    const ruin=structure("ruin",37,36,250);
    room.find=k=>k===102?[structure("ruin",10,10,5000),ruin]:[];
    const creep=makeCreep(ctx,"worker",36,36,room,{taskName:"repairWall"});
    assert.ok(ctx.StationDefense.safeZoneTick(creep));
    assert.equal(creep.withdrawCalls[0][0],ruin,"empty workers salvage energy inside the alarm zone");
    assert.equal(creep.repairCalls.length,0);
}

{
    const ctx=loadDefense(), S=ctx.StationDefense;
    const room=makeRoom(ctx,[armed],{spawns:[structure("spawn",39,36,0)]});
    room.storage.store.energy=0;
    room.container=[structure("container",30,22,2000),structure("container",38,36,1500)];
    const siege={zone:{minX:31,maxX:45,minY:28,maxY:39},safe:p=>p.x>=31&&p.y>=28};
    ctx.StationSiege={get:()=>siege,civilian:()=>false};
    const c=makeCreep(ctx,"carrier",38,37,room,null,{energy:0});
    c.lastTask=()=>undefined;
    c.lastTaskObj=()=>undefined;
    assert.equal(S.safeZoneTick(c),true);
    assert.equal(c.withdrawCalls[0][0],room.container[1]);
    assert.equal(S.safeZoneTick(c),false);
    delete room._siegeSupply;
    room.container.pop();
    assert.equal(S.safeZoneTick(c),false);
    c.store.energy=500;
    c.store.getUsedCapacity=()=>500;
    assert.equal(S.safeZoneTick(c),true);
    assert.equal(c.transferCalls[0][0],room.spawn[0]);
}

{
    const ctx=loadDefense(),S=ctx.StationDefense;
    const room=makeRoom(ctx,[armed],{spawns:[structure("spawn",39,36,0)]});
    room.storage.store.energy=0;
    room.container=[structure("container",45,28,1518)];
    room.lab=[structure("lab",37,36,2000),structure("lab",37,37,2000)];
    room.memory.stationLab={boostLabMap:{LH:[room.lab[0].id]}};
    const siege={zone:{minX:31,maxX:45,minY:28,maxY:39},safe:()=>true};
    ctx.StationSiege={get:()=>siege,civilian:()=>false};
    const c=makeCreep(ctx,"carrier",38,37,room,null,{energy:0});
    c.pos.findPathTo=()=>[{x:40,y:36}];
    c.withdraw=(s,r,n)=>c.withdrawCalls.push([s,n]);
    assert.ok(S.safeZoneTick(c));
    assert.deepEqual(c.withdrawCalls,[[room.lab[1],1000]]);
}
