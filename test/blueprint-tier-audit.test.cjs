// Regression: a blueprint tier marked "complete" must be re-audited periodically.
//
// Field evidence (shard2 W31N51, 2026-12-06): a nuke destroyed 6 in-tier
// extensions and 1 link. tryBuildOnRclChange deleted nextTick when the tier was
// complete, so it never looked again, and shard2 runs with autoPlanner disabled
// (only blueprint roads have their own maintenance). The room sat at 0
// construction sites forever.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "modules", "manager_autoPlanner.js"), "utf8");

// utils.js installs this Array helper in the game runtime; the stubbed decoder
// below returns host-realm arrays, so define it here too.
Array.prototype.take = function (n) { return this.slice(0, n); };
Array.prototype.head = function () { return this[0]; };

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

function extractConst(text, name) {
    const match = text.match(new RegExp("^const " + name + " = [^;]+;", "m"));
    assert.ok(match, "missing const " + name);
    return match[0];
}

const CHARS = "abcdefghijklmnopqrstuvwxyABCDEFGHIJKLMNOPQRSTUVWXY";
const enc = positions => positions.map(([x, y]) => CHARS[x] + CHARS[y]).join("");

function makeHarness(text, {structMap, built = {}, sites = [], level = 7, memory = {}}) {
    const siteList = sites.map(s => ({...s}));
    const structureAt = (type, x, y) => (built[type] || []).some(p => p.x === x && p.y === y);
    const structures = [];
    for (const [type, positions] of Object.entries(built)) {
        for (const p of positions) structures.push({structureType: type, my: true, pos: {x: p.x, y: p.y}});
    }
    const created = [];
    const room = {
        name: "W31N51",
        my: true,
        level,
        memory: {structMap, ...memory},
        constructionSite: siteList,
        hashCode: () => 12345,
        find(type) {
            if (type === 1) return structures.filter(s => s.structureType === "spawn");
            if (type === 2) return siteList;
            return [];
        },
        lookForAt(type, x, y) {
            if (type === "structures") return structures.filter(s => s.pos.x === x && s.pos.y === y);
            if (type === "sites") return siteList.filter(s => s.pos.x === x && s.pos.y === y);
            return [];
        },
        createConstructionSite(x, y, structureType) {
            created.push(structureType + ":" + x + ":" + y);
            siteList.push({my: true, structureType, pos: {x, y, roomName: "W31N51"}});
            return 0;
        },
    };
    for (const [type, positions] of Object.entries(built)) room[type] = positions.map(p => ({structureType: type, pos: p}));

    class RoomPosition {
        constructor(x, y, roomName) { this.x = x; this.y = y; this.roomName = roomName; }
        lookFor(type) { return room.lookForAt(type, this.x, this.y); }
        createConstructionSite(structureType) { return room.createConstructionSite(this.x, this.y, structureType); }
    }

    const context = {
        MIN_CPU: false,
        STRUCTURE_ROAD: "road",
        STRUCTURE_CONTAINER: "container",
        LOOK_STRUCTURES: "structures",
        LOOK_CONSTRUCTION_SITES: "sites",
        FIND_MY_SPAWNS: 1,
        FIND_MY_CONSTRUCTION_SITES: 2,
        OK: 0,
        RoomPosition,
        CONTROLLER_STRUCTURES: {
            spawn: {7: 2}, extension: {7: 2}, tower: {7: 3}, storage: {7: 1}, container: {7: 5},
            link: {7: 1}, terminal: {7: 1}, extractor: {7: 1}, lab: {7: 6}, factory: {7: 1},
            observer: {7: 0}, powerSpawn: {7: 0}, nuker: {7: 0},
        },
        Utils: {
            decodePosArray: s => {
                const out = [];
                for (let i = 0; i + 1 < s.length; i += 2) {
                    out.push({x: CHARS.indexOf(s[i]), y: CHARS.indexOf(s[i + 1])});
                }
                return out;
            },
            decodeLayoutPositions: s => {
                const out = [];
                for (let i = 0; i + 1 < s.length; i += 2) {
                    out.push({x: CHARS.indexOf(s[i]), y: CHARS.indexOf(s[i + 1])});
                }
                return out;
            },
        },
        Game: {time: 1000, cpu: {bucket: 5000}, rooms: {W31N51: room}, constructionSites: {}},
        console: {log() {}},
    };
    context.global = context;
    const methods = [
        "blueprintTierHasGap(room) {",
        "tryBuildOnRclChange(room) {",
        "tryCurrentBlueprintTier(room) {",
        "tryCreateStructs(room,structMap,struct,structCnt=2500){",
        "tryCreateCons(pos,struct){",
    ].map(header => extractMethod(text, header));
    const constSrc = extractConst(text, "BLUEPRINT_TIER_AUDIT_INTERVAL");
    vm.runInNewContext(constSrc + "\nvar pro = {"
        + methods.join(",\n") + ",\n"
        + "roadWorkTiles() { return new Set(); },\n"
        + "tryCreateRoads() {},\n"
        + "ensureSourceContainers() {}\n"
        + "};", context, {filename: "blueprint-tier-audit.vm.js"});
    return {pro: context.pro, room, created, context, structureAt};
}

