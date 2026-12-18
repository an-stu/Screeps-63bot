// Behavioral regression tests for the blueprint-only cross-shard bootstrap.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "modules", "strategy_buildCrossShard.js"), "utf8");
const claimSource = fs.readFileSync(path.join(__dirname, "..", "modules", "strategy_claim.js"), "utf8");
const FIND_MY_SPAWNS = "mySpawns";
const FIND_MY_CREEPS = "myCreeps";
const FIND_MY_CONSTRUCTION_SITES = "mySites";
const FIND_SOURCES = "sources";
const FIND_STRUCTURES = "structures";
const FIND_DROPPED_RESOURCES = "drops";
const FIND_TOMBSTONES = "tombstones";
const FIND_RUINS = "ruins";
const FIND_HOSTILE_CREEPS = "hostiles";
const ATTACK = "attack";
const RANGED_ATTACK = "ranged_attack";
const STRUCTURE_SPAWN = "spawn";
const STRUCTURE_EXTENSION = "extension";
const STRUCTURE_ROAD = "road";
const RESOURCE_ENERGY = "energy";
const OK = 0;
const ERR_NOT_IN_RANGE = -9;

class RoomPosition {
    constructor(x, y, roomName) { this.x = x; this.y = y; this.roomName = roomName; }
    getRangeTo(target) {
        const pos = target && target.pos ? target.pos : target;
        return Math.max(Math.abs(this.x - pos.x), Math.abs(this.y - pos.y));
    }
    createConstructionSite(structureType) {
        world.created.push({x:this.x, y:this.y, roomName:this.roomName, structureType:structureType});
        return OK;
    }
}

let world;
function makeWorld(opts = {}) {
    world = {
        created:[], missions:[], plannerCalls:0, ensureCalls:0, destroyCalls:0,
        operations:[], warnings:[], now:1000000, planSucceeds:opts.planSucceeds !== false,
        ensureCreatesSite:opts.ensureCreatesSite !== false,
        legacyPath:{path:[{shard:"shard3", roomName:"E50S30", x:15, y:5}]},
        spawnCalls:0, spawnResult:undefined,
        bodyPartCosts:{work:100, carry:50, move:50},
    };
    const sandbox = {
        Creep:function () {},
        RoomPosition,
        Game:{time:1000, cpu:{bucket:8000}, creeps:{}, rooms:{}, shard:{name:"shard2"}},
        Memory:{rooms:{}},
        FIND_MY_SPAWNS, FIND_MY_CREEPS, FIND_MY_CONSTRUCTION_SITES, FIND_SOURCES, FIND_STRUCTURES,
        FIND_DROPPED_RESOURCES, FIND_TOMBSTONES, FIND_RUINS, FIND_HOSTILE_CREEPS, ATTACK, RANGED_ATTACK,
        STRUCTURE_SPAWN, STRUCTURE_EXTENSION, STRUCTURE_ROAD, RESOURCE_ENERGY,
        OK, ERR_NOT_IN_RANGE, WORK:"work", CARRY:"carry", MOVE:"move",
        Date:{now:() => world.now},
        Logger:{warning(...args) { world.warnings.push(args); }},
        ManagerCreeps:{calcBodyPart(set) {
            let body = [];
            Object.keys(set).forEach(type => { for (let i = 0; i < set[type]; i++) body.push(type); });
            return body;
        }},
        ManagerCrossShard:{addCrossShardRequest(toShard, mission, id) { world.missions.push({toShard, mission, id}); return id; }},
        ManagerAutoPlanner:{computeRoom(context) {
            world.plannerCalls++;
            if (world.planSucceeds) {
                sandbox.Memory.rooms[context.room.name].structMap = {spawn:"encoded-spawn"};
            }
        }},
        StrategyClaim:{
            recordOperation(flag, state, details) { world.operations.push({roomName:flag.pos.roomName, state, details}); },
            destroyForeignStructures(room) { world.destroyCalls++; return 0; },
            ensureConstructionSites(room) {
                world.ensureCalls++;
                if (world.ensureCreatesSite && !room.sites.some(site => site.structureType == STRUCTURE_SPAWN)) {
                    room.sites.push({id:"spawnSite", structureType:STRUCTURE_SPAWN,
                        pos:new RoomPosition(30, 15, room.name)});
                }
            },
        },
        StrategyClaimCrossShard:{getPath() { return world.legacyPath; }},
        Utils:{getBodyEnergyNeed(body) { return body.reduce((sum, part) => sum + world.bodyPartCosts[part], 0); }},
        StationHive:{trySpawn(room, targetRoomName, body, role, tasks) {
            world.spawnCalls++;
            world.lastSpawn = {room:room.name, targetRoomName, body, role, tasks};
            return world.spawnResult;
        }},
        console:{log(){}},
    };
    sandbox.global = sandbox;
    const claimHooks = sandbox.StrategyClaim;
    const context = vm.createContext(sandbox);
    vm.runInContext(`(function(){\n${claimSource}\n})()`, context, {filename:"strategy_claim.js"});
    Object.assign(sandbox.StrategyClaim, claimHooks);
    vm.runInContext(source, context, {filename:"strategy_buildCrossShard.js"});
    return sandbox;
}

function makeRoom(sb, name = "E51S29", opts = {}) {
    const room = {
        name, my:opts.my !== false,
        memory:sb.Memory.rooms[name] = opts.memory || sb.Memory.rooms[name] || {},
        controller:{id:"controller:" + name, level:opts.level || 1, ticksToDowngrade:opts.ticksToDowngrade || 20000,
            upgradeBlocked:false, pos:new RoomPosition(32, 16, name)},
        sites:opts.sites || [], spawns:opts.spawns || [], sources:opts.sources || [],
        drops:opts.drops || [], tombstones:opts.tombstones || [], ruins:opts.ruins || [], structures:opts.structures || [],
        hostiles:opts.hostiles || [],
        level:opts.level || 1,
        energyAvailable:opts.energyAvailable === undefined ? 5000 : opts.energyAvailable,
        energyCapacityAvailable:opts.energyCapacityAvailable === undefined ? 5000 : opts.energyCapacityAvailable,
        currentEnergyAvailable:opts.currentEnergyAvailable,
        find(type) {
            if (type === FIND_MY_SPAWNS) return this.spawns;
            if (type === FIND_MY_CREEPS) return Object.values(sb.Game.creeps).filter(c => c.pos?.roomName === name);
            if (type === FIND_MY_CONSTRUCTION_SITES) return this.sites;
            if (type === FIND_SOURCES) return this.sources;
            if (type === FIND_DROPPED_RESOURCES) return this.drops;
            if (type === FIND_TOMBSTONES) return this.tombstones;
            if (type === FIND_RUINS) return this.ruins;
            if (type === FIND_HOSTILE_CREEPS) return this.hostiles;
            if (type === FIND_STRUCTURES) return this.structures;
            return [];
        },
        getEnergyAvailable() { return this.energyAvailable; },
        getEnergyCapacityAvailable() { return this.energyCapacityAvailable; },
    };
    sb.Game.rooms[name] = room;
    return room;
}

function makeBuilder(sb, roomName, opts = {}) {
    const creep = new sb.Creep();
    creep.name = opts.name || "builder";
    creep.memory = opts.memory || {role:"crossShardBuilder", roomName:roomName,
        tasks:[{taskName:"buildCrossShardRoom", roomName:roomName, slotId:opts.slotId || "slot-1"}]};
    creep.pos = opts.pos || new RoomPosition(30, 16, roomName);
    creep.store = {
        [RESOURCE_ENERGY]:opts.energy || 0,
        getFreeCapacity() { return 300 - this[RESOURCE_ENERGY]; },
    };
    creep.lastTask = function () { return this.memory.tasks[this.memory.tasks.length - 1]; };
    creep.upgradeController = () => OK;
    return creep;
}

function runExec(sb, time) {
    sb.Game.time = time;
    sb.StrategyBuildCrossShard.exec();
}

// 1. Legacy migration is automatic, route fallback is saved once, and the
//    task stack is ordered for LIFO execution (move first, then build).
{
    const sb = makeWorld({ensureCreatesSite:true});
    const room = makeRoom(sb, "E51S29", {memory:{structMap:{spawn:"encoded"}}});
    sb.Memory.crossShardBuild = {room:"E51S29", originShard:"shard3", spawnRoom:"E49S31", builders:2};
    runExec(sb, 1000);
    const cfg = sb.Memory.crossShardBuilds.E51S29;
    assert.ok(cfg, "legacy config migrates into the keyed config map");
    assert.equal(sb.Memory.crossShardBuild, undefined, "legacy singleton is removed after migration");
    assert.equal(JSON.stringify(cfg.path), JSON.stringify(world.legacyPath), "legacy route fallback is persisted");
    assert.equal(world.destroyCalls, 1, "owned-room cleanup helper is reused");
    assert.equal(world.missions.length, 1, "one worker request is sent");
    const request = world.missions[0];
    assert.equal(request.toShard, "shard3");
    assert.equal(request.mission.func, "spawnCrossShardBuilder");
    assert.equal(request.mission.data.spawnRoom, "E49S31");
    assert.ok(request.mission.data.requestId && request.mission.data.expiresAt > world.now,
        "request has a unique id and real-time expiration");
    const tasks = request.mission.data.tasks;
    assert.equal(tasks.length, 2);
    assert.equal(tasks[tasks.length - 1].taskName, "moveCrossShardByPath", "LIFO task ordering moves across shard first");
    assert.equal(JSON.stringify(tasks[tasks.length - 1].path), JSON.stringify(world.legacyPath.path));
    assert.equal(tasks[0].taskName, "buildCrossShardRoom");
    assert.equal(tasks[0].roomName, "E51S29");
    assert.ok(tasks[0].slotId, "each builder task has a stable source-dedup slot");
    assert.equal(request.mission.data.body.length, 48, "request advertises the 1:1:2 full-size worker");
    assert.equal(sb.StrategyBuildCrossShard.bodyCost(request.mission.data.body), 3000);
    assert.equal(request.mission.data.body.filter(part => part == "work").length, 12);
    assert.equal(request.mission.data.body.filter(part => part == "carry").length, 12);
    assert.equal(request.mission.data.body.filter(part => part == "move").length, 24);
    // 交错排列：1W1C2M 循环，而不是三段式
    const chunk = ["work", "carry", "move", "move"];
    for (let i = 0; i < request.mission.data.body.length; i += 4) {
        assert.deepEqual(Array.from(request.mission.data.body.slice(i, i + 4)), chunk,
            "body 每 4 个部件必须是一组 1W1C2M（损伤时保持比例）");
    }
}

