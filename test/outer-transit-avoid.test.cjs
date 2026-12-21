// 外矿「途经房」避让（用户 2026-12-03）：
//   当外矿房间的必经之路上有 Invader 时，采运爬不要进入那个房间，而在
//   边界外等待。例：shard2/E42S29 有 invader 时，E43S29 的爬不进入 E42S29。
//
// 覆盖：
//   ① outerNextRoomToward：按 findRoute 取下一房，同 tick 缓存；
//   ② outerTransitThreat：无视野时按 outerInvaderSeen / 撤退状态的
//      TTL 到期时间推算；过期即放行；
//   ③ outerTransitHold：下一房危险 ⇒ 停在朝该出口的边界外等待（接管移动）；
//      战斗爬豁免；无情报不拦；
//   ④ moveOuterCarrierOnRoad 接上这道闸（源码 pin + 路点级集成）。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "modules/station_sources.js"), "utf8");

if (!Array.prototype.head) {
    Object.defineProperty(Array.prototype, "head", {
        value: function () { return this.length ? this[0] : undefined; },
        enumerable: false, configurable: true, writable: true,
    });
}

const CHEB = (a, b) => Math.max(Math.abs(a.x - b.pos ? b.pos.x : b.x), 0);
function makePos(x, y, roomName) {
    return {
        x, y, roomName,
        getRangeTo(t) {
            const o = t.pos || t;
            if (o.roomName && o.roomName !== this.roomName) return 999;
            return Math.max(Math.abs(this.x - o.x), Math.abs(this.y - o.y));
        },
        isNearTo(t) {
            const o = t.pos || t;
            return o.roomName === this.roomName
                && Math.max(Math.abs(this.x - o.x), Math.abs(this.y - o.y)) <= 1;
        },
        findClosestByRange(list) {
            if (!Array.isArray(list)) return this;
            let best, bd = Infinity;
            for (const e of list) {
                const o = e.pos || e;
                const d = Math.max(Math.abs(this.x - o.x), Math.abs(this.y - o.y));
                if (d < bd) { bd = d; best = e; }
            }
            return best;
        },
        lookFor() { return []; },
    };
}

function loadStation(extra = {}) {
    const moves = [];
    const ctx = {
        console: {log() {}},
        OK: 0, ERR_NO_PATH: -2, ERR_NOT_IN_RANGE: -9, ERR_BUSY: -4,
        MOVE: "move", WORK: "work", CARRY: "carry",
        ATTACK: "attack", HEAL: "heal", TOUGH: "tough", RANGED_ATTACK: "ranged_attack",
        RESOURCE_ENERGY: "energy",
        FIND_HOSTILE_CREEPS: 101, FIND_MY_CREEPS: 102,
        FIND_HOSTILE_STRUCTURES: 103, FIND_STRUCTURES: 107,
        STRUCTURE_KEEPER_LAIR: "keeperLair", STRUCTURE_INVADER_CORE: "invaderCore",
        STRUCTURE_RAMPART: "rampart", STRUCTURE_CONTAINER: "container",
        STRUCTURE_ROAD: "road", STRUCTURE_LINK: "link",
        LOOK_STRUCTURES: "structures", LOOK_CREEPS:"creeps", TERRAIN_MASK_WALL:1,
        isSaveCpu: false,
        Game: {
            time: 100000, shard: {name: "shard2"},
            getObjectById: () => null,
            rooms: {},
            map: {
                findRoute: (from, to) => {
                    ctx.__findRouteCalls.push([from, to]);
                    return ctx.__route;
                },
                describeExits: room => room==="E43S29" ? {7:"E42S29"} : {},
            },
        },
        Memory: {rooms: {}},
        Creep: function () {},
        RoomPosition: function (x, y, roomName) { return makePos(x, y, roomName); },
        StationMineral: {stationName: "stationMineral"},
        _: {values: o => Object.values(o || {})},
        ManagerCreeps: {calcBodyPart: () => []},
        StationHive: {trySpawn: () => undefined},
        PathFinder: {search: () => ({path: []})},
        UtilsTask: {
            task: (t, taskName) => ({id: t && t.id, taskName}),
            taskData: taskName => ({taskName}),
        },
        ...extra,
    };
    ctx.global = ctx;
    ctx.__moves = moves;
    ctx.__findRouteCalls = [];
    ctx.__route = [{room: "E42S29", exit: 7}];
    ctx.StructureTerminal = function () {};
    ctx.StructureStorage = function () {};
    vm.createContext(ctx);
    vm.runInNewContext(
        "Array.prototype.head = function(){ return this.length ? this[0] : undefined; };", ctx);
    vm.runInNewContext(source, ctx, {filename: "station_sources.js"});
    return ctx;
}

