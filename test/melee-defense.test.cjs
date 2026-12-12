// Regressions for opt-in, room-generic melee sentry defense.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../modules/strategy_meleeDefense.js"), "utf8");
const HOME = "W31N51";
const ROLE = "meleeSentry";
const TASK = "holdMeleeSentry";
const BOOSTS = {tough: "XGHO2", attack: "XUH2O", move: "XZHO2"};
const BOOST_RECIPE = {XGHO2: 90, XUH2O: 1110, XZHO2: 300};
const ATTACK_DAMAGE = 37 * 30 * 4;
const DIRECTIONS = {top: 1, topRight: 2, right: 3, bottomRight: 4,
    bottom: 5, bottomLeft: 6, left: 7, topLeft: 8};

function clone(value) { return JSON.parse(JSON.stringify(value)); }

function makeConfig(overrides = {}) {
    return {
        enabled: true,
        safeZone: {minX: 30, maxX: 45, minY: 28, maxY: 40},
        retreat: [39, 36],
        sectors: {
            north: {post: [36, 31], tiles: [[37, 31], [38, 31], [39, 31], [40, 31]]},
            west: {post: [31, 31], tiles: [[32, 31], [33, 31], [34, 31], [35, 31]]},
        },
        ...overrides,
    };
}

// An inherited property is not a recorded pressure timestamp, even if a
// sector happens to have the same name as an Object prototype method.
{
    const {ctx, room, spawnCalls} = load({config: makeConfig({
        pressure: {}, sectors: {toString:{post:[36,31]}},
    })});
    assert.equal(ctx.MeleeDefense.enabled(room), true);
    ctx.MeleeDefense.exec(room);
    assert.equal(spawnCalls.length, 0);
}

function pos(x, y, roomName = HOME) {
    return {
        x, y, roomName,
        getDirectionTo(target) {
            const dx = Math.sign(target.x - this.x), dy = Math.sign(target.y - this.y);
            if (!dx && dy < 0) return DIRECTIONS.top;
            if (dx > 0 && dy < 0) return DIRECTIONS.topRight;
            if (dx > 0 && !dy) return DIRECTIONS.right;
            if (dx > 0 && dy > 0) return DIRECTIONS.bottomRight;
            if (!dx && dy > 0) return DIRECTIONS.bottom;
            if (dx < 0 && dy > 0) return DIRECTIONS.bottomLeft;
            if (dx < 0 && !dy) return DIRECTIONS.left;
            if (dx < 0 && dy < 0) return DIRECTIONS.topLeft;
            return 0;
        },
    };
}

function configTiles(config) {
    return Object.values(config.sectors).flatMap(sector => [sector.post,
        ...(sector.fallback ? [sector.fallback] : []), ...(sector.tiles || [])]);
}

function makeRampart(x, y, hits = 100000, {my = true, isPublic = false, id} = {}, roomName = HOME) {
    return {id: id || `r-${roomName}-${x}-${y}`, structureType: "rampart", my, isPublic, hits,
        pos: pos(x, y, roomName)};
}

function defaultRamps(config, roomName) {
    return configTiles(config).map(([x, y]) => makeRampart(x, y, 100000, {}, roomName));
}

function hostile(id, x, y, parts = {}, roomName = HOME) {
    return {id, pos: pos(x, y, roomName), hits: 1000, spawning: false,
        getActiveBodyparts(type) { return parts[type] || 0; }};
}

function fullBoostedBody(tough = 3) {
    return [
        ...Array(tough).fill(null).map(() => ({type: "tough", boost: BOOSTS.tough})),
        ...Array(40 - tough).fill(null).map(() => ({type: "attack", boost: BOOSTS.attack})),
        ...Array(10).fill(null).map(() => ({type: "move", boost: BOOSTS.move})),
    ];
}

