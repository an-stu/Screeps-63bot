// Synthetic logistics policy executed by the real Screeps-Simulation engine.
// Hauler movement, spawn, withdraw, transfer, TTL and store updates are engine
// intents. The rate token bucket is the explicitly synthetic supply equivalent.
// See outer-fleet-long.mjs for scenario boundaries and caveats.

const ROOM = 'W1N1';
const ENERGY = RESOURCE_ENERGY;
const PART_COST = { carry: 50, move: 50, work: 100 };

function emit(event) {
    console.log('[fleet-long]' + JSON.stringify(event));
}

function used(target) {
    return target && target.store ? target.store.getUsedCapacity(ENERGY) || 0 : 0;
}

function free(target) {
    return target && target.store ? target.store.getFreeCapacity(ENERGY) || 0 : 0;
}

function bodyCost(body) {
    return body.reduce((sum, part) => sum + (PART_COST[part] || 0), 0);
}

function near(creep, target) {
    return creep.pos.isNearTo(target);
}

function moveTo(creep, target) {
    creep.moveTo(target, { range: 1, reusePath: 10 });
}

function reconcileHome(audit, homeStorage, tick) {
    const current = used(homeStorage);
    if (audit.lastHomeEnergy === undefined) {
        audit.lastHomeEnergy = current;
        audit.pendingHome = { net: 0, delivered: 0, refill: 0, deliveries: [] };
        return;
    }
    const pending = audit.pendingHome || { net: 0, delivered: 0, refill: 0, deliveries: [] };
    const delta = current - audit.lastHomeEnergy;
    if (delta === pending.net) {
        audit.delivery.count += pending.deliveries.length;
        audit.home.confirmedRefillWithdrawals += pending.refill;
        for (const delivery of pending.deliveries) {
            const amount = delivery.amount;
            const previous = audit.delivery.confirmed;
            audit.delivery.confirmed += amount;
            const boundaryStart = Math.floor(previous / audit.boundaryEnergy);
            const boundaryEnd = Math.floor((previous + amount) / audit.boundaryEnergy);
            for (let index = boundaryStart; index < boundaryEnd; index += 1) {
                if (audit.delivery.boundaryCrossings.length > 0) {
                    audit.delivery.boundaryBatchIntervals.push(tick - audit.delivery.boundaryCrossings.at(-1));
                }
                audit.delivery.boundaryCrossings.push(tick);
            }
            if (audit.delivery.firstTick === null) {
                audit.delivery.firstTick = tick;
                audit.delivery.firstAmount = amount;
            }
            const window = tick <= 1500 ? 'cold_1_1500'
                : tick <= 3000 ? 'warm_1501_3000'
                    : tick <= 4500 ? 'warm_3001_4500' : 'warm_4501_6000';
            audit.delivery.windows[window] += amount;
            const stats = audit.trips.byCreep[delivery.creep] || (audit.trips.byCreep[delivery.creep] = {
                deliveries: 0, lastDeliveryTick: null, lastPickupTick: null, currentPickupTick: null, loadedLegTicks: [],
            });
            stats.deliveries += 1;
            if (stats.lastDeliveryTick !== null) audit.trips.deliveryIntervals.push(tick - stats.lastDeliveryTick);
            if (delivery.pickupTick !== null) stats.loadedLegTicks.push(tick - delivery.pickupTick);
            stats.lastDeliveryTick = tick;
            stats.currentPickupTick = null;
            if (delivery.pickupTick !== null) audit.trips.loadedLegTicks.push(tick - delivery.pickupTick);
        }
    } else {
        audit.home.reconciliationMismatches.push({ tick, expected: pending.net, observed: delta });
    }
    audit.lastHomeEnergy = current;
    audit.pendingHome = { net: 0, delivered: 0, refill: 0, deliveries: [] };
}

function reconcileRemote(audit, remoteStore, tick) {
    const current = used(remoteStore);
    if (audit.lastRemoteEnergy === undefined) {
        audit.lastRemoteEnergy = current;
        audit.pendingRemote = { net: 0, supplied: 0, withdrawn: 0, pickups: [] };
        return;
    }
    const pending = audit.pendingRemote || { net: 0, supplied: 0, withdrawn: 0, pickups: [] };
    const delta = current - audit.lastRemoteEnergy;
    if (delta === pending.net) {
        audit.source.confirmedInput += pending.supplied;
        audit.source.confirmedWithdrawals += pending.withdrawn;
        for (const pickup of pending.pickups) {
            const stats = audit.trips.byCreep[pickup.creep] || (audit.trips.byCreep[pickup.creep] = {
                deliveries: 0, lastDeliveryTick: null, lastPickupTick: null, currentPickupTick: null, loadedLegTicks: [],
            });
            if (pickup.firstInCycle) {
                if (stats.lastPickupTick !== null) audit.trips.pickupIntervals.push(tick - stats.lastPickupTick);
                stats.lastPickupTick = tick;
                stats.currentPickupTick = tick;
            }
        }
    } else {
        audit.source.reconciliationMismatches.push({ tick, expected: pending.net, observed: delta });
    }
    audit.lastRemoteEnergy = current;
    audit.pendingRemote = { net: 0, supplied: 0, withdrawn: 0, pickups: [] };
}

