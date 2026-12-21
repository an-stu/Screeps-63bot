/**
 * upgrade_W5N3_3 至少生3个升级的
 */

let MAX_GCL = 150;
/**
 * upgrader 换代提前量（tick）：剩余寿命必须还够「孵完替补 + 走到 controller 就位」，
 * 否则不再算作有效在岗（见 upgraderCoverageCount）。房内升级爬不需要跨房路径时间，
 * 50 够覆盖孵出来的爬从 spawn 走到控制器 + 落位选格。
 */
let UPGRADER_REPLACE_PRESPAWN = 50;
/** RCL<8 硬上限：升级爬超过 4 只只会挤占 link/容器，多余转 worker 修建筑。 */
const MAX_UPGRADERS_LOW_RCL = 4;
let CONTROLLER_SIGN_VERSION = 2;
/** 低库存时只有控制器进入该降级余量内才允许继续孵 upgrader。 */
const UPGRADER_LOW_STOCK_DOWNGRADE_TICKS = 5000;
/**
 * 控制器签名「签不住」时的冷却窗口（tick）。
 *
 * 新生区/保护区里服务器每 tick 把控制器签回系统口吻，客户端 `signController()`
 * 依然返回 OK。签名是纯装饰，绝不能因此冻结负责签名的爬（见 `trySignController`）。
 * 窗口到期自动重试一次：新生区结束后无需人工清 Memory。
 */
let CONTROLLER_SIGN_BLOCK_TICKS = 10000;
let CONTROLLER_SIGNS = [
    "明月松间照，清泉石上流。",
    "海上生明月，天涯共此时。",
    "落霞与孤鹜齐飞，秋水共长天一色。",
    "行到水穷处，坐看云起时。",
    "大鹏一日同风起，扶摇直上九万里。",
    "山重水复疑无路，柳暗花明又一村。",
    "长风破浪会有时，直挂云帆济沧海。",
    "星垂平野阔，月涌大江流。",
    "Hope is the thing with feathers.",
    "A thing of beauty is a joy for ever.",
    "To see a World in a Grain of Sand.",
    "The woods are lovely, dark and deep.",
    "I wandered lonely as a cloud.",
    "The Child is father of the Man.",
    "Beauty is truth, truth beauty.",
    "The moon was a ghostly galleon."
];

function textHash(text) {
    let hash = 0;
    for (let index = 0; index < text.length; index++) hash = (hash * 31 + text.charCodeAt(index)) >>> 0;
    return hash;
}

function controllerSignFor(roomName) {
    let assignments = Memory.controllerSignAssignments = Memory.controllerSignAssignments || {};
    let ownedRooms = Object.values(Game.rooms).filter(room => room.my).map(room => room.name);
    let current = assignments[roomName];
    let duplicated = current && ownedRooms.some(name => name != roomName && assignments[name] == current);
    if (current && !duplicated && (CONTROLLER_SIGNS.includes(current) || current.endsWith(" · " + roomName))) return current;

    let used = new Set(ownedRooms.filter(name => name != roomName).map(name => assignments[name]).filter(Boolean));
    let start = textHash(roomName) % CONTROLLER_SIGNS.length;
    for (let offset = 0; offset < CONTROLLER_SIGNS.length; offset++) {
        let sign = CONTROLLER_SIGNS[(start + offset) % CONTROLLER_SIGNS.length];
        if (!used.has(sign)) return assignments[roomName] = sign;
    }
    return assignments[roomName] = CONTROLLER_SIGNS[start] + " · " + roomName;
}

function isWalkableUpgradePosition(position, controller) {
    if (!position || position.roomName != controller.pos.roomName || !position.inRangeTo(controller, 3)) return false;
    if (Game.map.getRoomTerrain(position.roomName).get(position.x, position.y) == TERRAIN_MASK_WALL) return false;
    return !position.lookFor(LOOK_STRUCTURES).some(structure =>
        structure.structureType == STRUCTURE_CONTROLLER
        || (OBSTACLE_OBJECT_TYPES.includes(structure.structureType) && structure.structureType != STRUCTURE_RAMPART));
}

function isControllerUpgradeTask(creep, controller) {
    let task = creep.memory.tasks && creep.memory.tasks.last();
    return task && task.id == controller.id && (task.taskName == "upgrade" || task.taskName == "upgradeKeeper");
}

function getUpgradeReservations(room, controller, delivery, approach) {
    if (room._upgradePositionReservations) return room._upgradePositionReservations;
    let reservations = {};
    if (delivery) reservations[delivery.x + ":" + delivery.y] = true;
    if (approach) reservations[approach.x + ":" + approach.y] = true;
    const traffic = room.memory?.[pro.stationName]?.transitTiles ? pro.getTransitTiles(room) : undefined;
    if (traffic) for (const key of traffic) reservations[key] = true;
    room.find(FIND_MY_CREEPS).filter(creep => isControllerUpgradeTask(creep, controller))
        .sort((left, right) => left.name.localeCompare(right.name)).forEach(creep => {
            let data = creep.memory.upgradePosition;
            if (!data || data.controllerId != controller.id) return;
            let position = new RoomPosition(data.x, data.y, room.name);
            let key = position.x + ":" + position.y;
            let structurallyValid = Game.time % 100 != 0 || isWalkableUpgradePosition(position, controller);
            if (position.inRangeTo(controller, 3) && structurallyValid && !reservations[key]) reservations[key] = creep.name;
            else delete creep.memory.upgradePosition;
        });
    room._upgradePositionReservations = reservations;
    return reservations;
}

Creep.prototype.registerStationUpgrade = function () {
    let rm = Memory.rooms[this.memory["roomName"]];
    if (rm && rm[pro.stationName]) {
        let source = rm[pro.stationName];
        if (this.spawning) {
            source["spawnTime"] = Game.time
        }
        let rmHarList = source["creeps"];
        if (!rmHarList.contains(this.id))
            rmHarList.push(this.id)
    }
};

Creep.prototype.unregisterStationUpgrade = function () {
    let rm = Memory.rooms[this.memory["roomName"]];
    if (rm && rm[pro.stationName]) {
        let source = rm[pro.stationName];
        let rmHarList = source["creeps"];
        if (rmHarList.contains(this.id))
            source["creeps"] = rmHarList.without(this.id)
    }
};



Creep.prototype.concatStationUpgrade = function () {
    let rm = Memory.rooms[this.headTask().roomName];
    // 记忆被清/房间刚易主时 station 记忆不存在；data["spawnTime"] 缺失会让
    // pathTime 为 NaN 并写回污染后续判据。三重守卫后才动数据。
    if (rm && rm[pro.stationName] && rm[pro.stationName]["spawnTime"]) {
        let data = rm[pro.stationName];
        // 用户 2026-12-02：pathTime = boost 完成 → 首次到岗，首程去 lab 的
        // 路程/等待不参与；没打过强化的爬直接写出壳 → 首次到岗的时间。
        // 这里坚持**实测**而不是 PathFinder：50×50 寻路一次 0.2~2 CPU，且
        // 15 MOVE/50 部件在沼泽只有 ~0.17 格/tick，路径格数换不成真实用时。
        // spawnTime 的重锚仍用出壳→到岗全程（hatchLead），RCL8 换代语义不变。
        let hatchLead = Game.time - data["spawnTime"];
        let start = this.memory.boostDoneTime || data["spawnTime"];
        data["pathTime"] = Math.max(1, Game.time - start);
        data["spawnTime"] -= hatchLead + this.body.length * 3;
    }
};


Creep.prototype.registerStationUpgradeCarryInRoom = function () {
    let room = Game.rooms[this.memory["roomName"]]
    room.used = room.used || {}
    let id = this.headTask().id;
    room.used[id] = (room.used[id] || 0) + this.getPartCnt(CARRY) * 50
};


