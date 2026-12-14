const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const sourcePath = path.join(__dirname, "..", "modules", "strategy_outerInvaderPlan.js");

function loadPlan() {
    const context = {
        BODYPART_COST: {
            move: 50, attack: 80, ranged_attack: 150, heal: 250, tough: 10,
            work: 100, carry: 50, claim: 600,
        },
        BOOSTS: {
            attack: {UH: {attack: 2}, XUH2O: {attack: 4}},
            ranged_attack: {KO: {rangedAttack: 2}, XKHO2: {rangedAttack: 4}},
            heal: {LO: {heal: 2}, XLHO2: {heal: 4}},
            tough: {GO: {damage: 0.7}, XGHO2: {damage: 0.3}},
            work: {ZH: {harvest: 2}},
        },
        Game: {time: 1000},
        module: {exports: {}},
    };
    context.global = context;
    vm.runInNewContext(fs.readFileSync(sourcePath, "utf8"), context, {
        filename: "strategy_outerInvaderPlan.js",
    });
    const plan = context.OuterInvaderPlan || context.module.exports;
    assert.ok(plan, "module should expose OuterInvaderPlan in the VM context");
    return {context, plan};
}

function hostile(id, parts, options = {}) {
    const body = [];
    const add = (type, count, boost) => {
        for (let i = 0; i < count; i++) body.push({type, hits: 100, ...(boost ? {boost} : {})});
    };
    add("tough", options.tough || 0, options.toughBoost);
    add("move", options.move ?? Math.max(1,
        (parts.attack || 0) + (parts.ranged || 0) + (parts.heal || 0)));
    add("attack", parts.attack || 0, options.attackBoost);
    add("ranged_attack", parts.ranged || 0, options.rangedBoost);
    add("heal", parts.heal || 0, options.healBoost);
    add("work", options.work || 0);
    return {
        id,
        hits: options.hits ?? body.length * 100,
        ticksToLive: options.ttl ?? 1200,
        body,
    };
}

function profile(plan, id, parts, options) {
    return plan.profile(hostile(id, parts, options));
}

function bodyCounts(body) {
    const counts = {};
    for (const part of body) counts[part] = (counts[part] || 0) + 1;
    return counts;
}

function bodiesOf(choice) {
    assert.ok(Array.isArray(choice.bodies), "choice.bodies should be an array");
    if (!choice.bodies.length) return [];
    return Array.isArray(choice.bodies[0]) ? Array.from(choice.bodies, body => Array.from(body))
        : [Array.from(choice.bodies)];
}

function assertBodySafety(plan, choice, capacity) {
    for (const body of bodiesOf(choice)) {
        const counts = bodyCounts(body);
        const move = counts.move || 0;
        // 用户 2026-12-07：空载 CARRY 不计移动重量（官方 move_weight），
        // 平地满速只需要 MOVE ≥ 非 MOVE/非 CARRY 部件数。
        const weight = body.filter(part => part !== "move" && part !== "carry").length;
        assert.ok(move >= weight,
            "every rated body needs at least one MOVE per non-MOVE/non-CARRY part");
        assert.ok(plan.cost(body) <= capacity, "every assigned body must fit spawn capacity");
    }
}

function assertPlainSpeed(choice) {
    for (const body of bodiesOf(choice)) {
        const move = bodyCounts(body).move || 0;
        // 空载 CARRY 不计移动重量（用户 2026-12-07，官方 move_weight）。
        const weight = body.filter(part => part !== "move" && part !== "carry").length;
        assert.ok(move >= weight,
            "ordinary plans keep at least 1 MOVE per non-MOVE/non-CARRY part");
    }
}

function assertReducedMeleeSafety(plan, choice, capacity) {
    const bodies = bodiesOf(choice);
    assert.equal(choice.kind, "melee");
    assert.equal(choice.allowContact, true);
    assert.equal(bodies.length, 1, "a reduced-MOVE budget is for one melee defender");
    const body = bodies[0];
    const counts = bodyCounts(body);
    const move = counts.move || 0;
    const nonMove = body.length - move;
    assert.ok(plan.cost(body) <= capacity, "reduced body must fit spawn capacity");
    assert.ok((counts.attack || 0) > 0 && !(counts.ranged_attack || 0),
        "reduced-MOVE exception is limited to pure-melee attack bodies");
    assert.ok(move < nonMove, "reduced body should be slower than the ordinary 1:1 minimum");
    assert.ok(move * 2 >= nonMove, "reduced body must retain at least one MOVE per two non-MOVE parts");
    assert.ok(choice.meleeBudget && choice.meleeBudget.fullCost > capacity);
    assert.equal(choice.meleeBudget.travelFactor, 2);
}

function assertBodyPlan(plan, units, capacity, expected) {
    const choice = plan.choose(units, capacity);
    assert.ok(choice, `expected a ${expected.kind} plan for ${units.map(unit => unit.id).join(",")}`);
    assert.equal(choice.kind, expected.kind);
    const bodies = bodiesOf(choice);
    assert.equal(bodies.length, expected.bodies.length, "unexpected number of assigned bodies");
    for (let i = 0; i < bodies.length; i++) {
        assert.deepEqual(bodyCounts(bodies[i]), expected.bodies[i]);
        assert.equal(plan.cost(bodies[i]), expected.costs[i]);
    }
    assertBodySafety(plan, choice, capacity);
    assertPlainSpeed(choice);
    assert.ok(Number.isFinite(choice.rounds) && choice.rounds > 0, "a selected plan needs a finite positive fight estimate");
    assert.equal(typeof choice.allowContact, "boolean");
    return choice;
}

