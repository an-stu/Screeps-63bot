const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const mount = read("modules/main_mount.js");
const main = read("modules/main.js");
const market = read("modules/strategy_market.js");

function block(source, header) {
    const start = source.indexOf(header);
    assert.ok(start >= 0, `missing ${header}`);
    const open = source.indexOf("{", start);
    let depth = 0;
    for (let i = open; i < source.length; i++) {
        if (source[i] === "{") depth++;
        if (source[i] === "}" && --depth === 0) return source.slice(start, i + 1);
    }
    throw new Error(`unterminated ${header}`);
}

const featureGate = block(mount, "global.isCpuFeatureEnabled = name =>");
const mainHelpers = [
    block(main, "function isShard3OptionalCpuPauseActive()"),
    block(main, "function isOptionalMissionReturner(creep)"),
    block(main, "function shouldPauseOptionalMissionCreep(creep)"),
    block(main, "function shouldRunShard3AutoBuy()"),
];
const marketGate = block(market, "shouldRunMarketRoom() {");

function makeFeatureContext(shard, bucket, minCpu = false) {
    const context = {
        Game: { shard: { name: shard }, cpu: { bucket } },
        MIN_CPU: minCpu,
        Memory: { cpuFeatures: { deposits: true, powerBank: true, combat: true } },
        CPU_FEATURES: { deposits: true, powerBank: true, combat: true },
        CPU_OPT_IN_FEATURES: new Set(["deposits", "powerBank", "combat"]),
    };
    context.global = context;
    vm.runInNewContext(featureGate, context);
    return context;
}

function makeMainContext(shard, bucket, minCpu = false, pauseOverride) {
    const context = {
        Game: { time: 1, shard: { name: shard }, cpu: { bucket } },
        MIN_CPU: minCpu,
        HelperError: { catchError: fn => fn() },
        StrategyDeposits: { sendDepositCreepHome: creep => { context.returnCalls++; creep.memory.sentHome = true; } },
        returnCalls: 0,
    };
    context.global = context;
    const helpers = mainHelpers.slice();
    if (pauseOverride) helpers[2] = pauseOverride;
    vm.runInNewContext(helpers.join("\n"), context);
    return context;
}

function makeMarketContext(shard, bucket, time, saveCpu = true, method = marketGate) {
    const context = { isSaveCpu: saveCpu, Game: { time, shard: { name: shard }, cpu: { bucket } } };
    vm.runInNewContext(`this.pro = {${method}};`, context);
    return context;
}

function creep(role, used = 0, topTask) {
    const tasks = topTask ? [{ taskName: "work" }, topTask] : [{ taskName: "work" }];
    return {
        memory: { role, tasks },
        used,
        popped: 0,
        storeUsed() { return this.used; },
        lastTask() { return this.memory.tasks[this.memory.tasks.length - 1]; },
        popTask() { this.popped++; this.memory.tasks.pop(); return this; },
    };
}

// Feature gates use shard3's local bucket / MIN_CPU only. Other shards and combat stay as configured.
{
    const low = makeFeatureContext("shard3", 4999);
    assert.equal(low.isCpuFeatureEnabled("deposits"), false);
    assert.equal(low.isCpuFeatureEnabled("powerBank"), false);
    assert.equal(low.isCpuFeatureEnabled("combat"), true);

    const minCpu = makeFeatureContext("shard3", 8000, true);
    assert.equal(minCpu.isCpuFeatureEnabled("deposits"), false);
    assert.equal(minCpu.isCpuFeatureEnabled("powerBank"), false);
    assert.equal(makeFeatureContext("shard3", 5000).isCpuFeatureEnabled("deposits"), true);
    assert.equal(makeFeatureContext("shard2", 100, true).isCpuFeatureEnabled("deposits"), true);
}

