/**
 * 外矿搬运/修路爬体型、旧 Link 卸货任务迁移 + 防守满员闸的回归测试。
 *
 * 三块都用 VM 跑**真实模块源码**（桩掉 Game / Memory / Creep / Room），
 * 而不是断言源码字符串 —— 负对照能直接验（把实现改回旧写法，测试必须失败）：
 *   · 搬运爬回程：旧 Link 任务直接改发 Storage
 *   · 体型：部件数 ≤ 50（旧版修路爬 77 部件，spawnCreep 直接 ERR_INVALID_ARGS）
 *   · 防守满员闸：编制不满时暂停外矿生产（旧版 allDefendersFull 未定义，
 *     每 6 tick 抛 ReferenceError 把整条外矿生产链打断）
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = name => fs.readFileSync(path.join(root, "modules", name), "utf8");

const ARRAY_PATCH = `
Array.prototype.head = function () { return this.length ? this[0] : undefined; };
Array.prototype.last = function () { return this.length ? this[this.length - 1] : undefined; };
Array.prototype.maxBy = function (fn) {
    let best, bestV;
    this.forEach(x => { let v = fn(x); if (best === undefined || v > bestV) { best = x; bestV = v; } });
    return best;
};
Array.prototype.sum = function () { return this.reduce((a, b) => a + b, 0); };
`;

// lodash 的 Array 扩展：宿主 realm（桩对象返回值）和 VM realm（模块自己造的数组）
// 两边都要补，否则 `.head()` 只在一边可用
const ARRAY_EXT = {
    head: function () { return this.length ? this[0] : undefined; },
    last: function () { return this.length ? this[this.length - 1] : undefined; },
    sum: function () { return this.reduce((a, b) => a + b, 0); },
    maxBy: function (fn) {
        let best, bestV;
        this.forEach(x => { let v = fn(x); if (best === undefined || v > bestV) { best = x; bestV = v; } });
        return best;
    },
};
for (const name in ARRAY_EXT) {
    if (!Array.prototype[name]) Object.defineProperty(Array.prototype, name, {
        value: ARRAY_EXT[name], enumerable: false, configurable: true, writable: true,
    });
}

const ALPHA = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** 与 StationSources.serializeOuterRoadPath 同一套紧凑编码 */
function encodePath(points) {
    const rooms = [];
    const index = {};
    points.forEach(p => {
        if (index[p.roomName] === undefined) {
            index[p.roomName] = rooms.length;
            rooms.push(p.roomName);
        }
    });
    let code = rooms.join(",") + ";";
    points.forEach(p => { code += ALPHA[index[p.roomName]] + ALPHA[p.x] + ALPHA[p.y]; });
    return code;
}

const CONSTANTS = {
    OK: 0,
    ERR_NOT_IN_RANGE: -9,
    ERR_NO_BODYPART: -12,
    ERR_FULL: -8,
    RESOURCE_ENERGY: "energy",
    CARRY: "carry", MOVE: "move", WORK: "work", TOUGH: "tough", ATTACK: "attack",
    HEAL: "heal", RANGED_ATTACK: "ranged_attack",
    BODYPART_COST: { move: 50, work: 100, carry: 50, attack: 80, ranged_attack: 150, heal: 250, tough: 10, claim: 600 },
    STRUCTURE_LINK: "link", STRUCTURE_CONTAINER: "container", STRUCTURE_ROAD: "road",
    STRUCTURE_RAMPART: "rampart", STRUCTURE_KEEPER_LAIR: "keeperLair", STRUCTURE_INVADER_CORE: "invaderCore",
    STRUCTURE_SPAWN: "spawn", STRUCTURE_EXTENSION: "extension", STRUCTURE_TOWER: "tower",
    LOOK_CREEPS: "creeps", LOOK_STRUCTURES: "structures", LOOK_CONSTRUCTION_SITES: "constructionSite", LOOK_SOURCES: "source",
    LOOK_MINERALS: "mineral", LOOK_POWER_CREEPS: "powerCreep", LOOK_ENERGY: "energy",
    LOOK_RESOURCES: "resource",
    LOOK_DEPOSITS: "deposit", LOOK_TOMBSTONES: "tombstone",
    FIND_MY_CONSTRUCTION_SITES: 8, FIND_STRUCTURES: 3, FIND_SOURCES: 1, FIND_HOSTILE_CREEPS: 4,
    FIND_HOSTILE_STRUCTURES: 5, FIND_MY_CREEPS: 2, FIND_TOMBSTONES: 4, FIND_DROPPED_RESOURCES: 6,
    TERRAIN_MASK_WALL: 1, TERRAIN_MASK_SWAMP: 2,
    CONTROLLER_STRUCTURES: { link: { 5: 3, 6: 4, 7: 5, 8: 6 } },
    HARVEST_POWER: 2, BUILD_POWER: 5, TOWER_ENERGY_COST: 10, EXTENSION_ENERGY_CAPACITY: { 8: 200 },
};

function makeContext(extra = {}) {
    const ctx = Object.assign({
        console,
        isSaveCpu: true,
        Memory: { rooms: {} },
        Game: { time: 100000, shard: { name: "shard3" }, getObjectById: () => null, map: { getRoomLinearDistance: () => 1 }, creeps: {}, rooms: {} },
        Room: { Terrain: function () { this.get = () => 0; } },
        RoomPosition: function (x, y, roomName) { this.x = x; this.y = y; this.roomName = roomName; },
        StationCarry: { stationName: "stationCarry" },
        StationMineral: { stationName: "stationMineral" },
        StationUpgrade: { stationName: "stationUpgrade" },
        // lodash 的 _.values / _.keys（模块里用于遍历 object map）
        _: {
            values: obj => Object.keys(obj || {}).map(k => obj[k]),
            keys: obj => Object.keys(obj || {}),
        },
        StationSources: undefined,
        StationHive: { trySpawn: () => undefined },
        ManagerCreeps: {
            calcBodyPart: spec => {
                const parts = [];
                (Array.isArray(spec) ? spec : Object.keys(spec).map(k => [k, spec[k]]))
                    .forEach(([part, n]) => { for (let i = 0; i < n; i++) parts.push(part); });
                return parts;
            },
        },
        ManagerFlags: { getFlagsByPrefix: () => [] },
        HelperError: { catchError: fn => fn() },
        // UtilsTask.task 的忠实桩（真实模块顶层也声明 `let pro`，同一 context 里
        // 再跑一个模块会撞名，所以这里用等价实现而不是加载源码）
        UtilsTask: {
            task(obj, taskName, regFun, ops = {}) {
                if (!obj || !obj.pos) throw new TypeError("UtilsTask.task: invalid target for " + taskName);
                const t = { taskName, id: obj.id, roomName: obj.pos.roomName, x: obj.pos.x, y: obj.pos.y, regFun };
                for (const k in ops) t[k] = ops[k];
                return t;
            },
            taskOutView(id, roomName, x, y, taskName, regFun, ops = {}) {
                const t = { taskName, id, roomName, x, y, regFun };
                for (const k in ops) t[k] = ops[k];
                return t;
            },
            taskData(taskName, regFun, ops = {}) {
                const t = { taskName, regFun };
                for (const k in ops) t[k] = ops[k];
                return t;
            },
        },
        Creep: function () {},
    }, CONSTANTS, extra);
    ctx.global = ctx;
    vm.runInNewContext(ARRAY_PATCH, ctx);
    return ctx;
}

function makeStore(contents, capacity) {
    return {
        ...contents,
        getUsedCapacity(res) { return res ? (contents[res] || 0) : Object.keys(contents).reduce((s, k) => s + (contents[k] || 0), 0); },
        getFreeCapacity(res) { return capacity - this.getUsedCapacity(res); },
        getCapacity() { return capacity; },
        isEmpty() { return this.getUsedCapacity() === 0; },
    };
}

// ───────────────────────── 1) 搬运/修路爬体型 ─────────────────────────
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;

    const carrier = S.getOuterHarCarrierBodyConfig(12900, 50);
    const cnt = part => carrier.filter(p => p === part).length;
    assert.equal(carrier.length, 50, "满编搬运爬必须是 50 部件");
    assert.equal(cnt(CONSTANTS.CARRY), 33, "33 CARRY -> 1650 容量");
    assert.equal(cnt(CONSTANTS.MOVE), 17, "17 MOVE 配 33 CARRY = 满载道路全速");
    // [CARRY,CARRY,MOVE] 主循环，最后 [CARRY,MOVE] 补到道路全速的 50 部件。
    for (let i = 0; i < 48; i += 3) {
        // 用 join 比较：VM realm 的数组和宿主 realm 的数组字面量 deepStrictEqual 不相等
        assert.equal(carrier.slice(i, i + 3).join(","), "carry,carry,move",
            "搬运爬必须是 [CARRY,CARRY,MOVE] 循环（第 " + i + " 组）");
    }
    assert.equal(carrier.slice(48).join(","), "carry,move", "最后 1C1M 补件保证满载道路全速");

    const builder = S.getOuterHarCarrierBuildBodyConfig(12900, 50);
    const bcnt = body => part => body.filter(p => p === part).length;
    assert.equal(builder.length, 50, "满编修路爬也必须不超过 50 部件");
    assert.equal(bcnt(builder)(CONSTANTS.WORK), 2, "修路爬前缀 2 个 WORK");
    assert.equal(bcnt(builder)(CONSTANTS.CARRY), 31, "满载满速版 31 CARRY = 1550 容量");
    assert.equal(bcnt(builder)(CONSTANTS.MOVE), 17, "17 MOVE 才能抵消 31 CARRY + 2 WORK 的道路疲劳");
    assert.equal(bcnt(builder)(CONSTANTS.CARRY) + bcnt(builder)(CONSTANTS.MOVE) + 2, 50);
    assert.ok(bcnt(builder)(CONSTANTS.MOVE) * 2 >= bcnt(builder)(CONSTANTS.CARRY) + bcnt(builder)(CONSTANTS.WORK),
        "满载道路满速必须把 WORK 自重一起算：2×MOVE ≥ CARRY + WORK（每格疲劳 = 非 MOVE 部件数）");
    const oversizedPlain = S.getOuterHarCarrierBodyConfig(12900, 51);
    const oversizedBuilder = S.getOuterHarCarrierBuildBodyConfig(12900, 51);
    assert.ok(oversizedPlain.length <= 50 && oversizedBuilder.length <= 50,
        "传入 maxPart > 50 也必须钳在引擎上限内");
    assert.equal(oversizedBuilder.length, 50, "超大上限不可让修路体型溢出到第 51 部件");
    const bodyCost = body => body.reduce((s, p) => s + CONSTANTS.BODYPART_COST[p], 0);
    assert.equal(S.getOuterHarCarrierBuildBodyConfig(250, 50).length, 0,
        "预算低于一个 2 WORK + 最小搬运组时必须不造车");
    for (const budget of [350, 600, 1150, 2300, 2500, 12900]) {
        const body = S.getOuterHarCarrierBuildBodyConfig(budget, 50);
        const cnt = bcnt(body);
        assert.ok(body.length > 0 && body.length <= 50, "预算 " + budget + " 必须返回有效的 ≤50 部件体型");
        assert.ok(bodyCost(body) <= budget, "修路爬必须在预算内：" + budget + " >= " + bodyCost(body));
        assert.ok(cnt(CONSTANTS.MOVE) * 2 >= cnt(CONSTANTS.CARRY) + cnt(CONSTANTS.WORK),
            "预算 " + budget + " 的修路爬也必须满载道路满速，实得 "
            + JSON.stringify({ work: cnt(CONSTANTS.WORK), carry: cnt(CONSTANTS.CARRY), move: cnt(CONSTANTS.MOVE) }));
    }
    for (const [budget, expected] of [
        [2300, { carry: 27, move: 15, work: 2, cost: 2300 }],
        [2500, { carry: 30, move: 16, work: 2, cost: 2500 }],
        [12900, { carry: 31, move: 17, work: 2, cost: 2600 }],
    ]) {
        const body = S.getOuterHarCarrierBuildBodyConfig(budget, 50);
        assert.deepEqual({
            carry: bcnt(body)(CONSTANTS.CARRY), move: bcnt(body)(CONSTANTS.MOVE),
            work: bcnt(body)(CONSTANTS.WORK), cost: bodyCost(body),
        }, expected, "修路爬精确体型 / 成本，budget=" + budget);
    }
    const emergencyBuilder = S.getOuterHarCarrierBuildBodyConfig(1150, 50);
    assert.deepEqual({
        carry: bcnt(emergencyBuilder)(CONSTANTS.CARRY), move: bcnt(emergencyBuilder)(CONSTANTS.MOVE),
        work: bcnt(emergencyBuilder)(CONSTANTS.WORK), cost: bodyCost(emergencyBuilder),
    }, { carry: 12, move: 7, work: 2, cost: 1150 }, "1150 预算应造 12C7M2W / 600 容量");
    const roadCap2300 = S.getOuterHarCarrierBuildBodyConfig(2300, 50);
    assert.equal(bcnt(roadCap2300)(CONSTANTS.CARRY) * 50, 1350, "2300 预算正常修路爬容量为 1350");

    // 低等级房（能量上限低）按能量收缩，不能算出付不起的体型
    const small = S.getOuterHarCarrierBodyConfig(600, 50);
    assert.ok(bodyCost(small) <= 600, "low-energy room must shrink the body");
    assert.ok(small.length >= 6, "至少保留最小可用体型");
    for (const budget of [0, 100, 150, 250, 600, 1150, 2300, 2500, 12900]) {
        const body = S.getOuterHarCarrierBodyConfig(budget, 50);
        const cnt = bcnt(body);
        if (!body.length) continue;
        assert.ok(body.length <= 50 && bodyCost(body) <= budget,
            "普通搬运爬必须不超过 50 部件且可支付：" + budget);
        assert.ok(cnt(CONSTANTS.MOVE) * 2 >= cnt(CONSTANTS.CARRY),
            "预算 " + budget + " 下满载普通搬运爬仍须道路全速");
    }
    assert.equal(S.getOuterHarCarrierBodyConfig(100, 50).length, 0, "付不起一个 2C1M 组就不生成体型");
    assert.deepEqual({ carry: cnt(CONSTANTS.CARRY), move: cnt(CONSTANTS.MOVE), cost: bodyCost(carrier) },
        { carry: 33, move: 17, cost: 2500 }, "满编普通搬运爬 33C17M / 1650 容量 / 成本 2500");

    // 需求型体型：按单源缺口/车队数缩小，缩短 spawn 占用；两参数调用仍是满编。
    const sized = S.getOuterHarCarrierBodyConfig(2300, 50, 16);
    const sizedCnt = bcnt(sized);
    assert.deepEqual({
        carry: sizedCnt(CONSTANTS.CARRY), move: sizedCnt(CONSTANTS.MOVE), cost: bodyCost(sized),
    }, { carry: 16, move: 8, cost: 1200 }, "targetCarry=16 正好满足，无须额外 1C1M 尾件");
    assert.equal(sized.length, 24, "16C8M 共 24 部件，spawn 72 tick");
}

