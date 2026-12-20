const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// ── 1) strategy_resourceBalance: fortress emergency boosts & seed energy ──
{
    const src = fs.readFileSync(path.join(__dirname, "../modules/strategy_resourceBalance.js"), "utf8");
    const constStart = src.indexOf("const EMERGENCY_DEFENSE_BOOSTS =");
    const constEnd = src.indexOf("let STORAGE_MIN_CAP_CNT");
    const fnStart = src.indexOf("    balanceWithOtherRoom(room) {");
    const fnEnd = src.indexOf("            let sendAble = {}", fnStart);
    assert.ok(constStart > 0 && constEnd > constStart && fnStart > 0 && fnEnd > fnStart);
    const snippet = `
${src.slice(constStart, constEnd)}
const pro = {
    resRoomBalanceCache: {},
    processRoom() {},
    powerPriorityProcess() {},
    freightBudget(room, to, res, amt) { return Math.min(amt, 5000); },
    ${src.slice(fnStart, fnEnd)}
        }
    }
};
pro.balanceWithOtherRoom(sender);
`;

    function runCase({linked = true, senderBoosts = {}, targetBoosts = {}, targetEnergy = 0, targetTmEnergy = 0, senderTmEnergy = 25000, active = true}) {
        const sent = [];
        const makeStore = (obj, free = 200000) => ({...obj, getFreeCapacity: () => free});
        const sender = {
            name: "E51S29",
            my: true,
            hashCode: () => 0,
            memory: {},
            terminal: {
                my: true, cooldown: 0, _send: false,
                store: makeStore({energy: senderTmEnergy, ...senderBoosts}),
                send(res, amt, to) { sent.push([res, amt, to]); return 0; },
            },
            storage: {store: makeStore({})},
        };
        const target = {
            name: "W31N51",
            my: true,
            hashCode: () => 1,
            memory: {meleeDefense: {enabled: true}},
            terminal: {
                my: true, cooldown: 0, isActive: () => active,
                store: makeStore({energy: targetTmEnergy, ...targetBoosts}),
            },
            storage: {store: makeStore({energy: Math.max(0, targetEnergy - targetTmEnergy)})},
        };
        const ctx = vm.createContext({
            Game: {time: 100, map: {getRoomLinearDistance: () => 10}},
            OK: 0,
            RESOURCE_ENERGY: "energy",
            ManagerRooms: {getNormalRoom: () => [sender, target]},
            StationCarry: {roomMassStoreCnt: (r, res) => (r.terminal.store[res] || 0) + (r.storage.store[res] || 0)},
            Utils: {terminalLinked: () => linked},
            Logger: {log() {}},
            sender,
        });
        vm.runInContext(snippet, ctx);
        return {sent, sender, ctx};
    }

    // Disconnected fortress receives nothing
    assert.deepEqual(
        runCase({linked: false, senderBoosts: {XUH2O: 5000}}).sent,
        [],
        "disconnected fortress must not be sent boosts or energy"
    );

    // Connected sender with < 9000 XUH2O still sends needed 2220 (keeps >= 900)
    const r1 = runCase({senderBoosts: {XUH2O: 2500}});
    assert.deepEqual(r1.sent, [["XUH2O", 1600, "W31N51"]], "should send spare above 900 buffer");
    assert.equal(r1.ctx.sender.terminal._send, true);

    // Inactive target terminal skipped
    assert.deepEqual(
        runCase({active: false, senderBoosts: {XUH2O: 5000}}).sent,
        [],
        "inactive fortress terminal must be skipped"
    );

    // When boosts already satisfied, empty fortress terminal gets 5000 seed energy
    const r2 = runCase({
        senderBoosts: {},
        targetBoosts: {XGHO2: 180, XUH2O: 2220, XZHO2: 600},
        targetEnergy: 2600,
        targetTmEnergy: 0,
        senderTmEnergy: 25000,
    });
    assert.deepEqual(r2.sent, [["energy", 5000, "W31N51"]], "should send seed energy for market.deal");
}

// ── 2) strategy_market: fortress target 300k + direct deal ──
{
    const src = fs.readFileSync(path.join(__dirname, "../modules/strategy_market.js"), "utf8");
    const helpers = src.slice(src.indexOf("function isTerminalMarketOrder"), src.indexOf("function mineralSellReserve"));
    const start = src.indexOf("    autoBuyLowRclEnergy() {");
    const end = src.indexOf("\n    },", start);
    const code = `${helpers}\n({${src.slice(start, end + 6)}}).autoBuyLowRclEnergy()`;

    const deals = [], creates = [], orders = {};
    const room = {
        my: true, name: "W31N51", level: 7,
        memory: {meleeDefense: {enabled: true}},
        controller: {progress: 100, progressTotal: 100},
        terminal: {
            my: true, cooldown: 0, isActive: () => true,
            store: {energy: 5000, getFreeCapacity: () => 295000},
        },
        storage: {store: {energy: 55000}}, // 60k total (above 50k, no existing order)
    };
    const sellOrders = [
        {id: "dust", type: "sell", resourceType: "energy", roomName: "W32N53", amount: 500, price: 10},
        {id: "unlinked", type: "sell", resourceType: "energy", roomName: "E99S99", amount: 20000, price: 20},
        {id: "tooExpensive", type: "sell", resourceType: "energy", roomName: "W32N52", amount: 20000, price: 500},
        {id: "highFreight", type: "sell", resourceType: "energy", roomName: "W90N90", amount: 20000, price: 40},
        {id: "good", type: "sell", resourceType: "energy", roomName: "W32N53", amount: 20000, price: 52},
    ];
    const ctx = vm.createContext({
        Game: {
            market: {
                credits: 9e10, orders,
                calcTransactionCost(amt, a, b) { return b === "W90N90" ? amt * 2 : Math.floor(amt * 0.1); },
                deal(id, amt, roomName) { deals.push([id, amt, roomName]); return 0; },
                createOrder(o) { creates.push([o.price, o.totalAmount]); orders.self = {...o, id: "self", remainingAmount: o.totalAmount}; },
                changeOrderPrice() {}, extendOrder() {}, cancelOrder() {},
            },
        },
        OK: 0,
        Utils: {terminalLinked: (a, b) => b !== "E99S99"},
        ManagerRooms: {getNormalRoom: () => [room]},
        StationCarry: {roomMassStoreCnt: r => r.terminal.store.energy + r.storage.store.energy},
        StrategyMarket: {getAllOrdersCacheList: (_, side) => side === "sell" ? sellOrders : []},
        StrategyMarketPrice: {getResTypeHistory: () => 50},
        RESOURCE_ENERGY: "energy", ORDER_BUY: "buy", ORDER_SELL: "sell",
        _: {values: Object.values},
    });
    vm.runInContext(code, ctx);
    assert.deepEqual(deals, [["good", 20000, "W31N51"]], "should skip dust/unlinked/expensive/high-freight and deal good order");
    assert.equal(creates.length, 1, "fortress above 50k with no order should still open a buy order toward 300k");
    assert.equal(creates[0][1], 300000 - (60000 + 20000 - 2000), "order size accounts for net received energy after tx cost");
}

console.log("fortress terminal recovery checks passed");
