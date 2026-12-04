#!/usr/bin/env node
// Fast deterministic, discrete-tick fleet/queue model. This is deliberately
// NOT Screeps MMO or engine simulation: paths are fixed, movement is a declared
// multiplier, and source replenishment is a periodic energy-rate equivalent.
// Use Screeps-Simulation for the eventual body/path/intent validation.

const fs = require("node:fs");
const path = require("node:path");

const MAX_BODY_PARTS = 50;
const MAX_CARRY_PARTS = 33;
const CREEP_LIFE = 1500;
const CARRY_CAPACITY = 50;
const PART_COST = 50;

const POLICIES = [
    {key:"calc-margin", label:"calculated +10%", kind:"calculated", marginPct:0.10, guardExtra:false, maxCarry:MAX_CARRY_PARTS, moveOffset:0, travelFactor:1},
    {key:"calc-margin-guarded", label:"+10%, gate extra at 75%", kind:"calculated", marginPct:0.10, guardExtra:true, maxCarry:MAX_CARRY_PARTS, moveOffset:0, travelFactor:1},
    {key:"calc-exact", label:"calculated, no margin", kind:"calculated", marginPct:0, guardExtra:false, maxCarry:MAX_CARRY_PARTS, moveOffset:0, travelFactor:1},
    {key:"greedy-small", label:"greedy small (10C max)", kind:"greedy", marginPct:0, guardExtra:false, maxCarry:10, moveOffset:0, travelFactor:1},
    {key:"greedy-large", label:"greedy large (33C max)", kind:"greedy", marginPct:0, guardExtra:false, maxCarry:MAX_CARRY_PARTS, moveOffset:0, travelFactor:1},
    {key:"greedy-large-guarded", label:"large, gate overlap at 75%", kind:"greedy", marginPct:0, guardExtra:true, maxCarry:MAX_CARRY_PARTS, moveOffset:0, travelFactor:1},
    {key:"greedy-split", label:"greedy split (15C max)", kind:"greedy", marginPct:0, guardExtra:false, maxCarry:15, moveOffset:0, travelFactor:1},
    {key:"greedy-large-minus-move", label:"large, -1 MOVE", kind:"greedy", marginPct:0, guardExtra:false, maxCarry:MAX_CARRY_PARTS, moveOffset:-1, travelFactor:1.15},
    {key:"greedy-large-plus-move", label:"large, +1 MOVE", kind:"greedy", marginPct:0, guardExtra:false, maxCarry:32, moveOffset:1, travelFactor:0.90},
];

const DEFAULT_CONFIG = {
    name:"fleet-queue-audit",
    ticks:12000,
    seed:63,
    spawnCount:2,
    roomLevel:7,
    // Home energy is an abstract room reserve, not only spawn+extension energy.
    // The supplied live snapshot had 92,793 available; core jobs below are
    // separately funded so slot contention is not confounded with that reserve.
    homeEnergyCapacity:1000000,
    homeEnergyStart:92793,
    containerCapacity:2000,
    sourceRates:[5, 10, 40 / 3],
    coreBacklogPct:[0, 75, 95],
    prespawnTicks:[100, 50, 35],
    coreJobParts:25,
    coreJobEnergy:1250,
    coreEnergyMode:"funded",
    extraCoverageThreshold:0.75,
    returnLoadMargin:50,
    maxBodyParts:MAX_BODY_PARTS,
    maxCarryParts:MAX_CARRY_PARTS,
    profiles:[
        {
            name:"E51S29-live",
            rates:[5, 10, 40 / 3],
            mines:[
                {id:"mine-1", routeLength:96, pathTime:103, containerStart:12},
                {id:"mine-2", routeLength:43, pathTime:46, containerStart:84},
                {id:"mine-3", routeLength:111, pathTime:117, containerStart:402},
                {id:"mine-4", routeLength:136, pathTime:144, containerStart:1612},
            ],
        },
        {
            name:"far-100x4", rates:[10],
            mines:Array.from({length:4}, (_,i) => ({
                id:`far100-${i+1}`, routeLength:100, pathTime:108, containerStart:[12,84,402,1612][i],
            })),
        },
        {
            name:"far-150x4", rates:[10],
            mines:Array.from({length:4}, (_,i) => ({
                id:`far150-${i+1}`, routeLength:150, pathTime:161, containerStart:[12,84,402,1612][i],
            })),
        },
    ],
};

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

function ceilDiv(a, b) { return Math.ceil(a / b); }

function normalizeProfile(profile, globalCapacity) {
    assert(profile && typeof profile.name === "string", "each profile needs a name");
    assert(Array.isArray(profile.mines) && profile.mines.length > 0, `${profile.name}: mines must be a non-empty array`);
    const ids = new Set();
    const mines = profile.mines.map((raw, index) => {
        const id = String(raw.id ?? `mine-${index + 1}`);
        assert(!ids.has(id), `${profile.name}: duplicate mine id ${id}`);
        ids.add(id);
        const routeLength = Number(raw.routeLength ?? raw.distance ?? raw.pathTime);
        const pathTime = Number(raw.pathTime ?? raw.routeLength ?? raw.distance);
        const containerCapacity = Number(raw.containerCapacity ?? globalCapacity);
        const containerStart = Number(raw.containerStart ?? raw.initialContainer ?? 0);
        assert(Number.isFinite(routeLength) && routeLength > 0, `${profile.name}/${id}: routeLength must be positive`);
        assert(Number.isFinite(pathTime) && pathTime > 0, `${profile.name}/${id}: pathTime must be positive`);
        assert(Number.isFinite(containerCapacity) && containerCapacity > 0, `${profile.name}/${id}: containerCapacity must be positive`);
        assert(Number.isFinite(containerStart) && containerStart >= 0, `${profile.name}/${id}: containerStart must be non-negative`);
        const rateMultiplier = Number(raw.rateMultiplier ?? 1);
        assert(Number.isFinite(rateMultiplier) && rateMultiplier >= 0, `${profile.name}/${id}: rateMultiplier must be non-negative`);
        return {id, routeLength, pathTime, containerCapacity, containerStart:Math.min(containerStart,containerCapacity), rateMultiplier};
    });
    const rates = (profile.rates || []).map(Number);
    assert(rates.every(value => Number.isFinite(value) && value >= 0), `${profile.name}: rates must be non-negative`);
    return {...profile, mines, rates};
}