test("profile counts only living parts and applies KO ranged boost", () => {
    const {context, plan} = loadPlan();
    const creep = {
        id: "boosted",
        hits: 401,
        ticksToLive: 400,
        body: [
            {type: "attack", hits: 100, boost: "XUH2O"},
            {type: "attack", hits: 0, boost: "XUH2O"},
            {type: "ranged_attack", hits: 100, boost: "KO"},
            {type: "ranged_attack", hits: 0, boost: "XKHO2"},
            {type: "heal", hits: 100, boost: "XLHO2"},
            {type: "move", hits: 1},
            {type: "tough", hits: 100, boost: "XGHO2"},
        ],
    };

    const result = plan.profile(creep);
    assert.equal(result.id, "boosted");
    assert.equal(result.hp, 401, "profile HP is the sum of remaining active body-part hits");
    assert.equal(result.until, context.Game.time + creep.ticksToLive);
    assert.equal(result.a, 1, "destroyed ATTACK parts must not count");
    assert.equal(result.r, 1, "destroyed RANGED_ATTACK parts must not count");
    assert.equal(result.h, 1);
    assert.equal(result.m, 1);
    assert.equal(result.attack, 120, "the living XUH2O ATTACK has 4x power");
    assert.equal(result.ranged, 20, "KO doubles the living RANGED_ATTACK; the destroyed XKHO2 part contributes nothing");
    assert.equal(result.heal, 48, "the living XLHO2 HEAL has 4x power");
    assert.ok(Object.hasOwn(result, "boosts"), "profile includes boost information for safe dispatch classification");
});

test("boosted single 1A+1R hybrid gets a small 10A melee answer", () => {
    const {plan} = loadPlan();
    const boosted = profile(plan, "boosted-hybrid", {attack: 1, ranged: 1}, {
        tough: 2, move: 5, work: 1, toughBoost: "GO", attackBoost: "UH", rangedBoost: "KO",
    });
    assert.equal(boosted.attack, 60);
    assert.equal(boosted.ranged, 20);
    const choice = plan.choose([boosted], 5600);
    assert.ok(choice, "a boosted 1A+1R hybrid must have a plan at RCL7 capacity");
    assert.equal(choice.kind, "melee");
    assert.equal(choice.allowContact, true);
    assert.deepEqual(bodyCounts(choice.bodies[0]), {move: 11, attack: 10, heal: 1});
    assert.equal(plan.cost(choice.bodies[0]), 1600);
    assertPlainSpeed(choice);
    assertBodySafety(plan, choice, 5600);
});

test("tested fighter+healer pair covers the live E42S29 composition", () => {
    const {plan} = loadPlan();
    // 现场 2026-12-04 E42S29：1A+1R+1W（tough2/move5，GO/KO/ZH/UH T1 强化）
    // + 5H 纯奶。选型器给 boosted-melee-plus-healer；白名单必须承认这对组合。
    const fighter = profile(plan, "live-fighter", {attack: 1, ranged: 1}, {
        tough: 2, move: 5, work: 1, toughBoost: "GO", attackBoost: "UH", rangedBoost: "KO",
    });
    const healer = profile(plan, "live-healer", {heal: 5}, {move: 5});
    assert.equal(fighter.attack, 60);
    assert.equal(fighter.ranged, 20);
    assert.equal(healer.heal, 60);
    assert.equal(plan.isTestedFighterHealerPair([fighter, healer]), true,
        "E42S29 实测组合必须在 verified 白名单里");
    const choice = plan.choose([fighter, healer], 5600);
    assert.ok(choice, "该组合必须有可用方案");
    assert.equal(choice.key, "boosted-melee-plus-healer");
    assert.deepEqual(bodyCounts(choice.bodies[0]), {move: 11, attack: 10, heal: 1});
    assert.equal(plan.cost(choice.bodies[0]), 1600);

    // 负对照：两只攻击手 / 两只奶妈 / 超规格强化 都不算该组合。
    const fighter2 = profile(plan, "live-fighter-2", {attack: 1, ranged: 1}, {
        tough: 2, move: 5, work: 1, toughBoost: "GO", attackBoost: "UH", rangedBoost: "KO",
    });
    assert.equal(plan.isTestedFighterHealerPair([fighter, fighter2]), false);
    const healer2 = profile(plan, "live-healer-2", {heal: 5}, {move: 5});
    assert.equal(plan.isTestedFighterHealerPair([healer, healer2]), false);
    const heavy = profile(plan, "live-heavy", {attack: 1, ranged: 1}, {
        tough: 2, move: 5, work: 1, toughBoost: "XGHO2", attackBoost: "XUH2O", rangedBoost: "XKHO2",
    });
    assert.equal(plan.isTestedFighterHealerPair([heavy, healer]), false, "T3 强化不在已验证范围");
});

