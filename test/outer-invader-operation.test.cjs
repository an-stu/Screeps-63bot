const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "modules", "strategy_outerInvaderDefense.js"), "utf8");
const C = {
    MOVE: "move", HEAL: "heal", RANGED_ATTACK: "ranged_attack", ATTACK: "attack",
    OK: 0, FIND_HOSTILE_CREEPS: 1, FIND_HOSTILE_STRUCTURES: 2, FIND_STRUCTURES: 107,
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
    const raidClearCalls = [];
    const profile = creep => creep.profile ? {...creep.profile, id: creep.id} : null;
    const pairPlan = {
        key: "test-pair", kind: "pair", rounds: 8,
        bodies: [
            [C.MOVE, C.MOVE, C.HEAL, C.RANGED_ATTACK],
            [C.MOVE, C.MOVE, C.HEAL, C.RANGED_ATTACK],
        ],
    };
    const singlePlan = {key:"test-single", kind:"ranged", rounds:8,
        bodies:[[C.MOVE, C.MOVE, C.HEAL, C.RANGED_ATTACK]]};
    const context = {
        ...C,
        Game: {
            time: 1000, rooms: {}, creeps: {},
            map: {findRoute: () => [{room: "middle"}], getRoomLinearDistance: () => 1,
                describeExits: () => ({})},
        },
        Memory: {rooms: {}},
        Creep: function () {},
        RoomPosition: function (x, y, roomName) { return makePos(x, y, roomName); },
        OuterInvaderPlan: {
            profile,
            choose: () => singlePlan,
            cost: body => body.reduce((total, part) => total + ({
                [C.MOVE]: 50, [C.HEAL]: 250, [C.RANGED_ATTACK]: 150, [C.ATTACK]: 80,
            }[part] || 0), 0),
            plainSpeed: body => body.filter(part=>part===C.MOVE).length*2>=body.length,
            supportsMeleeBudget(body, plan, capacity) {
                if (!Array.isArray(body)) return false;
                const budget = plan?.meleeBudget;
                const moves = body.filter(part => part === C.MOVE).length;
                return plan?.kind === "melee" && plan.bodies?.length === 1 && budget
                    && Number.isFinite(budget.fullCost) && budget.fullCost > capacity
                    && budget.travelFactor === 2 && body.length > 0 && body.length <= 50
                    && !body.includes(C.RANGED_ATTACK) && body.includes(C.ATTACK)
                    && this.cost(body) <= capacity && moves * 2 < body.length
                    && moves * 2 >= body.length - moves;
            },
        },
        StationSources: {
            outerRetreatMove(creep) { retreatCalls.push(creep.name); return "retreat"; },
            outerInvaderCount() {},
            healOuterAfterInvader() { return false; },
            clearOuterInvaderRaid(roomName) { raidClearCalls.push(roomName); },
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
    return {ctx, spawnCalls, retreatCalls, raidClearCalls, pairPlan, singlePlan};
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
            until: unit.until,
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

function singleInvaderWorld(world, roomName = "E11S10") {
    const fixture = pairWorld(world, roomName);
    fixture.room.setHostiles([fixture.hostiles[0]]);
    delete world.ctx.Game._outerInvaderDefenseIntel;
    return fixture;
}

// Pair formation/fight mechanics remain unit-tested under the historical
// operation shape, but are not launched by dispatch for a live Invader group.
// Seed an operation directly and use one live target so run() reaches its pair
// micro instead of the production multi-Invader retreat guard.
function seedPairOperation(world, {home, room, roomName}) {
    const {ctx, pairPlan} = world;
    const intel = ctx.OuterInvaderDefense.observe(room);
    const op = ctx.Memory.rooms[roomName].outerInvaderOperation;
    op.choice = {plan:pairPlan, rated:intel.units, travel:10};
    op.home = home.name;
    op.names = ["pair-front", "pair-rear"];
    op.lastSpawn = ctx.Game.time - 1;
    const homeRoom = ctx.Game.rooms[home.name];
    const front = makeCreep(ctx, op.names[0], homeRoom, 25, 25, pairPlan.bodies[0]);
    const rear = makeCreep(ctx, op.names[1], homeRoom, 24, 25, pairPlan.bodies[1]);
    ctx.Game.creeps[front.name] = front;
    ctx.Game.creeps[rear.name] = rear;
    const task = slot => ({taskName:"outerInvaderDefense", roomName,
        outerInvaderOrder:{id:op.id, home:home.name, slot, size:2}});
    return {op, intel, front, rear, frontTask:task(0), rearTask:task(1)};
}

function singleMeleeDispatchWorld(capacity = 1350, untilOffset = 2000) {
    const world = load();
    const {ctx} = world;
    const home = makeHome(ctx, "E10S10", capacity);
    const roomName = "E11S10";
    addSourceMemory(ctx, roomName, home.name);
    const room = makeRoom(roomName, [invader("melee-budget-target", 13, 10,
        {a:1, r:0, h:0, m:1, attack:30, hp:1000, boosts:[], until:ctx.Game.time + untilOffset}, roomName)]);
    ctx.Game.rooms[roomName] = room;
    return {world, ctx, home, room, roomName,
        makeTasks: (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
            roomName, outerInvaderOrder:ops.outerInvaderOrder}],
    };
}

function soloContactWorld({homeExit = true, openExit = true} = {}) {
    const world = load();
    const {ctx} = world;
    const home = makeHome(ctx);
    const roomName = "E11S10";
    addSourceMemory(ctx, roomName, home.name);
    const room = makeRoom(roomName, [invader("melee", 2, 25,
        {a:1, r:0, h:0, m:2, attack:30, hp:1000, boosts:[], until:ctx.Game.time + 2000}, roomName)]);
    ctx.Game.rooms[roomName] = room;
    ctx.Game.map.describeExits = () => homeExit ? {7:home.name} : {1:"E11S9"};
    ctx.OuterInvaderPlan.choose = () => ({key:"solo-ranged-no-contact", kind:"ranged",
        allowContact:false, rounds:8, bodies:[[C.MOVE, C.MOVE, C.HEAL, C.RANGED_ATTACK]]});
    const makeTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName, outerInvaderOrder:ops.outerInvaderOrder}];
    const spawned = ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
    const creep = ctx.Game.creeps[spawned.name];
    creep.spawning = false;
    creep.room = room;
    creep.pos = makePos(1, 25, roomName);
    if (!openExit) ctx.RoomPosition = function (x, y, name) {
        return {...makePos(x, y, name), walkable:() => false};
    };
    ctx.OuterInvaderDefense.run(creep, makeDefenseTask(world.spawnCalls[0]));
    return {ctx, creep, roomName, retreatCalls:world.retreatCalls};
}

function soloHybridKiteWorld({fatigue = 0} = {}) {
    const world = load();
    const {ctx} = world;
    const home = makeHome(ctx);
    const roomName = "E11S10";
    addSourceMemory(ctx, roomName, home.name);
    const hostile = invader("hybrid", 15, 34,
        {a:1, r:1, h:0, m:1, attack:30, ranged:10, hp:1000, boosts:[], until:ctx.Game.time + 2000}, roomName);
    const room = makeRoom(roomName, [hostile]);
    ctx.Game.rooms[roomName] = room;
    ctx.OuterInvaderPlan.choose = () => ({key:"solo-ranged-no-contact", kind:"ranged",
        allowContact:false, rounds:8, bodies:[[C.MOVE, C.MOVE, C.HEAL, C.RANGED_ATTACK]]});
    const makeTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName, outerInvaderOrder:ops.outerInvaderOrder}];
    const spawned = ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
    const creep = ctx.Game.creeps[spawned.name];
    creep.spawning = false;
    creep.room = room;
    creep.pos = makePos(16, 36, roomName);
    creep.fatigue = fatigue;
    ctx.OuterInvaderDefense.run(creep, makeDefenseTask(world.spawnCalls[0]));
    return {ctx, creep, roomName, hostile, retreatCalls:world.retreatCalls};
}

function makeDefenseTask(call) { return call.tasks[0]; }

function runScout(ctx, creep, task) {
    creep.lastTask = () => task;
    creep.suicide = function () { this.calls.push(["suicide"]); return C.OK; };
    return ctx.Creep.prototype.outerInvaderScout.call(creep);
}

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

// Old pure-intel endings may retry the same roster, but dispatch owns the retry
// and only a successful spawn consumes it. observe() alone must not reopen it.
{
    for (const result of ["expired-unconfirmed", "intel-expired-or-mixed", "intel-expired", "intel-unavailable"]) {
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
        first.result = result;
        const oldId = first.id;
        const makeTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
            roomName, outerInvaderOrder:ops.outerInvaderOrder}];

        // Observation of the same roster is not a dispatch/retry event.
        nextTick(ctx);
        ctx.OuterInvaderDefense.observe(room);
        assert.equal(ctx.Memory.rooms[roomName].outerInvaderOperation.id, oldId,
            `${result}: observe must not consume a retry`);
        assert.equal(ctx.Memory.rooms[roomName].outerInvaderOperation.attempt, 1);

        // Use a one-creep plan so repeated same-tick dispatches cannot be
        // mistaken for the second slot of the same wave.
        ctx.OuterInvaderPlan.choose = () => ({key:"single", kind:"single", rounds:8,
            bodies:[[C.MOVE, C.RANGED_ATTACK]]});
        const spawned = ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
        assert.ok(spawned.name, `${result}: same roster should retry from dispatch`);
        const retried = ctx.Memory.rooms[roomName].outerInvaderOperation;
        assert.notEqual(retried.id, oldId, `${result}: a successful retry starts a new operation`);
        assert.equal(retried.attempt, 2, `${result}: successful retry is recorded`);
        assert.equal(retried.result, undefined, `${result}: retry operation is active again`);
        assert.equal(world.spawnCalls.filter(call => call.role === "outerHarvestDefenser").length, 1);
        ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
        assert.equal(ctx.Memory.rooms[roomName].outerInvaderOperation.id, retried.id,
            `${result}: repeated same-tick dispatch must not start another retry`);
        assert.equal(ctx.Memory.rooms[roomName].outerInvaderOperation.attempt, 2);
        assert.equal(world.spawnCalls.filter(call => call.role === "outerHarvestDefenser").length, 1);
    }
}

