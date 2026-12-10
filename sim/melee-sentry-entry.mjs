#!/usr/bin/env node
// Native Screeps-Simulation check: same entry volley with/without tower heal.
// Hostile attack intents are explicit; combat, movement, healing, and events
// are resolved by the Rust engine, not emulated in this fixture.

import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {binaryInfo, runBinaryCapture} from '../external/Screeps-Simulation/runner/binary.mjs';
import {toWireScenario} from '../external/Screeps-Simulation/runner/wire.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ROOM = 'W1N1';
const GUARD = 'entry-guard';
const HOSTILES = Array.from({length: 5}, (_, i) => `ranged-${i + 1}`);
const GUARD_START = [25, 26];
const RAMPART_POS = [25, 25];
const HOSTILE_POSITIONS = [[24, 24], [25, 23], [26, 24], [24, 23], [26, 23]];
const TOWER_POSITIONS = [[20, 26], [30, 26], [25, 30]];
const repeat = (type, n, boost) => Array.from({length: n}, () => ({type, boost}));
const GUARD_BODY = [
    ...repeat('tough', 3, 'XGHO2'),
    ...repeat('attack', 37, 'XUH2O'),
    ...repeat('move', 10, 'XZHO2'),
];
const RANGED_BODY = [
    ...repeat('tough', 3, 'XGHO2'),
    ...repeat('ranged_attack', 32, 'XKHO2'),
    ...repeat('move', 10, 'XZHO2'),
    ...repeat('heal', 5, 'XLHO2'),
];

function makeBundle(healTowers) {
    return `(function () {
module.exports.loop = function () {
    var room = Game.rooms[${JSON.stringify(ROOM)}];
    var guard = Game.creeps[${JSON.stringify(GUARD)}];
    var hostiles = room.find(FIND_HOSTILE_CREEPS);
    var rampart = room.find(FIND_STRUCTURES, {filter: function (s) {
        return s.structureType === STRUCTURE_RAMPART;
    }})[0];
    var towers = room.find(FIND_MY_STRUCTURES, {filter: function (s) {
        return s.structureType === STRUCTURE_TOWER;
    }});
    var sample = {
        tick: Game.time,
        guard: guard ? {id: String(guard.id), x: guard.pos.x, y: guard.pos.y,
            hits: guard.hits, hitsMax: guard.hitsMax} : null,
        rampart: rampart ? {id: String(rampart.id), x: rampart.pos.x,
            y: rampart.pos.y, hits: rampart.hits} : null,
        hostileCount: hostiles.length,
        eventsFromPreviousTick: room.getEventLog().map(function (e) {
            return {event: e.event, objectId: String(e.objectId), data: e.data};
        }),
        actions: {guardMove: null, towerHeals: [], hostileAttacks: []},
    };
    if (guard) {
        if (Game.time === 0) sample.actions.guardMove = guard.move(1);
        ${healTowers ? `towers.forEach(function (tower) {
            sample.actions.towerHeals.push({towerId: String(tower.id), result: tower.heal(guard)});
        });` : ''}
        for (var i = 0; i < hostiles.length; i++) {
            var hostile = hostiles[i];
            intent(hostile.id, 'rangedAttack', {id: String(guard.id)});
            sample.actions.hostileAttacks.push(hostile.name);
        }
    }
    console.log('ENTRY_SAMPLE ' + JSON.stringify(sample));
};
})();`;
}

function makeScenario(name) {
    return {
        name,
        seed: 1,
        ticks: 3,
        alwaysVisible: true,
        deterministicRandom: true,
        cpu: {deterministic: true, deterministicStep: 0.01},
        memory: '{}',
        rooms: [{
            name: ROOM,
            terrain: {kind: 'flat'},
            controller: {level: 8, pos: [40, 40], mine: true},
            structures: [
                ...TOWER_POSITIONS.map(pos => ({type: 'tower', pos, energy: 1000})),
                {type: 'rampart', pos: RAMPART_POS, hits: 250000},
            ],
            creeps: [
                {name: GUARD, body: GUARD_BODY, pos: GUARD_START},
                ...HOSTILES.map((name, i) => ({name, body: RANGED_BODY, pos: HOSTILE_POSITIONS[i], enemy: true})),
            ],
        }],
        asserts: [{kind: 'noErrors'}],
    };
}