function makeCreep(ctx, {room = "E43S29", x = 40, y = 25, parts = {}} = {}) {
    const creep = {
        name: "c1",
        memory: {role: "outerHarvestEnergyCarrier", roomName: "E41S29", tasks: []},
        room: {
            name: room,
            findExitTo: target => ({"E42S29": 7, "E56S29": 7, "E57S29": 3})[target] ?? -2,
            lookForAt: () => [],
            find: () => [],
            getHostileCreeps: () => [],
        },
        pos: makePos(x, y, room),
        moveTo: (target, opts) => { ctx.__moves.push([target.roomName || room, target.x, target.y, opts]); return ctx.OK; },
        getActiveBodyparts: t => parts[t] || 0,
        store: {energy: 0, getFreeCapacity: () => 100},
        hits: 100, hitsMax: 100,
    };
    return creep;
}

// ① 下一房查询 + tick 缓存
{
    const ctx = loadStation();
    const S = ctx.StationSources;
    assert.equal(S.outerNextRoomToward("E43S29", "E41S29"), "E42S29");
    assert.equal(S.outerNextRoomToward("E43S29", "E41S29"), "E42S29");
    assert.equal(ctx.__findRouteCalls.length, 1, "同一 tick 相同房间对只查一次 findRoute");
    assert.equal(S.outerNextRoomToward("E43S29", "E43S29"), null, "同房不需要下一房");
}

{
    const ctx=loadStation(), S=ctx.StationSources;
    const query=()=>S.outerNextRoomToward("E43S29","E41S29");
    for(let n=0;n<50;n++,ctx.Game.time++) assert.equal(query(),"E42S29");
    assert.equal(ctx.__findRouteCalls.length,1);
    ctx.__route=-2;
    assert.equal(query(),null);
    ctx.Game.time++;
    ctx.__route=[{room:"E43S28"}];
    assert.equal(query(),"E43S28");
    assert.equal(ctx.__findRouteCalls.length,3);
}
{
    const ctx=loadStation(), S=ctx.StationSources;
    const path=[{x:5,y:5,roomName:"A"},{x:6,y:5,roomName:"B"},{x:7,y:5,roomName:"A"},{x:5,y:5,roomName:"A"}];
    const at=(x,roomName="A")=>S.nextRoadPathIndex(path,{x,y:5,roomName});
    assert.equal(at(5).index,0);
    assert.equal(at(6).index,0);
    assert.equal(at(6,"B").index,1);
    assert.equal(at(6,"C").dist,999);
    assert.equal(S.outerRoadRoomIndex(path,"A").last.get(255),3);
    assert.equal(S.nextRoadPathIndex(path.slice(1),path[0]).index,2);
}

// ② 情报判定：无视野按 outerInvaderSeen 的 TTL 到期推算
{
    const ctx = loadStation();
    const S = ctx.StationSources;
    ctx.Memory.rooms.E42S29 = {outerInvaderSeen: {n: 2, t: 99900, expireAt: 101000}};
    assert.equal(S.outerTransitThreat("E42S29"), true, "情报未过期 ⇒ 危险");
    ctx.Memory.rooms.E42S29 = {outerInvaderSeen: {n: 2, t: 90000, expireAt: 99000}};
    assert.equal(S.outerTransitThreat("E42S29"), false, "expireAt 已过 ⇒ 放行");
    ctx.Memory.rooms.E42S29 = {outerInvaderSeen: {n: 0, t: 99999}};
    assert.equal(S.outerTransitThreat("E42S29"), false, "n=0 的清理记录 ⇒ 安全");
    delete ctx.Memory.rooms.E42S29;
    assert.equal(S.outerTransitThreat("E42S29"), false, "无任何情报 ⇒ 不拦");
}

// ③ 途经拦截：危险下一房 ⇒ 停在朝该出口的边界外等待；战斗爬豁免
{
    const ctx = loadStation();
    const S = ctx.StationSources;
    ctx.Memory.rooms.E42S29 = {outerInvaderSeen: {n: 1, t: 99990, expireAt: 110000}};
    const carrier = makeCreep(ctx);
    assert.equal(S.outerTransitHold(carrier, "E41S29"), true, "下一房 E42S29 有 invader ⇒ 接管移动");
    assert.equal(ctx.__moves.length, 1);
    assert.equal(ctx.__moves[0][0], "E43S29", "等待位置必须仍在当前房（不进入危险房）");
    assert.equal(ctx.__moves[0][1], 2, "停在距西侧边界两格的内部格子");
    assert.equal(ctx.__moves[0][3].range, 0, "目标就是确定的路旁格");
    assert.equal(ctx.__moves[0][3].maxRooms, 1, "等待移动不能跨回危险房");

    const fighter = makeCreep(ctx, {parts: {attack: 5}});
    assert.equal(S.outerTransitHold(fighter, "E41S29"), false, "战斗爬不拦（它们要去清怪）");

    ctx.Memory.rooms.E42S29 = {};
    const carrier2 = makeCreep(ctx);
    assert.equal(S.outerTransitHold(carrier2, "E41S29"), false, "无情报不拦");
}

