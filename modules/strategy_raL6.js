// Each flag owns one keeper. One post can fire alone; both posts coordinate.
const controlRoom = () => Memory.raL6Control;
const SOURCE_SHARD = "shard3";
const TARGET_SHARD = "shard2";
const SOURCE = "W31N55";
const PORTAL = "W30N50";
const STAGE = "W30N51";
const POST = "W30N52";
const POSTS = {1:[3,12],2:[3,11]};
const ROUTE = [SOURCE,"W31N56","W30N56","W30N55","W30N54","W30N53",POST,STAGE,PORTAL];
const PIN = {W31N55:[38,0],W31N56:[49,46],W30N56:[6,49]};
const NAME = "raL6_W31N55_crossShard&s3W30N50-s2W30N50_keeper_";
const BODY = [[TOUGH,4,"XGHO2"],[RANGED_ATTACK,27,"XKHO2"],[MOVE,10,"XZHO2"],[HEAL,9,"XLHO2"]];
const PARTS = BODY.flatMap(([part,n]) => Array(n).fill(part));
const BOOSTS_NEEDED = Object.fromEntries(BODY.map(([,n,boost]) => [boost,n*30]));
const TASK = "raL6Keeper";
const FRESH_MS = 90000; // wall time: shard2 and shard3 tick counters are unrelated
const LEAD = 650;
const TRANSFER_GRACE = 220;
const FLAG_ATTEMPT_LIMIT = 12;

const range = (a,b) => Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y));
const owned = room => (room?.controller?.my ?? room?.my) === true;
const position = (room,x,y) => new RoomPosition(x,y,room);
const terrainOpen = (x,y) => !(Game.map.getRoomTerrain(POST).get(x,y)&1);
const goalOpen = () => {
    const room=Game.rooms[controlRoom()];
    return room?.controller?.my===true && !room.controller.safeMode && !room.memory?.stopCrossShardAid;
};
const fresh = p => {
    const age=Date.now()-p?.observedAt;
    return age>=0 && age<=FRESH_MS;
};
const exactPost = (slot,p) => p && p.name===NAME+slot && Number.isInteger(p.x) && Number.isInteger(p.y)
    && p.x===POSTS[slot]?.[0] && p.y===POSTS[slot]?.[1];
const parseFlag = flag => {
    // Game.map only describes this shard. Validate the actual flag and its
    // terrain on shard2, never the same-named room on the spawn shard.
    if(Game.shard.name!==TARGET_SHARD || flag?.pos?.roomName!==POST) return;
    const slot=flag.name===NAME+"1"?1:flag.name===NAME+"2"?2:0;
    if(slot && exactPost(slot,{name:flag.name,x:flag.pos.x,y:flag.pos.y})
        && terrainOpen(flag.pos.x,flag.pos.y)) return slot;
};
const inSpawn = name => !!Game.creeps[name] || Object.values(Game.spawns).some(s=>s.spawning?.name===name);
const taskOf = c => c.memory?.tasks?.[0];
const fullyBoosted = c => !c.spawning && c.body?.length===50 && BODY.every(([part,n,boost]) =>
    c.body.filter(p=>p.type===part && p.boost===boost).length===n);
const hostile = h => h.owner?.username==="zGeneral" && !h.spawning
    && h.body?.some(p=>p.type===RANGED_ATTACK && p.hits>0);