function makeBody(requestedCarry, policy, config) {
    let carry = Math.min(Math.floor(requestedCarry), config.maxCarryParts, policy.maxCarry);
    while (carry > 0) {
        const move = Math.max(1, Math.ceil(carry / 2) + policy.moveOffset);
        if (carry + move <= config.maxBodyParts && carry <= MAX_CARRY_PARTS) {
            const parts = carry + move;
            return {
                carryParts:carry,
                moveParts:move,
                bodyParts:parts,
                capacity:carry * CARRY_CAPACITY,
                cost:parts * PART_COST,
                spawnTicks:parts * 3,
            };
        }
        carry -= 1;
    }
    return null;
}

function calculatedTargets(demand, maxCarry, marginPct) {
    const bodyCount = Math.max(1, ceilDiv(demand, maxCarry));
    const perBody = ceilDiv(demand, bodyCount);
    const withMarginPerBody = marginPct > 0 ? Math.ceil(perBody * (1 + marginPct)) : perBody;
    const margin = marginPct > 0 ? withMarginPerBody * bodyCount : demand;
    return {base:demand, margin, bodyCount, perBody, withMarginPerBody};
}

function makeRng(seed) {
    let state = (Number(seed) >>> 0) || 0x9e3779b9;
    return () => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return state >>> 0;
    };
}

function newScenario({config, profile, rate, backlogPct, prespawnTicks, policy}) {
    const rng = makeRng(config.seed);
    const mines = profile.mines.map((mine, index) => {
        const mineRate = Number.isFinite(mine.rate) ? mine.rate : rate * mine.rateMultiplier;
        assert(mineRate >= 0 && Number.isFinite(mineRate), `${profile.name}/${mine.id}: bad rate`);
        const demand = Math.ceil((mine.pathTime * 2 * mineRate) / CARRY_CAPACITY);
        const target = calculatedTargets(demand, Math.min(config.maxCarryParts, policy.maxCarry), policy.marginPct);
        return {
            ...mine,
            rate:mineRate,
            demandCarry:Math.max(0,demand),
            marginTargetCarry:Math.max(0,target.margin),
            calculatedBodyCarry:Math.max(0,target.withMarginPerBody),
            productionFraction:0,
            buffer:mine.containerStart,
            produced:0,
            overflow:0,
            withdrawn:0,
            sourceWaitTicks:0,
            saturationTicks:0,
            tieRank:rng(),
            pending:false,
            deferredExtraTicks:0,
            deferredExtraCarry:0,
        };
    });
    return {
        config, profile, rate, backlogPct, prespawnTicks, policy, mines,
        ticks:config.ticks,
        homeEnergy:Math.min(config.homeEnergyStart,config.homeEnergyCapacity),
        homeEnergyStart:Math.min(config.homeEnergyStart,config.homeEnergyCapacity),
        pendingHomeCredit:0,
        homeOverflow:0,
        fleetSpawnCost:0,
        coreSpawnCost:0,
        fleetQueue:[],
        coreQueue:[],
        coreCredit:0,
        spawns:Array.from({length:config.spawnCount}, (_,index) => ({id:index, job:null})),
        carriers:[],
        nextFleetRequestId:1,
        nextCoreJobId:1,
        coreJobsArrived:0,
        coreJobsStarted:0,
        coreJobsCompleted:0,
        coreQueueMax:0,
        coreQueueJobTicks:0,
        coreStarvedTicks:0,
        coreEnergyWaitTicks:0,
        coreEnergyWaitSlotTicks:0,
        fleetRequests:0,
        fleetSpawnStarts:0,
        fleetSpawnReady:0,
        fleetSpawnWaitTicks:0,
        fleetSpawnBlockedTicks:0,
        fleetEnergyWaitTicks:0,
        fleetEnergyWaitSlotTicks:0,
        fleetSpawnBusySlotTicks:0,
        coreBusySlotTicks:0,
        fleetSpawnWaitSamples:[],
        bodyPartsSpawned:0,
        carryPartsSpawned:0,
        movePartsSpawned:0,
        deliveries:0,
        deliveredEnergy:0,
        loadedTrips:0,
        expiredCarriers:0,
        expiredWithCargo:0,
        lostCargo:0,
        activeAtEnd:0,
        waitAtEnd:0,
        seed:config.seed,
    };
}

function spawnTravelTicks(mine, policy) {
    return Math.max(1, Math.ceil(mine.pathTime * policy.travelFactor));
}

function coverageCarry(scenario, mine) {
    let count = 0;
    for (const carrier of scenario.carriers) {
        if (carrier.mineId !== mine.id || carrier.status === "dead" || carrier.status === "retiring") continue;
        if (carrier.status === "spawning") {
            count += carrier.carryParts;
            continue;
        }
        const threshold = carrier.spawnTicks + carrier.travelTicks + scenario.prespawnTicks;
        if (carrier.ttl > threshold) count += carrier.carryParts;
    }
    return count;
}

