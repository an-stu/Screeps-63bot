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
 *   batch: 1250,                    // 每趟携带量（50 的整数倍，上限 1250）。
 *                                   // 用户 2026-12-04：只要还有缺口就按满编搬，
 *                                   // 不按缺口裁剪（出发房存量不足才减量）。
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
const SUPPLY_MIN_BATCH = 250;
const SUPPLY_LEASE_MS = 2 * 60 * 60 * 1000;
const SUPPLY_HISTORY_LIMIT = 24;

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
    if (!job.supply && Array.isArray(job.sourceRooms)) job.sourceRooms.forEach(add);
    return names;
}

function roomStock(room, resource) {
    return (room.terminal ? room.terminal.store[resource] || 0 : 0)
        + (room.storage ? room.storage.store[resource] || 0 : 0);
}

function availableStock(room, job) {
    return Math.max(0, roomStock(room, job.resource) - (job.supply ? job.reserve || 0 : 0));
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
        supply: job.supply,
    };
}

function deliverTask(jobKey, job, route) {
    return Object.assign({taskName:"crossShardHaulDeliver", roomName:job.targetRoom}, taskBase(jobKey, job, route));
}

function restockTask(jobKey, job, route) {
    return Object.assign({taskName:"crossShardHaulRestock"}, taskBase(jobKey, job, route));
}

function assignmentField(task) {
    return task.assignment === undefined ? {} : {assignment:task.assignment};
}

function returnTaskFrom(task) {
    return Object.assign({taskName:"crossShardHaulReturn"}, {
        jobKey:task.jobKey, originShard:task.originShard, targetShard:task.targetShard,
        resType:task.resType, path:task.path, returnRoom:task.returnRoom, originRoom:task.originRoom, supply:task.supply,
        ...assignmentField(task),
    });
}

function restockTaskFrom(task) {
    return Object.assign({taskName:"crossShardHaulRestock"}, {
        jobKey:task.jobKey, originShard:task.originShard, targetShard:task.targetShard,
        resType:task.resType, path:task.path, returnRoom:task.returnRoom, originRoom:task.originRoom, supply:task.supply,
        ...assignmentField(task),
    });
}

function deliverTaskFrom(task, targetRoom) {
    return Object.assign({taskName:"crossShardHaulDeliver", roomName:targetRoom}, {
        jobKey:task.jobKey, originShard:task.originShard, targetShard:task.targetShard,
        resType:task.resType, path:task.path, returnRoom:task.returnRoom, originRoom:task.originRoom, supply:task.supply,
        ...assignmentField(task),
    });
}

function travelTask(path, destShard, destRoom) {
    return {taskName:"moveCrossShardByPath", path:routeCopy(path), index:0, peaceful:true,
        expectedDestShard:destShard, expectedDestRoom:destRoom};
}

function sendReceipt(creep, task, amount, loop, tripTicks) {
    if (!global.ManagerCrossShard || typeof ManagerCrossShard.addCrossShardRequest != "function") return;
    if (!task || !task.originShard || !task.jobKey) return;
    ManagerCrossShard.addCrossShardRequest(task.originShard, {
        func:"crossShardHaulReceipt",
        data:{jobKey:task.jobKey, courier:creep.name, amount:amount || 0, loop:!!loop, tripTicks:tripTicks || undefined,
            shipment:task.supply ? creep.memory.haulSupplyTrip : undefined},
    });
}

function migrateSupply(job) {
    if (!job?.supply || job.lifetime) return;
    job.lifetime = true;
    job.batch = DEFAULT_BATCH;
    for (const record of Object.values(job.inFlight || {})) {
        if (!record) continue;
        // Old auto jobs had one active slot. Only carry over receipts already
        // acknowledged for that slot; don't attribute an unattached old total.
        if (record.lastShipment > 0) {
            record.delivered = Number(job.delivered) || 0;
            record.migrated = true;
        }
    }
    if (Object.keys(job.inFlight || {}).length) job.done = false;
    delete job.amount;
}

