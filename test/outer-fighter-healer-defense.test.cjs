/**
 * E42S29「混编攻击手 + 纯奶妈」不防守的修复（用户 2026-12-04）：
 * .557 的 verified 白名单只认 two-ranged / two-boosted-ranged-large /
 * two-light-hybrid；现场这对（1A+1R+1W T1 强化 + 5H）不在名单 → dispatch
 * 直接 hold(unverified-group)，永远不出兵。现在补上已验证组合
 * isTestedFighterHealerPair 并放行 boosted-melee-plus-healer（仅限该组合）。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const src = fs.readFileSync(path.join(__dirname, "../modules/strategy_outerInvaderDefense.js"), "utf8");
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");

{
    const code = strip(src);
    assert.ok(/OuterInvaderPlan\.isTestedFighterHealerPair\?\.\(intel\.units\)/.test(code),
        "testedGroup 必须承认「混编攻击手+纯奶」组合");
    assert.ok(/plan\.key==="boosted-melee-plus-healer"[\s\S]{0,120}isTestedFighterHealerPair\?\.\(intel\?\.units\)/.test(code),
        "boosted-melee-plus-healer 只能对已验证组合放行");
    // 所有 testedGroupPlan 调用都必须带 intel，否则该组合会被误拒
    const calls = code.match(/testedGroupPlan\([^)]*\)/g) || [];
    assert.ok(calls.length >= 3 && calls.every(c => c.includes("intel")),
        "testedGroupPlan 调用必须全部传 intel：" + JSON.stringify(calls));
}

console.log("outer fighter+healer defense checks passed");