// 2. start() is idempotent, copies the saved route, and honors explicitly
//    configured paths without consulting the legacy claim route.
{
    const sb = makeWorld({ensureCreatesSite:true});
    const room = makeRoom(sb, "E51S29", {memory:{structMap:{spawn:"encoded"}}});
    const inputPath = {path:[{shard:"shard1", roomName:"E20N20", x:11, y:12}]};
    const cfg = sb.StrategyBuildCrossShard.start("E51S29", {
        originShard:"shard3", spawnRoom:"E49S31", builders:4, path:inputPath,
    });
    assert.ok(cfg, "valid start returns its persisted config");
    inputPath.path[0].x = 49;
    assert.equal(cfg.path.path[0].x, 11, "saved path is not aliased to caller memory");
    runExec(sb, 1000);
    const dispatchedPath = world.missions[0].mission.data.tasks[1].path;
    cfg.path.path[0].x = 48;
    assert.equal(dispatchedPath[0].x, 11, "worker task gets its own immutable path copy");
    assert.equal(world.missions[0].mission.data.targetRoomName, room.name);
    assert.equal(world.missions[0].mission.data.role, "crossShardBuilder");
    assert.equal(sb.StrategyBuildCrossShard.start("E51S29", {
        originShard:"shard3", spawnRoom:"E49S31", builders:4,
        path:{path:[{shard:"shard0", roomName:"W1N1", x:1, y:1}]},
    }), cfg, "repeated start reuses config and does not reroute in-flight workers");
    assert.equal(cfg.path.path[0].shard, "shard1");
}

// 3. The local worker quota and pending requests are counted together. A
//    target creep arriving frees a slot, and a real-deadline retry reuses the
//    same slotId with a fresh requestId rather than flooding every strategy pass.
{
    const sb = makeWorld({ensureCreatesSite:true});
    makeRoom(sb, "E51S29", {memory:{structMap:{spawn:"encoded"}},
        sites:[{id:"spawnSite", structureType:STRUCTURE_SPAWN, pos:new RoomPosition(30, 15, "E51S29")}]});
    const cfg = sb.StrategyBuildCrossShard.start("E51S29", {
        originShard:"shard3", spawnRoom:"E49S31", builders:2,
        path:{path:[{shard:"shard3", roomName:"E50S30", x:15, y:5}]},
    });
    runExec(sb, 1000);
    assert.equal(world.missions.length, 1);
    const first = world.missions[0].mission.data;
    runExec(sb, 1005);
    runExec(sb, 1010);
    assert.equal(world.missions.length, 2, "dispatch fills the configured two-worker in-flight quota");
    assert.equal(cfg.pending.length, 2);
    assert.notEqual(cfg.pending[0].slotId, cfg.pending[1].slotId, "each concurrent worker has a distinct idempotency slot");

    const local = makeBuilder(sb, "E51S29", {slotId:first.slotId});
    sb.Game.creeps.local = local;
    runExec(sb, 1015);
    assert.equal(cfg.pending.length, 1, "arrival removes the matching pending slot");
    assert.equal(world.missions.length, 2, "the remaining in-flight worker still fills the quota");

    sb.Game.creeps = {};
    const waiting = cfg.pending[0];
    const priorId = waiting.requestId;
    world.now += 15 * 60 * 1000 + 1;
    runExec(sb, 1020);
    assert.ok(world.missions.length >= 3, "expired in-flight request is safely retried");
    const retries = world.missions.map(entry => entry.mission.data).filter(entry => entry.slotId == waiting.slotId);
    const retry = retries[retries.length - 1];
    assert.equal(retry.slotId, waiting.slotId, "retry retains the idempotency slot");
    assert.notEqual(retry.requestId, priorId, "retry gets a fresh request id");
}

// Full pending quota must still check deadlines. Otherwise a failed spawn
// request would permanently occupy its only slot before the retry loop runs.
{
    const sb = makeWorld({ensureCreatesSite:true});
    makeRoom(sb, "E51S29", {memory:{structMap:{spawn:"encoded"}}});
    const cfg = sb.StrategyBuildCrossShard.start("E51S29", {
        originShard:"shard3", spawnRoom:"E49S31", builders:1,
        path:{path:[{shard:"shard3", roomName:"E50S30", x:15, y:5}]},
    });
    runExec(sb, 1000);
    const original = world.missions[0].mission.data;
    world.now = original.expiresAt + 1;
    runExec(sb, 1005);
    assert.equal(world.missions.length, 2, "a full quota must not suppress an expired-request retry");
    assert.equal(cfg.pending.length, 1);
    const retry = world.missions[1].mission.data;
    assert.equal(retry.slotId, original.slotId);
    assert.notEqual(retry.requestId, original.requestId);
}

// Restarting construction for the same room must not reuse source-side receipt
// slots from a previous completed operation.
{
    const sb = makeWorld({ensureCreatesSite:true});
    const room = makeRoom(sb, "E51S29", {level:3, memory:{structMap:{spawn:"encoded"}}});
    const options = {originShard:"shard3", spawnRoom:"E49S31", builders:1,
        path:{path:[{shard:"shard3", roomName:"E50S30", x:15, y:5}]}};
    sb.StrategyBuildCrossShard.start(room.name, options);
    runExec(sb, 1000);
    const originalSlot = world.missions[0].mission.data.slotId;
    room.spawns = [{id:"spawn1"}];
    runExec(sb, 1005);
    assert.equal(sb.Memory.crossShardBuilds[room.name], undefined);
    room.spawns = [];
    sb.StrategyBuildCrossShard.start(room.name, options);
    runExec(sb, 1010);
    assert.notEqual(world.missions[1].mission.data.slotId, originalSlot,
        "old receipt must not acknowledge a new operation's first worker without spawning it");
}

// Retiring builders keep working but no longer occupy replacement coverage.
// Pending replacements and newly arrived healthy builders prevent extra waves.
{
    const sb = makeWorld({ensureCreatesSite:true});
    const room = makeRoom(sb, "E51S29", {memory:{structMap:{spawn:"encoded"}}});
    const cfg = sb.StrategyBuildCrossShard.start(room.name, {
        originShard:"shard3", spawnRoom:"E49S31", builders:2,
        path:{path:[{shard:"shard3", roomName:"E50S30", x:15, y:5}]},
    });
    const old1 = makeBuilder(sb, room.name, {name:"old1", slotId:"old-slot-1"});
    const old2 = makeBuilder(sb, room.name, {name:"old2", slotId:"old-slot-2"});
    old1.ticksToLive = 350;
    old2.ticksToLive = 100;
    sb.Game.creeps = {old1, old2};
    assert.equal(sb.StrategyBuildCrossShard.countLocalBuilders(room.name), 2);
    runExec(sb, 1000);
    runExec(sb, 1005);
    runExec(sb, 1010);
    assert.equal(world.missions.length, 2, "two retiring workers request exactly two replacements");
    assert.equal(old1.memory.role, "crossShardBuilder", "old workers must continue contributing");
    assert.equal(old2.memory.tasks[0].taskName, "buildCrossShardRoom");
    assert.ok(world.missions.every(m => m.mission.data.body.length === 48));
    const next = makeBuilder(sb, room.name, {name:"next", slotId:cfg.pending[0].slotId});
    next.ticksToLive = 1200;
    sb.Game.creeps.next = next;
    runExec(sb, 1015);
    assert.equal(cfg.pending.length, 1);
    assert.equal(world.missions.length, 2, "healthy arrivals and remaining transit slots still fill coverage");
}

// 4. Failed heavy planning is throttled and there is no random-placement path.
{
    const sb = makeWorld({planSucceeds:false, ensureCreatesSite:true});
    makeRoom(sb);
    sb.StrategyBuildCrossShard.start("E51S29", {
        originShard:"shard3", spawnRoom:"E49S31", builders:2,
        path:{path:[{shard:"shard3", roomName:"E50S30", x:15, y:5}]},
    });
    runExec(sb, 1000);
    runExec(sb, 1005);
    runExec(sb, 1010);
    assert.equal(world.plannerCalls, 1, "failed computeRoom is not called every five ticks");
    assert.equal(world.created.length, 0, "no spiral/manual construction-site fallback is allowed");
    assert.equal(world.ensureCalls, 0, "site creation waits for a blueprint");
    assert.equal(world.missions.length, 0, "workers are not sent without a spawn blueprint site");
    assert.ok(world.operations.some(entry => entry.state == "PLANNER_FAILED"));
    assert.equal(world.operations.at(-1).state, "PLANNER_FAILED", "do not overwrite failure with a generic waiting state");
    runExec(sb, 1250);
    assert.equal(world.plannerCalls, 2, "planning retries after the persisted throttle interval");
    assert.equal(world.warnings.length, 1, "same blueprint failure does not spam the console");
}

