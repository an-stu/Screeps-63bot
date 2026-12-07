// Body-vs-invader TOUGH-filler matrix.
//
// For every production / candidate body we run a direct engine battle against
// the hostile composition that body is selected for. Each body gets
// 3 terrains x N random starting geometries (default 35) = 3N >= 100 runs.
// The engine supplies real movement/fatigue/combat/heal/boost/body-part
// destruction; sim/audit/body-tough-fixture.js supplies the intent policy.
//
// Usage:
//   node sim/audit/body-tough-matrix.mjs                     # full matrix
//   node sim/audit/body-tough-matrix.mjs --runs=5 --family=two-melee
//   node sim/audit/body-tough-matrix.mjs --candidate=two-melee-base
//
// Output: sim/audit/body-tough-results.json and a markdown table on stdout.

import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {binaryInfo} from '../../external/Screeps-Simulation/index.mjs';
import {runBinaryAsync} from '../../external/Screeps-Simulation/runner/binary.mjs';

const ROOM = 'W1N1';
const DEFENDER = 'body-defender';
const TICKS = 600;
const fixture = fileURLToPath(new URL('./body-tough-fixture.js', import.meta.url));
const resultJson = fileURLToPath(new URL('./body-tough-results.json', import.meta.url));

const COST = {move: 50, attack: 80, ranged_attack: 150, heal: 250, tough: 10, work: 100, carry: 50};
const rep = (part, n) => Array(n).fill(part);
const mix = (...parts) => parts.flat();
const bodyCost = body => body.reduce((sum, part) => sum + (COST[part] || 0), 0);

// Official / field-observed hostile templates (TOUGH first: head parts absorb).
const E = {
    lightHybrid: mix(rep('tough', 2), rep('move', 5), 'ranged_attack', 'work', 'attack'),
    lightRanged: mix(rep('tough', 2), rep('move', 5), rep('ranged_attack', 3)),
    lightMelee: mix(rep('tough', 2), rep('move', 5), rep('attack', 3)),
    lightHealer: mix(rep('move', 5), rep('heal', 5)),
    lightHealerLO: mix(rep('move', 5), rep({type: 'heal', boost: 'LO'}, 5)),
    hybridT1: mix(
        rep({type: 'tough', boost: 'GO'}, 2), rep('move', 5),
        {type: 'ranged_attack', boost: 'KO'}, {type: 'work', boost: 'ZH'}, {type: 'attack', boost: 'UH'}),
    rangedKO: mix(rep('tough', 2), rep('move', 5), rep({type: 'ranged_attack', boost: 'KO'}, 3)),
    rangedKOGO: mix(
        rep({type: 'tough', boost: 'GO'}, 2), rep('move', 5),
        rep({type: 'ranged_attack', boost: 'KO'}, 3)),
};

