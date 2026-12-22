


Creep.prototype.repairWall = function () {

    if (this.store[RESOURCE_ENERGY] == 0) {
        return this.popTask()
    }
    const core = global.StationWork?.recoverySite?.(this.room);
    if (core && this.memory?.role === "worker" && !pro.safeZoneActive(this.room)) {
        this.popTask().addTask(UtilsTask.task(core,"buildConst","registerStationBuild"));
        return this.execLastTask();
    }
    let task = this.lastTask && this.lastTask();
    let obj = this.lastTaskObj();
    if (task?.taskName === "repairWall" && pro.retargetPerimeterRepair)
        obj = pro.retargetPerimeterRepair(this, task, obj);
    if (!obj || obj.hits >= obj.hitsMax) return this.popTask();
    if (task && task.taskName === "repairWall"
        && pro.repairWallClaim && !pro.repairWallClaim(this, task)) {
        // 同一面墙已有别人在修，且没有第二面可去：在 storage 附近等，
        // 不要继续往同一格挤（用户 2026-11-30：worker 互相堵路）。
        let home = this.room && (this.room.storage || this.room.controller);
        if (home) this.moveTo(home, {range: 1, reusePath: 10});
        return;
    }
    let code = this.repair(obj);
    // repair 的作用距离是 3；如果从矿房外绕过来，moveTo(obj,{range:3}) 会停在
    // 墙外侧。这里优先选一个「朝主房一侧」的站位，避免修墙工跑到墙外。
    let stand = pro.repairWallApproachPos(this, obj);
    if (stand && (code == ERR_NOT_IN_RANGE || !this.pos.isEqualTo(stand))) {
        let ret = this.moveTo(stand, { range: 0, reusePath: 20, visualizePathStyle: { stroke: '#fffa00' } });
        if (typeof ERR_NO_PATH == "undefined" || ret !== ERR_NO_PATH) {
            if (this.ticksToLive % 3) this.memory.dontPullMe = false;
            return;
        }
        delete this.memory.repairWallStand;
    }
    if (code == ERR_NOT_IN_RANGE) {
        // repair 的作用距离是 3：走到 3 格内即可，不需要贴到目标格上。
        this.moveTo(obj, { range: 3, reusePath: 20, visualizePathStyle: { stroke: '#fffa00' } });
    }
    if (this.ticksToLive % 3) {
        this.memory.dontPullMe = false;
    }
}


// Opt-in on the local shard. Geometry comes from the room plan, never
// from a room name. Flag removal takes effect on the next tick.
function specialDefense(room) {
    const name=typeof room==="string"?room:room?.name;
    if(!name)return;
    const live=Game.rooms?.[name] || (typeof room==="object"?room:null);
    if(live?.controller?.my===false || live?.my===false)return;
    const flag=Game.flags?.["fortress_"+name];
    const opt=flag?.pos?.roomName===name ? flag.memory : Memory.fortresses?.[name];
    if(!opt || opt.enabled===false)return;
    const cache=Game._fortressPlans ||= {};
    if(cache[name])return cache[name];
    const melee=(live?.memory||Memory.rooms?.[name])?.meleeDefense;
    const zone=opt.safeZone||melee?.safeZone;
    if(!zone || ![zone.minX,zone.maxX,zone.minY,zone.maxY].every(n=>Number.isInteger(n)&&n>0&&n<49)
        || zone.minX>zone.maxX || zone.minY>zone.maxY)return;
    const tiles=opt.perimeterTiles || Object.values(melee?.sectors||{}).flatMap(s=>s?.tiles||[]);
    if(!Array.isArray(tiles))return;
    return cache[name]={minWallHits:29000000,perimeterHitBonus:10000000,repairEnergyFloor:30000,
        repairWorkerBoost:true,workerTarget:3,maxWorkers:3,maxUpgraders:3,...opt,safeZone:zone,
        perimeterTiles:new Set(tiles.map(p=>Array.isArray(p)?p.join(","):p))};
}
function shardHasSpecialDefense() {
    return Game._fortressEnabled ??= !!(Object.keys(Memory.fortresses||{}).length
        || Object.keys(Game.flags||{}).some(n=>n.startsWith("fortress_")));
}

// 引擎在 landTime-1 清除整房 creep/PC。留出慢爬、绕路和排队出门的时间。
const NUKE_EVAC_LEAD = 250;
const NUKE_EVAC_GRACE = 3;
const NUKE_EVAC_PARK_RANGE = 21; // center (25,25): at least 3 tiles from every exit
// 落点中心 10M，5x5 环 5M；同格多发伤害叠加，rampart 先吸收。
const NUKE_DAMAGE_CENTER = 10000000;
const NUKE_DAMAGE_RING = 5000000;
// Covers up to 150k natural rampart decay during a full 50k-tick flight,
// plus a margin. Keep the bonus separate from routine repair targets.
const PERIMETER_NUKE_MARGIN = 200000;
function roomNukes(room) {
    if (!room || typeof room.find !== "function" || typeof FIND_NUKES === "undefined") return [];
    if (room._nukeScanTick !== Game.time) {
        room._nukeScanTick = Game.time;
        room._nukeScan = room.find(FIND_NUKES) || [];
    }
    return room._nukeScan;
}
/** 该墙吃到的核弹总伤害（中心格 10M、5x5 环 5M，多弹叠加）。 */
function nukeDamageOn(wall, nukes) {
    if (!wall || !wall.pos || !nukes || !nukes.length) return 0;
    let dmg = 0;
    for (let n of nukes) {
        let dist = Math.max(Math.abs(wall.pos.x - n.pos.x), Math.abs(wall.pos.y - n.pos.y));
        if (dist === 0) dmg += NUKE_DAMAGE_CENTER;
        else if (dist <= 2) dmg += NUKE_DAMAGE_RING;
    }
    return dmg;
}

// Mature rooms automatically conserve when an existing terminal fails
// or all peer links are down. New colonies without a terminal bootstrap
// normally. A local flag can force conservation before a blockade.
function conserving(room) {
    if (!room?.my || room.controller?.my===false || room.level!==8 || !room.memory) return false;
    const m=room.memory;
    if(Game.flags?.["conserve_"+room.name]?.pos.roomName===room.name)return true;
    if(m.conserveWhenIsolated===false)return false;
    const terminal=room.terminal;
    if(!terminal || terminal.my===false || terminal.isActive?.()===false){
        delete m.supplyChecked;
        return !!terminal || m.hadActiveTerminal===true || m.conserveWhenIsolated===true;
    }
    m.hadActiveTerminal=true;
    if(!Game.map?.hasTerminalConnection)return false;
    if(!Number.isFinite(m.supplyChecked)||Game.time-m.supplyChecked>=25){
        const peers=Object.values(Game.rooms).filter(r=>r.name!==room.name&&r.controller?.my
            &&r.terminal?.my&&r.terminal.isActive?.()!==false);
        m.supplyChecked=Game.time;
        m.supplyCut=(peers.length>0||m.conserveWhenIsolated===true)
            && !peers.some(r=>Game.map.hasTerminalConnection(room.name,r.name));
    }
    return m.supplyCut===true;
}

// Earlier blasts consume their shield before later nukes. Budget damage
// cumulatively inside a rolling horizon, leaving the rest for later income.
function budgetCover(room,wall,nukes,outer) {
    const lab=room.lab?.some(l=>l.pos.x===wall.pos.x && l.pos.y===wall.pos.y);
    const energy=(room.storage?.store.energy||0)+(room.terminal?.store.energy||0);
    const horizon=lab ? (energy<100000 ? 4000 : 14000) : 18000;
    let damage=0,deadline=Infinity;
    for(const n of nukes) {
        if(n.timeToLand>horizon)continue;
        const hit=nukeDamageOn(wall,[n]);
        if(hit){damage+=hit;deadline=Math.min(deadline,n.timeToLand);}
    }
    // Without an explicit perimeter, keep the higher floor on unclassified walls.
    const floor=(outer || (!specialDefense(room) && !lab)) ? 5000000 : lab ? 20000 : 50000;
    return {damage,deadline,target:Math.min(wall.hitsMax,damage ? damage+PERIMETER_NUKE_MARGIN : floor)};
}

function isPerimeterCover(cfg, wall) {
    return wall?.pos && cfg?.perimeterTiles?.has(wall.pos.x + "," + wall.pos.y);
}

function perimeterRepairTarget(cfg, wall, base, damage, outer = isPerimeterCover(cfg, wall)) {
    return Math.min(wall?.hitsMax ?? Infinity, base + damage + (outer ? cfg.perimeterHitBonus : 0));
}

function needsNukeCover(wall, damage, margin = 0) {
    return damage > 0 && wall.hits - damage < margin;
}

// For fortified or isolated rooms, one priority rule serves spawn demand, normal work and the
// siege safe-zone override. Keep stickiness only within the same priority.
function selectPerimeterRepair(room, candidates, pinnedId, margin = 1) {
    if (!candidates?.length) return;
    const cfg = specialDefense(room);
    const nukes = roomNukes(room), base = pro.wallHitsTarget(room);
    let best, pinned;
    for (const candidate of candidates) {
        const wall = typeof candidate === "string" ? Game.getObjectById(candidate) : candidate;
        if (!wall) continue;
        const outer = isPerimeterCover(cfg, wall);
        const total=nukeDamageOn(wall,nukes);
        if (total && room.memory?.deferNukeRebuild) continue;
        const budget=conserving(room) ? budgetCover(room,wall,nukes,outer) : null;
        const damage=budget?.damage ?? total;
        if (wall.hits >= (budget?.target ?? perimeterRepairTarget(cfg,wall,base,damage,outer)) * margin) continue;
        const effectiveHits = wall.hits - damage;
        // Keep the recovery safety floor after the last construction site
        // disappears and workers switch from buildConst to repairWall.
        const fragile = room.memory?.safeRecovery && wall.structureType === STRUCTURE_RAMPART
            && wall.hits < 20000;
        // A 2k cover decays in under 700 ticks. Do not let it disappear
        // while working on a nuke with hours of flight remaining.
        const critical = fragile && wall.hits < 5000 && nukes.length
            && nukes.every(n=>n.timeToLand>1500);
        const rank = critical ? -1 : budget?.damage ? budget.deadline/100000 : needsNukeCover(wall, damage, PERIMETER_NUKE_MARGIN) ? 0
            : fragile ? 1 : outer ? 2 : 3;
        // Decay can remove a future blast cover before workers finish a
        // larger deficit. Compare current HP inside this emergency tier.
        const entry = {wall, effectiveHits:critical ? wall.hits : effectiveHits, rank};
        if (wall.id === pinnedId) pinned = entry;
        if (!best || rank < best.rank || (rank === best.rank && entry.effectiveHits < best.effectiveHits)) best = entry;
    }
    if (pinned && pinned.rank === best.rank && pinned.effectiveHits <= best.effectiveHits + 250000)
        return pinned.wall;
    return best?.wall;
}
/**
 * 核弹 5x5 内需要补 rampart 的重要建筑格（用户 2026-12-04：被打的 lab /
 * factory 也要 rampart 维护）。只返回「有重要建筑、无 rampart、无工地」的
 * 格子 —— 引擎不允许同格再放工地，主体工地建完后下一 tick 自动补上。
 */
