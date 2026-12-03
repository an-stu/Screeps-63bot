// VM regressions for cross-shard supply planning and terminal delivery.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "modules", "strategy_crossShardSupply.js"), "utf8");
const INTEL_KEY = "_supplyIntel";
const NOW = 1_000_000;

function load({shard = "shard3", time = 100, now = NOW, routes = {}, intel = null, terminals = [],
    freightBudget = (_from, _to, _resource, amount) => amount} = {}) {
    const roomByName = Object.fromEntries(terminals.map(room => [room.name, room]));
    const world = {sends:[], published:[], normalRooms:terminals};
    terminals.forEach(room => { room.terminal.send = (resource, amount, toRoom) => {
        world.sends.push({from:room.name, to:toRoom, resource, amount});
        room.terminal.store[resource] = (room.terminal.store[resource] || 0) - amount;
        const target = roomByName[toRoom];
        if (target) target.terminal.store[resource] = (target.terminal.store[resource] || 0) + amount;
        return 0;
    }; });

    const ctx = {
        console,
        FIND_STRUCTURES: "structures",
        STRUCTURE_PORTAL: "portal",
        OK: 0,
        Date: {now:() => now},
        RESOURCE_ENERGY: "energy",
        RESOURCE_BATTERY: "battery",
        Memory: {crossShardSupply:{}, crossShardHauls:{}},
        Game: {
            time,
            shard:{name:shard},
            rooms:Object.fromEntries(terminals.map(room => [room.name, room])),
            creeps:{},
            map:{
                getRoomLinearDistance() { return 1; },
                findRoute(from, to) {
                    const distance = routes[from + ">" + to] ?? routes[to] ?? 2;
                    return Array.from({length:distance}, (_, i) => ({room:"route" + i}));
                },
            },
        },
        ManagerRooms: {getNormalRoom() { return world.normalRooms; }},
        ManagerCrossShard: {
            SUPPLY_INTEL_KEY:INTEL_KEY,
            shardData:{shard2:{[INTEL_KEY]:intel}},
            publishSupplyIntel(snapshot) { world.published.push(snapshot); },
        },
        StationDefense: {repairWorkerBoost(room) { return room.repairBoost === true; }},
        StrategyResourceBalance: {freightBudget},
    };
    ctx.global = ctx;
    vm.runInNewContext(SOURCE, ctx, {filename:"strategy_crossShardSupply.js"});
    return {ctx, world};
}

function makeRoom(name, {terminal = {}, storage = {}, spawn = true, factory = false, factoryLevel, repairBoost = false} = {}) {
    const termStore = Object.assign({}, terminal);
    termStore.getFreeCapacity = function () {
        const used = Object.values(termStore).reduce((sum, value) => sum + (typeof value === "number" ? value : 0), 0);
        return Math.max(0, 100_000 - used);
    };
    const store = Object.assign({}, storage);
    const terminalObject = {
        my:true,
        cooldown:0,
        _send:false,
        store:termStore,
        isActive() { return true; },
    };
    return {
        name,
        my:true,
        terminal:terminalObject,
        storage:{store},
        factory:factory ? {my:true, isActive() { return true; },
            ...(factoryLevel === undefined ? {} : {level:factoryLevel})} : undefined,
        repairBoost,
        spawn:spawn ? [{}] : [],
        find() { return []; },
    };
}

function intel(demand, gateways, at = NOW) {
    return {at, demand, gateways};
}

const SUPPLY_HUB = "E41S31";
const SUPPLY_TARGET = "E42S31";
const SUPPLY_PORTAL = "E40S30";

function supplyJob(resource, extra = {}) {
    return {
        supply:true, lifetime:true, originShard:"shard3", sourceRoom:SUPPLY_HUB,
        targetShard:"shard2", targetRoom:SUPPLY_TARGET, returnRoom:SUPPLY_PORTAL,
        resource, reserve:3000, batch:1250, enabled:true, done:false, inFlight:{},
        path:[{shard:"shard3", roomName:SUPPLY_PORTAL, x:14, y:8}],
        ...extra,
    };
}

function assignmentRun({demand, terminals, free = 10000, now = NOW} = {}) {
    const remote = intel(demand, {
        [SUPPLY_PORTAL]:{room:SUPPLY_TARGET, distance:1, free},
    });
    const run = load({terminals, intel:remote, now});
    run.ctx.Memory.crossShardSupply.route = {
        portal:SUPPLY_PORTAL, from:SUPPLY_HUB, to:SUPPLY_TARGET, distance:2,
    };
    return run;
}

// Shard 2 counts the net deficit across all eligible rooms. A surplus in one
// room offsets a deficit in another; it is not a cross-shard import demand.
{
    const rooms = [
        makeRoom("E41S31", {terminal:{XGH2O:3000}}),
        makeRoom("E42S31", {terminal:{XGH2O:1000}}),
    ];
    const {ctx, world} = load({shard:"shard2", terminals:rooms});
    ctx.StrategyCrossShardSupply.exec();

    assert.equal(world.published.length, 1, "shard 2 publishes its scheduled supply snapshot");
    assert.ok(!world.published[0].demand.some(row => row.resource === "XGH2O"),
        "combined XGH2O inventory exceeds both rooms' 900-unit targets");
}