const shielded = h => h.pos.coverRampart?.() || false;
const travel = (c,room,task) => {
    const here=c.room.name;
    const key=here+":"+room;
    if(task.exit?.key!==key) {
        const exits=Game.map.describeExits(here)||{};
        const dir=Number(Object.keys(exits).find(d=>exits[d]===room));
        if(!dir) return;
        const pin=here===STAGE && room===POST ? [task.slot===1?11:12,0] : PIN[here];
        const usePin=pin && ((dir===TOP&&pin[1]===0)||(dir===BOTTOM&&pin[1]===49)
            ||(dir===LEFT&&pin[0]===0)||(dir===RIGHT&&pin[0]===49));
        const tile=usePin?{x:pin[0],y:pin[1]}:c.pos.findClosestByPath(dir);
        if(!tile) return;
        task.exit={key,x:tile.x,y:tile.y,dir};
    }
    const e=task.exit;
    if(c.pos.x===e.x&&c.pos.y===e.y) return c.move(e.dir);
    if(c.moveTo(position(here,e.x,e.y),{range:0,maxRooms:1,reusePath:10,maxOps:900})===ERR_NO_PATH)
        delete task.exit;
};
const rally = (c,task) => {
    if(c.room.name!==STAGE) return travel(c,STAGE,task);
    const x=task.slot===1?11:12;
    if(c.pos.x!==x||c.pos.y!==3)
        c.moveTo(position(STAGE,x,3),{range:0,maxRooms:1,reusePath:10,maxOps:600});
};
const atPost = (c,p) => c?.room.name===POST && p && c.pos.x===p.x && c.pos.y===p.y;
const goPost = (c,p) => c.moveTo(position(POST,p.x,p.y),{range:0,maxRooms:1,reusePath:5,maxOps:600});
const retire = (c,home) => {
    const room=Game.rooms[home];
    if(!owned(room)||!room.spawn?.length) return false;
    c.memory.roomName=home;
    c.popTask().addTask(UtilsTask.taskData("recycleCreep"));
    return true;
};

