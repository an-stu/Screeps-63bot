// Ordinary external-mine raids. Source Keepers, cores and player defense use
// their own strategies; do not substitute this controller for those fights.
const MAX_HISTORY = 40;
const INTEL_REFRESH = 40;
const SCOUT_WAIT = 220;
const FIGHT_MARGIN = 35;
const BODY_POLICY_VERSION = "unboosted-raid-v3";
// 一次「没接触到敌人就过期」的进攻可以重试一次；再失败说明路线/敌情不适合
// 继续填兵，停止，避免无限送防守爬。
const MAX_UNCONFIRMED_RETRIES = 1;
const RETRYABLE_RESULTS = new Set([
    "expired-unconfirmed", "intel-expired-or-mixed", "intel-unavailable", "intel-expired",
]);
const ROLE = "outerHarvestDefenser";
const SCOUT = "outerInvaderScout";
const dangerous = u => u && (u.a > 0 || u.r > 0);
const hostileCreeps = room => room.getHostileCreeps?.() ?? room.find(FIND_HOSTILE_CREEPS);
const isInvader = creep => creep.owner?.username === "Invader";
const isKeeper = creep => creep.owner?.username === "Source Keeper";
const roomMemory = name => Memory.rooms[name] || (Memory.rooms[name] = {});
const hasUnclearedGroup = (intel, visible) => intel?.units?.length >= 2
    && (visible || intel.until > Game.time || intel.units.some(u => u?.until > Game.time));
const testedGroup = intel => !intel.mixed && !intel.unknown && intel.units.every(u=>u?.until>Game.time)
    && (OuterInvaderPlan.lightWave?.(intel.units)
        || OuterInvaderPlan.isTestedRangerPair?.(intel.units)
        || OuterInvaderPlan.isTestedHybridPair?.(intel.units)
        || OuterInvaderPlan.isTestedFighterHealerPair?.(intel.units)
        || OuterInvaderPlan.isTestedBoostedHybridRangerPair?.(intel.units)
        // 用户 2026-12-07：其余多怪组合也按严格 profile 验证放行。
        || OuterInvaderPlan.isTestedMeleePair?.(intel.units)
        || OuterInvaderPlan.isTestedRangedHybridPair?.(intel.units)
        || OuterInvaderPlan.isTestedRangedHealerPair?.(intel.units)
        || OuterInvaderPlan.isGeneralSquad?.(intel.units));
const isGeneralPlan = plan => typeof plan?.key === "string" && plan.key.startsWith("general-");
const testedGroupPlan = (plan, intel) => plan?.bodies?.length===1
    && ((plan.key==="light-wave-ranged" || plan.key==="light-wave-melee")
            && OuterInvaderPlan.lightWave?.(intel?.units)===plan.key
        || plan.key==="two-ranged" || plan.key==="two-boosted-ranged-large" || plan.key==="two-light-hybrid"
        // 强化混编攻击手 + 纯奶：仅对已验证组合放行（2026-12-04 E42S29）。
        || (plan.key==="boosted-melee-plus-healer"
            && !!OuterInvaderPlan.isTestedFighterHealerPair?.(intel?.units))
        // 用户 2026-12-07（E52S29）：强化 hybrid + 无强化 ranger 的已验证反制。
        || (plan.key==="boosted-hybrid-pair-kiter"
            && !!OuterInvaderPlan.isTestedBoostedHybridRangerPair?.(intel?.units)
            // 回合上限：排除 68/95 回合的马拉松组合（模拟矩阵里的长战样本）。
            && plan.rounds <= 30)
        // 用户 2026-12-07：其余已验证多怪组合对应的方案一并放行。
        || (plan.key==="two-melee" && !!OuterInvaderPlan.isTestedMeleePair?.(intel?.units))
        || (plan.key==="melee-plus-healer" && !!OuterInvaderPlan.isTestedFighterHealerPair?.(intel?.units))
        || (plan.key==="ranged-plus-hybrid" && !!OuterInvaderPlan.isTestedRangedHybridPair?.(intel?.units))
        || (plan.key==="ranged-plus-healer" && !!OuterInvaderPlan.isTestedRangedHealerPair?.(intel?.units))
        || (isGeneralPlan(plan) && !!OuterInvaderPlan.isGeneralSquad?.(intel?.units)));
const liveGroupStillCovered = (op, intel) => {
    if (!op?.names?.length || intel.mixed || intel.unknown || !Array.isArray(op.choice?.rated)) return false;
    const intelRated = {units: op.choice.rated};
    return testedGroupPlan(op.choice?.plan, intelRated)
        && intel.units.every(u=>u && op.choice.rated.some(r=>r.id===u.id && u.attack<=r.attack
            && u.ranged<=r.ranged && u.heal<=r.heal && u.m<=r.m
            && u.boosts.every(b=>r.boosts.includes(b))));
};

function history(room, intel) {
    const id = room + ":" + Game.time;
    const records = Memory.outerInvaderHistory || (Memory.outerInvaderHistory = []);
    const record = {id, room, at:Game.time, until:intel.until, units:intel.units.map(u => u && {...u})};
    records.push(record);
    if (records.length > MAX_HISTORY) records.splice(0, records.length - MAX_HISTORY);
    return record;
}

function report(op) {
    return Memory.outerInvaderHistory?.find(row => row.id === op.id);
}

function finish(op, result) {
    if (!op || op.result) return;
    op.result = result;
    const row = report(op);
    if (!row) return;
    row.result = result;
    row.ended = Game.time;
    row.engaged = op.engaged || undefined;
    if (op.names?.length) {
        row.survivorsAtDecision = op.names.filter(name => Game.creeps[name]).length;
        row.lowestHits = op.lowest;
    }
}

function confirmedDeadline(intel, roster) {
    if (!intel || intel.mixed || intel.unknown || !Array.isArray(intel.units)) return null;
    if (intel.units.some(u => !u?.id || roster && !roster.includes(u.id))) return null;
    if (!intel.units.length || intel.units.some(u => !Number.isFinite(u.until) || u.until <= 0)) return null;
    return Math.max(...intel.units.map(u => u.until));
}

function refreshDeadline(op, intel) {
    if (!op || op.result) return null;
    const until = confirmedDeadline(intel, op.roster);
    if (until === null || until === op.until) return until;
    op.until = until;
    const row = report(op);
    if (row) {
        row.until = until;
        if (!row.units?.length || row.units.some(u => !u)) row.units = intel.units.map(u => ({...u}));
    }
    return until;
}

function canRetry(op, intel) {
    if (!op || !RETRYABLE_RESULTS.has(op.result) || op.engaged
        || (op.attempt || 1) > MAX_UNCONFIRMED_RETRIES || !op.roster?.length) return false;
    if (op.lastSpawn === Game.time || op.names.some(name => Game.creeps[name])) return false;
    const row = report(op);
    if (row?.engaged || row?.ended === Game.time) return false;
    const until = confirmedDeadline(intel, op.roster);
    if (until === null || until <= Game.time || !Number.isFinite(intel.at)) return false;
    const age = Game.time - intel.at;
    return age >= 0 && age <= INTEL_REFRESH * 3
        && new Set(intel.units.map(u => u.id)).size === op.roster.length;
}

