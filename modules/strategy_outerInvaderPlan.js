/**
 * Conservative plans for the supported outer-invader compositions.
 *
 * This module deliberately does not guess at unfamiliar body compositions or
 * boosts. The caller remains responsible for dispatch-time/RCL validation.
 */
const OIP_PART = {
    MOVE: globalThis.MOVE || "move",
    ATTACK: globalThis.ATTACK || "attack",
    RANGED_ATTACK: globalThis.RANGED_ATTACK || "ranged_attack",
    HEAL: globalThis.HEAL || "heal",
    TOUGH: globalThis.TOUGH || "tough",
    WORK: globalThis.WORK || "work",
    CARRY: globalThis.CARRY || "carry",
    CLAIM: globalThis.CLAIM || "claim"
};

const OIP_FALLBACK_COST = {
    move: 50,
    work: 100,
    attack: 80,
    carry: 50,
    ranged_attack: 150,
    heal: 250,
    claim: 600,
    tough: 10
};

const OIP_PART_STATS = {
    [OIP_PART.ATTACK]: { count: "a", stat: "attack", base: 30, boostStat: "attack" },
    [OIP_PART.RANGED_ATTACK]: { count: "r", stat: "ranged", base: 10, boostStat: "rangedAttack" },
    [OIP_PART.HEAL]: { count: "h", stat: "heal", base: 12, boostStat: "heal" }
};

// WORK is recorded because it is present on the known E53S22 hybrid, but it
// has no creep-vs-creep damage and does not change the combat classification.
const OIP_SUPPORTED_ROLE_TYPES = new Set([
    OIP_PART.MOVE,
    OIP_PART.ATTACK,
    OIP_PART.RANGED_ATTACK,
    OIP_PART.HEAL,
    OIP_PART.TOUGH,
    OIP_PART.WORK
]);

function oipFinite(value) {
    return typeof value === "number" && Number.isFinite(value);
}

function oipPartCostMap() {
    const gameCosts = globalThis.BODYPART_COST;
    if (gameCosts && typeof gameCosts === "object") return gameCosts;
    return OIP_FALLBACK_COST;
}

function oipBody(parts) {
    const body = [];
    for (const [part, count] of parts) {
        for (let i = 0; i < count; i++) body.push(part);
    }
    return body;
}

function oipProfile(creep) {
    if (!creep || typeof creep !== "object" || typeof creep.id !== "string" ||
        !Array.isArray(creep.body) || creep.body.length === 0 ||
        !oipFinite(creep.ticksToLive) || creep.ticksToLive < 0 ||
        !globalThis.Game || !oipFinite(globalThis.Game.time)) return null;

    const counts = { a: 0, r: 0, h: 0, m: 0, workCount: 0 };
    const effective = { attack: 0, ranged: 0, heal: 0 };
    const boosts = new Set();
    const boostProvenance = [];
    const unsupported = new Set();
    let hp = 0;

    for (const part of creep.body) {
        if (!part || typeof part.type !== "string" || part.type.length === 0 ||
            !oipFinite(part.hits) || part.hits < 0) return null;

        // Dead body parts do not contribute to role, combat power, or boosts.
        if (part.hits === 0) continue;
        hp += part.hits;
        if (!OIP_SUPPORTED_ROLE_TYPES.has(part.type)) unsupported.add(part.type);

        if (part.type === OIP_PART.MOVE) counts.m++;
        if (part.type === OIP_PART.WORK) counts.workCount++;
        const stat = OIP_PART_STATS[part.type];
        if (stat) counts[stat.count]++;

        let multiplier = 1;
        if (part.boost !== undefined && part.boost !== null && part.boost !== "") {
            if (typeof part.boost !== "string") return null;
            const boostsTable = globalThis.BOOSTS;
            const boostData = boostsTable && boostsTable[part.type] && boostsTable[part.type][part.boost];
            if (!boostData || typeof boostData !== "object") return null;
            boosts.add(part.boost);
            boostProvenance.push({ type: part.type, mineral: part.boost });
            if (stat) {
                const value = boostData[stat.boostStat];
                if (!oipFinite(value) || value <= 0) return null;
                multiplier = value;
            }
        }
        if (stat) effective[stat.stat] += stat.base * multiplier;
    }

    const profile = {
        id: creep.id,
        hp,
        until: globalThis.Game.time + creep.ticksToLive,
        a: counts.a,
        r: counts.r,
        h: counts.h,
        m: counts.m,
        workCount: counts.workCount,
        attack: effective.attack,
        ranged: effective.ranged,
        heal: effective.heal,
        boosts: Array.from(boosts),
        boostProvenance,
        unsupported: Array.from(unsupported)
    };
    return profile;
}

function oipProfileIsValid(profile) {
    if (!profile || typeof profile !== "object" || typeof profile.id !== "string" ||
        !oipFinite(profile.hp) || profile.hp < 0 || !oipFinite(profile.until) ||
        !["a", "r", "h", "m", "workCount"].every(key =>
            Number.isInteger(profile[key]) && profile[key] >= 0) ||
        !["attack", "ranged", "heal"].every(key =>
            oipFinite(profile[key]) && profile[key] >= 0) ||
        !Array.isArray(profile.boosts) || !profile.boosts.every(value => typeof value === "string") ||
        !Array.isArray(profile.boostProvenance) || !profile.boostProvenance.every(use =>
            use && typeof use.type === "string" && typeof use.mineral === "string") ||
        !Array.isArray(profile.unsupported) || !profile.unsupported.every(value => typeof value === "string")) {
        return false;
    }

    const provenanceBoosts = Array.from(new Set(profile.boostProvenance.map(use => use.mineral)));
    if (provenanceBoosts.length !== profile.boosts.length ||
        provenanceBoosts.some(boost => !profile.boosts.includes(boost)) ||
        profile.boosts.some(boost => !provenanceBoosts.includes(boost))) return false;

    const expected = { attack: 0, ranged: 0, heal: 0 };
    for (const [countKey, statKey, partType, property, base] of [
        ["a", "attack", OIP_PART.ATTACK, "attack", 30],
        ["r", "ranged", OIP_PART.RANGED_ATTACK, "rangedAttack", 10],
        ["h", "heal", OIP_PART.HEAL, "heal", 12]
    ]) {
        const uses = profile.boostProvenance.filter(use => use.type === partType);
        if (uses.length > profile[countKey]) return false;
        expected[statKey] = (profile[countKey] - uses.length) * base;
        for (const use of uses) {
            const data = globalThis.BOOSTS && globalThis.BOOSTS[partType] &&
                globalThis.BOOSTS[partType][use.mineral];
            const multiplier = data && data[property];
            if (!oipFinite(multiplier) || multiplier <= 0) return false;
            expected[statKey] += base * multiplier;
        }
    }
    return ["attack", "ranged", "heal"].every(key => Math.abs(expected[key] - profile[key]) < 1e-9);
}

