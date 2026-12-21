const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const code=fs.readFileSync(path.join(__dirname,"../modules/strategy_raL6.js"),"utf8");
const coordination=fs.readFileSync(path.join(__dirname,"../modules/strategy_raLCombat.js"),"utf8");
const prefix="raL6_W31N55_crossShard&s3W30N50-s2W30N50_keeper_";
const post="W30N52", stage="W30N51";
const body=Object.entries({tough:[4,"XGHO2"],ranged_attack:[27,"XKHO2"],move:[10,"XZHO2"],heal:[9,"XLHO2"]})
    .flatMap(([type,[n,boost]])=>Array.from({length:n},()=>({type,boost,hits:100})));
function fixture() {
    const memory={raL6Control:"W31N51"}, fires=[], heals=[], moves=[];
    const R=(x,y,roomName)=>({x,y,roomName});
    const enemy=(name="Hydralisk",x=1,y=12)=>({
        name,owner:{username:"zGeneral"},body:[{type:"ranged_attack",hits:100}],pos:R(x,y,post),
    });
    const targets=[enemy()];
    const rooms={
        W31N51:{controller:{my:true,safeMode:0}},
        [post]:{name:post,find:type=>type===2 ? Object.values(game.creeps).filter(c=>c.room.name===post) : targets},
        [stage]:{name:stage},
    };
    const game={
        time:100,shard:{name:"shard2"},rooms,creeps:{},
        flags:{
            [prefix+"1"]:{name:prefix+"1",pos:R(3,12,post)},
            [prefix+"2"]:{name:prefix+"2",pos:R(3,11,post)},
        },
        map:{getRoomTerrain:()=>({get:()=>0}),describeExits:n=>n===stage?{1:post}:{5:stage}},
    };
    function RoomPosition(x,y,n){return R(x,y,n);}
    function add(slot,room,x,y) {
        const t={taskName:"raL6Keeper",slot,flagName:prefix+slot};
        const c={
            name:"fighter-"+slot,hits:5000,hitsMax:5000,ticksToLive:1000,body,room:rooms[room],pos:R(x,y,room),
            memory:{tasks:[t]},
            heal:member=>heals.push(member.name),rangedAttack:h=>fires.push([slot,h.name]),
            moveTo:p=>{moves.push([slot,p.roomName,p.x,p.y]);return 0;},
            popTask(){this.memory.tasks.pop();return this;},
            addTask(task){this.memory.tasks.push(task);return this;},
        };
        c.pos.findClosestByPath=()=>({x:12,y:49});
        game.creeps[c.name]=c;
        return c;
    }
    const ctx={
        Game:game,Memory:memory,RoomPosition,Creep:function(){},FIND_HOSTILE_CREEPS:1,FIND_MY_CREEPS:2,OK:0,
        UtilsTask:{taskData:taskName=>({taskName})},
        TOUGH:"tough",RANGED_ATTACK:"ranged_attack",MOVE:"move",HEAL:"heal",ATTACK:"attack",
        TOP:1,RIGHT:3,BOTTOM:5,LEFT:7,ERR_NO_PATH:-2,
    };
    ctx.global=ctx;
    Object.assign(ctx, {ATTACK_POWER:30, RANGED_ATTACK_POWER:10, HEAL_POWER:12, RANGED_HEAL_POWER:4});
    vm.runInNewContext("(()=>{" + fs.readFileSync(path.join(__dirname, "../modules/war_damageCal.js"), "utf8") + "})();", ctx);
    vm.runInNewContext(coordination,ctx,{filename:"strategy_raLCombat.js"});
    vm.runInNewContext(code,ctx,{filename:"strategy_raL6.js"});
    return {game,memory,targets,enemy,fires,heals,moves,add,act:c=>ctx.RaL6Keeper.defend(c,c.memory.tasks[0]),
        next(){game.time++;delete game._raL6View;}};
}

test("members enter independently, attack from their own posts, and share a reachable focus",()=>{
    const f=fixture();
    const a=f.add(1,stage,11,3);
    f.act(a);
    assert.deepEqual(f.moves,[[1,stage,11,0]],"first member must not wait for the second");
    assert.deepEqual(f.fires,[]);
    assert.equal(f.memory.raL6KeeperPair,undefined);
    const b=f.add(2,stage,12,3);
    f.moves.length=0;
    f.next();
    f.act(a); f.act(b);
    assert.deepEqual(f.moves,[[1,stage,11,0],[2,stage,12,0]]);
    assert.deepEqual(f.fires,[]);
    a.room=f.game.rooms[post];
    Object.assign(a.pos,{x:3,y:12,roomName:post});
    f.next();
    f.act(a);
    assert.deepEqual(f.fires,[[1,"Hydralisk"]],"the posted keeper fights while its partner is still travelling");
    assert.equal(f.memory.raL6KeeperPair,undefined,"a posted member alone is not a ready pair");
    b.room=f.game.rooms[post];
    Object.assign(b.pos,{x:3,y:11,roomName:post});
    f.next();
    f.act(a); f.act(b);
    assert.deepEqual(f.fires,[[1,"Hydralisk"],[1,"Hydralisk"],[2,"Hydralisk"]]);
    assert.equal(f.memory.raL6KeeperPair,"fighter-1:fighter-2");
    assert.ok(f.heals.length>=6,"both issue heal from full health");
    f.next();
    f.targets.push(f.enemy("Second"));
    f.act(a); f.act(b);
    assert.equal(f.fires.length,3,"never start a 2-v-2");
    f.next();
    delete f.game.flags[prefix+"2"];
    f.act(a); f.act(b);
    assert.equal(f.fires.length,3,"one remaining post still does not open a multi-target fight");
    assert.equal(f.memory.raL6KeeperPair,undefined);
});

test("removing a flag leaves one independently firing post and retires its former keeper",()=>{
    const f=fixture();
    f.game.rooms.W31N51.spawn=[{id:"spawn"}];
    const a=f.add(1,post,3,12), b=f.add(2,post,3,11);
    f.act(a); f.act(b);
    assert.deepEqual(f.fires,[[1,"Hydralisk"],[2,"Hydralisk"]]);
    delete f.game.flags[prefix+"2"];
    f.next();
    f.act(a); f.act(b);
    assert.deepEqual(f.fires,[[1,"Hydralisk"],[2,"Hydralisk"],[1,"Hydralisk"]]);
    assert.deepEqual(f.heals,[a.name,b.name,a.name,b.name]);
    assert.equal(f.memory.raL6KeeperPair,undefined);
    assert.equal(b.memory.roomName,"W31N51");
    assert.equal(b.memory.tasks[0].taskName,"recycleCreep");
});

test("safe mode still stops deployment even if both are in the passage room",()=>{
    const f=fixture();
    const a=f.add(1,stage,11,3), b=f.add(2,stage,12,3);
    f.game.rooms.W31N51.controller.safeMode=20;
    f.act(a); f.act(b);
    assert.deepEqual(f.moves,[]);
    assert.deepEqual(f.fires,[]);
    assert.equal(f.memory.raL6KeeperPair,undefined);
});
