const fs = require("node:fs");
const path = require("node:path");
const plan = fs.readFileSync(path.join(__dirname, "..", "modules", "strategy_outerInvaderPlan.js"), "utf8");
const adapter = `
exports.loop = function () {
    if (Game.time !== 1) return;
    const part = (type, boost) => ({type, hits: 100, ...(boost ? {boost} : {})});
    const body = parts => parts.map(p => part(p[0], p[1]));
    const enemy = (id, parts) => ({
        id, ticksToLive: 1500, hits: 1000,
        body: body(parts),
    });
    // E58S29: pure 3RA + T1 hybrid
    const pair = [
        enemy("e-ra", [["tough"], ["tough"], ["move"], ["move"], ["move"], ["move"], ["move"], ["ranged_attack"], ["ranged_attack"], ["ranged_attack"]]),
        enemy("e-hybrid", [["tough", "GO"], ["tough", "GO"], ["move"], ["move"], ["move"], ["move"], ["ranged_attack", "KO"], ["work", "ZH"], ["attack", "UH"], ["move"]]),
    ];
    const single = enemy("e-single", [["tough", "GO"], ["tough", "GO"], ["move"], ["move"], ["move"], ["move"], ["ranged_attack", "KO"], ["work", "ZH"], ["attack", "UH"], ["move"]]);
    Memory.matrix = [1300, 1800, 2300, 3100, 5600].map(cap => {
        const p = global.OuterInvaderPlan.choose(pair, cap);
        const s = global.OuterInvaderPlan.choose([single], cap);
        return {cap, pair: p ? {key:p.key, kind:p.kind, body:p.bodies[0], cost:global.OuterInvaderPlan.cost(p.bodies[0]), rounds:p.rounds} : null,
                single: s ? {key:s.key, kind:s.kind, body:s.bodies[0], cost:global.OuterInvaderPlan.cost(s.bodies[0]), rounds:s.rounds} : null};
    });
    console.log("MATRIX " + JSON.stringify(Memory.matrix));
};
`;
fs.writeFileSync(path.join(__dirname, "fixtures", "matrix-bot.js"), plan + "\n" + adapter);
console.log("sim/fixtures/matrix-bot.js generated");
