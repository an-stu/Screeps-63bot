/**
 * 低频 scouter 监视（用户 2026-11-29）：E40S30/E50S30 每 3000 tick 一只
 * 1-MOVE scouter，从最近出兵房（E41S29/E51S29）派出，只提供视野。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const src = fs.readFileSync(path.join(__dirname, "..", "modules", "strategy_npcConvoy.js"), "utf8");

function load(opts = {}) {
    const calls = [];
    const homes = {};
    function home(name, existing = []) {
        return homes[name] = {
            name, my: true, level: 8, spawnFailure: false,
            spawn: [{ spawning: null, isActive: () => true }],
            getEnergyAvailable: () => opts.energy === undefined ? 2300 : opts.energy,
            creeps: role => role === "scouter" ? existing : [],
        };
    }
    home("E41S29", opts.e40Existing || []);
    home("E51S29", opts.e50Existing || []);
    const ctx = {
        console,
        Creep: function () {},
        Game: { time: opts.time || 1000, shard: { name: opts.shard || "shard2" }, rooms: homes },
        Memory: {},
        MOVE: "move",
        isCpuFeatureEnabled: name => opts.feature === undefined ? true : name === "scouter" ? opts.feature : true,
        UtilsTask: { taskOutView: (id, room, x, y, name) => ({ taskName: name, id, roomName: room, x, y }) },
        StationHive: {
            trySpawn(room, target, body, role, tasks) {
                calls.push({ room: room.name, target, body, role, tasks });
                return "scout";
            },
        },
    };
    ctx.global = ctx;
    vm.runInNewContext(src, ctx, { filename: "strategy_npcConvoy.js" });
    return { ctx, calls, S: ctx.StrategyNpcConvoy };
}

// ① 首轮：两个房间各派一只，任务指向对应房间的 (25,25)，1 MOVE。
{
    const { calls, S } = load();
    S.execScoutWatch();
    assert.equal(calls.length, 2, "首轮必须给 E40S30/E50S30 各派一只 scouter");
    const byRoom = Object.fromEntries(calls.map(c => [c.tasks[0].roomName, c]));
    for (const room of ["E40S30", "E50S30"]) {
        assert.deepEqual([...calls.find(c => c.tasks[0].roomName === room).body], ["move"]);
        assert.equal(byRoom[room].tasks[0].taskName, "goToPop");
        assert.equal(byRoom[room].tasks[0].x, 25);
        assert.equal(byRoom[room].tasks[0].y, 25);
    }
}

// ② 3000 tick 内不重复派；满 3000 才补。
{
    const { ctx, calls, S } = load({ time: 5000 });
    S.execScoutWatch();
    assert.equal(calls.length, 2);
    ctx.Game.time = 7999;
    S.execScoutWatch();
    assert.equal(calls.length, 2, "距上次派出不足 3000 tick 不得重复派");
    ctx.Game.time = 8000;
    S.execScoutWatch();
    assert.equal(calls.length, 4, "满 3000 tick 后各补一只");
}

// ③ 已有对应房间的 scouter：不重复派。
{
    const existing = [{ headTask: () => ({ roomName: "E40S30" }) }];
    const { calls, S } = load({ e40Existing: existing, time: 999999 });
    S.execScoutWatch();
    assert.equal(calls.length, 1, "已有 scouter 的房间不得重复派");
    assert.equal(calls[0].tasks[0].roomName, "E50S30");
}

// ④ 非 shard2 / scouter 功能关闭：不派。
{
    const a = load({ shard: "shard3" });
    a.S.execScoutWatch();
    assert.equal(a.calls.length, 0, "只在 shard2 派");
    const b = load({ feature: false });
    b.S.execScoutWatch();
    assert.equal(b.calls.length, 0, "scouter 功能关闭时不派");
}

// ⑤ spawn 正忙或能量不够：不调 trySpawn（失败会置 spawnFailure 连累本 tick
//    后续 rescue/aid/mineral 孵化），也不记录 3000 tick 窗口，下一 tick 再试。
{
    const busy = load();
    for (const room of Object.values(busy.ctx.Game.rooms)) {
        room.spawn = [{ spawning: { name: "x" }, isActive: () => true }];
    }
    busy.S.execScoutWatch();
    assert.equal(busy.calls.length, 0, "spawn 全忙时不得尝试孵化");
    assert.deepEqual({ ...busy.ctx.Memory.npcConvoyScout }, {}, "失败不得占用 3000 tick 窗口");

    const poor = load({ energy: 10 });
    poor.S.execScoutWatch();
    assert.equal(poor.calls.length, 0, "能量不够 50 时不得尝试孵化");
}

console.log("npc convoy scout watch: OK");
