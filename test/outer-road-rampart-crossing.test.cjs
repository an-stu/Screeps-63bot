// Regression for home-room ramparts crossed by cached outer-mining routes.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const src = fs.readFileSync(path.join(__dirname, "..", "modules", "station_sources.js"), "utf8");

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

const methods = [
    "structMapPositions(value) {",
    "dc(c) {",
    "outerRoadStructureWalkable(s) {",
    "outerRoadCanShareTile(structures) {",
    "outerRoadTileWalkable(structures) {",
    "outerRoadReservedContainerTileSet(room) {",
    "outerRoadContainerTile(room, x, y) {",
    "outerRoadSourceContainerTileSet(room) {",
    "blueprintWalkableSet(room) {",
    "getOuterRoadPath(data) {",
    "ensureOuterRoadContainerSite(data, spawnRoom) {",
    "outerRoadSkipsHomeShortcut(room, p, routeTiles) {",
    "placeOuterRoadSites(data, spawnRoom) {",
    "outerRoadSiteCount(data, visibleOnly=false) {",
    "cleanupOuterRoadSites(data, spawnRoom) {",
    "outerRoadComplete(data, force) {",
    "roadBlockedByBlueprint(pos) {",
].map(header => extractMethod(src, header));

const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const encodePath = points => {
    const rooms = [];
    const indices = new Map();
    const body = points.map(p => {
        if (!indices.has(p.roomName)) {
            indices.set(p.roomName, rooms.length);
            rooms.push(p.roomName);
        }
        return alphabet[indices.get(p.roomName)] + alphabet[p.x] + alphabet[p.y];
    }).join("");
    return rooms.join(",") + ";" + body;
};

const point = (x, y, roomName) => ({x, y, roomName});
const homeName = "E48S19";
const rampartTile = point(22, 6, homeName);
const extensionTile = point(23, 6, homeName);
const structures = [{structureType: "rampart", my: true, pos: rampartTile}];
const sites = [];
const source = {pos: point(5, 5, homeName)};
const home = {
    name: homeName,
    memory: {structMap: {
        rampart: [[22, 6]],
        extension: [[23, 6]],
        container: [[6, 5], [11, 10]],
    }},
    controller: {my: true, pos: point(10, 10, homeName)},
    constructionSite: sites,
    getStructures: () => structures,
    find(type) {
        if (type === 104) return [source];
        if (type === 102) return sites;
        return [];
    },
    lookForAt(type, x, y) {
        const list = type === "structures" ? structures : type === "sites" ? sites : [];
        return list.filter(e => e.pos.x === x && e.pos.y === y);
    },
    createConstructionSite(x, y, structureType) {
        const at = {structureType, pos: point(x, y, homeName), remove() {
            const i = sites.indexOf(this);
            if (i >= 0) sites.splice(i, 1);
        }};
        sites.push(at);
        return 0;
    },
};

const sandbox = {
    STRUCTURE_ROAD: "road", STRUCTURE_CONTAINER: "container",
    STRUCTURE_RAMPART: "rampart", STRUCTURE_EXTENSION: "extension",
    LOOK_STRUCTURES: "structures", LOOK_CONSTRUCTION_SITES: "sites",
    FIND_SOURCES: 104, FIND_MY_CONSTRUCTION_SITES: 102,
    OUTER_ROAD_SITE_REFRESH: 25, OUTER_ROAD_SITE_BATCH: 10,
    OUTER_ROAD_SITE_ROOM_LIMIT: 100, OUTER_ROAD_KEEP_HITS: 0.5,
    OK: 0, ERR_FULL: -8,
    Utils: {decodePosArray: value => value},
    Game: {time: 100, rooms: {[homeName]: home}, getObjectById: () => null},
    Memory: {rooms: {}},
    _: {values: object => Object.keys(object || {}).map(key => object[key])},
    RoomPosition: function (x, y, roomName) { return point(x, y, roomName); },
    console: {log() {}},
};
sandbox.global = sandbox;
vm.runInNewContext("var pro = {" + methods.join(",\n") + "};", sandbox);
const pro = sandbox.pro;
pro.stationName = "stationSources";

// An active compact cached route crosses the blueprint's planned home rampart
// at the observed E48S19 (22,6) tile. It remains road-eligible, while a planned
// extension and source/controller container work tiles remain excluded.
const mineA = {
    id: "mine-a", roomName: "E49S19",
    roadPathStr: encodePath([point(49, 10, "E49S19"), rampartTile, extensionTile]),
};
const activePath = pro.getOuterRoadPath(mineA);
assert.ok(activePath.some(p => p.roomName === homeName && p.x === 22 && p.y === 6),
    "the cached outer route must contain the planned-rampart crossing");
