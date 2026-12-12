// Contact tests, not a second colony. Load pinned upstream decision methods
// into Screeps-Simulation. Native intents resolve attacks, heals and deaths.
import {readFileSync, mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {ensureBinary, runBinaryCapture} from '../external/Screeps-Simulation/runner/binary.mjs';
import {toWireScenario} from '../external/Screeps-Simulation/runner/wire.mjs';

const om = process.argv[2];
if (!om) throw Error('Pass the path to bencbartlett/Overmind at 5eca49a0d988a1f810a11b9c73d4d8961efca889');
function methods(file, hash, name, names) {
    const src = readFileSync(join(om,'src',file+'.ts'),'utf8').replaceAll('\r\n','\n');
    assert.equal(createHash('sha256').update(src).digest('hex'),hash,file+' revision mismatch');
    const parts = names.map(method => {
        const start = src.search(new RegExp('^\\t(?:static |private )?'+method+'\\(','m'));
        const end = src.indexOf('\n\t}',start);
        assert.ok(start > 0 && end > start,method);
        return src.slice(start,end+3).replace(/^\tprivate /,'\t');
    });
    return stripTypeScriptTypes('class '+name+' {\n'+parts.join('\n')+'\n}');
}

const upstream = [
    methods('intel/CombatIntel','b771e979b7b1c7959a7ea47ea4e5aa59b2832aee84972e943127b1673f8de25d',
        'CombatIntel',['cache','getHealPotential','getHealAmount','getRangedHealAmount','getAttackPotential',
        'getAttackDamage','getRangedAttackPotential','getRangedAttackDamage','singleTowerDamage','towerDamageAtPos',
        'minimumDamageTakenMultiplier','maxHostileHealingTo','avgHostileHealingTo','isEdgeDancing']),
    methods('targeting/CombatTargeting','6793ddd12b90b9e33d5819c064ae65c7c82cdd3c8a33a38e0422884d4a154d93',
        'CombatTargeting',['findBestCreepTargetForTowers','findBestHealingTargetInRange',
        'findBestCreepTargetInRange','findBestStructureTargetInRange']),
    methods('hiveClusters/sporeCrawler','f8fa2a4687eaeb56575be3c4da2c0a4dff9a637b45c18f56a0965b7666614bd0',
        'SporeCrawler',['run','attack']),
    methods('zerg/CombatZerg','4cc8665bc742ff4f295becae365e38bda8dbe686117a75f6d1fd800d02cf2cef',
        'CombatZerg',['autoMelee','autoHeal','autoRanged']),
    methods('overlords/offense/pairDestroyer','8d44a5803266d4725de29b48be9b5c71cffa9d358abfe2e74c30f0b8310c8677',
        'Pair',['attackActions','handleHealer']),
].join('\n');

const modules = ['algo_algorithm','prototype_roomPostiton','class_RoomArray','war_cache','war_damageCal','war_teamCore','strategy_raL1Siege','strategy_meleeDefense','station_tower']
    .map(name => '(function(){\n'+readFileSync(new URL('../modules/'+name+'.js',import.meta.url),'utf8')+'\n})();').join('\n');

// The fixture adapts both players' room views to a single JS runtime.
// The pair has a siege directive on the gate. The 2x2 starts in contact.
function runTick() {
    const room = Game.rooms.W1N1, defense = Memory.defense;
    const mine = room.find(FIND_MY_CREEPS), enemy = room.find(FIND_HOSTILE_CREEPS);
    const all = room.find(FIND_STRUCTURES);
    const towers = all.filter(s=>s.structureType==='tower');
    // Native tower intents require mine=true. Present the battery as
    // hostile to 63bot, then restore ownership for the tower controller.
    if (!defense) for (const t of towers) t.my=false;
    if (!defense && !room.controller.owner) room.controller.owner={username:'Opponent'};
    const gate = all.find(s=>s.structureType==='rampart');
    const spawn = all.find(s=>s.structureType==='spawn');
    const view = {name:room.name, my:!defense, memory:{}, hostiles:mine, creeps:enemy,
        hostileStructures:defense ? [gate].filter(Boolean) : [], towers:defense ? [] : towers};
    const previous = room.getEventLog();
    console.log('FRAME '+JSON.stringify({tick:Game.time,hp:mine.map(c=>c.hits),enemy:enemy.map(c=>c.hits),
        attackers:enemy.filter(c=>c.getActiveBodyparts(ATTACK)>0).length,
        shots:previous.filter(e=>e.event===EVENT_ATTACK && mine.some(c=>String(c.id)===String(e.data.targetId))).length,
        positions:mine.map(c=>[c.pos.x,c.pos.y]),
        towers:towers.map(t=>t.hits),gate:gate?.hits||0,spawn:spawn?.hits||0,
        damage:previous.filter(e=>e.event===EVENT_ATTACK).reduce((n,e)=>n+e.data.damage,0),
        heals:previous.filter(e=>e.event===EVENT_HEAL).length}));
    if (!mine.length) return;
    if (defense) {
        StationTower.exec(room);
        MeleeDefense.hold(mine[0],mine[0].memory.tasks[0]);
    } else if (Memory.solo) {
        RaL1Siege.tick(mine[0],{pos:spawn?.pos||mine[0].pos});
    } else {
        const flag = {name:'test',room,_creeps:mine, memory:Memory.orders, pos:new RoomPosition(25,25,'W1N1')};
        ManageTeam.execCalDamage(flag);
        if (towers.length || spawn || enemy.length) ManageTeam.execCalTarget(flag);
    }
    // Opponent actions below use the other player's view, after our decisions.
    for (const c of [...mine,...enemy]) {
        Object.defineProperty(c,'room',{value:view,configurable:true});
        Object.defineProperty(c.pos,'room',{value:view,configurable:true});
    }
    if (!defense) {
        for (const t of towers) {
            t.my=true;
            Object.defineProperty(t,'energy',{value:t.store.energy, configurable:true});
        }
        const cluster = Object.assign(new SporeCrawler(),{room:view,towers,pos:mine[0].pos,
            colony:{overlords:{work:{nukeDefenseRamparts:[]}}},preventRampartDecay(){}});
        for(const guard of enemy) {
            guard.my=true;
            guard.debug=()=>{};
            if(mine.some(c=>guard.pos.getRangeTo(c)<=3)) CombatZerg.prototype.autoRanged.call(guard,mine,false);
            if(guard.getActiveBodyparts(HEAL)) guard.heal(guard);
        }
        if (Memory.force && mine.length) {
            const victim = CombatTargeting.findBestCreepTargetForTowers(view);
            if (victim) cluster.attack(victim);
        } else cluster.run();
        return;
    }
    if (!gate) return;
    for (const c of enemy) {
        c.my=true;
        c.creep=c;
        c.debug=()=>{};
    }
    const attackers = enemy.filter(c=>c.name.startsWith('z'));
    const pair = Object.assign(new Pair(),{room:view, attackers,findTarget:()=>gate});
    for (const c of enemy) {
        if (c.name.startsWith('z')) {
            if (Memory.pair) pair.attackActions(c,enemy.find(e=>e!==c));
            else CombatZerg.prototype.autoMelee.call(c);
        } else if (Memory.pair && attackers.length) {
            c.findPartner=()=>attackers[0];
            pair.handleHealer(c);
        } else {
            CombatZerg.prototype.autoHeal.call(c,true,enemy);
        }
    }
}

const bundle = `
var global=globalThis;
(function(){
const _={
    shuffle(xs) {
        const a=xs.slice();
        for(let i=a.length-1;i>0;i--) {
            const j=Math.floor(Math.random()*(i+1));
            [a[i],a[j]]=[a[j],a[i]];
        }
        return a;
    },
    values:Object.values,filter:(xs,f)=>xs.filter(f),map:(xs,f)=>xs.map(f),
    sum:(xs,f)=>xs.reduce((n,x)=>n+(typeof f==='function'?f(x):x),0),
    min:xs=>Math.min(...xs),max:xs=>Math.max(...xs),uniq:xs=>[...new Set(xs)]};
const maxBy=(xs,fn)=>{let best,score=-Infinity;for(const x of xs){const n=fn(x);if(n!==false&&n>score){score=n;best=x}}return best};
const toCreep=c=>c.creep||c, AttackStructureScores={rampart:1}, _RM={CREEPS_IN_ROOM:'occupied'};
const boostResources={heal:[null,'LO','LHO2','XLHO2'],attack:[null,'UH','UH2O','XUH2O'],
    ranged_attack:[null,'KO','KHO2','XKHO2'],tough:[null,'GO','GHO2','XGHO2']};
const WHO_AM_I='63bot';
global.HelperVisual={showText(){}};
global.taskDispatchThrottle=false;
global.StationDefense={checkSafeMode(){},specialConfig(){return null}};
Array.prototype.head=function(){return this[0]};
Array.prototype.last=function(){return this[this.length-1]};
Array.prototype.toMap=function(){return Object.fromEntries(this)};
Array.prototype.toSet=function(){return new Set(this)};
Array.prototype.take=function(n){return this.slice(0,n)};
Creep.prototype.getPartCnt=function(t){return this.getActiveBodyparts(t)};
Creep.prototype.moveOuterBorder=()=>{};
Creep.prototype.possibleDamage=function(work=true){const p=WarDamageCal.power(this);return (work && p.work || p.melee)+p.ranged};

Array.prototype.minBy=function(fn){return maxBy(this,x=>-fn(x))};
Room.prototype.getStructures=function(){return this.find(FIND_STRUCTURES)};
Room.prototype.getHostileCreeps=function(){return this.find(FIND_HOSTILE_CREEPS)};
Room.prototype.getHostileStructures=function(){return this.find(FIND_STRUCTURES).filter(s=>!s.my)};
Room.prototype.hashCode=()=>0;
Room.prototype.creeps=function(role){return this.find(FIND_MY_CREEPS).filter(c=>c.memory.role===role)};
Object.defineProperty(Room.prototype,'tower',{get(){return this.find(FIND_MY_STRUCTURES).filter(s=>s.structureType==='tower')}});
RoomPosition.prototype.inRangeToXY=function(x,y,r){return Math.max(Math.abs(this.x-x),Math.abs(this.y-y))<=r};
RoomPosition.prototype.lookForStructure=function(type){return this.lookFor(LOOK_STRUCTURES).find(s=>s.structureType===type)};
Creep.prototype.lastTask=()=>({regFun:'registerFlag1t'});
Creep.prototype.possibleHealDamage=function(d){let p=WarDamageCal.power(this);return d>1?p.rangedHeal:p.heal};
Creep.prototype.touchAbleNTickInRange=function(c,t,r){return this.pos.getRangeTo(c)<=t+r};
${modules}
${upstream}
module.exports.loop=${runTick.toString()};
})();`;

const boosts = {tough:'XGHO2',move:'XZHO2',attack:'XUH2O',ranged_attack:'XKHO2',work:'XZH2O',heal:'XLHO2'};
function unit(name,pos,counts,enemy=false) {
    const body=Object.entries(counts).flatMap(([type,n])=>Array(n).fill({type,boost:boosts[type]}));
    assert.equal(body.length,50);
    return {name,body,pos,enemy};
}
function scenario(name) {
    const defense=name.startsWith('hold'), pair=name==='hold2', solo=name.startsWith('raL1');
    const units=[], structures=[];
    const healer={tough:10,move:10,heal:30}, assault={tough:10,attack:30,move:10};
    if (defense) {
        units.push(unit('sentry',[25,25],{tough:3,attack:37,move:10}));
        for(let i=0;i<(pair?1:2);i++) {
            units.push(unit('z'+i,[25+i,24],assault,true),
                unit('h'+i,[25+i,23],{tough:10,move:10,heal:30},true));
        }
        structures.push({type:'rampart',pos:[25,25],hits:200000});
    } else {
        if (solo) units.push(unit('ra',[25,22],{tough:6,ranged_attack:22,move:10,heal:12},
            false));
        else if (name.startsWith('r1')) units.push(unit('solo',[25,19],
            {tough:11,ranged_attack:6,move:10,heal:23}));
        else if (name.startsWith('r4')) {
            for (let i=0;i<4;i++) units.push(unit('r'+i,[25+i%2,19-Math.floor(i/2)],
                {tough:10,ranged_attack:15,move:10,heal:15}));
        } else {
            units.push(unit('a',[25,24],name.startsWith('w2')?{tough:10,work:30,move:10}:assault),unit('h',[25,23],healer));
            if (name.startsWith('a4')) units.push(unit('w',[26,24],{tough:10,work:30,move:10}),unit('h2',[26,23],healer));
        }
        structures.push({type:'spawn',pos:[24,25],enemy:true,hits:5000},
            {type:'road',pos:[25,24],hits:50},{type:'rampart',pos:[25,25],hits:6000,enemy:true});
    }
    if (name.includes('-guard')) units.push(unit('guard',[24,23],
        {tough:10,ranged_attack:25,move:10,heal:5},true));
    const battery=defense ? [[23,27],[25,28],[27,27]] : [[25,25],[26,25],[24,24]];
    if (name.includes('-six')) battery.push([23,25],[27,25],[26,26]);
    for (const pos of battery) structures.push({type:'tower',energy:1000,hits:3000,pos});
    const roomName='W1N1';
    if (!defense && !solo) for (const u of units) u.pos[1]-=5;
    // raBody1 reserves its last MOVE behind HEAL.
    if (solo) units[0].body.push(units[0].body.splice(37,1)[0]);
    const memory={defense,pair,solo,orders:{mode:'attack'},force:name.endsWith('-fire'),rooms:{W1N1:{meleeDefense:{enabled:true,
        safeZone:{minX:20,maxX:30,minY:25,maxY:35},retreat:[25,27],sectors:{main:{post:[25,25]}}}}},
        creeps:{sentry:{role:'meleeSentry',tasks:[{taskName:'holdMeleeSentry',roomName,sector:'main'}]}}};
    return {name,ticks:name==='r1-six-fire'?240:150,seed:1,alwaysVisible:true,deterministicRandom:true,memory:JSON.stringify(memory),
        rooms:[{name:roomName,terrain:{kind:'flat'},controller:{level:8,pos:[40,40],mine:defense},structures,creeps:units}],
        asserts:[{kind:'noErrors'}]};
}

const tmp=mkdtempSync(join(tmpdir(),'combat-'));
try {
    const file=join(tmp,'bot.js');
    writeFileSync(file,bundle);
    const bin=ensureBinary();
    const cases = [
        'raL1','a2','a4','raL1-fire','a2-fire','a4-fire','raL1-guard','a2-guard','a4-guard',
        'r1-fire','w2-fire','r4-fire','a2-guard-fire','a4-guard-fire',
        'r1-six-fire','a2-six-fire','w2-six-fire','a4-six-fire','r4-six-fire',
        'r4-six-guard-fire','a4-six-guard-fire','hold2','hold4',
    ];
    for(const name of cases) {
        const spec=scenario(name);
        const r=runBinaryCapture(bin,['--scenario','-','--bundle',file,'--json-report','-','--verbose'],
            JSON.stringify(toWireScenario(spec)));
        const report=JSON.parse(r.stdout||'{}');
        if(r.status || report.totalErrors!==0 || report.fatalError)
            throw Error(name+' '+r.stderr.split('\n').filter(line=>!line.includes('FRAME ')).join('\n').slice(0,1400)+' '+r.stdout.slice(0,500));
        const frames=r.stderr.split('\n').filter(l=>l.includes('FRAME ')).map(l=>JSON.parse(l.split('FRAME ')[1]));
        const last=frames.at(-1);
        if (process.env.TRACE) console.log(name,JSON.stringify(frames.slice(0,24)));
        const defense=spec.rooms[0].controller.mine;
        const done=defense ? f=>!f.attackers : f=>!f.towers.length&&!f.spawn&&!f.gate&&!f.enemy.length;
        assert.equal(frames.length,spec.ticks,name+' missing observations');
        assert.ok(frames.every(f=>f.hp.length===frames[0].hp.length),name+' friendly casualty');
        assert.ok(done(last),name+' objective not met '+JSON.stringify(last));
        assert.ok(frames.some(f=>f.damage>0),name+' no combat events');
        if(defense) {
            assert.ok(frames[0].attackers>0 && last.gate>0 && last.gate<frames[0].gate);
            assert.equal(last.towers.length,3);
        } else {
            assert.ok(frames[0].towers.length===(name.includes('-six')?6:3) && frames[0].spawn && frames[0].gate);
            if (name.endsWith('-fire')) assert.ok(frames.some(f=>f.shots>0),name+' no tower hits');
            if (['a2-six-fire','w2-six-fire','a4-six-fire','r4-six-fire'].includes(name)) {
                assert.ok(frames.find(done).tick < 100, name+' cannot rely on draining a full battery');
            }
            if (name.includes('-guard')) assert.ok(frames[0].enemy.length && frames.some(f=>f.shots>0));
        }
        console.log(name,JSON.stringify({end:last,cleared:frames.find(done)?.tick,
            minHp:Math.min(...frames.flatMap(f=>f.hp)),
            shots:frames.reduce((n,f)=>n+f.shots,0),damage:frames.reduce((n,f)=>n+f.damage,0),heals:frames.reduce((n,f)=>n+f.heals,0)}));

    }
} finally {rmSync(tmp,{recursive:true,force:true});}
