// crossShardBuilder: build outside incoming nuke blasts by priority, and only
// upgrade when the controller downgrade timer drops below 3/4 of its maximum.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const workSrc = fs.readFileSync(path.join(root, "modules/station_work.js"), "utf8");
const buildSrc = fs.readFileSync(path.join(root, "modules/strategy_buildCrossShard.js"), "utf8");

const OK = 0;
const ERR_NOT_IN_RANGE = -9;
const FIND_MY_SPAWNS = "mySpawns";
const FIND_MY_CREEPS = "myCreeps";
const FIND_MY_CONSTRUCTION_SITES = "mySites";
const FIND_CONSTRUCTION_SITES = "sites";
const FIND_SOURCES = "sources";
const FIND_STRUCTURES = "structures";
const FIND_DROPPED_RESOURCES = "drops";
const FIND_TOMBSTONES = "tombstones";
const FIND_RUINS = "ruins";
const FIND_HOSTILE_CREEPS = "hostiles";
const FIND_NUKES = "nukes";
const ATTACK = "attack";
const RANGED_ATTACK = "ranged_attack";
const STRUCTURE_SPAWN = "spawn";
const STRUCTURE_EXTENSION = "extension";
const STRUCTURE_ROAD = "road";
const STRUCTURE_CONTAINER = "container";
const STRUCTURE_TOWER = "tower";
const STRUCTURE_LAB = "lab";
const STRUCTURE_TERMINAL = "terminal";
const STRUCTURE_STORAGE = "storage";
const STRUCTURE_RAMPART = "rampart";
const RESOURCE_ENERGY = "energy";

class RoomPosition {
    constructor(x, y, roomName) { this.x = x; this.y = y; this.roomName = roomName; }
    getRangeTo(target) {
        const pos = target && target.pos ? target.pos : target;
        return Math.max(Math.abs(this.x - pos.x), Math.abs(this.y - pos.y));
    }
}

function loadRuntime() {
    const world = {missions:[], upgrades:0, built:[], spawns:[]};
    const sandbox = {
        Creep: function () {},
        RoomPosition,
        Game: {time:1000, cpu:{bucket:9000}, creeps:{}, rooms:{}, shard:{name:"shard2"}},
        Memory: {rooms:{}, crossShardBuilds:{}},
        FIND_MY_SPAWNS, FIND_MY_CREEPS, FIND_MY_CONSTRUCTION_SITES, FIND_CONSTRUCTION_SITES,
        FIND_SOURCES, FIND_STRUCTURES, FIND_DROPPED_RESOURCES, FIND_TOMBSTONES, FIND_RUINS,
        FIND_HOSTILE_CREEPS, FIND_NUKES, ATTACK, RANGED_ATTACK,
        STRUCTURE_SPAWN, STRUCTURE_EXTENSION, STRUCTURE_ROAD, STRUCTURE_CONTAINER, STRUCTURE_TOWER,
        STRUCTURE_LAB, STRUCTURE_TERMINAL, STRUCTURE_STORAGE, STRUCTURE_RAMPART,
        RESOURCE_ENERGY, OK, ERR_NOT_IN_RANGE, WORK:"work", CARRY:"carry", MOVE:"move",
        CONTROLLER_DOWNGRADE: {1:20000, 2:10000, 3:20000, 4:40000, 5:80000, 6:120000, 7:150000, 8:200000},
        Date: {now: () => 1000000},
        Logger: {log() {}},
        Utils: {getBodyEnergyNeed: body => body.length * 50},
        UtilsTask: {task: (target, taskName, flag) => ({id:target.id, taskName, flag})},
        ManagerCrossShard: {addCrossShardRequest(toShard, mission, id) {
            world.missions.push({toShard, mission, id}); return id;
        }},
        StrategyClaim: {
            recordOperation() {},
            destroyForeignStructures() { return 0; },
            ensureConstructionSites() {},
        },
        StationHive: {trySpawn() { return "newBuilder"; }},
        console: {log() {}},
    };
    sandbox.global = sandbox;
    sandbox.isSaveCpu = false;
    sandbox.taskDispatchThrottle = true;
    sandbox.StructureTower=function(){};
    const ctx = vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(root,"modules/station_tower.js"),"utf8"),ctx);
    vm.runInContext(`(function(){\n${workSrc}\n})()`, ctx, {filename:"station_work.js"});
    vm.runInContext(`(function(){\n${buildSrc}\n})()`, ctx, {filename:"strategy_buildCrossShard.js"});
    return {sb:sandbox, world};
}

