/**
 * 挂载 creep 的方法全部到 powerCreep上
 * 使用这部分代码依赖于 prototype_creep.js
 */
_.keys(Creep.prototype).forEach(key => {
    try {
        if (!PowerCreep.prototype[key])
            PowerCreep.prototype[key] = Creep.prototype[key]
    } catch (e) { // 如果是 代理模式的 会抛异常 这里进行捕获
        // log(key)
    }
})


PowerCreep.prototype.spawnPowerCreep = function (powerSpawn, role, roomName) {
    if (global.StationDefense?.nukeEvacActive?.(powerSpawn?.room)) return ERR_BUSY;
    this.memory = { role: role, roomName: roomName, tasks: [] }
    return this.spawn(powerSpawn)
};


PowerCreep.prototype.needRenewInRoom = function () { // 少于多少开始 renew
    return this.ticksToLive < 1000;
}

PowerCreep.prototype.addRenewMainRoomTask = function () {
    this.addTask([UtilsTask.taskData("renewMainRoom")])
}

PowerCreep.prototype.renewMainRoom = function () {
    let room = this.mainRoom()
    if (room && room.my && room.powerSpawn) {
        if (!this.pos.isNearTo(room.powerSpawn)) {
            this.moveTo(room.powerSpawn, { reusePath: 25 })
        } else {
            if (OK == this.renew(room.powerSpawn)) {
                this.popTask().execLastTask();
            }
        }
    }
}


// 随身 ops「够用就行」（用户 2026-12-18：P0 为何不产 ops / 一直拿满 / 多余的存起来）。
// 原来上限 1900 恰好等于高等 PC 的 store 容量（P0 容量 1900）：manager_creeps 的
// GENERATE_OPS 只看 freeCap 把 PC 灌到容量满 → freeCap=0 停发；needSaveOps 又写成
// `> 1900`（永远不可能成立）→ 满格后既不产 ops 也不上缴，成为死锁。
// 现在：上限 400（最大单次施法 OP_POWER 200 的 2 倍，也满足 needOpPowerSpawn 的
// store>=400 门槛）；到 400 停止生成，并把超出 200 的部分存回 storage，然后继续产。
global.OPS_MAX_CARRY_CNT = 400
global.OPS_MIN_CARRY_CNT = 200


let OP_SOURCE_WAIT_TIME = 50
/**
 * 连续多少个 tick **原地不动**（位置完全没变）才认定这个 source 够不到、
 * 先把它记成「暂时不可达」、让 PC 去照顾**另一个** source
 *（用户 10-10：两个 source 都要，否则能量少很多）。
 *
 * ⚠️ 判据必须是「**没移动**」，不能是「累计失败次数」：PC 从 powerSpawn 走到
 * source 要几十格，路上每一 tick 都「不在射程内」但一直在动。10-10 第一版写的
 * 就是无条件计数，结果走到第 3 tick 就被判够不到、把 source 冷藏 200 tick ——
 * 12 只 PC 的 2 个 source 全被标记，**26/26 source 一个 REGEN 都没有**。
 */
let OP_SOURCE_STUCK_ATTEMPTS = 3
/** 记成不可达的时长（tick），到点自动重试，不会永久放弃 */
let OP_SOURCE_UNREACHABLE_TTL = 200
PowerCreep.prototype.needOpSource = function () {
    let pcPower = this.powers[PWR_REGEN_SOURCE]//
    if (pcPower && pcPower.cooldown < OP_SOURCE_WAIT_TIME) {
        let source = this.mainRoom().source;
        // 暂时够不到的先跳过（见 OP_SOURCE_STUCK_ATTEMPTS 的说明）——
        // 不跳的话它会一直返回同一个够不到的 source，另一个永远轮不到。
        let unreach = this.memory.opSourceUnreachable || {};
        for (let s of source) {
            let pathTime = StationSources.sourcePathTime(this.mainRoom(), s);
            if (s.effects && s.effects.length && s.effects.head().ticksRemaining >= pathTime + 5) continue;
            if (unreach[s.id] && unreach[s.id] > Game.time) continue;
            return s
        }
    }
    return false;
}

