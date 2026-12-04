import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {binaryInfo} from '../../external/Screeps-Simulation/index.mjs';
import {runBinaryCapture} from '../../external/Screeps-Simulation/runner/binary.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const plannerPath = join(root, 'modules/strategy_outerInvaderPlan.js');
const defensePath = join(root, 'modules/strategy_outerInvaderDefense.js');
const fixturePath = fileURLToPath(new URL('./invader-wave-long-fixture.js', import.meta.url));
const TICKS = 6000;
const ROOM = 'W1N1';

const LIGHT_HYBRID = [
    'tough', 'tough',
    ...Array(5).fill('move'),
    'ranged_attack', 'work', 'attack',
];
const LIGHT_RANGED = [
    'tough', 'tough',
    ...Array(5).fill('move'),
    ...Array(3).fill('ranged_attack'),
];
const COURIER_BODY = [...Array(4).fill('carry'), ...Array(4).fill('move')];

function extensionPositions(count) {
    const positions = [];
    for (let y = 29; y <= 38; y++) {
        for (let x = 19; x <= 30; x++) {
            if (x === 25 && y === 30) continue;
            positions.push([x, y]);
        }
    }
    positions.sort((a, b) => Math.abs(a[0] - 25) + Math.abs(a[1] - 30)
        - Math.abs(b[0] - 25) - Math.abs(b[1] - 30));
    if (positions.length < count) throw new Error('Not enough extension positions for the requested capacity');
    return positions.slice(0, count);
}

function terrain(kind) {
    if (kind === 'plain') return {kind: 'flat'};
    const rows = Array.from({length: 50}, () => '.'.repeat(50).split(''));
    // A narrow swamp band between the north entry and the spawn tests real
    // movement/fatigue without changing either combat body or engagement order.
    for (let x = 19; x <= 30; x++) rows[15][x] = '~';
    return {kind: 'rows', rows: rows.map(row => row.join(''))};
}

function buildScenario(testCase) {
    const capacity = testCase.lowCapacity ? 300 : 2300;
    const extensionCount = testCase.lowCapacity ? 0 : 40;
    const structures = [
        {type: 'spawn', pos: [25, 25], energy: 300},
        ...extensionPositions(extensionCount).map(pos => ({type: 'extension', pos, energy: 50})),
    ];
    if (testCase.refill) {
        structures.push({type: 'storage', pos: [25, 40], store: {energy: 12000}});
    }
    const creeps = [];
    if (testCase.refill) {
        creeps.push({
            name: 'audit-energy-courier', pos: [24, 39], body: COURIER_BODY,
            store: {energy: 0},
        });
    }
    if (testCase.seedBodies?.length) {
        for (let i = 0; i < testCase.seedBodies.length; i++) {
            creeps.push({
                name: `audit-seeded-${i + 1}`,
                pos: testCase.seedBodies[i].pos,
                body: testCase.seedBodies[i].body,
                enemy: true,
            });
        }
    }

    return {
        name: testCase.id,
        seed: testCase.seed,
        ticks: TICKS,
        alwaysVisible: true,
        memory: JSON.stringify({
            rooms: {[ROOM]: {}},
            invaderWaveCase: {
                id: testCase.id,
                mode: testCase.mode,
                refill: testCase.refill === true,
            },
        }),
        bundle: fixturePath,
        npcs: testCase.nativeWaves === false ? undefined : {
            invaders: {
                every: 1200,
                first: testCase.nativeFirst ?? 1800,
                lifetime: 1000,
                squad: testCase.nativeSquad ?? 1,
            },
        },
        asserts: [{kind: 'noErrors'}],
        rooms: [{
            name: ROOM,
            terrain: terrain(testCase.terrain || 'plain'),
            sources: {positions: [[5, 5]]},
            controller: {level: testCase.lowCapacity ? 1 : 6, pos: [40, 40]},
            structures,
            creeps,
        }],
    };
}

function captureEvents(stderr) {
    const events = [];
    for (const line of stderr.split(/\r?\n/)) {
        const marker = line.indexOf('[invaderLong]');
        if (marker < 0) continue;
        try {
            events.push(JSON.parse(line.slice(marker + '[invaderLong]'.length)));
        } catch {
            // Keep raw engine diagnostics separate from structured evidence.
        }
    }
    return events;
}