function nukeBlastRampartPositions(room, nukes) {
    let out = [];
    if (!room || typeof room.lookForAt !== "function" || !nukes || !nukes.length) return out;
    let important = {};
    // 核弹抗伤不包含塔（用户 2026-12-04 确认：不划算）——塔重建仅 5,000 能量，
    // 而抗一发核弹的 rampart 要 5M hits（5 万能量）且撑完自己归零。
    // 注意：常规镀金（rampartCover）仍保留塔 —— 那是防御价值，不是核弹保险。
    for (let t of [STRUCTURE_SPAWN, STRUCTURE_TERMINAL, STRUCTURE_STORAGE,
        STRUCTURE_POWER_SPAWN, STRUCTURE_FACTORY, STRUCTURE_NUKER, STRUCTURE_LAB]) {
        important[t] = true;
    }
    let seen = new Set();
    for (let n of nukes) {
        for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
            let x = n.pos.x + dx, y = n.pos.y + dy;
            if (x < 1 || x > 48 || y < 1 || y > 48) continue;
            let key = x * 50 + y;
            if (seen.has(key)) continue;
            seen.add(key);
            let structures = room.lookForAt(LOOK_STRUCTURES, x, y) || [];
            if (!structures.some(e => e.my && important[e.structureType])) continue;
            if (structures.some(e => e.structureType === STRUCTURE_RAMPART)) continue;
            if ((room.lookForAt(LOOK_CONSTRUCTION_SITES, x, y) || []).length) continue;
            out.push({x, y});
        }
    }
    return out;
}
function nukeEvacUntil(room) {
    if (!room) return 0;
    if (room._nukeEvacTick !== Game.time) {
        let until = Memory.nukeEvacuation?.[room.name] || 0;
        for (const nuke of roomNukes(room)) {
            if (Number.isFinite(nuke.timeToLand) && nuke.timeToLand >= 0 && nuke.timeToLand <= NUKE_EVAC_LEAD)
                until = Math.max(until, Game.time + nuke.timeToLand + NUKE_EVAC_GRACE);
        }
        room._nukeEvacTick = Game.time;
        room._nukeEvacUntil = until;
    }
    return room._nukeEvacUntil;
}

function nukeExits(room) {
    return room._nukeEvacExits || (room._nukeEvacExits = Game.map?.describeExits?.(room.name) || {});
}

function nukeBorderDistance(pos, dir) {
    switch (+dir) {
        case 1: return pos.y;
        case 3: return 49 - pos.x;
        case 5: return 49 - pos.y;
        case 7: return pos.x;
        default: return Infinity;
    }
}

function approachingNukedRoom(room, pos) {
    if (Math.min(pos.x, 49 - pos.x, pos.y, 49 - pos.y) > 1) return undefined;
    const exits = nukeExits(room);
    for (const dir in exits) {
        const next = exits[dir];
        if (nukeBorderDistance(pos, dir) <= 1 && Memory.nukeEvacuation?.[next] > Game.time) return next;
    }
}

function reachableNukeExit(unit, room, previous) {
    const preferred = [], fallback = [];
    const exits = nukeExits(room);
    for (const dir in exits) {
        const shelter = Game.rooms[exits[dir]];
        if (Memory.nukeEvacuation?.[exits[dir]] > Game.time || nukeEvacUntil(shelter) > Game.time) continue;
        const choices = shelter?.controller?.owner && !shelter.controller.my ? fallback : preferred;
        for (const pos of room.find(+dir) || []) {
            if (previous && previous.x === pos.x && previous.y === pos.y) continue;
            choices.push(pos);
        }
    }
    const options = {maxRooms: 1, maxOps: 1800, ignoreCreeps: !previous};
    const pos = (preferred.length && unit.pos.findClosestByPath(preferred, options))
        || (fallback.length && unit.pos.findClosestByPath(fallback, options));
    if (!pos) return null;
    const dir = Object.keys(exits).find(d => nukeBorderDistance(pos, d) === 0);
    return dir ? {x: pos.x, y: pos.y, dir: +dir, shelter: exits[dir]} : null;
}

function moveForNuke(unit, target, range, reusePath = 5) {
    // Do not route through BetterMove's room/role hooks or W31's safe-zone
    // fence. Only this emergency intent is authorized to bypass the fence.
    unit._nukeEvacMoveAuthorized = true;
    try {
        if (typeof target === "number") return unit.move(target);
        const moveTo = unit.powers ? unit.moveTo : (unit.originMoveTo || unit.moveTo);
        return moveTo.call(unit, target, {range, maxRooms: 1, reusePath, ignoreCreeps: false});
    } finally {
        unit._nukeEvacMoveAuthorized = false;
    }
}

function nukeShelterCanPark(room, pos) {
    const terrain = room.getTerrain?.();
    if (!terrain) return true;
    const open = [];
    const unitTypes = [LOOK_CREEPS, LOOK_POWER_CREEPS];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        if (!dx && !dy) continue;
        const x = pos.x + dx, y = pos.y + dy;
        if (terrain.get(x, y) & TERRAIN_MASK_WALL) continue;
        const structures = room.lookForAt?.(LOOK_STRUCTURES, x, y) || [];
        if (structures.some(s => s.structureType === STRUCTURE_RAMPART
            ? !s.my && !s.isPublic : OBSTACLE_OBJECT_TYPES.includes(s.structureType))) continue;
        if (unitTypes.some(type => (room.lookForAt?.(type, x, y) || []).some(unit => {
            const evac = unit.my && unit.memory?._nukeEvac;
            return evac?.parked?.roomName === room.name && evac.parked.x === x && evac.parked.y === y
                && Memory.nukeEvacuation?.[evac.origin] > Game.time;
        }))) continue;
        open.push([x, y]);
    }
    if (open.length < 3) return false;
    // Neighbours must be able to get around the parked unit. Merely counting
    // open tiles would still park at the mouth of a one-tile passage.
    const connected = [open.pop()];
    for (let i = 0; i < connected.length && open.length; i++) {
        const [x, y] = connected[i];
        for (let j = open.length - 1; j >= 0; j--) {
            if (Math.max(Math.abs(x - open[j][0]), Math.abs(y - open[j][1])) <= 1)
                connected.push(open.splice(j, 1)[0]);
        }
    }
    return !open.length;
}

const SAFE_ZONE_ALERT_TICKS = 50;
const SAFE_ZONE_ALERT_MEMORY = "_w31SafeZoneUntil";
const SAFE_ZONE_PULL_MEMORY = "_w31SafeZonePullState";
const SAFE_ZONE_CIVILIAN_ROLES = new Set([
    "worker", "carrier", "upgrader", "harvester", "minRoomWorker",
    "outerHarvestEnergyCarrier", "harvestEnergyKeeper", "harvestEnergyOuterKeeper",
    "harvestMineralKeeper", "harvestMineralOuterKeeper", "reserver", "crossShardBuilder",
    "outerOccupier", "crossTrade", "PBCarrier", "carrierDeposits", "harDeposits", "npcSalvage",
]);
// 警戒期允许孵化的角色（用户 2026-12-03）：内部运营 + 防守/战斗队。
const SAFE_ZONE_ALERT_SPAWN_ROLES = new Set([
    "carrier", "worker",
    "team", "raL1", "raL2", "raL3", "raL4", "raL5", "raL7",
    "outerHarvestDefenser", "meleeSentry", "atk2", "heal2",
]);

function isCivilian(creep) {
    return !!(creep && creep.memory && SAFE_ZONE_CIVILIAN_ROLES.has(creep.memory.role));
}

function roomMemory(roomName, room) {
    return (room && room.memory)
        || (Memory.rooms && Memory.rooms[roomName])
        || (room && (room.memory = {}));
}

// 用户 2026-12-20：W31N51 等特殊防守房在有健康跨 shard 驻守（A1H1/A2H2）时保持正常运营，
// 不因敌军进房就暂停民用补员或把矿工/搬运/升级工赶回 safeZone。
// 无驻守、真实破墙 siege 或核弹撤离时仍维持原有保护。
function hasActiveGarrison(room) {
    if (!room || !room.name) return false;
    if (room._hasActiveGarrison && room._hasActiveGarrison.tick === Game.time) {
        return room._hasActiveGarrison.ok;
    }
    let ok = false;
    if (global.CrossShardGarrison?.keeperStatus?.(room)?.ready === true) {
        ok = true;
    } else if (typeof FIND_MY_CREEPS !== "undefined" && typeof room.find === "function") {
        let creeps = room.find(FIND_MY_CREEPS) || [];
        let atk = 0, heal = 0;
        for (const c of creeps) {
            if (!c || c.spawning || typeof c.getActiveBodyparts !== "function") continue;
            const tasked = (c.memory?.tasks || []).some(t => t?.taskName === "crossShardGarrison"
                && (t.garrisonRoom || t.roomName) === room.name);
            if (!tasked) continue;
            if (c.getActiveBodyparts(ATTACK) > 0 || c.getActiveBodyparts(RANGED_ATTACK) > 0) atk++;
            if (c.getActiveBodyparts(HEAL) > 0) heal++;
        }
        ok = atk >= 1 && heal >= 1;
    }
    room._hasActiveGarrison = {tick: Game.time, ok};
    return ok;
}

