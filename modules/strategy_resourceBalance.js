/**
 * 房间内的资源平衡策略
 */

/*
storageEmpty storage的东西
storageEmpty_W19N21 传送到指定房间
storageEmpty_random 传送随机房间
storageEmpty 不填   传送最近的房间

 */
// 终端护墙低于这个血量且房里有敌爬时，把贵重资源转去安全房间。
const TERMINAL_EVAC_RAMPART_HITS = 5000000
const TERMINAL_EVAC_ENERGY_KEEP = 20000
// T3 强化剂最值钱，其次 bar/商品，最后基础矿物。
function evacRank(res) {
    if (res === RESOURCE_POWER || res === RESOURCE_OPS) return 4;
    if (/^X[A-Z]*H2O$|^X[A-Z]*O2$/.test(res)) return 5;
    if (/_bar$/.test(res)) return 3;
    return 1;
}
// 启用了本地主防（meleeDefense）的要塞房高额囤料目标（主防 T3 优先囤足多轮战损，兼顾治疗、远程与修墙/建造 LH 系列）
const EMERGENCY_DEFENSE_BOOSTS = {
    XUH2O: 18000, // 主防攻击（16× 37A meleeSentry）
    XGHO2: 6000,  // 主防减伤
    XZHO2: 9000,  // 主防移速
    XLHO2: 12000, // 治疗 T3
    XKHO2: 6000,  // 远程 T3
    XLH2O: 12000, // 修墙/建造 T3（W31N51 实测原先为 0）
    LH2O: 6000,   // 修墙/建造 T2（W31N51 实测原先为 0）
    LH: 12000,    // 修墙/建造 T1（shard2 全局 320k+ 充裕）
};
const EMERGENCY_DEFENSE_BOOST_KEEP = 900; // 发送方至少保留自身 1× 缓冲余量

let STORAGE_MIN_CAP_CNT = 10000
let NOT_FULL_SEND_RES_SET = [RESOURCE_ENERGY, "U", "L", "K", "Z", "X", "O", "H", "G"].toSet()
// 运费预算：发送端 terminal 至少保留这么多能量（运费 + 留给市场 deal 的底火）
const FREIGHT_ENERGY_FLOOR = 2000
// ==== 能量调度政策（用户 2026-12-17）====
// 能量过多时先增加消耗（RCL8 多修墙见 StationDefense.getRepairWorkerLimit，
// 非满级多 upgrade 见 StationUpgrade.spawnUpgrader）；满级且墙满（没有了修墙
// 缺口）的富余能量 → terminal.send 给需要能量的房间（离得近 + 比市场便宜才发）
// 或直接卖给出价最高的买单。所有比价都用能量历史均价 P 折算。
const ENERGY_UPGRADE_TARGET = 200000      // 非满级升级房的能量目标（storage+terminal）
const ENERGY_SURPLUS_KEEP = 150000        // 满级且墙满房的留存线，超出部分可外送/出售
const ENERGY_TRANSFER_MAX_FRAC = 0.5      // 送能量运费占比上限（再远直接放弃 send）
const ENERGY_SELL_NET_FLOOR = 0.5         // 卖富余能量：净价 ≥ 参考价 × 此值 才成交
const ENERGY_SURPLUS_MIN_SEND = 5000      // 富余外送/出售的最小批量

let RES_BALANCE_ROOM = function () {
    let obj = {};
    // RESOURCES_ALL.forEach(e=>{
    //     obj[e] = 3000
    // })
    (["O", "L", "H", "X", "K", "Z", "U", "OH", "GH2O", "LH2O", "GH", "LH", "ZHO2", "KH2O", "GHO2", "UHO2", "UH2O", "XLHO2", "XGHO2", "XZHO2", "XZH2O", "XUH2O", "XKHO2", "XGH2O"]).forEach(e => {
        obj[e] = 3000
    })
    obj[RESOURCE_ENERGY] = 50000
    obj[RESOURCE_POWER] = 3000
    obj[RESOURCE_BATTERY] = 3000
    obj[RESOURCE_GHODIUM] = 3000
    obj[RESOURCE_OPS] = 3000

    // 商品
    obj[RESOURCE_SILICON] = 3000
    obj[RESOURCE_BIOMASS] = 3000
    obj[RESOURCE_METAL] = 3000
    obj[RESOURCE_MIST] = 3000
    
    // bar
    obj[RESOURCE_UTRIUM_BAR] = 3000
    obj[RESOURCE_LEMERGIUM_BAR] = 3000
    obj[RESOURCE_ZYNTHIUM_BAR] = 3000
    obj[RESOURCE_ZYNTHIUM_BAR] = 3000
    obj[RESOURCE_KEANIUM_BAR] = 3000
    obj[RESOURCE_GHODIUM_MELT] = 3000
    obj[RESOURCE_OXIDANT] = 3000
    obj[RESOURCE_REDUCTANT] = 3000
    obj[RESOURCE_PURIFIER] = 3000

    return obj
}()

let RES_HOLD_ROOM = function () {
    // Logger.log("Resource", RESOURCES_ALL.length * 3000+ 50000);
    let obj = {};
    RESOURCES_ALL.forEach(e => {
        obj[e] = 3000
    })
    return obj
}()

Creep.prototype.registerBalanceTerminalResource = function () {
    this.room.balancingTerminalResource = true
}


