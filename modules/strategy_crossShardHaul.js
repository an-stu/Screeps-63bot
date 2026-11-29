/**
 * 跨 shard 资源运输（GH 等），carrier 循环使用。
 *
 * 配置写在**出发 shard** 的 Memory.crossShardHauls，按目标房名归档：
 *
 * Memory.crossShardHauls.E41S29 = {
 *   originShard: "shard3",
 *   sourceRoom: "E41S32",           // 主出兵房
 *   sourceRooms: ["E41S23"],        // 主房 GH 不够时的回落房
 *   targetShard: "shard2",
 *   targetRoom: "E41S29",
 *   resource: "GH",
 *   amount: 30000,                  // 目标房累计要补的数量
 *   batch: 1250,                    // 每趟携带量（50 的整数倍，上限 1250）
 *   path: {path:[{shard:"shard3",roomName:"E40S30",x:14,y:8}]},
 *   delivered: 0,                   // 由回执累加
 *   inFlight: {},                   // 一只爬从派出到退役只占一条
 *   enabled: true,
 * }
 *
 * 任务循环：
 *   crossShardHaulRestock（取货）→ moveCrossShardByPath（去程）
 *   → crossShardHaulDeliver（交付）→ crossShardHaulReturn（回程）
 *   → crossShardHaulRestock …
 *
 * 送达后不自杀：首次到达时用 `1500 - ticksToLive` 记录单程耗时，剩余 TTL
 * 还够 `2×单程 + 100` 就空车回 origin shard 重装再跑；不够才在目标房回收。
 * 目标房回执 `crossShardHaulReceipt` 负责累加 delivered；循环中的爬在
 * inFlight 里保留（amount 置 0），退役/超时才删除。
 */
const HAUL_INTERVAL = 5;
const IN_FLIGHT_TIMEOUT = 2500;
// Screeps 单爬上限 50 部件；1 CARRY : 1 MOVE 下每趟最多 25×50 = 1,250。
const MAX_HAUL_CARRY = 25;
const DEFAULT_BATCH = MAX_HAUL_CARRY * 50;
const LOOP_RESERVE_MARGIN = 100;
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