// ── 1b) 外矿撤退停在相邻房内两格，不跑回 storage ────────────────────────
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;
    ctx.Game.map = {describeExits: room => room === "W30N51" ? {7: "W31N51"} : {}};
    ctx.ERR_NO_PATH = -2;
    // 从 W31N51 西侧离开进入 W30N51；x 越小越贴近矿区边界
    assert.equal(S.outerRetreatEdgeDistance({roomName: "W30N51", x: 0, y: 20}, "W31N51"), 0);
    assert.equal(S.outerRetreatEdgeDistance({roomName: "W30N51", x: 2, y: 20}, "W31N51"), 2);
    assert.equal(S.outerRetreatEdgeDistance({roomName: "W30N51", x: 3, y: 20}, "W31N51"), 3);
    assert.equal(S.outerRetreatEdgeDistance({roomName: "W31N51", x: 10, y: 20}, "W31N51"), -1);
    assert.equal(S.outerRetreatEdgeDistance({roomName: "W29N51", x: 2, y: 20}, "W31N51"), -2);

    let moves = [];
    const creep = {
        headTask: () => ({taskName: "harvestEnergyOuterCarrier", roomName: "W31N51", id: "s1"}),
        pos: {
            roomName: "W30N51", x: 2, y: 20,
            findClosestByRange: () => null,
            getRangeTo: () => 99,
        },
        store: {},
        moveTo: p => { moves.push(p); return 0; },
    };
    S.outerRetreatMove(creep, false);
    assert.equal(moves.length, 0, "已在矿区房外两格必须原地等待，不得回 storage");

    for (const x of [0, 1]) {
        creep.pos.x = x;
        S.outerRetreatMove(creep, false);
        assert.equal(moves.at(-1).roomName, "W30N51", "离开矿区后只在安全房内走");
        assert.equal(moves.at(-1).x, 2, "边界格与一格内都归位到相邻房内两格");
    }
    const atHold = moves.length;
    creep.pos.x = 3;
    S.outerRetreatMove(creep, false);
    assert.equal(moves.length, atHold, "已经逃得更远的爬不再折返");

    // 已经越过相邻房回到主房一侧：不得被撤退逻辑又拉回战区。
    const before = moves.length;
    creep.pos.roomName = "W29N51";
    creep.pos.x = 10;
    S.outerRetreatMove(creep, false);
    assert.equal(moves.length, before, "主房一侧应原地等待，不得返回矿区");
}

// ── 1b2) 矿区内有 Invader：走离它最远的出口，不能沿回主房路扎进怪物怀里 ──
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;
    ctx.ERR_NO_PATH = -2;
    ctx.Game.map = {
        describeExits: room => room === "E51S27"
            ? {1: "E51S26", 3: "E52S27", 5: "E51S28", 7: "E50S27"} : {},
    };
    const hunter = {pos: {x: 6, y: 12, roomName: "E51S27"}};
    const moves = [];
    const creep = {
        headTask: () => ({taskName: "harvestEnergyOuterCarry", roomName: "E51S27", id: "s1"}),
        pos: {
            roomName: "E51S27", x: 6, y: 15,
            findClosestByRange: () => hunter,
            getRangeTo: () => 3,
        },
        store: {},
        moveTo: p => { moves.push(p); return 0; },
    };
    S.outerRetreatMove(creep, false);
    assert.ok(moves.length, "矿区内有 Invader 必须发出移动，不能原地挨打");
    assert.equal(moves[0].roomName, "E51S27", "先走到本房出口边界");
    assert.equal(moves[0].x, 49, "应选离 (6,12) 最远的东侧出口，而不是北侧回主房路线");
    assert.equal(moves[0].y, 15);
}

// ── 1b3) 矿区内撤退优先沿缓存路回主房（E48S29 → E48S30）──────────────
// 旧逻辑选「离 hunter 最远的边界」：从 E48S29 东侧矿区会往北/西横穿，
// 路过 (34,31) 的 Invader 群；用户 2026-11-30 要求走缓存路向南进 E48S30。
{
    const mkRange = (from, to) => Math.max(Math.abs(from.x - to.x), Math.abs(from.y - to.y));
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;
    ctx.ERR_NO_PATH = -2;
    ctx.Game.map = {
        describeExits: room => room === "E48S29"
            ? {1: "E48S28", 3: "E49S29", 5: "E48S30", 7: "E47S29"} : {},
    };
    const route = [
        {roomName: "E48S29", x: 44, y: 41},
        {roomName: "E48S29", x: 43, y: 41},
        {roomName: "E48S29", x: 42, y: 41},
        {roomName: "E48S29", x: 41, y: 40},
    ];
    ctx.Memory.rooms.E48S29 = {
        stationSources: {s1: {roomName: "E48S29", id: "s1", roadPathStr: encodePath(route)}},
    };
    const hunter = {
        pos: {x: 34, y: 31, roomName: "E48S29", getRangeTo: p => mkRange({x: 34, y: 31}, p)},
    };
    const moves = [];
    const creep = {
        headTask: () => ({taskName: "harvestEnergyOuterKeeper", roomName: "E48S29", id: "s1"}),
        pos: {
            roomName: "E48S29", x: 46, y: 39,
            getRangeTo: p => mkRange({x: 46, y: 39}, p),
            findClosestByRange: list => (list && list.length ? list[0] : null),
        },
        room: {name: "E48S29", find: c => (c === ctx.FIND_HOSTILE_CREEPS ? [hunter] : [])},
        store: {},
        moveTo: p => { moves.push(p); return 0; },
    };
    S.outerRetreatMove(creep, false);
    assert.ok(moves.length, "矿区内有 Invader 必须移动");
    assert.equal(moves[0].roomName, "E48S29");
    assert.deepEqual({x: moves[0].x, y: moves[0].y}, {x: 44, y: 41},
        "hunter 还远且路线安全时必须先沿缓存路回主房（E48S30 方向），不能选最远边界");

    // 负对照：hunter 虽然离自己 >6，但正压在路线前方时，不能沿路线送死。
    const route2 = [
        {roomName: "E48S29", x: 10, y: 10},
        {roomName: "E48S29", x: 9, y: 10},
        {roomName: "E48S29", x: 9, y: 9},
        {roomName: "E48S29", x: 9, y: 8},
    ];
    ctx.Memory.rooms.E48S29.stationSources.s1.roadPathStr = encodePath(route2);
    const blocker = {
        pos: {x: 9, y: 7, roomName: "E48S29", getRangeTo: p => mkRange({x: 9, y: 7}, p)},
    };
    const creep2 = {
        headTask: () => ({taskName: "harvestEnergyOuterKeeper", roomName: "E48S29", id: "s1"}),
        pos: {
            roomName: "E48S29", x: 20, y: 10,
            getRangeTo: p => mkRange({x: 20, y: 10}, p),
            findClosestByRange: list => (list && list.length ? list[0] : null),
        },
        room: {name: "E48S29", find: c => (c === ctx.FIND_HOSTILE_CREEPS ? [blocker] : [])},
        store: {},
        moveTo: p => { moves.push(p); return 0; },
    };
    moves.length = 0;
    S.outerRetreatMove(creep2, false);
    assert.ok(moves.length, "路线被堵时仍必须移动");
    assert.equal(moves[0].x === 10 && moves[0].y === 10, false,
        "路线前方 4 格内有敌对爬时，不能继续沿路线走");

    // 撤退只禁止进被侵矿房；已经在矿房外、roadDir=1 回主房的 carrier 放行。
    assert.equal(S.outerCarrierReturningDuringRetreat(
        {room: {name: "E48S30"}}, {mineRoom: "E48S29", roadDir: 1}), true,
        "矿房外回主房的 carrier 必须能继续回去卸货");
    assert.equal(S.outerCarrierReturningDuringRetreat(
        {room: {name: "E48S29"}}, {mineRoom: "E48S29", roadDir: 1}), false,
        "还在被侵矿房内，即使 roadDir=1 也必须先撤退");
    assert.equal(S.outerCarrierReturningDuringRetreat(
        {room: {name: "E48S30"}}, {mineRoom: "E48S29", roadDir: -1}), false,
        "矿房外但还要进矿（roadDir=-1）的不能放行");
    assert.equal(S.outerCarrierReturningDuringRetreat(
        {room: {name: "E48S30"}}, {roadDir: 1}), false,
        "没有 mineRoom 的任务不走这条豁免");
}

// ── 1b4) 东侧撤退待命点必须离开缓存入口和已修道路 ──────────────────────
// E41S29 → E42S29 的缓存入口穿过 home (47,19),(48,20),(49,21)。待命点要在
// home 内侧至少两格、空闲且不在 road/cache/墙/障碍建筑上；同 tick 多只撤退爬
// 还要互相预留目标，避免最终挤到同一格。
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;
    ctx.ERR_NO_PATH = -2;
    const roomName = "E41S29", mineRoom = "E42S29";
    const posKey = (x, y) => x + "," + y;
    const roads = new Set([posKey(47, 20), posKey(48, 20)]); // (48,20) is a road under the incoming creep
    const obstacles = new Set([posKey(47, 18)]);
    const walls = new Set([posKey(47, 22)]);
    const route = [
        {roomName, x: 47, y: 19},
        {roomName, x: 48, y: 20},
        {roomName, x: 49, y: 21},
    ];
    const cached = new Set(route.map(p => posKey(p.x, p.y)));
    ctx.Memory.rooms[mineRoom] = {
        stationSources: {s1: {roomName: mineRoom, id: "s1", roadPathStr: encodePath(route)}},
    };
    ctx.Game.map = {
        describeExits: name => name === roomName ? {3: mineRoom} : name === mineRoom ? {7: roomName} : {},
        getRoomTerrain: () => ({get: (x, y) => walls.has(posKey(x, y)) ? CONSTANTS.TERRAIN_MASK_WALL : 0}),
    };
    const retreaters = [];
    const room = {
        name: roomName,
        find: () => [],
        lookForAt(type, x, y) {
            const key = posKey(x, y);
            if (type === ctx.LOOK_CREEPS) {
                return retreaters.map(r => r.creep).filter(c => c.pos.x === x && c.pos.y === y);
            }
            if (type === ctx.LOOK_STRUCTURES) {
                const found = [];
                if (roads.has(key)) found.push({structureType: CONSTANTS.STRUCTURE_ROAD});
                if (obstacles.has(key)) found.push({structureType: CONSTANTS.STRUCTURE_SPAWN});
                return found;
            }
            return [];
        },
    };
    function makeRetreater(name, x, y) {
        const moves = [];
        const creep = {
            name,
            headTask: () => ({taskName: "harvestEnergyOuterCarrier", roomName: mineRoom, id: "s1"}),
            pos: {
                roomName, x, y,
                getRangeTo: () => 99,
                findClosestByRange: () => null,
            },
            room,
            store: {},
            moveTo: (p, opts) => { moves.push({x: p.x, y: p.y, roomName: p.roomName, opts}); return CONSTANTS.OK; },
        };
        const result = {creep, moves};
        retreaters.push(result);
        return result;
    }
    const first = makeRetreater("retreater1", 48, 20); // on the cached road ingress
    const second = makeRetreater("retreater2", 49, 20);

    S.outerRetreatMove(first.creep, false);
    S.outerRetreatMove(second.creep, false);
    assert.equal(first.moves.length, 1, "near-edge retreater must choose a parking tile");
    assert.equal(second.moves.length, 1, "a second near-edge retreater must also choose a parking tile");
    const targets = [first.moves[0], second.moves[0]];
    for (const target of targets) {
        assert.equal(target.roomName, roomName, "retreat parking must stay in the adjacent home room, not force a return");
        assert.ok(49 - target.x >= 2, "parking tile must be at least two tiles inside the east edge");
        assert.equal(cached.has(posKey(target.x, target.y)), false, "parking tile must be outside the cached ingress lane");
        assert.equal(roads.has(posKey(target.x, target.y)), false, "parking tile must not be a built road, including roads absent from cache");
        assert.equal(obstacles.has(posKey(target.x, target.y)), false, "parking tile must not contain an obstacle structure");
        assert.equal(walls.has(posKey(target.x, target.y)), false, "parking tile must not be a wall");
        assert.equal(retreaters.some(r => r.creep.pos.x === target.x && r.creep.pos.y === target.y), false,
            "parking tile must be free of creeps");
    }
    assert.notEqual(posKey(targets[0].x, targets[0].y), posKey(targets[1].x, targets[1].y),
        "two retreaters in the same tick must reserve different parking tiles");

    // A creep that has already reached a free off-lane tile at depth 2 should settle there,
    // rather than being sent back toward the border or oscillating among equivalent spots.
    const parked = makeRetreater("parked", 47, 23);
    ctx.Game.time++;
    S.outerRetreatMove(parked.creep, false);
    assert.equal(parked.moves.length, 0, "a parked off-lane creep at depth 2 must not move again");
}

// ── 1b4) reserver 站位必须避开外矿缓存路（E52S29 控制器旁边）────────────
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;
    const route = [
        {roomName: "E52S29", x: 5, y: 27},
        {roomName: "E52S29", x: 4, y: 26},
        {roomName: "E52S29", x: 3, y: 25},
    ];
    ctx.Memory.rooms.E52S29 = {
        stationSources: {s1: {roomName: "E52S29", id: "s1", roadPathStr: encodePath(route)}},
    };
    ctx.RoomPosition.prototype.getRangeTo = function (t) {
        let o = t.pos || t;
        return Math.max(Math.abs(this.x - o.x), Math.abs(this.y - o.y));
    };
    const pos = (x, y) => new ctx.RoomPosition(x, y, "E52S29");
    const controller = {id: "ctrl", pos: pos(5, 25), room: {name: "E52S29"}};
    const creep = {pos: pos(4, 26), memory: {}};
    const stand = S.reserveOuterHarStandPos(creep, controller);
    assert.ok(stand, "reserver 必须找到控制器旁的替代站位");
    assert.equal(stand.getRangeTo(controller.pos), 1, "must stay adjacent to the controller");
    for (const p of route) {
        assert.ok(!(stand.x === p.x && stand.y === p.y),
            `must not stand on outer road tile ${p.x},${p.y}`);
    }
    assert.equal(creep.memory.reserveStand.id, "ctrl");
    assert.equal(creep.memory.reserveStand.x, stand.x, "stand should be cached");
    assert.equal(creep.memory.reserveStand.y, stand.y, "stand should be cached");
}

// ── 1c) Invader 撤退：无视野按最后目击 TTL 精确到期解除 ──────
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;
    ctx.Game.time = 1000;
    const invader = {owner: {username: "Invader"}, ticksToLive: 100};
    const room = {name: "W1N1", getHostileCreeps: () => [invader], find: () => [invader]};
    ctx.Game.rooms.W1N1 = room;
    const state = S.outerRetreatCheck(room);
    assert.equal(state.count, 1, "有视野且 Invader≥1 必须落闸");
    assert.equal(state.lastSeen, 1000);
    assert.equal(state.expireAt, 1000 + 100, "到期时间 = 最后目击 + 剩余 TTL，不另加余量");

    delete ctx.Game.rooms.W1N1;
    ctx.Game.time = state.expireAt - 1;
    assert.ok(S.outerRetreatCheck("W1N1"), "未到自然死亡时间前保持撤退");
    ctx.Game.time = state.expireAt;
    assert.equal(S.outerRetreatCheck("W1N1"), null, "无视野时 TTL 到期后必须自动解除");
    assert.equal(ctx.Memory.rooms.W1N1.outerRetreat,undefined,"到期删除时间记录");
}