function makeRoom(sb, name, opts = {}) {
    const spawns = opts.spawns || [];
    const sites = opts.sites || [];
    const nukes = opts.nukes || [];
    const room = {
        name, my:true, level:opts.level || 7,
        memory:sb.Memory.rooms[name] = opts.memory || {},
        controller:{id:"controller:" + name, level:opts.level || 7,
            ticksToDowngrade:opts.ticksToDowngrade === undefined ? 150000 : opts.ticksToDowngrade,
            upgradeBlocked:opts.upgradeBlocked || 0,
            pos:new RoomPosition(44, 29, name)},
        spawns, spawn:spawns, constructionSite:sites, sites, nukes,
        storage:opts.storage || null, terminal:opts.terminal || null,
        sources:opts.sources || [], structures:opts.structures || [], drops:[], tombstones:[], ruins:[], hostiles:[],
        find(type) {
            if (type === FIND_MY_SPAWNS) return this.spawns;
            if (type === FIND_MY_CONSTRUCTION_SITES || type === FIND_CONSTRUCTION_SITES) return this.sites;
            if (type === FIND_NUKES) return this.nukes;
            if (type === FIND_SOURCES) return this.sources;
            if (type === FIND_STRUCTURES) return this.structures;
            if (type === FIND_MY_CREEPS) return Object.values(sb.Game.creeps).filter(c => c.pos?.roomName === name);
            return [];
        },
    };
    sb.Game.rooms[name] = room;
    if (!sb.Memory.crossShardBuilds[name]) {
        sb.Memory.crossShardBuilds[name] = {roomName:name, requireKeeperPost:true};
    }
    return room;
}

function site(id, type, x, y, progress = 0, progressTotal = 3000) {
    return {id, structureType:type, x, y, pos:new RoomPosition(x, y, "W31N51"), progress, progressTotal};
}

function makeBuilder(sb, room, opts = {}) {
    const creep = new sb.Creep();
    creep.name = opts.name || "shard3_builder_1";
    creep.room = room;
    creep.pos = opts.pos || new RoomPosition(46, 32, room.name);
    creep.store = {[RESOURCE_ENERGY]:opts.energy === undefined ? 300 : opts.energy,
        getFreeCapacity() { return 600 - this[RESOURCE_ENERGY]; }};
    creep.memory = {role:"crossShardBuilder", roomName:room.name, tasks:[
        {taskName:"buildCrossShardRoom", roomName:room.name, requireKeeperPost:true},
    ]};
    creep.lastTask = function () { return this.memory.tasks[this.memory.tasks.length - 1]; };
    creep.build = target => { opts.world.built.push(target.id); return OK; };
    creep.upgradeController = () => { opts.world.upgrades++; return OK; };
    creep.transfer = () => OK;
    creep.moveTo = () => OK;
    creep.originMoveTo = () => OK;
    creep.ticksToLive = 1400;
    creep.store[RESOURCE_ENERGY] = opts.energy === undefined ? 300 : opts.energy;
    return creep;
}

function refreshRoom(room) {
    delete room._recoveryAny;
    delete room._recoveryInside;
    delete room._stationWorkNukeTick;
    delete room._stationWorkNukes;
}

