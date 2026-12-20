// 塔的目标选择：必须打「打得死」的那只敌对爬，而不是无条件喂给奶妈。
//
// 现场（2026-11-25 shard2 E56S29，RCL4、只有 1 座塔）：
//   · Invader A：25×HEAL，自愈 300 血/tick，站在离塔 21~30 格 ⇒ 单塔每 tick 只有
//     150 伤（WarDamageCal.calTowerDamage 对 >20 格一律按 150）⇒ **永远打不死**
//   · Invader B：2×ATTACK + 3×RANGED_ATTACK，0 HEAL，同一片区域
//   原实现「有奶妈就打奶妈」是无条件分支，整房塔每 tick 都在喂那个不死单位
//   （A 的血在 5,000/4,850 之间摆），B 一滴血不掉，把本房 4 只爬打到带伤
//   （2,400→400 / 1,000→400）。
//
// 本测试钉住三件事：
//   1. 单塔打不穿的奶妈 ⇒ 改打旁边那只打得死的攻击手；
//   2. 塔够多、打得穿奶妈 ⇒ 仍然先打奶妈（原意图不许回退）；
//   3. 全场只有打不死的目标 ⇒ 停火省电（用户 2026-12-09：
//      伤害 < 回复、打不穿就不要一直打）。

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "modules/station_tower.js"), "utf8");

// 项目在游戏里加载了 lodash，.head()/.minBy() 是它的 Array 扩展。本测试的桩数组
// 建在宿主 realm、模块代码跑在 VM realm，两边的 Array.prototype 都要补上等价物
//（否则 VM 里定义的那份对宿主数组不可见）。
for (const [name, fn] of Object.entries({
    toSet: function () { return new Set(this); },
    head: function () { return this.length ? this[0] : undefined; },
    minBy: function (f) {
        let best, bestV;
        this.forEach(x => { const v = f(x); if (best === undefined || v < bestV) { best = x; bestV = v; } });
        return best;
    },
})) {
    if (!Array.prototype[name]) {
        Object.defineProperty(Array.prototype, name, { value: fn, enumerable: false, configurable: true, writable: true });
    }
}

const HEAL = "heal";
const ATTACK = "attack";
const RANGED_ATTACK = "ranged_attack";

/**
 * 敌对爬桩。
 * @param {object} o {id, hits, hitsMax, heal, attack, ranged, owner, x, y}
 */
function hostile(o) {
    const counts = { [HEAL]: o.heal || 0, [ATTACK]: o.attack || 0, [RANGED_ATTACK]: o.ranged || 0 };
    const healBoost = o.healBoost || 1;
    const pos = {
        x: o.x || 0,
        y: o.y || 0,
        isNearTo(t) { return Math.max(Math.abs(this.x - t.x), Math.abs(this.y - t.y)) <= 1; },
    };
    return {
        id: o.id,
        hits: o.hits,
        hitsMax: o.hitsMax || 5000,
        body: o.body || [],
        owner: o.owner === null ? null : { username: o.owner || "SomePlayer" },
        pos,
        getActiveBodyparts: t => counts[t] || 0,
        // 贴身 12/part，ranged heal 4/part（≤3 格）
        possibleHealDamage: (dis = 1, rangeHeal = true) =>
            (counts[HEAL] || 0) * healBoost * (dis <= 1 ? 12 : dis <= 3 && rangeHeal ? 4 : 0),
        // 威胁：近战 30 + 远程（mass, 距离 3）每部件 4
        possibleDamage: () => (counts[ATTACK] || 0) * 30 + (counts[RANGED_ATTACK] || 0) * 4,
    };
}

/**
 * @param {object} o {towers: 塔数量, towerDamage: 每座塔对目标的单 tick 伤害, hostiles: []}
 * @returns {string[]} 每次 attack 的目标 id（按调用顺序）
 */