// Common boost demand leads the published priorities: LH2O/GH2O are priority
// 6, everyday LH/GH are priority 5, and XGH2O remains a 900-unit T3 policy.
{
    const room = makeRoom("E41S31", {factory:true});
    const {ctx, world} = load({shard:"shard2", terminals:[room]});
    ctx.StrategyCrossShardSupply.exec();

    const demand = world.published[0].demand;
    const byResource = Object.fromEntries(demand.map(row => [row.resource, row]));
    assert.deepEqual([byResource.LH2O.shortage, byResource.LH2O.score], [1200, 6],
        "one developed room publishes the 1200 LH2O target at priority 6");
    assert.deepEqual([byResource.GH2O.shortage, byResource.GH2O.score], [1500, 6],
        "one developed room publishes the 1500 GH2O target at priority 6");
    assert.deepEqual([byResource.LH.shortage, byResource.LH.score], [1200, 5],
        "LH keeps its 1200 target at priority 5");
    assert.deepEqual([byResource.GH.shortage, byResource.GH.score], [2500, 5],
        "GH keeps its 2500 target at priority 5");
    assert.deepEqual([byResource.XGH2O.shortage, byResource.XGH2O.score], [900, 3],
        "XGH2O remains a supported 900-unit destination policy");
    for (const resource of ["L", "alloy", "XLH2O", "XGH2O"]) {
        assert.ok(demand.findIndex(row => row.resource === "LH2O") < demand.findIndex(row => row.resource === resource),
            `LH2O demand ranks ahead of ${resource}`);
        assert.ok(demand.findIndex(row => row.resource === "GH2O") < demand.findIndex(row => row.resource === resource),
            `GH2O demand ranks ahead of ${resource}`);
    }
}

// Factory buffers are opportunistic: even an empty factory cannot overtake a
// barely actionable compound shortage (the 250 minimum batch).
{
    const room = makeRoom("E41S31", {terminal:{LH2O:950}, factory:true});
    const {ctx, world} = load({shard:"shard2", terminals:[room]});
    ctx.StrategyCrossShardSupply.exec();
    const demand = world.published[0].demand;
    const lh2o = demand.findIndex(row => row.resource === "LH2O");
    const alloy = demand.findIndex(row => row.resource === "alloy");
    assert.equal(demand[lh2o].shortage, 250, "LH2O is just actionable at the minimum batch");
    assert.ok(lh2o >= 0 && alloy > lh2o, "zero-stock factory demand stays below LH2O");
}

// Each active factory wants 1,500 of each finished bar at score 4, while its
// source-side reserve is also 1,500. Finished bars outrank ordinary factory
// commodities but stay behind a full LH2O/GH2O shortage.
{
    const barResources = ["utrium_bar", "lemergium_bar", "keanium_bar", "zynthium_bar"];
    const factory = makeRoom("E41S31", {factory:true});
    const {ctx, world} = load({shard:"shard2", terminals:[factory]});
    ctx.StrategyCrossShardSupply.exec();

    const demand = world.published[0].demand;
    const byResource = Object.fromEntries(demand.map(row => [row.resource, row]));
    for (const resource of barResources) {
        assert.deepEqual([byResource[resource].shortage, byResource[resource].score], [1500, 4],
            `one active factory requests 1,500 ${resource} at score 4`);
        assert.ok(demand.findIndex(row => row.resource === "LH2O") < demand.findIndex(row => row.resource === resource),
            `full LH2O demand ranks ahead of ${resource}`);
        assert.ok(demand.findIndex(row => row.resource === "GH2O") < demand.findIndex(row => row.resource === resource),
            `full GH2O demand ranks ahead of ${resource}`);
        assert.ok(demand.findIndex(row => row.resource === resource) < demand.findIndex(row => row.resource === "alloy"),
            `${resource} ranks ahead of ordinary factory commodity alloy`);
    }

    for (const resource of barResources) {
        const source = makeRoom("E41S31", {terminal:{[resource]:3000}});
        const remote = intel([{resource, shortage:1250}], {
            E40S30:{room:"E42S31", distance:1, free:10000},
        });
        const origin = load({terminals:[source], intel:remote});
        origin.ctx.StrategyCrossShardSupply.exec();
        assert.equal(origin.ctx.Memory.crossShardHauls[`supply:${resource}`]?.reserve, 1500,
            `${resource} courier job retains 1,500 at its source`);
    }
}