// 5. Acknowledgements are idempotent; expired requests can be refreshed and
//    the source retries a busy spawn rather than consuming the mission.
{
    const sb = makeWorld();
    sb.Game.shard.name = "shard3";
    const sourceRoom = makeRoom(sb, "E49S31", {level:8, spawns:[
        {id:"spawn1", isActive:() => true}, {id:"spawn2", isActive:() => true}, {id:"spawn3", isActive:() => true},
    ]});
    sourceRoom.currentEnergyAvailable = 5000;
    const data = {
        requestId:"shard2:E51S29:1000:1", slotId:"shard2:E51S29:1", expiresAt:world.now + 10000,
        targetShard:"shard2", targetRoomName:"E51S29", originShard:"shard3", spawnRoom:"E49S31",
        body:["work", "carry", "move"], role:"crossShardBuilder",
        tasks:[{taskName:"buildCrossShardRoom", roomName:"E51S29"}],
    };
    world.spawnResult = undefined;
    assert.equal(sb.missionFunc.spawnCrossShardBuilder(data), false, "busy spawn leaves mission retryable");
    assert.equal(world.spawnCalls, 1);
    assert.equal(world.missions.length, 0, "a failed spawn is not acknowledged to the target");
    world.spawnResult = "shard3_1001_1";
    assert.equal(sb.missionFunc.spawnCrossShardBuilder(data), true, "successful spawn acknowledges request");
    assert.equal(world.spawnCalls, 2);
    assert.equal(world.lastSpawn.body.length, 48, "an old small-body request still spawns the preferred 1:1:2 body when affordable");
    assert.equal(world.lastSpawn.body.filter(part => part == "work").length, 12);
    assert.equal(world.lastSpawn.body.filter(part => part == "carry").length, 12);
    assert.equal(world.lastSpawn.body.filter(part => part == "move").length, 24);
    assert.equal(world.missions.at(-1).mission.func, "crossShardBuilderSpawned");
    assert.equal(world.missions.at(-1).mission.data.creepName, "shard3_1001_1");

    const duplicate = Object.assign({}, data, {requestId:"shard2:E51S29:1000:2"});
    assert.equal(sb.missionFunc.spawnCrossShardBuilder(duplicate), true, "same slot replays receipt without another spawn");
    assert.equal(world.spawnCalls, 2, "source-side slot receipt prevents duplicate spawning");
    assert.equal(world.missions.at(-1).mission.data.creepName, "shard3_1001_1");

    assert.equal(sb.missionFunc.crossShardBuilderSpawned({roomName:"E51S29", slotId:data.slotId,
        requestId:data.requestId, spawned:true, creepName:"shard3_1001_1"}), true);
    const cfg = sb.StrategyBuildCrossShard.start("E51S29", {originShard:"shard3", spawnRoom:"E49S31",
        path:{path:[{shard:"shard3", roomName:"E50S30", x:15, y:5}]}});
    cfg.pending.push({slotId:data.slotId, requestId:data.requestId, state:"REQUESTED", deadline:world.now});
    sb.missionFunc.crossShardBuilderSpawned({roomName:"E51S29", slotId:data.slotId,
        requestId:data.requestId, spawned:true, creepName:"shard3_1001_1"});
    assert.equal(cfg.pending[0].state, "SPAWNING", "target records the successful source receipt");
    assert.ok(cfg.pending[0].deadline > world.now);
    const acceptedDeadline = cfg.pending[0].deadline;
    sb.missionFunc.crossShardBuilderSpawned({roomName:"E51S29", slotId:data.slotId,
        requestId:data.requestId, spawned:true, creepName:"shard3_1001_1"});
    assert.equal(cfg.pending[0].deadline, acceptedDeadline, "duplicate receipt is harmless");

    const badSpawn = Object.assign({}, data, {requestId:"bad-room", slotId:"bad-slot", spawnRoom:"E49S30"});
    const callsBeforeBadRoom = world.spawnCalls;
    assert.equal(sb.missionFunc.spawnCrossShardBuilder(badSpawn), false, "wrong or unavailable spawn room is never accepted");
    assert.equal(world.spawnCalls, callsBeforeBadRoom);

    // 出兵房 RCL<=4 只能产小体型 = 不接援建请求（用户 2026-11-18）
    makeRoom(sb, "E49S30", {level:4, spawns:[{id:"lowSpawn", isActive:() => true}]});
    const lowLevel = Object.assign({}, data, {requestId:"low-rcl", slotId:"low-rcl-slot", spawnRoom:"E49S30"});
    const callsBeforeLow = world.spawnCalls;
    assert.equal(sb.missionFunc.spawnCrossShardBuilder(lowLevel), false, "出兵房 RCL<=4 不得接援建");
    assert.equal(world.spawnCalls, callsBeforeLow);

    const expired = Object.assign({}, data, {requestId:"expired", slotId:"expired-slot", expiresAt:world.now - 1});
    assert.equal(sb.missionFunc.spawnCrossShardBuilder(expired), true, "expired request returns a retry signal to target");
    assert.equal(world.missions.at(-1).mission.data.expired, true);

    const receiptMemory = sb.Memory.crossShardBuilderReceipts;
    assert.ok(Object.keys(receiptMemory).length <= 200, "source dedup memory stays bounded");
}

// The source derives a body from live availability, the spent-this-tick cache,
// and room capacity. Scaled bodies keep the requested WORK:CARRY:MOVE ratio.
{
    const cases = [
        {label:"capacity limit", available:5000, cached:5000, capacity:1800, cost:1750, work:7, carry:7, move:14},
        {label:"spent-this-tick cache", available:3000, cached:1200, capacity:5000, cost:1000, work:4, carry:4, move:8},
        {label:"small affordable body", available:5000, cached:5000, capacity:250, cost:250, work:1, carry:1, move:2},
    ];
    for (const sample of cases) {
        const sb = makeWorld();
        sb.Game.shard.name = "shard3";
        makeRoom(sb, "E49S31", {level:8, energyAvailable:sample.available,
            currentEnergyAvailable:sample.cached, energyCapacityAvailable:sample.capacity,
            spawns:[{id:"spawn1"}]});
        world.spawnResult = "spawned-" + sample.label;
        const data = {
            requestId:"request-" + sample.label, slotId:"slot-" + sample.label,
            expiresAt:world.now + 10000, targetShard:"shard2", targetRoomName:"E51S29",
            originShard:"shard3", spawnRoom:"E49S31", body:["work", "carry", "move"],
            role:"crossShardBuilder", tasks:[{taskName:"buildCrossShardRoom", roomName:"E51S29"}],
        };
        assert.equal(sb.missionFunc.spawnCrossShardBuilder(data), true, sample.label + " body spawns successfully");
        const body = world.lastSpawn.body;
        assert.equal(body.length, sample.work + sample.carry + sample.move, sample.label + " body stays within budget/capacity");
        assert.ok(sb.StrategyBuildCrossShard.bodyCost(body) <= Math.min(sample.available, sample.cached, sample.capacity));
        assert.equal(body.filter(part => part == "work").length, sample.work);
        assert.equal(body.filter(part => part == "carry").length, sample.carry);
        assert.equal(body.filter(part => part == "move").length, sample.move);
    }

    const sb = makeWorld();
    sb.Game.shard.name = "shard3";
    makeRoom(sb, "E49S31", {level:8, energyAvailable:5000, currentEnergyAvailable:5000,
        energyCapacityAvailable:199, spawns:[{id:"spawn1"}]});
    const tooPoor = {
        requestId:"request-too-poor", slotId:"slot-too-poor", expiresAt:world.now + 10000,
        targetShard:"shard2", targetRoomName:"E51S29", originShard:"shard3", spawnRoom:"E49S31",
        body:["work", "carry", "move"], role:"crossShardBuilder",
        tasks:[{taskName:"buildCrossShardRoom", roomName:"E51S29"}],
    };
    assert.equal(sb.missionFunc.spawnCrossShardBuilder(tooPoor), false, "less than 200 energy cannot fund even the minimum body");
    assert.equal(world.spawnCalls, 0);
    assert.equal(world.missions.length, 0, "an unaffordable body is not acknowledged");
}

// Full-size preference: a momentarily drained room that can afford the 50-part
// body at capacity waits for energy instead of downgrading, until the request
// deadline approaches. A room that can never afford it spawns the largest
// affordable body immediately.
{
    function builderRequest(overrides) {
        return Object.assign({
            requestId:"request-full", slotId:"slot-full", expiresAt:world.now + 400000,
            targetShard:"shard2", targetRoomName:"E51S29", originShard:"shard3", spawnRoom:"E49S31",
            body:["work", "carry", "move"], role:"crossShardBuilder",
            tasks:[{taskName:"buildCrossShardRoom", roomName:"E51S29"}],
        }, overrides);
    }

    const waiting = makeWorld();
    waiting.Game.shard.name = "shard3";
    makeRoom(waiting, "E49S31", {level:8, energyAvailable:5000, currentEnergyAvailable:1200,
        energyCapacityAvailable:5000, spawns:[{id:"spawn1"}]});
    assert.equal(waiting.missionFunc.spawnCrossShardBuilder(builderRequest()), false,
        "drained but capable room holds the request for a full-size worker");
    assert.equal(world.spawnCalls, 0);
    assert.equal(world.missions.length, 0, "a waiting request is not acknowledged");

    const deadline = makeWorld();
    deadline.Game.shard.name = "shard3";
    makeRoom(deadline, "E49S31", {level:8, energyAvailable:5000, currentEnergyAvailable:1200,
        energyCapacityAvailable:5000, spawns:[{id:"spawn1"}]});
    world.spawnResult = "spawned-deadline";
    assert.equal(deadline.missionFunc.spawnCrossShardBuilder(builderRequest({expiresAt:world.now + 10000})), true,
        "near the deadline the largest affordable body spawns instead of stalling");
    assert.equal(world.lastSpawn.body.filter(part => part == "work").length, 4);
    assert.equal(world.lastSpawn.body.filter(part => part == "carry").length, 4);
    assert.equal(world.lastSpawn.body.filter(part => part == "move").length, 8);

    const full = makeWorld();
    full.Game.shard.name = "shard3";
    makeRoom(full, "E49S31", {level:8, energyAvailable:5000, currentEnergyAvailable:5000,
        energyCapacityAvailable:5000, spawns:[{id:"spawn1"}]});
    world.spawnResult = "spawned-full";
    assert.equal(full.missionFunc.spawnCrossShardBuilder(builderRequest()), true,
        "a funded room spawns the full 1:1:2 worker");
    assert.equal(world.lastSpawn.body.length, 48);
    assert.equal(world.lastSpawn.body.filter(part => part == "work").length, 12);
    assert.equal(world.lastSpawn.body.filter(part => part == "carry").length, 12);
    assert.equal(world.lastSpawn.body.filter(part => part == "move").length, 24);

    const poorRoom = makeWorld();
    poorRoom.Game.shard.name = "shard3";
    makeRoom(poorRoom, "E49S31", {level:8, energyAvailable:5000, currentEnergyAvailable:1200,
        energyCapacityAvailable:1800, spawns:[{id:"spawn1"}]});
    world.spawnResult = "spawned-poor-room";
    assert.equal(poorRoom.missionFunc.spawnCrossShardBuilder(builderRequest()), true,
        "a room that can never afford the full body does not wait");
    assert.equal(world.lastSpawn.body.filter(part => part == "work").length, 4);
}

// 6. Creep task explicitly enters the target room even while it is visible.
{
    const sb = makeWorld();
    makeRoom(sb, "E51S29", {sites:[]});
    const creep = makeBuilder(sb, "E51S29", {pos:new RoomPosition(10, 10, "E50S30")});
    let destination;
    creep.goTo = pos => { destination = pos; };
    creep.buildCrossShardRoom();
    assert.ok(destination && destination.roomName == "E51S29" && destination.x == 25,
        "remote visibility does not skip physical room entry");
}

