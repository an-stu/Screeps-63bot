const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "../modules/strategy_lowLevel.js"), "utf8");

function pos(x, y) {
    return {x, y, isNearTo(p) { return Math.max(Math.abs(x - p.x), Math.abs(y - p.y)) <= 1; },
        isEqualTo(p) { return x === p.x && y === p.y; }};
}

function creep(energy = 0, ...tasks) {
    return {tasks, store: {energy}, storeEmpty() { return this.store.energy === 0; },
        isFree() { return !tasks.length; }, headTask() { return tasks[0]; }, lastTask() { return tasks.at(-1); },
        addTask(task) { tasks.push(...(Array.isArray(task) ? task : [task])); }, popTask() { tasks.pop(); },
        getPartCnt: () => 2};
}

function makeRoom({workers = [], carriers = [creep()], roomEnergy = 200, downgrade = 16000,
    towerNeedsFill = false, upgradeNeedsFill = false, storage} = {}) {
    const src = {id: "srcA", pos: pos(10, 10), energy: 3000};
    const objects = {miner: {pos: pos(10, 11), spawning: false}};
    const spawns = [];
    let carryScans = 0;
    const room = {
        name: "E51S29", spawn: [{}], tower: [], source: [src], constructionSite: [], storage,
        controller: {id: "ctrl", ticksToDowngrade: downgrade},
        memory: {stationSources: {srcA: {id: src.id, roomName: "E51S29", creeps: ["miner"]}}},
        creeps(role) {
            if (!role) return [...workers, ...carriers, objects.miner];
            return ({worker: workers, carrier: carriers, harvestEnergyKeeper: [objects.miner]})[role] || [];
        },
        getEnergyAvailable: () => roomEnergy, getEnergyCapacityAvailable: () => 800,
        find: type => (type === "myCreeps" ? [...workers, ...carriers, objects.miner] : []),
        isDownGrade: () => false, hashCode: () => 0,
    };
    const ctx = {
        Creep: function () {}, CARRY: "carry", RESOURCE_ENERGY: "energy", FIND_HOSTILE_CREEPS: 1,
        FIND_MY_CREEPS: "myCreeps",
        HelperError: {catchError: fn => fn()},
        Game: {time: 30, getObjectById: id => objects[id]}, Memory: {},
        StationSources: {stationName: "stationSources", trySpawnHarKeeper() {},
            generatorCarryEnergyTask() { carryScans++; return []; },
            generatorReleaseAbleHarTask: data => ({taskName: "harvestEnergy", id: data.id})},
        StationHive: {HiveNeedToFill: () => roomEnergy < 800,
            trySpawn(r, name, body, role) {
                if (spawns.length) return;
                spawns.push({role, body});
                r.currentEnergyAvailable = roomEnergy - Number(body[0] || 0);
                return "new-creep";
            },
            generatorFillHiveTask: () => ({taskName: "fillHive"})},
        StationCarry: {generatorPickTask: () => [], generatorCarryStorageEnergyTask: () => [],
            roomMassStoreCnt: () => 0,
            // 满配 15 部件 = 750 能量：接近 RCL3 真实口径（低成本 mock 会让 199 能量也“付得起”）
            getCarrierBodyConfig: () => new Array(15).fill("carry")},
        StationTower: {generatorFillEnergyTasks: () => towerNeedsFill ? [{taskName: "fillRes", id: "tower"}] : []},
        StationWork: {getMiddleLevelWorkerBodyConfig: (r, budget) => [budget], constructionNeedBuild: () => false},
        BODYPART_COST: {work: 100, carry: 50, move: 50},
        Utils: {getBodyEnergyNeed: body => body.reduce(sum => sum + 50, 0)},
        UtilsTask: {task: (target, taskName) => ({taskName, id: target.id})},
        StationUpgrade: {stationName: "stationUpgrade", generatorFillEnergyTask: () =>
            upgradeNeedsFill ? [{taskName: "fillRes", id: "upgradeContainer"}] : [],
            generatorUpgradeTask: r => ({taskName: "upgrade", id: r.controller.id})},
    };
    ctx.global = ctx;
    vm.runInNewContext("Array.prototype.head = function () { return this[0]; };\n" + script, ctx);
    return {ctx, room, objects, spawns, run: () => ctx.StrategyLowLevel.exec(room), get carryScans() { return carryScans; }};
}

test("one direct worker per source until the keeper is on a built source container", () => {
    const a = creep(), b = creep();
    const w = makeRoom({workers: [a, b]});
    w.run(); w.run();
    assert.equal(a.lastTask()?.id, "srcA");
    assert.equal(b.lastTask(), undefined, "already assigned worker covers this mine");
    assert.equal(w.carryScans, 2, "one source-container carry scan per pass");

    a.popTask();
    w.room.memory.stationSources.srcA.container = "container";
    w.objects.container = {pos: pos(10, 11)};
    w.objects.miner.spawning = true;
    w.run();
    assert.equal(a.lastTask()?.taskName, "harvestEnergy", "an in-spawn keeper is not yet coverage");

    a.popTask();
    w.objects.miner.spawning = false;
    w.run();
    assert.equal(a.lastTask(), undefined, "ordinary workers stop receiving new direct-harvest tasks after handoff");
});

