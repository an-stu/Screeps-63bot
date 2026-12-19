/** Regression coverage for outer-carrier sizing, repair bodies, and fleet limits. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = name => fs.readFileSync(path.join(root, "modules", name), "utf8");
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");

const srcSrc = read("station_sources.js");
const outBody = srcSrc.match(/\n {4}trySpawnOuterHarCarrier\(roomName, spawnRoom\) \{[\s\S]*?\n {4}\},/);
assert.ok(outBody, "trySpawnOuterHarCarrier 必须存在");
const budgetBody = srcSrc.match(/\n {4}outerCarrierSpawnBudget\(spawnRoom, spawnAvail\) \{[\s\S]*?\n {4}\},/);
assert.ok(budgetBody, "outerCarrierSpawnBudget 必须存在");
const coversBody = srcSrc.match(/\n {4}outerCarrierCovers\(c, pathTime\) \{[\s\S]*?\n {4}\},/);
const demandBody = srcSrc.match(/\n {4}outerCarrierDemand\(home,data\) \{[\s\S]*?\n {4}\},/);
const noSupplyBody = srcSrc.match(/\n {4}outerCarrierMineHasNoSupply\(home, targetName, data\) \{[\s\S]*?\n {4}\},/);
const needKnownBody = srcSrc.match(/\n {4}outerCarrierNeedKnown\(data\) \{[\s\S]*?\n {4}\},/);
const boundPartsBody = srcSrc.match(/\n {4}outerCarrierBoundParts\(home, data, except, includeQueued=true\) \{[\s\S]*?\n {4}\},/);
const noteQueuedBody = srcSrc.match(/\n {4}noteOuterCarrierQueued\(home,\s*data,\s*body\) \{[\s\S]*?\n {4}\},/);
const plainBodyBody = srcSrc.match(/\n {4}getOuterHarCarrierBodyConfig\(energy, maxPart, targetCarry\) \{[\s\S]*?\n {4}\},/);
const buildBodyBody = srcSrc.match(/\n {4}getOuterHarCarrierBuildBodyConfig\(energy, maxPart, targetCarry\) \{[\s\S]*?\n {4}\},/);
const tripCapacityBody = srcSrc.match(/\n {4}outerCarrierTripCapacity\(spawnRoom\) \{[\s\S]*?\n {4}\},/);
const carryPartsBody = srcSrc.match(/\n {4}outerCarrierCarryParts\(spawnRoom, pureOnly=false\) \{[\s\S]*?\n {4}\},/);
assert.ok(coversBody && needKnownBody && boundPartsBody && noteQueuedBody
    && plainBodyBody && buildBodyBody && tripCapacityBody && carryPartsBody,
    "outer-carrier spawn dependencies must exist");

// ── Source guard: the spawn pass has no automatic recycle branch. ──────────
{
    const code = strip(srcSrc);
    const spawnPass = outBody[0];
    assert.ok(!/recycleCreep|addTask\(/.test(spawnPass),
        "trySpawnOuterHarCarrier must not automatically retire surplus carriers");
    assert.ok(/Math\.ceil\(NeedCarryPartCnt\s*\/\s*carrierCarryParts\)/.test(spawnPass),
        "nominal mine fleet size is ceil(needed CARRY / standard body CARRY)");
    assert.ok(/outerRoadSiteCount\(data, visibleOnly=false\) \{/.test(code),
        "the real road-site counter must remain available");
}

// ── 行为层 harness：真函数 + 桩（与 upgrader-first-spawn 同一骨架） ────────
const PLAIN = ["plain-body-marker"];
const BUILD = ["build-body-marker"];

function makeHarness(opts) {
    const registered = opts.registered || [];   // 已登记且寿命够的车
    const inTransit = opts.inTransit || [];     // 在途/在孵（未登记）的车
    const fleet = registered.concat(inTransit);
    const byId = {};
    fleet.forEach(c => { byId[c.id] = c; });
    byId["src1"] = { id: "src1", energy: 1500, energyCapacity: 3000 };

    const harness = {
        console,
        Game: { time: 5000, getObjectById: id => byId[id] || null, rooms: {} },
        Memory: { rooms: {}, marketSettings: {} },
        _: { values: o => Object.values(o || {}) },
        WORK: "work", CARRY: "carry", MOVE: "move",
        RESOURCE_ENERGY: "energy",
        BODYPART_COST: {
            "plain-body-marker": 0, "build-body-marker": 0,
            carry: 50, move: 50, work: 100,
        },
        HARVEST_POWER: 2, SOURCE_REGEN_TICKS: 300, OUTER_CARRIER_PRESPAWN: 100,
        OUTER_ROAD_BUILDER_CNT: 2,
        STRUCTURE_CONTAINER: "container", STRUCTURE_ROAD: "road",
        FIND_MY_CONSTRUCTION_SITES: "mySites",
        UtilsTask: { task: () => ({}), taskOutView: () => ({}), taskData: name => ({ taskName: name }) },
        HelperError: { catchError: fn => fn() },
        StationHive: { trySpawn: (rm, name, body, role, tasks) => {
            harness.__spawnAttempts.push({ role, body, tasks });
            if (opts.spawnSlots !== undefined && harness.__spawned.length >= opts.spawnSlots) return null;
            harness.__spawned.push({ role, body, tasks });
            const freeSpawn = rm.spawn && rm.spawn.find(e => !e.spawning
                && !rm.spawnedMap?.[e.id] && e.isActive());
            if (freeSpawn) freeSpawn.spawning = { name: "mock" };
            return "x";
        } },
        global: null,
    };
    harness.global = harness;
    harness.__spawned = [];
    harness.__spawnAttempts = [];
    const mines = opts.mines || [{
        id: "src1", x: 10, y: 20, container: "cid", pathTime: opts.pathTime || 50,
        energy: 0,
    }];
    const stationSources = {};
    for (const mine of mines) {
        stationSources[mine.id] = {
            id: mine.id, x: mine.x, y: mine.y, container: mine.container,
            pathTime: mine.pathTime,
            roadComplete: mine.roadComplete ?? opts.roadComplete ?? false,
            roadPathStr: (mine.roadComplete ?? opts.roadComplete) ? "cached-route" : undefined,
            carryCreeps: registered
                .filter(c => c.headTask && c.headTask()?.id === mine.id).map(c => c.id),
        };
        if (mine.sourceVisible !== false) {
            byId[mine.id] = { id: mine.id, energy: 1500, energyCapacity: 3000 };
        }
        if (mine.containerVisible !== false) {
            byId[mine.container] = {
                id: mine.container,
                store: { energy: mine.energy || 0 },
                pos: { x: mine.x, y: mine.y, roomName: "W26N59" },
            };
        }
    }
    harness.Memory.rooms.W26N59 = { stationSources, __outerWhy: "" };
    if (opts.visibleMine) harness.Game.rooms.W26N59={controller:opts.keeperRoom ? undefined : {level:0}};
    const spawnRoom = {
        name: "W26N58", my: true, level: opts.level ?? 8,
        storage: { id: "st" },
        spawn: Array.from({ length: opts.spawnCount || 1 }, () => ({ spawning: null, isActive: () => true })),
        source: [{ id: "a" }, { id: "b" }],
        getEnergyAvailable: () => opts.spawnAvail ?? 6000,
        getEnergyCapacityAvailable: () => opts.energyCapacity ?? 12900,
        energyAvailable: opts.spawnAvail ?? 6000,
        creeps: role => {
            if (role === "harvestEnergyKeeper") return [{}, {}, ...(opts.remoteKeepers||[])];  // 本房 keeper 满员
            if (role === "outerHarvestEnergyCarrier") return fleet;
            return [{}];
        },
    };
    harness.__spawnRoom = spawnRoom;
    Array.prototype.head = function () { return this.length ? this[0] : undefined; };
    vm.runInNewContext(
        "Array.prototype.head = function(){ return this.length ? this[0] : undefined; };"
        + "var OUTER_CARRIER_PRESPAWN = 100; var OUTER_CARRIER_TRIP = 1650;"
        + "var OUTER_CARRIER_MIN_CARRY = 10; var pro = {"
        + plainBodyBody[0] + buildBodyBody[0] + tripCapacityBody[0] + carryPartsBody[0]
        + srcSrc.match(/\n {4}outerDockStage\([^\n]*\) \{[\s\S]*?\n {4}\},/)[0]
        + srcSrc.match(/\n {4}outerPaverPlan\([^\n]*\) \{[\s\S]*?\n {4}\},/)[0]
        + srcSrc.match(/\n {4}outerPaverBody\([^\n]*\) \{[\s\S]*?\n {4}\},/)[0]
        + budgetBody[0] + coversBody[0] + needKnownBody[0] + demandBody[0] + noSupplyBody[0] + boundPartsBody[0] + noteQueuedBody[0]
        + (opts.mutate ? opts.mutate(outBody[0]) : outBody[0]) + "\n};",
        harness, { filename: "trySpawnOuterHarCarrier.js" });
    const realSizingHelpers = {
        getOuterHarCarrierBodyConfig: harness.pro.getOuterHarCarrierBodyConfig,
        getOuterHarCarrierBuildBodyConfig: harness.pro.getOuterHarCarrierBuildBodyConfig,
        outerCarrierTripCapacity: harness.pro.outerCarrierTripCapacity,
        outerCarrierCarryParts: harness.pro.outerCarrierCarryParts,
    };
    Object.assign(harness.pro, {
        stationName: "stationSources",
        ensureOuterRoadPath: () => null,
        placeOuterRoadSites: () => null,
        cleanupOuterRoadSites: () => null,
        ensureOuterEdgeLink: () => null,
        migrateOuterCarrierRegistration: () => null,
        outerCarrierFleetCap: () => opts.fleetCap || 15,
        outerCarrierRetiring: () => false,
        outerCarrierCarryParts: () => 33,
        outerMineStarvesSpawnRoom: () => false,
        outerMineWaitingByMine: () => opts.waiting||0,
        outerRetreatCheck: () => false,
        outerCarrierTripCapacity: () => 1650,
        getOuterHarCarrierBodyConfig: () => PLAIN,
        getOuterHarCarrierBuildBodyConfig: () => BUILD,
        generatorOuterHarCarryTask: data => [{ id: data.id }],
        outerRoadComplete: data => data.roadComplete === true,
        outerRoadSiteCount: data => opts.siteCntByMine
            ? (opts.siteCntByMine[data.id] ?? 0)
            : opts.siteCnt,                    // 工地数由高到低各用例给定
        getHarvesterBodyConfig: () => new Array(10).fill("work"),
    });
    if (opts.realSizing) Object.assign(harness.pro, realSizingHelpers);
    harness.StationSources = harness.pro;
    harness.global.StrategyHighLevel = {
        upgraderStarved: () => false,
        spawnTickBudget: () => opts.spawnAvail ?? 6000,
    };
    harness.__fleet = fleet;
    harness.__byId = byId;
    return harness;
}

function makeCarrier(id, work, ttl, carry = 32, mineId = "src1") {
    return {
        id,
        ticksToLive: ttl,
        body: { length: 50 },
        memory: { tasks: [{}] },
        headTask: () => ({ roomName: "W26N59", id: mineId }),
        getPartCnt: p => (p === "work" ? work : p === "carry" ? carry : 0),
    };
}

function bodyCounts(body) {
    return Object.fromEntries(["carry", "move", "work"].map(part =>
        [part, body.filter(type => type === part).length]));
}

// A genuinely empty visible source with no keeper does not consume a spawn
// before supply starts. It may immediately serve this exact mine once cargo or
// a valid producer exists; no timer, flags or foreign registrations required.
{
    const makeKeeper = (id, extra={})=>({headTask:()=>({id,roomName:"W26N59"}),
        getActiveBodyparts:()=>6,...extra});
    const run = (options={},queued=false)=>{
        const h=makeHarness({visibleMine:true, roadComplete:true, siteCnt:0,...options});
        if (queued) h.__spawnRoom._outerKeepersQueued=new Set(["src1"]);
        h.pro.trySpawnOuterHarCarrier("W26N59",h.__spawnRoom);
        return h;
    };
    assert.equal(run().__spawnAttempts.length,0,"an empty visible mine with no supplier is not dispatched");
    assert.equal(run({siteCnt:4}).__spawnAttempts.length,0,"even a WORK truck cannot build at an empty mine with no supplier");
    assert.equal(run({remoteKeepers:[makeKeeper("other")] }).__spawnAttempts.length,0,"another mine's keeper is not supply");
    assert.equal(run({remoteKeepers:[makeKeeper("src1",{getActiveBodyparts:()=>0})] }).__spawnAttempts.length,0);
    assert.equal(run({remoteKeepers:[makeKeeper("src1",{lastTask:()=>({taskName:"recycleCreep"})})]}).__spawnAttempts.length,0);
    assert.equal(run({remoteKeepers:[makeKeeper("src1",{spawning:true,getActiveBodyparts:()=>0})]}).__spawnAttempts.length,1);
    assert.equal(run({waiting:800}).__spawnAttempts.length,1,"saved ground cargo still gets a truck");
    assert.equal(run({},true).__spawnAttempts.length,1,"a keeper accepted this tick isn't visible yet");
    assert.equal(run({visibleMine:false}).__spawnAttempts.length,1,"do not mistake loss of vision for zero cargo");
    assert.equal(run({keeperRoom:true}).__spawnAttempts.length,1,"Source Keeper policy is separate");
    assert.equal(run({mutate:s=>s.replace('&& pro.outerCarrierMineHasNoSupply(spawnRoom,targetName,data)','&& false')})
        .__spawnAttempts.length,1,"negative control: old logic spends a spawn on a dry mine");
}

/** Empty pure carrier; tracks any retirement task requested by the spawn pass. */
function makeIdleCarrier(id, ttl) {
    return {
        name: id,
        id,
        ticksToLive: ttl,
        body: { length: 50 },
        memory: { tasks: [{ taskName: "harvestEnergyOuterCarry" }] },
        headTask: () => ({ roomName: "W26N59", id: "src1" }),
        getPartCnt: p => (p === "carry" ? 32 : 0),
        storeEmpty: () => true,
        addTask(tasks) { this.retireTasks = tasks; return this; },
    };
}