// A room without a factory contributes no bar demand. Ghodium melt is needed
// only by active level-3/5 factories, not unlevelled or other-level factories.
{
    const noFactory = makeRoom("E41S31");
    const noFactoryRun = load({shard:"shard2", terminals:[noFactory]});
    noFactoryRun.ctx.StrategyCrossShardSupply.exec();
    for (const resource of ["utrium_bar", "lemergium_bar", "keanium_bar", "zynthium_bar", "ghodium_melt"]) {
        assert.ok(!noFactoryRun.world.published[0].demand.some(row => row.resource === resource),
            `${resource} is not demanded without an active factory`);
    }

    const levels = [undefined, 2, 3, 5].map((factoryLevel, index) => makeRoom(`E4${index + 1}S31`, {
        factory:true, factoryLevel,
    }));
    const levelsRun = load({shard:"shard2", terminals:levels});
    levelsRun.ctx.StrategyCrossShardSupply.exec();
    const melt = levelsRun.world.published[0].demand.find(row => row.resource === "ghodium_melt");
    assert.deepEqual([melt.shortage, melt.score], [2000, 4],
        "only the active level-3 and level-5 factories contribute 1,000 ghodium_melt each");
}

// On shard 2's scheduled balance, aggregate bar stock can move from a
// non-factory donor to an eligible factory. The transfer still goes through
// the fee budget and one-send guard; non-factories never become receivers.
{
    const donor = makeRoom("E41S31", {terminal:{
        utrium_bar:3000, lemergium_bar:3000, keanium_bar:3000, zynthium_bar:3000,
    }, storage:{U:250}});
    const factory = makeRoom("E42S31", {factory:true});
    const bystander = makeRoom("E43S31");
    const budgets = [];
    const {ctx, world} = load({shard:"shard2", time:100, terminals:[donor, factory, bystander],
        freightBudget(from, to, resource, amount) {
            budgets.push({from:from.name, to, resource, amount});
            return Math.min(amount, 900);
        }});
    ctx.StrategyCrossShardSupply.exec();

    assert.equal(world.sends.length, 1, "all eligible bar balances still permit only one local send");
    assert.deepEqual(world.sends[0], {
        from:donor.name, to:factory.name, resource:"utrium_bar", amount:900,
    }, "the non-factory donor sends only the amount allowed by the freight budget");
    assert.deepEqual(budgets, [{from:donor.name, to:factory.name, resource:"utrium_bar", amount:1250}],
        "the fee guard sees the bounded 1,250-unit candidate");
    assert.equal(factory.terminal.store.utrium_bar, 900);
    assert.equal(bystander.terminal.store.utrium_bar || 0, 0, "a non-factory room never receives bars");
    assert.equal(donor.storage.store.U, 250, "balancing does not automatically decompress bars into raw minerals");
    assert.equal(factory.terminal.store.U || 0, 0, "bar transfer does not create raw minerals at the factory");
    assert.ok(world.sends.every(send => send.resource.endsWith("_bar")),
        "local balancing transfers finished bars rather than decompressed commodities");
}

// Shard 2 can redistribute globally sufficient everyday boosts locally. It
// sends one batch at most, and each donor retains its own per-room target.
{
    const targets = {LH:1200, LH2O:1200, GH2O:1500, GH:2500};
    for (const [resource, target] of Object.entries(targets)) {
        const donor = makeRoom("E41S31", {terminal:{[resource]:2 * target}});
        const receiver = makeRoom("E42S31");
        const {ctx, world} = load({shard:"shard2", time:100, terminals:[donor, receiver]});
        ctx.StrategyCrossShardSupply.exec();

        assert.equal(world.sends.length, 1, `${resource} balance is one local send per scheduled tick`);
        assert.equal(world.sends[0].resource, resource);
        assert.ok(world.sends[0].amount <= 1250 && world.sends[0].amount >= 250,
            `${resource} balancing stays within the 250–1250 batch bounds`);
        assert.equal(world.sends[0].from, donor.name);
        assert.equal(world.sends[0].to, receiver.name);
        assert.ok(donor.terminal.store[resource] >= target,
            `${resource} donor retains its ${target}-unit per-room target`);
        assert.ok(!world.published[0].demand.some(row => row.resource === resource),
            `global ${resource} sufficiency creates no import demand`);
    }

    const donor = makeRoom("E41S31", {terminal:{LH:2450, LH2O:2450, GH2O:3000, GH:5000}});
    const receiver = makeRoom("E42S31");
    const {ctx, world} = load({shard:"shard2", time:100, terminals:[donor, receiver]});
    ctx.StrategyCrossShardSupply.exec();
    assert.equal(world.sends.length, 1, "multiple eligible boosts still produce at most one local send");
    assert.equal(world.sends[0].resource, "LH", "local balancing follows its fixed boost order");
    assert.ok(world.sends[0].amount <= 1250);

    const offCadence = makeRoom("E41S31", {terminal:{LH:2450}});
    const offCadenceTarget = makeRoom("E42S31");
    const offCadenceRun = load({shard:"shard2", time:120, terminals:[offCadence, offCadenceTarget]});
    offCadenceRun.ctx.StrategyCrossShardSupply.exec();
    assert.equal(offCadenceRun.world.sends.length, 0, "local balancing waits for the 100-tick cadence");

    const originDonor = makeRoom("E41S31", {terminal:{LH:2450}});
    const originTarget = makeRoom("E42S31");
    const originRun = load({shard:"shard3", time:100, terminals:[originDonor, originTarget]});
    originRun.ctx.StrategyCrossShardSupply.exec();
    assert.equal(originRun.world.sends.length, 0, "local boost balancing is shard-2-only");
}

