//-----a sample of whiteList------------
let whiteList = new Set([
    '6g3y',
    'wangyin316',
    'ANATKH',
    'XANFLORP',
    'joe95_1',
    'joe95',
    'Welmen'
]);


/**
 Module: prototype.Whitelist
 Author: Yuandiaodiaodiao
 Date:   20200119
 Import:  require('prototype.Whitelist')
 Usage:
 1.write your whiteList in a Set
 https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Set
 2. return your whiteList in function getWhiteList
 3. all find methods, including Room.find and RoomPosition.findClosestByRange/findInRange/findClosestByPath
 with param type=== FIND_HOSTILE_CONSTRUCTION_SITES
 FIND_HOSTILE_POWER_CREEPS
 FIND_HOSTILE_CREEPS
 FIND_HOSTILE_SPAWNS
 FIND_HOSTILE_STRUCTURES
 now wont include objects which have owner in your whiteList
 4.use lookForAt / lookForAtArea / LookFor and give the first arg with
 "LOOK_FRIEND"   !!!notice its a string
 will return creep in whiteList (not include yourself)
 "LOOK_HOSTILE"   !!!notice its a string
 will return creep not in whiteList (also not include yourself)

 5.example:
 Game.rooms['E25N43'].lookForAt('LOOK_HOSTILE',25,25)
 Game.rooms['E25N43'].find(FIND_HOSTILE_CREEPS)

 */


function getWhitelist() {
    //----return your whiteList here-------------------
    return whiteList
}

//------module code------------


const emptyCostMatrix = new PathFinder.CostMatrix; // 不能修改他

let originFind = Room.prototype.find
Room.prototype.find = function (type, opts) {
    let result = originFind.call(this, type, opts)
    if (type === FIND_HOSTILE_CREEPS
        || type === FIND_HOSTILE_CONSTRUCTION_SITES
        || type === FIND_HOSTILE_POWER_CREEPS
        || type === FIND_HOSTILE_SPAWNS
        || type === FIND_HOSTILE_STRUCTURES) {
        result = _.filter(result, o => !getWhitelist().has(o.owner.username))
    }
    return result
}
let originLookForAt = Room.prototype.lookForAt

function isFriend(o) {
    return getWhitelist().has(o.owner.username) && !o.my
}

function isHostile(o) {
    return !getWhitelist().has(o.owner.username) && !o.my
}

Room.prototype.lookForAt = function (type, firstArg, secondArg) {
    if (type === 'LOOK_FRIEND') {
        let result = originLookForAt.call(this, LOOK_CREEPS, firstArg, secondArg)
        result = _.filter(result, isFriend)
        return result
    } else if (type === 'LOOK_HOSTILE') {
        let result = originLookForAt.call(this, LOOK_CREEPS, firstArg, secondArg)
        result = _.filter(result, isHostile)
        return result
    } else {
        return originLookForAt.call(this, type, firstArg, secondArg)
    }
}
let originLookForAtArea = Room.prototype.lookForAtArea

function solveArea(result, asArray, o) {
    if (!asArray) {
        for (let i in result) {
            let temp = result[i]
            for (let j in temp) {
                let tmp = temp[j]
                if (tmp) {
                    tmp = _.filter(tmp, o => getWhitelist().has(o.owner.username) && !o.my)
                }
                if (tmp.length === 0) {
                    temp[i] = undefined
                } else {
                    temp[i] = tmp
                }
            }
        }
    } else {
        result = _.filter(result, o => getWhitelist().has(o.creep.owner.username) && !o.creep.my)
    }
    return result
}

Room.prototype.lookForAtArea = function (type, top, left, bottom, right, asArray) {
    if (type === 'LOOK_FRIEND') {
        let result = originLookForAtArea.call(this, LOOK_CREEPS, top, left, bottom, right, asArray)
        result = solveArea(result, asArray, isFriend)
        return result
    } else if (type === 'LOOK_HOSTILE') {
        let result = originLookForAtArea.call(this, LOOK_CREEPS, top, left, bottom, right, asArray)
        result = solveArea(result, asArray, isHostile)
        return result
    } else {
        return originLookForAtArea.call(this, type, top, left, bottom, right, asArray)
    }
}
















global.RES_PRIORITY_LIST = ["device", "machine", "essence", "organism", "circuit", "hydraulics", "emanation", "organoid", "microchip", "frame", "spirit", "muscle", "transistor", "fixtures", "extract", "tissue", "switch", "tube", "concentrate", "phlegm", "silicon", "metal", "mist", "biomass", "wire", "alloy", "condensate", "cell", "liquid", "crystal", "composite", "XUHO2", "XZHO2", "XKHO2", "XLHO2", "XGHO2", "XUH2O", "XZH2O", "XKH2O", "XLH2O", "XGH2O", "UHO2", "ZHO2", "KHO2", "LHO2", "GHO2", "UH2O", "ZH2O", "KH2O", "LH2O", "GH2O", "power", "utrium_bar", "purifier", "reductant", "lemergium_bar", "keanium_bar", "zynthium_bar", "oxidant", "ghodium_melt", "battery", "OH","UO", "ZO", "KO", "LO", "GO", "UH", "ZH", "KH", "LH", "GH", "U", "L", "K", "Z", "X", "O", "H", "G", "ops", "energy"]
global.RES_PRIORITY_MAP = {}
for (let i = 0; i < global.RES_PRIORITY_LIST.length; i++) {
    RES_PRIORITY_MAP[RES_PRIORITY_LIST[i]] = RES_PRIORITY_LIST.length - i
}


/**
 * 任务事件的 creep 通用的动作
 */


Creep.prototype.sayHeadTask = function () {
    let head = this.memory.tasks[0];
    if (head) {
        HelperVisual.showText(this, head.taskName)
        // this.say(head.taskName)
    }
};
Creep.prototype.sayLastTask = function () {
    let tasks = this.memory.tasks;
    let head = tasks[tasks.length - 1];
    if (head) {
        HelperVisual.showText(this, head.taskName)
        // this.say(head.taskName)
    }
};

Creep.prototype.execRegFun = function () {
    // if((this.memory.tasks == 1)){
    //     log(this.memory.tasks)
    //     this.memory.tasks = []
    // }
    // if(!(this.memory.tasks instanceof Array)){
    //     log(this.memory.tasks)
    //     this.memory.tasks = []
    // }
    let memory = this.memory;
    let tasks = memory && memory.tasks;
    if (!tasks || !tasks.length) return;
    for (let task of tasks) {
        if (task && task.regFun && typeof this[task.regFun] == "function") {
            // log(head.regFun)
            this[task.regFun]();
        }

    }
    // let head = this.memory.tasks.head();
    // if (head&&head.regFun) {
    //     // log(head.regFun)
    //     this[head.regFun]();
    // }
};

Creep.prototype.popTask = function () {
    this.memory.tasks.pop()
    return this;
};

Creep.prototype.lastTask = function () {
    let tasks = this.memory.tasks;
    return tasks[tasks.length - 1]
};
Creep.prototype.headTask = function () {
    return this.memory.tasks[0]
};

Creep.prototype.lastTaskObj = function () {
    let tasks = this.memory.tasks;
    let last = tasks[tasks.length - 1];
    if (last) return Game.getObjectById(last.id)
};
Creep.prototype.headTaskObj = function () {
    let head = this.memory.tasks[0];
    if (head) return Game.getObjectById(head.id)
};

