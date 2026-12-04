// Reproducible long-horizon hauling matrix on Screeps-Simulation 0.1.0.
// All carriers are spawned by the simulator. Run with --smoke for one 6000-tick case.
import { binaryInfo } from '../../external/Screeps-Simulation/index.mjs';
import { runBinaryCapture } from '../../external/Screeps-Simulation/runner/binary.mjs';
import { fileURLToPath } from 'node:url';

const TICKS = 6000;
const HOME_X = 4;
const HOME_SERVICE_X = HOME_X + 1;
const REMOTE_X = { short: 15, long: 40 };
const HOME_ENERGY_PREFILL = 100000;
const START_SPAWN_ENERGY = 300;
const START_EXTENSION_COUNT = 40;
const START_ROOM_ENERGY = 3 * START_SPAWN_ENERGY + START_EXTENSION_COUNT * 50;
const REMOTE_BUFFER_PREFILL = 300000;
const BOUNDARY_CARRY_PARTS = 28;
const BOUNDARY_ENERGY = BOUNDARY_CARRY_PARTS * 50;
const bundle = fileURLToPath(new URL('./outer-fleet-long-fixture.js', import.meta.url));
const binary = binaryInfo();
if (!binary.ok || !binary.path) throw new Error('Screeps-Simulation binary unavailable; run its doctor command first.');
if (!String(binary.source || '').includes('0.1.0')) {
    throw new Error(`Expected Screeps-Simulation 0.1.0, found ${binary.source || binary.path}`);
}

const body = (carry, move) => [...Array(carry).fill('carry'), ...Array(move).fill('move')];
const bodyCost = b => b.reduce((sum, part) => sum + ({ carry: 50, move: 50 }[part] || 0), 0);
const describeSlot = (label, b) => ({
    label,
    body: b,
    parts: b.length,
    carry: b.filter(part => part === 'carry').length,
    move: b.filter(part => part === 'move').length,
    movePerCarry: b.filter(part => part === 'move').length / b.filter(part => part === 'carry').length,
    capacity: b.filter(part => part === 'carry').length * 50,
    cost: bodyCost(b),
    spawnTicks: b.length * 3,
});

const fleetDefs = {
    large: {
        label: 'one 30C/15M (RCL6 pure-haul boundary)',
        moveCase: 'current-half-move',
        slots: [describeSlot('large', body(30, 15))],
    },
    split: {
        label: 'two 15C/8M (same 30C total; +1 MOVE/+1 part)',
        moveCase: 'current-half-move',
        slots: [describeSlot('split-0', body(15, 8)), describeSlot('split-1', body(15, 8))],
    },
    largeMoreMove: {
        label: 'one 25C/20M (same 45 parts; higher MOVE, lower capacity)',
        moveCase: 'higher-move-for-broken-road',
        slots: [describeSlot('large', body(25, 20))],
    },
    splitMoreMove: {
        label: 'two 13C/10M (same 46 total parts; higher MOVE, lower capacity)',
        moveCase: 'higher-move-for-broken-road',
        slots: [describeSlot('split-0', body(13, 10)), describeSlot('split-1', body(13, 10))],
    },
};

const matrix = [];
for (const terrain of ['road', 'plain', 'mixedBroken']) {
    for (const fleet of ['large', 'split']) matrix.push({ distance: 'short', rate: 5, terrain, fleet });
}
for (const distance of ['short', 'long']) {
    for (const terrain of ['road', 'plain', 'mixedBroken']) {
        for (const fleet of ['large', 'split']) matrix.push({ distance, rate: 10, terrain, fleet });
    }
}
for (const terrain of ['road', 'plain', 'mixedBroken']) {
    for (const fleet of ['large', 'split']) matrix.push({ distance: 'long', rate: 13.3333333333, terrain, fleet });
}
// Isolate the movement-ratio tradeoff on the most relevant long, broken-road route.
for (const rate of [10, 13.3333333333]) {
    matrix.push({ distance: 'long', rate, terrain: 'mixedBroken', fleet: 'largeMoreMove' });
    matrix.push({ distance: 'long', rate, terrain: 'mixedBroken', fleet: 'splitMoreMove' });
}

function rateKey(rate) {
    return rate < 6 ? '5' : rate < 12 ? '10' : '13.33';
}