function observe(room, hostiles = hostileCreeps(room)) {
    const cache = Game._outerInvaderDefenseIntel || (Game._outerInvaderDefenseIntel = {});
    if (Object.prototype.hasOwnProperty.call(cache, room.name)) return cache[room.name];
    const invaders = hostiles.filter(isInvader);
    const mem = roomMemory(room.name);
    const op = mem.outerInvaderOperation;
    if (!hostiles.length && !mem.outerInvaderIntel?.units?.length && (!op || op.result)) return cache[room.name] = null;
    if (!invaders.length && !mem.outerInvaderIntel && !op) return cache[room.name] = null;
    const units = invaders.map(c => {
        const unit = OuterInvaderPlan.profile(c);
        if (unit && c.pos) unit.pos = {x: c.pos.x, y: c.pos.y};
        return unit;
    }).sort((a,b) => (a?.id || "").localeCompare(b?.id || ""));
    const active = invaders.length > 0;
    const unknown = units.some(u => !u);
    // 中九房只有 Source Keeper / Keeper Lair 是常驻环境，不是混入的第三方威胁；
    // 把它们算进 mixed 会让 Invader 小队情报永远无法确认截止时间（until=null），
    // 既卡住 T3RA 专项派兵，也让 Invader 走后 operation 无法按 TTL 结算。
    let mixed = hostiles.some(c=>!isInvader(c) && !isKeeper(c)
        && (global.StationSources?.outerHostileIsThreat?.(c) ?? true))
        || !!room.controller?.owner && !room.controller.my;
    if ((active || unknown) && !mixed) mixed = room.find(FIND_HOSTILE_STRUCTURES).some(s =>
        s.structureType === STRUCTURE_TOWER || s.structureType === STRUCTURE_RAMPART
        || s.structureType === STRUCTURE_INVADER_CORE);
    // Signature includes per-individual active parts and boosts, not just totals.
    const signature = units.map(u => u ? [u.id,u.a,u.r,u.h,u.m,u.boosts.join("+")].join(":") : "?").join("|");
    const raidUntil = active ? Game.time + Math.max(...invaders.map(c=>Number.isFinite(c.ticksToLive)
        && c.ticksToLive>=0 ? c.ticksToLive : 1500)) : null;
    const intel = {at:Game.time, signature, units, mixed, unknown, raidUntil};
    intel.until = confirmedDeadline(intel);
    const old = mem.outerInvaderIntel;
    const positionsChanged = !!old && Array.isArray(old.units) && units.some((u,i) => {
        const prev = old.units[i];
        return !prev || prev.id !== u?.id || prev.pos?.x !== u?.pos?.x || prev.pos?.y !== u?.pos?.y;
    });
    if (!old || old.signature !== signature || old.mixed !== mixed || old.raidUntil !== raidUntil || Game.time - old.at >= INTEL_REFRESH
        || positionsChanged
        || units.some((u,i) => u && Math.abs(u.hp - (old.units[i]?.hp ?? u.hp)) >= 100)) {
        mem.outerInvaderIntel = intel;
    }
    if (active || unknown) {
        const roster = invaders.map(c => c.id);
        const smallerRaid=!unknown && op?.result && roster.length<op.roster.length
            && (op.result==="group-hold" || op.engaged && (op.lastContactAt ?? op.engaged)>=Game.time-3);
        if (!op || roster.some(id => !op.roster.includes(id)) || smallerRaid) {
            if (op && !op.result) finish(op, "enemy-reinforced");
            const row = history(room.name, intel);
            mem.outerInvaderOperation = {id:row.id, roster, until:intel.until, names:[], attempt:1};
        } else refreshDeadline(op, intel);
    } else if (!mixed && op) {
        const victorious = !op.result && op.engaged && (op.lastContactAt ?? op.engaged) >= Game.time-3
            && op.names.some(name=>Game.creeps[name]?.room?.name===room.name);
        if (victorious) {
            global.StationSources?.clearOuterInvaderRaid?.(room.name);
            finish(op,"clear-after-contact");
        } else if (op.until <= Game.time) finish(op,"expired-unconfirmed");
    }
    return cache[room.name] = intel;
}

function needsScout(name, room) {
    if (room) return false;
    // 中九房只有 Source Keeper，不会有 Invader 突袭；已知 lair 房不再派 1-MOVE 侦察爬。
    if (global.StationSources?.isKeeperRoom?.(undefined, name)) return false;
    const mem = Memory.rooms[name];
    if (mem?.outerInvaderIntel) {
        const intel = mem.outerInvaderIntel;
        const until=intel.raidUntil ?? intel.until;
        return until > Game.time && (intel.unknown || Game.time - intel.at > INTEL_REFRESH * 3);
    }
    const old = mem?.outerInvaderSeen;
    return !old || (old.n > 0 && (!Number.isFinite(old.expireAt) || old.expireAt > Game.time));
}

function scout(name, home) {
    const tr = roomMemory(name);
    const last = tr.outerInvaderScout;
    const own = home.memory || roomMemory(home.name);
    if (last && Game.time < last.retryAt || own.outerInvaderScout && Game.creeps[own.outerInvaderScout]) return;
    home.spawnFailure = false;
    const arriveBy = Game.time + Math.max(125, 50 + Game.map.getRoomLinearDistance(home.name,name) * 60);
    const creep = StationHive.trySpawn(home, home.name, [MOVE], SCOUT,
        [{taskName:SCOUT, roomName:name, home:home.name, arriveBy}]);
    if (creep) {
        tr.outerInvaderScout = {name:creep, retryAt:Game.time + SCOUT_WAIT};
        own.outerInvaderScout = creep;
    }
}

function travelTicks(home, target, data) {
    let length = data?.keeperTravelTime || data?.pathTime;
    if (Number.isFinite(length) && length > 0 && data?.pathOriginRoom === home.name) return Math.ceil(length * 1.5) + 15;
    const route = Game.map.findRoute(home.name, target, {routeCallback: name => {
        const room = Game.rooms[name];
        return room?.controller?.owner && !room.controller.my ? Infinity : 1;
    }});
    return Array.isArray(route) ? Math.max(1, route.length) * 55 + 25 : Infinity;
}

function guardLegacy(roomName, room) {
    const mem = Memory.rooms[roomName];
    const intel = room ? observe(room) : mem?.outerInvaderIntel;
    if (mem?.outerLairCount || (mem?.invaderCore?.lastSeen && Game.time - mem.invaderCore.lastSeen <= 3000)
        || (room && intel?.mixed && room.find(FIND_HOSTILE_STRUCTURES)
            .some(s => s.structureType === STRUCTURE_KEEPER_LAIR || s.structureType === STRUCTURE_INVADER_CORE))) return false;
    if (intel) return intel.units.length > 0;
    return !!mem?.outerInvaderSeen?.n && (mem.outerInvaderSeen.expireAt ?? Infinity) > Game.time;
}

function settleAbsent(name) {
    const mem = Memory.rooms[name];
    const op = mem?.outerInvaderOperation;
    if (!op || op.result) return;
    refreshDeadline(op, mem.outerInvaderIntel);
    const anyAlive = op.names.some(n => Game.creeps[n]);
    if (op.names.length && op.lastSpawn !== Game.time && !anyAlive) {
        finish(op,"member-lost");
    } else if (op.until && op.until <= Game.time && !anyAlive) {
        // E57S29 现场：旧 operation 的 until 等于创建 tick（78480796），
        // 防守爬 78480838 孵化后 1 tick，settleAbsent 就把 op 标成
        // expired-unconfirmed；随后 run 见 op.result 把仍在路上的它回收了
        // （history: survivorsAtDecision=1, ended=78480839）。成员还活着时
        // 不做过期结算，让它继续行军/接战，死亡由 member-lost 分支处理。
        finish(op,"expired-unconfirmed");
    }
}

