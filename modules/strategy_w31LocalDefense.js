// Only shard2/W31N51 may opt in to these two fixed rampart posts.
const HOME = "W31N51";
const ROLE = "w31Sentry";
const TASK = "holdW31Sentry";
const POSTS = [[36, 31], [31, 31]];
const PREPARE_LEAD = 500;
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
    const ramps = room.getStructures().filter(s => s.structureType === STRUCTURE_RAMPART);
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

function readyAtPost(creep, room, post) {
    return !creep.spawning && post && fullyBoosted(creep) && inZone(room, creep.pos)
        && range(creep.pos, post) === 0;
}

const api = {
    isSentry,
    exec() {
        if (Game.shard.name !== "shard2") return;
        const room = Game.rooms[HOME];
        if (!configured(room) || (room.controller.safeMode || 0) > PREPARE_LEAD
            || StationDefense.nukeEvacActive(room)) return;
        const occupied = new Set(sentries(room).map(c => taskOf(c).slot));
        const cfg = room.memory.w31LocalDefense;
        const roster = cfg.roster ||= {};
        for (let slot = 0; slot < POSTS.length; slot++) {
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
        if (!configured(room) || room.controller.safeMode || !target?.pos) return 0;
        const onDuty = posts(room);
        return sentries(room).reduce((sum, creep) => {
            const post = onDuty[taskOf(creep).slot];
            if (!readyAtPost(creep, room, post) || range(creep.pos, target.pos) > 1) return sum;
            return sum + creep.getActiveBodyparts(ATTACK) * ATTACK_POWER * 4;
        }, 0);
    },
    hold(creep, task) {
        const room = Game.rooms[HOME];
        if (!configured(room) || !fullyBoosted(creep) || !Number.isInteger(task?.slot)) {
            creep.popTask().addTask(UtilsTask.taskData("recycleCreep"));
            return;
        }
        const core = new RoomPosition(39, 36, HOME);
        if (creep.room.name !== HOME) {
            creep.moveTo(core, {range: 2, maxRooms: 3});
            return;
        }
        const post = posts(room)[task.slot];
        if (!readyAtPost(creep, room, post)) {
            holdTile(creep, post || core, post ? 0 : 2);
            return;
        }
        holdTile(creep, post, 0);
        if (room.controller.safeMode) return;
        const adjacent = room.getHostileCreeps().filter(c => range(c.pos, creep.pos) <= 1);
        const focus = room._w31LocalSentryFocus;
        const quarry = adjacent.includes(focus) ? focus : adjacent.sort((a, b) =>
            b.getActiveBodyparts(WORK) - a.getActiveBodyparts(WORK) || a.hits - b.hits)[0];
        if (quarry) creep.attack(quarry);
    },
};

Creep.prototype.holdW31Sentry = function () { api.hold(this, this.lastTask()); };
global.W31LocalDefense = api;
