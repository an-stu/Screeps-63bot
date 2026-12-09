// Zortea PB 坦克小队：镜像对拼模拟（用户 2026-12-09 修正版）。
//
// 双方配置相同（用户 2026-12-09）：
//   坦克 2×TOUGH(XGHO2) + 25M + 23A —— 690 伤害/tick；50 部件 = 5000 hits
//   奶妈 1R + 20M + 19H              —— **双方奶妈都不强化**（用户定稿）
// 我方奶妈可选强化档位只作为对照（无 / LO / LHO2 / XLHO2），对方奶妈始终无强化。
//
// 引擎模型（screeps/engine master，逐行核对）：
//   · creeps/tick.js `_applyDamage`：按 body 顺序结算，XGHO2 部件 `hits/0.3` 封顶，
//     总伤害减去 `Σ min(部件hits/ratio, 剩余) × (1-ratio)`；
//   · creep 的 hits 是**单一血池**（上限 = 部件数×100），`_recalc-body` 从 body
//     **尾部往前**分 hits ⇒ 前排 TOUGH 部件只在血池接近满时才有 hits，
//     战斗中大部分时间减伤**吃不到**（被打掉后要回到近满血才恢复）；
//   · 治疗只是一个 tick 内 `hits += heal`（随后 recalc），不会单独补前排。
// 贴身对拼：双方坦克互相 690/tick；奶妈贴身 heal 12/part（3 格 rangedHeal 4/part）。

const N_PARTS = 50, HITS_MAX = N_PARTS * 100;
const TANK_DMG = 23 * 30;
const HEAL_PARTS = 19, HEAL_MELEE = 12, HEAL_RANGED = 4;
const PB_HITS = 2_000_000;

function partHits(poolHits, index) {
    // _recalc-body：从尾部往前每个部件最多 100 hits
    return Math.max(0, Math.min(100, poolHits - 100 * (N_PARTS - 1 - index)));
}

function applyDamage(poolHits, damage, toughCnt) {
    let reduce = 0, effective = damage;
    for (let i = 0; i < N_PARTS && effective > 0; i++) {
        const ratio = i < toughCnt ? 0.3 : 1; // XGHO2 TOUGH 减伤
        const cap = partHits(poolHits, i) / ratio;
        const take = Math.min(cap, effective);
        reduce += take * (1 - ratio);
        effective -= take;
    }
    return poolHits - (damage - Math.round(reduce));
}

function simulate({ourHealBoost, healMode, enemyTough = 2}) {
    const healPerPart = healMode === "melee" ? HEAL_MELEE : HEAL_RANGED;
    const ourHeal = HEAL_PARTS * healPerPart * ourHealBoost;
    const enemyHeal = HEAL_PARTS * healPerPart; // 对方奶妈不强化
    let ourHp = HITS_MAX, enemyHp = HITS_MAX;
    let ticks = 0, ourDeadAt = 0, enemyDeadAt = 0;
    while (ticks < 500 && (!ourDeadAt || !enemyDeadAt)) {
        ticks++;
        const nextEnemy = applyDamage(enemyHp, TANK_DMG, enemyTough) + enemyHeal;
        const nextOur = applyDamage(ourHp, TANK_DMG, 2) + ourHeal;
        enemyHp = Math.min(HITS_MAX, nextEnemy);
        ourHp = Math.min(HITS_MAX, nextOur);
        if (enemyHp <= 0 && !enemyDeadAt) enemyDeadAt = ticks;
        if (ourHp <= 0 && !ourDeadAt) ourDeadAt = ticks;
        if (enemyDeadAt && ourDeadAt) break;
    }
    return {ourDeadAt, enemyDeadAt, ticks, ourHp: Math.max(0, ourHp), enemyHp: Math.max(0, enemyHp)};
}

const VARIANTS = [
    ["无强化（定稿）", 1],
    ["LO(T1) 仅对照", 2],
    ["LHO2(T2) 仅对照", 3],
    ["XLHO2(T3) 仅对照", 4],
];

console.log("Zortea 坦克小队镜像对拼（我方 2T(XGHO2)+25M+23A + 1R20M19H；对方同型、奶妈不强化）");
console.log("引擎口径：血池 5000，TOUGH 减伤只在前排有 hits 时生效，治疗只回血池。\n");
for (const enemyTough of [2, 1]) {
    console.log(`— 对方坦克 ${enemyTough}×T3 TOUGH（${enemyTough === 2 ? "完全镜像" : "只带一个 T3 强化部件"}）`);
    console.log("奶妈强化        贴身奶(12/part)                3格奶(4/part)");
    console.log("                我方坦亡  敌坦亡  残余hp        我方坦亡  敌坦亡  残余hp");
    for (const [name, mult] of VARIANTS) {
        const row = [];
        for (const healMode of ["melee", "ranged"]) {
            const r = simulate({ourHealBoost: mult, healMode, enemyTough});
            const fmt = v => (v ? String(v).padStart(4) + "t" : " 僵持");
            row.push(`${fmt(r.ourDeadAt)}   ${fmt(r.enemyDeadAt)}  ${String(Math.round(r.ourHp)).padStart(5)}`);
        }
        console.log(name.padEnd(15), row[0], "  ", row[1]);
    }
    console.log("");
}

console.log("");
console.log("结论（按用户定稿：双方奶妈都不强化）：");
console.log("· 对方 2×T3 TOUGH（完全镜像）：贴身僵持（每 tick 净伤 224 < 治疗 228，双方都不死）；");
console.log("  3 格奶（rangedHeal 76）时 10 tick 双方坦克同亡 ⇒ 平局。");
console.log("· 对方只有 1 个 T3 TOUGH 部件：我方贴身 ~12 tick 打死对方、自身近满血（胜）；");
console.log("  3 格奶也是我方胜（对方 9 tick 阵亡）。");
console.log("· 关键阈值就是「对方 T3 TOUGH 部件数」：多一个就从送死变成僵持；");
console.log("  我方奶妈强化只影响我方存活，不改变对方坦克被治疗（228/tick）的事实。");
console.log(`· PB 200 万血：坦克 DPS 690 需要 ~${Math.ceil(PB_HITS / TANK_DMG)} tick，远超单只寿命，必须多波。`);
