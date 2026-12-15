const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function fixture(bucket=5000){
    const objects={},home={name:'E1S1',my:true,hashCode:()=>0,memory:{}};
    const ctx={Game:{shard:{name:'shard3'},time:6000,cpu:{bucket},creeps:{},flags:{},rooms:{E1S1:home},
        map:{getRoomLinearDistance:()=>2},getObjectById:id=>objects[id],_flagPerfixMap:{deposit:[],powerBank:[]}},
        Memory:{},Creep:function(){},ATTACK:'attack',ATTACK_POWER:30,WORK:'work',BOOSTS:{attack:{UH2O:{attack:3}}},
        RESOURCE_MIST:'mist',OK:0,_:{values:Object.values},taskDispatchThrottle:false};
    ctx.global=ctx;
    for (const file of ['manager_flags','strategy_powerBank','strategy_deposits'])
        vm.runInNewContext('(function(){'+fs.readFileSync(path.resolve(__dirname,'../modules/'+file+'.js'),'utf8')+'\n})()',ctx);
    const add=(kind,i,extra={})=>{
        const name=kind+'_'+i,id='id'+i,roomName='E'+i+'S10';
        const flag=ctx.Game.flags[name]={name,getRoomName:()=>home.name,pos:{roomName},
            memory:{id,roomName,disappearTime:11000,power:7000,lastCooldown:i,...extra}};
        ctx.Game._flagPerfixMap[kind].push(flag);
        return flag;
    };
    return {ctx,home,objects,add,api:ctx.ResourceDispatch,pb:ctx.StrategyPowerBank};
}
for (const [bucket,d,p] of [[0,0,0],[3000,0,0],[3001,0,2],[4999,0,2],[5000,1,2],
    [5001,2,2],[6500,3,3],[8000,5,4],[10000,5,4]]){
    const {api,add}=fixture(bucket);
    for(const [kind,max] of [['deposit',d],['powerBank',p]]){
        const flags=Array.from({length:9},(_,i)=>add(kind,i));
        assert.equal(flags.filter(f=>api.allows(kind,f)).length,max,kind+bucket);
    }
}
{
    const {api,ctx}=fixture(4900);
    const tick=b=>{delete ctx.Game._resourceTier;ctx.Game.cpu.bucket=b;return api.limit('deposit')};
    assert.equal(tick(4900),0);assert.equal(tick(5001),1);assert.equal(tick(5300),2);
    assert.equal(tick(4999),0);
    ctx.MIN_CPU=true;assert.equal(tick(9000),0);
    ctx.Game.shard.name='shard2';assert.equal(api.limit('powerBank'),Infinity);
}
{
    const {api,ctx,add}=fixture(5000);
    const old=add('deposit',1,{lastCooldown:55}), fresh=add('deposit',2);
    ctx.Game.creeps.a={memory:{tasks:[{flagName:old.name},{taskName:'boostCreepBodyPart'}]}};
    assert.equal(api.allows('deposit',fresh),false);
    assert.equal(api.allows('deposit',old),true);
}
{
    const {ctx,objects,add,pb,home}=fixture(200);
    const f=add('powerBank',1,{attacker:{0:'a'},healer:{0:'h'},index:1,lastSpawnTime:5940});
    const b=objects.id1={hits:80000};
    objects.a={body:[{type:'attack',hits:100,boost:'UH2O'},{type:'attack',hits:0}],pos:{isNearTo:()=>true},ticksToLive:1100};
    objects.h={ticksToLive:1000};
    assert.equal(pb.waveDamage(f,b),90000);
    const spawned=[];
    ctx.StationHive={trySpawn:(r,n,body,role)=>spawned.push(role)};
    const queue=f.memory.directSpawnQueue={createdAt:6000,spawnList:[{tasks:[{taskName:'AttackerPB'}]},{tasks:[{taskName:'HealerPB'}]}]};
    assert.equal(pb.dispatchPBSpawnQueue(home,f),false);
    queue.spawnList.shift();
    assert.equal(pb.dispatchPBSpawnQueue(home,f),true);
    assert.deepEqual(spawned,['PBer']);
    ctx.ManagerFlags.getFlagsByPrefixAndRoom=()=>[f];
    pb.trySpawnPBCarrier=()=>spawned.push('haul');
    pb.exec(home);
    assert.deepEqual(spawned,['PBer','haul']);
    objects.h.ticksToLive=1;
    pb.exec(home);
    assert.equal(spawned.length,2);
    f.memory.disappearTime=6100;
    assert.equal(pb.canStartWave(f),false);
    f.memory.disappearTime=11000;
    ctx.Game.rooms[f.pos.roomName]={getHostileCreeps:()=>[{pos:{isNearTo:()=>true},getActiveBodyparts:()=>10}]};
    assert.equal(pb.canStartWave(f),false);
}
{
    const {ctx,add,objects}=fixture(100);
    const f=add('deposit',1),task={flagName:f.name,id:f.memory.id,roomName:f.pos.roomName};
    let harvested=0,returned=0;
    objects.id1={lastCooldown:12};
    const unit={headTask:()=>task,room:{name:task.roomName},memory:{concated:true},pos:{isNearTo:()=>true},
        freeCapacity:()=>200,getPartCnt:()=>22,storeUsed:()=>0,harvest:()=>++harvested};
    ctx.ERR_NOT_IN_RANGE=-9;
    ctx.Creep.prototype.harvestDeposit.call(unit);
    assert.equal(harvested,1);
    ctx.StrategyDeposits.sendDepositCreepHome=()=>returned++;
    unit.freeCapacity=()=>0;unit.storeUsed=()=>300;
    ctx.Creep.prototype.harvestDeposit.call(unit);
    assert.equal(returned,1);
}
console.log('shard3 resource dispatch passed');
{
    const {ctx,objects,add}=fixture(4100);
    const f=add('deposit',2);
    const task={flagName:f.name,id:f.memory.id,roomName:f.pos.roomName};
    objects.id2={lastCooldown:21,cooldown:14};
    let attempts=0;
    const unit={headTask:()=>task,room:{name:task.roomName},memory:{concated:true},pos:{isNearTo:()=>true},
        hits:100,hitsMax:100,freeCapacity:()=>300,getPartCnt:()=>22,storeUsed:()=>0,harvest:()=>++attempts};
    ctx.ERR_NOT_IN_RANGE=-9;
    ctx.Creep.prototype.harvestDeposit.call(unit);
    assert.equal(attempts,0);
    objects.id2.cooldown=0;
    ctx.Creep.prototype.harvestDeposit.call(unit);
    assert.equal(attempts,1);
}