// 1. Above 3/4 downgrade timer builds; inside the incoming nuke 5x5 blast is
// skipped in favor of the same priority outside the blast.
{
    const {sb, world} = loadRuntime();
    const insideSpawn = site("insideSpawn", STRUCTURE_SPAWN, 37, 35, 12000, 15000);
    const outsideSpawn = site("outsideSpawn", STRUCTURE_SPAWN, 41, 35, 1000, 15000);
    const outsideExt = site("outsideExt", STRUCTURE_EXTENSION, 46, 33);
    const insideExt = site("insideExt", STRUCTURE_EXTENSION, 38, 35);
    const room = makeRoom(sb, "W31N51", {
        level:7, ticksToDowngrade:150000,
        nukes:[{pos:new RoomPosition(38, 37, "W31N51")}],
        sites:[insideExt, outsideExt, insideSpawn, outsideSpawn],
    });
    const creep = makeBuilder(sb, room, {world});
    creep.buildCrossShardRoom();
    assert.deepEqual(world.built, ["outsideSpawn"], "spawn priority outside nuke blast, not the in-blast spawn");
    assert.equal(world.upgrades, 0, "above 3/4 downgrade timer does not upgrade");

    // A safe extension still ranks before container only through recovery priority;
    // with spawn present recovery prefers extension over the in-blast spawn.
    room.spawns = [{id:"builtSpawn", structureType:STRUCTURE_SPAWN}]; room.spawn = room.spawns;
    refreshRoom(room);
    world.built.length = 0;
    creep.buildCrossShardRoom();
    assert.deepEqual(world.built, ["outsideExt"], "after first spawn, recovery builds extensions outside the blast");

    // Once the nuke lands, all remaining sites are eligible again.
    room.nukes = [];
    refreshRoom(room);
    world.built.length = 0;
    room.spawns = []; room.spawn = room.spawns;
    creep.buildCrossShardRoom();
    assert.deepEqual(world.built, ["insideSpawn"], "after nuke impact, most-progressed spawn site is eligible again");
}

// 2. Normal StationWork build priority is used for safe sites when no recovery
// site applies; nuke-covered sites are ignored at every rank.
{
    const {sb, world} = loadRuntime();
    const room = makeRoom(sb, "W31N51", {
        level:5, ticksToDowngrade:80000, spawns:[{id:"existingSpawn"}],
        nukes:[{pos:new RoomPosition(38, 37, "W31N51")}],
        sites:[
            site("insideExt", STRUCTURE_EXTENSION, 38, 35),
            site("lab", STRUCTURE_LAB, 46, 30),
            site("ext", STRUCTURE_EXTENSION, 46, 33),
            site("road", STRUCTURE_ROAD, 35, 34),
            site("container", STRUCTURE_CONTAINER, 35, 40),
            site("insideSpawn", STRUCTURE_SPAWN, 37, 35),
        ],
    });
    const creep = makeBuilder(sb, room, {world});
    for (const [expected, remaining] of [
        ["container", ["lab","ext","road","container"]],
        ["road", ["lab","ext","road"]],
        ["ext", ["lab","ext"]],
        ["lab", ["lab"]],
    ]) {
        room.sites = room.constructionSite = room.sites.filter(s => remaining.includes(s.id));
        room.constructionSite = room.sites;
        refreshRoom(room);
        world.built.length = 0;
        creep.buildCrossShardRoom();
        assert.deepEqual(world.built, [expected], `safe-site priority picks ${expected}`);
    }
    assert.equal(world.upgrades, 0, "normal building does not upgrade above threshold");
}

{
    const {sb,world}=loadRuntime();
    const room=makeRoom(sb,"W31N51",{level:7,ticksToDowngrade:114500,
        memory:{downgradeReserveTicks:2000},sites:[site("spawn",STRUCTURE_SPAWN,34,34)]});
    const a=makeBuilder(sb,room,{world,name:"a"}), b=makeBuilder(sb,room,{world,name:"b"});
    sb.Game.creeps={a,b};
    a.buildCrossShardRoom();b.buildCrossShardRoom();
    assert.equal(world.upgrades,1);
    assert.deepEqual(world.built,["spawn"]);
    room.controller.ticksToDowngrade=115900;sb.Game.time++;
    a.buildCrossShardRoom();assert.equal(world.upgrades,2);
    room.controller.ticksToDowngrade=116500;sb.Game.time++;
    a.buildCrossShardRoom();assert.equal(world.upgrades,2);
    room.controller.ticksToDowngrade=112600;sb.Game.time++;
    a.buildCrossShardRoom();b.buildCrossShardRoom();assert.equal(world.upgrades,4);
}