// The special shard-2 repair room wins the LH balancing queue even when a
// different room has less LH and therefore a larger raw deficit.
{
    const donor = makeRoom("E41S31", {terminal:{LH:2500}});
    const boosted = makeRoom("E42S31", {terminal:{LH:800}, repairBoost:true});
    const lower = makeRoom("E43S31");
    const {ctx, world} = load({shard:"shard2", time:100, terminals:[donor, boosted, lower]});
    ctx.StrategyCrossShardSupply.exec();

    assert.equal(world.sends.length, 1);
    assert.equal(world.sends[0].resource, "LH");
    assert.equal(world.sends[0].to, boosted.name,
        "repair-boost room ranks ahead of a room with less LH");
    assert.equal(lower.terminal.store.LH || 0, 0, "the lower-stock ordinary room does not jump the boosted room");
}

// On shard 3, route selection uses the nearest portal pair, then stages stock
// from another local terminal into that portal hub instead of dispatching from
// the donor room or creating a courier job before staging arrives.
{
    const hub = makeRoom("E41S31");
    const donor = makeRoom("E49S31", {terminal:{XGH2O:5000}});
    const routes = {
        "E41S31>E40S30":1, "E49S31>E40S30":2,
        "E41S31>E50S30":5, "E49S31>E50S30":1,
        "E41S31>E50S20":10, "E49S31>E50S20":10,
        "E41S31>W30N50":10, "E49S31>W30N50":10,
    };
    const remote = intel([{resource:"XGH2O", shortage:2500}], {
        E40S30:{room:"E42S31", distance:1, free:10000},
        E50S30:{room:"E42S31", distance:5, free:10000},
    });
    const {ctx, world} = load({terminals:[hub, donor], routes, intel:remote});
    ctx.StrategyCrossShardSupply.exec();

    assert.equal(ctx.Memory.crossShardSupply.route.portal, "E40S30", "minimum combined route chooses E40S30");
    assert.equal(ctx.Memory.crossShardSupply.route.from, hub.name, "E40S30 is paired with its nearest local terminal");
    assert.deepEqual(world.sends.map(send => [send.from, send.to, send.resource]), [[donor.name, hub.name, "XGH2O"]],
        "a local terminal stages into the selected portal hub");
    assert.equal(world.sends[0].amount, 1250);
    assert.equal(Object.keys(ctx.Memory.crossShardHauls).length, 0,
        "the donor does not receive a courier job while the hub has no stock");
}

// Four eligible resources prove the default and configured ceiling are three;
// a smaller explicit setting still reduces that ceiling.
{
    const makeRun = (free = 10000, configured) => {
        const hub = makeRoom("E41S31", {terminal:{XGH2O:5000, L:5000, G:5000, GH:5000}});
        const remote = intel([
            {resource:"XGH2O", shortage:3000},
            {resource:"L", shortage:3000},
            {resource:"G", shortage:3000},
            {resource:"GH", shortage:3000},
        ], {E40S30:{room:"E42S31", distance:1, free}});
        const run = load({terminals:[hub], intel:remote});
        if (configured !== undefined) run.ctx.Memory.crossShardHaulMaxInFlight = configured;
        return run;
    };

    const defaultRun = makeRun();
    assert.equal(defaultRun.ctx.StrategyCrossShardSupply.courierCap(), 3,
        "an unset in-flight setting defaults to the three-courier cap");
    defaultRun.ctx.StrategyCrossShardSupply.exec();
    const defaultJobs = Object.values(defaultRun.ctx.Memory.crossShardHauls);
    assert.equal(defaultJobs.length, 3, "the default opens exactly three of four eligible resource jobs");
    assert.equal(new Set(defaultJobs.map(job => job.resource)).size, 3,
        "each automatic courier job serves a different resource");
    assert.deepEqual(defaultJobs.map(job => job.resource), ["XGH2O", "L", "G"],
        "the first three eligible deficits in snapshot order are selected");
    assert.ok(defaultJobs.every(job => job.lifetime === true), "automatic jobs are replenished over one courier lifetime");
    assert.ok(defaultJobs.every(job => !Object.hasOwn(job, "amount")), "automatic lifetime jobs have no fixed total amount");

    const highRun = makeRun(10000, 9);
    assert.equal(highRun.ctx.StrategyCrossShardSupply.courierCap(), 3,
        "a configured value above the ceiling remains capped at three");
    highRun.ctx.StrategyCrossShardSupply.exec();
    assert.equal(Object.keys(highRun.ctx.Memory.crossShardHauls).length, 3,
        "configured 9 still opens only three jobs despite the fourth eligible deficit");

    const lowRun = makeRun(10000, 2);
    assert.equal(lowRun.ctx.StrategyCrossShardSupply.courierCap(), 2,
        "an explicit lower setting remains honored");
    lowRun.ctx.StrategyCrossShardSupply.exec();
    assert.equal(Object.keys(lowRun.ctx.Memory.crossShardHauls).length, 2,
        "the explicit lower setting restricts the number of opened jobs");

    // Headroom follows the hard three-courier ceiling: 3 × 1,250 = 3,750.
    const belowHeadroom = makeRun(3749, 9);
    belowHeadroom.ctx.StrategyCrossShardSupply.exec();
    assert.equal(Object.keys(belowHeadroom.ctx.Memory.crossShardHauls).length, 0,
        "portal headroom below 3,750 blocks courier dispatch");
    const atHeadroom = makeRun(3750, 9);
    atHeadroom.ctx.StrategyCrossShardSupply.exec();
    assert.equal(Object.keys(atHeadroom.ctx.Memory.crossShardHauls).length, 3,
        "portal headroom of exactly 3,750 permits the three-courier ceiling");
}

