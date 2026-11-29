/**
 * 跨 shard 资源运输（GH 等）。
 *
 * 配置写在**出发 shard** 的 Memory.crossShardHauls，按目标房名归档：
 *
 * Memory.crossShardHauls.E41S29 = {
 *   originShard: "shard3",
 *   sourceRoom: "E41S32",
 *   targetShard: "shard2",
 *   targetRoom: "E41S29",
 *   resource: "GH",
 *   amount: 3000,          // 目标房累计要补的数量
 *   batch: 1500,           // 每趟 carrier 携带量（50 的整数倍）
 *   path: {path:[{shard:"shard3",roomName:"E40S30",x:14,y:8}]},
 *   delivered: 0,          // 由回执累加
 *   inFlight: {},          // 已派出、未回执的爬
 *   enabled: true,
 * }
 *
 * 任务链：carryRes（源 terminal/storage 取货）→ moveCrossShardByPath（虫洞）
 * → crossShardHaulDeliver（落地后转目标房 terminal）。送达后由目标 shard 发
 * `crossShardHaulReceipt` 回出发 shard 记账；超时未回执的 inFlight 会被清掉并重派。
 */
const HAUL_INTERVAL = 5;
const IN_FLIGHT_TIMEOUT = 2500;
// Screeps 单爬上限 50 部件；1 CARRY : 1 MOVE 下每趟最多 25×50 = 1,250。
// 2026-11-29 实测：配置 1,500（30C+30M=60 部件）会被 spawnCreep 直接拒绝，
// trySpawn 只留下 spawnFailure，看起来像「钩子没跑」。
const MAX_HAUL_CARRY = 25;
const DEFAULT_BATCH = MAX_HAUL_CARRY * 50;
const HAULER_ROLE = "crossShardHauler";

function validRoomName(value) {
    return typeof value == "string" && /^[WE]\d+[NS]\d+$/.test(value);
}

function validShardName(value) {
    return typeof value == "string" && /^shard\d+$/.test(value);
}

function routeOf(job) {
    let route = job.path;
    if (route && !Array.isArray(route) && Array.isArray(route.path)) route = route.path;
    if (!Array.isArray(route) || !route.length) return null;
    let result = [];
    for (let point of route) {
        if (!point || !validShardName(point.shard) || !validRoomName(point.roomName)
            || !Number.isInteger(point.x) || point.x < 0 || point.x > 49
            || !Number.isInteger(point.y) || point.y < 0 || point.y > 49) return null;
        result.push({shard:point.shard, roomName:point.roomName, x:point.x, y:point.y});
    }
    return result;
}

function inFlightAmount(job) {
    let sum = 0;
    for (let name in job.inFlight) sum += job.inFlight[name].amount || 0;
    return sum;
}

/** 候选出兵房：主房在前，`sourceRooms` 作为主房 GH 不足时的回落。 */
function sourceRoomsOf(job) {
    let names = [];
    let add = name => {
        if (validRoomName(name) && !names.includes(name)) names.push(name);
    };
    add(job.sourceRoom);
    if (Array.isArray(job.sourceRooms)) job.sourceRooms.forEach(add);
    return names;
}

function roomStock(room, resource) {
    return (room.terminal ? room.terminal.store[resource] || 0 : 0)
        + (room.storage ? room.storage.store[resource] || 0 : 0);
}

function pickSource(room, resource, batch) {
    let terminal = room.terminal, storage = room.storage;
    let terminalCnt = terminal ? (terminal.store[resource] || 0) : 0;
    let storageCnt = storage ? (storage.store[resource] || 0) : 0;
    if (terminalCnt >= batch) return terminal;
    if (storageCnt >= batch) return storage;
    if (terminalCnt >= storageCnt && terminalCnt > 0) return terminal;
    if (storageCnt > 0) return storage;
    return null;
}

function sendReceipt(creep, task, amount) {
    if (!global.ManagerCrossShard || typeof ManagerCrossShard.addCrossShardRequest != "function") return;
    if (!task || !task.originShard || !task.jobKey) return;
    ManagerCrossShard.addCrossShardRequest(task.originShard, {
        func:"crossShardHaulReceipt",
        data:{jobKey:task.jobKey, courier:creep.name, amount:amount || 0},
    });
}

/**
 * 落地后的交付任务。必须容忍目标房临时没视野/terminal 满：每 tick 重试，
 * 不弹任务。送达后发回执并自杀（body 成本远低于一次跨 shard 运输的价值）。
 */
Creep.prototype.crossShardHaulDeliver = function () {
    let task = this.lastTask();
    if (!task || !task.roomName) return this.popTask().execLastTask();
    if (this.room.name != task.roomName) {
        this.goTo(new RoomPosition(25, 25, task.roomName));
        return;
    }
    let target = this.room.terminal || this.room.storage;
    if (!target) return;
    let amount = this.store[task.resType] || 0;
    if (!amount) {
        sendReceipt(this, task, 0);
        this.popTask();
        this.suicide();
        return;
    }
    if (!this.pos.isNearTo(target)) {
        this.moveTo(target, {visualizePathStyle:{stroke:'#ffffff'}});
        return;
    }
    let code = this.transfer(target, task.resType);
    if (code == OK) {
        let delivered = amount - (this.store[task.resType] || 0);
        sendReceipt(this, task, delivered);
        this.popTask();
        this.suicide();
    }
};

