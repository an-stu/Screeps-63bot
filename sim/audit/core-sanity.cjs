#!/usr/bin/env node
// Run the current full bot in isolated local scenarios; writes only the audit directory.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const args = process.argv.slice(2);
const engine = args.find(a=>!a.startsWith('--')) || process.env.SCREEPS_SIM_BIN;
if (!engine) throw new Error('Usage: node sim/audit/core-sanity.cjs /path/to/screeps-sim [--storage-guard] [--road-case --road-batch=5] [--bootstrap-case --first-car=4,8,12 --hive-energy=1500 --ticks=1750]');
const storageGuard = args.includes('--storage-guard');
const legacyMove = args.includes('--legacy-move');
const legacyFirstCar = args.includes('--legacy-first-car');
const upgradeGuard = args.includes('--upgrade-guard');
const roadCase = args.includes('--road-case');
const bootstrapCase = args.includes('--bootstrap-case');
const bootstrapEconomy = args.includes('--bootstrap-economy');
const bootstrapSwamp = args.includes('--bootstrap-swamp');
const bootstrapStorageX = Number(args.find(a=>a.startsWith('--bootstrap-storage-x='))?.split('=')[1] || 10);
const bootstrapContainerEnergy = Number(args.find(a=>a.startsWith('--bootstrap-stock='))?.split('=')[1] || 2000);
if (!Number.isInteger(bootstrapStorageX) || bootstrapStorageX<6 || bootstrapStorageX>40) throw new Error('Use --bootstrap-storage-x=6..40');
if (!Number.isInteger(bootstrapContainerEnergy) || bootstrapContainerEnergy<0 || bootstrapContainerEnergy>2000) throw new Error('Use --bootstrap-stock=0..2000');
const accessible = bootstrapCase || args.includes('--accessible-extensions');
const selectedCase = args.find(a=>a.startsWith('--case='))?.split('=')[1];
const firstCar = args.find(a=>a.startsWith('--first-car='))?.split('=')[1].split(',').map(Number);
const ticks = Number(args.find(a=>a.startsWith('--ticks='))?.split('=')[1] || 0);
if (!Number.isInteger(ticks)||ticks<0||ticks>20000) throw new Error('Use --ticks=1..20000');
const hiveEnergy = Number(args.find(a=>a.startsWith('--hive-energy='))?.split('=')[1] || 1500);
if (bootstrapCase && (!Number.isInteger(hiveEnergy)||hiveEnergy<300||hiveEnergy>2300)) throw new Error('Use --hive-energy=300..2300');
const batchFlag = args.find(a=>a.startsWith('--road-batch='));
const batch = batchFlag ? Number(batchFlag.split('=')[1]) : undefined;
const revision = spawnSync('git',['rev-parse','--short','HEAD'],{cwd:root,encoding:'utf8'}).stdout?.trim();
const moduleChanges = spawnSync('git',['status','--porcelain','--','modules','deploy'],{cwd:root,encoding:'utf8'}).stdout?.trim().split('\n').filter(Boolean) || [];
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'screeps-core-audit-'));
const generated = path.join(root, 'sim/fixtures/core-bot.js');
const bundlePath = path.join(out, 'bundle.js');
const originalWrite = fs.writeFileSync;
let bundle;
try {
    fs.writeFileSync = (p,...args) => {
        if (p !== generated) throw new Error('Unexpected core bundle output: '+p);
        [bundle] = args;
    };
    require('../build-core-sim.cjs');
} finally { fs.writeFileSync = originalWrite; }

