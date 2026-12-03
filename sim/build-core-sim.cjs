#!/usr/bin/env node
// Build the deployed 63bot core into a single-shot Screeps-Simulation bundle.
// The Screeps server loads modules as CommonJS; the simulator expects one file
// exporting loop(). This wrapper reproduces the same require semantics and adds
// sim-only instrumentation (never uploaded: deploy uses deploy/core-payload.json).
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const names = JSON.parse(fs.readFileSync(path.join(root, "deploy/core-modules.json"), "utf8"));
// Mirror deploy/build-core-payload.cjs: the case-conflict file is the JS wrapper,
// while the lowercase module is a Screeps binary module kept in the API snapshot.
const snapshot = JSON.parse(fs.readFileSync(path.join(root, ".screeps-code.json"), "utf8"));
const snapshotModules = snapshot.modules || snapshot.code || {};
const defs = names.map(name => {
    // macOS FS is case-insensitive: the lowercase binary module would resolve to
    // the uppercase JSON wrapper file. Take it from the snapshot instead.
    const isBinary = name === "algo_wasm_priorityqueue";
    const localFile = name === "algo_wasm_PriorityQueue"
        ? "algo_wasm_PriorityQueue.case-conflict.js"
        : name + ".js";
    const localPath = path.join(root, "modules", localFile);
    if (!isBinary && fs.existsSync(localPath)) {
        let src = fs.readFileSync(localPath, "utf8").replace(/^\uFEFF/, "");
        return JSON.stringify(name) + ": function (module, exports, require) {\n" + src + "\n}";
    }
    const binary = snapshotModules[name];
    const fields = binary && typeof binary === "object" ? binary : null;
    if (fields?.binary) {
        const bytes = Buffer.from(fields.binary, "base64");
        return JSON.stringify(name) + ": function (module) {\nmodule.exports = new Uint8Array(["
            + Array.from(bytes).join(",") + "]);\n}";
    }
    throw new Error("sim bundle: no source for module " + name);
});

const measure = require("./sim-measure.cjs");