const EXT = [[10, 10], [11, 10], [12, 10]];
const structMap = {extension: enc(EXT), link: enc([[20, 20]])};

// ① Tier previously complete + a destroyed in-tier extension: the audit must
// queue a site for exactly the missing in-tier position.
{
    const h = makeHarness(source, {
        structMap,
        built: {spawn: [{x: 5, y: 5}], extension: [{x: 10, y: 10}], link: [{x: 20, y: 20}]},
        memory: {blueprintTierBuild: {rcl: 7, state: "complete"}},
    });
    assert.equal(h.pro.blueprintTierHasGap(h.room), true, "a destroyed in-tier extension is a gap");
    h.pro.tryBuildOnRclChange(h.room);
    assert.deepEqual(h.created, ["extension:11:10"],
        "the audit must re-queue the destroyed in-tier extension");
    assert.ok(h.room.memory.nextBlueprintTierAudit > 1000, "the next audit is scheduled");
}

// ② Complete tier with nothing missing: the audit must stay free (no sites, no
// re-roll), but still schedule the next audit.
{
    const h = makeHarness(source, {
        structMap,
        built: {spawn: [{x: 5, y: 5}], extension: [{x: 10, y: 10}, {x: 11, y: 10}], link: [{x: 20, y: 20}]},
        memory: {blueprintTierBuild: {rcl: 7, state: "complete"}},
    });
    assert.equal(h.pro.blueprintTierHasGap(h.room), false);
    h.pro.tryBuildOnRclChange(h.room);
    assert.deepEqual(h.created, [], "a complete tier must not queue anything");
    assert.equal(h.room.memory.blueprintTierBuild.nextTick, undefined);
    assert.ok(h.room.memory.nextBlueprintTierAudit > 1000);
}

// ③ Out-of-tier positions are not a gap, and a queued site already counts.
{
    const h = makeHarness(source, {
        structMap,
        built: {spawn: [{x: 5, y: 5}], extension: [{x: 10, y: 10}], link: [{x: 20, y: 20}]},
        sites: [{structureType: "extension", pos: {x: 11, y: 10}}],
    });
    assert.equal(h.pro.blueprintTierHasGap(h.room), false,
        "an already queued site closes the gap; the third position is out of tier");
}

// ④ autoBuildLabs === false keeps labs out of the gap check.
{
    const h = makeHarness(source, {
        structMap: {lab: enc([[30, 30]])},
        built: {},
        memory: {autoBuildLabs: false},
    });
    assert.equal(h.pro.blueprintTierHasGap(h.room), false);
    const h2 = makeHarness(source, {structMap: {lab: enc([[30, 30]])}, built: {}});
    assert.equal(h2.pro.blueprintTierHasGap(h2.room), true);
}

// ⑤ The audit is rate limited: before the scheduled tick nothing happens.
{
    const h = makeHarness(source, {
        structMap,
        built: {spawn: [{x: 5, y: 5}], extension: [{x: 10, y: 10}], link: [{x: 20, y: 20}]},
        memory: {blueprintTierBuild: {rcl: 7, state: "complete"}, nextBlueprintTierAudit: 5000},
    });
    h.pro.tryBuildOnRclChange(h.room);
    assert.deepEqual(h.created, [], "no per-tick work before the audit tick");
    h.context.Game.time = 6000;
    h.pro.tryBuildOnRclChange(h.room);
    assert.deepEqual(h.created, ["extension:11:10"], "the audit fires once its tick is reached");
}

