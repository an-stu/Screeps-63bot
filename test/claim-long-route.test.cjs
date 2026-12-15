const assert=require("node:assert/strict");
const vm=require("node:vm"),fs=require("node:fs");
const code=fs.readFileSync(require.resolve("../modules/strategy_claim.js"),"utf8");

function fixture() {
    const from="E23S29",via="E24S28",to="E23S19";
    const flag={name:"claim",pos:{roomName:to,x:12,y:15},memory:{}};
    const home={name:from,my:true,spawn:[{}],energyCapacityAvailable:850,find:()=>[]};
    const mine={name:via,controller:{reservation:{username:"miner"}},find:()=>[]};
    const dest={name:to,controller:{pos:{x:35,y:12,roomName:to}},find:()=>[]};
    const spawns=[],observed=[];
    const Game={time:500,rooms:{[from]:home,[via]:mine},flags:{claim:flag},creeps:{},
        map:{getRoomLinearDistance:()=>10,findRoute(a,b,opts){
            return opts.routeCallback(via)===Infinity?-2:[{room:via},{room:to}];
        }}};
    const ctx={Game,Memory:{betterMoveAvoidRooms:[via]},BetterMove:{getAvoidRoomsMap:()=>({[via]:1})},
        CREEP_LIFE_TIME:1500,CREEP_CLAIM_LIFE_TIME:600,OK:0,MOVE:"move",CLAIM:"claim",
        FIND_HOSTILE_CREEPS:1,ATTACK:"attack",RANGED_ATTACK:"ranged_attack",
        StationObserver:{requestRoom:n=>{observed.push(n);return from;}},
        StationHive:{trySpawn:(h,target,body,role,tasks)=>{spawns.push({body,role,tasks});return role;}}};
    ctx.global=ctx;
    vm.runInNewContext(code,ctx);
    const api=ctx.StrategyClaim;
    return {ctx,Game,home,mine,dest,flag,spawns,observed,api,via,from,to,
        run:()=>api.longClaim(flag),state:()=>ctx.Memory.claimOperations[to].state};
}
{
    const w=fixture();
    delete w.Game.rooms[w.via];
    w.run();
    assert.deepEqual(w.observed,[w.via]);
    assert.equal(w.spawns.length,0);
    w.Game.rooms[w.via]=w.mine;
    w.run();
    assert.equal(w.spawns[0].role,"scouter");
    const c={name:"scouter",room:w.dest,memory:w.spawns[0],ticksToLive:943,
        lastTask:()=>c.memory.tasks[0],pos:{isNearTo:()=>true},suicide(){delete w.Game.creeps[c.name];}};
    w.Game.creeps.scouter=c;
    w.run();
    assert.equal(w.spawns.length,1);
    w.Game.time+=557;
    w.api.travelClaim(c);
    assert.equal(w.flag.memory.claimSurvey.elapsed,557);
    delete w.Game.rooms[w.via];
    w.run();
    assert.equal(w.state(),"OBSERVING_PASSAGE");
    w.Game.rooms[w.via]=w.mine;
    w.run();
    assert.deepEqual([...w.spawns[1].body],["move","move","move","move","move","claim"]);
    assert.deepEqual(w.ctx.Memory.betterMoveAvoidRooms,[w.via]);
    let intents=0;
    c.memory=w.spawns[1];
    c.claimController=()=>{intents++;return 0;};
    w.api.travelClaim(c);
    assert.equal(intents,1);
    w.dest.controller.reservation={username:"someone"};
    w.api.travelClaim(c);
    assert.equal(intents,1);
    assert.equal(w.state(),"BLOCKED_CLAIM_THREAT");
}
for(const reason of ["armed","owned","permanent","unreserved"]) {
    const w=fixture();
    if(reason==="armed")w.mine.find=()=>[{getActiveBodyparts:p=>p==="ranged_attack"?1:0}];
    if(reason==="owned")w.mine.controller.owner={username:"other"};
    if(reason==="permanent")w.ctx.Memory.betterMoveAvoidRooms=[];
    if(reason==="unreserved")delete w.mine.controller.reservation;
    w.run();
    assert.equal(w.spawns.length,0,reason);
}
{
    const w=fixture();
    const s=w.flag.memory.claimSurvey={route:[w.from,w.via,w.to],tick:500,elapsed:590};
    w.run();
    assert.equal(w.state(),"BLOCKED_CLAIM_DISTANCE");
    assert.equal(w.spawns.length,0);
    s.elapsed=545;
    s.route=[w.from,"E24S29",w.to];
    w.run();
    assert.equal(w.spawns[0].role,"scouter","a different corridor needs its own measurement");
}
{
    const w=fixture();
    w.Game.map.getRoomLinearDistance=()=>2;
    assert.equal(w.api.longClaim(w.flag,w.home),false);
    assert.equal(w.spawns.length,0);
}
console.log("Long claim route checks passed");
{
    const w=fixture();
    w.run();
    w.Game.time+=40;
    w.run();
    assert.equal(w.state(),"SCOUT_LOST");
    w.run();
    assert.equal(w.spawns.length,1);
}
{
    const w=fixture();
    w.run();
    const t=w.spawns[0].tasks[0];
    let moves=0,plans=0;
    Object.assign(w.ctx,{
        RoomPosition:class {constructor(x,y,roomName){Object.assign(this,{x,y,roomName});}},
        PathFinder:{search(p,goal,opts){
            plans++;
            assert.equal(opts.roomCallback("W1N9"),false);
            return {path:[{roomName:w.from,x:8,y:9},{roomName:w.from,x:9,y:9}]};
        }}
    });
    const c={room:w.home,pos:{roomName:w.from,x:7,y:9,getRangeTo(x){return x-this.x;},getDirectionTo:()=>3},
        lastTask:()=>t,move(){moves++;return 0;},suicide(){return 0;}};
    w.api.travelClaim(c);
    c.pos.x++;
    w.api.travelClaim(c);
    assert.equal(moves,2);
    assert.equal(plans,1);
    w.mine.find=()=>[{getActiveBodyparts:()=>1}];
    w.api.travelClaim(c);
    assert.equal(moves,2,"sudden threat blocks even a cached step");
    assert.equal(w.state(),"BLOCKED_CLAIM_PASSAGE");
}
{
    const w=fixture();
    w.ctx.ManagerFlags={getFlagsByPrefix:()=>[w.flag]};
    Object.assign(w.ctx,{FIND_MY_CONSTRUCTION_SITES:2,STRUCTURE_SPAWN:"spawn"});
    Object.assign(w.home,{level:7,creeps:()=>[{}]});
    Object.assign(w.dest,{my:true,spawn:[],find:type=>type===2?[{structureType:"spawn",pos:{x:6,y:21}}]:[]});
    w.dest.controller.my=true;
    w.Game.rooms[w.to]=w.dest;
    w.flag.memory.claimSurvey={tick:1,route:[w.from,w.via,w.to]};
    const plan=w.api.aidPlan(w.dest);
    assert.equal(plan.home,w.home);
    const task=plan.tasks[0];
    assert.deepEqual([task.aid,task.x,task.y],[true,6,21]);
    assert.deepEqual([...task.route],[w.from,w.via,w.to]);
    const c={lastTask:()=>task,room:w.dest,popTask(){this.ready=true;}};
    w.api.travelClaim(c);
    assert.equal(c.ready,true);
    w.mine.find=()=>[{getActiveBodyparts:()=>1}];
    assert.equal(w.api.aidPlan(w.dest),undefined);
    w.home.creeps=()=>[];
    w.mine.find=()=>[];
    assert.equal(w.api.aidPlan(w.dest),undefined);
}
{
    const w=fixture();
    w.ctx.UtilsTask={taskData:taskName=>({taskName})};
    w.dest.controller.my=true;
    w.Game.rooms[w.to]=w.dest;
    const t={taskName:"claimRoute",id:w.flag.name,aid:true,roomName:w.to,route:[w.from,w.via,w.to]};
    const c={room:w.home,memory:{tasks:[t]},lastTask:()=>t,ticksToLive:900,
        suicide(){throw Error("aid worker must never suicide on a blocked route")}};
    w.mine.find=()=>[{getActiveBodyparts:()=>1}];
    w.Game.map.findRoute=(a,b,o)=>{
        assert.equal(o.routeCallback(w.via),Infinity);
        return [{room:"E20S20"},{room:w.to}];
    };
    w.api.travelClaim(c);
    assert.equal(t.route[1],"E20S20");
    w.Game.rooms.E20S20=w.mine;
    w.api.travelClaim(c);
    assert.equal(c.memory.tasks[0].taskName,"recycleCreep");
    assert.equal(c.memory.roomName,w.from);
}
