// 0.78.279 回归：外矿路线只保护 keeper 的**容器格**，不再抬高矿点 3×3 整圈。
// 现场 E41S29：源 (34,11) 旁的 road (33~35,12) 全被抬到 8，路线被迫拐去 y=13；
// 用户定案「工位就是容器那格」，其余邻格恢复正常代价。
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
    "outerRoadStructureWalkable(s)",
    "outerRoadTileWalkable(structures)",
    "outerRoadSourceContainerTileSet(room)",
    "outerRoadContainerTile(room, x, y) {",
    "outerRoadReservedContainerTileSet(room) {",
    "outerRoadSourceContainerPassThroughs(path, data)",
    "outerRoadWalkable(path, data)",
    "blueprintWalkableSet(room)",
    "structMapPositions(value)",
    "    outerHomeRoom(mineRoom) {",
    "preferredOuterSourceContainerPosition(room, source)",
    "outerRoadRoomCallback(roomName, useBlueprint, homeRoom, mergePaths)",
    "outerRoadLocalDetour(path, first, last)",
    "spliceOuterRoadWorkTiles(path, crossingSig)",
    "saveOuterRoadPath(data, path, crossingSig)",
    "trimOuterRoadSourceApproach(path, data)",
    "ensureOuterRoadPath(data, spawnRoom)",
].map(h => extractMethod(src, h));

class CostMatrix {
    constructor() { this.m = new Map(); }
    set(x, y, v) { this.m.set(x + ":" + y, v); }
    get(x, y) { const v = this.m.get(x + ":" + y); return v === undefined ? 0 : v; }
    clone() { const c = new CostMatrix(); this.m.forEach((v, k) => c.m.set(k, v)); return c; }
}

const WALL = 1, SWAMP = 2;
const walls = new Set(["37:12"]);
const swamps = new Set(["38:12"]);
const terrain = {get: (x, y) => walls.has(x + ":" + y) ? WALL
    : (swamps.has(x + ":" + y) ? SWAMP : 0)};

const structures = [
    {structureType: "container", pos: {x: 33, y: 11}},
    {id: "upgC", structureType: "container", pos: {x: 30, y: 16, roomName: "E41S29"}},
    {structureType: "road", pos: {x: 33, y: 12}},
    {structureType: "road", pos: {x: 34, y: 12}},
    {structureType: "road", pos: {x: 35, y: 12}},
    {structureType: "road", pos: {x: 36, y: 12}},
    {structureType: "road", pos: {x: 36, y: 16}},
    {id: "homeRampart", structureType: "rampart", my: true, pos: {x: 25, y: 20}},
];
const sites = [
    {structureType: "road", pos: {x: 33, y: 13}},
    {structureType: "road", pos: {x: 34, y: 13}},
    {structureType: "road", pos: {x: 35, y: 13}},
    {structureType: "container", pos: {x: 21, y: 20}},
    {structureType: "container", pos: {x: 29, y: 17}},
];
const sources = [
    {id: "src1", pos: {x: 34, y: 11}},
    {id: "src2", pos: {x: 20, y: 20}},
];

const upgradeCreeps = [
    {memory: {role: "upgrader", upgradePosition: {x: 31, y: 16, controllerId: "ctrl"}}},
    {memory: {role: "worker", upgradePosition: {x: 36, y: 16, controllerId: "ctrl"}}},
];
const room = {
    name: "E41S29",
    memory: {stationUpgrade: {container: "upgC"}, structMap: {
        container: "planned", road: "plannedRoad", rampart: "plannedRampart", nuker: "plannedNuker",
    }},
    controller: {id: "ctrl", my: true, pos: {x: 30, y: 17}},
    getStructures: () => structures,
    constructionSite: sites,
    find: type => type === 104 ? sources : (type === 102 ? upgradeCreeps : []),
    lookForAt(type, x, y) {
        const list = type === "structures" ? structures : type === "sites" ? sites : [];
        return list.filter(e => e.pos.x === x && e.pos.y === y);
    },
};

