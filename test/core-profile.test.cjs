const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "deploy/core-modules.json"), "utf8"));
const source = JSON.parse(fs.readFileSync(path.join(root, ".screeps-code.json"), "utf8"));
const mounted = [...fs.readFileSync(path.join(root, "modules/main_mount.js"), "utf8").matchAll(/require\(["']([^"']+)["']\)/g)]
    .map(match => match[1]);
const mainMount = fs.readFileSync(path.join(root, "modules/main_mount.js"), "utf8");
const powerCreepStrategy = fs.readFileSync(path.join(root, "modules/strategy_factoryPowerCreep.js"), "utf8");
const powerCreepPrototype = fs.readFileSync(path.join(root, "modules/prototype_powerCreep.js"), "utf8");
const utilsTask = fs.readFileSync(path.join(root, "modules/utils_task.js"), "utf8");
const stationTower = fs.readFileSync(path.join(root, "modules/station_tower.js"), "utf8");
const stationHive = fs.readFileSync(path.join(root, "modules/station_hive.js"), "utf8");
const managerRooms = fs.readFileSync(path.join(root, "modules/manager_rooms.js"), "utf8");
const managerFlags = fs.readFileSync(path.join(root, "modules/manager_flags.js"), "utf8");
const managerCreeps = fs.readFileSync(path.join(root, "modules/manager_creeps.js"), "utf8");
const main = fs.readFileSync(path.join(root, "modules/main.js"), "utf8");
const prototypeRoom = fs.readFileSync(path.join(root, "modules/prototype_room.js"), "utf8");
const prototypeCreep = fs.readFileSync(path.join(root, "modules/prototype_creep.js"), "utf8");
const stationUpgrade = fs.readFileSync(path.join(root, "modules/station_upgrade.js"), "utf8");
const stationDefense = fs.readFileSync(path.join(root, "modules/station_defense.js"), "utf8");
const warTeamCore = fs.readFileSync(path.join(root, "modules/war_teamCore.js"), "utf8");
const warTeamFlag = fs.readFileSync(path.join(root, "modules/war_teamFlag.js"), "utf8");
const highwayDefense = fs.readFileSync(path.join(root, "modules/strategy_defenserHighWay.js"), "utf8");
const attackRoom = fs.readFileSync(path.join(root, "modules/war_attackRoom.js"), "utf8");
const warCache = fs.readFileSync(path.join(root, "modules/war_cache.js"), "utf8");
const teamRaL1 = fs.readFileSync(path.join(root, "modules/team_raL1.js"), "utf8");
const strategyAtkL2 = fs.readFileSync(path.join(root, "modules/strategy_atkL2.js"), "utf8");
const strategyClaim = fs.readFileSync(path.join(root, "modules/strategy_claim.js"), "utf8");
const strategyClaimCrossShard = fs.readFileSync(path.join(root, "modules/strategy_claimCrossShard.js"), "utf8");
const strategyLowLevel = fs.readFileSync(path.join(root, "modules/strategy_lowLevel.js"), "utf8");
const strategyHighLevel = fs.readFileSync(path.join(root, "modules/strategy_highLevel.js"), "utf8");
const stationObserver = fs.readFileSync(path.join(root, "modules/station_observer.js"), "utf8");
const strategyPowerBank = fs.readFileSync(path.join(root, "modules/strategy_powerBank.js"), "utf8");
const strategyDeposits = fs.readFileSync(path.join(root, "modules/strategy_deposits.js"), "utf8");
const strategyCleanBuild = fs.readFileSync(path.join(root, "modules/strategy_cleanBuild.js"), "utf8");
const betterMove = fs.readFileSync(path.join(root, "modules/超级移动优化hotfix 0.9.4.js"), "utf8");
const market = fs.readFileSync(path.join(root, "modules/strategy_market.js"), "utf8");
const marketPrice = fs.readFileSync(path.join(root, "modules/strategy_marketPrice.js"), "utf8");
const consoleDashboard = fs.readFileSync(path.join(root, "modules/helper_consoleDashboard.js"), "utf8");
const consoleLogger = fs.readFileSync(path.join(root, "modules/helper_consoleLogger.js"), "utf8");
const roomResource = fs.readFileSync(path.join(root, "modules/helper_roomResource.js"), "utf8");
const cpuHelper = fs.readFileSync(path.join(root, "modules/helper_cpuUsed.js"), "utf8");
const strategyOuterHarvest = fs.readFileSync(path.join(root, "modules/strategy_outerHarvest.js"), "utf8");
const stationSources = fs.readFileSync(path.join(root, "modules/station_sources.js"), "utf8");
const stationCarry = fs.readFileSync(path.join(root, "modules/station_carry.js"), "utf8");
const managerAutoPlanner = fs.readFileSync(path.join(root, "modules/manager_autoPlanner.js"), "utf8");
const managerMissions = fs.readFileSync(path.join(root, "modules/manager_missions.js"), "utf8");

assert.equal(new Set(manifest).size, manifest.length, "core manifest must not duplicate a module");
for (const moduleName of manifest) {
    assert.ok(moduleName === "algo_wasm_PriorityQueue" || fs.existsSync(path.join(root, "modules", `${moduleName}.js`)), `missing ${moduleName}`);
}
for (const moduleName of mounted) {
    assert.ok(manifest.includes(moduleName), `main_mount loads ${moduleName}, but it is not in the core package`);
}
assert.ok(manifest.includes("algo_wasm_priorityqueue"), "PriorityQueue's lowercase WASM runtime must be packaged");
assert.equal(typeof source.modules.algo_wasm_PriorityQueue, "string", "PriorityQueue wrapper must remain JavaScript");
assert.equal(typeof source.modules.algo_wasm_priorityqueue.binary, "string", "PriorityQueue runtime must remain binary data");
assert.ok(mainMount.includes("global.LOCAL_SHARD_NAME = Game.shard.name"), "core mode must initialize its shard name");
assert.ok(manifest.includes("strategy_factoryPowerCreep"), "core mode must keep Power Creeps alive and operating storage");
assert.ok(manifest.includes("strategy_resourceBalance"), "core mode must prevent full storage from blocking the economy");
assert.ok(manifest.includes("strategy_outerHarvest"), "remote harvesting must be independently restorable");
assert.ok(strategyOuterHarvest.includes("if (!Memory.outerPaused) Memory.outerPaused = {};"),
    "the congestion breaker must create Memory.outerPaused before writing it: the read side was guarded but the write was not, so the first-ever trip threw a TypeError and silently killed the whole outer strategy for that room");
