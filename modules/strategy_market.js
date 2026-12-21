/*

StrategyMarket.showAllRes()
 */

// 以下这两个需要两两对应
let RES_BUY_AMOUNT_ROOM = {};// storage 数量少于多少挂单买入
let RES_BUY_MAX_PRICE_ROOM = {};// 价格少于多少挂单买入
let RES_BUY_MIN_HOLD_ROOM = {};// 全局库存少于多少买入
let BLUE = [RESOURCE_DEVICE,RESOURCE_CIRCUIT,RESOURCE_MICROCHIP,RESOURCE_TRANSISTOR,RESOURCE_SWITCH,RESOURCE_WIRE];
let YELLOW = [RESOURCE_MACHINE,RESOURCE_HYDRAULICS,RESOURCE_FRAME,RESOURCE_FIXTURES,RESOURCE_TUBE,RESOURCE_ALLOY];
let PINK = [RESOURCE_ESSENCE,RESOURCE_EMANATION,RESOURCE_SPIRIT,RESOURCE_EXTRACT,RESOURCE_CONCENTRATE,RESOURCE_CONDENSATE];
let GREEN = [RESOURCE_ORGANISM,RESOURCE_ORGANOID,RESOURCE_MUSCLE,RESOURCE_TISSUE,RESOURCE_PHLEGM,RESOURCE_CELL];
(function () {

    for (let e of [RESOURCE_BIOMASS, RESOURCE_SILICON, RESOURCE_METAL, RESOURCE_MIST, RESOURCE_WIRE, RESOURCE_ALLOY, RESOURCE_CONDENSATE, RESOURCE_CELL]) {
        RES_BUY_MAX_PRICE_ROOM[e] = 0.01
        RES_BUY_MIN_HOLD_ROOM[e] = 300000 // 0.3m
        RES_BUY_AMOUNT_ROOM[e] = 100000;
    }
    // if(Game.shard.name == "shard3"){
    //
    //     RES_BUY_MAX_PRICE_ROOM[RESOURCE_SILICON] = 0.01
    //     RES_BUY_MIN_HOLD_ROOM[RESOURCE_SILICON] = 300000 // 0.3m
    //     RES_BUY_AMOUNT_ROOM[RESOURCE_SILICON] = 100000;
    //
    //     RES_BUY_MAX_PRICE_ROOM[RESOURCE_METAL] = 0.01
    //     RES_BUY_MIN_HOLD_ROOM[RESOURCE_METAL] = 300000 // 0.3m
    //     RES_BUY_AMOUNT_ROOM[RESOURCE_METAL] = 100000;
    //
    //     RES_BUY_MAX_PRICE_ROOM[RESOURCE_MIST] = 0.01
    //     RES_BUY_MIN_HOLD_ROOM[RESOURCE_MIST] = 300000 // 0.3m
    //     RES_BUY_AMOUNT_ROOM[RESOURCE_MIST] = 100000;
    //
    // }


    // 化合物
    (["O", "L", "H", "X", "K", "Z", "U"]).forEach(e => {
        RES_BUY_AMOUNT_ROOM[e] = 12000
        RES_BUY_MAX_PRICE_ROOM[e] = 3
        RES_BUY_MIN_HOLD_ROOM[e] = 100000 // 0.1m
    })
    RES_BUY_MAX_PRICE_ROOM["X"] = 6

    // 电池
    // RES_BUY_MAX_PRICE_ROOM[RESOURCE_BATTERY] = 5
    // RES_BUY_AMOUNT_ROOM[RESOURCE_BATTERY] = 12000
    // RES_BUY_MIN_HOLD_ROOM[RESOURCE_BATTERY] = 100000 // 0.1m

    // OPs
    RES_BUY_MAX_PRICE_ROOM[RESOURCE_OPS] = 1
    RES_BUY_AMOUNT_ROOM[RESOURCE_OPS] = 12000
    RES_BUY_MIN_HOLD_ROOM[RESOURCE_OPS] = 100000 // 0.1m

})();

/**
 * 市场慢通道相位。
 *
 * exec() 由 main.js 以 shouldRun(10) + batch=(Game.time/10)%4 驱动，所以
 * **每个房间每 40 tick 恰好被调用一次**：房间在 objects.rooms 里的下标 i 决定
 * 它只在 (Game.time/10)%4 === i%4 的 tick 执行，于是 Math.floor(Game.time/40)
 * 对每个房间都是一个「每 40 tick 递增 1」的独立计数器，必然取遍所有整数。
 *
 * 原写法 `(Game.time + room.hashCode()) % 80` 永远不成立：exec 只在
 * Game.time % 10 == 0 的 tick 运行，该同余式要有解必须 hash % 10 == 0。
 * 线上实测 13 个自有房里只有 E55S39（hash -99040）满足，其余 12 个房间的
 * per-room 买入 / 矿物卖出 / deposit 卖出 / 商品 deal 全部静默失效。
 * 插桩验证：4/4 次 autoSellMineral 调用都发生在 Game.time % 10 == 0 的 tick，
 * 且只有 hash % 10 == 0 的房间能取到 v == 0。
 * autoBuy 上方那段「(Game.time)%100==0 与调用偏移互斥」的注释是同一类错误。
 *
 * 改为按 slot 取模后每个房间都必然可达；再用 hash 对 period 取模把房间分成
 * period 组错峰，避免所有房间挤在同一个 slot 抢 CPU。
 * 周期可用 Memory.marketSettings.slowPassTicks 调整（默认 80 tick）。
 */
function marketSlowPassTicks() {
    let v = Memory.marketSettings && Memory.marketSettings.slowPassTicks;
    return v > 0 ? v : 80;
}
function marketSlowPass(room, ticks) {
    let period = Math.max(1, Math.round((ticks || marketSlowPassTicks()) / 40));
    if (period <= 1) return true;
    let slot = Math.floor(Game.time / 40);
    return (slot % period) === (((room.hashCode() % period) + period) % period);
}

function isTerminalMarketOrder(order) {
    // Account-bound orders (e.g. CPU unlock) do not have a terminal room.
    return typeof order.roomName === "string" && /^[WE]\d+[NS]\d+$/.test(order.roomName);
}

const BASIC_MARKET_MINERALS = ["U", "L", "K", "Z", "X", "O", "H"];

function activeMarketTerminal(room) {
    return room.my && room.terminal?.my && room.terminal.isActive();
}

/**
 * Terminal Node 连通性（2026-12-16 游戏更新）：非相邻房的 market.deal 需要活跃
 * 节点链，断链订单 deal 会返回 ERR_NO_PATH。选单时先剔除不可达订单，避免
 * 最便宜/出价最高的断链订单一直挡在前面。旧引擎/测试环境没有该 API 时视为连通。
 */
function marketTerminalLinked(roomName, otherRoomName) {
    return typeof Utils === "undefined" || !Utils.terminalLinked
        ? true : Utils.terminalLinked(roomName, otherRoomName);
}

function mineralSellReserve() {
    return Number(Memory.marketSettings?.mineralKeep) || 20000;
}

function selectCommodityMarketRoom(rooms) {
    const usable = r => r.my && r.storage && r.terminal?.my && r.terminal.isActive()
        && r.terminal.store.getFreeCapacity() >= 50000;
    return rooms.find(r => r.name === "E41S23" && usable(r))
        || rooms.find(r => r.factory?.my && usable(r)) || rooms.find(usable);
}

let getSeriesMap = function() {
    return {
        "blue": BLUE,
        "yellow": YELLOW, 
        "pink": PINK,
        "green": GREEN
    };
};

// let ON_SALE = (function () { //设置卖的东西的最大值 强制设置这个，否则按历史算
//     if (Game.shard.name == "shard3") return StrategyMarketPrice._depoMinSellPrice;
//     // if (Game.shard.name == "shard3") return {
//     //     [RESOURCE_WIRE]: 23000,
//     //     [RESOURCE_SWITCH]: 250000,
//     //     [RESOURCE_TRANSISTOR]: 1800000,
//     //     [RESOURCE_MICROCHIP]: 6906164,
//     //     [RESOURCE_CIRCUIT]: 9502871,
//     //     [RESOURCE_DEVICE]: 12006503,
//     //     [RESOURCE_CELL]: 46000,
//     //     [RESOURCE_PHLEGM]:660000,
//     //     [RESOURCE_TISSUE]:3800000,
//     //     [RESOURCE_MUSCLE]:20600000,
//     //     [RESOURCE_ORGANOID]: 27000000,
//     //     [RESOURCE_ORGANISM]: 29000000,
//     //     [RESOURCE_MACHINE]: 7400000,
//     //     [RESOURCE_ESSENCE]: 22000000
//     // };
//     // if(Game.shard.name == "Screeps.Cc")return{
//     //     [RESOURCE_CIRCUIT]:19000,
//     //     [RESOURCE_HYDRAULICS]:19000,
//     //     [RESOURCE_EMANATION]:19000,
//     //     [RESOURCE_ORGANOID]:19000,
//     // };

//     return {}
// })();
let ON_SALE = {};

let allRoomRes = { updateTime: 0 }
let MARKET_SELL_PRICE_TTL = 1000;
let MARKET_ORDER_TTL = 100;
// 压缩 bar 的利润率门槛：低于这个就不自己压（用户 2026-10-20：低于 40% 不考虑）
let COMPRESS_MIN_MARGIN = 40
// 利润率扫描间隔（tick）：订单缓存 TTL 为 100，扫太勤只是白烧 CPU
let COMPRESS_SCAN_INTERVAL = 500
// 原矿 → bar
let COMPRESS_BAR_MAP = { U: "utrium_bar", L: "lemergium_bar", K: "keanium_bar",
    Z: "zynthium_bar", O: "oxidant", H: "reductant", X: "purifier" }
let MARKET_MAX_COMMODITY_DEAL = 10000;
let MARKET_MIN_COMMODITY_DEAL = 100;
let sellPriceCache = {updateTime:-1e9,prices:{},bestCommodities:{}};
let orderCache = {};


// global.MAX_PIXEL_PRICE = 5836
global.MIN_PIXEL_HAS_CR = 50000000
global.MAX_PIXEL_AMOUNT = 100

// ==== T0/T1 扫货决策（纯函数，测试按标记提取）====
/**
 * 扫货节拍：autoBuy 只在 `Game.time % 100 == 81` 被调用（main.js shouldRun(100,19)），
 * 原实现用 `Game.time % 500 == 0` 限频 ⇒ 两个同余式互斥，**扫货从未执行过**
 * （与 autoBuyMineral 早年那个 bug 同一类）。按 autoBuy 的批次号每 5 批跑一次。
 */
let scanUnderpricedDue = function () {
    return Math.floor(Game.time / 100) % 5 == 0;
};
/**
 * 单笔定价决策（用户 11-12：**不追价、不反复重挂**）：
 * - 目标价 = max(竞争对手最高买价×1.02, 历史均价×0.9)，且不超过上限 cap；
 * - 无单：建单一次；
 * - 有单：**不做竞争性追价**（大单每次重挂付 5% 创建费，费用战打不起），
 *   只有现价超过硬上限时才撤单重挂到上限（一次性纠偏，之后不再动）；
 * 返回 { action: "create" | "recreate" | "none", price }。
 */
let commodityBuyDecision = function (ourPrice, buyHigh, histPrice, cap) {
    let target = Math.max((buyHigh || 0) * 1.02, (histPrice || 0) * 0.9, 0.01);
    if (cap > 0) target = Math.min(target, cap);
    if (!(target >= 0.01)) return { action: "none", price: 0 };
    if (ourPrice === undefined || ourPrice === null) return { action: "create", price: target };
    if (cap > 0 && ourPrice > cap * 1.001) return { action: "recreate", price: target };
    return { action: "none", price: ourPrice };
};
/**
 * 每资源出价硬上限（默认无；用户 2026-11-30 解除 alloy ≤10 限制，正常按市场价买）。
 * `Memory.marketSettings.commodityBuyCap` 仍可按资源显式设置，例如 { alloy: 8 }。
 */
let DEFAULT_COMMODITY_BUY_CAP = {};
/**
 * 完整生产链的 CPU 开销加成（用户 11-12：不能只看原料自产成本，要把整条
 * 生产链和 CPU 消耗算进去）。默认按链成本的 10% 计，可用
 * `Memory.marketSettings.chainCpuPremium` 覆盖（0 表示不计）。
 */
let DEFAULT_CHAIN_CPU_PREMIUM = 0.1;
/**
 * 把商品递归展开到「可采购的 T0/T1 原料 + 其他成本」：
 * - t01：链上需要的 T0/T1 原料数量（wire/alloy/cell/condensate 与四种 deposit）
 * - otherCost：其余原料（基础矿物/能量，按 priceOf 计价）的总和
 * - opsCost：**每一级**合成消耗的 ops 之和（完整链，不只最终产品）
 *
 * **必须在基础资源处终止**：官方 COMMODITIES 里 bar↔矿物、energy↔battery 是
 * 互为配方的（可逆压缩），不设终止集会在矿物与 bar 之间无限循环，成本变垃圾。
 * 基础资源集 = 八种矿物（U/L/K/Z/O/H/X/G）+ energy + ops + power。
 * 返回 { t01, otherCost, opsCost, missing }。
 */