// Retry gates: the old wave must be gone, the episode must be unengaged, the
// roster and deadline must still be trustworthy, and a failed spawn must not
// commit attempt=2.
{
    const makeFixture = (roomName, units = [
        invader("inv-gate", 13, 10,
            {a:0, r:1, h:0, m:2, ranged:10, hp:1000, boosts:[], until:3000}, roomName),
    ]) => {
        const world = load();
        const {ctx} = world;
        const home = makeHome(ctx);
        addSourceMemory(ctx, roomName, home.name);
        const room = makeRoom(roomName, units);
        ctx.Game.rooms[roomName] = room;
        ctx.OuterInvaderDefense.observe(room);
        return {world, ctx, home, room, roomName,
            makeTasks: (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
                roomName, outerInvaderOrder:ops.outerInvaderOrder}],
        };
    };

    // A live old defender blocks retry; once it is gone, the next tick can retry.
    {
        const f = makeFixture("E31S31");
        f.ctx.OuterInvaderPlan.choose = () => ({key:"single", kind:"single", rounds:8,
            bodies:[[C.MOVE, C.RANGED_ATTACK]]});
        const firstSpawn = f.ctx.OuterInvaderDefense.dispatch(f.roomName, f.home, f.room, f.makeTasks);
        const old = f.ctx.Memory.rooms[f.roomName].outerInvaderOperation;
        const oldId = old.id;
        old.result = "expired-unconfirmed";
        f.ctx.OuterInvaderDefense.dispatch(f.roomName, f.home, f.room, f.makeTasks);
        assert.equal(f.world.spawnCalls.length, 1, "a living old defender blocks another wave");
        assert.equal(f.ctx.Memory.rooms[f.roomName].outerInvaderOperation.id, oldId);
        delete f.ctx.Game.creeps[firstSpawn.name];
        nextTick(f.ctx);
        const retry = f.ctx.OuterInvaderDefense.dispatch(f.roomName, f.home, f.room, f.makeTasks);
        assert.ok(retry.name, "the same roster may retry after the old team is gone");
        assert.equal(f.ctx.Memory.rooms[f.roomName].outerInvaderOperation.attempt, 2);
    }

    // Contact in the previous wave is not an unconfirmed retry candidate.
    {
        const f = makeFixture("E31S32");
        const old = f.ctx.Memory.rooms[f.roomName].outerInvaderOperation;
        const oldId = old.id;
        old.result = "intel-expired";
        old.engaged = true;
        f.ctx.Memory.outerInvaderHistory.find(row => row.id === old.id).engaged = true;
        nextTick(f.ctx);
        f.ctx.OuterInvaderDefense.dispatch(f.roomName, f.home, f.room, f.makeTasks);
        assert.equal(f.world.spawnCalls.length, 0, "an engaged old operation must not retry");
        assert.equal(f.ctx.Memory.rooms[f.roomName].outerInvaderOperation.id, oldId);
        assert.equal(f.ctx.Memory.rooms[f.roomName].outerInvaderOperation.attempt, 1);
    }

    // A failed/engaged wave must not fall through to the legacy boost-capable
    // dispatcher. The caller's handled gate must suppress that unsafe path.
    {
        const f = makeFixture("E31S35");
        const old = f.ctx.Memory.rooms[f.roomName].outerInvaderOperation;
        old.result = "no-safe-kite";
        old.engaged = f.ctx.Game.time - 10;
        nextTick(f.ctx);
        const result = f.ctx.OuterInvaderDefense.dispatch(f.roomName, f.home, f.room, f.makeTasks);
        assert.equal(result.handled, true,
            "finished failed wave stays handled and must not fall through to legacy dispatch");
        assert.equal(f.world.spawnCalls.length, 0,
            "this module must not respawn a lost wave by itself");

        // 敌人清空后旧通道自然无事可做（guardLegacy 判负 → handled:false）。
        f.room.setHostiles([]);
        nextTick(f.ctx);
        const before = f.world.spawnCalls.length;
        f.ctx.OuterInvaderDefense.dispatch(f.roomName, f.home, f.room, f.makeTasks);
        assert.equal(f.world.spawnCalls.length, before, "no live threats → nothing to respawn");
    }

    // A partial/subset roster is not the same encounter; do not retry a pair
    // operation after one member of the NPC roster has disappeared.
    {
        const roomName = "E31S33";
        const f = makeFixture(roomName, [
            invader("inv-gate-a", 13, 10,
                {a:0, r:1, h:0, m:2, ranged:10, hp:1000, boosts:[], until:3000}, roomName),
            invader("inv-gate-b", 13, 12,
                {a:0, r:1, h:0, m:2, ranged:10, hp:1000, boosts:[], until:3000}, roomName),
        ]);
        const old = f.ctx.Memory.rooms[roomName].outerInvaderOperation;
        const oldId = old.id;
        old.result = "expired-unconfirmed";
        nextTick(f.ctx);
        f.room.setHostiles([invader("inv-gate-a", 13, 10,
            {a:0, r:1, h:0, m:2, ranged:10, hp:1000, boosts:[], until:f.ctx.Game.time + 2000}, roomName)]);
        f.ctx.OuterInvaderDefense.dispatch(roomName, f.home, f.room, f.makeTasks);
        assert.equal(f.world.spawnCalls.length, 0, "retry requires an exact roster match");
        assert.equal(f.ctx.Memory.rooms[roomName].outerInvaderOperation.id, oldId);
        assert.equal(f.ctx.Memory.rooms[roomName].outerInvaderOperation.attempt, 1);
    }

    // A deadline that is credible but too near for assembly must not consume
    // the retry or replace the terminal operation.
    {
        const f = makeFixture("E31S34");
        const old = f.ctx.Memory.rooms[f.roomName].outerInvaderOperation;
        const oldId = old.id;
        old.result = "intel-expired";
        nextTick(f.ctx);
        f.room.setHostiles([invader("inv-gate", 13, 10,
            {a:0, r:1, h:0, m:2, ranged:10, hp:1000, boosts:[], until:f.ctx.Game.time + 5}, f.roomName)]);
        f.ctx.OuterInvaderDefense.dispatch(f.roomName, f.home, f.room, f.makeTasks);
        assert.equal(f.world.spawnCalls.length, 0, "too little TTL must block the retry");
        assert.equal(f.ctx.Memory.rooms[f.roomName].outerInvaderOperation.id, oldId);
        assert.equal(f.ctx.Memory.rooms[f.roomName].outerInvaderOperation.attempt, 1);
        assert.equal(f.ctx.Memory.rooms[f.roomName].outerInvaderOperation.result, "intel-expired");
    }

    // A busy/failed spawn is not a successful retry. The same tick may still
    // succeed later, but repeating dispatch after that success cannot duplicate it.
    {
        const f = makeFixture("E31S35");
        f.ctx.OuterInvaderPlan.choose = () => ({key:"single", kind:"single", rounds:8,
            bodies:[[C.MOVE, C.RANGED_ATTACK]]});
        const old = f.ctx.Memory.rooms[f.roomName].outerInvaderOperation;
        const oldId = old.id;
        old.result = "expired-unconfirmed";
        const trySpawn = f.ctx.StationHive.trySpawn;
        f.ctx.StationHive.trySpawn = () => null;
        const failed = f.ctx.OuterInvaderDefense.dispatch(f.roomName, f.home, f.room, f.makeTasks);
        assert.equal(failed.name, null);
        assert.equal(f.world.spawnCalls.length, 0);
        assert.equal(f.ctx.Memory.rooms[f.roomName].outerInvaderOperation.id, oldId);
        assert.equal(f.ctx.Memory.rooms[f.roomName].outerInvaderOperation.attempt, 1,
            "failed trySpawn cannot consume attempt=2");

        f.ctx.StationHive.trySpawn = trySpawn;
        const succeeded = f.ctx.OuterInvaderDefense.dispatch(f.roomName, f.home, f.room, f.makeTasks);
        assert.ok(succeeded.name, "retry remains available after a failed trySpawn");
        assert.equal(f.ctx.Memory.rooms[f.roomName].outerInvaderOperation.attempt, 2);
        f.ctx.OuterInvaderDefense.dispatch(f.roomName, f.home, f.room, f.makeTasks);
        assert.equal(f.world.spawnCalls.length, 1, "same-tick dispatch must not duplicate a completed retry");
    }
}