function runTower(o) {
    const attacked = [];
    const healed = [];
    const repaired = [];
    const towers = [];
    for (let i = 0; i < (o.towers || 1); i++) {
        towers.push({
            id: "t" + i,
            pos: {x: 25 + i, y: 25},
            _used: i === o.usedTower,
            ...(o.towerEnergy === undefined ? {} : {store: {energy: Array.isArray(o.towerEnergy) ? o.towerEnergy[i] : o.towerEnergy}}),
            heal: c => { healed.push(c.id); },
            repair: c => { repaired.push(c.id); },
            attack: c => { attacked.push(c.id); return 0; },
            getDamageTo: () => o.towerDamage,
        });
    }
    const patients = o.patients || (o.injured ? [o.injured] : []);
    const room = {
        name: o.roomName || "E56S29",
        my: true,
        _defenseHits:o.defenseHits,
        storage:o.storage,
        controller:{safeMode:o.safeMode},
        memory: {disableTowerRepair:o.disableTowerRepair,combatTowerRepair:o.combatRepair},
        getEventLog:()=>o.events||[],
        tower: towers,
        getHostileCreeps: () => o.hostiles || [],
        getStructures: () => o.repairTarget ? [o.repairTarget] : [],
        hashCode: () => 1,
        find: (type, opts) => {
            if (type === "FIND_MY_CREEPS") {
                return opts?.filter ? patients.filter(opts.filter) : patients;
            }
            return [];
        },
    };
    const ctx = {
        console,EVENT_ATTACK:1,
        global: null,
        taskDispatchThrottle: o.throttle,
        Game: {
            time: o.time || 100000,
            flags: {},
            shard: {name: o.shard || "shard2"},
            getObjectById: id => o.repairTarget?.id === id ? o.repairTarget : null,
            _injuredRoomTick: patients.some(c => c.hits < c.hitsMax) ? {[o.roomName || "E56S29"]: o.time || 100000} : {},
        },
        Memory: { rooms: { E56S29: {} } },
        Creep: function () {},
        StructureTower: function () {},
        FIND_MY_CREEPS: "FIND_MY_CREEPS",
        FIND_MY_POWER_CREEPS: "FIND_MY_POWER_CREEPS",
        FIND_HOSTILE_CREEPS: "FIND_HOSTILE_CREEPS",
        LOOK_STRUCTURES: "structures",
        LOOK_CONSTRUCTION_SITES: "constructionSite",
        STRUCTURE_WALL: "constructedWall",
        STRUCTURE_RAMPART: "rampart",
        STRUCTURE_ROAD: "road",
        RESOURCE_ENERGY: "energy",
        HEAL, ATTACK, RANGED_ATTACK, WORK: "work",
        BOOSTS: {tough:{XGHO2:{damage:0.3}}},
        isCpuFeatureEnabled: () => false,
        StationDefense: { checkSafeMode: () => {}, specialConfig: r=>r.name==="W31N51" && o.shard==="shard2" ? {safeZone:{}} : undefined },
        Utils: { decodePosArray: () => [], randomGet: a => a[0] },
        WarDamageCal: { calTowerDamage: () => 600 },
        _: { values: x => Object.values(x || {}), keys: x => Object.keys(x || {}) },
    };
    ctx.global = ctx;
    if (o.siege) ctx.StationSiege={towerRepair:(r,t)=>{t.repair(o.repairTarget);return true;}};
    if (o.meleeDefense || o.meleeDefenseEnabled !== undefined) {
        const api = o.meleeDefense || {};
        ctx.MeleeDefense = {
            enabled: () => o.meleeDefenseEnabled === true,
            ...api,
        };
    }
    if (o.garrisonFocus || Object.hasOwn(o, "towerAssist")) {
        ctx.CrossShardGarrison = {
            towerFocus: () => o.garrisonFocus,
            towerFocusIsBreakable: () => o.combinedBreakable === true,
        };
        if (Object.hasOwn(o, "towerAssist")) {
            ctx.CrossShardGarrison.towerAssist = queriedRoom => {
                assert.equal(queriedRoom, room, "towerAssist receives the room being defended");
                return o.towerAssist;
            };
        }
    }
    vm.runInNewContext(`
Array.prototype.head = function () { return this.length ? this[0] : undefined; };
Array.prototype.minBy = function (fn) {
    let best, bestV;
    this.forEach(x => { let v = fn(x); if (best === undefined || v < bestV) { best = x; bestV = v; } });
    return best;
};
`, ctx);
    vm.runInNewContext("(()=>{" + fs.readFileSync(path.join(root,"modules/war_damageCal.js"), "utf8") + "})();", ctx);
    vm.runInNewContext(source, ctx, { filename: "station_tower.js" });
    ctx.StationTower.update(room);
    if (o.skipMaintenance) ctx.StationTower.lastUpdateMap[room.name] = 4;
    if (o.frames) return o.frames.map(f=>{
        ctx.Game.time=f.tick;
        for(const c of o.hostiles)if(Object.hasOwn(f.hits||{},c.id))c.hits=f.hits[c.id];
        const before=attacked.length;
        ctx.StationTower.exec(room);
        return attacked.slice(before);
    });
    if (o.squadOrder || o.objective) {
        const teamSource = fs.readFileSync(path.join(root, "modules/war_teamCore.js"), "utf8");
        vm.runInNewContext(`(() => {\n${teamSource}\n})()`, ctx);
    }
    if (o.squadOrder) {
        const member = {room, getActiveBodyparts: () => 0};
        ctx.WarTeamCore.action.autoAttack({_creeps:[member],_attackingTarget:o.squadOrder,_targets_select:[]},member,[]);
    }
    if (o.objective) {
        const flag = {_targets_select:[o.objective],_support_hostile:[o.squadOrder],memory:{mode:"attack"}};
        ctx.WarTeamCore.action.targetFilter(flag);
        assert.equal(flag._targets[0], o.objective, "in normal advance a support contact cannot replace the flagged target");
        flag._needFlee = true;
        ctx.WarTeamCore.action.targetFilter(flag);
        assert.equal(flag._targets[0], o.squadOrder, "an urgent retreat can still use the nearby threat");
    }
    ctx.StationTower.exec(room);
    if (o.legacyAttacker) {
        vm.runInNewContext(`(() => {\n${fs.readFileSync(path.join(root, "modules/war_defenseCore.js"), "utf8")}\n})()`, ctx);
        ctx.Creep.prototype.defenseAttacker.call({room, headTask: () => ({}), moveTo: () => {},
            pos: {findInRange: () => [o.legacyAttacker]}});
    }
    attacked.healed = healed;
    attacked.repaired = repaired;
    attacked.meleeFocus = room._meleeDefenseFocus?.id;
    return attacked;
}