// Defender bodies: TOUGH (if any) first, then combat parts, then MOVE, HEAL last.
// Baselines keep the exact production order so the comparison is not rigged;
// "order" candidates isolate the part-order fix without TOUGH.
const B = {
    // single-melee (oipSingleCandidate vs one Light hybrid): production 6M/5A/1H.
    sBase: mix(rep('move', 6), rep('attack', 5), 'heal'),
    sOrder: mix(rep('attack', 5), rep('move', 6), 'heal'),
    sT2: mix(rep('tough', 2), rep('attack', 5), rep('move', 8), 'heal'),
    sT5: mix(rep('tough', 5), rep('attack', 5), rep('move', 11), 'heal'),

    // two-melee: production 13M/12A/1H.
    mBase: mix(rep('move', 13), rep('attack', 12), 'heal'),
    mOrder: mix(rep('attack', 12), rep('move', 13), 'heal'),
    mT4: mix(rep('tough', 4), rep('attack', 12), rep('move', 17), 'heal'),
    mT7: mix(rep('tough', 7), rep('attack', 12), rep('move', 20), 'heal'),

    // melee-plus-healer / boosted-melee-plus-healer: production 11M/10A/1H.
    hBase: mix(rep('move', 11), rep('attack', 10), 'heal'),
    hOrder: mix(rep('attack', 10), rep('move', 11), 'heal'),
    hT5: mix(rep('tough', 5), rep('attack', 10), rep('move', 16), 'heal'),
    hT8: mix(rep('tough', 8), rep('attack', 10), rep('move', 19), 'heal'),
    hT11: mix(rep('tough', 11), rep('attack', 10), rep('move', 22), 'heal'),

    // ranged-plus-hybrid: carry baseline vs TOUGH pairs.
    rhCarry: mix(rep('carry', 6), rep('ranged_attack', 4), rep('move', 8), rep('heal', 4)),
    rhCarryOrder: mix(rep('ranged_attack', 4), rep('move', 8), rep('heal', 4), rep('carry', 6)),
    rhT3: mix(rep('tough', 3), rep('ranged_attack', 4), rep('move', 11), rep('heal', 4)),
    rhT5: mix(rep('tough', 5), rep('ranged_attack', 4), rep('move', 13), rep('heal', 4)),

    // ranged-plus-healer: production 8RA/11M/3H.
    rnBase: mix(rep('ranged_attack', 8), rep('move', 11), rep('heal', 3)),
    rnT4: mix(rep('tough', 4), rep('ranged_attack', 8), rep('move', 15), rep('heal', 3)),
    rnT8: mix(rep('tough', 8), rep('ranged_attack', 8), rep('move', 19), rep('heal', 3)),
    rnT8H2: mix(rep('tough', 8), rep('ranged_attack', 8), rep('move', 18), rep('heal', 2)),
    rnT12: mix(rep('tough', 12), rep('ranged_attack', 8), rep('move', 23), rep('heal', 3)),

    // two-ranged: production 4RA/10M/6H; TOUGH trades HEAL for buffer.
    trBase: mix(rep('ranged_attack', 4), rep('move', 10), rep('heal', 6)),
    trT5H5: mix(rep('tough', 5), rep('ranged_attack', 4), rep('move', 14), rep('heal', 5)),
    trT9H4: mix(rep('tough', 9), rep('ranged_attack', 4), rep('move', 17), rep('heal', 4)),

    // boosted-hybrid-pair-kiter: production 13RA/15M/2H (RA+HEAL=MOVE).
    bkBase: mix(rep('ranged_attack', 13), rep('move', 15), rep('heal', 2)),
    bkT5: mix(rep('tough', 5), rep('ranged_attack', 13), rep('move', 20), rep('heal', 2)),
    bk0T10: mix(rep('tough', 10), rep('ranged_attack', 13), rep('move', 25), rep('heal', 2)),

    // two-boosted-ranged-large: production 11RA/29M/10H (part cap 50).
    blBase: mix(rep('ranged_attack', 11), rep('move', 29), rep('heal', 10)),
    blT5H9: mix(rep('tough', 5), rep('ranged_attack', 11), rep('move', 25), rep('heal', 9)),
};