const sandbox = {
    TERRAIN_MASK_WALL: WALL, TERRAIN_MASK_SWAMP: SWAMP,
    STRUCTURE_ROAD: "road", STRUCTURE_CONTAINER: "container", STRUCTURE_RAMPART: "rampart",
    LOOK_STRUCTURES: "structures", LOOK_CONSTRUCTION_SITES: "sites",
    FIND_SOURCES: 104, FIND_MY_CREEPS: 102,
    OUTER_ROAD_WORK_TILE_COST: 8,
    OUTER_ROAD_SOURCE_CONTAINER_COST: 40,
    OUTER_ROAD_PLAN_ROAD_COST: 1, OUTER_ROAD_ROAD_COST: 2,
    OUTER_ROAD_PLAIN_COST: 3, OUTER_ROAD_SWAMP_COST: 10, OUTER_ROAD_HOME_RAMPART_COST: 2,
    PathFinder: {CostMatrix},
    Utils: {decodePosArray: value => ({
        planned: [{x: 19, y: 20}, {x: 29, y: 18}],
        plannedRoad: [{x: 24, y: 20}],
        plannedRampart: [{x: 27, y: 20}],
        plannedNuker: [{x: 22, y: 20}],
    })[value] || []},
    Game: {rooms: {"E41S29": room}, flags: {}, map: {getRoomTerrain: () => terrain},
        getObjectById: id => id === "upgC" ? structures[1] : null},
    console: {log() {}},
};
sandbox.global = sandbox;
vm.runInNewContext("var pro = {" + methods.join(",\n") + "};", sandbox);
const pro = sandbox.pro;

// homeRoom 传别的房间：矿区房的容器工作格保持软惩罚 40，且不套用主房规则
const cm = pro.outerRoadRoomCallback("E41S29", true, "X1X1", undefined);

// 1) 只保护容器格本身
assert.equal(cm.get(33, 11), 40, "源旁容器格（keeper 站桩位）要高于道路和空地代价");
assert.equal(cm.get(21, 20), 40, "源容器工地格同样要软惩罚");
assert.equal(cm.get(19, 20), 40, "蓝图内尚未立工地的源容器格也要软惩罚");

// 1b) 升级容器格 + upgrader 当前站位同样保护
assert.equal(cm.get(30, 16), 40, "升级容器格（upgrader 补给位）必须抬高");
assert.equal(cm.get(29, 17), 40, "升级容器工地同样避让");
assert.equal(cm.get(29, 18), 40, "升级容器蓝图同样避让");
assert.equal(cm.get(31, 16), 8, "upgrader 当前站位（memory.upgradePosition）必须抬高");
assert.equal(cm.get(32, 16), 3, "控制器附近普通格 = 空地 3（用户 2026-12-02）");
assert.equal(cm.get(36, 16), 2, "worker 的临时升级站位不得把 road 抬高（road 固定 2）");

// 2) 原先被整圈误伤的 road / 源格恢复正常
assert.equal(cm.get(33, 12), 2, "容器隔壁的 road 不再被抬到 8（蓝图外 road = 2）");
assert.equal(cm.get(34, 12), 2);
assert.equal(cm.get(35, 12), 2);
assert.equal(cm.get(36, 12), 2);
assert.equal(cm.get(34, 11), 3, "源格本身不按容器工位惩罚（空地 3）");

// 3) 道路工地与不可走地形口径不变
assert.equal(cm.get(33, 13), 2, "道路工地按已修好的路计：蓝图外 2");
assert.equal(cm.get(37, 12), 255, "墙仍然封死");

// 3c) 蓝图代价阶梯：road 1 < 蓝图外 road 2 < 空地 3；非主房不套用主房规则
assert.equal(cm.get(24, 20), 1, "蓝图内 road = 1（最低）");
assert.equal(cm.get(27, 20), 255, "非主房蓝图里的 rampart 仍按规划墙处理");
assert.equal(cm.get(22, 20), 255, "蓝图里的其他建筑（nuker）仍是硬墙");

