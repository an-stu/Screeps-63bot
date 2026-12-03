// 核弹防御（用户 2026-12-04）：shard2/W31N51 被 W34N53 核弹瞄准 (38,37)。
// 规则（官方文档 + wiki）：落地时房里所有 creep 被抹掉（无视 rampart）；
// 结构伤害 中心 10M / 5x5 周边 5M —— 但**rampart 会吸收伤害、保住其上的
// 建筑**，所以关键是把落点 5x5 内建筑上的 rampart 修到抗伤阈值以上。
//
// 本测试锁定：
//   ① station_defense.nukeEvacTick：落地前 120 tick 全员撤到相邻房；
//   ② civilianSpawnPaused / nukeEvacActive：临近落地暂停民用补员；
//   ③ station_tower：和平期塔每 tick 优先抢修 5x5 内低于阈值
//      （中心 12M / 周边 6M 余量）的 rampart。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");

function makePos(x, y, roomName = "W31N51") {
    return {x, y, roomName,
        getRangeTo(t) { const o = t.pos || t;
            return Math.max(Math.abs(this.x - o.x), Math.abs(this.y - o.y)); },
        isEqualTo(t) { const o = t.pos || t;
            return this.x === o.x && this.y === o.y && this.roomName === o.roomName; }};
}

function loadDefense() {
    const source = fs.readFileSync(path.join(root, "modules/station_defense.js"), "utf8");
    const ctx = {
        console: {log() {}},
        Creep: function () {},
        STRUCTURE_RAMPART: "rampart",
        STRUCTURE_TOWER: "tower",
        STRUCTURE_SPAWN: "spawn",
        STRUCTURE_EXTENSION: "extension",
        FIND_MY_STRUCTURES: 105,
        FIND_HOSTILE_CREEPS: 106,
        FIND_NUKES: 117,
        FIND_EXIT_TOP: 1, FIND_EXIT_RIGHT: 3, FIND_EXIT_BOTTOM: 5, FIND_EXIT_LEFT: 7,
        ATTACK: "attack", RANGED_ATTACK: "ranged_attack",
        RESOURCE_ENERGY: "energy",
        ERR_NO_PATH: -2, ERR_NOT_IN_RANGE: -9, ERR_BUSY: -4,
        RoomPosition: function (x, y, roomName) {
            this.x = x; this.y = y; this.roomName = roomName;
            this.getRangeTo = t => Math.max(Math.abs(this.x - (t.pos || t).x),
                Math.abs(this.y - (t.pos || t).y));
            this.isEqualTo = t => this.x === (t.pos || t).x && this.y === (t.pos || t).y
                && this.roomName === (t.pos || t).roomName;
        },
        PathFinder: {CostMatrix: class { constructor() { this.values = new Map(); }
            set(x, y, v) { this.values.set(x + "," + y, v); } get(x, y) { return this.values.get(x + "," + y) || 0; }
            clone() { const c = new this.constructor(); c.values = new Map(this.values); return c; } }},
        Game: {time: 1000, cpu: {bucket: 10000}, shard: {name: "shard2"}, rooms: {},
            map: {describeExits: () => ({1: "W31N52", 7: "W30N51"})}},
        Memory: {marketSettings: {}, rooms: {}},
        global: null,
    };
    ctx.global = ctx;
    ctx.RoomPosition.prototype.walkable = () => true;
    ctx.Creep.prototype.originMoveTo = function (target, options) {
        this.nativeMoveToCalls = this.nativeMoveToCalls || [];
        this.nativeMoveToCalls.push({target, options});
        return 0;
    };
    ctx.Creep.prototype.moveTo = function (...args) { return this.originMoveTo(...args); };
    ctx.Creep.prototype.$moveTo = function (...args) { return this.originMoveTo(...args); };
    ctx.Creep.prototype.move = function () { return 0; };
    ctx.Creep.prototype.pull = function () { return 0; };
    vm.runInNewContext(`Array.prototype.head = function () { return this.length ? this[0] : undefined; };`, ctx);
    vm.runInNewContext(source, ctx, {filename: "station_defense.js"});
    return ctx;
}

function makeRoom(ctx, {nukes = [], hostiles = []} = {}) {
    const room = {
        name: "W31N51", my: true, memory: {},
        storage: {pos: makePos(38, 37), store: {energy: 60000}},
        getHostileCreeps: () => hostiles,
        creeps: () => [],
        tower: [], spawn: [], extension: [],
        find(type) {
            if (type === ctx.FIND_NUKES) return nukes;
            if (type === ctx.FIND_EXIT_TOP) return [makePos(25, 0)];
            if (type === ctx.FIND_EXIT_LEFT) return [makePos(0, 25)];
            if (type === ctx.FIND_MY_STRUCTURES) return [];
            if (type === ctx.FIND_HOSTILE_CREEPS) return hostiles;
            return [];
        },
    };
    ctx.Game.rooms[room.name] = room;
    ctx.Memory.rooms[room.name] = room.memory;
    return room;
}