// Existing in-flight lifetime jobs are not replaced by newly ranked boost
// demand. A partial fleet opens its remaining slots without duplicating an
// already active resource.
{
    const portal = "E40S30";
    const remoteDemand = [
        {resource:"GH2O", shortage:1500}, {resource:"LH2O", shortage:1200},
        {resource:"L", shortage:3000}, {resource:"GH", shortage:2500},
    ];
    const makeLifetime = resource => ({supply:true, lifetime:true, originShard:"shard3",
        sourceRoom:"E41S31", targetRoom:"E42S31", returnRoom:portal, resource,
        enabled:true, done:false, inFlight:{hauler:{loaded:1}}, path:[{x:14,y:8}]});
    const remote = intel(remoteDemand, {E40S30:{room:"E42S31", distance:1, free:10000}});

    const hub = makeRoom("E41S31", {terminal:{LH2O:5000, GH2O:5000, L:5000, GH:5000}});
    const full = load({terminals:[hub], intel:remote});
    const gh2o = makeLifetime("GH2O"), lh2o = makeLifetime("LH2O"), l = makeLifetime("L");
    full.ctx.Memory.crossShardHauls = {"supply:GH2O":gh2o, "supply:LH2O":lh2o, "supply:L":l};
    full.ctx.StrategyCrossShardSupply.exec();
    assert.strictEqual(full.ctx.Memory.crossShardHauls["supply:GH2O"], gh2o,
        "the first active lifetime remains untouched");
    assert.strictEqual(full.ctx.Memory.crossShardHauls["supply:LH2O"], lh2o,
        "the second active lifetime remains untouched");
    assert.strictEqual(full.ctx.Memory.crossShardHauls["supply:L"], l,
        "the third active lifetime remains untouched");
    assert.equal(Object.keys(full.ctx.Memory.crossShardHauls).length, 3,
        "newly higher-ranked demand cannot replace a full three-job fleet");
    assert.equal(full.ctx.Memory.crossShardHauls["supply:GH"], undefined,
        "the fourth eligible resource waits while all three lifetime slots are active");

    const oneHub = makeRoom("E41S31", {terminal:{LH2O:5000, GH2O:5000, L:5000, GH:5000}});
    const open = load({terminals:[oneHub], intel:remote});
    const existing = makeLifetime("GH2O");
    open.ctx.Memory.crossShardHauls = {"supply:GH2O":existing};
    open.ctx.StrategyCrossShardSupply.exec();
    assert.strictEqual(open.ctx.Memory.crossShardHauls["supply:GH2O"], existing,
        "an active resource lifetime is retained instead of duplicated");
    assert.ok(open.ctx.Memory.crossShardHauls["supply:LH2O"]?.lifetime,
        "the first remaining eligible deficit opens in snapshot order");
    assert.ok(open.ctx.Memory.crossShardHauls["supply:L"]?.lifetime,
        "the second remaining slot opens the next eligible distinct resource");
    assert.equal(open.ctx.Memory.crossShardHauls["supply:GH"], undefined,
        "the fourth resource waits after the two remaining slots are filled");
    const partialJobs = Object.values(open.ctx.Memory.crossShardHauls);
    assert.equal(partialJobs.length, 3, "one existing lifetime leaves exactly two slots to fill");
    assert.equal(new Set(partialJobs.map(job => job.resource)).size, 3,
        "partially filling the fleet never opens duplicate resource lifetimes");
}

// Actual receipts newer than a snapshot reduce that snapshot's quote once;
// after a newer snapshot includes the delivery, it must not be deducted again.
{
    const hub = makeRoom("E41S31", {terminal:{XGH2O:5000}});
    const remote = intel([{resource:"XGH2O", shortage:1000}], {
        E40S30:{room:"E42S31", distance:1, free:10000},
    }, NOW);
    const {ctx} = load({terminals:[hub], intel:remote});
    ctx.Memory.crossShardSupply.route = {portal:"E40S30", from:hub.name, to:"E42S31"};
    const job = {enabled:true, returnRoom:"E40S30", sourceRoom:hub.name,
        targetRoom:"E42S31", resource:"XGH2O"};

    ctx.StrategyCrossShardSupply.recordReceipt("XGH2O", 300, NOW + 1);
    ctx.StrategyCrossShardSupply.recordReceipt("L", 500, NOW + 1);
    assert.equal(ctx.StrategyCrossShardSupply.loadLimit(job), 1250,
        "有缺口（1000-300=700）就按满编批量装，不按缺口裁剪（用户 2026-12-04）");

    ctx.ManagerCrossShard.shardData.shard2[INTEL_KEY] = intel([{resource:"XGH2O", shortage:1000}], {
        E40S30:{room:"E42S31", distance:1, free:10000},
    }, NOW + 2);
    assert.equal(ctx.StrategyCrossShardSupply.loadLimit(job), 1250,
        "新快照仍缺 1000 ⇒ 继续满编装");

    // 缺口被实际回执完全覆盖后停止装货（不再有新单）。
    ctx.StrategyCrossShardSupply.recordReceipt("XGH2O", 1000, NOW + 3);
    assert.equal(ctx.StrategyCrossShardSupply.loadLimit(job), 0,
        "回执覆盖缺口后 loadLimit 归零");
}