const families = [
    {
        id: 'single-melee', label: 'single-melee vs Light hybrid',
        enemies: [{name: 'enemy-1', body: E.lightHybrid}],
        candidates: [
            {id: 'single-melee-base', body: B.sBase, role: 'production'},
            {id: 'single-melee-order', body: B.sOrder, role: 'order-only'},
            {id: 'single-melee-T2', body: B.sT2, role: 'tough'},
            {id: 'single-melee-T5', body: B.sT5, role: 'tough'},
        ],
    },
    {
        id: 'two-melee', label: 'two-melee vs 2x Light melee',
        enemies: [{name: 'enemy-1', body: E.lightMelee}, {name: 'enemy-2', body: E.lightMelee}],
        candidates: [
            {id: 'two-melee-base', body: B.mBase, role: 'production'},
            {id: 'two-melee-order', body: B.mOrder, role: 'order-only'},
            {id: 'two-melee-T4', body: B.mT4, role: 'tough'},
            {id: 'two-melee-T7', body: B.mT7, role: 'tough'},
        ],
    },
    {
        id: 'melee-plus-healer', label: 'melee-plus-healer vs Light hybrid + healer',
        enemies: [{name: 'enemy-1', body: E.lightHybrid}, {name: 'enemy-2', body: E.lightHealer}],
        candidates: [
            {id: 'melee-healer-base', body: B.hBase, role: 'production'},
            {id: 'melee-healer-order', body: B.hOrder, role: 'order-only'},
            {id: 'melee-healer-T5', body: B.hT5, role: 'tough'},
            {id: 'melee-healer-T8', body: B.hT8, role: 'tough'},
            {id: 'melee-healer-T11', body: B.hT11, role: 'tough'},
        ],
    },
    {
        id: 'boosted-melee-plus-healer', label: 'boosted-melee-plus-healer vs T1 hybrid + LO healer',
        enemies: [{name: 'enemy-1', body: E.hybridT1}, {name: 'enemy-2', body: E.lightHealerLO}],
        candidates: [
            {id: 'boost-melee-healer-base', body: B.hBase, role: 'production'},
            {id: 'boost-melee-healer-order', body: B.hOrder, role: 'order-only'},
            {id: 'boost-melee-healer-T5', body: B.hT5, role: 'tough'},
            {id: 'boost-melee-healer-T8', body: B.hT8, role: 'tough'},
            {id: 'boost-melee-healer-T11', body: B.hT11, role: 'tough'},
        ],
    },
    {
        id: 'ranged-plus-hybrid', label: 'ranged-plus-hybrid vs Light ranged + hybrid',
        enemies: [{name: 'enemy-1', body: E.lightRanged}, {name: 'enemy-2', body: E.lightHybrid}],
        candidates: [
            {id: 'ranged-hybrid-carry', body: B.rhCarry, role: 'old-carry'},
            {id: 'ranged-hybrid-carry-order', body: B.rhCarryOrder, role: 'old-carry-order'},
            {id: 'ranged-hybrid-T3', body: B.rhT3, role: 'tough'},
            {id: 'ranged-hybrid-T5', body: B.rhT5, role: 'production'},
        ],
    },
    {
        id: 'ranged-plus-healer', label: 'ranged-plus-healer vs Light ranged + healer',
        enemies: [{name: 'enemy-1', body: E.lightRanged}, {name: 'enemy-2', body: E.lightHealer}],
        candidates: [
            {id: 'ranged-healer-base', body: B.rnBase, role: 'production'},
            {id: 'ranged-healer-T4', body: B.rnT4, role: 'tough'},
            {id: 'ranged-healer-T8', body: B.rnT8, role: 'tough'},
            {id: 'ranged-healer-T8H2', body: B.rnT8H2, role: 'tough-heal-trade'},
            {id: 'ranged-healer-T12', body: B.rnT12, role: 'tough'},
        ],
    },
    {
        id: 'two-ranged', label: 'two-ranged vs 2x Light ranged',
        enemies: [{name: 'enemy-1', body: E.lightRanged}, {name: 'enemy-2', body: E.lightRanged}],
        candidates: [
            {id: 'two-ranged-base', body: B.trBase, role: 'production'},
            {id: 'two-ranged-T5H5', body: B.trT5H5, role: 'tough'},
            {id: 'two-ranged-T9H4', body: B.trT9H4, role: 'tough'},
        ],
    },
    {
        id: 'boosted-hybrid-pair-kiter', label: 'boosted-hybrid-pair-kiter vs T1 hybrid + Light ranger',
        enemies: [{name: 'enemy-1', body: E.hybridT1}, {name: 'enemy-2', body: E.lightRanged}],
        candidates: [
            {id: 'boost-pair-kiter-base', body: B.bkBase, role: 'production'},
            {id: 'boost-pair-kiter-T5', body: B.bkT5, role: 'tough'},
            {id: 'boost-pair-kiter-T10', body: B.bk0T10, role: 'tough'},
        ],
    },
    {
        id: 'single-boosted-counter', label: 'single-boosted-counter vs T1 hybrid',
        enemies: [{name: 'enemy-1', body: E.hybridT1}],
        candidates: [
            {id: 'boost-single-base', body: B.hBase, role: 'production'},
            {id: 'boost-single-order', body: B.hOrder, role: 'order-only'},
            {id: 'boost-single-T5', body: B.hT5, role: 'tough'},
            {id: 'boost-single-T8', body: B.hT8, role: 'tough'},
            {id: 'boost-single-T11', body: B.hT11, role: 'tough'},
        ],
    },
    {
        id: 'two-boosted-ranged-large', label: 'two-boosted-ranged-large vs 2x KO/GO ranger',
        enemies: [{name: 'enemy-1', body: E.rangedKOGO}, {name: 'enemy-2', body: E.rangedKOGO}],
        candidates: [
            {id: 'boost-large-base', body: B.blBase, role: 'production'},
            {id: 'boost-large-T5H9', body: B.blT5H9, role: 'tough'},
        ],
    },
];

