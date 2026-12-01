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
    const walls = new Set(wallTiles.map(([x, y]) => `${x},${y}`));
    const sourceRoom = room("W31N51", {safeMode});
    const targetRoom = room("W30N52");
    const keeperRoom = room("W31N55");
    const ctx = {
        console: {log() {}, warning() {}},
        Game: {
            time: 50000,
            shard: {name: shard},
            flags,
            rooms: {W31N51: sourceRoom, W30N52: targetRoom, W31N55: keeperRoom},
            creeps: {},
            spawns: {},
            map: {
                getRoomTerrain(roomName) {
                    terrainCalls.push(roomName);
                    return {get(x, y) { return roomName === "W30N52" && walls.has(`${x},${y}`) ? 1 : 0; }};
                },
                getRoomLinearDistance() { return 1; },
            },
        },
        Memory: {raL6KeeperSource: {}, rooms: {}},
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
        TERRAIN_MASK_WALL: 1,
        OK: 0,
        global: null,
    };
    ctx.global = ctx;
    vm.runInNewContext(source, ctx, {filename: "strategy_raL6.js"});
    return {ctx, keeper: ctx.RaL6Keeper, published, spawnCalls, boostCalls, terrainCalls};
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

// A plan validated against shard2's terrain remains authoritative on shard3,
// even when shard3's same-named room has walls at both posts.
{
    const flags = {
        [FLAG_1]: flag(FLAG_1, 3, 12),
        [FLAG_2]: flag(FLAG_2, 3, 11),
    };
    const origin = load({shard: "shard2", flags});
    const plan = origin.keeper.publishPlan();
    assert.equal(plan.open, true);
    assert.equal(hasValidPair(plan), true);

    const destination = load({shard: "shard3", wallTiles: [[3, 12], [3, 11]]});
    destination.keeper.ensure(plan);
    assert.equal(destination.spawnCalls.length, 2);
    assert.deepEqual(destination.spawnCalls.map(slotFromTasks), [1, 2]);
    assert.equal(destination.terrainCalls.includes("W30N52"), false);
}

// Destination-side terrain is authoritative: a wall at either required post
// prevents the shard2 plan from opening.
for (const wallTile of [[3, 12], [3, 11]]) {
    const flags = {
        [FLAG_1]: flag(FLAG_1, 3, 12),
        [FLAG_2]: flag(FLAG_2, 3, 11),
    };
    const {keeper, published} = load({flags, wallTiles: [wallTile]});
    const plan = keeper.publishPlan();
    assert.equal(plan.open, false);
    assert.equal(published.some(entry => entry.open), false);
}

// A lone primary/secondary, either wrong post tile, or wrong source/target must
// never be promoted into an open spawn pair.
for (const flags of [
    {[FLAG_1]: flag(FLAG_1, 3, 12)},
    {[FLAG_2]: flag(FLAG_2, 3, 11)},
    {[FLAG_1]: flag(FLAG_1, 3, 12), [FLAG_2]: flag(FLAG_2, 4, 11)},
    {[FLAG_1]: flag(FLAG_1, 3, 13), [FLAG_2]: flag(FLAG_2, 3, 11)},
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
    keeper.publishPlan();
    assert.equal(hasValidPair(published[0]), false);
    assert.equal(published.some(plan => plan.open), false);
}

// Even a forged, fresh/open plan is rejected unless both entries name their exact post tiles.
for (const slots of [
    {1: {name: FLAG_1, x: 3, y: 13, ttl: 0}, 2: {name: FLAG_2, x: 3, y: 11, ttl: 0}},
    {1: {name: FLAG_1, x: 3, y: 12, ttl: 0}, 2: {name: FLAG_2, x: 4, y: 11, ttl: 0}},
]) {
    const {keeper, spawnCalls} = load({shard: "shard3"});
    keeper.ensure(initialPlan(1_800_000_000_000, {slots}));
    assert.equal(spawnCalls.length, 0);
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