// 用户 2026-12-07 E52S29：强化 hybrid（1A/1R，GO/KO/UH/ZH）+ 无强化 ranger（0A/3R）
// 是 planner 能给出反制（boosted-hybrid-pair-kiter）的已验证组合；旧白名单缺这条
// → dispatch 一直 group-hold 不派兵。
{
    const {plan} = loadPlan();
    const fighter = profile(plan, "e52-hybrid", {attack: 1, ranged: 1}, {
        tough: 2, move: 5, work: 1, toughBoost: "GO", attackBoost: "UH", rangedBoost: "KO",
    });
    const ranger = profile(plan, "e52-ranger", {ranged: 3}, {move: 5});
    assert.equal(plan.isTestedBoostedHybridRangerPair([fighter, ranger]), true,
        "E52S29 实测组合必须在 verified 白名单里");
    assert.equal(plan.isTestedBoostedHybridRangerPair([ranger, fighter]), true,
        "顺序不影响判定");
    const choice = plan.choose([fighter, ranger], 5600);
    assert.ok(choice, "该组合必须有可用方案");
    assert.equal(choice.key, "boosted-hybrid-pair-kiter");
    // 用户 2026-12-07：官方 _recalc-body 从头部件开始扣血（hits 从尾部回填），
    // 所以 RA 必须排最前（先损失输出）、HEAL 排最后（保命能力最晚损失）。
    assert.equal(choice.bodies[0][0], "ranged_attack", "RA 必须在身体最前面");
    assert.equal(choice.bodies[0][choice.bodies[0].length - 1], "heal", "HEAL 必须在身体最后面");

    // 负对照：双强化 / 双 ranger / T3 强化 都不算。
    const fighter2 = profile(plan, "e52-hybrid-2", {attack: 1, ranged: 1}, {
        tough: 2, move: 5, work: 1, toughBoost: "GO", attackBoost: "UH", rangedBoost: "KO",
    });
    assert.equal(plan.isTestedBoostedHybridRangerPair([fighter, fighter2]), false);
    const ranger2 = profile(plan, "e52-ranger-2", {ranged: 3}, {move: 5});
    assert.equal(plan.isTestedBoostedHybridRangerPair([ranger, ranger2]), false);
    const heavy = profile(plan, "e52-heavy", {attack: 1, ranged: 1}, {
        tough: 2, move: 5, toughBoost: "XGHO2", attackBoost: "XUH2O", rangedBoost: "XKHO2",
    });
    assert.equal(plan.isTestedBoostedHybridRangerPair([heavy, ranger]), false,
        "T3 强化不在已验证范围");
}

// 用户 2026-12-07：其余多怪组合按严格 profile 验证放行（two-melee /
// melee-plus-healer / ranged-plus-hybrid / ranged-plus-healer）。
{
    const {plan} = loadPlan();
    const melee1 = profile(plan, "m1", {attack: 1}, {move: 5});
    const melee2 = profile(plan, "m2", {attack: 2}, {move: 5});
    const healer = profile(plan, "h1", {heal: 5}, {move: 5});
    const ranged = profile(plan, "r1", {ranged: 2}, {move: 5});
    const hybrid = profile(plan, "hy1", {attack: 1, ranged: 1}, {move: 5});

    // two-melee：两只无强化纯近战
    assert.equal(plan.isTestedMeleePair([melee1, melee2]), true);
    assert.equal(plan.isTestedMeleePair([melee1, ranged]), false);
    assert.equal(plan.choose([melee1, melee2], 5600).key, "two-melee");

    // melee-plus-healer：复用 fighter+healer 白名单
    assert.equal(plan.isTestedFighterHealerPair([melee1, healer]), true);
    assert.equal(plan.choose([melee1, healer], 5600).key, "melee-plus-healer");

    // ranged-plus-hybrid：无强化纯远程 + hybrid
    assert.equal(plan.isTestedRangedHybridPair([ranged, hybrid]), true);
    assert.equal(plan.isTestedRangedHybridPair([ranged, melee1]), false);
    const rh = plan.choose([ranged, hybrid], 5600);
    assert.equal(rh.key, "ranged-plus-hybrid");
    const rhBody = rh.bodies[0];
    assert.equal(rhBody[0], "tough", "TOUGH 必须放最前面（先吸收伤害/强化减伤从头部生效）");
    assert.equal(rhBody.find(p => p !== "tough"), "ranged_attack", "战斗部件里 RA 必须紧跟 TOUGH");
    assert.equal(rhBody[rhBody.length - 1], "heal", "HEAL 必须在身体最后面");
    assert.equal(rhBody.filter(p => p === "tough").length, 3,
        "3 对 TOUGH+MOVE：与 CARRY 版同为 22 部件/66 spawn tick，清场不变、血量更高");
    assert.equal(rhBody.filter(p => p === "move").length, 11, "MOVE ≥ 非 MOVE/非 CARRY 重量（TOUGH3+RA4+HEAL4=11）");
    assert.equal(plan.cost(rh.bodies[0]), 2180, "费用 2180（RCL6 容量内可出，比 CARRY 版省 120）");
    assert.equal(rhBody.length, 22, "22 部件 = 2200 血，孵化时间不因 TOUGH 增加");

    // ranged-plus-healer：无强化纯远程 + 纯奶
    assert.equal(plan.isTestedRangedHealerPair([ranged, healer]), true);
    assert.equal(plan.isTestedRangedHealerPair([ranged, hybrid]), false);
    const rn = plan.choose([ranged, healer], 5600);
    assert.equal(rn.key, "ranged-plus-healer");
    assert.equal(rn.bodies[0][0], "ranged_attack", "RA 必须在身体最前面");
    assert.equal(rn.bodies[0][rn.bodies[0].length - 1], "heal", "HEAL 必须在身体最后面");
}