Creep.prototype.headTaskFlag = function () {
    let head = this.memory.tasks[0];
    if (head) return Game.flags[head.id] || Game.flags[head.flagName];
};

Creep.prototype.addTask = function (task) {
    // log(this.memory.tasks.push(task))
    if (!task) return this;
    if (task.taskName) {
        this.memory.tasks.push(task)
    }
    else if (Array.isArray(task)) for (let t of task) {
        this.addTask(t);
    }
    return this;
};

Creep.prototype.addTaskAndExec = function (task) {
    this.addTask(task);
    this.execLastTask();
    return this;
};

/**
 * 一条任务链在一个 tick 内最多展开多少层。
 *
 * 任务处理器之间会互相「弹掉自己、执行下一条」（`popTask(); execLastTask();`），
 * 而另一条链会反过来「加一条任务、立刻执行」（`addTask(x); return this.execLastTask();`）。
 * 两者撞在一起就是**互相递归**：实测 `carryRes` ↔ `fillHive` 死循环
 * （`RangeError: Maximum call stack size exceeded`，线上 37 次、CPU 均值 32.96、
 * 桶从 3280 掉到 73）。
 * 触发条件：某个**零 CARRY 容量**的爬拿到 `fillHive` —— 它在 `carryRes` 里
 * `storeFull()` 恒真（`getFreeCapacity() <= 0` 对 0 容量成立），于是弹回
 * `fillHive`，`fillHive` 看 storage 有能量又加一条 `carryRes`……无限。
 *
 * 正常任务链一次 tick 最多展开两三层，10 层足够宽裕；真的撞上限就停下并记一条
 * 错误（`HelperError` 会把它写进 codeHealth），避免整个 tick 崩在栈溢出上。
 */
const TASK_EXEC_MAX_DEPTH = 10;

Creep.prototype.execLastTask = function () {
    let memory = this.memory;
    let depth = (this._taskExecDepth || 0) + 1;
    if (depth > TASK_EXEC_MAX_DEPTH) {
        this._taskExecDepth = 0;
        // 先记录现场再做全局节流：过去这里是每只爬每次溢出都打一行，
        // 一个卡死的循环能把控制台刷满；现在每 100 tick 最多一条，同时把
        // role/任务链写进 Memory._taskChainDeep 供定位。
        const tasks = memory.tasks || [];
        const chain = tasks.map(t => t.taskName).join(">");
        let rec = Memory._taskChainDeep;
        if (!rec || !rec.samples) rec = Memory._taskChainDeep = {samples:{}};
        if (rec.tick !== Game.time) { rec.tick = Game.time; rec.tickCount = 0; }
        rec.count = (rec.count || 0) + 1;
        if (rec.tickCount++ < 50) {
            const role = memory.role || "?";
            rec.roles = rec.roles || {};
            rec.roles[role] = (rec.roles[role] || 0) + 1;
            const key = role + "|" + chain;
            let s = rec.samples[key];
            if (!s) {
                if (Object.keys(rec.samples).length < 20) {
                    s = rec.samples[key] = {
                        role, chain: chain.slice(0, 300), name: this.name,
                        room: this.room && this.room.name, n: 0, first: Game.time,
                    };
                }
            }
            if (s) {
                s.n++;
                s.last = Game.time;
                s.name = this.name;
                s.room = this.room && this.room.name;
            }
        }
        if (!rec.lastLog || Game.time - rec.lastLog >= 100) {
            rec.lastLog = Game.time;
            if (global.log) log("task chain too deep", this.name, memory.role,
                chain);
        }
        // 通用断环：能在一 tick 里递归超过 10 层的任务链已经是病态循环，
        // 直接弹掉栈顶打断它；连续 3 tick 还在超深说明每次都会重新长出来，
        // 清空该爬的任务链，交给 station/strategy 下个 pass 重新派活。
        const prev = memory._taskDeep;
        const streak = prev && prev.tick === Game.time - 1 ? (prev.streak || 0) + 1 : 1;
        if (streak >= 3) {
            memory.tasks = [];
            memory._taskDeep = {tick: Game.time, streak: 0, cleared: chain.slice(0, 200)};
        } else {
            if (memory.tasks && memory.tasks.length) memory.tasks.pop();
            memory._taskDeep = {tick: Game.time, streak};
        }
        return this;
    }
    this._taskExecDepth = depth;
    try {
        // During an armed incursion in any owned room,
        // keep civilian creeps inside the rampart core and let workers repair
        // the ramparts there instead of walking into the attackers.
        if (depth === 1 && global.StationDefense
            && StationDefense.safeZoneTick && StationDefense.safeZoneTick(this)) return this;
        if (depth === 1 && global.StationSources
            && StationSources.outerHostileSafetyFlee
            && StationSources.outerHostileSafetyFlee(this)) return this;
        if (depth===1 && memory.role==="worker" && this.room.name===memory.roomName
            && this.room.memory?.downgradeReserveTicks && global.StrategyBuildCrossShard?.reserveUpgrade?.(this)) return this;
        // One nearby creep re-signs each owned controller after a sign-set update.
        // StationUpgrade caches the selected signer per room, so the other creeps
        // only pay for a couple of property checks after the room is signed.
        let room = this.room;
        if (global.StationUpgrade && room.my && room.controller
            && room._controllerSignSettledTick !== Game.time
            && StationUpgrade.trySignController(this)) return this;
        // this.memory.tasks = this.memory.tasks.flat()
        if (memory.tasks.length) {
            // if(!this.memory.tasks.last().taskName)
            //     log(this.memory.tasks)
            let taskName = memory.tasks.last().taskName;
            // A bootstrap deployment can deliberately omit optional task modules.
            // Leave such a task intact for a later module restore, but never turn it
            // into an exception on every tick.
            if (typeof this[taskName] == "function") this[taskName]();
        }
        // Check after the whole stack unwinds: some handlers pop their last
        // task without recursing. A completed delivery can step aside this
        // tick, while the next real task's movement must take precedence.
        if (depth === 1) {
            // Ordinary in-zone tasks may toggle dontPullMe themselves. Reassert
            // the civilian lock after the whole task chain, before another
            // creep's BetterMove pass can try to push/pull this one.
            if (global.StationDefense && StationDefense.safeZoneForCreep)
                StationDefense.safeZoneForCreep(this);
            let current = this.memory;
            const idle = current.tasks.length === 0;
            if ((idle || current.dontPullMe)
                && (current.role === "carrier" || current.role === "outerHarvestEnergyCarrier")
                && global.StationUpgrade) StationUpgrade.clearCarrierTraffic?.(this);
            if (idle && current.dontPullMe) current.dontPullMe = false;
        }
    } finally {
        this._taskExecDepth = depth - 1;
    }
    return this;
};

// Compatibility for watcher creeps spawned before strategy_raL1Watch was retired.
// Pop only that dedicated role's obsolete task; other scouts/tasks are untouched.
Creep.prototype.raL1Watch = function retireLegacyRaL1WatchTask() {
    if (!this.memory || this.memory.role !== "raL1Watch") return this;
    const task = this.lastTask();
    if (task && task.taskName === "raL1Watch") this.popTask();
    return this;
};

// Creep.prototype.execLastTask=function () {
//     // this.memory.tasks = this.memory.tasks.flat()
//     try{
//         if(this.memory.tasks.length){
//             this[this.memory.tasks.last().taskName]();
//         }else {
//             this.memory.dontPullMe = false;
//         }
//         return this;
//     }catch (e) {
//         log(this.memory.tasks)
//     }
// };

