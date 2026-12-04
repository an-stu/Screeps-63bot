// Regression coverage for bounded, source-to-home outer-road site batches.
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

function extractConst(name) {
    const match = source.match(new RegExp("^const " + name + " = [^;]+;", "m"));
    assert.ok(match, "missing const " + name);
    return match[0];
}

const methodSrc = [
    "outerRoadSkipsHomeShortcut(room, p, routeTiles) {",
    "placeOuterRoadSites(data, spawnRoom) {",
    "outerRoadSiteCount(data, visibleOnly=false) {",
].map(header => extractMethod(source, header));
const constantSrc = [
    "OUTER_ROAD_SITE_BATCH",
    "OUTER_ROAD_SITE_REFRESH",
    "OUTER_ROAD_SITE_ROOM_LIMIT",
].map(extractConst);

assert.equal(Number(constantSrc[0].match(/=\s*(\d+)/)[1]), 20,
    "outer-road site batches must remain capped at 20");

const key = p => p.roomName + ":" + p.x + ":" + p.y;
const batchKeys = batch => JSON.parse(JSON.stringify(batch || [])).map(([room, x, y]) => room + ":" + x + ":" + y);
const site = (roomName, x, y) => ({
    my: true, structureType: "road", pos: {roomName, x, y},
});

function makeHarness(route, visibleRooms = [...new Set(route.map(p => p.roomName))]) {
    const sites = {};
    const structures = {};
    const rooms = {};
    const createCalls = [];
    for (const name of new Set(route.map(p => p.roomName))) {
        sites[name] = [];
        structures[name] = [];
        if (!visibleRooms.includes(name)) continue;
        rooms[name] = {
            name,
            memory: {},
            find(type) {
                return type === 102 ? sites[name] : [];
            },
            lookForAt(type, x, y) {
                const list = type === "structures" ? structures[name]
                    : type === "sites" ? sites[name] : [];
                return list.filter(item => item.pos.x === x && item.pos.y === y);
            },
            createConstructionSite(x, y, structureType) {
                createCalls.push(name + ":" + x + ":" + y);
                sites[name].push({
                    my: true, structureType, pos: {roomName: name, x, y},
                });
                return 0;
            },
        };
    }

    const context = {
        route,
        STRUCTURE_ROAD: "road",
        LOOK_STRUCTURES: "structures",
        LOOK_CONSTRUCTION_SITES: "sites",
        FIND_MY_CONSTRUCTION_SITES: 102,
        OK: 0, ERR_FULL: -8,
        Game: {time: 100, rooms},
        console: {log() {}},
    };
    context.global = context;
    vm.runInNewContext(constantSrc.join("\n") + "\nvar pro = {"
        + methodSrc.join(",\n") + ",\n"
        + "getOuterRoadPath(data) { return route; },\n"
        + "ensureOuterRoadContainerSite() {},\n"
        + "outerRoadContainerTile() { return false; },\n"
        + "blueprintWalkableSet() { return {has() { return true; }}; },\n"
        + "outerRoadCanShareTile() { return true; },\n"
        + "roadBlockedByBlueprint() { return false; }\n"
        + "};", context, {filename: "outer-road-site-batch.vm.js"});
    return {pro: context.pro, context, sites, structures, createCalls};
}

function routeAcrossHome() {
    const source = Array.from({length: 22}, (_, i) => ({roomName: "SRC", x: 10 + i, y: 20}));
    const home = Array.from({length: 5}, (_, i) => ({roomName: "HOME", x: 10 + i, y: 20}));
    return source.concat(home);
}

function completeBatch(harness, batch) {
    for (const [roomName, x, y] of batch) {
        const existing = harness.sites[roomName].findIndex(s => s.pos.x === x && s.pos.y === y);
        if (existing >= 0) harness.sites[roomName].splice(existing, 1);
        harness.structures[roomName].push({structureType: "road", pos: {roomName, x, y}});
    }
}

// The cached path order starts at the source and progresses toward home; the
// first call accepts exactly the first 20 eligible coordinates in that order.
{
    const route = routeAcrossHome();
    const h = makeHarness(route);
    const data = {roomName: "SRC", id: "mine"};
    assert.equal(h.pro.placeOuterRoadSites(data, {name: "HOME"}), 20);
    assert.deepEqual(h.createCalls, route.slice(0, 20).map(key));
    assert.equal(h.createCalls[0], "SRC:10:20", "placement begins at the source-side end of the cached route");
    assert.equal(route[route.length - 1].roomName, "HOME");
    assert.equal(batchKeys(data.roadSiteBatch).length, 20);
}

