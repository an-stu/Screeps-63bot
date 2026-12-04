// 外矿撤退政策（用户 2026-11-26 / 2026-11-28 定稿）：
//   · 有攻击部件的 Invader 出现 ⇒ 除 defenser 外的所有外矿爬退到矿区房外 1~2 格等待
//     （不再跑回主房 storage，威胁清零后马上回矿；只剩 heal-only Invader 视为安全）；
//   · 恰好 1 个 Invader ⇒ defenser 进场清理；
//   · 可击败的双怪 ⇒ 派/复用一只近战；无可验证情报或不划算 ⇒ 继续等；
//   · 有视野 ⇒ 直接按 Invader=0 解除；
//   · 无视野 ⇒ 按最后目击时的剩余 TTL 推算自然死亡，过期自动解除。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = f => fs.readFileSync(path.join(root, "modules", f), "utf8");
const strip = t => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");

const src = read("station_sources.js");
const code = strip(src);
const strat = strip(read("strategy_outerHarvest.js"));
const creepCode = strip(read("prototype_creep.js"));

// ① 撤退状态：>=1 落闸；有视野看到 0 直接解除；无视野按最后目击 TTL 过期
{
    const m = /outerRetreatCheck\(roomOrName\) \{[\s\S]*?\n    \},/.exec(code);
    assert.ok(m, "outerRetreatCheck 必须存在");
    const body = m[0];
    assert.ok(/if \(effectiveThreat >= 1\) \{/.test(body) && /count: total \+ otherHostiles/.test(body)
        && /threatCount: threatCount \+ otherHostiles/.test(body)
        && /expireAt: Game\.time \+ maxTtl \+ OUTER_INVADER_EXPIRE_MARGIN/.test(body),
        "有攻击部件的 Invader、或武装/未知体的玩家敌对都要触发撤退并记录到期时间");
    assert.ok(/let effectiveThreat = threatCount \+ otherThreats/.test(body),
        "玩家敌对必须并入撤退判据（2026-12-03 E46S29 反杀教训）");
    assert.ok(/threatCount === 0 && \(liveInfo\.otherHostiles \|\| 0\) === 0/.test(body),
        "只剩 heal-only Invader 且无其它敌对时按安全处理");
    assert.ok(/else if \(mem\.outerRetreat\) delete mem\.outerRetreat;/.test(body),
        "有视野且威胁=0 时必须直接解除撤退");
    assert.ok(code.includes("OUTER_INVADER_LIFE_FALLBACK") && code.includes("OUTER_INVADER_EXPIRE_MARGIN"),
        "无视野兜底必须使用 Invader 寿命常量");
}
{
    const m = /outerRetreatState\(roomName\) \{[\s\S]*?\n    \},/.exec(code);
    assert.ok(m && /if \(Game\.time > state\.expireAt\)/.test(m[0])
        && /delete mem\.outerRetreat/.test(m[0]),
        "无视野的撤退状态必须在最后目击 TTL 到期后自动解除");
}

// ② 除 defenser 外的所有外矿任务都必须先撤退
const RETREAT_TASKS = [
    "harvestEnergyOuterKeeper", "harvestMineralOuterKeeper", "harvestMineralOuterCarry",
    "buildOuterMineralContainer", "reserveOuterHar",
    "harvestEnergyOuterCarry", "harvestEnergyOuterCarryRoadBuilder",
];
for (const name of RETREAT_TASKS) {
    const re = new RegExp(`Creep\\.prototype\\.${name} = function \\(\\) \\{[\\s\\S]{0,450}?outerRetreatCheck`);
    assert.ok(re.test(code), `${name} 必须执行撤退检查`);
}
assert.ok(!/if \(pro\.outerRetreatCheck\(task\.roomName\)\)/.test(code),
    "撤退检查必须先判 task 存在");
assert.ok(/let retreatRoom = task && task\.mineRoom;/.test(code)
    && /this\.room\.name !== this\.memory\.roomName[\s\S]{0,100}?outerRetreatCheck\(this\.room\.name\)/.test(code)
    && /outerCarrierReturningDuringRetreat\(this, task\)/.test(code),
    "路线维修爬优先用 mineRoom 判撤退；legacy 任务缺 mineRoom 时以当前矿房补判，矿房外回程（roadDir=1）仍放行");
const move = /outerRetreatMove\(creep, dropEnergy\) \{[\s\S]*?\n    \},/.exec(code)[0];
assert.ok(move.includes("Math.max(1, Math.min(48, x))") && move.includes("maxRooms:1"),
    "撤退后待命点停在矿区边界外一格，走位必须限在本房");
assert.ok(move.includes("moveOuterCarrierOnRoad(creep, task, data, 1)")
    && !move.includes("moveOuterCarrierOnRoad(creep, task, data, -1)"),
    "撤退走主房方向，房外不得反向折返");
assert.ok(/outerCarrierReturningDuringRetreat\(creep, task\) \{[\s\S]*?creep\.room\.name !== task\.mineRoom && task\.roadDir !== -1/.test(code),
    "撤退出矿房后必须放行回主房卸货的 carrier（roadDir=1）");
assert.ok(/outerRetreatCheck\(retreatRoom\)[\s\S]{0,180}?!pro\.outerCarrierReturningDuringRetreat\(this, task\)/.test(code),
    "roadBuilder 的撤退闸必须带「回程放行」例外");

// ②b 高优先级 reserver 补员也必须服从撤退：Invader 在场时连 claimer/reserver
// 都不许生（用户 2026-11-29 的 shard2_78439166_2 白跑案例）。
{
    const m = /trySpawnReservers\(spawnRoom\) \{[\s\S]*?\n    \},/.exec(code);
    assert.ok(m, "trySpawnReservers 必须可定位");
    assert.ok(/if \(pro\.outerRetreatCheck && pro\.outerRetreatCheck\(targetRoomName\)\) continue;/.test(m[0]),
        "reserver 补员必须先查 outerRetreat，Invader 在场时不得生 claimer/reserver");
}

// ③ defenser：单怪照旧，双怪只有通过专项战斗判定的防守爬进场
{
    const m = /Creep\.prototype\.outerDefense = function \(\) \{[\s\S]*?\n\};/.exec(code);
    assert.ok(m, "outerDefense 必须可定位");
    const body = m[0];
    assert.ok(/let retreat = task && pro\.outerRetreatCheck\(task\.roomName\);/.test(body),
        "defenser 也要读取当 tick 的撤退状态");
    assert.ok(/if \(pro\.outerInvaderDuoFighter\(task\.roomName, retreat\) !== this\) \{[\s\S]{0,230}?return pro\.outerRetreatMove\(this, false\);/.test(body),
        "未通过双怪判定的防守爬不进场；普通单怪仍走原流程");
    const retireIdx = body.indexOf("outerDefenderIdleShouldRetire");
    assert.ok(retireIdx > 0 && body.indexOf("outerRetreatCheck") < retireIdx,
        "撤退判断要排在退役判断之前");
    assert.ok(!body.includes("if (task && pro.outerRetreatCheck(task.roomName)) return pro.outerRetreatMove"),
        "不得恢复「任何撤退状态下 defenser 都离场」的旧逻辑");
    assert.ok(!/trySpawnOuterDefenser\(roomName, spawnRoom, isInvader\) \{\s*if \(spawnRoom\.spawnFailure\) return null;/.test(code),
        "defenser 补员不得被 spawnFailure 粘滞标记挡住（本房任一孵化失败都会置真）");
}

// ④ 派兵顺序：defense pre-pass 必须在所有外矿经济爬之前
{
    const defIdx = strat.indexOf("StationSources.trySpawnOuterDefenser");
    const reserveIdx = strat.indexOf("StationSources.trySpawnReservers?.(room)");
    const keeperIdx = strat.indexOf("StationSources.trySpawnOuterHarKeeper(targetRoomName");
    const carrierIdx = strat.indexOf("StationSources.trySpawnOuterHarCarrier(targetRoomName");
    assert.ok(defIdx > 0 && defIdx < reserveIdx && defIdx < keeperIdx && defIdx < carrierIdx,
        "defenser pre-pass 必须排在 reserver / keeper / carrier 之前（外矿最高优先）");
    assert.ok(/row\.needsDefense \|\| !!row\.retreat/.test(strat),
        "有威胁或撤退状态下都要尝试 defenser 派发（双怪由派兵函数评估）");
    assert.ok(/if \(!outerRetreat\) pro\.spawnTowerBuster\(targetRoomName, spawnRoom\);/.test(strat),
        "tower 专队仍只在未撤退时派");
    // 用户 2026-12-02：core 必须及时打掉 —— 拆核派发不受撤退/invaderCoreBlocks 影响。
    const coreCall = strat.indexOf("pro.spawnCoreBuster(targetRoomName, room);");
    assert.ok(coreCall > 0 && coreCall < strat.indexOf("if (!rows.length) return;"),
        "core 专队在 rows 早退前独立派发，撤退状态也照派");
}

// ⑤ 撤退期不再派 scouter：有 defenser 直接确认，没 defenser 等 TTL 自然到期
assert.ok(!strat.includes("retreatProbe"),
    "撤退分支不得再派 scouter/retreatProbe（用户 2026-11-29）");
assert.ok(/if \(outerRetreat\) \{[\s\S]{0,220}?continue;/.test(strat),
    "撤退状态仍必须直接 continue，不能进入外矿生产");

// ⑥ Multiple Invaders are held from all new legacy NPC dispatch, whether the
// room is visible or only has still-active retreat memory. Pure body/micro
// helpers remain independently testable, but no pair path is launched here.
assert.ok(code.includes(
    "if (harRoom ? pro.outerInvaderCount(harRoom) >= 2 : retreat?.count >= 2) return null;"),
    "visible and remembered groups must both bypass legacy dispatch");
assert.ok(!code.includes("trySpawnOuterInvaderDuo(targetName, spawnRoom, state)"),
    "the legacy dispatch path must not start the former duo operation");
assert.ok(/if \(invaders\.length >= 2\) return 1;/.test(code),
    "≥2 时编制最多只需要单只防守爬");

// ⑦ 无威胁的普通矿房：防守爬要退役，不能站到 ttl 耗尽
{
    const body = /Creep\.prototype\.outerDefense = function \(\) \{[\s\S]*?\n\};/.exec(code)[0];
    const retireIdx = body.indexOf("outerDefenderIdleShouldRetire");
    assert.ok(body.indexOf("recycleCreep", retireIdx) > retireIdx,
        "退役要走 recycleCreep（回收能量）");
}

// ⑧ 单只 invader：普通矿房编制 1；keeper 房仍按窝数
{
    const m = /if \(invaders\.length === 1\) \{[\s\S]*?\n        \}/.exec(code);
    assert.ok(m, "1 invader 分支必须存在");
    assert.ok(/if \(lairs\) return Math\.max\(1, Math\.min\(4, Math\.ceil\(lairs \/ 2\)\)\);/.test(code),
        "keeper 房仍按「一爬管两窝」");
    assert.ok(/if \(lairs\) return Math\.max\(1, Math\.min\(4, Math\.ceil\(lairs \/ 2\)\)\);\s*\n\s*return 1;/.test(code),
        "普通矿房（无 lair）单只 invader 返回 1");
}

console.log("outer retreat policy checks passed (multi-Invader dispatch held)");