function oipNormalize(unit) {
    if (!unit || typeof unit !== "object") return null;
    if (Array.isArray(unit.body)) {
        const profile = oipProfile(unit);
        return profile && oipProfileIsValid(profile) ? profile : null;
    }

    // Profiles are plain data and may have crossed Memory's JSON boundary.
    return oipProfileIsValid(unit) ? unit : null;
}

function oipNoBoost(profile) {
    return profile.boosts.length === 0;
}

function oipPureRanged(profile) {
    return profile.a === 0 && profile.h === 0 && profile.r >= 1 && profile.r <= 3;
}

function oipPureMelee(profile) {
    return profile.a >= 1 && profile.a <= 3 && profile.r === 0 && profile.h === 0;
}

function oipPureHealer(profile) {
    return profile.a === 0 && profile.r === 0 && profile.h >= 1 && profile.h <= 5;
}

function oipIsTestedRangerPair(units) {
    return Array.isArray(units) && units.length===2 && units.every(p=>p && oipPureRanged(p)
        && p.hp>0 && p.hp<=1000 && p.m<=5 && p.ranged<=60
        && p.boosts.every(b=>b==="KO" || b==="GO"));
}

function oipIsTestedHybridPair(units) {
    return Array.isArray(units) && units.length===2 && units.every(p=>p && p.a===1 && p.r===1
        && p.h===0 && p.workCount===1 && p.hp>0 && p.hp<=1000 && p.m<=5 && p.boosts.length===0);
}

/**
 * 已验证的「强化混编攻击手 + 纯治疗」两怪组合（2026-12-04 E42S29 现场）：
 * 1A+1R+1W 手（tough2/move5，GO/KO/ZH/UH T1 强化 → atk60/ranged20）
 * + 5H 纯奶（heal60）。选型器给 boosted-melee-plus-healer（10A/1H/11M，
 * cost 1600，E48S29 实测近战对拼可胜）。
 */
function oipIsTestedFighterHealerPair(units) {
    if (!Array.isArray(units) || units.length !== 2) return false;
    const safeBoost = ["GO", "KO", "UH", "ZH", "LO"];
    const fighter = units.find(p => p && (p.a >= 1 || p.r >= 1));
    const healer = units.find(p => p && p !== fighter && p.a === 0 && p.r === 0 && p.h >= 1);
    if (!fighter || !healer) return false;
    return fighter.a >= 1 && fighter.a <= 3 && fighter.r <= 1 && fighter.h === 0
        && fighter.hp > 0 && fighter.hp <= 1000 && fighter.m <= 5
        && fighter.attack <= 90 && fighter.ranged <= 30
        && (fighter.boosts || []).every(b => safeBoost.includes(b))
        && healer.hp > 0 && healer.hp <= 1000 && healer.m <= 5
        && healer.h >= 1 && healer.h <= 5 && healer.heal >= 12 && healer.heal <= 120
        && (healer.boosts || []).every(b => safeBoost.includes(b));
}

/** 已验证：两只无强化纯近战（1..3A，hp≤1000，m≤5）。 */
function oipIsTestedMeleePair(units) {
    return Array.isArray(units) && units.length === 2 && units.every(p => p && oipPureMelee(p)
        && (!p.boosts || p.boosts.length === 0) && p.hp > 0 && p.hp <= 1000 && p.m <= 5);
}

/** 已验证：无强化纯远程（0A/1..3R）+ 无强化 hybrid（1A/1R）。 */
function oipIsTestedRangedHybridPair(units) {
    if (!Array.isArray(units) || units.length !== 2) return false;
    const ranged = units.find(p => p && oipPureRanged(p));
    const hybrid = units.find(p => p && p !== ranged && p.a === 1 && p.r === 1 && p.h === 0);
    if (!ranged || !hybrid) return false;
    return [ranged, hybrid].every(p => (!p.boosts || p.boosts.length === 0)
        && p.hp > 0 && p.hp <= 1000 && p.m <= 5);
}

/** 已验证：无强化纯远程（0A/1..3R）+ 无强化纯奶（1..5H）。 */
function oipIsTestedRangedHealerPair(units) {
    if (!Array.isArray(units) || units.length !== 2) return false;
    const ranged = units.find(p => p && oipPureRanged(p));
    const healer = units.find(p => p && p !== ranged && oipPureHealer(p));
    if (!ranged || !healer) return false;
    return [ranged, healer].every(p => (!p.boosts || p.boosts.length === 0)
        && p.hp > 0 && p.hp <= 1000 && p.m <= 5);
}

/**
 * 强化进攻手 + 无强化搭档的 kiter 家族（用户 2026-12-07）：
 * 起始为 E52S29 实测的「强化 hybrid（1A/1R/5M，GO/KO/UH/ZH）+ 无强化 ranger
 * （0A/3R/5M）」；模拟/选型矩阵把同类也纳入（强化 melee/hybrid/ranger 任选
 * 一只 + 无强化 melee/hybrid/ranger 一只，双方 h=0、hp≤1000、m≤5）：
 * planner 给出的都是同一个远程 kiter 反制，评分回合 12~15。
 * 防误伤边界：只允许一只带强化、强化仅限 GO/KO/UH/ZH、至少一只会近战/远程；
 * 两只都强化（如双 hybrid，68 回合）或 95 回合马拉松组合不在放行范围。
 */
function oipIsTestedBoostedHybridRangerPair(units) {
    if (!Array.isArray(units) || units.length !== 2) return false;
    const safeBoost = ["GO", "KO", "UH", "ZH"];
    if (units.some(u => !u || u.h !== 0 || !(u.hp > 0) || u.hp > 1000 || u.m > 5
        || !Array.isArray(u.boosts) || !u.boosts.every(x => safeBoost.includes(x)))) return false;
    const boosted = units.filter(u => u.boosts.length);
    const plain = units.filter(u => !u.boosts.length);
    if (boosted.length === 1 && plain.length === 1) {
        if (!units.some(u => u.a > 0) || !units.some(u => u.r > 0)) return false;
        return units.every(u => u.a <= 3 && u.r <= 3 && u.attack <= 120 && u.ranged <= 60);
    }
    if (boosted.length === 2 && plain.length === 0) {
        // 现场 E52S29：两只都带 T1 强化（KO+GO 纯远程 + GO/KO/UH/ZH hybrid）。
        // 只放行「一只纯远程 + 一只会远程的混编」；两只都带近战的组合仍 hold。
        const ranger = units.find(u => u.a === 0 && u.r >= 1);
        const fighter = units.find(u => u !== ranger && u.a >= 1);
        if (!ranger || !fighter) return false;
        return ranger.ranged <= 60 && fighter.attack <= 60 && fighter.ranged <= 30
            && units.every(u => u.a <= 3 && u.r <= 3 && u.attack <= 120 && u.ranged <= 60);
    }
    return false;
}