function physicalCarry(scenario, mine) {
    return scenario.carriers
        .filter(carrier => carrier.mineId === mine.id && carrier.status !== "dead" && carrier.status !== "retiring")
        .reduce((sum,carrier) => sum + carrier.carryParts,0);
}

function enqueueFleetRequests(scenario, tick) {
    const {policy} = scenario;
    for (const mine of scenario.mines) {
        if (mine.pending || mine.demandCarry <= 0) continue;
        const covered = coverageCarry(scenario, mine);
        const target = policy.marginPct > 0 ? mine.marginTargetCarry : mine.demandCarry;
        const gap = target - covered;
        if (gap <= 0) continue;
        const plannedCarry = policy.kind === "calculated" ? mine.calculatedBodyCarry : policy.maxCarry;
        let requestedCarry = Math.min(gap, policy.maxCarry, plannedCarry);
        if (policy.guardExtra && mine.buffer / mine.containerCapacity < scenario.config.extraCoverageThreshold) {
            const hasPhysicalBaseCoverage = physicalCarry(scenario,mine) >= mine.demandCarry;
            if (hasPhysicalBaseCoverage) {
                requestedCarry = 0; // keep planned body sizing; defer only its early overlap
                mine.deferredExtraTicks += 1;
                mine.deferredExtraCarry = Math.max(mine.deferredExtraCarry,gap);
            }
        }
        if (requestedCarry <= 0) continue;
        const body = makeBody(requestedCarry, policy, scenario.config);
        assert(body && body.carryParts > 0, `${policy.key}: could not make a body for ${mine.id} gap ${gap}`);
        const request = {
            id:scenario.nextFleetRequestId++,
            mineId:mine.id,
            requestedAt:tick,
            body,
            policyKey:policy.key,
            tieRank:mine.tieRank,
        };
        scenario.fleetQueue.push(request);
        mine.pending = true;
        scenario.fleetRequests += 1;
    }
}

function completeSpawns(scenario, tick) {
    for (const spawn of scenario.spawns) {
        const job = spawn.job;
        if (!job || tick < job.finishAt) continue;
        if (job.kind === "core") {
            scenario.coreJobsCompleted += 1;
        } else {
            const carrier = job.carrier;
            carrier.status = "outbound";
            carrier.readyAt = tick;
            carrier.ttl = CREEP_LIFE;
            carrier.remaining = carrier.travelTicks;
            scenario.fleetSpawnReady += 1;
        }
        spawn.job = null;
    }
}

function addSourceEnergy(scenario) {
    for (const mine of scenario.mines) {
        const exact = mine.productionFraction + mine.rate;
        const produced = Math.floor(exact + 1e-10);
        mine.productionFraction = exact - produced;
        mine.produced += produced;
        const accepted = Math.min(produced, mine.containerCapacity - mine.buffer);
        mine.buffer += accepted;
        mine.overflow += produced - accepted;
        if (mine.buffer / mine.containerCapacity >= scenario.config.extraCoverageThreshold) mine.saturationTicks += 1;
    }
}

function scheduleCoreDemand(scenario, tick) {
    if (scenario.backlogPct <= 0) return;
    // Queue job-work at the requested aggregate share of real spawn-slot time.
    // Jobs themselves occupy a spawn for coreJobParts*3 ticks; this produces
    // an actual FIFO queue, rather than randomly blocking a percentage of ticks.
    const jobTicks = scenario.config.coreJobParts * 3;
    scenario.coreCredit += (scenario.backlogPct / 100) * scenario.spawns.length;
    while (scenario.coreCredit >= jobTicks) {
        scenario.coreCredit -= jobTicks;
        scenario.coreQueue.push({id:scenario.nextCoreJobId++, requestedAt:tick});
        scenario.coreJobsArrived += 1;
    }
    scenario.coreQueueMax = Math.max(scenario.coreQueueMax, scenario.coreQueue.length);
}

function expireCarrier(scenario, carrier) {
    if (carrier.status === "dead") return;
    scenario.expiredCarriers += 1;
    if (carrier.cargo > 0) {
        scenario.expiredWithCargo += 1;
        scenario.lostCargo += carrier.cargo;
        carrier.cargo = 0;
    }
    carrier.status = "dead";
}

function progressCarriers(scenario, tick) {
    for (const carrier of scenario.carriers) {
        if (carrier.status === "dead" || carrier.status === "spawning" || tick < carrier.readyAt) continue;
        carrier.ttl = CREEP_LIFE - (tick - carrier.readyAt);
        if (carrier.ttl <= 0) {
            expireCarrier(scenario, carrier);
            continue;
        }
        const mine = scenario.mines.find(item => item.id === carrier.mineId);
        switch (carrier.status) {
            case "outbound":
                carrier.remaining -= 1;
                if (carrier.remaining <= 0) carrier.status = "atMine";
                break;
            case "atMine":
                if (carrier.ttl <= carrier.travelTicks + scenario.config.returnLoadMargin) {
                    carrier.status = "retiring";
                    break;
                }
                if (mine.buffer <= 0) {
                    mine.sourceWaitTicks += 1;
                    break;
                }
                carrier.cargo = Math.min(carrier.capacity, mine.buffer);
                mine.buffer -= carrier.cargo;
                mine.withdrawn += carrier.cargo;
                scenario.loadedTrips += 1;
                carrier.status = "returning";
                carrier.remaining = carrier.travelTicks;
                break;
            case "returning":
                carrier.remaining -= 1;
                if (carrier.remaining <= 0) carrier.status = "atHome";
                break;
            case "atHome": {
                if (carrier.cargo > 0) {
                    scenario.deliveries += 1;
                    scenario.deliveredEnergy += carrier.cargo;
                    scenario.pendingHomeCredit += carrier.cargo;
                    carrier.cargo = 0;
                }
                if (carrier.ttl > (2 * carrier.travelTicks + scenario.config.returnLoadMargin)) {
                    carrier.status = "outbound";
                    carrier.remaining = carrier.travelTicks;
                } else carrier.status = "retiring";
                break;
            }
            case "retiring":
                break;
            default:
                throw new Error(`unknown carrier state ${carrier.status}`);
        }
    }
}

