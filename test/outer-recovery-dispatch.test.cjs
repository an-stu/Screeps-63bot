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
        FIND_STRUCTURES: 107,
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

function assignedCreep(roomName, id, role, {spawning = false} = {}) {
    // Physical location deliberately stays at home: the task head is the assignment
    // source of truth for a queued/in-transit creep.
    return {
        room: {name: "W1N1"},
        spawning,
        memory: {tasks: [{roomName, id}]},
        headTask: () => ({roomName, id}),
        lastTask: () => null,
        role,
    };
}

function sourceMemory(id, container) {
    return {id, ...(container ? {container} : {})};
}

// Keeper coverage is per source, not merely per target room. A miner that is
// spawning or travelling from the home room still covers its assigned source.
{
    const target = "W1N2";
    const sources = {s1: sourceMemory("s1"), s2: sourceMemory("s2")};
    const missing = makeFixture({
        flags: [flag(target, target)],
        rooms: {[target]: mineRoom(target)},
        roomMemory: {[target]: {stationSources: sources}},
        creeps: {harvestEnergyKeeper: [assignedCreep(target, "s1", "harvestEnergyKeeper")]},
    });
    assert.equal(missing.context.StrategyOuterHarvest.orderOuterMines(missing.home, [flag(target, target)])[0].rank, 2,
        "a source without its own keeper ranks as missing even when another source in the room is staffed");

    const covered = makeFixture({
        flags: [flag(target, target)],
        rooms: {[target]: mineRoom(target)},
        roomMemory: {[target]: {stationSources: sources}},
        creeps: {harvestEnergyKeeper: [
            assignedCreep(target, "s1", "harvestEnergyKeeper"),
            assignedCreep(target, "s2", "harvestEnergyKeeper", {spawning: true}),
        ]},
    });
    assert.equal(covered.context.StrategyOuterHarvest.orderOuterMines(covered.home, [flag(target, target)])[0].rank, 0,
        "a spawning/in-transit keeper assigned to the second source suppresses a false missing-miner rank");
    assert.ok(covered.creepReads.some(([role, includeSpawning]) => role === "harvestEnergyKeeper" && includeSpawning === false),
        "source coverage includes spawning and in-transit keepers from the home room");
}

// A threatened/retreated mine with no defender must not stall unrelated safe mines.
// Missing miners are dispatched before any carrier, with the missing mine first in each pass.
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
        `keeper:${clean}`, `keeper:${staffed}`, `carrier:${clean}`, `carrier:${staffed}`,
    ], "all safe mine keepers run before carrier dispatch; the threatened mine gets neither");
    assert.ok(f.events.includes(`defenser:${threat}`), "the unrelated threatened mine still requests its missing defender");
    assert.ok(f.creepReads.some(([role, includeSpawning]) => role === "harvestEnergyKeeper" && includeSpawning === false),
        "queued/in-transit keepers must be included via creeps(role, false)");
    assert.ok(f.creepReads.some(([role, includeSpawning]) => role === "outerHarvestEnergyCarrier" && includeSpawning === false),
        "queued/in-transit carriers must be included via creeps(role, false)");
}

