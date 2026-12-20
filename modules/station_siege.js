// Per-tick home defense. No paths, objects or threat grids go into Memory.
const distance = (a,b) => Math.max(Math.abs(a.x-b.x), Math.abs(a.y-b.y));
const tile = p => p.x + 50*p.y;
const inBox = (p,z) => p.x>=z.minX && p.x<=z.maxX && p.y>=z.minY && p.y<=z.maxY;
const local = (room,c) => c.room?.name===room.name;
const stock = s => s?.store?.[RESOURCE_ENERGY] || 0;
const capacity = c => c.store.getCapacity(RESOURCE_ENERGY);
const workPower = c => c.body.reduce((n,p)=>n+(p.type===WORK && p.hits>0
    ? REPAIR_POWER*(BOOSTS.work[p.boost]?.repair||1) : 0),0);

function build(room) {
    if (room.controller.safeMode) return;
    const enemies = room.getHostileCreeps();
    if (!enemies.length) return;
    const attacks = (room.getEventLog?.() || []).filter(e=>e.event===EVENT_ATTACK && e.data?.damage>0);
    const threats = [];
    for (const c of enemies) {
        if (c.spawning) continue;
        const p = WarDamageCal.power(c);
        const workParts = c.getActiveBodyparts?.(WORK) || 0;
        const owner = c.owner?.username;
        const isDismantleBody = workParts > 0 && owner !== "Invader" && owner !== "Source Keeper"
            && (workParts >= 5 || c.body?.some(pt => pt.type === WORK && pt.hits > 0 && pt.boost && pt.boost.includes("ZH")));
        const dismantle = p.work && (isDismantleBody
            || attacks.some(e=>e.objectId===c.id && e.data.attackType===EVENT_ATTACK_TYPE_DISMANTLE));
        if (p.melee || p.ranged || dismantle)
            threats.push({pos:c.pos, reach:p.ranged ? 3 : 1, power:p, dismantle});
    }
    if (!threats.length) return;
    const core = (room.storage || room.terminal || room.spawn?.[0] || room.controller).pos;
    const zone = global.MeleeDefense?.zone?.(room) || StationDefense.specialConfig?.(room)?.safeZone
        || {minX:1,minY:1,maxX:48,maxY:48};
    const danger = new Uint8Array(2500);
    const blocked = new Set();
    for (const {pos,reach} of threats) {
        for (let y=Math.max(0,pos.y-reach-1);y<=Math.min(49,pos.y+reach+1);y++)
            for (let x=Math.max(0,pos.x-reach-1);x<=Math.min(49,pos.x+reach+1);x++) {
                const k=x+y*50;
                danger[k]=Math.max(danger[k], reach+2-distance(pos,{x,y}));
            }
    }
    const seen = new Map();
    for (const {data} of attacks) seen.set(data.targetId,(seen.get(data.targetId)||0)+data.damage);
    const walls=[], gates=new Set();
    for (const wall of room.getStructures()) {
        if (OBSTACLE_OBJECT_TYPES.includes(wall.structureType)) blocked.add(tile(wall.pos));
        if (wall.structureType!==STRUCTURE_RAMPART || !wall.my || wall.isPublic) continue;
        const k=tile(wall.pos);
        let exposure=0;
        for (const {pos,power,dismantle} of threats) {
            const d=distance(pos,wall.pos);
            if (d<=3) exposure+=power.ranged;
            if (d<=1) exposure+=power.melee+(dismantle ? power.work : 0);
        }
        const damage=seen.get(wall.id)||0;
        if (!exposure && !damage) continue;
        gates.add(k);
        if (wall.hits<wall.hitsMax) walls.push({wall,damage,exposure,ttl:wall.hits/(damage||exposure)});
    }
    // Actual fire outranks proximity. Within each group service the shortest fuse first.
    walls.sort((a,b)=>Number(!!b.damage)-Number(!!a.damage)||a.ttl-b.ttl);
    const targets=walls.filter(w=>w.damage || w.ttl<80);
    const safe=p=>p.roomName===room.name && inBox(p,zone) && !danger[tile(p)] && !gates.has(tile(p));
    const retreat=room.memory.meleeDefense?.retreat;
    const anchor=inBox(core,zone) ? core : retreat && inBox({x:retreat[0],y:retreat[1]},zone)
        ? new RoomPosition(retreat[0],retreat[1],room.name)
        : new RoomPosition(Math.floor((zone.minX+zone.maxX)/2),Math.floor((zone.minY+zone.maxY)/2),room.name);
    const source=[room.storage,room.terminal,...(room.container||[])].find(s=>stock(s)>0 && safe(s.pos));
    // Compute the mask once. A civilian already caught in the fire zone
    // may retreat through equal or lower danger, never through a hotter tile.
    const forbidden=[];
    for(let y=0;y<50;y++) for(let x=0;x<50;x++) {
        if (x<zone.minX || x>zone.maxX || y<zone.minY || y>zone.maxY) forbidden.push(x+50*y);
    }
    const hazards=[];
    for(let k=0;k<danger.length;k++) if (danger[k] || gates.has(k)) hazards.push(k);
    return {room,anchor,zone,danger,gates,safe,targets,source,forbidden,hazards,blocked,threats};
}

