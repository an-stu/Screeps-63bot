/**
 * Focused VM regressions for the W31N52 watcher and one-shot raL1 cleanup.
 * The watcher is deliberately small: a 50-energy [MOVE] scout from W31N51,
 * parked in W31N52; a hydralisk sighting creates the raL1 keeper flag at
 * W30N52 (3,18). The two current raL1 flags must not be renewed and must be
 * removed after their creeps die.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../modules/strategy_raL1Watch.js"), "utf8");
const teamSource = fs.readFileSync(path.join(__dirname, "../modules/team_raL1.js"), "utf8");
const FLAG_1 = "raL1_W31N55_crossShard&s3W30N50-s2W30N50_keeper_1";
const FLAG_2 = "raL1_W31N55_crossShard&s3W30N50-s2W30N50_keeper_2";

function load({shard = "shard2", time = 100, flags = {}, creeps = {}} = {}) {
    const spawnCalls = [], flagCalls = [], removed = [];
    const game = {time, shard: {name: shard}, flags, creeps, spawns: {}, map: {}};
    const home = {
        name: "W31N51", my: true,
        spawn: [{
            id: "s1", spawning: false,
            spawnCreep(body, name, opts) {
                spawnCalls.push({body: [...body], name, opts});
                return 0;
            },
        }],
    };
    const watchRoom = {name: "W31N52", hostiles: [], find() { return this.hostiles; }};
    game.rooms = {W31N51: home, W31N52: watchRoom};
    const ctx = {
        console: {log() {}, warning() {}},
        Game: game,
        Memory: {},
        RoomPosition: function (x, y, roomName) {
            return {
                x, y, roomName,
                createFlag(name) {
                    flagCalls.push({name, x, y, roomName});
                    game.flags[name] = {name, memory: {}, remove() { removed.push(name); }};
                    return name;
                },
            };
        },
        Creep: function () {},
        UtilsTask: {taskData(taskName, regFun, ops = {}) { return {taskName, regFun, ...ops}; }},
        FIND_HOSTILE_CREEPS: 1, MOVE: "move", ATTACK: "attack", RANGED_ATTACK: "ranged_attack",
        OK: 0, COLOR_RED: 1, COLOR_WHITE: 2,
    };
    ctx.global = ctx;
    vm.runInNewContext(source, ctx, {filename: "strategy_raL1Watch.js"});
    return {ctx, mod: ctx.RaL1Watch, game, home, watchRoom, spawnCalls, flagCalls, removed, creeps};
}

function flag(name, memory = {}, removed = []) {
    return {name, pos: {x: 0, y: 0, roomName: "W30N52"}, memory, remove() { removed.push(name); }};
}

function armed(name, owner = "zGeneral", parts = 10) {
    return {name, owner: {username: owner}, spawning: false, getActiveBodyparts: () => parts};
}

// 1. A free W31N51 spawn gets a 50-energy scout aimed at W31N52.
{
    const {mod, spawnCalls} = load();
    mod.exec();
    assert.equal(spawnCalls.length, 1);
    assert.deepEqual(spawnCalls[0].body, ["move"]);
    assert.equal(spawnCalls[0].opts.memory.role, "raL1Watch");
    assert.equal(spawnCalls[0].opts.memory.roomName, "W31N52");
    assert.equal(spawnCalls[0].opts.memory.tasks[0].taskName, "raL1Watch");
    assert.equal(spawnCalls[0].opts.memory.tasks[0].roomName, "W31N52");
}

// 1b. The single spawn is claimed even on a non-%5 tick; a failed attempt
//     does not set lastSpawn and is retried on the next tick.
{
    const {mod, ctx, spawnCalls} = load({time: 101});
    mod.exec();
    assert.equal(spawnCalls.length, 1, "watcher must claim the spawn on any tick");
    assert.equal(ctx.Memory.raL1Watch.lastSpawn, 101);
    assert.equal(ctx.Memory.raL1Watch.lastCode, 0);
}

{
    const {mod, ctx, home} = load({time: 200});
    let calls = 0;
    home.spawn[0].spawnCreep = () => (++calls === 1 ? -6 : 0);
    mod.ensureScout(mod.config());
    assert.equal(ctx.Memory.raL1Watch.lastSpawn, undefined,
        "a failed spawn must not start the 50-tick backoff");
    assert.equal(ctx.Memory.raL1Watch.lastAttempt, 200);
    ctx.Game.time = 201;
    mod.ensureScout(mod.config());
    assert.equal(ctx.Memory.raL1Watch.lastSpawn, 201);
}

// 2. One existing scout is adopted as slot0; the second slot is filled now.
{
    const {mod, game, spawnCalls} = load({
        creeps: {raL1Watch_100: {name: "raL1Watch_100", memory: {role: "raL1Watch"}}},
    });
    mod.exec();
    assert.equal(spawnCalls.length, 1, "two-scout policy fills the missing slot");
    assert.equal(game.creeps.raL1Watch_100.memory.role, "raL1Watch");
}

// 2b. Two existing scouts suppress a third spawn.
{
    const {mod, spawnCalls} = load({
        creeps: {
            raL1Watch_100: {name: "raL1Watch_100", memory: {role: "raL1Watch"}},
            raL1Watch_200: {name: "raL1Watch_200", memory: {role: "raL1Watch"}},
        },
    });
    mod.exec();
    assert.equal(spawnCalls.length, 0);
}

// 2c. An early kill does not trigger an immediate replacement; the slot
//     waits until spawn+1500 and cannot confirm a retreat.
{
    const {ctx, mod, spawnCalls} = load({time: 500});
    ctx.Memory.raL1Watch = {slots: [
        {name: "raL1Watch_100_s0", spawnedAt: 100, nextSpawnAt: 1600,
            sawEnemy: false, observedAt: 1500},
        {name: null, spawnedAt: 0, nextSpawnAt: 99999, sawEnemy: false},
    ]};
    mod.exec();
    assert.equal(spawnCalls.length, 0, "killed early: no immediate replacement");
    ctx.Game.time = 1600;
    mod.exec();
    assert.equal(spawnCalls.length, 1, "the slot respawns only at spawn+1500");
    assert.equal(ctx.Memory.raL1Watch.enemyRetreated, undefined,
        "an incomplete lifecycle cannot confirm a retreat");
}

// 2d. Only after BOTH in-room scouts have a 3000t clean window is the
//     retreat confirmed. 2999t is still not enough.
{
    const {ctx, mod} = load({time: 2999, creeps: {
        a: {name: "a", room: {name: "W31N52"}, memory: {role: "raL1Watch"}},
        b: {name: "b", room: {name: "W31N52"}, memory: {role: "raL1Watch"}},
    }});
    ctx.Memory.raL1Watch = {slots: [
        {name: "a", spawnedAt: 0, nextSpawnAt: 1500, sawEnemy: false,
            cleanSince: 0, observedAt: 2995},
        {name: "b", spawnedAt: 0, nextSpawnAt: 1500, sawEnemy: false,
            cleanSince: 0, observedAt: 2995},
    ]};
    mod.exec();
    assert.equal(ctx.Memory.raL1Watch.enemyRetreated, undefined,
        "2999t is below the 3000t window");

    ctx.Game.time = 3000;
    mod.exec();
    assert.equal(ctx.Memory.raL1Watch.enemyRetreated.at, 3000);
    assert.deepEqual([...ctx.Memory.raL1Watch.enemyRetreated.by], ["a", "b"]);
}

// 2e. Any enemy creep seen resets a previous retreat confirmation.
{
    const {ctx, mod, watchRoom} = load({time: 100});
    ctx.Memory.raL1Watch = {
        enemyRetreated: {at: 90, by: "old"},
        slots: [
            {name: "raL1Watch_100_s0", spawnedAt: 100, nextSpawnAt: 1600,
                sawEnemy: false, observedAt: 100},
            {name: null, spawnedAt: 0, nextSpawnAt: 99999, sawEnemy: false},
        ],
    };
    ctx.Game.creeps.raL1Watch_100_s0 = {
        name: "raL1Watch_100_s0", room: {name: "W31N52"}, memory: {role: "raL1Watch"},
    };
    watchRoom.hostiles = [armed("transport_1", "someone", 0)];
    mod.exec();
    assert.equal(ctx.Memory.raL1Watch.enemyRetreated, undefined);
    assert.equal(ctx.Memory.raL1Watch.slots[0].sawEnemy, true);
}

// 3. A hydralisk in W31N52 creates both keeper flags at W30N52 (3,18)/(3,19).
{
    const {mod, watchRoom, flagCalls, ctx} = load();
    watchRoom.hostiles = [armed("hydralisk_9")];
    mod.exec();
    assert.equal(flagCalls.length, 2);
    assert.equal(flagCalls[0].name, FLAG_1);
    assert.equal(flagCalls[0].x, 3);
    assert.equal(flagCalls[0].y, 18);
    assert.equal(flagCalls[0].roomName, "W30N52");
    assert.equal(flagCalls[1].name, FLAG_2);
    assert.equal(flagCalls[1].x, 3);
    assert.equal(flagCalls[1].y, 19);
    assert.equal(flagCalls[1].roomName, "W30N52");
    assert.equal(ctx.Memory.raL1Watch.lastTrigger, 100);
    mod.exec();
    assert.equal(flagCalls.length, 2, "both flags exist now; no duplicate");
}

// 4. Non-threat / NPC / unarmed hostiles do not trigger.
{
    const {mod, watchRoom, flagCalls} = load();
    watchRoom.hostiles = [
        armed("transport_1", "someone", 0),
        armed("invader_1", "Invader"),
        armed("source_keeper", "Source Keeper"),
    ];
    mod.exec();
    assert.equal(flagCalls.length, 0);
}

// 5. A pre-existing flag gets its missing twin; a hydralisk still triggers it.
{
    const {mod, watchRoom, flagCalls} = load({flags: {[FLAG_1]: flag(FLAG_1)}});
    watchRoom.hostiles = [armed("hydralisk_9")];
    mod.exec();
    assert.equal(flagCalls.length, 1);
    assert.equal(flagCalls[0].name, FLAG_2);
    assert.equal(flagCalls[0].x, 3);
    assert.equal(flagCalls[0].y, 19);
}

// 5b. A confirmed retreat removes exactly the two configured flags.
{
    const removed = [];
    const flags = {
        [FLAG_1]: flag(FLAG_1, {}, removed),
        [FLAG_2]: flag(FLAG_2, {}, removed),
    };
    const {ctx, mod} = load({flags});
    ctx.Memory.raL1Watch = {enemyRetreated: {at: 99, by: "raL1Watch_100_s0"}};
    mod.exec();
    assert.deepEqual(removed.sort(), [FLAG_1, FLAG_2].sort());
    assert.deepEqual([...ctx.Memory.raL1Watch.lastRetreatRemoval.removed].sort(),
        [FLAG_1, FLAG_2].sort());
}

// 5c. An enemy in the watch room cancels the deletion even if a stale
//     confirmation is still in Memory.
{
    const removed = [];
    const flags = {
        [FLAG_1]: flag(FLAG_1, {}, removed),
        [FLAG_2]: flag(FLAG_2, {}, removed),
    };
    const {ctx, mod, watchRoom} = load({flags});
    ctx.Memory.raL1Watch = {enemyRetreated: {at: 99, by: "old"}};
    watchRoom.hostiles = [armed("hydralisk_9")];
    mod.exec();
    assert.deepEqual(removed, []);
    assert.equal(ctx.Memory.raL1Watch.enemyRetreated, undefined);
}

// 6. Only shard2 runs the watcher.
{
    const {mod, watchRoom, spawnCalls, flagCalls} = load({shard: "shard3"});
    watchRoom.hostiles = [armed("hydralisk_9")];
    mod.exec();
    assert.equal(spawnCalls.length, 0);
    assert.equal(flagCalls.length, 0);
}

// 7. The current two flags are marked noRespawn; a future keeper flag is not.
{
    const removed = [];
    const flags = {
        [FLAG_1]: flag(FLAG_1, {spawnTime: 78528341, taskId: "shard3:78528341_1"}, removed),
        [FLAG_2]: flag(FLAG_2, {spawnTime: 78528471, taskId: "manual-reassign"}, removed),
        future: flag(FLAG_1, {spawnTime: 78529000, taskId: "shard3:78529000_1"}, removed),
    };
    const {mod} = load({flags});
    mod.exec();
    assert.equal(flags[FLAG_1].memory.noRespawn, true);
    assert.equal(flags[FLAG_2].memory.noRespawn, true);
    assert.equal(flags.future.memory.noRespawn, undefined);
}

// 8. A landed one-shot flag is removed after its creep has been gone 3 checks.
{
    const removed = [];
    const flags = {[FLAG_1]: flag(FLAG_1, {
        noRespawn: true, creepName: "dead", landedAt: 90, missingCnt: 2,
    }, removed)};
    const {mod} = load({flags});
    mod.exec();
    assert.deepEqual(removed, [FLAG_1]);
}

// 9. A live landed creep keeps its flag; a never-landed flag is removed only
//    after the TTL safety window.
{
    const removed = [];
    const live = {[FLAG_1]: flag(FLAG_1, {
        noRespawn: true, creepName: "alive", landedAt: 90, missingCnt: 2,
    }, removed)};
    const liveFixture = load({flags: live, creeps: {alive: {memory: {role: "raL1"}}}});
    liveFixture.mod.exec();
    assert.deepEqual(removed, []);
    assert.equal(live[FLAG_1].memory.missingCnt, undefined);

    const stale = {[FLAG_2]: flag(FLAG_2, {noRespawn: true, spawnTime: 1}, removed)};
    const staleFixture = load({flags: stale, time: 2000});
    staleFixture.mod.exec();
    assert.deepEqual(removed, [FLAG_2]);
}

// 10. The scout task walks to W31N52 and then parks near the centre.
{
    const {ctx} = load();
    const moves = [];
    const creep = {
        room: {name: "W31N51"}, pos: {inRangeTo: () => false},
        lastTask: () => ({roomName: "W31N52"}),
        moveTo(target) { moves.push(target); }, suicide() {},
    };
    ctx.Creep.prototype.raL1Watch.call(creep);
    assert.equal(moves.length, 1);
    assert.equal(moves[0].roomName, "W31N52");
    const parked = {
        room: {name: "W31N52"}, pos: {inRangeTo: () => true},
        lastTask: () => ({roomName: "W31N52"}),
        moveTo() { throw new Error("parked scout must not move"); }, suicide() {},
    };
    ctx.Creep.prototype.raL1Watch.call(parked);
}

// 11. Source pins: the one-shot guard and landing proof exist in team_raL1.
{
    assert.match(teamSource, /flag\.memory\.noRespawn/);
    assert.match(teamSource, /flag\.memory\.landedAt/);
}

console.log("raL1 watcher and one-shot flag checks passed");