/**
 * 「容量悬崖」线：storage 用到这条线以上时，OP_STORAGE 一旦断档就再也回不来。
 *
 * OP_STORAGE 的效果只是**临时**扩容（4 级 5M / 5 级 8M），效果一过期容量立刻掉回
 * 基础 1M，而仓里已有的资源**不会消失** ⇒ `store.getFreeCapacity()` 变成**负数**，
 * 整仓彻底失去入货能力（11-12 实测 W31N55：4,741,167 / 1,000,000 ⇒ 余量 -3,741,167）。
 *
 * 这个状态没有任何自动出口：容量不会自己恢复，只能等 PC 攒够 100 ops 重放效果，
 * 而 PC 的 ops 收入只有 ~0.11/tick（GENERATE_OPS 4 级 = 6 点 / 50 tick）。
 * 所以**这条线以上的房，那 100 ops 是硬预算**，见 needOpSpawn 的预留判据。
 */
let OPS_STORAGE_CLIFF_CNT = 950000

PowerCreep.prototype.storageOnCapacityCliff = function () {
    if (!this.powers[PWR_OPERATE_STORAGE]) return false
    let room = this.mainRoom()
    let storage = room && room.storage
    return !!(storage && storage.store.getUsedCapacity() > OPS_STORAGE_CLIFF_CNT)
}

PowerCreep.prototype.needOpStorage = function (storage) {
    let pcPower = this.powers[PWR_OPERATE_STORAGE]//
    if (!storage) return false;
    let effect = storage.effects && storage.effects.find(e => (e.effect ?? e.power) === PWR_OPERATE_STORAGE);
    // **付不起就别挂任务**（2026-11-12 W31N55）：usePower 的 ops 成本是 100，
    // 而 OpStorage 对 ERR_NOT_ENOUGH_RESOURCES 是「弹栈交给别人」—— 不在这里拦，
    // 就会每 3 tick 挂一次、下一 tick 必然失败弹掉，PC 整个周期都耗在这条注定
    // 失败的重试上（实测 P7 ops=40 时 tasks 恒为空、效果已断档 1 天以上）。
    // 拦掉之后 PC 会继续用 GENERATE_OPS 自己慢慢攒，攒到 100 自然重新开闸。
    if ((this.store[RESOURCE_OPS] || 0) < POWER_INFO[PWR_OPERATE_STORAGE].ops) return false;
    let shouldOperate = pcPower && !pcPower.cooldown && pcPower.level >= 1 &&
        storage.store.getUsedCapacity() > OPS_STORAGE_CLIFF_CNT &&
        (!effect || effect.ticksRemaining < 100);
    return shouldOperate ? storage : false;
}

PowerCreep.prototype.OpStorage = function () {
    let pcPower = this.powers[PWR_OPERATE_STORAGE];
    let storage = this.lastTaskObj();
    if (!pcPower || pcPower.cooldown > 0 || !storage) {
        this.popTask().execLastTask();
        return;
    }
    if (!this.pos.inRangeTo(storage, 3)) {
        this.moveTo(storage, { range: 3, reusePath: 25 });
        return;
    }
    let code = this.usePower(PWR_OPERATE_STORAGE, storage);
    if (code == OK || code == ERR_INVALID_ARGS || code == ERR_NOT_ENOUGH_RESOURCES) {
        this.popTask().execLastTask();
    }
}

