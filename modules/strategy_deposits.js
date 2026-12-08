
/**
 * 一处 deposit 挖到「已开采刻度」超过这个值就不再**派新队**（shard3 缺省值）。
 *
 * `lastCooldown` 是**已经挖掉的刻度**：0 = 刚出现，越大越接近耗尽，它单调增长而
 * 剩下的可挖量随之减少。末段的收益/成本比很差 —— 一个矿点要配 1~3 只
 * `harDeposits` + 1 只 `carrierDeposits`，再加单程 pathTime 的跑路，而剩下的
 * 可挖量已经不多；那些爬不如放到新出现的窝上。
 *
 * 用户 10-09 指示「减少采集 deposit、提高效率」，shard3 由 60 降到 40（挖到约 2/3 收手）；
 * **用户 10-20 又定为 70**（挖得更尽一些），代码缺省值与线上
 * `Memory.marketSettings.depositMaxCooldown` 保持一致。
 *
 * **「派新队」和「续派补员」两道闸用同一个数**。原先是「派新队用上限、续派再加
 * `offset = walkableAroundCnt*10-10`（最多 +20）」—— 后者让一个已经挖到上限的窝
 * 还能继续补员到 +20，等于把刚下调的阈值又抬回去（实测：把派新队降到 40 后，
 * 45/56/57 的三个任务照旧在补员）。既然现在的语义是「挖到 N 就收手」，
 * 两道闸就该同源；walkableAroundCnt 只用来定**同时在岗几只**，不再定挖多久。
 */
let MAX_COOL_DOWM_DEFAULT = (() => {
    if (Game.shard.name == "shard3") return 70;
    if (Game.shard.name == "shard2") return 100;
    if (Game.shard.name == "shard1") return 120;
    if (Game.shard.name == "shard0") return 120;
    return 50;
})();
/**
 * 取当前的采集上限。**每次读取时判 Memory**，所以
 * `Memory.marketSettings.depositMaxCooldown` 改完立刻生效，不必重传代码
 * （原写法在模块加载时把常量算死，调参要等下一次 reload）。
 */
let maxCoolDown = () => {
    let knob = Number(Memory.marketSettings && Memory.marketSettings.depositMaxCooldown);
    return knob > 0 ? knob : MAX_COOL_DOWM_DEFAULT;
};
function canHarvestDeposit(data) {
    const limit = data.depositType === RESOURCE_MIST ? maxCoolDown() / 2 : maxCoolDown();
    return Game.time < data.disappearTime && data.lastCooldown < limit;
}
/**
 * 采到多少刻度之后才值得给 harDeposits 上 boost（避免刚开工就烧化合物）。
 *
 * 原来这里写死 **90**，而上面的闸在 `maxCoolDown() + offset`（最多 80，现在 60）就关了
 * ⇒ `lastCooldown > 90` 恒假，**deposit 采集爬从来没被 boost 过**，代码里准备的
 * boost 资源也从来没花出去（用户 10-10 指示把这个不一致修掉）。
 *
 * 现在按 `maxCoolDown()` 折算（一半）—— 两者永远同源：调采集上限时 boost 点跟着走，
 * 不会再出现「boost 条件落在可达范围之外」这种死代码。可用
 * `Memory.marketSettings.depositBoostCooldown` 覆盖。
 */
let boostCoolDown = () => {
    let knob = Number(Memory.marketSettings && Memory.marketSettings.depositBoostCooldown);
    if (knob > 0) return knob;
    return Math.max(1, Math.floor(maxCoolDown() / 2));
};
let ATTACKED_SLEEP = 1200
let AVOID_ROOMS = ["W30N51", "W30N50", "W34N50", "E44S40"]
let ATTACK_ROOMS = ['E50S31', 'E50S30', 'E50S29', 'E50S28', 'E50S27']

/**
 * 可打的抢矿爬：非 NPC、带 WORK（采集）或 CARRY（运输）；
 * 大的攻击爬（ATTACK+RANGED_ATTACK >= 10）不选，避免小守卫去送。
 */
