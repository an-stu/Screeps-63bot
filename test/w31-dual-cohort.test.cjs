/** Focused source-side regressions for W31N51's independent guard cohort. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.resolve(__dirname, "../modules/team_raL1.js"), "utf8");
const TYPES = {
    TOUGH: "tough", ATTACK: "attack", RANGED_ATTACK: "ranged_attack", MOVE: "move",
    HEAL: "heal", WORK: "work", CARRY: "carry", CLAIM: "claim",
};
const BOOSTS = {tough: "XGHO2", ranged_attack: "XKHO2", move: "XZHO2", heal: "XLHO2", attack:"XUH2O"};

function bodyForSlot(slot) {
    const healer = slot % 2 === 1;
    return [...Array(11).fill(TYPES.TOUGH), ...Array(healer ? 8 : 21).fill(TYPES.RANGED_ATTACK),
        ...Array(10).fill(TYPES.MOVE), ...Array(healer ? 21 : 8).fill(TYPES.HEAL)];
}

function load() {
    let sequence = 0;
    const spawnCalls = [];
    const ctx = {
        console: {log() {}}, Logger: {log() {}, warning() {}}, Creep: function () {},
        RoomPosition: function (x, y, roomName) { this.x = x; this.y = y; this.roomName = roomName; },
        ManagerCreeps: {calcBodyPart(spec) {
            return spec.flatMap(([part, count]) => Array(count).fill(part));
        }},
        ManagerFlags: {getFlagsByPrefix() { return []; }},
        ManagerCrossShard: {addCrossShardRequest() {}},
        StationLab: {
            boostChecks: [],
            boostAble(room, recipe) { this.boostChecks.push({room: room.name, recipe: {...recipe}}); return true; },
            generatorBoostResTask(boost, room, options) {
                return [{taskName: "boostCreepBodyPart", data: {...boost}, ...options}];
            },
        },
        StationHive: {
            trySpawn(room, targetRoom, body, role, tasks) {
                const spawn = room.spawn.find(s => !s.spawning && !room.spawnedMap?.[s.id] && s.isActive());
                if (!spawn) return undefined;
                const name = "guard-test-" + (++sequence);
                spawn.spawning = {name};
                const creep = {name, room: {name: room.name}, spawning: true, ticksToLive: undefined,
                    body: body.map(type => ({type, boost: BOOSTS[type], hits: 100})),
                    memory: {tasks}};
                ctx.Game.creeps[name] = creep;
                spawnCalls.push({room: room.name, targetRoom, body: body.slice(), role, tasks, name});
                return name;
            },
        },
        Utils: {getBodyEnergyNeed(body) { return body.length * 100; }},
        UtilsTask: {taskData(taskName, regFun, ops = {}) { return {taskName, regFun, ...ops}; }},
        Game: {time: 100000, shard: {name: "shard3"}, creeps: {}, rooms: {}, flags: {}, map: {
            getRoomLinearDistance() { return 1; }, getRoomTerrain() { return {get() { return 0; }}; },
            findExit() { return []; },
        }},
        Memory: {creeps: {}, missions: {}},
        PathFinder: {search() { return {path: [], incomplete: true}; }},
        BOOST_RES: {damage: ["G", "GHO2", "XGHO2"], rangedAttack: ["K", "KHO2", "XKHO2"],
            fatigue: ["Z", "ZHO2", "XZHO2"], heal: ["L", "LHO2", "XLHO2"]},
        BOOSTS: {tough: {XGHO2: {damage: 0.3}}, ranged_attack: {XKHO2: {rangedAttack: 4}},
            move: {XZHO2: {fatigue: 2}}, heal: {XLHO2: {heal: 4, rangedHeal: 4}}},
        OK: 0, ERR_NOT_IN_RANGE: -9, RESOURCE_ENERGY: "energy",
        FIND_HOSTILE_CREEPS: 1, FIND_HOSTILE_POWER_CREEPS: 2, FIND_HOSTILE_STRUCTURES: 3,
        FIND_STRUCTURES: 4, FIND_MY_STRUCTURES: 5, FIND_CREEPS: 6,
        TOP: 1, RIGHT: 3, BOTTOM: 5, LEFT: 7,
        STRUCTURE_TOWER: "tower", OBSTACLE_OBJECT_TYPES: [], TERRAIN_MASK_WALL: 1,
        MOVE: TYPES.MOVE, ...TYPES, global: null,
    };
    ctx.teamL2 = {getR2H2ra() { return bodyForSlot(0); }, getR2H2heal() { return bodyForSlot(1); },
        getBoostAttack(){return [...Array(15).fill(TYPES.TOUGH),...Array(25).fill(TYPES.ATTACK),...Array(10).fill(TYPES.MOVE)];},
        getBoostHeal(){return [...Array(11).fill(TYPES.TOUGH),...Array(29).fill(TYPES.HEAL),...Array(10).fill(TYPES.MOVE)];}};
    ctx.global = ctx;
    vm.runInNewContext(source, ctx, {filename: "team_raL1.js"});
    return {ctx, spawnCalls};
}

function makeRoom(name, {spawns = 4, energy = 100000, occupied = false} = {}) {
    return {name, my: true, currentEnergyAvailable: energy, energyAvailable: energy, spawnedMap: {},
        spawn: Array.from({length: spawns}, (_, i) => ({id: name + "-spawn-" + i,
            spawning: occupied ? {name: "busy"} : null, isActive() { return true; }}))};
}

const primaryRoute = ["W31N55", "W31N56", "W30N56", "W30N55", "W30N54", "W30N53", "W30N52", "W30N51", "W30N50"];
const alternateRoute = ["W32N56", "W31N56", "W30N56", "W30N55", "W30N54", "W30N53", "W30N52", "W30N51", "W30N50"];

function configure(ctx, overrides = {}) {
    const cfg = Object.assign({active: true, roomName: "W31N51", targetShard: "shard2", originShard: "shard3",
        spawnRoom: "W31N55", anchor: {x: 41, y: 35}, wave: 0,
        path: {path: [{shard: "shard3", roomName: "W30N50", x: 30, y: 8}]},
        landingRoute: ["W30N50", "W30N51", "W31N51"],
        remote: {open: false, prepare: true, observedAt: Date.now(), members: [], scoutTtl: 500},
        guard: {enabled: true, wave: 0, donors: [
            {spawnRoom: "W31N55", originRoute: primaryRoute},
            {spawnRoom: "W32N56", originRoute: alternateRoute},
        ]},
    }, overrides);
    ctx.Memory.crossShardGarrisons = {[cfg.roomName]: cfg};
    return cfg;
}

// Same-tick base + interior-guard dispatches keep independent state and IDs;
// the primary donor is occupied by the base wave, so the guard uses its backup.
{
    const {ctx, spawnCalls} = load();
    const cfg = configure(ctx);
    const primary = makeRoom("W31N55");
    const alternate = makeRoom("W32N56");
    ctx.Game.rooms.W31N55 = primary;
    ctx.Game.rooms.W32N56 = alternate;

    ctx.CrossShardGarrison.ensure(cfg);
    ctx.CrossShardGarrison.ensure(cfg, "defense");

    const base = spawnCalls.filter(c => c.room === "W31N55");
    const guard = spawnCalls.filter(c => c.room === "W32N56");
    assert.equal(base.length, 4, "base cohort dispatches four members from its configured room");
    assert.equal(guard.length, 4, "guard cohort dispatches four members from the alternate donor");
    assert.notEqual(cfg.wave, cfg.guard.wave, "cohorts get distinct numeric wave IDs in one tick");
    assert.equal(cfg.wave, ctx.Game.time, "the first base wave uses the current tick as its ID");
    assert.ok(cfg.guard.wave > cfg.wave, "the same-tick guard wave is disambiguated above the base ID");
    assert.deepEqual(Object.keys(cfg.roster).sort(), ["0", "1", "2", "3"]);
    assert.deepEqual(Object.keys(cfg.guard.roster).sort(), ["0", "1", "2", "3"]);
    assert.notDeepEqual(Object.values(cfg.roster).map(x => x.name), Object.values(cfg.guard.roster).map(x => x.name));
    assert.ok(base.every(c => c.tasks[0].cohort === undefined), "legacy/base cohort remains untagged");
    assert.ok(guard.every(c => c.tasks[0].cohort === "defense"), "interior guard is explicitly tagged");
    assert.ok(guard.every(c => c.tasks[0].wave === cfg.guard.wave && c.tasks[0].homeRoom === "W32N56"));
    assert.deepEqual(Array.from(cfg.guard.originRoute), alternateRoute, "selected donor route is persisted with the guard state");
}

// If the first configured donor lacks the full boost stock for the guard,
// donor selection fails over instead of pinning the guard to that room.
{
    const {ctx, spawnCalls} = load();
    const cfg = configure(ctx, {wave: 100000});
    ctx.Game.rooms.W31N55 = makeRoom("W31N55");
    ctx.Game.rooms.W32N56 = makeRoom("W32N56");
    const boostAble = ctx.StationLab.boostAble.bind(ctx.StationLab);
    ctx.StationLab.boostAble = (room, recipe) => {
        ctx.StationLab.boostChecks.push({room: room.name, recipe: {...recipe}});
        return room.name !== "W31N55" && boostAble(room, recipe);
    };

    ctx.CrossShardGarrison.ensure(cfg, "defense");

    assert.equal(cfg.guard.spawnRoom, "W32N56", "missing primary-donor boosts select the next eligible donor");
    assert.deepEqual(Array.from(cfg.guard.originRoute), alternateRoute);
    assert.equal(spawnCalls.length, 4);
    assert.ok(spawnCalls.every(c => c.room === "W32N56" && c.tasks[0].cohort === "defense"));
    assert.ok(ctx.StationLab.boostChecks.some(c => c.room === "W31N55"), "primary stock is checked");
    assert.ok(ctx.StationLab.boostChecks.some(c => c.room === "W32N56"), "alternate stock is checked");
}

// This is a single named-donor A2H2 request, not a global formation override.
{
    const {ctx,spawnCalls}=load();
    const cfg=configure(ctx);
    ctx.Game.rooms.W31N55=makeRoom("W31N55");
    ctx.Game.rooms.W32N56=makeRoom("W32N56");
    ctx.Game.rooms.W33N55=makeRoom("W33N55");
    cfg.guard.donors.push({spawnRoom:"W33N55",originRoute:["W33N55","W33N56",...alternateRoute]});
    cfg.guard.nextA2H2SpawnRoom="W33N55";
    ctx.CrossShardGarrison.ensure(cfg,"defense");
    assert.equal(spawnCalls.length,4);
    assert.ok(spawnCalls.every(c=>c.room==="W33N55"&&c.tasks[0].formation==="A2H2"));
    assert.deepEqual(spawnCalls.map(c=>c.body.filter(p=>p===TYPES.ATTACK).length),[25,0,25,0]);
    assert.deepEqual(spawnCalls.map(c=>c.body.filter(p=>p===TYPES.HEAL).length),[0,29,0,29]);
    assert.equal(spawnCalls[0].tasks[1].data.XUH2O,750);
    assert.equal(spawnCalls[1].tasks[1].data.XLHO2,870);
    assert.equal(cfg.guard.nextA2H2SpawnRoom,undefined,"consume the request on first accepted spawn");
    assert.equal(cfg.guard.formation,"A2H2","keep the formation fixed across that quartet");
    const actor={name:"melee",pos:{x:12,y:12,roomName:"W31N51"},getActiveBodyparts:p=>p===TYPES.ATTACK?25:0,
        attack(e){this.fired=e;}};
    const target={pos:{x:13,y:12,roomName:"W31N51"}};
    ctx.meleeProbe={actor,target,frame:{heal:new Map(),shots:new Map([[actor.name,target]])}};
    vm.runInContext("garrisonIssueCombat(meleeProbe.actor,meleeProbe.frame)",ctx);
    assert.equal(actor.fired,target,"an A2H2 attacker issues an actual melee intent from range one");
}

console.log("w31-dual-cohort.test.cjs: ok");