const TERRAIN = {
    flat: () => ({kind: 'flat'}),
    swamp: () => ({kind: 'rows', rows: Array.from({length: 50}, () => '~'.repeat(50))}),
    mixed: () => ({
        kind: 'rows',
        rows: Array.from({length: 50}, (_, y) => (y % 7 === 3 ? '~' : '.').repeat(50)),
    }),
};

function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function hashSeed(text) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function geometry(seed, enemyCount) {
    const rnd = mulberry32(seed);
    let cx, cy, positions, tries = 0;
    do {
        cx = 10 + Math.floor(rnd() * 28);
        cy = 10 + Math.floor(rnd() * 28);
        positions = [];
        const baseAngle = rnd() * Math.PI * 2;
        const step = (Math.PI * 2) / enemyCount;
        for (let i = 0; i < enemyCount; i++) {
            const angle = baseAngle + i * step + (rnd() - 0.5) * 0.5;
            const radius = 6 + rnd() * 4.5;
            const x = clamp(Math.round(cx + Math.cos(angle) * radius), 2, 47);
            const y = clamp(Math.round(cy + Math.sin(angle) * radius), 2, 47);
            positions.push([x, y]);
        }
        tries++;
    } while (tries < 40 && positions.some(([x, y]) =>
        Math.max(Math.abs(x - cx), Math.abs(y - cy)) < 5
        || positions.filter(([a, b]) => a === x && b === y).length > 1
        || (x === cx && y === cy)));
    return {defender: [cx, cy], enemies: positions};
}

function scenario(family, candidate, terrainName, run) {
    const seed = hashSeed(`${family.id}|${candidate.id}|${terrainName}|${run}`);
    const geo = geometry(seed, family.enemies.length);
    const cost = bodyCost(candidate.body);
    const creeps = [{
        name: DEFENDER, pos: geo.defender, body: candidate.body,
    }, ...family.enemies.map((enemy, i) => ({
        name: enemy.name, enemy: true, pos: geo.enemies[i], body: enemy.body,
    }))];
    return {
        name: `bt-${candidate.id}-${terrainName}-${run}`,
        seed,
        ticks: TICKS,
        always_visible: true,
        memory: JSON.stringify({
            __bodyCombat: {
                room: ROOM, defender: DEFENDER, ticks: TICKS,
                enemyCount: family.enemies.length,
                cost, bodyParts: candidate.body.length, hitsMax: candidate.body.length * 100,
            },
        }),
        rooms: [{
            name: ROOM,
            terrain: TERRAIN[terrainName](),
            controller: {level: 6, pos: [40, 40]},
            structures: [{type: 'spawn', pos: [25, 25], energy: 300}],
            creeps,
        }],
        asserts: [{kind: 'noErrors'}],
    };
}

function stats(values) {
    if (!values.length) return {n: 0, min: null, mean: null, p50: null, p95: null, max: null};
    const sorted = values.slice().sort((a, b) => a - b);
    const at = p => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
    return {
        n: values.length,
        min: sorted[0],
        mean: +(values.reduce((a, b) => a + b, 0) / values.length).toFixed(2),
        p50: at(0.5), p95: at(0.95), max: sorted[sorted.length - 1],
    };
}