Creep.prototype.upgrade = function () {
    if (this.store[RESOURCE_ENERGY] == 0) {
        this.popTask()
        return;
    }
    let obj = this.lastTaskObj();
    let upgradePosition = obj && pro.getUpgradePosition(this, obj);
    let code = this.upgradeController(obj);
    if (code == ERR_NOT_IN_RANGE) {
        if (upgradePosition) this.moveTo(upgradePosition, {range:0, reusePath:20, visualizePathStyle:{stroke:'#fffa00'}});
        else this.moveTo(obj, { range: 3, visualizePathStyle: { stroke: '#fffa00' } });
    } else if (upgradePosition && !this.pos.isEqualTo(upgradePosition)) {
        this.moveTo(upgradePosition, {range:0, reusePath:20, visualizePathStyle:{stroke:'#fffa00'}});
    }
    if (this.store.getFreeCapacity(RESOURCE_ENERGY) >= 50) {
        // 能量补给点（link/container）几乎不变：缓存 id，10 tick 重扫一次
        let store = undefined;
        if (this.memory.upgradeStoreId && (this.memory.upgradeStoreRefresh || 0) > Game.time) {
            store = Game.getObjectById(this.memory.upgradeStoreId);
        }
        if (!store || store.store[RESOURCE_ENERGY] == 0 || (this.memory.upgradeStoreRefresh || 0) <= Game.time) {
            store = this.pos.findInRange(FIND_STRUCTURES, 4, { filter: e => e.structureType == STRUCTURE_LINK }).head();
            if (!store || store.store[RESOURCE_ENERGY] == 0) store = this.pos.findInRange(FIND_STRUCTURES, 3, { filter: e => e.structureType == STRUCTURE_CONTAINER && e.store[RESOURCE_ENERGY] > 0 }).head();
            this.memory.upgradeStoreId = store ? store.id : undefined;
            this.memory.upgradeStoreRefresh = Game.time + 10;
        }
        if (store && store.store[RESOURCE_ENERGY] > 0) {
            let result = this.withdraw(store, RESOURCE_ENERGY);
            if (result == ERR_NOT_IN_RANGE) {
                this.moveTo(store, { visualizePathStyle: { stroke: '#ffffff' } });
            }
        }
    }
    if (this.store[RESOURCE_ENERGY] == 0 || this.mainRoom().controller.upgradeBlocked) {
        this.popTask();
        this.execLastTask();
        return; // 弹栈后必须返回：继续执行会让 ttl 分支再弹一次，误删刚压入的下一个任务
    }
    if (this.ticksToLive % 300 == 0 && this.room.find(FIND_CONSTRUCTION_SITES).length > 0) {// 如果有工地则不升级
        this.popTask();
        this.execLastTask();
        return;
    }
    if (this.ticksToLive % 3 == 0)
        this.memory.dontPullMe = false;
    if (upgradePosition && this.pos.isEqualTo(upgradePosition)) this.memory.dontPullMe = true;
}



Creep.prototype.upgradeKeeper = function () {
    let obj = this.lastTaskObj();
    let mainRoom = this.mainRoom();
    if (global.StationDefense?.conserving?.(mainRoom) && mainRoom.controller.ticksToDowngrade>160000) {
        this.popTask().addTask(UtilsTask.taskData("recycleCreep"));
        if (this.store[RESOURCE_ENERGY]) this.fillAllMainRoomStorage();
        return;
    }
    let ms = mainRoom.memory[pro.stationName];
    // 记忆被清/房间易主瞬间 ms 为 undefined：196 行裸取 ms["link"] 抛
    // TypeError 让整只 upgrader 每 tick 中断。无记忆时只做升级本体。
    if (!ms) {
        let code0 = this.upgradeController(obj);
        if (code0 == ERR_NOT_IN_RANGE) this.moveTo(obj, { range: 3 });
        return;
    }
    // 用户 2026-12-02：卸强化提前量 = pathTime×1.5 + 30；卸完后剩余寿命
    // 超过 pathTime 就回控制器继续升级，否则在 lab 旁自杀（见 station_lab）。
    // 中间的「按容器距离×1.5」提前量（v0.78.428~.478）已撤销。
    if (!this.memory.unboostCheck && this.ticksToLive < (ms.pathTime || 0) * 1.5 + 30) {
        // 用户 2026-11-30：回 lab 前先把身上能量**升级用完**（很快），不要 drop
        // 浪费。能量未空时不置 unboostCheck，继续在本 tick 升级；下一 tick 再判。
        if (this.memory.needUnboost && this.store && this.store[RESOURCE_ENERGY] > 0 && obj) {
            if (this.pos.inRangeTo(obj, 3)) this.upgradeController(obj);
            else this.moveTo(obj, {range:3});
            return;
        }
        // An unboost attempt is once per creep. Mark it before handing off:
        // the handler can synchronously resume upgrading if its lab is missing.
        this.memory.unboostCheck = true;
        if (this.memory.needUnboost) {
            this.memory.needUnboost = this.body.filter(part => part.boost).length;
            let tasks = this.memory.needUnboost ? StationLab.generatorUnboostTask(mainRoom) : [];
            if (tasks.length) {
                // 正常情况下上面已把能量升级到 0；升级被控制器阻止等异常时兜底清空。
                if (this.store && this.store[RESOURCE_ENERGY] > 0) this.drop(RESOURCE_ENERGY);
                this.unregisterStationUpgrade();
                this.popTask().addTask(tasks).execLastTask();
                return;
            }
        }
    }

    // if(Game.shard.name=="shard3"&&Game.cpu.bucket<300&&(Game.cpu.bucket&1))return;

    let link = Game.getObjectById(ms["link"]);
    let container = Game.getObjectById(ms["container"]);
    let upgradePosition = pro.getUpgradePosition(this, obj, [link, container].filter(Boolean));
    if (obj && this.room.name === mainRoom.name && (ms.transitTiles || ms.deliveryPosition)) {
        const traffic = pro.getTransitTiles(mainRoom);
        const delivery = ms.deliveryPosition && pro.getDeliveryPosition(mainRoom, container);
        if (traffic?.size || delivery) {
            const approach = delivery && pro.getDeliveryApproach(mainRoom, delivery);
            return pro.upgradeWithTraffic(this, obj, upgradePosition, link, container, traffic, delivery, approach);
        }
    }

    // 补给里一格能量都没有、自己又是空手、而且**已经卡住**（引擎判连续 6 tick
    // 调了 moveTo 零位移）⇒ 先让开送货口与走廊待命，别在容器旁边当墙。
    // 现场与死锁链见 waitOffUpgradeSupply 的注释（shard2/E58S26）。
    // 只在「已卡住」时生效，正常流动的房间一次都不会触发。
    let supplyEnergy = (link ? link.store[RESOURCE_ENERGY] : 0)
        + (container ? container.store[RESOURCE_ENERGY] : 0);
    let pinned = this.memory.lastPos && this.memory.lastPos.time >= 6;
    if (!supplyEnergy && pinned && !this.store[RESOURCE_ENERGY]
        && pro.waitOffUpgradeSupply(this, obj, upgradePosition, container, link)) return;

    if (this.store[RESOURCE_ENERGY] > 0) {
        { // 存储 <1w 不再阻止升级：总能量闸门已由 main.js shouldRunCreep(30k/60k) 控制
            let code = this.upgradeController(obj);
            if (code == ERR_NOT_IN_RANGE && (global.taskDispatchThrottle === false || this.ticksToLive % 3 == 0)) {
                if (upgradePosition) this.moveTo(upgradePosition, {range:0, reusePath:20});
                else this.moveTo(obj, { range: 3 });
            }
            if (this.pos.inRangeTo(obj, 3)) {
                if (this.memory.needUnboost === undefined) this.memory.needUnboost = this.body.filter(e => e.boost).length
                if (!this.memory.concated) {
                    this.concatStationUpgrade();
                    this.memory.concated = true
                }
            }
        }
    }

    let carryParts = this.getPartCnt(CARRY);
    let workParts = this.getPartCnt(WORK);
    let containerNotFull = container && container.store.getFreeCapacity(RESOURCE_ENERGY) > carryParts * 100;
    let moved = false
    if (this.store.getUsedCapacity(RESOURCE_ENERGY) <= workParts * (containerNotFull ? 2000 : 1)) { //如果没满的情况下 拿全部的这样才能快速填满container
        let isWithdrawLink = false;
        if (link && (link._upgrade_used || 0) <= link.store[RESOURCE_ENERGY] && link.store[RESOURCE_ENERGY] > 0) {
            let result = this.withdraw(link, RESOURCE_ENERGY);
            if (result == ERR_NOT_IN_RANGE) {
                this.moveTo(link, { visualizePathStyle: { stroke: '#ffffff' } });
                moved = true;
            } else {
                link._upgrade_used = (link._upgrade_used || 0) + this.store.getFreeCapacity(RESOURCE_ENERGY)
                isWithdrawLink = true
            }
        }
        if (isWithdrawLink) {
            if (containerNotFull) {
                this.transfer(container, RESOURCE_ENERGY, carryParts * 50 - workParts * 2)
            }
        } else if (!link || this.store.getUsedCapacity(RESOURCE_ENERGY) <= workParts) {
            let result = container && this.withdraw(container, RESOURCE_ENERGY);
            if (result == ERR_NOT_IN_RANGE) {
                this.moveTo(container, { visualizePathStyle: { stroke: '#ffffff' } });
                moved = true;
            }
        }
    }
    if (!moved && upgradePosition && !this.pos.isEqualTo(upgradePosition)) {
        this.moveTo(upgradePosition, {range:0, reusePath:20});
    } else if (!moved && container && !this.pos.isEqualTo(container) && ms["creeps"].length <= 1) {
        this.moveTo(container);
    }
    if (upgradePosition && this.pos.isEqualTo(upgradePosition)) this.memory.dontPullMe = true;
    if (this.ticksToLive % 7 == 0) {
        //修理container
        let container = this.pos.findInRange(FIND_STRUCTURES, 3, { filter: e => e.structureType == STRUCTURE_CONTAINER && e.hits / e.hitsMax < 0.9 }).head();
        if (container) this.repair(container);

    }
    if (this.ticksToLive % 2 > 0)
        this.memory.dontPullMe = !!(upgradePosition && this.pos.isEqualTo(upgradePosition));
    // if(this.store[RESOURCE_ENERGY]==0||this.mainRoom().controller.upgradeBlocked){
    //     this.popTask();
    //     this.execLastTask();
    // }
}

