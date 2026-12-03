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
 *    至少 800 血，否则不接战，撤到塔射程外/出口。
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
const activeParts = (creep, type) => (creep.body || []).reduce(
    (n, part) => n + (part.type === type && part.hits > 0 ? 1 : 0), 0);
const boost = (part, action) => {
    const table = global.BOOSTS && BOOSTS[part.type] && BOOSTS[part.type][part.boost];
    return table && table[action] || 1;
};

function healPower(creep) {
    return (creep.body || []).reduce((sum, part) => sum
        + (part.type === HEAL && part.hits > 0 ? HEAL_POWER * boost(part, "heal") : 0), 0);
}

function attackPower(creep) {
    return (creep.body || []).reduce((sum, part) => {
        if (!(part.hits > 0)) return sum;
        if (part.type === RANGED_ATTACK) return sum + RANGED_ATTACK_POWER * boost(part, "rangedAttack");
        if (part.type === ATTACK) return sum + ATTACK_POWER * boost(part, "attack");
        return sum;
    }, 0);
}

/** 原始伤害按身体顺序过 TOUGH 减伤；与引擎的先行结算一致。 */
function afterTough(creep, raw) {
    let remaining = raw;
    let reduce = 0;
    for (const part of creep.body || []) {
        if (remaining <= 0) break;
        if (!(part.hits > 0)) continue;
        const ratio = part.type === TOUGH ? boost(part, "damage") : 1;
        const effective = part.hits / ratio;
        const used = Math.min(effective, remaining);
        reduce += used * (1 - ratio);
        remaining -= used;
    }
    return Math.max(0, raw - Math.round(reduce));
}

function towerRawAt(creep, pos, towers) {
    let raw = 0;
    for (const tower of towers) {
        const distance = range(pos, tower.pos);
        if (distance > 20) continue;
        if (!(tower.store && tower.store[RESOURCE_ENERGY] >= 10)) continue;
        raw += global.WarDamageCal ? WarDamageCal.calTowerDamage(distance)
            : (distance <= 5 ? 600 : 600 - (distance - 5) * 30);
    }
    return raw;
}

function creepRawAt(creep, pos, hostiles) {
    let raw = 0;
    for (const hostile of hostiles) {
        const distance = range(pos, hostile.pos);
        if (distance > 3) continue;
        for (const part of hostile.body || []) {
            if (!(part.hits > 0)) continue;
            if (part.type === RANGED_ATTACK) raw += RANGED_ATTACK_POWER * boost(part, "rangedAttack");
            else if (part.type === ATTACK && distance <= 1) raw += ATTACK_POWER * boost(part, "attack");
        }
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

function attackPositions(room, target) {
    const terrain = Game.map.getRoomTerrain(room.name);
    const positions = [];
    for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) {
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        if (distance < 1 || distance > 3) continue;
        const x = target.pos.x + dx;
        const y = target.pos.y + dy;
        if (x < 1 || x > 48 || y < 1 || y > 48) continue;
        if (terrain.get(x, y) === TERRAIN_MASK_WALL) continue;
        positions.push(new RoomPosition(x, y, room.name));
    }
    return positions;
}

function pickPosition(creep, target, room, towers, hostiles) {
    let best = null;
    for (const pos of attackPositions(room, target.structure)) {
        const net = pressure(creep, pos, towers, hostiles);
        const travel = range(creep.pos, pos);
        const totalTicks = Math.max(1, travel) + target.ticks;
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
    let target = exits.find(exit => towers.every(tower => range(tower.pos, exit) > 20))
        || exits[0];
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
    const targets = feasibleTargets(creep, room);
    if (!targets.length) {
        // There are buildings, but none can be finished before the creep dies.
        // Hold outside tower range instead of charging a wall/bunker.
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
    creep.heal(creep);
    if (creep.pos.isEqualTo(pick.pos)) {
        if (range(creep.pos, target.structure.pos) <= 3) creep.rangedAttack(target.structure);
    } else {
        creep.moveTo(pick.pos, {range: 0, reusePath: 5});
    }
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
