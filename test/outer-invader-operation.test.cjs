const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "modules", "strategy_outerInvaderDefense.js"), "utf8");
const C = {
    MOVE: "move", HEAL: "heal", RANGED_ATTACK: "ranged_attack", ATTACK: "attack",
    OK: 0, FIND_HOSTILE_CREEPS: 1, FIND_HOSTILE_STRUCTURES: 2,
    STRUCTURE_TOWER: "tower", STRUCTURE_RAMPART: "rampart",
    STRUCTURE_INVADER_CORE: "invaderCore", STRUCTURE_KEEPER_LAIR: "keeperLair",
};

function makePos(x, y, roomName) {
    return {
        x, y, roomName,
        walkable: () => true,
        getDirectionTo(target) {
            const p = target.pos || target;
            const dx = Math.sign(p.x - x), dy = Math.sign(p.y - y);
            return [[8, 1, 2], [7, 0, 3], [6, 5, 4]][dy + 1][dx + 1];
        },
    };
}

function makeRoom(name, hostiles = [], structures = []) {
    return {
        name,
        find(type) {
            if (type === C.FIND_HOSTILE_CREEPS) return hostiles;
            if (type === C.FIND_HOSTILE_STRUCTURES) return structures;
            return [];
        },
        getHostileCreeps: () => hostiles,
        setHostiles(next) { hostiles = next; },
    };
}

function makeCreep(ctx, name, room, x, y, body, opts = {}) {
    const calls = [];
    const parts = body.map(type => typeof type === "string" ? {type, hits: 100} : {...type});
    const creep = {
        id: name, name, room, pos: makePos(x, y, room.name), body: parts,
        hits: opts.hits ?? parts.length * 100,
        hitsMax: opts.hitsMax ?? parts.length * 100,
        spawning: !!opts.spawning, fatigue: 0, calls,
        getActiveBodyparts(type) { return parts.filter(p => p.type === type && p.hits > 0).length; },
        heal(target) { calls.push(["heal", target === this ? "self" : target.name]); return C.OK; },
        rangedAttack(target) { calls.push(["rangedAttack", target.id]); return C.OK; },
        attack(target) { calls.push(["attack", target.id]); return C.OK; },
        move(dir) { calls.push(["move", dir]); return C.OK; },
        moveTo(target, options) {
            const p = target.pos || target;
            calls.push(["moveTo", p.x, p.y, options]);
            return C.OK;
        },
        popTask() { calls.push(["popTask"]); return this; },
        addTask(task) { calls.push(["addTask", task.taskName]); return this; },
    };
    return creep;
}

function load() {
    let ctx;
    let spawnId = 0;
    const spawnCalls = [];
    const retreatCalls = [];
    const profile = creep => creep.profile ? {...creep.profile, id: creep.id} : null;
    const pairPlan = {
        key: "test-pair", kind: "pair", rounds: 8,
        bodies: [
            [C.MOVE, C.HEAL, C.RANGED_ATTACK],
            [C.MOVE, C.HEAL, C.RANGED_ATTACK],
        ],
    };
    const context = {
        ...C,
        Game: {
            time: 1000, rooms: {}, creeps: {},
            map: {findRoute: () => [{room: "middle"}], getRoomLinearDistance: () => 1},
        },
        Memory: {rooms: {}},
        Creep: function () {},
        RoomPosition: function (x, y, roomName) { return makePos(x, y, roomName); },
        OuterInvaderPlan: {
            profile,
            choose: () => pairPlan,
            cost: body => body.length * 50,
        },
        StationSources: {
            outerRetreatMove(creep) { retreatCalls.push(creep.name); return "retreat"; },
            outerInvaderCount() {},
            healOuterAfterInvader() { return false; },
        },
        StationHive: {
            trySpawn(home, _target, body, role, tasks) {
                const name = `${role}-${++spawnId}`;
                spawnCalls.push({home: home.name, body: [...body], role, tasks, name});
                if (role === "outerHarvestDefenser") {
                    const homeRoom = context.Game.rooms[home.name] || {name: home.name};
                    context.Game.creeps[name] = makeCreep(ctx, name, homeRoom, 25, 25, body, {spawning: true});
                }
                return name;
            },
        },
        UtilsTask: {taskData: taskName => ({taskName})},
    };
    ctx = context;
    ctx.global = ctx;
    vm.runInNewContext(source, ctx, {filename: "strategy_outerInvaderDefense.js"});
    return {ctx, spawnCalls, retreatCalls, pairPlan};
}

