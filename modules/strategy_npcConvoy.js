/** Optional, same-shard NPC cargo interception. Never dispatch on stale intel. */
const TARGET_SHARD = "shard2";
const TARGET_ROOM = "E50S30";
const RECHECK_INTERVAL = 37;
const MIN_BUCKET = 6500;
const MAX_ROUTE_ROOMS = 3;
const LAUNCH_FLOOR = 150 + 200 + 120; // parallel hatch, lab staging, engagement margin
const RETURN_FLOOR = 80;
const MIN_LOOT = 1500;
const CARGO_BOOST = "XKH2O";
const FIGHTER = {tough: [6, "XGHO2"], move: [13, "XZHO2"], ranged_attack: [20, "XKHO2"], heal: [11, "XLHO2"]};
const HAULER = {carry: [25, CARGO_BOOST], move: [25]};
/** 用户 2026-12-07：搬运爬体型用 1C1M 交替（[CARRY,MOVE]×N），不用 25C+25M 分组。 */
function haulerBody(count = HAULER.carry[0]) {
    return Array.from({length: count}, () => ["carry", "move"]).flat();
}
let visibleBy;
let nextObserve = 0;
let priceCache = Object.create(null);
let buyDepth = Object.create(null);

function enabled() {
    return Game.shard.name === TARGET_SHARD && isCpuFeatureEnabled("npcConvoy")
        && isCpuFeatureEnabled("combat") && isCpuFeatureEnabled("observer");
}

function watches(roomName) { return roomName === TARGET_ROOM && enabled(); }

function rcl8(room) { return !!(room && room.controller && room.controller.my && room.controller.level === 8); }
function observerReady(room) { return rcl8(room) && room.observer && room.observer.my && room.observer.isActive(); }

function recordObservation(room, roomName, visibleTick) {
    if (watches(roomName) && observerReady(room) && visibleTick === Game.time + 1)
        visibleBy = {room: room.name, observerId: room.observer.id, tick: visibleTick};
}

function routeFor(room) {
    if (!observerReady(room) || Game.map.getRoomLinearDistance(room.name, TARGET_ROOM) > MAX_ROUTE_ROOMS) return;
    const route = Game.map.findRoute(room.name, TARGET_ROOM, {routeCallback(name) {
        const visible = Game.rooms[name];
        if (visible?.controller?.my) return 1;
        const coords = /^[WE](\d+)[NS](\d+)$/.exec(name);
        return coords && (+coords[1] % 10 === 0 || +coords[2] % 10 === 0) && !visible?.controller?.owner ? 1 : Infinity;
    }});
    if (Array.isArray(route) && route.length > 0 && route.length <= MAX_ROUTE_ROOMS)
        return [room.name, ...route.map(step => step.room)];
}

function range(a, b) { return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)); }
// 车队归属「系统账号」：官方用户名 "Screeps"，id 兜底（username 在 API/游戏中
// 可能不可读）。原代码直接引用未定义的 SYSTEM_USERNAME —— 之前因各入口都被
// feature 开关挡住，从未执行到这一行（潜在 ReferenceError）；本地 salvage 会
// 实际调用，这里一并修正。
const SYSTEM_USERNAME = "Screeps";
const SYSTEM_USER_ID = "59ce491bd1d0df62f816a8e6";
const SYSTEM_CARGO_NAME = /^creep([a-f\d]{24})_\d+$/;
// 线上环境没有 NPC_CONVOY_RESOURCE 常量（会 ReferenceError），用固定字符串。
const NPC_CONVOY_RESOURCE = "XGH2O";
function systemOwned(creep) {
    const owner = creep && creep.owner;
    return !!owner && (owner.id === SYSTEM_USER_ID || owner.username === SYSTEM_USERNAME);
}
function isSystemCargoName(name) {
    return SYSTEM_CARGO_NAME.test(String(name || ""));
}
function convoyGroup(creep) {
    // The portal event is owned by the system account, not the "Invader" faction.
    if (!creep || creep.my || !systemOwned(creep)) return;
    return SYSTEM_CARGO_NAME.exec(creep.name)?.[1];
}
function portalPositions(room) {
    if (!room._npcConvoyPortals) room._npcConvoyPortals = room.find(FIND_STRUCTURES, {filter: s => s.structureType === STRUCTURE_PORTAL});
    return room._npcConvoyPortals;
}
function hostileCreeps(room) { return room.getHostileCreeps ? room.getHostileCreeps() : room.find(FIND_HOSTILE_CREEPS); }
function dangerousRoom(room, group) {
    return !!(room.controller?.owner || room.find(FIND_HOSTILE_POWER_CREEPS).length
        || room.find(FIND_HOSTILE_STRUCTURES, {filter: s => s.structureType === STRUCTURE_TOWER}).length
        || hostileCreeps(room).some(e => convoyGroup(e) !== group));
}
function boostValue(part, action) { return BOOSTS[part.type]?.[part.boost]?.[action] ?? 1; }
function power(creep, type, action, base) {
    return creep.body.reduce((v,p) => v + (p.type === type && p.hits > 0 ? base * boostValue(p, action) : 0), 0);
}
function withinCombatBudget(cargo, escorts) {
    const worstIncoming = escorts.reduce((sum,e) => sum + power(e, ATTACK, "attack", ATTACK_POWER)
        + power(e, RANGED_ATTACK, "rangedAttack", RANGED_ATTACK_POWER), 0);
    const worstHeal = escorts.reduce((sum,e) => sum + power(e, HEAL, "heal", HEAL_POWER), 0);
    const cargoArmor = cargo.body.reduce((min,p) => p.type === TOUGH && p.hits > 0 ? Math.min(min, boostValue(p, "damage")) : min, 1);
    const armor = BOOSTS[TOUGH][FIGHTER.tough[1]].damage;
    return worstIncoming * armor <= FIGHTER.heal[0] * HEAL_POWER * BOOSTS[HEAL][FIGHTER.heal[1]].heal * 0.98
        && FIGHTER.ranged_attack[0] * RANGED_ATTACK_POWER * BOOSTS[RANGED_ATTACK][FIGHTER.ranged_attack[1]].rangedAttack * cargoArmor > worstHeal * 1.25;
}
function materialize(spec) { return Object.entries(spec).flatMap(([part,[count]])=>Array(count).fill(part)); }
function minerals(spec) { return Object.fromEntries(Object.values(spec).filter(([,boost])=>boost).map(([count,boost])=>[boost,count * LAB_BOOST_MINERAL])); }
function fullyBoosted(creep, spec) {
    return Object.entries(spec).every(([type,[count,boost]]) => creep.body.filter(p=>p.type===type && p.hits>0 && (!boost || p.boost===boost)).length >= count);
}

function estimatePrice(resource) {
    const manual = Memory.npcConvoyPrices?.[resource];
    if (Number.isFinite(manual) && manual > 0) return manual;
    const cache = priceCache[resource];
    if (cache && Game.time - cache.tick < 1500) return cache.price;
    const entries = (Game.market.getHistory(resource) || []).slice(-7);
    let n = 0, sum = 0;
    for (const e of entries) if (e.volume > 0 && e.avgPrice > 0) { n += e.volume; sum += e.volume*e.avgPrice; }
    const price = n ? sum/n : 0;
    priceCache[resource] = {tick:Game.time,price};
    return price;
}

function estimateLootValue(resource, amount) {
    const ownUsePrice = Memory.npcConvoyPrices?.[resource];
    if (Number.isFinite(ownUsePrice) && ownUsePrice > 0) return ownUsePrice * amount;
    let quote = buyDepth[resource];
    if (!quote || Game.time - quote.tick >= 300) {
        const orders = (Game.market.getAllOrders({type:ORDER_BUY,resourceType:resource}) || [])
            .filter(o=>o.price>0 && (o.remainingAmount ?? o.amount)>0).sort((a,b)=>b.price-a.price);
        quote = buyDepth[resource] = {tick:Game.time,orders};
    }
    let value = 0;
    for (const order of quote.orders) {
        const quantity = Math.min(amount,order.remainingAmount ?? order.amount);
        value += quantity * order.price;
        amount -= quantity;
        if (amount <= 0) break;
    }
    return value;
}

function worthLaunching(resource, amount, bodies, boost) {
    const value = estimateLootValue(resource,amount), energyPrice = estimatePrice(RESOURCE_ENERGY);
    if (!value || !energyPrice) return false;
    let cost = (bodies.reduce((n,body)=>n+Utils.getBodyEnergyNeed(body),0)
        + Object.values(boost).reduce((n,v)=>n+v,0) / LAB_BOOST_MINERAL * LAB_BOOST_ENERGY) * energyPrice;
    for (const [r, qty] of Object.entries(boost)) {
        const unit = estimatePrice(r);
        if (!unit) return false;
        cost += qty * unit;
    }
    // A moving convoy may leave or the escorts may prevent pickup. Do not budget full recovery.
    return value * 0.65 >= cost * 1.20;
}