// handled:true suppresses the legacy count-based and capacity-scaled dispatch.
function dispatch(name, home, room, makeTasks) {
    const handled = {handled:true};
    const mem = roomMemory(name);
    const intel = room ? observe(room) : mem.outerInvaderIntel;
    if (!room) settleAbsent(name);
    let op = mem.outerInvaderOperation;
    const group = hasUnclearedGroup(intel, !!room);
    // Only the verified Light compositions can use a solo group counter.
    // Never use the analytic two-member fallback (partial spawns can strand it).
    if (group && !testedGroup(intel) && !liveGroupStillCovered(op,intel)) {
        if (op?.names?.length) finish(op, "group-hold");
        const row = op && report(op);
        if (row && !op.names?.length) {row.plan="hold";row.holdReason="unverified-group";}
        return handled;
    }
    const retry = canRetry(op, intel);
    if (!retry && needsScout(name, room)) {
        // E42S29：operation 已存在、intel 仍有效，但 choice.plan 是升级前缓存的
        // null。这里仍然派 scout 刷新视野，但不要因此 return —— 允许基于内存
        // intel 先重新选型并出兵，否则 scout 循环会继续把救援拖死。
        // E54S21（2026-12-06）：plan 已选好但一个成员都没孵出来（首轮能量/队列
        // 不够）时同样不能干等 —— intel 过期后 needsScout 成立，而在途 raid 又
        // 不许派 scout，曾把出兵永久冻住直到 raid 自然过期。只要 intel 未过期、
        // 没有成员，就允许按记忆情报出兵（plan 已有则沿用，没有则重选）。
        const canDecideWithoutVision = !room && intel && op && !op.result
            && intel.until > Game.time && !intel.unknown && !intel.mixed
            && !op.names.length;
        // Do not spawn a scout into a known active raid. Fresh remembered
        // profiles can still be rated, but stale profiles wait for TTL/vision.
        const raidUntil=mem.outerRetreat?.expireAt ?? intel?.raidUntil ?? intel?.until;
        if (!(raidUntil > Game.time)) scout(name, home);
        if (!canDecideWithoutVision) return handled;
    }
    if (!intel || !guardLegacy(name, room)) return {handled:false};
    if (!op) return handled;
    if (op.result && !retry) {
        // An unsuccessful raid plan must not fall through to the old boosted
        // dispatch path. The civilians keep the independently recorded TTL.
        return handled;
    }
    const until = retry ? confirmedDeadline(intel, op.roster) : refreshDeadline(op, intel);
    if (until === null || until <= Game.time) return handled;
    if (!mem.stationSources && room) global.StationSources?.update?.(room);
    const data = Object.values(mem.stationSources || {}).find(s => s?.id);
    if (!data) return handled;
    const live = intel.units.filter(u => u && u.until > Game.time);
    if (!live.length) return handled;
    // Choose once per stable encounter/capacity, and do not respawn a lost wave.
    const cap = home.getEnergyCapacityAvailable?.() ?? home.energyCapacityAvailable;
    const vitality=live.map(u=>[u.id,Math.ceil(u.hp/100),u.attack,u.ranged,u.heal].join(":")).join(",");
    const signature = home.name + "|" + cap + "|" + intel.signature + "|" + vitality + "|" + BODY_POLICY_VERSION;
    // Draft the retry but only commit its slot and attempt after a defender
    // actually spawns. An idle scout or busy spawn must not use the retry.
    const retryOf = retry ? op.id : null;
    if (retry) op = {id:name + ":" + Game.time, roster:[...op.roster], until, names:[],
        attempt:(op.attempt || 1) + 1};
    // Old null choices have no current signature/timestamp and are refreshed.
    // A current unviable wave does not need a full body search every tick;
    // changed capacity or enemy profile still invalidates it immediately.
    const previous=op.choice;
    const refreshHold=previous && !previous.plan
        && (!Number.isFinite(previous.evaluatedAt)||Game.time-previous.evaluatedAt>=INTEL_REFRESH);
    if (!op.names.length && (!previous || previous.signature !== signature || refreshHold)) {
        const candidate = OuterInvaderPlan.choose(live, cap);
        const plan = !group || testedGroupPlan(candidate, intel) ? candidate : null;
        op.choice = {signature, plan, evaluatedAt:Game.time,
            travel:plan ? travelTicks(home,name,data)*(plan.meleeBudget?.travelFactor||1) : 0, rated:live};
        const row = report(op);
        if (row) {
            row.plan=plan?.key ?? "hold";
            if (plan) delete row.holdReason;
            else row.holdReason="no-affordable-verified-counter";
        }
    }
    const {plan, travel} = op.choice || {};
    if (!plan || !Number.isFinite(travel) || (group && !testedGroupPlan(plan, intel))) return handled;
    if (op.home && op.home !== home.name) return handled;
    if (op.names.length && !op.names.every(n => Game.creeps[n] || op.lastSpawn === Game.time)) {
        finish(op, "member-lost");
        return handled;
    }
    if (op.names.length >= plan.bodies.length) return handled;
    const remaining = plan.bodies.slice(op.names.length).reduce((n,body) => n + body.length * 3, 0);
    const boostRes = plan.boostRes && Object.keys(plan.boostRes).length ? plan.boostRes : null;
    const isCheapT1Boost = !!(boostRes && Object.keys(boostRes).every(k => k === "KO" || k === "LO" || k === "UH" || k === "GO"));
    // 强化兵必须通过最后一次视野计算出的有效寿命（until 与 expireAt 取较小值）确认回本：
    //   T1 便宜强化（如 KO）：boost(50t) + 至少挽回 250t 采矿 = 300t 额外余量；
    //   T2/T3 强化（KHO2/XKHO2）：boost(50t) + 至少挽回 550t 采矿 = 600t 额外余量。
    const extraMargin = boostRes ? (isCheapT1Boost ? 300 : 600) : 0;
    let effectiveUntil = until;
    for (const exp of [mem.outerInvaderSeen?.expireAt, mem.outerRetreat?.expireAt]) {
        if (Number.isFinite(exp) && exp < effectiveUntil) effectiveUntil = exp;
    }
    if (Game.time + remaining + travel + Math.ceil(plan.rounds * 1.4) + FIGHT_MARGIN + extraMargin >= effectiveUntil) {
        if (op.names.length) finish(op, "late-to-assemble");
        return handled;
    }
    const body = plan.bodies[op.names.length];
    if (!OuterInvaderPlan.plainSpeed(body) && !OuterInvaderPlan.supportsMeleeBudget(body,plan,cap)) return handled;
    const cost=OuterInvaderPlan.cost(body);
    if (!Number.isFinite(cap) || cost === null || cost > cap
        || (home.currentEnergyAvailable ?? home.energyAvailable) < cost) return handled;
    if (boostRes && (!global.StationLab || !StationLab.boostAble(home, boostRes))) {
        const row = report(op);
        if (row && !op.names.length) { row.plan = "hold"; row.holdReason = "insufficient-boost"; }
        return handled;
    }
    home.spawnFailure = false;
    const order = {id:op.id, home:home.name, slot:op.names.length, size:plan.bodies.length};
    const tasks = makeTasks(data, {outerInvaderOrder:order});
    if (boostRes && global.StationLab?.generatorBoostResTask) {
        tasks.push(StationLab.generatorBoostResTask(boostRes, home).head());
    }
    const nameSpawned = StationHive.trySpawn(home, home.name, body, ROLE, tasks);
    if (nameSpawned) {
        if (boostRes && Game.creeps[nameSpawned]) {
            Game.creeps[nameSpawned].memory.directRecycle = true;
            Game.creeps[nameSpawned].memory.requiredBoostRes = boostRes;
        }
        if (retry) {
            const row = history(name, intel);
            row.retryOf = retryOf;
            row.plan = plan.key;
            mem.outerInvaderOperation = op;
        }
        op.lastSpawn = Game.time;
        op.home = home.name;
        op.names.push(nameSpawned);
        const row = report(op);
        if (row) {
            row.home = home.name;
            row.sent = op.names.length;
            row.energy = plan.bodies.reduce((n,b) => n + OuterInvaderPlan.cost(b), 0);
        }
    }
    return {handled:true, name:nameSpawned};
}

const range = (pos, other) => Math.max(Math.abs(pos.x - other.x), Math.abs(pos.y - other.y));
const healParts = creep => creep.getActiveBodyparts(HEAL);
const sameRoom = (a,b) => a.room.name === b.room.name;

function moveRoom(creep, room) {
    return creep.moveTo(new RoomPosition(25,25,room), {range:20, reusePath:10});
}