function get(room) {
    if (!room?.controller?.my) return;
    if (room._siegeTick!==Game.time) {
        room._siegeTick=Game.time;
        room._siege=build(room);
    }
    return room._siege;
}

// Apply both the movement envelope and the actual firing footprint, even
// when the configured rectangle extends beyond a gate. No stale path reuse.
function cost(s, matrix, pos) {
    const here=s.danger[tile(pos)], inside=inBox(pos,s.zone);
    if (inside) for(const k of s.forbidden) matrix.set(k%50,Math.floor(k/50),255);
    for(const k of s.hazards) {
        const x=k%50,y=Math.floor(k/50),d=s.danger[k];
        if (s.gates.has(k) || d>here) matrix.set(x,y,255);
        else if (matrix.get(x,y)<255) matrix.set(x,y,25*d);
    }
    return matrix;
}
function allowed(s, from, to) {
    return s.safe(to) || (to.roomName===s.room.name && to.x>0 && to.x<49 && to.y>0 && to.y<49
        && (!inBox(from,s.zone)||s.danger[tile(from)]>0)
        && !s.gates.has(tile(to)) && s.danger[tile(to)]<=s.danger[tile(from)]
        && (!inBox(from,s.zone)||inBox(to,s.zone)));
}

function move(c,p,range) {
    if (distance(c.pos,p)>range && !c.fatigue) c.moveTo(p,{range,maxRooms:1,reusePath:0,ignoreCreeps:Game.time%4!==0});
}
function take(c,src) {
    if (distance(c.pos,src.pos)>1) move(c,src.pos,1);
    else c.withdraw(src,RESOURCE_ENERGY);
}
function give(c,dest) {
    if (distance(c.pos,dest.pos)>1) move(c,dest.pos,1);
    else c.transfer(dest,RESOURCE_ENERGY);
}

function insideStand(s,p,wall) {
    return s.safe(p) && distance(p,wall.pos)<=3 && (distance(p,s.anchor)<distance(wall.pos,s.anchor)
        || distance(wall.pos,s.anchor)<=1);
}

function repairPosition(s,c,wall) {
    if (insideStand(s,c.pos,wall)) return c.pos;
    const terrain=s.room.getTerrain();
    let best,score=Infinity;
    for(let x=wall.pos.x-3;x<=wall.pos.x+3;x++) for(let y=wall.pos.y-3;y<=wall.pos.y+3;y++) {
        const pos={x,y,roomName:s.room.name};
        if (!insideStand(s,pos,wall) || s.blocked.has(tile(pos)) || (terrain.get(x,y)&TERRAIN_MASK_WALL)) continue;
        const cost=distance(pos,s.anchor)*5+distance(pos,c.pos);
        if (cost>=score || s.room.lookForAt(LOOK_CREEPS,x,y).length || s.room.lookForAt(LOOK_POWER_CREEPS,x,y).length) continue;
        best=pos;
        score=cost;
    }
    return best;
}

