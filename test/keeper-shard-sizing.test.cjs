// Shard-specific energy-keeper sizing and CPU throttle regression.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "modules/station_sources.js"), "utf8");

if (!Array.prototype.head) {
    Object.defineProperty(Array.prototype, "head", {
        value: function () { return this.length ? this[0] : undefined; },
        enumerable: false, configurable: true, writable: true,
    });
}

const constants = {
    OK: 0, ERR_NOT_OWNER: -1, ERR_NO_PATH: -2, ERR_BUSY: -4, ERR_INVALID_TARGET: -7,
    ERR_NOT_IN_RANGE: -9, ERR_NO_BODYPART: -12, ERR_NOT_ENOUGH_ENERGY: -6,
    MOVE: "move", WORK: "work", CARRY: "carry", TOUGH: "tough", CLAIM: "claim",
    ATTACK: "attack", HEAL: "heal", RANGED_ATTACK: "ranged_attack",
    LOOK_STRUCTURES: "structures", LOOK_CREEPS: "creeps", LOOK_SOURCES: "sources",
    STRUCTURE_KEEPER_LAIR: "keeperLair", STRUCTURE_INVADER_CORE: "invaderCore",
    STRUCTURE_RAMPART: "rampart", STRUCTURE_CONTAINER: "container",
    STRUCTURE_EXTENSION: "extension", STRUCTURE_SPAWN: "spawn", STRUCTURE_TOWER: "tower",
    STRUCTURE_STORAGE: "storage", STRUCTURE_TERMINAL: "terminal", STRUCTURE_LINK: "link",
    STRUCTURE_LAB: "lab", STRUCTURE_FACTORY: "factory", STRUCTURE_EXTRACTOR: "extractor",
    STRUCTURE_POWER_BANK: "powerBank", STRUCTURE_POWER_SPAWN: "powerSpawn",
    FIND_HOSTILE_CREEPS: 101, FIND_MY_CREEPS: 102, FIND_HOSTILE_STRUCTURES: 103,
    FIND_SOURCES: 104, FIND_MY_STRUCTURES: 105, FIND_SOURCES_ACTIVE: 106,
    FIND_DROPPED_RESOURCES: 107, FIND_TOMBSTONES: 108, FIND_DEPOSITS: 109,
    FIND_STRUCTURES: 110, FIND_CONSTRUCTION_SITES: 111, FIND_MINERALS: 112,
    RESOURCE_ENERGY: "energy", RESOURCE_OPS: "ops", RESOURCE_POWER: "power",
    PWR_REGEN_SOURCE: 13, HARVEST_POWER: 2,
    BODYPART_COST: {move: 50, work: 100, carry: 50, attack: 80, ranged_attack: 150,
        heal: 250, claim: 600, tough: 10},
};

function loadStation({shard = "shard2", saveCpu = true, bucket = 10000, marketSettings = {}} = {}) {
    const ctx = {
        ...constants,
        console: {log() {}},
        isSaveCpu: saveCpu,
        _: {values: o => Object.keys(o || {}).map(k => o[k])},
        Game: {time: 100000, cpu: {bucket}, shard: {name: shard}, getObjectById: () => null, creeps: {}},
        Memory: {rooms: {}, marketSettings},
        Creep: function () {},
        RoomPosition: function (x, y, roomName) { return {x, y, roomName}; },
        ManagerCreeps: {
            calcBodyPart: obj => Array.isArray(obj) ? obj.flatMap(e => Array.isArray(e) ? new Array(e[1]).fill(e[0]) : [e]) : Object.keys(obj).flatMap(k => new Array(obj[k]).fill(k)),
            getBodyEnergyNeed: body => body.reduce((sum, part) => sum + (constants.BODYPART_COST[part] || 0), 0),
        },
        StationMineral: {stationName: "stationMineral"},
        StationHive: {trySpawn: () => "newKeeper"},
        UtilsTask: {task: (target, name) => ({id: target.id, taskName: name}), taskData: name => ({taskName: name})},
        PathFinder: {search: () => ({path: [0, 1, 2]})},
        MIN_CPU: false,
    };
    ctx.global = ctx;
    vm.runInNewContext(source, ctx, {filename: "station_sources.js"});
    return ctx;
}

function bodyFor(options, energy, isOutRoom, level = 8, data = {
    lastPowerTime: 0, lastPowerLevel: 0,
}) {
    return loadStation(options).StationSources.getHarvesterBodyConfig(energy, isOutRoom, level, {
        ...data,
    });
}

function counts(body) {
    return {
        work: body.filter(part => part === "work").length,
        move: body.filter(part => part === "move").length,
        carry: body.filter(part => part === "carry").length,
    };
}

function assertBodyLimit(body, label) {
    assert.ok(body.length <= 50, `${label} must stay within Screeps' 50-part cap (got ${body.length})`);
}

