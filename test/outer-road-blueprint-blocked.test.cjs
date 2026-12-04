// Regression: a route tile reserved by the blueprint (a planned non-road
// structure) can never hold a road, so it must not keep the route "incomplete".
//
// Field evidence (shard2 E51S26, 2026-12-04): (12,19) is the blueprint's third
// spawn while the room is RCL7 (limit 2). placeOuterRoadSites refuses the tile by
// design, but outerRoadComplete still counted it as a gap, so both E51S27 mine
// routes stayed roadComplete=false forever and kept spawning road builders.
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

function makeHarness(text, {structures = [], blockedTiles = []} = {}) {
    const blocked = new Set(blockedTiles.map(([x, y]) => x + ":" + y));
    const room = {
        name: "HOME",
        memory: {},
        lookForAt(type, x, y) {
            return type === "structures"
                ? structures.filter(s => s.x === x && s.y === y) : [];
        },
    };
    const context = {
        STRUCTURE_ROAD: "road",
        LOOK_STRUCTURES: "structures",
        LOOK_CONSTRUCTION_SITES: "sites",
        OUTER_ROAD_KEEP_HITS: 0.5,
        blocked,
        Game: {time: 500, rooms: {HOME: room}},
        console: {log() {}},
    };
    context.global = context;
    const methodSrc = extractMethod(text, "outerRoadComplete(data, force) {");
    const constantSrc = extractConst(text, "OUTER_ROAD_KEEP_HITS");
    vm.runInNewContext(constantSrc + "\nvar pro = {"
        + methodSrc + ",\n"
        + "getOuterRoadPath(data) { return data.path; },\n"
        + "outerRoadContainerTile() { return false; },\n"
        + "outerRoadSourceContainerTileSet() { return new Set(); },\n"
        + "outerRoadCanShareTile() { return true; },\n"
        + "outerRoadSkipsHomeShortcut() { return false; },\n"
        + "roadBlockedByBlueprint(p) { return blocked.has(p.x + \":\" + p.y); }\n"
        + "};", context, {filename: "outer-road-blueprint-blocked.vm.js"});
    return {pro: context.pro, context};
}

const pt = (x, y) => ({roomName: "HOME", x, y});
const road = (x, y, hits = 5000, hitsMax = 5000) => ({
    structureType: "road", x, y, hits, hitsMax,
});

// ① Blueprint-reserved tile without a road: the route counts as complete.
{
    const h = makeHarness(source, {structures: [road(10, 10)], blockedTiles: [[12, 19]]});
    const data = {path: [pt(10, 10), pt(12, 19)], roadCompleteTick: 0};
    assert.equal(h.pro.outerRoadComplete(data, true), true,
        "a blueprint-reserved tile must not keep the route incomplete");
    assert.equal(data.roadComplete, true);
}

// ② An ordinary missing tile still reports incomplete.
{
    const h = makeHarness(source, {structures: [road(10, 10)]});
    const data = {path: [pt(10, 10), pt(12, 19)], roadCompleteTick: 0};
    assert.equal(h.pro.outerRoadComplete(data, true), false,
        "a plain missing road tile must still report incomplete");
}

// ③ A decayed road still reports incomplete even next to a reserved tile.
{
    const h = makeHarness(source, {structures: [road(10, 10, 1000)], blockedTiles: [[12, 19]]});
    const data = {path: [pt(10, 10), pt(12, 19)], roadCompleteTick: 0};
    assert.equal(h.pro.outerRoadComplete(data, true), false,
        "a road below the keep-hits threshold must still report incomplete");
}

// ④ Border tiles stay exempt.
{
    const h = makeHarness(source, {structures: [road(10, 10)]});
    const data = {path: [pt(10, 10), pt(0, 10)], roadCompleteTick: 0};
    assert.equal(h.pro.outerRoadComplete(data, true), true);
}

// Negative control: dropping the new exemption must reproduce the permanent
// "incomplete" state for ①.
{
    const old = source.replace(/^[ \t]*if \(pro\.roadBlockedByBlueprint\(p\)\) continue;\r?\n/m, "");
    assert.notEqual(old, source, "negative control must actually remove the exemption");
    const h = makeHarness(old, {structures: [road(10, 10)], blockedTiles: [[12, 19]]});
    const data = {path: [pt(10, 10), pt(12, 19)], roadCompleteTick: 0};
    assert.equal(h.pro.outerRoadComplete(data, true), false,
        "old behaviour must report the reserved tile as a gap");
}

console.log("outer-road-blueprint-blocked.test.cjs: ok");
