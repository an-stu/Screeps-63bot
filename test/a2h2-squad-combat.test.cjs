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

// 4) landingSquareRally: scattered A2H2 in W30N50 flees portal camp to a shared 2x2 square,
//    then fights together via runGateColumnSquad(..., corridorMode=true) once formed
{
    const lStart = src.indexOf("function squareSlotsForTarget(");
    const lEnd = src.indexOf("\n// Coordinated combat for a real A2H2", lStart);
    assert.ok(lStart > 0 && lEnd > lStart, "squareSlotsForTarget and landingSquareRally must exist");
    const lCode = `${src.slice(lStart, lEnd)}\n${fnCode}`;
    const mkFullPos = (x, y, rn = "W30N50") => {
        const p = {
            x, y, roomName: rn,
            isNearTo: o => Math.max(Math.abs(x - (o.pos || o).x), Math.abs(y - (o.pos || o).y)) <= 1,
            inRangeTo: (o, r) => Math.max(Math.abs(x - (o.pos || o).x), Math.abs(y - (o.pos || o).y)) <= r,
            isEqualTo: o => x === (o.pos || o).x && y === (o.pos || o).y,
            isBorder: () => x === 0 || x === 49 || y === 0 || y === 49,
            walkable: () => true,
            getDirectionTo: o => `${(o.pos || o).x},${(o.pos || o).y}`,
            nearPos: () => {
                const out = [];
                for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
                    if (!dx && !dy) continue;
                    const nx = x + dx, ny = y + dy;
                    if (nx >= 0 && nx <= 49 && ny >= 0 && ny <= 49) out.push(mkFullPos(nx, ny, rn));
                }
                return out;
            },
        };
        return p;
    };
    const neutralRoom = {
        name: "W30N50", controller: undefined,
        getTerrain: () => ({get: () => 0}),
        getStructures: () => [{structureType: "portal", pos: mkFullPos(4, 21)}],
    };
    const mkU = (name, x, y, parts, hits = 5000) => {
        const actions = [];
        return {
            name, id: name, pos: mkFullPos(x, y), room: neutralRoom, spawning: false, fatigue: 0,
            hits, hitsMax: 5000, memory: {tasks: [{formation: "A2H2", gateColumn: true}]},
            getActiveBodyparts: t => parts[t] || 0,
            attack: t => { actions.push(["attack", t.name]); return 0; },
            heal: t => { actions.push(["heal", t.name]); return 0; },
            rangedHeal: t => { actions.push(["rangedHeal", t.name]); return 0; },
            move: d => { actions.push(["move", d]); return 0; },
            moveTo: p => { actions.push(["moveTo", p.x, p.y]); return 0; },
            actions,
        };
    };
    const ene = [
        mkU("z1", 5, 19, {attack: 30}),
        mkU("z2", 6, 19, {attack: 30}),
        mkU("tf1", 5, 18, {heal: 30}),
    ];
    const lCtx = vm.createContext({
        ATTACK: "attack", RANGED_ATTACK: "ranged_attack", HEAL: "heal", WORK: "work", OK: 0,
        TERRAIN_MASK_WALL: 1, OBSTACLE_OBJECT_TYPES: ["portal"], Game: {time: 100, shard: {name: "shard2"}},
        RoomPosition: class { constructor(x, y, rn) { this.x = x; this.y = y; this.roomName = rn; } },
        portalPost: () => false,
        garrisonHostiles: () => ene,
        garrisonArmed: c => c.getActiveBodyparts("attack") > 0 || c.getActiveBodyparts("ranged_attack") > 0,
        garrisonRange: (a, b) => Math.max(Math.abs((a.pos || a).x - (b.pos || b).x), Math.abs((a.pos || a).y - (b.pos || b).y)),
        garrisonClearRail: () => {},
        avoidPortalTiles: () => {},
    });
    vm.runInContext(lCode, lCtx);

    // 4a) Scattered landing -> sprint away from (5-6, 19) toward a safe 2x2 square far from portal camp
    const s1 = mkU("s1", 3, 22, {attack: 25});
    const s2 = mkU("s2", 4, 22, {heal: 29});
    const s3 = mkU("s3", 2, 20, {attack: 25});
    const s4 = mkU("s4", 1, 20, {heal: 29});
    const gs = new Map([[1, [s1, s2]], ["1:rear", [s3, s4]]]);
    assert.equal(lCtx.landingSquareRally(neutralRoom, cfg, [s1, s2, s3, s4], gs, 1), true);
    for (const u of [s1, s2, s3, s4]) {
        assert.ok(u.actions.some(a => a[0] === "move" || a[0] === "moveTo"), `${u.name} must flee toward safe square`);
        assert.ok(!u.actions.some(a => a[0] === "attack"), `${u.name} must NOT attack while scattered`);
    }
    // 4b) Formed tight 2x2 square far from portal -> engages transfuser first via runGateColumnSquad
    const f1 = mkU("f1", 20, 20, {attack: 25});
    const f2 = mkU("f2", 21, 20, {heal: 29});
    const f3 = mkU("f3", 20, 21, {attack: 25});
    const f4 = mkU("f4", 21, 21, {heal: 29});
    const gf = new Map([[1, [f1, f2]], ["1:rear", [f3, f4]]]);
    assert.equal(lCtx.landingSquareRally(neutralRoom, cfg, [f1, f2, f3, f4], gf, 1), true);
    assert.equal(neutralRoom._a2h2SquadTarget.name, "tf1", "formed 2x2 square focuses transfuser first");
    assert.equal(f1._landingSquareTick, 100, "must mark all 4 acted to prevent overwrite on same tick");
    assert.equal(f4._landingSquareTick, 100);

    // 78897627: a distant lone hydralisk kept a healthy wave circling
    // the landing portal. Paired columns should resume the checked route.
    const lone=mkU("passing",35,21,{ranged_attack:18});
    ene.splice(0,ene.length,lone);
    const line=[f1,f2,f3,f4];
    const sizes=line.map(c=>c.actions.length);
    assert.equal(lCtx.landingSquareRally(neutralRoom,cfg,line,gf,1),false);
    assert.deepEqual(line.map(c=>c.actions.length),sizes);
    lone.pos=mkFullPos(25,21);
    assert.equal(lCtx.landingSquareRally(neutralRoom,cfg,line,gf,1),true);
    lone.pos=mkFullPos(35,21);
    const saved=f4.pos;
    f4.pos=mkFullPos(29,21);
    assert.equal(lCtx.landingSquareRally(neutralRoom,cfg,line,gf,1),true);
    f4.pos=saved;
    ene.splice(0,ene.length,mkU("z1",5,19,{attack:30}),mkU("z2",6,19,{attack:30}),mkU("tf1",5,18,{heal:30}));

    // 4c) squareSlotsForTarget puts both attackers in the front row facing target (no diagonal tie)
    const sq = lCtx.squareSlotsForTarget({x: 20, y: 20}, {x: 20, y: 10}, [f1, f3], [f2, f4], "W30N50");
    assert.deepEqual([sq.get(f1).y, sq.get(f3).y], [20, 20], "both attackers must occupy north front row facing (20,10)");
    assert.deepEqual([sq.get(f2).y, sq.get(f4).y], [21, 21], "both medics must occupy south rear row");

    // 4d) runGateColumnSquad swaps inverted medic/attacker when medic is closer to focus (range<=2)
    const invA1 = mkU("ia1", 40, 20, {attack: 25});
    const invH1 = mkU("ih1", 40, 21, {heal: 29});
    const invA2 = mkU("ia2", 41, 20, {attack: 25});
    const invH2 = mkU("ih2", 41, 21, {heal: 29});
    const southTf = mkU("stf", 40, 22, {heal: 30});
    lCtx.runGateColumnSquad(neutralRoom, cfg, new Map([[1, [invA1, invH1]], ["1:rear", [invA2, invH2]]]), [southTf], true);
    assert.deepEqual(invA1.actions, [["move", "40,21"]], "attacker swaps forward onto medic's tile");
    assert.deepEqual(invH1.actions, [["heal", "ih1"], ["move", "40,20"]], "medic swaps back behind attacker");

    // 4e) runGateColumnSquad folds a lone surviving medic into cross-healing and following
    const lm = mkU("lm", 45, 22, {heal: 29});
    const fa1 = mkU("fa1", 46, 25, {attack: 25}, 3800);
    const fh1 = mkU("fh1", 46, 24, {heal: 29});
    const fa2 = mkU("fa2", 47, 25, {attack: 25});
    const fh2 = mkU("fh2", 47, 24, {heal: 29});
    const zf = mkU("zf", 46, 26, {attack: 30});
    lCtx.runGateColumnSquad(neutralRoom, cfg, new Map([[1, [fa1, fh1]], ["1:rear", [fa2, fh2]], ["old", [null, lm]]]), [zf], true);
    assert.deepEqual(lm.actions, [["rangedHeal", "fa1"], ["moveTo", 46, 25]], "lone medic heals wounded front and follows");
}