// ── 1. 现场复现：单塔 150 伤 vs 25-HEAL 奶妈（自愈 300）⇒ 必须改打攻击手 ──
{
    // 实测站位：奶妈 (42,39)、攻击手 (42,36)，相距 3 格 ⇒ 奶妈够不着，攻击手真的会掉血
    const healer = hostile({ id: "healer", hits: 5000, hitsMax: 5000, heal: 25, owner: "Invader", x: 42, y: 39 });
    const attacker = hostile({ id: "attacker", hits: 5000, hitsMax: 5000, attack: 2, ranged: 3, owner: "Invader", x: 42, y: 36 });
    const attacked = runTower({ towers: 1, towerDamage: 150, hostiles: [healer, attacker] });
    assert.equal(attacked.length, 1, "塔必须开火");
    assert.equal(attacked[0], "attacker",
        "打不穿 25-HEAL 奶妈时不许继续喂它，必须改打旁边打得死的攻击手（旧代码这里打的是 healer）");
}

// ── 2. 塔够多（6×600=3,600 > 300 自愈）⇒ 仍然先打奶妈，原意图不许回退 ──
{
    const healer = hostile({ id: "healer", hits: 5000, hitsMax: 5000, heal: 25, owner: "Invader", x: 42, y: 39 });
    const attacker = hostile({ id: "attacker", hits: 5000, hitsMax: 5000, attack: 2, ranged: 3, owner: "Invader", x: 42, y: 36 });
    const attacked = runTower({ towers: 6, towerDamage: 600, hostiles: [healer, attacker] });
    assert.equal(attacked[0], "healer", "打得穿的奶妈仍是第一目标（奶妈不死，坦克被奶住永远打不掉）");
}

// ── 3. 全场只有打不死的目标 ⇒ 停火省电（用户 2026-12-01 政策） ──
{
    const healer = hostile({ id: "healer", hits: 4850, hitsMax: 5000, heal: 25 });
    const attacked = runTower({ towers: 1, towerDamage: 150, hostiles: [healer] });
    assert.equal(attacked.length, 0, "没有能破防的目标时不开火，留着电等它进入射程/奶妈离开");
}

// ── 4. 无奶妈、两只攻击手 ⇒ 先打威胁大的那只 ──
{
    const small = hostile({ id: "small", hits: 3000, hitsMax: 3000, attack: 1 });
    const big = hostile({ id: "big", hits: 5000, hitsMax: 5000, attack: 4, ranged: 2 });
    const attacked = runTower({ towers: 1, towerDamage: 150, hostiles: [small, big] });
    assert.equal(attacked[0], "big", "没有奶妈时按威胁（对我们造成的伤害）排序，不是按残血比例");
}

// ── 5. 打不穿的 Invader 小队：停火省电（用户 2026-12-09 新政策） ──
//
// 贴身 25H 给攻击手提供 300 治疗/tick；单塔 150 伤 < 300 ⇒ 打不穿。
// 旧政策（2026-12-03）会每 tick 持续集火；新政策改为停火。
{
    const healer = hostile({ id: "healer", hits: 5000, hitsMax: 5000, heal: 25, owner: "Invader", x: 10, y: 10 });
    const attacker = hostile({ id: "attacker", hits: 5000, hitsMax: 5000, attack: 2, ranged: 3, owner: "Invader", x: 11, y: 10 });
    const frames = [{tick: 100000}, {tick: 100001}, {tick: 100002}];
    const attacked = runTower({ towers: 1, towerDamage: 150, hostiles: [healer, attacker], frames });
    assert.deepEqual(attacked, [[], [], []],
        "伤害 ≤ 回复、打不穿时停火，不再无限消耗");
}

// ── 5b. 单独一只打不穿的 Invader（25H）⇒ 停火 ──
{
    const healer = hostile({ id: "healer", hits: 5000, hitsMax: 5000, heal: 25, owner: "Invader", x: 42, y: 39 });
    const attacked = runTower({ towers: 1, towerDamage: 150, hostiles: [healer] });
    assert.equal(attacked.length, 0, "单独一只 25H Invader 打不穿 ⇒ 停火");
}

// ── 6. 打不穿的玩家部队 ⇒ 不持续烧电，但每 10 tick 换目标试探 ──
{
    const healer = hostile({ id: "healer", hits: 4850, hitsMax: 5000, heal: 25, owner: "EnemyPlayer", x: 10, y: 10 });
    const attacker = hostile({ id: "attacker", hits: 5000, hitsMax: 5000, attack: 2, ranged: 3, owner: "EnemyPlayer", x: 11, y: 10 });
    const attacked = runTower({ towers: 1, towerDamage: 150, hostiles: [healer, attacker] });
    assert.equal(attacked.length, 1, "玩家目标打不穿时按 probe 周期换目标试探，而不是每 tick 烧电");
}