// Mixed or untrusted intel cannot authorize a spawn. run() also records the
// precise pure-intel termination reason instead of collapsing it into one code.
{
    const unknownWorld = load();
    const {ctx:unknownCtx} = unknownWorld;
    const unknownHome = makeHome(unknownCtx);
    const unknownName = "E31S36";
    addSourceMemory(unknownCtx, unknownName, unknownHome.name);
    const unknownRoom = makeRoom(unknownName, [{id:"unknown-npc", owner:{username:"Invader"},
        pos:makePos(13, 10, unknownName)}]);
    unknownCtx.Game.rooms[unknownName] = unknownRoom;
    const unknownIntel = unknownCtx.OuterInvaderDefense.observe(unknownRoom);
    const unknownOp = unknownCtx.Memory.rooms[unknownName].outerInvaderOperation;
    assert.equal(unknownIntel.until, null);
    assert.equal(unknownOp.until, null, "unknown TTL has no deadline");
    const unknownTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName:unknownName, outerInvaderOrder:ops.outerInvaderOrder}];
    const unknownDispatch = unknownCtx.OuterInvaderDefense.dispatch(unknownName, unknownHome, unknownRoom, unknownTasks);
    assert.equal(unknownDispatch.name, undefined, "unknown TTL cannot authorize a defender");
    assert.equal(unknownWorld.spawnCalls.length, 0);
    const unknownCreep = makeCreep(unknownCtx, "unknown-defender", unknownRoom, 20, 20, [C.MOVE]);
    unknownCtx.Game.creeps[unknownCreep.name] = unknownCreep;
    unknownOp.names = [unknownCreep.name];
    unknownCtx.OuterInvaderDefense.run(unknownCreep,
        {taskName:"outerInvaderDefense", roomName:unknownName,
            outerInvaderOrder:{id:unknownOp.id, slot:0, size:1}});
    assert.equal(unknownOp.result, "intel-unavailable");

    const mixedWorld = load();
    const {ctx:mixedCtx} = mixedWorld;
    const mixedHome = makeHome(mixedCtx);
    const mixedName = "E31S37";
    addSourceMemory(mixedCtx, mixedName, mixedHome.name);
    const mixedNpc = invader("mixed-npc", 13, 10,
        {a:0, r:1, h:0, m:2, ranged:10, hp:1000, boosts:[], until:mixedCtx.Game.time + 2000}, mixedName);
    const mixedRoom = makeRoom(mixedName, [mixedNpc,
        {id:"player-hostile", owner:{username:"OtherPlayer"}, pos:makePos(16, 10, mixedName)}]);
    mixedCtx.Game.rooms[mixedName] = mixedRoom;
    const mixedIntel = mixedCtx.OuterInvaderDefense.observe(mixedRoom);
    const mixedOp = mixedCtx.Memory.rooms[mixedName].outerInvaderOperation;
    assert.equal(mixedIntel.mixed, true);
    assert.equal(mixedOp.until, null, "mixed intel has no trusted NPC-only deadline");
    const mixedTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName:mixedName, outerInvaderOrder:ops.outerInvaderOrder}];
    const mixedDispatch = mixedCtx.OuterInvaderDefense.dispatch(mixedName, mixedHome, mixedRoom, mixedTasks);
    assert.equal(mixedDispatch.name, undefined, "mixed threat does not authorize this NPC-only defense");
    assert.equal(mixedWorld.spawnCalls.length, 0);
    const mixedCreep = makeCreep(mixedCtx, "mixed-defender", mixedRoom, 20, 20, [C.MOVE]);
    mixedCtx.Game.creeps[mixedCreep.name] = mixedCreep;
    mixedOp.names = [mixedCreep.name];
    mixedCtx.OuterInvaderDefense.run(mixedCreep,
        {taskName:"outerInvaderDefense", roomName:mixedName,
            outerInvaderOrder:{id:mixedOp.id, slot:0, size:1}});
    assert.equal(mixedOp.result, "mixed-threat");

    const expiredWorld = load();
    const {ctx:expiredCtx} = expiredWorld;
    const expiredName = "E31S38";
    const expiredNpc = invader("expired-npc", 13, 10,
        {a:0, r:1, h:0, m:2, ranged:10, hp:1000, boosts:[], until:expiredCtx.Game.time - 1}, expiredName);
    const expiredRoom = makeRoom(expiredName, [expiredNpc]);
    expiredCtx.Game.rooms[expiredName] = expiredRoom;
    expiredCtx.OuterInvaderDefense.observe(expiredRoom);
    const expiredOp = expiredCtx.Memory.rooms[expiredName].outerInvaderOperation;
    const expiredCreep = makeCreep(expiredCtx, "expired-defender", expiredRoom, 20, 20, [C.MOVE]);
    expiredCtx.Game.creeps[expiredCreep.name] = expiredCreep;
    expiredOp.names = [expiredCreep.name];
    expiredCtx.OuterInvaderDefense.run(expiredCreep,
        {taskName:"outerInvaderDefense", roomName:expiredName,
            outerInvaderOrder:{id:expiredOp.id, slot:0, size:1}});
    assert.equal(expiredOp.result, "intel-expired");
}

// A stale choice with plan=null must be re-evaluated even if its signature matches
// (E42S29: boosted hybrid had no plan before the new counter-body tier existed).
{
    const world = load();
    const {ctx} = world;
    const {home, room, roomName} = singleInvaderWorld(world);
    const intel = ctx.OuterInvaderDefense.observe(room);
    const op = ctx.Memory.rooms[roomName].outerInvaderOperation;
    op.choice = {signature:intel.signature, plan:null, travel:0, rated:intel.units};
    ctx.OuterInvaderPlan.choose = () => ({key:"reselected-single", kind:"ranged", rounds:8,
        bodies:[[C.MOVE, C.MOVE, C.HEAL, C.RANGED_ATTACK]]});
    const makeTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName, outerInvaderOrder:ops.outerInvaderOrder}];
    const result = ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
    assert.ok(result.name, "a cached plan=null choice must be re-selected");
    assert.equal(world.spawnCalls.length, 1);
    assert.equal(world.spawnCalls[0].role, "outerHarvestDefenser");
    assert.equal(op.choice.plan.key, "reselected-single");
}

// Stale active-raid memory suppresses scouts, but a cached null plan may still
// be reselected from valid per-unit intel without waiting for vision.
{
    const world = load();
    const {ctx} = world;
    const {home, room, roomName} = singleInvaderWorld(world);
    const intel = ctx.OuterInvaderDefense.observe(room);
    const op = ctx.Memory.rooms[roomName].outerInvaderOperation;
    op.choice = {signature:intel.signature, plan:null, travel:0, rated:intel.units};
    ctx.OuterInvaderPlan.choose = () => ({key:"reselected-single", kind:"ranged", rounds:8,
        bodies:[[C.MOVE, C.MOVE, C.HEAL, C.RANGED_ATTACK]]});
    delete ctx.Game.rooms[roomName];       // no vision
    nextTick(ctx, 200);                    // intel is stale -> needsScout also fires
    const makeTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName, outerInvaderOrder:ops.outerInvaderOrder}];
    const result = ctx.OuterInvaderDefense.dispatch(roomName, home, undefined, makeTasks);
    assert.ok(result.name, "plan-null operation must re-select from memory intel without vision");
    assert.ok(!world.spawnCalls.some(c => c.role === "outerInvaderScout"),
        "do not send another scout while remembered active Invader TTL remains");
    assert.ok(world.spawnCalls.some(c => c.role === "outerHarvestDefenser"),
        "the defender must not wait for the scout to return");
}

// A single-Invader no-plan decision is stable across dispatches. Materially
// changed enemy/capacity intel reopens selection immediately.
{
    const world=load();
    const {ctx}=world;
    const {home,room,roomName}=singleInvaderWorld(world);
    let selections=0;
    ctx.OuterInvaderPlan.choose=()=>{selections++;return null;};
    const tick=()=>ctx.OuterInvaderDefense.dispatch(roomName,home,room,()=>[]);
    tick();
    for(let i=0;i<8;i++) {nextTick(ctx);tick();}
    assert.equal(selections,1,"unchanged confirmed hold must not keep recomputing its body");
    room.getHostileCreeps()[0].profile.hp-=200;
    nextTick(ctx);tick();
    assert.equal(selections,2,"a weaker enemy can receive a new plan immediately");
    home.energyCapacityAvailable+=50;
    home.getEnergyCapacityAvailable=()=>home.energyCapacityAvailable;
    nextTick(ctx);tick();
    assert.equal(selections,3,"capacity change must invalidate the hold");
    nextTick(ctx,40);tick();
    assert.equal(selections,4,"stable hold is refreshed on the intel cadence");
    assert.equal(world.spawnCalls.length,0);
}

// No vision: dispatch can retry from still-valid memory intel and spawn a
// defender without waiting for the repeatedly-dying scout.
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
    ctx.OuterInvaderPlan.choose = () => ({key:"retry-single", kind:"ranged", rounds:8,
        bodies:[[C.MOVE, C.MOVE, C.HEAL, C.RANGED_ATTACK]]});
    const op = ctx.Memory.rooms[roomName].outerInvaderOperation;
    op.result = "expired-unconfirmed";
    delete ctx.Game.rooms[roomName];       // no vision
    nextTick(ctx);
    const makeTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName, outerInvaderOrder:ops.outerInvaderOrder}];
    const result = ctx.OuterInvaderDefense.dispatch(roomName, home, undefined, makeTasks);
    assert.ok(result.name, "dispatch must retry from memory intel without vision");
    assert.equal(world.spawnCalls.length, 1);
    assert.equal(world.spawnCalls[0].role, "outerHarvestDefenser");
    assert.equal(ctx.Memory.rooms[roomName].outerInvaderOperation.attempt, 2,
        "attempt=2 is committed after successful trySpawn");
    assert.ok(!world.spawnCalls.some(call => call.role === "outerInvaderScout"),
        "active no-vision intel must not trigger a stale-raid scout");
}

// E54S21（用户 2026-12-06）：首轮策划已选好 plan 但一个成员都没孵出来，
// intel 随后过期 ⇒ needsScout 成立；在途 raid 又不许派 scout。旧逻辑因为
// canDecideWithoutVision 要求 plan 为空，出兵被永久冻住直到 raid 自然过期。
// 只要 intel 未过期且 operation 没有成员，就必须继续按记忆情报出兵。
{
    const world = load();
    const {ctx} = world;
    const home = makeHome(ctx);
    const roomName = "E54S21";
    addSourceMemory(ctx, roomName, home.name);
    const hostile = invader("inv-e54", 13, 10,
        {a:1, r:1, h:0, m:2, attack:30, ranged:10, hp:1000, boosts:[], until:ctx.Game.time + 2000}, roomName);
    const room = makeRoom(roomName, [hostile]);
    ctx.Game.rooms[roomName] = room;
    ctx.OuterInvaderDefense.observe(room);
    const mem = ctx.Memory.rooms[roomName];
    const op = mem.outerInvaderOperation;
    // 首轮 dispatch 已经选型（plan 存在），但 spawn 因能量/队列没成功：names 为空。
    op.choice = {plan: world.singlePlan, travel: 30, signature: "stale",
        evaluatedAt: ctx.Game.time, rated: mem.outerInvaderIntel.units};
    // 超过 INTEL_REFRESH*3 未刷新视野 ⇒ needsScout；raid 未过期 ⇒ 不派 scout。
    nextTick(ctx, 200);
    delete ctx.Game.rooms[roomName];
    const makeTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName, outerInvaderOrder:ops.outerInvaderOrder}];
    const result = ctx.OuterInvaderDefense.dispatch(roomName, home, undefined, makeTasks);
    assert.ok(result.name, "stale intel + 零成员：必须按记忆情报继续出兵");
    assert.equal(world.spawnCalls.filter(c => c.role === "outerHarvestDefenser").length, 1);
    assert.ok(!world.spawnCalls.some(c => c.role === "outerInvaderScout"),
        "在途 raid 仍然不许派 scout");
}

