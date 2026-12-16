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