function applyHomeCredit(scenario) {
    const credit = scenario.pendingHomeCredit;
    scenario.pendingHomeCredit = 0;
    if (credit <= 0) return;
    const accepted = Math.min(credit, scenario.config.homeEnergyCapacity - scenario.homeEnergy);
    scenario.homeEnergy += accepted;
    scenario.homeOverflow += credit - accepted;
}

function startCoreJob(scenario, spawn, tick) {
    const job = scenario.coreQueue[0];
    if (!job) return false;
    if (scenario.config.coreEnergyMode === "shared" && scenario.homeEnergy < scenario.config.coreJobEnergy) return false;
    scenario.coreQueue.shift();
    const duration = scenario.config.coreJobParts * 3;
    if (scenario.config.coreEnergyMode === "shared") scenario.homeEnergy -= scenario.config.coreJobEnergy;
    scenario.coreSpawnCost += scenario.config.coreJobEnergy;
    scenario.coreJobsStarted += 1;
    spawn.job = {kind:"core", startTick:tick, finishAt:tick + duration, spawnTicks:duration, cost:scenario.config.coreJobEnergy};
    return true;
}

function startFleetJob(scenario, spawn, tick, index) {
    const request = scenario.fleetQueue[index];
    if (!request) return false;
    if (scenario.homeEnergy < request.body.cost) return false;
    scenario.fleetQueue.splice(index,1);
    const mine = scenario.mines.find(item => item.id === request.mineId);
    mine.pending = false;
    const travelTicks = spawnTravelTicks(mine, scenario.policy);
    const carrier = {
        mineId:mine.id,
        status:"spawning",
        carryParts:request.body.carryParts,
        moveParts:request.body.moveParts,
        bodyParts:request.body.bodyParts,
        spawnTicks:request.body.spawnTicks,
        capacity:request.body.capacity,
        cost:request.body.cost,
        travelTicks,
        ttl:null,
        cargo:0,
        requestId:request.id,
        requestedAt:request.requestedAt,
        spawnStartedAt:tick,
        spawnReadyAt:tick + request.body.spawnTicks,
    };
    scenario.carriers.push(carrier);
    scenario.homeEnergy -= request.body.cost;
    scenario.fleetSpawnCost += request.body.cost;
    scenario.fleetSpawnStarts += 1;
    scenario.bodyPartsSpawned += request.body.bodyParts;
    scenario.carryPartsSpawned += request.body.carryParts;
    scenario.movePartsSpawned += request.body.moveParts;
    scenario.fleetSpawnWaitSamples.push(tick - request.requestedAt);
    spawn.job = {
        kind:"fleet", startTick:tick, finishAt:tick + request.body.spawnTicks,
        spawnTicks:request.body.spawnTicks, cost:request.body.cost, carrier,
    };
    return true;
}

function scheduleSpawns(scenario, tick) {
    let coreStarted = 0, fleetStarted = 0;
    let coreEnergyBlockedSlots = 0, fleetEnergyBlockedSlots = 0;
    for (const request of scenario.fleetQueue) {
        if (request.body.cost > scenario.homeEnergy) scenario.fleetEnergyWaitTicks += 1;
    }
    for (const spawn of scenario.spawns) {
        if (spawn.job) continue;
        if (scenario.coreQueue.length > 0) {
            if (startCoreJob(scenario,spawn,tick)) coreStarted += 1;
            else coreEnergyBlockedSlots += 1;
            continue; // strict shared core-queue priority: an unaffordable head blocks this slot
        }
        if (!scenario.fleetQueue.length) continue;
        let ordered = scenario.fleetQueue
            .map((job,index) => ({job,index}))
            .sort((a,b) => a.job.requestedAt - b.job.requestedAt || a.job.tieRank - b.job.tieRank);
        let started = false;
        for (const entry of ordered) {
            if (entry.job.body.cost > scenario.homeEnergy) {
                continue;
            }
            if (startFleetJob(scenario,spawn,tick,entry.index)) {
                fleetStarted += 1;
                started = true;
                break;
            }
        }
        if (!started && scenario.fleetQueue.length) fleetEnergyBlockedSlots += 1;
    }
    // Waiting metrics distinguish queued work from an occupied physical spawn.
    scenario.fleetSpawnWaitTicks += scenario.fleetQueue.length;
    scenario.coreQueueJobTicks += scenario.coreQueue.length;
    if (scenario.coreQueue.length && coreStarted === 0) scenario.coreStarvedTicks += 1;
    if (coreEnergyBlockedSlots > 0) {
        scenario.coreEnergyWaitTicks += 1;
        scenario.coreEnergyWaitSlotTicks += coreEnergyBlockedSlots;
    }
    scenario.fleetEnergyWaitSlotTicks += fleetEnergyBlockedSlots;
    if (scenario.fleetQueue.length && fleetStarted === 0) scenario.fleetSpawnBlockedTicks += 1;
}