const pro = {
    parseFlag,
    // One explicitly armed shard2 job. An integer or its decimal API
    // representation arms it; terminal receipts never recreate removed flags.
    placeFlagsOnce() {
        if(Game.shard.name!==TARGET_SHARD) return;
        const value=Memory.raL6FlagOnce;
        if(value==null) return;
        const tick=typeof value==="number" || typeof value==="string"&&/^\d+$/.test(value)
            ? Number(value) : undefined;
        const job=tick===undefined?value:{notBefore:tick,state:"pending",attempts:0};
        if(job.state!=="pending"||!Number.isSafeInteger(job.notBefore)||job.notBefore<=0
            ||Game.time<job.notBefore||!goalOpen()) return;
        const missing=[];
        for(const slot of [1,2]) {
            const name=NAME+slot, flag=Game.flags[name];
            if(flag && parseFlag(flag)!==slot) {
                Memory.raL6FlagOnce={notBefore:job.notBefore,state:"blocked",at:Game.time,conflict:name};
                return; // never move or delete the user's existing flag
            }
            if(!flag) missing.push([slot,name]);
        }
        if(!missing.length) {
            Memory.raL6FlagOnce={notBefore:job.notBefore,state:"done",at:Game.time};
            return; // require Game.flags readback, not only createFlag return codes
        }
        if(Game.time<(job.retryAt||0)) return;
        if((job.attempts||0)>=FLAG_ATTEMPT_LIMIT) {
            Memory.raL6FlagOnce={...job,state:"failed",at:Game.time};
            return;
        }
        const results={};
        for(const [slot,name] of missing) {
            const [x,y]=POSTS[slot];
            const result=position(POST,x,y).createFlag(name,COLOR_RED,COLOR_WHITE);
            results[slot]=result===name?"accepted":result;
        }
        Memory.raL6FlagOnce={...job,attempts:(job.attempts||0)+1,
            retryAt:Game.time+25,results};
    },
    destinationView() {
        if(Game._raL6View) return Game._raL6View;
        const flags={}, members={}, groups={1:[],2:[]};
        for(const slot of [1,2]) {
            const f=Game.flags[NAME+slot];
            if(f&&parseFlag(f)===slot) flags[slot]={name:f.name,x:f.pos.x,y:f.pos.y,ttl:0};
        }
        const posts=Object.values(flags);
        const open=posts.length>0&&goalOpen();
        if(flags[1]||flags[2]) for(const c of Object.values(Game.creeps)) {
            const t=taskOf(c);
            if(t?.taskName===TASK && flags[t.slot]?.name===t.flagName && fullyBoosted(c)) groups[t.slot].push(c);
        }
        for(const slot of [1,2]) if(flags[slot]) {
            const ready=groups[slot].sort((a,b) => {
                const priority = c => (c.room.name===POST || c.room.name===STAGE) && c.ticksToLive>100?1:0;
                return priority(b)-priority(a) || b.ticksToLive-a.ticksToLive || a.name.localeCompare(b.name);
            });
            const c=ready[0];
            if(c) {
                members[slot]=c;
                flags[slot].member=c.name;
                flags[slot].ttl=c.ticksToLive;
            }
            // A new replacement not yet selected for a post still confirms
            // the handoff, so the source does not spawn it a second time.
            flags[slot].arrived=ready.map(e=>e.name).slice(0,3);
        }
        const ready=open&&Object.keys(flags).every(s=>atPost(members[s],flags[s]));
        // Record both actual occupants only when two posts are configured and ready.
        if(ready&&posts.length===2) Memory.raL6KeeperPair=members[1].name+":"+members[2].name;
        else delete Memory.raL6KeeperPair;
        return Game._raL6View={flags,members,open};
    },
    publishPlan() {
        if(Game.shard.name!==TARGET_SHARD) return;
        const v=this.destinationView();
        const plan={observedAt:Date.now(),open:v.open,slots:v.flags};
        if(v.flags[1]||v.flags[2]||Memory.raL6KeeperHadPlan) ManagerCrossShard.publishRaL6Plan(plan);
        if(v.flags[1]||v.flags[2]) Memory.raL6KeeperHadPlan=true;
        else delete Memory.raL6KeeperHadPlan;
        return plan;
    },
    sourcePlan() { return ManagerCrossShard.shardData?.[TARGET_SHARD]?._raL6Keeper; },
    authorized(plan,slot) {
        return (slot===1||slot===2)&&fresh(plan)&&plan.open===true
            && exactPost(slot,plan.slots?.[slot]);
    },
    ensure(plan) {
        if(Game.shard.name!==SOURCE_SHARD||!fresh(plan)||plan.open!==true) return;
        const room=Game.rooms[SOURCE];
        if(!owned(room)||(room.controller?.level??room.level)!==8) return;
        const state=Memory.raL6KeeperSource ||= {};
        for(const slot of [1,2]) {
            if(!this.authorized(plan,slot)) { delete state[slot]; continue; }
            const dst=plan.slots[slot], entry=state[slot];
            if(entry && inSpawn(entry.name)) { delete entry.missingSince; continue; }
            if(entry && dst.member!==entry.name) {
                if(dst.arrived?.includes(entry.name)) { delete entry.missingSince; continue; }
                entry.missingSince??=Game.time;
                if(Game.time-entry.missingSince<TRANSFER_GRACE) continue;
            }
            if(dst.member&&dst.ttl>LEAD) continue;
            if((room.currentEnergyAvailable??room.energyAvailable??Infinity)<6840
                || (Array.isArray(room.spawn)&&!room.spawn.some(s=>!s.spawning&&!room.spawnedMap?.[s.id]))) continue;
            if(!StationLab.boostAble(room,BOOSTS_NEEDED)) continue;
            const boostTasks=StationLab.generatorBoostResTask({...BOOSTS_NEEDED});
            const boost=boostTasks?.[0]||boostTasks?.head?.();
            if(!boost) continue;
            const tasks=[UtilsTask.taskData(TASK,undefined,{slot,flagName:dst.name}),boost];
            const name=StationHive.trySpawn(room,POST,PARTS,"raL6",tasks);
            if(name) {
                state[slot]={name};
                (room._boost_need||=[]).unshift(BOOSTS_NEEDED);
            }
        }
    },
    exec() {
        if(Game.shard.name===TARGET_SHARD && Memory.raL6FlagOnce!=null)
            this.placeFlagsOnce();
        if(Game.time%5!==0) return;
        if(Game.shard.name===TARGET_SHARD && (Memory.raL6KeeperHadPlan||Game.flags[NAME+"1"]||Game.flags[NAME+"2"]))
            this.publishPlan();
        if(Game.shard.name===SOURCE_SHARD) this.ensure(this.sourcePlan());
    },
    canEnterPortal(c,t,portal) {
        const slot=t.raL6KeeperPortal;
        return Game.shard.name===SOURCE_SHARD && fullyBoosted(c)
            && this.authorized(this.sourcePlan(),slot)
            && portal.destination?.shard===TARGET_SHARD && portal.destination?.room===PORTAL;
    },
    isPosted(c) {
        if(Game.shard.name!==TARGET_SHARD||c.room.name!==POST) return false;
        const v=this.destinationView(), t=taskOf(c);
        return v.open&&v.members[t?.slot]===c&&atPost(c,v.flags[t.slot]);
    },
    canShoot(c,target,enemies) {
        return hostile(target)&&!shielded(target)&&range(c.pos,target.pos)<=3
            && !enemies.some(e=>e!==target&&hostile(e)&&range(c.pos,e.pos)<=3);
    },
    defend(c,t) {
        if(!this.isPosted(c)||!global.RaLCombat?.healAlly(c)) c.heal(c); // also at full HP under threat
        const here=c.room.name;
        if(!fullyBoosted(c)) {
            if(Game.shard.name===SOURCE_SHARD && here===SOURCE && !c.spawning) {
                t.boostWaitAt??=Game.time;
                // The last lab intent may not have settled yet.
                if(Game.time-t.boostWaitAt>3) {
                    c.memory.roomName=SOURCE;
                    c.popTask().addTask(UtilsTask.taskData("recycleCreep"));
                }
            }
            return;
        }
        if(Game.shard.name===SOURCE_SHARD) {
            const plan=this.sourcePlan();
            if(!this.authorized(plan,t.slot)) {
                if(fresh(plan)&&!plan.slots?.[t.slot]&&POSTS[t.slot]&&t.flagName===NAME+t.slot) retire(c,SOURCE);
                return;
            }
            const i=ROUTE.indexOf(here);
            if(i>=0&&i<ROUTE.length-1) return travel(c,ROUTE[i+1],t);
            if(here===PORTAL) c.addTask(UtilsTask.taskData("moveCrossShardByPath",undefined,{
                path:[{shard:SOURCE_SHARD,roomName:PORTAL,x:30,y:8}],peaceful:true,
                expectedDestShard:TARGET_SHARD,expectedDestRoom:PORTAL,raL6KeeperPortal:t.slot,
            })).execLastTask();
            return;
        }
        if(Game.shard.name!==TARGET_SHARD) return;
        const v=this.destinationView(), p=v.flags[t.slot];
        if(!p&&POSTS[t.slot]&&t.flagName===NAME+t.slot&&!Game.flags[t.flagName]&&retire(c,controlRoom())) return;
        if(here===PORTAL) { if(v.open) travel(c,STAGE,t); return; }
        if(here!==STAGE&&here!==POST) return;
        if(!v.open || !p || t.flagName!==p.name || v.members[t.slot]!==c)
            return rally(c,t);
        if(here===STAGE) return travel(c,POST,t);
        if(!atPost(c,p)) return goPost(c,p);
        const enemies=global.RaLCombat?.hostiles(c.room)??c.room.find(FIND_HOSTILE_CREEPS);
        const focus=global.RaLCombat?.focus(c)??enemies.find(e=>this.canShoot(c,e,enemies));
        if(focus) c.rangedAttack(focus);
    },
};

Creep.prototype.raL6Keeper=function () { pro.defend(this,this.lastTask()); };
global.RaL6Keeper=pro;
