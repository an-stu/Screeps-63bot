// Owned-room sentries. Explicit layouts take precedence over observed breach points.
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
    const minRampartHits = cfg.minRampartHits === undefined ? 100000 : cfg.minRampartHits;
    if (!Number.isInteger(minRampartHits) || minRampartHits < 1) return null;
    return {roomName: room.name, cfg, zone: z, retreat, sectors, ownedTiles, minRampartHits};
}

function planFor(room) {
    if (!room?.controller?.my) return null;
    const cfg=room.memory?.meleeDefense ?? room.memory?.gateDefense;
    if (cfg?.enabled !== true) return null;
    return room._meleeDefensePlan ??= validate(room,cfg);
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

function isDismantlerCreep(enemy, eventDismantlers) {
    if (!enemy || enemy.spawning) return false;
    const owner = enemy.owner?.username;
    if (owner === "Invader" || owner === "Source Keeper") return false;
    const workParts = enemy.getActiveBodyparts?.(WORK) || 0;
    if (!workParts) return false;
    if (workParts >= 5) return true;
    if (enemy.body?.some(p => p.type === WORK && p.hits > 0 && p.boost && p.boost.includes("ZH"))) return true;
    return !!eventDismantlers?.has(enemy.id);
}

function armedHostiles(room) {
    let dismantlers;
    return room.getHostileCreeps().flatMap(enemy => {
        if (enemy.spawning || enemy.pos?.roomName !== room.name) return [];
        let reach = enemy.getActiveBodyparts(RANGED_ATTACK) > 0 ? 3
            : enemy.getActiveBodyparts(ATTACK) > 0 ? 1 : 0;
        if (!reach && enemy.getActiveBodyparts(WORK) > 0) {
            if (typeof EVENT_ATTACK_TYPE_DISMANTLE !== "undefined") {
                dismantlers ??= new Set((room.getEventLog?.() || [])
                    .filter(e => e.event === EVENT_ATTACK && e.data?.damage > 0
                        && e.data.attackType === EVENT_ATTACK_TYPE_DISMANTLE)
                    .map(e => e.objectId));
            }
            if (isDismantlerCreep(enemy, dismantlers)) reach = 1;
        }
        return reach ? [{pos: enemy.pos, reach}] : [];
    });
}

function threatenedSectors(plan, cover, hostiles) {
    const selected = new Set();
    for (const {pos, reach} of hostiles) {
        let nearest, nearestDistance = Infinity, inReach = false;
        for (const sector of plan.sectors.values()) {
            let distance = Infinity;
            for (const [key, p] of sector.tiles) {
                if (cover.has(key)) distance = Math.min(distance, range(pos, p));
            }
            if (distance <= reach) {
                selected.add(sector.id);
                inReach = true;
            }
            if (distance < nearestDistance) {
                nearest = sector.id;
                nearestDistance = distance;
            }
        }
        // It takes 150 ticks to spawn: an armed creep at the entrance is
        // enough to cover the nearest sector, without staffing every sector.
        if (!inReach && nearest !== undefined) selected.add(nearest);
    }
    return selected;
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
    // A passing hauler should not send the guard back around the same
    // corner each tick. Wait for a moving blocker, periodically route around it.
    if (creep._gateSupport) options.ignoreCreeps = Game.time%5!==0;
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
    let best, shadow;
    for (const enemy of hostiles) {
        const priority = enemy.getActiveBodyparts(WORK) > 0 ? 3
            : enemy.getActiveBodyparts(ATTACK) > 0 ? 2 : enemy.getActiveBodyparts(RANGED_ATTACK) > 0 ? 1 : 0;
        if (!priority) continue;
        const contact = options
            .filter(option => range(option.pos, enemy.pos) <= 1)
            .sort((a, b) => a.steps - b.steps
                || ((a.pos.x - enemy.pos.x) ** 2 + (a.pos.y - enemy.pos.y) ** 2)
                 - ((b.pos.x - enemy.pos.x) ** 2 + (b.pos.y - enemy.pos.y) ** 2))[0];
        if (contact && (!best || priority > best.priority || priority === best.priority
            && (contact.steps < best.steps || contact.steps === best.steps && enemy.hits < best.hits))) {
            best = {priority, steps: contact.steps, hits: enemy.hits, step: contact.step};
            continue;
        }
        // Pre-position on the closest covered tile toward an imminent WORK dismantler
        // (range <= 2, 1 tick from hugging the wall) so the sentry arrives in time
        // without letting outside ATTACK hostiles bait it off post.
        if (priority === 3) {
            const nearest = options
                .slice()
                .sort((a, b) => range(a.pos, enemy.pos) - range(b.pos, enemy.pos) || a.steps - b.steps)[0];
            if (nearest && nearest.step && range(nearest.pos, enemy.pos) <= 2
                && (!shadow || range(nearest.pos, enemy.pos) < shadow.dist)) {
                shadow = {priority, dist: range(nearest.pos, enemy.pos), step: nearest.step};
            }
        }
    }
    return best?.step || shadow?.step;
}

function bestPost(sector, cover) {
    if (cover.has(keyOf(sector.post))) return sector.post;
    if (sector.fallback && cover.has(keyOf(sector.fallback))) return sector.fallback;
    return [...sector.tiles.values()].filter(p => cover.has(keyOf(p)))
        .sort((a, b) => range(a, sector.post) - range(b, sector.post) || keyOf(a) - keyOf(b))[0];
}

// Borrow idle guards without changing their home assignment. Recompute the
// slots before towers score damage. The original post wins on renewed contact.
function assignSupport(room,plan,cover,hostiles,guards,threatened) {
    const busy=new Set();
    for(const c of guards) delete c._gateSupport;
    const live=guards.filter(c=>!c.spawning && fullyBoosted(c) && c.room.name===room.name);
    const hot=[];
    for(const sector of plan.sectors.values()) {
        if (!threatened.has(sector.id)) continue;
        const slots=[...sector.tiles.values()].filter(p=>cover.has(keyOf(p)));
        const near=hostiles.filter(h=>slots.some(p=>range(p,h.pos)<=h.reach));
        if (!near.length) continue;
        const primary=live.find(c=>assignment(c).sector===sector.id);
        const home=primary && currentCover(plan,sector,cover,primary.pos)?primary.pos:bestPost(sector,cover);
        if (home && (primary || slots.length>1)) busy.add(keyOf(home));
        hot.push({sector,slots,near});
    }
    hot.sort((a,b)=>b.near.length-a.near.length);
    for (const c of live) {
        const own=plan.sectors.get(assignment(c).sector);
        if (!own || threatened.has(own.id) || (currentCover(plan,own,cover,c.pos)
            && hostiles.some(h=>range(c.pos,h.pos)<=1))) continue;
        for (const {sector,slots,near} of hot) {
            const options=slots.filter(p=>!busy.has(keyOf(p))
                && !room.lookForAt(LOOK_CREEPS,p.x,p.y).some(o=>o!==c)
                && !room.lookForAt(LOOK_POWER_CREEPS,p.x,p.y).length);
            const score=p=>Math.min(...near.map(h=>range(p,h.pos)))*100+range(c.pos,p);
            const post=options.sort((a,b)=>score(a)-score(b))[0];
            if (!post) continue;
            busy.add(keyOf(post));
            c._gateSupport={sector,post};
            break;
        }
    }
}

// If no layout was supplied, learn a temporary post from a real strike on
// a private, walkable rampart. Never replace a user's disabled/invalid plan.
function discover(room) {
    if (room.memory.meleeDefense!=null || !room.controller.my) return;
    const old=room.memory.gateDefense;
    const s=global.StationSiege?.get(room);
    if (!s) {
        if (old && old.until<Game.time) delete room.memory.gateDefense;
        return;
    }
    if (old) old.until=Game.time+50;
    if (!s.targets.length || !room.storage || room.energyCapacityAvailable<BODY_COST || room.controller.level<6
        || !room.getHostileCreeps().some(c=>c.owner?.username!=='Invader'&&c.owner?.username!=='Source Keeper')) return;
    const cfg=old||{enabled:true, safeZone:s.zone, retreat:[s.anchor.x,s.anchor.y],sectors:{}};
    for (const {wall,damage} of s.targets) {
        if (!damage || Object.keys(cfg.sectors).length>=3) continue;
        if (Object.values(cfg.sectors).some(t=>t.tiles.some(([x,y])=>x===wall.pos.x && y===wall.pos.y))) continue;
        const candidates=room.getStructures().filter(o=>o.structureType===STRUCTURE_RAMPART
            && o.my && !o.isPublic && o.hits>=100000 && range(o.pos,wall.pos)<=1
            && inside(cfg.safeZone,o.pos.x,o.pos.y)
            && !room.lookForAt(LOOK_STRUCTURES,o.pos.x,o.pos.y).some(a=>OBSTACLE_OBJECT_TYPES.includes(a.structureType)));
        if(!candidates.length)continue;
        const used=new Set(Object.values(cfg.sectors).flatMap(t=>t.tiles.map(([x,y])=>cell(x,y))));
        const tiles=candidates.filter(o=>!used.has(keyOf(o.pos))).sort((a,b)=>range(a.pos,wall.pos)-range(b.pos,wall.pos))
            .map(o=>[o.pos.x,o.pos.y]);
        if (!tiles.length) continue;
        cfg.sectors['gate'+cell(...tiles[0])]={post:tiles[0],tiles};
        cfg.until=Game.time+50;
        room.memory.gateDefense=cfg;
        room._meleeDefensePlan=null;
    }
}

const api = {
    discover,
    zone: room=>planFor(room)?.zone,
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
        if (!plan || room.controller.safeMode > 0 || StationDefense.nukeEvacActive(room)) return;
        const hostiles = armedHostiles(room);
        if (!hostiles.length) return;
        const cover = usableCover(room, plan);
        if (!cover.size) { plan.cfg.blocked = "no usable cover"; return; }
        const threatened = threatenedSectors(plan, cover, hostiles);
        const guards = sentries(room);
        assignSupport(room,plan,cover,hostiles,guards,threatened);
        const occupied = new Set(guards.map(c => assignment(c).sector));
        const roster = state(plan.cfg, "roster");
        for (const sector of plan.sectors.values()) {
            const {id} = sector;
            if (!threatened.has(id)) continue;
            const queued = ownValue(roster, id);
            if (occupied.has(id) || (queued && (Game.creeps[queued.name]?.spawning || Game.time === queued.tick))) continue;
            // An intruder can cross several sectors during a 150-tick spawn.
            // Redirect an unposted recruit to a gate already taking contact.
            // Never move a posted guard, or leave another threatened gate empty.
            const inContact = hostiles.some(h => [...sector.tiles].some(([key, tile]) =>
                cover.has(key) && range(h.pos, tile) <= h.reach));
            const recruit = inContact && guards.find(c => {
                const from = assignment(c).sector;
                return plan.sectors.has(from) && !threatened.has(from)
                    && (c.spawning || c.lastTask()?.taskName === "boostCreepBodyPart");
            });
            if (recruit) {
                const task = assignment(recruit), from = task.sector;
                const old = ownValue(roster, from);
                if (old?.name === recruit.name) delete roster[from];
                task.sector = id;
                roster[id] = {name:recruit.name, tick:Game.time};
                occupied.add(id);
                delete plan.cfg.blocked;
                continue;
            }
            const free = room.spawn?.some(s => !s.spawning && !room.spawnedMap?.[s.id] && s.isActive());
            if (!free || (room.currentEnergyAvailable ?? room.energyAvailable) < BODY_COST) break;
            if (!StationLab.boostAble(room, BOOSTS_NEEDED)) { plan.cfg.blocked = "boost stock or labs"; break; }
            const boost = {...BOOSTS_NEEDED};
            const tasks = [UtilsTask.taskData(TASK, undefined, {roomName: room.name, sector: id}),
                ...StationLab.generatorBoostResTask(boost,undefined,{requireFullT3:true})];
            if (tasks.length < 2) { plan.cfg.blocked = "no boost task"; break; }
            const beforeFailure = room.spawnFailure;
            const name = StationHive.trySpawn(room, room.name, body(), ROLE, tasks);
            if (!name) {
                room.spawnFailure = beforeFailure;
                plan.cfg.blocked = "spawn rejected";
                break;
            }
            // Reserve after the spawn is accepted, in time for this room's
            // Lab pass. Failed requests never occupy a lab or claim minerals.
            (room._boost_need ||= []).unshift(boost);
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
            const sector = c._gateSupport?.sector || plan.sectors.get(assignment(c).sector);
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
        const plan = planFor(room), sector = creep._gateSupport?.sector || plan?.sectors.get(task.sector);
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
        const cover = usableCover(room, plan), post = creep._gateSupport?.post || bestPost(sector, cover);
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
        if (creep._gateSupport) {
            const step = hostiles.length ? intercept(options, hostiles) : undefined;
            if (step) creep.move(creep.pos.getDirectionTo(step));
            return;
        }
        const step = hostiles.length ? intercept(options, hostiles)
            : options.find(option => keyOf(option.pos) === keyOf(post))?.step;
        if (step) creep.move(creep.pos.getDirectionTo(step));
    },
};

Creep.prototype.holdMeleeSentry = function () { api.hold(this, this.lastTask()); };
global.MeleeDefense = api;
