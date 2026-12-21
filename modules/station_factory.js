/*
工厂分为3个阶段，和lab类似：
搬运请求
合成
清理

合成分为 无等级和有等级两种
无等级合成方案为
先凑齐 3000 数量的资源，3000为一批
然后是 原矿
如果压缩的资源足够的情况下，优先拿库存的

限制了最大存储数量 MAX_COMMODITY_KEEP

 */

let MAX_COMMODITY_KEEP = function (){
    if (Game.shard.name.startsWith("shard")) return { //合成房间最多保留这么多的东西
            5:1000,
            4:200,
            3:200,
            2:200,
            1:500
        }
    else return { //合成房间最多保留这么多的东西
            5:1e6,
            4:50,
            3:125,
            2:500,
            1:2500
        }
}();
// 非卖的商品
let BASE_COMMODITY_SET =new Set([RESOURCE_COMPOSITE,RESOURCE_CRYSTAL,RESOURCE_LIQUID]);

let STAT_CLEAR = "clear"
let STAT_FILL = "fill"
let STAT_PRODUCE = "produce"
let FACTORY_SLEEP_TIME = 20
let FACTORY_MIN_ENERGY = 50000 // 用户 2026-12-08：本房工厂门槛从 10 万降到 5 万
let BASE_BATCH_SIZE =  30  // 无等级合成的批次
// 压缩原矿时**每房每种至少留这么多**：实验室做强化化合物要用 U/L/K/Z/O/H/X。
// 用户 2026-10-20：「原矿多剩一点」「尽可能别解压 —— 解压要烧能量，能量也不便宜」。
// 留 2,000 ⇒ 每房 3,000 原矿只压 1,000（200 根），大头仍然是原矿形态。
let BASE_COMPRESSION_RESERVE = 2000
let BAR_BATCH_SIZE =  6  // 压缩商品 合成的批次

// 原来写成 7000000（注释 0.7m）：roomMassStoreCnt 上限 = storage 100 万 +
// terminal 30 万 = 130 万，700 万永远不可达 ⇒ 压缩电池分支是死代码。
let minimum_compression_requires_energy_cnt = 700000 // 压缩电池的阈值 0.7m
// 跨片导出压电池（Memory.crossShardEnergy）的本房能量下限（用户 2026-12-18：150k → 300k）
let minimum_export_compression_requires_energy_cnt = 300000
let minimum_decompression_requires_energy_cnt = 130000 // 解压的阈值 0.13m
let maximum_battery_cnt = 100000
// 压缩资源的列表
let COMPRESSION_LIST = [RESOURCE_UTRIUM_BAR,RESOURCE_LEMERGIUM_BAR,RESOURCE_KEANIUM_BAR,RESOURCE_ZYNTHIUM_BAR,RESOURCE_GHODIUM_MELT,RESOURCE_OXIDANT,RESOURCE_REDUCTANT,RESOURCE_PURIFIER,RESOURCE_BATTERY]
// 需要合成的资源的列表
let BASE_COMPRESSION_LIST = [RESOURCE_UTRIUM_BAR,RESOURCE_LEMERGIUM_BAR,RESOURCE_KEANIUM_BAR,RESOURCE_ZYNTHIUM_BAR,RESOURCE_GHODIUM_MELT,RESOURCE_OXIDANT,RESOURCE_REDUCTANT,RESOURCE_PURIFIER]
let BASE_COMPRESSION_MAP = {
    [RESOURCE_UTRIUM_BAR]:"U",
    [RESOURCE_LEMERGIUM_BAR]:"L",
    [RESOURCE_KEANIUM_BAR]:"K",
    [RESOURCE_ZYNTHIUM_BAR]:"Z",
    [RESOURCE_GHODIUM_MELT]:"G",
    [RESOURCE_OXIDANT]:"O",
    [RESOURCE_REDUCTANT]:"H",
    [RESOURCE_PURIFIER]:"X"
}
let COMPRESSION_MAP = COMPRESSION_LIST.reduce((all,res)=>{all[res] = true;return all},{})