// 7. Spawn site has priority over non-spawn blueprint sites. Near downgrade,
//    controller upgrade takes priority; no-site workers upgrade instead of spin.
{
    const sb = makeWorld();
    let room = makeRoom(sb, "E51S29", {sites:[
        {id:"extensionSite", structureType:STRUCTURE_EXTENSION, pos:new RoomPosition(29, 15, "E51S29")},
        {id:"spawnSite", structureType:STRUCTURE_SPAWN, pos:new RoomPosition(31, 15, "E51S29")},
    ]});
    let creep = makeBuilder(sb, "E51S29", {energy:100});
    let built;
    creep.build = site => { built = site; return OK; };
    creep.upgradeController = () => OK;
    creep.buildCrossShardRoom();
    assert.equal(built.id, "spawnSite", "first spawn site wins over extensions");

    room.controller.ticksToDowngrade = 1000;
    built = null;
    let upgradeCalls = 0;
    creep.upgradeController = () => { upgradeCalls++; return OK; };
    creep.buildCrossShardRoom();
    assert.equal(upgradeCalls, 1, "near-downgrade controller protection pauses construction");
    assert.equal(built, null);

    room.controller.ticksToDowngrade = 20000;
    room.sites = [];
    let source1 = {id:"source1", energy:3000, pos:new RoomPosition(20, 20, room.name)};
    let source2 = {id:"source2", energy:3000, pos:new RoomPosition(30, 30, room.name)};
    room.sources = [source1, source2, {id:"empty", energy:0, pos:new RoomPosition(29, 16, room.name)}];
    creep.store[RESOURCE_ENERGY] = 0;
    let upgraded = 0, harvested = null;
    creep.upgradeController = () => { upgraded++; return OK; };
    creep.harvest = source => { harvested = source; return OK; };
    creep.moveTo = () => {};
    creep.buildCrossShardRoom();
    assert.equal(upgraded, 0, "empty builder gathers energy while downgrade is safe");
    assert.equal(harvested.id, "source1", "nearest available source is used; depleted source is excluded");

    let second = makeBuilder(sb, "E51S29", {name:"builder2", energy:0});
    second.harvest = source => { harvested = source; return OK; };
    second.moveTo = () => {};
    sb.Game.creeps = {builder1:creep, builder2:second};
    second.buildCrossShardRoom();
    assert.equal(harvested.id, "source2", "builders spread across the least-assigned active source");

    // With no build sites, upgrade only once the downgrade timer is below
    // 3/4 of its full value; otherwise stay idle rather than wasting the load.
    room.sources = [];
    creep.store[RESOURCE_ENERGY] = 100;
    upgraded = 0;
    creep.upgradeController = () => { upgraded++; return OK; };
    room.controller.ticksToDowngrade = 20000;
    creep.buildCrossShardRoom();
    assert.equal(upgraded, 0, "full downgrade timer must not spend a no-site builder on upgrading");
    room.controller.ticksToDowngrade = 15000;
    creep.buildCrossShardRoom();
    assert.equal(upgraded, 0, "exactly 3/4 downgrade timer still builds/idles, not upgrades");
    room.controller.ticksToDowngrade = 14999;
    creep.buildCrossShardRoom();
    assert.equal(upgraded, 1, "below 3/4 downgrade timer a no-site builder helps upgrade the controller");
    assert.equal(world.created.length, 0, "creep logic never creates sites outside the blueprint");
}

// Gathering persists after one small harvest and ends at a full load. Urgent
// controller upkeep may still use a partial load before the gathering finishes.
{
    const sb = makeWorld();
    const room = makeRoom(sb, "E51S29", {
        sites:[{id:"spawnSite", structureType:STRUCTURE_SPAWN, pos:new RoomPosition(11, 15, "E51S29")}],
        sources:[{id:"source", energy:3000, pos:new RoomPosition(9, 10, "E51S29")}],
    });
    const creep = makeBuilder(sb, room.name);
    let harvests = 0, builds = 0, upgrades = 0;
    creep.harvest = () => { harvests++; return OK; };
    creep.build = () => { builds++; return OK; };
    creep.upgradeController = () => { upgrades++; return OK; };
    creep.buildCrossShardRoom();
    creep.store[RESOURCE_ENERGY] = 12;
    creep.buildCrossShardRoom();
    assert.deepEqual([harvests, builds], [2, 0], "a partial load must not send the worker back after one harvest");
    creep.store[RESOURCE_ENERGY] = 300;
    creep.buildCrossShardRoom();
    assert.equal(builds, 1, "a full builder must switch to construction immediately");
    creep.lastTask().gathering = true;
    creep.store[RESOURCE_ENERGY] = 12;
    room.controller.ticksToDowngrade = 1000;
    creep.buildCrossShardRoom();
    assert.equal(upgrades, 1, "urgent controller upkeep takes a partial load");
    room.controller.ticksToDowngrade = 20000;
    room.sources = [];
    creep.buildCrossShardRoom();
    assert.equal(builds, 2, "temporarily exhausted sources must not strand energy already carried");
}

// 8. Energy caches are preferred when available, and completed spawns hand the
//    creep back to the ordinary worker economy without suicide or cargo loss.
{
    const sb = makeWorld();
    const cache = {id:"drop", resourceType:RESOURCE_ENERGY, amount:100, pos:new RoomPosition(29, 16, "E51S29")};
    const room = makeRoom(sb, "E51S29", {level:3, spawns:[{id:"spawn1"}], drops:[cache], sites:[]});
    const creep = makeBuilder(sb, "E51S29", {energy:75});
    let picked;
    creep.pickup = target => { picked = target; return OK; };
    creep.suicide = () => { throw new Error("bootstrap worker must not suicide"); };
    creep.buildCrossShardRoom();
    assert.equal(creep.memory.role, "worker", "spawn completion converts builder to normal worker");
    assert.equal(creep.store[RESOURCE_ENERGY], 75, "existing cargo is untouched");
    assert.equal(creep.memory.tasks.length, 0, "bootstrap-only task is removed for normal economy assignment");
    assert.equal(picked, undefined, "handoff happens before any harvest action");

    room.spawns = [];
    room.sites = [];
    let cacheWorker = makeBuilder(sb, "E51S29", {energy:0});
    cacheWorker.pickup = target => { picked = target; return OK; };
    cacheWorker.upgradeController = () => OK;
    cacheWorker.buildCrossShardRoom();
    assert.equal(picked.id, "drop", "available energy cache is chosen before harvesting");
}

// 9. The previous lifetime cap is gone; only the configured concurrent target
//    limits active requests, and future free slots continue to dispatch.
{
    const sb = makeWorld({ensureCreatesSite:true});
    makeRoom(sb, "E51S29", {memory:{structMap:{spawn:"encoded"}},
        sites:[{id:"spawnSite", structureType:STRUCTURE_SPAWN, pos:new RoomPosition(30, 15, "E51S29")}]});
    const cfg = sb.StrategyBuildCrossShard.start("E51S29", {
        originShard:"shard3", spawnRoom:"E49S31", builders:4,
        path:{path:[{shard:"shard3", roomName:"E50S30", x:15, y:5}]},
    });
    for (let i = 0; i < 7; i++) {
        // Simulate each acknowledged worker arriving; no lifetime counter can
        // stop the next slot from being dispatched once the prior one is gone.
        if (cfg.pending.length) {
            const prior = cfg.pending[0];
            sb.Game.creeps = {};
            sb.missionFunc.crossShardBuilderSpawned({roomName:"E51S29", slotId:prior.slotId,
                requestId:prior.requestId, spawned:true, creepName:"origin_" + i});
            prior.deadline = world.now - 1;
            prior.state = "SPAWNING";
            cfg.pending = [];
        }
        runExec(sb, 1000 + i * 5);
    }
    assert.ok(world.missions.length >= 7, "more than six builders may be dispatched over the operation lifetime");
}

// 10. RCL<3 持续援建政策：spawn 已建但 RCL<3 时，建筑爬不转 worker，继续援建任意工地。
{
    const sb = makeWorld();
    const extSite = {id:"ext1", structureType:STRUCTURE_EXTENSION, pos:new RoomPosition(31, 16, "E51S29")};
    makeRoom(sb, "E51S29", {level:2, spawns:[{id:"spawn1"}], sites:[extSite]});
    const creep = makeBuilder(sb, "E51S29", {energy:100});
    let built;
    creep.build = target => { built = target; return OK; };
    creep.moveTo = () => OK;
    creep.upgradeController = () => { throw new Error("RCL<3 有工地时不应转去升级"); };
    creep.buildCrossShardRoom();
    assert.equal(creep.memory.role, "crossShardBuilder", "RCL<3 spawn 已建也不转 worker（持续援建）");
    assert.equal(built, extSite, "RCL<3 援建任意工地（extensions），不再只盯 spawn");
    assert.equal(creep.memory.tasks.length, 1, "援建任务保留");
}

// 11. execRoom：RCL<3 + spawn 不 COMPLETE，配置保留并继续派建筑爬。
{
    const sb = makeWorld({ensureCreatesSite:true});
    makeRoom(sb, "E51S29", {level:2, spawns:[{id:"spawn1"}], memory:{structMap:{spawn:"encoded"}}, sites:[]});
    sb.StrategyBuildCrossShard.start("E51S29", {
        originShard:"shard3", spawnRoom:"E49S31", builders:2,
        path:{path:[{shard:"shard3", roomName:"E50S30", x:15, y:5}]},
    });
    runExec(sb, 1000);
    assert.ok(sb.Memory.crossShardBuilds["E51S29"], "RCL<3 配置必须保留（持续援建）");
    assert.ok(!world.operations.some(op => op.state === "COMPLETE"), "RCL<3 不得 COMPLETE");
    assert.ok(world.missions.length >= 1, "RCL<3 继续派跨 shard 建筑爬");
}

// 12. execRoom：RCL>=3 + spawn 才 COMPLETE 并删配置。
{
    const sb = makeWorld({ensureCreatesSite:true});
    makeRoom(sb, "E51S29", {level:3, spawns:[{id:"spawn1"}], memory:{structMap:{spawn:"encoded"}},
        sites:[{id:"extension", structureType:STRUCTURE_EXTENSION, pos:new RoomPosition(31, 16, "E51S29")} ]});
    sb.StrategyBuildCrossShard.start("E51S29", {
        originShard:"shard3", spawnRoom:"E49S31", builders:2,
        path:{path:[{shard:"shard3", roomName:"E50S30", x:15, y:5}]},
    });
    runExec(sb, 1000);
    assert.ok(!sb.Memory.crossShardBuilds["E51S29"], "RCL3 COMPLETE 后删配置");
    assert.ok(world.operations.some(op => op.state === "COMPLETE"), "RCL3 必须 COMPLETE");
}

