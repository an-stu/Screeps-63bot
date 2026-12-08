const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const harvestSource = fs.readFileSync(path.join(root, "modules/strategy_outerHarvest.js"), "utf8");
const stationSource = fs.readFileSync(path.join(root, "modules/station_sources.js"), "utf8");

// 项目在游戏里加载了 lodash，.head() 是它的 Array 扩展。测试的桩对象创建于宿主
// realm、模块代码创建于 VM realm —— 两边的 Array.prototype 都要补上等价物。
if (!Array.prototype.head) {
    Object.defineProperty(Array.prototype, "head", {
        value: function () { return this.length ? this[0] : undefined; },
        enumerable: false, configurable: true, writable: true,
    });
}

const CONSTANTS = {
    OK: 0,
    ERR_NOT_OWNER: -1,
    ERR_NO_PATH: -2,
    ERR_BUSY: -4,
    ERR_INVALID_TARGET: -7,
    ERR_NOT_IN_RANGE: -9,
    ERR_NO_BODYPART: -12,
    MOVE: "move",
    WORK: "work",
    CARRY: "carry",
    ATTACK: "attack",
    HEAL: "heal",
    TOUGH: "tough",
    RANGED_ATTACK: "ranged_attack",
    LOOK_STRUCTURES: "structures",
    LOOK_CREEPS: "creeps",
    STRUCTURE_ROAD: "road",
    STRUCTURE_CONTAINER: "container",
    STRUCTURE_KEEPER_LAIR: "keeperLair",
    STRUCTURE_INVADER_CORE: "invaderCore",
    STRUCTURE_RAMPART: "rampart",
    FIND_HOSTILE_CREEPS: 101,
    FIND_MY_CREEPS: 102,
    FIND_HOSTILE_STRUCTURES: 103,
    FIND_STRUCTURES: 107,
    RESOURCE_ENERGY: "energy",
};

