#!/usr/bin/env node
// Reproducible local battle fixture for the real melee-sentry and tower modules.
// Hostile actions are scripted in the bot loop (never simulator NPC AI); the
// native Screeps-Simulation engine still resolves movement/combat/heal intents.

import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ensureBinary, runBinaryCapture} from '../external/Screeps-Simulation/runner/binary.mjs';
import {toWireScenario} from '../external/Screeps-Simulation/runner/wire.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ROOM = 'W1N1';
const SENTRY = 'fixture-sentry';
const HOSTILES = ['hostile-1', 'hostile-2', 'hostile-3', 'hostile-4'];
const TOWER_POSITIONS = [[20, 25], [30, 25], [25, 30]];
const SENTRY_POS = [25, 25];
const HOSTILE_POSITIONS = [[24, 25], [26, 25], [25, 24], [25, 26]];
const REPEAT = (part, n) => Array(n).fill(part);
const SENTRY_BODY = [
    ...REPEAT({type: 'tough', boost: 'XGHO2'}, 3),
    ...REPEAT({type: 'attack', boost: 'XUH2O'}, 37),
    ...REPEAT({type: 'move', boost: 'XZHO2'}, 10),
];
const HOSTILE_BODY = [
    ...REPEAT({type: 'tough', boost: 'XGHO2'}, 3),
    ...REPEAT({type: 'ranged_attack', boost: 'XKHO2'}, 32),
    ...REPEAT({type: 'move', boost: 'XZHO2'}, 10),
    ...REPEAT({type: 'heal', boost: 'XLHO2'}, 5),
];

function option(name, fallback, max) {
    const prefix = `--${name}=`;
    const arg = process.argv.find(a => a.startsWith(prefix));
    if (!arg) return fallback;
    const value = Number(arg.slice(prefix.length));
    if (!Number.isInteger(value) || value < 1 || value > max)
        throw new Error(`${prefix}<n> must be an integer from 1 to ${max}`);
    return value;
}

const TICKS = option('ticks', 40, 250);
const MAX_SAMPLES = option('samples', 80, 250);
const JSON_PATH = process.argv.find(a => a.startsWith('--json='))?.slice('--json='.length);

