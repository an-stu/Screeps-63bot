// Exercise the production quick-flag queue and the real damage/healing code.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ctx = {
    Creep: function(){}, Game:{time:300,flags:{},getObjectById:id=>({id})},
    Memory:{flags:{}}, ManagerFlags:{getFlagsByPrefix:()=>[]},
    ManagerCreeps:{calcBodyPart:counts=>Object.entries(counts).flatMap(([type,n])=>Array(n).fill(type))},
    StationLab:{generatorBoostFightBodyTask:()=>({head:()=>({taskName:'boostCreepBodyPart'})})},
    UtilsTask:{taskData:(taskName,regFun,extra)=>({taskName,regFun,...extra})},
    _: {keys:Object.keys,uniq:xs=>[...new Set(xs)]},
    TOUGH:'tough', ATTACK:'attack', RANGED_ATTACK:'ranged_attack', HEAL:'heal', MOVE:'move', WORK:'work',
    HEAL_POWER:12, RANGED_HEAL_POWER:4, ATTACK_POWER:30, RANGED_ATTACK_POWER:10, DISMANTLE_POWER:50,
    BOOSTS:{tough:{XGHO2:{damage:.3}},heal:{XLHO2:{heal:4,rangedHeal:4}}},
    OK:0, STRUCTURE_TOWER:'tower', STRUCTURE_RAMPART:'rampart', RESOURCE_ENERGY:'energy',
    FIND_HOSTILE_POWER_CREEPS:8, FIND_STRUCTURES:9, CREEP_LIFE_TIME:1500,
};
ctx.global=ctx;
function load(name) {
    const src=fs.readFileSync(path.join(__dirname,'../modules/'+name+'.js'),'utf8');
    vm.runInNewContext('(()=>{\n'+src+'\n})();',ctx,{filename:name});
}
load('war_damageCal');
load('war_teamCore');
load('war_teamFlag');
const {WarDamageCal:calc,WarTeamCore:{action},Game,Memory}=ctx;
const part=(type,hits=100,boost)=>({type,hits,boost});
const tank={body:[part('tough',0,'XGHO2'),part('tough',30,'XGHO2'),part('move')]};
assert.equal(calc.afterTough(tank,150),80);
assert.equal(calc.afterTough(tank,250),180,'do not cap lethal overflow at remaining HP');
assert.equal(calc.afterTough(tank,150,100),150,'next volley sees depleted armor');
assert.equal(calc.rawHealCapacity(tank,80),150);

const pos=(x,y=20,roomName='E1S1')=>({x,y,roomName,coverRampart:()=>false,
    isEqualTo(o){return this.x===o.x && this.y===o.y && this.roomName===o.roomName;}});
const medic={body:[part('heal',100,'XLHO2'),part('heal',0,'XLHO2')],pos:pos(13)};
assert.equal(calc.support({pos:pos(12)},[medic]),48);
assert.equal(calc.support({pos:pos(10)},[medic]),16);
assert.equal(calc.support({pos:pos(10,20,'E1S2')},[medic]),0);

// Template names must not collide if issued concurrently from one home.
const removed=[], calls=[];
const source={my:true,name:'E1S1'};
for (const key of ['r1','a2','w2','a4','r4']) {
    Game.flags[key]={room:source,pos:{createFlag:n=>n},remove:()=>removed.push(key)};
}
Game.flags.targetRoom={pos:pos(25,25,'E1S2')};
ctx.WarTeamFlag.exec();
assert.deepEqual(removed.sort(),['a2','a4','r1','w2']);
const queues=Object.values(Memory.flags).filter(m=>m.spawnList);
assert.equal(queues.length,5);
const manager=ctx.ManageTeam;
ctx.ManageTeam={
    execCalDamage(f){calls.push('forecast');f._needFlee=true;},
    execCalTarget(f){assert.ok(f._needFlee);calls.push('move');},
};
Game.flags={targetRoom:Game.flags.targetRoom};
for(const queue of queues) {
    const id=queue.requiredT3Flag, mem=Memory.flags[id];
    const n=queue.spawnList.length;
    assert.equal(mem.expectedSize,n);
    assert.equal(mem.requireFullT3,true);
    for(const {body,tasks} of queue.spawnList) {
        assert.equal(body.length,50);
        assert.equal(body[0],'tough');
        assert.equal(tasks[0].id,id);
        assert.equal(tasks.at(-1).taskName,'boostCreepBodyPart');
    }
    const f={name:id,memory:mem,room:source,_creeps:Array(n-1).fill({}),setPosition:()=>calls.push('depart')};
    ctx.ManagerFlags.getFlagsByPrefix=p=>id.startsWith(p+'_')?[f]:[];
    calls.length=0;
    ctx.WarTeamFlag.exec();
    assert.deepEqual(calls,[],'incomplete new wave must wait');
    f._creeps.push({});
    ctx.WarTeamFlag.exec();
    assert.deepEqual(calls,['forecast','depart','move'],id+' on initial deployment');
    if(n===4) {
        f._creeps.length=2;
        calls.length=0;
        ctx.WarTeamFlag.exec();
        assert.deepEqual(calls,['forecast','depart','move'],'deployed survivors continue');
    }
}
ctx.ManageTeam=manager;

