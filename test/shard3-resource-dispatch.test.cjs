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
for (const [bucket,d,p] of [[0,0,0],[3000,0,0],[3001,0,0],[4999,0,0],[5000,1,1],
    [5001,2,1],[6500,3,2],[8000,5,3],[10000,5,3]]){
    const {api}=fixture(bucket);
    for(const [kind,max] of [['deposit',d],['powerBank',p]]){
        let created=0;
        for (let i=0;i<9;i++) api.offer(kind,kind+i,"home",{id:String(i),disappearTime:12000,power:7000},
            ()=>{created++;return true;});
        api.admitSightings();
        assert.equal(created,max,kind+bucket);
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
    const {api,ctx,add,home}=fixture(5000);
    const existing=add('deposit',1,{walkableAroundCnt:1});
    const created=[];
    const offer=()=>api.offer('deposit','deposit_2',home.name,{id:'id2',disappearTime:12000},()=>created.push('new'));
    offer();api.admitSightings();
    assert.equal(created.length,0,'even an unstaffed existing flag owns the last slot');
    ctx.Game._flagPerfixMap.deposit=[];
    offer();api.admitSightings();
    assert.equal(created.length,1,'slot opens after completion');
    ctx.Game.cpu.bucket=0;ctx.MIN_CPU=true;
    const dep=ctx.StrategyDeposits;
    ctx.ManagerFlags.getFlagsByPrefixAndRoom=()=>[existing];
    dep.trySpawnDepositGuardFirst=()=>false;
    dep.trySpawnDepositDefender=()=>{};
    dep.trySpawnHarDeposits=()=>created.push('harvest');
    dep.trySpawnCarryDeposits=()=>created.push('haul');
    home.creeps=()=>[];
    dep.exec(home);
    home.creeps=role=>role==='harDeposits'?[{headTask:()=>({id:existing.memory.id})}]:[];
    dep.exec(home);
    assert.deepEqual(created,['new','harvest','haul']);
}
{
    const {ctx,api,home,pb}=fixture(5000);
    const made=[];
    ctx.Memory.flags={};
    ctx.StationObserver={getClosedMyRoomName:()=>home.name,watchRoom:()=>({})};
    ctx.RoomPosition=class {createFlag(n){made.push(n);return n;}};
    home.storage={store:{power:0}};
    ctx.RESOURCE_POWER='power';
    vm.runInNewContext('Array.prototype.contains=Array.prototype.includes',ctx);
    const data=(i,cd=0)=>({x:i,y:10,id:'node'+i,lastCooldown:cd,disappearTime:11000,power:7500});
    const deposit=i=>ctx.StrategyDeposits.createOrUpdateDepositMission('E1S10',data(i,i));
    deposit(6);deposit(1);deposit(1);
    api.admitSightings();
    assert.deepEqual(made,['deposit_E1S1_E1S10_1_10'],'rank before creating a flag');
    ctx.Game.time++;
    deposit(3);api.admitSightings();
    assert.equal(made.length,1,'accepted but invisible deposit occupies a slot');
    const bank=i=>pb.createOrUpdatePowerBankMission('E2S10',data(i));
    bank(2);bank(3);bank(4);api.admitSightings();
    assert.equal(made.length,2,'only one new bank at the 5000 bucket band');
    ctx.Game.time++;
    bank(4);api.admitSightings();
    assert.equal(made.length,2,'pending banks count only once');
    ctx.MIN_CPU=true;
    const old=ctx.Game.flags[made[1]]={memory:{index:2}};
    pb.createOrUpdatePowerBankMission('E2S10',{...data(2),observedHits:123,disappearTime:9000});
    assert.equal(old.memory.observedHits,123);
    assert.equal(old.memory.index,2);
    const d=ctx.Game.flags[made[0]]={memory:ctx.Memory.flags[made[0]]};
    ctx.StrategyDeposits.createOrUpdateDepositMission('E1S10',data(1,63));
    assert.equal(d.memory.lastCooldown,63);
    assert.equal(made.length,2);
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
    ctx.MIN_CPU=true;
    assert.equal(pb.dispatchPBSpawnQueue(home,f),true);
    assert.deepEqual(spawned,['PBer','PBer']);
    ctx.ManagerFlags.getFlagsByPrefixAndRoom=()=>[f];
    pb.trySpawnPBCarrier=()=>spawned.push('haul');
    pb.exec(home);
    assert.deepEqual(spawned,['PBer','PBer','haul']);
    objects.h.ticksToLive=1;
    pb.exec(home);
    assert.equal(spawned.length,3);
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
{
    const {ctx,api,home}=fixture(5000);
    ctx.Memory.flags={};
    ctx.StationObserver={getClosedMyRoomName:()=>home.name};
    const calls=[];
    ctx.RoomPosition=class {createFlag(n){calls.push(n);return calls.length===1?-8:n;}};
    for (const i of [1,2,3]) ctx.StrategyDeposits.createOrUpdateDepositMission('E1S10',
        {id:'candidate'+i,x:i,y:10,lastCooldown:i,disappearTime:12000});
    api.admitSightings();
    assert.equal(calls.length,2,'failed creation leaves the slot open for the next sighting');
    assert.deepEqual(Object.keys(ctx.Memory.flags),[calls[1]]);
}
{
    const {ctx,api,pb,add,home,objects}=fixture(0);
    ctx.MIN_CPU=true;
    const flags=[1,2,3].map(i=>add('powerBank',i,{disappearTime:9800,observedHits:1200000}));
    ctx.ManagerFlags.getFlagsByPrefixAndRoom=()=>flags;
    ctx.StationHive={spawnAble:()=>true};
    pb.getPBBoostLevel=()=>2;
    const waves=[];
    pb.spawnPBTeam=(_,f)=>waves.push(f.name);
    assert.equal(api.limit('powerBank'),0);
    pb.exec(home);
    assert.deepEqual(waves,flags.map(f=>f.name),'all previously admitted missions can start below the discovery TTL');
    ctx.Game.time+=1500;
    pb.exec(home);
    assert.equal(waves.length,6,'existing flags can also replace a lost wave with no new slots');
    ctx.Game.time+=1500;
    for (const f of flags) objects[f.memory.id]={hits:2000000};
    pb.exec(home);
    assert.equal(waves.length,6,'the deadline still blocks a wave that cannot finish');
}
{
    const {ctx,home,add}=fixture(0);
    const main=fs.readFileSync(path.resolve(__dirname,'../modules/main.js'),'utf8');
    const start=main.indexOf('if (Game.shard.name==="shard3") {',main.indexOf('// The emergency loop'));
    const calls=[];
    for (const kind of ['deposit','powerBank']) add(kind,1);
    Object.assign(ctx,{objects:{creeps:[{execRegFun:()=>calls.push('register')}]},
        runningResourceMission:()=>true,isCpuFeatureEnabled:()=>true,
        HelperError:{catchError:fn=>fn(),runEach:(a,fn)=>a.forEach(fn)}});
    ctx.StrategyPowerBank.exec=r=>calls.push('pb:'+r.name);
    ctx.StrategyDeposits.exec=r=>calls.push('dep:'+r.name);
    vm.runInNewContext(main.slice(start,main.indexOf('// Core roles run first.',start)),ctx);
    assert.deepEqual(calls,['register','pb:'+home.name,'dep:'+home.name]);
}
console.log('shard3 resource dispatch passed');
{
    const {ctx,api,add,home}=fixture(6500);
    const f=add('powerBank',1);
    let created=0;
    const candidate=()=>api.offer('powerBank','next',home.name,{id:'other',power:7000,disappearTime:12000},()=>++created);
    ctx.Memory.resourceCpuWindow={tick:6000,net:21.2,limit:20};
    candidate();api.admitSightings();
    assert.equal(created,0,'no new orders when the rolling budget is negative');
    assert.equal(api.offer('powerBank',f.name,home.name,{},()=>true),true,'existing flags stay active');
    ctx.Memory.resourceCpuWindow.net=17;
    candidate();api.admitSightings();
    assert.equal(created,0,'power banks need CPU headroom below limit-3');
    ctx.Memory.resourceCpuWindow.net=16.5;
    candidate();api.admitSightings();
    assert.equal(created,0,'the live 16.5 net CPU reading still blocks a new bank');
    ctx.Memory.resourceCpuWindow.net=15;
    candidate();api.admitSightings();
    assert.equal(created,1);
    ctx.Game.time+=25;
    candidate();api.admitSightings();
    assert.equal(created,1,'do not start another expensive job before sampling its cost');
    ctx.Game.time+=180;
    ctx.Memory.resourceCpuWindow.tick=ctx.Game.time;
    candidate();api.admitSightings();assert.equal(created,2);
}
{
    const {ctx,objects,add,pb}=fixture(300);
    const f=add('powerBank',1,{attacker:{0:'a',1:'b'},healer:{0:'h',1:'i'}});
    const b=objects.id1={hits:60000,pos:{nearPos:()=>[{walkable:()=>true},{walkable:()=>false}]}};
    objects.a={id:'a',body:[{type:'attack',hits:100}],pos:{isNearTo:()=>true},ticksToLive:300};
    objects.b={id:'b',body:[{type:'attack',hits:100}],pos:{isNearTo:()=>false},ticksToLive:500};
    objects.h={ticksToLive:290};objects.i={ticksToLive:450};
    assert.equal(pb.waitForBankSeat(f,b,objects.b),true);
    assert.equal(pb.waitForBankSeat(f,b,objects.a),false);
    delete objects.a;
    assert.equal(pb.waitForBankSeat(f,b,objects.b),false,'free seat is taken without waiting');
}
