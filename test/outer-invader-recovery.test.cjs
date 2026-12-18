const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "modules", "station_sources.js"), "utf8");

function loadStation(time = 100) {
    const context = {
        ATTACK: "attack",
        RANGED_ATTACK: "ranged_attack",
        HEAL: "heal",
        Creep: function () {},
        FIND_HOSTILE_CREEPS: 1,
        FIND_MY_CREEPS: 2,
        FIND_HOSTILE_STRUCTURES: 3,
        STRUCTURE_INVADER_CORE: "invaderCore",
        Game: { time, rooms: {} },
        Memory: { rooms: {} },
    };
    context.global = context;
    vm.runInNewContext(source, context, { filename: "station_sources.js" });
    return context;
}

function room(name, hostiles = []) {
    return { name, getHostileCreeps: () => hostiles, find: () => [] };
}

function invader(id = "invader", {ttl = 100, attack = 1, ranged = 0, heal = 0} = {}) {
    const body = [
        ...Array(attack).fill({type: "attack", hits: 100}),
        ...Array(ranged).fill({type: "ranged_attack", hits: 100}),
        ...Array(heal).fill({type: "heal", hits: 100}),
    ];
    const creep = {id, owner: { username: "Invader" }, ticksToLive: ttl, body};
    creep.getActiveBodyparts = type => body.filter(part => part.type === type && part.hits > 0).length;
    return creep;
}

// Passive NPC units remain part of the raid deadline. A visible zero frame does
// not clear that deadline; at exact expiry it covers only the last NPC sighting.
{
    const ctx = loadStation(100);
    const active = invader("active", {ttl: 40});
    const healer = invader("healer", {ttl: 100, attack: 0, heal: 5});
    let visible = room("W1N1", [active, healer]);
    const mem = ctx.Memory.rooms.W1N1 = {};

    let state = ctx.StationSources.outerRetreatCheck(visible);
    assert.equal(state.npc, true);
    assert.equal(state.count, 2, "passive healer remains in the NPC roster");
    assert.equal(mem.outerInvaderSeen.maxTtl, 100, "the longest lifetime includes the passive healer");
    assert.equal(state.expireAt, 200, "deadline is last sighting plus actual remaining TTL");
    assert.equal(mem.outerInvaderSeen.profile.n, 2);

    ctx.Game.time = 120;
    active.ticksToLive = 20;
    healer.ticksToLive = 80;
    state = ctx.StationSources.outerRetreatCheck(visible);
    assert.equal(state.lastSeen, 120);
    assert.equal(state.expireAt, 200, "re-sighting advances the anchor and uses current remaining TTL");

    visible = room("W1N1");
    ctx.Game.time = 150;
    state = ctx.StationSources.outerRetreatCheck(visible);
    assert.ok(state && state.expireAt === 200, "visible zero without a winning defender preserves the deadline");
    assert.equal(mem.outerInvaderClearedAt, undefined, "an empty observation is not a victory marker");

    ctx.Game.time = 199;
    assert.ok(ctx.StationSources.outerRetreatState("W1N1"), "one tick before TTL expiry remains latched");
    ctx.Game.time = 200;
    assert.equal(ctx.StationSources.outerRetreatCheck(visible), null, "exact TTL expiry releases the NPC latch");
    assert.equal(mem.outerRetreat, undefined);
    assert.equal(mem.outerInvaderClearedAt, 120, "expiry covers only the last actual sighting");
    assert.equal(mem.lastHostileSeen, undefined, "NPC expiry does not fabricate generic PvP/SK evidence");
}

// A remaining armed player threat is separate from NPC lifetime and prevents an
// Invader-only clear marker. Source Keeper is NOT a raid threat (用户 2026-12-18：
// 中九房只有 Source Keeper，没有 Invader 突袭；Keeper 不触发/不维持撤退闩锁).
{
    const ctx = loadStation(100);
    const mem = ctx.Memory.rooms.W1N1 = {
        lastHostileSeen: 99,
        outerRetreat: {count: 1, tick: 98, lastSeen: 98, expireAt: 200,
            npc: false, invadersOnly: false, otherHostiles: 1},
    };
    const hostile = invader("hostile", {ttl: 500});
    hostile.owner.username = "OtherPlayer";
    const state = ctx.StationSources.outerRetreatCheck(room("W1N1", [hostile]));
    assert.ok(state && state.otherHostiles === 1, "OtherPlayer remains an independent hostile");
    assert.equal(state.npc, false, "OtherPlayer must not be assigned the Invader-only TTL policy");
    assert.ok(mem.outerRetreat, "OtherPlayer keeps the retreat state while present");
    assert.equal(mem.outerInvaderClearedAt, undefined, "OtherPlayer prevents an NPC clear marker");
    assert.equal(mem.lastHostileSeen, 99, "existing generic hostile evidence is preserved");
}
{
    const ctx = loadStation(100);
    const mem = ctx.Memory.rooms.W1N1 = {
        lastHostileSeen: 99,
        outerRetreat: {count: 2, tick: 98, lastSeen: 98, expireAt: 200,
            npc: false, invadersOnly: false, otherHostiles: 2},
    };
    const hostile = invader("keeper", {ttl: 500});
    hostile.owner.username = "Source Keeper";
    const state = ctx.StationSources.outerRetreatCheck(room("W1N1", [hostile]));
    assert.equal(state, null, "Source Keeper must not keep an outerRetreat latch");
    assert.equal(mem.outerRetreat, undefined, "Keeper-only frame clears the spurious retreat state");
    ctx.Game._outerInvaderCnt = {};
    ctx.StationSources.outerInvaderCount(room("W1N1", [hostile]));
    assert.equal(ctx.Game._outerInvaderCnt.W1N1.otherThreats, 0,
        "Keeper is not counted as a raid threat");
    assert.equal(mem.lastHostileSeen, 99, "generic hostile evidence is preserved");
}

// Legacy Invader-only expiry covers the sighting time, never the blind current tick.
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

// Transit snapshots without a live retreat state seed the same last-sighting
// deadline, including passive NPCs; they must not be refreshed from blind time.
{
    const ctx = loadStation(199);
    const mem = ctx.Memory.rooms.W2N2 = {
        outerInvaderSeen: {n: 0, t: 100, maxTtl: 100, expireAt: 200,
            profile: {n: 1, ranged: 0, attack: 0, heal: 5, boosted: false}},
    };
    const state = ctx.StationSources.outerRetreatState("W2N2");
    assert.ok(state && state.npc, "passive-only transit sighting seeds an NPC latch");
    assert.equal(state.expireAt, 200, "no-vision latch is anchored at the recorded sighting");
    assert.equal(state.lastSeen, 100);
    ctx.Game.time = 200;
    assert.equal(ctx.StationSources.outerRetreatState("W2N2"), null, "exact recorded TTL releases");
    assert.equal(mem.outerInvaderClearedAt, 100);
}

// Only the explicit defender-victory API may clear an unexpired NPC raid early.
{
    const ctx = loadStation(120);
    const mem = ctx.Memory.rooms.W3N3 = {
        outerRetreat: {npc: true, invadersOnly: true, otherHostiles: 0,
            tick: 100, lastSeen: 100, maxTtl: 100, expireAt: 200, count: 1},
    };
    assert.ok(ctx.StationSources.outerRetreatState("W3N3"));
    ctx.StationSources.clearOuterInvaderRaid("W3N3");
    assert.equal(ctx.StationSources.outerRetreatState("W3N3"), null);
    assert.equal(mem.outerInvaderClearedAt, 120, "confirmed defender victory records its confirmation tick");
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
