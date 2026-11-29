/**
 * 占领后补派 worker 的节流（用户 2026-11-29「援建爬怎么在挂机」）。
 *
 * 现场：shard2/E48S19、E53S21 都已是 RCL3 + 本房 spawn，但 claimCrossShard
 * 旗子要等 RCL4 storage 才摘，期间每 300 tick 从 shard3/E53S21 补派一只
 * {WORK:16,CARRY:18,MOVE:16} 的 50 部件 worker。跨 shard 行军慢，目标房
 * 的 RCL3 本地经济又排不出这么多活 ⇒ 实测两房累计 6~9 只大爬空手站桩。
 *
 * 现在：
 *   · 目标房 RCL3 起摘旗、停止一切 claimCrossShard 派发（不管有没有 spawn、
 *     也不管房是不是我们的）；
 *   · 窗口从 300 提到 600 tick（与 claimer 一致）；
 *   · 目标房在途/在役 worker 已有 2 只就不再叠。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "modules", "strategy_claimCrossShard.js"), "utf8");

function makeRoom({ level = 2, workers = 0, workerList, spawns = 1, blueprint = true, my = true }) {
    const spawnList = Array.from({ length: spawns }, (_, i) => ({ id: "sp" + i }));
    const workerCreeps = workerList || Array.from({ length: workers }, () => ({}));
    return {
        name: "E48S19", my, storage: null,
        controller: { level },
        memory: { structMap: blueprint ? { spawn: [[33, 6]] } : {} },
        spawn: spawnList,
        find: type => type === "spawns" ? spawnList : [],
        creeps: role => role === "worker" ? workerCreeps : [],
    };
}

function run({ time = 10000, room }) {
    const removed = [];
    const requests = [];
    const flag = {
        name: "claimCrossShard_shard3_E53S21_E48S19_2",
        pos: { roomName: "E48S19", x: 33, y: 6 },
        memory: { spawnTime: 0 },
        remove() { removed.push(this.name); },
    };
    const ctx = {
        console,
        Creep: function () {},
        RoomPosition: function (x, y, roomName) { this.x = x; this.y = y; this.roomName = roomName; },
        Game: { time, shard: { name: "shard2" }, rooms: { E48S19: room }, creeps: {}, flags: {}, cpu: { bucket: 10000 } },
        Memory: {},
        ManagerCreeps: { calcBodyPart: parts => Object.keys(parts) },
        ManagerFlags: { hasPrefix: () => true, getFlagsByPrefix: () => [flag] },
        ManagerCrossShard: { addCrossShardRequest: (toShard, mission) => requests.push({ toShard, mission }) },
        HelperError: { catchError: fn => fn() },
        UtilsTask: { taskData: (name, reg, path) => ({ taskName: name, path }) },
        StrategyClaim: { ensureClaimBlueprint: () => ({ state: "OK" }), recordOperation() {} },
        FIND_MY_SPAWNS: "spawns",
        STRUCTURE_SPAWN: "spawn",
        WORK: "work", CARRY: "carry", MOVE: "move", TOUGH: "tough", CLAIM: "claim",
        taskDispatchThrottle: false,
    };
    ctx.global = ctx;
    vm.runInNewContext(src, ctx, { filename: "strategy_claimCrossShard.js" });
    ctx.StrategyClaimCrossShard.exec();
    return { removed, requests, flag };
}

// ① RCL3 + 本房 spawn ⇒ 本地经济接管：摘旗、不再补派（这就是现场挂着的那两只房）。
//    同时把空手站桩的跨 shard 大爬（50 部件）转去回收；干活的/小体型本地 worker 不动。
{
    const recycle = [];
    const idleAid = {
        body: Array(50).fill("work"), store: { getUsedCapacity: () => 0 }, memory: { tasks: [] },
        addTask(tasks) { recycle.push(tasks[0].taskName); },
    };
    const busyAid = {
        body: Array(50).fill("work"), store: { getUsedCapacity: () => 0 },
        memory: { tasks: [{ taskName: "carryRes" }] },
        addTask() { throw Error("busy aid worker must keep its task"); },
    };
    const localWorker = {
        body: Array(12).fill("work"), store: { getUsedCapacity: () => 0 }, memory: { tasks: [] },
        addTask() { throw Error("local worker must not be recycled"); },
    };
    const { removed, requests, flag } = run({
        room: makeRoom({ level: 3, workerList: [idleAid, busyAid, localWorker] }),
    });
    assert.deepEqual(removed, [flag.name],
        "RCL3 + spawn 必须摘掉 claimCrossShard 旗，停止跨 shard 补员");
    assert.equal(requests.length, 0,
        "已交接给本地经济后不得再派 50 部件 worker（旧逻辑每 300 tick 派一只）");
    assert.deepEqual(recycle, ["recycleCreep"],
        "空手站桩的跨 shard 大爬必须转去回收；干活中的与本地小 worker 不动");
}

// ② RCL2 仍需要援建：600 tick 窗口内不再重复派（旧窗口 300 会在行军途中叠加）。
{
    const { removed, requests } = run({ time: 500, room: makeRoom({ level: 2 }) });
    assert.equal(requests.length, 0, "500 tick 时 300-tick 旧窗口会再派一只；现在必须等满 600");
    assert.deepEqual(removed, []);
}

// ③ RCL2 窗口已过、目标房还没有 worker ⇒ 正常补一只。
{
    const { requests } = run({ time: 10000, room: makeRoom({ level: 2, workers: 0 }) });
    assert.equal(requests.length, 1, "RCL2 且无 worker 时必须补员");
    assert.equal(requests[0].toShard, "shard3", "补员请求发往出兵 shard");
    assert.equal(requests[0].mission.data.role, "worker");
    assert.equal(requests[0].mission.data.tasks[0].taskName, "moveCrossShardByPath");
}

// ④ 目标房已有 2 只 worker（含行军途中/已到达）⇒ 不叠第三只。
{
    const { requests } = run({ time: 10000, room: makeRoom({ level: 2, workers: 2 }) });
    assert.equal(requests.length, 0, "在役/在途 worker 满 2 只后不得继续投喂");
}

// ⑤ RCL3 但 spawn 还没建成：同样摘旗停派；没有本房 spawn 不做回收（无处回收）。
{
    const untouched = {
        body: Array(50).fill("work"), store: { getUsedCapacity: () => 0 }, memory: { tasks: [] },
        addTask() { throw Error("no spawn => must not add recycle task"); },
    };
    const { removed, requests, flag } = run({
        room: makeRoom({ level: 3, spawns: 0, workerList: [untouched] }),
    });
    assert.deepEqual(removed, [flag.name], "RCL3 起无条件摘旗（不等 spawn）");
    assert.equal(requests.length, 0, "RCL3 后不再派 worker/claimer");
}

// ⑥ 别人的房已经养到 RCL3：同样摘旗，不再派 claimer 去争。
{
    const { removed, requests, flag } = run({ room: makeRoom({ level: 3, my: false }) });
    assert.deepEqual(removed, [flag.name], "非己方 RCL3 房也要摘旗，停止 claimer 派发");
    assert.equal(requests.length, 0, "不再向 RCL3 房派 claimer");
}

console.log("claim-worker-stream: OK");
