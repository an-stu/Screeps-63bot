/**
 * Terminal evacuation regression (user 2026-12-11).
 *
 * When the rampart over a room's terminal is about to break (< 5M) and
 * hostiles are in the room, the valuable cargo must leave before the
 * terminal is dismantled with everything still inside it.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "modules", "strategy_resourceBalance.js"), "utf8");

function extractFunction(text, name) {
    const match = text.match(new RegExp("\\nfunction " + name + "\\([\\s\\S]*?\\n\\}"));
    assert.ok(match, `${name} must remain an extractable top-level function`);
    return match[0].trim();
}

function extractMethod(text, header) {
    const start = text.indexOf(header);
    assert.ok(start >= 0, "missing " + header);
    const open = text.indexOf("{", start);
    let depth = 0;
    for (let i = open; i < text.length; i++) {
        if (text[i] === "{") depth++;
        else if (text[i] === "}" && --depth === 0) return text.slice(start, i + 1);
    }
    throw new Error("unterminated " + header);
}

const rankSource = extractFunction(source, "evacRank");
const evacuateSource = extractMethod(source, "terminalEvacuate(room) {");
const targetSource = extractMethod(source, "evacTarget(room) {");

function makeHarness({rampartHits = 26_000_000, hostiles = 1, cooldown = 0, store = {}, targets = []} = {}) {
    const sends = [];
    const terminal = {
        my: true, cooldown, pos: {x: 39, y: 38},
        store: {energy: 129500, ...store},
        send(type, amount, roomName) { sends.push([type, amount, roomName]); return 0; },
    };
    const room = {
        name: "W31N51", terminal,
        find: type => type === "FIND_HOSTILE_CREEPS" ? Array.from({length: hostiles}, (_, i) => ({name: "h" + i})) : [],
        lookForAt: () => rampartHits === null ? [] : [{structureType: "rampart", my: true, hits: rampartHits}],
    };
    const rooms = {W31N51: room};
    for (const [name, distance, free = 100000, hostile = 0] of targets) {
        rooms[name] = {
            name, controller: {my: true},
            terminal: {my: true, store: {getFreeCapacity: () => free}},
            find: type => type === "FIND_HOSTILE_CREEPS" ? Array.from({length: hostile}, () => ({name: "x"})) : [],
            _distance: distance,
        };
    }
    const ctx = {
        FIND_HOSTILE_CREEPS: "FIND_HOSTILE_CREEPS", LOOK_STRUCTURES: "LOOK_STRUCTURES",
        STRUCTURE_RAMPART: "rampart", RESOURCE_ENERGY: "energy", RESOURCE_POWER: "power",
        RESOURCE_OPS: "ops", OK: 0,
        TERMINAL_EVAC_RAMPART_HITS: 5000000, TERMINAL_EVAC_ENERGY_KEEP: 20000,
        Logger: {log() {}},
        Game: {
            rooms,
            map: {getRoomLinearDistance: (a, b) => rooms[b]._distance ?? 1},
            market: {calcTransactionCost: (amount, from, to) => {
                assert.equal(from, "W31N51");
                assert.ok(typeof to === "string" && rooms[to]);
                return Math.ceil(amount * rooms[to]._distance * 0.001);
            }},
        },
    };
    ctx.global = ctx;
    vm.runInNewContext(`
        ${rankSource}
        var pro = {
            ${evacuateSource},
            ${targetSource},
        };
        this.pro = pro;
    `, ctx, {filename: "strategy_resourceBalance.evac.vm.js"});
    return {ctx, room, sends};
}

// ① Healthy rampart: nothing leaves.
{
    const h = makeHarness({rampartHits: 26_000_000, store: {XGHO2: 977}, targets: [["E51S29", 2]]});
    h.ctx.pro.terminalEvacuate(h.room);
    assert.deepEqual(h.sends, [], "a 26M rampart does not trigger an evacuation");
}

// ② Rampart under 5M with hostiles: the most valuable cargo leaves first.
{
    const h = makeHarness({rampartHits: 3_000_000, store: {XGHO2: 977, utrium_bar: 1500, U: 3000},
        targets: [["E51S29", 2], ["E34S29", 6]]});
    h.ctx.pro.terminalEvacuate(h.room);
    assert.equal(h.sends.length, 1, "one send per terminal cooldown");
    assert.deepEqual(h.sends[0], ["XGHO2", 977, "E51S29"],
        "the T3 compound goes first, to the nearest safe room");
}

// ③ No hostiles in the room: nothing threatens the terminal.
{
    const h = makeHarness({rampartHits: 1_000_000, hostiles: 0, store: {XGHO2: 977}, targets: [["E51S29", 2]]});
    h.ctx.pro.terminalEvacuate(h.room);
    assert.deepEqual(h.sends, [], "a quiet room keeps its cargo");
}

// ④ No rampart at all over the terminal.
{
    const h = makeHarness({rampartHits: null, store: {XGHO2: 977}, targets: [["E51S29", 2]]});
    h.ctx.pro.terminalEvacuate(h.room);
    assert.equal(h.sends.length, 1, "an uncovered terminal evacuates immediately");
}

// ⑤ Cooldown / no safe destination / only energy left.
{
    const h = makeHarness({rampartHits: 1_000_000, cooldown: 5, store: {XGHO2: 977}, targets: [["E51S29", 2]]});
    h.ctx.pro.terminalEvacuate(h.room);
    assert.deepEqual(h.sends, [], "a cooling terminal cannot send");

    const none = makeHarness({rampartHits: 1_000_000, store: {XGHO2: 977}, targets: []});
    none.ctx.pro.terminalEvacuate(none.room);
    assert.deepEqual(none.sends, [], "without a safe room the cargo stays");

    const poor = makeHarness({rampartHits: 1_000_000, store: {}, targets: [["E51S29", 2]]});
    poor.room.terminal.store.energy = 15000;
    poor.ctx.pro.terminalEvacuate(poor.room);
    assert.deepEqual(poor.sends, [], "energy under the keep-floor is not evacuated");

    const rich = makeHarness({rampartHits: 1_000_000, store: {}, targets: [["E51S29", 2]]});
    rich.ctx.pro.terminalEvacuate(rich.room);
    assert.deepEqual(rich.sends[0], ["energy", 109500, "E51S29"],
        "surplus energy leaves only after the valuables");
}

// ⑥ A destination under attack or without free capacity is skipped.
{
    const h = makeHarness({rampartHits: 1_000_000, store: {XGHO2: 977},
        targets: [["E51S29", 2, 100000, 3], ["E34S29", 6, 1000, 0]]});
    h.ctx.pro.terminalEvacuate(h.room);
    assert.deepEqual(h.sends, [], "an attacked or full terminal is not a destination");
}

// ⑦ The rule must actually run from the room loop.
{
    const exec = source.slice(source.indexOf("    exec(room) {"), source.indexOf("    balance(room) {"));
    assert.ok(exec.includes("pro.terminalEvacuate(room)"),
        "exec(room) must call the evacuation before the balance work");
}

console.log("terminal-evac.test.cjs: ok");
