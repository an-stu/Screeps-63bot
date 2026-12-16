const fs=require("node:fs"), path=require("node:path"), vm=require("node:vm"), assert=require("node:assert/strict");
function world(recipes,prices,quotes,analysis) {
    const bids={},deals=[],sends=[];
    const c={COMMODITIES:recipes,RESOURCES_ALL:Object.keys(prices),Creep:function(){},ORDER_BUY:'buy',ORDER_SELL:'sell',
        Memory:{marketSettings:{}},Game:{time:10000,shard:{name:'shard2'},cpu:{bucket:9000},rooms:{},market:{
            orders:{},calcTransactionCost:n=>Math.ceil(n/3),getAllOrders:({resourceType:k})=>bids[k]||[],
            getOrderById:id=>Object.values(bids).flat().find(o=>o.id===id),
            deal:(...args)=>{deals.push(args);return 0;}}},
        _: {keys:Object.keys,values:Object.values},OK:0,ERR_BUSY:-4,ERR_TIRED:-11,ERR_INVALID_TARGET:-7,Logger:{log(){}},isSaveCpu:false,
        ManagerRooms:{getNormalRoom:()=>Object.values(c.Game.rooms)},
        StrategyFactoryPowerCreep:{getPowerFactoryLevel:r=>r.factory.level},
        StationCarry:{roomMassStoreCnt:(r,k)=>r.terminal.store[k]||0},
        StrategyMarketPrice:{getResTypeHistory:k=>prices[k]||0,getRecentDailyHigh:k=>prices[k]||0,
            calculateAllCommoditiesProfit:()=>({commodities:analysis})}};
    for(const [k,orders] of Object.entries(quotes)) bids[k]=orders.map((o,i)=>({...o,type:'buy',resourceType:k,id:k+i}));
    c.global=c;
    vm.createContext(c);
    vm.runInContext('Array.prototype.toSet=function(){return new Set(this)}',c);
    for(const file of ['station_factory','strategy_market','strategy_resourceBalance']){
        const src=fs.readFileSync(path.join(__dirname,'../modules',file+'.js'),'utf8');
        for(const k of src.match(/RESOURCE_[A-Z0-9_]+/g)) c[k]=k.slice(9).toLowerCase();
        vm.runInContext('(()=>{'+src+'})()',c,{filename:file});
    }
    function room(name,level,items){
        const store={energy:100000,...items};
        return c.Game.rooms[name]={name,my:true,memory:{},flags:()=>[],hashCode:()=>0,
            storage:{store:{}},factory:{level,store:{}},terminal:{my:true,isActive:()=>true,store,
                send:(k,n,to)=>{sends.push([k,n,to]);store[k]-=n;const dest=c.Game.rooms[to].terminal.store;
                    dest[k]=(dest[k]||0)+n;return 0;}}};
    }
    const market=c.StrategyMarket;
    market.autoSellMineral=()=>true;market.autoSell=()=>{};
    return {c,market,room,sends,deals,bids};
}
module.exports=world;
if(require.main===module){
    const recipe={machine:{level:5,amount:1,cooldown:600,components:{frame:2,energy:64}},
        frame:{level:3,amount:1,cooldown:125,components:{energy:10}}};
    const price={machine:12000,frame:1500,energy:1,ops:2};
    const quotes={machine:[{price:14000,roomName:'W1N1',amount:1}],frame:[{price:2000,roomName:'E8S4',amount:3}]};
    const analysis={machine:{level:5,totalCost:3500,marketPrice:12000,profit:8500,profitMargin:242,minimumSellPrice:4025}};
    const {c,market,room,sends,deals,bids}=world(recipe,price,quotes,analysis);
    const donor=room('E1S1',3,{frame:20}),target=room('E3S3',5,{frame:1});
    c.StrategyResourceBalance.needBalanceWithPowerFactoryRoom(target);
    assert.deepEqual(sends,[['frame',7,'E3S3']]);
    assert.equal(donor.terminal._send,true);
    target.terminal.store.frame=2;
    const job=c.StationFactory.rankedBatch(target,5);
    assert.equal(job.produceResType,'machine');
    assert.equal(job.needs[0][1],2);
    target.terminal.store.machine=1;
    const get=c.Game.market.getOrderById;
    c.Game.market.getOrderById=()=>({...bids.machine[0],price:50});
    market.exec(target);assert.equal(deals.length,0,'reject repriced order');
    c.Game.market.getOrderById=get;
    market.exec(target);assert.deepEqual(deals,[['machine0',1,'E3S3']]);
    bids.machine[0].amount=1;target.terminal.store.machine=0;
    c.Game.market.orders.machine0={};
    assert.equal(c.StationFactory.rankedBatch(target,5),undefined,'exclude own orders');
    delete c.Game.market.orders.machine0;
    bids.frame[0].price=7500;
    assert.equal(c.StationFactory.rankedBatch(target,5),undefined,'components worth more sold separately');
    c.Game.shard.name='shard3';c.Game.cpu.bucket=3100;c.isSaveCpu=true;
    target.memory.stationFactory={stat:'produce',lastCooldown:1,produce:{produceResType:'machine'}};
    let calls=0;target.factory.produce=()=>{calls++;return 0};
    target.factory.store.frame=2;c.StationFactory.exec(target);assert.equal(calls,1);
    const sm=target.memory.stationFactory;
    c.StrategyFactoryPowerCreep.getPowerCreep=()=>({ticksToLive:500,mainRoom:()=>target,store:{ops:200}});
    target.factory.produce=()=>c.ERR_BUSY;
    Object.assign(sm,{stat:'produce',powered:false,lastCooldown:1});
    c.StationFactory.exec(target);
    assert.equal(c.StationFactory.needPower(target),true);
    target.factory.produce=()=>-6;
    c.StationFactory.exec(target);
    assert.equal(sm.stat,'clear','missing materials are not an OPF delay');
    assert.equal(sm.lastFailure.code,-6);
    target.factory.store.getAllResTypeCount=()=>0;
    c.Game.time+=25;
    c.StationFactory.getProduceType=()=>{throw Error('low bucket must not start new work')};
    c.StationFactory.exec(target);
    assert.equal(sm.stat,'clear');
    console.log('factory-market-flow ok');
}