function makeTerrain(kind, remoteX) {
    const rows = Array.from({ length: 50 }, () => Array(50).fill('.'));
    // Enclose the measured straight corridor so PathFinder cannot route around a broken tile.
    for (let x = HOME_SERVICE_X + 1; x <= remoteX - 2; x += 1) {
        rows[24][x] = '#';
        rows[26][x] = '#';
    }
    const routeXs = [];
    for (let x = HOME_SERVICE_X; x < remoteX; x += 1) routeXs.push(x);
    const roads = [];
    const gaps = [];
    if (kind === 'road') roads.push(...routeXs);
    if (kind === 'mixedBroken') {
        routeXs.forEach((x, index) => {
            if ((index + 1) % 4 === 0) gaps.push(x);
            else roads.push(x);
        });
        const swampIndex = Math.min(routeXs.length - 1, Math.floor(routeXs.length * 0.62));
        const swampX = gaps.find(x => routeXs.indexOf(x) >= swampIndex) ?? gaps.at(-1);
        if (swampX !== undefined) rows[25][swampX] = '~';
    }
    return {
        terrain: { kind: 'rows', rows: rows.map(row => row.join('')) },
        roads,
        gaps,
        routeTiles: routeXs.length,
        swampTiles: rows[25].filter(tile => tile === '~').length,
    };
}

function makeScenario(testCase) {
    const remoteX = REMOTE_X[testCase.distance];
    const route = makeTerrain(testCase.terrain, remoteX);
    const fleet = fleetDefs[testCase.fleet];
    for (const slot of fleet.slots) {
        if (slot.parts > 50 || slot.capacity > 2500) throw new Error(`Invalid body in ${testCase.fleet}: ${slot.label}`);
    }
    const fleetCost = fleet.slots.reduce((sum, slot) => sum + slot.cost, 0);
    if (fleetCost > START_ROOM_ENERGY) throw new Error(`Initial room energy cannot afford ${testCase.fleet}: ${fleetCost} > ${START_ROOM_ENERGY}`);

    const extensions = [];
    for (let i = 0; i < START_EXTENSION_COUNT; i += 1) {
        const x = 10 + (i % 10) * 2;
        const y = 16 + Math.floor(i / 10) * 2;
        extensions.push({ type: 'extension', pos: [x, y], energy: 50 });
    }
    const roads = route.roads.map(x => ({ type: 'road', pos: [x, 25] }));
    const structures = [
        { type: 'spawn', pos: [4, 22], energy: START_SPAWN_ENERGY },
        { type: 'spawn', pos: [7, 22], energy: START_SPAWN_ENERGY },
        { type: 'spawn', pos: [4, 20], energy: START_SPAWN_ENERGY },
        ...extensions,
        { type: 'storage', pos: [HOME_X, 25], store: { energy: HOME_ENERGY_PREFILL } },
        { type: 'terminal', pos: [remoteX, 25], store: { energy: REMOTE_BUFFER_PREFILL } },
        ...roads,
    ];
    const creeps = [
        { name: 'spawn-refiller-0', pos: [5, 24], body: body(10, 10) },
    ];
    const spec = {
        ticks: TICKS,
        nominalRate: testCase.rate,
        rateLabel: rateKey(testCase.rate),
        terrain: testCase.terrain,
        distanceLabel: testCase.distance,
        routeDistance: remoteX - 1 - HOME_SERVICE_X,
        remoteX,
        fleet: fleet.label,
        fleetMode: testCase.fleet,
        moveCase: fleet.moveCase,
        slots: fleet.slots.map(slot => ({ label: slot.label, body: slot.body, parts: slot.parts, carry: slot.carry, move: slot.move, capacity: slot.capacity, cost: slot.cost, spawnTicks: slot.spawnTicks })),
        boundaryEnergy: BOUNDARY_ENERGY,
    };
    return {
        name: `outer-fleet-long-${testCase.distance}-${rateKey(testCase.rate)}-${testCase.terrain}-${testCase.fleet}`,
        seed: 63,
        ticks: TICKS,
        alwaysVisible: true,
        bundle,
        memory: JSON.stringify({ outerFleetCase: spec }),
        rooms: [{
            name: 'W1N1',
            terrain: route.terrain,
            sources: { positions: [[45, 10]] },
            controller: { level: 8, pos: [45, 45] },
            structures,
            creeps,
        }],
        asserts: [{ kind: 'noErrors' }],
    };
}

function parseEvents(stderr) {
    const events = [];
    for (const line of stderr.split(/\r?\n/)) {
        const marker = line.indexOf('[fleet-long]');
        if (marker < 0) continue;
        try { events.push(JSON.parse(line.slice(marker + '[fleet-long]'.length))); }
        catch { /* ignore non-JSON diagnostic fragments */ }
    }
    return events;
}

