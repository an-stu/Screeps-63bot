// Execute the actual defense flags and their spawn handoff in engine order.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const here = 'E1N1', flags = {}, ids = {}, requests = [];
let stock = true;
const spawns = [{id:'one',isActive:()=>true},{id:'two',isActive:()=>true}];
const hostile = (n,username='Opponent')=>({owner:{username},
    body:Array.from({length:n},()=>({type:'heal',hits:100,boost:'XLHO2'}))});
const room = {name:here,my:true,level:8,controller:{my:true},spawn:spawns,energyAvailable:12900,
    getEnergyCapacityAvailable:()=>12900,getHostileCreeps:()=>room.enemies,hashCode:()=>0,
    flags:prefix=>Object.values(flags).filter(f=>f.name.split('_')[0]===prefix),
    randomPosition:()=>({createFlag(name){
        flags[name]={name,room,memory:{},remove(){delete flags[name];}};
        return name;
    }})};
const Game={flags,creeps:{},time:10000,getObjectById:id=>ids[id]};
const ctx={Creep:function(){},Game,taskDispatchThrottle:false,
    ATTACK:'attack',HEAL:'heal',TOUGH:'tough',MOVE:'move',
    ManagerFlags:{getFlagsByPrefix:p=>room.flags(p)},
    ManagerCreeps:{calcBodyPart:pairs=>pairs.flatMap(([t,n])=>Array(n).fill(t))},
    Utils:{getBodyEnergyNeed:b=>b.reduce((n,t)=>n+({attack:80,tough:10,move:50,heal:250})[t],0)},
    UtilsTask:{taskData:(taskName,regFun,data)=>({taskName,regFun,...data})},
    StationLab:{getFightBodyResMap:b=>({[b.includes('attack')?'XUH2O':'XLHO2']:900}),
        boostAble:()=>stock,generatorBoostResTask:(data,r,opts)=>[{taskName:'boostCreepBodyPart',data,...opts}]},
    StationHive:{trySpawn(r,home,body,role,tasks){
        const name = 'defender'+requests.length;
        requests.push({name,body,role,tasks});
        r.spawn.find(s=>!s.spawning).spawning={name};
        return name;
    }},
};
ctx.global=ctx;
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../modules/war_defenseCore.js'),'utf8'),ctx);
const defense=ctx.WarDefenseCore;
const weak=hostile(12);
weak.body.at(-1).hits=0;
for(const enemy of [weak,hostile(20,'Invader'),hostile(20,'Source Keeper'),{...hostile(20),spawning:true}]) {
    defense.checkNeedDefense(room,[enemy]);
    assert.equal(Object.keys(flags).length,0);
}
room.controller.safeMode=50;
room.enemies=[hostile(12)];
defense.checkNeedDefense(room);
assert.equal(Object.keys(flags).length,0);
room.controller.safeMode=0;
defense.checkNeedDefense(room);
assert.ok(flags.defense_E1N1);
spawns[1].spawning={name:'civilian'};
// The harness exposes new flags immediately. The real engine exposes them the next tick.
defense.exec();
const pair=room.flags('defenseAH')[0];
assert.equal(requests.length,1,'first idle spawn accepts an attacker');
assert.equal(pair.memory.attackerPending.name,requests[0].name);
assert.equal(requests[0].tasks.at(-1).requireFullT3,true);
assert.equal(requests[0].body.length,50);
assert.equal(requests[0].body[0],'tough');
Game.time++;
spawns[1].spawning=null;
stock=false;
defense.exec();
assert.equal(requests.length,1,'no unboosted replacement when labs lack stock');
stock=true;
Game.time++;
defense.exec();
assert.equal(requests.length,2,'do not block the medic behind a shared 200-tick cooldown');
assert.equal(requests[1].body.filter(p=>p==='heal').length,30);
assert.equal(room._boost_need.length,2);
Game.time+=150;
defense.exec();
assert.equal(requests.length,2,'pending names remain reserved while hatch tiles are blocked');
for (const [i,r] of requests.entries()) {
    spawns[i].spawning=null;
    const c=ids['c'+i]={id:'c'+i,memory:{tasks:r.tasks},headTask:()=>r.tasks[0]};
    Game.creeps[r.name]=c;
    ctx.Creep.prototype[r.tasks[0].regFun].call(c);
}
assert.equal(pair.memory.attacker,'c0');
assert.equal(pair.memory.healer,'c1');
assert.equal(pair.memory.healerPending,undefined);
Game.time++;
defense.exec();
assert.equal(requests.length,2);
delete ids.c0;
delete Game.creeps.defender0;
Game.time++;
defense.exec();
assert.equal(requests.length,3,'only refill the dead role');
assert.equal(requests[2].body.filter(p=>p==='attack').length,30);
delete ids.c1;
room.controller.safeMode=5;
Game.time++;
defense.exec();
assert.equal(requests.length,3);
room.controller.safeMode=0;
room.enemies=[];
Game.time+=301;
defense.exec();
assert.equal(requests.length,3);
assert.equal(room.flags('defenseAH').length,0);
console.log('defense pair registration, spawning and recovery passed');