function initializeAudit(spec, homeStorage, remoteStore) {
    const slots = spec.slots.map((slot, index) => ({
        index,
        label: slot.label,
        body: slot.body,
        parts: slot.parts,
        carry: slot.carry,
        move: slot.move,
        capacity: slot.capacity,
        cost: slot.cost,
        spawnTicks: slot.spawnTicks,
        currentName: null,
        pendingName: null,
        generation: 0,
        readyCount: 0,
    }));
    return {
        initialized: true,
        startTick: Game.time,
        initialHomeEnergy: used(homeStorage),
        initialRemoteEnergy: used(remoteStore),
        lastHomeEnergy: used(homeStorage),
        lastRemoteEnergy: used(remoteStore),
        pendingHome: { net: 0, delivered: 0, refill: 0, deliveries: [] },
        pendingRemote: { net: 0, supplied: 0, withdrawn: 0, pickups: [] },
        boundaryEnergy: spec.boundaryEnergy,
        slots,
        fleetNames: [],
        spawnOwners: {},
        spawnRecords: [],
        spawn: { energyExpected: 0, energyWaitTicks: 0, busyWaitTicks: 0, starts: 0 },
        source: { confirmedInput: 0, confirmedWithdrawals: 0, creditEnergy: 0, nominalBudget: 0, reconciliationMismatches: [] },
        home: { confirmedRefillWithdrawals: 0, reconciliationMismatches: [] },
        delivery: {
            confirmed: 0,
            count: 0,
            firstTick: null,
            firstAmount: null,
            windows: { cold_1_1500: 0, warm_1501_3000: 0, warm_3001_4500: 0, warm_4501_6000: 0 },
            boundaryCrossings: [],
            boundaryBatchIntervals: [],
        },
        trips: { byCreep: {}, pickupIntervals: [], deliveryIntervals: [], loadedLegTicks: [] },
        refillTargetId: null,
        support: {
            currentName: 'spawn-refiller-0',
            pendingName: null,
            generation: 1,
            names: ['spawn-refiller-0'],
            body: [...Array(10).fill('carry'), ...Array(10).fill('move')],
            parts: 20,
            cost: 1000,
            spawnTicks: 60,
            energyExpected: 0,
            energyWaitTicks: 0,
            busyWaitTicks: 0,
            records: [],
        },
        summarySent: false,
    };
}

function runSpawners(spec, audit, spawns) {
    for (const [spawnName, owner] of Object.entries(audit.spawnOwners)) {
        const pendingCreep = Game.creeps[owner];
        if (!pendingCreep || !pendingCreep.spawning) delete audit.spawnOwners[spawnName];
    }
    for (const slot of audit.slots) {
        if (slot.pendingName) {
            const born = Game.creeps[slot.pendingName];
            if (born && !born.spawning) {
                const record = audit.spawnRecords.find(item => item.name === slot.pendingName);
                if (record) {
                    record.readyTick = Game.time;
                    record.observedSpawnTicks = Game.time - record.startTick;
                }
                slot.currentName = slot.pendingName;
                slot.pendingName = null;
                slot.readyCount += 1;
                emit({ event: 'spawnReady', tick: Game.time, name: slot.currentName, slot: slot.label, generation: slot.generation - 1 });
            }
        }
        if (slot.pendingName) continue;
        const active = slot.currentName ? Game.creeps[slot.currentName] : null;
        if (active && active.ticksToLive > slot.spawnTicks + 2) continue;
        const spawn = spawns.slice(0, 2).find(item => !item.spawning && !audit.spawnOwners[item.name]);
        if (!spawn) {
            audit.spawn.busyWaitTicks += 1;
            continue;
        }
        const name = `fleet-${slot.index}-${slot.generation}`;
        const result = spawn.spawnCreep(slot.body, name, { directions: [5, 3, 7, 1] });
        if (result === OK) {
            const record = {
                name,
                slot: slot.label,
                generation: slot.generation,
                spawn: spawn.name,
                startTick: Game.time,
                readyTick: null,
                observedSpawnTicks: null,
                expectedSpawnTicks: slot.spawnTicks,
                bodyParts: slot.parts,
                capacity: slot.capacity,
                cost: bodyCost(slot.body),
            };
            audit.spawnRecords.push(record);
            audit.spawn.energyExpected += record.cost;
            audit.spawn.starts += 1;
            audit.spawnOwners[spawn.name] = name;
            audit.fleetNames.push(name);
            slot.pendingName = name;
            slot.generation += 1;
            emit({ event: 'spawnStarted', tick: Game.time, name, slot: slot.label, generation: record.generation, spawn: spawn.name, bodyParts: slot.parts, capacity: slot.capacity, cost: record.cost, expectedSpawnTicks: slot.spawnTicks });
        } else if (result === ERR_NOT_ENOUGH_ENERGY) {
            audit.spawn.energyWaitTicks += 1;
        }
    }
}