PowerCreep.prototype.OpSource = function () {
    let pcPower = this.powers[PWR_REGEN_SOURCE];
    let source = this.lastTaskObj();
    if (pcPower.cooldown > OP_SOURCE_WAIT_TIME || !source) {
        // 必须 return：否则下面会拿着已弹出/undefined 的 source 继续 moveTo+usePower
        this.memory.opSourceStuck = 0;
        this.popTask().execLastTask();
        return;
    }
    // 够不到 / 放不出技能时必须**最终弹栈**，否则任务永久挂着（isFree 恒 false，
    // PC 的其它能力全被堵死）。但计数**只能算「原地不动」**：
    //
    // ⚠️ 10-10 第一版是无条件计数，结果 PC 从 powerSpawn 往 source 走的路上
    // （几十格、每 tick 都在移动）连数 3 tick 就被判「够不到」，把 source 标记成
    // 不可达 —— 12 只 PC 的 2 个 source **全被标记**，26/26 source 一个 REGEN 都没有，
    // `needOpSource` 恒返回 false，整条链看起来「能力没在用」。
    // 现在按位置是否变化计数（与 outerStuck / outerRoadStuck 同一套写法）：
    // 还在赶路就清零，真的贴着墙不动 3 tick 才认。
    let stuck = () => {
        let key = this.pos.roomName + ":" + this.pos.x + ":" + this.pos.y;
        if (this.memory.opSourceLastPos === key) {
            this.memory.opSourceStuck = (this.memory.opSourceStuck || 0) + 1;
        } else {
            this.memory.opSourceLastPos = key;
            this.memory.opSourceStuck = 1;      // 本 tick 就是「待在原地」的第 1 次
        }
        if (this.memory.opSourceStuck < OP_SOURCE_STUCK_ATTEMPTS) return false;
        let u = this.memory.opSourceUnreachable || (this.memory.opSourceUnreachable = {});
        u[source.id] = Game.time + OP_SOURCE_UNREACHABLE_TTL;
        this.memory.opSourceStuck = 0;
        this.popTask().execLastTask();
        return true;
    };
    if (!this.pos.inRangeTo(source, 3)) {
        this.moveTo(source, { range: 3, reusePath: 25 });
        stuck();
        return;
    }
    if (pcPower.cooldown) return;
    let code = this.usePower(PWR_REGEN_SOURCE, source);
    if (code == OK) {
        this.memory.opSourceStuck = 0;
        delete this.memory.opSourceLastPos;
        if (this.memory.opSourceUnreachable) delete this.memory.opSourceUnreachable[source.id];
        StationSources.powerSource(this.room, source, pcPower.level);// 标记被用power ，使得爬的体积变大
        let mainRoom = this.mainRoom();
        let obj = mainRoom.storage || mainRoom.terminal || mainRoom.powerSpawn
        if (obj) this.popTask().addTask(UtilsTask.task(obj, "goToNearPop")).execLastTask();
        return;
    }
    // 在射程内、冷却也是 0，但技能还是放不出去（ops 不够 / 目标无效）——
    // 这是**另一类**失败，跟「够不到」无关。只弹栈让它去干别的，
    // **不要**打不可达标记：否则会因为一个与可达性无关的原因把这个 source 冷藏 200 tick。
    this.memory.opSourceStuck = 0;
    this.popTask().execLastTask();
}

PowerCreep.prototype.hasPBInRoom = function (room) {
    if (!global.ManagerFlags || (global.isCpuFeatureEnabled && !isCpuFeatureEnabled("powerBank"))) return false;
    // 只看持久化的 powerBank 任务旗标；不再每次 find 全房 creep，省 CPU。
    let flags = ManagerFlags.getFlagsByPrefix("powerBank") || [];
    return flags.some(f => f.getRoomName(1) === room.name);
};

// Operate Spawn affects a new creep's needTime at creation. It cannot
// shorten work already in progress. Prefer the next free, unpowered slot.
function spawnPowerActive(spawn) {
    return spawn.effects?.some(e => (e.effect ?? e.power) === PWR_OPERATE_SPAWN
        && (e.ticksRemaining == null || e.ticksRemaining > 0));
}

function spawnOpsFloor(pc) {
    return 200 + (pc.storageOnCapacityCliff() ? POWER_INFO[PWR_OPERATE_STORAGE].ops : 0);
}

function garrisonQueue(room) {
    return Object.values(Memory.crossShardGarrisons || {}).some(cfg=>{
        if (!cfg?.active || !cfg.dispatchEnabled || cfg.spawnRoom!==room.name
            || (cfg.originShard && cfg.originShard!==Game.shard.name) || !cfg.remote?.open) return false;
        const age=Date.now()-cfg.remote.observedAt;
        return age>=0 && age<=150000 && (cfg.dispatchError==="waiting spawn capacity"
            || (cfg.wave && Object.keys(cfg.roster || {}).length < (cfg.formation==="A1H1" ? 2 : 4)));
    });
}

