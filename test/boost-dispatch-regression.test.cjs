/**
 * Regression coverage for full-T3 boost dispatch and lab-carrier ordering.
 * station_lab.js runs in its normal module context with just the game globals
 * needed by this focused fixture, so these checks exercise behavior directly.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

if (!Array.prototype.head) Object.defineProperty(Array.prototype, "head", {
    value() { return this.length ? this[0] : undefined; },
    enumerable: false,
    configurable: true,
    writable: true,
});

const defaultSource = fs.readFileSync(path.join(__dirname, "../modules/station_lab.js"), "utf8");
// Optional source injection is used only for a behavior-based baseline
// negative control; normal runs always exercise the checked-in module.
const source = process.env.STATION_LAB_SOURCE || defaultSource;

function makeHarness() {
    const ctx = {
        console,
        Game: {time: 1, shard: {name: "shard2"}, getObjectById: id => ctx.__objects[id] || null},
        REACTIONS: {},
        REACTION_TIME: {},
        BOOSTS: {},
        _: {
            keys: object => Object.keys(object || {}),
            values: object => Object.keys(object || {}).map(key => object[key]),
        },
        UtilsTask: {
            taskData(taskName, regFun, data = {}) {
                return {taskName, regFun, ...data};
            },
            task(target, taskName, regFun, data = {}) {
                return {
                    taskName,
                    id: target.id,
                    roomName: target.pos && target.pos.roomName,
                    x: target.pos && target.pos.x,
                    y: target.pos && target.pos.y,
                    regFun,
                    ...data,
                };
            },
        },
        Creep: function () {},
        MOVE: "move",
        TOUGH: "tough",
        HEAL: "heal",
        RANGED_ATTACK: "ranged_attack",
        ATTACK: "attack",
        WORK: "work",
        CARRY: "carry",
        RESOURCE_ENERGY: "energy",
        OK: 0,
        ERR_TIRED: -11,
        __objects: {},
    };
    ctx.global = ctx;
    vm.runInNewContext("Array.prototype.head = function () { return this.length ? this[0] : undefined; };", ctx);
    vm.runInNewContext(source, ctx, {filename: "station_lab.js"});
    ctx.pro = ctx.StationLab;
    return ctx;
}

function makeCreep(ctx, room, tasks, body = []) {
    const dispatched = [];
    const creep = {
        room,
        memory: {tasks, isBoost: true},
        body,
        spawning: false,
        lastTask() { return this.memory.tasks[this.memory.tasks.length - 1]; },
        popTask() { this.memory.tasks.pop(); return this; },
        addTask(next) {
            this.memory.tasks.push(...(Array.isArray(next) ? next : [next]));
            return this;
        },
        execLastTask() {
            const task = this.lastTask();
            if (task) dispatched.push(task.taskName);
            return this;
        },
        say() {},
        moveTo() {},
    };
    creep.dispatched = dispatched;
    return creep;
}

function store(resources = {}, capacity = 3000) {
    return Object.assign({}, resources, {
        getUsedCapacity(resource) {
            if (resource) return this[resource] || 0;
            return Object.keys(resources).reduce((sum, key) => sum + (this[key] || 0), 0);
        },
        getFreeCapacity(resource) {
            return Math.max(0, capacity - (this[resource] || 0));
        },
        getLabReactionResType() {
            return Object.keys(resources).find(key => key !== "energy" && (this[key] || 0) > 0);
        },
    });
}

// A queued boost receives its full timeout only when it first executes as a
// non-spawning creep. Ordinary boosts retain 200 ticks; strict T3 opts into 350.
{
    const ctx = makeHarness();
    ctx.Game.time = 10;
    const sourceRoom = {name: "HOME", memory: {stationLab: {boostLabMap: {}}}};

    const [strictTask] = ctx.pro.generatorBoostResTask({XUHO2: 1500}, sourceRoom, {requireFullT3: true});
    const strictCreep = makeCreep(ctx, sourceRoom, [
        {taskName: "moveCrossShardByPath"}, strictTask,
    ]);
    strictCreep.spawning = true;
    ctx.Game.time = 500; // even stale creation-time expiry must not consume spawn time
    ctx.Creep.prototype.boostCreepBodyPart.call(strictCreep);
    assert.equal(strictTask.boostStart, undefined,
        "strict timeout must not start while the creep is still spawning");
    assert.deepEqual(strictCreep.dispatched, [], "spawning must not advance the queued route");

    strictCreep.spawning = false;
    ctx.Game.time = 510;
    ctx.Creep.prototype.boostCreepBodyPart.call(strictCreep);
    assert.equal(strictTask.boostStart, 510, "strict timer anchors on first non-spawning execution");
    assert.equal(strictTask.boostExpire, 860, "strict boost receives 350 active ticks");

    const [ordinaryTask] = ctx.pro.generatorBoostResTask({XUHO2: 30}, sourceRoom);
    const ordinaryCreep = makeCreep(ctx, sourceRoom, [{taskName: "continueWork"}, ordinaryTask]);
    ctx.Game.time = 600;
    ctx.Creep.prototype.boostCreepBodyPart.call(ordinaryCreep);
    assert.equal(ordinaryTask.boostStart, 600);
    assert.equal(ordinaryTask.boostExpire, 800, "ordinary boosts retain the 200-tick window");
}

// Strict expiry must recycle locally rather than execute the next task, which
// may be a cross-shard move. Legacy non-strict expiry may still continue.
{
    const ctx = makeHarness();
    const sourceRoom = {name: "HOME", memory: {stationLab: {boostLabMap: {}}}};
    ctx.Game.time = 1;
    const [strictTask] = ctx.pro.generatorBoostResTask({XUHO2: 30}, sourceRoom, {requireFullT3: true});
    const strictCreep = makeCreep(ctx, sourceRoom, [
        {taskName: "moveCrossShardByPath"}, strictTask,
    ]);
    ctx.Game.time = 100;
    ctx.Creep.prototype.boostCreepBodyPart.call(strictCreep); // first active execution anchors
    assert.equal(strictTask.boostExpire, 450);
    ctx.Game.time = 451;
    ctx.Creep.prototype.boostCreepBodyPart.call(strictCreep);
    assert.deepEqual(strictCreep.dispatched, [], "strict expiry must not execute another mission task");
    assert.equal(strictCreep.memory.tasks.map(task => task.taskName).join(","), "recycleCreep",
        "strict timeout clears cross-shard work and schedules only local recycle");
    assert.equal(strictCreep.memory.roomName, sourceRoom.name,
        "strict timeout records the source room as the recycle location");
    assert.equal(strictCreep.room, sourceRoom);

    ctx.Game.time = 1;
    const [ordinaryTask] = ctx.pro.generatorBoostResTask({XUHO2: 30}, sourceRoom);
    const ordinaryCreep = makeCreep(ctx, sourceRoom, [
        {taskName: "continueWork"}, ordinaryTask,
    ]);
    ctx.Game.time = 100;
    ctx.Creep.prototype.boostCreepBodyPart.call(ordinaryCreep);
    ctx.Game.time = 301;
    ctx.Creep.prototype.boostCreepBodyPart.call(ordinaryCreep);
    assert.deepEqual(ordinaryCreep.dispatched, ["continueWork"],
        "ordinary timeout keeps its legacy continuation behavior");
}

// Successful boostCreep is only an intent in the current tick. Strict full-T3
// completion waits for next-tick body state; 49/50 parts must never continue.
{
    const ctx = makeHarness();
    const sourceRoom = {name: "HOME", memory: {stationLab: {boostLabMap: {XUHO2: ["boostLab"]}}}};
    const boostLab = {
        id: "boostLab",
        store: store({XUHO2: 1500, energy: 1000}),
        getLabReactionCnt() { return 0; },
        boostCreep(_creep, count) {
            this.lastBoostCount = count;
            return ctx.OK;
        },
    };
    ctx.__objects.boostLab = boostLab;
    ctx.Game.time = 200;
    const [task] = ctx.pro.generatorBoostResTask({XUHO2: 1500}, sourceRoom, {requireFullT3: true});
    const creep = makeCreep(ctx, sourceRoom, [{taskName: "continueWork"}, task],
        Array.from({length: 50}, () => ({type: "work", hits: 100})));

    ctx.Creep.prototype.boostCreepBodyPart.call(creep);
    assert.equal(boostLab.lastBoostCount, 50, "the final boost intent covers all 50 parts");
    assert.deepEqual(creep.dispatched, [], "an accepted intent must not immediately continue");
    assert.equal(creep.lastTask(), task, "strict boost remains on the task stack for verification");

    ctx.Game.time = 201;
    for (let i = 0; i < creep.body.length - 1; i++) creep.body[i].boost = "XUHO2";
    ctx.Creep.prototype.boostCreepBodyPart.call(creep);
    assert.deepEqual(creep.dispatched, [], "49/50 correctly boosted parts is not completion");
    assert.equal(creep.memory.tasks.some(entry => entry.taskName === "continueWork"), false,
        "an incomplete final boost cannot expose the next mission task");

    // Independent success case: when the intent's next-tick body update is
    // complete, it pops and dispatches the successor exactly once.
    boostLab._used = false;
    const [verifiedTask] = ctx.pro.generatorBoostResTask({XUHO2: 1500}, sourceRoom,
        {requireFullT3: true});
    const verified = makeCreep(ctx, sourceRoom, [{taskName: "continueWork"}, verifiedTask],
        Array.from({length: 50}, () => ({type: "work", hits: 100})));
    ctx.Game.time = 300;
    ctx.Creep.prototype.boostCreepBodyPart.call(verified);
    assert.deepEqual(verified.dispatched, [], "accepted boost intent does not continue in its own tick");
    for (const part of verified.body) part.boost = "XUHO2";
    ctx.Game.time = 301;
    ctx.Creep.prototype.boostCreepBodyPart.call(verified);
    assert.deepEqual(verified.dispatched, ["continueWork"],
        "continuation happens once, only after all 50 parts show T3 boosts");
    assert.equal(verified.memory.tasks.includes(verifiedTask), false, "verified boost task is popped");
}

function makeOperatorRoom(ctx) {
    const labA = {
        id: "lab-UHO2",
        pos: {roomName: "HOME", x: 10, y: 10},
        store: store({energy: 0}),
        getLabReactionCnt() { return 0; },
    };
    const labB = {
        id: "lab-XUHO2",
        pos: {roomName: "HOME", x: 11, y: 10},
        store: store({energy: 0}),
        getLabReactionCnt() { return 0; },
    };
    const storage = {
        id: "storage",
        pos: {roomName: "HOME", x: 20, y: 20},
        store: store({UHO2: 100, XUHO2: 100}),
    };
    const terminal = {
        id: "terminal",
        pos: {roomName: "HOME", x: 21, y: 20},
        store: store({UHO2: 300, XUHO2: 1000}),
    };
    Object.assign(ctx.__objects, {
        [labA.id]: labA,
        [labB.id]: labB,
    });
    return {
        name: "HOME",
        level: 8,
        hashCode() { return 0; },
        storage,
        terminal,
        memory: {stationLab: {boostLabMap: {UHO2: [labA.id], XUHO2: [labB.id]}}},
        _boost_need: [{UHO2: 900}, {XUHO2: 900}], // queued-first order intentionally differs
        _boost_waiting: new Set(["XUHO2"]),
    };
}

// On a shard3 off-phase tick, carrier dispatch must force a fresh demand
// calculation, choose the currently waiting mineral over queued demand, and
// return one matched LIFO fill/carry pair bounded by carrier capacity.
{
    const ctx = makeHarness();
    const room = makeOperatorRoom(ctx);
    room._boost_need = [];
    const activeBoostTask = {taskName: "boostCreepBodyPart", data: {XUHO2: 900}};
    const waitingCreep = {
        room,
        spawning: false,
        memory: {tasks: [activeBoostTask]},
        lastTask() { return this.memory.tasks[this.memory.tasks.length - 1]; },
    };
    ctx.Creep.prototype.registerBoostCreep.call(waitingCreep);
    assert.deepEqual([...room._boost_waiting], ["XUHO2"],
        "active boost registration records its current mineral in the per-tick waiting Set");
    // Include another registered queue entry ahead of the active job so task
    // enumeration alone would incorrectly choose UHO2.
    room._boost_need = [{UHO2: 900}, {XUHO2: 900}];
    ctx.Game.shard.name = "shard3";
    ctx.Game.time = 101; // (time + hashCode) % 3 !== 0
    const tasks = ctx.pro.generatorOperatorBoostTask(room, 400);

    assert.equal(room._boost_requires.XUHO2, 500,
        "off-phase carrier dispatch recomputes demand from registered boost jobs");
    assert.equal(tasks.length, 2, "one dispatch returns exactly one matched task pair");
    assert.equal(tasks[0].taskName, "fillRes", "LIFO stack stores lab fill before source carry");
    assert.equal(tasks[1].taskName, "carryRes");
    assert.equal(tasks[0].id, "lab-XUHO2", "the active waiting mineral outranks queued UHO2");
    assert.equal(tasks[1].id, "terminal", "dispatch uses the larger terminal stock for XUHO2");
    for (const task of tasks) {
        assert.equal(task.resType, "XUHO2", "both tasks must refer to the same waiting mineral");
        assert.equal(task.resCount, 400, "mineral transfer is bounded by the supplied capacity");
    }

    // A later tick can draw the other queued compound from storage when that
    // is the larger stock, preserving the same one-pair contract.
    room._boost_waiting = new Set(["UHO2"]);
    room.storage.store.UHO2 = 800;
    room.terminal.store.UHO2 = 700;
    ctx.Game.time = 102;
    const storageTasks = ctx.pro.generatorOperatorBoostTask(room, 250);
    assert.equal(storageTasks.length, 2);
    assert.equal(storageTasks[0].taskName, "fillRes");
    assert.equal(storageTasks[1].taskName, "carryRes");
    assert.equal(storageTasks[0].id, "lab-UHO2");
    assert.equal(storageTasks[1].id, "storage", "storage remains a valid boost-stock source");
    assert.ok(storageTasks.every(task => task.resType === "UHO2" && task.resCount === 250));
}

console.log("boost-dispatch-regression: passed");
