const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function loadModule(relPath, sandbox) {
    const full = path.join(__dirname, "..", relPath);
    const code = fs.readFileSync(full, "utf8");
    vm.runInNewContext(code, sandbox, { filename: relPath });
}

function makeBody(spec) {
    const out = [];
    for (const [type, count, boost] of spec) {
        for (let i = 0; i < count; i++) {
            const p = { type, hits: 100 };
            if (boost) p.boost = boost;
            out.push(p);
        }
    }
    return out;
}

function makePos(x, y, roomName = "E56S26") {
    return {
        x, y, roomName,
        getRangeTo(other) {
            const p = other.pos || other;
            return Math.max(Math.abs(x - p.x), Math.abs(y - p.y));
        },
        isNearTo(other) {
            return this.getRangeTo(other) <= 1;
        },
        isEqualTo(other) {
            const p = other.pos || other;
            return x === p.x && y === p.y && roomName === p.roomName;
        },
    };
}

function makeCreep(name, opts = {}) {
    const body = opts.body || makeBody([["ranged_attack", 20, "XKHO2"], ["heal", 5, null], ["move", 25, null]]);
    const tasks = opts.tasks ? opts.tasks.slice() : [{ taskName: "outerDefense", roomName: "E56S26", id: "s1", keeperInvaderRa: true }];
    const actions = { rangedAttack: [], heal: [], moveTo: [], goTo: [], pop: 0, add: [], exec: 0, say: [], recycled: 0, unboostQueued: 0 };
    const creep = {
        name,
        id: opts.id || name,
        room: opts.room || { name: "E56S26" },
        pos: opts.pos || makePos(38, 16, (opts.room && opts.room.name) || "E56S26"),
        body,
        hits: opts.hits != null ? opts.hits : body.length * 100,
        hitsMax: body.length * 100,
        ticksToLive: opts.ttl != null ? opts.ttl : 1245,
        owner: { username: opts.owner || "an_w" },
        memory: Object.assign({ role: "outerHarvestDefenser", homeRoom: "E58S26", tasks }, opts.memory || {}),
        _actions: actions,
        getActiveBodyparts(type) {
            return this.body.filter(p => p.type === type && p.hits > 0).length;
        },
        needUnBoost() {
            return this.body.filter(p => p.boost).length;
        },
        headTask() {
            return this.memory.tasks[this.memory.tasks.length - 1];
        },
        popTask() {
            this.memory.tasks.pop();
            actions.pop++;
            return this;
        },
        addTask(t) {
            const arr = Array.isArray(t) ? t : [t];
            this.memory.tasks.push(...arr);
            actions.add.push(...arr);
            return this;
        },
        execLastTask() {
            actions.exec++;
            return this;
        },
        mainRoom() {
            return opts.mainRoom || Game.rooms.E58S26;
        },
        say(msg) { actions.say.push(msg); },
        rangedAttack(t) { actions.rangedAttack.push(t.name || t.id); return 0; },
        heal(t) { actions.heal.push(t.name || t.id); return 0; },
        moveTo(t, o) { actions.moveTo.push({ target: t, opts: o }); return 0; },
        goTo(t) { actions.goTo.push(t); return 0; },
    };
    return creep;
}

const _ = {
    values: obj => Object.values(obj || {}),
    keys: obj => Object.keys(obj || {}),
    sum: arr => arr.reduce((a, b) => a + b, 0),
    min: arr => Math.min(...arr),
    max: arr => Math.max(...arr),
};