function isDepositThief(creep) {
    if (!creep || creep.my || !creep.owner) return false;
    const username = creep.owner.username;
    if (!username || username === "Invader" || username === "Screeps") return false;
    if (typeof creep.getActiveBodyparts !== "function") return false;
    const work = creep.getActiveBodyparts(WORK);
    const carry = creep.getActiveBodyparts(CARRY);
    if (!work && !carry) return false;
    const combat = creep.getActiveBodyparts(ATTACK) + creep.getActiveBodyparts(RANGED_ATTACK);
    return combat < 10;
}
/** 采集爬优先于运输爬。 */
function depositThiefRank(creep) {
    return creep.getActiveBodyparts(WORK) > 0 ? 0 : 1;
}
function isPlayerHostile(creep) {
    if (!creep || creep.my || !creep.owner) return false;
    const username = creep.owner.username;
    return !!username && username !== "Invader" && username !== "Screeps";
}
function depositCombatParts(creep) {
    if (!creep || typeof creep.getActiveBodyparts !== "function") return 0;
    return creep.getActiveBodyparts(ATTACK) + creep.getActiveBodyparts(RANGED_ATTACK);
}
/** 远程守卫目标优先级：敌方 ATTACK 先，其次 RANGED/WORK/CARRY/HEAL。 */
function depositGuardRank(creep) {
    if (creep.getActiveBodyparts(ATTACK) > 0) return 0;
    if (creep.getActiveBodyparts(RANGED_ATTACK) > 0) return 1;
    if (creep.getActiveBodyparts(WORK) > 0) return 2;
    if (creep.getActiveBodyparts(CARRY) > 0) return 3;
    return 4;
}
function depositGuardGarrison(creep, flag) {
    if (!flag || !flag.pos) return;
    if (creep.hits < creep.hitsMax && creep.getActiveBodyparts(HEAL)) creep.heal(creep);
    const range = creep.pos.getRangeTo(flag.pos);
    if (range < 3 || range > 4) {
        creep.moveTo(flag.pos, {range: 3, reusePath: 10, maxRooms: 1});
    }
}
/** 远程守卫贴身威胁时向远处退一格。 */
function depositGuardKite(creep, threats) {
    if (!threats || !threats.length) return false;
    let best = null;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        if (!dx && !dy) continue;
        const x = creep.pos.x + dx, y = creep.pos.y + dy;
        if (x < 1 || x > 48 || y < 1 || y > 48) continue;
        const terrain = Game.map && Game.map.getRoomTerrain && Game.map.getRoomTerrain(creep.room.name);
        if (terrain && terrain.get(x, y) === TERRAIN_MASK_WALL) continue;
        const dist = Math.min(...threats.map(e =>
            Math.max(Math.abs(x - e.pos.x), Math.abs(y - e.pos.y))));
        if (!best || dist > best.dist) best = {x, y, dist};
    }
    if (!best) return false;
    const dir = best.x > creep.pos.x ? (best.y > creep.pos.y ? 4 : best.y < creep.pos.y ? 2 : 3)
        : best.x < creep.pos.x ? (best.y > creep.pos.y ? 6 : best.y < creep.pos.y ? 8 : 7)
        : (best.y > creep.pos.y ? 5 : 1);
    creep.move(dir);
    return true;
}

/**
 * 用户 2026-12-09：E29S31 是 Zortea 的 RCL8 核心房（其另有 E29S27/E31S34，均 RCL8）。
 * 五格（房间线性距离）范围内的 deposit 房全部按 Zortea 特殊房处理：
 * 驻守改用**纯近战坦克+奶小队**（与 PB 小队同型），不再使用普通 10A 小偷守卫。
 *
 * 实况记录（shard2，2026-12-09 查证）：
 *   - E31S30（deposit_E34S29_E31S30_44_33，距 E29S31 两格）：
 *     2× attacker-E29S31（24A25M1H）+ depositHarvester（24W1C25M）
 *     + 2× hwCollector（25C25M），正在抢采；是当前唯一在五格内的 deposit 房。
 *   - E40S33 是 Dakryolith 的 25A（不是 Zortea），E54S30 是 mikumiku 的采集爬，
 *     都按普通房处理（只有采集/运输爬才派 10A 小守卫）。
 *   - E37S30 距 E29S31 八格，暂未发现 Zortea，保持普通。
 */
const ZORTEA_CORE_ROOM = "E29S31";
const ZORTEA_SPECIAL_RADIUS = 5;
const ZORTEA_USER_ID = "578aa3883fd9069e6b56c901";
function isZorteaSpecialRoom(roomName) {
    if (!roomName || !Game.map || !Game.map.getRoomLinearDistance) return false;
    try {
        return Game.map.getRoomLinearDistance(ZORTEA_CORE_ROOM, roomName) <= ZORTEA_SPECIAL_RADIUS;
    } catch (e) {
        return false;
    }
}
function isZorteaCreep(creep) {
    if (!creep || !creep.owner) return false;
    return creep.owner.id === ZORTEA_USER_ID || creep.owner.username === "Zortea";
}

/** 省资源：强化用最低可用档（T1 优先），只有低档确实配不出才用 T2/T3。 */
function depositBoostLevel(home, action, parts) {
    if (!global.StationLab || !StationLab.boostAbleLevel) return -1;
    for (let level = 0; level <= 2; level++) {
        if (StationLab.boostAbleLevel(home, action, parts, level, level) >= 0) return level;
    }
    return -1;
}
/** PB 坦克的 TOUGH 要尽量用 T3（XGHO2），低档只在 T3/T2 配不出时退回。 */
function depositTopBoostLevel(home, action, parts) {
    if (!global.StationLab || !StationLab.boostAbleLevel) return -1;
    for (let level = 2; level >= 0; level--) {
        if (StationLab.boostAbleLevel(home, action, parts, level, level) >= 0) return level;
    }
    return -1;
}


Creep.prototype.registerHarvestDepositCarrier = function () {
    let headTask = this.headTask();
    let flag = Game.flags[headTask.flagName];
    if (flag) {
        flag.memory.carriers = flag.memory.carriers || []
        if (!flag.memory.carriers.contains(this.id)) {
            flag.memory.carriers.push(this.id)
        }
    }
};


Creep.prototype.registerHarvestDeposit = function () {
    let headTask = this.headTask();
    let flag = Game.flags[headTask.flagName];
    if (flag) {
        flag.memory.harvesters = flag.memory.harvesters || []
        if (!flag.memory.harvesters.contains(this.id)) {
            flag.memory.harvesters.push(this.id)
        }
    }
    if (this.ticksToLive < 50 && this.ticksToLive % 3 == 0) {
        this.memory.dontPullMe = false;
    }
};