function runSupportSpawner(audit, spawns) {
    const support = audit.support;
    if (support.pendingName) {
        const born = Game.creeps[support.pendingName];
        if (born && !born.spawning) {
            const record = support.records.find(item => item.name === support.pendingName);
            if (record) {
                record.readyTick = Game.time;
                record.observedSpawnTicks = Game.time - record.startTick;
            }
            support.currentName = support.pendingName;
            support.pendingName = null;
        }
    }
    if (support.pendingName) return;
    const current = support.currentName ? Game.creeps[support.currentName] : null;
    if (current && current.ticksToLive > support.spawnTicks + 2) return;
    const spawn = spawns[2];
    if (!spawn || spawn.spawning || audit.spawnOwners[spawn.name]) {
        support.busyWaitTicks += 1;
        return;
    }
    const name = `spawn-refiller-${support.generation}`;
    const result = spawn.spawnCreep(support.body, name, { directions: [5, 3, 7, 1] });
    if (result === OK) {
        support.records.push({
            name,
            generation: support.generation,
            spawn: spawn.name,
            startTick: Game.time,
            readyTick: null,
            observedSpawnTicks: null,
            expectedSpawnTicks: support.spawnTicks,
            bodyParts: support.parts,
            cost: support.cost,
        });
        support.energyExpected += support.cost;
        audit.spawnOwners[spawn.name] = name;
        support.pendingName = name;
        support.names.push(name);
        support.generation += 1;
        emit({ event: 'supportSpawnStarted', tick: Game.time, name, spawn: spawn.name, bodyParts: support.parts, cost: support.cost, expectedSpawnTicks: support.spawnTicks });
    } else if (result === ERR_NOT_ENOUGH_ENERGY) support.energyWaitTicks += 1;
}

function runRefiller(audit, homeStorage, spawns, extensions) {
    const targets = [...spawns, ...extensions].filter(target => free(target) > 0);
    for (const name of audit.support.names) {
        const creep = Game.creeps[name];
        if (!creep || creep.spawning) continue;
        const energy = used(creep);
        if (energy > 0) {
            let target = audit.refillTargetId ? Game.getObjectById(audit.refillTargetId) : null;
            if (!target || free(target) <= 0) {
                audit.refillTargetId = null;
                target = targets.sort((a, b) => {
                    const distance = creep.pos.getRangeTo(a) - creep.pos.getRangeTo(b);
                    return distance || (free(b) - free(a));
                })[0];
                if (target) audit.refillTargetId = target.id;
            }
            if (target) {
                if (near(creep, target)) {
                    const amount = Math.min(energy, free(target));
                    const result = creep.transfer(target, ENERGY, amount);
                    if (result === OK && amount > 0) audit.refillTargetId = target.id;
                } else moveTo(creep, target);
            }
        } else if (targets.length > 0 && used(homeStorage) > 0) {
            if (near(creep, homeStorage)) {
                const amount = Math.min(creep.store.getFreeCapacity(ENERGY), used(homeStorage));
                const result = creep.withdraw(homeStorage, ENERGY, amount);
                if (result === OK) {
                    audit.pendingHome.refill += amount;
                    audit.pendingHome.net -= amount;
                }
            } else moveTo(creep, homeStorage);
        }
    }
}

function recordRemotePickup(audit, creep, amount, firstInCycle) {
    audit.pendingRemote.withdrawn += amount;
    audit.pendingRemote.net -= amount;
    audit.pendingRemote.pickups.push({ creep: creep.name, amount, tick: Game.time, firstInCycle });
}