const events=[];
const room={name:'E1S1',my:false,find:()=>[],getHostileCreeps:()=>[],getHostileStructures:()=>[
    {structureType:'tower',store:{energy:9},getDamageTo:()=>assert.fail('empty tower counted')},
    {structureType:'tower',store:{energy:10},getDamageTo:()=>300},
]};
const patient={pos:pos(10),room,body:[part('move')],hits:70,hitsMax:100};
Object.assign(medic,{room,hits:5000,hitsMax:5000,rangedHeal(t){events.push(t);return 0;}});
const flag={_creeps:[patient,medic],memory:{mode:'attack'}};
const forecast=action.incoming(flag,0);
assert.equal(forecast[0].damage,300);
assert.equal(events.length,0,'forecast has no side effects');
action.autoHealTeamActive(flag);
assert.equal(flag._needFlee,true);
assert.deepEqual(events,[patient],'exactly one ranged heal even when multiple forecasts run');
assert.equal(medic._usingRangeAttack,true);

const decoy={hits:1,pos:pos(10),body:[part('tough',100,'XGHO2'),part('heal',100,'XLHO2')]};
const exposed={hits:200,pos:pos(14),body:[part('attack')]};
const shielded={hits:1,pos:{...pos(12),coverRampart:()=>true},body:[]};
room.getHostileCreeps=()=>[decoy,exposed,shielded];
const shooter={room,pos:pos(12),body:[part('ranged_attack')]};
assert.equal(action.combatTargets([shooter])[0],exposed,'skip immune bait and covered enemies');
const tower={structureType:'tower',pos:pos(11),hits:3000};
const rampart={structureType:'rampart',pos:pos(11),hits:200000};
const road={structureType:'road',pos:pos(12),hits:10};
shooter.pos.findInRange=()=>[road,tower,rampart];
assert.equal(action.structures(flag,shooter)[0],rampart);
shooter.pos.findInRange=()=>[road,tower];
assert.equal(action.structures(flag,shooter)[0],tower);

// Prioritize actual tower exposure over HEAL count when choosing a full-HP patient.
{
    const healed=[];
    const medic = {pos:pos(12),body:Array(30).fill(part('heal',100,'XLHO2')),
        heal(c){healed.push(c);return 0;}};
    const front = {pos:pos(11),body:Array(10).fill(part('tough',100,'XGHO2'))};
    const forecast = [medic,front].map((c,i)=>({c,missing:0,tower:[3300,3500][i],damage:[990,1167][i]}));
    action.healTeam({_creeps:[medic,front]},forecast);
    assert.deepEqual(healed,[front]);
    healed.length=0;
    forecast[0].tower=3500;
    action.healTeam({_creeps:[medic,front]},forecast);
    assert.deepEqual(healed,[medic],'when exposure is equal protect the healer');
    healed.length=0;
    const guard={pos:pos(8),body:Array(18).fill(part('ranged_attack'))};
    const window={_creeps:[medic,front],_hostileTowersByRoom:{E1S1:[{}]},
        _hostileCreepsByRoom:{E1S1:[guard]}};
    action.healTeam(window,forecast);
    assert.deepEqual(healed,[front],'the guard and battery can switch focus onto the exposed attacker');
    const medBody=queues.find(q=>q.requiredT3Flag.endsWith('_a2')).spawnList[1].body;
    assert.equal(medBody.filter(p=>p==='tough').length,10);
    assert.equal(medBody.filter(p=>p==='heal').length,30);
    const damage=calc.afterTough(front,3600);
    assert.equal(damage,1267);
    assert.ok(calc.power(medic).heal>=damage);
}

{
    const defender = {pos:pos(10),room:{my:true},body:[part('attack')],lastTask:()=>({taskName:'defenseAttacker'}),
        attack:()=>0};
    const hostile = {pos:pos(11)};
    action.autoAttack({},defender,[hostile]);
    assert.equal(defender.room._defenseHits.get(hostile),30,'count an accepted defender attack once');
    action.autoAttack({},defender,[hostile]);
    assert.equal(defender.room._defenseHits.get(hostile),30);
}

// Nearby economy units must not lure a mixed squad away from the last
// tower. Once the base is breached a squad with ATTACK still clears guards.
{
    const q={name:'mixed',memory:{},pos:pos(10),_creeps:[
        {body:[part('attack')],getActiveBodyparts:()=>0},
        {body:[part('work')],getActiveBodyparts:()=>1}]};
    const structures=[tower];
    ctx.FIND_HOSTILE_CREEPS=1;
    Game.rooms={E1S1:{find:t=>t===ctx.FIND_STRUCTURES?structures:t===1?[exposed]:[]}};
    action.targetFilter(q);
    assert.deepEqual(Array.from(q._targets),[tower]);
    delete q._targets;
    structures.length=0;
    action.targetFilter(q);
    assert.deepEqual(Array.from(q._targets),[exposed]);
}
console.log('combat integration passed');