// 用户 2026-12-07：kiter 家族放宽（强化 melee/hybrid/ranger 任选一只 +
// 无强化 melee/hybrid/ranger 一只），以及 LO 强化奶妈（heal 120）的
// melee-plus-healer 家族；两只都强化/马拉松组合仍不放行。
{
    const {plan} = loadPlan();
    const bHybrid = profile(plan, "fam-bhybrid", {attack: 1, ranged: 1}, {
        tough: 2, move: 5, work: 1, toughBoost: "GO", attackBoost: "UH", rangedBoost: "KO",
    });
    const bMelee = profile(plan, "fam-bmelee", {attack: 2}, {
        tough: 2, move: 5, toughBoost: "GO", attackBoost: "UH",
    });
    const melee = profile(plan, "fam-melee", {attack: 1}, {move: 5});
    const ranger = profile(plan, "fam-ranger", {ranged: 2}, {move: 5});
    const bHealer = profile(plan, "fam-bhealer", {heal: 5}, {move: 5, healBoost: "LO"});

    assert.equal(plan.isTestedBoostedHybridRangerPair([bHybrid, melee]), true,
        "强化 hybrid + 无强化近战：kiter 家族应放行");
    assert.equal(plan.isTestedBoostedHybridRangerPair([bMelee, ranger]), true,
        "强化近战 + 无强化 ranger：kiter 家族应放行");
    assert.equal(plan.isTestedBoostedHybridRangerPair([bHybrid, bHybrid]), false,
        "两只都强化（68 回合马拉松）不放行");
    const k1 = plan.choose([bHybrid, melee], 5600);
    assert.equal(k1.key, "boosted-hybrid-pair-kiter");
    assert.ok(k1.rounds <= 30, "家族短战回合数应 <=30");

    assert.equal(plan.isTestedFighterHealerPair([melee, bHealer]), true,
        "LO 强化奶妈（heal 120）应纳入已验证 fighter+healer");
    const m1 = plan.choose([melee, bHealer], 5600);
    assert.equal(m1.key, "boosted-melee-plus-healer");
    assert.equal(m1.bodies[0][m1.bodies[0].length - 1], "heal", "HEAL 必须在身体最后面");
}

test("low-capacity melee budget trims only MOVE on a supported boosted hybrid", () => {
    const {plan} = loadPlan();
    const boosted = profile(plan, "budgeted-boosted-hybrid", {attack: 1, ranged: 1}, {
        tough: 2, move: 5, work: 1, toughBoost: "GO", attackBoost: "UH", rangedBoost: "KO",
    });

    const full = plan.choose([boosted], 1600);
    assert.ok(full, "the full-speed melee plan fits exactly at 1,600 energy");
    assert.equal(full.kind, "melee");
    assert.deepEqual(bodyCounts(bodiesOf(full)[0]), {move: 11, attack: 10, heal: 1});
    assertPlainSpeed(full);

    const justUnder = plan.choose([boosted], 1599);
    assert.ok(justUnder, "the supported pure-melee candidate can use its reduced-MOVE budget");
    assert.equal(justUnder.kind, "melee");
    assert.deepEqual(bodyCounts(bodiesOf(justUnder)[0]), {move: 10, attack: 10, heal: 1});
    assert.equal(plan.cost(bodiesOf(justUnder)[0]), 1550);
    assert.equal(justUnder.meleeBudget.fullCost, 1600);
    assert.equal(justUnder.meleeBudget.travelFactor, 2);
    assertReducedMeleeSafety(plan, justUnder, 1599);

    const lower = plan.choose([boosted], 1350);
    assert.ok(lower, "a six-MOVE melee body fits the exact lower budget");
    assert.equal(lower.kind, "melee");
    assert.deepEqual(bodyCounts(bodiesOf(lower)[0]), {move: 6, attack: 10, heal: 1});
    assert.equal(plan.cost(bodiesOf(lower)[0]), 1350);
    assert.equal(lower.meleeBudget.fullCost, 1600);
    assert.equal(lower.meleeBudget.travelFactor, 2);
    assertReducedMeleeSafety(plan, lower, 1350);

    assert.equal(plan.choose([boosted], 1349), null,
        "below the minimum two-tick-travel budget, hold instead of dispatching");
});