function fixtureBundle(meleeSource, towerSource) {
    // The modules are loaded from their actual project source. These small
    // adapters supply only project prototypes/utility functions absent from
    // the stock Screeps API shim; combat/tower intents are not emulated here.
    return `(function () {
var global = globalThis;
Array.prototype.minBy = function (fn) {
    if (!this.length) return undefined;
    var best = this[0], score = fn(best);
    for (var i = 1; i < this.length; i++) { var next = fn(this[i]); if (next < score) { best = this[i]; score = next; } }
    return best;
};
Array.prototype.head = function () { return this[0]; };
Room.prototype.getStructures = function () { return this.find(FIND_STRUCTURES); };
Room.prototype.creeps = function (role, includeSpawning) {
    return this.find(FIND_MY_CREEPS).filter(function (c) {
        return (!role || c.memory && c.memory.role === role)
            && (includeSpawning !== false || !c.spawning);
    });
};
Room.prototype.getHostileCreeps = function () {
    return this.find(FIND_HOSTILE_CREEPS).map(function (c) {
        // CreepSpec exposes the enemy bit but not a username. Present these
        // scripted units as a player only to JS targeting policy (engine side
        // ownership/hostility remains the scenario's enemy flag).
        if (c.owner) c.owner.username = "FixtureEnemy";
        return c;
    });
};
Room.prototype.hashCode = function () { return 0; };
Object.defineProperty(Room.prototype, "tower", { configurable: true, get: function () {
    return this.find(FIND_MY_STRUCTURES).filter(function (s) { return s.structureType === STRUCTURE_TOWER; });
}});
global.taskDispatchThrottle = false;
global.isCpuFeatureEnabled = function () { return true; };
global.StationDefense = {
    checkSafeMode: function () {},
    nukeEvacActive: function () { return false; },
    specialConfig: function () { return null; },
};
// Selection only: native Rust tower intents determine actual engine damage.
global.WarDamageCal = { calTowerDamage: function (range) {
    if (range <= 5) return 600;
    return Math.round(600 - 450 * (Math.min(range, 20) - 5) / 15);
}};

var __defs = {
    "strategy_meleeDefense": function (module, exports, require) {
${meleeSource}
    },
    "station_tower": function (module, exports, require) {
${towerSource}
    },
};
var __cache = {};
function __require(name) {
    if (__cache[name]) return __cache[name].exports;
    var module = {exports: {}}; __cache[name] = module;
    if (!__defs[name]) throw new Error("fixture module not found: " + name);
    __defs[name](module, module.exports, __require);
    return module.exports;
}
__require("strategy_meleeDefense");
__require("station_tower");

function desc(target) {
    if (!target) return null;
    return {id: String(target.id), name: target.name || target.structureType || "object",
        x: target.pos && target.pos.x, y: target.pos && target.pos.y};
}
// Project targeting policy calls this helper to estimate boosted self-/ally-
// healing. Keep it consistent with the simulator's native XLHO2 heal intents.
Creep.prototype.possibleHealDamage = function (targetRange, ranged) {
    if (targetRange > 3) return 0;
    var useRanged = !!ranged || targetRange > 1;
    var total = 0;
    for (var i = 0; i < this.body.length; i++) {
        var part = this.body[i];
        if (part.type !== HEAL || part.hits <= 0) continue;
        var effect = BOOSTS.heal[part.boost] || {};
        total += useRanged ? (effect.rangedHeal || RANGED_HEAL_POWER) : (effect.heal || HEAL_POWER);
    }
    return total;
};
var originalTowerAttack = StructureTower.prototype.attack;
var originalTowerHeal = StructureTower.prototype.heal;
StructureTower.prototype.attack = function (target) {
    var result = originalTowerAttack.call(this, target);
    var record = global.__squadActions;
    if (record) record.towers.push({action: "attack", towerId: String(this.id),
        pos: [this.pos.x, this.pos.y], energyBefore: this.store.energy,
        target: desc(target), result});
    return result;
};
StructureTower.prototype.heal = function (target) {
    var result = originalTowerHeal.call(this, target);
    var record = global.__squadActions;
    if (record) record.towers.push({action: "heal", towerId: String(this.id),
        pos: [this.pos.x, this.pos.y], energyBefore: this.store.energy,
        target: desc(target), result});
    return result;
};
var originalCreepAttack = Creep.prototype.attack;
Creep.prototype.attack = function (target) {
    var result = originalCreepAttack.call(this, target);
    var record = global.__squadActions;
    if (record && this.name === "${SENTRY}") record.sentryAttack = {target: desc(target), result};
    return result;
};

module.exports.loop = function () {
    var room = Game.rooms["${ROOM}"], sentry = Game.creeps["${SENTRY}"];
    if (!room) throw new Error("fixture room not visible");
    var hostiles = room.getHostileCreeps();
    var ramps = room.lookForAt(LOOK_STRUCTURES, ${SENTRY_POS[0]}, ${SENTRY_POS[1]})
        .filter(function (s) { return s.structureType === STRUCTURE_RAMPART; });
    var rampart = ramps[0];
    var towers = room.tower;
    var actions = {directIntentAvailable: typeof intent === "function", hostileAttacks: [],
        hostileHeals: [], sentryAttack: null, towers: []};
    global.__squadActions = actions;

    // Every hostile initially fires at the sentry's tile: the native engine
    // redirects hits to its rampart while one exists. After a breach, one
    // scripted frontliner keeps pressure on the sentry while its three support
    // units heal the weakest hostile as needed. This bounded stress policy lets
    // the actual tower heal-priority branch run without faking incoming damage.
    var live = hostiles.filter(function (c) { return c.hits > 0; });
    var attackBudget = rampart ? live.length : Math.min(Memory.__meleeConfig.postBreachAttackers, live.length);
    var hurt = live.filter(function (c) { return c.hits < c.hitsMax; })
        .sort(function (a, b) { return a.hits - b.hits || a.name.localeCompare(b.name); });
    for (var i = 0; i < live.length; i++) {
        var enemy = live[i];
        if (attackBudget > 0 && enemy.getActiveBodyparts(RANGED_ATTACK) > 0 && sentry) {
            attackBudget--;
            var targetId = String(sentry.id);
            if (typeof intent === "function") {
                intent(enemy.id, "rangedAttack", {id: targetId});
                actions.hostileAttacks.push({attacker: enemy.name, target: sentry.name, mode: "lexical-intent"});
            } else {
                var wasMine = enemy.my;
                enemy.my = true;
                var attackResult = enemy.rangedAttack(sentry);
                enemy.my = wasMine;
                actions.hostileAttacks.push({attacker: enemy.name, target: sentry.name, mode: "api-toggle", result: attackResult});
            }
        }
        if (hurt.length && enemy.getActiveBodyparts(HEAL) > 0) {
            var healTarget = hurt[0];
            var healMode = Math.max(Math.abs(enemy.pos.x - healTarget.pos.x), Math.abs(enemy.pos.y - healTarget.pos.y)) <= 1
                ? "heal" : "rangedHeal";
            if (typeof intent === "function") {
                intent(enemy.id, healMode, {id: String(healTarget.id)});
                actions.hostileHeals.push({healer: enemy.name, target: healTarget.name, mode: healMode, via: "lexical-intent"});
            } else {
                var beforeMine = enemy.my;
                enemy.my = true;
                var healResult = healMode === "heal" ? enemy.heal(healTarget) : enemy.rangedHeal(healTarget);
                enemy.my = beforeMine;
                actions.hostileHeals.push({healer: enemy.name, target: healTarget.name, mode: healMode, via: "api-toggle", result: healResult});
            }
        }
    }

    // Reproduce ManagerCreeps' per-tick injured-room mark, the station_tower
    // input that enables immediate local sentry healing.
    Game._injuredRoomTick = {};
    if (room.find(FIND_MY_CREEPS).some(function (c) { return !c.spawning && c.hits < c.hitsMax; }))
        Game._injuredRoomTick[room.name] = Game.time;

    var sample = {
        tick: Game.time,
        sentry: sentry ? {id: String(sentry.id), name: sentry.name, x: sentry.pos.x, y: sentry.pos.y,
            hits: sentry.hits, hitsMax: sentry.hitsMax} : null,
        rampart: rampart ? {id: String(rampart.id), x: rampart.pos.x, y: rampart.pos.y, hits: rampart.hits} : null,
        towersAtStart: towers.map(function (t) { return {id: String(t.id), x: t.pos.x, y: t.pos.y, energy: t.store.energy}; }),
        enemies: live.map(function (e) { return {name: e.name, x: e.pos.x, y: e.pos.y, hits: e.hits, hitsMax: e.hitsMax}; }),
        eventsFromPreviousTick: room.getEventLog().map(function (e) { return {event: e.event, objectId: String(e.objectId), data: e.data}; }),
        actions: actions,
    };
    global.StationTower.exec(room);
    if (sentry) {
        var task = sentry.memory && (sentry.memory.tasks || []).find(function (t) { return t.taskName === "holdMeleeSentry"; });
        if (task) global.MeleeDefense.hold(sentry, task);
    }
    var trace = Memory.__meleeSamples;
    if (trace.length < ${MAX_SAMPLES}
        && (live.length > 0 || trace.length === 0 || trace[trace.length - 1].enemies.length > 0)) {
        trace.push(sample);
        console.log("MELEE_SAMPLE " + JSON.stringify(sample));
    }
};
})();`;
}