function makeCreep(ctx, room, x, y, role = "worker") {
    const creep = new ctx.Creep();
    Object.assign(creep, {
        name: role + "-1", memory: {role, roomName: room.name, tasks: []},
        room, spawning: false, pos: makePos(x, y),
        store: {energy: 500, getCapacity: () => 550, getFreeCapacity: () => 50},
        ticksToLive: 1000,
        lastTask: () => null, lastTaskObj: () => null,
    });
    return creep;
}

// ① 核弹临近 ⇒ 全员撤到最近出口对应的相邻房；平时不打扰。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const room = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 100}]});
    const creep = makeCreep(ctx, room, 30, 10);
    assert.equal(S.nukeEvacTick(creep), true, "timeToLand≤120 必须撤离");
    assert.equal(creep.nativeMoveToCalls.length, 1);
    assert.equal(creep.nativeMoveToCalls[0].target.roomName, "W31N52",
        "向北最近 ⇒ 撤到北侧相邻房");

    const far = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 5000}]});
    const calm = makeCreep(ctx, far, 30, 10);
    assert.equal(S.nukeEvacTick(calm), false, "还早则不打扰（正常任务继续）");

    // 非特殊房不套用。
    const other = {name: "E56S29", my: true, memory: {}, find: () => []};
    ctx.Game.rooms.E56S29 = other;
    const normal = makeCreep(ctx, other, 10, 10);
    normal.memory.roomName = "E56S29";
    assert.equal(S.nukeEvacTick(normal), false, "普通房不撤离");
}

// ② 临近落地暂停民用补员。
{
    const ctx = loadDefense();
    const S = ctx.StationDefense;
    const room = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 60}]});
    assert.equal(S.nukeEvacActive(room), true, "nukeEvacActive 为 true");
    assert.equal(S.civilianSpawnPaused(room), true, "临近落地暂停民用补员");
    const far = makeRoom(ctx, {nukes: [{pos: makePos(38, 37), timeToLand: 9000}]});
    assert.equal(S.nukeEvacActive(far), false);
    assert.equal(S.civilianSpawnPaused(far), false, "平时不暂停");
}

// ③ 塔抢修：落点 5x5 内低于阈值的 rampart 每 tick 优先修；达标后不再抢修。
{
    const source = fs.readFileSync(path.join(root, "modules/station_tower.js"), "utf8");
    function loadTower(ramp) {
        const repaired = [];
        const tower = {
            id: "t1", _used: false, store: {energy: 900},
            attack: () => 0, heal: () => 0,
            repair: t => { repaired.push([t.id, t.hits]); return 0; },
            getDamageTo: () => 600,
        };
        const room = {
            name: "W31N51", memory: {}, tower: [tower],
            getHostileCreeps: () => [],
            getStructures: () => [],
            hashCode: () => 1,
            find: type => type === "FIND_NUKES" ? [{pos: makePos(38, 37), timeToLand: 40000}] : [],
            lookForAt: (lookType, x, y) => x === 38 && y === 37 ? [ramp] : [],
        };
        const ctx = {
            console: {log() {}},
            global: null,
            Game: {time: 1000, shard: {name: "shard2"}, getObjectById: () => null, _injuredRoomTick: {}},
            Memory: {rooms: {W31N51: {}}},
            Creep: function () {}, StructureTower: function () {},
            FIND_NUKES: "FIND_NUKES", LOOK_STRUCTURES: "structures",
            STRUCTURE_RAMPART: "rampart", STRUCTURE_WALL: "constructedWall", STRUCTURE_ROAD: "road",
            RESOURCE_ENERGY: "energy",
            isCpuFeatureEnabled: () => false,
            StationDefense: {checkSafeMode: () => {}},
            Utils: {decodePosArray: () => []},
            WarDamageCal: {calTowerDamage: () => 600},
            _: {values: o => Object.values(o || {}), keys: o => Object.keys(o || {})},
        };
        ctx.global = ctx;
        vm.runInNewContext(`Array.prototype.head = function () { return this.length ? this[0] : undefined; };
Array.prototype.minBy = function (f) { return this.reduce((b, x) => b === undefined || f(x) < f(b) ? x : b, undefined); };`, ctx);
        vm.runInNewContext(source, ctx, {filename: "station_tower.js"});
        ctx.StationTower.update(room);
        ctx.StationTower.exec(room);
        return repaired;
    }

    const low = {id: "ramp-center", structureType: "rampart", my: true, pos: makePos(38, 37),
        hits: 3000000, hitsMax: 30000000};
    const repaired = loadTower(low);
    assert.deepEqual(repaired, [["ramp-center", 3000000]],
        "落点中心 rampart 未到 12M ⇒ 塔每 tick 抢修");

    const safe = {id: "ramp-center", structureType: "rampart", my: true, pos: makePos(38, 37),
        hits: 13000000, hitsMax: 30000000};
    assert.deepEqual(loadTower(safe), [], "达到抗伤阈值后不再抢修（回日常维护）");
}

console.log("nuke defense checks passed");