const sandbox = {
    console, Math, Number, Array, Object, String, Boolean, Set, Map, Infinity, JSON, Date, isFinite,
    _,
    OK: 0,
    ERR_NOT_IN_RANGE: -9,
    ERR_NO_BODYPART: -12,
    DISMANTLE_POWER: 50,
    RANGED_ATTACK_POWER: 10,
    ATTACK_POWER: 30,
    HEAL_POWER: 12,
    RANGED_HEAL_POWER: 4,
    MOVE: "move",
    WORK: "work",
    CARRY: "carry",
    ATTACK: "attack",
    RANGED_ATTACK: "ranged_attack",
    HEAL: "heal",
    TOUGH: "tough",
    CLAIM: "claim",
    RESOURCE_ENERGY: "energy",
    STRUCTURE_SPAWN: "spawn",
    STRUCTURE_TOWER: "tower",
    STRUCTURE_RAMPART: "rampart",
    STRUCTURE_INVADER_CORE: "invaderCore",
    STRUCTURE_KEEPER_LAIR: "keeperLair",
    STRUCTURE_CONTAINER: "container",
    STRUCTURE_ROAD: "road",
    FIND_HOSTILE_CREEPS: 103,
    FIND_HOSTILE_STRUCTURES: 112,
    FIND_MY_CREEPS: 101,
    FIND_STRUCTURES: 107,
    FIND_SOURCES: 105,
    FIND_MINERALS: 117,
    BODYPART_COST: { move: 50, work: 100, attack: 80, carry: 50, heal: 250, ranged_attack: 150, tough: 10, claim: 600 },
    BOOSTS: {
        ranged_attack: { KO: { rangedAttack: 2 }, KHO2: { rangedAttack: 3 }, XKHO2: { rangedAttack: 4 } },
        heal: { LO: { heal: 2 }, LHO2: { heal: 3 }, XLHO2: { heal: 4 } },
    },
    BOOST_RES: {
        damage: ["GO", "GHO2", "XGHO2"],
        heal: ["LO", "LHO2", "XLHO2"],
        rangedAttack: ["KO", "KHO2", "XKHO2"],
    },
    RoomPosition: function (x, y, roomName) { return makePos(x, y, roomName); },
    PathFinder: { CostMatrix: function () { return {}; } },
    Creep: function () {},
    Room: function () {},
    StructureSpawn: function () {},
    Structure: function () {},
    Memory: { rooms: {}, creeps: {} },
    Game: {
        time: 1000,
        shard: { name: "shard2" },
        rooms: {},
        creeps: {},
        map: { getRoomLinearDistance: () => 2 },
        getObjectById: () => null,
    },
    ManagerCreeps: {
        calcBodyPart(spec) {
            const out = [];
            for (const [part, count] of spec) for (let i = 0; i < count; i++) out.push(part);
            return out;
        },
    },
    UtilsTask: {
        taskData: (taskName, init, extra) => Object.assign({ taskName }, extra || {}),
        taskOutView: (id, roomName, x, y, taskName, init, ops) => Object.assign({ id, roomName, x, y, taskName }, ops || {}),
    },
    StationLab: {
        boostAble: () => true,
        generatorBoostResTask: (data, room, opts) => {
            sandbox._lastBoostArgs = { data, room, opts };
            return [{ taskName: "boostCreepBodyPart", data, requireFullT3: !!(opts && opts.requireFullT3) }];
        },
        generatorUnboostTask: () => [{ taskName: "UnboostCreepBodyPart" }],
    },
    StationHive: {
        trySpawn: (spawnRoom, origin, body, role, tasks) => {
            sandbox._spawned = { spawnRoom, origin, body, role, tasks };
            const name = "def_ra_1";
            const c = makeCreep(name, { body: body.map(t => ({ type: t, hits: 100 })), tasks });
            sandbox.Game.creeps[name] = c;
            return name;
        },
    },
    global: null,
};
sandbox.Creep.prototype = {};
sandbox.Room.prototype = {};
sandbox.global = sandbox;

vm.runInNewContext("Array.prototype.head = function(){return this[0];}; Array.prototype.sum = function(){return this.reduce((a,b)=>a+b,0);};", sandbox);
loadModule("modules/prototype_creep.js", sandbox);
// Wait — station_sources.js exports StationSources onto global.
loadModule("modules/station_sources.js", sandbox);

const SS = sandbox.StationSources;
const Game = sandbox.Game;
const Memory = sandbox.Memory;

// --- Fixture: exact live E56S26 5-man Invader squad ---
function makeE56Squad(ttl = 875) {
    return [
        makeCreep("r1", { owner: "Invader", pos: makePos(42, 13), ttl, body: makeBody([["tough", 2], ["move", 4], ["ranged_attack", 3], ["move", 1]]) }),
        makeCreep("r2", { owner: "Invader", pos: makePos(43, 13), ttl, body: makeBody([["tough", 2], ["move", 4], ["ranged_attack", 3], ["move", 1]]) }),
        makeCreep("h0", { owner: "Invader", pos: makePos(41, 13), ttl, body: makeBody([["move", 4], ["heal", 5], ["move", 1]]) }),
        makeCreep("h1", { owner: "Invader", pos: makePos(41, 12), ttl, body: makeBody([["move", 4], ["heal", 5, "XLHO2"], ["move", 1]]) }),
        makeCreep("h2", { owner: "Invader", pos: makePos(41, 14), ttl, body: makeBody([["move", 4], ["heal", 5, "XLHO2"], ["move", 1]]) }),
    ];
}