let BASE_TERMINAL_SET = new Set(["energy", "ops", "power", "U", "L", "K", "Z", "O", "H", "X", "G"]);
let expandCommodityChain = function (COMMODITIES, product, amount, priceOf, opsPrice, t01Set) {
    let t01 = {};
    let otherCost = 0;
    let opsCost = 0;
    let missing = false;
    let stack = [{ res: product, amount: amount }];
    let guard = 0;
    while (stack.length && guard++ < 300) {
        let cur = stack.pop();
        let recipe = COMMODITIES[cur.res];
        if (t01Set.has(cur.res)) {
            t01[cur.res] = (t01[cur.res] || 0) + cur.amount;
            continue;
        }
        if (BASE_TERMINAL_SET.has(cur.res) || !recipe || !recipe.components) {
            let p = priceOf(cur.res) || 0;
            if (!(p > 0)) missing = true;   // 缺价：宁可跳过整条链，也不能按 0 算成本
            otherCost += cur.amount * p;
            continue;
        }
        let cycles = cur.amount / (recipe.amount || 1);
        if (recipe.level > 0 && recipe.cooldown && opsPrice > 0) {
            opsCost += cycles * 100 / Math.max(1, Math.floor(1000 / recipe.cooldown)) * opsPrice;
        }
        for (let comp in recipe.components) {
            stack.push({ res: comp, amount: recipe.components[comp] * cycles });
        }
    }
    if (guard >= 300) missing = true;       // 异常配方/环：整条链作废
    return { t01: t01, otherCost: otherCost, opsCost: opsCost, missing: missing };
};
// ==== end ====

