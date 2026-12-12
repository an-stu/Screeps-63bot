/**
 * Focused VM regressions for the raL1 siege/damage model.
 * A foreign claimed/reserved room is dismantled in priority order, but the
 * creep only engages when towers + hostiles cannot kill it before the target
 * falls; otherwise it retreats from the room.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../modules/strategy_raL1Siege.js"), "utf8");
const body = [
    ...Array(6).fill({type: "tough", boost: "XGHO2", hits: 100}),
    ...Array(22).fill({type: "ranged_attack", boost: "XKHO2", hits: 100}),
    ...Array(10).fill({type: "move", boost: "XZHO2", hits: 100}),
    ...Array(12).fill({type: "heal", boost: "XLHO2", hits: 100}),
];

function pos(x, y, roomName = "W30N51") {
    return {
        x, y, roomName,
        isEqualTo(other) {
            return !!other && x === other.x && y === other.y && roomName === other.roomName;
        },
    };
}

function load() {
    const attacks = [], moves = [], heals = [];
    const ctx = {
        console: {log() {}, warning() {}},
        Game: {time: 100, map: {getRoomTerrain: () => ({get: () => 0})}},
        Memory: {},
        RoomPosition: function (x, y, roomName) { return pos(x, y, roomName); },
        Creep: function () {},
        BOOSTS: {
            tough: {XGHO2: {damage: 0.3}},
            ranged_attack: {XKHO2: {rangedAttack: 4}},
            attack: {XUH2O: {attack: 4}},
            heal: {XLHO2: {heal: 4}},
        },
        STRUCTURE_TOWER: "tower", STRUCTURE_SPAWN: "spawn", STRUCTURE_STORAGE: "storage",
        STRUCTURE_TERMINAL: "terminal", STRUCTURE_LAB: "lab", STRUCTURE_FACTORY: "factory",
        STRUCTURE_NUKER: "nuker", STRUCTURE_POWER_SPAWN: "powerSpawn", STRUCTURE_EXTENSION: "extension",
        STRUCTURE_LINK: "link", STRUCTURE_OBSERVER: "observer", STRUCTURE_EXTRACTOR: "extractor",
        STRUCTURE_CONTAINER: "container", STRUCTURE_ROAD: "road", STRUCTURE_WALL: "wall",
        STRUCTURE_RAMPART: "rampart", STRUCTURE_CONTROLLER: "controller",
        FIND_STRUCTURES: 1, FIND_HOSTILE_CREEPS: 2, FIND_EXIT: 3, LOOK_STRUCTURES: 9,
        TERRAIN_MASK_WALL: 1, RANGED_ATTACK: "ranged_attack", ATTACK: "attack",
        HEAL: "heal", TOUGH: "tough", MOVE: "move",
        RANGED_ATTACK_POWER: 10, ATTACK_POWER: 30, HEAL_POWER: 12,
        RESOURCE_ENERGY: "energy", CREEP_LIFE_TIME: 1500, WHO_AM_I: "an_w", OK: 0,
    };
    ctx.global = ctx;
    ctx.RANGED_HEAL_POWER = 4;
    vm.runInNewContext("(()=>{" + fs.readFileSync(path.join(__dirname, "../modules/war_damageCal.js"), "utf8") + "})();", ctx);
    vm.runInNewContext(source, ctx, {filename: "strategy_raL1Siege.js"});
    return {ctx, mod: ctx.RaL1Siege, attacks, moves, heals};
}

function makeCreep(x = 25, y = 25, overrides = {}) {
    const creep = {
        body,
        hits: 5000, hitsMax: 5000, ticksToLive: 1400,
        pos: pos(x, y), room: {name: "W30N51"},
        memory: {},
        heal() {}, rangedAttack(target) {}, moveTo(target) {},
        ...overrides,
    };
    return creep;
}

function makeRoom({name = "W30N51", controller = {my: false, owner: {username: "enemy"}},
    structures = [], hostiles = [], exits = [pos(49, 25, name)]} = {}) {
    return {
        name, controller, structures, hostiles, exits,
        find(type, options = {}) {
            let list;
            if (type === 1) list = this.structures;
            else if (type === 2) list = this.hostiles;
            else if (type === 3) list = this.exits;
            else list = [];
            return options && options.filter ? list.filter(options.filter) : list;
        },
    };
}

function structure(type, x, y, hits = 4000, store = {energy: 1000}) {
    return {structureType: type, hits, store, pos: pos(x, y), my: false};
}

// 1. Foreign owner / reservation vs our room.
{
    const {mod} = load();
    assert.equal(mod.foreignController(makeRoom({controller: {my: false, owner: {username: "enemy"}}})), true);
    assert.equal(mod.foreignController(makeRoom({controller: {my: true, owner: {username: "an_w"}}})), false);
    assert.equal(mod.foreignController(makeRoom({controller: {my: false, reservation: {username: "enemy"}}})), true);
    assert.equal(mod.foreignController(makeRoom({controller: {my: false, reservation: {username: "an_w"}}})), false);
    assert.equal(mod.foreignController(makeRoom({controller: {my: false, owner: {username: "Invader"}}})), false);
    assert.equal(mod.foreignController(makeRoom({controller: null})), false);
}

// 2. Body damage/heal math: 22 RA = 880, 12 HEAL = 576; 1800 tower raw -> 540.
{
    const {mod} = load();
    const creep = makeCreep();
    assert.equal(mod.attackPower(creep), 880);
    assert.equal(mod.healPower(creep), 576);
    assert.equal(mod.afterTough(creep, 1800), 540);
    assert.equal(mod.afterTough(creep, 2700), 1300);
}

// 3. Tower range/energy checks and pressure sign.
{
    const {mod} = load();
    const creep = makeCreep();
    const near = [structure("tower", 25, 28), structure("tower", 22, 25)];
    assert.equal(mod.towerRawAt(creep, creep.pos, near), 1200);
    const far = [structure("tower", 49, 49)];
    assert.equal(mod.towerRawAt(creep, creep.pos, far), 150);
    const empty = [structure("tower", 25, 28, 4000, {energy: 0})];
    assert.equal(mod.towerRawAt(creep, creep.pos, empty), 0);
    assert.ok(mod.pressure(creep, creep.pos, near, []) < 0, "2 towers are out-healed");
    const many = Array(6).fill(0).map((_, i) => structure("tower", 22 + i, 28));
    assert.ok(mod.pressure(creep, creep.pos, many, []) > 0, "6 towers out-damage heal");
}

// 4. Priority and wall feasibility.
{
    const {mod} = load();
    const creep = makeCreep();
    const room = makeRoom({structures: [
        structure("wall", 10, 10, 300_000_000),
        structure("container", 24, 24, 2000),
        structure("spawn", 25, 28, 5000),
        structure("tower", 25, 30, 4000),
    ]});
    const targets = mod.feasibleTargets(creep, room);
    assert.equal(Array.from(targets).map(t => t.structure.structureType).join(","),
        "tower,spawn,container");
}

// 5. Two towers: engage the tower and heal.
{
    const {mod, attacks, heals, moves} = load();
    const room = makeRoom({
        structures: [structure("tower", 25, 28), structure("tower", 22, 25),
            structure("spawn", 25, 30, 5000)],
    });
    const creep = makeCreep(25, 25, {
        room,
        heal() { heals.push(1); },
        rangedAttack(target) { attacks.push(target.structureType); },
        moveTo(target) { moves.push(target); },
    });
    const flag = {pos: {roomName: room.name}};
    assert.equal(mod.tick(creep, flag), true);
    assert.deepEqual(attacks, ["tower"]);
    assert.ok(heals.length >= 1);
    assert.equal(creep.memory.siege.safe, true);
}

// 6. Six towers around the target: no engage, retreat from the room.
{
    const {mod, attacks, moves} = load();
    const towers = [
        structure("tower", 25, 25), structure("tower", 22, 22), structure("tower", 22, 28),
        structure("tower", 28, 22), structure("tower", 28, 28), structure("tower", 25, 29),
    ];
    const room = makeRoom({structures: [...towers, structure("spawn", 25, 30, 5000)],
        exits: [pos(49, 25)]});
    const creep = makeCreep(25, 25, {
        room,
        rangedAttack(target) { attacks.push(target.structureType); },
        moveTo(target) { moves.push(target); },
    });
    const flag = {pos: {roomName: room.name}};
    assert.equal(mod.tick(creep, flag), true);
    assert.equal(attacks.length, 0);
    assert.equal(moves.length, 1);
    assert.equal(moves[0].x, 49);
}

// 7. Safe mode always retreats.
{
    const {mod, moves, attacks} = load();
    const room = makeRoom({
        controller: {my: false, owner: {username: "enemy"}, safeMode: 100},
        structures: [structure("spawn", 25, 28, 5000)],
        exits: [pos(49, 25)],
    });
    const creep = makeCreep(25, 25, {
        room,
        moveTo(target) { moves.push(target); },
        rangedAttack(target) { attacks.push(target); },
    });
    assert.equal(mod.tick(creep, {pos: {roomName: room.name}}), true);
    assert.equal(moves.length, 1);
    assert.equal(attacks.length, 0);
}

// 8. Our room / outside the flag room are not handled; a held creep waits.
{
    const {mod} = load();
    const own = makeRoom({controller: {my: true, owner: {username: "an_w"}}});
    const creep = makeCreep(25, 25, {room: own});
    assert.equal(mod.tick(creep, {pos: {roomName: own.name}}), false);
    const foreign = makeRoom({});
    const outside = makeCreep(25, 25, {room: {name: "W31N51"}});
    assert.equal(mod.tick(outside, {pos: {roomName: foreign.name}}), false);
    const held = makeCreep(25, 25, {room: {name: "W31N51"}, memory: {siegeHold: 200}});
    assert.equal(mod.tick(held, {pos: {roomName: foreign.name}}), true,
        "held creep stays outside instead of walking back into towers");
}

// 9. A reserved room with only a container is dismantled (no towers).
{
    const {mod, attacks} = load();
    const room = makeRoom({
        controller: {my: false, reservation: {username: "enemy"}},
        structures: [structure("container", 25, 28, 2000)],
    });
    const creep = makeCreep(25, 25, {
        room,
        rangedAttack(target) { attacks.push(target.structureType); },
    });
    assert.equal(mod.tick(creep, {pos: {roomName: room.name}}), true);
    assert.deepEqual(attacks, ["container"]);
}

// 10. Only an unbreakable wall: do not charge it; hold outside.
{
    const {mod, attacks, moves} = load();
    const room = makeRoom({structures: [structure("wall", 25, 28, 300_000_000)],
        exits: [pos(49, 25)]});
    const creep = makeCreep(25, 25, {
        room,
        rangedAttack(target) { attacks.push(target); },
        moveTo(target) { moves.push(target); },
    });
    assert.equal(mod.tick(creep, {pos: {roomName: room.name}}), true);
    assert.equal(attacks.length, 0);
    assert.equal(moves.length, 1);
}

// 11. A structure under a hostile rampart: target the rampart first, not the
//     invulnerable structure underneath.
{
    const {mod} = load();
    const creep = makeCreep();
    const tower = structure("tower", 25, 28, 4000);
    const rampart = {id: "r1", structureType: "rampart", hits: 100_000, my: false,
        pos: pos(25, 28)};
    tower.pos.lookFor = () => [rampart, tower];
    const room = makeRoom({structures: [tower, rampart]});
    const targets = mod.feasibleTargets(creep, room);
    assert.equal(targets[0].structure.structureType, "rampart");
    assert.equal(targets[0].priority, 0, "covered tower keeps its priority");
    assert.equal(targets.length, 1, "rampart deduplicated");
}

// A melee-only raL4 cannot dismantle from range 3 or spend HEAL over ATTACK.
{
    const {mod}=load(), calls=[];
    const room=makeRoom({structures:[structure("spawn",25,28,800)]});
    const creep=makeCreep(25,25,{room,body:[{type:"attack",hits:100},{type:"heal",hits:100}],
        attack(){calls.push("attack");},heal(){calls.push("heal");},
        rangedAttack(){assert.fail("melee body cannot shoot");},moveTo(p){calls.push(p);}});
    const flag={pos:{roomName:room.name}};
    mod.tick(creep,flag);
    assert.equal(calls[0],"heal");
    assert.equal(calls[1].y,27);
    creep.pos=calls[1];
    mod.tick(creep,flag);
    assert.deepEqual(calls.slice(2),["attack"]);
}
console.log("raL1 siege damage checks passed");