function summarize(testCase, process, report) {
    const events = captureEvents(process.stderr);
    const byEvent = name => events.filter(event => event.event === name);
    return {
        case: testCase.id,
        mode: testCase.mode,
        terrain: testCase.terrain || 'plain',
        ticks: TICKS,
        nativeNpc: testCase.nativeWaves !== false,
        nativeSquad: testCase.nativeWaves === false ? 0 : (testCase.nativeSquad ?? 1),
        initialProfile: testCase.seedBodies?.map(({body}) => {
            const counts = {};
            for (const part of body) counts[part] = (counts[part] || 0) + 1;
            return counts;
        }) || [],
        capacity: testCase.lowCapacity ? 300 : 2300,
        energySupply: testCase.refill === true
            ? 'seeded 12,000-energy storage + one 8-part courier; all spawns still require actual room energy/capacity'
            : 'none beyond initial spawn energy',
        hostileObserved: byEvent('hostileObserved').length,
        nativeNpcWavesObserved: new Set(byEvent('hostileObserved')
            .filter(event => event.source === 'simulator-native-npc').map(event => event.tick)).size,
        nativeNpcInvadersObserved: byEvent('hostileObserved').filter(event => event.source === 'simulator-native-npc').length,
        planDecisions: byEvent('planDecision').map(({tick, plan, kind, bodyParts, bodyCost, capacity, availableEnergy, hostiles}) =>
            ({tick, plan, kind, bodyParts, bodyCost, capacity, availableEnergy, hostiles})),
        spawnStarts: byEvent('spawnStarted').map(({tick, name, bodyParts, bodyCost, expectedReadyTick, spawnEnergy}) =>
            ({tick, name, bodyParts, bodyCost, expectedReadyTick, spawnEnergy})),
        energySamples: byEvent('energySample').filter(event => [0, 1, 20, 60, 1499, 1500, 1801, 1810].includes(event.tick)),
        spawnRejects: byEvent('spawnRejected').map(({tick, name, result, bodyCost, spawnEnergy}) =>
            ({tick, name, result, bodyCost, spawnEnergy})),
        defenderReady: byEvent('defenderReady').map(({tick, name, bodyParts, hits}) => ({tick, name, bodyParts, hits})),
        defenderLosses: byEvent('defenderLost').map(({tick, name}) => ({tick, name})),
        defendersRecycled: byEvent('defenderRecycled').length,
        firstCombatIntents: byEvent('combatIntent').map(({tick, creep, action, target, targetRange, creepHits, targetHits}) =>
            ({tick, creep, action, target, targetRange, creepHits, targetHits})),
        firstMoveIntents: byEvent('firstMoveIntent').map(({tick, creep, target, range}) => ({tick, creep, target, range})),
        defenderTasks: byEvent('defenderTask').map(({tick, name, taskOrderId, operationId, operationResult}) =>
            ({tick, name, taskOrderId, operationId, operationResult})),
        hostileTimeline: byEvent('hostileObserved').map(({tick, name, source, body, ticksToLive}) =>
            ({tick, name, source, body, ticksToLive})),
        operations: byEvent('operationEnded').map(({tick, result, plan, sent, engaged, survivorsAtDecision, lowestHits}) =>
            ({tick, result, plan, sent, engaged, survivorsAtDecision, lowestHits})),
        noErrors: report.asserts?.find(assertion => assertion.kind === 'noErrors')?.passed ?? false,
        totalErrors: report.totalErrors,
        fatalError: report.fatalError || null,
        diagnostics: process.stderr.split(/\r?\n/).filter(line =>
            !line.includes('[invaderLong]') && /error|panic|fatal/i.test(line) && !line.includes('PASS  noErrors')).slice(-8),
    };
}