// ── 1d) 外矿 container 异物：低频巡检、空 outer carrier 全部取出 ───────────
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;
    ctx.Game.time = 2000;
    ctx.Memory.rooms = {M: {}};
    const container = {
        id: "c1", store: makeStore({energy: 500, GO: 10, UH: 5}, 2000),
        pos: {x: 10, y: 10, roomName: "M"},
    };
    const storage = {id: "st", store: makeStore({}, 100000), pos: {x: 20, y: 20, roomName: "H"}};
    const carrier = {
        store: makeStore({}, 1600),
        memory: {tasks: [{taskName: "harvestEnergyOuterCarry", roomName: "M"}]},
        storeEmpty() { return this.store.getUsedCapacity() === 0; },
        addTask(t) { this.memory.tasks.push(...(Array.isArray(t) ? t : [t])); },
        execLastTask() {},
    };
    const home = {
        name: "H", memory: {}, storage, terminal: null,
        creeps(role) { return role === "outerHarvestEnergyCarrier" ? [carrier] : []; },
    };
    const target = {
        name: "M", memory: {stationSources: {src1: {container: "c1"}}},
        getHostileCreeps: () => [], find: () => [],
    };
    ctx.Game.rooms = {H: home, M: target};
    ctx.Game.getObjectById = id => id === "c1" ? container : null;
    ctx.ManagerFlags = {getFlagsByPrefix: () => [{pos: {roomName: "M"}, memory: {spawnRoom: "H"}}]};
    S.cleanDirtyOuterContainers(home);
    const tasks = carrier.memory.tasks;
    assert.ok(tasks.some(t => t.taskName === "carryRes" && t.resType === "GO"),
        "GO 异物必须被安排取出");
    assert.ok(tasks.some(t => t.taskName === "carryRes" && t.resType === "UH"),
        "UH 异物必须被安排取出");
    assert.ok(!tasks.some(t => t.taskName === "carryRes" && t.resType === "energy"),
        "正常的 energy 不应被当异物取走");
    assert.ok(tasks.filter(t => t.taskName === "fillRes").length === 2,
        "两种异物都要有回主房卸货任务");
    assert.equal(home.memory.outerContainerCleanAt, 3000, "巡检必须按 1000 tick 节流");
}

// ── 1e) 修路把能量修光：空手必须掉头回对应 container，不许回主房 storage ──
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    ctx.Game.time = 2000;
    const container = {id: "c1", pos: {x: 10, y: 10, roomName: "M"}, store: makeStore({energy: 500}, 2000)};
    const storage = {id: "st", pos: {x: 20, y: 20, roomName: "H"}, store: makeStore({}, 100000)};
    const home = {name: "H", storage, terminal: null};
    const targetRoom = {name: "M", getHostileCreeps: () => [], find: () => []};
    ctx.Game.rooms = {H: home, M: targetRoom};
    ctx.Game.getObjectById = id => id === "c1" ? container : id === "st" ? storage : null;
    ctx.Memory.rooms = {M: {stationSources: {src: {id: "src", roomName: "M", container: "c1"}}}};
    const task = {
        taskName: "harvestEnergyOuterCarryRoadBuilder", mineRoom: "M", stationId: "src",
        keepBuilding: true, roadDir: 1, pathIndex: 3,
    };
    const creep = {
        memory: {roomName: "H", tasks: [task]},
        store: makeStore({energy: 0}, 1000),
        pos: {roomName: "H", x: 20, y: 20, isNearTo: () => false},
        getPartCnt: () => 8, getActiveBodyparts: () => 8,
        lastTask() { return this.memory.tasks[this.memory.tasks.length - 1]; },
        headTask() { return this.memory.tasks[0]; },
        lastTaskObj() { return storage; },
        mainRoom() { return home; },
        popTask() { this.memory.tasks.pop(); },
        addTask(t) { this.memory.tasks.push(...(Array.isArray(t) ? t : [t])); },
        execLastTask() {},
        moveTo() { return 0; },
    };
    ctx.Creep.prototype.harvestEnergyOuterCarryRoadBuilder.call(creep);
    assert.equal(creep.memory.tasks.length, 1, "空手 builder 必须换成一个回矿任务");
    const next = creep.memory.tasks[0];
    assert.equal(next.taskName, "harvestEnergyOuterCarryRoadBuilder");
    assert.equal(next.id, "c1", "回矿目标必须是该矿点 container，不是主房 storage");
    assert.equal(next.roadDir, -1, "回矿方向必须是 roadDir=-1");
}

// ───────────────────────── 2) 回程只交 Storage，兼容旧 Link 任务 ─────────────────────────
function dropOffFixture({ linkFree, linkType = CONSTANTS.STRUCTURE_LINK, keepBuilding, wait, missingTarget, missingStorage } = {}) {
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const calls = [];
    const target = {
        id: linkType === CONSTANTS.STRUCTURE_LINK ? "lk" : "st1",
        structureType: linkType,
        store: makeStore({}, 1e6),
        pos: { x: 2, y: 22, roomName: "W33N55" },
    };
    if (linkFree !== undefined) target.store.getFreeCapacity = () => linkFree;
    const task = { taskName: "harvestEnergyOuterCarryRoadBuilder", id: target.id, roomName: "W33N55", x: 2, y: 22 };
    if (keepBuilding) task.keepBuilding = true;
    if (wait) task.edgeLinkWait = wait;
    const creep = {
        ticksToLive: 500,
        room: { name: "W33N55" },
        memory: { roomName: "W33N55" },
        store: makeStore({ energy: 1250 }, 1700),
        pos: { isNearTo: () => true, inRangeTo: () => true, getRangeTo: () => 1 },
        getPartCnt: () => 0,
        getActiveBodyparts: () => 0,
        mainRoom: () => ctx.Game.rooms.W33N55,
        lastTask: () => task,
        lastTaskObj: () => missingTarget ? undefined : target,
        popTask() { calls.push(["pop"]); return this; },
        execLastTask() { calls.push(["exec"]); return this; },
        addTask() { calls.push(["add"]); return this; },
        transfer(t, res, amount) { calls.push(["transfer", t.id, res, amount]); return CONSTANTS.OK; },
        moveTo() { calls.push(["moveTo"]); return CONSTANTS.OK; },
        build() { return CONSTANTS.OK; },
    };
    ctx.Game.rooms = {
        W33N55: { name: "W33N55", storage: missingStorage ? undefined : {
            id: "st1", structureType: "storage", store: makeStore({}, 1e6),
            pos: { x: 21, y: 34, roomName: "W33N55" },
        } },
    };
    ctx.Creep.prototype.harvestEnergyOuterCarryRoadBuilder.call(creep);
    return { calls, task, target };
}

{
    // 存量旧任务：Link 有空位也不能分批向 Link 卸货。
    const { calls, task } = dropOffFixture({ linkFree: 800 });
    const t = calls.find(c => c[0] === "transfer");
    assert.deepEqual(t, ["transfer", "st1", "energy", undefined], "旧 Link 任务应改发 Storage");
    assert.deepEqual([task.id, task.x, task.y], ["st1", 21, 34]);
    assert.equal(task.edgeLinkWait, undefined);
}

{
    const stale = dropOffFixture({ linkFree: 0, wait: 12, missingTarget: true });
    assert.deepEqual(stale.calls.find(c => c[0] === "transfer"), ["transfer", "st1", "energy", undefined],
        "消失的旧 Link 同样应改发 Storage");
    const noStorage = dropOffFixture({ linkFree: 800, missingStorage: true });
    assert.deepEqual(noStorage.calls, [], "没有 Storage 时保留货物，不回退 Link");
}

{
    // 卸货点是 storage 时行为不变（旧路径回归）
    const { calls } = dropOffFixture({ linkType: "storage" });
    const t = calls.find(c => c[0] === "transfer");
    assert.deepEqual(t, ["transfer", "st1", "energy", undefined], "storage 卸货保持原样（不带 amount）");
    assert.ok(calls.some(c => c[0] === "pop"), "storage 卸完立刻弹任务");
}

{
    // harvestEnergyOuterCarry：有旧边缘 Link，回程任务栈仍只有 Storage 两层。
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const link = { id: "lk", structureType: CONSTANTS.STRUCTURE_LINK, store: makeStore({}, 800), pos: { x: 2, y: 22, roomName: "W33N55" } };
    const storage = { id: "st1", pos: { x: 21, y: 34, roomName: "W33N55" }, store: makeStore({ energy: 5000 }, 1e6) };
    const home = { name: "W33N55", my: true, storage, memory: { stationCarry: { edgeLink: "lk" } } };
    ctx.Memory.rooms = { W34N55: { stationSources: { sA: { id: "sA", roomName: "W34N55", x: 3, y: 17, spawned: true } } } };
    ctx.Game.rooms = { W33N55: home };
    ctx.Game.getObjectById = id => (id === "lk" ? link : id === "st1" ? storage : null);

    const added = [];
    const task = { taskName: "harvestEnergyOuterCarry", id: "sA", roomName: "W34N55", x: 3, y: 17 };
    const creep = {
        room: { name: "W33N55" },
        memory: {},                                  // 新逻辑会写 this.memory.carryWait
        // 必须**装满**才会出发：容量 1700 时 1250 只是半仓以上，新规则要等满
        //（见 harvestEnergyOuterCarry 的「装满再走」）。本用例只验证回程任务栈，
        // 所以直接把爬设成满仓。
        store: makeStore({ energy: 1700 }, 1700),
        storeEmpty() { return this.store.getUsedCapacity() == 0; },
        pos: { isNearTo: () => true, findInRange: () => [] },
        headTask: () => task,
        lastTask: () => task,
        mainRoom: () => home,
        getPartCnt: () => 0,
        getActiveBodyparts: () => 0,
        ticksToLive: 500,
        addTask(t) { (Array.isArray(t) ? t : [t]).forEach(x => x && added.push(x)); return this; },
        execLastTask() { return this; },
        goTo() { return this; },
        findInRange: () => [],
    };
    ctx.Creep.prototype.harvestEnergyOuterCarry.call(creep);
    assert.ok(added.length >= 2, "回程必须压上卸货任务");
    const top = added[added.length - 1];
    assert.equal(top.taskName, "harvestEnergyOuterCarryRoadBuilder");
    assert.equal(top.id, "st1", "栈顶（先执行）沿缓存路回 Storage");
    assert.ok(added.every(t => t.id === "st1"), "边缘 Link 在位也不插入 Link 卸货层");
    assert.equal(ctx.StationSources.outerCarryDropOff(home).id, "st1");
    assert.ok(added.some(t => t.taskName === "fillRes" && t.id === "st1"), "storage 兜底层必须在栈底接住剩下的能量");
    assert.equal(added[0].id, "st1", "storage 兜底在栈底（最后执行）");

    // 没有 link 时行为与旧版一致：只有 fillRes(storage) + roadBuilder(storage)
    home.memory.stationCarry = {};
    added.length = 0;
    ctx.Creep.prototype.harvestEnergyOuterCarry.call(creep);
    assert.deepEqual(added.map(t => t.id), ["st1", "st1"], "无 link 时任务栈保持旧行为");
}


// ── 5a) 拥堵熔断写回：Memory.outerPaused 不存在时也不能崩 ──
// 读取侧原来有 `Memory.outerPaused &&` 守卫、写入侧是裸下标赋值。首次触发熔断
// 时这个 map 根本不存在 → TypeError → 被 catchError 吞掉但 exec 已中断 →
// 该出兵房的外矿策略从此每 6 tick 死一次，keeper/carrier 一只都不派
// （实测 W33N55：外矿搬运爬团灭、主房 storage 被抽到 0）。
{
    const ctx = makeContext();
    vm.runInNewContext(read("strategy_outerHarvest.js"), ctx);
    const S = ctx.StrategyOuterHarvest;
    delete ctx.Memory.outerPaused;
    ctx.Memory.rooms = { W34N55: { stationSources: { s1: { id: "s1" } } } };
    const killed = [];
    ctx.Game.creeps = {};
    for (let i = 0; i < 4; i++) {
        ctx.Game.creeps["c" + i] = {
            memory: { role: "outerHarvestEnergyCarrier", outerStuck: { x: 25, y: 25, t: 99000 } },
            pos: { x: 25, y: 25 },
            headTask: () => ({ roomName: "W34N55" }),
            suicide: () => killed.push("c" + i),
        };
    }
    const target = { name: "W34N55", flags: () => [], find: () => [] };
    const room = {
        name: "W33N55", my: true, hashCode: () => 2,      // (Game.time + 2) % 6 == 0
        storage: {},                                      // 没有 storage 的出兵房会被提前跳过
        find: () => Object.values(ctx.Game.creeps),
        flags: () => [], creeps: () => [],
    };
    ctx.Game.rooms = { W33N55: room, W34N55: target };
    ctx.ManagerFlags = {
        getFlagsByPrefix: () => [{
            name: "har_W33N55_invader_W34N55", pos: { roomName: "W34N55" },
            memory: { spawnRoom: "W33N55" }, getRoomName: () => "W33N55",
        }],
    };
    ctx.StationHive = { getClosestSpawnRoom: () => undefined, trySpawn: () => undefined };
    ctx.StationSources = {stationName:"stationSources"};
    ctx.Game.map.getRoomLinearDistance = () => 1;
    ctx.Game.time = 100000;
    assert.doesNotThrow(() => S.exec(room),
        "熔断首次触发不能抛异常：写入前必须先把 Memory.outerPaused 建出来");
    assert.equal(killed.length, 4, "熔断要先处决堵路的爬");
    assert.ok(ctx.Memory.outerPaused && ctx.Memory.outerPaused.W34N55 > 100000,
        "熔断要真的把该外矿房停掉（写回成功）");
}

// ── 5b) 能量闸必须认 terminal：只看 storage 会把自己锁死 ──
// W33N55 实测：storage 被抽到 0、terminal 里躺着 9.8 万（别房救济），而 carrier
// 只在 hive 缺能时才去 terminal 取 → storage 永远回不来 → 外矿 carrier 永远不补。
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;
    const mk = (storage, terminal) => ({
        my: true, energyCapacityAvailable: 12900,
        getEnergyAvailable: () => 12900,
        storage: { store: { energy: storage } },
        terminal: terminal === undefined ? undefined : { store: { energy: terminal } },
    });
    assert.equal(S.outerMineStarvesSpawnRoom(mk(0, 98053), true), false,
        "storage 空但 terminal 有 9.8 万 → 不算缺能（实测这里把整条外矿锁死几千 tick）");
    assert.equal(S.outerMineStarvesSpawnRoom(mk(0, 49000), true), true,
        "terminal 只有 4.9 万（未超过 5 万市场储备）→ 仍算缺能");
    assert.equal(S.outerMineStarvesSpawnRoom(mk(10000, 70000), true), false,
        "1 万 storage + terminal 超储备的 2 万 = 3 万 → 够（阈值是 < 3 万）");
    assert.equal(S.outerMineStarvesSpawnRoom(mk(0), true), true, "没有 terminal 时退回只看 storage");
    assert.equal(S.outerMineStarvesSpawnRoom(mk(0, 98053), false), false, "keeper 阈值 2 万，同样认 terminal");
    assert.equal(S.outerMineStarvesSpawnRoom({ my: false }, true), true, "不是自己的房 → 视为缺能");
}