Creep.prototype.concatDeposit = function () {
    let headTask = this.headTask();
    this.memory.concated = true
    let flag = Game.flags[headTask.flagName];
    let pathTime = Math.min(300, 1470 - this.ticksToLive); // 预留30tick;
    if (flag && (!flag.memory.pathTime || flag.memory.pathTime > pathTime)) {
        flag.memory.pathTime = pathTime
    }
};

Creep.prototype.harvestDeposit = function () {
    // **bucket < 3500 时存款采集暂停**：比 MIN_CPU(2000) 的阈值高出一档，
    // 让 deposit 爬先歇，别把 bucket 压穿 2000 触发全局降载殃及核心房间。
    if (global.isSaveCpu !== false && (Game.cpu ? Game.cpu.bucket : 10000) < 3500) return;
    let task = this.headTask();
    if (this.hits < this.hitsMax - 1000 && this.lastTask().flagName) {
        let flag = Game.flags[this.lastTask().flagName];
        if (flag && !this.memory.attacked) {
            flag.memory.beAttackTime = Game.time
            this.memory.attacked = true
        }
    }
    // this.suicide()
    if (task.roomName != this.room.name) {
        this.goTo(task);
    } else {
        let deposit = Game.getObjectById(task["id"]);
        if (this.freeCapacity() < this.getPartCnt(WORK)) {

        }
        else if (deposit && this.harvest(deposit) == ERR_NOT_IN_RANGE) {
            // walkableAroundCnt ≈ 16-24 次 lookFor，按 tick 缓存，避免每 tick 重复计算
            if (!this._walkableCache || this._walkableCache.tick != Game.time || this._walkableCache.id != deposit.id) {
                this._walkableCache = { tick: Game.time, id: deposit.id, value: deposit.pos.walkableAroundCnt(true) };
            }
            if (!this.pos.inRangeTo(deposit, 2) || this._walkableCache.value > 0) // 如果沒得走的時候就放棄，免得消耗太多cpu
                this.goTo(deposit)
        }
        if (deposit && this.pos.isNearTo(deposit) && !this.memory.concated) this.concatDeposit()
    }
};

Creep.prototype.carryDeposit = function () {
    if (global.isSaveCpu !== false && (Game.cpu ? Game.cpu.bucket : 10000) < 3500) return;
    let task = this.headTask();
    // ⚠️ 旗子没了就**无论在哪都直接回家**。原来只在「已经到了目标房」那一支里查旗，
    // 于是**在途**的爬会一直朝一个已经没有任务的目标房赶（`goTo(task)` 那一支
    // 根本不看任务还在不在），到了才发现没活干、站着老死 ——
    // 用户 10-10 报的 shard3_83543262_1 卡在去 E57S20 的必经高速房 E53S20 上。
    if (task && task.flagName && !Game.flags[task.flagName]) {
        pro.sendDepositCreepHome(this);
        return;
    }
    if (task.roomName != this.room.name) {
        this.goTo(task);
    } else {
        let flag = Game.flags[task.flagName];
        if (!flag) {
            pro.sendDepositCreepHome(this);
            return;
        }
        flag.memory.harvesters = flag.memory.harvesters || [];
        let deposit = Game.getObjectById(task["id"]);
        if (deposit) flag.memory.lastCooldown = deposit.lastCooldown;
        // Give the last carrier a bounded pickup window once all harvesters
        // leave, including at MIST's lower threshold or after deposit decay.
        if (flag.memory.harvesters.length) flag.memory.waitTime = 0;
        else if (!deposit || !canHarvestDeposit(flag.memory)) flag.memory.waitTime = (flag.memory.waitTime || 0) + 1;
        if (this.ticksToLive < (flag.memory.pathTime || 600) * 1.2 || this.storeFull() || flag.memory.waitTime > 100) {// 回家
            flag.memory.carriers = flag.memory.carriers || []
            // 原写法 `if (!contains(id)) without(id)` 恒为空操作：条件成立时该 id
            // 本来就不在数组里。这里要的是「把自己摘掉」，直接移除即可。
            flag.memory.carriers = flag.memory.carriers.without(this.id)
            this.popTask();
            this.addTask([UtilsTask.taskData("recycleCreep")])
            this.fillAllMainRoomStorage();
            this.execLastTask();
            // 回家决定必须立即生效：继续执行会捡墓碑/掉落物压栈、
            // moveTo 覆盖 recycle 当 tick 的移动意图，多绕路推迟回收
            return;
        }

        if (this.ticksToLive % 20 == 0) {
            let tombstone = this.pos.findClosestByPath(FIND_TOMBSTONES, { filter: e => e.store.getResTypeList().length && e.store.getUsedCapacity('energy') < e.store.getUsedCapacity(), range: 3 });
            this.carryAll(tombstone)
        }

        if (this.ticksToLive % 20 == 10) {
            let dropRes = this.pos.findClosestByPath(FIND_DROPPED_RESOURCES);
            if (dropRes) {
                this.addTask(UtilsTask.task(dropRes, "pickupRes", undefined, {
                    resType: dropRes.resourceType
                }))
                return;
            }
        }

        let needTransferCreep = flag.memory.harvesters.map(id => Game.getObjectById(id)).filter(e => e && e.storeUsed() >= 20).head();
        if (needTransferCreep && this.pos.isNearTo(needTransferCreep)) needTransferCreep.transfer(this, needTransferCreep.store.getResTypeList()[0]);
        else if(needTransferCreep)this.moveTo(needTransferCreep)

        if (!needTransferCreep && flag && this.pos.getRangeTo(flag) > 3) {
            this.moveTo(flag);
        }
    }
};

