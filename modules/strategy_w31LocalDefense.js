// Only shard2/W31N51 may opt in to these two covered patrol sectors.
const HOME = "W31N51";
const ROLE = "w31Sentry";
const TASK = "holdW31Sentry";
const POSTS = [[36, 31], [31, 31]];
const PATROL_Y = 31;
const WEST_SECTOR_MAX_X = 33;
const PREPARE_LEAD = 500;
const PRESSURE_TTL = 1500;
const RAMPART_HP_FLOOR = 100000;
const T3 = {tough: "XGHO2", attack: "XUH2O", move: "XZHO2"};
const BOOST_RECIPE = {XGHO2: 150, XUH2O: 1050, XZHO2: 300};
const BODY_COST = 3350;
const body = () => Array(5).fill(TOUGH).concat(Array(35).fill(ATTACK), Array(10).fill(MOVE));
const range = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const taskOf = creep => creep.memory?.tasks?.find(t => t?.taskName === TASK);
const isSentry = creep => creep?.memory?.role === ROLE && !!taskOf(creep);
const fullyBoosted = creep => creep.body?.length === 50
    && creep.body.every(p => T3[p.type] !== undefined && p.boost === T3[p.type]);

function configured(room) {
    return Game.shard.name === "shard2" && room?.name === HOME && room.controller?.my
        && room.memory?.w31LocalDefense?.enabled === true;
}

function sentries(room) {
    return room._w31LocalSentries ??= room.creeps(ROLE, false).filter(isSentry);
}

function inZone(room, pos) {
    return pos?.roomName === room.name && StationDefense.inSafeZone(room, pos);
}

function walkableRampart(room, rampart) {
    const p = rampart.pos;
    return rampart.my && !rampart.isPublic && rampart.hits >= RAMPART_HP_FLOOR && inZone(room, p)
        && !room.lookForAt(LOOK_STRUCTURES, p.x, p.y)
            .some(s => s.structureType !== STRUCTURE_RAMPART && OBSTACLE_OBJECT_TYPES.includes(s.structureType));
}

function posts(room) {
    if (room._w31LocalPosts) return room._w31LocalPosts;
    const ramps = ramparts(room);
    const selected = POSTS.map(([x, y]) => ramps.find(s => s.pos.x === x && s.pos.y === y
        && walkableRampart(room, s)));
    // A broken post is not a reason to pursue. Fall behind the wall instead.
    for (let i = 0; i < selected.length; i++) {
        if (selected[i]) continue;
        const [x, y] = POSTS[i];
        selected[i] = ramps.filter(s => s.pos.y > y && !selected.includes(s) && walkableRampart(room, s))
            .sort((a, b) => range(a.pos, {x, y}) - range(b.pos, {x, y}) || a.id.localeCompare(b.id))[0];
    }
    return room._w31LocalPosts = selected.map(s => s?.pos);
}

function ramparts(room) {
    return room._w31LocalRamparts ??= room.getStructures().filter(s => s.structureType === STRUCTURE_RAMPART);
}

function rail(room) {
    // Owned cover that is both safe and legal to stand on, evaluated every tick.
    return room._w31LocalRail ??= new Set(ramparts(room)
        .filter(rampart => rampart.pos.y === PATROL_Y && walkableRampart(room, rampart))
        .map(rampart => rampart.pos.x));
}

function inSector(slot, x) {
    return slot === 0 ? x > WEST_SECTOR_MAX_X : slot === 1 && x <= WEST_SECTOR_MAX_X;
}

function onRail(room, slot, pos) {
    return pos.y === PATROL_Y && pos.roomName === HOME && inSector(slot, pos.x) && rail(room).has(pos.x);
}

