// W31N51 armed alert: civilian move intents and repair stands stay in the core.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "modules/station_defense.js"), "utf8");

function load(shard = "shard2") {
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
        Game: {time: 1000, cpu: {bucket: 10000}, shard: {name: shard}, rooms: {}},
        Memory: {marketSettings: {}, rooms: {}},
        global: null,
    };
    ctx.global = ctx;
    ctx.RoomPosition.prototype.walkable = function () { return !ctx.noWalkable; };
    ctx.Creep.prototype.originMoveTo = function (target, options) {
        this.nativeMoveToCalls = this.nativeMoveToCalls || [];
        this.nativeMoveToCalls.push({target, options});
        if (this.testCachedDirection !== undefined) return this.move(this.testCachedDirection);
        return 0;
    };
    // Stand-in for the cached BetterMove wrapper. Protected calls must bypass it.
    ctx.Creep.prototype.moveTo = function (...args) {
        this.optimizedMoveToCalls = (this.optimizedMoveToCalls || 0) + 1;
        return this.originMoveTo(...args);
    };
    ctx.Creep.prototype.$moveTo = function (...args) {
        this.cachedMoveToCalls = (this.cachedMoveToCalls || 0) + 1;
        return this.originMoveTo(...args);
    };
    ctx.Creep.prototype.move = function (direction) {
        this.nativeMoveCalls = this.nativeMoveCalls || [];
        this.nativeMoveCalls.push(direction);
        return 0;
    };
    ctx.Creep.prototype.pull = function (target) {
        this.nativePullCalls = (this.nativePullCalls || 0) + 1;
        return 0;
    };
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

function makeRoom(ctx, hostiles = [], ramparts = [], name = "W31N51", workers = []) {
    const room = {
        name, my: true, memory: {},
        storage: {pos: pos(38, 37, name), store: {energy: 60000}},
        getHostileCreeps: () => hostiles,
        creeps: () => workers,
        find(type, opts) {
            if (type !== ctx.FIND_MY_STRUCTURES) return [];
            return opts && opts.filter ? ramparts.filter(opts.filter) : ramparts.slice();
        },
    };
    ctx.Game.rooms[name] = room;
    ctx.Memory.rooms[name] = room.memory;
    return room;
}

function makeCreep(ctx, role, x, y, room, task, obj, roomName = room.name) {
    const creep = new ctx.Creep();
    Object.assign(creep, {
        name: role + "-1", memory: {role, roomName, tasks: []}, room, spawning: false,
        pos: pos(x, y, room.name), ticksToLive: 100,
        lastTask: () => task, lastTaskObj: () => obj,
        repairCalls: [], withdrawCalls: [],
        repair(target) { this.repairCalls.push(target); return 0; },
        withdraw(target, resource) { this.withdrawCalls.push([target, resource]); return 0; },
    });
    return creep;
}

const armed = {getActiveBodyparts: type => type === "attack" ? 1 : 0};