test("an idle carrier suppresses the tiny rescue worker", () => {
    const withCarrier = makeRoom();
    withCarrier.run();
    assert.equal(withCarrier.spawns.length, 0,
        "worker 缺失但还有 carrier 时不得再生产小体型应急 worker");

    const tooPoor = makeRoom({carriers: [], roomEnergy: 199});
    tooPoor.run();
    assert.equal(tooPoor.spawns.length, 0, "连最低救急体型都付不起时不得硬造");
});

test("worker and carrier both missing spawns the largest affordable bootstrap worker", () => {
    const depleted = makeRoom({carriers: [], roomEnergy: 500});
    depleted.run();
    assert.equal(depleted.spawns.length, 1);
    assert.equal(depleted.spawns[0].role, "worker");
    assert.equal(depleted.spawns[0].body[0], 500,
        "极端缺爬时应使用当前可负担的最大体型，而不是固定 200");
});

test("downgrade timer sends just one loaded worker to upgrade without a controller container", () => {
    const task = {taskName: "buildConst", id: "site", roomName: "E51S29"};
    const a = creep(50, task), b = creep(50, task);
    const w = makeRoom({workers: [a, b], downgrade: 5000});
    w.run(); w.run();
    assert.equal(a.lastTask().taskName, "upgrade");
    assert.equal(b.lastTask().taskName, "buildConst");
    const safe = creep(50, task);
    makeRoom({workers: [safe, creep(50, task)], downgrade: 5001}).run();
    assert.equal(safe.lastTask().taskName, "buildConst");
    const blocked = makeRoom({workers: [creep(50, task), creep(50, task)], downgrade: 2});
    blocked.room.controller.upgradeBlocked = 10;
    blocked.run();
    assert.equal(blocked.room.creeps("worker")[0].lastTask().taskName, "buildConst");
});

test("loaded carriers serve tower before upgrade container once the hive is full", () => {
    const priority = {roomEnergy: 800, towerNeedsFill: true, upgradeNeedsFill: true};
    const one = creep(500);
    makeRoom({...priority, carriers: [one]}).run();
    assert.equal(one.lastTask()?.id, "tower", "the only loaded carrier must charge the empty tower");

    const first = creep(500), second = creep(500);
    makeRoom({...priority, carriers: [first, second]}).run();
    assert.equal(first.lastTask()?.id, "tower");
    assert.equal(second.lastTask()?.id, "upgradeContainer", "an unassigned load can still serve upgrade");
});

test("hive refill and remaining upgrade/storage destinations are preserved", () => {
    const one = creep(500);
    makeRoom({roomEnergy: 399, towerNeedsFill: true, upgradeNeedsFill: true, carriers: [one]}).run();
    assert.equal(one.lastTask()?.taskName, "fillHive");

    const first = creep(500), second = creep(500);
    makeRoom({roomEnergy: 800, upgradeNeedsFill: true, carriers: [first, second], storage: {id: "storage"}}).run();
    assert.equal(first.lastTask()?.id, "upgradeContainer");
    assert.equal(second.lastTask()?.id, "storage");
});

test("an empty hauler cannot suppress direct harvesting after loss of all miners", () => {
    const w=makeRoom({roomEnergy:450});
    w.room.controller.level=7;
    const roles=w.room.creeps;
    w.room.creeps=k=>k==="harvestEnergyKeeper"?[]:roles(k);
    Object.assign(w.ctx,{WORK:"work",MOVE:"move",ManagerCreeps:{calcBodyPart:x=>Object.values(x)}});
    w.ctx.StationWork.getMiddleLevelWorkerBodyConfig=()=>Array(12).fill("work");
    w.run();
    assert.equal(w.spawns[0].role,"worker");
    assert.deepEqual([...w.spawns[0].body],[2,2,2]);
});

test("rebuilding colony replaces its last worker before another carrier refit", () => {
    for (const ttl of [0, 180, 181, "spawning"]) {
        const workers=ttl?[Object.assign(creep(),{spawning:ttl==="spawning",ticksToLive:ttl})]:[];
        const w=makeRoom({workers,carriers:Array.from({length:4},()=>({...creep(),memory:{}})),roomEnergy:2394});
        w.room.controller.level=7;
        w.room.constructionSite.push({structureType:"extension"});
        Object.assign(w.ctx,{WORK:"work",MOVE:"move",ManagerCreeps:{calcBodyPart:x=>Object.values(x)}});
        w.ctx.StationWork.getMiddleLevelWorkerBodyConfig=()=>Array(52).fill("work");
        w.run();
        if (ttl===0 || ttl===180) {
            assert.equal(w.spawns[0].role,"worker");
            assert.deepEqual([...w.spawns[0].body],[11,11,11]);
        } else assert.equal(w.spawns[0].role,"carrier");
    }
});
