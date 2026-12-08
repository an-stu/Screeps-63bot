// Regression (user 2026-12-06, shard2 E52S26): a garrisoned defender stood next
// to a deployed level-0 invader core and waited for the coreBuster squad instead
// of hitting it. Idle defenders must bust a deployed level<=1 core; deploying or
// level>=2 cores stay with the dedicated squad.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "modules", "strategy_outerInvaderDefense.js"), "utf8");

const C = {
    MOVE: "move", HEAL: "heal", ATTACK: "attack", RANGED_ATTACK: "ranged_attack",
    OK: 0, ERR_NOT_IN_RANGE: -9, ERR_NO_BODYPART: -12,
    FIND_HOSTILE_CREEPS: 101, FIND_HOSTILE_STRUCTURES: 103, FIND_STRUCTURES: 107,
    STRUCTURE_TOWER: "tower", STRUCTURE_RAMPART: "rampart",
    STRUCTURE_INVADER_CORE: "invaderCore", STRUCTURE_KEEPER_LAIR: "keeperLair",
    STRUCTURE_ROAD: "road", STRUCTURE_CONTAINER: "container",
};

function makePos(x, y, roomName) {
    return {x, y, roomName, lookFor: () => []};
}

function makeRoom(name, {core = null} = {}) {
    return {
        name,
        find(type) {
            if (type === C.FIND_STRUCTURES) return core ? [core] : [];
            if (type === C.FIND_HOSTILE_CREEPS) return [];
            if (type === C.FIND_HOSTILE_STRUCTURES) return core ? [core] : [];
            return [];
        },
    };
}

function makeCreep(room, x, y, body) {
    const calls = [];
    const parts = body.map(type => ({type, hits: 100}));
    return {
        name: "def1", room, pos: makePos(x, y, room.name),
        hits: 1000, hitsMax: 1000, body: parts, spawning: false, fatigue: 0, calls,
        memory: {},
        getActiveBodyparts(type) { return parts.filter(p => p.type === type).length; },
        attack(t) { calls.push(["attack", t && t.id]); return C.OK; },
        rangedAttack(t) { calls.push(["rangedAttack", t && t.id]); return C.OK; },
        moveTo(t, opts) { const p = (t && t.pos) || t; calls.push(["moveTo", p && p.x, p && p.y, opts]); return C.OK; },
        heal(t) { calls.push(["heal", t === this ? "self" : t && t.id]); return C.OK; },
        rangedHeal(t) { calls.push(["rangedHeal", t && t.id]); return C.OK; },
        popTask() { calls.push(["popTask"]); return this; },
        addTask(t) { calls.push(["addTask", t && t.taskName]); return this; },
        execLastTask() { calls.push(["execLastTask"]); return this; },
    };
}

function load() {
    const context = {
        ...C,
        Game: {time: 5000, rooms: {}, creeps: {}},
        Memory: {rooms: {}},
        Creep: function () {},
        RoomPosition: function (x, y, roomName) { return makePos(x, y, roomName); },
        UtilsTask: {taskData: name => ({taskName: name})},
        LOOK_STRUCTURES: "structures", LOOK_CREEPS: "creeps",
        OuterInvaderPlan: {
            profile: () => null,
            isTestedRangerPair: () => false, isTestedHybridPair: () => false,
            isTestedFighterHealerPair: () => false, isTestedBoostedHybridRangerPair: () => false,
            isTestedMeleePair: () => false, isTestedRangedHybridPair: () => false,
            isTestedRangedHealerPair: () => false,
        },
        console: {log() {}},
    };
    context.global = context;
    vm.runInNewContext(source, context, {filename: "outer-core-idle-strike.vm.js"});
    return {raid: context.OuterInvaderDefense, context};
}

const core = (extra = {}) => ({
    id: "core1", structureType: "invaderCore", level: 0, hits: 100000, hitsMax: 100000,
    ticksToDeploy: undefined, pos: makePos(20, 20, "E52S26"), ...extra,
});
const task = (orderId) => ({
    taskName: "outerDefense", roomName: "E52S26", id: "src1", x: 14, y: 15,
    outerInvaderOrder: {id: orderId, home: "E51S26", slot: 0, size: 1},
});

// ① The reported case: the operation is finished (result set) but this defender
// is still its active member and the room has a deployed level-0 core.
{
    const {raid, context} = load();
    const c = core();
    const room = makeRoom("E52S26", {core: c});
    context.Game.rooms.E52S26 = room;
    context.Memory.rooms.E52S26 = {
        outerInvaderOperation: {id: "E52S26:1", result: "target-now-kites", names: ["def1"], roster: ["x"], until: 9999},
    };
    const creep = makeCreep(room, 19, 19, [C.ATTACK, C.HEAL]); // range 1 -> melee strike
    raid.run(creep, task("E52S26:1"));
    assert.ok(creep.calls.some(c2 => c2[0] === "attack" && c2[1] === "core1"),
        "an idle defender must attack a deployed level-0 core");
    assert.ok(!creep.calls.some(c2 => c2[0] === "heal"),
        "the melee hit tick must not set heal (heal cancels the attack intent)");
}