// ── 7. 空塔不能把目标算成「打得穿」 ──
{
    const attacker = hostile({ id: "attacker", hits: 1000, hitsMax: 1000, attack: 2, owner: "EnemyPlayer" });
    const attacked = runTower({ towers: 1, towerDamage: 600, towerEnergy: 0, hostiles: [attacker] });
    assert.equal(attacked.length, 0, "塔没有 10 能量时不应开火/不应被算进可破防伤害");
}

// ── 8. W31N51/shard2: 六只满血 T3 hydralisk 互奶时，garrison focus 不是开火许可 ──
{
    const hostiles = [];
    for (let y = 20; y <= 22; y++) {
        for (let x = 20; x <= 21; x++) {
            hostiles.push(hostile({
                id: `hydra-${x}-${y}`, hits: 5000, hitsMax: 5000,
                ranged: 33, heal: 4, healBoost: 4, owner: "EnemyPlayer", x, y,
            }));
        }
    }
    // 六只挤成 2x3：即使边角目标只有 4 个贴身 healer + 2 个 ranged healer，
    // 其 896 healing 仍高于 3×280 tower damage；中间目标可收满 1,152 healing。
    const attacked = runTower({
        roomName: "W31N51", shard: "shard2", towers: 3, towerDamage: 280,
        towerEnergy: 600, hostiles, garrisonFocus: hostiles[0],
    });
    assert.deepEqual(Array.from(attacked), [],
        "塔火力破不了防就不打（用户 2026-12-09），不再持续消耗");
    const coordinated = runTower({
        roomName: "W31N51", shard: "shard2", towers: 3, towerDamage: 280,
        towerEnergy: 600, hostiles, garrisonFocus: hostiles[0], combinedBreakable: true,
    });
    assert.deepEqual(Array.from(coordinated), Array(3).fill(hostiles[0].id),
        "塔单独打不穿，但联合火力能破奶时应跟随驻军同目标");
}

// ── 10. 用户 2026-12-07 E53S21：先打落单的，不要一直打互相奶的两个大 healer ──
{
    const fighter = hostile({ id: "lone-fighter", hits: 5000, hitsMax: 5000, attack: 2, ranged: 3, owner: "Invader", x: 24, y: 37 });
    const healerA = hostile({ id: "healer-a", hits: 5000, hitsMax: 5000, heal: 25, owner: "Invader", x: 13, y: 29 });
    const healerB = hostile({ id: "healer-b", hits: 5000, hitsMax: 5000, heal: 25, owner: "Invader", x: 14, y: 30 });
    const attacked = runTower({ towers: 2, towerDamage: 600, hostiles: [healerA, healerB, fighter] });
    assert.ok(attacked.length >= 1, "塔必须开火");
    assert.ok(attacked.every(id => id === "lone-fighter"),
        "落单攻击手优先（旧代码会一直打 healer-a/b）");
}

// ── 9. 0/3 能量时，W31N51 的 unbreakable squad focus 也不触发空转 attack 调用 ──
{
    const hostiles = Array.from({length: 6}, (_, i) => hostile({
        id: `empty-hydra-${i}`, hits: 5000, hitsMax: 5000,
        ranged: 33, heal: 4, healBoost: 4, owner: "EnemyPlayer", x: 20 + (i % 2), y: 20 + Math.floor(i / 2),
    }));
    const attacked = runTower({
        roomName: "W31N51", shard: "shard2", towers: 3, towerDamage: 320,
        towerEnergy: 0, hostiles, garrisonFocus: hostiles[0],
    });
    assert.equal(attacked.length, 0, "三座空塔不能仅因为 garrison 有 focus 就发 attack intent");
}

// ── 10. W31N51: 可以破防时优先跟驻军 focus，不拆分集火 ──
{
    const highThreat = hostile({ id: "high-threat", hits: 5000, hitsMax: 5000, attack: 4, ranged: 3 });
    const squadTarget = hostile({ id: "squad-target", hits: 5000, hitsMax: 5000, attack: 1 });
    const attacked = runTower({
        roomName: "W31N51", shard: "shard2", towerDamage: 150,
        towerEnergy: 600, hostiles: [highThreat, squadTarget], garrisonFocus: squadTarget,
    });
    assert.equal(attacked[0], "squad-target", "可破防的驻军目标应优先于塔单独选出的高威胁目标");
}

// ── 11. W31N51: 不可破防的 squad focus 不覆盖已判定能破防的 tower focus ──
{
    const hydra = hostile({ id: "unbreakable-healer", hits: 5000, hitsMax: 5000, heal: 25, healBoost: 4, x: 10, y: 10 });
    const attacker = hostile({ id: "breakable-attacker", hits: 5000, hitsMax: 5000, attack: 2, ranged: 3, x: 20, y: 20 });
    const attacked = runTower({
        roomName: "W31N51", shard: "shard2", towerDamage: 600,
        towerEnergy: 600, hostiles: [hydra, attacker], garrisonFocus: hydra,
    });
    assert.equal(attacked[0], "breakable-attacker",
        "一个不能破防的驻军目标不能抹掉另一个已确认可击穿的 tower focus");
}