function harness({shard = "shard2", time = 1000, boostAvailable = true} = {}) {
    const spawnCalls = [], boostChecks = [];
    let nextName = 0;
    const ctx = {
        console: {log() {}},
        Creep: function () {},
        Game: {time, shard: {name: shard}, rooms: {}, creeps: {}},
        Memory: {rooms: {}},
        global: null,
        TOUGH: "tough", ATTACK: "attack", RANGED_ATTACK: "ranged_attack", MOVE: "move", WORK: "work",
        BODYPART_COST: {tough: 10, attack: 80, move: 50},
        LEFT: 7, RIGHT: 3, TOP: 1, TOP_RIGHT: 2, BOTTOM_RIGHT: 4, BOTTOM: 5, BOTTOM_LEFT: 6, TOP_LEFT: 8,
        EVENT_ATTACK: "attack",
        EVENT_ATTACK_TYPE_DISMANTLE: "dismantle",
        ATTACK_POWER: 30,
        TERRAIN_MASK_WALL: 1, TERRAIN_MASK_SWAMP: 2,
        LOOK_STRUCTURES: "structures", LOOK_CREEPS: "creeps", LOOK_POWER_CREEPS: "powerCreeps",
        STRUCTURE_RAMPART: "rampart",
        OBSTACLE_OBJECT_TYPES: ["spawn", "constructedWall", "extension", "storage"],
        RoomPosition: function (x, y, roomName) { Object.assign(this, pos(x, y, roomName)); },
        StationDefense: {nukeEvacActive(room) { return room.nuke === true; }},
        StationLab: {
            boostAble(room, recipe) { boostChecks.push({room, recipe: {...recipe}}); return boostAvailable; },
            generatorBoostResTask(recipe) { return [{taskName: "boostCreepBodyPart", data: {...recipe}}]; },
        },
        StationHive: {
            trySpawn(room, targetRoom, body, role, tasks) {
                const spawn = room.spawn.find(s => !s.spawning && !room.spawnedMap?.[s.id] && s.isActive());
                if (!spawn) return null;
                room.spawnedMap ||= {};
                room.spawnedMap[spawn.id] = 1;
                room.currentEnergyAvailable -= body.reduce((n, part) => n + {tough: 10, attack: 80, move: 50}[part], 0);
                const name = `${room.name}-sentry-${++nextName}`;
                spawnCalls.push({room, targetRoom, body: body.slice(), role, tasks: structuredClone(tasks)});
                ctx.Game.creeps[name] = {spawning: true};
                return name;
            },
        },
        UtilsTask: {
            taskData(taskName, taskAction, data) { return {taskName, ...(taskAction ? {taskAction} : {}), ...data}; },
        },
    };
    ctx.global = ctx;

    function addRoom({roomName = HOME, enabled = true, safeMode = 0, nuke = false,
        config = makeConfig(), ramparts, hostiles = [], events = [], owned = true} = {}) {
        const memory = {meleeDefense: clone(config)};
        if (!enabled) memory.meleeDefense.enabled = false;
        const room = {
            name: roomName,
            controller: {my: owned, safeMode},
            memory,
            spawn: [
                {id: `${roomName}-spawn-a`, spawning: false, isActive: () => true},
                {id: `${roomName}-spawn-b`, spawning: false, isActive: () => true},
            ],
            currentEnergyAvailable: 10000,
            spawnedMap: {},
            nuke,
            _allCreeps: [],
            _ramparts: ramparts || defaultRamps(memory.meleeDefense, roomName),
            _otherStructures: [],
            _hostiles: hostiles,
            creeps(role) { return role ? this._allCreeps.filter(c => c.memory.role === role) : this._allCreeps; },
            getStructures() { return [...this._ramparts, ...this._otherStructures]; },
            getTerrain() { return {get: () => 0}; },
            getEventLog() { return events; },
            getHostileCreeps() { return this._hostiles; },
            lookForAt(type, x, y) {
                if (type === "structures") return [...this._ramparts, ...this._otherStructures]
                    .filter(s => s.pos.x === x && s.pos.y === y);
                if (type === "creeps") return [...this._allCreeps, ...this._hostiles]
                    .filter(c => c.pos.x === x && c.pos.y === y);
                return [];
            },
        };
        ctx.Game.rooms[roomName] = room;
        ctx.Memory.rooms[roomName] = memory;
        return room;
    }

    vm.runInNewContext(source, ctx, {filename: "strategy_meleeDefense.js"});
    return {ctx, spawnCalls, boostChecks, addRoom};
}

function load(options = {}) {
    const env = harness(options);
    const room = env.addRoom(options);
    return {...env, room};
}

function makeSentry(ctx, room, sector, x, y, {body = fullBoostedBody(), spawning = false} = {}) {
    const creep = new ctx.Creep();
    Object.assign(creep, {
        name: `${room.name}-${sector}-sentry-${room._allCreeps.length + 1}`,
        room,
        pos: pos(x, y, room.name),
        spawning,
        body,
        hits: 5000, hitsMax: 5000,
        memory: {role: ROLE, tasks: [{taskName: TASK, roomName: room.name, sector}]},
        moveCalls: [],
        directionCalls: [],
        attackCalls: [],
        getActiveBodyparts(type) { return this.body.filter(part => part.type === type && part.hits !== 0).length; },
        originMoveTo(target, options) { this.moveCalls.push({target, options}); return 0; },
        moveTo(target, options) { this.moveCalls.push({target, options}); return 0; },
        move(direction) { this.directionCalls.push(direction); return 0; },
        attack(target) { this.attackCalls.push(target); return 0; },
        popTask() { this.popped = true; return this; },
        addTask(task) { this.addedTask = task; return this; },
        lastTask() { return this.memory.tasks.at(-1); },
    });
    room._allCreeps.push(creep);
    ctx.Game.creeps[creep.name] = creep;
    return creep;
}