// 3. Controller upkeep threshold is strict 3/4 of CONTROLLER_DOWNGRADE[level].
{
    const {sb, world} = loadRuntime();
    const room = makeRoom(sb, "W31N51", {
        level:7, ticksToDowngrade:112500,
        sites:[site("ext", STRUCTURE_EXTENSION, 46, 33)],
        spawns:[{id:"spawn"}],
    });
    const creep = makeBuilder(sb, room, {world});
    creep.buildCrossShardRoom();
    assert.deepEqual(world.built, ["ext"], "exactly 3/4 is not below threshold: build");
    assert.equal(world.upgrades, 0);

    world.built.length = 0;
    room.controller.ticksToDowngrade = 112499;
    refreshRoom(room);
    creep.buildCrossShardRoom();
    assert.equal(world.upgrades, 1, "below 3/4 upgrades before construction");
    assert.deepEqual(world.built, [], "urgent controller upkeep pauses building");

    // No safe sites above threshold: stay idle instead of upgrading.
    world.upgrades = 0;
    room.controller.ticksToDowngrade = 150000;
    room.sites = room.constructionSite = [];
    refreshRoom(room);
    creep.buildCrossShardRoom();
    assert.equal(world.upgrades, 0, "no-site builder above 3/4 must not upgrade");
}

// 4. StationWork.recoverySite and generatorBuildTask both skip nuke-covered sites.
{
    const {sb} = loadRuntime();
    const outsideSpawn = site("outsideSpawn", STRUCTURE_SPAWN, 41, 35);
    const insideSpawn = site("insideSpawn", STRUCTURE_SPAWN, 37, 35);
    const outsideExt = site("outsideExt", STRUCTURE_EXTENSION, 46, 33);
    const insideExt = site("insideExt", STRUCTURE_EXTENSION, 38, 35);
    const room = makeRoom(sb, "W31N51", {
        level:7, ticksToDowngrade:150000,
        nukes:[{pos:new RoomPosition(38, 37, "W31N51")}],
        sites:[insideSpawn, insideExt, outsideExt, outsideSpawn],
    });
    assert.equal(sb.StationWork.recoverySite(room), outsideSpawn, "recovery ignores the in-blast spawn");
    room.spawns = [{id:"spawn"}]; room.spawn = room.spawns;
    refreshRoom(room);
    assert.equal(sb.StationWork.recoverySite(room), outsideExt, "recovery ignores in-blast extension");
    const creep = {
        room, pos:{roomName:"W31N51", x:30, y:30, getRangeTo: target => {
            const p = target && target.pos ? target.pos : target;
            return Math.max(Math.abs(30 - p.x), Math.abs(30 - p.y));
        }},
    };
    // Without recovery (storage+terminal present), generatorBuildTask uses
    // buildSitePriority and still drops nuke-covered sites.
    room.memory={}; room.storage={id:"storage"}; room.terminal={id:"terminal"};
    refreshRoom(room);
    assert.equal(sb.StationWork.generatorBuildTask(creep).id, "outsideSpawn",
        "generatorBuildTask skips in-blast spawn and picks the safe spawn");
    room.sites = room.constructionSite = [insideSpawn, outsideExt, insideExt];
    refreshRoom(room);
    assert.equal(sb.StationWork.generatorBuildTask(creep).id, "outsideExt",
        "generatorBuildTask skips in-blast sites and picks safe ext");
    room.sites = room.constructionSite = [insideSpawn, insideExt];
    refreshRoom(room);
    assert.equal(sb.StationWork.generatorBuildTask(creep).length, 0, "only in-blast sites left -> no safe build task");
}

// Covering an existing storage is different from constructing an exposed building.
{
    const {sb}=loadRuntime(), W=sb.StationWork;
    sb.LOOK_STRUCTURES="structures";
    const cover=site("shield","rampart",38,37,0,1);
    cover.pos.lookFor=()=>[{my:true,structureType:"storage"}];
    const room=makeRoom(sb,"W31N51",{nukes:[{pos:cover.pos}],sites:[cover],
        storage:{my:true},terminal:{my:true},spawns:[{}]});
    const worker={room,pos:cover.pos,lastTaskObj:()=>cover};
    assert.equal(W.generatorBuildTask(worker).id,cover.id);
    assert.equal(W.recoveryRepair(worker),false);
    room.memory.deferNukeRebuild=true;
    assert.equal(W.constructionNeedBuild(room),false);
    assert.equal(W.generatorBuildTask(worker).length,0);
    delete room.memory.deferNukeRebuild;
    cover.pos.lookFor=()=>[{my:true,structureType:"extension"}];
    assert.equal(W.constructionNeedBuild(room),false);
}

