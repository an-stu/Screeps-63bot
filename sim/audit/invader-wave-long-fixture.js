// Long-duration external-mine defense audit adapter.
// The runner prepends the exact production planner and defense modules before
// this file. Screeps-Simulation supplies the actual spawn/combat/movement APIs.

const AUDIT_ROOM = "W1N1";
const AUDIT_ROLE = "audit-outer-defender";

function auditState() {
    return Memory.invaderWaveAudit || (Memory.invaderWaveAudit = {
        seenHostiles: {},
        loggedPlans: {},
        intents: {},
        taskByName: {},
        ready: {},
        retire: {},
        retired: {},
        ended: {},
        liveDefenders: {},
    });
}

function auditEmit(event, data = {}) {
    console.log("[invaderLong]" + JSON.stringify({event, tick: Game.time, ...data}));
}

function auditRange(a, b) {
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

function auditRecordIntent(creep, action, target, result) {
    if (!creep || !creep.name?.startsWith("audit-defender-")) return;
    const state = auditState();
    const key = `${creep.name}:${action}`;
    state.intents[key] = (state.intents[key] || 0) + (result === OK ? 1 : 0);
    if (result !== OK || state[`${action}Logged`]?.[creep.name]) return;
    state[`${action}Logged`] ||= {};
    state[`${action}Logged`][creep.name] = true;
    auditEmit("combatIntent", {
        creep: creep.name,
        action,
        target: target?.name || target?.id || null,
        targetRange: target?.pos ? auditRange(creep.pos, target.pos) : null,
        creepHits: creep.hits,
        targetHits: target?.hits ?? null,
    });
}

// Capture the chosen target and real intents without changing their effects.
for (const action of ["attack", "rangedAttack", "heal"]) {
    const original = Creep.prototype[action];
    Creep.prototype[action] = function (target) {
        const result = original.call(this, target);
        auditRecordIntent(this, action, target, result);
        return result;
    };
}

const originalMoveTo = Creep.prototype.moveTo;
Creep.prototype.moveTo = function (target, options) {
    const result = originalMoveTo.call(this, target, options);
    if (this.name?.startsWith("audit-defender-") && !auditState().moveLogged?.[this.name]) {
        const state = auditState();
        state.moveLogged ||= {};
        state.moveLogged[this.name] = true;
        auditEmit("firstMoveIntent", {
            creep: this.name,
            target: target?.name || target?.id || (target?.x !== undefined ? [target.x, target.y] : null),
            range: target?.pos ? auditRange(this.pos, target.pos)
                : target?.x !== undefined ? auditRange(this.pos, target) : null,
        });
    }
    return result;
};

// Alternatives only replace the planner's body decision. Combat, movement,
// spawn affordability, and the production OuterInvaderDefense.run() remain live.
const originalChoose = OuterInvaderPlan.choose;
const auditBody = (attack, ranged, heal, move) => [
    ...Array(attack).fill("attack"),
    ...Array(ranged).fill("ranged_attack"),
    ...Array(heal).fill("heal"),
    ...Array(move).fill("move"),
];
const auditCost = body => body.reduce((sum, part) => sum + BODYPART_COST[part], 0);
const auditProfile = unit => Array.isArray(unit?.body) ? OuterInvaderPlan.profile(unit) : unit;

OuterInvaderPlan.choose = function (units, capacity) {
    const spec = Memory.invaderWaveCase || {};
    const normal = originalChoose.call(OuterInvaderPlan, units, capacity);
    if (spec.mode === "planner") return normal;
    if (spec.mode === "legacy-melee" && units?.length === 1) {
        const profile = auditProfile(units[0]);
        if (profile?.attack > 0) {
            const body = auditBody(6, 0, 1, 7);
            if (auditCost(body) <= capacity) return {
                key: "audit-legacy-6A-1H-7M", kind: "melee", bodies: [body],
                rounds: Math.max(1, Math.ceil(profile.hp / 180)), allowContact: true,
            };
            return null;
        }
    }
    if (spec.mode === "ranged-kiter" && units?.length === 1) {
        const profile = auditProfile(units[0]);
        if (profile && (profile.attack > 0 || profile.ranged > 0)) {
            const body = auditBody(0, 7, 2, 9);
            if (auditCost(body) <= capacity) return {
                key: "audit-7RA-2H-9M-kiter", kind: "ranged", bodies: [body],
                rounds: Math.max(1, Math.ceil(profile.hp / 70)), allowContact: false,
            };
            return null;
        }
    }
    if (spec.mode === "single-melee-vs-pair" && units?.length === 2) {
        const profiles = units.map(auditProfile);
        if (profiles.some(profile => profile?.attack > 0)) {
            const body = auditBody(6, 0, 1, 7);
            if (auditCost(body) <= capacity) return {
                key: "audit-legacy-single-melee-vs-pair", kind: "melee", bodies: [body],
                rounds: Math.max(1, Math.ceil(profiles.reduce((n, p) => n + (p?.hp || 0), 0) / 180)),
                allowContact: true,
            };
            return null;
        }
    }
    return normal;
};

global.StationSources = {
    outerHostileIsThreat(creep) {
        return !!creep && (creep.getActiveBodyparts(ATTACK) > 0
            || creep.getActiveBodyparts(RANGED_ATTACK) > 0);
    },
    update() {},
    healOuterAfterInvader() { return false; },
    outerRetreatMove(creep) {
        const spawn = creep.room.find(FIND_MY_SPAWNS)[0];
        if (spawn) creep.moveTo(spawn, {range: 1, maxRooms: 1, reusePath: 5});
        return true;
    },
};

global.StationHive = {
    trySpawn(home, _homeName, body, _role, tasks) {
        const spawn = home.find(FIND_MY_SPAWNS)[0];
        if (!spawn) return null;
        const state = auditState();
        const serial = (state.nextSerial || 0) + 1;
        state.nextSerial = serial;
        const name = `audit-defender-${serial}`;
        const result = spawn.spawnCreep(body, name);
        auditEmit(result === OK ? "spawnStarted" : "spawnRejected", {
            name,
            result,
            bodyParts: body.length,
            bodyCost: auditCost(body),
            spawnEnergy: home.energyAvailable,
            spawnCapacity: home.energyCapacityAvailable,
            expectedReadyTick: result === OK ? Game.time + body.length * 3 : null,
        });
        if (result !== OK) return null;
        state.taskByName[name] = tasks;
        return name;
    },
};

global.UtilsTask = {
    taskData(taskName) { return {taskName}; },
};

Creep.prototype.popTask = function () {
    auditState().retire[this.name] = true;
    return {addTask() { return this; }, execLastTask() { return this; }};
};

function auditNativeWaveProfile(creep) {
    const counts = {move: 0, attack: 0, ranged_attack: 0, work: 0, tough: 0};
    for (const part of creep.body || []) {
        if (part.hits <= 0) continue;
        counts[part.type] = (counts[part.type] || 0) + 1;
    }
    return counts;
}

function auditSeededInvaderAI(room, hostiles) {
    const seeded = hostiles.filter(creep => creep.name.startsWith("audit-seeded-"));
    for (const enemy of seeded) {
        const candidates = [
            ...room.find(FIND_MY_CREEPS).filter(creep => !creep.spawning),
            ...room.find(FIND_MY_STRUCTURES).filter(structure =>
                structure.structureType === STRUCTURE_SPAWN || structure.structureType === STRUCTURE_EXTENSION
                    || structure.structureType === STRUCTURE_STORAGE || structure.structureType === STRUCTURE_CONTAINER),
        ];
        candidates.sort((a, b) => auditRange(enemy.pos, a.pos) - auditRange(enemy.pos, b.pos)
            || String(a.id).localeCompare(String(b.id)));
        const target = candidates[0];
        if (!target) continue;
        const distance = auditRange(enemy.pos, target.pos);
        if (distance <= 1 && enemy.getActiveBodyparts(ATTACK) > 0) enemy.attack(target);
        else if (distance <= 3 && enemy.getActiveBodyparts(RANGED_ATTACK) > 0) enemy.rangedAttack(target);
        else enemy.moveTo(target, {range: enemy.getActiveBodyparts(RANGED_ATTACK) > 0 ? 3 : 1, maxRooms: 1, reusePath: 5});
    }
}

function auditRefill(room) {
    if (Memory.invaderWaveCase?.refill !== true) return;
    const courier = Game.creeps["audit-energy-courier"];
    const storage = room.find(FIND_MY_STRUCTURES, {
        filter: structure => structure.structureType === STRUCTURE_STORAGE,
    })[0];
    if (!courier || !storage) return;
    const structures = room.find(FIND_MY_STRUCTURES).filter(structure =>
        structure.structureType === STRUCTURE_SPAWN || structure.structureType === STRUCTURE_EXTENSION);
    const deficient = structures.filter(structure => structure.store.getFreeCapacity(RESOURCE_ENERGY) > 0)
        .sort((a, b) => auditRange(courier.pos, a.pos) - auditRange(courier.pos, b.pos));
    if (courier.store.getUsedCapacity(RESOURCE_ENERGY) > 0) {
        const target = deficient.find(structure => auditRange(courier.pos, structure.pos) <= 1) || deficient[0];
        if (!target) return;
        if (auditRange(courier.pos, target.pos) <= 1) courier.transfer(target, RESOURCE_ENERGY);
        else courier.moveTo(target, {range: 1, maxRooms: 1, reusePath: 5});
    } else if (auditRange(courier.pos, storage.pos) <= 1) {
        courier.withdraw(storage, RESOURCE_ENERGY);
    } else {
        courier.moveTo(storage, {range: 1, maxRooms: 1, reusePath: 5});
    }
}

function auditRecycle(room) {
    const spawn = room.find(FIND_MY_SPAWNS)[0];
    if (!spawn) return;
    const state = auditState();
    for (const name of Object.keys(state.retire)) {
        const creep = Game.creeps[name];
        if (!creep || creep.spawning) continue;
        if (auditRange(creep.pos, spawn.pos) <= 1) {
            const result = spawn.recycleCreep(creep);
            if (result === OK && !state.retired[name]) {
                state.retired[name] = true;
                auditEmit("defenderRecycled", {name, hits: creep.hits});
            }
        } else {
            creep.moveTo(spawn, {range: 1, maxRooms: 1, reusePath: 5});
        }
    }
}

function auditLogNewState(room) {
    const state = auditState();
    if ([0, 1, 2, 5, 10, 20, 33, 40, 60, 100, 1499, 1500, 1800, 1801, 1810, 2000].includes(Game.time)) {
        const courier = Game.creeps["audit-energy-courier"];
        const storage = room.find(FIND_MY_STRUCTURES, {
            filter: structure => structure.structureType === STRUCTURE_STORAGE,
        })[0];
        auditEmit("energySample", {
            energyAvailable: room.energyAvailable,
            energyCapacityAvailable: room.energyCapacityAvailable,
            courierExists: !!courier,
            courierEnergy: courier?.store.getUsedCapacity(RESOURCE_ENERGY) ?? null,
            courierTtl: courier?.ticksToLive ?? null,
            courierHits: courier?.hits ?? null,
            courierPos: courier ? [courier.pos.x, courier.pos.y] : null,
            storageEnergy: storage?.store?.getUsedCapacity(RESOURCE_ENERGY) ?? null,
        });
    }
    const hostiles = room.find(FIND_HOSTILE_CREEPS).filter(creep => creep.owner?.username === "Invader");
    for (const hostile of hostiles) {
        if (state.seenHostiles[hostile.id]) continue;
        state.seenHostiles[hostile.id] = true;
        auditEmit("hostileObserved", {
            name: hostile.name,
            id: hostile.id,
            source: hostile.name.startsWith("audit-seeded-") ? "seeded-profile-plus-fixture-ai" : "simulator-native-npc",
            body: auditNativeWaveProfile(hostile),
            hits: hostile.hits,
            ticksToLive: hostile.ticksToLive,
        });
    }
    const op = Memory.rooms?.[AUDIT_ROOM]?.outerInvaderOperation;
    if (op?.choice && !state.loggedPlans[op.id]) {
        const plan = op.choice.plan;
        const body = plan?.bodies?.[0] || [];
        state.loggedPlans[op.id] = true;
        auditEmit("planDecision", {
            operation: op.id,
            mode: Memory.invaderWaveCase?.mode,
            configuredMode: Memory.invaderWaveCase?.mode || null,
            plan: plan?.key || "hold",
            kind: plan?.kind || null,
            bodyParts: body.length,
            bodyCost: body.length ? auditCost(body) : 0,
            capacity: room.energyCapacityAvailable,
            availableEnergy: room.energyAvailable,
            hostiles: hostiles.map(creep => creep.name),
            travelTicks: op.choice.travel,
        });
    }
    for (const row of Memory.outerInvaderHistory || []) {
        if (row.result && !state.ended[row.id]) {
            state.ended[row.id] = true;
            auditEmit("operationEnded", {
                operation: row.id,
                result: row.result,
                plan: row.plan || "hold",
                sent: row.sent || 0,
                engaged: row.engaged || null,
                survivorsAtDecision: row.survivorsAtDecision ?? null,
                lowestHits: row.lowestHits ?? null,
                ended: row.ended,
            });
        }
    }
    const alive = Object.values(Game.creeps).filter(creep => creep.name.startsWith("audit-defender-"));
    const aliveNames = new Set(alive.map(creep => creep.name));
    for (const [name, wasAlive] of Object.entries(state.liveDefenders)) {
        if (wasAlive && !aliveNames.has(name) && !state.retired[name]) {
            auditEmit("defenderLost", {name});
            state.liveDefenders[name] = false;
        }
    }
    for (const creep of alive) {
        state.liveDefenders[creep.name] = true;
        if (!creep.spawning && !state.ready[creep.name]) {
            state.ready[creep.name] = true;
            auditEmit("defenderReady", {name: creep.name, bodyParts: creep.body.length, hits: creep.hits});
        }
    }
}

module.exports.loop = function () {
    const room = Game.rooms[AUDIT_ROOM];
    if (!room) throw new Error(`Missing audit room ${AUDIT_ROOM}`);
    const memory = Memory.rooms[AUDIT_ROOM] || (Memory.rooms[AUDIT_ROOM] = {});
    memory.stationSources ||= {
        audit: {id: "audit-source", pathTime: 1, pathOriginRoom: AUDIT_ROOM},
    };

    const hostiles = room.find(FIND_HOSTILE_CREEPS).filter(creep => creep.owner?.username === "Invader");
    auditSeededInvaderAI(room, hostiles);
    auditRefill(room);

    // Run assigned defenders with the same production entry point used by the bot.
    const state = auditState();
    for (const [name, task] of Object.entries(state.taskByName)) {
        const creep = Game.creeps[name];
        if (creep && !creep.spawning && task) {
            if (!state.runLogged?.[name]) {
                state.runLogged ||= {};
                state.runLogged[name] = true;
                const op = Memory.rooms?.[task.roomName]?.outerInvaderOperation;
                auditEmit("defenderTask", {
                    name,
                    taskRoom: task.roomName,
                    taskOrderId: task.outerInvaderOrder?.id || null,
                    operationId: op?.id || null,
                    operationResult: op?.result || null,
                    hostiles: room.find(FIND_HOSTILE_CREEPS).map(hostile => hostile.name),
                });
            }
            OuterInvaderDefense.run(creep, task);
        }
    }

    const spawnRoom = room;
    OuterInvaderDefense.dispatch(AUDIT_ROOM, spawnRoom, room, (_data, options) => ({
        roomName: AUDIT_ROOM,
        home: AUDIT_ROOM,
        outerInvaderOrder: options.outerInvaderOrder,
    }));

    auditRecycle(room);
    auditLogNewState(room);
};