function safeZoneAlertActive(room, roomName) {
    roomName = roomName || (room && room.name);
    if (global.StationSiege?.get(room)) return true;
    if (!specialDefense(roomName)) return false;
    if (room && hasActiveGarrison(room)) return false;
    let memory = roomMemory(roomName, room);
    if (room && pro.armedHostiles(room).length) {
        memory[SAFE_ZONE_ALERT_MEMORY] = Game.time + SAFE_ZONE_ALERT_TICKS;
    }
    return !!(memory && memory[SAFE_ZONE_ALERT_MEMORY] >= Game.time);
}

function setPullProtection(creep, protect) {
    if (!creep || !creep.memory) return;
    let memory = creep.memory;
    if (protect) {
        if (!memory[SAFE_ZONE_PULL_MEMORY]) {
            memory[SAFE_ZONE_PULL_MEMORY] = {
                hadValue: Object.prototype.hasOwnProperty.call(memory, "dontPullMe"),
                value: memory.dontPullMe,
            };
        }
        if (memory.dontPullMe !== true) memory.dontPullMe = true;
        return;
    }
    let previous = memory[SAFE_ZONE_PULL_MEMORY];
    if (!previous) return;
    if (previous.hadValue) memory.dontPullMe = previous.value;
    else delete memory.dontPullMe;
    delete memory[SAFE_ZONE_PULL_MEMORY];
}

function safeZoneForCreep(creep) {
    if (creep && creep._nukeEvacMoveAuthorized) return null;
    if (!isCivilian(creep)) {
        setPullProtection(creep, false);
        return null;
    }
    if (!shardHasSpecialDefense() && !global.StationSiege?.get(creep.room)) {
        if (creep.memory[SAFE_ZONE_PULL_MEMORY]) setPullProtection(creep, false);
        return null;
    }
    let currentName = creep.room && creep.room.name || creep.pos && creep.pos.roomName;
    let homeName = creep.memory.roomName;
    let currentRoom = currentName && (Game.rooms && Game.rooms[currentName]
        || (creep.room && creep.room.name === currentName ? creep.room : undefined));
    let homeRoom = homeName && Game.rooms && Game.rooms[homeName];
    const siege = global.StationSiege?.get(currentRoom);
    if (siege) {
        if (specialDefense(currentName)) currentRoom.memory[SAFE_ZONE_ALERT_MEMORY]=Game.time+SAFE_ZONE_ALERT_TICKS;
        setPullProtection(creep, true);
        return {roomName:currentName,room:currentRoom,cfg:{safeZone:siege.zone},siege};
    }
    let roomName = specialDefense(currentName) ? currentName
        : (specialDefense(homeName) ? homeName : undefined);
    if (!roomName || !safeZoneAlertActive(roomName === currentName ? currentRoom : homeRoom, roomName)) {
        setPullProtection(creep, false);
        return null;
    }
    setPullProtection(creep, true);
    return {roomName, cfg: specialDefense(roomName), room: roomName === currentName ? currentRoom : homeRoom};
}

function civilianMoveRestricted(creep) {
    if (!isCivilian(creep)) return false;
    if (global.StationSiege?.get(creep.room)) return true;
    if (!shardHasSpecialDefense()) return false;
    let currentName = creep.room && creep.room.name || creep.pos && creep.pos.roomName;
    let homeName = creep.memory.roomName;
    let roomName = specialDefense(currentName) ? currentName
        : (specialDefense(homeName) ? homeName : undefined);
    if (!roomName) return false;
    let room = roomName === currentName
        ? (creep.room || Game.rooms && Game.rooms[roomName])
        : (Game.rooms && Game.rooms[roomName]);
    let memory = room && room.memory || Memory.rooms && Memory.rooms[roomName];
    if (memory && memory[SAFE_ZONE_ALERT_MEMORY] >= Game.time) return true;
    if (!room) return false;
    let hostiles = room._stationArmedHostiles && room._stationArmedHostiles.tick === Game.time
        ? room._stationArmedHostiles.list
        : (room.getHostileCreeps ? room.getHostileCreeps() : room.find(FIND_HOSTILE_CREEPS));
    return !!(hostiles || []).some(hostile => hostile
        && typeof hostile.getActiveBodyparts === "function"
        && (hostile.getActiveBodyparts(ATTACK) > 0 || hostile.getActiveBodyparts(RANGED_ATTACK) > 0));
}

function safeZoneAnchor(info) {
    if (info?.siege) return info.siege.anchor;
    let zone = info && info.cfg && info.cfg.safeZone;
    if (!zone) return null;
    let room = info.room;
    if (room && room.storage && room.storage.pos
        && info.cfg.safeZone.minX <= room.storage.pos.x && room.storage.pos.x <= info.cfg.safeZone.maxX
        && info.cfg.safeZone.minY <= room.storage.pos.y && room.storage.pos.y <= info.cfg.safeZone.maxY) {
        return room.storage.pos;
    }
    return new RoomPosition(Math.round((zone.minX + zone.maxX) / 2),
        Math.round((zone.minY + zone.maxY) / 2), info.roomName);
}

function isInZone(info, pos) {
    let zone = info && info.cfg && info.cfg.safeZone;
    return !!(zone && pos && pos.roomName === info.roomName
        && pos.x >= zone.minX && pos.x <= zone.maxX
        && pos.y >= zone.minY && pos.y <= zone.maxY);
}

function safeLabLogistics(creep, room, task, obj, inside) {
    if (creep.memory.role !== "carrier" || !task || obj?.pos?.roomName !== room.name || !inside(obj.pos)) return false;
    const job = task.taskName;
    if (obj.structureType === STRUCTURE_LAB) return job === "carryRes" || job === "fillRes";
    if (obj.id && obj.id === room.memory.stationLab?.unboostContainer) {
        return job === "carryAllTask" || (job === "carryRes"
            && creep.memory.tasks?.some(leaf => leaf.taskName === "carryAllTask" && leaf.id === obj.id));
    }
    if (obj !== room.storage && obj !== room.terminal) return false;
    if (task.labLogistics) return job === "fillAllTask" || job === "fillRes";
    if (job === "fillRes") return !!creep.memory.tasks?.some(leaf =>
        leaf.labLogistics && leaf.taskName === "fillAllTask" && leaf.id === obj.id);
    if (job !== "carryRes") return false;
    if (task.regFun === "registerCarryBoostRes" || task.regFun === "registerStationLabCarry") return true;
    // fillRes can push an ordinary withdrawal from storage/terminal. Let it
    // finish only if its pending delivery is to a Lab in the safe zone.
    return creep.memory.tasks?.some(leaf => {
        if (leaf.taskName !== "fillRes" || leaf.resType !== task.resType) return false;
        const lab = Game.getObjectById(leaf.id);
        return lab?.structureType === STRUCTURE_LAB && lab.pos?.roomName === room.name && inside(lab.pos);
    });
}

function distanceToZone(zone, pos) {
    return Math.max(zone.minX - pos.x, 0, pos.x - zone.maxX,
        zone.minY - pos.y, pos.y - zone.maxY);
}

function blockedMoveCode() {
    return typeof ERR_NO_PATH === "undefined" ? -2 : ERR_NO_PATH;
}

/**
 * 警戒期间民用爬的区内后勤（用户 2026-12-03）：
 *   「carrier 正常内部运营，只是不离开安全区 —— 填 hive、填塔照常进行，
 *    甚至 worker 可以继续修墙。」
 * 任务目标被安全区拦下（在区外/外房）时，载能的爬先补核心区的塔和 hive，
 * 空手的爬回核心取能，而不是全部站到 anchor 上等警戒结束。
 * 只接管本来就要出区的动作；有搬运能力的爬才参与，区内任务不受影响。
 */
function safeZoneLogistics(creep, info, room) {
    let store = creep.store || {};
    let energy = store[RESOURCE_ENERGY] || 0;
    let capacity = store.getCapacity
        ? store.getCapacity(RESOURCE_ENERGY)
        : (typeof creep.carryCapacity == "number" ? creep.carryCapacity : 0);
    if (!capacity || capacity <= 0) return false;
    let energyOf = s => s && s.store ? (s.store[RESOURCE_ENERGY] || 0) : (s && s.energy || 0);
    let freeOf = s => s && s.store && s.store.getFreeCapacity
        ? s.store.getFreeCapacity(RESOURCE_ENERGY)
        : Math.max(0, (s && s.energyCapacity || 0) - energyOf(s));
    let usable = s => !!(s && s.pos && !s._used && pro.inSafeZone(room, s.pos));
    // 用户 2026-12-03：「不要一直补塔，先补 hive」；hive 满了才补塔。
    let fillTowers = (room.tower || []).filter(t => usable(t) && freeOf(t) > 0
        && (!Number.isFinite(room.memory?.towerRefillAt) || !global.StationTower?.needsRefill
            || StationTower.needsRefill(room,t)))
        .sort((a, b) => energyOf(a) - energyOf(b));
    let hive = [];
    for (let list of [room.spawn || [], room.extension || []]) {
        for (let s of list) {
            if (usable(s) && freeOf(s) > 0) hive.push(s);
        }
    }
    hive.sort((a, b) => creep.pos.getRangeTo(a.pos) - creep.pos.getRangeTo(b.pos));
    // 用户 2026-12-03：「不要一直补塔，先补 hive」—— 先保证 spawn 有人可孵，
    // hive 满了才轮到塔（塔本来就靠持续消耗慢慢磨）。
    // A safe rectangle may contain disconnected pockets. Native moveTo
    // follows incomplete paths, so verify the end tile before committing.
    const dry=info.siege && creep.memory.role==="carrier" && !energyOf(room.storage) && !energyOf(room.terminal);
    const reachable=s=>{
        if (!dry || creep.pos.getRangeTo(s.pos)<=1 || !creep.pos.findPathTo) return true;
        const path=creep.pos.findPathTo(s.pos,{range:1,maxRooms:1,
            costCallback:(_,matrix)=>StationSiege.cost(info.siege,matrix,creep.pos)});
        const end=path[path.length-1];
        return end && Math.max(Math.abs(end.x-s.pos.x),Math.abs(end.y-s.pos.y))<=1;
    };
    let target = dry && energy ? [...hive,...fillTowers].find(reachable) : hive[0] || fillTowers[0];
    if (energy > 0) {
        if (!target && usable(room.storage) && room.storage.store
            && room.storage.store.getFreeCapacity
            && room.storage.store.getFreeCapacity(RESOURCE_ENERGY) > 0) target = room.storage;
        if (!target) return false;
        if (creep.pos.getRangeTo(target.pos) <= 1) creep.transfer(target, RESOURCE_ENERGY);
        else creep.moveTo(target, {range: 1, reusePath: 10});
        return true;
    }
    if (!target) return false;
    let source = [room.storage, room.terminal].find(s => usable(s) && energyOf(s) > 0);
    if (!source && info.siege && creep.memory.role==="carrier" && !room._siegeSupply) {
        // Both stores can be empty while miners are sheltering. Keep one
        // local carrier on a safe withdrawal, without stealing repair stock.
        const reserved=Object.values(room.memory?.stationLab?.boostLabMap||{}).flat();
        const reserves=[...(room.link||[]), ...(room.container||[]),
            ...(room.lab||[]).filter(l=>energyOf(l)>1000 && !reserved.includes(l.id)
                && !room._boost_waiting?.has(l.mineralType))];
        source=reserves.find(s=>usable(s) && energyOf(s)>0
            && !(s===info.siege.source && info.siege.repairs?.jobs?.size)
            && !room.used?.[s.id] && reachable(s));
        if (source) room._siegeSupply=source;
    }
    if (!source) return false;
    if (creep.pos.getRangeTo(source.pos) <= 1) {
        if (dry && source.structureType==="lab")
            creep.withdraw(source,RESOURCE_ENERGY,Math.min(energyOf(source)-1000,creep.store.getFreeCapacity(RESOURCE_ENERGY)));
        else creep.withdraw(source, RESOURCE_ENERGY);
    }
    else creep.moveTo(source, {range: 1, reusePath: 10});
    return true;
}