// E48S29: unknown TTL starts without a deadline; credible TTL for the same NPC
// refreshes the existing operation, and a stale operation deadline must not
// recycle a live defense member while it is still travelling into the mine.
{
    const world = load();
    const {ctx} = world;
    const home = makeHome(ctx);
    const roomName = "E48S29";
    addSourceMemory(ctx, roomName, home.name);
    const unknown = {
        id:"inv-48", owner:{username:"Invader"}, pos:makePos(13, 10, roomName),
    };
    const room = makeRoom(roomName, [unknown]);
    ctx.Game.rooms[roomName] = room;
    ctx.OuterInvaderDefense.observe(room);
    const op = ctx.Memory.rooms[roomName].outerInvaderOperation;
    const opId = op.id;
    assert.equal(op.until, null, "unknown TTL must not be recorded as a deadline");

    nextTick(ctx);
    const trustedUntil = ctx.Game.time + 3000;
    room.setHostiles([invader("inv-48", 13, 10,
        {a:0, r:1, h:0, m:2, ranged:10, hp:1000, boosts:[], until:trustedUntil}, roomName)]);
    ctx.OuterInvaderDefense.observe(room);
    assert.equal(ctx.Memory.rooms[roomName].outerInvaderOperation.id, opId,
        "same-roster TTL refresh must preserve the operation");
    assert.equal(ctx.Memory.rooms[roomName].outerInvaderOperation.until, trustedUntil,
        "same-roster credible intel refreshes the operation deadline");

    const makeTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName, outerInvaderOrder:ops.outerInvaderOrder}];
    const first = ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
    const front = ctx.Game.creeps[first.name];
    front.spawning = false;
    front.pos = makePos(24, 25, home.name);
    const liveOp = ctx.Memory.rooms[roomName].outerInvaderOperation;
    liveOp.until = ctx.Game.time - 1; // stale persisted deadline; fresh intel is still live
    ctx.OuterInvaderDefense.run(front, makeDefenseTask(world.spawnCalls[0]));
    assert.equal(liveOp.result, undefined, "stale op.until must not terminate against live refreshed intel");
    assert.ok(front.calls.length > 0, "the defense member should keep moving toward the mine");
    assert.equal(ctx.Memory.outerInvaderHistory.find(row => row.id === opId).result, undefined,
        "the original encounter must not be marked expired while the NPC is still alive");
}

// A legacy pair member encountering a newly/continuously live group is retired
// through retreat rather than executing the old pair micro.
{
    const world = load();
    const {ctx} = world;
    const {home, room, roomName} = pairWorld(world);
    const group = seedPairOperation(world, {home, room, roomName});
    group.front.room = room;
    group.front.pos = makePos(10, 10, roomName);
    ctx.OuterInvaderDefense.run(group.front, group.frontTask);
    assert.equal(group.op.result, "group-hold", "a live multi-Invader snapshot terminates the legacy operation");
    assert.ok(world.retreatCalls.includes(group.front.name), "a legacy member must retreat from a live group");
    assert.ok(!group.front.calls.some(call => call[0] === "rangedAttack"), "group compatibility cannot execute pair combat");
    assert.equal(ctx.Memory.outerInvaderHistory.at(-1).result, "group-hold");
}

// The old pair runner still waits for assembly once a pair operation exists.
// This seeds the operation directly because dispatch no longer creates it for
// two or more live Invaders.
{
    const world = load();
    const {ctx} = world;
    const {home, room, roomName} = singleInvaderWorld(world);
    const pair = seedPairOperation(world, {home, room, roomName});
    pair.rear.spawning = true;
    ctx.OuterInvaderDefense.run(pair.front, pair.frontTask);
    assert.equal(pair.front.calls.length, 0, "one of two ordered members must wait; no solo movement or attack");

    pair.rear.spawning = false;
    nextTick(ctx);
    ctx.OuterInvaderDefense.run(pair.front, pair.frontTask);
    assert.equal(pair.front.calls[0][0], "moveTo", "the front can approach only after its mate finishes spawning");
}

// In a safe adjacent formation, both members heal the pressured front; the front keeps ranged fire up.
{
    const world = load();
    const {ctx} = world;
    const {home, room, roomName} = singleInvaderWorld(world);
    const pair = seedPairOperation(world, {home, room, roomName});
    const {front, rear, frontTask, rearTask} = pair;
    front.spawning = rear.spawning = false;
    front.room = rear.room = room;
    front.pos = makePos(10, 10, roomName);
    rear.pos = makePos(9, 10, roomName);
    nextTick(ctx);
    ctx.OuterInvaderDefense.run(front, frontTask);
    ctx.OuterInvaderDefense.run(rear, rearTask);
    assert.ok(front.calls.some(c => c[0] === "heal" && c[1] === "self"), "front directly heals itself");
    assert.ok(rear.calls.some(c => c[0] === "heal" && c[1] === front.name), "rear directly heals the front");
    assert.ok(front.calls.some(c => c[0] === "rangedAttack"), "front keeps ranged attacking while under pressure");
}

// A no-contact solo ranger at actual melee distance should stop firing and
// take the adjacent open exit toward home; without a usable home exit it falls
// back to the ordinary retreat planner immediately.
{
    const exiting = soloContactWorld();
    const op = exiting.ctx.Memory.rooms[exiting.roomName].outerInvaderOperation;
    assert.equal(op.result, "melee-reached");
    assert.ok(!exiting.creep.calls.some(c => c[0] === "rangedAttack"), "do not shoot at direct melee contact");
    assert.ok(exiting.creep.calls.some(c => c[0] === "heal" && c[1] === "self"), "self-heal while leaving contact");
    assert.ok(exiting.creep.calls.some(c => c[0] === "move" && [6,7,8].includes(c[1])),
        "step west or diagonally onto the west exit");
    assert.equal(exiting.retreatCalls.length, 0, "use the adjacent home exit instead of generic retreat routing");

    for (const fallback of [soloContactWorld({homeExit:false}), soloContactWorld({openExit:false})]) {
        const fallbackOp = fallback.ctx.Memory.rooms[fallback.roomName].outerInvaderOperation;
        assert.equal(fallbackOp.result, "melee-reached");
        assert.ok(!fallback.creep.calls.some(c => c[0] === "rangedAttack"), "fallback also stops shooting at contact");
        assert.ok(fallback.retreatCalls.includes(fallback.creep.name),
            "without an adjacent open home exit, use the normal retreat planner immediately");
    }
}

// A hybrid Invader two tiles away still threatens the solo no-contact ranger.
// The ranger must keep firing and step to distance three even though ranged
// pressure is unchanged there; if fatigue prevents that safe step, retreat
// without labeling the situation as successful melee contact.
{
    const kiting = soloHybridKiteWorld();
    const op = kiting.ctx.Memory.rooms[kiting.roomName].outerInvaderOperation;
    const shot = kiting.creep.calls.find(c => c[0] === "rangedAttack");
    const move = kiting.creep.calls.find(c => c[0] === "move");
    assert.ok(shot, "keep shooting the hybrid Invader while kiting");
    assert.ok(move, "take an immediate legal retreat step");
    assert.equal(op.result, undefined,
        "range-two pressure is not actual melee contact");
    assert.equal(kiting.retreatCalls.length, 0, "a legal in-range kiting step avoids generic retreat");
    const step = {1:[0,-1], 2:[1,-1], 3:[1,0], 4:[1,1], 5:[0,1], 6:[-1,1], 7:[-1,0], 8:[-1,-1]}[move[1]];
    assert.ok(step, "the kiting action is a one-step move");
    const currentGap = Math.max(Math.abs(16 - kiting.hostile.pos.x), Math.abs(36 - kiting.hostile.pos.y));
    const nextGap = Math.max(Math.abs(16 + step[0] - kiting.hostile.pos.x),
        Math.abs(36 + step[1] - kiting.hostile.pos.y));
    assert.equal(currentGap, 2, "the ranger starts at the requested gap of two");
    assert.equal(nextGap, 3, "move to the edge of ranged cover, not out of cover");
    assert.equal(kiting.hostile.profile.a, 1, "the hybrid has active melee damage");
    assert.equal(kiting.hostile.profile.r, 1, "the hybrid has an active ranged part");
    assert.equal(kiting.hostile.profile.m, 1, "the hybrid can move and follow");
    assert.equal(kiting.hostile.profile.ranged, 10, "the hybrid retains active ranged damage");
    assert.ok(nextGap <= 3 && nextGap > 1,
        "both the current gap of two and retreat gap of three remain within ranged cover, outside melee range");

    const blocked = soloHybridKiteWorld({fatigue:1});
    const blockedOp = blocked.ctx.Memory.rooms[blocked.roomName].outerInvaderOperation;
    assert.ok(blocked.retreatCalls.includes(blocked.creep.name),
        "when fatigue removes every legal step, use generic retreat handling");
    assert.equal(blockedOp.result, "no-safe-kite",
        "record the blocked kiting outcome instead of pretending melee contact occurred");
}