// The plan is opt-in, validated, and no longer shard/room hard-coded.
{
    const {ctx, room} = load();
    assert.equal(ctx.MeleeDefense.enabled(room), true);
    assert.equal(typeof ctx.MeleeDefense.exec, "function");
    assert.equal(typeof ctx.MeleeDefense.hold, "function");
    assert.equal(typeof ctx.MeleeDefense.damageOn, "function");

    const disabled = load({enabled: false});
    assert.equal(disabled.ctx.MeleeDefense.enabled(disabled.room), false);
    disabled.ctx.MeleeDefense.exec(disabled.room);
    assert.equal(disabled.spawnCalls.length, 0);

    const foreign = load({owned: false});
    assert.equal(foreign.ctx.MeleeDefense.enabled(foreign.room), false,
        "an unowned room cannot activate a player defense plan");
}

// Safe mode suppresses dispatch even when it contains witnessed combat threats.
{
    const worker = hostile("safe-mode-dismantler", 36, 31, {work: 1});
    const {ctx, room, spawnCalls} = load({safeMode: 1, hostiles: [worker], events: [
        {event: "attack", objectId: worker.id, data: {attackType: "dismantle", damage: 500}},
    ]});
    ctx.MeleeDefense.exec(room);
    assert.equal(spawnCalls.length, 0, "safe mode blocks dispatch even after a qualifying hostile action");
    assert.equal(room.memory.meleeDefense.roster, undefined, "safe mode does not queue sentries");
}

{
    const {ctx, room, spawnCalls} = load({nuke: true,
        hostiles: [hostile("nuke-raider", 36, 31, {attack: 1})]});
    ctx.MeleeDefense.exec(room);
    assert.equal(spawnCalls.length, 0, "nuke evacuation blocks dispatch despite a current hostile");
    assert.equal(room.memory.meleeDefense.roster, undefined, "nuke evacuation does not queue sentries");
}

// Dispatch creates one named-sector sentry per current threatened sector, with
// the standard T3 body. Named IDs, not numeric slots, are carried in tasks.
{
    const {ctx, room, spawnCalls, boostChecks} = load({
        hostiles: [hostile("gate-raider", 36, 31, {attack: 1})],
    });
    ctx.MeleeDefense.exec(room);
    assert.equal(spawnCalls.length, 2, "one hostile in range of both cover sectors dispatches both sentries");
    assert.deepEqual(spawnCalls.map(call => call.tasks[0].sector), ["north", "west"]);
    assert.deepEqual(spawnCalls.map(call => call.tasks[0].roomName), [HOME, HOME]);
    for (const call of spawnCalls) {
        assert.equal(call.role, ROLE);
        assert.equal(call.targetRoom, HOME);
        assert.equal(call.body.length, 50, "body must respect MAX_CREEP_SIZE");
        const body = Array.from(call.body);
        assert.deepEqual(body.slice(0, 3), Array(3).fill("tough"));
        assert.deepEqual(body.slice(3, 40), Array(37).fill("attack"));
        assert.deepEqual(body.slice(40), Array(10).fill("move"));
        assert.deepEqual(call.tasks[1].data, BOOST_RECIPE,
            "boost data maps XGHO2→3 tough, XUH2O→37 attack and XZHO2→10 move parts");
    }
    assert.deepEqual(boostChecks.map(x => x.recipe), [BOOST_RECIPE, BOOST_RECIPE]);
    assert.deepEqual(Array.from(room._boost_need, need => ({...need})), [BOOST_RECIPE, BOOST_RECIPE],
        "accepted spawns register both T3 requests immediately for this tick's Lab pass");
    ctx.MeleeDefense.exec(room);
    assert.equal(spawnCalls.length, 2, "queued sector records suppress duplicate requests");
    assert.deepEqual(Object.keys(room.memory.meleeDefense.roster).sort(), ["north", "west"]);
}

{
    const {ctx, room} = load({hostiles: [hostile("armed", 36, 29, {ranged_attack: 1})]});
    ctx.StationHive.trySpawn = () => null;
    ctx.MeleeDefense.exec(room);
    assert.equal(room._boost_need, undefined, "a rejected spawn does not reserve compounds or Lab slots");
}