function runHaulers(spec, audit, homeStorage, remoteStore) {
    audit.source.creditEnergy += spec.nominalRate;
    audit.source.nominalBudget += spec.nominalRate;
    let withdrewThisTick = false;
    for (const name of audit.fleetNames) {
        const creep = Game.creeps[name];
        if (!creep || creep.spawning) continue;
        const carried = used(creep);
        const capacity = creep.store.getCapacity(ENERGY) || 0;
        const atHome = near(creep, homeStorage);
        const atRemote = near(creep, remoteStore);
        if (carried > 0 && (carried >= capacity || used(remoteStore) === 0)) {
            if (atHome) {
                const amount = Math.min(carried, free(homeStorage));
                const result = creep.transfer(homeStorage, ENERGY, amount);
                if (result === OK && amount > 0) {
                    audit.pendingHome.delivered += amount;
                    audit.pendingHome.net += amount;
                    audit.pendingHome.deliveries.push({ creep: name, amount, tick: Game.time, pickupTick: audit.trips.byCreep[name]?.currentPickupTick ?? null });
                }
            } else moveTo(creep, homeStorage);
            continue;
        }
        if (carried < capacity && atRemote) {
            const quota = Math.floor(audit.source.creditEnergy + 1e-9);
            const amount = Math.min(capacity - carried, used(remoteStore), quota);
            if (amount > 0 && !withdrewThisTick) {
                const result = creep.withdraw(remoteStore, ENERGY, amount);
                if (result === OK) {
                    audit.source.creditEnergy -= amount;
                    withdrewThisTick = true;
                    recordRemotePickup(audit, creep, amount, carried === 0);
                }
            }
            continue;
        }
        if (carried < capacity && used(remoteStore) > 0 && !atRemote) {
            moveTo(creep, remoteStore);
            continue;
        }
        if (carried > 0 && atHome) {
            const amount = Math.min(carried, free(homeStorage));
            const result = creep.transfer(homeStorage, ENERGY, amount);
            if (result === OK && amount > 0) {
                audit.pendingHome.delivered += amount;
                audit.pendingHome.net += amount;
                audit.pendingHome.deliveries.push({ creep: name, amount, tick: Game.time, pickupTick: audit.trips.byCreep[name]?.currentPickupTick ?? null });
            }
            continue;
        }
        if (atRemote) continue;
        moveTo(creep, carried > 0 ? homeStorage : remoteStore);
    }
}

