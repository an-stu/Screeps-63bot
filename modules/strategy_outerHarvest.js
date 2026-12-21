/**
 * 外矿策略
 * 旗子规则：har_<出生/供给房间>（如 har_E53S21），旗子物理放在矿区（如 E54S21）
 * flag.pos.roomName = 矿区，flag.getRoomName() = 供给房间（旗名第二段）
 */

/** 失去视野后，仍把该房按「有威胁」对待的时长（tick） */
const OUTER_HOSTILE_MEMORY_TICKS = 3000;
/** 最近威胁目击后「外矿民用补员让路」的窗口（用户 2026-12-04：E41S29）。 */
const OUTER_THREAT_STICKY_TICKS = 150;

/** 拥堵熔断：主房内原地不动多久算堵死（tick） */
const OUTER_CONGESTION_TICKS = 90;
/** 同时堵死多少只就触发暂停 */
const OUTER_CONGESTION_PAUSE_CNT = 4;
/** 暂停派发的时长（tick），到期自动恢复 */
const OUTER_CONGESTION_PAUSE_TICKS = 600;

/**
 * 拆 core 队伍的**提前部署量**：core 在 ticksToDeploy 归零前是无敌的
 * （实测 attack 恒返回 ERR_INVALID_TARGET，几千 tick 伤害为 0），归零时它升级
 * （lv1→lv2，之后每 6 tick 刷 invader）并变为可攻击。提前量要覆盖
 * 生成（30 部件 = 90 tick）+ 跨房行军（~300 tick）+ 余量 —— 到场正好赶上破防。
 */
const CORE_BUSTER_DEPLOY_LEAD = 600;