function setupRooms(squad, opts = {}) {
    Memory.rooms = {
        E56S26: {
            outerLairCount: opts.lairs != null ? opts.lairs : 4,
            stationSources: { s1: { id: "s1", roomName: "E56S26", keeperTravelTime: opts.travel != null ? opts.travel : 110 } },
        },
        E58S26: {},
    };
    const structures = opts.structures || [];
    const spawnObj = {
        id: "sp1",
        structureType: "spawn",
        pos: makePos(20, 20, "E58S26"),
        recycleCreep(c) { c._actions.recycled++; return 0; },
    };
    const home = {
        name: "E58S26",
        energyCapacityAvailable: opts.cap != null ? opts.cap : 5600,
        getEnergyCapacityAvailable() { return this.energyCapacityAvailable; },
        storage: { pos: makePos(22, 22, "E58S26") },
        controller: { pos: makePos(25, 25, "E58S26") },
        spawn: Object.assign([spawnObj], { head: () => spawnObj }),
    };
    const target = {
        name: "E56S26",
        getHostileCreeps: () => squad,
        find(what) {
            if (what === sandbox.FIND_HOSTILE_CREEPS) return squad;
            if (what === sandbox.FIND_HOSTILE_STRUCTURES) return structures;
            if (what === sandbox.FIND_STRUCTURES) {
                return Array.from({ length: opts.lairs != null ? opts.lairs : 4 }, () => ({ structureType: "keeperLair" }));
            }
            return [];
        },
    };
    Game.rooms = { E58S26: home, E56S26: target };
    Game.creeps = {};
    sandbox.StationLab.boostAble = () => opts.boostAble !== false;
    sandbox._spawned = null;
    sandbox._lastBoostArgs = null;
    return { home, target, spawnObj };
}