function countSlotUse(scenario) {
    for (const spawn of scenario.spawns) {
        if (!spawn.job) continue;
        if (spawn.job.kind === "core") scenario.coreBusySlotTicks += 1;
        else scenario.fleetSpawnBusySlotTicks += 1;
    }
}

function runScenario({config, profile, rate, backlogPct, prespawnTicks, policy}) {
    const scenario = newScenario({config,profile,rate,backlogPct,prespawnTicks,policy});
    for (let tick = 0; tick < scenario.ticks; tick += 1) {
        completeSpawns(scenario,tick);
        if (scenario.pendingHomeCredit > 0) applyHomeCredit(scenario);
        scheduleCoreDemand(scenario,tick);
        addSourceEnergy(scenario);
        progressCarriers(scenario,tick);
        enqueueFleetRequests(scenario,tick);
        scheduleSpawns(scenario,tick);
        countSlotUse(scenario);
    }
    // A transfer issued on the final modeled tick is included in the endpoint
    // balance even though the next tick (when it would become spendable) was
    // outside this horizon.
    if (scenario.pendingHomeCredit > 0) applyHomeCredit(scenario);

    const sourceStart = scenario.mines.reduce((sum,mine) => sum + mine.containerStart,0);
    const sourceProduced = scenario.mines.reduce((sum,mine) => sum + mine.produced,0);
    const sourceWithdrawn = scenario.mines.reduce((sum,mine) => sum + mine.withdrawn,0);
    const sourceOverflow = scenario.mines.reduce((sum,mine) => sum + mine.overflow,0);
    const sourceEnd = scenario.mines.reduce((sum,mine) => sum + mine.buffer,0);
    const sourceBalanceError = sourceStart + sourceProduced - sourceWithdrawn - sourceOverflow - sourceEnd;
    const chargedCoreEnergy = config.coreEnergyMode === "shared" ? scenario.coreSpawnCost : 0;
    const homeBalanceError = scenario.homeEnergyStart + scenario.deliveredEnergy
        - scenario.homeEnergy - scenario.homeOverflow - scenario.fleetSpawnCost - chargedCoreEnergy;
    const alive = scenario.carriers.filter(carrier => carrier.status !== "dead");
    scenario.activeAtEnd = alive.length;
    scenario.waitAtEnd = scenario.fleetQueue.length;
    assert(Math.abs(sourceBalanceError) < 1e-6, `source balance mismatch: ${sourceBalanceError}`);
    assert(Math.abs(homeBalanceError) < 1e-6, `home balance mismatch: ${homeBalanceError}`);
    assert(scenario.bodyPartsSpawned <= scenario.fleetSpawnStarts * config.maxBodyParts,
        "invalid carrier body accounting");
    assert(scenario.fleetSpawnStarts + scenario.coreJobsStarted <= scenario.ticks * scenario.spawns.length,
        "spawn starts exceeded physical slots");

    const waitSamples = scenario.fleetSpawnWaitSamples;
    const avgSpawnWait = waitSamples.length ? waitSamples.reduce((sum,n) => sum+n,0) / waitSamples.length : 0;
    const maxSpawnWait = waitSamples.length ? Math.max(...waitSamples) : 0;
    const busyDenom = scenario.ticks * scenario.spawns.length;
    const output = {
        profile:profile.name,
        snapshotSource:profile.snapshotSource || null,
        rate:Number(rate.toFixed(4)),
        coreBacklogPct:backlogPct,
        prespawnTicks,
        policy:policy.key,
        policyLabel:policy.label,
        policyMove:{offset:policy.moveOffset, travelFactor:policy.travelFactor},
        ticks:scenario.ticks,
        seed:scenario.seed,
        mines:scenario.mines.map(mine => ({
            id:mine.id, routeLength:mine.routeLength, pathTime:mine.pathTime, rate:mine.rate,
            demandCarry:mine.demandCarry, marginTargetCarry:mine.marginTargetCarry,
            initialContainer:mine.containerStart, endingContainer:Math.round(mine.buffer),
            produced:mine.produced, sourceOverflow:mine.overflow, withdrawn:mine.withdrawn,
            sourceWaitTicks:mine.sourceWaitTicks, saturationTicks:mine.saturationTicks,
            deferredExtraTicks:mine.deferredExtraTicks, deferredExtraCarry:mine.deferredExtraCarry,
        })),
        source:{
            produced:sourceProduced, withdrawn:sourceWithdrawn, overflow:sourceOverflow,
            endingBuffer:sourceEnd, sourceWaitTicks:scenario.mines.reduce((sum,mine) => sum+mine.sourceWaitTicks,0),
            saturationTicks:scenario.mines.reduce((sum,mine) => sum+mine.saturationTicks,0),
            balanceError:sourceBalanceError,
        },
        delivery:{
            grossEnergy:scenario.deliveredEnergy,
            deliveries:scenario.deliveries,
            loadedTrips:scenario.loadedTrips,
            homeOverflow:scenario.homeOverflow,
            netAfterFleetSpawn:scenario.deliveredEnergy-scenario.fleetSpawnCost,
            netAfterAllSpawnEstimate:scenario.deliveredEnergy-scenario.fleetSpawnCost-scenario.coreSpawnCost,
            homeEnergyEnd:scenario.homeEnergy,
            lostCargo:scenario.lostCargo,
        },
        fleetSpawn:{
            requested:scenario.fleetRequests, started:scenario.fleetSpawnStarts, ready:scenario.fleetSpawnReady,
            queueEnd:scenario.fleetQueue.length, queueJobTicks:scenario.fleetSpawnWaitTicks,
            blockedTicks:scenario.fleetSpawnBlockedTicks, energyWaitTicks:scenario.fleetEnergyWaitTicks,
            energyWaitSlotTicks:scenario.fleetEnergyWaitSlotTicks,
            avgRequestWaitTicks:Number(avgSpawnWait.toFixed(2)), maxRequestWaitTicks:maxSpawnWait,
            busySlotTicks:scenario.fleetSpawnBusySlotTicks,
            utilizationPct:Number((100*scenario.fleetSpawnBusySlotTicks/busyDenom).toFixed(2)),
            carrierEnergy:scenario.fleetSpawnCost, bodyParts:scenario.bodyPartsSpawned,
            carryParts:scenario.carryPartsSpawned, moveParts:scenario.movePartsSpawned,
        },
        core:{
            jobsArrived:scenario.coreJobsArrived, started:scenario.coreJobsStarted, completed:scenario.coreJobsCompleted,
            queueEnd:scenario.coreQueue.length, queueMax:scenario.coreQueueMax,
            queueJobTicks:scenario.coreQueueJobTicks, starvedTicks:scenario.coreStarvedTicks,
            energyWaitTicks:scenario.coreEnergyWaitTicks, energyWaitSlotTicks:scenario.coreEnergyWaitSlotTicks,
            busySlotTicks:scenario.coreBusySlotTicks,
            actualSlotUtilizationPct:Number((100*scenario.coreBusySlotTicks/busyDenom).toFixed(2)),
            estimatedEnergy:scenario.coreSpawnCost,
            energyMode:config.coreEnergyMode,
        },
        carriers:{
            expired:scenario.expiredCarriers, expiredWithCargo:scenario.expiredWithCargo,
            activeAtEnd:scenario.activeAtEnd, pendingRequests:scenario.waitAtEnd,
        },
        homeEnergyBalanceError:homeBalanceError,
    };
    return output;
}