function nextSpawn(pc, room) {
    const spawns = room?.spawn;
    if (!room?.my || !spawns?.length || room.controller?.isPowerEnabled === false) return false;
    const occupied = s => !!(s.spawning || room.spawnedMap?.[s.id]);
    if (!spawns.every(occupied) && !garrisonQueue(room) && !pc.hasPBInRoom(room)) return false;
    let best, delay = Infinity;
    for (const s of spawns) {
        if (s.my === false || spawnPowerActive(s) || s.isActive?.() === false) continue;
        const wait = s.spawning?.remainingTime ?? (occupied(s) ? 150 : 0);
        if (wait < delay) { best = s; delay = wait; }
    }
    return best || false;
}

PowerCreep.prototype.needOpSpawn = function () {
    const power = this.powers[PWR_OPERATE_SPAWN];
    if (!power || power.cooldown > 0 || (this.store[RESOURCE_OPS] || 0) < spawnOpsFloor(this)) return false;
    return nextSpawn(this, this.mainRoom());
};

PowerCreep.prototype.OpSpawn = function () {
    const power = this.powers[PWR_OPERATE_SPAWN];
    const spawn = this.lastTaskObj();
    if (!power || power.cooldown > 0 || !spawn || spawnPowerActive(spawn)
        || (this.store[RESOURCE_OPS] || 0) < spawnOpsFloor(this)) {
        this.popTask().execLastTask();
        return;
    }
    if (!this.pos.inRangeTo(spawn, 3)) {
        this.moveTo(spawn, { range: 3, reusePath: 25 });
        return;
    }
    const code = this.usePower(PWR_OPERATE_SPAWN, spawn);
    if (code !== ERR_NOT_IN_RANGE) this.popTask().execLastTask();
};

// OPF's normal task stack sleeps in MIN_CPU. Only service the local relief
// queue here, on its existing three-tick cadence. Never preempt a live task.
PowerCreep.prototype.serviceReliefSpawn = function (room) {
    const power = this.powers[PWR_OPERATE_SPAWN];
    if (!power || power.cooldown > 25 || this.room !== room || this.memory.roomName !== room.name
        || this.needRenewInRoom() || global.StationDefense?.nukeEvacActive?.(room)) return false;
    const tasks = this.memory.tasks || [];
    if (tasks.length && (tasks.length !== 1 || tasks[0].taskName !== "goToNearPop")) return false;
    const target = nextSpawn(this,room);
    if (!target) return false;
    const ops = this.store[RESOURCE_OPS] || 0;
    const floor = spawnOpsFloor(this);
    const due = room.storage && this.needOpStorage(room.storage);
    if (due) return false;
    let action, code;
    if (ops < floor) {
        const amount = Math.min(floor + POWER_INFO[PWR_OPERATE_SPAWN].ops - ops,
            this.store.getFreeCapacity(RESOURCE_OPS));
        const from = [room.storage,room.terminal].find(s => s && s.store[RESOURCE_OPS] >= floor-ops);
        if (!from || amount < floor-ops) return false;
        if (tasks.length) this.popTask();
        action = "withdraw";
        code = this.withdraw(from, RESOURCE_OPS, Math.min(amount,from.store[RESOURCE_OPS]));
        if (code === ERR_NOT_IN_RANGE) this.moveTo(from,{range:1,maxRooms:1,reusePath:5});
    } else {
        if (power.cooldown > 0) return false;
        if (tasks.length) this.popTask();
        action = "operate";
        code = this.usePower(PWR_OPERATE_SPAWN,target);
        if (code === ERR_NOT_IN_RANGE) this.moveTo(target,{range:3,maxRooms:1,reusePath:5});
    }
    this.memory.spawnService = {tick:Game.time,action,spawn:target.name,level:power.level,code};
    return true;
};

PowerCreep.prototype.needOpTower = function () {
    let pcPower = this.powers[PWR_OPERATE_TOWER];
    if (!pcPower || pcPower.cooldown > 0) return false;
    // 只在被攻击时使用；10 ops/100t 也只在战斗期花。
    if ((this.store[RESOURCE_OPS] || 0) < 100) return false;
    let room = this.mainRoom();
    if (!room || !room.my || !room.tower || !room.tower.length) return false;
    let hostile = room.getHostileCreeps();
    if (!hostile.length && room.find(FIND_HOSTILE_POWER_CREEPS).length == 0) return false;
    let tower = room.tower.find(t => (t.energy || 0) >= 10
        && (!t.effects || !t.effects.some(e => e.power == PWR_OPERATE_TOWER)));
    return tower || false;
};