// 1. keeperInvaderSquadPlan matches live 5-man squad at fresh TTL=1200 and rejects marginal/unsafe cases
{
    const { home, target } = setupRooms(makeE56Squad(1200));
    const plan = SS.keeperInvaderSquadPlan(target, home, Memory.rooms.E56S26.stationSources.s1);
    assert(plan, "Should plan XGHO2-shield 16RA(XKHO2) for live 5-man E56S26 squad at TTL=1200");
    assert.strictEqual(plan.body.length, 50);
    assert.strictEqual(plan.body.filter(p => p === "ranged_attack").length, 16);
    assert.strictEqual(plan.body.filter(p => p === "heal").length, 4);
    assert.strictEqual(plan.body.filter(p => p === "tough").length, 5);
    assert.strictEqual(plan.body.filter(p => p === "move").length, 25);
    assert.strictEqual(plan.body[0], "tough");
    assert.strictEqual(plan.body[5], "heal");
    assert.strictEqual(plan.body[9], "ranged_attack");
    assert.strictEqual(plan.body[25], "move");
    assert.strictEqual(JSON.stringify(plan.boostRes), JSON.stringify({ XGHO2: 150, XKHO2: 480 }));

    // Reject marginal/dying waves (150 + 50 + 110 + 30 + 600 = 940 required)
    const r612 = setupRooms(makeE56Squad(612));
    assert.strictEqual(SS.keeperInvaderSquadPlan(r612.target, r612.home, Memory.rooms.E56S26.stationSources.s1), null, "612t dying wave must NOT spawn");
    const r875 = setupRooms(makeE56Squad(875));
    assert.strictEqual(SS.keeperInvaderSquadPlan(r875.target, r875.home, Memory.rooms.E56S26.stationSources.s1), null, "875t marginal wave must NOT spawn");
    const rLow = setupRooms(makeE56Squad(500));
    assert.strictEqual(SS.keeperInvaderSquadPlan(rLow.target, rLow.home, Memory.rooms.E56S26.stationSources.s1), null);
    // expireAt from last vision caps TTL even if live/intel reports higher
    const rCap = setupRooms(makeE56Squad(1400));
    Memory.rooms.E56S26.outerInvaderSeen = { expireAt: Game.time + 600 };
    assert.strictEqual(SS.keeperInvaderSquadPlan(rCap.target, rCap.home, Memory.rooms.E56S26.stationSources.s1), null, "outerInvaderSeen.expireAt must cap TTL");
    // maxTravel across all sources (132 > 91 -> needs > 962t)
    const rMaxT = setupRooms(makeE56Squad(955));
    Memory.rooms.E56S26.stationSources.s2 = { id: "s2", roomName: "E56S26", keeperTravelTime: 132 };
    assert.strictEqual(SS.keeperInvaderSquadPlan(rMaxT.target, rMaxT.home, Memory.rooms.E56S26.stationSources.s1), null, "Must use maxTravel across sources");
    // Unknown TTL must NOT spawn blindly
    const rNoTtl = setupRooms(makeE56Squad(1400).map(u => Object.assign({}, u, { ticksToLive: undefined })));
    assert.strictEqual(SS.keeperInvaderSquadPlan(rNoTtl.target, rNoTtl.home, Memory.rooms.E56S26.stationSources.s1), null, "Unknown TTL must NOT spawn");

    // Reject when boost unavailable (never spawn unboosted 20RA)
    const rNoBoost = setupRooms(makeE56Squad(1400), { boostAble: false });
    assert.strictEqual(SS.keeperInvaderSquadPlan(rNoBoost.target, rNoBoost.home, Memory.rooms.E56S26.stationSources.s1), null);

    // Reject when cap < 5500
    const rLowCap = setupRooms(makeE56Squad(1400), { cap: 5300 });
    assert.strictEqual(SS.keeperInvaderSquadPlan(rLowCap.target, rLowCap.home, Memory.rooms.E56S26.stationSources.s1), null);

    // Reject non-Keeper room
    const rNormal = setupRooms(makeE56Squad(1400), { lairs: 0 });
    assert.strictEqual(SS.keeperInvaderSquadPlan(rNormal.target, rNormal.home, Memory.rooms.E56S26.stationSources.s1), null);

    // Reject tower / invaderCore
    const rTower = setupRooms(makeE56Squad(1400), { structures: [{ structureType: "tower" }] });
    assert.strictEqual(SS.keeperInvaderSquadPlan(rTower.target, rTower.home, Memory.rooms.E56S26.stationSources.s1), null);

    // Reject small 2-unit low-heal low-DPS wave (2 unboosted 3RA = 60 ranged/t < 180)
    const small = makeE56Squad(1400).slice(0, 2);
    const rSmall = setupRooms(small);
    assert.strictEqual(SS.keeperInvaderSquadPlan(rSmall.target, rSmall.home, Memory.rooms.E56S26.stationSources.s1), null);

    // Allow 2-unit T3 high-DPS wave (2 XKHO2 3RA rangers = 240 ranged/t >= 180)
    const t3Pair = [
        makeCreep("tr1", { owner: "Invader", pos: makePos(40, 12), ttl: 1200, body: makeBody([["tough", 2, "XGHO2"], ["move", 5], ["ranged_attack", 3, "XKHO2"]]) }),
        makeCreep("tr2", { owner: "Invader", pos: makePos(42, 13), ttl: 1200, body: makeBody([["tough", 2, "XGHO2"], ["move", 5], ["ranged_attack", 3, "XKHO2"]]) }),
    ];
    const rT3Pair = setupRooms(t3Pair);
    const t3Plan = SS.keeperInvaderSquadPlan(rT3Pair.target, rT3Pair.home, Memory.rooms.E56S26.stationSources.s1, "E56S26");
    assert(t3Plan, "2 T3 XKHO2 rangers (240 ranged/t) must trigger T3RA squad");
}