// 需求口径：pathTime 50 × 2 × min(20, 3000/300=10) / 50 = 20 CARRY。
// 一只 32 CARRY 的在岗车即可盖住（20-2-32 < 0），运输路径不补员 ——
// 于是各用例里唯一的补员来源就是修路分支，差分干净。

// ── ① No site: no dedicated repair WORK body. ───────────────────────────────
{
    const h = makeHarness({ siteCnt: 0, registered: [makeCarrier("reg1", 2, 1000)] });
    h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
    assert.deepEqual(h.__spawned, [],
        "without a visible road site the spawn pass must not add a repair carrier");
}

// ── ② A real site permits at most one repair carrier when no WORK exists. ───
{
    const h = makeHarness({ siteCnt: 2, registered: [makeCarrier("reg1", 0, 1000)] });
    h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
    assert.equal(h.__spawned.length, 1, "a visible real road site may add one repair carrier");
    assert.equal(h.__spawned[0].body, BUILD, "the repair carrier has a WORK body");
}

// ── ③ Existing registered/in-transit WORK coverage prevents duplication. ──
{
    const h = makeHarness({
        siteCnt: 2,
        registered: [makeCarrier("reg1", 2, 1000)],
        inTransit: [makeCarrier("trans1", 2, 1500)],
    });
    h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
    assert.deepEqual(h.__spawned, [],
        "existing WORK coverage must prevent another repair carrier");
}