/**
 * 身体部件顺序（依据官方 processor/intents/creeps/_recalc-body.js）：总 hits
 * 从身体**尾部**倒序回填，所以**头部部件先被打掉**。约定：
 *   · TOUGH 必须最前（engine 的 TOUGH 减伤折算是从头部顺序生效的）；
 *   · 远程/攻击部件放前面（先损失的是输出，而不是保命能力）；
 *   · MOVE 放中间（保持追/逃速度）；
 *   · HEAL 放最后（最晚被打掉，残局还能自愈/撤退）。
 * 用户 2026-12-07 E52S29：kiter 原来写成 [HEAL, MOVE, RA]，HEAL 最先死、
 * RA 最安全 —— 正好反了，已全部调成 [RA, MOVE, HEAL]。
 */
function oipPlan(key, kind, parts, offense, allowContact) {
    return {
        key,
        kind,
        bodies: [oipBody(parts)],
        offense,
        allowContact
    };
}

function oipSingleCandidate(profile) {
    if (profile.boosts.length) return null; // 强化目标走 oipBoostedSingleCandidate
    if (!oipNoBoost(profile) || profile.hp > 1000 || profile.a < 1) return null;
    // Unboosted single melee/hybrid: search the smallest body that survives
    // the same 2x-damage + 500 margin. The old fixed 6A/1H/7M and 7A/1H/8M
    // were safe but left several parts on the table for Light invaders.
    let best = null;
    const incoming = Math.max(0, profile.attack + profile.ranged);
    const enemyHeal = Math.max(0, profile.heal);
    for (let attack = 3; attack <= 15; attack++) {
        const dps = attack * 30 - enemyHeal;
        if (!(dps > 0)) continue;
        const rounds = Math.ceil(profile.hp / dps);
        if (!oipFinite(rounds) || rounds < 1 || rounds > 60) continue;
        for (let heal = 1; heal <= 6; heal++) {
            const damageTaken = Math.max(0, incoming - heal * 12) * rounds;
            // Melee bodies must move 1 tile/tick on plain terrain too:
            // MOVE >= non-MOVE (the old fixed bodies used 7/8 MOVE).
            for (let move = attack + heal; move <= 20; move++) {
                const parts = attack + heal + move;
                if (parts > 50) continue;
                const hp = parts * 100;
                if (hp <= damageTaken * 2 + 500) continue;
                const cost = attack * 80 + heal * 250 + move * 50;
                const key = [cost, parts, attack, heal, move];
                if (!best || key[0] < best.key[0]
                    || key[0] === best.key[0] && key[1] < best.key[1]) {
                    best = {key, attack, heal, move};
                }
            }
        }
    }
    if (!best) return null;
    return oipPlan(profile.r > 0 ? "single-hybrid" : "single-melee", "melee", [
        [OIP_PART.MOVE, best.move], [OIP_PART.ATTACK, best.attack], [OIP_PART.HEAL, best.heal]
    ], "attack", true);
}

function oipHealerCandidate(profile) {
    if (!oipPureHealer(profile) || profile.hp > 1000
        || profile.boosts.some(boost=>boost!=="LO")) return null;
    // Stay in ranged reach even if the isolated healer tries to run. Keep at
    // least 30 net DPS above the last observed healing; no own boost needed.
    const ranged=Math.ceil((profile.heal+30)/10);
    const move=Math.max(ranged,profile.m);
    if (ranged+move>50) return null;
    const plan=oipPlan("single-healer", "ranged", [
        [OIP_PART.MOVE,move], [OIP_PART.RANGED_ATTACK,ranged]
    ], "ranged", false);
    plan.noFallback=true;
    return plan;
}

/**
 * 纯远程 Invader（无 ATTACK、带 RA）只能用远程 kiter 打：
 * melee 追不上会一直风筝。按目标的实际 RA/治疗/血量算最小可胜体型，
 * HEAL 最多 2 个、MOVE 不少于目标，保证「治疗少、体型小、能稳赢」。
 * 目标有 TOUGH 强化时，把 GO/GHO2/XGHO2 的减伤折进有效血量。
 */
const OIP_KITER_MAX_HEAL = 2;
const OIP_KITER_MAX_RA = 20;
function oipRangedCandidate(profile) {
    if (!profile || profile.a !== 0 || profile.r < 1 || profile.hp <= 0 || profile.hp > 1000) return null;
    const incoming = profile.ranged;
    const enemyHeal = Math.max(0, profile.heal);
    let armor = 1;
    let toughHp = 0;
    for (const use of profile.boostProvenance || []) {
        if (use.type !== OIP_PART.TOUGH) continue;
        toughHp += 100;
        const data = globalThis.BOOSTS && globalThis.BOOSTS[OIP_PART.TOUGH]
            && globalThis.BOOSTS[OIP_PART.TOUGH][use.mineral];
        if (data && oipFinite(data.damage) && data.damage > 0) armor = Math.min(armor, data.damage);
    }
    const effectiveHp = profile.hp + (armor < 1 ? toughHp * (1 / armor - 1) : 0);
    const minMove = Math.max(5, profile.m);
    let best = null;
    for (let ranged = 2; ranged <= OIP_KITER_MAX_RA; ranged++) {
        const dps = ranged * 10 - enemyHeal;
        if (!(dps > 0)) continue;
        const rounds = Math.ceil(effectiveHp / dps);
        if (!oipFinite(rounds) || rounds < 1 || rounds > 60) continue;
        for (let heal = 1; heal <= OIP_KITER_MAX_HEAL; heal++) {
            const damageTaken = Math.max(0, incoming - heal * 12) * rounds;
            for (let move = Math.max(minMove, ranged + heal); move <= 25; move++) {
                const parts = ranged + heal + move;
                if (parts > 50) continue;
                const hp = parts * 100;
                // 与近战方案同一余量口径；kiter 还要留出被逼角/换位的冗余。
                if (hp <= damageTaken * 2 + 500) continue;
                const cost = ranged * 150 + heal * 250 + move * 50;
                const key = [cost, parts, ranged, heal, move];
                if (!best || key[0] < best.key[0]
                    || key[0] === best.key[0] && key[1] < best.key[1]) {
                    best = {key, ranged, heal, move};
                }
            }
        }
    }
    if (!best) return null;
    return oipPlan("single-ranged-kiter", "ranged", [
        [OIP_PART.RANGED_ATTACK, best.ranged], [OIP_PART.MOVE, best.move],
        [OIP_PART.HEAL, best.heal]
    ], "ranged", false);
}

