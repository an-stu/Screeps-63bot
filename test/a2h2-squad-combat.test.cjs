const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const src = fs.readFileSync(path.join(__dirname, "../modules/team_raL1.js"), "utf8");
const start = src.indexOf("function runGateColumnSquad(");
const end = src.indexOf("\nfunction runGatePair(", start);
assert.ok(start > 0 && end > start, "runGateColumnSquad must exist before runGatePair");
const fnCode = src.slice(start, end);

function mkPos(x, y, roomName = "W31N51") {
    return {
        x, y, roomName,
        isNearTo(o) { const p = o.pos || o; return Math.max(Math.abs(x - p.x), Math.abs(y - p.y)) <= 1; },
        inRangeTo(o, r) { const p = o.pos || o; return Math.max(Math.abs(x - p.x), Math.abs(y - p.y)) <= r; },
        isBorder() { return x === 0 || x === 49 || y === 0 || y === 49; },
        getDirectionTo(o) { return `${(o.pos || o).x},${(o.pos || o).y}`; },
    };
}

function mkCreep(name, x, y, opts = {}) {
    const actions = [];
    const c = {
        name, id: name,
        pos: mkPos(x, y),
        room: opts.room,
        spawning: false,
        fatigue: 0,
        hits: opts.hits ?? 5000,
        hitsMax: opts.hitsMax ?? 5000,
        memory: {tasks: opts.tasks ?? [{formation: "A2H2", gateColumn: true}]},
        getActiveBodyparts(t) { return opts.parts?.[t] || 0; },
        attack(t) { actions.push(["attack", t.name]); return 0; },
        heal(t) { actions.push(["heal", t.name]); return 0; },
        rangedHeal(t) { actions.push(["rangedHeal", t.name]); return 0; },
        move(d) { actions.push(["move", d]); return 0; },
        moveTo(p) { actions.push(["moveTo", p.x, p.y]); return 0; },
        actions,
    };
    return c;
}

const room = {name: "W31N51", controller: {my: true, safeMode: 0}};
const cfg = {roomName: "W31N51", targetShard: "shard2"};
const ctx = vm.createContext({
    ATTACK: "attack", RANGED_ATTACK: "ranged_attack", HEAL: "heal", WORK: "work", OK: 0,
    portalPost: () => false,
    garrisonRange: (a, b) => Math.max(Math.abs((a.pos || a).x - (b.pos || b).x), Math.abs((a.pos || a).y - (b.pos || b).y)),
    garrisonClearRail: () => {},
    avoidPortalTiles: () => {},
    Game: {shard: {name: "shard2"}},
});
vm.runInContext(fnCode, ctx);

// 1) A2H2 (2 pairs) vs zGeneral 2A2H: focus transfuser, skip zergling retaliation, cross-heal front, rear advances
{
    const a1 = mkCreep("a1", 46, 25, {room, hits: 4100, parts: {attack: 25}});
    const h1 = mkCreep("h1", 46, 24, {room, parts: {heal: 29}});
    const a2 = mkCreep("a2", 47, 20, {room, parts: {attack: 25}});
    const h2 = mkCreep("h2", 46, 19, {room, parts: {heal: 29}});
    const z1 = mkCreep("z1", 46, 26, {room, parts: {attack: 30}});
    const z2 = mkCreep("z2", 47, 26, {room, parts: {attack: 30}});
    const tf1 = mkCreep("tf1", 45, 26, {room, hits: 4500, hitsMax: 4800, parts: {heal: 30}});
    const tf2 = mkCreep("tf2", 45, 27, {room, hits: 4800, hitsMax: 4800, parts: {heal: 30}});
    const groups = new Map([[1, [a1, h1]], ["1:rear", [a2, h2]]]);
    const ok = ctx.runGateColumnSquad(room, cfg, groups, [z1, z2, tf1, tf2]);
    assert.equal(ok, true);
    assert.equal(room._a2h2SquadTarget.name, "tf1", "must focus wounded transfuser first");
    assert.deepEqual(a1.actions, [["attack", "tf1"]], "front attacker focuses transfuser");
    assert.deepEqual(a2.actions, [["moveTo", 45, 26]], "rear attacker advances to transfuser instead of staying pinned");
    assert.deepEqual(h1.actions, [["heal", "a1"]], "front medic heals wounded front");
    assert.deepEqual(h2.actions, [["heal", "h2"], ["move", "47,20"]], "rear medic follows rear attacker toward fight");
}

// 2) Single A2H2 pair (or A1H1) must return false and leave existing runGatePair untouched
{
    const a1 = mkCreep("a1", 46, 25, {room, parts: {attack: 25}});
    const h1 = mkCreep("h1", 46, 24, {room, parts: {heal: 29}});
    const groups = new Map([[1, [a1, h1]]]);
    assert.equal(ctx.runGateColumnSquad(room, cfg, groups, [mkCreep("tf1", 45, 26, {room, parts: {heal: 30}})]), false);
}

// 3) No healer left -> both attackers swing at armed zergling
{
    const a1 = mkCreep("a1", 46, 25, {room, parts: {attack: 25}});
    const h1 = mkCreep("h1", 46, 24, {room, parts: {heal: 29}});
    const a2 = mkCreep("a2", 47, 25, {room, parts: {attack: 25}});
    const h2 = mkCreep("h2", 47, 24, {room, parts: {heal: 29}});
    const z1 = mkCreep("z1", 46, 26, {room, hits: 3000, parts: {attack: 30}});
    const groups = new Map([[1, [a1, h1]], ["1:rear", [a2, h2]]]);
    assert.equal(ctx.runGateColumnSquad(room, cfg, groups, [z1]), true);
    assert.deepEqual(a1.actions, [["attack", "z1"]]);
    assert.deepEqual(a2.actions, [["attack", "z1"]]);
}

console.log("a2h2 squad combat checks passed");