Creep.prototype.balanceTerminalResource = function () {
    if(exitFlag(this.room))return this.popTask();
    let needBalance = pro.resRoomBalanceCache[this.room.name];
    let resTypes = _.keys(needBalance) // 从小到大排序
        .sort((a, b) => (this.room.terminal.store[a] || 0) - (this.room.terminal.store[b] || 0));
    // **能量反向急救**（2026-11-04）：
    // 下面「terminal 归位 5 万」的内部平衡会把 storage 的最后一格能量也灌进
    // terminal —— 实测 14 个房 storage 全部清空（4 个房同值 776），墙体停修
    // （repairWallEnergyFloor=100k）、power 烧制停摆（powerSpawnEnergy=100k）、
    // 房间完全没有缓冲。storage 见底（<5 万）且比 terminal 还少 ⇒ 先把 terminal
    // 的能量反向搬回 storage，把房间自己的缓冲填起来；本轮只干这一件事，
    // 其它资源的内部平衡下一轮再说。RCL8 市场房（storage 富余）不受影响。
    let sE = this.room.storage ? (this.room.storage.store[RESOURCE_ENERGY] || 0) : 0;
    let tE = this.room.terminal.store[RESOURCE_ENERGY] || 0;
    let energyReverse = sE < 50000 && sE < tE;
    if (energyReverse && this.ticksToLive > 30 && this.store.getResTypeList().length == 0
        && this.room.storage) {
        let amount = Math.min(tE - sE, Math.floor(tE / 2), this.store.getFreeCapacity(RESOURCE_ENERGY));
        if (amount > 0) {
            this.addTask([
                UtilsTask.task(this.room.storage, "fillRes", undefined,
                    { resType: RESOURCE_ENERGY, resCount: amount }),
                UtilsTask.task(this.room.terminal, "carryRes", undefined,
                    { resType: RESOURCE_ENERGY, resCount: amount }),
            ]);
            this.execLastTask();
            return;
        }
    }
    // 终端快满（<30k 空位）或专属排空 carrier（只要 terminal 能量 >50k 或空位 <100k）
    // 且 storage 仍有空余时，优先把 terminal 多余能量（>50k）或超额储备（如 XUH2O >3000）
    // 排入 storage，尽可能把 storage 塞满并腾出市场直购/收货空间。
    const isDrain = this.memory?.drainTerminal === true;
    const drainCap = isDrain ? 100000 : 30000;
    const needDrainNow = (this.room.terminal.store.getFreeCapacity?.() ?? Infinity) < drainCap
        || (isDrain && tE > 50000);
    if (this.ticksToLive > 30 && this.store.getResTypeList().length == 0
        && this.room.storage && needDrainNow
        && (this.room.storage.store.getFreeCapacity?.() ?? 0) >= 1000) {
        let drainE = tE - 50000;
        let drainRes = drainE > 0 ? RESOURCE_ENERGY
            : resTypes.find(k => (this.room.terminal.store[k] || 0) > (RES_BALANCE_ROOM[k] || RES_HOLD_ROOM[k]));
        let drainExcess = drainRes === RESOURCE_ENERGY ? drainE
            : (drainRes ? (this.room.terminal.store[drainRes] || 0) - (RES_BALANCE_ROOM[drainRes] || RES_HOLD_ROOM[drainRes]) : 0);
        if (drainRes && drainExcess > 0) {
            let amount = Math.min(drainExcess, this.store.getFreeCapacity(drainRes),
                this.room.storage.store.getFreeCapacity(drainRes));
            if (amount > 0) {
                this.addTask([
                    UtilsTask.task(this.room.storage, "fillRes", undefined, { resType: drainRes, resCount: amount }),
                    UtilsTask.task(this.room.terminal, "carryRes", undefined, { resType: drainRes, resCount: amount }),
                ]);
                this.execLastTask();
                return;
            }
        }
    }
    while (resTypes.head()) {
        let resType = resTypes.head()
        let resCnt = RES_BALANCE_ROOM[resType] || RES_HOLD_ROOM[resType];
        let room = this.room;
        if ((room.terminal.store[resType] || 0) != resCnt && room.storage.store[resType] && room.terminal.store.getFreeCapacity(resType) > 0 ||
            (room.terminal.store[resType] || 0) > resCnt && room.storage.store.getFreeCapacity(resType) > 0) break;
        delete needBalance[resTypes.shift()]
    }
    if (!this.memory?.drainTerminal && this._balanceTerminalResource > 5) return this.popTask();
    this._balanceTerminalResource = (this._balanceTerminalResource || 0) + 1;
    // HelperVisual.showText(this,resTypes.head())
    // this.say(pro.resRoomBalanceCache[this.room.name])
    let resType = resTypes.head();
    if (resType && this.ticksToLive > 30 && this.store.getResTypeList().length == 0) {
        let resCount = (RES_BALANCE_ROOM[resType] || RES_HOLD_ROOM[resType]) - (this.room.terminal.store[resType] || 0)
        // **storage 不许向 terminal 灌能量**（除非 storage ≥10 万真有富余）：
        // 2026-11-04 实测这条把 14 个房的 storage 灌到 0 —— terminal 的 5 万
        // 交易备火是 RCL8 市场房的需求，低 RCL 房的 storage 缓冲比它重要。
        // （terminal → storage 的回填方向不受影响，照常工作。）
        if (resType == RESOURCE_ENERGY && resCount > 0 && sE < 100000) {
            delete needBalance[RESOURCE_ENERGY];
            return;
        }
        let ops = {
            resType: resType,
            resCount: resCount > 0 ? resCount : -resCount
        }
        let fromTo = [this.room.storage, this.room.terminal]
        if (resCount < 0) {
            fromTo = [this.room.terminal, this.room.storage]
        }
        let task = [
            UtilsTask.task(fromTo[1], "fillRes", undefined, ops),
            UtilsTask.task(fromTo[0], "carryRes", undefined, ops)
        ]
        if (resTypes.length == 1 && Math.abs(resCount) <= this.store.getFreeCapacity(resType)) {
            this.popTask();
        }
        this.addTask(task)
        this.execLastTask();
    } else {
        this.popTask();
    }
}



Creep.prototype.roomStorageEmpty = function () {
    // 终止决定（清空/寿命/旗撤/无 terminal）必须立即 return：
    // 原来弹完任务没有 return，下面立刻又把搬运任务加回栈里，
    // "清空 storage"的停止水位和 ttl 保护当场被推翻。
    if (pro.checkEmptyStorage(this.room) || this.ticksToLive < 30
        || !this.room.terminal
        || !this.room.find(FIND_FLAGS).filter(e => e.getPrefix() == "storageEmpty").head()) {
        this.popTask();
        this.execLastTask();
        return;
    }
    if (this.room.terminal.store.getUsedCapacity(RESOURCE_ENERGY) < 50000) {
        let ops = {
            resType: RESOURCE_ENERGY
        }
        let fromTo = [this.room.storage, this.room.terminal]
        let task = [
            UtilsTask.task(fromTo[1], "fillRes", undefined, ops),
            UtilsTask.task(fromTo[0], "carryRes", undefined, ops)
        ]
        this.addTask(task);
        this.execLastTask();
        return;
    }
    let res = this.room.storage.store.getLessResTypesExceptEnergy()
    let fromTo = [this.room.storage, this.room.terminal]
    let resType = res.head();
    if (!resType) resType = RESOURCE_ENERGY
    let ops = {
        resType: resType,
        // resCount: this.room.storage.store[resType]
    }
    let task = [
        UtilsTask.task(fromTo[1], "fillRes", undefined, ops),
        UtilsTask.task(fromTo[0], "carryRes", undefined, ops)
    ]
    this.addTask(task);
    this.execLastTask();
}



// evacuate_ROOM is local to its exact room. The flag alone never unclaims.
// Completion requires two separate clean scans and a subsequent approval.
function exitFlag(room) {
    const f=Game.flags?.["evacuate_"+room.name];
    return f?.pos.roomName===room.name && room.controller?.my ? f : undefined;
}

function exitTargets(room) {
    return Object.values(Game.rooms).filter(r=>r!==room && r.controller?.my && r.terminal?.my
        && !exitFlag(r) && r.terminal.isActive() && !r.getHostileCreeps().length
        && Game.map.hasTerminalConnection(room.name,r.name))
        .sort((a,b)=>Game.map.getRoomLinearDistance(room.name,a.name)-Game.map.getRoomLinearDistance(room.name,b.name));
}

function exitAmount(from,to,available,energy,sale) {
    let lo=0,hi=Math.floor(available);
    while(lo<hi){
        const n=Math.ceil((hi+lo)/2);
        if(Game.market.calcTransactionCost(n,from,to)+(sale?n:0)<=energy)lo=n;
        else hi=n-1;
    }
    return lo;
}

function exitSale(room,m,energy) {
    const history=Game.market.getHistory(RESOURCE_ENERGY).slice(-7).map(x=>x.avgPrice)
        .filter(p=>p>0).sort((a,b)=>a-b);
    const ref=history[Math.floor(history.length/2)];
    if(!ref)return;
    let best;
    for(const o of Game.market.getAllOrders({type:ORDER_BUY,resourceType:RESOURCE_ENERGY})){
        if(!o.roomName || !o.amount || Game.market.orders[o.id] || Game.rooms[o.roomName]?.controller?.my
            || o.price<ref*0.8 || !Game.map.hasTerminalConnection(room.name,o.roomName))continue;
        const amount=exitAmount(room.name,o.roomName,Math.min(50000,o.amount),energy,true);
        if(!amount)continue;
        const fee=Game.market.calcTransactionCost(amount,room.name,o.roomName);
        const net=amount*o.price/(amount+fee);
        if(net>=ref*0.4 && (!best||net>best.net))best={id:o.id,roomName:o.roomName,amount,net,fee,price:o.price};
    }
    if(!best)return;
    if(energy-best.amount-best.fee===1 && best.amount>1) {
        best.amount--;
        best.fee=Game.market.calcTransactionCost(best.amount,room.name,best.roomName);
        best.net=best.amount*best.price/(best.amount+best.fee);
    }
    m.code=Game.market.deal(best.id,best.amount,room.name);
    if(m.code===OK){
        room.terminal._send=true;
        m.sale={...best,tick:Game.time};
        m.sold=(m.sold||0)+best.amount;
        return true;
    }
}