// vlab: a Swarm entered from the south, then locked onto the east gate
// before the south recruit was born. Reuse that slot without pulling a guard.
for (const phase of ['spawning','boosting','posted']) {
    const {ctx,room,spawnCalls} = load({hostiles:[hostile("ram",31,30,{attack:30})]});
    const guard = makeSentry(ctx,room,"north",36,31,{spawning:phase==='spawning'});
    if (phase==='boosting') guard.memory.tasks.push({taskName:'boostCreepBodyPart'});
    const roster=room.memory.meleeDefense.roster={north:{name:guard.name,tick:900}};
    ctx.MeleeDefense.exec(room);
    if (phase==='posted') {
        assert.equal(guard.memory.tasks[0].sector,'north');
        assert.equal(spawnCalls.length,1);
    } else {
        assert.equal(guard.memory.tasks[0].sector,'west');
        assert.equal(roster.west.name,guard.name);
        assert.equal(roster.north,undefined);
        assert.equal(spawnCalls.length,0);
    }
}

// A second room on shard3 uses the same generic implementation and its own
// configuration, rather than inheriting the old W31/shard2 gate.
{
    const {ctx, room, spawnCalls} = load({shard: "shard3", roomName: "E12S7",
        hostiles: [hostile("shard3-raider", 36, 31, {attack: 1}, "E12S7")]});
    ctx.MeleeDefense.exec(room);
    assert.deepEqual(spawnCalls.map(call => call.tasks[0].roomName), ["E12S7", "E12S7"]);
    assert.deepEqual(spawnCalls.map(call => call.tasks[0].sector), ["north", "west"]);
}

{
    const {ctx, room, spawnCalls} = load({hostiles: [hostile("energy-raider", 36, 31, {ranged_attack: 1})]});
    room.currentEnergyAvailable = 3489;
    ctx.MeleeDefense.exec(room);
    assert.equal(spawnCalls.length, 0);
    room.currentEnergyAvailable = 3490;
    ctx.MeleeDefense.exec(room);
    assert.equal(spawnCalls.length, 1);
    assert.equal(room.currentEnergyAvailable, 0);
}

{
    const {ctx, room} = load();
    const live = makeSentry(ctx, room, "north", 36, 31, {body: fullBoostedBody(5)});
    const target = hostile("old-body-target", 36, 32, {attack: 1});
    room._hostiles.push(target);
    ctx.MeleeDefense.hold(live, live.lastTask());
    assert.deepEqual(live.attackCalls, [target], "existing 5/35/10 sentries keep their post after reload");
    assert.equal(ctx.MeleeDefense.damageOn(room, target), 4200);
}