// 3a) 外矿 source 容器优先选 source 邻格中已有道路的那格：容器合法与 road
// 同格，keeper/容器/运输路重合，不会出现 E33S29 那种路在 35,21、容器在
// 35,23、中间空两格的错位。
{
    const preferred = pro.preferredOuterSourceContainerPosition(room, sources[0]);
    assert.ok(preferred, "必须返回一个 source 邻格");
    assert.equal(preferred.roomName, "E41S29");
    assert.equal(preferred.x, 35, "应选 source (34,11) 与路端点之间的空格 (35,11)");
    assert.equal(preferred.y, 11);
    const at = structures.filter(s => s.pos.x === preferred.x && s.pos.y === preferred.y);
    assert.ok(!at.length, "容器格本身不该是 road（road 应在它外侧）");
    assert.ok(structures.some(s => s.structureType === "road"
        && s.pos.x >= 34 && s.pos.y === 12),
        "容器要贴着 road 一侧，且 road 端点距 source 两格");
}

// 3a2) 源旁邻格裁掉：road 终点退到 2 格外，中间格留给 container。
{
    const p = (x,y,roomName = "E48S29") => ({x,y,roomName});
    const data = {roomName: "E48S29", x: 4, y: 43};
    const radial = [p(3,44), p(3,45), p(3,46), p(2,48)];
    const trimmed = pro.trimOuterRoadSourceApproach(radial, data);
    assert.deepEqual(trimmed.path.map(q => [q.x,q.y]), [[3,45],[3,46],[2,48]],
        "source 邻格 (3,44) 必须从 road 路径裁掉，road 终点到 (3,45)");
    assert.deepEqual({...trimmed.containerPos}, {x:3, y:44}, "被裁掉的邻格就是 container 位");

    const tangential = [p(33,11), p(33,12), p(33,13)];
    const keep = pro.trimOuterRoadSourceApproach(tangential, {roomName:"E48S29", x:34, y:11});
    assert.equal(keep.path.length, 3, "切线型旧路不强行改道（下一路点不贴 container 位）");

    pro.stationName = "stationSources";
    sandbox.Memory = {rooms:{}};
    sandbox.Memory.rooms.E48S29 = {stationSources: {a: {roomName:"E48S29", containerPos:{x:3,y:44}}}};
    sandbox.Game.time = 101;
    const plainRoom = {name:"E48S29", lookForAt: () => []};
    assert.equal(pro.outerRoadContainerTile(plainRoom,3,44), true,
        "预留 container 格在还没有容器/工地时也必须禁止铺路");
    assert.equal(pro.outerRoadContainerTile(plainRoom,3,45), false);
}

// 3b) 主房代价阶梯（用户 2026-12-02）：蓝图内 road 1 < 蓝图外 road 2 < 空地 3。
// 蓝图外旧路必须仍低于空地，否则重算宁可走旁边草地、随后铺出平行路
// （E58S25/E58S26 实测）。
const homeCm = pro.outerRoadRoomCallback("E41S29", true, "E41S29", undefined);
assert.equal(homeCm.get(33, 12), 2, "主房蓝图外旧路 cost 2（低于空地 3，仍被复用）");
assert.equal(homeCm.get(34, 12), 2);
assert.equal(homeCm.get(36, 16), 2, "主房其它旧路同样 cost 2");
assert.equal(homeCm.get(24, 20), 1, "蓝图内 road 仍是最低的 1");
assert.equal(homeCm.get(32, 16), 3, "主房空地 = 3");
assert.equal(homeCm.get(37, 12), 255, "墙仍然封死");

// 3b2) 主房 rampart 一律可走（2）；容器不分主房/矿区，统一按工位 40 罚
assert.equal(homeCm.get(33, 11), 40, "主房源容器格仍是工位 40（不因主房而特判）");
assert.equal(homeCm.get(30, 16), 40, "主房升级容器格同样是 40");
assert.equal(homeCm.get(25, 20), 2, "主房已建成 rampart 可走 = 2");
assert.equal(homeCm.get(27, 20), 2, "主房蓝图内 rampart 也可走 = 2（不再是 255 墙）");
assert.equal(homeCm.get(22, 20), 255, "蓝图里的其他建筑仍是硬墙");
assert.equal(homeCm.get(31, 16), 8, "专职 upgrader 站位仍按 8 保护");
assert.equal(homeCm.get(38, 12), 10, "沼泽底价 = 10（用户 2026-12-02）");
assert.equal(cm.get(38, 12), 10, "沼泽底价对矿区房同样是 10");