function exitRun(room,flag) {
    const m=flag.memory,term=room.terminal;
    if(m.phase!=="awaitingConfirmation")delete m.confirmUnclaim;
    const orders=Object.values(Game.market.orders).filter(o=>o.roomName===room.name);
    for(const o of orders)if(o.type===ORDER_BUY)Game.market.cancelOrder(o.id);
    const destinations=term?.my && term.isActive() ? exitTargets(room) : [];
    const online=destinations.length>0;
    const danger=room.getHostileCreeps().length || global.StationDefense?.nukeEvacActive?.(room);
    const liquidate=online && !danger;

    const carriers=room.creeps("carrier").filter(c=>!c.spawning && c.room===room && c.ticksToLive>5);
    const movable=new Set(["storage","terminal","factory","lab","container","link","powerSpawn","nuker"]);
    const sources=room.find(FIND_STRUCTURES).filter(s=>s.store && movable.has(s.structureType)
        && (s.my || s.structureType==="container"));
    const units=room.find(FIND_MY_CREEPS).filter(c=>c.store);
    const remoteCargo=Object.values(Game.creeps).filter(c=>c.memory?.roomName===room.name && c.room!==room && c.store?.getUsedCapacity());
    m.remoteCargo=remoteCargo.length;
    const salvage=room.find(FIND_RUINS).concat(room.find(FIND_TOMBSTONES));
    const drops=room.find(FIND_DROPPED_RESOURCES);
    const cargo=[],totals={};
    const locked=sources.filter(s=>s.structureType==="nuker");
    m.locked=locked.reduce((a,s)=>a+Object.keys(s.store).reduce((n,k)=>n+s.store[k],0),0);
    const add=(o,k,n)=>{
        if(!(n>0))return;
        totals[k]=(totals[k]||0)+n;
        if(o!==term && !locked.includes(o)) cargo.push({o,k,n});
    };
    for(const o of sources.concat(units,salvage))
        for(const k of Object.keys(o.store))add(o,k,o.store[k]);
    for(const d of drops)add(d,d.resourceType,d.amount);
    const energy=totals.energy||0;
    // A lone unit cannot cover even the minimum transaction fee. Keep
    // the source operating until another load can settle the remainder.
    const shortFuel=energy<2 && (energy>0 || Object.keys(totals).some(k=>k!==RESOURCE_ENERGY));
    const goods=Object.keys(totals).filter(k=>k!==RESOURCE_ENERGY).sort((a,b)=>evacRank(b)-evacRank(a)||totals[b]-totals[a]);
    m.energy=energy;m.goods=goods.reduce((sum,k)=>sum+totals[k],0);
    m.updated=Game.time;m.connected=online;
    m.phase=danger?"defending":!online?"waitingConnection":goods.length?"exporting":"selling";
    if(m.goods||energy||remoteCargo.length||orders.length||!liquidate||room.spawn.some(s=>s.spawning)){
        delete m.emptySince;delete m.confirmUnclaim;
    }else{
        m.emptySince??=Game.time;
        m.phase="verifying";
        if(Game.time-m.emptySince>=10){
            m.phase="awaitingConfirmation";
            // The approval identifies this specific empty snapshot. A prior
            // confirmation cannot authorize another evacuation or new cargo.
            if(m.confirmUnclaim===room.name+"@"+m.emptySince && !term.cooldown){
                m.code=room.controller.unclaim();
                if(m.code===OK)flag.remove();
            }
        }
        return true;
    }
    if(!term || danger)return false;
    if(shortFuel){m.phase="waitingFuel";return false;}
    if(m.locked)m.phase="lockedNuker";
    if(!online && (!room.storage || room.energyAvailable<room.energyCapacityAvailable*0.7
        || room.tower.some(t=>t.store.energy<=400)))return false;
    const energyInTerminal=term.store.energy||0;
    const roomLeft=term.store.getFreeCapacity();
    const rank=j=>j.k===RESOURCE_ENERGY ? (energyInTerminal<20000?10:0) : evacRank(j.k);
    const jobs=cargo.filter(j=>!units.includes(j.o) && (liquidate || (j.o===room.storage && j.k!==RESOURCE_ENERGY)))
        .sort((a,b)=>rank(b)-rank(a)||b.n-a.n);
    let space=roomLeft-(liquidate&&!goods.length?0:Math.max(0,30000-energyInTerminal));
    // Keep withdrawals already in transit reserved across ticks.
    for(const c of carriers){
        const t=c.memory.tasks?.at(-1);
        if(t?.exitLoad && t.taskName==="carryRes"){
            const job=jobs.find(j=>j.o.id===t.id && j.k===t.resType);
            if(job)job.n-=t.resCount;
        }
    }
    const handlers=liquidate?carriers:carriers.filter(c=>c.isFree()&&c.storeEmpty()).slice(0,Math.max(0,Math.min(2,carriers.length-1)));
    if(liquidate){
        for(const c of units){
            if(c.spawning || !c.store.getCapacity() || carriers.includes(c) || c.memory.roomName!==room.name)continue;
            const k=Object.keys(c.store).find(k=>c.store[k]>0);
            if(k) c.memory.tasks=[UtilsTask.task(term,"fillRes",undefined,{resType:k,fromStorage:false})];
            else c.memory.tasks=[];
        }
    }
    for(const c of handlers){
        const k=Object.keys(c.store).find(k=>c.store[k]>0);
        if(k){
            if(roomLeft>0)c.memory.tasks=[UtilsTask.task(term,"fillRes",undefined,{resType:k,fromStorage:false})];
            continue;
        }
        if(c.memory.tasks?.some(t=>t.exitLoad))continue;
        const job=jobs.find(j=>j.n>0 && (j.k===RESOURCE_ENERGY?roomLeft:space)>0);
        if(!job){if(liquidate)c.memory.tasks=[];continue;}
        const n=Math.min(job.n,c.store.getFreeCapacity(),job.k===RESOURCE_ENERGY?roomLeft:space);
        if(!(n>0))continue;
        const data={resType:job.k,resCount:n,fromStorage:false,exitLoad:true};
        c.memory.tasks=[UtilsTask.task(term,"fillRes",undefined,data),
            UtilsTask.task(job.o,job.o.resourceType?"pickupRes":"carryRes",undefined,data)];
        job.n-=n;space-=n;
    }
    if(!liquidate)return false;
    if(!carriers.some(c=>c.ticksToLive>100)&&cargo.length && !room.creeps("carrier",false).some(c=>c.spawning)){
        const count=Math.min(25,Math.floor(room.energyAvailable/100));
        if(count>0)StationHive.trySpawn(room,room.name,Array.from({length:count},()=>[CARRY,MOVE]).flat(),"carrier",[]);
    }
    if(term.cooldown || term._send)return true;
    for(const k of goods){
        if(!term.store[k])continue;
        for(const to of destinations){
            const amount=exitAmount(room.name,to.name,Math.min(term.store[k],to.terminal.store.getFreeCapacity()-1000),energyInTerminal,false);
            if(amount<=0)continue;
            m.code=term.send(k,amount,to.name);
            if(m.code===OK){
                term._send=true;m.lastSend={tick:Game.time,k,amount,to:to.name};
                m.sent=(m.sent||0)+amount;
                return true;
            }
        }
    }
    if(goods.length){
        m.phase="staging";
        // Make space for cargo still outside a terminal full of energy.
        if(roomLeft<1000 && energyInTerminal>60000 && Game.time>=(m.nextSale||0)){
            m.nextSale=Game.time+10;
            exitSale(room,m,energyInTerminal-60000);
        }
        return true;
    }
    if(energyInTerminal && energyInTerminal<=100 && energy===energyInTerminal){
        // A final market lot may leave an unsellable single energy unit.
        // Move the remainder to an owned terminal, using it all for freight.
        for(const to of destinations){
            if(to.terminal.store.getFreeCapacity()<energyInTerminal)continue;
            const n=exitAmount(room.name,to.name,energyInTerminal,energyInTerminal,true);
            if(n && n+Game.market.calcTransactionCost(n,room.name,to.name)===energyInTerminal
                && term.send(RESOURCE_ENERGY,n,to.name)===OK){term._send=true;return true;}
        }
        m.phase="energyRemainder";
    }
    if(energyInTerminal && Game.time>=(m.nextSale||0)){
        m.nextSale=Game.time+10;
        if(!exitSale(room,m,energyInTerminal))m.phase="waitingPrice";
    }
    return true;
}