// A retired lifetime cannot reopen against the same intel snapshot. A fresh
// snapshot with no remaining demand also stays closed; only later demand opens
// a new lifetime job.
{
    const hub = makeRoom("E41S31", {terminal:{XGH2O:5000}});
    const remote = intel([{resource:"XGH2O", shortage:5000}], {
        E40S30:{room:"E42S31", distance:1, free:10000},
    }, NOW);
    const {ctx} = load({terminals:[hub], intel:remote, now:NOW + 100});
    ctx.StrategyCrossShardSupply.exec();
    const key = "supply:XGH2O";
    const first = ctx.Memory.crossShardHauls[key];
    assert.ok(first?.lifetime, "initial demand opens a lifetime job");

    // Model the final receipt/retirement state recorded by StrategyCrossShardHaul.
    first.done = true;
    first.inFlight = {};
    ctx.Memory.crossShardSupply.recheckAfter = {XGH2O:NOW + 1};
    ctx.StrategyCrossShardSupply.recordReceipt("XGH2O", 1250, NOW + 1);
    ctx.StrategyCrossShardSupply.exec();
    assert.equal(ctx.Memory.crossShardHauls[key], undefined,
        "the unchanged snapshot cannot immediately recreate a retired job");

    ctx.ManagerCrossShard.shardData.shard2[INTEL_KEY] = intel([], {
        E40S30:{room:"E42S31", distance:1, free:10000},
    }, NOW + 2);
    ctx.Game.time += 100;
    ctx.StrategyCrossShardSupply.exec();
    assert.equal(ctx.Memory.crossShardHauls[key], undefined,
        "a fresh snapshot with no deficiency does not create another courier job");

    ctx.ManagerCrossShard.shardData.shard2[INTEL_KEY] = intel([{resource:"XGH2O", shortage:1000}], {
        E40S30:{room:"E42S31", distance:1, free:10000},
    }, NOW + 3);
    ctx.Game.time += 100;
    ctx.StrategyCrossShardSupply.exec();
    assert.ok(ctx.Memory.crossShardHauls[key]?.lifetime,
        "a newer snapshot with a remaining shortage opens the next lifetime job");
}

// Expired shard-2 snapshots cannot authorize route selection or dispatch.
{
    const hub = makeRoom("E41S31", {terminal:{XGH2O:5000}});
    const stale = intel([{resource:"XGH2O", shortage:5000}], {
        E40S30:{room:"E42S31", distance:1, free:10000},
    }, NOW - 30 * 60 * 1000 - 1);
    const {ctx} = load({terminals:[hub], intel:stale});
    ctx.Memory.crossShardSupply.route = {portal:"old", from:"old", to:"old"};
    ctx.StrategyCrossShardSupply.exec();

    assert.equal(ctx.Memory.crossShardSupply.route, undefined, "stale intel clears the previous route");
    assert.equal(Object.keys(ctx.Memory.crossShardHauls).length, 0, "stale demand cannot create courier jobs");
}

// Import receipts add a bounded terminal quota. Distribution spends only that
// quota from the hub terminal (never from storage), takes precedence over a
// scheduled LH rebalance, and cannot send the quota twice.
{
    const hub = makeRoom("E41S31", {terminal:{GH:4000, LH:2450}, storage:{GH:5000}});
    const target = makeRoom("E42S31");
    const {ctx, world} = load({shard:"shard2", time:100, terminals:[hub, target]});
    ctx.StrategyCrossShardSupply.recordDelivery(hub.name, "GH", 1250);
    assert.equal(ctx.Memory.crossShardSupply.incoming[hub.name].GH.amount, 1250);

    ctx.StrategyCrossShardSupply.exec();
    assert.equal(world.sends.length, 1, "the receipt quota is distributed once");
    assert.deepEqual(world.sends[0], {from:hub.name, to:target.name, resource:"GH", amount:1250});
    assert.equal(hub.terminal.store.GH, 2750, "only terminal stock is spent");
    assert.equal(hub.storage.store.GH, 5000, "storage inventory is untouched");
    assert.equal(target.terminal.store.GH, 1250);
    assert.equal(target.terminal.store.LH || 0, 0, "the proactive LH transfer is skipped after a receipt send");
    assert.equal(ctx.Memory.crossShardSupply.incoming[hub.name].GH.amount, 0,
        "successful local distribution consumes the import quota");

    ctx.Game.time += 20;
    ctx.StrategyCrossShardSupply.exec();
    assert.equal(world.sends.length, 1, "remaining local storage cannot be mistaken for another imported quota");
}