Creep.prototype.isFree = function () {
    // return this.memory.tasks.head()==undefined; 任务数量比较快
    return !this.memory.tasks.length;
};

Creep.prototype.getPartCnt = function (bodyPart) {
    if (this.my) {
        let name = bodyPart + "+";
        if (this.memory[name] == undefined) {
            this.memory[name] = this.body.filter(e => e.type == bodyPart).length;
        }
        return this.memory[name];
    } else {
        let name = bodyPart + "+";
        if (this[name] == undefined) {
            this[name] = this.body.filter(e => e.type == bodyPart).length;
        }
        return this[name];
    }
};

Creep.prototype.getUnBoostPartCnt = function (bodyPart) {
    return this.body.filter(e => e.type == bodyPart && !e.boost).length;
};


// Creep.prototype.getCarryAble=function (bodyPart) {
//     this.getPartCnt(CARRY)*50
// };



/**
 * 默认走到最后一个任务上
 * @param obj
 */
Creep.prototype.goTo = function (obj) {
    if (!obj) obj = this.lastTask();
    if (!obj) return;
    if (obj.pos)
        this.moveTo(obj.pos, { visualizePathStyle: { stroke: '#ff0374' } });
    else if (Number.isInteger(obj.x) && Number.isInteger(obj.y))
        this.moveTo(new RoomPosition(obj.x, obj.y, obj.roomName), { visualizePathStyle: { stroke: '#ff0374' } })
};


Creep.prototype.scouterToRoom = function () {
    const target = this.lastTask().roomName;
    const room = this.room;
    const needsIntel = !Memory.rooms[room.name]?.[StationSources.stationName];
    if (room.name === target) {
        if (needsIntel) ManagerRooms.refreshRoom(room);
        // 撤退探头到场：用当前视野确认 Invader 是否已完全消失；只有在已有
        // 撤退状态时才回写，避免普通侦察任务无端创建外矿撤退标记。
        if (global.StationSources && StationSources.outerRetreatState
            && StationSources.outerRetreatState(room.name)
            && StationSources.outerRetreatCheck) {
            StationSources.outerRetreatCheck(room);
        }
        return this.suicide();
    }
    if (needsIntel) return ManagerRooms.refreshRoom(room);
    return this.goTo(new RoomPosition(25, 25, target));
};

Creep.prototype.claimRoute = function () { return StrategyClaim.travelClaim(this); };

Creep.prototype.claimRoom = function () {
    let task = this.lastTask();
    let obj = task;
    let flagName = obj.id;
    if (!obj.roomName && !obj.pos) {
        obj = Game.flags[obj.id];
    }
    if (!this.pos.isNearTo(this.room.controller)) this.autoHeal(this);//this.hitsMax!=this.hits&&
    if (!obj) return;
    if (this.room.name == (obj.roomName || obj.pos.roomName)) {
        if (!this.room.my) {
            if (this.claimController(this.room.controller) != OK) {
                this.goTo(this.room.controller)
                if (this.room.controller.pos.isNearTo(this)) {
                    if (this.attackController(this.room.controller) == OK) {
                        if (this.ticksToLive > 350 && this.mainRoom()) {
                            this.popTask();
                            this.addTask([UtilsTask.taskData("recycleCreep")])
                        }
                        else {
                            this.suicide();
                        }
                    }
                    if (!this.memory.signed && this.signController(this.room.controller, "I want this room") == OK)
                        this.memory.signed = true
                }
            }
        } else if (this.room.my) {
            // 先看到控制器确实属于自己，再持久化建设配置。claimController 的
            // OK 仅表示意图已提交，不能在同一 tick 提前结束占领流程。
            let bootstrap = task.bootstrap;
            if (!bootstrap && flagName && flagName.startsWith("claimCrossShard_")) {
                let parts = flagName.split("_");
                bootstrap = { originShard: parts[1], spawnRoom: parts[2], path: StrategyClaimCrossShard.getPath() };
            }
            if (bootstrap) {
                if (!global.StrategyBuildCrossShard || !StrategyBuildCrossShard.start(this.room.name, bootstrap)) return;
                // 持久化援建配置：RCL<3 期间配置若丢失可据此恢复（持续援建到 RCL3）。
                this.room.memory.crossShardBootstrap = JSON.parse(JSON.stringify(bootstrap));
                this.notifyClaimDone(flagName, task.claimFlagShard || bootstrap.originShard);
            }
            this.popTask();
        }
    } else {
        this.goTo(obj)
    }
};

/**
 * 默认走到最后一个任务上
 * @param obj
 */
Creep.prototype.goToPop = function () {
    let obj = this.memory.tasks.last();
    let position = new RoomPosition(obj.x, obj.y, obj.roomName);
    if (this.pos.isEqualTo(position)) {
        this.popTask();
        this.execLastTask();
    }
    else this.goTo(position, { visualizePathStyle: { stroke: '#67ffed' } })
};
/**
 * 默认走到最后一个任务上
 * @param obj
 */
Creep.prototype.goToNearPop = function () {
    let obj = this.memory.tasks.last();
    let position = new RoomPosition(obj.x, obj.y, obj.roomName);
    if (this.pos.isNearTo(position)) {
        this.memory.dontPullMe = true;
        this.popTask();
        this.execLastTask();
    }
    // A cached route to a crowded source can keep swapping workers two
    // tiles away. Resolve the last few steps against actual occupancy.
    else if (this.memory.role==="worker" && this.memory.tasks.at(-2)?.taskName==="harvestEnergy"
        && this.room.name===obj.roomName && this.pos.inRangeTo(position,3) && this.originMoveTo) {
        if (!this.fatigue) this.originMoveTo(position,{range:1,maxRooms:1,ignoreCreeps:false,reusePath:0});
    }
    // `reusePath` 必须给：这个目标的坐标是静态结构（storage/terminal/powerSpawn），
    // 不给就会**每 tick 重新寻路**。实测 5 只 power creep 停在 goToNearPop 上时
    // 1.105 CPU/tick，加 reusePath:25 后 0.109（省 ~1.0 CPU，占预算 5%）。
    else this.moveTo(position, { reusePath: 25, visualizePathStyle: { stroke: '#67ffed' } })
};

Creep.prototype.storeEmpty = function () {
    return this.store.getUsedCapacity() == 0;
};

/**
 * 爬 除了能量还有别的资源 （空的也不算）
 * @return {boolean}
 */
Creep.prototype.storeContainsEnergyOtherResType = function () {
    let resLs = _.keys(this.store)
    if (resLs.length > 1) return true;
    if (resLs.length == 0) return false;
    return resLs[0] != RESOURCE_ENERGY
};


/**
 * 任务：UtilsTask.taskOutView(可空 id, roomName, x, y, "dismantleAtPos")
 * 拆掉指定坐标上的结构（打通路径用）。进房后拆该坐标 1 格内的第一个
 * 非己方可损结构；目标消失（拆完/被拆）即弹任务回家回收。
 */
