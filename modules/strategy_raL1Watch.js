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
const TRIGGER_COOLDOWN = 100;
const SLOT_COUNT = 2;
const LIFECYCLE = 1500;
const MIN_OBSERVED_TAIL = 50;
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

const spawnTickFromName = name => {
    const match = /^raL1Watch_(\d+)/.exec(name || "");
    return match ? Number(match[1]) : 0;
};

/**
 * 两个固定槽位。每个槽位从上次 spawn 起 1500 tick 才允许再派：
 *  · 被打死也停在 nextSpawnAt，绝不立刻补；
 *  · 槽位内爬活满一个生命周期、且没有看到任何敌方爬，才确认对方撤退。
 * 已有的单只哨兵会被收编为 slot0；slot1 立即补，之后各自 1500t 循环。
 */
function initSlots() {
    const saved = Memory.raL1Watch || (Memory.raL1Watch = {});
    if (Array.isArray(saved.slots) && saved.slots.length === SLOT_COUNT) {
        for (const slot of saved.slots) {
            if (slot.sawEnemy === undefined) slot.sawEnemy = true;
            if (slot.observedAt === undefined) slot.observedAt = 0;
            if (slot.diedAt === undefined) slot.diedAt = undefined;
        }
        return saved.slots;
    }
    const existing = Object.values(Game.creeps)
        .filter(creep => creep.memory && creep.memory.role === ROLE)
        .slice(0, SLOT_COUNT);
    const slots = [];
    for (let i = 0; i < SLOT_COUNT; i++) {
        const creep = existing[i];
        if (creep && creep.name) {
            const spawnedAt = spawnTickFromName(creep.name) || Game.time;
            slots.push({
                name: creep.name, spawnedAt,
                nextSpawnAt: spawnedAt + LIFECYCLE,
                // 不知道它之前看过什么，保守地当作已经见过敌人。
                sawEnemy: true, diedAt: undefined, complete: false, observedAt: 0,
            });
        } else {
            slots.push({
                name: null, spawnedAt: 0,
                // 有在役哨兵时立刻补第二只；两只都从零开始时也背靠背补，
                // 保证“两个 scouter”尽快都在岗。
                nextSpawnAt: Game.time + ((existing.length || i === 0) ? 0 : 1),
                sawEnemy: false, diedAt: undefined, complete: false, observedAt: 0,
            });
        }
    }
    saved.slots = slots;
    saved.slotInitAt = Game.time;
    return slots;
}

function confirmRetreat(slot) {
    const saved = Memory.raL1Watch || (Memory.raL1Watch = {});
    saved.enemyRetreated = {at: Game.time, by: slot.name};
    saved.retreatConfirmedAt = Game.time;
}

function ensureScouts(cfg) {
    const saved = Memory.raL1Watch || (Memory.raL1Watch = {});
    const slots = initSlots();
    const home = Game.rooms[cfg.home];
    if (!home || !home.my || !home.spawn || !home.spawn.length) return;
    for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        const creep = slot.name && Game.creeps[slot.name];
        if (creep) {
            if (!slot.spawnedAt) slot.spawnedAt = spawnTickFromName(slot.name) || Game.time;
            if (!slot.nextSpawnAt) slot.nextSpawnAt = slot.spawnedAt + LIFECYCLE;
            continue;
        }
        // The scout is gone. If it died before its full lifecycle, it cannot
        // confirm a retreat; only a natural 1500t life with no enemy can.
        if (slot.spawnedAt && slot.diedAt === undefined) {
            slot.diedAt = Game.time;
            const natural = Game.time >= slot.spawnedAt + LIFECYCLE - 10;
            slot.complete = natural;
            if (natural && !slot.sawEnemy && slot.observedAt
                && slot.observedAt >= slot.spawnedAt + LIFECYCLE - MIN_OBSERVED_TAIL)
                confirmRetreat(slot);
        }
        // Killed early: nextSpawnAt is still 1500t after spawn, so wait.
        if (Game.time < (slot.nextSpawnAt || 0)) continue;
        const spawn = home.spawn.find(item => !item.spawning);
        if (!spawn || !spawn.spawnCreep) continue;
        const name = "raL1Watch_" + Game.time + "_s" + i;
        if (Game.creeps[name]) continue;
        const task = UtilsTask.taskData(TASK, "registerRaL1Watch", {
            roomName: cfg.watch, home: cfg.home,
        });
        const code = spawn.spawnCreep([MOVE], name, {
            memory: {role: ROLE, roomName: cfg.watch, tasks: [task]},
        });
        saved.lastAttempt = Game.time;
        saved.lastCode = code;
        if (code === OK) {
            slot.name = name;
            slot.spawnedAt = Game.time;
            slot.nextSpawnAt = Game.time + LIFECYCLE;
            slot.sawEnemy = false;
            slot.diedAt = undefined;
            slot.complete = false;
            slot.observedAt = 0;
            saved.lastSpawn = Game.time;
            saved.scout = name;
            break; // one spawn per tick; the other slot retries next tick
        }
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
    const saved = Memory.raL1Watch || (Memory.raL1Watch = {});
    const slots = initSlots();
    const hostiles = room.find(FIND_HOSTILE_CREEPS).filter(creep => !creep.spawning);
    for (const slot of slots) {
        if (!slot.name) continue;
        const creep = Game.creeps[slot.name];
        if (creep && creep.room && creep.room.name === cfg.watch) slot.observedAt = Game.time;
    }
    // Any enemy creep in W31N52 invalidates a pending "retreat confirmed".
    if (hostiles.length) {
        for (const slot of slots)
            if (slot.name && Game.creeps[slot.name]) slot.sawEnemy = true;
        saved.lastEnemyAt = Game.time;
        delete saved.enemyRetreated;
    }
    if (Game.flags[cfg.flag]) return; // already armed; do not duplicate
    if (!hostiles.some(threatCreep)) return;
    if (Game.time - (saved.lastTrigger || -Infinity) < TRIGGER_COOLDOWN) return;
    const result = new RoomPosition(cfg.x, cfg.y, cfg.targetRoom)
        .createFlag(cfg.flag, COLOR_RED, COLOR_WHITE);
    saved.lastTrigger = Game.time;
    saved.lastResult = result;
}

const pro = {
    threatCreep,
    config,
    markLegacyOneShot,
    cleanup,
    ensureScout: ensureScouts,
    ensureScouts,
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
        // 45-part carriers/workers. Each slot only respawns at spawn+1500.
        ensureScouts(cfg);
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
