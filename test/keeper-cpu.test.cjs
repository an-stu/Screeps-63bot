/**
 * Keeper hot path regression checks: do not repeatedly probe an empty room for
 * construction sites or look up links / occupancy while still en route, while
 * preserving harvest, overflow, withdrawal, and maintenance priorities.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const sourceCode = fs.readFileSync(path.join(__dirname, "..", "modules/station_sources.js"), "utf8");
if (!Array.prototype.head) {
    Object.defineProperty(Array.prototype, "head", {
        value: function () { return this.length ? this[0] : undefined; },
        enumerable: false, configurable: true, writable: true,
    });
}

function makeContext() {
    const objects = Object.create(null);
    const ctx = {
        OK: 0, ERR_NOT_IN_RANGE: -9, ERR_NO_PATH: -2, ERR_NO_BODYPART: -12,
        MOVE: "move", WORK: "work", CARRY: "carry", ATTACK: "attack", HEAL: "heal",
        TOUGH: "tough", RANGED_ATTACK: "ranged_attack", CLAIM: "claim",
        LOOK_CREEPS: "creeps", LOOK_POWER_CREEPS: "powerCreeps", LOOK_ENERGY: "energy",
        LOOK_TOMBSTONES: "tombstones", RESOURCE_ENERGY: "energy", RESOURCE_OPS: "ops",
        RESOURCE_POWER: "power", STRUCTURE_KEEPER_LAIR: "keeperLair",
        STRUCTURE_INVADER_CORE: "invaderCore", STRUCTURE_RAMPART: "rampart",
        STRUCTURE_CONTAINER: "container", STRUCTURE_EXTENSION: "extension",
        STRUCTURE_SPAWN: "spawn", STRUCTURE_TOWER: "tower", STRUCTURE_STORAGE: "storage",
        STRUCTURE_TERMINAL: "terminal", STRUCTURE_LINK: "link", STRUCTURE_LAB: "lab",
        STRUCTURE_FACTORY: "factory", STRUCTURE_EXTRACTOR: "extractor",
        STRUCTURE_POWER_BANK: "powerBank", STRUCTURE_POWER_SPAWN: "powerSpawn",
        FIND_HOSTILE_CREEPS: 101, FIND_MY_CREEPS: 102, FIND_HOSTILE_STRUCTURES: 103,
        FIND_SOURCES: 104, FIND_MY_STRUCTURES: 105, FIND_SOURCES_ACTIVE: 106,
        FIND_DROPPED_RESOURCES: 107, FIND_TOMBSTONES: 108, FIND_DEPOSITS: 109,
        FIND_STRUCTURES: 110, FIND_CONSTRUCTION_SITES: 111, FIND_MINERALS: 112,
        PWR_REGEN_SOURCE: 13,
        console: { log() {} }, isSaveCpu: false, MIN_CPU: false,
        Memory: { rooms: {} },
        Game: {
            time: 1000, cpu: { bucket: 10000 }, shard: { name: "shard3" }, creeps: {},
            getObjectById(id) { return objects[id] || null; },
            map: { getRoomLinearDistance: () => 1 },
        },
        Creep: function () {},
        RoomPosition: function (x, y, roomName) { this.x = x; this.y = y; this.roomName = roomName; },
        StationMineral: { stationName: "stationMineral" },
        StationHive: { trySpawn: () => undefined },
        UtilsTask: {
            task: (t, taskName) => ({ id: t && t.id, taskName }),
            taskData: taskName => ({ taskName }),
            taskOutView: (id, roomName, x, y, taskName) => ({ id, roomName, x, y, taskName }),
        },
        PathFinder: { search: () => ({ path: [] }) },
        _: { values: o => Object.keys(o || {}).map(k => o[k]), keys: o => Object.keys(o || {}) },
    };
    ctx.global = ctx;
    vm.runInNewContext(sourceCode, ctx, { filename: "station_sources.js" });
    return { ctx, objects };
}

function makePos(x, y, roomName = "W1N1", lookFor = () => []) {
    return {
        x, y, roomName,
        isEqualTo(other) { other = other.pos || other; return this.x === other.x && this.y === other.y && this.roomName === other.roomName; },
        isNearTo(other) {
            other = other.pos || other;
            return this.roomName === other.roomName
                && Math.max(Math.abs(this.x - other.x), Math.abs(this.y - other.y)) <= 1;
        },
        lookFor(type) { return lookFor(type); },
    };
}

function makeFixture({
    x = 10, y = 10, ttl = 90, freeCapacity = 0, energy = 100, sourceEnergy = 3000,
    bucket = 10000, containerEnergy = 0, containerHits = 1000, linkEnergy = 800,
    linkHits = 1000, link2Energy, containerOccupied = false, sites = [], sourceX = 11, sourceY = 10,
    containerCap = 2000, shard = "shard3", saveCpu = false, workParts = 2,
} = {}) {
    const { ctx, objects } = makeContext();
    ctx.Game.cpu.bucket = bucket;
    ctx.Game.shard.name = shard;
    ctx.isSaveCpu = saveCpu;
    let constructionSiteReads = 0;
    let containerLookCalls = 0;
    const room = {
        name: "W1N1",
        get constructionSite() { constructionSiteReads++; return sites; },
    };
    const creepActions = [];
    const lookFor = () => {
        containerLookCalls++;
        return containerOccupied ? [{}] : [];
    };
    const containerPos = makePos(10, 10, "W1N1", lookFor);
    const source = {
        id: "src", pos: makePos(sourceX, sourceY), energy: sourceEnergy, energyCapacity: 3000,
        ticksToRegeneration: 300,
    };
    const container = {
        id: "container", pos: containerPos, hits: containerHits, hitsMax: 1000,
        store: {
            energy: containerEnergy,
            getUsedCapacity(res) { return res === "energy" ? this.energy : 0; },
            getFreeCapacity(res) { return res === "energy" ? Math.max(0, containerCap - this.energy) : 0; },
        },
    };
    const link = {
        id: "link", hits: linkHits, hitsMax: 1000,
        store: { energy: linkEnergy, getUsedCapacity(res) { return res === "energy" ? this.energy : 0; } },
    };
    const link2 = {
        id: "link2", hits: 1000, hitsMax: 1000,
        store: { energy: link2Energy === undefined ? 0 : link2Energy, getUsedCapacity(res) { return res === "energy" ? this.energy : 0; } },
    };
    const site = sites[0];
    objects.src = source;
    objects.container = container;
    objects.link = link;
    objects.link2 = link2;
    if (site) objects[site.id] = site;
    let lookupCalls = [];
    const originalGet = ctx.Game.getObjectById;
    ctx.Game.getObjectById = id => { lookupCalls.push(id); return originalGet(id); };
    ctx.Memory.rooms.W1N1 = {
        stationSources: {
            src: { container: "container", link: "link", link2: link2Energy === undefined ? undefined : "link2" },
        },
    };

    const creep = {
        room, pos: makePos(x, y), ticksToLive: ttl, memory: {},
        store: {
            energy: 100 - freeCapacity,
            getFreeCapacity: () => freeCapacity,
        },
        headTask: () => ({ id: "src", roomName: "W1N1" }),
        moveTo(target, opts) { creepActions.push(["moveTo", target.id, opts.range]); },
        harvest(target) { creepActions.push(["harvest", target.id]); },
        build(target) { creepActions.push(["build", target.id]); },
        repair(target) { creepActions.push(["repair", target.id]); },
        transfer(target, resource) { creepActions.push(["transfer", target.id, resource]); },
        withdraw(target, resource) { creepActions.push(["withdraw", target.id, resource]); },
        pickup(target) { creepActions.push(["pickup", target.id]); },
        getPartCnt(type) { return type === "work" ? workParts : 1; },
    };
    // A creep on the container is the normal keeper working position.
    if (x === 10 && y === 10) container.pos.x = 10;
    return {
        ctx, creep, room, source, container, link, link2, site,
        creepActions, get constructionSiteReads() { return constructionSiteReads; },
        get containerLookCalls() { return containerLookCalls; }, get lookupCalls() { return lookupCalls; },
        setSites(next) { sites = next; if (next[0]) objects[next[0].id] = next[0]; },
        run() { ctx.Creep.prototype.harvestEnergyKeeper.call(creep); },
    };
}

// En route: keep issuing the movement intent and defer link lookups until the
// keeper reaches its work position. Occupancy checks remain immediate because
// they decide whether to target the container or fall back to the source.
{
    const f = makeFixture({ x: 2, y: 2, linkEnergy: 700, link2Energy: 100 });
    f.run();
    assert.deepEqual(f.creepActions, [["moveTo", "container", 0]], "keeper continues toward its container");
    assert.equal(f.containerLookCalls, 2, "container occupancy is still checked to preserve fallback behavior");
    assert.ok(!f.lookupCalls.includes("link") && !f.lookupCalls.includes("link2"),
        "link and link2 lookups are deferred until the keeper reaches its work position");

    f.creep.pos = makePos(9, 10);
    f.run();
    assert.equal(f.containerLookCalls, 4, "occupancy remains checked as the keeper arrives");
    assert.ok(f.creepActions.some(a => a[0] === "moveTo"), "movement intent remains active on the last step");
}

// An occupied container two tiles away must not delay harvesting when the
// keeper is already adjacent to the source; this was the old fallback's key edge.
{
    const f = makeFixture({ x: 8, y: 10, containerOccupied: true, sourceX: 9, sourceY: 10 });
    f.run();
    assert.equal(f.containerLookCalls, 1, "occupied container is detected immediately");
    assert.ok(f.creepActions.some(a => a[0] === "harvest" && a[1] === "src"),
        "source-adjacent keeper keeps harvesting instead of moving toward the occupied container");
    assert.ok(!f.creepActions.some(a => a[0] === "moveTo"),
        "occupied-container source fallback is preserved");
}

// Empty room scans are shared within a tick, but a construction site appearing
// on the next tick is immediately found and built (no Memory negative cache).
{
    const f = makeFixture({ sourceEnergy: 0 });
    const secondKeeper = { ...f.creep, memory: {}, ticksToLive: 99, pos: makePos(10, 10) };
    f.run();
    f.ctx.Creep.prototype.harvestEnergyKeeper.call(secondKeeper);
    assert.equal(f.constructionSiteReads, 1, "two keepers share one empty room lookup in a tick");

    f.ctx.Game.time++;
    const newSite = { id: "site-new", pos: makePos(11, 10) };
    f.setSites([newSite]);
    f.run();
    assert.equal(f.constructionSiteReads, 2, "negative cache expires at the next tick");
    assert.ok(f.creepActions.some(a => a[0] === "build" && a[1] === "site-new"),
        "newly observed site is not hidden by the prior empty result");
}

// Restrict alternating ticks to shard3's large keepers when their body
// can still keep up with the source.
{
    const normal = makeFixture({ ttl: 91 });
    normal.run();
    assert.equal(normal.creepActions.filter(a => a[0] === "harvest").length, 1,
        "normal bucket keeps per-tick harvesting cadence");

    const lowEven = makeFixture({ ttl: 90, bucket: 4000, saveCpu:true, workParts:26 });
    lowEven.run();
    assert.equal(lowEven.creepActions.filter(a => a[0] === "harvest").length, 1,
        "low bucket still harvests on even TTL ticks");

    const lowOdd = makeFixture({ ttl: 91, bucket: 4000, saveCpu:true, workParts:26 });
    lowOdd.run();
    assert.equal(lowOdd.creepActions.filter(a => a[0] === "harvest").length, 0,
        "low bucket skips odd TTL ticks");

    for (const opts of [{shard:"shard2",workParts:6},{shard:"shard3",workParts:6}]) {
        const small = makeFixture({ ttl:91, bucket:4000, saveCpu:true, ...opts });
        small.run();
        assert.equal(small.creepActions.filter(a => a[0] === "harvest").length, 1,
            "a 6-WORK keeper must not be throttled below the source's regeneration rate");
    }
}

// A full keeper still transfers to an available link and withdraws backlog
// from the container above one CARRY part's threshold.
{
    const f = makeFixture({ ttl: 90, freeCapacity: 0, containerEnergy: 100, linkEnergy: 700 });
    f.run();
    assert.ok(f.creepActions.some(a => a[0] === "transfer" && a[1] === "link"),
        "energy is handed to a non-full link when near full");
    assert.ok(f.creepActions.some(a => a[0] === "withdraw" && a[1] === "container"),
        "keeper withdraws container backlog above its carry threshold");

    const twinLink = makeFixture({ ttl: 90, freeCapacity: 0, containerEnergy: 100, linkEnergy: 800, link2Energy: 100 });
    twinLink.run();
    assert.ok(twinLink.creepActions.some(a => a[0] === "transfer" && a[1] === "link2"),
        "full primary link still redirects transfer to the less-full secondary link");
}

// Maintenance priority remains build > container repair > link repair when
// there is no harvestable source energy. (With source energy, harvest wins:
// repair/build would otherwise cancel the harvest intent.)
{
    const site = { id: "site-build", pos: makePos(11, 10) };
    const buildFirst = makeFixture({ sites: [site], containerHits: 500, linkHits: 500, sourceEnergy: 0 });
    buildFirst.run();
    assert.ok(buildFirst.creepActions.some(a => a[0] === "build" && a[1] === "site-build"),
        "nearby construction site keeps highest maintenance priority");
    assert.ok(!buildFirst.creepActions.some(a => a[0] === "repair"),
        "building suppresses lower-priority repairs");

    const containerFirst = makeFixture({ containerHits: 500, linkHits: 500, sourceEnergy: 0 });
    containerFirst.run();
    assert.ok(containerFirst.creepActions.some(a => a[0] === "repair" && a[1] === "container"),
        "damaged container is repaired before link");
    assert.ok(!containerFirst.creepActions.some(a => a[0] === "repair" && a[1] === "link"),
        "container repair suppresses lower-priority link repair");

    const linkFallback = makeFixture({ containerHits: 1000, linkHits: 500, sourceEnergy: 0 });
    linkFallback.run();
    assert.ok(linkFallback.creepActions.some(a => a[0] === "repair" && a[1] === "link"),
        "link repair remains fallback when container is healthy");
}

// Harvest wins over maintenance: a damaged container near a live source must
// not make repair cancel harvest (E41S29 regression).
{
    const f = makeFixture({ containerHits: 500, linkHits: 500, sourceEnergy: 2900 });
    f.run();
    assert.ok(f.creepActions.some(a => a[0] === "harvest"), "live source keeps harvest");
    assert.ok(!f.creepActions.some(a => a[0] === "repair" || a[0] === "build"),
        "repair/build must wait while the source is harvestable");
}

// Saturated sinks must not stall the source: engine harvest still deposits the
// yield and drops what exceeds the creep's store underfoot, so the keeper keeps
// harvesting; only the full link is skipped.
{
    const saturated = makeFixture({
        ttl: 90, freeCapacity: 0, containerEnergy: 2000, containerCap: 2000, linkEnergy: 800,
    });
    saturated.run();
    assert.ok(saturated.creepActions.some(a => a[0] === "harvest"),
        "full store/container/link still harvests; overflow drops underfoot");
    assert.ok(!saturated.creepActions.some(a => a[0] === "transfer"),
        "no transfer is attempted into a full source link");

    const containerRoom = makeFixture({
        ttl: 90, freeCapacity: 0, containerEnergy: 1500, containerCap: 2000, linkEnergy: 800,
    });
    containerRoom.run();
    assert.ok(containerRoom.creepActions.some(a => a[0] === "harvest"),
        "container headroom absorbs the spill, so harvesting continues");

    const linkRoom = makeFixture({
        ttl: 90, freeCapacity: 0, containerEnergy: 2000, containerCap: 2000, linkEnergy: 700,
    });
    linkRoom.run();
    assert.ok(linkRoom.creepActions.some(a => a[0] === "harvest"),
        "a non-full source link keeps harvesting alive even with a full container");

    const storeRoom = makeFixture({
        ttl: 90, freeCapacity: 50, containerEnergy: 2000, containerCap: 2000, linkEnergy: 800,
    });
    storeRoom.run();
    assert.ok(storeRoom.creepActions.some(a => a[0] === "harvest"),
        "the keeper's own free capacity is a valid sink: the gate must not fire early");
}

// E56S26: a pickup route must survive stepping away from the loading dock.
{
    const {ctx, objects} = makeContext();
    const S = ctx.StationSources;
    const name = "E56S26";
    const pos = (x,y) => ({...makePos(x,y,name), getRangeTo(p) {
        return Math.max(Math.abs(p.x-this.x), Math.abs(p.y-this.y));
    }});
    const lair = {id:"north", structureType:"keeperLair", pos:pos(33,10), ticksToSpawn:200};
    const tomb = {pos:pos(34,11), store:{energy:622}, ticksToDecay:100,
        creep:{name:"Keepernorth",owner:{username:"Source Keeper"}}};
    const drop = {pos:tomb.pos, resourceType:"energy", amount:1425};
    const stations = {a:{id:"a",container:"dock",pathTime:94},b:{id:"b",pathTime:133}};
    objects.dock = {pos:pos(39,13),store:{energy:1032}};
    const memory = ctx.Memory.rooms[name] = {outerLairCount:3, stationSources:stations};
    const sources = [{id:"b",pos:pos(4,38)},{id:"a",pos:pos(38,13)}];
    const hostiles = [];
    const allies = [];
    const drops = [drop,{pos:pos(7,6),resourceType:"energy",amount:2000}];
    const finds = {
        [ctx.FIND_SOURCES]:sources, [ctx.FIND_MY_CREEPS]:allies, [ctx.FIND_HOSTILE_CREEPS]:hostiles,
        [ctx.FIND_TOMBSTONES]:[tomb], [ctx.FIND_DROPPED_RESOURCES]:drops,
        [ctx.FIND_HOSTILE_STRUCTURES]:[lair,{...lair,id:"south",pos:pos(6,40)},{...lair,id:"mineral",pos:pos(7,6)}]
    };
    const room = {name,memory,find:k=>finds[k]};
    function carrier(n,id,x,y) {
        const task = {taskName:"harvestEnergyOuterCarry",roomName:name,id};
        const c = {name:n,room,pos:pos(x,y),ticksToLive:420,memory:{tasks:[task]},
            store:{energy:0,getFreeCapacity(){return 1650-this.energy;}},
            headTask:()=>task,storeEmpty(){return !this.store.energy;},getPartCnt:()=>0,
            mainRoom:()=>({storage:{id:"home"}}),addTask(ts){this.memory.tasks.push(...ts);}};
        allies.push(c);
        return c;
    }
    const wrong = carrier("wrong","b",34,12);
    const backup = carrier("backup","a",43,13);
    const c = carrier("chosen","a",38,12);
    const jobs = () => {delete room._keeperLoot; return S.keeperLootAssignments(room);};
    assert.equal(jobs().size,1);
    assert.equal(jobs().get(c.name),tomb);
    assert.equal(S.keeperLootAssignments(room),room._keeperLoot);
    objects.dock.store.energy=1500;
    assert.equal(jobs().size,0);
    c.pos=pos(35,12);
    assert.equal(jobs().get(c.name),tomb,"adjacent loot needs no detour even with a full dock");
    c.pos=pos(38,12);
    objects.dock.store.energy=0;
    tomb.ticksToDecay=2;
    assert.equal(jobs().get(c.name),drop,"do not chase a tomb that will expire before arrival");
    tomb.ticksToDecay=100;
    c.ticksToLive=145;
    assert.equal(jobs().get(backup.name),tomb);
    c.ticksToLive=420;
    lair.ticksToSpawn=5;
    assert.equal(jobs().size,0);
    lair.ticksToSpawn=200;
    hostiles.push({pos:pos(35,12),owner:{username:"Source Keeper"},getActiveBodyparts:()=>1});
    assert.equal(jobs().size,0);
    hostiles.pop();
    drops.push({pos:pos(7,39),resourceType:"energy",amount:990});
    assert.equal(jobs().get(wrong.name),drops[2],"south station owns its own lair");
    drops.pop();
    const actions=[];
    S.outerRetreatCheck=()=>false;
    S.outerRoadComplete=()=>true;
    c.moveTo = p => {
        assert.equal(p,tomb.pos);
        c.pos = pos(c.pos.x-1,12);
        actions.push("move");
        return ctx.OK;
    };
    c.withdraw = t => {
        assert.equal(t,tomb);
        c.store.energy+=t.store.energy; t.store.energy=0;
        actions.push("withdraw");
        return ctx.OK;
    };
    c.pickup = d => {
        assert.equal(d,drop);
        d.amount-=c.store.getFreeCapacity(); c.store.energy=1650;
        actions.push("pickup");
        return ctx.OK;
    };
    for (let tick=0;tick<6;tick++) {
        ctx.Game.time++;
        delete room._keeperLoot;
        ctx.Creep.prototype.harvestEnergyOuterCarry.call(c);
    }
    assert.deepEqual(actions,["move","move","move","withdraw","pickup"]);
    assert.equal(drop.amount,397);
    assert.equal(c.memory.tasks.at(-1).taskName,"harvestEnergyOuterCarryRoadBuilder");
    assert.equal(jobs().get(backup.name),drop,"another carrier can collect the remainder");
    assert.equal(jobs().has(wrong.name),false);
    // A loaded carrier with just enough time to get home must not wait for more.
    backup.store.energy=300;
    backup.ticksToLive=140;
    delete room._keeperLoot;
    ctx.Creep.prototype.harvestEnergyOuterCarry.call(backup);
    assert.equal(backup.memory.tasks.at(-1).taskName,"harvestEnergyOuterCarryRoadBuilder");
}

// Live t78870569: a loaded hauler crossed a pinned Keeper at range 4.
{
    const {ctx}=makeContext(), S=ctx.StationSources;
    const name="E56S26", room={name};
    ctx.Memory.rooms[name]={outerLairCount:4};
    const hunter={owner:{username:"Source Keeper"},pos:makePos(34,11,name),getActiveBodyparts:()=>1};
    const guard={memory:{role:"outerHarvestDefenser"},pos:{getRangeTo:()=>1}};
    S.defenseAllies=()=>[guard];
    let threat=true, steps=0;
    const pos=makePos(33,15,name);
    pos.findInRange=()=>threat?[hunter]:[];
    S.defenseStep=(c,p)=>{assert.ok(p.y>15);steps++;};
    const c={room,pos,store:{energy:500},memory:{role:"outerHarvestEnergyCarrier",tasks:[
        {taskName:"harvestEnergyOuterCarry"},{taskName:"fillRes"},
        {taskName:"harvestEnergyOuterCarryRoadBuilder",roadDir:1}]}};
    assert.equal(S.outerHostileSafetyFlee(c),true);
    assert.equal(steps,1);
    assert.equal(c.store.energy,500);
    assert.equal(c.memory.tasks.length,3);
    threat=false;
    assert.equal(S.outerHostileSafetyFlee(c),false);
    assert.equal(c.memory.keeperFleeing,undefined);
    threat=true;
    c.memory.tasks.length=1;
    assert.equal(S.outerHostileSafetyFlee(c),true);
    c.memory={role:"harvestEnergyKeeper",tasks:[{taskName:"harvestEnergyOuterKeeper"}]};
    assert.equal(S.outerHostileSafetyFlee(c),false);
}

console.log("keeper cpu checks passed");