assert.ok(strategyOuterHarvest.includes("!Memory.rooms[targetRoomName]"), "only unknown remotes must require a scoped scout; remembered sources launch directly");
assert.ok(managerRooms.indexOf("StrategyOuterHarvest.exec(room)") < managerRooms.indexOf("StrategyHighLevel.exec(room)"), "remote economy must request Spawn capacity before background high-level workers");
assert.ok(stationSources.includes("let roadDir = task.roadDir == -1 ? -1 : 1"), "legacy road-builder tasks must default to a valid route direction");
assert.ok(stationSources.includes("cleanupOuterRoadSites") && stationSources.includes("onRoadPath"), "outer roads must be cached-route-only and reclaim off-route road sites");
assert.ok(prototypeCreep.includes("repairFreshRampart") && prototypeCreep.includes("completesRampart"), "a completed rampart site must keep its builder on immediate repair");
assert.ok(prototypeCreep.includes("task.sourceId") && prototypeCreep.includes("reusePath: 10"), "automatic carrier targets must remain stable while travelling");
assert.ok(prototypeCreep.includes("The next tick observes the withdrawal") && !prototypeCreep.includes("this.popTask();\n    this.execLastTask();\n};\n\nCreep.prototype.fillRes"), "automatic carriers must not run a fill task against stale same-tick Store data");
assert.ok(!prototypeCreep.includes("room.memory._carryClaim =") && !stationSources.includes("let carryClaim = rm._carryClaim"), "carrier collision avoidance must not persist stale claims in Memory");
assert.ok(strategyHighLevel.includes("hiveFree -= creep.store.getCapacity(RESOURCE_ENERGY)") && strategyHighLevel.includes("availableLoads.findIndex") && !strategyHighLevel.includes("Math.max(1, srcCnt)"), "carrier dispatch must use real capacity and assign no work when no source exists");
assert.ok(managerMissions.includes("data.resType == RESOURCE_ENERGY ? amount + cost <= energy : cost <= energy"), "terminal missions must charge transaction cost to energy independently of the sent resource");
assert.ok(!main.includes("upgrade_E53S21_3") && !main.includes("createFlag(\"upgrade_"), "upgrade flags must remain manually controlled rather than hard-coded in the tick loop");
assert.ok(powerCreepPrototype.includes("code == OK || code == ERR_INVALID_ARGS || code == ERR_NOT_ENOUGH_RESOURCES"), "operate-storage tasks must terminate after success or a terminal error");
assert.ok(prototypeCreep.includes("直到能量用尽") && !prototypeCreep.includes("if (code == OK) this.popTask().execLastTask();"), "a fresh rampart builder must spend its carried energy before resuming normal work");
// 2026-11-18：低级房（无 storage）允许部分装载 —— 2000 上限的源容器很难攒到
// 「超过一整车」，满装要求会让 carrier 永远等不到、hive 长期缺能。高级房保持原口径。
assert.ok(stationSources.includes("requireFullLoad: !!room.storage") && prototypeCreep.includes("task.requireFullLoad"), "high-level source-container carriers must wait for a full load; low-level rooms may take partial loads");
// 原来断言要 `!ret.incomplete`，但那会**永远缓存不了路线**：storage 本身是建筑
// （代价 255），PathFinder 够不到目标格就返回 incomplete=true，可路径其实已经停在
// storage 旁边（实测 last=W33N55:(20,34)，紧邻 storage(21,34)）。改成断言以
// `reachesDestination`（终点必须在目标 1 格内）为唯一判据 —— 更精确，也不漏合法路线。
assert.ok(stationSources.includes("reachesDestination") && stationSources.includes("ret.path.length > 1"), "external-road paths must be cached only when the endpoint actually reaches storage");
// 2026-10-27：外矿补员的闸门从 `spawnFailure` 改成了「有没有空闲 spawn」——
// 路线维护仍然必须排在这道闸之前（它只更新缓存路线，不需要 spawn）。
// 0.78.170：trySpawnReservers 也有自己的「空闲 spawn」闸（reserver 出兵确实需要），
// 所以这条顺序断言收窄到 trySpawnOuterHarCarrier 函数内部比较。
{
    const carrierSrc = stationSources.slice(stationSources.indexOf("trySpawnOuterHarCarrier(roomName, spawnRoom)"));
    assert.ok(carrierSrc.indexOf("pro.ensureOuterRoadPath(data, spawnRoom)") >= 0
        && carrierSrc.indexOf("pro.ensureOuterRoadPath(data, spawnRoom)") < carrierSrc.indexOf("if (!hasFreeSpawn())"),
        "external-road route refresh must not be blocked by local spawn pressure");
}
// 原来的预算是 maxRooms:4 / maxOps:8000。外矿房可能隔好几房（W35N55 要走
// W35N55 → W34N55 → W33N55 三房。maxRooms 太小，搜索空间被截断 → incomplete=true
// 直接缓存不了路线。E43S29 实测 maxRooms:8 仍在 E42S29 西边界 incomplete；
// maxRooms:20 后 154 格一次到 E41S29 storage（incomplete=false）。预算统一 20 / 20000。
assert.ok(stationSources.includes("maxRooms: 20") && stationSources.includes("maxOps: 20000"), "cached external-route planning must have enough room and op budget to reach storage across several rooms");
assert.ok(stationSources.includes("if (!ret || ret.incomplete)") && stationSources.includes("fallback search threw"), "an unreachable blueprint route must retry using the native obstacle matrix");
assert.ok(stationSources.includes("drawOuterRoadDebug") && main.includes("Memory.visualOuterRoad"), "external road visuals must be opt-in and temporary");
{
    const hl = fs.readFileSync(path.join(root, "modules/strategy_highLevel.js"), "utf8");
    assert.ok(hl.includes("e.body.some(p => p.type == CARRY)"),
        "the home carrier headcount must ignore creeps with no CARRY part: degenerate bootstrap bodies (calcBodyPart on a drained hive) otherwise fill the quota, no real hauler is spawned, the hive never refills and 2600-energy defenders / 2500-energy outer haulers can never be paid for");
    assert.ok(hl.includes("if (!body || !body.some(p => p === CARRY)) return;"),
        "spawnCarrierNow must refuse to spawn a carrier body without a CARRY part");
}
assert.ok(fs.readFileSync(path.join(root, "modules/station_hive.js"), "utf8")
    .includes("if (this.store.getCapacity(RESOURCE_ENERGY) == 0) return this.popTask();"),
    "fillHive must not hand a carry task to a zero-capacity creep: storeFull() is trivially true there, so the two handlers bounce execLastTask() until the stack overflows");
{
    const ss = stationSources;
    assert.ok(ss.includes("defenseStep(creep, target, range)")
        && ss.includes("if (creep.fatigue > 0) return;")
        && ss.includes('creep.memory?.role !== "outerHarvestDefenser"'),
        "fatigued creeps wait, but the shared retreat helper must not slow full-speed defenders");
    assert.ok(ss.includes("defenseAllies(room)") && ss.includes("_defAllyCache"),
        "the defender handler must share one FIND_MY_CREEPS scan per room per tick instead of re-scanning per creep");
    assert.ok(ss.includes("defenseHostiles(room)") && ss.includes("getHostileCreeps"),
        "hostile scans in the defender handler must use the room's cached accessors");
}
{
    const hlText = fs.readFileSync(path.join(root, "modules/strategy_highLevel.js"), "utf8");
    assert.ok(hlText.includes("Game.time % economyInterval != pro.economySlot(room, economyInterval)"),
        "the economy pass must be scheduled by room ordinal, not by random hashCode: 13 rooms hashing into a 7/10-tick interval cluster 3-4 passes onto the same tick, which is the per-tick cost that produced the measured bimodal CPU (avg 18.5 with 37-52% of ticks over the limit)");
    assert.ok(hlText.includes("economySlot(room, interval)"),
        "the ordinal-based slot helper must exist with a hashCode fallback for special/offline rooms");
}
// Normal outer carriers use full hive capacity; only worker+carrier extinction gets
// the bounded half-hive recovery budget. Spawn and quota must share that helper.
assert.ok(stationSources.includes("outerCarrierSpawnBudget(spawnRoom, spawnAvail)")
    && stationSources.includes("if (!depleted) return hiveCap;")
    && stationSources.includes("let bodyBudget = pro.outerCarrierSpawnBudget(spawnRoom, spawnAvail);")
    && stationSources.includes("wait:fullCarrier"),
    "outer carrier spawning and quota capacity must share full-hive normal / bounded depleted budgets, waiting until a full body is affordable");
