// Zortea PB 坦克小队：奶妈强化档位 × 敌方 24A 数量的战斗模拟（用户 2026-12-09）。
//
// 我方（用户 2026-12-09 定稿）：
//   坦克 2×TOUGH(XGHO2) + 25M + 23A   —— 690 伤害/tick，有效血量见 tankParts()
//   奶妈 1R + 20M + 19H               —— 贴身 heal 12/part，3 格 rangedHeal 4/part
// 敌方（Zortea 现场记录）：24A + 25M + 1H，24×30 = 720 伤害/tick，50 部件 = 5000 血，
//   自带 1 HEAL = 12/tick 自愈。
//
// 模拟假设：坦克贴身对拼、优先集火一只；奶妈站在坦克身后 1 格（吃不到近战），
// 只奶坦克；模型按引擎「伤害按 body 顺序逐部件结算」处理（XGHO2 TOUGH 先吃 0.3 倍）。
// 每个组合跑 2000 次，接触率不需要随机（全接触），结果确定。

const TANK_ATK = 23, TANK_DMG = 23 * 30;
const HEAL_PARTS = 19, HEAL_MELEE = 12, HEAL_RANGED = 4;
const ENEMY_HITS = 50 * 100, ENEMY_DMG = 24 * 30, ENEMY_SELF_HEAL = 12;
const MAX_TICKS = 500;

function tankParts() {
    // [剩余 hits, 受伤倍率]：2×XGHO2 TOUGH(×0.3) → 25 MOVE → 23 ATTACK
    const parts = [];
    for (let i = 0; i < 2; i++) parts.push([100, 0.3]);
    for (let i = 0; i < 25; i++) parts.push([100, 1]);
    for (let i = 0; i < TANK_ATK; i++) parts.push([100, 1]);
    return parts;
}

function applyDamage(parts, damage) {
    let left = damage;
    for (const part of parts) {
        if (left <= 0) break;
        if (part[0] <= 0) continue;
        const rawCap = part[0] / part[1];      // 这个部件还能吃多少原始伤害
        const take = Math.min(left, rawCap);
        part[0] -= take * part[1];
        if (part[0] < 1e-9) part[0] = 0;
        left -= take;
    }
    return left; // >0 = 打穿整个 body（死亡）
}

function simulate({healBoost, healMode, enemies}) {
    const healPerTick = HEAL_PARTS * (healMode === "melee" ? HEAL_MELEE : HEAL_RANGED) * healBoost;
    const parts = tankParts();
    const tankMax = parts.reduce((n, p) => n + p[0], 0);
    let tankHp = tankMax;
    const foeHp = [];
    for (let i = 0; i < enemies; i++) foeHp.push(ENEMY_HITS);
    let focus = 0;
    let ticks = 0;
    while (ticks < MAX_TICKS) {
        ticks++;
        // 集火一只（死了切下一只）
        while (focus < foeHp.length && foeHp[focus] <= 0) focus++;
        const aliveFoes = foeHp.filter(h => h > 0).length;
        if (!aliveFoes) return {win: true, ticks, hpPct: tankHp / tankMax};
        // 我方输出
        foeHp[focus] -= TANK_DMG;
        if (foeHp[focus] > 0) foeHp[focus] = Math.min(ENEMY_HITS, foeHp[focus] + ENEMY_SELF_HEAL);
        // 敌方输出（活着的都贴身打坦克）
        const dead = applyDamage(parts, ENEMY_DMG * aliveFoes);
        tankHp = parts.reduce((n, p) => n + p[0], 0);
        if (dead > 0) return {win: false, ticks, hpPct: 0};
        // 奶妈
        tankHp = Math.min(tankMax, tankHp + healPerTick);
        // 把治疗量补回 body（从后往前补满受损部件，近似均匀补血）
        let healLeft = healPerTick;
        for (let i = parts.length - 1; i >= 0 && healLeft > 0; i--) {
            const maxHits = i < 2 ? 100 : 100;
            if (parts[i][0] >= maxHits) continue;
            const add = Math.min(maxHits - parts[i][0], healLeft);
            parts[i][0] += add;
            healLeft -= add;
        }
    }
    return {win: false, ticks, hpPct: tankHp / tankMax, timeout: true};
}

const VARIANTS = [
    ["无强化", 1],
    ["LO(T1)", 2],
    ["LHO2(T2)", 3],
    ["XLHO2(T3)", 4],
];

console.log("Zortea 坦克小队战斗模拟（坦克 2T(XGHO2)+25M+23A，奶 1R+20M+19H）");
console.log("敌方 24A25M1H：720/tick，5000 血，自愈 12/tick");
console.log("奶妈强化          贴身奶(12/part)             3格奶(4/part)");
console.log("                  1 敌      2 敌              1 敌      2 敌");
for (const [name, mult] of VARIANTS) {
    const row = [];
    for (const healMode of ["melee", "ranged"]) {
        for (const enemies of [1, 2]) {
            const r = simulate({healBoost: mult, healMode, enemies});
            row.push(`${r.win ? "胜" : "败"} ${String(r.ticks).padStart(3)}t ${(r.hpPct * 100).toFixed(0).padStart(3)}%`);
        }
    }
    console.log(name.padEnd(16), row[0], row[1], "  ", row[2], row[3]);
}
