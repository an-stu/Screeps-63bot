/**
 * raL1 拆迁模式：目标房被别人 reserve / claim 时，优先拆建筑，但先算伤害。
 *
 * 用户 2026-12-03：目标房被 reserve/claim 后，建筑能拆的都拆，但算好塔和
 * 敌对爬的伤害，不要站桩被打死。
 *
 * 只在“目标房 = 旗所在房”且控制器属于别人（owner 或 reservation）时接管；
 * 自己房/无主房仍走原 raL1。
 *
 * 规则：
 *  · 目标优先级：塔 → spawn → storage/terminal → lab/factory/nuker/powerSpawn
 *    → extension/link/observer/extractor → container/road → wall/rampart。
 *  · 墙/rampart 只在没有更优先目标、且剩余寿命内拆得完时才打。
 *  · 每个候选攻击位先算“塔 + 射程内敌对爬”的原始伤害，按 TOUGH 减伤、
 *    再减自身每 tick 治疗，得到净掉血；净掉血 > 0 时要求拆完目标后仍留
 *    至少 800 血，否则不接战，优先撤往低火力出口。
 *  · 安全模式直接撤。
 */
const PRIORITY = Object.create(null);
PRIORITY[STRUCTURE_TOWER] = 0;
PRIORITY[STRUCTURE_SPAWN] = 1;
PRIORITY[STRUCTURE_STORAGE] = 2;
PRIORITY[STRUCTURE_TERMINAL] = 2;
PRIORITY[STRUCTURE_LAB] = 3;
PRIORITY[STRUCTURE_FACTORY] = 3;
PRIORITY[STRUCTURE_NUKER] = 3;
PRIORITY[STRUCTURE_POWER_SPAWN] = 3;
PRIORITY[STRUCTURE_EXTENSION] = 4;
PRIORITY[STRUCTURE_LINK] = 4;
PRIORITY[STRUCTURE_OBSERVER] = 4;
PRIORITY[STRUCTURE_EXTRACTOR] = 4;
PRIORITY[STRUCTURE_CONTAINER] = 5;
PRIORITY[STRUCTURE_ROAD] = 5;
PRIORITY[STRUCTURE_WALL] = 6;
PRIORITY[STRUCTURE_RAMPART] = 6;

const SAFE_MARGIN = 800;
const MIN_ENGAGE_HP = 2000;
const WALL_RESERVE = 400;

const range = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const {afterTough, power} = WarDamageCal;
const healPower = creep => power(creep).heal;
const attackPower = creep => power(creep).ranged + power(creep).melee;

function towerRawAt(creep, pos, towers) {
    let raw = 0;
    for (const tower of towers) {
        const distance = range(pos, tower.pos);
        if (tower.store?.[RESOURCE_ENERGY] >= 10) raw += WarDamageCal.calTowerDamage(distance, WarDamageCal.towerMultiplier(tower));
    }
    return raw;
}

function creepRawAt(creep, pos, hostiles) {
    let raw = 0;
    for (const hostile of hostiles) {
        const distance = range(pos, hostile.pos);
        if (distance > 3) continue;
        const p = power(hostile);
        raw += p.ranged + (distance <= 1 ? p.melee : 0);
    }
    return raw;
}

function pressure(creep, pos, towers, hostiles) {
    const raw = towerRawAt(creep, pos, towers) + creepRawAt(creep, pos, hostiles);
    return afterTough(creep, raw) - healPower(creep);
}

function foreignController(room) {
    const controller = room && room.controller;
    if (!controller || controller.my) return false;
    const owner = controller.owner && controller.owner.username
        || controller.reservation && controller.reservation.username;
    if (!owner || owner === WHO_AM_I) return false;
    if (owner === "Invader" || owner === "Source Keeper") return false;
    return true;
}

function hostileTowers(room) {
    return room.find(FIND_STRUCTURES, {filter: structure =>
        !structure.my && structure.structureType === STRUCTURE_TOWER
        && (structure.store ? (structure.store[RESOURCE_ENERGY] || 0) : 0) >= 10});
}

