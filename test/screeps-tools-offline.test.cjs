const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../scripts/screeps-tools.mjs');

test('offline body stats match the 4W/8C/6M corridor simulation', async () => {
    const {inspectBody} = await load();
    const r = inspectBody({work:4,carry:8,move:6},6);
    assert.deepEqual([r.totalCost,r.totalParts,r.spawnTicks,r.capacity,r.build],[1100,18,54,400,20]);
    assert.deepEqual(r.moveTicksPerTile,{empty:{road:1,plain:1,swamp:4},full:{road:1,plain:2,swamp:10}});
    assert.deepEqual(r.theoreticalHive,{rcl:6,capacity:2300,fitsRoomCapacity:true});
    assert.equal(inspectBody([{type:'carry',count:25,boost:'XKH2O'},{type:'move',count:25}]).capacity,5000);
});

test('body calculator rejects malformed and over-cap bodies and does not guess mixed TOUGH EHP', async () => {
    const {inspectBody} = await load();
    assert.throws(()=>inspectBody({work:30,move:21}),/1–50/);
    assert.throws(()=>inspectBody({work:1.5}),/integer/);
    assert.throws(()=>inspectBody([{type:'work',count:2,boost:'XKH2O'}]),/invalid for work/);
    assert.throws(()=>inspectBody({work:4},9),/RCL/);
    assert.equal(inspectBody([{type:'tough',count:2,boost:'XGHO2'},{type:'tough',count:1}]).effectiveHp,null);
    assert.equal(inspectBody({work:1}).moveTicksPerTile.empty.road,null);
});

test('public sweeps keep exact rooms, leave PvP as hints, and never forward credentials', async () => {
    const {getPublicAlerts} = await load();
    const used=[];
    const fetchImpl=async (url,options)=>{
        used.push([url.href,options.headers,options.redirect]);
        if(url.pathname.endsWith('/nukes')) return Response.json({ok:1,nukes:{shard2:[
            {_id:'n1',room:'W31N51',x:38,y:37,landTime:78600390,launchRoomName:'W34N53'},
            {_id:'other',room:'W30N51',landTime:78600390}],shard3:[{room:'W31N51',landTime:18}]}});
        return Response.json({ok:1,pvp:{shard2:{time:78563126,rooms:[{_id:'W31N51',lastPvpTime:78563000},{_id:'W1N1',lastPvpTime:78563126}]}}});
    };
    const result=await getPublicAlerts('shard2',['W31N51','W31N51'],{fetchImpl,interval:666});
    assert.deepEqual(result.rooms,['W31N51']);
    assert.deepEqual(result.nukes,[{id:'n1',room:'W31N51',x:38,y:37,landTime:78600390,launchRoom:'W34N53'}]);
    assert.deepEqual(result.pvpHints,[{room:'W31N51',lastPvpTime:78563000}]);
    assert.deepEqual(result.shardReported,{nukes:true,pvp:true});
    assert.match(result.evidence,/Candidate events only/);
    assert.deepEqual(used,[
        ['https://screeps.com/api/experimental/nukes',{accept:'application/json'},'error'],
        ['https://screeps.com/api/experimental/pvp?interval=666',{accept:'application/json'},'error'],
    ]);
});

test('failed and unreported feeds remain distinct from a clean room snapshot', async () => {
    const {getPublicAlerts} = await load();
    const fetchImpl=async url=>url.pathname.endsWith('/nukes')
        ? Response.json({ok:1,nukes:{shard1:[]}}) : new Response('',{status:503});
    const result=await getPublicAlerts('shard2',['W31N51'],{fetchImpl});
    assert.deepEqual(result.shardReported,{nukes:false,pvp:false});
    assert.deepEqual(result.nukes,[]);
    assert.deepEqual(result.errors,{pvp:'PvP feed unavailable'});
    await assert.rejects(getPublicAlerts('https://evil.test',['W31N51'],{fetchImpl}),/Supply a shard/);
    await assert.rejects(getPublicAlerts('shard2',['W31N51'],{fetchImpl,interval:0}),/Interval/);
});