// ── 5c) 没视野不等于「路没修完」 ──
// 原来无视野一律 data.roadComplete=false → 外矿一失视野就持续补 WORK 型修路爬，
// 修路爬反复 keepBuilding 掉头；掉头目标在无视野时是 RoomPosition（没有 .pos），
// 于是 UtilsTask.task 每 tick 抛一次（实测 shard3_83436569_2）。
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;
    const path = [{ x: 25, y: 25, roomName: "W34N55" }, { x: 26, y: 25, roomName: "W34N55" }];
    S.getOuterRoadPath = () => path;
    ctx.Game.rooms = {};                                   // 完全没有视野
    assert.equal(S.outerRoadComplete({ roadPathStr: "x" }), true,
        "没视野且从未判定过 → 视为完成（否则会一直补修路爬、掉头时抛异常）");
    assert.equal(S.outerRoadComplete({ roadPathStr: "x", roadComplete: true }), true, "没视野 → 沿用上次「完成」");
    assert.equal(S.outerRoadComplete({ roadPathStr: "x", roadComplete: false }), false, "没视野 → 沿用上次「未完成」");
    ctx.Game.rooms.W34N55 = { lookForAt: () => [] };       // 有视野且真的缺路
    assert.equal(S.outerRoadComplete({ roadPathStr: "x", roadComplete: true }), false, "看得见且缺路 → 仍然是未完成");
}

// ── 5d) 防守爬跨房行军必须沿外矿路线（跨房 moveTo 的 range 判据是坏的） ──
// 引擎判跨房目标只用**房内格差**：W33N55(8,37) 到 (25,25,W34N55) 返回 17，
// 于是 `moveTo(..., {range:20})` 认为已到达 → 防守爬一出生就站死在出兵房。
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;
    S.squadDefenderShouldRecycle = () => false;
    ctx.Memory.rooms.W34N55 = { stationSources: { s1: { id: "s1", roomName: "W34N55", x: 3, y: 17 } } };
    const calls = [];
    S.moveOuterCarrierOnRoad = (creep, task, data, dir) => { calls.push([data.id, dir]); return true; };
    let moved = 0;
    const creep = {
        memory: { role: "outerHarvestDefenser", defenseGroup: 0 },
        room: { name: "W33N55" },
        pos: { x: 8, y: 37, roomName: "W33N55", isNearTo: () => false },
        headTask: () => ({ taskName: "outerDefense", id: "s1", roomName: "W34N55", x: 3, y: 17 }),
        moveTo: () => { moved++; },
        goTo: () => { moved += 100; },
    };
    ctx.Creep.prototype.outerDefense.call(creep);
    assert.equal(JSON.stringify(calls), JSON.stringify([["s1", -1]]),
        "跨房行军要沿外矿路线走，方向 -1（路线 index 0 = 矿区、末点 = 主房）");
    assert.equal(moved, 0, "有路线时不许再退回跨房 moveTo/goTo");
    // 没有路线数据时的退路：朝目标房中心走、**不带 range**，而且绝不退回
    // goTo(源点坐标) —— 那正是 outer-defense.test.cjs 断言禁止的旧写法。
    delete ctx.Memory.rooms.W34N55.stationSources.s1;
    const mv = [];
    creep.moveTo = (pos, opts) => { mv.push([pos.x, pos.y, opts && opts.range]); };
    creep.goTo = () => { mv.push(["goTo"]); };
    ctx.Creep.prototype.outerDefense.call(creep);
    assert.equal(mv.length, 1, "没有路线时也要动起来（不能站着不动）");
    assert.equal(mv[0][0] === 25 && mv[0][1] === 25, true, "退路朝目标房中心");
    assert.equal(mv[0][2] === undefined, true, "退路不带 range（跨房 range 会在出兵房里误判到达）");
}

// ───────────────────────── 5) 防守满员闸 ─────────────────────────
/**
 * 计数口径必须是「在役 + 在途」，所以 fixture 显式区分**物理所在房**（room）
 * 和**任务指向的房**（target）：站在外矿房门口/房里的防守爬，用「主房里的爬」
 * 去数是数不到的 —— 那会让闸门永远判不满员，把外矿生产永久锁死。
 */
function defenceGateFixture(defenders) {
    const ctx = makeContext();
    vm.runInNewContext(read("strategy_outerHarvest.js"), ctx);
    // 闸门把「编制 / 在役数量」都委托给 StationSources（单一事实来源），这里给
    // 忠实桩；两个函数本身在下面的 station_sources 用例里单独验。
    ctx.StationSources = {
        stationName: "stationSources",
        outerDefenseQuota: () => 2,
        outerDefenseAssignments: roomName => defenders.filter(d => d.target == roomName),
    };
    ctx.Game.creeps = {};
    defenders.forEach((d, i) => {
        ctx.Game.creeps["d" + i] = {
            memory: { role: "outerHarvestDefenser" },
            room: { name: d.room },
            headTask: () => ({ roomName: d.target }),
        };
    });
    const invaderRoom = { name: "W34N55", find: () => [{ structureType: CONSTANTS.STRUCTURE_KEEPER_LAIR }] };
    const quietRoom = { name: "W35N55", find: () => [] };
    ctx.Game.rooms = { W34N55: invaderRoom, W35N55: quietRoom };
    const flags = [
        { name: "har_W33N55_invader_W34N55", pos: { roomName: "W34N55" }, memory: { spawnRoom: "W33N55" } },
        { name: "har_W33N55_W35N55", pos: { roomName: "W35N55" }, memory: { spawnRoom: "W33N55" } },
    ];
    const spawnRoom = { name: "W33N55", my: true };
    return ctx.StrategyOuterHarvest.outerDefendersFull(spawnRoom, flags);
}

{
    assert.equal(defenceGateFixture([]), false, "威胁房一只防守爬都没有 → 只守不产");
    assert.equal(defenceGateFixture([{ room: "W34N55", target: "W34N55" }]), false,
        "编制 2 只只到了 1 只 → 仍然暂停生产");
    // 在役的那只物理上在 W34N55（不在主房）也照样算 —— 这正是不能按
    // spawnRoom.creeps(role) 计数的原因（那样永远只有 0~1 只 → 永久锁死生产）
    assert.equal(defenceGateFixture([
        { room: "W34N55", target: "W34N55" }, { room: "W33N55", target: "W34N55" },
    ]), true, "在役的 + 在途的接替兵都要算进编制");
    assert.equal(defenceGateFixture([
        { room: "W34N55", target: "W34N55" }, { room: "W34N55", target: "W34N55" },
    ]), true, "威胁房满编、无威胁房 0 编制 → 放行");
}

// ───────────────── 6) 防守编制的「计数口径」与「keeper 加编」 ─────────────────
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;

    // 计数：只数防守爬、按任务栈目标房名、在役（站在外矿房）+ 在途都算
    ctx.Game.creeps = {
        a: { memory: { role: "outerHarvestDefenser" }, headTask: () => ({ roomName: "W34N55" }) },
        b: { memory: { role: "outerHarvestDefenser" }, headTask: () => ({ roomName: "W34N55" }) },
        c: { memory: { role: "outerHarvestDefenser" }, headTask: () => ({ roomName: "W35N55" }) },
        d: { memory: { role: "harvestEnergyKeeper" }, headTask: () => ({ roomName: "W34N55" }) },
        e: { memory: { role: "outerHarvestDefenser" }, headTask: () => undefined },
    };
    assert.equal(S.outerDefenseAssignments("W34N55").length, 2,
        "在役 + 在途的防守爬都算（不看它物理上在哪个房）");
    assert.equal(S.outerDefenseAssignments("W35N55").length, 1);
    assert.equal(S.outerDefenseAssignments("W36N55").length, 0);
    assert.equal(S.outerDefenseAssignments("W34N55").length, 2, "同 tick 复用缓存结果一致");

    // 编制：基线 2（巡逻覆盖）；房里有 keeper → 1 只防守爬对 1 只 keeper，上限 4
    const roomWith = n => ({
        name: "W34N55",
        find: () => Array.from({ length: n }, () => ({ owner: { username: "Source Keeper" } })),
    });
    assert.equal(S.outerDefenseQuota(roomWith(0)), 2, "没有 keeper 也要 2 只（一个盯 2 个窝）");
    assert.equal(S.outerDefenseQuota(roomWith(1)), 2, "1 只 keeper 不需要加编");
    assert.equal(S.outerDefenseQuota(roomWith(3)), 3,
        "3 只 keeper → 3 只防守爬（1 打 2 必死：实测 2 只防守爬 + 4 只矿工一波全灭）");
    assert.equal(S.outerDefenseQuota(roomWith(9)), 4, "上限 4 = lair 数");
    // 无视野时的编制（2026-11-21 改）：普通矿房默认 **1 只** —— 只有一个 invader
    // 时一只就够，而「没视野」恰恰是最常见的状态，退回基线 2 会长期多派一只。
    // keeper 房靠缓存的窝数（defenseLairs 写的 outerLairCount）算，不凭想象加派。
    assert.equal(S.outerDefenseQuota(undefined), 1, "无视野 + 无 lair 记录 → 1 只（不退回基线 2）");
    ctx.Memory.rooms = ctx.Memory.rooms || {};
    ctx.Memory.rooms.W34N55 = { outerLairCount: 4 };
    assert.equal(S.outerDefenseQuota(undefined, "W34N55"), 2, "无视野但缓存 4 个窝 → ceil(4/2)=2");
    ctx.Memory.rooms.W34N55 = { outerInvaderSeen: { n: 1, t: 0 } };
    assert.equal(S.outerDefenseQuota(undefined, "W34N55"), 1, "看到过 1 只 invader → 1 只");
    delete ctx.Memory.rooms.W34N55;

    // 基线可调：设 1 = 只留一只防守爬兜整个房间（用户想试单只时用，不用改代码）
    ctx.Memory.marketSettings = { outerDefenseBase: 1 };
    assert.equal(S.outerDefenseQuota(roomWith(0)), 1, "outerDefenseBase=1 → 无 keeper 时也要 1 只");
    assert.equal(S.outerDefenseQuota(roomWith(3)), 3, "有 3 只 keeper 时仍按 1:1 加编到 3");
    ctx.Memory.marketSettings = { outerDefenseBase: 9 };
    assert.equal(S.outerDefenseQuota(roomWith(0)), 4, "上限 4 兜住，不允许配出 9 只");
    delete ctx.Memory.marketSettings;                 // 别把开关漏给后面的派兵用例

    // invader **远程风筝小队**（≥2 只 Invader 爬）：防守爬这时会换成 T3 远程体型
    // （squadBody），一只就是 880 dps + 288 奶 + XGHO2 减伤，对小队是碾压；
    // 第二只只是把同一套化合物再烧一遍（30 部件 × 30 单位 ≈ 900 单位 T3）。
    // 用户 10-04 指示：一只就够，不要随意浪费 T3。实测 W35N55 白派了
    // shard3_83402855_1 + shard3_83402885_2 两只同体型 T3 爬。
    const invaderRoom = n => ({
        name: "W35N55",
        find: () => Array.from({ length: n }, () => ({ owner: { username: "Invader" } })),
    });
    assert.equal(S.outerDefenseQuota(invaderRoom(2)), 1,
        "2 只 Invader 爬 → 编制 1：T3 小队一只就够（W35N55 实测白派两只）");
    assert.equal(S.outerDefenseQuota(invaderRoom(5)), 1, "5 只 Invader 也一样，一只 T3 碾压整个小队");
    assert.equal(S.outerDefenseQuota(invaderRoom(1)), 1,
        "只有 1 只 Invader 时一只防守就够（用户 2026-11-18，不再按基线 2 派两只）");
    // **两类房间的编制逻辑不能混用**（用户 2026-11-21 纠正）：
    //   普通外矿房（无 lair）：单 invader = 全部威胁 ⇒ 1 只；
    //   中九 keeper 房（有 lair）：防守对象是 keeper，编制按窝数，invader 不压缩编制。
    const mixedRoom = (invaderCnt, lairCnt) => ({
        name: "W34N55",
        find: type => type === CONSTANTS.FIND_STRUCTURES
            ? Array.from({ length: lairCnt }, () => ({ structureType: CONSTANTS.STRUCTURE_KEEPER_LAIR }))
            : Array.from({ length: invaderCnt }, () => ({ owner: { username: "Invader" } })),
    });
    assert.equal(S.outerDefenseQuota(mixedRoom(1, 0)), 1, "普通矿房 + 1 invader → 1 只");
    assert.equal(S.outerDefenseQuota(mixedRoom(1, 4)), 2,
        "keeper 房（4 窝）+ 1 invader → 仍按 ceil(4/2)=2，invader 不压缩编制");
    assert.equal(S.outerDefenseQuota(mixedRoom(2, 4)), 1,
        "≥2 invader（小队）→ 编制 1，由撤退政策接管（两类房间一致）");

    // 派兵：编制按 keeper 加编，且**已经到岗的防守爬**必须算进数量
    //（旧实现按 spawnRoom.creeps 数，到岗的那只看不见 → 每 6 tick 白派一只）
    const spawned = [];
    ctx.StationHive.trySpawn = (room, name, body, role) => { spawned.push({ body, role }); return "newDef"; };
    ctx.WarDamageCal = { possibleBreakDamage: () => 0 };
    ctx.Game.rooms.W34N55 = {
        name: "W34N55",
        getHostileCreeps: () => [{ owner: { username: "Source Keeper" }, possibleDamage: () => 300, possibleHealDamage: () => 0 }],
        find: (c) => (c == CONSTANTS.FIND_HOSTILE_CREEPS
            ? [{ owner: { username: "Source Keeper" }, possibleDamage: () => 300, possibleHealDamage: () => 0 }]
            : []),
    };
    ctx.Memory.rooms.W34N55 = { stationSources: { s1: { id: "s1", roomName: "W34N55", x: 3, y: 17 } } };
    ctx.Game.creeps = {
        a: { memory: { role: "outerHarvestDefenser", hasSendSpawn: false }, ticksToLive: 1200, headTask: () => ({ roomName: "W34N55" }) },
    };
    const spawnRoom = { name: "W33N55", my: true, spawnFailure: false, creeps: () => [] };
    ctx.Game._outerDefAssignTick = undefined;          // 换了 creep 列表 → 让缓存重扫
    ctx.StationSources.trySpawnOuterDefenser("W34N55", spawnRoom, true);
    assert.equal(spawned.length, 1,
        "在役 1 只 < 编制 2 只 → 补 1 只（主房里一只都没有也不例外）");

    spawned.length = 0;
    ctx.Game.creeps = {
        a: { memory: { role: "outerHarvestDefenser", hasSendSpawn: false }, ticksToLive: 1400, headTask: () => ({ roomName: "W34N55" }) },
        b: { memory: { role: "outerHarvestDefenser", hasSendSpawn: false }, ticksToLive: 1300, headTask: () => ({ roomName: "W34N55" }) },
    };
    ctx.Game._outerDefAssignTick = undefined;          // 强制重扫 creep 列表
    ctx.StationSources.trySpawnOuterDefenser("W34N55", spawnRoom, true);
    assert.equal(spawned.length, 0,
        "编制 2 只已到齐（一只在岗、一只在途）→ 不再补员（旧实现会每 6 tick 白派一只）");

    // T3 风筝小队场景：已有 1 只（T3 体型）→ 编制 1 → 绝不再派第二只烧 T3
    spawned.length = 0;
    ctx.StationLab = {
        boostAble: () => true,
        generatorBoostResTask: () => [{ taskName: "boostRes" }],
    };
    const invaders = [1, 2].map(() => ({
        owner: { username: "Invader" }, hits: 1000, hitsMax: 1000,
        possibleDamage: () => 100, possibleHealDamage: () => 0,
    }));
    ctx.Game.rooms.W35N55 = {
        name: "W35N55",
        getHostileCreeps: () => invaders,
        find: c => (c == CONSTANTS.FIND_HOSTILE_CREEPS ? invaders : []),
    };
    ctx.Memory.rooms.W35N55 = { stationSources: { s2: { id: "s2", roomName: "W35N55", x: 41, y: 10 } } };
    ctx.Game.creeps = {
        a: { memory: { role: "outerHarvestDefenser", hasSendSpawn: false }, ticksToLive: 1300, headTask: () => ({ roomName: "W35N55" }) },
    };
    ctx.Game._outerDefAssignTick = undefined;
    ctx.StationSources.trySpawnOuterDefenser("W35N55", spawnRoom, true);
    assert.equal(spawned.length, 0,
        "已经是 T3 风筝小队编制（1 只）→ 不再派第二只 T3 强化爬（W35N55 实测白派了两只）");
}

