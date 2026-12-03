#!/usr/bin/env node
// Config matrix: 63bot vs Rosmarin-Bot outer-mine bodies and distance-driven
// carrier fleets for RCL3..8. Bodys come from each bot's real code:
//   - 63bot: sim/compare/results/config-probe-clean.json (produced by running
//     StationSources.getHarvesterBodyConfig / getOuterHarCarrierBodyConfig in
//     the simulator; see sim/compare/scenario-config-probe.json)
//   - Rosmarin: imported directly from src/modules/shared/remoteBody.ts
// Fleet sizing mirrors each bot's documented formula:
//   - 63bot: need = ceil(pathTime*2*rate/50) carry parts, fleet = ceil(need/bodyCarry)
//     (station_sources.js outerCarrierDemand)
//   - Rosmarin: max(base=2*sources, ceil(sum(2*distance*rate)/trip)) + backlog
//     (externalMine.ts buildCarryPlan, fallback path constants)
const fs = require("node:fs");
const path = require("node:path");

const capacities = { L3: 800, L4: 1300, L5: 1800, L6: 2300, L7: 4300, L8: 12300 };
const levels = { L3: 3, L4: 4, L5: 5, L6: 6, L7: 7, L8: 8 };
const probe = JSON.parse(fs.readFileSync(path.join(__dirname, "results", "config-probe-clean.json"), "utf8"));

async function rosmarinBodies(cap) {
    globalThis.MAX_CREEP_SIZE = 50;
    globalThis.WORK = "work"; globalThis.CARRY = "carry"; globalThis.MOVE = "move";
    const m = await import("/tmp/rosmarin/src/modules/shared/remoteBody.ts");
    const flat = parts => parts.flatMap(([t, n]) => Array(n).fill(t));
    const cnt = (a, t) => a.filter(p => p === t).length;
    const miner = flat(m.buildRemoteMinerBody(cap, 5, true, 0.5));
    const hauler = flat(m.buildHaulerBodyConfig(cap, {forRoad: true, maxCarry: 32}));
    return {
        miner: {w: cnt(miner, "work"), c: cnt(miner, "carry"), m: cnt(miner, "move"), parts: miner.length},
        hauler: {c: cnt(hauler, "carry"), m: cnt(hauler, "move"), parts: hauler.length},
    };
}

// One-way loaded path estimates (tiles ~ ticks on roads): adjacent ~70, +50/room.
// Rosmarin's distance is its own estimate: 20 + 25*linear + ~30 approach.
const ourPathTime = d => 50 * d + 20;
const rDistance = d => 20 + 25 * d + 30;
const RATE = 10; // per source, min(harvest 2*WORK, 3000/300)
const SOURCES = 2;

function ourFleet(level, carrierCarry, d) {
    // 63bot demand is per source (stationSources entry per source), so a
    // 2-source room runs two source-bound fleets.
    const needParts = Math.ceil(ourPathTime(d) * 2 * RATE / 50);
    const fleet = Math.ceil(needParts / carrierCarry) * SOURCES;
    return {needParts, fleet};
}
function rosmarinFleet(capCarry, d) {
    const base = Math.max(SOURCES + 1, SOURCES * 2);
    const required = SOURCES * 2 * rDistance(d) * RATE; // reserved, factor 1
    return {required, fleet: Math.max(base, Math.ceil(required / capCarry))};
}

(async () => {
    const rows = [];
    for (const [lv, cap] of Object.entries(capacities)) {
        const rb = await rosmarinBodies(cap);
        const ob = probe[lv];
        rows.push({lv, cap, ob, rb});
    }

    const lines = [];
    lines.push("# 外矿配置矩阵：63bot vs Rosmarin-Bot\n");
    lines.push("> 63bot 体型由 `StationSources.getHarvesterBodyConfig` / `getOuterHarCarrierBodyConfig` 在仿真里实跑得出；");
    lines.push("> Rosmarin 体型直接 import `src/modules/shared/remoteBody.ts`。产能口径：单源 10/tick（2 源 = 20/tick）。\n");
    lines.push("## 体型（单只）\n");
    lines.push("| RCL | 容量 | 63bot keeper | 63bot carrier | Rosmarin miner | Rosmarin hauler |");
    lines.push("|---|---:|---|---|---|---|");
    for (const {lv, cap, ob, rb} of rows) {
        const k = ob.keeper, c = ob.carrier, m = rb.miner, h = rb.hauler;
        lines.push(`| ${levels[lv]} | ${cap} | ${k.w}W/${k.c}C/${k.m}M (${k.parts}体, ${k.cost}E) | `
            + `${c.c}C/${c.m}M (${c.parts}体, ${c.cost}E) | ${m.w}W/${m.c}C/${m.m}M (${m.parts}体) | `
            + `${h.c}C/${h.m}M (${h.parts}体) |`);
    }

    lines.push("\n## 单矿搬运编制（2 源，按路程动态）\n");
    lines.push("| RCL | 距离 | 63bot 需求CARRY | 63bot 车数 | Rosmarin 需求容量 | Rosmarin 车数 | 63bot spawn占用 | Rosmarin spawn占用 |");
    lines.push("|---|---|---:|---:|---:|---:|---:|---:|");
    for (const {lv, cap, ob, rb} of rows) {
        const carrierCarry = ob.carrier.c;
        const rCap = rb.hauler.c * 50;
        for (const d of [1, 2, 3]) {
            const of = ourFleet(lv, carrierCarry, d);
            const rf = rosmarinFleet(rCap, d);
            const oSpawn = of.fleet * ob.carrier.parts * 3;
            const rSpawn = rf.fleet * rb.hauler.parts * 3;
            lines.push(`| ${levels[lv]} | d${d} | ${of.needParts}×2源 | ${of.fleet} | ${rf.required} | ${rf.fleet} | ${oSpawn}t | ${rSpawn}t |`);
        }
    }
    lines.push("\n口径说明：63bot 需求 = `ceil(单向路程×2×10/50)` 个 CARRY 部件，按每车实际 CARRY 向上取整车；");
    lines.push("63bot 编制按「每源一队」求和（表内 ×2 源）；Rosmarin 需求 = `2源 × 2×距离×10`（已预定、满产口径），编制有 4 车下限。");
    lines.push("spawn 占用 = 车数 × 部件数 × 3 tick。\n");

    const out = path.join(__dirname, "config-matrix.md");
    fs.writeFileSync(out, lines.join("\n"));
    console.log(lines.join("\n"));
    console.log("\nwrote", out);
})();
