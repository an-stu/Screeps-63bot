const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "modules", "helper_roomPanel.js"), "utf8");
const calls = [];
const ctx = {
    console,
    Memory: {},
    ConsoleDashboard: {
        show(roomName) {
            calls.push(roomName);
            return "dashboard:" + (roomName || "all");
        },
    },
};
ctx.global = ctx;
vm.runInNewContext(source, ctx, {filename: "helper_roomPanel.js"});

assert.equal(ctx.panel("all"), "dashboard:all");
assert.equal(ctx.panel("W1N1"), "dashboard:W1N1");
assert.equal(ctx.panel(), "dashboard:all");
assert.deepEqual(calls, [undefined, "W1N1", undefined]);
assert.equal(ctx.HelperRoomPanel.render(), false, "console panel is on-demand, not a tick-loop visual");
console.log("room panel checks passed");
