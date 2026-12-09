/**
 * deposit 守卫（用户 2026-12-09 最终版）：
 *   - 普通房（不在 E29S31 五格内）：只对采集/运输爬派 10A11M1H，杀完 range3~4 驻守；
 *   - Zortea 特殊房（E29S31 五格内，实况 E31S30）：遇到 Zortea 派纯远程
 *     22R25M3H 单爬（不配奶），风筝敌方近战；
 *   - PB 房（deposit flag 落在有 PB 的房间）：**与 PB 独立**，仍按上面两条走；
 *     坦克小队只属于 PB 模块的 Zortea 特殊房采集队（见 powerbank-zortea-tank 测试）。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const src = fs.readFileSync(path.join(__dirname, "../modules/strategy_deposits.js"), "utf8");
const HOME = "E34S29";
const SPECIAL = "E31S30"; // 距 Zortea 核心房 E29S31 两格
const NORMAL = "E40S33";  // 距 E29S31 十一格
const ZORTEA = {username: "Zortea", id: "578aa3883fd9069e6b56c901"};

function roomXY(name) {
    const m = /^([EW])(\d+)([NS])(\d+)$/.exec(name || "");
    if (!m) return null;
    return [(m[1] === "E" ? 1 : -1) * +m[2], (m[3] === "N" ? -1 : 1) * +m[4]];
}

function load() {
    const spawns = [];
    const flags = [];
    const createdFlags = [];
    const ctx = {
        console,
        Creep: function () {},
        RoomPosition: function (x, y, roomName) {
            return {x, y, roomName, createFlag(name) { createdFlags.push(name); return name; }};
        },
        Game: {
            time: 1000, shard: {name: "shard2"}, cpu: {bucket: 10000},
            flags: {}, creeps: {}, rooms: {}, getObjectById: () => null,
            map: {
                getRoomLinearDistance(a, b) {
                    const pa = roomXY(a), pb = roomXY(b);
                    if (!pa || !pb) throw new Error("bad room");
                    return Math.max(Math.abs(pa[0] - pb[0]), Math.abs(pa[1] - pb[1]));
                },
                getRoomTerrain: () => ({get: () => 0}),
            },
        },
        Memory: {flags: {}, depositAbandon: {}},
        WORK: "work", CARRY: "carry", ATTACK: "attack", RANGED_ATTACK: "ranged_attack",
        MOVE: "move", HEAL: "heal", TOUGH: "tough",
        BODYPART_COST: {attack: 80, move: 50, heal: 250, ranged_attack: 150, carry: 50, tough: 10},
        FIND_HOSTILE_CREEPS: 101, FIND_STRUCTURES: 102, STRUCTURE_POWER_BANK: "powerBank",
        TERRAIN_MASK_WALL: 1, LOOK_CREEPS: "creeps", LOOK_STRUCTURES: "structures",
        OBSTACLE_OBJECT_TYPES: ["spawn", "extension"],
        RESOURCE_MIST: "mist",
        isSaveCpu: false,
        UtilsTask: {taskData: (taskName, _reg, data) => ({taskName, ...(data || {})}), task: () => ({})},
        StationHive: {trySpawn(home, _n, body, role, tasks) {
            spawns.push({body, role, tasks}); return "unit" + spawns.length;
        }},
        StationSources: {sourcePathTime: () => 5},
        StationObserver: {getClosedMyRoomName: () => HOME},
        ManagerFlags: {getFlagsByPrefix: () => flags}, StationLab: {}, StationCarry: {},
    };
    ctx.global = ctx;
    vm.runInNewContext(src, ctx, {filename: "strategy_deposits.js"});
    ctx.makeRoom = (name, hostiles, pb = false) => ({name, find: sel => sel === ctx.FIND_STRUCTURES
        ? (pb ? [{structureType: ctx.STRUCTURE_POWER_BANK, pos: {x: 30, y: 30, roomName: name}}] : [])
        : hostiles});
    return {ctx, spawns, flags, createdFlags};
}

function enemy(id, {work = 0, carry = 0, attack = 0, ranged = 0, heal = 0,
    owner = {username: "mikumiku"}, x = 20, y = 20, room = SPECIAL} = {}) {
    return {id, name: id, my: false, owner, pos: {x, y, roomName: room},
        getActiveBodyparts(t) {
            return t === "work" ? work : t === "carry" ? carry : t === "attack" ? attack
                : t === "ranged_attack" ? ranged : t === "heal" ? heal : 0;
        }};
}

function makeFlag(roomName) {
    return {name: `deposit_${HOME}_${roomName}_10_10`, memory: {roomName},
        pos: {x: 10, y: 10, roomName}, getNameSplit: () => ["deposit", HOME, roomName, "10", "10"],
        getRoomName: () => HOME,
        remove() { this.removed = true; }};
}

function smallHybrid(id = "hy1", roomName = NORMAL) {
    return {
        id, name: "a#B3D0C785", my: false, owner: {username: "mikumiku"},
        pos: {x: 20, y: 20, roomName},
        body: [
            {type: "tough", hits: 100, boost: "XGHO2"},
            {type: "ranged_attack", hits: 100, boost: "XKHO2"},
            {type: "ranged_attack", hits: 100, boost: "XKHO2"},
            {type: "heal", hits: 100, boost: "XLHO2"},
            {type: "move", hits: 100, boost: "XZHO2"},
        ],
        getActiveBodyparts(t) { return this.body.filter(p => p.type === t && p.hits > 0).length; },
    };
}

// 普通房：只有采集/运输爬 → 10A11M1H
{
    const {ctx, spawns} = load();
    const home = {name: HOME, my: true, energyAvailable: 12900, currentEnergyAvailable: 12900};
    const f = makeFlag(NORMAL);
    ctx.Game.rooms[HOME] = home;
    ctx.Game.rooms[NORMAL] = ctx.makeRoom(NORMAL, [
        enemy("m1", {work: 20, room: NORMAL}), enemy("h1", {carry: 6, room: NORMAL}),
    ]);
    ctx.StrategyDeposits.trySpawnDepositDefender(home, f);
    assert.equal(spawns.length, 1);
    assert.equal(spawns[0].role, "depositDefender");
    assert.equal(spawns[0].body.filter(p => p === "attack").length, 10);
    assert.equal(spawns[0].body.filter(p => p === "move").length, 11);
    assert.equal(spawns[0].body.filter(p => p === "heal").length, 1);
    assert.equal(f.memory.defender, "unit1");
}

// 普通房：非 Zortea 的武装大攻击爬不触发特殊小队（只按普通小偷判定）
{
    const {ctx, spawns} = load();
    const home = {name: HOME, my: true, energyAvailable: 12900, currentEnergyAvailable: 12900};
    const f = makeFlag(NORMAL);
    ctx.Game.rooms[HOME] = home;
    ctx.Game.rooms[NORMAL] = ctx.makeRoom(NORMAL, [
        enemy("pw", {attack: 25, room: NORMAL}), enemy("m1", {work: 20, room: NORMAL}),
    ]);
    ctx.StrategyDeposits.trySpawnDepositDefender(home, f);
    assert.equal(spawns.length, 1);
    assert.equal(spawns[0].role, "depositDefender", "普通房保持 10A 小守卫");
}

// Zortea 特殊房：遇到 Zortea → 纯远程 22R25M3H 单爬
{
    const {ctx, spawns} = load();
    const home = {name: HOME, my: true, energyAvailable: 12900, currentEnergyAvailable: 12900};
    const f = makeFlag(SPECIAL);
    ctx.Game.rooms[HOME] = home;
    ctx.Game.rooms[SPECIAL] = ctx.makeRoom(SPECIAL, [
        enemy("attacker-E29S31", {attack: 24, heal: 1, owner: ZORTEA, room: SPECIAL}),
        enemy("depositHarvester-E29S31", {work: 24, carry: 1, owner: ZORTEA, room: SPECIAL}),
    ]);
    ctx.StrategyDeposits.trySpawnDepositDefender(home, f);
    assert.equal(spawns.length, 1);
    assert.equal(spawns[0].role, "depositRangedGuard");
    assert.equal(spawns[0].body.filter(p => p === "ranged_attack").length, 22);
    assert.equal(spawns[0].body.filter(p => p === "move").length, 25);
    assert.equal(spawns[0].body.filter(p => p === "heal").length, 3);
    assert.equal(f.memory.rangedGuard, "unit1");
    assert.equal(f.memory.zorteaSeenAt, 1000, "记录每房遭遇时间");
    assert.ok(f.memory.zorteaSample.includes("attacker-E29S31"));
    ctx.Game.creeps.unit1 = {};
    ctx.StrategyDeposits.trySpawnDepositDefender(home, f);
    assert.equal(spawns.length, 1, "远程守卫存活时不重复派");
}

// Zortea 特殊房但只来了普通小偷：仍按普通 10A 小守卫
{
    const {ctx, spawns} = load();
    const home = {name: HOME, my: true, energyAvailable: 12900, currentEnergyAvailable: 12900};
    const f = makeFlag(SPECIAL);
    ctx.Game.rooms[HOME] = home;
    ctx.Game.rooms[SPECIAL] = ctx.makeRoom(SPECIAL, [enemy("m1", {work: 20, room: SPECIAL})]);
    ctx.StrategyDeposits.trySpawnDepositDefender(home, f);
    assert.equal(spawns.length, 1);
    assert.equal(spawns[0].role, "depositDefender", "没遇到 Zortea 就正常进行");
}

// 五格外即使遇到 Zortea 也不启用特殊小队（E37S30 距八格，按普通房）
{
    const {ctx, spawns} = load();
    const home = {name: HOME, my: true, energyAvailable: 12900, currentEnergyAvailable: 12900};
    const outside = "E37S30";
    const f = makeFlag(outside);
    ctx.Game.rooms[HOME] = home;
    ctx.Game.rooms[outside] = ctx.makeRoom(outside, [
        enemy("attacker-E29S31", {attack: 24, owner: ZORTEA, room: outside}),
        enemy("depositHarvester-E29S31", {work: 24, carry: 1, owner: ZORTEA, room: outside}),
    ]);
    ctx.StrategyDeposits.trySpawnDepositDefender(home, f);
    assert.equal(spawns.length, 1);
    assert.equal(spawns[0].role, "depositDefender", "五格外按普通流程");
}

// PB 房：deposit 与 PowerBank 独立 —— 有小偷走 10A11M1H，没小偷不派坦克
{
    const {ctx, spawns} = load();
    const home = {name: HOME, my: true, energyAvailable: 12900, currentEnergyAvailable: 12900};
    const f = makeFlag(NORMAL);
    ctx.Game.rooms[HOME] = home;
    ctx.Game.rooms[NORMAL] = ctx.makeRoom(NORMAL, [
        enemy("m1", {work: 20, room: NORMAL}), enemy("h1", {carry: 6, room: NORMAL}),
    ], true);
    ctx.StrategyDeposits.trySpawnDepositDefender(home, f);
    assert.equal(spawns.length, 1, "房里恰好有 PB 不改变 deposit 防守");
    assert.equal(spawns[0].role, "depositDefender", "deposit 一律 10A11M1H");
    assert.equal(spawns[0].body.filter(p => p === "attack").length, 10);
    assert.equal(spawns[0].body.filter(p => p === "move").length, 11);
    assert.equal(spawns[0].body.filter(p => p === "heal").length, 1);

    const empty = load();
    const f2 = makeFlag(NORMAL);
    empty.ctx.Game.rooms[HOME] = home;
    empty.ctx.Game.rooms[NORMAL] = empty.ctx.makeRoom(NORMAL, [], true);
    empty.ctx.StrategyDeposits.trySpawnDepositDefender(home, f2);
    assert.equal(empty.spawns.length, 0, "只有 PB、没有小偷 → deposit 不派任何爬");
    assert.equal(f2.memory.meleeTank, undefined);
}

// 源码 pin：deposit 模块不再保留 PB 坦克小队（已移交给 PB 模块的 Zortea 小队）
{
    assert.ok(!src.includes("depositMeleeTank") && !src.includes("depositMeleeHealer"),
        "deposit 模块不得再包含 PB 坦克/奶角色");
    assert.ok(!src.includes("trySpawnDepositMeleeSquad"));
}

// 小守卫：采集爬优先、大攻击不选、杀完 range3~4 驻守
{
    const {ctx} = load();
    const f = makeFlag(SPECIAL);
    ctx.Game.flags[f.name] = f;
    let attackTarget, moveCall, sentHome = false;
    const miner = enemy("m1", {work: 20, x: 11, y: 10, room: SPECIAL});
    const power = enemy("pw", {attack: 25, x: 12, y: 10, room: SPECIAL});
    ctx.Game.rooms[SPECIAL] = ctx.makeRoom(SPECIAL, [power, miner]);
    ctx.StrategyDeposits.sendDepositCreepHome = () => { sentHome = true; };
    const creep = {
        name: "defender1", hits: 1000, hitsMax: 2200, ticksToLive: 1000,
        pos: {x: 10, y: 10, roomName: SPECIAL,
            getRangeTo(p) { const o = p.pos || p; return Math.max(Math.abs(this.x - o.x), Math.abs(this.y - o.y)); },
            isNearTo: () => true},
        headTask: () => ({taskName: "depositDefender", room: SPECIAL, flagName: f.name}),
        getActiveBodyparts: () => 1,
        attack: t => { attackTarget = t; }, moveTo: (t, o) => { moveCall = [t, o]; }, heal: () => {},
    };
    ctx.Creep.prototype.depositDefender.call(creep);
    assert.equal(attackTarget, miner, "小守卫优先打采集爬，不碰大攻击爬");
    ctx.Game.rooms[SPECIAL] = ctx.makeRoom(SPECIAL, [power]);
    attackTarget = undefined; moveCall = undefined;
    ctx.Creep.prototype.depositDefender.call(creep);
    assert.equal(sentHome, false, "无目标时驻守");
    assert.ok(moveCall && moveCall[1].range === 3, "驻守到 deposit range 3（不在 2 格内）");
    creep.pos.x = 13;
    moveCall = undefined;
    ctx.Creep.prototype.depositDefender.call(creep);
    assert.equal(moveCall, undefined, "range 3 时原地驻守");
    creep.ticksToLive = 150;
    ctx.Creep.prototype.depositDefender.call(creep);
    assert.equal(sentHome, true, "TTL <= 200 回家回收");
}

// 远程守卫：敌方 ATTACK 优先；被近战贴到 2 格内先退（风筝），无目标 range3 驻守
{
    const {ctx} = load();
    const f = makeFlag(SPECIAL);
    ctx.Game.flags[f.name] = f;
    let attackTarget, moveDir, moveCall, sentHome = false;
    const power = enemy("pw", {attack: 24, x: 11, y: 10, room: SPECIAL});
    const miner = enemy("m1", {work: 24, x: 12, y: 10, room: SPECIAL});
    ctx.Game.rooms[SPECIAL] = ctx.makeRoom(SPECIAL, [miner, power]);
    ctx.StrategyDeposits.sendDepositCreepHome = () => { sentHome = true; };
    const creep = {
        name: "guard1", hits: 5000, hitsMax: 5000, ticksToLive: 1000,
        room: {name: SPECIAL},
        pos: {x: 10, y: 10, roomName: SPECIAL,
            getRangeTo(p) { const o = p.pos || p; return Math.max(Math.abs(this.x - o.x), Math.abs(this.y - o.y)); },
            inRangeTo: () => true, isNearTo: () => false},
        headTask: () => ({taskName: "depositRangedGuard", room: SPECIAL, flagName: f.name}),
        getActiveBodyparts(t) { return t === "ranged_attack" ? 22 : t === "heal" ? 3 : 0; },
        rangedAttack: t => { attackTarget = t; }, heal: () => {},
        move: d => { moveDir = d; }, moveTo: (t, o) => { moveCall = [t, o]; },
    };
    ctx.Creep.prototype.depositRangedGuard.call(creep);
    assert.equal(attackTarget, power, "远程守卫优先攻击敌方 ATTACK");
    assert.ok(moveDir !== undefined, "近战贴身时先退（风筝）");
    ctx.Game.rooms[SPECIAL] = ctx.makeRoom(SPECIAL, [], true);
    attackTarget = undefined; moveDir = undefined;
    ctx.Creep.prototype.depositRangedGuard.call(creep);
    assert.equal(attackTarget, undefined, "无敌人时不打 PB");
    assert.ok(moveCall && moveCall[1].range === 3, "无目标时驻守 range 3");
    creep.ticksToLive = 250;
    ctx.Creep.prototype.depositRangedGuard.call(creep);
    assert.equal(sentHome, true, "TTL <= 300 回家回收");
}

// 特殊房：远程守卫优先于采集/运输爬；守卫未孵出前本轮不放行补员
{
    const {ctx, spawns} = load();
    const home = {name: HOME, my: true, energyAvailable: 1000, currentEnergyAvailable: 1000};
    const f = makeFlag(SPECIAL);
    ctx.Game.rooms[HOME] = home;
    assert.equal(ctx.StrategyDeposits.trySpawnDepositGuardFirst(home, f), true,
        "能量不足时也必须返回 true，先挡住采集/运输");
    assert.equal(spawns.length, 0, "没钱就不生，但补员要继续等守卫");

    home.energyAvailable = home.currentEnergyAvailable = 12900;
    assert.equal(ctx.StrategyDeposits.trySpawnDepositGuardFirst(home, f), true);
    assert.equal(spawns.length, 1, "先孵远程守卫");
    assert.equal(spawns[0].role, "depositRangedGuard");
    assert.equal(f.memory.rangedGuard, "unit1");

    ctx.Game.creeps.unit1 = {};
    assert.equal(ctx.StrategyDeposits.trySpawnDepositGuardFirst(home, f), false,
        "守卫（含 spawning）存活后才放行采集/运输");
    assert.equal(spawns.length, 1, "不重复孵守卫");

    const nf = makeFlag(NORMAL);
    assert.equal(ctx.StrategyDeposits.trySpawnDepositGuardFirst(home, nf), false,
        "五格外的普通房不受守卫优先闸门影响");
    assert.equal(spawns.length, 1);

    // 源码 pin：exec 里守卫闸门必须先于 deposit 采集/运输补员
    const guardIdx = src.indexOf("pro.trySpawnDepositGuardFirst(room, flag)");
    const harIdx = src.indexOf("pro.trySpawnHarDeposits(room, flag.memory, needBoost)");
    assert.ok(guardIdx > 0 && harIdx > guardIdx,
        "trySpawnDepositGuardFirst 必须排在 trySpawnHarDeposits 之前");
}

// 用户 2026-12-09：小一体机（远程+奶+强化）还活着 → 不采集、不防守、撤任务，
// 且本次 deposit 消失前不再重建（不要一直送爬）
{
    const {ctx, flags, createdFlags} = load();
    ctx.Game.rooms[HOME] = {name: HOME, my: true};
    const room = ctx.makeRoom(NORMAL, [smallHybrid()]);
    ctx.Game.rooms[NORMAL] = room;
    ctx.StrategyDeposits.sendDepositCreepHome = () => { ctx._sentHome = (ctx._sentHome || 0) + 1; };

    // 1) 看到它还活着：不建新任务
    ctx.StrategyDeposits.createOrUpdateDepositMission(NORMAL, {x: 10, y: 10, disappearTime: 9000, lastCooldown: 0});
    assert.equal(createdFlags.length, 0, "小一体机在场 → 不建 deposit 任务");

    // 2) 已有任务：撤旗 + 送爬回家 + 记录 abandon（到本次 deposit 消失）
    const f = makeFlag(NORMAL);
    f.memory.disappearTime = 9000;
    flags.push(f);
    ctx.Game.creeps = {h1: {name: "h1", headTask: () => ({taskName: "harvestDeposit", flagName: f.name})}};
    ctx.StrategyDeposits.cleanFlag();
    assert.equal(f.removed, true, "小一体机在场 → 撤旗");
    assert.equal(ctx._sentHome, 1, "在岗/在途爬全部送回家");
    assert.equal(ctx.Memory.depositAbandon[NORMAL], 9000, "本次 deposit 内不再重建");

    // 3) 它离开视野（房间不再看到它）也不重建
    ctx.Game.rooms[NORMAL] = ctx.makeRoom(NORMAL, []);
    ctx.StrategyDeposits.createOrUpdateDepositMission(NORMAL, {x: 10, y: 10, disappearTime: 9000, lastCooldown: 0});
    assert.equal(createdFlags.length, 0, "abandon 窗口内不重建（不要一直送爬）");

    // 4) deposit 过期后窗口失效，正常恢复
    ctx.Game.time = 9001;
    ctx.StrategyDeposits.createOrUpdateDepositMission(NORMAL, {x: 10, y: 10, disappearTime: 20000, lastCooldown: 0});
    assert.equal(createdFlags.length, 1, "窗口过期后正常建任务");
}

// 负对照：普通远程小偷（无奶/无强化）不触发放弃
{
    const {ctx, flags} = load();
    ctx.Game.rooms[HOME] = {name: HOME, my: true};
    const thief = {
        id: "t1", name: "x", my: false, owner: {username: "mikumiku"}, pos: {x: 9, y: 9, roomName: NORMAL},
        body: [{type: "ranged_attack", hits: 100}, {type: "move", hits: 100}],
        getActiveBodyparts(t) { return this.body.filter(p => p.type === t && p.hits > 0).length; },
    };
    ctx.Game.rooms[NORMAL] = ctx.makeRoom(NORMAL, [thief]);
    const f = makeFlag(NORMAL);
    f.memory.disappearTime = 9000;
    f.memory.lastCooldown = 0;
    flags.push(f);
    ctx.StrategyDeposits.cleanFlag();
    assert.notEqual(f.removed, true, "普通远程小偷不触发撤旗");
    assert.equal(ctx.Memory.depositAbandon[NORMAL], undefined);
}

// 远程守卫不强化（用户 2026-12-09）
{
    const {ctx, spawns} = load();
    ctx.StationLab = {
        boostAble: () => true,
        boostAbleLevel: () => 0,
        generatorBoostResTask: () => ({head: () => ({taskName: "boost"})}),
    };
    ctx.global.StationLab = ctx.StationLab;
    const home = {name: HOME, my: true, energyAvailable: 12900, currentEnergyAvailable: 12900};
    const f = makeFlag(SPECIAL);
    ctx.Game.rooms[HOME] = home;
    ctx.Game.rooms[SPECIAL] = ctx.makeRoom(SPECIAL, [
        enemy("attacker-E29S31", {attack: 24, owner: ZORTEA, room: SPECIAL}),
    ]);
    ctx.StrategyDeposits.trySpawnDepositDefender(home, f);
    assert.equal(spawns.length, 1);
    assert.equal(spawns[0].role, "depositRangedGuard");
    assert.equal(spawns[0].tasks.length, 1, "远程守卫任务栈只有本体，不带强化");
    assert.equal(spawns[0].tasks[0].taskName, "depositRangedGuard");
}

// 已有远程守卫：不再派 10A 近战；在岗近战召回
{
    const {ctx, spawns} = load();
    const home = {name: HOME, my: true, energyAvailable: 12900, currentEnergyAvailable: 12900};
    const f = makeFlag(SPECIAL);
    f.memory.rangedGuard = "guard1";
    f.memory.defender = "melee1";
    ctx.Game.creeps.guard1 = {};
    ctx.Game.creeps.melee1 = {name: "melee1"};
    let recalled = null;
    ctx.StrategyDeposits.sendDepositCreepHome = creep => { recalled = creep; };
    ctx.Game.rooms[HOME] = home;
    ctx.Game.rooms[SPECIAL] = ctx.makeRoom(SPECIAL, [enemy("thief", {work: 20, room: SPECIAL})]);
    ctx.StrategyDeposits.trySpawnDepositDefender(home, f);
    assert.equal(recalled && recalled.name, "melee1", "远程守卫在岗时近战小守卫应召回");
    assert.equal(f.memory.defender, undefined);
    assert.equal(spawns.length, 0, "有远程守卫就不再派近战");
}

// 风筝：先开火，再退到没被友军占用的更远格子
{
    const {ctx} = load();
    const f = makeFlag(SPECIAL);
    ctx.Game.flags[f.name] = f;
    let moveDir, attackTarget;
    const power = enemy("pw", {attack: 24, x: 11, y: 10, room: SPECIAL});
    ctx.Game.rooms[SPECIAL] = ctx.makeRoom(SPECIAL, [power]);
    const creep = {
        name: "guard2", hits: 5000, hitsMax: 5000, ticksToLive: 1000,
        room: {
            name: SPECIAL,
            lookForAt(type, x, y) {
                return type === "creeps" && x === 9 && y === 9 ? [{name: "friendly"}] : [];
            },
        },
        pos: {
            x: 10, y: 10, roomName: SPECIAL,
            getRangeTo(p) { const o = p.pos || p; return Math.max(Math.abs(this.x - o.x), Math.abs(this.y - o.y)); },
            inRangeTo: () => true, isNearTo: () => false,
        },
        headTask: () => ({taskName: "depositRangedGuard", room: SPECIAL, flagName: f.name}),
        getActiveBodyparts(t) { return t === "ranged_attack" ? 22 : t === "heal" ? 3 : 0; },
        rangedAttack: t => { attackTarget = t; }, heal: () => {},
        move: d => { moveDir = d; }, moveTo: () => {},
    };
    ctx.Creep.prototype.depositRangedGuard.call(creep);
    assert.equal(attackTarget, power, "被贴身也要先开火");
    assert.equal(moveDir, 7, "最佳格 (9,9) 被友军占用时退到 (9,10)（LEFT），不能撞人");
}

console.log("deposit defender checks passed");
