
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
        const room = targetName && Game.rooms[targetName];
        if (!room) return;
        const thieves = room.find(FIND_HOSTILE_CREEPS).filter(isDepositThief);
        if (!thieves.length) return;
        if (flag.memory.defender) {
            if (Game.creeps[flag.memory.defender]) return;
            delete flag.memory.defender;
        }
        if (flag.memory.defenderAt && Game.time - flag.memory.defenderAt < 300) return;
        // 用户 2026-12-08：小攻击手 10A11M1H；先打采集爬，不追武装护卫。
        const body = [...Array(10).fill(ATTACK), ...Array(11).fill(MOVE), HEAL];
        const tasks = [UtilsTask.taskData("depositDefender", undefined, {
            room: targetName, home: home.name, flagName: flag.name,
        })];
        const name = StationHive.trySpawn(home, home.name, body, "depositDefender", tasks);
        if (name) {
            flag.memory.defender = name;
            flag.memory.defenderAt = Game.time;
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
