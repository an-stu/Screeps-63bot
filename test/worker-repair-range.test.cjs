// 2026-11-30 用户：build/repair 有作用距离，worker 只要移动到范围 3 内即可，
// 不必贴到目标格。W31N51 (45,31) 修 (45,28) 的 rampart 就是 range=3。
// buildConst / repairFreshRampart 早已 range:3；repairWall 漏了，这里锁住。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "modules/station_defense.js"), "utf8");
const start = src.indexOf("Creep.prototype.repairWall = function");
assert.ok(start >= 0, "repairWall 必须存在");
let depth = 0, end = -1;
for (let i = src.indexOf("{", start); i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) { end = i + 1; break; }
}
assert.ok(end > start, "repairWall 函数体必须完整");

const ctx = {
    console,
    RESOURCE_ENERGY: "energy",
    ERR_NOT_IN_RANGE: -9,
    Creep: { prototype: {} },
};
ctx.global = ctx;
vm.runInNewContext(src.slice(start, end), ctx, { filename: "station_defense.js:repairWall" });
const repairWall = ctx.Creep.prototype.repairWall;

function runRepair(code) {
    let moved = null;
    const creep = {
        store: { energy: 100 },
        ticksToLive: 500,
        memory: {},
        lastTaskObj: () => ({ hits: 100, hitsMax: 1000, pos: { x: 45, y: 28 } }),
        repair: () => code,
        moveTo: (target, options) => { moved = { target, options }; return 0; },
        popTask: () => { throw new Error("should not pop"); },
    };
    repairWall.call(creep);
    return moved;
}

const moved = runRepair(-9);
assert.ok(moved, "不在范围内时必须移动");
assert.equal(moved.options.range, 3, "repair 只要到 3 格内，moveTo 必须带 range:3");
assert.equal(moved.options.reusePath, 20);
assert.equal(runRepair(0), null, "已在 repair 范围内不得再移动");

// buildConst / repairFreshRampart 的既有 range:3 不许被回退。
const proto = fs.readFileSync(path.join(root, "modules", "prototype_creep.js"), "utf8");
assert.ok(/buildConst[\s\S]{0,900}?range:\s*3/.test(proto), "buildConst 必须保持 range:3");
assert.ok(/repairFreshRampart[\s\S]{0,900}?range:\s*3/.test(proto), "repairFreshRampart 必须保持 range:3");

console.log("worker repair range: move to range 3, no need to stand on the target");
