/** Focused regressions for the explicitly armed shard2 raL6 post-flag job. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "modules", "strategy_raL6.js"), "utf8");
const FLAG_1 = "raL6_W31N55_crossShard&s3W30N50-s2W30N50_keeper_1";
const FLAG_2 = "raL6_W31N55_crossShard&s3W30N50-s2W30N50_keeper_2";

function flag(name, x, y, roomName = "W30N52") {
    return {name, pos: {x, y, roomName}};
}

function load({shard = "shard2", time = 100, once = "100", rooms, flags = {}, responses = {}} = {}) {
    const createCalls = [];
    const queuedResponses = Object.fromEntries(Object.entries(responses)
        .map(([name, values]) => [name, [...values]]));
    const ctx = {
        Game: {
            time,
            shard: {name: shard},
            flags,
            rooms: rooms === undefined
                ? {W31N51: {controller: {my: true, safeMode: 0}}}
                : rooms,
            map: {getRoomTerrain() { return {get() { return 0; }}; }},
        },
        Memory: {raL6Control:"W31N51",raL6FlagOnce: once},
        RoomPosition: function (x, y, roomName) {
            return {
                x, y, roomName,
                createFlag(name, color, secondaryColor) {
                    createCalls.push({name, x, y, roomName, color, secondaryColor, time: ctx.Game.time});
                    const results = queuedResponses[name];
                    return results?.length ? results.shift() : name;
                },
            };
        },
        TOUGH: "tough",
        RANGED_ATTACK: "ranged_attack",
        MOVE: "move",
        HEAL: "heal",
        Creep: function () {},
        COLOR_RED: 1,
        COLOR_WHITE: 2,
        TERRAIN_MASK_WALL: 1,
        global: null,
    };
    ctx.global = ctx;
    vm.runInNewContext(source, ctx, {filename: "strategy_raL6.js"});
    return {ctx, createCalls, keeper: ctx.RaL6Keeper};
}

function setReady(ctx) {
    ctx.Game.rooms = {W31N51: {controller: {my: true, safeMode: 0}}};
}

// The armed tick is a lower bound, and shard2 needs visible ownership of the
// control room with safe mode inactive before either post flag is attempted.
{
    const {ctx, createCalls, keeper} = load({once: 100, time: 99});
    keeper.placeFlagsOnce();
    assert.equal(createCalls.length, 0, "must wait until the armed tick");
    assert.equal(ctx.Memory.raL6FlagOnce, 100);

    ctx.Game.time = 100;
    ctx.Game.rooms.W31N51.controller.my = false;
    keeper.placeFlagsOnce();
    assert.equal(createCalls.length, 0, "must wait for controller ownership");

    ctx.Game.rooms = {};
    keeper.placeFlagsOnce();
    assert.equal(createCalls.length, 0, "must wait for control-room vision");

    ctx.Game.rooms = {W31N51: {controller: {my: true, safeMode: 25}}};
    keeper.placeFlagsOnce();
    assert.equal(createCalls.length, 0, "safe mode must defer flag placement");

    ctx.Game.rooms = {W31N51: {controller: {my: true, safeMode: 0}}};
    ctx.Game.shard.name = "shard3";
    keeper.placeFlagsOnce();
    assert.equal(createCalls.length, 0, "the one-shot job is shard2-only");
}

// Both exact keeper flags are requested at their paired W30N52 positions in
// one attempt. A successful createFlag return is not completion: wait for the
// next tick's Game.flags readback before finalizing the receipt.
{
    const {ctx, createCalls, keeper} = load({once: "100", time: 100});
    keeper.placeFlagsOnce();
    assert.deepEqual(createCalls.map(call => [call.name, call.roomName, call.x, call.y]), [
        [FLAG_1, "W30N52", 3, 12],
        [FLAG_2, "W30N52", 3, 11],
    ]);
    assert.equal(new Set(createCalls.map(call => call.time)).size, 1);
    assert.equal(ctx.Memory.raL6FlagOnce.state, "pending");
    assert.equal(ctx.Memory.raL6FlagOnce.notBefore, 100);
    assert.equal(ctx.Memory.raL6FlagOnce.attempts, 1);

    ctx.Game.time = 101;
    ctx.Game.flags = {
        [FLAG_1]: flag(FLAG_1, 3, 12),
        [FLAG_2]: flag(FLAG_2, 3, 11),
    };
    keeper.placeFlagsOnce();
    assert.equal(ctx.Memory.raL6FlagOnce.state, "done");
    assert.equal(createCalls.length, 2);

    delete ctx.Game.flags[FLAG_1]; // A user may remove a flag after completion.
    ctx.Game.time++;
    keeper.placeFlagsOnce();
    assert.equal(ctx.Memory.raL6FlagOnce.state, "done");
    assert.equal(createCalls.length, 2, "done receipts must never recreate a removed flag");
}

// If one placement temporarily fails, retry only the still-missing flag after
// the accepted sibling appears in Game.flags on a later tick.
{
    const {ctx, createCalls, keeper} = load({
        once: 100,
        time: 100,
        responses: {[FLAG_1]: [-8]},
    });
    keeper.placeFlagsOnce();
    assert.deepEqual(createCalls.map(call => call.name), [FLAG_1, FLAG_2]);
    assert.equal(ctx.Memory.raL6FlagOnce.state, "pending");
    assert.equal(ctx.Memory.raL6FlagOnce.attempts, 1);
    assert.equal(ctx.Memory.raL6FlagOnce.results[1], -8);
    assert.equal(ctx.Memory.raL6FlagOnce.results[2], "accepted");

    ctx.Game.time = 125;
    ctx.Game.flags = {[FLAG_2]: flag(FLAG_2, 3, 11)};
    keeper.placeFlagsOnce();
    assert.deepEqual(createCalls.map(call => call.name), [FLAG_1, FLAG_2, FLAG_1]);
    assert.equal(ctx.Memory.raL6FlagOnce.attempts, 2);

    ctx.Game.time = 126;
    ctx.Game.flags[FLAG_1] = flag(FLAG_1, 3, 12);
    keeper.placeFlagsOnce();
    assert.equal(ctx.Memory.raL6FlagOnce.state, "done");
    assert.equal(createCalls.length, 3);
}

// An exact-name flag on the wrong tile is a conflict. Fail closed without
// creating, moving, or replacing either flag.
{
    const misplaced = flag(FLAG_1, 4, 12);
    const flags = {[FLAG_1]: misplaced};
    const {ctx, createCalls, keeper} = load({once: 100, time: 100, flags});
    keeper.placeFlagsOnce();
    assert.deepEqual(createCalls, []);
    assert.equal(ctx.Game.flags[FLAG_1], misplaced);
    assert.deepEqual([misplaced.pos.x, misplaced.pos.y, misplaced.pos.roomName], [4, 12, "W30N52"]);
    assert.equal(ctx.Memory.raL6FlagOnce.state, "blocked");
    assert.equal(ctx.Memory.raL6FlagOnce.conflict, FLAG_1);
}
