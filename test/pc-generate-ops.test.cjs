const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");

// ── PC 必须使用自带的 PWR_GENERATE_OPS 自产 ops ──────────────────────────────
//
// 2026-11-03 现场事故：4 只 PC ops=0（所在房 ops < 200，needGetOps 永不成立），
// 工厂全部 prod0、PC 空转 —— 而 PWR_GENERATE_OPS 是 0 级就自带、无消耗、只吃冷却
// 的能力，整个代码库却从未调用。这里锁住三件事：
//   ① prototype 上有 needGenerateOps（校验等级/冷却/上限）
//   ② 存活 OPF 先续命，随后在任何生产任务之前生成 ops
//   ③ usePower 的目标就是 PWR_GENERATE_OPS
{
    const pcCode = strip(fs.readFileSync(path.join(root, "modules", "prototype_powerCreep.js"), "utf8"));
    assert.ok(/PowerCreep\.prototype\.needGenerateOps = function \(\) \{[\s\S]*?this\.powers\[PWR_GENERATE_OPS\][\s\S]*?pw\.cooldown > 0[\s\S]*?OPS_MAX_CARRY_CNT/.test(pcCode),
        "needGenerateOps 必须校验 PWR_GENERATE_OPS 的冷却与携带上限");
    assert.ok(/PowerCreep\.prototype\.generateOps = function \(\) \{\s*return this\.usePower\(PWR_GENERATE_OPS\);/.test(pcCode),
        "generateOps 必须调用 usePower(PWR_GENERATE_OPS)");

    const highCode = strip(fs.readFileSync(path.join(root, "modules", "strategy_factoryPowerCreep.js"), "utf8"));
    const genIdx = highCode.indexOf("if (pc.needGenerateOps()) pc.generateOps();");
    const renewIdx = highCode.indexOf("pc.needRenewInRoom()");
    const serviceIdx = highCode.indexOf("pc.serviceReliefSpawn");
    const factoryIdx = highCode.indexOf("let factoryNeedsPower");
    assert.ok(renewIdx > 0 && genIdx > renewIdx, "低寿命 OPF 必须先续命");
    assert.ok(genIdx < serviceIdx && genIdx < factoryIdx, "正常 OPF 在加速和工厂工作之前生成 ops");
}

// ── manager_creeps 的按档产量必须夹住数组下标（两次踩坑：-1 与 +1 都炸过）──────
{
    const mcCode = strip(fs.readFileSync(path.join(root, "modules", "manager_creeps.js"), "utf8"));
    assert.ok(/effect\[Math\.min\(pcPower\.level, POWER_INFO\[PWR_GENERATE_OPS\]\.effect\.length - 1\)\]/.test(mcCode),
        "manager_creeps 的产量下标必须 clamp（effect[level-1] 与 effect[level] 都曾越界）");
}

console.log("pc generate ops checks passed");