function makeHome(ctx, name = "E10S10", capacity = 10000) {
    const home = {
        name, my: true, memory: {}, spawnFailure: false,
        energyCapacityAvailable: capacity, energyAvailable: capacity, currentEnergyAvailable: capacity,
        getEnergyCapacityAvailable() { return capacity; },
    };
    ctx.Game.rooms[name] = {name};
    return home;
}

function invader(id, x, y, unit, roomName) {
    const counts = {a:0, r:0, h:0, m:0, ...unit};
    return {
        id, owner: {username: "Invader"}, hits: unit.hp || 1000, hitsMax: 1000,
        profile: {
            ...counts,
            attack: unit.attack ?? counts.a * 30,
            ranged: unit.ranged ?? counts.r * 10,
            heal: unit.heal ?? counts.h * 12,
            boosts: unit.boosts || [],
        },
        pos: makePos(x, y, roomName),
    };
}

function addSourceMemory(ctx, roomName, homeName) {
    ctx.Memory.rooms[roomName] = {
        stationSources: {src: {id: "src", roomName, x: 10, y: 10,
            keeperTravelTime: 10, pathOriginRoom: homeName}},
    };
}

function nextTick(ctx, amount = 1) {
    ctx.Game.time += amount;
    delete ctx.Game._outerInvaderDefenseIntel;
    delete ctx.Game._outerInvaderPairMotion;
}

function pairWorld(world, roomName = "E11S10") {
    const {ctx} = world;
    const home = makeHome(ctx);
    addSourceMemory(ctx, roomName, home.name);
    const hostiles = [
        invader("inv-a", 13, 10, {a:0, r:10, h:0, m:2, ranged:10, hp:1000, boosts:[], until:ctx.Game.time + 2000}, roomName),
        invader("inv-b", 13, 12, {a:0, r:10, h:0, m:2, ranged:10, hp:1000, boosts:[], until:ctx.Game.time + 2000}, roomName),
    ];
    const room = makeRoom(roomName, hostiles);
    ctx.Game.rooms[roomName] = room;
    return {home, room, hostiles, roomName};
}

function makeDefenseTask(call) { return call.tasks[0]; }

// Observation preserves each Invader's own active parts and mixed status; the audit log is bounded.
{
    const {ctx} = load();
    const room = makeRoom("E20S20", [
        invader("one", 10, 10, {a:2, r:3, h:4, m:5, attack:60, ranged:30, heal:48, hp:700, boosts:["UH"], until:4000}, "E20S20"),
        invader("two", 20, 20, {a:0, r:6, h:1, m:8, attack:0, ranged:60, heal:12, hp:900, boosts:[], until:3500}, "E20S20"),
        {id:"player", owner:{username:"OtherPlayer"}, pos:makePos(30, 30, "E20S20")},
    ]);
    ctx.Game.rooms[room.name] = room;
    const intel = ctx.OuterInvaderDefense.observe(room);
    assert.equal(intel.mixed, true, "other hostiles must mark the episode mixed");
    assert.deepEqual(Array.from(intel.units, u => [u.id, u.a, u.r, u.h, u.m, u.hp]), [
        ["one", 2, 3, 4, 5, 700], ["two", 0, 6, 1, 8, 900],
    ]);

    for (let i = 0; i < 41; i++) {
        nextTick(ctx);
        room.setHostiles([invader(`audit-${i}`, 10, 10,
            {a:1, r:0, h:0, m:1, hp:1000, boosts:[], until:ctx.Game.time + 500}, room.name)]);
        ctx.OuterInvaderDefense.observe(room);
    }
    assert.equal(ctx.Memory.outerInvaderHistory.length, 40, "history must cap at MAX_HISTORY");
    assert.equal(ctx.Memory.outerInvaderHistory[0].id, `${room.name}:1002`, "oldest audit rows are trimmed");
}

// With no vision and no per-unit intel, dispatch only requests a one-MOVE scout.
{
    const world = load();
    const home = makeHome(world.ctx);
    const result = world.ctx.OuterInvaderDefense.dispatch("E30S30", home, undefined, () => {
        assert.fail("scouting must not make a defense task");
    });
    assert.equal(result.handled, true);
    assert.equal(world.spawnCalls.length, 1);
    assert.equal(world.spawnCalls[0].role, "outerInvaderScout");
    assert.deepEqual(world.spawnCalls[0].body, [C.MOVE]);
}