function sourceData({roomName = "W1N1", sourceId = "source", energyCapacity = 3000, hasController = true} = {}) {
    const ctx = loadStation();
    const source = {
        id: sourceId,
        energyCapacity,
        room: {name: roomName},
        pos: {x: 10, y: 10},
    };
    const room = {
        name: roomName,
        controller: hasController ? {} : undefined,
        memory: {},
        [ctx.LOOK_SOURCES]: [source],
        [ctx.STRUCTURE_CONTAINER]: [],
        [ctx.STRUCTURE_LINK]: [],
    };
    ctx.StationSources.update(room);
    return {ctx, data: room.memory.stationSources[sourceId]};
}

// Freshly visible controllerless 4,000-capacity sources are explicitly marked
// as keeper sources. Only that remote source gets the fourth 2W+MOVE group.
const keeperSource = sourceData({energyCapacity: 4000, hasController: false});
assert.equal(keeperSource.data.keeperSource, true,
    "a visible 4,000-capacity controllerless source must be tagged as keeperSource");
const keeperAt1550 = bodyFor({shard: "shard2", saveCpu: true}, 1550, true, 8, keeperSource.data);
const keeperAt1050 = bodyFor({shard: "shard2", saveCpu: true}, 1050, true, 8, keeperSource.data);
const keeperAt800 = bodyFor({shard: "shard2", saveCpu: true}, 800, true, 8, keeperSource.data);
assert.deepEqual(counts(keeperAt1550), {work: 8, move: 8, carry: 1},
    "a keeper source earns double MOVE (8W/8M/1C) without extra HEAL once the solo reaper loop is stable");
assert.equal(keeperAt1550.filter(p => p === "heal").length, 0, "keeper source body no longer includes extra HEAL");
assert.deepEqual(counts(keeperAt1050), {work: 6, move: 6, carry: 1},
    "a keeper source shrinks by whole double-MOVE groups when 1,550 energy is not available");
assert.deepEqual(counts(keeperAt800), {work: 4, move: 4, carry: 1},
    "a keeper source stays double-MOVE and shrinks groups by budget");
const ordinarySource = sourceData({energyCapacity: 3000, hasController: false});
assert.equal(ordinarySource.data.keeperSource, undefined,
    "ordinary controllerless sources must not receive the keeper-source marker");
assert.deepEqual(counts(bodyFor({shard: "shard2", saveCpu: true}, 1050, true, 8, ordinarySource.data)),
    {work: 6, move: 3, carry: 1}, "ordinary remote sources stay at the existing 6-WORK profile");

// Non-shard3 must stay at the standard 6W body even with isSaveCpu enabled and
// a remote-size override configured. The same body is used at home and remotely.
for (const isOutRoom of [false, true]) {
    const body = bodyFor({shard: "shard2", saveCpu: true, marketSettings: {outerMaxPartCnt: 9}}, 800, isOutRoom);
    assert.deepEqual(counts(body), {work: 6, move: 3, carry: 1});
    assertBodyLimit(body, `shard2 ${isOutRoom ? "remote" : "home"}`);
}

// shard3 without CPU-saving mode also uses the standard size, regardless of
// the remote override.
for (const isOutRoom of [false, true]) {
    const body = bodyFor({shard: "shard3", saveCpu: false, marketSettings: {outerMaxPartCnt: 9}}, 800, isOutRoom);
    assert.deepEqual(counts(body), {work: 6, move: 3, carry: 1});
    assertBodyLimit(body, `shard3 non-save ${isOutRoom ? "remote" : "home"}`);
}

// The large profile is exclusive to shard3 CPU-saving mode. At RCL8 it keeps
// the 28W home / 10W remote configurations; below RCL8 it is capped at 8W.
const largeHome = bodyFor({shard: "shard3", saveCpu: true}, 12900, false, 8);
const largeRemote = bodyFor({shard: "shard3", saveCpu: true}, 12900, true, 8);
const lowLevelHome = bodyFor({shard: "shard3", saveCpu: true}, 1200, false, 7);
const lowLevelRemote = bodyFor({shard: "shard3", saveCpu: true}, 1200, true, 7);
assert.deepEqual(counts(largeHome), {work: 28, move: 14, carry: 8});
assert.deepEqual(counts(largeRemote), {work: 10, move: 5, carry: 1});
assert.deepEqual(counts(lowLevelHome), {work: 8, move: 4, carry: 1});
assert.deepEqual(counts(lowLevelRemote), {work: 8, move: 4, carry: 1});
for (const [label, body] of [["large home", largeHome], ["large remote", largeRemote],
    ["low-level home", lowLevelHome], ["low-level remote", lowLevelRemote]]) {
    assertBodyLimit(body, label);
}

