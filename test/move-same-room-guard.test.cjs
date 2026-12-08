/**
 * 同房 moveTo 不许把爬带到隔壁房间（2026-12-08 shard2/E51S29 现场）。
 *
 * 现场：主房 E51S29 的 carrier `shard2_78644806_2`（33C/17M，任务全在本房：
 * fillHive (15,19) + fillRes (5,14)）从自家北边界走出去，在 E51S30 (18,3)
 * 被 NPC 打。它没有跨房任务，`memory._move` 也没有跨房目标。
 *
 * 成因：`超级移动优化hotfix` 的 betterMove 在**同房**分支里只设了 maxOps 和
 * roomCallback，没设 maxRooms ⇒ `PathFinder.search` 用缺省的 16；而
 * `roomCallback`/`bypassRoomCallback` 对任何房间都返回代价矩阵（未缓存的房间
 * 用 emptyCostMatrix，连障碍都没有）。于是房内走廊被爬堵住、或绕墙更贵时，
 * 解出来的是「出门绕一圈再回来」。
 *
 * 实测（本文件对应用户报告时的一次 console 对照）：E51S29 (18,1)→(32,41)
 *   maxRooms:1  → 50 格，全部在 E51S29
 *   maxRooms:16 → 66 格，其中 13 格在 E52S29
 * 成本两者都是 148 —— 路一样便宜，但 16 的那条要出房。
 *
 * 修法：两个同房分支都 `PathFinderOpts.maxRooms = PathFinderOpts.maxRooms || 1`，
 * 与原生 moveTo 的单房语义对齐；调用方显式传 maxRooms（撤离用的 2）仍然尊重。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "modules", "超级移动优化hotfix 0.9.4.js"), "utf8");

function extract(name) {
    const re = new RegExp("\\r?\\nfunction " + name + "\\([\\s\\S]*?\\r?\\n\\}\\r?\\n");
    const m = src.match(re);
    assert.ok(m, name + " 必须存在于模块里");
    return m[0];
}

// findPath 用 roomCallback / roomCallbackWithRoute / generateCostMatrix / findRoute；
// findTemporalPath 另外用 bypass 系列回调与 checkTemporalAvoidExit。
const body = [
    "isAvoidedRoom", "routeCallback", "bypassRouteCallback", "findRoute", "routeReduce",
    "bypassHostile", "bypassMy", "bypassRoomCallback", "bypassRoomCallbackWithRoute",
    "roomCallback", "roomCallbackWithRoute", "findTemporalPath", "findPath",
].map(extract).join("\n");

/** 记录 PathFinder.search 收到的 options，并按房间矩阵语义返回一条路。 */
function makeHarness({ routeRooms = ["W26N58"] } = {}) {
    const searches = [];
    const emptyCostMatrix = { empty: true, clone() { return { cloned: true }; }, set() { } };
    const env = {
        OK: 0, ERR_NO_PATH: -2,
        FIND_CREEPS: 101, FIND_POWER_CREEPS: 102,
        Game: { time: 1000, rooms: {}, map: {
            findRoute: () => routeRooms.map(name => ({ exit: 1, room: name })),
        } },
        costMatrixCache: {},
        creepPathCache: {},
        unWalkableCCost: 255,
        bootSearchCount: -1,
        PathFinder: { CostMatrix: function CostMatrix() { this.set = () => this; this.get = () => 0; } },
        PathFinder_search: null,
    };
    env.PathFinder.search = (from, goal, opts) => {
        searches.push({ from, goal, opts });
        return { path: [{ x: from.x, y: from.y, roomName: from.roomName }], incomplete: false };
    };
    // 模块里是 `roomName in costMatrixCache` 判存在性
    const scope = new Function(body + "\nreturn { findPath, findTemporalPath, roomCallback, roomCallbackWithRoute };");
    env.emptyCostMatrix = emptyCostMatrix;
    env.route = undefined;
    env.bypassCostMat = emptyCostMatrix;
    env.bypassRoomName = "W26N58";
    env.findPathIgnoreCondition = false;
    env.userCostCallback = undefined;
    const matrixCache = {};
    env.costMatrixCache = matrixCache;
    env.generateCostMatrix = room => {
        matrixCache[room.name] = { false: emptyCostMatrix, true: emptyCostMatrix };
    };
    env.checkTemporalAvoidExit = () => { };
    env.formalize = p => ({ x: p.x, y: p.y, roomName: p.roomName });
    env.generateDirectionArray = () => { };
    env.routeReduce = (temp) => temp;
    env.emptyCostMatrix = emptyCostMatrix;
    const keys = Object.keys(env);
    const saved = {};
    for (const k of keys) { saved[k] = globalThis[k]; globalThis[k] = env[k]; }
    const api = scope();
    return {
        api, searches, env,
        restore() { for (const k of keys) globalThis[k] = saved[k]; },
    };
}