function borderEntryCandidates(fromRoom, targetRoom) {
    const exits = Game.map?.describeExits?.(fromRoom);
    if (!exits) return null;
    let dir = null;
    for (const key of Object.keys(exits)) if (exits[key] === targetRoom) dir = Number(key);
    if (!dir) return null;
    const targetTerrain = Game.map?.getRoomTerrain?.(targetRoom);
    const homeTerrain = Game.map?.getRoomTerrain?.(fromRoom);
    if (!targetTerrain || typeof targetTerrain.get !== "function") return null;
    const walk = (terrain, x, y) => !terrain || typeof terrain.get !== "function" || terrain.get(x, y) !== 1;
    const list = [];
    if (dir === 3 || dir === 7) {
        const x = dir === 3 ? 0 : 49;
        const inner = dir === 3 ? 1 : 48;
        const exitX = dir === 3 ? 49 : 0;
        for (let y = 1; y <= 48; y++) {
            if (!walk(targetTerrain, x, y) || !walk(targetTerrain, inner, y)
                || !walk(homeTerrain, exitX, y)) continue;
            list.push({x, y, exit: {x: exitX, y}});
        }
    } else if (dir === 1 || dir === 5) {
        const y = dir === 1 ? 49 : 0;
        const inner = dir === 1 ? 48 : 1;
        const exitY = dir === 1 ? 0 : 49;
        for (let x = 1; x <= 48; x++) {
            if (!walk(targetTerrain, x, y) || !walk(targetTerrain, x, inner)
                || !walk(homeTerrain, x, exitY)) continue;
            list.push({x, y, exit: {x, y: exitY}});
        }
    }
    return list.length ? {dir, candidates: list} : null;
}

function safeEntryPos(creep, targetRoom) {
    const border = borderEntryCandidates(creep.room?.name, targetRoom);
    if (!border) return null;
    const intel = Memory.rooms[targetRoom]?.outerInvaderIntel;
    const known = (Array.isArray(intel?.units) ? intel.units : [])
        .filter(u => u?.pos && Number.isFinite(u.pos.x) && Number.isFinite(u.pos.y))
        .map(u => u.pos);
    const terrain = Game.map?.getRoomTerrain?.(targetRoom);
    let best = null, bestScore = -Infinity;
    for (const p of border.candidates) {
        let score = 0;
        if (known.length) {
            let nearest = Infinity;
            for (const e of known) nearest = Math.min(nearest, range(p, e));
            score += Math.min(nearest, 25) * 10;
        } else {
            // 无视野时避开边框中段（外矿道路/交战通常集中在门户中部）。
            score += Math.abs((p.x === 0 || p.x === 49 ? p.y : p.x) - 25) * 2;
        }
        if (terrain.get(p.x, p.y) === 2) score -= 5;
        if (score > bestScore) { bestScore = score; best = p; }
    }
    if (!best) return null;
    return {
        dir: border.dir,
        entry: new RoomPosition(best.x, best.y, targetRoom),
        exit: new RoomPosition(best.exit.x, best.exit.y, creep.room.name),
    };
}

function isBoostedDefender(creep) {
    return !!(creep && (creep.memory?.directRecycle
        || creep.memory?.requiredBoostRes
        || (Array.isArray(creep.body) && creep.body.some(p => p && p.boost))));
}

function hasRequiredBoosts(creep) {
    const req = creep && creep.memory && creep.memory.requiredBoostRes;
    if (!req) return true;
    for (const compound in req) {
        const need = Math.floor((req[compound] || 0) / 30);
        const have = (creep.body || []).filter(p => p && p.hits > 0 && p.boost === compound).length;
        if (have < need) return false;
    }
    return true;
}

function recycle(creep, task, retreat) {
    if (isBoostedDefender(creep)) creep.memory.directRecycle = true;
    if (retreat && creep.room.name === task.roomName && global.StationSources?.outerRetreatMove) {
        if (healParts(creep)) creep.heal(creep);
        return StationSources.outerRetreatMove(creep, false);
    }
    creep.popTask().addTask(UtilsTask.taskData("recycleCreep"));
}

// 用户 2026-12-04：「所有 defenser 打完（清场）后原地驻守，不 recycle、
// 不离开房间」——直到自然老死；期间房间出现新的危险 Invader 才回到常规流程。
function liveInvaderDanger(room) {
    return hostileCreeps(room).some(c => isInvader(c) && dangerous(OuterInvaderPlan.profile(c)));
}
function garrison(creep) {
    if (creep.hits < creep.hitsMax) creep.heal(creep);
    // 用户 2026-12-04 / 12-06：驻守不要堵路，更不要卡在边界门格。站位统一
    // 交给 StationSources.parkOuterDefender（道路/容器/贴边格都算堵路，
    // 挪到内圈空格）；单元测试桩没挂 StationSources 时退回旧的就地让路。
    const park = global.StationSources && global.StationSources.parkOuterDefender;
    if (typeof park === "function") return park(creep);
    const pos = creep.pos;
    if (!pos || typeof pos.lookFor !== "function") return true;
    const blocking = (pos.lookFor(LOOK_STRUCTURES) || []).some(s =>
        s.structureType === STRUCTURE_ROAD || s.structureType === STRUCTURE_CONTAINER);
    if (!blocking) return true;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        if (!dx && !dy) continue;
        const x = pos.x + dx, y = pos.y + dy;
        if (x < 1 || x > 48 || y < 1 || y > 48) continue;
        const tile = new RoomPosition(x, y, pos.roomName);
        if (typeof tile.walkable === "function" && !tile.walkable()) continue;
        if (typeof tile.lookFor === "function") {
            const structures = tile.lookFor(LOOK_STRUCTURES) || [];
            if (structures.some(e => e.structureType === STRUCTURE_ROAD || e.structureType === STRUCTURE_CONTAINER)) continue;
            if ((tile.lookFor(LOOK_CREEPS) || []).length) continue;
        }
        creep.moveTo(tile, {reusePath: 10});
        return true;
    }
    return true;
}

/**
 * 用户 2026-12-06（shard2 E52S26 现场：驻守爬看着 invader core 发呆）：
 * 驻守时若房间里有**已部署的 1 级以下** invader core（不刷怪、没有塔），
 * 直接上去拆 —— 不必等 coreBuster 走完 150+ tick 的路。2 级起 core 有塔和
 * 刷怪，交给 coreBuster 的 T3 专队，驻守爬硬啃会被打穿。
 * 返回 true = 本 tick 已在处理 core（攻击或接近），调用方不要再 garrison。
 */
function strikeIdleCore(creep) {
    if (!creep || !creep.room || typeof creep.getActiveBodyparts !== "function") return false;
    const room = creep.room;
    if (room._idleCoreTick !== Game.time) {
        room._idleCoreTick = Game.time;
        room._idleCore = (room.find(FIND_STRUCTURES) || []).find(s =>
            s && s.structureType === STRUCTURE_INVADER_CORE
            && !(s.ticksToDeploy > 0) && (s.level || 0) <= 1) || null;
    }
    const core = room._idleCore;
    if (!core || !core.pos) return false;
    const melee = creep.getActiveBodyparts(ATTACK) > 0;
    const ranged = creep.getActiveBodyparts(RANGED_ATTACK) > 0;
    if (!melee && !ranged) return false;
    const dist = range(creep.pos, core.pos);
    // 引擎：attack 与 heal 同 tick 冲突（heal 优先、attack 被跳过）。
    // 近战够得着的这一 tick 只打不奶；其余时候照常自愈。
    if (melee && dist <= 1) {
        creep.attack(core);
        return true;
    }
    if (ranged && dist <= 3) creep.rangedAttack(core);
    else creep.moveTo(core, {range: melee ? 1 : 3, reusePath: 3});
    if (creep.hits < creep.hitsMax) creep.heal(creep);
    return true;
}