assert.ok(stationSources.includes("taskOutView(data && data.container, nextTarget.roomName"),
    "the road builder turn-around must use taskOutView when getOuterMineTarget falls back to a RoomPosition: UtilsTask.task requires .pos and a RoomPosition has none, so the no-vision case threw every tick");
// Missing and out-of-view road-builder endpoints are exercised directly in outer-road-endpoint-fallback.test.cjs.
assert.ok(stationSources.includes("nearestOuterRoadSite") && stationSources.includes("task.keepBuilding && !canBuild"), "external road builders must finish the nearest route site while legacy haulers resume delivery");
assert.ok(stationSources.includes("!pro.outerRoadComplete(data) && isRoadBuilder"), "only WORK-capable external carriers may enter the road-only loop");
assert.ok(stationSources.includes("moveOuterCarrierOnRoad(this, task, data, -1)") && stationSources.includes("delete task.returnPathIndex"), "external carriers must return to the source via cached roads and invalidate only unusable routes");
assert.ok(!stationSources.includes("maintainOuterRoads"), "external road maintenance must let off-route roads decay naturally");
// Edge-link construction/pruning and its receive/send path are retired. Keep
// these static guards so legacy registered Memory cannot quietly restore them.
for (const retired of ["outerEdgeLink", "outerRouteUnion", "edgeLinkPosStale", "pruneStaleEdgeLinkSites", "ensureOuterEdgeLink"]) {
    assert.ok(!stationSources.includes(retired), `StationSources must not restore retired ${retired}`);
}
assert.ok(!stationCarry.includes("edgeLink") && !stationCarry.includes("OUTER_EDGE_LINK_SEND"),
    "StationCarry must not receive/send through a legacy registered edge link");
assert.equal((stationSources.match(/road\.destroy\(\)/g) || []).length, 0,
    "retired edge-link placement must not destroy a road");
// 原来这条断言要求用裸 `creep.move(creep.pos.getDirectionTo(point))` 逐格走。
// 实测证明那是错的：裸 move 在目标格被别的爬占住时**返回 OK 但引擎静默取消
// 移动**，函数对外报成功、爬却一格没动（6 只外矿 carrier 全部如此）；而且裸
// move 无法对穿/拉人，单格宽单行道一堵就是死锁。改为断言逐格推进走
// BetterMove 的 moveTo，并断言裸 move 已从该函数中移除。
assert.ok(stationSources.includes("moveToOuterRoadPoint")
    && stationSources.includes("return creep.moveTo(point, { range: 0, reusePath: 3")
    && !stationSources.includes("creep.move(creep.pos.getDirectionTo(point))"),
    "external carriers must advance between cached road points via the movement optimiser, not a raw creep.move that reports OK while the engine cancels it");
assert.ok(stationSources.includes("if (dist > 1)") && stationSources.includes("if (range > 1)"), "an external carrier that leaves its route must reacquire the nearest cached point immediately");
assert.ok(!stationSources.includes("creep.move(exit)"),
    "border crossings must not use a raw creep.move(exit): when the opposite landing tile is occupied the engine silently cancels it (reports OK) and the carrier parks on the exit tile for hundreds of ticks, blocking the whole corridor (W26N59 restart, 84131356_1 stuck 500+ ticks)");
