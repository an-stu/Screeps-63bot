
// let LOCAL_SHARD_NAME_SHARD_HASH = Utils.rnd(Utils.rnd(Utils.hashCode(Game.shard.name)))+1008611
let processName = function () {
    return randomId()
}


// Creep.prototype.registerStationHive=function () {
//     let room = Game.rooms[this.memory["roomName"]];
//     // if(room&&room[""])
// };

Creep.prototype.registerStationHiveCarryInRoom = function () {
    let room = Game.rooms[this.memory["roomName"]]
    room.hiveEnergySending = room.hiveEnergySending || 0
    room.hiveEnergySending += this.memory.tasks.length > 2 ? this.store.getCapacity(RESOURCE_ENERGY) : this.store[RESOURCE_ENERGY]

    if (this.memory.tasks.length >= 2) {
        let id = this.memory.tasks[1].id
        room.hiveEnergySendingUsed = room.hiveEnergySendingUsed || {}
        room.hiveEnergySendingUsed[id] = true
    }
};

Creep.prototype.fillHive = function () {
    if (this.store[RESOURCE_ENERGY] == 0) {
        // 空载不能直接弹任务走人：fillHive 是 extension/spawn 补给链的**分发环节**，
        // 装货环节（carryRes）一旦先弹掉，这里一 pop 整条链就断头 —— carrier 空转
        // 在 storage 边上，extension 56/60 空、3 个 spawn 0 能量，storage 里 29 万
        // 能量出不了门，全服的 spawn 请求（防守接替、矿物链）跟着饿死。
        // 有 storage 就先装货再回来继续分发；storage 真没能量才放弃。
        if (!this.room.storage || this.room.storage.store[RESOURCE_ENERGY] == 0) {
            return this.popTask();
        }
        // 零 CARRY 容量的爬（纯 MOVE 侦察爬 / 纯 WORK 爬）搬不了能量：给它加
        // carryRes 会在那边被 `storeFull()`（0 容量恒真）立刻弹回来，两边互相
        // execLastTask 直到 `RangeError: Maximum call stack size exceeded`
        // （实测线上 37 次、CPU 均 32.96、桶从 3280 掉到 73）。直接放弃这条链。
        if (this.store.getCapacity(RESOURCE_ENERGY) == 0) return this.popTask();
        this.addTask(UtilsTask.task(this.room.storage, "carryRes", undefined, { resType: RESOURCE_ENERGY }));
        return this.execLastTask();
    }
    let room = Game.rooms[this.memory.roomName];
    if (!room || this.pos.roomName !== room.name) return this.popTask();
    room.hiveEnergySendingUsed = room.hiveEnergySendingUsed || {};
    // 房间缓存只放缺能建筑；一次循环过滤预约并比较同房 Chebyshev 距离，
    // 保持原有的距离和同距顺序，实际移动仍交给 fillRes。
    if (!room._hiveTargetsCache) {
        room._hiveTargetsCache = room.spawn.concat(room.extension).filter(e => e.store.getFreeCapacity(RESOURCE_ENERGY) > 0);
    }
    let { x, y } = this.pos;
    let target, closestRange = Infinity;
    for (let candidate of room._hiveTargetsCache) {
        if (room.hiveEnergySendingUsed[candidate.id]) continue;
        let pos = candidate.pos;
        let range = Math.max(Math.abs(pos.x - x), Math.abs(pos.y - y));
        if (range < closestRange) {
            target = candidate;
            closestRange = range;
        }
    }
    if (target) {
        room.hiveEnergySendingUsed[target.id] = true
        this.addTask(UtilsTask.task(target, "fillRes", undefined, { resType: RESOURCE_ENERGY }))
        this.execLastTask()
    }
    else {
        this.popTask();
    }
};


