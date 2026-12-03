const test = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const path = require('node:path');
const runner = path.join(__dirname, 'core-sanity.cjs');
const engine = process.env.SCREEPS_SIM_BIN;

function run(...args) {
    const result = execFileSync(process.execPath, [runner,engine,'--bootstrap-case',...args], {encoding:'utf8',timeout:60000});
    return JSON.parse(result.split('\n').find(line=>line.startsWith('{')));
}

test('cold start A/B produces earlier confirmed delivery, then a pure carrier', {skip: !engine}, () => {
    const current=run('--storage-guard','--legacy-first-car');
    const candidate=run('--storage-guard','--ticks=1750');
    const noMoveGuard=run('--first-car=4,8,12','--legacy-move');
    assert.equal(current.errors,0);
    assert.equal(candidate.errors,0);
    assert.equal(candidate.caughtBotErrors,0);
    assert.ok(noMoveGuard.caughtBotErrors>0 && noMoveGuard.healthError.includes('betterMoveTo'));
    assert.equal(current.outerSpawns[0].body.filter(p=>p==='work').length,2);
    const first=candidate.outerSpawns[0];
    assert.equal(first.body.filter(p=>p==='work').length,4);
    assert.equal(first.energy,1100);
    assert.ok(first.t<current.outerSpawns[0].t);
    assert.ok(candidate.first.routeComplete<current.first.routeComplete);
    assert.ok(candidate.first.outerUnload.t<current.first.outerUnload.t);
    assert.ok(candidate.first.fullUnload.amount>=400);
    assert.ok(candidate.outerDelivery>0);
    assert.equal(candidate.outerSpawns.length,2);
    assert.ok(candidate.outerSpawns[1].t>candidate.first.routeComplete);
    assert.equal(candidate.outerSpawns[1].body.filter(p=>p==='carry').length,8);
    assert.equal(candidate.outerSpawns[1].body.filter(p=>p==='move').length,4);
});

test('road-ratio MOVE improves net return on the short cold-start route', {skip: !engine}, () => {
    const road=run('--storage-guard','--first-car=4,8,6');
    const plain=run('--storage-guard','--first-car=4,8,12');
    for(const result of [road,plain]) {
        assert.equal(result.errors,0);
        assert.equal(result.caughtBotErrors,0);
        assert.equal(result.outerSpawns.length,1);
        assert.equal(result.first.fullUnload.amount,400);
    }
    assert.equal(road.outerSpawns[0].energy,1100);
    assert.equal(plain.outerSpawns[0].energy,1400);
    assert.ok(road.outerDelivery-road.outerSpawns[0].energy>plain.outerDelivery-plain.outerSpawns[0].energy);
});