// ② Out of range: close in instead of attacking from afar.
{
    const {raid, context} = load();
    const c = core();
    const room = makeRoom("E52S26", {core: c});
    context.Game.rooms.E52S26 = room;
    context.Memory.rooms.E52S26 = {
        outerInvaderOperation: {id: "E52S26:1", result: "target-now-kites", names: ["def1"], roster: ["x"], until: 9999},
    };
    const creep = makeCreep(room, 10, 10, [C.ATTACK]);
    raid.run(creep, task("E52S26:1"));
    assert.ok(creep.calls.some(c2 => c2[0] === "moveTo"), "out-of-range defender must close on the core");
    assert.ok(!creep.calls.some(c2 => c2[0] === "attack"), "...and must not attack from range");
}

// ③ A deploying core cannot be damaged yet: no attack.
{
    const {raid, context} = load();
    const room = makeRoom("E52S26", {core: core({ticksToDeploy: 100})});
    context.Game.rooms.E52S26 = room;
    context.Memory.rooms.E52S26 = {
        outerInvaderOperation: {id: "E52S26:1", result: "target-now-kites", names: ["def1"], roster: ["x"], until: 9999},
    };
    const creep = makeCreep(room, 19, 19, [C.ATTACK]);
    raid.run(creep, task("E52S26:1"));
    assert.ok(!creep.calls.some(c2 => c2[0] === "attack"),
        "a deploying core is invulnerable: defenders must not burn ticks on it");
}

// ④ Level-2+ cores have towers and spawn invaders: keep them for the T3 squad.
{
    const {raid, context} = load();
    const room = makeRoom("E52S26", {core: core({level: 2})});
    context.Game.rooms.E52S26 = room;
    context.Memory.rooms.E52S26 = {
        outerInvaderOperation: {id: "E52S26:1", result: "target-now-kites", names: ["def1"], roster: ["x"], until: 9999},
    };
    const creep = makeCreep(room, 19, 19, [C.ATTACK]);
    raid.run(creep, task("E52S26:1"));
    assert.ok(!creep.calls.some(c2 => c2[0] === "attack"),
        "level-2+ cores stay with the coreBuster T3 squad");
}

// ⑤ Defender outside the current operation (replaced/finished) garrisoning in
// the mine room gets the same core-first behaviour.
{
    const {raid, context} = load();
    const room = makeRoom("E52S26", {core: core()});
    context.Game.rooms.E52S26 = room;
    context.Memory.rooms.E52S26 = {outerInvaderOperation: {id: "other-op", result: "cleared"}};
    const creep = makeCreep(room, 19, 19, [C.ATTACK]);
    raid.run(creep, task("E52S26:1"));
    assert.ok(creep.calls.some(c2 => c2[0] === "attack" && c2[1] === "core1"),
        "a non-member garrison in the mine also busts the idle core");
}

// Negative control: without the strike helper the same setup only garrisons.
{
    const stripped = source
        .replace(/^[ \t]*if \(strikeIdleCore\(creep\)\) return;\r?\n/m, "")
        .replace("if (!strikeIdleCore(creep) && !garrison(creep)) recycle(creep, task, false);",
            "if (!garrison(creep)) recycle(creep, task, false);");
    assert.notEqual(stripped, source, "negative control must actually remove the strike hooks");
    const context = {
        ...C,
        Game: {time: 5000, rooms: {}, creeps: {}},
        Memory: {rooms: {}},
        Creep: function () {},
        RoomPosition: function (x, y, roomName) { return makePos(x, y, roomName); },
        UtilsTask: {taskData: name => ({taskName: name})},
        LOOK_STRUCTURES: "structures", LOOK_CREEPS: "creeps",
        OuterInvaderPlan: {},
        console: {log() {}},
    };
    context.global = context;
    vm.runInNewContext(stripped, context, {filename: "outer-core-idle-strike.neg.vm.js"});
    const room = makeRoom("E52S26", {core: core()});
    context.Game.rooms.E52S26 = room;
    context.Memory.rooms.E52S26 = {
        outerInvaderOperation: {id: "E52S26:1", result: "target-now-kites", names: ["def1"], roster: ["x"], until: 9999},
    };
    const creep = makeCreep(room, 19, 19, [C.ATTACK]);
    context.OuterInvaderDefense.run(creep, task("E52S26:1"));
    assert.ok(!creep.calls.some(c2 => c2[0] === "attack"),
        "old behaviour garrisons without touching the core");
}

console.log("outer-core-idle-strike.test.cjs: ok");
