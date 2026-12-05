/**
 * 外矿「先防守」加固（用户 2026-12-04，shard2/E41S29）：
 *   · 游走 Invader 在视野边缘进出时 needsDefense 逐帧翻转，民用补员趁机
 *     钻空子继续生 keeper/carrier 堵在路口 ⇒ 最后目击后 150 tick 内民用
 *     补员让路（不触发额外防守爬）。
 *   · 「全堵在路上了，也要散开」：转场等待不再全员盯同一个出口格，
 *     按 creep 名字哈希在最近出口 ±12 格内散开。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const harvestSrc = fs.readFileSync(path.join(root, "modules/strategy_outerHarvest.js"), "utf8");
const sourcesSrc = fs.readFileSync(path.join(root, "modules/station_sources.js"), "utf8");
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

// ① 让路闸：economic 循环按「活体威胁 or 最近目击」判断防守满员
{
    const code = strip(harvestSrc);
    assert.ok(/OUTER_THREAT_STICKY_TICKS\s*=\s*150/.test(code), "粘滞窗口常量必须存在");
    assert.ok(/outerDefendersFull\(spawnRoom, \[flag\],\s*isInvader \|\| pro\.outerThreatRecent\(targetRoomName\)\)/.test(code),
        "民用补员让路闸必须同时认「最近目击威胁」");
    const m = harvestSrc.match(/\n {4}outerThreatRecent\(roomName\) \{[\s\S]*?\n {4}\},/);
    assert.ok(m, "outerThreatRecent 必须存在");
    const ctx = {Memory: {rooms: {}}, Game: {time: 1000}, OUTER_THREAT_STICKY_TICKS: 150};
    vm.runInNewContext("var pro = {" + m[0] + "\n};", ctx, {filename: "outerThreatRecent.js"});
    Memory_rooms = ctx.Memory.rooms;
    Memory_rooms.E42S29 = {lastHostileSeen: 900};
    ctx.Game.time = 1000;
    assert.equal(ctx.pro.outerThreatRecent("E42S29"), true, "140 tick 前目击过 ⇒ true");
    ctx.Game.time = 1100;
    assert.equal(ctx.pro.outerThreatRecent("E42S29"), false, "160 tick 前 ⇒ 放开");
    assert.equal(ctx.pro.outerThreatRecent("E99S99"), false, "无记忆 ⇒ false");
}

// ② 等待散开：outerTransitWait 必须按名字哈希分散
{
    const code = strip(sourcesSrc);
    const m = code.match(/outerTransitWait\(creep, dangerRoom\) \{[\s\S]*?\n {4}\},/);
    assert.ok(m, "outerTransitWait 必须存在");
    assert.ok(/_outerExitTiles/.test(m[0]), "出口格表必须缓存");
    assert.ok(/charCodeAt/.test(m[0]) && /%\s*near\.length/.test(m[0]), "必须按名字哈希选等待格");
    assert.ok(/range: 1/.test(m[0]), "仍在出口旁 1 格等待");
}

console.log("outer threat sticky + spread checks passed");