// ── ④ In-transit WORK coverage selects a plain transport body. ──────────────
{
    // pathTime 200 ⇒ need 80 CARRY; an in-transit 32-CARRY WORK truck leaves a gap.
    const h = makeHarness({
        siteCnt: 0, pathTime: 200,
        registered: [],
        inTransit: [makeCarrier("trans1", 2, 1500)],
    });
    h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
    assert.equal(h.__spawned.length, 1, "运力缺口仍在，必须补一只运输车");
    assert.equal(h.__spawned[0].body, PLAIN,
        "existing in-transit WORK means the replacement is a plain transport body");
}

// One standard carrier covers the nominal mine need; do not add a tiny second truck.
{
    const h = makeHarness({ siteCnt: 0, registered: [makeCarrier("plain1", 0, 1000)] });
    h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
    assert.deepEqual(h.__spawned, [], "ceil(needed CARRY / standard body CARRY) is one here");
}

// A paved RCL6 lane uses the 30C pure-hauler cap, not the smaller 27C WORK
// body cap. Need 28C total with 1C already assigned leaves a 27C gap; sizing
// that gap plus margin produces one 30C15M body rather than two smaller bodies.
{
    const h = makeHarness({
        realSizing: true, roadComplete: true, level: 6,
        energyCapacity: 2300, spawnAvail: 2300, pathTime: 70, energy: 2000,
        registered: [makeCarrier("tiny", 0, 1000, 1)],
    });
    h.pro.outerMineWaitingByMine = () => 2000;
    const data = h.Memory.rooms.W26N59.stationSources.src1;
    assert.equal(h.pro.outerCarrierDemand(h.__spawnRoom, data).carryParts, 29,
        "the RCL6 scenario has a 29-CARRY total demand (pathTime 70 + 4t turnaround)");
    h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
    assert.equal(h.__spawned.length, 1, "the remaining paved-road gap fits one hauler");
    assert.deepEqual(bodyCounts(h.__spawned[0].body), { carry: 30, move: 15, work: 0 },
        "one planned pure hauler covers the 27C gap instead of splitting at the 27C WORK cap");
}