let pro = {
    exitFlag,exitRun,
    resRoomBalanceCache: {},
    update(room) {
        //RES_HOLD_ROOM[resType]
        let needBalance = pro.resRoomBalanceCache[room.name] = {}
        // _.keys(RES_BALANCE_ROOM).forEach(resType=>{
        //     if((room.storage.store[resType]||0)+(room.terminal.store[resType]||0)>=(RES_BALANCE_ROOM[resType]||0)&&
        //         room.terminal.store[resType]!=(RES_BALANCE_ROOM[resType]||0)){
        //         needBalance[resType]=1;//RES_BALANCE_ROOM[resType]-room.terminal.store[resType]
        //     }
        // })
        // _.keys(room.terminal.store).filter(e => (!RES_BALANCE_ROOM[e])&&room.terminal.store[e] > 0).forEach(resType=> needBalance[resType] = 1)

        RESOURCES_ALL.forEach(resType => {
            let resCnt = RES_BALANCE_ROOM[resType] || RES_HOLD_ROOM[resType];
            if ((room.terminal.store[resType] || 0) != resCnt && room.storage.store[resType] && room.terminal.store.getFreeCapacity(resType) > 0 ||
                (room.terminal.store[resType] || 0) > resCnt && room.storage.store.getFreeCapacity(resType) > 0) {
                needBalance[resType] = 1;//RES_BALANCE_ROOM[resType]-room.terminal.store[resType]
            }
        })
    },

    roomRequire: {},//房间需求
    /**
     * 初始化房间需求
     * @param room
     */
    roomRequireInit(room) {
        pro.roomRequire[room.name] = {};
    },
    /**
     * 房间需求变化，如果为订单为0则删除
     * send cnt 的数量
     */
    roomRequireCal(room, resType, cnt) {
        if (!pro.roomRequire[room.name]) pro.roomRequire[room.name] = {}
        if (pro.roomRequire[room.name][resType] === undefined) pro.roomRequire[room.name][resType] = 0
        pro.roomRequire[room.name][resType] -= cnt
        if (pro.roomRequire[room.name][resType] == 0) delete pro.roomRequire[room.name][resType]
    },
    /**
     * 房间需求数量
     * send cnt 的数量
     */
    roomRequireCnt(room, resType) {
        if (!pro.roomRequire[room.name]) return 0;
        if (pro.roomRequire[room.name][resType] === undefined) return 0;
        return pro.roomRequire[room.name][resType]
    },
    /**
     * **运费预算**（借鉴 Overmind TerminalNetwork.equalize 的
     * `sendAmount = min(sendAmount, sender.store - sendCost - 10)`）。
     *
     * `terminal.send` 的运费从**发送端 terminal 的能量**里扣，原来四处发送
     * （factory 调拨 / power 集中 / 平衡发送 / 爆仓泄压）都不看运费：
     * 远距离一笔 3000 的发送可能吃掉几千能量，把发送端 terminal 抽干、
     * 连带它自己的市场 deal 与平衡任务失败。
     *
     * 发送前把数量夹到「付得起运费」的范围：
     *   · 非能量资源：min(amount, (terminal.energy - FLOOR) / 每单位运费)
     *   · 能量本身：  min(amount, (terminal.energy - FLOOR) / (1 + 每单位运费))
     *     （发能量时运费也从同一份能量里扣，净到货 = amount − cost）
     * 每单位运费按 `calcTransactionCost(100)/100` 线性外推（引擎运费与数量
     * 线性、只依赖房间对，跨 tick 缓存）。夹出低于 TERMINAL_MIN_SEND(100) 的
     * 返回值由调用方跳过本次发送。
     */
    freightBudget(fromRoom, toRoomName, resType, amount) {
        let terminal = fromRoom.terminal;
        if (!terminal || !(amount > 0)) return 0;
        // Terminal Nodes（2026-12-16）：断链的房间之间 send 必失败（ERR_NO_PATH），
        // 直接按 0 处理，让上层继续找下一个可达目标。
        if (typeof Utils !== "undefined" && Utils.terminalLinked
            && !Utils.terminalLinked(fromRoom.name, toRoomName)) return 0;
        let key = fromRoom.name + ">" + toRoomName;
        if (pro._txUnitCache === undefined) pro._txUnitCache = {};
        let unit = pro._txUnitCache[key];
        if (unit === undefined) {
            unit = Game.market.calcTransactionCost(100, fromRoom.name, toRoomName) / 100;
            pro._txUnitCache[key] = unit;
        }
        let energy = terminal.store[RESOURCE_ENERGY] || 0;
        let budget = Math.max(0, energy - FREIGHT_ENERGY_FLOOR);
        let costPerUnit = resType == RESOURCE_ENERGY ? 1 + unit : unit;
        let affordable = Math.floor(budget / Math.max(costPerUnit, 0.001));
        return Math.max(0, Math.min(amount, affordable));
    },
    /** 终端运费单位成本 calcTransactionCost(100)/100，按房间对缓存（与 freightBudget 共用同一缓存）。 */
    txUnitCost(fromRoomName, toRoomName) {
        if (pro._txUnitCache === undefined) pro._txUnitCache = {};
        let key = fromRoomName + ">" + toRoomName;
        let unit = pro._txUnitCache[key];
        if (unit === undefined) unit = pro._txUnitCache[key] = Game.market.calcTransactionCost(100, fromRoomName, toRoomName) / 100;
        return unit;
    },
    /** 能量参考价（credits/单位）：历史均价；缺失时用 70 兜底，保证比价口径统一。 */
    energyValuePrice() {
        let p = global.StrategyMarketPrice && StrategyMarketPrice.getResTypeHistory
            ? StrategyMarketPrice.getResTypeHistory(RESOURCE_ENERGY) : 0;
        return p > 0 ? p : 70;
    },
    /**
     * 满级房是否已「墙满」：RCL8 且 Defense 维护表里没有低于目标的 rampart。
     * 只有这种房没有本地修墙缺口、能量才可以对外售卖/调拨（用户 2026-12-17）。
     */
    wallsFull(room) {
        if (!room || room.level !== 8) return false;
        let defense = global.StationDefense;
        if (!defense || typeof defense.firstWallNeedingRepair !== "function") return false;
        if (defense.repairWallAffordable && !defense.repairWallAffordable(room)) return false;
        if (defense.needRepairWallMap && !defense.needRepairWallMap[room.name]) return false;
        return !defense.firstWallNeedingRepair(room);
    },
    /** 满级且墙满房的能量富余额（storage+terminal 超过 ENERGY_SURPLUS_KEEP 的部分）。 */
    energySurplus(room) {
        if (!pro.wallsFull(room)) return 0;
        return Math.max(0, StationCarry.roomMassStoreCnt(room, RESOURCE_ENERGY) - ENERGY_SURPLUS_KEEP);
    },
    /**
     * 能量的市场「替代价差」（credits/单位）：在 from 卖掉 1 能量（最优买单净价 =
     * 出价 − 运费×P）与在 to 买进 1 能量（最优卖单成本 = 要价 + 运费×P）的差价。
     * 直送 1 单位只烧 txUnit×P 的运费能量 —— 低于这个价差直送划算，否则市场更划算。
     */
    energyMarketSpread(fromRoomName, toRoomName) {
        let market = global.StrategyMarket;
        if (!market || typeof market.getAllOrdersCacheList !== "function") return undefined;
        let P = pro.energyValuePrice();
        let sellNet = -Infinity, buyCost = Infinity;
        for (const o of market.getAllOrdersCacheList(RESOURCE_ENERGY, ORDER_BUY) || []) {
            if (!(o && o.amount > 0 && o.price > 0) || typeof o.roomName !== "string") continue;
            if (Game.market.orders && Game.market.orders[o.id]) continue; // 自己的单不可成交
            let net = o.price - pro.txUnitCost(fromRoomName, o.roomName) * P;
            if (net > sellNet) sellNet = net;
        }
        for (const o of market.getAllOrdersCacheList(RESOURCE_ENERGY, ORDER_SELL) || []) {
            if (!(o && o.amount > 0 && o.price > 0) || typeof o.roomName !== "string") continue;
            if (Game.market.orders && Game.market.orders[o.id]) continue;
            let cost = o.price + pro.txUnitCost(toRoomName, o.roomName) * P;
            if (cost < buyCost) buyCost = cost;
        }
        if (!(sellNet > -Infinity) || !(buyCost < Infinity)) return undefined;
        return buyCost - sellNet;
    },
    /** 送能量比价：距离不过远 + 直送成本 < 市场「卖掉+买入」的差价（无报价可比时放行）。 */
    energySendWorthIt(fromRoomName, toRoomName, amount) {
        if (!(amount > 0)) return false;
        let unit = pro.txUnitCost(fromRoomName, toRoomName);
        if (unit > ENERGY_TRANSFER_MAX_FRAC) return false;
        let spread = pro.energyMarketSpread(fromRoomName, toRoomName);
        if (spread === undefined) return true;
        return unit * pro.energyValuePrice() < spread;
    },
    /**
     * 满级且墙满房的富余能量 → 直接卖给出价最高的买单（用户 2026-12-17「可以售卖」）。
     * 净价 = 买单价 − 运费占比×能量参考价（deal 时 terminal 还要另付运费能量）；
     * 净价 < 参考价×ENERGY_SELL_NET_FLOOR 不卖；本轮已调拨给需要房间（send）也不卖。
     * 每 40 tick 每房检查一次（与 balance 的 10/20 tick 节拍错开）。
     */
    sellSurplusEnergy(room) {
        if ((Game.time + room.hashCode()) % 40 != 0) return 0;
        if (room._energyTransferTick === Game.time) return 0;
        let surplus = pro.energySurplus(room);
        if (!(surplus >= ENERGY_SURPLUS_MIN_SEND)) return 0;
        if (!room.terminal || room.terminal.cooldown || room.terminal._send) return 0;
        let market = global.StrategyMarket;
        if (!market || typeof market.getAllOrdersCacheList !== "function") return 0;
        let P = pro.energyValuePrice();
        let best, bestNet = 0;
        for (const o of market.getAllOrdersCacheList(RESOURCE_ENERGY, ORDER_BUY) || []) {
            if (!(o && o.amount > 0 && o.price > 0) || typeof o.roomName !== "string") continue;
            if (Game.market.orders && Game.market.orders[o.id]) continue; // 自己的买单
            let net = o.price - pro.txUnitCost(room.name, o.roomName) * P;
            if (net > bestNet) { bestNet = net; best = o; }
        }
        if (!best || bestNet < P * ENERGY_SELL_NET_FLOOR) return 0;
        let unit = pro.txUnitCost(room.name, best.roomName);
        let energy = room.terminal.store[RESOURCE_ENERGY] || 0;
        // deal 发能量时 terminal 扣 amount + 运费：留 FREIGHT_ENERGY_FLOOR 底火
        let affordable = Math.floor(Math.max(0, energy - FREIGHT_ENERGY_FLOOR) / (1 + unit));
        let amount = Math.floor(Math.min(surplus, best.amount, affordable));
        if (amount < 100) return 0;
        if (Game.market.deal(best.id, amount, room.name) === OK) {
            Logger.log("Resource", "sell surplus energy", room.name, "->", best.roomName, amount, Math.round(bestNet));
            return amount;
        }
        return 0;
    },
    /**
     * 更新房间的需求
     * @param room
     */
    processRoom(room) {
        pro.roomRequireInit(room);
        for (let resType of _.keys(RES_BALANCE_ROOM)) {
            let targetStorageCnt = room.storage ? (room.storage.store[resType] || 0) : 0
            let target = RES_BALANCE_ROOM[resType] * 2;
            // 用户 2026-12-17：非满级房（还在升级）的能量目标提到 20 万，多囤的能量
            // 交给 upgrader 消耗（StationUpgrade 同步按能量加密 upgrader 编制）。
            if (resType == RESOURCE_ENERGY && room.level < 8) target = Math.max(target, ENERGY_UPGRADE_TARGET);
            if ((room.terminal.store[resType] || 0) + targetStorageCnt < target) {
                pro.roomRequireCal(room, resType, -(target - ((room.terminal.store[resType] || 0) + targetStorageCnt)));
            }
        }
        // log(room.name,pro.roomRequire[room.name])
    },
    needBalanceWithPowerFactoryRoom(room) { // 富集商品
        // Factory production is restored in a later profile. Normal terminal
        // and storage balancing does not depend on its commodity tables.
        if (!global.StationFactory || !global.BALANCE_POWER_FACTORY_LIST || !global.BALANCE_POWER_FACTORY_MAP) return;
        if ((Game.time + room.hashCode()) % 10 != 0) return;
        let level = StrategyFactoryPowerCreep.getPowerFactoryLevel(room);
        let trade = room.flags("trade").length > 0 || room.name == 'E21N9'
        if (level && room.factory && room.terminal && room.storage && !room.terminal.cooldown && (!room.factory.level || room.factory.level===level)) {
            const stock=(r,k)=>(r.terminal.store[k]||0)+(r.storage?.store[k]||0)+(r.factory?.store[k]||0);
            let require = BALANCE_POWER_FACTORY_LIST[level].concat(trade ? BALANCE_POWER_FACTORY_LIST[6] : [])
                .filter(e => (room.terminal.store[e[0]] || 0) + (room.storage.store[e[0]] || 0) < Math.min(3000, e[1] * 2)) // 少于2倍进行require
                .reduce((all, e) => { all[e[0]] = Math.max(Math.min(3000,e[1]*2)-stock(room,e[0]),all[e[0]]||0); return all }, {})
            let rooms = ManagerRooms.getNormalRoom().filter(e => e.my && e.name != room.name && e.terminal && !e.terminal.cooldown)
                .map(e => [e, StrategyFactoryPowerCreep.getPowerFactoryLevel(e) || 0])
                // .filter(e=>e[1]<level) // 只往高处传
                .sort((a, b) => a[1] - b[1])// 按等级从小到大排序
            // .map(e=>e[0])

            // log(room.name,require)
            // Supply scarce intermediate products first. A single high-level
            // recipe may only need 1-6 units. Leave ordinary bulk freight alone.
            const tier=k=>global.COMMODITIES?.[k]?.level||0;
            const priority=Game.shard.name==="shard2" && Game.time-Memory.factoryChain?.tick<100
                ? Memory.factoryChain.score : undefined;
            const ordered=Object.keys(require).filter(k=>k!==RESOURCE_ENERGY)
                .sort((a,b)=>(priority?.[b]||0)-(priority?.[a]||0) || tier(b)-tier(a));
            for (let resType of ordered) {
                for (let fromRoomLevel of rooms) {
                    let resCnt = require[resType]
                    if (resCnt <= 0) continue;
                    let fromRoom = fromRoomLevel[0]
                    let fromLevel = fromRoomLevel[1]
                    if (fromRoom.terminal._send) continue;
                    const terminal=fromRoom.terminal;
                    const fromCnt=(terminal.store[resType]||0)+(fromRoom.storage?.store[resType]||0);
                    const reserve=2*Math.max(BALANCE_POWER_FACTORY_MAP[fromLevel]?.[resType]||0,
                        fromRoom.flags?.("trade")?.length ? BALANCE_POWER_FACTORY_MAP[6][resType]||0 : 0);
                    const active=fromRoom.memory?.stationFactory;
                    const committed=active?.stat==="fill" ? active.produce?.needs?.find(p=>p[0]===resType)?.[1]||0 : 0;
                    const surplus=fromCnt-Math.max(reserve,committed);
                    const free=room.terminal.store.getFreeCapacity?.()??Infinity;
                    let amount=Math.floor(Math.min(surplus,resCnt,terminal.store[resType]||0,free));
                    if (!(amount>0)) continue;
                    amount=pro.freightBudget(fromRoom,room.name,resType,amount);
                    if (!(amount>0) || amount<100 && !tier(resType)) continue;
                    if (Game.market.calcTransactionCost(amount,fromRoom.name,room.name)>
                        (terminal.store[RESOURCE_ENERGY]||0)-FREIGHT_ENERGY_FLOOR) continue;
                    if (fromRoom.terminal.send(resType,amount,room.name)===OK) {
                        terminal._send=true;
                        room.memory.lastFactoryDelivery={tick:Game.time,from:fromRoom.name,resType,amount};
                        return;
                    }
                }
            }
        }
    },
    powerPriorityProcess(room) {
        if (StationCarry.roomMassStoreCnt(room, RESOURCE_ENERGY) > 250000 && StationCarry.roomMassStoreCnt(room, RESOURCE_POWER) <= 6000) {// 能量严重溢出
            let rooms = ManagerRooms.getNormalRoom().filter(e => e.my && e.name != room.name && e.terminal && !e.terminal._send)
                .map(e => [e, StationCarry.roomMassStoreCnt(e, RESOURCE_POWER)])// power 从大到小排序
                .sort((a, b) => b[1] - a[1]).map(e => e[0])
            let targetRoom = rooms.find(e => !e._power_vis && StationCarry.roomMassStoreCnt(e, RESOURCE_ENERGY) < 210000 && e.terminal.store[RESOURCE_POWER] > 1000)
            if (targetRoom) {
                targetRoom._power_vis = true
                let pAmount = pro.freightBudget(targetRoom, room.name, RESOURCE_POWER, targetRoom.terminal.store[RESOURCE_POWER])
                if (pAmount >= 100) {
                    targetRoom.terminal.send(RESOURCE_POWER, pAmount, room.name);
                    Logger.log("Resource", targetRoom.name + " -> " + room.name + " power " + pAmount)
                }
            }
        }
    },
    balanceWithOtherRoom(room) {
        if ((Game.time + room.hashCode()) % 10 != 0) return;
        pro.processRoom(room);
        pro.powerPriorityProcess(room);
        /**
         * 平衡房间之间的资源的策略
         * 保证 storage + terminal >= RES_BALANCE_ROOM[resType]个以上
         * 当大于 RES_BALANCE_ROOM[resType] * 3 时供给
         * terminal 控制与 RES_BALANCE_ROOM[resType] 一致
         */
        if (!room.terminal.cooldown && !room.terminal._send) {
            // let t = Game.cpu.getUsed()
            let targetInfo = ManagerRooms.getNormalRoom().filter(e => e.my && e.name != room.name && e.terminal)
                // 不传已废弃的 continuous=true：12-16 更新后终端运费不再按世界边缘环绕计算，
                // 按默认（不环绕）距离排序才与真实运费一致。
                .map(e => [e, Game.map.getRoomLinearDistance(e.name, room.name)])
                // 存量能量见底的房间优先（E53S21 停摆时不应被更近的普通需求挤掉）。
                // Precompute each room's energy once: calling roomMassStoreCnt in
                // the comparator performed ~N log N storage/terminal store reads.
                .map(([e, dist]) => [e, dist, StationCarry.roomMassStoreCnt(e, RESOURCE_ENERGY)])
                .sort((a, b) => {
                    if (a[2] < 20000 || b[2] < 20000) return a[2] - b[2];
                    return a[1] - b[1];
                }).map(e => e[0])
            let targetRooms = targetInfo;

            // 紧急要塞补给（无硬编码房名，按 meleeDefense.enabled === true 识别）：
            // 终端节点刚恢复连通时，优先从所有连通且有余量的己方房调拨 XUH2O / XGHO2 / XZHO2
            // （不再受 3×3000=9000 普通平衡线限制），并在要塞 terminal 缺启动能量时先送一笔种子能量用于 market.deal 付运费。
            for (let targetRoom of targetRooms) {
                if (targetRoom.memory?.meleeDefense?.enabled !== true) continue;
                if (typeof targetRoom.terminal.isActive === "function" && !targetRoom.terminal.isActive()) continue;
                if (typeof Utils !== "undefined" && Utils.terminalLinked
                    && !Utils.terminalLinked(room.name, targetRoom.name)) continue;
                let targetFree = targetRoom.terminal.store.getFreeCapacity?.() ?? Infinity;
                if (targetFree < 100) continue;
                for (let resType in EMERGENCY_DEFENSE_BOOSTS) {
                    let targetNeed = EMERGENCY_DEFENSE_BOOSTS[resType];
                    let have = StationCarry.roomMassStoreCnt(targetRoom, resType);
                    if (have >= targetNeed) continue;
                    let senderTotal = StationCarry.roomMassStoreCnt(room, resType);
                    let senderTm = room.terminal.store[resType] || 0;
                    let spare = senderTotal - EMERGENCY_DEFENSE_BOOST_KEEP;
                    if (senderTm < 90 || spare <= 0) continue;
                    let amount = Math.floor(Math.min(targetNeed - have, senderTm, spare, targetFree));
                    amount = pro.freightBudget(room, targetRoom.name, resType, amount);
                    if (amount < 90) continue;
                    if (room.terminal.send(resType, amount, targetRoom.name) === OK) {
                        room.terminal._send = true;
                        (pro.resRoomBalanceCache[room.name] = pro.resRoomBalanceCache[room.name] || {})[resType] = 1;
                        (pro.resRoomBalanceCache[targetRoom.name] = pro.resRoomBalanceCache[targetRoom.name] || {})[resType] = 1;
                        Logger.log("Resource", "fortress boost send : " + room.name + " -> " + targetRoom.name + " = (" + amount + ", " + resType + ")");
                        return;
                    }
                }
                let targetTmE = targetRoom.terminal.store[RESOURCE_ENERGY] || 0;
                if (targetTmE < 5000 && StationCarry.roomMassStoreCnt(targetRoom, RESOURCE_ENERGY) < 50000
                    && (room.terminal.store[RESOURCE_ENERGY] || 0) >= 20000) {
                    let seedAmt = pro.freightBudget(room, targetRoom.name, RESOURCE_ENERGY,
                        Math.min(15000, (room.terminal.store[RESOURCE_ENERGY] || 0) - 5000, targetFree));
                    if (seedAmt >= 1000 && room.terminal.send(RESOURCE_ENERGY, seedAmt, targetRoom.name) === OK) {
                        room.terminal._send = true;
                        room._energyTransferTick = Game.time;
                        Logger.log("Resource", "fortress seed energy : " + room.name + " -> " + targetRoom.name + " = " + seedAmt);
                        return;
                    }
                }
            }

            let sendAble = {} // 计算哪些可以发送
            // 要塞房（meleeDefense.enabled === true）优先囤料：普通平衡不再把主防 T3 和能量往外调出
            const senderIsFortress = room.memory?.meleeDefense?.enabled === true;
            for (let resType of _.keys(RES_BALANCE_ROOM)) {
                if (resType == RESOURCE_ENERGY) continue; // 能量走下面的专用规则
                if (senderIsFortress && Object.prototype.hasOwnProperty.call(EMERGENCY_DEFENSE_BOOSTS, resType)) continue;
                let StorageCnt = room.storage ? room.storage.store[resType] : 0
                if (room.terminal.store[resType] + StorageCnt > RES_BALANCE_ROOM[resType] * 3
                    && room.terminal.store[resType] >= RES_BALANCE_ROOM[resType]) {
                    sendAble[resType] = RES_BALANCE_ROOM[resType]
                }
            }
            // 用户 2026-12-17 能量调拨：总量（storage+terminal）超过 3×5 万平衡线、
            // terminal 还付得起运费（≥20000）即可发 —— 原规则要求 terminal ≥50000，
            // 实测 E34S29 terminal 49948 只差 52 就整条调拨被卡死。
            // 满级且墙满的富余房（energySurplus）另外按超过留存线的量加大额度。
            let roomEnergyTotal = (room.storage ? room.storage.store[RESOURCE_ENERGY] || 0 : 0)
                + (room.terminal.store[RESOURCE_ENERGY] || 0);
            if (!senderIsFortress && roomEnergyTotal > RES_BALANCE_ROOM[RESOURCE_ENERGY] * 3
                && room.terminal.store[RESOURCE_ENERGY] >= 20000) {
                sendAble[RESOURCE_ENERGY] = RES_BALANCE_ROOM[RESOURCE_ENERGY];
            }
            let energySurplus = senderIsFortress ? 0 : pro.energySurplus(room);
            if (energySurplus > 0) {
                sendAble[RESOURCE_ENERGY] = Math.max(sendAble[RESOURCE_ENERGY] || 0, energySurplus);
            }
            // 紧急能量援助：目标房能量见底时，即使本房总量没到 3 倍标准，
            // 只要 terminal 能量 >=20000 且 storage+terminal 合计 >60000，
            // 也允许向缺能房间发送最多 30000 能量（E53S21 恢复用）。
            if (!senderIsFortress && sendAble[RESOURCE_ENERGY] === undefined) {
                let eStorage = room.storage ? (room.storage.store[RESOURCE_ENERGY] || 0) : 0;
                let eTerminal = room.terminal.store[RESOURCE_ENERGY] || 0;
                // 能量不充裕时不做普通房间间搬运（每次 send 都会消耗 transaction energy）。
                // 只有确实存在 <2 万能量的饥饿房，才从 >4 万缓冲的房紧急援助。
                let hasStarving = targetRooms.some(e => StationCarry.roomMassStoreCnt(e, RESOURCE_ENERGY) < 20000);
                let surplus = eStorage + eTerminal - 40000;
                if (hasStarving && eTerminal >= 20000 && surplus > 0) {
                    sendAble[RESOURCE_ENERGY] = Math.min(eTerminal, surplus, 30000);
                }
            }
            // **ops 特例：terminal 存量满格即可发**（2026-11-03 实测）。
            //
            // ops 产出自 power creep（全账号 12 只 ≈ 1/tick 量级），3× 门槛
            // （>9000）实测永不触发——丰房囤在 terminal 3000 cap（W34N52
            // 双满 6000 卡死、E53S21 8722）、饥房 37~198（低于 PC 施法成本
            // 100×2 与 needOpPowerSpawn 的 600 门槛），永不调拨。
            // ops 满格（>= 3000）就算可发，把存量匀给缺 room 的房间，
            // 发送端 terminal 清空后由 PC 继续慢慢产，自然收敛。
            if (sendAble[RESOURCE_OPS] === undefined
                && room.terminal.store[RESOURCE_OPS] >= RES_BALANCE_ROOM[RESOURCE_OPS]) {
                sendAble[RESOURCE_OPS] = room.terminal.store[RESOURCE_OPS];
            }
            for (let targetRoom of targetRooms) {
                for (let resType in sendAble) {
                    // 低能量模式：能量只救 <2 万的饥饿房，不再 50k <-> 50k 互相搬运。
                    if (resType == RESOURCE_ENERGY
                        && !StationHive.isEnergyAbundant()
                        && StationCarry.roomMassStoreCnt(targetRoom, RESOURCE_ENERGY) >= 20000) continue;
                    let requireCnt = pro.roomRequireCnt(targetRoom, resType)
                    if (requireCnt) {
                        let amount = Math.min(requireCnt, sendAble[resType])
                        if (RESOURCE_ENERGY == resType) amount = Math.min(requireCnt, Math.floor(sendAble[resType] / 2))
                        // 用户 2026-12-17：送能量要先算账 —— 离得近 + 比市场「卖掉+买入」
                        // 便宜才送（energySendWorthIt），否则留给市场/本地消耗。
                        if (resType == RESOURCE_ENERGY
                            && !pro.energySendWorthIt(room.name, targetRoom.name, amount)) continue;
                        // 运费预算：远距离大额发送先把运费从发送端预算里扣掉
                        amount = pro.freightBudget(room, targetRoom.name, resType, amount)
                        if (amount < 100) continue;
                        let code = room.terminal.send(resType, amount, targetRoom.name);
                        if (code == OK) {
                            pro.resRoomBalanceCache[room.name][resType] = 1;
                            pro.resRoomBalanceCache[targetRoom.name][resType] = 1;
                            pro.roomRequireCal(targetRoom, resType, amount)
                            if (resType == RESOURCE_ENERGY) room._energyTransferTick = Game.time;
                        }
                        //log(room.name,targetRoom.name,amount,resType,code)
                        return;
                        //break;
                    }
                }
            }

            let storageFree = room.storage && room.storage.store.getFreeCapacity()
            if (storageFree < STORAGE_MIN_CAP_CNT) {
                let maxCnt = 0;
                let maxResType = undefined;
                if (room.storage.store[RESOURCE_ENERGY] > room.storage.store.getCapacity(RESOURCE_ENERGY) * 0.3) {
                    maxCnt = room.storage.store[RESOURCE_ENERGY];
                    maxResType = RESOURCE_ENERGY;
                }
                for (let k in room.storage.store) {
                    let resCnt = room.storage.store[k];
                    if (resCnt > maxCnt && room.terminal.store[k] > 100) {
                        if ((!NOT_FULL_SEND_RES_SET.has(k) && resCnt > 3000) || (resCnt > 100000 && k != RESOURCE_ENERGY)) {
                            maxResType = k
                            maxCnt = resCnt
                        }
                    }
                }
                if (maxCnt) {
                    let sends = (targetRoom, mul) => {
                        if (targetRoom.storage && targetRoom.storage.store.getFreeCapacity() > STORAGE_MIN_CAP_CNT * mul) {
                            let amount = pro.freightBudget(room, targetRoom.name, maxResType, Math.min(room.terminal.store[maxResType], 3000))
                            if (amount < 100) return false;
                            let code = room.terminal.send(maxResType, amount, targetRoom.name);
                            if (code == OK) Logger.log("Resource", "full storage send : " + room.name + " -> " + targetRoom.name + " = ( " + amount + " , " + maxResType + " ) ")
                            if (code == OK) return true;
                        }
                    }
                    if (targetRooms.find(e => sends(e, 10))) return;
                    if (targetRooms.find(e => sends(e, 5))) return;
                    if (targetRooms.find(e => sends(e, 2))) return;
                }
            }

        }
    },
    checkEmptyStorage(room) {
        if (room.storage && room.terminal) {
            let resTypes = room.storage.store.getResTypeList()
            if (resTypes.filter(e => e != RESOURCE_ENERGY).head()) {
                return false;
            }
            if (room.storage.store[RESOURCE_ENERGY] > 10000) return false;
        }
        return true;
    },
    storageEmpty(room) {
        if ((Game.time + room.hashCode()) % 10 != 0) return;
        if (!room.balancingTerminalResource && !pro.checkEmptyStorage(room)) {
            let carrier = room.creeps("carrier").filter(e => e.isFree() && e.storeEmpty() && e.ticksToLive > 90).head();
            if (carrier) carrier.addTask([UtilsTask.task(room.storage, "roomStorageEmpty", "registerBalanceTerminalResource")])
        }
    },
    sendEmptyRoom(room, roomName) {
        if (room.terminal && !room.terminal.cooldown) {
            let targetRoom = undefined;
            if (!roomName) {  // 获得最近的可发送房间
                targetRoom = ManagerRooms.getNormalRoom().filter(e => e.my && e.terminal && e.name != room.name)
                    .map(e => [e, Game.map.getRoomLinearDistance(room.name, e.name)])
                    .sort((a, b) => a[1] - b[1]).map(a => a[0]).head()
            } else if (roomName == "random") {
                let rooms = ManagerRooms.getNormalRoom().filter(e => e.my && e.name != room.name
                    && e.terminal && e.storage.store.getFreeCapacity(RESOURCE_ENERGY) > 100000);// 必须要有空闲的容量
                if (rooms.length == 0) Logger.log("Resource", "you have not enough rooms")
                targetRoom = Utils.randomGet(_.sample(rooms, 1))
            } else {
                targetRoom = Game.rooms[roomName]
                if (!targetRoom || !targetRoom.my) Logger.log("Resource", "storageEmpty_" + roomName + " is not yours")
            }
            if (targetRoom) {
                let res = room.terminal.store.getLessResTypesExceptEnergy()
                let resType = res.head();
                if (!resType) resType = RESOURCE_ENERGY
                let energyCnt = room.terminal.store[RESOURCE_ENERGY];
                if (!energyCnt) return;
                // send 不接受非整数 amount（奇数能量 /2 出 x.5 时 ERR_INVALID_ARGS），
                // 且 TERMINAL_MIN_SEND=100 以下无法发送 —— 不足 100 就留着
                let amount = Math.floor(Math.min(energyCnt / 2, room.terminal.store[resType]))
                if (amount < TERMINAL_MIN_SEND) return
                if (roomName == "random") amount = Math.min(amount, 10000)
                amount = pro.freightBudget(room, targetRoom.name, resType, amount)
                if (amount < TERMINAL_MIN_SEND) return

                let code = room.terminal.send(resType, amount, targetRoom.name)
                Logger.log("Resource", "storageEmpty from ", room.name, "to", targetRoom.name, amount, resType, code)
            } else throw new Error("targetRoom not found")
        }
    },
    // 终端护墙快没了：贵重资源先转走，别等终端被拆掉一起没了。
    terminalEvacuate(room) {
        const terminal = room.terminal;
        if (!terminal || !terminal.my || terminal.cooldown > 0) return;
        const hostiles = room.getHostileCreeps ? room.getHostileCreeps() : room.find(FIND_HOSTILE_CREEPS);
        if (!hostiles.length) return;
        const rampart = room.lookForAt(LOOK_STRUCTURES, terminal.pos.x, terminal.pos.y)
            .find(s => s.structureType === STRUCTURE_RAMPART && s.my);
        if (rampart && rampart.hits >= TERMINAL_EVAC_RAMPART_HITS) return;
        const target = pro.evacTarget(room);
        if (!target) return;
        const energy = terminal.store[RESOURCE_ENERGY] || 0;
        const valuables = Object.keys(terminal.store)
            .filter(r => r !== RESOURCE_ENERGY && terminal.store[r] > 0)
            .sort((a, b) => evacRank(b) - evacRank(a) || terminal.store[b] - terminal.store[a]);
        const type = valuables[0] || (energy > TERMINAL_EVAC_ENERGY_KEEP ? RESOURCE_ENERGY : null);
        if (!type) return;
        const amount = type === RESOURCE_ENERGY ? energy - TERMINAL_EVAC_ENERGY_KEEP : terminal.store[type];
        const cost = Game.market.calcTransactionCost(amount, room.name, target.name);
        if (energy - cost < (type === RESOURCE_ENERGY ? 0 : TERMINAL_EVAC_ENERGY_KEEP / 2)) return;
        const code = terminal.send(type, amount, target.name);
        if (code === OK) Logger.log("Resource", "terminal evac", room.name, "->", target.name, type, amount);
    },
    evacTarget(room) {
        let best, bestDistance = Infinity;
        for (const name in Game.rooms) {
            const other = Game.rooms[name];
            if (name === room.name || !other.controller || !other.controller.my) continue;
            if (!other.terminal || !other.terminal.my || Game.flags?.["evacuate_"+name]?.pos.roomName===name) continue;
            if (other.find(FIND_HOSTILE_CREEPS).length) continue;
            if (other.terminal.store.getFreeCapacity() < 5000) continue;
            if (typeof Utils !== "undefined" && Utils.terminalLinked
                && !Utils.terminalLinked(room.name, name)) continue;
            const distance = Game.map.getRoomLinearDistance(room.name, name);
            if (distance < bestDistance) { bestDistance = distance; best = other; }
        }
        return best;
    },
    exec(room) {
        if(exitFlag(room))return;
        // shard3 节能：房间间终端平衡放慢到 20 tick 一次（发送对 20 tick
        // 延迟不敏感），减少 processRoom/targetRooms 扫描的固定开销。
        const interval = (typeof isSaveCpu !== "undefined" && isSaveCpu) ? 20 : 10;
        if ((Game.time + room.hashCode()) % interval != 0) return;
        pro.terminalEvacuate(room);
        // ManagerFlags.init 每 tick 已按可见房间缓存 flag 列表，直接复用，
        // 省掉两次 room.find(FIND_FLAGS) 扫描。
        let roomFlags = room.flags();
        if (roomFlags.find(flag => SPECIAL_ROOM.has(flag.getPrefix()) && flag.getPrefix() != "storageEmpty")) return;
        let flag = roomFlags.filter(e => e.getPrefix() == "storageEmpty").head();
        if (flag) {
            let toRoomName = flag.getRoomName()
            pro.storageEmpty(room)
            if (room.terminal && room.terminal.store.getUsedCapacity(RESOURCE_ENERGY) > 5000) {
                pro.sendEmptyRoom(room, toRoomName);
            }
        }
        else {
            // Keep evacuation, active jobs, boost supply and energy rescue
            // responsive. Defer ordinary stock shuffling on the 20 CPU shard.
            if (Game.shard?.name==="shard3" && Game.cpu.bucket<4000 && room.storage && room.terminal
                && !room._siege && !room._boost_need?.length
                && room.storage.store[RESOURCE_ENERGY]>=50000 && room.terminal.store[RESOURCE_ENERGY]>=5000
                && (Game.time+room.hashCode())%60!==0) return;
            pro.balance(room);
        }
    },
    balance(room) {
        // A rebuilt terminal can receive energy before storage exists.
        if (room.terminal?.my && !room.storage && room.level>=6 && room.spawn?.length) {
            pro.roomRequireInit(room);
            pro.resRoomBalanceCache[room.name]={};
            const energy=room.terminal.store[RESOURCE_ENERGY]||0;
            if (energy<5000 && room.terminal.isActive() && !room.find(FIND_HOSTILE_CREEPS).length) {
                const need=Math.min(15000-energy,room.terminal.store.getFreeCapacity());
                if (need>=100) pro.roomRequireCal(room,RESOURCE_ENERGY,-need);
            }
            return;
        }
        if (!(room.storage && room.storage.my && room.terminal && room.terminal.my)) return;
        // 如果没更新过，或者30t跟新一次
        if (!pro.resRoomBalanceCache[room.name] || (Game.time + room.hashCode()) % 30 == 0) pro.update(room);

        // 要塞房（meleeDefense.enabled === true）专属 terminal -> storage 排空 carrier：
        // 只要 terminal 空位 <100k、或能量 >50k、或 XUH2O >3k，且 storage 仍有空余，
        // 固定指派 1 只 carrier 持续往 storage 搬空，其余 carrier 正常服务 hive。
        const allCarriers = room.creeps("carrier");
        const isFortress = room.memory?.meleeDefense?.enabled === true;
        const needFortressDrain = isFortress
            && (room.storage.store.getFreeCapacity?.() ?? 0) >= 1000
            && ((room.terminal.store.getFreeCapacity?.() ?? Infinity) < 100000
                || (room.terminal.store[RESOURCE_ENERGY] || 0) > 50000
                || (room.terminal.store.XUH2O || 0) > 3000);
        let drainCarrier = allCarriers.find(e => e.memory?.drainTerminal === true);
        if (!needFortressDrain && drainCarrier) {
            delete drainCarrier.memory.drainTerminal;
            drainCarrier = null;
        }
        if (needFortressDrain && allCarriers.length >= 2) {
            if (!drainCarrier) {
                drainCarrier = allCarriers
                    .filter(e => e.storeEmpty() && e.ticksToLive > 120)
                    .sort((a, b) => Number(b.isFree?.() === true) - Number(a.isFree?.() === true)
                        || (a.pos.getRangeTo?.(room.terminal) ?? 0) - (b.pos.getRangeTo?.(room.terminal) ?? 0)
                        || (b.ticksToLive || 0) - (a.ticksToLive || 0))[0];
                if (drainCarrier) drainCarrier.memory.drainTerminal = true;
            }
            if (drainCarrier && drainCarrier.isFree() && drainCarrier.storeEmpty() && drainCarrier.ticksToLive > 60) {
                drainCarrier.addTask([UtilsTask.task(room.terminal, "balanceTerminalResource", "registerBalanceTerminalResource")]);
                room.balancingTerminalResource = true;
            }
        }
        // hive 缺能时，唯一空闲 carrier 必须留给 hive 搬运，terminal/storage
        // 内部平衡让位于生存（W33N53/W34N52 的 bootstrap carrier 曾被它拐走）。
        // 例外：terminal 已接近满仓（<30k 空位）且 storage 富余时，放行排空以免堵死收发。
        const terminalNearlyFull = (room.terminal.store.getFreeCapacity?.() ?? Infinity) < 30000
            && (room.storage.store.getFreeCapacity?.() ?? 0) >= 30000
            && ((room.terminal.store[RESOURCE_ENERGY] || 0) > 100000
                || (room.terminal.store.XUH2O || 0) > 3000);
        if (!room.balancingTerminalResource && _.keys(pro.resRoomBalanceCache[room.name]).length > 0
            && (!StationHive.HiveNeedToFill(room) || terminalNearlyFull)) {
            let carrier = allCarriers.filter(e => !e.memory?.drainTerminal && e.isFree() && e.storeEmpty() && e.ticksToLive > 90).head();
            // if(carrier) carrier.say(_.keys(pro.resRoomBalanceCache[room.name]).length)
            if (carrier) carrier.addTask([UtilsTask.task(room.terminal, "balanceTerminalResource", "registerBalanceTerminalResource")])
        }
        pro.balanceWithOtherRoom(room);
        // 用户 2026-12-17：满级且墙满房的富余能量 —— 没调拨出去就卖给出价最高的买单。
        pro.sellSurplusEnergy(room);
        pro.needBalanceWithPowerFactoryRoom(room);
    }
}


global.StrategyResourceBalance = pro;