// Lab logistics may finish the entire in-zone trip even during an attack.
{
    const ctx = load();
    const room = makeRoom(ctx, [armed]);
    const lab = {id: "boost-lab", structureType: "lab", pos: pos(34, 38)};
    const externalLab = {...lab, pos: pos(30, 38)};
    const foreignLab = {...lab, pos: pos(34, 38, "W31N52")};
    const terminal = {id: "terminal", pos: pos(39, 38)};
    const unboost = {id: "unboost", pos: pos(34, 37)};
    room.storage.id = "storage";
    room.terminal = terminal;
    room.memory.stationLab = {unboostContainer:unboost.id};
    ctx.Game.getObjectById = id => id === lab.id ? lab : null;
    const task = {taskName: "fillRes", resType: "energy", id: lab.id};
    const delivery = makeCreep(ctx, "carrier", 35, 38, room, task, lab);
    assert.equal(ctx.StationDefense.safeZoneTick(delivery), false, "允许送强化 Lab 补给");
    assert.equal(delivery.memory.dontPullMe, true, "放行任务不解除移动保护");
    const pickup = {taskName: "carryRes", resType: "energy"};
    const supply = makeCreep(ctx, "carrier", 38, 38, room, pickup, room.storage);
    supply.memory.tasks = [task, pickup];
    assert.equal(ctx.StationDefense.safeZoneTick(supply), false, "送 Lab 能量的嵌套取能也可在内区完成");
    assert.equal(ctx.StationDefense.safeZoneTick(makeCreep(ctx, "carrier", 38, 38, room,
        {...pickup, resType:"XUH2O", regFun:"registerCarryBoostRes"}, terminal)), false, "允许区内终端取 T3");
    assert.equal(ctx.StationDefense.safeZoneTick(makeCreep(ctx, "carrier", 35, 38, room,
        {...task, resType:"OH", regFun:"registerStationLabCarry"}, lab)), false, "普通反应也可搬运");
    const salvage = {taskName:"carryAllTask", id:unboost.id};
    assert.equal(ctx.StationDefense.safeZoneTick(makeCreep(ctx, "carrier", 35, 38, room,
        salvage, unboost)), false, "允许从卸强化容器取货");
    const pickupCompound = {taskName:"carryRes", id:unboost.id, resType:"XUH2O"};
    const salvageCarrier = makeCreep(ctx, "carrier", 35, 38, room, pickupCompound, unboost);
    salvageCarrier.memory.tasks = [salvage, pickupCompound];
    assert.equal(ctx.StationDefense.safeZoneTick(salvageCarrier), false, "回收的逐个资源任务也能执行");
    const dump = {taskName:"fillAllTask", id:room.storage.id, labLogistics:true};
    assert.equal(ctx.StationDefense.safeZoneTick(makeCreep(ctx, "carrier", 35, 38, room,
        dump, room.storage)), false, "允许把 Lab 回收物送回仓库");
    const dumpCompound = {taskName:"fillRes", id:room.storage.id, resType:"XUH2O"};
    const dumpCarrier = makeCreep(ctx, "carrier", 35, 38, room, dumpCompound, room.storage);
    dumpCarrier.memory.tasks = [dump, dumpCompound];
    assert.equal(ctx.StationDefense.safeZoneTick(dumpCarrier), false, "回收的逐个资源入库也能执行");
    assert.equal(ctx.StationDefense.safeZoneTick(makeCreep(ctx, "carrier", 35, 38, room,
        pickup, room.storage)), true, "不借 Lab 名义放行其他仓储取货");
    assert.equal(ctx.StationDefense.safeZoneTick(makeCreep(ctx, "carrier", 35, 38, room,
        task, externalLab)), true, "不能越出安全区");
    assert.equal(ctx.StationDefense.safeZoneTick(makeCreep(ctx, "carrier", 35, 38, room,
        task, foreignLab)), true, "其他房间的同坐标 Lab 不可放行");
}

// An outside carrier is redirected to storage; its native moveTo gets a new,
// zone-fenced route instead of the optimizer's cached route.
{
    const ctx = load();
    const S = ctx.StationDefense;
    const room = makeRoom(ctx, [armed]);
    const outside = makeCreep(ctx, "carrier", 20, 20, room,
        {roomName: "W31N51", x: 20, y: 20}, null);
    assert.equal(S.safeZoneTick(outside), true, "入侵时区外 carrier 应被接管");
    assert.equal(outside.nativeMoveToCalls.length, 1);
    assert.equal(outside.nativeMoveToCalls[0].target.x, 38);
    assert.equal(outside.nativeMoveToCalls[0].options.reusePath, 0,
        "不能复用警戒前 BetterMove/native cached path");
    assert.equal(outside.optimizedMoveToCalls || 0, 0,
        "保护中的移动必须绕过 BetterMove 的旧缓存入口");
    assert.equal(outside.memory.dontPullMe, true, "保护期间不允许被其他爬拉走");
    const matrix = new ctx.PathFinder.CostMatrix();
    matrix.set(38, 37, 7);
    const fenced = outside.nativeMoveToCalls[0].options.costCallback("W31N51", matrix);
    assert.equal(fenced.get(30, 30), 20, "同房区外回撤的绕障格可走但有代价");
    assert.equal(fenced.get(38, 37), 7, "矩形内仍保留原始结构/道路代价");
}