function scenario(name, rampartHits, postBreachAttackers) {
    const meleeDefense = {
        enabled: true,
        safeZone: {minX: 5, maxX: 45, minY: 5, maxY: 45},
        retreat: [25, 28],
        minRampartHits: Math.min(100000, rampartHits),
        sectors: {main: {post: SENTRY_POS, tiles: [SENTRY_POS]}},
    };
    return {
        name,
        seed: 1,
        ticks: TICKS,
        alwaysVisible: true,
        deterministicRandom: true,
        cpu: {deterministic: true, deterministicStep: 0.01},
        memory: JSON.stringify({
            rooms: {[ROOM]: {meleeDefense}},
            creeps: {[SENTRY]: {role: 'meleeSentry', tasks: [{taskName: 'holdMeleeSentry', roomName: ROOM, sector: 'main'}]}},
            __meleeConfig: {postBreachAttackers},
            __meleeSamples: [],
        }),
        rooms: [{
            name: ROOM,
            terrain: {kind: 'flat'},
            controller: {level: 8, pos: [25, 20], mine: true},
            structures: [
                ...TOWER_POSITIONS.map(pos => ({type: 'tower', pos, energy: 1000})),
                {type: 'rampart', pos: SENTRY_POS, hits: rampartHits},
            ],
            creeps: [
                {name: SENTRY, body: SENTRY_BODY, pos: SENTRY_POS},
                ...HOSTILES.map((hostile, i) => ({name: hostile, body: HOSTILE_BODY, pos: HOSTILE_POSITIONS[i], enemy: true})),
            ],
        }],
        asserts: [{kind: 'noErrors'}],
    };
}

