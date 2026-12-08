/**
 * 同 shard 本地 salvage（用户 2026-12-04）：E30S30 这类无主房出现 system
 * 补给车队（cargo 到期掉 5,000 XGH2O 墓碑）时，就近主房派 HAULER 去贴身等
 * deathTick、抢完运回。护送队不打无攻击性的爬（salvageField 实测注记）。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const src = fs.readFileSync(path.join(__dirname, "../modules/strategy_npcConvoy.js"), "utf8");
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

{
    const code = strip(src);
    // 系统账号识别（修复未定义的 SYSTEM_USERNAME）
    assert.ok(/const SYSTEM_USERNAME = "Screeps"/.test(code), "SYSTEM_USERNAME 必须定义");
    assert.ok(/const SYSTEM_USER_ID = "59ce491bd1d0df62f816a8e6"/.test(code), "系统账号 id 兜底");
    assert.ok(/function systemOwned\(creep\)/.test(code), "systemOwned 必须存在");
    // 本地任务与调度
    assert.ok(/Creep\.prototype\.npcConvoySalvageLocal = function/.test(code), "本地任务 handler 必须存在");
    assert.ok(/function execLocal\(\)/.test(code), "execLocal 调度必须存在");
    assert.ok(/execScoutWatch,execLocal\}/.test(code.replace(/\s+/g, "")), "execLocal 必须导出");
    // 贴身先后：死亡前 salvagePark、到期才 withdraw
    const park = code.indexOf("if (Game.time < task.deathTick) {");
    const withdraw = code.indexOf("creep.withdraw(stash, task.resource)");
    assert.ok(park > 0 && withdraw > park, "先贴身等待，到期后才抢墓碑");
    // 观察房配置走 Memory 或 npcConvoy_<home>_<room> 旗；无视野只请求 observer，
    // 不凭旧 op 盲派。
    assert.ok(/Memory\.npcConvoyLocalWatch/.test(code), "观察房必须支持 Memory 配置");
    assert.ok(/getFlagsByPrefix\("npcConvoy"\)/.test(code), "支持 npcConvoy_<home>_<room> 插旗任务");
    assert.ok(/StationObserver\.requestRoom\(w\.room, w\.home, true\)/.test(code),
        "无视野时必须请求 observer 扫描");
    assert.ok(/npcConvoyLocalScan/.test(code) && /RECHECK_INTERVAL/.test(code),
        "observer 扫描必须按 RECHECK_INTERVAL 轮询，不能每 tick 请求");
    assert.ok(!/due = !intel \|\|/.test(code), "不得在无视野时凭旧 op 盲派");
    // 只认系统 cargo 的 XGH2O：真实 intel 与墓碑都必须过这个筛子。
    assert.ok(/NPC_CONVOY_RESOURCE/.test(code), "本地 salvage 只收 XGH2O（线上无 RESOURCE_XGH2O 常量）");
    assert.ok(/function isSystemCargoName/.test(code), "系统 cargo 名字判定必须存在");
    assert.ok(/function localSystemTombstones/.test(code), "只从系统 cargo 墓碑建任务");
    assert.ok(/t\.store\[NPC_CONVOY_RESOURCE\]/.test(code), "墓碑必须含 XGH2O");
    assert.ok(/isSystemCargoName\(t\.creep && t\.creep\.name\)/.test(code),
        "墓碑必须匹配系统 cargo 名字");
    assert.ok(!/Object\.keys\(tombs\[0\]\.store\)\[0\]/.test(code),
        "不得再从任意墓碑的第一个资源键建任务");
    assert.ok(/task\.resource !== NPC_CONVOY_RESOURCE/.test(code),
        "旧 energy 误任务必须在执行端回主房");
    assert.ok(/task\.cargo\.every\(isSystemCargoName\)/.test(code),
        "执行端只接受系统 cargo 任务");
    assert.ok(/createFlag\(name\)/.test(code) && /auto: true/.test(code),
        "看到系统车队后才自动插旗，并标记 auto");
    assert.ok(/localHaulerCount\(amount\)/.test(code), "按 XGH2O 总量计算搬运数量");
    assert.ok(/localCapacityBoost/.test(code) && /BOOST_RES\["capacity"\]/.test(code),
        "容量不足时按 deposit 同口径评估 KH 强化");
    assert.ok(/haulerBody\(LOCAL_HAULER_PAIRS\)/.test(code), "NPC 搬运体型统一 1C1M×25");
    // pillage 不再承担车队回收
    const pillage = fs.readFileSync(path.join(__dirname, "../modules/strategy_pillage.js"), "utf8");
    assert.ok(!/holdUntil/.test(pillage), "pillage 不得再挂车队等待逻辑（已还原）");
    assert.ok(!/FIND_TOMBSTONES/.test(pillage), "pillage 不得新增墓碑目标（已还原）");
}

{
    const main = fs.readFileSync(path.join(__dirname, "../modules/main.js"), "utf8");
    assert.ok(/StrategyNpcConvoy\.execLocal\(\)/.test(main), "main.js 必须调用 execLocal");
}

console.log("npc convoy local salvage checks passed");