// Dispatch is based on a visible hostile's active capability and current cover
// geometry, not saved pressure or an event without its current hostile.
{
    const {ctx, room, spawnCalls} = load({hostiles: [
        hostile("west-melee-a", 34, 31, {attack: 1}),
        hostile("west-melee-b", 33, 31, {attack: 1}),
    ]});
    ctx.MeleeDefense.exec(room);
    assert.deepEqual(spawnCalls.map(call => call.tasks[0].sector), ["west"],
        "only sectors with cover within current attack range are selected");
    assert.equal(room.memory.meleeDefense.pressure, undefined, "current threats do not create saved pressure state");

    const unavailableBoost = load({boostAvailable: false,
        hostiles: [hostile("boost-check-raider", 36, 31, {attack: 1})]});
    unavailableBoost.ctx.MeleeDefense.exec(unavailableBoost.room);
    assert.equal(unavailableBoost.spawnCalls.length, 0, "missing boost stock blocks dispatch");
    assert.equal(unavailableBoost.room.memory.meleeDefense.blocked, "boost stock or labs");

    const saved = load();
    saved.room.memory.meleeDefense.pressure = {north: saved.ctx.Game.time, west: saved.ctx.Game.time};
    saved.ctx.MeleeDefense.exec(saved.room);
    assert.equal(saved.spawnCalls.length, 0, "saved pressure alone never dispatches a sentry");

    const eventOnly = load({events: [{event: "attack", data: {
        attackType: "dismantle", damage: 500,
    }, objectId: "no-longer-visible"}]});
    eventOnly.ctx.MeleeDefense.exec(eventOnly.room);
    assert.equal(eventOnly.spawnCalls.length, 0, "a prior event without its visible hostile is not enough");

    for (const [label, event] of [
        ["wrong object", {attackType: "dismantle", objectId: "other-creep", damage: 500}],
        ["wrong attack type", {attackType: "melee", objectId: "worker", damage: 500}],
        ["nonpositive damage", {attackType: "dismantle", objectId: "worker", damage: 0}],
    ]) {
        const worker = hostile("worker", 34, 31, {work: 1});
        const rejected = load({hostiles: [worker], events: [{event: "attack", objectId: event.objectId, data: {
            attackType: event.attackType, damage: event.damage,
        }}]});
        rejected.ctx.MeleeDefense.exec(rejected.room);
        assert.equal(rejected.spawnCalls.length, 0, `${label} does not qualify a WORK-only hostile`);
    }

    const worker = hostile("worker", 34, 31, {work: 1});
    const dismantle = load({hostiles: [worker], events: [{event: "attack", data: {
        attackType: "dismantle", damage: 500,
    }, objectId: worker.id}]});
    dismantle.ctx.MeleeDefense.exec(dismantle.room);
    assert.deepEqual(dismantle.spawnCalls.map(call => call.tasks[0].sector), ["west"],
        "a matching positive dismantle event qualifies its current WORK hostile");

    const workWithoutEvent = load({hostiles: [hostile("worker", 34, 31, {work: 1})]});
    workWithoutEvent.ctx.MeleeDefense.exec(workWithoutEvent.room);
    assert.equal(workWithoutEvent.spawnCalls.length, 0, "WORK without a matching dismantle event is not a threat");

    const ranged = load({hostiles: [hostile("ranged-raider", 36, 31, {ranged_attack: 1})]});
    ranged.ctx.MeleeDefense.exec(ranged.room);
    assert.deepEqual(ranged.spawnCalls.map(call => call.tasks[0].sector), ["north", "west"],
        "ranged reach selects every sector with usable cover within range three");

    const tieConfig = makeConfig({sectors: {
        west: {post: [31, 31], tiles: [[32, 31], [33, 31], [34, 31], [35, 31]]},
        north: {post: [36, 31], tiles: [[37, 31], [38, 31], [39, 31], [40, 31]]},
    }});
    const nearest = load({config: tieConfig, hostiles: [hostile("distant-raider", 35, 33, {attack: 1})]});
    nearest.ctx.MeleeDefense.exec(nearest.room);
    assert.deepEqual(nearest.spawnCalls.map(call => call.tasks[0].sector), ["west"],
        "an out-of-range hostile chooses its nearest usable sector, with ties resolved by config order");

    const spawning = hostile("spawning-worker", 34, 31, {attack: 1});
    spawning.spawning = true;
    const ignoredSpawning = load({hostiles: [spawning]});
    ignoredSpawning.ctx.MeleeDefense.exec(ignoredSpawning.room);
    assert.equal(ignoredSpawning.spawnCalls.length, 0, "spawning hostiles cannot trigger dispatch");

    const noCombatParts = load({hostiles: [hostile("unarmed", 34, 31)]});
    noCombatParts.ctx.MeleeDefense.exec(noCombatParts.room);
    assert.equal(noCombatParts.spawnCalls.length, 0, "hostiles without active combat parts do not trigger dispatch");
}

// Same sector names in separate rooms have isolated rosters and damage
// accounting. A sentry in one room cannot claim melee damage in another.
{
    const {ctx, addRoom, spawnCalls} = harness({shard: "shard3"});
    const roomA = addRoom({roomName: "W31N51", hostiles: [hostile("a-raider", 36, 31, {attack: 1})]});
    const roomB = addRoom({roomName: "W32N51",
        hostiles: [hostile("b-raider", 36, 31, {attack: 1}, "W32N51")]});
    ctx.MeleeDefense.exec(roomA);
    ctx.MeleeDefense.exec(roomB);
    assert.equal(spawnCalls.length, 4);
    assert.notEqual(roomA.memory.meleeDefense.roster.north.name,
        roomB.memory.meleeDefense.roster.north.name);
    assert.equal(roomA.memory.meleeDefense.pressure, undefined);
    assert.equal(roomB.memory.meleeDefense.pressure, undefined);

    const sentryA = makeSentry(ctx, roomA, "north", 36, 31);
    makeSentry(ctx, roomB, "north", 36, 31);
    // Simulate the next Screeps tick, when the per-room sentry snapshot is rebuilt.
    delete roomA._meleeDefenseSentries;
    delete roomB._meleeDefenseSentries;
    roomA.controller.safeMode = 0;
    roomB.controller.safeMode = 0;
    assert.equal(ctx.MeleeDefense.damageOn(roomA, {pos: pos(36, 32, roomA.name)}), ATTACK_DAMAGE,
        "only the room-local assigned sentry contributes");
    assert.equal(ctx.MeleeDefense.damageOn(roomA, {pos: pos(36, 32, roomB.name)}), 0,
        "a target in another room receives no cross-room melee credit");
    assert.equal(ctx.MeleeDefense.damageOn(roomB, {pos: pos(36, 32, roomB.name)}), ATTACK_DAMAGE);
    assert.ok(sentryA);
}