assert.ok(stationSources.includes("stepFromOuterRoadPoint") && stationSources.includes("this.pos.isBorder() && borderIndex.dist == 0"), "cached border waypoints must advance rather than repeatedly target themselves");
assert.ok(stationSources.includes("let nextIndex = borderIndex.index + roadDir") && stationSources.includes("task.pathIndex = nextIndex"), "a boundary move must persist its next cached waypoint index");
assert.ok(main.includes("Game.flags.showBlueprint") && main.includes("ManagerAutoPlanner.showRoom()"), "a requested blueprint visual must render every tick rather than only with planner work");
assert.ok(managerAutoPlanner.includes("extensionFailure") && managerAutoPlanner.includes("pruneOutOfTierExtensionSites"), "extension construction failures must be diagnosed without using future-RCL blueprint slots");
assert.ok(manifest.includes("strategy_scouter"), "flag-driven scouts must have their task handlers loaded");
assert.ok(manifest.includes("strategy_marketPrice") && manifest.includes("strategy_market"), "market runtime and pricing dependency must ship together");
assert.ok(manifest.includes("strategy_claim"), "claim task handlers must ship with planner dependencies");
assert.ok(manifest.includes("strategy_cleanBuild") && manifest.includes("strategy_blockRoom") && manifest.includes("strategy_pillage"), "flag utility task handlers must be restored together");
assert.ok(manifest.includes("strategy_deposits"), "deposit task handlers must remain available behind their opt-in");
assert.ok(manifest.includes("strategy_powerBank"), "Power Bank task handlers must remain available behind their opt-in");
assert.ok(manifest.includes("strategy_GCLRoom"), "GCL room task handlers must remain available behind their opt-in");
for (const moduleName of ["war_damageCal", "war_cache", "war_teamCore", "war_teamControl", "war_teamFlag", "war_attackRoom", "war_defenseCore", "war_powerCreepOperator", "teamL2", "strategy_atkL2", "strategy_defenserHighWay"]) {
    assert.ok(manifest.includes(moduleName), `combat package must include ${moduleName}`);
}
assert.ok(manifest.includes("helper_visual") && manifest.includes("manager_planner") && manifest.includes("manager_autoPlanner"), "planner dependencies must ship together");
assert.ok(manifest.includes("helper_consoleDashboard"), "on-demand console dashboard must ship in the runtime package");
assert.ok(manifest.includes("helper_consoleLogger"), "central colored logger must ship before runtime modules");
assert.ok(consoleLogger.includes("[${definition.label}]") && consoleLogger.includes("colorizeResources"), "text logs must include colored levels and resource tokens");
assert.ok(consoleLogger.includes("escapeHtml(text)"), "text logs must escape dynamic content before rich output");
assert.ok(consoleDashboard.includes("global.dash"), "console dashboard must expose the short dash() command");
assert.ok(consoleDashboard.includes("console.logUnsafe(output)"), "rich dashboard output must use the post-security-update console API");
assert.ok(consoleDashboard.includes("Object.keys(object.store)"), "resource details must exclude enumerable Store prototype helpers");
assert.ok(consoleDashboard.includes("<details") && consoleDashboard.includes("<summary") && consoleDashboard.includes("Modules &amp; feature gates"), "dashboard details must use native click-to-expand <details> disclosures");
assert.ok(!/<script/i.test(consoleDashboard), "dashboard must not rely on embedded script tags: the console injects HTML via innerHTML, which never executes them");
assert.ok(consoleDashboard.includes("global.dash.help"), "dashboard must explain its callable console syntax");
assert.ok(roomResource.includes("console.logUnsafe(html)"), "resource reports must use the rich console API");
assert.ok(roomResource.includes('addEventListener("pointerenter"') && roomResource.includes("tip.innerHTML"), "room resource details must use local console tooltips without an external chart dependency");
assert.ok(!main.includes("ConsoleDashboard"), "console dashboard must never run from the tick loop");
assert.ok(manifest.includes("manager_missions") && manifest.includes("manager_crossShard"), "cross-shard requests must ship with local mission handlers");
assert.ok(manifest.includes("strategy_tradeCrossShard") && manifest.includes("strategy_claimCrossShard"), "cross-shard strategies must ship with their manager");
assert.ok(manifest.includes("station_lab"), "core mode must execute existing boost tasks");
assert.ok(manifest.includes("station_factory"), "core mode must keep owned factories and OPF creeps functional");
assert.ok(manifest.includes("station_observer"), "observer scanning must be independently restorable");
assert.ok(manifest.includes("team_raL1"), "core mode must service the active raL3 flag");
assert.ok(powerCreepStrategy.includes("spawnCooldownTime <= Date.now()"), "Power Creeps must respawn after their cooldown expires");
assert.ok(powerCreepPrototype.includes("effect.ticksRemaining < 100"), "storage operation must refresh near expiry");
assert.ok(powerCreepPrototype.includes("return shouldOperate ? storage : false"), "storage operation must return a task target, not a boolean");
assert.ok(utilsTask.includes("roomName:obj.pos.roomName"), "task targets must use their stable RoomPosition room name");
assert.ok(stationTower.includes("pro.lastUpdateMap[room.name]=3"), "peaceful tower repair must be throttled");
assert.ok(stationTower.includes("WarDefenseCore.checkNeedDefense(room, hostiles)"), "tower and advanced defense must share one hostile scan");
assert.ok(stationTower.includes("let injured = undefined"), "tower healing target must be shared across towers");
assert.ok(stationHive.includes("for (let candidate of room._hiveTargetsCache)") && !stationHive.includes("findClosestByPath"), "hive filling must select directly from cached targets without a path search");
assert.ok(!stationHive.includes("this.pos.findClosestByPath(FIND_MY_STRUCTURES"), "legacy hive target path search must stay removed");
assert.ok(!managerRooms.includes("room.find(FIND_FLAGS)"), "room manager must use the per-tick flag index");
assert.ok(managerFlags.includes("let prefixMap = Game._flagPerfixMap = {}"), "flag prefixes must be indexed during initialization");
assert.ok(main.includes("Game._coreObjects"), "main loop must cache tick object arrays");
assert.ok(strategyClaimCrossShard.includes("roomName: flag.pos.roomName") && strategyClaimCrossShard.includes("x: flag.pos.x"),
    "cross-shard claim tasks must carry the flag position: flags live on the source shard only");
assert.ok(!main.includes("RawMemory.set(JSON.stringify(Memory))"), "main loop must not serialize all Memory manually");
assert.ok(main.includes("_global_memory_tick + 1 == Game.time"), "Memory cache must only span consecutive ticks");
assert.ok(main.includes("CPU_PROFILE_INTERVAL = 97"), "detailed CPU profiling must use a low-frequency prime interval to avoid aliasing");
assert.ok(!main.includes("Game.cpu.unlock()") && main.includes('LOCAL_SHARD_NAME === "shard3" && Game.time % 100 === 0) HelperCpuUsed.renewAccountUnlock()'),
    "the tick loop must not spend an account token directly, or invoke renewal on multiple shards");
assert.ok(main.includes("Game.cpu.bucket >= 10000") && main.includes("Game.cpu.generatePixel()"), "a full bucket must be converted to pixels");
assert.ok(main.includes("OPTIONAL_CPU_OFFSETS") && main.includes("marketAutoBuy:19") && main.includes("autoPlanner:7") && main.includes("visual:3"), "optional jobs must use separate CPU schedule offsets");
// 用户 2026-10-19：「在位肯定要工作；能量低/快降级是不**派** upgrader，不是**暂停**工作，不要浪费」
// ⇒ main.js 的 shouldRunCreep 不再按降级计时器/存量/bucket 按住**在职**的 upgrader。
assert.ok(!main.includes("room.controller.ticksToDowngrade > 120000") && !/stock < 30000/.test(main),
    "upgraders must not be paused in the main loop: once spawned they always work");
assert.ok(stationUpgrade.includes("ticksToDowngrade < 80000"),
    "the spawn gate in station_upgrade must remain the only place deciding how many upgraders exist");