const anchor = '    var result = __main.loop();';
if (!bundle.includes(anchor)) throw new Error('Core runner anchor changed');
if (storageGuard || legacyMove) {
    const unsafe = "'storage' in this.room && inRange(this.room.storage.pos";
    const shipped='ops.ignoreCreeps && this.room.storage?.pos && inRange(this.room.storage.pos, this.pos, coreLayoutRange)';
    if (legacyMove) {
        if (bundle.includes(shipped)) bundle=bundle.replace(shipped,unsafe+', this.pos, coreLayoutRange) && ops.ignoreCreeps');
        else if (!bundle.includes(unsafe)) throw new Error('Legacy movement control anchor changed');
    } else if (bundle.includes(unsafe)) {
        bundle = bundle.replaceAll(unsafe, 'this.room.storage?.pos && inRange(this.room.storage.pos');
    } else if (!bundle.includes(shipped)) throw new Error('Storage guard anchor changed');
}
if (upgradeGuard) {
    const unsafe = /if \(rm\) \{\s*let container = Game\.getObjectById\(rm\[pro\.stationName\]\[STRUCTURE_CONTAINER\]\);/;
    if (unsafe.test(bundle)) bundle = bundle.replace(unsafe, 'if (rm?.[pro.stationName]) {\n            let container = Game.getObjectById(rm[pro.stationName][STRUCTURE_CONTAINER]);');
    else if (!bundle.includes('if (!room || !station) return [];')) throw new Error('Upgrade-station guard anchor changed');
}
if (batch!==undefined) {
    if (!Number.isInteger(batch)||batch<1||batch>20) throw new Error('Use a road batch from 1 to 20');
    const constant = /const OUTER_ROAD_SITE_BATCH = \d+;/;
    if (!constant.test(bundle)) throw new Error('Road-batch candidate no longer applies');
    bundle = bundle.replace(constant,`const OUTER_ROAD_SITE_BATCH = ${batch};`);
}
if (firstCar || legacyFirstCar) bundle = require('./bootstrap-policy.cjs').withBootstrapRoadBody(bundle,firstCar);
bundle = bundle.replace(anchor, String.raw`
    if (!Memory.__audit) {
        Memory.__audit = {shard:Game.shard.name, first:{}, samples:[], capacity:{}};
        var room = Game.rooms[Memory.__sim.homeRooms[0]];
        (room.find(FIND_SOURCES)||[]).forEach(function(s,i) {
            var c=Game.creeps['seedMiner'+i]; if(!c) return;
            c.memory.role='harvestEnergyKeeper'; c.memory.roomName=room.name;
            c.memory.tasks=[{taskName:'harvestEnergyKeeper',id:s.id,roomName:room.name,x:s.pos.x,y:s.pos.y,regFun:'registerStationSources'}];
        });
        for (var [name,role] of [['seedHauler','carrier'],['seedUpgrader','upgrader']]) {
            var c=Game.creeps[name]; if(!c) continue;
            c.memory.role=role;c.memory.roomName=room.name;c.memory.tasks=[];
        }
    }
    if (Memory.__sim.bootstrapCase) {
        var home=Game.rooms[Memory.__sim.homeRooms[0]];
        if (!global.__simRestrictBootstrapSpawn) {
            global.__simRestrictBootstrapSpawn=true;
            var realSpawn=StationHive.trySpawn;
            StationHive.trySpawn=function(room,target,body,role,tasks,ops) {
                // Controlled cold-start test: the fixture already supplies the home roster.
                // Use the real carrier spawn, do not let unrelated discretionary spawns change the budget.
                if(role!=='outerHarvestEnergyCarrier') {
                    // A long case restores normal replacement and spawn competition after
                    // the explicit cold-start window, rather than freezing the seed roster.
                    if (Memory.__sim.bootstrapEconomy && Game.time>=250)
                        return realSpawn.call(this,room,target,body,role,tasks,ops);
                    return null;
                }
                var r=realSpawn.call(this,room,target,body,role,tasks,ops);
                if(r) {
                    var cost=body.reduce((x,p)=>x+BODYPART_COST[p],0);
                    (Memory.__audit.outerSpawns??=[]).push({t:Game.time,name:r,body:body,energy:cost,mine:tasks[0]?.id});
                }
                return r;
            };
        }
    }
    var result = __main.loop();
    if (Memory.__sim.bootstrapCase) {
        // Run after main's cached Memory handoff so observations persist.
        var audit=Memory.__audit;
        var id=home.storage?.id;
        for (var e of home.getEventLog()) {
            if(e.event!==EVENT_TRANSFER||e.data.targetId!==id||e.data.resourceType!==RESOURCE_ENERGY) continue;
            var who=Game.getObjectById(e.objectId);
            if(who?.memory?.role!=='outerHarvestEnergyCarrier') continue;
            audit.outerDelivery=(audit.outerDelivery||0)+e.data.amount;
            if(!audit.first.outerUnload) audit.first.outerUnload={t:Game.time,amount:e.data.amount,name:who.name};
            if(!who.lastTask?.()?.keepBuilding&&!audit.first.normalUnload) audit.first.normalUnload={t:Game.time,amount:e.data.amount};
            if(e.data.amount>=who.store.getCapacity(RESOURCE_ENERGY)&&!audit.first.fullUnload)
                audit.first.fullUnload={t:Game.time,amount:e.data.amount,name:who.name};
        }
        var remote=Game.rooms[Memory.__sim.remoteRooms[0]];
        var miner=Game.creeps.seedOuterMiner;
        var source=remote.find(FIND_SOURCES)[0];
        var data=Memory.rooms[remote.name]?.[StationSources.stationName]?.[source.id];
        if (data?.container) {
            if (miner&&!miner.memory.tasks?.length) {
                miner.memory.role='harvestEnergyKeeper'; miner.memory.roomName=home.name;
                miner.memory.tasks=[{taskName:'harvestEnergyOuterKeeper',id:source.id,roomName:remote.name,x:source.pos.x,y:source.pos.y,regFun:'registerStationSources'}];
            }
            if (Game.time%6===0) {
                // The seeded miner did not travel; give the station a cold-path estimate instead
                // of waiting for concatStationSources to infer one from a nonexistent outbound trip.
                var cached=StationSources.ensureOuterRoadPath(data,home);
                if (cached?.length&&!data.pathTime) data.pathTime=cached.length*2;
                // Scope of this case: actual per-mine dispatch and movement with a safe, known flag.
                if (cached?.length&&!remote.find(FIND_HOSTILE_CREEPS).length&&!StationSources.outerRetreatCheck(remote.name))
                    StationSources.trySpawnOuterHarCarrier(remote.name,home);
                if (data.roadComplete===true&&audit.first.routeComplete===undefined) audit.first.routeComplete=Game.time;
                // Bounded, fixture-only snapshot of route geometry. An unfinished path
                // with zero sites can be a placement/completion policy mismatch.
                if (cached?.length&&Game.time%600===0) {
                    var gaps=[];
                    var routeTiles=new Set(cached.map(p=>p.roomName+':'+p.x+':'+p.y));
                    for (var p of cached) {
                        var r=Game.rooms[p.roomName];
                        if(!r||p.x===0||p.x===49||p.y===0||p.y===49||StationSources.outerRoadContainerTile(r,p.x,p.y)) continue;
                        if(r.lookForAt(LOOK_STRUCTURES,p.x,p.y).some(o=>o.structureType===STRUCTURE_ROAD)) continue;
                        var sites=r.lookForAt(LOOK_CONSTRUCTION_SITES,p.x,p.y).filter(o=>o.structureType===STRUCTURE_ROAD).length;
                        var bypass=p.roomName===home.name&&StationSources.outerRoadSkipsHomeShortcut(r,p,routeTiles);
                        gaps.push({room:p.roomName,x:p.x,y:p.y,sites,bypass,blueprintBlocked:StationSources.roadBlockedByBlueprint(p)});
                    }
                    audit.roadDiagnostics={t:Game.time,length:cached.length,gaps,roadComplete:data.roadComplete||false};
                }
            }
        }
    }
    if (Game.time % 20 === 0) {
        var audit=Memory.__audit;
        var homeName=Memory.__sim.homeRooms[0];
        var home=Game.rooms[homeName];
        var roles={}, remoteRoles={};
        Object.values(Game.creeps).forEach(function(c){
            var role=c.memory.role||'?'; roles[role]=(roles[role]||0)+1;
            var task=c.memory.tasks&&c.memory.tasks[0];
            if(task&&Memory.__sim.remoteRooms.includes(task.roomName)) {
                remoteRoles[role]=(remoteRoles[role]||0)+1;
                var key=role+(c.spawning?':spawning':':alive');
                if(audit.first[key]===undefined) audit.first[key]=Game.time;
            }
        });
        var remotes=Memory.__sim.remoteRooms.map(function(name){
            var r=Game.rooms[name]; if(!r)return null;
            var ss=r.find(FIND_SOURCES);
            audit.capacity[name]=ss.map(function(s){return s.energyCapacity});
            var sites=r.find(FIND_MY_CONSTRUCTION_SITES).filter(function(s){return s.structureType===STRUCTURE_ROAD});
            var structs=r.find(FIND_STRUCTURES);
            var roads=structs.filter(function(s){return s.structureType===STRUCTURE_ROAD}).length;
            if(sites.length&&audit.first[name+':site']===undefined) audit.first[name+':site']=Game.time;
            if(roads&&audit.first[name+':road']===undefined) audit.first[name+':road']=Game.time;
            var m=Memory.rooms[name]||{};
            return {roads:roads,sites:sites.length,progress:sites.reduce(function(t,s){return t+s.progress},0),
                hostile:r.find(FIND_HOSTILE_CREEPS).length,station:Object.keys(m.stationSources||{}).length,
                reason:m.__outerWhy||null,load:structs.filter(function(o){return o.structureType===STRUCTURE_CONTAINER})
                    .reduce(function(sum,o){return sum+(o.store.energy||0)},0)};
        });
        audit.samples.push({t:Game.time,roles:roles,remoteRoles:remoteRoles,avail:home.energyAvailable,cap:home.energyCapacityAvailable,remotes:remotes,
            outerDelivery:audit.outerDelivery||0,
            inflow:Memory.__simMetrics&&Memory.__simMetrics.inflow||0});
    }
`);
fs.writeFileSync(bundlePath,bundle);

const HOME='W5N7';
const parts=(p,n)=>Array(n).fill(p);
const body=(w,c,m)=>[...parts('work',w),...parts('carry',c),...parts('move',m)];
function makeHome(level,boot) {
    const ex=[];
    const number=level===6?40:60;
    for(let i=0;i<number;i++) ex.push({type:'extension',
        pos:accessible?[2+2*(i%10),28+2*Math.floor(i/10)]:[2+i%10,28+Math.floor(i/10)],
        energy:boot?Math.max(0,Math.min(50,hiveEnergy-300-i*50)):level===6?50:200});
    const spawns=[[24,24],...(level===8?[[22,24],[23,24]]:[])].map(pos=>({type:'spawn',pos,energy:300}));
    const terrain=boot&&bootstrapSwamp ? {kind:'rows',rows:Array(50).fill('.'.repeat(14)+'~'.repeat(6)+'.'.repeat(30))} : {kind:'flat'};
    return {name:HOME,terrain,controller:{level,pos:[25,25]},sources:{positions:[[10,10],[39,38]]},
        mineral:{pos:[40,5],mineral_type:'U'},
        structures:[...spawns,...ex,{type:'storage',pos:boot?[bootstrapStorageX,24]:[21,21],store:{energy:250000}},{type:'terminal',pos:[22,21],store:{energy:50000}},
            ...[[10,11],[39,39],[24,26]].map(pos=>({type:'container',pos,store:{energy:1000}}))],
        creeps:[{name:'seedMiner0',pos:[10,11],body:body(6,1,3)}, {name:'seedMiner1',pos:[39,39],body:body(6,1,3)},
            {name:'seedHauler',pos:[21,22],body:body(0,26,13)}, {name:'seedUpgrader',pos:[24,27],body:body(8,4,4)}]};
}
function buildScenario(kind,level) {
    const central=kind==='central';
    const boot=kind==='bootstrap';
    const remote=central?'W5N6':'W6N7';
    const sourcePositions=central?[[12,37],[32,36],[28,15]]:boot?[[41,24]]:[[26,13],[36,35]];
    const remoteRoom={name:remote,terrain:{kind:'flat'},sources:{positions:sourcePositions},
        structures:sourcePositions.map(([x,y])=>({type:'container',pos:[x+1,y]}))};
    if(central) {
        remoteRoom.mineral={pos:[12,12],mineral_type:'H'};
        remoteRoom.structures.push(...[[10,36],[33,39],[30,16],[10,11]].map(pos=>({type:'keeperLair',pos})));
    } else remoteRoom.controller={level:0,pos:[25,25],mine:false};
    if (boot) {
        remoteRoom.structures[0].store={energy:bootstrapContainerEnergy};
        remoteRoom.creeps=[{name:'seedOuterMiner',pos:[42,24],body:body(6,1,3)}];
    }
    const rooms=[makeHome(level,boot),...(kind==='home'?[]:[remoteRoom])];
    if (boot&&ticks>1500&&!bootstrapEconomy) for(const room of rooms) for(const creep of room.creeps) creep.ttl=ticks+1;
    const remotes=kind==='home'?[]:[remote];
    return {name:kind+'-'+level,ticks:boot?1300:2300,seed:7,always_visible:true,deterministic_random:true,cpu:{limit:100,bucket:10000},rooms,
        memory:JSON.stringify({__sim:{audit:true,bootstrapCase:boot,bootstrapEconomy,homeRooms:[HOME],remoteRooms:remotes,harFlags:remotes.map(n=>({name:'har_'+HOME+'_'+n,roomName:n,memory:{spawnRoom:HOME}}))}}),
        asserts:[{kind:'noErrors'}]};
}
const scenarios = roadCase ? [{...require('../compare/scenario-core.json'),ticks:3000}]
    : bootstrapCase ? [buildScenario('bootstrap',6)]
    : [['home',6],['normal',6],['central',6],['central',8]].map(([kind,level])=>buildScenario(kind,level));
const selected = scenarios.filter(s=>!selectedCase||s.name===selectedCase);
if (!selected.length) throw new Error('Scenario not found: '+selectedCase);
for(const scenario of selected) {
    if (ticks) scenario.ticks=ticks;
    const prefix=path.join(out,scenario.name);
    fs.writeFileSync(prefix+'.json',JSON.stringify(scenario));
    const extra=roadCase||bootstrapCase?['--record-intents',prefix+'-intents.jsonl']:[];
    const run=spawnSync(engine,['--scenario',prefix+'.json','--bundle',bundlePath,'--json-report',prefix+'-report.json','--dump-memory',prefix+'-memory.json','--quiet',...extra], {encoding:'utf8',timeout:60000,maxBuffer:5000000});
    fs.writeFileSync(prefix+'-log.txt',run.stdout+'\n'+run.stderr);
    const report=fs.existsSync(prefix+'-report.json')?JSON.parse(fs.readFileSync(prefix+'-report.json')):{};
    const mem=fs.existsSync(prefix+'-memory.json')?JSON.parse(fs.readFileSync(prefix+'-memory.json')):{};
    if(run.status!==0||!report.ticks) process.exitCode=1;
    const audit=mem.__audit, sample=audit?.samples||[];
    const select=x=>Object.fromEntries(Object.entries(x||{}).map(([k,v])=>[k,Number((v.sum/v.samples).toFixed(3))]));
    console.log(JSON.stringify({revision,moduleChanges,name:scenario.name,batch,storageGuard,legacyMove,legacyFirstCar,upgradeGuard,firstCar,accessible,bootstrapEconomy,bootstrapSwamp,bootstrapStorageX,bootstrapContainerEnergy,exit:run.status,engineError:run.error?.message,ticks:report.ticks,errors:report.totalErrors,
        cpu:report.cpu,first:audit?.first,capacities:audit?.capacity,last:sample.at(-1),observations:sample.filter(x=>x.t%400===0),
        remoteHarvest:mem.__simMetrics?.harvested,homeInflows:mem.__simMetrics?.inflow,spawnTicks:mem.__simMetrics?.spawnTicks,
        outerDelivery:audit?.outerDelivery||0,outerSpawns:audit?.outerSpawns,
        roadDiagnostics:audit?.roadDiagnostics,
        profile:select(mem.cpuModuleTelemetry?.phases),roles:select(mem.cpuModuleTelemetry?.roles),
        caughtBotErrors:mem.codeHealth?.errorCount||0,healthError:mem.codeHealth?.lastError?.slice(0,220)}));
}
console.log('Audit artifacts:',out);