global.BASE_DEPOSITS = [RESOURCE_SILICON,RESOURCE_BIOMASS,RESOURCE_METAL,RESOURCE_MIST];
global.LEVEL0_DEPOSITS = [RESOURCE_WIRE,RESOURCE_CELL,RESOURCE_ALLOY,RESOURCE_CONDENSATE];
let BASE_COMMODITIES_MAP = {
    [RESOURCE_SILICON]:RESOURCE_WIRE,
    [RESOURCE_BIOMASS]:RESOURCE_CELL,
    [RESOURCE_METAL]:RESOURCE_ALLOY,
    [RESOURCE_MIST]:RESOURCE_CONDENSATE
};

// 按等级分类 会快一点点
global.HIGH_LEVEL_COMMODITIES = // 这里需要有房间平衡的策略,被别的策略引用了
    _.keys(COMMODITIES).reduce((out,k)=>{
        let level = COMMODITIES[k].level;
        if(level){
            if(!out[level]) out[level] = {};
            out[level][k]=COMMODITIES[k];
        }
        return out
    },{})

// 计算转移需要的东西
global.FACTORY_RES_MAX_NEED = {};
global.BALANCE_POWER_FACTORY_MAP = {};
global.BALANCE_POWER_FACTORY_LIST = {};
(function () {
    for(let level=1;level<=5;level++){
        let arr = []
        let visited = {}
        for(let resType in HIGH_LEVEL_COMMODITIES[level]){
            let batch = Math.ceil(1000/COMMODITIES[resType].cooldown)
            for(let t in COMMODITIES[resType].components){
                let amount = COMMODITIES[resType].components[t]*batch;
                if( (visited[t]||0)< amount){//(COMMODITIES[t].level || LEVEL1_DEPOSITS.contains(t)) ||
                    arr.push([t,amount])
                    visited[t] = amount;
                    FACTORY_RES_MAX_NEED[t] = Math.max((FACTORY_RES_MAX_NEED[t]||0),amount)
                }
            }
        }
        // log(level,arr)
        let barNeedCnt = 1500;
        [RESOURCE_UTRIUM_BAR,RESOURCE_KEANIUM_BAR,RESOURCE_LEMERGIUM_BAR,RESOURCE_ZYNTHIUM_BAR].forEach(e=>{
            let r = arr.find(t=>t[0]==e);
            if(r)r[1]=Math.max(r[1],barNeedCnt);
            else arr.push([e,barNeedCnt]);
            visited[e]=r?r[1]:barNeedCnt
        })
        BALANCE_POWER_FACTORY_LIST[level] = arr;
        BALANCE_POWER_FACTORY_MAP[level] = visited;
    }
})();

(function () { // 跨shard 传送时保留个数
    let res = [
        ["wire","switch","transistor","microchip","circuit","device"],
        ["alloy","tube","fixtures","frame","hydraulics","machine"],
        ["condensate","concentrate","extract","spirit","emanation","essence"],
        ["cell","phlegm","tissue","muscle","organoid","organism"]
    ];
    let resKeeperCnt = {
        5:30,
        4:30,
        3:80,
        2:120,
        1:500,
        0:1000
    }
    let level=6
    let arr = []
    let visited = {}
    for(let resTypes of res){
        for(let i=0;i<resTypes.length;i++){
            arr.push([resTypes[i],resKeeperCnt[i]]);
            visited[resTypes[i]]=resKeeperCnt[i];
        }
    }
    BALANCE_POWER_FACTORY_LIST[level] = arr;
    BALANCE_POWER_FACTORY_MAP[level] = visited;
})();


Creep.prototype.registerFactoryCarry=function () {
    this.mainRoom()._carryFactory = true;
};