function parseSamples(stderr) {
    const samples = [];
    for (const line of stderr.split(/\r?\n/)) {
        const match = line.match(/MELEE_SAMPLE (\{.*\})/);
        if (!match) continue;
        try { samples.push(JSON.parse(match[1])); }
        catch (error) { throw new Error(`cannot parse sample from ${line}: ${error}`); }
    }
    return samples;
}

function summarize(name, rampartStart, postBreachAttackers, report, samples) {
    const first = samples[0];
    const last = samples.at(-1);
    const towerAttack = samples.flatMap(s => s.actions.towers).filter(a => a.action === 'attack');
    const towerHeal = samples.flatMap(s => s.actions.towers).filter(a => a.action === 'heal');
    const healEvents = samples.flatMap(s => s.eventsFromPreviousTick).filter(e => e.event === 6);
    const sentryHealEvents = healEvents.filter(e => e.data?.targetId === first?.sentry?.id);
    const sentryAliveAtHealEvent = samples.some(s => s.sentry?.hits > 0
        && s.eventsFromPreviousTick.some(e => e.event === 6 && e.data?.targetId === first?.sentry?.id));
    const allRampartSamples = samples.filter(s => s.rampart !== null);
    const mode = first?.actions.hostileAttacks[0]?.mode || null;
    return {
        name,
        start: {rampartHits: rampartStart, postBreachAttackers, sentryPos: SENTRY_POS, towerPositions: TOWER_POSITIONS, hostilePositions: HOSTILE_POSITIONS},
        engine: {ticks: report.ticks, totalErrors: report.totalErrors, fatalError: report.fatalError, asserts: report.asserts},
        scripting: {hostileIntentMode: mode,
            hostileAttackIntents: samples.reduce((n, s) => n + s.actions.hostileAttacks.length, 0),
            hostileHealIntents: samples.reduce((n, s) => n + s.actions.hostileHeals.length, 0)},
        outcomes: {
            initialHostiles: first?.enemies.length || 0,
            finalHostiles: last?.enemies.length ?? null,
            finalSentryHits: last?.sentry?.hits ?? null,
            sentryDiedDuringSamples: samples.some(s => s.sentry === null),
            finalRampartHits: last?.rampart?.hits ?? 0,
            rampartDestroyedDuringSamples: allRampartSamples.length < samples.length,
            towerAttackActions: towerAttack.length,
            towerHealActions: towerHeal.length,
            towerHealTargetedSentry: towerHeal.some(a => a.target?.name === SENTRY),
            engineHealEvents: healEvents.length,
            engineHealEventsOnSentry: sentryHealEvents.length,
            sentryAliveAtHealEvent,
        },
        samples,
    };
}

