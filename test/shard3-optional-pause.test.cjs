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
    block(main, "function runningResourceMission(creep)"),
    block(main, "function resumeResourceMission(creep)"),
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

// Opt-in controls configuration. Admission and live tasks are independent.
for(const bucket of [0,40,1500,3000,4999,8000]){
    const ctx=makeFeatureContext("shard3",bucket,bucket<2000);
    assert.equal(ctx.isCpuFeatureEnabled("deposits"),true);
    ctx.Memory.cpuFeatures.deposits=false;
    assert.equal(ctx.isCpuFeatureEnabled("deposits"),false);
    const loop=makeMainContext("shard3",bucket,bucket<2000);
    for(const role of ["harDeposits","carrierDeposits","depositDefender","depositRangedGuard","PBer","PBCarrier"]){
        const unit=creep(role,50,{taskName:"doNothing",waitForOptionalCpu:true});
        assert.ok(loop.runningResourceMission(unit));
        loop.resumeResourceMission(unit);
        assert.equal(unit.popped,1);
        loop.resumeResourceMission(unit);
        assert.equal(unit.popped,1);
    }
    assert.equal(loop.runningResourceMission(creep("worker")),false);
    assert.equal(makeMainContext("shard2",bucket).runningResourceMission(creep("PBer")),false);
}
assert.match(main,/MIN_CPU && !ROLE_PRIORITY_ALLOWED\(e.memory.role\) && !mission/);
assert.match(main,/runningResourceMission\(e\) && !\(ROLE_PRIORITY/);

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

console.log("shard3 active resource tasks and cadence: OK");