// 13. 配置丢失恢复：RCL<3 已占领房从 room.memory.crossShardBootstrap 恢复援建配置。
{
    const sb = makeWorld();
    makeRoom(sb, "E51S29", {level:2, spawns:[{id:"spawn1"}],
        memory:{crossShardBootstrap:{originShard:"shard3", spawnRoom:"E49S31", builders:2,
            path:{path:[{shard:"shard3", roomName:"E50S30", x:15, y:5}]}}}});
    assert.ok(!sb.Memory.crossShardBuilds || !sb.Memory.crossShardBuilds["E51S29"], "前置：无配置");
    runExec(sb, 1000);
    assert.ok(sb.Memory.crossShardBuilds["E51S29"], "必须从 room.memory 恢复援建配置");
    assert.equal(sb.Memory.crossShardBuilds["E51S29"].spawnRoom, "E49S31");
}

// 13b. 已完成的跨 shard 房**丢了 spawn**（2026-11-27 shard2 W31N51：RCL5、storage 44k、
//      hive 1500 满、0 只爬、无 spawn、无工地）必须重新援建：没 spawn 生不出爬，
//      没爬又建不了 spawn，不恢复配置就是无限期停摆。
{
    const sb = makeWorld();
    const room = makeRoom(sb, "W31N51", {level:5, spawns:[],
        memory:{structMap:{spawn:"encoded"},
            crossShardBootstrap:{originShard:"shard3", spawnRoom:"W31N55", builders:2,
                path:{path:[{shard:"shard3", roomName:"W30N50", x:30, y:8}]}}}});
    room.storage = {my:true, store:{energy:43982}};
    runExec(sb, 1000);
    assert.ok(sb.Memory.crossShardBuilds["W31N51"], "spawn 消失的已完成房必须恢复援建配置");
    assert.equal(sb.Memory.crossShardBuilds["W31N51"].spawnRoom, "W31N55");
    // 恢复发生在 builds 循环之后 ⇒ 下一轮才开始造工地/派爬。
    runExec(sb, 1005);
    assert.ok(world.ensureCalls >= 1, "恢复后必须补建 spawn 工地");
    assert.ok(world.missions.length >= 1, "恢复后必须派跨 shard 援建爬");
}

// 13c. 负对照：同房只要 spawn 还在（RCL>=3 且有 storage）就不许反复重建配置。
{
    const sb = makeWorld();
    const room = makeRoom(sb, "W31N51", {level:5, spawns:[{id:"spawn1"}],
        memory:{structMap:{spawn:"encoded"},
            crossShardBootstrap:{originShard:"shard3", spawnRoom:"W31N55", builders:2,
                path:{path:[{shard:"shard3", roomName:"W30N50", x:30, y:8}]}}}});
    room.storage = {my:true, store:{energy:43982}};
    runExec(sb, 1000);
    assert.ok(!sb.Memory.crossShardBuilds || !sb.Memory.crossShardBuilds["W31N51"],
        "有 spawn 的 RCL5 房不得恢复援建配置（避免白烧 CPU/爬）");
}

// 13d. 负对照：没有 crossShardBootstrap 的 spawn 空房不许凭空造配置。
{
    const sb = makeWorld();
    makeRoom(sb, "E51S29", {level:5, spawns:[], memory:{structMap:{spawn:"encoded"}}});
    runExec(sb, 1000);
    assert.ok(!sb.Memory.crossShardBuilds || !sb.Memory.crossShardBuilds["E51S29"],
        "没有援建来源（originShard/spawnRoom）时不得造配置");
}

