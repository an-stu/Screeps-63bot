// Regressions for the opt-in shard2/W31N51 local melee sentry defense.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../modules/strategy_w31LocalDefense.js"), "utf8");
const HOME = "W31N51";
const ROLE = "w31Sentry";
const TASK = "holdW31Sentry";
const BOOSTS = {tough: "XGHO2", attack: "XUH2O", move: "XZHO2"};
const BOOST_RECIPE = {XGHO2: 150, XUH2O: 1050, XZHO2: 300};
const POST_COORDS = [[36, 31], [31, 31]];
const ATTACK_DAMAGE = 35 * 30 * 4;

function load({shard = "shard2", roomName = HOME, enabled = true, safeMode = 0, nuke = false,
    ramparts = [], hostiles = [], events = [], time = 1000} = {}) {
    const spawnCalls = [];
    const boostChecks = [];
    let nextName = 0;
    const ctx = {
        console: {log() {}},
        Creep: function () {},
        Game: {time, shard: {name: shard}, rooms: {}, creeps: {}},
        Memory: {rooms: {}},
        global: null,
        TOUGH: "tough", ATTACK: "attack", RANGED_ATTACK: "ranged_attack", MOVE: "move", WORK: "work",
        LEFT: 7, RIGHT: 3,
        EVENT_ATTACK: "attack",
        ATTACK_POWER: 30,
        LOOK_STRUCTURES: "structures", LOOK_CREEPS: "creeps", LOOK_POWER_CREEPS: "powerCreeps",
        STRUCTURE_RAMPART: "rampart",
        OBSTACLE_OBJECT_TYPES: ["spawn", "constructedWall", "extension", "storage"],
        RoomPosition: function (x, y, name) { this.x = x; this.y = y; this.roomName = name; },
        StationDefense: {
            specialConfig(room) {
                return room?.name === HOME
                    ? {safeZone: {minX: 31, maxX: 45, minY: 28, maxY: 39}} : undefined;
            },
            inSafeZone(room, pos) {
                return room?.name === HOME && (!pos?.roomName || pos.roomName === room.name)
                    && pos.x >= 31 && pos.x <= 45 && pos.y >= 28 && pos.y <= 39;
            },
            nukeEvacActive(room) { return room.nuke === true; },
        },
        StationLab: {
            boostAble(room, recipe) { boostChecks.push({room, recipe: {...recipe}}); return true; },
            generatorBoostResTask(recipe) {
                return [{taskName: "boostCreepBodyPart", data: {...recipe}}];
            },
        },
        StationHive: {
            trySpawn(room, targetRoom, body, role, tasks) {
                const spawn = room.spawn.find(s => !s.spawning && !room.spawnedMap?.[s.id] && s.isActive());
                if (!spawn) return null;
                room.spawnedMap ||= {};
                room.spawnedMap[spawn.id] = 1;
                room.currentEnergyAvailable -= body.length === 50 ? 3350 : Infinity;
                const name = `sentinel-${++nextName}`;
                spawnCalls.push({room, targetRoom, body: body.slice(), role, tasks: structuredClone(tasks)});
                return name;
            },
        },
        UtilsTask: {
            taskData(taskName, taskAction, data) { return {taskName, ...(taskAction ? {taskAction} : {}), ...data}; },
        },
    };
    ctx.global = ctx;

    const room = {
        name: roomName,
        controller: {my: true, safeMode},
        memory: {w31LocalDefense: {enabled}},
        spawn: [
            {id: "spawn-a", spawning: false, isActive: () => true},
            {id: "spawn-b", spawning: false, isActive: () => true},
        ],
        currentEnergyAvailable: 10000,
        spawnedMap: {},
        nuke,
        _allCreeps: [],
        _ramparts: ramparts,
        _otherStructures: [],
        _hostiles: hostiles,
        creeps(role) { return this._allCreeps.filter(c => c.memory.role === role); },
        getStructures() { return [...this._ramparts, ...this._otherStructures]; },
        getEventLog() { return events; },
        getHostileCreeps() { return this._hostiles; },
        lookForAt(type, x, y) {
            if (type === "structures") return [...this._ramparts, ...this._otherStructures]
                .filter(s => s.pos.x === x && s.pos.y === y);
            if (type === "creeps") return [...this._allCreeps, ...this._hostiles]
                .filter(c => c.pos.x === x && c.pos.y === y);
            return [];
        },
    };
    ctx.Game.rooms[roomName] = room;
    ctx.Memory.rooms[roomName] = room.memory;
    vm.runInNewContext(source, ctx, {filename: "strategy_w31LocalDefense.js"});
    return {ctx, room, spawnCalls, boostChecks};
}

