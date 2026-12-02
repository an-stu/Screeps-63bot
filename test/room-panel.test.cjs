const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "modules", "helper_roomPanel.js"), "utf8");

function room(name, level = 6) {
    let hostiles = [];
    let creeps = [{memory: {roomName: name, role: "worker"}}];
    return {
        name, spawn: [], hostiles, creeps,
        controller: {my: true, level, progress: 50, progressTotal: 100, ticksToDowngrade: 12000},
        storage: {store: {energy: 12345, getUsedCapacity: () => 12345}},
        terminal: null, factory: null,
        energyAvailable: 300, energyCapacityAvailable: 550,
        find: () => hostiles,
        creeps: () => creeps,
    };
}

const visualCalls = [];
class Visual {
    constructor(roomName) { this.roomName = roomName; }
    rect(...args) { visualCalls.push(["rect", ...args]); }
    text(...args) { visualCalls.push(["text", ...args]); }
}

const roomA = room("W1N1", 6);
const roomB = room("W2N2", 7);
const ctx = {
    console,
    Memory: {},
    Game: {
        time: 1000,
        rooms: {W1N1: roomA, W2N2: roomB},
        creeps: {
            a: {memory: {roomName: "W1N1", role: "worker"}},
            b: {memory: {roomName: "W1N1", role: "carrier"}},
        },
        cpu: {getUsed: () => 2.5, limit: 20, bucket: 9000},
        gcl: {level: 20}, gpl: {level: 3},
    },
    RoomVisual: Visual,
    FIND_HOSTILE_CREEPS: 1,
    RESOURCE_ENERGY: "energy",
    isCpuFeatureEnabled: () => true,
};
ctx.global = ctx;
vm.runInNewContext(source, ctx, {filename: "helper_roomPanel.js"});

assert.equal(ctx.panel("W1N1"), "room panel: W1N1");
assert.ok(visualCalls.some(call => call[0] === "rect"), "panel draws a background");
assert.ok(visualCalls.filter(call => call[0] === "text").length >= 5, "panel draws header and room rows");
assert.equal(ctx.Memory.roomPanel.room, "W1N1");
visualCalls.length = 0;
assert.equal(ctx.panel("all"), "room panel: all 2 owned rooms");
assert.ok(visualCalls.some(call => call[0] === "text" && String(call[1]).includes("W2N2")),
    "all mode draws a panel in every owned room");
assert.equal(ctx.panel(), "room panel off");
assert.equal(ctx.Memory.roomPanel, undefined);
assert.equal(ctx.HelperRoomPanel.render(), false, "rendering is a no-op when disabled");
console.log("room panel checks passed");
