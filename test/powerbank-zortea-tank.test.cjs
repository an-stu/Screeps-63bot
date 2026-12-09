// Regression (user 2026-12-09): the T3-TOUGH tank squad belongs ONLY to the
// PowerBank harvesting squad in Zortea's special rooms (within 5 rooms of
// E29S31). Deposits are independent and must never dispatch it — a stray
// power bank structure in a deposit room used to trigger `depositMeleeTank`
// (field: shard2_78660266_2, 2T+25M+23A XGHO2, sent for deposit_E51S29_E50S30).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "modules", "strategy_powerBank.js"), "utf8");

function roomXY(name) {
    const m = /^([EW])(\d+)([NS])(\d+)$/.exec(name || "");
    if (!m) return null;
    return [(m[1] === "E" ? 1 : -1) * +m[2], (m[3] === "N" ? -1 : 1) * +m[4]];
}

function load(text = source, lab = {}) {
    const ctx = {
        console,
        Creep: function () {},
        Game: {
            time: 1000, shard: {name: "shard2"}, cpu: {bucket: 10000},
            map: {
                getRoomLinearDistance(a, b) {
                    const pa = roomXY(a), pb = roomXY(b);
                    if (!pa || !pb) throw new Error("bad room");
                    return Math.max(Math.abs(pa[0] - pb[0]), Math.abs(pa[1] - pb[1]));
                },
            },
        },
        Memory: {},
        TOUGH: "tough", MOVE: "move", ATTACK: "attack", RANGED_ATTACK: "ranged_attack",
        HEAL: "heal", CARRY: "carry", WORK: "work",
        BODYPART_COST: {attack: 80, move: 50, heal: 250, ranged_attack: 150, carry: 50, tough: 10},
        BOOST_RES: {
            damage: ["D1", "D2", "D3"], heal: ["H1", "H2", "H3"],
            attack: ["A1", "A2", "A3"], rangedAttack: ["R1", "R2", "R3"],
            capacity: ["C1", "C2", "C3"], fatigue: ["F1", "F2", "F3"],
        },
        isSaveCpu: false,
        UtilsTask: {taskData: (taskName, _reg, data) => ({taskName, ...(data || {})})},
        ManagerCreeps: {
            calcBodyPart(spec) {
                const flat = [];
                const add = (type, n) => { for (let i = 0; i < n; i++) flat.push(type); };
                const walk = v => {
                    if (Array.isArray(v)) {
                        if (v.length === 2 && typeof v[0] === "string" && typeof v[1] === "number") {
                            add(v[0], v[1]); return;
                        }
                        v.forEach(walk); return;
                    }
                    if (v && typeof v === "object") for (const k in v) add(k, v[k]);
                };
                walk(spec);
                return flat;
            },
        },
        StationLab: {
            boostAbleLevel: lab.boostAbleLevel || ((_room, _action, parts, min) => (min <= 2 ? 2 : -1)),
            boostAble: () => true,
            generatorBoostResTask: res => ({head: () => ({taskName: "boostRes", res})}),
        },
        StationHive: {}, StationObserver: {}, ManagerFlags: {}, StationCarry: {},
    };
    ctx.global = ctx;
    vm.runInNewContext(text, ctx, {filename: "strategy_powerBank.vm.js"});
    return ctx.StrategyPowerBank;
}

function makeFlag(roomName) {
    return {name: "powerBank_E51S29_" + roomName + "_10_10", memory: {roomName, index: 0},
        pos: {roomName, x: 10, y: 10}};
}

