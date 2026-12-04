// Dispatch-level regressions: an external defender is no longer appropriate
// while multiple live Invaders remain, even if the planner or operation cache
// previously allowed a pair. A newly visible single survivor can still be
// countered with its own eligible single plan.
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const MOVE = "move", ATTACK = "attack", RANGED_ATTACK = "ranged_attack";
const HEAL = "heal", TOUGH = "tough", WORK = "work";
const DEFENSE_ROLE = "outerHarvestDefenser";
const PLAN_SOURCE = fs.readFileSync(path.join(__dirname, "..", "modules", "strategy_outerInvaderPlan.js"), "utf8");
const DEFENSE_PATH = path.join(__dirname, "..", "modules", "strategy_outerInvaderDefense.js");
const DEFENSE_SOURCE = process.env.OUTER_INVADER_DEFENSE_BASELINE === "1"
    ? execFileSync("git", ["show", "7eecdec:modules/strategy_outerInvaderDefense.js"], {
        cwd:path.join(__dirname, ".."), encoding:"utf8",
    })
    : fs.readFileSync(DEFENSE_PATH, "utf8");

function parts(type, count, boost) {
    return Array.from({length:count}, () => ({type, hits:100, ...(boost ? {boost} : {})}));
}

function invader(id, composition, roomName, ttl = 1800) {
    const body = [
        ...parts(TOUGH, composition.tough || 0, composition.toughBoost),
        ...parts(MOVE, composition.move || 0),
        ...parts(ATTACK, composition.attack || 0, composition.attackBoost),
        ...parts(RANGED_ATTACK, composition.ranged || 0, composition.rangedBoost),
        ...parts(HEAL, composition.heal || 0, composition.healBoost),
        ...parts(WORK, composition.work || 0),
    ];
    return {
        id, body, owner:{username:"Invader"}, ticksToLive:ttl,
        pos:{x:13, y:10, roomName},
    };
}

function knownE53Pair(roomName) {
    return [
        invader("e53-3ra", {tough:2, move:5, ranged:3}, roomName),
        invader("e53-hybrid", {tough:2, move:5, attack:1, ranged:1, work:1}, roomName),
    ];
}

function makeWorld(hostiles, capacity = 1300) {
    let nextSpawn = 0;
    const spawnCalls = [];
    const C = {
        MOVE, ATTACK, RANGED_ATTACK, HEAL, TOUGH, WORK,
        OK:0, FIND_HOSTILE_CREEPS:1, FIND_HOSTILE_STRUCTURES:2,
        STRUCTURE_TOWER:"tower", STRUCTURE_RAMPART:"rampart",
        STRUCTURE_INVADER_CORE:"invaderCore", STRUCTURE_KEEPER_LAIR:"keeperLair",
        BODYPART_COST:{move:50, attack:80, ranged_attack:150, heal:250, tough:10, work:100, carry:50, claim:600},
        BOOSTS:{
            attack:{UH:{attack:2}, XUH2O:{attack:4}},
            ranged_attack:{KO:{rangedAttack:2}, XKHO2:{rangedAttack:4}},
            heal:{LO:{heal:2}, XLHO2:{heal:4}},
            tough:{GO:{damage:0.7}, XGHO2:{damage:0.3}},
            work:{ZH:{harvest:2}},
        },
        Game:{time:1000, rooms:{}, creeps:{}, map:{
            findRoute:() => [{room:"middle"}], getRoomLinearDistance:() => 1,
            describeExits:() => ({}),
        }},
        Memory:{rooms:{}},
        Creep:function () {},
        RoomPosition:function (x, y, roomName) { return {x, y, roomName, walkable:() => true}; },
        StationSources:{outerInvaderCount(){}, healOuterAfterInvader(){return false;}},
        StationHive:{trySpawn(home, _target, body, role, tasks) {
            const name = `${role}-${++nextSpawn}`;
            spawnCalls.push({name, home:home.name, body:[...body], role, tasks});
            return name;
        }},
        UtilsTask:{taskData:taskName => ({taskName})},
    };
    C.global = C;
    const ctx = vm.createContext(C);
    vm.runInContext(PLAN_SOURCE, ctx, {filename:"strategy_outerInvaderPlan.js"});
    vm.runInContext(DEFENSE_SOURCE, ctx, {filename:"strategy_outerInvaderDefense.js"});

    const homeName = "E10S10", roomName = "E11S10";
    const home = {
        name:homeName, my:true, memory:{}, spawnFailure:false,
        energyCapacityAvailable:capacity, energyAvailable:capacity, currentEnergyAvailable:capacity,
        getEnergyCapacityAvailable(){return capacity;},
    };
    const room = {
        name:roomName,
        find(type) {
            if (type === C.FIND_HOSTILE_CREEPS) return hostiles;
            if (type === C.FIND_HOSTILE_STRUCTURES) return [];
            return [];
        },
        getHostileCreeps(){return hostiles;},
        setHostiles(next){hostiles = next;},
    };
    C.Game.rooms[homeName] = {name:homeName};
    C.Game.rooms[roomName] = room;
    C.Memory.rooms[homeName] = {};
    C.Memory.rooms[roomName] = {stationSources:{source:{
        id:"source", roomName, keeperTravelTime:10, pathOriginRoom:homeName,
    }}};
    const makeTasks = (data, options) => [{taskName:"outerInvaderDefense", id:data.id,
        roomName, outerInvaderOrder:options.outerInvaderOrder}];
    return {ctx:C, home, room, roomName, homeName, spawnCalls, makeTasks};
}

