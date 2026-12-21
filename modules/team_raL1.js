/**
 * 一体机
 * raL1[_roomName][_keeper][_hash]
 * raL1_W1N4_1
 * raL1_W3N8_1
 * raL1_W23N19_1
 * raL1_E48S19_crossShard&s2WE50S20-s1E50S20_keeper_1
 */



global.raL1Target = ""

// Verified shard2 <-> shard3 portal pairs, mirrored from
// strategy_crossShardSupply.PORTALS. Keys are "<originShard><originRoom>-
// <targetShard><targetRoom>"; the flag's actual position remains the target,
// so a flag placed in any room (W30N51, W30N52, ...) walks there after landing.
const DEFAULT_CROSS_SHARD_PATHS = {
    "s3E50S30-s2E50S30": {path:[{shard:"shard3",roomName:"E50S30",x:15,y:5}]},
    "s2E50S30-s3E50S30": {path:[{shard:"shard2",roomName:"E50S30",x:42,y:27}]},
    "s3E40S30-s2E40S30": {path:[{shard:"shard3",roomName:"E40S30",x:14,y:8}]},
    "s2E40S30-s3E40S30": {path:[{shard:"shard2",roomName:"E40S30",x:30,y:37}]},
    "s3E50S20-s2E50S20": {path:[{shard:"shard3",roomName:"E50S20",x:22,y:5}]},
    "s2E50S20-s3E50S20": {path:[{shard:"shard2",roomName:"E50S20",x:4,y:15}]},
    "s3W30N50-s2W30N50": {path:[{shard:"shard3",roomName:"W30N50",x:30,y:8}]},
    "s2W30N50-s3W30N50": {path:[{shard:"shard2",roomName:"W30N50",x:4,y:21}]},
};
global.pathData = Object.assign({}, DEFAULT_CROSS_SHARD_PATHS,
    (Memory.pathData && typeof Memory.pathData === "object" && !Array.isArray(Memory.pathData))
        ? Memory.pathData : {},
    global.pathData || {});

// Keep persisted cross-shard tasks inert until manager_crossShard is restored.
// The full manager replaces this placeholder when it is mounted first.
if (!Creep.prototype.moveCrossShardByPath) {
    Creep.prototype.moveCrossShardByPath = function () {
        if (Game.time % 100 == 0) this.say("cross paused");
    }
}

// shard1 / E50S20

// One primary keeper owns the threat record and two temporary slots. These
// slots share its physical flag, not its spawn timer or in-transit identity.
function nodeWatch(flag) {
    if (!flag?.name.startsWith("raL1_") || !flag.name.includes("_keeper")
        || !flag.memory?.spawnRooms?.length || flag.memory.noRespawn) return;
    const name=flag.pos.roomName;
    const cache=Game._nodeWatches ||= {};
    if (cache[name]) return cache[name];
    const flags=(global.ManagerFlags?.getFlagsByPrefix?.("raL1") || Object.values(Game.flags||{}))
        .filter(f=>f.pos.roomName===name && f.name.includes("_keeper") && f.memory.spawnRooms?.length
            && !f.memory.noRespawn && f.name.startsWith("raL1_"));
    const primary=flags.find(f=>!f.memory.nodeReserve);
    if (!primary || primary.memory?.noNodeExpand === true) return;
    const room=Game.rooms?.[name], mem=primary.memory;
    if (room?.controller?.owner) return;
    const enemies=room ? garrisonHostiles(room).filter(e=>!e.spawning && e.owner?.username!=="lp136") : [];
    const ranged=enemies.filter(e=>e.getActiveBodyparts(RANGED_ATTACK)>0);
    if (ranged.length>=4) mem.nodeAlarm=Game.time;
    const alert=Number.isFinite(mem.nodeAlarm) && Game.time-mem.nodeAlarm< (room ? 50 : 150);
    if (!alert) {
        delete mem.nodeAlarm;
        delete mem.nodeTeam;
        delete mem.nodeRally;
    }
    return cache[name]={primary,flags,enemies,alert,room};
}

function nodeSlot(flag,slot) {
    return slot ? ((flag.memory.nodeSlots ||= {})[slot] ||= {}) : flag.memory;
}

function nodeRally(crew,node,enemies,closed,terrain,prev) {
    const origin=node.pos, room=crew[0]?.room;
    const safe=(x,y)=>garrisonSquareLegal(room,x,y,closed,terrain)
        && enemies.every(e=>Math.max(x-e.pos.x,e.pos.x-x-1,y-e.pos.y,e.pos.y-y-1)>5);
    if (prev && safe(prev.x,prev.y) && garrisonRange(prev,origin)<=14) return prev;
    // A common assembly point away from the exit, with four distinct tiles.
    let best,score=Infinity;
    for(let x=Math.max(1,origin.x-13);x<=Math.min(47,origin.x+13);x++)
        for(let y=Math.max(1,origin.y-13);y<=Math.min(47,origin.y+13);y++) {
            const d=Math.max(Math.abs(x-origin.x),Math.abs(y-origin.y));
            if (d<3 || !safe(x,y)) continue;
            const p={x,y},cost=d*4+crew.reduce((n,c)=>n+garrisonRange(p,c),0);
            if (cost<score) {score=cost;best=p;}
        }
    return best;
}

function nodeCombat(room,watch,node) {
    const team=room.find(FIND_MY_CREEPS).filter(c=>{
        const t=c.memory?.tasks?.[0];
        return !c.spawning && t?.taskName==="raL1" && watch.flags.some(f=>f.name===t.id);
    });
    const enemies=watch.enemies.filter(e=>!e.pos.coverRampart?.());
    const threats=enemies.filter(garrisonArmed);
    const range=garrisonRange;
    const fit=c=>c.body.length===50 && c.body.every(p=>p.boost?.startsWith("X"))
        && c.getActiveBodyparts(RANGED_ATTACK)>0 && c.getActiveBodyparts(HEAL)>0 && c.hits>=c.hitsMax*0.75;
    const mem=watch.primary.memory;
    const old=mem.nodeTeam||[];
    const crew=team.filter(fit).sort((a,b)=>Number(old.includes(b.name))-Number(old.includes(a.name))
        || b.ticksToLive-a.ticksToLive || a.name.localeCompare(b.name)).slice(0,4);
    const pivot=garrisonPivot(crew);
    const closed=garrisonBlocks(room,crew),terrain=Game.map.getRoomTerrain(room.name);
    const melee=threats.filter(e=>e.getActiveBodyparts(ATTACK)>0);
    const unsafe=crew.some(c=>melee.some(e=>range(c,e)<=2));
    const formed=pivot && !unsafe && crew.every(c=>!c.pos.isBorder());
    const frame=garrisonKeeperCombat(room,team,enemies);
    // Prefer a shared volley even if an individual could hit an easier decoy.
    const shooters=crew.filter(c=>frame.heal.get(c.name)?.direct!==false);
    const ranked=threats.map(e=>({e,count:shooters.filter(c=>range(c,e)<=3).length,
        onNode:range(e,node)<=3,dist:range(e,node)}))
        .sort((a,b)=>b.count-a.count || Number(b.onNode)-Number(a.onNode)
            || a.e.hits-b.e.hits || a.dist-b.dist || a.e.name.localeCompare(b.e.name));
    const focus=ranked[0]?.e;
    for (const c of team) {
        if (focus && range(c,focus)<=3) frame.shots.set(c.name,focus);
        garrisonIssueCombat(c,frame);
    }
    const key="node:"+room.name;
    if (formed) {
        mem.nodeTeam=crew.map(c=>c.name);
        delete mem.nodeRally;
        const goal=focus && range(focus,node)<=8 ? focus.pos : node.pos;
        // All four advance by the same vector or hold together. Stop once
        // the whole square has range; never path through a melee screen.
        if (focus && ranked[0].count===4 && range(focus,node)<=8) return;
        if (melee.some(e=>crew.some(c=>range(c,e)<=3))) return;
        if (!crew.some(c=>c.fatigue)) {
            const goals=[];
            for(let x=goal.x-3;x<=goal.x+2;x++)for(let y=goal.y-3;y<=goal.y+2;y++)
                if(garrisonSquareLegal(room,x,y,closed,terrain))
                    goals.push({pos:new RoomPosition(x,y,room.name),range:0});
            if(goals.length) garrisonNavigateSquare(crew,pivot,goals,key,undefined,true);
        }
        return;
    }
    delete mem.nodeTeam;
    const rally=mem.nodeRally=nodeRally(crew,node,threats,closed,terrain,mem.nodeRally);
    const spots=rally ? GARRISON_OFFSETS.map(([dx,dy])=>new RoomPosition(rally.x+dx,rally.y+dy,room.name)) : [];
    const seats=new Map();
    for(const c of crew) {
        const i=spots.findIndex(p=>range(c,p)===0);
        if(i>=0) seats.set(c,spots.splice(i,1)[0]);
    }
    for(const c of team) {
        if(c.fatigue)continue;
        const close=threats.filter(e=>range(c,e)<=(e.getActiveBodyparts(RANGED_ATTACK)?4:2));
        if(close.length){
            const flee=PathFinder.search(c.pos,close.map(e=>({pos:e.pos,range:e.getActiveBodyparts(RANGED_ATTACK)?4:2})),
                {flee:true,maxRooms:1,maxOps:300});
            const step=flee.path[0];
            if(step&&!step.isBorder()) {c.move(c.pos.getDirectionTo(step));continue;}
        }
        if(!crew.includes(c)||seats.has(c)||!spots.length)continue;
        const seat=spots.shift();
        c.moveTo(seat,{range:0,maxRooms:1,ignoreCreeps:false,reusePath:0,costCallback:(name,m)=>{
            for(const e of threats) {
                const r=e.getActiveBodyparts(RANGED_ATTACK)?4:2;
                for(let x=Math.max(0,e.pos.x-r);x<=Math.min(49,e.pos.x+r);x++)
                    for(let y=Math.max(0,e.pos.y-r);y<=Math.min(49,e.pos.y+r);y++)m.set(x,y,255);
            }
            return m;
        }});
    }
}

Creep.prototype.registerRaL1=function () {
    let flag= Game.flags[this.headTask().id];
    if(flag&&flag.memory){
        const state=nodeSlot(flag,this.headTask().nodeSlot);
        // Overlapping watches both register every tick. Keep the younger
        // one as the replacement clock even if the old guard registers last.
        const current = Game.creeps?.[state.creepName];
        if (flag.name.includes("_keeper") && current && current.name !== this.name
            && current.ticksToLive >= this.ticksToLive) return;
        state.creepName = this.name
        // Landing proof for one-shot flags: the watcher cleanup only deletes a
        // flag after the creep has actually run on the destination shard and
        // then disappeared from Game.creeps.
        state.landedAt = Game.time
        if(this.spawning)state.spawnTime = Game.time
    }
}

let roundRoom = [
    "E51S21",
    "E51S19",
    "E52S21",
    "E53S19",
    "E55S21",
    "E57S19",
    "E59S18",
    "E58S18",
    "E58S16",
    "E56S17",
    "E57S15",
    "E53S16",
    "E54S18",
    "E52S17",
]

let funChangePos = (flag,creep)=>{
    if(creep.memory.lastRoomIndex===undefined){
        creep.memory.lastRoomIndex=0;
        flag.setPositionNextTick(new RoomPosition(25,25,roundRoom[creep.memory.lastRoomIndex]))
    }
    else if(roundRoom[creep.memory.lastRoomIndex]==creep.room.name){
        creep.memory.lastRoomTick+=1;
        if(creep.memory.lastRoomTick>50){
            // roundRoom 只有 14 项，下标必须取模；原来一直自增，越界后
            // roundRoom[i] 为 undefined，new RoomPosition(25,25,undefined) 抛错，
            // 环形巡游直接停摆。
            creep.memory.lastRoomIndex=(creep.memory.lastRoomIndex+1)%roundRoom.length;
            flag.setPositionNextTick(new RoomPosition(25,25,roundRoom[creep.memory.lastRoomIndex]))
        }
    }else {
        creep.memory.lastRoomTick = 0;
    }
}

Creep.prototype.raL1=function () {
    let flag= Game.flags[this.headTask().id];
    if (!flag) {
        this.suicide();
        return;
    }
    const keeper=flag.name.includes("_keeper") && this.body.some(p=>p.type===RANGED_ATTACK && p.hits>0);
    if (keeper && this.room.name!==flag.pos.roomName) {
        // Transit is not a combat post. No chase, volley, exit retreat or
        // friendly swaps at the landing portal. Heal through incidental fire.
        if (this.body.some(p=>p.type===HEAL && p.hits>0)) this.heal(this);
        return this.moveTo(flag.pos,{range:1,ignoreCreeps:false});
    }
    if (keeper && flag.memory.spawnRooms?.length && !this.room.controller?.owner) {
        const watch=nodeWatch(flag);
        if (watch?.alert) {
            if (!watch.acted) {
                watch.acted=true;
                const node=this.room.find(FIND_STRUCTURES,{filter:s=>s.structureType==="terminalNode"})[0];
                nodeCombat(this.room,watch,node||watch.primary);
            }
            return;
        }
    }
    // 目标房被别人 reserve/claim：先算塔/敌对爬伤害，拆得动才拆，拆不动就撤。
    if (global.RaL1Siege && RaL1Siege.tick(this, flag)) return;
    if(flag&&flag.memory.roundRoom)funChangePos(flag,this);
    // A node is neutral, never a siege target. Resolve this before the
    // generic volley, flag-tile attack and chase logic can issue intents.
    if (keeper && !this.room.controller?.owner) {
        const room=this.room;
        if (room._terminalNode == null)
            room._terminalNode=room.find?.(FIND_STRUCTURES,{filter:s=>s.structureType==="terminalNode"})?.[0] || false;
        const node=room._terminalNode;
        if (node?.pos) {
            const gap=(a,b)=>Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y));
            const active=(c,type)=>c.body.some(p=>p.type===type && p.hits>0);
            const threats=room._nodeThreats ||= (room.getHostileCreeps?.() || room.find(FIND_HOSTILE_CREEPS))
                .filter(c=>c.owner?.username!=="lp136" && !c.pos.coverRampart?.())
                .map(c=>{
                    const melee=active(c,ATTACK), ranged=active(c,RANGED_ATTACK);
                    const d=gap(c.pos,node.pos);
                    const rank=(melee && d<=1 || ranged && d<=3) ? 0 : melee || ranged ? 1 : 2;
                    return {c,melee,d,rank};
                }).sort((a,b)=>a.rank-b.rank || a.c.hits-b.c.hits || a.d-b.d || String(a.c.id).localeCompare(String(b.c.id)));
            const near=t=>gap(this.pos,t.c.pos);
            const shot=threats.find(t=>near(t)<=3);
            if (shot) this.rangedAttack(shot.c);
            if (!global.RaLCombat?.healAlly(this) && active(this,HEAL)) this.heal(this);
            const danger=threats.filter(t=>t.melee && near(t)<=2);
            if (danger.length) {
                const flee=PathFinder.search(this.pos,danger.map(t=>({pos:t.c.pos,range:2})),
                    {flee:true,maxRooms:1,maxOps:150});
                const step=flee.path[0];
                if (step && step.x>0 && step.x<49 && step.y>0 && step.y<49)
                    return this.move(this.pos.getDirectionTo(step));
                return;
            }
            const target=threats.find(t=>t.rank===0);
            const opts={maxRooms:1,ignoreCreeps:false};
            if (target && near(target)>3)
                return this.moveTo(target.c.pos,{...opts,range:3});
            // Prefer the marked tile. A relocated node may be far from
            // the old flag. Keep both relief and incumbent off the exits.
            const interior=p=>p.x>0 && p.x<49 && p.y>0 && p.y<49;
            if (target && interior(this.pos)) return;
            const marked=gap(flag.pos,node.pos)<=3 && interior(flag.pos) && flag.pos.walkable?.();
            const anchor=marked ? flag.pos : node.pos;
            if (gap(this.pos,anchor)>4)
                return this.moveTo(anchor,{...opts,range:1});
            const taken=room._keeperTiles ||= new Set();
            const key=p=>p.x*50+p.y;
            const open=p=>interior(p) && !taken.has(key(p)) && gap(p,node.pos)<=3
                && (gap(p,this.pos)===0 || p.walkable?.(true));
            const slot=marked && open(anchor) ? anchor :
                anchor.nearPos?.(2).filter(open).sort((a,b)=>
                    gap(a,anchor)-gap(b,anchor) || gap(a,this.pos)-gap(b,this.pos) || key(a)-key(b))[0];
            if (slot) {
                taken.add(key(slot));
                if (gap(slot,this.pos)) return this.moveTo(slot,{...opts,range:0});
            } else if (gap(this.pos,anchor)>1 || !interior(this.pos)) {
                return this.moveTo(anchor,{...opts,range:1});
            }
            return;
        }
    }
    if (keeper && !this.room.controller?.owner) {
        // While the node is a ruin, hold nearby without chasing passing units.
        if (this.hits<this.hitsMax) this.heal(this);
        if (!this.pos.inRangeTo(flag.pos,1) || this.pos.isBorder?.())
            this.moveTo(flag.pos,{range:1,ignoreCreeps:false,maxRooms:1});
        return;
    }
    const focus=global.RaLCombat?.focus(this);
    // Only the attack intent is shared. The flag, movement, and retreat below
    // still run independently; don't emit a competing mass-attack intent.
    const focusShot=focus&&this.body.some(p=>p.type===RANGED_ATTACK&&p.hits>0)
        &&this.rangedAttack(focus)===OK;
    const focusStrike=focus&&!focusShot&&this.body.some(p=>p.type===ATTACK&&p.hits>0)
        &&this.attack(focus)===OK;
    const shoot=target=>focusShot ? OK : this.rangedAttack(target);
    const splash=()=>focusShot ? OK : this.rangedMassAttack();
    const strike=target=>focusStrike ? OK : this.attack(target);
    // let inner=pos=> pos.x>=2&&pos.x<=48&&pos.y>=2&&pos.y<=48;
    this.atk=function(){
        let forcedTarget = Game.getObjectById(raL1Target);
        if(forcedTarget?.pos?.roomName!==this.room.name) forcedTarget=undefined;
        let cachedTarget = this.memory.raL1TargetUntil >= Game.time ? Game.getObjectById(this.memory.raL1TargetId) : undefined;
        if(cachedTarget && cachedTarget.pos.roomName != this.room.name)cachedTarget = undefined;
        let em=forcedTarget || cachedTarget;//this.pos.findClosestByPath(FIND_HOSTILE_CREEPS);//
        let isHostileCreep = !!(em && em.body);
        let isHostileConstruction = false;
        let isSite = !!(em && em.progressTotal !== undefined && em.hits === undefined);
        if(!em)em = flag.room&&flag.pos.lookFor(LOOK_STRUCTURES).find(e=>!e.my && e.structureType !== STRUCTURE_CONTAINER)
        if(!em) em=this.pos.findClosestByPath(FIND_HOSTILE_STRUCTURES,{range:3,filter:e=>e.hits&&e.structureType!=STRUCTURE_WALL&&e.structureType!=STRUCTURE_POWER_BANK&&!e.pos.coverRampart()});
        if(!em){
            // owner 是 {username} 对象：原写法 e.owner.name 恒 undefined，
            // 白名单豁免（lp136）完全无效，raL1 会照打白名单玩家
            em=this.pos.findClosestByPath(FIND_HOSTILE_CREEPS,{filter:e=>e.body.length>2&&e.body.find(e=>e.type==RANGED_ATTACK)&&!e.pos.coverRampart()&&e.owner.username !== 'lp136'});//
            if(em)isHostileCreep = true;
        }
        if(!em){
            em=this.pos.findClosestByPath(FIND_HOSTILE_CREEPS,{filter:e=>e.body.length>2&&!e.body.find(e=>e.type==TOUGH && e.boost)&&!e.pos.coverRampart()});//
            if(em)isHostileCreep = true;
        }
        if(!em)em=this.pos.findClosestByPath(FIND_HOSTILE_POWER_CREEPS);
        if(!em){
            em=this.pos.findClosestByPath(FIND_HOSTILE_CONSTRUCTION_SITES,{filter:e=>e.progress })
            if (em) isSite=true
        }
        if(!em)em=this.pos.findClosestByPath(FIND_HOSTILE_STRUCTURES,{filter:e=>e.structureType==STRUCTURE_SPAWN&& e.structureType!=STRUCTURE_POWER_BANK});
        if(!em)em=this.pos.findClosestByPath(FIND_HOSTILE_STRUCTURES,{filter:e=>e.hits&&e.structureType!=STRUCTURE_RAMPART&& e.structureType!=STRUCTURE_POWER_BANK});//&&e.structureType!=STRUCTURE_SPAWN
        if(!em&&this.room.controller&&this.room.controller.owner&&!this.room.my){
            em=this.pos.findClosestByPath(FIND_STRUCTURES,{filter:e=>e.hits});
        }//&&e.structureType!=STRUCTURE_SPAWN
        if(!em)em=this.pos.findClosestByPath(FIND_HOSTILE_STRUCTURES,{filter:e=>e.structureType!=STRUCTURE_INVADER_CORE&&e.structureType!=STRUCTURE_CONTROLLER && e.structureType!=STRUCTURE_POWER_BANK});
        if(!em){
            em=this.pos.findClosestByPath(FIND_HOSTILE_CREEPS,{filter:e=>!e.pos.coverRampart()});//,{filter:e=>e.body.filter(e=>e.type==ATTACK||e.type==RANGED_ATTACK)}
            if(em)isHostileCreep = true;
        }

        if(!em)em = this.pos.findInRange(FIND_HOSTILE_CREEPS,3,{filter:e=>!e.pos.coverRampart()}).head()
        if(!em)em = this.pos.findInRange(FIND_HOSTILE_STRUCTURES,3, {filter:e=>e.structureType!=STRUCTURE_POWER_BANK}).head()

        if(em && !forcedTarget && !cachedTarget){
            this.memory.raL1TargetId = em.id;
            this.memory.raL1TargetUntil = Game.time + 3;
        }else if(!em){
            delete this.memory.raL1TargetId;
            delete this.memory.raL1TargetUntil;
        }

        if(em && global.HelperVisual && isCpuFeatureEnabled("visual"))HelperVisual.showText(em,"X")
        if(em&&em.structureType)isHostileConstruction=true
        if(isHostileConstruction){
            if ( !this.pos.inRangeTo(em, 2)) {
                this.moveTo(em)
            }
            else if (isSite) {
                this.moveTo(em)
            }
            if(this.pos.isNearTo(em)&&(em.pos.coverRampart()||em.owner)){
                let em1 = this.pos.findInRange(FIND_HOSTILE_CREEPS,3,{filter:e=>!e.pos.coverRampart()&&!this.pos.isNearTo(e)}).head();// 找附近的爬
                // if(!em1)em1 = this.pos.findInRange(FIND_STRUCTURES,3,{filter:e=>e.hits<=25000&&!e.owner&&!e.pos.coverRampart()}).head();// 没事就找建筑打
                if(em1) shoot(em1)
                else splash()
            }else if(shoot(em)==ERR_NOT_IN_RANGE){//||!inner(this.pos)
                // this.rangedMassAttack()
                // if (em) this.moveTo(em)
                if(this.room.controller&&this.room.controller.owner&&!this.room.my){
                    em= this.pos.findClosestByRange(FIND_STRUCTURES,{filter:e=>e.hits})
                    shoot(em)
                }
            }
            let em1 = this.pos.findInRange(FIND_HOSTILE_CREEPS,3,{filter:e=>!e.pos.coverRampart()&&!this.pos.isNearTo(e)}).head();// 找附近的爬
            if(em1) shoot(em1)
        } else if(isHostileCreep){
            // Logger.log("TeamRaL1", em.id);
            this.moveTo(em);
            if(this.pos.isNearTo(em)&& em && em.body && this.body.find(e=>e.type==RANGED_ATTACK)) {splash()}
            else if (this.pos.isNearTo(em)&& em && em.body && this.body.find(e=>e.type==ATTACK)) {strike(em)}
            else if(shoot(em)==ERR_NOT_IN_RANGE){//||!inner(this.pos)
                // this.rangedMassAttack()
                if(this.room.controller&&this.room.controller.owner&&!this.room.my){
                    em= this.pos.findClosestByRange(FIND_STRUCTURES,{filter:e=>e.hits})
                    shoot(em)
                }
                else if (this.pos.isNearTo(em)&&em.structureType!=STRUCTURE_WALL&&em.structureType!=STRUCTURE_ROAD&&em.structureType!=STRUCTURE_CONTAINER) {
                    splash()
                }
            }
            // if(this.pos.inRangeTo(em,2)){
            //     em.range = 4
            //     let path = PathFinder.search(this.pos,em,{flee:true}).path;
            //     let code = this.moveByPath(path)
            //     // log(code,PathFinder.search(this.pos,em,{flee:true}))
            // }
        }else if(em){
            if(shoot(em)==ERR_NOT_IN_RANGE){//||!inner(this.pos)
                splash()
            }
            if(!this.pos.inRangeTo(em,1)){
                this.moveTo(em)
            }
        } else if(!em && !this.pos.isEqualTo(tarPos)){
            this.moveTo(tarPos);
        }
        if(this.hits+1002<this.hitsMax){
            let exit=this.pos.findClosestByPath(FIND_EXIT);
            if(exit)this.moveTo(exit);
        }
    };
    if (!global.RaLCombat?.healAlly(this) && this.body.find(e=>e.type==HEAL)
        && (this.hits < this.hitsMax || !this.body.find(e=>e.type==ATTACK)))
    this.heal(this);

    // let attackHostile = this.pos.findInRange(FIND_HOSTILE_CREEPS,3).find(e=>e.body.find(t=>t.boost == "XUH2O"))
    // if(attackHostile) {
    //     if (flag.pos.roomName == "E28N5"&&this.pos.roomName=="E28N5"||flag.pos.roomName == "E28N6"&&this.pos.roomName=="E28N6"){
    //         let k = _.shuffle(this.room.find(FIND_STRUCTURES,{filter:e=>e.pos.y==2&&this.pos.inRangeTo(e,12)})).head()
    //         if(k)flag.setPositionNextTick(new RoomPosition(k.pos.x||9, 47, "E28N6"))
    //     }
    //     flag.memory.attackConcat = Game.time + 12
    // }
    // // else if(this.pos.findInRange(FIND_HOSTILE_CREEPS,7).find(e=>e.body.find(t=>t.boost == "XKHO2"||t.type==ATTACK))){
    // //     this.moveTo(new RoomPosition( 4, 13, "E28N5"))
    // // }
    // if(flag.pos.roomName=="E28N6"&&this.pos.roomName=="E28N6"){
    //     // log(flag.memory.attackConcat)
    //     if(((flag.memory.attackConcat||0)<Game.time||this.pos.isNearTo(flag))&&flag.room.find(FIND_HOSTILE_CREEPS).length==0){
    //         flag.setPositionNextTick(new RoomPosition( flag.pos.x, 2, "E28N5"))
    //     }
    // }

    var attackHostile = null
    attackHostile = this.pos.findInRange(FIND_HOSTILE_CREEPS,3).find(e=>e.body.find(t=>t.boost == "XUH2O"))
    if(attackHostile){
        if(this.room.controller&&this.room.controller.owner&&!this.room.my&&this.room.tower.length){//如果房间有塔就往外面跑
            // let em = attackHostile;
            // if(this.pos.inRangeTo(em,5)&&!this.pos.isNearTo(em)){// 距离等于5的时候开始风筝
            //     em.range = this.pos.getRangeTo(em)+1
            //     let path = PathFinder.search(this.pos,em,{flee:true}).path;
            //     this.moveByPath(path)
            //     this.rangedAttack(em)
            // }
            // let exit=this.pos.findClosestByPath(FIND_EXIT);
            // if(exit&&this.pos.isNearTo(exit))this.moveTo(exit);

            let exit=this.pos.findClosestByPath(FIND_EXIT);
            this.moveTo(exit);

            splash();
            if(flag.name.indexOf("_skip")>=0) {
                if (this.pos.roomName == "E24N3") flag.setPositionNextTick(new RoomPosition( 8, 48, "E28N5"))
                if (this.pos.roomName == "E28N5") flag.setPositionNextTick(new RoomPosition(39, 34, "E25N1"))
            }
        }else{// 跑到外面还在追就风筝他！
            let em = attackHostile;
            if(this.pos.inRangeTo(em,2)){// 距离等于2的时候开始风筝
                em.range = this.pos.getRangeTo(em)+1
                let path = PathFinder.search(this.pos,em,{flee:true}).path;
                this.moveByPath(path)
                shoot(em)

                let exit=this.pos.findClosestByPath(FIND_EXIT);
                if(exit&&this.pos.isNearTo(exit)&&this.pos.isNearTo(em))this.moveTo(exit);
            }
        }
        return;
    }

    this.atkOutRoom=function () {
        let creeps = this.pos.findInRange(FIND_HOSTILE_CREEPS,1);
        if (creeps.length) {
            return splash();
        }
        creeps = this.pos.findInRange(FIND_HOSTILE_CREEPS,3);
        if(creeps.length){
            shoot(creeps.maxBy(e=>-e.hits));
        }
    }

    if(!flag)return;
    let tarPos = flag.pos;
    if(this.room.name!=flag.pos.roomName) {
        let inner=pos=> pos.x>2&&pos.x<47&&pos.y>2&&pos.y<47;
        if(this.hits+1002<this.hitsMax&&!inner(this.pos)&&!this.room.tower.find(e=>!e.my)){
            this.atkOutRoom();
            this.moveTo(new RoomPosition(25,25,this.room.name));
            //let t=this.$moveTo(tarPos);
        }else if(this.hits+1002>=this.hitsMax){
            this.atkOutRoom();
            this.moveTo(tarPos);
        }else{
            this.atk();
        }
    }else{
        if(this.hits+1002>=this.hitsMax){ // change
            this.atk();
        }else{
            this.atkOutRoom();
            this.moveTo(new RoomPosition(25,25,this.room.name));
        }
    }
};

let pro = {

    // raBody1:ManagerCreeps.calcBodyPart({ [TOUGH]: 11, [RANGED_ATTACK]: 6, [MOVE]: 10 , [HEAL]: 23 }),
    raBody1:ManagerCreeps.calcBodyPart([ [TOUGH,6],[RANGED_ATTACK,22],[MOVE,9],[HEAL,12],[MOVE,1]]),
    raBoost1:()=>{return {[BOOST_RES["damage"][2]]:30*6,[BOOST_RES["rangedAttack"][2]]:30*22,[BOOST_RES["fatigue"][2]]:30*10,[BOOST_RES["heal"][2]]:30*12}},
    raBody2:ManagerCreeps.calcBodyPart([[TOUGH,4],[RANGED_ATTACK,28],[MOVE,10],[HEAL,8]]),
    // raBody2:ManagerCreeps.calcBodyPart({ [TOUGH]: 7, [RANGED_ATTACK]: 19, [MOVE]: 10 , [HEAL]: 14 }),
    raBoost2:()=>{return {[BOOST_RES["damage"][2]]:30*4,[BOOST_RES["fatigue"][2]]:30*10,[BOOST_RES["rangedAttack"][2]]:30*28,[BOOST_RES["heal"][2]]:30*8}},
    raBody4:ManagerCreeps.calcBodyPart([[ATTACK,10],[MOVE,11],[HEAL,1]]),
    raBody3:ManagerCreeps.calcBodyPart([[RANGED_ATTACK,20],[MOVE,25],[HEAL,5]]),
    raBoost3:()=>{return {[BOOST_RES["rangedAttack"][0]]:30*5}},
    raBody5:ManagerCreeps.calcBodyPart([[RANGED_ATTACK,7],[MOVE,7]]),

    // raBody3:ManagerCreeps.calcBodyPart({ [TOUGH]: 1, [RANGED_ATTACK]: 1, [MOVE]: 1 , [HEAL]: 1 , [CARRY]: 1 , [ATTACK]: 1, [WORK]: 1 }),
    // raBoost3:{[BOOST_RES["damage"][0]]:30*1,[BOOST_RES["fatigue"][0]]:30*1,[BOOST_RES["rangedAttack"][0]]:30*1,[BOOST_RES["heal"][0]]:30*1,[BOOST_RES["capacity"][0]]:30*1,[BOOST_RES["attack"][0]]:30*1,[BOOST_RES["build"][0]]:30*1},
    execSpawnCrossShard (flag,raBody,raBoost,slot=0) {
        if (!global.ManagerCrossShard) {
            if (Game.time % 100 == 0) Logger.log("TeamRaL1", flag.name + ": cross-shard manager is disabled");
            return;
        }
        // One-shot flags (currently the two W30N52 raL1s): never enqueue a
        // replacement. The watcher cleanup removes the flag after the creep
        // dies; a later hydralisk sighting creates a fresh keeper flag.
        if (flag.memory && flag.memory.noRespawn) return;
        // The primary flag always runs. The second flag owns its own
        // relief timer and only orders new bodies above the strict threshold.
        const watch=nodeWatch(flag);
        if (watch?.alert && !slot && watch.primary===flag) {
            // Two permanent flags normally exist; a lone primary needs three extras.
            const count=watch.flags.length;
            for(let n=1;n<=4-count;n++)pro.execSpawnCrossShard(flag,raBody,raBoost,n);
        }
        const state=nodeSlot(flag,slot);
        if (flag.memory.nodeReserve && !watch?.alert) {
            const room=Game.rooms[flag.pos.roomName];
            if (!room || room.controller?.owner) return;
            if (room._terminalNode == null)
                room._terminalNode=room.find(FIND_STRUCTURES,{filter:s=>s.structureType==="terminalNode"})[0] || false;
            if (!(room._terminalNode?.hits>1300000)) return;
        }
        if(flag.name.indexOf("_keeper")>=0){
            const lead = flag.memory.travelLead || 750;
            const live = state.creepName && Game.creeps && Game.creeps[state.creepName];
            const elapsed = Game.time - (state.spawnTime || 0);
            const needEarlyReplace = live && live.ticksToLive <= lead
                && state.replacedFor !== live.name && elapsed >= 300;
            const lost=state.creepName && state.landedAt>=state.spawnTime && state.replacedFor!==state.creepName;
            const needDeadReplace = !live && state.creepName && (elapsed >= 800 || watch?.alert && lost && Game.time-state.landedAt>=5);
            const needTimeoutReplace = !live && elapsed > (watch?.alert ? 850 : 1400);
            const needFallbackReplace = live && live.ticksToLive <= 200 && elapsed >= 700;
            if(state.taskId && (needEarlyReplace || needDeadReplace || needTimeoutReplace || needFallbackReplace)){
                if (live && needEarlyReplace) state.replacedFor = live.name;
                else if (live && needFallbackReplace) delete state.creepName;
                delete state.taskId;
                log(flag.name,"spawn")
            }
            else if(!state.taskId){
                state.spawnTime = Game.time
            }
        }
        if(!state.taskId){
            let crossData = flag.getCrossShardParams()[0]
            let pathData = global.pathData[crossData]
            let originShard = pathData && pathData.path && pathData.path[0]
                && pathData.path[0].shard
            if(!originShard || !/^shard\d+$/.test(originShard))
                return Logger.log("TeamRaL1", " path error: "+crossData)
            // The flag must live on the route's final destination shard: after
            // the last crossing the creep looks up Game.flags[task.id] there.
            let shardTokens = String(crossData).match(/s\d+/g) || []
            let destShard = shardTokens.length > 1
                ? "shard" + shardTokens[shardTokens.length - 1].slice(1) : undefined
            if(destShard && destShard !== Game.shard.name)
                return Logger.log("TeamRaL1", flag.name + " is on " + Game.shard.name
                    + ", destination is " + destShard)
            let mission = {
                func:"spawnCreepCressShard",
                // callBack:"setFlagMemory",
                data: {
                    flagName:flag.name,
                    // flagMemory:{
                    //     spawnTime:Game.time+150
                    // },
                    spawnRoom:flag.getRoomName(),
                    // Target is wherever the user placed the flag, not a fixed room.
                    targetRoomName:flag.pos.roomName,
                    body:raBody,
                    role:"raL1",
                    tasks:[
                        UtilsTask.taskFlag(flag,"raL1","registerRaL1"),
                        UtilsTask.taskData("moveCrossShardByPath",undefined,pathData)
                    ],
                }
            }
            if (flag.name.includes("_keeper") && Array.isArray(flag.memory.spawnRooms) && flag.memory.spawnRooms.length) {
                mission.data.keeperRooms = flag.memory.spawnRooms.slice(0,8);
                mission.data.keeperBoosts = raBoost;
                if (watch) {
                    mission.data.keeperPriority=flag.memory.nodePriority || 1;
                    mission.data.tasks[0].nodeSlot=slot;
                    if (slot) mission.data.nodeSlot=slot;
                }
            }
            if(raBoost)mission.data.tasks.push(StationLab.generatorBoostResTask({...raBoost},undefined,{requireFullT3:!!watch}).head())
            state.spawnTime = Game.time
            state.taskId = ManagerCrossShard.addCrossShardRequest(originShard,mission)
        }
    },
    /**
     * 死队的旗该不该清掉（用户 2026-10-13 选 (a)：队伍死了任务即结束，**不重生**）。
     *
     * 这段逻辑本来就有，被注释在 `execSpawn` 下面（352-364 行）：
     *   `if(!Game.creeps[flag.memory.creepName]) { ... else { flag.remove(); } }`
     * 注释掉之后，`flag.memory.creepName` 永远不会被清空，于是
     * `execSpawn` 第一行的重建条件 `!flag.memory.creepName` 恒假 ——
     * **队伍死了既不重生、旗也永远不被清**，变成僵尸旗
     * （实测 `raL1_E59S38_1` 里记的爬 34 万 tick 前就死了，旗一直挂着）。
     *
     * 返回 true 表示这面旗已经处理完（删了），调用方直接 return。
     *
     * 几个保守条件，避免误杀：
     *  · `_keeper` 型是常驻队，走「清名重生」那条路，不清旗；
     *  · 带 `taskId` 的队由跨片流程管（`execSpawnCrossShard`），不清旗；
     *  · **防抖**：刚 `trySpawn` 出来的那一两 tick 里 `Game.creeps` 可能还没有这只爬，
     *    直接删会误杀正在出生的队伍 —— 要连续 3 次查不到（exec 每 3 tick 一次，
     *    即约 9 tick）才算，且距 spawnTime 至少 10 tick。
     */
    expireDeadTeamFlag (flag) {
        let name = flag.memory.creepName;
        if (!name) return false;
        if (flag.name.indexOf("_keeper") >= 0) return false;
        if (flag.memory.taskId) return false;
        // 孵化中（Game.spawns 的 spawning 队列能查到占位名）按存活算：
        // 否则 150 tick 孵化期一过 10 tick 宽限就 3 连 miss 误删旗。
        // 原生 JS 遍历 Game.spawns（测试 VM 没有 lodash 的 _）。
        let spawningSomewhere = false;
        for (let sn in Game.spawns) {
            if (Game.spawns[sn].spawning && Game.spawns[sn].spawning.name == name) {
                spawningSomewhere = true;
                break;
            }
        }
        if (Game.creeps[name] || spawningSomewhere
            || !flag.memory.spawnTime || Game.time - flag.memory.spawnTime < 10) {
            flag.memory.missingCnt = 0;
            return false;
        }
        flag.memory.missingCnt = (flag.memory.missingCnt || 0) + 1;
        if (flag.memory.missingCnt < 3) return false;
        flag.remove();
        return true;
    },
    execSpawn (flag,raBody,raBoost) {
        if (pro.expireDeadTeamFlag(flag)) return;
        if (!flag.memory.concatTime) flag.memory.concatTime = Game.map.getRoomLinearDistance(flag.pos.roomName, flag.getRoomName()) * 50;
        if(!flag.memory.creepName || (flag.name.indexOf("_keeper")>=0 && flag.memory.spawnTime+1450-flag.memory.concatTime<Game.time)){
            let room = Game.rooms[flag.getRoomName()]
            if(!room||!room.my||room.level<8){
                flag.remove();Logger.log("TeamRaL1", flag.getRoomName()+" 不是你的房间或没8级");
                return;
            }
            // log(pro.raBoost)
            if(!StationLab.boostAble(room,raBoost)){
                Logger.log("TeamRaL1", room.name+" 资源不足");
                return;
            }

            let task =  [
                UtilsTask.taskFlag(flag,"raL1","registerRaL1")
            ]
            if(raBoost)task.push(StationLab.generatorBoostResTask(raBoost).head())
            // 占位：trySpawn 返回爬名后立即写入 creepName——孵化约 150 tick，
            // 期间 Game.creeps 还没有这只爬，没有占位会每 3 tick 重复排队
            // （多 spawn 房能把 3 个 spawn 全排满）。registerRaL1 写同名。
            let name = StationHive.trySpawn(room,"global",raBody,"raL1",task)
            if(name) flag.memory.creepName = name
        }
        // if(!Game.creeps[flag.memory.creepName]){
            // if(flag.name.indexOf("_keeper")>=0){
            //     if(flag.memory.spawnTime+1300<Game.time || !flag.memory.spawnTime){
            //         delete flag.memory.creepName;
            //         // if(flag.name.indexOf("_skip")>=0){
            //         //     flag.setPositionNextTick(new RoomPosition( 25, 2,"E24N3"))
            //         // }
            //     }
            // }
            // else{
            //     flag.remove();
            // }
        // }
    },
    exec () {
        if(global.taskDispatchThrottle !== false && Game.time%3!=0)return;
        ManagerFlags.getFlagsByPrefix("raL1").forEach(flag=>{
            if(flag.name.indexOf("crossShard")>0)
                pro.execSpawnCrossShard(flag,pro.raBody1,pro.raBoost1())
            else
                pro.execSpawn(flag,pro.raBody1,pro.raBoost1())
        });
        ManagerFlags.getFlagsByPrefix("raL2").forEach(flag=>{
            if(flag.name.indexOf("crossShard")>0)
                pro.execSpawnCrossShard(flag,pro.raBody2,pro.raBoost2())
            else
                pro.execSpawn(flag,pro.raBody2,pro.raBoost2())
        });
        ManagerFlags.getFlagsByPrefix("raL3").forEach(flag=>{
            if(flag.name.indexOf("crossShard")>0)
                pro.execSpawnCrossShard(flag,pro.raBody3, pro.raBoost3())
            else
                pro.execSpawn(flag,pro.raBody3, pro.raBoost3())
        });
        ManagerFlags.getFlagsByPrefix("raL4").forEach(flag=>{
            if(flag.name.indexOf("crossShard")>0)
                pro.execSpawnCrossShard(flag,pro.raBody4)
            else
                pro.execSpawn(flag,pro.raBody4)
        });
        ManagerFlags.getFlagsByPrefix("raL5").forEach(flag=>{
            if(flag.name.indexOf("crossShard")>0)
                pro.execSpawnCrossShard(flag,pro.raBody5)
            else
                pro.execSpawn(flag,pro.raBody5)
        });
        ManagerFlags.getFlagsByPrefix("raL7").forEach(flag=>{
            if(flag.name.indexOf("crossShard")>0)
                pro.execSpawnCrossShard(flag,pro.raBody3)
            else
                pro.execSpawn(flag,pro.raBody3)
        });
    },
    // Cross-shard RaL flags live on the target shard. Dispatching one only
    // writes a spawn request to the origin shard, so it must keep working on a
    // target shard that has combat paused but crossShard enabled. Local RaL
    // spawns stay behind the combat switch in exec().
    execCrossShard () {
        if(global.taskDispatchThrottle !== false && Game.time%3!=0)return;
        const teams = [
            ["raL1", pro.raBody1, pro.raBoost1()],
            ["raL2", pro.raBody2, pro.raBoost2()],
            ["raL3", pro.raBody3, pro.raBoost3()],
            ["raL4", pro.raBody4, undefined],
            ["raL5", pro.raBody5, undefined],
            ["raL7", pro.raBody3, undefined],
        ];
        for (const [prefix, body, boost] of teams)
            ManagerFlags.getFlagsByPrefix(prefix).forEach(flag=>{
                if(flag.name.indexOf("crossShard")>0)
                    pro.execSpawnCrossShard(flag,body,boost)
            });
    }
}

