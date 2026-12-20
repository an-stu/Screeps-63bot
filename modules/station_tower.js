

Creep.prototype.registerTowerCarryInRoom=function () {
    let room = Game.rooms[this.memory["roomName"]]
    room.used = room.used||{}
    let id = this.headTask().id;
    room.used[id] = (room.used[id] || 0)+this.getPartCnt(CARRY)*50
};

StructureTower.prototype.getDamageTo = function (target){
    let range = this.pos.getRangeTo(target);
    // 塔在本房任意距离都能开火；TOWER_FALLOFF_RANGE(20) 只是伤害衰减封顶，
    // 超出 20 格固定最低 150 伤/座（引擎 tower_power 把距离 clamp 到 20）。
    // 不能再把 >20 格当成 0：那会让 towerDmgOn/canBreak 恒假，塔直接不选目标。
    return global.WarDamageCal ? WarDamageCal.calTowerDamage(range, WarDamageCal.towerMultiplier(this)) : 0
}

let lastAttackCreepMap={}

// 和平房间的敌对扫描/安全模式检查不需要每 tick 全量执行。
// 塔的战术扫描原本就是 ~10 tick 一次；把 checkSafeMode 也降到每 3 tick
// 一次（带房间哈希错峰），敌袭出现时 scanTick 会自动连续运行不受影响。
const TOWER_SCAN_INTERVAL=10;
const SAFE_MODE_CHECK_INTERVAL=3;
// 敌情消失后还要保持多久的「受伤扫描」。见 exec 里的说明。
const PEACEFUL_HEAL_WINDOW=400;
// 全目标都打不穿时：NPC 停火省电；玩家部队每 10 tick 轮换一次目标试探
// （利用对方治疗目标切换不完美）；塔电低于此值不再试探。
const TOWER_PROBE_INTERVAL=10;
const TOWER_PROBE_ENERGY_FLOOR=300;
const MELEE_PROBE_INTERVAL=25;
const MELEE_PROBE_RESERVE=400;
const MELEE_FOLLOW_RESERVE=100;
// shard3 节能：和平房间的塔修间隔从 3 拉到 8 tick，减少塔的
// repair intent（每只塔首个 intent 约 0.2 CPU）与维护扫描频率。
const PEACEFUL_REPAIR_EXTRA = (typeof isSaveCpu !== "undefined" && isSaveCpu) ? 5 : 0;
const meleeDefenseVolley = {};

function towerHealAt(tower, patient) {
    const d=tower.pos.getRangeTo?.(patient)??Math.max(Math.abs(tower.pos.x-patient.pos.x),Math.abs(tower.pos.y-patient.pos.y));
    // Heal falloff: 400 through range 5, 100 from range 20 onward.
    return Math.floor((400-20*Math.min(15,Math.max(0,d-5))) * WarDamageCal.towerMultiplier(tower));
}

