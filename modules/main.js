// Measure before main_mount touches Memory or evaluates any dependencies.
// The engine work before the first getUsed() is reported separately.
const coldBoot = Game.shard.name === "shard3" ? {
    tick: Game.time, bucket: Game.cpu.bucket, beforeMain: Game.cpu.getUsed()
} : null;
if (coldBoot) {
    void global.Memory; // trigger the first lazy Memory read in its own phase
    coldBoot.memory = Game.cpu.getUsed() - coldBoot.beforeMain;
}
require("main_mount");
if (coldBoot) coldBoot.mount = Game.cpu.getUsed() - coldBoot.beforeMain - coldBoot.memory;
Logger.info("Core", "Script reload", "bucket", Game.cpu.bucket, "version", RUNTIME_PROFILE.version);

const CPU_PROFILE_INTERVAL = 97;
const OPTIONAL_CPU_OFFSETS = {marketAutoBuy:19, autoPlanner:7, visual:3};
const COLD_CPU_TICKS = 50;
let coldOptionalTick;
function canRunColdOptional(minAge) {
    if (!coldBoot) return true;
    const age = Game.time - coldBoot.tick;
    if (age >= COLD_CPU_TICKS) return true;
    // At most one background job starts per warmup tick. Leave a small margin
    // instead of starting an expensive job after the primary loop hit the cap.
    if (age < minAge || coldOptionalTick === Game.time || Game.cpu.getUsed() >= Game.cpu.limit - 2) return false;
    coldOptionalTick = Game.time;
    return true;
}
/**
 * Power creep 每 tick 执行（0.78.184 取消节流）。
 *
 * 历史：最初隔 tick 执行省 ~0.5 CPU/tick（12 只 × ~0.04/次），后来加到 3。
 * 但 3-tick 节流让 PC 移动速度降到 1/3 —— PWR_REGEN_SOURCE 的 PC 从
 * powerSpawn 走到 source（~20 格）需要 60 real tick，而 OP_SOURCE_WAIT_TIME
 * 只给了 50 tick 的提前量 ⇒ **每次换代必然 ~10 tick 的 buff 空档**（实测
 * W26N59 双源的 REGEN 覆盖率 <97%）。用户 11-03：PC 应满速移动、无缝衔接。
 *
 * 取消节流的 CPU 代价：12 只 PC 每 tick 跑一遍 ≈ 0.85 CPU/tick（含移动+
 * 冷却检查）。PWR_REGEN_SOURCE 的 2× 源产（+10/tick/源）远超此开销。
 * 技能冷却期间 PC 只做冷却检查 + moveTo（引擎内置路径缓存），CPU 开销可控。
 */
const POWER_CREEP_TICK_INTERVAL = 1;
function shouldRunPowerCreeps() {
    return Game.time % POWER_CREEP_TICK_INTERVAL == 0;
}

function isShard3OptionalCpuPauseActive() {
    return Game.shard?.name === "shard3" && (MIN_CPU || Game.cpu.bucket < 5000);
}

function runningResourceMission(creep) {
    if (Game.shard?.name!=="shard3") return false;
    const role=creep.memory?.role;
    return role==="harDeposits" || role==="carrierDeposits" || role==="depositDefender"
        || role==="depositRangedGuard" || role==="PBer" || role==="PBCarrier";
}

function resumeResourceMission(creep) {
    const task=creep.lastTask?.();
    if (task?.taskName==="doNothing" && task.waitForOptionalCpu===true) creep.popTask();
}

function shouldRunShard3AutoBuy() {
    return !isShard3OptionalCpuPauseActive() || Math.floor(Game.time / 100) % 3 === 0;
}

function evacuateNukeRooms(objects) {
    if (!Game._nukeEvacuationSweep) return;
    const evacuate = unit => StationDefense.nukeEvacTick(unit);
    HelperError.runEach(objects.creeps, evacuate);
    HelperError.runEach(objects.powerCreeps, unit => unit.ticksToLive && evacuate(unit));
}