let pro = {
    addStore: (store, b) => { for (let v in b) if (b[v] > 0) store[v] = (store[v] || 0) + b[v]; return store },
    getStorageTerminalRes(room) {
        let store = {};
        if (room.storage) pro.addStore(store, room.storage.store)
        if (room.terminal) pro.addStore(store, room.terminal.store)
        // if(room.factory)pro.addStore(store,room.factory.store)
        return store
    },
    getMyAllRoomRes() {
        let rooms = ManagerRooms.getNormalRoom().filter(e => e.storage || e.terminal);
        let all = rooms.reduce((all, room) => pro.addStore(all, pro.getStorageTerminalRes(room)), {});
        return all;
    },
    // A chain's economic cost includes the option to sell each intermediate
    // instead. Choose the dearer alternative at each node, never sum both.
    chainCost(key,cycles=1) {
        const prices=StrategyMarketPrice,energy=prices.getResTypeHistory(RESOURCE_ENERGY);
        const ops=prices.getResTypeHistory(RESOURCE_OPS);
        if (!(energy>0 && ops>0 && cycles>=1)) return;
        const memo=new Map();
        function input(k) {
            if (memo.has(k)) return memo.get(k);
            memo.set(k,Infinity);
            let value=prices.getResTypeHistory(k)||0;
            if (COMMODITIES[k]?.level || global.LEVEL0_DEPOSITS?.includes(k)) {
                for (const o of pro.getAllOrdersCacheList(k,ORDER_BUY))
                    if (o.amount>0 && o.price>0 && isTerminalMarketOrder(o) &&
                        !Game.market.orders[o.id] && !Game.rooms[o.roomName]?.my) value=Math.max(value,o.price);
            }
            if (COMMODITIES[k] && !BASE_TERMINAL_SET.has(k)) {
                const r=COMMODITIES[k];
                value=Math.max(value,make(r,Math.max(1,Math.floor(1000/r.cooldown))));
            }
            memo.set(k,value>0?value:Infinity);
            return memo.get(k);
        }
        function make(r,n) {
            let sum=r.level?100*ops/n:0;
            for (const [k,amount] of Object.entries(r.components)) {
                // Conservative upper bound for a single import hop per manufactured input.
                sum+=amount*(input(k)+(k!==RESOURCE_ENERGY && COMMODITIES[k] && !BASE_TERMINAL_SET.has(k)?energy:0));
            }
            return sum/r.amount;
        }
        return make(COMMODITIES[key],cycles);
    },
    // Value a batch against executable bids, not the cheapest asking price.
    // Never count an unpriced component as free or include our own orders.
    factoryQuote(room,key,cycles=1) {
        const recipe=COMMODITIES[key], prices=global.StrategyMarketPrice;
        if (!(cycles>=1) || !Number.isFinite(cycles)) return;
        if (!recipe?.level || !prices?.calculateAllCommoditiesProfit || !Game.market?.getAllOrders) return;
        const info=prices.calculateAllCommoditiesProfit().commodities[key];
        const energy=prices.getResTypeHistory(RESOURCE_ENERGY),ops=prices.getResTypeHistory(RESOURCE_OPS);
        if (!(info?.totalCost>0 && info.marketPrice>0 && energy>0 && ops>0)) return;
        if (Object.values(info.componentDetails||{}).some(part=>!(part.price>0))) return;
        const bid=k=>pro.getAllOrdersCacheList(k,ORDER_BUY).filter(o=>o.amount>0 && o.price>0 &&
            isTerminalMarketOrder(o) && !Game.market.orders[o.id] && !Game.rooms[o.roomName]?.my
            && marketTerminalLinked(room.name,o.roomName));
        let cost=100*ops/cycles;
        for(const [k,n] of Object.entries(recipe.components)){
            let value=prices.getResTypeHistory(k);
            if(COMMODITIES[k]?.level)
                for(const o of bid(k)) value=Math.max(value||0,o.price);
            if (!(value>0)) return;
            // Include up to one unit of energy freight per imported part.
            cost+=n*(value+(k===RESOURCE_ENERGY?0:energy));
        }
        cost=Math.max(cost/recipe.amount,info.totalCost);
        if (Game.shard.name==="shard2" && recipe.level>=3) {
            cost=Math.max(cost,pro.chainCost(key,cycles));
            if (!Number.isFinite(cost)) return;
        }
        const margin=Math.max(15,Number(Memory.marketSettings?.commodityMinMargin)||15);
        const floor=cost*(1+margin/100);
        let net=0,depth=0;
        for(const o of bid(key)){
            const amount=Math.min(o.amount,recipe.amount*cycles);
            const unit=o.price-Game.market.calcTransactionCost(amount,room.name,o.roomName)*energy/amount;
            if(unit>net){net=unit;depth=o.amount;}
        }
        // One thin, unusually high bid is not a reason to stockpile.
        const conservative=Math.min(net,info.marketPrice);
        return {floor,net,depth,cost,profit:conservative-cost,
            viable:conservative>=floor && depth>=recipe.amount};
    },
    getOnSellPrice() {
        if (Game.time - sellPriceCache.updateTime < MARKET_SELL_PRICE_TTL) return sellPriceCache.prices;
    
    // 获取最佳商品
    let bestCommodities = pro.getBestCommoditiesToSell();
    let out = {};
    
    // 添加最佳商品
    for (let resType in bestCommodities) {
        out[resType] = bestCommodities[resType].price;
    }
    
    // 合并强制售卖的商品（ON_SALE）
    for (let k in ON_SALE) {
        out[k] = ON_SALE[k];
    }
    
    // 缓存结果
    sellPriceCache = {
        prices: out,
        bestCommodities: bestCommodities,
        updateTime: Game.time
    };
    
    return out;
    },
    /** 最低卖单价（= 我们要付的价）。没有卖单返回 0。 */
    minSellPrice(resType) {
        let list = pro.getAllOrdersCacheList(resType, ORDER_SELL);
        let best = 0;
        for (let o of list) {
            if (!o || !o.amount) continue;
            if (!best || o.price < best) best = o.price;
        }
        return best;
    },
    /**
     * 定时扫描「自己压 bar vs 市场买」的利润率，写进 `Memory.marketSettings.compressBars`。
     *
     * 用户 2026-10-20：「低于 40% 的就不考虑了，一段时间定时扫描利润。」
     *
     * 一根 bar = **5 原矿 + 2 能量**（500 原矿 + 200 能量 → 100 根，见 COMMODITIES）。
     * 成本与售价都取**最低卖单**（成本 = 我们要付的价；售价 = 替代采购的价），
     *   margin = (barAsk - (5*rawAsk + 2*energyAsk)) / barAsk
     * 只看按这个口径算的毛利率，低于 COMPRESS_MIN_MARGIN 的由工厂侧过滤掉。
     *
     * 节奏：每 COMPRESS_SCAN_INTERVAL tick 一次（订单缓存 TTL 是 100，扫太勤只是白烧 CPU）。
     */
    scanCompressMargin() {
        Memory.marketSettings = Memory.marketSettings || {};
        let ms = Memory.marketSettings;
        if (ms.compressScanAt && Game.time - ms.compressScanAt < COMPRESS_SCAN_INTERVAL) return;
        ms.compressScanAt = Game.time;
        let energy = pro.minSellPrice(RESOURCE_ENERGY);
        let out = {};
        let detail = {};
        for (let raw in COMPRESS_BAR_MAP) {
            let bar = COMPRESS_BAR_MAP[raw];
            let barAsk = pro.minSellPrice(bar);
            let rawAsk = pro.minSellPrice(raw);
            if (barAsk <= 0 || rawAsk <= 0 || energy <= 0) continue;
            let cost = rawAsk * 5 + energy * 2;
            out[bar] = Math.round((barAsk - cost) / barAsk * 1000) / 10;   // 毛利率，百分比保留一位
            detail[bar] = { ask: Math.round(barAsk * 100) / 100, cost: Math.round(cost * 100) / 100 };
        }
        ms.compressBars = out;
        ms.compressBarsDetail = detail;
        // 门槛也写进 Memory：工厂侧只读这一个值，不再自己维护一份常量（避免两侧阈值漂移）
        ms.compressMinMargin = COMPRESS_MIN_MARGIN;
    },
    getAllOrdersCacheList(resourceType, type) {
        let key = type+":"+resourceType;
        let cached = orderCache[key];
        const ttl=Game.shard.name==="shard2" && type===ORDER_BUY && COMMODITIES[resourceType]?.level>=3 ? 10 : MARKET_ORDER_TTL;
        if(cached && Game.time-cached.time < ttl)return cached.orders;
        let orders = Game.market.getAllOrders({ type: type, resourceType: resourceType }) || [];
        orderCache[key] = {time:Game.time,orders:orders};
        return orders;
    },
    autoBuy() {
        // 调用频率由 main.js 的 shouldRun(100, 19) 控制（Game.time%100==81）。
        // 早期这里的 `(Game.time)%100==0` 检查与调用偏移互斥，导致
        // autoBuyMineral 从未执行、lab 原料永不买入——故不再内部限频。
        // MARKET_ORDER_TTL=100 与该间隔重合：每次 autoBuy 所有订单缓存恰好
        // 同时过期，7 个矿物扫描 + 高利润组件的全量利润分析曾把 ~10-20 CPU
        // 集中在一个 tick（optional 相位 lifetime 峰值 24.2 的来源）。
        // 矿物按 2 个/次轮转、高利润组件隔次执行，把尖峰摊平——单个资源
        // 的决策延迟变为 400 tick（组件 200 tick），对以小时计的挂单成交
        // 毫无影响。
        // 每 500 tick 重算一次「自己压 bar」的毛利率（工厂侧据此过滤，低于 40% 不压）
        pro.scanCompressMargin();
        _.values(Game.market.orders).filter(e => isTerminalMarketOrder(e) && !e.remainingAmount)
            .forEach(e => Game.market.cancelOrder(e.id));
        // 先清一遍历史遗留的重复买单；本轮所有建单路径跑完之后还会再收敛一次
        // （见本函数末尾），确保一轮结束时必然收敛。
        pro.convergeBuyOrders();
        // 能量不充裕时进入低采购模式：只保留 energy 买单，商品/中间产物买单全部撤掉，
        // 等 energy surplus 恢复后由 autoBuyMineral / 工厂链重新按需买入。
        if (!StationHive.isEnergyAbundant()) pro.pauseCommodityBuys();
        if (Game.shard.name.startsWith("shard")) {
            // pro.autoBuyEnergy();
            if (Game.market.credits > 2000000 && Memory.stats.buyEnergy) {
                pro.autoBuyEnergy();
            }
            // RCL<8 的升级房持续大量买能量，不依赖 buyEnergy 开关。
            pro.autoBuyLowRclEnergy();
            // T0/T1 商品扫货：市场价低于合成价值时挂大额买单（隔 500 tick 一次）
            pro.scanUnderpricedCommodities();
            // 不买 power（用户 2026-10-08）：这一路现在只负责**撤销**自家 power 买单，
            // 见 autoBuyPower 的说明。
            pro.autoBuyPower();
            // 自动买depo
            // if (Game.shard.name.startsWith("shard2")) {
            //     let depoBuyPriceMap = StrategyMarketPrice.getAutoBuyDepoPrice();
            //     for (let resType in depoBuyPriceMap) {
            //         RES_BUY_MAX_PRICE_ROOM[resType] = depoBuyPriceMap[resType]
            //         pro.autoBuyDepo(resType, depoBuyPriceMap[resType])
            //     }
            // }
        }
        let batch = Math.floor(Game.time / 100) % 4;
        for (let i = 0; i < 2; i++) pro.autoBuyMineral(BASIC_MARKET_MINERALS[(batch * 2 + i) % BASIC_MARKET_MINERALS.length]);
        // 利润套利：买入利润率超阈值商品的展开基础原料，供工厂合成后售卖
        if (batch % 2 == 0) pro.autoBuyHighProfitComponents();
        // 所有建单路径跑完后再收敛一次。放在开头是不够的：autoBuyLowRclEnergy
        // 会在「旧单远大于当前缺口」时先撤销再重建，而它排在建单路径的最前面，
        // 于是重出来的那张要等到下一轮开头才会被收拾——中间这段窗口里
        // Game.market.orders 里仍能看到两张同房间的 energy 买单。
        pro.convergeBuyOrders();
        // if((Game.time)%3==0)pro.autoBuyPixel();
    },
    /**
     * 同房同资源只保留一张买单。
     *
     * 多张买单会各自冻结信用点、互相压价，而且每张都已经付过 5% 创建费。各条
     * 建单路径虽然都有自己的去重，但都只能防新增、无法收敛已经存在的重复（线上
     * E55S31 出现过两张创建时间戳完全一致的 energy 买单）。这里统一收敛，只留
     * 剩余量最大的那张；autoBuy 在开头和结尾各调一次。
     */
    convergeBuyOrders() {
        let bestBuy = {};
        _.values(Game.market.orders).forEach(e => {
            if (!isTerminalMarketOrder(e) || e.type != ORDER_BUY || !e.remainingAmount) return;
            let key = e.roomName + "|" + e.resourceType;
            let cur = bestBuy[key];
            if (!cur || e.remainingAmount > cur.remainingAmount) bestBuy[key] = e;
        });
        let keepBuyIds = new Set(_.values(bestBuy).map(e => e.id));
        _.values(Game.market.orders).forEach(e => {
            if (!isTerminalMarketOrder(e) || e.type != ORDER_BUY || !e.remainingAmount || keepBuyIds.has(e.id)) return;
            Logger.log("Market", `[cancel] duplicate buy ${e.roomName} ${e.resourceType} ${e.id}`);
            Game.market.cancelOrder(e.id);
        });
    },
    /**
     * 低能量模式：暂停 lab/工厂采购。全量市场（用户 2026-12-04：参与全量）：
     * 所有分片一律撤掉非 energy 买单，等能量富余后由买入路径按需重建。
     */
    pauseCommodityBuys() {
        if (Game._pauseCommodityBuysTick === Game.time) return;
        Game._pauseCommodityBuysTick = Game.time;
        _.values(Game.market.orders).forEach(order => {
            if (isTerminalMarketOrder(order) && order.type == ORDER_BUY && order.remainingAmount
                && order.resourceType != RESOURCE_ENERGY) {
                Game.market.cancelOrder(order.id);
            }
        });
    },
    /**
     * 本轮是否处于「低能量暂停采购」状态。
     *
     * pauseCommodityBuys 在同一个 autoBuy 里撤掉了所有非 energy 买单，但紧随其后
     * 的 autoBuyMineral 会立刻把矿物买单重新挂回来。建单路径用这个标记让路，
     * 否则低能量期间每 100 tick 白烧一次 cancel + create 的 5% 创建费（撤销不退）。
     */
    commodityBuysPaused() {
        return Game._pauseCommodityBuysTick === Game.time;
    },
    /**
     * 利润驱动买入：从商品利润分析中挑出利润率 ≥ threshold 的商品
     * （默认 1000%，Memory.marketSettings.highProfitMargin 可调），
     * 把其展开后的基础原料（depo 基础品/bar/原矿）买到有 OPF 工厂的
     * 房间，工厂 highLevel/noLevel 会逐级合成，成品由 getOnSellPrice
     * 自动挂卖单。注意按利润率而非等级挑选——同等级商品利润差异巨大
     * （如 level5 的 organism +1694% vs essence +431%）。
     */
    autoBuyHighProfitComponents() {
        if (!global.StrategyMarketPrice || !global.StrategyFactoryPowerCreep) return;
        // 动态平衡：能量不充裕时停止追买高利润组件原料，先让能源经济回血。
        if (!StationHive.isEnergyAbundant()) return;
        let threshold = Number(Memory.marketSettings && Memory.marketSettings.highProfitMargin || 1000);
        // 只买“便宜”的原料：成交价最多比历史均价高 highProfitBuyPremium（默认 2%）。
        // 单笔最多 highProfitOrderMax（默认 1 万），不再挂 2 万+ 的 resting order。
        let buyPremium = Number(Memory.marketSettings && Memory.marketSettings.highProfitBuyPremium);
        if (!(buyPremium >= 0 && buyPremium <= 1)) buyPremium = 0.02;
        let orderMax = Number(Memory.marketSettings && Memory.marketSettings.highProfitOrderMax);
        if (!(orderMax > 0)) orderMax = 10000;
        let analysis = StrategyMarketPrice.calculateAllCommoditiesProfit();
        if (!analysis || !analysis.commodities) return;
        // 按利润率降序，只保留达标商品
        let candidates = Object.keys(analysis.commodities)
            .map(k => [k, analysis.commodities[k]])
            .filter(([k, d]) => d.profitMargin >= threshold && d.marketPrice > 0)
            .sort((a, b) => b[1].profitMargin - a[1].profitMargin);
        // 工厂房间：有 OPF 旗子且 power creep 在位能运营工厂的房间
        let factoryRooms = ManagerFlags.getFlagsByPrefix("OPF")
            .map(f => Game.rooms[f.pos.roomName])
            .filter(r => r && r.my && r.storage && r.terminal
                && StrategyFactoryPowerCreep.getPowerFactoryLevel(r));
        // 诊断日志：历史利润率 vs 现价真实利润率、买入动作、跳过原因
        let diag = {
            t: Game.time,
            credits: Game.market.credits,
            threshold: threshold,
            candidates: candidates.slice(0, 3).map(([k, d]) => k + ":" + Math.round(d.profitMargin)),
            factoryRooms: factoryRooms.map(r => r.name),
            real: [],
            actions: [],
            skipped: [],
            canceled: [],
            noCheap: [],
        };
        Memory.diagBuy = diag;
        if (!candidates.length || !factoryRooms.length) return;

        let bestPriceOf = (resType, type, fallback) => {
            let list = pro.getAllOrdersCacheList(resType, type).filter(o => o.amount > 0 && o.price > 0);
            if (!list.length) return fallback || 0;
            if (type == ORDER_SELL) return list.reduce((min, o) => Math.min(min, o.price), Infinity);
            return list.reduce((max, o) => Math.max(max, o.price), 0);
        };
        let keepComponents = {};       // 仍有高利润商品需要的原料
        let skippedCandidates = [];    // 被判定为低利润/无买单的商品

        // 每个商品最多挑前 2 个利润最高的处理，控制买入品种数量
        candidates.slice(0, 2).forEach(([resType, data]) => {
            let needLevel = data.level;
            let components = data.components || {};
            // === 真实利润：原料按当前卖单现价、成品按当前最高买单现价 ===
            // 历史利润率只用于排序；真正决定买不买的是这个 realMargin。
            let cost = 0;
            for (let comp in components) {
                let fallback = (data.componentDetails && data.componentDetails[comp]
                    ? data.componentDetails[comp].price : 0)
                    || StrategyMarketPrice.getResTypeHistory(comp);
                let p = bestPriceOf(comp, ORDER_SELL, fallback);
                if (!(p > 0)) { cost = 0; break; }
                cost += components[comp] * p;
            }
            let salePrice = bestPriceOf(resType, ORDER_BUY, 0);
            let realMargin = cost > 0 && salePrice > 0 ? (salePrice - cost) / cost * 100 : 0;
            diag.real.push([resType, Math.round(data.profitMargin), Math.round(realMargin),
                Math.round(salePrice), Math.round(cost)]);
            let skipReason = !(salePrice > 0) ? "no-buy-order"
                : (!(cost > 0) ? "no-cost"
                    : (realMargin < threshold ? "low-margin" : ""));
            if (skipReason) {
                diag.skipped.push([resType, skipReason, Math.round(realMargin)]);
                skippedCandidates.push([resType, components]);
                if (skipReason == "low-margin") {
                    Logger.log("Market", `[buyHighProfit] skip ${resType}: real ${Math.round(realMargin)}% < ${threshold}%`);
                }
                return;
            }
            for (let comp in components) keepComponents[comp] = true;
            factoryRooms.forEach(room => {
                let level = StrategyFactoryPowerCreep.getPowerFactoryLevel(room) || 0;
                if (needLevel > level) return; // 该房间工厂等级不足以合成
                // 原料缺口：备 10 批（按单批 amount 折算），已有存量扣减
                for (let comp in components) {
                    let need = components[comp] * 10;
                    let have = StationCarry.roomMassStoreCnt(room, comp);
                    let gap = Math.max(0, need - have);
                    if (gap < 1000) continue;
                    let price = StrategyMarketPrice.getResTypeHistory(comp);
                    if (!price || price <= 0) price = 0.01;
                    // 原料买入用**挂买单**（用户 11-04）：deal 吃卖单要付路费，
                    // 挂买单让卖方送上门。挂单价跟到当前最高买价附近即可。
                    let maxBuyPrice = price * (1 + buyPremium);
                    let sellList = pro.getAllOrdersCacheList(comp, ORDER_SELL).filter(o => o.amount > 0);
                    if (!sellList.length) continue;
                    let minSellPrice = sellList.reduce((min, o) => Math.min(min, o.price), Infinity);
                    if (minSellPrice > maxBuyPrice) {
                        diag.noCheap.push([comp, Math.round(minSellPrice), Math.round(maxBuyPrice)]);
                        continue;
                    }
                    // 已有该房间该原料买单则跳过（防止重复挂单）
                    let hasBuyOrder = _.values(Game.market.orders).some(e => e.remainingAmount > 0
                        && e.resourceType == comp && e.type == ORDER_BUY && e.roomName == room.name);
                    if (hasBuyOrder) continue;
                    let amount = Math.min(gap, orderMax);
                    let isBuy = pro.buySome(room, comp, maxBuyPrice, amount);
                    if (isBuy) diag.actions.push([room.name, comp, amount, resType]);
                }
            });
        });
        // 低利润/无买单的商品：撤销它为“仍未被高利润商品需要”的原料买单。
        // 例如 machine realMargin 795% < 1000% 时，metal 买单会被撤销；
        // 但 zynthium_bar / energy 仍被 organism 需要，保留。
        skippedCandidates.forEach(([resType, components]) => {
            for (let comp in components) {
                if (keepComponents[comp]) continue;
                _.values(Game.market.orders).forEach(o => {
                    if (o.type != ORDER_BUY || o.resourceType != comp || !o.remainingAmount) return;
                    if (!factoryRooms.some(r => r.name == o.roomName)) return;
                    if (Game.market.cancelOrder(o.id) == OK) {
                        diag.canceled.push([o.roomName, comp, o.remainingAmount, resType]);
                        Logger.log("Market", `[buyHighProfit] cancel ${o.roomName} ${comp} ${o.remainingAmount} (${resType} low profit)`);
                    }
                });
            }
        });
        // 诊断数组收敛，避免 Memory 随轮次膨胀
        diag.real = diag.real.slice(0, 2);
        diag.actions = diag.actions.slice(0, 8);
        diag.skipped = diag.skipped.slice(0, 5);
        diag.canceled = diag.canceled.slice(0, 8);
        diag.noCheap = diag.noCheap.slice(0, 8);
    },
    autoBuyDepo(resType, maxPrice, maxCnt = 10000) {
        let room = _.shuffle(ManagerRooms.getNormalRoom().filter(e => e.storage && e.terminal)).head();//随机一个房间
        if (!Game.market.dealed) Game.market.dealed = {}
        let sellList = pro.getAllOrdersCacheList(resType, ORDER_SELL)
        let minPrice = 1e300;
        let minOrder = undefined;
        let energyPrice = StrategyMarketPrice.getResTypeHistory(RESOURCE_ENERGY)
        for (let order of sellList) {
            if (Game.market.dealed[order.id]) continue;
            if (!marketTerminalLinked(room.name, order.roomName)) continue;
            let energyNeed = Game.market.calcTransactionCost(order.amount, room.name, order.roomName);
            let totalPrice = energyNeed * energyPrice + order.amount * order.price;
            let price = totalPrice / order.amount;
            if (price < minPrice) {
                minOrder = order;
                minPrice = price;
            }
        }
        // log(minPrice,room.name)
        if (minOrder && minPrice <= maxPrice) {
            let buyAmount = Math.min(minOrder.amount, maxCnt)
            let code = Game.market.deal(minOrder.id, buyAmount, room.name);
            if (code == OK) {
                Logger.log("Market", "buy depo: ", resType, buyAmount, minPrice, minOrder.id, code, room.name);
                Game.market.dealed[minOrder.id] = true;
                return true
            }
        }

        // 这里是自动下单的
        let buyCnt = 1500;
        let order = _.values(Game.market.orders).filter(e => e.remainingAmount && e.resourceType == resType && e.type == ORDER_BUY && e.remainingAmount <= buyCnt).maxBy(e => e.price)
        let otherOrder = StrategyMarket.getAllOrdersCacheList(resType, ORDER_BUY).maxBy(e => e.price)
        let buyPrice = Math.max(otherOrder ? otherOrder.price : 0, maxPrice * 0.6)
        if (order) {
            if (buyPrice < maxPrice)
                Game.market.changeOrderPrice(order.id, buyPrice + 0.001)
        } else if (buyPrice < maxPrice) {
            Game.market.createOrder({
                type: ORDER_BUY,
                resourceType: resType,
                price: buyPrice,
                totalAmount: buyCnt,
                roomName: room.name,
            })
        }

    },
    autoBuyEnergy() {
        // if(Game.shard.name=="shard3"){
        // (function(){
        let myRoomSet = ManagerRooms.getNormalRoom().map(e => e.name).toSet()
        let myRooms = _.values(Game.market.orders).filter(e => e.remainingAmount && e.resourceType == "energy")
            .map(e => e.roomName).filter(e => myRoomSet.has(e)).toSet();
        if (!Memory.market) Memory.market = {}; // 记录价格
        let changed = {} // 记录哪些是改过价格的

        let avg = StrategyMarketPrice.getResTypeHistory(RESOURCE_ENERGY)
        let maxOrderPrice = StrategyMarket.getAllOrdersCacheList(RESOURCE_ENERGY, ORDER_BUY).maxBy(e => e.price)
        maxOrderPrice = maxOrderPrice && maxOrderPrice.price || avg
        _.values(Game.market.orders).filter(e => e.remainingAmount && e.resourceType == "energy" && e.type == ORDER_BUY).forEach(e => {
            if (myRoomSet.has(e.roomName)) {
                let energyCnt = StationCarry.roomMassStoreCnt(Game.rooms[e.roomName], RESOURCE_ENERGY)
                if ((energyCnt < 210000 && Game.rooms[e.roomName].level == 8) || (energyCnt < 250000 && Game.rooms[e.roomName].level < 8)) {
                    let newPrice = Math.min(e.price * (energyCnt > 170000 ? 1.005 : (energyCnt > 120000 ? 1.01 : 1.025)), avg * 5);
                    // newPrice = Math.min(newPrice, 20);
                    Game.market.changeOrderPrice(e.id, newPrice)
                    Memory.market[e.roomName] = newPrice;
                }
                changed[e.roomName] = true
            }
        })
        for (let roomName in Memory.market) {
            if (!Game.rooms[roomName]) delete Memory.market[roomName]
        }
        ManagerRooms.getNormalRoom().filter(e => !myRooms.has(e.name) && e.terminal).map(room => {
            let energyCnt = StationCarry.roomMassStoreCnt(room, RESOURCE_ENERGY)
            let powerCnt = StationCarry.roomMassStoreCnt(room, RESOURCE_POWER)
            if ((energyCnt < 220000 && powerCnt >= 6000) || (energyCnt < 210000 && room.level == 8) || (energyCnt < 250000 && room.level < 8)) {
                let price = Math.min(Memory.market[room.name] || avg, maxOrderPrice * 1.1);//限定最大值，从价格开始
                Game.market.createOrder({
                    type: ORDER_BUY,
                    resourceType: RESOURCE_ENERGY,
                    price: price * (energyCnt > 150000 ? 0.90 : 0.94),
                    // energyCnt 在 [240k,250k) 区间时 240000-energyCnt ≤ 0：
                    // createOrder 返回 ERR_INVALID_ARGS 每 100 tick 白调一次
                    totalAmount: Math.max(30000, 240000 - energyCnt),
                    roomName: room.name,
                })
            }
        });
        // })();
        // }
    },
    /**
     * RCL < 8 的房间持续大量购买能量，方便升级。
     * 不依赖 Memory.stats.buyEnergy：只要 credits 足够且房间有终端，
     * 能量存量低于 300k 时就会维持一个竞争性买单。
     */
    autoBuyLowRclEnergy() {
        if (Game.market.credits < 5000000) return;
        // 覆盖两类房间：
        //  1) RCL<8 且还在升级中的房间（progress < total）
        //  2) RCL8 但存量能量见底（<50k）的停摆房
        //  3) 任何还挂着 energy buy 单的房间——必须纳入管理，才能把
        //     恢复后或升级后的旧单撤销/缩小，防止遗留巨单继续吃信用点。
        const ownOrders = Game.market.orders;
        const ownIds = new Set(Object.keys(ownOrders));
        let energyOrderRooms = new Set(_.values(ownOrders)
            .filter(o => o.remainingAmount > 0 && o.resourceType == RESOURCE_ENERGY && o.type == ORDER_BUY)
            .map(o => o.roomName));
        const fortressEnergyTarget = room => {
            const stFree = room.storage?.store?.getFreeCapacity?.();
            const tmFree = room.terminal?.store?.getFreeCapacity?.();
            const curE = StationCarry.roomMassStoreCnt(room, RESOURCE_ENERGY);
            if (stFree == null && tmFree == null) return 900000;
            const totalFree = (stFree ?? 0) + (tmFree ?? 0);
            return Math.max(300000, Math.min(1150000, curE + Math.max(0, totalFree - 100000)));
        };
        let rooms = ManagerRooms.getNormalRoom().filter(e => e.my && e.terminal?.my && e.terminal.isActive()
            && ((e.level < 8 && e.controller && e.controller.progress < e.controller.progressTotal)
                || StationCarry.roomMassStoreCnt(e, RESOURCE_ENERGY) < 50000
                || (e.memory?.meleeDefense?.enabled === true && Game.market.credits >= 50000000
                    && StationCarry.roomMassStoreCnt(e, RESOURCE_ENERGY) < fortressEnergyTarget(e))
                || energyOrderRooms.has(e.name)));
        if (!rooms.length) return;
        // getAllOrders includes our own orders. Bidding 5% above any of those
        // would ratchet up the price at every cache refresh without competition.
        const isExternalQuote = o => o.amount > 0 && o.price > 0 && !ownIds.has(o.id);
        let maxBuy = StrategyMarket.getAllOrdersCacheList(RESOURCE_ENERGY, ORDER_BUY)
            .reduce((max, o) => isExternalQuote(o) ? Math.max(max, o.price) : max, 0);
        let avg = StrategyMarketPrice.getResTypeHistory(RESOURCE_ENERGY);
        // 挂单价要有竞争力才有人卖给你：跟到最高买价 × 1.05 或最低卖价 × 1.02，
        // 取较高者——低于最低卖价的买单会永远挂着没人理。
        // 信用点 83.8B 远超门槛，能量才是升级瓶颈。
        let sellOrders = StrategyMarket.getAllOrdersCacheList(RESOURCE_ENERGY, ORDER_SELL)
            .filter(isExternalQuote);
        let sellLow = sellOrders.reduce((min, o) => Math.min(min, o.price), Infinity);
        let desiredPrice = Math.max(
            Math.max(maxBuy * 1.05, isFinite(sellLow) ? sellLow * 1.02 : 0),
            avg);
        // **RCL<8 升级中房间 target = 120k**（用户 11-05：能量不要买太多，容器都满了；
        // 减少量，确保正常运营）。启用了 meleeDefense 的要塞房（如断链后刚恢复终端节点
        // 的 W31N51）且信用点充裕（≥50M）时按 storage+terminal 剩余容量尽量囤满（预留 100k
        // 给 boost/矿物/终端周转，上限 1.15M），并直接吃进大额连通卖单（单笔最多 100k）。
        rooms.forEach(room => {
            let isFortress = room.memory?.meleeDefense?.enabled === true;
            let activelyUpgrading = room.level < 8 && room.controller
                && room.controller.progress < room.controller.progressTotal;
            let target = (isFortress && Game.market.credits >= 50000000) ? fortressEnergyTarget(room)
                : (activelyUpgrading ? 120000 : (room.name === "E53S21" && room.level < 8 ? 800000 : 100000));
            let energyCnt = StationCarry.roomMassStoreCnt(room, RESOURCE_ENERGY);
            // 终端节点连通且 terminal 有付运费底火时，直接 deal 价格合理的卖单加速恢复。
            if ((isFortress || energyCnt < 50000) && Game.market.credits >= 50000000
                && !room.terminal.cooldown && (room.terminal.store?.[RESOURCE_ENERGY] || 0) >= 1000
                && energyCnt < target) {
                let maxDealPrice = Math.max((avg || 0) * 1.35, 100);
                let freeCap = room.terminal.store?.getFreeCapacity?.() ?? 0;
                let maxDealAmt = isFortress ? 100000 : 25000;
                let reachable = sellOrders
                    .filter(o => o.amount >= 1000 && isTerminalMarketOrder(o)
                        && o.price <= maxDealPrice && marketTerminalLinked(room.name, o.roomName))
                    .sort((a, b) => a.price - b.price);
                if (freeCap >= 1000 && reachable.length) {
                    let tmE = room.terminal.store?.[RESOURCE_ENERGY] || 0;
                    for (let o of reachable.slice(0, 10)) {
                        let amt = Math.min(o.amount, target - energyCnt, Math.floor(freeCap * 0.9), maxDealAmt);
                        let cost = Game.market.calcTransactionCost ? Game.market.calcTransactionCost(amt, room.name, o.roomName) : 0;
                        if (cost > 0 && cost >= amt) continue;
                        if (cost > tmE && cost > 0) amt = Math.floor(amt * tmE / cost * 0.95);
                        if (amt >= 1000) {
                            let code = Game.market.deal(o.id, amt, room.name);
                            if (code === OK) {
                                let actualCost = Game.market.calcTransactionCost
                                    ? Game.market.calcTransactionCost(amt, room.name, o.roomName) : 0;
                                energyCnt += Math.max(0, amt - actualCost);
                                break;
                            }
                        }
                    }
                }
            }
            let orders = _.values(ownOrders).filter(e => e.remainingAmount > 0
                && e.resourceType == RESOURCE_ENERGY && e.type == ORDER_BUY && e.roomName == room.name);
            // 同房间只保留一个 energy buy 单；历史遗留/重复单会互相干扰计价。
            orders.slice(1).forEach(e => Game.market.cancelOrder(e.id));
            let order = orders[0];
            if (energyCnt >= target) {
                // 房间已经补到目标存量：撤掉剩余买单，避免恢复后继续吃信用点。
                if (order) Game.market.cancelOrder(order.id);
                return;
            }
            if (order) {
                let missing = target - energyCnt;
                // 旧单远大于目标时先撤销，下轮按当前缺口重建，避免
                // E53S21 升 RCL8 后继续留着一张 70 万的巨单。
                if (order.remainingAmount > missing * 1.25 + 1000) {
                    Game.market.cancelOrder(order.id);
                } else {
                    if (order.remainingAmount < missing * 0.95) {
                        Game.market.extendOrder(order.id, Math.ceil(missing - order.remainingAmount));
                    }
                    if (desiredPrice > 0 && order.price < desiredPrice * 0.995) {
                        Game.market.changeOrderPrice(order.id, desiredPrice);
                    }
                    return;
                }
            }
            if (!(desiredPrice > 0)) return;
            let amount = Math.max(30000, target - energyCnt);
            Game.market.createOrder({
                type: ORDER_BUY,
                resourceType: RESOURCE_ENERGY,
                price: desiredPrice,
                totalAmount: amount,
                roomName: room.name,
            });
        });
    },
    /**
     * **T0/T1 商品扫货**：市场价明显低于合成价值时挂大额买单。
     *
     * 原理：从 COMMODITIES 动态构建「T0→T1」和「T1→T2」合成链，按当前市场
     * 价格计算每条链的利润率。利润率 > SCAN_MARGIN_PCT% 时挂买单买原料。
     *
     * 隔 SCAN_INTERVAL（500 tick）扫一次（用户 11-04：隔长时间算一次）。
     * 只管挂单不管 deal——deal 吃卖单要付路费，挂单让卖方送上门。
     * 使用 `Memory.marketSettings.scanMarginPct` 可覆盖利润率阈值。
     */
    scanUnderpricedCommodities() {
        if (!scanUnderpricedDue() || pro.commodityBuysPaused()) return;
        if (Game.market.credits < 1000000) return;
        const tradeRoom = selectCommodityMarketRoom(ManagerRooms.getNormalRoom());
        if (!tradeRoom) return;

        // 利润率口径 = 利润 / 成本（与 StrategyMarketPrice.calculateAllCommoditiesProfit
        // 的 profitMargin 同源）。用户 11-12：门槛改为默认 1000%（利润 ≥ 成本 10 倍）。
        let marginPct = Number(Memory.marketSettings && Memory.marketSettings.scanMarginPct) || 1000;
        let energyPrice = StrategyMarketPrice.getResTypeHistory(RESOURCE_ENERGY) || 0.05;
        // ops 也是成本：工厂每轮生产消耗 100/floor(1000/cooldown) 点 ops。
        // COMMODITIES.components 只含能量与原料，不含 ops —— 不计入会高估利润。
        let opsPrice = StrategyMarketPrice.getResTypeHistory(RESOURCE_OPS) || 0;

        // 完整生产链核算（用户 11-12）：不看「单步配方」，而是把每个终端商品
        // （level ≥ 2）递归展开到可采购的 T0/T1 原料，链上**每一级**的 ops、
        // 原料、能量、买入/卖出市场费、以及 CPU 开销全部计入，再按链利润是否
        // ≥ marginPct 决定要不要为它买原料、以及原料能出的最高价。
        // 只买 T0/T1 原料：T0 = silicon/metal/biomass/mist，T1 = wire/alloy/cell/condensate。
        let t0Set = new Set(["silicon", "metal", "biomass", "mist"]);
        let t1Set = new Set(["wire", "alloy", "cell", "condensate"]);
        let t01Set = new Set([...t0Set, ...t1Set]);
        let cpuPremium = Number(Memory.marketSettings && Memory.marketSettings.chainCpuPremium);
        if (!(cpuPremium >= 0)) cpuPremium = DEFAULT_CHAIN_CPU_PREMIUM;
        let priceOf = r => StrategyMarketPrice.getResTypeHistory(r) || 0;
        let histOf = r => StrategyMarketPrice.getResTypeHistory(r) || 0.01;
        let results = [];

        for (let product in COMMODITIES) {
            let recipe = COMMODITIES[product];
            if (!recipe.components) continue;
            // 官方 COMMODITIES 里 level 从 1 开始（bar/T1 为 undefined）：
            // level ≥ 1 才是「工厂合成出来的商品」，都要参与完整链核算。
            if (!(recipe.level >= 1)) continue;

            // 产品收入取保守值：min(当前最高买价, 历史均价)，再扣 5% 卖出费。
            let buyList = pro.getAllOrdersCacheList(product, ORDER_BUY);
            let buyHigh = buyList.length ? buyList.maxBy(o => o.price).price : 0;
            let histSale = histOf(product);
            let salePrice = buyHigh ? (histSale ? Math.min(buyHigh, histSale) : buyHigh) : histSale;
            if (salePrice <= 0) continue;
            let revenue = recipe.amount * salePrice * 0.95;
            if (revenue <= 0) continue;

            // 一条命令递归展开整条链：T0/T1 原料数量 + 其余原料成本 + 每一级的 ops
            let exp = expandCommodityChain(COMMODITIES, product, recipe.amount, priceOf, opsPrice, t01Set);
            if (exp.missing) continue;                     // 链上有缺价原料：利润不可信，跳过
            if (!Object.keys(exp.t01).length) continue;   // 链里没有 T0/T1 原料
            let otherCost = exp.otherCost * 1.05;          // 其余原料含 5% 买入费
            let opsCost = exp.opsCost;
            let t01Cost = 0;
            for (let m in exp.t01) t01Cost += exp.t01[m] * histOf(m) * 1.05;
            let totalCost = (otherCost + t01Cost + opsCost) * (1 + cpuPremium);
            if (!(totalCost > 0)) continue;
            let margin = (revenue - totalCost) / totalCost * 100;
            results.push({ product, margin, revenue, otherCost, opsCost, t01: exp.t01, t01Cost });
        }

        // 按利润率降序；两条上限分开算：
        //  - capByComp（建新单）：保持**整条链**利润率 ≥ marginPct 时的最高原料价；
        //  - beCapByComp（已有单允许的最高价）：盈亏平衡价（利润率 0）。
        // 另有按资源的硬上限 commodityBuyCap（默认无；可用 Memory 显式设置）。
        let buyCaps = Object.assign({}, DEFAULT_COMMODITY_BUY_CAP,
            (Memory.marketSettings && Memory.marketSettings.commodityBuyCap) || {});
        results.sort((a, b) => b.margin - a.margin);
        let capByComp = {};
        let beCapByComp = {};
        let marginByComp = {};
        for (let r of results) {
            // 允许的「原料总成本（含买入费）」：revenue/(1+margin) 为含 CPU 的总成本上限
            let allowedMat = r.revenue / (1 + marginPct / 100) / (1 + cpuPremium) - r.opsCost;
            let beMat = r.revenue / (1 + cpuPremium) - r.opsCost;
            let allMat = r.otherCost + r.t01Cost;
            for (let m in r.t01) {
                let q = r.t01[m];
                if (!(q > 0)) continue;
                let feeUnit = 1.05;
                // 该原料的历史成本从总成本里扣掉，反推它自己的上限
                let beCap = (beMat - (allMat - q * histOf(m) * feeUnit)) / (q * feeUnit);
                if (beCap > (beCapByComp[m] || 0)) beCapByComp[m] = beCap;
                if (r.margin < marginPct) continue;
                let cap = (allowedMat - (allMat - q * histOf(m) * feeUnit)) / (q * feeUnit);
                if (cap > (capByComp[m] || 0)) {
                    capByComp[m] = cap;
                    marginByComp[m] = r.margin;
                }
            }
        }
        // 逐原料建单/纠偏：无单且链利润达标才建单；已有单只在**超过硬上限**时
        // 一次性撤单重挂到上限，之后不再参与竞争性追价（大单重挂费 5%，追不起）。
        let scanComps = {};
        for (let comp in capByComp) scanComps[comp] = true;
        for (let comp in buyCaps) if (Number(buyCaps[comp]) > 0) scanComps[comp] = true;
        _.values(Game.market.orders).forEach(o => {
            if (o.type == ORDER_BUY && o.remainingAmount > 0
                && (beCapByComp[o.resourceType] || Number(buyCaps[o.resourceType]) > 0)) {
                scanComps[o.resourceType] = true;
            }
        });
        for (let comp in scanComps) {
            let our = _.values(Game.market.orders).find(o => o.remainingAmount > 0
                && o.resourceType == comp && o.type == ORDER_BUY);
            let chainCap = our ? beCapByComp[comp] : capByComp[comp];
            let resCap = Number(buyCaps[comp]) > 0 ? Number(buyCaps[comp]) : 0;
            let cap = chainCap && resCap ? Math.min(chainCap, resCap) : (chainCap || resCap);
            if (!(cap > 0)) continue;
            // 竞争对手最高买价（排除自家单）
            let buyList = pro.getAllOrdersCacheList(comp, ORDER_BUY).filter(o => !our || o.id != our.id);
            let buyHigh = buyList.length ? buyList.maxBy(o => o.price).price : 0;
            let histPrice = StrategyMarketPrice.getResTypeHistory(comp) || 0.01;
            let decision = commodityBuyDecision(our ? our.price : undefined, buyHigh, histPrice, cap);
            if (decision.action == "none") continue;
            if (decision.action == "recreate") {
                Game.market.cancelOrder(our.id);
                Logger.log("Market", `[scanUnderpriced] recreate ${comp} ${our.price.toFixed(2)} -> ${decision.price.toFixed(2)} (cap ${cap.toFixed(2)})`);
            }
            const result = Game.market.createOrder({
                type: ORDER_BUY,
                resourceType: comp,
                price: decision.price,
                totalAmount: 50000,
                roomName: tradeRoom.name,
            });
            if (result === OK && decision.action == "create") {
                Logger.log("Market", `[scanUnderpriced] ${comp} buy 50000 @ ${decision.price.toFixed(2)} (chain margin ${Math.round(marginByComp[comp] || 0)}%)`);
            }
        }
        if (results.length && results[0].margin > marginPct) {
            Logger.log("Market", `[scanUnderpriced] best: ${results[0].product} margin ${Math.round(results[0].margin)}%`);
        }
    },
    /**
     * deposit 基础品（silicon / metal / biomass / mist）的溢出处理。
     *
     * 这四种是 **0 级基础原料**，是所有高级商品的合成起点 —— 卖掉它们等于
     * 把整条商品链断掉，而且它们本身单价很低（biomass 之类利润极薄）。
     * 原来这里 keep 只留 3000，结果只要有 surplus 就挂卖单，Biomass 就是
     * 这么被卖掉的（E41S23 的 deposit 房 E40S22 产出后直接挂单卖）。
     *
     * 现在默认留 10 万：正常生产下工厂自己就消耗掉了，不会触发；只有在工厂
     * 等级不足、产出远超消耗、快要爆仓时才作为泄压卖出。
     * 可用 Memory.marketSettings.baseDepositKeep 调整（设为 -1 表示永不卖）。
     */
    autoSellDeposit(room) {
        if (!room.storage || !room.terminal || !room.terminal.my) return;
        if (!marketSlowPass(room)) return;
        let keep = Number(Memory.marketSettings && Memory.marketSettings.baseDepositKeep !== undefined
            ? Memory.marketSettings.baseDepositKeep
            : 100000);
        if (keep < 0) return;  // 永不卖
        for (let resType of [RESOURCE_SILICON, RESOURCE_METAL, RESOURCE_BIOMASS, RESOURCE_MIST]) {
            let total = (room.storage.store[resType] || 0) + (room.terminal.store[resType] || 0);
            let sellAmount = total - keep;
            if (sellAmount < 100) continue;
            let hasOrder = _.values(Game.market.orders).some(e => e.remainingAmount > 0
                && e.resourceType == resType && e.type == ORDER_SELL && e.roomName == room.name);
            if (hasOrder) continue;
            let price = pro.getMineralSellPrice(resType);
            let code = Game.market.createOrder({
                type: ORDER_SELL,
                resourceType: resType,
                price: price,
                totalAmount: sellAmount,
                roomName: room.name,
            });
            if (code == OK) Logger.log("Market", `[sellDeposit] ${room.name} ${resType} ${sellAmount} @ ${price}`);
        }
    },
    /**
     * @param room
     * @param resType
     * @param maxPrice
     * @param maxCnt
     * @return {boolean} true 代表下单成功
     */
    buySome(room, resType, maxPrice, maxCnt = 10000) {
        if (!Game.market.dealed) Game.market.dealed = {}
        let sellList = pro.getAllOrdersCacheList(resType, ORDER_SELL)
        let minPrice = 1e300;
        let minOrder = undefined;
        let energyPrice = StrategyMarketPrice.getResTypeHistory(RESOURCE_ENERGY)
        for (let order of sellList) {
            if (Game.market.dealed[order.id]) continue;
            if (!marketTerminalLinked(room.name, order.roomName)) continue;
            let energyNeed = Game.market.calcTransactionCost(order.amount, room.name, order.roomName);
            let totalPrice = energyNeed * energyPrice + order.amount * order.price;
            let price = totalPrice / order.amount;
            if (price < minPrice) {
                minOrder = order;
                minPrice = price;
            }
        }
        // log(minPrice,room.name)
        if (minOrder && minPrice <= maxPrice) {
            let buyAmount = Math.min(minOrder.amount, maxCnt)
            let code = Game.market.deal(minOrder.id, buyAmount, room.name);
            if (code == OK) {
                Logger.log("Market", "buy some: ", resType, buyAmount, minPrice, minOrder.id, code, room.name);
                Game.market.dealed[minOrder.id] = true;
                return true
            }
        }
    },
    /**
     * **不再买 power**（用户 2026-10-08 指示）。
     *
     * 原实现：本房能量 >25 万且 power ≤1000 时挂 3000 的买单（价上限 2200），
     * 并把已有买单持续抬到市价。调用点早先已被注释掉，所以实际上没在买；
     * 但函数体还留着「会建单」的代码 —— 一旦有人把调用接回去就会重新开始买。
     *
     * 现在反过来做**收敛**：把账号下任何 power 买单撤掉。
     *  - 只动自己的单：`Game.market.orders` 本来就只有自己的，
     *    别人挂的单不会出现在里面，`cancelOrder` 也只对自己有效；
     *  - 放在 autoBuy 的常规路径里跑（每 100 tick 一次），
     *    这样即便历史上留下的单、或将来哪条路径又偷偷建了单，都会被清掉。
     */
    autoBuyPower() {
        _.values(Game.market.orders).forEach(e => {
            if (e.type != ORDER_BUY || !e.remainingAmount || e.resourceType != RESOURCE_POWER) return;
            Game.market.cancelOrder(e.id);
        });
    },
    /**
     *
     * @param resType
     * @param buyCnt 买的个数 默认 6000
     */
    autoBuySome(resType, buyCnt = 6000) {
        let myRoomSet = ManagerRooms.getNormalRoom().map(e => e.name).toSet()
        // 同 autoBuyMineral：只按本房**买单**的剩余量判断「已有单」，并且补上
        // 缺失的 type 过滤（否则本房一张 SELL 单会让该房再也补不到货）。
        let myBuyRemain = {};
        _.values(Game.market.orders).forEach(e => {
            if (e.type != ORDER_BUY || !e.remainingAmount || e.resourceType != resType) return;
            if (!myRoomSet.has(e.roomName)) return;
            myBuyRemain[e.roomName] = (myBuyRemain[e.roomName] || 0) + e.remainingAmount;
        });
        let maxPrice = StrategyMarket.getAllOrdersCacheList(resType, ORDER_BUY)
            .filter(e => !myRoomSet.has(e.roomName))
            .map(e => e.price).maxBy(e => e) || 0
        maxPrice += StrategyMarketPrice.getResTypeHistory(RESOURCE_ENERGY) * 0.1
        // 只改自己的买单，且价格真的变了才调（抬价按增量收 5% 信用点）
        _.values(Game.market.orders).forEach(e => {
            if (e.type != ORDER_BUY || !e.remainingAmount || e.resourceType != resType) return;
            if (Math.abs(e.price - maxPrice) < 0.001) return;
            Game.market.changeOrderPrice(e.id, maxPrice)
        });

        ManagerRooms.getNormalRoom().filter(e => !myBuyRemain[e.name] && e.terminal).map(room => {
            let resCnt = StationCarry.roomMassStoreCnt(room, resType)
            if (resCnt <= 3000) {
                let isBuy = pro.buySome(room, resType, maxPrice * 1.05, buyCnt)
                if (!isBuy) Game.market.createOrder({
                    type: ORDER_BUY,
                    resourceType: resType,
                    price: maxPrice,
                    totalAmount: buyCnt,
                    roomName: room.name,
                })
            }
        });
    },
    autoBuyMineral(resType) {
        // Game.* 每 tick 重置，缓存必须放在 global 并按 tick 校验
        if (!global._resCnt) global._resCnt = { tick: -1 };
        if (global._resCnt.tick != Game.time || global._resCnt[resType] == null) {
            global._resCnt[resType] = ManagerRooms.getNormalRoom().map(e => StationCarry.roomMassStoreCnt(e, resType)).sum();
            global._resCnt.tick = Game.time;
        }
        // 普通需求：每房 6000 + 1 万缓冲。lab 反应原料额外加需求：
        // 若存在 lab 房间且该矿物是合成原料（BOOST_RES_HOLD 折算），
        // 买入线提高到 lab 需要量，保证反应能持续进行
        // 只有能量充裕时才把 lab 反应需求计入买入线；否则只保留基础保障量。
        let labRooms = StationHive.isEnergyAbundant()
            ? ManagerRooms.getNormalRoom().filter(e => e.memory.stationLab
                && e.memory.stationLab.centerLabs && e.memory.stationLab.centerLabs.length >= 2)
            : [];
        let labNeed = 0;
        if (labRooms.length) {
            let hold = global.BOOST_RES_HOLD || {};
            for (let prod in hold) {
                let comps = (global.LAB_REACTIONS && global.LAB_REACTIONS[prod]) || [];
                if (comps[0] == resType || comps[1] == resType) labNeed += hold[prod] / 2;
            }
            labNeed = Math.min(labNeed, 300000);
        }
        let need = ManagerRooms.getNormalRoom().length * 6000 + 10000 + labNeed;
        if (global._resCnt[resType] >= need) return;//如果资源有剩下就不买,从别的房间拿

        let buyCnt = Math.min(need - global._resCnt[resType], 30000)
        let myRoomSet = ManagerRooms.getNormalRoom().map(e => e.name).toSet()
        // 本房该资源**买单**的剩余量合计。原来的写法有两个坑：
        //  1. 用 `remainingAmount <= buyCnt` 当「已有单」判据，而 buyCnt 每轮都变：
        //     上轮挂得多、这轮缺口变小时 remainingAmount > buyCnt，该房就被误判成
        //     「没有单」→ 再挂一张。同房同资源多张买单会各自冻结信用点、互相压价，
        //     而且每张都要再付 5% 创建费。
        //  2. 漏了 type 过滤：本房一张 SELL 单（数量只要 <= buyCnt）也会把该房从
        //     买入名单里剔掉，导致该房永远补不到货。
        let myBuyRemain = {};
        _.values(Game.market.orders).forEach(e => {
            if (e.type != ORDER_BUY || !e.remainingAmount || e.resourceType != resType) return;
            if (!myRoomSet.has(e.roomName)) return;
            myBuyRemain[e.roomName] = (myBuyRemain[e.roomName] || 0) + e.remainingAmount;
        });
        let maxPrice = StrategyMarket.getAllOrdersCacheList(resType, ORDER_BUY)
            .filter(e => !myRoomSet.has(e.roomName))
            .map(e => e.price).maxBy(e => e) || 0
        maxPrice += StrategyMarketPrice.getResTypeHistory(RESOURCE_ENERGY) * 0.1
        // lab 缺原料时酌情加价到历史价水平，否则挂单永远等不到卖单
        if (labNeed > 0 && global._resCnt[resType] < labRooms.length * 6000) {
            let ref = StrategyMarketPrice.getResTypeHistory(resType)
            maxPrice = Math.max(maxPrice, ref * 0.95)
        }
        // 只改我们自己的**买单**，而且价格真的变了才调。原来同样漏了 type 过滤，
        // 会把自家同资源的 SELL 单价格改写成买入价（等于贱卖），另外抬价时引擎按
        // (新价-旧价)×剩余量×5% 收信用点，价格没变也调属于白花。
        _.values(Game.market.orders).forEach(e => {
            if (e.type != ORDER_BUY || !e.remainingAmount || e.resourceType != resType) return;
            if (Math.abs(e.price - maxPrice) < 0.001) return;
            Game.market.changeOrderPrice(e.id, maxPrice)
        });

        // 低能量模式下本轮 autoBuy 已在 pauseCommodityBuys 里撤掉所有非 energy 买单，
        // 这里不能再挂回去：撤销不退那 5% 创建费，重新挂又要再付一次，
        // 每 100 tick 白烧一轮。
        if (pro.commodityBuysPaused()) return;

        ManagerRooms.getNormalRoom().filter(e => e.terminal).map(room => {
            // 该房已有在挂的买单：交给上面的改价逻辑，不再新建
            if (myBuyRemain[room.name] > 0) return;
            let resCnt = StationCarry.roomMassStoreCnt(room, resType)
            if (resCnt <= 6000) {
                let isBuy = pro.buySome(room, resType, maxPrice * 1.05, buyCnt)
                if (!isBuy) Game.market.createOrder({
                    type: ORDER_BUY,
                    resourceType: resType,
                    price: maxPrice,
                    totalAmount: buyCnt,
                    roomName: room.name,
                })
            }
        });

        // 只有能量充裕时才补充 bar / 中间产物；低能量模式只保证基础矿物。
        if (StationHive.isEnergyAbundant()) {
            let bar = { "U": "utrium_bar", "L": "lemergium_bar", "K": "keanium_bar", "Z": "zynthium_bar", "X": "purifier", "O": "oxidant", "H": "reductant" }
            let barResType = bar[resType]
            // 一根 bar = **5 原矿 + 2 能量**（500 原矿 + 200 能量 → 100 根，见 COMMODITIES）。
            // 原来只算了 1 份能量，把「自己做」的成本算低了 ⇒ 更容易去买 bar。
            // 用户 2026-10-20：「压缩的成本需要算上能量，能量价格也不便宜」。
            let barPrice = maxPrice * 5 + 2 * StrategyMarketPrice.getResTypeHistory(RESOURCE_ENERGY)
            let barMaxPrice = StrategyMarket.getAllOrdersCacheList(barResType, ORDER_BUY).filter(e => !myRoomSet.has(e.roomName)).map(e => e.price).maxBy(e => e) || 0;
            if (barMaxPrice < barPrice) StrategyMarket.autoBuySome(barResType, 3000)
        }
    },
    autoBuyPixel() {
        if (Game.market.credits < MIN_PIXEL_HAS_CR) return;// 如果没什么钱的时候不卖
        let myMax = _.values(Game.market.orders)
            .filter(e => e.remainingAmount <= 100 && e.remainingAmount > 0 && e.resourceType == PIXEL)
            .maxBy(e => e.price);
        let marketMax = Game.market.getAllOrders({ type: ORDER_BUY, resourceType: PIXEL })
            .filter(e => e.id != (myMax ? myMax.id : null) && e.amount).maxBy(e => e.price);
        let maxPrice = Game.market.credits / 100000
        if (marketMax && marketMax.price > maxPrice) return;// 如果价格太高不买
        if (myMax && !marketMax) return;// 如果只剩下自己的订单不做操作
        if (!marketMax) return;// 市场完全没有 pixel 买单时（当前为死代码，
        // 一旦重新启用：myMax 与 marketMax 同空会在下行 marketMax.price 抛错）
        let gap = Math.min(Math.max(0, (marketMax.price || 0) - (pro.lastPixelPrice || marketMax.price)) * 1.414, 100)
        if (!myMax || myMax.price <= (marketMax.price || 0) + gap + 0.01) {// 如果自己是最高价不改价格
            let price = (marketMax ? marketMax.price : 0) + gap + Math.random() * gap + 0.001
            if (myMax) {
                Game.market.changeOrderPrice(myMax.id, price);
            } else {
                Game.market.createOrder({
                    type: ORDER_BUY,
                    resourceType: PIXEL,
                    price: price, totalAmount: 13,
                })
            }
        }
        pro.lastPixelPrice = (marketMax.price || 0)
    },
    // add by an_w
    /**
     * @param roomName
     * @param price
     * @param resType
     * @param amount
     */
    sell(roomName, price, resType, amount) {
        let room = Game.rooms[roomName];
        if (!room || !room.terminal || !room.terminal.my) return;
        if (!resType) {
            resType = Object.keys(room.terminal.store).filter(e => e != RESOURCE_ENERGY).maxBy(e => room.storage.store[e]);
        }
        if (!amount) {
            amount = room.storage.store[resType] > 50000 ? 50000 : room.terminal.store[resType] / 2;
        }
        if (!price) {
            price = StrategyMarketPrice.getResTypeHistory(resType) * 1.1;
        }
        let code = Game.market.createOrder({
            type: ORDER_SELL,
            resourceType: resType,
            price: price,
            totalAmount: amount,
            roomName: roomName,
        })
        return code;
    },
    autoSell(resType, room) {
        // 能量：RCL<8 的房间（升级/恢复期）不自动卖能量，保证升级能源不流失
        if (resType == RESOURCE_ENERGY && room.level < 8) return;
    // 获取该房间该资源类型的所有售卖订单
    let orders = _.values(Game.market.orders).filter(e => 
        e.remainingAmount > 0 && 
        e.resourceType == resType && 
        e.type == ORDER_SELL &&
        e.roomName == room.name
    );
    
    // 如果订单数量超过1个，取消所有订单
    if (orders.length > 1) {
        orders.forEach(e => {
            Game.market.cancelOrder(e.id);
            Logger.log("Market", `[cancel] ${room.name} ${resType} order ${e.id}`);
        });
        // 取消后重新获取订单（数量应该为0）
        orders = [];
    }
    
    // 计算价格
    // 获取房间中该资源的存量
    let resCnt = StationCarry.roomMassStoreCnt(room, resType);
    let maxPrice;
    if (resType == RESOURCE_ENERGY) {
        // 能量卖价：超量越多折扣越大（最高 25%），但设硬底价防止与别人互相破价
        let buyOrders = pro.getAllOrdersCacheList(RESOURCE_ENERGY, ORDER_BUY);
        // 他人卖单（排除自己的订单），用于"贴单不砸盘"
        let sellOrders = pro.getAllOrdersCacheList(RESOURCE_ENERGY, ORDER_SELL)
            .filter(e => !Game.market.orders[e.id]);
        let historyAvg = StrategyMarketPrice.getResTypeHistory(resType) || 0;

        // 参考价：市场最高买价优先，无买价时用历史均价。
        // 但买价可能被异常高单污染（如 680 的能量买单），必须以历史均价为
        // 锚：参考价不超过历史均价的 3 倍，避免跟着离谱买单挂出天价卖单
        let reference = buyOrders.length > 0 ? _.max(buyOrders, 'price').price : historyAvg;
        if (historyAvg > 0 && reference > historyAvg * 3) reference = historyAvg * 3;
        if (reference <= 0) reference = historyAvg;
        // 他人最低卖价（若有），用于"贴单不砸盘"
        let lowestSell = sellOrders.length > 0 ? sellOrders.minBy(e => e.price).price : undefined;
        let excess = Math.max(0, resCnt - 400000);
        let discount = Math.min(0.25, excess / 2000000 * 0.25);
        maxPrice = Math.max(reference * (1 - discount), 0.001);

        // 不主动破价：计算价低于他人最低卖单时贴单价，不做砸盘者。
        // 但他人卖单同样可能异常（如被高价买单带偏到 680），贴单也
        // 封顶在历史均价×3，绝不让我们的卖单跟着市场噪音飞到天价
        if (lowestSell !== undefined && maxPrice < lowestSell) {
            let cap = historyAvg > 0 ? historyAvg * 3 : lowestSell;
            maxPrice = Math.min(lowestSell, cap);
        }
        // 硬底价：不低于历史均价的 85%（且不低于 2），防止双方互踩导致价格无限下跌
        maxPrice = Math.max(maxPrice, historyAvg * 0.85, 2);
    } else {
        // 其他资源使用历史价格
        maxPrice = StrategyMarketPrice.getResTypeHistory(resType) || 0.1;
    }
    
    // 检查是否需要创建/修改订单
    if (resCnt >= 600000) {
        // 资源充足，需要确保有一个售卖订单
        
        if (orders.length === 1) {
            // 只有一个订单，修改价格
            let order = orders[0];
            Game.market.changeOrderPrice(order.id, maxPrice);
            Logger.log("Market", `[update] ${room.name} ${resType} order ${order.id} price to ${maxPrice}`);
        } else if (orders.length === 0) {
            // 没有订单，创建新订单
            let sellAmount = resCnt - 400000;
            if (sellAmount > 0) {
                let result = Game.market.createOrder({
                    type: ORDER_SELL,
                    resourceType: resType,
                    price: maxPrice,
                    totalAmount: sellAmount,
                    roomName: room.name,
                });
                
                if (result === OK) {
                    Logger.log("Market", `[sell] ${room.name} ${resType} ${sellAmount} with price ${maxPrice}`);
                } else {
                    Logger.log("Market", `[error] Failed to create order in ${room.name} for ${resType}, error: ${result}`);
                }
            }
        }
        // 如果orders.length > 1的情况已经在前面处理了
    } else {
        // 资源不足，如果有订单则取消
        if (orders.length > 0) {
            orders.forEach(e => {
                Game.market.cancelOrder(e.id);
                Logger.log("Market", `[cancel] ${room.name} ${resType} order ${e.id} due to insufficient resources`);
            });
        }
    }
    
    // 返回当前价格，供其他函数使用
    return maxPrice;
},
    autoSellMineral(room) {
        if (!room.storage || !room.terminal || !room.terminal.my) return;
        // 矿物挂单/补货也是 CPU 大头（7 种矿物 × 市场订单查询）。
        // 按房间错开每 100 tick 检查一次：矿物产量低、卖单成交慢，
        // 每 80 tick 更新一次价格与数量足够（见 marketSlowPass 的说明）
        if (!marketSlowPass(room)) return;
        // 基础矿物：采集侧已无存量上限（0.78.217 station_minetral 改「矿价>能量价一半
        // 就采，有矿就采」），多余的矿物在这里直接挂卖单。
        let sellable = BASIC_MARKET_MINERALS;
        // 每房间保留量（用户 2026-11-07：「多余的 mineral 直接挂卖单售卖 >20k」）：
        // 单房存量 >2 万的部分直接出 surplus 挂单。历史：30000（太容易边采边卖）
        // → 150000（当时采集侧有 20k 上限）→ 20000（采集侧已不限量，卖单线接管泄压）。
        // 全局闸（下方 _resCnt ≥ 每房 6000+1 万）仍保留：全局存量不足买入线时不卖，
        // 防止与 autoBuyMineral 自买自卖。可用 Memory.marketSettings.mineralKeep 调整。
        let keep = mineralSellReserve();
        for (let resType of sellable) {
            let storeCnt = room.storage.store[resType] || 0;
            let termCnt = room.terminal.store[resType] || 0;
            let total = storeCnt + termCnt;
            if (total <= keep) {
                // 存量回落到保留量以下：把本房该资源的残留卖单撤掉。否则下面
                // 会直接 continue，旧单继续成交，矿物被卖到 keep 以下。
                // 边界在 total == keep：撤单用 <=、建单要求 total > keep 且
                // sellAmount >= 1000，两侧不重叠，不会出现撤销-重挂抖动。
                let belowKeep = _.values(Game.market.orders).filter(e =>
                    e.resourceType == resType && e.type == ORDER_SELL
                    && e.roomName == room.name && e.remainingAmount > 0);
                belowKeep.forEach(e => {
                    Game.market.cancelOrder(e.id);
                    Logger.log("Market", `[cancel] ${room.name} ${resType} below keep ${e.id}`);
                });
                continue;
            }
            // 全局存量不足买入线时保留，避免卖出后又触发 autoBuyMineral 自买自卖
            if (!global._resCnt) global._resCnt = { tick: -1 };
            if (global._resCnt.tick != Game.time) {
                global._resCnt.tick = Game.time;
                for (let r of sellable) global._resCnt[r] = ManagerRooms.getNormalRoom().map(e => StationCarry.roomMassStoreCnt(e, r)).sum();
            }
            // autoBuyMineral 也会写 global._resCnt；它只填当次轮到的资源。
            // 当前资源缺失时单独补算，避免因此跳过本可卖出的矿物。
            if (global._resCnt[resType] == null) {
                global._resCnt[resType] = ManagerRooms.getNormalRoom().map(e => StationCarry.roomMassStoreCnt(e, resType)).sum();
            }
            if ((global._resCnt[resType] || 0) < ManagerRooms.getNormalRoom().length * 6000 + 10000) continue;
            let sellAmount = total - keep;
            // 清理已完全成交的残留订单（remainingAmount=0），防止占位/重复挂单
            let myOrders = _.values(Game.market.orders).filter(e =>
                e.resourceType == resType && e.type == ORDER_SELL && e.roomName == room.name);
            myOrders.filter(e => !e.remainingAmount).forEach(e => {
                Game.market.cancelOrder(e.id);
                Logger.log("Market", `[cancel] ${room.name} ${resType} spent order ${e.id}`);
            });
            let orders = myOrders.filter(e => e.remainingAmount > 0);
            if (orders.length > 1) {
                // 只保留一张卖单，取消多余的
                orders.slice(1).forEach(e => {
                    Game.market.cancelOrder(e.id);
                    Logger.log("Market", `[cancel] ${room.name} ${resType} extra order ${e.id}`);
                });
                orders = [orders[0]];
            }
            // 持续补货 terminal：卖单成交从 terminal 扣货，storage 有矿就搬过去。
            // terminal 空间被 balanceTerminalResource 的各资源 3000 占满时，
            // 先把一种其他矿物搬回 storage，腾位置给待卖矿物
            if (storeCnt > 0) {
                let carrier = room.creeps("carrier").filter(e => e.isFree() && e.storeEmpty() && e.ticksToLive > 90).head();
                if (carrier) {
                    if (room.terminal.store.getFreeCapacity(resType) < 1000) {
                        // 找一个非 energy 非本资源的 terminal 存量搬回 storage 腾位
                        let victim = _.keys(room.terminal.store).find(r => r != RESOURCE_ENERGY && r != resType
                            && (room.terminal.store[r] || 0) > 0);
                        if (victim && room.storage.store.getFreeCapacity(victim) > 0) {
                            let amount = Math.min(room.terminal.store[victim], room.storage.store.getFreeCapacity(victim), 3000);
                            carrier.addTask([
                                UtilsTask.task(room.storage, "fillRes", undefined, { resType: victim, resCount: amount }),
                                UtilsTask.task(room.terminal, "carryRes", undefined, { resType: victim, resCount: amount }),
                            ]);
                        }
                    } else {
                        let amount = Math.min(storeCnt, room.terminal.store.getFreeCapacity(resType), 20000);
                        carrier.addTask([
                            UtilsTask.task(room.terminal, "fillRes", undefined, { resType: resType, resCount: amount }),
                            UtilsTask.task(room.storage, "carryRes", undefined, { resType: resType, resCount: amount }),
                        ]);
                    }
                }
            }
            // 一次挂足量卖单：挂单量 = 全部可卖量（像能量卖单一样，不管
            // terminal 现存量；terminal 由上面的搬运任务持续补货）
            if (orders.length == 0 && sellAmount >= 1000) {
                let price = pro.getMineralSellPrice(resType);
                let code = Game.market.createOrder({
                    type: ORDER_SELL,
                    resourceType: resType,
                    price: price,
                    totalAmount: sellAmount,
                    roomName: room.name,
                });
                if (code == OK) Logger.log("Market", `[sellMineral] ${room.name} ${resType} ${sellAmount} @ ${price}`);
            }
        }
    },
    getMineralSellPrice(resType) {
        let history = StrategyMarketPrice.getResTypeHistory(resType);
        let buyOrders = pro.getAllOrdersCacheList(resType, ORDER_BUY);
        let maxBuy = buyOrders.length ? buyOrders.maxBy(e => e.price).price : 0;
        // 价格合适：不低于历史均价（不贱卖），不高于市场买价太多（能成交）
        return Math.max(history * 0.95, maxBuy * 1.05, 0.01);
    },
    // 交易成本单位缓存：只依赖 from/to 房间名与距离，跨 tick 不变，
    // 放 global 避免每次 exec 重建、每房间每 20 tick 重复 calcTransactionCost
    // （该调用是市场模块 CPU 大头之一）
    getTxCostUnit(fromRoom, toRoom) {
        let map = (global._marketTxCost = global._marketTxCost || {});
        let key = fromRoom + ">" + toRoom;
        if (map[key] !== undefined) return map[key];
        return map[key] = Game.market.calcTransactionCost(100, fromRoom, toRoom) / 100;
    },
    shouldRunMarketRoom() {
        if (!isSaveCpu || Game.shard?.name !== "shard3") return true;
        const {time, cpu:{bucket}} = Game;
        // Below 5000, the old market room gate required the 870-tick intersection.
        // Run one of each three such rounds; modulo-4 room batches still all rotate through.
        if (bucket < 5000) return time % 870 === 0 && Math.floor(time / 870) % 3 === 1;
        return !((bucket < 8000 && time % 10 !== 0)
            || (bucket < 9000 && time % 5 !== 0)
            || (bucket < 9500 && time % 3 !== 0));
    },
    exec(room,salesOnly=false) {
        if(global.StrategyResourceBalance?.exitFlag?.(room))return;
        // The main loop still batches market work and holds it in emergency
        // MIN_CPU mode on every shard. Only shard3 adds a second cadence gate.
        if (!pro.shouldRunMarketRoom()) return;
        // let time = Game.cpu.getUsed();

        if (!activeMarketTerminal(room)) return;
        if (Game.time - 300 > allRoomRes.updateTime) {
            allRoomRes.res = pro.getMyAllRoomRes();
            allRoomRes.updateTime = Game.time;
        }
        if (!Game.market._dealedOrder) Game.market._dealedOrder = {} // 如果已经交易过了
        let dealed = Game.market._dealedOrder

    // shard2 有高阶商品时每 10 tick 检查一次，其他交易仍按房间轮转。
    // 注意：此节流只包住商品 deal 段，后面的能量/矿物挂单与买入不受影响
    let doCommodityDeal = !room.terminal._send && !room.terminal.cooldown && (Game.shard.name==="shard2" || marketSlowPass(room));
    let sellPrice = pro.getOnSellPrice();
    let bestCommodities = sellPriceCache.bestCommodities || {};
    let energyPrice = StrategyMarketPrice.getResTypeHistory(RESOURCE_ENERGY);
    // 交易成本只与距离、数量线性相关，同一目标房间按单位成本缓存一次
    let txCost = function (amount, toRoom) {
        return pro.getTxCostUnit(room.name, toRoom) * amount;
    };
    
    // 按利润率排序，优先卖出利润率高的商品
    let sortedCommodities = Object.keys(sellPrice)
        .filter(resType => bestCommodities[resType] || ON_SALE[resType]) // 只考虑最佳商品和强制售卖
        .map(resType => {
            return {
                resType: resType,
                price: sellPrice[resType],
                profitMargin: bestCommodities[resType] ? bestCommodities[resType].profitMargin : 0,
                series: bestCommodities[resType] ? bestCommodities[resType].series : '强制'
            };
        })
        .sort((a, b) => b.profitMargin - a.profitMargin); // 按利润率降序排序
    
    // 尝试卖出每个商品（按房间错开每 100 tick 一次，省 CPU）
    for (let item of sortedCommodities) {
        if (!doCommodityDeal) break;
        let resType = item.resType;
        let available = room.terminal.store[resType] || 0;
        // L5 商品的买单量通常只有 1~18 个（单价几千万），用 100 个的最小成交量
        // 会让 organism / machine / device / essence 永远吃不到单（实测 0 成交）。
        // L3/L4 先给下游留料，剩余的允许匹配小额高价买单。
        let commodityLevel = (COMMODITIES[resType] && COMMODITIES[resType].level) || 0;
        let minDeal = commodityLevel >= 3 ? 1 : MARKET_MIN_COMMODITY_DEAL;
        if (commodityLevel===3 || commodityLevel===4) {
            // Reserve two downstream batches before selling intermediates.
            available-=2*(global.FACTORY_RES_MAX_NEED?.[resType]||0);
        }
        if (available < minDeal) continue;
        
        let maxPrice = sellPrice[resType];
        // L0~L2：历史均价 × (1+溢价)，溢价默认 10%（Memory.marketSettings.dealPremium）。
        // L3+（含 X 系强化化合物与 L4 中间品）：一律以「近日高点」为底线 ——
        // 用户 10-31「t5 等高级商品要求近日高点，继续提高阈值，不要低了」：
        // 容忍系数从 0.96 提到 **1.0** —— 买单价必须 ≥ 近日日高才成交，
        // 宁可压库存也不贱卖。日高来自引擎 history 的 avg+stddev 近似。
        // 历史缺失时退回「均价×(1+dealPremium)」的旧底线。
        let historyAvg = StrategyMarketPrice.getResTypeHistory(resType);
        if (commodityLevel>=3) {
            const quote=pro.factoryQuote(room,resType);
            if (!quote || !(historyAvg>0) || !quote.depth) continue;
            maxPrice=Math.max(maxPrice,quote.floor,historyAvg);
        }
        let dealPremium = Number(Memory.marketSettings && Memory.marketSettings.dealPremium || 0.1);
        let dailyHigh = 0;
        let dailyTolerance = 0;
        if (commodityLevel >= 3 && StrategyMarketPrice.getRecentDailyHigh) {
            dailyHigh = StrategyMarketPrice.getRecentDailyHigh(resType);
            let tol = Number(Memory.marketSettings && Memory.marketSettings.dailyHighTolerance);
            if (!(tol >= 0 && tol <= 1)) tol = 1.0;
            dailyTolerance = tol;
            if (dailyHigh > 0) maxPrice = Math.max(maxPrice, dailyHigh * tol);
            else if (historyAvg > 0) maxPrice = Math.max(maxPrice, historyAvg * (1 + dealPremium));
        } else if (historyAvg > 0) {
            maxPrice = Math.max(maxPrice, historyAvg * (1 + dealPremium));
        }
        if (commodityLevel>=3 && Game.shard.name==="shard2") {
            // Keep the daily-high gate. A soft high from several trading
            // days prevents a single low-volume day from resetting the floor.
            const days=(StrategyMarketPrice.getHistory?.(resType)||[])
                .filter(d=>d.volume>0 && d.avgPrice>0 && d.stddevPrice<=d.avgPrice)
                .slice(-7).map(d=>d.avgPrice).sort((a,b)=>a-b);
            if (days.length>=4) maxPrice=Math.max(maxPrice,days[Math.floor((days.length-1)*0.75)]);
        }
        if (commodityLevel >= 3) {
            Memory.diagSell = {
                t: Game.time, r: resType, hi: Math.round(dailyHigh),
                tol: dailyTolerance, max: Math.round(maxPrice),
            };
        }
        let buyList = pro.getAllOrdersCacheList(resType, ORDER_BUY);
        let maxOrder = undefined;
        let bestPrice = 0;

        // 寻找最佳购买订单
        for (let order of buyList) {
            if (!(order.amount>0) || !isTerminalMarketOrder(order) || Game.market.orders[order.id] || Game.rooms[order.roomName]?.my
                || !marketTerminalLinked(room.name, order.roomName)) continue;
            let amount = Math.min(order.amount, available, MARKET_MAX_COMMODITY_DEAL);
            if (amount < minDeal) continue;
            let energyNeed = Game.market.calcTransactionCost(amount,room.name,order.roomName);
            let totalPrice = -energyNeed * energyPrice + amount * order.price;
            let price = totalPrice / amount;

            if (price >= bestPrice && price >= maxPrice) {
                maxOrder = order;
                bestPrice = price;
            }
        }
        
        // 如果找到合适的订单且价格可接受
        if (Game.shard.name==="shard2" && commodityLevel>=3) {
            const watch=Memory.commodityWatch ||= {};
            const previous=watch[resType];
            const top=buyList.filter(o=>o.amount>0 && isTerminalMarketOrder(o) && !Game.market.orders[o.id]
                && !Game.rooms[o.roomName]?.my && marketTerminalLinked(room.name, o.roomName)).sort((a,b)=>b.price-a.price)[0];
            watch[resType]={tick:Game.time,room:room.name,floor:Math.ceil(maxPrice),
                bid:top?.price,depth:top?.amount,buyer:top?.roomName,id:top?.id,lastDeal:previous?.lastDeal,
                changed:previous?.id!==top?.id || previous?.bid!==top?.price ? Game.time : previous?.changed};
        }
        if (maxOrder && bestPrice >= maxPrice) {
            let sellAmount = Math.min(
                maxOrder.amount,
                available,
                MARKET_MAX_COMMODITY_DEAL
            );
            if (commodityLevel>=3) {
                const live=Game.market.getOrderById(maxOrder.id);
                if (!live || live.type!==ORDER_BUY || live.resourceType!==resType || live.roomName!==maxOrder.roomName
                    || Game.market.orders[live.id] || !(live.price>=maxOrder.price) || !(live.amount>=minDeal)) continue;
                sellAmount=Math.min(sellAmount,live.amount);
            }
            let transactionEnergy = txCost(sellAmount, maxOrder.roomName);
            let terminalEnergy = room.terminal.store[RESOURCE_ENERGY] || 0;
            if (transactionEnergy > terminalEnergy && transactionEnergy > 0) {
                sellAmount = Math.floor(sellAmount * terminalEnergy / transactionEnergy * 0.95);
            }
            if (sellAmount < minDeal) continue;
            transactionEnergy = Game.market.calcTransactionCost(sellAmount,room.name,maxOrder.roomName);
            if (transactionEnergy>terminalEnergy || commodityLevel>=3 && terminalEnergy-transactionEnergy<2000) continue;
            bestPrice = (maxOrder.price * sellAmount - transactionEnergy * energyPrice) / sellAmount;
            if (bestPrice < maxPrice) continue;
            
            let code = Game.market.deal(maxOrder.id, sellAmount, room.name);
            if (code == OK) {
                if (Game.shard.name==="shard2" && Memory.commodityWatch?.[resType])
                    Memory.commodityWatch[resType].lastDeal={tick:Game.time,net:bestPrice,amount:sellAmount,room:maxOrder.roomName};
                if (commodityLevel >= 5) {
                    Memory.diagSell.ok = true;
                    Memory.diagSell.amt = sellAmount;
                    Memory.diagSell.price = Math.round(bestPrice);
                }
                let sales = Memory.marketSales = Memory.marketSales || [];
                sales.push([Game.time, resType, sellAmount, Math.round(bestPrice)]);
                if (sales.length > 50) sales.splice(0, sales.length - 50);
                Logger.log("Market", `[售卖] ${room.name} ${resType} ${sellAmount} 价格${bestPrice.toFixed(3)} ` +
                          `利润率${item.profitMargin.toFixed(1)}% ${item.series}系列`);
                maxOrder.amount -= sellAmount;
                return; // 交易后停止本轮交易
            }
        }
    }
    
        if (salesOnly) return;
        // sell energy or battery
        const SELL_RES_TYPES=[RESOURCE_ENERGY, RESOURCE_BATTERY];
        // 原来的 `Game.time % 290 == 0` 只落在 exec 的第 1 个 batch 上，实际每个
        // 房间要 4*290 tick 才轮一次；改用 marketSlowPass(280) 后每个房间稳定
        // 每 280 tick 一次，并按 hash 分散到 7 个相位。
        if (marketSlowPass(room, 280)) SELL_RES_TYPES.forEach(e => {pro.autoSell(e, room)})
        // 基础矿物：能采就采，超出保留量自动挂卖单（矿物采集已不再因存量暂停）
        if (pro.autoSellMineral(room)) return;
        pro.autoSellDeposit(room);

        // 买入低频化：遍历 RES_BUY_AMOUNT_ROOM 每个资源都要查市场卖单，
        // 是 CPU 大头。买入只需每 100 tick 一次（与矿物挂单同频）——
        // 库存缺口变化慢，100 tick 内买到就够，不必每 20 tick 全量扫描
        if (StationCarry.roomMassStoreCnt(room, RESOURCE_ENERGY) < 80000) return;
        if (!marketSlowPass(room)) return;
        // 买东西
        if (Game.market.credits > 100000)
            for (let resType in RES_BUY_AMOUNT_ROOM) {
                if (StationCarry.roomMassStoreCnt(room, resType) < RES_BUY_AMOUNT_ROOM[resType] && (allRoomRes.res[resType] || 0) < RES_BUY_MIN_HOLD_ROOM[resType]) {
                    let sellList = pro.getAllOrdersCacheList(resType, ORDER_SELL)
                    let minPrice = 1e30;
                    let minOrder = undefined;
                    for (let order of sellList) {
                        if (dealed[order.id]) continue;
                        if (!marketTerminalLinked(room.name, order.roomName)) continue;
                        let energyNeed = txCost(order.amount, order.roomName);
                        let totalPrice = energyNeed * energyPrice + order.amount * order.price;
                        let price = totalPrice / order.amount;
                        if (price < minPrice) {
                            minOrder = order;
                            minPrice = price;
                        }
                    }
                    // log(minPrice,room.name)
                    if (minOrder && minPrice < RES_BUY_MAX_PRICE_ROOM[resType]) {
                        let buyAmount = Math.min(minOrder.amount, 10000)
                        let code = Game.market.deal(minOrder.id, buyAmount, room.name);
                        if (code == OK) {
                            Logger.log("Market", "buy res: ", resType, buyAmount, minPrice, minOrder.id, code, room.name);
                            dealed[minOrder.id] = true;
                        }
                        return;// 交易后直接停止本轮交易
                    }
                }
            }

        // log("MarketDealer:" + (Game.cpu.getUsed() - time));

    }
};