Creep.prototype.dismantleAtPos = function () {
    let task = this.headTask();
    // 带 HEAL 部件的拆墙爬：自奶与拆墙是两类意图可同 tick 并行——
    // 在塔的射程内作业时，自奶是续航的关键（T3 tough 先减伤 + T3 heal 续）。
    if (this.hits < this.hitsMax && this.getActiveBodyparts(HEAL) > 0) this.heal(this);
    if (task.roomName != this.room.name) {
        this.moveTo(new RoomPosition(task.x, task.y, task.roomName), { range: 1 });
        return;
    }
    let goal = new RoomPosition(task.x, task.y, task.roomName);
    let target = goal.lookFor(LOOK_STRUCTURES)
        .filter(e => e.hits && !e.my && e.structureType != STRUCTURE_CONTROLLER).head();
    if (!target) {
        return this.popTask()
            .addTask([UtilsTask.taskData("recycleCreep")])
            .execLastTask();
    }
    if (this.dismantle(target) == ERR_NOT_IN_RANGE) {
        // 目标格被结构本体占着（不可走）：以它为终点的寻路会失败，
        // 爬原地站桩（实测 DIS2 在 14,48 卡 6+ tick 不动）。改走目标格
        // 旁边**可走**的相邻格里离自己最近的那格，到位后隔格拆。
        // 相邻格还要**排除已被其它爬占用的**：多只拆墙爬同点作业时，
        // 大家算出的"最近格"是同一格，后来者 moveTo 到被占格每 tick
        // 静默失败 → 站在 range 2 上看戏（实测 DIS1 卡 14,48）。
        let adj = goal.nearPos(1)
            .filter(p => p.walkable() && !p.lookFor(LOOK_CREEPS).length)
            .sort((a, b) => a.getRangeTo(this.pos) - b.getRangeTo(this.pos)).head();
        if (adj) this.moveTo(adj, { range: 0, reusePath: 10 });
        else this.moveTo(goal, { range: 1, reusePath: 10 });
    }
};

Creep.prototype.storeUsed = function () {
    // return _.sum(_.values(this.store)) ==  this.store.getCapacity(RESOURCE_ENERGY);
    return this.store.getUsedCapacity();
};
Creep.prototype.storeFull = function () {
    // return _.sum(_.values(this.store)) ==  this.store.getCapacity(RESOURCE_ENERGY);
    return this.store.getFreeCapacity(RESOURCE_ENERGY) <= 0;
};

Creep.prototype.freeCapacity = function () {
    // return _.sum(_.values(this.store)) ==  this.store.getCapacity(RESOURCE_ENERGY);
    return this.store.getFreeCapacity(RESOURCE_ENERGY);
};

Creep.prototype.mainRoom = function () {
    return Game.rooms[this.memory.roomName];
};


Creep.prototype.registerUsed = function () {
    let room = Game.rooms[this.memory["roomName"]]
    room.used = room.used || {}
    room.used[this.headTask().id] = true
};


Creep.prototype.pickupRes = function () {
    let target = this.lastTaskObj();
    if (!target) {
        this.popTask();
        return
    }
    let code = this.pickup(target);
    if (code == ERR_NOT_IN_RANGE) {
        this.moveTo(target)
    }
    else if (code != ERR_NOT_IN_RANGE) {
        this.popTask();
        this.execLastTask();
    }
};



/**
 * Task:
 * resType
 * resCount
 */
Creep.prototype.carryRes = function () {
    let task = this.lastTask();
    let obj = Game.getObjectById(task.id)
    if (!obj || !obj.store) {
        this.popTask();
        this.execLastTask();
        return;
    }
    if (obj.store[task.resType] == 0 || this.storeFull()) {
        this.popTask();
        this.execLastTask();
        return;
    }
    // Source-container carrier tasks should only start a trip with more than
    // a full creep load available. The strict comparison intentionally keeps
    // exactly-one-load energy as a keeper buffer.
    if (task.requireFullLoad && this.storeEmpty()
        && obj.store[task.resType] <= this.store.getCapacity(task.resType)) {
        // 容器能量不够装满我：hive 缺能时改从 storage 取，避免 carrier 空转
        // 等一个永远够不着的容器任务（大 carrier 挂机根因）
        if (this.room && StationHive.HiveNeedToFill(this.room)) {
            let storageTasks = StationCarry.generatorCarryStorageEnergyTask(this.room);
            if (storageTasks.length) {
                this.popTask();
                this.addTask(storageTasks);
                this.execLastTask();
                return;
            }
        }
        this.popTask();
        this.execLastTask();
        return;
    }
    if (task.resType == undefined) throw new Error("resType no found:" + task)
    // Validate the source before routing, then stop after issuing movement.
    // Calling withdraw while out of range only returns ERR_NOT_IN_RANGE; the
    // old fall-through repeated that no-op for every travel tick.
    if (!this.pos.isNearTo(obj)) {
        this.moveTo(obj, { reusePath: 20, visualizePathStyle: { stroke: '#67ffed' } });
        return;
    }
    if (this._move_res_active) return;
    this._move_res_active = true

    // `Math.min(undefined)` is NaN. When resCount is absent, withdraw as much
    // as possible instead of passing a NaN amount to the engine (which no-ops
    // and leaves the carrier stuck re-attempting the same task every tick).
    let code = this.withdraw(obj, task.resType, task.resCount ? Math.min(obj.store[task.resType] || 0, this.store.getFreeCapacity(task.resType), task.resCount) : undefined);
    // if(code==ERR_NOT_IN_RANGE){
    //  this.moveTo(task,{visualizePathStyle: {stroke: '#67ffed'}})
    // }
    if (code == OK) {
        this._move_res_active_OK = true
        let number = Math.min(Math.min(Math.max(this.store.getFreeCapacity(task.resType), 0), task.resCount ? task.resCount : 1e5), obj.store[task.resType])
        this.store[task.resType] = (this.store[task.resType] || 0) + number
        obj.store[task.resType] -= number
        this.popTask();
        this.execLastTask();
    } else if (code == ERR_NOT_ENOUGH_RESOURCES) {
        this.popTask();
    }

}

/**
 * Task:
 * resType 资源类型
 * resCount 资源数量
 * fromStorage 如果空了，往storage拿，默认true
 */