let pro = {
    init() {
        // Preserve the manual switch while entering low-CPU mode early enough
        // to protect the 20 CPU baseline from a draining bucket.
        // MIN_CPU 滞回：进入 <2000、退出 ≥2400。原来无滞回时 bucket 在 2000
        // 线上逐 tick 翻转（实测 1997↔2005），角色过滤/经济间隔随 tick 抖动。
        // global 跨 tick 持久（重载才清零），天然可做粘滞位。
        MIN_CPU = isSaveCpu && (!!Memory.mincpu || (MIN_CPU ? Game.cpu.bucket < 2400 : Game.cpu.bucket < 2000));
        // 每 tick 重读开关，修改 Memory.taskDispatchThrottle 后下一 tick 生效。
        taskDispatchThrottle = isSaveCpu && Memory.taskDispatchThrottle !== false;
        if (MIN_CPU && Game.time % 100 == 0) Logger.log("Core", "warning : min cpu on")
        let objects = getTickObjects();
        if (global.StationDefense?.prepareNukeEvacuation)
            Game._nukeEvacuationSweep = StationDefense.prepareNukeEvacuation(objects.rooms);
        objects.rooms.forEach(room => room.used = {});
        if (global.ManagerCrossShard && isCpuFeatureEnabled("crossShard")) HelperError.catchError(() => ManagerCrossShard.init());
        if (global.ManagerMissions) HelperError.catchError(() => ManagerMissions.init());// 依赖 ManagerCrossShard
        HelperError.catchError(() => ManagerCreeps.init());
        HelperError.catchError(() => ManagerRooms.init());
        HelperError.catchError(() => ManagerFlags.init());
        if (global.StrategyDeposits && isCpuFeatureEnabled("deposits") && ManagerFlags.hasPrefix("deposit")) {
            HelperError.catchError(() => StrategyDeposits.cleanFlag(), "depositFlagCleanup");
        }
    },
    exec() {
        let objects = getTickObjects();
        let cpuProfile = Game._coreCpuProfile;
        let phaseStart = cpuProfile ? Game.cpu.getUsed() : 0;
        HelperError.runEach(objects.creeps, e => e.execRegFun());
        // power creep 的 task 也只有在非低桶时跑：它们等的是技能冷却（分钟级），
        // 而实测 `power:OPF` 单项 ~1~2 CPU/tick —— 桶到 MIN_CPU 线以下时先冻掉。
        if (!MIN_CPU && shouldRunPowerCreeps()) HelperError.runEach(objects.powerCreeps, e => e.ticksToLive && e.execRegFun());
        if (cpuProfile) {
            cpuProfile.registration = Game.cpu.getUsed() - phaseStart;
            phaseStart = Game.cpu.getUsed();
        }

        // 出击！
        if (global.teamL2 && isCpuFeatureEnabled("combat") && ManagerFlags.hasAnyPrefix(["teamL1","teamL2","teamL4"])) HelperError.catchError(() => teamL2.exec());
        if (global.StrategyAtkl2 && isCpuFeatureEnabled("combat") && ManagerFlags.hasPrefix("l2")) HelperError.catchError(() => StrategyAtkl2.exec());
        // RaL teams are offensive actions. They used to bypass the combat
        // switch, so an emergency combat pause could still enqueue combat
        // creeps every three ticks.
        if (global.TeamRaL1 && isCpuFeatureEnabled("combat")
            && ManagerFlags.hasAnyPrefix(["raL1", "raL2", "raL3", "raL4", "raL5", "raL7"])) {
            HelperError.catchError(() => TeamRaL1.exec());
        }
        // Cross-shard RaL flags live on the target shard and only enqueue a
        // spawn request on the origin shard. Keep that path alive when this
        // shard has combat paused but crossShard enabled; local RaL spawns
        // remain behind the combat switch above.
        if (global.TeamRaL1 && !isCpuFeatureEnabled("combat")
            && isCpuFeatureEnabled("crossShard")
            && ManagerFlags.hasAnyPrefix(["raL1", "raL2", "raL3", "raL4", "raL5", "raL7"])) {
            HelperError.catchError(() => TeamRaL1.execCrossShard());
        }
        if (global.WarDefenseCore && isCpuFeatureEnabled("combat") && ManagerFlags.hasAnyPrefix(["defense","defenseAH","defenseRA"])) HelperError.catchError(() => WarDefenseCore.exec());
        if (global.WarPowerCreepOperator && isCpuFeatureEnabled("combat") && ManagerFlags.hasAnyPrefix(["disCtrl","OPSCarry","PCAtk","showDisSpawn"])) HelperError.catchError(() => WarPowerCreepOperator.exec());
        // 跨 shard T3 RA 驻守由 Memory.crossShardGarrisons 显式开启；目标 shard 上
        // 只写 audit（combat 开关在 shard2 可以是 false，但驻守爬的任务仍会执行）。
        if (global.CrossShardGarrison && isCpuFeatureEnabled("crossShard")
            && Memory.crossShardGarrisons) HelperError.catchError(() => CrossShardGarrison.exec());
        if (global.RaL6Keeper && isCpuFeatureEnabled("crossShard"))
            HelperError.catchError(() => RaL6Keeper.exec(), "raL6Keeper");
        // 配置资源
        let warTeamEnabled = global.WarTeamFlag && isCpuFeatureEnabled("combat")
            && ManagerFlags.hasAnyPrefix(["f4team","f2team","spawnTeam","target","team","r4","r1","a4","a2","w2"]);
        if (warTeamEnabled) HelperError.catchError(() => WarTeamFlag.exec());
        else if (global.StrategyPowerBank && isCpuFeatureEnabled("powerBank") && ManagerFlags.hasPrefix("spawnTeam"))
            HelperError.catchError(() => StrategyPowerBank.execSpawnTeams());
        if (global.WarAttackRoom && isCpuFeatureEnabled("combat") && ManagerFlags.hasPrefix("warAttackRoom")) HelperError.catchError(() => WarAttackRoom.exec());
        if (cpuProfile) {
            cpuProfile.commands = Game.cpu.getUsed() - phaseStart;
            phaseStart = Game.cpu.getUsed();
        }
        // 本地 NPC 车队 salvage 的派发放在经济 pass **之前**：economy 的 spawn
        // 会把这个 tick 的孵化名额全部占满（spawnFailure 粘滞），排在后面的
        // scouter/搬运工永远抢不到窗口（2026-12-04 E30S30 实测）。它只在
        // watch 配置且窗口内才行动，平时零开销。
        if (global.StrategyNpcConvoy && typeof StrategyNpcConvoy.execLocal === "function") {
            HelperError.catchError(() => StrategyNpcConvoy.execLocal(), "npcConvoyLocal");
        }
        // 占领/援建爬的孵化也放在经济 pass **之前**（用户 2026-12-06 E41S19）：
        // 出兵房只有一个 spawn 时，economy 会在 claim 之前把空闲 spawn 全部占满，
        // claimer（3 部件、9 tick）连续 300+ tick 抢不到窗口，claim 看起来「没反应」。
        // claim 只在有 claim 旗时执行，平时零开销。
        if (global.StrategyClaim && isCpuFeatureEnabled("claim") && ManagerFlags.hasPrefix("claim")) {
            HelperError.catchError(() => StrategyClaim.exec(), "claim");
        }
        if (cpuProfile) {
            cpuProfile.roomDetails = {};
            HelperError.runEachProfiled(objects.rooms, room => ManagerRooms.exec(room), room => room.name, cpuProfile.roomDetails);
        } else HelperError.runEach(objects.rooms, room => ManagerRooms.exec(room));
        if (global.ResourceDispatch) HelperError.catchError(() => ResourceDispatch.admitSightings(), "resourceAdmission");
        if (cpuProfile) {
            cpuProfile.rooms = Game.cpu.getUsed() - phaseStart;
            phaseStart = Game.cpu.getUsed();
        }
        if (global.StrategyNpcConvoy && StrategyNpcConvoy.enabled()) {
            HelperError.catchError(() => StrategyNpcConvoy.exec());
        }
        if (global.StrategyNpcConvoy && Memory.npcConvoySalvage) {
            HelperError.catchError(() => StrategyNpcConvoy.execSalvage(), "npcConvoySalvage");
        }
        // 低频 scouter 监视 E40S30/E50S30（shard2；有 observer 时自动改走 observer）。
        if (global.StrategyNpcConvoy && typeof StrategyNpcConvoy.execScoutWatch === "function") {
            HelperError.catchError(() => StrategyNpcConvoy.execScoutWatch(), "npcConvoyScout");
        }
        if (global.StrategyNpcConvoy && typeof StrategyNpcConvoy.execSalvageIntel === "function") {
            HelperError.catchError(() => StrategyNpcConvoy.execSalvageIntel(), "npcConvoyIntel");
        }
        // Blueprint rendering is an explicit, user-created Flag action. Keep
        // it outside the 25-tick auto-planner cadence so it remains visible,
        // while adding no cost at all when the Flag is absent.
        if (global.ManagerAutoPlanner && Game.flags.showBlueprint) {
            HelperError.catchError(() => ManagerAutoPlanner.showRoom());
        }
        if (global.StationSources && Memory.visualOuterRoad) {
            HelperError.catchError(() => StationSources.drawOuterRoadDebug());
        }
        if (global.StrategyTradeCrossShard && isCpuFeatureEnabled("crossShard") && isCpuFeatureEnabled("crossShardTrade")) HelperError.catchError(() => StrategyTradeCrossShard.exec());
        if (global.StrategyClaimCrossShard && isCpuFeatureEnabled("crossShard") && isCpuFeatureEnabled("claimCrossShard") && ManagerFlags.hasPrefix("claimCrossShard")) HelperError.catchError(() => StrategyClaimCrossShard.exec());
        // 占领后建设配置按目标房间保存，兼容旧版单房配置。
        if (global.StrategyBuildCrossShard && isCpuFeatureEnabled("crossShard")
            && (Memory.crossShardBuild || Memory.crossShardBuilds)) HelperError.catchError(() => StrategyBuildCrossShard.exec());
        if (global.StrategyCrossShardSupply && isCpuFeatureEnabled("crossShard"))
            HelperError.catchError(() => StrategyCrossShardSupply.exec(), "crossShardSupply");
        if (global.StrategyCrossShardHaul && isCpuFeatureEnabled("crossShard")
            && Memory.crossShardHauls) HelperError.catchError(() => StrategyCrossShardHaul.exec());
        if (global.StrategyScouter && isCpuFeatureEnabled("scouter") && ManagerFlags.hasPrefix("moveto")) HelperError.catchError(() => StrategyScouter.exec());
        if (global.StrategyFactoryPowerCreep) HelperError.catchError(() => StrategyFactoryPowerCreep.exec());
        if (global.StrategyCleanBuild && isCpuFeatureEnabled("cleanBuild") && ManagerFlags.hasPrefix("cleanBuild")) HelperError.catchError(() => StrategyCleanBuild.exec());
        if (global.StrategyBlockRoom && isCpuFeatureEnabled("blockRoom") && ManagerFlags.hasPrefix("blockRoom")) HelperError.catchError(() => StrategyBlockRoom.exec());
        global.StationHive?.runDeferredSpawns?.();
        if (cpuProfile) {
            cpuProfile.flagStrategies = Game.cpu.getUsed() - phaseStart;
            phaseStart = Game.cpu.getUsed();
        }

        // Life-saving movement comes after strategy intents, before ordinary
        // tasks, and outside all role/CPU throttles.
        evacuateNukeRooms(objects);
        // MIN_CPU 下按 ROLE_PRIORITY 过滤：只停被显式标成负数的角色。
        // 原写法 `ROLE_PRIORITY[e.memory.role] > 0` 对未列出的角色是
        // `undefined > 0 === false`，会把 reserver / harvestMineralKeeper /
        // outerHarvestEnergyCarrier / minRoomWorker / pillager 等一起静默冻死
        // （没有任何日志），而 ROLE_PRIORITY 里只有 worker(-5)/upgrader(-10) 是
        // shard3 限制新开工，已出勤的资源爬继续执行原任务。
        let activeCreeps = objects.creeps.filter(e => {
            if (e._nukeEvacHandled === Game.time) return false;
            const mission=runningResourceMission(e);
            if (mission) resumeResourceMission(e);
            if (MIN_CPU && !ROLE_PRIORITY_ALLOWED(e.memory.role) && !mission) {
                // Do not count repairs or retreat intents that the CPU filter would discard.
                const siege = e.room?._siege;
                if (!siege || (!siege.repairs?.jobs.has(e) && siege.safe(e.pos))) return false;
            }
            return shouldRunCreep(e);
        });
        if (cpuProfile) {
            cpuProfile.unitRoles = {};
            if (!MIN_CPU && shouldRunPowerCreeps()) HelperError.runEachProfiled(objects.powerCreeps, e => e._nukeEvacHandled === Game.time || e.spawning || (e.ticksToLive && e.execLastTask()), e => "power:" + (e.memory.role || "unknown"), cpuProfile.unitRoles);
            HelperError.runEachProfiled(activeCreeps, e => e.spawning || e.execLastTask(), e => e.memory.role || "unknown", cpuProfile.unitRoles);
        } else {
            if (!MIN_CPU && shouldRunPowerCreeps()) HelperError.runEach(objects.powerCreeps, e => e._nukeEvacHandled === Game.time || e.spawning || (e.ticksToLive && e.execLastTask()));
            HelperError.runEach(activeCreeps, e => e.spawning || e.execLastTask());
        }
        if (cpuProfile) {
            cpuProfile.unitTasks = Game.cpu.getUsed() - phaseStart;
            phaseStart = Game.cpu.getUsed();
        }

        // 孵化格腾位（用户 2026-12-06，shard2 E51S29）：spawn 卡在 remainingTime 0
        // 时，把占着仅有的孵化格的爬挪开一格。必须放在 creep 任务执行**之后**：
        // 引擎同一 tick 先结算 movement 再跑 spawn tick，覆盖掉它们本 tick 的
        // 移动意图才能让 _born-creep 看到空格。
        if (global.StationHive && StationHive.rescueWaitingSpawns)
            HelperError.catchError(() => StationHive.rescueWaitingSpawns(objects.rooms), "spawnHatchRescue");

        // These jobs do not keep creeps alive or defend a room. Spread them
        // over several ticks and make them independently switchable in Memory.
        if (!MIN_CPU && global.StrategyMarket && isCpuFeatureEnabled("market") && HelperCpuUsed.shouldRun(10)
            && canRunColdOptional(8)) {
            let batch = Math.floor(Game.time / 10) % 4;
            const fast=Game.shard.name==="shard2";
            for(let index=fast?0:batch;index<objects.rooms.length;index+=fast?1:4){
                const room=objects.rooms[index], salesOnly=index%4!==batch;
                if (salesOnly && (!room.terminal || room.terminal.cooldown || room.terminal._send
                    || !Object.keys(room.terminal.store).some(k=>room.terminal.store[k]>0 && COMMODITIES[k]?.level>=3))) continue;
                HelperError.catchError(() => StrategyMarket.exec(room,salesOnly),room.name);
            }
        }
        if (!MIN_CPU && global.StrategyMarket && isCpuFeatureEnabled("market")
            && HelperCpuUsed.shouldRun(100, OPTIONAL_CPU_OFFSETS.marketAutoBuy) && shouldRunShard3AutoBuy()
            && canRunColdOptional(32))
            HelperError.catchError(() => StrategyMarket.autoBuy());
        // Migrate existing roads independently of the optional full planner.
        // At most one room per slot, only with spare CPU; never replan buildings.
        const workTileInterval = Game.cpu.bucket <= 6000 ? 13 : 5;
        if (!MIN_CPU && global.ManagerAutoPlanner && (!taskDispatchThrottle || Game.time % workTileInterval === 4)
            && (!isSaveCpu || Game.cpu.bucket > 3000) && Game.cpu.getUsed() < Game.cpu.limit && canRunColdOptional(16))
            HelperError.catchError(() => ManagerAutoPlanner.updateWorkTileRoads(objects.rooms), "workTileRoads");
        if (!MIN_CPU && global.ManagerAutoPlanner && isCpuFeatureEnabled("autoPlanner")
            && (Game.flags.autoBlueprint || Game.flags.saveBlueprint)
            && (!isSaveCpu || Game.cpu.bucket >= 6000)
            && (!taskDispatchThrottle || HelperCpuUsed.shouldRun(25, OPTIONAL_CPU_OFFSETS.autoPlanner))
            && canRunColdOptional(24))
            HelperError.catchError(() => {
                let plannerStart = Game.cpu.getUsed();
                ManagerAutoPlanner.exec();
                let used = Game.cpu.getUsed() - plannerStart;
                let health = Memory.codeHealth = Memory.codeHealth || {};
                let stats = health.autoPlanner = health.autoPlanner || {samples:0,total:0,max:0};
                stats.samples++;
                stats.total += used;
                stats.average = stats.total / stats.samples;
                stats.last = used;
                stats.max = Math.max(stats.max, used);
                stats.lastTick = Game.time;
            });
        // 闲聊：让 creep 说话（气泡），语料来自 `modules/闲聊 v1.0.js` 顶部的 `global.Talk`
        // —— 原始语料是 6g3y 整理的 8124 条**群聊记录**（2020-10 截止），
        // 换语料只需要改那一行数组，与本文件无关。
        //
        // 开关：默认**开**（`chat` 不在 CPU_OPT_IN_FEATURES 里，语义是 `value !== false`），
        // 置 `Memory.cpuFeatures.chat = false` 即可关。
        // 限流：MIN_CPU / 低桶不跑；**每 tick 一次**（用户 10-16：「1t 一句」）——
        // 每只正在唱的爬每 tick 推进一页（10 字），长句自然分成好几句。
        // 看它有没有真的在跑：控制台读 `__chatAll`（调用次数）/`__chatSays`（说出句数）。
        if (!MIN_CPU && global.TalkAll && isCpuFeatureEnabled("chat")
            && (!isSaveCpu || Game.cpu.bucket >= 5000) && canRunColdOptional(36))
            HelperError.catchError(() => TalkAll());
        if (!MIN_CPU && global.HelperVisual && isCpuFeatureEnabled("visual")
            && (!taskDispatchThrottle || HelperCpuUsed.shouldRun(10, OPTIONAL_CPU_OFFSETS.visual))
            && canRunColdOptional(4))
            HelperError.catchError(() => HelperVisual.exec());
        if (cpuProfile) cpuProfile.optional = Game.cpu.getUsed() - phaseStart;
    },
    afterWork() {
        if (global.ManagerCrossShard && isCpuFeatureEnabled("crossShard")) HelperError.catchError(() => ManagerCrossShard.afterWork());
    }
};

