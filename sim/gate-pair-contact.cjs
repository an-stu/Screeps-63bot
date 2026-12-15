// Run with SCREEPS_ENGINE set to the installed @screeps/engine directory.
// Resolve simultaneous melee + retaliation + healing with the actual server
// processors. No server state or database is loaded. The moving healer case also resolves movement.
const assert = require("node:assert/strict");
const path = require("node:path");
const vm = require("node:vm");
const fs = require("node:fs");
const engine = process.env.SCREEPS_ENGINE;
assert.ok(engine, "Set SCREEPS_ENGINE to the private server engine directory");
process.env.DRIVER_MODULE ||= "@screeps/driver";
const intent = name => require(path.resolve(engine, "src/processor/intents",name));
const C = require(path.resolve(engine,"src/utils")).getDriver().constants;
const attack = intent("creeps/attack"), heal = intent("creeps/heal"), tick = intent("creeps/tick");
const source = fs.readFileSync(process.argv[2] || path.join(__dirname,"../modules/team_raL1.js"),"utf8");
const context = {...C, ManagerCreeps:{calcBodyPart:pairs=>pairs.flatMap(([t,n])=>Array(n).fill(t))}, Creep:function(){}, Game:{time:1,shard:{name:"shard2"}}, Memory:{}};
context.global=context;
vm.runInNewContext(source,context);
const boost = {ranged_attack:"XKHO2",tough:"XGHO2",attack:"XUH2O",heal:"XLHO2",move:"XZHO2"};
const repeat = (part,n) => Array(n).fill(part);
const enemyBody = [...repeat("tough",10), ...repeat("move",9), ...repeat("attack",30),"move"];
const healBody = [...repeat("move",7), ...repeat("heal",30),"move"];
function encounter(enemyAction, control=false, silent=false) {
    const roomObjects={}, events=[];
    const scope={roomObjects,gameTime:1,roomController:{user:"home"},eventLog:events,
        bulk:{update(){},remove(){},insert(){}}};
    const room={name:"W31N51",controller:scope.roomController,
        getHostileCreeps:()=>[roomObjects.zergling,roomObjects.transfuser,roomObjects.zergling2].filter(Boolean)};
    function unit(name,user,parts,x,y) {
        const pos={x,y,roomName:room.name,
            getRangeTo(o){return Math.max(Math.abs(x-o.x),Math.abs(y-o.y));},
            isNearTo(o){return this.getRangeTo(o)<=1;},inRangeTo(o,r){return this.getRangeTo(o)<=r;}};
        const data=roomObjects[name]={_id:name,name,user,type:"creep",room:room.name,x,y,
            body:Array.from(parts,type=>({type,hits:100,boost:boost[type]})),hits:parts.length*100,
            hitsMax:parts.length*100,store:{},ageTime:1501,_ticksToLive:1500,fatigue:0,actionLog:{}};
        const creep={name,id:name,x,y,pos,room,body:data.body,memory:{},get hits(){return data.hits;},hitsMax:data.hitsMax,
            getActiveBodyparts(p){return data.body.filter(b=>b.type===p&&b.hits>0).length;},
            rangedAttack(o){intent("creeps/rangedAttack")(data,{id:o.name},scope);},attack(o){attack(data,{id:o.name},scope);return C.OK;},heal(o){heal(data,{id:o.name},scope);}};
        // Enemy scans use the same active-part/position view as the runtime.
        data.getActiveBodyparts=creep.getActiveBodyparts; data.pos=pos;
        return creep;
    }
    const heavy=enemyAction==="heavy";
    const design = i=>context.garrisonBodySpec(i,"A1H1",true,heavy).body;
    const a=unit("front","home",design(0),48,18);
    const h=unit("medic","home",design(1),47,18);
    const z=unit("zergling","away",enemyBody,49,18);
    const t=unit("transfuser","away",healBody,49,19);
    if (enemyAction==="outmatched") {
        const threats=room.getHostileCreeps();
        assert.ok(context.gateTradeSafe(a,h,roomObjects.zergling,threats));
        // A damaged front cannot survive both the enemy attack and hit-back.
        roomObjects.front.hits=1800;
        for (const part of roomObjects.front.body.slice(0,32)) part.hits=0;
        assert.ok(!context.gateTradeSafe(a,h,roomObjects.zergling,threats));
        const moves=[];
        for(const c of [a,h]){
            c.move=dir=>moves.push(dir);
            c.pos.getDirectionTo=p=>(p.pos||p).x<c.pos.x?7:3;
        }
        h.pos.nearPos=()=>[{x:46,y:18,isBorder:()=>false,walkable:()=>true}];
        context.runGatePair(room,[a,h],{keeper:{x:46,y:18}});
        assert.ok(!roomObjects.front._attack);
        assert.deepEqual(moves,[7,7],"retreat together instead of swapping");
        console.log(JSON.stringify({enemyAction,moves}));
        return;
    }
    if (enemyAction==="runner" || heavy) {
        delete roomObjects.transfuser;
        const runner=unit("zergling","away",[...repeat("tough",12),...repeat("move",9),
            ...repeat("ranged_attack",heavy?2:4),...repeat("heal",heavy?25:24),...repeat("move",heavy?2:1)],38,29);
        room.controller.my=true;
        const movement=intent("movement");
        const group=[a,h,runner];
        for (const [i,c] of group.entries()) {
            const obj=roomObjects[c.name];
            obj.x=[37,36,38][i];obj.y=29;
            c.pos.getRangeTo=o=>context.garrisonRange(c,o);
            c.pos.getDirectionTo=o=>o.x>c.pos.x?3:7;
            c.move=direction=>{intent("creeps/move")(obj,{direction},scope);return C.OK;};
        }
        scope.bulk.update=(obj,delta)=>{if(delta.x!=null){obj.x=delta.x;obj.y=delta.y;}};
        for(let i=1;i<=15;i++) {
            context.Game.time=scope.gameTime=i;
            for(const c of group) {
                const obj=roomObjects[c.name];
                c.pos.x=c.x=obj.x;c.pos.y=c.y=obj.y;c.fatigue=obj.fatigue;
                for(const part of obj.body)delete part._oldHits;
            }
            movement.init(roomObjects,"0".repeat(2500));
            assert.equal(context.garrisonRange(a,runner),1);
            assert.equal(context.garrisonRange(a,h),1);
            context.runGatePair(room,[a,h],{roomName:room.name});
            runner.rangedAttack(h);runner.heal(runner);
            if(i!==3)runner.move(3);
            movement.check(false);
            for(const obj of Object.values(roomObjects))tick(obj,scope);
            if(!roomObjects.zergling) {
                assert.ok(roomObjects.front.x>40);
                return console.log(JSON.stringify({enemyAction,ticks:i,x:roomObjects.front.x}));
            }
        }
        assert.fail("moving 24H runner escaped");
    }
    if (enemyAction==="stomper") {
        delete roomObjects.transfuser;
        const target=unit("zergling","away",[...repeat("tough",12),...repeat("move",9),
            ...repeat("ranged_attack",4),...repeat("heal",24),"move"],49,18);
        for(let i=1;i<=30;i++) {
            scope.gameTime=i;
            for(const c of Object.values(roomObjects)) for(const part of c.body)delete part._oldHits;
            intent("movement").init(roomObjects,"0".repeat(2500));
            context.runGatePair(room,[a,h],{keeper:{x:46,y:18}});
            target.rangedAttack(h);target.heal(target);
            for(const obj of Object.values(roomObjects))tick(obj,scope);
            assert.ok(roomObjects.front && roomObjects.medic);
            if(!roomObjects.zergling) return console.log(JSON.stringify({enemyAction,ticks:i,medic:h.hits}));
        }
        assert.fail("24H self-heal was not broken");
    }
    if (enemyAction==="double") {
        // Both enemy melee creeps are adjacent. The production code should
        // survive this tick without an extra hit-back and order a retreat.
        const z2=unit("zergling2","away",enemyBody,49,17);
        const t2=unit("transfuser2","away",healBody,49,16);
        const retreat=[];
        h.pos.nearPos=()=>[{x:46,y:18,isBorder:()=>false,walkable:()=>true}];
        for(const c of [a,h]) {
            c.pos.getDirectionTo=target=>(target.x<c.pos.x?7:3);
            c.move=d=>retreat.push(d);
        }
        intent("movement").init(roomObjects,"0".repeat(2500));
        context.runGatePair(room,[a,h],{keeper:{x:46,y:18}});
        z.attack(a);z2.attack(a);t.heal(z);t2.heal(z2);
        for(const obj of Object.values(roomObjects))tick(obj,scope);
        assert.deepEqual(retreat,[7,7]);
        assert.ok(a.hits>0);
        console.log(JSON.stringify({enemyAction,frontAfterFirstTick:a.hits,retreat}));
        return;
    }
    const history=[];
    for(let i=0;i<10 && roomObjects.front && roomObjects.transfuser;i++) {
        scope.gameTime=i+1;
        // Internal old hits apply within one processor tick only.
        for(const c of Object.values(roomObjects))for(const part of c.body)delete part._oldHits;
        intent("movement").init(roomObjects,"0".repeat(2500));
        if(control) a.attack(z);
        else context.runGatePair(room,[a,h],{keeper:{x:46,y:18}});
        const swings = typeof enemyAction==="number" ? (enemyAction & (1<<i))
            : enemyAction==="attack" || (enemyAction==="delay" && i>0);
        if(roomObjects.zergling && swings) z.attack(a);
        t.heal(roomObjects.zergling ? z : t);
        for(const obj of Object.values(roomObjects))tick(obj,scope);
        history.push([a.hits,z.hits,t.hits]);
    }
    if(!silent)console.log(JSON.stringify({enemyAction,control,history,survivors:Object.keys(roomObjects)}));
    if(control) assert.ok(!roomObjects.front,"without the medic the exchange is lethal");
    else assert.ok(roomObjects.front && roomObjects.medic && !roomObjects.zergling && !roomObjects.transfuser,
        "staying in contact must cost both enemies, pattern "+enemyAction);
    return history;
}
for (const action of ["attack","hold","delay"]) encounter(action);
encounter("attack",true);
encounter("double");
encounter("stomper");
encounter("runner");
encounter("heavy");
encounter("outmatched");

// Enumerate every decision to use or withhold an attack during the first
// five ticks. The opponent always heals the attacker if it is still alive.
const results=Array.from({length:32},(_,i)=>encounter(i,false,true));
console.log(JSON.stringify({patterns:results.length,
    longest:Math.max(...results.map(r=>r.length)),
    lowestFront:Math.min(...results.flat().map(r=>r[0]))}));
