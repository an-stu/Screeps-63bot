import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {binaryInfo} from '../../external/Screeps-Simulation/index.mjs';
import {runBinaryCapture} from '../../external/Screeps-Simulation/runner/binary.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const ROOM = 'W1N1';
const TICKS = 6000;
const sourcePath = name => join(root, name);
const fixturePath = fileURLToPath(new URL('./invader-wave-long-fixture.js', import.meta.url));
const matrixFixturePath = fileURLToPath(new URL('./invader-threat-matrix-fixture.js', import.meta.url));

const repeat = (type, count) => Array(count).fill(type);
const boosted = (type, mineral, count = 1) => Array.from({length:count}, () => ({type, boost:mineral}));

const LIGHT_HYBRID = [
    ...repeat('tough', 2), ...repeat('move', 5), 'ranged_attack', 'work', 'attack',
];
const LIGHT_RANGED = [
    ...repeat('tough', 2), ...repeat('move', 5), ...repeat('ranged_attack', 3),
];
const LIGHT_HEALER = [...repeat('move', 5), ...repeat('heal', 5)];
const LIGHT_HEALER_LO = [...repeat('move', 5), ...boosted('heal', 'LO', 5)];
const LIGHT_HYBRID_T1 = [
    ...boosted('tough', 'GO', 2), ...repeat('move', 5),
    ...boosted('ranged_attack', 'KO'), ...boosted('work', 'ZH'), ...boosted('attack', 'UH'),
];
const LIGHT_RANGED_KO = [
    ...repeat('tough', 2), ...repeat('move', 5), ...boosted('ranged_attack', 'KO', 3),
];
const LIGHT_RANGED_KOGO = [
    ...boosted('tough', 'GO', 2), ...repeat('move', 5), ...boosted('ranged_attack', 'KO', 3),
];
const HEAVY_HYBRID = [
    ...repeat('tough', 16), ...repeat('move', 25), ...repeat('ranged_attack', 3),
    ...repeat('work', 4), ...repeat('attack', 2),
];
const HEAVY_RANGED = [
    ...repeat('tough', 6), ...repeat('move', 25), ...repeat('ranged_attack', 18), 'work',
];
const HEAVY_HEALER = [...repeat('move',25),...repeat('heal',25)];

function counts(body) {
    const out = {};
    for (const item of body) {
        const type = typeof item === 'string' ? item : item.type;
        out[type] = (out[type] || 0) + 1;
    }
    return out;
}

const E52S26_TRIO = [
    {body:LIGHT_HYBRID, pos:[25, 5]},
    {body:LIGHT_HEALER_LO, pos:[27, 5]},
    {body:LIGHT_RANGED_KOGO, pos:[26, 7]},
];