// A live/incubating member must not be recycled just because the operation's
// time window already passed (E57S29: survivorsAtDecision=1, ended 1 tick after spawn).
{
    const world = load();
    const {ctx} = world;
    const roomName = "E33S30";
    const liveName = "def-live-1";
    ctx.Memory.rooms[roomName] = {
        outerInvaderOperation: {
            id: roomName + ":1", roster: ["inv-z"], until: ctx.Game.time - 1,
            names: [liveName], lastSpawn: ctx.Game.time - 10,
        },
    };
    ctx.Game.creeps[liveName] = {name: liveName};
    ctx.OuterInvaderDefense.settleAbsent(roomName);
    assert.equal(ctx.Memory.rooms[roomName].outerInvaderOperation.result, undefined,
        "a live member must keep the operation open even when until has passed");
    delete ctx.Game.creeps[liveName];
    ctx.OuterInvaderDefense.settleAbsent(roomName);
    assert.equal(ctx.Memory.rooms[roomName].outerInvaderOperation.result, "member-lost",
        "after the member is really gone, settle it instead of recycling future spawns");
}

// An operation that expired before contact (same roster still alive) gets exactly one retry.
{
    const world = load();
    const {ctx} = world;
    const home = makeHome(ctx);
    const roomName = "E31S30";
    addSourceMemory(ctx, roomName, home.name);
    const hostile = invader("inv-x", 13, 10,
        {a:0, r:1, h:0, m:2, ranged:10, hp:1000, boosts:[], until:ctx.Game.time + 2000}, roomName);
    const room = makeRoom(roomName, [hostile]);
    ctx.Game.rooms[roomName] = room;
    ctx.OuterInvaderDefense.observe(room);
    const first = ctx.Memory.rooms[roomName].outerInvaderOperation;
    assert.equal(first.attempt, 1);
    first.result = "expired-unconfirmed";
    nextTick(ctx);
    ctx.OuterInvaderDefense.observe(room);
    const retried = ctx.Memory.rooms[roomName].outerInvaderOperation;
    assert.notEqual(retried.id, first.id, "same roster + expired-unconfirmed must start a new operation");
    assert.equal(retried.attempt, 2, "retry attempt is recorded");
    assert.equal(retried.result, undefined, "retry operation is active again");

    retried.result = "expired-unconfirmed";
    nextTick(ctx);
    ctx.OuterInvaderDefense.observe(room);
    assert.equal(ctx.Memory.rooms[roomName].outerInvaderOperation.id, retried.id,
        "only one unconfirmed retry is allowed; no endless respawn waves");
}

// A stale choice with plan=null must be re-evaluated even if its signature matches
// (E42S29: boosted hybrid had no plan before the new counter-body tier existed).
{
    const world = load();
    const {ctx} = world;
    const {home, room, roomName} = pairWorld(world);
    const intel = ctx.OuterInvaderDefense.observe(room);
    const op = ctx.Memory.rooms[roomName].outerInvaderOperation;
    op.choice = {signature:intel.signature, plan:null, travel:0, rated:intel.units};
    const makeTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName, outerInvaderOrder:ops.outerInvaderOrder}];
    const result = ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
    assert.ok(result.name, "a cached plan=null choice must be re-selected");
    assert.equal(world.spawnCalls.length, 1);
    assert.equal(world.spawnCalls[0].role, "outerHarvestDefenser");
}

// No vision + cached plan=null: still request a scout, but also re-select from
// valid memory intel and spawn (E42S29 boosted hybrid before the new plan existed).
{
    const world = load();
    const {ctx} = world;
    const {home, room, roomName} = pairWorld(world);
    const intel = ctx.OuterInvaderDefense.observe(room);
    const op = ctx.Memory.rooms[roomName].outerInvaderOperation;
    op.choice = {signature:intel.signature, plan:null, travel:0, rated:intel.units};
    delete ctx.Game.rooms[roomName];       // no vision
    nextTick(ctx, 200);                    // intel is stale -> needsScout also fires
    const makeTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName, outerInvaderOrder:ops.outerInvaderOrder}];
    const result = ctx.OuterInvaderDefense.dispatch(roomName, home, undefined, makeTasks);
    assert.ok(result.name, "plan-null operation must re-select from memory intel without vision");
    assert.ok(world.spawnCalls.some(c => c.role === "outerInvaderScout"),
        "visibility scouting must still be requested");
    assert.ok(world.spawnCalls.some(c => c.role === "outerHarvestDefenser"),
        "the defender must not wait for the scout to return");
}