function chebyshev(a, b) {
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

/** 位置桩：支持 getRangeTo / inRangeTo / findClosestByRange / findInRange / lookFor */
function makePos(x, y, roomName) {
    return {
        x, y, roomName,
        getRangeTo(t) { return chebyshev(this, t.pos || t); },
        inRangeTo(t, n) { return chebyshev(this, t.pos || t) <= n; },
        isNearTo(t) { return chebyshev(this, t.pos || t) <= 1; },
        lookFor() { return []; },
        getDirectionTo(t) {
            let o = t.pos || t;
            let dx = Math.sign(o.x - this.x), dy = Math.sign(o.y - this.y);
            // 1..8 = TOP, TOP_RIGHT, RIGHT, ... 与引擎同序（测试只要求是个方向值）
            return [ [8, 1, 2], [7, 0, 3], [6, 5, 4] ][dy + 1][dx + 1];
        },
        findClosestByRange(list) {
            return list.length ? list.reduce((a, b) =>
                chebyshev(this, b.pos || b) < chebyshev(this, a.pos || a) ? b : a) : undefined;
        },
        // 真 API 的 findInRange 第一参数是 FIND 常量（查房间）；也兼容直接传列表
        findInRange(constant, range, opts) {
            let list = typeof constant == "number"
                ? (this.roomRef ? this.roomRef.find(constant) : [])
                : (constant || []);
            let hit = list.filter(e => chebyshev(this, e.pos || e) <= range);
            return opts && opts.filter ? hit.filter(opts.filter) : hit;
        },
    };
}

function loadHarvest(memory) {
    const context = {
        ...CONSTANTS,
        console,
        Game: { time: 100000, shard: { name: "shard3" } },
        Memory: memory,
        RoomPosition: function (x, y, roomName) { return makePos(x, y, roomName); },
        // 仅 call-time 引用，加载期不触
        ManagerFlags: {}, StationHive: {}, StationSources: {}, StationMineral: {},
        StationLab: {}, StrategyMarket: {}, StrategyMarketPrice: {}, ManagerCreeps: {},
        UtilsTask: {},
    };
    context.global = context;
    vm.runInNewContext(harvestSource, context, { filename: "strategy_outerHarvest.js" });
    return context;
}

{
    // === coreBusterPlan：单只大体型（2026-09-30 定稿） ===
    const ctx = loadHarvest({ rooms: {} });
    const lv1 = ctx.StrategyOuterHarvest.coreBusterPlan(1);
    // VM realm 的对象原型与宿主不同，deepEqual 要先摊平成宿主对象
    assert.deepEqual({ ...lv1 }, { attackCnt: 15, healCnt: 0, moveCnt: 15, perCreep: 1 },
        "level-1 core: one [A15,M15] creep, 450 DPS kills 100k hits in ~222 ticks");
    // lv2 起有塔（TOWER_POWER_ATTACK=600，range≤5 满伤，range 20 衰减到 150）：
    // 远程体型在 range 3 输出，TOUGH 先结算减伤（600×0.3=180），4 HEAL
    // （T3 ×48）= 192 > 180 塔打不穿。MOVE 15：T3 移动强化把疲劳 ÷4，
    // 平原全速只需 MOVE ≥ 非MOVE/4。无 T3 化合物就不派（needsT3）。
    const lv2 = ctx.StrategyOuterHarvest.coreBusterPlan(2);
    assert.deepEqual({ ...lv2 }, {
        toughCnt: 2, healCnt: 4, rangedCnt: 29, moveCnt: 15, perCreep: 1, needsT3: true,
    }, "level-2+ core: ranged T3 plan that out-sustains the tower");

    // 一级近战体型（用户 2026-12-02）：ATTACK:MOVE = 1:1，最高各 15 对，
    // 按房间能量上限收缩（一对 130）。低 RCL 房不再因付不起 1,950 而一只都不派。
    ctx.BODYPART_COST = { attack: 80, move: 50, heal: 250 };
    ctx.ManagerCreeps.calcBodyPart = spec =>
        Object.keys(spec).flatMap(k => Array(spec[k]).fill(k));
    const bodyOf = cap => ctx.StrategyOuterHarvest.coreBusterMeleeBody(cap);
    const pairsOf = body => body.filter(p => p === "attack").length;
    assert.equal(pairsOf(bodyOf(1950)), 15, "1950 上限 ⇒ 满配 15 对");
    assert.equal(pairsOf(bodyOf(1300)), 10, "1300 上限 ⇒ 10 对");
    assert.equal(pairsOf(bodyOf(550)), 4, "550 上限 ⇒ 4 对");
    assert.equal(pairsOf(bodyOf(100)), 1, "不足一对时保底 1 对（付不起由 trySpawn 兜底）");
    assert.equal(bodyOf(1300).filter(p => p === "move").length, 10, "ATTACK:MOVE 必须 1:1");
}

{
    // === roomNeedsDefense：失视野后按 lastHostileSeen 记忆处理 ===
    // 场景（W35N55 实测）：invader 小队杀光我们的爬 → 失视野。若只看旗名，
    // 永远不会为该房派防守爬，而 keeper/搬运还在往怪堆里派。
    const mem = { rooms: { W35N55: { lastHostileSeen: 100000 - 100 } } };
    const ctx = loadHarvest(mem);
    const flag = { name: "har_W33N55_W35N55", pos: makePos(25, 25, "W35N55") };
    assert.equal(ctx.StrategyOuterHarvest.roomNeedsDefense(undefined, flag), true,
        "hostiles seen 100 ticks ago must keep the room flagged as needing defense");
    mem.rooms.W35N55.lastHostileSeen = 100000 - 3000;
    assert.equal(ctx.StrategyOuterHarvest.roomNeedsDefense(undefined, flag), false,
        "stale hostile memory must expire");
    mem.rooms.W35N55.lastHostileSeen = 100000 - 2999;
    assert.equal(ctx.StrategyOuterHarvest.roomNeedsDefense(undefined, flag), true,
        "boundary: 2999 ticks is still within the memory window");

    // 有视野且看到敌人：返回 true 并把时间戳写进 memory
    const room = {
        name: "W34N55",
        find(c) {
            if (c == CONSTANTS.FIND_HOSTILE_CREEPS) return [{ pos: makePos(12, 3, "W34N55") }];
            return [];
        },
    };
    assert.equal(ctx.StrategyOuterHarvest.roomNeedsDefense(room, flag), true);
    assert.equal(ctx.Memory.rooms.W34N55.lastHostileSeen, 100000, "must stamp lastHostileSeen");
    // 有视野无敌人且无 lair/core：false
    const calm = { name: "W35N55", find: () => [] };
    assert.equal(ctx.StrategyOuterHarvest.roomNeedsDefense(calm, flag), false,
        "a neutral room with no threats must not require defense");

    // The visible-room decision must use the shared cache, including a cached empty creep list.
    const cached = {
        name: "W35N55",
        getHostileCreeps: () => [],
        getHostileStructures: () => [{ structureType: CONSTANTS.STRUCTURE_KEEPER_LAIR }],
        find: () => assert.fail("shared hostile caches must prevent another native scan"),
    };
    assert.equal(ctx.StrategyOuterHarvest.roomNeedsDefense(cached, flag), true);
    cached.getHostileCreeps = () => [{}];
    cached.getHostileStructures = () => assert.fail("visible hostiles already decide defense");
    assert.equal(ctx.StrategyOuterHarvest.roomNeedsDefense(cached, flag), true);
    assert.equal(ctx.Memory.rooms.W35N55.lastHostileSeen, 100000);
}

function loadStation(extra) {
    const context = {
        ...CONSTANTS,
        console,
        isSaveCpu: true,
        Game: { time: 100000, shard: { name: "shard3" }, getObjectById: () => null },
        Memory: { rooms: {} },
        Creep: function () {},
        RoomPosition: function (x, y, roomName) { return makePos(x, y, roomName); },
        StationMineral: { stationName: "stationMineral" },
        _: { values: obj => Object.values(obj || {}) },
        ManagerCreeps: { calcBodyPart: spec => Array.isArray(spec)
            ? spec.flatMap(([part, n]) => Array(n).fill(part))
            : Object.keys(spec).flatMap(k => Array(spec[k]).fill(k)) },
        StationHive: { trySpawn: () => undefined },
        // `outerDefenseLairGroups` 用 PathFinder 算「窝 ↔ 窝」的真实寻路距离来决定分组；
        // 桩只要返回一条有长度的路径即可（测试只关心分组/是否重算，不关心具体数值）。
        PathFinder: { search: () => ({ path: [0, 1, 2, 3, 4] }) },
        UtilsTask: {
            task: (target, taskName) => ({ id: target.id, taskName }),
            taskData: taskName => ({ taskName }),
        },
        ...extra,
    };
    context.global = context;
    vm.createContext(context);
    // VM realm 的 Array.prototype 也要有项目里的 lodash 扩展（head/sum 等），
    // 否则 VM 内部新建的数组（如 outerDefenseAssignments）调用会 TypeError。
    vm.runInContext(`
Array.prototype.head = function(){ return this.length ? this[0] : undefined; };
Array.prototype.sum = function(){ return this.reduce((a,b)=>a+b,0); };
`, context, { filename: "vm-prelude.js" });
    vm.runInContext(stationSource, context, { filename: "station_sources.js" });
    return context;
}

/** 防守爬/拆core爬的通用桩 */
function makeCreep(ctx, { x, y, hits = 5000, hitsMax = 5000, body = [], memory = {} }) {
    const calls = [];
    const creep = {
        id: "c" + x + "_" + y,
        name: "test",
        pos: makePos(x, y, "W34N55"),
        room: null,             // 由用例注入
        hits, hitsMax, body,
        memory,
        fatigue: 0,
        getActiveBodyparts(type) { return body.filter(e => e.type == type).length; },
        getPartCnt(type) { return body.filter(e => e.type == type).length; },
        headTask: () => ({ roomName: "W34N55", id: "core1", x: 11, y: 44 }),
        headTaskObj: () => undefined,
        popTask() { calls.push(["pop"]); return this; },
        addTask(t) { calls.push(["add", t.length]); return this; },
        execLastTask() { calls.push(["exec"]); return this; },
        attack(t) { calls.push(["attack", t && t.id]); return this.attackRet === undefined ? CONSTANTS.OK : this.attackRet; },
        rangedAttack(t) { calls.push(["rangedAttack", t && t.id]); return this.rangedRet === undefined ? CONSTANTS.OK : this.rangedRet; },
        heal(t) { calls.push(["heal", t === this ? "self" : (t && t.id)]); return CONSTANTS.OK; },
        rangedHeal(t) { calls.push(["rangedHeal", t && t.id]); return CONSTANTS.OK; },
        moveTo(t, opts) { const p = (t && t.pos) || t; calls.push(["moveTo", p && p.x, p && p.y, opts]); return CONSTANTS.OK; },
        move(dir) { calls.push(["move", dir]); return CONSTANTS.OK; },
        goTo() { calls.push(["goTo"]); return CONSTANTS.OK; },
        suicide() { calls.push(["suicide"]); },
    };
    creep.calls = calls;
    return creep;
}

{
    // === coreBuster：先拆压在 core 上的 rampart，伤害才吃得到 core 本体 ===
    const ctx = loadStation();
    const rampart = { id: "r1", structureType: "rampart", my: false, hits: 5000 };
    const core = {
        id: "core1",
        pos: Object.assign(makePos(11, 44, "W34N55"), {
            lookFor: () => [rampart],
        }),
    };
    ctx.Game.getObjectById = id => (id === "core1" ? core : null);
    const creep = makeCreep(ctx, {
        x: 12, y: 43, hits: 100, hitsMax: 300,
        body: [{ type: "attack" }, { type: "heal" }],
    });
    creep.room = { name: "W34N55" };
    ctx.Creep.prototype.coreBuster.call(creep);
    assert.ok(creep.calls.some(c => c[0] === "attack" && c[1] === "r1"),
        "a rampart over the core must be attacked first");
    assert.ok(!creep.calls.some(c => c[0] === "attack" && c[1] === "core1"),
        "the core under the rampart must not be attacked through it");
    assert.ok(!creep.calls.some(c => c[0] === "heal"),
        "melee ATTACK tick must not set heal (heal would cancel the attack intent)");

    // 没有 barrier 时直接打 core；满血带奶体型不浪费 heal
    core.pos.lookFor = () => [];
    const fresh = makeCreep(ctx, { x: 12, y: 43, hits: 300, hitsMax: 300, body: [{ type: "attack" }] });
    fresh.room = { name: "W34N55" };
    ctx.Creep.prototype.coreBuster.call(fresh);
    assert.ok(fresh.calls.some(c => c[0] === "attack" && c[1] === "core1"),
        "with no rampart the core itself is the target");
    assert.ok(!fresh.calls.some(c => c[0] === "heal"),
        "no HEAL parts -> no wasted heal call");

    // 远程体型（lv2+ 方案）在 range 3 用 rangedAttack 输出，不浪费近战意图
    core.pos.lookFor = () => [];
    const ranged = makeCreep(ctx, { x: 13, y: 43, hits: 4000, hitsMax: 4000, body: [{ type: "ranged_attack" }] });
    ranged.room = { name: "W34N55" };
    ctx.Creep.prototype.coreBuster.call(ranged);
    assert.ok(ranged.calls.some(c => c[0] === "rangedAttack" && c[1] === "core1"),
        "ranged busters must use rangedAttack against the core");
    assert.ok(!ranged.calls.some(c => c[0] === "attack"),
        "a body without ATTACK parts must not attempt melee");

    // core 没了 → 弹任务回收
    ctx.Game.getObjectById = () => null;
    const done = makeCreep(ctx, { x: 12, y: 43 });
    done.room = { name: "W34N55", find: () => [] };
    ctx.Creep.prototype.coreBuster.call(done);
    assert.ok(done.calls.some(c => c[0] === "pop") && done.calls.some(c => c[0] === "add") && done.calls.some(c => c[0] === "exec"),
        "a dead core must pop the bust task and recycle the creep");
}

{
    // === coreBuster：跨房行军时目标房无视野（getObjectById 恒 null）===
    // 旧顺序先取 core 再判行军：null 即弹任务回收，拆核队永远到不了矿区。
    const ctx2 = loadStation();
    ctx2.Game.getObjectById = () => null;
    const travel = makeCreep(ctx2, { x: 2, y: 2 });
    travel.room = { name: "W33N55", find: () => [] };
    ctx2.Creep.prototype.coreBuster.call(travel);
    assert.ok(!travel.calls.some(c => c[0] === "pop"),
        "目标房无视野的行军段不能回收");
    const mv = travel.calls.find(c => c[0] === "moveTo");
    assert.ok(mv && mv[1] === 25 && mv[2] === 25, "行军段照常走向目标房中心");

    // 进房后 id 失效（旧记忆/换 core）：按结构类型重新找到并攻击
    const found = { id: "core9", structureType: "invaderCore", pos: makePos(20, 20, "W34N55") };
    const reacquire = makeCreep(ctx2, { x: 19, y: 20, body: [{ type: "attack" }] });
    reacquire.room = { name: "W34N55", find: type => (type === 107 ? [found] : []) };
    const reacquireTask = { taskName: "coreBuster", id: "stale", roomName: "W34N55" };
    reacquire.headTask = () => reacquireTask;
    ctx2.Creep.prototype.coreBuster.call(reacquire);
    assert.ok(reacquire.calls.some(c => c[0] === "attack" && c[1] === "core9"),
        "进房后必须按结构类型重新锁定 core");
    assert.equal(reacquireTask.id, "core9", "重新锁定后回写任务 id");
}

{
    // === 拆核派发独立于经济闸门（invaderCoreBlocks 会把矿从 rows 剔除）===
    // 用户 2026-12-02：外矿遇到 invader core 及时打掉。
    const code = harvestSource.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
    const early = code.indexOf("if (!rows.length) return;");
    const spawnCall = code.indexOf("pro.spawnCoreBuster(targetRoomName, room);");
    assert.ok(early > 0 && spawnCall > 0 && spawnCall < early,
        "spawnCoreBuster 必须在 rows 早退之前独立派发");
    assert.equal((code.match(/pro\.spawnCoreBuster\(/g) || []).length, 1,
        "spawnCoreBuster 只允许一个调用点（旧的 rows 循环内调用已移除）");
    const flagLoop = code.lastIndexOf("for (const flag of harFlags)", spawnCall);
    assert.ok(flagLoop > 0 && flagLoop < spawnCall, "派发必须在 harFlags 循环里");
    assert.ok(code.indexOf("if (flag.memory.spawnRoom !== room.name) continue;") < spawnCall,
        "只有归属本出兵房的矿才派拆核队");
}

{
    // === coreBuster：无敌期（未部署）的 core 打不动（attack 恒 -7），立刻回收 ===
    // 实测：同一房间、距离 1、有 ATTACK 部件，attack 恒 ERR_INVALID_TARGET，
    // 几千 tick 零伤害 —— 旧小爬一晚只磨掉了 rampart。与其站到 ttl 耗尽，
    // 不如回收，spawnCoreBuster 在破防临近时重派。
    const ctx = loadStation();
    const core = {
        id: "core1", level: 1, ticksToDeploy: 3000,
        pos: Object.assign(makePos(11, 44, "W34N55"), { lookFor: () => [] }),
    };
    ctx.Game.getObjectById = id => (id === "core1" ? core : null);
    const creep = makeCreep(ctx, { x: 12, y: 43, body: [{ type: "attack" }] });
    creep.attackRet = -7;                      // ERR_INVALID_TARGET
    creep.room = { name: "W34N55" };
    ctx.Creep.prototype.coreBuster.call(creep);
    assert.ok(creep.calls.some(c => c[0] === "pop") && creep.calls.some(c => c[0] === "add"),
        "an invulnerable (undeployed) core must release the buster for recycling");

    // 破防后（ticksToDeploy == 0）-7 不能再触发回收，必须继续走位攻击
    const late = makeCreep(ctx, { x: 12, y: 44, body: [{ type: "attack" }] });
    late.attackRet = -7;
    late.room = { name: "W34N55" };
    core.ticksToDeploy = 0;
    ctx.Creep.prototype.coreBuster.call(late);
    assert.ok(!late.calls.some(c => c[0] === "pop"),
        "once the core is deployed -7 must not release the buster");
    assert.ok(late.calls.some(c => c[0] === "moveTo"),
        "a failed attack must still drive the creep toward the core");
}

{
    // === coreBuster：行军段与攻击段的移动缓存目标必须分离 ===
    // 若行军也指向 core 坐标，跨房路径缓存会被攻击段的同目标 moveTo 复用，
    // 边界上原地不动、被过路爬对穿来回搬运（实测 40 分钟零进度）。
    const ctx = loadStation();
    const creep = makeCreep(ctx, { x: 0, y: 24 });
    creep.room = { name: "W33N55" };
    creep.headTask = () => ({ taskName: "coreBuster", id: "core1", roomName: "W34N55", x: 11, y: 44 });
    ctx.Game.getObjectById = id => (id === "core1"
        ? { id: "core1", pos: makePos(11, 44, "W34N55") } : null);
    ctx.Creep.prototype.coreBuster.call(creep);
    const mv = creep.calls.find(c => c[0] === "moveTo");
    assert.ok(mv && mv[1] === 25 && mv[2] === 25,
        "travel must target the task room's centre, not the core itself");
    assert.ok(!creep.calls.some(c => c[0] === "attack"),
        "no attack attempts while travelling (they return -7 across a border)");
}

{
    // === outerDefense 行军段：目标取房间中心，与房间内目标缓存分离 ===
    // 原来直奔源点坐标，而 keeper 就站在源旁——同目标的跨房缓存跨界后卡死，
    // 防守爬被对穿钉在边境门格上（实测 (0,18) 一个格困死两只，ttl 27 老死在门口）。
    const ctx = loadStation();
    const creep = makeCreep(ctx, { x: 0, y: 18 });
    creep.room = { name: "W33N55" };
    creep.headTask = () => ({ taskName: "outerDefense", id: "src1", roomName: "W34N55", x: 3, y: 17 });
    ctx.Creep.prototype.outerDefense.call(creep);
    assert.ok(creep.calls.some(c => c[0] === "moveTo" && c[1] === 25 && c[2] === 25),
        "travel must target the task room's centre, not the source tile");
    assert.ok(!creep.calls.some(c => c[0] === "goTo"),
        "the source-tile goTo is exactly what wedged defenders at the border door");
}

{
    // === 接战手段跟着体型走：远程体型没有 ATTACK 部件，attack 恒 -12，
    // 原来只判 ERR_NOT_IN_RANGE → moveTo 永远不执行，防守爬站死在门口 ===
    const ctx = loadStation();
    const lair = { structureType: "keeperLair", pos: makePos(41, 14, "W34N55") };
    ctx.StationSources.outerDefensePosts = () => [lair];
    const keeper = { id: "k1", body: [{ type: "attack" }], getActiveBodyparts: t => (t === "attack" ? 1 : 0), pos: makePos(40, 15, "W34N55") };
    ctx.Game.getObjectById = id => (id === "k1" ? keeper : null);

    // 远程体型、目标在射程内：rangedAttack 直接输出，不移动
    const inRange = makeCreep(ctx, { x: 41, y: 15, body: [{ type: "ranged_attack" }] });
    inRange.room = {
        name: "W34N55",
        find(c) {
            if (c == CONSTANTS.FIND_HOSTILE_CREEPS) return [keeper];
            if (c == CONSTANTS.FIND_MY_CREEPS) return [inRange];
            return [];
        },
    };
    ctx.Creep.prototype.outerDefense.call(inRange);
    assert.ok(inRange.calls.some(c => c[0] === "rangedAttack" && c[1] === "k1"),
        "ranged body must engage with rangedAttack");
    assert.ok(!inRange.calls.some(c => c[0] === "moveTo"),
        "in-range ranged attack must not move");

    // 远程体型、目标超出射程：必须推进到 range 3（-12 死锁的回归测试）
    const far = makeCreep(ctx, { x: 49, y: 17, body: [{ type: "ranged_attack" }] });
    far.rangedRet = CONSTANTS.ERR_NOT_IN_RANGE;
    far.room = {
        name: "W34N55",
        find(c) {
            if (c == CONSTANTS.FIND_HOSTILE_CREEPS) return [keeper];
            if (c == CONSTANTS.FIND_MY_CREEPS) return [far];
            if (c == CONSTANTS.FIND_HOSTILE_STRUCTURES) return [lair];
            return [];
        },
    };
    ctx.Creep.prototype.outerDefense.call(far);
    assert.ok(far.calls.some(c => c[0] === "rangedAttack" && c[1] === "k1"),
        "ranged body attempts the shot even out of range");
    assert.ok(far.calls.some(c => c[0] === "moveTo" && c[1] === 40),
        "out-of-range ranged attack must close to range 3 (the -12 stall regression)");
}

{
    // === outerDefense：有窝可守时不追 core（岗位优先；9-30 丢 13 只爬的教训） ===
    const ctx = loadStation();
    // 老 memory 把 targetId 钉在 core（结构）上
    const core = { id: "core1", structureType: "invaderCore", pos: makePos(11, 44, "W34N55") };
    ctx.Game.getObjectById = id => (id === "core1" ? core : null);
    const lair = { structureType: "keeperLair", pos: makePos(41, 14, "W34N55") };
    ctx.StationSources.outerDefensePosts = () => [lair];
    const creep = makeCreep(ctx, { x: 42, y: 14, memory: { targetId: "core1", defenseGroup: 0 } });
    creep.room = { name: "W34N55", find: () => [] };
    ctx.Creep.prototype.outerDefense.call(creep);
    assert.equal(creep.memory.targetId, undefined,
        "a structure targetId must be dropped: defenders fight live creeps only, busters handle the core");
    assert.ok(!creep.calls.some(c => c[0] === "attack"),
        "with a post to guard, the core is left to the busters (post duty wins)");

    // 活体敌人每 tick 重查：即便 core id 还挂着，也会换成活体
    //（keeper 贴着窝出怪，真实场景里它必然落在守卫半径内）
    const keeper = { id: "k1", body: [{ type: "attack" }], getActiveBodyparts: t => (t === "attack" ? 1 : 0), pos: makePos(40, 15, "W34N55") };
    ctx.Game.getObjectById = id => (id === "core1" ? core : id === "k1" ? keeper : null);
    // ⚠️ 必须换一个**新的 room 对象**：引擎里 room 对象每 tick 重建，
    // defenseAllies / defenseLairs 这些「同 tick 同房只算一次」的缓存正是靠这个
    // 天然过期。这条测试复用同一个 room 桩跑两次 outerDefense（= 两个 tick），
    // 沿用旧对象会读到上一个 tick 的缓存，把「按 lair 半径判威胁」这条判据整条跳过。
    creep.room = { name: "W34N55", find: c => (c == CONSTANTS.FIND_HOSTILE_CREEPS ? [keeper]
        : c == CONSTANTS.FIND_HOSTILE_STRUCTURES ? [lair] : []) };
    ctx.Creep.prototype.outerDefense.call(creep);
    assert.equal(creep.memory.targetId, "k1", "live enemies take priority every tick");
    assert.ok(creep.calls.some(c => c[0] === "attack" && c[1] === "k1"));
}

{
    // === outerDefense：没有窝可守时，**已部署的 1 级以下** core 直接拆
    //（用户 2026-12-06：驻守爬看到 invader core 也要打，别发呆等专队） ===
    const core = {
        id: "core1", structureType: "invaderCore", level: 0,
        hits: 100000, hitsMax: 100000, pos: makePos(11, 44, "W34N55"),
    };
    const coreRoom = (list) => ({
        name: "W34N55",
        find: c => (c == CONSTANTS.FIND_HOSTILE_STRUCTURES ? list : []),
    });

    const ctx = loadStation();
    ctx.StationSources.outerDefensePosts = () => [];
    const def = makeCreep(ctx, { x: 12, y: 43, body: [{ type: "attack" }, { type: "heal" }] });
    def.room = coreRoom([core]);
    ctx.Creep.prototype.outerDefense.call(def);
    assert.ok(def.calls.some(c => c[0] === "attack" && c[1] === "core1"),
        "an idle defender must attack a deployed level-0 core");
    assert.ok(!def.calls.some(c => c[0] === "heal"),
        "the melee hit tick must not set heal (heal cancels the attack intent)");

    // 太远 → 走近，不在原地干等
    const far = makeCreep(ctx, { x: 30, y: 40, body: [{ type: "attack" }] });
    far.room = coreRoom([core]);
    ctx.Creep.prototype.outerDefense.call(far);
    assert.ok(far.calls.some(c => c[0] === "moveTo"), "out-of-range defender closes on the core");

    // 未部署 / 2 级 core → 不碰（交给 coreBuster 专队）
    const late = makeCreep(ctx, { x: 12, y: 43, body: [{ type: "attack" }] });
    late.room = coreRoom([{ ...core, ticksToDeploy: 100 }]);
    ctx.Creep.prototype.outerDefense.call(late);
    assert.ok(!late.calls.some(c => c[0] === "attack"), "a deploying core is invulnerable: no attack");
    const high = makeCreep(ctx, { x: 12, y: 43, body: [{ type: "attack" }] });
    high.room = coreRoom([{ ...core, level: 2 }]);
    ctx.Creep.prototype.outerDefense.call(high);
    assert.ok(!high.calls.some(c => c[0] === "attack"), "level-2 cores stay with the T3 squad");

    // 闲置判定：有可拆 core 时不许退役
    const idle = makeCreep(ctx, { x: 12, y: 43, memory: { idleSince: 0 } });
    idle.room = coreRoom([core]);
    assert.equal(ctx.StationSources.outerDefenderIdleShouldRetire(idle, idle.room), false,
        "an idle defender must not retire while a bustable core is present");
    assert.equal(idle.memory.idleSince, undefined);
}

{
    // === outerDefense：友军遇袭时，距敌人最近的那只防守爬出手 ===
    const ctx = loadStation();
    const lair = { structureType: "keeperLair", pos: makePos(41, 14, "W34N55") };
    ctx.StationSources.outerDefensePosts = () => [lair];

    // invader 小队卡在运输路线上（离窝远、贴着我们的 carrier）
    const invader = { id: "inv1", body: [{ type: "attack" }], getActiveBodyparts: t => (t === "attack" ? 1 : 0), pos: makePos(12, 3, "W34N55") };
    const carrier = { id: "cv1", memory: { role: "outerHarvestEnergyCarrier" }, pos: makePos(13, 7, "W34N55") };
    // 近处防守爬 (14,6) 与远处防守爬 (42,14)
    const nearDef = makeCreep(ctx, { x: 14, y: 6 });
    nearDef.memory.role = "outerHarvestDefenser";
    const farDef = makeCreep(ctx, { x: 42, y: 14 });
    farDef.memory.role = "outerHarvestDefenser";

    const room = {
        name: "W34N55",
        find(c) {
            if (c == CONSTANTS.FIND_HOSTILE_CREEPS) return [invader];
            if (c == CONSTANTS.FIND_MY_CREEPS) return [nearDef, farDef, carrier];
            if (c == CONSTANTS.FIND_HOSTILE_STRUCTURES) return [lair];
            return [];
        },
    };
    ctx.Game.getObjectById = id => (id === "inv1" ? invader : null);
    nearDef.room = room;
    nearDef.pos.roomRef = room;
    ctx.Creep.prototype.outerDefense.call(nearDef);
    assert.ok(nearDef.calls.some(c => c[0] === "attack" && c[1] === "inv1"),
        "the nearest defender must engage an invader squad threatening an ally");
    assert.equal(nearDef.memory.targetId, "inv1");

    farDef.room = room;
    ctx.Creep.prototype.outerDefense.call(farDef);
    assert.ok(!farDef.calls.some(c => c[0] === "attack" && c[1] === "inv1"),
        "the farther defender must stay at its post (only the closest one breaks off)");
    assert.equal(farDef.memory.targetId, undefined,
        "the staying defender must not record the target either");
}

{
    // === outerDefense：优先打**已经在流血**的那只（Overmind CombatTargeting 打分） ===
    const ctx = loadStation();
    const lair = { structureType: "keeperLair", pos: makePos(41, 14, "W34N55") };
    ctx.StationSources.outerDefensePosts = () => [lair];
    const healthy = { id: "kFull", body: [{ type: "attack" }], getActiveBodyparts: t => (t === "attack" ? 1 : 0), hits: 5000, hitsMax: 5000, pos: makePos(43, 15, "W34N55") };
    const hurt = { id: "kHurt", body: [{ type: "attack" }], getActiveBodyparts: t => (t === "attack" ? 1 : 0), hits: 2120, hitsMax: 5000, pos: makePos(38, 12, "W34N55") };
    const def = makeCreep(ctx, { x: 42, y: 14 });
    def.memory.role = "outerHarvestDefenser";
    const room = {
        name: "W34N55",
        find: c => (c == CONSTANTS.FIND_HOSTILE_CREEPS ? [healthy, hurt]
            : c == CONSTANTS.FIND_HOSTILE_STRUCTURES ? [lair] : []),
    };
    ctx.Game.getObjectById = id => (id === "kHurt" ? hurt : id === "kFull" ? healthy : null);
    def.room = room;
    def.pos.roomRef = room;
    ctx.Creep.prototype.outerDefense.call(def);
    assert.equal(def.memory.targetId, "kHurt",
        "接战半径内优先打残血的（先打死一只就少挨一份伤害）");

    // 同一规则**有界**：残血但在接战半径外的不追（否则会走开、把矿工丢在原地）
    const ctx2 = loadStation();
    ctx2.StationSources.outerDefensePosts = () => [lair];
    const farHurt = { id: "kFar", body: [{ type: "attack" }], getActiveBodyparts: t => (t === "attack" ? 1 : 0), hits: 500, hitsMax: 5000, pos: makePos(49, 14, "W34N55") };
    const near = { id: "kNear", body: [{ type: "attack" }], getActiveBodyparts: t => (t === "attack" ? 1 : 0), hits: 5000, hitsMax: 5000, pos: makePos(34, 15, "W34N55") };
    const def2 = makeCreep(ctx2, { x: 33, y: 14 });
    def2.memory.role = "outerHarvestDefenser";
    const room2 = {
        name: "W34N55",
        find: c => (c == CONSTANTS.FIND_HOSTILE_CREEPS ? [near, farHurt]
            : c == CONSTANTS.FIND_HOSTILE_STRUCTURES ? [lair] : []),
    };
    ctx2.Game.getObjectById = id => (id === "kNear" ? near : id === "kFar" ? farHurt : null);
    def2.room = room2;
    def2.pos.roomRef = room2;
    ctx2.Creep.prototype.outerDefense.call(def2);
    assert.equal(def2.memory.targetId, "kNear", "接战半径外的残血目标不追（防走开回归）");
}

{
    // === outerDefense：贴身命中后原地攻击，不得再向目标格移动（用户 2026-11-26） ===
    const ctx = loadStation();
    const lair = { structureType: "keeperLair", pos: makePos(41, 14, "W34N55") };
    ctx.StationSources.outerDefensePosts = () => [lair];
    const keeper = { id: "k1", body: [{ type: "attack" }], getActiveBodyparts: t => (t === "attack" ? 1 : 0), hits: 5000, hitsMax: 5000, pos: makePos(43, 15, "W34N55") };
    const def = makeCreep(ctx, { x: 42, y: 14 });
    def.memory.role = "outerHarvestDefenser";
    const room = {
        name: "W34N55",
        find: c => (c == CONSTANTS.FIND_HOSTILE_CREEPS ? [keeper]
            : c == CONSTANTS.FIND_HOSTILE_STRUCTURES ? [lair] : []),
    };
    ctx.Game.getObjectById = id => (id === "k1" ? keeper : null);
    def.room = room;
    def.pos.roomRef = room;
    ctx.Creep.prototype.outerDefense.call(def);
    assert.ok(def.calls.some(c => c[0] === "attack" && c[1] === "k1"), "贴身就打");
    assert.ok(!def.calls.some(c => c[0] === "move"),
        "命中后必须原地攻击：再 move 会与目标对穿/互换位置，白白丢攻击节奏");
}

{
    // === ATTACK 与 HEAL 同 tick 冲突：近战贴脸必须 attack，不许先 heal ===
    // 引擎意图优先级（src/processor/intents/creeps/intents.js）：attack 的冲突表
    // 含 heal/rangedHeal，同 tick 有 heal 时 attack 不执行。实测 shard2_78478078_3
    // （15A/1H）打 1A+1RA invader 时因为先自愈，一刀都没砍出去。
    const ctx = loadStation();
    const lair = { structureType: "keeperLair", pos: makePos(41, 14, "W34N55") };
    ctx.StationSources.outerDefensePosts = () => [lair];
    const invader = {
        id: "inv1", owner: { username: "Invader" }, hits: 1000, hitsMax: 1000,
        body: [{ type: CONSTANTS.ATTACK }],
        getActiveBodyparts: t => (t === CONSTANTS.ATTACK ? 5 : 0),
        pos: makePos(43, 15, "W34N55"),
    };
    const ally = {
        id: "ally1", memory: { role: "outerHarvestDefenser" }, hits: 100, hitsMax: 1000,
        pos: makePos(41, 14, "W34N55"),
    };
    const body = [];
    for (let i = 0; i < 15; i++) body.push({ type: CONSTANTS.ATTACK });
    body.push({ type: CONSTANTS.HEAL });
    const def = makeCreep(ctx, { x: 42, y: 14, hits: 2500, hitsMax: 3000, body });
    def.memory.role = "outerHarvestDefenser";
    const room = {
        name: "W34N55",
        find: c => (c == CONSTANTS.FIND_HOSTILE_CREEPS ? [invader]
            : c == CONSTANTS.FIND_MY_CREEPS ? [def, ally]
            : c == CONSTANTS.FIND_HOSTILE_STRUCTURES ? [lair] : []),
    };
    ctx.Game.getObjectById = id => (id === "inv1" ? invader : null);
    def.room = room;
    def.pos.roomRef = room;
    ctx.Creep.prototype.outerDefense.call(def);
    assert.ok(def.calls.some(c => c[0] === "attack" && c[1] === "inv1"),
        "近战贴脸必须 attack");
    assert.ok(!def.calls.some(c => c[0] === "heal" || c[0] === "rangedHeal"),
        "attack 这一 tick 不许 heal/rangedHeal（引擎会用 heal 顶掉 attack）");

    // 负对照：打不到时仍然自愈（不是把防守爬的 HEAL 一刀切掉）
    const ctx2 = loadStation();
    ctx2.StationSources.outerDefensePosts = () => [lair];
    const farInv = Object.assign({}, invader, { id: "inv2", pos: makePos(44, 15, "W34N55") });
    const farDef = makeCreep(ctx2, { x: 42, y: 14, hits: 2500, hitsMax: 3000, body });
    farDef.memory.role = "outerHarvestDefenser";
    farDef.attackRet = CONSTANTS.ERR_NOT_IN_RANGE;
    const room2 = {
        name: "W34N55",
        find: c => (c == CONSTANTS.FIND_HOSTILE_CREEPS ? [farInv]
            : c == CONSTANTS.FIND_MY_CREEPS ? [farDef]
            : c == CONSTANTS.FIND_HOSTILE_STRUCTURES ? [lair] : []),
    };
    ctx2.Game.getObjectById = id => (id === "inv2" ? farInv : null);
    farDef.room = room2;
    farDef.pos.roomRef = room2;
    ctx2.Creep.prototype.outerDefense.call(farDef);
    assert.ok(farDef.calls.some(c => c[0] === "heal" && c[1] === "self"),
        "目标不在贴身范围时仍要自愈");

    // 负对照：RANGED_ATTACK + HEAL 不冲突，两个意图同 tick 都要发
    const ctx3 = loadStation();
    ctx3.StationSources.outerDefensePosts = () => [lair];
    const raInv = Object.assign({}, invader, { id: "inv3", pos: makePos(45, 15, "W34N55") });
    const raDef = makeCreep(ctx3, {
        x: 42, y: 14, hits: 2500, hitsMax: 3000,
        body: [{ type: CONSTANTS.RANGED_ATTACK }, { type: CONSTANTS.HEAL }],
    });
    raDef.memory.role = "outerHarvestDefenser";
    const room3 = {
        name: "W34N55",
        find: c => (c == CONSTANTS.FIND_HOSTILE_CREEPS ? [raInv]
            : c == CONSTANTS.FIND_MY_CREEPS ? [raDef]
            : c == CONSTANTS.FIND_HOSTILE_STRUCTURES ? [lair] : []),
    };
    ctx3.Game.getObjectById = id => (id === "inv3" ? raInv : null);
    raDef.room = room3;
    raDef.pos.roomRef = room3;
    ctx3.Creep.prototype.outerDefense.call(raDef);
    assert.ok(raDef.calls.some(c => c[0] === "rangedAttack" && c[1] === "inv3"),
        "RA 体型照常输出");
    assert.ok(raDef.calls.some(c => c[0] === "heal" && c[1] === "self"),
        "RA 与直接 HEAL 不冲突，可以同 tick 自愈");
}

{
    // === 交战决策：**算得赢才贴脸**（不是无脑贴）===
    const lair = { structureType: "keeperLair", pos: makePos(41, 14, "W34N55") };
    const mkKeeper = (id, x, y, extra = {}) => Object.assign({
        id, owner: { username: "Source Keeper" }, hits: 5000, hitsMax: 5000,
        body: [{ type: CONSTANTS.ATTACK }, { type: CONSTANTS.RANGED_ATTACK }],
        getActiveBodyparts: t => (t === CONSTANTS.ATTACK ? 10 : (t === CONSTANTS.RANGED_ATTACK ? 10 : 0)),
        pos: makePos(x, y, "W34N55"),
    }, extra);
    const mkInvader = (id, x, y) => ({
        id, owner: { username: "Invader" }, hits: 1000, hitsMax: 1000,
        body: [{ type: CONSTANTS.ATTACK }],
        getActiveBodyparts: t => (t === CONSTANTS.ATTACK ? 5 : 0),
        pos: makePos(x, y, "W34N55"),
    });
    // 真实体型：22 ATTACK + 11 HEAL（= 输出 660 + 自愈 132 → 对拼阈值 792）
    const meleeBody = [];
    for (let i = 0; i < 22; i++) meleeBody.push({ type: CONSTANTS.ATTACK });
    for (let i = 0; i < 11; i++) meleeBody.push({ type: CONSTANTS.HEAL });
    function scene(hostiles, creepOpts = {}) {
        const ctx = loadStation();
        ctx.StationSources.outerDefensePosts = () => [lair];
        const def = makeCreep(ctx, Object.assign({ x: 42, y: 14, body: meleeBody, hits: 5000, hitsMax: 5000 }, creepOpts));
        def.memory.role = "outerHarvestDefenser";
        const room = {
            name: "W34N55",
            find: c => (c == CONSTANTS.FIND_HOSTILE_CREEPS ? hostiles
                : c == CONSTANTS.FIND_HOSTILE_STRUCTURES ? [lair] : []),
        };
        const byId = {};
        hostiles.forEach(h => byId[h.id] = h);
        ctx.Game.getObjectById = id => byId[id] || null;
        def.room = room;
        def.pos.roomRef = room;
        ctx.Creep.prototype.outerDefense.call(def);
        return def;
    }
    // 单只 keeper：账算得赢（400 < 我们的输出+自愈）→ 贴脸打
    const solo = scene([mkKeeper("k1", 43, 15)]);
    assert.ok(solo.calls.some(c => c[0] === "attack" && c[1] === "k1"), "单只 keeper 能赢 → 贴身对拼");

    // 两只 keeper 夹着（800 > 792）：健康也不贴，退到 range 4 等队友
    const pair = scene([mkKeeper("k1", 43, 15), mkKeeper("k2", 41, 15)]);
    assert.ok(!pair.calls.some(c => c[0] === "attack"), "两把近战夹击算下来赢不了 → 不贴脸");
    assert.ok(pair.calls.some(c => c[0] === "moveTo"),
        "退开（keeper 不追人，range 4 只吃 10/发而自愈 132/发，退开就是免费医院）");
    const pairHurt = scene([mkKeeper("k1", 43, 15), mkKeeper("k2", 41, 15)], { hits: 4000 });
    assert.ok(pairHurt.calls.some(c => c[0] === "heal" && c[1] === "self"),
        "退开的同时自愈（掉血才会 heal，满血不需要）");

    // 重伤（<50%）单 keeper：退到 range 4 自愈
    const hurt = scene([mkKeeper("k1", 43, 15)], { hits: 2000 });
    assert.ok(!hurt.calls.some(c => c[0] === "attack"), "重伤时先退开自愈");
    assert.ok(hurt.calls.some(c => c[0] === "moveTo"));

    // 会追人的敌人（invader）受伤也不退：退了它照样贴上来
    const inv = scene([mkInvader("i1", 43, 15)], { hits: 2000 });
    assert.ok(inv.calls.some(c => c[0] === "attack" && c[1] === "i1"),
        "会追人的敌人不能靠退，照样打");

    // 收尾例外：目标只剩一 tick 的量，夹击也要打死
    const fin = scene([mkKeeper("k1", 43, 15, { hits: 300 }), mkKeeper("k2", 41, 15)]);
    assert.ok(fin.calls.some(c => c[0] === "attack" && c[1] === "k1"),
        "目标残血到一两 tick 能收掉时，即使被夹击也照打");
}

{
    // === 分组纪律：只许本组接自己的窝；跨组必须近 ≥20 格 ===
    const lairA = { id: "lA", structureType: "keeperLair", pos: makePos(7, 17, "W34N55") };
    const lairB = { id: "lB", structureType: "keeperLair", pos: makePos(41, 14, "W34N55") };
    const lairC = { id: "lC", structureType: "keeperLair", pos: makePos(7, 38, "W34N55") };
    const lairD = { id: "lD", structureType: "keeperLair", pos: makePos(36, 29, "W34N55") };
    const allLairs = [lairA, lairB, lairC, lairD];
    function scene2(myGroup, myPos, mates, keeperPos) {
        const ctx = loadStation();
        ctx.StationSources.outerDefensePosts = () => [lairA, lairB];
        const keeper = {
            id: "k1", owner: { username: "Source Keeper" }, hits: 5000, hitsMax: 5000,
            body: [{ type: "attack" }], getActiveBodyparts: t => (t === "attack" ? 10 : (t === "ranged_attack" ? 10 : 0)),
            pos: makePos(keeperPos[0], keeperPos[1], "W34N55"),
        };
        // 真实体型：22 ATTACK + 11 HEAL（空体型会被「对拼账」判成打不过 → 不出手）
        const realBody = [];
        for (let i = 0; i < 22; i++) realBody.push({ type: CONSTANTS.ATTACK });
        for (let i = 0; i < 11; i++) realBody.push({ type: CONSTANTS.HEAL });
        const me = makeCreep(ctx, { x: myPos[0], y: myPos[1], body: realBody });
        me.memory.role = "outerHarvestDefenser";
        me.memory.defenseGroup = myGroup;
        const all = [me].concat(mates);
        const room = {
            name: "W34N55",
            memory: { defenseLairGroups: [["lA", "lB"], ["lC", "lD"]],
                      defenseLairGroupsKey: allLairs.map(e => e.id).join(",") },
            find: c => (c == CONSTANTS.FIND_HOSTILE_CREEPS ? [keeper]
                : c == CONSTANTS.FIND_MY_CREEPS ? all
                    : c == CONSTANTS.FIND_HOSTILE_STRUCTURES ? allLairs : []),
        };
        ctx.Game.getObjectById = id => (id === "k1" ? keeper : null);
        me.room = room;
        me.pos.roomRef = room;
        ctx.Creep.prototype.outerDefense.call(me);
        return me;
    }
    const mate = (group, x, y) => {
        const c = { memory: { role: "outerHarvestDefenser", defenseGroup: group }, pos: makePos(x, y, "W34N55") };
        return c;
    };
    // ① 敌人贴着我这组的窝（7,17）→ 我可以打
    const mine = scene2(0, [10, 16], [mate(1, 40, 40)], [7, 16]);
    assert.ok(mine.calls.some(c => c[0] === "attack"), "本组窝旁的敌人照打");

    // ② 敌人在别组窝旁（7,38 = 组1），而组1 的爬就在旁边（距离 1）→ 我不许抢
    const other = scene2(0, [10, 16], [mate(1, 8, 37)], [7, 38]);
    assert.ok(!other.calls.some(c => c[0] === "attack"), "别组窝旁的敌人不许抢（本组爬就在旁边）");

    // ③ 同一情况但组1 的爬远在天边（≥20 格差）→ 允许我接手，别让窝空着
    const far = scene2(0, [10, 37], [mate(1, 45, 5)], [7, 38]);
    assert.ok(far.calls.some(c => c[0] === "attack"), "别组的爬远 ≥20 格 → 允许接手");

    // ④ 本组没人了（另一只在路上还没出生）→ 直接接手
    const solo = scene2(0, [10, 37], [], [7, 38]);
    assert.ok(solo.calls.some(c => c[0] === "attack"), "本组无人时照打，不能把窝晾着");
}

// 编制必须按 lair 数量 ÷ 2（用户 10-20：一爬负责两个窝）。4 lair ⇒ 2 只，不是按 keeper 1:1。
assert.ok(/Math\.ceil\(lairs \/ 2\)/.test(stationSource), "编制必须用 ceil(lair/2)");
assert.ok(/STRUCTURE_KEEPER_LAIR/.test(stationSource), "编制必须按 keeper lair 数量算");

// 均衡不能被"记忆已定义"挡住（10-20：出生时把同一组 ids 写给了所有爬，
// 均衡从此永不执行 ⇒ 一组挤满、另一组整组无人）。断言条件里不再有 undefined 前置。
assert.ok(/if \(cnt\[g\] > least\) g = cnt\.indexOf\(least\);/.test(stationSource),
    "人少均衡必须无条件执行");
assert.ok(!/defenseLairIds === undefined && cnt\[g\] > least/.test(stationSource),
    "不得再用「从未定过岗」作为均衡的前置条件");

{
    // === 2026-10-20 回归：同组两只爬必须分守不同的窝，且**有 keeper 的窝优先** ===
    //
    // 实测 W34N55：keeper 满血站在 (4,16)（紧贴 7,17 窝）一整天没人碰；两只防守爬都在
    // 30 多格外的 41,14。原因两层：
    //   · 「有倒计时就守最快要出的那个窝」⇒ 同组两只都去同一个窝，另一个永远没人；
    //   · keeper 活着的窝 ticksToSpawn 恒为 undefined ⇒ 在「选倒计时最小」里永远垫底，
    //     **正好是最该打的那个窝没人去**。
    const ctx = loadStation();
    const S = ctx.StationSources;
    const west = { id: "lw", structureType: "keeperLair", pos: makePos(7, 17, "W34N55"), ticksToSpawn: undefined };
    const east = { id: "le", structureType: "keeperLair", pos: makePos(41, 14, "W34N55"), ticksToSpawn: 100 };
    const keeper = {
        id: "k1", owner: { username: "Source Keeper" }, hits: 5000, hitsMax: 5000,
        body: [{ type: CONSTANTS.ATTACK }], getActiveBodyparts: () => 10,
        pos: makePos(4, 16, "W34N55"),          // 贴着西边那个窝（range 3）
    };

    function scene(hostiles, mates, myName, myPos) {
        const me = makeCreep(ctx, { x: myPos[0], y: myPos[1] });
        me.name = myName;
        me.memory.role = "outerHarvestDefenser";
        me.memory.defenseGroup = 0;
        const all = [me].concat(mates);
        me.room = {
            name: "W34N55",
            find: c => (c == CONSTANTS.FIND_HOSTILE_CREEPS ? hostiles
                : c == CONSTANTS.FIND_MY_CREEPS ? all : []),
        };
        return me;
    }
    // 同伴也带着自己已经认领的窝（真实场景里出生时就写进 memory，接替兵继承）
    const mate = (name, lairId) => {
        const c = makeCreep(ctx, { x: 42, y: 14 });
        c.name = name;
        c.memory.role = "outerHarvestDefenser";
        c.memory.defenseGroup = 0;
        if (lairId) c.memory.defenseLairId = lairId;
        return c;
    };

    // ① 两只同组爬：必须**分到不同的窝**（旧逻辑两只都去「倒计时最小」的那个，另一个永远没人）
    const a = scene([keeper], [mate("shard3_b")], "shard3_a", [42, 13]);
    const wa = S.outerDefensePatrolTarget(a, [west, east]);
    const b = scene([keeper], [mate("shard3_a")], "shard3_b", [42, 14]);
    const wb = S.outerDefensePatrolTarget(b, [west, east]);
    assert.notEqual(wa.id, wb.id, "同组两只爬不得抢同一个窝");
    assert.deepEqual([wa.id, wb.id].sort(), ["le", "lw"], "两个窝必须各有一只");
    assert.equal(S.outerDefensePatrolTarget(a, [west, east]).id, wa.id,
        "槽位由名字序决定，重复调用必须给同一个窝（不能每 tick 漂移）");

    // ② 只有一只爬：keeper 活着的窝优先，哪怕另一个窝倒计时更小
    const solo = scene([keeper], [], "shard3_solo", [42, 14]);
    assert.equal(S.outerDefensePatrolTarget(solo, [west, east]).id, "lw",
        "keeper 活着（ticksToSpawn=undefined）的窝必须优先：它才是真正的威胁");

    // ③ 没有 keeper：仍按出怪倒计时提前落位（东窝 100 < 西窝无倒计时）
    //    爬要站得离两个窝都远（否则会命中「已经到了就待着」的 dwell 分支、返回 null）
    const calm = scene([], [], "shard3_solo", [30, 40]);
    assert.equal(S.outerDefensePatrolTarget(calm, [west, east]).id, "le",
        "没有 keeper 时按最快出怪的窝提前落位");

    // ④ 都没倒计时 → dwell 轮换仍然有效（到了就待着，到点换窝）
    const noTimers = [
        { id: "n1", structureType: "keeperLair", pos: makePos(7, 17, "W34N55") },
        { id: "n2", structureType: "keeperLair", pos: makePos(7, 38, "W34N55") },
    ];
    const rot = scene([], [], "shard3_solo", [7, 17]);     // 已经在 n1 窝边
    assert.equal(S.outerDefensePatrolTarget(rot, noTimers), null, "已经在窝边 → 记到达时间、原地待着");
    assert.equal(S.outerDefensePatrolTarget(rot, noTimers), null, "dwell 没到 → 继续待着");
    rot.memory.patrolArrive = ctx.Game.time - 1000;      // 待够了
    assert.equal(S.outerDefensePatrolTarget(rot, noTimers).id, "n2", "dwell 到点换到另一个窝");

    // ⑤ **在途中目标必须稳定**：原实现在「还没走到」时就前进索引 ⇒ 每 tick 目标在
    //    两个窝之间翻转，两只爬原地对调、净位移为 0（实测 200+ tick 没走出去）。
    const trav = scene([], [], "shard3_solo", [30, 40]);
    const t1 = S.outerDefensePatrolTarget(trav, noTimers);
    const t2 = S.outerDefensePatrolTarget(trav, noTimers);
    const t3 = S.outerDefensePatrolTarget(trav, noTimers);
    assert.equal(t1.id, t2.id, "在途中的目标不能每 tick 翻转（否则净位移为 0）");
    assert.equal(t2.id, t3.id, "连续多 tick 也必须指向同一个窝");

    // ⑥ **岗位必须稳定**：倒计时此消彼长时，已站好的两只爬不得互换窝。
    //    实测 60 tick 内 0485/1115 互换了（各自要走 30 多格），就因为排序键用了 ticksToSpawn。
    const urgentWest = { id: "lw", structureType: "keeperLair", pos: makePos(7, 17, "W34N55"), ticksToSpawn: 10 };
    const lateEast = { id: "le", structureType: "keeperLair", pos: makePos(41, 14, "W34N55"), ticksToSpawn: 300 };
    const held = scene([], [mate("shard3_b")], "shard3_a", [42, 10]);
    const before = S.outerDefensePatrolTarget(held, [urgentWest, lateEast]);
    // 倒计时反转（西窝刚出过怪、东窝更近了）—— 岗位不得因此变化
    const after = S.outerDefensePatrolTarget(held, [{ ...urgentWest, ticksToSpawn: 300 },
                                                    { ...lateEast, ticksToSpawn: 10 }]);
    assert.equal(after.id, before.id,
        "倒计时变化不得让分工漂移（否则两只爬会互换窝、白走 30 多格）");
}


// 2026-11-30 E53S22：两只未强化 RA Invader（2T5M3RA + 2T5M1RA1W1A）。
// RCL4 出兵房必须选 5RA+1HEAL+6MOVE 的特化 kiter，而不是 22RA 大 squad/近战回落。
{
    const ctx = loadStation();
    const parts = (type,n) => Array.from({length:n},()=>({type,hits:100}));
    const invader = (id,x,y,body) => ({id, body, hits:1000, hitsMax:1000, owner:{username:"Invader"}, pos:makePos(x,y,"E53S22")});
    const hostiles = [
        invader("a",45,28,[...parts("tough",2),...parts("move",5),...parts("ranged_attack",3)]),
        invader("b",48,31,[...parts("tough",2),...parts("move",5),...parts("ranged_attack",1),...parts("work",1),...parts("attack",1)]),
    ];
    const room = {name:"E53S22", getHostileCreeps:()=>hostiles, getHostileStructures:()=>[]};
    const cfg = ctx.StationSources.getOuterHarDefenseBodyConfig(true, room);
    assert.equal(cfg.kind, "rangedKiter", "两只未强化 RA Invader 必须走 kiter 体型");
    const count = type => cfg.body.filter(p => p === type).length;
    assert.equal(count("ranged_attack"), 2);
    assert.equal(count("heal"), 3);
    assert.equal(count("move"), 5);
    assert.equal(cfg.body[0], "heal", "HEAL 放最前，先吸收伤害保护 MOVE/RA");
    assert.equal(cfg.body.reduce((n,p)=>n+({move:50,heal:250,ranged_attack:150}[p]||0),0), 1300,
        "RCL4 1300 能量内满配 kiter");

    // 失视野后仍按最后目击画像选 kiter，而不是近战/22RA squad。
    ctx.Memory.rooms.E53S22 = {outerInvaderSeen: {t: 100000, n: 2,
        profile: {n: 2, ranged: 4, attack: 1, heal: 0, boosted: false}}};
    const memCfg = ctx.StationSources.getOuterHarDefenseBodyConfig(true, undefined, "E53S22");
    assert.equal(memCfg.kind, "rangedKiter", "无视野也必须按最后目击画像选 kiter");
    assert.equal(memCfg.body.filter(p => p === "ranged_attack").length, 2);
    assert.equal(memCfg.body.filter(p => p === "heal").length, 3);
    assert.ok(stationSource.includes(
        "if (harRoom ? pro.outerInvaderCount(harRoom) > 0 : retreat?.npc || retreat?.count >= 2) return null;"),
        "NPC raids cannot escape the canonical unboosted dispatcher through legacy fallback");

    // 无视野、单只未强化小 Invader（E52S29：1RA+1A）→ 小型 6A/6M/1H，
    // 不能按 50 部件近战模板放大成 15A/15M/1H。
    ctx.Memory.rooms.E52S29 = {outerInvaderSeen: {n: 1, t: 100000,
        profile: {n: 1, ranged: 1, attack: 1, heal: 0, boosted: false}}};
    const smallCfg = ctx.StationSources.getOuterHarDefenseBodyConfig(true, undefined, "E52S29");
    assert.equal(smallCfg.kind, undefined, "单只小 Invader 不走 kiter");
    assert.equal(smallCfg.body.filter(p => p === "attack").length, 6, "单只小 Invader 用 6 ATTACK");
    assert.equal(smallCfg.body.filter(p => p === "move").length, 7, "6 ATTACK + 1 HEAL 需要配 7 MOVE");
    assert.equal(smallCfg.body.filter(p => p === "heal").length, 1, "配 1 HEAL");
    assert.ok(smallCfg.body.length < 20, "不能回退到 31 部件大体型");

    // Kiter：3 格外保持距离，优先打 3RA 的 a；每 tick 自奶。
    const creep = makeCreep(ctx, {x:45, y:31, hits:1000, hitsMax:1000,
        body:[...parts("heal",3),...parts("move",5),...parts("ranged_attack",2)]});
    creep.pos.roomName = "E53S22";
    creep.room = {name:"E53S22", getHostileCreeps:()=>hostiles};
    const kiterTask = {taskName:"outerDefense", roomName:"E53S22", id:"src", rangedKiter:true};
    creep.memory = {role:"outerHarvestDefenser", tasks:[kiterTask]};
    creep.headTask = () => kiterTask;
    ctx.Creep.prototype.outerDefense.call(creep);
    assert.ok(creep.calls.some(c=>c[0]==="heal" && c[1]==="self"), "kiter 必须持续自奶");
    assert.ok(creep.calls.some(c=>c[0]==="rangedAttack" && c[1]==="a"), "优先打 RANGED_ATTACK 最高的 a");
    assert.ok(!creep.calls.some(c=>c[0]==="rangedAttack" && c[1]==="b"), "3RA 未死前不打 b");

    // 满血、尚未挨打时，只要有 Invader 也必须按 heal。
    const full = makeCreep(ctx, {x:45, y:31, hits:1000, hitsMax:1000,
        body:[...parts("heal",3),...parts("move",5),...parts("ranged_attack",2)]});
    full.pos.roomName = "E53S22";
    full.room = {name:"E53S22", getHostileCreeps:()=>hostiles};
    full.memory = {role:"outerHarvestDefenser", tasks:[kiterTask]};
    full.headTask = () => kiterTask;
    ctx.Creep.prototype.outerDefense.call(full);
    assert.ok(full.calls.some(c=>c[0]==="heal" && c[1]==="self"),
        "满血/没挨打时只要 Invader 还在，也必须按 heal 抵消后续伤害");

    // 敌人进入 2 格内 → 反向风筝；仍然自奶+输出。
    hostiles[1].pos = makePos(47,31,"E53S22");
    creep.calls.length = 0;
    ctx.PathFinder = {search:()=>({path:[{x:44,y:31}]})};
    ctx.Creep.prototype.outerDefense.call(creep);
    assert.ok(creep.calls.some(c=>c[0]==="moveTo"), "2 格内必须后撤风筝");
    assert.ok(creep.calls.some(c=>c[0]==="heal" && c[1]==="self"), "风筝时继续自奶");
    assert.ok(creep.calls.some(c=>c[0]==="rangedAttack" && c[1]==="b"),
        "默认应针对最近的 b，而不是固定先打远处的 a");
    assert.ok(!creep.calls.some(c=>c[0]==="rangedAttack" && c[1]==="a"),
        "最近目标未死前不应分火打 a");
}

console.log("outer defense checks passed");
{
    // === 已接战别的目标的防守爬不参与新目标竞争：次近的空闲者接手 ===
    // 实测两只 keeper 同时在场：(3,16) 的分配给了正在打 (35,27) 的最近者，
    // 两只满血空闲防守爬因"不是最近"袖手，矿工被屠。
    const ctx = loadStation();
    const lair = { structureType: "keeperLair", pos: makePos(41, 14, "W34N55") };
    const lairWest = { structureType: "keeperLair", pos: makePos(7, 17, "W34N55") };
    ctx.StationSources.outerDefensePosts = () => [lair, lairWest];
    const west = { id: "kw", body: [{ type: "attack" }], getActiveBodyparts: t => (t === "attack" ? 1 : 0), pos: makePos(3, 16, "W34N55") };
    const east = { id: "ke", body: [{ type: "attack" }], getActiveBodyparts: t => (t === "attack" ? 1 : 0), pos: makePos(35, 27, "W34N55") };
    const busy = makeCreep(ctx, { x: 35, y: 28, body: [{ type: "ranged_attack" }] });
    busy.memory.role = "outerHarvestDefenser";
    busy.memory.targetId = "ke";                       // 正在打东边那只
    const idleNear = makeCreep(ctx, { x: 42, y: 13, body: [{ type: "ranged_attack" }] });
    idleNear.memory.role = "outerHarvestDefenser";     // 次近且空闲
    const room = {
        name: "W34N55",
        find(c) {
            if (c == CONSTANTS.FIND_HOSTILE_CREEPS) return [west, east];
            if (c == CONSTANTS.FIND_MY_CREEPS) return [busy, idleNear];
            if (c == CONSTANTS.FIND_HOSTILE_STRUCTURES) return [lair, lairWest];
            return [];
        },
    };
    ctx.Game.getObjectById = id => (id === "kw" ? west : id === "ke" ? east : null);
    idleNear.room = room;
    ctx.Creep.prototype.outerDefense.call(idleNear);
    assert.ok(idleNear.calls.some(c => c[0] === "rangedAttack" && c[1] === "kw"),
        "an idle defender must take the unclaimed hostile even though a busy one is nearer");
    // 忙碌者保持现有目标不被抢走
    busy.room = room;
    ctx.Creep.prototype.outerDefense.call(busy);
    assert.equal(busy.memory.targetId, "ke", "an engaged defender keeps its own target");
}

{
    // === 挨得近的两个敌人由同一只防守爬兼顾，不另派人（用户确认的语义） ===
    const ctx = loadStation();
    const lair = { structureType: "keeperLair", pos: makePos(41, 14, "W34N55") };
    ctx.StationSources.outerDefensePosts = () => [lair];
    const h1 = { id: "h1", body: [{ type: "attack" }], getActiveBodyparts: t => (t === "attack" ? 1 : 0), pos: makePos(40, 15, "W34N55") };
    const h2 = { id: "h2", body: [{ type: "attack" }], getActiveBodyparts: t => (t === "attack" ? 1 : 0), pos: makePos(42, 16, "W34N55") };
    const busy = makeCreep(ctx, { x: 41, y: 15, body: [{ type: "ranged_attack" }] });
    busy.memory.role = "outerHarvestDefenser";
    busy.memory.targetId = "h1";
    const idle = makeCreep(ctx, { x: 43, y: 13, body: [{ type: "ranged_attack" }] });
    idle.memory.role = "outerHarvestDefenser";
    const room = {
        name: "W34N55",
        find(c) {
            if (c == CONSTANTS.FIND_HOSTILE_CREEPS) return [h1, h2];
            if (c == CONSTANTS.FIND_MY_CREEPS) return [busy, idle];
            if (c == CONSTANTS.FIND_HOSTILE_STRUCTURES) return [lair];
            return [];
        },
    };
    ctx.Game.getObjectById = id => (id === "h1" ? h1 : id === "h2" ? h2 : null);
    idle.room = room;
    ctx.Creep.prototype.outerDefense.call(idle);
    assert.ok(!idle.calls.some(c => c[0] === "attack" || c[0] === "rangedAttack"),
        "a hostile pair within engage spread must be covered by the engaged defender alone");
}

// ───────── stopRemote：常驻停用某矿，判据**不能依赖视野** ─────────
//
// 旧写法 `Game.rooms[rn] && Game.rooms[rn].flags("stopRemote")` 要求先看得见那个房。
// 但常驻停用恰恰要在「爬撤走、失去视野」之后依然生效 —— 一没视野守卫就静默失效、
// 又开始补员，而 keeper 不需要视野也能走进矿里，矿会自己活回来。所以改成遍历
// Game.flags（旗子始终属于账号，不依赖视野）按「名字前缀 + 房名」查。
{
    const ctx = loadHarvest({ rooms: {} });
    const S = ctx.StrategyOuterHarvest;
    ctx.Game.flags = {};

    assert.equal(S.hasStopRemoteFlag("W35N55"), false, "没有旗就是不暂停");

    ctx.Game.flags = { stopRemote_W35N55: { pos: { roomName: "W35N55" } } };
    // 本用例的关键前提：Game 里**根本没有** rooms（= 完全没有视野）
    assert.equal(ctx.Game.rooms, undefined, "前提：没有房间视野");
    assert.equal(S.hasStopRemoteFlag("W35N55"), true, "失去视野也要认出停用旗");
    assert.equal(S.hasStopRemoteFlag("W34N55"), false, "只管自己那个房");

    // 语义与引擎 Room.prototype.flags(name) 一致：**名字前缀**匹配
    ctx.Game.flags = { stopRemote2: { pos: { roomName: "W35N55" } } };
    assert.equal(S.hasStopRemoteFlag("W35N55"), true, "前缀匹配");

    ctx.Game.flags = { har_W33N55_W35N55: { pos: { roomName: "W35N55" } } };
    assert.equal(S.hasStopRemoteFlag("W35N55"), false, "har 旗不是停用旗");

    assert.equal(S.hasStopRemoteFlag(undefined), false, "空房名不能炸");
    ctx.Memory.stopOuterMines = {W35N55: true};
    assert.equal(S.hasStopRemoteFlag("W35N55"), true, "Memory.stopOuterMines 也能停用矿房（无旗子）");
    assert.equal(S.hasStopRemoteFlag("W34N55"), false);
    delete ctx.Memory.stopOuterMines;
}

// ───────── 分组表的缓存键必须稳定：调用点不能传不同顺序的 lair 列表 ─────────
//
// outerDefenseLairGroups 的键就是 `lairs.map(id).join(",")`，所以**传入顺序不同 =
// 两个不同的键**。原来 outerDefense 传 room.find 的引擎顺序、outerDefensePosts 传
// 坐标排序顺序 ⇒ 每 tick 互相把对方的缓存打掉，整组 PathFinder（4 个窝 = 6 次跨房
// 寻路）被反复重算。实测 outerHarvestDefenser 3 只吃 3.47 CPU/tick（1.16/只，
// 占全部爬的 37%），主因就是这个。现在三处统一走 defenseLairs。
{
    let searches = 0;
    const ctx = loadStation({ PathFinder: { search: () => { searches++; return { path: [0, 1, 2, 3, 4] }; } } });
    const S = ctx.StationSources;

    // 故意让「引擎顺序」与「坐标排序」不同：(7,17) 的 x 更小，应排到前面
    const east = { id: "a1", structureType: "keeperLair", pos: makePos(41, 14, "W34N55") };
    const west = { id: "b2", structureType: "keeperLair", pos: makePos(7, 17, "W34N55") };
    const room = { name: "W34N55", memory: {}, getHostileStructures: () => [east, west] };

    const lairs = S.defenseLairs(room);
    assert.deepEqual(lairs.map(e => e.id), ["b2", "a1"],
        "defenseLairs 按 x 升序排序（这份顺序就是缓存键），与传入的引擎顺序不同");
    assert.equal(S.defenseLairs(room), lairs, "同 tick 同房只算一次（返回同一份）");

    S.outerDefenseLairGroups(room, lairs);
    const first = searches;
    assert.ok(first > 0, "首次要真算：PathFinder 至少跑一次");

    S.outerDefenseLairGroups(room, lairs);
    assert.equal(searches, first, "同一份列表第二次必须命中缓存，不再寻路");

    // 反过来演示「顺序不同就打掉缓存」—— 这正是原来的 bug 形态，
    // 所以三个调用点必须全部走 defenseLairs，不能自建列表。
    // 注意要传真正的反序（[a1, b2]），排序后的 [b2, a1] 和上面同序、不会让键变化。
    S.outerDefenseLairGroups(room, [east, west]);
    assert.ok(searches > first, "顺序不同就会重算（所以调用点必须同源）");

    // 源码层面兜一层：自建 keeper lair 列表只应出现在 defenseLairs 内部
    const codeOnly = stationSource.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
    const builders = codeOnly.match(/filter\(e => e\.structureType == STRUCTURE_KEEPER_LAIR\)/g) || [];
    assert.equal(builders.length, 1,
        "只允许 defenseLairs 内部自建列表；别处自建会让缓存键漂移（曾经因此每 tick 重跑整组寻路）");
    assert.ok(/let lairs = pro\.defenseLairs\(room\)/.test(codeOnly),
        "outerDefensePosts 必须走 defenseLairs");
}


// === 同组两只待命防守爬按名字序错开驻守距离（用户 2026-11-21：两只一直对穿/堵路） ===
{
    const ctx = loadStation();
    const lair = { structureType: "keeperLair", pos: makePos(41, 14, "W34N55") };
    ctx.StationSources.outerDefensePosts = () => [lair];
    ctx.StationSources.outerDefensePatrolTarget = () => lair;
    const defA = makeCreep(ctx, { x: 30, y: 14, memory: { role: "outerHarvestDefenser", defenseGroup: 0 } });
    defA.name = "a";
    const defB = makeCreep(ctx, { x: 32, y: 14, memory: { role: "outerHarvestDefenser", defenseGroup: 0 } });
    defB.name = "b";
    ctx.StationSources.defenseAllies = () => [defA, defB];
    ctx.StationSources.defenseHostiles = () => [];
    const room = { name: "W34N55", find: () => [] };
    defA.room = room;
    defB.room = room;
    ctx.Creep.prototype.outerDefense.call(defA);
    ctx.Creep.prototype.outerDefense.call(defB);
    const mvA = defA.calls.find(c => c[0] === "moveTo");
    const mvB = defB.calls.find(c => c[0] === "moveTo");
    assert.ok(mvA && mvB, "两只都该走向岗位");
    assert.equal(mvA[3] && mvA[3].range, 1, "名字序第 1 名贴窝 range1");
    assert.equal(mvB[3] && mvB[3].range, 2, "名字序第 2 名退到 range2（不同格，不再对穿/堵路）");

    // 不同组各一只（mates=1）→ 行为不变：贴窝 range1
    const ctx2 = loadStation();
    ctx2.StationSources.outerDefensePosts = () => [lair];
    ctx2.StationSources.outerDefensePatrolTarget = () => lair;
    const solo = makeCreep(ctx2, { x: 30, y: 14, memory: { role: "outerHarvestDefenser", defenseGroup: 0 } });
    solo.name = "solo";
    ctx2.StationSources.defenseAllies = () => [solo];
    ctx2.StationSources.defenseHostiles = () => [];
    solo.room = { name: "W34N55", find: () => [] };
    ctx2.Creep.prototype.outerDefense.call(solo);
    const mvSolo = solo.calls.find(c => c[0] === "moveTo");
    assert.equal(mvSolo[3] && mvSolo[3].range, 1, "单只防守爬仍贴窝 range1（行为不变）");
}


{
    // === 贴身命中后必须原地攻击：不得再向目标格 move（用户 2026-11-26）===
    // 旧实现照搬 attackAndChase，每 tick 命中后再 move 向敌方方位；两边同时
    // 迈步时会互换位置/反复对穿，攻击节奏被自己的移动意图打乱。
    const ctx = loadStation();
    const invader = {
        id: "inv1",
        owner: { username: "Invader" },
        body: [{ type: "attack" }],
        hits: 300, hitsMax: 1000,
        pos: makePos(40, 15, "W34N55"),
        getActiveBodyparts(type) { return type == "attack" ? 1 : 0; },
    };
    const defender = makeCreep(ctx, {
        x: 41, y: 15, hits: 5000, hitsMax: 5000,
        body: [{ type: "move" }, { type: "attack" }, { type: "heal" }],
        memory: { role: "outerHarvestDefenser", targetId: "inv1" },
    });
    const room = {
        name: "W34N55",
        find(c) {
            if (c == CONSTANTS.FIND_HOSTILE_CREEPS) return [invader];
            if (c == CONSTANTS.FIND_MY_CREEPS) return [defender];
            if (c == CONSTANTS.FIND_HOSTILE_STRUCTURES) return [];
            return [];
        },
    };
    defender.room = room;
    defender.pos.roomRef = room;
    defender.headTask = () => ({ taskName: "outerDefense", id: "src1", roomName: "W34N55", x: 40, y: 15 });
    ctx.Game.getObjectById = id => (id == "inv1" ? invader : null);
    ctx.StationSources.outerDefensePosts = () => [];
    ctx.Creep.prototype.outerDefense.call(defender);
    assert.ok(defender.calls.some(c => c[0] === "attack" && c[1] === "inv1"),
        "贴身时每 tick 都必须 attack");
    assert.ok(!defender.calls.some(c => c[0] === "move"),
        "命中后不得再发 move，否则会与 Invader 对穿/换位");
    assert.ok(!defender.calls.some(c => c[0] === "moveTo"),
        "已经相邻时不得再 moveTo");
}
console.log("outer defense adjacent combat: stay put and attack");

// Post-clear support runs before retirement. Approach while self-healing,
// then switch to full adjacent heal rather than holding ranged-heal distance.
{
    const ctx = loadStation();
    const defender = makeCreep(ctx, {x:10,y:10,hits:2100,hitsMax:2200,
        body:[{type:"heal"}], memory:{outerHealAfterInvader:true,role:"outerHarvestDefenser"}});
    const patient = makeCreep(ctx, {x:13,y:10,hits:300,hitsMax:1000});
    const room = {name:"W34N55",find:t=>t===CONSTANTS.FIND_MY_CREEPS?[defender,patient]:[]};
    defender.room = room;patient.room = room;
    // This used to recycle the dedicated fighter immediately on Invader=0.
    defender.headTask = () => ({taskName:"outerDefense",roomName:room.name,invaderDuoSpawn:true});
    ctx.Game.rooms = {[room.name]:room};
    ctx.Creep.prototype.outerDefense.call(defender);
    assert.ok(defender.calls.some(a=>a[0]==="heal" && a[1]==="self"));
    assert.ok(defender.calls.some(a=>a[0]==="moveTo" && a[1]===13 && a[3]?.range===1));
    assert.ok(!defender.calls.some(a=>a[0]==="pop"),"do not recycle a defender while allies need aid");
    defender.pos.x = 12;defender.calls.length = 0;ctx.Game.time++;
    ctx.Creep.prototype.outerDefense.call(defender);
    assert.deepEqual(defender.calls,[["heal",patient.id]],"within one tile use direct heal on the ally");
}

// Live E57S29 profile: the budget counts LO healing, GO armor and melee hit-back.
{
    const roomName = "E57S29";
    const parts = (type,n,boost) => Array.from({length:n},() => ({type,hits:100,boost}));
    const invader = (id,x,y,body) => ({id,body,hits:1000,hitsMax:1000,ticksToLive:500,
        owner:{username:"Invader"},pos:makePos(x,y,roomName)});
    const striker = invader("striker",2,11,[...parts("tough",2,"GO"),...parts("move",5),
        ...parts("ranged_attack",1,"KO"),...parts("work",1,"ZH"),...parts("attack",1,"UH")]);
    const healer = invader("healer",5,10,[...parts("move",5),...parts("heal",5,"LO")]);
    let hostiles = [striker,healer], structures = [], spawns = [];
    const room = {name:roomName,
        getHostileCreeps: () => hostiles,
        find(type) {
        return type === CONSTANTS.FIND_HOSTILE_CREEPS ? hostiles : type === CONSTANTS.FIND_HOSTILE_STRUCTURES ? structures : [];
    }};
    const ctx = loadStation({
        STRUCTURE_TOWER:"tower", BODYPART_COST:{move:50,attack:80,heal:250,tough:10,ranged_attack:150},
        BOOSTS:{attack:{UH:{attack:2}},ranged_attack:{KO:{rangedAttack:2}},tough:{GO:{damage:0.7}},heal:{LO:{heal:2}}},
        BOOST_RES:{damage:[null,"KH","KH2O","XKH2O"],heal:[null,"LH","LH2O","XLH2O"],
            rangedAttack:[null,"KO","XKHO2","XKHO2"]},
        StationLab:{boostAble:()=>false},
        _:{values:Object.values,keys:Object.keys},
        ManagerCreeps:{calcBodyPart:counts=>Array.isArray(counts)
            ? counts.flatMap(([type,n])=>Array(n).fill(type))
            : Object.keys(counts).flatMap(k=>Array(counts[k]).fill(k))},
        UtilsTask:{taskOutView:(id,roomName,x,y,taskName,reg,ops)=>({id,roomName,x,y,taskName,...ops})},
        StationHive:{trySpawn(_room,_home,body,role,tasks){spawns.push({body,role,tasks});return "duo1";}},
    });
    ctx.Game.rooms = {[roomName]:room};ctx.Game.creeps = {};
    ctx.Game.map = {getRoomLinearDistance:()=>1};
    ctx.Memory.rooms[roomName] = {stationSources:{s:{id:"s",roomName,x:26,y:3,pathTime:64}}};
    const station = ctx.StationSources, home = {name:"E56S29",energyAvailable:2300};
    const body = [...parts("move",11),...parts("attack",10),...parts("heal",1)];
    const tick = () => ctx.Game.time++;
    let state = station.outerRetreatCheck(roomName);
    assert.equal(state.duo.targets[0].id,"healer");
    assert.equal(state.duo.targets[0].heal,120);
    assert.equal(station.outerInvaderDuoFightTicks(state.duo.targets,body,2200),10);
    assert.equal(station.trySpawnOuterDefenser(roomName,{...home,energyAvailable:1599},true),null,
        "a visible pair is held before legacy size/energy dispatch");
    striker.ticksToLive = healer.ticksToLive = 120;
    tick();
    assert.equal(station.trySpawnOuterDefenser(roomName,home,true),null,
        "an already-expiring visible group remains held");
    striker.ticksToLive = healer.ticksToLive = 500;
    tick();
    const ready = makeCreep(ctx,{x:3,y:11,hits:2150,hitsMax:2200,body,memory:{role:"outerHarvestDefenser"}});
    ready.name = "ready";ready.room = room;ready.pos.roomName = roomName;ready.ticksToLive = 1000;
    const task = {taskName:"outerDefense",id:"s",roomName};
    ready.headTask = () => task;ctx.Game.creeps.ready = ready;
    assert.equal(station.trySpawnOuterDefenser(roomName,home,true),null,
        "a visible pair does not create another legacy external operation");
    ctx.Creep.prototype.outerDefense.call(ready);
    assert.deepEqual(ready.calls,[["attack","striker"]],"两个 Invader 先打最近的（striker 距离 1，healer 距离 3）");
    ready.calls.length = 0;
    // 同距离时按非 heal 优先，仍然不会固定先打 healer。
    striker.pos = makePos(2,11,roomName);
    healer.pos = makePos(3,10,roomName);
    hostiles = [striker,healer];tick();
    ctx.Creep.prototype.outerDefense.call(ready);
    assert.deepEqual(ready.calls,[["attack","striker"]],"距离相同时优先非 heal 目标");
    ready.calls.length = 0;
    // healer 更近时仍然先打 healer：选目标是按距离，不是固定反 heal。
    striker.pos = makePos(3,13,roomName);
    healer.pos = makePos(3,10,roomName);
    hostiles = [striker,healer];tick();
    ctx.Creep.prototype.outerDefense.call(ready);
    assert.deepEqual(ready.calls,[["attack","healer"]],"最近的是 healer 时先打 healer");
    ready.calls.length = 0;
    hostiles = [striker];tick();
    ctx.Creep.prototype.outerDefense.call(ready);
    assert.deepEqual(ready.calls,[["attack","striker"]],"finish the surviving attacker without retriggering the normal heal/attack collision");

    hostiles = [striker,healer];ctx.Game.creeps = {};tick();
    structures = [{structureType:"tower"}];
    assert.equal(station.trySpawnOuterDefenser(roomName,home,true),null,
        "legacy fallback must not dispatch a visible pair, even when a tower is also present");
    assert.equal(spawns.length,0,"the visible-pair fallback issued no spawn intent");
    structures = []; tick();
    assert.equal(station.trySpawnOuterDefenser(roomName,home,true),null,
        "legacy fallback must not dispatch a visible pair after tower removal");
    assert.equal(spawns.length,0,"the visible-pair fallback remains spawn-free");
    hostiles = [striker,healer,invader("extra",3,12,parts("attack",10))];tick();
    assert.equal(station.trySpawnOuterDefenser(roomName,home,true),null,
        "legacy fallback must also hold visible groups larger than a pair");
    assert.equal(spawns.length,0,"larger visible groups issue no legacy spawn intent");

    // The same fallback gate must hold an active remembered pair after vision is lost.
    delete ctx.Game.rooms[roomName];
    ctx.Memory.rooms[roomName].outerRetreat = {tick:ctx.Game.time, count:2,
        lastSeen:ctx.Game.time, expireAt:ctx.Game.time+5000, threatCount:2};
    tick();
    assert.equal(station.trySpawnOuterDefenser(roomName,home,true),null,
        "remembered active pair must not be re-dispatched without vision");
    assert.equal(spawns.length,0,"remembered-pair fallback issues no spawn intent");

    // 只剩 heal-only Invader：它不造成伤害，但入侵期限必须保留。
    ctx.Game.rooms[roomName] = room;
    hostiles = [healer]; ctx.Game.creeps = {}; tick();
    ctx.Memory.rooms[roomName].outerRetreat = {tick:ctx.Game.time-1, count:2,
        lastSeen:ctx.Game.time-1, expireAt:ctx.Game.time+5000, threatCount:1};
    assert.equal(station.outerInvaderThreatCount(room), 0, "heal-only Invader 不计入威胁");
    assert.equal(station.outerRetreatCheck(roomName).expireAt,ctx.Game.time+healer.ticksToLive,
        "heal-only 仍记录最后一次测得的自然死亡时刻");
    assert.equal(station.outerDefenseQuota(room, roomName), 0, "旧防守编制不负责派单独 healer 的新反制");
    const idle = makeCreep(ctx,{x:3,y:11,hits:2200,hitsMax:2200,body,
        memory:{role:"outerHarvestDefenser"}});
    idle.name = "idle"; idle.room = room; idle.pos.roomName = roomName; idle.ticksToLive = 1000;
    const idleTask = {taskName:"outerDefense",id:"s",roomName}; idle.headTask = () => idleTask;
    ctx.Creep.prototype.outerDefense.call(idle);
    assert.equal(station.trySpawnOuterDefenser(roomName,home,true),null,
        "没有无强化 operation 时，不能用旧派发绕过 healer 的反制选择");
}
// FIND_HOSTILE_CREEPS includes foreign scouts and miners. Only live damage
// parts may trigger external defense/mixed-raid classification.
{
    const ctx=loadStation();
    const mount=name=>vm.runInNewContext("(function(){"+
        fs.readFileSync(path.join(root,"modules",name),"utf8")+"\n})()",ctx);
    mount("strategy_outerHarvest.js");
    mount("strategy_outerInvaderDefense.js");
    const scout={id:"scout",owner:{username:"Dakryolith"},body:[{type:"move",hits:100}]};
    const exhausted={id:"exhausted",owner:{username:"Other"},body:[
        {type:"attack",hits:0},{type:"move",hits:100}]};
    const armed={id:"armed",owner:{username:"Other"},body:[{type:"ranged_attack",hits:100}]};
    // 用户 2026-12-06：Dakryolith 的 PowerHarvester（带 ATTACK 的玩家过路爬，
    // 去 Power Bank 矿区，不攻击我们的爬）按不存在处理；Invader NPC 同名仍算。
    const harvester={id:"ph",name:"PowerHarvester1E33S30",owner:{username:"Dakryolith"},
        body:[{type:"attack",hits:100},{type:"move",hits:100}]};
    const npcHarvester={id:"npch",name:"PowerHarvester",owner:{username:"Invader"},
        body:[{type:"attack",hits:100}]};
    const host=[scout,exhausted,harvester];
    const room={name:"E33S29",getHostileCreeps:()=>host,find:()=>[]};
    ctx.Game.rooms={[room.name]:room};
    assert.equal(ctx.StrategyOuterHarvest.roomNeedsDefense(room,{pos:{roomName:room.name}}),false,
        "PowerHarvester 经过外矿房不触发防守/民用暂停");
    assert.equal(ctx.StationSources.outerHostileIsThreat(harvester),false,
        "PowerHarvester 过路爬不算威胁");
    assert.equal(ctx.StationSources.outerHostileIsThreat(npcHarvester),true,
        "Invader NPC 同名不豁免");
    assert.equal(ctx.StationSources.outerHostileIsThreat(armed),true);
    assert.equal(ctx.Memory.rooms[room.name].outerInvaderSeen.otherHostiles||0,0);
    const invader={id:"npc",owner:{username:"Invader"},body:[{type:"attack",hits:100}]};
    ctx.OuterInvaderPlan={profile:()=>({id:"npc",a:1,r:0,h:0,m:1,boosts:[],hp:100,until:ctx.Game.time+150})};
    delete ctx.Game._outerInvaderDefenseIntel;
    host.push(invader);
    const intel=ctx.OuterInvaderDefense.observe(room);
    assert.equal(intel.mixed,false,"a harmless scout does not change an actual Invader's rating");
    assert.equal(intel.units.length,1);
}

{
    // === outerOccupy：小 ATTACK 驻守占矿（用户 2026-12-03） ===
    const ctx = loadStation({CLAIM: "claim", WHO_AM_I: "an_w"});
    ctx.Memory.contestRooms = {E46S29: true};
    const mkTarget = (id, claim = 0) => ({
        id, owner: {username: "Rival"},
        getActiveBodyparts(t) { return t === "claim" ? claim : 0; },
    });
    const controller = {id: "ctrl", pos: makePos(25, 25, "E46S29"),
        reservation: {username: "Rival", ticksToEnd: 3000}};
    const room = {name: "E46S29", controller,
        find(type) { return type === 101 ? room.hostiles : []; }, hostiles: []};

    // ① 行军：目标房外 → 走房间中心，不攻击
    const travel = makeCreep(ctx, {x: 0, y: 24});
    travel.room = {name: "E47S29", find: () => []};
    travel.headTask = () => ({taskName: "outerOccupy", roomName: "E46S29"});
    ctx.Creep.prototype.outerOccupy.call(travel);
    assert.ok(travel.calls.some(c => c[0] === "moveTo" && c[1] === 25 && c[2] === 25),
        "占矿爬在房外必须走向目标房中心");

    // ② 房内：优先攻击带 CLAIM 的对方 reserver
    const resv = mkTarget("enemyResv", 2), worker = mkTarget("enemyWorker");
    room.hostiles = [worker, resv];
    const fight = makeCreep(ctx, {x: 24, y: 24, body: [{type: "attack"}, {type: "move"}]});
    fight.room = room;
    fight.headTask = () => ({taskName: "outerOccupy", roomName: "E46S29"});
    ctx.Creep.prototype.outerOccupy.call(fight);
    assert.ok(fight.calls.some(c => c[0] === "attack" && c[1] === "enemyResv"),
        "占矿爬必须优先点掉带 CLAIM 的 reserver");
    assert.equal(fight.memory.occupyClearSince, undefined);

    // ②-b 对方带武装：先杀武装防守爬（哪怕 reserver 带 CLAIM）
    const defender = mkTarget("enemyDef");
    defender.getActiveBodyparts = t => (t === "attack" ? 10 : 0);
    room.hostiles = [resv, defender];
    const brawl = makeCreep(ctx, {x: 24, y: 24, body: [{type: "attack"}, {type: "move"}]});
    brawl.room = room;
    brawl.headTask = () => ({taskName: "outerOccupy", roomName: "E46S29"});
    ctx.Creep.prototype.outerOccupy.call(brawl);
    assert.ok(brawl.calls.some(c => c[0] === "attack" && c[1] === "enemyDef"),
        "对方带武装时必须先杀武装防守爬");
    room.hostiles = [];

    // ②-c 占矿体型：无武装小 A:M；武装对手 AMH（无 TOUGH），按容量收缩
    ctx.BODYPART_COST = {attack: 80, move: 50, tough: 10, heal: 250};
    const small = ctx.StationSources.occupierBody(2300, false);
    assert.equal(small.filter(p => p === "attack").length, 6, "无武装：最多 6 对 A:M");
    assert.ok(!small.includes("tough"));
    const countOf = (b, t) => b.filter(p => p === t).length;
    const heavy = ctx.StationSources.occupierBody(2300, true);
    assert.deepEqual({a: countOf(heavy, "attack"), h: countOf(heavy, "heal"),
        m: countOf(heavy, "move"), tough: heavy.includes("tough")},
        {a: 11, h: 3, m: 11, tough: false}, "武装对手：AMH 近战（2300 容量 11A/3H/11M）");
    assert.equal(heavy[0], "attack", "AMH 顺序：ATTACK 在前");
    assert.equal(countOf(heavy, "move"), countOf(heavy, "attack"), "A:M 保持 1:1");
    const lowCap = ctx.StationSources.occupierBody(1300, true);
    assert.deepEqual({a: countOf(lowCap, "attack"), h: countOf(lowCap, "heal")},
        {a: 6, h: 2}, "低容量同样按预算收缩（1300 容量 6A/2H）");

    // ②-d 占矿开关撤销：立即回收，不再交战
    room.hostiles = [resv, defender];
    ctx.Memory.contestRooms = {};
    const abort = makeCreep(ctx, {x: 24, y: 24, body: [{type: "attack"}]});
    abort.room = room;
    abort.headTask = () => ({taskName: "outerOccupy", roomName: "E46S29"});
    ctx.Creep.prototype.outerOccupy.call(abort);
    assert.ok(abort.calls.some(c => c[0] === "pop") && abort.calls.some(c => c[0] === "add"),
        "contest 关闭后占矿爬必须立即回收");
    room.hostiles = [];

    // ③ 清场 + 对方 reservation 仍在：驻守控制器旁等 reserver 磨完（不回收）
    room.hostiles = [];
    ctx.Memory.contestRooms = {E46S29: true};
    const guard = makeCreep(ctx, {x: 24, y: 24});
    guard.room = room;
    guard.headTask = () => ({taskName: "outerOccupy", roomName: "E46S29"});
    ctx.Creep.prototype.outerOccupy.call(guard);
    assert.ok(!guard.calls.some(c => c[0] === "pop"), "对方 reservation 还在时不得回收");
    assert.ok(guard.calls.some(c => c[0] === "moveTo"), "驻守应靠向控制器");

    // ④ 清场且 reservation 归我方：满 120 tick 后回收；contest 关闭立即回收
    controller.reservation = {username: "an_w", ticksToEnd: 3000};
    const retire = makeCreep(ctx, {x: 25, y: 24});
    retire.room = room;
    retire.memory = {occupyClearSince: ctx.Game.time - 121};
    retire.headTask = () => ({taskName: "outerOccupy", roomName: "E46S29"});
    ctx.Creep.prototype.outerOccupy.call(retire);
    assert.ok(retire.calls.some(c => c[0] === "pop") && retire.calls.some(c => c[0] === "add"),
        "清场 120 tick 后驻守爬应回收");

    ctx.Memory.contestRooms = {};
    const stop = makeCreep(ctx, {x: 25, y: 24});
    stop.room = room;
    stop.headTask = () => ({taskName: "outerOccupy", roomName: "E46S29"});
    ctx.Creep.prototype.outerOccupy.call(stop);
    assert.ok(stop.calls.some(c => c[0] === "pop"), "关掉 contest 后驻守爬立即回收");

    // ⑤ 策略接线：占矿派发 + 占矿期经济闸；占矿房不再叠常规防守爬
    assert.ok(harvestSource.includes("trySpawnOuterOccupier"), "策略必须派占矿爬");
    assert.ok(harvestSource.includes("outerContested(targetRoomName)"), "占矿期必须跳过经济补员");
    const stationCode = fs.readFileSync(path.join(root, "modules", "station_sources.js"), "utf8");
    assert.ok(stationCode.includes("Memory.contestRooms[targetName]"),
        "占矿房的玩家敌对由占矿爬负责，常规防守不再叠一只");
    assert.ok(stationCode.includes("if (keepers == 0 && otherFoes) return 1;"),
        "玩家敌对的普通外矿防守配额必须为 1");
}


{
    // === 玩家武装爬必须触发外矿撤退（E46S29 反杀教训） ===
    const ctx = loadStation({WHO_AM_I: "an_w"});
    const armed = {id: "p1", owner: {username: "Rival"}, ticksToLive: 800,
        getActiveBodyparts: t => (t === "attack" ? 5 : 0),
        body: [{type: "attack", hits: 100}, {type: "move", hits: 100}]};
    const unarmed = {id: "p2", owner: {username: "Rival"}, ticksToLive: 800,
        getActiveBodyparts: () => 0, body: [{type: "work", hits: 100}, {type: "move", hits: 100}]};
    const room = {name: "E46S29", controller: {id: "c", pos: makePos(25, 25, "E46S29")},
        find: type => (type === 101 ? room.hostiles : []), hostiles: [unarmed]};
    ctx.Memory.rooms.E46S29 = {};
    ctx.Game.rooms = {E46S29: room};
    assert.equal(ctx.StationSources.outerRetreatCheck(room), null, "无武装玩家爬不触发撤退");
    room.hostiles = [unarmed, armed];
    ctx.Game._outerInvaderCnt = {};
    const state = ctx.StationSources.outerRetreatCheck(room);
    assert.ok(state && state.threatCount >= 1, "玩家武装爬必须触发外矿撤退");
    assert.equal(state.invadersOnly, false);
}


{
    // === 玩家敌对：普通外矿防守配额 = 1（用户 2026-12-03：一只就行） ===
    const ctx = loadStation({WHO_AM_I: "an_w"});
    const player = {owner: {username: "Rival"}, body: [],
        getActiveBodyparts: () => 0};
    const mkRoom = (hostiles, structures = []) => ({name: "E46S29",
        find: t => (t === 101 ? hostiles : (t === 107 ? structures : []))});
    assert.equal(ctx.StationSources.outerDefenseQuota(mkRoom([player]), "E46S29"), 1,
        "玩家敌对的普通外矿只需一只防守爬");
}

{
    // === 驻守站位（用户 2026-12-06）：不卡边境/道路；附近没有空位返回 false ===
    const ctx = loadStation({STRUCTURE_ROAD: "road", STRUCTURE_CONTAINER: "container",
        LOOK_CREEPS: "creeps"});
    const S = ctx.StationSources;
    const calls = [];
    const mk = (x, y, lookFor) => ({
        name: "shard2_1_1",
        pos: Object.assign(makePos(x, y, "E53S22"), {lookFor}),
        moveTo(target, opts) { calls.push([target, opts]); return 0; },
    });
    // 边境门格 (26,0)：必须挪进内圈（离边界 ≥2 格）。
    assert.equal(S.parkOuterDefender(mk(26, 0, () => [])), true);
    assert.equal(calls.length, 1, "贴边格必须让开");
    assert.ok(calls[0][0].x >= 2 && calls[0][0].x <= 47
        && calls[0][0].y >= 2 && calls[0][0].y <= 47,
        "目标必须是内圈格：" + calls[0][0].x + "," + calls[0][0].y);
    calls.length = 0;
    // 已经在干净内圈：不动。
    assert.equal(S.parkOuterDefender(mk(6, 25, () => [])), true);
    assert.equal(calls.length, 0, "干净站位不得来回挪");
    // 站在道路格：让开。
    const roadAt = type => (type === "structures" ? [{structureType: "road"}] : []);
    assert.equal(S.parkOuterDefender(mk(6, 25, roadAt)), true);
    assert.equal(calls.length, 1, "道路格必须让开");

    // 脚下只有自己时不能被判成「被占」（用户 2026-12-07：会左右横跳）。
    calls.length = 0;
    let selfRef;
    const selfOccupied = {
        name: "shard2_1_1",
        pos: Object.assign(makePos(6, 25, "E53S22"), {
            lookFor(type) { return type === "creeps" ? [selfRef] : []; },
        }),
        moveTo(target, opts) { calls.push([target, opts]); return 0; },
    };
    selfRef = selfOccupied;
    assert.equal(S.parkOuterDefender(selfOccupied), true);
    assert.equal(calls.length, 0, "脚下只有自己时必须原地驻守，不得每 tick 挑相邻格来回横跳");

    // 走不出去的死角/四周不可走：不驻守，返回 false 让调用方回收。
    const ctxDead = loadStation({STRUCTURE_ROAD: "road", STRUCTURE_CONTAINER: "container",
        LOOK_CREEPS: "creeps",
        RoomPosition: function (x, y, roomName) {
            return Object.assign(makePos(x, y, roomName), {walkable: () => false, lookFor: () => []});
        }});
    assert.equal(ctxDead.StationSources.parkOuterDefender({
        name: "dead", pos: makePos(25, 25, "E53S22"), moveTo() { return 0; },
    }), false, "无路可走的死角不得驻守");

    // 半径 3 内全是道路（没有可站的内圈格）：返回 false，让调用方回收。
    const allRoad = type => (type === "structures" ? [{structureType: "road"}] : []);
    const ctx2 = loadStation({STRUCTURE_ROAD: "road", STRUCTURE_CONTAINER: "container",
        LOOK_CREEPS: "creeps",
        RoomPosition: function (x, y, roomName) {
            return Object.assign(makePos(x, y, roomName), {lookFor: allRoad});
        }});
    assert.equal(ctx2.StationSources.parkOuterDefender(mk(25, 25, allRoad)), false,
        "周围全是道路 ⇒ 返回 false（调用方回收）");
}