/** 可拆目标，按优先级/血量排序；拆不完的墙和高级血牛直接排除。 */
function feasibleTargets(creep, room) {
    const dps = attackPower(creep);
    if (dps <= 0) return [];
    const ttl = creep.ticksToLive || CREEP_LIFE_TIME;
    const structures = room.find(FIND_STRUCTURES, {filter: structure =>
        !structure.my && structure.hits > 0
        && structure.structureType !== STRUCTURE_CONTROLLER});
    const targets = [];
    const ramparts = new Map();
    for (const structure of structures) {
        // A structure under a hostile rampart cannot be hit until the rampart
        // falls. Target the rampart first, keeping the covered structure's
        // priority so a tower/spawn under it is not ignored.
        const cover = (structure.pos.lookFor && structure.pos.lookFor(LOOK_STRUCTURES) || [])
            .find(item => item.structureType === STRUCTURE_RAMPART && !item.my);
        const actual = cover || structure;
        const priority = PRIORITY[structure.structureType] ?? 5;
        let target = actual.structureType === STRUCTURE_RAMPART ? ramparts.get(actual.id) : null;
        if (target) {
            target.priority = Math.min(target.priority, priority);
            continue;
        }
        const travel = Math.max(1, range(creep.pos, actual.pos));
        const ticks = actual.hits / dps;
        // 墙/rampart 必须先保证寿命够，否则永远拆不完，不要站过去送。
        if (priority >= 6 && ticks > ttl - WALL_RESERVE) continue;
        if (ticks + travel + 50 > ttl) continue;
        target = {structure: actual, priority, travel, ticks};
        targets.push(target);
        if (actual.structureType === STRUCTURE_RAMPART) ramparts.set(actual.id, target);
    }
    targets.sort((a, b) => a.priority - b.priority
        || a.ticks - b.ticks
        || a.travel - b.travel);
    return targets;
}

function attackPositions(room, target, reach = 3) {
    const terrain = Game.map.getRoomTerrain(room.name);
    const positions = [];
    for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) {
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        if (distance < 1 || distance > reach) continue;
        const x = target.pos.x + dx;
        const y = target.pos.y + dy;
        if (x < 1 || x > 48 || y < 1 || y > 48) continue;
        if (terrain.get(x, y) === TERRAIN_MASK_WALL) continue;
        const pos = new RoomPosition(x, y, room.name);
        if (pos.lookFor?.(LOOK_STRUCTURES).some(s => s.structureType === STRUCTURE_RAMPART
            ? !s.my && !s.isPublic : OBSTACLE_OBJECT_TYPES.includes(s.structureType))) continue;
        positions.push(pos);
    }
    return positions;
}

function pickPosition(creep, target, room, towers, hostiles) {
    let best = null;
    const p = power(creep);
    for (const pos of attackPositions(room, target.structure, p.ranged ? 3 : 1)) {
        // HEAL and ATTACK are mutually exclusive. Budget no self-heal in melee.
        const net = pressure(creep, pos, towers, hostiles)
            + (p.melee && range(pos, target.structure.pos) <= 1 ? p.heal : 0);
        const travel = range(creep.pos, pos);
        const dps = p.ranged + (range(pos, target.structure.pos) <= 1 ? p.melee : 0);
        const totalTicks = travel + Math.ceil(target.structure.hits / dps);
        if (totalTicks > (creep.ticksToLive || CREEP_LIFE_TIME)) continue;
        const hpAfter = creep.hits - Math.max(0, net) * totalTicks;
        const safe = net <= 0
            ? true
            : creep.hits > MIN_ENGAGE_HP && hpAfter > SAFE_MARGIN;
        const score = (safe ? 0 : 1e6) + Math.max(0, net) * 100 + travel;
        if (!best || score < best.score) {
            best = {pos, net, travel, hpAfter, safe, score};
        }
    }
    return best;
}

function retreat(creep, room, towers) {
    // Hold outside the target room for a while: otherwise the ordinary raL1
    // movement would walk straight back into the tower room next tick and
    // ping-pong on the border under fire.
    creep.memory.siegeHold = Game.time + 100;
    const exits = room.find(FIND_EXIT);
    const hostiles = room.getHostileCreeps?.() || room.find(FIND_HOSTILE_CREEPS);
    let target, best = Infinity;
    for (const exit of exits) {
        const travel = Math.max(1, range(creep.pos, exit));
        const loss = Math.max(0, pressure(creep, exit, towers, hostiles));
        const cost = travel * (1 + loss);
        if (cost < best) { best = cost; target = exit; }
    }
    if (!target) target = new RoomPosition(25, 25, room.name);
    creep.moveTo(target, {reusePath: 5, maxRooms: 1});
    creep.heal(creep);
}

