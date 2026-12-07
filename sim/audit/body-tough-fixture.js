// Direct body-vs-invader combat fixture for the TOUGH-filler comparison.
// One seeded defender (mine) fights a fixed seeded hostile squad; both sides
// are driven with the same intent policy as OuterInvaderDefense:
//   - melee: adjacent -> attack (ATTACK conflicts with HEAL), otherwise
//     self-heal when hurt and close in;
//   - ranged: self-heal + rangedAttack are independent, kite away from melee
//     threats at range <= 2, otherwise hold at range 3;
//   - hostiles: nearest player creep, healer heals the most hurt ally first.
// Combat, movement, fatigue, boosts and body-part destruction are the real
// simulator engine. The scenario only seeds adult creeps and random geometry.
//
// Memory in:  __bodyCombat = {room, defender, ticks, enemyCount}
// Memory out: __bodyCombatResult = {win, reason, clearTick, hits, hitsMax,
//                                  lowestHits, enemyLeft, enemyStart}

const bcCfg = () => (Memory.__bodyCombat || {});
const bcState = () => (Memory.__bodyCombatState || (Memory.__bodyCombatState = {
    focus: null,
    lowest: null,
    firstHitTick: null,
}));

function bcFinish(data) {
    if (Memory.__bodyCombatResult) return true;
    const cfg = bcCfg();
    const state = bcState();
    const defender = Game.creeps[cfg.defender];
    Memory.__bodyCombatResult = Object.assign({
        tick: Game.time,
        bodyParts: (defender && defender.body ? defender.body.length : cfg.bodyParts) || null,
        cost: cfg.cost || null,
        lowestHits: state.lowest,
        firstHitTick: state.firstHitTick,
        enemyStart: cfg.enemyCount,
    }, data);
    return true;
}

function bcRange(a, b) {
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

function bcActive(creep, part) {
    try { return creep.getActiveBodyparts(part); } catch (e) { return 0; }
}

function bcThreat(creep) {
    return bcActive(creep, RANGED_ATTACK) + bcActive(creep, ATTACK);
}

// The shim enforces player ownership for moveTo/attack/rangedAttack/heal/
// rangedHeal intent submission on hostile creeps; toggle `my` only around the
// call (engine resolution is identical to production combat).
function bcAsMine(enemy, fn) {
    const before = enemy.my;
    try {
        enemy.my = true;
        return fn();
    } finally {
        try { enemy.my = before; } catch (e) { /* ignore */ }
    }
}

// Official invader AI steps one tile straight at its target (diagonals first),
// not A*: this avoids two pathfinding creeps orbiting each other forever.
function bcStepToward(enemy, target) {
    const dx = Math.sign(target.pos.x - enemy.pos.x);
    const dy = Math.sign(target.pos.y - enemy.pos.y);
    if (!dx && !dy) return false;
    const dir = dx > 0 ? (dy > 0 ? 4 : dy < 0 ? 2 : 3)
        : dx < 0 ? (dy > 0 ? 6 : dy < 0 ? 8 : 7)
        : (dy > 0 ? 5 : 1);
    const result = bcAsMine(enemy, () => enemy.move(dir));
    bcState().enemyStep = [enemy.name, dir, result];
    return result === OK;
}

function bcPickTarget(creep, enemies) {
    const state = bcState();
    const live = state.focus && enemies.find(e => String(e.id) === String(state.focus));
    if (live && bcRange(creep.pos, live.pos) <= 3) return live;
    const ranked = enemies.slice().sort((a, b) =>
        bcRange(creep.pos, a.pos) - bcRange(creep.pos, b.pos)
        || bcThreat(b) - bcThreat(a)
        || String(a.id).localeCompare(String(b.id)));
    state.focus = ranked[0] ? ranked[0].id : null;
    return ranked[0];
}

// One-step kite: prefer the neighbouring tile farthest from the closest melee
// threat, then closest to the current ranged target. Walkable interior only.
function bcRetreat(creep, melee, target) {
    let best = null;
    for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
            if (!dx && !dy) continue;
            const x = creep.pos.x + dx;
            const y = creep.pos.y + dy;
            if (x < 1 || x > 48 || y < 1 || y > 48) continue;
            let walkable = true;
            try {
                const pos = new RoomPosition(x, y, creep.room.name);
                walkable = typeof pos.walkable === "function" ? pos.walkable(true) : true;
            } catch (e) { /* keep optimistic */ }
            if (!walkable) continue;
            const threatDist = Math.min(...melee.map(e =>
                Math.max(Math.abs(x - e.pos.x), Math.abs(y - e.pos.y))));
            const targetDist = target ? Math.max(Math.abs(x - target.pos.x), Math.abs(y - target.pos.y)) : 0;
            if (!best || threatDist > best.threatDist
                || threatDist === best.threatDist && targetDist < best.targetDist) {
                best = {x, y, threatDist, targetDist};
            }
        }
    }
    if (!best) return false;
    const dir = best.x > creep.pos.x ? (best.y > creep.pos.y ? 4 : best.y < creep.pos.y ? 2 : 3)
        : best.x < creep.pos.x ? (best.y > creep.pos.y ? 6 : best.y < creep.pos.y ? 8 : 7)
        : (best.y > creep.pos.y ? 5 : 1);
    return creep.move(dir) === OK;
}

