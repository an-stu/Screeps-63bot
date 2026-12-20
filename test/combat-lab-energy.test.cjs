// vlab: a melee sentry had 36 boosts. The assigned lab held the last
// 120 XUH2O, zero energy and no spare carrier after normal hive dispatch.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname,'../modules/strategy_highLevel.js'),'utf8');
const start = source.indexOf('    refuelWaitingBoost(room, freeCarries) {');
const end = source.indexOf('    dispatchBoostCarrier(', start);
assert.ok(start > 0 && end > start);
const lab = {id:'lab',store:{energy:0,XUH2O:120}};
const ctx = {RESOURCE_ENERGY:'energy',STRUCTURE_EXTENSION:'extension',
    StationLab:{getBoostLab:()=>lab},Game:{getObjectById:id=>({structureType:id})},
    UtilsTask:{task:(target,taskName,reg,data)=>({id:target.id,taskName,...data})}};
ctx.global=ctx;
const pro = vm.runInNewContext('({'+source.slice(start,end)+'})',ctx);
const makeCarrier=(energy,tasks=[])=>({store:{energy,getFreeCapacity:()=>50},memory:{tasks},
    storeContainsEnergyOtherResType:()=>false,isFree:()=>!tasks.length,
    addTask(t){tasks.push(t);}});
const hive={taskName:'fillHive',id:'spawn'};
const fill=id=>({taskName:'fillRes',resType:'energy',id});
const room={_boost_waiting:new Set(['XUH2O']),creeps:()=>carriers};
const loaded=makeCarrier(100,[hive,fill('extension')]);
let carriers=[loaded];
pro.refuelWaitingBoost(room,[]);
assert.deepEqual(loaded.memory.tasks.map(t=>t.id),['spawn','extension','lab']);
assert.equal(loaded.memory.tasks.at(-1).resCount,80);
assert.equal(loaded.memory.tasks.at(-1).fromStorage,false);
assert.equal(room.used.lab,true);
const spare=makeCarrier(0);
carriers.push(spare);
room.used={};
pro.refuelWaitingBoost(room,[spare]);
assert.ok(spare.isFree(),'do not duplicate an in-flight delivery');

for(const task of [fill('tower'),{...fill('other'),resType:'XUH2O'}]) {
    const busy=makeCarrier(100,[task]);
    carriers=[busy];
    pro.refuelWaitingBoost(room,[]);
    assert.deepEqual(busy.memory.tasks,[task]);
}
carriers=[spare];
const free=[spare];
for (const [energy,XUH2O] of [[20,120],[0,29]]) {
    Object.assign(lab.store,{energy,XUH2O});
    pro.refuelWaitingBoost(room,free);
    assert.equal(free.length,1);
}
room.storage={store:{energy:100}};
lab.store.XUH2O=120;
pro.refuelWaitingBoost(room,free);
assert.equal(free.length,0);
assert.equal(spare.memory.tasks[0].resCount,50);
assert.equal(spare.memory.tasks[0].fromStorage,true);
assert.match(source,/!fillTowerTasks.length && room\._boost_waiting\?\.size\)\s+pro\.refuelWaitingBoost\(room, freeCarries\)/);
const relief=makeCarrier(0);
room.used={};carriers=[relief];room.lab=[lab,{id:"other",store:{energy:2000}}];
room.storage.store.energy=0;
room.memory={stationLab:{boostLabMap:{LH:["other"]}}};
pro.refuelWaitingBoost(room,[relief]);
assert.ok(relief.isFree());
room.memory.stationLab.boostLabMap={};
pro.refuelWaitingBoost(room,[relief]);
assert.deepEqual(relief.memory.tasks.map(t=>t.taskName),["fillRes","carryRes"]);
assert.equal(relief.memory.tasks.at(-1).id,"other");
console.log('combat lab fuel and tower priority passed');