// A returning supply courier can be reassigned only to a fresh, distinct
// resource need with enough hub stock. Earlier entries blocked by the old
// assignment, receipts, another live courier, or a manual job are skipped;
// among the ready candidates, snapshot priority still wins. Selection itself
// must not reserve or rewrite any haul job.
{
    const hub = makeRoom(SUPPLY_HUB, {terminal:{H:3250, GH:5000}});
    const remoteDemand = [
        {resource:"XGH2O", shortage:900}, // same resource as oldJob
        {resource:"LH2O", shortage:300}, // only 200 remains after a new receipt
        {resource:"GH2O", shortage:900}, // another courier owns this resource
        {resource:"L", shortage:900}, // an active manual job owns this resource
        {resource:"H", shortage:300}, // exactly one minimum withdrawal is ready
        {resource:"GH", shortage:900}, // another ready resource ranks below H
    ];
    const run = assignmentRun({demand:remoteDemand, terminals:[hub]});
    const oldJob = supplyJob("XGH2O", {inFlight:{returning:{amount:0}}});
    const otherCourierJob = supplyJob("GH2O", {inFlight:{other:{amount:0}}});
    const manualJob = {
        originShard:"shard3", sourceRoom:SUPPLY_HUB, targetShard:"shard2", targetRoom:SUPPLY_TARGET,
        returnRoom:SUPPLY_PORTAL, resource:"L", amount:1250, delivered:0, enabled:true,
        inFlight:{}, path:[{shard:"shard3", roomName:SUPPLY_PORTAL, x:14, y:8}],
    };
    run.ctx.Memory.crossShardHauls = {
        "supply:XGH2O":oldJob, "supply:GH2O":otherCourierJob, "manual:L":manualJob,
    };
    run.ctx.Memory.crossShardSupply.recentReceipts = [{resource:"LH2O", amount:100, at:NOW}];
    const beforeJobs = JSON.stringify(run.ctx.Memory.crossShardHauls);
    const beforeFlight = JSON.stringify(oldJob.inFlight);

    const assignment = run.ctx.StrategyCrossShardSupply.nextAssignment(oldJob);

    assert.equal(assignment?.key, "supply:H", "the highest-ranked ready candidate is selected");
    assert.equal(assignment?.job?.resource, "H");
    assert.equal(assignment?.job?.sourceRoom, SUPPLY_HUB);
    assert.equal(assignment?.job?.targetRoom, SUPPLY_TARGET);
    assert.equal(assignment?.job?.returnRoom, SUPPLY_PORTAL);
    assert.equal(JSON.stringify(run.ctx.Memory.crossShardHauls), beforeJobs,
        "choosing a replacement does not insert or rewrite a haul job");
    assert.equal(JSON.stringify(oldJob.inFlight), beforeFlight,
        "choosing a replacement does not alter the old in-flight reservation");
}

// A same-route, empty queued supply job is reusable; its existing key/object
// is returned instead of being duplicated.
{
    const hub = makeRoom(SUPPLY_HUB, {terminal:{LH2O:4000}});
    const queued = supplyJob("LH2O");
    const run = assignmentRun({demand:[{resource:"LH2O", shortage:800}], terminals:[hub]});
    run.ctx.Memory.crossShardHauls["supply:LH2O"] = queued;
    const oldJob = supplyJob("XGH2O", {inFlight:{returning:{amount:0}}});

    const assignment = run.ctx.StrategyCrossShardSupply.nextAssignment(oldJob);

    assert.equal(assignment?.key, "supply:LH2O");
    assert.strictEqual(assignment?.job, queued, "the matching queued job is reused by identity");
    assert.deepEqual(Object.keys(run.ctx.Memory.crossShardHauls), ["supply:LH2O"],
        "the queue remains unchanged after selection");
}

// Demand below the fresh 250-unit minimum, or hub inventory less than reserve
// plus one minimum withdrawal, is not a ready reassignment.
{
    const receiptBlocked = assignmentRun({
        demand:[{resource:"LH2O", shortage:300}],
        terminals:[makeRoom(SUPPLY_HUB, {terminal:{LH2O:5000}})],
    });
    receiptBlocked.ctx.Memory.crossShardSupply.recentReceipts = [{resource:"LH2O", amount:51, at:NOW}];
    const oldJob = supplyJob("XGH2O", {inFlight:{returning:{amount:0}}});
    assert.equal(receiptBlocked.ctx.StrategyCrossShardSupply.nextAssignment(oldJob), null,
        "a net fresh need of 249 is below the minimum batch");

    const stockBlocked = assignmentRun({
        demand:[{resource:"H", shortage:300}],
        terminals:[makeRoom(SUPPLY_HUB, {terminal:{H:3249}})],
    });
    assert.equal(stockBlocked.ctx.StrategyCrossShardSupply.nextAssignment(oldJob), null,
        "2,999 reserve plus 249 available at the hub cannot authorize a withdrawal");
}