Creep.prototype.carryEnergyAuto = function () {
    // carrier 空手自寻能量：terminal 超出 5 万储备的能量优先搬到 storage/hive，
    // 再源容器（能量够装满我），最后 storage。不派容器任务。
    if (this.store[RESOURCE_ENERGY] > 0) {
        this.popTask();
        this.execLastTask();
        return;
    }
    // A degenerate carrier with no energy capacity cannot make progress. Do
    // not leave its auto-haul task alive to rescan the same sources forever.
    let load = this.store.getFreeCapacity(RESOURCE_ENERGY);
    if (load <= 0) {
        this.popTask();
        this.execLastTask();
        return;
    }
    let room = this.room;
    if (!room) { this.popTask(); this.execLastTask(); return; }
    room.used = room.used || {};
    let task = this.lastTask();
    let target = task.sourceId && Game.getObjectById(task.sourceId);
    // hive 缺能时（allowStorage）允许从 terminal 取到 0，否则保留 5 万市场储备。
    let terminalReserve = task.allowStorage ? 0 : 50000;
    let reserve = task.sourceType == "terminal" ? terminalReserve : task.sourceType == "storage" ? 2000 : 0;
    if (!target || !target.store || target.store[RESOURCE_ENERGY] <= reserve || room.used[target.id]) {
        delete task.sourceId;
        delete task.sourceType;
        let candidates = [];
        if (room.terminal && room.terminal.store[RESOURCE_ENERGY] > terminalReserve && !room.used[room.terminal.id]) {
            candidates.push({object:room.terminal, available:room.terminal.store[RESOURCE_ENERGY] - terminalReserve, type:"terminal"});
        }
        // 房级 tick 缓存：源容器原始库存（与预约无关）。原来每只空车每 tick 对每个
        // 源重做 getObjectById + 建数组，同房 5-10 只车做完全相同的扫描（P2-5）。
        // 引擎 store 同 tick 内不变（见下方 withdraw 注释），每 tick 读一次与每爬
        // 读逐例等价；各车仍按自己的 room.used / terminalReserve 过滤并排序，
        // 选择结果不变。缓存对象只读共享，排序发生在每车自己的新数组上。
        let scan = room._carryAutoScan;
        if (!scan || scan.tick !== Game.time) {
            let containers = [];
            if (room.memory[StationSources.stationName]) {
                _.values(room.memory[StationSources.stationName]).forEach(data => {
                    let container = data && Game.getObjectById(data.container);
                    if (container) {
                        containers.push({object:container, available:container.store[RESOURCE_ENERGY] || 0, type:"container"});
                    }
                });
            }
            scan = room._carryAutoScan = { tick: Game.time, containers: containers };
        }
        scan.containers.forEach(item => {
            if (!room.used[item.object.id]) candidates.push(item);
        });
        candidates.sort((a, b) => b.available - a.available);
        // Source containers retain one full carrier load as keeper buffer;
        // terminal excess may be drained partially down to its reserve.
        let selected = candidates.find(item => item.type == "terminal" ? item.available > 0 : item.available > load);
        if (!selected && task.allowStorage && room.storage && room.storage.store[RESOURCE_ENERGY] > 2000) {
            selected = {object:room.storage, available:room.storage.store[RESOURCE_ENERGY] - 2000, type:"storage"};
        }
        // A depleted hive can consume every free carrier before the normal
        // link shuttle runs. Drain the central link first, then accept a
        // partial source load for critical refills only.
        if (!selected && room.my && room.storage && !room.storage.store[RESOURCE_ENERGY]
            && !(room.terminal?.store[RESOURCE_ENERGY] > 0) && !room._siege) {
            const parent = this.memory.tasks.at(-2);
            const tower = parent?.taskName === "fillRes" && parent.resType === RESOURCE_ENERGY
                && Game.getObjectById(parent.id)?.structureType === STRUCTURE_TOWER;
            if (tower || parent?.taskName === "fillHive") {
                const id = room.memory.stationCarry?.link;
                const link = id && !room.used[id] && Game.getObjectById(id);
                if (link?.store?.[RESOURCE_ENERGY] > 0)
                    selected = {object:link, available:link.store[RESOURCE_ENERGY], type:"link"};
                else selected = candidates.find(item => item.type === "container" && item.available >= Math.min(load, 200));
            }
        }
        if (!selected || selected.available <= 0) return this.popTask().execLastTask();
        target = selected.object;
        task.sourceId = target.id;
        task.sourceType = selected.type;
        reserve = selected.type == "terminal" ? terminalReserve : selected.type == "storage" ? 2000 : 0;
    }
    room.used[target.id] = true;
    if (!this.pos.isNearTo(target)) {
        this.moveTo(target, { reusePath: 10, visualizePathStyle: { stroke: '#67ffed' } });
        return;
    }
    let amount = Math.min(target.store[RESOURCE_ENERGY] - reserve, load);
    if (amount <= 0 || this.withdraw(target, RESOURCE_ENERGY, amount) != OK) {
        delete task.sourceId;
        delete task.sourceType;
        return;
    }
    // Game objects keep their start-of-tick Store values until the next tick.
    // Do not execute the fill task immediately: it would still see this creep
    // as empty and discard valid work. The next tick observes the withdrawal.
    this.popTask();
};

Creep.prototype.fillRes = function () {
    let task = this.lastTask();
    if (task.resType == undefined) throw new Error("resType no found:" + task)
    let obj = this.lastTaskObj();

    // A pre-upgrade outer-hauler stack can already be on its old Link
    // fillRes leaf. Keep the load and migrate the leaf to home Storage;
    // ordinary in-room Link tasks are deliberately unaffected.
    if (this.memory?.role === "outerHarvestEnergyCarrier" && task.resType === RESOURCE_ENERGY
        && (!obj || obj.structureType === STRUCTURE_LINK)) {
        const home = this.mainRoom();
        if (obj || task.roomName === home?.name) {
            const storage = home?.storage;
            if (!storage) return;
            obj = storage;
            Object.assign(task, {id: storage.id, roomName: storage.pos.roomName, x: storage.pos.x, y: storage.pos.y});
        }
    }

    if (this[task.id]) return this.popTask();
    if (!obj) {
        this[task.id] = true;
        if (this.room.name == task.roomName) return this.popTask().execLastTask();
        else return;
    }
    // if((!this._move_res_active_OK)&&this.storeEmpty()&&this.room.my&&this.room.storage&&obj&&this.room.storage.id!=obj.id&&this.room.storage.store[task.resType]>=(task.resCount||this.store.getFreeCapacity(RESOURCE_ENERGY))&&task.fromStorage!==false){ // 如果满了,找自己的箱子拿东西
    //     this.addTask([UtilsTask.task(this.room.storage, "carryRes", undefined, {resType: task.resType,resCount:task.resCount})])
    //     this.execLastTask();
    //     return ;
    // }
    let carryAbleCnt = task.resCount || this.store.getFreeCapacity(RESOURCE_ENERGY);
    if ((!this._move_res_active_OK) && this.storeEmpty() && this.room.my && this.room.storage && obj && !StationCarry.isRoomMassStore(this.room, obj) && StationCarry.roomMassStoreCnt(this.room, task.resType) >= carryAbleCnt && task.fromStorage !== false) { // 如果满了,找自己的箱子拿东西
        let tasks = StationCarry.generatorMassStoreCarry(this.room, task.resType, carryAbleCnt)
        // log(this.room.name,task.resType,StationCarry.roomMassStoreCnt(this.room,task.resType),tasks.length)
        if (tasks.length) this.addTask(tasks).execLastTask();
        else this.popTask().execLastTask();
        return;
    }
    let objFreeCapacity = obj.store.getFreeCapacity(task.resType);
    if (obj && objFreeCapacity <= 0 || this.store[task.resType] == 0) {
        this[task.id] = true;
        // log(obj.pos.roomName)
        this.popTask().execLastTask();
        return;
    }

    if (this.room.name != task.roomName || !this.pos.isNearTo(obj)) {
        const delivery = task.resType === RESOURCE_ENERGY && this.room.name === task.roomName
            && typeof StationUpgrade !== "undefined" && StationUpgrade.getDeliveryPosition?.(this.room,obj);
        if (delivery) this.moveTo(delivery, {range:0,reusePath:20,visualizePathStyle:{stroke:'#67ffed'}});
        else this.moveTo(obj, { reusePath: 20, visualizePathStyle: { stroke: '#67ffed' } });
        this._move_res_active = true
    }
    if (this._move_res_active) return;
    if (this.room.name == task.roomName && this.pos.isNearTo(obj)) {
        let number = Math.min(this.store[task.resType], task.resCount ? task.resCount : 100000);
        number = Math.min(objFreeCapacity, number);
        let code = this.transfer(obj, task.resType, number);
        if (code == OK && task.resCount > number && objFreeCapacity != number) {
            this._move_res_active = true
            task.resCount -= number;
            this.store[task.resType] -= number
            obj.store[task.resType] = (obj.store[task.resType] || 0) + number
            return this.execLastTask();
        }
        if (code == OK) {
            this._move_res_active = true
            this.store[task.resType] -= number
            obj.store[task.resType] = (obj.store[task.resType] || 0) + number
            return this.popTask().execLastTask();
        }
    }
}