function updatePressure(room, cfg) {
    const postsById = new Map();
    const footprint = POSTS.map(([x, y]) => [{x, y}]);
    for (const rampart of ramparts(room)) {
        if (!rampart.my || rampart.pos.y !== PATROL_Y || !inZone(room, rampart.pos)) continue;
        const slot = inSector(0, rampart.pos.x) ? 0 : 1;
        postsById.set(rampart.id, slot);
        footprint[slot].push(rampart.pos);
    }
    const pressed = new Set();
    if (typeof EVENT_ATTACK !== "undefined") {
        for (const event of room.getEventLog?.() || []) {
            if (event.event !== EVENT_ATTACK || !(event.data?.damage > 0)) continue;
            const slot = postsById.get(event.data.targetId);
            if (slot !== undefined) pressed.add(slot);
        }
    }
    // Pressure includes a breaker close enough to hit the sector even before
    // the damage event is visible or when the structure just disappeared.
    for (const enemy of room.getHostileCreeps()) {
        const radius = enemy.getActiveBodyparts(RANGED_ATTACK) > 0 ? 3
            : enemy.getActiveBodyparts(ATTACK) > 0 || enemy.getActiveBodyparts(WORK) > 0 ? 1 : 0;
        if (!radius) continue;
        footprint.forEach((tiles, slot) => {
            if (tiles.some(pos => range(pos, enemy.pos) <= radius)) pressed.add(slot);
        });
    }
    if (pressed.size) {
        const pressure = cfg.pressure ??= {};
        for (const slot of pressed) pressure[slot] = Game.time;
    }
}

function reachableRail(room, creep, slot) {
    const xs = [creep.pos.x];
    for (const dir of [-1, 1]) {
        for (let x = creep.pos.x + dir; inSector(slot, x) && rail(room).has(x); x += dir) {
            // A stationary occupant, including a second sentry, is a real gap
            // for this tick. Do not push it or route around it off the wall.
            if (room.lookForAt(LOOK_CREEPS, x, PATROL_Y).length
                || room.lookForAt(LOOK_POWER_CREEPS, x, PATROL_Y).length) break;
            xs.push(x);
        }
    }
    return xs;
}

function interceptX(creep, reachable, hostiles) {
    let best;
    for (const target of hostiles) {
        if (Math.abs(target.pos.y - PATROL_Y) > 1) continue;
        const work = target.getActiveBodyparts(WORK);
        const priority = work > 0 ? 3 : target.getActiveBodyparts(ATTACK) > 0 ? 2
            : target.getActiveBodyparts(RANGED_ATTACK) > 0 ? 1 : 0;
        if (!priority) continue;
        for (const x of reachable) {
            if (Math.abs(x - target.pos.x) > 1) continue;
            const steps = Math.abs(x - creep.pos.x);
            if (!best || priority > best.priority || priority === best.priority
                && (steps < best.steps || steps === best.steps && target.hits < best.hits))
                best = {x, priority, steps, hits: target.hits};
        }
    }
    return best?.x;
}

function stepAlongRail(creep, x) {
    if (x === undefined || x === creep.pos.x || creep.fatigue > 0) return;
    creep.move(x < creep.pos.x ? LEFT : RIGHT);
}

function holdTile(creep, post, targetRange) {
    const room = creep.room;
    if (range(creep.pos, post) <= targetRange) {
        if (creep.memory.dontPullMe !== true) creep.memory.dontPullMe = true;
        return;
    }
    if (creep.memory.dontPullMe) creep.memory.dontPullMe = false;
    // Use a fenced native path; a cached route before a breach is not safe.
    const move = creep.originMoveTo || creep.moveTo;
    const options = {range: targetRange, reusePath: 0, maxRooms: 1};
    if (inZone(room, creep.pos)) options.costCallback = (name, matrix) => {
        if (name !== HOME) return matrix;
        const zone = StationDefense.specialConfig(room)?.safeZone;
        if (!zone) return matrix;
        for (let y = 0; y < 50; y++) for (let x = 0; x < 50; x++) {
            if (x < zone.minX || x > zone.maxX || y < zone.minY || y > zone.maxY) matrix.set(x, y, 255);
        }
        return matrix;
    };
    move.call(creep, post, options);
}

function readyOnCover(creep, room, slot, post) {
    return !creep.spawning && fullyBoosted(creep) && inZone(room, creep.pos)
        && (onRail(room, slot, creep.pos) || post && range(creep.pos, post) === 0);
}