// Only a ready, boosted sentry standing on its own private cover contributes
// breakability; movement intents and foreign-room targets do not count early.
{
    const {ctx, room} = load();
    const north = makeSentry(ctx, room, "north", 36, 31);
    const west = makeSentry(ctx, room, "west", 31, 31);
    assert.equal(ctx.MeleeDefense.damageOn(room, {pos: pos(36, 32)}), ATTACK_DAMAGE);
    assert.equal(ctx.MeleeDefense.damageOn(room, {pos: pos(31, 32)}), ATTACK_DAMAGE);
    assert.equal(ctx.MeleeDefense.damageOn(room, {pos: pos(44, 40)}), 0,
        "a target outside both one-tile melee envelopes gets no credit");
    assert.equal(ctx.MeleeDefense.damageOn(room, {pos: pos(36, 32, "W32N51")}), 0);

    north.body = fullBoostedBody().map((part, i) => i === 5 ? {...part, boost: undefined} : part);
    assert.equal(ctx.MeleeDefense.damageOn(room, {pos: pos(36, 32)}), 0,
        "unboosted sentries do not count as effective T3 breakability");
    north.body = fullBoostedBody();
    west.spawning = true;
    assert.equal(ctx.MeleeDefense.damageOn(room, {pos: pos(31, 32)}), 0,
        "a spawning sentry is not on duty");
    west.spawning = false;
    room.controller.safeMode = 1;
    assert.equal(ctx.MeleeDefense.damageOn(room, {pos: pos(36, 32)}), 0,
        "safe mode suppresses sentry damage credit");
}

// Eight-neighbor BFS follows only assigned private cover around an L-shaped
// corner. Occupied cover tiles stop the route; there is no off-post chase.
{
    const config = makeConfig({sectors: {
        north: {post: [36, 31], tiles: [[37, 31], [38, 31], [38, 32], [38, 33]]},
        west: {post: [31, 31], tiles: [[32, 31], [33, 31]]},
    }});
    const {ctx, room} = load({config});
    const sentry = makeSentry(ctx, room, "north", 38, 33);
    ctx.MeleeDefense.hold(sentry, sentry.lastTask());
    assert.deepEqual(sentry.directionCalls, [DIRECTIONS.top],
        "the safe first step follows the covered L instead of cutting a corner through an uncovered tile");
    assert.equal(sentry.moveCalls.length, 0, "patrol uses a single direct movement intent");

    const blocked = load({config});
    blocked.room._allCreeps.push({name: "occupant", pos: pos(38, 32), memory: {role: "worker"}});
    const blockedSentry = makeSentry(blocked.ctx, blocked.room, "north", 38, 33);
    blocked.ctx.MeleeDefense.hold(blockedSentry, blockedSentry.lastTask());
    assert.equal(blockedSentry.directionCalls.length, 0, "an occupied rampart blocks BFS traversal");
    assert.equal(blockedSentry.moveCalls.length, 0, "occupied cover does not trigger native pathing");

    const chase = load();
    const patrol = makeSentry(chase.ctx, chase.room, "north", 37, 31);
    chase.room._hostiles = [hostile("outside-sector", 42, 31, {attack: 1})];
    chase.ctx.MeleeDefense.hold(patrol, patrol.lastTask());
    assert.equal(patrol.directionCalls.length, 0, "a hostile beyond assigned cover cannot pull the sentry off post");
    assert.equal(patrol.moveCalls.length, 0, "no post-chase pathfinding is issued");
}

// Between the lab and the post, heal a full-HP sentry that can be shot this tick.
// A healthy private rampart is cover even if it isn't part of this sector.
{
    const ra = hostile("t3-ranged", 36, 30, {ranged_attack:32});
    const {ctx, room} = load({hostiles:[ra]});
    const sentry = makeSentry(ctx, room, "north", 36, 33);
    assert.equal(ctx.MeleeDefense.exposedSentry(room), sentry, "full HP does not suppress the entry heal request");
    sentry.pos = pos(36, 34);
    assert.equal(ctx.MeleeDefense.exposedSentry(room), undefined, "an enemy four tiles away cannot hit the guard yet");
    sentry.pos = pos(36, 31);
    assert.equal(ctx.MeleeDefense.exposedSentry(room), undefined, "the guard is protected at its post");

    const setup = load({hostiles:[ra], ramparts:defaultRamps(makeConfig(), HOME).concat(makeRampart(36, 33))});
    makeSentry(setup.ctx, setup.room, "north", 36, 33);
    assert.equal(setup.ctx.MeleeDefense.exposedSentry(setup.room), undefined, "an inner rampart also protects the approach");
}

