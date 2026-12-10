// Opt-in owner-room defense. The complete layout comes from room Memory.
const ROLE = "meleeSentry";
const TASK = "holdMeleeSentry";
// Front-row TOUGH is for burst protection; owned Ramparts and tower heals do the sustaining.
const PARTS = {tough: [3, "XGHO2"], attack: [37, "XUH2O"], move: [10, "XZHO2"]};
const BOOSTS_NEEDED = Object.fromEntries(Object.values(PARTS).map(([n, mineral]) => [mineral, n * 30]));
const BODY_COST = Object.entries(PARTS).reduce((sum, [part, [count]]) => sum + count * BODYPART_COST[part], 0);
const EXPOSED_STEP_COST = 12;
const body = () => Array(PARTS.tough[0]).fill(TOUGH)
    .concat(Array(PARTS.attack[0]).fill(ATTACK), Array(PARTS.move[0]).fill(MOVE));
const range = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const cell = (x, y) => x + y * 50;
const keyOf = p => cell(p.x, p.y);
const assignment = creep => creep?.memory?.tasks?.find(t => t?.taskName === TASK);
const isSentry = creep => creep?.memory?.role === ROLE && !!assignment(creep);
const fullyBoosted = creep => creep.body?.length === 50
    && creep.body.every(p => Object.hasOwn(PARTS, p.type) && p.boost === PARTS[p.type][1]);
const between = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;
const inside = (z, x, y) => x >= z.minX && x <= z.maxX && y >= z.minY && y <= z.maxY;
const inZone = (plan, p) => p?.roomName === plan.roomName && inside(plan.zone, p.x, p.y);
const ownValue = (store, key) => store && Object.hasOwn(store, key) ? store[key] : undefined;
function state(cfg, key) {
    const value = cfg[key];
    return value && typeof value === "object" && !Array.isArray(value) ? value : (cfg[key] = {});
}

function validate(room, cfg) {
    const z = cfg.safeZone;
    if (!z || !between(z.minX, 1, 48) || !between(z.maxX, z.minX, 48)
        || !between(z.minY, 1, 48) || !between(z.maxY, z.minY, 48)) return null;
    const point = pair => Array.isArray(pair) && pair.length === 2
        && between(pair[0], z.minX, z.maxX) && between(pair[1], z.minY, z.maxY)
        ? new RoomPosition(pair[0], pair[1], room.name) : null;
    const retreat = point(cfg.retreat);
    if (!retreat || !cfg.sectors || typeof cfg.sectors !== "object" || Array.isArray(cfg.sectors)) return null;
    const sectors = new Map(), ownedTiles = new Map();
    for (const [id, spec] of Object.entries(cfg.sectors)) {
        if (!/^[a-zA-Z0-9][\w-]{0,31}$/.test(id) || ["constructor", "prototype"].includes(id)) return null;
        const post = point(spec?.post);
        const fallback = spec?.fallback === undefined ? undefined : point(spec.fallback);
        if (!post || fallback === null || (spec.tiles !== undefined && !Array.isArray(spec.tiles))) return null;
        const tiles = new Map();
        const add = p => {
            if (!p) return false;
            const key = keyOf(p);
            if (ownedTiles.has(key) && ownedTiles.get(key) !== id) return false;
            ownedTiles.set(key, id);
            tiles.set(key, p);
            return true;
        };
        if (!add(post) || (fallback && !add(fallback)) || (spec.tiles || []).some(tile => !add(point(tile))))
            return null;
        sectors.set(id, {id, post, fallback, tiles});
    }
    if (!sectors.size) return null;
    const settings = {prepareLead: 500, pressureTtl: 1500, minRampartHits: 100000};
    for (const key in settings) {
        if (cfg[key] === undefined) continue;
        if (!Number.isInteger(cfg[key]) || cfg[key] < (key === "minRampartHits" ? 1 : 0)) return null;
        settings[key] = cfg[key];
    }
    return {roomName: room.name, cfg, zone: z, retreat, sectors, ownedTiles, ...settings};
}

function planFor(room) {
    if (!room?.controller?.my || room.memory?.meleeDefense?.enabled !== true) return null;
    if (room._meleeDefensePlan === undefined)
        room._meleeDefensePlan = validate(room, room.memory.meleeDefense);
    return room._meleeDefensePlan;
}