// Unsafe formation and a missing member both retreat and leave an operation result in history.
{
    const unsafe = load();
    const u = singleInvaderWorld(unsafe);
    const uPair = seedPairOperation(unsafe, {home:u.home, room:u.room, roomName:u.roomName});
    const uFront = uPair.front, uRear = uPair.rear;
    uFront.spawning = uRear.spawning = false;
    uFront.room = uRear.room = u.room;
    uFront.pos = makePos(10, 10, u.roomName);
    uRear.pos = makePos(9, 10, u.roomName);
    uFront.hits = 100;
    nextTick(unsafe.ctx);
    unsafe.ctx.OuterInvaderDefense.run(uFront, uPair.frontTask);
    assert.equal(unsafe.ctx.Memory.rooms[u.roomName].outerInvaderOperation.result, "formation-broken");
    assert.ok(unsafe.retreatCalls.includes(uFront.name), "unsafe front must enter retreat handling");
    assert.equal(unsafe.ctx.Memory.outerInvaderHistory.at(-1).result, "formation-broken");

    const lost = load();
    const l = singleInvaderWorld(lost);
    const lPair = seedPairOperation(lost, {home:l.home, room:l.room, roomName:l.roomName});
    const survivor = lPair.front;
    survivor.spawning = false;
    survivor.room = l.room;
    survivor.pos = makePos(10, 10, l.roomName);
    delete lost.ctx.Game.creeps[lPair.rear.name];
    nextTick(lost.ctx);
    lost.ctx.OuterInvaderDefense.run(survivor, lPair.frontTask);
    assert.equal(lost.ctx.Memory.rooms[l.roomName].outerInvaderOperation.result, "member-lost");
    assert.ok(lost.retreatCalls.includes(survivor.name), "remaining member must retreat when its mate is missing");
    assert.equal(lost.ctx.Memory.outerInvaderHistory.at(-1).result, "member-lost");
}

// An empty frame or expired TTL may end the operation, but only a recent
// confirmed contact by a still-present defender clears the raid early.
{
    const noWinner = load();
    const roomName = "E40S40";
    const room = makeRoom(roomName, [invader("boosted-no-winner", 10, 10,
        {a:1, r:0, h:0, m:1, hp:1000, boosts:["UH"], until:5000}, roomName)]);
    noWinner.ctx.Game.rooms[roomName] = room;
    noWinner.ctx.OuterInvaderDefense.observe(room);
    const op = noWinner.ctx.Memory.rooms[roomName].outerInvaderOperation;
    room.setHostiles([]);
    nextTick(noWinner.ctx);
    noWinner.ctx.OuterInvaderDefense.observe(room);
    assert.equal(op.result, undefined, "an empty frame without a recent winning contact is not a clear");
    assert.equal(noWinner.raidClearCalls.length, 0, "enemy boost alone must not clear an active raid");

    // Let the recorded TTL pass without a defender or renewed vision. This is
    // a terminal timeout, not early victory, and must not call the clear hook.
    const noWinnerHome = makeHome(noWinner.ctx);
    nextTick(noWinner.ctx, op.until - noWinner.ctx.Game.time + 1);
    delete noWinner.ctx.Game.rooms[roomName];
    noWinner.ctx.OuterInvaderDefense.dispatch(roomName, noWinnerHome, undefined, () => []);
    assert.equal(op.result, "expired-unconfirmed", "the raid ends at its trusted TTL");
    assert.equal(noWinner.raidClearCalls.length, 0, "TTL expiry is not an early-clear victory");

    // A boosted target may still be cleared early, but only after recent
    // contact and while the winning unboosted defender remains in the room.
    const winner = load();
    const winRoom = makeRoom(roomName, [invader("boosted-victim", 10, 10,
        {a:1, r:0, h:0, m:1, hp:1000, boosts:["UH"], until:5000}, roomName)]);
    winner.ctx.Game.rooms[roomName] = winRoom;
    winner.ctx.OuterInvaderDefense.observe(winRoom);
    const winOp = winner.ctx.Memory.rooms[roomName].outerInvaderOperation;
    const defender = makeCreep(winner.ctx, "unboosted-winner", winRoom, 11, 10,
        [C.MOVE, C.ATTACK, C.HEAL]);
    assert.ok(defender.body.every(part => !part.boost), "the dispatched defender remains unboosted");
    winner.ctx.Game.creeps[defender.name] = defender;
    winOp.names = [defender.name];
    winOp.engaged = winner.ctx.Game.time;
    winOp.lastContactAt = winner.ctx.Game.time;
    winRoom.setHostiles([]);
    nextTick(winner.ctx, 3);
    winner.ctx.OuterInvaderDefense.observe(winRoom);
    assert.equal(winOp.result, "clear-after-contact");
    assert.deepEqual(winner.raidClearCalls, [roomName],
        "a surviving defender's contact exactly three ticks ago remains within the inclusive win window");

    const staleWinner = load();
    const staleRoom = makeRoom(roomName, [invader("stale-victim", 10, 10,
        {a:1, r:0, h:0, m:1, hp:1000, boosts:[], until:5000}, roomName)]);
    staleWinner.ctx.Game.rooms[roomName] = staleRoom;
    staleWinner.ctx.OuterInvaderDefense.observe(staleRoom);
    const staleOp = staleWinner.ctx.Memory.rooms[roomName].outerInvaderOperation;
    const staleDefender = makeCreep(staleWinner.ctx, "stale-winner", staleRoom, 11, 10,
        [C.MOVE, C.ATTACK, C.HEAL]);
    staleWinner.ctx.Game.creeps[staleDefender.name] = staleDefender;
    staleOp.names = [staleDefender.name];
    staleOp.engaged = staleWinner.ctx.Game.time - 3;
    staleOp.lastContactAt = staleWinner.ctx.Game.time - 3;
    staleRoom.setHostiles([]);
    nextTick(staleWinner.ctx);
    staleWinner.ctx.OuterInvaderDefense.observe(staleRoom);
    assert.equal(staleOp.result, undefined, "contact four ticks ago is too stale to count as a win");
    assert.equal(staleWinner.raidClearCalls.length, 0, "a stale defender cannot clear the raid early");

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
    assert.equal(expired.raidClearCalls.length, 0, "expired no-vision intel is not an early victory");

    const healerPlan = {
        key:"passive-light-healer", kind:"ranged", rounds:20, allowContact:false,
        bodies:[[...Array(9).fill(C.MOVE), ...Array(9).fill(C.RANGED_ATTACK)]],
    };
    const healerOnly = load();
    const healerHome = makeHome(healerOnly.ctx, "E10S10", 1800);
    const healerName = "E42S42";
    const healerRoom = makeRoom(healerName, [invader("healer-only", 10, 10,
        {a:0, r:0, h:5, m:5, hp:1000, boosts:[], until:5000}, healerName)]);
    healerOnly.ctx.Game.rooms[healerName] = healerRoom;
    addSourceMemory(healerOnly.ctx, healerName, healerHome.name);
    healerOnly.ctx.OuterInvaderPlan.choose = () => healerPlan;
    const makeHealerTasks = () => [];
    const healerResult = healerOnly.ctx.OuterInvaderDefense.dispatch(
        healerName, healerHome, healerRoom, makeHealerTasks);
    assert.ok(healerResult.name, "a passive unboosted Light healer gets the explicit ranged counter");
    assert.deepEqual(healerOnly.spawnCalls[0].body, healerPlan.bodies[0]);
    assert.equal(healerOnly.ctx.OuterInvaderPlan.cost(healerPlan.bodies[0]), 1800);

    const capped = load();
    const cappedHome = makeHome(capped.ctx, "E10S10", 1799);
    const cappedRoom = makeRoom(healerName, [invader("healer-only-capped", 10, 10,
        {a:0, r:0, h:5, m:5, hp:1000, boosts:[], until:5000}, healerName)]);
    capped.ctx.Game.rooms[healerName] = cappedRoom;
    addSourceMemory(capped.ctx, healerName, cappedHome.name);
    capped.ctx.OuterInvaderPlan.choose = () => healerPlan;
    const cappedResult = capped.ctx.OuterInvaderDefense.dispatch(
        healerName, cappedHome, cappedRoom, makeHealerTasks);
    assert.equal(cappedResult.handled, true, "an over-capacity passive-healer plan remains handled");
    assert.equal(cappedResult.name, undefined);
    assert.equal(capped.spawnCalls.length, 0,
        "do not send the 9RA/9M Light-healer counter below its 1,800 energy cost");
}

// An old cached single-creep plan must not bypass the mobility rule after an upload.
{
    const w=load(), {ctx}=w;
    const f=singleInvaderWorld(w);
    const intel=ctx.OuterInvaderDefense.observe(f.room);
    const op=ctx.Memory.rooms[f.roomName].outerInvaderOperation;
    const live=intel.units.filter(unit=>unit && unit.until>ctx.Game.time);
    const vitality=live.map(unit=>[unit.id,Math.ceil(unit.hp/100),unit.attack,unit.ranged,unit.heal].join(":" )).join(",");
    op.choice={signature:`${f.home.name}|${f.home.energyCapacityAvailable}|${intel.signature}|${vitality}|unboosted-raid-v3`,
        plan:{key:"slow-old-plan",kind:"ranged",bodies:[[C.MOVE,C.HEAL,C.RANGED_ATTACK]],rounds:8},
        travel:10,rated:intel.units};
    const makeTasks=(data,ops)=>[{taskName:"outerInvaderDefense",id:data.id,
        roomName:f.roomName,outerInvaderOrder:ops.outerInvaderOrder}];
    let selections=0;
    ctx.OuterInvaderPlan.choose=()=>{selections++;return w.singlePlan;};
    const result=ctx.OuterInvaderDefense.dispatch(f.roomName,f.home,f.room,makeTasks);
    assert.equal(result.name,undefined,"a matching cached slow plan must be rejected at dispatch");
    assert.equal(op.choice.plan.key,"slow-old-plan","the matching cached plan was the one evaluated");
    assert.equal(selections,0,"a valid cache signature must not hide the body mobility guard");
    assert.equal(w.spawnCalls.length,0,"the old underpowered-MOVE body cannot spawn");
}

