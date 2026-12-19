const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function loadModule(relPath, sandbox) {
    const full = path.join(__dirname, "..", relPath);
    vm.runInNewContext(fs.readFileSync(full, "utf8"), sandbox, { filename: relPath });
}

function unit(id, spec, opts = {}) {
    const body = [];
    for (const [type, count, boost] of spec) {
        for (let i = 0; i < count; i++) body.push(boost ? { type, hits: 100, boost } : { type, hits: 100 });
    }
    return {
        id,
        body,
        hits: body.length * 100,
        hitsMax: body.length * 100,
        ticksToLive: opts.ttl != null ? opts.ttl : 1300,
        owner: { username: "Invader" },
        pos: opts.pos || { x: 25, y: 25, roomName: "E52S26", getRangeTo(o) { const p = o.pos || o; return Math.max(Math.abs(this.x - p.x), Math.abs(this.y - p.y)); } },
    };
}

const R0 = [["tough", 2], ["move", 4], ["ranged_attack", 3], ["move", 1]];
const R1 = [["tough", 2, "GO"], ["move", 4], ["ranged_attack", 3, "KO"], ["move", 1]];
const R3 = [["tough", 2, "XGHO2"], ["move", 4], ["ranged_attack", 3, "XKHO2"], ["move", 1]];
const H0 = [["move", 4], ["heal", 5], ["move", 1]];
const H1 = [["move", 4], ["heal", 5, "LO"], ["move", 1]];
const H3 = [["move", 4], ["heal", 5, "XLHO2"], ["move", 1]];
const Y0 = [["tough", 2], ["move", 4], ["work", 1], ["attack", 1], ["ranged_attack", 1], ["move", 1]];
const Y1 = [["tough", 2, "GO"], ["move", 4], ["work", 1, "ZH"], ["attack", 1, "UH"], ["ranged_attack", 1, "KO"], ["move", 1]];
const Y3 = [["tough", 2, "XGHO2"], ["move", 4], ["work", 1, "XZH2O"], ["attack", 1, "XUH2O"], ["ranged_attack", 1, "XKHO2"], ["move", 1]];

const sandbox = {
    console, Math, Number, Array, Object, String, Boolean, Set, Map, Infinity, JSON, Date, isFinite,
    OK: 0,
    MOVE: "move", WORK: "work", CARRY: "carry", ATTACK: "attack",
    RANGED_ATTACK: "ranged_attack", HEAL: "heal", TOUGH: "tough", CLAIM: "claim",
    RESOURCE_ENERGY: "energy",
    STRUCTURE_TOWER: "tower", STRUCTURE_RAMPART: "rampart", STRUCTURE_INVADER_CORE: "invaderCore", STRUCTURE_KEEPER_LAIR: "keeperLair",
    FIND_HOSTILE_CREEPS: 103, FIND_HOSTILE_STRUCTURES: 112, FIND_MY_CREEPS: 101,
    BODYPART_COST: { move: 50, work: 100, attack: 80, carry: 50, heal: 250, ranged_attack: 150, tough: 10, claim: 600 },
    BOOSTS: {
        tough: { GO: { damage: 0.7 }, GHO2: { damage: 0.5 }, XGHO2: { damage: 0.3 } },
        attack: { UH: { attack: 2 }, UH2O: { attack: 3 }, XUH2O: { attack: 4 } },
        ranged_attack: { KO: { rangedAttack: 2 }, KHO2: { rangedAttack: 3 }, XKHO2: { rangedAttack: 4 } },
        heal: { LO: { heal: 2 }, LHO2: { heal: 3 }, XLHO2: { heal: 4 } },
        work: { ZH: { dismantle: 2 }, XZH2O: { dismantle: 4 } },
    },
    Game: {
        time: 1000, shard: { name: "shard2" }, rooms: {}, creeps: {},
        map: { getRoomLinearDistance: () => 1, findRoute: () => [{ room: "E52S26" }] },
    },
    Memory: { rooms: {}, creeps: {}, outerInvaderHistory: [] },
    UtilsTask: { taskData: (taskName, init, extra) => Object.assign({ taskName }, extra || {}) },
    StationLab: {
        boostAble: () => true,
        generatorBoostResTask: (data, room, opts) => {
            sandbox._lastBoost = { data, room, opts };
            return [{ taskName: "boostCreepBodyPart", data }];
        },
    },
    StationHive: {
        trySpawn: (home, origin, body, role, tasks) => {
            sandbox._spawned = { home, origin, body, role, tasks };
            const name = "norm_def_1";
            sandbox.Game.creeps[name] = {
                name,
                room: { name: home.name },
                body: body.map(t => ({ type: t, hits: 100 })),
                hits: body.length * 100,
                hitsMax: body.length * 100,
                memory: { tasks: tasks.slice() },
                headTask() { return this.memory.tasks[this.memory.tasks.length - 1]; },
                popTask() { this.memory.tasks.pop(); return this; },
                addTask(t) { this.memory.tasks.push(...(Array.isArray(t) ? t : [t])); return this; },
                getActiveBodyparts(t) { return this.body.filter(p => p.type === t && p.hits > 0).length; },
            };
            return name;
        },
    },
    global: null,
};
sandbox.Creep = function () {};
sandbox.Creep.prototype = {};
sandbox.RoomPosition = function (x, y, roomName) { return { x, y, roomName }; };
sandbox.global = sandbox;