function finishSupply(job, courier, reason) {
    const record = job.inFlight?.[courier];
    if (!record) return;
    const now = Date.now();
    const state = Memory.crossShardSupply || (Memory.crossShardSupply = {});
    const history = state.history || (state.history = []);
    history.push({courier, resource:job.resource, from:job.sourceRoom, to:job.targetRoom,
        delivered:record.delivered || 0, startedAt:record.at, endedAt:now, reason,
        migrated:record.migrated || undefined, lifecycleDelivered:record.lifecycleDelivered || 0,
        ...assignmentField(record)});
    if (history.length > SUPPLY_HISTORY_LIMIT) history.splice(0, history.length - SUPPLY_HISTORY_LIMIT);
    const recheck = state.recheckAfter || (state.recheckAfter = {});
    recheck[job.resource] = now;
    delete job.inFlight[courier];
    job.done = true; // A new courier needs a new decision from fresh demand.
}

function retire(creep, job, reason) {
    if (job?.supply) finishSupply(job, creep.name, reason || "retired");
    else if (job?.inFlight) delete job.inFlight[creep.name];
    creep.popTask();
    creep.addTask([UtilsTask.taskData("crossShardHaulRetire")]).execLastTask();
}

function trySwitchSupply(creep, task, job, record) {
    if (creep.store.getUsedCapacity?.() > 0) return false;
    if (task.reassignAfter > Game.time) return true;
    const choice = global.StrategyCrossShardSupply?.nextAssignment?.(job);
    if (choice?.wait) {
        task.reassignAfter = Game.time + 20;
        return true;
    }
    const next = choice?.job;
    const route = next && routeOf(next);
    if (!route || choice.key === task.jobKey || !next.supply || next.resource === job.resource
        || Object.keys(next.inFlight || {}).length) return false;
    // Keep the lifetime total monotonic but start this resource's accounting
    // at zero. A generation identifies even two visits to the same resource.
    const assignment = (task.assignment || 0) + 1;
    const baseline = Math.max(record.lifecycleDelivered || 0, creep.memory.haulSupplyDelivered || 0);
    creep.memory.haulSupplyDelivered = baseline;
    finishSupply(job,creep.name,"switched");
    const now = Date.now();
    next.inFlight = {[creep.name]:{amount:0,tick:Game.time,at:now,activityAt:now,
        assignment,lifecycleDelivered:baseline,delivered:0}};
    next.done = false;
    Memory.crossShardHauls[choice.key] = next;
    creep.popTask().addTask({...restockTask(choice.key,next,route),assignment});
    return true;
}

function restockSupply(creep, task, job) {
    migrateSupply(job);
    const loaded = creep.store[task.resType] || 0;
    const room = Game.rooms[job.sourceRoom];
    const record = job.inFlight?.[creep.name];
    if (record && record.assignment !== task.assignment) return retire(creep, null);
    if (record && creep.memory.haulSupplyDelivered > (record.lifecycleDelivered || 0)) {
        // The returning creep also carries its confirmed tally. Reconcile it
        // before reloading even if its inter-shard receipt arrived late.
        pro.receiveReceipt({jobKey:task.jobKey, courier:creep.name, shipment:creep.memory.haulSupplyTrip,
            lifetime:creep.memory.haulSupplyDelivered, phase:"return", at:creep.memory.haulSupplyLastDeliveredAt,
            ...assignmentField(task)});
    }
    const hasTime = creep.ticksToLive > (creep.memory.haulTripTicks || 100) + 70;
    const limit = global.StrategyCrossShardSupply?.loadLimit(job) || 0;
    const canContinue = record && !creep.memory.haulRetire && hasTime && limit >= SUPPLY_MIN_BATCH;
    if (!room?.my || !room.terminal?.my || !room.terminal.isActive()) {
        if (!loaded && !canContinue) return retire(creep, job, !hasTime ? "ttl" : "demand-or-route");
        return;
    }
    if (creep.room.name !== room.name) {
        creep.goTo(new RoomPosition(25, 25, room.name));
        return;
    }
    if (!canContinue) {
        if (!loaded) {
            if (record && !creep.memory.haulRetire && hasTime && trySwitchSupply(creep,task,job,record)) return;
            return retire(creep, job, !hasTime ? "ttl" : "demand-or-route");
        }
        // Return cargo before changing assignments or recycling.
        const target = [room.terminal, room.storage].find(s => s && s.store.getFreeCapacity(task.resType) > 0);
        if (!target) return;
        if (!creep.pos.isNearTo(target)) return creep.moveTo(target, {reusePath:15});
        creep.transfer(target, task.resType);
        return;
    }
    if (loaded) {
        record.amount = loaded;
        record.tick = Game.time;
        creep.memory.haulSupplyTrip = (creep.memory.haulSupplyTrip || 0) + 1;
        record.currentShipment = creep.memory.haulSupplyTrip;
        record.activityAt = Date.now();
        creep.popTask();
        creep.addTask([deliverTaskFrom(task, job.targetRoom), travelTask(task.path, task.targetShard, task.returnRoom)]);
        return;
    }
    let desired = Math.min(DEFAULT_BATCH, limit, availableStock(room, job),
        creep.store.getFreeCapacity(task.resType));
    const source = desired >= SUPPLY_MIN_BATCH && pickSource(room, task.resType, desired);
    desired = source ? Math.min(desired, source.store[task.resType] || 0) : 0;
    if (desired < SUPPLY_MIN_BATCH) {
        if (trySwitchSupply(creep,task,job,record)) return;
        task.stockWaitSince ??= Game.time;
        if (Game.time - task.stockWaitSince >= 240 || creep.ticksToLive < 300) return retire(creep, job, "source-stock");
        return;
    }
    delete task.stockWaitSince;
    if (!creep.pos.isNearTo(source)) return creep.moveTo(source, {reusePath:15});
    // Wait for the actual Store delta before activating travel.
    creep.withdraw(source, task.resType, desired);
}

