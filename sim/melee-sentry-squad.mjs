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
const TOWER_POSITIONS = [[20, 26], [30, 26], [25, 30]];
const SENTRY_POS = [25, 25];
const HOSTILE_POSITIONS = [[25, 24], [25, 23], [25, 22], [25, 21]];
const SAFE_ZONE = {minX: 5, maxX: 45, minY: 25, maxY: 45};
const WALL_ROW = 25;
const WALL_BLOCKED_X = Array.from({length: 50}, (_, x) => x).filter(x => x !== SENTRY_POS[0]);
const TERRAIN_WALL_TILES = [
    ...WALL_BLOCKED_X.map(x => [x, WALL_ROW]),
    ...[SENTRY_POS[0] - 1, SENTRY_POS[0] + 1].flatMap(x =>
        [21, 22, 23, 24].map(y => [x, y])),
];
const TERRAIN_WALL_KEYS = new Set(TERRAIN_WALL_TILES.map(([x, y]) => `${x},${y}`));
const TERRAIN_ROWS = Array.from({length: 50}, (_, y) => Array.from({length: 50}, (_, x) =>
    TERRAIN_WALL_KEYS.has(`${x},${y}`) ? '#' : '.').join(''));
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
    if (record && this.name === "${SENTRY}") record.sentryAttack = {target: desc(target),
        range: Math.max(Math.abs(this.pos.x - target.pos.x), Math.abs(this.pos.y - target.pos.y)), result};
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
    var actions = {directIntentAvailable: typeof intent === "function", hostileMoves: [], hostileAttacks: [],
        hostileHeals: [], sentryAttack: null, towers: []};
    global.__squadActions = actions;

    var live = hostiles.filter(function (c) { return c.hits > 0; });
    // Feed the post down one exterior column. Creep.move submits a native MOVE
    // intent; the fixture ownership toggle only unlocks the normal API method.
    // The explicit y boundary holds even if the private rampart is destroyed.
    for (var m = 0; m < live.length; m++) {
        var marcher = live[m], nextY = marcher.pos.y + 1;
        if (nextY >= ${SENTRY_POS[1]} || room.lookForAt(LOOK_CREEPS, marcher.pos.x, nextY).length) continue;
        var moveWasMine = marcher.my;
        marcher.my = true;
        var moveResult = marcher.move(5);
        marcher.my = moveWasMine;
        if (moveResult === OK) actions.hostileMoves.push({creep: marcher.name,
            from: [marcher.pos.x, marcher.pos.y], to: [marcher.pos.x, nextY], direction: 5, result: moveResult});
    }

    // Main policy: one-tile contact only. The matched control: every live
    // hostile in actual ranged-attack range. Engine events measure ramp damage.
    var hurt = live.filter(function (c) { return c.hits < c.hitsMax; })
        .sort(function (a, b) { return a.hits - b.hits || a.name.localeCompare(b.name); });
    for (var i = 0; i < live.length; i++) {
        var enemy = live[i];
        var targetRange = sentry ? Math.max(Math.abs(enemy.pos.x - sentry.pos.x), Math.abs(enemy.pos.y - sentry.pos.y)) : Infinity;
        var shouldAttack = Memory.__meleeConfig.hostileAttackPolicy === "all-in-range"
            ? targetRange <= 3 : targetRange === 1;
        if (shouldAttack && enemy.getActiveBodyparts(RANGED_ATTACK) > 0 && sentry) {
            var targetId = String(sentry.id);
            if (typeof intent === "function") {
                intent(enemy.id, "rangedAttack", {id: targetId});
                actions.hostileAttacks.push({attacker: enemy.name, target: sentry.name, range: targetRange, mode: "lexical-intent"});
            } else {
                var wasMine = enemy.my;
                enemy.my = true;
                var attackResult = enemy.rangedAttack(sentry);
                enemy.my = wasMine;
                actions.hostileAttacks.push({attacker: enemy.name, target: sentry.name, range: targetRange,
                    mode: "api-toggle", result: attackResult});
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
        eventCodes: {attack: EVENT_ATTACK, heal: EVENT_HEAL},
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

function scenario(name, rampartHits, hostileAttackPolicy) {
    const meleeDefense = {
        enabled: true,
        safeZone: SAFE_ZONE,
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
            __meleeConfig: {hostileAttackPolicy},
            __meleeSamples: [],
        }),
        rooms: [{
            name: ROOM,
            terrain: {kind: 'rows', rows: TERRAIN_ROWS},
            controller: {level: 8, pos: [40, 40], mine: true},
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

function chebyshev(a, b) {
    const bx = Array.isArray(b) ? b[0] : b.x;
    const by = Array.isArray(b) ? b[1] : b.y;
    return Math.max(Math.abs(a.x - bx), Math.abs(a.y - by));
}

function summarize(name, rampartStart, hostileAttackPolicy, report, samples) {
    const first = samples[0];
    const last = samples.at(-1);
    const towerAttack = samples.flatMap(s => s.actions.towers).filter(a => a.action === 'attack');
    const towerHeal = samples.flatMap(s => s.actions.towers).filter(a => a.action === 'heal');
    const healEvents = samples.flatMap(s => s.eventsFromPreviousTick).filter(e => e.event === 6);
    const sentryHealEvents = healEvents.filter(e => e.data?.targetId === first?.sentry?.id);
    const sentryAliveAtHealEvent = samples.some(s => s.sentry?.hits > 0
        && s.eventsFromPreviousTick.some(e => e.event === 6 && e.data?.targetId === first?.sentry?.id));
    const rampartId = first?.rampart?.id || null;
    const rampartDamageEvents = samples.flatMap(s => s.eventsFromPreviousTick
        .filter(e => e.event === s.eventCodes?.attack && e.data?.targetId === rampartId
            && Number.isFinite(e.data?.damage) && e.data.damage > 0)
        .map(e => ({observedAtTick: s.tick, damage: e.data.damage})));
    const rampartDamageTicks = new Map();
    for (const event of rampartDamageEvents)
        rampartDamageTicks.set(event.observedAtTick, (rampartDamageTicks.get(event.observedAtTick) || 0) + event.damage);
    const rampartDamagePerTick = [...rampartDamageTicks]
        .map(([observedAtTick, damage]) => ({observedAtTick, damage}))
        .sort((a, b) => a.observedAtTick - b.observedAtTick);
    const rampartPeak = rampartDamagePerTick.reduce((best, point) => point.damage > best.damage ? point : best,
        {observedAtTick: null, damage: 0});
    const initialRampartId = rampartId;
    const finalRampartHits = last?.rampart?.hits ?? 0;
    const rampartDamageTotal = rampartDamagePerTick.reduce((sum, point) => sum + point.damage, 0);
    const maxSentryAttackRange = samples.flatMap(s => s.actions.sentryAttack ? [s.actions.sentryAttack.range] : [])
        .reduce((max, distance) => Math.max(max, distance), 0);
    const maxAdjacentHostiles = samples.reduce((max, s) => Math.max(max,
        s.enemies.filter(e => chebyshev(e, SENTRY_POS) <= 1).length), 0);
    const maxEnemiesWithinRangedAttack = samples.reduce((max, s) => Math.max(max,
        s.enemies.filter(e => chebyshev(e, SENTRY_POS) <= 3).length), 0);
    const maxConcurrentRangedAttackers = samples.reduce((max, s) => Math.max(max,
        s.actions.hostileAttacks.length), 0);
    const allHostilesOutsideSafetyZone = samples.length > 0 && samples.every(s => s.enemies.every(e =>
        !(e.x >= SAFE_ZONE.minX && e.x <= SAFE_ZONE.maxX && e.y >= SAFE_ZONE.minY && e.y <= SAFE_ZONE.maxY)));
    const noHostileCrossedPostRow = samples.length > 0 && samples.every(s => s.enemies.every(e => e.y < SAFE_ZONE.minY));
    const mode = first?.actions.hostileAttacks[0]?.mode || null;
    return {
        name,
        start: {rampartHits: rampartStart, hostileAttackPolicy, sentryPos: SENTRY_POS, towerPositions: TOWER_POSITIONS,
            hostilePositions: HOSTILE_POSITIONS, safetyZone: SAFE_ZONE,
            terrain: {kind: 'rows', width: 50, height: 50, wallTiles: TERRAIN_WALL_TILES,
                postRowY: WALL_ROW, blockedPostRowX: WALL_BLOCKED_X,
                sideFlankX: [SENTRY_POS[0] - 1, SENTRY_POS[0] + 1], sideFlankY: [21, 22, 23, 24],
                exteriorMaxY: SAFE_ZONE.minY - 1, displayBounds: {minX: 0, maxX: 49, minY: 0, maxY: 49}}},
        engine: {ticks: report.ticks, totalErrors: report.totalErrors, fatalError: report.fatalError, asserts: report.asserts},
        scripting: {hostileAttackPolicy, hostileIntentMode: mode,
            hostileMoveIntents: samples.reduce((n, s) => n + s.actions.hostileMoves.length, 0),
            hostileAttackIntents: samples.reduce((n, s) => n + s.actions.hostileAttacks.length, 0),
            hostileHealIntents: samples.reduce((n, s) => n + s.actions.hostileHeals.length, 0),
            peakSimultaneousRangedAttackers: maxConcurrentRangedAttackers,
            peakOutsideHostilesInActualRange: maxEnemiesWithinRangedAttack},
        outcomes: {
            initialHostiles: first?.enemies.length || 0,
            finalHostiles: last?.enemies.length ?? null,
            finalSentryHits: last?.sentry?.hits ?? null,
            sentryDiedDuringSamples: samples.some(s => s.sentry === null),
            finalRampartHits,
            rampartDestroyedDuringSamples: samples.some(s => s.rampart === null),
            rampartDamage: {originalRampartId: initialRampartId, eventCount: rampartDamageEvents.length,
                totalEventDamage: rampartDamageTotal, totalFractionOfStart: rampartStart ? rampartDamageTotal / rampartStart : null,
                peakDamagePerObservedTick: rampartPeak.damage, peakObservedTick: rampartPeak.observedAtTick,
                peakFractionOfStart: rampartStart ? rampartPeak.damage / rampartStart : null,
                damagePerObservedTick: rampartDamagePerTick, lossFromSampledHits: rampartStart - finalRampartHits},
            allHostilesOutsideSafetyZone, noHostileCrossedPostRow,
            peakAdjacentHostiles: maxAdjacentHostiles,
            maxSentryAttackRange: maxSentryAttackRange || null,
            towerPositionsAllBehindWall: TOWER_POSITIONS.every(([x, y]) => y >= WALL_ROW + 1 && x >= 0 && x <= 49 && y <= 49),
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
        if (!r.outcomes.allHostilesOutsideSafetyZone || !r.outcomes.noHostileCrossedPostRow)
            failures.push(`${r.name}: an active hostile entered the safe-zone side of the post row`);
        if (r.outcomes.peakAdjacentHostiles > 1) failures.push(`${r.name}: more than one hostile contacted the post`);
        if (!r.outcomes.maxSentryAttackRange || r.outcomes.maxSentryAttackRange > 1)
            failures.push(`${r.name}: sentry did not attack exclusively at one-tile range`);
        if (!r.outcomes.towerPositionsAllBehindWall) failures.push(`${r.name}: a tower is not behind the natural wall within viewer bounds`);
        if (!r.outcomes.rampartDamage.eventCount || !r.outcomes.rampartDamage.totalEventDamage)
            failures.push(`${r.name}: no native attack-event damage was recorded on the original rampart`);
    }
    const primary = result.scenarios.find(r => r.name === 'exterior-one-contact');
    if (primary) {
        if (primary.outcomes.rampartDestroyedDuringSamples || primary.outcomes.finalRampartHits <= 0)
            failures.push('exterior-one-contact: rampart did not remain through the sampled battle');
        if (primary.outcomes.sentryDiedDuringSamples || primary.outcomes.finalSentryHits <= 0)
            failures.push('exterior-one-contact: sentry did not remain alive through the sampled battle');
        if (primary.scripting.peakSimultaneousRangedAttackers > 1)
            failures.push('exterior-one-contact: more than the adjacent front hostile fired');
        if (primary.samples?.some(s => s.actions.hostileAttacks.some(a => a.range !== 1)))
            failures.push('exterior-one-contact: a hostile fired without one-tile contact');
    }
    const control = result.scenarios.find(r => r.name === 'exterior-all-ranged-control');
    if (control) {
        if (control.scripting.peakSimultaneousRangedAttackers < 2)
            failures.push('exterior-all-ranged-control: no simultaneous ranged volley was observed');
        for (const sample of control.samples || []) {
            const expected = sample.enemies.filter(e => chebyshev(e, SENTRY_POS) <= 3).map(e => e.name).sort();
            const submitted = sample.actions.hostileAttacks.map(a => a.attacker).sort();
            if (JSON.stringify(expected) !== JSON.stringify(submitted)) {
                failures.push(`exterior-all-ranged-control: not every in-range hostile fired at tick ${sample.tick}`);
                break;
            }
        }
        if (primary && control.outcomes.rampartDamage.totalEventDamage <= primary.outcomes.rampartDamage.totalEventDamage)
            failures.push('exterior-all-ranged-control: matched all-range control did not increase rampart event damage');
    }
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
    for (const [name, rampartHits, hostileAttackPolicy] of [
        ['exterior-one-contact', 200000, 'adjacent-only'],
        ['exterior-all-ranged-control', 200000, 'all-in-range'],
    ]) {
        const sim = scenario(name, rampartHits, hostileAttackPolicy);
        const wire = JSON.stringify(toWireScenario(sim));
        const captured = runBinaryCapture(bin, ['--scenario', '-', '--bundle', bundlePath, '--json-report', '-', '--verbose'], wire);
        if (!captured.stdout.trim()) throw new Error(`${name}: engine emitted no JSON report (status ${captured.status}): ${captured.stderr}`);
        let report;
        try { report = JSON.parse(captured.stdout); }
        catch (error) { throw new Error(`${name}: invalid JSON report: ${error}\n${captured.stdout.slice(0, 1500)}`); }
        scenarios.push(summarize(name, rampartHits, hostileAttackPolicy, report, parseSamples(captured.stderr)));
    }
    const result = {
        schemaVersion: 1,
        engine: {binary: bin, localOnly: true, simulatorNpcAI: false},
        geometry: {displayBounds: {minX: 0, maxX: 49, minY: 0, maxY: 49}, safetyZone: SAFE_ZONE,
            sentryPost: SENTRY_POS, hostileLaneX: SENTRY_POS[0], hostileQueue: HOSTILE_POSITIONS,
            exteriorMaxY: SAFE_ZONE.minY - 1, naturalWallTiles: TERRAIN_WALL_TILES,
            towersBehindWall: TOWER_POSITIONS},
        body: {sentry: {tough: 3, attack: 37, move: 10, boosts: {tough: 'XGHO2', attack: 'XUH2O', move: 'XZHO2'}},
            hostile: {count: 4, tough: 3, rangedAttack: 32, move: 10, heal: 5,
                boosts: {tough: 'XGHO2', rangedAttack: 'XKHO2', move: 'XZHO2', heal: 'XLHO2'}}},
        intentNote: 'Hostiles use native Creep.move (with a local ownership toggle) and native ranged attack intents; Rust movement, combat, tower damage, and events are sampled. No hostile can enter y>=25, even after rampart loss.',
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
