// Synthetic corridor experiment only. This fixture is not production bot code.
// It uses real Screeps-Simulation spawn/build/withdraw/transfer/movement intents.

const ROOM = 'W1N1';
const VEHICLE = 'corridor-car';
const ROUTE_Y = 25;
const FIRST_ROAD_X = 6;
const ROAD_COUNT = 20;

function emit(event) {
    console.log('[corridor]' + JSON.stringify(event));
}

function energyOf(target) {
    return target && target.store ? target.store[RESOURCE_ENERGY] || 0 : 0;
}

module.exports.loop = function () {
    const room = Game.rooms[ROOM];
    if (!room) return;

    const spec = Memory.corridorCase;
    if (!spec) throw new Error('Fixture requires Memory.corridorCase');
    const audit = Memory.corridorAudit || (Memory.corridorAudit = {});
    const source = room.find(FIND_SOURCES)[0];
    const container = room.find(FIND_STRUCTURES, {
        filter: s => s.structureType === STRUCTURE_CONTAINER,
    })[0];
    const storage = room.find(FIND_STRUCTURES, {
        filter: s => s.structureType === STRUCTURE_STORAGE,
    })[0];
    const spawn = room.find(FIND_MY_SPAWNS)[0];
    if (!source || !container || !storage || !spawn) {
        throw new Error('Fixture missing source, source container, home storage, or spawn');
    }

    if (!audit.initialized) {
        audit.initialized = true;
        audit.siteIntents = 0;
        for (let i = 0; i < ROAD_COUNT; i += 1) {
            const x = FIRST_ROAD_X + i;
            const result = new RoomPosition(x, ROUTE_Y, ROOM).createConstructionSite(STRUCTURE_ROAD);
            if (result === OK) audit.siteIntents += 1;
            else emit({event: 'siteRejected', tick: Game.time, x, y: ROUTE_Y, result});
        }
        emit({
            event: 'setup', tick: Game.time, fixture: 'synthetic-corridor',
            requestedRoadSites: ROAD_COUNT, acceptedRoadSiteIntents: audit.siteIntents,
            firstRoadX: FIRST_ROAD_X, roadY: ROUTE_Y,
        });
    }

    if (audit.spawnStart === undefined && !Game.creeps[VEHICLE]) {
        const result = spawn.spawnCreep(spec.body, VEHICLE, {directions: [7]});
        if (result === OK) {
            audit.spawnStart = Game.time;
            audit.spawnCost = spec.body.reduce((sum, part) => sum + ({work: 100, carry: 50, move: 50}[part] || 0), 0);
            audit.spawnTicks = spec.body.length * 3;
            emit({
                event: 'spawnStarted', tick: Game.time, result,
                bodyParts: spec.body.length, bodyCost: audit.spawnCost,
                expectedSpawnTicks: audit.spawnTicks,
            });
        } else if (Game.time < 5) {
            emit({event: 'spawnRejected', tick: Game.time, result});
        }
    }

    // The fixed miner supplies the source-side container throughout the trial.
    const miner = Game.creeps.miner;
    if (miner && source.energy > 0) {
        const minerEnergy = miner.store.getUsedCapacity(RESOURCE_ENERGY);
        const minerFree = miner.store.getFreeCapacity(RESOURCE_ENERGY);
        if (minerEnergy > 0 && (minerFree === 0 || source.energy < 2)) {
            miner.transfer(container, RESOURCE_ENERGY);
        } else {
            miner.harvest(source);
        }
    } else if (miner && miner.store.getUsedCapacity(RESOURCE_ENERGY) > 0) {
        miner.transfer(container, RESOURCE_ENERGY);
    }

    const roads = room.find(FIND_STRUCTURES, {
        filter: s => s.structureType === STRUCTURE_ROAD
            && s.pos.y === ROUTE_Y
            && s.pos.x >= FIRST_ROAD_X
            && s.pos.x < FIRST_ROAD_X + ROAD_COUNT,
    });
    if (audit.firstRoad === undefined && roads.length > 0) {
        audit.firstRoad = Game.time;
        emit({event: 'firstCompletedRoad', tick: Game.time, roadsBuilt: roads.length});
    }
    if (audit.roadCount !== roads.length) {
        audit.roadCount = roads.length;
        emit({event: 'roadProgress', tick: Game.time, roadsBuilt: roads.length});
    }
    if (roads.length === ROAD_COUNT && audit.constructionComplete === undefined) {
        audit.constructionComplete = Game.time;
        emit({
            event: 'constructionComplete', tick: Game.time, roadsBuilt: roads.length,
            successorCreep: 'none; the same vehicle switches to hauling only',
        });
    }

    const vehicle = Game.creeps[VEHICLE];
    if (vehicle && !vehicle.spawning && audit.vehicleBorn === undefined) {
        audit.vehicleBorn = Game.time;
        emit({event: 'vehicleReady', tick: Game.time, pos: [vehicle.pos.x, vehicle.pos.y]});
    }

    if (vehicle && !vehicle.spawning) {
        const energy = vehicle.store.getUsedCapacity(RESOURCE_ENERGY);
        const free = vehicle.store.getFreeCapacity(RESOURCE_ENERGY);
        const sites = room.find(FIND_CONSTRUCTION_SITES, {
            filter: s => s.structureType === STRUCTURE_ROAD,
        }).sort((a, b) => a.pos.x - b.pos.x);

        if (audit.constructionComplete === undefined && sites.length > 0) {
            const target = sites[0];
            // Top off at the source end when possible, then construct source-nearest first.
            if (free > 0 && vehicle.pos.isNearTo(container) && energyOf(container) > 0) {
                vehicle.withdraw(container, RESOURCE_ENERGY);
            } else if (energy === 0) {
                if (vehicle.pos.isNearTo(container)) vehicle.withdraw(container, RESOURCE_ENERGY);
                else vehicle.moveTo(container, {range: 1, reusePath: 5});
            } else if (vehicle.pos.inRangeTo(target, 3)) {
                vehicle.build(target);
            } else {
                vehicle.moveTo(target, {range: 3, reusePath: 5});
            }
        } else if (energy > 0) {
            // Construction has stopped; this same creep now performs ordinary hauling.
            if (vehicle.pos.isNearTo(storage)) {
                const amount = energy;
                const carryCapacity = vehicle.store.getCapacity(RESOURCE_ENERGY);
                const result = vehicle.transfer(storage, RESOURCE_ENERGY);
                if (result === OK) {
                    if (audit.firstUnload === undefined) {
                        audit.firstUnload = Game.time;
                        emit({event: 'firstUnload', tick: Game.time, effectVisibleTick: Game.time + 1, amount});
                    }
                    if (amount >= carryCapacity && audit.firstFullBatch === undefined) {
                        audit.firstFullBatch = Game.time;
                        emit({
                            event: 'firstFullBatch', tick: Game.time,
                            effectVisibleTick: Game.time + 1, amount,
                            carryCapacity,
                        });
                    }
                }
            } else {
                vehicle.moveTo(storage, {range: 1, reusePath: 5});
            }
        } else if (vehicle.pos.isNearTo(container)) {
            vehicle.withdraw(container, RESOURCE_ENERGY);
        } else {
            vehicle.moveTo(container, {range: 1, reusePath: 5});
        }
    }

    // Game.time is elapsed completed engine ticks at these two snapshots.
    if (Game.time === 1000) {
        emit({
            event: 'sample', elapsedTicks: 1000,
            netDelivered: energyOf(storage), roadsBuilt: roads.length,
            sourceContainerEnergy: energyOf(container),
        });
    }
};
