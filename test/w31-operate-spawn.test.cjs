const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = name => fs.readFileSync(path.join(__dirname,"../modules",name+".js"),"utf8");
function make() {
    const ctx = {Game:{shard:{name:"shard3"},time:1000,powerCreeps:{}},Memory:{crossShardGarrisons:{}},
        _: {keys:Object.keys},Creep:function(){},PowerCreep:function(){},PWR_OPERATE_SPAWN:2,
        PWR_OPERATE_STORAGE:4,PWR_GENERATE_OPS:1,PWR_OPERATE_FACTORY:19,RESOURCE_OPS:"ops",
        POWER_INFO:{2:{ops:100,range:3,cooldown:300},4:{ops:100}},
        ERR_NOT_IN_RANGE:-9,OK:0,LOCAL_SHARD_NAME:"shard3",MIN_CPU:true};
    ctx.global=ctx;
    vm.createContext(ctx);
    for(const name of ["prototype_powerCreep","strategy_factoryPowerCreep"])
        vm.runInContext("(()=>{"+source(name)+"})();",ctx,{filename:name});
    const spawn=(name,remainingTime,effects=[])=>({id:name,name,my:true,spawning:{name:"unit",remainingTime},effects});
    const room={name:"W31N55",my:true,powerSpawn:{},controller:{isPowerEnabled:true},spawn:[
        spawn("Spawn2",10,[{power:2,level:1,ticksRemaining:700}]),spawn("Spawn6",120),spawn("Spawn10",35)],
        storage:{store:{ops:2332,getUsedCapacity:()=>2480000},effects:[{power:4,ticksRemaining:400}]}};
    const calls=[];
    const pc=Object.assign(new ctx.PowerCreep(),{
        name:"P7",room,mainRoom:()=>room,shard:"shard3",ticksToLive:2600,
        memory:{role:"OPF",roomName:room.name,tasks:[{taskName:"goToNearPop"}]},
        store:{ops:412,getFreeCapacity:()=>1500},
        powers:{2:{level:3,cooldown:0},4:{level:4,cooldown:0}},
        popTask(){this.memory.tasks.pop();return this;},
        isFree(){return !this.memory.tasks.length;},headTask(){return this.memory.tasks[0];},
        withdraw(t,k,n){calls.push(["withdraw",k,n]);return 0;},
        usePower(k,t){calls.push(["power",k,t.name]);return this.useCode??0;},
        moveTo(t,opts){calls.push(["move",t.name,opts.range]);return 0;}
    });
    ctx.Game.powerCreeps.P7=pc;
    return {ctx,pc,room,calls};
}
{
    const {ctx,pc,room,calls}=make();
    ctx.StrategyFactoryPowerCreep.execRoom({room,pos:{roomName:room.name},getNameSplit:()=>["OPF","P7"]});
    assert.deepEqual(calls,[["power",2,"Spawn10"]],"earliest next free spawn, excluding an existing effect");
    assert.equal(pc.memory.tasks.length,0);
    assert.equal(pc.memory.spawnService.code,0);
    assert.equal(pc.memory.spawnService.level,3);
    pc.powers[2].cooldown=300;
    assert.equal(pc.serviceReliefSpawn(room),false);
}
{
    const {ctx,pc,room,calls}=make();
    pc.store.ops=254;
    assert.equal(pc.needOpSpawn(),false,"keep enough for storage");
    assert.ok(pc.serviceReliefSpawn(room));
    assert.deepEqual(calls,[["withdraw","ops",146]],"replenish past the storage-reserve threshold");
    pc.store.ops=400;
    room.storage.effects[0].ticksRemaining=20;
    assert.equal(pc.serviceReliefSpawn(room),false,"do not preempt expiring storage power");
    room.storage.effects[0].ticksRemaining=220;
    pc.memory.tasks=[{taskName:"OpFactory"}];
    assert.equal(pc.serviceReliefSpawn(room),false);
    pc.memory.tasks=[];
    pc.useCode=-9;
    assert.ok(pc.serviceReliefSpawn(room));
    assert.deepEqual(calls.at(-1),["move","Spawn10",3]);
    pc.ticksToLive=900;
    assert.equal(pc.serviceReliefSpawn(room),false);
    pc.ticksToLive=2600;
    room.controller.isPowerEnabled=false;
    assert.equal(pc.serviceReliefSpawn(room),false);
}
{
    const {ctx,pc,room}=make();
    room.spawn[1].spawning=null;
    assert.equal(pc.needOpSpawn(),false,"no idle-room spending");
    const cfg=ctx.Memory.crossShardGarrisons.W31N51={active:true,dispatchEnabled:true,spawnRoom:room.name,
        remote:{open:true,observedAt:Date.now()},wave:1,roster:{0:{}}};
    assert.equal(pc.needOpSpawn(),room.spawn[1],"pending guarded wave has priority on an idle spawn");
    cfg.remote.observedAt-=160000;
    assert.equal(pc.needOpSpawn(),false);
    room.spawn[1].spawning={name:"unit",remainingTime:14};
    room.spawn[1].effects=[{effect:2,ticksRemaining:120}];
    assert.equal(pc.needOpSpawn(),room.spawn[2]);
    room.spawn[2].effects=[{power:2,ticksRemaining:1}];
    assert.equal(pc.needOpSpawn(),false);
    room.spawn[1].effects[0].ticksRemaining=0;
    assert.equal(pc.needOpSpawn(),room.spawn[1]);
}
console.log("W31N55 relief OPF checks passed");

{
    const {ctx,pc,room}=make();
    room.spawn[1].spawning=null;
    const g=ctx.Memory.crossShardGarrisons.W31N51={active:true,dispatchEnabled:true,spawnRoom:room.name,
        remote:{open:true,observedAt:Date.now()},formation:"A1H1",wave:1,roster:{0:{},1:{}}};
    assert.equal(pc.needOpSpawn(),false,"a full pair is not two missing members");
    delete g.roster[1];
    assert.equal(pc.needOpSpawn(),room.spawn[1]);
    delete g.remote.observedAt;
    assert.equal(pc.needOpSpawn(),false);
    g.remote.observedAt=Date.now()+60000;
    assert.equal(pc.needOpSpawn(),false);
    ctx.ManagerFlags={getFlagsByPrefix:()=>[{getRoomName:()=>room.name}]};
    ctx.isCpuFeatureEnabled=()=>false;
    assert.equal(pc.needOpSpawn(),false,"suspended PB missions cannot spend spawn OPS");
}
