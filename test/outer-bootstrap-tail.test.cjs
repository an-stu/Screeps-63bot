/** Regression coverage for the cold first outer carrier and bare-road tail sizing. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "modules", "station_sources.js"), "utf8");

function method(name) {
    const found = src.match(new RegExp("\\n {4}" + name + "\\([^\\n]*\\) \\{[\\s\\S]*?\\n {4}\\},"));
    assert.ok(found, `${name} must exist`);
    return found[0];
}

const helpers = [
    "outerDockStage", "outerSourceContainerSite", "outerPaverPlan", "outerPaverBody", "outerCarrierSpawnBudget", "outerCarrierCovers", "outerCarrierNeedKnown",
    "outerCarrierDemand", "outerCarrierMineHasNoSupply", "outerCarrierBoundParts", "noteOuterCarrierQueued",
    "outerRoadSiteCount", "outerBootstrapNeedsMoreMove", "getOuterBootstrapCarrierBody",
    "getOuterHarCarrierBodyConfig", "trySpawnOuterHarCarrier",
].map(method);

const WORK = "work", CARRY = "carry", MOVE = "move";
const BODYPART_COST = { work: 100, carry: 50, move: 50 };

function makePath(tailCount, swampTail = 0) {
    const path = [];
    for (let i = 0; i < 20 + tailCount; i++) {
        path.push({ roomName: "W26N59", x: i + 1, y: 10 });
    }
    const swamp = new Set(path.slice(20, 20 + swampTail).map(p => `${p.x}:${p.y}`));
    return { path, swamp };
}

function makeHarness(opts = {}) {
    const { path: roadPath, swamp } = opts.route || makePath(5);
    const attempts = [];
    const spawned = [];
    const source = { id: "src1", energyCapacity: 3000 };
    const container = { id: "cid", store: { energy: opts.energy ?? 800 }, pos: { x: 10, y: 20 } };
    const byId = { src1: source, cid: container };
    const targetRoom = {
        name: "W26N59",
        controller: {},
        find: kind => kind === "mySites" ? (opts.site === false ? [] : [
            { structureType: "road", pos: roadPath[0] },
        ]) : [],
        lookForAt: () => [],
        getTerrain: () => ({ get: (x, y) => swamp.has(`${x}:${y}`) ? 2 : 0 }),
    };
    const homeKeepers = Array.from({ length: 2 }, () => ({
        spawning: false,
        headTask: () => ({ roomName: "W26N58" }),
    }));
    const roomCarriers = opts.roomCarriers || [];
    const spawnRoom = {
        name: "W26N58",
        my: true,
        level: 8,
        storage: { id: "storage", store:{energy:opts.reserves ?? 120000} },
        source: [{ id: "home-src-1" }, { id: "home-src-2" }],
        spawn: Array.from({ length: opts.spawnCount || 1 }, () => ({
            spawning: opts.busy ? { name: "busy" } : null,
            isActive: () => true,
        })),
        getEnergyAvailable: () => opts.spawnAvail ?? 1100,
        getEnergyCapacityAvailable: () => 3000,
        creeps(role) {
            if (role === "outerHarvestEnergyCarrier") return roomCarriers;
            if (role === "harvestEnergyKeeper") return homeKeepers;
            if (role === "carrier") return [{ spawning: false }];
            if (role === "worker") return [{ spawning: false }];
            return [];
        },
    };

    const ctx = {
        console,
        Game: { time: 5000, rooms: { W26N59: targetRoom }, getObjectById: id => byId[id] || null },
        Memory: { rooms: { W26N59: { stationSources: {
            src1: {
                id: "src1", x: 10, y: 20, container: "cid", pathTime: opts.pathTime ?? 50,
                roadPathStr: "cached-path", carryCreeps: [],
            },
        } } }, marketSettings: {} },
        _: { values: value => Object.values(value || {}) },
        WORK, CARRY, MOVE,
        RESOURCE_ENERGY: "energy",
        BODYPART_COST,
        HARVEST_POWER: 2,
        SOURCE_REGEN_TICKS: 300,
        OUTER_CARRIER_PRESPAWN: 100,
        OUTER_CARRIER_MIN_CARRY: 10,
        OUTER_ROAD_SITE_BATCH: 20,
        OUTER_CARRIER_TRIP: 1650,
        TERRAIN_MASK_SWAMP: 2,
        LOOK_STRUCTURES: "structures",
        STRUCTURE_ROAD: "road",
        STRUCTURE_CONTAINER: "container",
        FIND_MY_CONSTRUCTION_SITES: "mySites", FIND_MY_CREEPS: "mineCreeps", BUILD_POWER: 5,
        FIND_HOSTILE_CREEPS: "hostiles",
        StationHive: {
            trySpawn(room, name, body, role, tasks) {
                const attempt = { body: body.slice(), role, tasks: tasks.map(task => ({ ...task })) };
                attempts.push(attempt);
                const free = room.spawn.find(spawn => !spawn.spawning && spawn.isActive());
                if (!free) return null;
                free.spawning = { name: `mock-${spawned.length}` };
                spawned.push(attempt);
                return `mock-${spawned.length}`;
            },
        },
        HelperError: { catchError: fn => fn() },
        UtilsTask: { task: () => ({}), taskOutView: () => ({}) },
        __byId: byId, __spawnRoom: spawnRoom,
        __attempts: attempts,
        __spawned: spawned,
        __path: roadPath,
    };
    ctx.global = ctx;
    vm.runInNewContext("var pro = {" + helpers.join("\n") + "\n};", ctx,
        { filename: "station_sources outer bootstrap methods" });
    Object.assign(ctx.pro, {
        stationName: "stationSources",
        ensureOuterRoadPath: () => null,
        placeOuterRoadSites: () => null,
        cleanupOuterRoadSites: () => null,
        ensureOuterEdgeLink: () => null,
        migrateOuterCarrierRegistration: () => null,
        outerCarrierFleetCap: () => opts.fleetCap || 15,
        outerCarrierRetiring: () => false,
        outerCarrierCarryParts: () => 33,
        outerCarrierTripCapacity: () => 1650,
        outerMineStarvesSpawnRoom: () => false,
        outerMineWaitingByMine: () => container.store.energy,
        getHarvesterBodyConfig: () => Array(10).fill(WORK),
        getOuterHarCarrierBodyConfig: (budget, maxPart, targetCarry) => {
            return ctx.pro.__plainBody(budget, maxPart, targetCarry);
        },
        getOuterHarCarrierBuildBodyConfig: () => [WORK, WORK, CARRY, MOVE, MOVE],
        generatorOuterHarCarryTask: data => [{ roomName: "W26N59", id: data.id }],
        getOuterRoadPath: () => roadPath,
        outerRoadCanShareTile: () => true,
        outerRoadComplete: () => opts.roadComplete ?? false,
        outerRetreatCheck: () => false,
        __plainBody: ctx.pro.getOuterHarCarrierBodyConfig,
    });
    ctx.StationSources = ctx.pro;
    ctx.StrategyHighLevel = {
        upgraderStarved: () => !!opts.upgraderStarved,
        spawnTickBudget: () => opts.spawnAvail ?? 1100,
    };
    ctx.global.StrategyHighLevel = ctx.StrategyHighLevel;
    if (opts.stockRecovery) {
        ctx.global.StationUpgrade = { isSpawnBlockedByEnergyStock: () => true };
    }
    return ctx;
}

function counts(body) {
    return Object.fromEntries([WORK, CARRY, MOVE].map(part => [part, body.filter(p => p === part).length]));
}

function cost(body) {
    return body.reduce((total, part) => total + BODYPART_COST[part], 0);
}

// Exact body helper: direct demand 8/9 stays demand-sized, while unaffordable
// tails shrink safely and the historical no-target maximum remains unchanged.
{
    const h = makeHarness();
    assert.deepEqual(counts(h.pro.getOuterHarCarrierBodyConfig(2500, 50, 8)),
        { work: 0, carry: 8, move: 4 }, "demand 8 maps to 8 CARRY + 4 MOVE");
    assert.deepEqual(counts(h.pro.getOuterHarCarrierBodyConfig(2500, 50, 9)),
        { work: 0, carry: 10, move: 5 }, "demand 9 rounds up to 10 CARRY + 5 MOVE");
    const constrained = h.pro.getOuterHarCarrierBodyConfig(650, 50, 9);
    assert.deepEqual(counts(constrained), { work: 0, carry: 8, move: 4 },
        "a budget-limited tail keeps the largest affordable grouped body");
    assert.ok(cost(constrained) <= 650, "the constrained body never exceeds available energy");
    const tail = h.pro.getOuterHarCarrierBodyConfig(700, 50, 9);
    assert.deepEqual(counts(tail), { work: 0, carry: 9, move: 5 },
        "the final one-CARRY tail is allowed when its MOVE also fits");
    assert.deepEqual(counts(h.pro.getOuterHarCarrierBodyConfig(2500, 50)),
        { work: 0, carry: 33, move: 17 }, "the two-argument full-size maximum is unchanged");
}

// The route helper counts only confirmed unpaved tail terrain after the first
// twenty-site batch; a missing room is unknown, not proof of a long tail.
{
    const long = makeHarness({ route: makePath(8, 1) });
    assert.equal(long.pro.outerBootstrapNeedsMoreMove(long.Memory.rooms.W26N59.stationSources.src1), true,
        "exactly 12 terrain weight after the first 20 bare tiles requires extra MOVE");
    const short = makeHarness({ route: makePath(5) });
    assert.equal(short.pro.outerBootstrapNeedsMoreMove(short.Memory.rooms.W26N59.stationSources.src1), false,
        "a short confirmed bare tail does not request the long-tail body");
    const below = makeHarness({ route: makePath(11) });
    assert.equal(below.pro.outerBootstrapNeedsMoreMove(below.Memory.rooms.W26N59.stationSources.src1), false,
        "eleven plain-weight units remain below the extra-MOVE threshold");
    const blind = makeHarness({ route: makePath(8, 1) });
    delete blind.Game.rooms.W26N59;
    assert.equal(blind.pro.outerBootstrapNeedsMoreMove(blind.Memory.rooms.W26N59?.stationSources?.src1), undefined,
        "a path with no room vision cannot confirm tail weight");
}

// Real trySpawnOuterHarCarrier dispatch: cold-start safeguards and exact
// compact WORK bodies are exercised through the production function in a VM.
{
    for (const [spawnAvail, expected] of [
        [1100, { work: 4, carry: 8, move: 6 }],
        [850, { work: 2, carry: 8, move: 5 }],
    ]) {
        const h = makeHarness({ spawnAvail, route: makePath(5) });
        h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
        assert.equal(h.__spawned.length, 1, `${spawnAvail} energy should allow one cold first carrier`);
        assert.deepEqual(counts(h.__spawned[0].body), expected,
            `the ${spawnAvail}-energy cold body has the simulation-proven WORK/CARRY/MOVE mix`);
        assert.equal(h.__spawned[0].tasks[0].roadBootstrap, true,
            "the cold body is explicitly marked as the one road bootstrap");
    }

    const longTail = makeHarness({ spawnAvail: 1400, route: makePath(12, 3) });
    longTail.pro.trySpawnOuterHarCarrier("W26N59", longTail.__spawnRoom);
    assert.equal(longTail.__spawned.length, 1, "a sufficiently funded long-tail bootstrap can spawn");
    assert.deepEqual(counts(longTail.__spawned[0].body), { work: 4, carry: 8, move: 12 },
        "confirmed long bare tail adds MOVE to the cold WORK carrier");
}

// Negative controls: the cold-start exception must not bypass a busy Spawn,
// missing road work, or the deliberate stock-recovery hold.
{
    const full = makeHarness({ busy: true, route: makePath(5) });
    full.pro.trySpawnOuterHarCarrier("W26N59", full.__spawnRoom);
    assert.equal(full.__spawned.length, 0, "a busy home Spawn cannot be bypassed");

    const noSite = makeHarness({ site: false, roadComplete: true, route: makePath(5) });
    noSite.pro.trySpawnOuterHarCarrier("W26N59", noSite.__spawnRoom);
    assert.ok(noSite.__spawned.length <= 1, "the ordinary path remains bounded without a road site");
    assert.ok(noSite.__spawned.every(entry => entry.tasks[0].roadBootstrap !== true),
        "without a visible road site, no cold bootstrap is marked or dispatched");

    const recovery = makeHarness({ stockRecovery: true, upgraderStarved: true, energy: 2000,
        spawnAvail: 1100, route: makePath(5) });
    recovery.pro.trySpawnOuterHarCarrier("W26N59", recovery.__spawnRoom);
    assert.equal(recovery.__spawned.length, 1, "normal stock-recovery hauling may still proceed");
    assert.notEqual(recovery.__spawned[0].tasks[0].roadBootstrap, true,
        "stock recovery never gets the cold-start bootstrap exception");
}

// A bootstrap already queued for this home can never queue a second bootstrap,
// even when the caller has another free Spawn in the same tick.
{
    const h = makeHarness({ spawnAvail: 1400, spawnCount: 2, route: makePath(5) });
    h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
    assert.equal(h.__spawnRoom._outerBootstrapQueued, true, "the first accepted body reserves the home bootstrap slot");
    h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
    assert.equal(h.__spawned.filter(entry => entry.tasks[0].roadBootstrap === true).length, 1,
        "a second free Spawn cannot queue another road-bootstrap body");

    const alreadyActive = {
        id: "active-bootstrap", ticksToLive: 1500, body: { length: 18 },
        headTask: () => ({ roomName: "W26N59", id: "src1", roadBootstrap: true }),
        getPartCnt: part => part === WORK ? 4 : part === CARRY ? 8 : 6,
    };
    const active = makeHarness({ route: makePath(5), roomCarriers: [alreadyActive] });
    active.pro.trySpawnOuterHarCarrier("W26N59", active.__spawnRoom);
    assert.equal(active.__spawned.length, 0,
        "an already-active road-bootstrap carrier suppresses a duplicate cold-start body");
}

// 2026-12-08 shard2 现场：`shard2_78644333_3` 是 3 部件 / 2C 的迷你车
// （body `2C+1M`，150 能量、100 容量），跑 E54S21 这种 pathTime 79~86 tick 的
// 矿点：单趟 160+ tick 只带 100 能量（≈0.6/tick，源产出 10/tick），却把
// `carryAssigned` 记满、占掉一个 spawn 槽位并跑满 1,500 tick。
// 成因是「残余缺口 1 个 CARRY 部件」经 `ceil(min(share,gap)*1.1)` 变成 targetCarry=2。
// 现在按需体型有 10C 下限（sim/RESULTS.md 的最小可跟上体型）。
{
    const big = {
        id: "big", ticksToLive: 1200, body: { length: 50 }, spawning: false,
        headTask: () => ({ roomName: "W26N59", id: "src1" }),
        getActiveBodyparts: part => part === CARRY ? 31 : 0,
        getPartCnt: part => part === CARRY ? 31 : 0,
    };
    const h = makeHarness({
        pathTime: 80, energy: 2000, roadComplete: true, site: false, spawnAvail: 1100,
        roomCarriers: [big],
    });
    const data = h.Memory.rooms.W26N59.stationSources.src1;
    assert.equal(h.pro.outerCarrierDemand(h.__spawnRoom, data).carryParts, 33,
        "pathTime 80 + 4t turnaround at 10/tick needs 33 CARRY parts, so one 31C truck leaves a 2-part gap");
    h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
    assert.equal(h.__spawned.length, 1,
        "a backed-up container with a 1-part residual gap still refills the mine");
    const body = counts(h.__spawned[0].body);
    assert.ok(body.carry >= 10,
        `a residual-gap refill must never be a minicar (got ${body.carry}C/${body.move}M)`);
    assert.deepEqual(body, { work: 0, carry: 10, move: 5 },
        "the floored body is the simulation-proven minimum 10C/5M");
}

// 反向对照：没有残余需求时一只都不孵（下限不能把「不需要」变成「需要」）。
{
    const big = {
        id: "big2", ticksToLive: 1200, body: { length: 50 }, spawning: false,
        headTask: () => ({ roomName: "W26N59", id: "src1" }),
        getActiveBodyparts: part => part === CARRY ? 32 : 0,
        getPartCnt: part => part === CARRY ? 32 : 0,
    };
    const h = makeHarness({
        pathTime: 80, energy: 1700, roadComplete: true, site: false, spawnAvail: 1100,
        roomCarriers: [big],
    });
    h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
    assert.equal(h.__spawned.length, 0,
        "full coverage means no spawn — the 10C floor only sizes a body that is already warranted");
}

// Reopening a long-idle mine must not use an old container id as proof.
{
    const h=makeHarness({pathTime:80,spawnAvail:3000,route:makePath(12)});
    const mine=h.Game.rooms.W26N59, home=h.__spawnRoom;
    const data=h.Memory.rooms.W26N59.stationSources.src1;
    const stage=()=>h.pro.outerDockStage(home,mine.name,data,home.creeps("outerHarvestEnergyCarrier"));
    const dispatch=()=>h.pro.trySpawnOuterHarCarrier(mine.name,home);
    delete h.__byId.cid;
    delete h.Game.rooms.W26N59;
    dispatch();
    assert.equal(h.__spawned.length,0);
    data.containerSeen=h.Game.time-1501;
    assert.equal(stage(),"wait");
    data.containerSeen=h.Game.time-30;
    assert.equal(stage(),"open","a short vision gap preserves a recently confirmed dock");
    h.Game.rooms.W26N59=mine;
    assert.equal(stage(),"wait","vision overrides a recent cache");
    const source=h.__byId.src1;
    source.pos={}; source.energy=1000;
    const site={structureType:"container",pos:{isNearTo:p=>p===source.pos},progressTotal:5000,progress:1860};
    const miner={memory:{role:"harvestEnergyKeeper"},headTask:()=>({id:source.id}),
        pos:{isNearTo:t=>t===site},ticksToLive:1000,store:{energy:0,getCapacity:()=>50},getActiveBodyparts:()=>6};
    const roads=h.__path.slice(0,18).map(pos=>({structureType:"road",pos}));
    mine.find=k=>k==="mySites"?[...roads,site]:k==="mineCreeps"?[miner]:[];
    dispatch();
    assert.equal(h.__spawned.length,0,"a real road backlog cannot bypass an early container");
    site.progress=4000;
    assert.equal(stage(),"wait","estimated construction exceeds the travel window");
    site.progress=4700;
    source.energy=100;
    assert.equal(stage(),"wait","no projected income without an available source");
    source.energy=800;
    miner.ticksToLive=15;
    assert.equal(stage(),"wait");
    miner.ticksToLive=1000;
    delete data.container;
    assert.equal(stage(),"first");
    dispatch();
    assert.equal(h.__spawned.length,1);
    assert.equal(counts(h.__spawned[0].body).work,4);
    home.creeps("outerHarvestEnergyCarrier").push({spawning:true,headTask:()=>({roomName:mine.name,id:data.id})});
    assert.equal(stage(),"wait","one early truck per source including spawning trucks");
}
// Test real road backlog and demand through the spawn path. An already
// assigned truck counts even before it registers at the remote container.
{
    const truck=(id,work,carry)=>({id,spawning:true,headTask:()=>({roomName:"W26N59",id:"src1"}),
        getPartCnt:p=>p===WORK?work:p===CARRY?carry:0});
    const run=(fleet,n,extra={})=>{
        const h=makeHarness({pathTime:84,spawnAvail:3000,energy:100,route:makePath(12),
            roomCarriers:fleet,...extra});
        h.Game.rooms.W26N59.find=k=>k==="mySites"
            ? h.__path.slice(0,n).map(pos=>({structureType:"road",pos})) : [];
        h.pro.trySpawnOuterHarCarrier("W26N59",h.__spawnRoom);
        return h.__spawned.map(row=>counts(row.body));
    };
    const first=truck("a",4,20);
    assert.deepEqual(run([],20),[{work:4,carry:20,move:24}]);
    assert.deepEqual(run([first],20),[{work:2,carry:20,move:22}]);
    assert.equal(run([],20,{reserves:45000})[0].work,6);
    assert.equal(run([truck("p",6,19)],20,{reserves:45000})[0].work,0);
    assert.equal(run([truck("p",4,17)],20,{pathTime:75})[0].work,2);
    assert.equal(run([first],3)[0].work,0,"small maintenance jobs do not need a second builder");
    assert.equal(run([first,truck("b",2,19)],20).length,0,"do not overspawn with enough capacity");
    assert.equal(run([],0,{roadComplete:true})[0].work,0);
    assert.equal(run([],20,{fleetCap:1,roomCarriers:[first]}).length,0);
    const h=makeHarness();
    for(const energy of [0,500,1000,1800,2300,3000,12900])
        for(const work of [2,4,6]) for(const bare of [true,false]) {
            const body=h.pro.outerPaverBody(energy,40,work,bare);
            if(!body)continue;
            const b=counts(body);
            assert.ok(body.length<=50 && cost(body)<=energy && b.carry>=10);
            assert.ok(b.move*(bare?1:2)>=b.work+b.carry);
        }
}
console.log("outer bootstrap tail: OK");