function pos(x, y, roomName = HOME) { return {x, y, roomName}; }

function rampart(x, y, hits = 100000, {my = true, isPublic = false} = {}) {
    return {id: `r-${x}-${y}`, structureType: "rampart", my, isPublic, hits, pos: pos(x, y)};
}

function hostile(id, x, y, parts = {}) {
    return {id, pos: pos(x, y), hits: 1000,
        getActiveBodyparts(type) { return parts[type] || 0; }};
}

function fullBoostedBody() {
    return [
        ...Array(5).fill(null).map(() => ({type: "tough", boost: BOOSTS.tough})),
        ...Array(35).fill(null).map(() => ({type: "attack", boost: BOOSTS.attack})),
        ...Array(10).fill(null).map(() => ({type: "move", boost: BOOSTS.move})),
    ];
}

function makeSentry(ctx, room, slot, x, y, {body = fullBoostedBody(), spawning = false} = {}) {
    const creep = new ctx.Creep();
    Object.assign(creep, {
        name: `slot-${slot}`,
        room,
        pos: pos(x, y, room.name),
        spawning,
        body,
        memory: {role: ROLE, tasks: [{taskName: TASK, slot}]},
        moveCalls: [],
        directionCalls: [],
        attackCalls: [],
        getActiveBodyparts(type) { return type === "attack" ? 35 : 0; },
        originMoveTo(target, options) { this.moveCalls.push({target, options}); return 0; },
        moveTo(target, options) { this.moveCalls.push({target, options}); return 0; },
        move(direction) { this.directionCalls.push(direction); return 0; },
        attack(target) { this.attackCalls.push(target); return 0; },
        popTask() { this.popped = true; return this; },
        addTask(task) { this.addedTask = task; return this; },
        lastTask() { return this.memory.tasks.at(-1); },
    });
    room._allCreeps.push(creep);
    ctx.Game.creeps[creep.name] = creep;
    return creep;
}

// Only the opted-in owned room on shard2 may request the two sentries.
{
    for (const settings of [
        {shard: "shard3"},
        {roomName: "W32N51"},
        {enabled: false},
        {safeMode: 501}, // Do not start while more than the 500-tick preparation lead remains.
        {nuke: true},
    ]) {
        const {ctx, spawnCalls} = load(settings);
        ctx.W31LocalDefense.exec();
        assert.equal(spawnCalls.length, 0, `must stay idle for ${JSON.stringify(settings)}`);
    }
    const {ctx, spawnCalls} = load({safeMode: 500});
    ctx.W31LocalDefense.exec();
    assert.equal(spawnCalls.length, 2, "the exact safe-mode lead boundary is eligible");
}

// During preparation, spawn exactly one sentry per sector, with a 50-part body
// and the T3 mineral map.
{
    const {ctx, room, spawnCalls, boostChecks} = load({safeMode: 500});
    ctx.W31LocalDefense.exec();
    assert.equal(spawnCalls.length, 2, "one sentry is created for each fixed post");
    assert.deepEqual(spawnCalls.map(call => call.tasks[0].slot), [0, 1]);
    for (const call of spawnCalls) {
        assert.equal(call.role, ROLE);
        assert.equal(call.targetRoom, HOME);
        assert.equal(call.body.length, 50, "body must respect MAX_CREEP_SIZE");
        const body = Array.from(call.body);
        assert.deepEqual(body.slice(0, 5), Array(5).fill("tough"));
        assert.deepEqual(body.slice(5, 40), Array(35).fill("attack"));
        assert.deepEqual(body.slice(40), Array(10).fill("move"));
        assert.deepEqual(call.tasks[1].data, BOOST_RECIPE,
            "boost data must map XGHO2→5 tough, XUH2O→35 attack and XZHO2→10 move parts");
    }
    assert.deepEqual(boostChecks.map(x => x.recipe), [BOOST_RECIPE, BOOST_RECIPE]);

    // A repeated exec during the same spawn tick must not enqueue duplicate slot jobs.
    ctx.W31LocalDefense.exec();
    assert.equal(spawnCalls.length, 2, "queued slot records suppress duplicate spawn requests");
    assert.equal(Object.keys(room.memory.w31LocalDefense.roster).length, 2);
}

