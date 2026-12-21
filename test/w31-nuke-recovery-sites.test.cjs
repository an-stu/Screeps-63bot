/**
 * W31N51 核弹重建期的工地顺序（用户 2026-12-17）：
 *   核弹落地前：不修建爆区里的核心（deferNukeRebuild 拦工地），先补 container/link/
 *              extractor/lab 等外围与基础设施；
 *   核弹落地后：立刻 terminal → storage，再补其余核心；
 *   修墙：重建期（safeRecovery）也把 rampart 修到目标（W31N51 只有 2~2.6 万，
 *        目标 29M / 外围 39M），不再只修 2 万以下的薄墙。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const plannerSource = fs.readFileSync(path.join(root, "modules/manager_autoPlanner.js"), "utf8");
const workSource = fs.readFileSync(path.join(root, "modules/station_work.js"), "utf8");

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

const p = (x, y) => ({ x, y });

// ── 1. tryCurrentBlueprintTier 按核弹阶段选序 ───────────────────────────────
{
    const queue = extractMethod(plannerSource, "tryCurrentBlueprintTier(room) {").replace(/\bpro\./g, "testPlanner.");
    let nukes = [{ pos: p(39, 37) }];
    const sandbox = {
        MIN_CPU: false,
        FIND_MY_SPAWNS: "mySpawns",
        CONTROLLER_STRUCTURES: {
            spawn: { 7: 2 }, extension: { 7: 50 }, tower: { 7: 3 }, storage: { 7: 1 }, terminal: { 7: 1 },
            container: { 7: 5 }, link: { 7: 4 }, extractor: { 7: 1 }, lab: { 7: 6 },
        },
        MAX_CONSTRUCTION_SITES: 100,
        Game: { time: 100, cpu: { bucket: 9000 } },
        Utils: { decodeLayoutPositions: v => v },
        StationWork: { nukesInRoom: () => nukes },
        testPlanner: {},
    };
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInNewContext(`testPlanner.tryCurrentBlueprintTier=function${queue.slice(queue.indexOf("("))};`, sandbox);
    const tried = [];
    let blockCore = false;   // 模拟 deferNukeRebuild：爆区里的核心工地建不出来
    sandbox.testPlanner.tryCreateStructs = (room, map, type) => {
        tried.push(type);
        if (blockCore && ["extension", "terminal", "storage"].includes(type)) return;
        if ((room._construct_builed || 0) < room._blueprintTierSiteCeiling)
            room._construct_builed = (room._construct_builed || 0) + 1;
    };
    const makeRoom = () => {
        const sites = Array.from({ length: 24 }, (_, i) => ({ structureType: "road", pos: p(37 + i % 10, 20) }));
        const room = {
            my: true, level: 7, hashCode: () => 0,
            memory: { safeRecovery: true, structMap: {
                container: [], link: [p(36, 8)], extractor: [], lab: [p(33, 35)],
                tower: [], extension: [p(38, 35)], terminal: [p(39, 38)], storage: [p(38, 37)],
            } },
            constructionSite: sites, spawn: [{ pos: p(34, 34) }, { pos: p(42, 37) }],
            find: type => (type === "mySpawns" ? room.spawn : []),
        };
        return room;
    };

    // 落地前：先 link/lab 等基础设施；核心（extension/terminal/storage）在爆区里建不出来。
    blockCore = true;
    const before = makeRoom();
    sandbox.Game._blueprintTierSiteCount = 0;
    const r1 = sandbox.testPlanner.tryCurrentBlueprintTier(before);
    assert.ok(tried.includes("link") && tried.includes("lab"), "核弹落地前先排 link/lab 等非核心");
    assert.ok(tried.indexOf("link") < tried.indexOf("extension"), "基础设施先于 extension");
    assert.equal(r1.placed, 2, "link + lab 两个工地（核心被 defer 拦住）");

    // 落地后（核弹已不在房间）：立刻 terminal → storage，再轮到 extension。
    nukes = []; tried.length = 0; blockCore = false;
    const after = makeRoom();
    sandbox.Game._blueprintTierSiteCount = 0;
    const r2 = sandbox.testPlanner.tryCurrentBlueprintTier(after);
    assert.deepEqual(tried.slice(0, 3), ["terminal", "storage", "extension"],
        "核弹落地后立刻 terminal，然后 storage，再补其余");
    assert.equal(r2.placed, 3);
    assert.ok(!tried.includes("link"), "已有工地的类型不再重复尝试");
}

// ── 2. recoveryRepair：重建期按修复目标（而不是 2 万）修墙 ────────────────────
{
    const sandbox = {
        Creep: function () {}, ERR_NOT_IN_RANGE: -9,
        Game: { time: 1 },
        // W31N51 的修复目标（含外围加成前的基础值 29M）
        StationDefense: { repairTargetForWall: () => 29000000 },
    };
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInNewContext(`(function(){${workSource}\n})()`, sandbox, { filename: "station_work.js" });
    const W = sandbox.StationWork;
    const pos = p(45, 28);
    const room = {
        name: "W31N51", my: true, memory: { safeRecovery: true },
        controller: { safeMode: 100 },
        getHostileCreeps: () => [],
        spawn: [{ hits: 5000, hitsMax: 5000, pos: p(34, 34) }],
        tower: [],
        rampart: [
            { id: "blast", hits: 100, hitsMax: 100e6, pos: p(39, 38) },
            { id: "thin", hits: 25000, hitsMax: 100e6, pos },
            { id: "ok", hits: 40000, hitsMax: 100e6, pos: p(31, 31) },
        ],
        find: () => [], _nukeCache: [{ pos: p(39, 37) }],
    };
    // inNukeBlast 用 room.find(FIND_NUKES)：这里直接给它一个缓存，测试 25k 墙（>2 万）
    // 在重建期也会被修到 29M/39M 目标。
    const origNukes = W.nukesInRoom;
    W.nukesInRoom = r => r._nukeCache;
    let target;
    const worker = { name: "w", room, store: { energy: 100 }, repair: s => { target = s; return 0; } };
    assert.ok(W.recoveryRepair(worker), "25k 的 rampart 低于 29M 目标，必须修");
    assert.equal(target.id, "thin", "修最薄的目标墙（爆区里的 100 血墙跳过）");
    delete room._recoveryRepairer;
    room.level=7;
    room.constructionSite=[{structureType:"road",pos:p(35,36)}];
    Object.assign(worker,{pos:{roomName:room.name},lastTask:()=>({taskName:"buildConst"})});
    const second={...worker,name:"second",store:{energy:0}};
    room.creeps=()=>[worker,second];
    assert.equal(W.recoveryRepair(worker),false,"a lone loaded builder must keep building");
    second.store.energy=200;
    sandbox.FIND_STRUCTURES="structures";
    const road={structureType:"road",pos:p(33,31),hits:1100,hitsMax:5000};
    room.find=()=>[{...road,pos:p(39,37),hits:1},road];
    room.constructionSite.unshift({structureType:"terminal",pos:p(33,33)},
        {structureType:"road",pos:p(39,37)});
    delete room._recoveryAny;
    second.build=s=>{target=s;return 0};
    assert.ok(W.recoveryRepair(second));
    assert.equal(target,road,"repair damaged haul route outside blast first");
    delete room._recoveryRepairer;
    road.hits=3000;
    assert.ok(W.recoveryRepair(second));
    assert.equal(target,room.constructionSite[2],"spare worker paves safe roads alongside terminal");
    assert.equal(W.recoverySite(room).structureType,"road");
    const after={...room,_nukeCache:[],rampart:room.rampart.slice(1),find:()=>[road]};
    delete after._recoveryAny;
    delete after._recoveryRepairer;
    assert.equal(W.recoverySite(after).structureType,"terminal");
    assert.ok(W.recoveryRepair({...second,room:after}));
    assert.equal(target,room.constructionSite[1],"rebuild blast roads after impact");
    delete room._recoveryRepairer;
    room.constructionSite.pop();
    assert.ok(W.recoveryRepair(second));
    assert.equal(target,road);
    delete room._recoveryRepairer;
    road.hits=5000;
    assert.ok(W.recoveryRepair(second));
    assert.equal(target.id,"thin");
    delete room._recoveryRepairer;
    room.rampart[1].hits=500;
    assert.ok(W.recoveryRepair(worker),"critical cover takes precedence");
    W.nukesInRoom = origNukes;
}
{
    // 没有 StationDefense 时退回原来的 2 万薄墙阈值（测试环境兼容）。
    const sandbox = { Creep: function () {}, ERR_NOT_IN_RANGE: -9, Game: { time: 1 } };
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInNewContext(`(function(){${workSource}\n})()`, sandbox, { filename: "station_work.js" });
    const W = sandbox.StationWork;
    const room = {
        name: "W31N51", my: true, memory: { safeRecovery: true }, controller: { safeMode: 100 },
        getHostileCreeps: () => [], spawn: [], tower: [], find: () => [],
        rampart: [{ id: "thin", hits: 15000, hitsMax: 100e6, pos: p(31, 31) }],
    };
    let target;
    const worker = { name: "w", room, store: { energy: 100 }, repair: s => { target = s; return 0; } };
    assert.ok(W.recoveryRepair(worker), "无 Defense 时 <2 万薄墙仍按原逻辑修");
    assert.equal(target.id, "thin");
}

{
    // After storage + terminal exist, one loaded worker must keep building
    // remaining safe sites while spare loaded workers repair outer ramparts.
    const sandbox = {
        Creep: function () {}, ERR_NOT_IN_RANGE: -9,
        Game: { time: 1 },
        StationDefense: {
            repairTargetForWall: () => 39000000,
            workerTarget: () => 4,
            specialConfig: () => ({ perimeterTiles: new Set(["45,28", "31,31"]) }),
        },
    };
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInNewContext(`(function(){${workSource}\n})()`, sandbox, { filename: "station_work.js" });
    const W = sandbox.StationWork;
    const outer = { id: "outer", hits: 30001, hitsMax: 100e6, pos: p(45, 28) };
    const core = { id: "core", hits: 20001, hitsMax: 100e6, pos: p(37, 31) };
    const room = {
        name: "W31N51", my: true, level: 7,
        memory: { safeRecovery: true },
        controller: { safeMode: 100 },
        getHostileCreeps: () => [],
        spawn: [{ hits: 5000, hitsMax: 5000, pos: p(34, 34) }],
        storage: { pos: p(38, 37) }, terminal: { pos: p(39, 38) },
        tower: [], rampart: [core, outer],
        constructionSite: [{ my: true, structureType: "lab", pos: p(34, 36) }],
        find: () => [], _nukeCache: [],
    };
    W.nukesInRoom = r => r._nukeCache;
    let target;
    const worker = { name: "w1", room, store: { energy: 500 }, pos: { roomName: room.name },
        lastTask: () => ({ taskName: "buildConst" }),
        repair: s => { target = s; return 0; } };
    const mate = { name: "w2", room, store: { energy: 500 }, pos: { roomName: room.name },
        lastTask: () => ({ taskName: "buildConst" }),
        repair: s => { target = s; return 0; } };
    room.creeps = () => [worker, mate];
    assert.equal(W.recoveryRepair(worker), false,
        "first loaded builder keeps working on the remaining safe site after storage exists");
    assert.equal(W.recoveryRepair(mate), false,
        "all loaded builders finish buildings before outer walls");
    room._nukeCache=[{pos:p(39,38)}];
    sandbox.StationDefense.nukeRepairActive=()=>true;
    sandbox.StationDefense.firstWallNeedingRepair=()=>({id:"shield",pos:p(39,38),hits:900000});
    assert.ok(W.recoveryRepair(mate));
    assert.equal(target.id,"shield");
    room._nukeCache[0].timeToLand=24000;
    room.tower=[{hits:3000,hitsMax:3000,pos:p(41,33)}];
    room.memory.observerFirst=true;
    room.constructionSite.push({structureType:"extension",pos:p(42,44)},{structureType:"observer",pos:p(47,41)});
    assert.equal(W.recoverySite(room).structureType,"observer");
    assert.equal(W.recoveryRepair(worker),false);
    room.constructionSite.pop();
    assert.equal(W.recoverySite(room).structureType,"extension");
    room.constructionSite.pop();
    delete room.memory.observerFirst;
    worker.lastTaskObj=mate.lastTaskObj=()=>({structureType:"rampart",pos:p(43,41),progressTotal:1});
    assert.equal(W.recoveryRepair(worker),false,"one worker finishes an outside tower shield");
    assert.equal(W.recoveryRepair(mate),true,"other workers continue nuclear protection");
    delete room._outsideShieldBuilder;
    room._nukeCache[0].timeToLand=1000;
    assert.equal(W.recoveryRepair(worker),true,"imminent impact retains priority");
    delete worker.lastTaskObj; delete mate.lastTaskObj;
    room.memory.deferNukeRebuild=true;
    assert.equal(W.recoveryRepair(worker),false);
    delete room.memory.deferNukeRebuild;
    room._nukeCache=[];
    target = null;
    room.constructionSite = [];
    assert.ok(W.recoveryRepair(mate), "after buildings are done, spare worker repairs a rampart");
    assert.equal(target.id, "outer", "outer perimeter rampart ranks ahead of core cover");
    const third = { name: "w3", room, store: { energy: 500 }, pos: { roomName: room.name },
        lastTask: () => ({ taskName: "buildConst" }),
        repair: s => { target = s; return 0; } };
    target = null;
    assert.ok(W.recoveryRepair(third), "special room allows multiple wall repairers in one tick");
    assert.equal(target.id, "outer", "outer target shared while buildings are done");
    // Sticky target: keep repairing the already-started outer wall instead of
    // walking to another wall that is only a few hits lower.
    const outer2 = { id: "outer2", hits: 20000, hitsMax: 100e6, pos: p(31, 31) };
    room.rampart.push(outer2);
    mate.memory = { recoveryWallTarget: "outer" };
    target = null;
    delete room._recoveryRepairer;
    assert.ok(W.recoveryRepair(mate));
    assert.equal(target.id, "outer", "outer target stays sticky within the 250k hysteresis");
}

console.log("w31 nuke recovery site order checks passed");

{
    const src=fs.readFileSync(path.join(root,"modules/station_defense.js"),"utf8");
    const code=extractMethod(src,"update(room) {");
    const placed=[];
    const core=(x,look=[])=>({my:true,pos:{x,lookFor:k=>k==="structures"?look:[],
        createConstructionSite:type=>{placed.push([x,type]);return 0;}}});
    const ctx={StationWork:{inNukeBlast:(r,p)=>p.x===39},STRUCTURE_RAMPART:"rampart",
        LOOK_STRUCTURES:"structures",LOOK_CONSTRUCTION_SITES:"sites",OK:0};
    ctx.global=ctx;
    vm.runInNewContext("this.def={"+code+"}",ctx);
    const room={memory:{structMap:{},safeRecovery:true},level:7,my:true,
        spawn:[core(34,[{structureType:"rampart"}]),core(39),core(42)],tower:[core(43)],extension:[core(44)]};
    ctx.def.update(room);
    assert.deepEqual(placed,[[42,"rampart"]]);
    room.spawn.pop();
    ctx.def.update(room);
    assert.deepEqual(placed,[[42,"rampart"],[43,"rampart"]]);
    room.tower=[];
    ctx.def.update(room);
    assert.equal(placed.length,2);
}
