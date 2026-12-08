/**
 * deposit 守卫（用户 2026-12-08）：发现敌方采集/运输爬就派 10A11M1H；
 * 优先 WORK 采集爬，其次 CARRY 运输爬；不追大攻击爬；杀完在 deposit
 * 3~4 格外驻守（不在 2 格内堵路），旗撤/TTL 低才回家。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const src = fs.readFileSync(path.join(__dirname, "../modules/strategy_deposits.js"), "utf8");
const HOME = "E41S29";
const TARGET = "E40S33";

function load() {
    const spawns = [];
    const ctx = {
        console,
        Creep: function () {},
        RoomPosition: function (x, y, roomName) { return {x, y, roomName}; },
        Game: {
            time: 1000, shard: {name: "shard2"}, cpu: {bucket: 10000},
            flags: {}, creeps: {}, rooms: {},
            getObjectById: () => null,
        },
        Memory: {flags: {}},
        WORK: "work", CARRY: "carry", ATTACK: "attack", RANGED_ATTACK: "ranged_attack",
        MOVE: "move", HEAL: "heal",
        FIND_HOSTILE_CREEPS: 101,
        RESOURCE_MIST: "mist",
        isSaveCpu: false,
        UtilsTask: {taskData: (taskName, _reg, data) => ({taskName, ...(data || {})}), task: () => ({})},
        StationHive: {
            trySpawn(home, _name, body, role, tasks) {
                spawns.push({home, body, role, tasks});
                return "defender1";
            },
        },
        StationSources: {sourcePathTime: () => 5},
        StationObserver: {}, ManagerFlags: {}, StationLab: {}, StationCarry: {},
    };
    ctx.global = ctx;
    vm.runInNewContext(src, ctx, {filename: "strategy_deposits.js"});
    return {ctx, spawns};
}

function enemy(id, {work = 0, carry = 0, attack = 0, ranged = 0, username = "mikumiku", x = 20, y = 20} = {}) {
    return {
        id, my: false, owner: {username}, pos: {x, y, roomName: TARGET},
        getActiveBodyparts(type) {
            if (type === "work") return work;
            if (type === "carry") return carry;
            if (type === "attack") return attack;
            if (type === "ranged_attack") return ranged;
            return 0;
        },
    };
}

function makeFlag() {
    return {
        name: `deposit_${HOME}_${TARGET}_10_10`, memory: {roomName: TARGET},
        pos: {x: 10, y: 10, roomName: TARGET},
        getNameSplit: () => ["deposit", HOME, TARGET, "10", "10"],
        getRoomName: () => HOME,
    };
}

{
    const {ctx, spawns} = load();
    const home = {name: HOME, my: true};
    const f = makeFlag();
    const miner = enemy("m1", {work: 20});
    const hauler = enemy("h1", {carry: 6});
    const power = enemy("pw", {attack: 25});
    ctx.Game.rooms[HOME] = home;
    ctx.Game.rooms[TARGET] = {name: TARGET, find: () => [power, hauler, miner]};
    ctx.StrategyDeposits.trySpawnDepositDefender(home, f);
    assert.equal(spawns.length, 1, "有采集/运输爬必须派守卫");
    const body = spawns[0].body;
    assert.equal(body.filter(p => p === "attack").length, 10);
    assert.equal(body.filter(p => p === "move").length, 11);
    assert.equal(body.filter(p => p === "heal").length, 1);
    assert.equal(spawns[0].role, "depositDefender");
    assert.equal(spawns[0].tasks[0].flagName, f.name);
    assert.equal(f.memory.defender, "defender1");

    ctx.Game.creeps.defender1 = {};
    ctx.StrategyDeposits.trySpawnDepositDefender(home, f);
    assert.equal(spawns.length, 1, "同一旗同时只派一只");

    // 只有 NPC / 大攻击爬：不派
    delete f.memory.defender;
    ctx.Game.creeps = {};
    ctx.Game.rooms[TARGET] = {name: TARGET, find: () => [
        enemy("inv", {work: 20, username: "Invader"}),
        enemy("sys", {work: 20, username: "Screeps"}),
        power,
    ]};
    ctx.StrategyDeposits.trySpawnDepositDefender(home, f);
    assert.equal(spawns.length, 1, "NPC/纯大攻击爬不算抢矿，不派守卫");

    // 只有运输爬也要派（清掉 300 tick 死亡冷却，模拟旧守卫已不在）
    f.memory.defenderAt = 0;
    ctx.Game.rooms[TARGET] = {name: TARGET, find: () => [hauler]};
    ctx.StrategyDeposits.trySpawnDepositDefender(home, f);
    assert.equal(spawns.length, 2, "只有运输爬也应派守卫");
}

{
    const {ctx} = load();
    const f = makeFlag();
    let attackTarget, moveCall, sentHome = false, healed = false;
    const miner = enemy("m1", {work: 20, x: 11, y: 10});
    const power = enemy("pw", {attack: 25, x: 12, y: 10});
    const hauler = enemy("h1", {carry: 6, x: 20, y: 20});
    ctx.Game.flags[f.name] = f;
    ctx.StrategyDeposits.sendDepositCreepHome = () => { sentHome = true; };
    const creep = {
        name: "defender1", hits: 1000, hitsMax: 2200, ticksToLive: 1000,
        pos: {
            x: 10, y: 10, roomName: TARGET,
            getRangeTo(p) { const o = p.pos || p; return Math.max(Math.abs(this.x - o.x), Math.abs(this.y - o.y)); },
            isNearTo: () => true,
        },
        headTask: () => ({taskName: "depositDefender", room: TARGET, flagName: f.name}),
        getActiveBodyparts: () => 1,
        attack: target => { attackTarget = target; },
        moveTo: (target, opts) => { moveCall = [target, opts]; },
        heal: () => { healed = true; },
    };
    // 优先级：WORK 采集爬优先于 CARRY 运输爬，且不选大攻击爬
    ctx.Game.rooms[TARGET] = {name: TARGET, find: () => [power, hauler, miner]};
    ctx.Creep.prototype.depositDefender.call(creep);
    assert.equal(attackTarget, miner, "优先攻击 WORK 采集爬，不碰大攻击爬");

    // 没有抢矿者：在 deposit 3~4 格外驻守，不回收
    ctx.Game.rooms[TARGET] = {name: TARGET, find: () => [power]};
    attackTarget = undefined; moveCall = undefined; healed = false;
    ctx.Creep.prototype.depositDefender.call(creep);
    assert.equal(sentHome, false, "无目标时驻守而不是回收");
    assert.ok(moveCall && moveCall[1].range === 3, "驻守应到 deposit range 3（不在 2 格内堵路）");

    // 已经在 range 3：原地驻守
    creep.pos.x = 13; creep.pos.y = 10; // range 3
    moveCall = undefined;
    ctx.Creep.prototype.depositDefender.call(creep);
    assert.equal(moveCall, undefined, "range 3 时原地驻守");

    // TTL 低：回家回收
    creep.ticksToLive = 150;
    ctx.Creep.prototype.depositDefender.call(creep);
    assert.equal(sentHome, true, "TTL <= 200 时回家回收");

    // 旗没了：回家回收
    delete ctx.Game.flags[f.name];
    sentHome = false;
    creep.popTask = () => ({addTask() { return this; }, execLastTask() { return this; }});
    ctx.Creep.prototype.depositDefender.call(creep);
    assert.equal(sentHome, false); // 旗没了走 popTask/recycle，不走 sendDepositCreepHome
}

console.log("deposit defender checks passed");
