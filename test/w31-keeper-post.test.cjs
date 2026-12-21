/**
 * Focused VM regression for the W31N51 fixed-post keeper and overlap handover.
 * This deliberately loads the real team_raL1 module with only the runtime
 * pieces needed by keeperStatus/defend.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.resolve(__dirname, "../modules/team_raL1.js"), "utf8");

const TYPES = {
    TOUGH: "tough",
    RANGED_ATTACK: "ranged_attack",
    MOVE: "move",
    HEAL: "heal",
    ATTACK: "attack",
    WORK: "work",
    CARRY: "carry",
    CLAIM: "claim",
};
const BOOST = {tough: "XGHO2", ranged_attack: "XKHO2", move: "XZHO2", heal: "XLHO2"};

function bodyForSlot(slot) {
    const healer = slot % 2 === 1;
    return [
        ...Array(11).fill(TYPES.TOUGH),
        ...Array(healer ? 8 : 21).fill(TYPES.RANGED_ATTACK),
        ...Array(10).fill(TYPES.MOVE),
        ...Array(healer ? 21 : 8).fill(TYPES.HEAL),
    ];
}

function load() {
    function RoomPosition(x, y, roomName) {
        this.x = x;
        this.y = y;
        this.roomName = roomName;
        this.getDirectionTo = other => other.x > x ? 3 : other.x < x ? 7
            : other.y > y ? 5 : other.y < y ? 1 : 0;
        this.isEqualTo = other => !!other && other.x === x && other.y === y && other.roomName === roomName;
    }
    function Creep() {}

    const ctx = {
        Memory: {rooms: {}},
        console: {log() {}},
        Creep,
        RoomPosition,
        ManagerCreeps: {
            calcBodyPart(spec) {
                const body = [];
                for (const [type, count] of spec) for (let i = 0; i < count; i++) body.push(type);
                return body;
            },
        },
        ManagerFlags: {getFlagsByPrefix() { return []; }},
        Game: {
            time: 100000,
            shard: {name: "shard2"},
            creeps: {},
            flags: {},
            rooms: {},
            map: {getRoomTerrain() { return {get() { return 0; }}; }},
        },
        Memory: {pathData: {}, crossShardGarrisons: {}, rooms: {}},
        PathFinder: {search() { return {incomplete: false, path: []}; }},
        global: null,
        ...TYPES,
        OK: 0,
        ERR_NOT_IN_RANGE: -9,
        FIND_HOSTILE_CREEPS: "hostileCreeps",
        FIND_HOSTILE_POWER_CREEPS: "hostilePowerCreeps",
        FIND_HOSTILE_STRUCTURES: "hostileStructures",
        FIND_STRUCTURES: "structures",
        FIND_CREEPS: "creeps",
        FIND_MY_STRUCTURES: "myStructures",
        STRUCTURE_TOWER: "tower",
        RESOURCE_ENERGY: "energy",
        OBSTACLE_OBJECT_TYPES: [],
        TERRAIN_MASK_WALL: 1,
        BOOSTS: {
            tough: {XGHO2: {damage: 0.3}},
            ranged_attack: {XKHO2: {rangedAttack: 4}},
            heal: {XLHO2: {heal: 4, rangedHeal: 4}},
        },
        teamL2: {
            getR2H2ra() { return bodyForSlot(0); },
            getR2H2heal() { return bodyForSlot(1); },
        },
    };
    ctx.global = ctx;
    vm.runInNewContext(source, ctx, {filename: "team_raL1.js"});

    const room = {
        name: "W31N51",
        controller: {my: true, safeMode: 0, pos: {x: 25, y: 25, roomName: "W31N51"}},
        tower: [],
        getHostileCreeps() { return []; },
        find() { return []; },
    };
    ctx.Game.rooms[room.name] = room;
    const keeper = {x: 46, y: 18, firstWave: 2000};
    ctx.Memory.crossShardGarrisons[room.name] = {
        ...require("./fortress-fixture.cjs").route,
        active: true,
        roomName: room.name,
        targetShard: "shard2",
        originShard: "shard3",
        anchor: {x: 41, y: 35},
        keeper,
    };
    return {ctx, room, keeper};
}

function makeCreep(ctx, room, wave, slot, x, y, {boosted = true} = {}) {
    const actions = [];
    const task = {
        taskName: "crossShardGarrison",
        roomName: room.name,
        garrisonRoom: room.name,
        originShard: "shard3",
        targetShard: "shard2",
        slot,
        wave,
    };
    const body = bodyForSlot(slot).map(type => ({
        type,
        boost: boosted ? BOOST[type] : (type === TYPES.TOUGH ? undefined : BOOST[type]),
        hits: 100,
    }));
    const creep = {
        name: `w${wave}-s${slot}`,
        room,
        pos: new ctx.RoomPosition(x, y, room.name),
        body,
        spawning: false,
        fatigue: 0,
        ticksToLive: 1000,
        hits: 5000,
        hitsMax: 5000,
        memory: {tasks: [task]},
        actions,
        getActiveBodyparts(type) { return this.body.filter(p => p.type === type && p.hits > 0).length; },
        lastTask() { return task; },
        move(direction) { actions.push(["move", direction]); },
        moveTo(target) { actions.push(["moveTo", target.x, target.y]); },
        heal(target) { actions.push(["heal", target.name]); },
        rangedHeal(target) { actions.push(["rangedHeal", target.name]); },
        rangedAttack(target) { actions.push(["rangedAttack", target.name]); },
        rangedMassAttack() { actions.push(["rangedMassAttack"]); },
    };
    ctx.Game.creeps[creep.name] = creep;
    return creep;
}

function addQuartet(ctx, room, wave, pivot, options = {}) {
    return [
        makeCreep(ctx, room, wave, 0, pivot.x, pivot.y, options[0]),
        makeCreep(ctx, room, wave, 1, pivot.x, pivot.y + 1, options[1]),
        makeCreep(ctx, room, wave, 2, pivot.x + 1, pivot.y, options[2]),
        makeCreep(ctx, room, wave, 3, pivot.x + 1, pivot.y + 1, options[3]),
    ];
}

function refresh(ctx, room) {
    delete ctx.Game._crossGarrisonUnits;
    delete room._garrisonKeeperFrame;
    delete room._garrisonCombatFrame;
}

// Configuration is opt-in, and an older wave must not qualify before firstWave.
{
    const {ctx, room, keeper} = load();
    addQuartet(ctx, room, 1999, {x: 46, y: 18});
    assert.equal(ctx.CrossShardGarrison.keeperStatus(room).ready, false,
        "waves older than keeper.firstWave are not eligible holders");
    assert.equal(keeper.holdingWave, undefined);
    assert.equal(ctx.CrossShardGarrison.keeperStatus({name: "unconfigured"}), undefined,
        "rooms without keeper configuration have no keeper frame");
}

// A keeper is ready only as a complete, boosted 2x2 at the exact primary.
{
    const {ctx, room, keeper} = load();
    addQuartet(ctx, room, 2000, {x: 45, y: 18});
    assert.equal(ctx.CrossShardGarrison.keeperStatus(room).ready, false,
        "a complete squad one tile away is not the configured post");

    ctx.Game.creeps = {};
    const three = addQuartet(ctx, room, 2000, {x: 46, y: 18});
    delete ctx.Game.creeps[three[3].name];
    refresh(ctx, room);
    assert.equal(ctx.CrossShardGarrison.keeperStatus(room).ready, false,
        "three members cannot claim the primary post");

    ctx.Game.creeps = {};
    addQuartet(ctx, room, 2000, {x: 46, y: 18}, [undefined, undefined, undefined, {boosted: false}]);
    refresh(ctx, room);
    assert.equal(ctx.CrossShardGarrison.keeperStatus(room).ready, false,
        "four members with one incomplete T3 body cannot claim the post");

    ctx.Game.creeps = {};
    const primary = addQuartet(ctx, room, 2000, {x: 46, y: 18});
    refresh(ctx, room);
    assert.deepEqual(JSON.parse(JSON.stringify(ctx.CrossShardGarrison.keeperStatus(room))), {
        ready: true,
        wave: 2000,
        position: {x: 46, y: 18},
        members: primary.map(c => c.name),
    }, "the first complete T3 quartet establishes the configured primary holder");
    assert.equal(keeper.holdingWave, 2000);
}

// The incumbent holds the primary until a newer complete T3 quartet is formed at standby.
{
    const {ctx, room, keeper} = load();
    const old = addQuartet(ctx, room, 2000, {x: 46, y: 18});
    refresh(ctx, room);
    assert.equal(ctx.CrossShardGarrison.keeperStatus(room).ready, true);

    const successor = addQuartet(ctx, room, 2001, {x: 46, y: 16},
        [undefined, undefined, undefined, {boosted: false}]);
    refresh(ctx, room);
    const pending = ctx.CrossShardGarrison.keeperFrame(room);
    assert.equal(pending.status.ready, true);
    assert.equal(pending.status.wave, 2000, "the incumbent remains the reported holder during incomplete handover");
    assert.equal(keeper.holdingWave, 2000);
    assert.equal(keeper.releasedThrough, undefined, "an incomplete replacement cannot release the incumbent");
    assert.deepEqual([pending.byWave.get(2000).goal.x, pending.byWave.get(2000).goal.y], [46, 18]);
    assert.deepEqual([pending.byWave.get(2001).goal.x, pending.byWave.get(2001).goal.y], [46, 16]);

    ctx.CrossShardGarrison.defend(old[0], old[0].lastTask());
    assert.deepEqual(old.flatMap(c => c.actions), [], "the incumbent stays planted at the primary while successor is incomplete");

    for (const c of successor) for (const part of c.body) {
        if (part.type === TYPES.TOUGH) part.boost = BOOST[TYPES.TOUGH];
    }
    refresh(ctx, room);
    const handedOver = ctx.CrossShardGarrison.keeperFrame(room);
    assert.deepEqual(JSON.parse(JSON.stringify(handedOver.status)), {
        ready: true,
        wave: 2001,
        position: {x: 46, y: 18},
        members: successor.map(c => c.name),
    }, "the complete standby quartet becomes the new holder");
    assert.equal(keeper.holdingWave, 2001);
    assert.equal(keeper.releasedThrough, 2000);
    assert.equal(handedOver.byWave.has(2000), false, "the prior cohort exits keeper-post control after handover");
    assert.equal(ctx.CrossShardGarrison.combatFrame(room)?.wave, 2000,
        "the released incumbent remains available to the ordinary base-defense frame");
}

// A fresh interior quartet may use newer numeric wave IDs than the Keeper.
// Neither touching the mouth nor the ID alone should claim its post.
{
    const {ctx,room}=load();
    const main=addQuartet(ctx,room,2000,{x:46,y:18});
    const guard=addQuartet(ctx,room,2001,{x:46,y:16});
    for(const c of guard)c.lastTask().cohort="defense";
    const k=ctx.CrossShardGarrison.keeperFrame(room);
    assert.equal(k.status.wave,2000);
    assert.deepEqual(Array.from(k.status.members),main.map(c=>c.name));
    assert.equal(k.byWave.has(2001),false,"the interior wave cannot replace the entrance cohort");
    assert.equal(ctx.CrossShardGarrison.combatFrame(room)?.wave,2001);
}

console.log("w31 keeper post checks passed");

// The room proxy tries to resolve unknown 24-character fields as object
// ids. A null result cannot count as a cached no-breach decision.
{
    const {ctx,room,keeper}=load();
    room._garrisonKeeperIntercept=null;
    addQuartet(ctx,room,2000,{x:46,y:18});
    room.getHostileCreeps=()=>[{pos:{x:35,y:37},getActiveBodyparts:t=>t===TYPES.ATTACK?30:0}];
    assert.equal(ctx.CrossShardGarrison.keeperIntercept(room,keeper),true);
    assert.equal(ctx.CrossShardGarrison.keeperStatus(room).ready,false);
}
