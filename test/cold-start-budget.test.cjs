const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function read(name) {
    return fs.readFileSync(path.join(__dirname, "../modules", name + ".js"), "utf8");
}

const main = read("main");
const names = ["room", "power", "carrier", "cross", "market", "autoBuy", "road", "plan", "visual"];

function boot(shard, source = main) {
    const start = 1000;
    const memory = { rooms: {}, cpuFeatures: {
        chat: false, market: true, autoPlanner: true, visual: true, crossShard: true,
    } };
    const requested = [], loaded = new Set(), says = [], events = [];
    let cpu = 1;
    let tickCpu = 17;
    let searches = 0;
    const creep = {
        memory: { role: "carrier" }, name: "test", say: line => says.push(line),
        execRegFun() {}, execLastTask() { events.push("carrier"); searches++; },
    };
    const room = { name: "E1S1", my: false };
    const power = {
        ticksToLive: 100, memory: {}, execRegFun() {},
        execLastTask() { events.push("power"); searches++; },
    };
    function game(age, bucket = 8000 - age) {
        return {
            time: start + age, shard: { name: shard }, rooms: {room}, creeps: {creep},
            powerCreeps: {power}, flags: { autoBlueprint: {} }, gcl: {}, gpl: {},
            cpu: { bucket, limit: shard === "shard3" ? 20 : 250, getUsed: () => cpu },
        };
    }
    class Creep {}
    Object.setPrototypeOf(creep, Creep.prototype);
    const ctx = vm.createContext({
        Game: game(0), Creep, RawMemory: {}, module: {exports:{}},
        _: { values: Object.values, keys: Object.keys },
        Logger: { info() {}, log() {} },
        ROLE_PRIORITY: {carrier: 1, worker: -5},
        ROLE_PRIORITY_ALLOWED: role => role !== "worker",
        HelperError: {
            catchError: fn => fn(), runEach: (list, fn) => list.forEach(fn), throwAllError() {},
        },
        HelperCpuUsed: {
            shouldRun: n => n !== 97, average: () => 0, exec() {}, recordLongTerm() {}, renewAccountUnlock() {},
        },
        HelperTelemetrySegment: { exec() {} },
        ManagerCreeps: { init() {} },
        ManagerFlags: { init() {}, hasPrefix: () => false, hasAnyPrefix: () => false },
        ManagerCrossShard: { init() {}, afterWork() { events.push("cross"); } },
        ManagerRooms: { init() {}, exec() { events.push("room"); cpu = tickCpu; } },
        StrategyMarket: { exec: () => events.push("market"), autoBuy: () => events.push("autoBuy") },
        ManagerAutoPlanner: {
            exec: () => events.push("plan"), updateWorkTileRoads: () => events.push("road"),
        },
        HelperVisual: { exec: () => events.push("visual") },
        BetterMove: {
            startBootSearchSample() { searches = 0; },
            finishBootSearchSample() { return searches; },
        },
        require(name) {
            requested.push(name);
            if (loaded.has(name)) return;
            loaded.add(name);
            if (name === "main_mount") {
                cpu += 4;
                vm.runInContext(read(name), ctx);
            } else if (name === "闲聊 v1.0" || name === "闲聊语料自定义") {
                vm.runInContext(read(name), ctx);
            }
        },
    });
    ctx.global = ctx;
    Object.defineProperty(ctx, "Memory", {
        configurable: true,
        get() {
            cpu += 2;
            Object.defineProperty(ctx, "Memory", { configurable: true, writable: true, value: memory });
            return memory;
        },
    });
    vm.runInContext(source, ctx);
    return {
        ctx, creep, memory, requested, says,
        tick(age, cost = 17, bucket) {
            events.length = 0;
            ctx.Game = game(age, bucket);
            tickCpu = cost;
            ctx.module.exports.loop();
            return events.slice();
        },
    };
}