function plan(home, room, route, oldAttempt) {
    if (!route || !home.storage || home.storage.store[RESOURCE_ENERGY] < 50000) return;
    const hostiles = hostileCreeps(room), portals = portalPositions(room);
    const capacity = HAULER.carry[0] * CARRY_CAPACITY * BOOSTS[CARRY][CARGO_BOOST].capacity;
    const bodies = [materialize(FIGHTER), haulerBody()], boost = {...minerals(FIGHTER), ...minerals(HAULER)};
    const cost = bodies.reduce((n,b)=>n+Utils.getBodyEnergyNeed(b),0);
    if ((home.currentEnergyAvailable ?? home.energyAvailable) < cost
        || home.find(FIND_MY_SPAWNS).filter(s=>!s.spawning && s.isActive() && !home.spawnedMap?.[s.id]).length < 2) return;
    for (const cargo of hostiles) {
        const group = convoyGroup(cargo);
        if (!group || group === oldAttempt || !cargo.store || !cargo.body.some(b=>b.type===CARRY)
            || !Number.isFinite(cargo.ticksToLive) || cargo.ticksToLive < LAUNCH_FLOOR + (route.length-1)*50
            || Math.min(cargo.pos.x,cargo.pos.y,49-cargo.pos.x,49-cargo.pos.y) < 6
            || portals.some(p=>range(cargo.pos,p.pos)<=5) || dangerousRoom(room,group)
            || !withinCombatBudget(cargo,hostiles)) continue;
        const resource = Object.keys(cargo.store).filter(r=>cargo.store[r]>=MIN_LOOT).sort((a,b)=>cargo.store[b]-cargo.store[a])[0];
        if (resource && worthLaunching(resource,Math.min(cargo.store[resource],capacity),bodies,boost)
            && StationLab.boostAble(home,boost)) return {cargo,group,resource,bodies};
    }
}

function exec() {
    if (!enabled()) return;
    let state = Memory.npcConvoy;
    let op = state?.op;
    if (op) {
        if (Game.time - op.start < 5 || Game.creeps[op.fighter] || Game.creeps[op.hauler]) return;
        delete state.op;
    }
    if (MIN_CPU || (global.isSaveCpu !== false && Game.cpu.bucket < MIN_BUCKET)) return;
    if (visibleBy?.tick === Game.time) {
        const home = Game.rooms[visibleBy.room], room = Game.rooms[TARGET_ROOM];
        const attempt = state?.until > Game.time ? state.attempted : undefined;
        if (room && observerReady(home) && home.observer.id === visibleBy.observerId) {
            const route = routeFor(home), p = plan(home,room,route,attempt);
            if (p) {
                state = Memory.npcConvoy || (Memory.npcConvoy = {});
                state.op = {start:Game.time,route,group:p.group,target:p.cargo.id,resource:p.resource,deadline:Game.time+p.cargo.ticksToLive-20};
                state.attempted=p.group; state.until=Game.time+p.cargo.ticksToLive+50;
                const task = (kind,spec) => [UtilsTask.taskData("npcConvoyIntercept",undefined,{kind,group:p.group,route}), ...StationLab.generatorBoostResTask(minerals(spec),home)];
                state.op.fighter=StationHive.trySpawn(home,home.name,p.bodies[0],"npcConvoy",task("fighter",FIGHTER));
                if (state.op.fighter) state.op.hauler=StationHive.trySpawn(home,home.name,p.bodies[1],"npcConvoy",task("hauler",HAULER));
                if (!state.op.hauler) state.op.returning=true;
                return;
            }
        }
    }
    // Regular observer results also qualify. If the normal rotation misses
    // this room, use one extra priority scan (never on an ineligible shard).
    if (Game.time < nextObserve) return;
    nextObserve=Game.time+RECHECK_INTERVAL;
    const home = Object.values(Game.rooms).filter(observerReady).sort((a,b)=>
        Game.map.getRoomLinearDistance(a.name,TARGET_ROOM)-Game.map.getRoomLinearDistance(b.name,TARGET_ROOM)).find(room=>routeFor(room));
    if (home) StationObserver.requestRoom(TARGET_ROOM,home.name,true);
}

function avoidPortals(room,matrix) {
    for(const p of portalPositions(room)) matrix.set(p.pos.x,p.pos.y,255);
    return matrix;
}
function moveLocal(creep,target,rangeGoal) {
    creep.moveTo(target,{range:rangeGoal,maxRooms:1,maxOps:600,reusePath:3,costCallback:(name,matrix)=>avoidPortals(creep.room,matrix)});
}
function dodge(creep,enemies,waitingForPickup) {
    const threats=enemies.filter(e=>(e.getActiveBodyparts(ATTACK)>0 && creep.pos.inRangeTo(e,2))
        || (waitingForPickup && e.getActiveBodyparts(RANGED_ATTACK)>0 && creep.pos.inRangeTo(e,3)));
    if (!threats.length) return 0;
    const flee=PathFinder.search(creep.pos,threats.map(e=>({pos:e.pos,range:waitingForPickup?4:3})),{flee:true,maxRooms:1,maxOps:400,
        roomCallback:()=>avoidPortals(creep.room,new PathFinder.CostMatrix())});
    if (!flee.path.length) return -1;
    creep.move(creep.pos.getDirectionTo(flee.path[0]));
    return 1;
}
function followRoute(creep, route, direction) {
    const index=route.indexOf(creep.room.name), next=index>=0 && route[index+direction];
    if (!next) return false;
    const exit=Game.map.findExit(creep.room.name,next);
    if (exit < 0) return false;
    const edge=creep.pos.findClosestByRange(exit);
    if (!edge) return false;
    if (creep.pos.isEqualTo(edge)) creep.move(exit);
    else moveLocal(creep,edge,0);
    return true;
}
function returnHome(creep, task) {
    if (Game.shard.name!==TARGET_SHARD) return; // never chase or use a portal to recover
    if (creep.room.name!==task.route[0]) { followRoute(creep,task.route,-1); return; }
    if (!creep.store.isEmpty()) {
        const target=[creep.room.storage,creep.room.terminal].find(s=>s?.my && s.store.getFreeCapacity()>0);
        const resource=Object.keys(creep.store).find(r=>creep.store[r]>0);
        if (target && resource && creep.transfer(target,resource)===ERR_NOT_IN_RANGE) moveLocal(creep,target,1);
        return;
    }
    creep.popTask().addTask(UtilsTask.taskData("recycleCreep"));
}
function inspectLoot(op,room) {
    const shot=op.lastShot;
    if (!shot || Game.time-shot.tick>15) return;
    return room.lookForAt(LOOK_STRUCTURES,shot.x,shot.y).find(s=>s.structureType===STRUCTURE_CONTAINER
        && !shot.previous.includes(s.id) && s.store?.[op.resource]>0);
}

Creep.prototype.npcConvoyIntercept = function () {
    const task=this.lastTask(), op=Memory.npcConvoy?.op;
    if (task.kind==="fighter" && this.hits<this.hitsMax) this.heal(this);
    if (!op || op.group!==task.group || op.returning || !enabled() || !rcl8(Game.rooms[task.route[0]])
        || MIN_CPU || this.ticksToLive <= RETURN_FLOOR+50*(task.route.length-1)) {
        if (op?.group===task.group) op.returning=true;
        return returnHome(this,task);
    }
    const isFighter=task.kind==="fighter";
    if (!fullyBoosted(this,isFighter?FIGHTER:HAULER)) { op.returning=true; return returnHome(this,task); }
    if (Game.time>=op.deadline && !op.loot) { op.returning=true; return returnHome(this,task); }
    const lastSafe=task.route[task.route.length-2];
    if (!isFighter) {
        if (!this.store.isEmpty()) { op.returning=true; return returnHome(this,task); }
        if (!op.loot && !Game.creeps[op.fighter] && Game.time-op.start>=5) { op.returning=true; return returnHome(this,task); }
        if (this.room.name===lastSafe) op.staged=true;
        const targetRoom=Game.rooms[TARGET_ROOM];
        if (!op.loot || !targetRoom || hostileCreeps(targetRoom).length || dangerousRoom(targetRoom,op.group)) {
            if (this.room.name===TARGET_ROOM) { op.returning=true; return returnHome(this,task); }
            if (!op.staged) followRoute(this,task.route,1);
            return;
        }
        if (this.room.name!==TARGET_ROOM) { followRoute(this,task.route,1); return; }
        const stash=Game.getObjectById(op.loot);
        if (!stash || stash.structureType!==STRUCTURE_CONTAINER || !(stash.store?.[op.resource]>0)) { op.returning=true; return; }
        if (this.withdraw(stash,op.resource)===ERR_NOT_IN_RANGE) moveLocal(this,stash,1);
        return;
    }
    if (!op.hauler || !Game.creeps[op.hauler]) { if (Game.time-op.start>=5) op.returning=true; return; }
    if (this.room.name!==TARGET_ROOM) { if (op.staged) followRoute(this,task.route,1); return; }
    const room=this.room;
    if (this.hits<this.hitsMax*0.65 || dangerousRoom(room,op.group)) { op.returning=true; return returnHome(this,task); }
    const cargo=Game.getObjectById(op.target);
    if (!cargo || cargo.pos.roomName!==TARGET_ROOM) {
        if (!op.loot) op.loot=inspectLoot(op,room)?.id;
        if (!op.loot || !Game.getObjectById(op.loot) || Game.time>op.deadline+120) op.returning=true;
        else if (dodge(this,hostileCreeps(room),true)<0) op.returning=true;
        return;
    }
    const enemies=hostileCreeps(room);
    if (convoyGroup(cargo)!==op.group || !withinCombatBudget(cargo,enemies)) { op.returning=true; return returnHome(this,task); }
    if (this.pos.inRangeTo(cargo,3) && this.rangedAttack(cargo)===OK) {
        op.lastShot={tick:Game.time,x:cargo.pos.x,y:cargo.pos.y,previous:cargo.pos.lookFor(LOOK_STRUCTURES).filter(s=>s.structureType===STRUCTURE_CONTAINER).map(s=>s.id)};
    }
    const moved=dodge(this,enemies,false);
    if (moved<0) { op.returning=true; return returnHome(this,task); }
    if (!moved && !this.pos.inRangeTo(cargo,3)) moveLocal(this,cargo,3);
};