/**
 * 两只里带一只「会贴身的强化 hybrid」（例如 E52S29 的 3RA + GO/KO/ZH/UH
 * 1A+1RA）时，纯近战会被 RA 风筝、纯远程对拼又可能被贴身。这里算一个
 * 只远程输出、带足够 HEAL 的 kiter：按两只的远程总伤、有效血量和 TOUGH
 * 减伤选最小可胜体型，避免旧逻辑因为 profiles.some(boosted) 直接 null。
 */
/**
 * 用户 2026-12-04：非强化 kiter —— 约束 RA+HEAL=MOVE（同速 1:1 才能
 * 稳定风筝），偏好「RA 尽量多、HEAL 尽量少」（用户当天追加要求）。
 * 数值取非强化：RA 10/part、HEAL 12/part。
 * sim/invader-kiter-matrix.mjs 对 E57S29 实测双强化 Invader 的蒙特卡洛
 * （p=永久贴脸时的最差剩余血 / 击杀回合）：
 *   3/10/13 剩 45% 71t；9/4/13 剩 15% 24t；10/3/13 剩 12% 22t；
 *   11/2/13 剩 11% 20t；12/2/14 剩 25% 18t；13/1/14 剩 22% 17t。
 * 判据（最差情况 = 每 tick 被贴身）：击杀回合 ≤ 60、最差受伤 ≤ HP − 300、
 * 且至少剩 25% 血；在通过者中**取 RA 最多**（同 RA 比最差余量再比价格）。
 */
function oipUnboostedKiter(profiles) {
    const list = (profiles || []).filter(p => p && oipFinite(p.hp) && p.hp > 0);
    if (!list.length) return null;
    const enemyHeal = list.reduce((n, p) => n + (p.heal || 0), 0);
    const totalRanged = list.reduce((n, p) => n + (p.ranged || 0), 0);
    const totalMelee = list.reduce((n, p) => n + (p.attack || 0), 0);
    let effHp = 0;
    for (const p of list) {
        let toughHp = 0, armor = 1;
        for (const use of p.boostProvenance || []) {
            if (use.type !== OIP_PART.TOUGH) continue;
            toughHp += 100;
            const data = globalThis.BOOSTS && globalThis.BOOSTS[OIP_PART.TOUGH]
                && globalThis.BOOSTS[OIP_PART.TOUGH][use.mineral];
            if (data && oipFinite(data.damage) && data.damage > 0) armor = Math.min(armor, data.damage);
        }
        effHp += p.hp + (armor < 1 ? toughHp * (1 / armor - 1) : 0);
    }
    let best = null;
    for (let heal = 1; heal + 1 <= 25; heal++) {
        for (let ra = 1; ra + heal <= 25; ra++) {
            const move = ra + heal;
            const parts = ra + heal + move;
            if (parts > 50) continue;
            const dps = ra * 10 - enemyHeal;
            if (!(dps > 0)) continue;
            const rounds = Math.ceil(effHp / dps);
            if (!oipFinite(rounds) || rounds < 1 || rounds > 60) continue;
            if (heal < 2) continue;              // 单 HEAL 容错太低，底线 2 个
            const hp = parts * 100;
            const worst = Math.max(0, totalRanged + totalMelee - heal * 12) * rounds;
            if (worst > hp - 300 || worst > hp * 0.75) continue;   // 最差仍剩 ≥25%
            const cost = ra * 150 + heal * 250 + move * 50;
            if (cost > 3200) continue;           // 保持小体型（旧 squad 的 60%）
            if (!best || ra > best.ra
                || ra === best.ra && (worst < best.worst
                    || worst === best.worst && cost < best.cost))
                best = {cost, parts, ra, heal, move, worst};
        }
    }
    if (!best) return null;
    const plan = oipPlan("boosted-hybrid-pair-kiter", "ranged", [
        [OIP_PART.RANGED_ATTACK, best.ra], [OIP_PART.MOVE, best.move],
        [OIP_PART.HEAL, best.heal]
    ], "ranged", false);
    plan.speedTie = true;   // RA+HEAL=MOVE：与敌人同速，风筝距离可保持
    return plan;
}

function oipLegacyBoostedKiter(profiles) {
    const incoming = profiles.reduce((sum, p) => sum + p.ranged, 0);
    const enemyHeal = profiles.reduce((sum, p) => sum + p.heal, 0);
    let effectiveHp = 0;
    for (const p of profiles) {
        let toughHp = 0, armor = 1;
        for (const use of p.boostProvenance || []) {
            if (use.type !== OIP_PART.TOUGH) continue;
            toughHp += 100;
            const data = globalThis.BOOSTS && globalThis.BOOSTS[OIP_PART.TOUGH]
                && globalThis.BOOSTS[OIP_PART.TOUGH][use.mineral];
            if (data && oipFinite(data.damage) && data.damage > 0) armor = Math.min(armor, data.damage);
        }
        effectiveHp += p.hp + (armor < 1 ? toughHp * (1 / armor - 1) : 0);
    }
    const minMove = Math.max(5, ...profiles.map(p => p.m));
    let best = null;
    for (let ranged = 2; ranged <= OIP_KITER_MAX_RA; ranged++) {
        const dps = ranged * 10 - enemyHeal;
        if (!(dps > 0)) continue;
        const rounds = Math.ceil(effectiveHp / dps);
        if (!oipFinite(rounds) || rounds < 1 || rounds > 120) continue;
        for (let heal = 1; heal <= OIP_KITER_MAX_HEAL + 2; heal++) {
            const damageTaken = Math.max(0, incoming - heal * 12) * rounds;
            for (let move = Math.max(minMove, ranged + heal); move <= 25; move++) {
                const parts = ranged + heal + move;
                if (parts > 50) continue;
                const hp = parts * 100;
                if (hp <= damageTaken * 2 + 500) continue;
                const cost = ranged * 150 + heal * 250 + move * 50;
                const key = [cost, parts, ranged, heal, move];
                if (!best || key[0] < best.key[0]
                    || key[0] === best.key[0] && key[1] < best.key[1]) {
                    best = {key, ranged, heal, move};
                }
            }
        }
    }
    if (!best) return null;
    return oipPlan("boosted-hybrid-pair-kiter", "ranged", [
        [OIP_PART.RANGED_ATTACK, best.ranged], [OIP_PART.MOVE, best.move],
        [OIP_PART.HEAL, best.heal]
    ], "ranged", false);
}

function oipBoostedHybridPairCandidate(profiles, capacity) {
    if (!profiles.some(p => p.boosts.length)) return null;
    if (!profiles.some(p => p.a > 0) || !profiles.some(p => p.r > 0)) return null;
    const stable = oipUnboostedKiter(profiles);
    // 用户 2026-12-04：优先最小**非强化**稳赢体型；容量吃不下时退回旧的
    // 小型搜索（由 oipChoose 的容量闸/fallbackPair 决定是否还能派）。
    if (stable && (!oipFinite(capacity) || oipCost(stable.bodies[0]) <= capacity)) return stable;
    return oipLegacyBoostedKiter(profiles);
}