// Only a certified pure-melee capacity-fit may use the slower one-MOVE-per-two
// parts body; its slower travel estimate also participates in the TTL gate.
{
    const body = [...Array(10).fill(C.ATTACK), C.HEAL, ...Array(6).fill(C.MOVE)];
    const budgetPlan = {
        key:"single-melee-budget", kind:"melee", bodies:[body], rounds:8,
        meleeBudget:{fullCost:1600, travelFactor:2},
    };
    const fit = singleMeleeDispatchWorld(1350);
    fit.ctx.OuterInvaderPlan.choose = (_units, capacity) => {
        assert.equal(capacity, 1350);
        return budgetPlan;
    };
    const spawned = fit.ctx.OuterInvaderDefense.dispatch(fit.roomName, fit.home, fit.room, fit.makeTasks);
    assert.ok(spawned.name, "a certified melee budget body that fits capacity should dispatch");
    assert.deepEqual(fit.world.spawnCalls[0].body, body);
    assert.equal(fit.ctx.OuterInvaderPlan.cost(body), 1350);
    const op = fit.ctx.Memory.rooms[fit.roomName].outerInvaderOperation;
    const normalTravel = Math.ceil(10 * 1.5) + 15;
    assert.equal(op.choice.travel, normalTravel * 2, "the budget body's slower travel is doubled");

    const short = singleMeleeDispatchWorld(1350, 145);
    short.ctx.OuterInvaderPlan.choose = () => budgetPlan;
    short.ctx.OuterInvaderDefense.dispatch(short.roomName, short.home, short.room, short.makeTasks);
    assert.equal(short.world.spawnCalls.length, 0,
        "a deadline that fits normal travel but not doubled budget travel must block dispatch");
    assert.equal(short.ctx.Memory.rooms[short.roomName].outerInvaderOperation.choice.travel, normalTravel * 2);
}

// Plan labels and legacy metadata are not authorization to violate 1:1 MOVE.
{
    const body = [...Array(10).fill(C.ATTACK), C.HEAL, ...Array(6).fill(C.MOVE)];
    for (const plan of [
        {key:"mislabelled-budget", kind:"ranged", bodies:[body], rounds:8,
            meleeBudget:{fullCost:1600, travelFactor:2}},
        {key:"stale-slow-melee", kind:"melee", bodies:[body], rounds:8},
    ]) {
        const f = singleMeleeDispatchWorld(1350);
        f.ctx.OuterInvaderPlan.choose = () => plan;
        f.ctx.OuterInvaderDefense.dispatch(f.roomName, f.home, f.room, f.makeTasks);
        assert.equal(f.world.spawnCalls.length, 0, `${plan.key} must not bypass the plain-speed gate`);
    }
}

// Capacity selects and caches a normal plan; transient energy shortage waits
// for regeneration instead of treating current energy as a new capacity.
{
    const f = singleMeleeDispatchWorld(2000);
    const body = [...Array(10).fill(C.ATTACK), C.HEAL, ...Array(11).fill(C.MOVE)];
    const plan = {key:"normal-melee", kind:"melee", bodies:[body], rounds:8};
    let chooseCalls = 0;
    f.ctx.OuterInvaderPlan.choose = (_units, capacity) => {
        chooseCalls++;
        assert.equal(capacity, 2000);
        return plan;
    };
    f.home.currentEnergyAvailable = f.home.energyAvailable = 1500;
    f.ctx.OuterInvaderDefense.dispatch(f.roomName, f.home, f.room, f.makeTasks);
    assert.equal(f.world.spawnCalls.length, 0, "temporary energy below body cost should wait");
    nextTick(f.ctx);
    f.ctx.OuterInvaderDefense.dispatch(f.roomName, f.home, f.room, f.makeTasks);
    assert.equal(chooseCalls, 1, "temporary energy must not rerate the capacity-selected plan");
    assert.equal(f.ctx.Memory.rooms[f.roomName].outerInvaderOperation.choice.plan, plan);
    assert.equal(f.world.spawnCalls.length, 0);
}

// Ordinary scouts retire in place once they have vision, including when that
// vision confirms danger. Home ownership is cleared, but the target retry
// record remains available to suppress another scout until its retry time.
{
    const world = load();
    const {ctx} = world;
    const home = makeHome(ctx);
    const roomName = "E70S70";
    const scoutName = "ordinary-scout-danger";
    const retryRecord = {name:scoutName, retryAt:ctx.Game.time + 220};
    ctx.Memory.rooms[home.name] = {outerInvaderScout:scoutName};
    ctx.Memory.rooms[roomName] = {stationSources:{}};
    ctx.Memory.rooms[roomName].outerInvaderScout = retryRecord;
    const room = makeRoom(roomName, [invader("danger", 13, 10,
        {a:0, r:1, h:0, m:2, ranged:10, hp:1000, boosts:[], until:ctx.Game.time + 1000}, roomName)]);
    ctx.Game.rooms[roomName] = room;
    const creep = makeCreep(ctx, scoutName, room, 24, 25, [C.MOVE]);
    const task = {taskName:"outerInvaderScout", roomName, home:home.name,
        arriveBy:ctx.Game.time + 100};

    runScout(ctx, creep, task);

    assert.deepEqual(creep.calls, [["suicide"]], "visible danger is recorded before the scout suicides in place");
    assert.deepEqual(world.retreatCalls, [], "an ordinary scout must not use the outer-mine retreat planner");
    assert.equal(ctx.Memory.rooms[home.name].outerInvaderScout, undefined,
        "only the matching home pointer is cleared");
    assert.strictEqual(ctx.Memory.rooms[roomName].outerInvaderScout, retryRecord,
        "successful intel must preserve the target retry record");
    assert.equal(ctx.Memory.rooms[roomName].outerInvaderScout.retryAt, retryRecord.retryAt);
    assert.equal(ctx.Memory.rooms[roomName].outerInvaderIntel.units[0].r, 1,
        "dangerous intel is still observed before retirement");
}

// A scout that cannot arrive by its deadline also suicides where it is; it is
// neither sent to recycle nor moved through the mine-retreat logic.
{
    const world = load();
    const {ctx} = world;
    const home = makeHome(ctx);
    const roomName = "E70S71";
    const scoutName = "ordinary-scout-timeout";
    const retryRecord = {name:scoutName, retryAt:ctx.Game.time + 220};
    ctx.Memory.rooms[home.name] = {outerInvaderScout:scoutName};
    ctx.Memory.rooms[roomName] = {outerInvaderScout:retryRecord};
    const creep = makeCreep(ctx, scoutName, ctx.Game.rooms[home.name], 25, 25, [C.MOVE]);
    const task = {taskName:"outerInvaderScout", roomName, home:home.name,
        arriveBy:ctx.Game.time};

    runScout(ctx, creep, task);

    assert.deepEqual(creep.calls, [["suicide"]], "arrival timeout retires the scout without another task");
    assert.deepEqual(world.retreatCalls, []);
    assert.equal(ctx.Memory.rooms[home.name].outerInvaderScout, undefined);
    assert.strictEqual(ctx.Memory.rooms[roomName].outerInvaderScout, retryRecord,
        "timeout must preserve the target retry record too");
}

// Before its deadline and without target vision, an ordinary scout still
// travels toward the target instead of retiring early.
{
    const world = load();
    const {ctx} = world;
    const home = makeHome(ctx);
    const roomName = "E70S72";
    const scoutName = "ordinary-scout-enroute";
    const retryRecord = {name:scoutName, retryAt:ctx.Game.time + 220};
    ctx.Memory.rooms[home.name] = {outerInvaderScout:scoutName};
    ctx.Memory.rooms[roomName] = {outerInvaderScout:retryRecord};
    const creep = makeCreep(ctx, scoutName, ctx.Game.rooms[home.name], 25, 25, [C.MOVE]);
    const task = {taskName:"outerInvaderScout", roomName, home:home.name,
        arriveBy:ctx.Game.time + 100};

    runScout(ctx, creep, task);

    assert.equal(creep.calls[0][0], "moveTo", "the scout should continue toward its assigned room");
    assert.equal(creep.calls.length, 1);
    assert.equal(ctx.Memory.rooms[home.name].outerInvaderScout, scoutName);
    assert.strictEqual(ctx.Memory.rooms[roomName].outerInvaderScout, retryRecord);
    assert.deepEqual(world.retreatCalls, []);
}

// A garrison tripwire with continuing target vision reports in place and
// remains alive; the ordinary scout retirement rule does not apply to it.
{
    const world = load();
    const {ctx} = world;
    const home = makeHome(ctx);
    const roomName = "E70S73";
    const room = makeRoom(roomName);
    ctx.Game.rooms[roomName] = room;
    let reports = 0;
    ctx.CrossShardGarrison = {
        config(name) {
            assert.equal(name, home.name);
            return {active:true};
        },
        reportTripwire(seenRoom, name) {
            assert.equal(seenRoom, room);
            assert.equal(name, home.name);
            reports++;
            return {enemies:[]};
        },
    };
    const creep = makeCreep(ctx, "garrison-tripwire", room, 10, 10, [C.MOVE]);
    const task = {taskName:"outerInvaderScout", roomName, home:home.name,
        arriveBy:ctx.Game.time + 100, garrisonTripwire:true};

    runScout(ctx, creep, task);

    assert.equal(reports, 1, "visible tripwire must report each tick");
    assert.deepEqual(creep.calls, [], "an in-position tripwire should remain stationary and alive");
    assert.deepEqual(world.retreatCalls, []);
}


// 用户 2026-12-04：驻军（已完成订单的 defenser）遇新危险必须直接接战，
// 不回收；打不过时由外矿策略按需另派对应配置的 defenser。
{
    const fit = singleMeleeDispatchWorld(1350);
    const spawned = fit.ctx.OuterInvaderDefense.dispatch(fit.roomName, fit.home, fit.room, fit.makeTasks);
    const creep = fit.ctx.Game.creeps[spawned.name];
    creep.spawning = false;
    creep.room = fit.room;
    creep.pos = makePos(6, 25, fit.roomName);
    const task = makeDefenseTask(fit.world.spawnCalls[0]);
    delete fit.ctx.Memory.rooms[fit.roomName].outerInvaderOperation;
    fit.room.setHostiles([invader("new-raid", 13, 10,
        {a: 1, r: 0, h: 0, m: 1, attack: 30, hp: 1000, boosts: [], until: fit.ctx.Game.time + 1200}, fit.roomName)]);
    const before = creep.calls.length;
    fit.ctx.OuterInvaderDefense.run(creep, task);
    const acts = creep.calls.slice(before).map(c => c[0]);
    assert.ok(!acts.includes("popTask") && !acts.includes("addTask"),
        "驻军遇敌不得回收：" + JSON.stringify(acts));
    assert.ok(acts.includes("moveTo") || acts.includes("rangedAttack") || acts.includes("attack"),
        "驻军必须直接接战：" + JSON.stringify(acts));
}