// Independent, opt-in salvage. This never starts the E50S30 intercept or
// attacks the convoy: the scout confirms actual expiry and identifiable loot.
const SALVAGE_ORIGIN = "shard3";
const SALVAGE_TARGET = "shard2";
/**
 * 跨虫洞 salvage 路线档案（用户 2026-12-06 增加 E50S20）。
 * Memory.npcConvoySalvageProfileRoom 选当前目标房（缺省 E40S30），两片都要设。
 * 档案：home=出兵房、route=shard3 侧到虫洞房的路线、out=shard3 侧入口虫洞、
 * back=shard2 侧回程虫洞、wait=入口虫洞旁待命格（shard3 侧房间内）。
 */
const SALVAGE_PROFILES = {
    E40S30: {
        room: "E40S30", home: "E41S32",
        route: ["E41S32", "E40S32", "E40S31", "E40S30"],
        out: {shard: SALVAGE_ORIGIN, roomName: "E40S30", x: 14, y: 8},
        back: {shard: SALVAGE_TARGET, roomName: "E40S30", x: 30, y: 37},
        wait: [[11, 11], [10, 12], [12, 11], [11, 12]],
    },
    // shard3 E53S21(RCL8) → 虫洞 (22,5) → shard2 E50S20；回程虫洞坐标见 back。
    E50S20: {
        room: "E50S20", home: "E53S21",
        route: ["E53S21", "E53S20", "E52S20", "E51S20", "E50S20"],
        out: {shard: SALVAGE_ORIGIN, roomName: "E50S20", x: 22, y: 5},
        back: {shard: SALVAGE_TARGET, roomName: "E50S20", x: 4, y: 15},
        wait: [[19, 5], [20, 4], [20, 6], [21, 4], [21, 6]],
    },
};
const SALVAGE_DEFAULT_ROOM = "E40S30";
let SALVAGE_ROOM = "E40S30";
let SALVAGE_HOME = "E41S32";
let SALVAGE_ROUTE = SALVAGE_PROFILES.E40S30.route;
let SALVAGE_OUT = SALVAGE_PROFILES.E40S30.out;
let SALVAGE_BACK = SALVAGE_PROFILES.E40S30.back;
let SALVAGE_WAIT = SALVAGE_PROFILES.E40S30.wait;
/** 按 Memory.npcConvoySalvageProfileRoom 切换当前 salvage 目标（缺省 E40S30）。 */
function applySalvageProfile() {
    const name = Memory.npcConvoySalvageProfileRoom || SALVAGE_DEFAULT_ROOM;
    const profile = SALVAGE_PROFILES[name] || SALVAGE_PROFILES[SALVAGE_DEFAULT_ROOM];
    SALVAGE_ROOM = profile.room;
    SALVAGE_HOME = profile.home;
    SALVAGE_ROUTE = profile.route;
    SALVAGE_OUT = profile.out;
    SALVAGE_BACK = profile.back;
    SALVAGE_WAIT = profile.wait;
    return profile;
}
const SALVAGE_RETURN_TTL = 220;
const SALVAGE_LOOT_GRACE = 12;
const SALVAGE_STAGE_MAX_AGE_MS = 90000;
const SALVAGE_STAGE_REFRESH = 12;
const SALVAGE_STABLE_TICKS = 4;
// 自动任务：看到 NPC 批次后直接建任务，按 deathTick 倒推孵化窗口。
// 小队不会移动，车可以提前过洞在 E40S30 边缘等待（由 scout 的 stageHint 放行）。
// 实测 4 只 25C/25M：3 spawn 两轮 300 tick + 加速/行军/过洞约 250 tick，
// 650 留 100 tick 余量；900 会让强化车在无主房空等太久，增加被抢/被打风险。
const SALVAGE_AUTO_LEAD = 650;
const SALVAGE_INTEL_INTERVAL = 37;
const SALVAGE_INTEL_SCAN = 3;
const SALVAGE_INTEL_RESEND = 300;
const SALVAGE_INTEL_MIN_TTL = 250;
const SCOUT_WATCH_RETRY = 50;
let nextSalvageObserver = 0;
let nextSalvageIntel = 0;

/**
 * scouter 监视（用户 2026-11-29 / 11-30）：E40S30 / E50S30 是虫洞房间，
 * shard2 的 observer 还没建；先用 1-MOVE scouter 维持视野，observer 一旦
 * 可见就完全交给 observer（不再派 scouter）。scouter 只有 1500 tick 寿命，
 * 快老死时提前补一只，避免观察空窗；房间已有视野（scouter 到达/其他爬在）
 * 时不重复派。
 */
const SCOUT_WATCH_ROOMS = [
    {room: "E40S30", home: "E41S29", x: 25, y: 25},
    {room: "E50S30", home: "E51S29", x: 25, y: 25},
    // 用户 2026-12-06：shard2/E50S20 是另一条跨虫洞 salvage 路线，shard2 的
    // observer 看不到（E34S29 距离 16），用 1-MOVE scouter 维持视野供 intel 扫描。
    {room: "E50S20", home: "E48S19", x: 25, y: 25},
];

function execScoutWatch() {
    if (Game.shard.name !== TARGET_SHARD || !isCpuFeatureEnabled("scouter")) return;
    const state = Memory.npcConvoyScout || (Memory.npcConvoyScout = {});
    for (const watch of SCOUT_WATCH_ROOMS) {
        const home = Game.rooms[watch.home];
        if (!home || !home.my || !home.spawn || !home.spawn.length) continue;
        const prev = state[watch.room];
        const tracked = prev && typeof prev === "object" ? prev.name : undefined;
        const tracker = tracked && Game.creeps[tracked];
        if (Game.rooms[watch.room]) {
            // 有视野：observer 覆盖，或 scouter 还健康——都不需要再派。
            if (!tracker || (tracker.ticksToLive || 0) > 60) continue;
        } else if (tracker) continue;
        const lastTick = prev && typeof prev === "object" ? prev.tick : Number(prev);
        if (Number.isFinite(lastTick) && Game.time - lastTick < SCOUT_WATCH_RETRY) continue;
        // observer 能看就不用常驻 scouter（用户 2026-12-06）：E40S30 已在
        // E34S29 观测者的 10 房范围内，观测轮转看到 NPC 小队时
        // execSalvageIntel 照常投递 intel、由 shard3 建对应搬运任务。
        // 没有 observer 覆盖的房间（如 E50S30）继续用 1-MOVE scouter。
        if (typeof StationObserver !== "undefined" && StationObserver.requestRoom
            && StationObserver.requestRoom(watch.room, watch.home, true)) {
            state[watch.room] = {tick: Game.time, observer: true};
            continue;
        }
        // 空闲 spawn + 够付 50 能量才试：失败会置 spawnFailure，挡掉本 tick
        // 后续的 rescue/aid/mineral 孵化；不满足就静默等下一 tick。
        if (home.getEnergyAvailable() < 50) continue;
        if (!home.spawn.some(e => !e.spawning && (home.level == 8 || e.isActive()))) continue;
        const task = UtilsTask.taskOutView("scoutwatch:" + watch.room, watch.room,
            watch.x, watch.y, "goToPop");
        home.spawnFailure = false;
        const name = StationHive.trySpawn(home, home.name, [MOVE], "scouter", [task]);
        if (name) state[watch.room] = {tick: Game.time, name};
    }
}

function scaledMinerals(spec, count) {
    return Object.fromEntries(Object.entries(minerals(spec)).map(([r,q]) => [r, q * count]));
}

/**
 * 从可见房间里提取最值得回收的 NPC 批次（同组、静止、有 CARRY 与货物）。
 * 只返回一份 intel；shard2 时钟的 deathTick 供蠕虫两端各自换算。
 */