test("boosted melee/hybrid use melee, boosted pure RA stays ranged", () => {
    const {plan} = loadPlan();
    const p = (id, parts, options) => profile(plan, id, parts, options);
    const meleeCases = [
        p("boosted-melee", {attack: 3}, {attackBoost: "UH", tough: 2, toughBoost: "GO"}),
        p("boosted-hybrid", {attack: 2, ranged: 1}, {attackBoost: "UH", rangedBoost: "KO"}),
    ];
    for (const unit of meleeCases) {
        const choice = plan.choose([unit], 5600);
        assert.ok(choice, `boosted ${unit.id} must get a counter plan`);
        assert.equal(choice.kind, "melee");
        const body = choice.bodies[0];
        const counts = bodyCounts(body);
        assert.ok(counts.attack >= 10, "counter body starts at 10 ATTACK");
        assert.ok(counts.heal >= 1 && counts.move >= 1);
        assert.ok(plan.cost(body) <= 5600);
        assertPlainSpeed(choice);
        assertBodySafety(plan, choice, 5600);
    }
    // 带 GO 的强化纯 RA 仍然会风筝；绝不能回退成近战。
    const ranged = p("boosted-ranged", {ranged: 2}, {
        rangedBoost: "XKHO2", tough: 1, toughBoost: "GO",
    });
    const rangedChoice = plan.choose([ranged], 5600);
    assert.ok(rangedChoice, "boosted pure RA needs a kiter plan");
    assert.equal(rangedChoice.kind, "ranged");
    assert.equal(rangedChoice.allowContact, false);
    const rangedCounts = bodyCounts(rangedChoice.bodies[0]);
    assert.equal(rangedCounts.attack || 0, 0, "pure RA must not receive a melee body");
    assert.ok(rangedCounts.heal >= 1 && rangedCounts.heal <= 2, "kiter carries at most two HEAL parts");
    assert.ok(rangedCounts.move >= 5, "kiter must not be outrun by a 5-MOVE invader");
    assert.ok(plan.cost(rangedChoice.bodies[0]) <= 5600);
    assertPlainSpeed(rangedChoice);
    assertBodySafety(plan, rangedChoice, 5600);

    const unwinnable = p("boosted-nuke", {attack: 10}, {attackBoost: "XUH2O"});
    assert.equal(plan.choose([unwinnable], 5600), null,
        "if no 50-part body has a stable win, hold instead of feeding the invader");
});

test("cost uses Screeps body-part energy prices", () => {
    const {plan} = loadPlan();
    assert.equal(plan.cost(["attack", "move", "heal"]), 380);
    assert.equal(plan.cost(["tough", "ranged_attack", "move"]), 210);
});

test("chooses the documented minimum knockback body tiers", () => {
    const {plan} = loadPlan();
    const p = (id, parts, options) => profile(plan, id, parts, options);
    const cases = [
        {
            name: "single 1A+1RA",
            units: [p("small-mixed", {attack: 1, ranged: 1})], capacity: 1300,
            expected: {kind: "melee", bodies: [{attack: 3, move: 4, heal: 1}], costs: [690]},
        },
        {
            name: "single 3A",
            units: [p("three-melee", {attack: 3})], capacity: 1300,
            expected: {kind: "melee", bodies: [{attack: 5, move: 6, heal: 1}], costs: [950]},
        },
        {
            name: "single 3RA",
            units: [p("three-ranged", {ranged: 3}, {tough: 2, move: 5})], capacity: 1300,
            expected: {kind: "ranged", bodies: [{ranged_attack: 3, heal: 2, move: 5}], costs: [1200]},
        },
        {
            name: "double 3A",
            units: [p("melee-a", {attack: 3}), p("melee-b", {attack: 3})], capacity: 2500,
            expected: {kind: "melee", bodies: [{attack: 12, move: 13, heal: 1}], costs: [1860]},
        },
        {
            name: "3A+5H",
            units: [p("melee", {attack: 3}), p("healer", {heal: 5})], capacity: 2000,
            expected: {kind: "melee", bodies: [{attack: 10, move: 11, heal: 1}], costs: [1600]},
        },
        {
            name: "3RA plus 1A+1RA",
            // 用户 2026-12-07：3 对 TOUGH+MOVE 是孵化时间不增加的最优解
            //（22 部件/66 tick，2180 能量，2200 血）；105 局/组胜率 105/105。
            units: [p("ranged-a", {ranged: 3}), p("mixed-b", {attack: 1, ranged: 1})], capacity: 2300,
            expected: {kind: "ranged", bodies: [{tough: 3, heal: 4, move: 11, ranged_attack: 4}], costs: [2180]},
        },
        {
            name: "double 3RA",
            units: [p("ranged-a", {ranged: 3}), p("ranged-b", {ranged: 3})], capacity: 3000,
            expected: {kind: "ranged", bodies: [{ranged_attack: 4, heal: 6, move: 10}], costs: [2600]},
        },
        {
            name: "single 3KO-RA",
            units: [p("boosted-ranged", {ranged: 3}, {tough: 2, move: 5, rangedBoost: "KO"})],
            capacity: 3000,
            expected: {kind: "ranged", bodies: [{ranged_attack: 6, heal: 2, move: 10}], costs: [1900]},
        },
        {
            name: "single 3KO-GO-RA",
            units: [p("boosted-ranged-go", {ranged: 3}, {
                tough: 2, toughBoost: "GO", move: 5, rangedBoost: "KO",
            })], capacity: 3000,
            expected: {kind: "ranged", bodies: [{ranged_attack: 6, heal: 2, move: 11}], costs: [1950]},
        },
        {
            name: "3RA+5H",
            units: [p("ranged", {ranged: 3}), p("healer", {heal: 5})], capacity: 3000,
            expected: {kind: "ranged", bodies: [{ranged_attack: 8, heal: 3, move: 11}], costs: [2500]},
        },
    ];

    for (const example of cases) {
        assertBodyPlan(plan, example.units, example.capacity, example.expected);
    }

    const frontlineUnits = [p("frontline-target", {attack: 3}), p("enemy-healer", {heal: 5})];
    const frontline = plan.choose(frontlineUnits, 2000);
    assert.ok(frontline && frontline.allowContact, "a rated frontliner may make contact only with a valid melee plan");
    assertBodySafety(plan, frontline, 2000);
    const frontlineBody = bodiesOf(frontline)[0];
    const frontlineAttack = (bodyCounts(frontlineBody).attack || 0) * 30;
    const enemyHealing = frontlineUnits.reduce((sum, unit) => sum + unit.heal, 0);
    assert.ok(frontlineAttack > enemyHealing, "a required frontliner must beat the enemy healer's output");
    assertPlainSpeed(frontline);

    const unsafeLowBudget = plan.choose([
        p("budget-melee-a", {attack: 3}), p("budget-melee-b", {attack: 3}),
    ], 1600);
    assert.ok(!unsafeLowBudget || unsafeLowBudget.kind !== "melee",
        "the two-3A candidate must not receive a reduced-MOVE melee body at 1,600 energy");
    if (unsafeLowBudget) assertPlainSpeed(unsafeLowBudget);
});

