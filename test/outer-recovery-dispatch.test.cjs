// 外矿恢复优先级：安全空矿、满容器缺车矿要先于普通外矿派发。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../modules/strategy_outerHarvest.js"), "utf8");

function makeFixture({flags, rooms, roomMemory, creeps = {}, distances = {}, retreats = []}) {
    const events = [];
    const creepReads = [];
    const objects = Object.create(null);
    const home = {
        name: "W1N1", my: true, storage: {id: "storage"}, level: 6,
        energyCapacityAvailable: 3000,
        hashCode: () => 0,
        getEnergyCapacityAvailable: () => 3000,
        getEnergyAvailable: () => 3000,
        find: () => [],
        creeps(role, includeSpawning) {
            creepReads.push([role, includeSpawning]);
            return creeps[role] || [];
        },
    };
    const context = {
        console,
        Game: {
            time: 1000,
            rooms: {W1N1: home, ...rooms},
            creeps: {},
            flags: {},
            map: {getRoomLinearDistance: (a, b) => distances[b] ?? 1},
            getObjectById: id => objects[id] || null,
        },
        Memory: {rooms: {W1N1: {}, ...roomMemory}, outerPaused: {}},
        FIND_MY_CREEPS: 102,
        FIND_HOSTILE_CREEPS: 101,
        FIND_HOSTILE_STRUCTURES: 103,
        FIND_SOURCES: 104,
        STRUCTURE_KEEPER_LAIR: "keeperLair",
        STRUCTURE_INVADER_CORE: "invaderCore",
        RESOURCE_ENERGY: "energy",
        MOVE: "move",
        ManagerFlags: {getFlagsByPrefix: () => flags},
        StationSources: {
            stationName: "stationSources",
            outerRetreatCheck: name => retreats.includes(name) ? {count: 1} : null,
            outerDefenseQuota: () => 1,
            outerDefenseAssignments: () => [],
            trySpawnOuterDefenser: name => events.push(`defenser:${name}`),
            trySpawnOuterHarKeeper: name => events.push(`keeper:${name}`),
            trySpawnOuterHarCarrier: name => events.push(`carrier:${name}`),
            trySpawnReservers: () => events.push("reservers"),
            getReverserBodyConfig: () => ["claim", "move"],
            update() {},
        },
        StationHive: {
            getClosestSpawnRoom: () => home,
            trySpawn: (_room, _target, _body, role, tasks) => {
                events.push(`${role}:${tasks?.[0]?.roomName || tasks?.[0]?.id || "?"}`);
            },
        },
        StationMineral: {},
        UtilsTask: {
            task: (target, taskName) => ({id: target.id, roomName: target.pos?.roomName, taskName}),
            taskOutView: (_id, roomName, _x, _y, taskName) => ({roomName, taskName}),
        },
    };
    context.global = context;
    vm.createContext(context);
    vm.runInContext("Array.prototype.head = function () { return this[0]; };", context);
    vm.runInContext(source, context, {filename: "strategy_outerHarvest.js"});

    // Keep the real ordering, safety, and dispatch control flow; only stub unrelated
    // high-level readiness and the expensive production helpers.
    context.StrategyOuterHarvest.homeCoreReady = () => context.__homeReady;
    context.__homeReady = true;
    context.StrategyOuterHarvest.hasStopRemoteFlag = () => false;
    context.StrategyOuterHarvest.invaderCoreBlocks = () => false;
    context.StrategyOuterHarvest.spawnCoreBuster = () => null;
    context.StrategyOuterHarvest.spawnTowerBuster = () => null;
    context.StrategyOuterHarvest.shouldHarvestRemoteMineral = () => false;
    context.__events = events;
    context.__creepReads = creepReads;
    context.__objects = objects;
    return {context, home, events, creepReads, objects};
}

function mineRoom(name, {threatened = false, controller = null} = {}) {
    return {
        name,
        my: false,
        controller,
        getHostileCreeps: () => threatened ? [{}] : [],
        getHostileStructures: () => [],
        find: () => [],
    };
}

function flag(name, roomName) {
    return {
        id: `flag-${roomName}`,
        name: `har_W1N1_${roomName}`,
        memory: {spawnRoom: "W1N1"},
        pos: {roomName},
        getRoomName: () => "W1N1",
    };
}

function assignedCreep(roomName, id, role) {
    // Physical location deliberately stays at home: the task head is the assignment
    // source of truth for a queued/in-transit creep.
    return {
        room: {name: "W1N1"},
        spawning: false,
        memory: {tasks: [{roomName, id}]},
        headTask: () => ({roomName, id}),
        lastTask: () => null,
        role,
    };
}

function sourceMemory(id, container) {
    return {id, ...(container ? {container} : {})};
}

