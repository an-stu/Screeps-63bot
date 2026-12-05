/**
 * Persistent NPC raid latch and parking regressions:
 *   · civilian production remains stopped for the recorded NPC lifetime;
 *   · intentional parked workers are not counted as congestion deaths;
 *   · mine and transit callers share depth-2+, off-road, local-room parking.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const harvestSrc = fs.readFileSync(path.join(root, "modules/strategy_outerHarvest.js"), "utf8");
const sourcesSrc = fs.readFileSync(path.join(root, "modules/station_sources.js"), "utf8");
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
const method = (source, name) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = new RegExp(`${escaped}\\([^\\n]*\\) \\{[\\s\\S]*?\\n    \\},`).exec(source);
    assert.ok(match, `${name} must remain extractable`);
    return match[0];
};

const harvest = strip(harvestSrc);
const sources = strip(sourcesSrc);

// ① Active raid latch precedes economic refill and congestion cleanup. Parked
// NPC waiters are explicitly exempted from the stuck-creep suicide counter.
{
    const loop = harvest.indexOf("for (const {flag, rank, retreat:outerRetreat");
    const parkingSkip = harvest.indexOf("if (outerRetreat) continue;", loop);
    const stuckCounter = harvest.indexOf("let stuckCnt = 0;", loop);
    assert.ok(loop >= 0 && parkingSkip > loop && stuckCounter > parkingSkip,
        "an active raid skips civilian refill and congestion accounting");
    assert.ok(/if \(StationSources\.outerRetreatState\?\.\(raidWait\)\?\.npc\) \{\s*delete c\.memory\.outerStuck;\s*return;/.test(harvest),
        "a marked NPC parking creep clears stale stuck state instead of being killed");
}

// The short recent-hostile latch remains a bounded fallback and is covered by
// an Invader clear marker; it is not a substitute for the recorded TTL latch.
{
    const match = harvestSrc.match(/\n {4}outerThreatRecent\(roomName\) \{[\s\S]*?\n {4}\},/);
    assert.ok(match, "outerThreatRecent remains available for short, generic intel");
    const ctx = {Memory: {rooms: {}}, Game: {time: 1000}, OUTER_THREAT_STICKY_TICKS: 150};
    vm.runInNewContext("var pro = {" + match[0] + "\n};", ctx);
    ctx.Memory.rooms.E42S29 = {lastHostileSeen: 990, outerInvaderClearedAt: 0};
    assert.equal(ctx.pro.outerThreatRecent("E42S29"), true, "fresh uncleared hostile evidence is recent");
    ctx.Memory.rooms.E42S29.outerInvaderClearedAt = 990;
    assert.equal(ctx.pro.outerThreatRecent("E42S29"), false, "an Invader clear marker covers that sample");
    ctx.Memory.rooms.E42S29.outerInvaderClearedAt = 0;
    ctx.Game.time = 1141;
    assert.equal(ctx.pro.outerThreatRecent("E42S29"), false, "the fallback remains bounded");
}

// ② Exercise the shared parking function. A road occupies the direct depth-2
// slot, so both target-room retreat and transit-wait calls must choose a safe
// off-road tile at depth >=2 without issuing a cross-room path.
{
    const move = method(sources, "outerRetreatMove");
    const transit = method(sources, "outerTransitWait");
    const moves = [];
    const room = {
        name: "W30N51",
        _outerRetreatParking: new Set(),
        getHostileCreeps: () => [],
        find: () => [],
        lookForAt: () => [],
    };
    const ctx = {
        FIND_HOSTILE_CREEPS: 1,
        LOOK_STRUCTURES: "structures",
        LOOK_CREEPS: "creeps",
        STRUCTURE_CONTAINER: "container",
        STRUCTURE_ROAD: "road",
        TERRAIN_MASK_WALL: 1,
        OK: 0,
        ERR_NO_PATH: -2,
        RoomPosition: function (x, y, roomName) { return {x, y, roomName}; },
        Game: {map: {getRoomTerrain: () => ({get: () => 0})}},
        Memory: {rooms: {W31N51: {stationSources: {s1: {id: "s1"}}}}},
    };
    vm.runInNewContext(`var pro = {${move}${transit}};`, ctx);
    ctx.pro.stationName = "stationSources";
    ctx.pro.outerRetreatState = () => ({npc: true, lastSeen: 100});
    ctx.pro.outerRetreatMineSide = () => 5; // target mine is south of the waiting room
    ctx.pro.outerRetreatEdgeDistance = pos => 49 - pos.y;
    ctx.pro.outerHostileIsThreat = () => false;
    ctx.pro.outerRoadStructureWalkable = () => true;
    ctx.pro.getOuterRoadPath = () => [{roomName: "W30N51", x: 25, y: 47}];

    const creep = {
        name: "waiter-a",
        room,
        pos: {
            x: 25, y: 48, roomName: room.name,
            findClosestByRange: list => list[0],
        },
        memory: {roomName: "W31N55"},
        headTask: () => null,
        moveTo(target, options) {
            moves.push({target, options});
            return ctx.OK;
        },
    };

    function assertLocalOffRoadParking(call, label) {
        const {target, options} = call;
        assert.equal(target.roomName, room.name, `${label} stays inside the current room`);
        assert.equal(options.maxRooms, 1, `${label} path is bounded to one room`);
        assert.ok(49 - target.y >= 2, `${label} waits at least two tiles inside the border`);
        assert.notDeepEqual([target.x, target.y], [25, 47], `${label} avoids the cached road lane`);
    }

    ctx.pro.outerRetreatMove(creep, false, "W31N51");
    assert.equal(moves.length, 1, "target mine uses the shared local parking path");
    assertLocalOffRoadParking(moves[0], "target-room retreat");

    creep.pos.x = 25;
    creep.pos.y = 48;
    assert.equal(ctx.pro.outerTransitWait(creep, "W31N51"), true,
        "transit wait delegates to the same NPC parking policy");
    assert.equal(moves.length, 2);
    assertLocalOffRoadParking(moves[1], "transit wait");
}

console.log("outer NPC TTL latch + shared parking checks passed");
