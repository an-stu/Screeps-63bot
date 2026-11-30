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
            taskData(taskName, registerFuncName, ops) {
                return Object.assign({taskName, regFun:registerFuncName}, ops || {});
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
    assert.equal(sp.tasks[2].taskName, "crossShardHaulRestock", "取货任务负责循环装货");
    assert.equal(sp.tasks[2].resType, "GH");
    assert.equal(sp.tasks[2].originShard, "shard3");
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

// ── 3b. 循环回执：loop=true 保留在途名额，amount 归零 ────────────────────
{
    const {ctx, spawns} = load();
    ctx.Game.rooms.E41S32 = mkRoom("E41S32", 3000);
    ctx.Memory.crossShardHauls.E41S29 = mkJob({amount:2500, batch:1250, maxInFlight:1});
    ctx.StrategyCrossShardHaul.exec();
    let job = ctx.Memory.crossShardHauls.E41S29;
    let courier = Object.keys(job.inFlight)[0];
    ctx.StrategyCrossShardHaul.receiveReceipt({jobKey:"E41S29", courier, amount:1250, loop:true});
    assert.equal(job.delivered, 1250);
    assert.equal(Object.keys(job.inFlight).length, 1, "循环中的爬继续占在途名额");
    assert.equal(job.inFlight[courier].amount, 0, "已卸货，不再占 outstanding");
    ctx.Game.time += 5;
    ctx.StrategyCrossShardHaul.exec();
    assert.equal(spawns.length, 1, "循环中的爬存在时不得再派新爬");
    ctx.StrategyCrossShardHaul.receiveReceipt({jobKey:"E41S29", courier, amount:1250, loop:false});
    assert.equal(Object.keys(job.inFlight).length, 0, "最终回执释放名额");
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

// ── 6. 交付任务：TTL 够就回程继续搬，不够才回收 ─────────────────────────
{
    const {ctx, receipts} = load();
    const creep = {
        name: "shard3_1000_1",
        memory: {tasks: []},
        ticksToLive: 1200,
        room: {
            name: "E41S29",
            terminal: {id:"t", pos:{roomName:"E41S29", x:20, y:20}, store:{GH:0}},
            storage: null,
        },
        store: {GH: 1250},
        pos: {isNearTo: () => true},
        lastTask() { return this.memory.tasks[this.memory.tasks.length - 1]; },
        addTask(task) { if (Array.isArray(task)) task.forEach(item => this.memory.tasks.push(item)); else this.memory.tasks.push(task); return this; },
        popTask() { this.memory.tasks.pop(); return this; },
        execLastTask() { },
        transfer(target, resType) { this.store[resType] -= 1250; target.store[resType] += 1250; return 0; },
        goTo() { },
        moveTo() { },
    };
    creep.memory.tasks.push({taskName:"crossShardHaulDeliver", roomName:"E41S29", jobKey:"E41S29",
        originShard:"shard3", targetShard:"shard2", resType:"GH",
        path:[{shard:"shard3", roomName:"E40S30", x:14, y:8}],
        returnRoom:"E40S30", originRoom:"E40S30"});
    ctx.Creep.prototype.crossShardHaulDeliver.call(creep);
    assert.equal(creep.room.terminal.store.GH, 1250);
    assert.equal(receipts.length, 1, "送达必须发回执");
    assert.equal(receipts[0].shard, "shard3");
    assert.equal(receipts[0].mission.func, "crossShardHaulReceipt");
    assert.equal(receipts[0].mission.data.amount, 1250);
    assert.equal(receipts[0].mission.data.loop, true, "TTL 足够时必须回程继续搬");
    assert.equal(creep.memory.haulTripTicks, 300, "首次到达用 1500-ticksToLive 记录单程耗时");
    assert.ok(creep.memory.tasks.some(t => t.taskName == "crossShardHaulReturn"), "循环任务里必须有回程");
    assert.equal(creep.memory.tasks.filter(t => t.taskName == "crossShardHaulRestock").length, 0,
        "装货任务由回程过洞后补，不能与回程同时压栈（会重复）");
    assert.ok(!creep.dead, "不能交付完就自杀");
}

{
    // TTL 不够跑完下一整趟（2×单程+100）⇒ 回执 loop=false 并回收
    const {ctx, receipts} = load();
    const creep = {
        name: "shard3_1000_2",
        memory: {tasks: [], haulTripTicks: 300},
        ticksToLive: 500,
        room: {
            name: "E41S29",
            terminal: {id:"t", pos:{roomName:"E41S29", x:20, y:20}, store:{GH:0}},
            storage: null,
        },
        store: {GH: 1250},
        pos: {isNearTo: () => true},
        lastTask() { return this.memory.tasks[this.memory.tasks.length - 1]; },
        addTask(task) { if (Array.isArray(task)) task.forEach(item => this.memory.tasks.push(item)); else this.memory.tasks.push(task); return this; },
        popTask() { this.memory.tasks.pop(); return this; },
        execLastTask() { },
        transfer(target, resType) { this.store[resType] -= 1250; target.store[resType] += 1250; return 0; },
        goTo() { },
        moveTo() { },
    };
    creep.memory.tasks.push({taskName:"crossShardHaulDeliver", roomName:"E41S29", jobKey:"E41S29",
        originShard:"shard3", targetShard:"shard2", resType:"GH",
        path:[{shard:"shard3", roomName:"E40S30", x:14, y:8}],
        returnRoom:"E40S30", originRoom:"E40S30"});
    ctx.Creep.prototype.crossShardHaulDeliver.call(creep);
    assert.equal(receipts[0].mission.data.loop, false, "TTL 不够时不能再回程");
    assert.ok(creep.memory.tasks.some(t => t.taskName == "crossShardHaulRetire"), "必须进入回收任务");
}

{
    // 旧版任务（无 path/returnRoom）即使 TTL 很高也不能回程，必须退役释放名额
    const {ctx, receipts} = load();
    const creep = {
        name: "shard3_1000_3",
        memory: {tasks: []},
        ticksToLive: 1400,
        room: {name:"E41S29", terminal:{id:"t", pos:{roomName:"E41S29", x:20, y:20}, store:{GH:0}}, storage:null},
        store: {GH: 1250},
        pos: {isNearTo: () => true},
        lastTask() { return this.memory.tasks[this.memory.tasks.length - 1]; },
        addTask(task) { if (Array.isArray(task)) task.forEach(item => this.memory.tasks.push(item)); else this.memory.tasks.push(task); return this; },
        popTask() { this.memory.tasks.pop(); return this; },
        execLastTask() { },
        transfer(target, resType) { this.store[resType] -= 1250; target.store[resType] += 1250; return 0; },
        goTo() { }, moveTo() { },
    };
    creep.memory.tasks.push({taskName:"crossShardHaulDeliver", roomName:"E41S29", jobKey:"E41S29",
        originShard:"shard3", resType:"GH"});
    ctx.Creep.prototype.crossShardHaulDeliver.call(creep);
    assert.equal(receipts[0].mission.data.loop, false, "缺 path/returnRoom 的旧任务不能进入循环");
    assert.ok(creep.memory.tasks.some(t => t.taskName == "crossShardHaulRetire"));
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

// Automatic supplies do not spawn from fallback rooms, double-book a resource,
// or exceed the account cap even if a manually configured third slot exists.
{
    const {ctx, spawns} = load();
    ctx.StrategyCrossShardSupply = {courierCap:() => 2, loadLimit:() => 1250};
    ctx.Memory.crossShardHaulMaxInFlight = 3;
    ctx.Game.rooms.E41S32 = mkRoom("E41S32", 3000);
    const home = ctx.Game.rooms.E49S31 = mkRoom("E49S31", 5000);
    home.terminal.store.L = 5000;
    home.terminal.store.H = 5000;
    const supply = (resource, extra) => mkJob({supply:true, sourceRoom:"E49S31", resource, reserve:3000, ...extra});
    ctx.Memory.crossShardHauls = {
        "fallback":supply("GH", {sourceRoom:"E41S32", sourceRooms:["E49S31"]}),
        "GH":supply("GH"), "duplicate":supply("GH"), "L":supply("L"), "H":supply("H"),
    };
    ctx.StrategyCrossShardHaul.exec();
    assert.deepEqual(spawns.map(sp => sp.tasks[0].resType), ["GH","L"]);
    assert.ok(spawns.every(sp => sp.room === "E49S31" && sp.tasks.length === 1));
}

// A scheduled intent is not a shipment. Do not cross until the actual load is
// visible; on arrival credit only the confirmed delta, even with a full terminal.
{
    const {ctx, spawns, receipts} = load();
    const ledger = [];
    ctx.StrategyCrossShardSupply = {courierCap:() => 2, loadLimit:() => 1250,
        recordDelivery:(...entry) => ledger.push(entry)};
    const source = ctx.Game.rooms.E41S32 = mkRoom("E41S32", 4100);
    source.terminal.my = true;
    source.terminal.isActive = () => true;
    ctx.Memory.crossShardHauls.supply = mkJob({supply:true, reserve:3000, amount:1250});
    ctx.StrategyCrossShardHaul.exec();
    let requested = 0;
    let sent = 0;
    const creep = {
        name:spawns[0].name, room:source, ticksToLive:1000,
        memory:{tasks:spawns[0].tasks.slice()},
        store:{GH:0, getFreeCapacity() { return 1100 - this.GH; }},
        pos:{isNearTo:() => true},
        lastTask() { return this.memory.tasks.at(-1); },
        addTask(task) { this.memory.tasks.push(...(Array.isArray(task) ? task : [task])); return this; },
        popTask() { this.memory.tasks.pop(); return this; },
        withdraw(_target, _resource, amount) { requested = amount; return 0; },
        transfer(_target, _resource, amount) { sent = amount; return 0; },
    };
    ctx.Creep.prototype.crossShardHaulRestock.call(creep);
    assert.equal(requested, 1100, "reserve 3000 in gateway before leaving");
    assert.equal(creep.lastTask().taskName, "crossShardHaulRestock");
    ctx.Game.time++;
    creep.store.GH = 1100;
    ctx.Creep.prototype.crossShardHaulRestock.call(creep);
    assert.equal(creep.lastTask().taskName, "moveCrossShardByPath");
    assert.equal(creep.lastTask().peaceful, true);
    assert.equal(creep.lastTask().expectedDestShard, "shard2");
    assert.equal(creep.lastTask().expectedDestRoom, "E40S30");
    creep.popTask();
    creep.ticksToLive = 250;
    creep.memory.haulTripTicks = 100;
    let space = 400;
    creep.room = {name:"E41S29", terminal:{my:true, isActive:() => true,
        store:{getFreeCapacity:() => space}}};
    ctx.Creep.prototype.crossShardHaulDeliver.call(creep);
    assert.equal(sent, 400);
    assert.equal(ledger.length, 0);
    ctx.Game.time++;
    creep.store.GH = 700;
    space = 0;
    ctx.Creep.prototype.crossShardHaulDeliver.call(creep);
    assert.deepEqual(ledger, [["E41S29","GH",400]]);
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].mission.data.phase,"progress");
    assert.equal(receipts[0].mission.data.lifetime,400);
    assert.equal(creep.lastTask().taskName, "crossShardHaulDeliver");
    ctx.Game.time++;
    space = 700;
    ctx.Creep.prototype.crossShardHaulDeliver.call(creep);
    assert.equal(sent, 700);
    ctx.Game.time++;
    creep.store.GH = 0;
    ctx.Creep.prototype.crossShardHaulDeliver.call(creep);
    assert.deepEqual(ledger, [["E41S29","GH",400],["E41S29","GH",700]]);
    const final = receipts[1].mission.data;
    assert.equal(final.amount, 1100);
    assert.equal(final.shipment, 1);
    assert.equal(final.phase,"retire");
    assert.equal(final.lifetime,1100);
    assert.equal(creep.lastTask().taskName, "crossShardHaulRetire");
    ctx.StrategyCrossShardHaul.receiveReceipt(final);
    ctx.StrategyCrossShardHaul.receiveReceipt(receipts[0].mission.data);
    ctx.StrategyCrossShardHaul.receiveReceipt(final);
    assert.equal(ctx.Memory.crossShardHauls.supply.delivered, 1100, "each auto round-trip receipt is credited once");
}

// A migrated courier may exceed the old 2,500 cap. One cumulative newer
// receipt includes earlier trips even when cross-shard messages arrive late.
{
    const {ctx, spawns} = load();
    ctx.StrategyCrossShardSupply = {courierCap:() => 2, loadLimit:() => 1250};
    ctx.Game.rooms.E41S32 = mkRoom("E41S32", 8000);
    const name = "already-hauling";
    const key = "supply:GH";
    const job = ctx.Memory.crossShardHauls[key] = mkJob({supply:true, amount:2500, delivered:1250,
        inFlight:{[name]:{amount:0,tick:ctx.Game.time,lastShipment:1}}});
    ctx.StrategyCrossShardHaul.exec();
    assert.equal(job.amount,undefined);
    const receipt = (shipment,lifetime,phase) => ({jobKey:key,courier:name,shipment,lifetime,phase});
    ctx.StrategyCrossShardHaul.receiveReceipt(receipt(3,2500,"return"));
    ctx.StrategyCrossShardHaul.receiveReceipt(receipt(2,1250,"return"));
    ctx.StrategyCrossShardHaul.receiveReceipt(receipt(3,2500,"return"));
    assert.equal(job.delivered,3750);
    assert.equal(job.inFlight[name].delivered,3750);
    assert.equal(job.done,false);
    const returning = {name,store:{GH:0}, room:ctx.Game.rooms.E41S32, ticksToLive:800,
        memory:{haulSupplyTrip:4,haulTripTicks:100,haulSupplyDelivered:3750},
        lastTask:() => ({jobKey:key,resType:"GH",supply:true}),
        pos:{isNearTo:() => true}, withdraw() { return 0; }};
    returning.room.terminal.my = true;
    returning.room.terminal.isActive = () => true;
    returning.store.getFreeCapacity = () => 1250;
    ctx.Creep.prototype.crossShardHaulRestock.call(returning);
    assert.equal(job.delivered,5000,"returning creep repairs delayed receipts before reloading");
    ctx.Game.time += 5;
    ctx.StrategyCrossShardHaul.exec();
    assert.equal(spawns.length,0,"an active courier owns the resource slot for its lifetime");
    ctx.StrategyCrossShardHaul.receiveReceipt(receipt(4,3750,"retire"));
    assert.equal(job.done,true);
    assert.equal(ctx.Memory.crossShardSupply.history.at(-1).delivered,5000);
    ctx.StrategyCrossShardHaul.receiveReceipt(receipt(4,3750,"retire"));
    assert.equal(ctx.Memory.crossShardSupply.history.length,1);
    ctx.Game.time += 5;
    ctx.StrategyCrossShardHaul.exec();
    assert.equal(spawns.length,0,"only a fresh demand plan can send the next courier");
}

// The destination must ignore the old per-job moreSupply=false carried in
// a pre-release creep's task and use its own remaining lifetime and demand.
{
    const {ctx, receipts} = load();
    ctx.StrategyCrossShardSupply = {wantsAnotherLoad:() => true, recordDelivery() {}};
    const task = {taskName:"crossShardHaulDeliver", roomName:"E41S29", jobKey:"supply:GH",
        originShard:"shard3", targetShard:"shard2", resType:"GH", supply:true,
        moreSupply:false, shipped:1250, path:[{shard:"shard3",roomName:"E40S30",x:14,y:8}], returnRoom:"E40S30"};
    const creep = {name:"migrated", room:{name:"E41S29"}, store:{GH:0}, ticksToLive:800,
        memory:{haulSupplyTrip:3, haulTripTicks:100, tasks:[task]}, lastTask(){return this.memory.tasks.at(-1);},
        popTask(){this.memory.tasks.pop();return this;}, addTask(t){this.memory.tasks.push(t);return this;}};
    ctx.Creep.prototype.crossShardHaulDeliver.call(creep);
    assert.equal(creep.lastTask().taskName,"crossShardHaulReturn");
    assert.equal(receipts[0].mission.data.phase,"return");
    assert.equal(receipts[0].mission.data.lifetime,1250);
}

console.log("cross-shard haul: dispatch, receipts, timeout retry, and confirmed supply delivery OK");