function parseSamples(stderr) {
    const samples = [];
    for (const line of stderr.split(/\r?\n/)) {
        const match = line.match(/ENTRY_SAMPLE (\{.*\})/);
        if (match) samples.push(JSON.parse(match[1]));
    }
    return samples;
}

function eventsAt(sample, eventCode, targetId) {
    return sample.eventsFromPreviousTick.filter(event => event.event === eventCode
        && event.data?.targetId === targetId);
}

function summarize(name, report, samples) {
    const start = samples.find(s => s.tick === 0);
    const entry = samples.find(s => s.tick === 1);
    const covered = samples.find(s => s.tick === 2);
    const guardId = start?.guard?.id;
    const entryAttacks = entry && guardId ? eventsAt(entry, 1, guardId) : [];
    const entryHeals = entry && guardId ? eventsAt(entry, 6, guardId) : [];
    const coverAttacks = covered?.rampart ? eventsAt(covered, 1, covered.rampart.id) : [];
    return {
        name,
        engine: {ticks: report.ticks, totalErrors: report.totalErrors, fatalError: report.fatalError,
            asserts: report.asserts},
        tick0: start ? {guard: start.guard, rampart: start.rampart, hostileCount: start.hostileCount,
            actions: start.actions} : null,
        entryTick: entry ? {
            targetGuardId: guardId,
            guard: entry.guard,
            attacksOnGuard: entryAttacks.map(e => ({damage: e.data.damage, attackType: e.data.attackType})),
            rawAttackDamage: entryAttacks.reduce((sum, e) => sum + e.data.damage, 0),
            towerHealsOnGuard: entryHeals.map(e => e.data.amount),
            totalTowerHeal: entryHeals.reduce((sum, e) => sum + e.data.amount, 0),
            attacksOnRampart: entry.rampart ? eventsAt(entry, 1, entry.rampart.id).length : 0,
            effectiveDamageFromHitBalance: entry.guard
                ? start.guard.hits + entryHeals.reduce((sum, e) => sum + e.data.amount, 0) - entry.guard.hits
                : null,
        } : null,
        coveredTick: covered ? {
            guard: covered.guard,
            rampart: covered.rampart,
            attacksRedirectedToRampart: coverAttacks.map(e => e.data.damage),
            rawAttackDamage: coverAttacks.reduce((sum, e) => sum + e.data.damage, 0),
            attacksStillTargetingGuard: covered.guard ? eventsAt(covered, 1, covered.guard.id).length : 0,
        } : null,
    };
}

function validate(results) {
    const failures = [];
    const noHeal = results.find(r => r.name === 'no-preheal');
    const healed = results.find(r => r.name === 'three-tower-heal');
    for (const r of results) {
        if (r.engine.totalErrors !== 0 || r.engine.fatalError || r.engine.asserts.some(a => !a.passed))
            failures.push(`${r.name}: simulator reported an engine/bot error`);
        if (r.tick0?.guard?.hits !== 5000 || r.tick0?.hostileCount !== 5)
            failures.push(`${r.name}: expected a full-health 5000-hit guard and five hostiles at tick 0`);
        if (r.tick0?.guard?.x !== GUARD_START[0] || r.tick0?.guard?.y !== GUARD_START[1])
            failures.push(`${r.name}: guard did not start off the rampart`);
        if (r.tick0?.rampart?.x !== RAMPART_POS[0] || r.tick0?.rampart?.y !== RAMPART_POS[1])
            failures.push(`${r.name}: expected the private rampart at the guard's entry tile`);
        if (r.tick0?.actions.hostileAttacks.length !== 5)
            failures.push(`${r.name}: expected five explicit hostile rangedAttack intents on the entry tick`);
    }
    if (!noHeal || noHeal.entryTick?.guard !== null)
        failures.push('no-preheal: guard survived the matched entry volley unexpectedly');
    if (noHeal && (noHeal.entryTick.rawAttackDamage !== 6400
        || noHeal.entryTick.attacksOnGuard.length !== 5 || noHeal.entryTick.totalTowerHeal !== 0))
        failures.push('no-preheal: expected five × 1280 entry attacks and zero tower healing');
    if (noHeal?.entryTick?.attacksOnRampart !== 0)
        failures.push('no-preheal: entry-tick attacks were redirected to the rampart before the guard landed');
    if (!healed || healed.tick0?.actions.towerHeals.length !== 3)
        failures.push('three-tower-heal: expected three native tower.heal intents');
    if (healed && healed.entryTick) {
        if (healed.entryTick.guard?.x !== RAMPART_POS[0] || healed.entryTick.guard?.y !== RAMPART_POS[1])
            failures.push('three-tower-heal: guard did not land on the rampart after the entry volley');
        if (healed.entryTick.guard?.hits !== 500)
            failures.push(`three-tower-heal: expected 500 entry-tick hits, observed ${healed.entryTick.guard?.hits}`);
        if (healed.entryTick.effectiveDamageFromHitBalance !== 5700)
            failures.push(`three-tower-heal: expected 5700 effective damage after XGHO2, observed ${healed.entryTick.effectiveDamageFromHitBalance}`);
        if (healed.entryTick.rawAttackDamage !== 6400 || healed.entryTick.attacksOnGuard.length !== 5)
            failures.push('three-tower-heal: entry-tick engine attack events did not record five × 1280 damage');
        if (healed.entryTick.totalTowerHeal !== 1200 || healed.entryTick.towerHealsOnGuard.length !== 3)
            failures.push('three-tower-heal: entry-tick engine heal events did not record three × 400 healing');
        if (healed.entryTick.attacksOnRampart !== 0)
            failures.push('three-tower-heal: entry-tick attacks were redirected to the rampart before the guard landed');
        if (healed.coveredTick?.guard?.x !== RAMPART_POS[0] || healed.coveredTick?.guard?.y !== RAMPART_POS[1])
            failures.push('three-tower-heal: surviving guard did not remain under rampart cover');
        if (healed.coveredTick?.rawAttackDamage !== 6400 || healed.coveredTick?.attacksRedirectedToRampart.length !== 5)
            failures.push('three-tower-heal: subsequent attacks were not redirected to the rampart');
        if (healed.coveredTick?.attacksStillTargetingGuard !== 0)
            failures.push('three-tower-heal: subsequent attacks still damaged the guard instead of its rampart');
    }
    return failures;
}