PowerCreep.prototype.OpTower = function () {
    let pcPower = this.powers[PWR_OPERATE_TOWER];
    let tower = this.lastTaskObj();
    if (!pcPower || pcPower.cooldown > 0 || !tower) {
        this.popTask().execLastTask();
        return;
    }
    if (!this.pos.inRangeTo(tower, 3)) {
        this.moveTo(tower, { range: 3, reusePath: 25 });
        return;
    }
    let code = this.usePower(PWR_OPERATE_TOWER, tower);
    if (code != ERR_NOT_IN_RANGE) this.popTask().execLastTask();
};


PowerCreep.prototype.needSaveOps = function () {
    let mainRoom = this.mainRoom();
    if (mainRoom.storage && (mainRoom.storage.store[RESOURCE_OPS] < 100000 || mainRoom.storage.store.getFreeCapacity(RESOURCE_OPS) > 100000)) {
        return (this.store[RESOURCE_OPS] || 0) >= OPS_MAX_CARRY_CNT
    }
}

PowerCreep.prototype.saveRoomOps = function () {
    let cnt = (this.store[RESOURCE_OPS] || 0) - OPS_MIN_CARRY_CNT;
    if (cnt <= 0) return;
    let mainRoom = this.mainRoom();
    let saveObj = mainRoom.storage || mainRoom.mineral;
    if (saveObj) {
        this.addTask([
            UtilsTask.task(saveObj, "fillRes", undefined, {
                resType: RESOURCE_OPS,
                resCount: cnt
            })
        ])
    }
}

PowerCreep.prototype.needGenerateOps = function () {
    // **PWR_GENERATE_OPS：每只 PC 0 级就自带、无消耗、只吃冷却的产 ops 能力。**
    // 整个代码库此前从未调用过它 —— ops 归零的 PC 全是「所在房 ops < 200、
    // needGetOps 不成立」才饿死的，而这条本可以一直白产（2026-11-03）。
    let pw = this.powers[PWR_GENERATE_OPS];
    if (!pw || pw.cooldown > 0) return false;
    return (this.store[RESOURCE_OPS] || 0) < OPS_MAX_CARRY_CNT;
};

PowerCreep.prototype.generateOps = function () {
    // 瞬时动作：成功即入冷却，失败（ERR_TIRED 等）静默轮空即可，不占任务栈。
    return this.usePower(PWR_GENERATE_OPS);
};

PowerCreep.prototype.needGetOps = function () {
    return this.store[RESOURCE_OPS] < OPS_MIN_CARRY_CNT && StationCarry.roomMassStoreCnt(this.mainRoom(), RESOURCE_OPS) >= 200
}

PowerCreep.prototype.getRoomOps = function () {
    let cnt = OPS_MIN_CARRY_CNT - (this.store[RESOURCE_OPS] || 0);
    if (cnt <= 0) return;
    let mainRoom = this.mainRoom();
    let saveObj = mainRoom.storage || mainRoom.mineral;
    if (saveObj) {
        this.addTask(StationCarry.generatorMassStoreCarry(mainRoom, RESOURCE_OPS, cnt));
    }
}


PowerCreep.prototype.roomPowerEnable = function () {
    let controller = this.lastTaskObj();
    if (!this.pos.isNearTo(controller)) {
        this.goTo(controller);
    } else {
        this.enableRoom(controller);
        this.popTask().execLastTask();
    }
}