// No vision: an unconfirmed operation can restart from still-valid memory intel
// and spawn a defender without waiting for the repeatedly-dying scout.
{
    const world = load();
    const {ctx} = world;
    const home = makeHome(ctx);
    const roomName = "E32S30";
    addSourceMemory(ctx, roomName, home.name);
    const hostile = invader("inv-y", 13, 10,
        {a:0, r:1, h:0, m:2, ranged:10, hp:1000, boosts:[], until:ctx.Game.time + 2000}, roomName);
    const room = makeRoom(roomName, [hostile]);
    ctx.Game.rooms[roomName] = room;
    ctx.OuterInvaderDefense.observe(room);
    const op = ctx.Memory.rooms[roomName].outerInvaderOperation;
    op.result = "expired-unconfirmed";
    delete ctx.Game.rooms[roomName];       // no vision
    nextTick(ctx);
    const makeTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName, outerInvaderOrder:ops.outerInvaderOrder}];
    const result = ctx.OuterInvaderDefense.dispatch(roomName, home, undefined, makeTasks);
    assert.ok(result.name, "unconfirmed defense must retry from memory intel without vision");
    assert.equal(world.spawnCalls.length, 1);
    assert.equal(world.spawnCalls[0].role, "outerHarvestDefenser");
    assert.equal(ctx.Memory.rooms[roomName].outerInvaderOperation.attempt, 2);
}

// The first member cannot leave or attack before the complete pair has spawned and assembled.
{
    const world = load();
    const {ctx} = world;
    const {home, room, roomName} = pairWorld(world);
    const makeTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName, outerInvaderOrder:ops.outerInvaderOrder}];
    const firstResult = ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
    assert.equal(firstResult.name, world.spawnCalls[0].name);
    const first = ctx.Game.creeps[firstResult.name];
    const firstTask = makeDefenseTask(world.spawnCalls[0]);
    ctx.OuterInvaderDefense.run(first, firstTask);
    assert.equal(first.calls.length, 0, "one of two ordered members must wait; no solo movement or attack");

    nextTick(ctx);
    const secondResult = ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
    assert.ok(secondResult.name, "the second ordered member may spawn on the next pass");
    ctx.OuterInvaderDefense.run(first, firstTask);
    assert.equal(first.calls.length, 0, "the first member still waits while its mate is spawning");
}

// In a safe adjacent formation, both members heal the pressured front; the front keeps ranged fire up.
{
    const world = load();
    const {ctx} = world;
    const {home, room, roomName} = pairWorld(world);
    const makeTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName, outerInvaderOrder:ops.outerInvaderOrder}];
    ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
    nextTick(ctx);
    ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
    const [firstCall, secondCall] = world.spawnCalls;
    const front = ctx.Game.creeps[firstCall.name], rear = ctx.Game.creeps[secondCall.name];
    front.spawning = rear.spawning = false;
    front.room = rear.room = room;
    front.pos = makePos(10, 10, roomName);
    rear.pos = makePos(9, 10, roomName);
    nextTick(ctx);
    ctx.OuterInvaderDefense.run(front, makeDefenseTask(firstCall));
    ctx.OuterInvaderDefense.run(rear, makeDefenseTask(secondCall));
    assert.ok(front.calls.some(c => c[0] === "heal" && c[1] === "self"), "front directly heals itself");
    assert.ok(rear.calls.some(c => c[0] === "heal" && c[1] === front.name), "rear directly heals the front");
    assert.ok(front.calls.some(c => c[0] === "rangedAttack"), "front keeps ranged attacking while under pressure");
}

