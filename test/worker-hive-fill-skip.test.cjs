/**
 * 高等级房（RCL≥6）已有 ≥2 只 carrier 时，worker 不再填 hive —— 填 hive 是
 * carrier 的活，worker 直接去建造/修墙/升级（用户 2026-12-04：
 * 「worker 就不要进行填 hive 操作了，干活就行，别浪费时间」）。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const src = fs.readFileSync(path.join(__dirname, "../modules/strategy_highLevel.js"), "utf8");
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

// ① worker 载货分支：填 hive 必须被 hiveFillByCarriers 挡住
{
    const code = strip(src);
    assert.ok(/StationHive\.HiveNeedToFill\(room\) && !pro\.hiveFillByCarriers\(room\)/.test(code),
        "worker 的填 hive 分支必须挂 hiveFillByCarriers 闸");
}

// ② 判据行为：RCL≥6 且 carrier（含孵化中）≥2
{
    const m = src.match(/\n {4}hiveFillByCarriers\(room\) \{[\s\S]*?\n {4}\},/);
    assert.ok(m, "hiveFillByCarriers 必须存在");
    const ctx = {};
    vm.runInNewContext("var pro = {" + m[0] + "\n};", ctx, {filename: "hiveFillByCarriers.js"});
    const f = ctx.pro.hiveFillByCarriers;
    const room = (level, carriers) => ({level,
        creeps: role => new Array(role === "carrier" ? carriers : 0).fill({})});
    assert.equal(f(room(6, 2)), true, "RCL6 + 2 carrier ⇒ worker 不填 hive");
    assert.equal(f(room(8, 3)), true, "RCL8 同理");
    assert.equal(f(room(6, 1)), false, "只有 1 只 carrier ⇒ worker 继续帮忙填");
    assert.equal(f(room(5, 2)), false, "低等级房保持原行为（worker 可填）");
    assert.equal(f(null), false, "空输入不炸");
}

console.log("worker hive-fill skip checks passed");
