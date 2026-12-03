const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const {bootstrapRoadBody,withBootstrapRoadBody}=require('./bootstrap-policy.cjs');

const parts=[4,8,12];
const ready={builderNeeded:true,stockRecovery:false,unserved:true,otherBootstrap:false,
    routeReady:true,hasRoadSite:true,safe:true,homeCarrier:true,waiting:2000,available:1400};

test('the first construction vehicle fits the exact cold-start budget',()=>{
    const body=bootstrapRoadBody(parts,ready);
    assert.equal(body.length,24);
    assert.equal(body.filter(p=>p==='work').length,4);
    assert.equal(bootstrapRoadBody(parts,{...ready,available:1399}),null);
    assert.equal(bootstrapRoadBody(parts,{...ready,waiting:799}),null);
});
test('finished, unseen, and already-served routes do not get a second WORK body',()=>{
    for(const [flag,value] of Object.entries({builderNeeded:false,unserved:false,otherBootstrap:true,
        routeReady:false,hasRoadSite:false,safe:false,homeCarrier:false,stockRecovery:true})) {
        assert.equal(bootstrapRoadBody(parts,{...ready,[flag]:value}),null,flag);
    }
});
test('the probe patches only production first-car selection after the keeper/upgrader/spawn gates',()=>{
    const source=readFileSync(path.resolve(__dirname,'../../modules/station_sources.js'),'utf8');
    const changed=withBootstrapRoadBody(source,parts);
    const start=source.indexOf('    trySpawnOuterHarCarrier(roomName, spawnRoom) {');
    const end=source.indexOf('\n    },',start);
    const mutation=changed.slice(start,changed.indexOf('\n    },',start));
    assert.equal(source.slice(0,start),changed.slice(0,start));
    assert.equal(source.slice(end),changed.slice(changed.indexOf('\n    },',start)));
    const bodyAnchor=mutation.indexOf('const carrierBody=');
    for(const gate of ['if (fleetFull())','if (needsUpgrader','if (!hasFreeSpawn())']) {
        assert.ok(mutation.indexOf(gate)>=0&&mutation.indexOf(gate)<bodyAnchor,gate);
    }
    assert.throws(()=>withBootstrapRoadBody(source,[8,25,25]),/valid first-car body/);
    assert.throws(()=>withBootstrapRoadBody(source,[2,10,0]),/valid first-car body/);
});
