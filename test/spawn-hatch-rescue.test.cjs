// Regression (user 2026-12-06, shard2 E51S29): Spawn1 sat at remainingTime 0
// for 100+ ticks because every hatch tile was blocked. The engine's _born-creep
// needs at least one adjacent tile that is non-wall, non-obstacle and creep-free;
// this blueprint hugs the spawn with three extensions and walls, leaving only two
// road tiles that a stationary repair worker / queued carriers occupied.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "modules", "station_hive.js"), "utf8");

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

function load() {
    const context = {
        Game: {time: 1000},
        TERRAIN_MASK_WALL: 1,
        STRUCTURE_ROAD: "road",
        LOOK_STRUCTURES: "structures",
        LOOK_CREEPS: "creeps",
        OBSTACLE_OBJECT_TYPES: ["spawn", "creep", "extension", "storage", "terminal",
            "link", "lab", "tower", "observer", "factory"],
        console: {log() {}},
    };
    context.global = context;
    vm.runInNewContext("var pro = {" + extractMethod(source, "rescueWaitingSpawns(rooms) {") + "};", context,
        {filename: "spawn-hatch-rescue.vm.js"});
    return context.pro;
}

const creepAt = (name, calls) => ({
    name, my: true, spawning: false,
    move(dir) { calls.push([name, dir]); },
});

function makeRoom(layout, waiting) {
    const cells = {};
    for (const [x, y, data] of layout) cells[x + ":" + y] = data || {};
    return {
        my: true,
        spawn: [{
            pos: {x: 11, y: 15},
            spawning: waiting === false ? {remainingTime: 5, needTime: 100} : {remainingTime: 0},
        }],
        getTerrain: () => ({get: (x, y) => (cells[x + ":" + y] || {}).terrain || 0}),
        lookForAt: (type, x, y) => type === "structures"
            ? ((cells[x + ":" + y] || {}).structures || [])
            : type === "creeps" ? ((cells[x + ":" + y] || {}).creeps || []) : [],
    };
}

// 实际蓝图（E51S29 Spawn1 (11,15)）：上方三格是墙，左/右/下是 extension，
// 只剩 (10,16)/(12,16) 两条路格；它们分别被 carrier 和原地修墙的 worker 占着。
function blockedLayout(calls) {
    const carrier = creepAt("carrier", calls);
    const worker = creepAt("worker", calls);
    return {layout: [
        [10, 14, {terrain: 1}], [11, 14, {terrain: 1}], [12, 14, {terrain: 1}],
        [11, 15, {structures: [{structureType: "spawn"}]}],
        [10, 15, {structures: [{structureType: "extension"}]}],
        [12, 15, {structures: [{structureType: "extension"}]}],
        [11, 16, {structures: [{structureType: "extension"}]}],
        [10, 16, {creeps: [carrier]}],
        [12, 16, {creeps: [worker]}],
    ], carrier, worker};
}

// ① 两道孵化格都被占：至少把一只挪去相邻空位（(9,15) 是空地）。
{
    const pro = load();
    const calls = [];
    const {layout} = blockedLayout(calls);
    const room = makeRoom(layout, true);
    pro.rescueWaitingSpawns([room]);
    assert.equal(calls.length, 1, "exactly one blocker steps aside");
    assert.equal(calls[0][0], "carrier", "the first blocked tile's creep moves");
    assert.equal(calls[0][1], 8, "(10,16) -> (9,15) is direction 8 (TOP_LEFT)");
}

// ② 已有一格空着：什么都不做（spawn 本 tick 自己能孵化）。
{
    const pro = load();
    const calls = [];
    const layout = [
        [10, 14, {terrain: 1}], [11, 14, {terrain: 1}], [12, 14, {terrain: 1}],
        [10, 15, {structures: [{structureType: "extension"}]}],
        [12, 15, {structures: [{structureType: "extension"}]}],
        [11, 16, {structures: [{structureType: "extension"}]}],
        [10, 16, {creeps: [creepAt("carrier", calls)]}],
    ];
    pro.rescueWaitingSpawns([makeRoom(layout, true)]);
    assert.deepEqual(calls, [], "a free hatch tile needs no rescue");
}

// ③ spawn 没在等（remainingTime > 0）：不打扰任何爬。
{
    const pro = load();
    const calls = [];
    const {layout} = blockedLayout(calls);
    pro.rescueWaitingSpawns([makeRoom(layout, false)]);
    assert.deepEqual(calls, []);
}

// ④ 没有空位可挪：不发 move、不抛错（下一 tick 再试）。
{
    const pro = load();
    const calls = [];
    const {layout} = blockedLayout(calls);
    // 把两只挡路爬的相邻格全部堵死（墙或爬）
    layout.push([9, 15, {creeps: [creepAt("x1", calls)]}]);
    layout.push([9, 17, {creeps: [creepAt("x2", calls)]}]);
    layout.push([11, 17, {creeps: [creepAt("x3", calls)]}]);
    layout.push([13, 15, {creeps: [creepAt("x4", calls)]}]);
    layout.push([13, 16, {creeps: [creepAt("x5", calls)]}]);
    layout.push([13, 17, {creeps: [creepAt("x6", calls)]}]);
    layout.push([12, 17, {structures: [{structureType: "storage"}]}]);
    layout.push([9, 16, {structures: [{structureType: "extension"}]}]);
    layout.push([10, 17, {structures: [{structureType: "extension"}]}]);
    calls.length = 0;
    pro.rescueWaitingSpawns([makeRoom(layout, true)]);
    assert.deepEqual(calls, [], "no free adjacent tile: nothing can be done this tick");
}

// ⑤ 挡路的爬正在孵化/不是我们的：跳过，换下一个挡路格。
{
    const pro = load();
    const calls = [];
    const {layout, worker} = blockedLayout(calls);
    layout.find(c => c[0] === 10 && c[1] === 16)[2].creeps = [{...creepAt("spawningOne", calls), spawning: true}];
    pro.rescueWaitingSpawns([makeRoom(layout, true)]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], "worker", "a spawning blocker is skipped; the worker is moved instead");
}

console.log("spawn-hatch-rescue.test.cjs: ok");