function convoyIntel(room) {
    const groups = Object.create(null);
    for (const creep of hostileCreeps(room)) {
        const id = convoyGroup(creep);
        if (!id || !creep.store || !creep.body.some(b => b.type === CARRY && b.hits > 0)) continue;
        if (!Number.isFinite(creep.ticksToLive) || creep.ticksToLive <= 0) continue;
        const used = creep.store.getUsedCapacity ? creep.store.getUsedCapacity() : 0;
        if (!used) continue;
        const g = groups[id] || (groups[id] = {id, cargo: [], totals: Object.create(null), ttl: 0});
        g.cargo.push(creep);
        g.ttl = Math.max(g.ttl, creep.ticksToLive);
        for (const r of Object.keys(creep.store)) {
            if (creep.store[r] > 0) g.totals[r] = (g.totals[r] || 0) + creep.store[r];
        }
    }
    let best;
    for (const g of Object.values(groups)) {
        if (!g.cargo.length || g.ttl < SALVAGE_INTEL_MIN_TTL || dangerousRoom(room, g.id)) continue;
        const resource = Object.keys(g.totals).sort((a,b) => g.totals[b] - g.totals[a])[0];
        if (!resource) continue;
        const cargo = g.cargo.filter(c => (c.store[resource] || 0) >= MIN_LOOT)
            .sort((a,b) => (b.store[resource] || 0) - (a.store[resource] || 0))
            .slice(0, SALVAGE_WAIT.length);
        if (!cargo.length) continue;
        const amount = cargo.reduce((n,c) => n + c.store[resource], 0);
        if (!worthLaunching(resource, amount, cargo.map(() => haulerBody()),
            scaledMinerals(HAULER, cargo.length))) continue;
        const intel = {
            id: g.id, shard: SALVAGE_TARGET, tick: Game.time, deathTick: Game.time + g.ttl,
            deathTicks: Object.fromEntries(cargo.map(c => [c.name, Game.time + c.ticksToLive])),
            ttl: g.ttl, resource, cargo: cargo.map(c => c.name),
            amounts: Object.fromEntries(cargo.map(c => [c.name, c.store[resource]])),
        };
        if (!best || intel.ttl < best.ttl) best = intel;
    }
    return best;
}

function publishSalvageIntel(intel) {
    const sent = Memory.npcConvoyIntel || (Memory.npcConvoyIntel = {});
    const last = sent[intel.id];
    if (last && last.resource === intel.resource && last.deathTick === intel.deathTick
        && last.cargo.join() === intel.cargo.join()
        && Game.time - last.tick < SALVAGE_INTEL_RESEND) return;
    for (const id of Object.keys(sent)) {
        if (Game.time - (sent[id].tick || 0) > 3000) delete sent[id];
    }
    sent[intel.id] = {tick: Game.time, deathTick: intel.deathTick,
        resource: intel.resource, cargo: intel.cargo};
    ManagerCrossShard.addCrossShardRequest(SALVAGE_ORIGIN,
        {func: "npcConvoySalvageAuto", data: intel},
        "npcConvoySalvageAuto:" + intel.id + ":" + Game.time);
}

/**
 * shard2 侧侦察：房间有视野（scouter/observer/过洞的回收爬）就扫描并投递
 * intel；没有视野就向任意可用 observer 申请观测（有 observer 后自动切换）。
 */
function execSalvageIntel() {
    // 回收不依赖同 shard 拦截的 npcConvoy 开关（shard2 上该开关是 opt-in，
    // 默认关闭）；只要开了跨 shard 通道就能自动建任务。
    if (Game.shard.name !== SALVAGE_TARGET || MIN_CPU
        || !isCpuFeatureEnabled("crossShard")
        || !global.ManagerCrossShard) return;
    applySalvageProfile();
    const room = Game.rooms[SALVAGE_ROOM];
    if (!room) {
        if (Game.time < nextSalvageObserver) return;
        nextSalvageObserver = Game.time + SALVAGE_INTEL_INTERVAL;
        const home = Object.values(Game.rooms).filter(observerReady)
            .sort((a,b) => Game.map.getRoomLinearDistance(a.name, SALVAGE_ROOM)
                - Game.map.getRoomLinearDistance(b.name, SALVAGE_ROOM))[0];
        if (home && global.StationObserver) StationObserver.requestRoom(SALVAGE_ROOM, home.name, true);
        return;
    }
    if (Game.time < nextSalvageIntel) return;
    nextSalvageIntel = Game.time + SALVAGE_INTEL_SCAN;
    const intel = convoyIntel(room);
    if (intel) publishSalvageIntel(intel);
}


function salvageDamageBuffer(creep) {
    if (creep.getActiveBodyparts(RANGED_ATTACK) > 0) return 4;
    return creep.getActiveBodyparts(ATTACK) > 0 ? 2 : 0;
}

function salvageField(room, task) {
    const cache = room._salvageField;
    if (cache?.tick === Game.time && cache.id === task.id) return cache;
    const hostiles = hostileCreeps(room);
    const convoy = hostiles.filter(c => convoyGroup(c) === task.id);
    // 实测（2026-11-30，W 侧批次）：护送队不会主动攻击没有攻击性的爬 ——
    // 1-MOVE scout 贴身 (47,20) 站在 cargo 旁 22+ tick，hits 100/100，
    // actionLog 全空。所以健康的护送队不参与威胁/寻路封锁，车可以贴墓碑。
    // 一旦 convoy 任意成员掉血，说明有人在开战，护送队可能反击，恢复避让。
    const engaged = convoy.some(c => c.hits < c.hitsMax);
    const threats = hostiles.map(c => ({pos:c.pos, range:salvageDamageBuffer(c), expected:convoy.includes(c)}))
        .filter(t => t.range && (!t.expected || engaged));
    // Unarmed looters may compete for loot but cannot directly attack. Their
    // tiles are still blocked. Never pre-stage through armed foreign players.
    const blocked = !!(room.controller?.owner || room.find(FIND_HOSTILE_POWER_CREEPS).length
        || room.find(FIND_HOSTILE_STRUCTURES,{filter:s => s.structureType === STRUCTURE_TOWER}).length
        || threats.some(t => !t.expected));
    const cargo = convoy.filter(c => task.cargo.includes(c.name) && c.store?.[task.resource] > 0);
    return room._salvageField = {tick:Game.time,id:task.id,blocked,engaged,convoy,threats,cargo};
}

function salvageThreatened(field, pos) {
    return field.threats.some(t => range(t.pos,pos) <= t.range);
}

function salvageSafeMatrix(room, field) {
    if (field.matrix) return field.matrix;
    const matrix = avoidPortals(room,new PathFinder.CostMatrix());
    for (const s of room.find(FIND_STRUCTURES)) {
        if (OBSTACLE_OBJECT_TYPES.includes(s.structureType)
            || (s.structureType === STRUCTURE_RAMPART && !s.my && !s.isPublic)) matrix.set(s.pos.x,s.pos.y,255);
    }
    for (const c of room.find(FIND_CREEPS)) matrix.set(c.pos.x,c.pos.y,255);
    for (const t of field.threats) {
        for (let x=Math.max(t.pos.x-t.range,0);x<=Math.min(t.pos.x+t.range,49);x++)
            for (let y=Math.max(t.pos.y-t.range,0);y<=Math.min(t.pos.y+t.range,49);y++) matrix.set(x,y,255);
    }
    return field.matrix = matrix;
}

function salvageSearch(room, field, start, goals) {
    if (!goals.length) return;
    const matrix = salvageSafeMatrix(room,field);
    const result = PathFinder.search(start,goals,{maxRooms:1,maxOps:700,plainCost:2,swampCost:5,
        roomCallback:name => name === room.name ? matrix : false});
    if (!result.incomplete && result.path.every(p => matrix.get(p.x,p.y) < 255)) return result.path;
}

function salvageNearCargo(room, field, start, cargo, scout=false) {
    if (salvageThreatened(field,start)) return;
    let matrix, terrain;
    const minRange = scout ? 2 : 1;
    const onPortal = portalPositions(room).some(p => range(p.pos,start) === 0);
    // Prefer an adjacent square, then expand only if no safe path exists.
    for (let distance=minRange;distance<=5;distance++) {
        if (!onPortal && range(start,cargo.pos) >= minRange && range(start,cargo.pos) <= distance) return [];
        matrix ??= salvageSafeMatrix(room,field);
        terrain ??= Game.map.getRoomTerrain(room.name);
        const goals = [];
        for (let x=Math.max(1,cargo.pos.x-distance);x<=Math.min(48,cargo.pos.x+distance);x++) {
            for (let y=Math.max(1,cargo.pos.y-distance);y<=Math.min(48,cargo.pos.y+distance);y++) {
                if (range({x,y},cargo.pos)<minRange || matrix.get(x,y)>=255 || terrain.get(x,y)===TERRAIN_MASK_WALL) continue;
                goals.push({pos:new RoomPosition(x,y,room.name),range:0});
            }
        }
        const path = salvageSearch(room,field,start,goals);
        if (path) return path;
    }
}

function salvageMoveStep(creep, path) {
    if (path?.length) creep.move(creep.pos.getDirectionTo(path[0]));
}