function tick(creep, flag) {
    if (!creep || !flag) return false;
    if (creep.room.name !== flag.pos.roomName) {
        // A held creep waits outside the target room instead of re-entering
        // tower range every tick. The hold expires so a later, safer window
        // (or reinforcements) can retry.
        if (creep.memory.siegeHold > Game.time) {
            creep.heal(creep);
            creep.moveTo(new RoomPosition(25, 25, creep.room.name), {reusePath: 10});
            return true;
        }
        return false;
    }
    const room = creep.room;
    if (!foreignController(room)) {
        delete creep.memory.siegeHold;
        return false;
    }
    const towers = hostileTowers(room);
    const hostiles = room.find(FIND_HOSTILE_CREEPS);
    if (room.controller && room.controller.safeMode) {
        retreat(creep, room, towers);
        return true;
    }
    // Once the battery is down, stop a breakable defender from shooting
    // through the rest of the demolition. Stay out of contact with melee.
    const p = power(creep);
    if (!towers.length && p.ranged) {
        const inRange = hostiles.filter(e => !e.spawning && e.owner?.username !== "lp136"
            && range(creep.pos, e.pos) <= 3 && !e.pos.coverRampart?.()
            && (power(e).ranged || power(e).melee || power(e).heal));
        const focus = inRange.map(e => ({e, score:WarDamageCal.volleyScore(e,p.ranged,hostiles)}))
            .filter(t => t.score > 0).sort((a,b) => b.score-a.score)[0];
        if (focus && pressure(creep, creep.pos, towers, hostiles) <= 0) {
            creep.rangedAttack(focus.e);
            if (p.heal) creep.heal(creep);
            const melee = inRange.filter(e => power(e).melee && range(creep.pos,e.pos) <= 2);
            if (melee.length) {
                const path = PathFinder.search(creep.pos, melee.map(e=>({pos:e.pos,range:2})),
                    {flee:true, maxRooms:1, maxOps:300}).path;
                if (path.length) creep.move(creep.pos.getDirectionTo(path[0]));
            }
            return true;
        }
    }
    const targets = feasibleTargets(creep, room);
    if (!targets.length) {
        // There are buildings, but none can be finished before the creep dies.
        // Withdraw from the room instead of charging a wall/bunker.
        const any = room.find(FIND_STRUCTURES, {filter: structure =>
            !structure.my && structure.hits > 0
            && structure.structureType !== STRUCTURE_CONTROLLER});
        if (any.length) {
            retreat(creep, room, towers);
            return true;
        }
        delete creep.memory.siegeHold;
        return false;
    }
    const target = targets[0];
    const pick = pickPosition(creep, target, room, towers, hostiles);
    if (!pick || !pick.safe) {
        retreat(creep, room, towers);
        return true;
    }
    const dist = range(creep.pos, target.structure.pos);
    if (p.ranged && dist <= 3) creep.rangedAttack(target.structure);
    else if (p.ranged) {
        const guard = hostiles.find(e => !e.spawning && e.owner?.username !== "lp136"
            && range(creep.pos,e.pos)<=3 && !e.pos.coverRampart?.());
        if (guard) creep.rangedAttack(guard);
    }
    if (p.melee && dist <= 1) creep.attack(target.structure);
    else if (p.heal) creep.heal(creep);
    if (!creep.pos.isEqualTo(pick.pos)) creep.moveTo(pick.pos, {range: 0, reusePath: 5});
    creep.memory.siege = {
        tick: Game.time, target: target.structure.id,
        type: target.structure.structureType, net: pick.net, safe: pick.safe,
    };
    delete creep.memory.siegeHold;
    return true;
}

const pro = {
    foreignController,
    healPower,
    attackPower,
    afterTough,
    towerRawAt,
    creepRawAt,
    pressure,
    feasibleTargets,
    pickPosition,
    retreat,
    tick,
    attackPositions,
};

global.RaL1Siege = pro;