// 单塔模型压不过总治疗时，偶尔试探；真实掉血才追打。
{
    const makeGroup=()=>Array.from({length:6},(_,i)=>hostile({id:"hydra-"+i,hits:5000,heal:4,healBoost:4,
        ranged:33,x:47+i%2,y:24+Math.floor(i/2),body:Array.from({length:3},()=>({type:"tough",hits:100,boost:"XGHO2"}))}));
    const frames=[{tick:100024},{tick:100025,hits:{"hydra-0":4904}},{tick:100026},{tick:100049}];
    const measured=runTower({roomName:"W31N51",shard:"shard2",towers:2,towerDamage:480,
        towerEnergy:700,hostiles:makeGroup(),frames});
    assert.deepEqual(measured,[["hydra-0","hydra-0"], ["hydra-0","hydra-0"], [], ["hydra-1","hydra-1"]],
        "按 25 tick 轮换试探，实测不掉血立即停火");
    const allHealed=runTower({roomName:"W31N51",shard:"shard2",towers:2,towerDamage:480,
        towerEnergy:700,hostiles:makeGroup(),frames:[{tick:100024},{tick:100025},{tick:100026}]});
    assert.deepEqual(allHealed,[["hydra-0","hydra-0"], [], []], "零掉血不允许持续试射");
    const tired=runTower({roomName:"W31N51",shard:"shard2",towers:2,towerDamage:480,
        towerEnergy:390,hostiles:makeGroup(),frames:[frames[0]]});
    assert.deepEqual(tired,[[]],"低电时更不应为打不穿的目标烧电");
    const shield=runTower({roomName:"W31N51",shard:"shard2",towers:2,towerDamage:300,
        towerEnergy:700,hostiles:makeGroup(),frames:[frames[0]]});
    assert.deepEqual(shield,[[]],"实伤不够破治疗就停火（用户 2026-12-09）");
}

// 还在交战时也要优先奶战斗爬；与在岗近战合击时选同一个能破防的拆墙爬。
{
    const dismantler = hostile({id:"ravager", hits:5000, x:36, y:30,
        body:Array.from({length:5},()=>({type:"tough",hits:100,boost:"XGHO2"}))});
    const healer = hostile({id:"transfuser", hits:5000, heal:35, healBoost:4, x:37, y:29});
    const worker = {id:"worker", hits:200, hitsMax:5000, memory:{role:"worker"}};
    const sentry = {id:"sentry", hits:2200, hitsMax:5000, memory:{role:"w31Sentry"}};
    const baseline = {roomName:"W31N51", shard:"shard2", towers:3, towerDamage:500,
        towerEnergy:700, hostiles:[dismantler,healer]};
    assert.equal(runTower(baseline).length,0,"塔单独打不穿");
    const healed = runTower({...baseline, patients:[worker,sentry], meleeDefenseEnabled:true,
        meleeDefense:{isSentry:c=>c===sentry}});
    assert.deepEqual(Array.from(healed), []);
    assert.deepEqual(healed.healed, ["sentry","sentry","sentry"], "战斗中优先救受伤守军");
    const combined=runTower({...baseline,meleeDefenseEnabled:true,
        meleeDefense:{damageOn:(_,c)=>c===dismantler?4200:0}});
    assert.deepEqual(Array.from(combined),["ravager","ravager","ravager"]);
    assert.equal(combined.meleeFocus,"ravager", "塔和在岗近战采用同一集火目标");
}

// Generic opt-in rooms get the same strict tactics without a W31 room-name
// special case: live-marker defender healing, combined Tough-adjusted focus,
// and the measured 25-tick probe window.
{
    const dismantler = hostile({id:"opt-in-ravager", hits:5000, x:36, y:30,
        body:Array.from({length:5},()=>({type:"tough",hits:100,boost:"XGHO2"}))});
    const healer = hostile({id:"opt-in-transfuser", hits:5000, heal:35, healBoost:4, x:37, y:29});
    const worker = {id:"opt-in-worker", hits:200, hitsMax:5000, memory:{role:"worker"}};
    const sentry = {id:"opt-in-sentry", hits:2200, hitsMax:5000, memory:{role:"meleeSentry"}};
    const api = {
        isSentry: c => c === sentry,
        damageOn: (_, c) => c === dismantler ? 4200 : 0,
    };
    const healed = runTower({roomName:"E56S29", shard:"shard2", towers:3, towerDamage:500,
        towerEnergy:700, hostiles:[dismantler,healer], patients:[worker,sentry],
        meleeDefenseEnabled:true, meleeDefense:api});
    assert.deepEqual(Array.from(healed), [], "urgent live-marker healing retains priority over combat");
    assert.deepEqual(healed.healed, Array(3).fill(sentry.id),
        "an opted-in room prioritizes its injured melee defender while enemies are present");

    const combined = runTower({roomName:"E56S29", shard:"shard2", towers:3, towerDamage:500,
        towerEnergy:700, hostiles:[dismantler,healer], meleeDefenseEnabled:true, meleeDefense:api});
    assert.deepEqual(Array.from(combined), Array(3).fill(dismantler.id),
        "raw current melee joins tower damage before Tough-adjusted breakability is decided");
    assert.equal(combined.meleeFocus, dismantler.id,
        "the selected focus is published under the generic same-tick field");

    const shielded = hostile({id:"opt-in-shielded", hits:5000, heal:120, x:36, y:30,
        body:Array.from({length:5},()=>({type:"tough",hits:100,boost:"XGHO2"}))});
    const shieldedAttack = runTower({roomName:"E56S29", shard:"shard2", towers:3, towerDamage:500,
        towerEnergy:700, hostiles:[shielded], meleeDefenseEnabled:true,
        meleeDefense:{damageOn:(_, c) => c === shielded ? 1000 : 0}});
    assert.deepEqual(Array.from(shieldedAttack), [],
        "combined raw damage above healing is still held when boosted Tough reduces real damage below healing");

    const makeGroup = () => Array.from({length:6}, (_, i) => hostile({id:`opt-hydra-${i}`,
        hits:5000, heal:4, healBoost:4, ranged:33, x:47+i%2, y:24+Math.floor(i/2),
        body:Array.from({length:3},()=>({type:"tough",hits:100,boost:"XGHO2"}))}));
    const frames = [{tick:100024}, {tick:100025,hits:{"opt-hydra-0":4904}},
        {tick:100026}, {tick:100049}];
    const dry = runTower({roomName:"E56S29", shard:"shard2", towers:2, towerDamage:480,
        storage:{store:{energy:0}},towerEnergy:700, hostiles:makeGroup(), frames, meleeDefenseEnabled:true,
        meleeDefense:{damageOn:()=>0}});
    assert.deepEqual(dry, [[],[],[],[]], "do not probe unbreakable groups while isolated and dry");
    const probes = runTower({roomName:"E56S29", shard:"shard2", towers:2, towerDamage:480,
        towerEnergy:700, hostiles:makeGroup(), frames, meleeDefenseEnabled:true,
        meleeDefense:{damageOn:()=>0}});
    assert.deepEqual(probes, [["opt-hydra-0","opt-hydra-0"], ["opt-hydra-0","opt-hydra-0"], [],
        ["opt-hydra-1","opt-hydra-1"]],
    "opted-in non-W31 rooms use the same 25-tick probe/follow window");
}