test("E53S22 can dispatch two capped pure-ranged self-healers", () => {
    const {plan} = loadPlan();
    const units = [
        profile(plan, "e53-3ra", {ranged: 3}, {tough: 2, move: 5}),
        profile(plan, "e53-mixed", {attack: 1, ranged: 1}, {tough: 2, move: 5, work: 1}),
    ];
    const choice = plan.choose(units, 1300);
    assert.ok(choice, "the known E53S22 pair is a supported plan");
    assert.equal(choice.kind, "pair");
    assert.equal(choice.allowContact, false, "the pair must remain outside the mixed Invader's melee range");
    const bodies = bodiesOf(choice);
    assert.equal(bodies.length, 2, "dispatch both defenders instead of falling back to one unsuitable body");
    assertBodySafety(plan, choice, 1300);
    assertPlainSpeed(choice);
    let selfHeal = 0;
    for (const body of bodies) {
        assert.ok(plan.cost(body) <= 1300, "each defender must fit the RCL4 spawn capacity");
        assert.ok(body.includes("ranged_attack") && body.includes("heal"), "both defenders need ranged damage and self-heal");
        assert.ok(!body.includes("attack"), "the E53S22 answer is a pure-ranged kite pair");
        assert.ok(body.includes("move"), "both ranged defenders need movement");
        assert.ok(body.indexOf("heal") < body.indexOf("move")
            && body.indexOf("move") < body.indexOf("ranged_attack"),
        "HEAL → MOVE → RANGED_ATTACK keeps healing and movement in front of ranged output");
        selfHeal += body.filter(part => part === "heal").length * 12;
    }
    const incoming = units.reduce((sum, unit) => sum + unit.ranged, 0);
    assert.ok(selfHeal > incoming, "combined self-heal must exceed the pair's modeled incoming damage");
});

test("two boosted 3RA only receive the high-RCL large kiter", () => {
    const {plan} = loadPlan();
    const units = [
        profile(plan, "e56-ra-a", {ranged: 3}, {tough: 2, move: 5, rangedBoost: "KO"}),
        profile(plan, "e56-ra-b", {ranged: 3}, {tough: 2, move: 5, rangedBoost: "KO", toughBoost: "GO"}),
    ];
    assert.equal(plan.choose(units, 2300), null,
        "RCL6 cannot pay for the 50-part large kiter; hold instead of a pair");
    const choice = plan.choose(units, 5600);
    assert.ok(choice, "RCL7+ must get the large kiter");
    assert.equal(choice.key, "two-boosted-ranged-large");
    assert.equal(choice.kind, "ranged");
    assert.equal(choice.allowContact, false);
    const counts = bodyCounts(bodiesOf(choice)[0]);
    assert.deepEqual(counts, {heal: 10, move: 29, ranged_attack: 11});
    assert.equal(plan.cost(bodiesOf(choice)[0]), 5600);
});

test("boosted LO healer + hybrid pair gets a melee counter", () => {
    const {plan} = loadPlan();
    const units = [
        profile(plan, "e48-hybrid", {attack: 1, ranged: 1}, {work: 1}),
        profile(plan, "e48-healer", {heal: 5}, {move: 5, healBoost: "LO"}),
    ];
    const choice = plan.choose(units, 2300);
    assert.ok(choice, "E48S29 hybrid + boosted healer must have a plan");
    assert.equal(choice.kind, "melee");
    assert.equal(choice.allowContact, true, "the hybrid will close, so the counter may contact");
    const body = bodiesOf(choice)[0];
    const counts = bodyCounts(body);
    assert.ok((counts.attack || 0) >= 10, "melee output must dominate the 120 heal/tick");
    assert.ok(plan.cost(body) <= 2300, "the melee answer fits the RCL6 spawn capacity");
});