// ───────── 7) 防守体型顺序：MOVE 必须在最前（输出/续航不能拿去当肉盾） ─────────
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const lair = { structureType: CONSTANTS.STRUCTURE_KEEPER_LAIR };
    const room = {
        name: "W34N55",
        getHostileCreeps: () => [],
        find: c => (c === CONSTANTS.FIND_HOSTILE_STRUCTURES ? [lair] : []),
    };
    const melee = ctx.StationSources.getOuterHarDefenseBodyConfig(true, room).body;
    assert.equal(melee.join("+"),
        Array(12).fill(CONSTANTS.MOVE).concat(Array(22).fill(CONSTANTS.ATTACK), Array(3).fill(CONSTANTS.HEAL), Array(13).fill(CONSTANTS.MOVE)).join("+"),
        "Source Keeper 默认体型是 MOVE(12) → ATTACK(22) → HEAL(3) → MOVE(13)：前 12 MOVE 承伤，后 13 MOVE 保证重伤仍能撤离自愈");

    // 按敌情算出来的体型也必须把 MOVE 放最前
    const keeper = {
        owner: { username: "Source Keeper" }, hits: 5000, hitsMax: 5000,
        possibleDamage: () => 300, possibleHealDamage: () => 0,
    };
    const room2 = {
        name: "W34N55",
        getHostileCreeps: () => [keeper],
        find: c => (c === CONSTANTS.FIND_HOSTILE_STRUCTURES ? [lair] : []),
    };
    ctx.WarDamageCal = { possibleBreakDamage: () => 0 };
    const computed = ctx.StationSources.getOuterHarDefenseBodyConfig(false, room2).body;
    assert.equal(computed[0], CONSTANTS.MOVE, "按敌情算出的体型同样要把 MOVE 排在第一位");
}

// ────── 8) 搬运爬「身上有零头就不取货」的死锁 + 碎货往返 + 装满再走 + 捡地面掉落 ──────
{
    function carryScene({ storeEnergy, containerEnergy, keeperAlive, wait, drops, ttl = 1000,
                          tileDrops = [], tileTombstones = [] }) {
        const ctx = makeContext();
        vm.runInNewContext(read("station_sources.js"), ctx);
        const container = {
            id: "c1", structureType: "container",
            store: makeStore({ energy: containerEnergy }, 2000),
            pos: { x: 32, y: 31, roomName: "W34N55", isEqualTo: () => false },
        };
        const storage = { id: "st1", pos: { x: 21, y: 34, roomName: "W33N55" } };
        const keeper = { id: "k1" };
        ctx.Memory.rooms = {
            W34N55: { stationSources: { sA: { id: "sA", roomName: "W34N55", x: 32, y: 32, container: "c1",
                                              creeps: keeperAlive ? ["k1"] : [] } } },
        };
        ctx.Game.rooms = { W33N55: { name: "W33N55", storage } };
        ctx.Game.getObjectById = id => (id === "c1" ? container : id === "k1" ? keeper
            : id === "st1" ? storage : null);
        // 地面掉落桩：忠实实现 findInRange 的 filter 语义（模块给的是
        // `resourceType == energy && amount > 500`）
        const groundDrops = (drops || []).map((d, i) => ({
            id: "d" + i, resourceType: "energy", amount: d.amount,
            pos: { x: d.x === undefined ? 32 : d.x, y: d.y === undefined ? 31 : d.y, roomName: "W34N55" },
        }));
        const calls = [];
        const creep = {
            room: { name: "W34N55" }, memory: { carryWait: wait },
            store: makeStore({ energy: storeEnergy }, 1700),
            storeEmpty() { return this.store.getUsedCapacity() == 0; },
            ticksToLive: ttl,
            pos: { x: 32, y: 31, roomName: "W34N55", isNearTo: () => true, isEqualTo: () => false,
                   isBorder: () => false,
                   lookFor: type => type === CONSTANTS.LOOK_ENERGY ? tileDrops
                       : type === CONSTANTS.LOOK_TOMBSTONES ? tileTombstones : [],
                   findInRange: (type, range, opts) => {
                       if (type !== CONSTANTS.FIND_DROPPED_RESOURCES) return [];
                       // 忠实实现 findInRange：先按**切比雪夫距离 ≤ range** 筛，再套 filter。
                       // 以前这里把 range 参数丢掉了，于是「身边的堆」和「8 格外的堆」在
                       // 测试里完全等价 —— 可是两者的门槛本来就不同：身边（容器格上
                       // keeper 溢出的那些）不设门槛，绕路去捡才要求 500。
                       const cx = 32, cy = 31;
                       const near = groundDrops.filter(d =>
                           Math.max(Math.abs(d.pos.x - cx), Math.abs(d.pos.y - cy)) <= range);
                       return opts && opts.filter ? near.filter(opts.filter) : near;
                   },
                   getRangeTo: () => 1, inRangeTo: () => true },
            headTask: () => ({ taskName: "harvestEnergyOuterCarry", id: "sA", roomName: "W34N55", x: 32, y: 32 }),
            lastTask: () => ({ taskName: "harvestEnergyOuterCarry", id: "sA", roomName: "W34N55" }),
            lastTaskObj: () => undefined,
            mainRoom: () => ctx.Game.rooms.W33N55,
            getPartCnt: () => 0, getActiveBodyparts: () => 0,
            withdraw(t, res) { calls.push(["withdraw", res]); return CONSTANTS.OK; },
            pickup(t) { calls.push(["pickup", t && t.amount]); return CONSTANTS.OK; },
            transfer(t, res) { calls.push(["transfer", res]); return CONSTANTS.OK; },
            moveTo() { calls.push(["moveTo"]); return CONSTANTS.OK; },
            goTo() { calls.push(["goTo"]); return CONSTANTS.OK; },
            addTask() { calls.push(["addTask"]); return this; },
            execLastTask() { return this; },
            popTask() { return this; },
        };
        ctx.Creep.prototype.harvestEnergyOuterCarry.call(creep);
        return { calls, creep };
    }

    // ① 身上有 20 能量零头（路上捡墓碑留下的）→ 必须能补货（旧代码 storeEmpty() 挡住，永远补不上）
    const top = carryScene({ storeEnergy: 20, containerEnergy: 500, keeperAlive: true, wait: 0 });
    assert.ok(top.calls.some(c => c[0] === "withdraw" && c[1] === "energy"),
        "身上有零头也要能从容器补货（这就是 3 只 carrier 卡在容器边的根因）");

    // ② 容器干涸 + 没 keeper + 刚等：不搬碎货，继续等
    const dry = carryScene({ storeEnergy: 10, containerEnergy: 0, keeperAlive: false, wait: 0 });
    assert.ok(!dry.calls.some(c => c[0] === "addTask"), "容器干涸但才刚开始等 → 别搬 10 能量的碎货");

    // ③ 干涸且已等够 60 tick：带走总比空转强
    const giveUp = carryScene({ storeEnergy: 10, containerEnergy: 0, keeperAlive: false, wait: 60 });
    assert.ok(giveUp.calls.some(c => c[0] === "addTask"), "等够上限就该回主房，不能永远等着");

    // ④ **装满再走**：容量 1700、手上 1300、矿区还在出货 → 不许走（原来半仓就走，
    //    每趟固定成本一样却少运 400，实测常态化只带 1300/1700 回主房）
    const half = carryScene({ storeEnergy: 1300, containerEnergy: 2000, keeperAlive: true, wait: 0 });
    assert.ok(!half.calls.some(c => c[0] === "addTask"), "矿区还在出货 → 必须等装满，不能半仓就走");

    // ⑤ 装满（零空位）→ 立刻走
    const full = carryScene({ storeEnergy: 1700, containerEnergy: 2000, keeperAlive: true, wait: 0 });
    assert.ok(full.calls.some(c => c[0] === "addTask"), "装满就走，一秒都不多等");

    // ⑥ 干涸且没 keeper、已等满干涸上限 → 带着 1300 走（有界，绝不楔死）
    const dryHalf = carryScene({ storeEnergy: 1300, containerEnergy: 0, keeperAlive: false, wait: 60 });
    assert.ok(dryHalf.calls.some(c => c[0] === "addTask"), "真的干涸了，等满上限就带着手上的货走");

    // ⑦ keeper 还活着、容器暂时空的：等（上限 150），不要半仓就跑
    const keeperDry = carryScene({ storeEnergy: 1300, containerEnergy: 0, keeperAlive: true, wait: 0 });
    assert.ok(!keeperDry.calls.some(c => c[0] === "addTask"), "keeper 还在出货 → 继续等它把容器灌满");

    // ⑧ **容器格上的掉落能量**（keeper 溢出）必须捡：范围 1、门槛 500。
    //    keeper 占着容器格，搬运爬只能在旁边，原来 `this.pos.lookFor` 永远看不见。
    const pile = carryScene({ storeEnergy: 200, containerEnergy: 0, keeperAlive: true, wait: 0,
                              drops: [{ amount: 600 }] });
    assert.deepEqual(pile.calls.find(c => c[0] === "pickup"), ["pickup", 600],
        "站在容器旁边就要能捡到容器格上的 600 能量堆");

    // ⑨ **身边（范围 1）的小堆必须无条件捡**：它就在脚下、不用绕路，捡多少都是净赚。
    //    容器满时溢出的正是这种小堆 —— 线上实测 W34N55 容器格 (32,31) 上压着 145、
    //    (9,34) 旁边 191，全都低于 500。旧代码给「身边」也套了 500 门槛，于是它们
    //    永远没人收：容器已经满了、别处也收不走，只能一直躺在地上。
    const small = carryScene({ storeEnergy: 200, containerEnergy: 0, keeperAlive: true, wait: 0,
                               drops: [{ amount: 120 }] });
    assert.ok(small.calls.some(c => c[0] === "pickup" && c[1] === 120),
        "身边的 120 小堆要顺手捡掉，不能因为低于 500 就放着");

    // ⑩ 用户 2026-11-29：行进途中**不再扫周围几格**（findInRange 全房扫描太贵），
    //    只查脚下这一格；5 格外的 120 小堆不再让搬运爬偏离路线。
    const far = carryScene({ storeEnergy: 200, containerEnergy: 0, keeperAlive: true, wait: 0,
                             drops: [{ amount: 120, x: 37, y: 31 }] });
    assert.ok(!far.calls.some(c => c[0] === "pickup"),
        "不再做 8 格扫描：周围几格的掉落不捡");

    // ⑪ 脚下这一格有掉落 / 尸体 ⇒ 每 tick 直接捡（单格 lookFor，便宜）。
    const tileDrop = carryScene({ storeEnergy: 200, containerEnergy: 0, keeperAlive: true, wait: 0,
                                  tileDrops: [{ id: "td1", amount: 300 }] });
    assert.ok(tileDrop.calls.some(c => c[0] === "pickup" && c[1] === 300),
        "脚下这一格的掉落必须直接捡");
    const tileTombstone = { id: "tb1", store: { energy: 700 } };
    const tileTomb = carryScene({ storeEnergy: 200, containerEnergy: 0, keeperAlive: true, wait: 0,
                                  tileTombstones: [tileTombstone] });
    assert.ok(tileTomb.calls.some(c => c[0] === "withdraw" && c[1] === "energy"),
        "脚下的尸体能量必须直接 withdraw");

    // ⑫ 载货 TTL 闸（用户 2026-11-29）：回程时间不够就不装货，能量留容器给下一只车；
    //    空车低 TTL 连脚下的掉落/尸体也不捡，避免带一车能量死在路上。
    const lowTtl = carryScene({ storeEnergy: 0, containerEnergy: 500, keeperAlive: true, wait: 0, ttl: 200,
                                tileDrops: [{ id: "td2", amount: 300 }] });
    assert.ok(!lowTtl.calls.some(c => c[0] === "withdraw" && c[1] === "energy"),
        "回程时间不够时不许从容器装货");
    assert.ok(!lowTtl.calls.some(c => c[0] === "pickup"),
        "回程时间不够时连脚下的掉落也不捡");
    const okTtl = carryScene({ storeEnergy: 0, containerEnergy: 500, keeperAlive: true, wait: 0, ttl: 1000 });
    assert.ok(okTtl.calls.some(c => c[0] === "withdraw" && c[1] === "energy"),
        "TTL 足够时正常装货");
}

// ───────── 9) 外矿路完整性：掉血到阈值以下算「没修好」，提前派修路爬 ─────────
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;
    const path = [{ x: 10, y: 10, roomName: "W34N55" }, { x: 11, y: 10, roomName: "W34N55" }];
    const data = { id: "sA", roomName: "W34N55", x: 10, y: 10, roadPathStr: encodePath(path) };
    const roadRoom = hits => ({
        name: "W34N55",
        lookForAt: () => [{ structureType: "road", hits: hits, hitsMax: 5000 }],
    });
    ctx.Game.rooms = { W34N55: roadRoom(5000) };
    assert.equal(S.outerRoadComplete(data, true), true, "满血的路 = 完成");
    ctx.Game.rooms.W34N55 = roadRoom(2500);
    assert.equal(S.outerRoadComplete(data, true), true, "正好 50% 仍算完成（阈值是 <）");
    ctx.Game.rooms.W34N55 = roadRoom(2499);
    assert.equal(S.outerRoadComplete(data, true), false,
        "掉到 50% 以下 → 判未完成去修回来。原判据只看「有没有路」，于是路面一路衰减到 0 "
        + "消失，那一格才是真的「没有 road」，而且从 0 重建一格要 5000 能量（修回来只要 250）");
    ctx.Game.rooms.W34N55 = { name: "W34N55", lookForAt: () => [] };
    assert.equal(S.outerRoadComplete(data, true), false, "完全没有路 → 未完成");

    // 容器格不要求路（用户 2026-11-29）：容器底下即使还留着历史道路，
    // 也不按血量判定 —— 那一格取货/交接都站在容器上，让它自然衰减。
    // 旧逻辑会因为它 <50% 把整条路线永久判成未完成，持续补修路爬。
    ctx.Game.rooms.W34N55 = {
        name: "W34N55",
        lookForAt: (type, x, y) => {
            if (x == 10 && y == 10) {
                return type == "structures" ? [
                    { structureType: "container", hits: 200000, hitsMax: 250000 },
                    { structureType: "road", hits: 100, hitsMax: 5000 },
                ] : [];
            }
            return type == "structures"
                ? [{ structureType: "road", hits: 5000, hitsMax: 5000 }] : [];
        },
    };
    assert.equal(S.outerRoadComplete(data, true), true,
        "容器格的旧路（即使 <50%）不参与完成度判定，让它在容器下面自然衰减");

    // 容器工地同样算「将来是容器格」：不能因为那里还没铺路就永久判未完成。
    ctx.Game.rooms.W34N55 = {
        name: "W34N55",
        lookForAt: (type, x, y) => {
            if (x == 10 && y == 10) {
                return type == "constructionSite" ? [{ structureType: "container" }] : [];
            }
            return type == "structures"
                ? [{ structureType: "road", hits: 5000, hitsMax: 5000 }] : [];
        },
    };
    assert.equal(S.outerRoadComplete(data, true), true,
        "容器工地格不需要路（迟早被容器占掉）");
}

