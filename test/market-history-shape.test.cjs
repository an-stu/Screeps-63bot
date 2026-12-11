// 私服（无市场成交）Game.market.getHistory 返回 {} 而不是数组，
// station_minetral.getMiningPolicy 直接 hist.forEach 会每 tick 抛
// TypeError: hist.forEach is not a function（2026-12-12 vlab 私服实测）。
// getHistory 必须把任何非数组结果归一成数组。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "modules", "strategy_marketPrice.js"), "utf8")
    .replace(/\r\n/g, "\n");

function load(marketHistory) {
    const ctx = {
        console: { log() {} },
        Game: {
            time: 100000,
            shard: { name: "shard2" },
            market: { getHistory: r => marketHistory(r) },
        },
        Memory: {},
        _: { values: x => Object.values(x || {}) },
    };
    // 模块加载期会引用大量 RESOURCE_* 常量，未列出的统一当作资源名字符串
    const sandbox = new Proxy(ctx, {
        has: (t, p) => p in t || typeof p === "string",
        get: (t, p) => {
            if (p in t) return t[p];
            if (p in globalThis) return globalThis[p];
            return p;
        },
    });
    ctx.global = sandbox;
    vm.runInNewContext(src, sandbox, { filename: "strategy_marketPrice.js" });
    return sandbox.StrategyMarketPrice;
}

{
    const P = load(() => ({}));
    const hist = P.getHistory("H");
    assert.ok(Array.isArray(hist), "私服 {} 历史必须归一成数组");
    assert.equal(hist.length, 0);
    assert.ok(Array.isArray(P.getHistory()), "无参数（all）同样归一成数组");
}

{
    const entry = { resourceType: "H", avgPrice: 30, volume: 100 };
    const P = load(r => r === "H" ? { 0: entry } : {});
    const hist = P.getHistory("H");
    assert.ok(Array.isArray(hist), "对象形式历史归一成数组");
    assert.deepEqual(Array.from(hist), [entry], "保留原始条目");
}

{
    const arr = [{ resourceType: "H", avgPrice: 30 }];
    const P = load(() => arr);
    assert.deepEqual(Array.from(P.getHistory("H")), arr, "官方服数组原样返回");
}

console.log("market-history-shape: passed");