function bcTrackStall(dist) {
    const state = bcState();
    if (state.stallDist === dist) state.stallTicks = (state.stallTicks || 0) + 1;
    else { state.stallDist = dist; state.stallTicks = 0; }
    return state.stallTicks;
}

// Two creeps that both pick the shared middle tile can deadlock in the
// movement arbiter. Break symmetry with a diagonal step so the approach still
// reaches an attack tile.
function bcStallStep(creep, target) {
    const dx = Math.sign(target.pos.x - creep.pos.x);
    const dy = Math.sign(target.pos.y - creep.pos.y);
    const parity = (creep.pos.x + creep.pos.y + Game.time) % 2;
    let dir;
    if (dx && dy) dir = dx > 0 ? (dy > 0 ? 4 : 2) : (dy > 0 ? 6 : 8);
    else if (dx) dir = parity ? (dx > 0 ? 2 : 8) : (dx > 0 ? 4 : 6);
    else dir = parity ? (dy > 0 ? 6 : 8) : (dy > 0 ? 4 : 2);
    return creep.move(dir) === OK;
}

function bcDefenderAct(creep, enemies) {
    const target = bcPickTarget(creep, enemies);
    if (!target) return;
    const melee = bcActive(creep, ATTACK);
    const ranged = bcActive(creep, RANGED_ATTACK);
    const heal = bcActive(creep, HEAL);
    const dist = bcRange(creep.pos, target.pos);
    if (melee > 0) {
        const adjacent = enemies.find(e => bcRange(creep.pos, e.pos) === 1);
        if (adjacent) {
            bcState().stallDist = null;
            creep.attack(adjacent);
            return; // ATTACK conflicts with HEAL: do not submit heal here.
        }
        if (heal > 0 && creep.hits < creep.hitsMax) creep.heal(creep);
        if (bcTrackStall(dist) >= 6) bcStallStep(creep, target);
        else creep.moveTo(target, {range: 1, maxRooms: 1, reusePath: 4});
        return;
    }
    if (ranged <= 0) return;
    if (heal > 0 && creep.hits < creep.hitsMax) creep.heal(creep); // independent of rangedAttack
    if (dist <= 3) { bcState().stallDist = null; creep.rangedAttack(target); }
    const meleeThreats = enemies.filter(e => bcActive(e, ATTACK) > 0)
        .sort((a, b) => bcRange(creep.pos, a.pos) - bcRange(creep.pos, b.pos));
    if (meleeThreats.length && bcRange(creep.pos, meleeThreats[0].pos) <= 2) {
        if (bcRetreat(creep, meleeThreats, target)) return;
    }
    if (dist > 3) {
        if (bcTrackStall(dist) >= 6) bcStallStep(creep, target);
        else creep.moveTo(target, {range: 3, maxRooms: 1, reusePath: 4});
    }
}

function bcHostileAct(enemies, defender) {
    for (const enemy of enemies) {
        const heal = bcActive(enemy, HEAL);
        if (heal > 0) {
            const hurt = enemies.filter(a => a.hits < a.hitsMax)
                .sort((a, b) => (a.hits / a.hitsMax) - (b.hits / b.hitsMax)
                    || bcRange(enemy.pos, a.pos) - bcRange(enemy.pos, b.pos))[0];
            if (hurt) {
                const dist = bcRange(enemy.pos, hurt.pos);
                if (dist <= 1) { bcAsMine(enemy, () => enemy.heal(hurt)); continue; }
                if (dist <= 3) { bcAsMine(enemy, () => enemy.rangedHeal(hurt)); continue; }
                bcStepToward(enemy, hurt);
                continue;
            }
            const mate = enemies.filter(a => a !== enemy && bcActive(a, ATTACK) + bcActive(a, RANGED_ATTACK) > 0)
                .sort((a, b) => bcRange(enemy.pos, a.pos) - bcRange(enemy.pos, b.pos))[0];
            if (mate && bcRange(enemy.pos, mate.pos) > 2) {
                bcStepToward(enemy, mate);
            }
            continue;
        }
        const dist = bcRange(enemy.pos, defender.pos);
        const melee = bcActive(enemy, ATTACK);
        const ranged = bcActive(enemy, RANGED_ATTACK);
        if (melee > 0 && dist <= 1) bcAsMine(enemy, () => enemy.attack(defender));
        if (ranged > 0 && dist <= 3) bcAsMine(enemy, () => enemy.rangedAttack(defender));
        const stand = melee > 0 ? 1 : 3;
        if (dist > stand) bcStepToward(enemy, defender);
    }
}