// 14. 源码层：lowLevel 援建闸 + claimRoom 持久化援建配置必须存在。
{
    const low = fs.readFileSync(path.join(__dirname, "..", "modules", "strategy_lowLevel.js"), "utf8");
    assert.ok(/if \(Memory\.crossShardBuilds && Memory\.crossShardBuilds\[room\.name\]\) \{[\s\S]{0,900}assignDirectHarvest[\s\S]{0,900}return;/.test(low),
        "lowLevel 援建房：不产新爬，但必须给在场 worker 派任务（不能挂机）");
    const creepSrc = fs.readFileSync(path.join(__dirname, "..", "modules", "prototype_creep.js"), "utf8");
    assert.ok(/this\.room\.memory\.crossShardBootstrap = JSON\.parse\(JSON\.stringify\(bootstrap\)\);/.test(creepSrc),
        "claimRoom 必须持久化援建配置以供恢复");
}

// 15. 援建爬带能量优先填满 Hive（spawn/extension），保证 invader 来时能产防守爬。
{
    const sb = makeWorld();
    const spawnStruct = {id:"sp", structureType:STRUCTURE_SPAWN, pos:new RoomPosition(30, 15, "E51S29"),
        store:{[RESOURCE_ENERGY]:100, getFreeCapacity:() => 200}};
    const extStruct = {id:"ext", structureType:STRUCTURE_EXTENSION, pos:new RoomPosition(31, 15, "E51S29"),
        store:{[RESOURCE_ENERGY]:0, getFreeCapacity:() => 50}};
    const site = {id:"road1", structureType:"road", pos:new RoomPosition(32, 16, "E51S29")};
    makeRoom(sb, "E51S29", {level:2, spawns:[{id:"sp"}], structures:[spawnStruct, extStruct], sites:[site]});
    const creep = makeBuilder(sb, "E51S29", {energy:100});
    let transferred, built;
    creep.transfer = t => { transferred = t; return OK; };
    creep.build = t => { built = t; return OK; };
    creep.moveTo = () => OK;
    creep.upgradeController = () => OK;
    creep.buildCrossShardRoom();
    assert.equal(transferred, spawnStruct, "有能量优先填最近的缺能 Hive 建筑");
    assert.equal(built, undefined, "Hive 未满时不先去建工地");
    assert.equal(creep.memory.role, "crossShardBuilder", "RCL<3 不转 worker");
}

// 16. Hive 已满 → 援建爬转去建工地。
{
    const sb = makeWorld();
    const spawnFull = {id:"sp", structureType:STRUCTURE_SPAWN, pos:new RoomPosition(30, 15, "E51S29"),
        store:{[RESOURCE_ENERGY]:300, getFreeCapacity:() => 0}};
    const site = {id:"extSite", structureType:STRUCTURE_EXTENSION, pos:new RoomPosition(31, 16, "E51S29")};
    makeRoom(sb, "E51S29", {level:2, spawns:[{id:"sp"}], structures:[spawnFull], sites:[site]});
    const creep = makeBuilder(sb, "E51S29", {energy:100});
    let built;
    creep.build = t => { built = t; return OK; };
    creep.transfer = () => { throw new Error("Hive 已满不应再填"); };
    creep.moveTo = () => OK;
    creep.upgradeController = () => OK;
    creep.buildCrossShardRoom();
    assert.equal(built, site, "Hive 已满 → 援建工地");
}

// 17. 援建爬绝不从 Hive 抽能量：空载时从源/掉落取能，spawn/extension 不算能量源。
{
    const sb = makeWorld();
    const spawnWithEnergy = {id:"sp", structureType:STRUCTURE_SPAWN, pos:new RoomPosition(30, 15, "E51S29"),
        store:{[RESOURCE_ENERGY]:500, getFreeCapacity:() => 0}};
    const source = {id:"src", energy:1000, pos:new RoomPosition(20, 20, "E51S29")};
    makeRoom(sb, "E51S29", {level:1, spawns:[], structures:[spawnWithEnergy], sources:[source],
        sites:[{id:"spawnSite", structureType:STRUCTURE_SPAWN, pos:new RoomPosition(30, 15, "E51S29")}]});
    const creep = makeBuilder(sb, "E51S29", {energy:0});
    let harvested, withdrawn;
    creep.harvest = t => { harvested = t; return OK; };
    creep.withdraw = t => { withdrawn = t; return OK; };
    creep.pickup = t => { withdrawn = t; return OK; };
    creep.moveTo = () => OK;
    creep.buildCrossShardRoom();
    assert.equal(harvested, source, "空载援建爬从源取能");
    assert.equal(withdrawn, undefined, "绝不从 Hive（spawn/extension）抽能量");
}

// 18. 目标房有武装敌对爬时暂停援建派单（2026-11-28 shard2/W31N51 实测：
//     zGeneral 的 4~5 只满 boost hydralisk 停在 spawn 工地上，builder 落地即死）。
{
    const sb = makeWorld();
    // 负对照：无武装的敌对爬（探路爬）不该拦援建。
    const room = makeRoom(sb, "W31N51", {memory:{structMap:{spawn:"encoded"}},
        hostiles:[{owner:{username:"scout"}, getActiveBodyparts:() => 0, body:[{type:"move", hits:100}]}],
        sites:[{id:"spawnSite", structureType:STRUCTURE_SPAWN, pos:new RoomPosition(37, 35, "W31N51")}]});
    const cfg = sb.StrategyBuildCrossShard.start("W31N51", {originShard:"shard3", spawnRoom:"W31N55",
        builders:1, path:{path:[{shard:"shard3", roomName:"W30N50", x:30, y:8}]}});
    runExec(sb, 1000);
    assert.equal(world.missions.length, 1, "无武装敌对爬不拦援建（否则会把正常房误锁）");

    // 武装敌对爬：暂停派单，状态落进 claimOperations 供巡检读取。
    sb.Memory.crossShardBuilds.W31N51.pending = [];
    world.missions = [];
    room.hostiles = [{owner:{username:"zGeneral"}, getActiveBodyparts:t => t === RANGED_ATTACK ? 30 : 0}];
    runExec(sb, 1005);
    assert.equal(world.missions.length, 0,
        "武装敌对爬在场时不派援建爬：builder 落地即死，纯损耗还占出兵房 spawn");
    assert.equal(cfg.pending.length, 0, "被拦时不登记 in-flight 请求");
    assert.equal(world.operations.at(-1).state, "BLOCKED_HOSTILES", "状态写入 claimOperations");
    assert.equal(world.operations.at(-1).details.hostiles, 1);

    // 敌情消失 → 自动恢复，不需要人工清状态。
    room.hostiles = [];
    runExec(sb, 1010);
    assert.equal(world.missions.length, 1, "敌情消失后立刻恢复派单");

    // 没有视野时走的是既有的 WAITING_FOR_OWNERSHIP 分支，绝不能报成 BLOCKED_HOSTILES
    // ——「看不见」不等于「有敌人」，否则暗房会被永久锁死援建。
    delete sb.Game.rooms.W31N51;
    sb.Memory.crossShardBuilds.W31N51.pending = [];
    world.missions = [];
    runExec(sb, 1015);
    assert.equal(world.missions.length, 0, "无视野不发请求（既有行为）");
    assert.equal(world.operations.at(-1).state, "WAITING_FOR_OWNERSHIP", "无视野不下「有敌人」的结论");
}

// 19. A replenished road queue at RCL1 must not keep the controller at
// zero, even with no native worker. Preserve other bootstrap priorities.
{
    const sb = makeWorld();
    const name = "E48S19", pos = (x,y) => new RoomPosition(x,y,name);
    let missingEnergy = 0;
    const spawn = {id:"spawn1", structureType:STRUCTURE_SPAWN, pos:pos(30,15),
        store:{getFreeCapacity:()=>missingEnergy}};
    const road = {id:"road", structureType:STRUCTURE_ROAD, pos:pos(30,16)};
    const room = makeRoom(sb,name,{spawns:[spawn],structures:[spawn],sites:[road]});
    const near = makeBuilder(sb,name,{name:"near",pos:pos(32,15),energy:200});
    const far = makeBuilder(sb,name,{name:"far",pos:pos(25,25),energy:200});
    sb.Game.creeps = {near,far};
    const intents = [];
    for (const c of [near,far]) {
        c.upgradeController = target => {intents.push([c.name,"upgrade",target.id]);return OK;};
        c.build = target => {intents.push([c.name,"build",target.id]);return OK;};
        c.transfer = target => {intents.push([c.name,"transfer",target.id]);return OK;};
    }
    far.buildCrossShardRoom();
    near.buildCrossShardRoom();
    assert.deepEqual(intents,[["far","build","road"],["near","upgrade",room.controller.id]],
        "exactly one loaded cross-shard builder takes controller progress while the other builds");

    intents.length = 0;
    room.sites.push({id:"container",structureType:"container",pos:pos(32,15)});
    near.buildCrossShardRoom();
    assert.deepEqual(intents,[["near","build","container"]],"a critical site prevents the road-only bypass");

    intents.length = 0;
    room.sites = [road];
    missingEnergy = 30;
    near.buildCrossShardRoom();
    assert.deepEqual(intents,[["near","transfer","spawn1"]],"hive refill still comes first");
}

// 20. Spawn destroyed after bootstrap completion: the persisted
//     room.memory.crossShardBootstrap must restore the build config even though
//     Memory.crossShardBuilds[room] was deleted at COMPLETE, and a builder wave
//     must be dispatched again (owned RCL3 spawnless room).
{
    const sb = makeWorld({ensureCreatesSite:true});
    const bootstrap = {originShard:"shard3", spawnRoom:"E49S31", builders:2,
        path:{path:[{shard:"shard3", roomName:"E50S30", x:15, y:5}]}};
    makeRoom(sb, "E51S29", {level:3, spawns:[], sites:[],
        memory:{structMap:{spawn:"encoded"}, crossShardBootstrap:bootstrap}});
    sb.Memory.crossShardBuilds = {};      // completed room left only the empty map
    runExec(sb, 2000);
    const cfg = sb.Memory.crossShardBuilds.E51S29;
    assert.ok(cfg, "spawnless owned room must restore its bootstrap config");
    assert.equal(cfg.originShard, "shard3");
    assert.equal(cfg.spawnRoom, "E49S31");
    runExec(sb, 2005);
    const reqs = world.missions.filter(m => m.mission.func == "spawnCrossShardBuilder");
    assert.equal(reqs.length, 1, "recovered config must dispatch a builder wave");
    assert.equal(reqs[0].toShard, "shard3");
    assert.equal(reqs[0].mission.data.targetRoomName, "E51S29");
    assert.equal(reqs[0].mission.data.spawnRoom, "E49S31");
    assert.equal(reqs[0].mission.data.role, "crossShardBuilder");
}

// 21. Keeper-post aid is opt-in, waits closed for the target-side status, and
//     rejects direct-attack threats but not WORK-only units. At RCL7 it helps existing sites;
//     once they are gone, both the config and builder task complete normally.
{
    const sb = makeWorld({ensureCreatesSite:true});
    const site = {id:"extension", structureType:STRUCTURE_EXTENSION,
        pos:new RoomPosition(31, 16, "W31N51")};
    const room = makeRoom(sb, "W31N51", {level:7, spawns:[{id:"spawn1"}], ticksToDowngrade:150000,
        memory:{structMap:{spawn:"encoded",tower:"planned"}}, sites:[site]});
    const plannedRepairs=[];
    sb.STRUCTURE_TOWER="tower";
    sb.ManagerAutoPlanner={tryCreateStructs(target,map,type){plannedRepairs.push([target,map,type]);}};
    const path = {path:[{shard:"shard3", roomName:"W30N50", x:30, y:8}]};
    const cfg = sb.StrategyBuildCrossShard.start("W31N51", {
        originShard:"shard3", spawnRoom:"W31N55", builders:1, path, requireKeeperPost:true,
    });
    sb.StrategyBuildCrossShard.start("W31N51", {originShard:"shard3", spawnRoom:"W31N55"});
    assert.equal(cfg.requireKeeperPost, true, "a hot start without the option preserves the opt-in gate");

    let status;
    sb.CrossShardGarrison = {keeperStatus(target) {
        assert.equal(target, room, "keeper readiness is checked against the visible target room");
        return status;
    }};
    runExec(sb, 1000);
    assert.equal(world.missions.length, 0, "missing status fails closed");
    assert.equal(cfg.pending.length, 0, "waiting for the keeper creates no pending request");
    assert.equal(sb.Memory.crossShardBuilds.W31N51, cfg,
        "RCL7 spawn does not complete keeper-gated aid while owned sites remain");
    assert.equal(world.operations.at(-1).state, "WAITING_FOR_KEEPER_POST");

    status = {ready:true};
    room.hostiles = [{owner:{username:"fighter"}, body:[{type:"ranged_attack", hits:100}]}];
    runExec(sb, 1005);
    assert.equal(world.missions.length, 0, "a live ranged attacker blocks new aid");
    assert.equal(cfg.pending.length, 0, "a hostile block does not create pending requests");
    assert.equal(world.operations.at(-1).state, "BLOCKED_HOSTILES");
    assert.deepEqual(plannedRepairs, [], "don't expose recovery sites before the keeper and enemy gates clear");

    // A WORK-only unit cannot attack workers. It doesn't hold up aid.
    room.hostiles = [{owner:{username:"dismantler"}, body:[{type:"work", hits:100}]}];
    runExec(sb, 1010);
    assert.equal(world.missions.length, 1, "WORK-only dismantlers do not block a ready keeper's builders");
    assert.deepEqual(plannedRepairs, [[room,room.memory.structMap,"tower"]], "restore tower sites from the existing blueprint");
    assert.equal(cfg.requireKeeperPost, true);

    const builder = makeBuilder(sb, "W31N51", {name:"gated-builder", energy:100});
    let built;
    builder.build = target => { built = target; return OK; };
    builder.moveTo = () => OK;
    sb.Game.creeps = {[builder.name]:builder};
    builder.buildCrossShardRoom();
    assert.equal(builder.memory.role, "crossShardBuilder", "gated aid stays assigned while owned sites remain");
    assert.equal(built, site, "the cross-shard builder continues building the existing extension site");

    room.sites = [];
    builder.buildCrossShardRoom();
    assert.equal(builder.memory.role, "worker", "builder hands off when the last owned site is gone");
    runExec(sb, 1015);
    assert.equal(sb.Memory.crossShardBuilds.W31N51, undefined, "empty high-RCL operation completes");
    assert.equal(world.operations.at(-1).state, "COMPLETE");
}

// 22. A hot-recovered bootstrap config retains requireKeeperPost, so an
//     accidentally lost config cannot silently reopen the W31N51 dispatch.
{
    const sb = makeWorld({ensureCreatesSite:true});
    const room = makeRoom(sb, "W31N51", {level:5, spawns:[],
        memory:{structMap:{spawn:"encoded"}, crossShardBootstrap:{originShard:"shard3", spawnRoom:"W31N55",
            builders:1, requireKeeperPost:true,
            path:{path:[{shard:"shard3", roomName:"W30N50", x:30, y:8}]}}}});
    let ready = false;
    sb.CrossShardGarrison = {keeperStatus:() => ({ready})};
    runExec(sb, 2000);
    const cfg = sb.Memory.crossShardBuilds.W31N51;
    assert.equal(cfg.requireKeeperPost, true, "bootstrap recovery restores the opt-in flag");
    runExec(sb, 2005);
    assert.equal(world.missions.length, 0, "recovered config still waits for the keeper post");
    ready = true;
    runExec(sb, 2010);
    assert.equal(world.missions.length, 1, "fresh ready status releases the recovered aid config");
}

// 23. W31N51 relief is gated at both endpoints: shard2 checks its live keeper
//     post and armed hostiles; shard3 trusts only a fresh complete-wave report.
{
    const target=makeWorld();
    target.Game.shard.name="shard2";
    const cfg={active:true,roomName:"W31N51",originShard:"shard3",targetShard:"shard2"};
    target.Memory.crossShardGarrisons={W31N51:cfg};
    const room=makeRoom(target,"W31N51",{my:true,hostiles:[]});
    room.controller.my=true;
    let keeper={ready:true};
    target.CrossShardGarrison={keeperStatus:selected=>{
        assert.equal(selected,room);
        return keeper;
    }};
    assert.equal(target.StrategyBuildCrossShard.reliefReady("W31N51"),true,
        "target endpoint opens relief only with an owned room and ready keeper post");
    cfg.aidBlockedRooms=["W30N50"];
    assert.equal(target.StrategyBuildCrossShard.reliefReady("W31N51"),false,"a blocked route holds relief");
    delete cfg.aidBlockedRooms;
    keeper={ready:false};
    assert.equal(target.StrategyBuildCrossShard.reliefReady("W31N51"),false,"a missing/partial post fails closed");
    keeper={ready:true};
    room.hostiles=[{body:[{type:RANGED_ATTACK,hits:100}]}];
    assert.equal(target.StrategyBuildCrossShard.reliefReady("W31N51"),false,"an armed hostile blocks target-side relief");
    room.hostiles=[{body:[{type:"work",hits:100}]}];
    assert.equal(target.StrategyBuildCrossShard.reliefReady("W31N51"),true,"a WORK-only unit is not an armed threat");
    room.controller.my=false;
    assert.equal(target.StrategyBuildCrossShard.reliefReady("W31N51"),false,"an unowned room cannot authorize relief");
    room.controller.my=true;
    delete target.Game.rooms.W31N51;
    assert.equal(target.StrategyBuildCrossShard.reliefReady("W31N51"),false,"missing target vision fails closed");
    target.Game.shard.name="shard1";
    assert.equal(target.StrategyBuildCrossShard.reliefReady("W31N51"),false,"unconfigured shard cannot authorize relief");
}

function reliefReport(sb,count=4) {
    const wave=84820000;
    return {
        observedAt:world.now, aidReady:true, aidWave:wave, aidSize:count,
        members:Array.from({length:count},(_,slot)=>[slot,"relief-"+slot,500,true,wave]),
    };
}

// The source accepts both supported complete sizes, and rejects expired,
// future-dated, mixed-wave, unposted, short-TTL, duplicate, or partial reports.
{
    const sb=makeWorld();
    sb.Game.shard.name="shard3";
    const cfg={active:true,roomName:"W31N51",originShard:"shard3",targetShard:"shard2",
        remote:reliefReport(sb,4)};
    sb.Memory.crossShardGarrisons={W31N51:cfg};
    assert.equal(sb.StrategyBuildCrossShard.reliefReady("W31N51"),true,"fresh four-person aid report opens source relief");
    cfg.remote=reliefReport(sb,2);
    assert.equal(sb.StrategyBuildCrossShard.reliefReady("W31N51"),true,"a full two-person A1H1 post is valid");
    cfg.remote.routeBlocked=true;
    assert.equal(sb.StrategyBuildCrossShard.reliefReady("W31N51"),false);
    delete cfg.remote.routeBlocked;
    cfg.remote.aidSize=3;
    assert.equal(sb.StrategyBuildCrossShard.reliefReady("W31N51"),false,"unsupported post size is rejected");

    cfg.remote=reliefReport(sb,4);
    cfg.remote.observedAt=world.now-150001;
    assert.equal(sb.StrategyBuildCrossShard.reliefReady("W31N51"),false,"expired remote status is rejected");
    cfg.remote=reliefReport(sb,4);
    cfg.remote.observedAt=world.now+1;
    assert.equal(sb.StrategyBuildCrossShard.reliefReady("W31N51"),false,"future-dated status is rejected");
    cfg.remote=reliefReport(sb,4);
    cfg.remote.aidReady=false;
    assert.equal(sb.StrategyBuildCrossShard.reliefReady("W31N51"),false,"a report without aidReady is rejected");
    cfg.remote=reliefReport(sb,4);
    cfg.remote.members[2][4]++;
    assert.equal(sb.StrategyBuildCrossShard.reliefReady("W31N51"),false,"a mixed deployment wave is rejected");
    cfg.remote=reliefReport(sb,4);
    cfg.remote.members[2][3]=false;
    assert.equal(sb.StrategyBuildCrossShard.reliefReady("W31N51"),false,"a member without an active post is rejected");
    cfg.remote=reliefReport(sb,4);
    cfg.remote.members[2][2]=60;
    assert.equal(sb.StrategyBuildCrossShard.reliefReady("W31N51"),false,"a member with at most 60 TTL is rejected");
    cfg.remote=reliefReport(sb,4);
    cfg.remote.members[2][0]=1;
    assert.equal(sb.StrategyBuildCrossShard.reliefReady("W31N51"),false,"a missing slot is rejected");
    cfg.remote=reliefReport(sb,4);
    cfg.remote.members[2][1]=cfg.remote.members[1][1];
    assert.equal(sb.StrategyBuildCrossShard.reliefReady("W31N51"),false,"duplicate creep names cannot fill two slots");
}

// A source mission remains retryable while the post is unready, then may
// spawn when the same target-side report is complete and current.
{
    const sb=makeWorld();
    sb.Game.shard.name="shard3";
    const cfg={active:true,roomName:"W31N51",originShard:"shard3",targetShard:"shard2",
        remote:{observedAt:world.now,open:true,aidReady:false,aidWave:8,aidSize:4,members:[]}};
    sb.Memory.crossShardGarrisons={W31N51:cfg};
    world.spawnResult="relief-builder";
    const data={requestId:"relief-r1",slotId:"relief-slot0",targetShard:"shard2",targetRoomName:"W31N51",
        originShard:"shard3",expiresAt:world.now+60000,spawnRoom:"W31N55",body:["work"],tasks:[{}],role:"crossShardBuilder"};
    assert.equal(sb.StrategyBuildCrossShard.spawnCrossShardBuilder(data),false,
        "source mission returns false and can retry until relief is ready");
    assert.equal(world.spawnCalls,0);

    cfg.remote={...reliefReport(sb,4),open:true};
    makeRoom(sb,"W31N55",{level:5,spawns:[{id:"relief-spawn"}],energyAvailable:3000,energyCapacityAvailable:3000});
    assert.equal(sb.StrategyBuildCrossShard.spawnCrossShardBuilder(data),true,
        "fresh ready relief permits the source spawn");
    assert.equal(world.spawnCalls,1);
}

// An ambush on a transit exit must not draw the rest of the convoy in.
{
    const sb=makeWorld(), api=sb.StrategyBuildCrossShard;
    sb.Game.shard.name="shard2";
    const route=["E1S1","E1S2","E1S3"];
    sb.Memory.crossShardGarrisons={E1S3:{active:true,singleSquad:true,targetShard:"shard2",landingRoute:route}};
    const c=makeBuilder(sb,"E1S3",{pos:new RoomPosition(10,48,route[0])});
    assert.equal(api.holdRelief(c),true);
    const room=makeRoom(sb,route[1],{hostiles:[{body:[{type:ATTACK,hits:100}]}]});
    assert.equal(api.holdRelief(c),true);
    const moves=[];
    sb.Game.map={findExit:(from,to)=>from===route[1]&&to===route[0]?1:-2};
    c.pos=new RoomPosition(10,1,room.name);
    c.pos.findClosestByRange=()=>new RoomPosition(10,0,room.name);
    c.moveTo=p=>moves.push(p.y);
    c.move=d=>moves.push(d);
    assert.equal(api.holdRelief(c),true);
    c.pos.y=0;
    assert.equal(api.holdRelief(c),true);
    assert.deepEqual(moves,[0,1]);
}

// Existing builders wait outside W31N51 while the keeper post is unready;
// the wait marker is removed automatically when relief becomes ready.
{
    const sb=makeWorld();
    sb.Game.shard.name="shard3";
    const cfg={active:true,roomName:"W31N51",originShard:"shard3",targetShard:"shard2",
        remote:{observedAt:world.now,open:false,aidReady:false,aidWave:9,aidSize:4,members:[]}};
    sb.Memory.crossShardGarrisons={W31N51:cfg};
    const builder=makeBuilder(sb,"W31N51",{name:"held-relief",memory:{role:"crossShardBuilder",
        crossShardBuildRoom:"W31N51",tasks:[{taskName:"doNothing",roomName:"W31N51",waitForKeeperPost:true}]}});
    const edge={isBorder:() => true,walkable:() => true};
    const blocked={isBorder:() => false,walkable:() => false};
    const inside={isBorder:() => false,walkable:allowBorder => {
        assert.equal(allowBorder,true);
        return true;
    }};
    let selected, moves=[];
    builder.pos={x:49,y:20,roomName:"W30N50",isBorder:() => true,
        nearPos:range => {assert.equal(range,1);return [edge,blocked,inside];},
        getDirectionTo:target => {selected=target;return 6;}};
    builder.move=direction => {moves.push(direction);};
    let borderMoves=0;
    builder.moveOuterBorder=() => { borderMoves++; };
    assert.equal(sb.StrategyBuildCrossShard.holdRelief(builder),true,"unready relief remains paused");
    assert.equal(builder.memory.tasks.length,1,"the wait marker remains while relief is closed");
    assert.equal(selected,inside,"a paused builder on the border chooses a walkable interior tile");
    assert.deepEqual(moves,[6],"the pause issues one explicit inward move");
    assert.equal(borderMoves,0,"the pause does not call the generic border mover");

    cfg.remote={...reliefReport(sb,4),open:true};
    assert.equal(sb.StrategyBuildCrossShard.holdRelief(builder),false,"ready relief releases the builder");
    assert.equal(builder.memory.tasks.length,0,"the waitForKeeperPost marker is automatically cleared");

    sb.Game.shard.name="shard2";
    builder.pos.roomName="W31N51";
    cfg.remote.aidReady=false;
    builder.memory.tasks=[{taskName:"doNothing",roomName:"W31N51",waitForKeeperPost:true}];
    assert.equal(sb.StrategyBuildCrossShard.holdRelief(builder),false,
        "a builder already inside the target room is not held by the transit gate");
    assert.equal(builder.memory.tasks.length,1,"inside-room work keeps its task stack");
}

console.log("cross-shard build checks passed");

// A mature room with an existing spawn dispatches aid to the terminal
// before filling a small energy gap. Re-path locally after two stalled ticks.
{
    const sb=makeWorld(), name='E19S22';
    const terminal={id:'term',structureType:'terminal',pos:new RoomPosition(39,38,name)};
    const sp={id:'spawn',structureType:'spawn',pos:new RoomPosition(41,35,name),store:{getFreeCapacity:()=>25}};
    const room=makeRoom(sb,name,{level:7,ticksToDowngrade:150000,sites:[terminal],spawns:[sp],structures:[sp]});
    sb.Memory.crossShardBuilds={[name]:{requireKeeperPost:true}};
    sb.StationWork={recoverySite:()=>terminal};
    const c=makeBuilder(sb,name,{energy:300}),paths=[];
    c.room=room;
    c.build=s=>{assert.equal(s,terminal);return ERR_NOT_IN_RANGE};
    c.transfer=()=>assert.fail('small refill must not preempt recovery');
    c.moveTo=(s,opts)=>paths.push(['ordinary',opts]);
    c.originMoveTo=(s,opts)=>paths.push(['fresh',opts]);
    for(let i=0;i<3;i++){sb.Game.time++;c.buildCrossShardRoom()}
    assert.deepEqual(paths.map(p=>p[0]),['ordinary','ordinary','fresh']);
    assert.equal(paths[2][1].ignoreCreeps,false);
    assert.equal(paths[2][1].maxRooms,1);
    const source=(id,x,y,n)=>({id,energy:2500,pos:Object.assign(new RoomPosition(x,y,name),{
        findPathTo:()=>Array(n).fill({x:38,y:36})})});
    room.sources=[source('behind mountain',30,17,37),source('short route',29,22,12)];
    assert.equal(sb.chooseEnergyTarget(c,room,c.lastTask()).object.id,'short route');
    c.lastTask().gathering=true;c.lastTask().sourceId='short route';
    c.harvest=()=>ERR_NOT_IN_RANGE;
    c.store.energy=0;
    for(let i=0;i<6;i++){sb.Game.time++;c.buildCrossShardRoom()}
    assert.equal(c.lastTask().sourceId,'behind mountain','temporarily reject a congested mine');
}

// A stale lock on 23 energy at the exit must not cost a second round trip.
{
    const sb=makeWorld(),name='E18S24',pos=(x,y)=>new RoomPosition(x,y,name);
    const small={id:'tiny',pos:pos(49,26),store:{energy:23},ticksToDecay:7};
    const source={id:'source',pos:pos(29,22),energy:3000};
    const room=makeRoom(sb,name,{sources:[source],tombstones:[small]});
    const c=makeBuilder(sb,name,{pos:pos(36,35)});
    c.getActiveBodyparts=()=>12;
    const pick=()=>sb.chooseEnergyTarget(c,room,{sourceId:'tiny'})?.object.id;
    assert.equal(pick(),'source');
    small.pos=pos(39,35);small.ticksToDecay=70;
    assert.equal(pick(),'source','skip an uneconomical detour');
    small.pos=pos(37,35);
    assert.equal(pick(),'tiny','adjacent salvage costs no travel');
    small.pos=pos(42,35);small.ticksToDecay=2;room.sources=[];
    assert.equal(pick(),undefined,'do not walk to a cache that will be gone');
    small.ticksToDecay=30;
    assert.equal(pick(),'tiny','no working source, reachable salvage remains usable');
}

// The target clock controls the two stages. Only one maintenance order
// may be staged before a post is ready. It must still wait to cross.
{
    const sb=makeWorld(),api=sb.StrategyBuildCrossShard;
    sb.CONTROLLER_DOWNGRADE={7:150000};
    const room=makeRoom(sb,"E51S29",{level:7,ticksToDowngrade:41000});
    room.controller.my=true;
    const cfg=api.start(room.name,{originShard:"shard3",spawnRoom:"E51S26",builders:4,path:world.legacyPath});
    const guard={active:true,singleSquad:true,originShard:"shard3",targetShard:"shard2",recoveryImpact:5000};
    sb.Memory.crossShardGarrisons={[room.name]:guard};
    cfg.pending=Array.from({length:4},()=>({state:"REQUESTED",deadline:world.now-10}));
    api.execRoom(cfg);api.execRoom(cfg);
    assert.equal(world.missions.length,1);
    const data=world.missions[0].mission.data;
    assert.equal(data.tasks[0].preserveUntil,5000);
    sb.Game.shard.name="shard3";
    makeRoom(sb,"E51S26",{level:8,spawns:[{id:"spawn"}]});
    guard.remote={open:true,preserve:true,observedAt:world.now,aidReady:false};
    world.spawnResult="maintenance";
    assert.ok(api.spawnCrossShardBuilder(data));
    assert.equal(world.lastSpawn.body.length,24);
    const staged={memory:{roomName:room.name,role:"crossShardBuilder",tasks:data.tasks},
        lastTask:()=>data.tasks[1],pos:{roomName:"E51S26"}};
    assert.equal(api.holdRelief(staged),false);
    staged.pos.roomName=data.tasks[1].path[0].roomName;
    assert.equal(api.holdRelief(staged),true);
    assert.equal(api.reliefReady(room.name),false);
    sb.Game.shard.name="shard2";
    const c=makeBuilder(sb,room.name,{energy:300});
    let upgrades=0;c.upgradeController=()=>{upgrades++;return OK};
    room.controller.upgradeBlocked=20;c.buildCrossShardRoom();
    assert.equal(upgrades,0);
    room.controller.upgradeBlocked=0;c.buildCrossShardRoom();
    assert.equal(upgrades,1);
    cfg.pending=[];sb.Game.time=4800;api.dispatchBuilders(cfg);
    assert.equal(cfg.pending.length,0);
    sb.Game.time=5005;
    let members=[1,2];
    sb.CrossShardGarrison={keeperStatus:()=>({ready:true,members})};
    api.dispatchBuilders(cfg);assert.equal(cfg.pending.length,0);
    members=[1,2,3,4];
    for(let i=0;i<5;i++)api.dispatchBuilders(cfg);
    assert.equal(cfg.pending.length,4);
}

{
    const sb=makeWorld(),api=sb.StrategyBuildCrossShard;
    const room=makeRoom(sb,"E51S29",{level:7,spawns:[{}],ticksToDowngrade:140000});
    const cfg=api.start(room.name,{originShard:"shard3",spawnRoom:"E51S26",builders:4,path:world.legacyPath});
    const guard={active:true,singleSquad:true,originShard:"shard3",targetShard:"shard2",recoveryImpact:900,
        audit:{tick:1000,phase:"rebuild",routeClear:true,open:true,formation:"A2H2"}};
    sb.Memory.crossShardGarrisons={[room.name]:guard};
    api.execRoom(cfg);
    assert.equal(cfg.pending.length,1,"empty site list cannot end an economic recovery");
    const data=world.missions[0].mission.data;
    sb.Game.shard.name="shard3";
    makeRoom(sb,"E51S26",{level:8,spawns:[{}]});
    guard.remote={open:true,rebuild:true,observedAt:world.now,aidReady:false};
    guard.wave=105; guard.roster={};
    world.spawnResult="aid";
    for(let slot=0;slot<4;slot++){
        assert.equal(api.spawnCrossShardBuilder(data),false);
        guard.roster[slot]={name:"g"+slot};
        sb.Game.creeps["g"+slot]={ticksToLive:1100,lastTask:()=>({taskName:"crossShardGarrison",
            roomName:room.name,wave:105,gateColumn:true,slot})};
    }
    guard.remote.routeBlocked=true;
    assert.equal(api.spawnCrossShardBuilder(data),false);
    guard.remote.routeBlocked=false;
    assert.ok(api.spawnCrossShardBuilder(data));
    const staged={memory:{roomName:room.name,role:"crossShardBuilder",tasks:data.tasks},
        lastTask:()=>data.tasks[1],pos:{roomName:"E51S26"}};
    assert.equal(api.holdRelief(staged),false);
    staged.pos.roomName=data.tasks[1].path[0].roomName;
    assert.equal(api.holdRelief(staged),true);
    sb.Game.shard.name="shard2";
    room.sites=[{structureType:"road"}];
    const worker={pos:{roomName:room.name},ticksToLive:900,getActiveBodyparts:()=>1};
    room.creeps=role=>role==="carrier"?[]:[worker];
    api.execRoom(cfg);
    assert.ok(sb.Memory.crossShardBuilds[room.name]);
    room.creeps=()=>[worker];
    api.execRoom(cfg);
    assert.equal(sb.Memory.crossShardBuilds[room.name],undefined);
    assert.equal(guard.active,true);
}

// An escort signal never opens the ordinary aid gate.
{
    const sb=makeWorld(), api=sb.StrategyBuildCrossShard;
    sb.Game.shard.name='shard3';
    const portal={pos:new RoomPosition(30,8,'E10S10'),destination:{room:'E10S10',shard:'shard2'}};
    const cfg={active:true,singleSquad:true,formation:'A1H1',wave:17,originShard:'shard3',targetShard:'shard2',
        landingRoute:['E10S10','E10S11','E11S11'],path:{path:[{...portal.pos,shard:'shard3'}]},
        remote:{open:true,escort:true,formation:'A1H1',routeBlocked:true,observedAt:world.now},
        portalCrew:{wave:17,names:['a','h'],manifest:{workers:['one','two']},observedAt:world.now}};
    sb.Memory.crossShardGarrisons={E11S11:cfg};
    const c=makeBuilder(sb,'E11S11',{name:'one',pos:new RoomPosition(29,8,'E10S10')});
    c.memory.tasks.push({taskName:'moveCrossShardByPath',path:cfg.path.path});
    assert.equal(api.reliefReady('E11S11'),false);
    assert.equal(api.reliefPortal(c,portal),false);
    cfg.portalCrew.accepting=true;
    assert.equal(api.reliefPortal(c,portal),true);
    sb.Game.creeps.one=c;
    assert.equal(api.reliefPortal({...c,name:'two'},portal),false);
    assert.equal(api.reliefPortal({...c,name:'unknown'},portal),false);
    assert.equal(api.reliefPortal(c,{...portal,pos:new RoomPosition(31,8,'E10S10')}),false);
    cfg.portalCrew.observedAt-=46000;
    assert.equal(api.reliefPortal(c,portal),false);
    cfg.portalCrew.observedAt=world.now;cfg.portalCrew.wave++;
    assert.equal(api.reliefPortal(c,portal),false);
    sb.Game.shard.name='shard2';
    cfg.escort={start:sb.Game.time,workers:['one'],guards:['a','h']};
    sb.Game.creeps.a={};sb.Game.creeps.h={};
    c.pos=new RoomPosition(20,20,'E10S11');
    assert.equal(api.holdRelief(c),true);
    c.pos=new RoomPosition(1,20,'E11S11');
    assert.equal(api.holdRelief(c),true);
    c.pos=new RoomPosition(2,20,'E11S11');
    assert.equal(api.holdRelief(c),false);
}

// A posted pair cannot substitute for a convoy when the operation disappears.
{
    const sb=makeWorld(),api=sb.StrategyBuildCrossShard;
    sb.Game.shard.name="shard3";
    const cfg={active:true,singleSquad:true,formation:"A1H1",originShard:"shard3",targetShard:"shard2",
        spawnRoom:"E51S26",remote:{...reliefReport(sb,2),open:true,escort:false,formation:"A1H1"}};
    sb.Memory.crossShardGarrisons={E11S11:cfg};
    makeRoom(sb,cfg.spawnRoom,{level:8,spawns:[{}]}).controller.my=true;
    const c=makeBuilder(sb,"E11S11",{pos:new RoomPosition(29,8,"E10S10")});
    c.memory.tasks.push({taskName:"moveCrossShardByPath",path:[{roomName:"E10S10",x:30,y:8}]});
    const data={requestId:"stale",slotId:"s",targetShard:"shard2",targetRoomName:"E11S11",
        originShard:"shard3",expiresAt:world.now+60000,spawnRoom:cfg.spawnRoom,body:["work"],tasks:[{}],role:"crossShardBuilder"};
    assert.equal(api.reliefReady("E11S11"),true);
    assert.equal(api.reliefPortal(c,{}),false);
    assert.equal(api.spawnCrossShardBuilder(data),false);
    assert.equal(world.spawnCalls,0);
    assert.equal(api.holdRelief(c),true,"no cancellation on a missing escort alone");
    cfg.remote.aidComplete=true;
    cfg.remote.safeMode=50;
    assert.equal(api.holdRelief(c),true);
    cfg.remote.safeMode=0;
    cfg.remote.observedAt-=160000;
    assert.equal(api.holdRelief(c),true);
    cfg.remote.observedAt=world.now;
    assert.equal(api.holdRelief(c),false);
    assert.equal(c.lastTask().taskName,"recycleCreep");
    assert.equal(c.memory.roomName,cfg.spawnRoom);
}