/** 用户 2026-12-04：驻军遇新危险直接打（打不过由外矿策略另派对应配置）。 */
function engageOrGarrison(creep, task) {
    if (!creep || !creep.room || !task || creep.room.name !== task.roomName) return false;
    const enemies = hostileCreeps(creep.room)
        .filter(c => isInvader(c) && dangerous(OuterInvaderPlan.profile(c)));
    if (!enemies.length) {
        // 先拆旁边的低级 core（用户 2026-12-06），没 core 才原地驻守。
        if (!strikeIdleCore(creep) && !garrison(creep)) recycle(creep, task, false);
        return true;
    }
    const target = (typeof creep.pos.findClosestByRange === "function"
        ? creep.pos.findClosestByRange(enemies) : null) || enemies[0];
    const dist = range(creep.pos, target.pos);
    if (creep.getActiveBodyparts(ATTACK) > 0 && dist <= 1) creep.attack(target);
    else if (creep.getActiveBodyparts(RANGED_ATTACK) > 0 && dist <= 3) creep.rangedAttack(target);
    if (dist > 1) creep.moveTo(target, {reusePath: 3});
    if (creep.hits < creep.hitsMax) creep.heal(creep);
    return true;
}
/**
 * 用户 2026-12-07：驻守要停住 —— 只做原地治疗（自愈 / 3 格内最重的友军），
 * 不再为伤员移动（旧的 healOuterAfterInvader 会追着伤员走，驻守位置漂移）。
 */
function healInPlace(creep) {
    if (!creep || typeof creep.getActiveBodyparts !== "function") return;
    if (!creep.getActiveBodyparts(HEAL)) return;
    if (creep.hits < creep.hitsMax) { creep.heal(creep); return; }
    if (typeof FIND_MY_CREEPS === "undefined" || !creep.pos
        || typeof creep.pos.findInRange !== "function") return;
    const hurt = creep.pos.findInRange(FIND_MY_CREEPS, 3, {
        filter: e => e !== creep && e.hits < e.hitsMax,
    }).sort((a, b) => a.hits / a.hitsMax - b.hits / b.hitsMax)[0];
    if (!hurt) return;
    if (creep.pos.isNearTo(hurt)) creep.heal(hurt);
    else if (typeof creep.rangedHeal === "function") creep.rangedHeal(hurt);
}

function tryGarrison(creep, task) {
    if (!creep || !creep.room || !task || creep.room.name !== task.roomName) return false;
    if (liveInvaderDanger(creep.room)) return false;
    // 有可拆的低级 core 就先拆（用户 2026-12-06），别原地驻守干等专队。
    if (strikeIdleCore(creep)) return true;
    if (!garrison(creep)) recycle(creep, task, false);
    return true;
}

/**
 * 用户 2026-12-07：战斗结束后（operation 已结束/目标消失）不要在矿房外
 * 直接回家 —— 只要记忆里的矿房已清（零 Invader、非 mixed/unknown），就
 * 走回矿房驻守；矿房仍有危险时才按原逻辑撤退/回收。
 */
function backToGarrisonOrRecycle(creep, task) {
    // 用户 2026-12-20：强化的防守爬打完必须立即回主房 directRecycle，绝不驻守消耗 TTL/化合物。
    if (isBoostedDefender(creep)) return recycle(creep, task, false);
    if (creep.room.name === task.roomName) {
        if (tryGarrison(creep, task)) return;
        return recycle(creep, task, true);
    }
    const intel = Memory.rooms[task.roomName]?.outerInvaderIntel;
    const clear = intel && Array.isArray(intel.units) && intel.units.length === 0
        && !intel.unknown && !intel.mixed;
    if (clear) return moveRoom(creep, task.roomName);
    return recycle(creep, task, true);
}

function nearbyTiles(creep, peer) {
    const options = [creep.pos];
    if (creep.fatigue) return options;
    const {x,y,roomName} = creep.pos;
    for (let dx=-1; dx<=1; dx++) for (let dy=-1; dy<=1; dy++) {
        if ((!dx && !dy) || x+dx<1 || x+dx>48 || y+dy<1 || y+dy>48) continue;
        const pos = new RoomPosition(x+dx,y+dy,roomName);
        if (pos.walkable(!peer || range(pos,peer.pos) !== 0)) options.push(pos);
    }
    return options;
}

function moveOne(creep, position) {
    if (position && range(creep.pos, position)) creep.move(creep.pos.getDirectionTo(position));
}

function incomingAt(pos, enemies) {
    return enemies.reduce((n, e) => {
        const dist = range(pos, e.creep.pos);
        return n + (dist <= 3 ? e.unit.ranged : 0) + (dist <= 1 ? e.unit.attack : 0);
    },0);
}

function retreatNoContact(creep, task, op, enemies = []) {
    // The general retreat planner may choose a distant exit and send a
    // cornered kiter back inland. Prefer an immediate step into its own
    // adjacent home; never guess a destination or walk into another room.
    const home=op.home||task.home;
    const exits=home&&Game.map.describeExits?.(creep.room.name);
    const side=Number(Object.keys(exits||{}).find(dir=>exits[dir]===home));
    const {x,y,roomName}=creep.pos;
    const horizontal=side===3||side===7;
    const edge=side===1||side===7?0:49;
    if(!creep.fatigue && side && Math.abs((horizontal?x:y)-edge)===1) {
        let best, pressure=Infinity;
        for(const delta of [0,-1,1]) {
            const along=(horizontal?y:x)+delta;
            if(along<1||along>48) continue; // corners could exit the wrong side
            const pos=new RoomPosition(horizontal?edge:along,horizontal?along:edge,roomName);
            if(!pos.walkable(true)) continue;
            const risk=incomingAt(pos,enemies);
            if(risk<pressure){best=pos;pressure=risk;}
        }
        if(best) {
            if(healParts(creep)) creep.heal(creep);
            return moveOne(creep,best);
        }
    }
    return recycle(creep,task,true);
}

function focus(op, front, enemies) {
    const live = enemies.find(e => e.creep.id === op.focus);
    // Keep damage on one target once contact is made; don't waste it by
    // retargeting on every position change. Reacquire if it kites out of reach.
    if (live && range(front.pos,live.creep.pos) <= 3) return live.creep;
    const aim = enemies.slice().sort((a,b) => range(front.pos,a.creep.pos) - range(front.pos,b.creep.pos)
        || b.unit.ranged + b.unit.attack - a.unit.ranged - a.unit.attack)[0]?.creep;
    if (aim) op.focus = aim.id;
    return aim;
}

function contact(op, target) {
    op.lastContactAt = Game.time;
    if (!op.engaged) {
        op.engaged = Game.time;
        op.lastProgress = Game.time;
    }
    if (Number.isFinite(op.searchSince)) {
        delete op.searchSince;
        op.phaseContactAt=Game.time;
        op.lastProgress=Game.time;
    }
    if (op.lastTarget === target.id && target.hits < op.lastEnemyHits) op.lastProgress = Game.time;
    op.lastTarget = target.id;
    op.lastEnemyHits = target.hits;
}

function stalled(op, rounds) {
    const start=op.searchSince ?? op.arrived;
    if (!op.engaged || Number.isFinite(op.searchSince)) return Number.isFinite(start)
        && (Game.time - start > 280 || Game.time - (op.approachAt ?? start) > 75);
    return Game.time - op.lastProgress > Math.max(25, rounds + 10)
        || Game.time - (op.phaseContactAt ?? op.engaged) > rounds * 2 + 30;
}

function noContactRangedStep(creep, enemies, target) {
    const melee = enemies.filter(e => e.unit.a);
    let best, bestDamage = incomingAt(creep.pos,enemies), bestRange = -1;
    for (const pos of nearbyTiles(creep)) {
        // A hybrid at range 2 can follow onto an adjacent tile on this tick.
        // Moving to range 3 can prevent that even if its ranged damage is unchanged.
        if (melee.some(e => range(pos,e.creep.pos) <= (e.unit.m ? 2 : 1))) continue;
        const damage = incomingAt(pos,enemies), distance = range(pos,target.pos);
        if (damage > bestDamage || (damage === bestDamage && distance <= bestRange)) continue;
        best = pos;
        bestDamage = damage;
        bestRange = distance;
    }
    return best;
}