vm.runInNewContext("Array.prototype.head = function(){return this[0];};", sandbox);
loadModule("modules/strategy_outerInvaderPlan.js", sandbox);
loadModule("modules/strategy_outerInvaderDefense.js", sandbox);

const P = sandbox.OuterInvaderPlan;
const D = sandbox.OuterInvaderDefense;

const expectPlan = (label, units, cap, key, boostJson) => {
    const profs = units.map(u => P.profile(u));
    const plan = P.choose(profs, cap);
    assert(plan, `${label}: expected plan ${key}, got null`);
    assert.strictEqual(plan.key, key, `${label}: expected ${key}, got ${plan.key}`);
    assert.strictEqual(JSON.stringify(plan.boostRes || null), boostJson, `${label}: boostRes mismatch`);
    return plan;
};

// 1. General squad coverage matrix (all verified on vlab)
expectPlan("Y1+2H3",      [unit("y1", Y1), unit("h1", H3), unit("h2", H3)], 12900, "general-melee-unboosted", "null");
expectPlan("Y3+4H3",      [unit("y1", Y3), unit("h1", H3), unit("h2", H3), unit("h3", H3), unit("h4", H3)], 12900, "general-melee-unboosted", "null");
expectPlan("2R0+2H0",     [unit("r1", R0), unit("r2", R0), unit("h1", H0), unit("h2", H0)], 12900, "general-ranged-unboosted", "null");
expectPlan("Y0+R0+3H0",   [unit("y1", Y0), unit("r1", R0), unit("h1", H0), unit("h2", H0), unit("h3", H0)], 12900, "general-ranged-unboosted", "null");
expectPlan("2R3",         [unit("r1", R3), unit("r2", R3)], 12900, "general-ranged-ko", '{"KO":600}');
expectPlan("R0+H3",       [unit("r1", R0), unit("h1", H3)], 12900, "general-ranged-ko", '{"KO":600}');
expectPlan("2R1+3H1",     [unit("r1", R1), unit("r2", R1), unit("h1", H1), unit("h2", H1), unit("h3", H1)], 12900, "general-ranged-kho2", '{"KHO2":600}');
expectPlan("Y1+R1+3H1",   [unit("y1", Y1), unit("r1", R1), unit("h1", H1), unit("h2", H1), unit("h3", H1)], 12900, "general-ranged-kho2", '{"KHO2":600}');
expectPlan("2R0+2H1+H3",  [unit("r1", R0), unit("r2", R0), unit("h1", H1), unit("h2", H1), unit("h3", H3)], 12900, "general-ranged-kho2", '{"KHO2":600}');
expectPlan("2R0+H0+2H3",  [unit("r1", R0), unit("r2", R0), unit("h0", H0), unit("h1", H3), unit("h2", H3)], 12900, "general-ranged-xkho2", '{"XKHO2":600}');
expectPlan("2R3+3H3",     [unit("r1", R3), unit("r2", R3), unit("h1", H3), unit("h2", H3), unit("h3", H3)], 12900, "general-ranged-xkho2-lho2", '{"XKHO2":600,"LHO2":150}');
expectPlan("Y3+R3+3H3",   [unit("y1", Y3), unit("r1", R3), unit("h1", H3), unit("h2", H3), unit("h3", H3)], 12900, "general-ranged-xkho2-xlho2", '{"XKHO2":660,"XLHO2":90}');

// 2. Low energy capacity -> null (wait for natural death)
assert.strictEqual(P.choose([unit("r1", R3), unit("r2", R3)].map(u => P.profile(u)), 5300), null);