pro.getBestCommoditiesToSell = function(showDetail = false) {
    // 首先获取所有商品的利润分析
    let allCommodities = StrategyMarketPrice.calculateAllCommoditiesProfit(false,false).commodities;
    
    let seriesMap = getSeriesMap();
    let bestCommodities = {};
    
    let minimumMargin = Number(Memory.marketSettings&&Memory.marketSettings.commodityMinMargin||15);
    // 按系列筛选有利润的高级商品
    for (let seriesName in seriesMap) {
        let series = seriesMap[seriesName];
        let seriesItems = [];
        
        // 收集该系列所有商品的利润信息
        series.forEach(resType => {
            if (allCommodities[resType]) {
                let data = allCommodities[resType];
                seriesItems.push({
                    resType: resType,
                    profit: data.profit,
                    profitMargin: data.profitMargin,
                    level: data.level,
                    minimumSellPrice: data.minimumSellPrice,
                    suggestedPrice: data.suggestedPrice,
                    marketPrice: data.marketPrice
                });
            }
        });
        
        // 按利润率降序排序
        seriesItems.sort((a, b) => b.profitMargin - a.profitMargin);
        
        // shard2 覆盖该系列全部三个高阶产品，其他分片保留前两种。
        //
        // 商品等级门槛：只卖三级以上（含）的高级商品。一级/二级商品利润太薄
        // （例如 tissue 是 level 2），卖掉它们还不如留着继续合成更高级的商品。
        // 原来用 `item.level > 0`，等于把 level 1~2 的低级商品也放进卖价表，
        // 于是 deal 卖出会卖掉这些本该继续合成的低级品。
        // 可用 Memory.marketSettings.minSellCommodityLevel 调（默认 3）。
        let minLevel = Number(Memory.marketSettings && Memory.marketSettings.minSellCommodityLevel || 3);
        const selected = seriesItems.filter(item => item.level >= minLevel && item.profit > 0
            && item.profitMargin >= minimumMargin).slice(0, Game.shard.name==="shard2"?3:2);
        
        // 添加到最佳商品列表
        selected.forEach(item => {
            bestCommodities[item.resType] = {
                price: item.minimumSellPrice,
                profitMargin: item.profitMargin,
                marketPrice: item.marketPrice,
                level: item.level,
                series: seriesName
            };
            
            if (showDetail) {
                Logger.log("Market", `[最佳] ${seriesName}系列: ${item.resType} - 利润 ${item.profit.toFixed(3)} (${item.profitMargin.toFixed(1)}%)`);
            }
        });
    }
    
    return bestCommodities;
};