function buildCases(config, smoke = false) {
    const profiles = config.profiles.map(profile => normalizeProfile(profile,config.containerCapacity));
    const policies = config.policies
        ? config.policies.map(input => {
            if (typeof input === "string") {
                const found = POLICIES.find(policy => policy.key === input);
                assert(found, `unknown policy ${input}`);
                return found;
            }
            assert(input && typeof input === "object" && typeof input.key === "string",
                "custom policy entries need a key");
            const policy = {
                key:input.key, label:input.label || input.key, kind:input.kind || "greedy",
                marginPct:Number(input.marginPct ?? 0), guardExtra:!!input.guardExtra,
                maxCarry:Number(input.maxCarry ?? config.maxCarryParts),
                moveOffset:Number(input.moveOffset ?? 0), travelFactor:Number(input.travelFactor ?? 1),
            };
            assert(Number.isInteger(policy.maxCarry) && policy.maxCarry > 0 && policy.maxCarry <= MAX_CARRY_PARTS,
                `${policy.key}: maxCarry must be an integer 1..33`);
            assert(policy.marginPct >= 0 && Number.isFinite(policy.marginPct), `${policy.key}: bad marginPct`);
            assert(policy.travelFactor > 0 && Number.isFinite(policy.travelFactor), `${policy.key}: bad travelFactor`);
            assert(Number.isInteger(policy.moveOffset), `${policy.key}: moveOffset must be an integer`);
            return policy;
        })
        : POLICIES;
    let cases = [];
    for (const profile of profiles) {
        const rates = profile.rates.length ? profile.rates : config.sourceRates;
        for (const rate of rates) {
            for (const backlogPct of config.coreBacklogPct) {
                for (const prespawnTicks of config.prespawnTicks) {
                    for (const policy of policies) {
                        cases.push({config,profile,rate:Number(rate),backlogPct:Number(backlogPct),prespawnTicks:Number(prespawnTicks),policy});
                    }
                }
            }
        }
    }
    if (smoke) {
        const firstProfile = cases[0]?.profile.name;
        const preferred = {
            profile:firstProfile,
            rate:cases.some(item => item.profile.name===firstProfile && Math.abs(item.rate-10)<1e-8) ? 10 : cases[0]?.rate,
            backlogPct:cases.some(item => item.profile.name===firstProfile && item.backlogPct===75) ? 75 : cases[0]?.backlogPct,
            prespawnTicks:cases.some(item => item.profile.name===firstProfile && item.prespawnTicks===100) ? 100 : cases[0]?.prespawnTicks,
        };
        const quick = cases.filter(item => item.profile.name===preferred.profile
            && Math.abs(item.rate-preferred.rate)<1e-8 && item.backlogPct===preferred.backlogPct
            && item.prespawnTicks===preferred.prespawnTicks);
        cases = quick.length ? quick : cases.slice(0,Math.min(8,cases.length));
    }
    return cases;
}

