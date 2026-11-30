// VM regressions for cross-shard supply planning and terminal delivery.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "modules", "strategy_crossShardSupply.js"), "utf8");
const INTEL_KEY = "_supplyIntel";
const NOW = 1_000_000;

function load({shard = "shard3", time = 100, now = NOW, routes = {}, intel = null, terminals = []} = {}) {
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
        Memory: {crossShardSupply:{}, crossShardHauls:{}, crossShardHaulMaxInFlight:2},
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
        StrategyResourceBalance: {freightBudget(_from, _to, _resource, amount) { return amount; }},
    };
    ctx.global = ctx;
    vm.runInNewContext(SOURCE, ctx, {filename:"strategy_crossShardSupply.js"});
    return {ctx, world};
}

function makeRoom(name, {terminal = {}, storage = {}, spawn = true} = {}) {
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
        spawn:spawn ? [{}] : [],
        find() { return []; },
    };
}

function intel(demand, gateways, at = NOW) {
    return {at, demand, gateways};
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
        "combined XGH2O inventory exactly covers both rooms' combined target");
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

// Even if the snapshot has several deficits and the configured limit is high,
// at most two distinct resource courier jobs are opened.
{
    const hub = makeRoom("E41S31", {terminal:{XGH2O:5000, L:5000, G:5000}});
    const remote = intel([
        {resource:"XGH2O", shortage:3000},
        {resource:"L", shortage:3000},
        {resource:"G", shortage:3000},
    ], {E40S30:{room:"E42S31", distance:1, free:10000}});
    const {ctx} = load({terminals:[hub], intel:remote});
    ctx.Memory.crossShardHaulMaxInFlight = 9;
    ctx.StrategyCrossShardSupply.exec();

    const jobs = Object.values(ctx.Memory.crossShardHauls);
    assert.equal(jobs.length, 2, "courier cap remains two despite a larger configured value");
    assert.equal(new Set(jobs.map(job => job.resource)).size, 2, "the two jobs carry different resources");
    assert.deepEqual(jobs.map(job => job.resource).sort(), ["L", "XGH2O"], "highest-priority deficits are selected first");
    assert.ok(jobs.every(job => job.lifetime === true), "automatic jobs are replenished over one courier lifetime");
    assert.ok(jobs.every(job => !Object.hasOwn(job, "amount")), "automatic lifetime jobs have no fixed total amount");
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
    assert.equal(ctx.StrategyCrossShardSupply.loadLimit(job), 700,
        "only newer actual receipts for the same resource reduce the current quote");

    ctx.ManagerCrossShard.shardData.shard2[INTEL_KEY] = intel([{resource:"XGH2O", shortage:1000}], {
        E40S30:{room:"E42S31", distance:1, free:10000},
    }, NOW + 2);
    assert.equal(ctx.StrategyCrossShardSupply.loadLimit(job), 1000,
        "a newer snapshot already includes the receipt and must not be debited twice");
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
// quota from the hub terminal (never from storage), and cannot send it twice.
{
    const hub = makeRoom("E41S31", {terminal:{XGH2O:4000}, storage:{XGH2O:5000}});
    const target = makeRoom("E42S31");
    const {ctx, world} = load({shard:"shard2", terminals:[hub, target]});
    ctx.StrategyCrossShardSupply.recordDelivery(hub.name, "XGH2O", 1250);
    assert.equal(ctx.Memory.crossShardSupply.incoming[hub.name].XGH2O.amount, 1250);

    ctx.StrategyCrossShardSupply.exec();
    assert.equal(world.sends.length, 1, "the receipt quota is distributed once");
    assert.deepEqual(world.sends[0], {from:hub.name, to:target.name, resource:"XGH2O", amount:1250});
    assert.equal(hub.terminal.store.XGH2O, 2750, "only terminal stock is spent");
    assert.equal(hub.storage.store.XGH2O, 5000, "storage inventory is untouched");
    assert.equal(target.terminal.store.XGH2O, 1250);
    assert.equal(ctx.Memory.crossShardSupply.incoming[hub.name].XGH2O.amount, 0,
        "successful local distribution consumes the import quota");

    ctx.Game.time += 20;
    ctx.StrategyCrossShardSupply.exec();
    assert.equal(world.sends.length, 1, "remaining local storage cannot be mistaken for another imported quota");
}

console.log("cross-shard supply regressions: OK");
