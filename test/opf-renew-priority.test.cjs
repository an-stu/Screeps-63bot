const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const prototypeSource = fs.readFileSync(path.join(root, "modules/prototype_powerCreep.js"), "utf8");
const strategySource = fs.readFileSync(path.join(root, "modules/strategy_factoryPowerCreep.js"), "utf8");

function make({
    ttl = 800,
    minCpu = false,
    near = false,
    taskNames = [],
    currentRoomName = "E53S21",
    homeRoomName = "E53S21",
    currentShard = "shard3",
    pcShard = currentShard,
    cooldownAt,
    now = 1000,
    powerSpawn = {},
    roomOwned = true,
    flagName,
    flagPrefix = "OPF",
    flagPcName = "P7",
    pcName = "P7",
    pcRole = "OPF",
    pcHome = homeRoomName,
    nuke = false,
    serviceRelief = false,
} = {}) {
    const calls = {move: [], renew: [], spawn: [], generate: 0, factoryNeed: 0,
        serviceRelief: 0, execLastTask: 0, popTask: 0, hint: []};
    const ctx = {
        Creep: function () {},
        PowerCreep: function () {},
        _: {keys: Object.keys},
        Game: {time: 1000, shard: {name: currentShard}, powerCreeps: {}},
        Memory: {crossShardGarrisons: {}},
        LOCAL_SHARD_NAME: "shard3",
        MIN_CPU: minCpu,
        PWR_GENERATE_OPS: 1,
        PWR_OPERATE_FACTORY: 19,
        RESOURCE_OPS: "ops",
        POWER_INFO: {1: {effect: [1, 2], ops: 1}},
        OK: 0,
        ERR_NOT_IN_RANGE: -9,
        ERR_BUSY: -4,
        STRUCTURE_POWER_SPAWN: "powerSpawn",
        Date: {now: () => now},
        Logger: {log: (...args) => calls.hint.push(args)},
        HelperError: {catchError: fn => fn()},
        ManagerFlags: {getFlagsByPrefix: () => [flag]},
        UtilsTask: {taskData: taskName => ({taskName})},
        StationFactory: {needPower: () => { calls.factoryNeed++; return false; }},
        StationDefense: {nukeEvacActive: () => nuke},
    };
    ctx.global = ctx;
    ctx.Creep.prototype.addTask = function (tasks) {
        const list = Array.isArray(tasks) ? tasks : [tasks];
        this.memory.tasks.push(...list);
        return this;
    };
    vm.createContext(ctx);
    vm.runInContext(`(()=>{${prototypeSource}\n})();`, ctx, {filename: "prototype_powerCreep.js"});

    const room = {name: homeRoomName, my: roomOwned, factory: {id: "factory"}, storage: {id: "storage"}};
    if (powerSpawn !== null) {
        room.powerSpawn = Object.assign({id: "ps", my: true, structureType: "powerSpawn",
            isActive: () => true}, powerSpawn);
        room.powerSpawn.room = room;
    }
    const pc = Object.assign(new ctx.PowerCreep(), {
        name: pcName,
        my: true,
        shard: pcShard,
        ticksToLive: ttl,
        spawnCooldownTime: cooldownAt,
        memory: {role: pcRole, roomName: pcHome, tasks: taskNames.map(taskName => ({taskName}))},
        powers: {[ctx.PWR_OPERATE_FACTORY]: {level: 1, cooldown: 0}},
        store: {ops: 500, getFreeCapacity: () => 1000},
        room: {name: currentRoomName, getHostileCreeps: () => []},
        pos: {roomName: currentRoomName, isNearTo: () => near},
        mainRoom: () => room,
        moveTo(target, options) { calls.move.push({target, options}); return 0; },
        renew(target) { calls.renew.push(target); return this.renewResult ?? ctx.OK; },
        spawn(target) { calls.spawn.push(target); return ctx.OK; },
        needGenerateOps() { calls.generate++; return false; },
        generateOps() {},
        isFree() { return this.memory.tasks.length === 0; },
        popTask() { calls.popTask++; this.memory.tasks.pop(); return this; },
        execLastTask() { calls.execLastTask++; return this; },
        headTask() { return this.memory.tasks.at(-1); },
        needGetOps: () => false,
        getRoomOps() {},
        needOpExt: () => false,
        needOpStorage: () => false,
        needOpSource: () => false,
        needOpSpawn: () => false,
        needOpTower: () => false,
        needOpPowerSpawn: () => false,
        needOpMineral: () => false,
        needSaveOps: () => false,
        saveRoomOps() {},
        serviceReliefSpawn() { calls.serviceRelief++; return serviceRelief; },
    });
    ctx.Game.powerCreeps[pcName] = pc;
    const flag = {
        name: flagName === undefined ? `OPF_${flagPcName}` : flagName,
        room,
        pos: {roomName: homeRoomName},
        memory: {},
        getNameSplit: () => [flagPrefix, flagPcName],
    };
    vm.runInContext(`(()=>{${strategySource}\n})();`, ctx, {filename: "strategy_factoryPowerCreep.js"});
    return {ctx, pc, room, flag, calls};
}

// MIN_CPU cannot rely on the normal PC task executor. Renew directly while
// retaining the interrupted work, and never pile up renew tasks on retries.
{
    const env = make({minCpu: true, currentRoomName: "E52S21", taskNames: ["OpSource", "goToNearPop"]});
    for (let i = 0; i < 4; i++) env.ctx.StrategyFactoryPowerCreep.execRoom(env.flag);
    assert.equal(env.calls.move.length, 4, "same-shard OPF returns directly toward its home PowerSpawn");
    assert.equal(env.calls.renew.length, 0);
    assert.deepEqual(env.pc.memory.tasks.map(t => t.taskName), ["OpSource", "goToNearPop"]);
    assert.equal(env.calls.execLastTask, 0, "MIN_CPU renewal does not depend on execLastTask");
    assert.equal(env.calls.generate, 0, "renewal wins before ordinary ops generation");
}