// The standard three-group profile shrinks only by whole affordable groups:
// 750 buys two groups (4W), 300 buys one (2W), and <300 buys nothing.
for (const energy of [750, 300, 299]) {
    const body = bodyFor({shard: "shard2", saveCpu: true}, energy, false, 8);
    const expectedWork = energy === 750 ? 4 : energy === 300 ? 2 : 0;
    assert.equal(counts(body).work, expectedWork, `${energy} energy should yield ${expectedWork} WORK`);
    assertBodyLimit(body, `affordability ${energy}`);
}

// A newly visible outer room can reach keeper dispatch before StationSources.update
// has registered its source table. Both a missing room entry and a missing table
// must wait safely rather than aborting the outer-economy pass.
for (const memory of [{}, {W1N1: {}}]) {
    const ctx = loadStation();
    ctx.Memory.rooms = memory;
    assert.doesNotThrow(() => ctx.StationSources.trySpawnOuterHarKeeper("W1N1", {}),
        "outer keeper dispatch must tolerate missing room/stationSources memory");
}

// CPU harvesting throttling must be inactive on shard2, and on shard3 may only
// skip when the current active WORK rate meets or exceeds source regeneration.
const makeCpuCreep = activeWork => ({
    ticksToLive: 1499, // odd: candidate skip tick when the bucket is low
    getActiveBodyparts: part => part === "work" ? activeWork : 0,
});
const energySource = {energyCapacity: 4000};
const station = {lastPowerTime: 0, lastPowerLevel: 0};
const standardContext = loadStation({shard: "shard2", saveCpu: true, bucket: 4000});
assert.equal(standardContext.StationSources.skipKeeperHarvestForCpu(makeCpuCreep(26), energySource, station), false,
    "non-shard3 keepers must not enter the large-body CPU throttle");
const shard3Context = loadStation({shard: "shard3", saveCpu: true, bucket: 4000});
assert.equal(shard3Context.StationSources.skipKeeperHarvestForCpu(makeCpuCreep(6), energySource, station), false,
    "a 6W keeper must not be throttled below the source's 13.33/tick regeneration rate");
assert.equal(shard3Context.StationSources.skipKeeperHarvestForCpu(makeCpuCreep(26), energySource, station), true,
    "a large shard3 keeper may skip when its WORK rate exceeds regeneration");
// The harvest throttle must stay active when the bucket recovers (otherwise
// every keeper resumes every-tick harvest above bucket 5000 and drains it).
const fullBucketContext = loadStation({shard: "shard3", saveCpu: true, bucket: 10000});
assert.equal(fullBucketContext.StationSources.skipKeeperHarvestForCpu(makeCpuCreep(26), energySource, station), true,
    "shard3 harvest pacing must not depend on the CPU bucket");
assert.equal(fullBucketContext.StationSources.skipKeeperHarvestForCpu({...makeCpuCreep(28), ticksToLive: 3},
    {energyCapacity: 3000}, {lastPowerTime: 100000, lastPowerLevel: 5}), true,
    "a 28W keeper covers level-5 regeneration while harvesting every other tick");

// 用户 2026-12-07（E34S29）：PWR_REGEN_SOURCE 强化后 keeper 体型按等级扩 WORK。
// 等级 3：自然 10 + 50*3/15 = 20/tick ⇒ 需 5 组（10 WORK）；等级 5 ⇒ 7 组。
{
    const regen3 = bodyFor({shard: "shard2", saveCpu: true}, 12900, false, 8,
        {lastPowerTime: 99999, lastPowerLevel: 3});
    assert.deepEqual(counts(regen3), {work: 10, move: 5, carry: 3},
        "regen level 3 needs 10 WORK (20/tick) with a fuller carry buffer");
    assertBodyLimit(regen3, "regen level 3");
    const regen5 = bodyFor({shard: "shard2", saveCpu: true}, 12900, false, 8,
        {lastPowerTime: 99999, lastPowerLevel: 5});
    assert.deepEqual(counts(regen5), {work: 14, move: 7, carry: 4},
        "regen level 5 needs 14 WORK (28/tick)");
    assertBodyLimit(regen5, "regen level 5");
    const stale = bodyFor({shard: "shard2", saveCpu: true}, 12900, false, 8,
        {lastPowerTime: 90000, lastPowerLevel: 3});
    assert.deepEqual(counts(stale), {work: 6, move: 3, carry: 1},
        "a stale regen mark (older than 3000 ticks) must not inflate the body");
    const lowEnergy = bodyFor({shard: "shard2", saveCpu: true}, 800, false, 8,
        {lastPowerTime: 99999, lastPowerLevel: 3});
    assert.deepEqual(counts(lowEnergy), {work: 6, move: 3, carry: 1},
        "affordability still caps the regen body: 800 energy buys three groups");
}

console.log("keeper shard sizing checks passed");
