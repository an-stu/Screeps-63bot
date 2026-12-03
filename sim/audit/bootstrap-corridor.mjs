import {binaryInfo} from '../../external/Screeps-Simulation/index.mjs';
import {runBinaryCapture} from '../../external/Screeps-Simulation/runner/binary.mjs';
import {fileURLToPath} from 'node:url';

const bundle = fileURLToPath(new URL('./bootstrap-corridor-fixture.js', import.meta.url));
const binary = binaryInfo();
if (!binary.ok || !binary.path) {
    throw new Error('Screeps-Simulation binary unavailable; run its doctor command first.');
}

const fullMoveBodies = [
    {label: '2W/8C/10M', body: [...Array(2).fill('work'), ...Array(8).fill('carry'), ...Array(10).fill('move')]},
    {label: '4W/8C/12M', body: [...Array(4).fill('work'), ...Array(8).fill('carry'), ...Array(12).fill('move')]},
    {label: '6W/8C/14M', body: [...Array(6).fill('work'), ...Array(8).fill('carry'), ...Array(14).fill('move')]},
    {label: '8W/8C/16M', body: [...Array(8).fill('work'), ...Array(8).fill('carry'), ...Array(16).fill('move')]},
    {label: '4W/12C/16M', body: [...Array(4).fill('work'), ...Array(12).fill('carry'), ...Array(16).fill('move')]},
    {label: '6W/12C/18M', body: [...Array(6).fill('work'), ...Array(12).fill('carry'), ...Array(18).fill('move')]},
    {label: 'current-2W/27C/15M', body: [...Array(2).fill('work'), ...Array(27).fill('carry'), ...Array(15).fill('move')]},
];
const compareHalfMove = process.argv.includes('--half-move');
const tailLength = Number(process.argv.find(a=>a.startsWith('--unpaved-tail='))?.split('=')[1]||0);
if (!Number.isInteger(tailLength)||tailLength<0||tailLength>15) throw new Error('Use --unpaved-tail=0..15');
const storageX = 26+tailLength;
const halfMoveBodies = fullMoveBodies.flatMap(entry=>{
    const work=entry.body.filter(p=>p==='work').length;
    const carry=entry.body.filter(p=>p==='carry').length;
    const move=Math.ceil((work+carry)/2);
    if (work+carry+move===entry.body.length) return [];
    return [{label:`${work}W/${carry}C/${move}M`,body:[...Array(work).fill('work'),...Array(carry).fill('carry'),...Array(move).fill('move')]}];
});
const bodies=compareHalfMove?[...fullMoveBodies,...halfMoveBodies]:fullMoveBodies;

const ROAD_COUNT = 20;
const FIRST_ROAD_X = 6;
const ROAD_Y = 25;
const TICKS = 1500;
const swampXs = new Set([12, 13]);

function terrain(kind) {
    if (kind === 'plain') return {kind: 'flat'};
    const rows = Array.from({length: 50}, () => '.'.repeat(50).split(''));
    for (const x of swampXs) rows[ROAD_Y][x] = '~';
    return {kind: 'rows', rows: rows.map(row => row.join(''))};
}

function bodyCost(body) {
    return body.reduce((sum, part) => sum + ({work: 100, carry: 50, move: 50}[part]), 0);
}

function scenario(name, kind, body) {
    const extensions = [];
    for (const y of [31, 33, 35, 37]) {
        for (let x = 28; x < 48; x += 2) extensions.push({type: 'extension', pos: [x, y], energy: 50});
    }
    return {
        name,
        seed: 63,
        ticks: TICKS,
        alwaysVisible: true,
        memory: JSON.stringify({corridorCase: {body, terrain: kind}}),
        bundle,
        asserts: [{kind: 'noErrors'}],
        rooms: [{
            name: 'W1N1',
            terrain: terrain(kind),
            sources: {positions: [[4, ROAD_Y]]},
            controller: {level: 6, pos: [40, 40]},
            structures: [
                {type: 'spawn', pos: [29, 28], energy: 300},
                ...extensions,
                {type: 'container', pos: [5, ROAD_Y]},
                {type: 'storage', pos: [storageX, ROAD_Y]},
            ],
            creeps: [{
                name: 'miner', pos: [5, ROAD_Y - 1],
                body: [...Array(5).fill('work'), ...Array(2).fill('carry'), 'move'],
            }],
        }],
        corridor: {roadCount: ROAD_COUNT, firstRoadX: FIRST_ROAD_X, y: ROAD_Y},
    };
}

function captureEvents(stderr) {
    const events = [];
    for (const line of stderr.split(/\r?\n/)) {
        const marker = line.indexOf('[corridor]');
        if (marker < 0) continue;
        try {
            events.push(JSON.parse(line.slice(marker + '[corridor]'.length)));
        } catch {
            // Keep engine diagnostics separate from structured fixture milestones.
        }
    }
    return events;
}

