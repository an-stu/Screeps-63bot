/**
 * W31 garrison ingress fallback regression.
 *
 * A blocked preferred approach must lazily try its alternate goals, and the
 * resulting complete path must still pass through the legal-square and shared
 * direction guards. Repeated calls for one square/key in the same tick must
 * reuse the selected path instead of planning the fallback again.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "modules/team_raL1.js"), "utf8");

function extractFunction(text, name) {
    const match = text.match(new RegExp("\\nfunction " + name + "\\([\\s\\S]*?\\n\\}"));
    assert.ok(match, `${name} must remain an extractable top-level function`);
    return match[0].trim();
}

const navigateSource = extractFunction(source, "garrisonNavigateSquare");
const moveSource = extractFunction(source, "garrisonMoveSquare");
const ingressGoalsSource = extractFunction(source, "garrisonIngressGoals");

function position(x, y, roomName = "E1N1") {
    return {
        x, y, roomName,
        isEqualTo(other) {
            return this.x === other.x && this.y === other.y && this.roomName === other.roomName;
        },
        getDirectionTo(other) {
            const dx = Math.sign(other.x - this.x), dy = Math.sign(other.y - this.y);
            return ({ "0,-1": 1, "1,-1": 2, "1,0": 3, "1,1": 4,
                "0,1": 5, "-1,1": 6, "-1,0": 7, "-1,-1": 8 })[`${dx},${dy}`] || 0;
        },
    };
}

function goal(x, y) {
    return { pos: position(x, y), range: 0 };
}

// Pin the fallback goal generator's local filters too: keep legal same-room
// holding tiles, reject illegal tiles, and exclude a 2x2 square in ranged RA.
{
    const room = { name: "W31N51", hostiles: [] };
    const crew = [], closed = new Set(), terrain = { id: "ingress-terrain" };
    const ctx = {
        guardZone: () => require("./fortress-fixture.cjs").zone,
        RANGED_ATTACK: "ranged_attack",
        RoomPosition: function (x, y, roomName) { this.x = x; this.y = y; this.roomName = roomName; },
        garrisonHostiles: selectedRoom => selectedRoom.hostiles,
        garrisonArmed: hostile => hostile.armed,
        garrisonSquareLegal: (selectedRoom, x, y, selectedClosed, selectedTerrain) => {
            assert.equal(selectedRoom, room);
            assert.equal(selectedClosed, closed);
            assert.equal(selectedTerrain, terrain);
            return !(x === 41 && y === 35);
        },
    };
    const ra = {
        armed: true,
        pos: { x: 34, y: 31, roomName: room.name },
        getActiveBodyparts: type => type === ctx.RANGED_ATTACK ? 1 : 0,
    };
    room.hostiles.push(ra);
    vm.runInNewContext(`${ingressGoalsSource}\nthis.makeIngressGoals = garrisonIngressGoals;`, ctx,
        { filename: "team_raL1.garrison-ingress-goals.vm.js" });
    const goals = ctx.makeIngressGoals(room, crew, closed, terrain);
    const includes = (x, y) => goals.some(g => g.pos.x === x && g.pos.y === y);
    assert.ok(includes(40, 35), "a legal same-room square outside armed ranged coverage is retained");
    assert.ok(!includes(34, 31), "a candidate square covered by the hostile RA range is excluded");
    assert.ok(!includes(41, 35), "a candidate square rejected by garrisonSquareLegal is excluded");
}

function makeHarness(helper = navigateSource, searchResults = []) {
    const searches = [], moves = [], legalSquares = [], matrix = { id: "matrix" };
    const closed = new Set([777]);
    const terrain = { id: "terrain" };
    const room = { name: "E1N1" };
    const crew = [0, 1, 2, 3].map(i => ({
        name: `garrison${i}`,
        room,
        pos: position(10 + (i % 2), 10 + Math.floor(i / 2)),
        fatigue: 0,
        getActiveBodyparts: type => type === "move" ? 1 : 0,
    }));
    const ctx = {
        Game: {
            time: 12345,
            shard: { name: "shard3" },
            map: { getRoomTerrain: name => {
                assert.equal(name, room.name);
                return terrain;
            } },
        },
        MOVE: "move",
        PathFinder: {
            search(from, goals, options) {
                searches.push({ from, goals, options });
                if (options.roomCallback) options.roomCallback(room.name);
                return searchResults.shift() || { path: [], incomplete: true };
            },
        },
        WarCache: {
            getMoveAbleCostMatrix(name, selectedCrew) {
                assert.equal(name, room.name);
                assert.equal(selectedCrew, crew);
                return matrix;
            },
        },
        WarTeamCore: { action: {
            team4checkSquarePos: ({ _creeps }) => _creeps === crew,
            moveByDirection: ({ _creeps, _direction }) => {
                assert.equal(_creeps, crew);
                moves.push(_direction);
                return 0;
            },
        } },
        garrisonBlocks: (selectedRoom, selectedCrew) => {
            assert.equal(selectedRoom, room);
            assert.equal(selectedCrew, crew);
            return closed;
        },
        garrisonSquareLegal: (selectedRoom, x, y, selectedClosed, selectedTerrain) => {
            assert.equal(selectedRoom, room);
            assert.equal(selectedClosed, closed);
            assert.equal(selectedTerrain, terrain);
            legalSquares.push([x, y]);
            return x !== 44 && y !== 44;
        },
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
        ${helper}
        this.navigate = garrisonNavigateSquare;
    `, ctx, { filename: "team_raL1.garrison-ingress.vm.js" });
    return { ctx, room, crew, closed, terrain, searches, moves, legalSquares, matrix };
}

function assertFallbackRoute(helper = navigateSource) {
    const next = position(11, 10);
    const h = makeHarness(helper, [
        { path: [], incomplete: true },
        { path: [next], incomplete: false },
    ]);
    const preferred = [goal(30, 30)];
    const alternate = [goal(11, 10)];
    let fallbackCalls = 0;
    const fallback = (room, crew, closed, terrain) => {
        fallbackCalls++;
        assert.equal(room, h.room, "fallback receives the local room");
        assert.equal(crew, h.crew, "fallback receives the whole crew");
        assert.equal(closed, h.closed, "fallback receives the current closed-tile set");
        assert.equal(terrain, h.terrain, "fallback receives the current terrain");
        return alternate;
    };

    h.ctx.navigate(h.crew, h.crew[0].pos, preferred, "preferred-post", fallback);
    assert.equal(fallbackCalls, 1, "an incomplete preferred search asks for fallback goals once");
    assert.equal(h.searches.length, 2, "fallback goals are searched once after preferred path fails");
    assert.equal(h.searches[0].goals, preferred, "the preferred goals are attempted first");
    assert.equal(h.searches[1].goals, alternate, "the alternate goals are searched second");
    assert.deepEqual(h.moves, [3], "the completed fallback path issues one common eastward direction");
    assert.ok(h.legalSquares.some(([x, y]) => x === next.x && y === next.y),
        "the fallback next square is checked with the current legal-square predicate");

    // A repeated member/group callback in the same tick must reuse the chosen
    // route; no second fallback computation or PathFinder pair is allowed.
    h.ctx.navigate(h.crew, h.crew[0].pos, preferred, "preferred-post", fallback);
    assert.equal(fallbackCalls, 1, "a cached fallback is not recomputed for repeated members");
    assert.equal(h.searches.length, 2, "a cached fallback does not plan again in the same tick");
    assert.deepEqual(h.moves, [3], "the per-key movement guard avoids duplicate group movement");
    return h;
}

// ── ① Incomplete preferred path: lazy alternate is searched and moved ───────
assertFallbackRoute();

// ── ② No preferred goals: derive and search the alternate route directly ────
{
    const next = position(11, 10);
    const h = makeHarness(navigateSource, [{ path: [next], incomplete: false }]);
    const alternate = [goal(12, 10)];
    let calls = 0;
    h.ctx.navigate(h.crew, h.crew[0].pos, [], "no-preferred-post", (...args) => {
        calls++;
        assert.equal(args[0], h.room);
        assert.equal(args[1], h.crew);
        assert.equal(args[2], h.closed);
        assert.equal(args[3], h.terrain);
        return alternate;
    });
    assert.equal(calls, 1, "empty preferred goals invoke the lazy fallback once");
    assert.equal(h.searches.length, 1, "only the derived alternate goals need a search");
    assert.equal(h.searches[0].goals, alternate);
    assert.deepEqual(h.moves, [3], "a complete alternate route still moves the square");
}

// ── ③ Preferred success is lazy: it must not even inspect fallback goals ────
{
    const h = makeHarness(navigateSource, [{ path: [position(11, 10)], incomplete: false }]);
    let calls = 0;
    h.ctx.navigate(h.crew, h.crew[0].pos, [goal(20, 20)], "preferred-success", () => {
        calls++;
        throw new Error("fallback must stay lazy when the preferred path succeeds");
    });
    assert.equal(calls, 0, "preferred success never queries fallback goals");
    assert.equal(h.searches.length, 1, "preferred success performs only its normal search");
    assert.deepEqual(h.moves, [3]);
}

// ── ④ Ordinary routes without an alternate retain old no-path behavior ─────
{
    const h = makeHarness(navigateSource, [{ path: [], incomplete: true }]);
    h.ctx.navigate(h.crew, h.crew[0].pos, [goal(30, 30)], "ordinary-route");
    assert.equal(h.searches.length, 1, "ordinary routes do not start a fallback search");
    assert.deepEqual(h.moves, [], "an incomplete ordinary route does not invent a move");
}

// ── ⑤ Negative control: the pre-fallback helper must fail this regression ───
const legacyNavigateSource = `function garrisonNavigateSquare(crew, pivot, goals, key) {
    if(!goals.length||crew.some(c=>c.fatigue))return;
    const {room}=crew[0], goalKey=goals.map(g=>g.pos.x+":"+g.pos.y+":"+g.range).join(";");
    const terrain=Game.map.getRoomTerrain(room.name),closed=garrisonBlocks(room,crew);
    const inside=room.name==="W31N51"&&Game.shard.name==="shard2"&&crew.every(c=>guardInterior(room,c.pos));
    if(inside)key+=":interior";
    let data=garrisonTravelPaths[key];
    if(data?.goalKey===goalKey&&data.path[0]?.isEqualTo(pivot))data.path.shift();
    let next=data?.goalKey===goalKey&&data.path[0];
    if(!next||garrisonRange(next,pivot)!==1||!garrisonSquareLegal(room,next.x,next.y,closed,terrain)){
        if(!global.WarCache)return;
        const result=PathFinder.search(pivot,goals,{maxRooms:1,maxOps:2400,
            roomCallback:name=>{
                if(name!==room.name)return false;
                const matrix=WarCache.getMoveAbleCostMatrix(name,crew,1000,undefined,0,true,true,false,5);
                return inside?guardInteriorPath(room,matrix,true):matrix;
            }});
        if(result.incomplete)return;
        garrisonTravelPaths[key]={goalKey,path:result.path,tick:Game.time};
        next=result.path[0];
    }
    if(garrisonTravelPaths[key])garrisonTravelPaths[key].tick=Game.time;
    if(next&&garrisonSquareLegal(room,next.x,next.y,closed,terrain))
        garrisonMoveSquare(crew,pivot.getDirectionTo(next),key);
}`;

assert.throws(() => assertFallbackRoute(legacyNavigateSource),
    error => error instanceof assert.AssertionError && /fallback/.test(error.message),
    "reverting garrisonNavigateSquare to its pre-fallback implementation must fail");

console.log("w31-garrison-ingress.test.cjs: ok");