// 用户 2026-12-07：战斗结束后（op 已结束）如果爬在矿房外，必须走回矿房
// 驻守，不许直接回家回收；矿房记忆已清时才回。
{
    const fit = singleMeleeDispatchWorld(1350);
    const spawned = fit.ctx.OuterInvaderDefense.dispatch(fit.roomName, fit.home, fit.room, fit.makeTasks);
    assert.ok(spawned && spawned.name, "dispatch spawns the melee counter");
    const creep = fit.ctx.Game.creeps[spawned.name];
    creep.spawning = false;
    const task = makeDefenseTask(fit.world.spawnCalls[0]);
    // 目标房已清：observe 记录 units=0，再把 op 标成已结束
    fit.room.setHostiles([]);
    delete fit.ctx.Game._outerInvaderDefenseIntel;
    fit.ctx.OuterInvaderDefense.observe(fit.room);
    fit.ctx.Memory.rooms[fit.roomName].outerInvaderOperation.result = "intel-expired";
    // 爬到相邻房（模拟战斗中撤出）
    creep.room = makeRoom("W1W1");
    creep.pos = makePos(10, 10, "W1W1");
    const before = creep.calls.length;
    fit.ctx.OuterInvaderDefense.run(creep, task);
    const calls = creep.calls.slice(before);
    assert.ok(!calls.some(c => c[0] === "popTask" || c[0] === "addTask"),
        "清场后不得回收/换任务：" + JSON.stringify(calls));
    const move = calls.find(c => c[0] === "moveTo");
    assert.ok(move && move[1] === 25 && move[2] === 25,
        "必须走回矿房中心驻守（moveRoom）：" + JSON.stringify(calls));
}

// 用户 2026-12-04：所有 defenser 打完（房间内无危险 Invader）后在矿房
// 原地驻守 —— 不 recycle、不离开房间；op 删掉也一样，直到自然老死。
{
    const fit = singleMeleeDispatchWorld(1350);
    const spawned = fit.ctx.OuterInvaderDefense.dispatch(fit.roomName, fit.home, fit.room, fit.makeTasks);
    assert.ok(spawned && spawned.name, "dispatch spawns the melee counter");
    const creep = fit.ctx.Game.creeps[spawned.name];
    creep.spawning = false;
    creep.room = fit.room;
    creep.pos = makePos(6, 25, fit.roomName);
    const task = makeDefenseTask(fit.world.spawnCalls[0]);
    // 敌人被清空（胜利）
    fit.room.setHostiles([]);
    let before = creep.calls.length;
    fit.ctx.OuterInvaderDefense.run(creep, task);
    let calls = creep.calls.slice(before).map(c => c[0]);
    assert.ok(!calls.includes("popTask") && !calls.includes("suicide"),
        "胜利后不得回收/自杀：" + JSON.stringify(calls));
    assert.ok(!calls.some(a => a === "moveTo" || a.startsWith("move")),
        "驻守不得发起离开房间的移动：" + JSON.stringify(calls));
    // op 被删除后继续驻守（不会因订单消失而回家回收）
    delete fit.ctx.Memory.rooms[fit.roomName].outerInvaderOperation;
    before = creep.calls.length;
    fit.ctx.OuterInvaderDefense.run(creep, task);
    calls = creep.calls.slice(before).map(c => c[0]);
    assert.ok(!calls.includes("popTask"), "op 结束仍原地驻守：" + JSON.stringify(calls));
}

// 用户 2026-12-07：其余多怪组合也接进 testedGroup / testedGroupPlan。
assert.ok(/isTestedMeleePair/.test(source) && /plan\.key==="two-melee"/.test(source),
    "two-melee 必须放行（严格 melee pair 校验）");
assert.ok(/plan\.key==="melee-plus-healer"/.test(source)
    && /isTestedFighterHealerPair/.test(source), "melee-plus-healer 必须放行");
assert.ok(/isTestedRangedHybridPair/.test(source) && /plan\.key==="ranged-plus-hybrid"/.test(source),
    "ranged-plus-hybrid 必须放行");
assert.ok(/isTestedRangedHealerPair/.test(source) && /plan\.key==="ranged-plus-healer"/.test(source),
    "ranged-plus-healer 必须放行");

// 用户 2026-12-07（E52S29）：强化 hybrid + 无强化 ranger 的已验证组合必须
// 同时接进 testedGroup（编制判定）和 testedGroupPlan（方案放行）。
assert.ok(/isTestedBoostedHybridRangerPair\?\.\(intel\.units\)/.test(source)
    || /isTestedBoostedHybridRangerPair/.test(source),
    "testedGroup 必须包含该已验证组合");
assert.ok(/plan\.key==="boosted-hybrid-pair-kiter"/.test(source),
    "testedGroupPlan 必须放行 boosted-hybrid-pair-kiter");
assert.ok(/plan\.rounds <= 30/.test(source),
    "kiter 方案必须有回合上限（排除 68/95 回合马拉松组合）");

// ---------------------------------------------------------------------------
// 2026-12-14 外矿 kiter 实战失败回归（E59S26/E52S29）：
// 1) 敌人受损后 liveGroupStillCovered 仍用初始 rated 判定方案，不能 mid-fight group-hold；
// 2) kiter 进房先在边缘内收（staging），再主动保持距离，避免贴边被 hybrid 逼角；
// 3) 强 kiter 被贴身且模型可站桩取胜时继续输出，不立刻 melee-reached 放弃；
// 4) 进房前按最后目击位置/边框中点避开从敌占门口进入；
// 5) observe 持久化敌人坐标供安全入口选择。
// ---------------------------------------------------------------------------
{
    // observe 记录并刷新 Invader 坐标（同 tick 缓存清理后立即可见）。
    const world = load();
    const {ctx} = world;
    const roomName = "E20S21";
    const hostile = invader("pos-mover", 10, 10,
        {a:1, r:1, h:0, m:5, attack:30, ranged:10, hp:1000, boosts:[], until:ctx.Game.time + 500},
        roomName);
    const room = makeRoom(roomName, [hostile]);
    ctx.Game.rooms[roomName] = room;
    ctx.OuterInvaderDefense.observe(room);
    assert.deepEqual({...ctx.Memory.rooms[roomName].outerInvaderIntel.units[0].pos},
        {x:10, y:10}, "observe 必须记录敌人坐标");
    nextTick(ctx);
    hostile.pos = makePos(11, 10, roomName);
    ctx.OuterInvaderDefense.observe(room);
    assert.deepEqual({...ctx.Memory.rooms[roomName].outerInvaderIntel.units[0].pos},
        {x:11, y:10}, "敌人移动后坐标必须刷新");
}

{
    // 敌人受损/掉部件后，已接战订单继续覆盖，不得以 group-hold 回收 kiter。
    const world = load();
    const {ctx} = world;
    const home = makeHome(ctx);
    const roomName = "E31S40";
    addSourceMemory(ctx, roomName, home.name);
    const hybrid = invader("deg-hybrid", 13, 10,
        {a:1, r:1, h:0, m:5, attack:60, ranged:20, hp:1000, boosts:["GO","KO","ZH","UH"], until:ctx.Game.time + 2000},
        roomName);
    const ranger = invader("deg-ranger", 13, 12,
        {a:0, r:3, h:0, m:5, attack:0, ranged:60, hp:1000, boosts:["GO","KO"], until:ctx.Game.time + 2000},
        roomName);
    const room = makeRoom(roomName, [hybrid, ranger]);
    ctx.Game.rooms[roomName] = room;
    ctx.OuterInvaderPlan.isTestedBoostedHybridRangerPair = units => Array.isArray(units)
        && units.length === 2 && units.some(u => u && u.a === 0 && u.r >= 1)
        && units.some(u => u && u.a >= 1);
    const kiterBody = [
        ...Array(13).fill(C.RANGED_ATTACK), ...Array(15).fill(C.MOVE), ...Array(2).fill(C.HEAL),
    ];
    ctx.OuterInvaderPlan.choose = () => ({key:"boosted-hybrid-pair-kiter", kind:"ranged",
        rounds:16, allowContact:false, bodies:[kiterBody.slice()]});
    const makeTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName, outerInvaderOrder:ops.outerInvaderOrder}];
    const spawned = ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
    assert.ok(spawned && spawned.name, "双强化组合必须出兵");
    const creep = ctx.Game.creeps[spawned.name];
    creep.spawning = false;
    creep.room = room;
    creep.pos = makePos(10, 10, roomName);

    // hybrid 丢 tough/RA/远程，只剩 UH 近战与少量移动部件；ranger 仍满编。
    hybrid.profile = {...hybrid.profile, a:1, r:0, h:0, m:2, attack:30, ranged:0, heal:0,
        hp:400, boosts:["UH"]};
    nextTick(ctx);
    const before = creep.calls.length;
    ctx.OuterInvaderDefense.run(creep, makeDefenseTask(world.spawnCalls[0]));
    const op = ctx.Memory.rooms[roomName].outerInvaderOperation;
    assert.equal(op.result, undefined, "受损敌人仍被初始 rated 覆盖，不得 group-hold");
    assert.equal(world.retreatCalls.length, 0, "不得中途回收/撤退");
    const calls = creep.calls.slice(before).map(c => c[0]);
    assert.ok(calls.some(a => a === "rangedAttack" || a === "move" || a === "heal"),
        "kiter 应继续战斗：" + JSON.stringify(calls));
}

{
    // 边缘接战前先向房内收拢，而不是站在边格原地开火。
    const world = load();
    const {ctx} = world;
    const home = makeHome(ctx);
    const roomName = "E31S41";
    addSourceMemory(ctx, roomName, home.name);
    const room = makeRoom(roomName, [invader("far-hybrid", 10, 29,
        {a:1, r:1, h:0, m:5, attack:30, ranged:10, hp:1000, boosts:[], until:ctx.Game.time + 2000},
        roomName)]);
    ctx.Game.rooms[roomName] = room;
    const body = [C.RANGED_ATTACK, C.RANGED_ATTACK, C.HEAL, C.MOVE, C.MOVE, C.MOVE];
    ctx.OuterInvaderPlan.choose = () => ({key:"edge-stager", kind:"ranged",
        rounds:8, allowContact:false, bodies:[body.slice()]});
    const makeTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName, outerInvaderOrder:ops.outerInvaderOrder}];
    const spawned = ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
    const creep = ctx.Game.creeps[spawned.name];
    creep.spawning = false;
    creep.room = room;
    creep.pos = makePos(1, 30, roomName);
    ctx.OuterInvaderDefense.run(creep, makeDefenseTask(world.spawnCalls[0]));
    const move = creep.calls.find(c => c[0] === "moveTo");
    assert.ok(move, "边缘 kiter 必须先移动到内圈");
    assert.equal(move[1], 25);
    assert.equal(move[2], 25);
    assert.equal(move[3].range, 6, "staging 目标为房中心 range 6");
}