global.TeamRaL1=pro;

// Opt-in defense on the two shards that own the source and target configs.
// Target W31N51 owns the Safe Mode dispatch decision; W31N55 owns spawning.
// A disposable scout reports the entire landing room, because the exact
// landing square is not guaranteed. Fighters travel single-file, then rally
// as a four-member 2x2 in their tower zone. Do not chase outside that zone.
const GARRISON_MEMORY_KEY = "crossShardGarrisons";
const GARRISON_REPLACE_TTL = 750;
const GARRISON_PLAN_MAX_AGE = 150000;
const GARRISON_LANDING_MAX_AGE = 90000;
const GARRISON_MAX_LEAD = 1000;
const GARRISON_EXEC_INTERVAL = 10;
const GARRISON_W31_WATCH = ["W30N51"];
const GARRISON_W31_ZONE = {minX:31, maxX:45, minY:28, maxY:39};
// Ranged slots 0/2 face the historically observed northern approach.
const GARRISON_OFFSETS = [[0,0],[0,1],[1,0],[1,1]];
// W31N55 has no east exit into W30N55. The verified northern route
// bypasses both that dead edge and the foreign W31N51/52/53 rooms.
const GARRISON_W31_ORIGIN_ROUTE = ["W31N55","W31N56","W30N56","W30N55","W30N54","W30N53","W30N52","W30N51","W30N50"];
const GARRISON_W31_MUSTER = {W31N55:{x:2,y:14},W31N56:{x:41,y:47},W30N56:{x:1,y:45},W30N55:{x:5,y:1}};
// W31N55's north border has open 2x2 tiles behind a one-tile gap in the
// wall line at y=3. Hold the square on the reachable side of that gap.
const GARRISON_W31_GATES = {
    W31N55:{x:38,y:0,staging:{x:37,y:4}},W31N56:{x:49,y:46},W30N56:{x:6,y:49},
};
// Lowest-cost plain path found on the two shard terrain snapshots (311
// steps to the portal plus 54–56 from observed landings). Only the single
// file uses these one-tile exits. The square still needs its wider gates.
const GARRISON_PAIR_EXITS = {
    ...GARRISON_W31_GATES, W30N55:{x:12,y:49}, W30N54:{x:18,y:49},
    W30N53:{x:8,y:49}, W30N52:{x:3,y:49}, W30N51:{x:22,y:49},
};
const garrisonTravelPaths = Object.create(null);
const garrisonMusterCache = Object.create(null);

// A1H1 uses a column through the verified gates. The old quartet keeps
// its original size through the portal, even across a code reload.
function gatePair(cfg) {
    return cfg?.singleSquad === true;
}

function garrisonClearRail(creep,partner) {
    // moveOuterBorder can choose another exit tile on a broad edge. The
    // first arrival must vacate the landing lane while the other is crossing.
    const inside = creep.pos.nearPos(1).find(p => !p.isBorder() && p.walkable(true));
    if (inside) return creep.move(creep.pos.getDirectionTo(inside));
    // A scout or wall can leave just one lane, occupied by our lead.
    // Move both together so the healer does not bounce back across.
    if (!partner || partner.fatigue || creep.fatigue || !creep.pos.isNearTo(partner)
        || partner.pos.isBorder()) return;
    const step=partner.pos.nearPos(1).find(p=>!p.isBorder() && p.walkable(true)
        && garrisonRange(p,creep)>1);
    if (!step) return;
    partner.move(partner.pos.getDirectionTo(step));
    creep.move(creep.pos.getDirectionTo(partner));
}

// Keep the pair adjacent. When two melee units can close, prefer stepping
// back in file rather than giving both another attack next tick.
function retreatGatePair(front, medic, attackers) {
    if (front.fatigue || medic.fatigue) return;
    const safety = pos => Math.min(...attackers.map(c => garrisonRange(pos,c)));
    const choices = (medic.pos.nearPos?.(1)||[]).filter(p => !p.isBorder() && p.walkable(true));
    choices.sort((a,b)=>safety(b)-safety(a));
    const next=choices[0];
    if (!next || safety(next) < safety(medic) || safety(medic) < safety(front)) return;
    front.move(front.pos.getDirectionTo(medic));
    medic.move(medic.pos.getDirectionTo(next));
}

// A portal post is an explicit mission for the landing highway, never
// implicit permission to send combat units into unowned rooms.
function portalPost(cfg) {
    const p=cfg?.portalPost;
    return gatePair(cfg) && !!garrisonKeeperConfig(cfg) && !!p
        && Number.isInteger(p.x) && Number.isInteger(p.y) && p.x>0 && p.x<49 && p.y>0 && p.y<49
        && cfg.landingRoom===cfg.roomName && cfg.landingRoute?.length===1
        && cfg.landingRoute[0]===cfg.roomName && cfg.originShard!==cfg.targetShard;
}

function guardRoom(room,cfg) {
    if (!room) return false;
    if (!portalPost(cfg)) return !!room.controller?.my;
    if (room.controller || room.name!==cfg.roomName || Game.shard.name!==cfg.targetShard) return false;
    return room._guardPortalValid ??= room.getStructures().some(s=>s.structureType==="portal"
        && s.pos.x===cfg.portalPost.x && s.pos.y===cfg.portalPost.y
        && s.destination?.shard===cfg.originShard && s.destination?.room===cfg.path?.path?.[0]?.roomName);
}

function avoidPortalTiles(room,name,matrix) {
    if (name!==room.name) return false;
    for (const o of room.getStructures()) if (o.structureType==="portal") matrix.set(o.pos.x,o.pos.y,255);
    return matrix;
}

// The room flag carries the desired size. Never rewrite the formation of
// an existing wave, including creeps in labs or between shards.
// An owned room can cover its last neutral approach from the same
// mission. The protected room remains the key for spawning and relief.
function guardApproach(cfg,name) {
    return !!name && gatePair(cfg) && !portalPost(cfg) && cfg.landingRoute?.at(-2)===name
        && cfg.landingRoute.at(-1)===cfg.roomName && name!==cfg.roomName
        && !Game.rooms[name]?.controller;
}
function guardPostRoom(cfg) {
    const p=Game.flags?.[guardFlagName(cfg)]?.pos;
    return p && p.x>0 && p.x<49 && p.y>0 && p.y<49 && guardApproach(cfg,p.roomName)
        ? p.roomName : cfg.roomName;
}
function validGuardPost(room,cfg) {
    return room && room.name===guardPostRoom(cfg) && (room.name===cfg.roomName
        ? guardRoom(room,cfg) : Game.rooms[cfg.roomName]?.controller?.my);
}

function guardOrder(cfg) {
    const base=cfg.guardFlag || "crossShardGuard_"+cfg.roomName;
    const valid=name=>{
        const p=Game.flags?.[name]?.pos;
        return (p?.roomName===cfg.roomName || guardApproach(cfg,p?.roomName)) && p.x>0 && p.x<49 && p.y>0 && p.y<49;
    };
    const orders=portalPost(cfg)||!gatePair(cfg)?[]:[
        ["1A1H","A1H1"],["2A2H","A2H2"],["InRoomA1H1Team","A1H1"],["A1H1Team","A1H1"],["A2H2Team","A2H2"]
    ].filter(([suffix])=>valid(base+"_"+suffix));
    const conflict=new Set(orders.map(o=>o[1])).size>1;
    if (orders.length && !conflict) return {name:base+"_"+orders[0][0],formation:orders[0][1]};
    const recovery=cfg.recoveryImpact;
    const after=Number.isInteger(recovery) && Game.shard.name===cfg.targetShard && Game.time>recovery;
    // A vanished size flag must not reactivate a historical post-impact
    // quartet once the colony has its own core and no relief operation.
    // Keep explicit orders, including a plain recovery flag, authoritative.
    const home=after && Game.rooms[cfg.roomName];
    const recovered=home?.controller?.my && home.storage?.my && home.terminal?.my
        && home.spawn?.length && home.tower?.length && !Memory.crossShardBuilds?.[cfg.roomName];
    const quartet=after && (!recovered || valid(base) || conflict || !gatePair(cfg));
    return {name:base,formation:quartet?"A2H2":"A1H1",conflict};
}

// Two melee pairs share one four-slot wave, but move through one-wide
// passages as columns. Legacy 2x2 ranged squads keep their original logic.
function gateColumn(t) {
    return t?.formation==="A1H1" || t?.formation==="A2H2" && t.gateColumn===true;
}
function columnKey(t) { return t.slot>=2 ? t.wave+":rear" : t.wave; }
function hasGuardFlag(cfg) {
    if (!cfg || !Game.flags) return false;
    const base = cfg.guardFlag || "crossShardGuard_" + cfg.roomName;
    const selected=Game.flags[guardFlagName(cfg)];
    if (selected?.memory?.noRespawn) return false;
    if (Game.flags[base]) return true;
    return ["1A1H", "2A2H", "InRoomA1H1Team", "A1H1Team", "A2H2Team"]
        .some(s => !!Game.flags[base + "_" + s]);
}
function guardFlagName(cfg) { return guardOrder(cfg).name; }
function guardFlag(room,cfg) {
    if (!cfg || !Game.shard || cfg.targetShard!==Game.shard.name || !validGuardPost(room,cfg) || cfg.active===false) return;
    const name=guardFlagName(cfg);
    const flag=Game.flags?.[name];
    const p=flag?.pos;
    if (p?.roomName===room.name && p.x>=1 && p.x<=48 && p.y>=1 && p.y<=48) return p;
}

function defaultGuardPost(room,cfg) {
    const entry=garrisonEntryTile(cfg.entryGate);
    const anchor=entry || cfg.keeper || cfg.entryAnchor || cfg.anchor;
    if(!anchor)return;
    const clamp=n=>Math.min(48,Math.max(1,n));
    return new RoomPosition(clamp(anchor.x),clamp(anchor.y),room.name);
}

// Reserve distinct seats for simultaneous waves. Avoid paths through
// workers, sentries, work sites, occupied tiles and other waves.
function pairPosts(room,cfg,groups) {
    const external=room.name!==cfg.roomName;
    const cache=external && (room._approachSeats ||= new Map());
    const prev=external ? cache.get(cfg.roomName) : room._pairPosts;
    if (prev) return prev;
    const seats=new Map();
    if (external) cache.set(cfg.roomName,seats);
    else room._pairPosts=seats;
    const flag=guardFlag(room,cfg);
    const point=flag || defaultGuardPost(room,cfg);
    if (!point || !groups.size || !room.getTerrain) return seats;
    const terrain=room.getTerrain(), occupied=new Map(), obstacles=new Set(), roads=new Set();
    const key=p=>50*p.y+p.x;
    for (const o of room.find(FIND_CREEPS)) occupied.set(key(o.pos),o.name);
    for (const o of room.find(FIND_POWER_CREEPS)) occupied.set(key(o.pos),o.name);
    for (const o of room.getStructures()) {
        if (o.structureType==="road") roads.add(key(o.pos));
        else if (o.structureType==="portal" || o.structureType==="container" ||
            OBSTACLE_OBJECT_TYPES.includes(o.structureType) ||
            (o.structureType==="rampart" && !o.my && !o.isPublic)) obstacles.add(key(o.pos));
    }
    for(const o of room.find(FIND_MY_CONSTRUCTION_SITES)) obstacles.add(key(o.pos));
    for(const o of room.find(FIND_SOURCES)) obstacles.add(key(o.pos));
    if (room.controller?.pos) obstacles.add(key(room.controller.pos));
    const inside=external ? {x:25,y:25} : cfg.anchor || room.storage?.pos || {x:25,y:25};
    // Rank whole waves. A second column arriving first waits off the
    // flag, leaving the point and its immediate neighbours for the lead.
    const ready=crew=>crew?.every((c,i)=>c && garrisonBodyReady(c,i)) && crew[0].pos.isNearTo(crew[1]);
    const waves=new Set([...groups.keys()].map(k=>Number(String(k).split(":")[0])));
    const byAge=[...waves].map(wave=>{
        const lead=groups.get(wave), rear=groups.get(wave+":rear");
        const full=ready(lead) && (!lead[0].memory?.tasks?.some(t=>t.gateColumn) || ready(rear));
        const near=full && lead.every(c=>garrisonRange(c,point)<=4)
            && (!lead[0].memory?.tasks?.some(t=>t.gateColumn) || rear.every(c=>garrisonRange(c,point)<=4));
        const superseded=Number.isInteger(cfg.recoveryImpact) && Game.time>cfg.recoveryImpact
            && guardOrder(cfg).formation==="A2H2" && !lead?.[0]?.memory?.tasks?.some(t=>t.gateColumn);
        const retiring=near && (superseded || [...lead,...(rear||[])].some(c=>c?.ticksToLive<=65));
        return {wave,full:!!full,priority:near && !retiring};
    }).sort((a,b)=>Number(b.full)-Number(a.full)||Number(!!b.priority)-Number(!!a.priority)||a.wave-b.wave);
    let assigned=false;
    for (const {wave:id} of byAge) for (const wave of [id,id+":rear"]) {
        const crew=groups.get(wave);
        if (!crew?.[0] || !crew[1]) continue;
        const rear=wave!==id && seats.get(id)?.primary;
        const primary=wave===id && !assigned;
        const legal=p=>p.x>0 && p.x<49 && p.y>0 && p.y<49
            && !(terrain.get(p.x,p.y)&TERRAIN_MASK_WALL) && !obstacles.has(key(p))
            && (!occupied.has(key(p)) || crew.some(c=>c.name===occupied.get(key(p))));
        const rank=(p,center)=>garrisonRange(p,center)*100+Number(roads.has(key(p)))*12
            +garrisonRange(p,inside)*2+Math.abs(p.x-inside.x)+Math.abs(p.y-inside.y)
            +Math.abs(p.x-center.x)+Math.abs(p.y-center.y);
        const around=(center,radius)=>{
            const positions=[];
            for(let dx=-radius;dx<=radius;dx++)for(let dy=-radius;dy<=radius;dy++) {
                const p={x:center.x+dx,y:center.y+dy};
                if (legal(p)) positions.push(p);
            }
            return positions.sort((a,b)=>rank(a,center)-rank(b,center));
        };
        const fronts=around(point,3);
        if (rear) {
            // Put both attackers along the same edge. Prefer the tile
            // covering the actual entrance when the flag is near a gate.
            const gate=garrisonEntryTile(cfg.entryGate);
            const side=p=>Math.min(p.x,49-p.x,p.y,49-p.y);
            const score=p=>Number(side(point)===1 && side(p)!==1)*10
                + (gate && garrisonRange(point,gate)<=2 ? garrisonRange(p,gate) : 0);
            // Prefer the occupied front on ties to avoid swapping a
            // settled pair. An entrance-facing tile still wins.
            fronts.sort((a,b)=>score(a)-score(b)
                || Number(garrisonRange(b,crew[0])===0)-Number(garrisonRange(a,crew[0])===0));
        }
        for(const front of fronts) {
            if (rear && garrisonRange(front,point)!==1) continue;
            if (!primary && !rear && garrisonRange(front,point)<2) continue;
            const options=around(front,1).filter(p=>key(p)!==key(front)
                && (primary || garrisonRange(p,point)>0)
                && (!rear || garrisonRange(p,point)<=1));
            // Keep an existing legal rear seat within direct healing range
            // of both fronts. Repathing around the occupied flag otherwise
            // competes with the pair's mandatory adjacency every other tick.
            const medic=(rear && garrisonRange(crew[0],front)===0
                && options.find(p=>garrisonRange(p,crew[1])===0)) || options[0];
            if (!medic) continue;
            if (primary) assigned=true;
            obstacles.add(key(front));obstacles.add(key(medic));
            seats.set(wave,{front:new RoomPosition(front.x,front.y,room.name),
                medic:new RoomPosition(medic.x,medic.y,room.name),primary});
            break;
        }
    }
    return seats;
}

// Inter-shard portals scatter arrivals. While the pair is separated,
// avoid melee contact, preheal the medic and close from both ends.
function regroupLanding(creep,partner,room) {
    const healer=creep.getActiveBodyparts(HEAL)>0;
    const threats=garrisonHostiles(room).filter(c=>garrisonArmed(c) && garrisonRange(creep,c)<=5);
    if (healer) {
        if (partner && partner.hits<creep.hits && garrisonRange(creep,partner)<=3
            && !threats.some(c=>garrisonRange(c,creep)<=1)) creep.rangedHeal(partner);
        else creep.heal(creep);
    }
    if (!healer && creep.getActiveBodyparts(ATTACK)>0) {
        const exposed=threats.find(e=>garrisonRange(creep,e)<=1 && !e.getActiveBodyparts(ATTACK));
        if(exposed)creep.attack(exposed);
    }
    if (creep.fatigue) return;
    if (threats.length) {
        const portals=room.getStructures().filter(o=>o.structureType==="portal");
        const score=p=>{
            const safety=Math.min(...threats.map(c=>garrisonRange(p,c)-(c.getActiveBodyparts(RANGED_ATTACK)?3:1)));
            return Math.min(2,safety)*100-(partner?garrisonRange(p,partner):0);
        };
        const choices=creep.pos.nearPos(1).filter(p=>!p.isBorder() && p.walkable(true)
            && !portals.some(o=>garrisonRange(p,o)===0));
        choices.sort((a,b)=>score(b)-score(a));
        if (choices.length && score(choices[0])>score(creep)) creep.move(creep.pos.getDirectionTo(choices[0]));
        return;
    }
    if (partner && (healer || garrisonRange(creep,partner)>2)) {
        const move=creep.originMoveTo || creep.moveTo;
        move.call(creep,partner,{range:1,maxRooms:1,ignoreCreeps:false,reusePath:0,
            costCallback:(name,matrix)=>avoidPortalTiles(room,name,matrix)});
    } else if (creep.pos.isBorder()) garrisonClearRail(creep);
}

// Count only consecutive, successful melee intents against the same
// healer. Even one point of net damage means the exchange is progressing.
function stalledHealer(front,medic,enemies) {
    const m=front.memory, last=m?.guardStrike;
    if (!last) return;
    const target=enemies.find(c=>c.id===last.id);
    if (!target || target.getActiveBodyparts(ATTACK) || target.hits<last.hits
        || last.attack!==front.getActiveBodyparts(ATTACK)
        || last.ranged!==medic.getActiveBodyparts(RANGED_ATTACK)
        || last.heal!==target.getActiveBodyparts(HEAL)
        || last.support!==enemies.filter(c=>c!==target && garrisonRange(c,target)<=3 && c.getActiveBodyparts(HEAL)).length) {
        delete m.guardStrike;
        return;
    }
    if (last.until>Game.time) return target;
    if (last.tick!==Game.time-1) { delete m.guardStrike; return; }
    if (++last.flat>=5) {
        last.until=Game.time+30;
        return target;
    }
}

// Compare the worst simultaneous melee exchange, including both hit-backs.
// A losing front can still retaliate passively without initiating a second hit.
function gateTradeSafe(front,medic,target,enemies) {
    if (!target.body?.length || !front.body?.length) return false;
    const own=garrisonPower(front,ATTACK,"attack",30);
    const counter=garrisonPower(target,ATTACK,"attack",30);
    // Evaluate a retreating target as if it turns and attacks on contact.
    const incoming=garrisonIncoming(front,enemies)+counter*(garrisonRange(front,target)<=1?1:2);
    const heal=garrisonPower(medic,HEAL,"heal",12);
    const loss=Math.max(0,Math.ceil(garrisonDamageAfterTough(front,incoming))-heal);
    if (loss>=front.hits) return false;
    if (!loss) return true;
    const support=enemies.reduce((n,c)=>{
        const d=garrisonRange(target,c);
        return n+(d<=3?garrisonPower(c,HEAL,d<=1?"heal":"rangedHeal",d<=1?12:4):0);
    },0);
    const shot=garrisonPower(medic,RANGED_ATTACK,"rangedAttack",10);
    const dealt=Math.floor(garrisonDamageAfterTough(target,2*own+shot))-support;
    return dealt*front.hits>loss*target.hits;
}

// With no hostiles, let the medic lead so the point unit cannot block
// direct healing. Only the primary home pair may leave its post for aid.
function gateFieldAid(room,front,medic) {
    const patients=room.find(FIND_CREEPS).filter(c=>c!==front && c!==medic && !c.spawning
        && c.hits>0 && c.hits<c.hitsMax && !c.pos.isBorder?.());
    if (!patients.length || (typeof FIND_HOSTILE_POWER_CREEPS!=="undefined" && room.find(FIND_HOSTILE_POWER_CREEPS).length)) return false;
    // Room.getHostileCreeps has already excluded whitelisted allies.
    // The caller checks that list before entering this branch.
    patients.sort((a,b)=>a.hits/a.hitsMax-b.hits/b.hitsMax || garrisonRange(medic,a)-garrisonRange(medic,b));
    const patient=patients[0], range=garrisonRange(medic,patient);
    if (range<=1) medic.heal(patient);
    else if (range<=3) medic.rangedHeal(patient);
    if (range>1 && !front.fatigue && !medic.fatigue) {
        const move=medic.originMoveTo || medic.moveTo;
        const rc=move.call(medic,patient.pos,{range:1,maxRooms:1,reusePath:2,ignoreCreeps:false,
            costCallback:(name,matrix)=>avoidPortalTiles(room,name,matrix)});
        if (rc===OK) front.move(front.pos.getDirectionTo(medic.pos));
    }
    return true;
}

// During handover, both adjacent pairs can break a healer neither can
// dent alone. Restrict joint pursuit to the defended home, never a portal.
function jointGateTarget(room,cfg,visible) {
    if (!room.controller?.my || room.name!==cfg?.roomName || !gatePair(cfg) || portalPost(cfg)
        || !visible.length || !room._gatePairs || room._gatePairs.size<2) return;
    if (room._jointGateFocus!==undefined && room._jointGateFocus!==null) return room._jointGateFocus || undefined;
    const pairs=[...room._gatePairs.values()].filter(([a,h])=>a && h && a.pos.isNearTo(h)
        && a.getActiveBodyparts(ATTACK) && h.getActiveBodyparts(HEAL)
        && a.hits>=a.hitsMax*0.8 && h.hits>=h.hitsMax*0.8);
    if (pairs.length<2 || visible.some(c=>c.getActiveBodyparts(ATTACK))) return;
    let target, best=Infinity;
    for (const c of visible) {
        if (!c.getActiveBodyparts(HEAL) && !c.getActiveBodyparts(RANGED_ATTACK)) continue;
        const distances=pairs.map(([a])=>garrisonRange(a,c)).sort((a,b)=>a-b);
        const score=distances[1]*2+distances[0]+c.hits/c.hitsMax
            -(c.getActiveBodyparts(RANGED_ATTACK)?5:0)
            -(pairs.some(([a])=>a.memory?.guardFocus===c.id)?3:0);
        if (score<best) { target=c;best=score; }
    }
    room._jointGateFocus=target || false;
    return target;
}

function disabledFighter(c) {
    return c.hits<c.hitsMax && !garrisonArmed(c) && !c.getActiveBodyparts(HEAL)
        && c.body?.some(p=>p.type===ATTACK || p.type===RANGED_ATTACK || p.type===HEAL);
}

// Only a replacement wave may escort. The posted pair never goes out to fetch workers.
function escortBuilders(cfg,portal) {
    const cache=Game._escortBuilders ||= {};
    return cache[cfg.roomName] ||= Object.values(Game.creeps).filter(c=>{
        const m=c.memory;
        if (m?.role!=="crossShardBuilder") return false;
        const t=m.tasks?.at(-1), p=t?.path?.[0];
        return (m.crossShardBuildRoom||m.roomName)===cfg.roomName
            && !c.spawning && c.ticksToLive>180 && t?.taskName==="moveCrossShardByPath"
            && t.path?.length===1 && p?.shard===cfg.originShard && garrisonRange(p,portal)===0;
    });
}

// Only a complete, same-wave pair actually in the destination covers
// the handoff. TTL travels with a creep; shard clocks cannot be subtracted.
function postedPairLife(cfg) {
    const waves=new Map();
    for (const [slot,name,ttl,duty,wave,landed] of cfg.remote?.members||[]) {
        if (wave===cfg.wave || !(landed||duty) || ![0,1].includes(slot) || !(ttl>0)) continue;
        if (!waves.has(wave)) waves.set(wave,[]);
        waves.get(wave)[slot]={name,ttl};
    }
    let life=0;
    for (const [a,h] of waves.values()) if (a && h && a.name!==h.name)
        life=Math.max(life,Math.min(a.ttl,h.ttl));
    return life;
}

function escortManifest(api,cfg,pair,portal) {
    if (!cfg.remote?.escort || cfg.remote.flagConflict || cfg.formation!=="A1H1") return true;
    const reserve=150+50*Math.max(0,(cfg.landingRoute?.length||3)-3);
    // Allow for stale telemetry without comparing two shards' tick counters.
    const age=Math.max(0,Date.now()-(cfg.remote.observedAt||0));
    const slack=postedPairLife(cfg)-reserve-Math.ceil(age/3000);
    // Urgency limits waiting for stragglers, never drops ready workers.
    const candidates=escortBuilders(cfg,portal);
    if (!candidates.length) return true;
    const nearby=candidates.filter(c=>garrisonRange(c,portal)<=6)
        .sort((a,b)=>garrisonRange(a,portal)-garrisonRange(b,portal));
    const start=cfg.portalStage.escortWait ??= Game.time;
    if (nearby.length<2 && nearby.length<candidates.length &&
        Game.time-start<Math.min(100,Math.max(0,slack)) && pair.every(c=>c.ticksToLive>400)) return false;
    const names=nearby.slice(0,4).map(c=>c.name);
    if (names.length) {
        const manifest={wave:cfg.wave,guards:pair.map(c=>c.name),workers:names};
        for (const c of pair) api.spec(c).escort=manifest;
        cfg.portalStage.manifest=manifest;
    }
    return true;
}

// Keep every room transition on a single exit. Civilians aim for the exit,
// not the attacker: turning to screen a flank must not reverse the column.
function escortBounds(matrix,goal,range) {
    for(let i=0;i<50;i++) {
        if(range || goal.x!==i || goal.y!==0) matrix.set(i,0,255);
        if(range || goal.x!==i || goal.y!==49) matrix.set(i,49,255);
        if(range || goal.x!==0 || goal.y!==i) matrix.set(0,i,255);
        if(range || goal.x!==49 || goal.y!==i) matrix.set(49,i,255);
    }
}

function escortInward(c) {
    const {x,y,roomName}=c.pos;
    const clamp=n=>Math.max(4,Math.min(45,n));
    escortMove(c,new RoomPosition(clamp(x),clamp(y),roomName),1);
}

function escortMove(c,goal,range,foes=[]) {
    if (c.fatigue || garrisonRange(c,goal)<=range) return;
    const move=c.originMoveTo || c.moveTo;
    return move.call(c,goal,{range,maxRooms:1,reusePath:0,ignoreCreeps:false,
        costCallback:(name,matrix)=>{
            if (name!==c.room.name) return false;
            avoidPortalTiles(c.room,name,matrix);
            escortBounds(matrix,goal,range);
            for (const e of foes) {
                const radius=e.getActiveBodyparts(RANGED_ATTACK)?3:1;
                for(let x=Math.max(0,e.pos.x-radius-1);x<=Math.min(49,e.pos.x+radius+1);x++)
                    for(let y=Math.max(0,e.pos.y-radius-1);y<=Math.min(49,e.pos.y+radius+1);y++){
                        const cost=garrisonRange(e,{x,y})<=radius?255:35;
                        matrix.set(x,y,Math.max(matrix.get(x,y),cost));
                    }
            }
            return matrix;
        }});
}

function escortCover(pair,workers,foes,goal,hold) {
    const [a,h]=pair;
    const near=(x,y)=>garrisonRange(x,y);
    const hurt=[a,h,...workers].filter(c=>c.hits<c.hitsMax && near(h,c)<=3)
        .sort((x,y)=>x.hits/x.hitsMax-y.hits/y.hitsMax)[0];
    const inContact=foes.some(e=>near(a,e)<=1 && e.getActiveBodyparts(ATTACK));
    const patient=inContact && near(a,h)<=1?a:hurt || (near(a,h)<=1?a:h);
    if (near(h,patient)<=1) h.heal(patient);
    else h.rangedHeal(patient);
    const adjacent=foes.find(e=>near(a,e)<=1);
    const shot=foes.find(e=>near(h,e)<=3);
    if (shot) h.rangedAttack(shot);
    if (adjacent && (!adjacent.getActiveBodyparts(ATTACK) ||
        near(a,h)<=1 && gateTradeSafe(a,h,adjacent,foes))) a.attack(adjacent);
    if (near(a,h)>1) {
        escortMove(h,a.pos,1);
        if (a.pos.isBorder()) garrisonClearRail(a,h);
        return;
    }
    if (h.pos.isBorder()) garrisonClearRail(h,a);
    if (a.fatigue || h.fatigue) return;
    let screen,dist=8;
    for (const w of workers) for (const e of foes) {
        const d=near(w,e);
        if (d>=dist) continue;
        dist=d;
        // Interpose one tile toward the nearest threat, including behind the tail.
        screen=new RoomPosition(Math.max(1,Math.min(48,w.pos.x+Math.sign(e.pos.x-w.pos.x))),
            Math.max(1,Math.min(48,w.pos.y+Math.sign(e.pos.y-w.pos.y))),w.room.name);
    }
    if (a.pos.isBorder()) return garrisonClearRail(a,h);
    // When the entire column is at a gate, stop shadowing a distant
    // pursuer and open the crossing. Never walk into a wall to interpose.
    if (screen && (a.room.getTerrain().get(screen.x,screen.y)===TERRAIN_MASK_WALL ||
        goal && dist>3 && near(a,goal)<=2 && !hold && goal.isBorder?.())) screen=undefined;
    const target=screen || goal;
    if ((!screen && hold) || !target || near(a,target)===0) return;
    if (near(h,target)===0) a.move(a.pos.getDirectionTo(h));
    else escortMove(a,target,0);
    if (!h.pos.isBorder()) h.move(h.pos.getDirectionTo(a));
}

