// Injected into the core simulator bundle only. Do not deploy this fixture.
function fleetQueueBefore() {
    const cfg=Memory.fleetQueue;
    const home=Game.rooms[cfg.home];
    if (!Memory.fleetQueueResult) {
        for (const [i,source] of home.find(FIND_SOURCES).entries()) {
            const c=Game.creeps['seedMiner'+i];
            c.memory.role='harvestEnergyKeeper'; c.memory.roomName=home.name;
            c.memory.tasks=[{taskName:'harvestEnergyKeeper',id:source.id,roomName:home.name,x:source.pos.x,y:source.pos.y,regFun:'registerStationSources'}];
        }
        for (const [n,role] of [['seedHauler','carrier'],['seedUpgrader','upgrader']]) {
            const c=Game.creeps[n]; c.memory.role=role; c.memory.roomName=home.name; c.memory.tasks=[];
        }
    }
    for (const rn of cfg.remotes) {
        const reserver=Game.creeps['audit-reserve-'+rn];
        if (!reserver) continue;
        const controller=Game.rooms[rn].controller;
        if (!reserver.pos.isNearTo(controller)) reserver.moveTo(controller,{range:1,maxRooms:1});
        else if (reserver.reserveController(controller)!==OK) (Memory.fleetReserveFails??={})[rn]=Game.time;
    }
    // The fixture starts with today's routes, not today's live creep generations.
    for (let i=0;i<cfg.mines.length;i++) {
        const m=cfg.mines[i], c=Game.creeps['audit-miner-'+i];
        if (c && !c.memory.role) {
            const source=Game.rooms[m.room].find(FIND_SOURCES).find(s=>s.pos.x===m.source[0]&&s.pos.y===m.source[1]);
            c.memory.role='harvestEnergyKeeper'; c.memory.roomName=home.name;
            c.memory.tasks=[{taskName:'harvestEnergyOuterKeeper',id:source.id,roomName:m.room,x:m.source[0],y:m.source[1],regFun:'registerStationSources'}];
        }
    }
    if (!Memory.fleetQueueResult) Memory.fleetQueueResult={mines:cfg.mines.map(()=>({delivered:0,spawns:0,parts:0,energy:0,wait:0,active:0,full:0,reserved:0,finished:0,peakFleet:0,first:null,firstSpawn:null,bodies:{}})),busy:0,allBusy:0,slotTicks:0,coreNoKeeperTicks:0,background:0,maxDelay:0,other:{},samples:0};
    if (global.__fleetQueueOriginalSpawn) return;
    global.__fleetQueueOriginalSpawn=StationHive.trySpawn;
    StationHive.trySpawn=function(room,target,body,role,tasks,ops) {
        if (!['harvestEnergyKeeper','carrier','upgrader','worker','outerHarvestEnergyCarrier','reserver','auditLoad'].includes(role)) return null;
        const name=global.__fleetQueueOriginalSpawn.call(this,room,target,body,role,tasks,ops);
        if (!name) return name;
        const a=Memory.fleetQueueResult;
        if (role==='outerHarvestEnergyCarrier') {
            const i=cfg.mines.findIndex(m=>m.room===tasks[0].roomName&&m.source[0]===tasks[0].x&&m.source[1]===tasks[0].y);
            if (i<0) throw Error('Outer spawn missing from the snapshot');
            const row=a.mines[i];
            row.firstSpawn??=Game.time;
            row.spawns++; row.parts+=body.length*3; row.energy+=body.reduce((n,p)=>n+BODYPART_COST[p],0);
            const k=[CARRY,MOVE,WORK].map(p=>body.filter(b=>b===p).length).join('/');
            row.bodies[k]=(row.bodies[k]||0)+1;
        } else a.other[role]=(a.other[role]||0)+1;
        return name;
    };
}