PowerCreep.prototype.needOpPowerSpawn = function () {
    let room = this.mainRoom();
    if (!room || !room.my || !room.storage) return false;
    // **不要用账号级 `isEnergyAbundant()` 当闸门**（用户 2026-10-21：
    // 「op power 之后 1t 可以烧三四点，省掉其他 tick 的 CPU 和时间」）。
    // 实测 W32N56：storage 18.1 万能量、power 6,000、ops 820、PC 的 OPERATE_POWER 4 级、
    // 冷却 0、powerSpawn 无效果 —— 全部就绪，唯独账号级能量标志是 false，
    // 于是这条永远返回 false，op power 一次都没开过。
    // 下面几行已经是**本房级**判据（能量/power/ops），足够保护能量。
    // 一个 OPERATE_POWER 周期能烧掉多少 energy，就要求仓里先有那么多 ——
    // 用户 2026-10-21：「确保一个 OPERATE_POWER 完整烧完，然后休息攒到下一个」。
    // 一次 processPower = (1 + 等级) 个 power，每 power 50 energy，效果约 1000 tick：
    //   4 级 ⇒ 5 个/tick × 1000 tick × 50 = 250,000 energy
    // 不够就不开效果（否则烧到一半效果过期，等于白花 ops）。
    let pcLevel = (this.powers[PWR_OPERATE_POWER] || {}).level || 0;
    let batchEnergy = Number((Memory.marketSettings || {}).powerBatchEnergy) > 0
        ? Number(Memory.marketSettings.powerBatchEnergy)
        : 50 * (1 + pcLevel) * 1000;
    if (this.store[RESOURCE_OPS] < 400 || (room.storage.store[RESOURCE_POWER] || 0) < 3000
        || room.storage.store[RESOURCE_ENERGY] < batchEnergy) return false;
    if (StationCarry.roomMassStoreCnt(room, RESOURCE_OPS) < 600) return false;
    let pcPower = this.powers[PWR_OPERATE_POWER]//
    if (pcPower && pcPower.cooldown < OP_SOURCE_WAIT_TIME) {
        let s = room.powerSpawn;
        if (!s.effects || !s.effects.length || s.effects.head().ticksRemaining <= 0) {
            return s;
        }
    }
    return false;
}


PowerCreep.prototype.OpPowerSpawn = function () {
    let pcPower = this.powers[PWR_OPERATE_POWER];
    let powerSpawn = this.lastTaskObj();
    if (pcPower.cooldown > 0 || !powerSpawn) {
        this.popTask().execLastTask();
        return;
    }
    if (!this.pos.inRangeTo(powerSpawn, 3)) {
        this.moveTo(powerSpawn, { reusePath: 25 });
    }
    this.usePower(PWR_OPERATE_POWER, powerSpawn);
}

PowerCreep.prototype.OpFactory = function () {
    let pcPower = this.powers[PWR_OPERATE_FACTORY];
    let factory = this.lastTaskObj();
    if (pcPower.cooldown > 0 || !factory) {
        this.popTask().execLastTask();
        return;
    }
    if (!this.pos.inRangeTo(factory, 3)) {
        this.moveTo(factory, { reusePath: 25 });
        return;
    }
    // ops 不足（ERR_NOT_ENOUGH_RESOURCES）时冷却不变、任务不弹 ⇒ 原写法
    // 下一 tick 原样重试，PC 在任务栈上永久卡死（isFree 恒 false，
    // needGetOps 再也轮不到）。非 OK 且非 NOT_IN_RANGE 一律弹栈，
    // 与 OpSpawn/OpTower 的处理保持一致。
    let code = this.usePower(PWR_OPERATE_FACTORY, factory);
    if (code != OK && code != ERR_NOT_IN_RANGE) this.popTask().execLastTask();
}

PowerCreep.prototype.needOpExt = function () {
    let pcPower = this.powers[PWR_OPERATE_EXTENSION]
    if (pcPower && !pcPower.cooldown && pcPower.level >= 1) {
        let room = this.mainRoom();
        let needFillRatio = 1 - room.energyAvailable / room.energyCapacityAvailable
        if (needFillRatio < (isSaveCpu ? 0.1 : pcPower.level * 0.1 + 0.1)) {
            this.memory.opExtSleep = 0
            return false
        }//
        let t = [room.storage, room.terminal].maxBy(e => e.store[RESOURCE_ENERGY])
        if (t && t.store[RESOURCE_ENERGY] > room.energyCapacityAvailable) {
            if (this.memory.opExtSleep == 1) {
                this.memory.opExtSleep = 0
                return t
            }
            if (!this.memory.opExtSleep) this.memory.opExtSleep = 1;
            else this.memory.opExtSleep += 1;
        }
    }
    return false;
}


