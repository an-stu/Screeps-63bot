const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const plan = fs.readFileSync(path.join(root, "modules", "strategy_outerInvaderPlan.js"), "utf8");
const adapter = `
exports.loop = function () {
    if (Game.time !== 1) return;
    const room = Game.rooms["W1N1"];
    if (!room) throw new Error("simulation room missing");
    const units = room.find(FIND_HOSTILE_CREEPS);
    const choice = global.OuterInvaderPlan.choose(units, 2300);
    if (!choice) throw new Error("OuterInvaderPlan returned null for E58S29 pair");
    const body = choice.bodies[0];
    Memory.outerPlan = {
        key: choice.key,
        kind: choice.kind,
        cost: global.OuterInvaderPlan.cost(body),
        parts: body.length,
    };
    if (choice.key !== "boosted-hybrid-pair-kiter")
        throw new Error("unexpected plan: " + choice.key);
    if (Memory.outerPlan.cost > 2300)
        throw new Error("plan exceeds RCL6 capacity: " + Memory.outerPlan.cost);
    if (body.filter(p => p === "ranged_attack").length < 2)
        throw new Error("plan lacks ranged damage");
    if (body.filter(p => p === "heal").length < 1)
        throw new Error("plan lacks healing");
};
`;
fs.mkdirSync(path.join(__dirname, "fixtures"), {recursive: true});
fs.writeFileSync(path.join(__dirname, "fixtures", "outer-plan-bot.js"), plan + "\n" + adapter);
console.log("sim/fixtures/outer-plan-bot.js generated");