// Outside the safe-mode preparation window, spawn only the sector with recent
// pressure. Adjacent WORK/ATTACK contacts use melee range, ranged contacts use
// range 3, and attack events are attributed to the rampart's owning sector.
{
    const row = Array.from({length: 15}, (_, i) => rampart(31 + i, 31));
    const eastAttack = hostile("east-attacker", 37, 31, {attack: 1});
    const eastOnly = load({ramparts: row, hostiles: [eastAttack]});
    eastOnly.ctx.W31LocalDefense.exec();
    assert.deepEqual(eastOnly.spawnCalls.map(call => call.tasks[0].slot), [0],
        "slot 0 alone spawns when only x>=34 cover is threatened");
    assert.equal(eastOnly.room.memory.w31LocalDefense.pressure[0], eastOnly.ctx.Game.time);
    assert.equal(eastOnly.room.memory.w31LocalDefense.pressure[1], undefined,
        "safe slot 1 receives no pressure credit from the east attack");
    eastOnly.ctx.W31LocalDefense.exec();
    assert.equal(eastOnly.spawnCalls.length, 1, "same-tick roster prevents duplicate pressure spawns");

    const both = load({ramparts: row, hostiles: [
        hostile("east-worker", 38, 30, {work: 1}),
        hostile("west-melee", 32, 30, {attack: 1}),
    ]});
    both.ctx.W31LocalDefense.exec();
    assert.deepEqual(both.spawnCalls.map(call => call.tasks[0].slot), [0, 1],
        "each threatened sector independently receives one sentry");

    const ranged = load({ramparts: row, hostiles: [hostile("ranged-at-range-3", 40, 34, {ranged_attack: 1})]});
    ranged.ctx.W31LocalDefense.exec();
    assert.deepEqual(ranged.spawnCalls.map(call => call.tasks[0].slot), [0],
        "a ranged attacker three tiles from east-sector cover is pressure");

    const eventTarget = row.find(r => r.pos.x === 40);
    const eventOnly = load({ramparts: row, events: [
        {event: "attack", data: {targetId: eventTarget.id, damage: 5000}},
    ]});
    eventOnly.ctx.W31LocalDefense.exec();
    assert.deepEqual(eventOnly.spawnCalls.map(call => call.tasks[0].slot), [0],
        "a positive damage event on one sector's rampart selects only that slot");

    const safeFar = load({ramparts: row, hostiles: [hostile("far", 45, 27, {attack: 1})]});
    safeFar.ctx.W31LocalDefense.exec();
    assert.equal(safeFar.spawnCalls.length, 0, "safe far hostiles outside attack reach do not wake either sector");

    const withinWindow = load({ramparts: row, time: 2500});
    withinWindow.room.memory.w31LocalDefense.pressure = {0: 1000, 1: 1000};
    withinWindow.ctx.W31LocalDefense.exec();
    assert.deepEqual(withinWindow.spawnCalls.map(call => call.tasks[0].slot), [0, 1],
        "pressure holds its sector through the exact 1500-tick boundary");
    const expired = load({ramparts: row, time: 2501});
    expired.room.memory.w31LocalDefense.pressure = {0: 1000, 1: 1000};
    expired.ctx.W31LocalDefense.exec();
    assert.equal(expired.spawnCalls.length, 0, "pressure expires after 1500 ticks");
}