function routeCopy(route) {
    return route.map(point => Object.assign({}, point));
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

function inFlightAmount(job) {
    let sum = 0;
    for (let name in job.inFlight) sum += job.inFlight[name].amount || 0;
    return sum;
}

/** 任务公共字段：job 标识、两个 shard、路线、回程/回 origin 的落点房。 */
function taskBase(jobKey, job, route) {
    return {
        jobKey: jobKey,
        originShard: job.originShard,
        targetShard: job.targetShard,
        resType: job.resource,
        path: routeCopy(route),
        returnRoom: job.returnRoom || route[route.length - 1].roomName,
        originRoom: route[0].roomName,
    };
}

function deliverTask(jobKey, job, route) {
    return Object.assign({taskName:"crossShardHaulDeliver", roomName:job.targetRoom}, taskBase(jobKey, job, route));
}

function restockTask(jobKey, job, route) {
    return Object.assign({taskName:"crossShardHaulRestock"}, taskBase(jobKey, job, route));
}

function returnTaskFrom(task) {
    return Object.assign({taskName:"crossShardHaulReturn"}, {
        jobKey:task.jobKey, originShard:task.originShard, targetShard:task.targetShard,
        resType:task.resType, path:task.path, returnRoom:task.returnRoom, originRoom:task.originRoom,
    });
}

function restockTaskFrom(task) {
    return Object.assign({taskName:"crossShardHaulRestock"}, {
        jobKey:task.jobKey, originShard:task.originShard, targetShard:task.targetShard,
        resType:task.resType, path:task.path, returnRoom:task.returnRoom, originRoom:task.originRoom,
    });
}

function deliverTaskFrom(task, targetRoom) {
    return Object.assign({taskName:"crossShardHaulDeliver", roomName:targetRoom}, {
        jobKey:task.jobKey, originShard:task.originShard, targetShard:task.targetShard,
        resType:task.resType, path:task.path, returnRoom:task.returnRoom, originRoom:task.originRoom,
    });
}

function sendReceipt(creep, task, amount, loop, tripTicks) {
    if (!global.ManagerCrossShard || typeof ManagerCrossShard.addCrossShardRequest != "function") return;
    if (!task || !task.originShard || !task.jobKey) return;
    ManagerCrossShard.addCrossShardRequest(task.originShard, {
        func:"crossShardHaulReceipt",
        data:{jobKey:task.jobKey, courier:creep.name, amount:amount || 0, loop:!!loop, tripTicks:tripTicks || undefined},
    });
}

function retire(creep, job) {
    if (job && job.inFlight) delete job.inFlight[creep.name];
    creep.popTask();
    creep.addTask([UtilsTask.taskData("crossShardHaulRetire")]).execLastTask();
}

/** 回 origin shard 装货；没有库存就原地等，任务完成/配置删除则回收。 */
Creep.prototype.crossShardHaulRestock = function () {
    let task = this.lastTask();
    if (!task || !task.jobKey) return this.popTask().execLastTask();
    let job = Memory.crossShardHauls && Memory.crossShardHauls[task.jobKey];
    if (!job || job.enabled === false || this.memory.haulRetire
        || (job.delivered || 0) >= (job.amount || 0)) return retire(this, job);

    let desired = Math.min(job.batch || DEFAULT_BATCH, DEFAULT_BATCH);
    let room, stock = 0, fallback, fallbackStock = 0;
    for (let name of sourceRoomsOf(job)) {
        let candidate = Game.rooms[name];
        if (!candidate || !candidate.my) continue;
        let candidateStock = roomStock(candidate, task.resType);
        if (candidateStock >= desired) {
            room = candidate;
            stock = candidateStock;
            break;
        }
        if (candidateStock > fallbackStock) {
            fallback = candidate;
            fallbackStock = candidateStock;
        }
    }
    if (!room) {
        room = fallback;
        stock = fallbackStock;
    }
    if (!room || stock < 50) return;
    if (this.room.name != room.name) {
        this.goTo(new RoomPosition(25, 25, room.name));
        return;
    }
    let source = pickSource(room, task.resType, Math.min(desired, stock));
    if (!source) return;
    if (!this.pos.isNearTo(source)) {
        this.moveTo(source, {visualizePathStyle:{stroke:'#67ffed'}});
        return;
    }
    let free = this.store.getFreeCapacity(task.resType);
    if (free <= 0) {
        this.popTask();
        this.addTask([deliverTaskFrom(task, job.targetRoom), {taskName:"moveCrossShardByPath", path:routeCopy(task.path), index:0}]);
        return this.execLastTask();
    }
    let code = this.withdraw(source, task.resType, Math.min(desired, stock, free));
    if (code == OK) {
        this.popTask();
        this.addTask([deliverTaskFrom(task, job.targetRoom), {taskName:"moveCrossShardByPath", path:routeCopy(task.path), index:0}]);
        this.execLastTask();
    } else if (code == ERR_NOT_ENOUGH_RESOURCES) {
        // 库存被别的任务抽走：下一 tick 重新选房，不弹出周期任务。
        this.popTask();
        this.addTask([restockTaskFrom(task)]);
    }
};

/** 目标房交付；TTL 够下一整趟就回程重装，否则回收。 */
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
        sendReceipt(this, task, 0, false);
        return retire(this, null);
    }
    if (!this.pos.isNearTo(target)) {
        this.moveTo(target, {visualizePathStyle:{stroke:'#ffffff'}});
        return;
    }
    // 用户口径：首次到达时 1500 - ticksToLive 就是该房单程耗时。
    let trip = this.memory.haulTripTicks;
    if (!trip && this.ticksToLive) trip = this.memory.haulTripTicks = Math.max(100, 1500 - this.ticksToLive);
    // transfer 之后同一 tick 读 store 可能还是旧值（实测回执记成 0），
    // 按本次实际转移量记账。
    let free = typeof target.store.getFreeCapacity == "function" ? target.store.getFreeCapacity(task.resType) : Infinity;
    if (free <= 0) return;
    let delivered = Math.min(amount, free);
    let code = this.transfer(target, task.resType, delivered);
    if (code != OK) return;
    // 旧版任务没有 path/returnRoom（无法回程）：按退役处理，避免占着在途名额。
    let canLoop = Array.isArray(task.path) && !!task.returnRoom
        && !this.memory.haulRetire && this.ticksToLive > (trip || 300) * 2 + LOOP_RESERVE_MARGIN;
    sendReceipt(this, task, delivered, canLoop, trip);
    this.popTask();
    if (canLoop) {
        // 只排回程；restock + 去程由 crossShardHaulReturn 过洞后补，避免重复压栈。
        this.addTask([returnTaskFrom(task)]);
        this.execLastTask();
    } else {
        this.addTask([UtilsTask.taskData("crossShardHaulRetire")]).execLastTask();
    }
};

