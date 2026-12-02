/**
 * upgrader 的 pathTime 从 **boost 完成** 起算，而不是出壳起算（用户 2026-12-02）。
 *
 * 背景：新 upgrader 的任务栈是 [upgradeKeeper, boost]，先绕去 lab 打强化，
 * 打完才去控制器。原来的 `pathTime = Game.time - spawnTime`（出壳 → 首次到岗）
 * 把「去 lab 的路程 + 等 boost」也算进去了，会把提前量放大。
 *
 * 这里验：
 *   ① 有 boostDoneTime：pathTime = 到岗 − boost 完成
 *   ② 无 boostDoneTime（没打过强化）：pathTime 保持默认/上次实测值，不写出壳口径
 *   ③ Math.max(1, …) 夹住 0（boost 与到岗同一 tick）
 *   ④ 负对照：station 记忆缺失时不写、不抛
 *   ⑤ spawnTime 重锚仍按出壳→到岗全程（hatchLead），RCL8 换代语义不变
 *   ⑥ 源码断言：station_lab 的两条 pop 路径（完成/过期）都写 boostDoneTime
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "modules", "station_upgrade.js"), "utf8");

function extractMethod(source, header) {
    const start = source.indexOf(header);
    assert.ok(start >= 0, "missing " + header);
    const open = source.indexOf("{", start);
    let depth = 0;
    for (let i = open; i < source.length; i++) {
        if (source[i] === "{") depth++;
        else if (source[i] === "}" && --depth === 0) return source.slice(start, i + 1);
    }
    throw new Error("unterminated " + header);
}

const method = extractMethod(src, "Creep.prototype.concatStationUpgrade = function () {");
const sandbox = {Memory: {rooms: {}}, Game: {time: 160}};
sandbox.global = sandbox;
vm.runInNewContext("var pro={stationName:'stationUpgrade'};var Creep=function(){};\n"
    + method + ";", sandbox);
const proto = sandbox.Creep.prototype;

function mkCreep(opts) {
    return {
        memory: opts.memory || {},
        body: new Array(opts.parts === undefined ? 20 : opts.parts),
        headTask() { return {roomName: opts.room || "W"}; },
    };
}

// ① boost 完成于 130，出壳于 100，到岗 160 ⇒ pathTime = 30（不是 60）
sandbox.Memory.rooms.W = {stationUpgrade: {spawnTime: 100}};
{
    const creep = mkCreep({memory: {boostDoneTime: 130}});
    proto.concatStationUpgrade.call(creep);
    const data = sandbox.Memory.rooms.W.stationUpgrade;
    assert.equal(data.pathTime, 30, "pathTime 必须从 boost 完成起算");
    // 重锚仍按出壳→到岗全程：100 − (60 + 20×3) = −20
    assert.equal(data.spawnTime, -20, "spawnTime 重锚保持出壳全程口径");
}

// ② 没打过强化：pathTime 保持默认/上次实测值（用户 2026-12-02：默认时间就行）
sandbox.Game.time = 160;
sandbox.Memory.rooms.W = {stationUpgrade: {spawnTime: 100, pathTime: 77}};
{
    const creep = mkCreep({memory: {}});
    proto.concatStationUpgrade.call(creep);
    const data = sandbox.Memory.rooms.W.stationUpgrade;
    assert.equal(data.pathTime, 77, "无 boost 不得用出壳口径覆写 pathTime");
    assert.equal(data.spawnTime, -20, "spawnTime 重锚不受影响");
}

// ②-b 默认值：房间从没测过（pathTime 缺失）时保持缺失，门槛走 (0×1.5+30) 默认
sandbox.Memory.rooms.W = {stationUpgrade: {spawnTime: 100}};
{
    proto.concatStationUpgrade.call(mkCreep({memory: {}}));
    assert.equal(sandbox.Memory.rooms.W.stationUpgrade.pathTime, undefined);
}

// ③ boost 与到岗同一 tick ⇒ 夹到 1，不写 0（0 会让卸强化门槛退化成固定 30）
sandbox.Game.time = 100;
sandbox.Memory.rooms.W = {stationUpgrade: {spawnTime: 90}};
{
    const creep = mkCreep({memory: {boostDoneTime: 100}});
    proto.concatStationUpgrade.call(creep);
    assert.equal(sandbox.Memory.rooms.W.stationUpgrade.pathTime, 1);
}

// ④ 负对照：station 记忆缺失/格式不对时不动数据、不抛
{
    for (const rooms of [{}, {W: {}}, {W: {stationUpgrade: {}}}, {W: {stationUpgrade: {spawnTime: 0}}}]) {
        sandbox.Memory.rooms = rooms;
        proto.concatStationUpgrade.call(mkCreep({memory: {boostDoneTime: 100}}));
    }
    assert.deepEqual(sandbox.Memory.rooms, {W: {stationUpgrade: {spawnTime: 0}}});
}

// ⑤ 源码断言
{
    const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
    assert.ok(code.includes("if (this.memory.boostDoneTime)") &&
        code.includes("data[\"pathTime\"] = Math.max(1, Game.time - this.memory.boostDoneTime)"),
        "concatStationUpgrade 只在 boostDoneTime 存在时写 pathTime");
    assert.ok(!/pathTime\s*=\s*Math\.max\(1,\s*Game\.time - (data\["spawnTime"\]|start)\)/.test(code),
        "负对照：不得再用出壳时间写 pathTime");
    assert.ok(/data\["spawnTime"\] -= hatchLead \+ this\.body\.length \* 3/.test(code),
        "spawnTime 重锚必须用出壳全程 hatchLead");
    const lab = fs.readFileSync(path.join(root, "modules", "station_lab.js"), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
    assert.equal((lab.match(/this\.memory\.boostDoneTime = Game\.time/g) || []).length, 2,
        "boost 完成与过期两条 pop 路径都要写 boostDoneTime");
}

console.log("upgrader-path-time: passed");