function nextRoomPosition(pos, direction) {
    // Screeps 方向常量：1=TOP, 2=TOP_RIGHT, 3=RIGHT, 4=BOTTOM_RIGHT,
    // 5=BOTTOM, 6=BOTTOM_LEFT, 7=LEFT, 8=TOP_LEFT（此前映射写反，
    // 8 被当成右下，南边界向北一步被误判成区外 → worker 卡死，2026-12-03）。
    const offsets = {
        1: [0, -1], 2: [1, -1], 3: [1, 0], 4: [1, 1],
        5: [0, 1], 6: [-1, 1], 7: [-1, 0], 8: [-1, -1],
    };
    let delta = offsets[direction];
    if (!delta) return null;
    let x = pos.x + delta[0], y = pos.y + delta[1];
    // Protected bounds are inside the room. Any border crossing is
    // therefore always an unsafe step while a civilian is protected.
    if (x < 0 || x > 49 || y < 0 || y > 49) return null;
    return {x, y, roomName: pos.roomName};
}

let pro = {
    conserving,
    stationName: "stationDefense",
    specialConfig(room) {
        return specialDefense(room);
    },
    repairWorkerBoost(room) {
        let cfg = specialDefense(room);
        return !!(cfg && cfg.repairWorkerBoost);
    },
    repairWorkerCap(room) {
        let cfg = specialDefense(room);
        // 用户 2026-12-04：W31N51 在 nuke 存在期间 worker 默认三只
        // （直到不存在 nuke 才回普通规则）。
        if (cfg && roomNukes(room).length) return 3;
        return (cfg && cfg.workerCap) || 0;
    },
    workerTarget(room) {
        let cfg = specialDefense(room);
        return (cfg && cfg.workerTarget) || 0;
    },
    maxWorkerCount(room) {
        let cfg = specialDefense(room);
        return (cfg && cfg.maxWorkers) || 0;
    },
    minUpgraderCount(room) {
        let cfg = specialDefense(room);
        return (cfg && cfg.minUpgraders) || 0;
    },
    maxUpgraderCount(room) {
        let cfg = specialDefense(room);
        return (cfg && cfg.maxUpgraders) || 0;
    },
    /** 本 tick 房间内是否有带武装的敌对爬（safe zone / 暂停民用补员用）。 */
    armedHostiles(room) {
        if (!room) return [];
        if (room._stationArmedHostiles && room._stationArmedHostiles.tick === Game.time)
            return room._stationArmedHostiles.list;
        let hostiles = room.getHostileCreeps ? room.getHostileCreeps() : room.find(FIND_HOSTILE_CREEPS);
        let list = (hostiles || []).filter(c => c && typeof c.getActiveBodyparts === "function" && (
            c.getActiveBodyparts(ATTACK) > 0 || c.getActiveBodyparts(RANGED_ATTACK) > 0));
        room._stationArmedHostiles = {tick: Game.time, list};
        return list;
    },
    safeZoneActive(room) {
        return safeZoneAlertActive(room, room && room.name);
    },
    safeZoneForCreep(creep) {
        return safeZoneForCreep(creep);
    },
    /** Narrow, read-only policy check used by movement-engine push/pull paths. */
    isCivilianMoveRestricted(creep) {
        return civilianMoveRestricted(creep);
    },
    inSafeZone(room, pos) {
        const siege = global.StationSiege?.get(room);
        if (siege) return !!pos && siege.safe(pos);
        let cfg = specialDefense(room), zone = cfg && cfg.safeZone;
        if (!zone || !pos) return false;
        return pos.x >= zone.minX && pos.x <= zone.maxX
            && pos.y >= zone.minY && pos.y <= zone.maxY;
    },
    /**
     * 特殊房遇武装入侵后，在 50 tick 短警戒窗口内保护民用爬。
     * 外出中的本房民用回到核心；在区内时 worker 可修区内 rampart，
     * 其余任务只要目标仍在区内就可继续。移动 API 另有逐步边界闸。
     */
    safeZoneTick(creep) {
        if (!creep || !creep.room || creep.spawning) return false;
        if (!shardHasSpecialDefense() && !global.StationSiege?.get(creep.room)) {
            if (creep.memory?.role === "crossShardBuilder" && global.StrategyBuildCrossShard?.holdRelief?.(creep)) return true;
            return false;
        }
        if (creep.memory?.role === "crossShardBuilder" && global.StrategyBuildCrossShard?.holdRelief?.(creep)) return true;
        let info = safeZoneForCreep(creep);
        if (!info || !info.cfg || !info.cfg.safeZone) return false;
        let room = info.room;
        let role = creep.memory && creep.memory.role;
        let inside = pos => pro.inSafeZone(room, pos);
        let anchor = safeZoneAnchor(info);
        let currentRoomName = creep.room.name || creep.pos.roomName;
        if (currentRoomName !== info.roomName) {
            // Out-miners/haulers and builders already on the route return to
            // their protected room; movement wrapper fences the destination room.
            creep.moveTo(anchor, {range: 1, reusePath: 0});
            return true;
        }
        if (info.siege && StationSiege.civilian(creep,info.siege)) return true;
        if (info.siege) {
            // Safe internal logistics and lab tasks can run normally. Reject
            // exposed targets, including salvage and stale tasks across rooms.
            const task = creep.lastTask?.();
            const target = creep.lastTaskObj?.()?.pos || (task?.x != null ? task : null);
            if (!task && role==="carrier" && !room.storage?.store?.[RESOURCE_ENERGY]
                && !room.terminal?.store?.[RESOURCE_ENERGY] && (creep.store?.getUsedCapacity?.() ?? 0)===(creep.store?.[RESOURCE_ENERGY] || 0)
                && safeZoneLogistics(creep,info,room)) return true;
            if ((!target || inside(target)) && !global.StationWork?.recoverySite?.(room,inside)) return false;
            if (task?.taskName === "boostCreepBodyPart" || task?.taskName === "recycleCreep") return false;
            if (role !== "worker" && role !== "crossShardBuilder" && (!target || inside(target))) return false;
        }
        if (!inside(creep.pos)) {
            creep.moveTo(anchor, {range: 1, reusePath: 0});
            return true;
        }
        if (role === "worker" || role === "crossShardBuilder") {
            const core = global.StationWork?.recoverySite?.(room, inside);
            if (core && creep.store?.[RESOURCE_ENERGY] > 0) {
                // A loaded worker can build inside the fence even while the
                // ordinary task stack is suspended. Do not drain it on a lab wall.
                const rc = creep.build(core);
                if (rc === ERR_NOT_IN_RANGE) creep.moveTo(core, {range:3, reusePath:0, maxRooms:1});
                return true;
            }
            if (core) {
                // No storage may remain after a breach. Reuse local salvage
                // without crossing the fence, or wait inside for a safe route.
                const stock = [room.storage, room.terminal, ...(room.container || [])]
                    .find(s => s?.store?.[RESOURCE_ENERGY] > 0 && inside(s.pos));
                const source = stock || (room._recoverySalvage ??= [
                    ...room.find(FIND_DROPPED_RESOURCES), ...room.find(FIND_RUINS), ...room.find(FIND_TOMBSTONES)
                ].find(s => inside(s.pos) && (s.store?.[RESOURCE_ENERGY] > 0
                    || s.resourceType === RESOURCE_ENERGY && s.amount > 0)) || false);
                if (source) {
                    if (creep.pos.getRangeTo(source.pos) > 1) creep.moveTo(source,{range:1,maxRooms:1,reusePath:3});
                    else if (source.store) creep.withdraw(source,RESOURCE_ENERGY);
                    else creep.pickup(source);
                }
                return true;
            }
        }
        if (role === "worker") {
            // 修墙工空仓时先回核心 storage 取能，避免站在 rampart 边空转。
            if (creep.store && !(creep.store[RESOURCE_ENERGY] > 0)
                && room.storage && room.storage.store[RESOURCE_ENERGY] > 0) {
                if (creep.pos.isNearTo(room.storage.pos)) creep.withdraw(room.storage, RESOURCE_ENERGY);
                else creep.moveTo(room.storage, {range: 1, reusePath: 10});
                return true;
            }
            // 警戒期 carrier 全灭/老死时，修墙工先帮 hive 补能：付不起替补
            // carrier 的体型就没人再填 hive，警戒拖得越久房越空
            // （2026-12-03 现场：唯一 carrier 老死后 hive 只剩零头）。
            let noCarrier = typeof room.creeps == "function"
                && room.creeps("carrier", false).length === 0;
            let hiveStarved = creep.store && creep.store[RESOURCE_ENERGY] > 0
                && noCarrier && (room.energyCapacityAvailable || 0) > 0
                && room.energyAvailable < room.energyCapacityAvailable * 0.98;
            if (hiveStarved && safeZoneLogistics(creep, info, room)) return true;
            let ramparts = room.find(FIND_MY_STRUCTURES, {filter: s =>
                s.structureType === STRUCTURE_RAMPART && s.hits < s.hitsMax && inside(s.pos)});
            const rampart = selectPerimeterRepair(room, ramparts, creep.memory.repairWallTarget);
            if (rampart) {
                // 允许同修一面墙，站位仍由 repairWallApproachPos 分开。
                creep.memory.repairWallTarget = rampart.id;
                let base = room.storage || room.controller;
                // There is no walkable tile strictly closer than Storage to
                // its own cover or an adjacent terminal. Both positions have
                // already passed the safe-zone and threat checks above.
                const coreDistance = base?.pos && rampart.pos.getRangeTo(base.pos);
                const coreSide = coreDistance <= 1 || (base?.pos
                    && creep.pos.getRangeTo(base.pos) < coreDistance);
                let inRepairRange = creep.pos.getRangeTo(rampart.pos) <= 3;
                if (coreSide && inRepairRange) creep.repair(rampart);
                else if (coreDistance <= 1 && !inRepairRange) creep.moveTo(anchor, {range: 1, reusePath: 0});
                else {
                    let stand = pro.repairWallApproachPos(creep, rampart);
                    if (stand) creep.moveTo(stand, {range: 0, reusePath: 0});
                    else creep.moveTo(anchor, {range: 1, reusePath: 0});
                }
                return true;
            }
        }
        let task = creep.lastTask && creep.lastTask();
        let obj = creep.lastTaskObj && creep.lastTaskObj();
        if (safeLabLogistics(creep, room, task, obj, inside)) return false;
        // 其余只放行区内塔/spawn/extension 的 fillRes，不放开区外搬运。
        let defensiveFill = !!(task && task.taskName === "fillRes" && obj && obj.pos
            && inside(obj.pos) && (obj.structureType === STRUCTURE_TOWER
                || obj.structureType === STRUCTURE_SPAWN
                || obj.structureType === STRUCTURE_EXTENSION));
        if (defensiveFill) return false;
        if (safeZoneLogistics(creep, info, room)) return true;
        creep.moveTo(anchor, {range: 1, reusePath: 0});
        return true;
    },
    /** 特殊房被武装敌人入侵时暂停 energykeeper / upgrader 等民用补员。 */
    civilianSpawnPaused(room) {
        return pro.safeZoneActive(room) || pro.nukeEvacActive(room);
    },
    /** Same room-wide window for everyone, including ordinary rooms and PC. */
    nukeEvacActive(room) {
        return nukeEvacUntil(room) > Game.time;
    },
    prepareNukeEvacuation(rooms) {
        let active = Memory.nukeEvacuation;
        const hadEvacuation = !!active;
        // Incoming nukes have a 250-tick warning; on shard3 save-cpu mode a
        // staggered 5-tick scan per room avoids 14 room.find(FIND_NUKES)
        // calls every tick while keeping the same evacuation lead.
        const staggered = typeof isSaveCpu !== "undefined" && isSaveCpu;
        for (const room of rooms) {
            let until;
            if (staggered && (Game.time + (room.hashCode ? room.hashCode() : 0)) % 5 !== 0) {
                until = active ? active[room.name] || 0 : 0;
            } else {
                until = nukeEvacUntil(room);
            }
            if (until > Game.time) {
                if (!active) active = Memory.nukeEvacuation = {};
                active[room.name] = until;
            }
        }
        if (active) {
            for (const name in active) if (active[name] <= Game.time) delete active[name];
            if (!Object.keys(active).length) delete Memory.nukeEvacuation;
        }
        // Also walk the units once on expiry to clear the parking state.
        return hadEvacuation || !!active;
    },
    /**
     * 核弹抢修进行中：有在途核弹、且 5x5 内至少一面 rampart 未达保护
     * 判据：任一核弹覆盖墙「hits - nuke.damage < 0」。用于 ① 修墙工编制 +2
     * （用户 2026-12-04：「核弹期间 worker 多一两只」）；② 核弹期
     * upgraderStarved 不拦修墙。所有有效值转正后自动回常规。
     */
    nukeRepairActive(room) {
        if (!room) return false;
        let nukes = roomNukes(room);
        if (!nukes.length) return false;
        let map = pro.needRepairWallMap[room.name];
        if (!map || !map.length) return false;
        const margin = specialDefense(room)?.perimeterTiles || conserving(room) ? PERIMETER_NUKE_MARGIN : 0;
        for (let id of map) {
            let w = Game.getObjectById(id);
            if (!w || !w.pos) continue;
            let dmg = conserving(room) ? budgetCover(room,w,nukes,false).damage : nukeDamageOn(w,nukes);
            if (needsNukeCover(w, dmg, margin)) return true;
        }
        return false;
    },
    /**
     * Pauses the task stack rather than replacing it. Keep the source room
     * in creep Memory so crossing or a global reset cannot end the hold.
     */
    nukeEvacTick(creep) {
        const room = creep?.room;
        const pos = creep?.pos;
        if (!room || !pos || creep.spawning || !creep.memory) return false;
        const leaving = pro.nukeEvacActive(room);
        let state = creep.memory._nukeEvac;
        if (!leaving && state && !(Memory.nukeEvacuation?.[state.origin] > Game.time)) {
            delete creep.memory._nukeEvac;
            state = undefined;
        }
        const origin = leaving ? room.name : state?.origin || approachingNukedRoom(room, pos);
        if (!origin) return false;
        if (state?.origin !== origin) state = creep.memory._nukeEvac = {origin};
        creep._nukeEvacHandled = Game.time;
        // Formation/strategy code may have submitted an earlier move intent.
        creep.cancelOrder?.("move");
        if (creep.fatigue > 0) return true;
        if (!leaving) {
            const parked = state.parked;
            if (parked?.roomName === room.name && parked.x === pos.x && parked.y === pos.y) return true;
            if (Math.min(pos.x, 49 - pos.x, pos.y, 49 - pos.y) < 3) {
                moveForNuke(creep, new RoomPosition(25, 25, room.name), NUKE_EVAC_PARK_RANGE);
            } else if (nukeShelterCanPark(room, pos)) {
                state.parked = {roomName: room.name, x: pos.x, y: pos.y};
            } else {
                const distance = Math.max(Math.abs(pos.x - 25), Math.abs(pos.y - 25));
                const range = Math.max(0, Math.min(NUKE_EVAC_PARK_RANGE, distance - 1));
                moveForNuke(creep, new RoomPosition(25, 25, room.name), range, 0);
            }
            return true;
        }
        const progressed = state.lastX !== pos.x || state.lastY !== pos.y;
        if (progressed) {
            state.lastX = pos.x;
            state.lastY = pos.y;
            state.lastProgress = Game.time;
        }
        let exit = state.exit;
        if (exit && (Memory.nukeEvacuation?.[exit.shelter] > Game.time
            || (!progressed && Game.time - state.lastProgress >= 6))) {
            state.avoid = exit;
            delete state.exit;
            exit = null;
        }
        if (!exit && !(state.retry > Game.time)) {
            exit = reachableNukeExit(creep, room, state.avoid)
                || (state.avoid && reachableNukeExit(creep, room, null));
            if (exit) {
                state.exit = exit;
                state.lastProgress = Game.time;
            } else state.retry = Game.time + 3;
            delete state.avoid;
        }
        if (exit) {
            const code = pos.x === exit.x && pos.y === exit.y
                ? moveForNuke(creep, exit.dir)
                : moveForNuke(creep, new RoomPosition(exit.x, exit.y, room.name), 0);
            if (code === blockedMoveCode()) {
                state.avoid = exit;
                delete state.exit;
            }
        }
        return true;
    },
    /**
     * 警戒期出兵白名单（用户 2026-12-03：「被打战时就只 spawn carrier 和
     * worker 还有防守爬」）。StationHive.trySpawn 统一过这道闸：特殊防守房
     * 处于警戒时，除内部运营（carrier/worker）与防守/战斗队外一律不孵。
     */
    spawnAllowedDuringAlert(room, role) {
        if (pro.nukeEvacActive(room)) return false;
        if (!specialDefense(room) && !global.StationSiege?.get(room)) return true;
        if (!safeZoneAlertActive(room, room && room.name)) return true;
        return SAFE_ZONE_ALERT_SPAWN_ROLES.has(role) || role === "lowLevelDefense";
    },
    /**
     * 「本房能量够不够养一只修墙 worker」的门槛（只看 storage）。
     *
     * 修 rampart 是**纯消耗**：1 能量换 100 血，RCL8 满血 3 亿 ⇒ **单个墙约需 300 万能量**，
     * 远超一房 storage 的容量（我们各房 storage 只有 4~10 万）。能量不够还一直修，
     * 等于把这个房的收入持续烧进墙里 —— 用户 10-13 报的
     * 「新房间 worker 修 rampart 应该看本房间能量是否充足，不要一直买」就是这个：
     * 原来 `getRepairWorkerLimit` 里 `energy < 1000000` 只是把编制降到 1，
     * **照样永远保留一只**，跟本房有没有能量无关
     *（实测 E53S21：38 个 rampart 都卡在 29M 血，补到 300M 要约 1 亿能量）。
     *
     * 判据只看本房 storage（terminal 是市场储备，不给可选消耗背书，沿用既有口径），
     * 可用 `Memory.marketSettings.repairWallEnergyFloor` 覆盖。
     */
    get repairWallEnergyFloor() {
        return Number(Memory.marketSettings && Memory.marketSettings.repairWallEnergyFloor)
            || 100000;
    },
    repairWallAffordable(room) {
        if (!room) return false;
        if (!room.storage) return false;      // 还没起 storage 的房：先发展经济，别修墙
        let floor = pro.repairWallEnergyFloor;
        let special = specialDefense(room);
        if (special && special.repairEnergyFloor !== undefined)
            floor = Math.min(floor, special.repairEnergyFloor);
        // 核弹在途（用户 2026-12-04）：修墙=保命，能量地板降到 5k，
        // 30k 地板会在半程把修墙工补员掐断（核弹窗口 ~49.4k tick）。
        if (special && roomNukes(room).length) floor = Math.min(floor, 5000);
        return (room.storage.store[RESOURCE_ENERGY] || 0) >= floor;
    },
    levelWallHits: {
        // 1:5000,2:5000,3:5000,4:50000,5:500000,6:1000000,7:3000000,8:(Game.shard.name == "shard3"?10:100)*1000000 // 8级最少修10m墙壁
        1: 5000, 2: 5000, 3: 5000, 4: 5000, 5: 5000, 6: 500000, 7: 5000000, 8: (Game.shard.name == "shard3" ? 300 : 150) * 1000000
    },
    /** 本房本级的 rampart 维护目标；特殊防守房从 RCL6 起至少 29M。 */
    wallHitsTarget(room) {
        if (!room) return 0;
        let target = pro.levelWallHits[room.level] || 0;
        let special = specialDefense(room);
        if (special && special.minWallHits && room.level >= 6)
            target = Math.max(target, special.minWallHits);
        return target;
    },
    HitsCPUSave: 100 * 1000000,
    getRepairWorkerLimit(room) {
        // 本房能量不足 → **一只修墙 worker 都不派**（见 repairWallEnergyFloor 的推导）。
        // 返回 0 之后 workerManager 的 `workerCount < workerLimit` 恒假，那一条出兵路径
        // 自然就断了；建造工地走的是另一条分支（`room.constructionSite.length`），不受影响。
        if (!pro.repairWallAffordable(room)) return 0;
        // Rampart work is intentionally sparse near the target. Once a wall
        // reaches the 99.9% maintenance threshold, no replacement is made;
        // the remaining worker expires naturally and a later small deficit
        // starts one new maintenance worker. This avoids permanent repair
        // traffic just to keep RCL8 ramparts near 300M hits.
        let energy = room.storage ? room.storage.store[RESOURCE_ENERGY] || 0 : 0;
        let wall = pro.firstWallNeedingRepair(room);
        let target = wall ? pro.repairTargetForWall(room, wall) : pro.wallHitsTarget(room);
        let special = specialDefense(room);
        if (special) {
            const nukes = roomNukes(room);
            // Only urgent blast cover and perimeter work can justify
            // replacing multiple repair workers in W31N51.
            if (wall?.pos && special.perimeterTiles && !isPerimeterCover(special, wall)
                && !needsNukeCover(wall, nukeDamageOn(wall, nukes), PERIMETER_NUKE_MARGIN)) return 1;
            if (nukes.length) return 3;
            if (!wall || !target) return 1;
            // 警戒期间 spawn 要同时补 carrier（塔/hive 补给）和修墙工：修墙
            // 编制降到 2 只，其余 spawn 窗口留给 carrier（用户 2026-12-03：
            // 「产 carrier 和 worker 及时补墙」）。
            if (safeZoneAlertActive(room, room.name)) return 2;
            // 用户 2026-12-03：数量走普通公式（缺口大 2 / 平时 1），不再特批 4 只。
            return wall.hits < target * 0.6 ? 2 : 1;
        }
        // 用户 2026-12-17：能量过多 → RCL8 满级房多修墙（shard2 RCL8 目标 150M，
        // 现有 rampart 只有 2~8M，墙血远未满）。原来 storage 不到 100 万恒为 1 只，
        // 40~50 万 storage 的富房没有能量出口。按本房 storage 能量分档加人；
        // shard3（isSaveCpu，20 CPU）维持原口径不动。
        let saveCpu = typeof isSaveCpu !== "undefined" && isSaveCpu;
        if (!saveCpu && wall && target && room.level >= 8) {
            if (energy >= 400000) return 4;
            if (energy >= 250000) return 3;
            if (energy >= 150000) return 2;
        }
        if (!wall || !target || energy < 1000000) return 1;
        // Two workers are reserved for a material defensive deficit, never
        // merely because the storage is large. Three are construction-only.
        return wall.hits < target * 0.6 ? 2 : 1;
    },
    // wallListMap:{},
    /**
     * 「本房有墙要修」。
     *
     * ⚠️ 修墙阈值（repairWallAffordable）**只控制生产、不控制动作**（用户 2026-11-07：
     * 「要么别 spawn 要么正常工作」）：
     *   · `needBuildWall`（出兵/生产侧）**保留能量闸** —— 穷房不许开启修墙战役；
     *   · `needBuildWallWorkerFree`（动作/派工侧）**不设能量闸** —— 已经出生的
     *     worker 只看「墙是否低于目标」，storage 中途跌穿 10 万也不再打断它
     *     （每次 trip 只取 ~1.5k，缺口本身有界；防无底洞的责任在生产侧的
     *     needBuildWall / getRepairWorkerLimit 两个闸）。
     * 否则就是 E41S23 那种「出生时修得起、干到一半闸关了 ⇒ 原地站桩」的挂机循环。
     */
    /**
     * 常规维护目标加本墙受到的核弹总伤害，保持爆炸后的基础耐久。
     * W31N51 另按墙的位置加外墙目标差，并受结构实际 hitsMax 限制。
     */
    repairTargetForWall(room, wall) {
        let base = pro.wallHitsTarget(room);
        let damage = nukeDamageOn(wall, roomNukes(room));
        if (damage && room.memory?.deferNukeRebuild) return 0;
        const cfg = specialDefense(room);
        if(conserving(room))
            return budgetCover(room,wall,roomNukes(room),isPerimeterCover(cfg,wall)).target;
        return cfg?.perimeterTiles ? perimeterRepairTarget(cfg, wall, base, damage) : base + damage;
    },
    /** needRepairWallMap 里第一面「低于自身修复目标」的墙（map 头可能已达标）。 */
    firstWallNeedingRepair(room, margin) {
        let map = pro.needRepairWallMap[room.name];
        if (!map || !map.length) return;
        if (specialDefense(room)?.perimeterTiles || conserving(room)) return selectPerimeterRepair(room, map, undefined, margin);
        let ratio = margin || 1;
        for (let i = 0; i < map.length; i++) {
            let w = Game.getObjectById(map[i]);
            if (w && w.hits < pro.repairTargetForWall(room, w) * ratio) return w;
        }
    },
    needBuildWall(room) {
        if (!pro.repairWallAffordable(room)) return false;
        if (!pro.needRepairWallMap[room.name]) return false;
        let wall = pro.firstWallNeedingRepair(room, 0.999);
        return !!wall
            || (isSaveCpu && Game.cpu.bucket > 8000 && room.level == 8
                && (wall = Game.getObjectById(pro.needRepairWallMap[room.name].head()))
                && wall && wall.hits < pro.HitsCPUSave);
    },
    needBuildWallWorkerFree(room) {
        // 动作侧：**没有能量闸**（见上方 2026-11-07 说明）——阈值管生产不管动作
        if (!pro.needRepairWallMap[room.name]) return false;
        return !!pro.firstWallNeedingRepair(room);
    },
    /**
     * 修墙站位：优先选 rampart **朝主房一侧**、且在 repair 范围 3 内的格子。
     *
     * 用户 2026-11-30：W31N51 的修墙工从北侧外围绕到 (45,28) 的 rampart，
     * 停在墙外修。`moveTo(obj,{range:3})` 只保证距离，不保证方向；这里用
     * storage/controller 作为「主房侧」参照，已经在主房侧的爬不再折腾。
     */
    repairWallApproachPos(creep, obj) {
        if (!creep || !creep.pos || !obj || !obj.pos) return null;
        if (obj.structureType !== STRUCTURE_RAMPART) return null;
        let room = obj.room;
        let base = room && (room.storage && room.storage.pos ? room.storage : room.controller);
        if (!base || !base.pos) return null;
        let safeInfo = safeZoneForCreep(creep);
        let useSafeZone = !!(safeInfo && safeInfo.roomName === obj.pos.roomName
            && safeInfo.cfg && safeInfo.cfg.safeZone && pro.inSafeZone(room, obj.pos));
        let objDist = obj.pos.getRangeTo(base.pos);
        // Moving across the base-distance contour must not switch between
        // the wall and the selected stand until repair is actually in range.
        const inside = creep.pos.getRangeTo(base.pos) < objDist;
        if (inside && creep.pos.getRangeTo(obj.pos) <= 3) return null;
        let key = obj.id || (obj.pos.roomName + ":" + obj.pos.x + ":" + obj.pos.y);
        let cached = creep.memory && creep.memory.repairWallStand;
        if (cached && cached.key === key) {
            let cachedPos = new RoomPosition(cached.x, cached.y, obj.pos.roomName);
            if (!useSafeZone || (pro.inSafeZone(room, cachedPos)
                && cachedPos.getRangeTo(base.pos) < objDist)) return cachedPos;
        }
        if (inside && !useSafeZone) return null;
        // 同一面 rampart 允许多只 worker，但站位要错开：避开队友已记住的
        // 工作格；实在没有空位时才允许共用（用户 2026-12-03：尽量不同位置）。
        let taken = null;
        try {
            let mateRoom = creep.room && typeof creep.room.creeps === "function"
                ? creep.room : room;
            if (mateRoom && typeof mateRoom.creeps === "function") {
                taken = new Set();
                for (let mate of mateRoom.creeps("worker", false)) {
                    if (!mate || mate === creep || !mate.memory) continue;
                    let stand = mate.memory.repairWallStand;
                    if (stand && stand.key === key) taken.add(stand.x + ":" + stand.y);
                }
            }
        } catch (e) { taken = null; }
        let best, bestScore = Infinity, fallback, fallbackScore = Infinity;
        for (let dx = -3; dx <= 3; dx++) {
            for (let dy = -3; dy <= 3; dy++) {
                if ((!dx && !dy) || Math.max(Math.abs(dx), Math.abs(dy)) > 3) continue;
                let x = obj.pos.x + dx, y = obj.pos.y + dy;
                if (x < 1 || x > 48 || y < 1 || y > 48) continue;
                let pos = new RoomPosition(x, y, obj.pos.roomName);
                if (pos.getRangeTo(base.pos) >= objDist) continue;
                if (useSafeZone && !pro.inSafeZone(room, pos)) continue;
                if (typeof pos.walkable == "function" && !pos.walkable()) continue;
                let score = pos.getRangeTo(base.pos) * 10 + creep.pos.getRangeTo(pos);
                if (taken && taken.has(x + ":" + y)) {
                    if (score < fallbackScore) { fallbackScore = score; fallback = pos; }
                    continue;
                }
                if (score < bestScore) {
                    bestScore = score;
                    best = pos;
                }
            }
        }
        if (!best) best = fallback;
        if (!best) return null;
        if (creep.memory) creep.memory.repairWallStand = {key: key, x: best.x, y: best.y};
        return best;
    },
    /**
     * 目标不再去重（用户 2026-12-03）：允许几只 worker 同修一面 rampart，
     * 各自保留自己的修墙任务与站位；此前的「同墙只留名字序第一只、其余改派/
     * 等待」会在 W31N51 造成目标每 tick 互换 → 反复横跳。
     */
    repairWallClaim(creep, task) {
        if (creep && creep.memory && task && task.id) creep.memory.repairWallTarget = task.id;
        return true;
    },
    retargetPerimeterRepair(creep, task, wall) {
        const room = creep.room;
        if (!wall || (!specialDefense(room)?.perimeterTiles && !conserving(room)) || task.roomName !== room.name
            || (wall.structureType !== STRUCTURE_RAMPART && wall.structureType !== STRUCTURE_WALL)) return wall;
        // Retarget a loaded worker without waiting for it to spend a full
        // carry on safe interior cover after an urgent/outer job appears.
        const next = selectPerimeterRepair(room, pro.needRepairWallMap[room.name], task.id);
        if (next && next.id !== task.id) {
            Object.assign(task, {id: next.id, x: next.pos.x, y: next.pos.y});
            delete creep.memory.repairWallStand;
            return next;
        }
        return wall.hits < pro.repairTargetForWall(room, wall) ? wall : null;
    },
    generatorRepairTask(room, creep) {
        let map = pro.needRepairWallMap[room.name];
        if (!map || !map.length) return [];
        if (specialDefense(room)?.perimeterTiles || conserving(room)) {
            const wall = selectPerimeterRepair(room, map, creep?.memory?.repairWallTarget);
            if (!wall) return [];
            if (creep?.memory) creep.memory.repairWallTarget = wall.id;
            return [UtilsTask.task(wall, "repairWall", "registerUsed")];
        }
        // 用户 2026-12-04：候选 = `hits < 对应 RCL 目标 + nuke.damage`（每墙
        // 各自算），排序由 `hits - nuke.damage`（全部在途核弹伤害求和）升序
        // 决定——核弹墙扣完伤害仍不足 RCL 需求的，负有效值自然排最前。
        let nukes = roomNukes(room);
        let candidates = map.map(Game.getObjectById)
            .filter(w => w && w.hits < pro.repairTargetForWall(room, w));
        if (!candidates.length) return [];
        // 用户 2026-12-04：修墙目标 = `ram.hits - nuke.damage` **最小**的那面
        // （有效值升序）。记住的墙若明显不是最小就切过去；留 25 万滞回，
        // 免得两面几乎相等的墙让 worker 每 tick 横跳。
        let eff = w => w.hits - nukeDamageOn(w, nukes);
        candidates.sort((a, b) => eff(a) - eff(b)
            || a.hits - b.hits || String(a.id).localeCompare(String(b.id)));
        let head = candidates[0];
        let current = creep && creep.memory && creep.memory.repairWallTarget;
        let wall = current && candidates.find(w => w.id === current);
        if (wall && eff(wall) > eff(head) + 250000) wall = null;
        if (!wall) wall = head;
        if (creep && creep.memory) creep.memory.repairWallTarget = wall.id;
        return [UtilsTask.task(wall, "repairWall", "registerUsed")];
    },
    needRepairWallMap: {},
    update(room) {
        let needRepairs = [];

        if (!room.memory.structMap) return;
        if (!room.storage) {
            // A rebuilt spawn may come online long before storage. Cover
            // one exposed core per refresh without plating extensions.
            if (room.my && room.level>=6 && room.memory.safeRecovery) {
                for (const s of [...(room.spawn||[]),...(room.tower||[])]) {
                    if (!s.my || global.StationWork?.inNukeBlast?.(room,s.pos)
                        || s.pos.lookFor(LOOK_STRUCTURES).some(o=>o.structureType===STRUCTURE_RAMPART)
                        || s.pos.lookFor(LOOK_CONSTRUCTION_SITES).length) continue;
                    if (s.pos.createConstructionSite(STRUCTURE_RAMPART)===OK) break;
                }
            }
            return;
        }

        let created = false
        let hasConSite = room.find(FIND_CONSTRUCTION_SITES).length
        if (!room.storage || !room.storage.my) return; // 4 级前什么都不做，防不住的
        // 5 级不生成 rampart/wall（也不维护旧 rampart），6 级开始再建墙
        if (room.level < 6) {
            delete pro.needRepairWallMap[room.name];
            return;
        }

        // Index existing structures once so per-tile checks don't create a
        // RoomPosition + lookFor call for every wall/rampart blueprint tile.
        let structureIndex;
        if (typeof room.getStructures === "function") {
            structureIndex = Object.create(null);
            for (let s of room.getStructures()) {
                if (!s.pos) continue;
                let key = s.pos.x + "," + s.pos.y + ":" + s.structureType;
                if (!structureIndex[key]) structureIndex[key] = s;
            }
        }
        function createWallOrRampart(pos, structType, force) {
            if (room.memory?.deferNukeRebuild && nukeDamageOn({pos},roomNukes(room))) return;
            let needRepair;
            if (structureIndex) {
                needRepair = structureIndex[pos.x + "," + pos.y + ":" + structType];
            } else {
                needRepair = pos.lookFor(LOOK_STRUCTURES).filter(e => e.structureType == structType).head();
            }
            if (!needRepair && (force || !hasConSite) && !created) {
                if (OK == pos.createConstructionSite(structType))
                    created = true
            }
            if (needRepair) return needRepair
        }

        for (let structs of [STRUCTURE_WALL, STRUCTURE_RAMPART]) {
            if (room.memory.structMap[structs]) {
                needRepairs.push(...Utils.decodePosArray(room.memory.structMap[structs]).map(e =>
                    createWallOrRampart(new RoomPosition(e.x, e.y, room.name), structs)
                ))
            }
        }

        if (created) return;
        needRepairs.push(
            ...room.controller.pos.nearPos(1)
                .filter(e => !e.isTerrainWall())
                .map(pos => createWallOrRampart(pos, STRUCTURE_RAMPART))
        )

        if (created) return;
        // 核弹在途（用户 2026-12-04）：落点 5x5 内的重要建筑（含 lab / factory）
        // 立即补 rampart 工地 —— 即便本房已有别的工地（常规镀金被 hasConSite
        // 挡住）。同格主体工地（如工厂）建完后，这里下一 tick 自动补上。
        let nukes = roomNukes(room);
        if (nukes.length) {
            for (let p of nukeBlastRampartPositions(room, nukes)) {
                if (created) break;
                createWallOrRampart(new RoomPosition(p.x, p.y, room.name), STRUCTURE_RAMPART, true);
            }
            if (created) return;
        }
        // 8级后开始给东西上镀金
        // 塔保留在镀金清单里（用户 2026-12-04：塔在 rampart 下能持续输出，
        // 战时防拆价值高，不需要为省维护费牺牲）。只有「核弹补墙清单」去掉塔。
        let rampartCover = [STRUCTURE_SPAWN, STRUCTURE_TERMINAL, STRUCTURE_STORAGE, STRUCTURE_TOWER, STRUCTURE_POWER_SPAWN, STRUCTURE_FACTORY, STRUCTURE_NUKER, STRUCTURE_LAB]
        let coverMap = {}
        for (let i = 0; i < rampartCover.length; i++) { coverMap[rampartCover[i]] = i + 1; }
        if (room.level >= 7) {
            // 与 Tower.update 共享同一份每 tick 结构扫描缓存（getStructures）。
            needRepairs.push(...room.getStructures().filter(e => coverMap[e.structureType])
                .sort((a, b) => coverMap[a.structureType] - coverMap[b.structureType])
                .map(e => createWallOrRampart(e.pos, STRUCTURE_RAMPART, true)))
        }

        // let nukes = room.spawn.concat([room.storage]);
        needRepairs = needRepairs.flat().filter(e => e);
        let nukeHitsMap = {}
        if (nukes.length) {
            needRepairs.forEach((e) => nukes.forEach(n => {
                // 排序值 = ram.hits - nuke.damage（用户 2026-12-04）：伤害按引擎
                // 真实口径——中心格 10M、5x5 环 5M（原实现用 inRangeTo(n,3)，
                // 会把 7x7 的墙也扣 5M，排序失真）。
                let dist = Math.max(Math.abs(e.pos.x - n.pos.x), Math.abs(e.pos.y - n.pos.y));
                if (dist === 0) nukeHitsMap[e.id] = (nukeHitsMap[e.id] || 0) + 10000000
                else if (dist <= 2) nukeHitsMap[e.id] = (nukeHitsMap[e.id] || 0) + 5000000
            }))
        }

        // log(nukeHitsMap)
        // log(needRepairs.sort((a, b) => a.hits-(nukeHitsMap[a.id]||0) - b.hits+(nukeHitsMap[b.id]||0)).map(e=>e.id+" "+(e.hits-(nukeHitsMap[e.id]||0))+" "+nukeHitsMap[e.id]));
        pro.needRepairWallMap[room.name] = needRepairs
            .sort((a, b) => a.hits - (nukeHitsMap[a.id] || 0) - b.hits + (nukeHitsMap[b.id] || 0))
            .map(e => e.id);
            
    },
    checkSafeMode(room, hostiles) {
        const ctrl=room.controller;
        if (!ctrl?.my || ctrl.safeMode || ctrl.safeModeCooldown || !ctrl.safeModeAvailable
            || room._safeModeAttempt===Game.time) return;
        // 援建中的低级跨 shard 房不自动开 safe mode：invader 不拆建筑，远程援建房
        // 被 NPC 打也不值得消耗 safe mode（用户政策：低 RCL 只援建、少反应）。
        if (Memory.crossShardBuilds && Memory.crossShardBuilds[room.name]
            && !(room.controller.level >= 6)) return;
        hostiles = hostiles || room.getHostileCreeps();
        // 强化奶量本身不构成威胁：纯治疗/纯坦克爬（无攻击、无拆除部件）拆不了
        // 建筑。只有同房同时存在进攻部件时，≥5 个强化 HEAL 才说明这是能扛着
        // 塔火拆房的强化小队（2026-12-13 zGeneral 的 16T+24H stomper 单独蹲
        // W31N51 就误触发了一次 safe mode）。
        const attackers=[];
        let boostedHeal=false;
        for(let hostile of hostiles){
            let owner = hostile.owner && hostile.owner.username;
            // NPC（Invader / Source Keeper）不拆建筑，永不触发 safe mode。
            if(owner == "Invader" || owner == "Source Keeper")continue;
            if(hostile.getActiveBodyparts(ATTACK) > 0 || hostile.getActiveBodyparts(RANGED_ATTACK) > 0
                || hostile.getActiveBodyparts(WORK) > 0) attackers.push(hostile);
            let count = 0;
            for(let part of hostile.body){
                if(part.type == HEAL && part.hits > 0 && part.boost && ++count >= 5){
                    boostedHeal = true;
                    break;
                }
            }
        }
        if (!attackers.length || !boostedHeal) return;
        // Require an actual player strike on a critical structure. Ruins
        // alone can also be caused by demolition or nuclear damage.
        const critical=["spawn","tower","storage","terminal"];
        for (const event of room.getEventLog()) {
            if (event.event!==EVENT_ATTACK || !attackers.some(c=>c.id===event.objectId)) continue;
            const id=event.data.targetId;
            const target=Game.getObjectById(id);
            const core=target || room.find(FIND_RUINS).find(r=>r.structure.id===id
                && Game.time-r.destroyTime<=2)?.structure;
            if (!core || core.owner?.username!==ctrl.owner.username || !critical.includes(core.structureType)
                || (target && target.hits>target.hitsMax*0.3)) continue;
            room._safeModeAttempt=Game.time;
            room.memory.lastSafeModeDecision={tick:Game.time,id,type:core.structureType,
                hits:target?.hits||0,attacker:event.objectId,result:ctrl.activateSafeMode()};
            return;
        }
    }
};



