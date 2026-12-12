/**
 Module: WarDamageCal
 Author: fangxm
 Date:   2020.02.04
 Usage:

 要计算tower该不该打一个creep或者creep该不该逃跑：
 let towerDamage = possibleTowerDamage(room, creep.pos);
 let break = wouldBreakDefend(creep.body, creep.pos, 你的用户名, towerDamage)
 if (break) {
     ...
 }

 这个模块是计算伤害的工具模块
 */

/**
 * 打死一只敌人需要多高的**每 tick 伤害**：把它的血（含 TOUGH 部件额外血量）
 * 摊到 BREAK_TICKS 个 tick 上，再叠加它每 tick 能奶回来的量。
 *
 * BREAK_TICKS=12 是标定值：source keeper 约 5000 血 + 17 个 TOUGH（1700），
 * 算出来 559/tick，对应 19 个 ATTACK 部件；加上抗压所需的部件后总量刚好
 * 落在 50 部件上限内，跟之前手工调好的 {ATTACK:22, HEAL:11, MOVE:17} 一致。
 */
const BREAK_TICKS = 12;

// Engine damage is aggregated before TOUGH. Round the total reduction once,
// preserving overflow (same-tick healing can save a unit below zero HP).
function afterTough(creep, raw, hits) {
    let remaining = raw, reduction = 0;
    const body = creep.body || [];
    for (let i = 0; i < body.length && remaining > 0; i++) {
        const part = body[i];
        const hp = hits === undefined ? part.hits
            : Math.min(100, hits - 100 * (body.length - i - 1));
        if (!(hp > 0)) continue;
        const ratio = part.type === "tough" && part.boost
            ? global.BOOSTS?.tough?.[part.boost]?.damage || 1 : 1;
        const used = Math.min(remaining, hp / ratio);
        reduction += used * (1 - ratio);
        remaining -= used;
    }
    return Math.max(0, raw - Math.round(reduction));
}

// Invert the same ordered armor model for the path cost matrix. Do not
// assume that a destroyed TOUGH part can absorb the next tower volley.
function rawHealCapacity(c, heal) {
    let raw = 0;
    for (const p of c.body || []) {
        if (heal <= 0) break;
        if (!(p.hits > 0)) continue;
        const used = Math.min(heal, p.hits);
        raw += used / (p.type === "tough" && p.boost ? global.BOOSTS?.tough?.[p.boost]?.damage || 1 : 1);
        heal -= used;
    }
    return raw + heal;
}

// No persistent Memory. Each visible combatant is counted once per tick.
function power(c) {
    if (c._combatPower?.tick === Game.time) return c._combatPower;
    const result = {tick: Game.time, melee: 0, ranged: 0, heal: 0, rangedHeal: 0, work: 0};
    for (const part of c.body || []) {
        if (!(part.hits > 0)) continue;
        const b = part.boost ? global.BOOSTS?.[part.type]?.[part.boost] : undefined;
        switch (part.type) {
            case "attack": result.melee += ATTACK_POWER * (b?.attack || 1); break;
            case "ranged_attack": result.ranged += RANGED_ATTACK_POWER * (b?.rangedAttack || 1); break;
            case "work": result.work += DISMANTLE_POWER * (b?.dismantle || 1); break;
            case "heal":
                result.heal += HEAL_POWER * (b?.heal || 1);
                result.rangedHeal += RANGED_HEAL_POWER * (b?.rangedHeal || 1);
        }
    }
    return c._combatPower = result;
}

function distance(a, b) {
    if (a.pos.roomName !== b.pos.roomName) return Infinity;
    return Math.max(Math.abs(a.pos.x-b.pos.x), Math.abs(a.pos.y-b.pos.y));
}

function support(target, allies) {
    let total = 0;
    for (const ally of allies) {
        const d = distance(ally, target);
        if (d <= 3 && !ally.spawning) total += d <= 1 ? power(ally).heal : power(ally).rangedHeal;
    }
    return total;
}

// A guaranteed kill beats chip damage. Among breakable targets prefer
// fewer volleys, then remove enemy healing. Never count an out-of-range ally.
function volleyScore(target, raw, allies) {
    const net = afterTough(target, raw) - support(target, allies);
    const hits = target.hits || 1;
    if (net <= 0) return net - 10000;
    return 100000 / Math.ceil(hits / net) + power(target).heal + net / 100;
}

// The engine multiplies operate/disrupt before rounding down each tower.
// Game objects expose effect; older private servers also expose power.
function towerMultiplier(tower) {
    let multiplier = 1;
    for (const effect of tower.effects || []) {
        const id = effect.effect ?? effect.power;
        if (effect.ticksRemaining <= 0 || id == null ||
            (id !== global.PWR_OPERATE_TOWER && id !== global.PWR_DISRUPT_TOWER)) continue;
        multiplier *= global.POWER_INFO?.[id]?.effect?.[effect.level - 1] ?? 1;
    }
    return multiplier;
}

let pro = {
    towerMultiplier,
    afterTough, rawHealCapacity, power, distance, support, volleyScore,
    /**
     * 打死一只敌人所需的每 tick 伤害（见 BREAK_TICKS 的说明）。
     *
     * 这是 `e.possibleToughBeHitsDamage(sumHeal)` 的替代实现 —— 那个方法
     * **整个代码库里根本不存在**，谁调用谁抛 TypeError：
     *   - station_sources.js 的 getOuterHarDefenseBodyConfig
     *   - strategy_defenserHighWay.js 的 getDefenseHighWayData
     * 实际后果：只要房间里看得见敌人，外矿 defenser 就**完全生不出来**
     * （W34N55 常年只剩 1 只，另一只只在「刚好没敌人」那一瞬才生得出来）。
     */
    possibleBreakDamage(creep, sumHeal) {
        let toughHits = ((creep.bodyCounts && creep.bodyCounts[TOUGH]) || 0) * 100;
        let hits = creep.hitsMax || creep.hits || 0;
        return Math.ceil((toughHits + hits) / BREAK_TICKS) + (sumHeal || 0);
    },
    /**
     * 计算点到tower的伤害
     * @param {number} dist 点到tower的距离
     */
    calTowerDamage(dist, multiplier = 1) {
        const base = 600 - 30 * Math.max(0, Math.min(15, dist - 5));
        return Math.floor(base * multiplier);
    },

    // 已删除三个死方法（2026-10 全量审查）：possibleTowerDamage /
    // possibleDamage / wouldBreakDefend —— 全仓库零调用，且内部引用悬空
    // （room.towers 不存在、裸全局 possibleCreepDamage/possibleHealHits
    // 未定义、creep.bodyCounts 无守卫），谁调用谁炸。塔伤害计算走
    // calTowerDamage（station_tower/war_cache 在用），creep 维度的
    // 攻防计算走 Creep.prototype.possibleDamage 系（prototype_creep）。
}

global.WarDamageCal = pro;

