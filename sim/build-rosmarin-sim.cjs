#!/usr/bin/env node
// Wrap Rosmarin's built dist/main.js with the same sim-only measurement used
// for the 63bot bundle. Does not modify the upstream build output.
const fs = require("node:fs");
const path = require("node:path");
const measure = require("./sim-measure.cjs");

const src = process.argv[2] || "/tmp/rosmarin/dist/main.js";
const out = process.argv[3] || "/tmp/rosmarin/dist/main.sim.js";
const code = fs.readFileSync(src, "utf8");
const wrapped = code + "\n;(function () {\n" + measure + `
function __simShims() {}
var __origLoop = (typeof exports !== "undefined" && exports && exports.loop) || undefined;
if (__origLoop) {
    exports.loop = function () {
        __simShims();
        var result = __origLoop();
        __simMeasure();
        return result;
    };
}
})();
`;
fs.writeFileSync(out, wrapped);
console.log("rosmarin sim bundle:", out, "(" + (wrapped.length / 1024).toFixed(0) + " KB)");
