const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "modules/station_carry.js"), "utf8");

/**
 * 烧 power 的窗口 = **OPERATE_POWER 生效期间**（用户 2026-10-21）：
 * 「每 tick 调用，确保一个 OPERATE_POWER 完整烧完，然后休息攒到下一个」。
 * 有 op power 时一次 processPower = 1+level 个 power（实测 4 级 = 5 个）。
 */
function load(settings, room) {
    const ctx = {
        console,
        Game: { time: 100000, cpu: { bucket: 10000 }, shard: { name: "shard3" } },
        Memory: { marketSettings: settings || {}, rooms: {} },
        Creep: function () {},
        Room: function () {},
        Resource: function () {},
        Structure: function () {},
        UtilsTask: {}, StationHive: {}, StationSources: {}, StationMineral: {},
        StationLab: {}, ManagerFlags: {}, ManagerRooms: {},
        RESOURCE_ENERGY: "energy", RESOURCE_POWER: "power", RESOURCE_UTRIUM: "U",
        PWR_OPERATE_POWER: 16,
        OK: 0, ERR_NOT_ENOUGH_RESOURCES: -6, ERR_FULL: -8, ERR_NOT_IN_RANGE: -9,
        STRUCTURE_LINK: "link", STRUCTURE_CONTAINER: "container",
        FIND_MY_STRUCTURES: 111, FIND_STRUCTURES: 101, FIND_DROPPED_RESOURCES: 106,
        FIND_TOMBSTONES: 110, FIND_MY_CREEPS: 102, FIND_HOSTILE_CREEPS: 103,
    };
    ctx.global = ctx;
    vm.runInNewContext(src, ctx, { filename: "station_carry.js" });
    ctx.__burn = 0;
    room.powerSpawn.processPower = () => { ctx.__burn++; return ctx.OK; };
    // 0.78.214 起 tryProcessPower 的**能量**口径改为 storage 单口径（直接读
    // room.storage），stub 只需照顾 power 的质量口径（storage+terminal）
    ctx.StationCarry.roomMassStoreCnt = (r, res) => (res == "power" ? room.__power : 0);
    return ctx;
}

const OP_EFFECT = [{ power: 16, effect: 16, level: 4, ticksRemaining: 500 }];

function makeRoom(power, energy, effects) {
    return {
        name: "W32N56",
        __power: power,
        __energy: energy,
        storage: { store: { energy: energy } },   // 0.78.214：烧制闸读 storage 单口径
        terminal: { store: { energy: 0 } },
        powerSpawn: {
            store: { power: 100, energy: 500 },
            effects: effects === undefined ? OP_EFFECT : effects,
        },
    };
}

{
    // 用户 2026-10-21：「其余房间如果没有这个 op power 的 pc 就正常烧」
    const room = makeRoom(10000, 500000);
    room.name = "E53S21";
    const ctx = load({}, room);
    ctx.StationCarry.tryProcessPower(room);
    assert.equal(ctx.__burn, 1, "没有 op power 的房 ⇒ 正常烧（1 power + 50 能量）");
}

{
    const room = makeRoom(10000, 500000, []);   // 没有 op power 效果
    room.name = "E53S21";
    const ctx = load({ powerSpawnOtherRooms: false }, room);
    ctx.StationCarry.tryProcessPower(room);
    assert.equal(ctx.__burn, 0, "powerSpawnOtherRooms=false 可关掉其他房");
}

{
    // 试点房但效果已过期 ⇒ 回落到「正常烧」（1 个/tick），不再空转
    const room = makeRoom(5000, 500000, []);
    const ms = { powerBurning: true };
    const ctx = load(ms, room);
    ctx.StationCarry.tryProcessPower(room);
    assert.equal(ctx.__burn, 1, "效果过期后按普通速率烧");
}

{
    const room = makeRoom(5000, 300000);   // 预算 (300k-60k)/500 = 480 ≥ 250 ⇒ 满速
    const ms = {};
    const ctx = load(ms, room);
    ctx.StationCarry.tryProcessPower(room);
    assert.equal(ctx.__burn, 1, "效果生效期间每 tick 调用一次 processPower");
    assert.equal(ms.powerBurning, true);
}

