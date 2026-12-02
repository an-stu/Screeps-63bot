/** Targeted behavior checks for cross-mine outer-carrier rebinding. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "modules", "station_sources.js"), "utf8");
const covers = source.match(/\n {4}outerCarrierCovers\(c, pathTime\) \{[\s\S]*?\n {4}\},/);
const needKnown = source.match(/\n {4}outerCarrierNeedKnown\(data\) \{[\s\S]*?\n {4}\},/);
const boundParts = source.match(/\n {4}outerCarrierBoundParts\(home, data, except, includeQueued=true\) \{[\s\S]*?\n {4}\},/);
const method = source.match(/\n {4}rebalanceOuterCarriers\(home, eligibleRooms\) \{[\s\S]*?\n {4}\},/);
assert.ok(method, "StationSources.rebalanceOuterCarriers must exist");
assert.ok(covers && needKnown && boundParts, "production coverage helpers must exist");

function makeHarness({ candidateTtl = 1000, supportTtl = 1000, supportCarry = 12,
                       queuedToParts = 0, targetVisible = true } = {}) {
    const homeName = "W26N58";
    const fromName = "W26N59";
    const toName = "W26N60";
    const from = {
        id: "from",
        roomName: fromName,
        carryNeed: 12,
        carryCreeps: ["idle", "idle"],
        container: "from-container",
        pathTime: 100,
        roadPathStr: "W26N58,W26N59;cached-path",
    };
    const to = {
        id: "to",
        roomName: toName,
        carryNeed: 20,
        carryCreeps: ["other", "idle", "other"],
        container: "to-container",
        pathTime: 100,
        roadPathStr: "W26N58,W26N60;cached-path",
    };
    const containers = {
        "from-container": { store: { energy: 0 } },
        // Candidate has 20 CARRY parts, so this is exactly 75% of its full load.
        "to-container": { store: { energy: 750 } },
    };
    const task = { taskName: "harvestEnergyOuterCarry", roomName: fromName, id: from.id };
    const candidate = {
        id: "idle",
        name: "idle",
        body: { length: 50 },
        ticksToLive: candidateTtl,
        room: { name: homeName },
        spawning: false,
        memory: { tasks: [task], carryWait: 99 },
        headTask: () => task,
        lastTask: () => task,
        getPartCnt: part => part === "carry" ? 20 : 0,
        storeEmpty: () => true,
    };
    // Non-idle support keeps the source mine above its required CARRY need after rebind.
    const supportTask = { taskName: "harvestEnergyOuterCarry", roomName: fromName, id: from.id };
    const support = {
        id: "support",
        name: "support",
        body: { length: 50 },
        ticksToLive: supportTtl,
        room: { name: homeName },
        spawning: false,
        memory: { tasks: [supportTask] },
        headTask: () => supportTask,
        lastTask: () => supportTask,
        getPartCnt: part => part === "carry" ? supportCarry : 0,
        storeEmpty: () => false,
    };
    const ctx = {
        Game: {
            time: 5000,
            rooms: { [fromName]: {}, ...(targetVisible ? { [toName]: {} } : {}) },
            getObjectById: id => containers[id] || null,
        },
        Memory: { rooms: { [fromName]: { stationSources: { from } }, [toName]: { stationSources: { to } } } },
        RESOURCE_ENERGY: "energy",
        CARRY: "carry",
        WORK: "work",
    };
    ctx.global = ctx;
    vm.runInNewContext("var OUTER_CARRIER_PRESPAWN = 100; var pro = {"
        + covers[0] + needKnown[0] + boundParts[0] + method[0] + "\n};",
        ctx, { filename: "rebalanceOuterCarriers.js" });
    ctx.pro.stationName = "stationSources";
    ctx.pro.outerCarrierRetiring = () => false;
    ctx.pro.generatorOuterHarCarryTask = data => [{
        taskName: "harvestEnergyOuterCarry", roomName: data.roomName || toName, id: data.id,
    }];
    ctx.pro.migrateOuterCarrierRegistration = (oldData, newData, creepId) => {
        oldData.carryCreeps = [...new Set((oldData.carryCreeps || []).filter(id => id !== creepId))];
        newData.carryCreeps = [...new Set([...(newData.carryCreeps || []), creepId])];
    };
    const home = {
        name: homeName,
        _outerCarrierQueuedParts: queuedToParts ? { to: queuedToParts } : undefined,
        creeps: () => [candidate, support],
    };
    return { ctx, home, candidate, from, to, fromName, toName };
}

// A healthy empty truck is moved only when its old mine still meets need and
// the visible target has both a CARRY deficit and at least 75% of a full load.
{
    const { ctx, home, candidate, from, to, toName } = makeHarness();
    const moved = ctx.pro.rebalanceOuterCarriers(home, ["W26N59", toName]);
    assert.equal(moved, "idle", "one eligible surplus carrier should be rebound");
    assert.deepEqual(from.carryCreeps, [], "all old-mine registration duplicates are removed");
    assert.deepEqual(to.carryCreeps, ["other", "idle"], "target registration is unique");
    assert.equal(candidate.memory.tasks[0].roomName, toName, "the carrier task points at the new mine");
    assert.equal(candidate.memory.tasks[0].id, "to", "the carrier task uses the new source id");
    assert.equal(candidate.memory.tasks[0].rebindAt, ctx.Game.time, "the rebind cooldown starts now");
    assert.equal(candidate.memory.carryWait, 0, "stale wait state is cleared");
}

// The old mine's apparent surplus is not safe to move when its support truck
// expires before a replacement can spawn and arrive (150 spawn + 100 path + 100 buffer).
{
    const { ctx, home, candidate, from } = makeHarness({ supportTtl: 350 });
    assert.equal(ctx.pro.rebalanceOuterCarriers(home, ["W26N59", "W26N60"]), undefined,
        "expiring support must not make a healthy idle carrier look surplus");
    assert.equal(candidate.memory.tasks[0].roomName, "W26N59", "candidate remains assigned to its old mine");
    assert.deepEqual(from.carryCreeps, ["idle", "idle"], "no source registration moves");
}

// An already accepted queued body covers the target deficit; do not move a
// second idle carrier there while that transport is still spawning.
{
    const { ctx, home, candidate, from, to } = makeHarness({ queuedToParts: 20 });
    assert.equal(ctx.pro.rebalanceOuterCarriers(home, ["W26N59", "W26N60"]), undefined,
        "queued target coverage must prevent another rebind");
    assert.equal(candidate.memory.tasks[0].roomName, "W26N59", "candidate remains assigned to its old mine");
    assert.deepEqual(from.carryCreeps, ["idle", "idle"], "old registration remains untouched");
    assert.deepEqual(to.carryCreeps, ["other", "idle", "other"], "queued coverage adds no duplicate registration");
}

// A healthy source still cannot donate the candidate if the remaining truck
// falls even one CARRY part below its known need.
{
    const { ctx, home, candidate } = makeHarness({ supportCarry: 11 });
    assert.equal(ctx.pro.rebalanceOuterCarriers(home, ["W26N59", "W26N60"]), undefined,
        "moving the candidate must not leave the source below carryNeed");
    assert.equal(candidate.memory.tasks[0].roomName, "W26N59", "candidate remains assigned to its old mine");
}

// Blind target rooms and short-lived candidates are not guessed into a rebind.
{
    const blind = makeHarness({ targetVisible: false });
    assert.equal(blind.ctx.pro.rebalanceOuterCarriers(blind.home, ["W26N59", "W26N60"]), undefined,
        "a blind target is ineligible");
    assert.deepEqual(blind.from.carryCreeps, ["idle", "idle"], "blind rebind leaves registrations untouched");

    const expiring = makeHarness({ candidateTtl: 200 });
    assert.equal(expiring.ctx.pro.rebalanceOuterCarriers(expiring.home, ["W26N59", "W26N60"]), undefined,
        "a candidate without enough remaining life is not moved");
    assert.equal(expiring.candidate.memory.tasks[0].roomName, "W26N59", "short-lived task is unchanged");
}

console.log("outer fleet balance: OK");
