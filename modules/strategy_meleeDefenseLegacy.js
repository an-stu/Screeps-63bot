// Migration only: the patrol, spawning, and tower integration are generic.
const ROOM = "W31N51";
const LEGACY_TASK = "holdW31Sentry";
const LEGACY_ROLE = "w31Sentry";
const SECTORS = ["north", "west"];

function matchingRoom(room) {
    return Game.shard.name === "shard2" && room?.name === ROOM && room.controller?.my;
}

function convertTask(creep, task) {
    if (Game.shard.name !== "shard2" || task?.taskName !== LEGACY_TASK
        || creep.memory.roomName !== ROOM || (task.slot !== 0 && task.slot !== 1)) return false;
    task.roomName = ROOM;
    task.sector = SECTORS[task.slot];
    task.taskName = "holdMeleeSentry";
    delete task.slot;
    creep.memory.role = "meleeSentry";
    return true;
}

function migrate(room) {
    if (!matchingRoom(room)) return false;
    const old = room.memory?.w31LocalDefense;
    if (!old || typeof old !== "object" || Array.isArray(old) || old.migrated === true
        || old.enabled !== true && room.memory.meleeDefense === undefined) return false;
    // Respect any prepared generic config, including an explicit disable.
    if (room.memory.meleeDefense === undefined) {
        const translate = data => Object.fromEntries(SECTORS.map((id, i) => [id, data?.[i]])
            .filter(([, value]) => value !== undefined));
        room.memory.meleeDefense = {
            enabled: old.enabled === true,
            safeZone: {minX:31, maxX:45, minY:28, maxY:39},
            retreat: [39,36],
            sectors: {
                north: {post:[36,31], tiles:[[35,31],[36,31],[37,31]]},
                west: {post:[31,31], tiles:[[31,31]]},
            },
            roster: translate(old.roster),
            pressure: translate(old.pressure),
        };
    }
    // Existing sentries must occupy their slots before the generic spawn pass.
    for (const creep of room.creeps(LEGACY_ROLE, false)) {
        const task = creep.memory.tasks?.find(t => t?.taskName === LEGACY_TASK);
        if (task) convertTask(creep, task);
    }
    old.migrated = true;
    return true;
}

Creep.prototype.holdW31Sentry = function () {
    migrate(Game.rooms[ROOM]);
    const task = this.lastTask();
    if (task?.taskName === "holdMeleeSentry" || convertTask(this, task)) MeleeDefense.hold(this, task);
    else this.popTask().addTask(UtilsTask.taskData("recycleCreep"));
};
global.MeleeDefenseLegacy = {migrate};
