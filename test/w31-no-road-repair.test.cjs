// W31N51 特殊防守房**禁止修路**（用户 2026-12-03：「这段时间都不准修」）。
//
// 塔的和平维护列表 `needRepairsRoomMap` 原本包含 structMap 上的道路；
// SPECIAL_DEFENSE.shard2.W31N51.noRoadRepair=true 后，道路必须被排除，
// 塔电优先消耗敌人/守墙。普通房（无特殊配置）保持原行为（负对照）。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "modules/station_tower.js"), "utf8");

function load(special) {
    const ctx = {
        console: {log() {}},
        global: null,
        Game: {time: 1000, shard: {name: "shard2"}},
        Memory: {rooms: {}},
        Creep: function () {},
        StructureTower: function () {},
        STRUCTURE_WALL: "constructedWall",
        STRUCTURE_RAMPART: "rampart",
        STRUCTURE_ROAD: "road",
        RESOURCE_ENERGY: "energy",
        LOOK_STRUCTURES: "structures",
        LOOK_CONSTRUCTION_SITES: "constructionSite",
        isCpuFeatureEnabled: () => false,
        StationDefense: {
            checkSafeMode() {},
            specialConfig: () => special,
        },
        Utils: {decodePosArray: () => [{x: 10, y: 10}]},
        WarDamageCal: {calTowerDamage: () => 600},
        _: {values: o => Object.values(o || {}), keys: o => Object.keys(o || {})},
    };
    ctx.global = ctx;
    vm.runInNewContext(source, ctx, {filename: "station_tower.js"});
    return ctx;
}

function makeRoom() {
    const struct = (id, type, hits, x, y) =>
        ({id, structureType: type, hits, hitsMax: 5000, pos: {x, y}});
    return {
        name: "W31N51",
        memory: {structMap: {road: "encoded"}},
        getStructures: () => [
            struct("road1", "road", 500, 10, 10),      // structMap 上的路（旧逻辑会被塔修）
            struct("road2", "road", 400, 20, 20),      // 不在 structMap 上，本来就排除
            struct("spawn1", "spawn", 3000, 25, 25),   // 60% 血，需要维护
        ],
    };
}

// ① W31N51 特殊房：noRoadRepair=true ⇒ 道路不得出现在维护列表
{
    const ctx = load({noRoadRepair: true});
    const room = makeRoom();
    ctx.StationTower.update(room);
    const map = Array.from(ctx.StationTower.needRepairsRoomMap[room.name]);
    assert.deepEqual(map, ["spawn1"], "禁用修路后只维护 spawn，不修任何 road");
}

// ② 负对照：无特殊配置 ⇒ 道路仍按原逻辑维护
{
    const ctx = load(null);
    const room = makeRoom();
    ctx.StationTower.update(room);
    const map = Array.from(ctx.StationTower.needRepairsRoomMap[room.name]);
    assert.equal(map.includes("road1"), true, "普通房/未配置时道路仍进维护列表");
    assert.equal(map[0], "road1", "原逻辑按血量比例排序，路的优先级最高");
}

console.log("W31N51 no-road-repair checks passed");