// ④ moveOuterCarrierOnRoad 接闸：路点进危险房时改走等待位
{
    const ctx = loadStation();
    const S = ctx.StationSources;
    ctx.Memory.rooms.E42S29 = {outerInvaderSeen: {n: 1, t: 99990, expireAt: 110000}};
    // 屏蔽路点占用与最终移动，只看守卫决策
    S.outerRoadPointOccupied = () => false;
    S.moveToOuterRoadPoint = (creep, task, point) => { creep.__roadPoint = point; return 0; };
    const creep = makeCreep(ctx);
    const data = {roomName: "E43S29", id: "s1",
        roadPath: [{roomName: "E43S29", x: 40, y: 25}, {roomName: "E42S29", x: 1, y: 25}]};
    const task = {roomName: "E41S29"};
    const ret = S.moveOuterCarrierOnRoad(creep, task, data, 1);
    assert.equal(ret, true);
    assert.equal(creep.__roadPoint, undefined, "不得向危险房的路点发移动");
    assert.equal(ctx.__moves.length >= 1, true, "应停在边界外等待");

    // 源码 pin：路点级守卫必须存在
    assert.ok(/point\.roomName !== creep\.pos\.roomName[\s\S]{0,120}outerTransitThreat\(point\.roomName\)/.test(source),
        "moveOuterCarrierOnRoad 必须按下一路点房间做 invader 拦截");
}

// ⑤ 已身处途经危险房内：向主房边界退出，不许继续深入（用户 2026-12-04）。
{
    const ctx = loadStation();
    const S = ctx.StationSources;
    ctx.Memory.rooms.E57S29 = {outerInvaderSeen: {n: 2, t: 99990, expireAt: 110000}};
    const creep = makeCreep(ctx, {room: "E57S29", x: 30, y: 25});
    creep.memory.roomName = "E56S29";
    assert.equal(S.outerTransitHold(creep, "E58S29"), true,
        "身在危险途经房 ⇒ 必须接管并退出（不能继续去矿）");
    assert.equal(ctx.__moves.length, 1);
    assert.equal(ctx.__moves[0][3].range, 0, "目标是朝主房的出口格（走出去）");

    // 自己矿房里的危险由撤退政策处理，不走"途经退出"。
    const own = makeCreep(ctx, {room: "E58S29", x: 10, y: 10});
    own.memory.roomName = "E56S29";
    assert.equal(S.outerTransitHold(own, "E58S29"), false, "自己矿房不套用途经退出");
}

// ⑥ 道路移动在危险房内同样退出：不得走向矿区路点。
{
    const ctx = loadStation();
    const S = ctx.StationSources;
    ctx.Memory.rooms.E57S29 = {outerInvaderSeen: {n: 2, t: 99990, expireAt: 110000}};
    S.outerRoadPointOccupied = () => false;
    S.moveToOuterRoadPoint = (creep, task, point) => { creep.__roadPoint = point; return 0; };
    const creep = makeCreep(ctx, {room: "E57S29", x: 21, y: 25});
    creep.memory.roomName = "E56S29";
    const data = {roomName: "E58S29", id: "s1",
        roadPath: [{roomName: "E57S29", x: 21, y: 25}, {roomName: "E58S29", x: 1, y: 25}]};
    const ret = S.moveOuterCarrierOnRoad(creep, {roomName: "E58S29"}, data, 1);
    assert.equal(ret, true);
    assert.equal(creep.__roadPoint, undefined, "危险房内不得继续走向矿区路点");
    assert.equal(ctx.__moves.length >= 1, true, "应发起朝主房边界的退出移动");
    assert.equal(ctx.__moves[ctx.__moves.length - 1][3].range, 0, "退出移动落到出口格");
}

// ⑦ 身处危险途经房且缓存路不可用：入口级检查也必须先退出，不能交给 goTo。
//    旧实现只在走到路点守卫时才检查；path 缺失/端点提前 return false 时会落到
//    调用方的 goTo，重新穿过边界（shard2_78642330_3 在 E48S29/E48S30 横跳）。
{
    const ctx = loadStation();
    const S = ctx.StationSources;
    ctx.Memory.rooms.E57S29 = {outerInvaderSeen: {n: 1, t: 99990, expireAt: 110000}};
    const creep = makeCreep(ctx, {room: "E57S29", x: 30, y: 25});
    creep.memory.roomName = "E56S29";
    const ret = S.moveOuterCarrierOnRoad(creep, {roomName: "E58S29"}, {}, 1);
    assert.equal(ret, true, "危险途经房内即使没有缓存路也必须接管并退出");
    assert.equal(ctx.__moves.length >= 1, true, "应发起朝主房边界的退出移动");
    assert.equal(ctx.__moves[ctx.__moves.length - 1][3].range, 0, "退出移动落到出口格");

    assert.ok(/outerTransitInsideDanger\(creep, task\.roomName\)[\s\S]{0,100}outerTransitExit/.test(source),
        "moveOuterCarrierOnRoad 入口必须有 inside-danger 退出守卫");
}

console.log("outer transit avoidance checks passed");
