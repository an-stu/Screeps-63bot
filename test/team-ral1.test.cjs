/**
 * raL1 死队的旗要清掉（用户 2026-10-13 选 (a)：队伍死了任务即结束，不重生）。
 *
 * 原来 `flag.memory.creepName` 永不清空 ⇒ `execSpawn` 的重建条件 `!creepName` 恒假 ⇒
 * 队伍死了既不重生、旗也永远不清（`raL1_E59S38_1` 里记的爬 34 万 tick 前就死了）。
 * 这段清理逻辑本来就在文件里、被注释在 execSpawn 下方，现在是把它接回调用点。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "modules/team_raL1.js"), "utf8");

function load({ time = 1000, creeps = {}, memory = {}, shard = "shard2" } = {}) {
    const ctx = {
        console: { log() {} },
        Creep: function () {},
        ManagerCreeps: { calcBodyPart: o => o },
        // 模块顶层就用到了部件常量（体型定义），必须加载前就位
        TOUGH: "tough", ATTACK: "attack", RANGED_ATTACK: "ranged_attack",
        HEAL: "heal", MOVE: "move", WORK: "work", CARRY: "carry",
        CLAIM: "claim", OK: 0, ERR_NOT_IN_RANGE: -9,
        BOOST_RES: {
            damage: ["UH", "UHO2", "XUHO2"],
            rangedAttack: ["KH", "KHO2", "XKHO2"],
            fatigue: ["ZH", "ZHO2", "XZHO2"],
            heal: ["LH", "LHO2", "XLHO2"],
        },
        FIND_HOSTILE_CREEPS: 1, FIND_HOSTILE_STRUCTURES: 2,
        FIND_HOSTILE_POWER_CREEPS: 3, FIND_HOSTILE_CONSTRUCTION_SITES: 4,
        FIND_STRUCTURES: 5, FIND_EXIT: 6, LOOK_STRUCTURES: "structure",
        STRUCTURE_CONTAINER: "container", STRUCTURE_WALL: "wall",
        STRUCTURE_POWER_BANK: "powerBank", STRUCTURE_SPAWN: "spawn",
        STRUCTURE_RAMPART: "rampart", STRUCTURE_INVADER_CORE: "invaderCore",
        STRUCTURE_CONTROLLER: "controller", STRUCTURE_ROAD: "road",
        Game: { time, creeps, shard: { name: shard }, map: { getRoomLinearDistance: () => 1 } },
        Memory: Object.assign({ creeps: {} }, memory),
        global: null,
    };
    ctx.global = ctx;
    vm.runInNewContext(src, ctx, { filename: "team_raL1.js" });
    return ctx;
}

function makeFlag({ name = "raL1_E59S38_1", memory = {} } = {}) {
    const calls = [];
    return { name, memory, calls, remove() { calls.push("remove"); } };
}

function makeCrossShardFlag({ name = "raL1_W31N55_crossShard&s3W30N50-s2W30N50_1",
    room = "W30N51", x = 10, y = 6, memory = {} } = {}) {
    const parts = name.split("_");
    return {
        name, memory, pos: { roomName: room, x, y },
        getCrossShardParams() {
            const cs = parts.find(p => p.indexOf("crossShard") === 0);
            return cs ? cs.split("&").slice(1) : [];
        },
        getRoomName() { return parts[1]; },
    };
}

function installCrossStubs(ctx) {
    const captured = { calls: [], logs: [] };
    ctx.ManagerCrossShard = {
        addCrossShardRequest(shard, mission) {
            captured.calls.push({ shard, mission });
            return "shard3:test";
        },
    };
    ctx.StationLab = {
        generatorBoostResTask(data) {
            return { head: () => ({ taskName: "boostCreepBodyPart", data }) };
        },
    };
    ctx.UtilsTask = {
        taskFlag(flag, taskName, regFun, ops = {}) {
            return Object.assign({ taskName, id: flag.name, regFun }, ops);
        },
        taskData(taskName, regFun, ops = {}) {
            return Object.assign({ taskName, regFun }, ops);
        },
    };
    ctx.Logger = { log(...args) { captured.logs.push(args); } };
    return captured;
}

function makeCombatFixture({ currentRoom = "battle", flagRoom = currentRoom, focus, rivalRange = 1 } = {}) {
    const ctx = load();
    const attacks = [];
    const moves = [];
    const flagPos = { x: 20, y: 20, roomName: flagRoom };
    const creepPos = { x: 10, y: 10, roomName: currentRoom };
    const rivalPos = { x: 10 + rivalRange, y: 10, roomName: currentRoom };
    const rival = {
        id: "rival", owner: { username: "enemy" },
        body: [{ type: ctx.RANGED_ATTACK }, { type: ctx.RANGED_ATTACK }, { type: ctx.MOVE }],
        pos: { ...rivalPos, coverRampart: () => false },
    };
    const flag = { name: "raL1_test", memory: {}, pos: flagPos };
    ctx.Game.flags = { mission: flag };
    ctx.Game.getObjectById = id => id === focus?.id ? focus : undefined;
    ctx.RaLCombat = { focus: () => focus, healAlly: () => false };

    const creep = new ctx.Creep();
    creep.name = "fighter";
    creep.body = [{ type: ctx.RANGED_ATTACK, hits: 100 }];
    creep.hits = 1000;
    creep.hitsMax = 1000;
    creep.memory = {};
    creep.room = { name: currentRoom, tower: [], controller: null };
    creep.pos = {
        ...creepPos,
        findClosestByPath(type) { return type === ctx.FIND_HOSTILE_CREEPS ? rival : undefined; },
        findInRange(type, range) {
            const distance = Math.max(Math.abs(this.x - rival.pos.x), Math.abs(this.y - rival.pos.y));
            return type === ctx.FIND_HOSTILE_CREEPS && distance <= range ? [rival] : [];
        },
        isNearTo(target) {
            return Math.max(Math.abs(this.x - target.pos.x), Math.abs(this.y - target.pos.y)) <= 1;
        },
        isEqualTo(target) { return this.x === target.x && this.y === target.y && this.roomName === target.roomName; },
    };
    creep.headTask = () => ({ id: "mission" });
    creep.moveTo = target => { moves.push(target); return ctx.OK; };
    creep.rangedAttack = target => { attacks.push(["ranged", target?.id]); return ctx.OK; };
    creep.rangedMassAttack = () => { attacks.push(["mass"]); return ctx.OK; };
    creep.attack = target => { attacks.push(["melee", target?.id]); return ctx.OK; };
    return { ctx, creep, focus, flag, rival, attacks, moves };
}

{
    // ① 非 _keeper 队、爬已死、spawnTime 久远 → 连续 3 次（防抖）后删旗
    const ctx = load({ time: 10000, creeps: {} });
    const S = ctx.TeamRaL1;
    const f = makeFlag({ memory: { creepName: "shard3_83270106_1", spawnTime: 8000 } });
    assert.equal(S.expireDeadTeamFlag(f), false, "第 1 次查不到还不删（防出生竞态）");
    assert.equal(f.calls.length, 0);
    assert.equal(S.expireDeadTeamFlag(f), false, "第 2 次也不删");
    assert.equal(S.expireDeadTeamFlag(f), true, "连续 3 次确认不在 → 删旗");
    assert.deepEqual(f.calls, ["remove"], "只 remove，不做别的");
}

{
    // ② 爬还活着 → 永远不删，而且计数要清零
    const ctx = load({ time: 10000, creeps: { shard3_83270106_1: { name: "shard3_83270106_1" } } });
    const S = ctx.TeamRaL1;
    const f = makeFlag({ memory: { creepName: "shard3_83270106_1", spawnTime: 8000, missingCnt: 2 } });
    for (let i = 0; i < 5; i++) assert.equal(S.expireDeadTeamFlag(f), false, "活着就不删");
    assert.equal(f.memory.missingCnt, 0, "看到活的就把缺失计数清零");
    assert.equal(f.calls.length, 0);
}

{
    // ③ 防出生竞态：刚 spawn 出来的那一两 tick（spawnTime 很近）不能删
    const ctx = load({ time: 10005, creeps: {} });
    const S = ctx.TeamRaL1;
    const f = makeFlag({ memory: { creepName: "new1", spawnTime: 10000 } });
    for (let i = 0; i < 5; i++) assert.equal(S.expireDeadTeamFlag(f), false,
        "距 spawnTime <10 tick 时一律不删（Game.creeps 可能还没这只爬）");
    assert.equal(f.calls.length, 0);
    // 计数被清零过 → 之后要重新累计 3 次
    assert.equal(f.memory.missingCnt, 0);
}

{
    // ④ `_keeper` 型是常驻队（走清名重生的路）→ 不清旗
    const ctx = load({ time: 10000, creeps: {} });
    const S = ctx.TeamRaL1;
    const f = makeFlag({ name: "raL1_keeper_E59S38_1", memory: { creepName: "dead1", spawnTime: 8000 } });
    for (let i = 0; i < 5; i++) assert.equal(S.expireDeadTeamFlag(f), false, "_keeper 队不清旗");
    assert.equal(f.calls.length, 0);
}

{
    // ⑤ 带 taskId 的队由跨片流程管 → 不清旗
    const ctx = load({ time: 10000, creeps: {} });
    const S = ctx.TeamRaL1;
    const f = makeFlag({ memory: { creepName: "dead1", spawnTime: 8000, taskId: "abc" } });
    for (let i = 0; i < 5; i++) assert.equal(S.expireDeadTeamFlag(f), false, "跨片队不清旗");
    assert.equal(f.calls.length, 0);
}

{
    // ⑥ 没有 creepName（还没派过兵）→ 不管，交给下面的派兵逻辑
    const ctx = load({ time: 10000, creeps: {} });
    const S = ctx.TeamRaL1;
    const f = makeFlag({ memory: {} });
    assert.equal(S.expireDeadTeamFlag(f), false, "没记录爬名 → 不删");
    assert.equal(f.calls.length, 0);
}

{
    // ⑦ 调用点必须真的挂上（只测 helper 抓不到「helper 在、但没人调」）
    const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
    assert.ok(/if \(pro\.expireDeadTeamFlag\(flag\)\) return;/.test(codeOnly),
        "execSpawn 开头必须挂这道清理");
}

{
    // Shared focus owns the attack intent; the existing local rival must not
    // get a second ranged/mass/melee attack from the legacy path.
    const focus = { id: "shared-focus", pos: { x: 12, y: 10, roomName: "battle" } };
    const f = makeCombatFixture({ focus });
    f.creep.raL1();
    assert.deepEqual(f.attacks, [["ranged", "shared-focus"]]);
}

{
    // Shared combat must not replace the mission's movement when the creep is
    // still travelling through another room.
    const focus = { id: "shared-focus", pos: { x: 12, y: 10, roomName: "battle" } };
    const f = makeCombatFixture({ currentRoom: "battle", flagRoom: "mission", focus });
    f.creep.raL1();
    assert.deepEqual(f.attacks, [["ranged", "shared-focus"]]);
    assert.deepEqual(f.moves, [f.flag.pos]);
}

{
    // With no shared volley, the legacy single-target ranged shot still fires.
    const f = makeCombatFixture({ rivalRange: 3 });
    f.creep.raL1();
    assert.deepEqual(f.attacks, [["ranged", "rival"]]);
}

// Cross-shard dispatch: the flag lives on the target shard, but the spawn
// request must go to the shard named by the route's first waypoint. The target
// is flag.pos.roomName, so any room the user places the flag in is valid.
{
    const ctx = load();
    ctx.log = () => {};
    const captured = installCrossStubs(ctx);
    const flag = makeCrossShardFlag({ room: "W30N51", x: 10, y: 6 });
    ctx.TeamRaL1.execSpawnCrossShard(flag, ["move"], { XKHO2: 30 });
    assert.equal(captured.calls.length, 1);
    const { shard, mission } = captured.calls[0];
    assert.equal(shard, "shard3", "must dispatch to the route origin shard, not hardcoded shard2");
    assert.equal(mission.data.spawnRoom, "W31N55");
    assert.equal(mission.data.targetRoomName, "W30N51", "target is the flag's actual room");
    assert.equal(mission.data.tasks[0].id, flag.name);
    assert.equal(mission.data.tasks[1].taskName, "moveCrossShardByPath");
    assert.equal(mission.data.tasks[1].path[0].roomName, "W30N50");
    assert.equal(mission.data.tasks[2].taskName, "boostCreepBodyPart");
    assert.equal(flag.memory.taskId, "shard3:test");
    assert.equal(captured.logs.length, 0);
}

{
    // Same route id, different flag rooms: W30N52 must not be special.
    const ctx = load();
    ctx.log = () => {};
    const captured = installCrossStubs(ctx);
    for (const [room, x, y] of [["W30N51", 10, 6], ["W30N52", 3, 18], ["W29N51", 25, 25]]) {
        const flag = makeCrossShardFlag({ room, x, y });
        ctx.TeamRaL1.execSpawnCrossShard(flag, ["move"]);
        assert.equal(captured.calls.at(-1).shard, "shard3");
        assert.equal(captured.calls.at(-1).mission.data.targetRoomName, room);
    }
}

{
    // A flag on the wrong shard cannot find itself after the last crossing.
    const ctx = load({ shard: "shard3" });
    const captured = installCrossStubs(ctx);
    const flag = makeCrossShardFlag({ room: "W30N51", x: 10, y: 6 });
    ctx.TeamRaL1.execSpawnCrossShard(flag, ["move"]);
    assert.equal(captured.calls.length, 0);
    assert.equal(flag.memory.taskId, undefined);
    assert.ok(captured.logs.some(a => String(a.join(" ")).includes("destination")));
}

{
    // Unknown route: no request, explicit path error.
    const ctx = load();
    ctx.log = () => {};
    const captured = installCrossStubs(ctx);
    const flag = makeCrossShardFlag({
        name: "raL1_W31N55_crossShard&s3W30N51-s2W30N51_1", room: "W30N51",
    });
    delete ctx.global.pathData["s3W30N51-s2W30N51"];
    ctx.TeamRaL1.execSpawnCrossShard(flag, ["move"]);
    assert.equal(captured.calls.length, 0);
    assert.ok(captured.logs.some(a => String(a.join(" ")).includes("path error")));
}

{
    // Memory.pathData persists custom portal coordinates across global resets.
    const ctx = load({ memory: { pathData: {
        "s3W30N50-s2W30N50": { path: [{ shard: "shard3", roomName: "W30N50", x: 31, y: 9 }] },
    } } });
    const captured = installCrossStubs(ctx);
    const flag = makeCrossShardFlag({ room: "W30N51", x: 10, y: 6 });
    ctx.TeamRaL1.execSpawnCrossShard(flag, ["move"]);
    assert.equal(captured.calls[0].shard, "shard3");
    assert.equal(captured.calls[0].mission.data.tasks[1].path[0].x, 31);
    assert.equal(captured.calls[0].mission.data.targetRoomName, "W30N51");
}

{
    // Target shard has combat paused but crossShard enabled: execCrossShard
    // must dispatch cross-shard flags only, never local RaL flags.
    const ctx = load();
    ctx.taskDispatchThrottle = false;
    const captured = installCrossStubs(ctx);
    const cross = makeCrossShardFlag({ room: "W30N51", x: 10, y: 6 });
    const local = makeFlag({ name: "raL1_W30N51_1", memory: {} });
    ctx.ManagerFlags = {
        getFlagsByPrefix(prefix) { return prefix === "raL1" ? [cross, local] : []; },
    };
    ctx.TeamRaL1.execCrossShard();
    assert.equal(captured.calls.length, 1, "only cross-shard flags are dispatched");
    assert.equal(captured.calls[0].shard, "shard3");
    assert.equal(captured.calls[0].mission.data.targetRoomName, "W30N51");
}

{
    // _keeper 跨 shard 提前量防空档（TTL <= 750 触发补单，replacedFor 防重复发单）
    const ctx = load();
    ctx.log = () => {};
    const captured = installCrossStubs(ctx);
    ctx.Game.creeps = { c1: { name: "c1", ticksToLive: 740 } };
    const f1 = makeCrossShardFlag({
        name: "raL1_W31N55_crossShard&s3W30N50-s2W30N50_keeper_1",
        room: "W31N50", x: 2, y: 31,
        memory: { creepName: "c1", spawnTime: 9000, taskId: "old_1" },
    });
    ctx.Game.time = 10000;
    ctx.TeamRaL1.execSpawnCrossShard(f1, ["move"]);
    assert.equal(captured.calls.length, 1, "should trigger early replacement before TTL expires");
    assert.equal(f1.memory.replacedFor, "c1", "should record replacedFor to prevent duplicate requests");

    // 下一 tick 仍是同一只老爬 → 不得重复发单
    ctx.Game.time = 10001;
    ctx.Game.creeps.c1.ticksToLive = 739;
    ctx.TeamRaL1.execSpawnCrossShard(f1, ["move"]);
    assert.equal(captured.calls.length, 1, "must not double-spawn for the same live creep");

    // 战损早死且 elapsed >= 800 → 自动重发
    delete ctx.Game.creeps.c1;
    ctx.Game.time = 10850;
    ctx.TeamRaL1.execSpawnCrossShard(f1, ["move"]);
    assert.equal(captured.calls.length, 2, "should respawn dead keeper after transit window");

    // 兜底：新爬在途失联，老爬 TTL <= 200 且 elapsed >= 700 → 清 creepName 重试
    ctx.Game.creeps.c2 = { name: "c2", ticksToLive: 190 };
    const f2 = makeCrossShardFlag({
        name: "raL1_W31N55_crossShard&s3W30N50-s2W30N50_keeper_1",
        room: "W31N50", x: 2, y: 31,
        memory: { creepName: "c2", replacedFor: "c2", spawnTime: 10000, taskId: "stuck_2" },
    });
    ctx.Game.time = 10750;
    ctx.TeamRaL1.execSpawnCrossShard(f2, ["move"]);
    assert.equal(captured.calls.length, 3, "should retry if replacement failed to arrive");
    assert.equal(f2.memory.creepName, undefined);
}

{
    // _keeper 一体机在中立通道房空闲时默认贴近 terminalNode（range: 1），节点随机重生无需挪旗
    const raSrc = fs.readFileSync(path.join(__dirname, "../modules/team_raL1.js"), "utf8");
    const fnStart = raSrc.indexOf("Creep.prototype.raL1=function () {");
    const fnEnd = raSrc.indexOf("\nlet pro = {", fnStart);
    assert.ok(fnStart > 0 && fnEnd > fnStart);
    const moves = [];
    const nodePos = {x: 41, y: 7, roomName: "W31N52"};
    const mkRoom = (owner) => ({
        name: "W31N52",
        controller: owner ? {owner: {username: owner}} : undefined,
        tower: [],
        find: (t, opts) => t === "structures" ? [{structureType: "terminalNode", pos: nodePos}] : [],
    });
    const runRaL1 = (flagName, owner) => {
        moves.length = 0;
        const flag = {name: flagName, pos: {x: 29, y: 1, roomName: "W31N52", lookFor: () => []}, memory: {}};
        const room = mkRoom(owner);
        const creep = {
            room, hits: 5000, hitsMax: 5000, body: [{type: "ranged_attack", hits: 100}, {type: "heal", hits: 100}],
            memory: {},
            pos: {
                x: 29, y: 1, roomName: "W31N52",
                findClosestByPath: () => undefined,
                findInRange: () => Object.assign([], {head: () => undefined}),
                isEqualTo: p => p.x === 29 && p.y === 1,
                inRangeTo: (p, r) => Math.max(Math.abs(p.x - 29), Math.abs(p.y - 1)) <= r,
                coverRampart: () => false,
            },
            headTask: () => ({id: flagName}),
            heal() {},
            moveTo(pos, opts) { moves.push([pos.x, pos.y, opts?.range]); return 0; },
        };
        const ctx = vm.createContext({
            Creep: {prototype: {}},
            Game: {time: 100, flags: {[flagName]: flag}, getObjectById: () => undefined},
            global: {},
            FIND_STRUCTURES: "structures", FIND_HOSTILE_STRUCTURES: "h_struct", FIND_HOSTILE_CREEPS: "h_creep",
            FIND_HOSTILE_POWER_CREEPS: "h_pc", FIND_HOSTILE_CONSTRUCTION_SITES: "h_site", FIND_EXIT: "exit",
            LOOK_STRUCTURES: "l_struct", STRUCTURE_CONTAINER: "container", STRUCTURE_WALL: "wall",
            STRUCTURE_RAMPART: "rampart", STRUCTURE_POWER_BANK: "pb", STRUCTURE_SPAWN: "spawn",
            STRUCTURE_INVADER_CORE: "ic", STRUCTURE_CONTROLLER: "ctrl",
            RANGED_ATTACK: "ranged_attack", ATTACK: "attack", HEAL: "heal", TOUGH: "tough", OK: 0,
            ERR_NOT_IN_RANGE: -9, raL1Target: "", isCpuFeatureEnabled: () => false,
        });
        vm.runInContext(raSrc.slice(fnStart, fnEnd), ctx);
        ctx.Creep.prototype.raL1.call(creep);
        return moves.slice();
    };
    const neutralFlag = "raL7_W31N55_crossShard&s3W30N50-s2W30N50_keeper_1";
    assert.deepEqual(runRaL1(neutralFlag, null), [[41, 7, 1]], "neutral _keeper must guard terminalNode at range 1");
    assert.deepEqual(runRaL1(neutralFlag, "enemyPlayer"), [], "enemy-owned room must keep flag position instead of terminalNode");
}

console.log("raL1 dead-team flag checks passed");
console.log("raL1 cross-shard dispatch checks passed");

{
    const ctx=load();
    const flag=makeCrossShardFlag({name:"raL1_W33N55_crossShard&s3W30N50-s2W30N50_keeper_2",
        memory:{spawnRooms:["A","B"]}});
    ctx.Game.flags={[flag.name]:flag};
    const calls=installCrossStubs(ctx);
    ctx.TeamRaL1.execSpawnCrossShard(flag,["move"],{XKHO2:660});
    const data=calls.calls[0].mission.data;
    assert.deepEqual(data.keeperRooms,["A","B"]);
    ctx.Game.creeps.young={name:"young",ticksToLive:990};
    flag.memory.creepName="young";
    ctx.Creep.prototype.registerRaL1.call({name:"old",ticksToLive:50,headTask:()=>({id:flag.name})});
    assert.equal(flag.memory.creepName,"young");
    const mk=name=>({name,my:true,controller:{level:8},storage:{store:{energy:90000}},
        spawn:[1,2,3].map(id=>({id,isActive:()=>true})),getEnergyAvailable:()=>12000});
    const {A,B}=ctx.Game.rooms={A:mk("A"),B:mk("B")};
    ctx.Utils={getBodyEnergyNeed:()=>6860};
    ctx.StationLab.boostAble=r=>!r.short;
    ctx.StationHive={trySpawn:r=>r.name};
    vm.runInNewContext("{"+fs.readFileSync(path.join(root,"modules/manager_missions.js"),"utf8")+"}",ctx);
    const spawn=()=>ctx.missionFunc.spawnCreepCressShard(data);
    ctx.Game.creeps.old={ticksToLive:1200,memory:{role:"raL1",tasks:[{id:flag.name},{taskName:"moveCrossShardByPath"}]}};
    assert.equal(spawn(),true);
    ctx.Game.creeps.old.memory.tasks[0].id="different";
    A.spawn[0].spawning=true;
    assert.equal(spawn(),"B");
    A.short=true;
    assert.equal(spawn(),false);
    A.short=false;
    A.spawn[1].spawning=true;
    assert.equal(spawn(),false);
    A.spawn[1].spawning=false;
    assert.equal(spawn(),"A");
    assert.equal(spawn(),false);
}
{
    const ctx=load();
    const name="raL1_keeper_test";
    const pos=(x,y)=>({x,y,roomName:"W30N51",getDirectionTo:()=>7});
    ctx.Game.flags={[name]:{name,pos:pos(10,10),memory:{}}};
    const enemy=(x,type)=>({pos:pos(x,10),body:[{type,hits:100}],hits:1000});
    const decoy=enemy(6,"heal"), breaker=enemy(9,"attack");
    const room={name:"W30N51",_terminalNode:null,find:()=>[{pos:pos(10,10)}],
        getHostileCreeps:()=>[decoy,breaker]};
    const shots=[],moves=[];
    const c={room,pos:pos(6,10),headTask:()=>({id:name}),body:[{type:"ranged_attack",hits:100}],
        rangedAttack:t=>shots.push(t),moveTo:t=>moves.push(t),move:d=>moves.push(d)};
    const run=()=>ctx.Creep.prototype.raL1.call(c);
    run();
    assert.equal(shots[0],breaker);
    assert.equal(moves.length,0);
    ctx.PathFinder={search:()=>({path:[pos(6,10)]})};
    c.pos=pos(7,10);
    run();
    assert.deepEqual(moves,[7]);
    room._nodeThreats=null;
    room.getHostileCreeps=()=>[decoy];
    run();
    assert.equal(moves[1],room._terminalNode.pos);
}

{
    const ctx=load();
    const capture=installCrossStubs(ctx);
    const flag=makeCrossShardFlag({name:"raL1_W33N55_crossShard&s3W30N50-s2W30N50_keeper_3",
        memory:{nodeReserve:true}});
    const order=()=>ctx.TeamRaL1.execSpawnCrossShard(flag,["move"]);
    ctx.Game.rooms={};
    order();
    const node={hits:1300000};
    ctx.Game.rooms.W30N51={find:()=>[node]};
    order();
    assert.equal(capture.calls.length,0);
    node.hits++;
    order(); order();
    assert.equal(capture.calls.length,1);
    ctx.Game.time+=2000;
    node.hits=1200000;
    order();
    assert.equal(capture.calls.length,1);
}
{
    const ctx=load();
    const id="raL1_keeper_post";
    const pos=(x,y)=>({x,y,roomName:"W31N50",walkable:()=>true});
    const anchor=pos(2,31), spare=pos(2,32);
    anchor.nearPos=()=>[pos(0,31),spare];
    ctx.Game.flags={[id]:{name:id,pos:anchor,memory:{}}};
    const room={name:"W31N50",_terminalNode:{pos:pos(1,32)},getHostileCreeps:()=>[]};
    const moves=[];
    const c={room,pos:pos(0,31),body:[{type:"ranged_attack",hits:100}],headTask:()=>({id}),
        moveTo:(p,opts)=>moves.push([p,opts.range,opts.ignoreCreeps])};
    const run=()=>ctx.Creep.prototype.raL1.call(c);
    run();
    c.pos=pos(4,31);
    run();
    assert.deepEqual(moves,[[anchor,0,false],[spare,0,false]]);
    c.room={name:"W30N50"};
    run();
    assert.deepEqual(moves[2],[anchor,1,false]);
}