PowerCreep.prototype.OpExt = function () {
    let container = this.lastTaskObj();
    if (!container) {
        this.popTask().execLastTask();
        return;
    }
    if (!this.pos.inRangeTo(container, 3)) {
        this.moveTo(container, { range: 3, reusePath: 25 });
        return;
    }
    let room = this.mainRoom();
    let pcPower = this.powers[PWR_OPERATE_EXTENSION]
    let needFillRatio = 1 - room.energyAvailable / room.energyCapacityAvailable
    if (needFillRatio >= (isSaveCpu ? 0.1 : pcPower.level * 0.1 + 0.1))
        this.usePower(PWR_OPERATE_EXTENSION, container);
    this.popTask().execLastTask();
}

// add by an_w
PowerCreep.prototype.needOpLab = function () {
    let pcPower = this.powers[PWR_OPERATE_LAB]
    if (pcPower && pcPower.level < 4) return false;
    if (pcPower && pcPower.cooldown < OP_SOURCE_WAIT_TIME
        && (global.taskDispatchThrottle === false || Game.time % 5 == 1)) {
        let room = this.mainRoom();
        let obj = room?.memory?.[StationLab.stationName];
        if (!obj?.otherLabs) return false;
        // half of the labs need to be Operated
        let otherLabs = obj.otherLabs.map(id => Game.getObjectById(id))
        // let labs = otherLabs.splice(0, Math.ceil(otherLabs.length / 2))
        let labs = otherLabs
        for (let lab of labs) {
            if (lab && (global.isSaveCpu === false || Game.cpu.bucket>2000)
                && (!lab.effects || !lab.effects.length || lab.effects.head().ticksRemaining < 50)) {
                return lab;
            }
        }
    }
    return false;
}

PowerCreep.prototype.OpLab = function () {
    let pcPower = this.powers[PWR_OPERATE_LAB];
    let lab = this.lastTaskObj();
    if (pcPower.cooldown > 0 || !lab) {
        this.popTask().execLastTask();
        return; // 原来缺 return：弹栈后继续用已失效的 lab 走 move/usePower
    }
    if (!this.pos.inRangeTo(lab, 3)) {
        this.moveTo(lab, { range: 3, reusePath: 25 });
        return;
    }
    this.usePower(PWR_OPERATE_LAB, lab);
}

PowerCreep.prototype.needOpMineral = function () {
    let pcPower = this.powers[PWR_REGEN_MINERAL]
    if (pcPower && pcPower.cooldown < OP_SOURCE_WAIT_TIME) {
        let room = this.mainRoom();
        let obj = room.memory[StationMineral.stationName]
        // 没有矿物记忆的房间（新占/无 mineral）obj 为 undefined，直接取 .id 会抛
        // TypeError，被 catchError 吞掉后本 PC 整 tick 后续分支全部跳过
        if (!obj || !obj.id) return false;
        let mineral = Game.getObjectById(obj.id)
        if (mineral && !mineral.ticksToRegeneration && (!mineral.effects || !mineral.effects.length || mineral.effects.head().ticksRemaining < 5)) {
            return mineral;
        }
    }
    return false;
}

PowerCreep.prototype.OpMineral = function () {
    let pcPower = this.powers[PWR_REGEN_MINERAL];
    let mineral = this.lastTaskObj();
    if (pcPower.cooldown > 5 || !mineral || !mineral.mineralAmount) {
        this.popTask().execLastTask();
        return;
    }
    if (!this.pos.inRangeTo(mineral, 3)) {
        this.moveTo(mineral, { range: 3, reusePath: 25 });
        return;
    }
    // 与 OpFactory 同理：ops 耗尽返回 ERR_NOT_ENOUGH_RESOURCES 时必须弹栈，
    // 否则 PC 永久卡死在本任务上（needGetOps 永远轮不到）。
    let code = this.usePower(PWR_REGEN_MINERAL, mineral);
    if (code != OK && code != ERR_NOT_IN_RANGE) this.popTask().execLastTask();
}