Creep.prototype.buildConst = function () {
    let obj = this.lastTaskObj();
    if (obj && global.StationWork?.deferredSite?.(this.room,obj)) return this.popTask();
    // Drop completed sites before recoveryRepair can keep a stale build task alive.
    if (!obj) return this.popTask().execLastTask();
    if (this.room.memory?.deferNukeRebuild && global.StationWork?.inNukeBlast?.(this.room,obj.pos))
        return this.popTask();
    if (this.memory?.role==="worker" && this.room?.name===this.memory.roomName
        && this.room?.memory?.safeRecovery && global.StationWork?.recoveryRepair?.(this)) return;
    // Priorities can change after the task was queued. Keep the old site
    // intact and replace only the current local construction task.
    if (this.memory?.role==="worker" && obj.pos?.roomName===this.room?.name) {
        const preferred=global.StationWork?.recoverySite?.(this.room);
        if (preferred && preferred.id!==obj.id) {
            this.popTask().addTask(UtilsTask.task(preferred,"buildConst","registerStationBuild"));
            obj=preferred;
        }
    }
    let completesRampart = obj.structureType == STRUCTURE_RAMPART
        && obj.progress + this.getActiveBodyparts(WORK) * BUILD_POWER >= obj.progressTotal;
    let code = this.build(obj);
    if (code == ERR_NOT_IN_RANGE) {
        // 寻路忽略 creep：移动优化器默认 ignoreCreeps=true，这里显式写 false
        // 会让 builder 一撞到爬就重新寻路（撞一次算一次 PathFinder），既费 CPU
        // 又让爬在原地抖动 —— 外矿那种单格宽单行道上一堵就是一大片。
        this.moveTo(obj, { reusePath: 20, visualizePathStyle: { stroke: '#00f3ff' }, range: 3 });
    }
    if (completesRampart && code == OK) {
        // 新 rampart 建成时只有 1 hits。不要把 builder 释放给普通升级任务：
        // 下一 tick 继续对同一格 repair，避免它在维护扫描前就自然消失。
        this.popTask();
        this.addTask(UtilsTask.taskOutView(undefined, obj.pos.roomName, obj.pos.x, obj.pos.y,
            "repairFreshRampart", undefined, { expire: Game.time + 3 }));
        return this.execLastTask();
    }
    if (this.storeEmpty()) {
        this.popTask()
        this.execLastTask()
    }
}

Creep.prototype.repairFreshRampart = function () {
    let task = this.lastTask();
    let room = Game.rooms[task.roomName];
    let rampart = room && room.lookForAt(LOOK_STRUCTURES, task.x, task.y)
        .find(e => e.structureType == STRUCTURE_RAMPART && e.my);
    // Structure intent becomes visible next tick. Keep this targeted task for
    // a short grace period, then yield normally if construction was cancelled.
    if (!rampart) {
        if (Game.time <= task.expire) return;
        return this.popTask().execLastTask();
    }
    if (this.store[RESOURCE_ENERGY] == 0) return this.popTask().execLastTask();
    let code = this.repair(rampart);
    if (code == ERR_NOT_IN_RANGE) this.moveTo(rampart, { range: 3, reusePath: 10 });
    // 新 rampart 必须优先吃完 builder 已携带的能量。若只 repair 一次就
    // 回到升级/搬运任务，低等级 rampart 会长期停在极低 hits，甚至衰减消失。
    // 同一任务会在后续 tick 继续 repair，直到能量用尽或目标已满。
    if (rampart.hits >= rampart.hitsMax) this.popTask().execLastTask();
}

Creep.prototype.fillAllTask = function () {
    let lastTaskObj = this.lastTaskObj();
    if (lastTaskObj && this.store.getResTypeList().length
        && (lastTaskObj.structureType != STRUCTURE_STORAGE || lastTaskObj.store.getFreeCapacity(RESOURCE_ENERGY) > 0)) {// 如果是storage 并且满了就不填充了
        this.fillAll(lastTaskObj)
    } else {
        this.popTask().execLastTask();
    }
}


Creep.prototype.fillAllMainRoomStorage = function () {
    let storage = this.mainRoom().storage;
    if (storage && storage.store.getFreeCapacity() > 0) {
        this.fillAll(storage)
    } else {
        let terminal = this.mainRoom().terminal;
        if (terminal && terminal.store.getFreeCapacity() > 0)
            this.fillAll(terminal)
    }
}

Creep.prototype.fillAll = function (target) {
    let tasks = _.keys(this.store).map(e =>
        UtilsTask.task(target, "fillRes", undefined, {
            resType: e
        })
    );
    if (tasks.length && target.store.getFreeCapacity(tasks.last().resType) > 0) {
        this.addTask(tasks)
        this.execLastTask();
    }
}



Creep.prototype.carryAllTask = function () {
    let lastTaskObj = this.lastTaskObj();
    if (lastTaskObj && lastTaskObj.store.getResTypeList().length && !this.storeFull()) {
        this.carryAll(lastTaskObj, this.lastTask().regFun)
        this.execLastTask();
    } else {
        this.popTask().execLastTask();
    }
}

Creep.prototype.carryAll = function (target, register = "registerStationCarryDrop") {
    if (target)
        this.addTask(_.keys(target.store).sort((a, b) => RES_PRIORITY_MAP[a] - RES_PRIORITY_MAP[b]).map(e =>
            UtilsTask.task(target, "carryRes", register, {
                resType: e
            })
        ))
}

Creep.prototype.suicideTask = function () {
    this.addTask([UtilsTask.taskData("suicide")])
}

Creep.prototype.needUnBoost = function () {
    return this.body.filter(e => e.boost).length
}

Creep.prototype.recycleCreep = function () {
    let task = this.headTask();
    // if(!this.mainRoom())this.suicide()
    if (this.mainRoom().name != this.room.name) {
        let home = this.mainRoom();
        let homeSpawn = home.spawn && typeof home.spawn.head === "function" ? home.spawn.head() : null;
        this.goTo(homeSpawn || home.storage || home.controller);
    } else {
        // directRecycle（如 20RA(XKHO2) SK Invader 专项防守）：
        // TTL >= 500 时直接 spawn.recycleCreep 按比例退矿+能量且 0 lab 冷却，
        // 避免单座 lab 被 5,700t unboost 冷却锁死（仅 TTL < 500 才考虑 unboost）。
        const unboostMaxTtl = this.memory.directRecycle ? 500 : 700;
        if (this.needUnBoost() && this.ticksToLive < unboostMaxTtl) {
            let taskUnboost = StationLab.generatorUnboostTask(this.mainRoom());
            if (taskUnboost.length) return this.addTask(taskUnboost).execLastTask();
        }
        let spawn = Game.getObjectById(task.id);
        if (!spawn || spawn.structureType != STRUCTURE_SPAWN) {
            spawn = this.mainRoom().spawn.head()
            if (spawn) task.id = spawn.id
        }
        if (spawn) {
            this.say("recycle")
            if (!this.pos.isNearTo(spawn)) {
                this.moveTo(spawn)
            } else {
                spawn.recycleCreep(this)
            }
        }
    }
};