function bcTrace(defender, enemies) {
    const trace = Memory.__bodyCombatTrace || (Memory.__bodyCombatTrace = []);
    trace.push({
        t: Game.time,
        d: defender ? [defender.pos.x, defender.pos.y, defender.hits,
            defender.body.filter(p => p.hits > 0).length,
            defender.fatigue || 0,
            bcActive(defender, "move"), bcActive(defender, "attack"),
            bcActive(defender, "ranged_attack"), bcActive(defender, "heal")] : null,
        e: enemies.map(e => [e.name, e.pos.x, e.pos.y, e.hits,
            e.body.filter(p => p.hits > 0).length, e.fatigue || 0]),
        focus: bcState().focus,
        dm: bcState().defMove ?? null,
        em: bcState().enemyStep ?? null,
    });
    if (trace.length > 700) trace.shift();
}

module.exports.loop = function () {
    const cfg = bcCfg();
    if (!cfg.room || Memory.__bodyCombatResult) return;
    const room = Game.rooms[cfg.room];
    if (!room) return;
    const state = bcState();
    const defender = Game.creeps[cfg.defender];
    if (state.lowest === null && defender) state.lowest = defender.hits;
    if (defender && state.lowest !== null) {
        state.lowest = Math.min(state.lowest, defender.hits);
        if (state.firstHitTick === null && defender.hits < defender.hitsMax) state.firstHitTick = Game.time;
    }
    const enemies = room.find(FIND_HOSTILE_CREEPS);
    if (!defender) {
        bcFinish({win: false, reason: "defender-dead", clearTick: null,
            hits: 0, hitsMax: cfg.hitsMax || null, enemyLeft: enemies.length});
        return;
    }
    if (enemies.length === 0) {
        bcFinish({win: true, reason: "clear", clearTick: Game.time,
            hits: defender.hits, hitsMax: defender.hitsMax, enemyLeft: 0});
        return;
    }
    if (Game.time >= cfg.ticks - 1) {
        bcTrace(defender, enemies);
        bcFinish({win: false, reason: "timeout", clearTick: null,
            hits: defender.hits, hitsMax: defender.hitsMax, enemyLeft: enemies.length});
        return;
    }
    if (Game.time % 10 === 0) bcTrace(defender, enemies);
}

module.exports.loop = function () {
    const cfg = bcCfg();
    if (!cfg.room || Memory.__bodyCombatResult) return;
    const room = Game.rooms[cfg.room];
    if (!room) return;
    const state = bcState();
    const defender = Game.creeps[cfg.defender];
    if (state.lowest === null && defender) state.lowest = defender.hits;
    if (defender && state.lowest !== null) {
        state.lowest = Math.min(state.lowest, defender.hits);
        if (state.firstHitTick === null && defender.hits < defender.hitsMax) state.firstHitTick = Game.time;
    }
    const enemies = room.find(FIND_HOSTILE_CREEPS);
    if (!defender) {
        bcFinish({win: false, reason: "defender-dead", clearTick: null,
            hits: 0, hitsMax: cfg.hitsMax || null, enemyLeft: enemies.length});
        return;
    }
    if (enemies.length === 0) {
        bcFinish({win: true, reason: "clear", clearTick: Game.time,
            hits: defender.hits, hitsMax: defender.hitsMax, enemyLeft: 0});
        return;
    }
    if (Game.time >= cfg.ticks - 1) {
        bcTrace(defender, enemies);
        bcFinish({win: false, reason: "timeout", clearTick: null,
            hits: defender.hits, hitsMax: defender.hitsMax, enemyLeft: enemies.length});
        return;
    }
    bcTrace(defender, enemies);
    bcHostileAct(enemies, defender);
    bcDefenderAct(defender, enemies);
};