function summarize(testCase, sim, process) {
    if (process.status !== 0) throw new Error(`${sim.name} failed: ${process.stderr.slice(-2500)}`);
    const report = JSON.parse(process.stdout);
    const events = parseEvents(process.stderr);
    const summary = events.find(event => event.event === 'summary');
    if (!summary) throw new Error(`${sim.name} did not emit a final audit summary: ${process.stderr.slice(-2500)}`);
    if (report.ticks !== TICKS || report.totalErrors !== 0 || report.fatalError) {
        throw new Error(`Engine validation failed for ${sim.name}: ${JSON.stringify({ ticks: report.ticks, totalErrors: report.totalErrors, fatalError: report.fatalError })}`);
    }
    if (report.energy.spawned !== summary.spawn.totalEnergyExpected) {
        throw new Error(`Spawn cost mismatch for ${sim.name}: report=${report.energy.spawned}, intents=${summary.spawn.totalEnergyExpected}`);
    }
    if (summary.home.balanceError !== 0 || summary.source.balanceError !== 0
        || summary.home.reconciliationMismatches.length > 0
        || summary.source.reconciliationMismatches.length > 0) {
        throw new Error(`Energy-store reconciliation failed for ${sim.name}: ${JSON.stringify({ home: summary.home, source: summary.source })}`);
    }
    const spawnedBySlot = Object.fromEntries(summary.spawn.slotReadyCounts.map(item => [item.slot, item.count]));
    if (Object.values(spawnedBySlot).some(count => count < 3)) {
        throw new Error(`Expected multiple actual generations in ${sim.name}: ${JSON.stringify({ spawnedBySlot, spawn: summary.spawn, home: summary.home, creeps: report.creeps })}`);
    }
    const badSpawnDurations = [...summary.spawn.records, ...summary.spawn.supportRecords]
        .filter(record => record.readyTick !== null && record.observedSpawnTicks !== record.expectedSpawnTicks);
    if (badSpawnDurations.length) throw new Error(`Spawn-time mismatch in ${sim.name}: ${JSON.stringify(badSpawnDurations)}`);
    const engineFinalStorage = report.final?.storage ?? null;
    const storageSummaryMatches = engineFinalStorage === summary.home.storageEnergy;
    if (!storageSummaryMatches) throw new Error(`Final storage mismatch in ${sim.name}: engine=${engineFinalStorage}, fixture=${summary.home.storageEnergy}`);

    const fleet = fleetDefs[testCase.fleet];
    const routeInfo = makeTerrain(testCase.terrain, REMOTE_X[testCase.distance]);
    const spawnEvents = events.filter(event => event.event === 'spawnStarted' || event.event === 'spawnReady');
    const result = {
        case: sim.name,
        nominalSourceInputEnergyPerTick: testCase.rate,
        actualConfirmedSourceInput: summary.source.confirmedWithdrawals,
        actualConfirmedSourceInputPerTick: summary.source.confirmedWithdrawals / TICKS,
        nominalSupplyBudget: summary.source.nominalBudget,
        unspentSupplyBudget: summary.source.creditEnergy,
        sourceTransferReconciliationMismatches: summary.source.reconciliationMismatches,
        sourceBufferEnergyAtEnd: summary.source.bufferEnergy,
        sourceTerminalInitialEnergy: REMOTE_BUFFER_PREFILL,
        inputModel: 'Controlled energy/t quota (token bucket) limits actual withdraw intents from a prefilled remote terminal. This is a clearly labeled supply-rate equivalent, not natural source regeneration or an outer-mining setup.',
        distance: { label: testCase.distance, serviceToServiceTiles: REMOTE_X[testCase.distance] - 1 - HOME_SERVICE_X },
        terrain: {
            label: testCase.terrain,
            routeTiles: routeInfo.routeTiles,
            pavedTiles: routeInfo.roads.length,
            unpavedTiles: routeInfo.gaps.length + (testCase.terrain === 'plain' ? routeInfo.routeTiles : 0),
            mixedSwampTiles: routeInfo.swampTiles,
            pavedFraction: routeInfo.roads.length / routeInfo.routeTiles,
        },
        fleet: {
            label: fleet.label,
            moveCase: fleet.moveCase,
            slots: fleet.slots.map(({ label, parts, carry, move, movePerCarry, capacity, cost, spawnTicks }) => ({ label, parts, carry, move, movePerCarry, capacity, cost, spawnTicks })),
            totalCarryCapacity: fleet.slots.reduce((sum, slot) => sum + slot.capacity, 0),
            totalBodyParts: fleet.slots.reduce((sum, slot) => sum + slot.parts, 0),
            totalBodyCost: fleet.slots.reduce((sum, slot) => sum + slot.cost, 0),
            perTransferBoundaryEnergy: BOUNDARY_ENERGY,
            boundaryCarryParts: BOUNDARY_CARRY_PARTS,
        },
        startupPrefill: {
            activeHaulersAtTick0: 0,
            sourceTerminalEnergy: REMOTE_BUFFER_PREFILL,
            homeStorageEnergy: HOME_ENERGY_PREFILL,
            spawnAndExtensionEnergy: START_ROOM_ENERGY,
            roomEnergyCapacity: START_ROOM_ENERGY,
            firstSpawnBodyAffordableFromInitialRoomEnergy: fleet.slots.reduce((sum, slot) => sum + slot.cost, 0) <= START_ROOM_ENERGY,
            preplacedSupport: 'One 10C/10M spawn-refiller starts at natural TTL; its successors are actually spawned by the third fixture spawn. Support spawning is separated from the hauling-fleet cost.',
        },
        delivery: {
            confirmedGrossEnergy: summary.delivery.confirmed,
            confirmedDeliveries: summary.delivery.count,
            firstDeliveryTick: summary.delivery.firstTick,
            firstDeliveryEnergy: summary.delivery.firstAmount,
            windows: summary.delivery.windows,
            throughputEnergyPerTick: Object.fromEntries(Object.entries(summary.delivery.windows).map(([key, amount]) => [key, amount / 1500])),
            lastEngineStorageEnergy: engineFinalStorage,
            initialHomeStorageEnergy: HOME_ENERGY_PREFILL,
            refillEnergyWithdrawnFromHome: summary.home.confirmedRefillWithdrawals,
            homeBalanceError: summary.home.balanceError,
            sourceBufferBalanceError: summary.source.balanceError,
            homeReconciliationMismatches: summary.home.reconciliationMismatches,
            sourcePickupsConfirmed: summary.source.confirmedWithdrawals,
            trips: summary.trips,
            boundaryBatchesOf1400Energy: summary.delivery.boundaryBatches,
            boundaryBatchIntervalsTicks: summary.delivery.boundaryBatchIntervals,
        },
        spawn: {
            actualEnergyCost: report.energy.spawned,
            fleetSpawnEnergyCost: summary.spawn.fleetEnergyExpected,
            supportSpawnEnergyCost: summary.spawn.supportEnergyExpected,
            actualStarts: summary.spawn.starts,
            readyByFleetSlot: summary.spawn.slotReadyCounts,
            actualBusyTicksSum: summary.spawn.busyTicks,
            expectedBodyTicksForStartedCreeps: summary.spawn.expectedTicks,
            insufficientEnergyRetryTicks: summary.spawn.energyWaitTicks,
            spawnUnavailableRetryTicks: summary.spawn.busyWaitTicks,
            generations: summary.spawn.records,
            supportGenerations: summary.spawn.supportRecords,
            supportBusyTicksSum: summary.spawn.supportBusyTicks,
            supportEnergyRetryTicks: summary.spawn.supportEnergyWaitTicks,
            supportSpawnUnavailableTicks: summary.spawn.supportBusyWaitTicks,
            supportLiveAtEnd: summary.spawn.supportLiveCount,
            engineProducedCreeps: report.creeps.produced,
            engineLostCreeps: report.creeps.lost,
        },
        netDeliveryAfterActualFleetSpawnCost: summary.delivery.confirmed - summary.spawn.fleetEnergyExpected,
        netDeliveryAfterAllActualSpawnCosts: summary.delivery.confirmed - report.energy.spawned,
        actualHarvestedEnergy: report.energy.harvested,
        ticksPerSecond: report.ticksPerSecond,
        noErrorsAssertPassed: report.asserts?.find(item => item.kind === 'noErrors')?.passed ?? false,
        spawnEventCount: spawnEvents.length,
    };
    return result;
}