// 3. Dispatch holds when boost mineral unavailable, spawns with directRecycle when available
function setupDispatch(boostAble) {
    sandbox.Memory = { rooms: { E52S26: { stationSources: { s1: { id: "s1", roomName: "E52S26", pathTime: 60, pathOriginRoom: "E52S25" } } }, E52S25: {} }, creeps: {}, outerInvaderHistory: [] };
    sandbox.Game.creeps = {};
    sandbox.Game.rooms = {};
    delete sandbox.Game._outerInvaderDefenseIntel;
    sandbox._spawned = null;
    sandbox._lastBoost = null;
    sandbox.StationLab.boostAble = () => boostAble;
    const invs = [unit("r1", R0, { ttl: 1200 }), unit("h1", H3, { ttl: 1200 })];
    const room = {
        name: "E52S26",
        getHostileCreeps: () => invs,
        find: () => [],
    };
    const home = {
        name: "E52S25",
        energyCapacityAvailable: 12900,
        energyAvailable: 12900,
        getEnergyCapacityAvailable: () => 12900,
    };
    sandbox.Game.rooms = { E52S26: room, E52S25: home };
    return { room, home };
}

{
    const { room, home } = setupDispatch(false);
    const res = D.dispatch("E52S26", home, room, (d, extra) => [Object.assign({ taskName: "outerDefense", roomName: "E52S26" }, extra)]);
    assert.strictEqual(res.handled, true);
    assert.strictEqual(sandbox._spawned, null, "Must NOT spawn boosted counter when boost mineral unavailable");
    assert.strictEqual(sandbox.Memory.outerInvaderHistory[0].holdReason, "insufficient-boost");
}

{
    const { room, home } = setupDispatch(true);
    const res = D.dispatch("E52S26", home, room, (d, extra) => [Object.assign({ taskName: "outerDefense", roomName: "E52S26" }, extra)]);
    assert.strictEqual(res.name, "norm_def_1");
    assert.strictEqual(sandbox._lastBoost.opts, undefined, "Must NOT pass requireFullT3");
    const c = sandbox.Game.creeps.norm_def_1;
    assert.strictEqual(c.memory.directRecycle, true);
    assert.strictEqual(JSON.stringify(c.memory.requiredBoostRes), '{"KO":600}');
    assert.strictEqual(c.headTask().taskName, "boostCreepBodyPart");
}

// 4. Boosted defender immediately recycles when cleared (does NOT garrison!) and when boost incomplete
{
    const emptyRoom = { name: "E52S26", getHostileCreeps: () => [], find: () => [] };
    sandbox.Game.rooms = { E52S26: emptyRoom };
    sandbox.Memory.rooms.E52S26 = {
        outerInvaderOperation: { id: "op1", names: ["b1"], roster: ["r1"], until: 2000, choice: { plan: { key: "general-ranged-ko" } } },
        outerInvaderIntel: { at: 1000, units: [], mixed: false, unknown: false },
    };
    const cleared = {
        name: "b1",
        room: emptyRoom,
        body: Array.from({ length: 20 }, () => ({ type: "ranged_attack", hits: 100, boost: "KO" })),
        hits: 2000, hitsMax: 2000,
        memory: { directRecycle: true, requiredBoostRes: { KO: 600 }, tasks: [{ taskName: "outerDefense", roomName: "E52S26", outerInvaderOrder: { id: "op1", size: 1 } }] },
        headTask() { return this.memory.tasks[this.memory.tasks.length - 1]; },
        popTask() { this.memory.tasks.pop(); return this; },
        addTask(t) { this.memory.tasks.push(...(Array.isArray(t) ? t : [t])); return this; },
        getActiveBodyparts() { return 20; },
    };
    sandbox.Game.creeps = { b1: cleared };
    D.run(cleared, cleared.headTask());
    assert.strictEqual(cleared.headTask().taskName, "recycleCreep", "Boosted defender must immediately recycle after clearing");
}

