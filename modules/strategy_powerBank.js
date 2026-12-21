/**
 */

let avoidRoom = ["W35N50", "W34N50", "W33N50", "W33N60", "W32N60", "W31N60", "E44S40"]
let hostileRoom = ['W30N53', "W30N51", "W30N52", "W30N54", "W30N55", 'W36N50', 'W37N50']

// 少于这个量的不去挖（用户 2026-10-08 从 5000 提到 6000；
// 用户 2026-12-08：shard2 降到 4000）
let MIN_POWER = (typeof Game !== "undefined" && Game.shard && Game.shard.name === "shard2") ? 4000 : 6000
let MIN_DECAY = 4200 // 第一次看到的消失时间少于此值不采集
let ROOM_MAX_POWER_CNT = 300000 // 房间抛瓦大于这么多就不挖了

// 600/tick 伤害 *（150生爬+(2组 +1）) = 450 ，移动时间最高为300 ，750 * 600 = 450000
let CARRY_WAIT_HITS = 450000 // 生命值少于这么多的时候去运输562500

// 用户 2026-12-09：Zortea 特殊房（E29S31 五格内）的 **PB 采集小队**才用 T3 TOUGH 坦克；
// deposit 与 PB 独立，deposit 守卫不用这套（deposit 一律 10A11M1H / 远程守卫）。
const ZORTEA_CORE_ROOM = "E29S31";
const ZORTEA_SPECIAL_RADIUS = 5;
function isZorteaSpecialRoom(roomName) {
    if (!roomName || !Game.map || !Game.map.getRoomLinearDistance) return false;
    try {
        return Game.map.getRoomLinearDistance(ZORTEA_CORE_ROOM, roomName) <= ZORTEA_SPECIAL_RADIUS;
    } catch (e) {
        return false;
    }
}


Creep.prototype.registerAttackerPB = function () {
    let headTask = this.headTask();
    let flag = Game.flags[headTask.flagName];
    if (flag) {
        if (this.pos.inRangeTo(flag, 10)) {// 10格以内认为 concated
            this.memory.concated = true
            let pathTime = Math.min(300, 1500 - this.ticksToLive);
            if (flag && (!flag.memory.pathTime || flag.memory.pathTime > pathTime)) {
                flag.memory.pathTime = pathTime
            }
        }

        flag.memory.attacker = flag.memory.attacker || {}
        flag.memory.attacker[this.headTask().index] = this.id
    }
}

Creep.prototype.registerHealerPB = function () {
    let headTask = this.headTask();
    let flag = Game.flags[headTask.flagName];
    if (flag) {

        flag.memory.healer = flag.memory.healer || {}
        flag.memory.healer[this.headTask().index] = this.id
    }
}

Creep.prototype.registerCarrierPB = function () {
    let headTask = this.headTask();
    let flag = Game.flags[headTask.flagName];
    if (flag) {
        flag.memory.carrier = flag.memory.carrier || []
        if (!flag.memory.carrier.contains(this.id)) {
            flag.memory.carrier.push(this.id)
        }
    }
}

Creep.prototype.AttackerPB = function () {
    let task = this.headTask();
    // this.suicide()
    // if(task.roomName!=this.room.name){
    //     this.goTo(task);
    // }else{
    let flag = Game.flags[task.flagName];
    // 旗没了 = 任务结束：`StrategyPowerBank.exec` 删旗只有两条路径（powerBank 被打掉/
    // 过期、mission data 失效），两条都说明这只攻击手已经无活可干。原来只在
    // **已经站在任务房里**时 suicide（见下面的 `!powerBank && task.roomName == room`），
    // 在途或卡在房界的爬会一直 `goTo` 一个已消失的目标：2026-11-23 实测
    // shard3_84429489_1 在 E50S20 (40,48) 每 6 tick 重算一次路径、零位移 577 tick，
    // ttl 还在从 1,101 往下烧，任务表里的死 id 也一直留着。旗没了就地自杀，
    // 与房内分支保持同一处理。
    if (!flag) return this.suicide();
    let healer = flag.memory.healer && flag.memory.healer[this.headTask().index]
    healer = Game.getObjectById(healer)
    // this.say(healer&&!this.pos.isCrossRoomNearTo(healer))
    if (flag && !healer && this.room.my) {
        if (Game.shard?.name==="shard3" && !flag.memory.directSpawnQueue && !this.memory.pbPartnerSince)
            this.memory.pbPartnerSince=Game.time;
        if (Game.shard?.name==="shard3" && !flag.memory.directSpawnQueue && Game.time-this.memory.pbPartnerSince>180)
            return this.popTask().addTask(UtilsTask.taskData("recycleCreep")).execLastTask();
        return;
    }
    if (this.memory.pbPartnerSince) delete this.memory.pbPartnerSince;
    if (healer && !this.pos.isCrossRoomNearTo(healer)) {
        this.memory.dontPullMe = true;
        if (!this.pos.inRangeTo(healer, 2)) this.moveTo(healer)
        this.attack(this.pos.findClosestByRange(FIND_HOSTILE_CREEPS))
        return;
    }
    if (task.roomName != this.room.name) this.goTo(task);
    let hostileCreeps = this.pos.findInRange(FIND_HOSTILE_CREEPS, 5)
    // let hostileCreeps= []
    if (hostileCreeps.length) {
        let target = hostileCreeps.filter(e => e.body.filter(e => e.type == ATTACK).length).head()
        if (!target) target = hostileCreeps.filter(e => e.body.filter(e => e.type == HEAL).length).head()
        if (!target) target = hostileCreeps.filter(e => e.body.filter(e => e.type == CARRY).length).head()
        if (target) {
            if (target && target.pos.isBorder()) {
                this.memory.lastTargetPos = target.pos
                return this.addTaskAndExec(UtilsTask.taskData("PBAttackBorder"));
            }
            // if not boost attack
            if (!target.body.find(e => e.type=='attack' && e.boost)) this.moveTo(target);
            if (this.hits >= 1000) {
                if (this.attack(target) != OK) this.attack(this.pos.findClosestByRange(FIND_HOSTILE_CREEPS))
            }
            return;
        }
    }
    let powerBank = Game.getObjectById(task["id"]);
    if (powerBank && !this.pos.isNearTo(powerBank)) {
        if (Game.shard?.name==="shard3" && this.room.name===task.roomName && this.pos.inRangeTo(powerBank,4)
            && pro.waitForBankSeat(flag,powerBank,this)) {
            this.memory.dontPullMe=false;
            return;
        }
        this.moveTo(powerBank)
        if (Game.shard?.name==="shard3") return;
    }
    else if (!powerBank && task.roomName == this.room.name) {
        this.suicide();
        return;
    }
    if (this.hits == this.hitsMax) {
        this.attack(powerBank)
        if (!this.memory.isBoostAttack) this.memory.isBoostAttack = this.body.find(e => e.type == ATTACK && e.boost) ? 1 : -1
        if (this.memory.isBoostAttack == 1 && powerBank) this.memory.dontPullMe = true;
        else {
            this.memory.dontPullMe = this.ticksToLive % 3 != 0// 给boost的让路
        }
    }
};

