
global.isSaveCpu = Game.shard.name === "shard3"
// 任务派发节流开关（按 shard 持久化在各自的 Memory）：
//   true  = 沿用 %3 / economyInterval / 9-tick 拾取缓存，省 CPU；
//   false = 经济 pass 与拾取刷新每 tick 跑，消除接任务前的 multi-tick 空窗。
// 仅 shard3 可开启；其他 shard 忽略旧 Memory 中的 true。
global.taskDispatchThrottle = isSaveCpu && Memory.taskDispatchThrottle !== false
global.MIN_CPU = false
global.WHO_AM_I = "an_w"
// Optional work is off by default only when it has no survival value. Override
// a value in Memory.cpuFeatures, for example: Memory.cpuFeatures.market = false.
global.CPU_FEATURES = {
    market: true,
    autoPlanner: true,
    visual: true,
    observer: true,
    outerHarvest: true,
    scouter: true,
    claim: true,
    cleanBuild: true,
    blockRoom: true,
    pillage: true,
    crossShard: true,
    crossShardTrade: true,
    claimCrossShard: true,
    deposits: true,
    powerBank: true,
    npcConvoy: true,
    GCLRoom: true,
    combat: true,
}
global.CPU_OPT_IN_FEATURES = new Set(["market","autoPlanner","visual","crossShard","crossShardTrade","claimCrossShard","deposits","powerBank","npcConvoy","GCLRoom","combat"])
global.isCpuFeatureEnabled = name => {
    if ((name === "deposits" || name === "powerBank")
        && Game.shard.name === "shard3"
        && ((Game.cpu ? Game.cpu.bucket : 10000) < 5000 || MIN_CPU)) return false;
    let value = (Memory.cpuFeatures || {})[name];
    if(CPU_OPT_IN_FEATURES.has(name))return value === true && CPU_FEATURES[name] !== false;
    return value !== false && CPU_FEATURES[name] !== false;
}
// Creep and spawn naming always require the local shard identifier, even when
// the online cross-shard feature gate is temporarily disabled.
global.LOCAL_SHARD_NAME = Game.shard.name
global.RUNTIME_PROFILE = {
    version: "0.78.659",
    uploadedModules: 85,
    restoredSnapshotModules: 69,
    intentionallyExcluded: []
}

// 数据结构
require("algo_wasm_PriorityQueue")
require("algo_algorithm")

// class
require('class_RoomArray');

// helper
require('helper_consoleLogger');
require('helper_cpuUsed');
require('helper_roomResource');
require('helper_error');
require('helper_visual');
require('helper_consoleDashboard');
require('helper_telemetrySegment');

// tools and addition
require("utils");
require("utils_task");
require("超级移动优化hotfix 0.9.4");
require('极致建筑缓存 v1.4.3');
require('prototype_creep');
require('prototype_powerCreep');
require('prototype_room');
require('prototype_roomPostiton');
require('prototype_store');
require('prototype_flag');

require('manager_rooms');
require('manager_creeps');
require('manager_flags');
require('manager_planner');
require('manager_autoPlanner');
require('manager_missions');
require('manager_crossShard');

// Advanced combat is shipped as one dependency-complete package. Its tick
// dispatchers remain dormant until Memory.cpuFeatures.combat is explicitly set.
require('war_damageCal');
require('war_cache');
require('war_teamCore');
require('war_teamControl');
require('war_teamFlag');
require('war_attackRoom');
require('war_defenseCore');
require('war_powerCreepOperator');
require('teamL2');

require('station_defense');
require('station_siege');
require('station_sources');
require('station_minetral');
require('station_hive');
require('station_carry');
require('station_upgrade');
require('station_work');
require('station_tower');
require('station_lab');
require('station_factory');
require('station_observer');
require('strategy_npcConvoy');

require('strategy_lowLevel');
require('strategy_highLevel');
require('strategy_minSizeRoom');
require('strategy_factoryPowerCreep');
require('strategy_resourceBalance');
require('strategy_outerHarvest');
require('strategy_outerInvaderPlan');
require('strategy_outerInvaderDefense');
require('strategy_scouter');
require('strategy_marketPrice');
require('strategy_market');
require('strategy_claim');
require('strategy_tradeCrossShard');
require('strategy_claimCrossShard');
require('strategy_buildCrossShard');
require('strategy_crossShardHaul');
require('strategy_crossShardSupply');
require('strategy_cleanBuild');
require('strategy_blockRoom');
require('strategy_pillage');
require('strategy_deposits');
require('strategy_powerBank');
require('strategy_GCLRoom');
require('strategy_atkL2');
require('strategy_defenserHighWay');
require('strategy_raLCombat');
require('team_raL1');
require('strategy_raL6');
require('strategy_raL1Siege');
require('strategy_meleeDefense');
require('strategy_meleeDefenseLegacy');

// Keep the console entry points without evaluating either large corpus at
// boot. An explicit console call still works with automatic chat switched off.
function loadChat() {
    if (global.TalkCustom === undefined) require('闲聊语料自定义');
    require('闲聊 v1.0');
}
global.TalkAll = function lazyTalkAll() {
    loadChat();
    if (global.TalkAll !== lazyTalkAll) return global.TalkAll();
};
Creep.prototype.randomSay = function lazyRandomSay(chance) {
    loadChat();
    if (Creep.prototype.randomSay !== lazyRandomSay) return Creep.prototype.randomSay.call(this, chance);
};