const api = {
    isSentry,
    exec() {
        if (Game.shard.name !== "shard2") return;
        const room = Game.rooms[HOME];
        if (!configured(room) || (room.controller.safeMode || 0) > PREPARE_LEAD
            || StationDefense.nukeEvacActive(room)) return;
        const cfg = room.memory.w31LocalDefense;
        const preparing = room.controller.safeMode > 0;
        if (!preparing) updatePressure(room, cfg);
        const occupied = new Set(sentries(room).map(c => taskOf(c).slot));
        const roster = cfg.roster ||= {};
        for (let slot = 0; slot < POSTS.length; slot++) {
            if (!preparing && Game.time - (cfg.pressure?.[slot] ?? -Infinity) > PRESSURE_TTL) continue;
            const queued = roster[slot];
            if (occupied.has(slot) || (queued && (Game.creeps[queued.name]?.spawning || Game.time === queued.tick))) continue;
            const free = room.spawn?.some(s => !s.spawning && !room.spawnedMap?.[s.id] && s.isActive());
            if (!free || (room.currentEnergyAvailable ?? room.energyAvailable) < BODY_COST) break;
            if (!StationLab.boostAble(room, BOOST_RECIPE)) { cfg.blocked = "boost stock or labs"; break; }
            const tasks = [UtilsTask.taskData(TASK, undefined, {slot}),
                ...StationLab.generatorBoostResTask({...BOOST_RECIPE}, room)];
            if (tasks.length < 2) { cfg.blocked = "no boost task"; break; }
            const beforeFailure = room.spawnFailure;
            const name = StationHive.trySpawn(room, HOME, body(), ROLE, tasks);
            if (!name) {
                room.spawnFailure = beforeFailure; // do not starve ordinary room spawns
                cfg.blocked = "spawn rejected";
                break;
            }
            roster[slot] = {name, tick: Game.time};
            delete cfg.blocked;
        }
    },
    damageOn(room, target) {
        if (!configured(room) || room.controller.safeMode || !target?.pos
            || (target.pos.roomName && target.pos.roomName !== HOME)) return 0;
        const onDuty = posts(room);
        return sentries(room).reduce((sum, creep) => {
            const slot = taskOf(creep).slot;
            if (!readyOnCover(creep, room, slot, onDuty[slot]) || range(creep.pos, target.pos) > 1) return sum;
            return sum + creep.getActiveBodyparts(ATTACK) * ATTACK_POWER * 4;
        }, 0);
    },
    hold(creep, task) {
        const room = Game.rooms[HOME];
        if (!configured(room) || !fullyBoosted(creep) || (task?.slot !== 0 && task?.slot !== 1)) {
            creep.popTask().addTask(UtilsTask.taskData("recycleCreep"));
            return;
        }
        const core = new RoomPosition(39, 36, HOME);
        if (creep.room.name !== HOME) {
            creep.moveTo(core, {range: 2, maxRooms: 3});
            return;
        }
        const slot = task.slot, post = posts(room)[slot];
        if (!readyOnCover(creep, room, slot, post)) {
            holdTile(creep, post || core, post ? 0 : 2);
            return;
        }
        if (creep.memory.dontPullMe !== true) creep.memory.dontPullMe = true;
        const hostiles = room.controller.safeMode ? [] : room.getHostileCreeps();
        const adjacent = hostiles.filter(c => range(c.pos, creep.pos) <= 1);
        const focus = room._w31LocalSentryFocus;
        const quarry = adjacent.includes(focus) ? focus : adjacent.sort((a, b) =>
            b.getActiveBodyparts(WORK) - a.getActiveBodyparts(WORK) || a.hits - b.hits)[0];
        if (quarry) {
            creep.attack(quarry); // current position, not the movement intent
            return;
        }
        if (!onRail(room, slot, creep.pos)) return;
        const reachable = reachableRail(room, creep, slot);
        const goal = hostiles.length ? interceptX(creep, reachable, hostiles)
            : post?.y === PATROL_Y && reachable.includes(post.x) ? post.x : undefined;
        stepAlongRail(creep, goal);
    },
};

Creep.prototype.holdW31Sentry = function () { api.hold(this, this.lastTask()); };
global.W31LocalDefense = api;
