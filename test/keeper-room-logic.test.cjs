// 中九房（Source Keeper）独立逻辑回归：
//  · Keeper 不算突袭威胁，不触发 outerRetreat 闩锁（玩家武装/Invader 仍触发）；
//  · 守军只面对 Keeper 时全房同场、成对集火同目标，并按 8 格内友军合并战力；
//  · 中九房守军容量门槛 4200（RCL7+），低 RCL 不派被削弱的守军。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "modules", "station_sources.js"), "utf8");
const code = source.replace(/\r\n/g, "\n");
const method = (src, name) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const m = new RegExp(`${escaped}\\([^\\n]*\\) \\{[\\s\\S]*?\\n    \\},`).exec(src);
    assert.ok(m, `${name} must remain extractable`);
    return m[0];
};

const count = method(code, "outerInvaderCount");
const check = method(code, "outerRetreatCheck");
const isKeeper = method(code, "isKeeperRoom");
const patrolTarget = method(code, "outerDefensePatrolTarget");
const quota = method(code, "outerDefenseQuota");
const fleeStep = method(code, "outerKeeperFleeStep");
const defenser = method(code, "trySpawnOuterDefenser");
const defCreep = (() => {
    const m = /Creep\.prototype\.outerDefense = function \(\) \{[\s\S]*?\n\};/.exec(code);
    assert.ok(m, "outerDefense must remain extractable");
    return m[0];
})();