function oipTwoCandidate(profiles, capacity) {
    if (!profiles.every(oipNoBoost)) {
        // 带 T1 KO/GO 的两只纯 RA：只有高 RCL 付得起一个 50 部件大 kiter。
        // 10 HEAL + 29 MOVE + 11 RA = 5,600 能量；对 120 ranged/tick 的
        // 3RA+3RA 恰好净 0，RCL7+ 才派，RCL6 及以下保持撤退。
        if (profiles.every(p => p.a === 0 && p.r >= 1 && p.h === 0)
            && profiles.some(p => p.boosts.length)
            && profiles.every(p => (p.boosts || []).every(b => b === "KO" || b === "GO"))) {
            let plan = oipPlan("two-boosted-ranged-large", "ranged", [
                [OIP_PART.RANGED_ATTACK, 11], [OIP_PART.MOVE, 29], [OIP_PART.HEAL, 10]
            ], "ranged", false);
            plan.minCapacity = 5600;
            plan.noFallback = true;
            return plan;
        }
        // 带 LO 强化的 healer + 会近身的 hybrid：先走近战。E48S29 实测
        // 1A+1RA hybrid + 5H(LO) healer，kiter 被 120 heal/tick 抵消，
        // 而 10A 近战对拼输出 300/tick，净 180，能在被磨死前解决两只。
        for (const [melee, healer] of [[profiles[0], profiles[1]], [profiles[1], profiles[0]]]) {
            if (melee.a >= 1 && melee.a <= 3 && melee.r <= 1 && melee.h === 0
                && healer.a === 0 && healer.r === 0 && healer.h >= 1 && healer.h <= 5) {
                return oipPlan("boosted-melee-plus-healer", "melee", [
                    [OIP_PART.MOVE, 11], [OIP_PART.ATTACK, 10], [OIP_PART.HEAL, 1]
                ], "attack", true);
            }
        }
        return oipBoostedHybridPairCandidate(profiles, capacity);
    }
    const [left, right] = profiles;

    if (oipPureMelee(left) && oipPureMelee(right)) {
        return oipPlan("two-melee", "melee", [
            [OIP_PART.MOVE, 13], [OIP_PART.ATTACK, 12], [OIP_PART.HEAL, 1]
        ], "attack", true);
    }

    for (const [melee, healer] of [[left, right], [right, left]]) {
        if (melee.a >= 1 && melee.a <= 3 && melee.r <= 1 && melee.h === 0 &&
            oipPureHealer(healer)) {
            // 105 局/组实测 ATTACK 前置可快 7 tick，但保守“持续对拼”边界
            //（无自愈、敌人不掉输出）会以 -20 血失败；MOVE 前置更稳，不改。
            return oipPlan("melee-plus-healer", "melee", [
                [OIP_PART.MOVE, 11], [OIP_PART.ATTACK, 10], [OIP_PART.HEAL, 1]
            ], "attack", true);
        }
    }

    for (const [ranged, hybrid] of [[left, right], [right, left]]) {
        if (oipPureRanged(ranged) && hybrid.a === 1 && hybrid.r === 1 && hybrid.h === 0) {
            // 用户 2026-12-07：填充件最优解是 1 TOUGH + 1 MOVE 成对，而不是 CARRY。
            // 官方重量：TOUGH 计入移动重量、CARRY 空载不计；为保持 MOVE=重量
            //（平地 1 格/tick），每加 1 TOUGH 必须加 1 MOVE。收益：
            //   每对 60 能量 = 200 血（TOUGH 与 MOVE 各 100），即 0.30 能量/血；
            //   CARRY 50 能量/100 血 = 0.50 能量/血。
            // 引擎 105 局/组（3 地形 × 35 随机站位）对 Light ranger+hybrid：
            //   3 对 ⇒ 22 部件/66 spawn tick，与 CARRY 版同孵化时间，胜率 105/105，
            //   最低剩余 82.7%；5 对 ⇒ 26 部件/78 tick，只是把最低剩余抬到 85.7%，
            //   清场 tick 不变。故取**孵化时间不增加的 3 对**（2180 能量、2200 血）。
            // TOUGH 必须放最前（先吸收伤害），HEAL 最后；填充件不能放尾部
            //（同血量的 CARRY 尾置版对同一组合只剩 76/105）。
            return oipPlan("ranged-plus-hybrid", "ranged", [
                [OIP_PART.TOUGH, 3], [OIP_PART.RANGED_ATTACK, 4], [OIP_PART.MOVE, 11],
                [OIP_PART.HEAL, 4]
            ], "ranged", true);
        }
    }

    if (oipPureRanged(left) && oipPureRanged(right) && left.ranged + right.ranged <= 60) {
        return oipPlan("two-ranged", "ranged", [
            [OIP_PART.RANGED_ATTACK, 4], [OIP_PART.MOVE, 10], [OIP_PART.HEAL, 6]
        ], "ranged", false);
    }

    for (const [ranged, healer] of [[left, right], [right, left]]) {
        if (oipPureRanged(ranged) && oipPureHealer(healer)) {
            return oipPlan("ranged-plus-healer", "ranged", [
                [OIP_PART.RANGED_ATTACK, 8], [OIP_PART.MOVE, 11], [OIP_PART.HEAL, 3]
            ], "ranged", false);
        }
    }
    return null;
}

/**
 * 通用「单只强化 Invader」近战反制：不枚举 boost 类型，按 profile 的实际
 * 攻/远程/治疗/血量 + TOUGH 减伤计算最小可胜体型（至少 10 ATTACK）。
 * 目标是保证能打过，不是把已知类型一个个打补丁；算不出稳定胜算就返回 null，
 * 让上层保持撤退，而不是送一只必死的爬。
 */