function makeSummary(spec, audit, homeStorage, remoteStore, spawns, extensions, tick) {
    const homeEnergy = used(homeStorage);
    const remoteEnergy = used(remoteStore);
    const pickupIntervals = audit.trips.pickupIntervals;
    const deliveryIntervals = audit.trips.deliveryIntervals;
    const loadedLegTicks = audit.trips.loadedLegTicks.filter(Number.isFinite);
    const sortedMedian = values => {
        const sorted = [...values].sort((a, b) => a - b);
        if (sorted.length === 0) return null;
        const middle = Math.floor(sorted.length / 2);
        return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    };
    const summarizeTicks = values => {
        const sorted = [...values].sort((a, b) => a - b);
        return {
            count: sorted.length,
            median: sortedMedian(sorted),
            mean: sorted.length ? sorted.reduce((sum, value) => sum + value, 0) / sorted.length : null,
            min: sorted[0] ?? null,
            max: sorted.at(-1) ?? null,
        };
    };
    const busyTicks = audit.spawnRecords.reduce((sum, record) => {
        const finish = record.readyTick ?? tick;
        return sum + Math.max(0, finish - record.startTick);
    }, 0);
    const supportBusyTicks = audit.support.records.reduce((sum, record) => {
        const finish = record.readyTick ?? tick;
        return sum + Math.max(0, finish - record.startTick);
    }, 0);
    return {
        event: 'summary',
        tick,
        nominalRate: spec.nominalRate,
        source: {
            confirmedInput: audit.source.confirmedInput,
            confirmedWithdrawals: audit.source.confirmedWithdrawals,
            creditEnergy: audit.source.creditEnergy,
            nominalBudget: audit.source.nominalBudget,
            bufferEnergy: remoteEnergy,
            reconciliationMismatches: audit.source.reconciliationMismatches,
            balanceError: remoteEnergy - audit.source.confirmedInput + audit.source.confirmedWithdrawals - audit.initialRemoteEnergy,
        },
        home: {
            storageEnergy: homeEnergy,
            confirmedRefillWithdrawals: audit.home.confirmedRefillWithdrawals,
            reconciliationMismatches: audit.home.reconciliationMismatches,
            balanceError: homeEnergy - audit.initialHomeEnergy - audit.delivery.confirmed + audit.home.confirmedRefillWithdrawals,
            roomEnergyAvailable: Game.rooms[ROOM].energyAvailable,
            spawnEnergy: spawns.map(spawn => ({ name: spawn.name, energy: used(spawn), spawning: !!spawn.spawning })),
            extensionEnergy: extensions.reduce((sum, extension) => sum + used(extension), 0),
            refillers: audit.support.names.flatMap(name => {
                const creep = Game.creeps[name];
                return creep ? [{ name, pos: [creep.pos.x, creep.pos.y], energy: used(creep), ticksToLive: creep.ticksToLive }] : [];
            }),
        },
        delivery: {
            confirmed: audit.delivery.confirmed,
            count: audit.delivery.count,
            firstTick: audit.delivery.firstTick,
            firstAmount: audit.delivery.firstAmount,
            windows: audit.delivery.windows,
            boundaryBatches: audit.delivery.boundaryCrossings.length,
            boundaryBatchIntervals: summarizeTicks(audit.delivery.boundaryBatchIntervals),
        },
        trips: {
            confirmedPickups: audit.source.confirmedWithdrawals,
            confirmedDeliveries: audit.delivery.count,
            betweenPickupStartsTicks: summarizeTicks(pickupIntervals),
            betweenHomeDeliveryTicks: summarizeTicks(deliveryIntervals),
            sourcePickupToHomeDeliveryTicks: summarizeTicks(loadedLegTicks),
        },
        spawn: {
            energyExpected: audit.spawn.energyExpected,
            fleetEnergyExpected: audit.spawn.energyExpected,
            supportEnergyExpected: audit.support.energyExpected,
            totalEnergyExpected: audit.spawn.energyExpected + audit.support.energyExpected,
            starts: audit.spawn.starts,
            energyWaitTicks: audit.spawn.energyWaitTicks,
            busyWaitTicks: audit.spawn.busyWaitTicks,
            busyTicks,
            expectedTicks: audit.spawnRecords.reduce((sum, record) => sum + record.expectedSpawnTicks, 0),
            slotReadyCounts: audit.slots.map(slot => ({ slot: slot.label, count: slot.readyCount })),
            records: audit.spawnRecords,
            supportBusyTicks,
            supportEnergyWaitTicks: audit.support.energyWaitTicks,
            supportBusyWaitTicks: audit.support.busyWaitTicks,
            supportRecords: audit.support.records,
            supportCurrentName: audit.support.currentName,
            supportLiveCount: audit.support.names.filter(name => !!Game.creeps[name]).length,
        },
    };
}

module.exports.loop = function () {
    const room = Game.rooms[ROOM];
    if (!room) return;
    const spec = Memory.outerFleetCase;
    if (!spec) throw new Error('Fixture requires Memory.outerFleetCase');
    const structures = room.find(FIND_STRUCTURES);
    const homeStorage = structures.find(target => target.structureType === STRUCTURE_STORAGE);
    const remoteStore = structures.find(target => target.structureType === STRUCTURE_TERMINAL);
    const spawns = structures.filter(target => target.structureType === STRUCTURE_SPAWN).sort((a, b) => a.name.localeCompare(b.name));
    const extensions = structures.filter(target => target.structureType === STRUCTURE_EXTENSION);
    if (!homeStorage || !remoteStore || spawns.length !== 3 || extensions.length !== 40) {
        throw new Error(`Scenario infrastructure mismatch: ${JSON.stringify({ home: !!homeStorage, remote: !!remoteStore, spawns: spawns.length, extensions: extensions.length })}`);
    }

    const audit = Memory.outerFleetAudit || (Memory.outerFleetAudit = initializeAudit(spec, homeStorage, remoteStore));
    reconcileHome(audit, homeStorage, Game.time);
    reconcileRemote(audit, remoteStore, Game.time);
    if (Game.time >= spec.ticks - 1) {
        if (!audit.summarySent) {
            audit.summarySent = true;
            emit(makeSummary(spec, audit, homeStorage, remoteStore, spawns, extensions, Game.time));
        }
        return;
    }

    runSpawners(spec, audit, spawns);
    runSupportSpawner(audit, spawns);
    runRefiller(audit, homeStorage, spawns, extensions);
    runHaulers(spec, audit, homeStorage, remoteStore);
};
