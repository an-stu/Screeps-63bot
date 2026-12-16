// Offline @screeps/engine intent stress test. Stack NPCs for maximum
// simultaneous direct healing and melee exposure. Gaps model lost shots.
const assert = require("node:assert/strict");
const path = require("node:path");
process.env.DRIVER_MODULE ||= "@screeps/driver";
const intent = name => require(path.resolve(process.env.SCREEPS_ENGINE,"src/processor/intents",name));
const repeat = (type,n,boost) => Array.from({length:n},()=>({type,hits:100,boost}));
const parts = {
    a:boost=>[...repeat("tough",2,boost?"GO":undefined),...repeat("move",4),
        ...repeat("ranged_attack",1,boost?"KO":undefined),...repeat("work",1,boost?"ZH":undefined),
        ...repeat("attack",1,boost?"UH":undefined)],
    r:boost=>[...repeat("tough",2,boost?"GO":undefined),...repeat("move",4),...repeat("ranged_attack",3,boost?"KO":undefined)],
    h:boost=>[...repeat("move",4),...repeat("heal",5,boost?"LO":undefined)]
};
function run(order,ra,delay) {
    const roomObjects={},scope={roomObjects,roomController:{},eventLog:[],bulk:{update(){},remove(){},insert(){}}};
    function add(id,body) {
        return roomObjects[id]={_id:id,name:id,type:"creep",user:id==="hero"?"home":"2",room:"E1S1",
            x:id==="hero"?24:25,y:25,body,hits:body.length*100,hitsMax:body.length*100,
            store:{},ageTime:1501,fatigue:0,actionLog:{}};
    }
    const hero=add("hero",ra===0?[...repeat("move",25),...repeat("attack",25)]:[...repeat("move",25),...repeat("ranged_attack",ra),...repeat("heal",25-ra)]);
    for(const id of order) add(id,[...parts[id[0].toLowerCase()](id[0]===id[0].toUpperCase()),...repeat("move",1)]);
    let min=5000,wait=delay;
    for(let i=1;i<=180 && roomObjects.hero;i++) {
        scope.gameTime=i;
        const id=order.find(k=>roomObjects[k]);
        if(!id)return {ticks:i-1,min};
        for(const c of Object.values(roomObjects))for(const p of c.body)delete p._oldHits;
        intent("movement").init(roomObjects,"0".repeat(2500));
        if(wait<=0)intent(ra?"creeps/rangedAttack":"creeps/attack")(hero,{id},scope);
        wait--;
        if(ra)intent("creeps/heal")(hero,{id:"hero"},scope);
        for(const k of order)if(roomObjects[k]) {
            const c=roomObjects[k];
            if(k[0].toLowerCase()==="h")intent("creeps/heal")(c,{id},scope);
            else {
                intent("creeps/rangedAttack")(c,{id:"hero"},scope);
                if(k.toLowerCase()==="a")intent("creeps/attack")(c,{id:"hero"},scope);
            }
        }
        for(const c of Object.values(roomObjects))intent("creeps/tick")(c,scope);
        min=Math.min(min,hero.hits);
        if(!roomObjects[id])wait=delay;
    }
    return {ticks:Infinity,min};
}
const perm=s=>s.length?[...s].flatMap(k=>perm(s.replace(k,"")).map(t=>[k,...t])):[[]];
for(const wave of ["arhH","aRh"])for(const ra of [21,22,23]) {
    const rows=perm(wave).flatMap(order=>[0,2,5].map(delay=>run(order,ra,delay)));
    assert.ok(rows.every(r=>r.min>1750 && r.ticks<130));
    console.log({wave,ra,count:rows.length,wins:rows.filter(r=>isFinite(r.ticks)).length,
        lowest:Math.min(...rows.map(r=>r.min)),longest:Math.max(...rows.map(r=>r.ticks))});
}

// Prioritize the hybrid, then clear its escorts. Include lost approach
// ticks with continuous incoming fire, even before first contact.
for(const wave of [["A","h","h2","H","H2"],["a","h","h2","H"]]) {
    const rows=[0,2,5,10,15].map(delay=>run(wave,0,delay));
    console.log(wave,rows);
    assert.ok(rows.every(r=>r.min>1750 && r.ticks<100));
}