Creep.prototype.PBAttackBorder = function () {
    if (!this.memory.borderAwait)
        this.memory.borderAwait = 3;
    else this.memory.borderAwait -= 1
    if (this.memory.borderAwait) {
        let host = this.pos.findInRange(FIND_HOSTILE_CREEPS, 1).head()
        if (host) {
            this.attack(host)
            this.memory.borderAwait += 1;
        }
    } else {
        this.popTask().execLastTask();
    }
    this.moveTo(new RoomPosition(this.memory.lastTargetPos.x, this.memory.lastTargetPos.y, this.memory.lastTargetPos.roomName), { range: 1 })
}

Creep.prototype.HealerPB = function () {
    let task = this.headTask();

    // 旗没了 = 任务结束。exec 里删旗只有一条路径：`powerBank` 已被打掉/过期
    // （`flag.remove()`）。原来这里不判，直接往下走：`Game.flags[task.flagName]`
    // 为 undefined ⇒ 下面所有 `flag && ...` 全部短路 ⇒ 只剩结尾的 `heal(this)`，
    // 奶妈在外矿房原地站到老死（11-13 线上 E60S39 实测 shard3_84237650_2：
    // flag 已删、attacker 已死、task.id 指向的 powerBank 也 null，ttl 447 无任何动作，
    // 是死 id 探针唯一命中项）。按用户 10-10「任务要么不做、要么做完」：回主房回收。
    // `recycleCreep` 自带跨房走位，且 ttl<700 时先 unboost 回收化合物（奶妈必带 boost）。
    let missionFlag = Game.flags[task.flagName];
    if (!missionFlag) {
        if (!this.mainRoom()) return this.suicide();
        return this.popTask().addTask(UtilsTask.taskData("recycleCreep")).execLastTask();
    }

    let hc = this.getActiveBodyparts(RANGED_ATTACK) && this.pos.findClosestByRange(FIND_HOSTILE_CREEPS);
    if (hc && this.pos.isNearTo(hc)) this.rangedMassAttack();
    else if (hc) this.rangedAttack(hc);

    // if(task.roomName!=this.room.name){
    //     this.goTo(task);
    // }else{
    let flag = Game.flags[task.flagName];
    let attacker = flag && flag.memory.attacker && flag.memory.attacker[this.headTask().index]
    if (attacker) this.memory.attacker = attacker
    else attacker = this.memory.attacker
    attacker = Game.getObjectById(attacker)
    if (flag && !attacker && this.room.my) {
        if (Game.shard?.name==="shard3" && Game.time-(this.memory.pbPartnerSince??=Game.time)>180)
            return this.popTask().addTask(UtilsTask.taskData("recycleCreep")).execLastTask();
        return;
    }
    if (this.memory.pbPartnerSince) delete this.memory.pbPartnerSince;
    if (Game.shard?.name==="shard3" && attacker && this.room.name===task.roomName
        && this.pos.isNearTo(attacker) && !attacker.pos.isCrossRoomNearTo(flag)
        && this.pos.inRangeTo(flag,5) && !this.room.getHostileCreeps?.().length && !this.pos.isNearTo(flag)) {
        // A stationary reserve must not push the active pair out of a single seat.
        if (this.hits<this.hitsMax) this.heal(this);
        else if (attacker.hits<attacker.hitsMax) this.heal(attacker);
        return;
    }
    if (attacker && flag && !attacker.pos.isCrossRoomNearTo(flag)) {
        this.moveTo(attacker)
        if (this.hitsMax != this.hits || this.heal(attacker) != OK) this.heal(this);
        return;
    }
    if (task.roomName != this.room.name) this.goTo(task);

    let healCarrier = () => {
        if (flag && flag.memory.carrier) {
            let needHeal = flag.memory.carrier.map(e => Game.getObjectById(e)).find(e => e && e.hits != e.hitsMax && this.pos.isNearTo(e));
            if (needHeal) this.heal(needHeal);
        }
    }

    let hostileCreeps = this.pos.findInRange(FIND_HOSTILE_CREEPS, 4)
    if (hostileCreeps.length && attacker) {
        let target = hostileCreeps.filter(e => e.body.filter(e => e.type == HEAL).length).head()
        if (!target) target = hostileCreeps.filter(e => e.body.filter(e => e.type == ATTACK).length).head()
        // if (!target) target = hostileCreeps.filter(e => e.body.filter(e => e.type == CARRY).length).head()
        this.heal(attacker);
        if (target) {
            this.moveTo(attacker);
            if (this.hitsMax != this.hits) this.heal(this);
            return;
        }
    }
    else if (attacker) {
        if (!this.pos.isNearTo(attacker)) {
            this.moveTo(attacker);
            this.rangedHeal(attacker);
        }
        else if ((flag && attacker.pos.isNearTo(flag)) || attacker.hits != attacker.hitsMax) this.heal(attacker)

        if (attacker.hits == attacker.hitsMax)//如果攻击的奶是满的优先奶搬运工
            healCarrier()
    } else {// 如果剩下一个奶妈，只能奶搬运工了
        healCarrier()
    }
    if (this.hitsMax != this.hits) this.heal(this);
};