function fleetQueueAfter() {
    const cfg=Memory.fleetQueue, a=Memory.fleetQueueResult, home=Game.rooms[cfg.home];
    const stations=cfg.mines.map((m,i)=>{
        const room=Game.rooms[m.room], source=room.find(FIND_SOURCES).find(s=>s.pos.x===m.source[0]&&s.pos.y===m.source[1]);
        const container=room.lookForAt(LOOK_STRUCTURES,m.container[0],m.container[1]).find(o=>o.structureType===STRUCTURE_CONTAINER);
        if (!container) throw Error('Lost a fixture container '+m.room+':'+m.container);
        if (!Memory.rooms[m.room]?.[StationSources.stationName]?.[source.id]) StationSources.update(room);
        const station=Memory.rooms[m.room]?.[StationSources.stationName]?.[source.id];
        if (station) {
            if (!station.roadPathStr && m.path) {
                station.roadPathStr=m.path; station.roadPathTick=Game.time;
                station.roadValidateOk=true; station.roadValidateTick=Game.time;
                station.roadComplete=!cfg.broken; station.roadCompleteTick=Game.time;
            }
            if (!station.pathTime) station.pathTime=m.assumedKeeperTime;
        }
        return {room,source,container,station,row:a.mines[i]};
    });
    if (!cfg.unreserved && Game.time%22===0) for (const rn of cfg.remotes) {
        const controller=Game.rooms[rn].controller;
        if (Game.creeps['audit-reserve-'+rn] || controller.reservation?.ticksToEnd>=1250
            || home.creeps('reserver',false).some(c=>c.headTask()?.roomName===rn)) continue;
        if (!home.spawn.some(s=>!s.spawning&&!home.spawnedMap?.[s.id])) break;
        home.spawnFailure=false;
        StationHive.trySpawn(home,home.name,StationSources.getReverserBodyConfig(home.getEnergyCapacityAvailable()),
            'reserver',[UtilsTask.task(controller,'reserveOuterHar')]);
    }
    if (Game.time%6===0) for (const rn of cfg.remotes) {
        if (cfg.dryGap && rn===cfg.remotes[1] && Game.time<cfg.dryGap) continue;
        StationSources.trySpawnOuterHarKeeper(rn,home);
    }
    if (home.creeps('harvestEnergyKeeper',false).filter(c=>!c.spawning&&c.headTask()?.roomName===home.name).length<home.source.length)
        a.coreNoKeeperTicks++;
    // Fixed demand for real births, ahead of carriers, while retaining the
    // natural home economy. Applied spawn share is measured, not assumed.
    if (cfg.pressure && (a.backgroundDue??=35)<=Game.time && home.spawn.some(s=>!s.spawning&&!home.spawnedMap?.[s.id])) {
        home.spawnFailure=false;
        const name=StationHive.trySpawn(home,home.name,Array(12).fill(CARRY).concat(Array(8).fill(MOVE)),'auditLoad',[]);
        if (name) {
            a.maxDelay=Math.max(a.maxDelay,Game.time-a.backgroundDue);
            a.backgroundDue=Math.max(Game.time-cfg.pressure,a.backgroundDue+cfg.pressure);
            a.background++;
        }
    }
    for (const c of Object.values(Game.creeps)) {
        if (c.memory.role==='auditLoad'&&!c.spawning) c.suicide(); // jobs only load the spawn, not traffic
    }
    const occupied=home.spawn.filter(sp=>sp.spawning || home.spawnedMap?.[sp.id]).length;
    a.busy+=occupied; a.allBusy+=Number(occupied===home.spawn.length); a.slotTicks+=home.spawn.length;
    // Production main still handles all local jobs. Supplying fixed known
    // routes avoids feeding private flags or unrelated strategies into replay.
    if (Game.time%3===0) for (const rn of cfg.remotes) StationSources.trySpawnOuterHarCarrier(rn,home);
    const fleets=new Map();
    for (const c of home.creeps('outerHarvestEnergyCarrier',false)) {
        const h=c.headTask?.();
        if (!h?.id) continue;
        if (!fleets.has(h.id)) fleets.set(h.id,[]);
        fleets.get(h.id).push(c);
    }
    for (const {container,source,row,station} of stations) {
        const list=fleets.get(source.id)||[];
        row.peakFleet=Math.max(row.peakFleet,list.length);
        if ((container.store.energy||0)>=1900) row.full++;
        if (source.energyCapacity===3000) row.reserved++;
        if (station?.roadComplete===true) row.finished++;
        for (const c of list) {
            if (c.spawning) continue;
            row.active++;
            if (c.room.name===source.pos.roomName && c.pos.getRangeTo(container)<=4 && c.lastTask()===c.headTask()
                && c.store.getFreeCapacity(RESOURCE_ENERGY)>0 && (container.store.energy||0)<30) row.wait++;
        }
    }
    const mineById=new Map(stations.map(s=>[s.source.id,s]));
    for (const e of home.getEventLog()) {
        if (e.event!==EVENT_TRANSFER||e.data.targetId!==home.storage.id||e.data.resourceType!==RESOURCE_ENERGY) continue;
        const who=Game.getObjectById(e.objectId);
        if (who?.memory.role!=='outerHarvestEnergyCarrier') continue;
        const row=mineById.get(who.headTask()?.id)?.row;
        if (!row) throw Error('Delivery without a fixture mine');
        row.delivered+=e.data.amount; row.first??=Game.time;
    }
    a.samples++;
}