// Sites placed in a batch still count as pending if their room becomes blind.
// Do not top it up from a later visible room while the earlier batch is unseen.
{
    const route = routeAcrossHome();
    const h = makeHarness(route);
    const data = {roomName: "SRC", id: "mine"};
    assert.equal(h.pro.placeOuterRoadSites(data, {name: "HOME"}), 20);
    const pending = batchKeys(data.roadSiteBatch);
    delete h.context.Game.rooms.SRC;
    h.context.Game.time += 101;
    assert.equal(h.pro.outerRoadSiteCount(data), -1, "default count remains partially blind when any route room is unseen");
    assert.equal(h.pro.outerRoadSiteCount(data, true), 0, "visible-only count does not invent sites in unseen rooms");
    assert.equal(h.pro.placeOuterRoadSites(data, {name: "HOME"}), undefined);
    assert.equal(h.createCalls.length, 20, "an unseen pending batch must not be replenished from visible home tiles");
    assert.deepEqual(batchKeys(data.roadSiteBatch), pending, "pending positions survive loss of vision");
}

// Once the previous batch is built, the next closest coordinates are selected;
// after the final batch is built, its tracking state is cleared.
{
    const route = routeAcrossHome();
    const h = makeHarness(route);
    const data = {roomName: "SRC", id: "mine"};
    assert.equal(h.pro.placeOuterRoadSites(data, {name: "HOME"}), 20);
    completeBatch(h, JSON.parse(JSON.stringify(data.roadSiteBatch)));
    h.context.Game.time += 101;
    assert.equal(h.pro.placeOuterRoadSites(data, {name: "HOME"}), route.length - 20);
    assert.deepEqual(h.createCalls.slice(20), route.slice(20).map(key),
        "after completion, placement resumes at the next closest unbuilt tile");
    assert.deepEqual(batchKeys(data.roadSiteBatch), route.slice(20).map(key));
    completeBatch(h, JSON.parse(JSON.stringify(data.roadSiteBatch)));
    h.context.Game.time += 101;
    assert.equal(h.pro.placeOuterRoadSites(data, {name: "HOME"}), 0);
    assert.equal(data.roadSiteBatch, undefined, "completed batches must no longer remain tracked");
}

// Existing route sites block another batch and are left untouched; unrelated
// off-route sites do not count toward the route or get deleted.
{
    const route = routeAcrossHome();
    const h = makeHarness(route);
    const onRoute = site("SRC", route[0].x, route[0].y);
    const offRoute = site("SRC", 40, 40);
    h.sites.SRC.push(onRoute, offRoute);
    const data = {roomName: "SRC", id: "mine"};
    assert.equal(h.pro.outerRoadSiteCount(data, true), 1,
        "only the construction site on an exact cached-route tile is counted");
    assert.equal(h.pro.placeOuterRoadSites(data, {name: "HOME"}), undefined,
        "a preexisting on-route site blocks creating a replacement batch");
    assert.equal(h.createCalls.length, 0);
    assert.ok(h.sites.SRC.includes(onRoute), "the preexisting route site is not deleted");
    assert.ok(h.sites.SRC.includes(offRoute), "off-route construction sites are not deleted");

    const offRouteOnly = makeHarness(route);
    offRouteOnly.sites.SRC.push(site("SRC", 40, 40));
    const offRouteData = {roomName: "SRC", id: "mine"};
    assert.equal(offRouteOnly.pro.outerRoadSiteCount(offRouteData, true), 0,
        "an off-route site does not block a route batch");
    assert.equal(offRouteOnly.pro.placeOuterRoadSites(offRouteData, {name: "HOME"}), 20);
    assert.equal(offRouteOnly.sites.SRC.length, 21, "the unrelated site remains while route sites are added");
}

// A blind room is a hard stop in cached source-to-home order: never skip past
// closer unseen tiles to build farther along the route.
{
    const route = [
        ...Array.from({length: 3}, (_, i) => ({roomName: "SRC", x: 10 + i, y: 20})),
        ...Array.from({length: 4}, (_, i) => ({roomName: "MID", x: 20 + i, y: 20})),
        ...Array.from({length: 5}, (_, i) => ({roomName: "HOME", x: 10 + i, y: 20})),
    ];
    const h = makeHarness(route, ["SRC", "HOME"]);
    const data = {roomName: "SRC", id: "mine"};
    assert.equal(h.pro.placeOuterRoadSites(data, {name: "HOME"}), 3);
    assert.deepEqual(h.createCalls, route.slice(0, 3).map(key));
    assert.equal(h.createCalls.some(k => k.startsWith("HOME:")), false,
        "no farther home-side site may leapfrog the first blind route room");
}

console.log("outer-road-site-batch.test.cjs: ok");