/**
 * deposit 守卫：优先杀采集爬，其次运输爬；杀完在 deposit 附近驻守，
 * 不追大的攻击爬；旗被撤或 TTL 不足才回家回收。
 */
Creep.prototype.depositDefender = function () {
    const task = this.headTask();
    if (!task) return;
    const flag = Game.flags[task.flagName];
    if (!flag) return this.popTask().addTask([UtilsTask.taskData("recycleCreep")]).execLastTask();
    if (this.pos.roomName !== task.room) {
        this.goTo(new RoomPosition(25, 25, task.room));
        return;
    }
    const room = Game.rooms[task.room];
    if (!room) {
        this.goTo(new RoomPosition(25, 25, task.room));
        return;
    }
    const thieves = room.find(FIND_HOSTILE_CREEPS).filter(isDepositThief)
        .sort((a, b) => depositThiefRank(a) - depositThiefRank(b)
            || this.pos.getRangeTo(a.pos) - this.pos.getRangeTo(b.pos));
    if (!thieves.length) {
        // 杀完/暂时没有目标：驻守。大攻击爬不在目标列表里，守卫不主动送。
        if (this.ticksToLive <= 200) {
            if (flag.memory.defender === this.name) delete flag.memory.defender;
            return pro.sendDepositCreepHome(this);
        }
        if (this.hits < this.hitsMax && this.getActiveBodyparts(HEAL)) this.heal(this);
        // 用户 2026-12-08：驻守不要落在 deposit 两格内，避免堵住采集路线。
        // 保持在 range 3~4 的环上；太近/太远都回到 range 3。
        if (flag.pos) {
            const range = this.pos.getRangeTo(flag.pos);
            if (range < 3 || range > 4) {
                this.moveTo(flag.pos, {range: 3, reusePath: 10, maxRooms: 1});
            }
        }
        return;
    }
    const target = thieves[0];
    if (!target) return;
    if (this.pos.isNearTo(target)) {
        this.attack(target);
        return;
    }
    if (this.hits < this.hitsMax && this.getActiveBodyparts(HEAL)) this.heal(this);
    this.moveTo(target, {range: 1, reusePath: 4, maxRooms: 1});
};

/** deposit 远程守卫：优先攻击敌方 ATTACK，其次 RANGED/WORK/CARRY/HEAL；无目标驻守 range 3~4。 */
Creep.prototype.depositRangedGuard = function () {
    const task = this.headTask();
    if (!task) return;
    const flag = Game.flags[task.flagName];
    if (!flag) return this.popTask().addTask([UtilsTask.taskData("recycleCreep")]).execLastTask();
    if (this.pos.roomName !== task.room) {
        this.goTo(new RoomPosition(25, 25, task.room));
        return;
    }
    const room = Game.rooms[task.room];
    if (!room) {
        this.goTo(new RoomPosition(25, 25, task.room));
        return;
    }
    const enemies = room.find(FIND_HOSTILE_CREEPS).filter(isPlayerHostile)
        .filter(c => depositCombatParts(c) > 0 || c.getActiveBodyparts(WORK) > 0
            || c.getActiveBodyparts(CARRY) > 0 || c.getActiveBodyparts(HEAL) > 0)
        .sort((a, b) => depositGuardRank(a) - depositGuardRank(b)
            || this.pos.getRangeTo(a.pos) - this.pos.getRangeTo(b.pos));
    if (!enemies.length) {
        if (this.ticksToLive <= 300) {
            if (flag.memory.rangedGuard === this.name) delete flag.memory.rangedGuard;
            return pro.sendDepositCreepHome(this);
        }
        // PB 由 depositMeleeTank/depositMeleeHealer 专门处理；纯远程驻守不主动打 PB。
        return depositGuardGarrison(this, flag);
    }
    const target = enemies[0];
    const range = this.pos.getRangeTo(target.pos);
    if (this.hits < this.hitsMax && this.getActiveBodyparts(HEAL)) this.heal(this);
    if (range <= 3 && this.getActiveBodyparts(RANGED_ATTACK)) this.rangedAttack(target);
    const melee = enemies.filter(e => e.getActiveBodyparts(ATTACK) > 0
        && this.pos.getRangeTo(e.pos) <= 2);
    if (melee.length) {
        depositGuardKite(this, melee);
        return;
    }
    if (range > 3) this.moveTo(target, {range: 3, reusePath: 4, maxRooms: 1});
};

/** deposit 近战坦克（PB 房专用）：先清敌方爬，再打 PB；攻击部件在尾部，贴身攻击。 */
Creep.prototype.depositMeleeTank = function () {
    const task = this.headTask();
    if (!task) return;
    const flag = Game.flags[task.flagName];
    if (!flag) return this.popTask().addTask([UtilsTask.taskData("recycleCreep")]).execLastTask();
    if (this.pos.roomName !== task.room) {
        this.goTo(new RoomPosition(25, 25, task.room));
        return;
    }
    const room = Game.rooms[task.room];
    if (!room) {
        this.goTo(new RoomPosition(25, 25, task.room));
        return;
    }
    const enemies = room.find(FIND_HOSTILE_CREEPS).filter(isPlayerHostile)
        .filter(c => depositCombatParts(c) > 0 || c.getActiveBodyparts(WORK) > 0
            || c.getActiveBodyparts(CARRY) > 0 || c.getActiveBodyparts(HEAL) > 0)
        .sort((a, b) => depositGuardRank(a) - depositGuardRank(b)
            || this.pos.getRangeTo(a.pos) - this.pos.getRangeTo(b.pos));
    if (enemies.length) {
        const target = enemies[0];
        if (this.pos.isNearTo(target)) this.attack(target);
        else {
            this.moveTo(target, {range: 1, reusePath: 4, maxRooms: 1});
        }
        return;
    }
    const pb = room.find(FIND_STRUCTURES, {filter: s => s.structureType === STRUCTURE_POWER_BANK})[0];
    if (pb) {
        if (this.pos.isNearTo(pb)) this.attack(pb);
        else {
            this.moveTo(pb, {range: 1, reusePath: 4, maxRooms: 1});
        }
        return;
    }
    if (this.ticksToLive <= 200) {
        if (flag.memory.meleeTank === this.name) delete flag.memory.meleeTank;
        return pro.sendDepositCreepHome(this);
    }
    depositGuardGarrison(this, flag);
};

