/**
 * deposit 守卫（用户 2026-12-09 最终版）：
 *   - 普通房（不在 E29S31 五格内）：只对采集/运输爬派 10A11M1H，杀完 range3~4 驻守；
 *   - Zortea 特殊房（E29S31 五格内，实况 E31S30）：遇到 Zortea 派纯远程
 *     22R25M3H 单爬（不配奶），风筝敌方近战；
 *   - PB 房：2×XGHO2 TOUGH+25M+22A+1H 坦克 + 1R19H20M 奶，先清敌再打 PB。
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
    const ctx = {
        console,
        Creep: function () {},
        RoomPosition: function (x, y, roomName) { return {x, y, roomName}; },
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
        Memory: {flags: {}},
        WORK: "work", CARRY: "carry", ATTACK: "attack", RANGED_ATTACK: "ranged_attack",
        MOVE: "move", HEAL: "heal", TOUGH: "tough",
        BODYPART_COST: {attack: 80, move: 50, heal: 250, ranged_attack: 150, carry: 50, tough: 10},
        FIND_HOSTILE_CREEPS: 101, FIND_STRUCTURES: 102, STRUCTURE_POWER_BANK: "powerBank",
        TERRAIN_MASK_WALL: 1,
        RESOURCE_MIST: "mist",
        isSaveCpu: false,
        UtilsTask: {taskData: (taskName, _reg, data) => ({taskName, ...(data || {})}), task: () => ({})},
        StationHive: {trySpawn(home, _n, body, role, tasks) {
            spawns.push({body, role, tasks}); return "unit" + spawns.length;
        }},
        StationSources: {sourcePathTime: () => 5},
        StationObserver: {}, ManagerFlags: {}, StationLab: {}, StationCarry: {},
    };
    ctx.global = ctx;
    vm.runInNewContext(src, ctx, {filename: "strategy_deposits.js"});
    ctx.makeRoom = (name, hostiles, pb = false) => ({name, find: sel => sel === ctx.FIND_STRUCTURES
        ? (pb ? [{structureType: ctx.STRUCTURE_POWER_BANK, pos: {x: 30, y: 30, roomName: name}}] : [])
        : hostiles});
    return {ctx, spawns};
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
        getRoomName: () => HOME};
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

// PB 房：先 2×XGHO2 TOUGH+25M+22A+1H 坦克，再 1R19H20M 奶
{
    const {ctx, spawns} = load();
    const home = {name: HOME, my: true, energyAvailable: 12900, currentEnergyAvailable: 12900};
    const f = makeFlag(NORMAL);
    ctx.Game.rooms[HOME] = home;
    ctx.Game.rooms[NORMAL] = ctx.makeRoom(NORMAL, [], true);
    ctx.StrategyDeposits.trySpawnDepositDefender(home, f);
    assert.equal(spawns.length, 1, "PB 先派坦克");
    assert.equal(spawns[0].role, "depositMeleeTank");
    assert.equal(spawns[0].body.filter(p => p === "tough").length, 2);
    assert.equal(spawns[0].body.filter(p => p === "move").length, 25);
    assert.equal(spawns[0].body.filter(p => p === "attack").length, 23);
    assert.equal(spawns[0].body.filter(p => p === "heal").length, 0, "专职奶跟队，坦克不带 HEAL");
    assert.equal(f.memory.meleeTank, "unit1");

    ctx.Game.creeps.unit1 = {};
    ctx.StrategyDeposits.trySpawnDepositDefender(home, f);
    assert.equal(spawns.length, 2, "坦克存活后补奶");
    assert.equal(spawns[1].role, "depositMeleeHealer");
    assert.equal(spawns[1].body.filter(p => p === "ranged_attack").length, 1);
    assert.equal(spawns[1].body.filter(p => p === "move").length, 20);
    assert.equal(spawns[1].body.filter(p => p === "heal").length, 19);
    assert.equal(f.memory.meleeHealer, "unit2");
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

// PB 坦克/奶：坦克清完敌打 PB，奶只奶坦克不碰 PB
{
    const {ctx} = load();
    const f = makeFlag(NORMAL);
    f.memory.meleeTank = "tank1";
    f.memory.meleeHealer = "heal1";
    ctx.Game.flags[f.name] = f;
    let attackTarget, healTarget, sentHome = false;
    const pb = {structureType: "powerBank", pos: {x: 10, y: 10, roomName: NORMAL}};
    ctx.Game.rooms[NORMAL] = {name: NORMAL, find: sel => sel === ctx.FIND_STRUCTURES ? [pb] : []};
    ctx.StrategyDeposits.sendDepositCreepHome = () => { sentHome = true; };
    const tank = {
        name: "tank1", hits: 4000, hitsMax: 5000, ticksToLive: 1000,
        pos: {x: 10, y: 10, roomName: NORMAL, isNearTo: () => true, getRangeTo: () => 1},
        headTask: () => ({taskName: "depositMeleeTank", room: NORMAL, flagName: f.name}),
        getActiveBodyparts(t) { return t === "attack" ? 23 : 0; },
        attack: t => { attackTarget = t; }, heal: () => {}, moveTo: () => {},
    };
    ctx.Game.creeps.tank1 = tank;
    ctx.Creep.prototype.depositMeleeTank.call(tank);
    assert.equal(attackTarget, pb, "清完敌人后打 PB");
    const healer = {
        name: "heal1", hits: 4000, hitsMax: 4000, ticksToLive: 1000,
        pos: {x: 10, y: 10, roomName: NORMAL, isNearTo: () => true, inRangeTo: () => true,
            getRangeTo: () => 1},
        headTask: () => ({taskName: "depositMeleeHealer", room: NORMAL, flagName: f.name, tank: "tank1"}),
        getActiveBodyparts(t) { return t === "heal" ? 19 : 0; },
        heal: t => { healTarget = t; }, rangedHeal: () => {}, moveTo: () => {},
    };
    ctx.Creep.prototype.depositMeleeHealer.call(healer);
    assert.equal(healTarget, tank, "奶坦克");
    assert.equal(attackTarget, pb, "奶不攻击 PB");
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

console.log("deposit defender checks passed");