assert.ok(stationUpgrade.includes("room.creeps(\"upgrader\", false).length == 0"),
    "the spawn gate must still spawn when a room has no upgrader at all");
assert.ok(main.includes("Game.cpu.bucket >= 6000") && !main.includes("plannerAverage <"), "auto planner must stay enabled above the bucket safety floor");
assert.ok(main.includes("health.autoPlanner"), "auto planner CPU must be measured online");
assert.ok(main.includes("POWER_CREEP_TICK_INTERVAL = 1") && main.includes("function shouldRunPowerCreeps()"),
    "power creeps must run every tick (0.78.184): the 3-tick throttle made PC movement 1/3 speed, causing ~10-tick buff gaps in REGEN_SOURCE handover (walk 20 tiles takes 60 real ticks at 1/3 speed but OP_SOURCE_WAIT_TIME only gives 50). The ~0.85 CPU/tick cost is justified by +10/tick/source from seamless 2x regen coverage");
{
    // Emergency evacuation intentionally bypasses the ordinary PC CPU gate.
    const powerExec = (main.match(/HelperError\.runEach(?:Profiled)?\(objects\.powerCreeps[^\n]*(?:execLastTask|execRegFun)/g) || []).length;
    const guarded = (main.match(/shouldRunPowerCreeps\(\)\) HelperError\.runEach(?:Profiled)?\(objects\.powerCreeps/g) || []).length;
    assert.ok(powerExec > 0, "power creeps must still be executed somewhere");
    assert.equal(powerExec, guarded, "every ordinary power creep execution site must go through shouldRunPowerCreeps()");
}
assert.ok(/MOVEMENT_CACHE_REFRESH_INTERVAL = 2401/.test(managerRooms),
    "the movement cache must not be force-cleared often: deletePathInRoom() deletes every cached path crossing the room, so all its creeps re-path at once (unitTasks spikes; 23.8% of ticks ran over the 20 CPU limit while the bucket drained 8046->2225 in two days). 2401 stays inside the movement module's own 3000-tick unused-path expiry, so hot paths still get refreshed");
assert.ok(stationUpgrade.includes("getUpgradePosition(creep, controller") && stationUpgrade.includes("upgradePosition"), "upgraders must reserve independent controller positions");
assert.ok(stationUpgrade.includes("CONTROLLER_SIGNS") && stationUpgrade.includes("trySignController(creep)"), "owned controllers must receive the curated sign set");
const signArraySource = stationUpgrade.match(/let CONTROLLER_SIGNS = (\[[\s\S]*?\n\]);/)[1];
const controllerSigns = vm.runInNewContext(signArraySource);
assert.equal(new Set(controllerSigns).size, controllerSigns.length, "controller sign source texts must be unique");
assert.ok(controllerSigns.every(sign => !sign.includes("—") && sign.length <= 100), "controller signs must omit authors and fit the API limit");
assert.ok(stationUpgrade.includes("Memory.controllerSignAssignments") && stationUpgrade.includes("used.has(sign)"), "owned rooms must reserve unique controller signs");
assert.ok(prototypeCreep.includes("StationUpgrade.trySignController(this)"), "all owned rooms need a creep-independent signing hook");
// MIN_CPU 下按「只有显式标负数的角色才停」过滤（未列出的角色默认继续运行），
// 但桶见底的极限分支（bucket <= 40）仍保留严格白名单作为最后一层保险。
assert.ok(main.includes("ROLE_PRIORITY_ALLOWED(e.memory.role)") && main.includes("return shouldRunCreep(e);"),
    "creep execution must apply the safe adaptive throttle");
assert.ok(main.includes("objects.creeps.filter(e => ROLE_PRIORITY[e.memory.role] > 0)"),
    "bucket-critical mode must keep the strict role whitelist");
assert.ok(mainMount.includes("global.isCpuFeatureEnabled"), "optional modules must share one runtime feature gate");
assert.ok(mainMount.includes("observer: true"), "observer scanning must be switchable without another upload");
assert.ok(mainMount.includes("outerHarvest: true"), "remote harvesting must be switchable without another upload");
assert.ok(managerFlags.includes("hasPrefix (prefix)"), "dormant flag strategies must have an allocation-free gate");
assert.ok(managerFlags.includes("hasAnyPrefix (prefixes)"), "combat dispatch must support a shared prefix gate");
assert.ok(managerFlags.includes("getFlagsByPrefixAndRoom(prefix, roomName)"), "remote missions must be indexed by their encoded spawn room");
assert.ok(managerFlags.includes("Memory.pendingSpawnTeams") && managerFlags.includes("Game.flags[name]"), "new spawn-team Memory must survive flag visibility delay");
assert.ok(managerCreeps.includes("Game._alivePowerCreeps"), "Power Creep management must share one filtered tick list");
assert.ok(!managerCreeps.includes("_.keys(creeps)"), "creep grouping must avoid a temporary Lodash key array");
assert.ok(main.includes('ManagerFlags.hasPrefix("moveto")'), "scouter strategy must not run without a matching flag");
assert.ok(main.includes('ManagerFlags.hasPrefix("claim")'), "claim strategy must not run without a matching flag");
assert.ok(strategyClaim.includes("flag.memory.spawnRoom"), "claim operations must support a pinned safe spawn room");
// 用户 2026-10-21：已占领的房里直接 destroy 别人的结构，不再派 cleaner 爬过去拆
assert.ok(strategyClaim.includes("destroyForeignStructures") && strategyClaim.includes("structure.destroy()"),
    "claim cleanup must destroy foreign structures directly (no cleaner creep)");
// 体型改成「按出兵房容量缩、上限 5 组」——新占的房 RCL3 只有 650 容量，
// 写死的 5W/5C/5M（1000 能量）根本孵不出来，cleaner 永远不出现（2026-10-21 实测）。
assert.ok(!strategyClaim.includes("claimCleaner") && !strategyClaim.includes("clearClaimRoom"),
    "the cleaner creep path must be gone entirely");
// 不再有「缓存目标 + 寻路」那套：已占领的房里 destroy() 直接删（用户 2026-10-21）
assert.ok(!strategyClaim.includes("claimCleanupTarget"), "no cached cleanup target / path-searching machinery is needed");
assert.ok(strategyClaim.includes("ensureConstructionSites") && strategyClaim.includes("createConstructionSite(STRUCTURE_SPAWN)") && strategyClaim.includes("[STRUCTURE_EXTENSION, STRUCTURE_CONTAINER]"), "claim operations must create blueprint bootstrap sites automatically");
assert.ok(!strategyLowLevel.includes("room.level > 1 && StationWork.constructionNeedBuild"), "RCL1 workers must be allowed to build the first spawn");
assert.ok(strategyLowLevel.includes("if (global.ManagerAutoPlanner) ManagerAutoPlanner.tryAutoBuildLowLevel0(room)"), "saved low-RCL blueprints must build without the optional planner gate");
assert.ok(strategyLowLevel.includes("if (global.ManagerAutoPlanner) ManagerAutoPlanner.tryAutoBuildLowLevel800(room)"), "RCL3 blueprint construction must remain essential room maintenance");
assert.ok(strategyClaim.includes("StationObserver.requestRoom") && strategyClaim.includes("Memory.observerWatch") && strategyClaim.includes("watch.p == Game.time"), "claim operations must consume scheduled Observer vision automatically");
assert.ok(stationObserver.includes("PriorityObserveRoomQueue") && stationObserver.includes("getRoomLinearDistance"), "claim observations must use a range-checked priority queue");
assert.ok(strategyClaim.includes("room.find(FIND_MY_SPAWNS)") && !strategyClaim.includes("targetRoom.spawn.length>0"), "hostile spawns must never complete a claim operation");
// 只拆别人的有主结构；无主的中立建筑（墙/路/容器）不碰（用户 2026-10-21）
assert.ok(strategyClaim.includes("isClaimCleanupTarget") && strategyClaim.includes("return !!structure.owner"), "claim cleanup must target only foreign-owned structures, never neutral ones");
assert.ok(strategyClaim.includes("global.claimLog") && strategyClaim.includes("Memory.claimOperations"), "claim operations must retain bounded diagnostics for later inspection");
assert.ok(strategyClaim.includes("operation.history.length > 40"), "claim diagnostics must not grow Memory without a bound");
assert.ok(strategyCleanBuild.includes("FIND_HOSTILE_STRUCTURES") && strategyCleanBuild.includes("!structure.my"), "claim cleanup must remove hostile structures that block a new spawn");
assert.ok(main.includes('ManagerFlags.hasPrefix("cleanBuild")') && main.includes('ManagerFlags.hasPrefix("blockRoom")'), "global flag utilities must use prefix gates");
assert.ok(main.includes('isCpuFeatureEnabled("combat")') && main.includes("ManagerFlags.hasAnyPrefix"), "advanced combat must remain dormant without its opt-in and flags");
for (const feature of ["market", "autoPlanner", "visual", "crossShard", "crossShardTrade", "claimCrossShard", "deposits", "powerBank", "GCLRoom", "combat"]) {
    assert.ok(mainMount.includes(`"${feature}"`), `${feature} must remain explicitly gated`);
}
const crossShard = fs.readFileSync(path.join(root, "modules/manager_crossShard.js"), "utf8");
assert.ok(!crossShard.includes("global.InterShardMemory = undefined"), "cross-shard manager must not shadow the game API");
assert.ok(!crossShard.includes("init(){\n        return;"), "cross-shard manager must be restorable behind its feature gate");
assert.ok(crossShard.includes("pro.localShardData && pro.dirty"), "cross-shard state must only serialize after a material change");
assert.ok(crossShard.includes("Unknown cross-shard mission"), "unknown remote handlers must be rejected without throwing");
const crossShardClaim = fs.readFileSync(path.join(root, "modules/strategy_claimCrossShard.js"), "utf8");
assert.ok(!crossShardClaim.includes("String, body:"), "cross-shard spawn data must not leak an accidental String field");
const deposits = fs.readFileSync(path.join(root, "modules/strategy_deposits.js"), "utf8");
assert.ok(!deposits.includes('"raL3_"') && !deposits.includes("raL3_E49S31_1"), "Deposit harvesting must not create unrelated RaL combat flags");
assert.ok(mainMount.includes('"deposits"'), "deposit harvesting must require an explicit online opt-in");
assert.ok(mainMount.includes('"powerBank"'), "Power Bank harvesting must require an explicit online opt-in");
assert.ok(stationObserver.includes('isCpuFeatureEnabled("powerBank")'), "Observer Power Bank scans must share the feature gate");
assert.ok(managerRooms.includes('isCpuFeatureEnabled("powerBank")') && managerRooms.includes('ManagerFlags.hasPrefix("powerBank")'), "Power Bank room dispatch must remain dormant without missions");
assert.ok(deposits.includes('ManagerFlags.getFlagsByPrefixAndRoom("deposit", room.name)'), "Deposit missions must execute in the spawn room encoded in their flag name");
assert.ok(strategyPowerBank.includes('ManagerFlags.getFlagsByPrefixAndRoom("powerBank", room.name)'), "Power Bank missions must execute in the spawn room encoded in their flag name");
assert.ok(strategyPowerBank.includes("execSpawnTeams()") && strategyPowerBank.includes("AttackerPB") && strategyPowerBank.includes("HealerPB"), "Power Bank teams must spawn even when general combat is disabled");
assert.ok(strategyPowerBank.includes("flag.memory.directSpawnQueue") && strategyPowerBank.includes("dispatchPBSpawnQueue"), "Power Bank teams must keep their pair queue on the persistent PB mission flag");
assert.ok(strategyPowerBank.includes("hasValidMissionData") && strategyPowerBank.includes("typeof memory.id == \"string\""), "stale PB flags must be rejected before they can create an orphaned attacker");
assert.ok(strategyPowerBank.includes("taskData(flag, index)") && strategyPowerBank.includes("flagName: flag.name"), "PB creep tasks must snapshot their flag and target fields explicitly");
assert.ok(/(?:flag\.)?memory\.lastSpawnTime = Game\.time/.test(strategyPowerBank), "Power Bank respawn requests must be throttled by persistent mission state");
assert.ok(strategyPowerBank.includes("while (queue.spawnList.length)") && strategyPowerBank.includes("activeQueues[flag.name]"), "Power Bank attacker/healer queues must dispatch together when capacity permits");
assert.ok(main.includes("StrategyPowerBank.execSpawnTeams()"), "main loop must independently dispatch Power Bank spawn teams");
assert.ok(mainMount.includes("autoPlanner: true") && mainMount.includes("visual: true"), "opt-in features must remain enableable without another upload");
assert.ok(main.includes("Game.cpu.bucket >= 6000"), "optional auto-planning must keep the bucket safety guard");
assert.ok(!marketPrice.includes("pro.updatePrice()\nglobal.StrategyMarketPrice"), "market pricing must not run during script initialization");
assert.ok(market.includes("MARKET_SELL_PRICE_TTL = 1000"), "commodity profit prices must be cached across ticks");
assert.ok(market.includes("MARKET_ORDER_TTL = 100"), "market order queries must be cached across ticks");
assert.ok(market.includes(".commodities;"), "market strategy must consume the pricing result payload correctly");
assert.ok(market.includes("MARKET_MAX_COMMODITY_DEAL") && market.includes("MARKET_MIN_COMMODITY_DEAL"), "commodity sales must use bounded economical deal sizes");
assert.ok(market.includes("item.level > 0") && market.includes("item.profitMargin >= minimumMargin"), "automatic sales must select profitable higher-level commodities");
assert.ok(marketPrice.includes("COMMODITY_ANALYSIS_TTL = 5000") && marketPrice.includes("commodityAnalysisCache"), "reaction-chain pricing must be cached at a low-frequency interval");
assert.ok(marketPrice.includes("reactionDepth") && marketPrice.includes("minimumSellPrice"), "commodity analysis must expose full reaction depth and cost-based sale floors");
assert.ok(marketPrice.includes("Memory.marketCommodityAnalysis"), "commodity profitability summaries must remain inspectable in Memory");
assert.ok(prototypeRoom.includes("this._flagList = this._flagList || []"), "rooms without flags must expose an empty list");
assert.ok(prototypeRoom.includes("getHostileCreeps") && prototypeRoom.includes("getHostileStructures"), "tactical room queries must be cached per tick");
assert.ok(prototypeRoom.includes("getStructures"), "combat cost matrices must share a per-tick structure scan");
assert.ok(prototypeRoom.includes("_cpuHostileCreepCache") && !prototypeRoom.includes("this._hostileCreeps"), "tactical cache keys must not collide with engine Room internals");
assert.ok(prototypeRoom.includes("Array.isArray(this._cpuHostileCreepCache)"), "Room tactical caches must tolerate the structure-cache prototype Proxy");
assert.ok(stationDefense.includes("checkSafeMode(room, hostiles)"), "safe-mode detection must reuse the immediate hostile scan");
// W31N51 在核弹窗口只有外墙/核弹抢修可补到 3 只，其余最多 2 只。
// 2026-12-17 用户：能量过多 → RCL8 满级房多修墙（energy 15/25/40 万 → 2/3/4 只；
// shard3/isSaveCpu 除外）。能量分档之外仍只允许核弹窗口返回 3 只。
{
    const sanctioned = stationDefense.replace(/if \(nukes\.length\) return 3;/g, "")
        .replace(/if \(cfg && roomNukes\(room\)\.length\) return 3;/g, "")
        .replace(/if \(energy >= 250000\) return 3;/g, "");
    assert.ok(stationDefense.includes("getRepairWorkerLimit(room)") && stationDefense.includes("target * 0.6")
        && stationDefense.includes("if (energy >= 400000) return 4;")
        && stationDefense.includes("if (energy >= 150000) return 2;")
        && !sanctioned.includes("return 3;"),
        "near-target ramparts must use one maintenance worker, with only severe deficits scaling to two (energy tiers / nuke window excepted)");
}
assert.ok(strategyHighLevel.includes("workerLimit") && strategyHighLevel.includes("Math.floor((room.constructionSite.length - 1) / 5)") && !strategyHighLevel.includes("(room.storage.store[RESOURCE_ENERGY] - 250000) / 50000"), "only large construction batches may raise the bounded worker count");
assert.ok(warTeamCore.includes("hostileCreepsByRoom") && warTeamCore.includes("hostileTowersByRoom"), "team damage calculation must share tactical room scans");
assert.ok(warTeamCore.includes("hasSpawnList(flag)") && warTeamCore.includes("Removing invalid spawnTeam flag"), "invalid spawn-team flags must be removed before reading spawnList");
assert.ok(warTeamCore.includes("SPAWN_TEAM_TTL") && warTeamCore.includes("Removing expired spawnTeam flag"), "spawn-team queues expire instead of becoming permanent CPU work");
assert.ok(main.includes("global.TeamRaL1 && isCpuFeatureEnabled(\"combat\")"), "RaL combat spawning honours the emergency combat switch");
assert.ok(teamRaL1.includes("if (!flag) {") && teamRaL1.includes("this.suicide()"), "orphaned RaL creeps must stop safely when their flag is removed");
assert.ok(warTeamFlag.includes("hasPendingSpawnTeam") && warTeamFlag.includes("!pro.hasPendingSpawnTeam(r4.room.name)"), "persistent r4 flags cannot accumulate spawn queues");
assert.ok(consoleDashboard.includes("HelperCpuUsed.profileSummary()") && consoleDashboard.includes("avg profile CPU"), "dashboard uses stable room CPU aggregates instead of a single spike");
assert.ok(!highwayDefense.includes("log(code,PathFinder.search"), "highway flee must never repeat PathFinder just for logging");
assert.ok(attackRoom.includes("attackRoomTargetUntil"), "attack-room creeps must keep a short-lived selected target");
assert.ok(warCache.includes("cacheStructsTime[roomName] != Game.time"), "combat structure snapshots must refresh at most once per room per tick");
assert.ok(teamRaL1.includes("raL1TargetUntil") && strategyAtkL2.includes("atkL2TargetUntil"), "legacy combat creeps must reuse selected targets briefly");
assert.ok(betterMove.includes("let enableCpuStats = false"), "movement CPU instrumentation must default to off");
assert.ok(betterMove.includes("if (!enableCpuStats) return fn.apply(this, arguments)"), "normal moveTo calls must bypass analyzer timers");
assert.ok(betterMove.includes('!isCpuFeatureEnabled("visual")'), "legacy moveTo styles must obey the global visual gate");
assert.ok(betterMove.includes("setCpuStats(bool)"), "movement CPU instrumentation must remain explicitly switchable");
assert.ok(betterMove.includes("Memory.betterMoveAvoidRooms"), "manual route exclusions must survive global resets");
assert.ok(cpuHelper.includes("recordLongTerm(cpu)") && cpuHelper.includes("longTermSummary()"), "CPU telemetry must persist exact long-window statistics");
assert.ok(cpuHelper.includes("recordProfile(profile)") && cpuHelper.includes("profileSummary()"), "CPU telemetry must retain phase, role, and room profile averages");
assert.ok(cpuHelper.includes("room && room.my") && cpuHelper.includes("lastRoomPrune"), "CPU telemetry must ignore observer-only room samples and prune old snapshots");
assert.ok(strategyPowerBank.includes("recordMissionDecision") && strategyPowerBank.includes("skip:insufficient-decay"), "PB observation must retain one compact mission-decision diagnostic");
assert.ok(strategyPowerBank.includes("Memory.pendingPowerBanks") && managerFlags.includes("pendingPowerBanks"), "PB Flag data must survive createFlag's delayed visibility");
assert.ok(strategyPowerBank.includes("let MIN_DECAY = 4200"), "PB launches must reserve the safe 4,200-tick lifetime window");
assert.ok(strategyPowerBank.includes("!Game.flags[flagName]") && !strategyPowerBank.includes("delete Memory.flags[flagName]"), "PB Flag creation must trust visible Flags even when createFlag returns undefined");
assert.ok(managerRooms.indexOf("let powerBankActive") < managerRooms.indexOf("StrategyHighLevel.exec(room)"), "PB healer queues must dispatch before background room spawning");
assert.ok(managerFlags.includes("_flagPendingAt") && strategyDeposits.includes("Memory.flags[flagName]"), "Deposit and dynamic Flag Memory must survive delayed Flag visibility");
assert.ok(cpuHelper.includes("console.logUnsafe(output)"), "CPU charts must use the rich console API");
assert.ok(marketPrice.includes('console.logUnsafe(html)') && marketPrice.includes("printCommodityAnalysis"), "market HTML reports must use the rich console API");

const loggerOutput = [];
const loggerContext = {
    Game: {time: 123},
    RESOURCES_ALL: ["energy", "power"],
    console: {log() {}, logUnsafe(html) { loggerOutput.push(html); }},
};
loggerContext.global = loggerContext;
vm.runInNewContext(consoleLogger, loggerContext);
loggerContext.console.log("storage full", "energy");
loggerContext.Logger.error("failed", "power");
assert.ok(loggerOutput[0].includes("[WARNING]") && loggerOutput[0].includes("energy</span>"), "automatic warnings must color resource tokens");
assert.ok(loggerOutput[1].includes("[ERROR]") && loggerOutput[1].includes("power</span>"), "explicit errors must render with resource colors");

assert.ok(main.includes("HelperCpuUsed.recordLongTerm(Game.cpu.getUsed())"), "long-window CPU telemetry must record every completed tick");
assert.ok(main.includes("HelperCpuUsed.recordProfile(Game._coreCpuProfile)"), "low-frequency profiles must feed persistent module telemetry");
// moduleCpu / cpuLongTerm 曾经在 codeHealth 里存一份完整派生副本（4.6KB+），
// 与 Memory.cpuModuleTelemetry / cpuTelemetry 完全重复；现在改为按需计算，
// 这里锁定「不要再写回 codeHealth」。
assert.ok(!main.includes("moduleCpu:") && !main.includes("cpuLongTerm:"), "derived CPU summaries must not be persisted twice in code health");
assert.ok(manifest.includes("helper_cpuUsed"), "module CPU telemetry source must keep shipping");
assert.ok(main.includes("Game.time - previousHealth.lastErrorTick > 5000"), "stale code-health errors must expire from Memory");
assert.equal((fs.readFileSync(path.join(root, "modules/prototype_creep.js"), "utf8").match(/Creep\.prototype\.headTask =/g) || []).length, 1, "headTask must have one canonical definition");
assert.ok(!main.includes("space_action") && !main.includes("let P0"), "dead account-specific tick actions must stay removed");
assert.ok(!main.includes("_.keys(WAKE_TASK)"), "wake tasks must not allocate a Lodash key array every tick");
assert.ok(managerRooms.includes("let roomHash = room.hashCode()"), "room management must calculate its scheduling hash only once per room tick");
assert.ok(!stationHive.includes("spawnFailue"), "spawn failure guard must use the corrected property name");
execFileSync(process.execPath, [path.join(root, "scripts/audit-core-tasks.cjs")], { stdio: "inherit" });

const context = {
    Memory: {},
    Game: {
        time: 0,
        rooms: {E1S1: {my: true}, E9S9: {my: false}},
        cpu: {
            bucket: 9000,
            getUsed() { return context.Game.time / 5; },
        },
    },
    console: { log() {} },
};
context.global = context;
vm.runInNewContext(fs.readFileSync(path.join(root, "modules/helper_cpuUsed.js"), "utf8"), context);

context.Game.time = 100;
context.HelperCpuUsed.recordProfile({init:1, unitTasks:4, unitRoles:{carrier:2}, roomDetails:{E1S1:3}});
context.Game.time = 200;
context.HelperCpuUsed.recordProfile({init:3, unitTasks:6, unitRoles:{carrier:4}, roomDetails:{E1S1:1}});
const moduleCpu = context.HelperCpuUsed.profileSummary();
assert.equal(moduleCpu.samples, 2);
assert.equal(moduleCpu.phases.init.average, 2);
assert.equal(moduleCpu.roles.carrier.average, 3);
assert.equal(moduleCpu.rooms.E1S1.average, 2);
context.Game.time = 1200;
context.HelperCpuUsed.recordProfile({roomDetails:{E9S9:9}});
assert.equal(context.HelperCpuUsed.profileSummary().rooms.E9S9, undefined, "observer-only room timings must not enter persistent telemetry");

for (let time = 1; time < 5; time += 1) {
    context.Game.time = time;
    context.HelperCpuUsed.exec();
}
assert.equal(context.HelperCpuUsed.size, 0, "sampler should skip non-sample ticks");

for (let time = 5; time <= 5 * 605; time += 5) {
    context.Game.time = time;
    context.Game.cpu.bucket = 10000 - time / 5;
    context.HelperCpuUsed.exec();
}
assert.equal(context.HelperCpuUsed.size, 600, "sampler should cap its retained history");
assert.equal(context.HelperCpuUsed.series(context.HelperCpuUsed.cpu).length, 600);
assert.equal(context.HelperCpuUsed.series(context.HelperCpuUsed.cpu)[0], 6, "ring buffer must return chronological samples");
assert.equal(context.HelperCpuUsed.average(context.HelperCpuUsed.cpu, 20), 595.5, "sampler must average only recent values");

console.log("core profile checks passed");
assert.ok((stationSources.match(/memory\.fleeStep/g) || []).length >= 3,
    "defender kiting must cache the PathFinder direction in creep.memory and recompute at most every 4 ticks: the per-tick flee search was the measured 13.72 CPU/tick hotspot, and a 50-part/17-MOVE body only advances one tile every two ticks anyway");
assert.ok(/outerHostileSafetyFlee\(creep\)/.test(stationSources)
    && /let step = pro\.outerKeeperFleeStep\(creep, hunter\);/.test(stationSources)
    && /creep\.memory\.keeperFleeing = Game\.time;/.test(stationSources),
    "keeper evacuation must run before task dispatch and use deterministic adjacent-tile escape with hysteresis (no per-tick PathFinder)");
