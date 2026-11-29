/**
 * 补给空时，空手 upgrader 必须让开送货口与走廊去待命，不能当墙。
 *
 * 2026-11-29 shard2/E58S26 实测（状态脚本两档全绿，只有控制器进度能暴露）：
 *   · RCL4 房 5 只空手 upgrader + 1 只载 585 能量的 carrier，全挤在控制器西侧
 *     的小袋口里；升级容器 (29,38) 恒为 0，控制器进度 403,566 连续 60+ tick 未动。
 *   · 死锁链：容器 0 ⇒ 五只一起往容器挤；`moveTo` 默认 ignoreCreeps ⇒ 撞上就
 *     `trySwap` 互相「对穿」，而引擎不允许两只爬同 tick 互换格子（除非 pull）
 *     ⇒ 谁都不动；(27,37) 那只正好把 carrier 堵在 (26,37) 外面。
 *
 * 这里验四件事：
 *   ① 补给里有能量 ⇒ 绝不干预（返回 false，正常取能量路径不变）
 *   ② 补给为空 ⇒ 选到「控制器 3 格内 / 不贴补给 / 非道路 / 没人站」的待命格，
 *      写进 memory.upgradeWaitTile，并解除 dontPullMe（别人要能对穿）
 *   ③ 缓存的待命格仍合法 ⇒ 复用，不重扫；被同伴占了 ⇒ 换格
 *   ④ 一个待命格都排不出来 ⇒ 原地不动（返回 true 但不下 moveTo）
 *
 * 另外用源码断言钉住调用点：必须同时满足「补给空 + 空手 + 已卡住」三条件，
 * 且命中后 `return`（否则会继续往下走 withdraw → 又往容器挤）。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const src = fs.readFileSync(path.join(__dirname, "..", "modules", "station_upgrade.js"), "utf8");

function extractMethod(source, header) {
    const start = source.indexOf(header);
    assert.ok(start >= 0, "missing " + header);
    const open = source.indexOf("{", start);
    let depth = 0;
    for (let i = open; i < source.length; i++) {
        if (source[i] === "{") depth++;
        else if (source[i] === "}" && --depth === 0) return source.slice(start, i + 1);
    }
    throw new Error("unterminated " + header);
}

function stripComments(code) {
    return code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

let roadTiles = new Set();
let wallTiles = new Set();
let occupied = new Map();   // "x:y" -> creep name

class RoomPosition {
    constructor(x, y, roomName) { this.x = x; this.y = y; this.roomName = roomName; }
    getRangeTo(o) {
        const other = o.pos || o;
        return Math.max(Math.abs(this.x - other.x), Math.abs(this.y - other.y));
    }
    inRangeTo(o, r) { return this.getRangeTo(o) <= r; }
    isNearTo(o) { return this.getRangeTo(o) <= 1; }
    isEqualTo(o) { const other = o.pos || o; return this.x === other.x && this.y === other.y; }
    lookFor(type) {
        const key = this.x + ":" + this.y;
        if (type === "structures") {
            if (wallTiles.has(key)) return [{ structureType: "spawn" }];
            return roadTiles.has(key) ? [{ structureType: "road" }] : [];
        }
        if (type === "creeps") {
            const name = occupied.get(key);
            return name ? [{ name: name }] : [];
        }
        return [];
    }
}

function makeSandbox({ controller = { id: "ctrl", pos: new RoomPosition(10, 10, "W1N1") },
                       reserved = {}, walkable = true } = {}) {
    const ctx = {
        RoomPosition,
        RESOURCE_ENERGY: "energy",
        STRUCTURE_ROAD: "road",
        LOOK_STRUCTURES: "structures",
        LOOK_CREEPS: "creeps",
        console: { log() {} },
        getUpgradeReservations: () => Object.assign({}, reserved),
        isWalkableUpgradePosition: (position) => walkable && !wallTiles.has(position.x + ":" + position.y),
        textHash: () => 0,
        pro: {},
    };
    ctx.global = ctx;
    const method = extractMethod(src, "waitOffUpgradeSupply(creep, controller, stand, container, link) {");
    const fnText = "pro.waitOffUpgradeSupply = function " + method.slice(method.indexOf("("));
    vm.runInNewContext(fnText, ctx);
    const creep = {
        name: "u1",
        memory: {},
        room: { name: "W1N1" },
        pos: new RoomPosition(10, 12, "W1N1"),
        moves: [],
        moveTo(target, opts) { this.moves.push({ x: target.x, y: target.y, opts: opts }); return 0; },
    };
    return { pro: ctx.pro, creep, controller };
}

const containerAt = (x, y, energy = 0) => ({
    structureType: "container", pos: new RoomPosition(x, y, "W1N1"), store: { energy: energy },
});
const reset = () => { roadTiles = new Set(); wallTiles = new Set(); occupied = new Map(); };

// ① 补给里有能量 → 绝不干预
{
    reset();
    const { pro, creep, controller } = makeSandbox();
    const handled = pro.waitOffUpgradeSupply(creep, controller, null, containerAt(9, 10, 50), null);
    assert.equal(handled, false, "补给里有能量时必须交给正常路径，不能接管");
    assert.equal(creep.moves.length, 0, "不得下发 moveTo");
    assert.equal(creep.memory.upgradeWaitTile, undefined, "不得写待命格");
}

// ② 补给为空 → 选到合法待命格并让位
{
    reset();
    roadTiles = new Set(["10:9"]);
    const { pro, creep, controller } = makeSandbox();
    // 站在送货口那一圈上（现场就是这种位置把人堵住的）
    creep.pos = new RoomPosition(9, 11, "W1N1");
    const container = containerAt(9, 10, 0);
    const handled = pro.waitOffUpgradeSupply(creep, controller, null, container, null);
    assert.equal(handled, true, "补给为空 + 空手时必须接管本 tick");
    const tile = creep.memory.upgradeWaitTile;
    assert.ok(tile, "必须写 memory.upgradeWaitTile");
    assert.equal(tile.controllerId, "ctrl", "待命格要绑控制器 id，换控制器自动失效");
    const picked = new RoomPosition(tile.x, tile.y, "W1N1");
    assert.ok(picked.inRangeTo(controller.pos, 3), "待命格必须在控制器 3 格内");
    assert.ok(!picked.isNearTo(container.pos), "不能占着送货口那一圈（carrier 要进得来）");
    assert.ok(!roadTiles.has(tile.x + ":" + tile.y), "待命不能站在道路上");
    assert.equal(creep.moves.length, 1, "要下发一次 moveTo");
    assert.equal(creep.moves[0].x, tile.x);
    assert.equal(creep.moves[0].opts.range, 0);
}

// ③ 待命时绝不钉住格子（否则送能量的 carrier 对穿不过去）
{
    reset();
    const { pro, creep, controller } = makeSandbox();
    creep.memory.dontPullMe = true;
    pro.waitOffUpgradeSupply(creep, controller, null, containerAt(9, 10, 0), null);
    assert.equal(creep.memory.dontPullMe, false, "待命状态必须可被对穿");
}

// ④ 缓存的待命格仍合法 → 复用（不重扫），且站上去后不再下发 moveTo
{
    reset();
    const { pro, creep, controller } = makeSandbox();
    creep.memory.upgradeWaitTile = { x: 10, y: 13, controllerId: "ctrl" };
    creep.pos = new RoomPosition(10, 13, "W1N1");
    const handled = pro.waitOffUpgradeSupply(creep, controller, null, containerAt(9, 10, 0), null);
    assert.equal(handled, true);
    assert.deepEqual({ ...creep.memory.upgradeWaitTile }, { x: 10, y: 13, controllerId: "ctrl" },
        "缓存合法时必须复用，不能每 tick 重扫");
    assert.equal(creep.moves.length, 0, "已经站在待命格上时不该再发 moveTo");
}

// ⑤ 缓存的待命格被同伴占了 → 换格（不能让两只叠在一格里等）
{
    reset();
    occupied = new Map([["10:13", "u2"]]);
    const { pro, creep, controller } = makeSandbox();
    creep.memory.upgradeWaitTile = { x: 10, y: 13, controllerId: "ctrl" };
    creep.pos = new RoomPosition(10, 14, "W1N1");
    pro.waitOffUpgradeSupply(creep, controller, null, containerAt(9, 10, 0), null);
    const tile = creep.memory.upgradeWaitTile;
    assert.ok(!(tile.x === 10 && tile.y === 13), "被占的待命格必须换掉");
    assert.equal(creep.moves.length, 1, "换格后要真的动起来");
}

// ⑥ 控制器 3 格内一个待命格都排不出来 → 原地不动，不要往补给上挤
{
    reset();
    const { pro, creep, controller } = makeSandbox({ walkable: false });
    const handled = pro.waitOffUpgradeSupply(creep, controller, null, containerAt(9, 10, 0), null);
    assert.equal(handled, true, "仍然要吞掉本 tick（否则会继续 withdraw → 又往容器挤）");
    assert.equal(creep.moves.length, 0, "没有合法待命格时不得移动");
}

// ⑦ 源码断言：调用点必须三条件齐全，且命中即 return
{
    const clean = stripComments(src);
    const call = clean.match(/if \(!supplyEnergy && pinned && !this\.store\[RESOURCE_ENERGY\][\s\S]{0,120}?\) return;/);
    assert.ok(call, "upgradeKeeper 里必须用「补给空 + 已卡住 + 空手」三条件守门并 return");
    const at = clean.indexOf(call[0]);
    const head = clean.slice(Math.max(0, at - 400), at);
    assert.ok(/let pinned = this\.memory\.lastPos && this\.memory\.lastPos\.time >= 6;/.test(head),
        "卡住判据必须是 lastPos.time >= 6（引擎口径），不能自己另造");
    assert.ok(/let supplyEnergy = \(link[\s\S]{0,160}?container \? container\.store\[RESOURCE_ENERGY\] : 0\);/.test(head),
        "补给口径必须同时算 link 与容器");
    // 有能量可取的房不该走这条分支：pinned 只是必要条件，不能单独触发
    assert.ok(clean.indexOf("pro.waitOffUpgradeSupply") > clean.indexOf("Creep.prototype.upgradeKeeper"),
        "让位逻辑必须在 upgradeKeeper 内被调用");
}

console.log("upgrader wait-off-supply checks passed");