// 2. trySpawnOuterDefenser spawns 1 boosted squad without requireFullT3 and prevents double-spawn while boosting
{
    const { home } = setupRooms(makeE56Squad(1200));
    const name = SS.trySpawnOuterDefenser("E56S26", home, true);
    assert.strictEqual(name, "def_ra_1");
    assert(sandbox._spawned, "Should spawn keeperInvaderRa defender");
    assert.strictEqual(sandbox._lastBoostArgs.opts, undefined, "Must NOT pass requireFullT3 (HEAL/MOVE are unboosted!)");
    assert.strictEqual(Game.creeps[name].memory.keeperInvaderRa, true);
    assert.strictEqual(Game.creeps[name].memory.directRecycle, true);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(Game.creeps[name].memory.squadBoostRes)), { XGHO2: 150, XKHO2: 480 });
    assert.strictEqual(Game.creeps[name].headTask().taskName, "boostCreepBodyPart");

    // Second call while still boosting must NOT double-spawn
    const name2 = SS.trySpawnOuterDefenser("E56S26", home, true);
    assert.strictEqual(name2, null);
}

// 3. outerDefenseKeeperInvaderRa: unboosted -> immediate recycle; cleared in transit -> recycle; cleared in room -> zero-wait recycle
{
    setupRooms([]);
    const unboosted = makeCreep("d_unboost", {
        body: makeBody([["ranged_attack", 20], ["heal", 5], ["move", 25]]),
        room: Game.rooms.E58S26,
        pos: makePos(20, 20, "E58S26"),
    });
    SS.outerDefenseKeeperInvaderRa(unboosted, unboosted.headTask());
    assert.strictEqual(unboosted.memory.directRecycle, true);
    assert.strictEqual(unboosted.headTask().taskName, "recycleCreep");

    setupRooms([]);
    const inTransit = makeCreep("d_transit", {
        room: Game.rooms.E58S26,
        pos: makePos(20, 20, "E58S26"),
    });
    SS.outerDefenseKeeperInvaderRa(inTransit, inTransit.headTask());
    assert.strictEqual(inTransit.headTask().taskName, "recycleCreep");

    setupRooms([]);
    const cleared = makeCreep("d_clear", {
        room: Game.rooms.E56S26,
        pos: makePos(40, 14, "E56S26"),
    });
    SS.outerDefenseKeeperInvaderRa(cleared, cleared.headTask());
    assert.strictEqual(cleared.headTask().taskName, "recycleCreep");
    assert.strictEqual(cleared.memory.directRecycle, true);

    // Same tick as lab.boostCreep == OK (boostDoneTime === Game.time): must NOT misjudge as unboosted!
    setupRooms(makeE56Squad(1200));
    const sameTickBoost = makeCreep("d_boost_now", {
        body: makeBody([["ranged_attack", 20], ["heal", 5], ["move", 25]]),
        room: Game.rooms.E58S26,
        pos: makePos(20, 20, "E58S26"),
        memory: { boostDoneTime: Game.time },
    });
    SS.outerDefenseKeeperInvaderRa(sameTickBoost, sameTickBoost.headTask());
    assert.strictEqual(sameTickBoost.headTask().taskName, "outerDefense", "Must NOT recycle on boostDoneTime tick");
}

// 4. outerDefenseKeeperInvaderRa combat: heals self, focuses lowest-HP attacker in range 3, chases to range 2
{
    const squad = makeE56Squad(875);
    squad[0].hits = 200; // r1 damaged in range 4? Let's put r1 at (42,13) -> range 4 from (38,16)
    squad[1].pos = makePos(40, 14); // r2 range 2, 1000 HP
    setupRooms(squad);
    const d = makeCreep("d_fight", { room: Game.rooms.E56S26, pos: makePos(38, 16, "E56S26") });
    SS.outerDefenseKeeperInvaderRa(d, d.headTask());
    assert.strictEqual(JSON.stringify(d._actions.heal), JSON.stringify(["d_fight"]));
    assert.strictEqual(JSON.stringify(d._actions.rangedAttack), JSON.stringify(["r2"]), "Should focus attacker inside range 3");

    // Damaged attacker inside range 3 beats full-HP attacker
    squad[0].pos = makePos(41, 13); // range 3, 200 HP
    const d2 = makeCreep("d_fight2", { room: Game.rooms.E56S26, pos: makePos(38, 16, "E56S26") });
    SS.outerDefenseKeeperInvaderRa(d2, d2.headTask());
    assert.strictEqual(JSON.stringify(d2._actions.rangedAttack), JSON.stringify(["r1"]), "Should focus lowest-HP attacker in range 3");
    assert.strictEqual(d2._actions.moveTo[0].opts.range, 2, "Should chase to range 2, not retreat");
}

