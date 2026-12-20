const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const src = fs.readFileSync(path.join(__dirname, "../modules/station_defense.js"), "utf8");
const start = src.indexOf("function hasActiveGarrison(");
const end = src.indexOf("\nfunction setPullProtection(", start);
assert.ok(start > 0 && end > start, "hasActiveGarrison and safeZoneAlertActive must exist");
const code = src.slice(start, end);

function run({creeps = [], hostiles = 1, siege = false, ready = false, prevUntil = 0} = {}) {
    const memory = prevUntil ? {_w31SafeZoneUntil: prevUntil} : {};
    const room = {
        name: "W31N51",
        memory,
        find: () => creeps,
    };
    const ctx = vm.createContext({
        Game: {time: 1000},
        FIND_MY_CREEPS: 1,
        ATTACK: "attack",
        RANGED_ATTACK: "ranged_attack",
        HEAL: "heal",
        SAFE_ZONE_ALERT_MEMORY: "_w31SafeZoneUntil",
        SAFE_ZONE_ALERT_TICKS: 50,
        global: {
            StationSiege: {get: () => siege ? {zone: {}} : null},
            CrossShardGarrison: {keeperStatus: () => ({ready})},
        },
        specialDefense: rn => rn === "W31N51" ? {} : null,
        roomMemory: (_rn, r) => r.memory,
        pro: {armedHostiles: () => Array(hostiles).fill({})},
    });
    vm.runInContext(code, ctx);
    return {active: ctx.safeZoneAlertActive(room, "W31N51"), memory};
}

function mkGarrison(atk, ra, heal, roomName = "W31N51") {
    return {
        spawning: false,
        memory: {tasks: [{taskName: "crossShardGarrison", roomName}]},
        getActiveBodyparts: t => t === "attack" ? atk : t === "ranged_attack" ? ra : t === "heal" ? heal : 0,
    };
}

// 1) Ungarrisoned with armed hostile -> safeZone ON
assert.equal(run({creeps: [], hostiles: 1}).active, true, "ungarrisoned raid must still activate safeZone");

// 2) Active A1H1/A2H2 garrison present -> normal ops (safeZone OFF, timer not extended)
const r2 = run({creeps: [mkGarrison(25, 0, 0), mkGarrison(0, 0, 29)], hostiles: 4});
assert.equal(r2.active, false, "garrisoned room must stay in normal ops");
assert.equal(r2.memory._w31SafeZoneUntil, undefined, "must not extend safeZone alert while garrisoned");

// 3) keeperStatus ready -> normal ops
assert.equal(run({creeps: [], hostiles: 4, ready: true}).active, false);

// 4) Single lone surviving attacker (no healer) -> still activate safeZone
assert.equal(run({creeps: [mkGarrison(25, 0, 0)], hostiles: 4}).active, true);

// 5) Real breach siege overrides garrison -> safeZone ON
assert.equal(run({creeps: [mkGarrison(25, 0, 0), mkGarrison(0, 0, 29)], hostiles: 4, siege: true}).active, true);

console.log("w31 garrison normal ops checks passed");