const binary = binaryInfo();
if (!binary.ok || !binary.path) throw new Error('Install the Screeps-Simulation binary before running this check');
const tempDir = mkdtempSync(join(tmpdir(), 'screeps-melee-sentry-entry-'));
try {
    const results = [];
    for (const [name, healTowers] of [['no-preheal', false], ['three-tower-heal', true]]) {
        const bundlePath = join(tempDir, `${name}.js`);
        writeFileSync(bundlePath, makeBundle(healTowers));
        const wire = JSON.stringify(toWireScenario(makeScenario(name)));
        const captured = runBinaryCapture(binary.path,
            ['--scenario', '-', '--bundle', bundlePath, '--json-report', '-', '--verbose'], wire);
        if (!captured.stdout.trim())
            throw new Error(`${name}: engine emitted no JSON report (status ${captured.status}): ${captured.stderr}`);
        let report;
        try { report = JSON.parse(captured.stdout); }
        catch (error) { throw new Error(`${name}: invalid JSON report: ${error}\n${captured.stdout.slice(0, 1000)}`); }
        results.push(summarize(name, report, parseSamples(captured.stderr)));
    }
    const failures = validate(results);
    const output = {
        engine: {binary: binary.path, localOnly: true, simulatorNpcAI: false},
        geometry: {guardStart: GUARD_START, rampart: RAMPART_POS, hostiles: HOSTILE_POSITIONS,
            towers: TOWER_POSITIONS, hostileRangeFromStart: HOSTILE_POSITIONS.map(([x, y]) =>
                Math.max(Math.abs(x - GUARD_START[0]), Math.abs(y - GUARD_START[1])))},
        bodies: {guard: {tough: 3, attack: 37, move: 10, boosts: {tough: 'XGHO2', attack: 'XUH2O', move: 'XZHO2'}},
            hostile: {count: 5, tough: 3, rangedAttack: 32, move: 10, heal: 5,
                boosts: {tough: 'XGHO2', rangedAttack: 'XKHO2', move: 'XZHO2', heal: 'XLHO2'}}},
        results,
        validation: {passed: failures.length === 0, failures},
        engineNote: 'The entry-tick hit/heal and following covered volley are native engine events. Hostiles submit explicit intent() rangedAttack actions; no NPC combat AI or damage model is used.',
    };
    process.stdout.write(JSON.stringify(output, null, 2) + '\n');
    if (failures.length) process.exitCode = 1;
} finally {
    rmSync(tempDir, {recursive: true, force: true});
}