function escortStep(api,cfg,task) {
    const m=task.escort;
    if (!m || task.formation!=="A1H1" || m.wave!==task.wave || !gatePair(cfg)) return false;
    const route=task.landingRoute,home=Game.rooms[cfg.roomName];
    const pair=m.guards.map(n=>Game.creeps[n]);
    const report=ready=>ManagerCrossShard.addCrossShardRequest(cfg.originShard,{
        func:"crossShardEscortReady",data:{roomName:cfg.roomName,targetShard:cfg.targetShard,
            observedAt:Date.now(),wave:task.wave,ready,guards:m.guards}
    },"escort:"+cfg.roomName+":"+task.wave+":"+Game.time+":"+Number(ready));
    const finish=()=>{
        if (cfg.escort?.wave===m.wave && cfg.escort.ready && !cfg.escort.departed) report(false);
        for(const c of pair) if(c && api.spec(c)?.wave===m.wave) delete api.spec(c).escort;
        if (cfg.escort?.wave===m.wave) delete cfg.escort;
        return false;
    };
    if (!cfg.active || !home?.controller?.my || guardPostRoom(cfg)!==home.name ||
        guardOrder(cfg).conflict || guardOrder(cfg).formation!=="A1H1" ||
        !route?.length || route.join()!==cfg.landingRoute?.join()) return finish();
    let state=cfg.escort;
    if (state && state.wave!==m.wave && state.guards.some(n=>Game.creeps[n])) return finish();
    if (!state || state.wave!==m.wave) state=cfg.escort={...m,start:Game.time};
    if (state.acted===Game.time) return true;
    const [a,h]=pair;
    if (pair.some((c,i)=>!c || api.spec(c)?.wave!==task.wave || api.spec(c)?.slot!==i
        || c.lastTask()?.taskName!=="crossShardGarrison")) {
        if (Game.time-state.start>20 || state.ready) return finish();
        for(const c of pair) if(c) regroupLanding(c,undefined,c.room);
        return true;
    }
    if (pair.some(c=>c.ticksToLive<90) || Game.time-state.start>300) return finish();
    const builders=m.workers.map(n=>Game.creeps[n]).filter(c=>c?.memory.role==="crossShardBuilder"
        && (c.memory.crossShardBuildRoom||c.memory.roomName)===cfg.roomName);
    const waiting=builders.filter(c=>c.room!==home);
    const settling=builders.filter(c=>c.room===home && Math.min(c.pos.x,c.pos.y,49-c.pos.x,49-c.pos.y)<2);
    for (const c of settling) escortInward(c);
    const landing=Game.rooms[route[0]];
    if (!state.departed) {
        // A portal can deposit both guards against the same border. Move
        // inward first, and recover the exact adjacent room after a bounce.
        const misplaced=pair.filter(c=>c.room.name!==route[0]);
        if (misplaced.length && Game.time-state.start<45) {
            state.acted=Game.time;
            if (state.ready) {state.ready=false;report(false);}
            for (const c of misplaced) {
                const dir=Game.map.findExit(c.room.name,route[0]);
                if (dir>0 && !c.room.controller?.my) garrisonTravel(c,route[0]);
            }
            return true;
        }
        const edge=pair.filter(c=>Math.min(c.pos.x,c.pos.y,49-c.pos.x,49-c.pos.y)<2);
        if (edge.length && Game.time-state.start<45) {
            state.acted=Game.time;
            if (state.ready) {state.ready=false;report(false);}
            for(const c of edge) escortInward(c);
            return true;
        }
        const ready=!!landing && pair.every((c,i)=>c.room===landing && garrisonBodyReady(c,i))
            && garrisonRange(a,h)<=2 && garrisonLandingClear(landing);
        const onPost=api.units(cfg.roomName).filter(c=>c.room===home && !c.spawning && !c.pos.isBorder?.() && api.spec(c).wave!==m.wave
            && api.spec(c).taskName==="crossShardGarrison" && api.spec(c).formation==="A1H1");
        const life=postedPairLife({wave:m.wave,remote:{members:onPost.map(c=>{
            const t=api.spec(c);return [t.slot,c.name,c.ticksToLive,true,t.wave,true];
        })}});
        // Four workers cross one at a time. Start the transfer window
        // only once both guards are together and the landing is safe.
        if (ready && !state.ready) state.openedAt=Game.time;
        const elapsed=Game.time-(state.openedAt??state.start);
        const timeout=Math.min(55,Math.max(16+6*m.workers.length,life-110));
        if (elapsed>=timeout && !ready) return finish();
        if (elapsed<timeout && (ready!==state.ready || Game.time-state.sent>=5)) {
            state.sent=Game.time;state.ready=ready;
            report(ready);
        }
        if (elapsed<timeout && (!ready || builders.length<m.workers.length)) {
            state.acted=Game.time;
            if (!ready) {
                if (landing && pair.every(c=>c.room===landing) && !garrisonLandingClear(landing))
                    runGatePair(landing,pair,cfg);
                else for(const c of pair) regroupLanding(c,c===a?h:a,c.room);
            } else {
                h.heal(garrisonRange(a,h)<=1?a:h);
                if (garrisonRange(a,h)>1) escortMove(h,a.pos,1);
            }
            for(const c of waiting) if(c.room===a.room) escortMove(c,h.pos,2);
            return true;
        }
        state.departed=true;
        report(false);
    }
    if (!waiting.length) {
        if (!settling.length) return finish();
        state.acted=Game.time;
        if (a.room===home && h.room===home) escortCover(pair,settling,garrisonHostiles(home).filter(garrisonArmed),null,true);
        return true;
    }
    const index=Math.min(...waiting.map(w=>route.indexOf(w.room.name)));
    if (index<0 || pair.some(c=>![index,index+1].includes(route.indexOf(c.room.name)))) return finish();
    const room=Game.rooms[route[index]],next=route[index+1],dest=Game.rooms[next];
    const workers=waiting.filter(c=>c.room===room);
    const foes=garrisonHostiles(room).filter(garrisonArmed);
    const ahead=pair.filter(c=>c.room===dest);
    state.acted=Game.time;
    if (state.leg!==index) {state.leg=index;delete state.exit;}
    if (!state.exit) {
        const gate=next===home.name?cfg.entryGate:cfg.landingExits?.[room.name];
        const dir=Game.map.findExit(room.name,next);
        const bypass=dest && dest!==home && !garrisonLandingClear(dest) && guardBypass(room,next,task,a);
        const unsafe=p=>foes.some(e=>garrisonRange(e,p)<=(e.getActiveBodyparts(RANGED_ATTACK)?5:3));
        const alternate=next===home.name && gate && unsafe(gate) && dir>0 && room.find(dir).filter(p=>{
            const entry=garrisonEntryTile(p);
            return entry && !unsafe(p) && !garrisonHostiles(home).some(e=>garrisonArmed(e)&&garrisonRange(e,entry)<=4)
                && !(home.getTerrain().get(Math.max(1,Math.min(48,entry.x)),Math.max(1,Math.min(48,entry.y)))&TERRAIN_MASK_WALL);
        }).sort((x,y)=>garrisonRange(x,a)-garrisonRange(y,a))[0];
        const exit=bypass || alternate || gate || (dir>0 && a.pos.findClosestByPath(dir,{ignoreCreeps:true}));
        if (!exit) return true;
        state.exit={x:exit.x,y:exit.y};
    }
    const exit=new RoomPosition(state.exit.x,state.exit.y,room.name);
    const entry=garrisonEntryTile(exit);
    if (!entry) return finish();
    const inside=new RoomPosition(Math.max(3,Math.min(46,entry.x)),Math.max(3,Math.min(46,entry.y)),next);
    const destFoes=dest?garrisonHostiles(dest).filter(garrisonArmed):[];
    const danger=dest && (dest.find(FIND_HOSTILE_POWER_CREEPS).length || dest!==home &&
        (dest.controller?.owner || dest.find(FIND_HOSTILE_STRUCTURES).some(s=>s.structureType===STRUCTURE_TOWER)));
    const nearExit=workers.every(w=>garrisonRange(w,exit)<=workers.length+3);
    if (!ahead.length) {
        const far=workers.some(c=>garrisonRange(c,exit)>garrisonRange(a,exit)
            && Math.min(garrisonRange(c,h),garrisonRange(c,a))>workers.length+2);
        const hold=far || garrisonRange(a,exit)<=1 && (!nearExit || danger || garrisonRange(a,h)>1);
        escortCover(pair,workers,foes,exit,hold);
    } else if (ahead.length===1) {
        const lead=ahead[0],tail=lead===a?h:a;
        const contact=destFoes.find(e=>garrisonRange(lead,e)<=1 && !e.getActiveBodyparts(ATTACK));
        if (contact && lead===a) a.attack(contact);
        if (lead.pos.isBorder()) garrisonClearRail(lead);
        else escortMove(lead,inside,1);
        if (tail===h) h.heal(h);
        garrisonTravel(tail,next,exit);
    } else {
        const entered=waiting.filter(c=>c.room===dest);
        escortCover(pair,[...entered,{pos:new RoomPosition(entry.x,entry.y,next),room:dest}],destFoes,inside,false);
    }
    const coveredHome=dest===home && !danger && !destFoes.length && !ahead.length && nearExit
        && pair.every(c=>garrisonRange(c,exit)<=6) && api.keeperStatus(home)?.ready;
    const cross=coveredHome || ahead.length===2 && !danger && pair.every(c=>garrisonRange(c,entry)<=6)
        && pair.every(c=>!c.pos.isBorder()) && !destFoes.some(e=>garrisonRange(e,entry)<=(e.getActiveBodyparts(RANGED_ATTACK)?4:2));
    for(const c of workers) {
        if (c.pos.isBorder()) {garrisonClearRail(c);continue;}
        const gap=Math.min(...pair.map(p=>garrisonRange(c,p)));
        if (!ahead.length && gap>4 && garrisonRange(c,exit)<garrisonRange(a,exit)
            && !foes.some(e=>garrisonRange(c,e)<=4)) continue;
        escortMove(c,exit,cross?0:1,foes);
    }
    for(const c of waiting) if(c.room===dest) escortMove(c,inside,1,destFoes);
    return true;
}

// Assign the 4 tiles of a 2x2 square using squared Euclidean distance so both
// attackers always take the two front tiles facing `target` and both medics
// take the two rear tiles directly behind them (no Chebyshev diagonal ties).
// Keep all four in mutual direct-heal range. In a choke the existing
// paired movement remains the fallback, then the square reforms.
function marchGuardSquare(room,attackers,medics,goal) {
    if(attackers.length!==2||medics.length!==2||!goal||!room.getTerrain||!room.find)return false;
    const crew=attackers.concat(medics);
    if(crew.some(c=>c.pos.isBorder?.()||c.hits<c.hitsMax*0.65))return false;
    if(crew.some(c=>c.fatigue))return true;
    const terrain=room.getTerrain(),closed=garrisonBlocks(room,crew),pivot=garrisonPivot(crew);
    const target=goal.pos||goal;
    if (pivot) {
        const goals=[];
        for(let x=target.x-2;x<=target.x+1;x++)for(let y=target.y-2;y<=target.y+1;y++)
            if(garrisonSquareLegal(room,x,y,closed,terrain))
                goals.push({pos:new RoomPosition(x,y,room.name),range:0});
        if(goals.some(g=>garrisonRange(g.pos,pivot)===0)){
            if(!goal.pos)return true;
            const seats=squareSlotsForTarget(pivot,target,attackers,medics,room.name);
            for(const [c,p] of seats)if(!c.pos.isEqualTo(p))c.move(c.pos.getDirectionTo(p));
            return true;
        }
        return !!garrisonNavigateSquare(crew,pivot,goals,"guard:"+room.name+":"+attackers[0].name,undefined,true);
    }
    const x0=Math.round(crew.reduce((n,c)=>n+c.pos.x,0)/4-0.5);
    const y0=Math.round(crew.reduce((n,c)=>n+c.pos.y,0)/4-0.5);
    let best,score=Infinity;
    for(let x=x0-3;x<=x0+3;x++)for(let y=y0-3;y<=y0+3;y++){
        if(!garrisonSquareLegal(room,x,y,closed,terrain))continue;
        const cost=(Math.abs(x-x0)+Math.abs(y-y0))*4+garrisonRange({x,y},target);
        if(cost<score){score=cost;best={x,y};}
    }
    if(!best)return false;
    const seats=squareSlotsForTarget(best,target,attackers,medics,room.name);
    for(const [u,p] of seats){
        if(u.pos.isEqualTo(p))continue;
        if(u.pos.isNearTo(p))u.move(u.pos.getDirectionTo(p));
        else escortMove(u,p,0);
    }
    return true;
}

// Patrol only the explicitly watched graph. The flag is the home post,
// independent of which leg is currently under attack.
function patrolRoute(from,to,rooms) {
    const queue=[[from]],seen=new Set([from]);
    for(const path of queue) {
        const name=path.at(-1);
        if(name===to)return path;
        for(const n of Object.values(Game.map.describeExits(name)||{}))
            if(rooms.includes(n)&&!seen.has(n)){seen.add(n);queue.push([...path,n]);}
    }
}

function patrolDestination(flag,intel,from,last) {
    const rooms=flag.memory.nodePatrol;
    let best,score=-Infinity;
    for(const n of rooms) {
        const s=intel[n];
        if(!s || s.owned || Game.time-s.tick>12)continue;
        const route=patrolRoute(from,n,rooms);
        if(!route || route.some(k=>intel[k]?.owned))continue;
        const threat=s.foes?.slice().sort((a,b)=>a.d-b.d)[0];
        // Actual loss, imminent contact, approaching fighters, then quiet
        // nodes. A stale ruin cannot pull the squad away from a live node.
        const danger=s.node && threat && threat.d<=3;
        // Across two exits the square can spend >90 ticks in transit.
        // Budget 75 per crossing plus assembly; keep the commitment as
        // the remaining distance shrinks, even on the ruin expiry tick.
        const lead=n===last ? 400 : Math.min(390,70+75*(route.length-1));
        const due=s.respawn-Game.time;
        const prepare=threat && due>=-10 && due<=lead;
        const points=(s.loss?1400:danger?1000:s.node&&threat?650:s.node?180:
            prepare?500-Math.max(0,due)*0.3:threat?100:0)
            +(s.priority||0)*35+(n===last?65:0)-35*(route.length-1)
            -(threat?Math.min(35,threat.d):0);
        if(points>score){best=n;score=points;}
    }
    return best;
}

function patrolCrossed(crew,cross) {
    return crew.every(c=>c.room.name===cross.to && !c.pos.isBorder());
}

function patrolStep(api,creep,t,cfg,flag) {
    const fm=flag.memory,rooms=fm.nodePatrol;
    if(!rooms.includes(creep.room.name))return false;
    const cache=Game._patrolWaves ||= new Set();
    if(cache.has(t.wave))return true;
    const crew=garrisonBestSlots(api.units(cfg.roomName).filter(c=>{
        const a=api.spec(c);
        return a.wave===t.wave && a.taskName==="crossShardGarrison" && !c.spawning;
    }),c=>api.spec(c)).filter(Boolean);
    if(!crew.length)return false;
    const home=Game.rooms[cfg.roomName],intel=home?.memory.nodeIntel||{};
    const lead=crew[0],room=lead.room;
    const state=lead.memory.nodePatrolState ||= {};
    // Leave the existing portal rendezvous in charge until the entire
    // wave has landed. Never divert civilians or the source-shard crew.
    const size=t.formation==="A1H1"?2:4;
    if(crew.length<size && !state.started)return false;
    if(crew.some(c=>!rooms.includes(c.room.name)))return false;
    cache.add(t.wave);
    state.started=true;
    const key="patrol:"+cfg.roomName+":"+t.wave;
    const cross=state.cross;
    if(cross){
        const waiting=crew.filter(c=>c.room.name===cross.from);
        if(waiting.length===crew.length && Game.time-cross.tick>12){
            delete state.cross;
            return true;
        }
        if(!patrolCrossed(crew,cross)){
            const reserved=new Set();
            for(const u of crew){
                if(u.getActiveBodyparts(HEAL)) {
                    const patient=crew.find(v=>v.room===u.room && v.hits<v.hitsMax && u.pos.isNearTo(v));
                    u.heal(patient||u);
                }
                if(u.room.name===cross.from) {
                    const gate=cross.exits[Math.floor(api.spec(u).slot/2)]||cross.exits[0];
                    garrisonTravel(u,cross.to,gate);
                } else if(u.pos.isBorder()){
                    const p=u.pos.nearPos(1).find(p=>!p.isBorder() && p.walkable(true) && !reserved.has(p.x*50+p.y));
                    if(p){reserved.add(p.x*50+p.y); u.move(u.pos.getDirectionTo(p));}
                    else garrisonClearRail(u,crew.find(v=>v.room===u.room&&!v.pos.isBorder()&&u.pos.isNearTo(v)));
                } else if(garrisonRange(u,cross.inside)>1)escortMove(u,new RoomPosition(cross.inside.x,cross.inside.y,cross.to),1);
            }
            return true;
        }
        delete state.cross;
    }
    if(crew.some(c=>c.room!==room)){
        // Recover a lost crossing record from the majority on the far
        // side. Hold that group instead of letting its front leave alone.
        const majority=crew.filter(c=>c.room===room);
        const tail=crew.find(c=>c.room!==room);
        if(majority.length===3 && tail && rooms.includes(tail.room.name)){
            const dir=Game.map.findExit(tail.room.name,room.name);
            if(dir>0 && Object.values(Game.map.describeExits(tail.room.name)).includes(room.name)){
                const exit=tail.pos.findClosestByRange(dir);
                if(exit){
                    const q=garrisonEntryTile(exit);
                    state.cross={tick:Game.time,from:tail.room.name,to:room.name,exits:[{x:exit.x,y:exit.y}],
                        inside:{x:Math.max(3,Math.min(46,q.x)),y:Math.max(3,Math.min(46,q.y)),roomName:room.name}};
                    return true;
                }
            }
        }
        cache.delete(t.wave);delete state.started;
        return false;
    }
    const enemies=garrisonHostiles(room).filter(e=>!e.spawning && e.owner?.username!=="lp136" &&
        (garrisonArmed(e)||e.getActiveBodyparts(HEAL)||e.getActiveBodyparts(WORK)));
    const attackers=crew.filter(c=>c.getActiveBodyparts(ATTACK)),medics=crew.filter(c=>c.getActiveBodyparts(HEAL));
    if(crew.some(c=>c.pos.isBorder())) {
        for(const c of crew)if(c.pos.isBorder())garrisonClearRail(c);
        for(const m of medics)m.heal(m);
        return true;
    }
    if(!state.target || Game.time-(state.checked||0)>=3){
        state.target=patrolDestination(flag,intel,room.name,state.target)||flag.pos.roomName;
        state.checked=Game.time;
    }
    const target=state.target;
    const local=enemies.filter(e=>room.name===target || crew.some(c=>garrisonRange(c,e)<=4));
    const groups=new Map();
    for(const c of crew){
        const a=api.spec(c),id=columnKey(a);
        if(!groups.has(id))groups.set(id,[null,null]);
        groups.get(id)[a.slot%2]=c;
    }
    if(size===2 && crew.length===2){
        const [front,medic]=crew;
        if(!front.pos.isNearTo(medic)){
            regroupLanding(front,medic,room);
            regroupLanding(medic,front,room);
            return true;
        }
        if(local.length){runGatePair(room,crew,cfg);return true;}
    }
    if(size===4 && local.length && runGateColumnSquad(room,cfg,groups,local,true))return true;
    const frame=garrisonKeeperCombat(room,crew,enemies);
    for(const c of crew)garrisonIssueCombat(c,frame);
    const route=patrolRoute(room.name,target,rooms);
    if(!route||crew.length!==size)return true;
    if(route.length===1){
        const node=intel[target]?.node;
        const point=node || (target===flag.pos.roomName ? flag.pos : new RoomPosition(25,25,target));
        if(point.roomName===room.name){
            if(size===2){
                if(garrisonRange(lead,point)>2 && !crew.some(c=>c.fatigue)){
                    if(lead.moveTo(new RoomPosition(point.x,point.y,room.name),{range:2,maxRooms:1,ignoreCreeps:false})===OK)
                        crew[1].move(crew[1].pos.getDirectionTo(lead));
                }
            } else marchGuardSquare(room,attackers,medics,point);
        }
        return true;
    }
    const next=route[1],s=intel[next];
    if(!s || Game.time-s.tick>12 || s.owned)return true;
    const dir=Game.map.findExit(room.name,next);
    if(!(dir>0))return true;
    const exits=room.find(dir).filter(p=>{
        const q=garrisonEntryTile(p);
        return q && !s.foes.some(e=>garrisonRange(q,e)<6)
            && !enemies.some(e=>garrisonRange(p,e)<4);
    });
    if(!exits.length)return true;
    const pivot=garrisonPivot(crew);
    const best=exits.sort((a,b)=>garrisonRange(lead,a)-garrisonRange(lead,b))[0];
    if(size===2){
        if(crew.some(c=>c.fatigue))return true;
        if(!lead.pos.isNearTo(best)){
            if(escortMove(lead,best,0,enemies)===OK)crew[1].move(crew[1].pos.getDirectionTo(lead));
            return true;
        }
        const q=garrisonEntryTile(best);
        state.cross={tick:Game.time,from:room.name,to:next,exits:[{x:best.x,y:best.y}],
            inside:{x:Math.max(3,Math.min(46,q.x)),y:Math.max(3,Math.min(46,q.y)),roomName:next}};
        return true;
    }
    if(!pivot){
        if(!marchGuardSquare(room,attackers,medics,best))
            for(const c of crew)escortMove(c,lead.pos,1,enemies);
        return true;
    }
    if(crew.some(c=>c.fatigue))return true;
    const plans=garrisonExitPlan(room,next,pivot,crew).filter(g=>exits.some(e=>e.x===g.exit.x&&e.y===g.exit.y));
    const plan=plans.find(g=>!garrisonRange(g.pos,pivot));
    if(!plan && plans.length && garrisonNavigateSquare(crew,pivot,plans,key,undefined,true))return true;
    const gate=plan?.exit||best;
    if(crew.some(c=>garrisonRange(c,gate)>4)){
        for(const c of crew) escortMove(c,best,1,enemies);
        return true;
    }
    const q=garrisonEntryTile(gate);
    const second=exits.find(p=>garrisonRange(p,gate)===1);
    state.cross={tick:Game.time,from:room.name,to:next,exits:[{x:gate.x,y:gate.y},second&&{x:second.x,y:second.y}],
        inside:{x:Math.max(3,Math.min(46,q.x)),y:Math.max(3,Math.min(46,q.y)),roomName:next}};
    return true;
}

function squareSlotsForTarget(topLeft, target, attackers, medics, roomName) {
    const tiles = [
        new RoomPosition(topLeft.x, topLeft.y, roomName),
        new RoomPosition(topLeft.x + 1, topLeft.y, roomName),
        new RoomPosition(topLeft.x, topLeft.y + 1, roomName),
        new RoomPosition(topLeft.x + 1, topLeft.y + 1, roomName),
    ];
    if (target) {
        const tp = target.pos || target;
        const d2 = p => (p.x - tp.x) * (p.x - tp.x) + (p.y - tp.y) * (p.y - tp.y);
        tiles.sort((a, b) => d2(a) - d2(b) || garrisonRange(a, tp) - garrisonRange(b, tp)
            || a.y - b.y || a.x - b.x);
    }
    const ordered = attackers.concat(medics);
    const slotOf = new Map();
    for (let i = 0; i < ordered.length && i < 4; i++) slotOf.set(ordered[i], tiles[i]);
    return slotOf;
}

// Landing-room 2x2 square ("方阵") flee-and-rally for A2H2 (gateColumn) squads.
// When enemies camp the W30N50 portal, flee far away to a single safe 2x2 corner
// while avoiding portals, borders, and enemy attack rings. Once all 4 form the
// tight 2x2 square, engage together via runGateColumnSquad (transfuser-first focus).
function landingSquareRally(room, cfg, waveCrew, groups, wave) {
    if (!room || !cfg || room.controller?.owner || portalPost(cfg) || !waveCrew?.length) return false;
    const hostiles = garrisonHostiles(room).filter(c => !c.spawning && !c.pos.coverRampart?.());
    const armed = hostiles.filter(garrisonArmed);
    const combat = hostiles.filter(c => garrisonArmed(c) || c.getActiveBodyparts(HEAL) > 0 || c.getActiveBodyparts(WORK) > 0);
    if (!armed.length) return false;

    const inRoom = waveCrew.filter(c => c && !c.spawning && c.room === room);
    if (!inRoom.length) return false;
    // Once both columns have regrouped, do not reset a healthy wave's
    // approach for an unrelated enemy elsewhere on the highway. A real
    // portal camp or a threat to either pair still gets the full rally.
    const portals = (typeof room.getStructures === "function" ? room.getStructures() : [])
        .filter(s => s.structureType === "portal");
    const paired = inRoom.length===4 && groups?.size===2 && [...groups.values()].every(([a,h])=>
        a && h && a.room===room && h.room===room && garrisonRange(a,h)<=1
        && a.getActiveBodyparts(ATTACK)>0 && h.getActiveBodyparts(HEAL)>0);
    if (paired && inRoom.every(c=>c.hits>=c.hitsMax*0.9)
        && !armed.some(e=>inRoom.some(c=>garrisonRange(c,e)<=6)
            || portals.some(p=>garrisonRange(p,e)<=5))) return false;
    const xs = inRoom.map(c => c.pos.x), ys = inRoom.map(c => c.pos.y);
    const formed = inRoom.length === 4
        && Math.max(...xs) - Math.min(...xs) <= 1
        && Math.max(...ys) - Math.min(...ys) <= 1
        && inRoom.every(c => !c.pos.isBorder?.());

    // Once the 2x2 square is tightly formed and healthy (or finishing a low-HP enemy healer,
    // or already in melee contact), fight as a squad instead of aborting mid-fight and fleeing.
    const finishingHealer = inRoom.every(c => c.hits >= c.hitsMax * 0.5)
        && combat.some(e => e.getActiveBodyparts(HEAL) > 0 && e.hits <= 2000);
    const inContact = inRoom.some(c => armed.some(e => garrisonRange(c, e) <= 2));
    const healthy = inRoom.every(c => c.hits >= c.hitsMax * 0.7)
        || finishingHealer
        || (inContact && inRoom.every(c => c.hits >= c.hitsMax * 0.35));
    const hasAtkAndHeal = inRoom.some(c => c.getActiveBodyparts(ATTACK) > 0)
        && inRoom.some(c => c.getActiveBodyparts(HEAL) > 0);
    if (groups?.size && ((formed && healthy) || (inRoom.length < 4 && hasAtkAndHeal && inContact))) {
        if (runGateColumnSquad(room, cfg, groups, combat.length ? combat : armed, true)) {
            for (const c of inRoom) c._landingSquareTick = Game.time;
            return true;
        }
    }

    // Keep surviving medics healing wounded or exposed allies while sprinting away.
    const enemyAtk = armed.filter(c => c.getActiveBodyparts(ATTACK) > 0);
    for (const c of inRoom) {
        if (!c.getActiveBodyparts(HEAL)) continue;
        const hurt = inRoom.filter(u => u.hits < u.hitsMax && garrisonRange(c, u) <= 3)
            .sort((a, b) => a.hits / a.hitsMax - b.hits / b.hitsMax || garrisonRange(c, a) - garrisonRange(c, b))[0];
        const nearThreat = enemyAtk.some(e => garrisonRange(c, e) <= 1);
        const patient = (hurt && (hurt === c || garrisonRange(c, hurt) <= 1 || !nearThreat)) ? hurt : c;
        if (c.pos.isNearTo(patient) || patient === c) c.heal(patient);
        else if (c.pos.inRangeTo(patient, 3)) c.rangedHeal(patient);
        else c.heal(c);
    }

    // Pick a single deterministic safe 2x2 rally square far from all armed hostiles.
    const terrain = room.getTerrain?.();
    const blocked = new Set();
    for (const s of (typeof room.getStructures === "function" ? room.getStructures() : [])) {
        if (s.structureType === "portal" || (typeof OBSTACLE_OBJECT_TYPES !== "undefined" && OBSTACLE_OBJECT_TYPES.includes(s.structureType))
            || (s.structureType === "rampart" && !s.my && !s.isPublic)) {
            blocked.add(s.pos.y * 50 + s.pos.x);
        }
    }
    const squareOk = (x, y) => {
        for (let dx = 0; dx <= 1; dx++) for (let dy = 0; dy <= 1; dy++) {
            const tx = x + dx, ty = y + dy;
            if (tx < 2 || tx > 47 || ty < 2 || ty > 47) return false;
            if (terrain && (terrain.get(tx, ty) & TERRAIN_MASK_WALL)) return false;
            if (blocked.has(ty * 50 + tx)) return false;
        }
        return true;
    };
    const minHostileDist = (x, y) => Math.min(...armed.map(e =>
        Math.max(x - e.pos.x, e.pos.x - x - 1, y - e.pos.y, e.pos.y - y - 1, 0)));
    const avgX = xs.reduce((s, v) => s + v, 0) / xs.length;
    const avgY = ys.reduce((s, v) => s + v, 0) / ys.length;
    let bestSq, bestScore = -Infinity;
    for (let x = 3; x <= 45; x += 2) {
        for (let y = 3; y <= 45; y += 2) {
            if (!squareOk(x, y)) continue;
            const dEnemy = minHostileDist(x, y);
            const dTeam = Math.abs(x - avgX) + Math.abs(y - avgY);
            // Strongly prefer being >= 10 tiles away from the enemy portal camp;
            // once safely far, pick the closest safe corner for fast assembly.
            const score = Math.min(dEnemy, 12) * 100 - dTeam;
            if (score > bestScore) { bestScore = score; bestSq = {x, y}; }
        }
    }
    if (!bestSq) return false;

    // Assign the 4 square slots: attackers on the two tiles facing nearest enemy, medics directly behind.
    const cx = bestSq.x + 0.5, cy = bestSq.y + 0.5;
    const nearest = armed.slice().sort((a, b) => garrisonRange({x: cx, y: cy}, a) - garrisonRange({x: cx, y: cy}, b))[0];
    const attackers = inRoom.filter(c => c.getActiveBodyparts(ATTACK) > 0).sort((a, b) => a.name.localeCompare(b.name));
    const medics = inRoom.filter(c => !c.getActiveBodyparts(ATTACK)).sort((a, b) => a.name.localeCompare(b.name));
    const slotOf = squareSlotsForTarget(bestSq, nearest, attackers, medics, room.name);

    const evadeCost = (name, matrix) => {
        if (name !== room.name) return false;
        for (let i = 0; i < 50; i++) {
            matrix.set(i, 0, 255); matrix.set(i, 49, 255);
            matrix.set(0, i, 255); matrix.set(49, i, 255);
        }
        for (const p of portals) matrix.set(p.pos.x, p.pos.y, 255);
        for (const e of armed) {
            const rad = e.getActiveBodyparts(RANGED_ATTACK) ? 4 : 2;
            for (let dx = -rad; dx <= rad; dx++) for (let dy = -rad; dy <= rad; dy++) {
                const tx = e.pos.x + dx, ty = e.pos.y + dy;
                if (tx > 0 && tx < 49 && ty > 0 && ty < 49 && matrix.get(tx, ty) < 200) matrix.set(tx, ty, 30);
            }
        }
        return matrix;
    };

    const claimedFlee = new Set();
    for (const c of inRoom) {
        c._landingSquareTick = Game.time;
        if (c.fatigue) continue;
        const goal = slotOf.get(c);
        if (!goal) continue;
        if (c.pos.isEqualTo(goal)) continue;
        // If an enemy is right on top of this creep, take the fastest safe step away
        // while staying off border walls (x/y <= 1 or >= 48) so creeps never pin each other.
        const closeEnemy = armed.filter(e => garrisonRange(c, e) <= 5);
        if (closeEnemy.length) {
            const avail = (checkCreeps) => (c.pos.nearPos?.(1) || []).filter(p =>
                !p.isBorder() && p.walkable?.(checkCreeps)
                && !claimedFlee.has(p.y * 50 + p.x)
                && !portals.some(o => garrisonRange(p, o) === 0));
            let choices = avail(true);
            if (!choices.length) choices = avail(false);
            const curSafe = Math.min(...closeEnemy.map(e => garrisonRange(c, e)));
            const scoreStep = p => {
                const safe = Math.min(...closeEnemy.map(e => garrisonRange(p, e)));
                const edgePen = (p.x <= 1 || p.x >= 48 || p.y <= 1 || p.y >= 48) ? 30 : 0;
                return Math.min(safe, 8) * 20 - garrisonRange(p, goal) - edgePen;
            };
            choices.sort((a, b) => scoreStep(b) - scoreStep(a));
            if (choices.length && (curSafe <= 3 || scoreStep(choices[0]) > scoreStep(c.pos))) {
                claimedFlee.add(choices[0].y * 50 + choices[0].x);
                c.move(c.pos.getDirectionTo(choices[0]));
                continue;
            }
        }
        const mv = c.originMoveTo || c.moveTo;
        mv.call(c, goal, {range: 0, maxRooms: 1, ignoreCreeps: false, reusePath: 0, costCallback: evadeCost});
    }
    return true;
}