// 添加一个显示最佳商品的函数
pro.showBestCommodities = function() {
    let bestCommodities = pro.getBestCommoditiesToSell(true);
    let sellPrice = pro.getOnSellPrice();
    
    Logger.log("Market", "=".repeat(80));
    Logger.log("Market", "最佳售卖商品列表 (每个系列利润率最高的两种)");
    Logger.log("Market", "=".repeat(80));
    
    let seriesMap = getSeriesMap();
    for (let seriesName in seriesMap) {
        Logger.log("Market", `\n${seriesName}系列:`);
        
        let seriesItems = Object.keys(bestCommodities)
            .filter(resType => bestCommodities[resType].series === seriesName)
            .map(resType => ({
                resType: resType,
                price: sellPrice[resType],
                profitMargin: bestCommodities[resType].profitMargin
            }))
            .sort((a, b) => b.profitMargin - a.profitMargin);
        
        if (seriesItems.length === 0) {
            Logger.log("Market", "  暂无有利润的商品");
        } else {
            seriesItems.forEach((item, index) => {
                Logger.log("Market", `  ${index + 1}. ${item.resType.padEnd(15)} - 售价 ${item.price.toFixed(3)} ` +
                          `利润率 ${item.profitMargin.toFixed(1)}%`);
            });
        }
    }
    
    // 显示强制售卖的商品
    let forcedItems = Object.keys(ON_SALE);
    if (forcedItems.length > 0) {
        Logger.log("Market", "\n强制售卖商品:");
        forcedItems.forEach(resType => {
            Logger.log("Market", `  ${resType.padEnd(15)} - 固定售价 ${ON_SALE[resType]}`);
        });
    }
    
    Logger.log("Market", "=".repeat(80));
};

global.StrategyMarket = pro;