{
    // 与 hybrid 同距 3 且在其射程内时，kiter 也要主动保持距离（旧逻辑原地站桩）。
    const world = load();
    const {ctx} = world;
    const home = makeHome(ctx);
    const roomName = "E31S42";
    addSourceMemory(ctx, roomName, home.name);
    const hostile = invader("near-hybrid", 13, 34,
        {a:1, r:1, h:0, m:5, attack:30, ranged:10, hp:1000, boosts:[], until:ctx.Game.time + 2000},
        roomName);
    const room = makeRoom(roomName, [hostile]);
    ctx.Game.rooms[roomName] = room;
    const body = [C.RANGED_ATTACK, C.RANGED_ATTACK, C.HEAL, C.MOVE, C.MOVE, C.MOVE];
    ctx.OuterInvaderPlan.choose = () => ({key:"proactive-kite", kind:"ranged",
        rounds:8, allowContact:false, bodies:[body.slice()]});
    const makeTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName, outerInvaderOrder:ops.outerInvaderOrder}];
    const spawned = ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
    const creep = ctx.Game.creeps[spawned.name];
    creep.spawning = false;
    creep.room = room;
    creep.pos = makePos(16, 36, roomName);
    ctx.OuterInvaderDefense.run(creep, makeDefenseTask(world.spawnCalls[0]));
    const move = creep.calls.find(c => c[0] === "move");
    assert.ok(move, "melee 敌人距离 3 时也必须主动风筝移动");
    const step = {1:[0,-1],2:[1,-1],3:[1,0],4:[1,1],5:[0,1],6:[-1,1],7:[-1,0],8:[-1,-1]}[move[1]];
    const nextGap = Math.max(Math.abs(16 + step[0] - 13), Math.abs(36 + step[1] - 34));
    assert.ok(nextGap >= 3, "移动后与 hybrid 至少保持 3 格（预判其下一步）");
}

{
    // 强 kiter 被贴身时按最坏 DPS 仍可站桩打死：继续输出，而不是满血 melee-reached。
    const world = load();
    const {ctx} = world;
    const home = makeHome(ctx);
    const roomName = "E31S43";
    addSourceMemory(ctx, roomName, home.name);
    const room = makeRoom(roomName, [invader("adj-hybrid", 10, 10,
        {a:1, r:1, h:0, m:5, attack:30, ranged:10, hp:1000, boosts:[], until:ctx.Game.time + 2000},
        roomName)]);
    ctx.Game.rooms[roomName] = room;
    const body = [
        ...Array(13).fill(C.RANGED_ATTACK), ...Array(15).fill(C.MOVE), ...Array(2).fill(C.HEAL),
    ];
    ctx.OuterInvaderPlan.choose = () => ({key:"tank-capable-kiter", kind:"ranged",
        rounds:16, allowContact:false, bodies:[body.slice()]});
    const makeTasks = (data, ops) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName, outerInvaderOrder:ops.outerInvaderOrder}];
    const spawned = ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
    const creep = ctx.Game.creeps[spawned.name];
    creep.spawning = false;
    creep.room = room;
    creep.pos = makePos(11, 10, roomName); // 与 hybrid 相邻
    ctx.OuterInvaderDefense.run(creep, makeDefenseTask(world.spawnCalls[0]));
    assert.equal(ctx.Memory.rooms[roomName].outerInvaderOperation.result, undefined,
        "可站桩取胜的强 kiter 不应立刻标记 melee-reached");
    assert.equal(world.retreatCalls.length, 0, "不应立刻撤离");
    assert.ok(creep.calls.some(c => c[0] === "rangedAttack"), "贴身时仍要输出");
    assert.ok(creep.calls.some(c => c[0] === "heal"), "贴身时仍要自愈");
}

{
    // 进房前从边框中坐标选择远离最后目击敌人的入口，先走到本房出口格再跨房。
    const world = load();
    const {ctx} = world;
    const homeName = "E51S29";
    const targetName = "E52S29";
    const homeRoom = {name: homeName, my: true, memory: {}, energyCapacityAvailable: 12900,
        energyAvailable: 12900, currentEnergyAvailable: 12900, getEnergyCapacityAvailable: () => 12900};
    ctx.Game.rooms[homeName] = homeRoom;
    ctx.Game.map.describeExits = name => name === homeName ? {3: targetName} : {};
    ctx.Game.map.getRoomTerrain = () => ({get: () => 0});
    const enemy = invader("door-camper", 1, 23,
        {a:1, r:1, h:0, m:5, attack:60, ranged:20, hp:1000, boosts:["GO","KO","UH","ZH"],
            until:ctx.Game.time + 2000}, targetName);
    const enemyProfile = {...enemy.profile, id: enemy.id, pos: {x: 1, y: 23}};
    const op = {
        id: targetName + ":1", roster: [enemy.id], until: ctx.Game.time + 2000,
        names: ["entry-kiter"], attempt: 1, home: homeName, lastSpawn: ctx.Game.time - 10,
        choice: {plan: {key:"entry", kind:"ranged", rounds:8, allowContact:false,
            bodies:[[C.RANGED_ATTACK, C.HEAL, C.MOVE]]}, rated:[enemyProfile], travel:20},
    };
    ctx.Memory.rooms[targetName] = {
        outerInvaderIntel: {at: ctx.Game.time, signature: "door", mixed: false, unknown: false,
            until: ctx.Game.time + 2000, units: [enemyProfile]},
        outerInvaderOperation: op,
    };
    const creep = makeCreep(ctx, "entry-kiter", homeRoom, 25, 25,
        [C.RANGED_ATTACK, C.HEAL, C.MOVE]);
    ctx.Game.creeps[creep.name] = creep;
    const task = {taskName:"outerInvaderDefense", roomName:targetName, home:homeName,
        outerInvaderOrder:{id:op.id, home:homeName, slot:0, size:1}};
    ctx.OuterInvaderDefense.run(creep, task);
    const exitCall = creep.calls.find(c => c[0] === "moveTo");
    assert.ok(exitCall, "应先走到本房安全出口");
    assert.equal(exitCall[1], 49, "home 在东侧出口列");
    assert.equal(exitCall[2], 48, "选择远离 y=23 敌人的边缘行");
    // 到达出口格后下一步直接朝东跨房（dir=3）。
    creep.pos = makePos(49, 48, homeName);
    creep.calls.length = 0;
    ctx.OuterInvaderDefense.run(creep, task);
    assert.ok(creep.calls.some(c => c[0] === "move" && c[1] === 3),
        "到达出口格后必须朝目标房方向跨房：" + JSON.stringify(creep.calls));
    // 无坐标情报时也不能盲走中段入口。
    delete enemyProfile.pos;
    nextTick(ctx);
    creep.pos = makePos(25, 25, homeName);
    creep.calls.length = 0;
    ctx.OuterInvaderDefense.run(creep, task);
    const fallback = creep.calls.find(c => c[0] === "moveTo");
    assert.ok(fallback && fallback[1] === 49, "无坐标时仍走本房出口格");
    assert.notEqual(fallback[2], 25, "无坐标兜底也应避开边框中段");
}

// 中九房常驻的 Source Keeper / Keeper Lair 不得把 Invader 小队误判为 mixed；
// 否则 intel.until / operation.until 为 null，T3RA 专项派兵和 TTL 结算都会卡住。
{
    const { ctx } = load();
    const roomName = "E56S26";
    const keeper = { id: "sk-1", owner: { username: "Source Keeper" }, hits: 5000, hitsMax: 5000,
        pos: makePos(8, 5, roomName) };
    const inv = invader("inv-sk", 40, 48,
        { a: 0, r: 3, h: 0, m: 5, ranged: 30, hp: 1000, boosts: [], until: ctx.Game.time + 400 }, roomName);
    const structures = [{ structureType: C.STRUCTURE_KEEPER_LAIR, pos: makePos(7, 6, roomName) }];
    const room = makeRoom(roomName, [inv, keeper], structures);
    ctx.Game.rooms[roomName] = room;
    let intel = ctx.OuterInvaderDefense.observe(room);
    assert.equal(intel.mixed, false, "Source Keeper + Keeper Lair 不能把 Invader 情报判成 mixed");
    assert.equal(intel.unknown, false);
    assert.equal(intel.until, ctx.Game.time + 400, "Invader 截止时间必须按 TTL 正常算出");
    const op = ctx.Memory.rooms[roomName].outerInvaderOperation;
    assert.equal(op.until, ctx.Game.time + 400, "operation.until 必须写入真实截止 tick");

    // Invader 自然到期离场后，即使 Keeper 仍在也应按 TTL 及时结算，而不是永久挂着。
    room.setHostiles([keeper]);
    nextTick(ctx, 401);
    intel = ctx.OuterInvaderDefense.observe(room);
    assert.equal(intel.mixed, false, "仅剩 Source Keeper 时仍不是 mixed");
    assert.equal(op.result, "expired-unconfirmed", "Invader 到期后 operation 必须及时结束");

    // 负对照：真实第三方威胁仍必须判成 mixed。
    const player = { id: "p-1", owner: { username: "OtherPlayer" }, hits: 1000, hitsMax: 1000,
        pos: makePos(30, 30, roomName) };
    room.setHostiles([keeper, player]);
    nextTick(ctx);
    assert.equal(ctx.OuterInvaderDefense.observe(room).mixed, true, "玩家/其他威胁仍须标为 mixed");
}

console.log("outer Invader operation regressions passed");