/**
 * 命令行执行
 * task 返回 有值 时 tryTime-- ,并且打印结果\
 * 返回 "done" 表示任务完成,删除任务
 * tryTime == 0 时删除任务
 * Game.time%sleep==0 时执行，默认 <=1 为 1
 * WAKE_TASK.taskName = {tryTime:10,sleep:10,task:(thisTask)=>{}}
 * WAKE_TASK.XKHO2_W19S56 = {tryTime:30,sleep:10,task:(thisTask)=>{return Game.rooms.W19S56.terminal.send("XKHO2",3000,"W22N19")==OK}};
 * WAKE_TASK.XKHO2_W19S54 = {tryTime:30,sleep:10,task:(thisTask)=>{return Game.rooms.W19S54.terminal.send("XKHO2",3000,"W22N19")==OK}};
 */
global.WAKE_TASK = {}
let executeWakeTasks = function () {
    for (let name in WAKE_TASK) {
        let wakeTask = WAKE_TASK[name];
        if (wakeTask.sleep > 1 && Game.time % wakeTask.sleep != 0) continue;
        if (!wakeTask.tryTime || !wakeTask.task || wakeTask.tryTime < 0) {
            delete WAKE_TASK[name];
            continue;
        }
        HelperError.catchError(() => {
            let result = wakeTask.task(wakeTask);
            Logger.log("Core", name, result);
            if (result) wakeTask.tryTime--;
            if (result == "done") delete WAKE_TASK[name];
        }, name);
    }
}


