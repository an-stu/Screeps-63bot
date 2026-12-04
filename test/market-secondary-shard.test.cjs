/**
 * 全量市场（用户 2026-12-04「参与全量」）：shard2 不再走「本地矿物」轻量档，
 * 与 shard3 跑同一套买卖/暂停逻辑 —— 本文件锁住这一点：
 *   ① 源码层：autoBuyMineral / autoSellMineral / pauseCommodityBuys /
 *      房间采购循环里都不得再有 `Game.shard.name !== "shard3"` 的分片闸；
 *      本地轻量档（autoBuyLocalMineral / autoSellLocalMineral /
 *      tryLocalMineralDeal）整体删除。
 *   ② 行为层：shard2 的低能量暂停采购会撤掉非 energy 的房间买单，
 *      energy 买单 / 卖单 / 账号级订单（cpuUnlock 等无 roomName 的）不动。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../modules/strategy_market.js"), "utf8");
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

// ① 源码层：全量，无分片闸
{
    const code = strip(source);
    assert.ok(!/Game\.shard\.name !== "shard3"/.test(code), "市场模块不得再按分片分流");
    assert.ok(!/autoBuyLocalMineral|autoSellLocalMineral|tryLocalMineralDeal/.test(code),
        "本地矿物轻量档必须删除（已被全量逻辑取代）");
    const fn = name => {
        const m = code.match(new RegExp("\\n {4}" + name + "\\([^\\n]*\\) \\{[\\s\\S]*?\\n {4}\\},"));
        assert.ok(m, name + " 必须存在");
        return m[0];
    };
    assert.ok(!/shard3/.test(fn("autoBuyMineral")), "autoBuyMineral 全分片同逻辑");
    assert.ok(!/shard3/.test(fn("autoSellMineral")), "autoSellMineral 全分片同逻辑");
    assert.ok(!/shard3/.test(fn("pauseCommodityBuys")), "低能量暂停在 shard2 也生效");
}

// ② 行为层：shard2 的低能量暂停撤非 energy 房间买单，保留 energy/卖单/账号订单
{
    const method = source.match(/\n {4}pauseCommodityBuys\(\) \{[\s\S]*?\n {4}\},/);
    const paused = source.match(/\n {4}commodityBuysPaused\(\) \{[\s\S]*?\n {4}\},/);
    assert.ok(method && paused, "pauseCommodityBuys / commodityBuysPaused 必须存在");

    const cancelled = [];
    const ctx = {
        Game: {time: 100, shard: {name: "shard2"}, market: {
            orders: {
                u: {id: "u", roomName: "W31N51", type: "buy", remainingAmount: 1000, resourceType: "U"},
                e: {id: "e", roomName: "W31N51", type: "buy", remainingAmount: 5000, resourceType: "energy"},
                s: {id: "s", roomName: "W31N51", type: "sell", remainingAmount: 1000, resourceType: "Z"},
                cpu: {id: "cpu", type: "buy", remainingAmount: 7, resourceType: "cpuUnlock"},
            },
            cancelOrder: id => { cancelled.push(id); return 0; },
        }},
        Memory: {},
        Logger: {log() {}},
        RESOURCE_ENERGY: "energy", ORDER_BUY: "buy", ORDER_SELL: "sell",
    };
    vm.createContext(ctx);
    vm.runInContext(`
        const isTerminalMarketOrder = order => typeof order.roomName === "string"
            && /^[WE]\\d+[NS]\\d+$/.test(order.roomName);
        const _ = {values: o => Object.values(o)};
        const pro = {${method[0]} ${paused[0]}};
    `, ctx);
    vm.runInContext("pro.pauseCommodityBuys()", ctx);
    assert.deepEqual(cancelled, ["u"], "只撤非 energy 的房间买单");
    assert.equal(vm.runInContext("pro.commodityBuysPaused()", ctx), true,
        "同 tick 标记为真（后续买入路径让路）");
    ctx.Game.time = 101;
    assert.equal(vm.runInContext("pro.commodityBuysPaused()", ctx), false, "下 tick 自动解除");
}

console.log("market full-shard (secondary shard) checks passed");
