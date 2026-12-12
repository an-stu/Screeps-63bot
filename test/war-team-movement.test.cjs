const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const file = path.join(__dirname, '../modules/war_teamCore.js');
const context = {Creep: function () {}, Game:{time:1000}, UtilsTask:{taskData:taskName=>({taskName})}};
context.global = context;
vm.runInNewContext(`
    Array.prototype.head = function () { return this[0]; };
    Array.prototype.contains = function (v) { return this.includes(v); };
    ${fs.readFileSync(file, 'utf8')}
`, context, {filename:file});

const calls = [];
function point(x, y) {
    return {x, y, roomName:'W1N1', isCrossRoomNearTo(other) { return this.crossRoomGetRangeTo(other) <= 1; },
        crossRoomGetRangeTo(other) { const p = other.pos || other; return Math.max(Math.abs(x-p.x),Math.abs(y-p.y)); },
        getRangeTo(other) { const p = other.pos || other; return Math.max(Math.abs(x-p.x),Math.abs(y-p.y)); }};
}
const members = [[16,23], [16,22], [17,20], [18,19]].map(([x,y],i) => ({
    id: i, pos: point(x,y), memory: {}, ticksToLive: 900,
    moveTo(target, opts) { calls.push([i,target.id,opts?.range]); },
}));
members.head = () => members[0];
const flag = {id:'target', pos:point(2,22), _creeps:members};

context.WarTeamCore.action.team4together(flag);
assert.deepEqual(calls, [[2,1,1]], 'one gap closes without shuffling the already adjacent front pair or dragging the tail');

calls.length = 0;
members[2].pos = point(16,21);
context.WarTeamCore.action.team4together(flag);
assert.deepEqual(calls, [[3,2,1]], 'the next member joins the stationary column');

calls.length = 0;
members[3].pos = point(16,20);
context.WarTeamCore.action.team4together(flag);
assert.deepEqual(calls, [[0,'target',undefined],[1,0,undefined],[2,1,undefined],[3,2,undefined]],
    'once all members are adjacent the whole column resumes moving towards the flag');

const strict = {memory:{requireFullT3:true}};
const full = {id:'full', body:Array.from({length:50},()=>({boost:'XLHO2'})), memory:{}, headTaskFlag:()=>strict,
    lastTask(){return {taskName:'doNothing'};}};
const late = {id:'late',body:Array.from({length:50},()=>({})),memory:{boostDoneTime:1000},headTaskFlag:()=>strict,
    lastTask(){return {taskName:'doNothing'};},popTask(){return this;},addTask(t){this.next=t;return this;}};
const stillBoosting = { ...late, id:'stillBoosting', memory:{}, lastTask(){return {taskName:'boostCreepBodyPart'};} };
context.Creep.prototype.registerFlag1t.call(full);
context.Creep.prototype.registerFlag1t.call(stillBoosting);
assert.equal(strict._creeps.length,1,'a queued combat registration cannot enter the squad while its Lab task is active');
assert.equal(strict.memory.boostFailedAt,undefined,'an unfinished Lab task is not a failed boost');
assert.equal(stillBoosting.next,undefined,'a newly spawned member must not recycle before it gets a chance to boost');
context.Creep.prototype.registerFlag1t.call(late);
assert.equal(strict._creeps.length,1,'the last boost can take effect at the next tick');
assert.equal(late.next,undefined);
context.Game.time++;
context.Creep.prototype.registerFlag1t.call(late);
assert.equal(strict._creeps.length,1,'an unboosted member cannot complete a strict squad');
assert.equal(strict.memory.boostFailedAt,1001);
assert.equal(late.next.taskName,'recycleCreep');