// 5. Incomplete boost before engagement -> abort & directRecycle
{
    const activeRoom = { name: "E52S26", getHostileCreeps: () => [unit("r1", R0, { ttl: 1200 }), unit("h1", H3, { ttl: 1200 })], find: () => [] };
    sandbox.Game.rooms = { E52S26: activeRoom };
    sandbox.Memory.rooms.E52S26 = {
        outerInvaderOperation: { id: "op2", names: ["b2"], roster: ["r1", "h1"], until: 2200, choice: { plan: { key: "general-ranged-ko", kind: "ranged" } } },
        outerInvaderIntel: { at: 1000, units: [], mixed: false, unknown: false },
    };
    const halfBoost = {
        name: "b2",
        room: activeRoom,
        body: Array.from({ length: 10 }, () => ({ type: "ranged_attack", hits: 100, boost: "KO" })),
        hits: 1000, hitsMax: 1000,
        memory: { directRecycle: true, requiredBoostRes: { KO: 600 }, tasks: [{ taskName: "outerDefense", roomName: "E52S26", outerInvaderOrder: { id: "op2", size: 1 } }] },
        headTask() { return this.memory.tasks[this.memory.tasks.length - 1]; },
        popTask() { this.memory.tasks.pop(); return this; },
        addTask(t) { this.memory.tasks.push(...(Array.isArray(t) ? t : [t])); return this; },
        getActiveBodyparts() { return 10; },
    };
    sandbox.Game.creeps = { b2: halfBoost };
    D.run(halfBoost, halfBoost.headTask());
    assert.strictEqual(halfBoost.headTask().taskName, "recycleCreep", "Incomplete boost must abort to directRecycle");
    assert.strictEqual(sandbox.Memory.rooms.E52S26.outerInvaderOperation.result, "boost-incomplete");

    // On boostDoneTime === Game.time, must NOT falsely trigger boost-incomplete
    const justBoosted = {
        name: "b3",
        room: activeRoom,
        body: Array.from({ length: 10 }, () => ({ type: "ranged_attack", hits: 100 })),
        hits: 1000, hitsMax: 1000,
        memory: { boostDoneTime: sandbox.Game.time, directRecycle: true, requiredBoostRes: { KO: 600 }, tasks: [{ taskName: "outerDefense", roomName: "E52S26", outerInvaderOrder: { id: "op3", size: 1 } }] },
        headTask() { return this.memory.tasks[this.memory.tasks.length - 1]; },
        popTask() { this.memory.tasks.pop(); return this; },
        addTask(t) { this.memory.tasks.push(...(Array.isArray(t) ? t : [t])); return this; },
        getActiveBodyparts() { return 10; },
    };
    sandbox.Memory.rooms.E52S26.outerInvaderOperation = { id: "op3", names: ["b3"], roster: ["r1", "h1"], until: 2200, choice: { plan: { key: "general-ranged-ko", kind: "ranged" } } };
    sandbox.Game.creeps = { b3: justBoosted };
    D.run(justBoosted, justBoosted.headTask());
    assert.notStrictEqual(sandbox.Memory.rooms.E52S26.outerInvaderOperation.result, "boost-incomplete", "Must NOT abort boost-incomplete on boostDoneTime tick");
}

// 6. shard2 RCL8 upgrade gate stays open when ticksToDowngrade == 190000; shard3 still waits for < 80000
{
    const upgCode = fs.readFileSync(path.join(__dirname, "..", "modules/station_upgrade.js"), "utf8");
    const spawnCalls = [];
    const mkUpgSandbox = (shardName, downgrade) => {
        const sb = {
            console, Math, Number, Array, Object, String, Boolean, Set, Map, Infinity, JSON, Date, isFinite,
            RESOURCE_ENERGY: "energy", STRUCTURE_CONTAINER: "container", STRUCTURE_LINK: "link",
            FIND_STRUCTURES: 107, WORK: "work", MOVE: "move", CARRY: "carry",
            WHO_AM_I: "an_w",
            Game: {
                time: 5000,
                shard: { name: shardName },
                gcl: { level: 20 },
                getObjectById: id => id === "c1" ? { id: "c1" } : null,
                creeps: {},
            },
            Memory: { rooms: { E58S26: { stationUpgrade: { creeps: [], container: "c1", spawnTime: 0 } } } },
            ManagerCreeps: { calcBodyPart: () => [] },
            StationHive: { trySpawn: () => {} },
            StationLab: { boostAbleLevel: () => -1 },
            UtilsTask: { task: () => ({}) },
            global: null,
        };
        sb.global = sb;
        sb.Creep = function () {}; sb.Creep.prototype = {};
        sb.Room = function () {}; sb.Room.prototype = {};
        vm.runInNewContext("Array.prototype.head = function(){return this[0];};", sb);
        vm.runInNewContext(upgCode, sb, { filename: "station_upgrade.js" });
        const room = {
            name: "E58S26", my: true, level: 8, energyAvailable: 12900,
            storage: { store: { energy: 150000 } },
            controller: { ticksToDowngrade: downgrade, progress: 0, progressTotal: 0 },
            extension: Array.from({ length: 60 }, () => ({})),
            memory: sb.Memory.rooms.E58S26,
            getEnergyCapacityAvailable: () => 12900,
            creeps: () => [],
            flags: () => [],
        };
        sb.StationUpgrade.trySpawnUpgrader = () => spawnCalls.push(shardName);
        return { sb, room };
    };
    const s2 = mkUpgSandbox("shard2", 190000);
    s2.sb.StationUpgrade.spawnUpgrader(s2.room);
    assert.strictEqual(spawnCalls.length, 1, "shard2 RCL8 must spawn 15W upgrader even at 190k ticksToDowngrade");

    const s3 = mkUpgSandbox("shard3", 190000);
    s3.sb.StationUpgrade.spawnUpgrader(s3.room);
    assert.strictEqual(spawnCalls.length, 1, "shard3 RCL8 must NOT spawn when ticksToDowngrade >= 80k");
}

console.log("outer-general-defense-and-rcl8.test.cjs PASSED");