if (!Creep.prototype.$heal) {
    Creep.prototype.$heal = Creep.prototype.heal;
    Creep.prototype.heal = function (creep) {
        let code = this.$heal(creep);
        if (code == OK && creep.id != this.id) this.memory.healLastId = creep.id
        return code
    };
}
/**
 * 自动治疗上一个治疗的爬
 */
Creep.prototype.autoHeal = function () {
    // 如果两个人都血量满了，且没 （有防御塔，或者 范围内有敌方单位） 不消耗cpu了
    let lastHealCreep = Game.getObjectById(this.memory.healLastId)
    if ((this.hits == this.hitsMax && (!lastHealCreep || lastHealCreep.hitsMax == lastHealCreep.hits)) && // 两个都满血
        (
            !this.pos.findInRange(FIND_HOSTILE_CREEPS, 4).length && // 附近没敌人
            (this.room.my || !this.room.find(FIND_STRUCTURES, { filter: e => e.structureType == STRUCTURE_TOWER }).length) // 没防御塔（除了自己房间
        )
    ) return;
    if (this.pos.isNearTo(lastHealCreep) && lastHealCreep.getRealDamage() >= this.getRealDamage()) {
        this.heal(lastHealCreep);
    } else this.heal(this)
}

/** 基础攻击力 */
const BODY_POWER = { [WORK]: DISMANTLE_POWER, [RANGED_ATTACK]: RANGED_ATTACK_POWER, [ATTACK]: ATTACK_POWER, [HEAL]: HEAL_POWER }
/**
 * Boost 倍率表：**化合物名 → 倍率**。
 *
 * ⚠️ 引擎真实结构是 `BOOSTS[部件][化合物] = {动作: 倍率}` —— **化合物在第二层、
 * 动作在第三层**（实测 shard3：BOOSTS.work.UO = {harvest:3}、BOOSTS.tough.XGHO2 =
 * {damage:0.3}）。旧注释写成了 [部件][动作][化合物]，按那个顺序遍历建出来的表
 * 键是**动作名**（harvest/build/…），而所有消费端都拿 `part.boost`（化合物名，
 * 'XUHO2' 等）查询 ⇒ 永远 undefined ⇒ 强化爬伤害/承伤估算全是 NaN
 * （da232e1 想修的正是它，但 fixture 也用了相反层级，测试通过、线上没修到）。
 *
 * 实测（2026-11-03，shard3）：同一化合物跨动作的倍率完全一致（30 个化合物零冲突：
 * UO:3、XLH2O:1.8、XGHO2:0.3…），所以按化合物建平面表是安全的。
 */
const BOOST_POWER = {};
_.keys(BOOSTS).forEach(part => _.keys(BOOSTS[part]).forEach(compound => {
    BOOST_POWER[compound] = _.values(BOOSTS[part][compound]).head() || 1;
}));


/**
 * 获得受到伤害后下一tick剩下的血量
 * @param damage 伤害
 * @return {number} 生命值
 */
Creep.prototype.getHitsNextTick = function (damage) {
    let healthy = this.hits;
    for (const item of this.body) {
        if (item.hits > 0) {
            let damageCarry = (item.type == TOUGH && item.boost) ?
                item.hits / BOOST_POWER[item.boost] : item.hits;
            damage -= damageCarry;
            healthy -= damageCarry - (damage < 0 ? damage : 0);
            if (damage <= 0) break;
        }
    }
    return healthy
}

/**
 * 获取当前爬真实受到的伤害
 * @param dis 距离
 */
Creep.prototype.getRealDamage = function () {
    if (this._realDamage) return this._realDamage
    if (this.hits < this.hitsMax) {
        let getRealHealNumber = 0;
        for (const item of this.body) {
            if (item.hits < 100) {
                if (item.type == TOUGH && item.boost) {
                    const toughBoostType = { 'GO': 0.7, 'GHO2': 0.5, 'XGHO2': 0.3 }
                    getRealHealNumber += ((100 - item.hits) / toughBoostType[item.boost]);
                } else {
                    getRealHealNumber += 100 - item.hits;
                }
            }
        }
        return this._realDamage = getRealHealNumber
    }
    return 0
}

/**
 * 计算一个creep的范围伤害
 * @param bodyType {ATTACK|RANGED_ATTACK|WORK|HEAL}  只能这三种，并且默认远程是
 * @param {number} dis 距离
 * @param {boolean} massAttack 计不计算威胁值（攻击范围之外的creep），默认为false
 * @param {boolean} checkHits 是否检测计算creep的生命值起作用的部分，默认为 true
 */
Creep.prototype.possiblePartTypeDamage = function (bodyType, dis = 1, massAttack = false, checkHits = false) {
    let power = BODY_POWER[bodyType];
    if (massAttack && dis > 1 && dis <= 3 && bodyType == RANGED_ATTACK) power = dis == 2 ? 4 : 1 // mass 10:4:1
    else if (massAttack && dis > 1 && dis <= 3 && bodyType == HEAL) power = RANGED_HEAL_POWER;
    else if (dis > 1 && bodyType != RANGED_ATTACK) power = 0; //近战没效果
    else if (dis > 3) power = 0;

    /** 如果要确认生命值 每次调用都要重新算 这里没缓存 */
    if (checkHits) return power * _.sum(this.body, part => part.type == bodyType && (part.hits || !checkHits) ? (part.boost ? BOOST_POWER[part.boost] : 1) : 0);
    return power * _.sum(this.body, part => part.type == bodyType && (part.boost ? BOOST_POWER[part.boost] : 1))
}
Creep.prototype.possibleRangeDamage = function (dis = 1, massAttack = false, checkHits = false) {
    return this.possiblePartTypeDamage(RANGED_ATTACK, dis, massAttack, checkHits);
}
Creep.prototype.possibleAttackDamage = function (dis = 1, checkHits = false) {
    return this.possiblePartTypeDamage(ATTACK, dis, false, checkHits);
}
Creep.prototype.possibleWorkDamage = function (dis = 1, checkHits = false) {
    return this.possiblePartTypeDamage(WORK, dis, false, checkHits);
}

/**
 * checkHits 这里 的 hits 如果填数值默认是计算血量剩下多少治疗多少
 * @param {number} dis 距离
 * @param {boolean} rangeHeal 是否 范围治疗 默认开启计算
 * @param {number|boolean} checkHits 是否根据血量进行计算 填数字按填数生命值计算
 */
Creep.prototype.possibleHealDamage = function (dis = 1, rangeHeal = true, checkHits = false) {
    if (checkHits > 0 && checkHits !== true) { // 进入虚拟血量环节
        let power = dis > 3 ? 0 : HEAL_POWER
        if (dis > 1 && !rangeHeal) power = 0;
        if (rangeHeal && dis > 1 && dis <= 3) power = RANGED_HEAL_POWER;
        checkHits = Math.ceil(checkHits / 100)
        return power * _.sum(this.body.take(50).reverse().take(checkHits), part => part.type == HEAL && (part.boost ? BOOST_POWER[part.boost] : 1));
    }
    return this.possiblePartTypeDamage(HEAL, dis, rangeHeal, checkHits);
}

/**
 * 计算一个creep的总伤害
 * @param {number} dis 距离
 * @param usedWork 默认拆墙用work 如果有work才会计算 否则不计算
 * @param {boolean} massAttack 计不计算威胁值（攻击范围之外的creep），默认为false
 * @param {boolean} checkHits 是否检测计算creep的生命值起作用的部分，默认为 false
 */