/** 在目标 shard 找回到 origin 的虫洞，把路线交给 moveCrossShardByPath。 */
Creep.prototype.crossShardHaulReturn = function () {
    let task = this.lastTask();
    if (!task || !task.returnRoom) return this.popTask().execLastTask();
    if (this.room.name != task.returnRoom) {
        this.goTo(new RoomPosition(25, 25, task.returnRoom));
        return;
    }
    let portals = this.room.find(FIND_STRUCTURES, {filter: structure =>
        structure.structureType == STRUCTURE_PORTAL && structure.destination
        && structure.destination.shard == task.originShard});
    if (!portals.length) return;
    let portal = portals.find(structure => !task.originRoom || structure.destination.room == task.originRoom) || portals[0];
    this.popTask();
    this.addTask([
        restockTaskFrom(task),
        {taskName:"moveCrossShardByPath", path:[{
            shard:task.targetShard, roomName:this.room.name, x:portal.pos.x, y:portal.pos.y,
        }], index:0},
    ]);
    this.execLastTask();
};

/** 终生退役：附近有 spawn 就回收，没有则自杀。不依赖 mainRoom（可能不在本 shard）。 */
Creep.prototype.crossShardHaulRetire = function () {
    let spawn = this.room && this.room.my && this.room.spawn && this.room.spawn.head();
    if (!spawn) {
        this.suicide();
        return;
    }
    if (!this.pos.isNearTo(spawn)) {
        this.moveTo(spawn, {visualizePathStyle:{stroke:'#888888'}});
        return;
    }
    spawn.recycleCreep(this);
};

let pro = {
    exec() {
        if (!Memory.crossShardHauls) return;
        if (global.taskDispatchThrottle !== false && Game.time % HAUL_INTERVAL != 0) return;
        let local = Game.shard.name;
        // 全局在途上限：Memory.crossShardHaulMaxInFlight = 1 时整个账号同时只派一只；
        // 当前任务配置为 2（每房一只）。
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
            let carryParts = Math.ceil(batch / 50);
            let body = [];
            for (let index = 0; index < carryParts; index++) body.push(MOVE, CARRY);
            let tasks = [
                deliverTask(key, job, route),
                {taskName:"moveCrossShardByPath", path:routeCopy(route), index:0},
                restockTask(key, job, route),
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
        let record = job.inFlight[data.courier];
        let amount = Math.max(0, Number(data.amount) || 0);
        job.delivered = Math.min(job.amount || 0, (job.delivered || 0) + amount);
        if (data.loop) {
            // 爬还会回来继续搬：保留在途名额，但不再占用 outstanding。
            record.amount = 0;
            record.tripTicks = Number(data.tripTicks) || record.tripTicks;
        } else {
            delete job.inFlight[data.courier];
        }
        if (job.delivered >= job.amount) job.done = true;
        if (global.Logger) Logger.info("CrossShardHaul", "receipt", data.jobKey, amount, job.delivered + "/" + job.amount);
        return true;
    },
};

global.StrategyCrossShardHaul = pro;
global.missionFunc = global.missionFunc || {};
global.missionFunc.crossShardHaulReceipt = data => pro.receiveReceipt(data);