// 整房基地 200+ 建筑时，4 人小队把每个目标展开 4 个落点会撑爆 PathFinder；
// targetFilter 只保留离旗最近的 12 个建筑，敌对爬必须全部保留。
{
    context.FIND_STRUCTURES = 'structures';
    context.FIND_HOSTILE_CREEPS = 'hostiles';
    context.FIND_HOSTILE_POWER_CREEPS = 'powerHostiles';
    context.STRUCTURE_SPAWN = 'spawn';
    context.WORK = 'work';
    const structs = [];
    for (let x = 0; x < 50; x++) {
        structs.push({id:'s'+x, structureType:'extension', hits:1000, pos:point(x,25)});
    }
    const hostiles = [{id:'h1', pos:point(25,26)}, {id:'h2', pos:point(26,26)}];
    context.Game.rooms = {W1N1:{my:false, find:t => t === 'structures' ? structs : t === 'hostiles' ? hostiles : []}};
    const tf = {id:'f', pos:point(25,25), memory:{}, _creeps:[]};
    context.WarTeamCore.action.targetFilter(tf);
    assert.equal(tf._targets.length, 14, '12 个最近建筑 + 2 个敌对爬');
    assert.ok(tf._targets.includes(hostiles[0]) && tf._targets.includes(hostiles[1]),
        '敌对爬不能被建筑挤出目标列表');
    assert.ok(tf._targets.includes(structs[25]) && tf._targets.includes(structs[19]),
        '离旗最近的建筑要保留');
    assert.ok(!tf._targets.includes(structs[0]) && !tf._targets.includes(structs[49]),
        '远处建筑留给下一批，避免目标爆炸');
}

// Native server W9N8 -> W8N8. The front is on x0 with the healer still
// one step short of x49. Healing is unavailable until the following tick.
{
    const next = {isBorder:()=>false,walkable:()=>true};
    const exit = {roomName:'W9N8',x:49,y:41,walkable:()=>true};
    const moves = [];
    const front = {hits:5000,body:[{type:'attack',hits:100}],move(d){moves.push(['front',d]);return 0;},
        pos:{roomName:'W8N8',x:0,y:41,isBorder:()=>true,borderNextPos:()=>exit,
            nearPos:()=>[next],getDirectionTo(p){assert.equal(p,next);return 3;}}};
    const rear = {body:[{type:'heal',hits:100}],move(d){moves.push(['rear',d]);return 0;},
        pos:{roomName:'W9N8',x:48,y:40,isBorder:()=>false,isNearTo:p=>p===exit,
            getDirectionTo(p){assert.equal(p,exit);return 4;}}};
    Object.assign(context,{OK:0,WarDamageCal:{power:c=>({heal:c===rear?1440:0}),afterTough:(c,raw,hp)=>raw}});
    const risk={c:front,raw:900,tower:900,damage:270};
    const split={name:'pair',memory:{lastCalPath:80},_creeps:[rear,front],_forecast:[risk],_needFlee:true};
    // Also let the old regroup path execute, so the negative control
    // fails on the missing movement rather than a missing array helper.
    split._creeps.head=()=>rear;
    split._creeps.last=()=>front;
    rear.pos.isCrossRoomNearTo=()=>false;
    rear.pos.inRangeTo=()=>true;
    context.ManageTeam.execTeam2(split);
    assert.deepEqual(moves,[['front',3],['rear',4]],'commit both halves of the transition');
    assert.equal(split.memory.lastCalPath,0);
    moves.length=0;
    const finish=()=>context.WarTeamCore.action.finishPairCrossing(split);
    rear.fatigue=1;
    assert.equal(finish(),false);
    rear.fatigue=0;
    next.walkable=()=>false;
    assert.equal(finish(),false);
    next.walkable=()=>true;
    split.memory.mode='flee';
    assert.equal(finish(),false);
    split.memory.mode='attack';
    risk.raw=1200;
    assert.equal(finish(),false,'do not force passage through a mobile threat');
    risk.raw=risk.tower=2000;
    assert.equal(finish(),false,'insufficient healing on the following tick');
    risk.raw=risk.tower=900;
    front.hits=200;
    assert.equal(finish(),false,'a lethal first volley cannot be healed from the other room');
    assert.deepEqual(moves,[]);
}

console.log('WarTeam movement: passed');
