/**
 * Terminal Nodes（游戏更新 2026-12-16）：每个房间新增一个中立 StructureTerminalNode；
 * 非相邻房间的 `terminal.send` / `Game.market.deal` 需要一条活跃节点链，断开时引擎
 * 返回 ERR_NO_PATH；`getRoomLinearDistance` 的 continuous 参数废弃，终端运费不再
 * 按世界边缘环绕。
 *
 * 本测试锁住适配：
 *   ① Utils.terminalLinked：委托 Game.map.hasTerminalConnection，按 tick 缓存，
 *      缺 API 的旧引擎/私服视为连通；
 *   ② freightBudget 断链返回 0（让上层继续找下一个可达目标）；
 *   ③ terminal.send 包装：断链目标直接返回 ERR_NO_PATH，不调用原生 send；
 *   ④ 市场 buySome 跳过断链订单（含「去掉过滤就会选中断链单」的负对照）；
 *   ⑤ 塔维护表跳过中立 terminalNode，但道路/容器（my 同样是 null）照常维护。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = rel => fs.readFileSync(path.join(root, rel), "utf8");
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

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

// ── ① Utils.terminalLinked ────────────────────────────────────────────────
const utilsSource = read("modules/utils.js");

{
    const ctx = { console };
    ctx.global = ctx;
    vm.createContext(ctx);
    vm.runInContext(utilsSource, ctx);

    let calls = 0;
    const linked = (a, b) => !(a === "W1N1" && b === "W2N2") && a !== b;
    ctx.Game = { time: 100, map: { hasTerminalConnection: (a, b) => { calls++; return linked(a, b); } } };

    assert.equal(ctx.Utils.terminalLinked("W1N1", "W1N2"), true, "相邻房始终连通");
    assert.equal(ctx.Utils.terminalLinked("W1N1", "W2N2"), false, "断链对返回 false");
    const afterFirst = calls;
    assert.equal(ctx.Utils.terminalLinked("W2N2", "W1N1"), false, "同一 tick 反向查询命中缓存");
    assert.equal(ctx.Utils.terminalLinked("W1N1", "W2N2"), false, "同一 tick 重复查询命中缓存");
    assert.equal(calls, afterFirst, "连通性整 tick 固定：同 tick 不应重复调用引擎 API");
    ctx.Game.time = 101;
    ctx.Utils.terminalLinked("W1N1", "W2N2");
    assert.equal(calls, afterFirst + 1, "下一 tick 必须重新查询");
    assert.equal(ctx.Utils.terminalLinked("W1N1", undefined), false, "缺房间名按不连通处理");
    assert.equal(ctx.Utils.terminalLinked("", "W1N2"), false, "空房间名按不连通处理");

    // 旧引擎 / 私服：没有 hasTerminalConnection 时视为全连通
    ctx.Game = { time: 100, map: { getRoomLinearDistance: () => 10 } };
    assert.equal(ctx.Utils.terminalLinked("W1N1", "W2N2"), true, "缺 API 的旧环境必须保持旧行为");
}

// ── ② freightBudget 断链返回 0 ────────────────────────────────────────────
{
    const raw = read("modules/strategy_resourceBalance.js");
    const m = raw.match(/    freightBudget\(fromRoom, toRoomName, resType, amount\) \{[\s\S]*?\n    \},/);
    assert.ok(m, "freightBudget 必须存在");
    const load = connection => {
        const ctx = {
            console,
            Game: { time: 1000, market: { calcTransactionCost: (amount) => Math.ceil(amount * 0.1) } },
            RESOURCE_ENERGY: "energy",
            FREIGHT_ENERGY_FLOOR: 2000,
            Utils: { terminalLinked: connection },
        };
        ctx.global = ctx;
        vm.runInNewContext("var pro = {\n" + m[0] + "\n};", ctx, { filename: "freightBudget.js" });
        return ctx;
    };
    const fromRoom = { name: "W33N55", terminal: { store: { energy: 5000 } } };

    const open = load(() => true);
    assert.equal(open.pro.freightBudget(fromRoom, "E59S38", "OH", 3000), 3000,
        "连通时按运费预算正常放行");
    const cut = load((a, b) => !(a === "W33N55" && b === "E59S38"));
    assert.equal(cut.pro.freightBudget(fromRoom, "E59S38", "OH", 3000), 0,
        "断链目标预算为 0，调用方会跳过并尝试下一个目标");
    assert.equal(cut.pro.freightBudget(fromRoom, "W32N56", "OH", 3000), 3000,
        "同一房间对可达目标不受影响");
}

// ── ③ terminal.send 包装的断链闸 ──────────────────────────────────────────
{
    const source = read("modules/prototype_store.js");

    function makeCtx(linked) {
        const ctx = {
            console: { log() {} },
            OK: 0, ERR_TIRED: -4, ERR_NO_PATH: -2,
            RESOURCE_ENERGY: "energy", CREEP_LIFE_TIME: 1500,
            Utils: { terminalLinked: linked },
        };
        ctx.StructureTerminal = function StructureTerminal() {};
        ctx.StructureTerminal.prototype.send = function (res, amount, room, desc) {
            this.nativeCalls = (this.nativeCalls || 0) + 1;
            this.lastSend = [res, amount, room, desc];
            return ctx.OK;
        };
        ctx.Store = function Store() {};
        ctx.Store.prototype.getFreeCapacity = () => 0;
        ctx.Store.prototype.getCapacity = () => 0;
        ctx.global = ctx;
        vm.createContext(ctx);
        vm.runInContext(source, ctx, { filename: "prototype_store.js" });
        vm.runInContext(source, ctx, { filename: "prototype_store.js (reload)" });
        return ctx;
    }

    const ctx = makeCtx((a, b) => !(a === "W1N1" && b === "W9N9"));
    const terminal = new ctx.StructureTerminal();
    terminal.pos = { roomName: "W1N1" };

    assert.equal(terminal.send("U", 100, "W9N9"), ctx.ERR_NO_PATH,
        "断链目标必须返回 ERR_NO_PATH（与引擎同口径）");
    assert.equal(terminal.nativeCalls || 0, 0, "断链时不得调用原生 send");
    assert.ok(!terminal._send, "失败发送不占用本 tick 的唯一发送位");

    assert.equal(terminal.send("U", 100, "W1N2"), ctx.OK, "同 tick 的可达目标仍可发送");
    assert.deepEqual(terminal.lastSend, ["U", 100, "W1N2", undefined], "可达目标真正走到原生 send");
    assert.equal(terminal.nativeCalls, 1);
    assert.equal(terminal.send("U", 100, "W1N2"), ctx.ERR_TIRED, "原有 _send 幂等语义不变");

    // 旧环境（没有 Utils / 没有连通性 API）：放行，不改变原行为
    const legacy = makeCtx(null);
    const legacyTerminal = new legacy.StructureTerminal();
    legacyTerminal.pos = { roomName: "W1N1" };
    assert.equal(legacyTerminal.send("U", 100, "W9N9"), legacy.OK, "缺 API 时不做拦截");
}

// ── ④ 市场选单跳过断链订单（buySome 行为 + 负对照）──────────────────────────
{
    const marketSource = read("modules/strategy_market.js");
    const helper = marketSource.match(/function marketTerminalLinked\(roomName, otherRoomName\) \{[\s\S]*?\n\}/);
    assert.ok(helper, "marketTerminalLinked 必须是可提取的顶层函数");
    const buySome = extractMethod(marketSource, "    buySome(room, resType, maxPrice, maxCnt = 10000) {");

    function runMarket(methodSource, reachable) {
        const deals = [];
        const ctx = {
            Game: {
                time: 500,
                market: {
                    dealed: {},
                    deal: (id, amount, room) => { deals.push([id, amount, room]); return 0; },
                    calcTransactionCost: () => 0,
                },
            },
            RESOURCE_ENERGY: "energy",
            ORDER_SELL: "sell",
            OK: 0,
            Logger: { log() {} },
            StrategyMarketPrice: { getResTypeHistory: () => 1 },
            Utils: { terminalLinked: reachable },
        };
        ctx.global = ctx;
        vm.createContext(ctx);
        vm.runInContext(`${helper[0]}
            var pro = {
                getAllOrdersCacheList: () => [
                    {id: "cut", roomName: "W1N1", amount: 2000, price: 1},
                    {id: "live", roomName: "W2N2", amount: 2000, price: 1.05},
                ],
                ${methodSource},
            };
            this.pro = pro;
        `, ctx, { filename: "strategy_market.buySome.vm.js" });
        const room = { name: "W3N3" };
        const result = ctx.pro.buySome(room, "U", 5, 2000);
        return { deals, result };
    }

    const reachable = (a, b) => !(a === "W3N3" && b === "W1N1");
    const ok = runMarket(buySome, reachable);
    assert.deepEqual(ok.deals, [["live", 2000, "W3N3"]],
        "最便宜的断链卖单必须跳过，成交下一档可达订单");

    const onlyCut = runMarket(buySome, () => false);
    assert.deepEqual(onlyCut.deals, [], "所有卖单都断链时不得成交");
    assert.ok(!onlyCut.result, "全部断链时 buySome 返回假值，由调用方挂买单");

    // 负对照：去掉断链过滤的旧实现会选中更便宜的断链订单
    const legacy = buySome.replace(/\n\s*if \(!marketTerminalLinked\(room\.name, order\.roomName\)\) continue;/, "");
    assert.notEqual(legacy, buySome, "负对照必须真的去掉了过滤行");
    const bad = runMarket(legacy, reachable);
    assert.deepEqual(bad.deals, [["cut", 2000, "W3N3"]],
        "负对照：没有过滤时引擎会收到 ERR_NO_PATH 的断链 deal");

    // 源码 pin：其余 deal 选单点也必须过滤
    const plain = strip(marketSource);
    assert.ok((plain.match(/marketTerminalLinked\(/g) || []).length >= 6,
        "买/卖/工厂报价/诊断买单都要接连通性过滤");
    assert.ok(/for \(let order of buyList\) \{[\s\S]{0,260}continue;/.test(plain)
        && /for \(let order of buyList\) \{[\s\S]{0,260}marketTerminalLinked\(room\.name, order\.roomName\)/.test(plain),
        "商品卖单选单循环必须跳过断链订单");
    assert.ok(plain.includes("&& marketTerminalLinked(room.name,o.roomName))"),
        "factoryQuote 的「可成交买单」必须只看可达订单");
}

// ── ⑤ 塔维护表排除中立 terminalNode，保留道路/容器 ──────────────────────────
{
    const towerSource = read("modules/station_tower.js");
    const update = extractMethod(towerSource, "    update (room) {");

    function runUpdate(methodSource) {
        const ctx = {
            console,
            STRUCTURE_WALL: "constructedWall", STRUCTURE_RAMPART: "rampart", STRUCTURE_ROAD: "road",
            Utils: { decodePosArray: () => [] },
        };
        ctx.global = ctx;
        vm.createContext(ctx);
        vm.runInContext(`var pro = {
                lastUpdateMap: {}, needRepairsRoomMap: {}, towerRepairMap: {},
                ${methodSource}
            };
            this.pro = pro;`, ctx, { filename: "station_tower.update.vm.js" });
        const structures = [
            { id: "node", structureType: "terminalNode", my: null, hits: 1_000_000, hitsMax: 2_000_000, pos: { x: 5, y: 5 } },
            { id: "box", structureType: "container", my: null, hits: 100, hitsMax: 1000, pos: { x: 6, y: 6 } },
            { id: "road", structureType: "road", my: null, hits: 100, hitsMax: 5000, pos: { x: 7, y: 7 } },
            { id: "wall", structureType: "constructedWall", my: null, hits: 100, hitsMax: 1000, pos: { x: 8, y: 8 } },
            { id: "spawn", structureType: "spawn", my: true, hits: 5000, hitsMax: 10000, pos: { x: 9, y: 9 } },
        ];
        const room = { name: "E56S29", memory: {}, getStructures: () => structures };
        ctx.pro.update(room);
        return ctx.pro.needRepairsRoomMap[room.name];
    }

    const ids = runUpdate(update);
    assert.ok(!ids.includes("node"), "被敌人打伤的 terminalNode 不能进塔维护表（不可修理）");
    assert.ok(ids.includes("box") && ids.includes("road") && ids.includes("spawn"),
        "容器/道路/自有建筑的维护不受影响（它们的 my 也可能为 null）");
    assert.ok(!ids.includes("wall"), "墙仍按原规则跳过");

    const legacyUpdate = update.replace(/\n\s*\/\/[^\n]*\n\s*if \(e\.structureType == "terminalNode"\) continue;/, "");
    assert.notEqual(legacyUpdate, update, "负对照必须真的去掉了 terminalNode 过滤行");
    const legacyIds = runUpdate(legacyUpdate);
    assert.ok(legacyIds.includes("node"), "负对照：没有过滤时受伤的节点会占掉一个塔维护位");
}

// ── ⑥ 已废弃的 continuous 距离参数必须清理干净 ───────────────────────────────
{
    for (const file of [
        "modules/strategy_resourceBalance.js",
        "modules/strategy_GCLRoom.js",
        "modules/station_hive.js",
        "modules/war_teamControl.js",
    ]) {
        const code = strip(read(file));
        assert.ok(!/getRoomLinearDistance\([^)]*,\s*(?:true|false)\s*\)/.test(code),
            `${file} 不得再传已废弃的 continuous 参数（12-16 后终端运费不环绕）`);
    }
    const rb = strip(read("modules/strategy_resourceBalance.js"));
    assert.ok(rb.includes("!Utils.terminalLinked(room.name, name)"),
        "终端撤离的安全目标必须过滤断链房间");
    const gcl = strip(read("modules/strategy_GCLRoom.js"));
    assert.ok(gcl.includes("Utils.terminalLinked(room.name,e.name)"),
        "GCL 房调拨目标必须过滤断链房间");
}

console.log("terminal node connectivity checks passed");
