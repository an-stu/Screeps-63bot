// Actual Screeps-Simulation world with production source dispatch and creep tasks.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';
import { binaryInfo } from '../../external/Screeps-Simulation/index.mjs';

const req=createRequire(import.meta.url);
const [,,...args]=process.argv;
const dir=path.dirname(fileURLToPath(import.meta.url));
const ticks=Number(args.find(s=>s.startsWith('--ticks='))?.slice(8)||9000);
const workers=Number(args.find(s=>s.startsWith('--jobs='))?.slice(7)||3);
const picks=args.find(s=>s.startsWith('--cases='))?.slice(8)?.split(',');
const enable=args.find(s=>s.startsWith('--policies='))?.slice(11)?.split(',');
const reference=args.find(s=>s.startsWith('--reference='))?.slice(12);
if (reference&&!/^[a-f0-9]{7,40}$/.test(reference)) throw new Error('Use a Git commit id for --reference');
if (!Number.isInteger(ticks)||ticks<10||ticks>30000||!Number.isInteger(workers)||workers<1||workers>8)
    throw new Error('Use --ticks=10..30000 --jobs=1..8');
const engine=binaryInfo().path;
if (!engine) throw new Error('Screeps-Simulation binary unavailable');
const out=fs.mkdtempSync(path.join(os.tmpdir(),'fleet-queue-engine-'));
const snap=JSON.parse(fs.readFileSync(path.join(dir,'fleet-queue-e51s29.json'),'utf8'));
const fixture=fs.readFileSync(path.join(dir,'fleet-queue-engine-fixture.js'),'utf8');
const originalWrite=fs.writeFileSync;
const originalRead=fs.readFileSync;
const referenceStation=reference && execFileSync('git',['show',`${reference}:modules/station_sources.js`],
    {cwd:path.resolve(dir,'../..'),encoding:'utf8'});
let base;
try {
    if (referenceStation) fs.readFileSync=(name,...opts)=>String(name).endsWith('/modules/station_sources.js')
        ? referenceStation:originalRead(name,...opts);
    fs.writeFileSync=(name,value)=>{
        if (!String(name).endsWith('/sim/fixtures/core-bot.js')) throw new Error('Unexpected builder target '+name);
        base=value;
    };
    req('../build-core-sim.cjs');
} finally { fs.writeFileSync=originalWrite; fs.readFileSync=originalRead; }