function validate(result) {
    const failures = [];
    for (const r of result.scenarios) {
        if (r.engine.totalErrors !== 0 || r.engine.fatalError || r.engine.asserts.some(a => !a.passed))
            failures.push(`${r.name}: simulator reported an engine/bot error`);
        if (r.outcomes.initialHostiles !== 4) failures.push(`${r.name}: expected four initial scripted hostiles`);
        if (!r.scripting.hostileIntentMode) failures.push(`${r.name}: no hostile intent path was exercised`);
        if (!r.outcomes.towerAttackActions) failures.push(`${r.name}: no actual tower attack intent was submitted`);
    }
    const covered = result.scenarios.find(r => r.name === 'covered');
    if (covered && (covered.outcomes.rampartDestroyedDuringSamples || covered.outcomes.finalRampartHits <= 0))
        failures.push('covered: rampart did not remain through the sampled battle');
    const wounded = result.scenarios.find(r => r.name === 'wounded-heal-priority');
    if (wounded && (!wounded.outcomes.towerHealTargetedSentry || !wounded.outcomes.engineHealEventsOnSentry
        || !wounded.outcomes.sentryAliveAtHealEvent))
        failures.push('wounded-heal-priority: no engine-confirmed heal while the sentry remained alive was observed');
    const fullFocus = result.scenarios.find(r => r.name === 'breached-full-focus');
    if (fullFocus && !fullFocus.outcomes.sentryDiedDuringSamples)
        failures.push('breached-full-focus: expected the sentry to die under the scripted full-focus post-breach volley');
    return failures;
}

const tempDir = mkdtempSync(join(tmpdir(), 'screeps-melee-squad-'));
try {
    const meleeSource = readFileSync(join(ROOT, 'modules', 'strategy_meleeDefense.js'), 'utf8');
    const towerSource = readFileSync(join(ROOT, 'modules', 'station_tower.js'), 'utf8');
    const bundlePath = join(tempDir, 'melee-sentry-squad-bot.js');
    writeFileSync(bundlePath, fixtureBundle(meleeSource, towerSource));
    const bin = ensureBinary();
    const scenarios = [];
    for (const [name, rampartHits, postBreachAttackers] of [
        ['covered', 200000, 4],
        ['wounded-heal-priority', 5000, 1],
        ['breached-full-focus', 5000, 4],
    ]) {
        const sim = scenario(name, rampartHits, postBreachAttackers);
        const wire = JSON.stringify(toWireScenario(sim));
        const captured = runBinaryCapture(bin, ['--scenario', '-', '--bundle', bundlePath, '--json-report', '-', '--verbose'], wire);
        if (!captured.stdout.trim()) throw new Error(`${name}: engine emitted no JSON report (status ${captured.status}): ${captured.stderr}`);
        let report;
        try { report = JSON.parse(captured.stdout); }
        catch (error) { throw new Error(`${name}: invalid JSON report: ${error}\n${captured.stdout.slice(0, 1500)}`); }
        scenarios.push(summarize(name, rampartHits, postBreachAttackers, report, parseSamples(captured.stderr)));
    }
    const result = {
        schemaVersion: 1,
        engine: {binary: bin, localOnly: true, simulatorNpcAI: false},
        body: {sentry: {tough: 3, attack: 37, move: 10, boosts: {tough: 'XGHO2', attack: 'XUH2O', move: 'XZHO2'}},
            hostile: {count: 4, tough: 3, rangedAttack: 32, move: 10, heal: 5,
                boosts: {tough: 'XGHO2', rangedAttack: 'XKHO2', move: 'XZHO2', heal: 'XLHO2'}}},
        intentNote: 'Hostile intents are submitted in the local bot fixture via the native global lexical intent() helper when available; native Rust engine resolution and events are sampled.',
        scenarios,
    };
    const failures = validate(result);
    result.validation = {passed: failures.length === 0, failures};
    const output = JSON.stringify(result, null, 2) + '\n';
    if (JSON_PATH) writeFileSync(JSON_PATH, output);
    else process.stdout.write(output);
    if (failures.length) process.exitCode = 1;
} finally {
    rmSync(tempDir, {recursive: true, force: true});
}