// Off-row arrivals still converge on their fixed base ramparts through a single
// room with an explicit safe-zone cost fence (including a route cached pre-breach).
{
    const ramps = POST_COORDS.map(([x, y]) => rampart(x, y));
    const {ctx, room} = load({ramparts: ramps});
    const sentry0 = makeSentry(ctx, room, 0, 40, 35);
    const sentry1 = makeSentry(ctx, room, 1, 40, 35);
    ctx.W31LocalDefense.hold(sentry0, sentry0.lastTask());
    ctx.W31LocalDefense.hold(sentry1, sentry1.lastTask());
    assert.deepEqual(sentry0.moveCalls[0].target, ramps[0].pos);
    assert.deepEqual(sentry1.moveCalls[0].target, ramps[1].pos);
    for (const {options} of [sentry0.moveCalls[0], sentry1.moveCalls[0]]) {
        assert.equal(options.range, 0);
        assert.equal(options.reusePath, 0, "must discard movement cache from before the breach");
        assert.equal(options.maxRooms, 1, "post routing cannot leave W31N51");
        assert.equal(typeof options.costCallback, "function");
        const matrix = {values: new Map(), set(x, y, cost) { this.values.set(`${x},${y}`, cost); },
            get(x, y) { return this.values.get(`${x},${y}`) || 0; }};
        options.costCallback(HOME, matrix);
        assert.equal(matrix.get(30, 30), 255, "outside-safe-zone route tiles are forbidden");
        assert.equal(matrix.get(38, 37), 0, "the safe-zone core remains traversable");
        const foreignMatrix = {set() { throw new Error("must not fence another room's matrix"); }};
        assert.equal(options.costCallback("E1S1", foreignMatrix), foreignMatrix);
    }
}

// Each ready sentry contributes only its own effective melee coverage. This is
// the positive control for tower breakability: the old/no-sentry behavior would
// contribute zero, while distant or unboosted sentries must not be over-counted.
{
    const ramps = POST_COORDS.map(([x, y]) => rampart(x, y));
    const {ctx, room} = load({ramparts: ramps});
    const sentry0 = makeSentry(ctx, room, 0, 36, 31);
    const sentry1 = makeSentry(ctx, room, 1, 31, 31);
    assert.equal(ctx.W31LocalDefense.damageOn(room, {pos: pos(36, 32)}), ATTACK_DAMAGE,
        "post 0 adds only its adjacent 35-part boosted melee damage");
    assert.equal(ctx.W31LocalDefense.damageOn(room, {pos: pos(31, 32)}), ATTACK_DAMAGE,
        "post 1 independently covers its own adjacent target");
    assert.equal(ctx.W31LocalDefense.damageOn(room, {pos: pos(34, 35)}), 0,
        "a target outside both one-tile melee envelopes gets no sentry credit");
    const disabled = load({enabled: false, ramparts: ramps});
    makeSentry(disabled.ctx, disabled.room, 0, 36, 31);
    assert.equal(disabled.ctx.W31LocalDefense.damageOn(disabled.room, {pos: pos(36, 32)}), 0,
        "negative control: the same ready creep adds no tower credit unless explicitly opted in");
    sentry1.body = fullBoostedBody().map((part, i) => i === 5 ? {...part, boost: undefined} : part);
    assert.equal(ctx.W31LocalDefense.damageOn(room, {pos: pos(31, 32)}), 0,
        "an unboosted sentry must not be counted as effective T3 breakability");
    sentry1.body = fullBoostedBody();

    // Tower focus is honored only while the selected target is actually adjacent;
    // otherwise the sentry attacks the local highest-threat/lowest-hit quarry.
    const preferred = {id: "tower-focus", pos: pos(36, 32), hits: 5000,
        getActiveBodyparts: type => type === "work" ? 0 : 1};
    const local = {id: "local-threat", pos: pos(37, 31), hits: 1000,
        getActiveBodyparts: type => type === "work" ? 10 : 0};
    room._hostiles = [local, preferred];
    room._w31LocalSentryFocus = preferred;
    ctx.W31LocalDefense.hold(sentry0, sentry0.lastTask());
    assert.deepEqual(sentry0.attackCalls, [preferred], "nearby tower focus stays coordinated");
    room._w31LocalSentryFocus = {id: "stale-focus"};
    ctx.W31LocalDefense.hold(sentry0, sentry0.lastTask());
    assert.equal(sentry0.attackCalls.at(-1), local,
        "a stale/out-of-range tower focus cannot pull the sentry away from local defense");
}