// 多只 worker 允许同修一面 rampart，但目标固定、站位错开（用户 2026-12-03）。
{
    const ctx = load();
    const S = ctx.StationDefense;
    const rampartA = {id: "rA", structureType: "rampart", my: true, pos: pos(45, 28),
        hits: 100, hitsMax: 30000000};
    const rampartB = {id: "rB", structureType: "rampart", my: true, pos: pos(36, 31),
        hits: 200, hitsMax: 30000000};
    const inner = {id: "inner", structureType: "rampart", my: true, pos: pos(38, 37),
        hits: 50, hitsMax: 30000000};
    const workers = [];
    const room = makeRoom(ctx, [armed], [rampartA, rampartB, inner], "W31N51", workers);
    room.level = 7;
    const workerA = makeCreep(ctx, "worker", 44, 30, room, {roomName: "W31N51"}, null);
    const workerB = makeCreep(ctx, "worker", 43, 30, room, {roomName: "W31N51"}, null);
    workerA.name = "a";
    workerB.name = "b";
    workerA.memory.repairWallTarget = "inner";
    workers.push(workerA, workerB);
    S.safeZoneTick(workerA);
    S.safeZoneTick(workerB);
    assert.ok(workerA.repairCalls.length + (workerA.nativeMoveToCalls?.length || 0) > 0);
    assert.ok(workerB.repairCalls.length + (workerB.nativeMoveToCalls?.length || 0) > 0);
    assert.equal(workerA.memory.repairWallTarget, "rA", "警戒期间也解除已安全的内墙目标，切到外墙");
    assert.equal(workerB.memory.repairWallTarget, "rA",
        "允许同修最低血的同一面墙（不再按名字槽拆散导致目标横跳）");
    const standA = workerA.memory.repairWallStand, standB = workerB.memory.repairWallStand;
    if (standA && standB)
        assert.notEqual(standA.x + ":" + standA.y, standB.x + ":" + standB.y,
            "同墙时必须使用不同的工作位置");
}