{
    const room = makeRoom(5000, 50000);
    const ms = { powerBurning: true };
    const ctx = load(ms, room);
    ctx.StationCarry.tryProcessPower(room);
    assert.equal(ctx.__burn, 0, "能量低于下限停烧");
    assert.equal(ms.powerBurning, false);
}

{
    // storage 单口径：terminal 存货**不许给烧制背书**（0.78.214）。
    // 2026-10-08 W33N55 现场：storage 0 + terminal 41636，质量口径（storage+terminal）
    // 算成充裕照烧 50 能量/tick —— 只改了 strategy_highLevel 那条路，station_carry
    // 这条一直残留。E41S23 worker 挂机（0.78.213 排查）的族源。
    const room = makeRoom(5000, 90000);
    room.terminal.store.energy = 50000;   // 质量口径 14 万 ≥ 10 万，storage 只有 9 万
    const ms = { powerBurning: true };
    const ctx = load(ms, room);
    ctx.StationCarry.tryProcessPower(room);
    assert.equal(ctx.__burn, 0, "storage 9 万 < 10 万：terminal 的 5 万不许背书，必须停烧");
    assert.equal(ms.powerBurning, false);
}

{
    const room = makeRoom(100, 120000);
    const ms = { powerBurning: true };
    const ctx = load(ms, room);
    ctx.StationCarry.tryProcessPower(room);
    assert.equal(ctx.__burn, 0, "到低水位停烧");
}

{
    const room = makeRoom(5000, 500000, [{ power: 2, effect: 2, level: 3, ticksRemaining: 500 }]);
    room.name = "E53S21";
    const ctx = load({}, room);
    ctx.StationCarry.tryProcessPower(room);
    assert.equal(ctx.__burn, 1, "只把 PWR_OPERATE_POWER 当加速窗口，其他效果按普通速率烧（50 万 ≥ 开闸线 15 万）");
}

{
    // 0.78.215 非试点房开闸线（滞回）：storage <15 万不许烧 —— 10 万~15 万是修墙/经济
    // 独占恢复带，烧制的连续抽水会把 storage 钉在 10 万闸门正下方（E41S23 worker
    // 挂机的最后一层：闪断带里 worker 凑不齐完整修墙 trip）
    const below = makeRoom(5000, 149999, []);
    below.name = "E53S21";
    const ctx = load({}, below);
    ctx.StationCarry.tryProcessPower(below);
    assert.equal(ctx.__burn, 0, "非试点房 149999 < 开闸线 15 万不许烧");

    const at = makeRoom(5000, 150000, []);
    at.name = "E53S21";
    const ctx2 = load({}, at);
    ctx2.StationCarry.tryProcessPower(at);
    assert.equal(ctx2.__burn, 1, "非试点房 ≥15 万开闸烧");
}

{
    const room = makeRoom(5000, 300000);
    room.name = "E53S21";
    const ctx = load({ powerSpawnRoom: "E53S21" }, room);
    ctx.StationCarry.tryProcessPower(room);
    assert.equal(ctx.__burn, 1, "powerSpawnRoom 指向哪就烧哪");
}

{
    const roomsSrc = fs.readFileSync(path.join(root, "modules/manager_rooms.js"), "utf8");
    const codeOnly = roomsSrc.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
    assert.ok(/StationCarry\.tryProcessPower\(room\)/.test(codeOnly),
        "ManagerRooms.exec 每 tick 要推进一次 power 烧制");
}

// ⑨ 配速：能量不够烧满整个窗口时，把 5/tick 摊薄，而不是烧到下限就停、让效果作废
{
    // floor 100k，剩 500 tick，可用 40k ⇒ 80 能量/tick 的预算；一次要 250 ⇒ 约 4 tick 烧一次
    const room = makeRoom(5000, 140000);
    const ms = {};
    const ctx = load(ms, room);
    for (let i = 0; i < 4; i++) ctx.StationCarry.tryProcessPower(room);
    assert.equal(ctx.__burn, 1, "预算不足时把燃烧摊薄到整个效果期（4 tick 烧一次）");
    assert.ok(ms.powerBurnCredit >= 0 && ms.powerBurnCredit < 250, "credit 记账在 0~250 之间");
}