// Sentries take precedence even over a much more injured garrisoned defender.
{
    const sentry = {id:"sentry", hits:4999, hitsMax:5000, memory:{role:"meleeSentry"}};
    const garrison = {id:"garrison", hits:900, hitsMax:5000, memory:{garrisonRoom:"E56S29"}};
    const road = {id:"damaged-road", structureType:"road", hits:10, hitsMax:1000};
    const base = {roomName:"E56S29", shard:"shard3", throttle:true, towers:4,
        towerDamage:600, towerEnergy:[100, 9, 100, 100], usedTower:2, repairTarget:road,
        patients:[garrison,sentry], meleeDefenseEnabled:true,
        meleeDefense:{isSentry:c=>c===sentry, damageOn:()=>assert.fail("do not score fire while sentry is injured")}};
    const enemy = hostile({id:"breakable", hits:500, attack:5, x:10, y:10});
    for (const options of [{}, {skipMaintenance:true, hostiles:[enemy], legacyAttacker:enemy}]) {
        const result = runTower({...base,...options});
        assert.deepEqual(result.healed, [sentry.id,sentry.id], "heal the sentry first even with no enemy or off cadence");
        assert.equal(result.length, 0, "no tower attack while supporting the injured sentry");
        assert.deepEqual(result.repaired, [], "damage to a sentry supersedes maintenance");
        assert.equal(result.meleeFocus, undefined, "do not publish a volley the towers will not fire");
    }
    const available = runTower({...base, patients:[], legacyAttacker:enemy, meleeDefense:{}});
    assert.deepEqual(Array.from(available), Array(4).fill(enemy.id), "an unrelated tick keeps the legacy action");
    const flagFight = runTower({...base,towers:3,towerEnergy:600,usedTower:undefined,hostiles:[enemy],
        squadOrder:enemy,objective:{id:"flagged-rampart"}});
    assert.equal(flagFight.length,0,"an early four-person squad order cannot reserve towers away from injured sentries");
    assert.deepEqual(flagFight.healed,Array(3).fill(sentry.id));
}

// The first volley can land before a damage mark exists. Even on a skipped
// scan tick, a full-HP sentry exposed on its route reserves the towers.
{
    const sentry = {id:"entry-sentry", hits:5000, hitsMax:5000, memory:{role:"meleeSentry"}};
    const enemy = hostile({id:"entry-attacker", hits:5000, ranged:32, x:36, y:30});
    const answer = runTower({roomName:"E56S29", shard:"shard3", throttle:true, skipMaintenance:true,
        towers:3, towerEnergy:[100,9,100], patients:[sentry], hostiles:[enemy], squadOrder:enemy,
        meleeDefenseEnabled:true, meleeDefense:{exposedSentry:()=>sentry}});
    assert.deepEqual(answer.healed,[sentry.id,sentry.id],"heal before the exposed full-HP guard takes its first hit");
    assert.equal(answer.length,0,"the squad cannot take the towers away from the sentry's entry heal");
}

