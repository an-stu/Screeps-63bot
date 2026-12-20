const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../modules/strategy_highLevel.js"), "utf8");

function extractMethod(text, signature) {
    const start = text.indexOf(signature);
    assert.ok(start >= 0, `missing method: ${signature}`);
    const open = text.indexOf("{", start);
    let depth = 0;
    for (let i = open; i < text.length; i++) {
        if (text[i] === "{") depth++;
        if (text[i] === "}" && --depth === 0) return text.slice(start, i + 1);
    }
    throw new Error(`unterminated method: ${signature}`);
}

const dispatchMethod = extractMethod(source, "dispatchBoostCarrier(room, freeCarries) {");
const attachPickupMethod = extractMethod(source, "attachPickupForEmptyFill(creep, storageCarryTasks) {");
const carrierManagerMethod = extractMethod(source, "carrierManager(room) {");
const towerBypass = "if (freeCarries.length > (fillTowerTasks.length ? 2 : 1)) pro.dispatchBoostCarrier(room, freeCarries);";
assert.ok(carrierManagerMethod.includes(towerBypass),
    "carrierManager must give the boost dispatcher a chance before the hive-deficit return");

function makeHarness({carrierCount, blockedHive=false, towerNeeds = false, invaderThreat = false, oldPriority = false}) {
    const dispatches = [];
    const towerTask = {taskName:"fillRes", id:"tower"};
    const boostTasks = [
        {taskName:"fillRes", id:"boostLab", resType:"XGHO2"},
        {taskName:"carryRes", id:"storage", resType:"XGHO2"},
    ];
    let managerSource = carrierManagerMethod;
    if (oldPriority) {
        managerSource = managerSource.replace(towerBypass, "");
        assert.notEqual(managerSource, carrierManagerMethod,
            "negative-control harness must remove the new pre-return boost dispatch");
    }

    const carriers = Array.from({length:carrierCount}, (_, i) => {
        const tasks = [];
        const capacity = (i + 1) * 50;
        return {
            name:`carrier-${i + 1}`,
            memory:{role:"carrier", tasks},
            ticksToLive:1000,
            store:{
                energy:0,
                getUsedCapacity:() => 0,
                getFreeCapacity:() => capacity,
                getCapacity:() => capacity,
            },
            isFree:() => tasks.length === 0,
            storeEmpty:() => true,
            storeContainsEnergyOtherResType:() => false,
            addTask(task) {
                tasks.push(...(Array.isArray(task) ? task : [task]));
                return this;
            },
        };
    });

    const ctx = {
        RESOURCE_ENERGY:"energy",
        global:null,
        StationHive:{
            HiveNeedToFill:() => true,
            generatorFillHiveTask:() => ({taskName:"fillHive", id:"spawn"}),
        },
        StationTower:{
            generatorFillEnergyTasks:() => towerNeeds ? [towerTask] : [],
            invaderThreat:() => invaderThreat,
        },
        StationCarry:{generatorCarryStorageEnergyTask:() => []},
        StationLab:{
            generatorOperatorBoostTask(room, capacity) {
                dispatches.push({room, capacity});
                return boostTasks;
            },
        },
        UtilsTask:{task(target, taskName, regFun, data) {
            return Object.assign({taskName, id:target && target.name}, data || {});
        }},
    };
    ctx.global = ctx;
    const pro = vm.runInNewContext(`({${[
        dispatchMethod,
        attachPickupMethod,
        managerSource,
    ].join(",\n")}})`, ctx, {filename:"strategy_highLevel carrier methods"});
    ctx.pro = pro;
    pro.dumpNonEnergyCargo = () => {};
    pro.carrierOperatorBoost = () => {
        // The ordinary path is later than the hive gate; this should not be
        // reached when HiveNeedToFill remains true.
        dispatches.push({late:true});
    };

    const room = {
        name:"E41S23",
        energyCapacityAvailable:1000,
        storage:{store:{}},
        _boost_need:[{XGHO2:60}],
        creeps(role) {
            if (role === "carrier") return carriers;
            return [];
        },
        getEnergyAvailable:() => 0,
    };
    if (blockedHive) {
        room._siege={safe:p=>p.y<40};
        room._boost_waiting=new Set(["XGHO2"]);
        room.tower=[{store:{energy:950}}];
        room.creeps=role=>role==="carrier"?carriers:role==="meleeSentry"?[{memory:{tasks:[{taskName:"boostCreepBodyPart",requireFullT3:true}]}}]:[];
        for(const c of carriers)c.addTask([{taskName:"fillHive"},{taskName:"fillRes",resType:"energy",x:41,y:40}]);
    }
    pro.carrierManager(room);
    return {carriers, dispatches, room, towerTask};
}

