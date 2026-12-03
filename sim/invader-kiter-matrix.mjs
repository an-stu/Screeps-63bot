// 非强化 kiter 体型的蒙特卡洛矩阵（用户 2026-12-04）：
//   对 shard2/E57S29 实测的两只 Invader（GO/KO 强化、无 heal），求
//   「RA + HEAL = MOVE」约束下的最小**非强化**稳赢体型。
// 敌人：effHP≈2115, ranged 80/tick(≤3格), melee 60/tick(贴身时), 无治疗。
// 我方非强化：RA 10/part、HEAL 12/part；MOVE=R+H → 同速 1:1 风筝。
// 接触率 p ∈ {0,.25,.5,1}，各 3000 次；另报 minHp% 与最长回合。

const ENEMY = { effHp: 800 + 2 * 100 / 0.7 + 744 + 2 * 100 / 0.7, ranged: 80, melee: 60 };

function trial({ ra, heal }, p, n = 3000) {
    const move = ra + heal, parts = 2 * move, hpMax = parts * 100;
    const dmg = ra * 10, healTick = heal * 12;
    let wins = 0, minHp = Infinity, maxTicks = 0;
    for (let i = 0; i < n; i++) {
        let hp = hpMax, enemy = ENEMY.effHp, ticks = 0;
        while (enemy > 0 && hp > 0 && ticks < 300) {
            ticks++;
            enemy -= dmg;
            hp = Math.min(hpMax, hp - (ENEMY.ranged + (Math.random() < p ? ENEMY.melee : 0)) + healTick);
        }
        if (enemy <= 0 && hp > 0) wins++;
        minHp = Math.min(minHp, hp);
        maxTicks = Math.max(maxTicks, ticks);
    }
    return {win: wins / n, minHp: minHp / hpMax, maxTicks};
}

console.log("RA HEAL MOVE 部件 能量 | p=0    p=.25  p=.5   p=1    最差剩余% 最长tick");
for (let ra = 6; ra <= 13; ra++) {
    for (let heal = 1; heal <= 8; heal++) {
        const move = ra + heal, parts = 2 * move;
        if (parts > 50) continue;
        const energy = ra * 150 + heal * 250 + move * 50;
        const rows = [0, 0.25, 0.5, 1].map(p => trial({ra, heal}, p));
        const worst = rows[3];
        const steady = worst.win >= 1 && worst.minHp >= 0.2;
        console.log(
            String(ra).padStart(2), String(heal).padStart(4), String(move).padStart(4),
            String(parts).padStart(4), String(energy).padStart(4), "|",
            rows.map(r => r.win.toFixed(3)).join("  "),
            (worst.minHp * 100).toFixed(0).padStart(6) + "%",
            String(Math.max(...rows.map(r => r.maxTicks))).padStart(5),
            steady ? " <== 稳" : "");
    }
}