const cases = [
    {id:'light-hybrid-plain', label:'unboosted single Light hybrid', seed:701,
        seedBodies:[{body:LIGHT_HYBRID,pos:[25,5]}], native:{every:1200,first:1800,lifetime:1000,squad:1}},
    {id:'light-hybrid-road', label:'unboosted single Light hybrid on paved north-south route', seed:702,
        terrain:'road', seedBodies:[{body:LIGHT_HYBRID,pos:[25,5]}], native:{every:1200,first:1800,lifetime:1000,squad:1}},
    {id:'light-hybrid-all-swamp', label:'unboosted single Light hybrid on all-swamp route', seed:703,
        terrain:'swamp', seedBodies:[{body:LIGHT_HYBRID,pos:[25,5]}], native:{every:1200,first:1800,lifetime:1000,squad:1}},
    {id:'light-ranged-plain', label:'unboosted single Light pure-ranged', seed:704,
        seedBodies:[{body:LIGHT_RANGED,pos:[25,5]}], native:{every:1200,first:1800,lifetime:1000,squad:1}},
    {id:'light-healer-baseline', label:'plain Light healer, production baseline', seed:705,
        seedBodies:[{body:LIGHT_HEALER,pos:[25,5]}], nativeWaves:false},
    {id:'light-healer-lo-baseline', label:'LO-boosted Light healer, RCL6 production affordability', seed:706,
        seedBodies:[{body:LIGHT_HEALER_LO,pos:[25,5]}], nativeWaves:false},
    {id:'light-healer-lo-production-rcl8', label:'LO-boosted Light healer, production candidate at RCL8', seed:728,
        rcl:8, seedBodies:[{body:LIGHT_HEALER_LO,pos:[25,5]}], nativeWaves:false},
    {id:'light-healer-9ra-candidate', label:'plain Light healer vs fixed 9RA/9M candidate', seed:707,
        policy:'healer-candidate', mode:'solo-healer-9ra', healerCandidate:true,
        seedBodies:[{body:LIGHT_HEALER,pos:[25,5]}], nativeWaves:false},
    {id:'light-healer-lo-15ra-candidate', label:'LO Light healer vs fixed 15RA/15M candidate', seed:708,
        policy:'healer-candidate', mode:'solo-lo-healer-15ra', healerCandidate:true, rcl:8,
        seedBodies:[{body:LIGHT_HEALER_LO,pos:[25,5]}], nativeWaves:false},
    {id:'light-hybrid-t1', label:'single T1 GO+KO+ZH+UH Light hybrid', seed:709,
        seedBodies:[{body:LIGHT_HYBRID_T1,pos:[25,5]}], native:{every:1200,first:1800,lifetime:1000,squad:1}},
    {id:'light-ranged-ko', label:'single T1 KO Light pure-ranged', seed:710,
        seedBodies:[{body:LIGHT_RANGED_KO,pos:[25,5]}], native:{every:1200,first:1800,lifetime:1000,squad:1}},
    {id:'light-ranged-kogo', label:'single T1 KO+GO Light pure-ranged', seed:711,
        seedBodies:[{body:LIGHT_RANGED_KOGO,pos:[25,5]}], native:{every:1200,first:1800,lifetime:1000,squad:1}},
    {id:'pair-two-hybrid-production', label:'two close unboosted Light hybrids, production', seed:712,
        seedBodies:[{body:LIGHT_HYBRID,pos:[25,5]},{body:LIGHT_HYBRID,pos:[27,5]}], nativeWaves:false},
    {id:'pair-two-hybrid-planner-open', label:'two close unboosted Light hybrids, candidate seam', seed:713,
        policy:'group-open', seedBodies:[{body:LIGHT_HYBRID,pos:[25,5]},{body:LIGHT_HYBRID,pos:[27,5]}], nativeWaves:false},
    {id:'pair-two-hybrid-14a-plain-close', label:'14A/1H/15M candidate vs close pair, plain', seed:729,
        policy:'group-open', mode:'double-hybrid-14a',
        seedBodies:[{body:LIGHT_HYBRID,pos:[25,5]},{body:LIGHT_HYBRID,pos:[27,5]}], nativeWaves:false},
    {id:'pair-two-hybrid-14a-swamp-close', label:'production 14A/1H/15M vs close pair, all swamp', seed:730,
        terrain:'swamp',
        seedBodies:[{body:LIGHT_HYBRID,pos:[25,5]},{body:LIGHT_HYBRID,pos:[27,5]}], nativeWaves:false},
    {id:'pair-two-hybrid-14a-plain-phased', label:'production 14A/1H/15M vs staggered pair, plain', seed:731,
        seedBodies:[{body:LIGHT_HYBRID,pos:[25,5]},{body:LIGHT_HYBRID,pos:[48,25]}], nativeWaves:false},
    {id:'pair-two-hybrid-14a-swamp-phased', label:'production 14A/1H/15M vs staggered pair, all swamp', seed:732,
        terrain:'swamp',
        seedBodies:[{body:LIGHT_HYBRID,pos:[25,5]},{body:LIGHT_HYBRID,pos:[48,25]}], nativeWaves:false},
    {id:'pair-two-hybrid-14a-mixed-phased', label:'production 14A/1H/15M vs staggered pair, mixed swamp/plain', seed:733,
        terrain:'mixed',
        seedBodies:[{body:LIGHT_HYBRID,pos:[25,5]},{body:LIGHT_HYBRID,pos:[25,45]}], nativeWaves:false},
    {id:'pair-hybrid-lo-healer-production', label:'unboosted hybrid + LO healer, production gate', seed:714,
        seedBodies:[{body:LIGHT_HYBRID,pos:[25,5]},{body:LIGHT_HEALER_LO,pos:[27,5]}], nativeWaves:false},
    {id:'pair-hybrid-lo-healer-planner-open', label:'unboosted hybrid + LO healer, candidate seam', seed:715,
        policy:'group-open', seedBodies:[{body:LIGHT_HYBRID,pos:[25,5]},{body:LIGHT_HEALER_LO,pos:[27,5]}], nativeWaves:false},
    {id:'pair-two-ra-production', label:'two unboosted pure-ranged Invaders, production at RCL6 cap', seed:716,
        seedBodies:[{body:LIGHT_RANGED,pos:[25,5]},{body:LIGHT_RANGED,pos:[27,5]}], nativeWaves:false},
    {id:'pair-two-ra-production-rcl7', label:'two unboosted pure-ranged Invaders, production single-body RCL7', seed:718,
        rcl:7, seedBodies:[{body:LIGHT_RANGED,pos:[25,5]},{body:LIGHT_RANGED,pos:[27,5]}], nativeWaves:false},
    {id:'pair-two-kogo-production', label:'two KO+GO pure-ranged Invaders, production at RCL6 cap', seed:719,
        seedBodies:[{body:LIGHT_RANGED_KOGO,pos:[25,5]},{body:LIGHT_RANGED_KOGO,pos:[27,5]}], nativeWaves:false},
    {id:'pair-two-kogo-production-rcl8', label:'two KO+GO pure-ranged Invaders, production single-body RCL8', seed:720,
        rcl:8, seedBodies:[{body:LIGHT_RANGED_KOGO,pos:[25,5]},{body:LIGHT_RANGED_KOGO,pos:[27,5]}], nativeWaves:false},
    {id:'pair-two-ra-swamp', label:'two ordinary pure-ranged targets on all-swamp terrain', seed:734,
        rcl:7, terrain:'swamp', seedBodies:[{body:LIGHT_RANGED,pos:[25,5]},{body:LIGHT_RANGED,pos:[27,5]}], nativeWaves:false},
    {id:'pair-two-kogo-staggered', label:'two T1 pure-ranged targets on separate approaches with a swamp strip', seed:735,
        rcl:8, terrain:'mixed', seedBodies:[{body:LIGHT_RANGED_KOGO,pos:[25,5]},{body:LIGHT_RANGED_KOGO,pos:[47,24]}], nativeWaves:false},
    {id:'e52s26-trio-production', label:'E52S26 unboosted hybrid + LO healer + KO/GO ranged trio', seed:721,
        seedBodies:E52S26_TRIO, native:{every:1200,first:1800,lifetime:1000,squad:3}},
    {id:'e52s26-trio-planner-open', label:'E52S26 trio, planner candidate seam', seed:722,
        policy:'group-open', seedBodies:E52S26_TRIO, nativeWaves:false},
    {id:'heavy-hybrid-hold', label:'official Heavy hybrid (RCL4+ only, out of remote-mine scope)', seed:723,
        rcl:8, seedBodies:[{body:HEAVY_HYBRID,pos:[25,5]}], nativeWaves:false},
    {id:'heavy-ranged-hold', label:'official Heavy ranged (RCL4+ only, out of remote-mine scope)', seed:724,
        rcl:8, seedBodies:[{body:HEAVY_RANGED,pos:[25,5]}], nativeWaves:false},
    {id:'heavy-healer-hold', label:'official Heavy healer (RCL4+ only, out of remote-mine scope)', seed:736,
        rcl:8, seedBodies:[{body:HEAVY_HEALER,pos:[25,5]}], nativeWaves:false},
    {id:'low-capacity-pure-ranged-hold', label:'pure-ranged Light, RCL1/300 energy capacity', seed:725,
        rcl:1, seedBodies:[{body:LIGHT_RANGED,pos:[25,5]}], nativeWaves:false},
    {id:'native-ttl-short-hold', label:'native single Invader wave, TTL 75', seed:726,
        native:{every:600,first:0,lifetime:75,squad:1}, nativeWaves:true},
    {id:'native-ttl-regular', label:'native single Invader waves, TTL 1000', seed:727,
        native:{every:1200,first:0,lifetime:1000,squad:1}, nativeWaves:true},
];