function sentries(room) {
    return room._meleeDefenseSentries ??= room.creeps(ROLE, false).filter(c =>
        isSentry(c) && assignment(c).roomName === room.name);
}

function walls(room, plan) {
    return room._meleeDefenseWalls ??= room.getStructures().filter(s => s.structureType === STRUCTURE_RAMPART
        && s.my && plan.ownedTiles.has(keyOf(s.pos)) && inZone(plan, s.pos));
}

function usableCover(room, plan) {
    if (room._meleeDefenseCover) return room._meleeDefenseCover;
    const positions = new Map();
    for (const r of walls(room, plan)) {
        if (r.isPublic || r.hits < plan.minRampartHits) continue;
        const p = r.pos;
        if (room.lookForAt(LOOK_STRUCTURES, p.x, p.y).some(s => s.structureType !== STRUCTURE_RAMPART
            && OBSTACLE_OBJECT_TYPES.includes(s.structureType))) continue;
        positions.set(keyOf(p), p);
    }
    return room._meleeDefenseCover = positions;
}

function threatRanges(room) {
    if (room.controller.safeMode) return [];
    return room._meleeDefenseThreatRanges ??= room.getHostileCreeps().flatMap(enemy => {
        if (enemy.spawning) return [];
        const reach = enemy.getActiveBodyparts(RANGED_ATTACK) > 0 ? 3
            : enemy.getActiveBodyparts(ATTACK) > 0 ? 1 : 0;
        return reach ? [{pos: enemy.pos, reach}] : [];
    });
}

function shieldTiles(room, plan) {
    return room._meleeDefenseShieldTiles ??= new Set(room.getStructures()
        .filter(s => s.structureType === STRUCTURE_RAMPART && s.my && !s.isPublic && s.hits >= plan.minRampartHits)
        .map(s => keyOf(s.pos)));
}

function pressure(room, plan) {
    const pressed = new Set();
    if (typeof EVENT_ATTACK !== "undefined") {
        const attacked = new Set((room.getEventLog?.() || [])
            .filter(e => e.event === EVENT_ATTACK && e.data?.damage > 0).map(e => e.data.targetId));
        if (attacked.size) for (const wall of walls(room, plan)) {
            if (attacked.has(wall.id)) pressed.add(plan.ownedTiles.get(keyOf(wall.pos)));
        }
    }
    // Attack range on the planned tiles also counts when the wall just fell
    // and the old target ID can no longer be resolved.
    for (const enemy of room.getHostileCreeps()) {
        const reach = enemy.getActiveBodyparts(RANGED_ATTACK) > 0 ? 3
            : enemy.getActiveBodyparts(ATTACK) > 0 || enemy.getActiveBodyparts(WORK) > 0 ? 1 : 0;
        if (!reach) continue;
        for (const sector of plan.sectors.values()) {
            if (pressed.has(sector.id)) continue;
            for (const p of sector.tiles.values()) {
                if (range(p, enemy.pos) <= reach) { pressed.add(sector.id); break; }
            }
        }
    }
    if (pressed.size) {
        const history = state(plan.cfg, "pressure");
        for (const id of pressed) history[id] = Game.time;
    }
}

function currentCover(plan, sector, cover, pos) {
    return inZone(plan, pos) && sector.tiles.has(keyOf(pos)) && cover.has(keyOf(pos));
}

function regroup(creep, plan, dest, goalRange) {
    if (inZone(plan, creep.pos) && range(creep.pos, dest) <= goalRange) {
        if (!creep.memory.dontPullMe) creep.memory.dontPullMe = true;
        return;
    }
    if (creep.memory.dontPullMe) creep.memory.dontPullMe = false;
    const move = creep.originMoveTo || creep.moveTo;
    const options = {range: goalRange, reusePath: 0, maxRooms: 1};
    const stayInZone = inZone(plan, creep.pos);
    const threats = threatRanges(creep.room);
    if (stayInZone || threats.length) options.costCallback = (name, matrix) => {
        if (name !== plan.roomName) return matrix;
        if (stayInZone) for (let y = 0; y < 50; y++) for (let x = 0; x < 50; x++) {
            if (!inside(plan.zone, x, y)) matrix.set(x, y, 255);
        }
        if (threats.length) {
            const shield = shieldTiles(creep.room, plan);
            const terrain = creep.room.getTerrain();
            for (const {pos, reach} of threats) {
                for (let y = Math.max(0, pos.y-reach); y <= Math.min(49, pos.y+reach); y++) {
                    for (let x = Math.max(0, pos.x-reach); x <= Math.min(49, pos.x+reach); x++) {
                        const cost = matrix.get(x, y), ground = terrain.get(x, y);
                        if (cost === 255 || (ground & TERRAIN_MASK_WALL) || shield.has(cell(x, y))) continue;
                        // Prefer a covered detour; keep a path available if the only
                        // entrance is exposed and the towers can support the approach.
                        matrix.set(x, y, Math.min(254, (cost || (ground & TERRAIN_MASK_SWAMP ? 10 : 2)) + EXPOSED_STEP_COST));
                    }
                }
            }
        }
        return matrix;
    };
    move.call(creep, dest, options);
}