const KITER_STAGE_EDGE = 8;
const KITER_STAGE_CENTER_RANGE = 6;

function edgeDistance(pos) {
    return Math.min(pos.x, pos.y, 49 - pos.x, 49 - pos.y);
}

// 仅用于「被贴身/无路可退时」判断：按最坏输出和 1.1x 回合余量估算能否站桩打死。
// 强 kiter 被边界/墙逼到角落时不应立刻放弃整场战斗（旧逻辑满血就 no-safe-kite）。
function canStandFight(creep, enemies, plan) {
    if (!creep || !plan || !(creep.hits > 0)) return false;
    const melee = plan.kind === "melee";
    const parts = melee ? creep.getActiveBodyparts?.(ATTACK) ?? 0 : creep.getActiveBodyparts?.(RANGED_ATTACK) ?? 0;
    if (!parts) return false;
    const dps = parts * (melee ? 30 : 10);
    let enemyHp = 0, enemyHeal = 0, incoming = 0;
    for (const e of enemies) {
        if (!e?.unit) continue;
        enemyHp += Number.isFinite(e.unit.hp) ? e.unit.hp : 1000;
        enemyHeal += Number.isFinite(e.unit.heal) ? e.unit.heal : 0;
        incoming += (Number.isFinite(e.unit.attack) ? e.unit.attack : 0)
            + (Number.isFinite(e.unit.ranged) ? e.unit.ranged : 0);
    }
    const netDps = dps - enemyHeal;
    if (!(netDps > 0) || !(enemyHp > 0)) return false;
    const rounds = Math.ceil(enemyHp / netDps * 1.1);
    const heal = (creep.getActiveBodyparts?.(HEAL) ?? 0) * 12;
    return Math.max(0, incoming - heal) * rounds < creep.hits * 0.8;
}

function isSafeKiteStep(pos, enemies) {
    return enemies.every(e => !e.unit.a || range(pos, e.creep.pos) > (e.unit.m ? 2 : 1));
}

function kiteStep(creep, enemies, target) {
    if (!creep || creep.fatigue || !target) return null;
    const melee = enemies.filter(e => e.unit.a > 0);
    if (!melee.length) return null;
    const terrain = Game.map?.getRoomTerrain?.(creep.room.name);
    let best = null, bestScore = -Infinity;
    for (const pos of nearbyTiles(creep)) {
        if (pos.x === creep.pos.x && pos.y === creep.pos.y) continue;
        let minMelee = Infinity, unsafe = 0;
        for (const e of melee) {
            const gap = range(pos, e.creep.pos);
            if (gap < minMelee) minMelee = gap;
            const reach = e.unit.m ? 2 : 1;
            if (gap <= reach) unsafe += reach + 1 - gap;
        }
        if (!Number.isFinite(minMelee)) minMelee = 8;
        const targetGap = range(pos, target.pos);
        const edge = edgeDistance(pos);
        const swamp = terrain && terrain.get ? terrain.get(pos.x, pos.y) === 2 : false;
        let score = 0;
        if (unsafe) score -= 10000 * unsafe;
        score += Math.min(minMelee, 5) * 100;
        score += targetGap <= 3 ? 200 : -100 - targetGap * 10;
        score += Math.min(edge, 8) * 25;
        if (swamp) score -= 60;
        if (score > bestScore) { bestScore = score; best = pos; }
    }
    return best;
}

function fightSingle(creep, task, op, plan, enemies) {
    if(plan.kind==="ranged" && plan.allowContact===false
        && enemies.some(e=>e.unit.a && range(creep.pos,e.creep.pos)<=1)
        && !canStandFight(creep, enemies, plan)) {
        // At actual melee contact, taking one lateral step doesn't buy
        // distance if the hostile follows us on the same tick.
        finish(op,"melee-reached");
        return retreatNoContact(creep,task,op,enemies);
    }
    // Melee can kill the incoming hybrid before chasing its passive escorts.
    const fighter = (plan.key==="light-wave-melee" || plan.key==="general-melee-unboosted") && enemies.find(e=>e.unit.a);
    const target = fighter ? fighter.creep : focus(op, creep, enemies);
    const maxRange = plan.kind === "melee" ? 1 : 3;
    const d = range(creep.pos,target.pos);
    // In an unroaded swamp one step can take five ticks. Stop on real lack
    // of progress, not just elapsed room time while still closing distance.
    if (op.lastTarget && !enemies.some(e=>e.creep.id===op.lastTarget)) {
        // The first ranger is gone. Searching for the surviving ranger is
        // movement again, not a stalled attack on the dead target.
        op.searchSince=Game.time;
        delete op.lastTarget;
        delete op.approachRange;
        delete op.approachAt;
    }
    if ((!op.engaged || Number.isFinite(op.searchSince)) && d < (op.approachRange ?? Infinity)) {
        op.approachRange=d;
        op.approachAt=Game.time;
    }
    if (op.lowest < 0.35 || !creep.getActiveBodyparts(plan.kind === "melee" ? ATTACK : RANGED_ATTACK)
        || stalled(op,plan.rounds)) {
        finish(op,"retreated");
        return recycle(creep,task,true);
    }
    if (plan.kind === "melee") {
        // A wounded hybrid loses ATTACK before its last MOVE. Finish adjacent
        // survivors and chase passive medics, but don't chase a mobile ranger.
        if (!enemies.some(e => e.unit.a) && enemies.some(e=>e.unit.r && e.unit.m)
            && !enemies.some(e=>range(creep.pos,e.creep.pos)===1)) {
            finish(op,"target-now-kites");
            return recycle(creep,task,true);
        }
        const adjacent = d === 1 ? target : enemies.find(e => range(creep.pos,e.creep.pos) === 1)?.creep;
        if (adjacent) {
            if (creep.attack(adjacent) === OK) contact(op,adjacent);
            if (fighter && d>1) creep.moveTo(target,{range:1,maxRooms:1,reusePath:2});
            else if (!enemies.some(e=>e.unit.a) && edgeDistance(adjacent.pos)>0)
                moveOne(creep,adjacent.pos);
            return; // ATTACK conflicts with HEAL.
        }
        if (healParts(creep) && creep.hits < creep.hitsMax) creep.heal(creep);
        creep.moveTo(target, {range:1, maxRooms:1, reusePath:4});
        return;
    }
    if (plan.chaseRanged) {
        if (healParts(creep)) creep.heal(creep);
        const attackers = enemies.filter(e => e.unit.a > 0 || e.unit.r > 0);
        const pool = (attackers.length ? attackers : enemies).slice().sort((a, b) => {
            const aIn3 = range(creep.pos, a.creep.pos) <= 3 ? 0 : 1;
            const bIn3 = range(creep.pos, b.creep.pos) <= 3 ? 0 : 1;
            if (aIn3 !== bIn3) return aIn3 - bIn3;
            if (a.creep.hits !== b.creep.hits) return a.creep.hits - b.creep.hits;
            return range(creep.pos, a.creep.pos) - range(creep.pos, b.creep.pos);
        });
        const aim = pool[0].creep;
        const aimDist = range(creep.pos, aim.pos);
        if (aimDist <= 3) {
            if (creep.rangedAttack(aim) === OK) contact(op, aim);
        } else {
            const in3 = enemies.filter(e => range(creep.pos, e.creep.pos) <= 3)
                .sort((a, b) => a.creep.hits - b.creep.hits);
            if (in3.length && creep.rangedAttack(in3[0].creep) === OK) contact(op, in3[0].creep);
        }
        if (aimDist > 2) creep.moveTo(aim, { range: 2, maxRooms: 1, reusePath: 1 });
        return;
    }
    const melee = plan.allowContact === false ? enemies.filter(e => e.unit.a > 0) : [];
    const nearestMelee = melee.length ? Math.min(...melee.map(e => range(creep.pos, e.creep.pos))) : Infinity;
    if (melee.length && nearestMelee > 3 && !creep.fatigue
        && edgeDistance(creep.pos) < KITER_STAGE_EDGE) {
        // 不从房间边格/死角接战：先在边缘安全距离外走进内圈，再开始风筝。
        if (healParts(creep)) creep.heal(creep);
        if (d <= maxRange && creep.rangedAttack(target) === OK) contact(op,target);
        if (creep.moveTo(new RoomPosition(25,25,creep.room.name),
            {range:KITER_STAGE_CENTER_RANGE, maxRooms:1, reusePath:4}) !== -2) return;
    }
    if (healParts(creep)) creep.heal(creep); // RA and direct HEAL are independent.
    if (d <= maxRange && creep.rangedAttack(target) === OK) contact(op,target);
    if (plan.key==="light-wave-ranged") {
        if (d>3 || !edgeDistance(creep.pos)) creep.moveTo(target,{range:2,maxRooms:1,reusePath:3});
        return;
    }
    if (plan.allowContact === false && melee.length) {
        const shouldKite = nearestMelee <= 3 || edgeDistance(creep.pos) < KITER_STAGE_EDGE;
        if (shouldKite) {
            const safer = creep.fatigue ? null : kiteStep(creep, enemies, target);
            if (safer && isSafeKiteStep(safer, enemies)) return moveOne(creep, safer);
            if (canStandFight(creep, enemies, plan)) {
                if (d > maxRange) creep.moveTo(target,{range:3,maxRooms:1,reusePath:4});
                return;
            }
            finish(op,"no-safe-kite");
            return retreatNoContact(creep,task,op,enemies);
        }
    }
    let meleeNear = enemies.some(e => e.unit.a && range(creep.pos,e.creep.pos) <= 2);
    if (meleeNear) {
        if (!plan.allowContact) {
            if (canStandFight(creep, enemies, plan)) {
                if (d > maxRange) creep.moveTo(target,{range:3,maxRooms:1,reusePath:4});
                return;
            }
            const safer = noContactRangedStep(creep,enemies,target);
            if (safer) return moveOne(creep,safer);
            finish(op,"no-safe-kite");
            return retreatNoContact(creep,task,op,enemies);
        }
        const safer = nearbyTiles(creep).sort((a,b) => incomingAt(a,enemies)-incomingAt(b,enemies)
            || range(b,target.pos)-range(a,target.pos))[0];
        if (safer && incomingAt(safer,enemies) < incomingAt(creep.pos,enemies)) moveOne(creep,safer);
    } else if (d > maxRange) creep.moveTo(target,{range:3,maxRooms:1,reusePath:4});
}