/** 回 origin shard 装货；没有库存就原地等，任务完成/配置删除则回收。 */
Creep.prototype.crossShardHaulRestock = function () {
    let task = this.lastTask();
    if (!task || !task.jobKey) return this.popTask().execLastTask();
    let job = Memory.crossShardHauls && Memory.crossShardHauls[task.jobKey];
    if (task.supply && job) return restockSupply(this, task, job);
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

function sendSupplyReceipt(creep, task, phase, cargo, reason) {
    if (!global.ManagerCrossShard?.addCrossShardRequest) return;
    ManagerCrossShard.addCrossShardRequest(task.originShard, {func:"crossShardHaulReceipt", data:{
        jobKey:task.jobKey, courier:creep.name, shipment:creep.memory.haulSupplyTrip,
        amount:task.shipped || 0, lifetime:creep.memory.haulSupplyDelivered || 0,
        phase, cargo, reason, loop:phase !== "retire", at:Date.now(), tripTicks:creep.memory.haulTripTicks,
        ...assignmentField(task),
    }});
}

function deliverSupply(creep, task, target) {
    const cargo = creep.store[task.resType] || 0;
    // A delivery may already be partially unloaded when this version loads.
    let confirmed = task.lifetimeCounted ? 0 : task.shipped || 0;
    task.lifetimeCounted = true;
    if (task.loadBeforeSend !== undefined) {
        const delivered = Math.max(0, task.loadBeforeSend - cargo);
        delete task.loadBeforeSend;
        if (delivered) {
            task.shipped = (task.shipped || 0) + delivered;
            confirmed += delivered;
            global.StrategyCrossShardSupply?.recordDelivery(task.roomName, task.resType, delivered);
        }
    }
    if (confirmed) {
        creep.memory.haulSupplyDelivered = (creep.memory.haulSupplyDelivered || 0) + confirmed;
        creep.memory.haulSupplyLastDeliveredAt = Date.now();
    }
    if (cargo) {
        if (confirmed) sendSupplyReceipt(creep,task,"progress",cargo);
        if (!target?.my || !target.isActive()) return;
        if (!creep.pos.isNearTo(target)) return creep.moveTo(target, {reusePath:15});
        const amount = Math.min(cargo, target.store.getFreeCapacity(task.resType));
        if (amount > 0 && creep.transfer(target, task.resType, amount) === OK) task.loadBeforeSend = cargo;
        return; // Keep partial shipments on the same delivery task until empty.
    }
    const trip = creep.memory.haulTripTicks || 300;
    const timeForTrip = creep.ticksToLive > 2 * trip + LOOP_RESERVE_MARGIN;
    // Even when this resource is satisfied, the origin can assign a different
    // shortage and reuse the same physical courier and concurrency slot.
    const nextTrip = !!task.shipped && !creep.memory.haulRetire && timeForTrip
        && Memory.crossShardSupply?.enabled !== false;
    sendSupplyReceipt(creep,task,nextTrip ? "return" : "retire",0,
        nextTrip ? undefined : !timeForTrip ? "ttl" : "demand-or-route");
    creep.popTask();
    creep.addTask(nextTrip ? returnTaskFrom(task) : UtilsTask.taskData("crossShardHaulRetire"));
}

/** 目标房交付；TTL 够下一整趟就回程重装，否则回收。 */
Creep.prototype.crossShardHaulDeliver = function () {
    let task = this.lastTask();
    if (!task || !task.roomName) return this.popTask().execLastTask();
    if (this.room.name != task.roomName) {
        this.goTo(new RoomPosition(25, 25, task.roomName));
        return;
    }
    if (task.supply) {
        if (!this.memory.haulTripTicks) this.memory.haulTripTicks = Math.max(100, 1500 - this.ticksToLive);
        return deliverSupply(this, task, this.room.terminal);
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
    let portal = portals.find(structure => !task.originRoom || structure.destination.room == task.originRoom);
    if (!portal && !task.supply) portal = portals[0];
    if (!portal) return;
    this.popTask();
    const path = [{shard:task.targetShard, roomName:this.room.name, x:portal.pos.x, y:portal.pos.y}];
    this.addTask([
        restockTaskFrom(task),
        task.supply ? travelTask(path, task.originShard, task.originRoom) : {taskName:"moveCrossShardByPath", path, index:0},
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
        // 自动补给最多三只共享这个池，每种资源仍只派一只。
        const supply = local === "shard3" && Memory.crossShardSupply?.enabled !== false && global.StrategyCrossShardSupply;
        let maxTotalInFlight = supply ? supply.courierCap() : Number(Memory.crossShardHaulMaxInFlight);
        if (!isFinite(maxTotalInFlight) || maxTotalInFlight <= 0) maxTotalInFlight = Infinity;
        let totalInFlight = 0;
        const activeResources = new Set();
        for (let name in Memory.crossShardHauls) {
            let job = Memory.crossShardHauls[name];
            if (!job || !validRoomName(job.targetRoom) || job.originShard !== local) continue;
            migrateSupply(job);
            for (const [courier, record] of Object.entries(job.inFlight || {})) {
                const expired = job.supply && global.StrategyCrossShardSupply && Number.isFinite(record?.at)
                    ? Date.now() - (record.activityAt || record.at) > SUPPLY_LEASE_MS && !StrategyCrossShardSupply.courierSeen(courier)
                    : Game.time - (record?.tick ?? Infinity) > IN_FLIGHT_TIMEOUT;
                if (!record) delete job.inFlight[courier];
                else if (!Number.isFinite(record.tick) || expired) {
                    if (job.supply) finishSupply(job,courier,"lease-expired");
                    else delete job.inFlight[courier];
                }
            }
            const count = Object.keys(job.inFlight || {}).length;
            totalInFlight += count;
            if (count) activeResources.add(job.resource);
        }
        for (let key in Memory.crossShardHauls) {
            let job = Memory.crossShardHauls[key];
            if (!job || !validRoomName(job.targetRoom) || !validRoomName(job.sourceRoom)
                || !validShardName(job.originShard) || !validShardName(job.targetShard)) continue;
            job.inFlight = job.inFlight || {};
            job.delivered = Number(job.delivered) || 0;
            if (!job.supply) job.amount = Number(job.amount) || 0;

            if (job.enabled === false || job.supply && job.done || local != job.originShard) continue;
            const outstanding = job.supply ? supply?.loadLimit(job) || 0 : job.amount - job.delivered - inFlightAmount(job);
            const minBatch = job.supply ? SUPPLY_MIN_BATCH : 50;
            if (outstanding < minBatch) continue;
            let maxInFlight = Math.max(1, Math.floor(job.maxInFlight || 2));
            if (Object.keys(job.inFlight).length >= maxInFlight) continue;
            if (totalInFlight >= maxTotalInFlight) continue;
            if (supply && activeResources.has(job.resource)) continue;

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
                let candidateStock = availableStock(candidate, job);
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
            if (!room || stock < minBatch) continue;
            let batch = Math.min(desired, stock);
            batch = Math.floor(batch / 50) * 50;
            if (batch < minBatch) continue;
            let body = [];
            for (let index = 0; index < MAX_HAUL_CARRY; index++) body.push(MOVE, CARRY);
            let tasks = job.supply ? [restockTask(key, job, route)] : [
                deliverTask(key, job, route),
                {taskName:"moveCrossShardByPath", path:routeCopy(route), index:0},
                restockTask(key, job, route),
            ];
            // 经济孵化先跑：只吃剩下的 spawn 与能量；清掉上一轮遗留的失败标记。
            room.spawnFailure = false;
            let name = StationHive.trySpawn(room, job.targetRoom, body, HAULER_ROLE, tasks);
            if (!name) continue;
            job.inFlight[name] = {amount:batch, tick:Game.time};
            if (job.supply) job.inFlight[name].at = Date.now();
            totalInFlight++;
            activeResources.add(job.resource);
            if (global.Logger) Logger.info("CrossShardHaul", "dispatch", key, job.resource, batch, name);
        }
    },

    /** 目标 shard 的回执：只在 inFlight 记录存在时累加，重复回执幂等。 */
    receiveReceipt(data) {
        if (!data || !data.jobKey || !data.courier) return true;
        let job = Memory.crossShardHauls && Memory.crossShardHauls[data.jobKey];
        const active = job?.inFlight?.[data.courier];
        const record = active && (!job.supply || active.assignment === data.assignment) ? active : undefined;
        if (!record) {
            // A late cumulative receipt may refine a retired courier's total,
            // but never releases the lease belonging to its replacement.
            if (Number.isFinite(data.lifetime) && data.lifetime > 0) {
                const row = Memory.crossShardSupply?.history?.find(r =>
                    r.courier === data.courier && data.jobKey === "supply:" + r.resource
                    && r.assignment === data.assignment);
                const confirmed = row?.lifecycleDelivered || 0;
                if (row && data.lifetime > confirmed) {
                    const extra = data.lifetime - confirmed;
                    row.delivered += extra;
                    row.lifecycleDelivered = data.lifetime;
                    row.lastConfirmedAt = Date.now();
                    global.StrategyCrossShardSupply?.recordReceipt?.(row.resource,extra,data.at || Date.now());
                }
            }
            return true;
        }
        if (job.supply) {
            migrateSupply(job);
            if (!Number.isInteger(data.shipment) || data.shipment < 1) return true;
            const modern = Number.isFinite(data.lifetime) && data.lifetime >= 0;
            const previous = record.lifecycleDelivered || 0;
            if (modern && data.lifetime < previous || !modern && data.shipment <= (record.lastShipment || 0)) return true;
            const delta = modern ? data.lifetime - previous : Math.max(0, Number(data.amount) || 0);
            if (modern) record.lifecycleDelivered = data.lifetime;
            record.delivered = (record.delivered || 0) + delta;
            job.delivered = (job.delivered || 0) + delta;
            if (delta) global.StrategyCrossShardSupply?.recordReceipt?.(job.resource,delta,data.at || Date.now());
            const lastShipment = record.lastShipment || 0;
            record.activityAt = Date.now();
            const phase = modern ? data.phase : data.loop ? "return" : "retire";
            const rank = {progress:1,return:2,retire:3}[phase] || 0;
            if (data.shipment >= Math.max(lastShipment,record.currentShipment || 0)
                && (data.shipment > lastShipment || rank >= (record.receiptRank || 0))) {
                record.receiptRank = rank;
                record.amount = phase === "progress" ? Math.max(0,Number(data.cargo) || 0) : 0;
                if (phase === "retire") finishSupply(job,data.courier,data.reason || "retired");
            }
            record.lastShipment = Math.max(lastShipment,data.shipment);
            return true;
        }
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