function sub(value,old,updated) {
    if (!value.includes(old)) throw new Error('Audit variant anchor not found: '+old);
    return value.replace(old,updated);
}
const wrapper='var __main = __require("main");\nexports.loop = function () {';
base=sub(base,wrapper,fixture+'\n'+wrapper);
base=sub(base,'    var result = __main.loop();','    fleetQueueBefore();\n    var result = __main.loop();\n    fleetQueueAfter();');
const policies={
    base: b=>b,
    tight: b=>sub(b,'Math.min(share,gap)*1.1','Math.min(share,gap)'),
    late: b=>sub(b,'const OUTER_CARRIER_PRESPAWN = 100;','const OUTER_CARRIER_PRESPAWN = 45;'),
    compact: b=>sub(sub(b,'Math.min(share,gap)*1.1','Math.min(share,gap)'),
        'const OUTER_CARRIER_PRESPAWN = 100;','const OUTER_CARRIER_PRESPAWN = 45;'),
    reduce: b=>sub(b,'const share=NeedCarryPartCnt/mineCarCap;',
        'const share=NeedCarryPartCnt/mineCarCap*(data.roadComplete===true ? 0.8 : 1);'),
    // A pure hauler extra is opportunistic only if the old roster can still
    // cover a trip, the mine is not already empty of vehicles, and cargo backs up.
    guard: b=>sub(b,'const share=NeedCarryPartCnt/mineCarCap;',`if(data.roadComplete===true && assigned.size && physical.length===assigned.size
        && !backlog) CarryPartCnt=0;
        const share=NeedCarryPartCnt/mineCarCap;`),
    ttl: b=>sub(b,'if (this.memory.carryWait < limit) return;', 'if (!lowForReturn && this.memory.carryWait < limit) return;'),
    quiet: b=>sub(sub(b,'outerCarrierCovers(c, pathTime) {','outerCarrierCovers(c, pathTime, buffer=OUTER_CARRIER_PRESPAWN) {'),
        'pathTime + OUTER_CARRIER_PRESPAWN;', 'pathTime + buffer;').replace(
        'const usable = c => pro.outerCarrierCovers(c,pathTime);',`const quiet=data.roadComplete===true && pathTime<=75 && spawnRoom.spawn?.length>1
            && spawnRoom.spawn.every(s=>!s.spawning&&!spawnRoom.spawnedMap?.[s.id]);
        const usable = c => pro.outerCarrierCovers(c,pathTime,quiet?45:OUTER_CARRIER_PRESPAWN);`),
    exact: b=>sub(b,'Math.ceil(targetCarry / 2)','Math.max(1, Math.floor(targetCarry / 2))'),
    longFirst: b=>sub(b,'const carrierTargetCarry = Math.max(1, Math.ceil(Math.min(share,gap)*1.1));',
        `const longFullStart=data.roadComplete===true && !physical.length && pathTime>=80 && NeedCarryPartCnt>=carrierCarryParts
            && (Game.getObjectById(data.container)?.store?.[RESOURCE_ENERGY]||0)>=1900;
        const carrierTargetCarry=longFullStart?carrierCarryParts:Math.max(1,Math.ceil(Math.min(share,gap)*1.1));`),
    taper: b=>sub(b,'Math.min(share,gap)*1.1',`Math.min(share,gap)*(data.roadComplete===true && pathTime<=75
        && spawnRoom.spawn?.length>=2 ? 1 : 1.1)`),
    batch: b=>sub(b,'if (this.store.getFreeCapacity(RESOURCE_ENERGY) > 0 && container.store[RESOURCE_ENERGY] > 0) {',
        `if (this.store.getFreeCapacity(RESOURCE_ENERGY) > 0 && container.store[RESOURCE_ENERGY] > 0
            && (!sm.roadComplete || sm.pathTime>75 || (sm.carryCreeps?.length||0)>1 || this.getPartCnt(WORK)>0
                || !this.store[RESOURCE_ENERGY] || container.store[RESOURCE_ENERGY]>=this.store.getFreeCapacity(RESOURCE_ENERGY)
                || (this.memory.carryWait||0)>=OUTER_CARRY_FILL_WAIT-1)) {`),
};
const cases={plain:{slots:2,pressure:0},busy:{slots:2,pressure:45},drained:{slots:2,pressure:27},
    full:{slots:2,pressure:35,funded:true},single:{slots:1,pressure:70,funded:true},
    broken:{slots:2,pressure:45,broken:true},unreserved:{slots:2,pressure:45,unreserved:true},
    dryRestart:{slots:2,pressure:0,dryGap:1200}};

const parts=(n,p)=>Array(n).fill(p);
const makeBody=(w,c,m)=>[...parts(w,'work'),...parts(c,'carry'),...parts(m,'move')];
const baseStructures={spawn:{energy:300},extension:{energy:100},storage:{store:{energy:snap.storageEnergy}},
    terminal:{store:{energy:48000}},container:{store:{energy:1000}}};