// ⑩ 能量充裕时仍然是每 tick 烧（配速不拖慢满速）
{
    const room = makeRoom(5000, 500000);
    const ms = {};
    const ctx = load(ms, room);
    for (let i = 0; i < 3; i++) {
        ctx.Game.time++;
        ctx.StationCarry.tryProcessPower(room);
    }
    assert.equal(ctx.__burn, 3, "预算充足 ⇒ 每 tick 都烧");
}

// ⑩-b 同一 tick 内重复调用（ManagerRooms 与 generatorFillPowerSpawnTask 两个入口）
//      不能对同一个 powerSpawn 烧两次；下一 tick 恢复。
{
    const room = makeRoom(5000, 500000);
    const ms = {};
    const ctx = load(ms, room);
    ctx.StationCarry.tryProcessPower(room);
    ctx.StationCarry.tryProcessPower(room);
    assert.equal(ctx.__burn, 1, "同一 tick 重复调用只烧一次");
    ctx.Game.time++;
    ctx.StationCarry.tryProcessPower(room);
    assert.equal(ctx.__burn, 2, "下一 tick 恢复正常燃烧");
}

// ⑪ 0.78.238：**没有 OPERATE_POWER 效果 ⇒ 窗口状态必须复位**
//    现场（2026-11-11 21:00）：13 个 powerSpawn 全无效果，Memory 仍挂着
//    powerBurning=true / powerBurnCredit=8112（上一窗口的残值，从 !fx0 的 return 溜走）。
{
    const room = makeRoom(5000, 500000, []);
    room.name = "E53S21";
    const ms = { powerBurning: true, powerBurnCredit: 8112.1 };
    const ctx = load(ms, room);
    ctx.StationCarry.tryProcessPower(room);
    assert.equal(ms.powerBurning, false, "无效果窗口 ⇒ powerBurning 必须复位（否则试点房永远走 30k 灌料分支）");
    assert.equal(ms.powerBurnCredit, 0, "无效果窗口 ⇒ 上一窗口的配速 credit 必须清零");
}

// ⑪-b 负对照：复位必须发生在**所有** return 之前（含关闭开关的房）
{
    const room = makeRoom(5000, 500000, []);
    room.name = "E53S21";
    const ms = { powerBurning: true, powerBurnCredit: 900, powerSpawnOtherRooms: false };
    const ctx = load(ms, room);
    ctx.StationCarry.tryProcessPower(room);
    assert.equal(ctx.__burn, 0, "powerSpawnOtherRooms=false 不烧");
    assert.equal(ms.powerBurning, false, "即使这房不烧，窗口状态也要清（状态属于窗口，不属于房）");
}

// ⑫ 新窗口开局**不许**沿用上次窗口的 credit 满速烧
//    预算 (140000-100000)/500 = 80 < 一次 250 ⇒ 首 tick 必须不烧；旧代码带着 8112
//    的残值会立刻满速，一次窗口在开局几十 tick 内被抽干，配速形同不存在。
{
    const room = makeRoom(5000, 140000, []);
    room.name = "E53S21";
    const ms = { powerBurning: true, powerBurnCredit: 8112.1 };
    const ctx = load(ms, room);
    ctx.StationCarry.tryProcessPower(room);     // 无效果 tick：清状态（且 14 万 < 开门线不烧）
    assert.equal(ms.powerBurnCredit, 0, "过渡 tick 之后 credit 归零");
    room.powerSpawn.effects = OP_EFFECT;        // 新窗口开始
    ctx.__burn = 0;
    ctx.StationCarry.tryProcessPower(room);
    assert.equal(ctx.__burn, 0, "新窗口首 tick 按预算摊薄（80 < 250），不许满速");
    assert.ok(ms.powerBurnCredit > 0 && ms.powerBurnCredit < 250, "credit 从 0 起算，单 tick 只攒预算");
}

console.log("power spawn burn checks passed");