let pro = {
    exec() {
        if (!Memory.crossShardHauls) return;
        if (global.taskDispatchThrottle !== false && Game.time % HAUL_INTERVAL != 0) return;
        let local = Game.shard.name;
        // 全局在途上限：Memory.crossShardHaulMaxInFlight = 1 时整个账号同时只派一只，
        // 两个目标房按配置顺序轮流补货（用户 2026-11-29：后续就一只）。
        let maxTotalInFlight = Number(Memory.crossShardHaulMaxInFlight);
        if (!isFinite(maxTotalInFlight) || maxTotalInFlight <= 0) maxTotalInFlight = Infinity;
        let totalInFlight = 0;
        for (let name in Memory.crossShardHauls) {
            let job = Memory.crossShardHauls[name];
            if (!job || !validRoomName(job.targetRoom)) continue;
            totalInFlight += Object.keys(job.inFlight || {}).length;
        }
        for (let key in Memory.crossShardHauls) {
            let job = Memory.crossShardHauls[key];
            if (!job || !validRoomName(job.targetRoom) || !validRoomName(job.sourceRoom)
                || !validShardName(job.originShard) || !validShardName(job.targetShard)) continue;
            job.inFlight = job.inFlight || {};
            job.delivered = Number(job.delivered) || 0;
            job.amount = Number(job.amount) || 0;

            for (let name in job.inFlight) {
                let record = job.inFlight[name];
                if (!record || !Number.isFinite(record.tick)) {
                    delete job.inFlight[name];
                    continue;
                }
                if (Game.time - record.tick > IN_FLIGHT_TIMEOUT) delete job.inFlight[name];
            }

            if (job.enabled === false || local != job.originShard) continue;
            let outstanding = job.amount - job.delivered - inFlightAmount(job);
            if (outstanding < 50) continue;
            let maxInFlight = Math.max(1, Math.floor(job.maxInFlight || 2));
            if (Object.keys(job.inFlight).length >= maxInFlight) continue;
            if (totalInFlight >= maxTotalInFlight) continue;

            let route = routeOf(job);
            if (!route) continue;
            // 单源房往往不够 3 万 GH：按 sourceRoom → sourceRooms 顺序找第一个
            // 够一整趟的房；都不够就退回库存最多的那个，按剩余量发车。
            let desired = Math.min(job.batch || DEFAULT_BATCH, DEFAULT_BATCH, outstanding);
            let room, stock = 0, fallbackRoom, fallbackStock = 0;
            for (let name of sourceRoomsOf(job)) {
                let candidate = Game.rooms[name];
                if (!candidate || !candidate.my || !candidate.terminal
                    || !candidate.spawn || !candidate.spawn.length) continue;
                let candidateStock = roomStock(candidate, job.resource);
                if (candidateStock >= desired) {
                    room = candidate;
                    stock = candidateStock;
                    break;
                }
                if (candidateStock > fallbackStock) {
                    fallbackRoom = candidate;
                    fallbackStock = candidateStock;
                }
            }
            if (!room) {
                room = fallbackRoom;
                stock = fallbackStock;
            }
            if (!room || stock < 50) continue;
            let batch = Math.min(desired, stock);
            batch = Math.floor(batch / 50) * 50;
            if (batch < 50) continue;
            let source = pickSource(room, job.resource, batch);
            if (!source) continue;
            let carryParts = Math.ceil(batch / 50);
            let body = [];
            for (let index = 0; index < carryParts; index++) body.push(MOVE, CARRY);
            let tasks = [
                {taskName:"crossShardHaulDeliver", roomName:job.targetRoom, jobKey:key,
                    originShard:job.originShard, resType:job.resource, amount:batch},
                {taskName:"moveCrossShardByPath", path:route.map(point => Object.assign({}, point)), index:0},
                UtilsTask.task(source, "carryRes", undefined, {resType:job.resource, resCount:batch}),
            ];
            // 经济孵化先跑：只吃剩下的 spawn 与能量；清掉上一轮遗留的失败标记。
            room.spawnFailure = false;
            let name = StationHive.trySpawn(room, job.targetRoom, body, HAULER_ROLE, tasks);
            if (!name) continue;
            job.inFlight[name] = {amount:batch, tick:Game.time};
            totalInFlight++;
            if (global.Logger) Logger.info("CrossShardHaul", "dispatch", key, job.resource, batch, name);
        }
    },

    /** 目标 shard 的回执：只在 inFlight 记录存在时累加，重复回执幂等。 */
    receiveReceipt(data) {
        if (!data || !data.jobKey || !data.courier) return true;
        let job = Memory.crossShardHauls && Memory.crossShardHauls[data.jobKey];
        if (!job || !job.inFlight || !job.inFlight[data.courier]) return true;
        let amount = Math.max(0, Number(data.amount) || 0);
        delete job.inFlight[data.courier];
        job.delivered = Math.min(job.amount || 0, (job.delivered || 0) + amount);
        if (job.delivered >= job.amount) job.done = true;
        if (global.Logger) Logger.info("CrossShardHaul", "receipt", data.jobKey, amount, job.delivered + "/" + job.amount);
        return true;
    },
};

global.StrategyCrossShardHaul = pro;
global.missionFunc = global.missionFunc || {};
global.missionFunc.crossShardHaulReceipt = data => pro.receiveReceipt(data);
