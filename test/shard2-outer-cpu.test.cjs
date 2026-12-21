/**
 * Shard2 CPU-spike regressions: outer-harvest economy runs every tick on shard2
 * (economyInterval() === 1) and was redoing all per-mine route/flag work for
 * every owned room (measured ~60 CPU/tick, single spikes 30-80).
 *
 * Covers: room-slot cadence gate at the high-level call site, fast-skipping other
 * homes' flags in orderOuterMines, cross-tick outer road path decoding cache, and
 * the home-road tile cache inside outerRoadSkipsHomeShortcut.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const highSrc = fs.readFileSync(path.join(root, "modules", "strategy_highLevel.js"), "utf8");
const outerSrc = fs.readFileSync(path.join(root, "modules", "strategy_outerHarvest.js"), "utf8");
const stationSrc = fs.readFileSync(path.join(root, "modules", "station_sources.js"), "utf8");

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

// ── ① shard2 outer pass is staggered to one tick in three per room slot ───────
{
    const callSite = highSrc.indexOf("StrategyOuterHarvest.exec(room)");
    assert.ok(callSite > 0, "high-level outer harvest call site must exist");
    assert.ok(highSrc.includes("&& outerDue) {"), "outer harvest call must use the outerDue gate");
    const dueSrc = highSrc.match(/const outerDue = [\s\S]*?;/);
    assert.ok(dueSrc, "outerDue gate must be declared in strategy_highLevel.exec");
    const runs = (shard, time, slot) => {
        const ctx = {
            Game: { time, shard: { name: shard } },
            room: {},
            pro: { economySlot: () => slot },
        };
        vm.runInNewContext(dueSrc[0] + "\nresult = outerDue;", ctx);
        return ctx.result;
    };
    for (const slot of [0, 1, 2]) {
        assert.deepEqual([100, 101, 102].map(t => runs("shard2", t, slot)), [100 % 3 === slot, 101 % 3 === slot, 102 % 3 === slot],
            "shard2 must run outer harvest on exactly one of every three ticks per room slot");
    }
    for (const shard of ["shard0", "shard1", "shard3", undefined]) {
        assert.deepEqual([100, 101, 102].map(t => runs(shard, t, 1)), [true, true, true],
            "other shards keep the existing per-economy-pass cadence");
    }
    // Each tick must be shared by only a fraction of the 11 owned rooms.
    const perTick = [0, 0, 0];
    for (let slot = 0; slot < 11; slot++) {
        for (let t = 0; t < 3; t++) if (runs("shard2", 1000 + t, slot % 3)) perTick[t]++;
    }
    assert.deepEqual(perTick, [4, 3, 4], "11 owned rooms must split 4/3/4 across the three staggered slots");
    assert.deepEqual([100, 101, 102].map(t => runs("shard2", t, -1)), [false, true, false],
        "negative fallback slots from hashCode()%3 must be normalized into 0..2");
}

// ── ② orderOuterMines skips flags already assigned to another owned home ─────
{
    const orderSrc = extractMethod(outerSrc, "orderOuterMines(room, flags) {");
    const calls = { stop: [], core: [] };
    const ctx = {
        Game: { time: 5000, rooms: {
            HOME: { name: "HOME", my: true, storage: {}, spawn: [], spawnedMap: {} },
            OTHER: { name: "OTHER", my: true, storage: {}, spawn: [], spawnedMap: {} },
        }, map: { getRoomLinearDistance: () => 1 } },
        Memory: { rooms: {} },
        StationSources: { stationName: "stationSources", outerRetreatCheck: () => null },
        StationHive: { getClosestSpawnRoom: () => null },
        OuterInvaderDefense: { needsScout: () => false, settleAbsent: () => {} },
    };
    ctx.global = ctx;
    vm.runInNewContext("var pro = {" + orderSrc + "};", ctx);
    Object.assign(ctx.pro, {
        hasStopRemoteFlag: target => { calls.stop.push(target); return false; },
        invaderCoreBlocks: () => { calls.core.push(1); return false; },
        roomNeedsDefense: () => false,
    });
    const home = ctx.Game.rooms.HOME;
    const flags = [
        { pos: { roomName: "T1" }, memory: { spawnRoom: "OTHER" }, getRoomName: () => "OTHER" },
        { pos: { roomName: "T2" }, memory: { spawnRoom: "HOME" }, getRoomName: () => "HOME" },
        { pos: { roomName: "T3" }, memory: {}, getRoomName: () => "HOME" },
    ];
    const rows = ctx.pro.orderOuterMines(home, flags);
    assert.deepEqual(Array.from(rows, r => r.flag.pos.roomName), ["T2", "T3"],
        "only flags belonging to this home (cached or freshly resolved) may be processed");
    assert.deepEqual(calls.stop, ["T2", "T3"],
        "another home's assigned flag must be skipped before hasStopRemoteFlag scans Game.flags");
    assert.equal(calls.core.length, 2, "the skipped flag must not reach invaderCoreBlocks either");
    // A cached spawnRoom that is no longer owned must not be fast-skipped: it has
    // to fall through to closest-home resolution exactly as before.
    ctx.Game.rooms.OTHER.my = false;
    calls.stop.length = 0; calls.core.length = 0;
    const resolved = ctx.pro.orderOuterMines(home, [flags[0]]);
    assert.equal(resolved.length, 0, "unowned cached home cannot resolve to a usable spawn room");
    assert.deepEqual(calls.stop, ["T1"], "unowned cached home falls through the normal path");
}
{
    const execSrc = extractMethod(outerSrc, "exec(room) {");
    const assigned = execSrc.indexOf("const assignedHome = flag.memory && flag.memory.spawnRoom;");
    const stop = execSrc.indexOf("pro.hasStopRemoteFlag(targetRoomName)");
    const core = execSrc.indexOf("pro.spawnCoreBuster(targetRoomName, room)");
    assert.ok(assigned >= 0 && assigned < stop && stop < core,
        "the core-buster prepass must skip other homes' flags before hasStopRemoteFlag");
}

// ── ③ getOuterRoadPath keeps its decoded array across ticks while str matches ─
{
    let constructed = 0;
    const ctx = {
        Game: { time: 100 },
        RoomPosition: function (x, y, roomName) { constructed++; this.x = x; this.y = y; this.roomName = roomName; },
    };
    ctx.global = ctx;
    vm.runInNewContext("var pro = {" + extractMethod(stationSrc, "dc(c) {").replace(/,\s*$/, "") + ","
        + extractMethod(stationSrc, "getOuterRoadPath(data) {") + "};", ctx);
    const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
    const enc = (x, y) => "0" + alphabet[x] + alphabet[y];
    const data = { id: "m1", roomName: "R1", roadPathStr: "ROOM;" + enc(10, 10) + enc(11, 10) };
    const first = ctx.pro.getOuterRoadPath(data);
    assert.equal(first.length, 2);
    assert.equal(constructed, 2, "first read decodes the cached path string");
    ctx.Game.time = 101;
    const second = ctx.pro.getOuterRoadPath(data);
    assert.equal(second, first, "unchanged path string must reuse the cached decoded array on later ticks");
    assert.equal(constructed, 2, "no RoomPosition re-decoding on the next tick");
    data.roadPathStr = "ROOM;" + enc(12, 12);
    const third = ctx.pro.getOuterRoadPath(data);
    assert.notEqual(third, first, "a changed path string must invalidate the cache");
    assert.equal(third.length, 1);
    assert.equal(constructed, 3);
}

// ── ④ outerRoadSkipsHomeShortcut caches home road tiles per room/tick ────────
{
    let lookups = 0;
    const ctx = {
        STRUCTURE_ROAD: "road",
        LOOK_STRUCTURES: "structures",
        LOOK_CONSTRUCTION_SITES: "sites",
        FIND_MY_CONSTRUCTION_SITES: 102,
    };
    ctx.global = ctx;
    vm.runInNewContext("var pro = {" + extractMethod(stationSrc, "outerRoadSkipsHomeShortcut(room, p, routeTiles) {")
        + "}; pro.blueprintWalkableSet = () => new Set();", ctx);
    const structures = [{ structureType: "road", pos: { x: 11, y: 10 } }];
    const cachedRoom = {
        getStructures: () => structures,
        find: () => [],
        lookForAt: () => { lookups++; return []; },
    };
    const routeTiles = new Set(["HOME:10:10"]);
    for (let i = 0; i < 5; i++) {
        assert.equal(ctx.pro.outerRoadSkipsHomeShortcut(cachedRoom, { roomName: "HOME", x: 10, y: 10 }, routeTiles), true,
            "an adjacent off-route road must still suppress the shortcut tile");
    }
    assert.equal(lookups, 0, "per-tile lookForAt scans must collapse into one per-call road-tile set");
    assert.equal(ctx.pro.outerRoadSkipsHomeShortcut(cachedRoom, { roomName: "HOME", x: 12, y: 10 },
        new Set(["HOME:10:10", "HOME:11:10"])), false, "a neighbouring tile on the same route stays buildable");
    const otherRoom = {getStructures:()=>[], find:()=>[]};
    assert.equal(ctx.pro.outerRoadSkipsHomeShortcut(otherRoom, {roomName:"OTHER",x:10,y:10}, routeTiles),false,
        "a second home must not inherit the first home's adjacent road");
    // Rooms without getStructures keep the original lookForAt fallback.
    const fallbackRoom = {
        lookForAt: (type, x, y) => { lookups++; return type === "structures" && x === 11 && y === 10 ? structures : []; },
    };
    assert.equal(ctx.pro.outerRoadSkipsHomeShortcut(fallbackRoom, { roomName: "HOME", x: 10, y: 10 }, routeTiles), true,
        "fallback rooms without getStructures must keep the lookForAt result");
    assert.ok(lookups > 0);
}

console.log("shard2 outer CPU checks passed");