// With a real backlog, an oversized existing fleet may get one overlap. Its
// body follows the uncovered gap (5C) but is **floored at 10 CARRY** — a 5C
// worth of missing capacity must not turn into a 6C/3M runt that idles for
// 1,500 ticks and pads `carryAssigned` (2026-12-08 shard2_78644333_3).
{
    const h = makeHarness({
        realSizing: true, roadComplete: true, level: 6,
        energyCapacity: 2300, spawnAvail: 2300, pathTime: 175, energy: 2000,
        registered: [
            makeCarrier("large1", 0, 1000, 40),
            makeCarrier("large2", 0, 1000, 25),
        ],
    });
    h.pro.outerMineWaitingByMine = () => 2000;
    const data = h.Memory.rooms.W26N59.stationSources.src1;
    assert.equal(h.pro.outerCarrierDemand(h.__spawnRoom, data).carryParts, 71,
        "the scenario has 71C total demand (pathTime 175 + 4t turnaround)");
    h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
    assert.equal(h.__spawned.length, 1, "real backlog permits a single overlap");
    assert.deepEqual(bodyCounts(h.__spawned[0].body), { carry: 10, move: 5, work: 0 },
        "the overlap body follows the 5C uncovered gap but is floored at 10 CARRY");
}

// Accepted current-tick CARRY coverage must suppress a second dispatch for
// the same mine even when another Spawn is free. Use a real body so queued-part
// accounting is nonzero (the marker bodies above intentionally carry nothing).
{
    const h = makeHarness({
        realSizing: true, roadComplete: true, spawnCount: 2, spawnSlots: 2,
        pathTime: 50, energy: 0,
    });
    h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
    assert.equal(h.__spawned.length, 1, "first invocation accepts one CARRY body");
    assert.ok(h.__spawned[0].body.filter(part => part === "carry").length > 0,
        "queued coverage has actual CARRY parts");
    h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
    assert.equal(h.__spawned.length, 1,
        "queued same-mine coverage blocks a duplicate on the second free Spawn");
}