function oipBoostedSingleCandidate(profile) {
    if (!profile || !profile.boosts.length || profile.hp <= 0 || profile.hp > 1000) return null;
    const incoming = Math.max(0, profile.attack + profile.ranged);
    const enemyHeal = Math.max(0, profile.heal);
    let armor = 1;
    for (const use of profile.boostProvenance || []) {
        if (use.type !== OIP_PART.TOUGH) continue;
        const data = globalThis.BOOSTS && globalThis.BOOSTS[OIP_PART.TOUGH]
            && globalThis.BOOSTS[OIP_PART.TOUGH][use.mineral];
        if (data && oipFinite(data.damage) && data.damage > 0) armor = Math.min(armor, data.damage);
    }
    let best = null;
    // 攻击从 10 起：低于 10 打 1,000 血 + 治疗目标太慢，容易被磨死。
    for (let attack = 10; attack <= 24; attack++) {
        for (let heal = 1; heal <= Math.min(15,25-attack); heal++) {
            // Plains generate 2 fatigue per non-MOVE; one ordinary MOVE
            // clears 2, so a road-only 2:1 ratio is not enough here.
            for (let move = attack + heal; move <= 25; move++) {
                const parts = attack + heal + move;
                const dps = attack * 30 * armor - enemyHeal;
                if (!(dps > 0)) continue;
                const rounds = Math.ceil(profile.hp / dps);
                if (!oipFinite(rounds) || rounds < 1 || rounds > 60) continue;
                const damageTaken = Math.max(0, incoming - heal * 12) * rounds;
                const hp = (attack + heal + move) * 100;
                // 留至少 100% + 500 的余量：模型不考虑走位/疲劳/对方 AI 变化。
                if (hp <= damageTaken * 2 + 500) continue;
                const cost = attack * 80 + heal * 250 + move * 50;
                const key = [cost, parts, attack, heal, move];
                if (!best || key[0] < best.key[0]
                    || key[0] === best.key[0] && key[1] < best.key[1]) {
                    best = {key, attack, heal, move};
                }
            }
        }
    }
    if (!best) return null;
    return oipPlan("single-boosted-counter", "melee", [
        [OIP_PART.MOVE, best.move], [OIP_PART.ATTACK, best.attack], [OIP_PART.HEAL, best.heal]
    ], "attack", true);
}

function oipRounds(profiles, grossDamage) {
    const totalHeal = profiles.reduce((sum, profile) => sum + profile.heal, 0);
    const netDamage = grossDamage - totalHeal;
    if (netDamage <= 0) return null;
    return profiles.reduce((sum, profile) => sum + Math.ceil(profile.hp / netDamage), 0);
}

function oipFallbackPair(profiles, capacity) {
    const enemyIncoming = profiles.reduce((sum, profile) => sum + profile.attack + profile.ranged, 0);
    const enemyHeal = profiles.reduce((sum, profile) => sum + profile.heal, 0);
    const specs = [
        { r: 2, h: 3, m: 5, cost: 1300 },
        { r: 2, h: 2, m: 4, cost: 1000 },
        { r: 1, h: 2, m: 3, cost: 800 },
        { r: 1, h: 1, m: 2, cost: 500 }
    ].sort((a, b) => a.cost - b.cost);

    for (const spec of specs) {
        if (spec.cost > capacity) continue;
        const selfHeal = 2 * spec.h * 12;
        const oneFrontlinerDamage = spec.r * 10;
        if (selfHeal <= enemyIncoming || oneFrontlinerDamage <= enemyHeal) continue;
        const rounds = oipRounds(profiles, oneFrontlinerDamage);
        if (!oipFinite(rounds) || rounds < 1) continue;

        const body = oipBody([
            [OIP_PART.HEAL, spec.h],
            [OIP_PART.MOVE, spec.m],
            [OIP_PART.RANGED_ATTACK, spec.r]
        ]);
        return {
            key: `ranged-pair-r${spec.r}h${spec.h}m${spec.m}`,
            kind: "pair",
            bodies: [body.slice(), body.slice()],
            rounds,
            allowContact: false
        };
    }
    return null;
}

function oipCost(body) {
    if (!Array.isArray(body) || body.length === 0) return null;
    const costs = oipPartCostMap();
    let total = 0;
    for (const part of body) {
        if (typeof part !== "string") return null;
        const value = costs[part];
        if (!oipFinite(value) || value < 0) return null;
        total += value;
    }
    return total;
}

function oipPlainSpeed(body) {
    if (!Array.isArray(body) || !body.length || body.length > 50) return false;
    // 用户 2026-12-07：空载 CARRY 不计移动重量（官方 move_weight 只算
    // 非 MOVE/非 CARRY 部件 + 载货）。防守爬出生/作战时不携带资源，所以
    // 扁平体型里的 CARRY 不应逼着多配 MOVE（旧写法把 CARRY 也计入重量，
    // 曾把 ranged-plus-hybrid 逼成 M14、费用 2600；实际 M8 即平地 1 格/tick）。
    const weight = body.filter(part => part !== OIP_PART.MOVE && part !== OIP_PART.CARRY).length;
    return body.filter(part => part === OIP_PART.MOVE).length >= weight;
}

function oipReducedMelee(body, capacity, targets) {
    const fullCost = oipCost(body);
    if (!oipPlainSpeed(body) || !(fullCost > capacity) || !oipFinite(capacity)
        || body.includes(OIP_PART.RANGED_ATTACK) || !body.includes(OIP_PART.ATTACK)
        || !Array.isArray(targets) || !targets.length || targets.length > 2
        || targets.some(t => !t || [t.hits,t.attack,t.ranged,t.heal,t.toughness,t.extraArmor].some(v => !oipFinite(v) || v < 0)
            || !t.hits || !(t.toughness > 0 && t.toughness <= 1) || t.ranged > 0 && !t.attack)
        || !targets.some(t => t.attack > 0)) return null;
    const fixed = body.filter(p => p !== OIP_PART.MOVE);
    const moveCost = oipPartCostMap()[OIP_PART.MOVE];
    const moves = Math.floor((capacity - oipCost(fixed)) / moveCost);
    // Keep even the budget body road-fast and at least one plain step per 2 ticks.
    if (moves < Math.ceil(fixed.length / 2)) return null;
    let left = moves;
    const fitted = body.filter(p => p !== OIP_PART.MOVE || left-- > 0);
    const travelFactor = Math.ceil(fixed.length / moves);
    const attack = fixed.filter(p => p === OIP_PART.ATTACK).length * 30;
    const margin = Math.min(fitted.length * 65, fitted.indexOf(OIP_PART.ATTACK) * 100 + 100);
    let rounds = 0;
    // The one creep can meet either opponent first. Keep attacks at full
    // strength until each dies, include hit-back, and never credit our HEAL
    // on ATTACK turns. Bound ranged approach exposure for the slower body.
    for (const order of [targets,targets.slice().reverse()]) {
        let damage = 3 * travelFactor * targets.reduce((n,t) => n+t.ranged,0), turns = 0;
        for (const [i,t] of order.entries()) {
            const live = order.slice(i);
            const dps = attack - live.reduce((n,e) => n+e.heal,0) / t.toughness;
            if (!(dps > 0)) return null;
            const duration = Math.ceil((t.hits+t.extraArmor)/dps);
            turns += duration;
            damage += duration * live.reduce((n,e) => n+e.attack+e.ranged,t.attack);
        }
        if (damage >= margin || turns > 60) return null;
        rounds = Math.max(rounds,turns);
    }
    return {body:fitted,rounds,meleeBudget:{fullCost,travelFactor}};
}