// Coordinated combat for a real A2H2 (gateColumn) squad defending our own room
// (or fighting as a formed 2x2 square in the neutral landing corridor).
// Focuses enemy HEAL (transfuser) first to collapse sustain without eating melee
// retaliation on the way in, cross-heals the most exposed attacker, and keeps
// both pairs moving together instead of pinning the rear pair on the flag.
function runGateColumnSquad(room, cfg, groups, visible, corridorMode = false) {
    const allowedRoom = corridorMode
        ? (!room?.controller?.owner && !portalPost(cfg))
        : (room?.controller?.my && room.name === cfg?.roomName && !portalPost(cfg) && !room.controller.safeMode);
    if (!allowedRoom || !visible?.length || !groups?.size) return false;
    const participating = [];
    for (const pair of groups.values()) {
        if (!pair || pair.acted) continue;
        const [a, h] = pair;
        if (!a || !h || a.room !== room || h.room !== room || a.spawning || h.spawning) continue;
        if (!a.memory?.tasks?.some(t => t.formation === "A2H2" && t.gateColumn === true)) continue;
        if (!a.getActiveBodyparts(ATTACK) || !h.getActiveBodyparts(HEAL) || garrisonRange(a, h) > 2) continue;
        participating.push(pair);
    }
    const minPairs = corridorMode ? 1 : 2;
    if (participating.length < minPairs) return false;
    const attackers = participating.map(p => p[0]);
    const medics = participating.map(p => p[1]);
    // Also fold in any lone surviving medic or attacker (whose partner died) so
    // they keep cross-healing and focus-firing with the squad instead of idling.
    const loneMedics = [];
    const loneAttackers = [];
    for (const pair of groups.values()) {
        if (!pair || pair.acted) continue;
        const [a, h] = pair;
        const aAlive = a && !a.spawning && a.room === room && a.getActiveBodyparts(ATTACK) > 0;
        const hAlive = h && !h.spawning && h.room === room && h.getActiveBodyparts(HEAL) > 0;
        if (!aAlive && hAlive && !medics.includes(h)) {
            pair.acted = true;
            medics.push(h);
            loneMedics.push(h);
        } else if (aAlive && !hAlive && !attackers.includes(a)) {
            pair.acted = true;
            attackers.push(a);
            loneAttackers.push(a);
        }
    }
    const avgDist = c => attackers.reduce((s, a) => s + garrisonRange(a, c), 0) / attackers.length;
    const inRangeCnt = c => attackers.filter(a => garrisonRange(a, c) <= 1).length;
    const byTarget = (a, b) => (inRangeCnt(b) - inRangeCnt(a))
        || (a.hits / (a.hitsMax || 1)) - (b.hits / (b.hitsMax || 1))
        || avgDist(a) - avgDist(b) || String(a.id).localeCompare(String(b.id));
    const healers = visible.filter(c => c.getActiveBodyparts(HEAL) > 0).sort(byTarget);
    const armed = visible.filter(c => c.getActiveBodyparts(ATTACK) > 0
        || c.getActiveBodyparts(RANGED_ATTACK) > 0 || c.getActiveBodyparts(WORK) > 0).sort(byTarget);
    const focus = healers[0] || armed[0] || visible.slice().sort(byTarget)[0];
    if (!focus) return false;
    room._a2h2SquadTarget = focus;

    // 1. Focus-fire attacks. While an enemy HEAL focus is still alive, avoid
    // opportunistic swings at adjacent ATTACK creeps (which trigger free 30A
    // retaliation while our squad closes onto the healer).
    const focusHasHeal = focus.getActiveBodyparts(HEAL) > 0;
    for (const a of attackers) {
        if (garrisonRange(a, focus) <= 1) {
            a.attack(focus);
        } else if (focusHasHeal) {
            const adjH = healers.find(c => garrisonRange(a, c) <= 1);
            if (adjH) a.attack(adjH);
        } else {
            const adj = armed.find(c => garrisonRange(a, c) <= 1)
                || visible.find(c => garrisonRange(a, c) <= 1);
            if (adj) a.attack(adj);
        }
    }

    // 2. Projected cross-heal: focus heals on the wounded/exposed tank so two
    // medics never split heals across two full-HP attackers (causing a 2-tick
    // death under double-30A focus fire). When all threatened attackers are
    // undamaged and capped at 1v1 melee, spread heals normally.
    const enemyAtk = visible.filter(c => c.getActiveBodyparts(ATTACK) > 0);
    const enemyRanged = visible.filter(c => c.getActiveBodyparts(RANGED_ATTACK) > 0);
    const threatCount = c => enemyAtk.reduce((n, e) => n + (garrisonRange(c, e) <= 1 ? 1 : 0), 0);
    const incomingEst = c => {
        const meleeHits = threatCount(c);
        // 2x 30A breaks 15T XGHO2 on tick 1 (~3700 dmg); 1x 30A deals ~1080.
        const meleeDmg = meleeHits >= 2 ? 3600 : meleeHits === 1 ? 1080 : 0;
        const rangedDmg = enemyRanged.reduce((n, e) => n + (garrisonRange(c, e) <= 3 ? 300 : 0), 0);
        return meleeDmg + rangedDmg;
    };
    const assignedHeal = new Map();
    const healPower = m => Math.max(12, (m.getActiveBodyparts(HEAL) || 0) * 48);
    const friendlies = attackers.concat(medics);
    const maxDoubleThreat = enemyAtk.length >= 2 && attackers.some(c => threatCount(c) >= 2);
    // In a double-30A threat, lock BOTH medics onto the single most-damaged (or
    // lowest-slot tiebreak) threatened attacker — an enemy pair can only double-
    // focus one creep per tick, never both attackers simultaneously.
    const focusTank = maxDoubleThreat
        ? attackers.filter(c => threatCount(c) >= 2)
            .sort((x, y) => (x.hits / (x.hitsMax || 1)) - (y.hits / (y.hitsMax || 1))
                || String(x.id).localeCompare(String(y.id)))[0]
        : null;
    const projHp = c => c.hits - incomingEst(c) + (maxDoubleThreat ? 0 : (assignedHeal.get(c) || 0));
    for (const m of medics) {
        let patient;
        if (focusTank && (focusTank.hits < focusTank.hitsMax || threatCount(focusTank) >= 2)
            && garrisonRange(m, focusTank) <= 1
            && !friendlies.some(c => c !== focusTank && c.hits < focusTank.hits * 0.65 && garrisonRange(m, c) <= 1)) {
            patient = focusTank;
        } else {
            const cands = friendlies.filter(c => c.hits < c.hitsMax || incomingEst(c) > 0)
                .sort((x, y) => {
                    const px = projHp(x) / (x.hitsMax || 1), py = projHp(y) / (y.hitsMax || 1);
                    return px - py
                        || (threatCount(y) - threatCount(x))
                        || ((y.getActiveBodyparts(ATTACK) > 0 ? 1 : 0) - (x.getActiveBodyparts(ATTACK) > 0 ? 1 : 0))
                        || garrisonRange(m, x) - garrisonRange(m, y)
                        || String(x.id).localeCompare(String(y.id));
                });
            patient = cands.find(c => garrisonRange(m, c) <= 1)
                || cands.find(c => garrisonRange(m, c) <= 3) || m;
        }
        if (m.pos.isNearTo(patient) || patient === m) {
            m.heal(patient);
            assignedHeal.set(patient, (assignedHeal.get(patient) || 0) + healPower(m));
        } else if (m.pos.inRangeTo(patient, 3)) {
            m.rangedHeal(patient);
            assignedHeal.set(patient, (assignedHeal.get(patient) || 0) + Math.round(healPower(m) / 3));
        } else {
            m.heal(m);
        }
    }

    if (corridorMode && typeof marchGuardSquare==="function" && attackers.length===2 && medics.length===2
        && !enemyAtk.some(e=>friendlies.some(c=>garrisonRange(c,e)<=2))
        && marchGuardSquare(room,attackers,medics,focus)) {
        for(const pair of participating)pair.acted=true;
        return true;
    }
    // 3. Coordinated movement with reserved tiles so attackers never collide on
    // the same tile, never step forward into melee with medics behind them, and
    // rotate/step a broken-TOUGH tank out of double-30A contact.
    const noBorder = (name, matrix) => {
        if (name !== room.name) return false;
        if (portalPost(cfg)) avoidPortalTiles(room, name, matrix);
        for (let i = 0; i < 50; i++) {
            matrix.set(i, 0, 255); matrix.set(i, 49, 255);
            matrix.set(0, i, 255); matrix.set(49, i, 255);
        }
        return matrix;
    };
    const reserved = new Set();
    const plannedPos = new Map();
    const reserve = p => reserved.add(p.y * 50 + p.x);
    const posOf = u => plannedPos.get(u) || u.pos;
    const stepFree = (p, selfPos) => {
        if (!p || p.isBorder?.()) return false;
        if (reserved.has(p.y * 50 + p.x)) return false;
        if (p.walkable && !p.walkable(false)) return false;
        if (selfPos && p.x === selfPos.x && p.y === selfPos.y) return false;
        return true;
    };
    const tileOccupiedByUnmoving = (p, ignoreSet) => {
        const list = typeof room.find === "function" && typeof FIND_MY_CREEPS !== "undefined"
            ? (room.find(FIND_MY_CREEPS) || []) : [];
        return list.some(c => c.pos.x === p.x && c.pos.y === p.y && !ignoreSet.has(c));
    };
    const pickBestAdjStep = (unit, wantFn) => {
        if (typeof unit.pos?.nearPos !== "function") return null;
        const cands = unit.pos.nearPos(1).filter(p => stepFree(p, unit.pos)
            && !visible.some(e => e.pos.x === p.x && e.pos.y === p.y)
            && !tileOccupiedByUnmoving(p, new Set([unit])));
        if (!cands.length) return null;
        cands.sort((a, b) => wantFn(b) - wantFn(a));
        return cands[0];
    };
    const noBorderReserved = (name, matrix) => {
        if (noBorder(name, matrix) === false) return false;
        for (const k of reserved) matrix.set(k % 50, (k / 50) | 0, 255);
        return matrix;
    };

    for (const pair of participating) {
        pair.acted = true;
        const [a, m] = pair;
        if (a.pos.isBorder?.() && room.controller?.my && room.name === cfg?.roomName) {
            garrisonClearRail(a, m);
            continue;
        }
        if (m.pos.isBorder?.()) {
            // The final medic has no outside teammate to trigger defend's
            // entry branch. Leaving it here bounces it back every other tick.
            garrisonClearRail(m,a);
            continue;
        }
        if (a.fatigue || m.fatigue) continue;

        // Re-attach if medic drifted to range 2 (never drop the pair out of combat).
        if (!a.pos.isNearTo(m)) {
            const mv = m.originMoveTo || m.moveTo;
            mv.call(m, a.pos, {range: 1, maxRooms: 1, ignoreCreeps: false, reusePath: 0, costCallback: noBorderReserved});
            if (garrisonRange(a, focus) <= 1) continue;
        }

        // Survival step-back: if an attacker is facing >=2 adjacent 30A attackers
        // and TOUGH is already broken/hurt, pull back 1 tile to let medics top it off
        // (unless focus is about to die this tick).
        if (threatCount(a) >= 2 && a.hits < a.hitsMax * 0.9 && focus.hits > 3000) {
            const back = pickBestAdjStep(a, p => {
                const tc = enemyAtk.reduce((n, e) => n + (garrisonRange(p, e) <= 1 ? 1 : 0), 0);
                const nearM = garrisonRange(p, m) <= 1 ? 20 : 0;
                const nearF = garrisonRange(p, focus) <= 1 ? 10 : 0;
                return (2 - tc) * 100 + nearM + nearF - garrisonRange(p, focus);
            });
            if (back && enemyAtk.reduce((n, e) => n + (garrisonRange(back, e) <= 1 ? 1 : 0), 0) < threatCount(a)) {
                reserve(back);
                const rc = a.move(a.pos.getDirectionTo(back));
                if (rc === OK && a.pos.isNearTo(m)) {
                    reserve(a.pos);
                    m.move(m.pos.getDirectionTo(a));
                }
                continue;
            }
        }

        if (garrisonRange(a, focus) <= 1) {
            // Track whether focus actually moved since last tick so we stick to
            // kiting transfusers/hydralisks without moving needlessly on tick 1.
            const prev = a._a2h2FocusPos;
            const focusMoved = prev && prev.id === focus.id && (prev.x !== focus.pos.x || prev.y !== focus.pos.y);
            a._a2h2FocusPos = {id: focus.id, x: focus.pos.x, y: focus.pos.y};
            if (focusMoved && (focusHasHeal || focus.getActiveBodyparts(RANGED_ATTACK) > 0)
                && !focus.pos.isBorder?.() && focus.pos.walkable?.(false) !== false
                && !reserved.has(focus.pos.y * 50 + focus.pos.x)) {
                reserve(focus.pos);
                const rc = a.move(a.pos.getDirectionTo(focus.pos));
                if (rc === OK && a.pos.isNearTo(m)) {
                    reserve(a.pos);
                    m.move(m.pos.getDirectionTo(a));
                }
            }
            // Keep medic adjacent to its OWN attacker (never break pair adjacency).
            if (!m.pos.isNearTo(a)) {
                const mv = m.originMoveTo || m.moveTo;
                mv.call(m, a.pos, {range: 1, maxRooms: 1, ignoreCreeps: false, reusePath: 0, costCallback: noBorderReserved});
            }
            continue;
        }
        a._a2h2FocusPos = {id: focus.id, x: focus.pos.x, y: focus.pos.y};

        // Protect fragile medics: if a medic ended up strictly closer to the focus
        // than its paired attacker, swap them so the attacker shields the front line.
        if (a.pos.isNearTo(m) && garrisonRange(m, focus) < garrisonRange(a, focus)
            && garrisonRange(m, focus) <= 2) {
            reserve(m.pos);
            reserve(a.pos);
            a.move(a.pos.getDirectionTo(m));
            m.move(m.pos.getDirectionTo(a));
            continue;
        }

        // Advance attacker using a reserved step toward focus (avoiding double-contact
        // flanks, keeping attackers cohesive against ALREADY-PLANNED teammate
        // positions so both medics stay in range 1 for cross-heal, and never
        // letting two attackers collide on the same tile).
        if (typeof a.pos?.nearPos === "function" && garrisonRange(a, focus) <= 4) {
            const curD = garrisonRange(a, focus);
            const otherAtks = attackers.filter(o => o !== a);
            const step = pickBestAdjStep(a, p => {
                const nd = garrisonRange(p, focus);
                const tc = enemyAtk.reduce((n, e) => n + (garrisonRange(p, e) <= 1 ? 1 : 0), 0);
                // Measure cohesion against teammates' PLANNED positions this tick.
                const cohPen = otherAtks.reduce((s, o) => {
                    const op = posOf(o);
                    const gap = garrisonRange(p, op);
                    return s + Math.max(0, gap - 1) * (plannedPos.has(o) ? 85 : 35);
                }, 0);
                const d2 = (p.x - focus.pos.x) ** 2 + (p.y - focus.pos.y) ** 2;
                const safeMedic = garrisonRange(p, m) <= 2 ? 15 : -80;
                return (curD - nd) * 100 - tc * 45 - cohPen + safeMedic - d2 * 0.5;
            });
            if (step && garrisonRange(step, focus) <= curD) {
                reserve(step);
                plannedPos.set(a, step);
                const rc = a.move(a.pos.getDirectionTo(step));
                if (rc === OK && a.pos.isNearTo(m)) {
                    // Only drag medic forward if its destination won't put it next to enemy ATTACK.
                    const mNextThreat = enemyAtk.reduce((n, e) => n + (garrisonRange(a.pos, e) <= 1 ? 1 : 0), 0);
                    if (mNextThreat === 0) {
                        reserve(a.pos);
                        plannedPos.set(m, a.pos);
                        m.move(m.pos.getDirectionTo(a));
                    } else if (garrisonRange(m, step) > 1) {
                        const safeM = pickBestAdjStep(m, p => {
                            const mt = enemyAtk.reduce((n, e) => n + (garrisonRange(p, e) <= 1 ? 1 : 0), 0);
                            return (garrisonRange(p, step) <= 1 ? 100 : 0) - mt * 60 - garrisonRange(p, step) * 5;
                        });
                        if (safeM) { reserve(safeM); plannedPos.set(m, safeM); m.move(m.pos.getDirectionTo(safeM)); }
                    }
                }
                continue;
            }
        }
        const mv = a.originMoveTo || a.moveTo;
        const rc = mv.call(a, focus.pos, {range: 1, maxRooms: 1, ignoreCreeps: false, reusePath: 0, costCallback: noBorderReserved});
        if (rc === OK && a.pos.isNearTo(m)) {
            const mNextThreat = enemyAtk.reduce((n, e) => n + (garrisonRange(a.pos, e) <= 1 ? 1 : 0), 0);
            if (mNextThreat === 0) {
                reserve(a.pos);
                m.move(m.pos.getDirectionTo(a));
            }
        }
    }
    for (const la of loneAttackers) {
        if (la.fatigue || la.pos.isBorder?.()) continue;
        if (garrisonRange(la, focus) > 1) {
            const mv = la.originMoveTo || la.moveTo;
            mv.call(la, focus.pos, {range: 1, maxRooms: 1, ignoreCreeps: false, reusePath: 0, costCallback: noBorderReserved});
        }
    }
    for (const lm of loneMedics) {
        if (lm.fatigue || lm.pos.isBorder?.()) continue;
        const follow = attackers.filter(c => c.hits < c.hitsMax || threatCount(c) > 0)
            .sort((x, y) => x.hits - y.hits || garrisonRange(lm, x) - garrisonRange(lm, y))[0]
            || attackers.slice().sort((x, y) => garrisonRange(lm, x) - garrisonRange(lm, y))[0];
        if (follow && garrisonRange(lm, follow) > 1) {
            const mv = lm.originMoveTo || lm.moveTo;
            mv.call(lm, follow.pos, {range: 1, maxRooms: 1, ignoreCreeps: false, reusePath: 0, costCallback: noBorderReserved});
        }
    }
    return true;
}

function runGatePair(room, crew, cfg, seats) {
    const [front, medic] = crew;
    if (!front || !medic || front.room !== room || medic.room !== room) {
        const survivor = front || medic;
        if (survivor && portalPost(cfg)) regroupLanding(survivor,undefined,room);
        else if (survivor) garrisonSoloCombat(survivor, room);
        return;
    }
    const close = front.pos.isNearTo(medic);
    if (!close && portalPost(cfg)) {
        regroupLanding(front,medic,room);
        regroupLanding(medic,front,room);
        return;
    }
    if (medic.pos.isBorder?.()) garrisonClearRail(medic,front);
    const hostiles=garrisonHostiles(room);
    if (close && !hostiles.length && seats?.primary && room.controller?.my && room.name===cfg?.roomName
        && gatePair(cfg) && !portalPost(cfg) && !front.memory?.tasks?.some(t=>t.gateColumn)
        && front.hits===front.hitsMax && medic.hits===medic.hitsMax && medic.getActiveBodyparts(HEAL)
        && !front.pos.isBorder?.() && !medic.pos.isBorder?.() && gateFieldAid(room,front,medic)) return;
    const visible = room.controller?.safeMode ? [] : hostiles.filter(c =>
        !c.spawning && !c.pos.coverRampart?.());
    const joint=close && jointGateTarget(room,cfg,visible);
    if (joint && front.memory) delete front.memory.guardStrike;
    const stalled=joint ? undefined : stalledHealer(front,medic,visible);
    const enemies=stalled ? visible.filter(c=>c!==stalled) : visible;
    const rank = c => c.getActiveBodyparts(ATTACK) ? 4 : c.getActiveBodyparts(WORK) ? 3
        : c.getActiveBodyparts(RANGED_ATTACK) ? 2 : c.getActiveBodyparts(HEAL) ? 1 : 0;
    const range = c => front.pos.getRangeTo(c);
    enemies.sort((a,b) => Number(range(b)<=1)-Number(range(a)<=1) || rank(b)-rank(a)
        || range(a)-range(b) || a.hits-b.hits);
    const melee = enemies.filter(c=>c.getActiveBodyparts(ATTACK));
    // Do not chase a clustered second pair deep into the room. Let one
    // opponent separate first, while continuing to cover the entrance.
    const clustered = melee.length > 1 && garrisonRange(melee[0],melee[1]) <= 5;
    // Approach posts retain their short intercept radius.
    const post = guardFlag(room,cfg);
    const pinned = !!post;
    const outside = pinned && room.name!==cfg.roomName;
    const intercept = c=>outside && seats?.primary && garrisonArmed(c)
        && garrisonRange(c,post)<=4 && garrisonRange(front,post)<=4;
    const portal = portalPost(cfg) && room.name===cfg.roomName && Game.shard.name===cfg.targetShard;
    const pathOptions = portal ? {costCallback:(name,matrix)=>avoidPortalTiles(room,name,matrix)} : {};
    // Step off the flag only to clear the adjacent arrival ring. Once
    // clear, return immediately rather than following a retreating blocker.
    const blocking = c=>portal && seats?.primary && garrisonArmed(c)
        && garrisonRange(c,cfg.portalPost)<=1 && garrisonRange(c,seats.front)<=2;
    let foe = enemies.find(c=>range(c)<=1 || blocking(c) || intercept(c) || !pinned && rank(c)>0 && (!seats || seats.primary
        && garrisonRange(c,seats.front)<=6));
    // A ranged healer can keep firing while self-healing. Engage it
    // inside our own room, without luring approach guards off their flag.
    const chaseZone=!outside && !portal && room.name===cfg?.roomName && room.controller?.my;
    const homeHunt=chaseZone
        && !melee.some(c=>range(c)<=3 || garrisonRange(c,medic)<=3);
    const healer=c=>c.getActiveBodyparts(HEAL)>0;
    const runner=c=>!c.getActiveBodyparts(ATTACK) && (healer(c) || c.getActiveBodyparts(RANGED_ATTACK)>0 || disabledFighter(c));
    if (homeHunt) {
        const targets=enemies.filter(runner);
        // Keep following a ranged healer even when it backs away. Do not
        // give up a point-blank strike on a more vulnerable support unit.
        const target=joint || targets.find(c=>range(c)<=1 && !c.getActiveBodyparts(RANGED_ATTACK))
            || targets.find(c=>range(c)<=1)
            || targets.find(c=>c.id && c.id===front.memory?.guardFocus)
            || targets.find(c=>c.getActiveBodyparts(RANGED_ATTACK))
            || (!melee.length && targets[0]);
        if (target) foe=target;
        if (front.memory && target?.id) front.memory.guardFocus=target.id;
        else if (front.memory?.guardFocus) delete front.memory.guardFocus;
    }
    // Follow one beatable melee pair, including when the healer is
    // running behind it. Re-evaluate as soon as either side takes damage.
    const pursuit=chaseZone && close && melee.length===1 && front.hits>=front.hitsMax*0.8
        && medic.hits>=medic.hitsMax*0.8 && front.getActiveBodyparts(ATTACK)
        && !visible.some(c=>c!==melee[0] && garrisonArmed(c))
        && gateTradeSafe(front,medic,melee[0],visible);
    if (pursuit && (!foe || range(foe)>1)) foe=melee[0];
    const enemy = clustered && foe && range(foe)>3 && !(homeHunt && runner(foe)) ? undefined : foe;
    // Preheal the point unit on contact. An unshielded melee exchange
    // includes retaliation even when the enemy has its own attack intent.
    const contact = enemy && range(enemy) <= 1;
    const exchange=contact && enemy.getActiveBodyparts(ATTACK)>0;
    const patient = exchange || front.hits < medic.hits || (contact && front.hits===medic.hits) ? front : medic;
    if (medic.pos.isNearTo(patient) || patient===medic) medic.heal(patient);
    else if (medic.pos.inRangeTo(patient,3)) medic.rangedHeal(patient);
    else medic.heal(medic);
    if (enemy && close && medic.getActiveBodyparts(RANGED_ATTACK) && garrisonRange(medic,enemy)<=3)
        medic.rangedAttack(enemy);
    const pressed = melee.filter(c=>range(c)<=2);
    // Two full 30A attacks plus retaliation would kill the front. Let
    // their own attacks trigger our counter without adding a third hit.
    const doubleContact = pressed.filter(c=>range(c)<=1).length>=2;
    const losing=exchange && close && !doubleContact && !gateTradeSafe(front,medic,enemy,visible);
    if (contact && (close || homeHunt && runner(enemy)) && !doubleContact && !losing && front.getActiveBodyparts(ATTACK)) {
        const rc=front.attack(enemy);
        if (rc===OK && !joint && front.memory && enemy.id && healer(enemy) && !exchange && !stalled) {
            const m=front.memory;
            m.guardStrike={tick:Game.time,id:enemy.id,hits:enemy.hits,flat:m.guardStrike?.id===enemy.id?m.guardStrike.flat:0,
                attack:front.getActiveBodyparts(ATTACK),ranged:medic.getActiveBodyparts(RANGED_ATTACK),
                heal:enemy.getActiveBodyparts(HEAL),
                support:visible.filter(c=>c!==enemy && garrisonRange(c,enemy)<=3 && c.getActiveBodyparts(HEAL)).length};
        }
    }
    // Never follow the front onto its just-vacated exit. When the
    // interior is occupied the medic must yield, not swap onto the rail.
    if (front.pos.isBorder?.() && room.controller?.my && room.name===cfg?.roomName) {
        garrisonClearRail(front,medic);
        return;
    }
    if (medic.pos.isBorder?.()) return;
    if (!close) {
        const follow=medic.originMoveTo || medic.moveTo;
        follow.call(medic,front,{range:1,maxRooms:1,ignoreCreeps:false,reusePath:0,...pathOptions});
        return;
    }
    if (pressed.length>=2 || losing) return retreatGatePair(front,medic,pressed);
    if (front.fatigue || medic.fatigue || (pinned && !seats && !enemy)) return;
    const chip=pursuit && enemy===melee[0] || homeHunt && enemy && runner(enemy) && front.hits>=front.hitsMax*0.8 && medic.hits>=medic.hitsMax*0.8;
    if (contact) {
        // Attack resolves against the current position. Request that same
        // square for movement: if the runner leaves we follow it immediately;
        // if it stays the engine blocks both steps and preserves adjacency.
        if (chip && (!exchange || pursuit) && front.getActiveBodyparts(ATTACK)
            && enemy.pos.x>0 && enemy.pos.x<49 && enemy.pos.y>0 && enemy.pos.y<49 && !enemy.pos.isBorder?.() && enemy.pos.walkable?.(false)!==false
            && front.move(front.pos.getDirectionTo(enemy.pos))===OK)
            medic.move(medic.pos.getDirectionTo(front.pos));
        return;
    }
    if (!chip && (front.hits<front.hitsMax || medic.hits<medic.hitsMax)) return;
    const goal = enemy?.pos || seats?.front || (cfg && defaultGuardPost(room,cfg));
    if (!goal) return;
    if (front.pos.isEqualTo(goal)) {
        if (!enemy && seats && !medic.pos.isEqualTo(seats.medic)) {
            const move=medic.originMoveTo || medic.moveTo;
            move.call(medic,seats.medic,{range:0,maxRooms:1,ignoreCreeps:false,reusePath:0,...pathOptions});
        }
        return;
    }
    // A medic standing on the desired point swaps with the front in one tick.
    if (!enemy && medic.pos.isEqualTo(goal) && !pressed.length) {
        front.move(front.pos.getDirectionTo(medic));
        medic.move(medic.pos.getDirectionTo(front));
        return;
    }
    const move=front.originMoveTo || front.moveTo;
    const rc=move.call(front,goal,{range:enemy?1:0,maxRooms:1,ignoreCreeps:false,reusePath:0,
        costCallback:(name,matrix)=>{
            if (name!==room.name) return false;
            if (portal) avoidPortalTiles(room,name,matrix);
            for(let i=0;i<50;i++){
                matrix.set(i,0,255);matrix.set(i,49,255);
                matrix.set(0,i,255);matrix.set(49,i,255);
            }
            return matrix;
        }});
    if (rc===OK) medic.move(medic.pos.getDirectionTo(front));
}

function garrisonRange(a,b) {
    const p = a?.pos || a, q = b?.pos || b;
    if (!p || !q || (p.roomName && q.roomName && p.roomName !== q.roomName)) return Infinity;
    return Math.max(Math.abs(p.x-q.x), Math.abs(p.y-q.y));
}

const garrisonBodySpecs = Object.create(null);
function garrisonBodySpec(slot,formation,shots=6) {
    const healer=Number.isInteger(slot)&&slot%2===1;
    const melee=formation==="A2H2";
    const pair=formation==="A1H1";
    const key=pair?(healer?"gate-heal-"+shots:"gate-attack"):melee?(healer?"a2h2-heal":"a2h2-attack"):(healer?"heal":"ranged");
    if(garrisonBodySpecs[key])return garrisonBodySpecs[key];
    // 6RA breaks 25 boosted HEAL through 12 TOUGH and still survives
    // the tested 30A/30H exchanges. Recognize legacy medics in transit.
    const preset=pair ? (healer
        ? [...Array(shots<=1?2:0).fill(TOUGH),...Array(9).fill(MOVE),
            ...Array((shots<=1?38:40)-shots).fill(HEAL),...Array(shots).fill(RANGED_ATTACK),MOVE]
        : [...Array(8).fill(TOUGH),...Array(9).fill(MOVE),...Array(32).fill(ATTACK),MOVE])
        :melee?(healer?global.teamL2?.getBoostHeal?.():global.teamL2?.getBoostAttack?.())
        :(healer?global.teamL2?.getR2H2heal?.():global.teamL2?.getR2H2ra?.());
    if(!Array.isArray(preset)||preset.length!==50)return;
    // 8 T3 TOUGH plus boosted healing sustain a single 30A retaliation.
    // Keep one MOVE at the end so the point unit can still move after a trade.
    const body=preset.filter(p=>p===TOUGH).concat(preset.filter(p=>p!==TOUGH));
    const parts=[[TOUGH,"XGHO2"],[RANGED_ATTACK,"XKHO2"],[ATTACK,"XUH2O"],[MOVE,"XZHO2"],[HEAL,"XLHO2"]]
        .map(([type,boost])=>[type,boost,body.filter(p=>p===type).length]).filter(a=>a[2]>0);
    const boosts=Object.fromEntries(parts.map(([,boost,n])=>[boost,n*30]));
    return garrisonBodySpecs[key]={body,parts,boosts};
}
function garrisonBodyReady(creep,slot) {
    const formation=creep.memory?.tasks?.find(t=>t?.taskName==="crossShardGarrison")?.formation;
    // In-flight medics can still have the previous 38 HEAL body.
    const shots=creep.body?.filter(p=>p.type===RANGED_ATTACK).length||0;
    if (formation==="A1H1" && slot%2===1 && ![0,1,5,6].includes(shots)) return false;
    const design=garrisonBodySpec(slot,formation,shots);
    return !!design&&design.parts.every(([type,boost,n])=>creep.body?.filter(p=>
        p.type===type&&p.boost===boost&&p.hits>0).length>=n);
}

function garrisonFresh(frame,maxAge) {
    const age = Date.now() - frame?.observedAt;
    return age >= 0 && age <= maxAge;
}

function garrisonPower(creep,type,ability,base) {
    return (creep.body || []).reduce((n,p) => n + (p.type===type&&p.hits>0
        ? base * (global.BOOSTS?.[type]?.[p.boost]?.[ability] || 1) : 0), 0);
}

function garrisonWeapon(creep) {
    return [garrisonPower(creep,RANGED_ATTACK,"rangedAttack",10),garrisonPower(creep,ATTACK,"attack",30)];
}

function garrisonFirepower([ranged,melee],distance) {
    return (distance<=3?ranged:0)+(distance<=1?melee:0);
}

function garrisonIncoming(creep, hostiles) {
    return hostiles.reduce((sum,h) => sum + (garrisonRange(h,creep)<=1
        ? garrisonPower(h,ATTACK,"attack",30) : 0) + (garrisonRange(h,creep)<=3
        ? garrisonPower(h,RANGED_ATTACK,"rangedAttack",10) : 0), 0);
}

function garrisonDamageAfterTough(creep, incoming) {
    let actual = 0;
    for (const p of creep.body || []) {
        if (!incoming || !(p.hits > 0)) continue;
        const factor = p.type === TOUGH ? global.BOOSTS?.[TOUGH]?.[p.boost]?.damage || 1 : 1;
        const portion = Math.min(incoming,p.hits / factor);
        incoming -= portion;
        actual += portion * factor;
    }
    return actual + incoming;
}

function garrisonHostiles(room) {
    return room.getHostileCreeps ? room.getHostileCreeps() : room.find(FIND_HOSTILE_CREEPS);
}

function garrisonArmed(hostile) {
    return hostile.getActiveBodyparts(ATTACK) > 0 || hostile.getActiveBodyparts(RANGED_ATTACK) > 0;
}

function w31Garrison(cfg) {
    return cfg.roomName === "W31N51" && cfg.targetShard === "shard2";
}

function garrisonKeeperConfig(cfg) {
    const p=cfg?.keeper;
    if(!p||!Number.isInteger(p.x)||!Number.isInteger(p.y)||!Number.isInteger(p.firstWave)
        ||p.firstWave<=0||p.x<2||p.x>47||p.y<3||p.y>47)return;
    return p;
}

// Only the destination can compare its clock to the activation marker.
// Permit one normal guard rotation in the final travel window, never builders.
function garrisonSafeLead(cfg) {
    if (!gatePair(cfg) || portalPost(cfg) || !garrisonKeeperConfig(cfg)) return 0;
    return Math.min(GARRISON_MAX_LEAD,Math.max(650,Number(cfg.leadTicks)||GARRISON_MAX_LEAD));
}

function garrisonKeeperWave(keeper,wave,cohort) {
    return cohort!=="defense"&&!!keeper&&wave>=keeper.firstWave&&wave>(keeper.releasedThrough||0);
}

function garrisonDispatchState(cfg,cohort) {
    return cohort==="defense"?cfg?.guard:cfg;
}

function w31Interior(room, p) {
    if (room?.name !== "W31N51" || Game.shard.name !== "shard2") return true;
    const z = GARRISON_W31_ZONE;
    return p.x >= z.minX && p.x <= z.maxX && p.y >= z.minY && p.y <= z.maxY;
}

function w31InteriorPath(room, matrix, square=false) {
    if (room.name!=="W31N51" || Game.shard.name!=="shard2") return matrix;
    const z=GARRISON_W31_ZONE, m=matrix.clone();
    for(let x=0;x<50;x++)for(let y=0;y<50;y++){
        if(x<z.minX||y<z.minY||x+(square?1:0)>z.maxX||y+(square?1:0)>z.maxY) m.set(x,y,255);
    }
    return m;
}

function garrisonStepToPost(creep, post, entryRally=false) {
    const {room,pos}=creep;
    if(entryRally&&!w31Interior(room,pos)&&!w31Interior(room,post))
        return creep.moveTo(post,{range:0,maxRooms:1,reusePath:0,maxOps:600,costCallback:(name,matrix)=>{
            if(name!==room.name)return false;
            const z=GARRISON_W31_ZONE;
            for(let x=z.minX;x<=z.maxX;x++)for(let y=z.minY;y<=z.maxY;y++)matrix.set(x,y,255);
            return matrix;
        }});
    if(!w31Interior(room,post))return;
    if (room.name!=="W31N51"||Game.shard.name!=="shard2"||!w31Interior(room,pos))
        return creep.moveTo(post,{range:0,maxRooms:1,reusePath:4,maxOps:600});
    if(creep.fatigue)return;
    // Return an explicit step instead of allowing old moveTo memory to
    // select a tile beyond the defensive boundary.
    const next=pos.findPathTo(post,{range:0,maxRooms:1,maxOps:600,
        costCallback:(n,m)=>n===room.name?w31InteriorPath(room,m):false})[0];
    if(next&&w31Interior(room,next))return creep.move(pos.getDirectionTo(next.x,next.y));
}

function garrisonPreparing(frame) {
    return frame?.prepare === true || frame?.open === true;
}

function garrisonWatchRooms(cfg) {
    if (!w31Garrison(cfg)) return cfg.scoutRoom ? [cfg.scoutRoom] : [];
    const explicit = Array.isArray(cfg.watchRooms) ? cfg.watchRooms : [];
    return [...new Set([...GARRISON_W31_WATCH, ...explicit.filter(n=>/^[WE]\d+[NS]\d+$/.test(n))])].slice(0,4);
}

function freshTripwire(report) {
    const age = Game.time - report?.tick;
    return age >= 0 && age <= 180;
}

function garrisonTripwire(room, cfg) {
    if (!room || !cfg) return null;
    const mem = Memory.rooms[room.name] || (Memory.rooms[room.name] = {});
    if (mem.garrisonScout?.tick === Game.time && "preparing" in mem.garrisonScout) return mem.garrisonScout;
    const owner = o => o.owner?.username;
    const player = o => {
        const name = owner(o);
        if (!name || name === "Invader" || name === "Source Keeper") return false;
        const watched = cfg.watchOwners;
        return !Array.isArray(watched) || watched.length === 0 || watched.includes(name);
    };
    const creeps = garrisonHostiles(room).filter(player);
    const ranged = c => c.getActiveBodyparts(RANGED_ATTACK);
    const healer = c => c.getActiveBodyparts(HEAL);
    const threat = c => ranged(c) >= 3 && healer(c) >= 1;
    const group = creeps.filter(c=>!c.spawning&&threat(c));
    // No private enemy Memory: use only currently visible spawn state or
    // active bodies. In a neutral corridor, assembly is the first evidence.
    const hostileSpawnType = typeof FIND_HOSTILE_SPAWNS !== "undefined" ? FIND_HOSTILE_SPAWNS : null;
    const spawns = (hostileSpawnType === null
        ? (typeof FIND_HOSTILE_STRUCTURES !== "undefined" ? room.find(FIND_HOSTILE_STRUCTURES).filter(s=>s.structureType==="spawn") : [])
        : room.find(hostileSpawnType)).filter(s=>{
            const name=s.spawning?.name;
            return s.spawning && player(s) && (/^hydralisk(?:_|\b)/i.test(name || "")
                || creeps.some(c=>c.name===name&&c.spawning&&threat(c)));
        });
    const assembled=group.some((c,i)=>group.slice(i+1).some(d=>owner(c)===owner(d)&&garrisonRange(c,d)<=5));
    const preparing = !!spawns.length || creeps.some(c=>c.spawning&&threat(c)) || assembled;
    return mem.garrisonScout = {tick:Game.time,hydralisk:group.length>0,preparing,assembled,
        spawns:spawns.map(s=>[s.spawning.name,s.spawning.remainingTime]),
        enemies:creeps.slice(0,12).map(c=>({name:c.name,owner:owner(c),x:c.pos?.x,y:c.pos?.y,
            attack:c.getActiveBodyparts(ATTACK),ranged:ranged(c),heal:healer(c)}))};
}

// The first attacker may land several tiles away from its medic. A
// confirmed firing position beside the return portal is different from
// a distant hostile in the same highway. Unknown vision is not a clear.
function garrisonPortalCamp(cfg) {
    const route=garrisonLandmarks(cfg);
    const room=route && Game.rooms[route.landingRoom];
    if (!room?.find) return;
    const portals=room.find(FIND_STRUCTURES).filter(s=>s.structureType==="portal"
        && s.destination?.shard===cfg.originShard && s.destination.room===route.path[0].roomName);
    if (!portals.length) return false;
    // A quartet arrives sequentially and scatters. Two attackers can
    // close from beyond the immediate ring before both medics regroup.
    // Count each portal separately and leave distant solo traffic alone.
    const armed=garrisonHostiles(room).filter(c=>!c.spawning && garrisonArmed(c));
    return portals.some(p=>{
        let nearby=0;
        for (const c of armed) {
            const d=garrisonRange(c,p);
            if (d<=5 || (d<=10 && ++nearby>=2)) return true;
        }
        return false;
    });
}

// A one-pair patrol can stage while the destination observer watches.
// A gap in vision never advances the safe interval.
function portalGuardReady(api,name) {
    const cfg=api.config(name),room=Game.rooms[name];
    if(!cfg || !portalPost(cfg) || !guardRoom(room,cfg))return false;
    const status=api.keeperStatus(room);
    return !!status?.ready && status.members?.length===2 && status.members.every(n=>
        Game.creeps[n]?.ticksToLive>180 && garrisonRange(Game.creeps[n],cfg.portalPost)<=3);
}
function pairPortalWindow(cfg) {
    const route=garrisonLandmarks(cfg), room=route && Game.rooms[route.landingRoom];
    const state=cfg.portalWindow ||= {};
    const portals=room?.find(FIND_STRUCTURES).filter(p=>p.structureType==="portal"
        && p.destination?.shard===cfg.originShard && p.destination.room===route.path[0].roomName);
    if (room && !room.controller?.owner && portals?.length) {
        const near=garrisonHostiles(room).filter(e=>!e.spawning && garrisonArmed(e)
            && portals.some(p=>garrisonRange(p,e)<=10));
        const weak=near.length===1 && !near[0].getActiveBodyparts(ATTACK)
            && garrisonPower(near[0],RANGED_ATTACK,"rangedAttack",10)<=240;
        if ((near.length && !weak) || room.find(FIND_HOSTILE_POWER_CREEPS).length) {
            delete state.since;
        } else if (state.since==null || Game.time-state.seen>12) state.since=Game.time;
        state.seen=Game.time;
    }
    return state.since!=null && Game.time-state.seen<=10 && Game.time-state.since>=100;
}

function garrisonLandingClear(room) {
    return !room.controller?.owner && !garrisonHostiles(room).some(garrisonArmed)
        && !room.find(FIND_HOSTILE_POWER_CREEPS).length
        && !room.find(FIND_HOSTILE_STRUCTURES,{filter:s=>s.structureType===STRUCTURE_TOWER}).length;
}