{
    const env = make({minCpu: true, near: true, taskNames: ["OpSource"]});
    env.ctx.StrategyFactoryPowerCreep.execRoom(env.flag);
    assert.equal(env.calls.renew.length, 1, "adjacent low-CPU PC renews directly");
    assert.deepEqual(env.pc.memory.tasks.map(t => t.taskName), ["OpSource"]);
    assert.equal(env.calls.execLastTask, 0);
}

// Normal mode promotes a single renewal task over a wedged task, then resumes
// the original task after renewMainRoom succeeds.
{
    const env = make({near: true, taskNames: ["OpSource", "goToNearPop"]});
    env.ctx.StrategyFactoryPowerCreep.execRoom(env.flag);
    env.ctx.StrategyFactoryPowerCreep.execRoom(env.flag);
    assert.deepEqual(env.pc.memory.tasks.map(t => t.taskName), ["OpSource", "goToNearPop", "renewMainRoom"]);
    assert.equal(env.calls.generate, 0, "renewal precedes free ops generation");
    env.pc.renewMainRoom();
    assert.equal(env.calls.renew.length, 1);
    assert.deepEqual(env.pc.memory.tasks.map(t => t.taskName), ["OpSource", "goToNearPop"]);
    assert.equal(env.calls.execLastTask, 1, "prior recoverable task resumes after renewal");
}

// A same-shard PC that is outside its home room still receives a single
// resumable renewal task, which routes back through the real renewal method.
{
    const env = make({currentRoomName: "E52S21", taskNames: ["OpSource"]});
    env.ctx.StrategyFactoryPowerCreep.execRoom(env.flag);
    assert.deepEqual(env.pc.memory.tasks.map(t => t.taskName), ["OpSource", "renewMainRoom"]);
    env.pc.renewMainRoom();
    assert.equal(env.calls.move.length, 1);
    assert.equal(env.calls.move[0].target, env.room.powerSpawn);
}

// Foreign-shard, mismatched-flag, unowned-room, missing-spawn and inactive
// PowerSpawn cases cannot renew or respawn the mapped PC.
for (const options of [
    {pcShard: "shard2"},
    {flagName: "OPF_other_P7"},
    {flagPrefix: "OTHER"},
    {roomOwned: false},
    {powerSpawn: null},
    {powerSpawn: {my: false}},
    {powerSpawn: {isActive: () => false}},
]) {
    const env = make(options);
    env.ctx.StrategyFactoryPowerCreep.execRoom(env.flag);
    assert.equal(env.calls.renew.length, 0, JSON.stringify(options));
    assert.equal(env.calls.move.length, 0, JSON.stringify(options));
    assert.equal(env.pc.memory.tasks.length, 0, JSON.stringify(options));
}

// Nuclear evacuation suppresses renewal and respawn attempts.
{
    const active = make({minCpu: true, near: true, nuke: true});
    active.ctx.StrategyFactoryPowerCreep.execRoom(active.flag);
    assert.equal(active.calls.renew.length, 0);
    assert.equal(active.calls.move.length, 0);
    assert.equal(active.pc.memory.tasks.length, 0);

    const dead = make({ttl: 0, cooldownAt: 900, now: 1000, nuke: true});
    dead.ctx.StrategyFactoryPowerCreep.execRoom(dead.flag);
    assert.equal(dead.calls.spawn.length, 0);
}

// Dead OPFs still honor spawnCooldownTime, then use the real spawnPowerCreep
// method after the cooldown expires.
{
    const waiting = make({ttl: 0, cooldownAt: 2000, now: 1000});
    waiting.ctx.StrategyFactoryPowerCreep.execRoom(waiting.flag);
    assert.equal(waiting.calls.spawn.length, 0);

    const ready = make({ttl: 0, cooldownAt: 900, now: 1000});
    ready.ctx.StrategyFactoryPowerCreep.execRoom(ready.flag);
    assert.deepEqual(ready.calls.spawn, [ready.room.powerSpawn]);
    assert.equal(ready.pc.memory.role, "OPF");
    assert.equal(ready.pc.memory.roomName, ready.room.name);
    assert.deepEqual(Array.from(ready.pc.memory.tasks), []);
}

// Keep the W31N55 relief operation reachable when renewal is not due.
{
    const env = make({ttl: 2600, homeRoomName: "W31N55", serviceRelief: true});
    env.ctx.StrategyFactoryPowerCreep.execRoom(env.flag);
    assert.equal(env.calls.serviceRelief, 1);
    assert.equal(env.calls.factoryNeed, 0, "relief spawn continues to preempt normal factory work");
}

console.log("OPF renewal priority checks passed");

for (const near of [true,false]) {
    const {ctx,pc,room,flag,calls}=make({ttl:1800,minCpu:true,taskNames:["OpSource"]});
    ctx.PWR_OPERATE_STORAGE=4;
    pc.needOpStorage=()=>room.storage;
    pc.pos.inRangeTo=()=>near;
    const actions=[];
    pc.usePower=(p,s)=>actions.push([p,s.id]);
    ctx.StrategyFactoryPowerCreep.execRoom(flag);
    assert.deepEqual(actions,near?[[4,"storage"]]:[]);
    assert.equal(calls.move.length,near?0:1);
    assert.equal(pc.memory.tasks[0].taskName,"OpSource");
}
