// shard2 labs: react with sub-3000 reactant stock, keep refilling center labs
// during reaction, survive transient shortages/full output labs, and precharge
// idle lab energy for quick boosts.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const labSrc = fs.readFileSync(path.join(root, "modules/station_lab.js"), "utf8");
const highSrc = fs.readFileSync(path.join(root, "modules/strategy_highLevel.js"), "utf8");

const OK = 0;
const ERR_FULL = -8;
const ERR_NOT_ENOUGH_RESOURCES = -6;
const ERR_TIRED = -11;

function makeStore(initial = {}) {
    return {
        ...initial,
        getUsedCapacity(res) { return res === undefined ? Object.values(this).filter(v => typeof v === "number").reduce((a,b)=>a+b,0) : (this[res] || 0); },
        getFreeCapacity(res) {
            if (res === undefined) return 100000;
            if (res === "energy") return Math.max(0, 2000 - (this.energy || 0));
            return Math.max(0, 3000 - (this[res] || 0));
        },
    };
}

function load() {
    const ctx = {
        console,
        Creep: function () {},
        Room: function () {},
        RoomPosition: function () {},
        Memory: { rooms: {}, creeps: {} },
        Game: { time: 1, shard: { name: "shard2" }, rooms: {}, creeps: {},
            cpu: { bucket: 10000, limit: 250, getUsed: () => 0 },
            getObjectById: id => (ctx.__objs && ctx.__objs[id]) || null },
        REACTIONS: { U: { L: "UL" }, L: { U: "UL" }, Z: { K: "ZK" }, K: { Z: "ZK" },
            ZK: { UL: "G" }, UL: { ZK: "G" }, G: { H: "GH" }, H: { G: "GH" } },
        REACTION_TIME: { UL: 5, ZK: 5, G: 5, GH: 10 },
        BOOSTS: {}, BOOST_RES: {}, LAB_REACTIONS: {},
        LAB_REACTIONS_AMOUNT: undefined,
        _: { keys: o => Object.keys(o || {}), values: o => Object.keys(o || {}).map(k => o[k]) },
        UtilsTask: { task: (target, taskName, regFun, data) =>
            ({taskName, id:target && target.id, target, regFun, ...(data || {})}),
             taskData: () => ({}) },
        Utils: {}, HelperVisual: {},
        HelperError: { catchError: fn => fn() },
        __objs: {},
    };
    for (const k of ["RESOURCE_ENERGY","RESOURCE_POWER","RESOURCE_OPS","WORK","CARRY","MOVE",
        "ATTACK","HEAL","RANGED_ATTACK","TOUGH","CLAIM","STRUCTURE_LAB","STRUCTURE_CONTAINER",
        "STRUCTURE_EXTENSION","STRUCTURE_STORAGE","STRUCTURE_TERMINAL","STRUCTURE_SPAWN",
        "STRUCTURE_TOWER","STRUCTURE_LINK","STRUCTURE_FACTORY","STRUCTURE_NUKER",
        "STRUCTURE_OBSERVER","STRUCTURE_POWER_SPAWN","STRUCTURE_EXTRACTOR","STRUCTURE_RAMPART",
        "STRUCTURE_WALL","FIND_STRUCTURES","FIND_MY_STRUCTURES","FIND_CREEPS","FIND_MY_CREEPS",
        "FIND_DROPPED_RESOURCES","FIND_MINERALS","FIND_TOMBSTONES","LOOK_STRUCTURES",
        "LOOK_CREEPS","LOOK_RESOURCES"]) ctx[k] = k;
    ctx.RESOURCE_ENERGY = "energy";
    ctx.OK = OK;
    ctx.ERR_FULL = ERR_FULL;
    ctx.ERR_NOT_ENOUGH_RESOURCES = ERR_NOT_ENOUGH_RESOURCES;
    ctx.ERR_TIRED = ERR_TIRED;
    ctx.ERR_NOT_IN_RANGE = -9;
    ctx.global = ctx;
    vm.runInNewContext(labSrc, ctx, { filename: "station_lab.js" });
    ctx.LAB_REACTIONS_KEYS = Object.keys(ctx.LAB_REACTIONS);
    ctx.BOOST_RES_HOLD = { UL: 9000, ZK: 6000, G: 6000, GH: 18000 };
    ctx.StationLab.checkLabs = () => true;
    ctx.StationLab.checkBoostLabsNeed = () => {};
    return ctx;
}