function garrisonCorridorAuthorized(roomName,task) {
    const order=Memory[GARRISON_MEMORY_KEY]?.[task.roomName]?.corridorDefense;
    return Game.shard.name===task.targetShard&&order?.roomName===roomName
        &&Number.isInteger(order.wave)&&order.wave===task.wave&&task.cohort!=="defense";
}

// Only fully boosted melee columns can take an alternate crossing.
// Keep the civilian route closed until the armed camp actually clears.
function originGuardLane(room,task) {
    return gateColumn(task) && task.originShard===Game.shard.name &&
        task.originRoute?.includes(room?.name) && room.name!==task.homeRoom && !room.controller?.owner &&
        !room.find(FIND_HOSTILE_POWER_CREEPS).length &&
        !room.find(FIND_HOSTILE_STRUCTURES,{filter:s=>s.structureType===STRUCTURE_TOWER || s.structureType==="invaderCore"}).length;
}

function guardBypass(room,next,task,front) {
    const dest=Game.rooms[next];
    const origin=dest && originGuardLane(dest,task);
    if (!dest || dest.controller?.owner || !gateColumn(task)
        || !origin && (Game.shard.name!==task.targetShard || !task.landingRoute?.includes(next)) || next===task.roomName
        || dest.find(FIND_HOSTILE_POWER_CREEPS).length
        || dest.find(FIND_HOSTILE_STRUCTURES,{filter:s=>s.structureType===STRUCTURE_TOWER}).length) return;
    const enemies=garrisonHostiles(dest).filter(garrisonArmed);
    if (!enemies.length) return;
    const dir=Game.map.findExit(room.name,next);
    if (!(dir>0)) return;
    const terrain=dest.getTerrain();
    const exits=room.find(dir).filter(exit=>{
        const p=garrisonEntryTile(exit);
        if (!p || enemies.some(c=>garrisonRange(c,p)<9)) return false;
        const x=Math.min(48,Math.max(1,p.x)), y=Math.min(48,Math.max(1,p.y));
        return !(terrain.get(x,y)&TERRAIN_MASK_WALL);
    });
    const order=front.memory.tasks.find(t=>t.taskName==="crossShardGarrison");
    const last=order?.bypassExit;
    const cached=last?.room===room.name && Game.time-last.tick<12 && exits.find(p=>p.x===last.x&&p.y===last.y);
    if (cached) return cached;
    const exit=exits.length ? front.pos.findClosestByPath(exits,{ignoreCreeps:true,maxRooms:1}) : undefined;
    if (exit && order) order.bypassExit={room:room.name,x:exit.x,y:exit.y,tick:Game.time};
    return exit;
}

function garrisonCanAdvance(next, task, arrived) {
    if(next===task.roomName)return true; // The owned room may need active defense.
    const room=Game.rooms[next];
    if(arrived&&garrisonCorridorAuthorized(next,task))return !room?.controller?.owner;
    if(arrived)return !!room&&(room._garrisonRouteClear??=garrisonLandingClear(room));
    return !room||(!room.controller?.owner||room.controller.my)&&!garrisonHostiles(room).some(garrisonArmed);
}

function garrisonLandmarks(cfg) {
    const exit = cfg.path?.path?.[0];
    if (cfg.path?.path?.length !== 1 || !exit || exit.shard !== cfg.originShard) return;
    // Inter-shard arrival is somewhere in the destination room, not on
    // the paired return portal. Only the room name is pinned here.
    const landingRoom=cfg.landingRoom||exit.roomName;
    const route=cfg.landingRoute||(cfg.roomName==="W31N51"?["W30N50","W30N51","W31N51"]:[landingRoom,cfg.roomName]);
    if (!Array.isArray(route)||route[0]!==landingRoom||route.at(-1)!==cfg.roomName) return;
    const originRoute=cfg.originRoute||(cfg.roomName==="W31N51"?GARRISON_W31_ORIGIN_ROUTE:[cfg.spawnRoom,exit.roomName]);
    if(!Array.isArray(originRoute)||originRoute[0]!==cfg.spawnRoom||originRoute.at(-1)!==exit.roomName)return;
    return {path:cfg.path.path,landingRoom,route,originRoute};
}

// Two adjacent columns can exchange front tiles forever while each
// medic waits behind the other front. In a safe transit room, advance
// the compact group as one chain until the pairs separate cleanly.
function advanceGateChain(room, wave, exit) {
    if (wave.length!==4 || wave.some(c=>c.room!==room || c.fatigue || c.pos.isBorder()
        || c.hits!==c.hitsMax || garrisonRange(c,exit)<=1)) return false;
    const fronts=[wave[0],wave[2]];
    if (garrisonRange(...fronts)>1 || garrisonRange(wave[0],wave[1])<=1
        && garrisonRange(wave[2],wave[3])<=1) return false;
    if (garrisonHostiles(room).some(h=>garrisonArmed(h)&&wave.some(c=>garrisonRange(c,h)<=12))) return false;
    const chain=(path,rest)=>{
        if (!rest.length) return path;
        for (const c of rest) if (garrisonRange(path.at(-1),c)===1) {
            const order=chain([...path,c],rest.filter(o=>o!==c));
            if (order) return order;
        }
    };
    fronts.sort((a,b)=>garrisonRange(a,exit)-garrisonRange(b,exit));
    for (const front of fronts) {
        const order=chain([front],wave.filter(o=>o!==front));
        if (!order) continue;
        const step=front.pos.findPathTo(exit,{range:0,maxRooms:1,maxOps:600,ignoreCreeps:false,
            costCallback:(n,m)=>avoidPortalTiles(room,n,m)})[0];
        if (!step || wave.some(c=>garrisonRange(c,step)===0) || step.x===0 || step.y===0
            || step.x===49 || step.y===49) continue;
        for (let i=0;i<4;i++) {
            const c=order[i], p=i ? order[i-1].pos : step;
            c._gateChainTick=Game.time;
            c.move(c.pos.getDirectionTo(p.x,p.y));
        }
        return true;
    }
    return false;
}

function garrisonTravel(creep,nextRoom,chosen) {
    const exit = Game.map.findExit(creep.room.name,nextRoom);
    if (exit < 0) return;
    const border = chosen ? new RoomPosition(chosen.x,chosen.y,creep.room.name) : creep.pos.findClosestByRange(exit);
    if (!border) return;
    if (creep.pos.isEqualTo(border)) creep.move(exit);
    else creep.moveTo(border,{range:0,maxRooms:1,reusePath:8,maxOps:1200,costCallback:(name,matrix)=>{
        if(name!==creep.room.name)return matrix;
        for(const obj of creep.room.find(FIND_STRUCTURES,{filter:s=>s.structureType==="portal"}))
            matrix.set(obj.pos.x,obj.pos.y,255);
        return matrix;
    }});
}

function garrisonPivot(crew) {
    if(crew.length!==4||!crew.every(c=>c.room.name===crew[0].room.name))return;
    const x=Math.min(...crew.map(c=>c.pos.x)),y=Math.min(...crew.map(c=>c.pos.y));
    if(new Set(crew.map(c=>c.pos.x*50+c.pos.y)).size!==4
        ||crew.some(c=>c.pos.x>x+1||c.pos.y>y+1))return;
    return new RoomPosition(x,y,crew[0].room.name);
}

function garrisonBlocks(room,crew) {
    const closed=new Set(),own=new Set(crew.map(c=>c.id||c.name));
    for(const s of room.find(FIND_STRUCTURES))if(s.structureType==="portal"||OBSTACLE_OBJECT_TYPES.includes(s.structureType)
        ||(s.structureType==="rampart"&&!s.my&&!s.isPublic))closed.add(s.pos.x*50+s.pos.y);
    for(const c of room.find(FIND_CREEPS))if(!own.has(c.id||c.name))closed.add(c.pos.x*50+c.pos.y);
    return closed;
}

function garrisonOwnedCover(room) {
    return room._garrisonOwnedCover ??= new Map(room.find(FIND_STRUCTURES)
        .filter(s=>s.structureType==="rampart"&&s.my&&s.hits>0)
        .map(s=>[s.pos.x*50+s.pos.y,s]));
}

function garrisonHealthyCover(cover,cell) {
    const ramp=cover?.get(cell);
    return !!ramp&&!ramp.isPublic&&ramp.hits>=100000;
}

function garrisonRawAfterCover(pos, hostiles, cover) {
    const ramp=cover?.get(pos.x*50+pos.y);
    const raw=garrisonIncoming(pos,hostiles);
    if(!ramp||!raw)return raw;
    // The rampart receives the attack before the creep's TOUGH. Allow for
    // later hits of the same volley if dismantling consumes the cover first.
    const dismantle=hostiles.reduce((n,h)=>garrisonRange(h,pos)<=1?n+
        Math.max(0,garrisonPower(h,WORK,"dismantle",50)-garrisonPower(h,ATTACK,"attack",30)):n,0);
    return Math.max(0,raw-Math.max(0,ramp.hits-dismantle));
}

function garrisonIncomingOn(creep, pos, hostiles, cover) {
    return garrisonDamageAfterTough(creep,garrisonRawAfterCover(pos,hostiles,cover));
}

function garrisonPlanHealing(crew,incoming,canShoot=new Set()) {
    const projected=new Map(crew.map(c=>[c.name,c.hitsMax-c.hits+incoming.get(c.name)]));
    const heal=new Map();
    const medics=crew.filter(c=>c.getActiveBodyparts(HEAL)>0).sort((a,b)=>
        garrisonPower(b,HEAL,"heal",12)-garrisonPower(a,HEAL,"heal",12)
        ||a.getActiveBodyparts(RANGED_ATTACK)-b.getActiveBodyparts(RANGED_ATTACK)
        ||a.name.localeCompare(b.name));
    for(const [i,medic] of medics.entries()){
        let best;
        for(const c of crew){
            const distance=garrisonRange(medic,c),loss=projected.get(c.name);
            if(distance>3||loss<=0)continue;
            const direct=distance<=1,amount=garrisonPower(medic,HEAL,direct?"heal":"rangedHeal",direct?12:4);
            const left=c.hitsMax-loss;
            // Direct healing can coexist with fire. A ranged heal takes the
            // ranged intent, so spend it instead of a shot only on a rescue.
            if(!direct&&canShoot.has(medic.name)&&left>=c.hitsMax*0.45)continue;
            // Distinguish a rescue from a target beyond the remaining
            // in-range healing budget. Keep stacking when this can save it.
            const reserve=left<=0?medics.slice(i+1).reduce((total,other)=>{
                const d=garrisonRange(other,c);
                return total+(d<=3?garrisonPower(other,HEAL,d<=1?"heal":"rangedHeal",d<=1?12:4):0);
            },0):0;
            const tier=left<=0?(left+amount+reserve>0?3:0):left<c.hitsMax*0.45?2:1;
            const score=Math.min(amount,loss)-Math.max(0,left)/4;
            if(!best||tier>best.tier||tier===best.tier&&score>best.score)
                best={patient:c,direct,amount,tier,score};
        }
        if(!best)continue;
        const {patient,direct,amount}=best;
        heal.set(medic.name,{patient,direct});
        // Re-rank after every decision; a topped-up patient no longer claims
        // another heal when someone else is dying.
        projected.set(patient.name,projected.get(patient.name)-amount);
    }
    return {projected,heal};
}

function garrisonSquareLegal(room, x,y,closed,terrain) {
    return x>=1&&y>=1&&x<48&&y<48&&GARRISON_OFFSETS.slice(0,4).every(([dx,dy])=>
        terrain.get(x+dx,y+dy)!==TERRAIN_MASK_WALL&&!closed.has((x+dx)*50+y+dy));
}

// Single-file transit ends at the room edge, not at a post behind the
// enemy. Reform nearby before sending the square into the contested sector.
function garrisonW31EntryMuster(room,slots,crew,hostiles) {
    const closed=garrisonBlocks(room,crew),terrain=Game.map.getRoomTerrain(room.name);
    const cx=Math.round(crew.reduce((sum,c)=>sum+c.pos.x,0)/crew.length);
    const cy=Math.round(crew.reduce((sum,c)=>sum+c.pos.y,0)/crew.length);
    let best,score=Infinity;
    for(let x=cx-4;x<=cx+4;x++)for(let y=cy-4;y<=cy+4;y++){
        if(!garrisonSquareLegal(room,x,y,closed,terrain))continue;
        const posts=GARRISON_OFFSETS.slice(0,4).map(([dx,dy])=>({x:x+dx,y:y+dy,roomName:room.name}));
        if(posts.some(pos=>w31Interior(room,pos)))continue;
        // Avoid rally positions inside the enemy volley rather than
        // making the leading member cross the front line on its own.
        const cost=posts.reduce((sum,p,i)=>slots[i]?sum+garrisonRange(p,slots[i].pos)*30
            +garrisonIncomingOn(slots[i],p,hostiles,null):sum,0);
        if(cost<score){best=posts;score=cost;}
    }
    return best?.map(p=>new RoomPosition(p.x,p.y,room.name))||[];
}

function garrisonW31FiringPosts(room,crew,hostiles,cover,pressInside=false,threats=hostiles) {
    if(!pressInside&&!cover.size)return [];
    const terrain=Game.map.getRoomTerrain(room.name),closed=garrisonBlocks(room,crew);
    const pivot=garrisonPivot(crew);
    const weapons=crew.map(garrisonWeapon);
    const offsets=pivot?crew.map(c=>[c.pos.x-pivot.x,c.pos.y-pivot.y]):GARRISON_OFFSETS.slice(0,4);
    const origins=new Set();
    if(pressInside){
        const z=GARRISON_W31_ZONE;
        for(let x=z.minX;x<z.maxX;x++)for(let y=z.minY;y<z.maxY;y++){
            if(hostiles.some(h=>h.pos.x>=x-3&&h.pos.x<=x+4&&h.pos.y>=y-3&&h.pos.y<=y+4))origins.add(x*50+y);
        }
    }else for(const cell of cover.keys()){
        if(!garrisonHealthyCover(cover,cell))continue;
        const x=Math.floor(cell/50), y=cell%50;
        for(const [dx,dy] of GARRISON_OFFSETS.slice(0,4))
            if(x-dx>=1&&y-dy>=1)origins.add((x-dx)*50+y-dy);
    }
    let best,score=-Infinity;
    for(const cell of origins) {
        const x=Math.floor(cell/50),y=cell%50;
        if(!garrisonSquareLegal(room,x,y,closed,terrain))continue;
        const posts=offsets.map(([dx,dy])=>({x:x+dx,y:y+dy,roomName:room.name}));
        if(posts.some(p=>!w31Interior(room,p)||garrisonRange(p,room.controller)<=2))continue;
        const shots=posts.reduce((sum,p,i)=>sum+Math.max(0,...hostiles.map(h=>
            garrisonFirepower(weapons[i],garrisonRange(p,h)))),0);
        if(!shots)continue;
        const sheltered=posts.reduce((sum,p,i)=>sum+(garrisonHealthyCover(cover,p.x*50+p.y)?(i%2===0?2:1):0),0);
        const distance=Math.max(...posts.map((p,i)=>garrisonRange(p,crew[i].pos)));
        // Inside the base, range on intruders matters more than an idle
        // shelter. Keep covering tiles where they don't cost firing lanes.
        if(pressInside&&posts.some((p,i)=>garrisonIncomingOn(crew[i],p,threats,cover)>crew[i].hits*0.35))continue;
        const value=pressInside?shots*3+sheltered*20-distance*35:sheltered*500+shots-distance*20;
        if(value>score){
            // Keep slot zero as the top-left navigation goal even if the
            // live square is rotated; the cover score uses live offsets.
            best=GARRISON_OFFSETS.slice(0,4).map(([dx,dy])=>({x:x+dx,y:y+dy}));
            score=value;
        }
    }
    return best?.map(p=>new RoomPosition(p.x,p.y,room.name))||[];
}

const garrisonReformRetreat = Object.create(null);
const garrisonCell = p => p.x*50+p.y;

function garrisonProtectedReform(room,slots,hostiles,cover,innerPosts,wave,underFire=false) {
    const crew=slots.filter(Boolean);
    const held=slots.map(c=>c&&garrisonHealthyCover(cover,garrisonCell(c.pos))?c.pos:null);
    const first=held.find(Boolean);
    const previous=garrisonReformRetreat[room.name];
    const continuing=!!previous&&previous.wave===wave&&previous.until>=Game.time;
    if(!first&&!continuing&&!underFire)return;
    const occupied=new Set(crew.map(c=>garrisonCell(c.pos)));
    const blocked=garrisonBlocks(room,crew),terrain=Game.map.getRoomTerrain(room.name);
    const cache=slots.map(()=>new Map());
    const damage=slots.map(()=>new Map());
    const rawDamage=new Map();
    const risk=(i,p)=>{
        const k=garrisonCell(p), values=damage[i];
        if(!rawDamage.has(k))rawDamage.set(k,garrisonRawAfterCover(p,hostiles,cover));
        if(!values.has(k))values.set(k,garrisonDamageAfterTough(slots[i],rawDamage.get(k)));
        return values.get(k);
    };
    const path=(i,post)=>{
        const creep=slots[i], start=creep.pos, k=garrisonCell(post), paths=cache[i];
        if(paths.has(k))return paths.get(k);
        const result=()=>{
            const ceiling=creep.hits*0.85;
            if(garrisonCell(start)===k)return risk(i,post)<ceiling?[]:undefined;
            if(creep.getActiveBodyparts(MOVE)<=0||!start.findPathTo||occupied.has(k)
                ||garrisonRange(start,post)>12)return;
            const route=start.findPathTo(new RoomPosition(post.x,post.y,room.name),{
                range:0,maxRooms:1,maxOps:350,ignoreCreeps:false,
                costCallback:(name,matrix)=>{
                    if(name!==room.name)return false;
                    if(w31Interior(room,start))matrix=w31InteriorPath(room,matrix);
                    // Price danger in the local square around this short
                    // route; reject the actual route below as a final guard.
                    for(let x=Math.max(1,Math.min(start.x,post.x)-2);x<=Math.min(48,Math.max(start.x,post.x)+2);x++)
                        for(let y=Math.max(1,Math.min(start.y,post.y)-2);y<=Math.min(48,Math.max(start.y,post.y)+2);y++){
                            const p={x,y}, key=garrisonCell(p);
                            if(key===garrisonCell(start))continue;
                            const cost=matrix.get(x,y), incoming=risk(i,p);
                            if(cost===255)continue;
                            if(blocked.has(key)||occupied.has(key)||incoming>=ceiling)matrix.set(x,y,255);
                            else if(incoming)matrix.set(x,y,Math.min(254,Math.max(cost,2)+Math.ceil(incoming/25)));
                        }
                    return matrix;
                }
            })||[];
            if(!route.length||route.length>12||garrisonCell(route.at(-1))!==k)return;
            let prior=start,loss=0;
            for(const p of route) {
                const cell=garrisonCell(p);
                if(garrisonRange(prior,p)!==1||blocked.has(cell)||occupied.has(cell)
                    ||terrain.get(p.x,p.y)===TERRAIN_MASK_WALL
                    ||w31Interior(room,prior)&&!w31Interior(room,p))return;
                loss+=risk(i,p);
                if(loss>=ceiling)return;
                prior=p;
            }
            return route;
        };
        const value=result();
        paths.set(k,value);
        return value;
    };
    const routePlan=(posts,mode)=>{
        const steps=new Map(),reserved=new Set();
        if(mode==="retreat"&&crew.some(c=>c.fatigue))return;
        for(let i=0;i<slots.length;i++){
            const c=slots[i],post=posts[i];
            if(!c)continue;
            if(!post)return;
            const route=path(i,post), p=route?.[0];
            if(!route||p&&reserved.has(garrisonCell(p)))return;
            if(p){reserved.add(garrisonCell(p));if(!c.fatigue)steps.set(c.name,p);}
        }
        return {mode,steps};
    };
    if(continuing){
        const plan=routePlan(previous.posts,"retreat");
        if(plan)return plan;
        // A new obstacle/enemy can invalidate all steps. Do not continue
        // the retreat independently or leave a covered member behind.
        return {mode:"hold",steps:new Map()};
    }

    const choices=[];
    const local=first?GARRISON_OFFSETS.slice(0,4).map(([dx,dy])=>[first.x-dx,first.y-dy]):[];
    if(!first){
        const x=Math.round(crew.reduce((n,c)=>n+c.pos.x,0)/crew.length);
        const y=Math.round(crew.reduce((n,c)=>n+c.pos.y,0)/crew.length);
        for(let a=x-2;a<=x+1;a++)for(let b=y-2;b<=y+1;b++)local.push([a,b]);
    }
    const outside=crew.every(c=>!w31Interior(room,c.pos));
    for(const [x,y] of local){
        if(!garrisonSquareLegal(room,x,y,blocked,terrain))continue;
        const cells=GARRISON_OFFSETS.slice(0,4).map(([a,b])=>({x:x+a,y:y+b,roomName:room.name}));
        if(cells.some(p=>w31Interior(room,p)===outside)||held.some(p=>p&&!cells.some(q=>garrisonCell(p)===garrisonCell(q))))continue;
        const taken=new Set(held.filter(Boolean).map(garrisonCell));
        const options=Array.from(held);
        const assign=(i,score)=>{
            if(i===slots.length){choices.push({posts:options.slice(),score,pivot:x*50+y});return;}
            if(!slots[i]||held[i]){assign(i+1,score);return;}
            for(const p of cells){
                const key=garrisonCell(p);
                if(taken.has(key)||occupied.has(key)&&key!==garrisonCell(slots[i].pos))continue;
                taken.add(key);options[i]=p;
                assign(i+1,score+garrisonRange(slots[i].pos,p)*30+risk(i,p)-(garrisonHealthyCover(cover,key)?60:0));
                taken.delete(key);
            }
        };
        assign(0,0);
    }
    choices.sort((a,b)=>a.score-b.score);
    const tried=new Map();
    let attempts=0;
    for(const {posts,pivot} of choices){
        if(!first){
            const count=tried.get(pivot)||0;
            if(count>=2)continue;
            if(attempts++>=12)break;
            tried.set(pivot,count+1);
        }
        const plan=routePlan(posts,"regroup");
        if(plan)return plan;
    }
    const retreat=routePlan(innerPosts,"retreat");
    if(retreat&&retreat.steps.size){
        garrisonReformRetreat[room.name]={wave,posts:innerPosts,until:Game.time+12};
        return retreat;
    }
    return {mode:"hold",steps:new Map()};
}
/**
 * Walk one room forward when the wave is split across a travel route.
 *
 * `garrisonMuster` only ever regroups members **inside** one room, so a wave
 * that lost `roomExit` (or whose trailing pair never got it) deadlocks:
 * the forward half waits for four at its muster post, the trailing half waits
 * for four at its own, and nobody walks the single room between them. Both
 * halves then age out on the spot (2026-11-28 live: wave 84534470 = slots 0/2
 * parked at W31N56 (41,47) and slots 1/3 at W31N55 (2,15), zero movement for
 * 1,300+ ticks, 136 ticks to live, `cfg.wave` unchanged so `ensure()` sees a
 * fully covered roster and never refreshes).
 *
 * Only a subset that is **behind** someone already on the route moves, and
 * only into a room `garrisonCanAdvance` calls clear — a squad that has never
 * left home still may not start the route on its own (test 11), and an armed
 * room still stops the walk one border short instead of feeding creeps in.
 */
function garrisonRejoinStep(creep,task,crew,arrived) {
    // The same deadlock exists on the landing leg, one shard later: the three
    // who crossed the border hold the muster post waiting for four while the
    // laggard holds its own post a room back (2026-11-28 live: wave 84542970
    // slots 0/1/2 at W30N51 (12,47)+, slot 3 alone at W30N50 (16,3), zero
    // movement for ~900 ticks). Muster never crosses a border, so the landing
    // route needs the identical one-room step.
    if(Game.shard.name!==(arrived?task.targetShard:task.originShard))return false;
    const route=arrived?task.landingRoute:task.originRoute;
    if(!Array.isArray(route))return false;
    const index=route.indexOf(creep.room.name);
    if(index<0)return false;
    const ahead=crew.some(c=>c!==creep&&!c.spawning&&c.room.name!==creep.room.name
        &&route.indexOf(c.room.name)>index);
    if(!ahead)return false;
    const next=route[index+1];
    if(!next)return false;
    // On the origin leg only the full crew may cross, and only through the
    // portal; the target room is reached as a complete wave.
    if(!arrived&&next===task.roomName && next!==task.portalPath?.[0]?.roomName)return false;
    if(!garrisonCanAdvance(next,task,arrived)){
        // If a split pair loses roomExit, rejoin at the partner's actual
        // crossing instead of waiting for a distant hostile to disappear.
        const dest=Game.rooms[next],partner=crew.find(c=>c.room===dest);
        // A2H2 moves as two pairs. A broad bypass can cross before the
        // leader writes roomExit. Keep the same checks for either column.
        const landingLane=arrived && gateColumn(task) && next!==task.roomName
            && dest && !dest.controller?.owner && !dest.find(FIND_HOSTILE_POWER_CREEPS).length
            && !dest.find(FIND_HOSTILE_STRUCTURES,{filter:s=>s.structureType===STRUCTURE_TOWER
                || s.structureType==="invaderCore"}).length;
        if(!partner || !(arrived ? landingLane : originGuardLane(dest,task)) || crew.length!==2 ||
            !crew.every(c=>garrisonBodyReady(c,c.memory.tasks.find(t=>t.taskName==="crossShardGarrison")?.slot))) return false;
        const dir=Game.map.findExit(creep.room.name,next);
        const exits=dir>0 && creep.room.find(dir).filter(p=>{
            const q=garrisonEntryTile(p);
            return q && garrisonRange(q,partner)<=(arrived?2:4) &&
                !garrisonHostiles(dest).some(e=>garrisonArmed(e) && garrisonRange(e,q)<=(arrived?6:4));
        });
        if(!exits?.length)return false;
        exits.sort((a,b)=>garrisonRange(a,creep)-garrisonRange(b,creep));
        // Two columns can reach the same alternative gate in the same tick.
        // Keep their trailing medics from competing for one border tile.
        if(task.gateColumn) {
            const claimed=creep.room._guardRejoinExits ||= new Set();
            const chosen=exits.find(p=>!claimed.has(p.x*50+p.y));
            if(!chosen)return false;
            claimed.add(chosen.x*50+chosen.y);
            garrisonTravel(creep,next,chosen);
            return true;
        }
        garrisonTravel(creep,next,exits[0]);
        return true;
    }
    const gate=arrived?undefined:GARRISON_W31_GATES[creep.room.name];
    garrisonTravel(creep,next,gate?{x:gate.x,y:gate.y}:undefined);
    return true;
}

function garrisonMuster(creep,task,crew,baseOverride) {
    // Assembling at home or after a split crossing is the only independent
    // movement in an ordinary room. No member leaves it until the square is complete.
    const room=creep.room,key=room.name+":"+task.roomName+":"+task.wave+(baseOverride?":handover":"");
    let p=garrisonMusterCache[key];
    if(!p||Game.time-p.tick>30){
        const preferred=task.roomName==="W31N51"&&Game.shard.name===task.originShard&&GARRISON_W31_MUSTER[room.name];
        const base=baseOverride||preferred||(task.roomExit?.to===room.name&&task.roomExit.landing)
            ||(room.name===task.homeRoom && room.spawn?.[0]?.pos)||creep.pos;
        const terrain=Game.map.getRoomTerrain(room.name),closed=garrisonBlocks(room,crew);
        let best,rank=Infinity;
        for(let x=base.x-5;x<=base.x+5;x++)for(let y=base.y-5;y<=base.y+5;y++){
            if(!garrisonSquareLegal(room,x,y,closed,terrain))continue;
            if(!GARRISON_OFFSETS.every(([a,b])=>w31Interior(room,{x:x+a,y:y+b})))continue;
            const r=garrisonRange({x,y},base);
            if(r<rank){rank=r;best={x,y,tick:Game.time};}
        }
        p=best;
        if(p)garrisonMusterCache[key]=p;
    }
    const slot=GARRISON_OFFSETS[task.slot];
    if(!p||!slot)return false;
    const post=new RoomPosition(p.x+slot[0],p.y+slot[1],room.name);
    if(creep.pos.isEqualTo(post))return true;
    const rc=garrisonStepToPost(creep,post);
    return typeof ERR_NO_PATH==="undefined"||rc!==ERR_NO_PATH;
}

function garrisonCorridorColumn(creep,task,crew,next,gate) {
    if(!next||!garrisonCanAdvance(next,task,true)||crew.some(c=>c.fatigue))return;
    const room=creep.room, dir=Game.map.findExit(room.name,next);
    if(dir<0)return;
    const exit=gate?room.find(dir).find(p=>p.x===gate.x&&p.y===gate.y):crew[0].pos.findClosestByRange(dir);
    if(!exit)return;
    const order=crew.slice().sort((a,b)=>garrisonRange(a,exit)-garrisonRange(b,exit)||a.name.localeCompare(b.name));
    const connected=order.every((c,i)=>i===0||garrisonRange(c,order[i-1])<=1), index=order.indexOf(creep);
    if(connected&&garrisonRange(order[0],exit)===0){
        const landing={x:exit.x,y:exit.y};
        if(dir===LEFT)landing.x=49;else if(dir===RIGHT)landing.x=0;
        else if(dir===TOP)landing.y=49;else landing.y=0;
        const crossing={from:room.name,to:next,exit:{x:exit.x,y:exit.y},landing};
        for(const c of crew)global.CrossShardGarrison.spec(c).roomExit=crossing;
        return garrisonTravel(creep,next,exit);
    }
    if(index===0){if(connected)creep.moveTo(exit,{maxRooms:1,range:0,reusePath:3});return;}
    const prev=order[index-1];
    if(connected||garrisonRange(creep,prev)>1)creep.moveTo(prev.pos,{maxRooms:1,range:connected?0:1,reusePath:2});
}

function garrisonMoveSquare(crew,direction,key) {
    if(!direction||crew.some(c=>c.fatigue||c.getActiveBodyparts(MOVE)<=0))return false;
    const step=[[0,0],[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1]][direction];
    if(!step||crew.some(c=>w31Interior(c.room,c.pos)&&!w31Interior(c.room,{x:c.pos.x+step[0],y:c.pos.y+step[1]})))return false;
    const moves=Game._garrisonMoveIssued||(Game._garrisonMoveIssued={});
    if(moves[key])return false;
    moves[key]=true;
    const war=global.WarTeamCore?.action;
    if(!war?.team4checkSquarePos({ _creeps:crew }))return false;
    const moved=war.moveByDirection({_creeps:crew,_direction:direction});
    if(moved)crew[0].room._garrisonSquareTick=Game.time;
    return moved;
}

function garrisonIngressGoals(room,crew,closed,terrain) {
    const z=GARRISON_W31_ZONE, goals=[];
    const threats=garrisonHostiles(room).filter(garrisonArmed).map(c=>({pos:c.pos,
        range:c.getActiveBodyparts(RANGED_ATTACK)>0?3:1}));
    for(let x=z.minX;x<z.maxX;x++)for(let y=z.minY;y<z.maxY;y++){
        if(!garrisonSquareLegal(room,x,y,closed,terrain))continue;
        if(threats.some(h=>h.pos.x>=x-h.range&&h.pos.x<=x+1+h.range
            &&h.pos.y>=y-h.range&&h.pos.y<=y+1+h.range))continue;
        goals.push({pos:new RoomPosition(x,y,room.name),range:0});
    }
    return goals;
}

function garrisonContactGoals(room,crew,closed,terrain) {
    // Last resort when no post is reachable: walk into range of a hostile and
    // shoot it. A creep standing in the way is a target, not a wall. Prefer a
    // target no enemy healer can reach, then any harmless one, so the volley
    // actually kills something instead of feeding the enemy transfusers.
    const hostiles=garrisonHostiles(room).filter(c=>!c.spawning);
    if(!hostiles.length)return [];
    const healers=hostiles.filter(c=>c.getActiveBodyparts(HEAL)>0);
    const exposed=c=>!healers.some(h=>garrisonRange(h,c)<=3);
    const harmless=hostiles.filter(c=>!garrisonArmed(c));
    const pool=harmless.filter(exposed);
    // Cheapest kill first: a target that dies this tick is worth more than a
    // nearer one that survives the volley.
    const order=(a,b)=>a.hits-b.hits||String(a.id||a.name).localeCompare(String(b.id||b.name));
    return (pool.length?pool.slice().sort(order):harmless.length?harmless:hostiles)
        .map(c=>({pos:c.pos,range:3}));
}

// Lone surviving medic (partner died): never sit idle. Stay alive, cross-heal
// wounded/exposed friendly fighters, follow the squad from range 1, or kite
// away if no friendly fighters remain in the room.
function assistSquadAsHealer(healer, room) {
    if (!healer || !room || !healer.getActiveBodyparts?.(HEAL)) return false;
    const isCombat = c => c && c !== healer && !c.spawning && (
        c.getActiveBodyparts?.(ATTACK) > 0 || c.getActiveBodyparts?.(RANGED_ATTACK) > 0
        || (c.memory?.tasks || []).some(t => t?.taskName === "crossShardGarrison" || t?.taskName === "raL1"));
    const allMy = typeof room.find === "function" && typeof FIND_MY_CREEPS !== "undefined"
        ? (room.find(FIND_MY_CREEPS) || []) : [];
    const allies = allMy.filter(isCombat);
    const hostiles = typeof garrisonHostiles === "function" ? garrisonHostiles(room).filter(c => !c.spawning) : [];
    const armed = hostiles.filter(c => c.getActiveBodyparts?.(ATTACK) > 0 || c.getActiveBodyparts?.(RANGED_ATTACK) > 0);
    const hurtAllies = allies.filter(c => c.hits < c.hitsMax)
        .sort((a, b) => a.hits / (a.hitsMax || 1) - b.hits / (b.hitsMax || 1) || garrisonRange(healer, a) - garrisonRange(healer, b));
    const exposed = allies.filter(c => armed.some(e => garrisonRange(c, e) <= 2))
        .sort((a, b) => a.hits / (a.hitsMax || 1) - b.hits / (b.hitsMax || 1) || garrisonRange(healer, a) - garrisonRange(healer, b));

    let healed = false;
    if (healer.hits < healer.hitsMax * 0.65) {
        healer.heal(healer);
        healed = true;
    } else {
        const p1 = hurtAllies.find(c => garrisonRange(healer, c) <= 1) || exposed.find(c => garrisonRange(healer, c) <= 1);
        const p3 = hurtAllies.find(c => garrisonRange(healer, c) <= 3);
        const adjAlly = allies.find(c => garrisonRange(healer, c) <= 1);
        if (p1) { healer.heal(p1); healed = true; }
        else if (healer.hits < healer.hitsMax) { healer.heal(healer); healed = true; }
        else if (p3) { healer.rangedHeal(p3); healed = true; }
        else if (adjAlly) { healer.heal(adjAlly); healed = true; }
        else { healer.heal(healer); healed = true; }
    }

    if (!healer.fatigue) {
        const anchor = hurtAllies[0] || exposed[0] || allies.slice().sort((a, b) => garrisonRange(healer, a) - garrisonRange(healer, b))[0];
        if (anchor && garrisonRange(healer, anchor) > 1) {
            const mv = healer.originMoveTo || healer.moveTo;
            mv.call(healer, anchor.pos, {range: 1, maxRooms: 1, reusePath: 1, ignoreCreeps: false,
                costCallback: (n, m) => (typeof avoidPortalTiles === "function" ? avoidPortalTiles(room, n, m) : m)});
        } else if (!anchor && armed.length && typeof healer.pos?.nearPos === "function") {
            const cur = Math.min(...armed.map(e => garrisonRange(healer, e)));
            if (cur <= 5) {
                const portals = typeof room.getStructures === "function"
                    ? room.getStructures().filter(s => s.structureType === "portal") : [];
                const choices = healer.pos.nearPos(1).filter(p => !p.isBorder?.() && p.walkable?.(true)
                    && !portals.some(o => garrisonRange(p, o) === 0));
                choices.sort((a, b) => Math.min(...armed.map(e => garrisonRange(b, e))) - Math.min(...armed.map(e => garrisonRange(a, e))));
                if (choices.length && Math.min(...armed.map(e => garrisonRange(choices[0], e))) >= cur) {
                    healer.move(healer.pos.getDirectionTo(choices[0]));
                }
            }
        }
    }
    return healed;
}

function garrisonSoloCombat(creep,room) {
    const hostiles=garrisonHostiles(room).filter(c=>!c.spawning);
    if(!hostiles.length)return false;
    if(creep.getActiveBodyparts(HEAL)>0
        && !creep.getActiveBodyparts(ATTACK) && !creep.getActiveBodyparts(RANGED_ATTACK)) {
        return assistSquadAsHealer(creep, room);
    }
    if(creep.hits<creep.hitsMax*0.6&&creep.getActiveBodyparts(HEAL)>0)creep.heal(creep);
    const inRange=hostiles.filter(e=>garrisonFirepower(garrisonWeapon(creep),garrisonRange(creep,e))>0);
    if(!inRange.length)return false;
    const target=inRange.slice().sort((a,b)=>a.hits-b.hits
        ||String(a.id||a.name).localeCompare(String(b.id||b.name)))[0];
    const range=garrisonRange(creep,target);
    if(range<=1&&creep.getActiveBodyparts(ATTACK)>0)creep.attack(target);
    if(creep.getActiveBodyparts(RANGED_ATTACK)>0){
        if(range<=1)creep.rangedMassAttack();
        else if(range<=3)creep.rangedAttack(target);
    }
    return true;
}