{
    const ra = hostile("ranged", 36, 30, {ranged_attack:1});
    const {ctx, room} = load({hostiles:[ra]});
    const sentry = makeSentry(ctx, room, "north", 36, 33);
    ctx.MeleeDefense.hold(sentry, sentry.lastTask());
    const [{target, options}] = sentry.moveCalls;
    assert.deepEqual([target.x, target.y, options.range], [36, 31, 0]);
    const cells = new Map([[32*50+36, 255]]);
    const matrix = {get: (x,y)=>cells.get(y*50+x)||0, set: (x,y,cost)=>cells.set(y*50+x,cost)};
    options.costCallback(room.name, matrix);
    assert.equal(matrix.get(36,32), 255, "the danger overlay cannot make a blocked tile walkable");
    assert.equal(matrix.get(36,31), 0, "protected ramparts remain the preferred route");
    assert.equal(matrix.get(36,34), 0, "movement outside enemy range is unchanged");
    assert.ok(matrix.get(35,33) > 2 && matrix.get(35,33) < 255, "ranged exposure is costly but not an absolute blocker");
    assert.equal(matrix.get(29,32), 255, "the safe-zone fence remains in force");
}

// A narrow gate gives melee contact with only the first unit. The tower can
// prefer a rear ranged attacker, but that does not move the sentry off cover.
{
    const config = makeConfig({
        safeZone: {minX: 30, maxX: 45, minY: 31, maxY: 40},
        sectors: {gate: {post: [36, 31]}},
    });
    const {ctx, room} = load({config});
    const sentry = makeSentry(ctx, room, "gate", 36, 31);
    const queue = [30, 29, 28, 27].map(y => hostile(`outside-${y}`, 36, y, {ranged_attack: 32}));
    room._hostiles = queue;
    room._meleeDefenseFocus = queue[1];
    ctx.MeleeDefense.hold(sentry, sentry.lastTask());
    assert.deepEqual(sentry.attackCalls, [queue[0]], "the sentry hits only the adjacent front enemy even if towers focus the rear");
    assert.equal(ctx.MeleeDefense.damageOn(room, queue[0]), ATTACK_DAMAGE);
    assert.equal(ctx.MeleeDefense.damageOn(room, queue[1]), 0, "do not count melee damage on a rear ranged attacker");

    room._hostiles = queue.slice(1);
    ctx.MeleeDefense.hold(sentry, sentry.lastTask());
    assert.deepEqual(sentry.attackCalls, [queue[0]], "no second strike until the next opponent is adjacent");
    assert.deepEqual(sentry.directionCalls, []);
    assert.deepEqual(sentry.moveCalls, [], "wait for the next enemy without stepping outside the gate");
}

// Lab's last boost intent has not reached creep.body on the tick when the
// task stack first starts the sentry. Do not recycle a valid defender early.
{
    const {ctx, room} = load();
    const body = fullBoostedBody();
    delete body.at(-1).boost;
    const sentry = makeSentry(ctx, room, "north", 36, 31, {body});
    sentry.memory.boostDoneTime = ctx.Game.time;
    const target = hostile("adjacent-after-boost", 36, 30, {attack:1});
    room._hostiles = [target];
    ctx.MeleeDefense.hold(sentry, sentry.lastTask());
    assert.equal(sentry.popped, undefined, "the sentry still waits for the final boost to settle");
    assert.deepEqual(sentry.attackCalls, []);
    assert.equal(ctx.MeleeDefense.damageOn(room, target), 0);
    ctx.Game.time++;
    body.at(-1).boost = BOOSTS.move;
    ctx.MeleeDefense.hold(sentry, sentry.lastTask());
    assert.deepEqual(sentry.attackCalls, [target]);

    const failed = makeSentry(ctx, room, "west", 31, 31, {body: fullBoostedBody().slice(1)});
    failed.memory.boostDoneTime = ctx.Game.time - 1;
    ctx.MeleeDefense.hold(failed, failed.lastTask());
    assert.equal(failed.addedTask?.taskName, "recycleCreep", "missing boosts on the following tick still fail closed");
}

// Invalid or overlapping layouts fail closed as a whole, including an overlap
// introduced only by one sector's optional fallback coordinate.
{
    const overlaps = makeConfig();
    overlaps.sectors.west.tiles.push([37, 31]);
    const invalid = load({config: overlaps});
    assert.equal(invalid.ctx.MeleeDefense.enabled(invalid.room), false);
    invalid.ctx.MeleeDefense.exec(invalid.room);
    assert.equal(invalid.spawnCalls.length, 0, "an overlapping sector layout cannot spawn partial defense");
    assert.equal(invalid.ctx.MeleeDefense.damageOn(invalid.room, {pos: pos(36, 32)}), 0);

    const fallbackOverlap = makeConfig();
    fallbackOverlap.sectors.north.fallback = [32, 31]; // already assigned to west
    const fallbackInvalid = load({config: fallbackOverlap});
    assert.equal(fallbackInvalid.ctx.MeleeDefense.enabled(fallbackInvalid.room), false,
        "fallback coordinates participate in the same disjointness check");
    fallbackInvalid.ctx.MeleeDefense.exec(fallbackInvalid.room);
    assert.equal(fallbackInvalid.spawnCalls.length, 0);

    const malformed = makeConfig();
    malformed.sectors.west.tiles.push([49, 49]); // outside the configured safe zone
    const malformedPlan = load({config: malformed});
    assert.equal(malformedPlan.ctx.MeleeDefense.enabled(malformedPlan.room), false,
        "any invalid tile disables the entire configuration");
}