// 5) assistSquadAsHealer: pure medic with dead partner follows ally instead of idling
{
    const aStart = src.indexOf("function assistSquadAsHealer(");
    const aEnd = src.indexOf("\nfunction garrisonSoloCombat(", aStart);
    assert.ok(aStart > 0 && aEnd > aStart);
    const mkP = (x, y) => ({
        x, y, roomName: "W30N50",
        isNearTo: o => Math.max(Math.abs(x - (o.pos || o).x), Math.abs(y - (o.pos || o).y)) <= 1,
        inRangeTo: (o, r) => Math.max(Math.abs(x - (o.pos || o).x), Math.abs(y - (o.pos || o).y)) <= r,
        isBorder: () => false, walkable: () => true,
        getDirectionTo: o => `${(o.pos || o).x},${(o.pos || o).y}`,
        nearPos: () => [mkP(x + 1, y), mkP(x - 1, y)],
    });
    const mkC = (name, x, y, parts, hits = 5000) => {
        const actions = [];
        return {
            name, pos: mkP(x, y), hits, hitsMax: 5000, spawning: false, fatigue: 0, memory: {tasks: []},
            getActiveBodyparts: t => parts[t] || 0,
            heal: t => { actions.push(["heal", t.name]); return 0; },
            rangedHeal: t => { actions.push(["rangedHeal", t.name]); return 0; },
            move: d => { actions.push(["move", d]); return 0; },
            moveTo: p => { actions.push(["moveTo", p.x, p.y]); return 0; },
            actions,
        };
    };
    const medic = mkC("m1", 10, 10, {heal: 29});
    const ally = mkC("a1", 13, 10, {attack: 25}, 3500);
    const foe = mkC("e1", 14, 10, {attack: 30});
    const ctx5 = vm.createContext({
        FIND_MY_CREEPS: 1, ATTACK: "attack", RANGED_ATTACK: "ranged_attack", HEAL: "heal",
        garrisonHostiles: () => [foe],
        garrisonRange: (a, b) => Math.max(Math.abs((a.pos || a).x - (b.pos || b).x), Math.abs((a.pos || a).y - (b.pos || b).y)),
        avoidPortalTiles: (_r, _n, m) => m,
    });
    vm.runInContext(src.slice(aStart, aEnd), ctx5);
    assert.equal(ctx5.assistSquadAsHealer(medic, {find: () => [medic, ally]}), true);
    assert.deepEqual(medic.actions, [["rangedHeal", "a1"], ["moveTo", 13, 10]]);

    // 5b) Adjacent undamaged ally[1] must be pre-healed even when ally[0] is far away
    const farAlly = mkC("far", 30, 30, {attack: 25}, 5000);
    const adjAlly = mkC("adj", 11, 10, {attack: 25}, 5000);
    const calmMedic = mkC("cm", 10, 10, {heal: 29}, 5000);
    assert.equal(ctx5.assistSquadAsHealer(calmMedic, {find: () => [farAlly, adjAlly, calmMedic]}), true);
    assert.deepEqual(calmMedic.actions, [["heal", "adj"]]);
}