// 5. Cross-shard dispatch runs every tick on shard2 even if taskDispatchThrottle
// is set; the 5-tick cadence is shard3-only CPU saving.
{
    const {sb, world} = loadRuntime();
    sb.Game.shard.name = "shard2";
    sb.isSaveCpu = false;
    sb.taskDispatchThrottle = true;
    const room = makeRoom(sb, "E51S29", {
        level:1, ticksToDowngrade:20000, memory:{structMap:{spawn:"encoded"}},
        sites:[{id:"spawnSite", structureType:STRUCTURE_SPAWN, pos:new RoomPosition(30, 15, "E51S29")}],
    });
    sb.Memory.crossShardBuilds = {};
    const cfg = sb.StrategyBuildCrossShard.start("E51S29", {
        originShard:"shard3", spawnRoom:"E49S31", builders:1,
        path:{path:[{shard:"shard3", roomName:"E50S30", x:15, y:5}]},
    });
    sb.Game.time = 1001;
    sb.StrategyBuildCrossShard.exec();
    assert.equal(world.missions.length, 1, "shard2 dispatches on non-multiple ticks");

    // shard3 still throttles the same non-multiple tick.
    sb.Game.shard.name = "shard3";
    sb.isSaveCpu = true;
    sb.taskDispatchThrottle = true;
    cfg.pending = [];
    world.missions = [];
    sb.Game.time = 1002;
    sb.StrategyBuildCrossShard.exec();
    assert.equal(world.missions.length, 0, "shard3 keeps the 5-tick dispatch throttle");
    sb.Game.time = 1005;
    sb.StrategyBuildCrossShard.exec();
    assert.equal(world.missions.length, 1, "shard3 dispatches on its 5-tick slot");
}

console.log("cross-shard builder safe-build checks passed");

// Every spawn lies under the same impact. Do not leave a loaded worker idle.
{
    const {sb,world}=loadRuntime();
    const room=makeRoom(sb,"W31N51",{level:7,nukes:[{pos:new RoomPosition(39,37,"W31N51")}],
        sites:[site("a",STRUCTURE_SPAWN,37,35),site("b",STRUCTURE_SPAWN,41,35),
            site("unsafe",STRUCTURE_EXTENSION,40,36),site("safe",STRUCTURE_EXTENSION,36,33),
            site("terminal",STRUCTURE_TERMINAL,35,33)]});
    const c=makeBuilder(sb,room,{world});
    c.buildCrossShardRoom();
    room.sites.push(site("newSpawn",STRUCTURE_SPAWN,36,32));
    refreshRoom(room);
    c.buildCrossShardRoom();
    assert.deepEqual(world.built,["safe","newSpawn"]);
}

{
    const {sb,world}=loadRuntime();
    const tower=site("tower",STRUCTURE_TOWER,45,39);
    const spawn=site("spawn",STRUCTURE_SPAWN,36,33,14000,15000);
    const danger=site("unsafe",STRUCTURE_TOWER,39,37,4000,5000);
    const room=makeRoom(sb,"W31N51",{level:7,sites:[spawn,danger,tower],
        nukes:[{pos:new RoomPosition(39,37,"W31N51")}]});
    const c=makeBuilder(sb,room,{world});
    c.buildCrossShardRoom();
    assert.deepEqual(world.built,["tower"]);
    assert.equal(sb.StationWork.generatorBuildTask(c).id,"tower");
    room.sites.pop();refreshRoom(room);
    room.tower=[{my:true,store:{energy:0}}];
    let supplied=0;
    c.transfer=target=>{assert.equal(target,room.tower[0]);supplied++;return OK;};
    c.buildCrossShardRoom();
    assert.equal(supplied,1);
    room.tower[0]={my:true,store:{energy:300}};
    c.buildCrossShardRoom();
    assert.deepEqual(world.built,["tower","spawn"]);
    room.memory.disableTowerRepair=true;
    room.memory.towerRefillAt=400;
    c.buildCrossShardRoom();
    assert.equal(supplied,2);
    room.tower[0]={id:"a",my:true,store:{energy:800}};
    assert.equal(sb.StationTower.generatorFillEnergyTasks(room).length,0);
    room.tower[0].store.energy=400;
    assert.equal(sb.StationTower.generatorFillEnergyTasks(room).length,1);
    room.tower[0].store.energy=700;
    assert.equal(sb.StationTower.generatorFillEnergyTasks(room).length,1);
    room.used={a:300};
    assert.equal(sb.StationTower.generatorFillEnergyTasks(room).length,0);
    room.used={};room.tower[0].store.energy=1000;
    assert.equal(sb.StationTower.generatorFillEnergyTasks(room).length,0);
    room.tower[0].store.energy=990;
    assert.equal(sb.StationTower.generatorFillEnergyTasks(room).length,0);
    room.tower[0]={my:true,store:{energy:1000}};
    c.buildCrossShardRoom();
    assert.deepEqual(world.built,["tower","spawn","spawn"]);
}