/** deposit 近战奶：跟住坦克，优先奶坦克，其次自奶；不主动打 PB。 */
Creep.prototype.depositMeleeHealer = function () {
    const task = this.headTask();
    if (!task) return;
    const flag = Game.flags[task.flagName];
    if (!flag) return this.popTask().addTask([UtilsTask.taskData("recycleCreep")]).execLastTask();
    if (this.pos.roomName !== task.room) {
        this.goTo(new RoomPosition(25, 25, task.room));
        return;
    }
    const room = Game.rooms[task.room];
    if (!room) {
        this.goTo(new RoomPosition(25, 25, task.room));
        return;
    }
    const tank = Game.creeps[flag.memory.meleeTank] || Game.creeps[task.tank];
    const patient = tank && tank.hits < tank.hitsMax ? tank
        : (this.hits < this.hitsMax ? this : null);
    if (patient && this.getActiveBodyparts(HEAL)) {
        if (this.pos.isNearTo(patient)) this.heal(patient);
        else if (this.pos.inRangeTo(patient, 3)) this.rangedHeal(patient);
        else this.moveTo(patient, {range: 1, reusePath: 4, maxRooms: 1});
        return;
    }
    if (tank && !this.pos.isNearTo(tank)) {
        this.moveTo(tank, {range: 1, reusePath: 4, maxRooms: 1});
        return;
    }
    if (!tank) {
        if (this.ticksToLive <= 200) {
            if (flag.memory.meleeHealer === this.name) delete flag.memory.meleeHealer;
            return pro.sendDepositCreepHome(this);
        }
        depositGuardGarrison(this, flag);
    }
};