// A breached post uses only its explicit fallback, and a sector with no usable
// private cover does not receive a spawn request.
{
    const config = makeConfig();
    config.sectors.north.fallback = [36, 32];
    const ramps = defaultRamps(config, HOME);
    ramps.find(r => r.pos.x === 36 && r.pos.y === 31).hits = 99999;
    const fallback = makeRampart(36, 32);
    ramps.push(fallback);
    const {ctx, room} = load({config, ramparts: ramps});
    const sentry = makeSentry(ctx, room, "north", 36, 31);
    ctx.MeleeDefense.hold(sentry, sentry.lastTask());
    assert.equal(sentry.moveCalls.length, 1);
    assert.equal(sentry.moveCalls[0].target.x, 36);
    assert.equal(sentry.moveCalls[0].target.y, 32,
        "a broken post regroups behind its own configured fallback");

    const noCover = load({hostiles: [hostile("cover-raider", 36, 31, {attack: 1})],
        ramparts: defaultRamps(makeConfig(), HOME).map(r => ({...r, isPublic: true}))});
    noCover.ctx.MeleeDefense.exec(noCover.room);
    assert.equal(noCover.spawnCalls.length, 0, "a sector without viable private cover cannot spawn a sentry");
}

console.log("melee-defense.test.cjs passed");

// A posted guard from a quiet front may lend its damage on adjacent cover,
// never at range or on a tile occupied by the primary. Recall takes priority.
{
    const {ctx,room}=load({hostiles:[hostile("ra",36,29,{ranged_attack:20})]});
    const primary=makeSentry(ctx,room,"north",36,31);
    const helper=makeSentry(ctx,room,"west",31,31);
    // West extends to x=35 in the fixture, shorten it to isolate that gate.
    room.memory.meleeDefense.sectors.west.tiles=[];
    ctx.MeleeDefense.exec(room);
    ctx.MeleeDefense.hold(helper,helper.lastTask());
    assert.equal(helper.lastTask().sector,"west");
    assert.equal(helper._gateSupport.sector.id,"north");
    assert.deepEqual([helper.moveCalls[0].target.x,helper.moveCalls[0].target.y],[37,31]);
    assert.equal(ctx.MeleeDefense.damageOn(room,{pos:pos(36,30)}),ATTACK_DAMAGE);
    helper.pos=pos(37,31);
    assert.equal(ctx.MeleeDefense.damageOn(room,{pos:pos(36,30)}),ATTACK_DAMAGE*2);
    room._hostiles.push(hostile("other",31,30,{attack:5}));
    ctx.MeleeDefense.exec(room);
    assert.equal(helper._gateSupport,undefined);
    assert.equal(primary._gateSupport,undefined);
    assert.equal(ctx.MeleeDefense.damageOn(room,{pos:pos(36,30)}),ATTACK_DAMAGE);
}
{
    const {ctx,room,spawnCalls}=load({roomName:"E11S22",hostiles:[hostile("archer",36,29,{ranged_attack:5},"E11S22")]});
    delete room.memory.meleeDefense;
    room.storage={pos:pos(38,37,room.name)};
    room.energyCapacityAvailable=5600;
    room._ramparts=room._ramparts.slice(0,1);
    const siege={targets:[{wall:room._ramparts[0],damage:600}],anchor:room.storage.pos,zone:{minX:1,minY:1,maxX:48,maxY:48}};
    ctx.StationSiege={get:()=>siege};
    ctx.MeleeDefense.discover(room);
    ctx.MeleeDefense.exec(room);
    assert.equal(spawnCalls.length,1);
    assert.deepEqual(clone(Object.values(room.memory.gateDefense.sectors)[0].post),[36,31]);
    ctx.StationSiege.get=()=>undefined;
    ctx.Game.time+=51;
    ctx.MeleeDefense.discover(room);
    assert.equal(room.memory.gateDefense,undefined);
    room.memory.meleeDefense={enabled:false};
    ctx.StationSiege.get=()=>siege;
    ctx.MeleeDefense.discover(room);
    assert.equal(room.memory.gateDefense,undefined);
}
