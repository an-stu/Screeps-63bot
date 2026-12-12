// 塔的射程是**整房**：TOWER_FALLOFF_RANGE=20 只是伤害衰减封顶，
// 超过 20 格仍然能攻击，伤害固定最低 150/座（引擎 tower_power 把距离 clamp 到 20）。
//
// 现场（2026-12-09 shard2/E56S29）：Invader 在 (37,37)，三座塔在 (10~12,4~18)，
// 距离 25~33 格。旧 getDamageTo 对 >20 格返回 0 ⇒ towerDmgOn=0 ⇒ canBreak 恒假
// ⇒ 塔不选目标、一直不开火。本测试钉住「远距离也必须开火」。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../modules/station_tower.js"), "utf8");

for (const [name, fn] of Object.entries({
    head: function () { return this.length ? this[0] : undefined; },
    minBy: function (f) {
        let best, bestV;
        this.forEach(x => { const v = f(x); if (best === undefined || v < bestV) { best = x; bestV = v; } });
        return best;
    },
})) {
    if (!Array.prototype[name]) {
        Object.defineProperty(Array.prototype, name, {value: fn, enumerable: false, configurable: true, writable: true});
    }
}

function load() {
    const events = [];
    const ctx = {
        console,
        Creep: function () {},
        StructureTower: function () {},
        Game: {time: 100000, shard: {name: "shard2"}, getObjectById: () => null, _injuredRoomTick: {}},
        Memory: {rooms: {E56S29: {}}},
        FIND_MY_CREEPS: "FIND_MY_CREEPS", FIND_MY_POWER_CREEPS: "FIND_MY_POWER_CREEPS",
        LOOK_STRUCTURES: "structures", LOOK_CONSTRUCTION_SITES: "constructionSite",
        STRUCTURE_WALL: "constructedWall", STRUCTURE_RAMPART: "rampart", STRUCTURE_ROAD: "road",
        RESOURCE_ENERGY: "energy", HEAL: "heal",
        BOOSTS: {tough: {XGHO2: {damage: 0.3}}},
        isCpuFeatureEnabled: () => false,
        StationDefense: {checkSafeMode: () => {}},
        Utils: {decodePosArray: () => [], randomGet: a => a[0]},
        PWR_OPERATE_TOWER: 3, PWR_DISRUPT_TOWER: 10,
        POWER_INFO: {3:{effect:[1.1,1.2]},10:{effect:[0.9,0.8]}},
    };
    ctx.global = ctx;
    vm.runInNewContext(`
Array.prototype.head = function () { return this.length ? this[0] : undefined; };
Array.prototype.minBy = function (fn) {
    let best, bestV;
    this.forEach(x => { let v = fn(x); if (best === undefined || v < bestV) { best = x; bestV = v; } });
    return best;
};
`, ctx);
    vm.runInNewContext("(()=>{" + fs.readFileSync(path.join(__dirname, "../modules/war_damageCal.js"), "utf8") + "})();", ctx);
    vm.runInNewContext(source, ctx, {filename: "station_tower.js"});
    ctx.events = events;
    return ctx;
}

// ① getDamageTo：>20 格必须返回 150，而不是 0
{
    const ctx = load();
    const tower = Object.create(ctx.StructureTower.prototype);
    tower.pos = {getRangeTo: target => target.range};
    for (const [range, want] of [[5, 600], [10, 450], [20, 150], [25, 150], [33, 150]]) {
        assert.equal(tower.getDamageTo({range}), want, `距离 ${range} 的塔伤应为 ${want}`);
    }
    tower.effects = [{effect:3,level:2,ticksRemaining:1},{power:10,level:1,ticksRemaining:10}];
    assert.equal(tower.getDamageTo({range:6}),615, "combine active effects and floor each shot");
    tower.effects[0].ticksRemaining = 0;
    assert.equal(tower.getDamageTo({range:5}),540);
    assert.ok(!/if \(range > 20\) return 0/.test(source), "不得再把 >20 格当成 0 伤害");
}

// ② 集成：远距离 Invader（25 格）必须被塔选中并开火
{
    const ctx = load();
    const tower = {
        id: "t1", _used: false, store: {energy: 660},
        pos: {x: 12, y: 16, getRangeTo: () => 25},
        getDamageTo: ctx.StructureTower.prototype.getDamageTo,
        attack: target => { ctx.events.push(["attack", target.id]); return 0; },
        heal: () => { ctx.events.push(["heal"]); },
        repair: () => { ctx.events.push(["repair"]); },
    };
    const invader = {
        id: "invader-far", hits: 5000, hitsMax: 5000, body: [],
        owner: {username: "Invader"}, pos: {x: 37, y: 37},
        getActiveBodyparts: () => 0,
        possibleHealDamage: () => 0,
        possibleDamage: () => 90,
    };
    const room = {
        name: "E56S29", memory: {}, tower: [tower],
        getHostileCreeps: () => [invader],
        getStructures: () => [],
        hashCode: () => 1,
        find: () => [],
        controller: {safeMode: 0},
    };
    ctx.StationTower.update(room);
    ctx.StationTower.exec(room);
    assert.ok(ctx.events.some(e => e[0] === "attack" && e[1] === "invader-far"),
        "25 格外的 Invader 也必须被塔攻击（旧代码在这里 0 开火）");
}

console.log("tower room-wide range checks passed");