let _global_memory = undefined
let _global_memory_tick = -1

let getTickObjects = function () {
    if (!Game._coreObjects) {
        Game._coreObjects = {
            rooms: Object.values(Game.rooms),
            creeps: Object.values(Game.creeps),
            powerCreeps: Object.values(Game.powerCreeps),
        };
    }
    return Game._coreObjects;
}

/**
 * 每 tick 决定哪些爬执行任务。
 *
 * ⚠️ **upgrader 不再在这里节流**（用户 2026-10-19）：
 * 「在位肯定要工作 —— 能量低 / 快降级是不**派** upgrader，不是**暂停**工作，不要浪费」。
 *
 * 原实现按「降级计时器 >120k 停 / 存量 <30k 停、<60k 半速 / bucket 间隔降频」把**在位的**
 * upgrader 按住不执行。但 `station_upgrade.js:398~429` **本来就有完整的 spawn 闸门**
 * （RCL8 只在 `ticksToDowngrade < 80000` 时补 1 只；低等级另有存量/进度条件），
 * 所以那套节流既**重复**又**纯浪费**：已经付出去的孵化能量和 1500 tick 寿命被白白搁置。
 * 实测 W33N53 的 `shard3_83743327_1`（降级余量 120k、stock 150k、任务栈 `upgradeKeeper`、
 * 身上背着 70 能量）就是这样被冻住的。
 *
 * 现在：**upgrader 与其它角色一样，在位就执行**；要不要有 upgrader 完全交给 spawn 侧决定。
 * （bucket 极低时的 MIN_CPU 紧急路径仍走 `ROLE_PRIORITY` —— 那是 CPU 保命，与本条无关。）
 */
