/**
 * shard2/W31N52 视野哨 + 一次性 raL1 旗清理。
 *
 * 用户 2026-12-03 的流程：
 *   1. 当前两只 raL1 只打这一趟，死掉后删旗，不再续派；
 *   2. 之后在 shard2 派一只便宜 scouter 常驻 W31N52 看视野；
 *   3. 一旦看到 hydralisk 这类攻击爬，立刻在 shard2/W30N52 (3,18) 插回
 *      raL1 的 keeper 旗，让 W31N55 重新跨片出兵。
 *
 * 这里不碰目标房/旗位的硬编码岗哨：旗名仍是既有的
 *   raL1_W31N55_crossShard&s3W30N50-s2W30N50_keeper_1
 * 插旗位置由常量/ Memory.raL1Watch 覆盖，默认 (3,18)。
 */
const SHARD = "shard2";
const DEFAULT_HOME = "W31N51";
const DEFAULT_WATCH = "W31N52";
const DEFAULT_TARGET_ROOM = "W30N52";
const DEFAULT_TARGET_X = 3;
const DEFAULT_TARGET_Y = 18;
const DEFAULT_FLAG = "raL1_W31N55_crossShard&s3W30N50-s2W30N50_keeper_1";
const ROLE = "raL1Watch";
const TASK = "raL1Watch";
const CLEAN_INTERVAL = 10;
const SPAWN_RETRY = 50;
const TRIGGER_COOLDOWN = 100;
// 当前两只是 2026-12-03 这一次性任务孵化的（shard2 tick 78528341/78528471）。
// 之后哨兵重新插的旗 spawnTime 会大于该值，因此不会被标成 noRespawn。
const LEGACY_ONESHOT_TICK = 78528600;
const MAX_UNLANDED = 1600;

function config() {
    const saved = Memory.raL1Watch || {};
    return {
        enabled: saved.enabled !== false,
        home: saved.home || DEFAULT_HOME,
        watch: saved.watch || DEFAULT_WATCH,
        targetRoom: saved.targetRoom || DEFAULT_TARGET_ROOM,
        x: Number.isInteger(saved.x) ? saved.x : DEFAULT_TARGET_X,
        y: Number.isInteger(saved.y) ? saved.y : DEFAULT_TARGET_Y,
        flag: typeof saved.flag === "string" && saved.flag ? saved.flag : DEFAULT_FLAG,
    };
}

/** 开火爬：按名字优先，其次任意非 NPC 的武装玩家爬。 */
function threatCreep(creep) {
    if (!creep || creep.spawning) return false;
    if (/^hydralisk/i.test(creep.name || "")) return true;
    const owner = creep.owner && creep.owner.username;
    if (!owner || owner === "Invader" || owner === "Source Keeper") return false;
    const armed = (creep.getActiveBodyparts && creep.getActiveBodyparts(ATTACK)) > 0
        || (creep.getActiveBodyparts && creep.getActiveBodyparts(RANGED_ATTACK)) > 0;
    return !!armed;
}

function scoutAlive() {
    return Object.values(Game.creeps).some(creep => creep.memory && creep.memory.role === ROLE);
}

function ensureScout(cfg) {
    if (scoutAlive()) return;
    const home = Game.rooms[cfg.home];
    if (!home || !home.my || !home.spawn || !home.spawn.length) return;
    const spawn = home.spawn.find(item => !item.spawning);
    if (!spawn || !spawn.spawnCreep) return;
    const name = "raL1Watch_" + Game.time;
    if (Game.creeps[name]) return;
    const task = UtilsTask.taskData(TASK, "registerRaL1Watch", {
        roomName: cfg.watch, home: cfg.home,
    });
    const code = spawn.spawnCreep([MOVE], name, {
        memory: {role: ROLE, roomName: cfg.watch, tasks: [task]},
    });
    Memory.raL1Watch = Object.assign(Memory.raL1Watch || {}, {
        lastAttempt: Game.time, lastCode: code,
    });
    if (code === OK) {
        Memory.raL1Watch.lastSpawn = Game.time;
        Memory.raL1Watch.scout = name;
    }
}