// Expiring coverage is excluded once: two durable trucks leave one real replacement gap.
{
    const h = makeHarness({
        siteCnt: 0, pathTime: 200,
        registered: [
            makeCarrier("work1", 2, 1500),
            makeCarrier("plain1", 0, 1000),
            makeCarrier("expiring", 0, 200),
        ],
    });
    h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
    assert.equal(h.__spawned.length, 1, "short-lived registered coverage is replaced once");
    assert.equal(h.__spawned[0].body, PLAIN, "durable WORK coverage avoids another WORK body");
}

// A backed-up mine may get one overlap beyond ceil(need / standard CARRY), not an unbounded stream.
{
    const h = makeHarness({ siteCnt: 0, pathTime: 200, registered: [
        makeCarrier("small1", 0, 1000, 20),
        makeCarrier("small2", 0, 1000, 20),
        makeCarrier("small3", 0, 1000, 20),
    ] });
    h.pro.outerMineWaitingByMine = () => 2000;
    h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
    assert.equal(h.__spawned.length, 1, "a 1.2x full-trip backlog allows one explicit overlap");
    const queued = makeCarrier("queued1", 0, 1500, 33);
    queued.spawning = true;
    h.__fleet.push(queued);
    h.__byId[queued.id] = queued;
    h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
    assert.equal(h.__spawned.length, 1, "the in-flight overlap occupies the only extra slot");
}