// Give every safe eligible mine a miner/keeper pass before starting any external
// carrier. Real defense and unknown-intel/scout handling remain ahead of economy.
{
    const threat = "W1N2", safeA = "W1N3", safeB = "W1N4", scout = "W1N5";
    const f = makeFixture({
        flags: [flag(safeA, safeA), flag(threat, threat), flag(scout, scout), flag(safeB, safeB)],
        rooms: {
            [threat]: mineRoom(threat, {threatened: true}),
            [safeA]: mineRoom(safeA),
            [safeB]: mineRoom(safeB),
        },
        roomMemory: {
            [threat]: {stationSources: {sThreat: sourceMemory("sThreat")}},
            [safeA]: {stationSources: {sA: sourceMemory("sA")}},
            [safeB]: {stationSources: {sB: sourceMemory("sB")}},
        },
        distances: {[threat]: 1, [safeA]: 3, [safeB]: 2, [scout]: 4},
    });
    f.context.OuterInvaderDefense = {
        needsScout: name => name === scout,
        settleAbsent() {},
    };

    f.context.StrategyOuterHarvest.exec(f.home);
    const minerIndexes = [safeA, safeB].map(name => f.events.indexOf(`keeper:${name}`));
    const firstCarrier = f.events.findIndex(e => e.startsWith("carrier:"));
    assert.ok(f.events.indexOf(`defenser:${threat}`) >= 0
        && f.events.indexOf(`defenser:${threat}`) < Math.min(...minerIndexes),
    "a real threat defender keeps priority over the safe-miner pass");
    assert.ok(f.events.indexOf(`defenser:${scout}`) >= 0
        && f.events.indexOf(`defenser:${scout}`) < Math.min(...minerIndexes),
    "unknown-intel/scout handling remains ahead of safe economy dispatch");
    assert.ok(minerIndexes.every(i => i >= 0 && i < firstCarrier),
        "each safe eligible mine gets a keeper pass before any external carrier request");
    assert.ok(!f.events.includes(`keeper:${scout}`) && !f.events.includes(`carrier:${scout}`),
        "an unknown-intel mine does not receive economic creeps before scouting");
}

// Full visible source container with a keeper but no carrier is urgent recovery. Its
// carrier request stays ahead of ordinary mine carrier requests after the miner pass.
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
    const carrierCalls = f.events.filter(e => e.startsWith("carrier:"));
    assert.deepEqual(carrierCalls, [`carrier:${full}`, `carrier:${normal}`],
        "full-container rescue stays ahead of ordinary mines among carrier requests");
    const fullCarrier = f.events.indexOf(`carrier:${full}`);
    const reserver = f.events.indexOf("reservers");
    const normalCarrier = f.events.indexOf(`carrier:${normal}`);
    const lastKeeper = Math.max(...f.events.map((e, i) => e.startsWith("keeper:") ? i : -1));
    assert.ok(fullCarrier < reserver && reserver < normalCarrier,
        "urgent full-container carrier precedes the normal reserve callback and carrier; reserve precedes ordinary carrier");
    assert.ok(lastKeeper < reserver,
        "the normal reserve callback runs only after every eligible mine keeper has had a pass");
}

// With no urgent recovery, the ordinary reserve runs after the miner pass but before carriers.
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
    assert.deepEqual(f.events, [`keeper:${normal}`, "reservers", `carrier:${normal}`],
        "normal reserve runs after the keeper pass and before ordinary carrier dispatch");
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

// 无视野安全判定：Invader-only 的最后目击按它当时的剩余 TTL 到期，
// 不再套固定 3000 tick；有新的其它敌对目标时仍用固定记忆窗口。
{
    const target = "W1N2";
    const fl = flag(target, target);
    const f = makeFixture({
        flags: [fl],
        rooms: {},
        roomMemory: {[target]: {
            lastHostileSeen: 1000,
            outerInvaderSeen: {n: 1, t: 1000, maxTtl: 80, expireAt: 1080},
        }},
        distances: {[target]: 1},
    });
    const S = f.context.StrategyOuterHarvest;
    f.context.Game.time = 1050;
    assert.equal(S.roomNeedsDefense(undefined, fl), true, "未到最后目击 Invader 的 TTL 到期前仍是威胁");
    f.context.Game.time = 1081;
    assert.equal(S.roomNeedsDefense(undefined, fl), false, "超过最后目击 TTL 后按安全处理");
    f.context.Game.time = 1200;
    delete f.context.Memory.rooms[target].outerInvaderSeen.expireAt;
    assert.equal(S.roomNeedsDefense(undefined, fl), true, "没有 TTL 记录才退回固定 3000 tick 兜底");
}

console.log("outer recovery dispatch ordering: OK");
