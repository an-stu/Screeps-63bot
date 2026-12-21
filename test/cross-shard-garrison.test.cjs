/**
 * Bounded VM regressions for the W31N51 cross-shard garrison protocol.
 * These mocks exercise plan handoff, accepted spawn requests, last-moment
 * portal authorization, and the target-room combat frame without simulating
 * Screeps pathfinding or the full spawn/boost engine.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "modules", "team_raL1.js"), "utf8");
const teamL2Src = fs.readFileSync(path.join(root, "modules", "teamL2.js"), "utf8");

function loadTeamL2Bodies(ctx) {
    const team = {
        console: {log() {}},
        Logger: {log() {}},
        global: null,
        ManagerCreeps: ctx.ManagerCreeps,
        TOUGH: ctx.TOUGH,
        RANGED_ATTACK: ctx.RANGED_ATTACK,
        MOVE: ctx.MOVE,
        HEAL: ctx.HEAL,
        ATTACK: ctx.ATTACK,
        WORK: ctx.WORK,
        CARRY: ctx.CARRY,
        CLAIM: ctx.CLAIM,
        UtilsTask: ctx.UtilsTask,
        ManagerCrossShard: ctx.ManagerCrossShard,
        ManagerFlags: ctx.ManagerFlags,
        Game: ctx.Game,
    };
    team.global = team;
    vm.runInNewContext(teamL2Src, team, {filename: "teamL2.js"});
    return {
        teamL2: team.teamL2,
        ra: team.teamL2.getR2H2ra(),
        healer: team.teamL2.getR2H2heal(),
    };
}

function load({time = 100000, shard = "shard3", spawnCount = 4} = {}) {
    let missionSeq = 0;
    let spawnSeq = 0;
    let ctx;
    const acceptedSpawns = [];
    const spawnAttempts = [];
    const partBoost = {
        tough: "XGHO2",
        ranged_attack: "XKHO2",
        move: "XZHO2",
        heal: "XLHO2",
    };

    function profileForSlot(slot) {
        return slot % 2 === 0 ? ctx.TeamL2Bodies.ra : ctx.TeamL2Bodies.healer;
    }
    function toughFrontBody(slot) {
        const body = profileForSlot(slot);
        return [...body.filter(part => part === ctx.TOUGH), ...body.filter(part => part !== ctx.TOUGH)];
    }
    function boostMapForSlot(slot) {
        const body = profileForSlot(slot);
        const counts = body.reduce((out, part) => {
            out[part] = (out[part] || 0) + 1;
            return out;
        }, {});
        return {
            XGHO2: counts[ctx.TOUGH] * 30,
            XKHO2: counts[ctx.RANGED_ATTACK] * 30,
            XZHO2: counts[ctx.MOVE] * 30,
            XLHO2: counts[ctx.HEAL] * 30,
        };
    }
    function acceptedT3Body(body, tasks) {
        if (!Array.isArray(body) || body.length !== 50) return false;
        const task = (tasks || []).find(t => t.taskName === "crossShardGarrison");
        if (!task || !Number.isInteger(task.slot) || task.slot < 0 || task.slot > 3) return false;
        const expected = toughFrontBody(task.slot);
        if (!body.every((part, i) => part === expected[i]) || body.slice(0, 11).some(part => part !== ctx.TOUGH)) return false;
        const boostTask = (tasks || []).find(t => t.taskName === "boostCreepBodyPart");
        if (!boostTask || !boostTask.data) return false;
        const expectedBoosts = boostMapForSlot(task.slot);
        return Object.keys(expectedBoosts).every(resource => boostTask.data[resource] === expectedBoosts[resource])
            && Object.keys(boostTask.data).length === 4;
    }

    ctx = {
        console: {log() {}},
        log() {},
        Logger: {log() {}, warning() {}},
        Creep: function () {},
        RoomPosition: function (x, y, roomName) {
            this.x = x;
            this.y = y;
            this.roomName = roomName;
            this.isEqualTo = other => !!other && this.x === other.x && this.y === other.y
                && this.roomName === other.roomName;
            this.getDirectionTo = other => other.x > this.x ? 3 : other.x < this.x ? 7
                : other.y > this.y ? 5 : other.y < this.y ? 1 : 0;
        },
        ManagerCreeps: {
            calcBodyPart(spec) {
                const out = [];
                (Array.isArray(spec) ? spec : Object.keys(spec).map(k => [k, spec[k]]))
                    .forEach(([part, count]) => {
                        for (let i = 0; i < count; i++) out.push(part);
                    });
                return out;
            },
        },
        ManagerFlags: {getFlagsByPrefix() { return []; }},
        ManagerCrossShard: {
            calls: [],
            addCrossShardRequest(toShard, mission, id) {
                const request = {toShard, id: id || "m" + (++missionSeq), mission};
                this.calls.push(request);
                return request.id;
            },
        },
        StationLab: {
            calls: [],
            boostAble(room, boost) {
                this.calls.push({room, boost});
                return true;
            },
            generatorBoostResTask(boost, room, options) {
                return [{taskName: "boostCreepBodyPart", regFun: "registerBoostCreep", data: boost, ...options}];
            },
        },
        StationHive: {
            acceptedSpawns,
            spawnAttempts,
            trySpawn(room, targetRoom, body, role, tasks) {
                const call = {room, targetRoom, body: body.slice(), role, tasks: tasks.slice()};
                const isScout = tasks.some(t => t.taskName === "crossShardGarrisonScout");
                const accepted = isScout
                    ? body.length === 1 && body[0] === "move"
                    : acceptedT3Body(body, tasks);
                spawnAttempts.push({...call, accepted});
                if (!accepted) return undefined;
                const spawn = room.spawn.find(s => !s.spawning && !room.spawnedMap[s.id] && s.isActive());
                if (!spawn) return undefined;

                const name = "garrison_" + (++spawnSeq);
                spawn.spawning = {name};
                const creep = {
                    name,
                    spawning: true,
                    ticksToLive: undefined,
                    room: {name: room.name},
                    body: body.map(type => ({type, boost: partBoost[type], hits: 100})),
                    memory: {tasks},
                };
                ctx.Game.creeps[name] = creep;
                const acceptedCall = {...call, name, creep, isScout};
                acceptedSpawns.push(acceptedCall);
                return name;
            },
        },
        Utils: {getBodyEnergyNeed: body => body.length * 100},
        UtilsTask: {
            taskData(taskName, regFun, ops = {}) {
                return {taskName, regFun, ...ops};
            },
            taskFlag(flag, taskName, regFun, ops = {}) {
                return this.taskData(taskName, regFun, {id: flag.name, ...ops});
            },
        },
        TOUGH: "tough",
        ATTACK: "attack",
        RANGED_ATTACK: "ranged_attack",
        MOVE: "move",
        HEAL: "heal",
        WORK: "work",
        CARRY: "carry",
        CLAIM: "claim",
        OK: 0,
        ERR_NOT_IN_RANGE: -9,
        RESOURCE_ENERGY: "energy",
        FIND_HOSTILE_CREEPS: 1,
        FIND_HOSTILE_POWER_CREEPS: 2,
        FIND_HOSTILE_STRUCTURES: 113,
        FIND_STRUCTURES: 4,
        FIND_MY_STRUCTURES: 5,
        FIND_CREEPS: 6,
        TOP: 1,
        RIGHT: 3,
        BOTTOM: 5,
        LEFT: 7,
        STRUCTURE_TOWER: "tower",
        OBSTACLE_OBJECT_TYPES: [],
        TERRAIN_MASK_WALL: 1,
        BOOST_RES: {
            damage: ["G", "GHO2", "XGHO2"],
            rangedAttack: ["K", "KHO2", "XKHO2"],
            fatigue: ["Z", "ZHO2", "XZHO2"],
            heal: ["L", "LHO2", "XLHO2"],
        },
        BOOSTS: {
            tough: {XGHO2: {damage: 0.3}},
            ranged_attack: {XKHO2: {rangedAttack: 4}},
            move: {XZHO2: {fatigue: 2}},
            heal: {XLHO2: {heal: 4, rangedHeal: 4}},
        },
        Game: {
            time,
            shard: {name: shard},
            creeps: {},
            rooms: {},
            flags: {},
            map: {
                getRoomLinearDistance: () => 1,
                getRoomTerrain: () => ({get: () => 0}),
                findExit: () => [],
            },
        },
        PathFinder: {
            calls: [],
            search(start, goals, options) {
                this.calls.push({start, goals, options});
                options?.roomCallback?.(start.roomName);
                return {
                    incomplete: false,
                    path: [new ctx.RoomPosition(start.x + 1, start.y, start.roomName)],
                };
            },
        },
        Memory: {creeps: {}, missions: {}},
        global: null,
    };
    const teamL2 = loadTeamL2Bodies(ctx);
    ctx.teamL2 = teamL2.teamL2;
    ctx.TeamL2Bodies = {ra: teamL2.ra, healer: teamL2.healer};
    ctx.global = ctx;
    vm.runInNewContext(src, ctx, {filename: "team_raL1.js"});
    ctx.acceptedSpawns = acceptedSpawns;
    ctx.spawnAttempts = spawnAttempts;
    return ctx;
}

function makeSpawnRoom(ctx, spawnCount = 4) {
    return {
        name: "W31N55",
        my: true,
        currentEnergyAvailable: 100000,
        energyAvailable: 100000,
        spawnedMap: {},
        spawn: Array.from({length: spawnCount}, (_, i) => ({
            id: "spawn" + i,
            pos: {x: 25 + (i % 2), y: 25 + Math.floor(i / 2), roomName: "W31N55"},
            spawning: null,
            isActive: () => true,
        })),
    };
}

function cfg(ctx, overrides = {}) {
    const value = Object.assign({
        ...(overrides.targetShard && overrides.targetShard!=="shard2" || overrides.roomName && overrides.roomName!=="W31N51" ? {} : require("./fortress-fixture.cjs").route),
        active: true,
        roomName: "W31N51",
        targetShard: "shard2",
        originShard: "shard3",
        spawnRoom: "W31N55",
        anchor: {x: 25, y: 25},
        squad: 4,
        wave: 0,
        leadTicks: 2500,
        path: {path: [{shard: "shard3", roomName: "W30N50", x: 30, y: 8}]},
        landingRoute: ["W30N50", "W30N51", "W31N51"],
    }, overrides);
    ctx.Memory.crossShardGarrisons = {[value.roomName]: value};
    ctx.Game.rooms.W31N55 = makeSpawnRoom(ctx);
    return value;
}

function freshRemote({open = true, prepare = false, members = [], scoutTtl = 0, observedAt = Date.now()} = {}) {
    return {open, prepare, members, scoutTtl, observedAt};
}

function roleBody(ctx, slot) {
    const raw = slot % 2 === 0 ? ctx.TeamL2Bodies.ra : ctx.TeamL2Bodies.healer;
    return [...raw.filter(part => part === ctx.TOUGH), ...raw.filter(part => part !== ctx.TOUGH)];
}

function boostMapForSlot(ctx, slot) {
    const body = slot % 2 === 0 ? ctx.TeamL2Bodies.ra : ctx.TeamL2Bodies.healer;
    const counts = body.reduce((out, part) => {
        out[part] = (out[part] || 0) + 1;
        return out;
    }, {});
    return {
        XGHO2: counts[ctx.TOUGH] * 30,
        XKHO2: counts[ctx.RANGED_ATTACK] * 30,
        XZHO2: counts[ctx.MOVE] * 30,
        XLHO2: counts[ctx.HEAL] * 30,
    };
}

function boostedT3Body(ctx, slot = 0) {
    const boost = {tough: "XGHO2", ranged_attack: "XKHO2", move: "XZHO2", heal: "XLHO2"};
    return roleBody(ctx, slot).map(type => ({type, boost: boost[type], hits: 100}));
}

function assertRoleBody(ctx, body, slot, message = "") {
    const expected = roleBody(ctx, slot);
    const counts = expected.reduce((out, part) => {
        out[part] = (out[part] || 0) + 1;
        return out;
    }, {});
    assert.equal(body.length, 50, message + " body is 50 parts");
    assert.deepEqual(Array.from(body), Array.from(expected), message + " ordered teamL2 body with TOUGH front");
    assert.ok(body.slice(0, 11).every(part => part === ctx.TOUGH), message + " has 11 front-loaded TOUGH");
    assert.equal(counts[ctx.TOUGH], 11);
    assert.equal(counts[ctx.MOVE], 10);
    assert.equal(counts[ctx.RANGED_ATTACK], slot % 2 === 0 ? 21 : 8);
    assert.equal(counts[ctx.HEAL], slot % 2 === 0 ? 8 : 21);
}

function memberRecords(names, ttls, wave = 0) {
    return names.map((name, slot) => [slot, name, ttls[slot], true, wave]);
}

// 1. Generic (non-W31 tripwire) garrisons retain the capped Safe Mode lead:
// closed at 2500 and 1001, open at 1000.
{
    const ctx = load({shard: "shard2"});
    const c = cfg(ctx, {roomName: "W31N50", leadTicks: 2500});
    const room = {
        name: "W31N50",
        controller: {my: true, safeMode: 2500, safeModeAvailable: 3},
        tower: [],
        getHostileCreeps() { return [{
            name: "hydra", owner: {username: "Enemy"}, hits: 5000,
            pos: {x: 40, y: 25}, body: [{type: "ranged_attack", hits: 100}],
            getActiveBodyparts: type => type === "ranged_attack" ? 1 : 0,
        }]; },
    };
    ctx.Game.rooms.W31N50 = room;
    const targetMember = fullMember(ctx, "wave-member", 0);
    targetMember.room = {name: "W31N50"};
    targetMember.memory.tasks[0].roomName = "W31N50";
    targetMember.memory.tasks[0].garrisonRoom = "W31N50";
    targetMember.ticksToLive = 1000;
    targetMember.memory.tasks[0].wave = 9;
    ctx.Game.creeps[targetMember.name] = targetMember;

    ctx.CrossShardGarrison.exec();
    let plan = ctx.ManagerCrossShard.calls.at(-1).mission.data;
    assert.equal(c.audit.dispatchWindow, 1000);
    assert.deepEqual(Array.from(plan.members[0]), [0, "wave-member", 1000, true, 9],
        "target frame preserves the exact slot and deployment wave");
    assert.equal(plan.open, false, "2500 configured lead must remain capped and closed");

    ctx.Game.time += 20;
    room.controller.safeMode = 1001;
    ctx.CrossShardGarrison.exec();
    plan = ctx.ManagerCrossShard.calls.at(-1).mission.data;
    assert.equal(plan.open, false, "one tick above the cap stays closed");

    ctx.Game.time += 20;
    room.controller.safeMode = 1000;
    ctx.CrossShardGarrison.exec();
    plan = ctx.ManagerCrossShard.calls.at(-1).mission.data;
    assert.equal(plan.open, false, "safe mode overrides the dispatch threshold");
}

// 2. Origin rejects stale plan frames and will not dispatch from stale or
// current-but-closed remote state.
{
    const ctx = load({shard: "shard3"});
    const c = cfg(ctx, {roomName: "W31N50", remote: freshRemote({open: true, observedAt: Date.now() - 200000})});
    const stale = {
        roomName: c.roomName, targetShard: "shard2", observedAt: Date.now() - 200000,
        open: false, members: [], scoutTtl: 0,
    };
    assert.equal(ctx.CrossShardGarrison.receivePlan(stale), false, "stale plan must be rejected");
    assert.equal(c.remote.open, true, "stale closed frame must not overwrite the last plan");

    ctx.CrossShardGarrison.exec();
    assert.equal(ctx.acceptedSpawns.length, 0, "stale open state must fail closed");

    const closed = {
        roomName: c.roomName, targetShard: "shard2", observedAt: Date.now(),
        open: false, members: [], scoutTtl: 0,
    };
    assert.equal(ctx.CrossShardGarrison.receivePlan(closed), true);
    assert.equal(c.dispatchEnabled, false);
    ctx.Game.time += 10;
    delete ctx.Game._crossGarrisonUnits;
    ctx.CrossShardGarrison.exec();
    assert.equal(ctx.acceptedSpawns.length, 0, "fresh closed plan must not spawn a scout or member");
    assert.equal(c.dispatchError, "waiting observed spawn or assembly");
}

// 3. A six-unit request is capped to the four all-in-one slots. The initial
// scout plus three members consume four spawns; once one spawn frees, slot 3
// fills. All four accepted member bodies must be fully T3 and no reserve slots
// may be created or duplicated.
{
    const ctx = load({shard: "shard3"});
    const c = cfg(ctx, {squad: 6, remote: freshRemote()});
    assert.equal(ctx.CrossShardGarrison.squad(c), 4, "six configured requests still produce only four members");
    ctx.CrossShardGarrison.exec();

    const scouts = ctx.acceptedSpawns.filter(call => call.isScout);
    const members = ctx.acceptedSpawns.filter(call => !call.isScout);
    assert.equal(scouts.length, 1);
    assert.deepEqual(Array.from(scouts[0].body), [ctx.MOVE]);
    assert.equal(members.length, 3, "three free spawn slots after the scout should accept multiple members");
    assert.deepEqual(members.map(call => call.tasks[0].slot), [0, 1, 2]);
    assert.ok(members.every(call => Number.isFinite(call.tasks[0].wave)),
        "each accepted member carries a numeric deployment wave");
    assert.ok(members.every(call => call.tasks[0].wave === c.wave),
        "all first-wave members share the current wave identifier");
    for (const call of members) {
        const slot = call.tasks[0].slot;
        assert.equal(call.tasks[0].taskName, "crossShardGarrison");
        assert.equal(call.tasks[1].requireFullT3, true, "stationed members request the extended strict T3 window");
        assertRoleBody(ctx, Array.from(call.body), slot, "spawn slot " + slot);
        assert.deepEqual({...call.tasks[1].data}, boostMapForSlot(ctx, slot),
            "boost request must match the RA/healer role assigned to this slot");
        assert.deepEqual(
            call.creep.body.reduce((counts, p) => {
                const key = p.type + ":" + p.boost;
                counts[key] = (counts[key] || 0) + 1;
                return counts;
            }, {}),
            {
                ["tough:XGHO2"]: 11,
                ["ranged_attack:XKHO2"]: slot % 2 === 0 ? 21 : 8,
                ["move:XZHO2"]: 10,
                ["heal:XLHO2"]: slot % 2 === 0 ? 8 : 21,
            },
            "accepted creep must match its fully T3-boosted same-slot R2H2 role",
        );
    }
    assert.ok(ctx.acceptedSpawns.every(call => call.isScout
        || (call.body.length === 50 && call.tasks.some(t => t.taskName === "boostCreepBodyPart"))));
    assert.deepEqual(Object.keys(c.roster).sort(), ["0", "1", "2"]);

    ctx.Game.rooms.W31N55.spawn[0].spawning = null;
    ctx.Game.time += 10;
    delete ctx.Game._crossGarrisonUnits;
    ctx.CrossShardGarrison.exec();
    const allMembers = ctx.acceptedSpawns.filter(call => !call.isScout);
    assert.equal(allMembers.length, 4, "the fourth and final member fills slot 3");
    assert.deepEqual(allMembers.map(call => call.tasks[0].slot), [0, 1, 2, 3]);
    assert.ok(allMembers.every(call => call.tasks[0].wave === c.wave));
    assert.deepEqual(Object.keys(c.roster).sort(), ["0", "1", "2", "3"]);
    assert.ok(!Object.keys(c.roster).some(slot => Number(slot) >= 4), "no reserve slots are spawned");

    const count = ctx.acceptedSpawns.length;
    ctx.Game.time += 10;
    delete ctx.Game._crossGarrisonUnits;
    ctx.CrossShardGarrison.exec();
    assert.equal(ctx.acceptedSpawns.length, count, "occupied slots and active scout must not be duplicated");
    assert.deepEqual(Object.keys(c.roster).sort(), ["0", "1", "2", "3"]);
}

// 4. A near-expiry deployed cohort is refreshed as one four-member wave, not
// as an isolated highway replacement. New tasks occupy slots 0-3 together.
{
    const ctx = load({shard: "shard3", spawnCount: 4});
    const names = ["old0", "old1", "old2", "old3"];
    const c = cfg(ctx, {
        wave: 7,
        squad: 6,
        remote: freshRemote({
            members: memberRecords(names, [750, 750, 750, 750], 7),
            scoutTtl: 500,
        }),
        roster: Object.fromEntries(names.map((name, slot) => [slot, {name, tick: 99000, wave: 7}])),
    });
    ctx.CrossShardGarrison.exec();
    const refreshed = ctx.acceptedSpawns.filter(call => !call.isScout);
    assert.equal(refreshed.length, 4, "expiry refreshes the complete 2x2 unit");
    assert.deepEqual(refreshed.map(call => call.tasks[0].slot), [0, 1, 2, 3]);
    assert.ok(refreshed.every(call => call.tasks[0].wave === c.wave && call.tasks[0].wave !== 7),
        "all replacement slots share one new wave ID");
    assert.deepEqual(Object.keys(c.roster).sort(), ["0", "1", "2", "3"]);
    for (const call of refreshed) {
        const slot = call.tasks[0].slot;
        assertRoleBody(ctx, Array.from(call.body), slot, "refreshed slot " + slot);
        assert.deepEqual({...call.tasks[1].data}, boostMapForSlot(ctx, slot));
    }
    assert.equal(ctx.CrossShardGarrison.squad(c), 4);
}

function makePortalContext(options = {}) {
    const remote = Object.hasOwn(options, "remote") ? options.remote : freshRemote();
    const landing = Object.hasOwn(options, "landing")
        ? options.landing
        : {observedAt: Date.now(), room: "W30N50", clear: true};
    const ctx = load({shard: "shard3"});
    // Keep these portal-validation cases generic; the separate W31-specific
    // regression below exercises its four-name release gate explicitly.
    const c = cfg(ctx, {remote, landing, wave: 1, targetShard: "shard1"});
    const portal = {
        id: "portal-1",
        pos: {roomName: "W30N50", x: 30, y: 8},
        destination: {shard: "shard1", room: "W30N50"},
    };
    return {ctx, c, portal};
}

function portalTask(roomName = "W31N51", kind = "member", slot = 0, wave = 1) {
    return {roomName, slot, wave, garrisonPortal: {roomName, kind, slot, wave}};
}

function fullMember(ctx, name, slot = 0) {
    const garrisonTask = {taskName: "crossShardGarrison", roomName: "W31N51", slot, wave: 1};
    return {name, body: boostedT3Body(ctx, slot), memory: {tasks: [garrisonTask]}};
}

// 5. Member portal entry fails closed on missing/stale/closed plans, stale or
// armed landing reports, wrong landing room/portal, and incomplete boosts.
{
    const {ctx, portal} = makePortalContext({remote: undefined});
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(fullMember(ctx, "missing"), portalTask(), portal), false);
}
{
    const {ctx, portal} = makePortalContext({
        remote: freshRemote({open: true, observedAt: Date.now() - 200000}),
    });
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(fullMember(ctx, "stale"), portalTask(), portal), false);
}
{
    const {ctx, portal} = makePortalContext({remote: freshRemote({open: false})});
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(fullMember(ctx, "closed"), portalTask(), portal), false);
}
{
    const {ctx, portal} = makePortalContext({
        landing: {observedAt: Date.now() - 100000, room: "W30N50", clear: true},
    });
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(fullMember(ctx, "stale-clear"), portalTask(), portal), false);
}
{
    const {ctx, portal} = makePortalContext({
        landing: {observedAt: Date.now(), room: "W30N50", clear: false},
    });
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(fullMember(ctx, "armed-clear"), portalTask(), portal), false);
}
{
    // Opting out of the landing gate lets a wave cross on a stale or unsafe
    // report (user 2026-12-11: nobody camps the landing room).
    const {ctx, portal} = makePortalContext({
        landing: {observedAt: Date.now() - 700000, room: "W30N50", clear: false},
    });
    ctx.Memory.crossShardGarrisons.W31N51.landingGate = false;
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(fullMember(ctx, "gate-off"), portalTask(), portal), true,
        "landingGate:false crosses without a fresh clear report");
}
{
    const {ctx, portal} = makePortalContext({
        landing: {observedAt: Date.now(), room: "W31N51", clear: true},
    });
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(fullMember(ctx, "wrong-clear-room"), portalTask(), portal), false);
}
{
    const {ctx, portal} = makePortalContext();
    const wrongRoom = {...portal, destination: {...portal.destination, room: "W31N51"}};
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(fullMember(ctx, "wrong-portal-room"), portalTask(), wrongRoom), false);
    const wrongShard = {...portal, destination: {...portal.destination, shard: "shard2"}};
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(fullMember(ctx, "wrong-portal-shard"), portalTask(), wrongShard), false);
    const partial = {name: "partial", body: [{type: ctx.MOVE, boost: "XZHO2", hits: 100}]};
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(partial, portalTask(), portal), false);
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(fullMember(ctx, "wrong-role", 1),
        portalTask("W31N51", "member", 0), portal), false, "healer setup cannot occupy an RA slot");
    const underBoosted = fullMember(ctx, "under-boosted", 0);
    underBoosted.body.find(p => p.type === ctx.TOUGH).boost = "GHO2";
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(underBoosted, portalTask(), portal), false,
        "one missing same-slot T3 boost blocks portal entry");
}

// 6. The target scout reports an unsafe armed landing and cannot report from
// an unexpected room. The origin accepts only a clear report for the pinned
// landing room, which is then required for member entry.
{
    const target = load({shard: "shard2"});
    const armed = {
        name: "armed-landing-hostile",
        body: [{type: "ranged_attack", hits: 100}],
        getActiveBodyparts(type) { return type === target.RANGED_ATTACK ? 1 : 0; },
    };
    const room = {
        name: "W30N50",
        controller: {},
        getHostileCreeps() { return [armed]; },
        find() { return []; },
    };
    const task = {
        roomName: "W31N51", originShard: "shard3", targetShard: "shard2",
        landingRoom: "W30N50",
    };
    target.CrossShardGarrison.scout({room, ticksToLive: 1000}, task);
    const unsafeFrame = target.ManagerCrossShard.calls[0].mission.data;
    assert.equal(unsafeFrame.landingRoom, "W30N50");
    assert.equal(unsafeFrame.clear, false, "armed hostile makes the landing report unsafe");

    const source = load({shard: "shard3"});
    const c = cfg(source);
    assert.equal(source.CrossShardGarrison.receivePlan({...unsafeFrame, roomName: c.roomName}, true), true);
    const portal = {
        id: "portal-1", pos: {roomName: "W30N50", x: 30, y: 8},
        destination: {shard: "shard2", room: "W30N50"},
    };
    assert.equal(source.CrossShardGarrison.canEnterPortal(fullMember(source, "unsafe"), portalTask(), portal), false);
    assert.equal(source.CrossShardGarrison.receivePlan({
        ...unsafeFrame, roomName: c.roomName, landingRoom: "W30N51", clear: true,
    }, true), false, "origin rejects a clear report from the wrong landing room");

    const wrongRoom = load({shard: "shard2"});
    const wrongTask = {...task, landingRoom: "W30N50"};
    wrongRoom.CrossShardGarrison.scout({
        room: {...room, name: "W30N51"},
        ticksToLive: 1000,
    }, wrongTask);
    assert.equal(wrongRoom.ManagerCrossShard.calls.length, 0, "scout in an unexpected room sends no landing report");
}

// 7. A scout may enter before the member-clear report exists, but only through
// the same live, verified shard+room portal configured for this garrison.
{
    const {ctx, portal} = makePortalContext({landing: undefined});
    const scout = {name: "scout", body: [{type: ctx.MOVE, hits: 100}]};
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(scout, portalTask("W31N51", "scout"), portal), true);
    const wrongRoom = {...portal, destination: {...portal.destination, room: "W31N51"}};
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(scout, portalTask("W31N51", "scout"), wrongRoom), false);
    const wrongShard = {...portal, destination: {...portal.destination, shard: "shard2"}};
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(scout, portalTask("W31N51", "scout"), wrongShard), false);
    const stale = {...portal};
    ctx.Memory.crossShardGarrisons.W31N51.remote = freshRemote({
        open: true, observedAt: Date.now() - 200000,
    });
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(scout, portalTask("W31N51", "scout"), stale), false);
}

// 8. Portal occupancy permits one distinct creep per portal per tick, allows
// retries by that same creep, and resets on the next simulated tick.
{
    const {ctx, portal} = makePortalContext();
    const a = fullMember(ctx, "member-a", 0), b = fullMember(ctx, "member-b", 1);
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(a, portalTask("W31N51", "member", 0), portal), true);
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(a, portalTask("W31N51", "member", 0), portal), true,
        "same creep can retry its own hop");
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(b, portalTask("W31N51", "member", 1), portal), false,
        "second creep cannot share this tick's portal");
    ctx.Game.time += 1;
    ctx.Game._garrisonPortalUsed = {};
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(b, portalTask("W31N51", "member", 1), portal), true,
        "portal can accept the next tick");
}

function combatRoom(ctx, {safeMode = 0, hostiles = [], name = "W31N51"} = {}) {
    const exits = [{x: 49, y: 25, roomName: "W31N55"}];
    return {
        name,
        controller: {my: true, safeMode, pos: {x: 10, y: 10, roomName: name}},
        tower: [],
        getHostileCreeps() { return hostiles; },
        find(type) {
            if (type === ctx.RIGHT) return exits;
            if (type === ctx.FIND_STRUCTURES) return [];
            if (type === ctx.FIND_CREEPS) return Object.values(ctx.Game.creeps).filter(c => c.room === this);
            if (type === ctx.FIND_HOSTILE_POWER_CREEPS || type === ctx.FIND_HOSTILE_STRUCTURES) return [];
            return [];
        },
    };
}

function combatCreep(ctx, room, name, slot, pos, {heal = false, hits = 1000, hitsMax = 1000} = {}) {
    const body = [{type: ctx.RANGED_ATTACK, hits: 100}];
    if (heal) body.push({type: ctx.HEAL, boost: "XLHO2", hits: 100});
    const actions = [];
    const task = {
        taskName: "crossShardGarrison", roomName: room.name, garrisonRoom: room.name,
        slot, originShard: "shard3", targetShard: "shard2",
    };
    return {
        name, room, body, task, actions,
        hits, hitsMax, ticksToLive: 1200, spawning: false,
        pos: {x: pos[0], y: pos[1], roomName: room.name},
        memory: {tasks: [task]},
        getActiveBodyparts(type) {
            return body.filter(p => p.type === type && p.hits > 0).length;
        },
        heal(target) { actions.push(["heal", target.name]); },
        rangedHeal(target) { actions.push(["rangedHeal", target.name]); },
        rangedAttack(target) { actions.push(["rangedAttack", target.name]); },
        rangedMassAttack() { actions.push(["rangedMassAttack"]); },
        moveTo(target, options) { actions.push(["moveTo", target.x, target.y, options]); },
        move(direction) { actions.push(["move", direction]); },
    };
}

function hostile(ctx, name, x, y, {heal = false, hits = 5000, hitsMax = 5000, roomName = "W31N51"} = {}) {
    const body = [{type: ctx.RANGED_ATTACK, hits: 100}];
    if (heal) body.push({type: ctx.HEAL, boost: "XLHO2", hits: 100});
    return {
        name, id: name, hits, hitsMax, body,
        pos: {x, y, roomName},
        getActiveBodyparts(type) {
            return body.filter(p => p.type === type && p.hits > 0).length;
        },
    };
}

function installCombatCrew(ctx, room, members) {
    ctx.Game.rooms[room.name] = room;
    ctx.Game.creeps = Object.fromEntries(members.map(c => [c.name, c]));
}

function installReplayPathing(ctx, room, members, {walls = [], unreachable = false} = {}) {
    const wallCells = new Set(walls.map(([x, y]) => x + "," + y));
    const terrain = {get(x, y) { return wallCells.has(x + "," + y) ? ctx.TERRAIN_MASK_WALL : 0; }};
    ctx.Game.map.getRoomTerrain = () => terrain;
    const calls = [];
    const directions = [[0, 0], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];

    function makeMatrix() {
        const values = new Map();
        return {
            clone() {
                const clone = makeMatrix();
                for (const [key, value] of values) clone.set(...key.split(",").map(Number), value);
                return clone;
            },
            get(x, y) { return values.get(x + "," + y) || 0; },
            set(x, y, value) { values.set(x + "," + y, value); },
        };
    }

    for (const member of members) {
        member.body.push({type: ctx.MOVE, hits: 100});
        const old = member.pos;
        const pos = new ctx.RoomPosition(old.x, old.y, room.name);
        pos.isEqualTo = other => !!other && pos.x === other.x && pos.y === other.y
            && pos.roomName === other.roomName;
        pos.getDirectionTo = (x, y) => {
            const targetX = typeof x === "object" ? x.x : x;
            const targetY = typeof x === "object" ? x.y : y;
            const dx = Math.sign(targetX - pos.x), dy = Math.sign(targetY - pos.y);
            return directions.findIndex(([a, b]) => a === dx && b === dy);
        };
        pos.findPathTo = (target, options = {}) => {
            calls.push({name: member.name, from: {x: pos.x, y: pos.y}, target: {x: target.x, y: target.y}});
            if (unreachable) return [];
            const matrix = makeMatrix();
            const costs = options.costCallback?.(room.name, matrix) || matrix;
            const range = options.range ?? 1;
            const queue = [{x: pos.x, y: pos.y}];
            const parent = new Map([[pos.x + "," + pos.y, null]]);
            let goal;
            for (let index = 0; index < queue.length; index++) {
                const here = queue[index];
                if (Math.max(Math.abs(here.x - target.x), Math.abs(here.y - target.y)) <= range) {
                    goal = here;
                    break;
                }
                for (const [dx, dy] of directions.slice(1)) {
                    const x = here.x + dx, y = here.y + dy, key = x + "," + y;
                    if (x < 0 || x > 49 || y < 0 || y > 49 || parent.has(key)
                        || terrain.get(x, y) === ctx.TERRAIN_MASK_WALL || costs.get(x, y) === 255) continue;
                    parent.set(key, here.x + "," + here.y);
                    queue.push({x, y});
                }
            }
            if (!goal) return [];
            const route = [];
            let key = goal.x + "," + goal.y;
            while (parent.get(key) !== null) {
                const [x, y] = key.split(",").map(Number);
                route.push(new ctx.RoomPosition(x, y, room.name));
                key = parent.get(key);
            }
            return route.reverse();
        };
        member.pos = pos;
    }
    return {calls, wallCells};
}

function makeReplayGarrison(ctx, hostiles, pathOptions = {}) {
    cfg(ctx, {anchor: {x: 41, y: 35}});
    const room = combatRoom(ctx, {hostiles});
    const find = room.find.bind(room);
    const ramps = [
        {x: 35, y: 31, hits: 27_769_895},
        {x: 36, y: 31, hits: 25_211_369},
        {x: 37, y: 31, hits: 924_897},
    ].map(({x, y, hits}) => ({structureType: "rampart", my: true, isPublic: false, hits,
        pos: {x, y, roomName: room.name}}));
    room.find = type => type === ctx.FIND_STRUCTURES ? ramps : find(type);
    const positions = [[37, 32], [36, 31], [36, 32], [37, 28]];
    const hitPoints = [3795, 4858, 3691, 1874];
    const members = positions.map((pos, slot) => combatCreep(ctx, room, "replay" + slot, slot, pos, {
        heal: slot % 2 === 1, hits: hitPoints[slot], hitsMax: 5000,
    }));
    installCombatCrew(ctx, room, members);
    const pathing = installReplayPathing(ctx, room, members, pathOptions);
    return {room, members, ramps, pathing};
}

// 9. A single cached combat frame gives all members the same in-range focus;
// healers re-rank the patients after each heal, and members do not
// chase a hostile outside the covered firing area.
{
    const ctx = load({shard: "shard2"});
    cfg(ctx, {roomName: "W31N50", anchor: {x: 25, y: 25}, squad: 6});
    const enemy = hostile(ctx, "enemy", 27, 25, {roomName: "W31N50"});
    const room = combatRoom(ctx, {name: "W31N50", hostiles: [enemy]});
    const posts = [[25, 25], [25, 26], [26, 25], [26, 26]];
    const members = [
        combatCreep(ctx, room, "g0", 0, posts[0], {heal: true}),
        combatCreep(ctx, room, "g1", 1, posts[1], {heal: true}),
        combatCreep(ctx, room, "g2", 2, posts[2], {hits: 760}),
        combatCreep(ctx, room, "g3", 3, posts[3], {hits: 800}),
    ];
    installCombatCrew(ctx, room, members);

    const frame = ctx.CrossShardGarrison.combatFrame(room);
    assert.equal(frame.slots.length, 4, "combat formation has no reserve slots");
    assert.deepEqual(Array.from(frame.posts.slice(0, 4), p => [p.x, p.y]), posts);
    assert.equal(frame.formed, true);
    assert.equal(frame.focus, enemy);
    assert.equal(ctx.CrossShardGarrison.towerFocus(room), enemy, "tower and member focus share the same frame");
    assert.equal(frame.heal.get("g0").patient.name, "g2");
    assert.equal(frame.heal.get("g1").patient.name, "g3", "the first heal has already brought g2 above g3");
    assert.equal(frame.heal.get("g0").direct, true);
    assert.equal(frame.heal.get("g1").direct, true);

    for (const member of members) ctx.CrossShardGarrison.defend(member, member.task);
    const shots = members.flatMap(c => c.actions.filter(a =>
        a[0] === "rangedAttack" || a[0] === "rangedMassAttack"));
    assert.equal(shots.length, 4, "every slot fires, adjacent slots with mass RA");
    assert.ok(members.flatMap(c => c.actions.filter(a => a[0] === "rangedAttack"))
        .every(a => a[1] === enemy.name), "2~3 range slots concentrate on the one shared focus");
    assert.ok(members[0].actions.some(a => a[0] === "heal" && a[1] === "g2"));
    assert.ok(members[1].actions.some(a => a[0] === "heal" && a[1] === "g3"));

    const distant = hostile(ctx, "distant", 40, 40, {roomName: "W31N50"});
    const tower = {my: true, pos: {x: 25, y: 25, roomName: "W31N51"}, store: {energy: 1000}};
    const noChaseRoom = combatRoom(ctx, {name: "W31N50", hostiles: [distant]});
    noChaseRoom.tower = [tower];
    const noChase = posts.map((pos, slot) => combatCreep(ctx, noChaseRoom, "still" + slot, slot,
        slot === 0 ? [20, 20] : pos));
    installCombatCrew(ctx, noChaseRoom, noChase);
    const noChaseFrame = ctx.CrossShardGarrison.combatFrame(noChaseRoom);
    assert.equal(noChaseFrame.focus, undefined, "out-of-range threats are not selected for pursuit");
    for (const member of noChase) ctx.CrossShardGarrison.defend(member, member.task);
    for (const member of noChase) {
        assert.ok(!member.actions.some(a => a[0] === "rangedAttack"), "garrison does not attack a distant target");
        for (const action of member.actions.filter(a => a[0] === "moveTo")) {
            const post = noChaseFrame.posts[member.task.slot];
            assert.deepEqual([action[1], action[2]], [post.x, post.y], "movement only returns to the member's assigned post");
            assert.ok(Math.max(Math.abs(action[1] - tower.pos.x), Math.abs(action[2] - tower.pos.y)) <= 7,
                "hold movement remains within tower coverage");
        }
    }
}

// 10. In Safe Mode, an out-of-position member still assembles at its assigned
// post, while armed visible hostiles are suppressed from focus/attack actions.
{
    const ctx = load({shard: "shard2"});
    cfg(ctx, {roomName: "W31N50", anchor: {x: 25, y: 25}, squad: 4});
    const enemy = hostile(ctx, "safe-mode-hostile", 26, 25, {roomName: "W31N50"});
    const room = combatRoom(ctx, {name: "W31N50", safeMode: 500, hostiles: [enemy]});
    const members = [
        combatCreep(ctx, room, "g0", 0, [20, 20]),
        combatCreep(ctx, room, "g1", 1, [20, 21]),
        combatCreep(ctx, room, "g2", 2, [20, 22]),
        combatCreep(ctx, room, "g3", 3, [20, 23]),
    ];
    installCombatCrew(ctx, room, members);
    const frame = ctx.CrossShardGarrison.combatFrame(room);
    assert.equal(frame.armed.length, 0, "Safe Mode suppresses hostile combat planning");
    assert.equal(frame.focus, undefined);
    assert.equal(frame.formed, false);

    ctx.CrossShardGarrison.defend(members[0], members[0].task);
    assert.ok(members[0].actions.some(a => a[0] === "moveTo"
        && a[1] === frame.posts[0].x && a[2] === frame.posts[0].y),
    "Safe Mode does not disable formation assembly");
    assert.ok(!members[0].actions.some(a => a[0] === "rangedAttack"), "no attack intent while the frame is safe");
}

function transitCreep(ctx, room, name, slot, pos, wave = 4) {
    const task = {
        taskName: "crossShardGarrison", roomName: "W31N51", garrisonRoom: "W31N51",
        slot, wave, originShard: "shard3", targetShard: "shard2",
        homeRoom: "W31N55", landingRoom: "W30N50",
        originRoute: ["W31N55", "W30N50"], landingRoute: ["W30N50", "W30N51", "W31N51"],
        portalPath: [{shard: "shard3", roomName: "W30N50", x: 30, y: 8}],
    };
    const actions = [];
    const body = boostedT3Body(ctx, slot);
    const creepPos = new ctx.RoomPosition(pos.x, pos.y, room.name);
    return {
        name, room, pos: creepPos, body, task, actions,
        spawning: false, fatigue: 0, ticksToLive: 1200, hits: 10000, hitsMax: 10000,
        memory: {tasks: [task]},
        getActiveBodyparts(type) { return body.filter(p => p.type === type && p.hits > 0).length; },
        lastTask() { return task; },
        moveTo(target, options) { actions.push(["moveTo", target.x, target.y, target.roomName, options]); },
        move(direction) { actions.push(["move", direction]); },
        addTask(next) { actions.push(["addTask", next]); return this; },
        execLastTask() { actions.push(["execLastTask"]); return this; },
    };
}

// 11. Three members may assemble locally but never independently begin the
// origin route or portal transit. Once all four are in a 2x2, one shared
// direction step is issued for the entire cohort at most once per tick.
{
    const ctx = load({shard: "shard3"});
    const c = cfg(ctx, {
        wave: 4,
        remote: freshRemote({members: [], scoutTtl: 500}),
        originRoute: ["W31N55", "W30N50"], squareExits: {},
    });
    const room = ctx.Game.rooms.W31N55;
    room.find = function (type) {
        if (type === ctx.RIGHT) return [{x: 49, y: 25, roomName: this.name}];
        if (type === ctx.FIND_CREEPS) return Object.values(ctx.Game.creeps).filter(creep => creep.room === this);
        if (type === ctx.FIND_STRUCTURES) return [];
        return [];
    };
    ctx.Game.map.findExit = () => ctx.RIGHT;
    const posts = [[25, 25], [25, 26], [26, 25], [26, 26]];
    const firstThree = posts.slice(0, 3).map((pos, slot) =>
        transitCreep(ctx, room, "partial" + slot, slot,
            slot === 0 ? {x: 20, y: 20} : {x: pos[0], y: pos[1]}));
    ctx.Game.creeps = Object.fromEntries(firstThree.map(creep => [creep.name, creep]));
    let groupMoves = 0, squareChecks = 0;
    ctx.WarCache = {getMoveAbleCostMatrix() { return {}; }};
    ctx.WarTeamCore = {action: {
        team4checkSquarePos({ _creeps }) {
            squareChecks++;
            assert.equal(_creeps.length, 4, "only a complete four-member cohort can make a square step");
            return true;
        },
        moveByDirection({ _creeps, _direction }) {
            groupMoves++;
            assert.equal(_creeps.length, 4);
            return true;
        },
    }};

    ctx.CrossShardGarrison.defend(firstThree[0], firstThree[0].task);
    assert.equal(groupMoves, 0, "partial cohort may not travel as a group");
    assert.equal(ctx.PathFinder.calls.length, 0, "partial cohort does not path toward a portal");
    assert.ok(firstThree[0].actions.some(a => a[0] === "moveTo" && a[3] === room.name),
        "partial cohort may only reposition to its local muster post");
    assert.ok(!firstThree[0].actions.some(a => a[0] === "addTask" || a[0] === "execLastTask"),
        "partial cohort does not start the cross-shard movement task");

    firstThree[0].pos.x = 25;
    firstThree[0].pos.y = 25;
    firstThree[0].actions.length = 0;
    const fourth = transitCreep(ctx, room, "partial3", 3, {x: posts[3][0], y: posts[3][1]});
    ctx.Game.creeps[fourth.name] = fourth;
    ctx.Game._crossGarrisonUnits = {};
    ctx.CrossShardGarrison.defend(firstThree[0], firstThree[0].task);
    for (const member of [firstThree[1], firstThree[2], fourth]) {
        ctx.CrossShardGarrison.defend(member, member.task);
    }
    assert.equal(groupMoves, 1, "complete cohort advances with one shared direction intent per tick");
    assert.equal(squareChecks, 1);
    assert.equal(ctx.PathFinder.calls.length, 1);
    assert.ok([firstThree[0], firstThree[1], firstThree[2], fourth]
        .every(member => !member.actions.some(a => a[0] === "moveTo")),
    "coordinated route step does not fall back to independent creep movement");
}

// 12. W31N51 stationing stays in the defended interior. The old external
// entry anchor (45,18) is not a legal post or combat destination.
{
    const ctx = load({shard: "shard2"});
    cfg(ctx, {anchor: {x: 41, y: 35}, entryGate: {x: 0, y: 18}, entryAnchor: {x: 45, y: 18}});
    const enemy = hostile(ctx, "at-the-border", 49, 18);
    const room = combatRoom(ctx, {hostiles: [enemy]});
    const tower = {my: true, pos: {x: 43, y: 33, roomName: room.name}, store: {energy: 600},
        getDamageTo() { return 300; }};
    room.tower = [tower];
    const members = [[41,35],[41,36],[42,35],[42,36]]
        .map((pos, slot) => combatCreep(ctx, room, "entry" + slot, slot, pos));
    installCombatCrew(ctx, room, members);
    const frame = ctx.CrossShardGarrison.combatFrame(room);
    assert.ok(frame.posts.slice(0, 4).every(p => p && p.x >= 31 && p.x <= 45 && p.y >= 28 && p.y <= 39),
        "every assigned W31N51 post is inside x31..45/y28..39");
    assert.ok(frame.posts.every(p => !p || !(p.x === 45 && p.y === 18)),
        "the historic exterior anchor is never treated as a W31 stationing post");
    assert.equal(frame.focus, undefined, "a border hostile outside the interior is not selected for pursuit");
    assert.equal(ctx.CrossShardGarrison.towerFocus(room), undefined);
    members.forEach(c => ctx.CrossShardGarrison.defend(c, c.task));
    assert.ok(members.every(c => !c.actions.some(a => a[0] === "rangedAttack" || a[0] === "rangedMassAttack")),
        "the four-member square holds its interior instead of attacking/chasing from the old entry post");
}

// 13. Do not file into a neutral post-portal leg without current vision,
// and recheck it even after a shared crossing record has been set.
{
    const ctx = load({shard: "shard2"});
    cfg(ctx);
    ctx.Game.flags = ctx.Game.flags || {};
    ctx.Game.flags.crossShardGuard_W31N51 = {pos: new ctx.RoomPosition(41, 35, "W31N51")};
    const makeRoom = (name, hostiles = []) => {
        const room = combatRoom(ctx, {hostiles});
        room.name = name;
        room.controller = undefined;
        return room;
    };
    const landing = makeRoom("W30N50");
    ctx.Game.rooms[landing.name] = landing;
    ctx.Game.map.findExit = () => ctx.RIGHT;
    const crew = [[47,25],[47,26],[48,25],[48,26]].map(([x,y],slot) =>
        transitCreep(ctx,landing,"landed"+slot,slot,{x,y}));
    const scout = transitCreep(ctx,landing,"scout",null,{x:45,y:25});
    scout.task.taskName = "crossShardGarrisonScout";
    scout.pos.findClosestByRange = () => new ctx.RoomPosition(49,25,landing.name);
    const next = "W30N51";
    ctx.Game.creeps = Object.fromEntries([...crew.slice(0,3),scout].map(c => [c.name,c]));
    ctx.CrossShardGarrison.scout(scout,scout.task);
    assert.equal(scout.actions.length,0,"landing scout stays until all four slots have landed");
    const gate=ctx.Memory.crossShardGarrisons.W31N51;
    gate.singleSquad=true;
    gate.audit={keeper:{ready:true}};
    ctx.CrossShardGarrison.scout(scout,scout.task);
    assert.equal(scout.actions[0]?.[0],"moveTo","posted pair leaves scout free to verify unseen aid corridor");
    scout.actions.length=0;
    delete gate.singleSquad;
    delete gate.audit;
    ctx.Game.creeps[crew[3].name] = crew[3];
    ctx.Game._crossGarrisonUnits = {};
    ctx.CrossShardGarrison.scout(scout,scout.task);
    assert.equal(scout.actions[0]?.[0],"moveTo","scout advances to observe the next leg");

    ctx.CrossShardGarrison.travel(crew[0],crew[0].task,true);
    assert.equal(crew[0].task.roomExit,undefined,"no vision means no crossing");
    ctx.Game.rooms[next] = makeRoom(next,[hostile(ctx,"armed",7,39)]);
    ctx.CrossShardGarrison.travel(crew[0],crew[0].task,true);
    assert.equal(crew[0].task.roomExit,undefined,"a visible but armed leg stays closed");
    ctx.Game.rooms[next] = makeRoom(next);
    ctx.CrossShardGarrison.travel(crew[0],crew[0].task,true);
    assert.equal(crew[0].task.roomExit?.to,next,"clear live vision lets the square cross");
    assert.equal(crew[0].actions[0]?.[0],"moveTo");

    delete ctx.Game.rooms[next];
    ctx.CrossShardGarrison.travel(crew[1],crew[1].task,true);
    assert.equal(crew[1].actions.length,0,"a started crossing does not skip the next-tick check");
}

// 14. Boost expiry or a superseded wave can replace a task with recycling
// after ensure() populated the per-tick candidate list. Other creep handlers
// in that tick must ignore the stale assignments instead of throwing.
{
    const ctx = load({shard: "shard3"});
    const c = cfg(ctx, {wave: 4, remote: freshRemote({scoutTtl: 500})});
    const room = ctx.Game.rooms[c.spawnRoom];
    room.find = () => [];
    const crew = [[25,25],[25,26],[26,25],[26,26]].map(([x,y],slot) =>
        transitCreep(ctx,room,"cached"+slot,slot,{x,y}));
    const garrison = ctx.CrossShardGarrison;
    ctx.Game.creeps = Object.fromEntries(crew.map(c => [c.name,c]));
    assert.equal(garrison.units(c.roomName).length,4);
    crew[0].memory.tasks.splice(0,1,{taskName:"recycleCreep"});
    crew[1].memory.tasks = [];
    assert.doesNotThrow(() => garrison.travel(crew[2],crew[2].task,false));
    assert.equal(garrison.units(c.roomName).length,2);
    assert.equal(ctx.PathFinder.calls.length,0,"remaining pair cannot advance independently");
}

// 15. StationLab deletes completed compounds from the actual task data.
// Neither another creep of the same role nor the next wave may share it.
{
    const ctx = load({shard: "shard3", spawnCount: 4});
    const c = cfg(ctx, {remote: freshRemote({scoutTtl: 500})});
    const garrison = ctx.CrossShardGarrison;
    garrison.ensure(c);
    assert.equal(ctx.acceptedSpawns.length,4);
    const data = ctx.acceptedSpawns.map(s => s.tasks[1].data);
    for (const k of Object.keys(data[0])) delete data[0][k];
    for (const k of Object.keys(data[1])) delete data[1][k];
    assert.deepEqual({...data[2]},boostMapForSlot(ctx,2));
    assert.deepEqual({...data[3]},boostMapForSlot(ctx,3));
    ctx.Game.creeps = {};
    ctx.Game.time += 100;
    delete ctx.Game._crossGarrisonUnits;
    c.remote = freshRemote({scoutTtl: 500});
    for (const spawn of ctx.Game.rooms[c.spawnRoom].spawn) spawn.spawning = null;
    garrison.ensure(c);
    assert.equal(ctx.acceptedSpawns.length,8,"subsequent spawns still receive complete T3 recipes");
}

// 16. All fighter slots can be covered at origin while a dead (or expiring)
// scout leaves the portal closed. Refresh vision without spawning any fighters.
{
    const ctx = load({shard: "shard3"});
    const c = cfg(ctx, {wave: 4, remote: freshRemote({scoutTtl: 20})});
    const room = ctx.Game.rooms[c.spawnRoom];
    const members = [[25,25],[25,26],[26,25],[26,26]].map(([x,y],slot) =>
        transitCreep(ctx,room,"awaiting-portal-"+slot,slot,{x,y}));
    ctx.Game.creeps = Object.fromEntries(members.map(c => [c.name,c]));
    ctx.CrossShardGarrison.ensure(c);
    assert.equal(ctx.acceptedSpawns.length,1);
    assert.equal(ctx.acceptedSpawns[0].isScout,true);
}

// 17. The W31N55 exit has legal squares on the far side of a one-tile
// chokepoint. Keeping the old edge goals strands a perfectly formed crew.
{
    const ctx = load({shard: "shard3"});
    const c = cfg(ctx, {wave: 4, remote: freshRemote({scoutTtl: 500})});
    const room = ctx.Game.rooms[c.spawnRoom];
    const exit = x => new ctx.RoomPosition(x,0,room.name);
    room.find = t => t===ctx.TOP ? [exit(38),exit(41)] : [];
    room.getHostileCreeps = () => [];
    ctx.Game.map.findExit = () => ctx.TOP;
    ctx.Game.map.getRoomTerrain = () => ({get:(x,y)=>y===3&&x!==38?ctx.TERRAIN_MASK_WALL:0});
    ctx.WarCache = {getMoveAbleCostMatrix() {return {};}};
    const crew = [[2,14],[2,15],[3,14],[3,15]].map(([x,y],slot) =>
        transitCreep(ctx,room,"north-gate-"+slot,slot,{x,y}));
    for (const m of crew) m.task.originRoute = [room.name,"W31N56","W30N56"];
    ctx.Game.creeps = Object.fromEntries(crew.map(m=>[m.name,m]));
    ctx.CrossShardGarrison.travel(crew[0],crew[0].task,false);
    const goals = ctx.PathFinder.calls[0].goals;
    assert.deepEqual(Array.from(goals,g=>[g.pos.x,g.pos.y]),[[37,4]],"target the reachable side while in formation");
    assert.ok(crew.every(m=>!m.task.roomExit),"no individual movement until the squad reaches staging");
    crew.forEach((m,i)=>{m.pos.x=37+Math.floor(i/2);m.pos.y=4+i%2;});
    for (const m of crew) ctx.CrossShardGarrison.travel(m,m.task,false);
    assert.ok(crew.every(m=>m.task.roomExit?.to==="W31N56"&&m.task.roomExit.exit.x===38));
    assert.ok(crew.every(m=>m.actions.some(a=>a[0]==="moveTo"&&a[1]===38&&a[2]===0)));
}

// 18. A wave split across two origin-route rooms must walk back together.
// Every subset used to muster in its own room forever (forward half waiting
// for four, trailing half waiting for four), so the wave aged out in place
// without ever reaching the portal. Laggards now walk one room forward, but
// only while the next room is clear and only when someone is already ahead.
{
    const build = ({armed = false} = {}) => {
        const ctx = load({shard: "shard3"});
        const c = cfg(ctx, {wave: 4, remote: freshRemote({scoutTtl: 500})});
        const home = ctx.Game.rooms[c.spawnRoom];
        home.find = type => {
            if (type === ctx.TOP) return [new ctx.RoomPosition(38, 0, home.name)];
            if (type === ctx.FIND_CREEPS) return Object.values(ctx.Game.creeps).filter(e => e.room === home);
            return [];
        };
        home.getHostileCreeps = () => [];
        const north = {
            name: "W31N56", controller: undefined,
            find(type) {
                if (type === ctx.FIND_CREEPS) return Object.values(ctx.Game.creeps).filter(e => e.room === north);
                if (type === ctx.FIND_HOSTILE_CREEPS) return armed ? [hostile(ctx, "camp-north", 41, 46)] : [];
                return [];
            },
        };
        ctx.Game.rooms[north.name] = north;
        ctx.Game.map.findExit = () => ctx.TOP;
        const route = ["W31N55", "W31N56", "W30N56"];
        const rear = [[2, 15], [3, 15]].map(([x, y], i) =>
            transitCreep(ctx, home, "rear" + i, [1, 3][i], {x, y}));
        const front = [[41, 47], [42, 47]].map(([x, y], i) =>
            transitCreep(ctx, north, "front" + i, [0, 2][i], {x, y}));
        for (const m of [...rear, ...front]) {
            m.task.originRoute = route;
            m.task.roomExit = undefined;
        }
        ctx.Game.creeps = Object.fromEntries([...rear, ...front].map(m => [m.name, m]));
        return {ctx, home, north, rear, front};
    };

    // A. Split 2/2: the trailing pair walks to the W31N55 north gate, the
    // forward pair holds its muster post and never paths on its own.
    {
        const {ctx, rear, front} = build();
        for (const m of rear) ctx.CrossShardGarrison.travel(m, m.task, false);
        assert.ok(rear.every(m => m.actions.some(a => a[0] === "moveTo" && a[1] === 38 && a[2] === 0)),
            "laggards walk the one room that separates them from the wave");
        assert.equal(ctx.PathFinder.calls.length, 0, "rejoining is a plain border walk, not a route harvest");
        for (const m of front) ctx.CrossShardGarrison.travel(m, m.task, false);
        assert.ok(front.every(m => m.actions.length === 0),
            "the forward half keeps mustering at 41,47/42,47 instead of running ahead");
    }

    // B. An armed camper in the next room stops the walk one border short.
    {
        const {ctx, rear} = build({armed: true});
        for (const m of rear) ctx.CrossShardGarrison.travel(m, m.task, false);
        assert.ok(rear.every(m => !m.actions.some(a => a[0] === "moveTo" && a[1] === 38 && a[2] === 0)),
            "never file a partial squad into an armed room");
        assert.ok(rear.every(m => m.actions.length === 0), "they hold their own muster post instead");
    }

    // C. Nobody ahead on the route: a squad that never left home still may
    // not start the origin route by itself.
    {
        const {ctx, home, front} = build();
        for (const m of [front[0], front[1]]) {
            m.room = home;
            m.pos = new ctx.RoomPosition(m.pos.x === 41 ? 2 : 3, 14, home.name);
        }
        for (const m of front) ctx.CrossShardGarrison.travel(m, m.task, false);
        assert.ok(front.every(m => !m.actions.some(a => a[0] === "moveTo" && a[1] === 38 && a[2] === 0)),
            "a same-room squad regroups locally, it does not begin the route");
    }
}

// 19. The landing leg has the same split-squad deadlock. A wave that crossed
// the portal together can still lose one member at the next border: the three
// who crossed muster in the next room waiting for four, the laggard musters in
// the landing room waiting for four, and `garrisonMuster` never crosses a
// border. The origin-side rejoin step was gated to the origin shard, so the
// wave aged out two rooms short of the target (2026-11-28 live: slots 0/1/2 at
// W30N51 (12,47)+, slot 3 alone at W30N50 (16,3), no movement for ~900 ticks).
{
    const build = ({armed = false, allHome = false} = {}) => {
        const ctx = load({shard: "shard2"});
        const c = cfg(ctx, {wave: 4, remote: freshRemote({scoutTtl: 500})});
        const landing = {
            name: "W30N50", controller: undefined,
            find(type) {
                if (type === ctx.FIND_CREEPS) return Object.values(ctx.Game.creeps).filter(e => e.room === landing);
                if (type === ctx.FIND_HOSTILE_CREEPS) return [];
                return [];
            },
        };
        const next = {
            name: "W30N51", controller: undefined,
            find(type) {
                if (type === ctx.FIND_CREEPS) return Object.values(ctx.Game.creeps).filter(e => e.room === next);
                if (type === ctx.FIND_HOSTILE_CREEPS) return armed ? [hostile(ctx, "camp-next", 20, 20)] : [];
                return [];
            },
        };
        ctx.Game.rooms[landing.name] = landing;
        ctx.Game.rooms[next.name] = next;
        ctx.Game.map.findExit = () => ctx.RIGHT;
        const lag = transitCreep(ctx, landing, "lag", 3, {x: 16, y: 3});
        const front = [[12, 47], [12, 48], [13, 47]].map(([x, y], i) =>
            transitCreep(ctx, next, "front" + i, [0, 1, 2][i], {x, y}));
        for (const m of [lag, ...front]) {
            m.task.originRoute = ["W31N55", "W31N56", "W30N56"];
            m.task.roomExit = undefined;
            m.pos.findClosestByRange = () => new ctx.RoomPosition(49, 25, m.room.name);
        }
        if (allHome) {
            for (const m of front) {
                m.room = landing;
                m.pos = new ctx.RoomPosition(13 + m.task.slot, 47 + (m.task.slot % 2), landing.name);
            }
        }
        ctx.Game.creeps = Object.fromEntries([lag, ...front].map(m => [m.name, m]));
        return {ctx, landing, next, lag, front};
    };
    // The border walk is a `moveTo` onto the x=49 edge tile plus the crossing
    // `move`; mustering never produces either in these fixtures.
    const crossed = m => m.actions.some(a => a[0] === "move")
        || m.actions.some(a => a[0] === "moveTo" && a[1] === 49);

    // A. The single laggard walks the one room that separates it from the
    // squad; the three already across hold their muster square and never
    // advance on the target room by themselves.
    {
        const {ctx, lag, front} = build();
        ctx.CrossShardGarrison.travel(lag, lag.task, true);
        assert.ok(crossed(lag), "the laggard walks to the room the squad already holds");
        assert.equal(ctx.PathFinder.calls.length, 0, "rejoining is a plain border walk, not a route harvest");
        for (const m of front) ctx.CrossShardGarrison.travel(m, m.task, true);
        assert.ok(front.every(m => !crossed(m)),
            "the forward three keep mustering instead of filing into W31N51 alone");
    }

    // B. An armed room stops the walk one border short.
    {
        const {ctx, lag} = build({armed: true});
        ctx.CrossShardGarrison.travel(lag, lag.task, true);
        assert.ok(!crossed(lag), "never walk a lone laggard into an armed room");
    }

    // C. Nobody ahead on the landing route: a squad still all in the landing
    // room regroups locally instead of starting the route by itself.
    {
        const {ctx, lag, front} = build({allHome: true});
        for (const m of [lag, ...front]) ctx.CrossShardGarrison.travel(m, m.task, true);
        assert.ok([lag, ...front].every(m => !crossed(m)),
            "a same-room squad musters, it does not begin the landing route");
    }
}

// 20. A crew that crosses the border far from its post must still walk there.
// `garrisonManeuver` only scores tiles within 6 of the post, and the post
// transfer used to be gated on tower-covered entry posts (`hasEntry`), which a
// room without `entryAnchor` can never have. Four fighters then entered W31N51
// at (49,17), formed a 2x2 at (46,17) and stood there with their post at
// (41,35) — no maneuver tile and no transfer, so nothing ever moved them.
{
    const ctx = load({shard: "shard2"});
    cfg(ctx, {anchor: {x: 41, y: 35}, squad: 4});
    const room = combatRoom(ctx, {hostiles: []});
    const members = [[46, 17], [47, 17], [46, 18], [47, 18]].map(([x, y], slot) =>
        combatCreep(ctx, room, "far" + slot, slot, [x, y]));
    for (const m of members) m.body.push({type: ctx.MOVE, hits: 100});
    installCombatCrew(ctx, room, members);
    const directions = [];
    ctx.WarCache = {getMoveAbleCostMatrix() { return {}; }};
    ctx.WarTeamCore = {
        action: {
            team4checkSquarePos: () => true,
            moveByDirection: ({_direction}) => { directions.push(_direction); return true; },
        },
    };

    const frame = ctx.CrossShardGarrison.combatFrame(room);
    assert.equal(frame.formed, true, "the arriving crew is a legal 2x2");
    assert.ok(frame.transfer, "peacetime: the square walks to its post even without entry posts");
    assert.deepEqual([frame.transfer.post.x, frame.transfer.post.y],
        [frame.posts[0].x, frame.posts[0].y], "the transfer targets the assigned post");

    for (const member of members) ctx.CrossShardGarrison.defend(member, member.task);
    assert.equal(directions.length, 1, "one shared square step per tick, not four individual paths");
    assert.equal(ctx.PathFinder.calls.length, 1, "the whole square shares one path");
}

// 21. The W31 activation marker is a target-shard absolute tick. Safe Mode
// must be visibly zero at that exact tick before the target arms the config;
// only a fresh source receipt with the matching marker can re-enable it.
{
    const activationTick = 100020;
    const target = load({time: 100000, shard: "shard2"});
    const targetCfg = cfg(target, {active: false, armAfterSafeMode: activationTick});
    const room = combatRoom(target, {safeMode: 25, hostiles: []});
    target.Game.rooms.W31N51 = room;
    target.CrossShardGarrison.exec();
    assert.equal(targetCfg.active, false, "pending config remains inert before its absolute arm tick");
    assert.equal(target.ManagerCrossShard.calls.length, 0, "pending config sends no pre-arm plan");

    target.Game.time = activationTick;
    target.CrossShardGarrison.exec();
    assert.equal(targetCfg.active, false, "nonzero Safe Mode blocks arming at the marker tick");
    assert.equal(target.ManagerCrossShard.calls.length, 0, "Safe Mode prevents an arm receipt");

    room.controller.safeMode = 0;
    target.CrossShardGarrison.exec();
    assert.equal(targetCfg.active, true, "target arms once Safe Mode is confirmed at zero");
    assert.equal(targetCfg.armedFor, activationTick);
    assert.equal(targetCfg.armAfterSafeMode, undefined, "consumed pending marker is removed");
    const armedFrame = target.ManagerCrossShard.calls.at(-1).mission.data;
    assert.equal(armedFrame.armedFor, activationTick, "target receipt carries its activation marker");

    const source = load({shard: "shard3"});
    const sourceCfg = cfg(source, {active: false, armAfterSafeMode: activationTick});
    const frame = {...armedFrame, roomName: sourceCfg.roomName, observedAt: Date.now(), members: []};
    assert.equal(source.CrossShardGarrison.receivePlan({...frame, armedFor: activationTick - 10}), false,
        "a receipt for a different activation is rejected");
    assert.equal(source.CrossShardGarrison.receivePlan({...frame, observedAt: Date.now() - 200000}), false,
        "a stale arm receipt cannot activate the origin config");
    assert.equal(sourceCfg.active, false, "bad receipts leave the source pending");
    assert.equal(source.CrossShardGarrison.receivePlan(frame), true, "matching fresh receipt activates the source");
    assert.equal(sourceCfg.active, true);
    assert.equal(sourceCfg.armedFor, activationTick);
    assert.equal(sourceCfg.remote.open, false, "arming does not imply dispatch readiness");
}

// A scout that cannot be sent must not reserve the local worker spawn.
{
    const ctx=load({shard:"shard2"});
    const guard=cfg(ctx,{roomName:"E11S11",scoutRoom:"E10S11"});
    const home={name:guard.roomName,controller:{my:true},energyAvailable:800,creeps:()=>[]};
    ctx.Game.flags={};
    const next=()=>ctx.CrossShardGarrison.nextTripwire(guard,home);
    assert.equal(next(),undefined);
    ctx.Game.flags.crossShardGuard_E11S11_1A1H={pos:{roomName:home.name,x:10,y:10}};
    assert.equal(next(),"E10S11");
    ctx.Memory.crossShardBuilds={E11S11:{requireKeeperPost:true}};
    assert.equal(next(),undefined,"let the first local worker spawn before the scout");
    home.creeps=()=>[{}];
    assert.equal(next(),"E10S11");
    home.energyAvailable=300;
    assert.equal(next(),undefined);
    home.storage={};
    assert.equal(next(),"E10S11");
    delete ctx.Game.flags.crossShardGuard_E11S11_1A1H;
    assert.equal(next(),undefined,"removing the flag releases the slot immediately");
}

// 22. An observed hydralisk spawn in a watched corridor prepares at the source
// but does not open the portal. Current visible spawn state outranks remembered hints.
{
    const ctx = load({shard: "shard2"});
    cfg(ctx);
    ctx.Game.flags = ctx.Game.flags || {};
    ctx.Game.flags.crossShardGuard_W31N51 = {pos: new ctx.RoomPosition(41, 35, "W31N51")};
    const targetRoom = combatRoom(ctx, {safeMode: 0, hostiles: []});
    ctx.Game.rooms.W31N51 = targetRoom;
    const spawn = {owner: {username: "Enemy"}, structureType: "spawn",
        spawning: {name: "hydralisk_1", remainingTime: 50}};
    ctx.Game.rooms.W30N51 = {
        name: "W30N51",
        getHostileCreeps() { return []; },
        find(type) { return type === ctx.FIND_HOSTILE_STRUCTURES ? [spawn] : []; },
    };
    ctx.Memory.rooms = {};
    ctx.Memory.rooms = {W30N51: {garrisonScout: {tick: ctx.Game.time, hydralisk: false}}};

    ctx.CrossShardGarrison.exec();
    const plan = ctx.ManagerCrossShard.calls.at(-1).mission.data;
    assert.equal(plan.prepare, true, "visible hydralisk hatch schedules source-side preparation");
    assert.equal(plan.open, false, "a single preparing hydralisk does not open W31 dispatch");
    assert.equal(ctx.Memory.rooms.W30N51.garrisonScout.preparing, true,
        "visible ordinary spawn inspection replaces the stale remembered clear hint");

    const source = load({shard: "shard3"});
    const sourceCfg = cfg(source, {remote: freshRemote({open: false, prepare: true, scoutTtl: 500})});
    source.CrossShardGarrison.ensure(sourceCfg);
    assert.equal(sourceCfg.remote.open, false);
    assert.ok(source.acceptedSpawns.some(call => !call.isScout),
        "source may build the four-person wave during prepare without portal authorization");
}

// 23. A live assembled pair in either watched room opens the W31 dispatch;
// armed hostiles visible inside W31N51 are an independent immediate trigger.
{
    const ctx = load({shard: "shard2"});
    cfg(ctx);
    ctx.Game.flags = ctx.Game.flags || {};
    ctx.Game.flags.crossShardGuard_W31N51 = {pos: new ctx.RoomPosition(41, 35, "W31N51")};
    const targetRoom = combatRoom(ctx, {safeMode: 0, hostiles: []});
    ctx.Game.rooms.W31N51 = targetRoom;
    const makeThreat = (name, x) => {
        const body = [ctx.RANGED_ATTACK, ctx.RANGED_ATTACK, ctx.RANGED_ATTACK, ctx.HEAL]
            .map(type => ({type, hits: 100}));
        return {name, owner: {username: "Enemy"}, spawning: false, body,
            pos: {x, y: 34, roomName: "W30N51"},
            getActiveBodyparts(type) { return body.filter(p => p.type === type && p.hits > 0).length; }};
    };
    const pair = [makeThreat("raider-a", 40), makeThreat("raider-b", 44)];
    ctx.Game.rooms.W30N51 = {
        name: "W30N51",
        getHostileCreeps() { return pair; },
        find(type) { return type === ctx.FIND_HOSTILE_STRUCTURES ? [] : []; },
    };
    ctx.Memory.rooms = {};
    ctx.CrossShardGarrison.exec();
    let plan = ctx.ManagerCrossShard.calls.at(-1).mission.data;
    assert.equal(plan.prepare, true);
    assert.equal(plan.open, true, "two nearby live threat bodies count as assembled");

    ctx.Game.time += 20;
    ctx.Game.rooms.W30N51.getHostileCreeps = () => [];
    targetRoom.getHostileCreeps = () => [hostile(ctx, "inside-armed", 40, 35)];
    ctx.CrossShardGarrison.exec();
    plan = ctx.ManagerCrossShard.calls.at(-1).mission.data;
    assert.equal(plan.prepare, true);
    assert.equal(plan.open, true, "an armed hostile visibly in W31N51 opens immediately");

    ctx.Game.time += 20;
    targetRoom.getHostileCreeps = () => [];
    ctx.Game.rooms.W30N51.getHostileCreeps = () => [];
    ctx.CrossShardGarrison.exec();
    plan = ctx.ManagerCrossShard.calls.at(-1).mission.data;
    assert.equal(plan.prepare, false);
    assert.equal(plan.open, false, "clear current rooms close both preparation and dispatch");
}

// 24. A W31 member cannot use the generic entry alone: release requires a
// fresh open frame, clear landing, a matching wave, and all four named current
// boosted members at the portal for the first hop.
{
    const ctx = load({shard: "shard3"});
    const c = cfg(ctx, {
        wave: 8,
        remote: freshRemote({open: false, prepare: true}),
        landing: {observedAt: Date.now(), room: "W30N50", clear: true},
    });
    const portal = {id: "w31-portal", pos: {roomName: "W30N50", x: 30, y: 8},
        destination: {shard: "shard2", room: "W30N50"}};
    const names = ["w31-g0", "w31-g1", "w31-g2", "w31-g3"];
    const crew = names.map((name, slot) => {
        const member = fullMember(ctx, name, slot);
        member.memory.tasks[0].wave = c.wave;
        member.pos = {x: 28 + slot % 3, y: 8, roomName: "W30N50"};
        return member;
    });
    c.portalCrew = {wave: c.wave, names};
    ctx.Game.creeps = Object.fromEntries(crew.map(member => [member.name, member]));
    const firstTask = portalTask("W31N51", "member", 0, c.wave);
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(crew[0], firstTask, portal), false,
        "prepare-only frame does not authorize transit");

    c.remote = freshRemote({open: true});
    c.landing.clear = false;
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(crew[0], firstTask, portal), false,
        "an armed landing report still blocks the first hop");
    c.landing.clear = true;
    const release = c.portalCrew;
    delete c.portalCrew;
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(crew[0], firstTask, portal), false,
        "a W31 member without a four-name portal release stays home");
    c.portalCrew = release;
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(crew[0], portalTask("W31N51", "member", 0, c.wave - 1), portal), false,
        "a task from an older deployment wave cannot enter");

    delete ctx.Game.creeps[names[3]];
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(crew[0], firstTask, portal), false,
        "three current names are not enough for the first hop");
    ctx.Game.creeps[names[3]] = crew[3];
    crew[3].pos = {x: 40, y: 8, roomName: "W30N50"};
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(crew[0], firstTask, portal), false,
        "all four named members must actually muster within four tiles of the portal");
    crew[3].pos = {x: 31, y: 8, roomName: "W30N50"};

    assert.equal(ctx.CrossShardGarrison.canEnterPortal(crew[0], firstTask, portal), true,
        "first member may enter only after the exact four-person release is present");
    assert.equal(c.portalCrew.startedAt, ctx.Game.time, "the first accepted hop starts a bounded release window");
    for (let slot = 1; slot < 4; slot++) {
        ctx.Game.time++;
        ctx.Game._garrisonPortalUsed = {};
        assert.equal(ctx.CrossShardGarrison.canEnterPortal(crew[slot],
            portalTask("W31N51", "member", slot, c.wave), portal), true,
        "remaining named member " + slot + " may follow the same release");
    }
    ctx.Game.time = c.portalCrew.startedAt + 31;
    ctx.Game._garrisonPortalUsed = {};
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(crew[0], firstTask, portal), false,
        "a partial crossing release expires after its short window");
}

// The two waves can't use one another's release or reserve the same portal
// step, even when both fully boosted quartets reach the portal together.
{
    const ctx=load({shard:"shard3"});
    const c=cfg(ctx,{wave:8,guard:{enabled:true,wave:9},remote:freshRemote(),
        landing:{observedAt:Date.now(),room:"W30N50",clear:true}});
    const portal={id:"shared-portal",pos:{roomName:"W30N50",x:30,y:8},
        destination:{shard:"shard2",room:"W30N50"}};
    const make=(wave,cohort)=>Array.from({length:4},(_,slot)=>{
        const m=fullMember(ctx,`w${wave}-s${slot}`,slot);
        Object.assign(m.memory.tasks[0],{wave,cohort});
        m.pos={x:28+slot%2,y:8+Math.floor(slot/2),roomName:"W30N50"};
        return m;
    });
    const keeper=make(8), guard=make(9,"defense");
    ctx.Game.creeps=Object.fromEntries([...keeper,...guard].map(c=>[c.name,c]));
    c.portalCrew={wave:8,names:keeper.map(c=>c.name)};
    const gt=portalTask("W31N51","member",0,9);
    gt.garrisonPortal.cohort="defense";
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(guard[0],gt,portal),false,"keeper release cannot open guard transit");
    c.guard.portalCrew={wave:9,names:guard.map(c=>c.name)};
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(guard[0],gt,portal),true);
    assert.equal(c.portalCrew.startedAt,undefined,"guard crossing doesn't start the keeper's clock");
    const kt=portalTask("W31N51","member",0,8);
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(keeper[0],kt,portal),false,"one actual hop per portal per tick");
    ctx.Game.time++;ctx.Game._garrisonPortalUsed={};
    assert.equal(ctx.CrossShardGarrison.canEnterPortal(keeper[0],kt,portal),true);
}

// 25. W31 stationing and square steps remain inside x31..45/y28..39. The
// old external entry anchor cannot pull a post outward; paths and 2x2 steps
// are both checked at the boundary.
{
    const ctx = load({shard: "shard2"});
    cfg(ctx, {anchor: {x: 41, y: 35}, entryGate: {x: 0, y: 18}, entryAnchor: {x: 45, y: 18}});
    const room = combatRoom(ctx, {hostiles: []});
    const members = [[44,35],[44,36],[45,35],[45,36]].map((pos, slot) => {
        const member = combatCreep(ctx, room, "edge" + slot, slot, pos);
        member.body.push({type: ctx.MOVE, hits: 100});
        return member;
    });
    installCombatCrew(ctx, room, members);
    const frame = ctx.CrossShardGarrison.combatFrame(room);
    assert.ok(frame.posts.slice(0, 4).every(p => p && p.x >= 31 && p.x <= 45 && p.y >= 28 && p.y <= 39));
    assert.equal(frame.formed, true);

    const issued = [];
    ctx.WarTeamCore = {action: {
        team4checkSquarePos() { return true; },
        moveByDirection({ _direction }) { issued.push(_direction); return true; },
    }};
    frame.direction = 3; // right would move the two x=45 members beyond the defended zone.
    members.forEach(member => ctx.CrossShardGarrison.defend(member, member.task));
    assert.equal(issued.length, 0, "a shared step may not take any W31 member beyond x=45");

    const solo = combatCreep(ctx, room, "bounded-path", 0, [31, 28]);
    installCombatCrew(ctx, room, [solo]);
    delete room._garrisonCombatFrame;
    delete ctx.Game._crossGarrisonUnits;
    const blocked = new Set();
    solo.pos.findPathTo = (_post, options) => {
        const matrix = {clone() { return this; }, set(x, y, cost) { if (cost === 255) blocked.add(x + "," + y); }};
        options.costCallback(room.name, matrix);
        return [{x: 30, y: 28, roomName: room.name}];
    };
    ctx.CrossShardGarrison.defend(solo, solo.task);
    assert.ok(blocked.has("30,28"), "the local path matrix marks outside tiles impassable");
    assert.ok(!solo.actions.some(action => action[0] === "move"),
        "a path result outside x31..45/y28..39 is never issued");
}

// 26. A healer using rangedHeal does not issue rangedAttack in the same tick;
// keep the two ranged intents from competing on a W31 cross-shard defender.
{
    const ctx = load({shard: "shard2"});
    cfg(ctx, {anchor: {x: 41, y: 35}});
    const enemy = hostile(ctx, "ranged-heal-target", 44, 35);
    const room = combatRoom(ctx, {hostiles: [enemy]});
    const healer = combatCreep(ctx, room, "ranged-healer", 0, [41, 35], {heal: true});
    const members = [
        healer,
        combatCreep(ctx, room, "patient", 1, [43, 35], {hits: 400}),
        combatCreep(ctx, room, "mate2", 2, [42, 36]),
        combatCreep(ctx, room, "mate3", 3, [43, 36]),
    ];
    for (const member of members) {
        member.pos.findPathTo = target => [{x: target.x, y: target.y, roomName: room.name}];
        member.pos.getDirectionTo = (x, y) => x > member.pos.x ? 3 : x < member.pos.x ? 7
            : y > member.pos.y ? 5 : y < member.pos.y ? 1 : 0;
    }
    installCombatCrew(ctx, room, members);
    const frame = ctx.CrossShardGarrison.combatFrame(room);
    assert.equal(frame.heal.get(healer.name).direct, false, "the injured patient is in ranged-heal range");
    assert.equal(frame.focus, enemy, "other in-zone shooters retain a shared target");
    ctx.CrossShardGarrison.defend(healer, healer.task);
    assert.ok(healer.actions.some(action => action[0] === "rangedHeal"), "healer uses rangedHeal");
    assert.ok(!healer.actions.some(action => action[0] === "rangedAttack" || action[0] === "rangedMassAttack"),
        "no ranged-attack intent is issued when this creep used rangedHeal");
}

// In a temporarily split formation, an out-of-range team focus and a mild
// injury must not consume a defender's shot at a nearby WORK-only creeper.
{
    const ctx=load({shard:"shard2"});
    cfg(ctx,{anchor:{x:41,y:35}});
    const weak=hostile(ctx,"focus",31,32,{hits:1});
    const work=hostile(ctx,"dismantler",43,32);
    work.body[0].type=ctx.WORK;
    const room=combatRoom(ctx,{hostiles:[weak,work]});
    const members=[combatCreep(ctx,room,"focus-shooter",0,[34,32]),
        combatCreep(ctx,room,"local-shooter",1,[40,32],{heal:true}),
        combatCreep(ctx,room,"mild-patient",2,[38,32],{hits:900}),
        combatCreep(ctx,room,"nearby-mate",3,[37,33])];
    installCombatCrew(ctx,room,members);
    installReplayPathing(ctx,room,members);
    const frame=ctx.CrossShardGarrison.combatFrame(room);
    assert.equal(frame.focus,weak,"the team still favors a killable shared target");
    assert.equal(frame.shots.get("local-shooter"),work,"shoot a reachable dismantler instead of idling");
    assert.ok(!frame.heal.has("local-shooter"),"do not trade a shot for minor ranged healing");
    ctx.CrossShardGarrison.defend(members[1],members[1].task);
    assert.ok(members[1].actions.some(a=>a[0]==="rangedAttack"&&a[1]===work.name));
}

// The 78698335 ingress was four entrants in a line. Neither a partial
// landing nor a four-creep column should be sent to the inner post alone.
{
    const ctx=load({shard:"shard2"});
    cfg(ctx,{anchor:{x:41,y:35}});
    const enemy=hostile(ctx,"shooting-at-ingress",36,21);
    const room=combatRoom(ctx,{hostiles:[enemy]});
    const members=[[38,19],[40,18],[39,18],[41,19]].map((p,i)=>combatCreep(ctx,room,"ingress"+i,i,p));
    installCombatCrew(ctx,room,members.slice(0,3));
    const partial=ctx.CrossShardGarrison.combatFrame(room);
    assert.equal(partial.entryRally,true,"do not route the first three independently onto the front line");
    delete room._garrisonCombatFrame;
    delete ctx.Game._crossGarrisonUnits;
    installCombatCrew(ctx,room,members);
    const frame=ctx.CrossShardGarrison.combatFrame(room);
    assert.equal(frame.formed,false);
    assert.equal(frame.entryRally,true);
    assert.ok(frame.posts.length===4&&frame.posts.every(p=>p.y<28),"rally nearby before entering");
    assert.equal(frame.focus,enemy,"an enemy within range can be shot regardless of entry position");
    ctx.CrossShardGarrison.defend(members[0],members[0].task);
    assert.ok(members[0].actions.some(a=>a[0]==="rangedAttack"));
}

// Two walkable north ramparts cover the ranged slots of a legal square;
// the anchor several tiles deeper must not pull it away from that option.
{
    const ctx=load({shard:"shard2"});
    cfg(ctx,{anchor:{x:41,y:35}});
    const enemy=hostile(ctx,"at-the-wall",37,30);
    const room=combatRoom(ctx,{hostiles:[enemy]});
    const ramps=[35,36,37].map(x=>({structureType:"rampart",my:true,hits:1_234_000,
        pos:{x,y:31,roomName:room.name}}));
    const coveredRoomFind=room.find;
    room.find=function(type){return type===ctx.FIND_STRUCTURES?ramps:coveredRoomFind.call(this,type);};
    const members=[[37,33],[37,34],[38,33],[38,34]].map((p,i)=>{
        const c=combatCreep(ctx,room,"covered"+i,i,p);
        c.body.push({type:ctx.MOVE,hits:100});
        return c;
    });
    installCombatCrew(ctx,room,members);
    ctx.WarCache={getMoveAbleCostMatrix(){return {clone(){return this;},set(){}};}};
    const moves=[];
    ctx.WarTeamCore={action:{team4checkSquarePos:()=>true,
        moveByDirection:args=>{moves.push(args._direction);return true;}}};
    const frame=ctx.CrossShardGarrison.combatFrame(room);
    assert.equal(frame.formed,true);
    assert.ok([frame.posts[0],frame.posts[2]].every(p=>p.y===31&&p.x>=35&&p.x<=37));
    assert.equal(frame.transfer?.post.y,31,"shared repositioning targets rampart cover");
    for(const c of members)ctx.CrossShardGarrison.defend(c,c.task);
    assert.equal(moves.length,1,"cover advance issues only one shared square step");
    assert.ok(members.every(c=>!c.actions.some(a=>a[0]==="moveTo")));
}

// Wounds alone do not trigger tower support when assigned squad healing
// more than covers the incoming shot.
{
    const ctx=load({shard:"shard2"});
    cfg(ctx,{anchor:{x:41,y:35}});
    const enemy=hostile(ctx,"weak-volley",42,33);
    const room=combatRoom(ctx,{hostiles:[enemy]});
    const members=[[41,35],[41,36],[42,35],[42,36]].map(([x,y],i)=>
        combatCreep(ctx,room,"heal"+i,i,[x,y],{heal:i===1||i===3,hits:i===0?400:1000}));
    installCombatCrew(ctx,room,members);
    assert.equal(ctx.CrossShardGarrison.towerAssist(room)?.patient,undefined);
    assert.ok(ctx.CrossShardGarrison.towerAssist(room),"squad takes responsibility for its own healing");
}

// W31N51 replay 78698361: the healer on (36,31) was left in cover at
// the start of the tick, whereas the old fixed slot (37,33) pulled it off.
{
    const ctx=load({time:78698361,shard:"shard2"});
    const enemy=hostile(ctx,"replay-ranged",40,29);
    const {room,members}=makeReplayGarrison(ctx,[enemy]);
    const f=ctx.CrossShardGarrison.combatFrame(room);
    assert.equal(f.reform?.mode,"regroup","the split replay should regroup around its live rampart");
    assert.equal(f.reform.steps.has(members[1].name),false,"do not leave the healthy (36,31) rampart to reform");
    assert.ok(f.reform.steps.has(members[3].name),"the separated healer moves toward the covered square instead");
    members.forEach(c=>ctx.CrossShardGarrison.defend(c,c.task));
    assert.ok(members[1].actions.every(a=>a[0]!=="move"&&a[0]!=="moveTo"));
    assert.ok(members[3].actions.some(a=>a[0]==="move"));
}

// If no safe common route exists, do not order arbitrary single escapes.
{
    const ctx=load({time:78698361,shard:"shard2"});
    const {room,members}=makeReplayGarrison(ctx,[hostile(ctx,"blocking-enemy",40,29)],{unreachable:true});
    const f=ctx.CrossShardGarrison.combatFrame(room);
    assert.equal(f.reform?.mode,"hold");
    for(const c of members)ctx.CrossShardGarrison.defend(c,c.task);
    assert.ok(members.every(c=>c.actions.every(a=>a[0]!=="move"&&a[0]!=="moveTo")));
}

// A narrow covered lane has no 2x2 containing the anchor; if every member
// can safely reach the same rear square, release the retreat together.
{
    const ctx=load({time:78698362,shard:"shard2"});
    cfg(ctx,{anchor:{x:41,y:35}});
    const room=combatRoom(ctx,{hostiles:[hostile(ctx,"lane-enemy",42,31)]});
    const find=room.find.bind(room);
    room.find=type=>type===ctx.FIND_STRUCTURES?[{structureType:"rampart",my:true,
        hits:25_211_369,pos:{x:36,y:31,roomName:room.name}}]:find(type);
    const members=[[40,31],[36,31],[45,34],[40,38]].map((p,i)=>combatCreep(ctx,room,"retreat"+i,i,p));
    installCombatCrew(ctx,room,members);
    installReplayPathing(ctx,room,members,{walls:[[35,31],[37,31]]});
    const f=ctx.CrossShardGarrison.combatFrame(room);
    assert.equal(f.reform?.mode,"retreat");
    assert.equal(f.reform.steps.size,4,"all four share one safe fallback decision");
    for(const c of members)ctx.CrossShardGarrison.defend(c,c.task);
    assert.ok(members.every(c=>c.actions.filter(a=>a[0]==="move").length===1));
}

// A breakable wall absorbs the front of the volley before TOUGH;
// the result is not unconditional immunity, or damage to the body first.
{
    const ctx=load({time:78698361,shard:"shard2"});
    const enemy=hostile(ctx,"volley",37,30);
    for(let i=1;i<10;i++)enemy.body.push({type:ctx.RANGED_ATTACK,hits:100});
    const {room,members,ramps}=makeReplayGarrison(ctx,[enemy]);
    const guard=members[1];
    ctx.replayVolley={guard,room,enemy};
    const projected=()=>vm.runInContext(
        "garrisonIncomingOn(replayVolley.guard,replayVolley.guard.pos,[replayVolley.enemy],garrisonOwnedCover(replayVolley.room))",
        ctx);
    assert.equal(projected(),0,"healthy own rampart absorbs the whole volley");
    ramps[1].hits=60;
    delete room._garrisonOwnedCover;
    assert.equal(projected(),40,"a wall with 60 hits absorbs that much of the 100-point volley");
    guard.body.unshift({type:ctx.TOUGH,boost:"XGHO2",hits:100});
    assert.equal(projected(),12,"TOUGH applies only to the 40 points that might reach the creep");
}

// Replay 78700032: an exposed, split 2R2H must not issue four independent
// moves to the old interior post while taking the enemy volley.
{
    const ctx=load({time:78700032,shard:"shard2"});
    cfg(ctx,{anchor:{x:41,y:35}});
    const room=combatRoom(ctx,{hostiles:[hostile(ctx,"hydralisk_5",42,37),hostile(ctx,"hydralisk_6",42,36)]});
    const positions=[[41,36],[41,37],[43,37],[41,38]], hp=[4082,509,4059,1527];
    const members=positions.map((p,i)=>combatCreep(ctx,room,"post-breach"+i,i,p,{hits:hp[i],hitsMax:5000}));
    installCombatCrew(ctx,room,members);
    installReplayPathing(ctx,room,members,{unreachable:true});
    const frame=ctx.CrossShardGarrison.combatFrame(room);
    assert.equal(frame.formed,false);
    assert.equal(frame.reform?.mode,"hold","exposed split squads must use the shared reassembly/retreat decision");
    members.forEach(c=>ctx.CrossShardGarrison.defend(c,c.task));
    assert.ok(members.every(c=>c.actions.every(a=>a[0]!=="move"&&a[0]!=="moveTo")));
}

// With the replay's positions and HP, use two competing predicted volleys.
// A reachable rescue must not be ignored just because another ally has a
// larger projected deficit and was the first patient in the old model.
{
    const ctx=load({time:78700032,shard:"shard2"});
    const room=combatRoom(ctx);
    const positions=[[41,36],[41,37],[43,37],[41,38]], hp=[4082,509,4059,1527];
    const members=positions.map((p,i)=>{
        const c=combatCreep(ctx,room,"medic-priority"+i,i,p,{hits:hp[i],hitsMax:5000});
        for(let j=0;j<(i%2?21:8);j++)c.body.push({type:ctx.HEAL,boost:"XLHO2",hits:100});
        return c;
    });
    ctx.replayMedics=members;
    ctx.replayEstimates=new Map(members.map((c,i)=>[c.name,[0,748,4900,952][i]]));
    const plan=vm.runInContext("garrisonPlanHealing(replayMedics,replayEstimates)",ctx);
    assert.equal(plan.heal.get(members[1].name).patient,members[1],"the 509 HP healer can save itself");
    assert.ok(plan.projected.get(members[1].name)<members[1].hitsMax);
    assert.ok([...plan.heal.values()].some(h=>h.patient===members[2]),"remaining heals still cover the other incoming volley");
}

// A foe already in the residential square must not be ignored just because
// the only sheltered holding post is too far away (or has been destroyed).
{
    const ctx=load({shard:"shard2"});
    cfg(ctx,{anchor:{x:31,y:28}});
    const intruder=hostile(ctx,"inside-dismantler",40,36);
    intruder.body[0].type=ctx.WORK;
    const room=combatRoom(ctx,{hostiles:[intruder]});
    const members=[[31,28],[31,29],[32,28],[32,29]].map((p,i)=>combatCreep(ctx,room,"clear"+i,i,p));
    installCombatCrew(ctx,room,members);
    installReplayPathing(ctx,room,members);
    const frame=ctx.CrossShardGarrison.combatFrame(room);
    assert.ok(frame.transfer,"leave the idle initial post to intercept an intruder already inside");
    assert.ok(frame.posts.every(p=>Math.max(Math.abs(p.x-40),Math.abs(p.y-36))<=3),
        "prioritize a legal firing square over a stationary shelter outside attack range");

    // Live split: two sheltered members are too far apart to form around both
    // walls. With a WORK-only intruder, no live volley can punish regrouping.
    delete room._garrisonCombatFrame;
    delete room._garrisonOwnedCover;
    delete ctx.Game._crossGarrisonUnits;
    const find=room.find.bind(room);
    room.find=type=>type===ctx.FIND_STRUCTURES?[31,36].map(x=>({structureType:"rampart",my:true,
        hits:20_000_000,pos:{x,y:31,roomName:room.name}})):find(type);
    const split=[[31,31],[36,31],[35,30],[36,30]].map((p,i)=>combatCreep(ctx,room,"split-clear"+i,i,p));
    installCombatCrew(ctx,room,split);
    installReplayPathing(ctx,room,split);
    const pursuit=ctx.CrossShardGarrison.combatFrame(room);
    assert.equal(pursuit.reform,undefined,"distant ramparts must not lock a squad without incoming fire");
    assert.ok(pursuit.posts.every(p=>Math.max(Math.abs(p.x-40),Math.abs(p.y-36))<=3));
}

// Explicit corridor defense is wave-specific, not an unsafe global change.
{
    const ctx=load({shard:"shard2"});
    cfg(ctx,{corridorDefense:{roomName:"W30N51",wave:84796640}});
    ctx.Game.rooms.W30N51=combatRoom(ctx,{name:"W30N51",hostiles:[hostile(ctx,"corridor-ra",27,22,{roomName:"W30N51"})]});
    ctx.Game.rooms.W30N51.controller={};
    ctx.orderTask={roomName:"W31N51",targetShard:"shard2",wave:84796640};
    const advance=()=>vm.runInContext('garrisonCanAdvance("W30N51",orderTask,true)',ctx);
    assert.equal(advance(),true,"named keeper wave can enter the armed neutral corridor");
    ctx.orderTask.cohort="defense";
    assert.equal(advance(),false,"the A2H2 guard is not allowed into the armed lane by this order");
    delete ctx.orderTask.cohort;ctx.orderTask.wave--;
    assert.equal(advance(),false,"unrelated waves remain fail-closed");
    ctx.orderTask.wave++;ctx.Game.rooms.W30N51.controller.owner={username:"foreign"};
    assert.equal(advance(),false,"the named corridor order does not authorize entering a foreign owned room");
}

// In a one-tile lane the head holds when a link breaks. Connected columns
// issue one ordered step instead of allowing the leading creep to run off.
{
    const ctx=load({shard:"shard2"});
    const room=combatRoom(ctx,{name:"W30N51"});
    const exit={x:0,y:18,roomName:room.name};
    ctx.Game.map.findExit=()=>ctx.LEFT;
    room.find=()=>[exit];
    const crew=[3,5,6,7].map((x,i)=>combatCreep(ctx,room,"column"+i,i,[x,18]));
    const task={roomName:"W31N51",targetShard:"shard2",wave:8};
    ctx.columnProbe={crew,task};
    const run=i=>vm.runInContext(`garrisonCorridorColumn(columnProbe.crew[${i}],columnProbe.task,columnProbe.crew,"W31N51",{x:0,y:18})`,ctx);
    run(0);run(1);
    assert.equal(crew[0].actions.length,0);
    assert.equal(crew[1].actions[0][1],3);
    crew.forEach((c,i)=>{c.pos.x=3+i;c.actions.length=0;});
    run(0);run(1);
    assert.equal(crew[0].actions[0][1],0);
    assert.equal(crew[1].actions[0][3].range,0);
}

assert.ok(!/GARRISON_W31_WATCH\s*=\s*\[[^\]]*W31N52/.test(src), "W31N52 must not be in the W31 garrison watch/scout rooms");
console.log("cross-shard garrison checks passed");

{
    const target=load({shard:"shard2"}), source=load({shard:"shard3"});
    const roomName="E1S2";
    const home=cfg(target,{roomName}), origin=cfg(source,{roomName,remote:freshRemote()});
    target.CrossShardGarrison.audit(home);
    assert.equal(home.active,true,"loss of vision does not cancel a garrison");
    target.Game.rooms[roomName]={name:roomName,controller:{my:false}};
    target.CrossShardGarrison.audit(home);
    assert.equal(home.active,false);
    const plan=target.ManagerCrossShard.calls.at(-1).mission.data;
    assert.equal(source.CrossShardGarrison.receivePlan(plan),true);
    assert.equal(origin.active,false);
    assert.equal(origin.dispatchEnabled,false);
    assert.equal(origin.remote.open,false);
}