// Nothing safe to walk to: stand on the exit tiles the enemy comes through so
// reinforcements cannot land there, and burst whatever does get in.
function garrisonDoorGoals(room,crew,closed,terrain) {
    const hostiles=garrisonHostiles(room).filter(c=>!c.spawning);
    if(!hostiles.length||!crew.length)return [];
    const cx=hostiles.reduce((n,h)=>n+h.pos.x,0)/hostiles.length;
    const cy=hostiles.reduce((n,h)=>n+h.pos.y,0)/hostiles.length;
    const own=new Set(crew.map(c=>c.pos.x*50+c.pos.y));
    const taken=new Set(),goals=[],edges=[];
    for(let i=1;i<49;i++){
        edges.push({x:49,y:i,d:Math.abs(49-cx)+Math.abs(i-cy)});
        edges.push({x:0,y:i,d:Math.abs(0-cx)+Math.abs(i-cy)});
        edges.push({x:i,y:49,d:Math.abs(i-cx)+Math.abs(49-cy)});
        edges.push({x:i,y:0,d:Math.abs(i-cx)+Math.abs(0-cy)});
    }
    edges.sort((a,b)=>a.d-b.d||a.y-b.y||a.x-b.x);
    for(const e of edges){
        if(goals.length>=crew.length)break;
        const key=e.x*50+e.y;
        if(taken.has(key)||closed.has(key)||own.has(key))continue;
        if(terrain.get(e.x,e.y)===TERRAIN_MASK_WALL)continue;
        // The edge column is partly walled; a seat nobody can walk to is
        // worse than no seat at all.
        const inside={x:e.x===49?48:e.x===0?1:e.x,y:e.y===49?48:e.y===0?1:e.y};
        if(terrain.get(inside.x,inside.y)===TERRAIN_MASK_WALL||closed.has(inside.x*50+inside.y))continue;
        taken.add(key);
        goals.push({pos:new RoomPosition(e.x,e.y,room.name),range:0});
    }
    return goals;
}

// Melee that reaches the squad kills it outright: step out of every armed
// hostile's reach first, keep the ranged volley, and re-engage from distance.
function garrisonKiteStep(creep,hostiles) {
    if(creep.fatigue||!global.WarCache||!hostiles.length)return false;
    const threats=hostiles.filter(garrisonArmed);
    if(!threats.length)return false;
    const reach=h=>h.getActiveBodyparts(RANGED_ATTACK)>0?4:2;
    if(!threats.some(h=>garrisonRange(h,creep)<=reach(h)))return false;
    const avoid=threats.map(h=>({pos:h.pos,range:reach(h)}));
    const matrix=WarCache.getMoveAbleCostMatrix(creep.room.name,[creep],1000,undefined,0,true,false,false,5);
    const result=PathFinder.search(creep.pos,avoid,{flee:true,maxRooms:1,maxOps:4000,
        roomCallback:name=>name===creep.room.name?matrix:false});
    if(!result.path.length)return false;
    const step=result.path[0];
    const dx=Math.sign(step.x-creep.pos.x),dy=Math.sign(step.y-creep.pos.y);
    const direction=[[0,0],[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1]]
        .findIndex(([a,b])=>a===dx&&b===dy);
    if(direction<=0)return false;
    return creep.move(direction)===OK;
}

// While the room is rebuilding, one member holds the entry tile: anything that
// walks in is shot before it reaches the builders. The seat is remembered so it
// stays put after the last hostile is dead.
function garrisonDoorSeat(room,creep,hostiles,closed,terrain,fallback) {
    const mem=Memory.rooms[room.name]||(Memory.rooms[room.name]={});
    const last=mem.garrisonDoorSeat;
    // Standing on the actual exit bounces the guard into the other room.
    // Keep the selected gate, but occupy its first walkable interior tile.
    const inset = p => {
        if (!p) return;
        const x = Math.max(1,Math.min(48,p.x)), y = Math.max(1,Math.min(48,p.y));
        for (const [dx,dy] of [[0,0],[0,-1],[0,1],[-1,0],[1,0]]) {
            const a=x+dx, b=y+dy;
            if (a<1 || a>48 || b<1 || b>48 || garrisonRange({x:a,y:b},p)>1
                || terrain.get(a,b)===TERRAIN_MASK_WALL || closed.has(a*50+b)) continue;
            if (last?.x!==a || last?.y!==b) mem.garrisonDoorSeat={x:a,y:b,tick:Game.time};
            return new RoomPosition(a,b,room.name);
        }
    };
    if (last && !closed.has(last.x*50+last.y)
        && terrain.get(last.x,last.y)!==TERRAIN_MASK_WALL) {
        const saved = inset(last);
        if (saved) return saved;
    }
    if (hostiles.length) {
        for (const seat of garrisonDoorGoals(room,[creep],closed,terrain)) {
            const p = inset(seat.pos);
            if (p) return p;
        }
    }
    if (fallback) return inset(fallback);

    return null;
}

function garrisonKeeperCombat(room,crew,visible) {
    const enemies=room.controller?.safeMode?[]:(visible||garrisonHostiles(room));
    const cover=garrisonOwnedCover(room), incoming=new Map();
    const ranged=crew.filter(c=>c.getActiveBodyparts(RANGED_ATTACK)>0);
    const inRange=new Map(ranged.map(c=>[c.name,enemies.filter(e=>garrisonRange(c,e)<=3)]));
    for(const c of crew)incoming.set(c.name,garrisonIncomingOn(c,c.pos,enemies,cover));
    const {heal,projected}=garrisonPlanHealing(crew,incoming,new Set([...inRange].filter(([,a])=>a.length).map(([n])=>n)));
    const output=ranged.filter(c=>heal.get(c.name)?.direct!==false);
    const choices=enemies.map(e=>{
        const power=output.reduce((n,c)=>n+(inRange.get(c.name).includes(e)
            ?garrisonPower(c,RANGED_ATTACK,"rangedAttack",10):0),0);
        // A target the enemy heals faster than we hurt it wastes the volley.
        const repair=enemies.reduce((n,h)=>{
            const d=garrisonRange(h,e);
            return n+(d<=3?garrisonPower(h,HEAL,d<=1?"heal":"rangedHeal",d<=1?12:4):0);
        },0);
        return {e,power,net:garrisonDamageAfterTough(e,power)-repair};
    }).filter(o=>o.power>0);
    choices.sort((a,b)=>Number(b.net>=b.e.hits)-Number(a.net>=a.e.hits)
        ||Number(b.net>0)-Number(a.net>0)||b.net-a.net||a.e.hits-b.e.hits
        ||String(a.e.name).localeCompare(String(b.e.name)));
    const shots=new Map(output.map(c=>[c.name,choices.find(o=>inRange.get(c.name).includes(o.e))?.e]));
    return {heal,shots,projected};
}

// The squad is only engaged when its real firepower has something to hit.
// Two healers plinking a transfuser while both 21-RA attackers idle is not.
// A 2x2 that cannot move through the terrain must not freeze the defence:
// file toward the same contact target, leader first, followers attached.
function garrisonFileToContact(creep,crew,hostiles) {
    if(creep.fatigue||!hostiles.length||!global.WarCache)return false;
    const healers=hostiles.filter(c=>c.getActiveBodyparts(HEAL)>0);
    const exposed=c=>!healers.some(h=>garrisonRange(h,c)<=3);
    const harmless=hostiles.filter(c=>!garrisonArmed(c));
    const pool=harmless.filter(exposed);
    const order0=crew.filter(c=>!c.spawning).sort((a,b)=>a.name.localeCompare(b.name));
    const seat=order0.indexOf(creep);
    if(seat<0)return false;
    let goal,range=3;
    if(!pool.length){
        // Every remaining target sits inside the enemy heal bubble: feeding it
        // more volleys is pointless, so block the door and burst what enters.
        const doors=garrisonDoorGoals(creep.room,crew,garrisonBlocks(creep.room,crew),
            Game.map.getRoomTerrain(creep.room.name));
        if(!doors[seat])return false;
        goal=doors[seat].pos;range=0;
    }else{
        const chosen=pool.length?pool:harmless.length?harmless:hostiles;
        // Lowest hits first: the squad bursts a killable target instead of
        // spreading the volley over something that survives it.
        goal=chosen.slice().sort((a,b)=>a.hits-b.hits||garrisonRange(creep,a)-garrisonRange(creep,b))[0].pos;
    }
    const order=pool.length
        ?crew.filter(c=>!c.spawning).sort((a,b)=>garrisonRange(a,goal)-garrisonRange(b,goal)||a.name.localeCompare(b.name))
        :order0;
    const index=order.indexOf(creep);
    if(index<0)return false;
    // Never walk into a tile an armed hostile can hit: the file exists to get
    // around terrain, not to feed creeps to the enemy quad.
    const threats=hostiles.filter(garrisonArmed);
    const costCallback=name=>{
        if(name!==creep.room.name)return false;
        const matrix=WarCache.getMoveAbleCostMatrix(name,[creep],1000,undefined,0,true,false,false,5);
        for(const h of threats){
            const range=h.getActiveBodyparts(RANGED_ATTACK)>0?3:1;
            for(let x=Math.max(0,h.pos.x-range);x<=Math.min(49,h.pos.x+range);x++)
                for(let y=Math.max(0,h.pos.y-range);y<=Math.min(49,h.pos.y+range);y++){
                    if(x===creep.pos.x&&y===creep.pos.y)continue;
                    matrix.set(x,y,255);
                }
        }
        return matrix;
    };
    const ahead=index>0&&pool.length?order[index-1]:null;
    if(ahead&&garrisonRange(creep,ahead)>1)
        return creep.moveTo(ahead.pos,{range:1,maxRooms:1,reusePath:2,costCallback})===OK;
    return creep.moveTo(goal,{range,maxRooms:1,reusePath:2,costCallback})===OK;
}

function garrisonIdleShooter(crew,shots) {
    const power=c=>garrisonPower(c,RANGED_ATTACK,"rangedAttack",10)+garrisonPower(c,ATTACK,"attack",30);
    const best=Math.max(0,...crew.map(power));
    return crew.some(c=>power(c)>=best*0.5&&!shots.get(c.name));
}
function garrisonIssueCombat(creep,frame) {
    const heal=frame.heal.get(creep.name);
    if(heal)creep[heal.direct?"heal":"rangedHeal"](heal.patient);
    const target=frame.shots.get(creep.name);
    if(!target)return;
    const range=garrisonRange(creep,target);
    if(range<=1&&!heal&&creep.getActiveBodyparts(ATTACK)>0)creep.attack(target);
    if(creep.getActiveBodyparts(RANGED_ATTACK)>0&&heal?.direct!==false){
        if(range<=1)creep.rangedMassAttack();
        else if(range<=3)creep.rangedAttack(target);
    }
}

function garrisonNavigateSquare(crew, pivot, goals, key, fallbackGoals, forKeeper=false, contactGoals) {
    if((!goals.length&&!fallbackGoals&&!contactGoals)||crew.some(c=>c.fatigue))return;
    const {room}=crew[0], goalKey=goals.map(g=>g.pos.x+":"+g.pos.y+":"+g.range).join(";");
    const terrain=Game.map.getRoomTerrain(room.name),closed=garrisonBlocks(room,crew);
    const inside=!forKeeper&&room.name==="W31N51"&&Game.shard.name==="shard2"&&crew.every(c=>w31Interior(room,c.pos));
    if(inside)key+=":interior";
    if(fallbackGoals||contactGoals){
        // Each member executes the same frame; failed pathfinding is still
        // a shared decision, not four independent searches per tick.
        const runs=room._garrisonIngressRuns ||= new Map();
        if(runs.get(key)===Game.time)return;
        runs.set(key,Game.time);
    }
    let data=garrisonTravelPaths[key];
    if(data?.goalKey===goalKey&&data.path[0]?.isEqualTo(pivot))data.path.shift();
    let next=data?.goalKey===goalKey&&data.path[0];
    if(!next||garrisonRange(next,pivot)!==1||!garrisonSquareLegal(room,next.x,next.y,closed,terrain)){
        if(!global.WarCache)return;
        // A room-wide square route needs far more than the old 2400 ops; the
        // small budget returned `incomplete` and the crew stood still.
        const maxOps=Game.shard.name==="shard2"?12000:6000;
        const search=(targets,safeContact=false)=>PathFinder.search(pivot,targets,{maxRooms:1,maxOps,
            roomCallback:name=>{
                if(name!==room.name)return false;
                const matrix=WarCache.getMoveAbleCostMatrix(name,crew,1000,undefined,0,true,true,false,5);
                if(safeContact){
                    // Closing in must not walk the square into a T3 volley:
                    // every tile an armed hostile can hit is impassable.
                    for(const h of garrisonHostiles(room).filter(garrisonArmed)){
                        const range=h.getActiveBodyparts(RANGED_ATTACK)>0?3:1;
                        for(let x=Math.max(0,h.pos.x-range);x<=Math.min(49,h.pos.x+range);x++)
                            for(let y=Math.max(0,h.pos.y-range);y<=Math.min(49,h.pos.y+range);y++){
                                if(crew.some(c=>c.pos.x===x&&c.pos.y===y))continue;
                                matrix.set(x,y,255);
                            }
                    }
                }
                return inside?w31InteriorPath(room,matrix,true):matrix;
            }});
        let result=goals.length?search(goals):undefined, stage=0;
        if(!result||result.incomplete){
            const alternatives=fallbackGoals?.(room,crew,closed,terrain);
            if(alternatives?.length){result=search(alternatives);stage=1;}
        }
        if((!result||result.incomplete)&&contactGoals){
            const contact=contactGoals(room,crew,closed,terrain);
            if(contact?.length){result=search(contact,true);stage=2;}
        }
        if(!result||result.incomplete)return;
        // Fallback routes are re-planned every tick: which post or hostile is
        // reachable changes as the enemy moves and dies.
        if(stage===0)garrisonTravelPaths[key]={goalKey,path:result.path,tick:Game.time};
        else delete garrisonTravelPaths[key];
        next=result.path[0];
    }
    if(garrisonTravelPaths[key])garrisonTravelPaths[key].tick=Game.time;
    if(!next||!garrisonSquareLegal(room,next.x,next.y,closed,terrain))return false;
    return garrisonMoveSquare(crew,pivot.getDirectionTo(next),key);
}

function garrisonExitPlan(room,next,pivot,crew,pin) {
    const dir=Game.map.findExit(room.name,next);
    if(dir<0)return;
    const exits=room.find(dir).filter(p=>!pin||p.x===pin.x&&p.y===pin.y);
    const closed=garrisonBlocks(room,crew),terrain=Game.map.getRoomTerrain(room.name);
    if(pin?.staging){
        const {x,y}=pin.staging;
        return exits.length&&garrisonSquareLegal(room,x,y,closed,terrain)
            ? [{pos:new RoomPosition(x,y,room.name),range:0,exit:{x:pin.x,y:pin.y},dir}] : [];
    }
    const choices=[],seen=new Set();
    for(const e of exits){
        // Approach the edge as a square; the one/two-tile threshold itself
        // is handled by a bounded, shared crossing record.
        for(let offset=0;offset<2;offset++){
            const x=dir===RIGHT?47:dir===LEFT?1:e.x-offset;
            const y=dir===BOTTOM?47:dir===TOP?1:e.y-offset;
            if(seen.has(x*50+y)||!garrisonSquareLegal(room,x,y,closed,terrain))continue;
            seen.add(x*50+y);
            choices.push({pos:new RoomPosition(x,y,room.name),range:0,exit:{x:e.x,y:e.y},dir});
        }
    }
    if(!choices.length&&exits.length) {
        // Some real gates narrow to one tile several steps before the edge.
        // Keep the full square until an interior holding square can reach
        // the same exit in <=8 single-file steps for all four members.
        const pass=(x,y)=>x>=0&&y>=0&&x<50&&y<50
            &&terrain.get(x,y)!==TERRAIN_MASK_WALL&&!closed.has(x*50+y);
        for(const e of exits){
            const dist=new Map([[e.x*50+e.y,0]]),queue=[[e.x,e.y,0]];
            for(let i=0;i<queue.length;i++){
                const [x,y,d]=queue[i];if(d>=8)continue;
                for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++){
                    const X=x+a,Y=y+b,k=X*50+Y;
                    if(pass(X,Y)&&!dist.has(k)){dist.set(k,d+1);queue.push([X,Y,d+1]);}
                }
            }
            let depth=Infinity, best=[];
            for(const [x,y,d] of queue){
                if(!garrisonSquareLegal(room,x,y,closed,terrain))continue;
                if(!GARRISON_OFFSETS.every(([a,b])=>dist.has((x+a)*50+y+b)))continue;
                const score=Math.max(...GARRISON_OFFSETS.map(([a,b])=>dist.get((x+a)*50+y+b)));
                if(score<depth){depth=score;best=[];}
                if(score===depth)best.push({pos:new RoomPosition(x,y,room.name),range:0,exit:{x:e.x,y:e.y},dir});
            }
            choices.push(...best);
        }
    }
    choices.sort((a,b)=>garrisonRange(pivot,a.pos)-garrisonRange(pivot,b.pos));
    return choices.slice(0,48);
}

function garrisonBestSlots(units,spec) {
    const list=Array(4).fill(null);
    for(const c of units){
        const i=spec(c).slot;
        if(Number.isInteger(i)&&i>=0&&i<4&&(!list[i]||(c.ticksToLive||0)>(list[i].ticksToLive||0)))list[i]=c;
    }
    return list;
}

function garrisonManeuver(room,crew,posts,hostiles,focus,uncovered,towerRange=8,cover) {
    const pivot=garrisonPivot(crew),home=posts[0];
    if(!pivot||!home||crew.some(c=>c.fatigue||c.getActiveBodyparts(MOVE)<=0))return;
    const target=focus||(room.name==="W31N51"&&Game.shard.name==="shard2"?null:hostiles.filter(h=>garrisonRange(h,home)<=9)
        .sort((a,b)=>garrisonRange(a,home)-garrisonRange(b,home)||String(a.id||a.name).localeCompare(String(b.id||b.name)))[0]);
    const retreat=crew.some(c=>c.hits<c.hitsMax*0.7||(uncovered.get(c.name)||0)>c.hits*0.22);
    if(!target&&garrisonRange(pivot,home)===0&&!retreat)return;
    const closed=garrisonBlocks(room,crew),terrain=Game.map.getRoomTerrain(room.name);
    const towers=(room.tower||[]).filter(t=>t.my!==false&&(t.store?.[RESOURCE_ENERGY]||0)>=10);
    const healBudget=crew.reduce((n,c)=>n+garrisonPower(c,HEAL,"heal",12),0);
    const firepower=crew.map(garrisonWeapon);
    const pressure=(x,y)=>crew.map(c=>{
        const a={x:x+c.pos.x-pivot.x,y:y+c.pos.y-pivot.y,roomName:room.name};
        return garrisonIncomingOn(c,a,hostiles,cover);
    });
    const before=pressure(pivot.x,pivot.y);
    const deathPressure=(p)=>Math.max(...p.map((n,i)=>n/Math.max(1,crew[i].hits)));
    let best=-Infinity,next=null;
    // Include staying still. Ties never cause wandering or an independent chase.
    for(const [dx,dy] of [[0,0],[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1]]){
        const x=pivot.x+dx,y=pivot.y+dy, pos={x,y,roomName:room.name};
        if(garrisonRange(pos,home)>6||!garrisonSquareLegal(room,x,y,closed,terrain))continue;
        if(crew.some(c=>w31Interior(room,c.pos)&&!w31Interior(room,{x:c.pos.x+dx,y:c.pos.y+dy})))continue;
        if(GARRISON_OFFSETS.some(([a,b])=>garrisonRange({x:x+a,y:y+b},room.controller)<=2))continue;
        if(towers.length&&!GARRISON_OFFSETS.every(([a,b])=>towers.some(t=>garrisonRange({x:x+a,y:y+b},t)<=towerRange)))continue;
        const after=pressure(x,y), damage=after.reduce((n,v)=>n+v,0), prevDamage=before.reduce((n,v)=>n+v,0);
        if((dx||dy)&&!retreat&&((damage>healBudget*0.95&&damage>prevDamage)||deathPressure(after)>0.5))continue;
        const d=garrisonRange(pos,home), targetDistance=target?garrisonRange(pos,target):0;
        const shots=target?crew.reduce((n,c,i)=>n+garrisonFirepower(firepower[i],
            garrisonRange({x:x+c.pos.x-pivot.x,y:y+c.pos.y-pivot.y},target)),0):0;
        const covered=cover&&hostiles.length?crew.filter(c=>
            garrisonHealthyCover(cover,(x+c.pos.x-pivot.x)*50+y+c.pos.y-pivot.y)).length:0;
        const metric=(retreat?-damage-deathPressure(after)*1500-d*25
            :target?shots*0.4-targetDistance*28-d*4-damage*0.08:-d*100)+covered*250;
        if(metric>best){best=metric;next=(dx||dy)?new RoomPosition(x,y,room.name):null;}
    }
    return next?pivot.getDirectionTo(next):null;
}

const garrisonPostCache = Object.create(null);
const garrisonFallBackUntil = Object.create(null);
function garrisonEntryTile(gate) {
    if(!gate||![gate.x,gate.y].every(v=>Number.isInteger(v)&&v>=0&&v<=49))return;
    if(gate.x===0||gate.x===49)return {x:49-gate.x,y:gate.y};
    if(gate.y===0||gate.y===49)return {x:gate.x,y:49-gate.y};
}

function garrisonPositions(room,cfg,count) {
    const anchor = cfg.anchor || {x:41,y:35};
    const range=cfg.towerRange||7, entry=cfg.entry;
    const key=room.name+":"+anchor.x+":"+anchor.y+":"+count+":"+range+":"+(entry?entry.x+":"+entry.y:"-"), cached=garrisonPostCache[key];
    if(cached&&Game.time-cached.tick<20)return cached.posts;
    const terrain = Game.map.getRoomTerrain(room.name);
    const blockers = new Set(), roads = new Set();
    for (const obj of room.find(FIND_STRUCTURES)) {
        const p=obj.pos.x*50+obj.pos.y;
        if (obj.structureType==="road") roads.add(p);
        if (obj.structureType==="portal" || obj.structureType==="container"
            || OBSTACLE_OBJECT_TYPES.includes(obj.structureType)
            || (obj.structureType==="rampart" && !obj.my && !obj.isPublic)) blockers.add(p);
    }
    const towers = (room.tower || []).filter(t=>t.my!==false);
    const legal = (x,y) => x>0&&y>0&&x<49&&y<49&&terrain.get(x,y)!==TERRAIN_MASK_WALL
        && w31Interior(room,{x,y}) && !blockers.has(x*50+y) && garrisonRange({x,y},room.controller)>3
        && (!towers.length || towers.some(t=>garrisonRange({x,y},t)<=range));
    let best, bestCoverage=0, score=Infinity;
    for(let x=anchor.x-4;x<=anchor.x+4;x++) for(let y=anchor.y-4;y<=anchor.y+4;y++){
        const slots=GARRISON_OFFSETS.slice(0,Math.max(4,count)).map(([dx,dy])=>[x+dx,y+dy]);
        if(!slots.slice(0,4).every(([a,b])=>legal(a,b)))continue;
        const extras=slots.slice(4).map(([a,b])=>legal(a,b)?[a,b]:null);
        const posts=[...slots.slice(0,4),...extras];
        // Fire on the tile across the border from the pinned exit. Prefer a
        // full four-creep volley; do not tie the square to a side of the gate.
        const coverage=entry?posts.slice(0,4).filter(([a,b])=>garrisonRange({x:a,y:b},entry)<=3).length:0;
        if(entry&&!coverage)continue;
        const value=garrisonRange({x,y},anchor)*4+extras.filter(p=>!p).length*5
            + posts.filter(p=>p&&roads.has(p[0]*50+p[1])).length*7;
        if(coverage>bestCoverage||(coverage===bestCoverage&&value<score)){
            bestCoverage=coverage;score=value;best=posts;
        }
    }
    if(entry&&!best){garrisonPostCache[key]={tick:Game.time,posts:[]};return [];}
    const free=[];
    for(let x=anchor.x-5;x<=anchor.x+5;x++)for(let y=anchor.y-5;y<=anchor.y+5;y++){
        if(legal(x,y)&&!best?.some(p=>p&&p[0]===x&&p[1]===y))free.push([x,y]);
    }
    free.sort((a,b)=>Number(roads.has(a[0]*50+a[1]))-Number(roads.has(b[0]*50+b[1]))
        ||garrisonRange({x:a[0],y:a[1]},anchor)-garrisonRange({x:b[0],y:b[1]},anchor));
    const posts=(best||Array(count).fill(null)).map(p=>p||free.shift()).map(p=>p&&new RoomPosition(p[0],p[1],room.name));
    garrisonPostCache[key]={tick:Game.time,posts};
    return posts;
}