// Patrol only connected, owned, private, healthy cover in each assigned lane.
// Offensive contacts trigger exactly one horizontal step; native moveTo must
// never be used to chase them or route around a gap in the covered row.
{
    const ramps = Array.from({length: 12}, (_, i) => rampart(34 + i, 31));
    const hostileParts = ["work", "attack", "ranged_attack"];
    for (const part of hostileParts) {
        const threat = hostile(`contact-${part}`, 39, 31, {[part]: 1});
        const {ctx, room} = load({ramparts: ramps, hostiles: [threat]});
        const sentry = makeSentry(ctx, room, 0, 36, 31);
        ctx.W31LocalDefense.hold(sentry, sentry.lastTask());
        assert.deepEqual(sentry.directionCalls, [ctx.RIGHT], `${part} contact advances one tile east`);
        assert.equal(sentry.moveCalls.length, 0, `${part} contact cannot use native moveTo`);
        assert.equal(sentry.attackCalls.length, 0, "do not attack before melee contact exists");

        // Movement is an intent: the creep remains at x=36 until the next tick.
        // A future x=38 contact must not be credited to damageOn yet.
        assert.equal(ctx.W31LocalDefense.damageOn(room, threat), 0,
            "damageOn uses the actual tile, never the pending movement destination");
        sentry.pos = pos(37, 31);
        sentry.directionCalls.length = 0;
        ctx.W31LocalDefense.hold(sentry, sentry.lastTask());
        assert.deepEqual(sentry.directionCalls, [ctx.RIGHT], "approach continues by only one tile next tick");
        assert.equal(sentry.attackCalls.length, 0);

        sentry.pos = pos(38, 31);
        sentry.directionCalls.length = 0;
        ctx.W31LocalDefense.hold(sentry, sentry.lastTask());
        assert.equal(sentry.directionCalls.length, 0, "at current melee contact, stop moving");
        assert.deepEqual(sentry.attackCalls, [threat], "attack the current melee contact");
        assert.equal(ctx.W31LocalDefense.damageOn(room, threat), ATTACK_DAMAGE,
            "damageOn begins only after the actual tile is adjacent");
        assert.equal(sentry.moveCalls.length, 0, "no leg of an offensive approach uses moveTo");
    }

    // WORK threats outrank otherwise equally reachable ATTACK / RANGED contacts.
    const worker = hostile("worker", 41, 31, {work: 1});
    const ranged = hostile("ranged", 35, 31, {ranged_attack: 1});
    const {ctx, room} = load({ramparts: ramps, hostiles: [ranged, worker]});
    const sentry = makeSentry(ctx, room, 0, 38, 31);
    ctx.W31LocalDefense.hold(sentry, sentry.lastTask());
    assert.deepEqual(sentry.directionCalls, [ctx.RIGHT], "WORK contact wins the equal-distance lane choice");
    assert.equal(sentry.moveCalls.length, 0);
}

// With no hostiles, each sentry returns to its fixed base tile along its own
// covered row, one direct step per tick (slot 0 east lane; slot 1 west lane).
{
    const ramps = [
        ...Array.from({length: 8}, (_, i) => rampart(34 + i, 31)),
        rampart(31, 31), rampart(32, 31), rampart(33, 31),
    ];
    const {ctx, room} = load({ramparts: ramps});
    const sentry0 = makeSentry(ctx, room, 0, 40, 31);
    const sentry1 = makeSentry(ctx, room, 1, 33, 31);
    ctx.W31LocalDefense.hold(sentry0, sentry0.lastTask());
    ctx.W31LocalDefense.hold(sentry1, sentry1.lastTask());
    assert.deepEqual(sentry0.directionCalls, [ctx.LEFT], "slot 0 takes one westward step toward post x=36");
    assert.deepEqual(sentry1.directionCalls, [ctx.LEFT], "slot 1 takes one westward step toward post x=31");
    assert.equal(sentry0.moveCalls.length + sentry1.moveCalls.length, 0,
        "unthreatened return stays on the covered row without moveTo");
}