const bundle = `(function () {
// Screeps modules are evaluated sloppy-mode (utils.js assigns an implicit
// global named clog), so the bundle must not enable strict mode.
var __defs = {
${defs.join(",\n")}
};
var __cache = {};
function __require(name) {
    if (__cache[name]) return __cache[name].exports;
    var module = {exports: {}};
    __cache[name] = module;
    var fn = __defs[name];
    if (!fn) throw new Error("sim bundle: module not found: " + name);
    fn(module, module.exports, __require);
    return module.exports;
}
${measure}
// The shim exposes Creep/Room/... classes but not Store; prototype_store.js
// extends Store.prototype, and the shim's store proxies do not inherit it.
var __patchedStores = new WeakSet();
function __patchStoreObj(st) {
    if (!st || typeof st !== "object" || __patchedStores.has(st)) return;
    __patchedStores.add(st);
    // The shim computes store totals by summing ALL own enumerable keys, so the
    // prototype methods must stay on the prototype. Object.setPrototypeOf on the
    // proxy forwards to its raw target without adding own keys.
    try { Object.setPrototypeOf(st, Store.prototype); } catch (e) { /* ignore */ }
}
function __patchStores() {
    try {
        for (var rn in Game.rooms) {
            var room = Game.rooms[rn];
            (room.find(FIND_STRUCTURES) || []).forEach(function (s) { if (s.store) __patchStoreObj(s.store); });
            (room.find(FIND_MY_CREEPS) || []).forEach(function (c) { if (c.store) __patchStoreObj(c.store); });
            (room.find(FIND_TOMBSTONES) || []).forEach(function (t) { if (t.store) __patchStoreObj(t.store); });
        }
    } catch (e) { /* never break the bot */ }
}
if (typeof global !== "undefined" && typeof global.Store === "undefined") {
    global.Store = function Store() {};
}
var __main = __require("main");
exports.loop = function () {
    __simShims();
    __patchStores();
    var simCfg = Memory.__sim;
    if (simCfg && simCfg.configProbe && !Memory.__configProbe) {
        var probeOut = {};
        simCfg.configProbe.forEach(function (cfg) {
            var cap = cfg[0], lv = cfg[1];
            try {
                var kBody = global.StationSources.getHarvesterBodyConfig(cap, true, lv,
                    {lastPowerTime: 0, lastPowerLevel: 0});
                var cBody = global.StationSources.getOuterHarCarrierBodyConfig(cap, 50);
                var cost = function (b) { return b.reduce(function (n, p) {
                    return n + (BODYPART_COST[p] || 0); }, 0); };
                var cnt = function (b, t) { return b.filter(function (p) { return p === t; }).length; };
                probeOut["L" + lv] = {cap: cap,
                    keeper: {w: cnt(kBody, WORK), c: cnt(kBody, CARRY), m: cnt(kBody, MOVE),
                        parts: kBody.length, cost: cost(kBody)},
                    carrier: {c: cnt(cBody, CARRY), m: cnt(cBody, MOVE),
                        parts: cBody.length, cost: cost(cBody)}};
            } catch (e) { probeOut["L" + lv] = String(e); }
        });
        Memory.__configProbe = probeOut;
    }
    if (simCfg && simCfg.seed && !Memory.__simSeedDone) {
        Memory.__simSeedDone = true;
        // Sim-only mature start: give the seeded creeps their real role tasks so
        // homeCoreReady and the keeper roster gates pass without the slow
        // bootstrap that the live bot does not need (its rooms are already mature).
        var seedRoom = Game.rooms[simCfg.homeRooms[0]];
        var seedSrc = (seedRoom.find(FIND_SOURCES) || [])[0];
        var seedKeeper = Game.creeps[simCfg.seed.keeper];
        if (seedKeeper && seedSrc) {
            seedKeeper.memory.role = "harvestEnergyKeeper";
            seedKeeper.memory.roomName = seedRoom.name;
            seedKeeper.memory.tasks = [{taskName: "harvestEnergyKeeper", id: seedSrc.id,
                roomName: seedRoom.name, x: seedSrc.pos.x, y: seedSrc.pos.y,
                regFun: "registerStationSources"}];
        }
        var seedCarrier = Game.creeps[simCfg.seed.carrier];
        if (seedCarrier) {
            seedCarrier.memory.role = "carrier";
            seedCarrier.memory.roomName = seedRoom.name;
            seedCarrier.memory.tasks = [];
        }
    }
    var result = __main.loop();
    __simMeasure();
    try {
        var simCfg = Memory.__sim;
        if (simCfg && simCfg.debug && Game.time === simCfg.debugTick) {
            var dbgRoom = Game.rooms[simCfg.homeRooms[0]];
            Memory.__diag = {
                need: global.StationHive && global.StationHive.HiveNeedToFill
                    ? global.StationHive.HiveNeedToFill(dbgRoom) : "no-hive-fn",
                avail: dbgRoom.energyAvailable,
                cap: dbgRoom.energyCapacityAvailable,
                bodies: (function () {
                    try {
                        var cap = dbgRoom.energyCapacityAvailable;
                        var k = global.StationSources.getHarvesterBodyConfig(cap, true, dbgRoom.level,
                            {lastPowerTime: 0, lastPowerLevel: 0});
                        var c = global.StationSources.getHarvesterBodyConfig(cap, false, dbgRoom.level,
                            {lastPowerTime: 0, lastPowerLevel: 0});
                        var need = function (b) { return b.reduce(function (n, p) {
                            return n + (BODYPART_COST[p] || 0); }, 0); };
                        return {outerKeeper: k.length, outerCost: need(k), homeKeeper: c.length, homeCost: need(c)};
                    } catch (e) { return "ERR:" + e; }
                })(),
                rows: (function () {
                    try {
                        var rows = global.StrategyOuterHarvest.orderOuterMines(dbgRoom,
                            global.ManagerFlags.getFlagsByPrefix("har"));
                        return rows.map(function (r) { return {room: r.flag.pos.roomName, rank: r.rank,
                            retreat: !!r.retreat, defense: !!r.needsDefense, scout: !!r.needsScout}; });
                    } catch (e) { return "ERR:" + e; }
                })(),
                outerOps: Object.keys(Memory.rooms || {}).filter(function (n) {
                    return n === "W4N8" || n === "W6N8";
                }).map(function (n) {
                    var r = Memory.rooms[n];
                    return {room: n, mem: !!r, stations: Object.keys(r.stationSources || {}).length,
                        op: r.outerInvaderOperation || null};
                }),
                spawned: Object.keys(Game.spawns || {}).map(function (k) {
                    var s = Game.spawns[k]; return {name: s.name, spawning: !!s.spawning, energy: s.energy};
                }),
                energyAvailable: dbgRoom.energyAvailable, energyCapacity: dbgRoom.energyCapacityAvailable,
                creeps: Object.values(Game.creeps || {}).map(function (c) {
                    var out = {name: c.name, role: c.memory && c.memory.role,
                        body: (c.body || []).map(function (p) { return p.type; }).join(","),
                        pos: c.pos.roomName + ":" + c.pos.x + "," + c.pos.y,
                        tasks: (c.memory && c.memory.tasks || []).map(function (t) {
                            var o = Game.getObjectById(t.id);
                            return t.taskName + (o ? "@" + o.structureType : "");
                        })};
                    try { out.used = c.store.getUsedCapacity(); out.cap = c.store.getCapacity(); } catch (e) {}
                    return out;
                }),
            };
        }
    } catch (e) { Memory.__diag = {err: String(e && e.stack || e)}; }
    return result;
};
})();`;

fs.mkdirSync(path.join(root, "sim", "fixtures"), {recursive: true});
const out = path.join(root, "sim", "fixtures", "core-bot.js");
fs.writeFileSync(out, bundle);
console.log("core sim bundle:", out, "(" + names.length + " modules, " + (bundle.length / 1024).toFixed(0) + " KB)");