const mustClear = new Set([
    'light-hybrid-plain','light-hybrid-road','light-hybrid-all-swamp','light-ranged-plain',
    'light-healer-baseline','light-healer-lo-production-rcl8','light-hybrid-t1','light-ranged-ko','light-ranged-kogo',
    'pair-two-hybrid-production','pair-two-hybrid-14a-swamp-close','pair-two-hybrid-14a-plain-phased',
    'pair-two-hybrid-14a-swamp-phased','pair-two-hybrid-14a-mixed-phased','pair-two-ra-production-rcl7',
    'pair-two-kogo-production-rcl8','pair-two-ra-swamp','pair-two-kogo-staggered','native-ttl-regular',
]);
const mustHold = new Set([
    'light-healer-lo-baseline','pair-hybrid-lo-healer-production','pair-two-ra-production',
    'pair-two-kogo-production','e52s26-trio-production','heavy-hybrid-hold','heavy-ranged-hold',
    'heavy-healer-hold','low-capacity-pure-ranged-hold','native-ttl-short-hold',
]);

function extensionPositions(count) {
    const positions = [];
    for (let y=29; y<=42; y++) for (let x=17; x<=33; x++) {
        if (x===25 && y===25) continue;
        positions.push([x,y]);
    }
    positions.sort((a,b) => Math.abs(a[0]-25)+Math.abs(a[1]-30)
        - Math.abs(b[0]-25)-Math.abs(b[1]-30));
    if (positions.length < count) throw new Error(`Need ${count} extension positions, found ${positions.length}`);
    return positions.slice(0,count);
}