function chooseCases() {
    if (process.argv.includes('--smoke')) return [matrix[0]];
    if (process.argv.includes('--core')) {
        const wanted = [
            ['short', 5, 'mixedBroken', 'large'],
            ['short', 5, 'mixedBroken', 'split'],
            ['long', 10, 'mixedBroken', 'large'],
            ['long', 10, 'mixedBroken', 'split'],
            ['long', 13.3333333333, 'mixedBroken', 'large'],
            ['long', 13.3333333333, 'mixedBroken', 'largeMoreMove'],
        ];
        return wanted.map(([distance, rate, terrain, fleet]) => matrix.find(item => item.distance === distance && item.rate === rate && item.terrain === terrain && item.fleet === fleet));
    }
    return matrix;
}

const selected = chooseCases();
const results = [];
for (let index = 0; index < selected.length; index += 1) {
    const testCase = selected[index];
    const sim = makeScenario(testCase);
    console.error(`[outer-fleet-long] ${index + 1}/${selected.length} ${sim.name} (${TICKS} ticks)`);
    const process = runBinaryCapture(binary.path,
        ['--scenario', '-', '--bundle', bundle, '--ticks', String(TICKS), '--json-report', '-', '--verbose'],
        JSON.stringify(sim));
    results.push(summarize(testCase, sim, process));
}

