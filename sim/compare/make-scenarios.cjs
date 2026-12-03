#!/usr/bin/env node
// Build the wire-JSON scenario shared by both bots: a claimed RCL7 home room
// with two adjacent outer-mine rooms (2 sources each). Memory differs per bot;
// the measurement contract (Memory.__sim) is identical.
const fs = require("node:fs");
const path = require("node:path");

const home = "W5N8";
const remotes = ["W4N8", "W6N8"];

function extensions() {
    const list = [];
    // 50 extensions (RCL7) on a 7x8 grid south-west of the spawn, all walkable tiles.
    let n = 0;
    for (let dy = 2; dy <= 7 && n < 50; dy++) {
        for (let dx = 2; dx <= 8 && n < 50; dx++) {
            list.push({type: "extension", pos: [dx, dy + 28], energy: 100});
            n++;
        }
    }
    return list;
}

function room(name, opts) {
    const srcPositions = opts.sources || [[10, 10], [40, 40]];
    const containers = srcPositions.flatMap(([x, y]) => [
        {type: "container", pos: [x + 1, y]},
        {type: "container", pos: [x, y + 1]},
    ]);
    return {
        name,
        terrain: {kind: "flat"},
        sources: {positions: srcPositions},
        controller: {level: opts.level === undefined ? 0 : opts.level, pos: opts.controller || [25, 25]},
        structures: [...containers, ...(opts.structures || [])],
        creeps: opts.creeps || [],
    };
}

const scenario = {
    name: "outer-compare",
    description: "63bot vs Rosmarin-Bot: RCL7 home, two 2-source outer rooms",
    seed: 7,
    ticks: 3000,
    cpu: {limit: 100, bucket: 10000},
    deterministic_random: true,
    always_visible: true,
    rooms: [
        room(home, {
            level: 7,
            creeps: [
                {name: "seedKeeper", pos: [10, 11], body: [
                    ...Array(16).fill("work"), ...Array(16).fill("carry"), ...Array(16).fill("move")]},
                {name: "seedCarrier", pos: [21, 22], body: [
                    ...Array(33).fill("carry"), ...Array(17).fill("move")]},
            ],
            controller: [25, 25],
            structures: [
                {type: "spawn", pos: [24, 24], energy: 300},
                {type: "storage", pos: [21, 21], store: {energy: 300000}},
                {type: "terminal", pos: [22, 21], store: {energy: 100000}},
                {type: "container", pos: [26, 25]},
                ...extensions(),
            ],
        }),
        room(remotes[0], {}),
        room(remotes[1], {}),
    ],
    asserts: [{kind: "noErrors"}],
};

const baseMemory = {
    remoteRooms: remotes,
    homeRooms: [home],
};

const bots = {
    "63bot": {
        __sim: {
            ...baseMemory,
            seed: {keeper: "seedKeeper", carrier: "seedCarrier"},
            // sim-only synthetic har flags (ManagerFlags shim in the bundle)
            harFlags: remotes.map(r => ({
                name: "har_" + home + "_" + r,
                roomName: r,
                memory: {spawnRoom: home},
            })),
        },
    },
    rosmarin: {
        __sim: baseMemory,
        rooms: {[home]: {mode: "main"}},
        RosmarinBot: {
            // room.start() equivalent: without RoomData the bot never runs the room.
            RoomData: {[home]: {mode: "main", layout: "auto", center: {x: 25, y: 25}}},
            OutMineData: {[home]: {energy: remotes.slice(), centerRoom: [], highway: []}},
        },
    },
};

fs.mkdirSync(path.join(__dirname), {recursive: true});
for (const [name, memory] of Object.entries(bots)) {
    const file = path.join(__dirname, "scenario-" + (name === "63bot" ? "core" : name) + ".json");
    const rooms = name === "63bot"
        ? scenario.rooms
        : scenario.rooms.map(r => ({...r, creeps: []}));
    const wire = {...scenario, rooms, name: scenario.name + "-" + name, memory: JSON.stringify(memory)};
    fs.writeFileSync(file, JSON.stringify(wire, null, 2));
    console.log("scenario:", file);
}
