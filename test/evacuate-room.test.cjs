const assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
const source=fs.readFileSync(__dirname+"/../modules/strategy_resourceBalance.js","utf8");
const code=source.slice(source.indexOf("function evacRank"),source.indexOf("const EMERGENCY_DEFENSE_BOOSTS"))+
    source.slice(source.indexOf("function exitFlag"),source.indexOf("let pro = {"));
let linked=false,danger=false,unclaims=0,sends=[],deals=[],cancelled=[];
const flag={pos:{roomName:"A"},memory:{},remove(){this.removed=true}};
const terminal=()=>({my:true,isActive:()=>true,store:{energy:20000,getFreeCapacity:()=>100000},send(...a){sends.push(a);return 0}});
const a={name:"A",terminal:terminal(),controller:{my:true,unclaim(){unclaims++;return 0}},spawn:[],tower:[],creeps:()=>[],
    getHostileCreeps:()=>danger?[{}]:[],find:k=>k===1?[a.terminal,a.storage]:[]};
a.storage={my:true,structureType:"storage",store:{energy:0}};
a.terminal.structureType="terminal";
const b={name:"B",terminal:terminal(),controller:{my:true},getHostileCreeps:()=>[]};
let bids=[{roomName:"C",amount:10000,price:2,id:"poor"}];
const Game={time:100,creeps:{},flags:{evacuate_A:flag},rooms:{A:a,B:b},map:{hasTerminalConnection:()=>linked,getRoomLinearDistance:()=>2},
    market:{orders:{x:{id:"x",roomName:"A",type:"buy"}},cancelOrder:id=>cancelled.push(id),
        calcTransactionCost:n=>Math.ceil(n/2),getHistory:()=>[{avgPrice:100}],getAllOrders:()=>bids,deal:(...x)=>{deals.push(x);return 0}}};
const ctx={Game,global:{},RESOURCE_POWER:"power",RESOURCE_OPS:"ops",RESOURCE_ENERGY:"energy",ORDER_BUY:"buy",OK:0,
    FIND_STRUCTURES:1,FIND_MY_CREEPS:2,FIND_RUINS:3,FIND_TOMBSTONES:4,FIND_DROPPED_RESOURCES:5};
vm.runInNewContext(code,ctx);
const run=()=>{Game.time++;a.terminal._send=false;ctx.exitRun(a,flag)};
assert.equal(ctx.exitFlag(a),flag);assert.equal(ctx.exitFlag(b),undefined);
a.terminal.store.XUH2O=200;
run();assert.deepEqual(cancelled,["x"]);assert.equal(flag.memory.phase,"waitingConnection");assert.equal(sends.length,0);
Game.market.orders={};linked=true;danger=true;run();assert.equal(sends.length,0);
danger=false;run();assert.deepEqual(sends[0],["XUH2O",200,"B"]);assert.equal(deals.length,0);
delete a.terminal.store.XUH2O;run();assert.equal(deals.length,0);
bids.push({roomName:"C",amount:50000,price:105,id:"fair"});Game.time+=11;run();
assert.deepEqual(deals[0],["fair",13333,"A"]);
a.terminal.store.energy=0;flag.memory.confirmUnclaim="A@"+(Game.time+1);
run();Game.time+=10;run();assert.equal(unclaims,0);assert.equal(flag.memory.phase,"awaitingConfirmation");
flag.memory.confirmUnclaim="A@"+flag.memory.emptySince;a.storage.store.H=5;run();assert.equal(unclaims,0);
delete a.storage.store.H;run();Game.time+=10;run();assert.equal(unclaims,0);
flag.memory.confirmUnclaim="A@"+flag.memory.emptySince;run();assert.equal(unclaims,1);assert.equal(flag.removed,true);

{
    const t=terminal(),s={id:"s",my:true,structureType:"storage",store:{XGHO2:450,energy:10000}};
    t.structureType="terminal";t.id="t";
    const carriers=[0,1,2].map(i=>({memory:{tasks:[]},store:{getCapacity:()=>1650,getFreeCapacity:()=>1650},
        ticksToLive:100,isFree:()=>true,storeEmpty:()=>true,room:a}));
    a.storage=s;a.terminal=t;a.creeps=()=>carriers;linked=false;
    ctx.UtilsTask={task:(o,taskName,reg,ops)=>({id:o.id,taskName,...ops})};
    run();
    assert.equal(carriers[0].memory.tasks.at(-1).resType,"XGHO2");
    assert.equal(carriers[1].memory.tasks.length,0);
    assert.equal(carriers[2].memory.tasks.length,0);
    assert.equal(flag.memory.phase,"waitingConnection");
}