// 6) Double-30A threat: 98%-HP medics must NOT self-heal; both must focus-heal the same threatened attacker
{
    const a1 = mkCreep("a1", 15, 20, {room, hits: 5000, parts: {attack: 25}});
    const h1 = mkCreep("h1", 15, 19, {room, hits: 4900, parts: {heal: 29}});
    const a2 = mkCreep("a2", 16, 20, {room, hits: 5000, parts: {attack: 25}});
    const h2 = mkCreep("h2", 16, 19, {room, hits: 4900, parts: {heal: 29}});
    const z1 = mkCreep("z1", 15, 21, {room, parts: {attack: 30}});
    const z2 = mkCreep("z2", 16, 21, {room, parts: {attack: 30}});
    const groups = new Map([[1, [a1, h1]], ["1:rear", [a2, h2]]]);
    assert.equal(ctx.runGateColumnSquad(room, cfg, groups, [z1, z2]), true);
    assert.deepEqual(h1.actions.find(a => a[0] === "heal"), ["heal", "a1"], "h1 pre-heals threatened a1 over its own 100-HP scratch");
    assert.deepEqual(h2.actions.find(a => a[0] === "heal"), ["heal", "a1"], "h2 locks onto the same double-threatened focusTank instead of splitting");
}

// 7) Corridor mode accepts a lone surviving pair (1A+1H) and folds lone attacker without returning false
{
    const cRoom = {name: "W30N50", controller: undefined};
    const a1 = mkCreep("a1", 15, 20, {room: cRoom, hits: 4200, parts: {attack: 25}});
    const h1 = mkCreep("h1", 15, 19, {room: cRoom, hits: 5000, parts: {heal: 29}});
    const loneA = mkCreep("la", 16, 20, {room: cRoom, hits: 4500, parts: {attack: 25}});
    const z1 = mkCreep("z1", 15, 21, {room: cRoom, parts: {attack: 30}});
    const groups = new Map([[1, [a1, h1]], ["1:rear", [loneA, null]]]);
    assert.equal(ctx.runGateColumnSquad(cRoom, cfg, groups, [z1], true), true);
    assert.deepEqual(a1.actions[0], ["attack", "z1"]);
    assert.deepEqual(loneA.actions[0], ["attack", "z1"], "lone surviving attacker keeps focus-firing with the squad");
}

console.log("a2h2 squad combat checks passed");

{
    const pair=(name,x)=>[mkCreep(name,x,29,{room,parts:{attack:25}}),
        mkCreep(name+"H",x+1,29,{room,parts:{heal:29}})];
    const rear=pair("rear",48), front=pair("front",34);
    const cleared=[];
    ctx.garrisonClearRail=(unit,partner)=>cleared.push([unit,partner]);
    const enemy=mkCreep("enemy",35,23,{room,parts:{ranged_attack:18}});
    ctx.runGateColumnSquad(room,cfg,new Map([[1,front],[2,rear]]),[enemy]);
    assert.deepEqual(cleared,[[rear[1],rear[0]]],"last healer on exit must step inside even if no one is outside");
}