const startByRoom=Object.fromEntries(snap.roomData.map(r=>[r.name,new Set()]));
const base62='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
for (const m of snap.mines) {
    const [names,points]=m.path.split(';');
    for (let i=0;i<points.length;i+=3) {
        const ids=names.split(','),rn=ids[base62.indexOf(points[i])];
        startByRoom[rn].add(base62.indexOf(points[i+2])*50+base62.indexOf(points[i+1]));
    }
}
function scenario(topology,name,policy) {
    let homeSpawns=0;
    const rooms=snap.roomData.map(room=>{
        const home=room.name===snap.home;
        const structures=home?snap.homeStructures.filter(s=>s[0]!=='spawn'||homeSpawns++<topology.slots)
            .map(([type,x,y])=>({type,pos:[x,y],...baseStructures[type],...(type==='storage'&&topology.funded?{store:{energy:550000}}:{})})) : [];
        const creeps=[];
        for (const [i,m] of snap.mines.entries()) if (m.room===room.name) {
            const dry=topology.dryGap && m.room===snap.roomData[2].name;
            structures.push({type:'container',pos:m.container,store:{energy:dry?0:m.startLoad}});
            if (!dry) creeps.push({name:'audit-miner-'+i,pos:m.container,ttl:950+i*120,body:makeBody(6,1,3)});
        }
        const roads=new Set([...room.roadTiles,...startByRoom[room.name]]);
        for (const tile of roads) {
            const x=tile%50,y=Math.floor(tile/50);
            if (x===0||y===0||x===49||y===49||(Number(room.terrain[tile])&1)
                || structures.some(s=>s.pos[0]===x&&s.pos[1]===y&&!['rampart','container'].includes(s.type))) continue;
            if (topology.broken&&!home&&startByRoom[room.name].has(tile)&&((x+2*y)%7===0)) continue;
            structures.push({type:'road',pos:[x,y]});
        }
        if (home) {
            creeps.push({name:'seedMiner0',body:makeBody(6,1,3),pos:[9,9],ttl:800},
                {name:'seedMiner1',body:makeBody(6,1,3),pos:[25,32],ttl:1060},
                {name:'seedHauler',body:makeBody(0,26,13),pos:[13,16],ttl:1000},
                {name:'seedUpgrader',body:makeBody(8,4,4),pos:[31,16],ttl:1350});
        } else if (!topology.unreserved) {
            // A fixture-only immortal reserver keeps native source regen at 3000;
            // real harvest/transfer intents still provide inventory, not a rate injector.
            const [x,y]=room.controller;
            const wait=[[x,y+1],[x,y-1],[x-1,y],[x+1,y],[x-1,y-1],[x+1,y-1]].find(([a,b])=>
                !(Number(room.terrain[b*50+a])&1) && !startByRoom[room.name].has(b*50+a));
            creeps.push({name:'audit-reserve-'+room.name,body:[...parts(10,'claim'),'move'],ttl:600,pos:wait});
        }
        return {name:room.name,terrain:{kind:'raw',data:room.terrain},controller:{pos:room.controller,level:home?snap.rcl:0,mine:home},
            sources:{positions:room.sources},...(room.mineral?{mineral:{pos:room.mineral,mineral_type:'H'}}:{}),structures,creeps};
    });
    return {name:'fleet-'+name+'-'+policy,ticks,seed:63,always_visible:true,deterministic_random:true,cpu:{limit:1000,bucket:10000},rooms,
        memory:JSON.stringify({__sim:{homeRooms:[snap.home],remoteRooms:[],audit:true},fleetQueue:{home:snap.home,remotes:snap.roomData.slice(1).map(r=>r.name),mines:snap.mines,...topology}}),
        asserts:[{kind:'noErrors'}]};
}

const work=[];
for (const name of picks||Object.keys(cases)) for (const policy of enable||Object.keys(policies)) {
    if (!cases[name]||!policies[policy]) throw new Error(`Unknown experiment ${name}/${policy}`);
    const bundle=path.join(out,policy+'.js');
    if (!fs.existsSync(bundle)) fs.writeFileSync(bundle,policies[policy](base));
    work.push({name,policy,bundle});
}

let next=0;
async function run({name,policy,bundle}) {
    const sim=scenario(cases[name],name,policy);
    const mem=path.join(out,sim.name+'.memory.json');
    const report=path.join(out,sim.name+'.report.json');
    process.stderr.write(`running ${sim.name} (${ticks}t)\n`);
    await new Promise((resolve,reject)=>{
        const p=spawn(engine,['--scenario','-','--bundle',bundle,'--json-report',report,'--dump-memory',mem,'--quiet'],{stdio:['pipe','ignore','pipe']});
        let errors='';
        p.stderr.on('data',s=>{errors=(errors+s).slice(-14000);});
        p.on('error',reject);
        p.on('exit',status=>status===0?resolve():reject(new Error(`${sim.name}: ${status}\n${errors}`)));
        p.stdin.end(JSON.stringify(sim));
    });
    const memory=JSON.parse(fs.readFileSync(mem,'utf8'));
    const data=memory.fleetQueueResult;
    const engineResult=JSON.parse(fs.readFileSync(report,'utf8'));
    if (engineResult.totalErrors||memory.codeHealth?.errorCount||engineResult.ticks!==ticks||data?.samples!==ticks)
        throw new Error(sim.name+' audit failed: '+report);
    const total=k=>data.mines.reduce((a,m)=>a+m[k],0);
    const row={name,policy,reference:reference||null,ticks,net:total('delivered')-total('energy'),delivered:total('delivered'),spawnEnergy:total('energy'),
        spawnTicks:total('parts'),spawns:total('spawns'),wait:total('wait'),active:total('active'),full:total('full'),
        preOuterUsedPct:100*data.busy/data.slotTicks,preOuterAllBusyPct:100*data.allBusy/ticks,
        background:data.background,maxDelay:data.maxDelay,coreNoKeeperTicks:data.coreNoKeeperTicks,mines:data.mines};
    console.log(JSON.stringify(row));
}
console.error('output files:',out);
await Promise.all(Array.from({length:Math.min(workers,work.length)},async()=>{
    while (next<work.length) await run(work[next++]);
}));
