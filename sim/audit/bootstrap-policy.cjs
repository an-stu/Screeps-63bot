// Experimental, sim-only. No normal carrier body or production module is modified.
function bootstrapRoadBody(parts, state) {
    if (!state.builderNeeded || state.stockRecovery || !state.unserved || state.otherBootstrap
        || !state.routeReady || !state.hasRoadSite || !state.safe || !state.homeCarrier) return null;
    const [work, carry, move] = parts;
    if (state.waiting < Math.min(1000, carry * 100)
        || state.available < work * 100 + (carry + move) * 50) return null;
    return [...Array(work).fill('work'), ...Array(carry).fill('carry'), ...Array(move).fill('move')];
}

function withBootstrapRoadBody(bundle, parts) {
    if (parts && (parts.length !== 3 || !parts.every(n => Number.isInteger(n) && n > 0)
        || parts.reduce((a,b) => a+b, 0) > 50 || parts[0] < 2 || parts[1] < 4)) {
        throw new Error('Use a valid first-car body: --first-car=WORK,CARRY,MOVE');
    }
    const start = bundle.indexOf('    trySpawnOuterHarCarrier(roomName, spawnRoom) {');
    const stop = bundle.indexOf('\n    },', start);
    if (start < 0 || stop < 0) throw new Error('Production carrier dispatch method not found');
    let method = bundle.slice(start, stop);
    function once(before, after) {
        if (method.split(before).length !== 2) throw new Error('First-car anchor changed: '+before);
        method = method.replace(before, after);
    }
    const shipped='const carrierBody=bootstrapBody || (';
    if (method.includes(shipped)) {
        const body=parts?.flatMap((n,i)=>Array(n).fill(['work','carry','move'][i]));
        const cost=parts ? parts[0]*100+(parts[1]+parts[2])*50 : 0;
        const override=body
            ? `if (bootstrapBody) bootstrapBody=spawnAvail>=${cost}?${JSON.stringify(body)}:undefined;`
            : 'bootstrapBody=undefined;';
        once(shipped,`${override}\n                    ${shipped}`);
        return bundle.slice(0,start)+method+bundle.slice(stop);
    }
    if (!parts) return bundle;
    once('const carrierBody=needsBuilder ? ', `const bootBody=needsBuilder && !stockRecovery && !physical.length && !assigned.size
                        && targetName !== spawnRoom.name && data.roadPathStr && Game.rooms[targetName]?.controller
                        && spawnRoom.creeps('carrier', false).length
                        && !spawnRoom._outerBootstrapQueued && !roomCarriers.some(c=>c.headTask?.()?.bootstrapRoad)
                        && (${bootstrapRoadBody.toString()})(${JSON.stringify(parts)}, {
                            builderNeeded: needsBuilder, stockRecovery, unserved: true, otherBootstrap: false,
                            routeReady: true, hasRoadSite: hasRoadSites(), homeCarrier: true,
                            safe: !pro.outerRetreatCheck(targetName) && !Game.rooms[targetName].find(FIND_HOSTILE_CREEPS).length,
                            waiting: Game.getObjectById(data.container)?.store?.[RESOURCE_ENERGY] || 0,
                            available: spawnAvail,
                        });
                    const carrierBody=bootBody || (needsBuilder ? `);
    once(': pro.getOuterHarCarrierBodyConfig(bodyBudget,maxPart,carrierTargetCarry);',
        ': pro.getOuterHarCarrierBodyConfig(bodyBudget,maxPart,carrierTargetCarry));');
    once('let tasks = pro.generatorOuterHarCarryTask(data)', 'let tasks = pro.generatorOuterHarCarryTask(data)\n                    if (bootBody) tasks[0].bootstrapRoad = true;');
    once('spawnedForMine=true;', `spawnedForMine=true;
                        if (bootBody) {
                            spawnRoom._outerBootstrapQueued=true;
                            const audit=Memory.__audit;
                            if (audit && !audit.first.bootstrapSpawn) audit.first.bootstrapSpawn={t:Game.time,name:spawned,room:targetName,body:bootBody.length,energy:carrierCost};
                        }`);
    return bundle.slice(0,start)+method+bundle.slice(stop);
}

module.exports = {bootstrapRoadBody, withBootstrapRoadBody};