// A worker repairs only from a core-facing position. A cached/blocked direct
// step from the boundary and an optimizer detour are stopped at the move intent.
{
    const ctx = load();
    const room = makeRoom(ctx, [armed], [{structureType: "rampart", my: true,
        pos: pos(45, 28), hits: 100, hitsMax: 30000000}]);
    const worker = makeCreep(ctx, "worker", 44, 30, room,
        {roomName: "W31N51", id: "wall"}, {pos: pos(45, 28)});
    assert.equal(ctx.StationDefense.safeZoneTick(worker), true);
    assert.equal(worker.repairCalls.length, 1, "核心侧、3 格内可继续修墙");

    const boundaryWorker = makeCreep(ctx, "worker", 45, 30, room,
        {roomName: "W31N51", id: "wall"}, {pos: pos(45, 28)});
    assert.equal(boundaryWorker.move(3), ctx.ERR_NO_PATH,
        "直接 move 到矩形外必须被 move-intent guard 拒绝（3=RIGHT，x=46 区外）");
    assert.equal(boundaryWorker.nativeMoveCalls, undefined);
    assert.equal(boundaryWorker.move(7), 0, "边界向内的一步仍然允许（7=LEFT）");
    assert.deepEqual(boundaryWorker.nativeMoveCalls, [7]);

    const retreating = makeCreep(ctx, "carrier", 20, 20, room,
        {roomName: "W31N51", x: 20, y: 20}, null);
    assert.equal(retreating.move(7), ctx.ERR_NO_PATH,
        "区外往远离核心方向一步被拒绝（7=LEFT，距矩形更远）");
    assert.equal(retreating.move(1), ctx.ERR_NO_PATH,
        "区外等距/不靠近的移动也不算回核心（1=TOP，距离不变）");
    assert.equal(retreating.move(3), 0, "区外朝矩形严格靠近的一步允许（3=RIGHT）");

    const cached = makeCreep(ctx, "carrier", 45, 30, room,
        {roomName: "W31N51", x: 44, y: 30}, null);
    assert.equal(ctx.StationDefense.safeZoneTick(cached), true,
        "警戒期只做补墙/填 hive/填塔：普通区内任务也被挂起（用户 2026-12-03）");
    cached.nativeMoveToCalls = [];
    cached.testCachedDirection = 3; // Simulate the old path's next step outside x=45 (RIGHT).
    const ret = cached.moveTo(44, 30, {range: 0, reusePath: 25});
    assert.equal(ret, ctx.ERR_NO_PATH, "即使底层试图发出 cached step，也必须逐步拦截");
    assert.equal(cached.nativeMoveCalls, undefined);
    assert.equal(cached.nativeMoveToCalls[0].options.reusePath, 0);
    assert.equal(cached.nativeMoveToCalls[0].target.x, 44,
        "数字 x/y overload 必须规范化并保留 y，而不是把 options 当 y");
    assert.equal(cached.nativeMoveToCalls[0].target.y, 30);
    const moveOpts = cached.nativeMoveToCalls[0].options;
    const outsideMatrix = moveOpts.costCallback("W31N51", new ctx.PathFinder.CostMatrix());
    assert.equal(outsideMatrix.get(46, 30), 255, "绕路格也被 fencing 排除");

    const cachedApi = makeCreep(ctx, "carrier", 45, 30, room,
        {roomName: "W31N51", x: 44, y: 30}, null);
    cachedApi.testCachedDirection = 3;
    assert.equal(cachedApi.$moveTo(pos(44, 30), {range: 0}), ctx.ERR_NO_PATH,
        "$moveTo 旧缓存别名也不能绕过安全闸");
    assert.equal(cachedApi.cachedMoveToCalls || 0, 0,
        "受保护民用的 $moveTo 必须切到受限入口");
}

// Alert fallback must not bypass the room's tower top-up threshold.
{
    const ctx=load(), room=makeRoom(ctx,[armed]);
    room.memory.towerRefillAt=400;
    room.tower=[{pos:pos(39,37),store:{energy:800,getFreeCapacity:()=>200}}];
    const c=makeCreep(ctx,"carrier",38,36,room,null,null);
    c.store={energy:100,getCapacity:()=>100};
    let filled;
    c.transfer=t=>{filled=t;};
    ctx.StationTower={needsRefill:(r,t)=>t.store.energy<=r.memory.towerRefillAt};
    ctx.StationDefense.safeZoneTick(c);
    assert.equal(filled,undefined);
    room.tower[0].store.energy=400;
    ctx.StationDefense.safeZoneTick(c);
    assert.equal(filled,room.tower[0]);
}

// Storage and its immediate neighbours have no closer walkable inner stand.
for (const [x,y] of [[38,37],[39,38]]) {
    const ctx=load(), wall={id:"core",structureType:"rampart",my:true,pos:pos(x,y),hits:10000,hitsMax:30000000};
    const room=makeRoom(ctx,[armed],[wall]);
    room.level=7;
    const c=makeCreep(ctx,"worker",38,36,room,{roomName:room.name},null);
    c.store={energy:50};
    assert.equal(ctx.StationDefense.safeZoneTick(c),true);
    assert.deepEqual(c.repairCalls,[wall]);
    c.pos=pos(30,36);
    ctx.StationDefense.safeZoneTick(c);
    assert.equal(c.repairCalls.length,1,"still fence civilians outside the core");
}