function salvagePark(creep, task, field, cargo, scout=false) {
    const zone = `${cargo.name}:${cargo.pos.x}:${cargo.pos.y}:` + field.threats.map(t => `${t.pos.x}/${t.pos.y}/${t.range}`).join(";");
    const park = task.stagePark;
    if (park?.zone === zone && range(creep.pos,park) === 0) return true;
    const path = salvageNearCargo(creep.room,field,creep.pos,cargo,scout);
    if (!path) return false;
    const destination = path.at(-1) || creep.pos;
    task.stagePark = {zone,x:destination.x,y:destination.y};
    salvageMoveStep(creep,path);
    return true;
}

function salvageAvoidDanger(creep, field) {
    if (!salvageThreatened(field,creep.pos)) return false;
    const matrix = salvageSafeMatrix(creep.room,field);
    const result = PathFinder.search(creep.pos,field.threats.map(t => ({pos:t.pos,range:t.range + 1})),
        {flee:true,maxRooms:1,maxOps:450,roomCallback:() => matrix});
    const step = result.path[0];
    if (step && matrix.get(step.x,step.y) < 255) salvageMoveStep(creep,[step]);
    return true;
}

function salvageStageCurrent(data) {
    const age = Date.now() - data?.observedAt;
    return age >= 0 && age <= SALVAGE_STAGE_MAX_AGE_MS;
}

function salvageStageReceived(data) {
    const cfg = Memory.npcConvoySalvage;
    if (Game.shard.name !== SALVAGE_ORIGIN || !cfg || cfg.id !== data?.id || data.shard !== SALVAGE_TARGET
        || !Number.isSafeInteger(data.tick) || data.tick >= cfg.deathTick || !salvageStageCurrent(data)
        || !Array.isArray(data.slots) || !data.slots.length || data.slots.some(s => !cfg.cargo.includes(s))) return false;
    if (!cfg.stageHint || data.tick > cfg.stageHint.tick)
        cfg.stageHint = {tick:data.tick,observedAt:data.observedAt,slots:data.slots};
    return true;
}

function salvageScoutStage(creep, task, field) {
    const sample = field.convoy.map(c => `${c.name}:${c.pos.x}:${c.pos.y}:${salvageDamageBuffer(c)}`).sort().join(";");
    if (task.stageSample !== sample) {
        task.stageSample = sample;
        task.stageSince = Game.time;
        return;
    }
    if (Game.time - task.stageSince < SALVAGE_STABLE_TICKS) return;
    const cargo = field.cargo[0];
    if (!cargo) return;
    if (Game.time < task.deathTick && Game.time - (task.stagePublished ?? -Infinity) >= SALVAGE_STAGE_REFRESH) {
        const back = portalPositions(creep.room).find(p => p.pos.x === SALVAGE_BACK.x
            && p.pos.y === SALVAGE_BACK.y && p.destination?.shard === SALVAGE_ORIGIN);
        if (!back || (Number.isFinite(back.ticksToDecay)
            && back.ticksToDecay <= task.deathTick - Game.time + SALVAGE_RETURN_TTL)) return;
        const landing = back.pos;
        const slots = field.cargo.filter(c => salvageNearCargo(creep.room,field,landing,c)).map(c => c.name);
        task.stagePublished = Game.time;
        if (slots.length) ManagerCrossShard.addCrossShardRequest(SALVAGE_ORIGIN,{
            func:"npcConvoySalvageStage",data:{id:task.id,shard:SALVAGE_TARGET,tick:Game.time,observedAt:Date.now(),slots},
        },`npcConvoySalvageStage:${task.id}:${Game.time}`);
    }
    salvagePark(creep,task,field,cargo,true);
}

function salvageLoot(room, task) {
    return room.find(FIND_TOMBSTONES).filter(t => task.cargo.includes(t.creep?.name)
        && t.store?.[task.resource] > 0);
}

function salvageReady(data) {
    const cfg = Memory.npcConvoySalvage;
    if (Game.shard.name !== SALVAGE_ORIGIN || !cfg || cfg.id !== data?.id
        || data.shard !== SALVAGE_TARGET || !(data.tick >= cfg.deathTick)
        || !Array.isArray(data.available) || !data.available.length
        || data.available.some(name => !cfg.cargo.includes(name))) return false;
    if (!cfg.ready) cfg.ready = {tick:data.tick, seenAt:Game.time, available:data.available};
    return true;
}

function salvageReadyAcknowledged(request) {
    const data = request?.data;
    if (Game.shard.name !== SALVAGE_TARGET || !data?.scout) return;
    const task = Game.creeps[data.scout]?.lastTask();
    if (task?.taskName === "npcConvoySalvage" && task.slot === "scout"
        && task.id === data.id && task.readySent !== undefined) task.readyAcknowledged = true;
}

function validSalvage(cfg) {
    return !!(cfg && typeof cfg.id === "string" && /^[a-f\d]{24}$/.test(cfg.id)
        && Number.isSafeInteger(cfg.deathTick) && Number.isSafeInteger(cfg.launchUntil)
        && typeof cfg.resource === "string" && Array.isArray(cfg.cargo)
        && cfg.cargo.length > 0 && cfg.cargo.length <= SALVAGE_WAIT.length
        && new Set(cfg.cargo).size === cfg.cargo.length
        && cfg.cargo.every(n => typeof n === "string" && n.startsWith("creep"+cfg.id+"_")));
}

function validSalvageIntel(data) {
    return !!(data && typeof data.id === "string" && /^[a-f\d]{24}$/.test(data.id)
        && data.shard === SALVAGE_TARGET && typeof data.resource === "string" && data.resource
        && Number.isSafeInteger(data.tick) && Number.isSafeInteger(data.deathTick)
        && data.deathTick > data.tick
        && Array.isArray(data.cargo) && data.cargo.length > 0
        && data.cargo.length <= SALVAGE_WAIT.length
        && new Set(data.cargo).size === data.cargo.length
        && data.cargo.every(n => typeof n === "string" && n.startsWith("creep"+data.id+"_"))
        && (!data.deathTicks || data.cargo.every(n => Number.isSafeInteger(data.deathTicks[n]))));
}

function salvageMissionDone(cfg) {
    return !!(cfg && cfg.ready && Array.isArray(cfg.cargo)
        && cfg.cargo.every(slot => cfg.finished && Number.isFinite(cfg.finished[slot])));
}

/**
 * shard3 侧自动建任务（power bank 式：观测即创建，无需人工写 Memory）。
 * deathTick 用 shard2 时钟（爬在 shard2 上按它判断过期）；launchAt/launchUntil
 * 用 shard3 时钟（孵化发生在 shard3）。intel 里的 ttl 是剩余 tick，两 shard
 * 同时正常推进时可直接换算。每个 cargo 另有精确的 deathTicks，先死先抢。
 */
function salvageAuto(data) {
    applySalvageProfile();
    if (Game.shard.name !== SALVAGE_ORIGIN || !validSalvageIntel(data)) return false;
    const cfg = Memory.npcConvoySalvage;
    if (cfg && cfg.id !== data.id && !salvageMissionDone(cfg)
        && Game.time < (cfg.expiresAt || cfg.launchUntil || 0)) {
        // 上一批还在任务窗口里，先不覆盖；下一批 intel 会再投递。
        return true;
    }
    const ttl = data.deathTick - data.tick;
    const same = cfg && cfg.id === data.id;
    const deathTicks = data.deathTicks
        ? Object.fromEntries(Object.entries(data.deathTicks)
            .filter(([name]) => data.cargo.includes(name)))
        : (same && cfg.deathTicks ? cfg.deathTicks : undefined);
    const next = {
        id: data.id, deathTick: deathTicks ? Math.min(...Object.values(deathTicks)) : data.deathTick,
        auto: true,
        launchAt: Math.max(Game.time, Game.time + ttl - SALVAGE_AUTO_LEAD),
        launchUntil: Game.time + ttl + 200,
        expiresAt: Game.time + ttl + 400,
        resource: data.resource,
        cargo: data.cargo.slice(0, SALVAGE_WAIT.length),
        intel: {tick: data.tick, observedAt: Date.now()},
    };
    if (deathTicks) next.deathTicks = deathTicks;
    if (same) {
        for (const key of ["units","crossed","finished","ready","stageHint","staged","unboosted"]) {
            if (cfg[key]) next[key] = cfg[key];
        }
        next.launchUntil = Math.max(next.launchUntil, cfg.launchUntil || 0);
        next.expiresAt = Math.max(next.expiresAt, cfg.expiresAt || 0);
        if (!next.deathTicks && cfg.deathTicks) next.deathTicks = cfg.deathTicks;
    }
    Memory.npcConvoySalvage = next;
    global.Logger?.log?.("npcConvoySalvage", "auto mission " + data.id + " ttl=" + ttl
        + " cargo=" + next.cargo.length + " " + data.resource);
    return true;
}