{
    const {sb,world}=loadRuntime();
    const spawn={id:"restored",store:{getFreeCapacity:()=>280}};
    const room=makeRoom(sb,"E11S19",{spawns:[spawn],sites:[site("ext",STRUCTURE_EXTENSION,31,35)]});
    room.energyAvailable=20;
    const a=makeBuilder(sb,room,{world}), b=makeBuilder(sb,room,{world,name:"other"});
    let refills=0;
    for (const c of [a,b]) {
        c.transfer=t=>{assert.equal(t,spawn);refills++;return OK;};
        c.buildCrossShardRoom();
    }
    assert.equal(refills,1);
    assert.deepEqual(world.built,["ext"]);
}

{
    const {sb}=loadRuntime();
    sb.ERR_NOT_IN_RANGE=-9;
    const wall=site("gate",STRUCTURE_RAMPART,45,28);
    const room=makeRoom(sb,"W31N51",{level:7,sites:[site("ext",STRUCTURE_EXTENSION,36,39),wall],
        nukes:[{pos:new RoomPosition(39,37,"W31N51")}]});
    room.memory={safeRecovery:true};
    room.controller.safeMode=100;
    room.spawn=[{hits:2520,hitsMax:5000,pos:new RoomPosition(34,34,room.name)}];
    room.rampart=[{hits:1,pos:new RoomPosition(39,37,room.name)},{hits:100,pos:wall.pos}];
    assert.equal(sb.StationWork.recoverySite(room),wall);
    let target;
    const worker={name:"w",room,store:{energy:100},repair:s=>{target=s;return 0;}};
    assert.ok(sb.StationWork.recoveryRepair(worker));
    assert.equal(target,room.spawn[0]);
    assert.equal(sb.StationWork.recoveryRepair(worker),false);
    delete room._recoveryRepairer;
    room.spawn[0].hits=5000;
    assert.ok(sb.StationWork.recoveryRepair(worker));
    assert.equal(target,room.rampart[1]);
}

{
    const {sb}=loadRuntime();
    const room=makeRoom(sb,"W31N51",{spawns:[{}],memory:{safeRecovery:true},
        sites:[site("blast","road",39,38,299,300),site("link","link",32,36),
            site("ext","extension",33,37),site("road","road",35,36)],
        nukes:[{pos:new RoomPosition(39,37,"W31N51")}]});
    room.extension=Array(20).fill({});
    // 用户 2026-12-17：核弹落地前先修 container/link/extractor/road 等，核心让位
    // （这里的 link 优先于 road/extension；爆区里的 road 工地被跳过）。
    assert.equal(sb.StationWork.recoverySite(room).id,"link");
    delete room._recoveryAny;
    room.sites.push(site("tower","tower",43,33));
    assert.equal(sb.StationWork.recoverySite(room).id,"tower");
    // 核弹落地后立刻 terminal → storage。
    room.nukes=[]; refreshRoom(room);
    delete room._recoveryAny;
    room.sites.push(site("terminal","terminal",39,38));
    assert.equal(sb.StationWork.recoverySite(room).id,"terminal");
    delete room._recoveryAny;
    room.sites.push(site("storage","storage",38,37));
    assert.equal(sb.StationWork.recoverySite(room).id,"terminal","terminal 先于 storage");
    delete room._recoveryAny;
    room.sites.splice(room.sites.findIndex(s=>s.id==="terminal"),1);
    refreshRoom(room);
    assert.equal(sb.StationWork.recoverySite(room).id,"storage","terminal 完成后是 storage");
}
