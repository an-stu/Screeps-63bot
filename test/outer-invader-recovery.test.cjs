const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "modules", "station_sources.js"), "utf8");

function loadStation(time = 100) {
    const context = {
        Creep: function () {},
        FIND_HOSTILE_CREEPS: 1,
        Game: { time, rooms: {} },
        Memory: { rooms: {} },
    };
    context.global = context;
    vm.runInNewContext(source, context, { filename: "station_sources.js" });
    return context;
}

function room(name, hostiles = []) {
    return { name, getHostileCreeps: () => hostiles };
}

function invader(id = "invader") {
    return { id, owner: { username: "Invader" }, ticksToLive: 100 };
}

// A live, fully clear room covers old Invader and general-hostile intel at the current tick.
{
    const ctx = loadStation(100);
    const mem = ctx.Memory.rooms.W1N1 = {
        lastHostileSeen: 90,
        outerInvaderSeen: { n: 1, t: 95 },
        outerRetreat: { count: 1, tick: 95, lastSeen: 95, expireAt: 200 },
    };
    const state = ctx.StationSources.outerRetreatCheck(room("W1N1"));
    assert.equal(state, null, "visible Invader count zero promptly removes retreat");
    assert.equal(mem.outerInvaderClearedAt, 100, "full clear stamps the current confirmed tick");
    assert.equal(mem.lastHostileSeen, 90, "clear confirmation does not erase generic hostile history");
    ctx.Game.time++;
    ctx.StationSources.outerRetreatCheck(room("W1N1"));
    assert.equal(mem.outerInvaderClearedAt, 100, "an already-covered sighting does not refresh the marker every tick");
}

// A room with another hostile is not a full clear, even though no Invaders remain.
// 2026-12-03：玩家 hostile（武装或体型未知）现在**保留**撤退状态 —— E46S29 实测
// reserver 看着“无威胁”走进别人的防守爬堆被反杀；clear 标记仍只在全清时落。
{
    const ctx = loadStation(100);
    const mem = ctx.Memory.rooms.W1N1 = {
        lastHostileSeen: 99,
        outerRetreat: { count: 1, tick: 98, lastSeen: 98, expireAt: 200 },
    };
    const player = { id: "player", owner: { username: "OtherPlayer" } };
    const state = ctx.StationSources.outerRetreatCheck(room("W1N1", [player]));
    assert.ok(state && state.otherHostiles === 1,
        "a remaining player hostile keeps the retreat state (unknown body stays conservative)");
    assert.ok(mem.outerRetreat, "retreat state is not removed while the player hostile remains");
    assert.equal(mem.outerInvaderClearedAt, undefined, "remaining player hostile prevents a clear marker");
    assert.equal(mem.lastHostileSeen, 99, "recent unrelated hostile evidence remains intact");
}

// Without vision, expiry may cover the last Invader sighting, never the later current tick.
{
    const ctx = loadStation(300);
    const mem = ctx.Memory.rooms.W1N1 = {
        lastHostileSeen: 80,
        outerInvaderClearedAt: 70,
        outerRetreat: {
            count: 1, tick: 80, lastSeen: 80, expireAt: 90,
            invadersOnly: true, otherHostiles: 0,
        },
    };
    assert.equal(ctx.StationSources.outerRetreatState("W1N1"), null);
    assert.equal(mem.outerRetreat, undefined);
    assert.equal(mem.outerInvaderClearedAt, 80, "expiry advances only through lastSeen");
}

// Explicitly mixed episodes remain risky when their retreat timer expires.
{
    const ctx = loadStation(300);
    const mem = ctx.Memory.rooms.W1N1 = {
        lastHostileSeen: 80,
        outerRetreat: {
            count: 1, tick: 80, lastSeen: 80, expireAt: 90,
            invadersOnly: false, otherHostiles: 1,
        },
    };
    assert.equal(ctx.StationSources.outerRetreatState("W1N1"), null);
    assert.equal(mem.outerInvaderClearedAt, undefined, "mixed episode is not marked confirmed clean");
}

// Legacy states may be covered through lastSeen, unless unrelated hostile intel is newer.
{
    const ctx = loadStation(300);
    const mem = ctx.Memory.rooms.W1N1 = {
        outerRetreat: { count: 1, tick: 80, lastSeen: 80, expireAt: 90 },
    };
    ctx.StationSources.outerRetreatState("W1N1");
    assert.equal(mem.outerInvaderClearedAt, 80, "unclassified legacy state is bounded to its lastSeen tick");
}

{
    const ctx = loadStation(300);
    const mem = ctx.Memory.rooms.W1N1 = {
        lastHostileSeen: 81,
        outerRetreat: { count: 1, tick: 80, lastSeen: 80, expireAt: 90 },
    };
    ctx.StationSources.outerRetreatState("W1N1");
    assert.equal(mem.outerInvaderClearedAt, undefined, "newer unrelated legacy evidence remains uncovered");
}

console.log("outer Invader recovery markers passed");
