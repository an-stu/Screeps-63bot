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
    const cfg = Object.assign({
        ...(overrides.roomName && overrides.roomName!=="W31N51" ? {} : require("./fortress-fixture.cjs").route),
        active: true, roomName: "W31N51", targetShard: "shard2", originShard: "shard3",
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


// The explicit single-squad policy supersedes any old guard donor list.
// First wave after rollout must be A1H1 even when a legacy roster was lost.
for(const prior of [{},{wave:90000,roster:{}}]) {
    const {ctx,spawnCalls}=load();
    const cfg=configure(ctx,{...prior,singleSquad:true,keeper:{x:46,y:18,firstWave:1}});
    ctx.Game.rooms.W31N55=makeRoom("W31N55");
    ctx.Game.rooms.W32N56=makeRoom("W32N56");
    const pro=ctx.CrossShardGarrison;
    pro.ensure(cfg);pro.ensure(cfg,"defense");
    assert.equal(cfg.formation,"A1H1");
    assert.equal(pro.squad(cfg),2);
    assert.equal(spawnCalls.length,2);
    assert.deepEqual(spawnCalls.map(c=>c.tasks[0].slot),[0,1]);
    assert.deepEqual(spawnCalls.map(c=>c.body.length),[50,50]);
    assert.deepEqual(spawnCalls.map(c=>c.body.filter(p=>p==="move").length),[10,10]);
    assert.equal(spawnCalls[0].body.filter(p=>p==="attack").length,32);
    assert.equal(spawnCalls[1].body.filter(p=>p==="heal").length,34);
    assert.equal(spawnCalls[0].tasks[1].data.XUH2O,960);
    assert.equal(spawnCalls[1].tasks[1].data.XLHO2,1020);
    assert.equal(spawnCalls[1].tasks[1].data.XKHO2,180);
    assert.ok(spawnCalls.every(c=>c.tasks[1].requireFullT3 && c.tasks[0].formation==="A1H1"));
    const wave=cfg.wave;
    ctx.Game.creeps={};
    delete ctx.Game._crossGarrisonUnits;
    cfg.remote.members=[[0,"a",970,false,wave,true],[1,"h",980,false,wave,true]];
    pro.ensure(cfg);
    assert.equal(cfg.wave,wave);
    assert.equal(cfg.lastTravelTicks,530);
    assert.equal(cfg.replacementLead,780);
    assert.equal(cfg.waveDeployed,false,"presence during combat is not permission for aid");
    ctx.Game.time+=210;
    cfg.remote.members[0][2]=781;
    pro.ensure(cfg);
    assert.equal(spawnCalls.length,2,"do not continuously refresh TTL cost while on station");
    cfg.remote.members[0][2]=780;
    pro.ensure(cfg);
    assert.equal(spawnCalls.length,4);
    assert.notEqual(cfg.wave,wave);
    assert.equal(cfg.formation,"A1H1");
    pro.ensure(cfg);
    assert.equal(spawnCalls.length,4,"never queue a third wave on the previous wave's report");
}

// Use the outgoing pair's TTL to measure the full relief trip across shard clocks.
{
    const {ctx,spawnCalls}=load(),pro=ctx.CrossShardGarrison;
    const cfg=configure(ctx,{wave:99000,arrivedWave:99000,formation:"A1H1",singleSquad:true,
        keeper:{x:46,y:18,firstWave:1},replacementLead:764,lastTravelTicks:438,travelBudget:454});
    ctx.Game.rooms.W31N55=makeRoom("W31N55");
    cfg.remote.members=[[0,"a",720,true,99000,true],[1,"h",740,true,99000,true]];
    pro.ensure(cfg);
    assert.equal(cfg.replacementLead,688);
    assert.equal(spawnCalls.length,0);
    cfg.remote.members[0][2]=688;
    pro.ensure(cfg);
    assert.equal(spawnCalls.length,2);
    cfg.remote.members=[[0,"a",128,true,99000,true],[1,"h",148,true,99000,true],
        [0,"a2",1062,false,cfg.wave,true],[1,"h2",1080,false,cfg.wave,true]];
    pro.ensure(cfg);
    assert.equal(cfg.lastHandoff.elapsed,560);
    assert.equal(cfg.lastHandoff.overlap,128);
    assert.equal(cfg.replacementLead,670);
    cfg.remote.members[2][2]=710;
    pro.ensure(cfg);
    assert.equal(spawnCalls.length,2);
    cfg.remote.routeBlocked=true;
    pro.ensure(cfg);
    assert.equal(spawnCalls.length,4);
}

// A delayed pair must not wait another full corridor transit to request relief.
{
    const {ctx,spawnCalls}=load(),pro=ctx.CrossShardGarrison;
    const cfg=configure(ctx,{wave:99000,formation:"A1H1",singleSquad:true,keeper:{x:46,y:18,firstWave:1}});
    ctx.Game.rooms.W31N55=makeRoom("W31N55");
    cfg.remote.members=[[0,"a",650,false,cfg.wave,false],[1,"h",710,false,cfg.wave,false]];
    pro.ensure(cfg);
    assert.notEqual(cfg.wave,99000);
    pro.ensure(cfg);
    assert.equal(spawnCalls.length,2);
}

// A complete older quartet already on its way keeps its portal grant.
{
    const {ctx,spawnCalls}=load(), pro=ctx.CrossShardGarrison;
    const cfg=configure(ctx,{wave:99000,singleSquad:true,keeper:{x:46,y:18,firstWave:1},roster:{}});
    ctx.Game.rooms.W31N55=makeRoom("W31N55");
    for(let slot=0;slot<4;slot++)cfg.roster[slot]={name:"old"+slot,tick:ctx.Game.time};
    pro.ensure(cfg);
    assert.equal(pro.squad(cfg),4);
    assert.equal(spawnCalls.length,0);
    cfg.remote.members=Array.from({length:4},(_,s)=>[s,"old"+s,843+s,false,cfg.wave,true]);
    pro.ensure(cfg);
    assert.equal(cfg.replacementLead,887);
    assert.equal(cfg.formation,"A1H1");
    assert.equal(spawnCalls.length,2);
}

// Check post readiness, dispatch audit, melee intent and pre-heal with the
// actual production task handlers and the two boosted bodies.
{
    const {ctx,spawnCalls}=load(), pro=ctx.CrossShardGarrison;
    const cfg=configure(ctx,{singleSquad:true,keeper:{x:46,y:18,firstWave:1}});
    ctx.Game.rooms.W31N55=makeRoom("W31N55");
    pro.ensure(cfg);
    ctx.Game.shard.name="shard2";
    const room=ctx.Game.rooms.W31N51={name:"W31N51",controller:{my:true},find:()=>[],spawn:[]};
    const actions=[];
    ctx.Memory.rooms={};
    const [a,h]=spawnCalls.map(({name},i)=>{
        const c=ctx.Game.creeps[name];
        c.spawning=false;c.memory.tasks.pop();c.room=room;c.hits=c.hitsMax=5000;
        c.getActiveBodyparts=t=>c.body.filter(p=>p.type===t&&p.hits>0).length;
        c.pos={x:48-i,y:18,roomName:room.name,isNearTo:t=>c.pos.getRangeTo(t)<=1,
            getRangeTo:t=>Math.max(Math.abs(c.pos.x-t.pos.x),Math.abs(c.pos.y-t.pos.y))};
        c.rangedAttack=()=>{};
        c.heal=t=>actions.push(["heal",t.name]);
        c.attack=t=>actions.push(["attack",t.name]);
        return c;
    });
    delete ctx.Game._crossGarrisonUnits;
    const reports=[];
    ctx.ManagerCrossShard.addCrossShardRequest=(_,r)=>reports.push(r.data);
    assert.equal(pro.keeperStatus(room).ready,true);
    pro.audit(cfg);
    assert.equal(reports[0].aidReady,true);
    assert.equal(reports[0].aidSize,2);
    assert.ok(reports[0].members.every(m=>m[3]&&m[5]));
    const enemy=(name,part)=>({name,hits:5000,body:Array.from({length:30},()=>({type:part,hits:100})),pos:{x:49,y:18},owner:{username:"opponent"},
        getActiveBodyparts:t=>t===part?30:0});
    room.getHostileCreeps=()=>[enemy("healer","heal"),enemy("attacker","attack")];
    ctx.Game.time+=20;pro.audit(cfg);
    assert.equal(reports[1].aidReady,false);
    for(const c of [h,a])pro.defend(c,pro.spec(c));
    assert.deepEqual(actions,[["heal",a.name],["attack","attacker"]]);
    h.body[0].hits=0;
    assert.equal(pro.keeperStatus(room).ready,false);
    h.body[0].hits=100;h.pos.x=45;
    assert.equal(pro.keeperStatus(room).ready,false);
    h.pos.x=49;
    assert.equal(pro.keeperStatus(room).ready,false);
}


// Follow a verified one-tile exit in single file. Avoid leaving a unit on
// a different exit tile while it waits for the other to cross.
{
    const {ctx,spawnCalls}=load(), pro=ctx.CrossShardGarrison;
    const cfg=configure(ctx,{singleSquad:true,keeper:{x:46,y:18,firstWave:1}});
    ctx.Game.rooms.W31N55=makeRoom("W31N55");
    pro.ensure(cfg);
    const from=ctx.Game.rooms.W30N53={name:"W30N53",getHostileCreeps:()=>[]};
    const to=ctx.Game.rooms.W30N52={name:"W30N52",getHostileCreeps:()=>[]};
    ctx.Game.map.findExit=()=>5;
    const actions=[];
    const [a,h]=spawnCalls.map(({name},i)=>{
        const c=ctx.Game.creeps[name];
        c.room=from;c.spawning=false;c.memory.tasks.pop();c.lastTask=()=>c.memory.tasks[0];
        c.getActiveBodyparts=t=>c.body.filter(b=>b.type===t).length;
        c.heal=()=>{};
        c.pos={x:8,y:48-i,roomName:from.name,isNearTo:t=>
            Math.max(Math.abs(c.pos.x-(t.pos||t).x),Math.abs(c.pos.y-(t.pos||t).y))<=1,
            isEqualTo:()=>false};
        c.moveTo=(p,opts)=>actions.push([i,p.x,p.y,opts.maxRooms]);
        return c;
    });
    delete ctx.Game._crossGarrisonUnits;
    pro.travel(a,pro.spec(a),false);
    pro.travel(h,pro.spec(h),false);
    assert.deepEqual(actions,[[0,8,49,1],[1,8,49,1]]);
    assert.equal(pro.spec(h).roomExit.to,to.name);
    a.room=to;
    a.pos={x:8,y:0,isBorder:()=>true,nearPos:()=>[
        {x:9,y:0,isBorder:()=>true,walkable:()=>true},
        {x:8,y:1,isBorder:()=>false,walkable:()=>true}],getDirectionTo:p=>p.y===1?5:3};
    a.move=d=>actions.push(d);
    pro.travel(a,pro.spec(a),false);
    assert.equal(actions.at(-1),5,"step inside, never slide along the border");
}

// The neutral landing highway can have an enemy on its far side. Do not
// stall in place, but keep civilians back and preheal on actual contact.
{
    const {ctx,spawnCalls}=load(), pro=ctx.CrossShardGarrison;
    const cfg=configure(ctx,{singleSquad:true,keeper:{x:46,y:18,firstWave:1},landingGate:false});
    ctx.Game.rooms.W31N55=makeRoom("W31N55");
    pro.ensure(cfg);
    ctx.Game.shard.name="shard2";ctx.Memory.rooms={};
    const enemy={pos:{x:11,y:44},hits:5000,body:Array.from({length:30},()=>({type:"attack",hits:100})),getActiveBodyparts:t=>t==="attack"?30:0};
    const room=ctx.Game.rooms.W30N50={name:"W30N50",find:()=>[],getHostileCreeps:()=>[enemy]};
    ctx.Game.rooms.W30N51={name:"W30N51",find:()=>[],getHostileCreeps:()=>[]};
    ctx.Game.map.findExit=()=>1;
    const log=[];
    const crew=spawnCalls.map(({name},i)=>{
        const c=ctx.Game.creeps[name];c.memory.tasks.pop();c.spawning=false;c.room=room;
        c.lastTask=()=>c.memory.tasks[0];c.hits=c.hitsMax=5000;
        c.pos={x:7,y:19+i,roomName:room.name,isEqualTo:()=>false,
            getRangeTo(t){return Math.max(Math.abs(c.pos.x-(t.pos||t).x),Math.abs(c.pos.y-(t.pos||t).y))},
            isNearTo(t){return this.getRangeTo(t)<=1},getDirectionTo:()=>1};
        c.getActiveBodyparts=t=>c.body.filter(p=>p.type===t).length;
        c.moveTo=p=>log.push(["path",p.x,p.y]);c.move=d=>log.push(["move",d]);
        c.rangedAttack=()=>{};
        c.heal=t=>log.push(["heal",t.name]);c.attack=()=>log.push(["attack"]);
        return c;
    });
    delete ctx.Game._crossGarrisonUnits;
    for(const c of crew)pro.travel(c,pro.spec(c),true);
    assert.deepEqual(log[0],["path",12,0],"the column keeps moving toward the verified north exit");
    enemy.pos={x:7,y:18};
    log.length=0;
    for(const c of crew.slice().reverse())pro.travel(c,pro.spec(c),true);
    assert.deepEqual(log,[["heal",crew[0].name],["attack"]],"one coordinated exchange per tick");
    const reports=[];
    ctx.ManagerCrossShard.addCrossShardRequest=(_,r)=>reports.push(r.data);
    const target=ctx.Game.rooms.W31N51={name:"W31N51",controller:{my:true},find:()=>[],spawn:[]};
    pro.keeperStatus=()=>({ready:true,wave:cfg.wave,members:["a","b"]});
    pro.audit(cfg);
    assert.equal(reports.at(-1).aidReady,false,"known hostile in transit blocks aid even with a ready post");
    delete ctx.Game.rooms.W30N50;
    ctx.Game.time+=20;pro.audit(cfg);
    assert.equal(reports.at(-1).aidReady,false,"losing scout vision does not clear a blocked route");
    assert.equal(reports.at(-1).routeBlocked,true);
    assert.deepEqual([...cfg.aidBlockedRooms],["W30N50"]);
    ctx.Game.rooms.W30N50={name:"W30N50",getHostileCreeps:()=>[]};
    ctx.Game.time+=10;pro.audit(cfg);
    assert.equal(reports.at(-1).aidReady,true,"new clear observation reopens relief");
    assert.equal(cfg.aidBlockedRooms,undefined);
}

// Destination flag, blocked cells, distinct relief seats, no idle swapping.
{
    const {ctx}=load(), roomName="E16S23";
    Object.assign(ctx,{FIND_POWER_CREEPS:8,FIND_MY_CONSTRUCTION_SITES:9,FIND_SOURCES:10});
    const pos=(x,y)=>new ctx.RoomPosition(x,y,roomName);
    ctx.Game.shard.name='shard2';
    const cfg={roomName,active:true,targetShard:'shard2',originShard:'shard3',
        singleSquad:true,keeper:{x:22,y:12,firstWave:1},anchor:{x:25,y:25}};
    const flag=ctx.Game.flags['crossShardGuard_'+roomName]={pos:pos(12,15)};
    const blocked={name:'worker',pos:pos(12,15)};
    const room={name:roomName,controller:{my:true},getTerrain:()=>({get:()=>0}),
        getStructures:()=>[{structureType:'road',pos:pos(12,16)}],
        find:k=>k===ctx.FIND_CREEPS?[blocked]:k===ctx.FIND_MY_CONSTRUCTION_SITES?[{pos:pos(13,15)}]:[]};
    const fake=(name)=>({name,body:[],pos:{isNearTo:()=>true}});
    const groups=new Map([[100,[fake('front'),fake('medic')]],[200,[fake('relief'),fake('reliefH')]]]);
    const key=p=>p.x+','+p.y;
    let seats=ctx.pairPosts(room,cfg,groups);
    const used=[...seats.values()].flatMap(s=>[key(s.front),key(s.medic)]);
    assert.equal(new Set(used).size,4);
    assert.ok(!used.includes('12,15') && !used.includes('13,15'));
    assert.equal(seats.get(100).primary,true);
    assert.equal(seats.get(200).primary,false);
    flag.pos=pos(38,28);
    delete room._pairPosts;
    seats=ctx.pairPosts(room,cfg,groups);
    assert.equal(key(seats.get(100).front),'38,28');
    assert.equal(ctx.garrisonRange(seats.get(100).front,seats.get(100).medic),1);
    assert.equal(cfg.keeper.x,22);
    flag.pos={x:9,y:9,roomName:"W2S4"};
    assert.equal(ctx.guardFlag(room,cfg),undefined);
}

// A passing unarmed creep cannot drag a live pair off the exact flag tile.
// A blocked substitute does not release relief. Dragging the flag updates
// the decision without changing the keeper, route or wave.
{
    const {ctx,spawnCalls}=load(), pro=ctx.CrossShardGarrison;
    const cfg=configure(ctx,{singleSquad:true,keeper:{x:46,y:18,firstWave:1}});
    ctx.Game.rooms.W31N55=makeRoom('W31N55');
    pro.ensure(cfg);
    Object.assign(ctx,{FIND_POWER_CREEPS:8,FIND_MY_CONSTRUCTION_SITES:9,FIND_SOURCES:10});
    ctx.Game.shard.name='shard2';
    let block=false;
    const room={name:cfg.roomName,controller:{my:true},getTerrain:()=>({get:()=>0}),getStructures:()=>[],
        getHostileCreeps:()=>[{pos:{x:49,y:26},getActiveBodyparts:()=>0}],
        find:k=>k===ctx.FIND_CREEPS&&block?[{name:'builder',pos:{x:47,y:18}}]:[]};
    const flag=ctx.Game.flags.crossShardGuard_W31N51={pos:{x:47,y:18,roomName:room.name}};
    const moves=[];
    const pair=spawnCalls.map(({name},i)=>{
        const c=ctx.Game.creeps[name];c.memory.tasks.pop();c.spawning=false;c.room=room;
        c.pos=new ctx.RoomPosition(48-i,20,room.name);
        c.pos.isNearTo=o=>ctx.garrisonRange(c,o)<=1;
        c.pos.isEqualTo=o=>ctx.garrisonRange(c,o)===0;
        c.pos.getRangeTo=o=>ctx.garrisonRange(c,o);
        c.pos.getDirectionTo=()=>1;
        c.hits=c.hitsMax=5000;
        c.heal=()=>{};c.moveTo=p=>moves.push([i,p.x,p.y]);c.move=()=>moves.push([i]);
        return c;
    });
    delete ctx.Game._crossGarrisonUnits;
    const seats=ctx.pairPosts(room,cfg,pro.pairRoster(room)).get(cfg.wave);
    assert.equal(pro.keeperStatus(room).ready,false);
    ctx.runGatePair(room,pair,cfg,seats);
    assert.deepEqual(moves,[[0,47,18]]);
    Object.assign(pair[0].pos,seats.front);Object.assign(pair[1].pos,seats.medic);
    assert.equal(pro.keeperStatus(room).ready,true);
    moves.length=0;ctx.runGatePair(room,pair,cfg,seats);
    assert.deepEqual(moves,[]);
    block=true;delete room._pairPosts;
    const fallback=ctx.pairPosts(room,cfg,pro.pairRoster(room)).get(cfg.wave);
    Object.assign(pair[0].pos,fallback.front);Object.assign(pair[1].pos,fallback.medic);
    assert.equal(pro.keeperStatus(room).ready,false);
    flag.pos.x=40;delete room._pairPosts;
    ctx.runGatePair(room,pair,cfg,ctx.pairPosts(room,cfg,pro.pairRoster(room)).get(cfg.wave));
    assert.deepEqual(moves,[[0,40,18]]);
}

// A heal-only intruder (no ATTACK/RANGED_ATTACK) must not be ignored forever:
// a pinned pair still hunts it once no armed enemy is left, but the armed
// targets keep priority while they are in the room.
{
    const {ctx}=load(),pro=ctx.CrossShardGarrison;
    const cfg=configure(ctx,{singleSquad:true,keeper:{x:46,y:18,firstWave:1}});
    ctx.Game.shard.name='shard2';
    const pos=(x,y)=>({x,y,roomName:cfg.roomName,isBorder:()=>false,
        isNearTo:o=>ctx.garrisonRange({pos:{x,y}},o)<=1,
        isEqualTo:o=>{const p=o?.pos||o;return p.x===x&&p.y===y;},
        getRangeTo:o=>ctx.garrisonRange({pos:{x,y}},o),getDirectionTo:()=>1});
    const hostile=(x,y,{attack=0,heal=0}={})=>({pos:pos(x,y),
        getActiveBodyparts:t=>t===ctx.ATTACK?attack:t===ctx.HEAL?heal:0});
    const healer=hostile(20,20,{heal:24});
    const room={name:cfg.roomName,controller:{my:true},getHostileCreeps:()=>room._hostiles,
        find:()=>[],getTerrain:()=>({get:()=>0}),getStructures:()=>[]};
    room._hostiles=[healer];
    ctx.Game.rooms[room.name]=room;
    ctx.Game.flags.crossShardGuard_W31N51={pos:pos(41,35)};
    const moves=[],creep=name=>{
        const c={name,room,pos:pos(name==='front'?41:41,name==='front'?35:36),fatigue:0,
            hits:5000,hitsMax:5000,body:[],getActiveBodyparts:t=>t===ctx.ATTACK&&name==='front'?32:0,
            heal(){},rangedHeal(){},move(){},attack(){},moveTo(p){moves.push([name,p.x,p.y]);return ctx.OK;}};
        return c;
    };
    const pair=[creep('front'),creep('medic')];
    const seats={front:pos(41,35),medic:pos(41,36),primary:true};
    ctx.runGatePair(room,pair,cfg,seats);
    assert.deepEqual(moves,[['front',20,20]],'a heal-only intruder is hunted when nobody armed is left');
    // Armed hostiles outrank the healer: the pair holds the flag even if the
    // healer is still standing in the room.
    room._hostiles=[healer,hostile(30,30,{attack:30})];
    moves.length=0;
    ctx.runGatePair(room,pair,cfg,seats);
    assert.deepEqual(moves,[],'an armed enemy keeps priority over a heal-only creep');
    const mixed={id:"mixed",pos:pos(30,22),getActiveBodyparts:t=>t===ctx.HEAL?24:t===ctx.RANGED_ATTACK?4:0};
    pair[0].memory={};pair[1].hits=4800;
    let patient;
    pair[1].heal=c=>patient=c;
    room._hostiles=[mixed];
    ctx.runGatePair(room,pair,cfg,seats);
    assert.equal(patient,pair[1]);
    assert.deepEqual(moves.pop(),["front",30,22]);
    mixed.pos=pos(28,25);
    room._hostiles=[healer,mixed,hostile(48,40,{attack:30})];
    ctx.runGatePair(room,pair,cfg,seats);
    assert.deepEqual(moves.pop(),["front",28,25],"follow the ranged healer even with a distant melee");
    mixed.pos=pos(42,35);
    let shot;
    pair[1].getActiveBodyparts=t=>t===ctx.RANGED_ATTACK?1:0;
    pair[1].rangedAttack=c=>shot=c;
    ctx.runGatePair(room,pair,cfg,seats);
    assert.equal(shot,mixed);
    const orders=[];
    pair[0].attack=c=>{orders.push(["attack",c.id]);return ctx.OK;};
    for(const c of pair) {
        c.pos.getDirectionTo=p=>[p.x,p.y];
        c.move=d=>{orders.push([c.name,...d]);return ctx.OK;};
    }
    ctx.runGatePair(room,pair,cfg,seats);
    assert.deepEqual(orders,[["attack","mixed"],["front",42,35],["medic",41,35]]);
    for (const blocked of ["edge","fatigue","blocked","hurt"]) {
        orders.length=0;
        mixed.pos.isBorder=()=>blocked==="edge";
        mixed.pos.walkable=()=>blocked!=="blocked";
        pair[1].fatigue=blocked==="fatigue"?1:0;
        pair[1].hits=blocked==="hurt"?3300:4800;
        ctx.runGatePair(room,pair,cfg,seats);
        assert.deepEqual(orders,[["attack","mixed"]],blocked);
    }
    pair[1].hits=4800;
    assert.equal(patient,pair[1],"medic can heal itself while firing");
    mixed.pos=pos(42,35);
    mixed.getActiveBodyparts=t=>t===ctx.RANGED_ATTACK?4:0;
    orders.length=0;
    ctx.runGatePair(room,pair,cfg,seats);
    assert.deepEqual(orders,[["attack","mixed"],["front",42,35],["medic",41,35]]);
    const remnant={...mixed,hits:883,hitsMax:5000,pos:pos(34,28),
        body:[{type:ctx.HEAL,hits:0},{type:ctx.MOVE,hits:100}],getActiveBodyparts:t=>t===ctx.MOVE?9:0};
    room._hostiles=[remnant];moves.length=0;
    ctx.runGatePair(room,pair,cfg,seats);
    assert.deepEqual(moves.pop(),['front',34,28],'pursue a disabled fighter after the last HEAL breaks');
    remnant.pos=pos(42,35);orders.length=0;shot=null;
    ctx.runGatePair(room,pair,cfg,seats);
    assert.equal(shot,remnant);assert.deepEqual(orders[0],['attack','mixed']);
    room._hostiles=[{...remnant,body:[{type:ctx.MOVE,hits:100}],pos:pos(30,20)}];
    moves.length=0;ctx.runGatePair(room,pair,cfg,seats);assert.deepEqual(moves,[]);
    room._hostiles=[healer,mixed,hostile(48,40,{attack:30})];
    mixed.getActiveBodyparts=t=>t===ctx.ATTACK?40:1;
    mixed.body=Array.from({length:40},()=>({type:ctx.ATTACK,hits:100}));
    mixed.hits=5000;
    pair[0].body=[{type:ctx.ATTACK,hits:100}];
    orders.length=0;
    ctx.runGatePair(room,pair,cfg,seats);
    assert.deepEqual(orders,[],"a losing melee exchange must not attack or swap");

    ctx.BOOSTS={attack:{XUH2O:{attack:4}},heal:{XLHO2:{heal:4,rangedHeal:4}},
        tough:{XGHO2:{damage:0.3}},ranged_attack:{XKHO2:{rangedAttack:4}}};
    const boosted=(type,n)=>Array.from({length:n},()=>({type,hits:100,boost:BOOSTS[type]}));
    pair[0].body=[...boosted('tough',8),...boosted('move',10),...boosted('attack',32)];
    pair[1].body=[...boosted('move',10),...boosted('heal',34),...boosted('ranged_attack',6)];
    pair[1].hits=5000;
    const blade={...hostile(42,35,{attack:30}),id:'blade',hits:5000,hitsMax:5000,
        body:[...boosted('tough',10),...boosted('move',10),...boosted('attack',30)]};
    const support={...hostile(43,35,{heal:30}),body:boosted('heal',30)};
    room._hostiles=[blade,support];orders.length=0;
    ctx.runGatePair(room,pair,cfg,seats);
    assert.deepEqual(orders,[['attack','blade'],['front',42,35],['medic',41,35]],'follow a retreating melee after a favorable trade');
    blade.pos=pos(44,35);moves.length=0;
    ctx.runGatePair(room,pair,cfg,seats);
    assert.deepEqual(moves.pop(),['front',44,35],'retain the fleeing melee target beyond contact');
    blade.pos=pos(42,35);blade.pos.isBorder=()=>true;orders.length=0;
    ctx.runGatePair(room,pair,cfg,seats);
    assert.deepEqual(orders,[['attack','blade']],'do not follow across a border');
    room._hostiles=[];
    pair[1].hits=5000;
    ctx.runGatePair(room,pair,cfg,seats);
    assert.equal(pair[0].memory.guardFocus,undefined);
    const injured={name:"builder",my:true,pos:pos(30,25),hits:500,hitsMax:4800};
    room.find=t=>t===ctx.FIND_CREEPS?[...pair,injured]:[];
    pair[1].getActiveBodyparts=t=>t===ctx.HEAL?37:0;
    const aid=[];
    pair[1].moveTo=(p,o)=>{aid.push(["lead",p.x,p.y,o.maxRooms]);return ctx.OK;};
    pair[1].rangedHeal=c=>aid.push(["ranged",c.name]);
    pair[1].heal=c=>aid.push(["heal",c.name]);
    orders.length=0;
    ctx.runGatePair(room,pair,cfg,seats);
    assert.deepEqual(aid,[["lead",30,25,1]]);
    assert.deepEqual(orders,[["front",41,36]]);
    injured.pos=pos(39,36);
    ctx.runGatePair(room,pair,cfg,seats);
    assert.deepEqual(aid.slice(-2),[["ranged","builder"],["lead",39,36,1]]);
    injured.pos=pos(40,36);
    ctx.runGatePair(room,pair,cfg,seats);
    assert.deepEqual(aid.at(-1),["heal","builder"]);
    room._hostiles=[healer];
    ctx.runGatePair(room,pair,cfg,seats);
    assert.notEqual(aid.at(-1)[1],"builder","enemy immediately cancels aid");
    room._hostiles=[];
    pair[0].hits=4200;
    ctx.runGatePair(room,pair,cfg,seats);
    assert.deepEqual(aid.at(-1),["heal","front"]);
    pair[0].hits=5000;
    injured.hits=4800;
    ctx.runGatePair(room,pair,cfg,seats);
    assert.notEqual(aid.at(-1)[1],"builder");

    const old=ctx.garrisonBodySpec(1,"A1H1",0);
    const legacy={memory:{tasks:[{taskName:"crossShardGarrison",formation:"A1H1"}]},
        body:old.body.map(type=>({type,boost:BOOSTS[type],hits:100}))};
    assert.ok(ctx.garrisonBodyReady(legacy,1));
}

// Pre-position guards only in the final safe-mode travel window.
{
    const {ctx}=load(),pro=ctx.CrossShardGarrison;
    const cfg=configure(ctx,{singleSquad:true,keeper:{x:46,y:18,firstWave:1}});
    ctx.Game.shard.name='shard2';ctx.Memory.rooms={};
    const reports=[];
    ctx.ManagerCrossShard.addCrossShardRequest=(_,r)=>reports.push(r.data);
    const room={name:cfg.roomName,controller:{my:true,safeMode:15000,safeModeAvailable:2},
        find:()=>[],getHostileCreeps:()=>[],getTerrain:()=>({get:()=>0}),getStructures:()=>[],spawn:[]};
    ctx.Game.rooms[room.name]=room;
    ctx.Game.flags.crossShardGuard_W31N51={pos:{x:41,y:35,roomName:room.name}};
    pro.audit(cfg);
    assert.equal(reports.at(-1).open,false);
    assert.equal(reports.at(-1).prepare,false);
    assert.equal(reports.at(-1).escort,false);
    cfg.active=false;
    cfg.leadTicks=850;
    ctx.Game.time=100000;
    cfg.armAfterSafeMode=100860;
    room.controller.safeMode=860;
    pro.exec();
    assert.equal(cfg.active,false);
    ctx.Game.time+=10;
    room.controller.safeMode=850;
    pro.exec();
    assert.equal(cfg.active,true);
    const early=reports.at(-1);
    assert.equal(early.armedFor,100860);
    assert.equal(early.open,true);
    assert.equal(early.prepare,true);
    assert.equal(early.escort,false);
    assert.equal(early.aidReady,false);
    assert.equal(early.aidComplete,true);
    ctx.Memory.crossShardBuilds={[room.name]:{pending:[]}};
    room.controller.safeMode=0;
    cfg.recoveryImpact=ctx.Game.time+2000;
    ctx.Game.time+=20;
    pro.audit(cfg);
    assert.equal(reports.at(-1).aidComplete,false);
    assert.equal(reports.at(-1).escort,true,"pre-impact relief also travels with the pair");
    ctx.Game.time=cfg.recoveryImpact-800;
    pro.audit(cfg);
    assert.equal(reports.at(-1).escort,false,"no late pre-impact builder release");
    const source=load();
    const origin=configure(source.ctx,{active:false,armAfterSafeMode:100860,leadTicks:850,
        singleSquad:true,keeper:{x:46,y:18,firstWave:1},landingGate:false});
    source.ctx.Game.rooms.W31N55=makeRoom("W31N55");
    const service=source.ctx.CrossShardGarrison;
    assert.equal(service.receivePlan({...early,safeMode:851}),false);
    assert.equal(service.receivePlan(early),true);
    service.ensure(origin);
    assert.equal(source.spawnCalls.length,2);
    assert.equal(origin.formation,"A1H1");
    service.receivePlan({...early,safeMode:840});
    service.ensure(origin);
    assert.equal(source.spawnCalls.filter(c=>c.tasks[0].taskName==="crossShardGarrison").length,2);
    room.controller.safeMode=0;
    ctx.Game.time++;
    pro.audit(cfg);
    assert.equal(reports.at(-1).open,true);
}

// Neutral portal posts have no controller and share a doorway with other
// missions. They need their own heartbeat, slots and destination checks.
{
    const {ctx,spawnCalls}=load(),pro=ctx.CrossShardGarrison;
    const cfg=configure(ctx,{roomName:'W30N50',landingRoom:'W30N50',landingRoute:['W30N50'],
        originRoute:primaryRoute,guard:undefined,singleSquad:true,formation:'A1H1',landingGate:false,
        portalPost:{x:4,y:21},keeper:{x:4,y:20,firstWave:1},anchor:{x:6,y:22},remote:undefined});
    Object.assign(ctx,{FIND_POWER_CREEPS:8,FIND_MY_CONSTRUCTION_SITES:9,FIND_SOURCES:10});
    ctx.Game.shard.name='shard2';ctx.Memory.rooms={};
    const n=cfg.roomName,reports=[];
    ctx.ManagerCrossShard.addCrossShardRequest=(_,r)=>reports.push(r.data);
    const pos=(x,y)=>new ctx.RoomPosition(x,y,n);
    const portal={structureType:'portal',pos:pos(4,21),destination:{room:n,shard:'shard3'}};
    const room=ctx.Game.rooms[n]={name:n,find:()=>[],getStructures:()=>[portal],getHostileCreeps:()=>[],
        getTerrain:()=>({get:()=>0})};
    ctx.Game.flags['crossShardGuard_'+n]={pos:pos(4,20)};
    pro.audit({...cfg,portalPost:undefined});
    assert.equal(reports.length,0,'ordinary unowned rooms never dispatch');
    pro.audit(cfg);
    assert.equal(reports.at(-1).open,true);
    assert.equal(reports.at(-1).aidReady,false);
    assert.equal(cfg.portalSeen,true);
    delete ctx.Game.rooms[n];
    ctx.Game.time+=20;pro.audit(cfg);
    assert.equal(reports.at(-1).open,true,'verified highway can bootstrap without vision');
    ctx.Game.rooms[n]=room;delete room._guardPortalValid;
    portal.destination.shard='shard1';ctx.Game.time+=20;pro.audit(cfg);
    assert.equal(reports.at(-1).open,false,'retargeted portal suspends dispatch');
    portal.destination.shard='shard3';delete room._guardPortalValid;
    ctx.Game.time+=20;pro.audit(cfg);
    ctx.Game.shard.name='shard3';
    ctx.Game.rooms.W31N55=makeRoom('W31N55');
    assert.equal(pro.receivePlan(reports.at(-1)),true);
    pro.ensure(cfg);
    assert.equal(spawnCalls.length,2,'one A1H1, no scout');
    assert.deepEqual(spawnCalls.map(x=>x.tasks[0].slot),[0,1]);
    const pair=spawnCalls.map(({name},i)=>{
        const c=ctx.Game.creeps[name];c.memory.tasks.pop();c.room=room;c.pos=pos(29+i,9);
        c.pos.isNearTo=o=>ctx.garrisonRange(c,o)<=1;
        c.spawning=false;c.ticksToLive=950;
        return c;
    });
    const source={id:'out',pos:pos(30,8),destination:{shard:'shard2',room:n}};
    const task=i=>({garrisonPortal:{roomName:n,wave:cfg.wave,slot:i,kind:'member'}});
    assert.equal(pro.canEnterPortal(pair[0],task(0),source),false,'no crossing before full pair release');
    cfg.portalCrew={wave:cfg.wave,names:pair.map(c=>c.name),ordered:true};
    assert.equal(pro.canEnterPortal(pair[1],task(1),source),false,'hold medic until attacker leaves');
    cfg.remote.waitPortal=true;cfg.remote.portalCamp=true;
    assert.equal(pro.canEnterPortal(pair[0],task(0),source),false,"pair must wait outside a camp");
    cfg.remote.portalCamp=false;
    cfg.remote.postReady=false;
    assert.equal(pro.canEnterPortal(pair[0],task(0),source),false,"a patrol cannot leave before the portal guard is ready");
    delete cfg.remote.postReady;
    assert.equal(pro.canEnterPortal(pair[0],task(0),source),true);
    cfg.remote.portalCamp=true;
    assert.equal(pro.canEnterPortal(pair[1],task(1),source),false,'only one member per tick');
    ctx.Game.time++;delete ctx.Game._garrisonPortalUsed;
    assert.equal(pro.canEnterPortal(pair[1],task(1),source),false,'retry attacker before medic');
    delete ctx.Game.creeps[pair[0].name];
    assert.equal(pro.canEnterPortal(pair[1],task(1),source),true);
    ctx.Game.creeps[pair[0].name]=pair[0];
    ctx.Game.shard.name='shard2';delete ctx.Game._crossGarrisonUnits;delete room._pairPosts;delete room._gatePairs;
    const seats=ctx.pairPosts(room,cfg,pro.pairRoster(room)).get(cfg.wave);
    assert.deepEqual([seats.front.x,seats.front.y],[4,20]);
    assert.notEqual(ctx.garrisonRange(seats.medic,portal),0);
    Object.assign(pair[0].pos,seats.front);Object.assign(pair[1].pos,seats.medic);
    assert.equal(pro.keeperStatus(room).ready,true);
    assert.equal(ctx.portalGuardReady(pro,n),true);
    pair[1].ticksToLive=100;
    assert.equal(ctx.portalGuardReady(pro,n),false);
    pair[1].ticksToLive=950;
    const blocked=[];
    ctx.avoidPortalTiles(room,n,{set:(...a)=>blocked.push(a)});
    assert.deepEqual(blocked,[[4,21,255]]);
    ctx.Game.time+=20;pro.audit(cfg);
    assert.equal(reports.at(-1).members.length,2);
    assert.equal(reports.at(-1).aidReady,false);
}

// A room flag changes the next wave only. The second column cannot open
// the portal by itself or authorize aid before the four hold their own tiles.
{
    const {ctx,spawnCalls}=load(),pro=ctx.CrossShardGarrison;
    const cfg=configure(ctx,{singleSquad:true,keeper:{x:46,y:18,firstWave:1},guard:undefined});
    Object.assign(ctx,{FIND_POWER_CREEPS:8,FIND_MY_CONSTRUCTION_SITES:9,FIND_SOURCES:10});
    ctx.Game.shard.name='shard2';ctx.Memory.rooms={};
    cfg.entryGate={x:0,y:18};
    const n=cfg.roomName, base='crossShardGuard_'+n, reports=[];
    const room=ctx.Game.rooms[n]={name:n,controller:{my:true},getHostileCreeps:()=>[],
        find:()=>[],getTerrain:()=>({get:()=>0}),getStructures:()=>[],spawn:[]};
    const pos=(x,y)=>new ctx.RoomPosition(x,y,n);
    ctx.Game.flags[base]={pos:pos(47,18)};
    ctx.Game.flags[base+'_A2H2Team']={pos:pos(48,19)};
    assert.equal(ctx.guardOrder(cfg).formation,'A2H2');
    ctx.Game.flags[base+'_A2H2Team'].memory={noRespawn:true};
    assert.equal(ctx.hasGuardFlag(cfg),false);
    const camp={pos:new ctx.RoomPosition(7,20,"W30N50"),getActiveBodyparts:t=>t===ctx.ATTACK?32:0};
    const gate={structureType:"portal",pos:new ctx.RoomPosition(4,21,"W30N50"),
        destination:{shard:"shard3",room:"W30N50"}};
    const landing=ctx.Game.rooms.W30N50={name:"W30N50",getHostileCreeps:()=>[camp],
        find:k=>k===ctx.FIND_STRUCTURES?[gate]:[]};
    assert.equal(ctx.garrisonPortalCamp(cfg),true);
    // 78906355: four melee waited just outside the old five-tile gate.
    assert.equal(ctx.pairPortalWindow(cfg),false);
    camp.pos.x=35;
    for(let i=0;i<10;i++){ctx.Game.time+=10;assert.equal(ctx.pairPortalWindow(cfg),false);}
    ctx.Game.time+=10;
    assert.equal(ctx.pairPortalWindow(cfg),true);
    delete ctx.Game.rooms.W30N50;
    ctx.Game.time+=13;
    assert.equal(ctx.pairPortalWindow(cfg),false);
    ctx.Game.rooms.W30N50=landing;
    assert.equal(ctx.pairPortalWindow(cfg),false);
    camp.pos.x=10;
    const wing={...camp,pos:new ctx.RoomPosition(11,21,"W30N50")};
    landing.getHostileCreeps=()=>[camp,wing];
    assert.equal(ctx.garrisonPortalCamp(cfg),true,"two fronts can close during a staggered landing");
    wing.pos.x=16;
    assert.equal(ctx.garrisonPortalCamp(cfg),false,"distant second attacker is not a camp");
    wing.pos.x=11;
    wing.getActiveBodyparts=()=>0;
    assert.equal(ctx.garrisonPortalCamp(cfg),false,"noncombatants do not count");
    landing.getHostileCreeps=()=>[camp];
    camp.pos.x=35;
    assert.equal(ctx.garrisonPortalCamp(cfg),false);
    camp.pos.x=7;gate.destination.shard="shard1";
    assert.equal(ctx.garrisonPortalCamp(cfg),false);
    gate.destination.shard="shard3";
    delete ctx.Game.flags[base+'_A2H2Team'];
    ctx.Game.flags[base+'_2A2H']={pos:pos(48,19)};
    ctx.ManagerCrossShard.addCrossShardRequest=(_,r)=>reports.push(r.data);
    pro.audit(cfg);
    assert.equal(reports.at(-1).formation,'A2H2');
    assert.equal(reports.at(-1).portalCamp,true);
    delete ctx.Game.rooms.W30N50;
    assert.equal(ctx.guardFlag(room,cfg).x,48);
    ctx.Game.shard.name='shard3';
    ctx.Game.rooms.W31N55=makeRoom('W31N55');
    const frame={...reports.at(-1),observedAt:Date.now()+0,scoutTtl:500};
    pro.receivePlan(frame);
    pro.ensure(cfg);
    assert.equal(spawnCalls.length,4);
    assert.equal(cfg.formation,'A2H2');
    assert.deepEqual(spawnCalls.map(c=>c.tasks[0].slot),[0,1,2,3]);
    assert.ok(spawnCalls.every(o=>o.tasks[0].gateColumn&&o.tasks[1].requireFullT3));
    const actors=spawnCalls.map(({name},i)=>{
        const c=ctx.Game.creeps[name]; c.spawning=false;c.memory.tasks.pop();
        c.room=room;c.pos=pos(43+i%2,16+Math.floor(i/2));
        c.pos.isNearTo=o=>ctx.garrisonRange(c,o)<=1;
        c.ticksToLive=1200;c.lastTask=()=>c.memory.tasks[0];
        return c;
    });
    delete ctx.Game._crossGarrisonUnits;
    cfg.remote.formation='A1H1';
    pro.ensure(cfg);
    assert.equal(cfg.formation,'A2H2','a pending roster cannot be resized');
    const outbound={name:'W30N50',getHostileCreeps:()=>[]};
    const portal={id:'gate',pos:cfg.path.path[0],destination:{shard:'shard2',room:'W30N50'}};
    const tag=i=>({garrisonPortal:{roomName:n,wave:cfg.wave,kind:'member',slot:i}});
    cfg.landingGate=false;
    for (const [i,c] of actors.entries()){
        c.getActiveBodyparts=type=>c.body.filter(p=>p.type===type&&p.hits).length;
        c.addTask=()=>({execLastTask(){}});
        c.room=outbound;
        Object.assign(c.pos,{roomName:outbound.name,x:29+i%2,y:9+Math.floor(i/2)});
    }
    const first=actors[0], t=pro.spec(first);
    const stalled=[[27,7],[25,5],[28,7],[26,6]];
    const saved=actors.map(c=>[c.pos.x,c.pos.y,c.originMoveTo]);
    const closing=[];
    actors.forEach((c,i)=>{
        [c.pos.x,c.pos.y]=stalled[i];
        c.heal=()=>0;
        c.originMoveTo=(p,o)=>closing.push([i,p.x,p.y,o.range]);
    });
    actors.forEach(c=>pro.travel(c,pro.spec(c),false));
    assert.equal(closing.length,4,"both columns close independently when a trailing medic is five tiles out");
    assert.ok(closing.every(a=>a[1]===30 && a[2]===8 && a[3]===1));
    assert.equal(cfg.portalCrew,undefined,"approach does not release a separated squad");
    actors.forEach((c,i)=>{[c.pos.x,c.pos.y,c.originMoveTo]=saved[i];});
    actors[3].pos.x=36;
    pro.travel(first,t,false);
    assert.equal(cfg.portalCrew,undefined,'wait for the other column');
    actors[3].pos.x=30;
    actors[3].body[0].hits=0;
    pro.travel(first,t,false);
    assert.equal(cfg.portalCrew,undefined,'incomplete T3 roster');
    actors[3].body[0].hits=100;
    pro.travel(first,t,false);
    assert.equal(cfg.portalCrew,undefined,'no hop before the rear column reaches the portal ring');
    actors[2].pos.y=7;actors[3].pos.y=7;
    pro.travel(first,t,false);
    assert.equal(cfg.portalCrew.names.length,4);
    assert.equal(pro.canEnterPortal(actors[1],tag(1),portal),false,'medic cannot enter first');
    assert.ok(actors.every(c=>pro.spec(c).portalReleased));
    assert.equal(cfg.remote.portalCamp,true);
    assert.equal(pro.canEnterPortal(first,tag(0),portal),false,"confirmed ambush blocks first hop");
    assert.equal(cfg.portalCrew.startedAt,undefined);
    cfg.remote.portalCamp=false;
    for (const [i,c] of actors.entries()) {
        assert.equal(pro.canEnterPortal(c,tag(i),portal),true);
        cfg.remote.portalCamp=true; // after first hop, do not strand the tail
        if(i<3)assert.equal(pro.canEnterPortal(actors[i+1],tag(i+1),portal),false);
        ctx.Game.time++;delete ctx.Game._garrisonPortalUsed;
        delete ctx.Game.creeps[c.name];
        c.room=room;
        Object.assign(c.pos,{roomName:n,x:43+i%2,y:16+Math.floor(i/2)});
    }
    ctx.Game.shard.name='shard2';
    delete ctx.Game._crossGarrisonUnits;delete room._gatePairs;delete room._pairPosts;delete room._garrisonKeeperFrame;
    for (const c of actors) ctx.Game.creeps[c.name]=c;
    const groups=pro.pairRoster(room);
    const tail=actors[3],previous=tail.pos;
    tail.pos={x:49,y:29,roomName:n,isBorder:()=>true,nearPos:()=>[{isBorder:()=>false,walkable:()=>true}],getDirectionTo:()=>7};
    let direction;
    tail.move=d=>direction=d;
    pro.defend(tail,pro.spec(tail));
    assert.equal(direction,7);
    tail.pos=previous;
    const key=cfg.wave+':rear';
    const waiting=ctx.pairPosts(room,cfg,new Map([[key,groups.get(key)]])).get(key);
    assert.equal(waiting.primary,false);
    assert.ok(ctx.garrisonRange(waiting.front,ctx.Game.flags[base+'_2A2H'])>=2);
    delete room._pairPosts;
    const seats=ctx.pairPosts(room,cfg,groups);
    assert.equal(groups.size,2);
    assert.equal(seats.size,2);
    const tiles=new Set();
    for(const c of actors){
        const t=pro.spec(c), seat=seats.get(ctx.columnKey(t));
        Object.assign(c.pos,t.slot%2?seat.medic:seat.front);
        tiles.add(c.pos.x+','+c.pos.y);
    }
    assert.equal(tiles.size,4);
    assert.deepEqual(actors.filter((_,i)=>!(i%2)).map(c=>[c.pos.x,c.pos.y]),[[48,19],[48,18]]);
    assert.ok(actors.filter((_,i)=>i%2).every(c=>c.pos.x===47));
    assert.equal(pro.keeperStatus(room).members.length,4);
    // A rear medic already covering both attackers must not walk around
    // the occupied flag and immediately be recalled to its own partner.
    const rearSeat=seats.get(key);
    Object.assign(actors[3].pos,seats.get(cfg.wave).medic);
    assert.equal(pro.keeperStatus(room)?.ready,false,"cannot share the primary medic tile");
    Object.assign(actors[3].pos,rearSeat.medic);
    const savedFlag=ctx.Game.flags[base+'_2A2H'].pos;
    ctx.Game.flags[base+'_2A2H'].pos=pos(46,20);
    const savedPositions=actors.map(c=>c.pos);
    const savedFind=room.find;
    const savedTerrain=room.getTerrain;
    room.getTerrain=()=>({get:(x,y)=>[[46,20],[45,20],[47,20],[46,21],[46,19]].some(([a,b])=>a===x&&b===y)?0:1});
    room.find=k=>k===ctx.FIND_CREEPS?actors:[];
    [[46,20],[45,20],[47,20],[46,21]].forEach(([x,y],i)=>{actors[i].pos=pos(x,y);actors[i].pos.isNearTo=o=>ctx.garrisonRange(actors[i],o)<=1;});
    delete room._pairPosts;
    assert.equal(pro.keeperStatus(room)?.ready,true,"keep a legal shared rear heal square");
    actors.forEach((c,i)=>c.pos=savedPositions[i]);
    room.getTerrain=savedTerrain;room.find=savedFind;ctx.Game.flags[base+'_2A2H'].pos=savedFlag;
    room._pairPosts=seats;
    actors[3].body[0].hits=0;
    assert.notEqual(pro.keeperStatus(room)?.ready,true);
    actors[3].body[0].hits=100;
    ctx.Game.flags[base+'_1A1H']={pos:pos(48,18)};
    assert.equal(ctx.guardOrder(cfg).conflict,true);
    ctx.Game.time+=20;pro.audit(cfg);
    ctx.Game.shard.name='shard3';
    pro.receivePlan({...reports.at(-1),scoutTtl:500});
    pro.ensure(cfg);
    assert.equal(cfg.dispatchError,'conflicting guard flags');
    assert.equal(spawnCalls.length,4);
    ctx.Game.shard.name='shard2';
    delete ctx.Game.flags[base+'_2A2H'];
    assert.equal(ctx.guardOrder(cfg).formation,'A1H1');
    ctx.Game.time+=20;pro.audit(cfg);
    ctx.Game.shard.name='shard3';ctx.Game.creeps={};delete ctx.Game._crossGarrisonUnits;
    ctx.Game.rooms.W31N55=makeRoom('W31N55');
    pro.receivePlan({...reports.at(-1),scoutTtl:500,members:actors.map((c,i)=>[i,c.name,100,true,cfg.wave,true])});
    pro.ensure(cfg);
    assert.equal(cfg.formation,'A1H1');
    assert.equal(spawnCalls.length,6);
    ctx.Game.creeps={};delete ctx.Game._crossGarrisonUnits;
    ctx.Game.rooms.W31N55=makeRoom('W31N55');
    cfg.remote.formation='A2H2';cfg.arrivedWave=cfg.wave;cfg.replacementLead=657;
    cfg.remote.members=[[0,'front',800,true,cfg.wave,true],[1,'medic',815,true,cfg.wave,true]];
    pro.ensure(cfg);
    assert.equal(spawnCalls.length,10,'reserve a second spawn cycle when upgrading');
    assert.equal(cfg.formation,'A2H2');
}

// One-shot retirement waits through portal transfer and for the last
// survivor. A stale message must not delete a future wave or a room flag.
{
    const {ctx,spawnCalls}=load(),pro=ctx.CrossShardGarrison;
    const n='W30N50',cfg=configure(ctx,{roomName:n,landingRoom:n,landingRoute:[n],originRoute:primaryRoute,
        portalPost:{x:4,y:21},singleSquad:true,keeper:{x:4,y:20,firstWave:1},formation:'A1H1',
        wave:101,finalWave:101,waveDeployed:true,guard:undefined,roster:{0:{name:'a'},1:{name:'h'}}});
    ctx.Game.rooms.W31N55=makeRoom('W31N55');
    const requests=[];
    ctx.ManagerCrossShard.addCrossShardRequest=(_,r)=>requests.push(r.data);
    ctx.Game.creeps.a={name:'a',memory:{tasks:[]}};
    pro.ensure(cfg);
    assert.equal(cfg.departedAt,undefined);
    delete ctx.Game.creeps.a;
    pro.ensure(cfg);
    ctx.Game.time+=89;pro.ensure(cfg);
    assert.equal(requests.length,0);
    ctx.Game.time++;pro.ensure(cfg);
    assert.equal(requests.length,1);
    assert.equal(spawnCalls.length,0);
    const request=requests[0];
    ctx.Game.shard.name='shard2';
    const target={...cfg,wave:undefined};ctx.Memory.crossShardGarrisons[n]=target;
    let removed=0;ctx.Game.flags.crossShardGuard_W30N50={pos:{roomName:n},remove(){removed++;return 0}};
    ctx.Game.creeps.h={name:'h',memory:{tasks:[{taskName:'crossShardGarrison',roomName:n,wave:101}]}};
    delete ctx.Game._crossGarrisonUnits;
    pro.retire(request);
    assert.equal(removed,0);
    delete ctx.Game.creeps.h;delete ctx.Game._crossGarrisonUnits;
    pro.retire({...request,wave:100});
    assert.equal(removed,0);
    pro.retire(request);
    assert.equal(removed,1);
    assert.equal(pro.config(n),undefined);
    ctx.Game.shard.name='shard3';ctx.Memory.crossShardGarrisons[n]=cfg;
    pro.retire(requests.at(-1));
    assert.equal(pro.config(n),undefined);
}

// A scattered landing must not leave the first unit stationary within
// reach of a melee camper, or send it back onto a return portal.
{
    const {ctx}=load(),log=[];
    const pos=(x,y)=>({x,y,roomName:'E10S20',walkable:()=>true,isBorder:()=>false});
    const enemy={pos:pos(8,19),getActiveBodyparts:t=>t==='attack'?30:0};
    const room={name:'E10S20',getHostileCreeps:()=>[enemy],
        getStructures:()=>[{structureType:'portal',pos:pos(8,16)}]};
    const medic={pos:pos(8,17),hits:5000,getActiveBodyparts:t=>t==='heal'?38:0,
        heal:c=>log.push(c===medic?'self':'other'),move:d=>log.push(d)};
    medic.pos.nearPos=()=>[pos(8,16),pos(7,16),pos(8,18)];
    medic.pos.getDirectionTo=p=>[p.x,p.y];
    ctx.regroupLanding(medic,undefined,room);
    assert.deepEqual(log,['self',[7,16]]);
    const front={pos:pos(1,21),hits:5000,getActiveBodyparts:()=>0,moveTo:c=>log.push(c.pos.x)};
    ctx.regroupLanding(front,medic,room);
    assert.equal(log.at(-1),8,'the attacker also closes the gap');
}

// The adjacent gate is camped. Only the boosted escort can bypass it.
{
    const {ctx}=load();
    ctx.Game.shard.name="shard2";ctx.Game.map.findExit=()=>1;
    const room={name:"E20S20",find:()=>[12,19,21,24].map(x=>({x,y:0}))};
    const next="E20S19";
    const enemy={pos:{x:12,y:48},getActiveBodyparts:t=>t==="attack"?30:0};
    const dest=ctx.Game.rooms[next]={getHostileCreeps:()=>[enemy],find:()=>[],
        getTerrain:()=>({get:(x,y)=>x===21?1:0})};
    const task={taskName:"crossShardGarrison",formation:"A1H1",targetShard:"shard2",
        roomName:"E19S19",landingRoute:[room.name,next,"E19S19"]};
    const front={memory:{tasks:[task]},pos:{findClosestByPath:exits=>exits[0]}};
    assert.equal(ctx.guardBypass(room,next,task,front).x,24);
    enemy.pos.x=20;
    assert.equal(ctx.guardBypass(room,next,task,front),undefined);
    enemy.pos.x=12;
    dest.controller={owner:{username:"other"}};
    assert.equal(ctx.guardBypass(room,next,task,front),undefined);
}

// The flag may move to the final neutral approach. Keep the home mission,
// scout route, replacement TTL and civilian gate attached to the home.
{
    const {ctx,spawnCalls}=load(),pro=ctx.CrossShardGarrison;
    const cfg=configure(ctx,{singleSquad:true,keeper:{x:46,y:18,firstWave:1},entryGate:{x:0,y:18}});
    ctx.Game.rooms.W31N55=makeRoom("W31N55");
    pro.ensure(cfg);
    Object.assign(ctx,{FIND_POWER_CREEPS:8,FIND_MY_CONSTRUCTION_SITES:9,FIND_SOURCES:10});
    ctx.Game.shard.name="shard2";ctx.Memory.rooms={};
    const home=ctx.Game.rooms.W31N51={name:"W31N51",controller:{my:true},find:()=>[],spawn:[]};
    const name="W30N51",flag=ctx.Game.flags.crossShardGuard_W31N51={pos:new ctx.RoomPosition(33,3,name)};
    assert.equal(ctx.guardPostRoom(cfg),name);
    assert.equal(pro.keeperStatus(home).ready,false);
    const moves=[];
    ctx.Game.map.findExit=()=>3;
    const actors=spawnCalls.map(({name},i)=>{
        const c=ctx.Game.creeps[name];c.memory.tasks.pop();c.room=home;c.spawning=false;c.ticksToLive=870;
        c.lastTask=()=>c.memory.tasks[0];c.pos=new ctx.RoomPosition(47-i,26,home.name);
        c.pos.isNearTo=o=>ctx.garrisonRange(c,o)<=1;c.pos.isEqualTo=o=>ctx.garrisonRange(c,o)===0;
        c.getActiveBodyparts=t=>c.body.filter(b=>b.type===t).length;
        c.moveTo=p=>moves.push([p.x,p.y]);c.hits=c.hitsMax=5000;
        return c;
    });
    delete ctx.Game._crossGarrisonUnits;
    pro.defend(actors[0],pro.spec(actors[0]));
    assert.deepEqual(moves,[[49,18]]);
    const post=ctx.Game.rooms[name]={name,find:()=>[],getHostileCreeps:()=>[],
        getTerrain:()=>({get:()=>0}),getStructures:()=>[]};
    actors[0].room=post;
    Object.assign(actors[0].pos,{roomName:name,x:1,y:20});
    home.find=type=>type===3?[{x:49,y:18},{x:49,y:20}]:[];
    actors[1].heal=()=>{};
    pro.defend(actors[1],pro.spec(actors[1]));
    assert.deepEqual(moves.at(-1),[49,20],"medic follows an unrecorded crossing out of the home");
    actors.forEach(c=>{c.room=post;c.pos.roomName=name});
    const seats=ctx.pairPosts(post,cfg,pro.pairRoster(post,home.name)).get(cfg.wave);
    assert.equal(ctx.garrisonRange(seats.front,flag),0);
    Object.assign(actors[0].pos,seats.front);Object.assign(actors[1].pos,seats.medic);
    assert.equal(pro.keeperStatus(home).ready,true);
    const reports=[];ctx.ManagerCrossShard.addCrossShardRequest=(_,r)=>reports.push(r.data);
    pro.audit(cfg);
    assert.equal(reports.at(-1).aidReady,true);
    assert.ok(reports.at(-1).members.every(m=>m[3]&&m[5]));
    post.getHostileCreeps=()=>[{getActiveBodyparts:t=>t==="attack"?30:0}];
    assert.equal(pro.keeperStatus(home).ready,false);
    flag.pos.roomName="W30N50";
    assert.equal(ctx.guardPostRoom(cfg),home.name);
}

// W30N51: wall, scout and point unit occupy the only three inward tiles.
{
    const {ctx}=load(),steps=[];
    const tile=(x,y,free)=>({x,y,isBorder:()=>y===49,walkable:()=>free,getDirectionTo:p=>p.pos?.x||p.x});
    const front={pos:tile(13,48,false),move:d=>steps.push(["front",d])};
    const medic={pos:tile(12,49,false),move:d=>steps.push(["medic",d])};
    medic.pos.nearPos=()=>[tile(11,48,false),tile(12,48,false),front.pos];
    medic.pos.isNearTo=()=>true;
    front.pos.nearPos=()=>[tile(14,47,true)];
    ctx.garrisonClearRail(medic,front);
    assert.deepEqual(steps,[["front",14],["medic",13]]);
    front.fatigue=1;
    ctx.garrisonClearRail(medic,front);
    assert.equal(steps.length,2);
}

{
    const {ctx}=load();
    const cfg=configure(ctx,{singleSquad:true,recoveryImpact:ctx.Game.time+10});
    ctx.Game.shard.name="shard2";
    assert.equal(ctx.guardOrder(cfg).formation,"A1H1");
    ctx.Game.time+=15;
    assert.equal(ctx.guardOrder(cfg).formation,"A2H2");
    const home=ctx.Game.rooms[cfg.roomName]={controller:{my:true},storage:{my:true},
        terminal:{my:true},spawn:[{}],tower:[{}]};
    const base="crossShardGuard_"+cfg.roomName;
    ctx.Memory.crossShardBuilds={[cfg.roomName]:{pending:[]}};
    assert.equal(ctx.guardOrder(cfg).formation,"A2H2","active relief retains its recovery formation");
    delete ctx.Memory.crossShardBuilds[cfg.roomName];
    assert.equal(ctx.guardOrder(cfg).formation,"A1H1","no flag after recovery defaults to a pair");
    const flag={pos:{roomName:cfg.roomName,x:48,y:18}};
    for(const [suffix,want] of [["","A2H2"],["_2A2H","A2H2"],["_1A1H","A1H1"]]){
        ctx.Game.flags[base+suffix]=flag;
        assert.equal(ctx.guardOrder(cfg).formation,want);
        delete ctx.Game.flags[base+suffix];
    }
    home.terminal=undefined;
    assert.equal(ctx.guardOrder(cfg).formation,"A2H2","incomplete reconstruction retains cover");
    const front={memory:{},getActiveBodyparts:()=>32},medic={getActiveBodyparts:()=>0};
    const target={id:"t",hits:5000,getActiveBodyparts:t=>t==="heal"?24:0};
    front.memory.guardStrike={id:"t",hits:5000,tick:ctx.Game.time-1,flat:4,attack:32,ranged:0,heal:24,support:0};
    assert.equal(ctx.stalledHealer(front,medic,[target]),target);
    ctx.Game.time++;
    assert.equal(ctx.stalledHealer(front,medic,[target]),target);
    target.hits--;
    assert.equal(ctx.stalledHealer(front,medic,[target]),undefined);
}

{
    const {ctx,spawnCalls}=load();
    const cfg=configure(ctx,{singleSquad:true,keeper:{x:46,y:18,firstWave:1}});
    ctx.Game.rooms.W31N55={...makeRoom("W31N55"),energyCapacityAvailable:12900};
    const api=ctx.CrossShardGarrison;
    api.receivePlan({roomName:cfg.roomName,targetShard:cfg.targetShard,observedAt:Date.now(),open:true,
        members:[],formation:"A1H1",heavyHeal:true,scoutTtl:500});
    api.ensure(cfg);
    const medic=spawnCalls.find(x=>x.tasks[0].slot===1);
    assert.equal(medic.body.filter(p=>p==="ranged_attack").length,6);
    assert.equal(medic.body.filter(p=>p==="heal").length,34);
    assert.ok(ctx.garrisonBodyReady(ctx.Game.creeps[medic.name],1));
    assert.equal(medic.tasks[1].data.XKHO2,180);
}

// Handover: the second healthy pair makes a previous stall actionable.
{
    const {ctx}=load(),cfg=configure(ctx,{singleSquad:true});
    const room={name:cfg.roomName,controller:{my:true}},hits=[];
    const pos=(x,y)=>({x,y,roomName:room.name,isNearTo(o){return ctx.garrisonRange(this,o)<=1;},
        getRangeTo(o){return ctx.garrisonRange(this,o);},getDirectionTo:()=>3});
    const unit=(x,y,parts)=>({room,pos:pos(x,y),hits:5000,hitsMax:5000,memory:{},
        getActiveBodyparts:type=>parts[type]||0,attack:t=>{hits.push(t.id);return ctx.OK;},
        heal(){},rangedAttack(){},move(){return ctx.OK;}});
    const enemy=Object.assign(unit(15,15,{heal:25,ranged_attack:2}),{id:"runner"});
    const decoy=Object.assign(unit(14,13,{heal:10}),{id:"decoy"});
    const a=[unit(14,15,{attack:32}),unit(13,15,{heal:37,ranged_attack:1})];
    const b=[unit(15,14,{attack:32}),unit(15,13,{heal:37,ranged_attack:1})];
    room._gatePairs=new Map([[1,a],[2,b]]);
    room.getHostileCreeps=()=>[decoy,enemy];
    for(const pair of [a,b]) {
        pair[0].memory.guardStrike={id:enemy.id,hits:5000,until:ctx.Game.time+30,
            flat:5,attack:32,ranged:1,heal:25,support:1};
        ctx.runGatePair(room,pair,cfg);
        assert.equal(pair[0].memory.guardStrike,undefined);
    }
    assert.deepEqual(hits,["runner","runner"]);
    delete room._jointGateFocus;
    assert.equal(ctx.jointGateTarget(room,cfg,[enemy,unit(16,15,{attack:30})]),undefined);
    room._gatePairs.delete(2);
    assert.equal(ctx.jointGateTarget(room,cfg,[enemy]),undefined);
    for(const shots of [0,1,5,6]){
        const spec=ctx.garrisonBodySpec(1,"A1H1",shots);
        const medic={memory:{tasks:[{taskName:"crossShardGarrison",formation:"A1H1"}]},
            body:spec.body.map(type=>({type,hits:100,boost:BOOSTS[type]}))};
        assert.equal(medic.body.length,50);
        assert.ok(ctx.garrisonBodyReady(medic,1));
        delete medic.body[0].boost;
        assert.equal(ctx.garrisonBodyReady(medic,1),false);
    }
}

// A guard waiting behind three busy spawns takes the first free slot.
{
    const {ctx,spawnCalls}=load(),api=ctx.CrossShardGarrison;
    const cfg=configure(ctx,{singleSquad:true,keeper:{x:46,y:18,firstWave:1},landingGate:false});
    const room=ctx.Game.rooms.W31N55=makeRoom('W31N55',{occupied:true,spawns:3});
    api.ensure(cfg);
    assert.equal(cfg.dispatchError,'waiting spawn capacity');
    ctx.Game.time++;
    room.spawn[0].spawning=null;
    api.exec();
    assert.equal(spawnCalls.length,1);
    assert.equal(spawnCalls[0].tasks[0].slot,0);
    ctx.Game.time++;room.spawn[1].spawning=null;api.exec();
    assert.equal(spawnCalls.length,2);
    assert.equal(spawnCalls[1].tasks[0].slot,1);
    ctx.Game.time++;room.spawn[2].spawning=null;api.exec();
    assert.equal(spawnCalls.length,2);
}

// A waiting relief batch can bring one replacement forward, never a third wave.
{
    const {ctx,spawnCalls}=load(),api=ctx.CrossShardGarrison;
    const cfg=configure(ctx,{singleSquad:true,keeper:{x:46,y:18,firstWave:1}});
    ctx.Game.rooms.W31N55=makeRoom('W31N55');
    api.ensure(cfg);
    const wave=cfg.wave;
    ctx.Game.creeps={builder:{name:'builder',ticksToLive:1300,memory:{roomName:cfg.roomName,
        role:'crossShardBuilder',tasks:[{taskName:'moveCrossShardByPath',path:cfg.path.path}]}}};
    delete ctx.Game._crossGarrisonUnits;
    Object.assign(cfg.remote,{open:true,escort:true,formation:'A1H1',
        members:[[0,'a',950,true,wave,true],[1,'h',1000,true,wave,true]]});
    api.ensure(cfg);
    assert.notEqual(cfg.wave,wave);
    api.ensure(cfg);
    assert.equal(spawnCalls.length,4);
}

// Only inbound replacements escort. Posted guards never leave home.
{
    const {ctx,spawnCalls}=load(),pro=ctx.CrossShardGarrison;
    const cfg=configure(ctx,{singleSquad:true,keeper:{x:46,y:18,firstWave:1},entryGate:{x:0,y:18}});
    ctx.Game.rooms.W31N55=makeRoom('W31N55');
    pro.ensure(cfg);
    Object.assign(ctx,{FIND_POWER_CREEPS:8,FIND_MY_CONSTRUCTION_SITES:9,FIND_SOURCES:10});
    ctx.Game.shard.name='shard2';
    const home=ctx.Game.rooms.W31N51={name:'W31N51',controller:{my:true},find:()=>[],getHostileCreeps:()=>[]};
    const lane=ctx.Game.rooms.W30N51={name:'W30N51',find:()=>[],getTerrain:()=>({get:()=>0}),getHostileCreeps:()=>foes};
    const flag=ctx.Game.flags.crossShardGuard_W31N51_1A1H={pos:new ctx.RoomPosition(48,26,home.name)};
    const hostile=type=>({pos:new ctx.RoomPosition(8,40,lane.name),getActiveBodyparts:t=>t===type?30:0});
    const foes=[hostile('attack'),hostile('heal')];
    ctx.Game.map.findExit=n=>n===home.name?3:7;
    const moves=[];
    const actors=spawnCalls.map(({name},i)=>{
        const c=ctx.Game.creeps[name];c.memory.tasks.pop();c.room=home;c.spawning=false;c.ticksToLive=900;
        c.lastTask=()=>c.memory.tasks[0];c.pos=new ctx.RoomPosition(48-i,26,home.name);
        c.pos.isNearTo=o=>ctx.garrisonRange(c,o)<=1;c.pos.isEqualTo=o=>ctx.garrisonRange(c,o)===0;
        c.pos.getRangeTo=o=>ctx.garrisonRange(c,o);c.pos.getDirectionTo=()=>3;c.pos.isBorder=()=>false;
        c.getActiveBodyparts=t=>c.body.filter(b=>b.type===t).length;
        c.moveTo=p=>{moves.push([p.x,p.y]);return 0;};c.move=()=>0;c.heal=()=>0;c.hits=c.hitsMax=5000;
        return c;
    });
    delete ctx.Game._crossGarrisonUnits;
    // Posted guards do not leave the flag even with a visible hostile pair.
    actors.forEach(c=>{c.pos.nearPos=()=>[];});
    pro.defend(actors[0],pro.spec(actors[0]));
    assert.ok(!moves.some(([x])=>x===49));
    assert.equal(ctx.patrolPair,undefined);
    const place=(c,r,x,y)=>{c.room=r;Object.assign(c.pos,{x,y,roomName:r.name});};
    const steps=[];
    place(actors[0],home,49,19);place(actors[1],home,48,19);
    actors[0].pos.isBorder=()=>true;
    actors[0].pos.nearPos=()=>[];
    actors[1].pos.nearPos=()=>[{x:47,y:20,walkable:()=>true,isBorder:()=>false}];
    actors.forEach(c=>{c.move=()=>{steps.push(c.name);return 0;};});
    ctx.runGatePair(home,actors,cfg,{front:flag.pos,medic:actors[1].pos});
    assert.deepEqual(steps,[actors[1].name,actors[0].name],'medic clears an occupied landing instead of swapping onto the exit');
    actors[0].pos.isBorder=()=>false;
    const first=ctx.Game.rooms.W30N50={name:'W30N50',find:()=>[],getHostileCreeps:()=>[]};
    const portal=cfg.path.path[0];
    cfg.portalStage={};cfg.remote.escort=true;
    const workers=['one','two'].map((name,i)=>{
        const c=ctx.Game.creeps[name]={name,memory:{role:'crossShardBuilder',roomName:home.name,tasks:[{taskName:'moveCrossShardByPath',path:[portal]}]},
            pos:new ctx.RoomPosition(28-i,9,first.name),ticksToLive:750,hits:4800,hitsMax:4800,
            lastTask:()=>({taskName:'moveCrossShardByPath',path:[portal]})};
        c.pos.isBorder=()=>false;
        c.moveTo=(p,o)=>moves.push([c.name,p.x,p.y,o.range]);
        return c;
    });
    const walls=new Set();
    ctx.escortBounds({set:(x,y,v)=>{if(v===255)walls.add(x+":"+y);}}, {x:12,y:0},0);
    assert.ok(walls.has('0:18') && walls.has('11:0') && !walls.has('12:0'));
    cfg.remote.members=[[0,"oldA",290,true,1,true],[1,"oldH",400,true,1,true]];
    const late=ctx.Game.creeps.late={...workers[0],name:'late',pos:new ctx.RoomPosition(3,3,'W30N53')};
    workers[1].pos.x=4;
    assert.equal(ctx.escortManifest(pro,cfg,actors,portal),false,'allow time for a second builder when covered');
    cfg.remote.members[0][2]=135;
    assert.equal(ctx.escortManifest(pro,cfg,actors,portal),true,'shorter guard lifetime ends the wait');
    assert.deepEqual(Array.from(cfg.portalStage.manifest.workers),['one'],'urgent pair takes the worker already at the portal');
    delete cfg.portalStage.manifest;
    cfg.remote.members[0][2]=290;
    ctx.Game.time+=101;
    assert.equal(ctx.escortManifest(pro,cfg,actors,portal),true);
    assert.deepEqual(Array.from(cfg.portalStage.manifest.workers),['one'],'do not abandon a waiting worker on timeout');
    assert.equal(ctx.postedPairLife({wave:5,remote:{members:[[0,'a',400,true,1],[1,'h',500,true,2]]}}),0);
    cfg.portalStage={};
    workers[1].pos.x=27;
    cfg.remote.members=[];
    assert.equal(ctx.escortManifest(pro,cfg,actors,portal),true,'two ready builders depart without waiting for a third');
    delete ctx.Game.creeps.late;
    const task=pro.spec(actors[0]);
    assert.deepEqual(Array.from(task.escort.workers),['one','two']);
    const reports=[];
    ctx.ManagerCrossShard.addCrossShardRequest=(_,r)=>reports.push(r.data);
    cfg.landingExits={W30N50:{x:12,y:0}};
    actors.forEach((c,i)=>{place(c,first,12,6+i);c.moveTo=(p,o)=>moves.push([c.name,p.x,p.y,o.range]);});
    const step=()=>{ctx.Game.time++;moves.length=0;return ctx.escortStep(pro,cfg,task);};
    workers.forEach(c=>delete ctx.Game.creeps[c.name]);
    assert.equal(step(),true);assert.equal(reports.at(-1).ready,true);
    assert.equal(moves.length,0,'guards wait at landing for named workers');
    ctx.Game.time+=15;
    step();assert.ok(cfg.escort && !cfg.escort.departed,'without old guards the clearance still allows a real portal crossing');
    ctx.Game.shard.name='shard3';
    cfg.portalCrew={wave:cfg.wave,names:task.escort.guards,manifest:task.escort};
    const signal=reports.at(-1);
    assert.equal(pro.receiveEscort({...signal,wave:cfg.wave-1}),false);
    assert.equal(pro.receiveEscort({...signal,guards:['fake','other']}),false);
    assert.equal(pro.receiveEscort(signal),true);
    assert.equal(cfg.portalCrew.accepting,true);
    ctx.Game.shard.name='shard2';
    workers.forEach((c,i)=>{ctx.Game.creeps[c.name]=c;place(c,first,12,8+i);});
    foes.length=0;
    step();assert.ok(moves.some(m=>m[0]==='one' && m[2]===0 && m[3]===1));
    assert.equal(ctx.escortStep(pro,cfg,task),true);
    assert.equal(moves.filter(m=>m[0]==='one').length,1,'only one command per worker');
    assert.equal(reports.at(-1).ready,false,'close clearance after assembly');
    place(actors[0],lane,12,47);place(actors[1],first,12,1);
    step();assert.ok(!moves.some(m=>m[0]==='one'&&m[3]===0),'do not cross with one guard');
    actors.forEach((c,i)=>place(c,lane,12+i,47));
    step();assert.ok(moves.some(m=>m[0]==='two'&&m[3]===0),'tail crosses once both guards are inside');
    actors.forEach((c,i)=>place(c,lane,12+i,35));
    workers.forEach((c,i)=>place(c,lane,14+i,35));
    const ambush=hostile('attack');ambush.pos.x=19;ambush.pos.y=35;foes.push(ambush);
    step();
    assert.ok(moves.some(m=>m[0]===actors[0].name && m[1]===16 && m[2]===35),'screen behind the tail');
    assert.ok(moves.some(m=>m[0]==='one'&&m[1]===0&&m[2]===18),'workers still head to the home gate');
    foes.length=0;
    actors.forEach((c,i)=>place(c,home,47-i,18));
    place(workers[0],home,48,19);place(workers[1],lane,1,18);
    step();assert.ok(cfg.escort,'stay on the home side until the last worker arrives');
    assert.ok(moves.some(m=>m[0]==='two'&&m[3]===0));
    place(workers[1],home,49,18);assert.equal(step(),true,'border arrival is not safe delivery');
    assert.ok(moves.some(m=>m[0]==='two' && m[1]<48));
    place(workers[1],home,48,18);assert.equal(step(),true);
    workers.forEach((c,i)=>place(c,home,46,18+i));assert.equal(step(),false);
    assert.equal(cfg.escort,undefined);assert.equal(task.escort,undefined);
    assert.equal(flag.pos.roomName,home.name);
}
console.log("w31-dual-cohort.test.cjs: ok");

// A remote melee at the opposite exit must not separate a boosted pair.
{
    const {ctx,spawnCalls}=load(),api=ctx.CrossShardGarrison;
    const cfg=configure(ctx,{singleSquad:true,keeper:{x:46,y:18,firstWave:1}});
    ctx.Game.rooms.W31N55=makeRoom('W31N55');api.ensure(cfg);
    const from=ctx.Game.rooms.W30N52={name:'W30N52',find:k=>k===5?[{x:3,y:49}]:[]};
    const foe={pos:{x:17,y:42,roomName:'W30N51'},getActiveBodyparts:t=>t===ctx.ATTACK?20:0};
    const dest=ctx.Game.rooms.W30N51={name:'W30N51',find:()=>[],getHostileCreeps:()=>[foe]};
    ctx.Game.map.findExit=()=>5;
    const moves=[];
    const pair=spawnCalls.map(({name},i)=>{
        const c=ctx.Game.creeps[name];c.memory.tasks.pop();c.spawning=false;c.room=i?from:dest;
        c.pos={x:i?3:2,y:i?48:1,roomName:c.room.name,isEqualTo:()=>false,isNearTo:()=>true};
        c.moveTo=p=>moves.push([p.x,p.y]);c.lastTask=()=>c.memory.tasks[0];return c;
    });
    const task=api.spec(pair[1]);
    assert.equal(ctx.garrisonRejoinStep(pair[1],task,pair,false),true);
    assert.deepEqual(moves,[[3,49]]);
    dest.controller={owner:{username:'other'}};
    assert.equal(ctx.garrisonRejoinStep(pair[1],task,pair,false),false);
    delete dest.controller;foe.pos.y=2;foe.pos.x=3;
    assert.equal(ctx.garrisonRejoinStep(pair[1],task,pair,false),false);
}

// Landing shard: a broad alternate exit can split the pair before roomExit is set.
{
    const {ctx,spawnCalls}=load(),api=ctx.CrossShardGarrison;
    const cfg=configure(ctx,{singleSquad:true,keeper:{x:46,y:18,firstWave:1}});
    ctx.Game.rooms.W31N55=makeRoom("W31N55");api.ensure(cfg);
    ctx.Game.shard.name="shard2";
    const from=ctx.Game.rooms.W30N50={name:"W30N50",find:k=>k===1?[{x:12,y:0},{x:19,y:0}]:[]};
    const foe={pos:{x:10,y:43,roomName:"W30N51"},getActiveBodyparts:t=>t===ctx.ATTACK?30:0};
    const dest=ctx.Game.rooms.W30N51={name:"W30N51",find:()=>[],getHostileCreeps:()=>[foe]};
    ctx.Game.map.findExit=()=>1;
    const moves=[];
    const pair=spawnCalls.map(({name},i)=>{
        const c=ctx.Game.creeps[name];c.memory.tasks.pop();c.spawning=false;c.room=i?from:dest;
        c.pos={x:19,y:i?1:48,roomName:c.room.name,isEqualTo:()=>false,isNearTo:()=>true,isBorder:()=>false};
        c.moveTo=p=>moves.push([p.x,p.y]);c.lastTask=()=>c.memory.tasks[0];c.heal=()=>0;c.getActiveBodyparts=t=>c.body.filter(p=>p.type===t).length;return c;
    });
    const task=api.spec(pair[1]);
    api.travelPair(pair[1],task,true,pair);
    assert.deepEqual(moves,[[19,0]]);
    const step=()=>ctx.garrisonRejoinStep(pair[1],task,pair,true);
    foe.pos.x=18;assert.equal(step(),false);
    foe.pos.x=10;dest.controller={owner:{username:"other"}};assert.equal(step(),false);
    delete dest.controller;dest.find=k=>k===ctx.FIND_HOSTILE_POWER_CREEPS?[{}]:[];
    assert.equal(step(),false);
    dest.find=()=>[];task.formation="A2H2";assert.equal(step(),false);
}

// Replay 78884124: both medics remain behind the two alternating fronts.
{
    const {ctx}=load(), room={name:"W30N51",getHostileCreeps:()=>[]};
    const wave=[[4,33],[6,35],[5,34],[5,35]].map(([x,y])=>({
        room,hits:5000,hitsMax:5000,pos:{x,y,roomName:room.name,isBorder:()=>false,
            findPathTo:()=>[{x:4,y:32}],getDirectionTo:(a,b)=>[a,b]},
        move(p){this.dest=p;}
    }));
    const step=()=>ctx.advanceGateChain(room,wave,{x:0,y:18});
    wave[1].fatigue=1;assert.equal(step(),false);wave[1].fatigue=0;
    room.getHostileCreeps=()=>[{pos:{x:6,y:30},getActiveBodyparts:()=>1}];
    assert.equal(step(),false);
    room.getHostileCreeps=()=>[];
    assert.equal(step(),true);
    assert.deepEqual(wave.map(c=>c.dest),[[4,32],[5,34],[4,33],[6,35]]);
    assert.ok(wave.every(c=>c._gateChainTick===ctx.Game.time));
}

// 78893004: both A2H2 fronts crossed an alternate exit while their medics
// stayed behind. A marked gate column has the same two-person crossing rules.
{
    const {ctx,spawnCalls}=load(),api=ctx.CrossShardGarrison;
    const cfg=configure(ctx,{singleSquad:true,keeper:{x:46,y:18,firstWave:1}});
    cfg.remote.formation="A2H2";
    ctx.Game.rooms.W31N55=makeRoom("W31N55");api.ensure(cfg);
    const moves=[];
    const from=ctx.Game.rooms.W30N50={name:"W30N50",find:k=>k===1?[{x:22,y:0}]:[]};
    const foe={pos:{x:12,y:39,roomName:"W30N51"},getActiveBodyparts:t=>t===ctx.ATTACK?30:0};
    const dest=ctx.Game.rooms.W30N51={name:"W30N51",find:()=>[],getHostileCreeps:()=>[foe]};
    ctx.Game.map.findExit=()=>1;
    const pair=spawnCalls.slice(2,4).map(({name},i)=>{
        const c=ctx.Game.creeps[name];c.memory.tasks.pop();c.spawning=false;c.room=i?from:dest;
        c.pos={x:22,y:i?1:48,roomName:c.room.name,isEqualTo:()=>false,isNearTo:()=>true,isBorder:()=>false};
        c.moveTo=p=>moves.push([p.x,p.y]);c.lastTask=()=>c.memory.tasks[0];return c;
    });
    const task=api.spec(pair[1]);
    assert.equal(task.gateColumn,true);
    assert.equal(ctx.originGuardLane(dest,task),true);
    ctx.Game.shard.name="shard2";
    const step=()=>ctx.garrisonRejoinStep(pair[1],task,pair,true);
    assert.equal(step(),true);
    assert.deepEqual(moves,[[22,0]]);
    assert.equal(step(),false,"another medic cannot claim the same tile this tick");
    delete from._guardRejoinExits;
    foe.pos.x=22;foe.pos.y=45;assert.equal(step(),false);
    foe.pos.x=12;dest.controller={owner:{username:"enemy"}};assert.equal(step(),false);
    delete dest.controller;pair[0].body[0].hits=0;assert.equal(step(),false);
}

{
    const {ctx}=load();
    const names=["south","north","east","portal","upper"];
    const flag={memory:{nodePatrol:names}};
    ctx.Game.map.describeExits=n=>({south:["portal"],portal:["south","east"],east:["upper","portal"],upper:["east","north"],north:["upper"]})[n];
    const info=Object.fromEntries(names.map((n,i)=>[n,{node:{x:20,y:20,roomName:n},tick:ctx.Game.time,priority:5-i,foes:[]}]));
    info.north.node=undefined;
    info.north.respawn=ctx.Game.time+195;
    info.north.foes=[{d:25}];
    assert.equal(ctx.patrolDestination(flag,info,"east"),"north","pre-position two rooms ahead");
    assert.equal(ctx.patrolDestination(flag,info,"upper","north"),"north","do not turn back on the final leg");
    info.north.respawn=ctx.Game.time-1;
    assert.equal(ctx.patrolDestination(flag,info,"upper","north"),"north","ruin-to-node gap");
    info.north.node={x:20,y:20,roomName:"north"};
    info.north.loss=true;
    assert.equal(ctx.patrolDestination(flag,info,"east"),"north");
    assert.deepEqual(Array.from(ctx.patrolRoute("east","north",names)),["east","upper","north"]);
    info.north.tick-=30;
    info.south.foes=[{d:3}];
    assert.equal(ctx.patrolDestination(flag,info,"east"),"south");
    info.portal.owned=true;
    assert.equal(ctx.patrolDestination(flag,info,"east"),"east");
    const room={name:"east",getTerrain:()=>({get:()=>0}),find:()=>[]};
    const pos=(x,y)=>({x,y,roomName:"east",isBorder:()=>false,isNearTo:p=>ctx.garrisonRange({x,y},p)<=1,
        isEqualTo:p=>x===p.x&&y===p.y,getDirectionTo:()=>3});
    const mk=(x,y)=>({pos:pos(x,y),room,name:x+"-"+y,hits:5000,hitsMax:5000,move:()=>0});
    const a=[mk(10,10),mk(10,11)],h=[mk(11,10),mk(11,11)];
    let moves=0;
    ctx.garrisonNavigateSquare=crew=>{assert.equal(crew.length,4);moves++;return true;};
    assert.equal(ctx.marchGuardSquare(room,a,h,pos(20,20)),true);
    assert.equal(moves,1);
    h[0].fatigue=2;
    assert.equal(ctx.marchGuardSquare(room,a,h,pos(20,20)),true);
    assert.equal(moves,1);
    assert.equal(ctx.marchGuardSquare(room,a,h.slice(0,1),pos(20,20)),false);
}

{
    const {ctx}=load();
    const crew=[1,2,3,4].map(()=>({room:{name:"B"},pos:{isBorder:()=>false}}));
    const cross={from:"A",to:"B"};
    assert.equal(ctx.patrolCrossed(crew,cross),true);
    crew[3].pos.isBorder=()=>true;
    assert.equal(ctx.patrolCrossed(crew,cross),false,"retain crossing while the last medic is on the rail");
    crew[3].room.name="A";
    crew[3].pos.isBorder=()=>false;
    assert.equal(ctx.patrolCrossed(crew,cross),false);
}