let pro={
    stationName:"stationFactory",
    checkPowerCreep (room,pc){
        if(!pc || !pc.ticksToLive )return false;
        let mainRoom = pc.mainRoom();
        if(mainRoom && mainRoom.name == room.name) return !(pc.store[RESOURCE_OPS] < 100);
        return false
    },
    needPower (room){
        // 用户 2026-12-08：不用账号级 isEnergyAbundant —— 任一房缺能会把所有
        // 有 PC 的工厂一起拖住（E34S29 20 万能量也不工作）。上电只看本房条件。
        if(!room.factory||room.factory.cooldown)return false;
        let sm = room.memory[pro.stationName];
        return sm && sm.produce
            && sm.stat == STAT_PRODUCE && COMMODITIES[sm.produce.produceResType].level
            && !sm.powered;
    },
    checkNoLevelRes(room,res,amount) {
        let array = []
        let produceTimes = Math.ceil(amount/COMMODITIES[res].amount);
        for(let t in COMMODITIES[res].components){
            let existCnt = StationCarry.roomMassStoreCnt(room,t);
            let resNeedAll = COMMODITIES[res].components[t]*produceTimes;
            // log(t,amount,produceTimes,COMMODITIES[res].components[t],resNeedAll,produceTimes*COMMODITIES[res].amount)
            if(existCnt>=resNeedAll) {
                array.push([t, resNeedAll]);
            // } else if(t.indexOf("bar")>=0){
            } else if(COMPRESSION_MAP[t]){
                return pro.checkNoLevelRes(room,t,produceTimes*COMMODITIES[res].amount)
            } else{
                return undefined;
            }
        }
        return {produceResType:res,needs:array}
    },
    energyCheck(room) {
        let energyCnt = StationCarry.roomMassStoreCnt(room,RESOURCE_ENERGY);
        let batteryCnt = StationCarry.roomMassStoreCnt(room,RESOURCE_BATTERY);
        // 跨片能量策略（Memory.crossShardEnergy.enabled === true）：
        //   · 源片被要货：本房能量超过 15 万就把富余压成电池导出（不等 70 万门槛）；
        //   · 目标片缺能：解压阈值抬到 targetPerRoom（默认 40 万）。
        let exportNeed = global.StrategyCrossShardSupply && StrategyCrossShardSupply.batteryExportNeed
            ? StrategyCrossShardSupply.batteryExportNeed() : 0;
        if (exportNeed > 0 && batteryCnt < exportNeed + 1000
            && energyCnt > Math.min(minimum_compression_requires_energy_cnt,
                minimum_export_compression_requires_energy_cnt))
            return {produceResType:RESOURCE_BATTERY,needs:[[RESOURCE_ENERGY,6000]],export:true}
        let deficit = global.StrategyCrossShardSupply && StrategyCrossShardSupply.energyDeficit
            ? StrategyCrossShardSupply.energyDeficit() : 0;
        let decompressBelow = minimum_decompression_requires_energy_cnt;
        if (deficit > 0) {
            let target = Number(Memory.crossShardEnergy && Memory.crossShardEnergy.targetPerRoom);
            decompressBelow = Math.max(decompressBelow, Number.isFinite(target) && target > 0 ? target : 400000);
        }
        if(energyCnt>minimum_compression_requires_energy_cnt && batteryCnt < maximum_battery_cnt)
            // FACTORY_CAPACITY=50000（官方文档）：6000 的进料需求远在容量内，
            // 无需压缩批次大小
            return {produceResType:RESOURCE_BATTERY,needs:[[RESOURCE_ENERGY,6000]]}
        if(energyCnt<decompressBelow&&batteryCnt>=300)
            return {produceResType:RESOURCE_ENERGY,needs:[[RESOURCE_BATTERY,300]]}
        return undefined;
    },
    // Plan against actual shard inventory, consuming shared inputs only once.
    // Stop at raw resources: inverse mineral/battery recipes are not supply.
    chainPlan() {
        if (Game.shard.name!=="shard2" || !global.StrategyMarket?.factoryQuote ||
            !global.ManagerRooms?.getNormalRoom || !global.StrategyFactoryPowerCreep) return;
        if (Game._factoryPlan) return Game._factoryPlan;
        if (Memory.factoryChain?.tick<=Game.time && Game.time-Memory.factoryChain.tick<10)
            return Game._factoryPlan=Memory.factoryChain;
        const rooms=ManagerRooms.getNormalRoom().filter(r=>r.factory && r.terminal && r.storage);
        const final=rooms.find(r=>StrategyFactoryPowerCreep.getPowerFactoryLevel(r)===5);
        if (!final) return;
        const stock={},need={},score={},products=[];
        for (const r of rooms) {
            for (const store of [r.storage.store,r.terminal.store,r.factory.store])
                for (const k in store) if (store[k]>0) stock[k]=(stock[k]||0)+store[k];
        }
        const raw=new Set(["energy","ops","G","U","L","K","Z","O","H","X",...BASE_DEPOSITS]);
        const consume=(key,n,weight)=>{
            const used=Math.min(n,stock[key]||0);
            stock[key]=(stock[key]||0)-used;
            const missing=n-used,r=COMMODITIES[key];
            if (!missing || !r || raw.has(key)) return;
            const count=Math.ceil(missing/r.amount);
            stock[key]+=count*r.amount-missing;
            need[key]=(need[key]||0)+count;
            score[key]=Math.max(score[key]||0,weight);
            for(const [k,qty] of Object.entries(r.components)) consume(k,count*qty,weight);
        };
        for(const key of Object.keys(HIGH_LEVEL_COMMODITIES[5]||{})){
            const q=StrategyMarket.factoryQuote(final,key);
            if(!q?.viable) continue;
            const r=COMMODITIES[key];
            const target=Math.min(4,Math.max(2,q.depth));
            products.push({key,target,profit:Math.floor(q.profit),cost:Math.ceil(q.cost),
                net:Math.floor(q.net),weight:q.profit*r.amount/r.cooldown});
        }
        products.sort((a,b)=>b.weight-a.weight);
        for (const p of products) consume(p.key,p.target,p.weight);
        const plan={tick:Game.time,products,need,score};
        Memory.factoryChain=plan;
        return Game._factoryPlan=plan;
    },
    // Only rank batches we can actually fill. Basic components keep their
    // existing stock targets and may supply a profitable downstream batch.
    rankedBatch(room,level) {
        if (!global.StrategyMarket?.factoryQuote || level<3) return;
        const stock=k=>StationCarry.roomMassStoreCnt(room,k);
        const plan=pro.chainPlan();
        let best;
        for(const [key,r] of Object.entries(HIGH_LEVEL_COMMODITIES[level]||{})){
            if(BASE_COMMODITY_SET.has(key) || stock(key)>=MAX_COMMODITY_KEEP[level]) continue;
            const parts=Object.entries(r.components);
            const cycles=Math.min(Math.ceil(1000/r.cooldown),...parts.map(([k,n])=>Math.floor(stock(k)/n)));
            if(!cycles) continue;
            let q=StrategyMarket.factoryQuote(room,key,cycles);
            if(!q?.viable) continue;
            const limit=level===5 && plan ? stock(key)+(plan.need[key]||0)*r.amount :
                Math.min(MAX_COMMODITY_KEEP[level],Math.max(2*(FACTORY_RES_MAX_NEED[key]||0),q.depth));
            // A second unit can wait for the next high bid rather than
            // paying for another full OPF activation on a one-unit order.
            const depth=level===5 && plan ? Math.max(2,q.depth) : q.depth;
            const count=Math.min(cycles,Math.floor(Math.min(depth,limit-stock(key))/r.amount));
            if (count<1) continue;
            if(count<cycles) q=StrategyMarket.factoryQuote(room,key,count);
            if(!q?.viable) continue;
            const score=q.profit*r.amount/r.cooldown;
            if(!best || score>best.score) best={score,produceResType:key,
                needs:parts.map(([k,n])=>[k,n*count]),net:q.net,cost:q.cost,plannedAt:Game.time};
        }
        return best;
    },
    highLevel (room){
        // 动态平衡：只有本房 >=10 万能量时才做高级商品合成。
        // 原来还叠加了账号级 isEnergyAbundant()，会把「别处一房缺能」变成
        // 「本房工厂停产」——本房能量充足就应当继续生产。
        if(StationCarry.roomMassStoreCnt(room,RESOURCE_ENERGY)<FACTORY_MIN_ENERGY)return undefined;
        let flag = room.find(FIND_FLAGS,{filter:e=>e.name.indexOf("OPF")>=0}).head();
        if(!flag)return undefined;
        let split = flag.getNameSplit();
        if(split.length<=1){
            Logger.log("Factory", "Error: "+flag.name+" is not OPF_{PC.NAME}");
            return undefined;
        }
        let pc = StrategyFactoryPowerCreep.getPowerCreep(room);
        let level = StrategyFactoryPowerCreep.getPowerFactoryLevel(room);
        if(!pro.checkPowerCreep(room,pc))return undefined;

        if (!level || room.factory?.level && room.factory.level!==level) return;
        const plan=pro.chainPlan();
        const ranked=pro.rankedBatch(room,level);
        if (ranked && (!plan || level===5)) return ranked;
        let keys = _.keys(HIGH_LEVEL_COMMODITIES[level])//按数量少的开始合成
        if(room.terminal)keys = keys.sort((a,b)=>(room.terminal.store[a]||0)-(room.terminal.store[b]||0))

        if(plan) keys.sort((a,b)=>(plan.score[b]||0)-(plan.score[a]||0));
        for(let resType of keys){
            if (ranked && (!plan?.need[resType] || plan.score[resType]<ranked.score)) return ranked;
            let maxCnt = MAX_COMMODITY_KEEP[level]
            // Only replenish an intermediate if a downstream recipe has
            // a profitable outlet. Do not produce a rejected final product.
            if(level>=3 && !BASE_COMMODITY_SET.has(resType) && global.StrategyMarket?.factoryQuote){
                if(level===5) continue;
                maxCnt=Math.min(maxCnt,Math.max(plan?.need[resType]||0,2*(FACTORY_RES_MAX_NEED[resType]||0)));
                if (StationCarry.roomMassStoreCnt(room,resType)>=maxCnt) continue;
                const outlet=plan?.need[resType] || Object.entries(HIGH_LEVEL_COMMODITIES[5]||{}).some(([product,r])=>
                    r.components[resType] && StrategyMarket.factoryQuote(room,product)?.viable);
                if (!outlet) continue;
            }
            if(BASE_COMMODITY_SET.has(resType))maxCnt = 1000;
            if(StationCarry.roomMassStoreCnt(room,resType)>=maxCnt)continue;
            let array = []
            let com = HIGH_LEVEL_COMMODITIES[level][resType];
            let cooldown = com.cooldown
            let produceTimes = Math.ceil(1000/cooldown);
            const possible=Math.min(...Object.entries(com.components).map(([k,n])=>
                Math.floor(StationCarry.roomMassStoreCnt(room,k)/n)));
            if (possible>0) produceTimes=Math.min(produceTimes,possible);
            if (plan?.need[resType]) produceTimes=Math.min(produceTimes,plan.need[resType]);
            if (plan && level<3 && !plan.need[resType] && !BASE_COMMODITY_SET.has(resType)
                && StationCarry.roomMassStoreCnt(room,resType)>=2*(FACTORY_RES_MAX_NEED[resType]||0)) continue;
            let keys = _.keys(com.components)
            keys.sort((a,b)=>(COMMODITIES[b].level||0)-(COMMODITIES[a].level||0))
            let isNext = false
            for(let t of keys){
                let existCnt = StationCarry.roomMassStoreCnt(room,t);
                let resNeedAll = com.components[t]*produceTimes;
                if(existCnt>=resNeedAll) {
                    array.push([t, resNeedAll]);
                } else if(COMPRESSION_MAP[t]){
                    const batch=COMMODITIES[t];
                    const available=Math.min(BAR_BATCH_SIZE,...Object.entries(batch.components).map(([k,n])=>
                        Math.floor((StationCarry.roomMassStoreCnt(room,k)-(k===RESOURCE_ENERGY?0:BASE_COMPRESSION_RESERVE))/n)));
                    const bar=available>0 && pro.checkNoLevelRes(room,t,available*batch.amount);
                    if (bar) return bar;
                    isNext=true;
                } else if(COMMODITIES[t]&&COMMODITIES[t].level){
                    isNext = true
                    // return undefined;
                }else {
                    isNext = true
                }
            }
            if(isNext)continue;
            // log(level,resType,produceTimes,array)
            // if(level==1)
            return {produceResType:resType,needs:array}
        }
        return undefined;

    },
    noLevel (room){
        // 动态平衡：只有本房 >=10 万能量时才做基础商品/压缩合成（同 highLevel，
        // 不再叠加账号级能量门）。
        if(StationCarry.roomMassStoreCnt(room,RESOURCE_ENERGY)<FACTORY_MIN_ENERGY)return undefined;
        // G melt is required by every L5 chain. Only use surplus G in
        // idle factories and bound the batch by the actual chain shortfall.
        if (Game.shard.name==="shard2" && room.factory && room.terminal && !Game._meltPlanned) {
            const plan=pro.chainPlan(),melt=COMMODITIES[RESOURCE_GHODIUM_MELT];
            const free=StationCarry.roomMassStoreCnt(room,RESOURCE_GHODIUM)-BASE_COMPRESSION_RESERVE;
            const count=Math.min(plan?.need[RESOURCE_GHODIUM_MELT]||0,Math.floor(free/melt.components.G),BAR_BATCH_SIZE);
            if(count>0) {
                const order=pro.checkNoLevelRes(room,RESOURCE_GHODIUM_MELT,count*melt.amount);
                if (order) {Game._meltPlanned=true;return order;}
            }
        }
        for(let com of BASE_DEPOSITS){
            if (StationCarry.roomMassStoreCnt(room,com) >= BASE_BATCH_SIZE
                && StationCarry.roomMassStoreCnt(room,BASE_COMMODITIES_MAP[com])<Math.max(3000,2*(FACTORY_RES_MAX_NEED[BASE_COMMODITIES_MAP[com]]||0))) {
                let produce = BASE_COMMODITIES_MAP[com];
                let out = pro.checkNoLevelRes(room,produce,BASE_BATCH_SIZE*COMMODITIES[produce].amount)
                if(out)return out;
            }
        }
        for(let resType of BASE_COMPRESSION_LIST){
            let rawType = BASE_COMPRESSION_MAP[resType];
            let barCnt = StationCarry.roomMassStoreCnt(room,resType);
            let rawCnt = StationCarry.roomMassStoreCnt(room,rawType);
            // 压缩：**按「保留量以上的原矿」算批量**，而不是要求原矿 ≥ 6000。
            //
            // 2026-10-20 实测：13 个房每种原矿**正好各 3,000**（均匀分布），而旧判据要求
            // ≥ 6000 ⇒ 这条分支从来没有触发过 —— 13 个工厂 cooldown 全是 0，终端里
            // 每种原料各 39,000 躺着，同时还在市场上买 oxidant/purifier/reductant。
            // 改成按可压数量算：3,000 原矿、保留 1,000 ⇒ 可压 400 根（2,000 原矿 + 800 能量）。
            // 利润率门槛（用户 2026-10-20：「低于 40% 的就不考虑了，一段时间定时扫描利润」）。
            // 数值由 StrategyMarket.scanCompressMargin 每 500 tick 扫一次写进 Memory，
            // **工厂这边只读，不自己维护常量**（两侧各写一个数迟早漂移）。
            // 还没扫过（Memory 里没有）⇒ 一律不压：宁可等一轮，也不按猜的价格烧能量。
            let msC = Memory.marketSettings;
            let minMargin = msC ? msC.compressMinMargin : undefined;
            let margin = msC && msC.compressBars ? msC.compressBars[resType] : undefined;
            if (!(minMargin > 0) || !(margin >= minMargin)) continue;
            if (barCnt < 1500) {
                // components 是「一批（amount 根）」的用量，换算成**每根**才和 bar 数对齐
                let perBar = COMMODITIES[resType].components[rawType] / COMMODITIES[resType].amount;
                let makeable = Math.floor((rawCnt - BASE_COMPRESSION_RESERVE) / perBar);
                let batch = COMMODITIES[resType].amount;
                let bars = Math.min(600, Math.floor(makeable / batch) * batch);
                if (bars >= batch) {
                    let out = pro.checkNoLevelRes(room,resType,bars);
                    if(out)return out;
                }
            }
            // 解压（bar → 原矿）：**尽量不做**。
            // 用户 2026-10-20：「尽可能别解压，解压是耗费能量的，能量价格也不便宜」。
            // 现在只在「同一房堆了 3 万根 bar、原矿见底、且能量极充裕」时才允许 ——
            // 正常运行时永远进不来；而真正缺料的生产链由 checkNoLevelRes 的
            // 「缺料就先压 bar」递归兜住，不需要靠解压。
            else if (barCnt > 30000 && rawCnt < BASE_COMPRESSION_RESERVE
                && StationCarry.roomMassStoreCnt(room,'energy') > 300000) {
                let out = pro.checkNoLevelRes(room,rawType,15000)
                if (out) return out;
            }
        }

    },
    getProduceType (room){
        if(global.StationDefense?.conserving?.(room))
            return StationCarry.roomMassStoreCnt(room,RESOURCE_BATTERY)>=300
                ? {produceResType:RESOURCE_ENERGY,needs:[[RESOURCE_BATTERY,300]]} : undefined;
        let energy = pro.energyCheck(room);
        if(energy && (energy.export || energy.produceResType===RESOURCE_ENERGY || Game.shard.name!=="shard2"))return energy;
        const high=pro.highLevel(room);
        if(high)return high;
        return energy || pro.noLevel(room);
    },
    generatorFillTask (room){
        if(room._carryFactory||!room.factory)return[];
        let sm =  room.memory[pro.stationName];
        if(!sm)return [];
        // A long cooldown must not lock the previous output in the factory.
        if (Game.shard.name==="shard2" && sm.stat===STAT_PRODUCE && room.terminal &&
            room.terminal.store.getFreeCapacity()>0) {
            const key=sm.produce?.produceResType,qty=room.factory.store[key]||0;
            if (qty>0 && COMMODITIES[key]?.level>=3 && sm.lastCooldown>Game.time+10) {
                const ops={resType:key,resCount:Math.min(qty,room.terminal.store.getFreeCapacity())};
                return [UtilsTask.task(room.terminal,"fillRes","registerFactoryCarry",{...ops}),
                    UtilsTask.task(room.factory,"carryRes","registerFactoryCarry",{...ops})];
            }
        }
        if(sm.stat==STAT_FILL){
            let tasks = []
            for(let resCntPair of sm.produce.needs){
                let factoryCnt = room.factory.store[resCntPair[0]]||0;
                if(factoryCnt<resCntPair[1]){
                    tasks.push(UtilsTask.task(room.factory,"fillRes","registerFactoryCarry",{resType:resCntPair[0]}));
                    tasks.push(...StationCarry.generatorMassStoreCarry(room,resCntPair[0],resCntPair[1]-factoryCnt));
                }
            }
            return tasks
        }
        if(sm.stat==STAT_CLEAR){
            if (room.factory.store.getUsedCapacity()===0) return [];
            return [UtilsTask.task(room.storage,"fillAllTask","registerFactoryCarry"),
                UtilsTask.task(room.factory,"carryAllTask","registerFactoryCarry")]
        }
        return [];
    },
    exec (room){
        if (!room.factory) return;
        let sm = room.memory[pro.stationName];
        if(!sm)sm = room.memory[pro.stationName] = {}
        // HelperVisual.showText(room.factory,sm.stat)
        if(!sm.lastCooldown)sm.lastCooldown = Game.time
        if(!sm.stat) sm.stat = STAT_CLEAR
        if(global.StationDefense?.conserving?.(room) && sm.produce && sm.produce.produceResType!==RESOURCE_ENERGY)
            sm.stat=STAT_CLEAR;
        // 用户 2026-12-08：不再用账号级 isEnergyAbundant 重置 FILL/PRODUCE；
        // 本房阈值由 noLevel/highLevel 的 FACTORY_MIN_ENERGY 控制。
        if (sm.lastCooldown<=Game.time) {
            // log(pro.generatorFillTask(room))
            // HelperVisual.showText(room.factory,sm.stat)
            if(sm.stat == STAT_CLEAR){// 清理阶段
                sm.powered = false
                if(room.factory.store.getAllResTypeCount()==0){
                    // Restrict new batches on the CPU-constrained shard only.
                    if (Game.shard.name==="shard3" && (Game.cpu.bucket<5000 ||
                        Game.cpu.bucket<8000 && Game._factoryStarted)) {
                        sm.lastCooldown = Game.time + FACTORY_SLEEP_TIME + 1;
                        return;
                    }
                    let needProduce = pro.getProduceType(room)
                    if(!needProduce){
                        sm.lastCooldown = Game.time + FACTORY_SLEEP_TIME;
                    }else{
                        Game._factoryStarted=true;
                        sm.produce = needProduce
                        sm.stat = STAT_FILL
                    }
                }
            }else if(sm.stat == STAT_FILL){// 搬运阶段
                sm.powered = false
                if(!sm.produce){
                    sm.stat = STAT_CLEAR
                    return;
                }
                let fullCnt = 0
                for(let resCntPair of sm.produce.needs){
                    let factoryCnt = room.factory.store[resCntPair[0]]||0;
                    if(factoryCnt>=resCntPair[1]){
                        fullCnt += 1;
                    }
                    if(!room._carryFactory&&StationCarry.roomMassStoreCnt(room,resCntPair[0])+factoryCnt<resCntPair[1]){
                        sm.stat = STAT_CLEAR
                        return;
                    }
                }
                if (sm.produce.needs.length == fullCnt) {
                    sm.stat = STAT_PRODUCE
                }
                // log(room.memory[pro.stationName].produce)
            }else if(sm.stat == STAT_PRODUCE) {// 反应阶段
                // Loaded batches finish even when new production is paused.
                if (room.factory.cooldown>0) {sm.lastCooldown=Game.time+room.factory.cooldown;return;}
                let resType = sm.produce.produceResType
                let code = room.factory.produce(resType)
                const needsPower=code!==OK && COMMODITIES[resType].level &&
                    (code===ERR_BUSY || code===ERR_INVALID_TARGET && !room.factory.level);
                if (code!==OK && !needsPower && code!==ERR_TIRED) {
                    sm.lastFailure={tick:Game.time,resource:resType,code};
                    sm.stat=STAT_CLEAR;
                    sm.lastCooldown=Game.time+FACTORY_SLEEP_TIME;
                    return;
                }
                if(needsPower){
                    let pc = StrategyFactoryPowerCreep.getPowerCreep(room);
                    let level = StrategyFactoryPowerCreep.getPowerFactoryLevel(room);
                    if(!pro.checkPowerCreep(room,pc)||COMMODITIES[resType].level!=level){// check 一下是不是当前的
                        sm.lastCooldown = Game.time ;
                        sm.stat = STAT_CLEAR
                        return;
                    }
                    let effect = room.factory.effects&&room.factory.effects.head()
                    if(!effect&&sm.powered){ // 如果已经power 过了，并且没反应完
                        sm.lastCooldown = Game.time ;
                        sm.stat = STAT_CLEAR
                        return;
                    }
                    if (!sm.powered) {
                        sm.produce.waitPowerSince ??= Game.time;
                        if (Game.time-sm.produce.waitPowerSince>1100) {
                            sm.lastFailure={tick:Game.time,resource:resType,code};
                            sm.stat=STAT_CLEAR;
                        }
                        return;
                    }
                }
                if(code==OK){
                    sm.lastProduced={tick:Game.time,resource:resType,amount:COMMODITIES[resType].amount};
                    delete sm.lastFailure;
                    if(COMMODITIES[resType].level)sm.powered = true;// 如果是高级商品改为 powered
                    sm.lastCooldown = Game.time + COMMODITIES[resType].cooldown
                    let type = _.keys(COMMODITIES[resType].components)[0];
                    if(room.factory.store[type] == COMMODITIES[resType].components[type]){
                        sm.lastCooldown = Game.time ;
                        sm.stat = STAT_CLEAR
                    }
                }else if(code==ERR_TIRED){
                    sm.lastCooldown = Game.time + 20;// 冷却中，过 20 tick 再试，避免每 tick 空转
                }else{
                    sm.stat = STAT_CLEAR
                }

            }
        }


    },


};



global.StationFactory=pro;