async function runOne(bin, family, candidate, terrainName, run, tmp) {
    const memPath = join(tmp, `${candidate.id}-${terrainName}-${run}.json`);
    const proc = await runBinaryAsync(bin, ['--scenario', '-', '--bundle', fixture,
        '--ticks', String(TICKS), '--json-report', '-', '--dump-memory', memPath, '-q'],
        JSON.stringify(scenario(family, candidate, terrainName, run)));
    if (proc.status !== 0) {
        throw new Error(`${candidate.id}/${terrainName}/${run}: status ${proc.status}: ${proc.stderr.slice(-1200)}`);
    }
    let report;
    try {
        report = JSON.parse(proc.stdout);
    } catch (e) {
        throw new Error(`${candidate.id}/${terrainName}/${run}: bad report: ${proc.stdout.slice(0, 500)}`);
    }
    const noErrors = report.asserts?.find(a => a.kind === 'noErrors')?.passed === true;
    if (report.totalErrors !== 0 || report.fatalError || !noErrors) {
        throw new Error(`${candidate.id}/${terrainName}/${run}: engine/fixture error: ${JSON.stringify(report).slice(0, 1200)}`);
    }
    let memory;
    try {
        memory = JSON.parse(readFileSync(memPath, 'utf8'));
    } catch (e) {
        throw new Error(`${candidate.id}/${terrainName}/${run}: no memory dump`);
    }
    const res = memory.__bodyCombatResult;
    if (!res) throw new Error(`${candidate.id}/${terrainName}/${run}: no result`);
    const hitsMax = res.hitsMax || candidate.body.length * 100;
    return {
        terrain: terrainName, run,
        win: !!res.win, reason: res.reason,
        clearTick: res.clearTick,
        endPct: +(100 * (res.hits || 0) / hitsMax).toFixed(1),
        lowestPct: +(100 * (res.lowestHits ?? res.hits ?? 0) / hitsMax).toFixed(1),
        enemyLeft: res.enemyLeft,
        firstHitTick: res.firstHitTick,
        trace: res.win ? undefined : (memory.__bodyCombatTrace || []),
    };
}

async function pool(tasks, limit, onProgress) {
    const out = new Array(tasks.length);
    let next = 0, done = 0;
    async function worker() {
        while (true) {
            const i = next++;
            if (i >= tasks.length) return;
            out[i] = await tasks[i]();
            done++;
            if (onProgress && (done % 100 === 0 || done === tasks.length)) {
                process.stderr.write(`  ${done}/${tasks.length}\n`);
            }
        }
    }
    await Promise.all(Array.from({length: Math.min(limit, tasks.length)}, worker));
    return out;
}

const args = Object.fromEntries(process.argv.slice(2).map(arg => {
    const m = arg.match(/^--([^=]+)(?:=(.*))?$/);
    return m ? [m[1], m[2] ?? 'true'] : [arg, 'true'];
}));
const runsPerTerrain = Number(args.runs || 35);
const terrains = (args.terrains || 'flat,swamp,mixed').split(',').filter(t => TERRAIN[t]);
if (!terrains.length) throw new Error('no valid terrains');
const concurrency = Number(args.concurrency || Math.min(8, Math.max(2, (await import('node:os')).cpus().length - 1)));
const binInfo = binaryInfo();
if (!binInfo.ok || !binInfo.path) throw new Error('Screeps-Simulation binary unavailable: ' + JSON.stringify(binInfo));

const selectedFamilies = families.filter(f => !args.family || f.id === args.family);
if (!selectedFamilies.length) throw new Error('unknown --family ' + args.family);
for (const family of selectedFamilies) {
    for (const candidate of family.candidates) {
        if (!args.candidate || candidate.id === args.candidate) {
            if (candidate.body.length > 50) throw new Error(candidate.id + ': >50 parts');
            if (bodyCost(candidate.body) > 5600) throw new Error(candidate.id + ': >5600 energy');
        }
    }
}