assert.equal(pro.roadBlockedByBlueprint(rampartTile), false,
    "a blueprint-planned rampart must remain eligible for an outer-road site");
assert.equal(pro.roadBlockedByBlueprint(extensionTile), true,
    "a genuine planned extension must continue to block roads");
assert.equal(pro.roadBlockedByBlueprint(point(6, 5, homeName)), true,
    "the planned source-container work tile must remain excluded");
assert.equal(pro.roadBlockedByBlueprint(point(11, 10, homeName)), true,
    "the planned controller-container work tile must remain excluded");

// A friendly rampart can coexist with a road. The route should place the road
// over it, skip the planned extension, and report the rampart crossing as
// incomplete until the road itself has been built.
assert.equal(pro.placeOuterRoadSites(mineA, {name: homeName}), 1,
    "the route should create a road site under the existing friendly rampart only");
assert.equal(sites.length, 1);
assert.deepEqual([sites[0].pos.x, sites[0].pos.y], [22, 6]);
const completionData = {
    id: "completion", roomName: "E49S19", roadPathStr: encodePath([rampartTile]),
};
assert.equal(pro.outerRoadComplete(completionData, true), false,
    "a rampart alone must not satisfy road completion");
structures.push({structureType: "road", pos: rampartTile, hits: 5000, hitsMax: 5000});
assert.equal(pro.outerRoadComplete(completionData, true), true,
    "the rampart crossing becomes complete once its road is built");

// The placement policy will not make a parallel road beside the existing
// home road. This intentional gap may not pin the repair carrier forever.
{
    const shortcut=point(22,7,homeName);
    const route={id:"shortcut",roomName:"E49S19",pathOriginRoom:homeName,roadPathStr:encodePath([shortcut])};
    assert.equal(pro.placeOuterRoadSites(route,{name:homeName}),0,"keep avoiding duplicate home roads");
    assert.equal(pro.outerRoadComplete(route,true),true,"an intentionally unbuilt shortcut is not a repair backlog");
    home.createConstructionSite(shortcut.x,shortcut.y,"road");
    assert.equal(pro.outerRoadComplete(route,true),false,"an actual site on the route still needs completing");
    sites.at(-1).remove();
    structures.push({structureType:"road",pos:shortcut,hits:200,hitsMax:5000});
    assert.equal(pro.outerRoadComplete(route,true),false,"a damaged road on the route still needs repair");
    structures.pop();
}

// Public ramparts are walkable for everyone; private hostile ones still block.
{
    const publicRampart = {structureType: "rampart", my: false, isPublic: true,
        pos: point(25, 6, homeName)};
    const privateRampart = {structureType: "rampart", my: false, isPublic: false,
        pos: point(26, 6, homeName)};
    assert.equal(pro.outerRoadTileWalkable([publicRampart]), true,
        "a public rampart must remain walkable for the outer road");
    assert.equal(pro.outerRoadCanShareTile([publicRampart]), true,
        "a road may share a public rampart tile");
    assert.equal(pro.outerRoadTileWalkable([privateRampart]), false,
        "a private hostile rampart must still block the route");
}

// Route B belongs to a mine recorded under a different Memory.rooms entry but
// shares the same home. Cleaning route A must preserve B's site and remove a
// genuine off-route road site in that home.
const routeBTile = point(24, 6, homeName);
const mineB = {
    id: "mine-b", roomName: "E50S19",
    roadPathStr: encodePath([point(11, 10, "E50S19"), routeBTile]),
};
sandbox.Memory.rooms.E49S19 = {stationSources: {"mine-a": mineA}};
sandbox.Memory.rooms.E50S19 = {stationSources: {"mine-b": mineB}};
const routeBSite = {structureType: "road", pos: routeBTile, removed: false,
    remove() { this.removed = true; }};
const offRouteSite = {structureType: "road", pos: point(30, 30, homeName), removed: false,
    remove() { this.removed = true; }};
sites.splice(0, sites.length, routeBSite, offRouteSite);
pro.cleanupOuterRoadSites(mineA, {name: homeName});
assert.equal(routeBSite.removed, false,
    "cleanup must preserve another mine's route site in the shared home room");
assert.equal(offRouteSite.removed, true,
    "cleanup must still remove a road site outside every active route");

console.log("outer-road rampart crossings remain road-eligible and protected");
