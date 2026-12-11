// 强化卡死修复（用户 2026-12-12 "强化就有问题…防止卡住"）：
// 房间内（已登记 lab / storage / terminal / 在途 carrier）根本没有某种化合物时，
// boostCreepBodyPart 不能干等 200 tick 才超时 —— 整队会原地罚站。
// 训练服实测：work 单位需要 XZH2O（dismantle T3），四个房都没这种货，
// 每波小队都要白等 200 tick。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "modules", "station_lab.js"), "utf8")
    .replace(/\r\n/g, "\n");

const OK = 0, ERR_TIRED = -6, ERR_NOT_IN_RANGE = -9;

// 宿主 realm 的数组来自测试桩的 _.keys()，VM realm 的数组来自模块字面量，两边都要补
for (const [name, fn] of Object.entries({
    head: function () { return this.length ? this[0] : undefined; },
    contains: function (v) { return this.indexOf(v) >= 0; },
})) {
    if (!Array.prototype[name]) {
        Object.defineProperty(Array.prototype, name, { value: fn, enumerable: false, configurable: true, writable: true });
    }
}

// 只要键名长度顺序对，BOOST_RES[action] 的三级下标就是 0/1/2
const BOOSTS = {
    UH: { UH: { attack: 2 } }, UH2O: { UH2O: { attack: 3 } }, XUH2O: { XUH2O: { attack: 4 } },
    KH: { KH: { capacity: 2 } }, KH2O: { KH2O: { capacity: 3 } }, XKH2O: { XKH2O: { capacity: 4 } },
    LO: { LO: { heal: 2 } }, LHO2: { LHO2: { heal: 3 } }, XLHO2: { XLHO2: { heal: 4 } },
    KO: { KO: { rangedAttack: 2 } }, KHO2: { KHO2: { rangedAttack: 3 } }, XKHO2: { XKHO2: { rangedAttack: 4 } },
    ZH: { ZH: { dismantle: 2 } }, ZH2O: { ZH2O: { dismantle: 3 } }, XZH2O: { XZH2O: { dismantle: 4 } },
    ZO: { ZO: { fatigue: 2 } }, ZHO2: { ZHO2: { fatigue: 3 } }, XZHO2: { XZHO2: { fatigue: 4 } },
    GO: { GO: { damage: 2 } }, GHO2: { GHO2: { damage: 3 } }, XGHO2: { XGHO2: { damage: 4 } },
};

function load() {
    const calls = { boost: 0, boostParts: 0, pop: 0, exec: 0, move: 0 };
    const labs = {};
    const ctx = {
        console: { log() {} },
        Creep: function () {},
        RoomPosition: function () {},
        _: {
            keys: x => Object.keys(x || {}),
            values: x => Object.values(x || {}),
        },
        REACTIONS: {},
        BOOSTS,
        OK, ERR_TIRED, ERR_NOT_IN_RANGE,
        MOVE: "move", TOUGH: "tough", HEAL: "heal", RANGED_ATTACK: "ranged_attack",
        ATTACK: "attack", WORK: "work", CARRY: "carry",
        RESOURCE_ENERGY: "energy",
        STRUCTURE_LAB: "lab", STRUCTURE_CONTAINER: "container",
        FIND_STRUCTURES: "structures",
        LAB_BOOST_MINERAL: 30, LAB_BOOST_ENERGY: 20, LAB_REACTION_AMOUNT: 5,
        Game: { time: 100000, shard: { name: "shard2" }, getObjectById: id => labs[id] || null },
        Memory: {},
    };
    ctx.global = ctx;
    vm.runInNewContext(`
Array.prototype.head = function () { return this.length ? this[0] : undefined; };
Array.prototype.contains = function (v) { return this.indexOf(v) >= 0; };
` + src, ctx, { filename: "station_lab.js" });
    return { calls, labs, ctx };
}

/**
 * @param {object} o {labStore, storageStore, terminalStore, carry, registerLab, data}
 */
