/** Focused regressions for same-room raL target coordination and healing. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "modules", "strategy_raLCombat.js"), "utf8");
const FIND_MY_CREEPS = 1;
const FIND_HOSTILE_CREEPS = 2;
const ROOM = "W20N20";

function load() {
    const objects = {};
    const game = {
        time: 100,
        rooms: {},
        creeps: {},
        flags: {},
        getObjectById(id) { return objects[id]; },
    };
    const ctx = {
        Game: game,
        FIND_MY_CREEPS,
        FIND_HOSTILE_CREEPS,
        RANGED_ATTACK: "ranged_attack",
        ATTACK: "attack",
        HEAL: "heal",
        OK: 0,
        global: null,
        raL1Target: "",
    };
    ctx.global = ctx;
    Object.assign(ctx, {ATTACK_POWER:30, RANGED_ATTACK_POWER:10, HEAL_POWER:12, RANGED_HEAL_POWER:4});
    vm.runInNewContext("(()=>{" + fs.readFileSync(path.join(__dirname, "../modules/war_damageCal.js"), "utf8") + "})();", ctx);
    vm.runInNewContext(source, ctx, {filename: "strategy_raLCombat.js"});

    function makeRoom(name = ROOM) {
        const room = {
            name,
            myCreeps: [],
            hostiles: [],
            find(type) {
                if (type === FIND_MY_CREEPS) return this.myCreeps;
                if (type === FIND_HOSTILE_CREEPS) return this.hostiles;
                return [];
            },
        };
        game.rooms[name] = room;
        return room;
    }

    function addAlly(room, name, x, y, options = {}) {
        const task = options.task || {taskName: "raL1", id: `F_${name}`};
        const parts = (options.body || ["ranged_attack"]).map(part => typeof part === "string"
            ? {type: part, hits: 100}
            : {...part});
        const calls = [];
        const creep = {
            id: name,
            name,
            role: options.role || "raL1",
            room: options.room || room,
            pos: {x, y, roomName: (options.room || room).name},
            body: parts,
            memory: {tasks: options.tasks || [task]},
            hits: options.hits ?? 1000,
            hitsMax: options.hitsMax ?? 1000,
            spawning: !!options.spawning,
            calls,
            heal(target) { calls.push(["heal", target.name]); return 0; },
            rangedHeal(target) { calls.push(["rangedHeal", target.name]); return 0; },
        };
        room.myCreeps.push(creep);
        game.creeps[name] = creep;
        if (task?.taskName === "raL1") game.flags[task.id] = {name: task.id};
        return creep;
    }

    function addHostile(room, id, x, y, options = {}) {
        const hostile = {
            id,
            name: id,
            pos: {x, y, roomName: options.roomName || room.name, coverRampart: () => false},
            body: [{type: "ranged_attack", hits: 100}],
            owner: {username: options.username || "enemy"},
            hits: options.hits ?? 1000,
            spawning: !!options.spawning,
        };
        room.hostiles.push(hostile);
        objects[id] = hostile;
        return hostile;
    }

    return {ctx, game, makeRoom, addAlly, addHostile};
}

function twoRaLs(world, room, positions = [[10, 10], [11, 10]]) {
    return positions.map(([x, y], i) => world.addAlly(room, `raL${i + 1}`, x, y));
}

// A lone raL cannot nominate a shared target. A non-combat raL does not count
// as the second shooter even though it has a valid raL1 flag task.
{
    const world = load();
    const room = world.makeRoom();
    const [solo] = twoRaLs(world, room, [[10, 10]]);
    world.addHostile(room, "solo-target", 11, 10);
    assert.equal(world.ctx.RaLCombat.focus(solo), undefined);
}
{
    const world = load();
    const room = world.makeRoom();
    const [raL] = twoRaLs(world, room, [[10, 10]]);
    world.addAlly(room, "healer-only", 10, 11, {body: ["heal"]});
    world.addHostile(room, "healer-only-target", 11, 10);
    assert.equal(world.ctx.RaLCombat.focus(raL), undefined,
        "an ally without an active attack part is not a combat shooter");
}

// Allies are scoped to the current physical room and to an active, single
// raL1 combat task. Role labels cannot turn a remote, spawning, boosting,
// transit, or cross-shard garrison creep into a local volley member.
{
    const world = load();
    const room = world.makeRoom();
    const [local] = twoRaLs(world, room, [[10, 10]]);
    const target = world.addHostile(room, "local-only-target", 11, 10);
    const remoteRoom = world.makeRoom("W21N20");
    room.myCreeps.push(world.addAlly(remoteRoom, "remote-raL", 10, 10));
    assert.equal(world.ctx.RaLCombat.focus(local), undefined, "another room cannot supply the second shooter");

    const exclusions = [
        {name: "spawning-raL", spawning: true},
        {name: "boosting-raL", tasks: [{taskName: "raL1", id: "F_boosting"}, {taskName: "boostCreepBodyPart"}]},
        {name: "transit-raL", tasks: [{taskName: "raL1", id: "F_transit"}, {taskName: "moveCrossShardByPath"}]},
        {name: "garrison-raL", task: {taskName: "crossShardGarrison", id: "F_garrison"}},
    ];
    for (const exclusion of exclusions) {
        const fresh = load();
        const localRoom = fresh.makeRoom();
        const [ally] = twoRaLs(fresh, localRoom, [[10, 10]]);
        fresh.addHostile(localRoom, `target-${exclusion.name}`, 11, 10);
        fresh.addAlly(localRoom, exclusion.name, 10, 11, exclusion);
        assert.equal(fresh.ctx.RaLCombat.focus(ally), undefined, `${exclusion.name} must not complete a volley`);
    }
    assert.equal(target.id, "local-only-target");
}

// Prefer the target that more local allies can actually hit, even when a
// lower-HP hostile has fewer reachable shooters.
{
    const world = load();
    const room = world.makeRoom();
    const a = world.addAlly(room, "a", 10, 10);
    const b = world.addAlly(room, "b", 13, 10);
    world.addAlly(room, "c", 16, 10);
    world.addAlly(room, "d", 17, 10);
    const lowHpPair = world.addHostile(room, "low-hp-pair", 10, 10, {hits: 1});
    const largerVolley = world.addHostile(room, "larger-volley", 16, 10, {hits: 9000});
    assert.equal(world.ctx.RaLCombat.focus(b), largerVolley);
    assert.equal(world.ctx.RaLCombat.focus(a), undefined, "a raL unable to reach the chosen target does not join it");
    assert.equal(lowHpPair.hits, 1);
}

// Legacy explicit targeting takes precedence over automatic shared selection;
// lp136 remains excluded from automatic hostile choices.
{
    const world = load();
    const room = world.makeRoom();
    const [a] = twoRaLs(world, room);
    const [b] = room.myCreeps.slice(1);
    world.addHostile(room, "automatic-target", 12, 10);
    const forced = world.addHostile(room, "forced-target", 12, 11);
    world.ctx.raL1Target = forced.id;
    assert.equal(world.ctx.RaLCombat.focus(a), undefined, "automatic coordination must not replace the legacy forced target");
    world.ctx.raL1Target = "";
    world.game.time++;
    assert.equal(world.ctx.RaLCombat.focus(b).id, "automatic-target");

    const excluded = load();
    const excludedRoom = excluded.makeRoom();
    const [x, y] = twoRaLs(excluded, excludedRoom);
    const whiteListed = excluded.addHostile(excludedRoom, "lp136-target", 11, 10, {username: "lp136"});
    const valid = excluded.addHostile(excludedRoom, "valid-target", 12, 10, {hits: 2000});
    assert.equal(excluded.ctx.RaLCombat.focus(x), valid);
    assert.equal(excluded.ctx.RaLCombat.focus(y), valid);
    assert.equal(whiteListed.owner.username, "lp136");

    const onlyExcluded = load();
    const onlyRoom = onlyExcluded.makeRoom();
    const [onlyA] = twoRaLs(onlyExcluded, onlyRoom);
    onlyExcluded.addAlly(onlyRoom, "only-b", 11, 10);
    onlyExcluded.addHostile(onlyRoom, "only-lp136", 11, 10, {username: "lp136"});
    assert.equal(onlyExcluded.ctx.RaLCombat.focus(onlyA), undefined);
}

// An authorized posted raL6 keeper may join a raL1 volley, but an unposted
// keeper or a keeper that cannot shoot that hostile cannot complete it.
{
    const world = load();
    const room = world.makeRoom();
    const raL1 = world.addAlly(room, "regular", 10, 10);
    const keeper = world.addAlly(room, "keeper", 11, 10, {task: {taskName: "raL6Keeper"}, role: "raL6"});
    const target = world.addHostile(room, "keeper-target", 12, 10);
    world.ctx.RaL6Keeper = {
        isPosted(creep) { return creep === keeper; },
        canShoot(creep, hostile) { return creep === keeper && hostile === target; },
    };
    assert.equal(world.ctx.RaLCombat.focus(raL1), target);
    assert.equal(world.ctx.RaLCombat.focus(keeper), target);

    const notPosted = load();
    const notPostedRoom = notPosted.makeRoom();
    const [regular] = twoRaLs(notPosted, notPostedRoom, [[10, 10]]);
    notPosted.addAlly(notPostedRoom, "keeper-not-posted", 11, 10,
        {task: {taskName: "raL6Keeper"}, role: "raL6"});
    notPosted.addHostile(notPostedRoom, "no-post-target", 12, 10);
    notPosted.ctx.RaL6Keeper = {isPosted: () => false, canShoot: () => true};
    assert.equal(notPosted.ctx.RaLCombat.focus(regular), undefined);

    const cannotShoot = load();
    const cannotRoom = cannotShoot.makeRoom();
    const [ordinary] = twoRaLs(cannotShoot, cannotRoom, [[10, 10]]);
    cannotShoot.addAlly(cannotRoom, "posted-but-blocked", 11, 10,
        {task: {taskName: "raL6Keeper"}, role: "raL6"});
    cannotShoot.addHostile(cannotRoom, "blocked-target", 12, 10);
    cannotShoot.ctx.RaL6Keeper = {isPosted: () => true, canShoot: () => false};
    assert.equal(cannotShoot.ctx.RaLCombat.focus(ordinary), undefined,
        "a posted keeper that cannot shoot the hostile does not join the volley");
}

// Healthy raLs can heal the most-injured partner in range. Range 1 uses direct
// heal; ranges 2–3 use rangedHeal. The caller retains self-heal when wounded.
{
    const direct = load();
    const room = direct.makeRoom();
    const healer = direct.addAlly(room, "direct-healer", 10, 10,
        {body: ["ranged_attack", "heal"]});
    const patient = direct.addAlly(room, "direct-patient", 11, 10, {hits: 700, hitsMax: 1000});
    assert.equal(direct.ctx.RaLCombat.healAlly(healer), true);
    assert.deepEqual(healer.calls, [["heal", patient.name]]);

    const ranged = load();
    const rangedRoom = ranged.makeRoom();
    const rangedHealer = ranged.addAlly(rangedRoom, "ranged-healer", 10, 10,
        {body: ["ranged_attack", "heal"]});
    const near = ranged.addAlly(rangedRoom, "less-injured-near", 11, 10, {hits: 900, hitsMax: 1000});
    const far = ranged.addAlly(rangedRoom, "more-injured-far", 13, 10, {hits: 600, hitsMax: 1000});
    assert.equal(ranged.ctx.RaLCombat.healAlly(rangedHealer), true);
    assert.deepEqual(rangedHealer.calls, [["rangedHeal", far.name]], "healing choice is based on injury, within range 3");
    assert.deepEqual(near.calls, []);

    const noAlly = load();
    const soloRoom = noAlly.makeRoom();
    const solo = noAlly.addAlly(soloRoom, "solo-healer", 10, 10,
        {body: ["ranged_attack", "heal"]});
    assert.equal(noAlly.ctx.RaLCombat.healAlly(solo), false);
    assert.deepEqual(solo.calls, []);

    const remote = load();
    const localRoom = remote.makeRoom();
    const localHealer = remote.addAlly(localRoom, "local-healer", 10, 10,
        {body: ["ranged_attack", "heal"]});
    localRoom.myCreeps.push(remote.addAlly(remote.makeRoom("W21N20"), "remote-patient", 11, 10,
        {hits: 500, hitsMax: 1000}));
    assert.equal(remote.ctx.RaLCombat.healAlly(localHealer), false);
    assert.deepEqual(localHealer.calls, []);

    const selfPriority = load();
    const selfRoom = selfPriority.makeRoom();
    const wounded = selfPriority.addAlly(selfRoom, "wounded-healer", 10, 10,
        {body: ["ranged_attack", "heal"], hits: 800, hitsMax: 1000});
    selfPriority.addAlly(selfRoom, "injured-ally", 11, 10, {hits: 500, hitsMax: 1000});
    assert.equal(selfPriority.ctx.RaLCombat.healAlly(wounded), false,
        "the caller must fall through to self-heal instead of spending heal on an ally");
    assert.deepEqual(wounded.calls, []);
}

console.log("raL same-room combat regressions passed");