test("boosted hybrid + pure RA pair gets a ranged kiter instead of holding forever", () => {
    const {plan} = loadPlan();
    const units = [
        profile(plan, "e52-3ra", {ranged: 3}, {tough: 2, move: 5}),
        profile(plan, "e52-hybrid", {attack: 1, ranged: 1}, {
            tough: 2, move: 5, work: 1,
            toughBoost: "GO", attackBoost: "UH", rangedBoost: "KO",
        }),
    ];
    const choice = plan.choose(units, 2300);
    assert.ok(choice, "E52S29's boosted hybrid + pure RA pair must get a plan");
    assert.equal(choice.kind, "ranged");
    assert.equal(choice.allowContact, false, "the kiter must not enter the hybrid's melee range");
    const body = bodiesOf(choice)[0];
    assertBodySafety(plan, choice, 2300);
    assertPlainSpeed(choice);
    assert.ok(body.includes("ranged_attack") && body.includes("heal") && body.includes("move"));
    assert.ok(!body.includes("attack"), "pure ranged kiter, not a melee suicide run");
    assert.ok(plan.cost(body) <= 2300, "the answer must fit the RCL6 spawn capacity");
});

test("passive Light healers get explicit ranged counters with exact capacity guards", () => {
    const {plan} = loadPlan();
    const light = profile(plan, "passive-light-healer", {heal: 5}, {move: 5});
    const lightChoice = plan.choose([light], 1800);
    assert.ok(lightChoice, "an unboosted passive Light healer should be counterable");
    assert.equal(lightChoice.kind, "ranged");
    assert.equal(lightChoice.allowContact, false);
    assert.deepEqual(bodyCounts(bodiesOf(lightChoice)[0]), {move: 9, ranged_attack: 9});
    assert.equal(plan.cost(bodiesOf(lightChoice)[0]), 1800);
    assert.equal(plan.choose([light], 1799), null,
        "do not scale below the explicit 9RA/9M Light-healer counter");

    const boostedLight = profile(plan, "passive-lo-healer", {heal: 5}, {
        move: 5, healBoost: "LO",
    });
    const loChoice = plan.choose([boostedLight], 3000);
    assert.ok(loChoice, "a passive LO healer should have its explicit high-capacity counter");
    assert.equal(loChoice.kind, "ranged");
    assert.equal(loChoice.allowContact, false);
    assert.deepEqual(bodyCounts(bodiesOf(loChoice)[0]), {move: 15, ranged_attack: 15});
    assert.equal(plan.cost(bodiesOf(loChoice)[0]), 3000);
    assert.equal(plan.choose([boostedLight], 2999), null,
        "do not downgrade below the explicit 15RA/15M LO-healer counter");
});

test("E57S29 live pair: unboosted kiter leans RA-heavy (13/2/15)", () => {
    const {plan} = loadPlan();
    // 线上 outerInvaderIntel：2T+3RA(KO)+5M (1000hp) 与 2T+1RA(KO)+1A(UH)+1W+5M (944hp)
    const units = [
        profile(plan, "e57-3ra", {ranged: 3}, {tough: 2, move: 5, rangedBoost: "KO", toughBoost: "GO"}),
        profile(plan, "e57-hybrid", {attack: 1, ranged: 1}, {tough: 2, move: 5, work: 1,
            attackBoost: "UH", rangedBoost: "KO", toughBoost: "GO", hits: 944}),
    ];
    const choice = plan.choose(units, 5600);
    assert.ok(choice, "RCL7 出兵房必须为该对拿到计划");
    const body = bodiesOf(choice)[0];
    const counts = bodyCounts(body);
    assert.equal(counts.ranged_attack, 13, "RA 尽量多：13 RA");
    assert.equal(counts.heal, 2, "H 尽量少：2 HEAL（单 HEAL 容错太低）");
    assert.equal(counts.move, 15, "RA+HEAL=MOVE 同速风筝");
    assert.equal(plan.cost(body), 3200, "小体型上限 3,200（旧 squad 5,320 的 60%）");
    assert.ok(!body.some(p => p === "attack" || p === "tough"), "纯 RA/HEAL/MOVE，不掺近战与护甲");
    assertPlainSpeed(choice);
    assertBodySafety(plan, choice, 5600);
});