function makeCreep(o) {
    const task = {
        taskName: "boostCreepBodyPart",
        data: o.data || { XZH2O: 1020 },
        boostStart: 100000,
        boostExpire: 200000,
    };
    const lab = {
        id: "lab1",
        store: Object.assign({ energy: 2000 }, o.labStore || {}),
        getLabReactionCnt() { return 0; },
        boostCreep(creep, parts) { boostState.calls.boost++; boostState.calls.boostParts = parts; return OK; },
    };
    const room = {
        name: "W8N5",
        memory: { stationLab: { boostLabMap: o.registerLab === false ? {} : { XZH2O: ["lab1"] } } },
        storage: { store: Object.assign({}, o.storageStore || {}) },
        terminal: o.terminalStore ? { store: Object.assign({}, o.terminalStore) } : undefined,
        _boost_res_carry: o.carry,
    };
    const creep = {
        spawning: false,
        memory: {},
        room,
        lastTask: () => task,
        say() {},
        moveTo() { boostState.calls.move++; },
        popTask() { boostState.calls.pop++; return { execLastTask() { boostState.calls.exec++; } }; },
    };
    return { creep, task, lab, room };
}

let boostState;

{
    // ① 房间内没有任何 XZH2O（lab=0，storage/terminal/carry 也 0）⇒ 立即跳过并结束任务
    const { calls, labs, ctx } = load();
    boostState = { calls };
    labs.lab1 = makeCreep({ labStore: { XZH2O: 0 } }).lab;
    const { creep, task } = makeCreep({ labStore: { XZH2O: 0 } });
    ctx.Creep.prototype.boostCreepBodyPart.call(creep);
    assert.deepEqual(Object.keys(task.data), [], "等不到的化合物必须从任务里删掉");
    assert.equal(calls.pop, 1, "删空后立刻 pop 任务，不许罚站");
    assert.equal(calls.boost, 0, "没有货不许调用 boostCreep");
    assert.equal(creep.memory.isBoost, false);
    assert.equal(creep.memory.boostDoneTime, 100000);
}

{
    // ② terminal 里有货 ⇒ 不能跳过，等 carrier 填进 lab（本 tick 不 pop）
    const { calls, labs, ctx } = load();
    boostState = { calls };
    labs.lab1 = makeCreep({ labStore: { XZH2O: 0 } }).lab;
    const { creep, task } = makeCreep({ labStore: { XZH2O: 0 }, terminalStore: { XZH2O: 30000 } });
    ctx.Creep.prototype.boostCreepBodyPart.call(creep);
    assert.equal(task.data.XZH2O, 1020, "有补给时保留需求等待填充");
    assert.equal(calls.pop, 0);
    assert.equal(calls.boost, 0);
}

{
    // ③ lab 有 600（20 个部件）⇒ 先强化 20 个，剩余继续等
    const { calls, labs, ctx } = load();
    boostState = { calls };
    labs.lab1 = makeCreep({ labStore: { XZH2O: 600 } }).lab;
    const { creep, task } = makeCreep({ labStore: { XZH2O: 600 } });
    ctx.Creep.prototype.boostCreepBodyPart.call(creep);
    assert.equal(calls.boost, 1);
    assert.equal(calls.boostParts, 20, "按库存 600/30 强化 20 个部件");
    assert.equal(task.data.XZH2O, 420, "剩余需求 420");
    assert.equal(calls.pop, 0);
}

{
    // ④ 未登记 lab 但 storage 有货 ⇒ 等注册/填充，不跳过
    const { calls, labs, ctx } = load();
    boostState = { calls };
    labs.lab1 = makeCreep({ labStore: { XZH2O: 0 } }).lab;
    const { creep, task } = makeCreep({ labStore: { XZH2O: 0 }, storageStore: { XZH2O: 10000 }, registerLab: false });
    ctx.Creep.prototype.boostCreepBodyPart.call(creep);
    assert.equal(task.data.XZH2O, 1020);
    assert.equal(calls.pop, 0);
}

console.log("boost-supply-skip: passed");