// Stale intel or transiently insufficient portal terminal headroom pauses
// reassignment rather than retiring the courier or using stale route data.
{
    const hub = makeRoom(SUPPLY_HUB, {terminal:{LH2O:5000}});
    const missingIntel = assignmentRun({demand:[{resource:"LH2O", shortage:500}], terminals:[hub]});
    missingIntel.ctx.ManagerCrossShard.shardData.shard2[INTEL_KEY] = null;
    const oldJob = supplyJob("XGH2O", {inFlight:{returning:{amount:0}}});
    assert.equal(missingIntel.ctx.StrategyCrossShardSupply.nextAssignment(oldJob)?.wait, true,
        "missing current intel is a transient wait condition");

    const lowHeadroom = assignmentRun({
        demand:[{resource:"LH2O", shortage:500}], terminals:[hub], free:3749,
    });
    assert.equal(lowHeadroom.ctx.StrategyCrossShardSupply.nextAssignment(oldJob)?.wait, true,
        "headroom below the full three-courier reserve is a transient wait condition");
}

// A courier whose dispatch lease is pinned to an obsolete portal cannot jump
// to a different corridor after the current route changes.
{
    const hub = makeRoom(SUPPLY_HUB, {terminal:{LH2O:5000}});
    const run = assignmentRun({demand:[{resource:"LH2O", shortage:800}], terminals:[hub]});
    const obsolete = supplyJob("LH2O", {returnRoom:"E50S30",
        path:[{shard:"shard3", roomName:"E50S30", x:15, y:5}]});
    run.ctx.Memory.crossShardHauls["supply:LH2O"] = obsolete;
    const oldJob = supplyJob("XGH2O", {returnRoom:"E50S30",
        path:[{shard:"shard3", roomName:"E50S30", x:15, y:5}],
        inFlight:{returning:{amount:0}}});

    const assignment = run.ctx.StrategyCrossShardSupply.nextAssignment(oldJob);

    assert.equal(assignment, null,
        "a changed portal/source/target route invalidates reassignment on the old dispatch lease");
}

// When the selected hub lacks stock but another terminal has viable surplus,
// selection may stage that stock first and either wait for arrival or return
// the now-ready assignment. It must not stage when a ready candidate exists.
{
    const hub = makeRoom(SUPPLY_HUB);
    const donor = makeRoom("E49S31", {terminal:{GH:5000}});
    const run = assignmentRun({demand:[{resource:"GH", shortage:1250}], terminals:[hub, donor]});
    const oldJob = supplyJob("XGH2O", {inFlight:{returning:{amount:0}}});

    const assignment = run.ctx.StrategyCrossShardSupply.nextAssignment(oldJob);

    assert.deepEqual(run.world.sends.map(send => [send.from, send.to, send.resource]),
        [[donor.name, hub.name, "GH"]], "only the donor-to-selected-hub transfer is staged");
    assert.ok(assignment?.wait === true || assignment?.key === "supply:GH",
        "staging leaves the courier waiting or returns the ready assignment");
    if (assignment?.job) assert.equal(assignment.job.returnRoom, SUPPLY_PORTAL);
}

console.log("cross-shard supply regressions: OK");


// === 跨片能量：缺口折算电池进口（Memory.crossShardEnergy 显式开关） ===
{
    const rooms = [makeRoom("E41S31", {terminal:{}, storage:{energy:0}})];
    const {ctx, world} = load({shard:"shard2", terminals:rooms});
    ctx.Memory.crossShardEnergy = {enabled:true, targetPerRoom:100000, minDeficit:10000};
    ctx.StrategyCrossShardSupply.exec();
    const demand = world.published[0].demand;
    assert.equal(demand[0].resource, "battery", "缺能电池需求必须排在补给队列最前");
    assert.equal(demand[0].shortage, 10000, "100000 能量缺口 ⇒ 10000 电池（1 电池=10 能量）");
    assert.equal(ctx.StrategyCrossShardSupply.energyDeficit(), 10000, "目标片能量缺口口径一致");

    ctx.Memory.crossShardEnergy.minDeficit = 200000;
    assert.equal(ctx.StrategyCrossShardSupply.energyBatteryDemand(rooms), 0,
        "缺口低于门槛时不进口");
}

// === 源片：按 intel 的 battery shortage 给出导出/压缩需求 ===
{
    const run = load({shard:"shard3", intel:intel([{resource:"battery", shortage:1250}], {})});
    run.ctx.Memory.crossShardEnergy = {enabled:true};
    assert.equal(run.ctx.StrategyCrossShardSupply.batteryExportNeed(), 1250,
        "源片按目标片的电池缺口准备压缩/导出");
    run.ctx.Game.shard.name = "shard2";
    assert.equal(run.ctx.StrategyCrossShardSupply.batteryExportNeed(), 0,
        "只有源片计算导出需求");
    run.ctx.Game.shard.name = "shard3";
    run.ctx.Memory.crossShardEnergy.enabled = false;
    assert.equal(run.ctx.StrategyCrossShardSupply.batteryExportNeed(), 0,
        "开关关闭时不做跨片能量");
}