function terrain(kind) {
    if (kind === 'swamp') return {kind:'rows', rows:Array.from({length:50}, () => '~'.repeat(50))};
    if (kind === 'mixed') {
        const rows=Array.from({length:50}, () => '.'.repeat(50).split(''));
        for (let x=0; x<50; x++) rows[15][x]='~';
        return {kind:'rows',rows:rows.map(row=>row.join(''))};
    }
    return {kind:'flat'};
}

function nativeConfig(testCase) {
    if (testCase.nativeWaves === false) return undefined;
    return testCase.native || {every:1200, first:1800, lifetime:1000, squad:1};
}

function buildScenario(testCase) {
    const rcl = testCase.rcl || 6;
    const extCount = ({1:0,6:40,7:50,8:60})[rcl];
    if (extCount === undefined) throw new Error(`No extension matrix policy for RCL${rcl}`);
    const extCapacity = rcl <= 6 ? 50 : rcl === 7 ? 100 : 200;
    const structures = [
        {type:'spawn', pos:[25,25], energy:300},
        ...extensionPositions(extCount).map(pos => ({type:'extension', pos, energy:extCapacity})),
    ];
    if (testCase.terrain === 'road') {
        for (let y=6; y<25; y++) structures.push({type:'road',pos:[25,y]});
    }
    const roomCreeps = (testCase.seedBodies || []).map((seed, i) => ({
        name:`audit-seeded-${i+1}`, pos:seed.pos, body:seed.body, enemy:true,
    }));
    const native = nativeConfig(testCase);
    return {
        name:`invader-threat-matrix-${testCase.id}`,
        seed:testCase.seed,
        ticks:TICKS,
        alwaysVisible:true,
        memory:JSON.stringify({
            rooms:{[ROOM]:{}},
            invaderWaveCase:{mode:'planner',refill:false},
            invaderThreatCase:{id:testCase.id,mode:testCase.mode || 'planner',
                includeHealerAsThreat:testCase.healerCandidate===true},
        }),
        ...(native ? {npcs:{invaders:native}} : {}),
        asserts:[{kind:'noErrors'}],
        rooms:[{
            name:ROOM,
            terrain:terrain(testCase.terrain || 'plain'),
            sources:{positions:[[5,5]]},
            controller:{level:rcl,pos:[40,40]},
            structures,
            creeps:roomCreeps,
        }],
    };
}

function patchGroupGate(source) {
    const groupGate = /const hasUnclearedGroup = \(intel, visible\) => intel\?\.units\?\.length >= 2\s+&& \(visible \|\| intel\.until > Game\.time \|\| intel\.units\.some\(u => u\?\.until > Game\.time\)\);/;
    const replaced = source.replace(groupGate, 'const hasUnclearedGroup = () => false;');
    return {source:replaced, patched:replaced !== source};
}

function patchHealerThreat(source) {
    const current = 'const dangerous = u => u && (u.a > 0 || u.r > 0);';
    const experimental = 'const dangerous = u => u && (u.a > 0 || u.r > 0 || Memory.invaderThreatCase?.includeHealerAsThreat === true && u.h > 0);';
    const replaced = source.replace(current, experimental);
    return {source:replaced, patched:replaced !== source};
}

function eventLines(stderr, marker) {
    const events=[];
    for (const line of stderr.split(/\r?\n/)) {
        const at=line.indexOf(marker);
        if (at<0) continue;
        try { events.push(JSON.parse(line.slice(at+marker.length))); } catch {}
    }
    return events;
}