function compactResult(result) {
    return {
        case: result.case,
        nominalEnergyPerTick: result.nominalSourceInputEnergyPerTick,
        confirmedEnergyRatePerTick: result.actualConfirmedSourceInputPerTick,
        unspentSupplyBudget: result.unspentSupplyBudget,
        distance: result.distance,
        terrain: result.terrain,
        fleet: result.fleet,
        confirmedGrossDelivery: result.delivery.confirmedGrossEnergy,
        firstDeliveryTick: result.delivery.firstDeliveryTick,
        firstDeliveryEnergy: result.delivery.firstDeliveryEnergy,
        deliveries: result.delivery.confirmedDeliveries,
        windowDeliveryEnergy: result.delivery.windows,
        windowThroughputPerTick: result.delivery.throughputEnergyPerTick,
        refillWithdrawnFromHome: result.delivery.refillEnergyWithdrawnFromHome,
        homeBalanceError: result.delivery.homeBalanceError,
        sourceBufferBalanceError: result.delivery.sourceBufferBalanceError,
        homeReconciliationMismatchCount: result.delivery.homeReconciliationMismatches.length,
        tripPeriods: result.delivery.trips,
        boundary1400Batches: result.delivery.boundaryBatchesOf1400Energy,
        boundaryBatchIntervalsTicks: result.delivery.boundaryBatchIntervalsTicks,
        fleetSpawnEnergyCost: result.spawn.fleetSpawnEnergyCost,
        supportSpawnEnergyCost: result.spawn.supportSpawnEnergyCost,
        fleetSpawnStarts: result.spawn.actualStarts,
        fleetGenerationsReadyBySlot: result.spawn.readyByFleetSlot,
        fleetSpawnBusyTicks: result.spawn.actualBusyTicksSum,
        fleetExpectedTicksForStartedCreeps: result.spawn.expectedBodyTicksForStartedCreeps,
        supportGenerations: result.spawn.supportGenerations.length,
        supportSpawnBusyTicks: result.spawn.supportBusyTicksSum,
        spawnEnergyRetryTicks: result.spawn.insufficientEnergyRetryTicks,
        netAfterFleetSpawnCost: result.netDeliveryAfterActualFleetSpawnCost,
        netAfterAllSpawnCosts: result.netDeliveryAfterAllActualSpawnCosts,
        sourceReconciliationMismatchCount: result.sourceTransferReconciliationMismatches.length,
        noErrors: result.noErrorsAssertPassed,
        ticksPerSecond: result.ticksPerSecond,
    };
}

console.log(JSON.stringify({
    engine: 'Screeps-Simulation 0.1.0',
    binarySource: binary.source,
    ticksPerCase: TICKS,
    caseCount: results.length,
    experiment: 'Long-horizon actual-spawn large-versus-split hauling with controlled source supply and an enclosed straight corridor.',
    supplyRates: {
        '5': '5 energy/t remote-withdrawal quota; 5-energy tokens accumulate each active tick.',
        '10': '10 energy/t remote-withdrawal quota; 10-energy tokens accumulate each active tick.',
        '13.33': '40/3 energy/t remote-withdrawal quota; fractional credits accumulate and withdrawals use whole energy.',
    },
    caveats: [
        'The remote endpoint uses a synthetic 300000-capacity terminal prefilled with 300000 energy; a token bucket enforces the configured 5/10/13.333 energy/t equivalent on actual withdrawals. This is not a claim that real outer mines have terminals.',
        'The initial 10C/10M spawn-refiller is a natural 1500-tick creep; later refiller generations use the third actual spawn. Their energy costs and occupancy are reported separately from fleet costs.',
        'There is no combat, road repair, creep congestion outside the measured corridor, or production-bot dispatch policy. Roads are actual road structures and decay only at the simulator road schedule.',
        'Cold window is ticks 1-1500 from zero live haulers; the remote supply buffer is prefilled and explicitly counted. Warm windows are the subsequent three 1500-tick periods. Confirmed delivery is reconciled against actual structure-store deltas after next-tick intents.',
    ],
    results: process.argv.includes('--full') ? results : results.map(compactResult),
}, null, 2));