// Being within repair range is not enough: a worker on the outward-facing side
// must move to a core-side stand. If no walkable inside stand exists, it idles
// at the core anchor instead of falling back to arbitrary range-3 repair.
{
    const ctx = load();
    const rampart = {structureType: "rampart", my: true, pos: pos(40, 34), hits: 80, hitsMax: 30000000};
    const room = makeRoom(ctx, [armed], [rampart]);
    const outwardWorker = makeCreep(ctx, "worker", 40, 31, room,
        {roomName: "W31N51", id: "internal-wall"}, rampart);
    assert.equal(outwardWorker.pos.getRangeTo(rampart.pos), 3,
        "回归场景：在 repair 距离内但在墙的外侧");
    assert.equal(ctx.StationDefense.safeZoneTick(outwardWorker), true);
    assert.equal(outwardWorker.repairCalls.length, 0,
        "外侧 worker 不能因 range≤3 直接修墙");
    const stand = outwardWorker.nativeMoveToCalls[0].target;
    assert.ok(ctx.StationDefense.inSafeZone(room, stand), "实际 moveTo 目标必须在核心区内");
    assert.ok(stand.getRangeTo(room.storage.pos) < rampart.pos.getRangeTo(room.storage.pos),
        "实际 moveTo 目标必须朝 storage/核心一侧");

    ctx.noWalkable = true;
    const noStand = makeCreep(ctx, "worker", 40, 31, room,
        {roomName: "W31N51", id: "internal-wall"}, rampart);
    assert.equal(ctx.StationDefense.safeZoneTick(noStand), true);
    assert.equal(noStand.repairCalls.length, 0, "没有内侧站位时不在任意侧修");
    assert.equal(noStand.nativeMoveToCalls[0].target.x, 38,
        "没有内侧候选站位时退回核心 anchor，不退回 range:3 到 wall");
}

// A task without a live object but with an outside coordinate cannot slip
// through; external haulers/builders already in another room return to W31 core.
{
    const ctx = load();
    const room = makeRoom(ctx, [armed]);
    const noObject = makeCreep(ctx, "harvestEnergyKeeper", 38, 37, room,
        {roomName: "W31N51", x: 35, y: 9}, null);
    assert.equal(ctx.StationDefense.safeZoneTick(noObject), true);
    assert.equal(noObject.nativeMoveToCalls[0].target.x, 38,
        "没有 getObjectById 也要按任务坐标识别区外目标");

    const outerRoom = makeRoom(ctx, [], [], "W31N52");
    const outer = makeCreep(ctx, "outerHarvestEnergyCarrier", 25, 25, outerRoom,
        {roomName: "W31N52", x: 25, y: 25}, null, "W31N51");
    assert.equal(ctx.StationDefense.safeZoneTick(outer), true,
        "外矿搬运在途时回主房核心，不继续执行外矿任务");
    assert.equal(outer.nativeMoveToCalls[0].target.roomName, "W31N51");
    const arrivalMatrix = outer.nativeMoveToCalls[0].options.costCallback(
        "W31N51", new ctx.PathFinder.CostMatrix());
    assert.equal(arrivalMatrix.get(30, 30), 0,
        "还在邻房时不能把 W31 的房间入口边界全部封死");

    const localReturn = makeCreep(ctx, "outerHarvestEnergyCarrier", 20, 20, room,
        {roomName: "W31N52", x: 25, y: 25}, null, "W31N51");
    assert.equal(ctx.StationDefense.safeZoneTick(localReturn), true);
    assert.equal(localReturn.nativeMoveToCalls[0].target.x, 38,
        "同房区外任务被改写为核心 anchor");
    assert.equal(localReturn.nativeMoveToCalls[0].options.maxRooms, 1,
        "可信回撤可以绕障碍但不能离开 W31 再绕回来");
    const localReturnMatrix = localReturn.nativeMoveToCalls[0].options.costCallback(
        "W31N51", new ctx.PathFinder.CostMatrix());
    assert.equal(localReturnMatrix.get(20, 20), 0, "当前 outside tile 保留为寻路起点");
    assert.equal(localReturnMatrix.get(19, 20), 20,
        "同房 obstacle detour 保持可走但有外侧代价，不被硬 fence 卡死");

    const arrivedOutside = makeCreep(ctx, "outerHarvestEnergyCarrier", 29, 30, room,
        {roomName: "W31N52", x: 25, y: 25}, null, "W31N51");
    assert.equal(ctx.StationDefense.safeZoneTick(arrivedOutside), true,
        "进入 W31 但还在矩形外时继续受限回撤");
    const retreatMatrix = arrivedOutside.nativeMoveToCalls[0].options.costCallback(
        "W31N51", new ctx.PathFinder.CostMatrix());
    assert.equal(retreatMatrix.get(29, 30), 0, "当前 outside 格保留为寻路起点");
    assert.equal(retreatMatrix.get(30, 30), 20, "通向矩形的格可走并优先于外侧绕行");
    assert.equal(retreatMatrix.get(28, 30), 20, "障碍绕行时更远侧仍可用但有惩罚");
    assert.equal(retreatMatrix.get(29, 31), 20, "区外 lateral detour 不会被硬 fence 卡死");

    const builder = makeCreep(ctx, "crossShardBuilder", 24, 24, outerRoom,
        {roomName: "W31N52", x: 20, y: 20}, null, "W31N51");
    assert.equal(ctx.StationDefense.safeZoneTick(builder), true,
        "在途援建 worker 同样回核心");
}