function fakeLab(id, store = {}, opts = {}) {
    const s = makeStore(store);
    s.getLabReactionResType = () => {
        for (const k of Object.keys(s)) {
            if (!["energy"].includes(k) && typeof s[k] === "number" && typeof s[k] !== "function") return k;
        }
        return undefined;
    };
    s.getLabReactionCnt = () => {
        const k = s.getLabReactionResType();
        return k ? s[k] || 0 : (s.energy || 0);
    };
    const lab = {
        id, store: s, cooldown: opts.cooldown || 0,
        calls: [],
        runReaction(l1, l2) {
            this.calls.push(ctxRef.Game.time);
            if (opts.result !== undefined) {
                return typeof opts.result === "function" ? opts.result(this) : opts.result;
            }
            return OK;
        },
    };
    return lab;
}
let ctxRef;

function makeRoom(store = {}, storage = {}, terminal = {}) {
    const center0 = fakeLab("L0", store.center0 || {});
    const center1 = fakeLab("L1", store.center1 || {});
    const otherLabs = [fakeLab("L2", store.L2 || {}), fakeLab("L3", store.L3 || {})];
    const labs = [center0, center1, ...otherLabs];
    const room = {
        name: "E41S29", level: 8, hashCode: () => 1,
        storage: { id: "storage", store: makeStore(storage) },
        terminal: { id: "terminal", store: makeStore(terminal) },
        lab: labs,
        memory: { stationLab: {
            centerLabs: ["L0", "L1"], otherLabs: ["L2", "L3"], boostLabMap: {},
        } },
        creeps: () => [],
    };
    ctxRef.__objs = Object.fromEntries(labs.map(l => [l.id, l]));
    return {room, center0, center1, otherLabs, labs};
}

// 1. shard2 needReaction accepts reactants below 3000 and checks every tick.
{
    const ctx = load(); ctxRef = ctx;
    ctx.Game.shard.name = "shard2"; ctx.Game.time = 100;
    const {room} = makeRoom({}, {U: 2804, L: 3000, G: 100});
    const first = ctx.StationLab.needReaction(room);
    assert.equal(first, "UL", "sub-3000 reactants (U=2804) still start a reaction");
    delete room.memory.stationLab.reacting;
    room.storage.store.U = 0; room.storage.store.L = 0;
    room.storage.store.Z = 1000; room.storage.store.K = 1000;
    ctx.Game.time = 101;
    assert.equal(ctx.StationLab.needReaction(room), "ZK",
        "shard2 re-checks on the very next tick instead of waiting 30 ticks");
    // Negative control: one reactant below one batch (5) cannot start.
    delete room.memory.stationLab.reacting;
    room.storage.store.Z = 4;
    ctx.Game.time = 102;
    assert.equal(ctx.StationLab.needReaction(room), undefined, "reactant below one batch is rejected");
    // shard3 keeps its 30-tick gate.
    const ctx3 = load(); ctxRef = ctx3;
    ctx3.Game.shard.name = "shard3"; ctx3.Game.time = 100;
    const r3 = makeRoom({}, {U: 3000, L: 3000}).room;
    assert.equal(ctx3.StationLab.needReaction(r3), "UL");
    delete r3.memory.stationLab.reacting;
    r3.storage.store.U = 0; r3.storage.store.L = 0;
    r3.storage.store.Z = 1000; r3.storage.store.K = 1000;
    ctx3.Game.time = 101;
    assert.equal(ctx3.StationLab.needReaction(r3), undefined, "shard3 still waits 30 ticks between scans");
    assert.equal(ctx3.StationLab.generatorFillLabEnergyTask(r3, 600).length, 0,
        "proactive lab energy fill stays shard2-only (shard3 CPU baseline)");
    const r3b = makeRoom({center0:{U:100}, center1:{L:100}}, {U:1000, L:1000}).room;
    r3b.memory.stationLab.stat = "reacting";
    r3b.memory.stationLab.reacting = "UL";
    assert.equal(ctx3.StationLab.generatorFillReactionTask(r3b, 600).length, 0,
        "shard3 keeps fill-only center supply (no reacting-phase refill)");
    ctx3.Game.shard.name = "shard2";
    assert.equal(ctx3.StationLab.generatorFillReactionTask(r3b, 600).length, 1,
        "shard2 refills center labs throughout reacting");
}

// 2. fill state starts reacting as soon as both centers have one batch, not 3000.
{
    const ctx = load(); ctxRef = ctx;
    const {room, center0, center1, otherLabs} = makeRoom({
        center0: {U: 5}, center1: {L: 5},
    }, {U: 1000, L: 1000});
    room.memory.stationLab.stat = "fill";
    room.memory.stationLab.reacting = "UL";
    ctx.Game.time = 5;
    ctx.StationLab.exec(room);
    assert.equal(room.memory.stationLab.stat, "reacting", "5+5 is enough to start reacting");
    assert.equal(otherLabs[0].calls.length, 1, "reaction runs in the same tick once both centers have stock");
}