// The old gate returns true at low bucket; removing the new guard is a behavioral negative control.
{
    const low = makeFeatureContext("shard3", 4999);
    const guard = /    if \(\(name === "deposits" \|\| name === "powerBank"\)[\s\S]*?return false;\r?\n/.exec(mount)?.[0];
    assert.ok(guard, "feature-gate negative control could not find the guard");
    const legacyMount = mount.replace(guard, "");
    assert.notEqual(legacyMount, mount, "feature-gate negative control did not alter source");
    const legacy = { ...low, isCpuFeatureEnabled: undefined };
    legacy.global = legacy;
    vm.runInNewContext(block(legacyMount, "global.isCpuFeatureEnabled = name =>"), legacy);
    assert.equal(legacy.isCpuFeatureEnabled("deposits"), true);
    assert.equal(low.isCpuFeatureEnabled("deposits"), false);
}

// Existing deposit / power bank tasks pause on shard3, while loaded carriers get a return path.
{
    const ctx = makeMainContext("shard3", 4500);
    for (const role of ["harDeposits", "carrierDeposits", "depositDefender", "depositRangedGuard", "PBer", "PBCarrier"]) {
        assert.equal(ctx.shouldPauseOptionalMissionCreep(creep(role)), true, `${role} should pause`);
    }
    assert.equal(ctx.shouldPauseOptionalMissionCreep(creep("team")), false, "combat roles remain active");

    const loaded = creep("carrierDeposits", 350, {taskName:"fillAllTask"});
    assert.equal(ctx.shouldPauseOptionalMissionCreep(loaded),false);
    assert.equal(ctx.returnCalls,0,"a delivery in progress must not be popped or rebuilt");
    const depositCarrier = creep("carrierDeposits", 500, {taskName:"carryDeposit"});
    assert.equal(ctx.shouldPauseOptionalMissionCreep(depositCarrier), true, "home dispatch already runs this tick");
    assert.equal(ctx.returnCalls, 1);
    assert.equal(depositCarrier.memory.sentHome, true);
    assert.equal(ctx.isOptionalMissionReturner(depositCarrier), true);
    assert.equal(ctx.shouldPauseOptionalMissionCreep(depositCarrier), false, "the marked return task continues next tick");
    assert.equal(ctx.returnCalls, 1, "do not rebuild the return stack every tick");
    depositCarrier.used = 0;
    assert.equal(ctx.shouldPauseOptionalMissionCreep(depositCarrier), true, "pause again after cargo is delivered");
    assert.equal(ctx.isOptionalMissionReturner(depositCarrier), false);

    const waitTask = { taskName: "doNothing", waitForOptionalCpu: true };
    const loadedPBCarrier = creep("PBCarrier", 200, waitTask);
    assert.equal(ctx.shouldPauseOptionalMissionCreep(loadedPBCarrier), false, "loaded PB carrier may return");
    assert.equal(ctx.isOptionalMissionReturner(loadedPBCarrier), true);
    assert.equal(loadedPBCarrier.popped, 1, "loaded PB carrier can clear only its CPU wait task");

    const parkedPBer = creep("PBer", 0, waitTask);
    assert.equal(ctx.shouldPauseOptionalMissionCreep(parkedPBer), true);
    assert.equal(parkedPBer.popped, 0, "do not resume a parked attacker before recovery");

    ctx.Game.cpu.bucket = 5000;
    const resumed = makeMainContext("shard3", 5000);
    const resumedPBer = creep("PBer", 0, waitTask);
    assert.equal(resumed.shouldPauseOptionalMissionCreep(resumedPBer), false);
    assert.equal(resumedPBer.popped, 1, "recovery pops exactly the waitForOptionalCpu doNothing task");
    const ordinaryDoNothing = creep("PBer", 0, { taskName: "doNothing", waitForOptionalCpu: false });
    resumed.shouldPauseOptionalMissionCreep(ordinaryDoNothing);
    assert.equal(ordinaryDoNothing.popped, 0, "ordinary doNothing tasks are left alone");
    const nonPbDoNothing = creep("team", 0, waitTask);
    resumed.shouldPauseOptionalMissionCreep(nonPbDoNothing);
    assert.equal(nonPbDoNothing.popped, 0, "other roles are left alone");

    const otherShard = makeMainContext("shard2", 100);
    assert.equal(otherShard.shouldPauseOptionalMissionCreep(creep("harDeposits")), false);
    assert.equal(otherShard.shouldPauseOptionalMissionCreep(creep("PBer", 0, waitTask)), false);
}

// Reverting the pause branches lets a low-bucket deposit worker continue: behavior negative control.
{
    const originalPause = mainHelpers[2];
    const brokenPause = originalPause.replace("if (depositRole) {", "if (false && depositRole) {");
    assert.notEqual(brokenPause, originalPause, "pause negative control did not alter source");
    const brokenContext = makeMainContext("shard3", 4500, false, brokenPause);
    assert.equal(brokenContext.shouldPauseOptionalMissionCreep(creep("harDeposits")), false);
    const realContext = makeMainContext("shard3", 4500);
    assert.equal(realContext.shouldPauseOptionalMissionCreep(creep("harDeposits")), true);
}

// Room-market cadence: one of every three old 870-tick rounds, retaining its phase and all batches.
{
    for (const [time, expected] of [[30, false], [1740, false], [2610, false], [870, true], [3480, true]]) {
        const ctx = makeMarketContext("shard3", 4500, time);
        assert.equal(ctx.pro.shouldRunMarketRoom(), expected, `unexpected low-bucket pass at tick ${time}`);
    }
    const passTimes = [870, 3480, 6090, 8700];
    const batches = passTimes.map(time => Math.floor(time / 10) % 4);
    assert.deepEqual(batches.slice().sort(), [0, 1, 2, 3], "every original room batch must still run");

    const oldGate = marketGate.replace(
        "if (bucket < 5000) return time % 870 === 0 && Math.floor(time / 870) % 3 === 1;",
        "if (bucket < 5000) return time % 870 === 0;");
    assert.notEqual(oldGate, marketGate, "market cadence negative control did not alter source");
    assert.equal(makeMarketContext("shard3", 4500, 1740, true, oldGate).pro.shouldRunMarketRoom(), true);
    assert.equal(makeMarketContext("shard3", 4500, 1740).pro.shouldRunMarketRoom(), false);

    assert.equal(makeMarketContext("shard3", 5000, 30).pro.shouldRunMarketRoom(), true, "the 5000+ cadence remains unchanged");
    assert.equal(makeMarketContext("shard2", 100, 7).pro.shouldRunMarketRoom(), true, "other shards are unchanged");
}

// autoBuy remains on its 81+100k call phase, but only one in three slots run below 5000.
{
    const ctx = makeMainContext("shard3", 4500);
    const eligible = [];
    for (let k = 0; k < 40; k++) {
        ctx.Game.time = 81 + 100 * k;
        if (ctx.shouldRunShard3AutoBuy()) eligible.push(k);
    }
    assert.deepEqual(eligible.slice(0, 8), [0, 3, 6, 9, 12, 15, 18, 21]);
    assert.deepEqual(eligible.slice(0, 4).map(k => k % 4).sort(), [0, 1, 2, 3], "autoBuy internal mineral batches all rotate");
    const scanRuns = eligible.filter(k => k % 5 === 0);
    assert.deepEqual(scanRuns.slice(0, 3), [0, 15, 30], "the internal five-slot scan still runs every 15 original slots");
    assert.match(main, /HelperCpuUsed\.shouldRun\(100, OPTIONAL_CPU_OFFSETS\.marketAutoBuy\)\s*&& shouldRunShard3AutoBuy\(\)/);
    assert.match(market, /let batch = Math\.floor\(Game\.time \/ 100\) % 4;/);
    assert.match(market, /return Math\.floor\(Game\.time \/ 100\) % 5 == 0;/);

    const oldAutoBuyGate = mainHelpers[3].replace(
        "return !isShard3OptionalCpuPauseActive() || Math.floor(Game.time / 100) % 3 === 0;",
        "return true;");
    assert.notEqual(oldAutoBuyGate, mainHelpers[3], "autoBuy cadence negative control did not alter source");
    const oldContext = makeMainContext("shard3", 4500, false);
    vm.runInNewContext(oldAutoBuyGate, oldContext);
    oldContext.Game.time = 181;
    assert.equal(oldContext.shouldRunShard3AutoBuy(), true);
    ctx.Game.time = 181;
    assert.equal(ctx.shouldRunShard3AutoBuy(), false);
}

// The bucket<=40 emergency path stays strict; no optional freight exception enters its whitelist.
assert.match(main, /objects\.creeps\.filter\(e => ROLE_PRIORITY\[e\.memory\.role\] > 0\)/);
assert.doesNotMatch(main, /objects\.creeps\.filter\(e => ROLE_PRIORITY\[e\.memory\.role\] > 0 \|\| isOptionalMissionReturner/);

console.log("shard3 optional CPU pause and cadence: OK");
