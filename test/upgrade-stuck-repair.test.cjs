/**
 * 「worker 一直 upgrade 不修墙」（用户 2026-12-04，shard2/W31N51）：
 * `upgrade` 任务会自己从 link/container 取能补给 ⇒ 永不弹栈、永不变 isFree，
 * 经济 pass 只给空闲 worker 派修墙 ⇒ 修墙永远轮不到。修复：
 *   ① 修墙缺人时，把「只剩一条 upgrade 任务」的 worker 也纳入经济 pass；
 *   ② 载货分支里 upgrade-only worker：需要修墙就清栈改派修墙，否则保持升级、
 *      不再叠加任务；升级 fallback 空栈才补 upgrade。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const src = fs.readFileSync(path.join(__dirname, "../modules/strategy_highLevel.js"), "utf8");
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");

{
    const code = strip(src);
    assert.ok(/\(wallRepairNeeded \|\| recovery\) && e\.memory[\s\S]{0,160}taskName === "upgrade"/.test(code),
        "修墙缺人时必须把 upgrade-only worker 纳入经济 pass");
    assert.ok(/taskName === "upgrade"\) \{[\s\S]{0,420}creep\.memory\.tasks = \[\];[\s\S]{0,160}generatorRepairTask/.test(code),
        "upgrade-only worker 需要修墙时清栈并改派修墙（Invader 威胁时塔优先）");
    assert.ok(/if \(creep\.memory\.tasks\.length === 0\)\s*\n?\s*creep\.addTask\(StationUpgrade\.generatorUpgradeTask\(room\)\)/.test(code),
        "升级 fallback 只给空栈，避免叠第二条 upgrade");
}

console.log("upgrade stuck repair checks passed");
