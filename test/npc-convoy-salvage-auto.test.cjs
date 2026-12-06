/**
 * NPC 小队自动回收任务（用户 2026-11-30）：scouter/observer 在 shard2 看到
 * 静止的 NPC 批次 → 自动投递 intel 到 shard3 → shard3 建任务，按 deathTick
 * 倒推 launchAt 孵化，车可以提前过洞到 E40S30 边缘等待（scout 放行）。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const src = fs.readFileSync(path.join(__dirname, "..", "modules", "strategy_npcConvoy.js"), "utf8");
const ID = "0123456789abcdef01234567";
const OTHER = "ffffffffffffffffffffffff";
const CARGO = [6, 7, 8, 9].map(i => `creep${ID}_${i}`);

function load(opts = {}) {
    const requests = [];
    const observerRequests = [];
    const spawns = [];
    const rooms = opts.rooms || {};
    const ctx = {
        console,
        Creep: function () {},
        Game: {
            time: opts.time ?? 1000,
            shard: { name: opts.shard || "shard2" },
            rooms,
            creeps: opts.creeps || {},
            market: { getHistory: () => [], getAllOrders: () => [] },
            map: { getRoomLinearDistance: () => 1, findRoute: () => [], findExit: () => -1, describeExits: () => ({}) },
        },
        Memory: opts.memory || {},
        MemorySegment: {},
        MOVE: "move", CARRY: "carry", WORK: "work", TOUGH: "tough", HEAL: "heal",
        RANGED_ATTACK: "ranged_attack", ATTACK: "attack",
        RESOURCE_ENERGY: "energy",
        CARRY_CAPACITY: 50, LAB_BOOST_MINERAL: 30, LAB_BOOST_ENERGY: 20,
        BOOSTS: { carry: { XKH2O: { capacity: 4 } }, move: {} },
        FIND_HOSTILE_POWER_CREEPS: 1, FIND_HOSTILE_STRUCTURES: 2, FIND_STRUCTURES: 3,
        FIND_CREEPS: 4, FIND_TOMBSTONES: 5, FIND_MY_SPAWNS: 6,
        STRUCTURE_TOWER: "tower", STRUCTURE_CONTAINER: "container", STRUCTURE_PORTAL: "portal",
        LOOK_CREEPS: "creep", LOOK_RESOURCES: "resource", LOOK_STRUCTURES: "structure",
        OK: 0, ERR_NOT_IN_RANGE: -9,
        SYSTEM_USERNAME: "Screeps",
        MIN_CPU: false, isSaveCpu: false,
        isCpuFeatureEnabled: name => opts.featureOff === name ? false : true,
        Utils: { getBodyEnergyNeed: () => 2500 },
        UtilsTask: {
            taskData: (name, id, data) => ({ taskName: name, ...(data || {}) }),
            taskOutView: (id, room, x, y, name) => ({ taskName: name, id, roomName: room, x, y }),
        },
        StationHive: {
            trySpawn(room, target, body, role, tasks) {
                const name = "unit" + spawns.length;
                spawns.push({ room: room.name, role, slot: tasks[0]?.slot, body });
                return name;
            },
        },
        StationLab: { boostAble: () => true, generatorBoostResTask: () => [] },
        StationObserver: { requestRoom: (...args) => observerRequests.push(args) },
        ManagerCrossShard: {
            addCrossShardRequest(toShard, data, id) { requests.push({ toShard, data, id }); },
        },
        Logger: { log() {} },
    };
    ctx.global = ctx;
    vm.runInNewContext(src, ctx, { filename: "strategy_npcConvoy.js" });
    return { ctx, requests, observerRequests, spawns, S: ctx.StrategyNpcConvoy };
}

function cargoCreep(i, amount, ttlBase = 1200) {
    const creep = {
        name: `creep${ID}_${i}`, my: false, owner: { username: "Screeps" },
        body: [{ type: "carry", hits: 100 }, { type: "move", hits: 100 }],
        store: {
            XGH2O: amount,
            getUsedCapacity() { return this.XGH2O; },
        },
    };
    Object.defineProperty(creep, "ticksToLive", {
        get() { return ttlBase; },
        configurable: true,
    });
    return creep;
}

function intelRoom(hostiles) {
    return {
        name: "E40S30",
        controller: null,
        getHostileCreeps: () => hostiles,
        find: () => [],
    };
}

function homeRoom(overrides = {}) {
    return {
        name: "E41S32",
        controller: { my: true, level: 8 },
        storage: { my: true, store: { energy: 1000000, getFreeCapacity: () => 1000000 } },
        observer: undefined,
        spawn: Array.from({ length: 4 }, (_, i) => ({
            id: "spawn" + i, spawning: null, isActive: () => true,
        })),
        spawnedMap: {},
        spawnFailure: false,
        currentEnergyAvailable: 10000,
        energyAvailable: 10000,
        ...overrides,
    };
}

// ① shard2 视野里看到批次 ⇒ 自动投递任务（按货物量取前 3 个 cargo）。
{
    const hostiles = [
        cargoCreep(0, 100),     // 低于 MIN_LOOT，不选
        cargoCreep(6, 5000), cargoCreep(7, 4000), cargoCreep(8, 3000), cargoCreep(9, 2000),
    ];
    const { ctx, requests, S } = load({
        rooms: { E40S30: intelRoom(hostiles) },
        memory: { npcConvoyPrices: { XGH2O: 100, energy: 0.01, XKH2O: 5 } },
    });
    // 让 TTL 随 Game.time 递减，deathTick 保持恒定（真实游戏行为）
    for (const creep of hostiles) {
        let base = creep.ticksToLive - 1000 + ctx.Game.time;
        Object.defineProperty(creep, "ticksToLive", { get: () => base - (ctx.Game.time - 1000) });
    }
    S.execSalvageIntel();
    assert.equal(requests.length, 1, "看到批次必须投递一次 intel");
    const req = requests[0];
    assert.equal(req.toShard, "shard3", "任务由 shard3 执行（跨 shard 回收）");
    assert.equal(req.data.func, "npcConvoySalvageAuto");
    const d = req.data.data;
    assert.equal(d.id, ID);
    assert.equal(d.shard, "shard2");
    assert.equal(d.resource, "XGH2O");
    assert.deepEqual([...d.cargo], CARGO, "4 个 cargo 全要（其他玩家会抢，能拿多少拿多少）");
    assert.equal(d.deathTick, 2200, "deathTick = 当前 tick + 最大 TTL");
    assert.deepEqual({...d.deathTicks}, Object.fromEntries(CARGO.map(n => [n, 2200])),
        "每个 cargo 记录精确死亡 tick");
    assert.equal(d.ttl, 1200);
    assert.match(req.id, /^npcConvoySalvageAuto:/);

    // 300 tick 内同批次不重复投递
    ctx.Game.time = 1003;
    S.execSalvageIntel();
    assert.equal(requests.length, 1, "同批次不得每 tick 重发");
}

// ①b 同 shard 拦截的 npcConvoy 开关（shard2 默认关闭）不得挡住跨 shard 回收。
{
    const { requests, S } = load({
        rooms: { E40S30: intelRoom([cargoCreep(6, 5000)]) },
        memory: { npcConvoyPrices: { XGH2O: 100, energy: 0.01, XKH2O: 5 } },
        featureOff: "npcConvoy",
    });
    S.execSalvageIntel();
    assert.equal(requests.length, 1, "回收只看 crossShard，不依赖 npcConvoy 拦截开关");
}

// ② 有外部威胁（不只是 NPC 小队）⇒ 不建任务，避免把车送进战场。
{
    const foreign = {
        name: "enemy", my: false, owner: { username: "someone" },
        body: [{ type: "attack", hits: 100 }], store: {}, ticksToLive: 1000,
    };
    const { requests, S } = load({
        rooms: { E40S30: intelRoom([cargoCreep(6, 5000), foreign]) },
        memory: { npcConvoyPrices: { XGH2O: 100, energy: 0.01, XKH2O: 5 } },
    });
    S.execSalvageIntel();
    assert.equal(requests.length, 0, "房间有外人时不得自动开任务");
}

// ③ 没有视野：向可用 observer 申请观测（shard2 还没 observer 时自然是空操作）。
{
    const observerHome = homeRoom({ name: "E41S29", observer: { my: true, isActive: () => true } });
    const { observerRequests, S } = load({ rooms: { E41S29: observerHome } });
    S.execSalvageIntel();
    assert.deepEqual([...observerRequests[0]], ["E40S30", "E41S29", true],
        "有 observer 后自动改用 ob 查看虫洞房间");

    const noObs = load({ rooms: { E41S29: homeRoom({ name: "E41S29" }) } });
    noObs.S.execSalvageIntel();
    assert.equal(noObs.observerRequests.length, 0, "没有 observer 时不做无效申请");
}

// ③b 用户 2026-12-06：Memory.npcConvoySalvageProfileRoom 切到 E50S20 后，
//     intel 观测/扫描目标跟着切（缺省仍是 E40S30）。
{
    const observerHome = homeRoom({ name: "E53S21", observer: { my: true, isActive: () => true } });
    const { observerRequests, S } = load({ rooms: { E53S21: observerHome },
        memory: { npcConvoySalvageProfileRoom: "E50S20" } });
    S.execSalvageIntel();
    assert.deepEqual([...observerRequests[0]], ["E50S20", "E53S21", true],
        "profile 切到 E50S20 后观测请求同步切换");
}

// ④ shard3 收到 intel 自动建任务：按 ttl 倒推 launchAt（提前 900 tick）。
{
    const { ctx } = load({ shard: "shard3", time: 84567000 });
    const data = {
        id: ID, shard: "shard2", tick: 1000, deathTick: 2200, ttl: 1200,
        resource: "XGH2O", cargo: CARGO, amounts: {},
        deathTicks: Object.fromEntries(CARGO.map(n => [n, 2200])),
    };
    assert.equal(ctx.missionFunc.npcConvoySalvageAuto(data), true);
    const cfg = ctx.Memory.npcConvoySalvage;
    assert.equal(cfg.auto, true);
    assert.equal(cfg.id, ID);
    assert.equal(cfg.deathTick, 2200, "deathTick 保持 shard2 时钟（爬在 shard2 上判断）");
    assert.deepEqual({...cfg.deathTicks}, Object.fromEntries(CARGO.map(n => [n, 2200])));
    assert.equal(cfg.launchAt, 84567000 + 1200 - 650, "提前 650 tick 开始孵化（实测 300 孵化 + 250 行军 + 100 余量）");
    assert.equal(cfg.launchUntil, 84567000 + 1200 + 200);
    assert.deepEqual([...cfg.cargo], CARGO);

    // 同批次后续 intel：保留已经孵化的单位/过洞标记，不重置任务窗口
    cfg.units = { scout: "scout1" };
    cfg.crossed = { [CARGO[0]]: 1 };
    ctx.Game.time += 100;
    ctx.missionFunc.npcConvoySalvageAuto({ ...data, tick: 1100, deathTick: 2200, ttl: 1100 });
    assert.equal(ctx.Memory.npcConvoySalvage.units.scout, "scout1");
    assert.equal(ctx.Memory.npcConvoySalvage.crossed[CARGO[0]], 1,
        "crossed 必须跨 intel 更新保留，否则会把已过洞成员当成死亡再孵一遍");
    assert.ok(ctx.Memory.npcConvoySalvage.launchUntil >= 84567000 + 1200 + 200);
}

// ⑤ 旧任务未完成时不覆盖；完成后允许接下一批。
{
    const { ctx } = load({ shard: "shard3", time: 84567000 });
    const data = { id: ID, shard: "shard2", tick: 1000, deathTick: 2200, ttl: 1200,
        resource: "XGH2O", cargo: CARGO, amounts: {} };
    ctx.missionFunc.npcConvoySalvageAuto(data);
    const other = {
        id: OTHER, shard: "shard2", tick: 1000, deathTick: 4000, ttl: 3000,
        resource: "XGH2O", cargo: [`creep${OTHER}_0`], amounts: {},
    };
    assert.equal(ctx.missionFunc.npcConvoySalvageAuto(other), true);
    assert.equal(ctx.Memory.npcConvoySalvage.id, ID, "任务的展开窗口内不得换批次");

    const cfg = ctx.Memory.npcConvoySalvage;
    cfg.ready = { available: CARGO };
    cfg.finished = Object.fromEntries(CARGO.map(n => [n, 5000]));
    ctx.missionFunc.npcConvoySalvageAuto(other);
    assert.equal(ctx.Memory.npcConvoySalvage.id, OTHER, "旧批次交付完成后允许接新批次");
}

// ⑥ execSalvage 按 launchAt 定时孵化；提前死亡的成员可以补位。
{
    const world = load({ shard: "shard3", time: 1000, rooms: {} });
    world.ctx.Game.rooms.E41S32 = homeRoom();
    world.ctx.Memory.npcConvoySalvage = {
        id: ID, deathTick: 2200, launchUntil: 999999, launchAt: 2000,
        resource: "XGH2O", cargo: [CARGO[0]], units: {},
    };
    world.S.execSalvage();
    assert.equal(world.spawns.length, 0, "没到 launchAt 不得提前占 spawn");

    world.ctx.Game.time = 2000;
    world.S.execSalvage();
    assert.deepEqual(world.spawns.map(s => s.slot), ["scout", CARGO[0]], "到点后 scout + hauler");

    // 全部已交付：死了也不再补
    world.ctx.Memory.npcConvoySalvage.ready = { available: [CARGO[0]] };
    world.ctx.Memory.npcConvoySalvage.finished = { [CARGO[0]]: 5000 };
    world.ctx.Memory.npcConvoySalvage.units = { scout: "deadScout", [CARGO[0]]: "deadHauler" };
    world.spawns.length = 0;
    world.S.execSalvage();
    assert.equal(world.spawns.length, 0, "交付过的成员不补位");

    // 未交付就死亡：补位
    delete world.ctx.Memory.npcConvoySalvage.ready;
    delete world.ctx.Memory.npcConvoySalvage.finished;
    world.S.execSalvage();
    assert.deepEqual(world.spawns.map(s => s.slot), ["scout", CARGO[0]], "提前死亡且未交付必须补位");

    // 跨 shard 后 origin 的 Game.creeps 查不到名字，但 crossed 在过洞时写入：
    // 不得把已经过洞的成员当成死亡重复孵化。
    world.ctx.Memory.npcConvoySalvage.crossed = { [CARGO[0]]: 12345 };
    world.ctx.Memory.npcConvoySalvage.units = { scout: "deadScout", [CARGO[0]]: "deadHauler" };
    world.spawns.length = 0;
    world.S.execSalvage();
    assert.deepEqual(world.spawns.map(s => s.slot), ["scout"], "crossed 的成员不得补位");
    delete world.ctx.Memory.npcConvoySalvage.crossed;

    // 正在孵化的名字在 spawn.spawning 里，绝不能当成死亡重复孵化
    world.ctx.Game.rooms.E41S32.spawn[0].spawning = { name: "incScout" };
    world.ctx.Memory.npcConvoySalvage.units = { scout: "incScout", [CARGO[0]]: "incHauler" };
    world.ctx.Game.rooms.E41S32.spawn[1].spawning = { name: "incHauler" };
    world.spawns.length = 0;
    world.S.execSalvage();
    assert.equal(world.spawns.length, 0, "孵化中的单位不算死亡");
}

console.log("npc convoy salvage auto: OK");