function oipMeleeTarget(profile) {
    let toughness=1, extraArmor=0;
    for (const part of profile.boostProvenance) if (part.type === OIP_PART.TOUGH) {
        const ratio=globalThis.BOOSTS?.[OIP_PART.TOUGH]?.[part.mineral]?.damage;
        if (!(ratio > 0 && ratio <= 1)) return null;
        toughness=Math.min(ratio,toughness);
        extraArmor+=100*(1/ratio-1); // live boosted part: 100 HP is a safe upper bound
    }
    const {attack,ranged,heal}=profile;
    return {hits:profile.hp,attack,ranged,heal,toughness,extraArmor};
}

function oipSupportsMeleeBudget(body,plan,capacity) {
    const budget=plan?.meleeBudget;
    if (plan?.kind!=="melee" || plan.bodies?.length!==1 || !budget
        || !oipFinite(budget.fullCost) || !(budget.fullCost>capacity) || budget.travelFactor!==2
        || !Array.isArray(body) || !body.length || body.length>50 || body.includes(OIP_PART.RANGED_ATTACK)
        || !body.includes(OIP_PART.ATTACK)) return false;
    const moves=body.filter(part=>part===OIP_PART.MOVE).length;
    const cost=oipCost(body);
    return cost!==null && cost<=capacity && moves*2<body.length && moves*2>=body.length-moves;
}

// Only full, recognizable Light rosters on first contact. Once engaged,
// liveGroupStillCovered compares the wounded survivors to this original roster.
function oipLightWave(units) {
    if (!Array.isArray(units) || units.length < 3 || units.length > 5
        || units.some(u=>!oipProfileIsValid(u) || u.unsupported.length || u.hp!==1000 || u.m!==5)
        || new Set(units.map(u=>u.id)).size!==units.length) return null;
    const hybrid=units.find(u=>u.a===1 && u.r===1 && !u.h && u.workCount===1);
    if (!hybrid) return null;
    const medics=units.filter(u=>u.h===5 && !u.a && !u.r && !u.workCount
        && (oipNoBoost(u) || u.heal===120 && u.boosts.every(b=>b==="LO")));
    const boosted=medics.filter(u=>u.heal===120).length;
    const ranger=units.find(u=>u.r===3 && !u.a && !u.h && !u.workCount);
    if (ranger && oipNoBoost(hybrid) && medics.length===units.length-2) {
        const triple=medics.length===1 && !boosted && ranger.ranged===60
            && ranger.boosts.every(b=>b==="GO" || b==="KO");
        const quad=medics.length===2 && boosted===1 && oipNoBoost(ranger);
        if (triple || quad) return "light-wave-ranged";
    }
    if (medics.length===units.length-1 && (
        medics.length===3 && boosted===1 && oipNoBoost(hybrid)
        || medics.length===4 && boosted===2 && hybrid.attack===60 && hybrid.ranged===20
            && hybrid.boosts.every(b=>["GO","KO","ZH","UH"].includes(b))
    )) return "light-wave-melee";
    return null;
}

/**
 * 通用外矿 Invader 小队（2..5 只）反制选型（经 vlab 真实 @screeps/engine 实测标定）：
 *   1. 无纯远程风筝怪（仅近战/混编/治疗）：优先无强化 [25M, 22A, 3H]（5010E，0 化合物），
 *      实测对 Y1+2H3(480 heal/t) 37t 全胜、对 Y3+4H3(960 heal/t) 11t 全胜；
 *   2. 含远程风筝怪、无 TOUGH 强化且治疗 ≤180/t：优先无强化 [20RA, 25M, 5H]（5500E，0 化合物），
 *      实测对 2R0+2H0(120 heal/t) 39t 无伤全胜、对 Y0+R0+3H0(180 heal/t) 92t 无伤全胜；
 *   3. 其余重治疗 / 强化远程小队：按最低成本强化档位递进（KO → KHO2 → XKHO2 → XKHO2+LHO2 → XKHO2+XLHO2），
 *      全部标记 boostRes + directRecycle，战斗结束零静默等待立即回主房 spawn.recycleCreep；
 *   4. 若房间能量容量不足或缺少对应化合物，由上层正常 hold 等待 Invader 自然消失。
 */
function oipGeneralSquadCandidate(profiles, capacity) {
    if (!Array.isArray(profiles) || profiles.length < 2 || profiles.length > 5) return null;
    if (profiles.some(p => !p || p.unsupported.length > 0 || p.hp <= 0 || p.hp > 1000 || p.m > 5)) return null;
    if (!profiles.some(p => p.a > 0 || p.r > 0)) return null;
    const totalHeal = profiles.reduce((s, p) => s + (p.heal || 0), 0);
    const totalRanged = profiles.reduce((s, p) => s + (p.ranged || 0), 0);
    const totalAttack = profiles.reduce((s, p) => s + (p.attack || 0), 0);
    const totalIncoming = totalRanged + totalAttack;
    const hasRanger = profiles.some(p => p.a === 0 && p.r > 0);
    const hasToughBoost = profiles.some(p => (p.boostProvenance || []).some(u => u.type === OIP_PART.TOUGH));

    if (!hasRanger) {
        if (totalIncoming <= 220 && totalHeal <= 960) {
            if (oipFinite(capacity) && capacity < 5010) return null;
            const plan = oipPlan("general-melee-unboosted", "melee", [
                [OIP_PART.MOVE, 25], [OIP_PART.ATTACK, 22], [OIP_PART.HEAL, 3]
            ], "attack", true);
            plan.noFallback = true;
            plan.estimatedRounds = 38;
            return plan;
        }
        return null;
    }

    if (oipFinite(capacity) && capacity < 5500) return null;

    if (!hasToughBoost && totalHeal <= 180 && totalIncoming <= 120) {
        const plan = oipPlan("general-ranged-unboosted", "ranged", [
            [OIP_PART.RANGED_ATTACK, 20], [OIP_PART.MOVE, 25], [OIP_PART.HEAL, 5]
        ], "ranged", true);
        plan.noFallback = true;
        plan.chaseRanged = true;
        plan.estimatedRounds = totalHeal > 120 ? 95 : 45;
        return plan;
    }

    let plan = null;
    if ((totalHeal <= 360 && totalIncoming <= 180 && (!hasToughBoost || totalHeal === 0))
        || (totalHeal === 0 && totalIncoming <= 260)) {
        plan = oipPlan("general-ranged-ko", "ranged", [
            [OIP_PART.RANGED_ATTACK, 20], [OIP_PART.MOVE, 25], [OIP_PART.HEAL, 5]
        ], "ranged", true);
        plan.boostRes = { KO: 600 };
        plan.estimatedRounds = 50;
    } else if (totalHeal <= 480 && totalIncoming <= 180) {
        plan = oipPlan("general-ranged-kho2", "ranged", [
            [OIP_PART.RANGED_ATTACK, 20], [OIP_PART.MOVE, 25], [OIP_PART.HEAL, 5]
        ], "ranged", true);
        plan.boostRes = { KHO2: 600 };
        plan.estimatedRounds = 35;
    } else if (totalHeal <= 720 && totalIncoming <= 120) {
        plan = oipPlan("general-ranged-xkho2", "ranged", [
            [OIP_PART.RANGED_ATTACK, 20], [OIP_PART.MOVE, 25], [OIP_PART.HEAL, 5]
        ], "ranged", true);
        plan.boostRes = { XKHO2: 600 };
        plan.estimatedRounds = 25;
    } else if (totalHeal <= 720 && totalIncoming <= 260) {
        plan = oipPlan("general-ranged-xkho2-lho2", "ranged", [
            [OIP_PART.RANGED_ATTACK, 20], [OIP_PART.MOVE, 25], [OIP_PART.HEAL, 5]
        ], "ranged", true);
        plan.boostRes = { XKHO2: 600, LHO2: 150 };
        plan.estimatedRounds = 30;
    } else if (totalHeal <= 720 && totalIncoming <= 360) {
        plan = oipPlan("general-ranged-xkho2-xlho2", "ranged", [
            [OIP_PART.RANGED_ATTACK, 22], [OIP_PART.MOVE, 25], [OIP_PART.HEAL, 3]
        ], "ranged", true);
        plan.boostRes = { XKHO2: 660, XLHO2: 90 };
        plan.estimatedRounds = 45;
    }
    if (!plan) return null;
    plan.noFallback = true;
    plan.chaseRanged = true;
    plan.directRecycle = true;
    return plan;
}