let pro = {
    /**
     * 该外矿房是否**真的**需要防守。
     *
     * 判据用「实际威胁」而不是房间类别：有活体敌人，或有 lair / invaderCore。
     *
     * 为什么不能只看旗名：中间九房里有一种是**没有 lair / invaderCore** 的
     * （W35N55 就是：3 个源 + 一个 K 矿，完全没有敌人）。按「入侵房」处理会
     * 白白要求先派 2 只防守爬，既浪费兵力，又让矿工永远等不到出兵条件。
     * 没有视野时保守返回 true（此时只能按旗名判断）。
     *
     * **没有视野 ≠ 没有威胁**（2026-09-30 W35N55 实测）：invader 小队把房里的
     * 爬杀光后我们失去视野，若此时完全「失忆」，防守爬永远不会被派（isInvader
     * 恒 false），keeper/搬运却仍按无威胁继续往里派，一只只走进怪堆。
     * 所以：亲眼见到敌人的时刻记进 room.memory.lastHostileSeen；
     * 失视野后 OUTER_HOSTILE_MEMORY_TICKS 内仍按有威胁处理 —— 防守爬照派、
     * 采运暂停，等防守爬进场拿回视野、清完敌人，一切自动恢复。
     */
    /**
     * 最近 OUTER_THREAT_STICKY_TICKS 内目击过威胁（不要求当前视野里还有）。
     * 用于「民用补员让路」：游走 Invader 在视野边缘进出时 needsDefense 会逐帧
     * 翻转，补员趁机钻空子生一串 keeper/carrier 堵在路口（2026-12-04 E41S29）。
     * 注意：它只暂停民用补员，不触发额外防守爬（防守爬仍按活体威胁派）。
     */
    outerThreatRecent(roomName) {
        const mem = Memory.rooms && Memory.rooms[roomName];
        const at = mem && mem.lastHostileSeen;
        return Number.isFinite(at) && at>(mem.outerInvaderClearedAt ?? -Infinity)
            && Game.time - at < OUTER_THREAT_STICKY_TICKS;
    },
    roomNeedsDefense(room, flag) {
        if (!room) {
            const name = flag.pos.roomName;
            const mem = Memory.rooms[name];
            if (flag.name.includes('invader') || mem?.outerLairCount || pro.invaderCoreBlocks(name)) return true;
            const hostileAt = mem?.lastHostileSeen || 0;
            const lastInvaders = mem?.outerInvaderSeen;
            // Old snapshots may already have a zero-NPC observation but no
            // clearance marker. Only accept it when later than hostile intel.
            const clean = hostileAt <= (mem?.outerInvaderClearedAt || 0)
                || (lastInvaders?.n === 0 && !lastInvaders.otherHostiles && lastInvaders.t > hostileAt);
            if (clean) return false;
            // 无视野且最后目击的只是 Invader：用**那次目击时它的剩余 TTL**
            // 推算安全时刻（用户 2026-11-29），不套固定 3000 tick。若之后又看到
            // 过其它敌对爬（keeper/玩家），lastInvaders 不覆盖新的 hostileAt，
            // 退回固定记忆窗口。
            let invaderExpire = lastInvaders && !lastInvaders.otherHostiles
                && lastInvaders.t >= hostileAt && Number.isFinite(lastInvaders.expireAt)
                ? lastInvaders.expireAt : null;
            if (invaderExpire !== null) return Game.time < invaderExpire;
            return Game.time - hostileAt < OUTER_HOSTILE_MEMORY_TICKS;
        }
        let hostiles = room.getHostileCreeps?.() ?? room.find(FIND_HOSTILE_CREEPS);
        // 无攻击部件的过路爬和单独的奶妈不触发外矿防守。
        let threats = hostiles.filter(h => !global.StationSources
            || typeof StationSources.outerHostileIsThreat != "function"
            || StationSources.outerHostileIsThreat(h));
        if (threats.length) {
            let mem = Memory.rooms[room.name] || (Memory.rooms[room.name] = {});
            mem.lastHostileSeen = Game.time;
            return true;
        }
        // 让 outerInvaderSeen.n 落成 0，失视野后也能按「已清」处理。
        if (hostiles.length && global.StationSources?.outerInvaderCount) StationSources.outerInvaderCount(room);
        let hostileStructures = room.getHostileStructures?.() ?? room.find(FIND_HOSTILE_STRUCTURES);
        return hostileStructures.some(e =>
            e.structureType == STRUCTURE_KEEPER_LAIR || e.structureType == STRUCTURE_INVADER_CORE);
    },
    /**
     * 拆 invaderCore 的**专队规模**，按 core 等级定。
     *
     * **单只大体型**（ATTACK = MOVE = 15），一次打完：
     * core 固定 10 万血（INVADER_CORE_HITS），15 ATTACK = 450 伤害/tick，
     * 贴身 222 tick 拆完；行军约 75 格（外矿道路为主，1:1 攻移比在路上全速）
     * ≈ 150 tick；合计 ~400 tick ≪ 1500 tick 寿命 —— 一只一趟能独立完成。
     *
     * 原方案是 2 只 [ATTACK,ATTACK,MOVE] 小爬：合计 120 DPS（833 tick），
     * 且 1 MOVE 拖 2 部件在平地 0.2 格/tick，光走路就要几百 tick，
     * 实测其中一只十几个探针窗口纹丝不动 —— 拆 core 变成无限期工程。
     *
     * 一级 core 不刷怪（INVADER_CORE_CREEP_SPAWN_TIME lv1 = 0），不用奶；
     * ATTACK:MOVE = 1:1，最高各 15 对（1,950 能量），实际按房间能量上限
     * 收缩（用户 2026-12-02，见 coreBusterMeleeBody）。
     * 二级起每 6/3/2/1 tick 刷一只 invader，补 5 HEAL 自奶续站。
     * perCreep = 1：同一时刻只养一只，死了由 spawnCoreBuster 自动补。
     *
     * 通用规则，与具体房间无关：只看 core.level。
     */
    coreBusterPlan(coreLevel) {
        let lv = Math.max(0, coreLevel || 0);
        if (lv <= 1) return { attackCnt: 15, healCnt: 0, moveCnt: 15, perCreep: 1 };
        // 二级 core 有塔（TOWER_POWER_ATTACK=600，range≤5 满伤，range 20 衰减到
        // 600×(1-TOWER_FALLOFF)=150）。破核爬的生存判据：
        //   · TOUGH 强化**先结算减伤**（XGHO2：伤害×0.3），塔伤 600 → 实际 180；
        //   · HEAL T3（XLHO2）每部件 48/tick：4 部件 192 > 180，塔永远打不穿；
        //   · RANGED T3（XKHO2 ×4）29 部件 = 1160 dps，10 万血 core 87 tick，
        //     且在 range 3 就能输出（近战爬贴脸 1 格才会挨塔最狠的那档）；
        //   · MOVE 15：T3 移动强化（XZHO2）把疲劳生成 ÷4，平原全速只需
        //     MOVE ≥ 非MOVE/4（35/4≈9），15 留余量；道路更是富余。
        // 无 T3 强化时奶量 48 远低于塔伤 180 —— needsT3：派不出强化就不派，
        // 宁可等 lab 攒够化合物也不送死（死亡循环既丢爬又拆不动）。
        return {
            toughCnt: 2, healCnt: 4, rangedCnt: 29, moveCnt: 15, perCreep: 1,
            needsT3: true,
        };
    },
    /**
     * 一级 core 的近战拆核体型：ATTACK:MOVE = 1:1，最高各 15 对，
     * 并按房间能量上限收缩（用户 2026-12-02）。一对 = 130 能量。
     * 低 RCL 出兵房容量 < 1,950 时自动变小，不再因付不起而一只都派不出。
     */
    coreBusterMeleeBody(capacity) {
        let pairCost = BODYPART_COST[ATTACK] + BODYPART_COST[MOVE];
        let pairs = Math.max(1, Math.min(15, Math.floor((capacity || 0) / pairCost)));
        return ManagerCreeps.calcBodyPart({ [ATTACK]: pairs, [MOVE]: pairs });
    },
    /**
     * 外矿房里的 invaderCore 会持续刷 invader 出来打我们的矿工。检测到就派一队去拆。
     *
     * 规模按 core 等级（见 coreBusterPlan）：一级只上 ATTACK；更高等级补 HEAL。
     */
    spawnCoreBuster(targetRoomName, spawnRoom) {
        let harRoom = Game.rooms[targetRoomName];
        if (!harRoom) return;   // 没视野就无从判断，也不该盲派
        let hostileStructures = harRoom.getHostileStructures?.() ?? harRoom.find(FIND_HOSTILE_STRUCTURES);
        let core = hostileStructures.find(e => e.structureType == STRUCTURE_INVADER_CORE);
        if (!core) return;
        // 未部署的 core 打不动（见 CORE_BUSTER_DEPLOY_LEAD 注释），等它临近破防再派。
        // 已破防（被打掉过血）后不受此闸限制，接替兵随时能补。
        if (core.ticksToDeploy !== undefined && core.ticksToDeploy > CORE_BUSTER_DEPLOY_LEAD
            && core.hits >= core.hitsMax) return;

        let busting = spawnRoom.creeps("coreBuster", false).filter(e => {
            let t = e.headTask && e.headTask();
            return t && t.roomName == targetRoomName;
        });
        let plan = pro.coreBusterPlan(core.level);
        if (busting.length >= plan.perCreep) return;
        let body, boostRes = undefined;
        if (plan.rangedCnt) {
            body = ManagerCreeps.calcBodyPart({
                [TOUGH]: plan.toughCnt,
                [HEAL]: plan.healCnt,
                [RANGED_ATTACK]: plan.rangedCnt,
                [MOVE]: plan.moveCnt,
            });
            boostRes = {
                // 键是动作名（"damage" 而非 "tough"）；索引 0/1/2 = T1/T2/T3。
                [BOOST_RES["damage"][2]]: plan.toughCnt * 30,
                [BOOST_RES["heal"][2]]: plan.healCnt * 30,
                [BOOST_RES["rangedAttack"][2]]: plan.rangedCnt * 30,
            };
        } else {
            let capacity = spawnRoom.getEnergyCapacityAvailable
                ? spawnRoom.getEnergyCapacityAvailable() : spawnRoom.energyCapacityAvailable;
            body = pro.coreBusterMeleeBody(capacity);
        }
        let tasks = [UtilsTask.task(core, "coreBuster")];
        if (boostRes) {
            // 塔 (L2+) 对无强化的奶量是碾压：没有 T3 化合物就不派，等 lab。
            if (!global.StationLab || !StationLab.boostAble(spawnRoom, boostRes)) return;
            tasks.unshift(StationLab.generatorBoostResTask(boostRes).head());
        }
        // 拆核优先级高：本 tick 前面经济孵化失败留下的 spawnFailure 不该吞掉
        // 这次尝试（与防守 pre-pass 同口径：只解标记，不动能量缓存）。
        spawnRoom.spawnFailure = false;
        StationHive.trySpawn(spawnRoom, spawnRoom.name, body, "coreBuster", tasks);
    },

    /**
     * 外矿房里的 **invader 塔**（lv2 core 部署后留下，3000 血、射程内 600/tick）：
     * 派一只小近战专职拆掉。体力账：[A15,H10,M15] 450 dps → 塔 ~7 tick 倒；
     * 塔伤 600 - 自奶 120 = 净 -480/tick，4000 血能站 ~8 tick，够拆完。
     * 复用 coreBuster 处理器（taskName 相同，含跨房 -7 / 无部件 -12 的修正），
     * 拆完自回收。
     *
     * **inactive 塔（无主废墟）不拆**（用户 2026-11-08：「inactive 的 tower 等建筑
     * 不用拆，没用的」）：W26N59 是玩家 skyfox 弃坑的房——controller 无主，他的
     * spawn/塔/extension 全部**失效**（塔没有主人的控制器就开不了火）。原逻辑用
     * FIND_HOSTILE_STRUCTURES 抓塔，把这种废墟也当成威胁派 buster 白跑一趟。
     * 只有**塔的主人还控制着房**（能开火）才算真威胁。
     */
    spawnTowerBuster(targetRoomName, spawnRoom) {
        if (spawnRoom.spawnFailure) return;
        let harRoom = Game.rooms[targetRoomName];
        if (!harRoom) return;
        let hostileStructures = harRoom.getHostileStructures?.() ?? harRoom.find(FIND_HOSTILE_STRUCTURES);
        let tower = hostileStructures.find(e => e.structureType == STRUCTURE_TOWER);
        if (!tower) return;
        // 房间 controller 无主（弃坑废墟）⇒ 塔开不了火 ⇒ 不拆、不再派
        if (!harRoom.controller || !harRoom.controller.owner
            || harRoom.controller.owner.username != tower.owner.username) return;
        let busting = spawnRoom.creeps("towerBuster", false).filter(e => {
            let t = e.headTask && e.headTask();
            return t && t.roomName == targetRoomName;
        });
        if (busting.length) return;
        let body = ManagerCreeps.calcBodyPart({ [ATTACK]: 15, [HEAL]: 10, [MOVE]: 15 });
        // 出兵房**永远付不起**时不要再去试。
        //
        // `StationHive.trySpawn` 付不起会置 `spawnFailure = true`，而那个标记是整 tick
        // 粘滞的 —— 排在后面的所有角色（尤其 upgrader）会被一起吞掉。2026-11-05 实测
        // W26N58（容量 2,300）对着 W26N59 的敌方塔每个 pass 都试 4,450 的体型，
        // 于是 upgrader 一整天一只都孵不出来（详见 `StationUpgrade.trySpawnUpgrader`
        // 末尾那段注释）。付不起就别占位：塔留给有大 spawn 的房去拆。
        if (global.Utils && Utils.getBodyEnergyNeed
            && Utils.getBodyEnergyNeed(body) > spawnRoom.getEnergyCapacityAvailable()) return;
        let tasks = [UtilsTask.task(tower, "coreBuster")];
        StationHive.trySpawn(spawnRoom, spawnRoom.name, body, "towerBuster", tasks);
    },
    /**
     * 防守满员闸（用户 10-03 定稿的优先级：主房 → 防守满员 → 外矿按距离）：
     * 只检查调用方传入的矿。生产流程每次只传当前 flag，不把相邻矿绑在一起。
     *
     * 编制（`StationSources.outerDefenseQuota`）＝有威胁的房 2 只起，房里活着的
     * source keeper 更多时按 1 只防守爬对 1 只 keeper 加编（上限 4 = lair 数）；
     * 无威胁的房 0 只。判据复用 roomNeedsDefense（活体敌人 / lair / invaderCore /
     * 失去视野后 OUTER_HOSTILE_MEMORY_TICKS 内的威胁记忆）—— 与
     * StationSources.trySpawnOuterDefenser 派兵用的是同一份判据，两边不会打架。
     *
     * 在役数量走 `StationSources.outerDefenseAssignments`（按任务栈目标房名全局数，
     * 在役 + 在途都算）—— 只数「还站在出兵房里的爬」会永远判不满员，把外矿
     * 生产永久锁死（比原来那个 ReferenceError 更糟）。
     *
     * 注意这只是**派发闸**，不是派兵闸：trySpawnOuterDefenser 在它之前无条件
     * 执行，所以满员闸挡住生产时，防守爬照补，补满即自动放行。
     *
     * 历史：0d55a80 引入这个闸时漏了定义（`allDefendersFull` 从未赋值），exec
     * 每 6 tick 在 else 分支抛一次 ReferenceError，被 HelperError.catchError 吞掉
     * 后**外矿生产整段失效**——keeper / carrier / 矿物链一只都不派，现场表现是
     * 「外矿房一个矿工都没有、主房门口一只搬运爬都没有」，而防守爬（异常之前
     * 派发）看起来还正常。
     */
    outerDefendersFull(spawnRoom, flags, cachedNeed) {
        for (let flag of flags) {
            let roomName = flag.pos.roomName;
            // 该旗子由别的房间负责派发时不计在本房头上
            if (flag.memory.spawnRoom && flag.memory.spawnRoom != spawnRoom.name) continue;
            let room = Game.rooms[roomName];
            if (!(cachedNeed ?? pro.roomNeedsDefense(room, flag))) continue; // 无威胁：直接放行
            let need = StationSources.outerDefenseQuota(room, roomName);
            if (StationSources.outerDefenseAssignments(roomName).length < need) return false;
        }
        return true;
    },
    /**
     * 目标矿区里是否有 `stopRemote*` 旗（= 该矿常驻停用）。
     *
     * 语义与引擎的 `Room.prototype.flags(name)` 一致：**名字前缀**匹配。
     * 但**不依赖视野** —— 遍历 `Game.flags`（旗子一直属于账号，任何房间的旗都读得到），
     * 因为常驻停用必须在失去视野之后仍然生效。
     *
     * 用途：用户 10-08 指示「砍掉更远的那个房间的外矿」来给 CPU 预算腾空间 ——
     * W35N55 离主房 W33N55 隔两房，单程路线 88~125 格（W34N55 只有 43~78），
     * 同样的运力要占一倍的在途时间。用旗子停用是**可逆**的：撤旗即恢复，
     * 而且容器里已存的能量不会消失，将来重新开矿还在。
     */
    hasStopRemoteFlag(targetRoomName) {
        if (!targetRoomName) return false;
        // 记忆停用（用户 2026-12-03）：不依赖旗子，`Memory.stopOuterMines[room]=true`
        // 即可停派并让在役外矿爬回收（E46S29）。
        if (Memory.stopOuterMines && Memory.stopOuterMines[targetRoomName]) return true;
        for (let name in Game.flags) {
            if (name.indexOf("stopRemote") != 0) continue;
            let flag = Game.flags[name];
            if (flag && flag.pos && flag.pos.roomName == targetRoomName) return true;
        }
        return false;
    },
    // 成熟前多久就停派：留够让在役 keeper（1500 tick 寿命）自然退役的余量
    INVADER_CORE_MATURE_WARN: 5000,
    // 核心多久没再被看到就认为已消失（观测者一轮约 100 tick，给足冗余）
    INVADER_CORE_GONE_CLEAR: 3000,
    /**
     * 外矿是否因 Invader Core 被暂停（用户 2026-10-19）。
     *
     * 记忆由 `StationObserver.observeLastRoom` 在**有视野时**就地刷新：
     *   Memory.rooms[room].invaderCore = { lastSeen, deployAt }
     * 规则：
     *   · 核心**存在且快成熟**（deployAt - now ≤ WARN）⇒ 暂停派发（停止外矿）
     *   · 核心**消失足够久**（now - lastSeen > GONE_CLEAR）⇒ 恢复
     * 判据只读 Memory：停派之后爬撤走就没视野了，绝不能依赖调用时刻的可见性。
     */
    invaderCoreBlocks(roomName) {
        let m = Memory.rooms[roomName] && Memory.rooms[roomName].invaderCore;
        if (!m || !m.lastSeen) return false;
        if (Game.time - m.lastSeen > pro.INVADER_CORE_GONE_CLEAR) return false;
        return (m.deployAt || 0) - Game.time <= pro.INVADER_CORE_MATURE_WARN;
    },
    orderOuterMines(room, flags) {
        const rows = [], assignments = new Map();
        let indexed = false;
        const canSpawn = !room.spawn || room.spawn.some(s => !s.spawning
            && !room.spawnedMap?.[s.id] && (!s.isActive || s.isActive()));
        const index = () => {
            for (const role of ["harvestEnergyKeeper", "outerHarvestEnergyCarrier"]) {
                for (const creep of room.creeps(role, false) || []) {
                    const task = creep.headTask?.();
                    if (!task?.roomName || creep.lastTask?.()?.taskName === "recycleCreep"
                        || (role === "outerHarvestEnergyCarrier" && StationSources.outerCarrierRetiring?.(creep))) continue;
                    let a = assignments.get(task.roomName);
                    if (!a) assignments.set(task.roomName, a = {keepers:new Set(), carriers:new Set()});
                    if (task.id) (role === "harvestEnergyKeeper" ? a.keepers : a.carriers).add(task.id);
                }
            }
            indexed = true;
        };
        for (const flag of flags) {
            const target = flag.pos.roomName;
            // This pass runs once per owned room while every flag knows its spawn
            // room. Skip other homes' flags before the per-flag flag/memory scans.
            const assignedHome = flag.memory && flag.memory.spawnRoom;
            if (assignedHome && assignedHome !== room.name && Game.rooms[assignedHome]?.my) continue;
            if (pro.hasStopRemoteFlag(target) || pro.invaderCoreBlocks(target)) continue;
            let home = flag.memory.spawnRoom && Game.rooms[flag.memory.spawnRoom];
            if (!home?.my) {
                const named = Game.rooms[flag.getRoomName()];
                home = named?.my ? named : StationHive.getClosestSpawnRoom(target, 7, 3, 15);
                if (home) flag.memory.spawnRoom = home.name;
            }
            if (!home?.storage || home.name !== room.name) continue;
            if (!Game.rooms[target]) global.OuterInvaderDefense?.settleAbsent(target);
            const retreat = StationSources.outerRetreatCheck?.(target);
            const needsDefense = pro.roomNeedsDefense(Game.rooms[target], flag);
            const needsScout = global.OuterInvaderDefense?.needsScout(target, Game.rooms[target]);
            const sources = Memory.rooms[target]?.[StationSources.stationName];
            let rank = 0;
            if (canSpawn && !retreat && !needsDefense && !needsScout && !(Memory.outerPaused?.[target] > Game.time) && sources) {
                const mines = Object.values(sources).filter(d => d?.id);
                if (mines.length) {
                    if (!indexed) index();
                    const assigned = assignments.get(target);
                    if (mines.some(d=>!assigned?.keepers.has(d.id))) rank = 2;
                    else if (mines.some(d => {
                        if (!d.container || assigned.carriers.has(d.id)) return false;
                        const store = Game.getObjectById?.(d.container)?.store;
                        const capacity = store?.getCapacity?.(RESOURCE_ENERGY) || 2000;
                        return (store?.[RESOURCE_ENERGY] || 0) >= capacity;
                    })) rank = 1;
                }
            }
            rows.push({flag, rank, retreat, needsDefense, needsScout,
                distance:Game.map.getRoomLinearDistance(room.name, target)});
        }
        return rows.sort((a,b) => b.rank - a.rank || a.distance - b.distance);
    },
    /**
     * 外矿优先级闸：本房必须先有至少 1 只正常体型的 home keeper 和 carrier。
     * keeper 只看任务目标为本房的（外矿 keeper 不算）；carrier 只看本地 carrier
     * （outerHarvestEnergyCarrier 不算）。体型按本房容量的满配配置判断。
     */
    homeCoreReady(room) {
        if (!room || !room.my) return false;
        // 精简 VM/分阶段加载时可能没有核心模块：保持旧行为，不能因缺桩而中断。
        if (typeof StationSources == "undefined" || !StationSources
            || typeof StationSources.getHarvesterBodyConfig != "function"
            || typeof StationCarry == "undefined" || !StationCarry
            || typeof StationCarry.getCarrierBodyConfig != "function") return true;
        let bodyCost = body => (body || []).reduce((sum, part) => {
            let type = part && part.type || part;
            return sum + (typeof BODYPART_COST != "undefined" ? BODYPART_COST[type] || 0 : 50);
        }, 0);
        let capacity = room.getEnergyCapacityAvailable
            ? room.getEnergyCapacityAvailable() : (room.energyCapacityAvailable || 0);
        let keeperBody = StationSources.getHarvesterBodyConfig
            ? StationSources.getHarvesterBodyConfig(capacity, false, room.level,
                { lastPowerTime: 0, lastPowerLevel: 0 })
            : [];
        let needWork = (keeperBody || []).filter(part => part == WORK).length;
        if (needWork <= 0) needWork = 1;
        let keeperReady = room.creeps("harvestEnergyKeeper", false).some(creep => {
            let body = creep && creep.body || [];
            if (body.filter(part => (part && part.type || part) == WORK).length < needWork) return false;
            let task = creep.headTask && creep.headTask();
            return task ? task.roomName == room.name : creep.room && creep.room.name == room.name;
        });
        if (!keeperReady) return false;
        // 不再要求「单只达到满配」：三只 28C/14M（42 部件）的总运力已经超过一只
        // 45 部件的满配 carrier，却会把整个外矿策略卡死在入口（E47S29 实测：
        // 3 只 28C home carrier、E48S29 容器 2,000 满、__outerWhy 475 tick 不更新）。
        // 按**总 CARRY 部件数**判定，允许若干小 carrier 合并顶一只满配的运力。
        let carrierNeed = (StationCarry.getCarrierBodyConfig(room) || [])
            .filter(part => (part && part.type || part) == CARRY).length;
        let carrierCarry = room.creeps("carrier", false).reduce((sum, creep) =>
            sum + (creep.body || []).filter(part =>
                (part && part.type || part) == CARRY && (part.hits === undefined || part.hits > 0)).length, 0);
        return carrierNeed > 0 && carrierCarry >= carrierNeed;
    },
    exec(room) {
        // 外矿优先级低于本房核心：没有正常 keeper/carrier 时暂停一切外矿派发。
        if (!pro.homeCoreReady(room)) return;
        const harFlags = ManagerFlags.getFlagsByPrefix("har");
        if (!harFlags.length) return;
        // **不要再加一层 `(Game.time + hashCode) % N` 的节流**（2026-11-05 拆掉）。
        //
        // 调用方本来就有节流：`StrategyHighLevel.exec` 每 economyInterval（7，低桶时 14）
        // tick 才跑一次本房的经济 pass，`StrategyLowLevel` 是 `%3`。在这之上再叠一个
        // `%6`，两个周期互质 ⇒ 真正能走到「补员」那几行的机会只剩约 **1/3 的 pass**。
        //
        // 后果不是「慢一点」，而是**声明的孵化优先级失效**：同一次 pass 里
        // `exec(room)` 排在 `StationUpgrade.spawnUpgrader` **之前**（keeper → carrier →
        // 外矿 → upgrader 的顺序就靠这个调用位置实现），可外矿只有 1/3 的 pass 会真的
        // 去要 spawn，upgrader 每次都在要 ⇒ spawn 一空出来基本都被 upgrader 拿走。
        //
        // 实测（2026-11-05 W26N58，RCL6 单 spawn 房）：
        //   · tick 84080184 spawn **idle**、hive 2300/2300 满，`__outerWhy` 却停在
        //     `try:carry9,avail2300,budget1150@84080144` —— 40 tick 里一次都没试；
        //   · 同期 W26N59 两个矿点：容器 2000/2000 满 + 地面 3,800，另一矿点容器 250
        //     + 地面 2,800，全部在衰减，只有 2 只车（需求公式还差 9 个 CARRY 部件）。
        // 即「spawn 空着、货堆着、缺口算得出来，就是不孵」——典型的周期性闸门互质。
        //
        // 本函数自身是幂等的（路线维护带自己的缓存、补员只是 trySpawn），
        // 所以只留一条「同 tick 别跑两遍」的守卫，代价可忽略
        // （实测整条 `trySpawnOuterHarCarrier` 0.168 CPU，每 pass 一次 ≈ 0.01 CPU/tick）。
        if (room._outerPassTick === Game.time) return;
        room._outerPassTick = Game.time;
        const rows = pro.orderOuterMines(room, harFlags);
        // 拆核专队不受经济闸门影响（用户 2026-12-02：外矿遇到 invader core
        // 及时打掉，ATTACK 近战即可）。invaderCoreBlocks 会把整行矿从 rows 里
        // 剔掉，旧调用点藏在 rows 循环里 ⇒ 有 core 的矿永远派不出拆核队。
        // 必须放在 `if (!rows.length) return` 之前：只剩 core 矿时 rows 为空。
        for (const flag of harFlags) {
            const targetRoomName = flag.pos.roomName;
            const assignedHome = flag.memory && flag.memory.spawnRoom;
            if (assignedHome && assignedHome !== room.name && Game.rooms[assignedHome]?.my) continue;
            if (pro.hasStopRemoteFlag(targetRoomName)) continue;
            if (!flag.memory.spawnRoom) {
                const home = StationHive.getClosestSpawnRoom(targetRoomName, 7, 3, 15);
                if (home) flag.memory.spawnRoom = home.name;
            }
            if (flag.memory.spawnRoom !== room.name) continue;
            pro.spawnCoreBuster(targetRoomName, room);
        }
        if (!rows.length) return;
        // 外矿 defenser 是本房**外矿相关爬里的最高优先**（用户 2026-11-29）：
        // 先把所有受威胁 / 撤退中的矿的防守爬各要一遍，再轮到 reserver、
        // keeper、carrier、矿工、修路。本函数在 StrategyHighLevel 里排在
        // trySpawnHarKeeper / trySpawnCarrier 之后，因此不会挤占主房核心；
        // homeCoreReady 不满足时更是在入口就返回。
        for (const row of rows) {
            if (!row.needsDefense && !row.retreat && !row.needsScout) continue;
            const targetRoomName = row.flag.pos.roomName;
            if (!Memory.rooms[targetRoomName] && !row.needsScout) continue;
            if (Memory.outerPaused && Memory.outerPaused[targetRoomName] > Game.time) continue;
            // 前面的经济孵化可能已置 spawnFailure（本 tick 某次失败），
            // defense 是外矿最高优先，必须给它一次尝试机会；只解标记不动能量缓存。
            room.spawnFailure = false;
            StationSources.trySpawnOuterDefenser(targetRoomName, room,
                row.needsDefense || !!row.retreat);
        }
        // 占矿（用户 2026-12-03）：Memory.contestRooms[room] 显式开启的矿房，
        // 不论对方是否武装都先派小 ATTACK 驻守（armed 时同时保留上面的常规防御）。
        for (const row of rows) {
            const targetRoomName = row.flag.pos.roomName;
            if (!Memory.contestRooms || !Memory.contestRooms[targetRoomName]) continue;
            if (Memory.outerPaused && Memory.outerPaused[targetRoomName] > Game.time) continue;
            StationSources.trySpawnOuterOccupier(targetRoomName, room);
        }
        const carrierRows = [];
        const atHome = room.find(FIND_MY_CREEPS);
        for (const {flag, rank, retreat:outerRetreat, needsDefense:isInvader, needsScout} of rows) {
            if (needsScout) continue; // Unknown combat intel: scout before sending economic creeps.
            let targetRoomName = flag.pos.roomName;
            const spawnRoom = room;
            if (outerRetreat) continue; // intentional raid parking is not a congestion fault
            // 拥堵熔断（用户 10-02 指示）：该矿的爬在主房里原地不动超过
            // OUTER_CONGESTION_TICKS 即视为堵死——先**处决堵路爬**（尸体能量
            // 顺路可捡），再暂停该矿派发一段时间，防止主房门口被钉死、
            // spawn 网络被饿死（实测 11~15 只外矿爬挤在 storage 周边时，
            // 防守接替兵和矿物链全部生成不出来）。暂停到期自动恢复，
            // 再堵再熔断。已在矿区里干活的爬不受影响。
            let stuckCnt = 0;
            atHome.forEach(c => {
                if (c.spawning) return; // 孵化中的爬 pos 不动是正常的：50 部件要 150 tick，
                // 计入 stuckCnt 会凭空堆数、误触发 600 tick 全矿熔断
                let t = c.headTask && c.headTask();
                if (!t || t.roomName != targetRoomName) return;
                const raidWait=c.memory.outerRaidWaitRoom;
                if (raidWait) {
                    if (StationSources.outerRetreatState?.(raidWait)?.npc) { delete c.memory.outerStuck; return; }
                    delete c.memory.outerRaidWaitRoom;
                    delete c.memory.outerStuck;
                }
                let m = c.memory.outerStuck;
                if (m && m.room == c.pos.roomName && m.x == c.pos.x && m.y == c.pos.y
                    && Game.time - m.t >= OUTER_CONGESTION_TICKS) {
                    stuckCnt++;
                    c.suicide();
                } else if (!m || m.room != c.pos.roomName || m.x != c.pos.x || m.y != c.pos.y) {
                    // 记上房间名：原来只有 x/y，跨房同坐标会被当成「没动过」——
                    // 实测据此误读成「防守爬卡了 1076 tick」，其实它是在岗位上驻守。
                    c.memory.outerStuck = { room: c.pos.roomName, x: c.pos.x, y: c.pos.y, t: Game.time };
                }
            });
            if (Memory.outerPaused && Memory.outerPaused[targetRoomName] > Game.time) continue;
            if (stuckCnt >= OUTER_CONGESTION_PAUSE_CNT) {
                // **必须先建好 map 再写**：读取侧原来有 `Memory.outerPaused &&` 守卫，
                // 写入侧却是裸下标赋值。`Memory.outerPaused` 不存在时（第一次触发
                // 熔断就是这种情况）这一行抛
                // `TypeError: Cannot set properties of undefined (setting 'W34N55')`，
                // 被 HelperError.catchError 吞掉不会崩 tick，**但 exec 已经中断** ——
                // 该出兵房的外矿策略从此每 6 tick 死一次，keeper / carrier /
                // 防守爬一只都不派。实测 W33N55（2026-10-04）：4 只防守爬在出兵房
                // 堵死后熔断触发 → 崩 → 外矿搬运爬团灭没人补 → 主房 storage 被抽到
                // **0** → `outerMineStarvesSpawnRoom` 反过来把外矿彻底锁死，
                // 整条链死了几千 tick 直到发现这行。
                if (!Memory.outerPaused) Memory.outerPaused = {};
                Memory.outerPaused[targetRoomName] = Game.time + OUTER_CONGESTION_PAUSE_TICKS;
                continue;
            }
            // A raid latch pauses all civilian recruitment. A confirmed
            // defender win or the observed deadline opens it again.
            if (Memory.rooms[targetRoomName]) {
                // 防守已在循环前的 pre-pass 统一派发（外矿最高优先）；
                // 拆 core 也已在循环前独立派发（不受 invaderCoreBlocks 影响）；
                // 这里只处理 invader 塔（lv2 core 部署后留下）。
                if (!outerRetreat) pro.spawnTowerBuster(targetRoomName, spawnRoom);
            }
            // Scout 只负责首次建立 source Memory。已有坐标、container ID 与路径
            // 后，keeper 本身可以直接走入不可见的矿区；为重新拿视野而多派 scout
            // 会把外矿恢复额外延后一个往返。
            if (!Memory.rooms[targetRoomName]
                || !Memory.rooms[targetRoomName][StationSources.stationName]) {
                let scouter = spawnRoom.creeps("scouter", false).filter(e => {
                    let task = e.headTask();
                    return task && task.roomName == targetRoomName;
                }).head();
                // log(scouter.headTask().roomName)
                if (!scouter) {
                    let tasks = [UtilsTask.taskOutView(flag.id, targetRoomName, undefined, undefined, "scouterToRoom")]
                    StationHive.trySpawn(spawnRoom, spawnRoom.name, [MOVE], "scouter", tasks)
                }
            }
            else {
                // 防守只约束当前矿，不阻塞同主房下独立的安全矿。
                if (!pro.outerDefendersFull(spawnRoom, [flag],
                    isInvader || pro.outerThreatRecent(targetRoomName))) continue;
                let harRoom = Game.rooms[targetRoomName];
                if ((Game.time + spawnRoom.hashCode()) % 30 == 0 && harRoom) {
                    StationSources.update(harRoom)
                }
                // 占矿期暂停该矿经济补员：让别人容器/矿区替我们“养对方”不划算，
                // 清场且控制器归我方后 outerOccupied 过期，自动恢复。
                if (StationSources.outerContested && StationSources.outerContested(targetRoomName)) continue;
                // 普通外矿不依赖当前视野：任务中已有 source 坐标，keeper 会自行
                // 进入目标房。reserve 仍只在看得见 controller 时决策。
                if (!isInvader) {
                    StationSources.trySpawnOuterHarKeeper(targetRoomName, spawnRoom, false);
                }
                else if (harRoom && !harRoom.controller) {
                    // 无 controller 的房间（Source Keeper 房 / 无主中立房）。
                    // 判据是「无 controller」而不是「旗名带 invader」—— 否则没有
                    // lair / invaderCore 的中立房（W35N55）永远走不进这个分支，
                    // 矿工根本不会被派出去。
                    // 只有**真有威胁**时才要求「先有防守爬，再派矿工」。
                    if (isInvader) {
                        let defenser = spawnRoom.creeps("outerHarvestDefenser", false).filter(e => {
                            let task = e.headTask();
                            return task && task.roomName == harRoom.name;
                        }).head()
                        if (!defenser) continue;
                    }
                    StationSources.trySpawnOuterHarKeeper(targetRoomName, spawnRoom, true);
                }
                // 矿物与搬运的派发有一道「盲区闸」：没视野但记忆里刚见过敌人的房
                // （防守爬正在路上），先把采运停下来，免得新爬一只只走进怪堆。
                // 有视野的威胁房不在这里挡 —— 上面 `!harRoom.controller` 分支的
                // continue 已经统一要求「先有防守爬」；普通无威胁房照常派发。
                //
                // 矿物只采**市场价格高**的矿（H / X / L），低价矿不值得占
                // spawn/carrier/防守配置，见 shouldHarvestRemoteMineral 的说明。
                if (harRoom
                    || !isInvader
                    || spawnRoom.creeps("outerHarvestDefenser", false).some(e => {
                        let t = e.headTask();
                        return t && t.roomName == targetRoomName;
                    })) {
                    // Memory.stopOuterMineral = true 一键暂停外矿矿物链的补员
                    // （keeper / carrier / container builder 全部不再生成）。
                    // 在役矿物爬自然老化退役；能量采集线不受影响。
                    if (harRoom && !Memory.stopOuterMineral && global.StationMineral
                        && Memory.rooms[targetRoomName]?.[StationMineral.stationName]) {
                        StationHive.deferSpawn("mineral", () => {
                            if (StationHive.spawnAble(spawnRoom) && pro.shouldHarvestRemoteMineral(targetRoomName)) {
                                StationSources.trySpawnOuterMineralKeeper(targetRoomName, spawnRoom);
                            }
                        });
                    }
                    carrierRows.push({rank,targetRoomName});
                }

            }
        }
        // All safe miner requests have now run. Try to reuse existing trucks
        // before a full bin gets a new one; then preserve urgent carrier order.
        StationSources.rebalanceOuterCarriers?.(room,carrierRows.map(row=>row.targetRoomName));
        let reserved = false;
        for (const {rank,targetRoomName} of carrierRows) {
            if (!rank && !reserved) {
                StationSources.trySpawnReservers?.(room);
                reserved = true;
            }
            StationSources.trySpawnOuterHarCarrier(targetRoomName, room);
        }
        if (!reserved) StationSources.trySpawnReservers?.(room);
    },
    /**
     * 这个外矿房的矿物值不值得采。
     *
     * 矿物之间的价格差一个数量级以上，低价矿（K≈15、Z≈12、U≈9）采回来基本
     * 不值钱，却要占用外矿的 spawn 配额、carrier 运力，在中间九房还要额外
     * 承担 keeper 威胁下的防守成本。所以只采贵矿（H≈205、X≈266、L≈160）。
     *
     * **价格必须取真实市场最低卖价，不能用 StrategyMarketPrice.getResTypeHistory**：
     * 那份缓存严重失真 —— 它对 H 记的是 1.1，而 H 在市场上实际卖 200+。用缓存
     * 会把 H 误判成「廉价矿」而漏采。getAllOrdersCacheList 有 100 tick 缓存，开销可控。
     *
     * 门槛用 Memory.marketSettings.minRemoteMineralPrice 调（默认 120，会选中
     * X / H / L，排除 O / K / Z / U）。
     */
    shouldHarvestRemoteMineral(roomName) {
        let roomMemory = Memory.rooms[roomName];
        let data = roomMemory && roomMemory[StationMineral.stationName];
        if (!data || !data["resType"]) return false;
        let resType = data["resType"];
        let threshold = Number(Memory.marketSettings && Memory.marketSettings.minRemoteMineralPrice || 120);
        let sellList = StrategyMarket.getAllOrdersCacheList(resType, ORDER_SELL).filter(e => e.amount > 0);
        let floor = sellList.length
            ? sellList.reduce((min, o) => Math.min(min, o.price), Infinity)
            : 0;
        if (!(floor > 0)) floor = StrategyMarketPrice.getResTypeHistory(resType);   // 没有挂单时退回历史价
        return floor >= threshold;
    },
}


global.StrategyOuterHarvest = pro;