// 5. recycleCreep honors directRecycle (skip unboost while TTL >= 500, unboost only < 500)
{
    const { home, spawnObj } = setupRooms([]);
    Game.getObjectById = id => (id === "sp1" ? spawnObj : null);

    // directRecycle with TTL=600 -> direct spawn.recycleCreep (NO unboost!)
    const c600 = makeCreep("c600", {
        room: home,
        pos: makePos(20, 21, "E58S26"),
        ttl: 600,
        memory: { directRecycle: true },
        tasks: [{ taskName: "recycleCreep", id: "sp1" }],
    });
    sandbox.Creep.prototype.recycleCreep.call(c600);
    assert.strictEqual(c600._actions.recycled, 1, "directRecycle at TTL=600 must recycle directly without unboost");
    assert.strictEqual(c600._actions.add.length, 0);

    // directRecycle with TTL=400 -> queues unboost
    const c400 = makeCreep("c400", {
        room: home,
        pos: makePos(20, 21, "E58S26"),
        ttl: 400,
        memory: { directRecycle: true },
        tasks: [{ taskName: "recycleCreep", id: "sp1" }],
    });
    sandbox.Creep.prototype.recycleCreep.call(c400);
    assert.strictEqual(c400._actions.recycled, 0);
    assert.strictEqual(c400.headTask().taskName, "UnboostCreepBodyPart");

    // Legacy (no directRecycle) with TTL=600 -> still queues unboost (< 700)
    const cLeg = makeCreep("cLeg", {
        room: home,
        pos: makePos(20, 21, "E58S26"),
        ttl: 600,
        tasks: [{ taskName: "recycleCreep", id: "sp1" }],
    });
    sandbox.Creep.prototype.recycleCreep.call(cLeg);
    assert.strictEqual(cLeg._actions.recycled, 0);
    assert.strictEqual(cLeg.headTask().taskName, "UnboostCreepBodyPart");

    // Cross-room return heads straight toward spawn
    const cAway = makeCreep("cAway", {
        room: Game.rooms.E56S26,
        pos: makePos(40, 14, "E56S26"),
        tasks: [{ taskName: "recycleCreep" }],
    });
    sandbox.Creep.prototype.recycleCreep.call(cAway);
    assert.strictEqual(cAway._actions.goTo[0], spawnObj, "Should return straight toward spawn");
}

// 6. Blind room (all creeps evacuated) uses outerInvaderIntel and bypasses OuterInvaderDefense.dispatch
{
    const { home } = setupRooms(makeE56Squad(1200));
    delete Game.rooms.E56S26; // no vision!
    Memory.rooms.E56S26.outerInvaderIntel = {
        at: Game.time - 5,
        mixed: true, // legacy mixed intel saved before SK mixed-classification fix
        unknown: false,
        units: [
            { id: "r1", until: Game.time + 1200, attack: 0, ranged: 30, heal: 0 },
            { id: "r2", until: Game.time + 1200, attack: 0, ranged: 30, heal: 0 },
            { id: "h0", until: Game.time + 1200, attack: 0, ranged: 0, heal: 60 },
            { id: "h1", until: Game.time + 1200, attack: 0, ranged: 0, heal: 240 },
            { id: "h2", until: Game.time + 1200, attack: 0, ranged: 0, heal: 240 },
        ],
    };
    let dispCalled = false;
    sandbox.OuterInvaderDefense = { dispatch: () => { dispCalled = true; return { handled: true, name: null }; } };
    const name = SS.trySpawnOuterDefenser("E56S26", home, true);
    assert.strictEqual(name, "def_ra_1", "Should dispatch 20RA(XKHO2) from outerInvaderIntel even without vision");
    assert.strictEqual(dispCalled, false, "Must run before OuterInvaderDefense.dispatch");
    delete sandbox.OuterInvaderDefense;

    // Also reject blind room if recent invaderCore exists
    Game.creeps = {};
    Memory.rooms.E56S26.invaderCore = { lastSeen: Game.time - 100 };
    assert.strictEqual(SS.keeperInvaderSquadPlan(undefined, home, Memory.rooms.E56S26.stationSources.s1, "E56S26"), null);
}

console.log("keeper-invader-ra.test.cjs PASSED");