Creep.prototype.possibleDamage = function (usedWork = true, dis = 1, massAttack = false, checkHits = false) {
    let work = usedWork ? this.possibleWorkDamage(dis, checkHits) : 0;// 使用了work
    let atk = work ? 0 : this.possibleAttackDamage(dis, checkHits);// 如果用了work 就没办法用attack了
    return this.possibleRangeDamage(dis, massAttack, checkHits) + work + atk;
}


/**
 * 计算一个 奶的时候最多能承受多少伤害, 在当前治疗下，相当于要多少伤害才能破盾
 * 换句话说，就是 给奶量，需要多少返回需要多少伤害能打穿
 * @param {number} healDamage 治疗量
 * @param {boolean} checkHits 是否检测计算creep的生命值起作用的部分，默认为 false
 */

Creep.prototype.possibleHealHoldRealDamage = function (healDamage, checkHits = false) {
    if (healDamage <= 0) return 0;
    let bodyHits = this.body.map(e => [e.type != TOUGH ? (checkHits ? e.hits : 100) : (checkHits ? e.hits : 100) / (BOOST_POWER[e.boost] || 1), checkHits ? e.hits : 100, e])
    let ToughDamageMax = 0
    let DamageNow = 0
    let hitsNow = 0
    let lastIndex = 0
    for (let i = 0; i < this.body.length; i++) {
        let e = bodyHits[i]
        let damageAble = e[0]
        let hits = e[1]
        let part = e[2]
        // 左边还是右边
        let selectIndex = part.type == TOUGH && (BOOST_POWER[part.boost] || 1) > (BOOST_POWER[bodyHits[lastIndex][2].boost] || 1) ? i : lastIndex// 哪边减伤多选哪边
        ToughDamageMax = Math.max(ToughDamageMax, DamageNow + bodyHits[selectIndex][0])
        // 加上右边的part
        hitsNow += hits
        DamageNow += damageAble
        // 减去左边的part
        while (healDamage <= hitsNow) {
            DamageNow -= bodyHits[lastIndex][0]
            hitsNow -= bodyHits[lastIndex][1]
            lastIndex += 1
        }
    }
    return ToughDamageMax;
}

/**
 * 受到伤害时需要多少奶量（奶满的数量）
 * @param {number} damage 受到的伤害
 * @param {boolean||number} checkHits 是否检测计算creep的生命值起作用的部分，默认为 false
 */
Creep.prototype.possibleDamageHeedRealHeal = function (damage, checkHits = false) {
    const toughBoostType = { 'GO': 0.7, 'GHO2': 0.5, 'XGHO2': 0.3 }
    let needHeal = 0;
    let arr = null;
    if (checkHits && checkHits !== true) {
        arr = []
        for (let i = 0; i < this.body.length; i += 1) {
            if (checkHits > 100) {
                arr.push(100)
                checkHits -= 100
            } else if (checkHits > 0) {
                arr.push(checkHits)
            } else {
                arr.push(0)
            }
        }
        arr.reverse()
    }

    for (let i = 0; i < this.body.length; i += 1) {
        let item = this.body[i]
        let boost = item.type == TOUGH && item.boost ? toughBoostType[item.boost] : 1
        let currentHits = (checkHits === false ? 100 : (arr ? arr[i] : item.hits)) / boost;
        if (damage > currentHits) {
            damage -= currentHits;
            needHeal += 100
        } else if (damage > 0) {
            needHeal += damage * boost
            break;
        }
    }
    return needHeal;
}


/**
 * 计算一个 一体机可以承受的伤害
 * @param {number} checkHits 是否检测计算creep的生命值起作用的部分，默认为 true
 */
Creep.prototype.possibleHealWithToughDamage = function (checkHits = false) {
    let healHits = this.possibleHealDamage(1, false, checkHits)
    return this.possibleHealHoldRealDamage(healHits, checkHits)

}


Creep.prototype.moveOuterBorder = function (nearPosOrObject, retry) {
    if (nearPosOrObject && nearPosOrObject.pos) nearPosOrObject = nearPosOrObject.pos
    if (this.pos.isBorder()) {
        let targetPos = this.pos.nearPos(1).find(e => e.walkable(true) && (!nearPosOrObject || nearPosOrObject.isNearTo(e)))
        if (targetPos) this.moveTo(targetPos)
        else if (retry) {
            targetPos = this.pos.nearPos(1).find(e => e.walkable(true))
            this.moveTo(targetPos)
        }

    }
}


Creep.prototype.fillPowerSpawnContinuous = function () {
    if (!this.memory.sleeped) {
        this.memory.sleeped = true;
        this.goTo(this.mainRoom().storage);
        return;
    }
    let tasks = StationCarry.generatorFillPowerSpawnTask(this.mainRoom(), true);
    this.memory.sleeped = false
    if (tasks.length) {
        this.addTask(tasks).execLastTask();
    } else {
        this.popTask().execLastTask();
    }
}

Creep.prototype.posWalkAble = function (pos, withCreep = false) {
    return pos.walkable(withCreep, this.owner.username)
}

/**
 * 计算多少步走到目标范围
 * 用于数据量小的时候的特殊优化(同一tick有缓存)，每次调用大概0.1cpu不到
 * 适用于10步以内的范围
 *
 * Game.creeps["0x5D88BA1C"].touchAbleNTickInRange(new RoomPosition(46, 46,"E3S2"),150,5)
 * _.values(Game.creeps).forEach(e=>e.touchAbleNTickInRange(new RoomPosition(20, 24,"E3S2"),100,2,5))
 * @param objOrPos 目标位置
 * @param tick 多少步走到
 * @param range
 * @param plainCost 疲劳，走几步停几步
 * @return (RoomPosition|number)[位置,距离]
 */
Creep.prototype.touchAbleNTickInRange = function (objOrPos, tick, range = 1, plainCost = 1) {
    if (objOrPos.pos) objOrPos = objOrPos.pos
    if (tick > 100) throw new Error("range is too high (max:100) : " + range)// 性能限制
    if (tick == 0) return this.pos.inRangeTo(objOrPos, range)
    let username = this.owner.username
    let gol = { pos: objOrPos, range: range };
    let pathData = PathFinder.search(this.pos, [gol], {
        maxCost: tick,
        plainCost: plainCost,
        swampCost: plainCost * 5,
        heuristicWeight: 1.2,
        roomCallback: function (roomName) {
            if (!Game.rooms[roomName]) return emptyCostMatrix
            if (!Game._username_CostMatrix) Game._username_CostMatrix = {}
            if (!Game._username_CostMatrix[username + roomName]) {
                let cm = new PathFinder.CostMatrix()
                let structures = Game.rooms[roomName].find(FIND_STRUCTURES)
                structures.filter(e => e.structureType == STRUCTURE_ROAD).forEach(struct => { cm.set(struct.pos.x, struct.pos.y, 1) })
                structures.filter(e => e.structureType != STRUCTURE_ROAD).forEach(struct => {
                    if (struct.structureType !== STRUCTURE_CONTAINER && struct.structureType !== STRUCTURE_ROAD &&
                        (struct.structureType !== STRUCTURE_RAMPART ||
                            (username != struct.owner.username || struct.isPublic)))
                        cm.set(struct.pos.x, struct.pos.y, 255)
                })
                Game._username_CostMatrix[username + roomName] = cm
            }
            return Game._username_CostMatrix[username + roomName]
        }
    })
    return !pathData.incomplete
}