let shouldRunCreep = function (creep) {
    // Dispatch has already run. Skip empty carrier stacks in quiet owned
    // rooms on every shard3 bucket level: when the bucket recovers above 5000
    // (~24 idle carriers) each first action still costs ~0.2 CPU/tick, which
    // used to immediately drain the bucket again. Preserve traffic clearance
    // and all safety overrides.
    if (Game.shard.name==="shard3" && creep.memory.role==="carrier"
        && creep.memory.tasks?.length===0 && !creep.memory.dontPullMe && !creep.memory._w31SafeZonePullState
        && creep.room?.my && creep.room.name===creep.memory.roomName
        && creep.room._siegeTick===Game.time && !creep.room._siege
        && !creep.room.memory.stationUpgrade?.transitTiles && !creep.room.memory.stationUpgrade?.deliveryPosition
        && (Game.time+creep.room.hashCode())%10!==0) return false;
    return true;
}

// shard3 完全不兑换 pixel（保留满桶做 20 CPU 的缓冲）；其他 shard 每 tick
// 检查，bucket 一到 10000 就立即兑换。
let shouldExchangePixel = function () {
    return Game.shard.name !== "shard3";
}

let updateCodeHealth = function () {
    // 97-tick 采样与 20-tick 健康快照错位：把本 tick 的相位采样先落盘，
    // 否则 codeHealth.phases 只能每 lcm(97,20)=1940 tick 才更新一次。
    if (Game._coreCpuProfile) {
        Memory.codeHealth = Memory.codeHealth || {};
        Memory.codeHealth.phases = Game._coreCpuProfile;
    }
    if (Game.time % 20 != 0) return;
    let previousHealth = Memory.codeHealth || {};
    // Keep the newest failure available for diagnosis, but do not preserve an
    // old stack and a cumulative counter forever after it has stopped being
    // actionable. This also prevents serialized error text from growing the
    // long-lived Memory payload.
    if (previousHealth.lastErrorTick && Game.time - previousHealth.lastErrorTick > 5000) {
        delete previousHealth.lastError;
        delete previousHealth.lastErrorTick;
        delete previousHealth.errorCount;
    }
    let missingTaskHandlers = previousHealth.missingTaskHandlers || {};
    // 纯诊断扫描：78 个 creep × 全部任务每 tick 走一遍是固定开销，
    // 100 tick 的粒度足够发现部署后缺模块的问题。
    if (Game.time % 100 == 0) {
        missingTaskHandlers = {};
        let objects = getTickObjects();
        let units = objects.creeps.concat(objects.powerCreeps.filter(e => e.ticksToLive));
        for (let unit of units) {
            for (let task of unit.memory.tasks || []) {
                if (task && task.taskName && typeof unit[task.taskName] != "function") {
                    missingTaskHandlers[task.taskName] = (missingTaskHandlers[task.taskName] || 0) + 1;
                }
            }
        }
    }
    let objects = getTickObjects();
    // **源容器积压监控**（0.78.190）：满格源容器数量是 link 吞吐和 carrier
    // 运力是否足够的直接指标——持续 >= 总数的一半说明 link/carrier 链路有瓶颈。
    let fullConts = 0, totalConts = 0;
    objects.rooms.filter(e => e.my && e.level >= 6 && Memory.rooms[e.name]
        && Memory.rooms[e.name][StationSources.stationName]).forEach(room => {
        _.values(Memory.rooms[room.name][StationSources.stationName]).forEach(d => {
            let c = Game.getObjectById(d.container);
            if (c) { totalConts++; if (c.store[RESOURCE_ENERGY] >= 1900) fullConts++; }
        });
    });
    Memory.codeHealth = Object.assign(previousHealth, {
        time: Game.time,
        version: RUNTIME_PROFILE.version,
        cpu: Game.cpu.getUsed(),
        averageCpu: HelperCpuUsed.average(HelperCpuUsed.cpu, 20),
        bucket: Game.cpu.bucket,
        cpuMode: {save: isSaveCpu, dispatchThrottle: taskDispatchThrottle, minCpu: MIN_CPU},
        creeps: objects.creeps.length,
        powerCreeps: objects.powerCreeps.filter(e => e.ticksToLive).length,
        upgraderInterval: 1,
        fullSourceContainers: fullConts,
        totalSourceContainers: totalConts,
        missingTaskHandlers: missingTaskHandlers,
        phases: Game._coreCpuProfile || previousHealth.phases || {},
    });
    // 一次性清掉历史遗留的两份重复副本，避免老内存继续占体积
    delete Memory.codeHealth.cpuLongTerm;
    delete Memory.codeHealth.moduleCpu;
}