let pro = {
    controllerSignVersion: CONTROLLER_SIGN_VERSION,
    controllerSigns: CONTROLLER_SIGNS,
    getControllerSign(roomName) {
        return controllerSignFor(roomName);
    },
    trySignController(creep) {
        let room = creep.room;
        let controller = room.controller;
        if (!controller || !room.memory) return false;
        if (room._controllerSignSettledTick === Game.time) return false;
        let memory = room.memory;
        // 签名**不可能生效**的房间（新生区 / 保护区）：服务器每 tick 把控制器
        // 重新签回系统口吻（"A new Novice or Respawn Area is being planned…"）。
        //
        // 客户端**看不出**这件事：`creep.signController()` 返回 OK(0)，下一个 tick
        // 控制器的 sign 又变回系统的。旧代码只认「签的不是我们」⇒ 每 tick 都
        // `return true`（本次 tick 的执行权被签名吃掉），而负责签名的那只爬是
        // 「离控制器最近的 worker」——它就被永久冻结在任务链上。
        //
        // 2026-11-26 shard2 E51S26 实测：`shard2_78376045_2` 从控制器刚占下来就
        // 被选为 signer，任务栈里一条 `pickupRes` 指向早已消失的掉落物，2900+ tick
        // 零位移、一次 `popTask` 都没发生；同房 4 只 worker 只剩 3 只干活。
        // E58S26 同样被系统签着，第一批援建 worker 一靠近控制器就会这样冻结。
        //
        // 判据：**上一 tick 我们签过且拿到 OK、这一 tick 又不是我们的口吻** ⇒ 盖不住，
        // 记一个冷却窗口（默认 10,000 tick）彻底停手。窗口到期会自动重试一次，
        // 新生区结束后无需人工清 Memory。
        if (memory.signBlockedUntil > Game.time) {
            room._controllerSignSettledTick = Game.time;
            return false;
        }
        let desired = room._controllerSignText || (room._controllerSignText = controllerSignFor(room.name));
        if (controller.sign && controller.sign.username == WHO_AM_I && controller.sign.text == desired) {
            delete memory.signPendingTick;
            delete memory.signBlockedUntil;
            room._controllerSignSettledTick = Game.time;
            return false;
        }
        if (memory.signPendingTick && Game.time > memory.signPendingTick) {
            delete memory.signPendingTick;
            memory.signBlockedUntil = Game.time + CONTROLLER_SIGN_BLOCK_TICKS;
            room._controllerSignSettledTick = Game.time;
            if (global.Logger) Logger.warning("Upgrade", "Controller sign does not stick, giving up", room.name,
                memory.signBlockedUntil);
            return false;
        }
        if (!room._controllerSignerId) {
            let candidates = room.find(FIND_MY_CREEPS).filter(unit => !unit.spawning && unit.getActiveBodyparts(MOVE) > 0);
            candidates.sort((left, right) => {
                let leftRole = left.memory.role == "upgrader" ? 0 : left.memory.role == "worker" ? 1 : 2;
                let rightRole = right.memory.role == "upgrader" ? 0 : right.memory.role == "worker" ? 1 : 2;
                return leftRole - rightRole || left.pos.getRangeTo(controller) - right.pos.getRangeTo(controller)
                    || left.name.localeCompare(right.name);
            });
            room._controllerSignerId = candidates.length ? candidates[0].id : "none";
            if (room._controllerSignerId === "none") {
                room._controllerSignSettledTick = Game.time;
                return false;
            }
        }
        if (room._controllerSignerId != creep.id) return false;
        if (!creep.pos.isNearTo(controller)) {
            creep.moveTo(controller, {range:1, reusePath:20, visualizePathStyle:{stroke:'#a78bfa'}});
            return true;
        }
        let result = creep.signController(controller, desired);
        if (result == OK) {
            memory.controllerSignVersion = CONTROLLER_SIGN_VERSION;
            memory.controllerSignText = desired;
            // 记录「签过」的时刻：下一 tick 如果签名又不是我们的口吻，就是盖不住。
            memory.signPendingTick = Game.time;
            room._controllerSignSettledTick = Game.time;
            Logger.info("Upgrade", "Controller signed", room.name, desired);
        } else if (result != ERR_NOT_IN_RANGE) {
            // 引擎直接拒绝（不在范围内已由上面的 isNearTo 挡掉）⇒ 同样别再反复试。
            memory.signBlockedUntil = Game.time + CONTROLLER_SIGN_BLOCK_TICKS;
        }
        return true;
    },
    getDeliveryTile(room, cfg, adjacent) {
        if (!cfg || !Number.isInteger(cfg.x) || !Number.isInteger(cfg.y) || cfg.x<1 || cfg.x>48 || cfg.y<1 || cfg.y>48
            || Math.max(Math.abs(cfg.x-adjacent.x),Math.abs(cfg.y-adjacent.y)) !== 1
            || (Game.map.getRoomTerrain(room.name).get(cfg.x,cfg.y) & TERRAIN_MASK_WALL)) return;
        const p = new RoomPosition(cfg.x,cfg.y,room.name);
        if (p.lookFor(LOOK_STRUCTURES).some(s=>s.structureType===STRUCTURE_CONTROLLER
            || (s.structureType===STRUCTURE_RAMPART ? !s.my && !s.isPublic
                : OBSTACLE_OBJECT_TYPES.includes(s.structureType)))) return;
        return p;
    },
    /** Optional delivery square pinned to the current controller container. */
    getDeliveryPosition(room, target) {
        const station = room?.memory?.[pro.stationName], cfg = station?.deliveryPosition;
        if (!cfg?.container || cfg.container !== station.container || (target && target.id !== cfg.container)) return;
        // Live Room wrappers may return null for an unset custom property.
        if (room._upgradeDeliveryPosition) return room._upgradeDeliveryPosition;
        const buffer = target || Game.getObjectById(cfg.container);
        if (!buffer?.pos || buffer.structureType !== STRUCTURE_CONTAINER || buffer.pos.roomName !== room.name) return;
        const result = pro.getDeliveryTile(room,cfg,buffer.pos);
        if (result) room._upgradeDeliveryPosition = result;
        return result;
    },
    getDeliveryApproach(room, delivery) {
        const cfg = room.memory[pro.stationName]?.deliveryPosition?.approach;
        if (!cfg) return;
        if (room._upgradeDeliveryApproach) return room._upgradeDeliveryApproach;
        const result = pro.getDeliveryTile(room,cfg,delivery);
        if (result) room._upgradeDeliveryApproach = result;
        return result;
    },
    /** Optional protected through-lane, decoded once on each live Room. */
    getTransitTiles(room) {
        const packed = room?.memory?.[pro.stationName]?.transitTiles;
        if (typeof packed !== "string" || !packed) return;
        if (!room._upgradeTransitTiles) {
            room._upgradeTransitTiles = new Set(Utils.decodePosArray(packed)
                .filter(p=>Number.isInteger(p.x)&&Number.isInteger(p.y)&&p.x>0&&p.x<49&&p.y>0&&p.y<49)
                .map(p=>p.x+":"+p.y));
        }
        return room._upgradeTransitTiles;
    },
    /** Positions for transit may be used to refill, but never as fixed stands. */
    upgradeWithTraffic(creep, controller, stand, link, container, traffic, delivery, approach) {
        const pos = creep.pos, memory = creep.memory;
        const onLane = traffic?.has(pos.x + ":" + pos.y)
            || (delivery && pos.isEqualTo(delivery)) || (approach && pos.isEqualTo(approach));
        const atStand = stand && pos.isEqualTo(stand);
        const energy = creep.store[RESOURCE_ENERGY];
        const work = creep.getPartCnt(WORK);
        const needEnergy = energy <= work;
        const free = creep.store.getFreeCapacity(RESOURCE_ENERGY);
        const bufferFree = container?.store.getFreeCapacity(RESOURCE_ENERGY) || 0;
        const feedBuffer = link && bufferFree > creep.getPartCnt(CARRY) * 100;
        let refillTarget, fallbackSupply, refillRange = Infinity, withdrew = false;
        if (free > 0 && (needEnergy || feedBuffer)) {
            for (const supply of [link, container]) {
                if (!supply || (supply === container && !needEnergy)) continue;
                const amount = Math.min(free, supply.store[RESOURCE_ENERGY] - (supply._upgrade_used || 0));
                if (!(amount > 0)) continue;
                const range = pos.getRangeTo(supply);
                if (range <= 1) {
                    if (creep.withdraw(supply, RESOURCE_ENERGY, amount) !== OK) continue;
                    supply._upgrade_used = (supply._upgrade_used || 0) + amount;
                    withdrew = true;
                    // A creep already adjacent to both can pass surplus link
                    // energy into the buffer without making a separate trip.
                    if (supply === link && feedBuffer && !onLane && pos.isNearTo(container) && energy > work * 2) {
                        creep.transfer(container, RESOURCE_ENERGY, Math.min(bufferFree, energy - work * 2));
                    }
                    break;
                }
                // If we already have some energy on the lane, return to work
                // instead of crossing it again for a second refill target.
                if (needEnergy && (!onLane || energy === 0)) {
                    if (range < refillRange) {
                        fallbackSupply = refillTarget;
                        refillTarget = supply;
                        refillRange = range;
                    } else fallbackSupply = supply;
                }
            }
        }

        const canWorkHere = !onLane && pos.inRangeTo(controller, 3);
        if (canWorkHere && energy > 0) {
            creep.upgradeController(controller);
            if (memory.needUnboost === undefined) memory.needUnboost = creep.body.filter(part => part.boost).length;
            if (!memory.concated) {
                creep.concatStationUpgrade();
                memory.concated = true;
            }
            if (creep.ticksToLive % 7 === 0 && container && container.hits < container.hitsMax * 0.9
                && pos.inRangeTo(container, 3)) creep.repair(container);
        }

        let headingForSupply = false;
        if (!withdrew && refillTarget) {
            const options = {range:1, reusePath:12};
            let move = creep.moveTo(refillTarget, options);
            if (move === ERR_NO_PATH && fallbackSupply) move = creep.moveTo(fallbackSupply, options);
            headingForSupply = move === OK || move === ERR_TIRED;
        }
        if (!headingForSupply && stand && !atStand) {
            // Movement and withdrawal can execute together. Leave the lane
            // immediately on pickup, without waiting for Store to update.
            if (creep.moveTo(stand, {range:0, reusePath:20}) === ERR_NO_PATH && onLane && !creep.fatigue) {
                pro.parkOffControllerLane(creep, traffic, delivery, approach);
            }
        } else if (!headingForSupply && onLane && !creep.fatigue) {
            pro.parkOffControllerLane(creep, traffic, delivery, approach);
        } else if (!headingForSupply && !stand && !canWorkHere && !onLane && energy > 0) {
            creep.moveTo(controller, {range:3, reusePath:20});
        }
        // upgradeController/repair (and movement) can set a swap pin. Only
        // a productive fixed stand is allowed to retain it.
        const stay = !!(!onLane && atStand && !headingForSupply && (energy > 0 || withdrew));
        if (memory.dontPullMe !== stay) memory.dontPullMe = stay;
    },
    /** Keep carriers pullable on protected lanes and park them when idle. */
    clearCarrierTraffic(creep) {
        const room = creep.room, station = room?.memory?.[pro.stationName];
        if (!room?.my || !room.controller || (!station?.transitTiles && !station?.deliveryPosition)
            || creep.spawning || (creep.memory.role !== "carrier"
                && creep.memory.role !== "outerHarvestEnergyCarrier")) return false;
        const traffic = pro.getTransitTiles(room);
        const delivery = station.deliveryPosition && pro.getDeliveryPosition(room);
        const approach = delivery && pro.getDeliveryApproach(room,delivery);
        const pos = creep.pos;
        if (!(traffic?.has(pos.x + ":" + pos.y)
            || (delivery && pos.isEqualTo(delivery)) || (approach && pos.isEqualTo(approach)))) return false;
        if (creep.memory.dontPullMe) creep.memory.dontPullMe = false;
        if (creep.memory.tasks?.length !== 0 || creep.fatigue > 0
            || (creep.memory.role === "outerHarvestEnergyCarrier" && !creep.storeEmpty())) return false;

        return pro.parkOffControllerLane(creep, traffic, delivery, approach);
    },
    parkOffControllerLane(creep, traffic, delivery, approach) {
        const room = creep.room;
        const tileKey = p => p.x + ":" + p.y;
        const deliveryKey = delivery && tileKey(delivery), approachKey = approach && tileKey(approach);
        const isLane = key => traffic?.has(key) || key === deliveryKey || key === approachKey;
        const reserved = getUpgradeReservations(room,room.controller,delivery,approach);
        const claimed = room._upgradeTrafficParking || (room._upgradeTrafficParking = new Set());
        const sources = room.source, mineral = room.mineral?.pos;
        const adjacent = (origin, onLane) => {
            let best, score = Infinity;
            const laneSteps = [];
            for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
                const x = origin.x + dx, y = origin.y + dy, key = x + ":" + y;
                if ((!dx && !dy) || x < 1 || x > 48 || y < 1 || y > 48 || claimed.has(key)) continue;
                if (onLane) {
                    if (!traffic?.has(key) || key === deliveryKey || key === approachKey
                        || (x === creep.pos.x && y === creep.pos.y)) continue;
                } else if (isLane(key) || reserved[key]) continue;
                const p = new RoomPosition(x,y,room.name);
                if (!p.walkable(true) || p.lookFor(LOOK_POWER_CREEPS).length || p.lookFor(LOOK_CONSTRUCTION_SITES).length
                    || sources?.some(s => p.isEqualTo(s.pos)) || (mineral && p.isEqualTo(mineral))) continue;
                const structures = p.lookFor(LOOK_STRUCTURES);
                if (structures.some(o => o.structureType === STRUCTURE_CONTAINER)) continue;
                if (onLane) laneSteps.push(p);
                else {
                    const cost = (structures.some(o => o.structureType === STRUCTURE_ROAD) ? 4 : 0)
                        + (p.inRangeTo(room.controller,3) ? 1 : 0);
                    if (cost < score) { best = p; score = cost; }
                }
            }
            return onLane ? laneSteps : best;
        };
        let step = adjacent(creep.pos, false), turnout = step;
        if (!step) {
            // At a one-wide loading point, advance one free lane square only
            // if a free turnout is available beside it. Never start a search.
            for (const next of adjacent(creep.pos, true)) {
                turnout = adjacent(next, false);
                if (turnout) { step = next; break; }
            }
        }
        // BetterMove's adjacent range:0 fast path records this step (so a
        // later swap won't overwrite it) without calling PathFinder.
        if (!step || creep.moveTo(step, {range:0, ignoreCreeps:false}) !== OK) return false;
        claimed.add(tileKey(step));
        claimed.add(tileKey(turnout));
        return true;
    },
    getUpgradePosition(creep, controller, supplyTargets = []) {
        if (!controller) return undefined;
        const delivery = creep.room.memory?.[pro.stationName]?.deliveryPosition && pro.getDeliveryPosition(creep.room);
        const approach = delivery && pro.getDeliveryApproach(creep.room,delivery);
        const deliveryKey = delivery && delivery.x+":"+delivery.y;
        const approachKey = approach && approach.x+":"+approach.y;
        const traffic = creep.room.memory?.[pro.stationName]?.transitTiles ? pro.getTransitTiles(creep.room) : undefined;
        let reservations = getUpgradeReservations(creep.room, controller, delivery, approach);
        // **只剩一只 upgrader 时，尽可能站到升级容器那一格上**（用户 2026-11-21）。
        //
        // 理由：单人时没有站位争抢，站在容器上 `withdraw(container)` 是 0 距离
        // （每 tick 必成，不会因为「差一格」白跑），而且不用为了同时够到 link/容器
        // 反复挪位。多人时才需要摊开到不同格（reservations 那套）。
        //
        // 条件是**硬约束**：容器必须在控制器 3 格内（`upgradeController` 有效距离 3），
        // 否则站上去就升不了级 —— 那种房间退回原来的选点逻辑。
        if (typeof creep.room.creeps == "function") {
            let upgraders = creep.room.creeps("upgrader", false).filter(e => e && !e.spawning);
            let container = supplyTargets.find(t => t && t.structureType == STRUCTURE_CONTAINER);
            // 注意取 controller.pos：游戏对象本身没有 x/y，直接传对象会得到 NaN
            let ctrlPos = controller.pos || controller;
            if (upgraders.length <= 1 && container && container.pos
                && container.pos.getRangeTo(ctrlPos) <= 3) {
                let key = container.pos.x + ":" + container.pos.y;
                if (!traffic?.has(key) && (!reservations[key] || reservations[key] == creep.name)) {
                    reservations[key] = creep.name;
                    creep.memory.upgradePosition = { x: container.pos.x, y: container.pos.y, controllerId: controller.id };
                    return container.pos;
                }
            }
        }
        let stored = creep.memory.upgradePosition;
        // 道路格不作为默认站位（用户 2026-11-29）：upgrader 一站就是几百 tick，
        // 站主干道会长期堵路。先记下 storedPosition，候选格算完后再决定：
        // 存在非道路格就换过去；整片候选都只有道路（极端布局）才保留原站位。
        let storedPosition;
        if (stored && stored.controllerId == controller.id) {
            let position = new RoomPosition(stored.x, stored.y, creep.room.name);
            let key = position.x + ":" + position.y;
            if (key !== deliveryKey && key !== approachKey && !traffic?.has(key) && reservations[key] == creep.name) {
                storedPosition = position;
                if (!position.lookFor(LOOK_STRUCTURES).some(s => s.structureType == STRUCTURE_ROAD)) return position;
            }
        }

        let candidates = [];
        for (let x = Math.max(1, controller.pos.x - 3); x <= Math.min(48, controller.pos.x + 3); x++) {
            for (let y = Math.max(1, controller.pos.y - 3); y <= Math.min(48, controller.pos.y + 3); y++) {
                let position = new RoomPosition(x, y, creep.room.name);
                let key = x + ":" + y;
                if (key === deliveryKey || key === approachKey || traffic?.has(key) || reservations[key]
                    || !isWalkableUpgradePosition(position, controller)) continue;
                let supplyRanges = supplyTargets.map(target => position.getRangeTo(target));
                let supplyPenalty = supplyRanges.filter(range => range > 1).length;
                let supplyRange = supplyRanges.reduce((sum, range) => sum + range, 0);
                let structures = position.lookFor(LOOK_STRUCTURES);
                // 升级爬默认站非道路格：道路只用于去 link/container 取能量时路过。
                // 容器格是工作格（货车要交付），同等条件下也尽量让开。
                let onRoad = structures.some(structure => structure.structureType == STRUCTURE_ROAD);
                let onContainer = structures.some(structure => structure.structureType == STRUCTURE_CONTAINER);
                candidates.push({position:position, supplyPenalty:supplyPenalty, supplyRange:supplyRange,
                    roadPenalty:onRoad ? 1 : 0, containerPenalty:onContainer ? 1 : 0,
                    travel:creep.pos.getRangeTo(position), order:(x * 53 + y * 97 + textHash(creep.name)) % 997});
            }
        }
        candidates.sort((left, right) => left.roadPenalty - right.roadPenalty
            || left.supplyPenalty - right.supplyPenalty || left.supplyRange - right.supplyRange
            || left.containerPenalty - right.containerPenalty
            || left.travel - right.travel || left.order - right.order);
        if (!candidates.length) {
            if (storedPosition) return storedPosition;
            delete creep.memory.upgradePosition;
            return undefined;
        }
        // 所有候选都是道路时保留原站位，避免每 tick 重扫/改写 memory。
        if (storedPosition && candidates[0].roadPenalty > 0) return storedPosition;
        let selected = candidates[0].position;
        reservations[selected.x + ":" + selected.y] = creep.name;
        creep.memory.upgradePosition = {x:selected.x, y:selected.y, controllerId:controller.id};
        return selected;
    },
    /**
     * 补给空时的「让位待命」（2026-11-29 shard2/E58S26 实测死锁）。
     *
     * 现场：RCL4 房 5 只**空手** upgrader + 1 只载着 585 能量的 carrier 全挤在
     * 控制器西侧那个凹进去的小袋口里；升级容器 (29,38) 恒为 0，控制器进度
     * 403,566 连续 60+ tick 一动不动（状态脚本两档全绿，只有控制器进度能暴露）。
     *
     * 死锁链：
     *   容器 0 ⇒ 5 只 upgrader 各自 `withdraw` 拿 ERR_NOT_IN_RANGE ⇒ 一起往容器挤；
     *   `moveTo` 默认 `ignoreCreeps:true`，撞上就靠 `trySwap` 让双方**互相对穿**
     *   —— 而引擎不允许两只爬在同一 tick 互换格子（除非 `pull`，而 `trySwap`
     *   只在挡路者「没有 MOVE 部件」时才 pull）⇒ 双方都下指令、双方都不动。
     *   堵在 (27,37) 的空 upgrader 正好成了 carrier 的墙：车从 (26,37) 走不过去，
     *   能量进不了容器，容器继续是 0 —— 自锁。
     *
     * 判据只在「已经卡住」时生效，正常流动的房间一次都不会触发：
     *   · 补给（link+容器）里一格能量都没有 ⇒ 挤过去也拿不到东西；
     *   · 自己身上 0 能量 ⇒ 不欠任何人一次升级（调用方已判）；
     *   · 引擎已判 `lastPos.time >= 6`（连续 6 tick 调了 moveTo 却零位移）。
     *
     * 动作：退到控制器 3 格内、**不贴着补给**（让开送货口）、不是道路（让开走廊）、
     * 没人站的格子待命，并解除 `dontPullMe`（别人要能对穿过去）。补给一有能量，
     * 下一 tick 就照常走原来的取能量路径回去。
     */
    waitOffUpgradeSupply(creep, controller, stand, container, link) {
        const ctrlPos = controller && (controller.pos || controller);
        if (!creep || !ctrlPos || !creep.pos) return false;
        const supplies = [container, link].filter(Boolean);
        if (!supplies.length) return false;
        let supplyEnergy = 0;
        for (let target of supplies) supplyEnergy += (target.store && target.store[RESOURCE_ENERGY]) || 0;
        if (supplyEnergy > 0) return false;   // 有东西可拿 ⇒ 走正常路径，别干预
        const room = creep.room;
        const keyOf = (x, y) => x + ":" + y;
        const usable = (x, y) => {
            if (x < 1 || x > 48 || y < 1 || y > 48) return false;
            const position = new RoomPosition(x, y, room.name);
            if (!position.inRangeTo(ctrlPos, 3)) return false;
            if (!isWalkableUpgradePosition(position, controller)) return false;
            // 贴着补给 = 占着送货口那圈，还是会把 carrier 挡在外面
            if (supplies.some(target => position.isNearTo(target))) return false;
            // 道路是主子道：待命站上去等于换个地方堵
            if (position.lookFor(LOOK_STRUCTURES).some(structure =>
                structure.structureType == STRUCTURE_ROAD)) return false;
            const occupants = position.lookFor(LOOK_CREEPS);
            return !occupants.some(other => other && other.name != creep.name);
        };
        let target = null;
        const cached = creep.memory.upgradeWaitTile;
        if (cached && cached.controllerId == controller.id && usable(cached.x, cached.y)) {
            target = new RoomPosition(cached.x, cached.y, room.name);
        } else {
            const reserved = getUpgradeReservations(room, controller, undefined, undefined);
            let best = null, bestScore = Infinity;
            for (let dx = -3; dx <= 3; dx++) {
                for (let dy = -3; dy <= 3; dy++) {
                    const x = ctrlPos.x + dx, y = ctrlPos.y + dy;
                    if (reserved[keyOf(x, y)]) continue;   // 别人的升级站位，不去挤
                    if (!usable(x, y)) continue;
                    const score = creep.pos.getRangeTo(new RoomPosition(x, y, room.name)) * 1000
                        + (x * 53 + y * 97 + textHash(creep.name)) % 997;
                    if (score < bestScore) { bestScore = score; best = { x: x, y: y }; }
                }
            }
            if (!best) {
                // 连一个待命格都排不出来（极端紧凑布局）⇒ 原地不动，别再往补给上挤
                if (creep.memory.dontPullMe) creep.memory.dontPullMe = false;
                return true;
            }
            creep.memory.upgradeWaitTile = { x: best.x, y: best.y, controllerId: controller.id };
            target = new RoomPosition(best.x, best.y, room.name);
        }
        // 待命时不钉住格子：送能量的 carrier 必须能对穿过去
        if (creep.memory.dontPullMe) creep.memory.dontPullMe = false;
        if (!creep.pos.isEqualTo(target)) creep.moveTo(target, { range: 0, reusePath: 10 });
        return true;
    },
    trySpawnUpgrader(room) {
        // 特殊防守房被武装敌人入侵时，暂停往危险区补 upgrader。
        if (global.StationDefense?.civilianSpawnPaused?.(room)) return;
        // 体型必须**本 tick 真付得起**，否则 `StationHive.trySpawn` 只会静默
        // `return undefined`（顺带把 `spawnFailure` 置真）—— 表现是「闸门层层放行、
        // 就是不生」，从外面看和「闸门没通过」一模一样。
        //
        // 2026-11-01 W26N58 实测：RCL6，hive 容量 2,300，spawn 常年被 keeper /
        // 外矿搬运轮流占用，hive 在 600~1,750 之间被反复抽干；而这里按
        // `getEnergyCapacityAvailable()`（2,300）算体型 = 2,000 能量 ⇒ 只要 hive
        // 不满格就永远付不起 ⇒ 全房 0 只 upgrader、控制器进度 348,023 连续 200+ tick
        // 一动不动（storage 31,587 明明够养）。keeper / 外矿搬运早就按「可用能量」
        // 收缩体型，upgrader 漏了同一件事。
        //
        // `room.currentEnergyAvailable` 是本 tick 的孵化预算缓存（首个 trySpawn 初始化、
        // 每次成功孵化就扣减），取它和实时能量的**小值**才是本 tick 还能花的钱。
        //
        // 下限不再固定 300（用户 2026-11-29）：正常状态只孵**满容量体型**，
        // 300 = 2 WORK + 1 MOVE + 1 CARRY（`getBodyLowLevel(300)` 的 num=1 档）
        // 只留给 emergency（0 只在岗 + 控制器进入 5,000 tick 降级余量）。
        // 现场 shard2/E53S21（RCL3、容量 800）：hive 剩 300 时照单孵出 4 部件
        // 2 WORK 的 upgrader，升级只有 2/tick，升级容器堆到 1,944/2,000 ——
        // 能量白堆着；等 hive 回满再孵 6 WORK 满配才是对的。
        let cachedEnergy = room.currentEnergyAvailable === undefined
            ? room.energyAvailable : Math.min(room.energyAvailable, room.currentEnergyAvailable);
        let capacity = room.getEnergyCapacityAvailable();
        // RCL>=4：容量一半、至少 1,000；RCL<4：直接等满容量（小体型只允许
        // emergency 破例）。高 RCL 的 E56S29 教训见下。
        let minBudget = room.level >= 4
            ? Math.min(capacity, Math.max(1000, Math.floor(capacity * 0.5)))
            : capacity;
        let emergency = room.controller && room.controller.ticksToDowngrade < 5000
            && pro.upgraderCoverageCount(room) == 0;
        let bodyBudget = Math.min(capacity, cachedEnergy);
        if (bodyBudget < 300 || (bodyBudget < minBudget && !emergency)) return;
        let getBodyLowLevel = function (budget) { //低等级的part 无限多
            let current = 0;
            let cost = BODYPART_COST[WORK] * 2 + BODYPART_COST[MOVE];
            let num = 0;
            let energy = Math.min(room.getEnergyCapacityAvailable(), budget || room.getEnergyCapacityAvailable());
            while (current + cost <= energy - BODYPART_COST[CARRY] * Math.ceil(num / 5)) {// 超过 10个 work 加一个 carry
                num += 1;
                current += cost
                if (num >= 16) break;
            }
            let is16 = 0 //16的时候溢出，多两个 carry
            if (num == 16) {
                num -= 1;
                is16 = 2
            }
            return ManagerCreeps.calcBodyPart({ [MOVE]: num, [WORK]: num * 2, [CARRY]: Math.ceil(num / 5) + is16 });
        }

        let body;
        let partCnt = 0;
        let boostLevel = -1;
        if (room.level == 8 && room.extension.length >= 20) {
            partCnt = 15
            body = ManagerCreeps.calcBodyPart({ [MOVE]: 8, [WORK]: 15, [CARRY]: 2 });
            if (room.storage) boostLevel = StationLab.boostAbleLevel(room, "upgradeController", 15, 1);
        } else {
            body = getBodyLowLevel(bodyBudget);
            partCnt = body.filter(e => e == WORK).length;
            if (room.storage) boostLevel = StationLab.boostAbleLevel(room, "upgradeController", partCnt, 1);
        }

        let task = pro.generatorUpgradeKeeperTask(room);
        if (boostLevel >= 0) task = task.concat(StationLab.generatorBoostLevelTask(room, "upgradeController", partCnt, boostLevel))
        // **必须解掉本 tick 的 `spawnFailure` 粘滞标记。**
        //
        // `StationHive.trySpawn` 第一行是 `if (room.spawnFailure) return null`，而这个
        // 标记的含义只是「本 tick 已经有过一次孵化尝试失败」，**不代表 spawn 被占，也不代表
        // 我们付不起**（体型已经按 `spawnTickBudget` 收缩过，付不起会有自己的判据）。
        // 本房这一 tick 里排在 upgrader 前面尝试孵化的角色：coreBuster / towerBuster /
        // keeper / carrier / 外矿搬运 —— 任何一个付不起都会把它置真，后面的 upgrader 就
        // 连「试一下」的机会都没有。
        //
        // 2026-11-05 W26N58 实测（**整整一天 0 只 upgrader**）：外矿房 W26N59 里有一座
        // **敌方塔**（12,41 / 13,42，各 3,000 血），于是每个 economy pass 都走
        // `spawnTowerBuster` 去孵 4,450 能量的 40 部件专队，而该房容量只有 2,300
        // ⇒ 必然付不起 ⇒ `spawnFailure = true` ⇒ 紧随其后的 upgrader 每个 pass 都被吞。
        // 症状：控制器 0 只 upgrader、源容器 2,000/2,000 + 三个 link 全满、地面 8,356
        // 在涨（全账号 +6.4/tick），而 hive 与 spawn 看起来都正常。
        //
        // carrier / 外矿搬运两条路径早就在 trySpawn 前 `spawnFailure = false`（同一病根），
        // upgrader 这条漏了。**只解标记，不动 `currentEnergyAvailable`**（见
        // `StrategyHighLevel.spawnCarrierNow` 的注释：清掉它会让体型按满格旧值重算）。
        room.spawnFailure = false;
        StationHive.trySpawn(room, room.name, body, "upgrader", task);
    },
    /**
     * 给「任务栈空了的在职 upgrader」补回升级任务（2026-11-02 W26N58 实测）。
     *
     * 全仓库**没有任何地方**给任务栈空了的 upgrader 补任务：
     * `StrategyLowLevel` / `workerManagerAfterCarrier` 里的 `generatorUpgradeTask`
     * 只发给 `room.creeps("worker")`；`spawnUpgrader` 只在**数量**上做闸门
     * （用户 2026-10-19 明确「岗位闸门只控数量，不控在职者干不干活」）。
     * 于是任何一条「弹任务」的路径一旦把栈弹空，这只爬就带着存量站在那儿
     * 把剩余寿命站完 —— 实测 W26N58 `shard3_84014505_1`：store 0、tasks []、
     * ttl 4 后老死，同期控制器 586,826 连续 ~330 tick 不动。
     *
     * 已知的弹空路径（都靠这里兜底）：`StationLab` 卸强化完成后 `popTask()`；
     * 卸强化容器缺失/被拆时直接 `popTask()`（`UnboostCreepBodyPart`）。
     * `UnboostCreepBodyPart` 那边另外做了**当 tick 立即**补任务（不等下一 tick），
     * 这里是跨路径的最后一道网，幂等（栈非空直接跳过）。
     */
    rescueIdleUpgraders(room) {
        if (!room.controller) return;
        for (let creep of room.creeps("upgrader")) {
            if (creep.spawning || !creep.ticksToLive) continue;
            // 任务栈必须是真数组才动它：老记忆/残缺对象上宁可不补，也不能凭空造一条
            if (!Array.isArray(creep.memory.tasks) || creep.memory.tasks.length) continue;
            creep.addTask(pro.generatorUpgradeKeeperTask(room));
            creep.registerStationUpgrade();
        }
    },
    /**
     * 「有效在岗」的 upgrader 个数：**剩余寿命不足以撑到替补孵完的不算**。
     *
     * 数量闸门一直用 `room.creeps("upgrader", false).length` —— 把「还剩 150 tick
     * 就要老死」的那只和刚出生的那只当成等价的 1 只。RCL<8 房的闸门是
     * `(storage 能量 - (level-3.5)*1e4) / 30000 > 只数`，W26N58（RCL7、storage
     * 能量 ~85k）算出来 1.6 ⇒「2 只」判成够用、不补；等那只老死只剩 1 只才放行，
     * 而孵一只 50 部件（30 WORK）要 `body.length × 3 = 150` tick —— 这 150 tick
     * 升级进度直接掉一半。
     *
     * 外矿搬运早就是这个口径（`e.ticksToLive > e.body.length*3 + pathTime + PRESPAWN`，
     * 见 station_sources.js），upgrader 这条漏了。判据对「谁优先吃 spawn」没有任何影响：
     * 调用顺序不变（keeper → carrier → 外矿 → upgrader），只是把「该派的时刻」提前
     * 一只的孵化时长，稳态下仍是同一只替换同一只，不增加净能量消耗。
     */
    upgraderCoverageCount(room) {
        return room.creeps("upgrader", false).filter(e => {
            if (!e) return false;
            // 孵化中的（ttl undefined）必然是有生力量
            if (e.spawning) return true;
            // 桩对象 / 老记忆缺字段时保守算在岗，宁可少孵一只
            if (!e.ticksToLive || !e.body) return true;
            // 3 = CREEP_SPAWN_TIME（每个部件 3 tick）
            return e.ticksToLive > e.body.length * 3 + UPGRADER_REPLACE_PRESPAWN;
        }).length;
    },
    isSpawnBlockedByEnergyStock(room) {
        if (!room.storage) return false;
        const floor = Math.max(0, (room.level - 3.5) * 10000);
        const stock = room.storage.store[RESOURCE_ENERGY] || 0;
        const downgrade = room.controller?.ticksToDowngrade;
        return stock < floor && !(downgrade !== undefined && downgrade < UPGRADER_LOW_STOCK_DOWNGRADE_TICKS);
    },
    demoteExcessUpgraders(room) {
        if (!room || room.level >= 8 || typeof room.creeps !== "function") return 0;
        const list = room.creeps("upgrader", false).filter(c => c && !c.spawning && c.memory);
        if (list.length <= MAX_UPGRADERS_LOW_RCL) return 0;
        list.sort((a,b)=>(b.ticksToLive||0)-(a.ticksToLive||0));
        let demoted = 0;
        for (const creep of list.slice(MAX_UPGRADERS_LOW_RCL)) {
            if (creep.memory.role !== "upgrader") continue;
            creep.memory.role = "worker";
            creep.memory.tasks = [];
            delete creep.memory.upgradeWaitTile;
            delete creep.memory.needUnboost;
            demoted++;
        }
        return demoted;
    },
    spawnUpgrader(room) {
        if (global.StationDefense?.conserving?.(room) && room.controller.ticksToDowngrade>156000) return;
        // 用户 2026-12-04：房间到达 RCL8 后删除「upgrader 个数旗」（RCL8 不再
        // 按个数控制升级爬，只按降级计时/GCL 补一只）。放在所有早退之前，
        // 保证穷房/无容器时也能清掉。
        if (room.level >= 8 && typeof room.flags === "function") {
            const upgradeFlags = room.flags("upgrade");
            if (upgradeFlags && typeof upgradeFlags.forEach === "function") {
                upgradeFlags.forEach(flag => { if (flag && typeof flag.remove === "function") flag.remove(); });
            }
        }
        let sm = room.memory[pro.stationName];
        // 先救「在位的爬」再做孵化决策：这道闸门只该管「要不要再派一只」。
        pro.rescueIdleUpgraders(room);
        if (!sm) return; // 等 stationUpgrade.update 建好站点，再派升级爬。
        if (!sm["creeps"]) sm["creeps"] = []
        pro.demoteExcessUpgraders(room);
        if (room.level < 8 && room.creeps("upgrader", false).length >= MAX_UPGRADERS_LOW_RCL) return;
        // 容器被拆/退化时，只要升级 link 还在，upgradeKeeper 仍能取能量升级；
        // 只有 container 和 link 都没了才放弃本 tick，等 stationUpgrade.update 重建。
        if (!Game.getObjectById(sm["container"]) && !Game.getObjectById(sm["link"])) return;

        // 能量库存闸（用户 2026-11-26）：storage 低于本 RCL 的安全库存时不再孵
        // 新 upgrader，避免把 hive/施工/防守的救命能量抽去升级。只有控制器真的
        // 快降级（<5000 tick）才破例；在位 upgrader 仍照常工作，不受此闸影响。
        if (pro.isSpawnBlockedByEnergyStock(room)) return;

        // let creeps = sm["creeps"].map(e=>Game.getObjectById(e)).filter(e=>e&&e.ticksToLive) // 清理两个爬重叠
        // creeps.forEach(a=>{
        //     creeps.forEach(b=>{
        //         if(a.id!=b.id&&a.pos.isNearTo(b)){
        //             if(a.ticksToLive<b.ticksToLive) a.suicide(); else b.suicide();
        //         }
        //     })
        // })

        sm["creeps"] = sm["creeps"].filter(e => Game.getObjectById(e));
        let unboostTime = 0
        if (room.level == 8) { // 如果有boost 要算上unboost的时间
            let head = Game.getObjectById(sm["creeps"].head());
            if (head && head.memory.needUnboost) {
                unboostTime = sm["pathTime"] * 0.8
            }
        }

        let spawn = function () {
            pro.trySpawnUpgrader(room)
        }
        let upgradeFlag = room.flags("upgrade").head()

        let checkGCL = () => (Game.shard.name.startsWith("shard") || Game.gcl.level < MAX_GCL)
        // **RCL<8 动态 upgrader 数量**（用户 11-03：RCL 升级太慢）。
        //
        // 原公式 `/ 1000000` 只对 RCL8（1M storage）有意义——RCL6 的 55k
        // storage 算出 0.03，永远只出 1 只。参考 Overmind upgradeSite.ts 的
        // `energyPerBodyUnit = 10000`（每 10k 盈余加 1 个 WORK 部件），
        // RCL6 的 upgrader 体型 ~7 WORK ⇒ 每只 ~7 万盈余；但 7 万只出 1 只
        // 还是太保守（用户要的是"快"），取 30000（≈ Overmind 10000 × 3 WORK
        // 的最小组装粒度）。RCL<8 的 storage 正常区间是 5~15 万：
        // 55k ⇒ 2 只、100k ⇒ 3 只、150k ⇒ 4 只，随能量盈余动态伸缩。
        // RCL8 仍走下面那条 1M 分支（行为不变）。
        // trySpawnUpgrader 会把体型收缩到本 tick 付得起，不会抽干 hive。
        // 用户 2026-12-17：非满级房能量多 → 多 upgrade（把多余能量转成升级进度）。
        // 原式固定每 3 万盈余 +1 只；storage 能量充足时收紧除数：
        // ≥15 万 → 每 1.5 万 +1 只，≥8 万 → 每 2 万 +1 只，其余维持 3 万。
        let storageEnergy = room.storage ? (room.storage.store[RESOURCE_ENERGY] || 0) : 0;
        let upgradeDivisor = room.level < 8
            ? (storageEnergy >= 150000 ? 15000 : storageEnergy >= 80000 ? 20000 : 30000)
            : 1000000;
        // 数量闸门一律按「有效在岗」算（见 upgraderCoverageCount：即将老死的不计）。
        // 下面所有 RCL<8 的分支都用它，别再用 room.creeps(...).length 的裸计数。
        let liveUpgraderCnt = pro.upgraderCoverageCount(room);
        // W31N51 特殊房：和平期至少 3 只 upgrader（武装入侵时
        // trySpawnUpgrader 的 civilianSpawnPaused 已提前挡住补给）。
        let specialMin = global.StationDefense?.minUpgraderCount?.(room) || 0;
        let specialMax = global.StationDefense?.maxUpgraderCount?.(room) || 0;
        if (room.level < 8 || !room.storage) {
            if (specialMax > 0 && liveUpgraderCnt >= specialMax && room.controller.ticksToDowngrade >= 500) {
                return;
            }
            let minUpgraderCnt = 0;
            if (upgradeFlag || (upgradeFlag && room.terminal && room.terminal.my)) {
                let split = upgradeFlag.getNameSplit();
                if (split.length >= 2) minUpgraderCnt = parseInt(split[2])
                else upgradeFlag.remove()
            }
            // 「0 只 upgrader」时要多快补一只 —— 门槛**不能是「hive 满格」**。
            //
            // 原写法 `energyAvailable >= Math.min(cap, 4000)`：对 cap ≤ 4,000 的房
            // 等价于「hive 必须满格」。RCL5/6（1,800 / 2,300）的 spawn 常年被 keeper
            // 与外矿搬运轮流占用，hive 在 600~1,750 之间被反复抽干，**满格那个窗口
            // 几乎不出现** ⇒ 整房 0 只 upgrader、控制器进度原地不动
            // （2026-11-01 W26N58：348,023 连续 200+ tick 不动，hive 容量 2,300）。
            // 按容量折算 40%（RCL8 仍走下面那条 2,500 的分支，行为不变），
            // 体型由 trySpawnUpgrader 按真实可用能量收缩 —— 门槛只决定「什么时候值得派」，
            // 不再隐含「必须付得起满配」。
            //
            // 40% 仍然不是「可达」的理由（2026-11-05 W26N58 复盘）：这条门槛只是
            // 「0 只 upgrader 且 storage 不富裕」时的兜底 —— storage 有余量的房由下面
            // `/30000` 那条分支按盈余派车，根本不经过这里。所以这里保持原口径，
            // 真正卡住现场的**不是**这道闸，而是 `trySpawnUpgrader` 的体型预算下限
            // （见那里的 `bodyBudget`）。
            let zeroUpgraderNeedEnergy = Math.min(room.getEnergyCapacityAvailable() * 0.4, 4000)
            if (!room.storage || room.controller.progress >= room.controller.progressTotal)
                spawn()
            else if (liveUpgraderCnt == 0
                && room.energyAvailable >= zeroUpgraderNeedEnergy
                && (room.controller.ticksToDowngrade < 100000 || room.controller.progress < room.controller.progressTotal))
                spawn()
            else if (WHO_AM_I == "an_w" && minUpgraderCnt > liveUpgraderCnt)
                spawn()
            else if (specialMin > liveUpgraderCnt)
                spawn()
            else if (((room.storage.store[RESOURCE_ENERGY] - (room.level - 3.5) * 10000) / upgradeDivisor > liveUpgraderCnt)
                || room.controller.ticksToDowngrade < 500
                || (room.storage.store[RESOURCE_ENERGY] > 10000 && minUpgraderCnt > liveUpgraderCnt))
                spawn()
        }
        // 这里是**唯一**的 upgrader 数量闸门（main.js 的 shouldRunCreep 已不再节流在职者，
        // 见其注释：用户 2026-10-19 明确「在位就必须工作，能量低/快降级是不派，不是暂停」）。
        // RCL8 只在降级计时器 < 80000 时补 1 只 —— 这样既不会闲置在职者，也不会为了
        // 还很久才降级的控制器持续供养新爬（E41S23/E41S32 曾降到 51k 的那次教训仍在）。
        // 用户 2026-12-20：shard2 的 RCL8 房常驻 1 只 15W（贴合 RCL8 15 e/t 上限）持续升级刷 GCL；
        // shard3 仍只在降级计时器 < 80000 时补 1 只。
        else if (checkGCL()
            && room.energyAvailable >= (room.controller.ticksToDowngrade < 5000 ? 2000 : 2500)
            && (Game.shard?.name === "shard2" || room.controller.ticksToDowngrade < 80000)
            && (room.creeps("upgrader", false).length == 0 || Game.time - sm["spawnTime"] + unboostTime > 1500)) { // RCL8 在降级前 8 万 tick 内补 1 只
            // room.creeps("upgrader",false).filter(e=>!e.ticksToLive||e.ticksToLive>e.body.length*3).length==0)
            spawn()
            if (upgradeFlag) upgradeFlag.remove()
        }
    },
    stationName: "stationUpgrade",
    generatorUpgradeTask(room) {
        return [UtilsTask.task(room.controller, "upgrade", "registerStationUpgrade")]
    },
    generatorUpgradeKeeperTask(room) {
        return [UtilsTask.task(room.controller, "upgradeKeeper", "registerStationUpgrade")]
    },
    exec(room) {
        let objs = room.memory[pro.stationName];
    },
    update(room) {
        if (!room.my) return delete Memory.rooms[room.name][pro.stationName];
        let objs = room.memory[pro.stationName] || {};
        if (!room.controller) return
        objs["creeps"] = objs["creeps"] || []
        // 定期校验缓存建筑是否仍然存活有效，失效即清空并重新发现（修复重建后一直指向旧 ID 的问题）。
        let cachedContainer = objs[STRUCTURE_CONTAINER] && Game.getObjectById(objs[STRUCTURE_CONTAINER]);
        if (!cachedContainer || cachedContainer.structureType !== STRUCTURE_CONTAINER
            || cachedContainer.room?.name !== room.name) {
            delete objs[STRUCTURE_CONTAINER];
            cachedContainer = null;
        }
        let container = cachedContainer || room.controller.pos.findInRange(FIND_STRUCTURES, 1,
            { filter: e => e.structureType == STRUCTURE_CONTAINER }).head();
        if (container) objs[STRUCTURE_CONTAINER] = container.id;
        else delete objs[STRUCTURE_CONTAINER];

        const allLinks = (room[STRUCTURE_LINK] || []).filter(e => e && (!e.isActive || e.isActive()));
        let cachedLink = objs[STRUCTURE_LINK] && Game.getObjectById(objs[STRUCTURE_LINK]);
        if (!cachedLink || cachedLink.structureType !== STRUCTURE_LINK
            || cachedLink.room?.name !== room.name || (cachedLink.isActive && !cachedLink.isActive())) {
            delete objs[STRUCTURE_LINK];
            cachedLink = null;
        }
        if (!cachedLink) {
            let link = (container && allLinks.filter(e => container.pos.isNearTo(e))[0])
                || allLinks.filter(e => room.controller.pos.inRangeTo(e, 3))[0];
            if (link) objs[STRUCTURE_LINK] = link.id;
            else delete objs[STRUCTURE_LINK];
        }
        objs[STRUCTURE_CONTROLLER] = {
            id: room.controller.id,
            x: room.controller.pos.x,
            y: room.controller.pos.y,
        }
        room.memory[pro.stationName] = objs;
    },
    generatorFillEnergyTask(roomName, carryCap) {
        const name=roomName?.name || roomName;
        const rm=Memory.rooms[name];
        const room=Game.rooms[name];
        const station=rm?.[pro.stationName];
        if (!room || !station) return [];
        room.used ||= {};
        const container=Game.getObjectById(station[STRUCTURE_CONTAINER]);
        // 容器是缓冲：与 controller link 并行，不要等 link 完全空才补。
        if (container && (room.used[container.id] || 0) + container.store[RESOURCE_ENERGY]
            + Math.min(1000, Math.max((carryCap || 0) - 400, 0)) < 2000) {
            return [UtilsTask.task(container, "fillRes", "registerStationUpgradeCarryInRoom", {resType:RESOURCE_ENERGY})];
        }
        const upgradeLink=Game.getObjectById(station[STRUCTURE_LINK]);
        if (upgradeLink?.store.isEmpty()) {
            const centerId=rm[StationCarry.stationName]?.[STRUCTURE_LINK];
            const centerLink=centerId && Game.getObjectById(centerId);
            if (centerLink?.store.isEmpty())
                return [UtilsTask.task(centerLink, "fillRes", "registerStationUpgradeCarryInRoom", {resType:RESOURCE_ENERGY})];
        }
        return [];
    }

};



global.StationUpgrade = pro;

