// raL1–5 share the raL1 task; raL6 joins only from an authorized post.
// A task's home room is not its current room, and garrison/scout tasks are separate.
const gap = (a,b) => Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y));
const active = (c,type) => c.body?.some(p=>p.type===type&&p.hits>0);
const activeTask = c => {
    const tasks=c.memory?.tasks;
    return !c.spawning&&tasks?.length===1 ? tasks[0] : undefined;
};

function state(room) {
    if(room._raLCombat?.tick===Game.time) return room._raLCombat;
    const members=[];
    for(const c of room.find(FIND_MY_CREEPS)) {
        if(c.room.name!==room.name) continue;
        const task=activeTask(c);
        const keeper=task?.taskName==="raL6Keeper";
        if(keeper ? !global.RaL6Keeper?.isPosted(c) : task?.taskName!=="raL1"||!Game.flags[task.id]) continue;
        members.push({c,keeper,ranged:active(c,RANGED_ATTACK),melee:active(c,ATTACK),heal:active(c,HEAL)});
    }
    return room._raLCombat={tick:Game.time,members};
}

function hostiles(room) {
    const s=state(room);
    return s.hostiles??=room.find(FIND_HOSTILE_CREEPS);
}

function focus(c) {
    const room=c.room, s=state(room);
    if(s.members.length<2) return;
    if(!s.volley) {
        const enemies=hostiles(room);
        const manual=global.raL1Target&&Game.getObjectById(global.raL1Target)?.pos?.roomName===room.name;
        const candidates=[];
        for(const enemy of enemies) {
            if(enemy.spawning||enemy.owner?.username==="lp136"||enemy.pos.coverRampart?.()) continue;
            const shooters=s.members.filter(m=>{
                const d=gap(m.c.pos,enemy.pos);
                if(!(m.ranged&&d<=3)&&!(m.melee&&d<=1)) return false;
                return m.keeper ? global.RaL6Keeper.canShoot(m.c,enemy,enemies) : !manual;
            });
            if(shooters.length<2) continue;
            const {power, volleyScore}=WarDamageCal;
            const raw=shooters.reduce((sum,m)=>{
                const p=power(m.c);
                return sum+(p.ranged || p.melee);
            },0);
            const score=volleyScore(enemy,raw,enemies);
            candidates.push({target:enemy,shooters,score});
        }
        // Preserve the largest reachable volley within the same class.
        candidates.sort((a,b) => Number(b.score>0)-Number(a.score>0)
            || b.shooters.length-a.shooters.length || b.score-a.score
            || a.target.hits-b.target.hits
            || String(a.target.id??a.target.name).localeCompare(String(b.target.id??b.target.name)));
        s.volley=candidates[0] || {shooters:[]};
    }
    return s.volley.shooters.some(m=>m.c===c) ? s.volley.target : undefined;
}

function healAlly(c) {
    if(c.hits<c.hitsMax) return false; // retain each raL's self-heal when wounded
    const room=c.room, s=state(room);
    if(s.members.length<2) return false;
    const own=s.members.find(m=>m.c===c);
    if(!own?.heal) return false;
    let patient, distance, missing=0;
    for(const m of s.members) {
        if(m.c===c) continue;
        const d=gap(c.pos,m.c.pos), deficit=m.c.hitsMax-m.c.hits;
        if(d<=3 && (deficit>missing || deficit===missing && deficit>0 && d<distance)) {
            patient=m.c; distance=d; missing=deficit;
        }
    }
    if(!patient) return false;
    // A healthy raL under fire still pre-heals itself; a melee unit in contact
    // must not cancel its own ATTACK with an ally HEAL intent.
    if(room.controller?.owner&&!room.controller.my&&room.tower?.length) return false;
    if(hostiles(room).some(e=>{
        const d=gap(c.pos,e.pos);
        return own.melee&&d<=1 || active(e,RANGED_ATTACK)&&d<=4 || active(e,ATTACK)&&d<=2;
    })) return false;
    return (distance<=1 ? c.heal(patient) : c.rangedHeal(patient))===OK;
}

global.RaLCombat={focus,healAlly,hostiles};