function pairMotion(op, front, rear, enemies, target) {
    const cache = Game._outerInvaderPairMotion || (Game._outerInvaderPairMotion = {});
    if (Object.prototype.hasOwnProperty.call(cache,op.id)) return cache[op.id];
    const cover = 12 * (healParts(front) + healParts(rear));
    // Rear stays outside damage range; both can use their full direct HEAL
    // for the front. Retreat when a corner, fatigue, or damage breaks it.
    // An attacker with MOVE can advance one square on the same tick. Leave
    // that extra square before it follows; a pure ranger doesn't charge.
    const safeRear = pos => enemies.every(e => {
        const minimum = e.unit.r ? 4 : e.unit.a ? 3 : 1;
        return range(pos,e.creep.pos) >= minimum + (e.unit.a && e.unit.m ? 1 : 0);
    });
    const safeFront = pos => enemies.every(e => !e.unit.a || range(pos,e.creep.pos) >= (e.unit.m ? 4 : 3))
        && incomingAt(pos,enemies) < cover;
    const atShot = range(front.pos,target.pos) === 3;
    if (atShot && safeFront(front.pos) && safeRear(rear.pos)
        && !enemies.some(e => e.unit.a && range(front.pos,e.creep.pos) <= 3)) {
        return cache[op.id] = [front.pos,rear.pos];
    }
    let best, score = Infinity;
    const terrain = Game.map.getRoomTerrain?.(front.room.name);
    const swamp = pos => terrain?.get(pos.x,pos.y) === 2 ? 3 : 0;
    const frontTiles = nearbyTiles(front,rear), rearTiles = nearbyTiles(rear,front);
    for (const a of frontTiles) for (const b of rearTiles) {
        if (range(a,b) !== 1 || !safeRear(b) || !safeFront(a)) continue;
        if (range(a,rear.pos) === 0 && range(b,front.pos) === 0) continue;
        const shot = range(a,target.pos);
        const pressure = enemies.some(e => e.unit.a && range(a,e.creep.pos) <= 3);
        const value = Math.abs(shot-3)*10 + (pressure ? 4 : 0)
            + range(a,front.pos)*(1+swamp(a)) + range(b,rear.pos)*(1+swamp(b));
        if (value < score) { score = value; best = [a,b]; }
    }
    return cache[op.id] = best || null;
}

function fightPair(creep, task, op, mates, enemies) {
    const [front,rear] = mates;
    const target = focus(op,front,enemies);
    const touching = range(front.pos,rear.pos) === 1;
    const currentIn = incomingAt(front.pos,enemies);
    const rearIn = incomingAt(rear.pos,enemies);
    // Usable HEAL can decline as the front takes damage. Do not continue if
    // standing next to each other no longer covers it before the next volley.
    const frontHeal = 12*healParts(front), rearHeal = 12*healParts(rear);
    const cover = frontHeal + rearHeal;
    if (op.lowest < 0.60 || Math.max(currentIn,rearIn) >= cover
        || (rearIn && currentIn && (rearIn > rearHeal || currentIn > frontHeal))
        || stalled(op,op.choice.plan.rounds)) {
        finish(op,"formation-broken");
        return recycle(creep,task,true);
    }
    const order = touching && pairMotion(op,front,rear,enemies,target);
    if (!order) {
        if (currentIn || rearIn || (op.engaged && touching)) {
            finish(op,"no-safe-formation");
            return recycle(creep,task,true);
        }
        // Regroup in safety. Never let the rear chase into hostile range.
        if (creep === rear && !touching && range(rear.pos,front.pos)>1)
            return rear.moveTo(front,{range:1,maxRooms:1,reusePath:4});
        if (creep === front && touching && !op.engaged) {
            op.waitFormation ??= Game.time;
            if (Game.time - op.waitFormation > 10) finish(op,"no-safe-formation");
        }
        return;
    }
    delete op.waitFormation;
    const patient = currentIn && rearIn ? creep
        : rearIn || rear.hits < rear.hitsMax && !currentIn ? rear : front;
    if (healParts(creep)) creep.heal(patient);
    if (range(creep.pos,target.pos) <= 3 && creep.rangedAttack(target) === OK) contact(op,target);
    moveOne(creep,order[creep === front ? 0 : 1]);
}

function approach(creep, task, mates, plan) {
    if (mates.length < 2) {
        if (plan?.kind === "ranged" && plan.allowContact === false) {
            const route = safeEntryPos(creep, task.roomName);
            if (route) {
                if (creep.pos.x === route.exit.x && creep.pos.y === route.exit.y) {
                    creep.move(route.dir);
                    return;
                }
                if (creep.moveTo(route.exit, {range:0, maxRooms:1, reusePath:4}) !== -2) return;
            }
        }
        return moveRoom(creep,task.roomName);
    }
    const [front,rear] = mates;
    if (!sameRoom(front,rear)) {
        if (creep === rear) return moveRoom(rear,front.room.name);
        if (creep.pos.x === 0 || creep.pos.x === 49 || creep.pos.y === 0 || creep.pos.y === 49)
            return creep.moveTo(new RoomPosition(Math.max(1,Math.min(48,creep.pos.x)),
                Math.max(1,Math.min(48,creep.pos.y)),creep.room.name),{range:0,maxRooms:1});
        return;
    }
    if (creep === front && range(front.pos,rear.pos) === 1) return moveRoom(front,task.roomName);
    if (creep === rear) return rear.moveTo(front,{range:front.fatigue ? 1 : 0,reusePath:3});
}