Creep.prototype.carrierPB = function () {
    let task = this.headTask();
    if (task.roomName != this.room.name) this.goTo(task);
    else {
        if (this.storeUsed() > 0) {
            this.popTask()
                .addTask(UtilsTask.taskData("recycleCreep"))
                .addTask(UtilsTask.task(this.mainRoom().storage, "fillAllTask", "registerCarrierPB"))
                .execLastTask();
            return;
        }
        let ruin = this.room.find(FIND_RUINS).filter(e => e.store[RESOURCE_POWER] > 0).head();
        let power = this.room.find(FIND_DROPPED_RESOURCES)
            .filter(e => e.resourceType == RESOURCE_POWER)
            .sort((a, b) => b.amount - a.amount).head();
        if (ruin) {
            this.moveTo(ruin);
            this.withdraw(ruin, RESOURCE_POWER)
        } else if (power) {
            this.moveTo(power);
            this.pickup(power);
        } else {
            let flag = Game.flags[task.flagName];
            // 旗没了 = 任务结束（同 HealerPB 0.78.247 那条出口）。这里原来什么都不做：
            // `flag` 为 undefined ⇒ 整个分支被跳过 ⇒ 空车停在死目标房里发呆，
            // 任务表里的 powerBank 死 id 也一直留着。2026-11-23 实测 E50S21：
            // 2 只 4,200 hits 的 PBCarrier（ttl 954/1,044）在 (39,0)/(39,49) 之间
            // 跨房界来回走位，任务 id 指向已消失的 power bank。按用户 10-10
            // 「任务要么不做、要么做完」：空车回主房回收（不能白烧一只 RCL8 体型）；
            // 没有主房可回（视野丢失/房间易主）就自杀，别留永动闲爬。
            if (!flag) {
                if (!this.mainRoom()) return this.suicide();
                return this.popTask().addTask(UtilsTask.taskData("recycleCreep")).execLastTask();
            }
            if (this.hits == this.hitsMax) {
                //血满的直接走过去
                let powerBank = Game.getObjectById(flag.memory.id)
                if (powerBank && !this.pos.inRangeTo(powerBank, 4)) {
                    this.moveTo(powerBank);
                } else {
                    this.memory.dontPullMe = this.ticksToLive % 4 != 0;
                }
            } else {
                // 如果血没满找人帮忙
                let healer = _.values(flag.memory.healer || {}).map(e => Game.getObjectById(e)).find(e => e);
                if (healer && !this.pos.isNearTo(healer)) this.moveTo(healer);
                else this.memory.dontPullMe = this.ticksToLive % 4 != 0;
            }
        }

    }
};

let NO_BOOST = 0
let BOOST_DAMAGE = 1
let BOOST_L1 = 2
let BOOST_L2 = 3

