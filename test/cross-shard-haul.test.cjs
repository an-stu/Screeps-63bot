/**
 * 跨 shard 资源运输（GH 补 lab 强化）的行为测试。
 *
 * 覆盖：
 *  1. 出兵房有货时派 carrier：任务顺序 = 取货 → 虫洞 → 交付，body/批次正确
 *  2. inFlight 未回执前不重复派单（maxInFlight）
 *  3. 目标 shard 回执幂等：只累加一次、清 inFlight、达标置 done
 *  4. 超时未回执的 inFlight 自动清掉并重派
 *  5. 房源没货不派单
 *  6. 交付任务把货转进目标房 terminal 后发回执并自杀
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const SRC = fs.readFileSync(path.join(root, "modules", "strategy_crossShardHaul.js"), "utf8");

function load() {
    const receipts = [];
    const spawns = [];
    const ctx = {
        console,
        CARRY: "carry", MOVE: "move", OK: 0, ERR_FULL: -8,
        RoomPosition: function (x, y, roomName) { this.x = x; this.y = y; this.roomName = roomName; },
        Memory: { crossShardHauls: {} },
        Game: {
            time: 1000,
            shard: { name: "shard3" },
            rooms: {},
            creeps: {},
        },
        Logger: { info() { }, warning() { } },
        UtilsTask: {
            task(obj, taskName, registerFuncName, ops) {
                return Object.assign({
                    taskName, id: obj.id, roomName: obj.pos.roomName,
                    x: obj.pos.x, y: obj.pos.y, regFun: registerFuncName,
                }, ops || {});
            },
        },
        StationHive: {
            trySpawn(room, targetRoomName, body, role, tasks) {
                const name = "shard3_" + ctx.Game.time + "_1";
                spawns.push({name, room:room.name, targetRoomName, body:body.slice(), role, tasks});
                return name;
            },
        },
        ManagerCrossShard: {
            addCrossShardRequest(shard, mission) { receipts.push({shard, mission}); return "x"; },
        },
        Creep: { prototype: {} },
    };
    ctx.global = ctx;
    ctx.taskDispatchThrottle = false;
    vm.runInNewContext(SRC, ctx, { filename: "strategy_crossShardHaul.js" });
    return {ctx, receipts, spawns};
}

function mkRoom(name, gh) {
    return {
        name, my: true,
        pos: {roomName:name, x:25, y:25},
        terminal: {id:"term_" + name, pos:{roomName:name, x:20, y:20}, store:{GH:gh, energy:100000}},
        storage: {id:"stor_" + name, pos:{roomName:name, x:21, y:20}, store:{GH:0, energy:50000}},
        spawn: [{id:"sp_" + name}],
    };
}

function mkJob(overrides = {}) {
    return Object.assign({
        originShard: "shard3",
        sourceRoom: "E41S32",
        targetShard: "shard2",
        targetRoom: "E41S29",
        resource: "GH",
        amount: 1250,
        batch: 1250,
        maxInFlight: 1,
        path: {path:[{shard:"shard3", roomName:"E40S30", x:14, y:8}]},
        delivered: 0,
        inFlight: {},
        enabled: true,
    }, overrides);
}

// ── 1. 派单：任务顺序 + body + 记录 inFlight ─────────────────────────────
{
    const {ctx, spawns, receipts} = load();
    ctx.Game.rooms.E41S32 = mkRoom("E41S32", 3000);
    ctx.Memory.crossShardHauls.E41S29 = mkJob();
    ctx.StrategyCrossShardHaul.exec();

    assert.equal(spawns.length, 1, "有货且无 inFlight 时必须派一只");
    const sp = spawns[0];
    assert.equal(sp.role, "crossShardHauler");
    assert.equal(sp.targetRoomName, "E41S29");
    assert.equal(sp.body.filter(p => p === "carry").length, 25, "单趟 1250 GH = 25 CARRY");
    assert.equal(sp.body.filter(p => p === "move").length, 25, "配 25 MOVE（1:1，且 50 部件上限）");
    assert.equal(sp.tasks.length, 3);
    assert.equal(sp.tasks[0].taskName, "crossShardHaulDeliver", "栈顶（最后压入）是取货，最先执行");
    assert.equal(sp.tasks[1].taskName, "moveCrossShardByPath");
    assert.equal(sp.tasks[2].taskName, "carryRes");
    assert.equal(sp.tasks[2].resType, "GH");
    assert.equal(sp.tasks[2].resCount, 1250);
    assert.equal(sp.tasks[0].originShard, "shard3");
    assert.equal(sp.tasks[0].jobKey, "E41S29");
    assert.equal(Object.keys(ctx.Memory.crossShardHauls.E41S29.inFlight).length, 1);
    assert.equal(receipts.length, 0);

    // ── 2. 已有一只在途：maxInFlight=1 不再派 ────────────────────────────
    ctx.Game.time = 1005;
    ctx.StrategyCrossShardHaul.exec();
    assert.equal(spawns.length, 1, "inFlight 未回执前不得重复派单");

    // ── 3. 回执幂等 ──────────────────────────────────────────────────────
    let job = ctx.Memory.crossShardHauls.E41S29;
    let courier = Object.keys(job.inFlight)[0];
    ctx.StrategyCrossShardHaul.receiveReceipt({jobKey:"E41S29", courier, amount:1250});
    assert.equal(job.delivered, 1250);
    assert.equal(Object.keys(job.inFlight).length, 0);
    assert.equal(job.done, true);
    ctx.StrategyCrossShardHaul.receiveReceipt({jobKey:"E41S29", courier, amount:1250});
    assert.equal(job.delivered, 1250, "重复回执必须幂等");
    ctx.Game.time = 1010;
    ctx.StrategyCrossShardHaul.exec();
    assert.equal(spawns.length, 1, "达标后不再派单");
}

// ── 4. 超时无回执 ⇒ 清 inFlight 并重派 ────────────────────────────────────
{
    const {ctx, spawns} = load();
    ctx.Game.rooms.E41S32 = mkRoom("E41S32", 3000);
    ctx.Memory.crossShardHauls.E41S29 = mkJob({maxInFlight: 1});
    ctx.StrategyCrossShardHaul.exec();
    assert.equal(spawns.length, 1);
    let job = ctx.Memory.crossShardHauls.E41S29;
    let courier = Object.keys(job.inFlight)[0];
    job.inFlight[courier].tick = ctx.Game.time - 3000;
    ctx.Game.time += 5;
    ctx.StrategyCrossShardHaul.exec();
    assert.equal(Object.keys(job.inFlight).length, 1, "旧记录清掉后应有一只新的在途");
    assert.equal(spawns.length, 2, "超时后必须重派");
}

// ── 5. 房源没货：不派单 ──────────────────────────────────────────────────
{
    const {ctx, spawns} = load();
    ctx.Game.rooms.E41S32 = mkRoom("E41S32", 0);
    ctx.Memory.crossShardHauls.E41S29 = mkJob();
    ctx.StrategyCrossShardHaul.exec();
    assert.equal(spawns.length, 0);
}

// ── 6. 交付任务：transfer 到 terminal、回执、自杀 ─────────────────────────
{
    const {ctx, receipts} = load();
    const creep = {
        name: "shard3_1000_1",
        room: {
            name: "E41S29",
            terminal: {id:"t", pos:{roomName:"E41S29", x:20, y:20}, store:{GH:0}},
            storage: null,
        },
        store: {GH: 1250},
        pos: {isNearTo: () => true},
        lastTask() {
            return {taskName:"crossShardHaulDeliver", roomName:"E41S29", jobKey:"E41S29",
                originShard:"shard3", resType:"GH", amount:1250};
        },
        transfer(target, resType) { this.store[resType] -= 1250; target.store[resType] += 1250; return 0; },
        popTask() { this.popped = true; return this; },
        execLastTask() { },
        suicide() { this.dead = true; },
        goTo() { },
        moveTo() { },
    };
    ctx.Creep.prototype.crossShardHaulDeliver.call(creep);
    assert.equal(creep.room.terminal.store.GH, 1250);
    assert.equal(receipts.length, 1, "送达必须发回执");
    assert.equal(receipts[0].shard, "shard3");
    assert.equal(receipts[0].mission.func, "crossShardHaulReceipt");
    assert.equal(receipts[0].mission.data.amount, 1250);
    assert.equal(creep.dead, true, "交付后 carrier 自杀，不再占用目标房");
}

// ── 6b. sourceRooms 回落：主房没货时从备用房出兵 ─────────────────────────
{
    const {ctx, spawns} = load();
    ctx.Game.rooms.E41S32 = mkRoom("E41S32", 0);
    ctx.Game.rooms.E41S23 = mkRoom("E41S23", 3000);
    ctx.Memory.crossShardHauls.E41S29 = mkJob({
        sourceRoom:"E41S32", sourceRooms:["E41S23"], amount:1250, batch:1250,
    });
    ctx.StrategyCrossShardHaul.exec();
    assert.equal(spawns.length, 1, "主房没货时必须按 sourceRooms 回落");
    assert.equal(spawns[0].room, "E41S23", "应从备用房 E41S23 出兵");
    assert.equal(spawns[0].tasks[2].id, "term_E41S23", "取货目标也必须是备用房");
}

// ── 7. 全局在途上限：Memory.crossShardHaulMaxInFlight=1 时两个房只派一只 ───
{
    const {ctx, spawns} = load();
    ctx.Game.rooms.E41S32 = mkRoom("E41S32", 3000);
    ctx.Game.rooms.E49S31 = mkRoom("E49S31", 3000);
    ctx.Memory.crossShardHauls.E41S29 = mkJob({amount:1250, batch:1250});
    ctx.Memory.crossShardHauls.E51S29 = mkJob({
        sourceRoom:"E49S31", targetRoom:"E51S29", amount:1250, batch:1250,
    });
    ctx.Memory.crossShardHaulMaxInFlight = 1;
    ctx.StrategyCrossShardHaul.exec();
    assert.equal(spawns.length, 1, "全局上限 1 时两个任务合计只允许一只在途");
    assert.equal(spawns[0].room, "E41S32", "按配置顺序先补第一个目标房");
}

console.log("cross-shard haul: dispatch order, receipts, timeout retry, delivery transfer OK");
