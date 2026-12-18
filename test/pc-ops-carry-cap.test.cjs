/**
 * 用户 2026-12-18：P0 为什么不产 ops、为什么一直拿满、多余的存起来、随身的够用就行。
 *
 * 旧行为死锁（线上 P0：store.ops=1900、容量 1900、GENERATE_OPS cooldown=0、不动）：
 *   ① manager_creeps.powerCreepsGenerateOps 只看 freeCap → 把 PC 灌到容量满
 *      （P0 容量 1900 == 旧 OPS_MAX_CARRY_CNT 1900 → freeCap=0 停发）；
 *   ② needGenerateOps `< 1900` 满格后永假；
 *   ③ needSaveOps 写成严格 `> 1900`，物理上永远不能成立 → 多余的从不存回 storage。
 *
 * 新行为：随身上限 400（最大单次施法 200 的 2 倍，覆盖 OP_POWER 的 store>=400 门槛），
 * 到上限就停发；needSaveOps 用 `>=` 触发 saveRoomOps 把 store-200 存回 storage，
 * 留下 200 底后继续生产 —— 200↔400 循环，多余持续入库。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = name => fs.readFileSync(path.join(root, name), "utf8").replace(/\r\n/g, "\n");
const prototypeSource = read("modules/prototype_powerCreep.js");
const managerSource = read("modules/manager_creeps.js");
const taskSource = read("modules/utils_task.js");

// ── 源码负对照：旧的死锁写法必须不复存在 ────────────────────────────────────
{
    assert.ok(/global\.OPS_MAX_CARRY_CNT = 400/.test(prototypeSource), "随身上限改为 400（够用）");
    assert.ok(!/> OPS_MAX_CARRY_CNT/.test(prototypeSource), "needSaveOps 不再用永远为假的严格 > 上限");
    assert.ok(/>= OPS_MAX_CARRY_CNT/.test(prototypeSource), "needSaveOps 用 >= 上限触发上缴");
    assert.ok(/storeOps < OPS_MAX_CARRY_CNT/.test(managerSource),
        "manager_creeps 灌 ops 必须受 OPS_MAX_CARRY_CNT 约束");
    assert.ok(!/if\(freeCap>=opsCnt\)\{/.test(managerSource.replace(/\s+/g, "")),
        "不再只凭 freeCap 灌到容量满");
}

function makeSandbox() {
    const ctx = {
        Creep: function () {},
        PowerCreep: function () {},
        _: { keys: Object.keys },
        Game: { time: 1000, shard: { name: "shard2" }, powerCreeps: {} },
        Memory: {},
        LOCAL_SHARD_NAME: "shard2",
        MIN_CPU: false,
        PWR_GENERATE_OPS: 1,
        PWR_OPERATE_FACTORY: 19,
        RESOURCE_OPS: "ops",
        POWER_INFO: { 1: { effect: [1, 2, 4, 6, 8], ops: 1 } },
        OK: 0,
        ERR_NOT_IN_RANGE: -9,
        ERR_BUSY: -4,
        STRUCTURE_POWER_SPAWN: "powerSpawn",
        Date: { now: () => 1000 },
        Logger: { log() {} },
        HelperError: { catchError: fn => fn() },
        ManagerFlags: { getFlagsByPrefix: () => [] },
        StationDefense: { nukeEvacActive: () => false },
    };
    ctx.global = ctx;
    ctx.Creep.prototype.addTask = function (tasks) {
        const list = Array.isArray(tasks) ? tasks : [tasks];
        this.memory.tasks.push(...list);
        return this;
    };
    ctx.PowerCreep.prototype.addTask = function (tasks) {
        this.added = (this.added || []).concat(tasks);
        return this;
    };
    vm.createContext(ctx);
    // 与 main_mount.js 的真实加载顺序一致：utils_task → prototype_powerCreep → manager_creeps
    vm.runInContext(`(()=>{${taskSource}\n})();`, ctx, { filename: "utils_task.js" });
    vm.runInContext(`(()=>{${prototypeSource}\n})();`, ctx, { filename: "prototype_powerCreep.js" });
    return ctx;
}

const ctx = makeSandbox();
assert.equal(ctx.OPS_MAX_CARRY_CNT, 400);
assert.equal(ctx.OPS_MIN_CARRY_CNT, 200);
assert.ok(ctx.OPS_MAX_CARRY_CNT < 1900, "上限必须严格小于 P0 的 store 容量 1900");

function makePc(storeOps, capacity = 1900) {
    const room = {
        name: "E58S26", my: true,
        storage: {
            id: "storage", pos: { roomName: "E58S26", x: 1, y: 1 },
            store: { ops: 0, getFreeCapacity: () => 1e6 },
        },
    };
    const pc = Object.create(ctx.PowerCreep.prototype);
    Object.assign(pc, {
        name: "P0",
        powers: { [ctx.PWR_GENERATE_OPS]: { level: 4, cooldown: 0 } },
        store: { ops: storeOps, getFreeCapacity: () => capacity - storeOps },
        mainRoom: () => room,
    });
    return { pc, room };
}

// ── 1. 到 400「够用」就停发 ──────────────────────────────────────────────────
{
    assert.equal(makePc(399).pc.needGenerateOps(), true, "低于 400 继续产");
    assert.equal(makePc(400).pc.needGenerateOps(), false, "到 400 停发（够用就行）");
    assert.equal(makePc(1900).pc.needGenerateOps(), false, "线上满格 P0 不再空转");
}

// ── 2. needSaveOps：恰好 400 就上缴（旧 `> 1900` 在满格 1900 时永远为假）────────
{
    assert.equal(makePc(400).pc.needSaveOps(), true, "恰好到上限即触发存 ops");
    assert.equal(makePc(399).pc.needSaveOps(), false, "未到上限不存");
    assert.equal(makePc(1900).pc.needSaveOps(), true, "线上 P0（1900）必须解除死锁");
    const { pc, room } = makePc(400);
    room.storage.store.ops = 100001;
    room.storage.store.getFreeCapacity = () => 0;
    assert.ok(!pc.needSaveOps(), "storage 已满/已足量时不硬塞");
}

// ── 3. saveRoomOps：把超出 200 底的部分存回 storage ─────────────────────────
{
    const stuck = makePc(1900);
    stuck.pc.saveRoomOps();
    assert.equal(stuck.pc.added.length, 1);
    const t = stuck.pc.added[0];
    assert.equal(t.taskName, "fillRes");
    assert.equal(t.id, "storage");
    assert.equal(t.resType, "ops");
    assert.equal(t.resCount, 1700, "首次解套：1900 留 200 → 1700 存回 storage");

    const cycle = makePc(400);
    cycle.pc.saveRoomOps();
    assert.equal(cycle.pc.added[0].resCount, 200, "稳态循环：400 留 200 → 存 200");

    const low = makePc(200);
    low.pc.saveRoomOps();
    assert.equal((low.pc.added || []).length, 0, "200 底以下不存");
}

// ── 4. manager_creeps init 每 tick 的 GENERATE_OPS 也必须受同一上限约束 ───────
{
    vm.runInContext(`(()=>{${managerSource}\n})();`, ctx, { filename: "manager_creeps.js" });
    const { ManagerCreeps } = ctx;
    function run(storeOps) {
        let casts = 0;
        const pc = {
            powers: { [ctx.PWR_GENERATE_OPS]: { level: 4, cooldown: 0 } },
            store: { ops: storeOps, getFreeCapacity: () => 1900 - storeOps },
            usePower: p => { casts++; return 0; },
        };
        ManagerCreeps.getAllAlivePowerCreeps = () => [pc];
        ManagerCreeps.powerCreepsGenerateOps();
        return casts;
    }
    assert.equal(run(399), 1, "低于上限正常产（level4 +8 ops/次）");
    assert.equal(run(400), 0, "到上限 init 循环不得把 PC 继续灌满");
    assert.equal(run(1900), 0, "满格 P0（freeCap=0）不会再被碰");
}

console.log("pc ops carry cap checks passed");