let pro = {

    /**
     * 这个 PB 任务还有没有活着的队伍成员（attacker / healer / carrier）。
     *
     * 用途见执行段「被打了又出不了 T2」那一支：任务**只在没人可派时**才允许撤掉，
     * 否则旗一删、在途的队伍就失去任务引用直接搁浅（用户 10-10 的方针：
     * 任务要么不做、要么做完，不许中途暂停/放弃）。
     */
    pbTeamAlive(flag) {
        let mem = (flag && flag.memory) || {};
        let ids = [];
        for (let k of ["attacker", "healer", "carrier"]) {
            let m = mem[k];
            if (!m) continue;
            if (Array.isArray(m)) ids = ids.concat(m);
            else for (let j in m) ids.push(m[j]);
        }
        return ids.some(id => id && Game.getObjectById(id));
    },
    /**
     * 还在打的那半边（attacker / healer）有没有活人。
     *
     * 和 pbTeamAlive 的区别：那个把 carrier 也算「队伍还在」（撤旗用，不能把在途的搬运扔掉），
     * 但**补员闸门不能算 carrier**。carrier 是独立补的廉价单位，只要它们还活着，
     * 「本旗已派过 L1 波次」的闩锁就恒为真 ⇒ 攻击手老死后永远没人补位。
     * 2026-11-06 实测 E55S39→E57S40：窝已打剩 171,200/2,000,000 血，6 只 carrier
     * 在门口干等，attacker/healer 全老死，旗子到 disappearTime 都没再出兵。
     */
    pbFightersAlive(flag) {
        let mem = (flag && flag.memory) || {};
        for (let k of ["attacker", "healer"]) {
            let m = mem[k];
            if (!m) continue;
            let ids = Array.isArray(m) ? m : Object.keys(m).map(j => m[j]);
            if (ids.some(id => id && Game.getObjectById(id))) return true;
        }
        return false;
    },
    // Avoid competing for a fully occupied bank on a narrow approach.
    waitForBankSeat(flag,bank,creep) {
        if (creep.pos.isNearTo(bank) || !bank.pos?.nearPos || !flag.memory.attacker) return false;
        const others=Object.values(flag.memory.attacker).map(id=>Game.getObjectById(id))
            .filter(a=>a && a.id!==creep.id && a.pos.isNearTo(bank) && a.getActiveBodyparts?.(ATTACK)!==0);
        if (!others.length) return false;
        if (flag.memory.bankSeats==null || Game.time%100===0)
            flag.memory.bankSeats=bank.pos.nearPos(1).filter(p=>p.walkable(false)).length;
        if (!flag.memory.bankSeats || others.length<flag.memory.bankSeats) return false;
        // A boosted replacement may displace a weaker holder, never the reverse.
        const strength=c=>c.body.reduce((n,p)=>n+(p.hits && p.type===ATTACK ?
            (BOOSTS[ATTACK][p.boost]?.attack||1):0),0);
        return others.every(a=>strength(a)>=strength(creep) && (a.hits===undefined || a.hits>=a.hitsMax*0.8));
    },
    pbLiveCarrierCnt(flag) {
        let ids = (flag && flag.memory && flag.memory.carrier) || [];
        let n = 0;
        for (let id of ids) if (id && Game.getObjectById(id)) n++;
        return n;
    },
    /**
     * 出兵房自己的矿点还缺采集者吗？（PB 的让位闸）
     *
     * 2026-11-10 线上实测的死锁（E53S21，3 个 spawn、2 个矿点）：
     *   · `dispatchPBSpawnQueue` 跑在 exec 的 `%3` 闸门**之前**，每 tick 一次 ——
     *     任何一个 spawn 空出来就立刻被 PB 队伍填走（实测 26 tick × 10 次采样，
     *     `idle=0` **一次都没有空过**，三只全在孵 PBer）；
     *   · 主房 keeper 补员却只在 economy pass（`%7`，bucket<5000 时 `%14`）里试一次，
     *     永远抢不到空位 ⇒ 实测第 2 个矿点（bc20）`spawnTime=84177216` 之后
     *     `creeps: []`，**~740 tick 一只 keeper 都没有**；
     *   · 结果：那个矿点容器 2,000/2,000 顶满、矿点 link 800/800、keeper 把能量
     *     往地上倒（地面 2,502→3,427 在涨）、storage 一路掉。
     * 这就是 MEMORY 第 3 条「闸门不许自锁」：**PB 波次不设限 ⇒ spawn 全被占 ⇒
     * keeper 永远补不上 ⇒ 矿点永远无人 ⇒ 没有任何机制让 PB 让位**。
     *
     * 判据读登记表（`Memory.rooms[name].stationSources`）而不是 `find(FIND_SOURCES)`：
     * 它在每 tick 的队列派发路径上，不能为一个闸门扫全房。
     * 每个矿点独立判断。接班人在孵也覆盖它登记的矿点，但不能覆盖另一个矿点。
     */
    spawnRoomMiningBroken(room) {
        if (!room || !room.name) return false;
        let SS = typeof StationSources != "undefined" ? StationSources : (global && global.StationSources);
        let stationName = (SS && SS.stationName) || "stationSources";
        let mem = (room.memory && room.memory[stationName])
            || (Memory.rooms && Memory.rooms[room.name] && Memory.rooms[room.name][stationName]);
        if (!mem) return false;
        for (let key in mem) {
            let data = mem[key];
            if (!data || typeof data != "object" || !data.id) continue;
            let manned = Array.isArray(data.creeps) && data.creeps.some(id => {
                let c = id && Game.getObjectById(id);
                return !!c && (c.spawning || c.ticksToLive > 0);
            });
            if (!manned) return true;
        }
        return false;
    },
    /**
     * 这一 tick 还该不该派新的攻击波次。
     *
     * 只有当前可见的玩家威胁能解除常规波次闸门。
     * L1 可在上一波阵亡后继续补员；L2 也等待上一波结束，并受四波上限约束。
     */
    pbWaveBlocked(flag, underAttack = false) {
        let mem = (flag && flag.memory) || {};
        if (underAttack) return false;
        if (mem.boostModel != BOOST_L1 && (mem.index || 0) > 3) return true;
        return ((mem.boostModel == BOOST_L1 && mem.L1Boosted)
            || (mem.boostModel == BOOST_L2 && mem.L2Boosted)) ? pro.pbFightersAlive(flag) : false;
    },
    getPBBoostLevel(room, targetRoomName, preferStrongBoost) {
        // 历史遇袭永久提高该目标房的强化优先级，补波限制独立判断。
        let l2 = hostileRoom.includes(targetRoomName);
        if ((preferStrongBoost || (isSaveCpu && l2)) && StationLab.boostAble(room,
            { [BOOST_RES.damage[2]]: 150, [BOOST_RES.attack[1]]: 600, [BOOST_RES.heal[1]]: 750 })) return BOOST_L2;
        if ((preferStrongBoost || (isSaveCpu && !l2)) && StationLab.boostAble(room,
            { [BOOST_RES.damage[1]]: 150, [BOOST_RES.attack[1]]: 600, [BOOST_RES.heal[0]]: 570,
                [BOOST_RES.rangedAttack[0]]: 180 })) return BOOST_L1;
        return StationLab.boostAbleLevel(room, "damage", 3, 1, 1) == 1 ? BOOST_DAMAGE : NO_BOOST;
    },
    recordMissionDecision(targetRoomName, powerBankData, decision, spawnRoomName) {
        // A PB is only visible for the Observer tick in which it was scanned.
        // Keep one compact, replace-in-place decision record so `dash` can
        // explain why a visible bank did or did not become a mission without
        // retaining an ever-growing observation history. Stored in the
        // observer watch map (pb) instead of Memory.rooms[*].stationObserver.
        let observerMemory = StationObserver.watchRoom(targetRoomName);
        observerMemory.pb = {
            tick: Game.time,
            id: powerBankData.id,
            power: powerBankData.power,
            remaining: Math.max(0, powerBankData.disappearTime - Game.time),
            spawnRoom: spawnRoomName,
            decision: decision,
        };
    },
    hasValidMissionData(flag) {
        let memory = flag && flag.memory;
        if (!memory || !memory.id) {
            // 旗子刚创建：任务数据还在 pendingPowerBanks 记录里，
            // 下一 tick 由 ManagerFlags.init 提升进 Memory.flags[flag.name]
            memory = Memory.pendingPowerBanks && Memory.pendingPowerBanks[flag.name];
        }
        return !!(memory
            && typeof memory.id == "string"
            && Number.isFinite(memory.power)
            && memory.power >= MIN_POWER
            && Number.isFinite(memory.disappearTime)
            && memory.disappearTime > Game.time);
    },
    isPBSpawnFlag(flag) {
        let memory = global.SpawnTeam && SpawnTeam.getQueueMemory(flag);
        return !!(memory && Array.isArray(memory.spawnList)
            && memory.spawnList.some(unit => (unit.tasks || []).some(task =>
                task && (task.taskName == "AttackerPB" || task.taskName == "HealerPB"))));
    },
    execSpawnTeams() {
        if (!global.SpawnTeam) return;
        ManagerFlags.getFlagsByPrefix("spawnTeam")
            .filter(pro.isPBSpawnFlag)
            .forEach(flag => SpawnTeam.exec(flag));
    },
    createOrUpdatePowerBankMission(targetRoomName, powerBankData) {
        if (Game.shard?.name==="shard3" && Game.rooms[targetRoomName]?.getHostileCreeps?.().some(c=>
            c.owner?.username!=="Invader" && c.pos.getRangeTo(powerBankData.x,powerBankData.y)<=1
            && c.getActiveBodyparts(ATTACK)>0)) {
            powerBankData.competitorUntil=Game.time+300;
        }
        if (avoidRoom.contains(targetRoomName)) {
            pro.recordMissionDecision(targetRoomName, powerBankData, "skip:avoid-room");
            return;
        }
        let spawnRoomName = StationObserver.getClosedMyRoomName(targetRoomName);
        let spawnRoom = Game.rooms[spawnRoomName];
        if (spawnRoom?.memory?.pausePowerBank) return;
        if (!spawnRoom) {
            pro.recordMissionDecision(targetRoomName, powerBankData, "skip:no-rcl8-observer", spawnRoomName);
            return;
        }
        if (!spawnRoom.storage) {
            pro.recordMissionDecision(targetRoomName, powerBankData, "skip:no-storage", spawnRoomName);
            return;
        }
        if (spawnRoom.storage.store[RESOURCE_POWER] > ROOM_MAX_POWER_CNT) {
            pro.recordMissionDecision(targetRoomName, powerBankData, "skip:power-stock-cap", spawnRoomName);
            return;
        }
        // 采集阈值：少于 MIN_POWER 的窝不去打（用户 2026-10-08 要求抬到 6000）。
        //
        // 这里原来还压着一层「桶自适应」：
        //   if (isSaveCpu && powerBankData.power < Math.min(10000 - bucket, 5000))
        // 意图是「桶满时连小窝也顺路打」。但它的取值**永远 ≤ 5000**，而紧随其后的
        // `power < MIN_POWER`（当时也是 5000）才是真正生效的那道 —— 也就是说那层
        // 自适应从来没起过作用，只是一次多余计算 + 一个会随 MIN_POWER 漂移的重复
        // 数字：MIN_POWER 一旦抬到 6000，它还会把阈值偷偷降回 5000。已删除。
        if (powerBankData.power < MIN_POWER) {
            pro.recordMissionDecision(targetRoomName, powerBankData, "skip:low-power", spawnRoomName);
            return;
        }
        let flagName = "powerBank_" + spawnRoomName + "_" + targetRoomName + "_" + powerBankData.x + "_" + powerBankData.y;
        if ((Game.shard?.name!=="shard3" || !Game.flags[flagName]) && powerBankData.disappearTime - Game.time <= MIN_DECAY) {
            pro.recordMissionDecision(targetRoomName, powerBankData, "skip:insufficient-decay", spawnRoomName);
            return;
        }
        powerBankData.flagName = flagName;
        powerBankData.roomName = targetRoomName;
        const create=()=>{
            const flag=Game.flags[flagName];
            if (flag) Object.assign(flag.memory,powerBankData);
            else {
                const result=new RoomPosition(powerBankData.x,powerBankData.y,targetRoomName).createFlag(flagName);
                if (typeof result==="number" && result<0 && !Game.flags[flagName]) {
                    pro.recordMissionDecision(targetRoomName,powerBankData,"skip:create-failed",spawnRoomName);
                    return false;
                }
                // Preserve mission data until ManagerFlags promotes the flag.
                (Memory.pendingPowerBanks ||= {})[flagName]={...powerBankData,createdAt:Game.time};
            }
            pro.recordMissionDecision(targetRoomName,powerBankData,"mission-created",spawnRoomName);
            return true;
        };
        if (!Game.flags[flagName] && global.ResourceDispatch)
            return ResourceDispatch.offer("powerBank",flagName,spawnRoomName,powerBankData,create);
        return create();
    },
    taskData(flag, index) {
        // Do not copy the Flag Memory proxy into a creep task. Its enumerable
        // fields can be an incomplete cache during the flag creation tick,
        // leaving the new pair without a room, target id, or flag name.
        let memory = flag.memory;
        return {
            flagName: flag.name,
            id: memory.id,
            roomName: memory.roomName,
            x: memory.x,
            y: memory.y,
            index: index
        };
    },
    /** Zortea 坦克的 TOUGH 强化：T3 优先，配不出退回 T2/T1。 */
    zorteaTopBoostLevel(room, action, parts) {
        if (!global.StationLab || !StationLab.boostAbleLevel) return -1;
        for (let level = 2; level >= 0; level--) {
            if (StationLab.boostAbleLevel(room, action, parts, level, level) >= 0) return level;
        }
        return -1;
    },
    /**
     * Zortea 特殊房 PB 采集小队 —— 坦克：
     * 2×XGHO2 TOUGH + 25M + 23A，不带 HEAL（专职奶跟队）；先清敌再打 PB。
     * 这套体型只给 PB 的 Zortea 小队，deposit 一律 10A11M1H。
     */
    PBZorteaTankSpawnData(room, memory) {
        const tasks = [UtilsTask.taskData("AttackerPB", "registerAttackerPB", memory)];
        const body = ManagerCreeps.calcBodyPart([[TOUGH, 2], [MOVE, 25], [ATTACK, 23]]);
        const dmgLevel = pro.zorteaTopBoostLevel(room, "damage", 2);
        const toughRes = dmgLevel >= 0 ? BOOST_RES["damage"][dmgLevel] : null;
        if (toughRes && StationLab.boostAble(room, {[toughRes]: 30 * 2}))
            tasks.push(StationLab.generatorBoostResTask({[toughRes]: 30 * 2}, room).head());
        return { body, tasks };
    },
    /**
     * Zortea 特殊房 PB 采集小队 —— 奶：1R19H20M，只奶坦克，不主动打 PB。
     * 用户 2026-12-09：**奶妈禁止任何强化**（LO/LHO2/XLHO2 都不贴）—— 只针对
     * Zortea 这套坦克小队；普通 PB / 外矿的 T1/T2/T3 强化车队不受影响。
     */
    PBZorteaHealerSpawnData(room, memory) {
        const tasks = [UtilsTask.taskData("HealerPB", "registerHealerPB", memory)];
        const body = ManagerCreeps.calcBodyPart([[RANGED_ATTACK, 1], [MOVE, 20], [HEAL, 19]]);
        return { body, tasks };
    },
    PBAttackSpawnData(room, memory, boostType) {
        let tasks = [UtilsTask.taskData("AttackerPB", "registerAttackerPB", memory)]
        let body;
        if (boostType == NO_BOOST) {
            body = ManagerCreeps.calcBodyPart([[MOVE, 19], [ATTACK, 20], [MOVE, 1]])
        } else if (boostType == BOOST_DAMAGE) {
            body = ManagerCreeps.calcBodyPart([[TOUGH, 2], [MOVE, 22], [ATTACK, 21], [MOVE, 1]])
            tasks.push(StationLab.generatorBoostResTask({ [BOOST_RES["damage"][1]]: 30 * 2 }, room).head())
        } else if (boostType == BOOST_L1) {
            body = ManagerCreeps.calcBodyPart([[TOUGH, 5], [MOVE, 24], [ATTACK, 20], [MOVE, 1]])
            tasks.push(StationLab.generatorBoostResTask(
                {
                    [BOOST_RES["damage"][1]]: 30 * 5,
                    [BOOST_RES["attack"][1]]: 30 * 20
                }, room).head())
        } else if (boostType == BOOST_L2) {
            body = ManagerCreeps.calcBodyPart([[TOUGH, 5], [MOVE, 24], [ATTACK, 20], [MOVE, 1]])
            tasks.push(StationLab.generatorBoostResTask(
                {
                    [BOOST_RES["damage"][2]]: 30 * 5,
                    [BOOST_RES["attack"][1]]: 30 * 20
                }, room).head())
        }
        return { body: body, tasks: tasks }
        // return StationHive.trySpawn(room,room.name,body,"PBAttack",tasks)
    },
    PBHealSpawnData(room, memory, boostType) {
        let tasks = [UtilsTask.taskData("HealerPB", "registerHealerPB", memory)]
        let body;
        if (boostType == NO_BOOST) {
            body = ManagerCreeps.calcBodyPart({ [MOVE]: 25, [HEAL]: 25 })
        } else if (boostType == BOOST_DAMAGE) {
            body = ManagerCreeps.calcBodyPart({ [MOVE]: 14, [HEAL]: 14 })
        } else if (boostType == BOOST_L1) {
            body = ManagerCreeps.calcBodyPart([[RANGED_ATTACK, 6], [MOVE, 24], [HEAL, 19], [MOVE, 1]])
            tasks.push(StationLab.generatorBoostResTask({ [BOOST_RES["rangedAttack"][0]]: 30 * 6, [BOOST_RES["heal"][0]]: 30 * 19 }, room).head())
        } else if (boostType == BOOST_L2) {
            body = ManagerCreeps.calcBodyPart([ [MOVE, 24], [HEAL, 25], [MOVE, 1]])
            tasks.push(StationLab.generatorBoostResTask({ [BOOST_RES["heal"][1]]: 30 * 25 }, room).head())
        }

        return { body: body, tasks: tasks }
        // return StationHive.trySpawn(room,room.name,body,"PBHeal", tasks)
    },
    trySpawnPBCarrier(room, memory, needCarry) {
        // RCL8 控制器掉到 8 万 tick 以下且还没有 upgrader 时，先让位给
        // StationUpgrade 补一只升级爬：Power Bank 还能等，控制器降级不可逆。
        if (room.controller && room.controller.level == 8
            && room.controller.ticksToDowngrade < 80000
            && room.creeps("upgrader", false).length == 0) return false;
        let tasks = [UtilsTask.taskData("carrierPB", "registerCarrierPB", memory)]
        let carryCnt = Math.ceil(needCarry / 50)
        let moveCnt = Math.ceil(carryCnt / 2)
        // let body = ManagerCreeps.calcBodyPart({ [CARRY]:  carryCnt, [MOVE]: moveCnt});
        let body = ManagerCreeps.calcBodyPart([[CARRY, carryCnt - moveCnt], [[[CARRY, 1], [MOVE, 1]], moveCnt]]);
        return StationHive.trySpawn(room, room.name, body, "PBCarrier", tasks)
    },
    spawnPBTeam(room, flag, boostLevel) {
        if (flag.memory.directSpawnQueue) return false;
        const memory = pro.taskData(flag, flag.memory.index || 0);
        // 用户 2026-12-09：Zortea 五格内的 PB 采集队改用 T3 TOUGH 坦克 + 专职奶；
        // 其余 PB 任务保持原有攻击手 + 奶妈组合。
        const spawnList = isZorteaSpecialRoom(flag.memory.roomName || flag.pos.roomName)
            ? [pro.PBZorteaTankSpawnData(room, memory), pro.PBZorteaHealerSpawnData(room, memory)]
            : [pro.PBAttackSpawnData(room, memory, boostLevel),
                pro.PBHealSpawnData(room, memory, boostLevel)];
        flag.memory.directSpawnQueue = {
            createdAt: Game.time,
            boostLevel, spawnList,
        };
        return true;
    },
    // Use observed travel when available. The 150 ticks cover a full spawn.
    // No vision is not evidence that a bank has disappeared.
    canStartWave(flag,boostLevel) {
        if (Game.shard?.name!=="shard3") return true;
        const m=flag.memory, room=Game.rooms[flag.pos.roomName];
        const bank=Game.getObjectById(m.id);
        if (room && !bank) return false;
        const travel=m.pathTime || 50*Game.map.getRoomLinearDistance(flag.getRoomName(),flag.pos.roomName);
        const remaining=m.disappearTime-Game.time;
        if (m.competitorUntil>Game.time && !room) return false;
        if (remaining<=150+travel+50) return false;
        if (!bank && !m.observedHits) return remaining>travel+350;
        if (bank) m.observedHits=bank.hits;
        // Do not launch into a bank already being mined by another player.
        if (bank && room?.getHostileCreeps?.().some(c=>c.owner?.username!=="Invader"
            && c.pos.isNearTo(bank) && c.getActiveBodyparts(ATTACK)>0)) {
            m.competitorUntil=Game.time+100;
            return false;
        }
        const output=isZorteaSpecialRoom(flag.pos.roomName) ? 690 :
            boostLevel===NO_BOOST ? 600 : boostLevel===BOOST_DAMAGE ? 630 : 1800;
        const available=remaining-150-travel-50;
        const uptime=Math.max(1,1500-travel-50);
        const waves=Math.max(1,Math.min(4-(m.index||0),Math.ceil(available/uptime)));
        const capacity=Math.min(available,uptime*waves)*output;
        return (bank?.hits??m.observedHits)<=pro.waveDamage(flag,bank)+capacity;
    },
    // Estimate whether the current wave still needs reinforcement. Include
    // actual boosts and time left on both members, not stale roster IDs.
    waveDamage(flag,bank) {
        if (!bank) return 0;
        const m=flag.memory;
        let damage=0;
        for (const [index,id] of Object.entries(m.attacker||{})) {
            const a=Game.getObjectById(id), h=Game.getObjectById(m.healer?.[index]);
            if (!a || !h || a.spawning || h.spawning) continue;
            const travel=a.pos.isNearTo(bank)?0:(m.pathTime||150);
            const ticks=Math.min(a.ticksToLive,h.ticksToLive,m.disappearTime-Game.time)-travel;
            if (ticks<=0) continue;
            const power=a.body.reduce((sum,p)=>sum+(p.hits && p.type===ATTACK
                ? ATTACK_POWER*(BOOSTS[ATTACK][p.boost]?.attack||1):0),0);
            damage+=ticks*power;
        }
        return damage;
    },
    dispatchPBSpawnQueue(room, flag) {
        if (room.memory?.pausePowerBank) return false;
        let queue = flag.memory.directSpawnQueue;
        if (!queue) return false;
        if (Game.time - queue.createdAt > 2000 || !queue.spawnList.length) {
            delete flag.memory.directSpawnQueue;
            return false;
        }
        // 出兵房自己的矿点无人 ⇒ 队列**原地等**（不删队列），把 spawn 让给 keeper。
        // 这条路径每 tick 跑、且跑在 exec 的 `%3` 闸门之前，是抢 spawn 的主力：
        // 只闸住「新建波次」拦不住已经排好的队列（见 spawnRoomMiningBroken 的实测）。
        if (Game.shard?.name==="shard3") {
            // A partially dispatched pair owns its healer even after a downgrade.
            const partial=queue.spawnList.length===1 && queue.spawnList[0].tasks?.some(t=>t.taskName==="HealerPB");
            if (Game.rooms[flag.pos.roomName] && !Game.getObjectById(flag.memory.id)) return false;
            if (!partial && !pro.canStartWave(flag,queue.boostLevel)) return false;
        }
        if (pro.spawnRoomMiningBroken(room)) return false;
        // Spawn both halves in the same tick when the room has two idle
        // spawns. With only one spawn, retry on the very next tick instead of
        // waiting for the three-tick PB strategy cadence.
        while (queue.spawnList.length) {
            let head = queue.spawnList[0];
            if (!StationHive.trySpawn(room, room.name, head.body, "PBer", head.tasks)) break;
            queue.spawnList.shift();
        }
        if (!queue.spawnList.length) delete flag.memory.directSpawnQueue;
        return true;
    },
    cleanFlag() {
        if (Game._powerBankCleanFlag) return;
        Game._powerBankCleanFlag = true
        ManagerFlags.getFlagsByPrefix("powerBank").forEach(flag => {
            let roomName = flag.getRoomName();
            if (!roomName || !Game.rooms[roomName] || !Game.rooms[roomName].my || Game.rooms[roomName].memory?.pausePowerBank) {
                flag.remove()
            }
        })
    },
    exec(room) {
        pro.cleanFlag();
        if (room.memory?.pausePowerBank) return;
        // Observer data can disappear while a mission flag remains in Memory.
        // Validate it before creating a spawn queue: otherwise an empty legacy
        // record can produce an attacker with no PB target.
        let powerBankFlags = ManagerFlags.getFlagsByPrefixAndRoom("powerBank", room.name)
            .filter(flag => {
                if (pro.hasValidMissionData(flag)) return true;
                flag.remove();
                return false;
            });
        if (!powerBankFlags.length) return;
        let activeQueues = {};
        powerBankFlags.forEach(flag => activeQueues[flag.name] = pro.dispatchPBSpawnQueue(room, flag));
        if (global.taskDispatchThrottle !== false && (Game.time + room.hashCode()) % 3 != 0) return;
        powerBankFlags.forEach(flag => {
            let queueActive = activeQueues[flag.name];
            let memory = flag.memory;
            // 旧版本可能仅因历史遇袭就持久化了 beingAttack，不能再把它当作当前威胁。
            if (memory.beingAttack !== undefined) delete memory.beingAttack;
            let pbFlagRoom = Game.rooms[flag.pos.roomName];
            let raider;
            if (pbFlagRoom) {
                raider = pbFlagRoom.getHostileCreeps().find(h =>
                    h.owner && h.owner.username != "Invader" && h.owner.username != "Source Keeper"
                    && h.pos.inRangeTo(flag, 10)
                    && h.body.some(p => p.hits > 0 && (p.type == ATTACK || p.type == RANGED_ATTACK)));
            }
            let underAttack = !!raider;
            let history = Memory.powerBankAttackedRooms;
            if (raider) {
                memory.hostileUser = raider.owner.username;
                memory.hostileTick = Game.time;
                if (!history) history = Memory.powerBankAttackedRooms = {};
                if (history[memory.roomName]?.user != memory.hostileUser) {
                    history[memory.roomName] = { user: memory.hostileUser, tick: Game.time };
                }
            }

            memory.index = memory.index || 0;
            let respawnTime = 1450 - (memory.pathTime || 0);
            let needSpawn = !queueActive && (underAttack || (memory.lastSpawnTime || 0) + respawnTime < Game.time);
            const bank=Game.getObjectById(memory.id);
            const limited=Game.shard?.name==="shard3";
            const finishing=limited && bank && pro.waveDamage(flag,bank)>=bank.hits;
            const reinforce=limited && bank && !finishing && memory.index<4 && !queueActive
                && Game.time-(memory.lastSpawnTime||0)>500 && pro.pbFightersAlive(flag);
            if (limited) {
                needSpawn=!finishing && !memory.directSpawnQueue
                    && (reinforce || (needSpawn && !pro.pbFightersAlive(flag))) && pro.canStartWave(flag);
            }
            if (needSpawn && !reinforce && pro.pbWaveBlocked(flag, underAttack)) needSpawn = false;
            // 出兵房自己的矿点无人 ⇒ 这一波让位（被打时也一样：先把矿挖回来）。
            // **不删旗、不动波次上限、不动任何优先级**，只是在「本房有矿点没人挖」
            // 这一种状态下不生新队伍；keeper 一到岗，下一 pass 照常恢复（见
            // spawnRoomMiningBroken 的死锁实测）。
            if (needSpawn && pro.spawnRoomMiningBroken(room)) needSpawn = false;

            if (needSpawn && StationHive.spawnAble(room)) {
                let preferStrongBoost = underAttack || !!history?.[memory.roomName];
                let boostLevel = pro.getPBBoostLevel(room, memory.roomName, preferStrongBoost);
                if (underAttack && boostLevel != BOOST_L1 && boostLevel != BOOST_L2) {
                    // 被打了又出不了 T2：**只有确定没人可派时才撤掉任务**。
                    // 原来是无条件 `flag.remove()` —— 旗一删，已经派出去/在途的队伍就
                    // 失去了任务引用，直接搁浅到老死（用户 10-10：任务要么不做、
                    // 要么做完，不许中途暂停或放弃）。有人在外面就保留旗，
                    // 让它们按自己的任务逻辑打完 / 撤退，这里只负责不再补员。
                    if (!pro.pbTeamAlive(flag)) return flag.remove();
                    return;
                }
                if (limited && !pro.canStartWave(flag,boostLevel)) return;
                if (!pro.spawnPBTeam(room, flag, boostLevel)) return;
                if (boostLevel == BOOST_L1) memory.L1Boosted = true;
                if (boostLevel == BOOST_L2) memory.L2Boosted = true;
                pro.dispatchPBSpawnQueue(room, flag);
                memory.boostModel = Math.max(boostLevel, memory.boostModel || NO_BOOST);
                memory.index++;
                memory.lastSpawnTime = Game.time;
            }
            let powerBank = bank;
            if (pbFlagRoom) {
                if (!powerBank) {
                    flag.remove();
                    return;
                }
            } else if (flag.memory.disappearTime < Game.time) {
                flag.remove();
                return;
            }

            if (limited && finishing && !memory.needCarry) {
                // A boosted pair can break the bank before a full fleet leaves home.
                // Include travel and the finite number of parallel spawn lanes.
                const lanes=Math.max(1,room.spawn?.length||1);
                const lead=(memory.pathTime||150)+150*Math.ceil(Math.ceil(memory.power/1650)/lanes);
                const dps=Object.values(memory.attacker||{}).reduce((n,id)=>{
                    const a=Game.getObjectById(id);
                    if (!a?.pos.isNearTo(bank)) return n;
                    return n+a.body.reduce((sum,p)=>sum+(p.hits && p.type===ATTACK
                        ? ATTACK_POWER*(BOOSTS[ATTACK][p.boost]?.attack||1):0),0);
                },0);
                if (dps && bank.hits<=lead*dps) memory.needCarry=true;
            }
            if (!flag.memory.needCarry) {
                flag.memory.needCarry = powerBank && powerBank.hits < (CARRY_WAIT_HITS * (BOOST_L1 == flag.memory.boostModel ? 3 : 1))
                flag.memory.carrierCnt = flag.memory.carrierCnt || 0
            }

            if (limited && (!finishing || pro.spawnRoomMiningBroken(room))) return;
            if (flag.memory.needCarry && _.values(flag.memory.attacker || {}).map(id => Game.getObjectById(id)).find(e => e)) {
                // log(flag.memory.carrierCnt)
                let carrierCnt = Math.ceil(flag.memory.power / 1650)
                let needCarry = flag.memory.power / carrierCnt
                // let needCarry =1650
                // carrierCnt 记的是「本旗累计派过几只」，搬运老死后不回落 ⇒ 到目标数就永久停派，
                // 攻击手把窝打开也没人搬（2026-11-06 E57S40：ccc=6=目标数，6 只 ttl 只剩 335~482）。
                // 改成数**活的**：carrier 列表只增不减，逐个 Game.getObjectById 查。
                let liveCarrierCnt = pro.pbLiveCarrierCnt(flag)
                flag.memory.carrierCnt = liveCarrierCnt
                if (liveCarrierCnt < carrierCnt) {
                    if (pro.trySpawnPBCarrier(room, flag.memory, needCarry))
                        flag.memory.carrierCnt = liveCarrierCnt + 1
                }
            }

        })
    },
}


global.StrategyPowerBank = pro;
