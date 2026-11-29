// 2026-11-29 用户定稿：外矿 defenser 是**外矿相关爬的最高优先**，但不得
// 超过主房 keeper/carrier；同时必须在 upgrader 与本房/外矿 mineral 之前。
//
// 这条顺序靠调用位置实现（不是显式优先级表），以后重构很容易被顺手改回去。
// 这里按源码顺序钉死：
//   主房 keeper → 主房 carrier → 外矿 pass（defenser pre-pass → reserver /
//   外矿 keeper / 外矿 carrier / 外矿 mineral）→ upgrader → 本房 mineral。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const high = fs.readFileSync(path.join(root, "modules", "strategy_highLevel.js"), "utf8");
const low = fs.readFileSync(path.join(root, "modules", "strategy_lowLevel.js"), "utf8");
const outer = fs.readFileSync(path.join(root, "modules", "strategy_outerHarvest.js"), "utf8");

function index(source, needle, label) {
    const i = source.indexOf(needle);
    assert.ok(i >= 0, "找不到顺序锚点：" + label + " -> " + needle);
    return i;
}

// ── high-level：主房核心 → 外矿 → upgrader → 本房 mineral ────────────────
{
    const keeper = index(high, "StationSources.trySpawnHarKeeper(room)", "high home keeper");
    const carrier = index(high, "pro.trySpawnCarrier(room); // 一定要在carrierManager后面", "high home carrier");
    const outerPass = index(high, "StrategyOuterHarvest.exec(room)", "high outer pass");
    const upgrader = index(high, "StationUpgrade.spawnUpgrader(room)", "high upgrader");
    const mineral = index(high, 'StationHive.deferSpawn("mineral"', "high home mineral");
    assert.ok(keeper < carrier, "主房 keeper 先于 carrier");
    assert.ok(carrier < outerPass, "主房 keeper/carrier 必须先于外矿 pass（defenser 不能抢主房核心）");
    assert.ok(outerPass < upgrader, "外矿 defenser pre-pass 必须先于 upgrader");
    assert.ok(outerPass < mineral, "外矿 defenser pre-pass 必须先于本房 mineral 孵化");
}

// ── low-level：keeper → carrier → 外矿 → upgrader ────────────────────────
{
    const keeper = index(low, "StationSources.trySpawnHarKeeper(room);", "low home keeper");
    const carrier = index(low, 'StationHive.trySpawn(room, room.name, fullCarrierBody, "carrier", []);', "low home carrier");
    const outerPass = index(low, "StrategyOuterHarvest.exec(room)", "low outer pass");
    const upgrader = index(low, "StationUpgrade.spawnUpgrader(room)", "low upgrader");
    assert.ok(keeper < carrier, "低 RCL 主房 keeper 先于 carrier");
    assert.ok(carrier < outerPass, "低 RCL 主房 keeper/carrier 必须先于外矿 pass");
    assert.ok(outerPass < upgrader, "低 RCL 外矿 defenser 必须先于 upgrader");
}

// ── outer pass 内部：defense pre-pass 在外矿经济爬最前 ───────────────────
{
    const coreGate = index(outer, "if (!pro.homeCoreReady(room)) return;", "homeCoreReady gate");
    const defense = index(outer, "StationSources.trySpawnOuterDefenser(targetRoomName, room,", "defense pre-pass");
    const reserve = index(outer, "StationSources.trySpawnReservers?.(room)", "reserver");
    const mineral = index(outer, "StationSources.trySpawnOuterMineralKeeper(targetRoomName", "outer mineral");
    const keeper = index(outer, "StationSources.trySpawnOuterHarKeeper(targetRoomName", "outer keeper");
    const carrier = index(outer, "StationSources.trySpawnOuterHarCarrier(targetRoomName", "outer carrier");
    assert.ok(coreGate < defense, "主房核心未就绪时外矿 pass 直接返回，defenser 不能越过主房 keeper/carrier 闸门");
    assert.ok(defense < reserve, "defenser 必须先于 reserver");
    assert.ok(defense < mineral, "defenser 必须先于外矿 mineral keeper");
    assert.ok(defense < keeper, "defenser 必须先于外矿 keeper");
    assert.ok(defense < carrier, "defenser 必须先于外矿 carrier");
}

console.log("spawn priority order: home keeper/carrier > outer defender > upgrader/mineral, outer economy last");
