/**
 * Init-phase CPU regressions:
 *  - ManagerCrossShard.init parsed local+remote InterShardMemory every tick on
 *    shard2 because taskDispatchThrottle is false there.
 *  - ManagerCreeps.init scanned every PC and every Memory.creeps entry per tick.
 *  - ManagerFlags.init called getPrefix()/getRoomName() (split twice) and the
 *    engine flag.memory getter for every flag.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, "modules", file), "utf8");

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

// ── ① cross-shard inbox scan is staggered on shard2 too ──────────────────────
{
    const src = read("manager_crossShard.js");
    const run = (shard, time, throttle, remote = "{}") => {
        const calls = { local: 0, remote: 0, applied: [] };
        const ctx = {
            console: { log() {} },
            Creep: function () {},
            Memory: {},
            Game: { time, shard: { name: shard }, creeps: {}, rooms: {} },
            InterShardMemory: {
                getLocal: () => { calls.local++; return "{}"; },
                getRemote: name => { calls.remote++; return name === "shard3" ? remote : "{}"; },
            },
            isCpuFeatureEnabled: () => true,
            taskDispatchThrottle: throttle,
            _: { keys: Object.keys },
        };
        ctx.global = ctx;
        vm.runInNewContext(src, ctx, { filename: "manager_crossShard.js" });
        ctx.ManagerCrossShard.applyRequest = id => calls.applied.push(id);
        ctx.ManagerCrossShard.init();
        return calls;
    };
    const mail = JSON.stringify({
        "shard2:pickup1": { from: "shard3", stat: "req", data: { func: "pickup", data: {} } },
    });
    const off = run("shard2", 1001, false, mail);
    assert.equal(off.local + off.remote, 0, "shard2 must skip InterShardMemory parsing on non-slot ticks");
    assert.deepEqual(off.applied, []);
    const on = run("shard2", 1005, false, mail);
    assert.equal(on.local, 1);
    assert.equal(on.remote, 3);
    assert.deepEqual(on.applied, ["shard2:pickup1"], "inbound cross-shard requests must still apply on the 5-tick slot");
    // Existing cadence on other shards is unchanged.
    assert.equal(run("shard3", 1001, true).local, 0, "shard3 keeps the 5-tick cadence");
    assert.equal(run("shard3", 1005, true).local, 1);
    assert.equal(run("shard1", 1001, false).local, 1, "other shards with throttle disabled stay per-tick");
}

// ── ② PC power/OPS checks and dead-memory sweep are staggered ────────────────
{
    const initSrc = extractMethod(read("manager_creeps.js"), "init(){");
    const make = () => {
        const ctx = {
            Game: { time: 1, creeps: {}, powerCreeps: {}, rooms: {} },
            Memory: { creeps: {}, powerCreeps: {} },
            LOCAL_SHARD_NAME: "shard2",
            powered: 0, ops: 0,
        };
        vm.runInNewContext("var pro = {" + initSrc
            + ", checkPowerCreepRoomPowered(){powered++}, powerCreepsGenerateOps(){ops++}};", ctx);
        return ctx;
    };
    const ctx = make();
    for (let t = 1; t <= 10; t++) {
        ctx.Game.time = t;
        ctx.pro.init();
    }
    assert.equal(ctx.powered, 1, "room-power enable check runs every 10 ticks (tick 10 only)");
    assert.equal(ctx.ops, 2, "GENERATE_OPS check runs every 5 ticks (ticks 5 and 10)");

    // Dead creep memory is swept every 5 ticks; live memory still groups and
    // injured-room tracking still runs every tick.
    ctx.Memory.creeps = { alive: { roomName: "W1N1", tasks: [] }, dead: { roomName: "W1N1" } };
    ctx.Game.creeps = {
        alive: { spawning: false, hits: 5, hitsMax: 10, pos: { roomName: "W1N1" } },
    };
    let roomList = null;
    ctx.Game.rooms = { W1N1: { setCreepsList(list) { roomList = list; } } };
    ctx.Game.time = 4;
    ctx.pro.init();
    assert.ok(ctx.Memory.creeps.dead, "non-slot tick does not sweep Memory.creeps");
    assert.equal(roomList.length, 1, "live creeps are still grouped into their room every tick");
    assert.equal(ctx.Game._injuredRoomTick.W1N1, 4, "injured-room flag still records every tick");
    ctx.Game.time = 5;
    ctx.pro.init();
    assert.equal(ctx.Memory.creeps.dead, undefined, "slot tick removes dead creep memory");
    assert.ok(ctx.Memory.creeps.alive, "live creep memory is preserved");
    assert.equal(ctx.Memory.creeps.alive.tasks.length, 0);
}

// ── ③ ManagerFlags.init keeps behavior without method/getter scans ──────────
{
    const src = read("manager_flags.js");
    const initSrc = extractMethod(src, "init(){");
    assert.ok(!initSrc.includes("flag.getPrefix()") && !initSrc.includes("flag.getRoomName()"),
        "flags init must derive prefix/room from one name split");
    assert.ok(!initSrc.replace(/\/\/[^\n]*/g, "").includes("flag.memory"), "flags init must not call the engine flag.memory getter per flag");
    const flags = {};
    const mapCalls = {};
    const room = { setFlagList(list) { mapCalls.roomFlags = list; } };
    const flag = {
        name: "har_E58S26_1",
        pos: { roomName: "W31N51", x: 10, y: 10,
            isEqualTo(p) { return p.x === this.x && p.y === this.y && p.roomName === this.roomName; } },
        setPosition(p) { this.pos.x = p.x; this.pos.y = p.y; this.pos.roomName = p.roomName; },
    };
    flags[flag.name] = flag;
    const ctx = {
        Memory: { flags: { [flag.name]: { nextPos: { x: 11, y: 10, roomName: "W31N51" } } } },
        Game: { flags, rooms: { W31N51: room } },
        RoomPosition: function (x, y, roomName) { this.x = x; this.y = y; this.roomName = roomName; },
    };
    ctx.global = ctx;
    vm.runInNewContext(src, ctx, { filename: "manager_flags.js" });
    ctx.ManagerFlags.init();
    assert.equal(flag.pos.x, 11, "pending nextPos is applied via setPosition");
    assert.deepEqual(JSON.parse(JSON.stringify(ctx.Memory.flags[flag.name].nextPos)), { x: 11, y: 10, roomName: "W31N51" },
        "nextPos stays while the flag has not arrived yet");
    assert.deepEqual(Array.from(ctx.Game._flagPerfixMap.har, f => f.name), [flag.name], "prefix map is indexed");
    assert.deepEqual(Array.from(ctx.Game._flagPrefixRoomMap["har:E58S26"], f => f.name), [flag.name], "prefix+mission-room map is indexed");
    assert.deepEqual(Array.from(mapCalls.roomFlags, f => f.name), [flag.name], "visible room flag list is set");
    ctx.ManagerFlags.init();
    assert.equal(ctx.Memory.flags[flag.name].nextPos, undefined, "nextPos is cleared once the flag reaches it");
}

console.log("init CPU checks passed");