// Unknown route visibility is not evidence for an extra repair body.
{
    const h = makeHarness({ siteCnt: -1, registered: [makeCarrier("plain1", 0, 1000)] });
    h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
    assert.deepEqual(h.__spawned, [], "a blind mine must not get an extra repair carrier");
}

// The hard fleet cap blocks every new slot, including transport and repair bodies.
{
    const h = makeHarness({ siteCnt: 2, pathTime: 200, fleetCap: 1,
        registered: [makeCarrier("work1", 2, 1500)] });
    h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
    assert.deepEqual(h.__spawned, [], "no spawn is allowed at the global fleet cap");
}

// A full, unserved mine must get the only free Spawn before an earlier mine's
// ordinary carry-deficit replacement. The first mine is inserted first and has
// one healthy WORK carrier, but pathTime 200 leaves a real transport gap; its
// next body would be PLAIN. The second mine has no assigned carriers, a visible
// 2000-energy container, and known road sites, so its first body must be WORK.
{
    const fixture = {
        spawnSlots: 1,
        siteCntByMine: { src1: 0, src2: 2 },
        registered: [makeCarrier("reg1", 2, 1500, 32, "src1")],
        mines: [
            { id: "src1", x: 10, y: 20, container: "cid1", pathTime: 200, energy: 0 },
            { id: "src2", x: 11, y: 20, container: "cid2", pathTime: 200, energy: 2000 },
        ],
    };
    const h = makeHarness(fixture);
    h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
    assert.equal(h.__spawned.length, 1, "only one body fits in the available Spawn slot");
    assert.equal(h.__spawned[0].body, BUILD,
        "the full unserved mine gets a WORK body before the earlier mine's carry deficit");
    assert.equal(h.__spawned[0].tasks[0].id, "src2",
        "the accepted WORK body is assigned to the full second source");

    // Negative control: remove only the priority reorder block, restoring the
    // legacy insertion-order loop. The first mine consumes the slot with a
    // PLAIN body, proving the regression would catch the old behavior.
    const legacy = makeHarness({
        ...fixture,
        mutate: source => {
            const start = source.indexOf("        const jobs=_.values(sm);");
            const loopText = "        jobs.forEach(data => {";
            const loop = source.indexOf(loopText, start);
            assert.ok(start >= 0 && loop > start, "priority reorder block must be present for the negative control");
            return source.slice(0, start) + "        _.values(sm).forEach(data => {"
                + source.slice(loop + loopText.length);
        },
    });
    legacy.pro.trySpawnOuterHarCarrier("W26N59", legacy.__spawnRoom);
    assert.equal(legacy.__spawned.length, 1, "legacy insertion order also has only one Spawn slot");
    assert.equal(legacy.__spawned[0].body, PLAIN,
        "without the reorder, the earlier mine takes the slot with a PLAIN body");
    assert.equal(legacy.__spawned[0].tasks[0].id, "src1",
        "the negative control confirms the full second source loses its slot under old order");
}