function taskNames(carrier) {
    return carrier.memory.tasks.map(task => task.taskName);
}

// Two empty carriers: dispatch exactly one boost run and leave the other for
// the energy pickup + hive delivery chain.
{
    const {carriers, dispatches} = makeHarness({carrierCount:2});
    assert.equal(dispatches.length, 1, "the hive-deficit bypass should dispatch one boost carrier");
    assert.equal(dispatches[0].capacity, 100, "boost logistics must receive the selected carrier's real capacity");
    const boostCarrier = carriers.find(c => taskNames(c).includes("carryRes"));
    const hiveCarrier = carriers.find(c => taskNames(c).includes("fillHive"));
    assert.ok(boostCarrier, "one carrier should receive the pending boost-resource chain");
    assert.ok(hiveCarrier, "another carrier should remain assigned to refill the hive");
    assert.deepEqual(taskNames(hiveCarrier), ["fillHive", "carryEnergyAuto"],
        "the reserved carrier must retain the carry-energy-then-fill-hive stack");
}

// The branch must not divert the only free carrier from a hungry hive.
{
    const {carriers, dispatches} = makeHarness({carrierCount:1});
    assert.equal(dispatches.length, 0, "a sole free carrier remains reserved for the hive");
    assert.deepEqual(taskNames(carriers[0]), ["fillHive", "carryEnergyAuto"]);
}

// With a tower deficit, three free carriers allow one boost trip while keeping
// one for the hive and one for the tower.
{
    const {carriers, dispatches} = makeHarness({carrierCount:3, towerNeeds:true});
    assert.equal(dispatches.length, 1, "a tower deficit should preserve the extra tower reserve");
    assert.equal(carriers.filter(c => taskNames(c).includes("fillHive")).length, 1);
    assert.equal(carriers.filter(c => taskNames(c).includes("fillRes") && c.memory.tasks.some(t => t.id === "tower")).length, 1,
        "one carrier must retain the tower fill task");
}

// Under an active Invader, a tower fill is handed out before boost logistics;
// with only two free carriers the boost spare threshold is not met.
{
    const {carriers, dispatches} = makeHarness({carrierCount:2, towerNeeds:true, invaderThreat:true});
    assert.equal(dispatches.length, 0, "active Invader tower work wins over the optional boost trip");
    assert.equal(carriers.filter(c => c.memory.tasks.some(t => t.id === "tower")).length, 1);
    assert.equal(carriers.filter(c => taskNames(c).includes("fillHive")).length, 1);
}

// Negative control: removing only the new pre-return dispatch restores the
// old failure mode, so both free carriers get absorbed by the still-hungry hive.
{
    const {carriers, dispatches} = makeHarness({carrierCount:2, oldPriority:true});
    assert.equal(dispatches.length, 0, "the old hive-first return never reaches boost logistics");
    assert.equal(carriers.filter(c => taskNames(c).includes("fillHive")).length, 2);
}

console.log("boost carrier reserve checks passed");

{
    const {carriers,dispatches}=makeHarness({carrierCount:3,blockedHive:true});
    assert.equal(dispatches.length,1);
    assert.equal(carriers.filter(c=>c.memory.tasks.at(-1).resType==="XGHO2").length,1);
    assert.ok(carriers.every(c=>c.memory.tasks[0].taskName==="fillHive"));
    assert.equal(makeHarness({carrierCount:1,blockedHive:true}).dispatches.length,0);
    assert.equal(makeHarness({carrierCount:3,blockedHive:true,towerNeeds:true}).dispatches.length,0);
}
