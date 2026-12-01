/** Targeted behavior checks for cross-mine outer-carrier rebinding. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "modules", "station_sources.js"), "utf8");
const method = source.match(/\n {4}rebalanceOuterCarriers\(home, eligibleRooms\) \{[\s\S]*?\n {4}\},/);
assert.ok(method, "StationSources.rebalanceOuterCarriers must exist");

function makeHarness({ candidateTtl = 1000, targetVisible = true } = {}) {
    const homeName = "W26N58";
    const fromName = "W26N59";
    const toName = "W26N60";
    const from = {
        id: "from",
        carryNeed: 12,
        carryCreeps: ["idle", "idle"],
        container: "from-container",
        pathTime: 100,
        roadPathStr: "W26N58,W26N59;cached-path",
    };
    const to = {
        id: "to",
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
        ticksToLive: 1000,
        room: { name: homeName },
        spawning: false,
        memory: { tasks: [supportTask] },
        headTask: () => supportTask,
        lastTask: () => supportTask,
        getPartCnt: part => part === "carry" ? 12 : 0,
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
    vm.runInNewContext("var pro = {" + method[0] + "\n};", ctx, { filename: "rebalanceOuterCarriers.js" });
    ctx.pro.stationName = "stationSources";
    ctx.pro.outerCarrierRetiring = () => false;
    ctx.pro.generatorOuterHarCarryTask = data => [{
        taskName: "harvestEnergyOuterCarry", roomName: data.roomName || toName, id: data.id,
    }];
    ctx.pro.migrateOuterCarrierRegistration = (oldData, newData, creepId) => {
        oldData.carryCreeps = [...new Set((oldData.carryCreeps || []).filter(id => id !== creepId))];
        newData.carryCreeps = [...new Set([...(newData.carryCreeps || []), creepId])];
    };
    const home = { name: homeName, creeps: () => [candidate, support] };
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