// Negative control: the old early-return on a complete tier must reproduce the
// permanent "0 construction sites" state.
{
    const old = source.replace("            if (!pro.blueprintTierHasGap(room)) return;\n", "")
        .replace("            if (Game.time < (room.memory.nextBlueprintTierAudit || 0)) return;\n", "")
        .replace(/^[ \t]*room\.memory\.nextBlueprintTierAudit = Game\.time\r?\n[ \t]*\+ BLUEPRINT_TIER_AUDIT_INTERVAL \+ \(Math\.abs\(room\.hashCode\(\)\) % 300\);\r?\n/m, "")
        .replace("        if (check.nextTick == null) {", "        if (check.nextTick == null) return;\n        if (false) {");
    assert.ok(old.includes("if (check.nextTick == null) return;"), "negative control must patch the audit branch");
    const h = makeHarness(old, {
        structMap,
        built: {spawn: [{x: 5, y: 5}], extension: [{x: 10, y: 10}], link: [{x: 20, y: 20}]},
        memory: {blueprintTierBuild: {rcl: 7, state: "complete"}},
    });
    h.pro.tryBuildOnRclChange(h.room);
    assert.deepEqual(h.created, [], "old behaviour never re-audits a complete tier");
}

console.log("blueprint-tier-audit.test.cjs: ok");

// War losses can leave dozens of extension sites and no place in the room quota.
for (const [shard,used,expected] of [["shard2",69,["tower:43:33","terminal:39:38","storage:38:37"]],
    ["shard2",99,["tower:43:33"]],["shard2",100,[]],["shard3",69,["tower:43:33","terminal:39:38","storage:38:37"]]]) {
    const h=makeHarness(source,{structMap:{storage:enc([[38,37]]),terminal:enc([[39,38]]),
        tower:enc([[43,33],[45,35]]),spawn:enc([[37,35],[41,35]])},
        built:{spawn:[{x:37,y:35}]},
        sites:[{structureType:"spawn",pos:{x:41,y:35}},...Array.from({length:48},(_,i)=>
            ({structureType:"extension",pos:{x:i,y:11}}))]});
    h.context.Game.shard={name:shard};
    if(shard==="shard3") h.context.Game.rooms[h.room.name="E19S22"]=h.room;
    h.context.Game._blueprintTierSiteCount=used;
    const result=h.pro.tryCurrentBlueprintTier(h.room);
    assert.deepEqual(h.created,expected);
    assert.equal(result.state,"queued");
    assert.equal(h.context.Game._blueprintTierSiteCount,used+expected.length);
    assert.equal(h.room._recoveryPlacement,undefined);
}

// A new room may inherit dozens of road intents from its first tier.
for(const [used,expected] of [[96,3],[99,1],[100,0]]) {
    const h=makeHarness(source,{level:2,structMap:{extension:enc([[1,1],[2,1],[3,1],[4,1],[5,1]])},
        built:{spawn:[{x:6,y:21}]},sites:Array.from({length:48},(_,i)=>({structureType:"road",pos:{x:i,y:20}}))});
    h.context.CONTROLLER_STRUCTURES.extension[2]=5;
    h.context.Game._blueprintTierSiteCount=used;
    h.pro.tryCurrentBlueprintTier(h.room);
    assert.equal(h.created.length,expected);
    assert.ok(h.created.every(name=>name.startsWith("extension:")));
    assert.equal(h.context.Game._blueprintTierSiteCount,used+expected);
    assert.equal(h.room._recoveryPlacement,undefined);
}

{
    const h=makeHarness(source,{structMap:{tower:enc([[43,33]]),spawn:enc([[36,33],[41,35]])},
        sites:[{structureType:"spawn",pos:{x:36,y:33}},{structureType:"spawn",pos:{x:41,y:35}},
            ...Array.from({length:24},(_,x)=>({structureType:"extension",pos:{x,y:11}}))]});
    h.context.Game._blueprintTierSiteCount=99;
    h.pro.tryCurrentBlueprintTier(h.room);
    assert.deepEqual(h.created,["tower:43:33"],"a lost tower site can be replaced before the first spawn completes");
}

{
    const h=makeHarness(source,{structMap:{tower:enc([[43,33],[45,35],[45,39]]),
        spawn:enc([[34,34],[42,37]]),terminal:enc([[39,38]])},
        built:{tower:[{x:43,y:33}]},sites:Array.from({length:12},(_,x)=>({structureType:'road',pos:{x,y:11}}))});
    h.room.memory.disableTowerRepair=true;
    h.context.StationWork={inNukeBlast:(_,p)=>Math.max(Math.abs(p.x-39),Math.abs(p.y-37))<=2};
    h.pro.tryCurrentBlueprintTier(h.room);
    assert.deepEqual(h.created,['tower:45:35','tower:45:39','spawn:34:34']);
    h.room._recoveryPlacement=true;
    h.pro.tryCreateStructs(h.room,h.room.memory.structMap,'terminal');
    assert.ok(!h.created.some(x=>x.startsWith('terminal:')));
}