global.StationDefense = pro;

// BetterMove (loaded before prototype_creep) normally serves its cached path and
// calls the engine's captured move() internally. Install the civilian guard
// after it so in-zone civilians use native moveTo with a fresh fenced route, and
// every public move intent is checked once more before it reaches the engine.
if (!Creep.prototype._w31SafeZoneMoveWrapped) {
    const optimizedMoveTo = Creep.prototype.moveTo;
    const cachedMoveTo = Creep.prototype.$moveTo;
    const nativeMoveTo = Creep.prototype.originMoveTo || optimizedMoveTo;
    const nativeMove = Creep.prototype.move;
    const nativePull = Creep.prototype.pull;

    function targetPosition(first, second, third, creep) {
        if (typeof first === "number") {
            return {x: first, y: second, roomName: creep.room && creep.room.name};
        }
        return first && (first.pos || first);
    }

    // Memory task objects are plain {x,y,roomName} data, not live RoomObjects.
    // The native moveTo rejects them with "serialized game object" — convert
    // them (and id-only task objects) before crossing the runtime boundary.
    function nativeTarget(first, second, third, creep) {
        let roomName = creep.room && creep.room.name;
        if (typeof first === "number") return new RoomPosition(first, second, roomName);
        if (!first) return first;
        if (first.pos) return first;
        if (Number.isInteger(first.x) && Number.isInteger(first.y))
            return new RoomPosition(first.x, first.y, first.roomName || roomName);
        if (first.id && Game.getObjectById) {
            let live = Game.getObjectById(first.id);
            if (live) return live;
        }
        return first;
    }

    function protectedOptions(options, info, currentRoomName, currentPos) {
        let opts = Object.assign({}, options || {});
        const userCostCallback = opts.costCallback;
        opts.costCallback = function (roomName, matrix) {
            let result = typeof userCostCallback === "function"
                ? userCostCallback(roomName, matrix) : matrix;
            if (roomName !== info.roomName || result === false
                || currentRoomName !== info.roomName) return result;
            let zone = info.cfg.safeZone;
            let fenced = result && result.clone ? result.clone() : new PathFinder.CostMatrix();
            if (info.siege) return StationSiege.cost(info.siege,fenced,currentPos);
            let currentInside = isInZone(info, currentPos);
            for (let y = 0; y < 50; y++) {
                for (let x = 0; x < 50; x++) {
                    let outside = x < zone.minX || x > zone.maxX || y < zone.minY || y > zone.maxY;
                    if (!outside) continue;
                    // Once inside, the whole exterior is forbidden. While
                    // outside in W31, allow the freshly computed anchor route to
                    // detour around obstacles, but price exterior tiles so the
                    // pathfinder prefers inward progress. maxRooms=1 prevents
                    // this trusted route from leaving the room.
                    if (currentInside) fenced.set(x, y, 255);
                    else if (x !== currentPos.x || y !== currentPos.y) {
                        let existing = fenced.get(x, y);
                        if (existing < 255) fenced.set(x, y, Math.max(existing, 20));
                    }
                }
            }
            return fenced;
        };
        opts.reusePath = 0;
        return opts;
    }

    if (typeof nativeMoveTo === "function") {
        Creep.prototype.moveTo = function (first, second, third) {
            let info = safeZoneForCreep(this);
            if (!info) return optimizedMoveTo.call(this, first, second, third);

            let currentRoomName = this.pos && this.pos.roomName
                || this.room && this.room.name;
            let currentInside = currentRoomName === info.roomName && isInZone(info, this.pos);
            let requestedPos = targetPosition(first, second, third, this);
            let requestedInside = requestedPos
                && (requestedPos.roomName || currentRoomName) === info.roomName
                && requestedPos.x >= info.cfg.safeZone.minX && requestedPos.x <= info.cfg.safeZone.maxX
                && requestedPos.y >= info.cfg.safeZone.minY && requestedPos.y <= info.cfg.safeZone.maxY;
            let target = currentInside && requestedInside
                ? nativeTarget(first, second, third, this)
                : safeZoneAnchor(info);
            let inputOptions = typeof first === "number" ? third : second;
            let options = protectedOptions(inputOptions, info, currentRoomName, this.pos);
            if (currentRoomName === info.roomName) options.maxRooms = 1;

            // The prototype optimizer can reuse a cached path whose route was
            // found before the alert. Use its original native entry point and
            // also fence the emitted move() below as defense in depth.
            if (!Creep.prototype.originMoveTo && global.BetterMove
                && global.BetterMove.creepPathCache) {
                let cache = global.BetterMove.creepPathCache[this.name];
                if (cache) { cache.path = undefined; cache.idx = 0; }
            }
            let previousAuthorization = this._w31SafeMoveAuthorized;
            this._w31SafeMoveAuthorized = true;
            try {
                return nativeMoveTo.call(this, target, options);
            } finally {
                this._w31SafeMoveAuthorized = previousAuthorization;
            }
        };
    }

    if (typeof cachedMoveTo === "function") {
        // Combat modules intentionally call $moveTo to bypass the ordinary
        // hotfix wrapper. Keep that behavior for them, but not for a civilian
        // whose old cached route could leave W31's protected rectangle.
        Creep.prototype.$moveTo = function (first, second, third) {
            if (safeZoneForCreep(this)) return Creep.prototype.moveTo.call(this, first, second, third);
            return cachedMoveTo.call(this, first, second, third);
        };
    }

    if (typeof nativeMove === "function") {
        Creep.prototype.move = function (direction) {
            let info = safeZoneForCreep(this);
            if (!info) return nativeMove.apply(this, arguments);
            let currentRoomName = this.pos && this.pos.roomName
                || this.room && this.room.name;
            if (currentRoomName !== info.roomName) {
                return this._w31SafeMoveAuthorized
                    ? nativeMove.apply(this, arguments) : blockedMoveCode();
            }
            let next = nextRoomPosition(this.pos, direction);
            if (!next) return blockedMoveCode();
            if (info.siege) return StationSiege.allowed(info.siege,this.pos,next)
                ? nativeMove.apply(this, arguments) : blockedMoveCode();
            if (isInZone(info, this.pos)) {
                if (!isInZone(info, next)) return blockedMoveCode();
            } else {
                // Outside the box only the moveTo wrapper may authorize a
                // route: it rewrites the goal to the core anchor and limits a
                // same-room retreat to maxRooms=1. Bare direct move() intents
                // must make strict inward progress instead of wandering.
                if (!isInZone(info, next) && !this._w31SafeMoveAuthorized) {
                    let zone = info.cfg.safeZone;
                    let distance = distanceToZone(zone, this.pos);
                    let nextDistance = distanceToZone(zone, next);
                    if (nextDistance >= distance) return blockedMoveCode();
                }
            }
            return nativeMove.apply(this, arguments);
        };
    }

    if (typeof nativePull === "function") {
        Creep.prototype.pull = function (target) {
            let actorInfo = safeZoneForCreep(this);
            let targetInfo = target && safeZoneForCreep(target);
            if (actorInfo || targetInfo || this._nukeEvacHandled === Game.time || target?._nukeEvacHandled === Game.time)
                return typeof ERR_BUSY === "undefined" ? -4 : ERR_BUSY;
            return nativePull.call(this, target);
        };
    }
    Creep.prototype._w31SafeZoneMoveWrapped = true;
}