function execSalvage() {
    applySalvageProfile();
    const cfg = Memory.npcConvoySalvage;
    if (Game.shard.name !== SALVAGE_ORIGIN || !validSalvage(cfg) || Game.time > cfg.launchUntil
        || !isCpuFeatureEnabled("crossShard") || MIN_CPU) return;
    if (Number.isFinite(cfg.launchAt) && Game.time < cfg.launchAt) return;
    const room = Game.rooms[SALVAGE_HOME];
    if (!rcl8(room) || !room.storage) return;
    const units = cfg.units || (cfg.units = {});
    for (const slot of ["scout",...cfg.cargo]) {
        const current = units[slot];
        if (current) {
            // 跨 shard 后 origin 上 Game.creeps 查不到，不能当成死亡重复孵：
            // crossed 在过洞那一刻写进 cfg。仍在本 shard 队列里的名字也算活着。
            const alive = Game.creeps[current]
                || room.spawn.some(s => s.spawning && s.spawning.name === current);
            const delivered = slot === "scout" ? !!cfg.ready : cfg.finished?.[slot] !== undefined;
            if (alive || delivered || cfg.crossed?.[slot]) continue;
            delete units[slot];
        }
        if (!room.spawn.some(s => !s.spawning && !room.spawnedMap?.[s.id] && s.isActive())) continue;
        const scout = slot === "scout";
        const body = scout ? [MOVE] : haulerBody();
        if ((room.currentEnergyAvailable ?? room.energyAvailable) < Utils.getBodyEnergyNeed(body)) continue;
        const boost = scout ? undefined : minerals(HAULER);
        if (boost && (!global.StationLab || !StationLab.boostAble(room,boost))) continue;
        const task = UtilsTask.taskData("npcConvoySalvage",undefined,{
            id:cfg.id, slot, cargo:cfg.cargo, resource:cfg.resource,
            deathTick:cfg.deathTicks?.[slot] ?? cfg.deathTick,
        });
        const boostTasks = boost ? StationLab.generatorBoostResTask(boost,room) : [];
        room.spawnFailure = false;
        const name = StationHive.trySpawn(room,room.name,body,"npcSalvage",[task,...boostTasks]);
        if (name) units[slot] = name;
    }
}

function salvageCross(creep, from, destination) {
    const portal = portalPositions(creep.room).find(p => p.pos.x === from.x && p.pos.y === from.y
        && p.destination?.shard === destination);
    if (!portal) return false;
    creep.addTask(UtilsTask.taskData("moveCrossShardByPath",undefined,{
        path:[from], expectedDestShard:destination, peaceful:true,
    }));
    creep.execLastTask();
    return true;
}

function salvageUnboost(creep,task) {
    const room = creep.room;
    const labs = (room.lab || []).filter(lab => lab.my && lab.isActive()
        && !lab.cooldown && !lab._used);
    if (!labs.length) return;
    // Prefer the unboost container so the refunded boost goes straight into
    // the container. Use another lab if the dedicated berth is unavailable.
    const berth = global.StationLab?.getUnboostContainer?.(room);
    const atBerth = berth && creep.pos.isEqualTo(berth);
    const canUseBerth = berth && labs.some(lab => lab.pos.isNearTo(berth));
    if (canUseBerth && !atBerth && !room._salvageBerthClaimed
        && !berth.pos.lookFor(LOOK_CREEPS).length) {
        room._salvageBerthClaimed = true;
        return moveLocal(creep,berth,0);
    }
    const target = labs.find(lab => creep.pos.isNearTo(lab));
    if (!target) return moveLocal(creep,creep.pos.findClosestByRange(labs) || labs[0],1);
    if (target.unboostCreep(creep) === OK) {
        target._used = true;
        task.unboostAt = Game.time;
    }
}

function salvageReturn(creep,task) {
    task.returning = true;
    if (Game.shard.name === SALVAGE_TARGET && creep.room.name === SALVAGE_ROOM) {
        const field = salvageField(creep.room,task);
        if (field.threats.length) {
            if (salvageAvoidDanger(creep,field)) return;
            const portal = new RoomPosition(SALVAGE_BACK.x,SALVAGE_BACK.y,SALVAGE_ROOM);
            if (salvageThreatened(field,portal)) return;
            if (range(creep.pos,portal) > 1) {
                return salvageMoveStep(creep,salvageSearch(creep.room,field,creep.pos,[{pos:portal,range:1}]));
            }
        }
        return salvageCross(creep,SALVAGE_BACK,SALVAGE_ORIGIN);
    }
    if (Game.shard.name !== SALVAGE_ORIGIN) return;
    if (creep.room.name !== SALVAGE_HOME) return followRoute(creep,SALVAGE_ROUTE,-1);
    // Unload before changing carry capacity, including any refunded boost
    // picked up on the way out. Only the actual loot counts as delivered.
    const resource = creep.store[task.resource] > 0 ? task.resource
        : Object.keys(creep.store).find(key => typeof creep.store[key] === "number" && creep.store[key] > 0);
    const amount = creep.store[resource] || 0;
    if (amount) {
        const target = [creep.room.storage,creep.room.terminal].find(o => o?.my && o.store.getFreeCapacity(resource) > 0);
        if (!target) return;
        const deliver = Math.min(amount,target.store.getFreeCapacity(resource));
        const result = creep.transfer(target,resource,deliver);
        if (result === ERR_NOT_IN_RANGE) moveLocal(creep,target,1);
        else if (result === OK && resource === task.resource) task.delivered = (task.delivered || 0) + deliver;
        return;
    }
    if (creep.body.some(part => part.boost)) return salvageUnboost(creep,task);
    if (task.unboostAt && !task.checkedBoostDrop) {
        // Containers catch the refund automatically. Pick up any overflow
        // (or the refund from a fallback lab on an ordinary tile).
        const drop = creep.pos.lookFor(LOOK_RESOURCES).find(r => r.resourceType === CARGO_BOOST && r.amount > 0);
        task.checkedBoostDrop = true;
        if (drop && creep.pickup(drop) === OK) return;
    }
    const cfg = Memory.npcConvoySalvage;
    if (cfg?.id === task.id && task.slot !== "scout") {
        // 重复 crew/晚到的空车不能把已交付的 5000 覆盖成 0。
        (cfg.finished || (cfg.finished = {}))[task.slot] =
            Math.max(cfg.finished?.[task.slot] || 0, task.delivered || 0);
        if (task.unboostAt) (cfg.unboosted || (cfg.unboosted = {}))[task.slot] = Game.time;
    }
    creep.popTask().addTask(UtilsTask.taskData("recycleCreep"));
}

Creep.prototype.npcConvoySalvage = function () {
    applySalvageProfile();
    const task = this.lastTask(), scout = task.slot === "scout", shard = Game.shard.name;
    const cfg = shard === SALVAGE_ORIGIN ? Memory.npcConvoySalvage : undefined;
    if (scout && ((cfg?.ready && cfg.id === task.id)
        || (shard === SALVAGE_TARGET && task.readyAcknowledged))) return this.suicide();
    const scoutAwaitingAck = scout && shard === SALVAGE_TARGET && task.readySent !== undefined;
    if (task.returning || (this.ticksToLive <= SALVAGE_RETURN_TTL && !scoutAwaitingAck)) return salvageReturn(this,task);
    if (shard === SALVAGE_ORIGIN) {
        if (cfg?.id !== task.id || !isCpuFeatureEnabled("crossShard")) return salvageReturn(this,task);
        if (!scout && (!fullyBoosted(this,HAULER) || this.store.getCapacity() < 5000)) {
            // The boost task can pop immediately after issuing the intent.
            // Recheck the next snapshot before rejecting the hauler at home.
            if (this.room.name === SALVAGE_HOME) {
                task.boostCheckStarted ??= Game.time;
                if (Game.time <= task.boostCheckStarted + 2) return;
            }
            return salvageReturn(this,task);
        }
        if (this.room.name !== SALVAGE_ROOM) return followRoute(this,SALVAGE_ROUTE,1);
        if (scout || cfg.ready?.available.includes(task.slot)) {
            if (salvageCross(this,SALVAGE_OUT,SALVAGE_TARGET))
                (cfg.crossed || (cfg.crossed = {}))[task.slot] = Game.time;
            return;
        }
        if (cfg.ready) return salvageReturn(this,task);
        if (salvageStageCurrent(cfg.stageHint) && cfg.stageHint.slots.includes(task.slot)) {
            if (salvageCross(this,SALVAGE_OUT,SALVAGE_TARGET))
                (cfg.crossed || (cfg.crossed = {}))[task.slot] = Game.time;
            return;
        }
        const slot = SALVAGE_WAIT[task.cargo.indexOf(task.slot)];
        if (!slot) return salvageReturn(this,task);
        const wait = new RoomPosition(slot[0],slot[1],SALVAGE_ROOM);
        if (!this.pos.isEqualTo(wait)) moveLocal(this,wait,0);
        else if (!cfg.staged?.[task.slot]) (cfg.staged || (cfg.staged = {}))[task.slot] = Game.time;
        return;
    }
    if (shard !== SALVAGE_TARGET || this.room.name !== SALVAGE_ROOM) return;
    const field = salvageField(this.room,task);
    if (field.blocked) return salvageReturn(this,task);
    if (salvageAvoidDanger(this,field)) return;
    // 每个 cargo 用自己的 deathTick：先死的先抢，不等整队（其他玩家会抢）。
    const safe = Game.time >= task.deathTick;
    if (scout) {
        if (safe && !scoutAwaitingAck) {
            const available = salvageLoot(this.room,task).map(t => t.creep.name);
            if (available.length && ManagerCrossShard.addCrossShardRequest(SALVAGE_ORIGIN,{
                func:"npcConvoySalvageReady",callBack:"npcConvoySalvageReadyAcknowledged",
                data:{id:task.id,shard:SALVAGE_TARGET,tick:Game.time,available,scout:this.name},
            },"npcConvoySalvage:"+task.id)) task.readySent = Game.time;
        }
        if (task.readySent !== undefined) return;
        if (field.cargo.length) return salvageScoutStage(this,task,field);
        const wait = new RoomPosition(24,43,SALVAGE_ROOM);
        if (!this.pos.inRangeTo(wait,1)) moveLocal(this,wait,1);
        return;
    }
    if ((this.store[task.resource] || 0) > 0) return salvageReturn(this,task);
    if (!safe) {
        const cargo = field.cargo.find(c => c.name === task.slot);
        if (!cargo) {
            if (Game.time >= task.deathTick - 1 && Game.time <= task.deathTick + 2) return;
            return salvageReturn(this,task);
        }
        if (Game.time > task.deathTick + 2) return salvageReturn(this,task);
        if (!salvagePark(this,task,field,cargo)) return salvageReturn(this,task);
        return;
    }
    const stash = salvageLoot(this.room,task).find(t => t.creep.name === task.slot);
    if (!stash) {
        // 墓碑在死亡 tick 末才落地；给几 tick 宽限，过期才回家。
        if (Game.time <= task.deathTick + SALVAGE_LOOT_GRACE) return;
        return salvageReturn(this,task);
    }
    if (this.withdraw(stash,task.resource) === ERR_NOT_IN_RANGE) moveLocal(this,stash,1);
};

