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
const STATION_SOURCE = fs.readFileSync(path.join(__dirname, "..", "modules", "station_sources.js"), "utf8");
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
        OK:0, FIND_HOSTILE_CREEPS:1, FIND_HOSTILE_STRUCTURES:2, FIND_STRUCTURES:107,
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
    return `${home.name}|${home.energyCapacityAvailable}|${intel.signature}|${vitality}|unboosted-raid-v3`;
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

// The verified two-ranger exceptions still need exactly one affordable,
// unboosted defender. Neither a lower-capacity partial pair nor legacy boost
// is allowed to slip through.
for (const [boosted,cap,expected] of [[false,2300,0],[false,2600,1],[true,5599,0],[true,5600,1]]) {
    const profile = {tough:2,move:5,ranged:3,...(boosted?{rangedBoost:"KO",toughBoost:"GO"}:{})};
    const world = makeWorld([
        invader("ranger-a", profile,"E11S10"), invader("ranger-b",profile,"E11S10"),
    ],cap);
    const {ctx, home, room, roomName, makeTasks} = world;
    const result = ctx.OuterInvaderDefense.dispatch(roomName, home, room, makeTasks);
    assert.equal(result.handled, true, "all NPC dispatches must stay in the unboosted director");
    const sent=defenderSpawns(world);
    assert.equal(sent.length,expected,`tested ranger pair ${boosted}/${cap}`);
    if (sent.length) {
        const plan=ctx.Memory.rooms[roomName].outerInvaderOperation.choice.plan;
        assert.equal(plan.key,boosted?"two-boosted-ranged-large":"two-ranged");
        assert.equal(ctx.OuterInvaderPlan.cost(sent[0].body),cap);
        assert.doesNotMatch(JSON.stringify(sent[0].tasks),/boost/i);
    }
}

// The station-level legacy boost/body builder must honor handled:true before
// it reaches getOuterHarDefenseBodyConfig or any boost registration path.
assert.match(STATION_SOURCE,
    /const result = OuterInvaderDefense\.dispatch\(targetName, spawnRoom, harRoom, pro\.generatorOuterHarDefenseTask\);\s*if \(result\.handled\) return result\.name;/,
    "a handled raid decision must return before the legacy boosted dispatcher");

for (const [cap,expected] of [[2119,0],[2120,1]]) {
    const profile={tough:2,move:5,attack:1,ranged:1,work:1};
    const roomName="E11S10";
    const w=makeWorld([invader("hy-a",profile,roomName),invader("hy-b",profile,roomName)],cap);
    const result=w.ctx.OuterInvaderDefense.dispatch(roomName,w.home,w.room,w.makeTasks);
    assert.equal(result.handled,true);
    const sent=defenderSpawns(w);
    assert.equal(sent.length,expected,"only a wholly affordable verified hybrid counter is sent");
    if (sent.length) {
        assert.equal(w.ctx.Memory.rooms[roomName].outerInvaderOperation.choice.plan.key,"two-light-hybrid");
        assert.equal(w.ctx.OuterInvaderPlan.cost(sent[0].body),2120);
        assert.doesNotMatch(JSON.stringify(sent[0].tasks),/boost/i);
    }
}



function lightRaid(ids, cap=5200) {
    const specs={
        a:{tough:2,move:5,attack:1,ranged:1,work:1},
        r:{tough:2,move:5,ranged:3},
        h:{move:5,heal:5},
    };
    const waves=[...ids].map((id,i)=>{
        const type=id.toLowerCase();
        const unit=invader(id+i,specs[type],"E11S10");
        if (id!==type) for (const p of unit.body)
            p.boost=({tough:"GO",work:"ZH",attack:"UH",ranged_attack:"KO",heal:"LO"})[p.type];
        return unit;
    });
    const w=makeWorld(waves,cap);
    w.dispatch=()=>w.ctx.OuterInvaderDefense.dispatch(w.roomName,w.home,w.room,w.makeTasks);
    return w;
}
for (const [ids,key,cost] of [["arhH","light-wave-ranged",5200],["RhA",null],["aRh","light-wave-ranged",5200],
    ["ahhH","light-wave-melee",3250],["AhHhH","light-wave-melee",3250],["arHH",null],["arrh",null]]) {
    const w=lightRaid(ids);
    w.dispatch();
    assert.equal(defenderSpawns(w).length,key?1:0,ids);
    if (!key) continue;
    const op=w.ctx.Memory.rooms[w.roomName].outerInvaderOperation;
    assert.equal(op.choice.plan.key,key);
    assert.equal(w.ctx.OuterInvaderPlan.cost(w.spawnCalls[0].body),cost);
    w.dispatch();
    assert.equal(w.spawnCalls.length,1);
    const poor=lightRaid(ids,cost-1);
    poor.dispatch();
    assert.equal(poor.spawnCalls.length,0);
}
for(const mode of ["mixed","late","partial","unseen"]) {
    const w=lightRaid("arhH");
    const enemy=w.room.getHostileCreeps()[0];
    if(mode==="mixed")enemy.owner.username="other";
    if(mode==="late")for(const c of w.room.getHostileCreeps())c.ticksToLive=200;
    if(mode==="partial")enemy.body[0].hits=0;
    if(mode==="unseen") {
        w.ctx.OuterInvaderDefense.observe(w.room);
        delete w.ctx.Game.rooms[w.roomName];
        w.room=undefined;
        w.ctx.Game.time+=200;
    }
    w.dispatch();
    assert.equal(w.spawnCalls.length,mode==="unseen"?1:0,mode);
}
for(const ids of ["arhH","AhHhH","a"]) {
    const w=lightRaid(ids);
    w.dispatch();
    const order=w.spawnCalls[0], task=order.tasks[0], {ctx,room}=w;
    const actions=[];
    const c=ctx.Game.creeps[order.name]={name:order.name,room,hits:5000,hitsMax:5000,
        pos:{x:12,y:10,getDirectionTo(){return 3;}},
        getActiveBodyparts:p=>order.body.filter(t=>t===p).length,
        attack:e=>actions.push("attack "+e.id)&&0,rangedAttack:e=>actions.push("ranged "+e.id)&&0,
        heal:()=>actions.push("heal"),move:()=>actions.push("move"),moveTo:()=>actions.push("approach")};
    const run=()=>{
        ctx.Game.time++;
        delete ctx.Game._outerInvaderDefenseIntel;
        actions.length=0;
        ctx.OuterInvaderDefense.run(c,task);
    };
    run();
    const enemies=room.getHostileCreeps();
    if(ids==="arhH") {
        assert.ok(actions.includes("heal") && actions.includes("ranged a0"));
        room.setHostiles(enemies.slice(1));
        run();
        assert.ok(actions.includes("ranged r1"));
    } else {
        assert.ok(actions.includes("attack "+ids[0]+"0"));
        for(const p of enemies[0].body) if(p.type!==MOVE)p.hits=0;
        run();
        assert.ok(actions.includes("attack "+ids[0]+"0") && actions.includes("move"));
        if(ids.length>1) {
            room.setHostiles(enemies.slice(1));
            run();
            assert.ok(actions.includes("attack h1"));
        }
    }
    assert.equal(ctx.Memory.rooms[w.roomName].outerInvaderOperation.result,undefined);
}

console.log("outer-invader group dispatch regressions passed");