let main = function () {
    if (_global_memory && _global_memory_tick + 1 == Game.time) {
        delete global.Memory;
        global.Memory = _global_memory;
        RawMemory._parsed = global.Memory;
    } else {
        _global_memory = global.Memory
    }
    _global_memory_tick = Game.time

    if (!global.WHO_AM_I) {
        let myRoom = getTickObjects().rooms.find(e => e.my);
        if (myRoom) global.WHO_AM_I = myRoom.controller.owner.username
    }

    let profileTick = HelperCpuUsed.shouldRun(CPU_PROFILE_INTERVAL);
    let profileStart = profileTick ? Game.cpu.getUsed() : 0;
    pro.init();
    if (LOCAL_SHARD_NAME === "shard3" && Game.time % 100 === 0) HelperCpuUsed.renewAccountUnlock();
    if (profileTick) Game._coreCpuProfile = {init: Game.cpu.getUsed() - profileStart};
    if (Game.cpu.bucket > 40 || !isSaveCpu) pro.exec();
    else {
        let objects = getTickObjects();
        evacuateNukeRooms(objects);
        if (!MIN_CPU && shouldRunPowerCreeps()) HelperError.runEach(objects.powerCreeps, e => e._nukeEvacHandled === Game.time || e.spawning || (e.ticksToLive && e.execLastTask()));
        if (global.StrategyFactoryPowerCreep) HelperError.catchError(() => StrategyFactoryPowerCreep.exec());
        // The emergency loop skips ordinary room dispatch. Existing resource
        // missions still need registration, replacements and collection.
        if (Game.shard.name==="shard3") {
            HelperError.runEach(objects.creeps.filter(runningResourceMission),c=>c.execRegFun());
            const pb=global.StrategyPowerBank && isCpuFeatureEnabled("powerBank");
            if (pb && ManagerFlags.hasPrefix("spawnTeam")) HelperError.catchError(()=>StrategyPowerBank.execSpawnTeams());
            for (const [kind,strategy] of [["powerBank",pb && StrategyPowerBank],
                ["deposit",isCpuFeatureEnabled("deposits") && global.StrategyDeposits]]) {
                if (!strategy || !ManagerFlags.hasPrefix(kind)) continue;
                const homes=new Set(ManagerFlags.getFlagsByPrefix(kind).map(f=>f.getRoomName()));
                for (const name of homes) if (Game.rooms[name]?.my)
                    HelperError.catchError(()=>strategy.exec(Game.rooms[name]),kind);
            }
        }
        // Core roles run first. Field operations still move and deliver cargo.
        HelperError.runEach(objects.creeps.filter(e => ROLE_PRIORITY[e.memory.role] > 0),
            e => e._nukeEvacHandled === Game.time || e.spawning || e.execLastTask());
        HelperError.runEach(objects.creeps.filter(e => runningResourceMission(e) && !(ROLE_PRIORITY[e.memory.role]>0)), e=>{
            if (e._nukeEvacHandled===Game.time || e.spawning) return;
            resumeResourceMission(e);
            e.execLastTask();
        });
    }
    let afterWorkStart = Game._coreCpuProfile ? Game.cpu.getUsed() : 0;
    pro.afterWork();
    if (Game._coreCpuProfile) {
        Game._coreCpuProfile.afterWork = Game.cpu.getUsed() - afterWorkStart;
        HelperCpuUsed.recordProfile(Game._coreCpuProfile);
    }

    if (Game.time % 300 == 0) {
        Logger.log("Core", LOCAL_SHARD_NAME + " bucket : " + Game.cpu.bucket)
    }
    executeWakeTasks();
    HelperError.throwAllError();
    HelperCpuUsed.exec();
    HelperCpuUsed.recordLongTerm(Game.cpu.getUsed());
    updateCodeHealth();
    HelperTelemetrySegment.exec();
    // 满桶转 pixel 仍按分片执行，与上面的账号级单分片续期无关。
    if (shouldExchangePixel()
        && Game.cpu.bucket >= 10000 && typeof Game.cpu.generatePixel == "function") {
        Game.cpu.generatePixel();
    }
    if (Game.time % 20) return;
  
    if (!Memory.stats) Memory.stats = {}
    
    // 统计 GCL / GPL 的升级百分比和等级
    Memory.stats.gcl = (Game.gcl.progress / Game.gcl.progressTotal) * 100
    Memory.stats.gclLevel = Game.gcl.level
    Memory.stats.gpl = (Game.gpl.progress / Game.gpl.progressTotal) * 100
    Memory.stats.gplLevel = Game.gpl.level
    // CPU 的当前使用量
    Memory.stats.cpu = Game.cpu.getUsed()
    // bucket 当前剩余量
    Memory.stats.bucket = Game.cpu.bucket
    if (!Memory.stats.RCL) Memory.stats.RCL = {};
    // 统计RCL的的百分比；只保留仍拥有的房间，清掉易主后的陈旧条目
    // （stats 写入只增不删，丢掉的房间会在 Memory 里留Forever）
    //
    // **RCL8 必须写 100，不能「跳过」**（2026-11-15）：旧写法把 `level < 8` 放在
    // filter 里，房间一旦满级就不再被写，但下面的清理只删「不再是我们的房」，
    // 于是**最后那个 sub-100 的旧值永久冻结**在 Memory 里。实测 14 个房全是
    // RCL8、`Memory.stats.RCL` 里却是 14 条 99.99x% 的僵尸数据，看板
    // `renderRooms()` 拿它画进度条 ⇒ 满级房永远显示「99.99% 差一点」。
    // RCL8 的 `progressTotal` 是 0，直接相除会得 NaN，所以用三元写 100。
    let rclStats = Memory.stats.RCL;
    getTickObjects().rooms.filter(e => e.my).forEach(room => rclStats[room.name] = room.level >= 8 ? 100 : room.controller.progress / room.controller.progressTotal * 100);
    for (let name in rclStats) {
        let room = Game.rooms[name];
        if (!room || !room.my) delete rclStats[name];
    }

    
};

