const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const strip = t => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");

{
    const dep=strip(fs.readFileSync(path.join(root,"modules","strategy_deposits.js"),"utf8"));
    assert.doesNotMatch(dep,/bucket\s*<\s*3500/);
    assert.doesNotMatch(dep,/ResourceDispatch.*(?:allows|limit)\(/);
    // 市场买入目标降档（用户：能量不要买太多）
    const mkt = strip(fs.readFileSync(path.join(root, "modules", "strategy_market.js"), "utf8"));
    assert.ok(/let target = [^;]*?activelyUpgrading \? 120000 :/.test(mkt),
        "非要塞 RCL<8 升级房的能量买入目标必须降到 120k");
    assert.ok(!/activelyUpgrading \? 300000/.test(mkt), "旧的 300k 目标必须移除");
}

console.log("deposit cpu throttle checks passed");