// E52S29: cached-route repair is local, preserves the already-built cross-room
// suffix, and never falls back to a full search for a merely occupied work tile.
{
    const point = (x,y,roomName = "E52S29") => ({x,y,roomName});
    const route = (...points) => Object.assign(points, {last() { return this.at(-1); }});
    const homePos = point(12,17,"E51S29");
    const end = point(13,17,"E51S29");
    const old = route(point(7,29),point(6,28),point(5,27),end);
    const fullSearchPath = route(point(7,29),point(7,28),point(6,27),point(5,27),end);
    const far = {id: "far", roomName: "E52S29", x: 34, y: 11, roadPathStr: "old", roadPathTick: 1};
    const near = {id: "near", roomName: "E52S29", x: 7, y: 28};
    const sourcePositions = [{pos: point(34,11)}, {pos: point(7,28)}];
    const farStructures = [
        {structureType: "road", pos: point(6,29)},
        {structureType: "extension", pos: point(7,28)},
    ];
    const farSites = [
        {structureType: "container", pos: point(35,11)},
        {structureType: "container", pos: point(6,28)},
    ];
    sandbox.Game.rooms.E52S29 = {
        name: "E52S29", memory: {}, getStructures: () => farStructures,
        lookForAt(type, x, y) {
            const list = type === "structures" ? farStructures : type === "sites" ? farSites : [];
            return list.filter(e => e.pos.x === x && e.pos.y === y);
        },
        find: k => k === sandbox.FIND_SOURCES ? sourcePositions : [],
        constructionSite: farSites,
    };
    pro.stationName = "stationSources";
    let patched;
    pro.getOuterRoadPath = data => data.roadPathStr === "patched" ? patched
        : data.roadPathStr === "invalid" ? fullSearchPath : old;
    pro.serializeOuterRoadPath = p => {
        if (p === old) return "old";
        if (p === fullSearchPath) return "invalid";
        patched = route(...p);
        return "patched";
    };
    let searches = 0;
    sandbox.PathFinder.search = (_, goal) => {
        assert.equal(goal.pos, homePos);
        assert.equal(goal.range, 1);
        searches++;
        return {path: fullSearchPath, incomplete: false};
    };
    Object.assign(sandbox, {
        Memory: {rooms: {}}, OUTER_ROAD_VALIDATE_INTERVAL: 50, OUTER_ROAD_PATH_TTL: 1000,
        RoomPosition: function (x,y,roomName) { return point(x,y,roomName); },
    });
    sandbox.Game.time = 100;
    assert.deepEqual(Array.from(pro.outerRoadSourceContainerPassThroughs(route(point(6,28),point(5,27),end),near)), [],
        "near route may still start at its own container site");
    assert.deepEqual(Array.from(pro.outerRoadSourceContainerPassThroughs(old,far)), ["E52S29:6:28"]);
    const home = {name: "E51S29",storage: {pos: homePos}};
    pro.roadBlockedByBlueprint = pos => pos.roomName === "E52S29" && pos.x === 6 && pos.y === 27;
    const localInterior = pro.outerRoadLocalDetour(old, 1, 1);
    assert.ok(Array.isArray(localInterior) && localInterior.length > 0,
        "a local detour returns only its replacement interior");
    assert.ok(!localInterior.some(p => (p.x === 7 && p.y === 29) || (p.x === 5 && p.y === 27)),
        "the local helper must exclude both unchanged anchors");
    assert.ok(localInterior.every(p => p.roomName === "E52S29"
        && Math.abs(p.x - 6) <= 3 && Math.abs(p.y - 28) <= 3),
        "the local detour must stay in the same room and within radius three");
    assert.ok(localInterior.some(p => p.x === 6 && p.y === 29),
        "the local detour cost must prefer a built road");
    assert.ok(!localInterior.some(p => (p.x === 7 && p.y === 28) || (p.x === 6 && p.y === 27)),
        "existing blockers and planned non-road tiles must be excluded");
    const repaired = pro.ensureOuterRoadPath(far, home);
    assert.equal(repaired, patched);
    assert.equal(far.roadPathStr, "patched");
    assert.ok(!repaired.some(p => p.roomName === "E52S29" && p.x === 6 && p.y === 28),
        "local repair must remove the source-container work-tile crossing");
    assert.ok(repaired.some(p => p.roomName === "E52S29" && p.x === 6 && p.y === 29),
        "equal-length alternatives prefer the already-built road");
    assert.ok(!repaired.some(p => p.roomName === "E52S29" && p.x === 7 && p.y === 28),
        "the detour must not cross an existing blocking extension");
    assert.ok(!repaired.some(p => p.roomName === "E52S29" && p.x === 6 && p.y === 27),
        "the detour must not cross a planned non-road building");
    const repairedEnd = repaired.findIndex(p => p.roomName === "E51S29");
    assert.deepEqual(Array.from(repaired.slice(repairedEnd), p => [p.roomName,p.x,p.y]),
        Array.from(old.slice(3), p => [p.roomName,p.x,p.y]),
        "local repair must preserve the exact cross-room exit/entry suffix");
    assert.equal(searches, 0, "a walkable cached route with a work-tile crossing must not run full PathFinder");
    assert.equal(pro.ensureOuterRoadPath(far, home), patched);
    assert.equal(searches, 0, "the repaired route is reused without a full search");

    // If the local area has no legal detour, keep the proven cache and still do
    // not spend a room-wide search just to resolve a soft work-tile conflict.
    const stuck = {id: "stuck", roomName: "E52S29", x: 34, y: 11,
        roadPathStr: "old", roadPathTick: 1};
    pro.roadBlockedByBlueprint = pos => pos.roomName === "E52S29"
        && Math.abs(pos.x - 6) <= 3 && Math.abs(pos.y - 28) <= 3;
    assert.equal(pro.ensureOuterRoadPath(stuck, home), old,
        "an unfixable local conflict must retain the validated cached path");
    assert.equal(stuck.roadPathStr, "old");
    assert.equal(searches, 0, "an unfixable local conflict must not invoke full PathFinder");

    // A genuinely invalid cached segment (visible non-walkable structure) still
    // follows the existing full-search recovery path.
    const invalid = {id: "invalid", roomName: "E52S29", x: 34, y: 11,
        roadPathStr: "invalid", roadPathTick: 1};
    pro.roadBlockedByBlueprint = () => false;
    assert.equal(pro.ensureOuterRoadPath(invalid, home), fullSearchPath);
    assert.equal(searches, 1, "a visible blocker on the cached route still triggers full PathFinder");

    // E33S29 现场：容器在缓存路线之后才建好，首点离容器 2 格。旧实现只校验
    // 终点 storage，导致 (35,22) 永远没有路。起点不贴容器也必须重算。
    const staleContainer = {id: "staleContainer", pos: point(34, 11, "E52S29")};
    sandbox.Game.getObjectById = id => id === "staleContainer" ? staleContainer : null;
    const stale = {id: "stale", roomName: "E52S29", x: 34, y: 11,
        container: "staleContainer", roadPathStr: "old", roadPathTick: 1};
    const beforeStale = searches;
    assert.equal(pro.ensureOuterRoadPath(stale, home), fullSearchPath);
    assert.ok(searches > beforeStale, "容器远离缓存首点时必须触发完整重寻路");
    assert.equal(stale.roadPathStr, "invalid", "旧缓存必须被丢弃并保存新路线");
}

console.log("outer road only protects the keeper's container tile");

// E33S28: rebuilding from the actual container (6,47) must not drop
// (7,46) and force another full search on every economy pass.
{
    const p=(x,y,roomName="E33S28")=>({x,y,roomName});
    const path=[p(7,46),p(8,46),p(9,45),p(15,20,"E33S29")];
    path.last=()=>path.at(-1);
    const data={x:6,y:46,roomName:"E33S28",id:"mine",container:"box"};
    const home={name:"E33S29",storage:{pos:p(15,21,"E33S29")}};
    sandbox.Game.getObjectById=()=>({pos:p(6,47)});
    let searches=0,saved;
    sandbox.PathFinder.search=()=>{ searches++; return {path,incomplete:false}; };
    pro.serializeOuterRoadPath=points=>{ saved=points; return "route"; };
    pro.getOuterRoadPath=()=>saved;
    pro.outerRoadSourceContainerPassThroughs=()=>[];
    for(let n=0;n<30;n++,sandbox.Game.time++){
        assert.equal(pro.ensureOuterRoadPath(data,home)[0].x,7);
    }
    assert.equal(searches,1,"container approach should survive repeated validation");
}