function reachable(creep, sector, cover) {
    const queue = [{pos: creep.pos, step: null, steps: 0}], seen = new Set([keyOf(creep.pos)]);
    for (let i = 0; i < queue.length; i++) {
        const {pos, step, steps} = queue[i];
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
            if (!dx && !dy) continue;
            const x = pos.x + dx, y = pos.y + dy, key = cell(x, y);
            if (seen.has(key) || !sector.tiles.has(key) || !cover.has(key)) continue;
            seen.add(key);
            if (creep.room.lookForAt(LOOK_CREEPS, x, y).length
                || creep.room.lookForAt(LOOK_POWER_CREEPS, x, y).length) continue;
            const target = cover.get(key);
            queue.push({pos: target, step: step || target, steps: steps + 1});
        }
    }
    return queue;
}

function intercept(options, hostiles) {
    let best;
    for (const enemy of hostiles) {
        const priority = enemy.getActiveBodyparts(WORK) > 0 ? 3
            : enemy.getActiveBodyparts(ATTACK) > 0 ? 2 : enemy.getActiveBodyparts(RANGED_ATTACK) > 0 ? 1 : 0;
        if (!priority) continue;
        const contact = options.find(option => range(option.pos, enemy.pos) <= 1);
        if (contact && (!best || priority > best.priority || priority === best.priority
            && (contact.steps < best.steps || contact.steps === best.steps && enemy.hits < best.hits)))
            best = {priority, steps: contact.steps, hits: enemy.hits, step: contact.step};
    }
    return best?.step;
}

function bestPost(sector, cover) {
    if (cover.has(keyOf(sector.post))) return sector.post;
    if (sector.fallback && cover.has(keyOf(sector.fallback))) return sector.fallback;
    return [...sector.tiles.values()].filter(p => cover.has(keyOf(p)))
        .sort((a, b) => range(a, sector.post) - range(b, sector.post) || keyOf(a) - keyOf(b))[0];
}

