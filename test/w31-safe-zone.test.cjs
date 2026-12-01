// W31N51 特殊防守：武装入侵时 civilian 不离开 rampart 核心区。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "modules/station_defense.js"), "utf8");

function load() {
    const ctx = {
        console: {log() {}},
        Creep: function () {},
        STRUCTURE_RAMPART: "rampart",
        FIND_MY_STRUCTURES: 105,
        FIND_HOSTILE_CREEPS: 106,
        ATTACK: "attack",
        RANGED_ATTACK: "ranged_attack",
        RESOURCE_ENERGY: "energy",
        Game: {time: 1000, cpu: {bucket: 10000}, shard: {name: "shard2"}},
        Memory: {marketSettings: {}},
        global: null,
    };
    ctx.global = ctx;
    vm.runInNewContext(`
Array.prototype.head = function () { return this.length ? this[0] : undefined; };
`, ctx);
    vm.runInNewContext(source, ctx, {filename: "station_defense.js"});
    return ctx;
}

function pos(x, y) {
    return {x, y, getRangeTo(o) { return Math.max(Math.abs(this.x - o.x), Math.abs(this.y - o.y)); }};
}

function makeRoom(hostiles = [], ramparts = [], workers = []) {
    return {
        name: "W31N51", my: true,
        storage: {pos: pos(38, 37), store: {energy: 60000}},
        getHostileCreeps: () => hostiles,
        creeps: () => workers,
        find(type, opts) {
            if (type !== 105) return [];
            return opts && opts.filter ? ramparts.filter(opts.filter) : ramparts.slice();
        },
    };
}

function makeCreep(role, x, y, room, task, obj) {
    return {
        memory: {role}, room, spawning: false, pos: pos(x, y),
        lastTask: () => task, lastTaskObj: () => obj,
        moveToCalls: [], repairCalls: [],
        moveTo(target) { this.moveToCalls.push(target); return 0; },
        repair(target) { this.repairCalls.push(target); return 0; },
    };
}

const armed = {getActiveBodyparts: t => (t === "attack" ? 1 : 0)};
{
    const ctx = load();
    const S = ctx.StationDefense;
    const rampartPos = pos(45, 28);
    const room = makeRoom([armed], [{structureType: "rampart", my: true,
        pos: rampartPos, hits: 100, hitsMax: 30000000}]);
    const outside = makeCreep("carrier", 20, 20, room, {roomName: "W31N51"}, {pos: pos(38, 37)});
    assert.equal(S.safeZoneTick(outside), true, "入侵时区外 carrier 应被接管");
    assert.equal(outside.moveToCalls.length, 1, "区外 civilian 必须往 storage 核心移动");
    assert.equal(outside.moveToCalls[0].x, 38);

    const worker = makeCreep("worker", 44, 30, room,
        {roomName: "W31N52", id: "source-outside"}, {pos: pos(35, 9)});
    assert.equal(S.safeZoneTick(worker), true, "worker 应优先修区内 rampart");
    assert.equal(worker.repairCalls.length, 1, "worker 在 rampart 3 格内应直接修");
    assert.equal(worker.repairCalls[0].pos.x, 45);

    const keeper = makeCreep("harvestEnergyKeeper", 38, 37, room,
        {roomName: "W31N51", id: "source"}, {pos: pos(35, 9)});
    assert.equal(S.safeZoneTick(keeper), true, "keeper 目标在区外时必须停下");
    assert.equal(keeper.moveToCalls[0].x, 38, "keeper 应退回核心区");

    const upgrader = makeCreep("upgrader", 44, 29, room,
        {roomName: "W31N51", id: "controller"}, {pos: pos(44, 29)});
    assert.equal(S.safeZoneTick(upgrader), false, "控制器在区内，upgrader 可以继续工作");

    assert.equal(S.civilianSpawnPaused(room), true, "武装入侵时暂停 civilian 补员");
    room._stationArmedHostiles = undefined;
    room.getHostileCreeps = () => [];
    assert.equal(S.safeZoneTick(worker), false, "敌情解除后恢复原任务");
    assert.equal(S.civilianSpawnPaused(room), false, "敌情解除后恢复补员");
}

// 多只 worker 不能全部挤在同一面 rampart（用户 2026-11-30：worker 太多互相堵路）。
{
    const ctx = load();
    const S = ctx.StationDefense;
    const rampartA = {id: "rA", structureType: "rampart", my: true, pos: pos(45, 28),
        hits: 100, hitsMax: 30000000};
    const rampartB = {id: "rB", structureType: "rampart", my: true, pos: pos(36, 31),
        hits: 200, hitsMax: 30000000};
    const workerA = makeCreep("worker", 44, 30, null, {roomName: "W31N51"}, null);
    const workerB = makeCreep("worker", 43, 30, null, {roomName: "W31N51"}, null);
    workerA.name = "a";
    workerB.name = "b";
    const room = makeRoom([armed], [rampartA, rampartB], [workerA, workerB]);
    workerA.room = room;
    workerB.room = room;
    S.safeZoneTick(workerA);
    S.safeZoneTick(workerB);
    assert.ok(workerA.repairCalls.length + workerA.moveToCalls.length > 0);
    assert.ok(workerB.repairCalls.length + workerB.moveToCalls.length > 0);
    assert.equal(workerA.memory.repairWallTarget !== workerB.memory.repairWallTarget, true,
        "两只 worker 必须分到不同的 rampart");
}

console.log("W31N51 safe-zone checks passed");