test("does not downgrade unsupported, mixed, over-capacity, or oversized threats", () => {
    const {plan} = loadPlan();
    const p = (id, parts, options) => profile(plan, id, parts, options);
    const supportedSingle = p("supported", {ranged: 3});

    assert.equal(plan.choose([p("too-strong-heal-a", {attack: 3, heal: 5}),
        p("too-strong-heal-b", {attack: 3, heal: 5})], 5000), null,
    "a healer combination beyond the rated tiers must wait instead of receiving a weakened dispatch");
    assert.equal(plan.choose([supportedSingle], 499), null,
        "do not dispatch when even the smallest safe fallback exceeds capacity");
    assert.equal(plan.choose([supportedSingle, p("boosted-mate", {ranged: 1}, {rangedBoost: "KO"})], 5000), null,
        "a mixed boosted/unboosted pair is not equivalent to the known unboosted pair");
    assert.equal(plan.choose([supportedSingle, p("other-a", {ranged: 1}), p("other-b", {attack: 1})], 5000), null,
        "three Invaders must not fall through to an arbitrary smaller squad");
    assert.equal(plan.choose([{id: "unknown", hp: 500, until: 2000}], 5000), null,
        "an incomplete/unknown profile must not be guessed into a combat dispatch");
});

test("serialized profiles remain selectable, while empty and expired records do not", () => {
    const {context, plan} = loadPlan();
    const single = profile(plan, "serialized-single", {attack: 1, ranged: 1});
    const singleCopy = JSON.parse(JSON.stringify(single));
    const singleChoice = plan.choose([singleCopy], 1300);
    assert.ok(singleChoice, "a JSON-round-tripped single profile remains usable");
    assertBodySafety(plan, singleChoice, 1300);
    assertPlainSpeed(singleChoice);

    const pair = [
        profile(plan, "serialized-a", {attack: 3}),
        profile(plan, "serialized-b", {attack: 3}),
    ];
    const pairCopy = JSON.parse(JSON.stringify(pair));
    const pairChoice = plan.choose(pairCopy, 2500);
    assert.ok(pairChoice, "JSON-round-tripped pair profiles remain usable");
    assertBodySafety(plan, pairChoice, 2500);
    assertPlainSpeed(pairChoice);

    assert.equal(plan.profile({id: "empty", ticksToLive: 100, body: []}), null,
        "an empty body is not a usable observation");
    assert.equal(plan.choose([], 1300), null, "an empty profile list is not a usable observation");
    const expired = profile(plan, "expired", {attack: 1}, {ttl: 0});
    expired.until = context.Game.time - 1;
    assert.equal(plan.choose([expired], 1300), null,
        "a profile that expired before the current tick is not a usable combat record");
});

test("double-boosted hybrid + ranger pair (E52S29 live) is whitelisted and gets the heavy kiter", () => {
    const {plan} = loadPlan();
    const hybrid = profile(plan, "e52b-hybrid", {attack: 1, ranged: 1}, {
        tough: 2, move: 5, work: 1,
        toughBoost: "GO", attackBoost: "UH", rangedBoost: "KO",
    });
    const ranger = profile(plan, "e52b-ranger", {ranged: 3}, {
        tough: 2, move: 5, toughBoost: "GO", rangedBoost: "KO",
    });
    assert.ok(hybrid.boosts.includes("UH") && hybrid.boosts.includes("KO"));
    assert.ok(ranger.boosts.includes("GO") && ranger.boosts.includes("KO"));
    assert.equal(plan.isTestedBoostedHybridRangerPair([hybrid, ranger]), true,
        "双 T1 强化 hybrid + ranger 是 E52S29 现场组合");
    assert.equal(plan.isTestedBoostedHybridRangerPair([ranger, hybrid]), true);
    const choice = plan.choose([hybrid, ranger], 12900);
    assert.ok(choice, "双强化组合必须有反制方案");
    assert.equal(choice.key, "boosted-hybrid-pair-kiter");
    assert.equal(choice.kind, "ranged");
    assert.equal(choice.allowContact, false);
    assert.ok(choice.rounds > 0 && choice.rounds <= 30);
    assert.deepEqual(bodyCounts(choice.bodies[0]), {ranged_attack: 13, heal: 2, move: 15});
    assert.equal(plan.cost(choice.bodies[0]), 3200);
    assert.equal(choice.bodies[0][0], "ranged_attack");
    assert.equal(choice.bodies[0][choice.bodies[0].length - 1], "heal");
    assertBodySafety(plan, choice, 12900);

    // 受损后的残编仍属于同一已验证组合（用于 liveGroupStillCovered，不触发 group-hold）。
    const damagedHybrid = {...hybrid, hp: 400, r: 0, ranged: 0, boosts: ["UH"]};
    assert.equal(plan.isTestedBoostedHybridRangerPair([damagedHybrid, ranger]), true);

    // 负对照：两只强化 hybrid / 两只强化 ranger / T3 强化都不放行。
    assert.equal(plan.isTestedBoostedHybridRangerPair([hybrid, hybrid]), false);
    const ranger2 = profile(plan, "e52b-ranger-2", {ranged: 3}, {
        tough: 2, move: 5, toughBoost: "GO", rangedBoost: "KO",
    });
    assert.equal(plan.isTestedBoostedHybridRangerPair([ranger, ranger2]), false);
    const t3 = profile(plan, "e52b-t3", {attack: 1, ranged: 1}, {
        tough: 2, move: 5, toughBoost: "XGHO2", attackBoost: "XUH2O", rangedBoost: "XKHO2",
    });
    assert.equal(plan.isTestedBoostedHybridRangerPair([t3, ranger]), false);
});