// ── 源码契约（结构/负对照）────────────────────────────────────────────
{
    assert.ok(/otherThreats = hostiles\.filter\(e=>e\.owner\?\.username!=="Invader"&&e\.owner\?\.username!=="Source Keeper"&&pro\.outerHostileIsThreat\(e\)\)\.length/.test(count),
        "otherThreats 统计必须排除 Source Keeper（只保留 Invader/玩家等突袭威胁）");
    assert.ok(/otherThreats/.test(count) && /liveInfo\.otherThreats/.test(check),
        "outerRetreatCheck 必须使用 otherThreats，而不是把 Keeper 计入 otherHostiles");
    assert.ok(/defenseThreats\.every\(e => e\.owner && e\.owner\.username == "Source Keeper"\)/.test(defCreep)
        && /let activeLairs = keeperOnly \? pro\.defenseLairsForWork\(this\.room\) : allLairs;/.test(defCreep)
        && /let hostileCreeps = keeperOnly/.test(defCreep),
        "Keeper-only 房间必须按 activeLairs（关 mineral 时跳过仅守矿窝）作为统一战场");
    assert.ok(/if \(hostileCreeps\.length && !keeperOnly\) \{/.test(defCreep),
        "Keeper-only 不套普通外矿的窝组纪律");
    assert.ok(/\(a\.hits - b\.hits\)\s*\|\|\s*String\(a\.id\)\.localeCompare\(String\(b\.id\)\)/.test(defCreep),
        "Keeper-only 目标选择必须确定性地集火同一只 Keeper");
    assert.ok(/mate\.pos\.getRangeTo\(this\.pos\) > 8/.test(defCreep)
        && /30 \* partCnt\(mate, ATTACK\)/.test(defCreep),
        "对拼判定必须合并 8 格内友军守军的输出与治疗");
    assert.ok(/const OUTER_KEEPER_DEFENSE_CAPACITY = 4200;/.test(code)
        && /const keeperRoom = pro\.isKeeperRoom\(harRoom, targetName\);/.test(defenser)
        && /keeperRoom && Number\.isFinite\(defenseCapacity\)\s*&& defenseCapacity < OUTER_KEEPER_DEFENSE_CAPACITY\) return null;/.test(defenser),
        "中九房守军容量门槛 4200 必须在派兵入口拦截低 RCL");
    assert.ok(/outerKeeperMeleeDefenseBody\(\) \{[\s\S]{0,280}\[\[MOVE, 20\], \[ATTACK, 21\], \[HEAL, 4\], \[MOVE, 5\]\]/.test(code)
        && /const meleeBody = \(\) => \(\{\s*\n?\s*body: ManagerCreeps\.calcBodyPart\(\[\[MOVE,12\],\[ATTACK,22\],\[HEAL,3\],\[MOVE,13\]\]\)/.test(code),
        "中九房近战收割者用 25M/21A/4H 并前 20 MOVE 保输出 + 后 5 MOVE 保撤离；通用 meleeBody 也拆分 MOVE");
    assert.ok(/c\.memory\.keeperHealing \|\| c\.hits < c\.hitsMax \* 0\.7/.test(defCreep)
        && /!healing && rangeToEm >= 4 && this\.hits < this\.hitsMax/.test(defCreep)
        && /!finishing && !healing && this\.hits < this\.hitsMax \* 0\.35/.test(defCreep),
        "守军接战前（range>=4）未满血先回满；已投入（range<=3）且 winnable 时收尾不中途 70% 退逃，极低血 <35% 才应急撤离");
    assert.ok(/let step = pro\.outerKeeperFleeStep\(this, em\);[\s\S]{0,180}pro\.defenseStep\(this, step, 0\)/.test(defCreep)
        && /this\.memory\.keeperHealing = Game\.time/.test(defCreep)
        && /this\.hits >= this\.hitsMax\) healing = false/.test(defCreep)
        && /rangeToEm < 6/.test(defCreep),
        "近战守军退守必须 flee 到 6 格外并用 keeperHealing 滞回回满血再战");
    assert.ok(/const keeperMelee = keeperRoom && !otherKeeperRoomThreat;/.test(defenser)
        && /const cfg = keeperMelee\s*\n?\s*\? \{ body: pro\.outerKeeperMeleeDefenseBody\(\)/.test(defenser),
        "无 Invader/玩家混入的中九房必须派近战收割者，而不是慢速 RA kiter");
    assert.ok(/\[\[WORK, num \* 2\], \[CARRY, carry\],\s*\n?\s*\.\.\.\(keeperHeal \? \[\[HEAL, keeperHeal\]\] : \[\]\),\s*\n?\s*\[MOVE, num \* movesPerGroup \+ extraMove\]\]/.test(code)
        && /const movesPerGroup = keeperMobility \? 2 : 1;/.test(code)
        && /const keeperHeal = keeperMobility \? 1 : 0;/.test(code),
        "矿工 body 必须把 MOVE 放最后（引擎从 body[0] 起损血），中九矿工双倍 MOVE+1 HEAL");
    assert.ok(/outerDefenseQuota\(room, roomName\)/.test(code)
        && /if \(lairs\) return Math\.max\(base, Math\.min\(4, Math\.ceil\(lairs \/ 2\)\)\);/.test(code),
        "四窝中九房编制必须为 ceil(4/2)=2 只近战收割者");
    assert.ok(/outerKeeperFleeStep\(creep, hunter\)/.test(code)
        && /creep\.memory\.keeperFleeing = Game\.time/.test(code)
        && /OUTER_KEEPER_FLEE_LATCH_RANGE/.test(code),
        "中九房矿工撤离必须具备滞回与确定性相邻格逃逸");
    assert.ok(/outerHostileSafetyFlee\(creep\)/.test(code)
        && /harvestEnergyOuterKeeper/.test(code) && /goToNearPop/.test(code),
        "外矿撤离必须在 execLastTask 入口覆盖赶路任务（goToNearPop）");
    assert.ok(!/if \(hunter && !pro\.defenseAllies/.test(code),
        "矿工撤离不得因防守爬在附近而留在原地（Keeper 会先打死矿工）");
    assert.ok(/hunter\.owner && hunter\.owner\.username == "Source Keeper"[\s\S]{0,220}d\.pos\.getRangeTo\(hunter\.pos\) <= 1/.test(code),
        "守军贴身（range<=1）且未回血撤退时，友方爬面对 Source Keeper 不逃跑继续作业");
    assert.ok(/swamp \? 100 : 0/.test(code), "撤离选格必须避开沼泽疲劳陷阱");
    assert.ok(/creep\.memory\.role == "harvestEnergyKeeper" && creep\.store/.test(code)
        && /creep\.drop\(RESOURCE_ENERGY\)/.test(code),
        "中九矿工撤离必须丢掉最多 50 能量保持满速（否则 8M 掉到 0.5 速被 Keeper 咬死）");
    const creepMod = fs.readFileSync(path.join(root, "modules", "prototype_creep.js"), "utf8");
    assert.ok(/StationSources\.outerHostileSafetyFlee\(this\)/.test(creepMod),
        "execLastTask 必须调用外矿通用避险");
    assert.ok(/let hurt = this\.pos\.findInRange\(FIND_MY_CREEPS, 3, \{ filter: e => e !== this && e\.hits < e\.hitsMax \}\);/.test(defCreep),
        "hurt 过滤必须排除守军自己（e !== this），否则打完 Keeper 会原地罚站回满而不提前蹲守最低冷却 lair");
    assert.ok(/if \(this\.hits < this\.hitsMax && this\.getActiveBodyparts\(HEAL\) > 0\) this\.heal\(this\);\s*\n\s*if \(wp && !this\.pos\.inRangeTo\(wp\.pos, standRange\)\)/.test(defCreep),
        "无敌人巡逻/蹲守窝点时必须边走边自愈");
    assert.ok(/t\.taskName == "buildOuterMineralContainer"/.test(code)
        && /getMineralHarvesterBodyConfig\(energy, keeperRoom\)/.test(code)
        && /\[\[WORK, 22\], \[CARRY, 2\], \[HEAL, 1\], \[MOVE, 25\]\]/.test(code),
        "中九房矿物爬与容器工兵必须具备 1:1 MOVE 满速与 Keeper 避险");
    assert.ok(/const OUTER_KEEPER_FLEE_RANGE = 4;/.test(code)
        && /const OUTER_KEEPER_FLEE_LATCH_RANGE = 6;/.test(code),
        "中九房避险半径应保持紧缩（4/6），避免矿工无效长跑");
    assert.ok(/outerCarryKeeperLoot\(creep, container\)/.test(code)
        && /\(container\.store\[RESOURCE_ENERGY\] \|\| 0\) >= 1500\) return false;/.test(code),
        "搬运捡取 Keeper 墓碑/掉落必须带 container<1500 保护，防满容器绕路");
    assert.ok(/const keeperRoomInvaderFight = retreat && retreat\.invadersOnly && retreat\.count <= 2/.test(defCreep)
        && /if \(retreat && !keeperRoomInvaderFight && \(retreat\.count >= 2 \|\| task\.invaderDuoKey\)\)/.test(defCreep),
        "中九房遇 1~2 只 Invader 时近战收割者必须留房迎战，不随整房撤退");
    assert.ok(/let activeLairs = pro\.defenseLairsForWork\(room\)\.length;\s*\n\s*if \(activeLairs === 3\) return 1;/.test(quota),
        "关 mineral 且仅剩 3 个能量窝时编制应为 1 只近战收割者");
    const outerHarMod = fs.readFileSync(path.join(root, "modules", "strategy_outerHarvest.js"), "utf8");
    assert.ok(/let threshold = Number\(Memory\.marketSettings && Memory\.marketSettings\.minRemoteMineralPrice \|\| 120\);/.test(outerHarMod),
        "默认保持 120 价格门槛，低价矿停采以启用 3 能量窝单守军模式");
    const invDef = fs.readFileSync(path.join(root, "modules", "strategy_outerInvaderDefense.js"), "utf8");
    assert.ok(/isKeeperRoom\?\.\(undefined, name\)/.test(invDef)
        && /task\.keeperReturning/.test(invDef),
        "已知中九房不派 Invader 侦察爬；误入的中九房侦察爬必须返航回收而非自杀");
}

// ── VM 行为测试：Keeper 不触发撤退，玩家/Invader 仍触发 ──────────────────
function loadPro(countSrc, extraMethods = [], extraCtx = {}) {
    const helpers = `
        outerHostileIsThreat(c) {
            if (!c || c.my) return false;
            if (this.outerHostileIsPassiveHarvester(c)) return false;
            return (c.body || []).some(p => p && p.hits !== 0 && (p.type === "attack" || p.type === "ranged_attack"));
        },
        outerHostileIsPassiveHarvester(c) { return !!(c && c.name && /^power[\\s_-]*harvester/i.test(c.name)); },
        outerInvaderIsAggressive(c) {
            if (!c) return false;
            if (c.owner && c.owner.username != "Invader") return false;
            return (c.body || []).some(p => p && p.hits !== 0 && (p.type === "attack" || p.type === "ranged_attack"));
        },
        outerInvaderDuoIntel() { return undefined; },
        outerInvaderThreatCount(room) {
            pro.outerInvaderCount(room);
            let hit = Game._outerInvaderCnt && Game._outerInvaderCnt[room.name];
            return hit && Number.isFinite(hit.threatCount) ? hit.threatCount : 0;
        },
        outerRetreatState(name) { return (Memory.rooms[name] || {}).outerRetreat || null; },
        markOuterInvaderCleared(mem, at) {
            if (!Number.isFinite(mem.outerInvaderClearedAt) || at > mem.outerInvaderClearedAt) mem.outerInvaderClearedAt = at;
        },
        defenseHostileStructures() { return []; },
        defenseAllies() { return []; },
        defenseHostiles(room) { return (room && room.hostiles) || []; },
        defenseLairs(room) { return (room && room.lairs) || []; }
    `;
    const ctx = {
        console,
        Game: { time: 1000, rooms: {}, _outerInvaderCnt: {} },
        Memory: { rooms: { W1N1: {} } },
        OUTER_INVADER_LIFE_FALLBACK: 1500,
        OUTER_INVADER_EXPIRE_MARGIN: 30,
        OUTER_INVADER_DUO_INTEL_TTL: 250,
        STRUCTURE_INVADER_CORE: "invaderCore",
        STRUCTURE_KEEPER_LAIR: "keeperLair",
        FIND_HOSTILE_CREEPS: "hostile", FIND_STRUCTURES: "struct",
        LOOK_CREEPS: "creep",
        ATTACK: "attack", RANGED_ATTACK: "ranged_attack", HEAL: "heal",
        OUTER_DEFENSE_TARGET_CNT: 2,
        ...extraCtx,
    };
    ctx.global = ctx;
    const members = [helpers, countSrc, check, isKeeper, ...extraMethods].map(x => x.replace(/,\s*$/, '')).join(',\n');
    vm.runInNewContext(`var pro = {\n${members}\n};`, ctx);
    return ctx;
}
const keeper = id => ({ id, owner: { username: "Source Keeper" }, hits: 5000,
    body: [{ type: "attack", hits: 100 }, { type: "ranged_attack", hits: 100 }], ticksToLive: 1500 });
const invader = id => ({ id, owner: { username: "Invader" }, hits: 100,
    body: [{ type: "attack", hits: 100 }], ticksToLive: 900 });
const player = id => ({ id, owner: { username: "OtherPlayer" }, hits: 100,
    body: [{ type: "attack", hits: 100 }], ticksToLive: 1400 });
function mkRoom(name, hostiles) {
    return { name, controller: undefined, hostiles,
        getHostileCreeps() { return this.hostiles; }, find() { return []; } };
}

{
    const ctx = loadPro(count);
    const room = mkRoom("W1N1", [keeper("k1"), keeper("k2")]);
    ctx.Game.rooms.W1N1 = room;
    assert.equal(ctx.pro.outerInvaderCount(room), 0, "Source Keeper 不是 Invader");
    const info = ctx.Game._outerInvaderCnt.W1N1;
    assert.equal(info.otherHostiles, 2, "otherHostiles 保留完整敌对计数（供 mixed/清扫记忆）");
    assert.equal(info.otherThreats, 0, "otherThreats 必须排除 Source Keeper");
    assert.equal(ctx.pro.outerRetreatCheck(room), null, "只看到 Source Keeper 不得触发撤退闩锁");
    assert.equal(ctx.Memory.rooms.W1N1.outerRetreat, undefined, "不得写入 outerRetreat");

    // 多 tick 仍是 Keeper：依旧不锁撤退
    ctx.Game.time = 1010; ctx.Game._outerInvaderCnt = {};
    assert.equal(ctx.pro.outerRetreatCheck(room), null);
    assert.equal(ctx.Memory.rooms.W1N1.outerRetreat, undefined);
}

{
    const ctx = loadPro(count);
    const room = mkRoom("W1N1", [player("p1")]);
    ctx.Game.rooms.W1N1 = room;
    const state = ctx.pro.outerRetreatCheck(room);
    assert.ok(state, "武装玩家仍必须触发外矿撤退（玩家威胁通道保留）");
    assert.equal(state.count, 1);
    assert.equal(state.npc, false);
    assert.equal(ctx.Memory.rooms.W1N1.outerRetreat.count, 1);
}

{
    const ctx = loadPro(count);
    const room = mkRoom("W1N1", [invader("i1"), keeper("k1")]);
    ctx.Game.rooms.W1N1 = room;
    assert.equal(ctx.pro.outerInvaderCount(room), 1);
    const info = ctx.Game._outerInvaderCnt.W1N1;
    assert.equal(info.otherHostiles, 1, "mixed 记忆仍能看到非 Invader 敌人");
    assert.equal(info.otherThreats, 0, "Keeper 不进入突袭威胁计数");
    const state = ctx.pro.outerRetreatCheck(room);
    assert.ok(state && state.npc === true && state.count === 1,
        "Invader + Keeper 混合：只按 Invader 拉 NPC 闩锁，不被 Keeper 放大/误判成玩家混战");
    assert.equal(state.otherHostiles, 0);
}

{
    // 负对照：把 Source Keeper 排除去掉，Keeper 就会重新触发 1530t 闩锁。
    const broken = count.replace('&&e.owner?.username!=="Source Keeper"', "");
    assert.notEqual(broken, count, "负对照锚点必须存在");
    const ctx = loadPro(broken);
    const room = mkRoom("W1N1", [keeper("k1"), keeper("k2")]);
    ctx.Game.rooms.W1N1 = room;
    ctx.pro.outerInvaderCount(room);
    assert.equal(ctx.Game._outerInvaderCnt.W1N1.otherThreats, 2);
    const state = ctx.pro.outerRetreatCheck(room);
    assert.ok(state && state.count === 2 && state.npc === false,
        "去掉排除后 Keeper 会写入 non-NPC 撤退闩锁（复现线上 bug）");
}

{
    // 编制：四窝中九房开 mineral => 2 只近战收割者；关 mineral（≤4 窝）=> 1 只。
    const ctx = loadPro(count, [quota]);
    ctx.pro.outerMineralOff = () => false;
    ctx.Memory.rooms.W1N2 = { outerLairCount: 4 };
    assert.equal(ctx.pro.outerDefenseQuota(undefined, "W1N2"), 2, "四窝中九房开 mineral 编制 = ceil(4/2) = 2");
    ctx.pro.outerMineralOff = () => true;
    assert.equal(ctx.pro.outerDefenseQuota(undefined, "W1N2"), 1, "四窝中九房关 mineral（无视野）编制 = 1");
    ctx.Memory.rooms.W1N3 = { outerLairCount: 1 };
    ctx.pro.outerMineralOff = () => false;
    assert.equal(ctx.pro.outerDefenseQuota(undefined, "W1N3"), 2, "少于 4 窝且开 mineral 受 base=2 兜底");
    assert.equal(ctx.pro.outerDefenseQuota(undefined, "W1N1"), 1, "普通无视野无威胁房仍 1 只");
}
{
    // 撤离步：选离猎手最远的相邻格，受可走性与占位约束。
    class RP {
        constructor(x, y, roomName) { this.x = x; this.y = y; this.roomName = roomName; }
        walkable() { return !(this.x === 8 && this.y === 10); }
    }
    const ctx = loadPro(count, [fleeStep], { RoomPosition: RP });
    const room = { name: "W1N1", lookForAt(t, x, y) {
        return t === "creep" && x === 9 && y === 9 ? [{ id: "other" }] : [];
    } };
    const creep = { pos: new RP(10, 10, "W1N1"), room };
    const hunter = { pos: new RP(12, 10, "W1N1") };
    const step = ctx.pro.outerKeeperFleeStep(creep, hunter);
    assert.ok(step, "必须有可走撤离格");
    assert.ok(step.x < 10 || step.y !== 10, "必须远离猎手");
    assert.ok(!(step.x === 9 && step.y === 9), "不能走进被其他 creep 占据的格");
    assert.ok(!(step.x === 8 && step.y === 10), "不能走进不可走格");
    // 沼泽惩罚：沼泽格即使更远也不该选（逃进沼泽疲劳 10×8=80t 会被打死）
    const swampCtx = loadPro(count, [fleeStep], {
        RoomPosition: class extends RP {
            lookFor(t) { return t === "terrain" && this.x === 9 && this.y === 9 ? ["swamp"] : ["plain"]; }
        },
    });
    const swampRoom = { name: "W1N1", lookForAt() { return []; } };
    const swampCreep = { pos: new swampCtx.RoomPosition(10, 10, "W1N1"), room: swampRoom };
    // 此场景 (9,9) 与 (9,11) 距离相同：9,9 沼泽被扣分，应走 9,11 平原
    const sstep = swampCtx.pro.outerKeeperFleeStep(swampCreep, { pos: new swampCtx.RoomPosition(12, 10, "W1N1") });
    assert.ok(sstep && !(sstep.x === 9 && sstep.y === 9), "撤离不能选沼泽格");
    // 贴边时也不跨出 1..48 边界
    const corner = { pos: new RP(1, 1, "W1N1"), room: { name: "W1N1" } };
    const near = { pos: new RP(2, 1, "W1N1") };
    const cs = ctx.pro.outerKeeperFleeStep(corner, near);
    assert.ok(cs && cs.x >= 1 && cs.y >= 1 && cs.x <= 48 && cs.y <= 48, "贴边撤离必须留在房内");
}

{
    // isKeeperRoom：视野内看 Lair，无视野退回缓存 outerLairCount。
    const ctx = loadPro(count);
    assert.equal(ctx.pro.isKeeperRoom({ name: "W1N1", lairs: [{ structureType: "keeperLair" }] }), true);
    ctx.Memory.rooms.W1N2 = { outerLairCount: 4 };
    assert.equal(ctx.pro.isKeeperRoom(undefined, "W1N2"), true);
    ctx.Memory.rooms.W1N3 = {};
    assert.equal(ctx.pro.isKeeperRoom({ name: "W1N3", lairs: [] }, "W1N3"), false);
}

{
    // outerDefensePatrolTarget：本组 1 只守军管 2 窝时，优先活体 keeper 窝，
    // 无活体 keeper 时提前蹲守 ticksToSpawn 最小的窝（不再盲目轮换）。
    const ctx = loadPro(count, [patrolTarget], { OUTER_DEFENSE_GUARD_RADIUS: 7 });
    ctx.pro.defenseHostiles = () => [];
    ctx.pro.defenseLairs = () => [lairA, lairB];
    ctx.pro.defenseLairsForWork = () => [lairA, lairB];
    ctx.pro.defenseAllies = () => [{ name: "d1", memory: { role: "outerHarvestDefenser", defenseGroup: 0 } }];
    const creep = { name: "d1", room: { name: "W1N1" }, pos: { inRangeTo: () => false }, memory: { defenseGroup: 0, patrolIdx: 0, patrolArrive: 100 } };
    const lairA = { id: "la", pos: { getRangeTo: () => 20 }, ticksToSpawn: 180 };
    const lairB = { id: "lb", pos: { getRangeTo: () => 20 }, ticksToSpawn: 42 };
    const pick = ctx.pro.outerDefensePatrolTarget(creep, [lairA, lairB]);
    assert.equal(pick.id, "lb", "无活体 keeper 时应提前走到 ticksToSpawn 最小的窝蹲守");
    assert.equal(creep.memory.patrolIdx, undefined);
    assert.equal(creep.memory.patrolArrive, undefined);
    // 有活体 keeper 时（其窝 ticksToSpawn 为 undefined）仍优先打活体 keeper 窝
    const hotCtx = loadPro(count, [patrolTarget], { OUTER_DEFENSE_GUARD_RADIUS: 7 });
    hotCtx.pro.defenseHostiles = () => [{ owner: { username: "Source Keeper" }, pos: { getRangeTo: p => (p.id === "la" ? 2 : 25) } }];
    hotCtx.pro.defenseLairs = () => [hotA, hotB];
    hotCtx.pro.defenseLairsForWork = () => [hotA, hotB];
    hotCtx.pro.defenseAllies = () => [{ name: "d1", memory: { role: "outerHarvestDefenser", defenseGroup: 0 } }];
    const hotA = { id: "la", pos: { id: "la", getRangeTo: () => 2 }, ticksToSpawn: undefined };
    const hotB = { id: "lb", pos: { id: "lb", getRangeTo: () => 25 }, ticksToSpawn: 12 };
    assert.equal(hotCtx.pro.outerDefensePatrolTarget(creep, [hotA, hotB]).id, "la", "活体 keeper 窝必须优先于低冷却窝");
}

console.log("keeper-room-logic: passed");
