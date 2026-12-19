/**
 * 用户 2026-12-17 能量调度政策：
 *   能量过多 → 增加消耗（RCL8 多修墙 / 非满级多 upgrade）；
 *   满级且墙满 → 富余能量 terminal.send 给需要能量的房间（离得近 + 比市场便宜才发）
 *   或直接卖给出价最高的买单；买卖更划算就交给市场（比价算清楚）。
 *
 * 同时锁住之前的现场问题：`isEnergyAbundant()` 被 safeRecovery 的重建房（W31N51 能量 0）
 * 与还没起 terminal 的低级房（E51S9 33k）拉成 min<40k，shard2 长期 abundant=false。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = rel => fs.readFileSync(path.join(root, rel), "utf8");

function extractMethod(text, header) {
    const start = text.indexOf(header);
    assert.ok(start >= 0, "missing " + header);
    const open = text.indexOf("{", start);
    let depth = 0;
    for (let i = open; i < text.length; i++) {
        if (text[i] === "{") depth++;
        else if (text[i] === "}" && --depth === 0) return text.slice(start, i + 1);
    }
    throw new Error("unterminated " + header);
}

// ── ① isEnergyAbundant：排除 safeRecovery 房与无 terminal 的低级房 ────────────
{
    const hiveSrc = read("modules/station_hive.js").replace(/\r\n/g, "\n");
    const method = extractMethod(hiveSrc, "    isEnergyAbundant() {");

    function run(source) {
        const ctx = { Game: { time: 500 }, Memory: {}, RESOURCE_ENERGY: "energy" };
        ctx.global = ctx;
        vm.createContext(ctx);
        vm.runInContext("var pro = {\n" + source + "\n}; this.pro = pro;", ctx);
        const mk = (name, storageEnergy, { terminal = true, recovery = false } = {}) => ({
            name, controller: { my: true },
            memory: recovery ? { safeRecovery: true } : {},
            storage: { store: { energy: storageEnergy } },
            terminal: terminal ? { my: true, store: { energy: 40000 } } : undefined,
        });
        ctx.Game.rooms = {
            A: mk("A", 200000), B: mk("B", 200000),
            W31N51: mk("W31N51", 0, { recovery: true }),   // 重建房：能量 0
            E51S9: mk("E51S9", 0, { terminal: false }),    // RCL4：没有 terminal
        };
        return ctx.pro.isEnergyAbundant();
    }

    assert.equal(run(method), true,
        "重建房（safeRecovery）和无 terminal 的低级房不得拖垮全片能量充裕判定");

    // 负对照：旧过滤（只看 controller.my）会被 W31N51 的 0 能量拉成 false
    const legacy = method
        .replace(/\n\s*\/\/[^\n]*\n\s*\.filter\(r => r\.controller && r\.controller\.my\n\s*&& r\.terminal && r\.terminal\.my && !\(r\.memory && r\.memory\.safeRecovery\)\);/,
            "\n            .filter(r => r.controller && r.controller.my);");
    assert.notEqual(legacy, method, "负对照必须真的还原了旧过滤");
    assert.equal(run(legacy), false, "负对照：旧过滤下 W31N51=0 会让 abundant 恒 false");
}

// ── ② RCL<8 多 upgrader：storage 能量充足时收紧除数 ──────────────────────────
{
    const raw = read("modules/station_upgrade.js").replace(/\r\n/g, "\n");
    const COST = { tough: 10, work: 100, carry: 50, move: 50, attack: 80, ranged_attack: 150, heal: 250, claim: 600 };
    const ctx = {
        console,
        Memory: { rooms: {}, controllerSignAssignments: {} },
        Game: { time: 100000, rooms: {}, cpu: { bucket: 10000 }, shard: { name: "shard2" }, getObjectById: id => (id ? { id } : null) },
        Creep: { prototype: {} }, Room: { prototype: {} },
        TOUGH: "tough", WORK: "work", CARRY: "carry", MOVE: "move",
        ATTACK: "attack", RANGED_ATTACK: "ranged_attack", HEAL: "heal", CLAIM: "claim",
        BODYPART_COST: COST,
        STRUCTURE_CONTAINER: "container", STRUCTURE_LINK: "link",
        STRUCTURE_CONTROLLER: "controller", STRUCTURE_STORAGE: "storage",
        STRUCTURE_TERMINAL: "terminal", STRUCTURE_SPAWN: "spawn",
        STRUCTURE_EXTENSION: "extension", STRUCTURE_RAMPART: "rampart", STRUCTURE_ROAD: "road",
        TERRAIN_MASK_WALL: 1, LOOK_STRUCTURES: "structure",
        OBSTACLE_OBJECT_TYPES: ["spawn", "extension", "road"],
        FIND_MY_CREEPS: 1, OK: 0, WHO_AM_I: "an_w", MAX_GCL: 150,
        RESOURCE_ENERGY: "energy",
        ManagerCreeps: {
            calcBodyPart(set) {
                const out = [];
                Object.keys(set).forEach(type => { for (let i = 0; i < set[type]; i++) out.push(type); });
                return out;
            },
        },
        ManagerRooms: {},
        HelperError: { catchError: fn => fn() },
        Utils: { getBodyEnergyNeed: body => body.reduce((a, p) => a + (COST[p] || 0), 0) },
        UtilsTask: { task: (obj, taskName, regFun, ops) => Object.assign({ taskName, id: obj && obj.id, regFun }, ops || {}) },
        StationHive: {
            trySpawn(room, targetRoomName, body, role) {
                const cost = body.reduce((a, p) => a + (COST[p] || 0), 0);
                attempts.push({ role, body, cost });
                return cost <= room.energyAvailable ? "creep" : undefined;
            },
            HiveNeedToFill: room => room.energyAvailable < room.energyCapacityAvailable,
        },
        StationLab: { boostAbleLevel() { return -1; } },
        StationCarry: { stationName: "stationCarry" },
        StationDefense: { civilianSpawnPaused: () => false, minUpgraderCount: () => 0 },
        StationUpgrade: null,
    };
    const attempts = [];
    ctx.global = ctx;
    vm.runInNewContext(raw, ctx, { filename: "station_upgrade.js" });
    const S = ctx.global.StationUpgrade;
    assert.ok(S, "StationUpgrade 必须已注册");
    const mkRoom = ({ level = 7, cap = 5600, avail = 5600, storageEnergy = 100000, upgraders = 0 }) => {
        const creepList = Array.from({ length: upgraders }, (_, i) => ({ id: "c" + i, memory: { role: "upgrader" }, ticksToLive: 900 }));
        return {
            name: "E41S19", my: true, level,
            energyAvailable: avail, energyCapacityAvailable: cap,
            storage: { id: "stor", store: { energy: storageEnergy } },
            terminal: { id: "term", my: true, store: { energy: 50000 } },
            extension: Array.from({ length: 20 }, (_, i) => ({ id: "e" + i })),
            controller: { id: "ctl", progress: 4534601, progressTotal: 10935000, ticksToDowngrade: 150000 },
            memory: { stationUpgrade: { creeps: [], container: "cont", link: "lnk" } },
            getEnergyCapacityAvailable() { return cap; },
            getEnergyAvailable() { return avail; },
            creeps(role) { return role === "upgrader" ? creepList : []; },
            flags() { const a = []; a.head = () => undefined; return a; },
        };
    };

    // 85k 盈余 / 旧除数 3 万 = 2.83 ≤ 3 只 → 旧规则不再补；新除数 2 万 = 4.25 > 3 → 补编
    attempts.length = 0;
    S.spawnUpgrader(mkRoom({ storageEnergy: 120000, upgraders: 3 }));
    assert.equal(attempts.length, 1, "storage 12 万（≥8 万档）：按 2 万盈余 1 只，应补到第 4 只 upgrader");

    // RCL<8 硬上限 4 只：能量再多也不再补 upgrader
    attempts.length = 0;
    S.spawnUpgrader(mkRoom({ storageEnergy: 160000, upgraders: 7 }));
    assert.equal(attempts.length, 0, "storage 16 万也不允许超过 4 只 upgrader");
    attempts.length = 0;
    S.spawnUpgrader(mkRoom({ storageEnergy: 160000, upgraders: 4 }));
    assert.equal(attempts.length, 0, "4 只 upgrader 已到 RCL<8 硬上限");
    attempts.length = 0;
    S.spawnUpgrader(mkRoom({ storageEnergy: 300000, upgraders: 3 }));
    assert.equal(attempts.length, 1, "能量再多也只补到第 4 只 upgrader");

    // 低能量房维持原口径（除数 3 万）：60k → (60-35)/30=0.83 ≤ 1 只已有 → 不再补
    attempts.length = 0;
    S.spawnUpgrader(mkRoom({ storageEnergy: 60000, upgraders: 1 }));
    assert.equal(attempts.length, 0, "storage 6 万仍按 3 万除数，不因政策无脑加人");

    // 源码 pin：三档除数都在
    assert.ok(raw.includes("storageEnergy >= 150000 ? 15000 : storageEnergy >= 80000 ? 20000 : 30000"),
        "upgrader 除数必须按 storage 能量分档（1.5 万 / 2 万 / 3 万）");
    assert.ok(raw.includes("MAX_UPGRADERS_LOW_RCL = 4") && raw.includes("demoteExcessUpgraders"),
        "RCL<8 upgrader 必须有 4 只硬上限和超编转 worker 逻辑");
}

// ── ③ resourceBalance 能量比价 / 富余 / 售卖（VM 提取真实方法）──────────────
{
    const rbSrc = read("modules/strategy_resourceBalance.js").replace(/\r\n/g, "\n");
    const headers = [
        "    txUnitCost(fromRoomName, toRoomName) {",
        "    energyValuePrice() {",
        "    wallsFull(room) {",
        "    energySurplus(room) {",
        "    energyMarketSpread(fromRoomName, toRoomName) {",
        "    energySendWorthIt(fromRoomName, toRoomName, amount) {",
        "    sellSurplusEnergy(room) {",
        "    roomRequireInit(room) {",
        "    roomRequireCal(room, resType, cnt) {",
        "    roomRequireCnt(room, resType) {",
        "    processRoom(room) {",
    ];
    const methods = headers.map(h => extractMethod(rbSrc, h)).join(",\n");

    const UNITS = { "A>B": 0.29, "B>A": 0.29, "A>FAR": 0.6, "FAR>A": 0.6, "A>NEAR": 0.1, "NEAR>A": 0.1, "B>NEAR": 0.05 };
    const unitOf = (a, b) => UNITS[a + ">" + b] ?? 0.5;

    function makeCtx({ orders = null, price = 70, defense = null } = {}) {
        const calls = { deal: [], tx: 0, market: 0 };
        const ctx = {
            console,
            Game: {
                time: 40,
                market: {
                    orders: {},
                    calcTransactionCost: (amount, a, b) => { calls.tx++; return Math.ceil(amount * unitOf(a, b)); },
                    deal: (...args) => { calls.deal.push(args); return 0; },
                },
            },
            RESOURCE_ENERGY: "energy", ORDER_BUY: "buy", ORDER_SELL: "sell", OK: 0,
            Logger: { log() {} },
            _: { keys: Object.keys },
            RES_BALANCE_ROOM: { energy: 50000, U: 3000 },
            ENERGY_UPGRADE_TARGET: 200000, ENERGY_SURPLUS_KEEP: 150000,
            ENERGY_TRANSFER_MAX_FRAC: 0.5, ENERGY_SELL_NET_FLOOR: 0.5,
            ENERGY_SURPLUS_MIN_SEND: 5000, FREIGHT_ENERGY_FLOOR: 2000,
            StationCarry: {
                roomMassStoreCnt: (room, k) => ((room.storage && room.storage.store[k]) || 0)
                    + ((room.terminal && room.terminal.store[k]) || 0),
            },
            StationDefense: defense,
            StrategyMarketPrice: { getResTypeHistory: () => price },
            StrategyMarket: orders ? {
                getAllOrdersCacheList: (res, type) => { calls.market++; return orders[res + ":" + type] || []; },
            } : undefined,
        };
        ctx.global = ctx;
        vm.createContext(ctx);
        vm.runInContext(`var pro = {
            roomRequire: {},
            ${methods}
        }; this.pro = pro;`, ctx, { filename: "strategy_resourceBalance.energy.vm.js" });
        return { ctx, pro: ctx.pro, calls };
    }

    // txUnitCost：按房间对缓存
    {
        const { pro, calls } = makeCtx();
        assert.ok(Math.abs(pro.txUnitCost("A", "B") - 0.29) < 1e-9);
        pro.txUnitCost("A", "B");
        assert.equal(calls.tx, 1, "同房间对第二次必须命中缓存（与 freightBudget 共用缓存）");
    }

    // energyMarketSpread / energySendWorthIt：用现场量级数字
    //   卖价：85.29 买单价，距 A 头 0.373 → 净 59.2；买价：51.61 卖单价 + 距 B 0.84 运费 → 110.4
    {
        const orders = {
            "energy:buy": [{ id: "bid1", roomName: "BID", amount: 15566, price: 85.29 }],
            "energy:sell": [{ id: "ask1", roomName: "ASK", amount: 10000, price: 51.61 }],
        };
        const { pro, ctx: c } = makeCtx({ orders });
        // 自定义单位：A→BID 0.373；B→ASK 0.84
        c.Game.market.calcTransactionCost = (amount, a, b) => Math.ceil(amount * ({
            "A>BID": 0.373, "A>ASK": 0.4, "B>BID": 0.2, "B>ASK": 0.84, "A>B": 0.29, "B>B": 0,
        }[a + ">" + b] ?? 0.5));
        // calcTransactionCost(100) 向上取整：0.373 → 0.38、0.84 → 0.84
        const spread = pro.energyMarketSpread("A", "B");
        assert.ok(Math.abs(spread - ((51.61 + 0.84 * 70) - (85.29 - 0.38 * 70))) < 1e-6,
            "价差 = (要价 + 运费×P) − (出价 − 运费×P)，实际 " + spread);
        assert.equal(pro.energySendWorthIt("A", "B", 25000), true,
            "A→B 运费 0.29×70=20.3 < 价差 ~51.7 → 直送比市场便宜，应发送");
        // 0.6×70=42 < 51.7 但超过 ENERGY_TRANSFER_MAX_FRAC=0.5 → 太远不送
        assert.equal(pro.energySendWorthIt("A", "FAR", 25000), false,
            "运费占比超过 50% 视为太远，不走 terminal.send");
        // 价差很小（市场深度价差只有 10）→ 0.29×70=20.3 > 10 → 市场更划算，不送
        const cheap = makeCtx({ orders: {
            "energy:buy": [{ id: "b", roomName: "BID", amount: 1000, price: 80 }],
            "energy:sell": [{ id: "a", roomName: "ASK", amount: 1000, price: 70 }],
        } });
        cheap.ctx.Game.market.calcTransactionCost = () => 0;
        assert.equal(cheap.pro.energySendWorthIt("A", "B", 25000), false,
            "市场价差小到比运费还低时，让市场去做（买卖更划算就买卖）");
        // 无市场报价可比 → 只受距离上限约束
        const noBook = makeCtx();
        assert.equal(noBook.pro.energySendWorthIt("A", "NEAR", 25000), true, "无报价可比时按距离放行");
    }

    // wallsFull / energySurplus：满级且墙满才有富余
    {
        const defenseOf = wallLeft => ({
            needRepairWallMap: { A: ["w1"] },
            repairWallAffordable: () => true,
            firstWallNeedingRepair: room => (wallLeft ? { id: "w1", hits: 1 } : undefined),
        });
        const room = { name: "A", level: 8, storage: { store: { energy: 450000 } }, terminal: { store: { energy: 50000 } } };
        const full = makeCtx({ defense: defenseOf(false) });
        assert.equal(full.pro.wallsFull(room), true, "没有低于目标的 rampart = 墙满");
        assert.equal(full.pro.energySurplus(room), 350000, "富余 = 总量 − 15 万留存");
        const notFull = makeCtx({ defense: defenseOf(true) });
        assert.equal(notFull.pro.energySurplus(room), 0, "墙未满 → 优先多修墙，不算富余");
        assert.equal(full.pro.energySurplus({ ...room, level: 7 }), 0, "非满级房没有这个富余出口（走 upgrade）");
        assert.equal(makeCtx({ defense: { needRepairWallMap: {}, firstWallNeedingRepair: () => undefined } })
            .pro.wallsFull(room), false, "防御表还没建（没这个房）时不当作墙满");
    }

    // sellSurplusEnergy：净价合格才成交
    {
        const defense = {
            needRepairWallMap: { A: ["w1"] },
            repairWallAffordable: () => true,
            firstWallNeedingRepair: () => undefined,
        };
        const orders = {
            "energy:buy": [
                { id: "far", roomName: "FAR", amount: 50000, price: 85.29 },  // 0.6×70=42 → 净 43.3
                { id: "own", roomName: "A", amount: 1000, price: 99 },
            ],
            "energy:sell": [],
        };
        const makeRoom = () => ({
            name: "A", level: 8, hashCode: () => 0,   // (40+0)%40==0 → 检查窗口
            storage: { store: { energy: 450000 } }, terminal: { store: { energy: 50000 }, cooldown: 0 },
        });
        const { pro, ctx: c, calls } = makeCtx({ orders, defense });
        c.Game.market.orders = { own: {} };   // 自己的买单必须被跳过
        c.Game.market.calcTransactionCost = (amount, a, b) => Math.ceil(amount * (a === "A" && b === "FAR" ? 0.6 : 0.5));
        const sold = pro.sellSurplusEnergy(makeRoom());
        // terminal 50000 能量：留 2000 底火，amount×(1+0.6) ≤ 48000 → 30000
        assert.equal(sold, 30000, "卖单深度/富余/terminal 承受能力三者取小（30000）");
        assert.deepEqual(calls.deal.map(d => [d[0], d[1], d[2]]), [["far", 30000, "A"]], "必须跳过自己的买单，只吃外部净价买单");

        // 负对照：净价低于参考价 50% 不卖
        const low = makeCtx({ orders: { "energy:buy": [{ id: "low", roomName: "FAR", amount: 50000, price: 40 }], "energy:sell": [] }, defense });
        low.ctx.Game.market.calcTransactionCost = () => 60; // 0.6
        assert.equal(low.pro.sellSurplusEnergy(makeRoom()), 0, "净价 40−42 < 0 → 不卖");

        // 本轮已经调拨给需要能量的房间 → 不再卖
        const t = makeCtx({ orders, defense });
        t.ctx.Game.market.calcTransactionCost = (amount, a, b) => Math.ceil(amount * (a === "A" && b === "FAR" ? 0.6 : 0.5));
        const room = makeRoom();
        room._energyTransferTick = t.ctx.Game.time;
        assert.equal(t.pro.sellSurplusEnergy(room), 0, "同 tick 已经 send 调拨就不卖");
    }

    // processRoom：非满级房能量目标提到 20 万
    {
        const { pro } = makeCtx();
        const mk = (level, se, te) => ({
            name: "R" + level, level,
            storage: { store: { energy: se } },
            terminal: { store: { energy: te } },
        });
        const young = mk(7, 85000, 50000);
        pro.processRoom(young);
        assert.equal(pro.roomRequireCnt(young, "energy"), 65000,
            "非满级房目标 20 万：8.5 万 + 5 万 → 还要 6.5 万");
        const max = mk(8, 85000, 50000);
        pro.processRoom(max);
        assert.equal(pro.roomRequireCnt(max, "energy"), 0,
            "满级房仍按 10 万平衡线，13.5 万已够");
        const rich = mk(7, 200000, 50000);
        pro.processRoom(rich);
        assert.equal(pro.roomRequireCnt(rich, "energy"), 0, "达到 20 万目标后不再要能量");
    }

    // 源码 pin：调用点接线
    assert.ok(rbSrc.includes("pro.energySendWorthIt(room.name, targetRoom.name, amount)"),
        "balanceWithOtherRoom 送能量前必须比价");
    assert.ok(rbSrc.includes("if (resType == RESOURCE_ENERGY) room._energyTransferTick = Game.time;"),
        "能量调拨成功要标记本轮已 send（避免同 tick 又卖）");
    assert.ok(extractMethod(rbSrc, "    balance(room) {").includes("pro.sellSurplusEnergy(room)"),
        "balance(room) 必须调用 sellSurplusEnergy");
    assert.ok(rbSrc.includes("if (resType == RESOURCE_ENERGY) continue; // 能量走下面的专用规则"),
        "能量调拨走专用 sendAble 规则（不要求 terminal ≥50000）");
}

console.log("energy allocation policy checks passed");