// ── 同 shard 本地 salvage（用户 2026-12-04）─────────────────────────────
// E30S30 这类无主房出现 system 补给车队（cargo 到期掉 5,000 XGH2O 墓碑）时，
// 就近主房（E34S29）直接派 HAULER 去贴身等 deathTick、抢完运回，不走跨 shard
// 的 intel/portal 链路。护送队不会攻击没有攻击性的爬（salvageField 实测注记），
// 所以搬运工可以贴墓碑。观察房无 observer，由 moveto scouter 维持视野。
const LOCAL_MAX_HAULERS = 4;
const LOCAL_LEAD = 350;

function localHaulerBody() { return haulerBody(); }
function localPlainBody() { return haulerBody(); }

/** 本地车队 intel：与 convoyIntel 同口径，但允许场上有「无武装外来者」（抢货的搬运工打不了我们）。 */
function localConvoyIntel(room) {
    const groups = Object.create(null);
    for (const creep of hostileCreeps(room)) {
        const id = convoyGroup(creep);
        if (!id || !creep.store || !creep.body.some(b => b.type === CARRY && b.hits > 0)) continue;
        if (!Number.isFinite(creep.ticksToLive) || creep.ticksToLive <= 0) continue;
        if (!creep.store.getUsedCapacity || !creep.store.getUsedCapacity()) continue;
        const g = groups[id] || (groups[id] = {id, cargo: [], totals: Object.create(null), ttl: Infinity});
        g.cargo.push(creep);
        g.ttl = Math.min(g.ttl, creep.ticksToLive);
        for (const r of Object.keys(creep.store)) if (creep.store[r] > 0) g.totals[r] = (g.totals[r] || 0) + creep.store[r];
    }
    const armed = hostileCreeps(room).some(h => !convoyGroup(h)
        && (h.getActiveBodyparts(ATTACK) > 0 || h.getActiveBodyparts(RANGED_ATTACK) > 0));
    if (armed || room.controller?.owner) return;
    let best;
    for (const g of Object.values(groups)) {
        if (!g.cargo.length || !Number.isFinite(g.ttl)) continue;
        // 本地 salvage 只收系统补给车队的 XGH2O；其他资源（尤其 energy）
        // 不是该任务的目标，避免普通墓碑/掉落误触发。
        const resource = (g.totals[NPC_CONVOY_RESOURCE] || 0) > 0 ? NPC_CONVOY_RESOURCE : null;
        if (!resource) continue;
        // 容量要按**整个车队**的 XGH2O 总量算，不能被 4 只搬运上限截断；
        // 4 只是同时派发数，墓碑过滤/loot 需要保留全部 cargo 名字。
        const groupCargo = g.cargo.filter(c => (c.store[resource] || 0) > 0)
            .sort((a, b) => (b.store[resource] || 0) - (a.store[resource] || 0));
        if (!groupCargo.length) continue;
        const amount = groupCargo.reduce((n, c) => n + (c.store[NPC_CONVOY_RESOURCE] || 0), 0);
        const first = groupCargo[0];
        const intel = {
            id: g.id, resource, amount,
            roomName: room.name, x: first.pos.x, y: first.pos.y,
            deathTick: Game.time + g.ttl,
            deathTicks: Object.fromEntries(groupCargo.map(c => [c.name, Game.time + c.ticksToLive])),
            cargo: groupCargo.map(c => c.name),
        };
        if (!best || intel.deathTick < best.deathTick) best = intel;
    }
    return best;
}

function localSystemTombstones(room) {
    return room.find(FIND_TOMBSTONES).filter(t =>
        t.store && (t.store[NPC_CONVOY_RESOURCE] || 0) > 0
        && isSystemCargoName(t.creep && t.creep.name));
}

function localLootLeft(room, task) {
    if (room.find(FIND_TOMBSTONES).some(t => t.store && (t.store[task.resource] || 0) > 0
        && (!task.cargo || !task.cargo.length || task.cargo.includes(t.creep?.name)))) return true;
    if (room.find(FIND_DROPPED_RESOURCES).some(d => d.resourceType === task.resource && d.amount > 0)) return true;
    return false;
}

function localSalvageReturn(creep, task) {
    const home = Game.rooms[task.home];
    const room = Game.rooms[task.room];
    if (!home) return;
    if (creep.room.name !== task.home) return creep.moveTo(new RoomPosition(25, 25, task.home), {reusePath: 30, maxRooms: 16});
    const resource = task.resource;
    const amount = creep.store[resource] || 0;
    const target = [home.terminal, home.storage].find(o => o && o.my && o.store.getFreeCapacity(resource) > 0);
    if (amount > 0 && target) {
        const r = creep.transfer(target, resource);
        if (r === ERR_NOT_IN_RANGE) creep.moveTo(target, {reusePath: 10});
        return;
    }
    // 卸空且窗口还在、房里还有货、寿命够跑完下一趟 → 再跑一趟；
    // 剩不足 800 tick 的空车直接回收（往返一趟约 700~900 tick，半路老死等于白死）。
    if (Game.time < (task.expires || 0) && room && localLootLeft(room, task)
        && creep.ticksToLive > 800)
        return creep.moveTo(new RoomPosition(25, 25, task.room), {reusePath: 30, maxRooms: 16});
    creep.popTask().addTask(UtilsTask.taskData("recycleCreep"));
}

function localSalvageTick(creep, task) {
    // 旧版本可能留下了 resource=energy / cargo=[] 的误任务；只认系统 cargo
    // 的 XGH2O 战利品，其余一律回主房回收。
    if (!task) return;
    if (task.flagName && !Game.flags[task.flagName]
        && Game.time > (task.createdTick || 0) + 5)
        return localSalvageReturn(creep, task);
    if (task.resource !== NPC_CONVOY_RESOURCE || !Array.isArray(task.cargo)
        || !task.cargo.length || !task.cargo.every(isSystemCargoName))
        return localSalvageReturn(creep, task);
    const room = Game.rooms[task.room];
    const full = creep.store.getFreeCapacity() < 50;
    if (full || Game.time > (task.expires || 0) || creep.ticksToLive <= 500)
        return localSalvageReturn(creep, task);
    if (!room) return creep.moveTo(new RoomPosition(25, 25, task.room), {reusePath: 30, maxRooms: 16});
    const field = salvageField(room, task);
    if (field.blocked) return localSalvageReturn(creep, task);
    if (salvageAvoidDanger(creep, field)) return;
    if (Game.time < task.deathTick) {
        // 贴身等：跟着自己 slot 的 cargo（没有 slot 就跟着任意一只有货的）
        const cargo = field.cargo.find(c => c.name === task.slot) || field.cargo[0];
        if (!cargo) return;
        if (!salvagePark(creep, task, field, cargo)) return localSalvageReturn(creep, task);
        return;
    }
    // 到期：抢墓碑（自己 slot 优先，其次任意）与掉落
    const tombs = room.find(FIND_TOMBSTONES).filter(t => t.store && (t.store[task.resource] || 0) > 0
        && (!task.cargo || !task.cargo.length || task.cargo.includes(t.creep?.name)));
    const stash = tombs.find(t => t.creep?.name === task.slot)
        || tombs.sort((a, b) => a.store[task.resource] - b.store[task.resource])[0];
    const drop = !stash && room.find(FIND_DROPPED_RESOURCES, {filter: d => d.resourceType === task.resource && d.amount > 0})[0];
    const loot = stash || drop;
    if (!loot) {
        if (Game.time <= task.deathTick + SALVAGE_LOOT_GRACE + 50) return;
        return localSalvageReturn(creep, task);
    }
    const r = drop && !stash ? creep.pickup(drop) : creep.withdraw(stash, task.resource);
    if (r === ERR_NOT_IN_RANGE) moveLocal(creep, loot, 1);
}