let pro = {
    stationName: "stationHive",
    // _name_hash:Game.time*100+Math.ceil(Math.random()*100),
    _time: 0,
    generatorFillHiveTask(room, creep) {
        // todo 分配 需要fill的能量
        room.hiveEnergySending = (room.hiveEnergySending || 0) + (creep.store[RESOURCE_ENERGY] > 0 ? creep.store[RESOURCE_ENERGY] : creep.store.getFreeCapacity(RESOURCE_ENERGY))
        return UtilsTask.task(creep, "fillHive", "registerStationHiveCarryInRoom", { resType: RESOURCE_ENERGY })

    },
    HiveNeedToFill(room) {
        // room.hiveEnergySending 是当 tick 房间对象上的预约量，可能尚未初始化。
        // 缺省按 0 处理，否则能量空了但还没有 fillHive 任务时 NaN 比较恒为 false，
        // hive 会永远缺能（E53S21 根因）。
        // 同 tick 孵化会递减 currentEnergyAvailable；Game 的 energyAvailable 快照可能仍是旧值。
        let available = room.energyAvailable;
        if (Number.isFinite(room.currentEnergyAvailable))
            available = Math.min(available, room.currentEnergyAvailable);
        return available + (room.hiveEnergySending || 0) < room.energyCapacityAvailable;
    },
    /**
     * 动态能量余量：全局平均能量 + 最低房能量双重滞回。
     * 只有为 true 时才允许 lab 合成、商品买入和工厂高阶生产。
     * 当前门槛：平均 >= 120k 且最低房 >= 40k 开启；
     * 平均 < 80k 或最低房 < 20k 关闭。
     */
    isEnergyAbundant() {
        if (Game._ecoAbundance && Game._ecoAbundance.t === Game.time) return Game._ecoAbundance.on;
        let rooms = (Game._coreObjects ? Game._coreObjects.rooms : Object.values(Game.rooms))
            // 2026-12-17：重建中的房（safeRecovery，能量必然被工程抽到 0）和还没起
            // Terminal 的低级房（RCL<6，规模本来就小）不该拉低全片的「能量充裕」判定。
            // 现场：shard2 W31N51 重建（0 能量）+ E51S9 RCL4（33k、无 terminal）
            // 让 min < 40k、abundant 长期恒 false ⇒ autoBuy 每 100 tick 停掉全部
            // 非能量买单，商品/矿物采购与高级合成链路一起停摆。
            .filter(r => r.controller && r.controller.my
                && r.terminal && r.terminal.my && !(r.memory && r.memory.safeRecovery));
        let total = 0, min = Infinity, n = 0, low = 0;
        for (let room of rooms) {
            let e = (room.storage ? (room.storage.store[RESOURCE_ENERGY] || 0) : 0)
                + (room.terminal ? (room.terminal.store[RESOURCE_ENERGY] || 0) : 0);
            total += e; n++;
            if (e < min) min = e;
            if (e < 40000) low++;
        }
        let avg = n ? total / n : 0;
        if (min === Infinity) min = 0;
        let state = Memory.ecoBalance || (Memory.ecoBalance = { abundant: false });
        if (!state.abundant) {
            if (avg >= 120000 && min >= 40000) state.abundant = true;
        } else if (avg < 80000 || min < 20000) {
            state.abundant = false;
        }
        state.t = Game.time;
        state.avg = Math.round(avg);
        state.min = Math.round(min);
        state.low = low;
        Game._ecoAbundance = { t: Game.time, on: state.abundant, avg: state.avg, min: state.min, low: low };
        return state.abundant;
    },
    /**
     *
     * @param roomName
     * @param level
     * @param minLevel
     * @param minRoomDistinct
     * @return {room,routeDistance}
     */
    getClosestSpawnRoom(roomName, level = 7, minLevel = 4, minRoomDistinct = 10, opts) {
        roomName = roomName.name || roomName
        // `requireSelfSustaining`：**外派**的出兵房得先养得活自己（worker + carrier 至少一只）。
        //
        // 2026-11-26 E51S29 实测：RCL6、自己 0 只爬、hive 244/1850、storage 9,456。
        // 它仍被低等级房选作援建出兵房（L6 离得最近），把最后的 244 能量孵成一只
        // 外派 worker 走去 E58S26 ⇒ hive 14/1850、spawnFailure 粘滞、再也生不出
        // keeper，storage 里的能量又没人搬 ⇒ 整房彻底停摆。
        //
        // **只约束「别的房」**：`e.name == roomName`（本房给自己出兵）永远是合法的，
        // 低等级房 0 爬时的唯一出路就是用自己的 spawn 孵——挡掉它等于自锁。
        // `excludeSelf` 给「救援」用：救援必须来自别处，本房什么都生不出来。
        // 两个开关都默认关闭，其余调用方的行为与改动前完全一致。
        const selfName = roomName;
        const canDonate = e => {
            if (!opts || !opts.requireSelfSustaining) return true;
            if (e.name === selfName) return !opts.excludeSelf;
            return (e.creeps("worker", false).length + e.creeps("carrier", false).length) > 0;
        };
        if (Game.rooms[roomName] && Game.rooms[roomName].spawn.length > 0
            && Game.rooms[roomName].level >= level && canDonate(Game.rooms[roomName])) {// 三级一下叫隔壁的帮忙生
            return Game.rooms[roomName];
        }
        let avoidRooms = BetterMove.getAvoidRoomsMap();
        const ops = {
            routeCallback(roomName, fromRoomName) {
                if (avoidRooms[roomName]) {    // 回避这个房间
                    return Infinity;
                }
                return 1;
            }
        };
        let room = undefined;
        let getDistinct = function (roomName1, roomName2) {
            let dist = Game.map.getRoomLinearDistance(roomName1, roomName2)
            if (dist < minRoomDistinct) dist = Game.map.findRoute(roomName1, roomName2, ops)
            return dist;
        }
        while (!room && level >= minLevel) {
            // e.spawn 是极致建筑缓存的类型 getter（命中缓存）；
            // e.find(FIND_MY_SPAWNS) 是原生全量扫描，15 房每档 level 扫一遍
            room = _.values(Game.rooms).filter(e => e.my && e.spawn.length && e.level >= level && canDonate(e))
                .map(e => [e, getDistinct(roomName, e.name)]).filter(e => e[1].length < minRoomDistinct)
                .sort((a, b) => a[1].length - b[1].length).map(e => e[0]).head();
            level -= 1;
        }
        if (room) return room
        else if (Game.rooms[roomName] && Game.rooms[roomName].spawn.length > 0
            && canDonate(Game.rooms[roomName])) return Game.rooms[roomName]
        else return undefined
    },
    spawnAble(room) {
        if (room.spawnFailure) return false;
        if (!room.spawnedMap) room.spawnedMap = {};
        return room.spawn.filter(e => !e.spawning && !room.spawnedMap[e.id]).head();
    },
    // Optional cross-room jobs must not get a donor's spawn before its own
    // economy pass, even when the target room or a remote request ran first.
    deferSpawn(kind, run) {
        const queue = Game._backgroundSpawnQueue || (Game._backgroundSpawnQueue = {rescue: [], aid: [], mineral: []});
        queue[kind].push(run);
    },
    runDeferredSpawns() {
        const queue = Game._backgroundSpawnQueue;
        if (!queue) return;
        delete Game._backgroundSpawnQueue;
        for (const kind of ["rescue", "aid", "mineral"]) {
            for (const run of queue[kind]) HelperError.catchError(run, "spawn:" + kind);
        }
    },
    trySpawn(room, targetRoomName, body, role, tasks, ops) {
        if (!room || !room.my) {
            Logger.log("Hive", "room not yours cannot spawn in " + targetRoomName);
            return
        }
        // Check the actual spawning room even for queued and legacy team orders.
        if (room.memory?.pausePowerBank && (role==="PBer" || role==="PBCarrier"
            || tasks?.some(t=>t.taskName==="AttackerPB" || t.taskName==="HealerPB"))) return null;
        if (room.memory?.pauseDeposit && ["harDeposits","carrierDeposits","depositDefender","depositRangedGuard"].includes(role)) return null;
        // 特殊防守房警戒期只允许 carrier/worker/防守爬（用户 2026-12-03）。
        if (global.StationDefense && StationDefense.spawnAllowedDuringAlert
            && !StationDefense.spawnAllowedDuringAlert(room, role)) return null;
        if (!room.spawnedMap) room.spawnedMap = {};
        if (room.spawnFailure) return null;
        // 空体型 = 付不起任何一组（`getMiddleLevelWorkerBodyConfig` 在余额 < 200 时
        // 返回 []）。`spawnCreep([])` 只会回 ERR_INVALID_ARGS，还会把 `spawnFailure`
        // 置真挡掉本 tick 后面所有正常孵化。按「这一轮不生」处理，不写粘滞标记。
        if (!body || !body.length) return null;
        // log(room.name,role)
        if (room.currentEnergyAvailable == undefined) room.currentEnergyAvailable = room.getEnergyAvailable();//缓存当前的能量
        Game._name_hash = (Game._name_hash || 0) + 1;//防止同一帧冲突名字
        let name = undefined;
        // log(room.controller.owner.username)
        if (room.controller.owner.username == "6g3y")
            name = processName();
        else
            name = LOCAL_SHARD_NAME + "_" + Game.time + "_" + Game._name_hash;// shard+Game.time+第几个生的
        let opts = { memory: { role: role, roomName: targetRoomName, tasks: tasks } };
        if (ops) for (let t in ops) opts[t] = ops[t];
        let spend = Utils.getBodyEnergyNeed(body);
        if (room.currentEnergyAvailable < spend) {
            room.spawnFailure = true; return undefined;
        }
        const idle = e => !e.spawning && !room.spawnedMap[e.id] && (room.level == 8 || e.isActive());
        let spawn = room.spawn.find(idle);
        if (spawn && room.name === "W31N55" && Game.shard?.name === "shard3") {
            let best = 0;
            for (const s of room.spawn) {
                if (!idle(s)) continue;
                const buff = s.effects?.find(e => (e.effect ?? e.power) === PWR_OPERATE_SPAWN
                    && e.ticksRemaining > 0);
                if (buff?.level > best) { spawn = s; best = buff.level; }
            }
        }
        if (!spawn) {
            room.spawnFailure = true;
            return undefined;
        }
        let code = spawn.spawnCreep(body, name, opts);
        if (code == OK) {
            room.spawnedMap[spawn.id] = 1;
            room.currentEnergyAvailable -= spend;
            return name;
        }
        room.spawnFailure = true
        return null;
    },
    /**
     * 孵化格腾位（用户 2026-12-06，shard2 E51S29）：
     * 引擎 `_born-creep` 要求 spawn 8 邻格至少一个能放 creep —— 非墙、
     * 非 OBSTACLE 建筑（extension/spawn/storage…）、且没有 creep 站着。
     * 蓝图把 3 个 extension 贴着 spawn、上方还是墙时，只剩 1~2 条路格可用；
     * 原地修墙的 worker、排队补能的 carrier 会把这仅有的格子占死，spawn 每 tick
     * 重试（remainingTime 恒 0）却永远放不出 creep（实测 Spawn1 卡了 100+ tick）。
     * 本函数在 creep 任务执行**之后**运行：把挡住孵化格的己方爬挪到相邻空位
     * （覆盖本 tick 的移动意图）。引擎在同一 tick 先结算 movement、后跑 spawn
     * tick，所以只要腾出一格，本 tick 就能把人放出来。
     */
    rescueWaitingSpawns(rooms) {
        for (let room of rooms || []) {
            if (!room || !room.my || !room.spawn) continue;
            let waiting = null;
            for (let spawn of room.spawn) {
                if (spawn.spawning && spawn.spawning.remainingTime <= 0) { waiting = spawn; break; }
            }
            if (!waiting) continue;
            if (room._spawnHatchRescueTick === Game.time) continue;
            room._spawnHatchRescueTick = Game.time;
            let terrain = room.getTerrain();
            let blocked = [];
            let free = 0;
            let openTile = (x, y) => {
                if (x < 1 || x > 48 || y < 1 || y > 48) return false;
                if (terrain.get(x, y) & TERRAIN_MASK_WALL) return false;
                let structures = room.lookForAt(LOOK_STRUCTURES, x, y) || [];
                if (structures.some(s => s.structureType != STRUCTURE_ROAD
                    && OBSTACLE_OBJECT_TYPES.includes(s.structureType))) return false;
                return !(room.lookForAt(LOOK_CREEPS, x, y) || []).length;
            };
            for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
                if (!dx && !dy) continue;
                let x = waiting.pos.x + dx, y = waiting.pos.y + dy;
                if (x < 1 || x > 48 || y < 1 || y > 48) continue;
                if (terrain.get(x, y) & TERRAIN_MASK_WALL) continue;
                let structures = room.lookForAt(LOOK_STRUCTURES, x, y) || [];
                if (structures.some(s => s.structureType != STRUCTURE_ROAD
                    && OBSTACLE_OBJECT_TYPES.includes(s.structureType))) continue;
                let creeps = room.lookForAt(LOOK_CREEPS, x, y) || [];
                if (!creeps.length) { free++; continue; }
                blocked.push({x, y, creep: creeps[0]});
            }
            if (free || !blocked.length) continue;
            let DIRS = [[8, 1, 2], [7, 0, 3], [6, 5, 4]];
            for (let tile of blocked) {
                let creep = tile.creep;
                if (!creep || !creep.my || creep.spawning) continue;
                let moved = false;
                for (let dx = -1; dx <= 1 && !moved; dx++) for (let dy = -1; dy <= 1 && !moved; dy++) {
                    if (!dx && !dy) continue;
                    if (!openTile(tile.x + dx, tile.y + dy)) continue;
                    creep.move(DIRS[dy + 1][dx + 1]);
                    moved = true;
                }
                if (moved) break;
            }
        }
    },
    update(room) {
    },

};



global.StationHive = pro;