// ① Zortea 特殊房（E31S30 距 E29S31 两格）：坦克 2T/25M/23A + 奶 1R/20M/19H。
{
    const pro = load();
    const flag = makeFlag("E31S30");
    assert.equal(pro.spawnPBTeam({name: "E51S29"}, flag, 3), true);
    const list = flag.memory.directSpawnQueue.spawnList;
    assert.equal(list.length, 2);
    const tank = list[0];
    assert.equal(tank.body.filter(p => p === "tough").length, 2);
    assert.equal(tank.body.filter(p => p === "move").length, 25);
    assert.equal(tank.body.filter(p => p === "attack").length, 23);
    assert.equal(tank.body.filter(p => p === "heal").length, 0, "专职奶跟队，坦克不带 HEAL");
    assert.equal(tank.tasks[0].taskName, "AttackerPB");
    const tankBoost = tank.tasks.find(t => t.taskName === "boostRes");
    assert.ok(tankBoost, "TOUGH 用 damage 强化任务");
    assert.ok(Object.keys(tankBoost.res).includes("D3"), "坦克用 T3 damage 强化（XGHO2）");
    const healer = list[1];
    assert.equal(healer.body.filter(p => p === "ranged_attack").length, 1);
    assert.equal(healer.body.filter(p => p === "move").length, 20);
    assert.equal(healer.body.filter(p => p === "heal").length, 19);
    assert.equal(healer.tasks[0].taskName, "HealerPB");
    assert.ok(!healer.tasks.some(t => t.taskName === "boostRes"),
        "用户 2026-12-09：Zortea 小队的奶妈禁止任何强化（LO/LHO2/XLHO2 都不贴）");
}

// ①b 实验室只能配出 T1 时：坦克退回 GO；奶妈仍然不贴任何强化
{
    const pro = load(source, {boostAbleLevel: (_room, _action, _parts, min) => (min <= 0 ? 0 : -1)});
    const flag = makeFlag("E31S30");
    pro.spawnPBTeam({name: "E51S29"}, flag, 3);
    const list = flag.memory.directSpawnQueue.spawnList;
    const tankBoost = list[0].tasks.find(t => t.taskName === "boostRes");
    assert.ok(tankBoost && Object.keys(tankBoost.res).includes("D1"), "坦克退回 T1 damage（GO）");
    assert.ok(!list[1].tasks.some(t => t.taskName === "boostRes"), "奶妈任何时候都不贴强化");
}

// ② 普通 PB 任务（E50S26 距 E29S31 很远）：保持原有 T1/T2/T3 攻击手 + 奶妈组合，
//    奶妈的强化任务照旧（用户 2026-12-09：去强化只针对 Zortea，不影响正常车队）。
{
    const pro = load();
    const flag = makeFlag("E50S26");
    pro.spawnPBTeam({name: "E51S29"}, flag, 3);
    const list = flag.memory.directSpawnQueue.spawnList;
    assert.equal(list.length, 2);
    assert.ok(!list[0].body.includes("tough") || list[0].body.filter(p => p === "attack").length !== 23,
        "非 Zortea 房不能派 23A 坦克");
    assert.equal(list[0].body.filter(p => p === "attack").length, 20, "BOOST_L2 标准攻击手 20A");
    assert.equal(list[1].body.filter(p => p === "heal").length, 25, "BOOST_L2 标准奶 25H");
    const atkBoost = list[0].tasks.find(t => t.taskName === "boostRes");
    const healBoost = list[1].tasks.find(t => t.taskName === "boostRes");
    assert.ok(atkBoost && Object.keys(atkBoost.res).includes("D3"), "正常 PB 攻击手保留 T3 damage 强化");
    assert.ok(healBoost && Object.keys(healBoost.res).includes("H2"), "正常 PB 奶妈保留 LHO2 强化（不受 Zortea 规则影响）");
}

// ③ 负对照：去掉 Zortea 分支后，Zortea 房也只拿到标准组合。
{
    const stripped = source.replace(
        "const spawnList = isZorteaSpecialRoom(flag.memory.roomName || flag.pos.roomName)",
        "const spawnList = false");
    assert.notEqual(stripped, source, "negative control must patch the Zortea branch");
    const pro = load(stripped);
    const flag = makeFlag("E31S30");
    pro.spawnPBTeam({name: "E51S29"}, flag, 3);
    const list = flag.memory.directSpawnQueue.spawnList;
    assert.equal(list[0].body.filter(p => p === "attack").length, 20,
        "old behaviour: standard attacker even in the Zortea room");
}

console.log("powerbank-zortea-tank.test.cjs: ok");