// ── 10) 外矿路维护不能被「补员闸」挡住（carrier 到上限 / 出兵房缺能量） ──
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;
    const calls = [];
    S.ensureOuterRoadPath = () => calls.push("route");
    S.placeOuterRoadSites = () => calls.push("sites");
    S.cleanupOuterRoadSites = () => calls.push("cleanup");
    S.outerMineStarvesSpawnRoom = () => true;      // 能量闸也为真：维护照样得跑
    S.outerRoadComplete = () => true;
    let spawned = 0;
    ctx.StationHive.trySpawn = () => { spawned++; return "c"; };

    // trySpawnOuterHarCarrier 现在从 Memory.rooms 取矿房记忆（room.memory 在
    // 真实游戏里就是它的 getter）：矿房**失视野**时维护也照跑（B14 修复）。
    ctx.Memory.rooms.W34N55 = {
        stationSources: { s1: { id: "s1", roomName: "W34N55", x: 3, y: 17, pathTime: 90, container: "c1" } },
    };
    ctx.Game.rooms.W34N55 = undefined;   // 模拟矿房失视野：不看 Game.rooms 也能维护
    const spawnRoom = {
        name: "W33N55", my: true, spawnFailure: true, level: 8,
        creeps: () => new Array(9).fill({}),       // 9 只 carrier，已经超过上限 8
        memory: {}, getEnergyCapacityAvailable: () => 12900,
    };
    S.trySpawnOuterHarCarrier("W34N55", spawnRoom);
    for (const c of ["route", "sites", "cleanup"]) {
        assert.ok(calls.includes(c), `补员被挡住时「${c}」这类外矿路维护仍必须执行`);
    }
    assert.equal(spawned, 0, "超过 carrier 上限 → 一只都不补（闸门本身照旧）");
}


// ── 11) T3 小队防守爬：invader 清完 → 回主房贴 spawn 回收（不白烧 T3） ──
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;
    const mkCreep = ({ boosted = true, room = "W35N55", invaders = 0, lastSeen } = {}) => {
        const body = [];
        for (let i = 0; i < 50; i++) body.push({ type: "move", boost: boosted && i < 30 ? "XKHO2" : null });
        const hostile = Array.from({ length: invaders }, () => ({ owner: { username: "Invader" } }));
        return {
            name: "d1",
            memory: { role: "outerHarvestDefenser", invaderLastSeen: lastSeen,
                      tasks: [{ taskName: "outerDefense", id: "s1", roomName: "W35N55", x: 41, y: 10 }] },
            body, ticksToLive: 1300,
            room: { name: room, find: c => (c === CONSTANTS.FIND_HOSTILE_CREEPS ? hostile : []) },
            pos: { x: 41, y: 10, roomName: room },
            mainRoom: () => ({ name: "W33N55", storage: null, controller: null, spawn: { head: () => null } }),
            say() {}, moveTo() { return 0; }, goTo() { return this; },
            popTask() { this.memory.tasks.pop(); return this; },
            addTask(t) { (Array.isArray(t) ? t : [t]).forEach(x => x && this.memory.tasks.push(x)); return this; },
            execLastTask() { this.execCount = (this.execCount || 0) + 1; return this; },
            headTask() { return this.memory.tasks.head(); },
        };
    };
    const task = { taskName: "outerDefense", id: "s1", roomName: "W35N55" };

    // ① 没强化过的普通防守爬永远不回收
    assert.equal(S.squadDefenderShouldRecycle(mkCreep({ boosted: false }), task), false,
        "普通近战防守爬不回收（它们要长期守窝）");
    // ② 房里还有 Invader 爬 → 不许撤，并刷新计时
    const fighting = mkCreep({ invaders: 3, lastSeen: ctx.Game.time - 500 });
    assert.equal(S.squadDefenderShouldRecycle(fighting, task), false, "invader 还在就不许撤");
    assert.equal(fighting.memory.invaderLastSeen, ctx.Game.time, "见到 Invader 要刷新计时");
    // ③ 刚清完、还在静默窗口内 → 不回收
    assert.equal(S.squadDefenderShouldRecycle(mkCreep({ lastSeen: ctx.Game.time - 10 }), task), false,
        "刚清完别急着走（等 150 tick 确认不是漏网/下一波）");
    // ④ 到场时就没有 Invader（另一只先清完了）→ 从到场起算
    const fresh = mkCreep({ lastSeen: undefined });
    assert.equal(S.squadDefenderShouldRecycle(fresh, task), false, "没有记录 → 先打点，本 tick 不撤");
    assert.equal(fresh.memory.invaderLastSeen, ctx.Game.time);
    // ⑤ 静默够久 → 回收
    assert.equal(S.squadDefenderShouldRecycle(mkCreep({ lastSeen: ctx.Game.time - 200 }), task), true,
        "Invader 清完 150 tick → 回主房回收（recycle 按 ttl 比例返还 T3，比 unboost 的固定 15/部件多）");
    // ⑥ 还在行军（人不在目标房）→ 不判，避免半路调头
    assert.equal(S.squadDefenderShouldRecycle(mkCreep({ room: "W34N55", lastSeen: ctx.Game.time - 500 }), task),
        false, "行军途中不回收");

    // ⑦ 接线：outerDefense 的第一句就把任务栈换成 recycleCreep 并立刻执行
    const c = mkCreep({ lastSeen: ctx.Game.time - 200 });
    ctx.Creep.prototype.outerDefense.call(c);
    assert.deepEqual(c.memory.tasks.map(t => t.taskName), ["recycleCreep"],
        "触发后任务栈 = [recycleCreep]（它会自己走回主房、贴到 spawn 旁边回收）");
    assert.equal(c.execCount, 1, "必须当场执行回收任务，不能这一 tick 白站");
    // ⑧ 不满足条件时任务栈不许被动
    const c2 = mkCreep({ room: "W34N55", lastSeen: ctx.Game.time - 500 });
    ctx.Creep.prototype.outerDefense.call(c2);
    assert.equal(c2.memory.tasks[0].taskName, "outerDefense", "条件不满足 → 照常走防守逻辑");
}

// ── 13) 搬运爬上限按**矿点数**算，不能拍死一个常数把某些矿点饿死 ──
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;
    const route = encodePath([{ x: 10, y: 10, roomName: "W34N55" }, { x: 11, y: 10, roomName: "W33N55" }]);

    ctx.Memory.rooms = {};
    assert.equal(S.outerCarrierFleetCap({ name: "W33N55" }), 4, "没有外矿路线时退回下限 4");

    ctx.Memory.rooms = { W34N55: { stationSources: {} }, W35N55: { stationSources: {} } };
    for (let i = 0; i < 3; i++) ctx.Memory.rooms.W34N55.stationSources["a" + i] = { id: "a" + i, roadPathStr: route };
    for (let i = 0; i < 3; i++) ctx.Memory.rooms.W35N55.stationSources["b" + i] = { id: "b" + i, roadPathStr: route };
    assert.equal(S.outerCarrierFleetCap({ name: "W33N55" }), 18,
        "6 个矿点 × 3 = 18（缺省 8 是按三矿点估的，会把后两个矿点的补员永久挡住；"
        + "需求公式实测稳态 ≈16 只，18 只挡跑飞不挡稳态）");
    // 别的房为主房的路线不算
    ctx.Memory.rooms.W34N55.stationSources.c = {
        id: "c", roadPathStr: encodePath([{ x: 1, y: 1, roomName: "W40N40" }, { x: 2, y: 1, roomName: "W39N40" }]),
    };
    assert.equal(S.outerCarrierFleetCap({ name: "W33N55" }), 18, "别房为主房的路线不计入本房上限");
    // 显式开关仍然优先（保留硬压回去的能力）
    ctx.Memory.marketSettings = { outerCarrierMax: 8 };
    assert.equal(S.outerCarrierFleetCap({ name: "W33N55" }), 8, "Memory 开关优先于缺省公式");
    delete ctx.Memory.marketSettings;

    // 功能验证：总数 8（旧上限就是 8）时，给「一只 live carrier 都没有」的矿点补员
    const ctx2 = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx2);
    const S2 = ctx2.StationSources;
    const container = { id: "c1", pos: { x: 32, y: 31, roomName: "W35N55" } };
    const source = { id: "s1", energyCapacity: 4000, ticksToRegeneration: 300 };
    const stations = {};
    for (let i = 1; i <= 6; i++) {
        stations["s" + i] = { id: "s" + i, roomName: "W35N55", x: 32, y: 32, roadPathStr: route };
    }
    stations.s1.pathTime = 100;
    stations.s1.container = "c1";
    const staleSameRoom = {
        id: "staleSameRoom", memory: { tasks: [{ id: "s2", roomName: "W35N55" }] },
        headTask() { return this.memory.tasks[0]; },
        body: new Array(50), ticksToLive: 1300,
        getPartCnt: part => part === "carry" ? 33 : 0,
    };
    const staleWrongRoom = {
        ...staleSameRoom,
        id: "staleWrongRoom", memory: { tasks: [{ id: "s1", roomName: "W34N55" }] },
    };
    stations.s1.carryCreeps = ["staleSameRoom", "staleSameRoom", "staleWrongRoom"];
    ctx2.Memory.rooms = { W35N55: { stationSources: stations } };
    ctx2.Game.rooms.W35N55 = { name: "W35N55", memory: ctx2.Memory.rooms.W35N55 };
    ctx2.Game.getObjectById = id => (id === "c1" ? container : id === "s1" ? source
        : id === "staleSameRoom" ? staleSameRoom : id === "staleWrongRoom" ? staleWrongRoom : null);
    S2.ensureOuterRoadPath = () => {};
    S2.placeOuterRoadSites = () => {};
    S2.cleanupOuterRoadSites = () => {};
    S2.outerRoadComplete = () => true;
    S2.outerMineStarvesSpawnRoom = () => false;
    S2.getOuterRoadPath = () => new Array(100).fill(0);
    S2.getHarvesterBodyConfig = () => new Array(10).fill("work");
    const spawned = [];
    ctx2.StationHive.trySpawn = (room, name, body, role) => { spawned.push(role); return "c"; };
    const spawnRoom = {
        name: "W33N55", my: true, spawnFailure: false, level: 8,
        energyAvailable: 12900, currentEnergyAvailable: 12900,
        creeps: () => new Array(8).fill({}),       // 已经 8 只：旧上限下必然被早返回挡住
        memory: {}, getEnergyCapacityAvailable: () => 12900,
    };
    S2.trySpawnOuterHarCarrier("W35N55", spawnRoom);
    assert.equal(spawned.length, 1,
        "总数 8、但 live 登记都服务其他矿点/房间 → 按该矿点 0 只 carrier 计数，必须补员");
    assert.equal(stations.s1.carryCreeps.length, 0,
        "补员配额读取前必须删除同房错源、错房及重复的 live 登记");
}