const a = boot("shard3");
function assertFirstTick(instance) {
    assert.deepEqual(instance.tick(0), names.slice(0, 4), "first tick keeps all core phases, no expensive extras");
    assert.ok(!instance.requested.includes("闲聊 v1.0") && !instance.requested.includes("闲聊语料自定义"),
        "a disabled chat must not load either corpus at boot");
}
assertFirstTick(a);
const first = a.memory.codeHealth.coldBoot;
assert.deepEqual([first.beforeMain, first.memory, first.mount, first.firstTickCpu], [1, 2, 4, 17]);
assert.deepEqual([first.samples, first.betterMoveSearches, first.bucketDelta], [1, 2, 0]);
for (let age = 1; age <= 3; age++) a.tick(age);
assert.deepEqual(a.tick(4), [...names.slice(0, 3), "visual", "cross"]);
for (let age = 5; age <= 7; age++) a.tick(age);
assert.deepEqual(a.tick(8, 18), names.slice(0, 4), "with less than 2 CPU spare, start no optional job");
assert.deepEqual(a.tick(9), [...names.slice(0, 3), "market", "cross"], "only one due background job may start");
for (let age = 10; age < 50; age++) a.tick(age);
const coldLoop = a.ctx.module.exports.loop;
assert.ok(a.tick(50).filter(e => names.indexOf(e) >= 4).length > 1, "restore normal optional cadence after warmup");
const complete = a.memory.codeHealth.coldBoot;
assert.equal(complete.samples, 50);
assert.equal(complete.betterMoveSearches, 100);
assert.equal(complete.peakTick, 1008);
assert.equal(complete.peakTickBetterMoveSearches, 2);
assert.equal(complete.bucketDelta, -50, "delta includes the last sampled tick");
assert.equal(complete.complete, true);
assert.notEqual(a.ctx.module.exports.loop, coldLoop, "warm loop must not run the boot profiler");
a.tick(51);
assert.equal(a.memory.codeHealth.coldBoot, complete);

// Manual and automatic entry points must both survive not loading chat at boot.
a.ctx.TalkAll();
assert.ok(a.says.length);
assert.equal(a.requested.filter(name => name.startsWith("闲聊")).length, 2);
const manual = boot("shard3");
manual.ctx.TalkCustom = [["控制台替换语料"]];
manual.creep.randomSay(1);
assert.equal(manual.says[0], "控制台替换语料");
assert.deepEqual(manual.requested.filter(name => name.startsWith("闲聊")), ["闲聊 v1.0"]);
const b = boot("shard2");
assert.ok(b.tick(0).includes("market") && b.tick(0).includes("plan"), "shard2 never uses the shard3 boot gate");
assert.equal(b.memory.codeHealth.coldBoot, undefined);
b.memory.cpuFeatures.chat = true;
b.tick(1);
assert.ok(b.says.length, "enabling chat after boot loads and executes it");

// Negative controls: reproduce the old unrestricted optional dispatch and
// old eager corpus loads; both must violate the first-tick contract.
assert.throws(() => assertFirstTick(boot("shard3", main.replace("if (!coldBoot) return true;", "return true;"))),
    /no expensive extras/);
const eager = boot("shard3");
eager.ctx.require("闲聊 v1.0");
eager.ctx.require("闲聊语料自定义");
assert.throws(() => assertFirstTick(eager), /must not load either corpus/);

function assertEmergencyDispatch(source) {
    const instance = boot("shard3", source);
    instance.creep.memory.role = "worker";
    const pc = instance.ctx.Game.powerCreeps.power;
    let active = true;
    let evacs = [];
    instance.ctx.StationDefense = {
        prepareNukeEvacuation: () => active,
        nukeEvacTick(unit) {
            evacs.push(unit);
            unit._nukeEvacHandled = instance.ctx.Game.time;
        },
    };
    for (const [age, bucket] of [[0, 8000], [1, 500], [2, 5]]) {
        evacs = [];
        const events = instance.tick(age, 17, bucket);
        assert.deepEqual(evacs, [instance.creep, pc], "evacuation must run for worker and PC even in MIN_CPU/bucket<=40");
        assert.ok(!events.includes("carrier") && !events.includes("power"), "ordinary tasks cannot override evac intents");
    }
    active = false;
    const recovered = instance.tick(3, 17, 8000);
    assert.ok(recovered.includes("carrier") && recovered.includes("power"), "normal tasks resume once evacuation clears");
}
assertEmergencyDispatch(main);
assert.throws(() => assertEmergencyDispatch(main.replaceAll("evacuateNukeRooms(objects);", "")), /evacuation must run/);

for (const shard of ["shard2", "shard3"]) {
    let refresh = 0, invalidations = 0;
    const ctx = {
        Game: {time: 123, shard: {name: shard}},
        isSaveCpu: shard === "shard3", MIN_CPU: false,
        HelperError: { catchError: fn => fn() },
        BetterMove: { deletePathInRoom() { invalidations++; } },
    };
    ctx.global = ctx;
    vm.runInNewContext(read("manager_rooms"), ctx);
    ctx.ManagerRooms.refreshRoom = () => refresh++;
    const room = {name:"E1S1", my:false, hashCode:() => 0};
    ctx.ManagerRooms.exec(room);
    assert.equal(refresh, 1, "still refresh station data on bootstrap");
    const expected = shard === "shard3" ? 0 : 1;
    assert.equal(invalidations, expected, "only shard3 skips bootstrap cache eviction");
    ctx.Game.time = 2401;
    ctx.ManagerRooms.exec(room);
    assert.equal(invalidations, expected + 1, "periodic cache refresh is unchanged");
}

console.log("shard3 cold-start observability, optional budget and lazy chat: OK");