// Without opt-in, a normal room keeps its legacy 10-tick generic probe and
// does not consult the generic sentry damage API.
{
    let damageCalls = 0;
    const hostiles = [
        hostile({id:"legacy-probe-a", hits:5000, heal:25, owner:"EnemyPlayer", x:10, y:10}),
        hostile({id:"legacy-probe-b", hits:4800, heal:25, owner:"EnemyPlayer", x:20, y:20}),
    ];
    const probed = runTower({roomName:"E56S29", shard:"shard2", towers:1, towerDamage:150,
        towerEnergy:600, hostiles, time:100010, meleeDefenseEnabled:false,
        meleeDefense:{damageOn:()=>{ damageCalls++; return 5000; }}});
    assert.equal(probed.length, 1, "non-opted rooms preserve the generic 10-tick probe with one tower");
    assert.equal(damageCalls, 0, "non-opted rooms do not include melee damage in tower decisions");
}

// ── 12. 未 opt-in 的普通房保留原 squadFocus 行为 ──
{
    const hostiles = Array.from({length: 6}, (_, i) => hostile({
        id: `other-room-hydra-${i}`, hits: 5000, hitsMax: 5000,
        ranged: 33, heal: 4, healBoost: 4, owner: "EnemyPlayer", x: 20 + (i % 2), y: 20 + Math.floor(i / 2),
    }));
    const attacked = runTower({
        roomName: "E56S29", shard: "shard2", towers: 3, towerDamage: 320,
        towerEnergy: 600, hostiles, garrisonFocus: hostiles[0],
    });
    assert.deepEqual(Array.from(attacked), Array(3).fill(hostiles[0].id),
        "其他房的已有 garrison focus 覆盖策略保持不变");
}

// ── 13. W31N51 fire-window check does not preempt the existing urgent heal path ──
{
    const injured = {id: "injured-friend", hits: 500, hitsMax: 1000};
    const attacked = runTower({roomName: "W31N51", shard: "shard2", injured});
    assert.deepEqual(Array.from(attacked), []);
    assert.deepEqual(Array.from(attacked.healed), [injured.id], "tower healing remains higher priority than combat");
}

// ── 14. 粘滞集火（用户 2026-12-04）：能破防就集火打死，不许每 tick 换目标 ──
{
    // A、B 威胁相同；首帧先打血少的 A；之后 B 掉得更多，但塔必须继续打 A，
    // 直到 A 死（这里用三帧 hits 变化验证不会再排到 B）。
    const A = hostile({id: "stickyA", hits: 900, hitsMax: 5000, attack: 2, owner: "Invader", x: 41, y: 39});
    const B = hostile({id: "stickyB", hits: 1200, hitsMax: 5000, attack: 2, owner: "Invader", x: 42, y: 39});
    const frames = runTower({towers: 2, towerDamage: 600, hostiles: [A, B], frames: [
        {tick: 100000, hits: {stickyA: 900, stickyB: 1200}},
        {tick: 100001, hits: {stickyA: 700, stickyB: 300}},
        {tick: 100002, hits: {stickyA: 500, stickyB: 100}},
    ]});
    assert.deepEqual(Array.from(frames[0]), ["stickyA", "stickyA"], "首帧按「威胁相同选残血」打 A");
    assert.deepEqual(Array.from(frames[1]), ["stickyA", "stickyA"], "B 变得更残也必须继续集火 A（能破防）");
    assert.deepEqual(Array.from(frames[2]), ["stickyA", "stickyA"], "持续集火，不重新排序");
}

// W31N51 shard2: CrossShardGarrison.towerAssist distinguishes an active
// combat squad from ordinary garrison healing. Active squads reserve only the
// tower healing needed for their projected deficit; remaining ready towers
// join the same breakable towerFocus.
{
    const target = hostile({id:"shared-breakable-focus", hits:5000, attack:1, x:20, y:20});
    const patient = {id:"garrison-patient", hits:4500, hitsMax:5000,
        memory:{garrisonRoom:"W31N51"}, pos:{x:26,y:25}};
    const base = {roomName:"W31N51", shard:"shard2", towers:3, towerDamage:600,
        towerEnergy:600, hostiles:[target], patients:[patient], garrisonFocus:target,
        combinedBreakable:true};

    const noSquad = runTower({...base, towerAssist:undefined});
    assert.deepEqual(Array.from(noSquad), [], "undefined towerAssist preserves the legacy heal path");
    assert.deepEqual(noSquad.healed, Array(3).fill(patient.id),
        "without an active combat squad, all ready towers retain legacy garrison healing");

    const selfSustaining = runTower({...base, towerAssist:{}});
    assert.deepEqual(selfSustaining.healed, [], "a self-sustaining squad does not reserve tower healing");
    assert.deepEqual(Array.from(selfSustaining), Array(3).fill(target.id),
        "all ready towers attack the shared breakable focus when squad deficit is zero");

    const deficit = runTower({...base, towers:4, towerEnergy:[600,600,600,9],
        towerAssist:{patient, deficit:100}});
    assert.deepEqual(deficit.healed, [patient.id],
        "a 100-point squad deficit reserves one ready tower heal, not the full battery");
    assert.deepEqual(Array.from(deficit), Array(2).fill(target.id),
        "the other ready towers attack the same shared breakable focus");
}

