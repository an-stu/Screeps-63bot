const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const code=fs.readFileSync(path.resolve(__dirname,'../modules/station_siege.js'),'utf8');
function run(name,shard){
    const pos=(x,y)=>({x,y,roomName:name});
    const store=(energy,cap=500)=>({energy,getUsedCapacity:()=>energy,getCapacity:()=>cap});
    const enemy={id:'e',pos:pos(26,20),power:{ranged:2320,melee:0}};
    const gate={structureType:'rampart',id:'gate',pos:pos(24,20),my:true,hits:400000,hitsMax:100000000};
    const ctx={Game:{time:1,shard:{name:shard}},RESOURCE_ENERGY:'energy',EVENT_ATTACK:1,EVENT_ATTACK_TYPE_DISMANTLE:9,
        WORK:'work',MOVE:'move',CARRY:'carry',REPAIR_POWER:100,BOOSTS:{work:{XLH2O:{repair:2}}},
        STRUCTURE_RAMPART:'rampart',TOWER_POWER_REPAIR:800,TERRAIN_MASK_WALL:1,OK:0,
        LOOK_CREEPS:1,LOOK_POWER_CREEPS:2,OBSTACLE_OBJECT_TYPES:['spawn'],
        WarDamageCal:{power:c=>c.power,towerMultiplier:()=>1},StationDefense:{nukeEvacActive:()=>false},
        StationHive:{trySpawn(r,target,body,role){spawns.push([target,body,role]);return 'w'}}};
    ctx.global=ctx;
    vm.runInNewContext(code,ctx);
    const api=ctx.StationSiege,spawns=[],actions=[];
    let damage=2320;
    const room={name,memory:{},controller:{my:true,level:7},energyCapacityAvailable:5600,energyAvailable:5600,
        getHostileCreeps:()=>[enemy],getEventLog:()=>[{event:1,objectId:enemy.id,data:{targetId:'gate',damage}}],
        getTerrain:()=>({get:()=>0}),getStructures:()=>[gate],lookForAt:()=>[],
        spawn:[{id:'one',isActive:()=>true}],storage:{pos:pos(10,15),store:store(50000)},
        creeps:(role,active=true)=>all.filter(c=>c.memory.role===role&&(!active||!c.spawning))};
    const unit=(role,x,y,energy,n=0)=>({room,memory:{role},pos:{...pos(x,y),getDirectionTo:(x,y)=>[x,y]},
        ticksToLive:500,body:Array.from({length:n},()=>({type:'work',hits:100})),getActiveBodyparts:()=>n,store:store(energy),
        repair:t=>actions.push(['repair',t.id]),moveTo:t=>actions.push(['move',t.x,t.y]),
        transfer:t=>actions.push(['supply',t.memory.role]),move:d=>actions.push(['flee',...d])});
    const worker=unit('worker',21,20,200,26), all=[worker,unit('carrier',20,20,400),unit('carrier',10,16,500)];
    const tower={pos:pos(14,14),store:store(1000),repair:()=>{actions.push(['tower']);return 0}};
    api.prepare(room);
    const s=api.get(room);
    assert.equal(s.safe(pos(22,20)),false,'one-step ranged reach excluded');
    assert.equal(s.safe(pos(21,20)),true);
    assert.equal(api.allowed(s,pos(21,20),pos(22,20)),false);
    assert.equal(api.allowed(s,pos(23,20),pos(22,20)),true);
    assert.equal(api.allowed(s,pos(21,20),{x:0,y:1,roomName:name}),false);
    assert.equal(api.towerRepair(room,tower),false,'worker covers sustained attack, reserve tower energy');
    for(const c of all)api.civilian(c,s);
    assert.deepEqual(actions,[['repair','gate'],['supply','worker']]);
    assert.equal(spawns.length,0);
    api.civilian(unit('carrier',23,20,0),s);
    assert.equal(actions.at(-1)[0],'flee');
    assert.equal(actions.at(-1)[1],22);
    worker.store=store(0);ctx.Game.time++;
    api.prepare(room);
    assert.equal(api.towerRepair(room,tower),true,'empty worker does not reserve repairs');
    assert.equal(api.towerRepair(room,{...tower,store:store(120)}),false);
    gate.hits=25000000;
    room.storage.store=store(0);ctx.Game.time++;
    assert.equal(api.towerRepair(room,tower),false,"preserve scarce energy on a stable wall");
    room.storage.store=store(50000);ctx.Game.time++;
    assert.equal(api.towerRepair(room,tower),true);
    room.storage.store=store(0);gate.hits=40000;ctx.Game.time++;
    assert.equal(api.towerRepair(room,tower),true,"urgent repairs remain enabled");
    gate.hits=400000;room.storage.store=store(50000);
    damage=4000;ctx.Game.time++;
    api.prepare(room);
    assert.equal(spawns.length,1);
    assert.equal(spawns[0][1].length,50);
    assert.equal(spawns[0][1].filter(x=>x==='work').length,26);
    all.push({...unit('worker',10,10,0,26),spawning:true});ctx.Game.time++;
    api.prepare(room);
    assert.equal(spawns.length,1,'pending capacity prevents duplicate orders');
    room.controller.level=1;room.spawn=[];delete room.storage;room.controller.pos=pos(19,20);
    ctx.TERRAIN_MASK_SWAMP=2;
    room.getTerrain=()=>({get:(x,y)=>x===19?2:0});
    ctx.Game.time++;
    const exposed=unit('worker',20,20,200);
    assert.equal(api.civilian(exposed,api.get(room)),true,'withdraw before ranged contact');
    assert.equal(actions.at(-1)[0],'flee');
    assert.equal(actions.at(-1)[1],20,'sidestep on plain instead of taking swamp fatigue');
    const corner=unit('worker',2,3,200);
    enemy.pos=pos(5,3);ctx.Game.time++;
    assert.equal(api.civilian(corner,api.get(room)),true);
    assert.equal(actions.at(-1)[1],1);
    enemy.pos=pos(26,20);
    room.controller.safeMode=100;ctx.Game.time++;
    assert.equal(api.get(room),undefined);
    room.controller.safeMode=0;room.controller.my=false;ctx.Game.time++;
    assert.equal(api.get(room),undefined);
    room.controller.my=true;enemy.power.ranged=0;ctx.Game.time++;
    assert.equal(api.get(room),undefined,'scouts do not interrupt logistics');
}
run('E11S22','shard3');run('W21N21','shard2');
console.log('generic siege response passed');