/** 当前两只一次性 raL1：不续派；落地后由 cleanup 删旗。 */
function markLegacyOneShot() {
    for (const flag of Object.values(Game.flags)) {
        if (!flag.name || flag.name.indexOf("raL1_") !== 0
            || flag.name.indexOf("crossShard") < 0) continue;
        if (!flag.memory) continue;
        if (flag.memory.noRespawn) continue;
        const spawned = flag.memory.spawnTime || 0;
        const taskId = flag.memory.taskId || "";
        if ((spawned && spawned <= LEGACY_ONESHOT_TICK) || taskId === "manual-reassign") {
            flag.memory.noRespawn = true;
            if (!spawned) flag.memory.spawnTime = Game.time;
        }
    }
}

/**
 * 一次性旗的删除：
 *  · 已经落地（registerRaL1 每 tick 写 landedAt）且 Game.creeps 里连续 3 次
 *    查不到 → 爬死了，删旗；
 *  · 一直没落地（可能死在半路）→ 从 spawnTime 起超过一只爬的寿命 + 余量，删旗。
 * 只处理带 noRespawn 的旗；哨兵后插的 keeper 旗不在此列。
 */
function cleanup() {
    for (const flag of Object.values(Game.flags)) {
        if (!flag.memory || !flag.memory.noRespawn) continue;
        const creepName = flag.memory.creepName;
        const creep = creepName && Game.creeps[creepName];
        if (creep) {
            delete flag.memory.missingCnt;
            continue;
        }
        const landed = flag.memory.landedAt || 0;
        if (landed) {
            flag.memory.missingCnt = (flag.memory.missingCnt || 0) + 1;
            if (flag.memory.missingCnt >= 3) flag.remove();
            continue;
        }
        const spawned = flag.memory.spawnTime || 0;
        if (spawned && Game.time - spawned > MAX_UNLANDED) flag.remove();
    }
}

function scan(cfg) {
    const room = Game.rooms[cfg.watch];
    if (!room) return;
    if (Game.flags[cfg.flag]) return; // already armed; do not duplicate
    const threat = room.find(FIND_HOSTILE_CREEPS).some(threatCreep);
    if (!threat) return;
    if (Game.time - ((Memory.raL1Watch && Memory.raL1Watch.lastTrigger) || -Infinity) < TRIGGER_COOLDOWN) return;
    const result = new RoomPosition(cfg.x, cfg.y, cfg.targetRoom)
        .createFlag(cfg.flag, COLOR_RED, COLOR_WHITE);
    Memory.raL1Watch = Object.assign(Memory.raL1Watch || {}, {
        lastTrigger: Game.time, lastResult: result,
    });
}

const pro = {
    threatCreep,
    config,
    markLegacyOneShot,
    cleanup,
    ensureScout,
    scan,
    exec() {
        if (Game.shard.name !== SHARD) return;
        const cfg = config();
        if (!cfg.enabled) return;
        if (Game.time % CLEAN_INTERVAL === 0) {
            markLegacyOneShot();
            cleanup();
        }
        // Claim the single W31N51 spawn before the room economy pass: a
        // 3-tick [MOVE] scout must not wait for a one-tick gap between
        // 45-part carriers/workers. Retry every tick; lastSpawn only on OK.
        ensureScout(cfg);
        if (Game.time % 5 === 0) scan(cfg);
    },
};

Creep.prototype.raL1Watch = function () {
    const task = this.lastTask();
    if (!task) return this.suicide();
    const target = new RoomPosition(25, 25, task.roomName);
    if (this.room.name !== task.roomName) {
        this.moveTo(target);
        return;
    }
    if (!this.pos.inRangeTo(target, 2)) this.moveTo(target, {range: 1});
};

Creep.prototype.registerRaL1Watch = function () {
    const task = this.headTask();
    if (task) this.memory.watchRoom = task.roomName;
};

global.RaL1Watch = pro;