const cases = [
    {
        id: 'light-hybrid-current-planner-plain', mode: 'planner', terrain: 'plain', seed: 63,
        seedBodies: [{body: LIGHT_HYBRID, pos: [25, 5]}], refill: true,
    },
    {
        id: 'light-hybrid-current-planner-mixed', mode: 'planner', terrain: 'mixed', seed: 64,
        seedBodies: [{body: LIGHT_HYBRID, pos: [25, 5]}], refill: true,
    },
    {
        id: 'light-hybrid-legacy-melee-plain', mode: 'legacy-melee', terrain: 'plain', seed: 65,
        seedBodies: [{body: LIGHT_HYBRID, pos: [25, 5]}], refill: true,
    },
    {
        id: 'light-hybrid-ranged-kiter-plain', mode: 'ranged-kiter', terrain: 'plain', seed: 66,
        seedBodies: [{body: LIGHT_HYBRID, pos: [25, 5]}], refill: true,
    },
    {
        id: 'pure-ranged-current-planner-plain', mode: 'planner', terrain: 'plain', seed: 67,
        seedBodies: [{body: LIGHT_RANGED, pos: [25, 5]}], refill: true,
    },
    {
        id: 'paired-hybrid-current-planner-hold', mode: 'planner', terrain: 'plain', seed: 68,
        seedBodies: [
            {body: LIGHT_HYBRID, pos: [25, 5]},
        {body: LIGHT_HYBRID, pos: [27, 5]},
        ],
        refill: true,
        nativeSquad: 2,
    },
    {
        id: 'paired-hybrid-single-melee-alternative', mode: 'single-melee-vs-pair', terrain: 'plain', seed: 69,
        seedBodies: [
            {body: LIGHT_HYBRID, pos: [25, 5]},
            {body: LIGHT_HYBRID, pos: [27, 5]},
        ],
        refill: true,
        nativeSquad: 2,
    },
    {
        id: 'pure-ranged-no-affordable-body-hold', mode: 'planner', terrain: 'plain', seed: 70,
        seedBodies: [{body: LIGHT_RANGED, pos: [25, 5]}],
        lowCapacity: true,
        refill: false,
        nativeWaves: false,
    },
];

const binary = binaryInfo();
if (!binary.ok || !binary.path) throw new Error('Screeps-Simulation binary unavailable; run its doctor command first.');

const tempDir = mkdtempSync(join(tmpdir(), 'screeps-invader-wave-long-'));
const bundle = join(tempDir, 'invader-wave-long-bundle.js');
const bundleSource = [
    readFileSync(plannerPath, 'utf8'),
    readFileSync(defensePath, 'utf8'),
    readFileSync(fixturePath, 'utf8'),
].join('\n;\n');
writeFileSync(bundle, bundleSource);

try {
    const requestedCase = process.argv.find(argument => argument.startsWith('--case='))?.slice(7);
    const selectedCases = requestedCase ? cases.filter(testCase => testCase.id === requestedCase) : cases;
    if (requestedCase && selectedCases.length === 0) throw new Error(`Unknown case: ${requestedCase}`);
    const results = [];
    for (const testCase of selectedCases) {
        const scenario = buildScenario(testCase);
        const process = runBinaryCapture(binary.path,
            ['--scenario', '-', '--bundle', bundle, '--ticks', String(TICKS), '--json-report', '-', '--verbose'],
            JSON.stringify(scenario));
        if (process.status !== 0) {
            throw new Error(`Simulation failed for ${testCase.id}: ${process.stderr.slice(-2500)}`);
        }
        const report = JSON.parse(process.stdout);
        if (report.totalErrors !== 0 || report.fatalError
            || report.asserts?.find(assertion => assertion.kind === 'noErrors')?.passed !== true) {
            throw new Error(`Engine/fixture errors for ${testCase.id}: ${JSON.stringify(report).slice(0, 1800)}\n${process.stderr.slice(-1800)}`);
        }
        results.push(summarize(testCase, process, report));
    }

    console.log(JSON.stringify({
        engine: 'Screeps-Simulation 0.1.0 local engine; exact production OuterInvaderPlan and OuterInvaderDefense sources prepended to the audit fixture',
        ticksPerCase: TICKS,
        lightTemplates: {
            hybrid: '2 tough + 5 move + 1 ranged_attack + 1 work + 1 attack (project invader-counters.md)',
            pureRanged: '2 tough + 5 move + 3 ranged_attack (project invader-counters.md)',
        },
        nativeNpcModel: 'Screeps-Simulation currently spawns 5 move + 4 attack + 1 ranged_attack, 1000 HP, unboosted; it is not the official Light template. Seeded template cases use the fixture AI, while native waves use simulator AI.',
        refillModel: 'Where enabled, a seeded 8-part courier (4 CARRY + 4 MOVE; 200 capacity) withdraws from a seeded 12,000-energy storage. No source production or courier replacement is modeled.',
        results,
    }, null, 2));
} finally {
    rmSync(tempDir, {recursive: true, force: true});
}