// ── 14) 防守爬的「岗位」要记下来，接替兵继承 —— 分工明确（用户 10-04 指出） ──
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;
    const mkLair = (id, x, y) => ({ id, structureType: "keeperLair", pos: { x, y, roomName: "W34N55" } });
    const lW1 = mkLair("l1", 5, 5), lW2 = mkLair("l3", 5, 20), lE1 = mkLair("l2", 40, 5), lE2 = mkLair("l4", 40, 20);
    const lairs = [lW1, lW2, lE1, lE2];              // 与 outerDefensePosts 的按坐标排序一致
    // 分组表走缓存（否则会跑 PathFinder）：西组 [l1,l3]、东组 [l2,l4]
    const mkRoom = creeps => ({
        name: "W34N55",
        memory: {
            defenseLairGroupsKey: "l1,l3,l2,l4",
            defenseLairGroups: [["l1", "l3"], ["l2", "l4"]],
            stationSources: {
                sWest: { id: "sWest", roomName: "W34N55", x: 6, y: 6, pathTime: 85 },
                sEast: { id: "sEast", roomName: "W34N55", x: 41, y: 6, pathTime: 85 },
            },
        },
        find: type => (type === CONSTANTS.FIND_HOSTILE_STRUCTURES ? lairs
            : type === CONSTANTS.FIND_MY_CREEPS ? creeps : []),
    });
    const def = (group, key) => ({ memory: { role: "outerHarvestDefenser", defenseGroup: group, defenseLairIds: key } });

    // 岗位 key：按 id 排序，与传入顺序无关 → 窝重建后组号会变、key 不变
    assert.equal(S.defenseGroupKey([lE1, lE2]), "l2|l4");
    assert.equal(S.defenseGroupKey([lE2, lE1]), "l2|l4", "岗位 key 与传入顺序无关");
    // 这组窝挂在哪个矿点：西组 → 西矿点，东组 → 东矿点
    assert.equal(S.defenseGroupStation(mkRoom([]), [lW1, lW2]).id, "sWest");
    assert.equal(S.defenseGroupStation(mkRoom([]), [lE1, lE2]).id, "sEast");
    assert.equal(S.defenseGroupStation({ memory: {} }, [lE1]), undefined, "找不到矿点就返回 undefined");

    // 接替兵：继承被接替者的岗位（key 优先）
    const front = def(1, "l2|l4");
    const inherit = S.outerDefenseAssignmentForSpawn(mkRoom([front]), front, true);
    assert.equal(inherit.group, 1, "接替兵继承岗位（不是运行时看谁少去哪）");
    assert.equal(inherit.lairIds, "l2|l4", "守的就是老兵那一组窝");
    assert.equal(inherit.station.id, "sEast", "任务挂在离这组窝最近的矿点下");
    // 老 memory 只有组号（本改动前出生的爬）→ 按组号继承
    const oldFront = { memory: { role: "outerHarvestDefenser", defenseGroup: 0 } };
    assert.equal(S.outerDefenseAssignmentForSpawn(mkRoom([oldFront]), oldFront, true).group, 0);
    // 补员兵：挑当时人最少的那组（西组 2 人、东组 0 人 → 东组）
    const w1 = def(0, "l1|l3"), w2 = def(0, "l1|l3");
    const fill = S.outerDefenseAssignmentForSpawn(mkRoom([w1, w2]), undefined, false);
    assert.equal(fill.group, 1, "补员兵补最空的那组");
    assert.equal(fill.lairIds, "l2|l4");
    // 没视野 / 没有窝 → 空（运行时 outerDefensePosts 再补）
    assert.equal(Object.keys(S.outerDefenseAssignmentForSpawn(undefined, front, true)).length, 0,
        "没有视野 → 岗位留空（运行时 outerDefensePosts 再补）");
    assert.equal(Object.keys(S.outerDefenseAssignmentForSpawn({ find: () => [], memory: {} }, front, true)).length, 0,
        "房里没有窝 → 岗位留空");

    // 运行时不换岗：岗位是记下来的，别组更空也不动（避免两只爬来回对调）
    const sticky = def(1, "l2|l4");
    sticky.room = mkRoom([sticky, w1, w2]);
    assert.equal(S.outerDefensePosts(sticky).map(l => l.id).join(","), "l2,l4", "守记下来的那组");
    assert.equal(sticky.memory.defenseGroup, 1, "别组更空也不换岗（分工稳定）");
    // 覆盖兜底：**只补空组**。两组都有人（2/1）→ 谁也不动（分工稳，不对调）
    const s1 = def(0, "l1|l3"), s2 = def(0, "l1|l3"), s3 = def(1, "l2|l4");
    s1.room = mkRoom([s1, s2, s3]);
    S.outerDefensePosts(s1);
    assert.equal(s1.memory.defenseGroup, 0, "两组都有人 → 不拣人少的组、不动岗（不会来回对调）");
    assert.equal(s1.memory.defenseLairIds, "l1|l3");
    // 一组**空了**才去补：两个爬都记着 g0、g1 没人 → 恰好一只补过去
    const e1 = def(0, "l1|l3"), e2 = def(0, "l1|l3");
    e1.room = mkRoom([e1, e2]);
    S.outerDefensePosts(e1);
    assert.equal(e1.memory.defenseGroup, 1, "别组一个人都没有 → 去补空组");
    assert.equal(e1.memory.defenseLairIds, "l2|l4", "补位后岗位跟着改写");
    e2.room = e1.room;                       // 同一间房（此时 e1 已改记为 g1）
    S.outerDefensePosts(e2);
    assert.equal(e2.memory.defenseGroup, 0, "补位只走一只：本组不能走空（剩这只守住 g0）");
    // 从没定过岗 → 挑人最少，并把岗位写下来
    const fresh = { memory: { role: "outerHarvestDefenser" }, room: null };
    fresh.room = mkRoom([fresh, w1, w2]);
    S.outerDefensePosts(fresh);
    assert.equal(fresh.memory.defenseGroup, 1, "没定过岗才做一次均衡");
    assert.equal(fresh.memory.defenseLairIds, "l2|l4", "岗位必须落到 memory 里");
    // 岗位记的窝已经没了（分组表重算）→ 用组号兜，并把新 key 写回
    const stale = def(0, "lX|lY");
    stale.room = mkRoom([stale]);
    S.outerDefensePosts(stale);
    assert.equal(stale.memory.defenseLairIds, "l1|l3", "旧岗位失效 → 按组号兜并改写 key");

    // 端到端：trySpawnOuterDefenser 出生即定岗（任务里带岗位 + 最近的矿点 + memory）
    const ctx2 = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx2);
    const S2 = ctx2.StationSources;
    const room2 = mkRoom([]);
    room2.getHostileCreeps = () => [];
    ctx2.Game.rooms.W34N55 = room2;
    ctx2.Memory.rooms.W34N55 = room2.memory;
    const frontCreep = {
        memory: { role: "outerHarvestDefenser", defenseGroup: 1, defenseLairIds: "l2|l4" },
        ticksToLive: 100, headTask: () => ({ roomName: "W34N55" }),
    };
    const freshCreep = { memory: {} };
    ctx2.Game.creeps = { old1: frontCreep, newDef: freshCreep };
    ctx2.Game._outerDefAssignTick = undefined;
    let spawnedTasks = null;
    ctx2.StationHive.trySpawn = (room, name, body, role, tasks) => { spawnedTasks = tasks; return "newDef"; };
    S2.trySpawnOuterDefenser("W34N55", { name: "W33N55", my: true, spawnFailure: false, memory: {} }, true);
    assert.ok(spawnedTasks, "老兵到了提前量 → 必须派接替兵");
    assert.equal(spawnedTasks[0].id, "sEast",
        "任务目标 = 它真正要守的那组窝所属的矿点（原来一律挂在房里第一个矿点，分工记录是错的）");
    assert.equal(spawnedTasks[0].defenseLairIds, "l2|l4", "岗位随任务一起下达");
    assert.equal(spawnedTasks[0].defenseGroup, 1);
    assert.equal(freshCreep.memory.defenseLairIds, "l2|l4", "新爬 memory 里存着岗位");
    assert.equal(freshCreep.memory.defenseGroup, 1);
    assert.equal(frontCreep.memory.hasSendSpawn, true, "老兵只派一次接替（原有语义不变）");
}

// ── 15) 主房挖掘永不暂停（用户指令 2026-10-25：keeper 永远生成） ──
//
// 原机制（storage ≥ 20 万暂停补员 + 滞回）实测把 6 个房卡在 15-20 万
// 滞回带里长期无 keeper（W31N55 等），挖矿收入归零。用户指令改为：
// keeper 永远补员；富余能量交给烧 power（per-room energy ≥ 10 万闸门）
// 和市场售卖消化。homeMiningPaused 现在恒 false，并顺带清历史滞回标记。
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;
    const mkRoom = energy => ({
        name: "W33N55",
        memory: { miningPaused: 1 },
        storage: { store: { energy: energy } },
        find: () => [],
        creeps: () => [{}],
    });
    for (const e of [500000, 250000, 199999, 5000]) {
        const r = mkRoom(e);
        assert.equal(S.homeMiningPaused(r), false,
            `storage=${e} → 照常补员（永不暂停）`);
        assert.equal(r.memory.miningPaused, undefined,
            `storage=${e} → 历史滞回标记被清掉`);
    }
    assert.equal(S.homeMiningPaused({ name: "x", find: () => [] }), false,
        "没有 storage 的房也恒 false（keeper 永远生成）");

    // 接线：永不暂停 → 任何存量下都给本房矿点补 keeper
    const ctx2 = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx2);
    const S2 = ctx2.StationSources;
    S2.getHarvesterBodyConfig = () => ["move"];
    const spawned = [];
    ctx2.StationHive.trySpawn = (room, name, body, role) => { spawned.push(role); return "k"; };
    ctx2.Memory.rooms.W33N55 = {
        stationSources: { s1: { id: "s1", roomName: "W33N55", x: 10, y: 10, spawnTime: 0, creeps: [] } },
    };
    const home = {
        name: "W33N55",
        memory: {},
        storage: { store: { energy: 500000 } },
        find: () => [],
        creeps: () => [{}],
        spawnFailure: false,
        energyAvailable: 12900,
        getEnergyCapacityAvailable: () => 12900,
        level: 8,
    };
    ctx2.Game.rooms.W33N55 = home;
    S2.trySpawnOuterHarKeeper("W33N55", home);
    assert.equal(spawned.length, 1, "storage 50 万（原节流条件）→ 照样补 keeper（永不暂停）");
    home.storage.store.energy = 1000;
    S2.trySpawnOuterHarKeeper("W33N55", home);
    assert.equal(spawned.length, 2, "storage 1000 → 继续照常补员");
}

// ────── 10) 外矿补员闸门不能自锁：车全没了 + 外矿有货 = 必须放行 ──────
//
// outerMineStarvesSpawnRoom 的输入（主房能量）恰好是外矿搬运爬的产出，所以一旦
// 车队归零就成环：车没了 → 货回不来 → 主房穷 → 闸门恒真 → 永远不出车。
// 2026-10-04 与 2026-10-07 两次实测都是这个形状。
{
    function gateScene({ storageEnergy, terminalEnergy, containerEnergies, fleet, hiveEnergy }) {
        const ctx = makeContext();
        vm.runInNewContext(read("station_sources.js"), ctx);
        const containers = {};
        const stationSources = {};
        containerEnergies.forEach((amount, i) => {
            const id = "cont" + i;
            containers[id] = { id: id, store: makeStore({ energy: amount }, 2000) };
            const path = [{ roomName: "W34N55", x: 5, y: 5 },
                          { roomName: "W33N55", x: 1, y: 23 },
                          { roomName: "W33N55", x: 21, y: 33 }];
            stationSources["s" + i] = {
                id: "s" + i, roomName: "W34N55", x: 3, y: 17, container: id,
                roadPathStr: encodePath(path), roadPathTick: 99999,
            };
        });
        ctx.Memory.rooms = { W34N55: { stationSources: stationSources }, W33N55: { stationSources: {} } };
        const spawnRoom = {
            name: "W33N55", my: true, level: 8,
            memory: ctx.Memory.rooms.W33N55,
            storage: { id: "st", store: makeStore({ energy: storageEnergy }, 1000000),
                       pos: { x: 21, y: 34, roomName: "W33N55" } },
            terminal: { id: "tm", store: makeStore({ energy: terminalEnergy }, 300000),
                        pos: { x: 22, y: 35, roomName: "W33N55" } },
            energyCapacityAvailable: 12900,
            getEnergyAvailable: () => (hiveEnergy === undefined ? 12900 : hiveEnergy),
            energyAvailable: hiveEnergy === undefined ? 12900 : hiveEnergy,
            spawnFailure: false,
            find: () => [],
            lookForAt: () => [],
            creeps: (role) => (role === "outerHarvestEnergyCarrier" ? fleet : []),
        };
        for (const key in containers) { /* 容器不需要挂在房间里 */ }
        ctx.Game.rooms = { W33N55: spawnRoom };
        ctx.Game.getObjectById = id => containers[id] || null;
        return { S: ctx.StationSources, spawnRoom: spawnRoom };
    }

    // 线上现场：storage 4242 / terminal 48350，外矿三容器 2000/2000 全满，一只车都没有
    const live = gateScene({ storageEnergy: 4242, terminalEnergy: 48350,
                             containerEnergies: [2000, 2000, 2000], fleet: [] });
    assert.equal(live.S.outerMineEnergyWaiting(live.spawnRoom), 6000, "外矿存货 = 三个容器之和");
    // 2026-10-27：配额的分母从「造车价 2500」改成「一趟运力 1650」—— 前者是**成本**、
    // 不是运力，会把 4000 存货算成 1 只车（实际要 2~4 只才清得完）。
    assert.equal(live.S.outerCarrierBacklogQuota(live.spawnRoom), 3,
        "6000 存货 / 一趟 1650 = 该有 3 只");
    assert.equal(live.S.outerMineStarvesSpawnRoom(live.spawnRoom, true), true,
        "按主房口径仍然算穷（storage + terminal 超额 只有 22592 < 3 万）");
    // 这就是补员闸的最终判据：闸门判真 && 车队 >= 配额 才挡
    const blocked = live.S.outerMineStarvesSpawnRoom(live.spawnRoom, true)
        && live.spawnRoom.creeps("outerHarvestEnergyCarrier", false).length
            >= live.S.outerCarrierBacklogQuota(live.spawnRoom);
    assert.equal(blocked, false, "车队 0 < 配额 3 → 必须放行补员（旧代码在这里死锁）");

    // 负对照 ①：外矿真的没货 → 配额 0 → 闸门照旧挡住，不许凭空出车
    const empty = gateScene({ storageEnergy: 4242, terminalEnergy: 48350,
                              containerEnergies: [0, 0, 0], fleet: [] });
    assert.equal(empty.S.outerCarrierBacklogQuota(empty.spawnRoom), 0, "没货 → 配额 0");
    assert.equal(empty.S.outerMineStarvesSpawnRoom(empty.spawnRoom, true)
        && empty.spawnRoom.creeps("outerHarvestEnergyCarrier", false).length
            >= empty.S.outerCarrierBacklogQuota(empty.spawnRoom), true,
        "没货就老老实实被闸门挡住");

    // 负对照 ②：车队已经到配额 → 不再多出，豁免不会把闸门永久架空
    // （配额按「一趟运力 1650」算，6000 存货 ⇒ 3 只）
    const stocked = gateScene({ storageEnergy: 4242, terminalEnergy: 48350,
                                containerEnergies: [2000, 2000, 2000], fleet: [{}, {}, {}] });
    assert.equal(stocked.S.outerMineStarvesSpawnRoom(stocked.spawnRoom, true)
        && stocked.spawnRoom.creeps("outerHarvestEnergyCarrier", false).length
            >= stocked.S.outerCarrierBacklogQuota(stocked.spawnRoom), true,
        "车队 3 ≥ 配额 3 → 不再补员");

    // 负对照 ③：主房能量足 → 闸门本来就假，跟豁免无关
    const rich = gateScene({ storageEnergy: 60000, terminalEnergy: 0,
                             containerEnergies: [0, 0, 0], fleet: [] });
    assert.equal(rich.S.outerMineStarvesSpawnRoom(rich.spawnRoom, true), false,
        "storage 6 万 → 不穷");

    // ⑤ **出爬造成的 hive 缺口不该把主房判穷**（2026-10-10 现场）。
    //    原来 disposable = disposableEnergy - (capacity - available)，而 hive 缺口
    //    是瞬时值（12900 容量下动辄几千），keeper 阈值才 2 万 —— 闸门跟着出爬节奏
    //    反复开合，外矿 keeper（主房的能量来源）一关就没收入，房间更穷、闸门更死。
    //    实测 W33N55：storage 17166 / terminal 24212 / hive 7580，disposable 从
    //    21378 被减到 16058 < 20000 ⇒ 判穷 ⇒ W34N55 三个容器全满却没有一只矿工。
    const hiveGap = gateScene({ storageEnergy: 17166, terminalEnergy: 24212,
                                containerEnergies: [2000, 2000, 2000], fleet: [],
                                hiveEnergy: 7580 });
    assert.equal(hiveGap.S.outerMineStarvesSpawnRoom(hiveGap.spawnRoom, false), false,
        "hive 缺口不能把主房判穷（否则外矿矿工永远派不出去）");
    // 但主房真的没能量时仍然要判穷（不能把闸门废掉）
    const reallyPoor = gateScene({ storageEnergy: 1000, terminalEnergy: 0,
                                  containerEnergies: [0, 0, 0], fleet: [],
                                  hiveEnergy: 0 });
    assert.equal(reallyPoor.S.outerMineStarvesSpawnRoom(reallyPoor.spawnRoom, false), true,
        "storage 1000 才是真穷");

    // reserve 口径：市场储备不能比闸门阈值本身还大，否则 terminal 整份作废
    const fromTerminal = gateScene({ storageEnergy: 0, terminalEnergy: 60000,
                                     containerEnergies: [0, 0, 0], fleet: [] });
    assert.equal(fromTerminal.S.outerMineStarvesSpawnRoom(fromTerminal.spawnRoom, true), false,
        "terminal 6 万 - 储备 3 万 = 3 万可支配 → 不该判穷（旧口径 reserve 5 万只剩 1 万，误判穷）");
}