const garrisonPro = {
    memoryKey:GARRISON_MEMORY_KEY,
    replaceTtl:GARRISON_REPLACE_TTL,
    config(name) { return Memory[GARRISON_MEMORY_KEY]?.[name]; },
    squad(cfg) { return gatePair(cfg) && cfg.formation==="A1H1" ? 2 : 4; },
    units(name) {
        const tick = Game._crossGarrisonUnits || (Game._crossGarrisonUnits = {});
        const assigned = c => {
            const task = this.spec(c);
            return task && (task.garrisonRoom || task.roomName) === name;
        };
        // Spawn/boost/defend can pop an assignment mid-tick. Cache the global
        // search, not membership: revalidate the small candidate list on use.
        if (tick[name]) return tick[name].filter(assigned);
        return tick[name] = Object.values(Game.creeps).filter(assigned);
    },
    spec(creep) {
        return creep.memory?.tasks?.find(t=>t?.taskName==="crossShardGarrison"||t?.taskName==="crossShardGarrisonScout");
    },
    keeperIntercept(room,keeper) {
        if(!keeper||!w31Garrison(this.config(room.name))||room.controller?.safeMode)return false;
        // The structure cache treats every missing 24-character property
        // as an object id, so this field initially reads as null in-game.
        if(typeof room._garrisonKeeperIntercept==="boolean")return room._garrisonKeeperIntercept;
        const intruder=garrisonHostiles(room).some(c=>w31Interior(room,c.pos)&&garrisonArmed(c));
        if(!intruder)return room._garrisonKeeperIntercept=false;
        const base=this.units(room.name).filter(c=>!c.spawning&&c.room.name===room.name
            &&this.spec(c).taskName==="crossShardGarrison"&&!garrisonKeeperWave(keeper,this.spec(c).wave,this.spec(c).cohort));
        // A second quartet keeps the entrance. If this is the only available
        // quartet, an active breach inside the base takes precedence. Don't
        // count overlapping partial waves as a complete defense cohort.
        const ready=new Map();
        for(const c of base){
            const t=this.spec(c);
            if(!ready.has(t.wave))ready.set(t.wave,new Set());
            ready.get(t.wave).add(t.slot);
        }
        return room._garrisonKeeperIntercept=![...ready.values()].some(slots=>slots.size===4);
    },
    keeperFrame(room) {
        if(room._garrisonKeeperFrame)return room._garrisonKeeperFrame;
        const cfg=this.config(room.name),keeper=garrisonKeeperConfig(cfg);
        if(!keeper||cfg.active===false||cfg.targetShard!==Game.shard.name||!room.controller?.my)return;
        const flag=guardFlag(room,cfg);
        const pivot=flag && flag.x<=47 && flag.y>=3 && flag.y<=47 ? flag : keeper;
        const main=new RoomPosition(pivot.x,pivot.y,room.name);
        const standby=new RoomPosition(pivot.x,pivot.y-2,room.name);
        const waves=new Map();
        for(const c of this.units(room.name)){
            const t=this.spec(c);
            if(c.spawning||c.room.name!==room.name||gateColumn(t)||t.taskName!=="crossShardGarrison"||!garrisonKeeperWave(keeper,t.wave,t.cohort))continue;
            if(!waves.has(t.wave))waves.set(t.wave,[]);
            waves.get(t.wave).push(c);
        }
        const groups=[...waves.entries()].sort((a,b)=>a[0]-b[0]).map(([wave,list])=>{
            const slots=garrisonBestSlots(list,c=>this.spec(c)),crew=slots.filter(Boolean),pivot=garrisonPivot(crew);
            const full=crew.length===4&&slots.every((c,i)=>garrisonBodyReady(c,i));
            return {wave,slots,crew,pivot,full};
        });
        const on=(group,p)=>group?.full&&garrisonRange(group.pivot,p)===0;
        let holder=groups.find(g=>g.wave===keeper.holdingWave)||groups.find(g=>on(g,main))||groups.find(g=>g.full);
        if(holder&&on(holder,main))keeper.holdingWave=holder.wave;
        const successor=holder&&keeper.holdingWave===holder.wave
            ?groups.find(g=>g.wave>holder.wave&&on(g,standby)):undefined;
        if(successor){
            // Both 2×2 squares cover the same gate. Do not give up the
            // current watch until four fully boosted replacements occupy it.
            keeper.releasedThrough=holder.wave;
            keeper.holdingWave=successor.wave;
            holder=successor;
        }
        const byWave=new Map(groups.filter(g=>garrisonKeeperWave(keeper,g.wave)).map(g=>[g.wave,{
            ...g,goal:g===holder?main:standby,
        }]));
        const ready=!this.keeperIntercept(room,keeper)&&!!holder&&(on(holder,main)||(keeper.holdingWave===holder.wave&&holder.full
            &&holder.pivot?.x===main.x&&holder.pivot.y>=standby.y&&holder.pivot.y<=main.y));
        const status={ready,wave:holder?.wave,position:{x:main.x,y:main.y},members:holder?.crew.map(c=>c.name)||[]};
        return room._garrisonKeeperFrame={byWave,status};
    },
    pairRoster(room,home=room.name) {
        const external=home!==room.name;
        const cache=external && (room._approachPairs ||= new Map());
        const prev=external ? cache.get(home) : room._gatePairs;
        if (prev) return prev;
        const groups = new Map();
        for (const c of this.units(home)) {
            const t = this.spec(c);
            if (c.spawning || c.room !== room || !gateColumn(t) || t.taskName !== "crossShardGarrison") continue;
            const key=columnKey(t);
            if (!groups.has(key)) groups.set(key,[null,null]);
            groups.get(key)[t.slot%2]=c;
        }
        if (external) cache.set(home,groups);
        else room._gatePairs=groups;
        return groups;
    },
    keeperStatus(room) {
        const cfg=this.config(room.name);
        if (gatePair(cfg) && Game.shard.name===cfg.targetShard && cfg.keeper && cfg.active !== false && guardRoom(room,cfg)) {
            const postName=guardPostRoom(cfg);
            if (postName!==room.name) {
                room=Game.rooms[postName];
                if (!validGuardPost(room,cfg) || garrisonHostiles(room).some(garrisonArmed)) return {ready:false,members:[]};
            }
            const groups=this.pairRoster(room,cfg.roomName);
            const flag=guardFlag(room,cfg),posts=pairPosts(room,cfg,groups);
            for (const [wave,crew] of groups) {
                if (typeof wave!=="number" || cfg.escort?.wave===wave && cfg.escort.guards.some(n=>Game.creeps[n])) continue;
                const seats=posts.get(wave);
                if (flag && (!seats?.primary || garrisonRange(crew[0],flag)>0
                    || garrisonRange(crew[1],seats.medic)>0)) continue;
                if (!crew.every((c,i)=>c&&garrisonBodyReady(c,i)) || !crew[0].pos.isNearTo(crew[1])) continue;
                if ((!flag && garrisonRange(crew[0],cfg.keeper)>3) || crew.some(c=>c.pos.x>=49 || c.pos.x<=0
                    || c.pos.y>=49 || c.pos.y<=0)) continue;
                const members=crew.map(c=>c.name);
                if (this.spec(crew[0]).gateColumn) {
                    const key=wave+":rear", rear=groups.get(key), post=posts.get(key);
                    if (!post || !rear?.every((c,i)=>c && garrisonBodyReady(c,i+2))
                        || garrisonRange(rear[0],post.front)!==0 || garrisonRange(rear[1],post.medic)!==0
                        || garrisonRange(crew[0],rear[0])!==1) continue;
                    members.push(...rear.map(c=>c.name));
                }
                return {ready:true,wave,members,postRoom:room.name,position:{x:crew[0].pos.x,y:crew[0].pos.y}};
            }
        }
        if (cfg && room.name!==cfg.roomName) return {ready:false,members:[]};
        return this.keeperFrame(room)?.status;
    },
    defendKeeper(creep,task,room) {
        const wave=this.keeperFrame(room)?.byWave.get(task.wave);
        if(!wave)return;
        const combat=wave.combat ||= garrisonKeeperCombat(room,wave.crew);
        garrisonIssueCombat(creep,combat);
        const hostiles=garrisonHostiles(room).filter(c=>!c.spawning);
        if(garrisonKiteStep(creep,hostiles))return;
        // Rebuilding room: one member stays on the door and shoots whatever
        // enters, so the aid builders are not interrupted.
        const cfg=this.config(task.roomName);
        // Whoever holds the lowest surviving slot guards the door, so the post
        // stays manned after the original slot 0 is lost.
        const doorSlot=wave.crew.length?Math.min(...wave.crew.map(c=>this.spec(c).slot)):task.slot;
        // A full Keeper must be able to occupy its four posts. Splitting
        // its lowest slot would block both the next wave and builder aid.
        if(!wave.full&&(cfg.doorGuard===true||!(room.spawn&&room.spawn.length))&&task.slot===doorSlot){
            const seat=garrisonDoorSeat(room,creep,hostiles,garrisonBlocks(room,wave.crew),
                Game.map.getRoomTerrain(room.name),garrisonEntryTile(cfg.entryGate));
            if(seat){
                // Walk the seat with an in-room path and one explicit step per
                // tick: moveTo routed through the neighbouring room whenever the
                // edge column was blocked, and the guard bounced between rooms.
                if(garrisonRange(creep,seat)>0){
                    const next=creep.pos.findPathTo(seat,{range:0,maxRooms:1,maxOps:1500})[0];
                    // findPathTo hands back plain coordinates, which
                    // getDirectionTo cannot resolve; derive the direction here.
                    const dx=next?Math.sign(next.x-creep.pos.x):0,dy=next?Math.sign(next.y-creep.pos.y):0;
                    const direction=[[0,0],[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1]]
                        .findIndex(([a,b])=>a===dx&&b===dy);
                    if(direction>0)creep.move(direction);
                    // An unreachable remembered seat would pin the guard for
                    // good; drop it so the next tick picks a reachable one.
                    else if(Memory.rooms[room.name])delete Memory.rooms[room.name].garrisonDoorSeat;
                }
                return;
            }
        }
        const engaged=!garrisonIdleShooter(wave.crew,combat.shots);
        if(engaged)return;
        // A held gate with nothing in range is how the crew idled while the
        // base was dismantled: close in on a hostile instead of standing guard.
        // An unformed wave files in rather than waiting to square up at the post.
        if(hostiles.length){
            if(wave.pivot){
                garrisonNavigateSquare(wave.crew,wave.pivot,[],task.roomName+":keeper-contact:"+task.wave,
                    undefined,true,garrisonContactGoals);
                if(room._garrisonSquareTick!==Game.time)garrisonFileToContact(creep,wave.crew,hostiles);
            }else garrisonFileToContact(creep,wave.crew,hostiles);
            return;
        }
        if(!wave.full||wave.slots[task.slot]!==creep)return;
        const p=wave.goal;
        if(garrisonRange(wave.pivot,p)===0)return;
        const closed=garrisonBlocks(room,wave.crew),terrain=Game.map.getRoomTerrain(room.name);
        if(!garrisonSquareLegal(room,p.x,p.y,closed,terrain))return;
        if(wave.pivot)return garrisonNavigateSquare(wave.crew,wave.pivot,[{pos:p,range:0}],
            task.roomName+":keeper:"+task.wave,undefined,true);
        const [dx,dy]=GARRISON_OFFSETS[task.slot], spot=new RoomPosition(p.x+dx,p.y+dy,room.name);
        if(garrisonRange(creep,spot)>0)creep.moveTo(spot,{range:0,maxRooms:1,reusePath:5});
    },
    reportTripwire(room, home) {
        const cfg=this.config(home);
        return cfg && cfg.active!==false && cfg.targetShard===Game.shard.name
            && garrisonWatchRooms(cfg).includes(room.name) ? garrisonTripwire(room,cfg) : null;
    },
    nextTripwire(cfg, room) {
        // Worker recruitment consults this same query before yielding a spawn.
        if (!cfg || cfg.active===false || room.controller?.safeMode || !hasGuardFlag(cfg)) return;
        if (Memory.crossShardBuilds?.[room.name]?.requireKeeperPost && !room.storage
            && (room.energyAvailable<350 || !room.creeps("worker").length)) return;
        return garrisonWatchRooms(cfg).find(n=>!Game.rooms[n]
            && Game.time-(cfg.tripwireSentAt?.[n] ?? -Infinity)>150);
    },
    receivePlan(data,landing=false) {
        const cfg = data && this.config(data.roomName);
        if (!cfg || cfg.originShard!==Game.shard.name || cfg.targetShard!==data.targetShard
            || !garrisonFresh(data,GARRISON_PLAN_MAX_AGE)) return false;
        if (cfg.active===false) {
            // Tick counters are shard-local. Only the destination's fresh
            // confirmation with this activation marker can arm the source.
            if ((!w31Garrison(cfg)&&!garrisonSafeLead(cfg))||landing||!Number.isInteger(cfg.armAfterSafeMode)
                || (data.safeMode||0)>garrisonSafeLead(cfg)
                || data.armedFor!==cfg.armAfterSafeMode||!Array.isArray(data.members)) return false;
            cfg.active = true;
            cfg.armedFor = cfg.armAfterSafeMode;
            delete cfg.armAfterSafeMode;
            delete cfg.remote;
            delete cfg.landing;
            if(!this.units(cfg.roomName).length){
                cfg.wave=0;cfg.waveDeployed=false;cfg.roster={};
                delete cfg.portalCrew;
            }
        }
        if(landing){
            if(data.landingRoom!==garrisonLandmarks(cfg)?.landingRoom)return false;
            if (!cfg.landing || data.observedAt >= cfg.landing.observedAt) cfg.landing = {
                observedAt:data.observedAt,clear:data.clear===true,room:data.landingRoom,
            };
        } else if(!cfg.remote || data.observedAt>=cfg.remote.observedAt){
            if(!Array.isArray(data.members))return false;
            const paused=(data.safeMode||0)>garrisonSafeLead(cfg);
            cfg.remote={observedAt:data.observedAt,safeMode:data.safeMode||0,
                open:!paused&&data.open===true,prepare:!paused&&data.prepare===true,
                aidReady:data.aidReady===true,aidWave:data.aidWave,aidSize:data.aidSize,
                members:data.members.slice(0,cfg.guard?.enabled===true?24:16),scoutTtl:data.scoutTtl||0};
            if (gatePair(cfg) && portalPost(cfg)) {
                cfg.remote.waitPortal=data.waitPortal===true;
                cfg.remote.portalCamp=data.portalCamp===true;
                if(!cfg.remote.portalCamp)delete cfg.blockedWave;
            }
            if (gatePair(cfg) && !portalPost(cfg)) {
                cfg.remote.formation=data.formation==="A2H2"?"A2H2":"A1H1";
                cfg.remote.flagConflict=data.flagConflict===true;
                cfg.remote.routeBlocked=data.routeBlocked===true;
                cfg.remote.portalCamp=data.portalCamp===true;
                cfg.remote.waitPortal=data.waitPortal===true;
                cfg.remote.postReady=data.postReady;
                if (!cfg.remote.portalCamp) delete cfg.blockedWave;
                cfg.remote.aidPending=data.aidPending===true;
                cfg.remote.aidComplete=data.aidComplete===true;
                cfg.remote.escort=data.escort===true && data.formation==="A1H1" && !data.flagConflict;
                cfg.remote.preserve=data.preserve===true;
                cfg.remote.rebuild=data.rebuild===true;
            }
            cfg.dispatchEnabled=cfg.remote.open;
            if (paused) {
                for (const c of this.units(cfg.roomName)) {
                    const task=this.spec(c);
                    if (!Game.rooms[task.homeRoom]?.controller?.my) continue;
                    c.memory.roomName=task.homeRoom;
                    c.memory.tasks=[{taskName:"recycleCreep"}];
                }
            }
        }
        return true;
    },
    receiveEscort(data) {
        const cfg=data && this.config(data.roomName), release=cfg?.portalCrew;
        if (!release?.manifest || cfg.originShard!==Game.shard.name || cfg.targetShard!==data.targetShard
            || data.wave!==cfg.wave || release.wave!==data.wave || !Array.isArray(data.guards)
            || data.guards.join()!==release.names.join() || !garrisonFresh(data,45000)
            || release.observedAt>data.observedAt || release.observedAt===data.observedAt
                && !release.accepting && data.ready) return false;
        release.observedAt=data.observedAt;
        release.accepting=data.ready===true;
        return true;
    },
    canEnterPortal(creep,task,portal) {
        const tag=task.garrisonPortal,cfg=this.config(tag.roomName),route=cfg&&garrisonLandmarks(cfg);
        const state=garrisonDispatchState(cfg,tag.cohort);
        if(!cfg||!route||cfg.active===false||cfg.originShard!==Game.shard.name
            ||portal.destination?.shard!==cfg.targetShard||portal.destination?.room!==route.landingRoom
            ||!garrisonFresh(cfg.remote,GARRISON_PLAN_MAX_AGE)||!cfg.remote.open) return false;
        if (portalPost(cfg) && garrisonRange(portal,route.path[0])!==0) return false;
        const scout=task.garrisonPortal.kind==="scout";
        if(!scout&&(!state||tag.wave!==undefined&&tag.wave!==state.wave))return false;
        // `landingGate:false` opts a room out of the fresh-landing requirement
        // (user 2026-12-11: nobody camps the landing room, go out and fight).
        const skipLanding=cfg.landingGate===false;
        if(!scout&&(!garrisonBodyReady(creep,task.garrisonPortal.slot)
            ||(!skipLanding&&(!garrisonFresh(cfg.landing,GARRISON_LANDING_MAX_AGE)
                ||cfg.landing?.room!==route.landingRoom||!cfg.landing?.clear))))return false;
        if(!scout&&(w31Garrison(cfg)||gatePair(cfg))){
            const release=state.portalCrew;
            if(!release||release.wave!==state.wave||release.names?.length!==this.squad(state)||!release.names.includes(creep.name))return false;
            // Units already adjacent may run in any order. Never send the
            // fragile healer ahead of its attacker, even during a retry.
            if (release.ordered) {
                const slot=release.names.indexOf(creep.name);
                if (slot!==tag.slot || release.names.slice(0,slot).some(n=>Game.creeps[n])) return false;
            }
            // Validate the complete named roster before the first crossing.
            // Remaining members have a short window to cross one at a time.
            if(release.startedAt==null){
                // Only hold the leading hop. Once the front has crossed,
                // keep the ordered 30-tick release for the remaining crew.
                if(state.formation==="A2H2" && cfg.remote.portalCamp)return false;
                if(cfg.remote.waitPortal && (cfg.remote.postReady===false || cfg.remote.portalCamp || !garrisonFresh(cfg.remote,60000)
                    || !release.names.every(n=>Game.creeps[n] && !Game.creeps[n].fatigue
                        && garrisonRange(Game.creeps[n],portal)<=1)))return false;
                if(!release.names.every(n=>{const c=Game.creeps[n],s=c&&this.spec(c);
                    return c&&!c.spawning&&s?.wave===state.wave&&garrisonBodyReady(c,s.slot)
                        &&garrisonRange(c,portal)<=4;})) return false;
            }else if(Game.time-release.startedAt>30)return false;
        }
        const used=Game._garrisonPortalUsed||(Game._garrisonPortalUsed={});
        const key=portal.id||portal.pos.roomName+":"+portal.pos.x+":"+portal.pos.y;
        if(used[key]&&used[key]!==creep.name)return false;
        used[key]=creep.name;
        if(!scout&&(w31Garrison(cfg)||gatePair(cfg)))state.portalCrew.startedAt ??= Game.time;
        return true;
    },
    // A dead scout removes vision, not the blocker. Only a later direct
    // observation can clear that leg. Route edits drop obsolete rooms.
    aidRouteClear(cfg) {
        if (!gatePair(cfg) || portalPost(cfg)) return true;
        const route=garrisonLandmarks(cfg)?.route;
        if (!route) return false;
        const blocked=route.slice(0,-1).filter(n=>{
            const room=Game.rooms[n];
            return room ? garrisonHostiles(room).some(garrisonArmed) : cfg.aidBlockedRooms?.includes(n);
        });
        if (blocked.length) cfg.aidBlockedRooms=blocked;
        else delete cfg.aidBlockedRooms;
        return !blocked.length;
    },
    audit(cfg) {
        const room=Game.rooms[cfg.roomName];
        // An empty highway loses vision when the last defender expires.
        // Maintain the ordered mission while dark. The source still checks
        // the actual outbound portal and the full named pair before crossing.
        const portal=portalPost(cfg);
        // No vision is not a clear observation. Keep the last report until
        // the observer returns; canEnterPortal rejects stale reports.
        if(portal && cfg.waitPortal && !room)return;
        if (portal && cfg.active!==false && Game.shard.name===cfg.targetShard && !guardRoom(room,cfg)) {
            if (cfg.audit && Game.time-cfg.audit.tick<20) return;
            if (room) cfg.portalSeen=false;
            const open=!room && !!cfg.portalSeen;
            cfg.audit={tick:Game.time,open,visible:!!room,portalMissing:!!room};
            ManagerCrossShard.addCrossShardRequest(cfg.originShard,{
                func:"crossShardGarrisonPlan",data:{roomName:cfg.roomName,targetShard:cfg.targetShard,
                    observedAt:Date.now(),open,prepare:open,members:[],aidReady:false,scoutTtl:0},
            },"garrison-plan:"+cfg.roomName+":"+Game.time);
            return;
        }
        if(!guardRoom(room,cfg))return;
        if (portal) cfg.portalSeen=true;
        // 用户 2026-12-20：跨 shard 驻守严格由旗帜控制，不再自动重建旗帜。
        // 仅当显式配置 autoCreateGuardFlag: true 时才允许自动建旗。
        if (cfg.keeper && cfg.autoCreateGuardFlag === true && !cfg.guardFlagCreated && Game.flags) {
            const name=guardFlagName(cfg);
            const point=gatePair(cfg)?defaultGuardPost(room,cfg):new RoomPosition(cfg.keeper.x,cfg.keeper.y,room.name);
            if (Game.flags[name] || point?.createFlag?.(name,COLOR_CYAN,COLOR_GREEN)===name)
                cfg.guardFlagCreated=true;
        }
        const flagPresent=hasGuardFlag(cfg);
        const routeClear=this.aidRouteClear(cfg);
        const flagMemory=Game.flags?.[guardFlagName(cfg)]?.memory;
        const waitPortal=!!(cfg.waitPortal || flagMemory?.waitPortal);
        const required=flagMemory?.requirePortalPost;
        const postReady=required ? portalGuardReady(this,required) : undefined;
        const camp=waitPortal ? !pairPortalWindow(cfg) : gatePair(cfg) && !portal ? garrisonPortalCamp(cfg) : false;
        if (camp) cfg.portalCampAt=Game.time;
        const portalCamp=camp===true || (camp==null && Game.time-(cfg.portalCampAt??-Infinity)<30);
        if (camp===false) delete cfg.portalCampAt;
        const safeLead=garrisonSafeLead(cfg);
        const waiting=(room.controller?.safeMode||0)>safeLead;
        if(cfg.audit&&Game.time-cfg.audit.tick<(waitPortal ? 5 : 20) && cfg.audit.routeClear===routeClear && !!cfg.audit.portalCamp===portalCamp && !!cfg.audit.waitPortal===waitPortal
            && cfg.audit.flagPresent===flagPresent && cfg.audit.postReady===postReady
            && ((cfg.audit.safeMode||0)>safeLead)===waiting
            && !!cfg.audit.safeMode===!!room.controller?.safeMode)return;
        const order=guardOrder(cfg);
        const impact=cfg.recoveryImpact;
        const staged=Number.isInteger(impact);
        const after=staged && Game.time>impact && order.formation==="A2H2";
        const evacuating=staged && Game.time>=impact-250 && Game.time<=impact+3;
        const safe=room.controller?.safeMode||0;
        const lead=Math.min(GARRISON_MAX_LEAD,Math.max(650,Number(cfg.leadTicks)||GARRISON_MAX_LEAD));
        const watch=garrisonWatchRooms(cfg);
        const reports=watch.map(n=>Game.rooms[n]?garrisonTripwire(Game.rooms[n],cfg):Memory.rooms?.[n]?.garrisonScout)
            .filter(freshTripwire);
        const tripwire=reports.some(r=>w31Garrison(cfg)?r.assembled:r.hydralisk);
        const staging=reports.some(r=>r.preparing);
        const scoutRoom=waitPortal ? undefined : this.nextTripwire(cfg,room);
        if(scoutRoom&&global.StationHive&&room.spawn&&room.spawn.length){
            room.spawnFailure=false;
            const scout=StationHive.trySpawn(room,cfg.roomName,[MOVE],"outerInvaderScout",
                [{taskName:"outerInvaderScout",roomName:scoutRoom,home:cfg.roomName,
                    arriveBy:Game.time+120,garrisonTripwire:true}]);
            if(scout)(cfg.tripwireSentAt ||= {})[scoutRoom]=Game.time;
        }
        const hostiles=garrisonHostiles(room), units=this.units(cfg.roomName);
        const keeper=garrisonKeeperConfig(cfg), keeperStatus=keeper?this.keeperStatus(room):undefined;
        const armedPlayer=hostiles.some(c=>c.owner?.username!=="Invader"
            && c.owner?.username!=="Source Keeper"&&garrisonArmed(c));
        // Guard transit is allowed near expiry. Civilian release stays closed.
        // 用户 2026-12-20：没有 crossShardGuard_<ROOM>（及 _1A1H/_2A2H 等后缀）旗帜时，
        // 一律停派（open/prepare = false），不再硬编码常驻。
        const open=flagPresent && !waiting && !evacuating && (keeper ? true : w31Garrison(cfg)
            ? armedPlayer||tripwire : hostiles.length>0||tripwire);
        const prepare=flagPresent && !waiting && !evacuating && (open||w31Garrison(cfg)&&staging);
        const postRoom=guardPostRoom(cfg);
        const fighters=units.filter(c=>this.spec(c).taskName==="crossShardGarrison");
        const patrolRooms=Game.flags?.[order.name]?.memory?.nodePatrol;
        const members=fighters.map(c=>{
            const t=this.spec(c),landed=c.room.name===postRoom
                && !(t.formation==="A1H1" && c.pos?.isBorder?.());
            // A keeper wave isn't a deployment until it owns a real firing
            // square; arrival in a room alone must not start its replacement.
            const onDuty=landed&&(!garrisonKeeperWave(keeper,t.wave,t.cohort)
                ||keeperStatus?.ready&&keeperStatus.wave===t.wave);
            const patrolling=patrolRooms?.includes(c.room.name) && t.formation===order.formation;
            const entry = [t.slot,c.name,c.ticksToLive??1500,!!(onDuty||patrolling),t.wave];
            if (gatePair(cfg)) entry.push(!!(landed||patrolling));
            return entry;
        });
        const scoutTtl=Math.max(0,...units.filter(c=>this.spec(c).taskName==="crossShardGarrisonScout").map(c=>c.ticksToLive??1500));
        const inRoom=fighters.filter(c=>c.room.name===postRoom);
        cfg.audit={tick:Game.time,postRoom,flagPresent,portalCamp,waitPortal,postReady,phase:staged?(evacuating?"evacuate":after?"rebuild":Game.time>impact?"guard":"preserve"):undefined,routeClear,flag:order.name,formation:order.formation,flagConflict:order.conflict||undefined,safeMode:safe,safeModeAvailable:room.controller?.safeModeAvailable||0,
            hostiles:hostiles.length,hostileOwners:[...new Set(hostiles.map(c=>c.owner?.username))].slice(0,4),
            hostileHeal:hostiles.reduce((n,c)=>n+c.getActiveBodyparts(HEAL),0),
            hostileRangedAttack:hostiles.reduce((n,c)=>n+c.getActiveBodyparts(RANGED_ATTACK),0),
            hostileAttack:hostiles.reduce((n,c)=>n+c.getActiveBodyparts(ATTACK),0),
            hostileBoosted:hostiles.filter(c=>c.body?.some(p=>p.boost)).length,
            garrison:inRoom.length,garrisonNames:inRoom.map(c=>c.name),garrisonReady:inRoom.filter(c=>garrisonBodyReady(c,this.spec(c).slot)).length,
            inTransit:fighters.length-inRoom.length,towers:(room.tower||[]).map(t=>t.store[RESOURCE_ENERGY]||0),
            lastHostileTick:hostiles.length?Game.time:(cfg.audit?.lastHostileTick||0),dispatchWindow:lead,
            tripwire,scoutRoom,watchRooms:watch,prepare,open,
            ...(keeperStatus?{keeper:keeperStatus}:{}),
            ...(cfg.guard?.enabled===true?{guard:{members:inRoom.filter(c=>!garrisonKeeperWave(keeper,
                this.spec(c).wave,this.spec(c).cohort)).map(c=>c.name)}}:{}),
        };
        if (hostiles.length) cfg.lastAttack=Object.assign({tick:Game.time}, {
            creeps:hostiles.slice(0,8).map(c=>[c.owner?.username,c.name,c.pos.x,c.pos.y,
                (c.body||[]).filter(p=>p.hits>0).reduce((n,p)=>{const k=p.type+(p.boost?":"+p.boost:"");n[k]=(n[k]||0)+1;return n;},{})]),
        });
        ManagerCrossShard.addCrossShardRequest(cfg.originShard,{
            func:"crossShardGarrisonPlan",data:{roomName:cfg.roomName,targetShard:cfg.targetShard,
                observedAt:Date.now(),armedFor:cfg.armedFor,safeMode:safe,open,prepare,members,scoutTtl,
                formation:order.formation,flagConflict:order.conflict,routeBlocked:!routeClear,portalCamp,waitPortal,postReady,
                aidPending:!!Memory.crossShardBuilds?.[room.name]?.pending?.length,
                aidComplete:!Memory.crossShardBuilds?.[room.name],
                escort:!safe && gatePair(cfg) && !portal && postRoom===room.name && order.formation==="A1H1"
                    && !order.conflict && !evacuating && (!staged || Game.time<impact-900 || Game.time>impact+3) && !!cfg.keeper
                    && cfg.landingRoute?.length>1 && !!Memory.crossShardBuilds?.[room.name],
                preserve:!safe && staged && Game.time<impact-900,
                rebuild:!safe && after && !evacuating,
                aidReady:!patrolRooms?.length && !safe && !evacuating && (!after || keeperStatus?.members?.length===4)
                    && !portal && !!keeperStatus?.ready && !hostiles.some(garrisonArmed)
                    && routeClear,
                aidWave:keeperStatus?.wave,aidSize:keeperStatus?.members?.length},
        },"garrison-plan:"+cfg.roomName+":"+Game.time);
    },
    covered(cfg,slot,units,state=cfg) {
        const all=cfg.remote.members.filter(x=>x[0]===slot&&x[4]===state.wave);
        const record=state.roster[slot];
        if(all.some(x=>x[2]>0))return true;
        const here=units.find(c=>this.spec(c).slot===slot&&this.spec(c).taskName==="crossShardGarrison"
            && this.spec(c).wave===state.wave && (c.spawning || (c.ticksToLive||0)>180));
        if(here){
            if(record?.name===here.name)record.lastSeen=Game.time;
            return true;
        }
        if(!record)return false;
        if(all.some(x=>x[1]===record.name)){record.landed=true;return false;}
        // Between leaving origin Game.creeps and arriving in the next target
        // report, a real spawn must still occupy its slot.
        return !record.landed && Game.time-(record.lastSeen||record.tick)<90;
    },
    // The source never replaces a final wave. Missing vision or a dead
    // scout cannot end it. Retire only once both endpoints are empty.
    finishPortal(cfg) {
        const wave=cfg.finalWave;
        if (!portalPost(cfg) || !Number.isInteger(wave) || wave!==cfg.wave || Game.shard.name!==cfg.originShard) return;
        if (this.units(cfg.roomName).some(c=>this.spec(c).wave===wave)
            || Object.values(cfg.roster||{}).some(r=>Game.creeps[r.name])) {
            delete cfg.departedAt;
            return;
        }
        cfg.departedAt ??= Game.time;
        if (Game.time-cfg.departedAt<90 || Game.time-(cfg.lastRetireRequest??-Infinity)<50) return;
        if (garrisonFresh(cfg.remote,GARRISON_PLAN_MAX_AGE) && cfg.remote.members?.some(m=>m[4]===wave && m[2]>0)) return;
        cfg.lastRetireRequest=Game.time;
        ManagerCrossShard.addCrossShardRequest(cfg.targetShard,{
            func:"retirePortalGuard",data:{roomName:cfg.roomName,wave,originShard:cfg.originShard,targetShard:cfg.targetShard}
        },"retire-portal:"+cfg.roomName+":"+wave+":"+Game.time);
    },
    retire(data) {
        const cfg=this.config(data?.roomName);
        if (!data || !cfg || !portalPost(cfg) || !Number.isInteger(data.wave) || cfg.finalWave!==data.wave
            || cfg.originShard!==data.originShard || cfg.targetShard!==data.targetShard) return true;
        if (Game.shard.name===cfg.originShard && data.done===true) {
            if (cfg.wave===data.wave && cfg.departedAt!=null && !this.units(cfg.roomName).length)
                delete Memory[GARRISON_MEMORY_KEY][cfg.roomName];
        } else if (Game.shard.name===cfg.targetShard && !data.done) {
            // While a single survivor is alive it keeps its mission and flag.
            if (this.units(cfg.roomName).length) return true;
            const name=cfg.guardFlag || "crossShardGuard_"+cfg.roomName;
            const flag=Game.flags?.[name];
            if (flag?.pos.roomName===cfg.roomName && flag.remove()!==OK) return false;
            ManagerCrossShard.addCrossShardRequest(cfg.originShard,{
                func:"retirePortalGuard",data:{...data,done:true}
            },"retired-portal:"+cfg.roomName+":"+data.wave);
            delete Memory[GARRISON_MEMORY_KEY][cfg.roomName];
        }
        return true;
    },
    ensure(cfg,cohort) {
        const state=garrisonDispatchState(cfg,cohort);
        if(!state||(cohort==="defense"&&(state.enabled!==true||gatePair(cfg))))return;
        if (portalPost(cfg) && cfg.finalWave) {
            this.finishPortal(cfg);
            return;
        }
        if(!garrisonFresh(cfg.remote,GARRISON_PLAN_MAX_AGE)||!garrisonPreparing(cfg.remote)){
            state.dispatchError="waiting observed spawn or assembly";
            return;
        }
        if(!global.StationLab||!global.StationHive)return;
        const units=this.units(cfg.roomName);
        const tracked = gatePair(cfg) && !cohort;
        if (tracked && cfg.remote.postReady!==undefined && (!cfg.remote.postReady || cfg.remote.portalCamp)) {
            state.dispatchError="waiting for safe portal guard";
            return;
        }
        const size = this.squad(state);
        const members = cfg.remote.members.filter(x=>x[4]===state.wave && x[2]>0);
        const atTarget = members.filter(x=>x[3]);
        const complete = new Set(atTarget.map(x=>x[0])).size >= size;
        if (complete) state.waveDeployed=true;
        const keeper = garrisonKeeperConfig(cfg);
        const present = tracked ? members.filter(x=>x[5] || x[3]) : atTarget;
        const arrived = new Set(present.map(x=>x[0])).size >= size;
        const inbound=tracked && state.formation==="A1H1" && !portalPost(cfg);
        // Migrate a pair already on station without treating time spent there as travel.
        if (inbound && state.arrivedWave===state.wave && state.lastTravelTicks>0 && state.travelBudget>0 && !state.timingWave) {
            state.replacementLead=Math.min(1100,Math.max(600,state.lastTravelTicks+150+100));
            state.timingWave=state.wave;
        }
        // Physical arrival starts the replacement clock even during combat.
        // It must never authorize builders. TTL is carried through the portal,
        // whereas the two shard tick counters cannot be subtracted.
        if (tracked && arrived && state.arrivedWave !== state.wave) {
            state.arrivedWave = state.wave;
            const travel = Math.max(0,1500 - Math.min(...present.map(x=>x[2])));
            // Measure spawn, boosts and both legs on the outgoing pair's clock.
            // Only match the same two names, never a survivor or an unrelated wave.
            const sample=state.handoffSample;
            delete state.handoffSample;
            delete state.lastHandoff;
            if (inbound && sample?.wave===state.wave) {
                const old=cfg.remote.members.filter(x=>sample.names.includes(x[1]) && x[2]>0 && (x[3] || x[5]));
                const overlap=Math.min(...old.map(x=>x[2]));
                if (old.length===2 && overlap<sample.ttl)
                    state.lastHandoff={overlap,elapsed:sample.ttl-overlap};
            }
            // Decay a slow trip gradually instead of resetting to a single fast run.
            // A long blockade must not inflate the lead for dozens of
            // normal trips, but leave time for an escorted portal transfer.
            const estimate=inbound?Math.max(travel,Math.min(730,state.travelBudget||0)-30):travel;
            if (inbound) state.travelBudget=estimate;
            const lead = Math.min(1100,Math.max(650,estimate + 150 + (inbound?160:80)));
            state.lastTravelTicks=travel;
            state.replacementLead=lead;
            if (inbound) {
                state.timingWave=state.wave;
                // Allow one report interval for dispatch jitter. Bound clock skew
                // and keep delayed transfers conservative when the old pair expired.
                const elapsed=state.lastHandoff?.elapsed;
                const normal=elapsed ? Math.max(travel+210,elapsed+110) : travel+250;
                if (!sample || elapsed) state.replacementLead=Math.min(1100,Math.max(600,normal));
            }
        }
        // A donor can run at most three spawns at once. On the first
        // upgrade allow another 50-part spawn cycle before travel starts.
        const upgrading=tracked && state.formation==="A1H1" && cfg.remote.formation==="A2H2";
        const routine=state.replacementLead || 900;
        const cautious=inbound ? Math.max(routine,Math.min(730,state.travelBudget||0)+310) : routine;
        const lead = tracked ? Math.min(1100,((upgrading || cfg.remote.routeBlocked) ? cautious : routine)+(upgrading?150:0)+(cfg.remote.routeBlocked?120:0))
            : keeper ? 900 : GARRISON_REPLACE_TTL;
        const stillComplete=keeper ? new Set(members.map(x=>x[0])).size >= size : complete;
        const replace=()=>{
            const other=cohort==="defense"?cfg.wave:cfg.guard?.wave;
            state.wave=Math.max(Game.time,(state.wave||0)+1,(other||0)+1);
            delete state.handoffSample;
            if (inbound && arrived && present.length===2 && !upgrading)
                state.handoffSample={wave:state.wave,names:present.map(x=>x[1]),ttl:Math.min(...present.map(x=>x[2]))};
            state.waveDeployed=false;state.roster={};delete state.portalCrew;delete state.portalStage;
            if (tracked) {
                state.formation=!portalPost(cfg) && cfg.remote.formation==="A2H2" ? "A2H2" : "A1H1";
                state.squad=state.formation==="A2H2"?4:2;
            }
            else delete state.formation;
        };
        if (tracked && cfg.remote.flagConflict) {
            state.dispatchError="conflicting guard flags";
            return;
        }
        // Builders already staged cannot use a posted pair. Advance only
        // the next replacement and only when the current pair has arrived.
        const escortDue=tracked && arrived && cfg.remote.escort && cfg.remote.open
            && state.formation==="A1H1" && cfg.remote.formation==="A1H1"
            && members.some(x=>x[2]<=Math.min(1100,Math.max(lead,cautious)+170))
            && (cfg.remote.aidPending || escortBuilders(cfg,cfg.path?.path?.[0]).some(c=>c.ticksToLive>lead-80));
        // Both slots are already on the destination shard, so rotating the
        // source wave cannot strand a partner at the portal. A delayed pair
        // may no longer have even one normal trip left before expiry.
        const lateLanding=tracked && !arrived && !portalPost(cfg) && state.formation==="A1H1"
            && new Set(members.map(x=>x[0])).size===2 && members.some(x=>x[2]<=650);
        if(lateLanding || escortDue || !state.wave || (upgrading && cfg.remote.rebuild) || ((state.waveDeployed || tracked && state.arrivedWave===state.wave)
            && (!stillComplete || (tracked ? members : atTarget).some(x=>x[2]<=lead)))) replace();
        state.roster=state.roster||{};
        let missing=Array.from({length:this.squad(state)},(_,i)=>i).filter(i=>!this.covered(cfg,i,units,state));
        if(tracked && cfg.remote.waitPortal && cfg.remote.portalCamp) {
            // One staged pair per blockade. Do not keep replacing an expired
            // wave or filling scouts while the route is shut.
            if (cfg.blockedWave!=null && (cfg.blockedWave!==state.wave ||
                missing.some(i=>state.roster[i]))) return;
            cfg.blockedWave=state.wave;
        }
        // Migrate legacy rosters only when a replacement is needed.
        if (tracked && !["A1H1","A2H2"].includes(state.formation) && missing.length) {
            replace();
            missing=Array.from({length:this.squad(state)},(_,i)=>i);
        }
        if(missing.length&&Object.keys(state.roster).length>=this.squad(state)&&(
            cfg.remote.members.some(x=>x[4]===state.wave)
            ||units.some(c=>this.spec(c).wave===state.wave&&c.room.name!==state.spawnRoom))){
            replace();
            missing=Array.from({length:this.squad(state)},(_,i)=>i);
        }
        if(cohort==="defense"&&missing.length===4&&!Object.keys(state.roster).length){
            const requested=state.nextA2H2SpawnRoom;
            const formation=requested?"A2H2":undefined;
            const spec=garrisonBodySpec(0,formation);
            if(!spec){state.dispatchError="missing TeamL2 R2H2 bodies";return;}
            const recipe={};
            for(const slot of missing){
                const design=garrisonBodySpec(slot,formation);
                if(!design){state.dispatchError="missing requested team body";return;}
                for(const [type,amount] of Object.entries(design.boosts))recipe[type]=(recipe[type]||0)+amount;
            }
            const cost=Utils.getBodyEnergyNeed(spec.body);
            const options=Array.isArray(state.donors)?state.donors:[];
            const donor=options.find(d=>{
                if(!Array.isArray(d?.originRoute)||d.originRoute[0]!==d.spawnRoom||(requested&&d.spawnRoom!==requested))return false;
                const r=Game.rooms[d.spawnRoom];
                return r?.my&&r.spawn.some(s=>!s.spawning&&s.isActive())
                    &&(r.currentEnergyAvailable??r.energyAvailable)>=cost
                    &&garrisonLandmarks({...cfg,spawnRoom:d.spawnRoom,originRoute:d.originRoute})
                    &&StationLab.boostAble(r,recipe);
            });
            if(!donor){state.dispatchError="waiting eligible guard donor";return;}
            state.spawnRoom=donor.spawnRoom;state.originRoute=donor.originRoute;
            state.formation=formation;
        }
        const room=Game.rooms[state.spawnRoom], land=garrisonLandmarks(cohort==="defense"
            ?{...cfg,spawnRoom:state.spawnRoom,originRoute:state.originRoute}:cfg);
        if(!room?.my||!land)return;
        const available=()=>room.currentEnergyAvailable??room.energyAvailable;
        const free=()=>room.spawn.some(s=>!s.spawning&&!room.spawnedMap?.[s.id]&&s.isActive());
        const tasksFor=(kind,slot)=>{
            const task=UtilsTask.taskData(kind==="scout"?"crossShardGarrisonScout":"crossShardGarrison",
                "registerCrossShardGarrison",{roomName:cfg.roomName,garrisonRoom:cfg.roomName,slot,
                originShard:cfg.originShard,targetShard:cfg.targetShard,homeRoom:state.spawnRoom,
                landingRoom:land.landingRoom,landingRoute:land.route,originRoute:land.originRoute,
                portalPath:land.path,wave:state.wave,...(cohort==="defense"?{cohort}:{}) ,
                ...(state.formation?{formation:state.formation}:{}),
                ...(tracked && state.formation==="A2H2" ? {gateColumn:true} : {})});
            return [task];
        };
        // A filled roster can still be entirely on the source shard. It
        // needs a fresh landing report until the whole wave reaches the post.
        if(!cfg.remote.waitPortal && !(tracked && state.formation==="A1H1" && missing.length && cfg.landingGate===false) && !portalPost(cfg)&&cohort!=="defense"&&(missing.length||!complete||cfg.remote.routeBlocked)&&cfg.remote.scoutTtl<(tracked?450:180)&&!units.some(c=>this.spec(c).taskName==="crossShardGarrisonScout"
            && (c.spawning||(c.ticksToLive||0)>(tracked?450:180))) && Game.time-(cfg.scoutSentAt??-Infinity)>70 && free()&&available()>=50){
            const scout=StationHive.trySpawn(room,cfg.roomName,[MOVE],"raL1",tasksFor("scout",null));
            if(scout)cfg.scoutSentAt=Game.time;
        }
        for(const slot of missing){
            const spec=garrisonBodySpec(slot,state.formation);
            if(!spec){state.dispatchError="missing requested team body";return;}
            const {body,boosts}=spec,cost=Utils.getBodyEnergyNeed(body);
            if(!free()||available()<cost) {state.dispatchError="waiting spawn capacity";return;}
            if(!StationLab.boostAble(room,boosts)) {state.dispatchError="boostAble=false";return;}
            // StationLab consumes task.data in place. Do not hand it the
            // role's cached recipe, or two same-role spawns share one order.
            const tasks=tasksFor("member",slot).concat(StationLab.generatorBoostResTask({...boosts},room,{requireFullT3:true}));
            if(tasks.length<2) {state.dispatchError="no boost task";return;}
            const name=StationHive.trySpawn(room,cfg.roomName,body,"raL1",tasks);
            if(!name){state.dispatchError="spawn rejected";return;}
            state.roster[slot]={name,tick:Game.time};
            state.lastDispatch={tick:Game.time,name,slot};
            if(state.formation==="A2H2"&&state.nextA2H2SpawnRoom===state.spawnRoom)delete state.nextA2H2SpawnRoom;
        }
        delete state.dispatchError;
    },
    startPortal(creep,task,kind) {
        const cfg=this.config(task.roomName);
        if(!cfg||!garrisonFresh(cfg.remote,GARRISON_PLAN_MAX_AGE)||!cfg.remote.open){
            if(creep.ticksToLive<180){creep.memory.roomName=task.homeRoom;creep.popTask().addTask(UtilsTask.taskData("recycleCreep"));}
            return;
        }
        if(kind==="member"&&!garrisonBodyReady(creep,task.slot)){
            task.boostWaitAt ??= Game.time;
            if(Game.time-task.boostWaitAt>3){creep.memory.roomName=task.homeRoom;creep.popTask().addTask(UtilsTask.taskData("recycleCreep"));}
            return;
        }
        if(kind==="member"&&!task.portalReleased)return;
        if(!task.portalPath?.length)return;
        creep.addTask(UtilsTask.taskData("moveCrossShardByPath",undefined,{path:task.portalPath,
            expectedDestShard:task.targetShard,peaceful:true,garrisonPortal:{roomName:task.roomName,kind,wave:task.wave,slot:task.slot,
                ...(task.cohort==="defense"?{cohort:task.cohort}:{})}})).execLastTask();
    },
    scout(creep,task) {
        if(Game.shard.name===task.originShard)return this.startPortal(creep,task,"scout");
        if(Game.shard.name!==task.targetShard)return;
        const room=creep.room, route=task.landingRoute, index=route?.indexOf(room.name)??-1;
        const atLanding=room.name===task.landingRoom;
        if(atLanding){
            const clear=garrisonLandingClear(room);
            const cfg=this.config(task.roomName);
            if (!clear && gatePair(cfg)) this.aidRouteClear(cfg);
            if(task.landingClear!==clear||Game.time-(task.landingReportAt??-Infinity)>=8){
                task.landingClear=clear;task.landingReportAt=Game.time;
                ManagerCrossShard.addCrossShardRequest(task.originShard,{
                    func:"crossShardGarrisonLanding",data:{roomName:task.roomName,targetShard:task.targetShard,
                        observedAt:Date.now(),landingRoom:task.landingRoom,clear},
                },"garrison-landing:"+task.roomName+":"+Game.time);
            }
            // Still report an unsafe landing, but do not strand the escort
            // when a distant melee pair enters behind it on this highway.
            const canScout=!clear && gatePair(cfg) && cfg.landingGate===false
                && !room.controller?.owner && !room.find(FIND_HOSTILE_POWER_CREEPS).length
                && !room.find(FIND_HOSTILE_STRUCTURES,{filter:s=>s.structureType===STRUCTURE_TOWER}).length
                && !garrisonHostiles(room).some(c=>garrisonArmed(c)&&garrisonRange(c,creep)<=6);
            if((!clear&&!canScout)||Game.time<(task.scoutRetryAt||0))return;
        }
        if(index<0||!route[index+1]||route.length<=2)return;
        const fighters=this.units(task.roomName).filter(c=>!c.spawning&&this.spec(c).taskName==="crossShardGarrison");
        const wave=Math.max(-Infinity,...fighters.map(c=>this.spec(c).wave??0));
        const crew=garrisonBestSlots(fighters.filter(c=>(this.spec(c).wave??0)===wave),c=>this.spec(c));
        const pair=crew[0] && this.spec(crew[0]).formation==="A1H1";
        const full=pair ? !!crew[1] : crew.every(Boolean);
        if(!atLanding){
            const threatened=garrisonHostiles(room).some(c=>garrisonArmed(c)&&garrisonRange(c,creep)<=5);
            if(threatened)task.scoutRetryAt=Game.time+25;
            if(threatened||!full||crew.every(c=>!c||c.room.name===task.roomName)) {
                const cfg=this.config(task.roomName);
                if (!threatened && (cfg?.aidBlockedRooms?.includes(room.name)
                    || gatePair(cfg) && cfg.audit?.keeper?.ready && room.name!==task.roomName)) {
                    if (creep.pos.isBorder()) garrisonClearRail(creep);
                    return;
                }
                return garrisonTravel(creep,route[index-1]);
            }
            const {x,y}=creep.pos;
            if (gatePair(this.config(task.roomName)) && crew.some(c=>c?.room===room)
                && (x<=1 || x>=48 || y<=1 || y>=48)) {
                // Clear the inner landing lane before the second member crosses.
                const inner=creep.pos.nearPos(1).find(p=>p.x>1 && p.x<48 && p.y>1 && p.y<48 && p.walkable(true));
                if (inner) return creep.move(creep.pos.getDirectionTo(inner));
            }
            if(x===0||x===49||y===0||y===49){ // Keep vision without stepping back across the boundary.
                const inside=new RoomPosition(Math.max(1,Math.min(48,x)),Math.max(1,Math.min(48,y)),room.name);
                return creep.move(creep.pos.getDirectionTo(inside));
            }
        }
        // Stay on the landing side until the full wave has crossed the portal.
        // Then give the fighters current vision of the first unowned leg.
        const next=route[index+1];
        // The posted pair cannot also scout the route for civilian relief.
        // Recheck an unseen intermediate leg without moving the home guard.
        const checkLane=atLanding && gatePair(this.config(task.roomName)) && !Game.rooms[next]
            && this.config(task.roomName)?.audit?.keeper?.ready;
        if(next!==task.roomName && (checkLane || full&&crew.some(c=>c?.room.name===room.name)))
            return garrisonTravel(creep,next);
    },
    travelPair(creep,task,arrived,crew,waveCrew=crew) {
        const room=creep.room, cfg=this.config(task.roomName);
        if (!arrived && task.portalReleased) return this.startPortal(creep,task,"member");
        const transit = arrived && !room.controller?.owner && task.landingRoute?.includes(room.name);
        if (transit && room.name===task.landingRoom && !task.roomExit && task.gateColumn && task.formation==="A2H2") {
            if (creep._landingSquareTick===Game.time) return;
            const groups=new Map();
            for (const c of waveCrew) {
                if (!c || c.room!==room) continue;
                const sp=this.spec(c), key=columnKey(sp);
                if (!groups.has(key)) groups.set(key,[null,null]);
                groups.get(key)[sp.slot%2]=c;
            }
            if (landingSquareRally(room,cfg,waveCrew,groups,task.wave)) return;
        }
        if (transit && room.name===task.landingRoom && !task.roomExit
            && (crew.length<2 || crew.every(c=>c.room===room) && !crew[0].pos.isNearTo(crew[1]))) {
            let partner=crew.find(c=>c!==creep && c.room===room);
            if (!partner && creep.getActiveBodyparts(HEAL)>0 && !creep.getActiveBodyparts(ATTACK)) {
                partner=waveCrew.find(c=>c!==creep && c.room===room && !c.spawning && c.getActiveBodyparts(ATTACK)>0)
                    || waveCrew.find(c=>c!==creep && c.room===room && !c.spawning);
            }
            return regroupLanding(creep,partner,room);
        }
        if (transit && crew.length===2 && crew.every(c=>c.room===room)
            && garrisonHostiles(room).some(c=>garrisonArmed(c)&&crew.some(u=>garrisonRange(c,u)<=
                (room.name!==task.landingRoom && !c.getActiveBodyparts(RANGED_ATTACK) ? 12 : 3)))) {
            if (crew[0]._escortAction !== Game.time) {
                crew[0]._escortAction = Game.time;
                runGatePair(room,crew,cfg);
            }
            return;
        }
        if (creep.getActiveBodyparts(HEAL)) {
            const patient = crew.find(c=>c.room===room && c.hits<c.hitsMax && creep.pos.isNearTo(c));
            creep.heal(patient || creep);
        }
        if (transit && task.gateColumn && task.formation==="A2H2" && cfg?.entryGate
            && guardPostRoom(cfg)===task.roomName && task.landingRoute.at(-2)===room.name && task.landingRoute.at(-1)===task.roomName
            && waveCrew.length===4 && !waveCrew.some(c=>this.spec(c)?.roomExit)) {
            if (creep._gateChainTick===Game.time) return;
            const gate=cfg.entryGate;
            if (advanceGateChain(room,waveCrew,new RoomPosition(gate.x,gate.y,room.name))) return;
        }
        if (crew.length!==2 || crew.some(c=>c.room!==room)) {
            // A broad exit may transfer the leader before roomExit is
            // written. The home is the last room of the inbound route,
            // so the normal forward rejoin cannot find this outward hop.
            if (arrived && room.name===task.roomName && cfg) {
                const next=guardPostRoom(cfg);
                const partner=crew.find(c=>c.room.name===next);
                if (next!==room.name && partner) {
                    const dir=Game.map.findExit(room.name,next);
                    if (dir>0) {
                        const exit=room.find(dir).sort((a,b)=>
                            garrisonRange(garrisonEntryTile(a),partner)-garrisonRange(garrisonEntryTile(b),partner))[0];
                        if (exit) return garrisonTravel(creep,next,exit);
                    }
                }
            }
            if (garrisonRejoinStep(creep,task,crew,arrived)) return;
            if (creep.pos.isBorder()) garrisonClearRail(creep);
            return;
        }
        const [front,medic]=crew;
        if (front.fatigue || medic.fatigue) return;
        const approach=task.gateColumn ? 6 : 4;
        if (!front.pos.isNearTo(medic) && (arrived || room.name!==task.portalPath?.[0]?.roomName
            || crew.some(c=>garrisonRange(c,task.portalPath[0])>approach))) {
            if (creep===medic) medic.moveTo(front,{range:1,maxRooms:1,reusePath:3});
            else if (front.pos.isBorder()) garrisonClearRail(front);
            return;
        }
        const outward=arrived && room.name===task.roomName && guardPostRoom(cfg)!==task.roomName;
        const route=outward ? [room.name,guardPostRoom(cfg)] : arrived?task.landingRoute:task.originRoute;
        const index=route.indexOf(room.name);
        if(index<0)return;
        const next=route[index+1];
        const enemies=garrisonHostiles(room).filter(garrisonArmed);
        const originTransit=!arrived && enemies.length && originGuardLane(room,task)
            && crew.every(c=>garrisonBodyReady(c,this.spec(c).slot));
        if(!transit && enemies.length && !originTransit) {
            const enemy=enemies.find(h=>front.pos.isNearTo(h));
            if(creep===front && enemy)front.attack(enemy);
            return;
        }
        if (!next) {
            if (arrived) return;
            const p=task.portalPath[0];
            if (task.gateColumn && waveCrew.length!==4) return;
            // A waiting front can block the other medic five tiles out.
            // Let all four close independently without relaxing the release radius.
            if (waveCrew.every(c=>c.room===room && garrisonRange(c,p)<=approach)) {
                if(!garrisonFresh(cfg?.remote,GARRISON_PLAN_MAX_AGE)||!cfg.remote.open)return;
                // Approach the ring independently before granting any hop.
                // On a narrow ring a trailing slot can queue one tile back.
                cfg.portalStage ??= {tick:Game.time};
                const radius=!cfg.remote.waitPortal && Game.time-cfg.portalStage.tick>=10 ? 2 : 1;
                if (!waveCrew.every(c=>!c.fatigue && garrisonRange(c,p)<=radius)) {
                    if (garrisonRange(creep,p)>1) {
                        const move=creep.originMoveTo || creep.moveTo;
                        return move.call(creep,new RoomPosition(p.x,p.y,p.roomName),
                            {range:1,maxRooms:1,ignoreCreeps:false,reusePath:0,
                                costCallback:(name,matrix)=>avoidPortalTiles(room,name,matrix)});
                    }
                    return;
                }
                if (cfg.remote.waitPortal && (cfg.remote.postReady===false || cfg.remote.portalCamp || !garrisonFresh(cfg.remote,60000))) return;
                if (task.formation==="A1H1" && !escortManifest(this,cfg,waveCrew,p)) return;
                const manifest=cfg.portalStage.manifest;
                delete cfg.portalStage;
                cfg.portalCrew={
                    wave:task.wave,
                    names:waveCrew.slice().sort((a,b)=>this.spec(a).slot-this.spec(b).slot).map(c=>c.name),
                    ordered:true,
                    manifest,
                };
                for(const c of waveCrew)this.spec(c).portalReleased=true;
                return this.startPortal(creep,task,"member");
            }
            if (task.gateColumn && crew.every(c=>garrisonRange(c,p)<=3)) return;
            if(creep===front)front.moveTo(new RoomPosition(p.x,p.y,p.roomName),{range:2,maxRooms:1,reusePath:5});
            else medic.move(medic.pos.getDirectionTo(front));
            return;
        }
        let bypass;
        if (!(outward && !Game.rooms[next]) && !garrisonCanAdvance(next,task,arrived)) {
            if ((!arrived && !(Game.rooms[next] && originGuardLane(Game.rooms[next],task)))
                || !crew.every(c=>garrisonBodyReady(c,this.spec(c).slot))) return;
            if (front._bypassTick!==Game.time) {
                front._bypassTick=Game.time;
                front._bypassExit=guardBypass(room,next,task,front);
            }
            bypass=front._bypassExit;
            if (!bypass) return;
        }
        const dir=Game.map.findExit(room.name,next);
        if (dir<0) return;
        const gate = outward ? garrisonEntryTile(cfg.entryGate) : arrived ? (next===task.roomName ? cfg.entryGate : cfg.landingExits?.[room.name]
            || (w31Garrison(cfg) && room.name==="W30N50" ? {x:12,y:0}:undefined))
            : cfg.originExits?.[room.name] || (w31Garrison(cfg) ? GARRISON_PAIR_EXITS[room.name] : undefined);
        let exit=bypass || (gate ? new RoomPosition(gate.x,gate.y,room.name) : front.pos.findClosestByPath(dir,{ignoreCreeps:true}));
        if (originTransit) {
            if (creep===front) {
                const contact=enemies.find(e=>garrisonRange(e,front)<=1);
                if (contact && (!contact.getActiveBodyparts(ATTACK) || gateTradeSafe(front,medic,contact,enemies)))
                    front.attack(contact);
            } else {
                const target=enemies.find(e=>garrisonRange(e,medic)<=3);
                if (target && medic.getActiveBodyparts(RANGED_ATTACK)) medic.rangedAttack(target);
            }
            const safe=p=>!enemies.some(e=>garrisonRange(e,p)<=(e.getActiveBodyparts(RANGED_ATTACK)?6:4));
            if (!bypass && (!exit || !safe(exit))) {
                const options=room.find(dir).filter(safe);
                if(options.length) exit=front.pos.findClosestByPath(options,{ignoreCreeps:true,maxRooms:1}) || exit;
            }
        }
        if (!exit) return;
        if (front.pos.isNearTo(exit)) {
            const crossing={from:room.name,to:next,exit:{x:exit.x,y:exit.y},landing:garrisonEntryTile(exit)};
            for(const c of crew)this.spec(c).roomExit=crossing;
            return garrisonTravel(creep,next,exit);
        }
        const landingTransit=transit && task.gateColumn && room.name===task.landingRoom && enemies.length;
        if(creep===front && (originTransit || landingTransit)) escortMove(front,exit,0,enemies);
        else if(creep===front)garrisonTravel(front,next,exit);
        else medic.move(medic.pos.getDirectionTo(front));
    },
    travel(creep,task,arrived) {
        if(!arrived){
            const cfg=this.config(task.roomName);
            const state=garrisonDispatchState(cfg,task.cohort);
            const fresh=garrisonFresh(cfg?.remote,GARRISON_PLAN_MAX_AGE);
            if(!cfg||cfg.active===false||state?.wave!==task.wave||(fresh&&!garrisonPreparing(cfg.remote))){
                if(creep.room.name===task.homeRoom){creep.memory.roomName=task.homeRoom;creep.popTask().addTask(UtilsTask.taskData("recycleCreep"));}
                return;
            }
            if(!fresh)return;
        }
        if (task.gateColumn && !arrived && task.portalReleased) return this.startPortal(creep,task,"member");
        const key=task.roomName+":"+task.wave+":"+creep.room.name;
        const available=this.units(task.roomName).filter(c=>{
            const s=this.spec(c);
            return !c.spawning && s.taskName==="crossShardGarrison"&&s.wave===task.wave
                && c.lastTask()?.taskName==="crossShardGarrison"&&(arrived||garrisonBodyReady(c,s.slot));
        });
        const waveCrew=garrisonBestSlots(available,c=>this.spec(c)).filter(Boolean);
        if (task.gateColumn && !arrived && waveCrew.length!==4) return;
        const crew=task.gateColumn ? waveCrew.filter(c=>columnKey(this.spec(c))===columnKey(task)) : waveCrew;
        const corridor=arrived&&garrisonCorridorAuthorized(creep.room.name,task);
        let corridorFrame;
        if(corridor){
            const frames=creep.room._garrisonCorridorFrames ||= new Map();
            if(!frames.has(task.wave))frames.set(task.wave,garrisonKeeperCombat(creep.room,waveCrew.filter(c=>c.room===creep.room)));
            corridorFrame=frames.get(task.wave);
            garrisonIssueCombat(creep,corridorFrame);
        }
        if (arrived && gateColumn(task) && task.roomExit?.to===creep.room.name &&
            creep.room.name===task.roomName) delete task.roomExit;
        const s=task.roomExit;
        if(s){
            if(creep.room.name===s.from){
                if(!arrived||garrisonCanAdvance(s.to,task,true))return garrisonTravel(creep,s.to,s.exit);
                if (gateColumn(task)) {
                    // Never strand the second member after the lead crossed.
                    if (crew.some(c=>c.room.name===s.to) && !Game.rooms[s.to]?.controller?.owner)
                        return garrisonTravel(creep,s.to,s.exit);
                    delete task.roomExit;
                    return this.travelPair(creep,task,arrived,crew,waveCrew);
                }
                return;
            }
            if(creep.room.name===s.to){
                if(gateColumn(task) && (crew.length!==2 || crew.some(c=>c.room.name!==s.to))) {
                    if (creep.pos.isBorder()) garrisonClearRail(creep);
                    return;
                }
                if(!gateColumn(task) && (crew.length!==4||crew.some(c=>c.room.name!==s.to)))return garrisonMuster(creep,task,crew.filter(c=>c.room.name===s.to));
                for(const c of crew)delete this.spec(c).roomExit;
            }
        }
        if (gateColumn(task)) return this.travelPair(creep,task,arrived,crew,waveCrew);
        if(!arrived&&task.portalReleased)return this.startPortal(creep,task,"member");
        if(crew.length!==4||crew.some(c=>c.room.name!==creep.room.name)){
            // Boosted units may gather next to their spawn or landing tile,
            // but do not travel out of that room independently — unless the
            // rest of the wave is already a room ahead on the same route, in
            // which case the laggards walk the one room that separates them
            // (see garrisonRejoinStep; otherwise nobody ever moves).
            if(arrived||garrisonBodyReady(creep,task.slot)){
                if(garrisonRejoinStep(creep,task,crew,arrived))return;
                return garrisonMuster(creep,task,crew.filter(c=>c.room.name===creep.room.name));
            }
            return this.startPortal(creep,task,"member");
        }
        const room=creep.room, seen=garrisonHostiles(room);
        const route=arrived?task.landingRoute:task.originRoute;
        const index=route?.indexOf(room.name)??-1;
        const next=route?.[index+1];
        const pivot=garrisonPivot(crew);
        if(!pivot){
            const hasSquare=garrisonMuster(creep,task,crew);
            if(!hasSquare&&corridor&&index>=0)return garrisonCorridorColumn(creep,task,crew,next,
                next===task.roomName?this.config(task.roomName)?.entryGate:undefined);
            return;
        }
        if(!corridor&&seen.some(garrisonArmed))return;
        if(index<0)return;
        const focus=corridorFrame&&[...corridorFrame.shots.values()].find(e=>e&&garrisonArmed(e));
        if(focus){
            const direction=garrisonManeuver(room,crew,[pivot],seen,focus,corridorFrame.projected,50,garrisonOwnedCover(room));
            return garrisonMoveSquare(crew,direction,key+":engage");
        }
        if(!next){
            if(arrived)return;
            const p=task.portalPath[0];
            if(crew.every(c=>garrisonRange(c,p)<=4)){
                const cfg=this.config(task.roomName);
                const state=garrisonDispatchState(cfg,task.cohort);
                if(!garrisonFresh(cfg?.remote,GARRISON_PLAN_MAX_AGE)||!cfg.remote.open)return;
                if(w31Garrison(cfg)&&state?.portalCrew?.wave!==state?.wave)
                    state.portalCrew={wave:state.wave,names:crew.map(c=>c.name)};
                for(const c of crew)this.spec(c).portalReleased=true;
                return this.startPortal(creep,task,"member");
            }
            return garrisonNavigateSquare(crew,pivot,[{pos:new RoomPosition(p.x,p.y,p.roomName),range:3}],key);
        }
        if(!garrisonCanAdvance(next,task,arrived))return;
        const pinnedNext=GARRISON_W31_ORIGIN_ROUTE[GARRISON_W31_ORIGIN_ROUTE.indexOf(room.name)+1];
        const pin=arrived&&next===task.roomName?this.config(task.roomName)?.entryGate:
            !arrived&&task.roomName==="W31N51"&&next===pinnedNext?GARRISON_W31_GATES[room.name]:undefined;
        const chosen=garrisonExitPlan(room,next,pivot,crew,pin)||[],near=chosen.find(x=>x.pos.isEqualTo(pivot));
        if(near){
            const landing={x:near.exit.x,y:near.exit.y};
            if(near.dir===LEFT)landing.x=49;else if(near.dir===RIGHT)landing.x=0;
            else if(near.dir===TOP)landing.y=49;else landing.y=0;
            const crossing={from:room.name,to:next,exit:near.exit,landing};
            for(const c of crew)this.spec(c).roomExit=crossing;
            return garrisonTravel(creep,next,near.exit);
        }
        return garrisonNavigateSquare(crew,pivot,chosen,key);
    },
    combatFrame(room) {
        if(room._garrisonCombatFrame)return room._garrisonCombatFrame;
        const cfg=this.config(room.name);
        if(!cfg||cfg.active===false||cfg.targetShard!==Game.shard.name)return;
        const keeper=garrisonKeeperConfig(cfg),intercept=this.keeperIntercept(room,keeper);
        const all=this.units(room.name).filter(c=>!c.spawning&&c.room.name===room.name
            &&this.spec(c).taskName==="crossShardGarrison"&&(intercept||!garrisonKeeperWave(keeper,this.spec(c).wave,this.spec(c).cohort)));
        if(!all.length)return;
        const waves=new Map();
        for(const c of all){
            const w=this.spec(c).wave;
            if(!waves.has(w))waves.set(w,[]);
            waves.get(w).push(c);
        }
        const ready=[...waves.entries()].map(([wave,cs])=>{
            const slots=garrisonBestSlots(cs,c=>this.spec(c)), crew=slots.filter(Boolean);
            return {wave,slots,count:crew.length,formed:!!garrisonPivot(crew)};
        });
        ready.sort((a,b)=>b.count-a.count || Number(b.formed)-Number(a.formed) || (b.wave||0)-(a.wave||0));
        const slots=ready[0].slots;
        const crew=slots.filter(Boolean);
        const w31=w31Garrison(cfg);
        const innerPosts=garrisonPositions(room,cfg,slots.length);
        const entryPosts=!w31Garrison(cfg)&&cfg.entryAnchor
            ? garrisonPositions(room,{anchor:cfg.entryAnchor,entry:garrisonEntryTile(cfg.entryGate),towerRange:19},slots.length) : [];
        const fallbackPosts=cfg.entryFallback
            ? garrisonPositions(room,{anchor:cfg.entryFallback,towerRange:16},slots.length) : innerPosts;
        const armed=room.controller?.safeMode?[]:garrisonHostiles(room);
        const cover=w31||armed.length?garrisonOwnedCover(room):null;
        const incoming=new Map(crew.map(c=>[c.name,garrisonIncomingOn(c,c.pos,armed,cover)]));
        // Damage prediction distinguishes actual attack parts; target
        // selection does not. Dismantlers, medics and scouts are fair shots.
        const weapons=new Map(crew.map(c=>[c,garrisonWeapon(c)]));
        const inRange=new Map(armed.map(enemy=>[enemy,crew.filter(c=>garrisonFirepower(weapons.get(c),garrisonRange(c,enemy))>0)]));
        const canShoot=new Set([...inRange.values()].flat().map(c=>c.name));
        const {projected,heal}=garrisonPlanHealing(crew,incoming,canShoot);
        const shotChoices=[];
        let focus, focusNet=0, bestTier=-1, best=-Infinity;
        for(const e of armed){
            // Defending movement stays fenced, but a teammate already under
            // fire on ingress is allowed to shoot without advancing.
            const shots=c=>{
                const h=heal.get(c.name),[ranged,melee]=weapons.get(c);
                return garrisonFirepower([h?.direct===false?0:ranged,h?0:melee],garrisonRange(c,e));
            };
            const shooters=inRange.get(e).filter(c=>shots(c)>0);
            if(!shooters.length)continue;
            const damage=shooters.reduce((n,c)=>n+shots(c),0)
                +(room.tower||[]).filter(t=>!t._used&&(t.store[RESOURCE_ENERGY]||0)>=10).reduce((n,t)=>n+(t.getDamageTo?.(e)||0),0);
            const repair=armed.reduce((n,h)=>{
                const d=garrisonRange(h,e);
                return n+(d<=3?garrisonPower(h,HEAL,d<=1?"heal":"rangedHeal",d<=1?12:4):0);
            },0);
            const net=garrisonDamageAfterTough(e,damage)-repair;
            const tier=net>=e.hits?2:net>0?1:0;
            const value=net+garrisonPower(e,HEAL,"heal",12)*0.3-e.hits*0.08;
            shotChoices.push({target:e,shooters,tier,value,net});
            if(tier>bestTier||tier===bestTier&&(value>best
                ||value===best&&String(e.id||e.name)<String(focus?.id||focus?.name))){
                bestTier=tier;best=value;focus=e;focusNet=net;
            }
        }
        const shots=new Map();
        // Within a tier the net damage decides: a healer that out-heals the
        // volley must not outrank a dismantler the squad can actually kill.
        shotChoices.sort((a,b)=>b.tier-a.tier||b.net-a.net||a.target.hits-b.target.hits
            ||String(a.target.id||a.target.name).localeCompare(String(b.target.id||b.target.name)));
        // Everyone who can reach the squad focus shoots it. A member with a
        // different field of fire picks the best reachable hostile instead
        // of discarding its turn for an out-of-range target.
        for(const {target,shooters} of shotChoices)
            for(const c of shooters)if(!shots.has(c.name))shots.set(c.name,target);
        const pivot=garrisonPivot(crew),formed=!!pivot;
        if(formed)delete garrisonReformRetreat[room.name];
        const underFire=w31&&crew.some(c=>incoming.get(c.name)>0);
        const intruders=w31?armed.filter(e=>w31Interior(room,e.pos)):[];
        // Sheltered regrouping applies to incoming fire. Otherwise two
        // separated friendly ramparts must not pin the squad out of range
        // of intruders already occupying the base.
        const reform=cover&&!formed&&(!intruders.length||underFire)
            ?garrisonProtectedReform(room,slots,armed,cover,innerPosts,ready[0].wave,underFire):undefined;
        const danger=armed.length&&crew.some(c=>c.hits<c.hitsMax*0.7||(projected.get(c.name)||0)>c.hits*0.22);
        if(danger&&entryPosts.every(Boolean)&&entryPosts.length===4)garrisonFallBackUntil[room.name]=Game.time+35;
        const fallBack=(garrisonFallBackUntil[room.name]||0)>Game.time;
        const hasEntry=entryPosts.length===4&&entryPosts.every(Boolean)&&
            (room.tower||[]).some(t=>(t.store?.[RESOURCE_ENERGY]||0)>=10);
        const outside=w31&&crew.every(c=>!w31Interior(room,c.pos));
        const entryRally=!!cover&&armed.length>0&&outside&&!formed;
        const firingPosts=w31&&cover&&armed.length&&crew.length===4&&!entryRally&&!reform
            ?garrisonW31FiringPosts(room,crew,intruders.length?intruders:armed,cover,!!intruders.length,armed):[];
        const posts=entryRally?garrisonW31EntryMuster(room,slots,crew,armed):firingPosts.length?firingPosts:
            hasEntry?(fallBack&&fallbackPosts.every(Boolean)&&fallbackPosts.length===4?fallbackPosts:entryPosts):innerPosts;
        // If the approach/retreat is longer than a combat maneuver, route
        // the entire 2x2 to the prepared post. The four never break to chase.
        // In peacetime the walk is always allowed: `garrisonManeuver` only
        // considers tiles within 6 of the post, so a crew that crosses the
        // border far from its post (no `entryAnchor` ⇒ no covered entry posts)
        // had no way to get there at all — four fighters stood 18 tiles short
        // for hundreds of ticks (2026-11-29 live, W31N51 at (46,17) vs (41,35)).
        const contact=!!focus||crew.some(c=>incoming.get(c.name)>0);
        const ingress=formed&&w31&&!danger&&crew.some(c=>!w31Interior(room,c.pos));
        const transfer=formed&&posts[0]&&garrisonRange(pivot,posts[0])>(firingPosts.length?1:2)
            && (firingPosts.length || fallBack || !armed.length || hasEntry
                || !contact&&crew.some(c=>!w31Interior(room,c.pos)));
        const outsideContact=outside&&contact&&!firingPosts.length;
        const direction=formed&&!transfer&&!ingress&&garrisonManeuver(room,crew,outsideContact?[pivot]:posts,armed,
            focus,projected,outsideContact?50:hasEntry?19:8,cover);
        let patient,deficit=0;
        for(const c of crew){
            const loss=projected.get(c.name), damage=incoming.get(c.name);
            if(damage<=0||loss<=c.hitsMax-c.hits)continue; // assigned heal already covers the incoming volley
            const shortfall=loss-c.hitsMax*0.55;
            if(shortfall>deficit){patient=c;deficit=shortfall;}
        }
        return room._garrisonCombatFrame={slots,posts,focus,focusNet,heal,shots,formed,direction,armed,entryRally,reform,
            towerAid:patient?{patient,deficit}:{},wave:ready[0].wave,pivot,
            // Nothing to shoot and nowhere to walk: close in on a hostile
            // instead of standing still in front of the base.
            stalled:formed&&garrisonIdleShooter(crew,shots)&&!transfer&&!reform&&!direction,
            transfer:transfer||ingress?{pivot,post:posts[0],ingress}:null};
    },
    towerFocus(room) { return this.combatFrame(room)?.focus; },
    towerAssist(room) {
        const frame=this.combatFrame(room);
        return frame?.armed.length?frame.towerAid:undefined;
    },
    towerFocusIsBreakable(room, target) {
        const f=this.combatFrame(room);
        return !!f && f.focus===target && f.focusNet>0;
    },
    towerSupplyUrgent(room) {
        const cfg=this.config(room.name);
        return !!(cfg&&cfg.active!==false&&cfg.targetShard===Game.shard.name&&!room.controller?.safeMode
            &&garrisonHostiles(room).some(garrisonArmed));
    },
    defend(creep,task) {
        if(Game.shard.name===task.originShard&&task.portalPath)return this.travel(creep,task,false);
        if(task.targetShard&&Game.shard.name!==task.targetShard)return;
        const order=gateColumn(task) && this.config(task.roomName);
        if (order && task.escort && escortStep(this,order,task)) return;
        // A pre-upgrade patrol may already be across the exit when code reloads.
        if (order?.guardPatrol?.wave===task.wave && guardPostRoom(order)===task.roomName) {
            if (creep.room.name===order.guardPatrol.room) {
                if (creep.getActiveBodyparts(HEAL)) creep.heal(creep);
                return garrisonTravel(creep,task.roomName,order.guardPatrol.gate);
            }
            if (order.guardPatrol.names.every(n=>!Game.creeps[n] || Game.creeps[n].room.name===task.roomName))
                delete order.guardPatrol;
        }
        const patrol=order && Game.flags?.[guardFlagName(order)];
        if (patrol?.memory?.nodePatrol?.length && guardPostRoom(order)!==task.roomName
            && patrolStep(this,creep,task,order,patrol)) return;
        const postRoom=order ? guardPostRoom(order) : task.roomName;
        if(creep.room.name!==postRoom){
            if(creep.hits<creep.hitsMax)creep.heal(creep);
            if(task.landingRoute)return this.travel(creep,task,true);
            // Existing stationary garrisons without the new route remain
            // compatible, but an unexpected new landing is not chased.
            if(!task.landingRoute)creep.moveTo(new RoomPosition(25,25,task.roomName));
            return;
        }
        // Clear the rail independently of flag presence, combat and
        // execution order. The last arriving medic may be the only unit
        // on an exit, with its partner already two tiles inside.
        if (task.gateColumn && task.formation==="A2H2" && creep.pos.isBorder?.()
            && creep.pos.nearPos && (creep.room.controller?.my || postRoom!==task.roomName)) {
            if (creep.getActiveBodyparts(HEAL)) creep.heal(creep);
            const pair=this.pairRoster(creep.room,task.roomName).get(columnKey(task));
            return garrisonClearRail(creep,pair?.[1-task.slot%2]);
        }
        // A member that already landed stands on the entry tile and blocks the
        // rest of its wave: clear the door while anyone is still outside.
        if(!(creep.pos.x>0&&creep.pos.y>0&&creep.pos.x<49&&creep.pos.y<49)
            &&this.units(task.roomName).some(c=>!c.spawning&&c.room.name!==creep.room.name
                &&this.spec(c).wave===task.wave)){
            // Fan the four out by slot: a single shared tile would make the
            // second arrival block the door again.
            const [dx,dy]=GARRISON_OFFSETS[task.slot]||[0,0];
            if (task.formation==="A1H1" && creep.pos.nearPos) {
                if (creep.getActiveBodyparts(HEAL)) creep.heal(creep);
                return garrisonClearRail(creep);
            }
            const x=(creep.pos.x===49?47:creep.pos.x===0?2:creep.pos.x)+dx;
            const y=(creep.pos.y===49?47:creep.pos.y===0?2:creep.pos.y)+dy;
            return creep.moveTo(new RoomPosition(x,y,postRoom),{range:0,maxRooms:1,reusePath:3});
        }
        if (gateColumn(task)) {
            const room=creep.room, pair=this.pairRoster(room,task.roomName).get(columnKey(task));
            if (postRoom!==task.roomName && !validGuardPost(room,order)) return;
            if (task.roomExit?.to===room.name) delete task.roomExit;
            if (pair && !pair.acted) {
                const cfg=this.config(task.roomName);
                if(!cfg || cfg.active===false)return;
                const groups=this.pairRoster(room,task.roomName);
                const visible=room.controller?.safeMode ? [] : garrisonHostiles(room).filter(c =>
                    !c.spawning && !c.pos.coverRampart?.()
                    && (garrisonArmed(c) || c.getActiveBodyparts(HEAL) > 0 || c.getActiveBodyparts(WORK) > 0));
                if (task.formation==="A2H2" && runGateColumnSquad(room,cfg,groups,visible,postRoom!==task.roomName)) return;
                pair.acted=true;
                if (portalPost(cfg) && !guardRoom(room,cfg)) {
                    for (const c of pair) if(c) garrisonSoloCombat(c,room);
                    return;
                }
                const seats=pairPosts(room,cfg,groups).get(columnKey(task));
                runGatePair(room,pair,cfg,seats);
            }
            return;
        }
        const keeper=garrisonKeeperConfig(this.config(task.roomName));
        if(garrisonKeeperWave(keeper,task.wave,task.cohort)&&!this.keeperIntercept(creep.room,keeper)
            &&this.keeperFrame(creep.room)?.byWave.has(task.wave))
            return this.defendKeeper(creep,task,creep.room);
        const f=this.combatFrame(creep.room);
        if(!f){garrisonSoloCombat(creep,creep.room);return;}
        const i=task.slot,other=f.slots[i],post=f.posts[i];
        if(other!==creep){
            // A wave that is not the frame's squad still fights: an idle
            // defender next to the enemy is the failure this guards against.
            garrisonSoloCombat(creep,creep.room);
            if((task.wave||0)>(f.wave||0)){
                const batch=this.units(task.roomName).filter(c=>c.room.name===creep.room.name&&this.spec(c).wave===task.wave);
                return garrisonMuster(creep,task,batch,this.config(task.roomName)?.anchor||{x:41,y:35});
            }
            if(!f.armed.length&&other&&f.slots.every(Boolean)){
                creep.popTask().addTask(UtilsTask.taskData("recycleCreep"));
            } else if(creep.hits<creep.hitsMax)creep.heal(creep);
            return;
        }
        garrisonIssueCombat(creep,f);
        if(garrisonKiteStep(creep,f.armed))return;
        if(f.transfer)garrisonNavigateSquare(f.slots,f.transfer.pivot,
            f.transfer.post?[{pos:f.transfer.post,range:0}]:[],task.roomName+":post-transfer",
            f.transfer.ingress?garrisonIngressGoals:undefined,false,garrisonContactGoals);
        else if(f.stalled)garrisonNavigateSquare(f.slots,f.pivot,[],task.roomName+":contact",
            undefined,false,garrisonContactGoals);
        else if(f.formed)garrisonMoveSquare(f.slots,f.direction,task.roomName+":combat");
        else if(f.reform) {
            const step=f.reform.steps.get(creep.name);
            if(step&&!creep.fatigue)creep.move(creep.pos.getDirectionTo(step.x,step.y));
        } else if(post&&garrisonRange(creep,post)>0) {
            // Moving individually here only reforms a broken square. Combat
            // advance and retreat are issued through WarTeamCore together.
            garrisonStepToPost(creep,post,f.entryRally);
        }
        if(!f.shots.size&&f.armed.length&&creep.room._garrisonSquareTick!==Game.time)
            garrisonFileToContact(creep,f.slots.filter(Boolean),f.armed);
    },
    exec() {
        if(Game.time%GARRISON_EXEC_INTERVAL!==0) {
            // Retry before background jobs can take a newly idle spawn.
            // Keep scouting, audits and idle garrisons on the normal cadence.
            for (const cfg of Object.values(Memory[GARRISON_MEMORY_KEY]||{})) {
                // An observer's view may last only one tick between audits.
                if(cfg?.active && cfg.targetShard===Game.shard.name && cfg.audit?.waitPortal) {
                    if(Game.rooms[cfg.landingRoom||cfg.landingRoute?.[0]]) this.audit(cfg);
                    continue;
                }
                if (!cfg?.active || cfg.originShard!==Game.shard.name || !gatePair(cfg)
                    || cfg.formation!=="A1H1" || cfg.dispatchError!=="waiting spawn capacity") continue;
                const room=Game.rooms[cfg.spawnRoom];
                if (room?.spawn?.some(s=>!s.spawning && !room.spawnedMap?.[s.id] && s.isActive()))
                    this.ensure(cfg);
            }
            return;
        }
        if(Game.time%200===0)for(const cache of [garrisonTravelPaths,garrisonMusterCache,garrisonPostCache])
            for(const [k,v] of Object.entries(cache))if(Game.time-v.tick>600)delete cache[k];
        for(const cfg of Object.values(Memory[GARRISON_MEMORY_KEY]||{})){
            if(!cfg||!cfg.roomName)continue;
            if(cfg.active===false){
                const lead=garrisonSafeLead(cfg);
                if((!w31Garrison(cfg)&&!lead)||Game.shard.name!==cfg.targetShard||!Number.isInteger(cfg.armAfterSafeMode)
                    ||Game.time<cfg.armAfterSafeMode-lead)continue;
                const room=Game.rooms[cfg.roomName];
                if(!room?.controller?.my||(room.controller.safeMode||0)>lead)continue;
                cfg.active=true;
                cfg.armedFor=cfg.armAfterSafeMode;
                delete cfg.armAfterSafeMode;
                delete cfg.audit;
            }
            if(Game.shard.name===cfg.targetShard)this.audit(cfg);
            if(Game.shard.name===cfg.originShard){
                this.ensure(cfg);
                if(!gatePair(cfg) && cfg.guard?.enabled===true)this.ensure(cfg,"defense");
            }
        }
    },
};

Creep.prototype.registerCrossShardGarrison = function () {
    const t=(this.memory.tasks||[])[0];
    if(t?.taskName==="crossShardGarrison"||t?.taskName==="crossShardGarrisonScout"){
        this.memory.garrisonRoom=t.garrisonRoom||t.roomName;
        this.memory.garrisonSlot=t.slot;
    }
};
Creep.prototype.crossShardGarrison = function () { garrisonPro.defend(this,this.lastTask()); };
Creep.prototype.crossShardGarrisonScout = function () { garrisonPro.scout(this,this.lastTask()); };

global.missionFunc=global.missionFunc||{};
global.missionFunc.retirePortalGuard=d=>garrisonPro.retire(d);
global.missionFunc.crossShardEscortReady=d=>garrisonPro.receiveEscort(d);
global.missionFunc.crossShardGarrisonPlan=d=>garrisonPro.receivePlan(d);
global.missionFunc.crossShardGarrisonLanding=d=>garrisonPro.receivePlan(d,true);
global.CrossShardGarrison=garrisonPro;
