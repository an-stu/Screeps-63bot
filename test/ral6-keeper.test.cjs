/**
 * Focused VM regressions for the raL6 cross-shard keeper spawn plan.
 * The fixture exercises flag pairing, plan publication, expiry/safe-mode
 * gates, and the exact two-slot body/boost request without running Screeps.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "modules", "strategy_raL6.js"), "utf8");

const FLAG_1 = "raL6_W31N55_crossShard&s3W30N50-s2W30N50_keeper_1";
const FLAG_2 = "raL6_W31N55_crossShard&s3W30N50-s2W30N50_keeper_2";
const PART = {tough: "tough", rangedAttack: "ranged_attack", move: "move", heal: "heal"};
const EXPECTED_BOOSTS = {XGHO2: 120, XKHO2: 810, XZHO2: 300, XLHO2: 270};

function pos(x, y, roomName) {
    return {
        x, y, roomName,
        walkable() { return true; },
        isEqualTo(other) {
            return !!other && this.x === other.x && this.y === other.y
                && this.roomName === other.roomName;
        },
        getRangeTo(other) {
            const target = other.pos || other;
            return Math.max(Math.abs(this.x - target.x), Math.abs(this.y - target.y));
        },
        lookFor() { return []; },
    };
}

function flag(name, x, y, roomName = "W30N52") {
    return {name, pos: pos(x, y, roomName), memory: {}};
}

function room(name, options = {}) {
    const safeMode = options.safeMode || 0;
    return {
        name,
        my: true,
        level: 8,
        memory: {},
        controller: {my: true, level: 8, safeMode},
        energyAvailable: 30000,
        energyCapacityAvailable: 30000,
        currentEnergyAvailable: 30000,
        spawn: [{id: `${name}-spawn`, spawning: false}],
        spawnedMap: {},
        find() { return []; },
    };
}

function load({shard = "shard2", now = 1_800_000_000_000, safeMode = 0, flags = {}, wallTiles = []} = {}) {
    let spawnId = 0;
    const published = [];
    const spawnCalls = [];
    const boostCalls = [];
    const terrainCalls = [];
    const moveCalls = [];
    const attackCalls = [];
    const healCalls = [];
    const walls = new Set(wallTiles.map(([x, y]) => `${x},${y}`));
    const sourceRoom = room("W31N51", {safeMode});
    const targetRoom = room("W30N52");
    const stageRoom = room("W30N51");
    const keeperRoom = room("W31N55");
    const ctx = {
        console: {log() {}, warning() {}},
        Game: {
            time: 50000,
            shard: {name: shard},
            flags,
            rooms: {W31N51: sourceRoom, W30N52: targetRoom, W30N51: stageRoom, W31N55: keeperRoom},
            creeps: {},
            spawns: {},
            map: {
                getRoomTerrain(roomName) {
                    terrainCalls.push(roomName);
                    return {get(x, y) { return roomName === "W30N52" && walls.has(`${x},${y}`) ? 1 : 0; }};
                },
                getRoomLinearDistance() { return 1; },
                describeExits(roomName) {
                    if (roomName === "W30N51") return {1: "W30N52"};
                    if (roomName === "W30N52") return {5: "W30N51"};
                    return {};
                },
            },
        },
        Memory: {raL6Control:"W31N51",raL6KeeperSource: {}, rooms: {}},
        Date: {now() { return now; }},
        Creep: function () {},
        RoomPosition: function (x, y, roomName) { return pos(x, y, roomName); },
        ManagerCrossShard: {
            shardData: {shard2: {}},
            publishRaL6Plan(plan) {
                const copy = JSON.parse(JSON.stringify(plan));
                published.push(copy);
                this.shardData.shard2._raL6Keeper = copy;
                return copy;
            },
        },
        StationLab: {
            boostAble(_room, boosts) {
                boostCalls.push(JSON.parse(JSON.stringify(boosts)));
                return true;
            },
            generatorBoostResTask(boosts) {
                const data = JSON.parse(JSON.stringify(boosts));
                return [{taskName: "boostCreepBodyPart", data}];
            },
        },
        StationHive: {
            trySpawn(home, target, body, role, tasks) {
                const name = `raL6_keeper_${++spawnId}`;
                spawnCalls.push({home: home?.name, target, body: [...body], role, tasks, name});
                ctx.Game.creeps[name] = {name, spawning: true, room: {name: home?.name}};
                return name;
            },
        },
        UtilsTask: {
            taskData(taskName, regFun, data = {}) { return {taskName, regFun, ...data}; },
        },
        TOUGH: PART.tough,
        RANGED_ATTACK: PART.rangedAttack,
        MOVE: PART.move,
        HEAL: PART.heal,
        FIND_HOSTILE_CREEPS: 1,
        TOP: 1,
        RIGHT: 3,
        BOTTOM: 5,
        LEFT: 7,
        ERR_NO_PATH: -2,
        TERRAIN_MASK_WALL: 1,
        OK: 0,
        global: null,
    };
    ctx.global = ctx;
    vm.runInNewContext(source, ctx, {filename: "strategy_raL6.js"});
    return {ctx, keeper: ctx.RaL6Keeper, published, spawnCalls, boostCalls, terrainCalls,
        moveCalls, attackCalls, healCalls};
}

function initialPlan(now = 1_800_000_000_000, overrides = {}) {
    return {
        observedAt: now,
        open: true,
        slots: {
            1: {name: FLAG_1, x: 3, y: 12, ttl: 0},
            2: {name: FLAG_2, x: 3, y: 11, ttl: 0},
        },
        ...overrides,
    };
}

function hasValidPair(plan) {
    return plan?.slots?.[1]?.name === FLAG_1 && plan?.slots?.[2]?.name === FLAG_2;
}

function slotFromTasks(call) {
    const task = (call?.tasks || []).find(item => Number.isInteger(item?.slot)
        || Number.isInteger(item?.data?.slot));
    return task?.slot ?? task?.data?.slot;
}

function boostedKeeper(fixture, slot, roomName, x, y) {
    const body = [
        ...Array(4).fill({type: PART.tough, boost: "XGHO2"}),
        ...Array(27).fill({type: PART.rangedAttack, boost: "XKHO2"}),
        ...Array(10).fill({type: PART.move, boost: "XZHO2"}),
        ...Array(9).fill({type: PART.heal, boost: "XLHO2"}),
    ];
    const name = `raL6_test_keeper_${slot}`;
    const roomObject = fixture.ctx.Game.rooms[roomName] || {name: roomName, find() { return []; }};
    const creep = {
        name,
        body,
        spawning: false,
        hits: 5000,
        hitsMax: 5000,
        ticksToLive: 1000,
        room: roomObject,
        pos: pos(x, y, roomName),
        memory: {tasks: [{taskName: "raL6Keeper", slot, flagName: slot === 1 ? FLAG_1 : FLAG_2}]},
        moveTo(target, options) {
            fixture.moveCalls.push({kind: "moveTo", name, target: {x: target.x, y: target.y, roomName: target.roomName}, options});
            return 0;
        },
        move(direction) {
            fixture.moveCalls.push({kind: "move", name, direction});
            return 0;
        },
        heal(target) { fixture.healCalls.push({name, target: target.name}); },
        rangedAttack(target) { fixture.attackCalls.push({name, target: target.name}); },
    };
    creep.pos.findClosestByPath = () => ({x: 10, y: 49});
    fixture.ctx.Game.creeps[name] = creep;
    return creep;
}

// Only the exact source and portal pair is recognized; wrong endpoints fail closed.
{
    const {keeper} = load();
    assert.equal(keeper.parseFlag(flag(FLAG_1, 3, 12)), 1);
    assert.equal(keeper.parseFlag(flag(FLAG_2, 3, 11)), 2);
    assert.equal(keeper.parseFlag(flag(FLAG_1, 3, 13)), undefined);
    assert.equal(keeper.parseFlag(flag("raL6_W31N54_crossShard&s3W30N50-s2W30N50_keeper_1", 3, 12)), undefined);
    assert.equal(keeper.parseFlag(flag("raL6_W31N55_crossShard&s3W30N51-s2W30N51_keeper_1", 3, 12)), undefined);
    assert.equal(keeper.parseFlag(flag("raL6_W31N55_crossShard&s3W30N50-s2W30N50_keeper_3", 3, 12)), undefined);
}

// shard2's plain W30N52 terrain permits the exact adjacent posts to publish open.
{
    const flags = {
        [FLAG_1]: flag(FLAG_1, 3, 12),
        [FLAG_2]: flag(FLAG_2, 3, 11),
    };
    const {keeper, published, terrainCalls} = load({flags});
    keeper.publishPlan();
    assert.equal(published.length, 1);
    const plan = published[0];
    assert.equal(plan.observedAt, 1_800_000_000_000);
    assert.equal(plan.open, true);
    assert.equal(hasValidPair(plan), true);
    assert.deepEqual([plan.slots[1].x, plan.slots[1].y], [3, 12]);
    assert.deepEqual([plan.slots[2].x, plan.slots[2].y], [3, 11]);
    assert.equal(typeof plan.slots[1].ttl, "number");
    assert.equal(typeof plan.slots[2].ttl, "number");
    assert.ok(terrainCalls.includes("W30N52"));
}

// A single valid post is enough to publish and spawn only its own slot. The
// destination shard's terrain remains authoritative even if shard3 differs.
{
    for (const [slot, x, y] of [[1, 3, 12], [2, 3, 11]]) {
        const flags = {[slot === 1 ? FLAG_1 : FLAG_2]: flag(slot === 1 ? FLAG_1 : FLAG_2, x, y)};
        const origin = load({shard: "shard2", flags});
        const plan = origin.keeper.publishPlan();
        assert.equal(plan.open, true);
        assert.deepEqual(Object.keys(plan.slots), [String(slot)]);

        const destination = load({shard: "shard3", wallTiles: [[3, 12], [3, 11]]});
        destination.keeper.ensure(plan);
        assert.deepEqual(destination.spawnCalls.map(slotFromTasks), [slot]);
        assert.equal(destination.terrainCalls.includes("W30N52"), false);
    }
}

// A bad/walled flag rejects only its slot; the other exact slot remains usable.
for (const [invalidSlot, wallTile] of [[1, [3, 12]], [2, [3, 11]]]) {
    const flags = {
        [FLAG_1]: flag(FLAG_1, 3, 12),
        [FLAG_2]: flag(FLAG_2, 3, 11),
    };
    const {keeper, published} = load({flags, wallTiles: [wallTile]});
    const plan = keeper.publishPlan();
    const goodSlot = invalidSlot === 1 ? 2 : 1;
    assert.equal(plan.open, true);
    assert.deepEqual(Object.keys(plan.slots), [String(goodSlot)]);
    assert.equal(published.some(entry => entry.open), true);
}

// Either exact flag can independently open a plan. A malformed companion is
// omitted without suppressing the valid slot; two malformed flags close it.
for (const [slot, goodX, goodY] of [[1, 3, 12], [2, 3, 11]]) {
    const goodName = slot === 1 ? FLAG_1 : FLAG_2;
    const badName = slot === 1 ? FLAG_2 : FLAG_1;
    const badX = slot === 1 ? 4 : 3;
    const badY = slot === 1 ? 11 : 13;
    for (const flags of [
        {[goodName]: flag(goodName, goodX, goodY)},
        {[goodName]: flag(goodName, goodX, goodY), [badName]: flag(badName, badX, badY)},
    ]) {
        const {keeper, published} = load({flags});
        const plan = keeper.publishPlan();
        assert.equal(plan.open, true);
        assert.deepEqual(Object.keys(plan.slots), [String(slot)]);
        assert.equal(published.some(entry => entry.open), true);
    }
}
for (const flags of [
    {[FLAG_1]: flag(FLAG_1, 3, 13), [FLAG_2]: flag(FLAG_2, 4, 11)},
    {
        ["raL6_W31N54_crossShard&s3W30N50-s2W30N50_keeper_1"]: flag("raL6_W31N54_crossShard&s3W30N50-s2W30N50_keeper_1", 3, 12),
        ["raL6_W31N54_crossShard&s3W30N50-s2W30N50_keeper_2"]: flag("raL6_W31N54_crossShard&s3W30N50-s2W30N50_keeper_2", 3, 11),
    },
    {
        ["raL6_W31N55_crossShard&s3W30N51-s2W30N51_keeper_1"]: flag("raL6_W31N55_crossShard&s3W30N51-s2W30N51_keeper_1", 3, 12),
        ["raL6_W31N55_crossShard&s3W30N51-s2W30N51_keeper_2"]: flag("raL6_W31N55_crossShard&s3W30N51-s2W30N51_keeper_2", 3, 11),
    },
]) {
    const {keeper, published} = load({flags});
    const plan = keeper.publishPlan();
    assert.equal(Object.keys(plan.slots).length, 0);
    assert.equal(published.some(plan => plan.open), false);
}

// A forged fresh/open plan cannot authorize a slot with the wrong exact post,
// while the companion's independently exact slot remains spawnable.
for (const [slots, expectedSlots] of [
    [{1: {name: FLAG_1, x: 3, y: 13, ttl: 0}}, []],
    [{2: {name: FLAG_2, x: 4, y: 11, ttl: 0}}, []],
    [{1: {name: FLAG_1, x: 3, y: 13, ttl: 0}, 2: {name: FLAG_2, x: 3, y: 11, ttl: 0}}, [2]],
    [{1: {name: FLAG_1, x: 3, y: 12, ttl: 0}, 2: {name: FLAG_2, x: 4, y: 11, ttl: 0}}, [1]],
]) {
    const {keeper, spawnCalls} = load({shard: "shard3"});
    keeper.ensure(initialPlan(1_800_000_000_000, {slots}));
    assert.deepEqual(spawnCalls.map(slotFromTasks), expectedSlots);
}

// Owned-controller safe mode closes the published plan; shard3 must not spawn it.
{
    const flags = {
        [FLAG_1]: flag(FLAG_1, 3, 12),
        [FLAG_2]: flag(FLAG_2, 3, 11),
    };
    const source = load({flags, safeMode: 100});
    source.keeper.publishPlan();
    assert.equal(source.published[0].open, false);

    const target = load({shard: "shard3"});
    target.keeper.ensure(source.published[0]);
    assert.equal(target.spawnCalls.length, 0);
}

// Stale or explicitly closed plans are inert on shard3.
for (const plan of [
    initialPlan(1_800_000_000_000 - 90_001),
    initialPlan(1_800_000_000_000, {open: false}),
]) {
    const {keeper, spawnCalls} = load({shard: "shard3"});
    keeper.ensure(plan);
    assert.equal(spawnCalls.length, 0);
}

// Fresh single-slot authorization spawns only the exact named slot, whichever
// side of the pair remains armed.
for (const slot of [1, 2]) {
    const exact = slot === 1
        ? {1: {name: FLAG_1, x: 3, y: 12, ttl: 0}}
        : {2: {name: FLAG_2, x: 3, y: 11, ttl: 0}};
    const {keeper, spawnCalls} = load({shard: "shard3"});
    keeper.ensure(initialPlan(1_800_000_000_000, {slots: exact}));
    assert.deepEqual(spawnCalls.map(slotFromTasks), [slot]);
}

// Portal entry remains restricted to the exact, fresh authorized slot and
// the actual shard2 portal destination.
for (const slot of [1, 2]) {
    const exact = slot === 1
        ? {1: {name: FLAG_1, x: 3, y: 12, ttl: 0}}
        : {2: {name: FLAG_2, x: 3, y: 11, ttl: 0}};
    const fixture = load({shard: "shard3"});
    fixture.ctx.ManagerCrossShard.shardData.shard2._raL6Keeper = initialPlan(1_800_000_000_000, {slots: exact});
    const creep = boostedKeeper(fixture, slot, "W31N55", 38, 0);
    const task = {raL6KeeperPortal: slot};
    assert.equal(fixture.keeper.canEnterPortal(creep, task, {destination: {shard: "shard2", room: "W30N50"}}), true);
    assert.equal(fixture.keeper.canEnterPortal(creep, task, {destination: {shard: "shard3", room: "W30N50"}}), false);
    assert.equal(fixture.keeper.canEnterPortal(creep, task, {destination: {shard: "shard2", room: "W30N51"}}), false);
    assert.notEqual(fixture.keeper.canEnterPortal(creep, {raL6KeeperPortal: slot === 1 ? 2 : 1}, {
        destination: {shard: "shard2", room: "W30N50"},
    }), true);

    fixture.ctx.ManagerCrossShard.shardData.shard2._raL6Keeper = initialPlan(1_800_000_000_000 - 90_001, {slots: exact});
    assert.equal(fixture.keeper.canEnterPortal(creep, task, {destination: {shard: "shard2", room: "W30N50"}}), false);
}

// Either remaining exact flag lets its fully boosted keeper leave W30N51
// without waiting for a partner, then move from deep inside W30N52 to its own
// exact post and engage a locally eligible hostile on its own.
for (const [slot, stageX, postX, postY] of [[1, 11, 3, 12], [2, 12, 3, 11]]) {
    const name = slot === 1 ? FLAG_1 : FLAG_2;
    const flags = {[name]: flag(name, postX, postY)};
    const fixture = load({flags});
    const creep = boostedKeeper(fixture, slot, "W30N51", stageX, 3);

    fixture.keeper.defend(creep, creep.memory.tasks[0]);
    assert.deepEqual(fixture.moveCalls[0].target, {x: stageX, y: 0, roomName: "W30N51"});
    assert.equal(fixture.attackCalls.length, 0);
    creep.pos.x = stageX;
    creep.pos.y = 0;
    fixture.keeper.defend(creep, creep.memory.tasks[0]);
    assert.deepEqual(fixture.moveCalls[1], {kind: "move", name: creep.name, direction: 1});

    creep.room = fixture.ctx.Game.rooms.W30N52;
    creep.pos.roomName = "W30N52";
    creep.pos.x = 25;
    creep.pos.y = 25;
    delete fixture.ctx.Game._raL6View;
    fixture.keeper.defend(creep, creep.memory.tasks[0]);
    assert.deepEqual(fixture.moveCalls[2].target, {x: postX, y: postY, roomName: "W30N52"});

    const hostile = {
        name: "eligible_hostile",
        owner: {username: "zGeneral"},
        spawning: false,
        body: [{type: PART.rangedAttack, hits: 100}],
        pos: pos(postX, postY, "W30N52"),
    };
    fixture.ctx.Game.rooms.W30N52.find = () => [hostile];
    creep.pos.x = postX;
    creep.pos.y = postY;
    delete fixture.ctx.Game._raL6View;
    fixture.keeper.defend(creep, creep.memory.tasks[0]);
    assert.equal(fixture.healCalls.length, 4);
    assert.deepEqual(fixture.attackCalls, [{name: creep.name, target: hostile.name}]);
}

// Safe mode and an invalid sole flag still prevent movement/attack; portal
// validation above remains exact even though a single valid slot is sufficient.
{
    const safeFlag = flag(FLAG_1, 3, 12);
    const safe = load({flags: {[FLAG_1]: safeFlag}, safeMode: 100});
    const safeKeeper = boostedKeeper(safe, 1, "W30N51", 11, 3);
    safe.keeper.defend(safeKeeper, safeKeeper.memory.tasks[0]);
    assert.equal(safe.moveCalls.length, 0);
    assert.equal(safe.attackCalls.length, 0);

    const invalid = load({flags: {[FLAG_2]: flag(FLAG_2, 4, 11)}});
    const invalidKeeper = boostedKeeper(invalid, 2, "W30N51", 12, 3);
    invalid.keeper.defend(invalidKeeper, invalidKeeper.memory.tasks[0]);
    assert.equal(invalid.moveCalls.length, 0);
    assert.equal(invalid.attackCalls.length, 0);
}

// A fresh pair makes exactly one raL6 request per slot, with TOUGH-front 4/27/10/9
// composition and the matching StationLab minerals; a repeated ensure is idempotent.
{
    const {keeper, spawnCalls, boostCalls} = load({shard: "shard3"});
    keeper.ensure(initialPlan());
    keeper.ensure(initialPlan());

    assert.equal(spawnCalls.length, 2);
    assert.deepEqual(spawnCalls.map(call => call.home), ["W31N55", "W31N55"]);
    assert.deepEqual(spawnCalls.map(call => call.target), ["W30N52", "W30N52"]);
    assert.deepEqual(spawnCalls.map(call => call.role), ["raL6", "raL6"]);
    assert.deepEqual(spawnCalls.map(slotFromTasks), [1, 2]);
    for (const call of spawnCalls) {
        assert.equal(call.body.length, 50);
        assert.deepEqual(call.body.slice(0, 4), Array(4).fill(PART.tough));
        assert.deepEqual(call.body.reduce((counts, part) => {
            counts[part] = (counts[part] || 0) + 1;
            return counts;
        }, {}), {tough: 4, ranged_attack: 27, move: 10, heal: 9});
        const boostTask = call.tasks.find(task => task?.taskName === "boostCreepBodyPart");
        assert.ok(boostTask);
        assert.deepEqual(JSON.parse(JSON.stringify(boostTask.data)), EXPECTED_BOOSTS);
    }
    assert.deepEqual(boostCalls, [EXPECTED_BOOSTS, EXPECTED_BOOSTS]);
}

// The production tick entry point publishes on shard2 and consumes the same
// plan through the shard-data accessor on shard3.
{
    const flags = {
        [FLAG_1]: flag(FLAG_1, 3, 12),
        [FLAG_2]: flag(FLAG_2, 3, 11),
    };
    const origin = load({shard: "shard2", flags});
    origin.keeper.exec();
    assert.equal(origin.published.length, 1);

    const destination = load({shard: "shard3"});
    destination.ctx.ManagerCrossShard.shardData.shard2._raL6Keeper = initialPlan();
    destination.keeper.exec();
    assert.equal(destination.spawnCalls.length, 2);
}