const tmp = mkdtempSync(join(tmpdir(), 'body-tough-'));
const started = Date.now();
const rows = [];
try {
    for (const family of selectedFamilies) {
        for (const candidate of family.candidates) {
            if (args.candidate && candidate.id !== args.candidate) continue;
            const tasks = [];
            for (const terrainName of terrains) {
                for (let run = 0; run < runsPerTerrain; run++) {
                    tasks.push(() => runOne(binInfo.path, family, candidate, terrainName, run, tmp));
                }
            }
            process.stderr.write(`\n${candidate.id} (${family.id}) cost=${bodyCost(candidate.body)} parts=${candidate.body.length} runs=${tasks.length}\n`);
            const results = await pool(tasks, concurrency);
            const wins = results.filter(r => r.win);
            const losses = results.filter(r => !r.win);
            const clear = stats(wins.map(r => r.clearTick));
            const lowest = stats(results.map(r => r.lowestPct));
            const end = stats(results.map(r => r.endPct));
            const byTerrain = Object.fromEntries(terrains.map(t => {
                const sub = results.filter(r => r.terrain === t);
                const sw = sub.filter(r => r.win);
                return [t, {
                    runs: sub.length, wins: sw.length,
                    clearMean: stats(sw.map(r => r.clearTick)).mean,
                    lowestMin: sub.length ? Math.min(...sub.map(r => r.lowestPct)) : null,
                }];
            }));
            rows.push({
                family: family.id,
                candidate: candidate.id,
                role: candidate.role,
                cost: bodyCost(candidate.body),
                parts: candidate.body.length,
                spawnTicks: candidate.body.length * 3,
                runs: results.length,
                wins: wins.length,
                losses: losses.length,
                lossReasons: Object.entries(losses.reduce((m, r) => {
                    m[r.reason] = (m[r.reason] || 0) + 1;
                    return m;
                }, {})),
                lossDetail: losses.map(r => ({
                    terrain: r.terrain, run: r.run, reason: r.reason,
                    endPct: r.endPct, lowestPct: r.lowestPct,
                    enemyLeft: r.enemyLeft, trace: r.trace,
                })),
                clear,
                responseP95: clear.p95 === null ? null : candidate.body.length * 3 + clear.p95,
                lowest,
                end,
                byTerrain,
                body: candidate.body,
            });
            const risk = lowest.min < 15 ? ' RISK' : '';
            process.stderr.write(`  win ${wins.length}/${results.length} | clear p50 ${clear.p50} p95 ${clear.p95} | `
                + `lowest min ${lowest.min}% mean ${lowest.mean}% | spawn ${candidate.body.length * 3}${risk}\n`);
            writeFileSync(resultJson, JSON.stringify({
                generatedAt: new Date().toISOString(),
                ticks: TICKS,
                runsPerTerrain,
                terrains,
                rows,
            }, null, 2));
        }
    }
} finally {
    rmSync(tmp, {recursive: true, force: true});
}

writeFileSync(resultJson, JSON.stringify({
    generatedAt: new Date().toISOString(),
    ticks: TICKS,
    runsPerTerrain,
    terrains,
    elapsedSeconds: +((Date.now() - started) / 1000).toFixed(1),
    rows,
}, null, 2));

const md = [];
md.push('| family | candidate | role | E | parts | spawn | win | clear p50 | clear p95 | p95 total | lowest min% | mean% |');
md.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const row of rows) {
    md.push(`| ${row.family} | ${row.candidate} | ${row.role} | ${row.cost} | ${row.parts} | ${row.spawnTicks} | `
        + `${row.wins}/${row.runs} | ${row.clear.p50 ?? '-'} | ${row.clear.p95 ?? '-'} | ${row.responseP95 ?? '-'} | `
        + `${row.lowest.min ?? '-'} | ${row.lowest.mean ?? '-'} |`);
}
console.log(md.join('\n'));
console.log(`\nresults: ${resultJson} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