// 3. generatorFillReactionTask fills center labs with stock-capped amounts,
// alternates to the emptier center, and also refills while reacting.
{
    const ctx = load(); ctxRef = ctx;
    const {room, center0, center1} = makeRoom({
        center0: {U: 100}, center1: {L: 0},
    }, {U: 2800, L: 200});
    room.memory.stationLab.stat = "reacting";
    room.memory.stationLab.reacting = "UL";
    const task = ctx.StationLab.generatorFillReactionTask(room, 600)[0];
    assert.equal(task.id, "L1", "emptier center lab is filled first");
    assert.equal(task.resType, "L");
    assert.equal(task.resCount, 200, "resCount is capped by actual stock (not 3000)");
    // During fill state the same generator works too.
    room.memory.stationLab.stat = "fill";
    center0.store.U = 250;
    center1.store.L = 100;
    assert.equal(ctx.StationLab.generatorFillReactionTask(room, 600)[0].id, "L1",
        "lower-stock center keeps priority while filling");
    // Pending carrier fill is subtracted so another carrier does not duplicate it.
    center0.store.U = 250;
    center1.store.L = 100;
    room.creeps = () => [{memory:{tasks:[{taskName:"fillRes", id:"L1", resType:"L", resCount:200}]}}];
    const next = ctx.StationLab.generatorFillReactionTask(room, 600)[0];
    assert.equal(next.id, "L0", "pending in-flight fill moves the next task to the other center");
}

// 4. Center labs draining while storage/terminal still has stock keeps the
// reaction state waiting for refill; only truly empty stock clears it.
{
    const ctx = load(); ctxRef = ctx;
    const {room, otherLabs} = makeRoom({}, {U: 1000, L: 1000});
    otherLabs[0].runReaction = () => ERR_NOT_ENOUGH_RESOURCES;
    otherLabs[1].runReaction = () => ERR_NOT_ENOUGH_RESOURCES;
    room.memory.stationLab.stat = "reacting";
    room.memory.stationLab.reacting = "UL";
    ctx.Game.time = 10;
    ctx.StationLab.exec(room);
    assert.equal(room.memory.stationLab.stat, "reacting", "transient center dry-up waits for carrier refill");
    assert.equal(room.memory.stationLab.reacting, "UL");
    room.storage.store.U = 0;
    room.storage.store.L = 0;
    ctx.Game.time = 11;
    ctx.StationLab.exec(room);
    assert.equal(room.memory.stationLab.stat, "clear", "no reactants anywhere clears the completed reaction");
    assert.equal(room.memory.stationLab.reacting, undefined);
}

// 5. One full output lab must not abort the reaction; all full starts clear/drain.
{
    const ctx = load(); ctxRef = ctx;
    const {room, otherLabs} = makeRoom({center0:{U:100}, center1:{L:100}}, {});
    room.memory.stationLab.stat = "reacting";
    room.memory.stationLab.reacting = "UL";
    otherLabs[0].runReaction = () => { otherLabs[0].calls.push(ctx.Game.time); return ERR_FULL; };
    otherLabs[1].runReaction = () => { otherLabs[1].calls.push(ctx.Game.time); return OK; };
    ctx.Game.time = 20;
    ctx.StationLab.exec(room);
    assert.equal(room.memory.stationLab.stat, "reacting", "a full output lab does not stop other output labs");
    assert.equal(otherLabs[1].calls.length, 1, "remaining output lab still reacts");
    otherLabs[1].runReaction = () => { otherLabs[1].calls.push(ctx.Game.time); return ERR_FULL; };
    ctx.Game.time = 21;
    ctx.StationLab.exec(room);
    assert.equal(room.memory.stationLab.stat, "clear", "all output labs full -> clear to drain products");
    assert.equal(room.memory.stationLab.reacting, undefined);
}

// 6. Idle labs are precharged with energy above the storage reserve.
{
    const ctx = load(); ctxRef = ctx;
    const {room, center0, center1, otherLabs} = makeRoom({
        center0: {energy: 0}, center1: {energy: 500}, L2: {energy: 2000}, L3: {energy: 2000},
    }, {energy: 50000});
    const task = ctx.StationLab.generatorFillLabEnergyTask(room, 600)[0];
    assert.equal(task.id, "L0", "lowest-energy lab is filled first");
    assert.equal(task.resType, "energy");
    assert.equal(task.resCount, 600, "energy task respects carrier capacity");
    room.storage.store.energy = 15000;
    assert.equal(ctx.StationLab.generatorFillLabEnergyTask(room, 600).length, 0,
        "energy reserve keeps hive/defense supply safe");
    assert.ok(highSrc.includes("generatorFillLabEnergyTask"),
        "carrierOperatorBoost must dispatch proactive lab energy fill");
    assert.ok(highSrc.includes("generatorFillReactionTask(room,"),
        "carrierOperatorBoost passes carrier capacity to reaction refill");
}

console.log("lab reaction refill checks passed");