// A threatened/retreated mine with no defender must not stall an unrelated clean mine.
// The clean zero-keeper mine must dispatch both roles before the earlier, nearest staffed mine.
{
    const threat = "W1N2", staffed = "W1N3", clean = "W1N4";
    const flags = [flag(threat, threat), flag(staffed, staffed), flag(clean, clean)];
    const f = makeFixture({
        flags,
        rooms: {
            [threat]: mineRoom(threat, {threatened: true}),
            [staffed]: mineRoom(staffed),
            [clean]: mineRoom(clean),
        },
        roomMemory: {
            [threat]: {stationSources: {sThreat: sourceMemory("sThreat")}},
            [staffed]: {stationSources: {sStaffed: sourceMemory("sStaffed")}},
            [clean]: {stationSources: {sClean: sourceMemory("sClean")}},
        },
        creeps: {
            // In-transit keeper and carrier assigned to the staffed mine. Assignment is
            // read through creeps(role, false) + headTask, not physical room membership.
            harvestEnergyKeeper: [assignedCreep(staffed, "sStaffed", "harvestEnergyKeeper")],
            outerHarvestEnergyCarrier: [assignedCreep(staffed, "sStaffed", "outerHarvestEnergyCarrier")],
        },
        distances: {[threat]: 2, [staffed]: 1, [clean]: 3},
        retreats: [threat],
    });

    f.context.StrategyOuterHarvest.exec(f.home);
    assert.deepEqual(f.events.filter(e => /^(keeper|carrier):/.test(e)), [
        `keeper:${clean}`, `carrier:${clean}`, `keeper:${staffed}`, `carrier:${staffed}`,
    ], "clean recovery runs before the nearer staffed mine; the threatened mine gets no keeper/carrier");
    assert.ok(f.events.includes(`defenser:${threat}`), "the unrelated threatened mine still requests its missing defender");
    assert.ok(f.creepReads.some(([role, includeSpawning]) => role === "harvestEnergyKeeper" && includeSpawning === false),
        "queued/in-transit keepers must be included via creeps(role, false)");
    assert.ok(f.creepReads.some(([role, includeSpawning]) => role === "outerHarvestEnergyCarrier" && includeSpawning === false),
        "queued/in-transit carriers must be included via creeps(role, false)");
}

// Full visible source container with a keeper but no carrier is urgent recovery. It must
// run ahead of a normal same-home mine; the optional reserver callback waits until then.
{
    const normal = "W1N3", full = "W1N2";
    const container = {
        id: "full-container",
        store: {energy: 2000, getCapacity: () => 2000},
    };
    const f = makeFixture({
        flags: [flag(normal, normal), flag(full, full)],
        rooms: {[normal]: mineRoom(normal), [full]: mineRoom(full)},
        roomMemory: {
            [normal]: {stationSources: {sNormal: sourceMemory("sNormal")}},
            [full]: {stationSources: {sFull: sourceMemory("sFull", "full-container")}},
        },
        creeps: {
            harvestEnergyKeeper: [
                assignedCreep(normal, "sNormal", "harvestEnergyKeeper"),
                assignedCreep(full, "sFull", "harvestEnergyKeeper"),
            ],
            // This in-transit carrier is assigned to the normal mine, not the full one.
            outerHarvestEnergyCarrier: [assignedCreep(normal, "sNormal", "outerHarvestEnergyCarrier")],
        },
        distances: {[normal]: 1, [full]: 4},
    });
    f.objects[container.id] = container;

    f.context.StrategyOuterHarvest.exec(f.home);
    assert.ok(f.events.indexOf(`carrier:${full}`) >= 0,
        "the full-container mine gets a carrier request despite its existing in-transit keeper");
    assert.ok(f.events.indexOf(`carrier:${full}`) < f.events.indexOf("reservers"),
        "full-container recovery runs before the optional reserve callback");
    assert.ok(f.events.indexOf("reservers") < f.events.indexOf(`keeper:${normal}`),
        "the optional reserve callback runs before normal dispatch once urgent recovery is handled");
    assert.ok(f.events.indexOf(`carrier:${full}`) < f.events.indexOf(`keeper:${normal}`),
        "the full-container recovery mine beats a nearer ordinary mine");
}

// With no urgent recovery, the optional reserve remains ahead of ordinary outer production.
{
    const normal = "W1N2";
    const f = makeFixture({
        flags: [flag(normal, normal)],
        rooms: {[normal]: mineRoom(normal)},
        roomMemory: {[normal]: {stationSources: {sNormal: sourceMemory("sNormal")}}},
        creeps: {
            harvestEnergyKeeper: [assignedCreep(normal, "sNormal", "harvestEnergyKeeper")],
            outerHarvestEnergyCarrier: [assignedCreep(normal, "sNormal", "outerHarvestEnergyCarrier")],
        },
    });
    f.context.StrategyOuterHarvest.exec(f.home);
    assert.deepEqual(f.events, ["reservers", `keeper:${normal}`, `carrier:${normal}`],
        "without urgent recovery, optional reserve still precedes normal production");
}

// Home-core priority is an absolute gate: no external keeper, carrier, or reserver launch.
{
    const target = "W1N2";
    const f = makeFixture({
        flags: [flag(target, target)],
        rooms: {[target]: mineRoom(target)},
        roomMemory: {[target]: {stationSources: {s: sourceMemory("s")}}},
    });
    f.context.__homeReady = false;
    f.context.StrategyOuterHarvest.exec(f.home);
    assert.deepEqual(f.events, [], "unready home economy launches no external roles");
}

// Outer defenders are the highest-priority outer role: dispatch them before
// reserver / keeper / carrier even when a recovery or nearer mine exists.
{
    const threat = "W1N2", clean = "W1N3";
    const f = makeFixture({
        flags: [flag(threat, threat), flag(clean, clean)],
        rooms: {[threat]: mineRoom(threat, {threatened: true}), [clean]: mineRoom(clean)},
        roomMemory: {
            [threat]: {stationSources: {sThreat: sourceMemory("sThreat")}},
            [clean]: {stationSources: {sClean: sourceMemory("sClean")}},
        },
        distances: {[threat]: 5, [clean]: 1},
    });
    f.context.StrategyOuterHarvest.exec(f.home);
    assert.equal(f.events[0], `defenser:${threat}`,
        "threatened mine's defender must be dispatched before any outer economy role");
    assert.ok(f.events.filter(e => /^(reservers|keeper|carrier):/.test(e)).length > 0,
        "safe mines still dispatch their economy after defense");
}

console.log("outer recovery dispatch ordering: OK");