const pos = (x, y, roomName) => ({ x, y, roomName });

// ── ① 同房目标：搜索被限制在本房间 ────────────────────────────────────────
{
    const h = makeHarness();
    h.api.findPath(pos(18, 1, "E51S29"), pos(32, 41, "E51S29"), {});
    assert.equal(h.searches.length, 1, "findPath 必须真的发起一次搜索");
    assert.equal(h.searches[0].opts.maxRooms, 1,
        "同房目标必须把 maxRooms 钉成 1（缺省 16 会解出「出房绕行」）");
    assert.equal(h.searches[0].opts.roomCallback, h.api.roomCallback,
        "同房目标用单房 roomCallback");
    h.restore();
}

// ── ② 调用方显式给了 maxRooms 时不许被覆盖 ────────────────────────────────
{
    const h = makeHarness();
    h.api.findPath(pos(18, 1, "E51S29"), pos(32, 41, "E51S29"), { maxRooms: 2 });
    assert.equal(h.searches[0].opts.maxRooms, 2,
        "显式 maxRooms（撤离用 2）必须保留，守卫只补缺省值");
    h.restore();
}

// ── ③ 跨房目标维持 route.length + 1 ───────────────────────────────────────
{
    const h = makeHarness({ routeRooms: ["E51S29", "E52S29", "E53S29"] });
    h.api.findPath(pos(18, 1, "E51S29"), pos(32, 41, "E53S29"), {});
    assert.equal(h.searches[0].opts.maxRooms, 4,
        "跨房目标仍按 route.length + 1 放开（这本来就是跨房移动）");
    assert.equal(h.searches[0].opts.roomCallback, h.api.roomCallbackWithRoute,
        "跨房目标继续用带 route 白名单的回调");
    h.restore();
}

// ── ④ 临时绕路（findTemporalPath）同房分支同样受限 ────────────────────────
{
    const h = makeHarness();
    const creep = {
        name: "c", room: { name: "E51S29" },
        pos: { x: 18, y: 1, roomName: "E51S29", findInRange: () => [] },
    };
    h.env.creepPathCache.c = {};
    h.api.findTemporalPath(creep, pos(32, 41, "E51S29"), { range: 0, ignoreCreeps: true, bypassRange: 5 });
    assert.equal(h.searches.length, 1, "findTemporalPath 必须真的发起一次搜索");
    assert.equal(h.searches[0].opts.maxRooms, 1,
        "「临时绕路」也是同房移动，一样不许绕到隔壁房间");
    h.restore();
}

// ── 负对照：把两处守卫摘掉，同房搜索会回到 PathFinder 缺省的 16 ───────────
{
    const stripped = body
        .replaceAll("        PathFinderOpts.maxRooms = PathFinderOpts.maxRooms || 1;\n", "")
        .replaceAll("        PathFinderOpts.maxRooms = PathFinderOpts.maxRooms || 1;\r\n", "");
    assert.notEqual(stripped, body, "负对照必须真的删掉了守卫");
    assert.equal((body.match(/PathFinderOpts\.maxRooms = PathFinderOpts\.maxRooms \|\| 1;/g) || []).length, 2,
        "同房分支必须正好两处（findTemporalPath + findPath）都有守卫");

    const h = makeHarness();
    delete globalThis.PathFinderOpts;
    const scope = new Function(stripped + "\nreturn { findPath };");
    // 用负对照体重新跑一遍
    h.api.findPath = scope().findPath;
    h.api.findPath(pos(18, 1, "E51S29"), pos(32, 41, "E51S29"), {});
    assert.equal(h.searches[0].opts.maxRooms, undefined,
        "没有守卫时 maxRooms 是 undefined ⇒ PathFinder 按 16 个房间搜索（就是这个 bug）");
    h.restore();
}

console.log("move same-room guard: OK");