let pro={
    stationName:"stationTower",
    needRepairsRoomMap:{},
    towerRepairMap:{},
    lastUpdateMap:{},
    lastActiveMap:{},
    // 每房最后一次见到敌人的 tick，用于判断是否还需要做「受伤扫描」
    lastHostileTimeMap:{},
    update (room) {
        pro.lastUpdateMap[room.name] = (pro.lastUpdateMap[room.name] || 0) - 1;

        if (room.memory?.disableTowerRepair === true) {
            delete pro.needRepairsRoomMap[room.name];
            for (const tower of room.tower || []) delete pro.towerRepairMap[tower.id];
            return;
        }
        let roadNeedRepair = undefined
        if(room.memory.structMap&&room.memory.structMap[STRUCTURE_ROAD]){ // 如果有缓存路只修要缓存的路
            let roadPos = Utils.decodePosArray(room.memory.structMap[STRUCTURE_ROAD])
            roadNeedRepair = {}
            roadPos.forEach(e=>roadNeedRepair[e.x*50+e.y] = 1)
        }

        // 特殊防守房（用户 2026-12-03）：这段时间禁止修路 —— 塔电优先用于
        // 消耗敌人/守墙，道路不进维护列表（SPECIAL_DEFENSE.noRoadRepair）。
        const specialDefense = global.StationDefense && StationDefense.specialConfig
            ? StationDefense.specialConfig(room) : null;
        const noRoadRepair = !!(specialDefense && specialDefense.noRoadRepair);
        // 记录要修理的 东西
        // getStructures() 复用 prototype_room 的每 tick 扫描缓存：同一个
        // refreshRoom tick 里 Defense.update 也要全房结构，省一次重复扫描。
        let repairs = [];
        for (let e of room.getStructures()) {
            if (e.structureType == STRUCTURE_WALL || e.structureType == STRUCTURE_RAMPART) continue;
            // 中立的 StructureTerminalNode（2026-12-16 更新，每房墙格一个）：不可修理，
            // 被敌人打伤时不能进维护表，否则塔的 repair 永远 ERR_INVALID_TARGET 卡在这里。
            if (e.structureType == "terminalNode") continue;
            if (noRoadRepair && e.structureType == STRUCTURE_ROAD) continue;
            if (e.hits >= 10000000) continue;
            if (roadNeedRepair && e.structureType == STRUCTURE_ROAD
                && !roadNeedRepair[e.pos.x * 50 + e.pos.y]) continue;
            let ratio = e.hits / e.hitsMax;
            if (ratio < 0.8) repairs.push({id: e.id, ratio});
        }
        repairs.sort((a, b) => a.ratio - b.ratio);
        pro.needRepairsRoomMap[room.name] = repairs.map(e => e.id);
    },
    priorityMeleeSentry(room) {
        // Team combat runs before StationTower. Use the same tick-local patient for both
        // paths so an earlier attack intent cannot consume the sentry's healing towers.
        const defense = global.MeleeDefense;
        if (!defense?.enabled?.(room)) return;
        if (room._towerSentryPatient?.tick !== Game.time) {
            // A healthy sentry exposed to fire needs a heal intent now, rather
            // than a reaction after the first volley has already resolved.
            let creep = defense.exposedSentry?.(room);
            if (!creep && Game._injuredRoomTick?.[room.name] === Game.time) {
                creep = room.find(FIND_MY_CREEPS, {filter: c => !c.spawning && c.hits < c.hitsMax
                    && defense.isSentry?.(c)}).minBy(c => c.hits/c.hitsMax);
            }
            room._towerSentryPatient = {tick: Game.time, creep};
        }
        return room._towerSentryPatient.creep;
    },
    exec (room){

        // Observe completion even when the next logistics pass is throttled.
        if (room.memory?.refillingTowers) {
            for (const id of Object.keys(room.memory.refillingTowers)) {
                const tower=Game.getObjectById(id);
                if (!tower || tower.store.getFreeCapacity(RESOURCE_ENERGY)===0) delete room.memory.refillingTowers[id];
            }
        }
        const meleeDefense = typeof global !== "undefined" ? global.MeleeDefense : undefined;
        const meleeDefenseEnabled = meleeDefense?.enabled?.(room) === true;
        const strictMeleeTowerWindow = meleeDefenseEnabled || !!room._siege ||
            !!global.StationDefense?.specialConfig?.(room)?.safeZone ||
            !!global.Memory?.crossShardGarrisons?.[room.name]?.active;
        if (!strictMeleeTowerWindow) delete room._meleeDefenseFocus;
        // Keep peaceful repair pacing (tower energy), separate from combat detection.
        const repairEnabled = room.memory?.disableTowerRepair !== true;
        const maintenanceTick = !pro.lastUpdateMap[room.name] || pro.lastUpdateMap[room.name] <= 0;
        const liveInjuredMark = Game._injuredRoomTick && Game._injuredRoomTick[room.name] === Game.time;
        const towerReady = tower => !tower._used && (!tower.store
            || (tower.store[RESOURCE_ENERGY] || 0) >= 10);
        // Local sentries depend on towers, unlike the self-healing garrison. Treat them
        // before making any fire/repair decision, including the first tick after combat.
        // ManagerCreeps already provides this mark, so idle rooms incur no new scan.
        const localSentry = meleeDefenseEnabled && pro.priorityMeleeSentry(room);
        // A marked defender needs an immediate hostile scan even on a
        // throttled shard; peaceful rooms keep the normal cadence.
        const emergencyRepair=room.memory?.combatTowerRepair && !room.controller?.safeMode;
        const scanTick = emergencyRepair || global.taskDispatchThrottle === false || maintenanceTick
            || !!room._siege || !!localSentry || !!room._defenseHits || (strictMeleeTowerWindow && liveInjuredMark);
        let hostiles = scanTick ? room.getHostileCreeps() : undefined;
        if (global.taskDispatchThrottle === false || (Game.time + room.hashCode()) % SAFE_MODE_CHECK_INTERVAL == 0) {
            StationDefense.checkSafeMode(room, hostiles);
        }
        if (scanTick) {
            if (hostiles.length) room._towerCombatTick = Game.time;
            if (maintenanceTick) pro.lastUpdateMap[room.name]=TOWER_SCAN_INTERVAL
            if (global.WarDefenseCore && isCpuFeatureEnabled("combat")) WarDefenseCore.checkNeedDefense(room, hostiles);
            if (localSentry) {
                if (hostiles.length) pro.lastHostileTimeMap[room.name] = Game.time;
                delete room._meleeDefenseFocus;
                room._meleeDefenseHealTick = Game.time;
                for (const tower of room.tower) if (towerReady(tower)) tower.heal(localSentry);
                pro.lastUpdateMap[room.name] = 0; // Recheck immediately, even after a full heal.
                return;
            }
            // Peaceful fast path: no hostiles and no melee-defense/siege window.
            // Skip all combat targeting closures and maps; only heal injured
            // creeps on the existing cadence and service maintenance repairs.
            if (!hostiles.length && !strictMeleeTowerWindow) {
                let injured = undefined;
                let injuredMark = Game._injuredRoomTick && Game._injuredRoomTick[room.name];
                if (injuredMark == Game.time || (pro.lastHostileTimeMap[room.name]||0) + PEACEFUL_HEAL_WINDOW > Game.time) {
                    let damaged = room.find(FIND_MY_CREEPS, {filter:e=>e.hits < e.hitsMax})
                        .concat(room.find(FIND_MY_POWER_CREEPS, {filter:e=>e.hits < e.hitsMax}));
                    injured = damaged.minBy(e=>e.hits/e.hitsMax);
                }
                for (const tower of room.tower) {
                    if (tower._used) continue;
                    if (injured) {
                        if (towerReady(tower)) tower.heal(injured);
                        pro.lastUpdateMap[room.name] = 1;
                        continue;
                    }
                    if (!repairEnabled || !maintenanceTick) continue;
                    if (!pro.needRepairsRoomMap[room.name]) pro.needRepairsRoomMap[room.name] = [];
                    let id = this.towerRepairMap[tower.id] = this.towerRepairMap[tower.id] || pro.needRepairsRoomMap[room.name].shift();
                    let target = Game.getObjectById(id);
                    if (!target || target.hits / target.hitsMax > 0.9) {
                        id = this.towerRepairMap[tower.id] = pro.needRepairsRoomMap[room.name].shift();
                        target = Game.getObjectById(id);
                    }
                    if (target) {
                        tower.repair(target);
                        pro.lastUpdateMap[room.name]=3 + PEACEFUL_REPAIR_EXTRA;
                    }
                }
                pro.lastUpdateMap[room.name] -= 1;
                return;
            }
            if(hostiles.length){
                pro.lastUpdateMap[room.name] = 0;
                hostiles = hostiles.slice().sort((a,b)=>a.hits/a.hitsMax!=b.hits/b.hitsMax?(a.hits/a.hitsMax-b.hits/b.hitsMax):a.hits-b.hits)
            }

            let injured = undefined;
            if(hostiles.length){
                pro.lastHostileTimeMap[room.name] = Game.time;
            }
            // 只在「本房有受伤的己方 creep」时才扫描。
            //
            // 依据：房间内的结构/塔都无法跨房攻击，塔也只能奶**本房**的爬 ——
            // 所以「本房有没有受伤的爬」才是真正的判据。
            //
            // 0.78.38 用的是「本房最近 400 tick 内见过敌人」，那个判据是错的：
            // 外矿战斗全部发生在**外矿房**，主房的 lastHostileTimeMap 永远不会
            // 被打上，于是带伤从外矿回城的 keeper / 防守爬 / 搬运爬一只都奶不到
            //（用户 10-04 报告）。现在改用 ManagerCreeps.init 每 tick 在遍历
            // Game.creeps 时顺手打好的 **Game._injuredRoomTick[房名]**：只有
            // 房里真的站着受伤的爬时才做这两次带 filter 的全房 find，和平房
            // 依旧一次都不扫（省 CPU 的初衷不变），而且对伤害来源完全免疫。
            let injuredMark = Game._injuredRoomTick && Game._injuredRoomTick[room.name];
            const squadAid=hostiles.length&&!room.controller?.safeMode
                ? global.CrossShardGarrison?.towerAssist?.(room) : undefined;
            let healDuty;
            if(squadAid?.patient&&squadAid.deficit>0){
                healDuty=new Set();
                const patient=squadAid.patient;
                let remaining=squadAid.deficit;
                const towers=room.tower.filter(towerReady)
                    .map(tower=>({tower,heal:towerHealAt(tower,patient)})).sort((a,b)=>b.heal-a.heal);
                for(const {tower,heal} of towers){
                    if(remaining<=0)break;
                    if(!(heal>0))continue;
                    healDuty.add(tower);
                    remaining-=heal;
                }
            }
            const invaderOnly = hostiles.length
                && hostiles.every(c => c.owner && c.owner.username === "Invader");
            const urgentMeleeCombatHeal = strictMeleeTowerWindow && hostiles.length
                && injuredMark === Game.time && !squadAid && !invaderOnly;
            if((!hostiles.length
                && (injuredMark == Game.time
                    || (pro.lastHostileTimeMap[room.name]||0) + PEACEFUL_HEAL_WINDOW > Game.time))
                || urgentMeleeCombatHeal){
                let damaged = room.find(FIND_MY_CREEPS, {filter:e=>e.hits < e.hitsMax})
                    .concat(room.find(FIND_MY_POWER_CREEPS, {filter:e=>e.hits < e.hitsMax}));
                if (urgentMeleeCombatHeal) {
                    const isGarrisoned = creep => {
                        const memory=creep.memory||{};
                        return memory.garrisonRoom===room.name
                            || (memory.tasks||[]).some(task=>task?.taskName==="crossShardGarrison"
                                && (task.garrisonRoom||task.roomName)===room.name);
                    };
                    const defenders=damaged.filter(isGarrisoned);
                    if(defenders.length)damaged=defenders;
                }
                injured = damaged.minBy(e=>e.hits/e.hitsMax);
            }

            if(!lastAttackCreepMap[room.name])lastAttackCreepMap[room.name] = {}
            // 优先打奶妈：奶妈不死，坦克被奶住永远打不掉。对整个房间只找一次，
            // 避免每座塔重复 find。
            //
            // ⚠️ 但「优先打奶妈」必须加一道**打不打得穿**的闸（2026-11-25 shard2 E56S29）：
            // 那只 Invader 带 25 个 HEAL（自愈 300 血/tick），而该房只有 1 座塔、
            // 交战距离 21~30 格 ⇒ 每 tick 150 伤（calTowerDamage 对 >20 格一律按 150）
            // ⇒ **永远打不死**。原实现无条件把每一发都喂给它（血在 5,000/4,850 之间摆），
            // 旁边 2-ATTACK+3-RANGED 的小队成员一滴血不掉，把本房 4 只爬打到带伤
            //（一只 2,400→400，另一只 1,000→400）。先在「打得死」的目标里选，
            // 一个都没有才退回老逻辑（此时乱打与专打奶妈等价）。
            // 只统计**本 tick 真的能开火**的塔：塔里至少 10 能量，且没有在本
            // tick 被别的逻辑占用。空塔的 getDamageTo 会把“打得穿”算成假。
            const meleeDamageCache = meleeDefenseEnabled && typeof meleeDefense?.damageOn === "function" ? new Map() : null;
            const meleeDamageOn = (creep) => {
                if (!meleeDamageCache) return 0;
                if (!meleeDamageCache.has(creep)) {
                    const raw=meleeDefense.damageOn(room,creep);
                    meleeDamageCache.set(creep,Number.isFinite(raw)&&raw>0?raw:0);
                }
                return meleeDamageCache.get(creep);
            };
            const rawTowerDmgOn = (creep) => room.tower.reduce((sum,tower) =>
                sum+(towerReady(tower)&&!healDuty?.has(tower)&&tower.getDamageTo?tower.getDamageTo(creep):0),0);
            // Every owned room faces boosted armor, even without a sentry plan.
            // Apply TOUGH once to the combined volley, and reuse it for probes.
            const damage = hostiles.length ? new Map() : null;
            const towerDmgOn = creep => {
                if (!damage.has(creep)) {
                    const raw = rawTowerDmgOn(creep) + meleeDamageOn(creep)
                        + (room._defenseHits?.get(creep) || 0);
                    damage.set(creep, WarDamageCal.afterTough(creep,raw));
                }
                return damage.get(creep);
            };
            const selfHealOf = (creep) => creep.getActiveBodyparts(HEAL) > 0
                ? (creep.possibleHealDamage ? creep.possibleHealDamage(1, false, true) : creep.getActiveBodyparts(HEAL) * 12)
                : 0;
            const healRange = (a, b) => Math.max(Math.abs(a.pos.x - b.pos.x), Math.abs(a.pos.y - b.pos.y));
            // 有效自愈 = 自己的 HEAL + 敌对奶妈能提供的上限治疗：
            //   贴身 = direct heal（12/part），2~3 格 = ranged heal（4/part）。
            // 之前只算贴身的奶妈，3 格外的 ranged heal 被漏掉；五只 hydralisk
            // 互相贴身奶时，单塔 570 伤看似 > 自愈，实际每 tick 被奶回去 576。
            const effectiveHeal = (creep) => {
                let heal = selfHealOf(creep);
                for (let h of hostiles) {
                    if (h === creep || h.getActiveBodyparts(HEAL) <= 0) continue;
                    let range = healRange(h, creep);
                    if (range <= 1) heal += selfHealOf(h);
                    else if (range <= 3) heal += h.possibleHealDamage
                        ? h.possibleHealDamage(3, true, true) : h.getActiveBodyparts(HEAL) * 4;
                }
                return heal;
            };
            const canBreak = (creep) => towerDmgOn(creep) > effectiveHeal(creep);
            const threatOf = (creep) => creep.possibleDamage
                ? creep.possibleDamage(false, 3, true)
                : creep.getActiveBodyparts(ATTACK) + creep.getActiveBodyparts(RANGED_ATTACK);
            const isNpc = (creep) => {
                let owner = creep.owner && creep.owner.username;
                return owner == "Invader" || owner == "Source Keeper";
            };
            const totalTowerEnergy = room.tower.reduce((sum, tower) =>
                sum + (tower.store ? (tower.store[RESOURCE_ENERGY] || 0) : Infinity), 0);
            const safeMode = room.controller && room.controller.safeMode > 0;
            let healer = hostiles.length ? hostiles.find(e => e.getActiveBodyparts(HEAL) > 0) : undefined;
            // 用户 2026-12-07（E53S21）：先打**落单的**——3 格内没有敌对奶妈支援、
            // 且塔能破防的那只。两只大 healer 互相奶能拖很久，先点掉单独行动的
            // DPS 才不会被它一直输出；粘性集火/优先奶妈只用于没有落单目标时。
            const supported = creep => hostiles.some(h => h !== creep
                && h.getActiveBodyparts(HEAL) > 0 && healRange(h, creep) <= 3);
            const isolated = !safeMode && !strictMeleeTowerWindow
                ? hostiles.filter(c => !supported(c) && canBreak(c))
                    .sort((a, b) => (threatOf(b) - threatOf(a)) || (a.hits - b.hits)
                        || String(a.id).localeCompare(String(b.id)))
                : [];
            const lastSticky = lastAttackCreepMap[room.name]
                && hostiles.find(h => h.id === lastAttackCreepMap[room.name].id);
            let focus = undefined;
            let holdFire = false;
            if (safeMode) {
                // Safe Mode 期间敌人打不动我们，塔也不必烧电；
                // 等 sf 结束/我方小队接战后再恢复。
                holdFire = true;
            } else if (healer && !canBreak(healer)) {
                healer = undefined;  // 打不穿的奶妈不是目标
            }
            const previousMeleeTarget = strictMeleeTowerWindow && lastAttackCreepMap[room.name]
                && hostiles.find(h => h.id === lastAttackCreepMap[room.name].id);
            // Finish an exposed frontliner before a supported backline
            // healer. Require the kill even if every reachable heal lands.
            const finish = !holdFire && (meleeDamageCache || room._defenseHits) && !injured && hostiles
                .filter(c => (meleeDamageOn(c) > 0 || room._defenseHits?.has(c))
                    && towerDmgOn(c) >= c.hits + effectiveHeal(c))
                .sort((a,b) => threatOf(b)-threatOf(a) || a.hits-b.hits)[0];
            if (finish) {
                focus = finish;
            } else if (!holdFire && strictMeleeTowerWindow && previousMeleeTarget
                && towerDmgOn(previousMeleeTarget) > 0 && canBreak(previousMeleeTarget)) {
                // Keep a focus that remains breakable, rather than
                // splitting a still-profitable volley as health rankings move.
                focus = previousMeleeTarget;
            } else if (!holdFire && isolated.length) {
                // 粘性目标本身就在落单名单里时保持集火（不逐 tick 重排）；
                // 只有它不再是落单目标（例如两只 healer 互相奶）才换。
                focus = lastSticky && isolated.includes(lastSticky) ? lastSticky : isolated[0];
            } else if (!holdFire && healer) {
                focus = healer;
            } else if (!holdFire && hostiles.length) {
                // 用户 2026-12-04（投到正常房，如 E41S29）：打 Invader 不许每 tick
                // 换目标 —— 上一 tick 集火的目标还活着、仍打得到、且**能破防**
                // 就一直集火到死，不重新排序。
                // 用户 2026-12-09：伤害 < 回复（打不穿）就不要一直打，停火省电。
                const sticky = !strictMeleeTowerWindow && lastAttackCreepMap[room.name]
                    && hostiles.find(h => h.id === lastAttackCreepMap[room.name].id);
                if (sticky && towerDmgOn(sticky) > 0 && canBreak(sticky)) {
                    focus = sticky;
                } else {
                    // 没有（可击穿的）奶妈：先打「正在伤害我们」的那只，威胁相同时先补刀残血的。
                    focus = hostiles.filter(canBreak)
                        .sort((a, b) => (threatOf(b) - threatOf(a)) || (a.hits - b.hits)).head();
                }
                if (!focus) {
                    // 全目标都打不穿：
                    // · NPC 治疗免费可预测 ⇒ 停火省电；
                    // · 玩家部队的治疗目标切换不一定完美 ⇒ 每 10 tick 换一个
                    //   目标试探；如果上次试探的目标确实掉了血，下一 tick 继续
                    //   追打（说明治疗没跟上），否则回到轮换。
                    const last = lastAttackCreepMap[room.name];
                    const lastTarget = last && hostiles.find(h => h.id === last.id);
                    if (lastTarget && last.hits > lastTarget.hits) {
                        // 上一 tick 确实掉血 = 实际伤害压过了治疗，继续追打；
                        // 否则打不穿就停火（NPC 与玩家一样，用户 2026-12-09）。
                        focus = lastTarget;
                    } else if (!hostiles.every(isNpc)
                        && hostiles.length > 1
                        // Strict melee-defense rooms use their measured window,
                        // not this every-ten-tick generic rotation.
                        && !strictMeleeTowerWindow
                        && totalTowerEnergy >= TOWER_PROBE_ENERGY_FLOOR
                        && Game.time % TOWER_PROBE_INTERVAL === 0) {
                        const ordered = hostiles.slice().sort((a, b) =>
                            effectiveHeal(a) - effectiveHeal(b) || a.hits - b.hits);
                        focus = ordered[Math.floor(Game.time / TOWER_PROBE_INTERVAL) % ordered.length];
                    }
                    holdFire = !focus;
                }
            }

            // Strict melee-defense rooms use a measured window below, not the
            // generic every-ten-tick guess. Urgent healing remains first.
            // 用户 2026-12-09：打不穿（塔伤 ≤ 回复）就停火；只有实测掉血
            // 才继续追打，不再无限消耗。

            // The opt-in cross-shard garrison scores the same target for all
            // RA defenders. Join that volley instead of splitting tower fire.
            const squadFocus = hostiles.length && typeof global !== "undefined" && global.CrossShardGarrison?.towerFocus?.(room);
            if (!safeMode && !finish && squadFocus && hostiles.includes(squadFocus)) {
                // A W31 garrison focus is a preference, not permission to
                // override Safe Mode or a target the towers cannot break. If
                // it is breakable, join the squad; otherwise retain any
                // already-proven tower focus (or keep fire held).
                if (!strictMeleeTowerWindow || (!safeMode && (canBreak(squadFocus)
                    || (totalTowerEnergy >= 10 && global.CrossShardGarrison?.towerFocusIsBreakable?.(room,squadFocus))))) {
                    focus = squadFocus;
                    holdFire = false;
                }
            }
            // Invader waves: keep every tower on a breakable target until it
            // dies. Only when nothing can be broken (holdFire) may towers heal
            // wounded friendlies instead of alternating attack/heal.
            if (invaderOnly && !focus && injuredMark === Game.time) {
                let damaged = room.find(FIND_MY_CREEPS, {filter:e=>e.hits < e.hitsMax})
                    .concat(room.find(FIND_MY_POWER_CREEPS, {filter:e=>e.hits < e.hitsMax}));
                injured = damaged.minBy(e=>e.hits/e.hitsMax);
            }

            // Do not spend a discretionary probe when the gate is about to fall.
            const criticalGate = room._siege?.targets?.some(t=>t.damage && t.ttl<30);
            let probeMode, measuredShots=0;
            if (strictMeleeTowerWindow) {
                if (safeMode || !hostiles.length) delete meleeDefenseVolley[room.name];
                else if (!injured && !focus) {
                    const state=meleeDefenseVolley[room.name] ||= {};
                    const readyWith=reserve=>room.tower.filter(t=>towerReady(t)
                        && (t.store?.[RESOURCE_ENERGY]||0)>=reserve).length>=2;
                    const last=state.lastShot;
                    const observed=last?.tick===Game.time-1
                        && hostiles.find(c=>c.id===last.id&&c.hits<last.hits&&!isNpc(c));
                    if (observed && readyWith(MELEE_FOLLOW_RESERVE)
                        && (!squadFocus || observed===squadFocus)) {
                        focus=observed;
                        probeMode="follow";
                    } else if (!criticalGate && readyWith(MELEE_PROBE_RESERVE)
                        && (!room.storage || room.storage.store?.[RESOURCE_ENERGY] || room.terminal?.store?.[RESOURCE_ENERGY])
                        && (Game.time+room.hashCode())%MELEE_PROBE_INTERVAL===0) {
                        // Probe against the target's own heal only. Enemy
                        // support can make the normal model pessimistic even
                        // when this measured volley can still realize damage.
                        const possible=hostiles.filter(c=>!isNpc(c)
                                &&towerDmgOn(c)>selfHealOf(c)
                            && (!squadFocus||c===squadFocus))
                            .sort((a,b)=>(towerDmgOn(b)-selfHealOf(b))-(towerDmgOn(a)-selfHealOf(a))
                                || a.hits-b.hits || String(a.id).localeCompare(String(b.id)));
                        const cursor=possible.findIndex(c=>c.id===state.previousProbe);
                        if(possible.length){
                            focus=possible[(cursor+1)%possible.length];
                            probeMode="probe";
                        }
                    }
                    // Only a fresh probe whose HP actually fell is followed;
                    // a zero-loss probe waits for the next 25-tick window.
                }
            }

            if (strictMeleeTowerWindow) {
                if (!safeMode && !injured && focus) room._meleeDefenseFocus=focus;
                else delete room._meleeDefenseFocus;
            }

            // One repair intent for a confirmed hit. Preserve dedicated healing
            // and kill volleys. A small extension cannot wait for a full 800.
            let repairTower, casualty;
            if (emergencyRepair && hostiles.length && (!focus || probeMode==="probe" || injured)) {
                const available=room.tower.filter(t=>towerReady(t)&&!healDuty?.has(t));
                if (available.length>(injured?1:0)) {
                    const types=["spawn","tower","terminal","storage","extension","rampart"];
                    for (const event of room.getEventLog()) {
                        if (event.event!==EVENT_ATTACK || !hostiles.some(c=>c.id===event.objectId)) continue;
                        const s=Game.getObjectById(event.data.targetId);
                        if (!s?.my || !types.includes(s.structureType)
                            || (room.memory.deferNukeRebuild && global.StationWork?.inNukeBlast?.(room,s.pos))) continue;
                        const hit=event.data.damage||0;
                        if (s.hitsMax-s.hits<Math.min(480,s.hitsMax*0.4) && s.hits>hit*3) continue;
                        if (s.structureType==="rampart" && (s.hits>Math.max(20000,hit*20)
                            || global.StationSiege?.isWorkerCovering?.(room,s))) continue;
                        if (!casualty || types.indexOf(s.structureType)<types.indexOf(casualty.structureType))
                            casualty=s;
                    }
                    if (casualty) repairTower=available.minBy(t=>Math.max(
                        Math.abs(t.pos.x-casualty.pos.x),Math.abs(t.pos.y-casualty.pos.y)));
                }
            }
            room.tower.filter(e=>!e._used).forEach(tower => {
                if (tower===repairTower) {
                    tower.repair(casualty);
                    return;
                }

                if(healDuty?.has(tower)){
                    tower.heal(squadAid.patient);
                    return;
                }
                if(injured){
                    if (!strictMeleeTowerWindow || towerReady(tower)) tower.heal(injured)
                    pro.lastUpdateMap[room.name]=1
                    return;
                }

                if(hostiles.length){
                    if (focus&&towerReady(tower)) {
                        const ret=tower.attack(focus);
                        if(probeMode&&ret===0)measuredShots++;
                        lastAttackCreepMap[room.name] = focus
                    } else if (repairEnabled && towerReady(tower) && typeof global !== "undefined" && global.StationSiege?.towerRepair(room,tower)) {
                        return;
                    } else if (holdFire) {
                        // 打不穿：留着电，等目标进入 ≤5 格（600 伤）或奶妈离开，
                        // 或 garrison 的 squadFocus 把多只爬的火力合起来。
                    }
                    return;
                }

                if (!repairEnabled || !maintenanceTick) return;
                if (!pro.needRepairsRoomMap[room.name]) pro.needRepairsRoomMap[room.name] =[]
                let id = this.towerRepairMap[tower.id] = this.towerRepairMap[tower.id] || pro.needRepairsRoomMap[room.name].shift();
                let target = Game.getObjectById(id)
                if (!target||target.hits / target.hitsMax > 0.9) {
                    id = this.towerRepairMap[tower.id] = pro.needRepairsRoomMap[room.name].shift();
                    target = Game.getObjectById(id)
                }
                if(target){
                    tower.repair(target)
                    // HelperVisual.commonText(tower.room.name,target.hits/target.hitsMax,target)
                    // Peaceful repairs do not need to run every tick. Hostile
                    // rooms set the interval back to zero above.
                    pro.lastUpdateMap[room.name]=3 + PEACEFUL_REPAIR_EXTRA
                }
            })
            if(probeMode&&measuredShots>0){
                const state=meleeDefenseVolley[room.name] ||= {};
                state.lastShot={tick:Game.time,id:focus.id,hits:focus.hits};
                if(probeMode==="probe")state.previousProbe=focus.id;
            }
        }
        pro.lastUpdateMap[room.name] -= 1
    },
    /** 房间当前是否有 Invader 活体（用户 2026-11-26：有敌时塔优先补能）。 */
    invaderThreat(room) {
        if (!room) return false;
        if (typeof global !== "undefined" && global.CrossShardGarrison?.towerSupplyUrgent?.(room)) return true;
        let hostiles = room.getHostileCreeps
            ? room.getHostileCreeps() : room.find(FIND_HOSTILE_CREEPS);
        // A scout alone must not preempt hive logistics. Reuse the same
        // emergency delivery pipeline for armed players and their support.
        return (hostiles || []).some(c => c?.owner && (c.owner.username === "Invader"
            || c.owner.username !== "Source Keeper" && !c.spawning && c.body?.some(p =>
                p.hits > 0 && (p.type === "attack" || p.type === "ranged_attack" || p.type === "heal"))));
    },
    needsRefill(room,tower) {
        const energy=tower.store[RESOURCE_ENERGY]||0;
        const threshold=room.memory?.towerRefillAt;
        if (!Number.isFinite(threshold)) return energy+(room.used?.[tower.id]||0)<=600;
        const capacity=tower.store.getCapacity?.(RESOURCE_ENERGY)||1000;
        const active=room.memory.refillingTowers ||= {};
        if (energy>=capacity) delete active[tower.id];
        else if (energy<=threshold) active[tower.id]=true;
        return !!active[tower.id] && !room.used?.[tower.id] && !tower._reliefDelivery;
    },
    generatorFillEnergyTasks(roomName){
        let room = Game.rooms[roomName.name||roomName]
        return room.tower.filter(e=>pro.needsRefill(room,e)).map(e=>
            [UtilsTask.task(e,"fillRes","registerTowerCarryInRoom",{resType:RESOURCE_ENERGY})]
        )
    }


};



global.StationTower=pro;