Creep.prototype.npcConvoySalvageLocal = function () {
    return localSalvageTick(this, this.lastTask());
};

/**
 * 本地 salvage 调度：Memory.npcConvoyLocalWatch = [{room, home}, ...]。
 * 有视野才决策；死亡前 LOCAL_LEAD+行军时间派第一波，之后随死随补；
 * 窗口 n 内每 pass 最多补 1 只（不抢正常 economy 的 spawn）。
 */
function localFlagName(home, room) {
    return "npcConvoy_" + home + "_" + room;
}

function ensureLocalFlag(w, intel) {
    const name = localFlagName(w.home, w.room);
    let flag = Game.flags[name];
    if (!flag && intel && Number.isFinite(intel.x) && Number.isFinite(intel.y)) {
        try { new RoomPosition(intel.x, intel.y, intel.roomName || w.room).createFlag(name); } catch (e) { /* next scan */ }
        flag = Game.flags[name];
    }
    if (flag) Object.assign(flag.memory = flag.memory || {},
        {auto: true, home: w.home, room: w.room, intel});
    return flag || null;
}

function removeAutoFlag(w) {
    const flag = Game.flags[localFlagName(w.home, w.room)] || w.flag;
    if (flag && flag.memory && flag.memory.auto) flag.remove();
}

const LOCAL_HAULER_PAIRS = 25;
const LOCAL_HAULER_CAPACITY = LOCAL_HAULER_PAIRS * 50; // 官方 CARRY_CAPACITY
function localHaulerCount(amount) {
    return Math.min(LOCAL_MAX_HAULERS, Math.max(1, Math.ceil((amount || 0) / LOCAL_HAULER_CAPACITY)));
}
function localCapacityBoost(home, amount, count) {
    // 和 deposit carrier 同口径：一趟装不下时才考虑容量强化（KH 起步），
    // 且必须当前实验室确实能配出 30/part 的资源，否则不挂注定卡住的 boost 任务。
    if (!home || !(amount > count * LOCAL_HAULER_CAPACITY)) return null;
    if (!global.StationLab || !StationLab.boostAble) return null;
    const res = BOOST_RES && BOOST_RES["capacity"] && BOOST_RES["capacity"][1];
    if (!res) return null;
    const need = { [res]: 30 * LOCAL_HAULER_PAIRS };
    return StationLab.boostAble(home, need) ? need : null;
}

function execLocal() {
    if (MIN_CPU) return;
    const flags = ManagerFlags.getFlagsByPrefix("npcConvoy") || [];
    const watches = [];
    const covered = new Set();
    for (const flag of flags) {
        const split = flag.getNameSplit();
        const home = (flag.memory && flag.memory.home) || split[1];
        const room = flag.pos && flag.pos.roomName;
        if (!home || !room || covered.has(room)) continue;
        covered.add(room);
        watches.push({room, home, flag});
    }
    for (const w of Array.isArray(Memory.npcConvoyLocalWatch) ? Memory.npcConvoyLocalWatch : []) {
        if (!w || !w.room || !w.home || covered.has(w.room)) continue;
        covered.add(w.room);
        watches.push({room: w.room, home: w.home, flag: null});
    }
    if (!watches.length) return;
    const state = Memory.npcConvoyLocal = Memory.npcConvoyLocal || {};
    const scans = Memory.npcConvoyLocalScan = Memory.npcConvoyLocalScan || {};
    for (const w of watches) {
        const home = Game.rooms[w.home];
        if (!home || !home.my || !home.storage) continue;
        const room = Game.rooms[w.room];
        const prev = state[w.room]
            || (w.flag && w.flag.memory && w.flag.memory.intel) || null;
        let intel;
        if (room) {
            const live = localConvoyIntel(room);
            const tombs = localSystemTombstones(room);
            if (live) {
                intel = {
                    id: live.id, resource: live.resource, cargo: live.cargo,
                    amount: live.amount, roomName: live.roomName, x: live.x, y: live.y,
                    deathTick: live.deathTick, seenTick: Game.time,
                    expires: live.deathTick + 5100,
                };
            } else if (tombs.length) {
                const cargo = [...new Set(tombs.map(t => t.creep && t.creep.name).filter(Boolean))];
                const amount = tombs.reduce((n, t) => n + (t.store[NPC_CONVOY_RESOURCE] || 0), 0);
                const first = tombs[0];
                intel = {
                    resource: NPC_CONVOY_RESOURCE, cargo, amount,
                    roomName: room.name, x: first.pos.x, y: first.pos.y,
                    deathTick: Game.time, seenTick: Game.time, expires: Game.time + 5100,
                };
            }
            if (intel) {
                state[w.room] = intel;
                ensureLocalFlag(w, intel);
            } else {
                delete state[w.room];
                removeAutoFlag(w);
                if (w.flag && w.flag.memory) delete w.flag.memory.intel;
            }
        } else {
            // 没视野：没有一次性情报时才请求 observer 扫描；已有情报直接派发，
            // 不再从旧 op 盲派，也不需要持续视野。
            intel = prev;
            const valid = intel && intel.resource === NPC_CONVOY_RESOURCE
                && Array.isArray(intel.cargo) && intel.cargo.length
                && intel.cargo.every(isSystemCargoName);
            if (!valid && Game.time - (scans[w.room] || 0) >= RECHECK_INTERVAL
                && typeof StationObserver !== "undefined" && StationObserver.requestRoom
                && StationObserver.requestRoom(w.room, w.home, true)) {
                scans[w.room] = Game.time;
            }
        }
        if (w.flag && intel) w.flag.memory.intel = intel;
        const validInt = intel && intel.resource === NPC_CONVOY_RESOURCE
            && Array.isArray(intel.cargo) && intel.cargo.length
            && intel.cargo.every(isSystemCargoName);
        if (!validInt) {
            if (prev) { delete state[w.room]; removeAutoFlag(w); }
            continue;
        }
        if (Game.time > (intel.expires || (intel.deathTick + 5100))) {
            delete state[w.room];
            removeAutoFlag(w);
            continue;
        }
        const deathTick = intel.deathTick;
        const travel = Game.map.getRoomLinearDistance(home.name, w.room) * 55 + 80;
        if (Game.time < deathTick - travel - LOCAL_LEAD) continue;
        const amount = Number(intel.amount) || LOCAL_HAULER_CAPACITY;
        const wanted = localHaulerCount(amount);
        const active = Object.values(Game.creeps).filter(c => {
            const t = c.memory && c.memory.tasks && c.memory.tasks[0];
            return t && t.taskName === "npcConvoySalvageLocal" && t.room === w.room;
        });
        if (active.length >= wanted) continue;
        const body = haulerBody(LOCAL_HAULER_PAIRS);
        if ((home.currentEnergyAvailable ?? home.energyAvailable) < Utils.getBodyEnergyNeed(body)) continue;
        const boostRes = localCapacityBoost(home, amount, wanted);
        const slot = intel.cargo[active.length % intel.cargo.length] || intel.cargo[0];
        const liveFlag = Game.flags[localFlagName(w.home, w.room)];
        const task = UtilsTask.taskData("npcConvoySalvageLocal", undefined, {
            id: intel.id, flagName: liveFlag ? liveFlag.name : undefined,
            room: w.room, home: w.home, slot, cargo: intel.cargo,
            resource: NPC_CONVOY_RESOURCE, deathTick, expires: intel.expires,
            amount, createdTick: Game.time,
        });
        const tasks = [task];
        if (boostRes) tasks.push(StationLab.generatorBoostResTask(boostRes, home).head());
        home.spawnFailure = false;
        StationHive.trySpawn(home, home.name, body, "npcSalvage", tasks);
    }
}
global.missionFunc = global.missionFunc || {};
global.missionFunc.npcConvoySalvageReady = salvageReady;
global.missionFunc.npcConvoySalvageStage = salvageStageReceived;
global.missionFunc.npcConvoySalvageAuto = salvageAuto;
global.missionCallBack = global.missionCallBack || {};
global.missionCallBack.npcConvoySalvageReadyAcknowledged = salvageReadyAcknowledged;
global.StrategyNpcConvoy = {enabled,watches,recordObservation,exec,execSalvage,execSalvageIntel,execScoutWatch,execLocal};