function summarize(testCase, process, report, seams) {
    const long=eventLines(process.stderr,'[invaderLong]');
    const matrix=eventLines(process.stderr,'[invaderMatrix]');
    const get=(events,event)=>events.filter(row=>row.event===event);
    const states=get(matrix,'state');
    const longHostiles=get(long,'hostileObserved');
    const nativeRows=longHostiles.filter(row=>row.source==='simulator-native-npc');
    const nativeWaveTicks=[...new Set(nativeRows.map(row=>row.tick))];
    const stateByOperation=new Map();
    for (const state of states) {
        const op=state.operation;
        const key=op ? [op.id,op.plan,op.result,op.sent,op.historyPlan].join('|') : 'no-operation';
        if (!stateByOperation.has(key)) stateByOperation.set(key,state);
    }
    return {
        id:testCase.id,
        label:testCase.label,
        policy:testCase.policy || 'production',
        policySeams:seams,
        terrain:testCase.terrain || 'plain',
        rcl:testCase.rcl || 6,
        capacityObserved:states[0]?.energyCapacityAvailable ?? null,
        targetInput:(testCase.seedBodies || []).map(({body})=>counts(body)),
        targetProfilesObserved:(states.find(state=>state.hostileProfiles.length)?.hostileProfiles || []),
        nativeWaveTicks,
        nativeInvaderCount:nativeRows.length,
        decisions:[...stateByOperation.values()].map(state=>({tick:state.tick,
            hostiles:state.hostileProfiles.map(unit=>unit.name),
            plan:state.operation?.plan || state.operation?.historyPlan || 'hold',
            result:state.operation?.result || null,
            sent:state.operation?.sent || 0,
            energy:[state.energyAvailable,state.energyCapacityAvailable]})),
        defenderBodies:get(matrix,'defenderBody').map(({tick,bodyParts,bodyCost,boostedParts,counts:parts})=>
            ({tick,bodyParts,bodyCost,boostedParts,counts:parts})),
        spawns:get(long,'spawnStarted').map(({tick,name,bodyParts,bodyCost,expectedReadyTick,spawnEnergy})=>
            ({tick,name,bodyParts,bodyCost,expectedReadyTick,spawnEnergy})),
        defenderReady:get(long,'defenderReady').map(({tick,name,bodyParts,hits})=>({tick,name,bodyParts,hits})),
        losses:get(long,'defenderLost').map(({tick,name})=>({tick,name})),
        recycled:get(long,'defenderRecycled').map(({tick,name})=>({tick,name})),
        defenderCombatIntents:get(long,'combatIntent').map(({tick,creep,action,target,targetRange,creepHits,targetHits})=>
            ({tick,creep,action,target,targetRange,creepHits,targetHits})),
        enemyHealIntents:(() => {
            const intents=get(matrix,'enemyHealIntent');
            return {count:intents.length, first:intents[0] || null, last:intents.at(-1) || null};
        })(),
        operations:get(long,'operationEnded').map(({tick,result,plan,sent,engaged,survivorsAtDecision,lowestHits})=>
            ({tick,result,plan,sent,engaged,survivorsAtDecision,lowestHits})),
        noErrors:report.asserts?.find(assertion=>assertion.kind==='noErrors')?.passed===true
            && report.totalErrors===0 && !report.fatalError,
        diagnostics:process.stderr.split(/\r?\n/).filter(line=>
            !line.includes('[invaderLong]') && !line.includes('[invaderMatrix]')
            && /error|panic|fatal/i.test(line) && !line.includes('PASS  noErrors')).slice(-5),
    };
}

const binary=binaryInfo();
if (!binary.ok || !binary.path) throw new Error('Screeps-Simulation binary unavailable; run its doctor command first.');

const source={
    planner:readFileSync(sourcePath('modules/strategy_outerInvaderPlan.js'),'utf8'),
    defense:readFileSync(sourcePath('modules/strategy_outerInvaderDefense.js'),'utf8'),
    oldFixture:readFileSync(fixturePath,'utf8'),
    matrixFixture:readFileSync(matrixFixturePath,'utf8'),
};
const groupPatched=patchGroupGate(source.defense);
const healerPatched=patchHealerThreat(source.defense);
const tempDir=mkdtempSync(join(tmpdir(),'screeps-invader-threat-matrix-'));
const bundlePaths={
    production:join(tempDir,'production.js'),
    groupOpen:join(tempDir,'group-open.js'),
    healerCandidate:join(tempDir,'healer-candidate.js'),
};
for (const [name,defense] of [
    ['production',source.defense],
    ['groupOpen',groupPatched.source],
    ['healerCandidate',healerPatched.source],
]) {
    writeFileSync(bundlePaths[name],[
        source.planner,defense,source.oldFixture,source.matrixFixture,
    ].join('\n;\n'));
}