function runCase(kind, bodyCase) {
    const sim = scenario(`bootstrap-corridor-${kind}-${bodyCase.label}`, kind, bodyCase.body);
    const process = runBinaryCapture(binary.path,
        ['--scenario', '-', '--bundle', bundle, '--ticks', String(TICKS), '--json-report', '-', '--verbose'],
        JSON.stringify(sim));
    if (process.status !== 0) {
        throw new Error(`Simulation process failed for ${kind}/${bodyCase.label}: ${process.stderr.slice(-2000)}`);
    }
    const report = JSON.parse(process.stdout);
    const events = captureEvents(process.stderr);
    const find = event => events.find(item => item.event === event);
    const sample1000 = events.find(item => item.event === 'sample' && item.elapsedTicks === 1000);
    const result = {
        fixture: 'synthetic isolated Screeps-Simulation corridor; not production bot behavior',
        terrain: kind,
        body: bodyCase.label,
        bodyParts: bodyCase.body.length,
        bodyCost: bodyCost(bodyCase.body),
        reportedSpawnTimeTicks: bodyCase.body.length * 3,
        actualSpawnStartTick: find('spawnStarted')?.tick ?? null,
        actualVehicleReadyTick: find('vehicleReady')?.tick ?? null,
        firstCompletedRoadTick: find('firstCompletedRoad')?.tick ?? null,
        firstUnloadIntentTick: find('firstUnload')?.tick ?? null,
        firstUnloadEffectVisibleTick: find('firstUnload')?.effectVisibleTick ?? null,
        firstUnloadAmount: find('firstUnload')?.amount ?? null,
        firstFullBatchIntentTick: find('firstFullBatch')?.tick ?? null,
        firstFullBatchEffectVisibleTick: find('firstFullBatch')?.effectVisibleTick ?? null,
        fullBatchCapacity: find('firstFullBatch')?.carryCapacity ?? (bodyCase.body.filter(part => part === 'carry').length * 50),
        roadsCompleteTick: find('constructionComplete')?.tick ?? null,
        successor: 'none; same spawned vehicle switches to hauling after all 20 roads are complete',
        netDeliveredBy1000: sample1000?.netDelivered ?? null,
        roadsBuiltAt1000: sample1000?.roadsBuilt ?? null,
        netDeliveredBy1500: report.final?.storage ?? null,
        netAfterSpawnCostBy1000: sample1000 ? sample1000.netDelivered - bodyCost(bodyCase.body) : null,
        netAfterSpawnCostBy1500: report.final?.storage == null ? null : report.final.storage - bodyCost(bodyCase.body),
        engineReportedSpawnCost: report.energy?.spawned ?? null,
        finalRoadCountEvent: [...events].reverse().find(item => item.event === 'roadProgress')?.roadsBuilt ?? null,
        totalErrors: report.totalErrors,
        fatalError: report.fatalError,
        noErrorsAssertPassed: report.asserts?.find(item => item.kind === 'noErrors')?.passed ?? false,
    };
    if (result.totalErrors !== 0 || result.fatalError || !result.noErrorsAssertPassed) {
        throw new Error(`Engine/fixture errors for ${kind}/${bodyCase.label}: ${JSON.stringify(result)}`);
    }
    if (result.engineReportedSpawnCost !== result.bodyCost) {
        throw new Error(`Spawn cost mismatch for ${kind}/${bodyCase.label}: ${JSON.stringify(result)}`);
    }
    if (result.roadsCompleteTick === null) {
        throw new Error(`Corridor did not complete 20 roads within ${TICKS} ticks: ${kind}/${bodyCase.label}`);
    }
    return result;
}

console.log(JSON.stringify({
    engine: 'Screeps-Simulation',
    experiment: 'first WORK+carry corridor vehicle; 20 source-nearest sites; build then haul',
    route: {room: 'W1N1', source: [4, ROAD_Y], sourceContainer: [5, ROAD_Y], roadSites: {xStart: FIRST_ROAD_X, y: ROAD_Y, count: ROAD_COUNT}, homeStorage: [storageX, ROAD_Y], unpavedTail: tailLength},
    terrainCases: {plain: 'all plain', mixedSwamp: `same route with ${swampXs.size} swamp tiles at x=${[...swampXs].join(',')}`},
    bodyCostBasis: {work: 100, carry: 50, move: 50},
    netDeliveryDefinition: 'netDelivered is energy actually stored at home after construction; netAfterSpawnCost additionally subtracts the one vehicle body cost.',
    spawnTimeBasis: '3 ticks per body part, also checked against actual spawn completion event',
    ticks: TICKS,
    results: bodies.flatMap(bodyCase => ['plain', 'mixedSwamp'].map(kind => runCase(kind, bodyCase))),
}, null, 2));
