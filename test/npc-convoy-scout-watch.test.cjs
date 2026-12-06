/**
 * 虫洞房间 scouter 监视（用户 2026-11-29 / 11-30）：E40S30/E50S30 有视野
 * （scouter 已到 / observer 覆盖 / 其他爬在场）就不重复派；scouter 只有
 * 1500 tick 寿命，快老死时提前补一只，尽量没有观察空窗。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const src = fs.readFileSync(path.join(__dirname, "..", "modules", "strategy_npcConvoy.js"), "utf8");

function load(opts = {}) {
    const calls = [];
    const homes = {};
    function home(name) {
        return homes[name] = {
            name, my: true, level: 8, spawnFailure: false,
            spawn: [{ spawning: null, isActive: () => true }],
            getEnergyAvailable: () => opts.energy === undefined ? 2300 : opts.energy,
            creeps: () => [],
        };
    }
    home("E41S29");
    home("E51S29");
    if (opts.visible) for (const room of opts.visible) homes[room] = { name: room, my: false };
    const ctx = {
        console,
        Creep: function () {},
        Game: {
            time: opts.time || 1000, shard: { name: opts.shard || "shard2" },
            rooms: homes, creeps: opts.creeps || {},
        },
        Memory: opts.memory ? { npcConvoyScout: opts.memory } : {},
        MOVE: "move",
        isCpuFeatureEnabled: name => opts.feature === undefined ? true : name === "scouter" ? opts.feature : true,
        UtilsTask: { taskOutView: (id, room, x, y, name) => ({ taskName: name, id, roomName: room, x, y }) },
        StationHive: {
            trySpawn(room, target, body, role, tasks) {
                calls.push({ room: room.name, target, body, role, tasks });
                return "newScout";
            },
        },
    };
    if (opts.observerCovers) ctx.StationObserver = {
        requestRoom: roomName => opts.observerCovers.includes(roomName) ? "E34S29" : undefined,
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

// ② 活着的 scouter 在跑就不再派；死了（或从未去成）才补。
{
    const { ctx, calls, S } = load();
    S.execScoutWatch();
    assert.equal(calls.length, 2);
    ctx.Game.creeps.newScout = { ticksToLive: 1200 };
    ctx.Game.time = 5000;
    S.execScoutWatch();
    assert.equal(calls.length, 2, "scouter 还活着时不重复派");
    delete ctx.Game.creeps.newScout;
    ctx.Game.time = 5060;
    S.execScoutWatch();
    assert.equal(calls.length, 4, "scouter 死后下一轮补两只");
}

// ③ 房间已有视野（observer 覆盖 / 过洞的回收爬）：不派 scouter。
{
    const { calls, S } = load({ visible: ["E40S30"] });
    S.execScoutWatch();
    assert.equal(calls.length, 1, "E40S30 有视野不派，E50S30 照常");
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
//    后续 rescue/aid/mineral 孵化），也不记录状态，下一 tick 再试。
{
    const busy = load();
    for (const room of Object.values(busy.ctx.Game.rooms)) {
        room.spawn = [{ spawning: { name: "x" }, isActive: () => true }];
    }
    busy.S.execScoutWatch();
    assert.equal(busy.calls.length, 0, "spawn 全忙时不得尝试孵化");
    assert.deepEqual({ ...busy.ctx.Memory.npcConvoyScout }, {}, "失败不得记录已派出");

    const poor = load({ energy: 10 });
    poor.S.execScoutWatch();
    assert.equal(poor.calls.length, 0, "能量不够 50 时不得尝试孵化");
}

// ⑥ 换代提前量：视野里的 scouter 快老死（≤60 tick）时提前补一只。
{
    const { ctx, calls, S } = load({ visible: ["E40S30", "E50S30"], time: 1000,
        memory: { E40S30: { tick: 0, name: "old" }, E50S30: { tick: 0, name: "old" } },
        creeps: { old: { ticksToLive: 200 } } });
    S.execScoutWatch();
    assert.equal(calls.length, 0, "scouter 健康时不补");
    ctx.Game.creeps.old.ticksToLive = 30;
    S.execScoutWatch();
    assert.equal(calls.length, 2, "快老死时提前补，避免 1500 tick 寿命造成观察空窗");
}

// ⑦ observer 覆盖的房间不派常驻 scouter（用户 2026-12-06）：E40S30 交给
//    E34S29 的观测轮转；观测看到 NPC 小队时 execSalvageIntel 照常投递
//    intel、由 shard3 建对应搬运任务（见 npc-convoy-salvage-auto 测试）。
{
    const { calls, S } = load({ observerCovers: ["E40S30"] });
    S.execScoutWatch();
    assert.equal(calls.length, 1, "ob 覆盖的房间不派常驻 scouter");
    assert.equal(calls[0].tasks[0].roomName, "E50S30", "没有 ob 覆盖的房照常派");
}

console.log("npc convoy scout watch: OK");