function planRepairs(s) {
    const {room,targets,safe}=s;
    const workers=room.creeps("worker").filter(c=>local(room,c) && c.getActiveBodyparts(WORK)>0
        && !["boostCreepBodyPart","recycleCreep","UnboostCreepBodyPart"].includes(c.lastTask?.()?.taskName));
    const jobs=new Map(), deliveries=new Map();
    const ready=workers.filter(c=>safe(c.pos) && c.store.getUsedCapacity()===stock(c));
    // Allocate one worker to each active front before doubling up. Keep
    // current positions stable even when the two walls trade urgency.
    const needs=targets.map(job=>({job,need:Math.ceil((job.damage||job.exposure)*1.1)}));
    for (let pass=0;pass<ready.length;pass++) for(const item of needs) {
        if (item.need<=0) continue;
        const {wall}=item.job;
        const priority=c=>distance(c.pos,wall.pos)*100-workPower(c)/100;
        const c=ready.filter(w=>!jobs.has(w)).sort((a,b)=>priority(a)-priority(b))[0];
        if (!c) break;
        jobs.set(c,wall);
        const power=workPower(c);
        if(c.ticksToLive>180) item.need-=power;
        if (insideStand(s,c.pos,wall)
            && stock(c)>=c.getActiveBodyparts(WORK)) item.job.committed=(item.job.committed||0)+power;
    }
    const deficit=needs.reduce((sum,item)=>sum+Math.max(0,item.need),0);
    const carriers=room.creeps("carrier").filter(c=>local(room,c) && c.ticksToLive>10
        && c.store.getUsedCapacity()===stock(c) && !c.memory.tasks?.some(t=>t.labLogistics||t.regFun==="registerCarryBoostRes"));
    // Reserve a hauler for the hive and Labs. Keep the supplier near the
    // worker between transfers instead of making a round trip per refill.
    let spare=Math.max(0,carriers.length-1);
    for(const [c,wall] of jobs) {
        if (!spare || !safe(c.pos) || distance(c.pos,wall.pos)>4) continue;
        const best=carriers.filter(h=>!deliveries.has(h) && safe(h.pos) && (stock(h)||s.source)).sort((a,b)=>
            Number(stock(b)>0)-Number(stock(a)>0)||distance(a.pos,c.pos)-distance(b.pos,c.pos))[0];
        if (best) { deliveries.set(best,c); spare--; }
    }
    return {jobs,deliveries,deficit};
}

function prepare(room) {
    const s=get(room);
    if (!s || !s.targets.length || StationDefense.nukeEvacActive(room)) return;
    s.repairs=planRepairs(s);
    if (!s.source) return;
    const workers=room.creeps("worker",false);
    const pending=workers.filter(c=>c.spawning).reduce((n,c)=>n+workPower(c),0);
    const need=s.repairs.deficit-pending;
    if (need<=0 || !room.creeps("carrier").some(c=>local(room,c)) || workers.length>=4 || room.controller.level<6
        || !room.spawn.some(p=>!p.spawning && !room.spawnedMap?.[p.id] && p.isActive())) return;
    const budget=Math.min(3800,room.energyCapacityAvailable);
    if ((room.currentEnergyAvailable??room.energyAvailable)<budget || stock(s.source)<2000) return;
    const parts=Math.min(26,Math.floor((budget-1200)/100));
    if (parts<5) return;
    const body=Array(parts).fill(WORK).concat(Array(10).fill(CARRY),Array(14).fill(MOVE));
    if (StationHive.trySpawn(room,room.name,body,"worker",[])) room._wallRecruit=true;
}

// A colony without a spawn or tower cannot cover a retreat. Leave a
// buffer before contact and avoid the swamp/edge traps of a one-step flee.
function evadeBootstrap(c,s) {
    const r=c.room;
    if (r.spawn?.length || r.tower?.length || r.storage || r.controller?.level>3
        || !["worker","crossShardBuilder"].includes(c.memory.role)) return false;
    const margin=p=>Math.min(...s.threats.map(t=>distance(p,t.pos)-t.reach));
    const here=margin(c.pos);
    if (here>4) return false;
    if (c.fatigue) return true;
    const terrain=r.getTerrain();
    let best,score=-Infinity;
    for (let x=Math.max(1,c.pos.x-1);x<=Math.min(48,c.pos.x+1);x++)
        for (let y=Math.max(1,c.pos.y-1);y<=Math.min(48,c.pos.y+1);y++) {
            const p={x,y,roomName:r.name}, ground=terrain.get(x,y);
            if ((x===c.pos.x && y===c.pos.y) || ground&TERRAIN_MASK_WALL || s.blocked.has(tile(p))
                || !allowed(s,c.pos,p) || r.lookForAt(LOOK_CREEPS,x,y).length) continue;
            const gap=margin(p);
            if (gap<here) continue;
            const edge=Math.min(x,y,49-x,49-y,8);
            const rank=gap*20+edge*2-(ground&TERRAIN_MASK_SWAMP?30:0)-distance(p,s.anchor)*0.01;
            if (rank>score) {score=rank;best=p;}
        }
    if (best) c.move(c.pos.getDirectionTo(best.x,best.y));
    return true;
}