global.main = pro;
module.exports.loop = main;

if (coldBoot) {
    const bootCpu = {
        version: RUNTIME_PROFILE.version, startTick: coldBoot.tick, window: COLD_CPU_TICKS,
        beforeMain: coldBoot.beforeMain, memory: coldBoot.memory, mount: coldBoot.mount,
        bucketStart: coldBoot.bucket, samples: 0, total: 0, max: 0, betterMoveSearches: 0
    };
    function publishBootCpu(complete) {
        const health = Memory.codeHealth = Memory.codeHealth || {};
        health.coldBoot = {
            ...bootCpu, average: bootCpu.samples ? bootCpu.total / bootCpu.samples : null, complete,
            bucketLast: Game.cpu.bucket, bucketTick: Game.time, bucketDelta: Game.cpu.bucket - bootCpu.bucketStart
        };
    }
    module.exports.loop = function coldLoop() {
        const age = Game.time - coldBoot.tick;
        if (age >= COLD_CPU_TICKS) {
            // The following tick's balance includes the final sampled tick.
            module.exports.loop = main;
            try {
                return main();
            } finally {
                publishBootCpu(bootCpu.samples === COLD_CPU_TICKS);
            }
        }
        global.BetterMove?.startBootSearchSample?.();
        try {
            return main();
        } finally {
            const used = Game.cpu.getUsed();
            const searches = global.BetterMove?.finishBootSearchSample?.() ?? 0;
            if (age === 0) bootCpu.firstTickCpu = used;
            if (used > bootCpu.max) {
                bootCpu.max = used;
                bootCpu.peakTick = Game.time;
                bootCpu.peakTickBetterMoveSearches = searches;
            }
            bootCpu.total += used;
            bootCpu.betterMoveSearches += searches;
            bootCpu.samples++;
            bootCpu.lastTick = Game.time;
            // A bucket reading is the balance at the beginning of this tick.
            // Publish early and then periodically in case of another reset.
            if (bootCpu.samples === 1 || age % 10 === 9 || age === COLD_CPU_TICKS - 1) {
                publishBootCpu(false);
            }
        }
    };
}
