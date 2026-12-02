// Plain .sim.mjs (no TypeScript stripping required by the local Node).
// Run: ./sim/run.sh
export default {
    name: "outer-plan-params",
    description: "E58S29 pair selects a capacity-safe 4H/6M/2RA kiter",
    seed: 1,
    ticks: 3,
    alwaysVisible: true,
    bundle: "./fixtures/outer-plan-bot.js",
    rooms: [{
        name: "W1N1",
        terrain: {kind: "flat"},
        controller: {level: 6, pos: [25, 25]},
        structures: [{type: "spawn", pos: [24, 25], energy: 300}],
        creeps: [
            {
                name: "enemy-ra", enemy: true, pos: [10, 10],
                body: ["tough", "tough", "move", "move", "move", "move", "move",
                    "ranged_attack", "ranged_attack", "ranged_attack"],
            },
            {
                name: "enemy-hybrid", enemy: true, pos: [12, 10],
                body: [
                    {type: "tough", boost: "GO"}, {type: "tough", boost: "GO"},
                    "move", "move", "move", "move",
                    {type: "ranged_attack", boost: "KO"},
                    {type: "work", boost: "ZH"},
                    {type: "attack", boost: "UH"},
                    "move",
                ],
            },
            {name: "owner", body: ["move"], pos: [24, 24]},
        ],
    }],
    asserts: [
        {kind: "noErrors"},
        {kind: "memoryPath", path: ["outerPlan"], exists: true},
    ],
}