// ── ⑤ outerRoadSiteCount 本体：只数路点格上的 road 工地，无视野 -1 ────────
{
    const helperSrc = srcSrc.match(/\n {4}outerRoadSiteCount\(data, visibleOnly=false\) \{[\s\S]*?\n {4}\},/);
    assert.ok(helperSrc, "outerRoadSiteCount 必须存在");
    const ctx = {
        Game: { rooms: {} },
        FIND_MY_CONSTRUCTION_SITES: "mySites", STRUCTURE_ROAD: "road",
    };
    ctx.global = ctx;
    vm.runInNewContext("var pro = {" + helperSrc[0] + "\n};", ctx);
    ctx.pro.getOuterRoadPath = () => ctx.__path;
    const site = (x, y, type) => ({ structureType: type || "road", pos: { x, y } });
    ctx.__path = [{ roomName: "R1", x: 1, y: 1 }, { roomName: "R2", x: 2, y: 2 }];
    ctx.Game.rooms.R1 = { find: () => [site(1, 1), site(9, 9), site(1, 1, "extension")] };
    ctx.Game.rooms.R2 = { find: () => [] };
    assert.equal(ctx.pro.outerRoadSiteCount({}), 1,
        "只数路点格上的 road 工地（路外工地/非 road 不算）");
    delete ctx.Game.rooms.R2;
    assert.equal(ctx.pro.outerRoadSiteCount({}), -1,
        "任一路线房无视野 ⇒ 默认不能确认全部完工");
    assert.equal(ctx.pro.outerRoadSiteCount({}, true), 1,
        "派车时仍能确认可见路段有工地");
    ctx.__path = [];
    assert.equal(ctx.pro.outerRoadSiteCount({}), -1, "没有路线缓存 ⇒ -1");
}

// ── ⑥ Surplus carriers are not automatically recycled by the spawn pass. ───
{
    const pure1 = makeIdleCarrier("pure1", 1500);
    const pure2 = makeIdleCarrier("pure2", 1400);
    const work1 = makeCarrier("work1", 2, 1500);
    const work2 = makeCarrier("work2", 2, 1400);
    const h = makeHarness({
        siteCnt: 2,
        registered: [work1, pure1, pure2],
        inTransit: [work2],
    });
    h.pro.trySpawnOuterHarCarrier("W26N59", h.__spawnRoom);
    assert.ok(!pure1.retireTasks && !pure2.retireTasks,
        "trySpawnOuterHarCarrier must leave surplus empty carriers alone");
    assert.ok(!work1.retireTasks && !work2.retireTasks,
        "the spawn pass must not retire existing WORK coverage either");
}

console.log("outer builder balance: OK");