// ────── 11) 存货配额必须**按矿房**算，不能拿全局数比全局车数 ──────
//
// 一辆搬运爬只跑一条矿点路线。用全局配额比全局车数，会把「A 房挤了 5 只、
// B 房一只没有」判成「够了」，B 房就永远没人去清。
// 2026-10-08 实测：W34N55 3070/5 只，W35N55 6000 容器 + 7105 地面/2 只，
// 全局配额 floor(3070/2500)=1，被全局挡住。
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;

    const containers = {};
    const mkRoom = (roomName, amounts) => {
        const stations = {};
        amounts.forEach((amount, i) => {
            const id = roomName + "c" + i;
            containers[id] = { id: id, store: makeStore({ energy: amount }, 2000) };
            stations["s" + i] = {
                id: "s" + i, roomName: roomName, x: 5, y: 5, container: id,
                roadPathStr: encodePath([{ roomName: roomName, x: 5, y: 5 },
                                         { roomName: "W33N55", x: 1, y: 23 }]),
                roadPathTick: 99999,
            };
        });
        return { stationSources: stations };
    };
    ctx.Memory.rooms = {
        W34N55: mkRoom("W34N55", [1700, 1370, 0]),      // 3070
        W35N55: mkRoom("W35N55", [2000, 2000, 2000]),   // 6000
        W33N55: { stationSources: {} },
    };
    ctx.Game.rooms = { W33N55: { name: "W33N55" } };
    ctx.Game.getObjectById = id => containers[id] || null;
    const spawnRoom = { name: "W33N55", my: true };

    assert.equal(S.outerMineEnergyWaiting(spawnRoom, "W34N55"), 3070, "按房取 W34N55 的存货");
    assert.equal(S.outerMineEnergyWaiting(spawnRoom, "W35N55"), 6000, "按房取 W35N55 的存货");
    assert.equal(S.outerMineEnergyWaiting(spawnRoom), 9070, "不传房名 = 全部外矿房之和");
    assert.equal(S.outerCarrierBacklogQuota(spawnRoom, "W34N55"), 1, "W34N55 只喂得起 1 只");
    // 2026-10-27：分母从「造车价 2500」改成「一趟运力 1650」—— 6000/1650 = 3 只
    assert.equal(S.outerCarrierBacklogQuota(spawnRoom, "W35N55"), 3, "W35N55 喂得起 3 只");

    // 关键：全局车数（这里模拟 5 只）已经超过全局配额，但 W35N55 只有 1 只
    // → 对 W35N55 必须仍然放行。
    const globalFleet = 5;
    const onW35 = 1;
    assert.ok(globalFleet >= S.outerCarrierBacklogQuota(spawnRoom),
        "全局判据会误判成「够了」");
    assert.ok(onW35 < S.outerCarrierBacklogQuota(spawnRoom, "W35N55"),
        "按房判据才看得出 W35N55 还缺车 → 必须放行");
}

// ────── 12) 存货配额必须再细到**矿点**：一个矿点被塞满，另一个不能替它挡补员 ──
//
// 一个外矿房常有 2 个矿点，而一辆车只服务一个矿点。房间口径的配额把两边的货
// 加起来、车辆也按房名数，于是「A 矿点 2000 满 + 地面在涨、0 只车」会被
// 「B 矿点有 2 只车」判成够了 —— 2026-11-01 实测 W26N59（出兵房 W26N58）：
// `__outerWhy=starves+quota2>=2`，(27,29) 容器 2000/2000 + (28,30) 地面 2,249
// 且 +2.3/tick 在涨、0 只车；(29,4) 容器 0~16、2 只车围着它转。
{
    const ctx = makeContext();
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;

    const FULL_ID = "5bbcab769099fc012e6338f1";     // (29,4) 的源（空容器）
    const STARVED_ID = "5bbcab769099fc012e6338f2";  // (27,29) 的源（容器满 + 地面在涨）
    const containers = {
        // 容器在 (29,5)，跟源 (29,4) 相邻
        cont_full: { id: "cont_full", pos: { x: 29, y: 5 }, store: makeStore({ energy: 10 }, 2000) },
        // 容器在 (28,30)，跟源 (27,29) 相邻；keeper 就站在容器格上，溢出也掉在同一格
        cont_starved: { id: "cont_starved", pos: { x: 28, y: 30 }, store: makeStore({ energy: 2000 }, 2000) },
    };
    ctx.Memory.rooms = {
        W26N59: {
            stationSources: {
                [FULL_ID]: { id: FULL_ID, roomName: "W26N59", x: 29, y: 4,
                             container: "cont_full", roadPathStr: encodePath(
                                 [{ roomName: "W26N59", x: 29, y: 5 }, { roomName: "W26N58", x: 1, y: 23 }]) },
                [STARVED_ID]: { id: STARVED_ID, roomName: "W26N59", x: 27, y: 29,
                                container: "cont_starved", roadPathStr: encodePath(
                                    [{ roomName: "W26N59", x: 28, y: 30 }, { roomName: "W26N58", x: 1, y: 23 }]) },
            },
        },
        W26N58: { stationSources: {} },
    };
    // 地面掉落：容器格上有 1,200（溢出），另有一堆在别处 (10,10)=1,500（归属不了矿点）
    const drops = { "28,30": 1200, "10,10": 1500 };
    ctx.Game.rooms = {
        W26N59: {
            name: "W26N59",
            // 房间口径的掉落扫描（`outerMineEnergyWaiting` 兜底那一支）
            find: () => [{ amount: 1200, resourceType: "energy" }],
            lookForAtArea: (type, top, left) => {
                const amount = drops[left + "," + top];
                return amount ? [{ resource: { resourceType: "energy", amount: amount } }] : [];
            },
        },
    };
    ctx.Game.getObjectById = id => containers[id] || null;
    const spawnRoom = { name: "W26N58", my: true };

    // ① 单矿点存货：容器 + **容器那一格**的溢出（keeper 采满后掉在脚下）
    const memStarved = ctx.Memory.rooms.W26N59.stationSources[STARVED_ID];
    const memFull = ctx.Memory.rooms.W26N59.stationSources[FULL_ID];
    const waitingStarved = S.outerMineWaitingByMine(spawnRoom, "W26N59", memStarved);
    assert.equal(waitingStarved, 3200, "满容器 2000 + 容器格地面 1200 = 3200");
    // ② 负对照：别处那堆 1,500 不能被算进这个矿点（否则又是新的偏差）
    assert.notEqual(waitingStarved, 4700, "全房掉落不能摊到矿点头上（会重复计数）");
    assert.equal(S.outerMineWaitingByMine(spawnRoom, "W26N59", memFull), 10, "另一个矿点只有 10");

    // ③ 按矿点算配额：有货的 1 只，没货的 0 只
    //    分母走实现本体（`outerCarrierTripCapacity`）：这个 spawnRoom 桩没有容量
    //    ⇒ 退回普通满编口径 1650。
    assert.equal(S.outerCarrierTripCapacity(spawnRoom), 1650, "容量未知时退回普通满编口径");
    const trip = S.outerCarrierTripCapacity(spawnRoom);
    const quotaStarved = Math.floor(waitingStarved / trip);
    const quotaFull = Math.floor(S.outerMineWaitingByMine(spawnRoom, "W26N59", memFull) / trip);
    assert.equal(quotaStarved, 1, "3200/1650 → 该有 1 只");
    assert.equal(quotaFull, 0, "没货 → 0 只");

    // ④ 复现现场：2 只车**都**跑 (29,4)，(27,29) 一只没有
    const carriers = [
        { headTask: () => ({ roomName: "W26N59", id: FULL_ID }) },
        { headTask: () => ({ roomName: "W26N59", id: FULL_ID }) },
    ];
    const countMine = (id) => carriers.filter(c => {
        const t = c.headTask && c.headTask();
        return t && t.roomName == "W26N59" && t.id == id;
    }).length;
    // 旧口径（房间级）：2 只 >= 配额 → 直接把 (27,29) 挡死
    const roomQuota = Math.floor(S.outerMineEnergyWaiting(spawnRoom, "W26N59") / 1650);
    assert.ok(carriers.length >= roomQuota, "旧口径把满容器矿点判成够了（这就是要修的 bug）");
    // 新口径（矿点级）：满的那个放行，空的照旧挡住
    assert.ok(countMine(STARVED_ID) < quotaStarved, "容器满的那个矿点必须放行补员");
    assert.ok(countMine(FULL_ID) >= quotaFull, "没货的那个矿点不许再出车");

    // ⑤ 总量上限几乎不变（Σ floor(w_i/1650) ≤ floor(Σw/1650) + 矿点数-1）
    assert.ok(quotaStarved + quotaFull <= roomQuota + 1, "按矿点拆开不会让总编制失控");
}

// ── Defense body mobility / affordability regressions ──
{
    const ctx = makeContext({
        BOOST_RES: { damage: { 2: "XGHO2" }, heal: { 2: "XLHO2" }, rangedAttack: { 2: "XKHO2" } },
    });
    vm.runInNewContext(read("station_sources.js"), ctx);
    const S = ctx.StationSources;
    const count = (body, part) => body.filter(p => p === part).length;
    const assertMobileCapped = (body, capacity, label) => {
        assert.ok(body && body.length > 0 && body.length <= 50, label + ": body must fit the 50-part limit");
        const moves = count(body, CONSTANTS.MOVE);
        assert.ok(moves >= body.length - moves, label + ": MOVE must be at least the combined count of all other parts");
        const cost = body.reduce((sum, part) => sum + CONSTANTS.BODYPART_COST[part], 0);
        assert.ok(cost <= capacity, label + ": body cost " + cost + " exceeds capacity " + capacity);
    };

    // Legacy boosted Invader squad: 50 parts, with sufficient MOVE for every part type.
    const boosted = type => ({ type, hits: 100, boost: "X" });
    const squadRoom = {
        getHostileCreeps: () => [
            { owner: { username: "Invader" }, body: [boosted("ranged_attack")], possibleDamage: () => 100, possibleHealDamage: () => 0 },
            { owner: { username: "Invader" }, body: [boosted("ranged_attack")], possibleDamage: () => 100, possibleHealDamage: () => 0 },
        ],
        getHostileStructures: () => [],
        find: () => [],
    };
    const squad = S.getOuterHarDefenseBodyConfig(true, squadRoom);
    assert.deepEqual({
        tough: count(squad.body, CONSTANTS.TOUGH), ranged: count(squad.body, CONSTANTS.RANGED_ATTACK),
        heal: count(squad.body, CONSTANTS.HEAL), move: count(squad.body, CONSTANTS.MOVE),
    }, { tough: 2, ranged: 17, heal: 6, move: 25 }, "legacy boosted squad is 2T/17RA/6H/25M");
    assertMobileCapped(squad.body, 10000, "legacy boosted squad");

    // Large visible threat creates a dynamic body. Low-energy fitting must reduce
    // combat parts too instead of fixing affordability by cutting only MOVE.
    const dynamicRoom = {
        getHostileCreeps: () => [{ owner: { username: "Source Keeper" },
            possibleDamage: () => 3000, possibleHealDamage: () => 0 }],
        find: () => [],
    };
    ctx.WarDamageCal = { possibleBreakDamage: () => 0 };
    const dynamic = S.getOuterHarDefenseBodyConfig(false, dynamicRoom);
    assert.ok(dynamic.body.length <= 50, "dynamically calculated body must cap at 50 parts");
    assertMobileCapped(dynamic.body, 10000, "legacy dynamic body");
    const fitted = S.fitOuterDefenseBody(dynamic, 800);
    assert.ok(fitted, "minimum mobile dynamic body must fit an 800-energy capacity");
    assertMobileCapped(fitted.body, 800, "fitted dynamic body");
    assert.ok(count(fitted.body, CONSTANTS.ATTACK) < count(dynamic.body, CONSTANTS.ATTACK),
        "low-energy fit must reduce combat output too, not only MOVE");

    const rangedCfg = { kind: "rangedKiter", body: ["heal", "heal", "heal", "move", "move", "move", "move", "move", "ranged_attack", "ranged_attack"], boostRes: {} };
    const rangedFit = S.fitOuterDefenseBody(rangedCfg, 800);
    assert.ok(rangedFit, "ranged fallback must fit its known 800-energy minimum");
    assertMobileCapped(rangedFit.body, 800, "capped ranged fallback");
    assert.equal(rangedFit.body.filter(p => p === CONSTANTS.RANGED_ATTACK).length, 1);
    assert.equal(rangedFit.body.filter(p => p === CONSTANTS.HEAL).length, 2);
    assert.equal(rangedFit.body.filter(p => p === CONSTANTS.MOVE).length, 3);
    assert.equal(S.fitOuterDefenseBody(rangedCfg, 499), null,
        "a ranged body below its minimum affordable mobile composition must not spawn");
    assert.equal(S.fitOuterDefenseBody({ body: ["move", "attack", "heal", "move"] }, 429), null,
        "melee minimum is 1A/1H/2M (430 energy); do not return an unfundable body");

    // Real no-vision spawn path: a RCL4 room gets a payable fallback, not an
    // unaffordable full-size Source Keeper template.
    const targetName = "W36N55";
    ctx.Memory.rooms[targetName] = { stationSources: { s1: { id: "s1", roomName: targetName, x: 10, y: 10 } } };
    const spawnRoom = { name: "W33N55", my: true, energyCapacityAvailable: 1300, memory: {} };
    const spawned = [];
    ctx.StationHive.trySpawn = (_room, _name, body, role) => { spawned.push({ body, role }); return "def1"; };
    S.trySpawnOuterDefenser(targetName, spawnRoom, true);
    assert.equal(spawned.length, 1, "low-capacity room should still dispatch a fallback defender");
    assert.equal(spawned[0].role, "outerHarvestDefenser");
    assertMobileCapped(spawned[0].body, 1300, "spawn fallback");
    assert.ok(count(spawned[0].body, CONSTANTS.ATTACK) < 22,
        "low-energy spawn fallback must reduce ATTACK too, rather than keep an unaffordable template");

    ctx.Game.time = 101;
    ctx.taskDispatchThrottle = true;
    let steps = 0;
    const mover = {fatigue:0,memory:{role:"outerHarvestDefenser"},moveTo(){steps++;}};
    S.defenseStep(mover, {}, 1);
    assert.equal(steps,1,"an unfatigued defender also moves on odd ticks");
    mover.fatigue = 2;
    S.defenseStep(mover, {}, 1);
    assert.equal(steps,1,"fatigue still suppresses a move");
    mover.fatigue = 0;
    mover.memory.role = "harvestEnergyKeeper";
    S.defenseStep(mover, {}, 1);
    assert.equal(steps,1,"the shared worker retreat still uses the original throttle");

    vm.runInNewContext(read("strategy_outerInvaderPlan.js"),ctx);
    const fullMelee=Array(11).fill(CONSTANTS.MOVE).concat(Array(10).fill(CONSTANTS.ATTACK),CONSTANTS.HEAL);
    const matchup=[{hits:1000,attack:60,ranged:20,heal:0,toughness:0.7,extraArmor:86}];
    const fast=S.fitOuterDefenseBody({body:fullMelee},1600,()=>matchup);
    const budget=S.fitOuterDefenseBody({body:fullMelee},1350,()=>matchup);
    assert.equal(fast.meleeBudget,undefined,"full room capacity fits the undowngraded defender");
    assert.equal(count(budget.body,CONSTANTS.MOVE),6);
    assert.equal(count(budget.body,CONSTANTS.ATTACK),10);
    assert.equal(count(budget.body,CONSTANTS.HEAL),1);
    const unseen=S.fitOuterDefenseBody({body:fullMelee},1350);
    assert.equal(unseen.meleeBudget,undefined,"unknown enemies never authorize the slow body");
    assertMobileCapped(unseen.body,1350,"unseen budget fallback");
}

console.log("outer hauler body / defence gate checks passed");