function oipIsGeneralSquad(units) {
    if (!Array.isArray(units) || units.length < 2 || units.length > 5) return false;
    const normalized = units.map(oipNormalize);
    if (normalized.some(p => !p)) return false;
    return !!oipGeneralSquadCandidate(normalized, 12900);
}

function oipChoose(units, capacity) {
    if (!Array.isArray(units) || units.length < 1 || units.length > 5 ||
        !oipFinite(capacity) || capacity < 0 || !globalThis.Game ||
        !oipFinite(globalThis.Game.time)) return null;
    const normalized = units.map(oipNormalize);
    if (normalized.some(profile => !profile || profile.unsupported.length > 0 || profile.hp <= 0 ||
        profile.hp > 1000 || profile.until <= globalThis.Game.time)) return null;
    const profiles = normalized;

    let candidate;
    if (profiles.length > 2) {
        const key=oipLightWave(profiles);
        if (key) {
            candidate=key==="light-wave-ranged"
                ? oipPlan(key,"ranged",[[OIP_PART.MOVE,25],[OIP_PART.RANGED_ATTACK,23],[OIP_PART.HEAL,2]],"ranged",true)
                : oipPlan(key,"melee",[[OIP_PART.MOVE,25],[OIP_PART.ATTACK,25]],"attack",true);
            candidate.noFallback=true;
        } else {
            candidate = oipGeneralSquadCandidate(profiles, capacity);
        }
    } else if (profiles.length === 1) {
        const profile = profiles[0];
        if (profile.attack <= 0 && profile.ranged <= 0) {
            candidate = oipHealerCandidate(profile);
        } else if (profile.attack === 0) {
            // 纯远程/远程+治疗目标永远远程风筝；近战会被它一直拉开距离。
            candidate = oipRangedCandidate(profile);
        } else {
            candidate = oipSingleCandidate(profile);
            if (!candidate && profile.boosts.length) {
                // 带 ATTACK 的目标会主动贴身，按实际攻/远/奶/血/TOUGH
                // 减伤算一个最小可胜近战体型。
                candidate = oipBoostedSingleCandidate(profile);
            }
        }
    } else {
        if (profiles.every(profile => profile.attack <= 0 && profile.ranged <= 0)) return null;
        if (oipIsTestedHybridPair(profiles)) {
            candidate=oipPlan("two-light-hybrid","melee",[
                [OIP_PART.MOVE,15],[OIP_PART.ATTACK,14],[OIP_PART.HEAL,1]
            ],"attack",true);
            candidate.noFallback=true;
        } else {
            candidate = oipTwoCandidate(profiles, capacity);
            if (!candidate) candidate = oipGeneralSquadCandidate(profiles, capacity);
        }
    }
    if (!candidate) return null;

    const recommended = candidate.bodies[0];
    const bodyCost = oipCost(recommended);
    if (bodyCost === null || !oipPlainSpeed(recommended)) return null;
    if (candidate.minCapacity && capacity < candidate.minCapacity) return null;
    if (bodyCost > capacity) {
        if (candidate.noFallback) return null;
        if (candidate.kind === "melee") {
            const targets = profiles.map(oipMeleeTarget);
            const fit = targets.every(Boolean) && oipReducedMelee(recommended,capacity,targets);
            if (fit) return {key:candidate.key+"-budget",kind:"melee",bodies:[fit.body],
                rounds:fit.rounds,allowContact:true,meleeBudget:fit.meleeBudget};
        }
        return oipFallbackPair(profiles, capacity);
    }

    const offense = candidate.offense === "attack"
        ? recommended.filter(part => part === OIP_PART.ATTACK).length * 30
        : recommended.filter(part => part === OIP_PART.RANGED_ATTACK).length * 10;
    // Include contact gaps and boosted TOUGH measured in sim/outer-light-wave.cjs.
    const rounds = candidate.estimatedRounds
        || (profiles.length>2 ? (profiles.length===3 ? 40 : 90) : oipRounds(profiles, offense));
    if (!oipFinite(rounds) || rounds < 1) return null;

    const result = {
        key: candidate.key,
        kind: candidate.kind,
        bodies: candidate.bodies,
        rounds,
        allowContact: candidate.allowContact
    };
    if (candidate.boostRes) result.boostRes = candidate.boostRes;
    if (candidate.chaseRanged) result.chaseRanged = true;
    if (candidate.directRecycle) result.directRecycle = true;
    return result;
}

global.OuterInvaderPlan = {
    profile: oipProfile,
    choose: oipChoose,
    lightWave: oipLightWave,
    isGeneralSquad: oipIsGeneralSquad,
    isTestedRangerPair: oipIsTestedRangerPair,
    isTestedHybridPair: oipIsTestedHybridPair,
    isTestedFighterHealerPair: oipIsTestedFighterHealerPair,
    isTestedBoostedHybridRangerPair: oipIsTestedBoostedHybridRangerPair,
    isTestedMeleePair: oipIsTestedMeleePair,
    isTestedRangedHybridPair: oipIsTestedRangedHybridPair,
    isTestedRangedHealerPair: oipIsTestedRangedHealerPair,
    cost: oipCost,
    plainSpeed: oipPlainSpeed,
    fitMelee: oipReducedMelee,
    boostedKiter: oipUnboostedKiter,
    supportsMeleeBudget: oipSupportsMeleeBudget
};