function civilian(c,s) {
    if (evadeBootstrap(c,s)) return true;
    const {anchor,safe,source,repairs}=s;
    if (!safe(c.pos)) {
        // Flee a moving enemy even when the normal refuge is under fire.
        if (s.danger[tile(c.pos)] && !c.fatigue) {
            let best,score=Infinity;
            const terrain=c.room.getTerrain();
            for(let x=Math.max(1,c.pos.x-1);x<=Math.min(48,c.pos.x+1);x++)
                for(let y=Math.max(1,c.pos.y-1);y<=Math.min(48,c.pos.y+1);y++) {
                    const p={x,y,roomName:c.room.name}, k=tile(p);
                    if (!allowed(s,c.pos,p) || s.blocked.has(k) || (terrain.get(x,y)&TERRAIN_MASK_WALL)
                        || s.danger[k]>=s.danger[tile(c.pos)] || c.room.lookForAt(LOOK_CREEPS,x,y).length) continue;
                    const rank=s.danger[k]*100+distance(p,anchor);
                    if (rank<score) { best=p; score=rank; }
                }
            if (best) { c.move(c.pos.getDirectionTo(best.x,best.y)); return true; }
        }
        move(c,anchor,1);
        return true;
    }
    const wall=repairs?.jobs.get(c);
    if (!wall && c.memory.siegeDry!=null) delete c.memory.siegeDry;
    if (wall && (stock(c) || source || [...repairs.deliveries.values()].includes(c))) {
        const near=insideStand(s,c.pos,wall);
        if (near && stock(c)) {
            c.repair(wall);
            delete c.memory.siegeDry;
        }
        else if (!stock(c) && source) {
            c.memory.siegeDry ??= Game.time;
            if (!near || Game.time-c.memory.siegeDry>8 || ![...repairs.deliveries.values()].includes(c)) take(c,source);
        }
        else if (!near) {
            const stand=repairPosition(s,c,wall);
            if (stand) move(c,stand,0);
        }
        return true;
    }
    const worker=repairs?.deliveries.get(c);
    if (worker) {
        if (!stock(c)) take(c,source);
        else if (stock(worker)<capacity(worker)*0.7) give(c,worker);
        else move(c,worker.pos,1);
        return true;
    }
    return false;
}

// True when a worker is already assigned to repair `wall` and the wall is not
// critically about to fall — lets towers stay 100% focused on combat/healing.
function isWorkerCovering(room, wall) {
    if (!wall || wall.hits < 20000) return false;
    const s = get(room);
    if (!s) return false;
    const target = s.targets.find(o => o.wall === wall || o.wall?.id === wall.id);
    if (target && target.ttl < 30) return false;
    const jobs = s.repairs?.jobs;
    if (!jobs?.size) return false;
    for (const [worker, assigned] of jobs) {
        if ((assigned === wall || assigned?.id === wall.id)
            && stock(worker) >= (worker.getActiveBodyparts?.(WORK) || 1)) return true;
    }
    return false;
}

function towerRepair(room,tower) {
    const s=get(room);
    const job=s?.targets.find(o=>o.damage>(o.committed||0) && !isWorkerCovering(room,o.wall));
    if (!job || !job.damage || stock(tower)<(job.ttl<30?100:450)) return false;
    // Preserve the last energy for healing and lethal shots when the
    // existing wall could outlast a full enemy lifetime without repairs.
    if (job.ttl>1500 && stock(room.storage)+stock(room.terminal)<10000) return false;
    if (tower.repair(job.wall)!==OK) return false;
    const d=distance(tower.pos,job.wall.pos);
    job.committed=(job.committed||0)+Math.floor((TOWER_POWER_REPAIR-40*Math.min(15,Math.max(0,d-5)))*WarDamageCal.towerMultiplier(tower));
    return true;
}
global.StationSiege={get,prepare,civilian,cost,allowed,towerRepair,isWorkerCovering};
