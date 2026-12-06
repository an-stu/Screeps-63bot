// 外矿 raid latch：NPC 全阵容（包括 passive healer）按最后目击时剩余 TTL 保持；
// 只有过期或近期、确实在房内接战的 defender 胜利才能提前清除。玩家/SK 保留独立威胁路径。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = f => fs.readFileSync(path.join(root, "modules", f), "utf8");
const strip = t => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");

const src = read("station_sources.js");
const code = strip(src);
const strat = strip(read("strategy_outerHarvest.js"));
const raid = strip(read("strategy_outerInvaderDefense.js"));
const method = (source, name) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = new RegExp(`${escaped}\\([^\\n]*\\) \\{[\\s\\S]*?\\n    \\},`).exec(source);
    assert.ok(match, `${name} must remain extractable`);
    return match[0];
};

// ① TTL latch covers every observed Invader, not only armed units. The
// deadline is the last observation tick plus the longest actual remaining TTL.
{
    const count = method(code, "outerInvaderCount");
    assert.ok(/for \(const invader of invaders\)/.test(count),
        "TTL aggregation must include passive Invaders as well as aggressive ones");
    assert.ok(/OUTER_INVADER_LIFE_FALLBACK/.test(count)
        && /expireAt = maxTtl === null \? undefined : Game\.time \+ maxTtl/.test(count),
        "missing NPC TTL uses the standard lifetime; the stored deadline is anchored to sighting time");
    assert.ok(/seen\.profile\?\.n !== n/.test(count) && /seen\.expireAt !== expireAt/.test(count),
        "a zero frame must not silently overwrite a still-pending NPC profile/deadline");

    const check = method(code, "outerRetreatCheck");
    assert.ok(/let effectiveThreat = total \+ otherThreats/.test(check),
        "passive Invaders remain in the raid latch while other hostile classes stay independent");
    assert.ok(/const pendingNpc = !total && prior\?\.npc/.test(check)
        && /if \(pendingNpc\) \{[\s\S]*?return prior;/.test(check),
        "a visible zero frame without a confirmed win must preserve the NPC deadline");
    assert.ok(/npc: total > 0/.test(check)
        && /expireAt: Game\.time \+ maxTtl \+ \(total > 0 \? 0 : OUTER_INVADER_EXPIRE_MARGIN\)/.test(check),
        "NPC lifetime and non-NPC fallback must remain distinguishable");

    const state = method(code, "outerRetreatState");
    assert.ok(/state\.npc \? Game\.time >= state\.expireAt : Game\.time > state\.expireAt/.test(state)
        && /delete mem\.outerRetreat/.test(state),
        "NPC latch releases at exact TTL; the established non-NPC boundary is unchanged");
}

// ② Early clear requires a current defender win; passive-only operations still
// have a raidUntil, while PvP/Source Keeper intel remains a separate fallback.
{
    const clear = method(code, "clearOuterInvaderRaid");
    assert.ok(/if \(state\?\.npc\) delete mem\.outerRetreat/.test(clear)
        && /pro\.markOuterInvaderCleared\(mem,Game\.time\)/.test(clear),
        "the explicit victory hook clears only the NPC latch and timestamps confirmation");

    const deadline = /function confirmedDeadline\(intel, roster\) \{[\s\S]*?\n\}/.exec(raid)?.[0];
    assert.ok(deadline && /intel\.units\.some\(u => !Number\.isFinite\(u\.until\)/.test(deadline)
        && /Math\.max\(\.\.\.intel\.units\.map\(u => u\.until\)\)/.test(deadline)
        && !/filter\(dangerous\)/.test(deadline),
        "all observed NPC units, including healers, contribute to operation expiry");
    assert.ok(/const active = invaders\.length > 0/.test(raid),
        "a passive-only Invader roster is still an active raid, not an empty room");
    assert.ok(/if \(victorious\) \{[\s\S]*?clearOuterInvaderRaid\?\.\(room\.name\)[\s\S]*?finish\(op,"clear-after-contact"\)/.test(raid)
        && !raid.includes('finish(op, op.engaged ? "clear-after-contact" : "clear-observed")'),
        "only the recent in-room defender-victory branch may clear before TTL");

    assert.ok(/otherHostiles = hostiles\.filter\(e=>e\.owner\?\.username!=="Invader"&&pro\.outerHostileIsThreat\(e\)\)\.length/.test(countBody())
        && /explicitlyMixed = state\.invadersOnly === false/.test(stateBody()),
        "non-NPC/SK threats retain their independent mixed-threat handling");
}

function countBody() { return method(code, "outerInvaderCount"); }
function stateBody() { return method(code, "outerRetreatState"); }

// ③ All civilian mine tasks check the persistent latch. Loaded NPC road-builders
// wait; the legacy non-NPC return-to-storage exception remains available.
const RETREAT_TASKS = [
    "harvestEnergyOuterKeeper", "harvestMineralOuterKeeper", "harvestMineralOuterCarry",
    "buildOuterMineralContainer", "reserveOuterHar", "harvestEnergyOuterCarry",
];
for (const name of RETREAT_TASKS) {
    const re = new RegExp(`Creep\\.prototype\\.${name} = function \\(\\) \\{[\\s\\S]{0,450}?outerRetreatCheck`);
    assert.ok(re.test(code), `${name} must honor the raid/retreat latch`);
}
assert.ok(/let retreatRoom = task && task\.mineRoom;/.test(code)
    && /outerRetreatCheck\(retreatRoom\)[\s\S]{0,180}?!pro\.outerCarrierReturningDuringRetreat\(this, task\)/.test(code),
    "road-builder must use the same latch and retain only the explicit return exception");

{
    const helper = method(code, "outerCarrierReturningDuringRetreat");
    assert.ok(/!pro\.outerRetreatState\(task\.mineRoom\)\?\.npc/.test(helper),
        "an active NPC raid disables the legacy loaded-carrier return exception");
    const ctx = {};
    vm.runInNewContext(`var pro = {${helper}};`, ctx);
    ctx.pro.outerRetreatState = () => ({npc: true});
    const creep = {room: {name: "W30N51"}, store: {energy: 100}};
    const task = {mineRoom: "W31N51", roadDir: 1};
    assert.equal(ctx.pro.outerCarrierReturningDuringRetreat(creep, task), false,
        "NPC-loaded road-builder remains parked instead of entering the home route");
    ctx.pro.outerRetreatState = () => ({npc: false, invadersOnly: false, otherHostiles: 1});
    assert.equal(ctx.pro.outerCarrierReturningDuringRetreat(creep, task), true,
        "legacy non-NPC/PvP return behavior remains allowed");
}

// ④ Shared target/transit parking is local to the waiting room, at depth >=2,
// and excludes roads whenever a safe off-road tile exists.
{
    const move = method(code, "outerRetreatMove");
    const transit = method(code, "outerTransitWait");
    assert.ok(/outerRetreatMove\(creep, dropEnergy, targetRoom\)/.test(move),
        "one parking policy accepts either a mine retreat or transit destination");
    assert.ok(/pro\.outerRetreatMove\(creep,false,dangerRoom\)/.test(transit),
        "transit waits delegate to the same NPC parking policy");
    assert.ok(/const options = \{range:0, maxRooms:1/.test(move),
        "parking paths must remain inside the current room");
    assert.ok(/for \(const wantedDepth of \[2,3,4\]\)/.test(move)
        && /d !== wantedDepth/.test(move),
        "parking candidates must be at least two tiles inside the safe room");
    assert.ok(/lanes\.has\(tx \* 50 \+ ty\)/.test(move)
        && /structures\.some\(s => s\.structureType === STRUCTURE_ROAD\)/.test(move),
        "both cached traffic lanes and road structures are excluded from ordinary parking");
}

// ⑤ Intentional NPC parking must not accumulate congestion deaths or pause the mine.
{
    const loop = strat.indexOf("for (const {flag, rank, retreat:outerRetreat");
    const parkingSkip = strat.indexOf("if (outerRetreat) continue;", loop);
    const stuckCounter = strat.indexOf("let stuckCnt = 0;", loop);
    assert.ok(loop >= 0 && parkingSkip > loop && stuckCounter > parkingSkip,
        "an active raid exits the civilian/congestion loop before stationary waiters are counted");
    assert.ok(/if \(StationSources\.outerRetreatState\?\.\(raidWait\)\?\.npc\) \{\s*delete c\.memory\.outerStuck;\s*return;/.test(strat),
        "a marked NPC parking creep clears stale stuck state instead of being suicided");
}

// ⑥ Spawn gates cover direct helper callers too, including the high-priority reserver path.
{
    for (const name of ["trySpawnOuterHarKeeper", "trySpawnOuterMineralKeeper"]) {
        const body = method(code, name);
        assert.ok(/pro\.outerRetreatCheck\?\.\(roomName\)/.test(body),
            `${name} must not depend solely on its strategy caller for the raid latch`);
    }
    assert.ok(/if \(targetName!==spawnRoom\.name && pro\.outerRetreatCheck\?\.\(targetName\)\) return;/.test(code),
        "outer energy carrier replacement must stop at the persistent raid latch");
    const reserver = method(code, "trySpawnReservers");
    assert.ok(/if \(pro\.outerRetreatCheck && pro\.outerRetreatCheck\(targetRoomName\)\) continue;/.test(reserver),
        "the priority reserver path must remain gated during an NPC TTL latch");
}

// ⑦ Combat boundaries stay intact: NPC groups cannot leak into legacy dispatch,
// and a non-NPC threat is never granted the NPC-only victory/expiry shortcut.
assert.ok(code.includes("if (harRoom ? pro.outerInvaderCount(harRoom) > 0 : retreat?.npc || retreat?.count >= 2) return null;"),
    "active visible or remembered NPC raids must bypass legacy dispatch");
assert.ok(!code.includes("trySpawnOuterInvaderDuo(targetName, spawnRoom, state)"),
    "legacy dispatch must not restart the former duo operation");
assert.ok(/if \(lairs\) return Math\.max\(1, Math\.min\(4, Math\.ceil\(lairs \/ 2\)\)\);\s*\n\s*return 1;/.test(code),
    "Source Keeper defense quotas remain independent of the NPC raid latch");

// ⑧ 有视野、零 Invader、我方爬就在房里 = 亲自确认清场（用户 2026-12-06 E54S21）：
//    operation 以非胜利结果（target-now-kites）结束后，NPC 闩锁不得挂到自然死亡时间。
{
    const check = method(code, "outerRetreatCheck");
    const ctx = {
        Game: {time: 5000, rooms: {}},
        Memory: {rooms: {E54S21: {
            outerRetreat: {npc: true, count: 1, threatCount: 0, lastSeen: 4900, tick: 4900, expireAt: 9000},
            outerInvaderSeen: {n: 0, t: 4900, expireAt: 9000},
        }}},
        STRUCTURE_INVADER_CORE: "invaderCore",
    };
    vm.runInNewContext(`var pro = {${check}};`, ctx);
    const room = {name: "E54S21", find: () => [], getHostileCreeps: () => []};
    ctx.Game.rooms.E54S21 = room;
    ctx.pro.outerInvaderCount = () => 0;
    ctx.pro.outerInvaderThreatCount = () => 0;
    ctx.pro.outerRetreatState = name => (ctx.Memory.rooms[name] || {}).outerRetreat || null;
    ctx.pro.markOuterInvaderCleared = (mem, at) => { mem.outerInvaderClearedAt = at; };
    ctx.pro.defenseHostileStructures = () => [];
    let allies = [];
    ctx.pro.defenseAllies = () => allies;
    assert.ok(ctx.pro.outerRetreatCheck(room), "无我方爬时仍保守保留闩锁");
    allies = [{spawning: false}];
    assert.equal(ctx.pro.outerRetreatCheck(room), null, "亲眼确认清场 ⇒ 立刻解闩锁");
    assert.equal(ctx.Memory.rooms.E54S21.outerRetreat, undefined, "NPC 闩锁已删除");
    assert.equal(ctx.Memory.rooms.E54S21.outerInvaderClearedAt, 4900,
        "按最后目击时刻标记已清，不会误清更新的威胁");
}

console.log("outer retreat policy checks passed (NPC TTL, victory, parking, and PvP/SK fallback)");