function defenderSpawns(world) {
    return world.spawnCalls.filter(call => call.role === DEFENSE_ROLE);
}

function expectedDispatchSignature(ctx, home, intel) {
    const live = intel.units.filter(unit => unit && unit.until > ctx.Game.time);
    const vitality = live.map(unit => [unit.id, Math.ceil(unit.hp / 100), unit.attack, unit.ranged, unit.heal].join(":" )).join(",");
    return `${home.name}|${home.energyCapacityAvailable}|${intel.signature}|${vitality}|plain-1to1-melee-budget-v2`;
}

// The actual planner recognizes this documented two-unit composition as a
// pair, but dispatch must leave the encounter to the local defense strategy.
{
    const world = makeWorld(knownE53Pair("E11S10"));
    const {ctx, home, room, roomName, makeTasks} = world;
    const intel = ctx.OuterInvaderDefense.observe(room);
    const allowedPair = ctx.OuterInvaderPlan.choose(intel.units, home.energyCapacityAvailable);
    assert.equal(allowedPair.kind, "pair", "control: E53S22 remains planner-eligible as a pair");

    ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
    assert.equal(defenderSpawns(world).length, 0,
        "a freshly selected known-pair plan must not spawn an external defender");
}

// A serialized/current operation choice can outlive the policy change. Match
// its full dispatch signature so this exercises the cached-plan path rather
// than merely forcing a re-selection.
{
    const world = makeWorld(knownE53Pair("E11S10"));
    const {ctx, home, room, roomName, makeTasks} = world;
    const intel = ctx.OuterInvaderDefense.observe(room);
    const op = ctx.Memory.rooms[roomName].outerInvaderOperation;
    const cachedPair = ctx.OuterInvaderPlan.choose(intel.units, home.energyCapacityAvailable);
    assert.equal(cachedPair.kind, "pair", "control: cache contains a formerly allowed pair plan");
    op.choice = {
        signature:expectedDispatchSignature(ctx, home, intel), plan:cachedPair,
        evaluatedAt:ctx.Game.time, travel:40, rated:intel.units,
    };

    ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
    assert.equal(defenderSpawns(world).length, 0,
        "a matching cached pair plan must not bypass the multi-Invader dispatch rule");
}

// The dispatch boundary is a count gate, not a special case for exactly two.
// Even if an older chooser hands back its known-pair plan for a larger group,
// three visible Invaders must not start another external defense operation.
{
    const knownPair = knownE53Pair("E11S10");
    const world = makeWorld([...knownPair,
        invader("e53-third", {tough:2, move:5, ranged:3}, "E11S10")]);
    const {ctx, home, room, roomName, makeTasks} = world;
    const twoUnitPlan = ctx.OuterInvaderPlan.choose(
        knownPair.map(unit => ctx.OuterInvaderPlan.profile(unit)), home.energyCapacityAvailable);
    assert.equal(twoUnitPlan.kind, "pair", "control: retain a concrete formerly eligible pair plan");
    ctx.OuterInvaderDefense.observe(room);
    ctx.OuterInvaderPlan.choose = () => twoUnitPlan;

    ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
    assert.equal(defenderSpawns(world).length, 0,
        "three live Invaders must not spawn a defender even if the chooser returns a cached pair plan");
}

// Once the room is visibly down to one known, eligible Invader, dispatch must
// re-rate the stale pair choice and allow the single counter.
{
    const world = makeWorld(knownE53Pair("E11S10"));
    const {ctx, home, room, roomName, makeTasks} = world;
    const two = ctx.OuterInvaderDefense.observe(room);
    const op = ctx.Memory.rooms[roomName].outerInvaderOperation;
    const cachedPair = ctx.OuterInvaderPlan.choose(two.units, home.energyCapacityAvailable);
    op.choice = {
        signature:expectedDispatchSignature(ctx, home, two), plan:cachedPair,
        evaluatedAt:ctx.Game.time, travel:40, rated:two.units,
    };
    ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
    assert.equal(defenderSpawns(world).length, 0,
        "the confirmed two-Invader state must not spawn before the clearance tick");

    ctx.Game.time++;
    delete ctx.Game._outerInvaderDefenseIntel;
    room.setHostiles([knownE53Pair(roomName)[1]]);
    const one = ctx.OuterInvaderDefense.observe(room);
    assert.equal(one.units.filter(unit => unit && unit.until > ctx.Game.time).length, 1,
        "the new visible snapshot confirms exactly one live Invader remains");

    const result = ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
    const spawned = defenderSpawns(world);
    assert.ok(result.name, "an eligible single Invader should still receive a counter");
    assert.equal(spawned.length, 1, "only the newly eligible single counter may spawn");
    const singlePlan = ctx.Memory.rooms[roomName].outerInvaderOperation.choice.plan;
    assert.notEqual(singlePlan.kind, "pair", "the cached pair choice must be re-rated after visible clearance");
    assert.equal(singlePlan.bodies.length, 1, "the remaining Invader receives a single-body plan");
}

console.log("outer-invader pair dispatch regressions passed");