// A guaranteed combined kill must beat a breakable backline healer, even
// if a legacy attacker and a garrison both request the other target.
{
    const front=hostile({id:"front",hits:4000,attack:30,x:10,y:10});
    const rear=hostile({id:"rear",hits:5000,heal:10,x:10,y:11});
    const opts={hostiles:[rear,front],towers:3,towerDamage:600,towerEnergy:800,
        garrisonFocus:rear,legacyAttacker:rear,meleeDefenseEnabled:true,
        meleeDefense:{damageOn:(_,c)=>c===front?4440:0}};
    const result=runTower(opts);
    assert.deepEqual(Array.from(result),["front","front","front"]);
    assert.equal(result.meleeFocus,front.id);
    assert.equal(runTower({...opts,safeMode:100}).length,0);
}
// Plain rooms also see TOUGH mitigation. A mobile defender's registered
// hit can turn the same engagement into a kill without overwriting tower intents.
{
    const enemy=hostile({id:'armor',hits:800,heal:20,body:[{type:'tough',hits:100,boost:'XGHO2'}]});
    const base={hostiles:[enemy],towers:1,towerDamage:400,towerEnergy:1000};
    assert.equal(runTower(base).length,0,'167 effective damage is below 240 healing');
    const rear=hostile({id:'rear',hits:5000,heal:10,x:10,y:10});
    const volley=runTower({...base,hostiles:[rear,enemy],defenseHits:new Map([[enemy,1000]]),legacyAttacker:rear});
    assert.deepEqual(Array.from(volley),['armor'],'the registered strike and one tower suffice');
}
console.log("tower target breakable checks passed");

{
    const base={towerEnergy:600,towerDamage:600,repairTarget:{id:'road',structureType:'road',hits:1,hitsMax:1000}};
    assert.deepEqual(runTower(base).repaired,['road']);
    const off={...base,disableTowerRepair:true};
    assert.deepEqual(runTower(off).repaired,[]);
    const guard={...off,meleeDefenseEnabled:true};
    assert.deepEqual(runTower(guard).repaired,[]);
    assert.deepEqual(runTower({...guard,siege:true,hostiles:[hostile({id:'tank',hits:5000,heal:60})]}).repaired,[]);
    assert.deepEqual(Array.from(runTower({...off,hostiles:[hostile({id:'raider',hits:200,attack:5})]})),['raider']);
    assert.deepEqual(runTower({...off,injured:{id:'worker',hits:100,hitsMax:500}}).healed,['worker']);
}

{
    const creep=hostile({id:"stomper",hits:4900,ranged:2,heal:25,healBoost:4});
    const base={roomName:"W31N51",shard:"shard2",towerEnergy:880,towers:3,towerDamage:150,
        hostiles:[creep],disableTowerRepair:true,combatRepair:true,
        repairTarget:{id:"s",my:true,structureType:"spawn",hits:4440,hitsMax:5000,pos:{x:34,y:34}},
        events:[{event:1,objectId:creep.id,data:{targetId:"s",damage:80}}]};
    assert.deepEqual(runTower(base).repaired,["s"]);
    assert.deepEqual(runTower({...base,events:[]}).repaired,[]);
    assert.deepEqual(runTower({...base,safeMode:1}).repaired,[]);
    assert.deepEqual(runTower({...base,combatRepair:false}).repaired,[]);
    assert.deepEqual(runTower({...base,repairTarget:{...base.repairTarget,hits:4920}}).repaired,[]);
    assert.deepEqual(runTower({...base,repairTarget:{...base.repairTarget,hits:120,hitsMax:1000,structureType:"extension"}}).repaired,["s"]);
    const injured={id:"worker",hits:900,hitsMax:1000,pos:{x:35,y:34}};
    const result=runTower({...base,injured});
    assert.deepEqual(result.repaired,["s"]);
    assert.equal(result.healed.length,2);
}

// Invader wave: keep firing a breakable Invader until it dies; never alternate
// attack/heal just because a friendly creep is wounded every tick. Only heal
// when no invader target can actually be broken.
{
    const healer = hostile({ id: "healer", hits: 3800, hitsMax: 5000, heal: 25, owner: "Invader", x: 10, y: 27 });
    const attacker = hostile({ id: "attacker", hits: 5000, hitsMax: 5000, attack: 2, ranged: 3, owner: "Invader", x: 19, y: 27 });
    const patient = { id: "friendly", hits: 4910, hitsMax: 5000 };
    const hit = runTower({
        roomName: "E41S19", shard: "shard2", towers: 3, towerDamage: 200, towerEnergy: 900,
        hostiles: [healer, attacker], patients: [patient], meleeDefenseEnabled: true, time: 100000,
    });
    assert.deepEqual(Array.from(hit), ["healer", "healer", "healer"],
        "breakable Invader stays the sole target while a friendly creep is wounded");
    assert.deepEqual(Array.from(hit.healed), [],
        "towers must not stop firing to heal after one attack tick");
    const stuck = runTower({
        roomName: "E41S19", shard: "shard2", towers: 3, towerDamage: 80, towerEnergy: 900,
        hostiles: [healer], patients: [patient], meleeDefenseEnabled: true, time: 100000,
    });
    assert.deepEqual(Array.from(stuck), [], "unbreakable Invader is not attacked");
    assert.deepEqual(Array.from(stuck.healed), ["friendly", "friendly", "friendly"],
        "when the Invader cannot be broken, towers may heal the wounded friendly");
}
