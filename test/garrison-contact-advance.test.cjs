/**
 * Garrison "never idle" regressions (2026-12-11, shard2/W31N51 live stall).
 *
 * The crew parked at the north-east entrance while 26 hostiles dismantled the
 * base: the interior firing post was unreachable, the path budget was too
 * small, and a wave outside the frame's squad never fired at all.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "modules", "team_raL1.js"), "utf8");

function extractFunction(text, name) {
    const match = text.match(new RegExp("\\nfunction " + name + "\\([\\s\\S]*?\\n\\}"));
    assert.ok(match, `${name} must remain an extractable top-level function`);
    return match[0].trim();
}

const navigateSource = extractFunction(source, "garrisonNavigateSquare");
const moveSource = extractFunction(source, "garrisonMoveSquare");
const contactGoalsSource = extractFunction(source, "garrisonContactGoals");
const soloSource = extractFunction(source, "garrisonSoloCombat");
const weaponSource = extractFunction(source, "garrisonWeapon");
const firepowerSource = extractFunction(source, "garrisonFirepower");
const powerSource = extractFunction(source, "garrisonPower");

function position(x, y, roomName = "W31N51") {
    return {
        x, y, roomName,
        isEqualTo(other) {
            return !!other && this.x === other.x && this.y === other.y && this.roomName === other.roomName;
        },
        getDirectionTo(other) {
            const dx = Math.sign(other.x - this.x), dy = Math.sign(other.y - this.y);
            return ({ "0,-1": 1, "1,-1": 2, "1,0": 3, "1,1": 4,
                "0,1": 5, "-1,1": 6, "-1,0": 7, "-1,-1": 8 })[`${dx},${dy}`] || 0;
        },
    };
}

// ── ① Contact goals prefer a hostile that cannot shoot back ─────────────────
{
    const room = { name: "W31N51", hostiles: [] };
    const ctx = {
        RoomPosition: function (x, y, roomName) { this.x = x; this.y = y; this.roomName = roomName; },
        HEAL: "heal",
        garrisonHostiles: selected => selected.hostiles,
        garrisonArmed: hostile => hostile.armed,
        garrisonRange: (a, b) => {
            const p = a && a.pos ? a.pos : a, q = b && b.pos ? b.pos : b;
            return Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y));
        },
    };
    vm.runInNewContext(`${contactGoalsSource}\nthis.contactGoals = garrisonContactGoals;`, ctx,
        { filename: "team_raL1.contact-goals.vm.js" });
    const make = (name, x, y, extra = {}) => ({
        name, pos: { x, y, roomName: room.name },
        getActiveBodyparts: type => (extra.heal && type === "heal" ? extra.heal : 0),
        ...extra,
    });
    const armed = make("hydralisk", 44, 38, { armed: true });
    const dismantler = make("ravager", 34, 35, { armed: false });
    const spawning = make("spawning", 30, 30, { armed: false, spawning: true });
    room.hostiles.push(armed, dismantler, spawning);

    const goals = ctx.contactGoals(room, [], new Set(), {});
    assert.equal(goals.length, 1, "an unarmed hostile is the only contact goal while one exists");
    assert.equal(goals[0].pos, dismantler.pos);
    assert.equal(goals[0].range, 3, "contact stops at ranged distance instead of walking into melee");

    room.hostiles = [armed, spawning];
    const forced = ctx.contactGoals(room, [], new Set(), {});
    assert.equal(forced.length, 1, "with only armed hostiles left the crew still closes to contact");
    assert.equal(forced[0].pos, armed.pos);
    assert.ok(!forced.some(g => g.pos === spawning.pos), "a spawning hostile is never a contact goal");

    // A dismantler the enemy transfusers can reach is a wasted volley; an
    // exposed one is a kill.
    const healer = make("transfuser", 36, 33, { armed: false, heal: 35 });
    const covered = make("ravager_covered", 36, 30, { armed: false });
    const isolated = make("ravager_isolated", 20, 20, { armed: false });
    room.hostiles = [healer, covered, isolated];
    const picked = ctx.contactGoals(room, [], new Set(), {});
    assert.equal(picked.length, 1, "only the exposed dismantler is worth walking to");
    assert.equal(picked[0].pos, isolated.pos);

    room.hostiles = [healer, covered];
    const fallbackGoals = ctx.contactGoals(room, [], new Set(), {});
    assert.ok(fallbackGoals.length > 0,
        "with every harmless target covered the squad still engages instead of idling");
    assert.ok(fallbackGoals.every(g => g.range === 3), "contact always stops at ranged distance");
}

// ── ② Unreachable post falls back to contact, and a larger search budget ────
function makeHarness({shard = "shard2", searchResults = []} = {}) {
    const searches = [], moves = [], blocked = [];
    const closed = new Set(), terrain = { id: "terrain" };
    const matrix = { id: "matrix", set(x, y, value) { blocked.push([x, y, value]); } };
    const room = { name: "W31N51", hostiles: [] };
    const crew = [0, 1, 2, 3].map(i => ({
        name: `garrison${i}`,
        room,
        pos: position(46 + (i % 2), 18 + Math.floor(i / 2)),
        fatigue: 0,
        getActiveBodyparts: type => type === "move" ? 1 : 0,
    }));
    const ctx = {
        Game: {
            time: 78702000,
            shard: { name: shard },
            map: { getRoomTerrain: () => terrain },
        },
        MOVE: "move", RANGED_ATTACK: "ranged_attack", ATTACK: "attack",
        PathFinder: {
            search(from, goals, options) {
                searches.push({ goals, options });
                if (options.roomCallback) options.roomCallback(room.name);
                return searchResults.shift() || { path: [], incomplete: true };
            },
        },
        WarCache: { getMoveAbleCostMatrix: () => matrix },
        WarTeamCore: { action: {
            team4checkSquarePos: ({ _creeps }) => _creeps === crew,
            moveByDirection: ({ _direction }) => { moves.push(_direction); return 0; },
        } },
        garrisonHostiles: selected => selected.hostiles,
        garrisonArmed: hostile => hostile.armed,
        garrisonBlocks: () => closed,
        garrisonSquareLegal: () => true,
        garrisonRange: (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)),
        guardZone: () => null,
        guardInterior: () => false,
        global: null,
        console: { log() {} },
    };
    ctx.global = ctx;
    vm.runInNewContext(`
        var garrisonTravelPaths = Object.create(null);
        ${moveSource}
        ${navigateSource}
        this.navigate = garrisonNavigateSquare;
    `, ctx, { filename: "team_raL1.contact-nav.vm.js" });
    return { ctx, room, crew, closed, terrain, searches, moves, blocked };
}

{
    const next = position(45, 19);
    const h = makeHarness({searchResults: [
        { path: [], incomplete: true },   // interior firing post
        { path: [], incomplete: true },   // safe ingress squares
        { path: [next], incomplete: false }, // contact with a hostile
    ]});
    const post = [{ pos: position(41, 35), range: 0 }];
    const contact = [{ pos: position(45, 40), range: 3 }];
    let ingressCalls = 0, contactCalls = 0;
    h.ctx.navigate(h.crew, h.crew[0].pos, post, "post-transfer",
        () => { ingressCalls++; return [{ pos: position(40, 34), range: 0 }]; },
        false,
        () => { contactCalls++; return contact; });

    assert.equal(ingressCalls, 1, "the safe-ingress fallback is still tried before contact");
    assert.equal(contactCalls, 1, "an unreachable post and ingress must fall through to contact");
    assert.equal(h.searches.length, 3, "post, ingress and contact are searched in that order");
    assert.equal(h.searches[2].goals, contact, "the last search uses the contact goals");
    assert.deepEqual(h.moves, [6], "the crew walks toward the hostile instead of standing still");
    assert.equal(h.searches[0].options.maxOps, 12000,
        "shard2 must not plan a room-wide square route with the old 2400 op budget");
}

{
    const h = makeHarness({shard: "shard3", searchResults: [{ path: [], incomplete: true }]});
    h.ctx.navigate(h.crew, h.crew[0].pos, [{ pos: position(41, 35), range: 0 }], "post-transfer");
    assert.equal(h.searches[0].options.maxOps, 6000,
        "shard3 needs enough budget to cross a room as a square; 2400 left waves stuck at spawn");
}

// ── ②b The contact search must treat enemy fire as impassable ───────────────
{
    const next = position(45, 19);
    const h = makeHarness({searchResults: [{ path: [next], incomplete: false }]});
    h.room.hostiles = [{ name: "hydralisk", armed: true, pos: { x: 40, y: 30, roomName: "W31N51" },
        getActiveBodyparts: type => type === "ranged_attack" ? 17 : 0 }];
    h.ctx.navigate(h.crew, h.crew[0].pos, [], "contact", undefined, false,
        () => [{ pos: position(41, 32), range: 3 }]);
    assert.ok(h.blocked.some(([x, y, value]) => value === 255 && x === 40 && y === 30),
        "a tile inside the hostile's ranged coverage is impassable for the contact route");
    assert.ok(!h.blocked.some(([x, y]) => x === 46 && y === 18),
        "the crew's own tile stays walkable so it can step out");
}

// ── ③ Negative control: without contact goals an unreachable post is a stall ─
{
    const h = makeHarness({searchResults: [{ path: [], incomplete: true }]});
    h.ctx.navigate(h.crew, h.crew[0].pos, [{ pos: position(41, 35), range: 0 }], "post-transfer",
        () => [{ pos: position(40, 34), range: 0 }]);
    assert.deepEqual(h.moves, [], "old behaviour: no contact fallback, no movement");
}

// ── ④ A defender outside the frame's squad still shoots what is in range ────
function makeSoloHarness(hostiles) {
    const room = { name: "W31N51", hostiles };
    const actions = [];
    const creep = {
        name: "spare", room, hits: 5000, hitsMax: 5000, spawning: false,
        body: [{ type: "ranged_attack", hits: 100 }, { type: "heal", hits: 100 }],
        pos: position(35, 35),
        getActiveBodyparts: type => creep.body.filter(p => p.type === type && p.hits > 0).length,
        heal(target) { actions.push(["heal", target.name]); return 0; },
        rangedHeal(target) { actions.push(["rangedHeal", target.name]); return 0; },
        rangedAttack(target) { actions.push(["rangedAttack", target.name]); return 0; },
        rangedMassAttack() { actions.push(["rangedMassAttack"]); return 0; },
        attack(target) { actions.push(["attack", target.name]); return 0; },
    };
    const ctx = {
        global: null,
        RANGED_ATTACK: "ranged_attack", ATTACK: "attack", HEAL: "heal",
        BOOTSTS: undefined,
        garrisonHostiles: selected => selected.hostiles,
        garrisonRange: (a, b) => {
            const p = a && a.pos ? a.pos : a, q = b && b.pos ? b.pos : b;
            return Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y));
        },
    };
    ctx.global = ctx;
    vm.runInNewContext(`
        ${powerSource}
        ${weaponSource}
        ${firepowerSource}
        ${soloSource}
        this.solo = garrisonSoloCombat;
    `, ctx, { filename: "team_raL1.solo-combat.vm.js" });
    return { ctx, room, creep, actions };
}

{
    const near = { name: "ravager", id: "ravager", hits: 5000, pos: position(35, 38) };
    const far = { name: "far", id: "far", hits: 100, pos: position(10, 10) };
    const { ctx, room, creep, actions } = makeSoloHarness([far, near]);
    assert.equal(ctx.solo(creep, room), true, "a hostile in range is always engaged");
    assert.deepEqual(actions, [["rangedAttack", "ravager"]],
        "the in-range hostile is shot; an out-of-range one is not chased blind");
}

{
    const { ctx, room, creep, actions } = makeSoloHarness([{ name: "far", id: "far", hits: 100, pos: position(10, 10) }]);
    assert.equal(ctx.solo(creep, room), false, "nothing in range reports no engagement");
    assert.deepEqual(actions, [], "no intent is wasted on an out-of-range hostile");
}

{
    const { ctx, room, creep, actions } = makeSoloHarness([]);
    assert.equal(ctx.solo(creep, room), false, "an empty room is not a combat tick");
    assert.deepEqual(actions, []);
}

// ── ⑤ The entrance keeper must not hold an empty gate while hostiles work ───
function extractMethod(text, header) {
    const start = text.indexOf(header);
    assert.ok(start >= 0, "missing " + header);
    const open = text.indexOf("{", start);
    let depth = 0;
    for (let i = open; i < text.length; i++) {
        if (text[i] === "{") depth++;
        else if (text[i] === "}" && --depth === 0) return text.slice(start, i + 1);
    }
    throw new Error("unterminated " + header);
}

const defendKeeperSource = extractMethod(source, "defendKeeper(creep,task,room) {");
const idleShooterSource = extractFunction(source, "garrisonIdleShooter");
const fileContactSource = extractFunction(source, "garrisonFileToContact");
const doorGoalsSource = extractFunction(source, "garrisonDoorGoals");
const kiteSource = extractFunction(source, "garrisonKiteStep");
const seatSource = extractFunction(source, "garrisonDoorSeat");
const entryTileSource = extractFunction(source, "garrisonEntryTile");

function makeKeeperHarness({targets = [], hostiles = [], pivotAtPost = true, pivot} = {}) {
    const calls = [];
    const post = position(46, 18);
    // Slots 0/2 carry the squad's firepower, 1/3 are the healers' side arms.
    const crew = [0, 1, 2, 3].map(i => ({
        name: "k" + i,
        memory: { tasks: [{ taskName: "crossShardGarrison", slot: i, wave: 1 }] },
        pos: Object.assign(position(46 + (i % 2), 18 + Math.floor(i / 2)), {
            findPathTo(target, options) {
                calls.push(["findPathTo", target.x, target.y, options.maxRooms]);
                // Plain coordinates, exactly like the live helper returns.
                return [{ x: target.x, y: target.y }];
            },
        }),
        body: Array.from({length: i % 2 === 0 ? 21 : 8}, () => ({type: "ranged_attack", hits: 100})),
        getActiveBodyparts: type => crew[i].body.filter(p => p.type === type && p.hits > 0).length,
        moveTo(target, options) { calls.push(["moveTo", target.x, target.y, options.range]); return 0; },
        move(direction) { calls.push(["move", direction]); return 0; },
        // The live position has no getDirectionTo for plain coordinates.
    }));
    const ctx = {
        RoomPosition: function (x, y, roomName) { this.x = x; this.y = y; this.roomName = roomName; },
        RANGED_ATTACK: "ranged_attack", ATTACK: "attack", HEAL: "heal", MOVE: "move",
        GARRISON_OFFSETS: [[0, 0], [0, 1], [1, 0], [1, 1]],
        Memory: { rooms: {} },
        TERRAIN_MASK_WALL: 1,
        Game: { time: 100, map: { getRoomTerrain: () => ({ id: "terrain", get: () => 0 }) } },
        garrisonHostiles: () => hostiles,
        garrisonKeeperCombat: () => ({ heal: new Map(), shots: new Map(targets.map(t => [t.who, t.target])) }),
        garrisonIssueCombat: () => calls.push(["combat"]),
        garrisonContactGoals: () => [{ pos: position(34, 35), range: 3 }],
        garrisonNavigateSquare: (...args) => { calls.push(["navigate", args[3], args[6] === ctx.garrisonContactGoals]); return true; },
        garrisonFileToContact: () => { calls.push(["file"]); return true; },
        garrisonKiteStep: () => false,
        garrisonBlocks: () => new Set(),
        garrisonSquareLegal: () => true,
        garrisonRange: (a, b) => {
            const p = a && a.pos ? a.pos : a, q = b && b.pos ? b.pos : b;
            return Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y));
        },
    };
    ctx.global = ctx;
    vm.runInNewContext(`
        ${powerSource}
        ${idleShooterSource}
        ${doorGoalsSource}
        ${seatSource}
        ${entryTileSource}
        var pro = {${defendKeeperSource}};
    `, ctx, { filename: "team_raL1.defend-keeper.vm.js" });
    const creep = crew[0];
    const wave = {
        crew, slots: crew, full: true,
        pivot: pivot !== undefined ? pivot : (pivotAtPost ? post : position(40, 30)),
        goal: post, combat: null,
    };
    return {
        ctx, creep, wave, calls,
        run(task = {roomName: "W31N51", wave: 1, slot: 0}, config = {}) {
            ctx.pro.config = () => config;
            ctx.pro.spec = member => member.memory.tasks[0];
            ctx.pro.keeperFrame = () => ({ byWave: new Map([[task.wave, wave]]) });
            ctx.pro.defendKeeper(creep, task, { name: "W31N51", spawn: [{}] });
            return calls;
        },
    };
}

{
    const h = makeKeeperHarness({hostiles: [{name: "ravager", pos: position(34, 35)}]});
    const calls = h.run();
    const nav = calls.find(c => c[0] === "navigate");
    assert.ok(nav, "an empty gate with hostiles in the room must not idle");
    assert.ok(nav[2], "the keeper closes in through the contact goals");
    assert.match(nav[1], /keeper-contact/, "the contact route uses its own movement key");
}

{
    const target = {name: "ravager"};
    const h = makeKeeperHarness({targets: [{who: "k0", target}, {who: "k2", target}],
        hostiles: [{name: "ravager", pos: position(45, 20)}]});
    const calls = h.run();
    assert.deepEqual(calls, [["combat"]], "with every real shooter on target the keeper fights instead of walking");
}

{
    const target = {name: "transfuser"};
    const h = makeKeeperHarness({targets: [{who: "k1", target}, {who: "k3", target}],
        hostiles: [{name: "ravager", pos: position(45, 20)}]});
    const calls = h.run();
    assert.ok(calls.some(c => c[0] === "navigate"),
        "healers on target while both attackers idle must not freeze the squad");
}

{
    const h = makeKeeperHarness({hostiles: []});
    const calls = h.run();
    assert.ok(!calls.some(c => c[0] === "navigate"), "a cleared room returns the crew to the gate post");
}

{
    const h = makeKeeperHarness({hostiles: [{name: "ravager", pos: position(34, 35)}], pivot: null});
    const calls = h.run();
    assert.ok(calls.some(c => c[0] === "file"),
        "an unformed wave with nothing in range files in instead of squaring up at the gate");
}

// ── ⑤b Door guard: one member holds the entry tile while the room rebuilds ──
{
    const h = makeKeeperHarness({hostiles: [{name: "zergling", pos: position(46, 20)}]});
    h.ctx.Memory.rooms.W31N51 = {};
    h.wave.full = false;
    const calls = h.run({roomName: "W31N51", wave: 1, slot: 0}, {doorGuard: true});
    const full = makeKeeperHarness({hostiles: [], pivotAtPost:false});
    const assembled = full.run({roomName:"W31N51",wave:1,slot:0},{doorGuard:true});
    assert.ok(assembled.some(c=>c[0]==="navigate"),"a full Keeper can form up and release gated builder requests");
    assert.ok(!assembled.some(c=>c[0]==="findPathTo"));
    const path = calls.find(c => c[0] === "findPathTo");
    assert.ok(path, "the door guard paths to its seat");
    assert.equal(path[1], 48, "the seat covers the room edge without automatically changing rooms");
    assert.equal(path[3], 1, "the seat path stays inside the room");
    assert.ok(calls.some(c => c[0] === "move"), "the guard steps along that path");
    assert.ok(!calls.some(c => c[0] === "navigate"),
        "the door guard does not join the squad's advance");
    assert.ok(!calls.some(c => c[0] === "moveTo"),
        "the door guard never uses moveTo, which routed through the next room");

    const other = makeKeeperHarness({hostiles: [{name: "zergling", pos: position(46, 20)}]});
    other.wave.full = false;
    other.ctx.Memory.rooms.W31N51 = {};
    const otherCalls = other.run({roomName: "W31N51", wave: 1, slot: 2}, {doorGuard: true});
    assert.ok(!otherCalls.some(c => c[0] === "moveTo"),
        "only the designated member takes the door seat");

    // Slot 0 is gone: the lowest surviving slot takes over the door.
    const survivor = makeKeeperHarness({hostiles: [{name: "zergling", pos: position(46, 20)}]});
    survivor.wave.full = false;
    survivor.ctx.Memory.rooms.W31N51 = {};
    survivor.wave.crew = survivor.wave.crew.slice(2);
    survivor.wave.slots = survivor.wave.slots.slice(2);
    survivor.creep = survivor.wave.crew[0];
    const survivorCalls = survivor.run({roomName: "W31N51", wave: 1, slot: 2}, {doorGuard: true});
    assert.ok(survivorCalls.some(c => c[0] === "findPathTo"),
        "the lowest surviving slot guards the door after slot 0 is lost");

    // Already adjacent: one explicit step, never a cached moveTo that could
    // carry the guard past the room edge.
    const near = makeKeeperHarness({hostiles: []});
    near.wave.full = false;
    near.ctx.Memory.rooms.W31N51 = {garrisonDoorSeat: {x: 49, y: 18, tick: 1}};
    near.creep.pos.x = 47; near.creep.pos.y = 18;
    const nearCalls = near.run({roomName: "W31N51", wave: 1, slot: 0}, {doorGuard: true});
    assert.ok(nearCalls.some(c => c[0] === "move"), "an adjacent guard steps explicitly");
    assert.ok(!nearCalls.some(c => c[0] === "moveTo"), "no cached path near the room edge");

    const seated = makeKeeperHarness({hostiles: []});
    seated.wave.full = false;
    seated.ctx.Memory.rooms.W31N51 = {garrisonDoorSeat: {x: 49, y: 18, tick: 1}};
    seated.creep.pos.x = 48; seated.creep.pos.y = 18;
    const seatedCalls = seated.run({roomName: "W31N51", wave: 1, slot: 0}, {doorGuard: true});
    assert.ok(!seatedCalls.some(c => c[0] === "move" || c[0] === "moveTo"),
        "a guard already on its seat does not move at all");
}

// ── ⑥ A square that cannot move files toward the same contact target ────────
{
    const blocked = [];
    const matrix = { set(x, y, value) { blocked.push([x, y, value]); } };
    const ctx = {
        global: null,
        HEAL: "heal", RANGED_ATTACK: "ranged_attack", ATTACK: "attack", OK: 0,
        WarCache: { getMoveAbleCostMatrix: () => matrix },
        garrisonArmed: c => c.armed,
        garrisonRange: (a, b) => {
            const p = a && a.pos ? a.pos : a, q = b && b.pos ? b.pos : b;
            return Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y));
        },
    };
    ctx.global = ctx;
    vm.runInNewContext(`${fileContactSource}\nthis.fileToContact = garrisonFileToContact;`, ctx,
        { filename: "team_raL1.file-contact.vm.js" });
    const moves = [];
    const make = (name, x, y) => ({
        name, room: { name: "W31N51" }, fatigue: 0, spawning: false,
        pos: { x, y, roomName: "W31N51" },
        getActiveBodyparts: type => type === "heal" ? 0 : 0,
        moveTo(target, options) {
            options.costCallback && options.costCallback("W31N51");
            moves.push([name, target.x, target.y, options.range]);
            return 0;
        },
    });
    const crew = [make("a", 47, 20), make("b", 48, 20), make("c", 47, 21), make("d", 47, 15)];
    const healer = { name: "transfuser", armed: false, pos: { x: 38, y: 34, roomName: "W31N51" },
        getActiveBodyparts: type => type === "heal" ? 35 : 0 };
    const covered = { name: "covered", armed: false, pos: { x: 37, y: 33, roomName: "W31N51" },
        getActiveBodyparts: () => 0 };
    const target = { name: "isolated", armed: false, pos: { x: 46, y: 29, roomName: "W31N51" },
        getActiveBodyparts: () => 0 };
    const hydra = { name: "hydralisk", armed: true, pos: { x: 40, y: 30, roomName: "W31N51" },
        getActiveBodyparts: type => type === "ranged_attack" ? 17 : 0 };
    const hostiles = [healer, covered, target, hydra];

    assert.equal(ctx.fileToContact(crew[2], crew, hostiles), true, "the closest member leads to the target");
    assert.deepEqual(moves[0], ["c", 46, 29, 3], "the leader stops at ranged distance from the exposed target");
    assert.equal(ctx.fileToContact(crew[3], crew, hostiles), true, "a detached follower also moves");
    assert.deepEqual(moves[1], ["d", 48, 20, 1], "a detached follower re-attaches to the member ahead");
    assert.ok(blocked.some(([x, y, value]) => value === 255 && x >= 37 && x <= 43 && y >= 27 && y <= 33),
        "tiles inside the armed hostile's range are impassable for the file");
    assert.ok(!blocked.some(([x, y]) => x === 47 && y === 21),
        "the creep's own tile stays walkable so it can step out");
}

// ── ⑦ A landed member must clear the entry tile for the rest of its wave ───
{
    const defendSource = extractMethod(source, "defend(creep,task) {");
    const moves = [];
    const room = { name: "W31N51" };
    const landed = {
        name: "landed", room, spawning: false, hits: 5000, hitsMax: 5000,
        pos: { x: 49, y: 18, roomName: "W31N51", isBorder: () => true },
        moveTo(target, options) { moves.push([target.x, target.y, options.range]); return 0; },
    };
    const outside = { name: "outside", room: { name: "W30N51" }, spawning: false };
    const ctx = {
        Game: { shard: { name: "shard2" } },
        RoomPosition: function (x, y, roomName) { this.x = x; this.y = y; this.roomName = roomName; },
        GARRISON_OFFSETS: [[0, 0], [0, 1], [1, 0], [1, 1]],
        garrisonKeeperConfig: () => undefined,
        garrisonKeeperWave: () => false,
        garrisonSoloCombat: () => false,
        garrisonKiteStep: () => false,
        console: { log() {} },
    };
    ctx.global = ctx;
    vm.runInNewContext(extractFunction(source, "gateColumn") + "\nvar pro = {" + defendSource + "};", ctx,
        { filename: "team_raL1.defend-door.vm.js" });
    ctx.pro.units = () => [landed, outside];
    ctx.pro.spec = creep => ({ wave: 84797490, taskName: "crossShardGarrison", slot: 3 });
    ctx.pro.config = () => ({ anchor: { x: 41, y: 35 } });
    ctx.pro.combatFrame = () => null;
    ctx.pro.defend(landed, { roomName: "W31N51", targetShard: "shard2", originShard: "shard3", wave: 84797490, slot: 3 });
    assert.deepEqual(moves, [[48, 19, 0]],
        "the landed member steps off the entry tile onto its own slot instead of blocking the door");

    moves.length = 0;
    ctx.pro.units = () => [landed];
    ctx.pro.defend(landed, { roomName: "W31N51", targetShard: "shard2", originShard: "shard3", wave: 84797490, slot: 3 });
    assert.deepEqual(moves, [], "a fully landed wave is not pushed off its tile");
}

// ── ⑧ Door camp: edge tiles nearest the enemy, one seat per member ──────────
{
    const ctx = {
        RoomPosition: function (x, y, roomName) { this.x = x; this.y = y; this.roomName = roomName; },
        TERRAIN_MASK_WALL: 1,
        garrisonHostiles: () => [{ pos: { x: 46, y: 20, roomName: "W31N51" } }],
    };
    ctx.global = ctx;
    vm.runInNewContext(`${doorGoalsSource}\nthis.doorGoals = garrisonDoorGoals;`, ctx,
        { filename: "team_raL1.door-goals.vm.js" });
    const crew = [{ pos: { x: 40, y: 30 } }, { pos: { x: 41, y: 30 } }];
    const terrain = { get: () => 0 };
    const goals = ctx.doorGoals({ name: "W31N51" }, crew, new Set(), terrain);
    assert.equal(goals.length, 2, "one door seat per member");
    assert.ok(goals.every(g => g.range === 0), "a door seat is an exact tile, not a range");
    assert.ok(goals.every(g => g.pos.x === 49 || g.pos.x === 0 || g.pos.y === 49 || g.pos.y === 0),
        "every seat is on the room edge");
    assert.ok(goals[0].pos.x === 49 && goals[0].pos.y === 20,
        "the seat nearest the enemy is chosen first");
    assert.notEqual(goals[0].pos.y, goals[1].pos.y, "two members never share a tile");

    const walled = { get: (x, y) => (x === 49 && y === 20 ? 1 : 0) };
    const blocked = ctx.doorGoals({ name: "W31N51" }, crew, new Set(), walled);
    assert.notEqual(blocked[0].pos.y, 20, "a walled edge tile is skipped");
}

// ── ⑨ Kite away from melee before it reaches the squad ─────────────────────
{
    const moves = [];
    const matrix = { id: "matrix" };
    const ctx = {
        global: null, OK: 0, RANGED_ATTACK: "ranged_attack", ATTACK: "attack",
        WarCache: { getMoveAbleCostMatrix: () => matrix },
        PathFinder: {
            search(from, goals, options) {
                assert.ok(options.flee, "kiting searches with flee");
                return { path: [{ x: from.x - 1, y: from.y }] };
            },
        },
        garrisonArmed: c => c.armed,
        garrisonRange: (a, b) => {
            const p = a && a.pos ? a.pos : a, q = b && b.pos ? b.pos : b;
            return Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y));
        },
    };
    ctx.global = ctx;
    vm.runInNewContext(`${kiteSource}\nthis.kite = garrisonKiteStep;`, ctx,
        { filename: "team_raL1.kite.vm.js" });
    const creep = {
        room: { name: "W31N51" }, fatigue: 0,
        pos: { x: 20, y: 20, roomName: "W31N51", getDirectionTo: () => 7 },
        move(direction) { moves.push(direction); return 0; },
    };
    const melee = { name: "zergling", armed: true, pos: { x: 21, y: 20, roomName: "W31N51" },
        getActiveBodyparts: type => type === "attack" ? 35 : 0 };
    const rangedFar = { name: "hydralisk", armed: true, pos: { x: 40, y: 40, roomName: "W31N51" },
        getActiveBodyparts: type => type === "ranged_attack" ? 17 : 0 };

    assert.equal(ctx.kite(creep, [rangedFar]), false, "a distant ranged hostile does not trigger a retreat");
    assert.deepEqual(moves, []);
    assert.equal(ctx.kite(creep, [melee]), true, "a melee hostile in reach triggers a retreat");
    assert.deepEqual(moves, [7], "the creep steps away from the threat");
    assert.equal(ctx.kite(creep, []), false, "an empty room never retreats");
}

// ── ⑩ Door seat: remembered after the last hostile dies ─────────────────────
{
    const ctx = {
        RoomPosition: function (x, y, roomName) { this.x = x; this.y = y; this.roomName = roomName; },
        TERRAIN_MASK_WALL: 1,
        Memory: { rooms: {} },
        Game: { time: 500 },
        garrisonHostiles: () => ctx.hostiles,
        garrisonArmed: c => c.armed,
        garrisonRange: (a, b) => {
            const p = a && a.pos ? a.pos : a, q = b && b.pos ? b.pos : b;
            return Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y));
        },
    };
    ctx.global = ctx;
    ctx.hostiles = [];
    vm.runInNewContext(`${doorGoalsSource}\n${seatSource}\nthis.seat = garrisonDoorSeat;`, ctx,
        { filename: "team_raL1.door-seat.vm.js" });
    const room = { name: "W31N51" };
    const creep = { pos: { x: 40, y: 30, roomName: "W31N51" } };
    const terrain = { get: () => 0 };

    assert.equal(ctx.seat(room, creep, [], new Set(), terrain), null,
        "no hostiles and no remembered seat means no seat yet");

    ctx.hostiles = [{ name: "zergling", armed: true, pos: { x: 46, y: 20, roomName: "W31N51" },
        getActiveBodyparts: () => 0 }];
    const first = ctx.seat(room, creep, ctx.hostiles, new Set(), terrain);
    assert.ok(first, "a hostile in the room picks a seat");
    assert.equal(first.x, 48, "the seat covers the hostile entrance from inside");
    const second = ctx.seat(room, creep, [{ name: "other", armed: true, pos: { x: 10, y: 40, roomName: "W31N51" },
        getActiveBodyparts: () => 0 }], new Set(), terrain);
    assert.ok(second && second.x === first.x && second.y === first.y,
        "a held seat is not re-picked just because another hostile appeared");

    ctx.hostiles = [];
    const remembered = ctx.seat(room, creep, [], new Set(), terrain);
    assert.ok(remembered && remembered.x === first.x && remembered.y === first.y,
        "the seat is remembered after the room is cleared");

    const blocked = ctx.seat(room, creep, [], new Set([first.x * 50 + first.y]), terrain);
    assert.equal(blocked, null, "a seat that became blocked is dropped");

    const walled = { get: (x, y) => ((x === 48 && y === 20) || (x === 49 && y === 20) ? 1 : 0) };
    ctx.Memory.rooms.W31N51 = {};
    const unreachable = ctx.seat(room, creep, ctx.hostiles, new Set(), walled);
    assert.ok(!unreachable || unreachable.y !== 20, "a seat walled off from the room is skipped");

    ctx.Memory.rooms.W31N51 = {};
    const fallback = ctx.seat(room, creep, [], new Set(), terrain, { x: 49, y: 18 });
    assert.ok(fallback && fallback.x === 48 && fallback.y === 18,
        "with no hostiles and no memory the configured entry gate is the seat");
    assert.equal(ctx.Memory.rooms.W31N51.garrisonDoorSeat.x, 48, "the fallback seat is remembered");
}

console.log("garrison-contact-advance.test.cjs: ok");