try {
    const requestedCase=process.argv.find(arg=>arg.startsWith('--case='))?.slice(7);
    const selected=requestedCase ? cases.filter(testCase=>testCase.id===requestedCase) : cases;
    if (requestedCase && selected.length===0) throw new Error(`Unknown case ${requestedCase}`);
    const results=[];
    for (const testCase of selected) {
        const bundleKey=testCase.policy==='group-open' ? 'groupOpen'
            : testCase.policy==='healer-candidate' ? 'healerCandidate' : 'production';
        const scenario=buildScenario(testCase);
        const result=runBinaryCapture(binary.path,
            ['--scenario','-','--bundle',bundlePaths[bundleKey],'--ticks',String(TICKS),'--json-report','-','--verbose'],
            JSON.stringify(scenario));
        if (result.status!==0) throw new Error(`Simulation failed for ${testCase.id}: ${result.stderr.slice(-2500)}`);
        const report=JSON.parse(result.stdout);
        if (report.totalErrors!==0 || report.fatalError
            || report.asserts?.find(assertion=>assertion.kind==='noErrors')?.passed!==true) {
            throw new Error(`Engine/fixture error for ${testCase.id}: ${JSON.stringify(report).slice(0,1600)}\n${result.stderr.slice(-1600)}`);
        }
        const row=summarize(testCase,result,report,{
            groupGateDisabledInTemporaryBundle:bundleKey==='groupOpen' && groupPatched.patched,
            healerThreatEnabledInTemporaryBundle:bundleKey==='healerCandidate' && healerPatched.patched,
            actualProductionPlanAndFighterOtherwise:true,
        });
        if (row.defenderBodies.some(b=>b.boostedParts>0)) throw new Error(testCase.id+': boosted own defender');
        if (mustClear.has(testCase.id) && (row.losses.length || !row.operations.some(o=>o.result==='clear-after-contact')))
            throw new Error(testCase.id+': expected clearing with no defender loss');
        if (mustHold.has(testCase.id) && row.spawns.length) throw new Error(testCase.id+': hold spawned a defender');
        results.push(row);
    }
    console.log(JSON.stringify({
        engine:'Screeps-Simulation 0.1.0; current production planner/defense loaded into temporary bundles',
        ticksPerCase:TICKS,
        defenderBoosts:'All production and fixed candidate defenders are unboosted; matrix fixture reports boostedParts at spawn.',
        targetTemplates:{
            lightHybrid:'2 TOUGH + 5 MOVE + RA + WORK + ATTACK; 10 parts, 1000 HP',
            lightRanged:'2 TOUGH + 5 MOVE + 3 RA; 10 parts, 1000 HP',
            lightHealer:'5 MOVE + 5 HEAL; optional LO×5',
            heavyHybrid:'16 TOUGH + 25 MOVE + 3 RA + 4 WORK + 2 ATTACK; 50 parts, 5000 HP',
            heavyRanged:'6 TOUGH + 25 MOVE + 18 RA + WORK; 50 parts, 5000 HP',
            heavyHealer:'25 MOVE + 25 HEAL; 50 parts, 5000 HP',
        },
        nativeNpcModel:'The simulator auto-NPC uses its fixed unboosted 5 MOVE + 4 ATTACK + 1 RA body, not the official Light raid template. Seeded template bodies use fixture movement/attack selection, with simulator combat and matrix-injected self/ally HEAL intents.',
        seededTemplateModel:'Exact seeded Light/Heavy bodies use the audit fixture nearest-target movement/attack AI. Healer rows temporarily toggle the seeded hostile my flag only during heal/rangedHeal intent submission because the simulation shim enforces player ownership; combat/heal resolution remains the simulator engine.',
        policySeams:{
            production:'exact current production group gate and planner',
            groupOpen:groupPatched.patched?'temporary source-only hasUnclearedGroup=false to evaluate planner candidates; not a production change':'source no longer contains the pinned group gate; candidate bundle is same as production',
            healerCandidate:healerPatched.patched?'temporary heal-only threat classification plus fixed requested RA bodies; not a production change':'source no longer contains the pinned threat classifier; fixed requested RA body seam remains',
        },
        results,
    },null,2));
} finally {
    rmSync(tempDir,{recursive:true,force:true});
}