// Alert persists for 50 ticks and restores the original pull setting afterward.
{
    const ctx = load();
    const room = makeRoom(ctx, [armed]);
    const worker = makeCreep(ctx, "worker", 38, 37, room,
        {roomName: "W31N51", x: 44, y: 29}, {pos: pos(44, 29)});
    worker.memory.dontPullMe = false;
    assert.equal(ctx.StationDefense.safeZoneTick(worker), true,
        "警戒期普通任务挂起，只保留补墙/填 hive/填塔（用户 2026-12-03）");
    assert.equal(worker.memory.dontPullMe, true);
    room.getHostileCreeps = () => [];
    ctx.Game.time = 1005;
    assert.equal(ctx.StationDefense.safeZoneTick(worker), true, "短警戒延續期间仍保持防御运营");
    const puller = makeCreep(ctx, "carrier", 38, 37, room, null, null);
    assert.equal(puller.pull(worker), ctx.ERR_BUSY, "其他爬不能 pull 受保护民用");
    assert.equal(puller.nativePullCalls || 0, 0);

    ctx.Game.time = 1051;
    assert.equal(ctx.StationDefense.safeZoneTick(worker), false, "超过 50 tick 后恢复任务");
    assert.equal(worker.memory.dontPullMe, false, "警戒解除后恢复 pull 配置");
    assert.equal(worker.memory._w31SafeZonePullState, undefined);
}

// Combat/scout roles and other shards/rooms are not subject to this policy.
{
    const ctx = load();
    const room = makeRoom(ctx, [armed]);
    for (const role of ["scouter", "raL1", "team", "attacker"]) {
        const combat = makeCreep(ctx, role, 45, 30, room, null, null);
        assert.equal(ctx.StationDefense.safeZoneTick(combat), false, `${role} is exempt`);
        assert.equal(combat.move(5), 0, `${role} movement is untouched`);
    }
    assert.equal(ctx.StationDefense.isCivilianMoveRestricted(
        makeCreep(ctx, "worker", 38, 37, room, null, null)), true,
    "movement engine policy hook sees current armed hostiles without requiring prior tick setup");

    const shard3 = load("shard3");
    const s3room = makeRoom(shard3, [armed]);
    const ordinary = makeCreep(shard3, "carrier", 45, 30, s3room, null, null);
    assert.equal(shard3.StationDefense.safeZoneTick(ordinary), false);
    assert.equal(ordinary.move(5), 0, "same room name on another shard is unaffected");
}

console.log("W31N51 safe-zone movement checks passed");
