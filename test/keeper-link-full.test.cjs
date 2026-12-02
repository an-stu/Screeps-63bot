// link 满时 keeper 仍要能采完源：transfer 到容器 + 同 tick harvest。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "modules", "station_sources.js"), "utf8");

const CONSTANTS = {
    OK: 0, ERR_NOT_OWNER: -1, ERR_NO_PATH: -2, ERR_BUSY: -4, ERR_INVALID_TARGET: -7,
    ERR_NOT_IN_RANGE: -9, ERR_NO_BODYPART: -12, ERR_NOT_ENOUGH_ENERGY: -6, ERR_FULL: -8,
    MOVE: "move", WORK: "work", CARRY: "carry", ATTACK: "attack", HEAL: "heal",
    TOUGH: "tough", RANGED_ATTACK: "ranged_attack", CLAIM: "claim",
    LOOK_STRUCTURES: "structures", LOOK_CREEPS: "creeps", LOOK_POWER_CREEPS: "powerCreeps",
    LOOK_ENERGY: "energy", LOOK_TOMBSTONES: "tombstones",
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
    TERRAIN_MASK_WALL: 1,
};

function load() {
    const ctx = {
        ...CONSTANTS,
        console: {log() {}},
        isSaveCpu: false,
        _: {values: o => Object.keys(o || {}).map(k => o[k])},
        Game: {time: 100000, cpu: {bucket: 10000}, shard: {name: "shard3"},
            getObjectById: () => null, creeps: {}, rooms: {},},
        Memory: {rooms: {}},
        Creep: function () {},
        RoomPosition: function (x, y, roomName) { return {x, y, roomName}; },
        StationMineral: {stationName: "stationMineral"},
        StationHive: {trySpawn: () => "newKeeper"},
        UtilsTask: {task: (t, n) => ({id: t.id, taskName: n}), taskData: n => ({taskName: n})},
        PathFinder: {search: () => ({path: [0, 1, 2]})},
        MIN_CPU: false,
    };
    ctx.global = ctx;
    vm.runInNewContext(src, ctx, {filename: "station_sources.js"});
    return ctx;
}

function pos(x, y) {
    return {
        x, y, roomName: "W1N1",
        getRangeTo(other) {
            let o = other.pos || other;
            return Math.max(Math.abs(this.x - o.x), Math.abs(this.y - o.y));
        },
        isNearTo(other) { return this.getRangeTo(other) <= 1; },
        isEqualTo(other) {
            let o = other.pos || other;
            return this.x === o.x && this.y === o.y;
        },
        lookFor() { return []; },
    };
}

const containerPos = pos(10, 10);

function keeper(ctx, linkEnergy) {
    const p = containerPos;
    const source = {id: "src1", pos: p, energy: 3000, energyCapacity: 3000, ticksToRegeneration: 300};
    const container = {
        id: "cnt", pos: p, hits: 1000, hitsMax: 1000,
        store: {energy: 463, getFreeCapacity: () => 1537, getUsedCapacity: () => 463},
    };
    const link = {
        id: "link", pos: pos(11, 10), hits: 1000, hitsMax: 1000,
        store: {energy: linkEnergy, getFreeCapacity: () => 800 - linkEnergy,
            getUsedCapacity: () => linkEnergy},
    };
    const calls = [];
    const creep = {
        name: "keeper", ticksToLive: 1000, room: {name: "W1N1", memory: ctx.Memory.rooms.W1N1},
        x: p.x, y: p.y, pos: p,
        body: [{type: "work"}, {type: "carry"}, {type: "move"}], memory: {
            role: "harvestEnergyKeeper", keeperCsId: "none",
            tasks: [{taskName: "harvestEnergyKeeper", id: "src1", roomName: "W1N1"}],
        },
        store: {energy: 400, getFreeCapacity: () => 0, getUsedCapacity: () => 400},
        headTask() { return this.memory.tasks[0]; },
        getPartCnt(type) { return type === "work" ? 26 : type === "carry" ? 8 : 0; },
        harvest(target) { calls.push(["harvest", target.id]); return 0; },
        transfer(target, res) { calls.push(["transfer", target.id]); return 0; },
        withdraw(target, res) { calls.push(["withdraw", target.id]); return 0; },
        build(target) { calls.push(["build", target.id]); return 0; },
        repair(target) { calls.push(["repair", target.id]); return 0; },
        pickup(target) { calls.push(["pickup", target.id]); return 0; },
        moveTo(target) { calls.push(["moveTo", target.id]); return 0; },
        goTo(target) { calls.push(["goTo", target.id]); return 0; },
        getActiveBodyparts(type) { return type === "work" ? 26 : type === "carry" ? 8 : 0; },
    };
    const objects = {src1: source, cnt: container, link: link};
    ctx.Game.getObjectById = id => objects[id] || null;
    ctx.Memory.rooms.W1N1 = {
        stationSources: {src1: {id: "src1", roomName: "W1N1", container: "cnt", link: "link"}},
    };
    return {creep, calls};
}

{
    const ctx = load();
    const {creep, calls} = keeper(ctx, 800);
    ctx.Creep.prototype.harvestEnergyKeeper.call(creep);
    assert.ok(calls.some(c => c[0] === "harvest"), "满载时仍要尝试 harvest（供 next tick 或 transfer 后使用）");
    assert.ok(calls.some(c => c[0] === "transfer" && c[1] === "cnt"),
        "link 满时必须把能量倒进有空间的容器，不能停在 ERR_FULL");
    assert.ok(!calls.some(c => c[0] === "transfer" && c[1] === "link"),
        "link 已满时不能继续 transfer link");
}

{
    const ctx = load();
    const {creep, calls} = keeper(ctx, 700);
    ctx.Creep.prototype.harvestEnergyKeeper.call(creep);
    assert.ok(calls.some(c => c[0] === "harvest"), "link 未满时 harvest 与 transfer 同 tick 并存");
    assert.ok(calls.some(c => c[0] === "transfer" && c[1] === "link"),
        "link 未满时照常 transfer link");
    assert.ok(!calls.some(c => c[0] === "transfer" && c[1] === "cnt"),
        "link 未满时不应改倒容器");
}

console.log("keeper link-full fallback: harvest + container transfer");
