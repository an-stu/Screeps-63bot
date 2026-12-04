#!/usr/bin/env node
import {pathToFileURL} from 'node:url';
import {BODY_PART_COSTS,BOOSTS,CONTROLLER_LEVELS,calculateCreepStats}
    from '../external/Screeps-Tools/creep-calculator.mjs';

const ROOM=/^[WE]\d{1,3}[NS]\d{1,3}$/;
const SHARD=/^shard(?:\d{1,2}|X)$/;
const OFFICIAL='https://screeps.com/api/experimental/';

export function inspectBody(profile,rcl) {
    if (!profile || typeof profile!=='object') throw new Error('Body profile must be a JSON object or parts array');
    const parts=Array.isArray(profile)?profile:Object.entries(profile).map(([type,count])=>({type,count}));
    const count=Object.create(null);
    for(const part of parts) {
        if (!part || !Object.hasOwn(BODY_PART_COSTS,part.type)
            || !Number.isInteger(part.count) || part.count<1 || part.count>50)
            throw new Error('Body parts must use a known type and a positive integer count');
        if(part.boost && !Object.hasOwn(BOOSTS[part.type],part.boost)) throw new Error('Boost is invalid for '+part.type);
        count[part.type]=(count[part.type]||0)+part.count;
    }
    const size=Object.values(count).reduce((n,x)=>n+x,0);
    if(size<1||size>50) throw new Error('A body must have 1–50 parts');
    const stats=calculateCreepStats(parts);
    // The upstream EHP calculation uses the last TOUGH multiplier for all TOUGH.
    // Do not present it as an estimate when mixed TOUGH parts are provided.
    const tough=new Set(parts.filter(p=>p.type==='tough').map(p=>BOOSTS.tough[p.boost]?.damage||1));
    if(tough.size>1) {stats.effectiveHp=null;stats.damageReduction=null;}
    const emptyWeight=size-(count.move||0)-(count.carry||0);
    const fullWeight=size-(count.move||0);
    const pace=weight=>Object.fromEntries(Object.entries({road:1,plain:2,swamp:10})
        .map(([k,cost])=>[k,stats.fatigue>0?Math.max(1,Math.ceil(weight*cost/stats.fatigue)):null]));
    let hive;
    if (rcl!==undefined) {
        if (!Number.isInteger(rcl)||!Object.hasOwn(CONTROLLER_LEVELS,rcl)) throw new Error('RCL must be 1–8');
        const capacity=CONTROLLER_LEVELS[rcl];
        hive={rcl,capacity,fitsRoomCapacity:stats.totalCost<=capacity};
    }
    return {...stats,spawnTicks:size*3,moveTicksPerTile:{empty:pace(emptyWeight),full:pace(fullWeight)},
        ...(hive ? {theoreticalHive:hive} : {})};
}

async function getEndpoint(name,fetchImpl,timeoutMs) {
    const url=new URL(name,OFFICIAL);
    const r=await fetchImpl(url,{headers:{accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(timeoutMs)});
    if(!r.ok) throw new Error('HTTP '+r.status);
    const data=await r.json();
    if(data?.ok!==1) throw new Error('API did not confirm success');
    return data;
}

export async function getPublicAlerts(shard,rooms,{interval=500,fetchImpl=globalThis.fetch,timeoutMs=7000}={}) {
    if(!SHARD.test(shard)||!Array.isArray(rooms)||rooms.length<1||rooms.length>60||rooms.some(r=>!ROOM.test(r)))
        throw new Error('Supply a shard and 1–60 exact Screeps room names');
    if(!Number.isInteger(interval)||interval<1||interval>10000) throw new Error('Interval must be 1–10000 ticks');
    const selected=new Set(rooms);
    const [nukes,pvp]=await Promise.allSettled([getEndpoint('nukes',fetchImpl,timeoutMs),getEndpoint('pvp?interval='+interval,fetchImpl,timeoutMs)]);
    const errors={};
    if(nukes.status==='rejected'||!nukes.value?.nukes||typeof nukes.value.nukes!=='object') errors.nukes='Nuke feed unavailable';
    if(pvp.status==='rejected'||!pvp.value?.pvp||typeof pvp.value.pvp!=='object') errors.pvp='PvP feed unavailable';
    const rawNukes=nukes.value?.nukes?.[shard];
    const rawPvp=pvp.value?.pvp?.[shard];
    const nukeRows=Array.isArray(rawNukes)?rawNukes:[];
    const pvRows=Array.isArray(rawPvp?.rooms)?rawPvp.rooms:[];
    return {shard,rooms:[...selected],checkedAt:new Date().toISOString(),interval,
        shardReported:{nukes:Array.isArray(rawNukes),pvp:Array.isArray(rawPvp?.rooms)},
        shardTick:Number.isInteger(rawPvp?.time)?rawPvp.time:null,
        nukes:nukeRows.filter(n=>selected.has(n?.room)&&Number.isInteger(n.landTime))
            .map(n=>({id:n._id,room:n.room,x:n.x,y:n.y,landTime:n.landTime,launchRoom:n.launchRoomName})),
        pvpHints:pvRows.filter(x=>selected.has(x?._id)&&Number.isInteger(x.lastPvpTime))
            .map(x=>({room:x._id,lastPvpTime:x.lastPvpTime})),errors,
        evidence:'Candidate events only. Verify with the exact room snapshot/replay; empty or missing shards do not prove safety.'};
}

async function main(argv) {
    const [cmd,...args]=argv;
    if(cmd==='body'&&args[0]) {
        if(args.length>2||args[1]&&!args[1].startsWith('--rcl=')) throw new Error('Use body <JSON> [--rcl=6]');
        return inspectBody(JSON.parse(args[0]),args[1]===undefined?undefined:Number(args[1].slice(6)));
    }
    if(cmd==='alerts'&&args[0]) {
        const [shard,...rest]=args;
        const flag=rest.find(x=>x.startsWith('--interval='));
        return getPublicAlerts(shard,rest.filter(x=>x!==flag),{interval:flag?Number(flag.slice(11)):500});
    }
    throw new Error('Usage: screeps-tools.mjs body <JSON> [--rcl=6] | alerts shard2 W31N51 [other rooms] [--interval=500]');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
    main(process.argv.slice(2)).then(out=>{
        console.log(JSON.stringify(out,null,2));
        if(out.errors&&Object.keys(out.errors).length) process.exitCode=2;
    }).catch(err=>{console.error(err.message);process.exitCode=1;});
}
