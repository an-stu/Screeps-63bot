// Regression: a home-room route tile must not be skipped just because the
// route's own neighbouring road/site already exists.
//
// Field evidence (shard2 E51S26, 2026-12-04): the E52S26 corridor along y=8 and
// the E51S27 corridor through (12,19) each lost one interior tile, because
// placeOuterRoadSites treated ANY adjacent road as "the home network already
// serves this tile". All three mine routes therefore stayed roadComplete=false.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "modules", "station_sources.js"), "utf8");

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

function extractConst(text, name) {
    const match = text.match(new RegExp("^const " + name + " = [^;]+;", "m"));
    assert.ok(match, "missing const " + name);
    return match[0];
}

function makeHarness(text, route, {roads = [], blueprintTiles = []} = {}) {
    const structures = roads.map(([x, y]) => ({structureType: "road", pos: {roomName: "HOME", x, y}}));
    const visibleSites = [];
    const pendingSites = [];
    const blueprint = new Set(blueprintTiles.map(([x, y]) => x + ":" + y));
    const createCalls = [];
    const room = {
        name: "HOME",
        memory: {},
        find(type) { return type === 102 ? visibleSites : []; },
        lookForAt(type, x, y) {
            const list = type === "structures" ? structures
                : type === "sites" ? visibleSites : [];
            return list.filter(item => item.pos.x === x && item.pos.y === y);
        },
        createConstructionSite(x, y, structureType) {
            createCalls.push("HOME:" + x + ":" + y);
            // Engine semantics: a site created this tick is only visible next tick.
            pendingSites.push({my: true, structureType, pos: {roomName: "HOME", x, y}});
            return 0;
        },
    };
    const context = {
        route,
        blueprint,
        STRUCTURE_ROAD: "road",
        LOOK_STRUCTURES: "structures",
        LOOK_CONSTRUCTION_SITES: "sites",
        FIND_MY_CONSTRUCTION_SITES: 102,
        OK: 0, ERR_FULL: -8,
        Game: {time: 100, rooms: {HOME: room}},
        console: {log() {}},
    };
    context.global = context;
    const methodSrc = [
        "outerRoadSkipsHomeShortcut(room, p, routeTiles) {",
        "placeOuterRoadSites(data, spawnRoom) {",
        "outerRoadSiteCount(data, visibleOnly=false) {",
    ].map(header => extractMethod(text, header));
    const constantSrc = [
        "OUTER_ROAD_SITE_BATCH",
        "OUTER_ROAD_SITE_REFRESH",
        "OUTER_ROAD_SITE_ROOM_LIMIT",
    ].map(name => extractConst(text, name));
    vm.runInNewContext(constantSrc.join("\n") + "\nvar pro = {"
        + methodSrc.join(",\n") + ",\n"
        + "getOuterRoadPath(data) { return route; },\n"
        + "ensureOuterRoadContainerSite() {},\n"
        + "outerRoadContainerTile() { return false; },\n"
        + "blueprintWalkableSet() { return blueprint; },\n"
        + "outerRoadCanShareTile() { return true; },\n"
        + "roadBlockedByBlueprint() { return false; }\n"
        + "};", context, {filename: "outer-road-home-gap.vm.js"});
    return {
        pro: context.pro,
        createCalls,
        place(data = {roomName: "MINE", id: "mine"}) {
            context.pro.placeOuterRoadSites(data, {name: "HOME"});
            return createCalls;
        },
    };
}

const row = (y, from, to) => Array.from({length: to - from + 1}, (_, i) => ({roomName: "HOME", x: from + i, y}));

// ① Interior corridor tile between two already-built route roads: must be built.
{
    const h = makeHarness(source, row(8, 20, 30), {roads: [[24, 8], [26, 8]]});
    const created = h.place();
    assert.ok(created.includes("HOME:25:8"),
        "a route tile between two route roads must still get its own site");
    assert.ok(!created.includes("HOME:24:8") && !created.includes("HOME:26:8"),
        "tiles that already carry a road must not get a duplicate site");
}

// ② Mixed neighbourhood: adjacent off-route road AND adjacent route road.
// The route road wins — the tile is part of this corridor.
{
    const h = makeHarness(source, row(8, 21, 23), {roads: [[23, 8], [22, 7]]});
    const created = h.place();
    assert.ok(created.includes("HOME:22:8"),
        "an adjacent road of the same route must not suppress the corridor tile");
}

// ③ E41S29 protection: every adjacent road belongs to the home network, none to
// this route — the shortcut must stay unbuilt.
{
    const h = makeHarness(source, [
        {roomName: "HOME", x: 20, y: 12},
        {roomName: "HOME", x: 21, y: 12},
    ], {roads: [[20, 11], [21, 11]]});
    assert.deepEqual(h.place(), [],
        "a shortcut tile served only by off-route home roads must stay unbuilt");
}

// ④ Blueprint route tiles are unaffected by the neighbour rule.
{
    const h = makeHarness(source, row(8, 21, 23), {roads: [[22, 7]], blueprintTiles: [[22, 8]]});
    assert.ok(h.place().includes("HOME:22:8"),
        "blueprint route tiles must keep being planned regardless of neighbours");
}

// Negative control: restoring the old "any adjacent road suppresses" rule must
// make ① and ② fail, i.e. these assertions really pin the fix.
{
    const old = source.replace('if(routeTiles.has(p.roomName+":"+x+":"+y)) return false;',
        'if(routeTiles.has(p.roomName+":"+x+":"+y)) return true;');
    assert.ok(old !== source, "negative control must actually patch the new rule");
    const one = makeHarness(old, row(8, 20, 30), {roads: [[24, 8], [26, 8]]});
    assert.ok(!one.place().includes("HOME:25:8"),
        "old rule must reproduce the permanent gap");
    const two = makeHarness(old, row(8, 21, 23), {roads: [[23, 8], [22, 7]]});
    assert.ok(!two.place().includes("HOME:22:8"),
        "old rule must reproduce the permanent gap");
}

console.log("outer-road-home-gap.test.cjs: ok");