function adaptProfileInput(base, input) {
    if (Array.isArray(input.profiles)) return {...base,...input};
    assert(Array.isArray(input.mines) && input.mines.length > 0,
        "profile JSON needs `profiles` or a non-empty `mines` array");
    const snapshotShape = input.mines.some(mine => mine && (mine.assumedKeeperTime !== undefined || mine.startLoad !== undefined));
    if (snapshotShape) {
        const mines = input.mines.map((mine,index) => {
            const encoded = typeof mine.path === "string" ? mine.path.split(";").at(-1) : "";
            const decodedLength = encoded && encoded.length % 3 === 0 ? encoded.length / 3 : undefined;
            return {
                id:mine.id || `${mine.room || "mine"}-${(mine.source || [index])[0]}-${(mine.source || [0,index])[1]}`,
                routeLength:Number(mine.routeLength ?? decodedLength ?? mine.assumedKeeperTime),
                pathTime:Number(mine.pathTime ?? mine.assumedKeeperTime ?? decodedLength),
                containerStart:Number(mine.containerStart ?? mine.startLoad ?? 0),
                rateMultiplier:Number(mine.rateMultiplier ?? 1),
            };
        });
        const spawnCount = Array.isArray(input.homeStructures)
            ? input.homeStructures.filter(row => row?.[0] === "spawn").length
            : base.spawnCount;
        return {
            ...base,
            name:input.home || input.name || base.name,
            roomLevel:input.rcl ?? base.roomLevel,
            spawnCount:spawnCount || base.spawnCount,
            homeEnergyStart:Number(input.storageEnergy ?? input.homeEnergyStart ?? base.homeEnergyStart),
            profiles:[{
                name:input.home || input.name || "room-snapshot",
                rates:(input.sourceRates || base.sourceRates).map(Number),
                mines,
                snapshotSource:input.source || undefined,
            }],
        };
    }
    return {
        ...base,
        ...input,
        profiles:[{
            name:input.name || input.home || "custom-profile",
            rates:(input.rates || input.sourceRates || base.sourceRates).map(Number),
            mines:input.mines,
        }],
    };
}

function table(results) {
    const columns = [
        ["profile",row=>row.profile],
        ["rate",row=>row.rate],
        ["core%",row=>row.coreBacklogPct],
        ["pre",row=>row.prespawnTicks],
        ["policy",row=>row.policy],
        ["delivered",row=>row.delivery.grossEnergy],
        ["netFleet",row=>row.delivery.netAfterFleetSpawn],
        ["srcOverflow",row=>row.source.overflow],
        ["homeOverflow",row=>row.delivery.homeOverflow],
        ["srcWait",row=>row.source.sourceWaitTicks],
        ["fleetSpawn",row=>row.fleetSpawn.started],
        ["spawnWait",row=>row.fleetSpawn.queueJobTicks],
        ["coreStarve",row=>row.core.starvedTicks],
        ["coreQEnd",row=>row.core.queueEnd],
    ];
    const widths = columns.map(([label,selector]) => Math.max(label.length,...results.map(row=>String(selector(row)).length)));
    const line = values => values.map((value,index)=>String(value).padEnd(widths[index])).join("  ");
    console.log(line(columns.map(([label])=>label)));
    console.log(widths.map(width=>"-".repeat(width)).join("  "));
    for (const row of results) console.log(line(columns.map(([,selector])=>selector(row))));
}

function printHelp() {
    console.log(`Usage: node sim/audit/fleet-queue-model.cjs [--profile=profile.json] [--ticks=12000] [--seed=63] [--rate=5,10,13.333] [--core=0,75,95] [--prespawn=100,50,35] [--json] [--smoke] [--self-test]

Synthetic deterministic tick model; not Screeps MMO / not engine validation.
Default profile: E51S29 RCL7, two Spawn slots; routes [96,43,111,136],
pathTimes [103,46,117,144], rate 10/t (also sweeps 5 and 13.333/t),
container capacity 2000 and starting energy [12,84,402,1612]. Adds four-mine
far-route stress profiles at route/path 100/108 and 150/161.

Profile JSON may override the defaults. It can be a model config, a profile
with a mines array, or the read-only E51S29 snapshot JSON. Minimum config shape:
{
  "ticks": 12000, "seed": 63, "spawnCount": 2,
  "containerCapacity": 2000, "coreBacklogPct": [0,75,95],
  "prespawnTicks": [100,50,35], "sourceRates": [5,10,13.3333333333],
  "homeEnergyStart": 92793, "coreEnergyMode": "funded",
  "profiles": [{"name":"sample","rates":[10],"mines":[
    {"id":"A","routeLength":96,"pathTime":103,"containerStart":12},
    {"id":"B","routeLength":43,"pathTime":46,"containerStart":84}
  ]}]
}
Use --json for complete per-scenario metrics; --smoke runs the live-profile
10/t, 75% core, 100-tick overlap slice across all fleet policies. Core jobs
use real modeled Spawn slots but default to a separately funded energy account
so the synthetic load sweep isolates slot contention; set coreEnergyMode to
"shared" to also charge core jobs to homeEnergyStart.`);
}

function selfTest() {
    const config = {
        ...DEFAULT_CONFIG, ticks:2400, seed:17, spawnCount:2,
        homeEnergyCapacity:5000, homeEnergyStart:5000,
        coreBacklogPct:[0,75,95], prespawnTicks:[100,50,35],
        profiles:[{name:"self-test",rates:[10],mines:[
            {id:"short",routeLength:43,pathTime:46,containerStart:916},
            {id:"far",routeLength:136,pathTime:144,containerStart:1612},
        ]}],
    };
    for (const run of buildCases(config,true)) {
        const result = runScenario(run);
        assert(JSON.stringify(result) === JSON.stringify(runScenario(run)), "same seed and profile must reproduce the same result");
        assert(result.source.balanceError === 0, "source energy must reconcile");
        assert(result.homeEnergyBalanceError === 0, "home energy must reconcile");
        assert(result.fleetSpawn.started <= result.ticks * config.spawnCount, "spawn-slot bound");
        assert(result.core.actualSlotUtilizationPct <= 100, "core utilization bound");
    }
    console.log("fleet queue model self-test passed");
}