// Unsafe formation and a missing member both retreat and leave an operation result in history.
{
    const unsafe = load();
    const u = pairWorld(unsafe);
    const makeTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName:u.roomName, outerInvaderOrder:ops.outerInvaderOrder}];
    unsafe.ctx.OuterInvaderDefense.dispatch(u.roomName, u.home, u.room, makeTasks);
    nextTick(unsafe.ctx);
    unsafe.ctx.OuterInvaderDefense.dispatch(u.roomName, u.home, u.room, makeTasks);
    const [uFirst, uSecond] = unsafe.spawnCalls;
    const uFront = unsafe.ctx.Game.creeps[uFirst.name], uRear = unsafe.ctx.Game.creeps[uSecond.name];
    uFront.spawning = uRear.spawning = false;
    uFront.room = uRear.room = u.room;
    uFront.pos = makePos(10, 10, u.roomName);
    uRear.pos = makePos(9, 10, u.roomName);
    uFront.hits = 100;
    nextTick(unsafe.ctx);
    unsafe.ctx.OuterInvaderDefense.run(uFront, makeDefenseTask(uFirst));
    assert.equal(unsafe.ctx.Memory.rooms[u.roomName].outerInvaderOperation.result, "formation-broken");
    assert.ok(unsafe.retreatCalls.includes(uFront.name), "unsafe front must enter retreat handling");
    assert.equal(unsafe.ctx.Memory.outerInvaderHistory.at(-1).result, "formation-broken");

    const lost = load();
    const l = pairWorld(lost);
    const lostTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName:l.roomName, outerInvaderOrder:ops.outerInvaderOrder}];
    lost.ctx.OuterInvaderDefense.dispatch(l.roomName, l.home, l.room, lostTasks);
    nextTick(lost.ctx);
    lost.ctx.OuterInvaderDefense.dispatch(l.roomName, l.home, l.room, lostTasks);
    const lostFirst = lost.spawnCalls[0], lostSecond = lost.spawnCalls[1];
    const survivor = lost.ctx.Game.creeps[lostFirst.name];
    survivor.spawning = false;
    survivor.room = l.room;
    survivor.pos = makePos(10, 10, l.roomName);
    delete lost.ctx.Game.creeps[lostSecond.name];
    nextTick(lost.ctx);
    lost.ctx.OuterInvaderDefense.run(survivor, makeDefenseTask(lostFirst));
    assert.equal(lost.ctx.Memory.rooms[l.roomName].outerInvaderOperation.result, "member-lost");
    assert.ok(lost.retreatCalls.includes(survivor.name), "remaining member must retreat when its mate is missing");
    assert.equal(lost.ctx.Memory.outerInvaderHistory.at(-1).result, "member-lost");
}

// Confirmed clear and expired-without-vision are distinct; a heal-only Invader does not trigger a spawn.
{
    const confirmed = load();
    const roomName = "E40S40";
    const room = makeRoom(roomName, [invader("clear-me", 10, 10,
        {a:1, r:0, h:0, m:1, hp:1000, boosts:[], until:5000}, roomName)]);
    confirmed.ctx.Game.rooms[roomName] = room;
    confirmed.ctx.OuterInvaderDefense.observe(room);
    room.setHostiles([]);
    nextTick(confirmed.ctx);
    confirmed.ctx.OuterInvaderDefense.observe(room);
    assert.equal(confirmed.ctx.Memory.rooms[roomName].outerInvaderOperation.result, "clear-observed");

    const expired = load();
    const home = makeHome(expired.ctx);
    const unseenName = "E41S41";
    const unseen = makeRoom(unseenName, [invader("expire-me", 10, 10,
        {a:1, r:0, h:0, m:1, hp:1000, boosts:[], until:expired.ctx.Game.time + 5}, unseenName)]);
    expired.ctx.Game.rooms[unseenName] = unseen;
    expired.ctx.OuterInvaderDefense.observe(unseen);
    const until = expired.ctx.Memory.rooms[unseenName].outerInvaderOperation.until;
    nextTick(expired.ctx, until - expired.ctx.Game.time + 1);
    delete expired.ctx.Game.rooms[unseenName];
    expired.ctx.OuterInvaderDefense.dispatch(unseenName, home, undefined, () => []);
    assert.equal(expired.ctx.Memory.rooms[unseenName].outerInvaderOperation.result, "expired-unconfirmed");

    const healerOnly = load();
    const healerHome = makeHome(healerOnly.ctx);
    const healerName = "E42S42";
    const healerRoom = makeRoom(healerName, [invader("healer-only", 10, 10,
        {a:0, r:0, h:5, m:2, hp:1000, boosts:[], until:5000}, healerName)]);
    healerOnly.ctx.Game.rooms[healerName] = healerRoom;
    const result = healerOnly.ctx.OuterInvaderDefense.dispatch(healerName, healerHome, healerRoom, () => []);
    assert.equal(result.handled, false, "heal-only intel is not a defensive operation");
    assert.equal(healerOnly.spawnCalls.length, 0, "heal-only Invader must not spawn a fighter");
}

console.log("outer Invader operation regressions passed");
