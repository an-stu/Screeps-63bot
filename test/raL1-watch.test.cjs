/** Regression coverage for retiring only the obsolete raL1 watcher path. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const main = fs.readFileSync(path.join(root, "modules/main.js"), "utf8");
const mount = fs.readFileSync(path.join(root, "modules/main_mount.js"), "utf8");
const coreModules = JSON.parse(fs.readFileSync(path.join(root, "deploy/core-modules.json"), "utf8"));

// No boot-time require, per-tick dispatch, or payload entry remains for the old
// spawn/scan/trigger strategy. The dedicated module is now fully retired.
assert.doesNotMatch(main, /RaL1Watch|raL1Watch/);
assert.doesNotMatch(mount, /strategy_raL1Watch/);
assert.equal(coreModules.includes("strategy_raL1Watch"), false);
assert.equal(fs.existsSync(path.join(root, "modules/strategy_raL1Watch.js")), false);

// The retirement must not disable ordinary RaL combat, siege behavior, or the
// separately configured cross-shard garrison runner.
assert.match(main, /TeamRaL1\.exec\(/);
assert.match(main, /CrossShardGarrison\.exec\(/);
assert.match(mount, /require\(['"]strategy_raL1Siege['"]\)/);
assert.equal(coreModules.includes("strategy_raL1Siege"), true);

function loadCreepPrototype() {
    function Room() {}
    Room.prototype.find = function () { return []; };
    Room.prototype.lookForAt = function () { return []; };
    Room.prototype.lookForAtArea = function () { return {}; };
    function Creep() {}
    const context = {
        PathFinder: {CostMatrix: function CostMatrix() {}},
        Room,
        Creep,
        Game: {getObjectById() { return null; }},
        Memory: {},
        _: {
            filter: (items, fn) => items.filter(fn),
            keys: Object.keys,
            values: Object.values,
        },
        BOOSTS: {},
        WORK: "work", DISMANTLE_POWER: 50,
        RANGED_ATTACK: "ranged_attack", RANGED_ATTACK_POWER: 10,
        ATTACK: "attack", ATTACK_POWER: 30,
        HEAL: "heal", HEAL_POWER: 12,
    };
    context.global = context;
    vm.runInNewContext(
        fs.readFileSync(path.join(root, "modules/prototype_creep.js"), "utf8"),
        context,
        {filename: "prototype_creep.js"},
    );
    return context;
}

function creepWith(context, role, tasks) {
    tasks.last = function () { return this[this.length - 1]; };
    const creep = Object.create(context.Creep.prototype);
    creep.name = "legacy-watch";
    creep.memory = {role, tasks};
    creep.room = {my: false};
    return creep;
}

// The missing old registration function stays harmless, then the dedicated
// watcher role pops only its obsolete task without recursing or raising errors.
{
    const context = loadCreepPrototype();
    const nextTask = {taskName: "ordinaryTask"};
    const creep = creepWith(context, "raL1Watch", [nextTask, {taskName: "raL1Watch", regFun: "registerRaL1Watch"}]);
    assert.doesNotThrow(() => creep.execRegFun());
    assert.doesNotThrow(() => creep.execLastTask());
    assert.equal(creep.memory.tasks.length, 1);
    assert.equal(creep.memory.tasks[0].taskName, "ordinaryTask");
}

// A different scout carrying a similarly named task is not modified by the
// compatibility handler.
{
    const context = loadCreepPrototype();
    const task = {taskName: "raL1Watch"};
    const creep = creepWith(context, "scouter", [task]);
    assert.doesNotThrow(() => creep.execLastTask());
    assert.equal(creep.memory.tasks.length, 1);
    assert.equal(creep.memory.tasks[0], task);
}

console.log("raL1 watcher retirement regressions passed");