function main() {
    const args = process.argv.slice(2);
    if (args.includes("--help") || args.includes("-h")) return printHelp();
    if (args.includes("--self-test")) return selfTest();
    const options = {};
    let profilePath = null;
    let cliRateOverride = null;
    for (const arg of args) {
        if (arg === "--json" || arg === "--smoke") options[arg.slice(2)] = true;
        else if (arg.startsWith("--profile=")) profilePath = arg.slice("--profile=".length);
        else if (arg.startsWith("--ticks=")) options.ticks = Number(arg.slice("--ticks=".length));
        else if (arg.startsWith("--seed=")) options.seed = Number(arg.slice("--seed=".length));
        else if (arg.startsWith("--core=")) options.coreBacklogPct = arg.slice("--core=".length).split(",").map(Number);
        else if (arg.startsWith("--prespawn=")) options.prespawnTicks = arg.slice("--prespawn=".length).split(",").map(Number);
        else if (arg.startsWith("--rate=")) cliRateOverride = arg.slice("--rate=".length).split(",").map(Number);
        else throw new Error(`unknown argument: ${arg}`);
    }
    let config = {...DEFAULT_CONFIG, ...options};
    if (profilePath) {
        const input = JSON.parse(fs.readFileSync(path.resolve(profilePath),"utf8"));
        config = adaptProfileInput(config,input);
    }
    if (cliRateOverride) {
        assert(cliRateOverride.every(value => Number.isFinite(value) && value >= 0), "--rate values must be non-negative");
        config.sourceRates = cliRateOverride;
        config.profiles = config.profiles.map(profile => ({...profile, rates:cliRateOverride}));
    }
    assert((Number.isInteger(config.ticks) && config.ticks >= 12000) || args.includes("--self-test"),
        "ticks must be an integer of at least 12000 for audit runs (use --self-test for short invariant checks)");
    assert(Number.isInteger(config.spawnCount) && config.spawnCount > 0, "spawnCount must be positive");
    assert(Number.isInteger(config.seed), "seed must be an integer");
    assert(Number.isFinite(config.homeEnergyCapacity) && config.homeEnergyCapacity > 0, "homeEnergyCapacity must be positive");
    assert(Number.isFinite(config.homeEnergyStart) && config.homeEnergyStart >= 0, "homeEnergyStart must be non-negative");
    assert(Number.isFinite(config.coreJobParts) && config.coreJobParts > 0, "coreJobParts must be positive");
    assert(Number.isFinite(config.coreJobEnergy) && config.coreJobEnergy >= 0, "coreJobEnergy must be non-negative");
    assert(config.coreEnergyMode === "funded" || config.coreEnergyMode === "shared", "coreEnergyMode must be funded or shared");
    assert(config.coreBacklogPct.every(value => Number.isFinite(value) && value >= 0 && value <= 100), "coreBacklogPct values must be 0..100");
    assert(config.prespawnTicks.every(value => Number.isFinite(value) && value >= 0), "prespawnTicks must be non-negative");
    assert(Number.isInteger(config.maxBodyParts) && config.maxBodyParts > 0 && config.maxBodyParts <= MAX_BODY_PARTS,
        "maxBodyParts must be 1..50");
    assert(Number.isInteger(config.maxCarryParts) && config.maxCarryParts > 0 && config.maxCarryParts <= MAX_CARRY_PARTS,
        "maxCarryParts must be 1..33");
    assert(Number.isFinite(config.extraCoverageThreshold) && config.extraCoverageThreshold >= 0 && config.extraCoverageThreshold <= 1,
        "extraCoverageThreshold must be 0..1");
    assert(Array.isArray(config.sourceRates) && config.sourceRates.every(value => Number.isFinite(value) && value >= 0),
        "sourceRates must be a non-negative numeric array");
    assert(Array.isArray(config.coreBacklogPct) && config.coreBacklogPct.length > 0, "coreBacklogPct must be a non-empty array");
    assert(Array.isArray(config.prespawnTicks) && config.prespawnTicks.length > 0, "prespawnTicks must be a non-empty array");

    const cases = buildCases(config,options.smoke);
    const results = cases.map(runScenario);
    if (options.json) {
        console.log(JSON.stringify({
            model:"synthetic-discrete-tick-not-mmo",
            caveats:[
                "Path is fixed; policy MOVE variants apply declared travel multipliers.",
                "Source supply is a periodic energy/t input, not a natural regeneration replay.",
                "Core backlog percentage is target aggregate spawn-slot work; FIFO jobs occupy real modeled spawn slots and are funded independently by default.",
                "Transfer, withdraw, TTL and container accounting are model rules, not engine intents.",
            ],
            config:{ticks:config.ticks,seed:config.seed,spawnCount:config.spawnCount,roomLevel:config.roomLevel,
                homeEnergyCapacity:config.homeEnergyCapacity,containerCapacity:config.containerCapacity,
                homeEnergyStart:config.homeEnergyStart,coreEnergyMode:config.coreEnergyMode,
                coreBacklogPct:config.coreBacklogPct,prespawnTicks:config.prespawnTicks,
                sourceRates:config.sourceRates},
            scenarios:results,
        },null,2));
    } else {
        console.log(`Synthetic discrete-tick queue model (not MMO); ${results.length} scenarios, ${config.ticks} ticks, seed ${config.seed}.`);
        console.log("Need = ceil(2 × pathTime × sourceRate / 50). Guarded modes keep planned CARRY sizing; only an early replacement overlap waits until container ≥ 75% (or is deferred until physical loss).");
        console.log("Core load is a synthetic FIFO workload on two real modeled slots; core energy is separately funded by default.");
        table(results);
    }
}

if (require.main === module) {
    try { main(); }
    catch (error) { console.error(error.stack || error); process.exitCode = 1; }
}

module.exports = {DEFAULT_CONFIG, POLICIES, makeBody, calculatedTargets, runScenario, buildCases};