const api = {
    isSentry,
    enabled: room => !!planFor(room),
    exposedSentry(room) {
        const plan = planFor(room);
        if (!plan || room.controller.safeMode) return;
        const guards = sentries(room).filter(c => !c.spawning && c.pos?.roomName === room.name
            && plan.sectors.has(assignment(c).sector));
        if (!guards.length) return;
        const threats = threatRanges(room);
        if (!threats.length) return;
        const shield = shieldTiles(room, plan);
        return guards.reduce((patient, c) => !shield.has(keyOf(c.pos))
            && threats.some(({pos, reach}) => range(pos, c.pos) <= reach)
            && (!patient || c.hits / c.hitsMax < patient.hits / patient.hitsMax) ? c : patient, undefined);
    },
    exec(room) {
        const plan = planFor(room);
        if (!plan || (room.controller.safeMode || 0) > plan.prepareLead || StationDefense.nukeEvacActive(room)) return;
        const preparing = room.controller.safeMode > 0;
        if (!preparing) pressure(room, plan);
        const occupied = new Set(sentries(room).map(c => assignment(c).sector));
        const roster = state(plan.cfg, "roster");
        for (const sector of plan.sectors.values()) {
            const {id} = sector;
            const lastPressure = ownValue(plan.cfg.pressure, id);
            if (!preparing && (!Number.isFinite(lastPressure) || Game.time - lastPressure > plan.pressureTtl)) continue;
            const queued = ownValue(roster, id);
            if (occupied.has(id) || (queued && (Game.creeps[queued.name]?.spawning || Game.time === queued.tick))) continue;
            if (!bestPost(sector, usableCover(room, plan))) { plan.cfg.blocked = "no usable cover: " + id; continue; }
            const free = room.spawn?.some(s => !s.spawning && !room.spawnedMap?.[s.id] && s.isActive());
            if (!free || (room.currentEnergyAvailable ?? room.energyAvailable) < BODY_COST) break;
            if (!StationLab.boostAble(room, BOOSTS_NEEDED)) { plan.cfg.blocked = "boost stock or labs"; break; }
            const tasks = [UtilsTask.taskData(TASK, undefined, {roomName: room.name, sector: id}),
                ...StationLab.generatorBoostResTask({...BOOSTS_NEEDED}, room)];
            if (tasks.length < 2) { plan.cfg.blocked = "no boost task"; break; }
            const beforeFailure = room.spawnFailure;
            const name = StationHive.trySpawn(room, room.name, body(), ROLE, tasks);
            if (!name) {
                room.spawnFailure = beforeFailure;
                plan.cfg.blocked = "spawn rejected";
                break;
            }
            roster[id] = {name, tick: Game.time};
            delete plan.cfg.blocked;
        }
    },
    damageOn(room, target) {
        const plan = planFor(room);
        if (!plan || room.controller.safeMode || !target?.pos
            || (target.pos.roomName && target.pos.roomName !== room.name)) return 0;
        const cover = usableCover(room, plan);
        return sentries(room).reduce((sum, c) => {
            const sector = plan.sectors.get(assignment(c).sector);
            return sector && !c.spawning && fullyBoosted(c) && currentCover(plan, sector, cover, c.pos)
                && range(c.pos, target.pos) <= 1 ? sum + c.getActiveBodyparts(ATTACK) * ATTACK_POWER * 4 : sum;
        }, 0);
    },
    hold(creep, task) {
        const room = Game.rooms[task?.roomName];
        // A temporary lack of home vision must not discard the assignment.
        if (!room) {
            const point = Memory.rooms?.[task?.roomName]?.meleeDefense?.retreat;
            if (Array.isArray(point) && /^[WE]\d+[NS]\d+$/.test(task.roomName)
                && point.every(n => between(n, 1, 48)) && point.length === 2)
                creep.moveTo(new RoomPosition(point[0], point[1], task.roomName), {range: 2, maxRooms: 3});
            return;
        }
        const plan = planFor(room), sector = plan?.sectors.get(task.sector);
        const boosted = fullyBoosted(creep);
        // StationLab enters this task immediately after submitting its last boost.
        // The engine does not publish the new body parts until the next tick.
        if (sector && !boosted && creep.memory.boostDoneTime === Game.time) return;
        if (!sector || !boosted) {
            if (creep.memory.dontPullMe) creep.memory.dontPullMe = false;
            creep.popTask().addTask(UtilsTask.taskData("recycleCreep"));
            return;
        }
        if (creep.room.name !== room.name) {
            creep.moveTo(plan.retreat, {range: 2, maxRooms: 3});
            return;
        }
        const cover = usableCover(room, plan), post = bestPost(sector, cover);
        if (!currentCover(plan, sector, cover, creep.pos)) {
            regroup(creep, plan, post || plan.retreat, post ? 0 : 2);
            return;
        }
        if (!creep.memory.dontPullMe) creep.memory.dontPullMe = true;
        const hostiles = room.controller.safeMode ? [] : room.getHostileCreeps();
        const adjacent = hostiles.filter(c => range(c.pos, creep.pos) <= 1);
        const focus = room._meleeDefenseFocus;
        const target = adjacent.includes(focus) ? focus : adjacent.sort((a, b) =>
            b.getActiveBodyparts(WORK) - a.getActiveBodyparts(WORK) || a.hits - b.hits)[0];
        if (target) { creep.attack(target); return; }
        if (creep.fatigue > 0 || (!hostiles.length && range(creep.pos, post) === 0)) return;
        const options = reachable(creep, sector, cover);
        const step = hostiles.length ? intercept(options, hostiles)
            : options.find(option => keyOf(option.pos) === keyOf(post))?.step;
        if (step) creep.move(creep.pos.getDirectionTo(step));
    },
};

Creep.prototype.holdMeleeSentry = function () { api.hold(this, this.lastTask()); };
global.MeleeDefense = api;