function run(creep,task) {
    const op = Memory.rooms[task.roomName]?.outerInvaderOperation;
    const order = task.outerInvaderOrder;
    const atMine = creep.room.name === task.roomName;
    const intel = atMine ? observe(creep.room) : Memory.rooms[task.roomName]?.outerInvaderIntel;
    // 用户 2026-12-04：不在当前订单编制里的 defenser（打完驻守的、被替换的），
    // 在矿房内遇新危险就直接打；没危险就地驻守（让开道路）——不离开、不回收。
    const activeMember = op && order && op.id === order.id
        && Array.isArray(op.names) && op.names.includes(creep.name);
    if (atMine && !activeMember) {
        if (isBoostedDefender(creep) && !liveInvaderDanger(creep.room)) return recycle(creep, task, false);
        engageOrGarrison(creep, task);
        return;
    }
    if (!op || op.id !== order.id) {
        return backToGarrisonOrRecycle(creep,task);
    }
    if (!op.engaged && creep.memory?.boostDoneTime !== Game.time && !hasRequiredBoosts(creep)) {
        finish(op, "boost-incomplete");
        return recycle(creep, task, false);
    }
    if (hasUnclearedGroup(intel, atMine)
        && !((testedGroup(intel) && testedGroupPlan(op.choice?.plan, intel))
            || liveGroupStillCovered(op, intel))) {
        finish(op,"group-hold");
        return recycle(creep,task,true);
    }
    if (atMine && (!intel || !intel.unknown && !intel.mixed && intel.units.length === 0)) {
        // 用户 2026-12-20：强化的防守爬清场后必须立刻回主房 directRecycle，绝不驻守消耗 TTL/化合物。
        if (isBoostedDefender(creep)) return recycle(creep, task, false);
        // 用户 2026-12-04：胜利后原地驻守，不回收、不离开房间；
        // 2026-12-06 补充：驻守必须找得到不堵路的站位，找不到就回收；
        // 2026-12-07 补充：只原地治疗，不追伤员（追人会一直移动）。
        // 用户 2026-12-06（E52S26）：房里还有已部署的低级 core 时先拆它。
        if (strikeIdleCore(creep)) return;
        healInPlace(creep);
        if (!garrison(creep)) recycle(creep, task, false);
        return;
    }
    if (op.result) {
        if(atMine && (op.result==="melee-reached"||op.result==="no-safe-kite") && op.choice?.plan?.kind==="ranged"
            && op.choice.plan.allowContact===false) return retreatNoContact(creep,task,op);
        return backToGarrisonOrRecycle(creep,task);
    }
    const until = refreshDeadline(op, intel);
    if (until === null || Game.time >= until) {
        finish(op,intel?.mixed ? "mixed-threat" : until === null ? "intel-unavailable" : "intel-expired");
        return backToGarrisonOrRecycle(creep,task);
    }
    const plan = op.choice?.plan;
    if (!plan) return backToGarrisonOrRecycle(creep,task);
    if (atMine && op.choice.rated && intel.units.some(u => u && op.choice.rated.some(r =>
        r.id === u.id && (u.attack > r.attack || u.ranged > r.ranged || u.heal > r.heal
            || u.boosts.some(boost => !r.boosts.includes(boost)))))) {
        finish(op,"enemy-recovered");
        return recycle(creep,task,true);
    }
    const mates = op.names.map(n => Game.creeps[n]);
    if (mates.some(c => !c)) {
        if (op.lastSpawn === Game.time) return;
        finish(op,"member-lost");
        return backToGarrisonOrRecycle(creep,task);
    }
    if (mates.length < order.size || mates.some(c => c.spawning)) return;
    if (!atMine) return approach(creep,task,mates,plan);
    if (mates.some(c => c.room.name !== task.roomName)) {
        if (incomingAt(creep.pos,hostileCreeps(creep.room).filter(isInvader).map(c => ({creep:c,unit:OuterInvaderPlan.profile(c)}))
            .filter(e => dangerous(e.unit)))) {
            finish(op,"contact-before-assembly");
            return recycle(creep,task,true);
        }
        return approach(creep,task,mates,plan);
    }
    op.arrived ??= Game.time;
    op.lowest = Math.min(op.lowest ?? 1,...mates.map(c => c.hits / c.hitsMax));
    const units = new Map(intel.units.filter(Boolean).map(u => [u.id,u]));
    const enemies = hostileCreeps(creep.room).filter(c => units.has(c.id)).map(c => ({creep:c,unit:units.get(c.id)}));
    if (!enemies.length) {
        // 目标从 Intel 里消失但还没触发清场分支：驻守，不原地发愣也不离开。
        tryGarrison(creep,task);
        return;
    }
    return plan.kind === "pair" ? fightPair(creep,task,op,mates,enemies) : fightSingle(creep,task,op,plan,enemies);
}

Creep.prototype.outerInvaderScout = function () {
    const task = this.lastTask();
    const room = Game.rooms[task.roomName];
    if (task.keeperReturning)
        return this.room.name === task.home ? recycle(this, task, false) : moveRoom(this, task.home);
    if (task.garrisonTripwire) {
        const cfg = global.CrossShardGarrison?.config(task.home);
        const report = room && global.CrossShardGarrison?.reportTripwire(room,task.home);
        if (!cfg || cfg.active === false || (!room && Game.time >= task.arriveBy)) task.tripwireReturning = true;
        if (this.room.name===task.roomName && report?.enemies.some(e=>(e.attack||e.ranged)
            && Math.max(Math.abs(this.pos.x-e.x),Math.abs(this.pos.y-e.y))<=6)) task.tripwireReturning = true;
        if (task.tripwireReturning)
            return this.room.name===task.home ? recycle(this,task,false) : moveRoom(this,task.home);
        if (this.room.name!==task.roomName) return moveRoom(this,task.roomName);
        // Retain vision near the entry, without pressing deeper on a contact.
        // Tripwires are not economic scouts and never register this room as a mine.
        const {x,y}=this.pos;
        if (x===0||y===0||x===49||y===49) {
            const inside=new RoomPosition(Math.max(1,Math.min(48,x)),Math.max(1,Math.min(48,y)),room.name);
            this.moveTo(inside,{range:0,maxRooms:1,reusePath:2});
        }
        return;
    }
    if (room || Game.time >= task.arriveBy) {
        if (room) {
            if (!Memory.rooms[room.name]?.stationSources) global.ManagerRooms?.refreshRoom?.(room);
            StationSources.outerInvaderCount(room);
            observe(room);
        }
        const home = Memory.rooms[task.home];
        if (home?.outerInvaderScout === this.name) delete home.outerInvaderScout;
        // 中九房（有 keeper lair）没有 Invader：登记完站点记忆就回主房回收，
        // 不再原地自杀（用户要求零阵亡；1-MOVE 侦察爬在 SK 房边缘也不逗留）。
        const keeperRoom = room && (room.find(FIND_STRUCTURES)
            .some(s => s.structureType === STRUCTURE_KEEPER_LAIR)
            || Number(Memory.rooms[room.name]?.outerLairCount) > 0);
        if (keeperRoom) {
            task.keeperReturning = true;
            return this.room.name === task.home ? recycle(this, task, false) : moveRoom(this, task.home);
        }
        // One-shot intel is already recorded (or the arrival window expired).
        // No cargo to return; keep the target's retry timer and retire here.
        return this.suicide();
    }
    return moveRoom(this,task.roomName);
};

global.OuterInvaderDefense = {observe, needsScout, settleAbsent, dispatch, guardLegacy, run, retireLegacy:recycle};