if(require.main===module){
    const rec={
        machine:{amount:1,level:5,cooldown:600,components:{frame:2,energy:64}},
        frame:{amount:1,level:3,cooldown:125,components:{ghodium_melt:10,energy:10}},
        ghodium_melt:{amount:100,cooldown:20,components:{G:500,energy:200}},
        G:{amount:500,cooldown:20,components:{ghodium_melt:100,energy:200}}
    };
    const prices={energy:1,ops:1,G:100,ghodium_melt:10,frame:10,machine:20000};
    const bids={machine:[{price:20500,roomName:'W10N10',amount:1}]};
    const info={machine:{totalCost:1000,level:5,marketPrice:20000,profit:19000,profitMargin:1900,minimumSellPrice:1150}};
    const {c,market,room,deals}=world(rec,prices,bids,info);
    const f=room("E51S29",3,{}),end=room('E51S26',5,{frame:4});
    assert.ok(market.chainCost('machine')>10000,'G melt cost must include raw G, not the inverse reaction');
    const job=c.StationFactory.rankedBatch(end,5);
    assert.equal(job.needs[0][1],4,'two pieces prepared for recurring one-unit bids');
    end.terminal.store.machine=2;
    c.Game.time+=20;delete c.Game._factoryPlan;
    assert.equal(c.StationFactory.rankedBatch(end,5),undefined,'stop at the shard stock target');
    c.StrategyMarketPrice.getHistory=()=>[20000,22000,23000,24000,25000].map(avgPrice=>({volume:2,avgPrice,stddevPrice:1}));
    market.exec(end);
    assert.equal(deals.length,0,'wait for a high bid');
    assert.equal(c.Memory.commodityWatch.machine.floor,24000);
    c.Game.time+=20;
    c.Game.market.getAllOrders=({resourceType})=>resourceType==='machine'?[{id:'new',type:'buy',resourceType,amount:1,roomName:'W10N10',price:25500}]:[];
    c.Game.market.getOrderById=()=>c.Game.market.getAllOrders({resourceType:'machine'})[0];
    market.exec(end);assert.deepEqual(deals,[['new',1,end.name]]);
    f.memory.stationFactory={stat:'produce',lastCooldown:c.Game.time+80,produce:{produceResType:'frame'}};
    f.factory.store={frame:3,energy:100};
    f.terminal.store.getFreeCapacity=()=>500;
    c.UtilsTask={task:(target,taskName,reg,ops)=>({taskName,...ops})};
    const tasks=c.StationFactory.generatorFillTask(f);
    assert.deepEqual(Array.from(tasks,t=>[t.taskName,t.resType,t.resCount]),[['fillRes','frame',3],['carryRes','frame',3]]);
}

if(require.main===module){
    const priceSrc=fs.readFileSync(path.join(__dirname,"../modules/strategy_marketPrice.js"),"utf8");
    const c={Game:{time:11000,shard:{name:"shard2"}},Memory:{},BASE_DEPOSITS:[],
        COMMODITIES:{machine:{level:5,amount:1,cooldown:600,components:{ghodium_melt:150}},
            ghodium_melt:{amount:100,components:{G:500,energy:200}},G:{amount:500,components:{ghodium_melt:100,energy:200}}}};
    for(const k of priceSrc.match(/RESOURCE_[A-Z0-9_]+/g)) c[k]=k.slice(9).toLowerCase();
    c.RESOURCE_GHODIUM="G";c.RES_COLOR_MAP={};c.global=c;
    vm.runInNewContext(priceSrc,c);
    c.StrategyMarketPrice.getMarketPriceMap=()=>({G:60,machine:1e6,energy:1,ops:2});
    const m=c.StrategyMarketPrice.calculateAllCommoditiesProfit().commodities.machine;
    assert.equal(m.components.G,750);
    assert.equal(m.components.energy,300);
    assert.equal(m.totalCost,45650);
}