let pro = {

    /**
     * 任务没了（旗被撤 / 任务完成 / 目标消失）时把 deposit 爬**送回家**：
     * 弹掉任务 → 回收 → 把身上的货卸进主房。
     *
     * 判据是「任务还在不在」，与爬当前在哪无关 —— 在途的爬也必须掉头，
     * 否则会朝一个已经没有任务的目标房一直赶，到了站着老死。
     */
    sendDepositCreepHome(creep) {
        if (!creep) return;
        creep.popTask();
        creep.addTask([UtilsTask.taskData("recycleCreep")]);
        creep.fillAllMainRoomStorage();
        creep.execLastTask();
    },

    createOrUpdateDepositMission(targetRoomName, depositData) {//
        if (AVOID_ROOMS.indexOf(targetRoomName) !== -1) return;
        let spawnRoomName = StationObserver.getClosedMyRoomName(targetRoomName);
        if (!spawnRoomName) return;
        let flagName = "deposit_" + spawnRoomName + "_" + targetRoomName + "_" + depositData.x + "_" + depositData.y;
        const existing = Game.flags[flagName];
        // An observer can retire an existing assignment without ever
        // recreating an already closed flag (including equality at the cap).
        if (!existing && !canHarvestDeposit(depositData)) return;
        if (!Memory.flags[flagName]) Memory.flags[flagName] = {}
        let flagMemory = Memory.flags[flagName];
        Object.assign(flagMemory,depositData,{flagName,roomName:targetRoomName});
        if (!existing) {
            (new RoomPosition(depositData.x, depositData.y, targetRoomName)).createFlag(flagName)
        }
    },
    trySpawnHarDeposits(room, memory, needBoost) {
        let body = ManagerCreeps.calcBodyPart({ [WORK]: 22, [CARRY]: 6, [MOVE]: 22 })
        let boostRes = { [BOOST_RES["harvest"][1]]: 30 * 22, [BOOST_RES["capacity"][1]]: 30 * 6 };
        let tasks = [UtilsTask.taskData("harvestDeposit", "registerHarvestDeposit", memory)]
        if (needBoost && StationLab.boostAble(room, boostRes)) {
            tasks.push(StationLab.generatorBoostResTask(boostRes, room).head())
        }
        StationHive.trySpawn(room, room.name, body, "harDeposits", tasks)
    },
    trySpawnCarryDeposits(room, memory, needBoost) {
        let body = []
        for (let i = 0; i < 25; i++)
            body.push(CARRY, MOVE)
        let tasks = [UtilsTask.taskData("carryDeposit", "registerHarvestDepositCarrier", memory)]
        let boostRes = { [BOOST_RES["capacity"][1]]: 30 * 25 };
        if (needBoost && StationLab.boostAble(room, boostRes)) {
            tasks.push(StationLab.generatorBoostResTask(boostRes, room).head())
        }
        StationHive.trySpawn(room, room.name, body, "carrierDeposits", tasks)
    },
    cleanFlag() {
        if (Game._depositCleanFlag) return;
        Game._depositCleanFlag = true
        ManagerFlags.getFlagsByPrefix("deposit").forEach(flag => {
            const home = Game.rooms[flag.getRoomName()];
            if (!home?.my) return flag.remove();
            if (canHarvestDeposit(flag.memory)) return;
            // 用户 2026-12-07：超出采集上限（shard2 lastCooldown ≥ 100）或 deposit
            // 已消失时，直接撤旗并把**所有关联任务**清掉 —— 在岗/在途的采掘与搬运
            // 都送回家回收，不再等它们自然收工（旧逻辑会为了在岗爬保留旗子）。
            Object.values(Game.creeps).forEach(creep => {
                const task = creep.headTask && creep.headTask();
                if (task && task.flagName === flag.name) pro.sendDepositCreepHome(creep);
            });
            flag.remove();
        })
    },
    trySpawnDepositDefender(home, flag) {
        if (!home || !flag || !home.my) return;
        const targetName = flag.memory.roomName || (flag.pos && flag.pos.roomName);
        if (!targetName) return;
        const room = Game.rooms[targetName];
        if (!room) {
            // 目标房没视野时用 home 的 observer 扫描；车/守卫本身到场后也会带视野。
            if (Game.time - (flag.memory.defenderScanAt || 0) >= 37
                && typeof StationObserver !== "undefined" && StationObserver.requestRoom
                && StationObserver.requestRoom(targetName, home.name, true)) {
                flag.memory.defenderScanAt = Game.time;
            }
            return;
        }
        const hostiles = room.find(FIND_HOSTILE_CREEPS).filter(isPlayerHostile);
        const pb = room.find(FIND_STRUCTURES, {filter: s => s.structureType === STRUCTURE_POWER_BANK})[0];
        if (pb) {
            // 用户 2026-12-08：PB 用 2×XGHO2 TOUGH+25M+23A + 1R19H20M 近战坦克奶小队；
            // 先清敌方爬，再打 PB；一对老了/死了自动接力下一对。
            pro.trySpawnDepositMeleeSquad(home, flag);
            return;
        }
        const zorteaHostiles = hostiles.filter(isZorteaCreep);
        if (zorteaHostiles.length && isZorteaSpecialRoom(targetName)) {
            // 用户 2026-12-09：E29S31 五格内的 deposit 房遇到 Zortea 时，纯 deposit
            // 用远程 22R25M3H 驻守（能风筝这两只 24A 近战爬）；没遇到 Zortea 就走
            // 普通流程（10A 小守卫）。顺手记录每房遭遇，方便以后核对特殊房清单。
            if (Game.time - (flag.memory.zorteaSeenAt || 0) > 100) {
                flag.memory.zorteaSeenAt = Game.time;
                flag.memory.zorteaSample = zorteaHostiles.slice(0, 3).map(c => c.name);
            }
            pro.trySpawnDepositRangedGuard(home, flag);
            return;
        }
        const looters = hostiles.filter(isDepositThief);
        if (!looters.length) return;
        if (flag.memory.defender && Game.creeps[flag.memory.defender]) return;
        if (flag.memory.defender) delete flag.memory.defender;
        if (flag.memory.defenderAt && Game.time - flag.memory.defenderAt < 300) return;
        const body = [...Array(10).fill(ATTACK), ...Array(11).fill(MOVE), HEAL];
        const tasks = [UtilsTask.taskData("depositDefender", undefined, {
            room: targetName, home: home.name, flagName: flag.name,
        })];
        home.spawnFailure = false;
        const name = StationHive.trySpawn(home, home.name, body, "depositDefender", tasks);
        if (name) {
            flag.memory.defender = name;
            flag.memory.defenderAt = Game.time;
        }
    },
    /**
     * 用户 2026-12-09：Zortea 五格内的 deposit 房，**远程守卫优先于采集/运输爬**。
     * 没有存活的 rangedGuard 时先尝试孵化守卫，并返回 true 让本轮跳过
     * harvester/carrier 孵化；守卫孵出（含 spawning）后才放行正常补员。
     */
    trySpawnDepositGuardFirst(home, flag) {
        const targetName = flag.memory.roomName || (flag.pos && flag.pos.roomName);
        if (!isZorteaSpecialRoom(targetName)) return false;
        if (flag.memory.rangedGuard && Game.creeps[flag.memory.rangedGuard]) return false;
        pro.trySpawnDepositRangedGuard(home, flag);
        return true;
    },
    trySpawnDepositRangedGuard(home, flag) {
        const targetName = flag.memory.roomName || flag.pos.roomName;
        if (flag.memory.rangedGuard && Game.creeps[flag.memory.rangedGuard]) return;
        if (flag.memory.rangedGuard) delete flag.memory.rangedGuard;
        if (flag.memory.rangedGuardAt && Game.time - flag.memory.rangedGuardAt < 300) return;
        const body = [...Array(22).fill(RANGED_ATTACK), ...Array(25).fill(MOVE), ...Array(3).fill(HEAL)];
        const roomEnergy = home.currentEnergyAvailable ?? home.energyAvailable;
        if (roomEnergy < body.reduce((n, p) => n + BODYPART_COST[p], 0)) return;
        const tasks = [UtilsTask.taskData("depositRangedGuard", undefined, {
            room: targetName, home: home.name, flagName: flag.name,
        })];
        const canBoost = !!(global.StationLab && StationLab.boostAbleLevel && StationLab.boostAble);
        const raLevel = canBoost ? depositBoostLevel(home, "rangedAttack", 22) : -1;
        const raRes = raLevel >= 0 ? BOOST_RES["rangedAttack"][raLevel] : null;
        if (raRes && StationLab.boostAble(home, {[raRes]: 30 * 22}))
            tasks.push(StationLab.generatorBoostResTask({[raRes]: 30 * 22}, home).head());
        home.spawnFailure = false;
        const name = StationHive.trySpawn(home, home.name, body, "depositRangedGuard", tasks);
        if (name) {
            flag.memory.rangedGuard = name;
            flag.memory.rangedGuardAt = Game.time;
        }
    },
    trySpawnDepositMeleeSquad(home, flag) {
        const targetName = flag.memory.roomName || flag.pos.roomName;
        const tankAlive = flag.memory.meleeTank && Game.creeps[flag.memory.meleeTank];
        const healerAlive = flag.memory.meleeHealer && Game.creeps[flag.memory.meleeHealer];
        if (tankAlive && healerAlive) return;
        if (!tankAlive && flag.memory.meleeTank) delete flag.memory.meleeTank;
        if (!healerAlive && flag.memory.meleeHealer) delete flag.memory.meleeHealer;
        if (!tankAlive && !healerAlive
            && flag.memory.meleeSquadAt && Game.time - flag.memory.meleeSquadAt < 300) return;
        const canBoost = !!(global.StationLab && StationLab.boostAbleLevel && StationLab.boostAble);
        const roomEnergy = home.currentEnergyAvailable ?? home.energyAvailable;
        if (!tankAlive) {
            // 正确顺序：TOUGH→MOVE→ATTACK；攻击在尾部，不会被 720/tick 先打掉。
            // 用户 2026-12-09：有专职奶，坦克不带 HEAL，原 1H 改为 1 ATTACK。
            const body = [...Array(2).fill(TOUGH), ...Array(25).fill(MOVE),
                ...Array(23).fill(ATTACK)];
            if (roomEnergy < body.reduce((n, p) => n + BODYPART_COST[p], 0)) return;
            const tasks = [UtilsTask.taskData("depositMeleeTank", undefined, {
                room: targetName, home: home.name, flagName: flag.name,
            })];
            const dmgLevel = canBoost ? depositTopBoostLevel(home, "damage", 2) : -1;
            const toughRes = dmgLevel >= 0 ? BOOST_RES["damage"][dmgLevel] : null;
            if (toughRes && StationLab.boostAble(home, {[toughRes]: 30 * 2}))
                tasks.push(StationLab.generatorBoostResTask({[toughRes]: 30 * 2}, home).head());
            home.spawnFailure = false;
            const name = StationHive.trySpawn(home, home.name, body, "depositMeleeTank", tasks);
            if (name) {
                flag.memory.meleeTank = name;
                flag.memory.meleeSquadAt = Game.time;
            }
            return;
        }
        if (!healerAlive) {
            const body = [RANGED_ATTACK, ...Array(20).fill(MOVE), ...Array(19).fill(HEAL)];
            if (roomEnergy < body.reduce((n, p) => n + BODYPART_COST[p], 0)) return;
            const tasks = [UtilsTask.taskData("depositMeleeHealer", undefined, {
                room: targetName, home: home.name, flagName: flag.name,
                tank: flag.memory.meleeTank,
            })];
            const healLevel = canBoost ? depositBoostLevel(home, "heal", 19) : -1;
            const healRes = healLevel >= 0 ? BOOST_RES["heal"][healLevel] : null;
            if (healRes && StationLab.boostAble(home, {[healRes]: 30 * 19}))
                tasks.push(StationLab.generatorBoostResTask({[healRes]: 30 * 19}, home).head());
            home.spawnFailure = false;
            const name = StationHive.trySpawn(home, home.name, body, "depositMeleeHealer", tasks);
            if (name) {
                flag.memory.meleeHealer = name;
                flag.memory.meleeSquadAt = Game.time;
            }
        }
    },
    exec(room) {
        pro.cleanFlag();
        // **bucket 节流**（用户 2026-11-05：不要让 CPU 影响房间正常运行）：
        // 存款采掘是奖励性产出，房间核心循环（升级/防御/孵化）才是刚需。
        // Low bucket only defers dispatch. Ended/idle flags were handled above.
        if (global.isSaveCpu !== false && (Game.cpu ? Game.cpu.bucket : 10000) < 5000) return;
        if (global.taskDispatchThrottle !== false && (Game.time + room.hashCode()) % 3 != 0) return;
        ManagerFlags.getFlagsByPrefixAndRoom("deposit", room.name).forEach(flag => {
            flag.memory.flagName = flag.name
            if (!flag.memory.harvesters) flag.memory.harvesters = []
            else flag.memory.harvesters = flag.memory.harvesters.filter(id => Game.getObjectById(id))
            if (!flag.memory.carriers) flag.memory.carriers = []
            else flag.memory.carriers = flag.memory.carriers.filter(id => {
                let creep = Game.getObjectById(id)
                if (creep) return creep.headTask() && creep.headTask().taskName == "carryDeposit"
                return false
            });
            if (!flag.memory.walkableAroundCnt) {
                flag.memory.walkableAroundCnt = Math.min(flag.pos.walkableAroundCnt(), 3)
            }
            if (canHarvestDeposit(flag.memory)) {
                // 用户 2026-12-09：Zortea 特殊房先派远程守卫；守卫没孵出前
                // 不派采集/运输，避免 spawn 被采集爬占满、守卫一直排不上。
                if (pro.trySpawnDepositGuardFirst(room, flag)) return;
                pro.trySpawnDepositDefender(room, flag);
                // ⚠️ 挨打后的「停 1200 tick」**只能挡住还没派人的任务**，不能停一个
                // 已经在干的任务（用户 10-10 明确要求：任务要么不做，要么做完，
                // 不许中途暂停 —— 停了就永远完不成）。
                // 原来是无条件 return：采集爬掉 1000 血就把 flag.memory.beAttackTime
                // 一写（见 harvestDeposit 开头），随后 1200 tick 不补员、不淘汰，
                // 在途的队伍只能自己老死，任务烂尾。
                if ((flag.memory.harvesters.length == 0 && flag.memory.carriers.length == 0)
                    && flag.memory.beAttackTime + ATTACKED_SLEEP > Game.time) return;
                let harTtlCreepCnt = flag.memory.harvesters.map(id => Game.getObjectById(id)).filter(e => e.spawning || e.ticksToLive > (flag.memory.pathTime || 0) + 150).length
                let carrierTtlCreepCnt = flag.memory.carriers.map(id => Game.getObjectById(id)).filter(e => e.spawning || e.ticksToLive > (flag.memory.pathTime || 0) + 300).length
                // spawning creep 不在 flag.memory 数组里，按 headTask.id 补算，
                // 避免 3 tick 生一只导致 deposit 爬超编。
                let harActiveCnt = room.creeps("harDeposits", false).filter(c => {
                    let t = c.headTask && c.headTask();
                    return t && t.id == flag.memory.id;
                }).length;
                let carrierActiveCnt = room.creeps("carrierDeposits", false).filter(c => {
                    let t = c.headTask && c.headTask();
                    return t && t.id == flag.memory.id;
                }).length;
                harTtlCreepCnt = Math.max(harTtlCreepCnt, harActiveCnt);
                carrierTtlCreepCnt = Math.max(carrierTtlCreepCnt, carrierActiveCnt);
                // 已经存在的超编 harDeposits 直接淘汰，保留 TTL 最长的那些。
                if (harActiveCnt > flag.memory.walkableAroundCnt) {
                    let extraHars = room.creeps("harDeposits", false).filter(c => {
                        let t = c.headTask && c.headTask();
                        return t && t.id == flag.memory.id && !c.spawning;
                    }).sort((a, b) => (a.ticksToLive || 0) - (b.ticksToLive || 0));
                    extraHars.slice(0, harActiveCnt - flag.memory.walkableAroundCnt).forEach(c => c.suicide());
                }
                if (harTtlCreepCnt < flag.memory.walkableAroundCnt && (carrierTtlCreepCnt || harTtlCreepCnt < 2)) {
                    // ⚠️ 判据用「**deposit 剩余寿命**」而不是「已经挖掉多少」（用户 10-20「boost 还是不打开」）：
                    // 团队在**任务开局**就派满，那时 lastCooldown ≈ 0 ⇒ 旧判据 `> boostCoolDown()` 恒假；
                    // 等 lastCooldown 真的超过阈值时 harTtlCreepCnt 已满 ⇒ 不会再 spawn；而采集爬寿命 1500
                    // 比任务本身还长 ⇒ 也不会因死亡补员。**那个分支永远进不去，boost 一次都没发生过。**
                    // 现在：剩余寿命够覆盖「往返 + 采集」才值得烧化合物，开局就带 boost 孵化，不用跑回家。
                    // 用户 2026-10-20：**关闭** deposit 采集的 boost。用 Memory 开关而不是删代码，
                    // 想恢复只需 `Memory.marketSettings.depositBoost = true`（默认关）。
                    let boostEnabled = !!(Memory.marketSettings && Memory.marketSettings.depositBoost === true);
                    let remainLife = (flag.memory.disappearTime || 0) - Game.time;
                    let needBoost = boostEnabled && remainLife > (flag.memory.pathTime || 0) * 2 + 600
                        && !flag.memory.harvesters.map(id => Game.getObjectById(id)).find(e => e.memory.isBoost && (e.spawning || e.ticksToLive > (flag.memory.pathTime || 0) + 150))
                    pro.trySpawnHarDeposits(room, flag.memory, needBoost);
                    return;
                }
                if (carrierTtlCreepCnt < 1) {
                    // let needBoost = (flag.memory.lastCooldown<30 && flag.memory.walkableAroundCnt>=2) || (flag.memory.lastCooldown<50 && flag.memory.walkableAroundCnt>=3) || flag.memory.lastCooldown<10
                    // needBoost = needBoost&&!flag.memory.harvesters.map(id=>Game.getObjectById(id)).filter(e=>e.memory.isBoost).filter(e=>e.spawning||e.ticksToLive>(flag.memory.pathTime||0)+150).head()
                    let needBoost = false
                    pro.trySpawnCarryDeposits(room, flag.memory, needBoost);
                    return;
                }
            } else if (flag.memory.harvesters.length != 0 && flag.memory.carriers.length == 0) {
                pro.trySpawnCarryDeposits(room, flag.memory);// 如果还有挖矿继续派兵
            }
            // HelperVisual.mapShowText(flag,flag.name)
        })
    }

}


global.StrategyDeposits = pro;