// Negative control for the old v0.78.605 post-only behavior: an attractive
// hostile beyond any forbidden tile must not provoke even a moveTo back to the
// fixed post. Each fixture makes the next tile missing, weak, public, foreign,
// occupied, or beyond the safe-zone/lane boundary.
{
    const blockers = [
        ["missing rampart", ramps => ramps],
        ["low-HP rampart", ramps => [...ramps, rampart(41, 31, 99999)]],
        ["public rampart", ramps => [...ramps, rampart(41, 31, 100000, {isPublic: true})]],
        ["foreign rampart", ramps => [...ramps, rampart(41, 31, 100000, {my: false})]],
    ];
    for (const [label, addBlocker] of blockers) {
        const rails = [
            ...Array.from({length: 7}, (_, i) => rampart(34 + i, 31)), // x=34..40
            rampart(42, 31),
        ];
        const bait = hostile(`beyond-${label}`, 42, 31, {attack: 1});
        const {ctx, room} = load({ramparts: addBlocker(rails), hostiles: [bait]});
        const sentry = makeSentry(ctx, room, 0, 40, 31);
        ctx.W31LocalDefense.hold(sentry, sentry.lastTask());
        assert.equal(sentry.directionCalls.length, 0, `${label}: cannot cross the forbidden tile`);
        assert.equal(sentry.moveCalls.length, 0, `${label}: cannot fall back to native pathing`);
        assert.equal(sentry.attackCalls.length, 0, `${label}: target beyond the barrier is not in contact`);
    }

    const rails = [...Array.from({length: 7}, (_, i) => rampart(34 + i, 31)), rampart(42, 31)];
    const bait = hostile("beyond-occupied", 42, 31, {attack: 1});
    const {ctx, room} = load({ramparts: [...rails, rampart(41, 31)], hostiles: [bait]});
    room._allCreeps.push({name: "blocker", pos: pos(41, 31), memory: {role: "worker"}});
    const sentry = makeSentry(ctx, room, 0, 40, 31);
    ctx.W31LocalDefense.hold(sentry, sentry.lastTask());
    assert.equal(sentry.directionCalls.length, 0, "occupied tile blocks this tick's row reachability");
    assert.equal(sentry.moveCalls.length, 0, "must not use moveTo to route around an occupied rampart");
    assert.equal(sentry.attackCalls.length, 0);

    const slot1Ramps = [rampart(31, 31), rampart(32, 31), rampart(33, 31), rampart(34, 31), rampart(35, 31)];
    const outsideLane = hostile("slot1-outside-lane", 35, 31, {ranged_attack: 1});
    const west = load({ramparts: slot1Ramps, hostiles: [outsideLane]});
    const sentry1 = makeSentry(west.ctx, west.room, 1, 33, 31);
    west.ctx.W31LocalDefense.hold(sentry1, sentry1.lastTask());
    assert.equal(sentry1.directionCalls.length, 0, "slot 1 never walks east across x=33");
    assert.equal(sentry1.moveCalls.length, 0, "slot 1 cannot route outside its assigned lane");

    const capRamps = [rampart(44, 31), rampart(45, 31), rampart(46, 31)];
    const outsideSafeZone = hostile("outside-safe-zone", 47, 31, {attack: 1});
    const edge = load({ramparts: capRamps, hostiles: [outsideSafeZone]});
    const sentry0 = makeSentry(edge.ctx, edge.room, 0, 45, 31);
    edge.ctx.W31LocalDefense.hold(sentry0, sentry0.lastTask());
    assert.equal(sentry0.directionCalls.length, 0, "slot 0 respects the safe-zone cap at x=45");
    assert.equal(sentry0.moveCalls.length, 0, "outside-zone cover cannot become a detour target");
}

// If a post is breached (rampart below the walkable HP floor), remain behind the
// wall at a safe fallback post instead of chasing through the breach.
{
    const breached = rampart(31, 31, 99999);
    const fallback = rampart(31, 32);
    const ramps = [rampart(36, 31), breached, fallback];
    const hostile = {id: "breacher", pos: pos(30, 31), hits: 1000,
        getActiveBodyparts: () => 99};
    const {ctx, room} = load({ramparts: ramps, hostiles: [hostile]});
    const sentry = makeSentry(ctx, room, 1, 31, 31);
    ctx.W31LocalDefense.hold(sentry, sentry.lastTask());
    assert.equal(sentry.moveCalls.length, 1);
    assert.deepEqual(sentry.moveCalls[0].target, fallback.pos,
        "slot 1 falls back to the first safe rampart behind its breached post");
    assert.deepEqual(sentry.moveCalls[0].target, pos(31, 32));
    assert.equal(sentry.attackCalls.length, 0, "a breached post never turns into a chase order");
}

console.log("w31-local-defense.test.cjs passed");
