/**
 * Cross-shard spawn bootstrap.
 *
 * Target-shard configuration lives in Memory.crossShardBuilds[roomName]. The
 * older single-room Memory.crossShardBuild shape is migrated automatically.
 * Each request owns one stable slotId; requestId changes on a timeout, while
 * the source-shard receipt ledger makes retries for that slot idempotent.
 */
const BUILD_INTERVAL = 5;
const PLANNER_MIN_BUCKET = 6000;
const REQUEST_TIMEOUT_MS = 15 * 60 * 1000;
const TRANSIT_TIMEOUT_MS = 2 * 60 * 60 * 1000;
const SOURCE_RECEIPT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SOURCE_RECEIPT_TTL_TICKS = 25000;
const SOURCE_RECEIPT_LIMIT = 200;
const MAX_BUILDERS = 4;
const DOWNGRADE_PROTECTION_TICKS = 5000;
const DOWNGRADE_UPGRADE_RATIO = 3 / 4;
const FALLBACK_CONTROLLER_DOWNGRADE = {
    1:20000, 2:10000, 3:20000, 4:40000, 5:80000, 6:120000, 7:150000, 8:200000,
};
function controllerDowngradeLimit(level) {
    let table = typeof CONTROLLER_DOWNGRADE !== "undefined" && CONTROLLER_DOWNGRADE;
    return table && table[level] || FALLBACK_CONTROLLER_DOWNGRADE[level] || 0;
}
function controllerUpgradeDue(controller, level) {
    if (!controller || controller.ticksToDowngrade === undefined) return false;
    let full = controllerDowngradeLimit(level);
    if (!(full > 0)) return controller.ticksToDowngrade <= DOWNGRADE_PROTECTION_TICKS;
    return controller.ticksToDowngrade < full * DOWNGRADE_UPGRADE_RATIO;
}
// A full body needs up to 150 spawn ticks, followed by the portal route. Old
// workers keep building while the next pair is spawned and travels here.
const BUILDER_REPLACEMENT_LEAD_TICKS = 350;
// When the source room can afford the full body at capacity but is temporarily
// drained, wait for energy to refill rather than spawning a downgraded worker.
// Only the tail of the request window falls back to the largest affordable body.
const FULL_BODY_WAIT_MS = 5 * 60 * 1000;

function copyPath(pathData) {
    if (!pathData || !Array.isArray(pathData.path) || !pathData.path.length) return null;
    let path = [];
    for (let waypoint of pathData.path) {
        if (!waypoint || !/^shard\d+$/.test(waypoint.shard || "") || !validRoomName(waypoint.roomName)
            || !Number.isInteger(waypoint.x) || waypoint.x < 0 || waypoint.x > 49
            || !Number.isInteger(waypoint.y) || waypoint.y < 0 || waypoint.y > 49) return null;
        path.push({shard:waypoint.shard, roomName:waypoint.roomName, x:waypoint.x, y:waypoint.y});
    }
    return {path:path};
}

function now() {
    return Date.now();
}

function ensureBuildMap() {
    Memory.crossShardBuilds = Memory.crossShardBuilds || {};
    return Memory.crossShardBuilds;
}

function normalizeBuilderCount(value, fallback) {
    let count = Number(value);
    if (!isFinite(count) || count < 1) count = fallback || 2;
    return Math.max(1, Math.min(MAX_BUILDERS, Math.floor(count)));
}

function validRoomName(value) {
    return typeof value == "string" && /^[WE]\d+[NS]\d+$/.test(value);
}

function validShardName(value) {
    return typeof value == "string" && /^shard\d+$/.test(value);
}

function getRoomMemory(room) {
    Memory.rooms = Memory.rooms || {};
    if (room.memory) return room.memory;
    return Memory.rooms[room.name] = Memory.rooms[room.name] || {};
}

/**
 * 目标房里的武装敌对爬（有 ATTACK / RANGED_ATTACK 部件才算）。
 *
 * 2026-11-28 shard2/W31N51：zGeneral 的 4~5 只满 boost hydralisk（各 50 部件，
 * 30 RANGED_ATTACK + 6 HEAL）长期停在 spawn 工地 (37,35) 上；本房 0 塔能量、
 * 0 只爬、0 个 spawn。援建派单**没有任何威胁判据**，于是每轮照派 3 只 3,000
 * 能量的 50 部件 builder 过虫洞，落地即被秒：W31N51 内实测 tombstone
 * shard3_84523960_1 / shard3_84524005_1（各带 446/447 能量），死亡时刻与
 * `Memory.crossShardBuilds.W31N51.pending[*].acceptedAt` 对得上。派的是纯损耗，
 * 还占着出兵房 W31N55 的 spawn 队列。
 *
 * 这里复用驻守方的判据（ATTACK/RANGED_ATTACK 部件 > 0）。**没有视野时返回
 * null**（维持原行为）：看不见就不援建是另一种故障。
 */
function armedHostiles(room) {
    if (!room || typeof room.find != "function") return null;
    if (typeof FIND_HOSTILE_CREEPS == "undefined") return null;
    let hostiles = room.find(FIND_HOSTILE_CREEPS);
    if (!Array.isArray(hostiles)) return null;
    let threatParts = [ATTACK, RANGED_ATTACK];
    return hostiles.filter(creep => {
        if (!creep) return false;
        if (typeof creep.getActiveBodyparts == "function") {
            return threatParts.some(part => creep.getActiveBodyparts(part) > 0);
        }
        return Array.isArray(creep.body) && creep.body.some(part => part && part.hits !== 0
            && threatParts.includes(part.type));
    });
}

function copyOptionsInto(cfg, options) {
    options = options || {};
    if (options.originShard !== undefined && typeof options.originShard == "string" && options.originShard) {
        cfg.originShard = options.originShard;
    }
    if (options.spawnRoom !== undefined && validRoomName(options.spawnRoom)) cfg.spawnRoom = options.spawnRoom;
    if (options.builders !== undefined) cfg.builders = normalizeBuilderCount(options.builders, cfg.builders);
    if (options.requireKeeperPost !== undefined) cfg.requireKeeperPost = options.requireKeeperPost === true;

    // The first valid route is copied into Memory once. Workers receive a
    // separate copy, so moveCrossShardByPath's mutable index cannot change the
    // configured route (and a later start() cannot silently reroute in-flight
    // workers).
    if (!cfg.path && options.path !== undefined) cfg.path = copyPath(options.path);
}

let pro = {
    /**
     * Persist a room config without resetting request state on repeated calls.
     * Returns the config on valid input, otherwise false.
     */
    start(roomName, options) {
        if (!validRoomName(roomName) || Memory.rooms?.[roomName]?.stopCrossShardAid) return false;
        options = options || {};
        if (options.originShard !== undefined && !validShardName(options.originShard)) return false;
        if (options.spawnRoom !== undefined && !validRoomName(options.spawnRoom)) return false;
        if (options.path !== undefined && !copyPath(options.path)) return false;
        let builds = ensureBuildMap();
        let cfg = builds[roomName];
        if (!cfg) cfg = builds[roomName] = {roomName:roomName, pending:[], nextSlotSeq:1, nextRequestSeq:1};
        cfg.roomName = roomName;
        cfg.pending = Array.isArray(cfg.pending) ? cfg.pending : [];
        cfg.nextSlotSeq = Math.max(1, Number(cfg.nextSlotSeq) || 1);
        cfg.nextRequestSeq = Math.max(1, Number(cfg.nextRequestSeq) || 1);
        copyOptionsInto(cfg, options);
        if (Memory.crossShardGarrisons?.[roomName]?.singleSquad) cfg.requireKeeperPost = true;
        cfg.builders = normalizeBuilderCount(cfg.builders, 2);
        return cfg.originShard && cfg.spawnRoom ? cfg : false;
    },

    /** Move the legacy one-room setting into the keyed map and freeze its route. */
    migrateLegacyConfig() {
        let legacy = Memory.crossShardBuild;
        if (!legacy) return;
        let roomName = legacy.roomName || legacy.room;
        if (!validRoomName(roomName)) return;
        let cfg = pro.start(roomName, {
            originShard:legacy.originShard,
            spawnRoom:legacy.spawnRoom,
            builders:legacy.builders,
            requireKeeperPost:legacy.requireKeeperPost,
            path:legacy.path,
        });
        if (!cfg) return;
        cfg.legacy = true;
        if (!cfg.path && global.StrategyClaimCrossShard
            && typeof StrategyClaimCrossShard.getPath == "function") {
            cfg.path = copyPath(StrategyClaimCrossShard.getPath());
        }
        delete Memory.crossShardBuild;
    },

    recordOperation(cfg, state, details) {
        let flag = {
            pos:{roomName:cfg.roomName},
            memory:{originShard:cfg.originShard, spawnRoom:cfg.spawnRoom},
        };
        if (global.StrategyClaim && typeof StrategyClaim.recordOperation == "function") {
            StrategyClaim.recordOperation(flag, state, details || {});
            return;
        }
        Memory.claimOperations = Memory.claimOperations || {};
        let operation = Memory.claimOperations[cfg.roomName]
            = Memory.claimOperations[cfg.roomName] || {roomName:cfg.roomName, startedAt:Game.time, history:[]};
        let changed = operation.state != state;
        operation.state = state;
        operation.updatedAt = Game.time;
        operation.originShard = cfg.originShard;
        operation.spawnRoom = cfg.spawnRoom;
        operation.status = details || {};
        if (changed) {
            operation.history.push({tick:Game.time, state:state});
            if (operation.history.length > 20) operation.history.shift();
        }
    },

    exec() {
        pro.migrateLegacyConfig();
        if (global.isSaveCpu !== false && global.taskDispatchThrottle !== false
            && Game.time % BUILD_INTERVAL != 0) return;
        let builds = ensureBuildMap();
        Object.keys(builds).forEach(roomName => {
            let cfg = builds[roomName];
            if (!cfg || cfg.roomName != roomName || Memory.rooms?.[roomName]?.stopCrossShardAid) return;
            pro.execRoom(cfg);
        });
        pro.recoverBootstrapConfigs(builds);
    },

    /** 已占领跨 shard 房若丢了建设配置（旧版 spawn 建成即 COMPLETE 误删），或**丢了
     *  spawn**，从 room.memory.crossShardBootstrap 恢复，保证援建持续到 RCL3。
     *
     *  2026-11-27 shard2 W31N51（RCL5、storage 44k、hive 1500 满、0 只爬、无 spawn、
     *  无 spawn 工地）：spawn 消失后房间没有任何自救路径 —— 没 spawn 生不出爬，
     *  没爬又建不了 spawn。旧写法 `level>=3` / `有 storage` 两条「已完成」判据同时为真，
     *  配置永不恢复，房间无限期停摆（实测停了 ~137k tick）。已完成的房也必须能在
     *  spawn 消失时重新援建。 */
    recoverBootstrapConfigs(builds) {
        Object.keys(Game.rooms || {}).forEach(roomName => {
            let room = Game.rooms[roomName];
            if (!room || !room.my || !room.controller || room.memory?.stopCrossShardAid) return;
            let spawnless = !room.find(FIND_MY_SPAWNS).length;
            if (!spawnless) {
                if ((room.controller.level || 0) >= 3) return;
                if (room.storage && room.storage.my) return;
            }
            if (builds[roomName]) return;
            let bootstrap = room.memory && room.memory.crossShardBootstrap;
            if (!bootstrap || !bootstrap.originShard || !bootstrap.spawnRoom) return;
            pro.start(roomName, bootstrap);
        });
    },

    // Target occupancy is not enough. The active post must have signed off
    // a complete wave, and the report must still be fresh at the portal.
    reliefReady(roomName) {
        const cfg = Memory.crossShardGarrisons?.[roomName];
        if (!cfg?.active || !cfg.targetShard || !cfg.originShard) return false;
        if (Game.shard.name === cfg.targetShard) {
            const target = Game.rooms[roomName];
            const status=target && global.CrossShardGarrison?.keeperStatus?.(target);
            return !!target?.controller?.my && !cfg.aidBlockedRooms?.length
                && (!cfg.recoveryImpact || Game.time<=cfg.recoveryImpact || cfg.audit?.formation==="A1H1" || status?.members?.length===4)
                && status?.ready === true
                && armedHostiles(target)?.length === 0;
        }
        if (Game.shard.name !== cfg.originShard) return false;
        const report = cfg.remote, age = now() - report?.observedAt;
        if (!(age >= 0 && age <= 150000) || report.routeBlocked || report.flagConflict || report.aidReady !== true
            || !Number.isInteger(report.aidWave) || !Array.isArray(report.members)) return false;
        const posted = report.members.filter(m => m[4] === report.aidWave && m[3] === true && m[2] > 60);
        const count = report.aidSize;
        return (count === 2 || count === 4) && posted.length === count
            && new Set(posted.map(m => m[1])).size === count
            && Array.from({length:count}, (_,i) => i).every(i => posted.some(m => m[0] === i));
    },

    // The standing post never authorizes solo travel, even if the destination
    // completed its rebuild between spawning a worker and reaching the portal.
    needsPairEscort(cfg) {
        return cfg?.singleSquad && cfg.originShard===Game.shard.name
            && (cfg.remote?.formation==="A1H1" || cfg.formation==="A1H1");
    },

    escortSource(cfg) {
        const r=cfg?.remote;
        return cfg?.active && cfg.singleSquad && cfg.originShard===Game.shard.name && r?.escort && !r.safeMode
            && r.open && !r.flagConflict && r.formation==="A1H1" && cfg.formation==="A1H1"
            && now()-r.observedAt>=0 && now()-r.observedAt<=150000;
    },

    // An escort clearance is narrower than aidReady: it applies only to
    // listed workers, in order, at the same portal after both guards landed.
    reliefPortal(creep,portal) {
        const name=creep.memory.crossShardBuildRoom||creep.memory.roomName;
        const cfg=Memory.crossShardGarrisons?.[name], release=cfg?.portalCrew;
        if (!pro.needsPairEscort(cfg) && !cfg?.remote?.escort && !release?.manifest?.workers.includes(creep.name))
            return pro.reliefReady(name);
        if (!cfg?.remote?.escort) return false;
        const names=release?.manifest?.workers, slot=names?.indexOf(creep.name)??-1;
        const p=cfg.path?.path?.[0],age=now()-release?.observedAt;
        return !!(pro.escortSource(cfg) && release?.wave===cfg.wave && release.accepting
            && age>=0 && age<=45000 && slot>=0 && !names.slice(0,slot).some(n=>Game.creeps[n])
            && release.names.every(n=>!Game.creeps[n]) && portal.pos.roomName===p?.roomName
            && portal.pos.x===p.x && portal.pos.y===p.y && portal.destination.shard===cfg.targetShard
            && portal.destination.room===cfg.landingRoute?.[0]);
    },

    isRelief(creep) {
        const m = creep?.memory;
        if (m?.role !== "crossShardBuilder") return false;
        const name=m.crossShardBuildRoom || m.roomName;
        const cfg=Memory.crossShardGarrisons?.[name];
        return !!(cfg?.singleSquad || cfg?.keeper || cfg?.remote?.aidWave
            || Memory.crossShardBuilds?.[name]?.requireKeeperPost
            || m.tasks?.some(t=>t.waitForKeeperPost || t.requireKeeperPost));
    },

    // Runs before alarm-driven movement and before the top task, including
    // waypoints on existing builders. Inside the room, keep safe work enabled.
    holdRelief(creep) {
        if (!pro.isRelief(creep)) return false;
        const name=creep.memory.crossShardBuildRoom || creep.memory.roomName;
        const cfg=Memory.crossShardGarrisons?.[name];
        if (Game.shard.name===cfg?.targetShard && creep.pos.roomName===name) {
            const p=creep.pos;
            return !!(cfg.escort?.workers.includes(creep.name) && cfg.escort.guards.every(n=>Game.creeps[n])
                && Game.time-cfg.escort.start<=300 && Math.min(p.x,p.y,49-p.x,49-p.y)<2);
        }
        if (Game.shard.name===cfg?.targetShard && cfg.escort?.workers.includes(creep.name)
            && Game.time-cfg.escort.start<=300 && cfg.escort.guards.every(n=>Game.creeps[n])) return true;
        // Check the actual transit room before the cached post report. A
        // builder entering a camp must step back across the same exit, not
        // move inward with the ordinary paused-border handling.
        if (Game.shard.name===cfg?.targetShard && cfg.singleSquad && cfg.active) {
            const route=cfg.landingRoute, index=route?.indexOf(creep.pos.roomName) ?? -1;
            if (index>=0 && index<route.length-1) {
                const here=Game.rooms[route[index]], next=Game.rooms[route[index+1]];
                if (armedHostiles(here)?.length) {
                    const prev=route[index-1];
                    if (prev && (!Game.rooms[prev] || armedHostiles(Game.rooms[prev])?.length===0)) {
                        const dir=Game.map.findExit(here.name,prev);
                        const exit=dir>0 && creep.pos.findClosestByRange(dir);
                        if (exit && creep.pos.getRangeTo(exit)===0) creep.move(dir);
                        else if (exit) creep.moveTo(exit,{range:0,maxRooms:1,reusePath:0});
                    }
                    return true;
                }
                if (index+1<route.length-1 && (!next || armedHostiles(next)?.length!==0)) {
                    if (creep.pos.isBorder?.()) {
                        const inside=creep.pos.nearPos(1).find(p=>!p.isBorder() && p.walkable(true));
                        if (inside) creep.move(creep.pos.getDirectionTo(inside));
                    }
                    return true;
                }
            }
        }
        // A maintenance worker may approach the source portal but never
        // enter it before the destination confirms an intact, safe post.
        const hop=creep.lastTask?.();
        if (pro.needsPairEscort(cfg) && !cfg.remote?.escort) {
            const r=cfg.remote;
            // An explicit fresh all-clear with no operation left cancels only
            // source-side workers. Temporary closures and stale reports wait.
            if (r?.aidComplete && r.escort===false && r.formation==="A1H1" && r.open && !r.safeMode
                && !r.preserve && !r.rebuild && !r.aidPending && pro.reliefReady(name)
                && Game.rooms[cfg.spawnRoom]?.controller?.my) {
                creep.memory.roomName=cfg.spawnRoom;
                creep.memory.role="worker";
                delete creep.memory.crossShardBuildRoom;
                delete creep.memory.crossShardBuildSlotId;
                creep.memory.tasks=[{taskName:"recycleCreep"}];
                return false;
            }
            return true;
        }
        if (cfg?.remote?.escort && Game.shard.name===cfg.originShard) {
            const p=cfg.path?.path?.[0],way=hop?.path?.[0];
            if (!pro.escortSource(cfg) || !p || hop?.taskName!=="moveCrossShardByPath" || hop.path?.length!==1
                || way.roomName!==p.roomName || way.x!==p.x || way.y!==p.y) return true;
            if (creep.pos.roomName===p.roomName && creep.pos.getRangeTo(p.x,p.y)<=5) {
                const order=cfg.portalCrew?.manifest?.workers,slot=order?.indexOf(creep.name)??-1;
                if (slot<0 || !cfg.portalCrew.accepting || order.slice(0,slot).some(n=>Game.creeps[n])) return true;
            }
            return false;
        }
        if (Game.shard.name===cfg?.originShard && cfg.remote?.open && !cfg.remote.flagConflict
            && !cfg.remote.routeBlocked && now()-cfg.remote.observedAt>=0 && now()-cfg.remote.observedAt<=150000
            && hop?.taskName==="moveCrossShardByPath" && hop.path?.length===1
            && creep.memory.tasks?.some(t=>(cfg.remote.preserve && Number.isInteger(t.preserveUntil)) || (cfg.remote.rebuild && t.rebuild))
            && creep.pos.roomName!==hop.path[0].roomName) return false;
        if (!pro.reliefReady(name)) {
            if (creep.pos.isBorder?.()) {
                const inside = creep.pos.nearPos?.(1).find(p => !p.isBorder() && p.walkable(true));
                if (inside) creep.move(creep.pos.getDirectionTo(inside));
            }
            return true;
        }
        const top = creep.lastTask();
        if (top?.taskName === "doNothing" && top.waitForKeeperPost === true && top.roomName === name)
            creep.memory.tasks.pop();
        return false;
    },

    // Opt-in floor for recovering rooms. Keep one loaded worker on duty
    // until the high mark. Call extra workers only near the floor.
    reserveDue(room) {
        const buffer=room.memory?.downgradeReserveTicks,ctrl=room.controller;
        if (!(buffer>0) || !room.my || !ctrl?.ticksToDowngrade) return false;
        const full=controllerDowngradeLimit(ctrl.level);
        if (!full) return false;
        const margin=ctrl.ticksToDowngrade-full*DOWNGRADE_UPGRADE_RATIO;
        if (margin>=Math.min(buffer*2,full/4-100)) delete room.memory.restoringDowngrade;
        else if (margin<=buffer) room.memory.restoringDowngrade=true;
        return room.memory.restoringDowngrade===true;
    },

    reserveUpgrade(creep) {
        const room=creep.room,ctrl=room.controller;
        if (!pro.reserveDue(room) || ctrl.upgradeBlocked || !creep.store[RESOURCE_ENERGY] || (creep.getActiveBodyparts && !creep.getActiveBodyparts(WORK))) return false;
        const margin=ctrl.ticksToDowngrade-controllerDowngradeLimit(ctrl.level)*DOWNGRADE_UPGRADE_RATIO;
        if (margin>250) {
            if (room._reservePickerTick!==Game.time) {
                room._reservePickerTick=Game.time;
                const candidates=room.find(FIND_MY_CREEPS).filter(c=>!c.spawning && c.memory?.roomName===room.name
                    && ["worker","crossShardBuilder"].includes(c.memory.role) && c.store[RESOURCE_ENERGY]
                    && (!c.getActiveBodyparts || c.getActiveBodyparts(WORK)>0)
                    && c.ticksToLive>c.pos.getRangeTo(ctrl)+3);
                candidates.sort((a,b)=>a.pos.getRangeTo(ctrl)-b.pos.getRangeTo(ctrl)
                    || b.store[RESOURCE_ENERGY]-a.store[RESOURCE_ENERGY]);
                room._reservePicker=candidates[0]?.name || creep.name;
            }
            if (room._reservePicker!==creep.name) return false;
        }
        if (creep.upgradeController(ctrl)===ERR_NOT_IN_RANGE)
            creep.moveTo(ctrl,{range:3,maxRooms:1,reusePath:5});
        return true;
    },

    localEconomyReady(room) {
        if (room.energyCapacityAvailable<800 || room.energyAvailable<200 || !room.creeps
            || pro.reserveDue(room) || controllerUpgradeDue(room.controller,room.controller.level) || armedHostiles(room)?.length) return false;
        const local=(role,part)=>room.creeps(role).some(c=>!c.spawning && c.pos.roomName===room.name
            && c.ticksToLive>150 && c.getActiveBodyparts(part)>0 && c.getActiveBodyparts(MOVE)>0);
        return local("harvestEnergyKeeper",WORK) && local("carrier",CARRY) && local("worker",WORK);
    },

    execRoom(cfg) {
        if (Memory.crossShardGarrisons?.[cfg.roomName]?.singleSquad) cfg.requireKeeperPost = true;
        let room = Game.rooms[cfg.roomName];
        if (!room || !room.my || !room.controller) {
            pro.recordOperation(cfg, "WAITING_FOR_OWNERSHIP", {visible:!!room});
            return;
        }
        if (Number.isInteger(Memory.crossShardGarrisons?.[room.name]?.recoveryImpact)
            && Game.time<=Memory.crossShardGarrisons[room.name].recoveryImpact) {
            pro.dispatchBuilders(cfg);
            return;
        }
        let spawns = room.find(FIND_MY_SPAWNS);
        let level = room.controller.level || 0;
        // Normally bootstrap ends at RCL3. The explicit keeper-post aid mode
        // also serves higher-RCL rooms, but only while owned construction sites
        // remain; empty sites complete the operation as usual.
        if (spawns.length && level >= 3) {
            let sites = room.find(FIND_MY_CONSTRUCTION_SITES);
            const recovery=cfg.requireKeeperPost && Number.isInteger(Memory.crossShardGarrisons?.[room.name]?.recoveryImpact);
            if (cfg.requireKeeperPost !== true || (recovery ? pro.localEconomyReady(room) : !sites.length)) {
                pro.recordOperation(cfg, "COMPLETE", {mySpawns:spawns.length, level:level});
                delete ensureBuildMap()[cfg.roomName];
                if (Memory.crossShardBuild && (Memory.crossShardBuild.room == cfg.roomName
                    || Memory.crossShardBuild.roomName == cfg.roomName)) delete Memory.crossShardBuild;
                return;
            }
        }
        if (spawns.length && cfg.requireKeeperPost === true) {
            // Recovery mode's keeper/hostile check must precede any rebuild
            // or cleanup; unlike bootstrap this room already has a spawn.
            pro.dispatchBuilders(cfg);
            return;
        }

        // This helper only destroys owned-room structures with a foreign owner;
        // in particular, neutral walls/roads/containers remain untouched.
        if (global.StrategyClaim && typeof StrategyClaim.destroyForeignStructures == "function") {
            try { StrategyClaim.destroyForeignStructures(room); } catch (e) { /* retry next pass */ }
        }

        if (spawns.length) {
            // 已有 spawn 但 RCL<3：跳过蓝图/Spawn 工地逻辑，直接持续援建。
            pro.dispatchBuilders(cfg);
            return;
        }

        let roomMemory = getRoomMemory(room);
        let sites = room.find(FIND_MY_CONSTRUCTION_SITES);
        let hasSpawnSite = sites.some(site => site.structureType == STRUCTURE_SPAWN);

        if (!roomMemory.structMap?.[STRUCTURE_SPAWN]?.length && !hasSpawnSite) {
            if (!pro.ensureBlueprint(room, cfg)) return;
            roomMemory = getRoomMemory(room);
            sites = room.find(FIND_MY_CONSTRUCTION_SITES);
            hasSpawnSite = sites.some(site => site.structureType == STRUCTURE_SPAWN);
        }
        if (roomMemory.structMap && global.StrategyClaim
            && typeof StrategyClaim.ensureConstructionSites == "function") {
            try { StrategyClaim.ensureConstructionSites(room); } catch (e) { /* inspect again next pass */ }
            sites = room.find(FIND_MY_CONSTRUCTION_SITES);
            hasSpawnSite = sites.some(site => site.structureType == STRUCTURE_SPAWN);
        }

        if (!hasSpawnSite) {
            pro.recordOperation(cfg, roomMemory.structMap ? "WAITING_FOR_SPAWN_SITE" : "WAITING_FOR_BLUEPRINT", {
                bucket:Game.cpu && Game.cpu.bucket,
                plannerRetryAt:cfg.nextPlannerAttemptAt,
                constructionSites:sites.length,
            });
            return;
        }
        pro.dispatchBuilders(cfg);
    },

    ensureBlueprint(room, cfg) {
        if (!global.StrategyClaim || typeof StrategyClaim.ensureClaimBlueprint !== "function") {
            pro.recordOperation(cfg, "WAITING_FOR_PLANNER", {reason:"claim_planner_unavailable"});
            return false;
        }
        const result = StrategyClaim.ensureClaimBlueprint(room,PLANNER_MIN_BUCKET);
        if (result.ready) {
            delete cfg.nextPlannerAttemptAt;
            delete cfg.lastPlannerError;
            return true;
        }
        cfg.nextPlannerAttemptAt = result.retryAt;
        pro.recordOperation(cfg, result.state, result);
        return false;
    },

    /** Keep pending bounded by the configured concurrent-builder target. */
    dispatchBuilders(cfg) {
        let room = Game.rooms && Game.rooms[cfg.roomName];
        const guard=Memory.crossShardGarrisons?.[cfg.roomName];
        const impact=guard?.recoveryImpact;
        const staged=Number.isInteger(impact);
        const preserve=staged && Game.time<=impact;
        if (staged && Game.time>=impact-900 && Game.time<=impact+3) return;
        if (preserve && room.controller.ticksToDowngrade>=CONTROLLER_DOWNGRADE[room.controller.level]-5000) return;
        const stage=staged && Game.time>impact+3 && guard.active && guard.singleSquad
            && guard.audit?.phase==="rebuild" && guard.audit.formation==="A2H2"
            && guard.audit.routeClear && !guard.audit.flagConflict && guard.audit.open
            && Game.time-guard.audit.tick<=25;
        if (cfg.requireKeeperPost === true && !preserve && !stage) {
            let keeperStatus = global.CrossShardGarrison?.keeperStatus?.(room);
            if (keeperStatus?.ready !== true || (staged && guard.audit?.formation!=="A1H1" && keeperStatus.members?.length!==4)) {
                pro.recordOperation(cfg, "WAITING_FOR_KEEPER_POST", {
                    ready:keeperStatus?.ready === true,
                });
                return;
            }
        }
        // 武装敌对爬在场时暂停派单（见 armedHostiles 的实测记录）。必须放在
        // reconcilePending / 重试**之前**：本 tick 一只都不该发出去。
        // 敌情消失后自动恢复，pending 里的老 request 由既有超时逻辑自然清理。
        // WORK-only dismantlers cannot attack a worker; they're a target for
        // the defenders, not a reason to freeze recovery dispatch.
        let threat = armedHostiles(room);
        if (!preserve && threat && threat.length) {
            pro.recordOperation(cfg, "BLOCKED_HOSTILES", {
                hostiles:threat.length,
                owners:[...new Set(threat.map(creep => creep.owner && creep.owner.username).filter(Boolean))].slice(0,4),
            });
            return;
        }
        if (cfg.requireKeeperPost === true && global.ManagerAutoPlanner?.tryCreateStructs) {
            let map=room.memory?.structMap;
            if (map?.[STRUCTURE_TOWER] && Game.time-(cfg.lastTowerSiteCheck??-Infinity)>=50) {
                cfg.lastTowerSiteCheck=Game.time;
                ManagerAutoPlanner.tryCreateStructs(room,map,STRUCTURE_TOWER);
            }
        }
        pro.reconcilePending(cfg);
        // Retry expired requests with the same slotId (source deduplication
        // prevents double-spawning), but a fresh requestId and real deadline.
        let timestamp = now();
        if (preserve) cfg.pending=cfg.pending.filter(p=>p.state!=="REQUESTED" || p.deadline>timestamp);
        for (let index = cfg.pending.length - 1; index >= 0; index--) {
            let pending = cfg.pending[index];
            if (pending.state == "REQUESTED" && pending.deadline <= timestamp) {
                pro.sendBuilderRequest(cfg, pending);
            } else if (pending.state == "SPAWNING" && pending.deadline <= timestamp) {
                // An acknowledged worker that never arrived is presumed lost in
                // transit. Allocate a fresh slot after the long grace period.
                cfg.pending.splice(index, 1);
            }
        }
        // Request replacement workers before the next guard wave launches,
        // so they can reach the portal in time even with sequential spawns.
        const convoy=guard?.singleSquad && guard.audit?.formation==="A1H1" && !preserve;
        const lead=convoy?Math.max(BUILDER_REPLACEMENT_LEAD_TICKS,650):BUILDER_REPLACEMENT_LEAD_TICKS;
        let workers = pro.countLocalBuilders(cfg.roomName,lead);
        let want = preserve ? 1 : normalizeBuilderCount(cfg.builders, 2);
        if (workers + cfg.pending.length >= want) {
            pro.recordOperation(cfg, "BUILDERS_IN_FLIGHT", {
                workers:pro.countLocalBuilders(cfg.roomName), coveringWorkers:workers,
                pending:cfg.pending.length, target:want,
            });
            return;
        }
        if (!cfg.path && cfg.legacy && !cfg.legacyPathChecked) {
            cfg.legacyPathChecked = true;
            if (global.StrategyClaimCrossShard && typeof StrategyClaimCrossShard.getPath == "function") {
                cfg.path = copyPath(StrategyClaimCrossShard.getPath());
            }
        }
        if (!copyPath(cfg.path)) {
            pro.recordOperation(cfg, "BLOCKED_NO_PATH", {legacy:!!cfg.legacy});
            return;
        }
        if (!validShardName(cfg.originShard) || !validRoomName(cfg.spawnRoom) || !global.ManagerCrossShard
            || typeof ManagerCrossShard.addCrossShardRequest != "function") {
            pro.recordOperation(cfg, "BLOCKED_NO_SPAWN_CONFIG", {});
            return;
        }
        let pending = {
            slotId:Game.shard.name + ":" + cfg.roomName + ":" + Game.time + ":" + cfg.nextSlotSeq++,
            state:"REQUESTED",
            attempts:0,
        };
        cfg.pending.push(pending);
        // A malformed config should not let Memory grow without bound.
        while (cfg.pending.length > want) cfg.pending.shift();
        pro.sendBuilderRequest(cfg, pending);
    },

    reconcilePending(cfg) {
        cfg.pending = Array.isArray(cfg.pending) ? cfg.pending : [];
        let present = {};
        Object.keys(Game.creeps || {}).forEach(name => {
            let creep = Game.creeps[name];
            let memory = creep && creep.memory || {};
            if (memory.roomName != cfg.roomName
                || (memory.role != "crossShardBuilder" && memory.crossShardBuildRoom != cfg.roomName)) return;
            let slotId = memory.crossShardBuildSlotId;
            if (!slotId && Array.isArray(memory.tasks)) {
                let task = memory.tasks.find(item => item && item.taskName == "buildCrossShardRoom" && item.slotId);
                if (task) slotId = task.slotId;
            }
            if (slotId) present[slotId] = true;
        });
        cfg.pending = cfg.pending.filter(pending => !present[pending.slotId]);
    },

    countLocalBuilders(roomName, minimumTtl = 0) {
        return Object.keys(Game.creeps || {}).filter(name => {
            let creep = Game.creeps[name];
            let memory = creep && creep.memory || {};
            return memory.roomName == roomName
                && (memory.role == "crossShardBuilder" || memory.crossShardBuildRoom == roomName)
                && (!Number.isFinite(creep.ticksToLive) || creep.ticksToLive > minimumTtl);
        }).length;
    },

    sendBuilderRequest(cfg, pending) {
        let route = copyPath(cfg.path);
        if (!route) return false;
        let requestId = Game.shard.name + ":" + cfg.roomName + ":" + Game.time + ":" + cfg.nextRequestSeq++;
        let deadline = now() + REQUEST_TIMEOUT_MS;
        pending.requestId = requestId;
        pending.state = "REQUESTED";
        pending.deadline = deadline;
        pending.attempts = (pending.attempts || 0) + 1;
        let tasks = [
            {taskName:"buildCrossShardRoom", roomName:cfg.roomName, slotId:pending.slotId},
            {taskName:"moveCrossShardByPath", path:route.path.map(point => ({
                shard:point.shard, roomName:point.roomName, x:point.x, y:point.y,
            })), index:0},
        ];
        // Describe the ideal worker on the target shard. The source handler
        // replaces this with the largest affordable variant at spawn time.
        let body = pro.preferredBuilderBody();
        if (cfg.requireKeeperPost) tasks[0].requireKeeperPost=true;
        const impact=Memory.crossShardGarrisons?.[cfg.roomName]?.recoveryImpact;
        if (Number.isInteger(impact) && Game.time<impact) tasks[0].preserveUntil=impact;
        if (Number.isInteger(impact) && Game.time>impact+3 && cfg.requireKeeperPost) tasks[0].rebuild=true;
        let mission = {
            func:"spawnCrossShardBuilder",
            data:{
                requestId:requestId,
                slotId:pending.slotId,
                expiresAt:deadline,
                targetShard:Game.shard.name,
                targetRoomName:cfg.roomName,
                originShard:cfg.originShard,
                spawnRoom:cfg.spawnRoom,
                body:body,
                role:"crossShardBuilder",
                tasks:tasks,
            },
        };
        ManagerCrossShard.addCrossShardRequest(cfg.originShard, mission, "crossShardBuilder:" + requestId);
        pro.recordOperation(cfg, "DISPATCHING", {
            workers:pro.countLocalBuilders(cfg.roomName),
            pending:cfg.pending.length,
            requestId:requestId,
            attempts:pending.attempts,
        });
        return true;
    },

    /** Source-shard mission handler. Return false while busy so the request retries. */
    spawnCrossShardBuilder(data) {
        if (!data || !data.requestId || !data.slotId || !validRoomName(data.spawnRoom)
            || !validRoomName(data.targetRoomName) || !Array.isArray(data.body)
            || !data.body.length || !Array.isArray(data.tasks) || data.role != "crossShardBuilder") return false;
        if (data.originShard && data.originShard != Game.shard.name) return false;
        let receiptKey = String(data.targetShard || "") + ":" + String(data.slotId);
        let receipts = pro.cleanupSourceReceipts();
        if (receipts[receiptKey]) {
            return pro.sendSpawnReceipt(data, receipts[receiptKey]);
        }
        if (!data.targetShard || !data.expiresAt || now() >= data.expiresAt) {
            return pro.sendExpiredReceipt(data);
        }
        const guard=Memory.crossShardGarrisons?.[data.targetRoomName];
        // Stage one maintenance worker at home while combat is in progress.
        // The maintenance route still requires a safe post before crossing.
        const preserve=Number.isInteger(data.tasks[0]?.preserveUntil) && guard?.remote?.preserve===true
            && guard.active && guard.originShard===Game.shard.name && guard.targetShard===data.targetShard
            && guard.remote.open && now()-guard.remote.observedAt>=0 && now()-guard.remote.observedAt<=150000;
        if (Number.isInteger(data.tasks[0]?.preserveUntil) && !preserve) return false;
        const report=guard?.remote;
        // A queued request can outlive the operation. Keep normal staging
        // ahead of the next pair, but do not spawn from an obsolete request.
        if (pro.needsPairEscort(guard) && (guard.remote?.aidComplete || !pro.escortSource(guard))) return false;
        // Stage on the source shard only after all four boosted guards leave spawn.
        const stage=data.tasks[0]?.rebuild && guard?.active && guard.singleSquad
            && guard.originShard===Game.shard.name && guard.targetShard===data.targetShard
            && report?.open && report.rebuild && !report.routeBlocked && !report.flagConflict
            && now()-report.observedAt>=0 && now()-report.observedAt<=150000
            && Number.isInteger(guard.wave) && [0,1,2,3].every(slot=>{
                const c=Game.creeps[guard.roster?.[slot]?.name], t=c?.lastTask?.();
                return c?.ticksToLive>500 && t?.taskName==="crossShardGarrison" && t.gateColumn
                    && t.roomName===data.targetRoomName && t.wave===guard.wave && t.slot===slot;
            });
        const escort=pro.escortSource(guard) && guard.targetShard===data.targetShard
            && guard.wave && [0,1].every(slot=>{
                const c=Game.creeps[guard.roster?.[slot]?.name];
                const t=c?.memory?.tasks?.find(t=>t.taskName==="crossShardGarrison");
                return t?.roomName===data.targetRoomName && t.wave===guard.wave && t.slot===slot
                    && t.formation==="A1H1" && !t.portalReleased;
            });
        if (!preserve && !stage && !escort && (guard?.singleSquad || guard?.keeper || guard?.remote?.aidWave || data.tasks.some(t=>t.requireKeeperPost))
            && (guard?.targetShard!==data.targetShard || !pro.reliefReady(data.targetRoomName))) return false;
        let room = Game.rooms[data.spawnRoom];
        if (!room || room.name != data.spawnRoom || !room.my || !room.find(FIND_MY_SPAWNS).length) return false;
        // 用户政策（2026-11-18）：**出兵房 RCL 必须 >4**，否则只能产出小体型
        // builder（大房容量才供得起 3000 的满配 50 部件）。请求返回 false 会按
        // mission TTL 重试，不会留下半成品爬。
        if (((room.controller && room.controller.level) || 0) <= 4) return false;
        if (!global.StationHive || typeof StationHive.trySpawn != "function") return false;

        // Requests from older target shards carry a smaller body. Always
        // select against the source room's real remaining tick budget instead
        // of letting that stale request cap the reinforcement size.
        let energyBudget = pro.sourceSpawnEnergyBudget(room);
        const maintenance=preserve ? [WORK,WORK,...Array(10).fill(CARRY),...Array(12).fill(MOVE)] : null;
        let fullCost = pro.bodyCost(maintenance || pro.preferredBuilderBody());
        let capacity = typeof room.getEnergyCapacityAvailable == "function"
            ? room.getEnergyCapacityAvailable() : room.energyCapacityAvailable;
        // Prefer the full 50-part worker. If the room could afford it at
        // capacity but is momentarily drained, hold the request (return false
        // so the mission retries) until energy refills; near the deadline fall
        // back to the largest affordable body so bootstrap never stalls.
        if (fullCost > 0 && energyBudget < fullCost
            && typeof capacity == "number" && capacity >= fullCost
            && data.expiresAt - now() > FULL_BODY_WAIT_MS) {
            return false;
        }
        let spawnBody = maintenance || pro.affordableBuilderBody(energyBudget);
        if (!spawnBody.length) return false;
        let spawnCost = pro.bodyCost(spawnBody);
        if (spawnCost > energyBudget) return false;
        if (room.spawnFailure) return false;
        let freeSpawns = room.find(FIND_MY_SPAWNS).filter(spawn => !spawn.spawning
            && !(room.spawnedMap && room.spawnedMap[spawn.id])
            && (room.level == 8 || !spawn.isActive || spawn.isActive()));
        if (!freeSpawns.length) return false;

        let creepName = StationHive.trySpawn(room, data.targetRoomName, spawnBody, data.role, data.tasks);
        if (!creepName) return false;
        let receipt = {creepName:String(creepName), createdAt:now(), createdTick:Game.time};
        receipts[receiptKey] = receipt;
        pro.cleanupSourceReceipts();
        return pro.sendSpawnReceipt(data, receipt);
    },

    /**
     * 与普通援建一致的 **1:1:2**（WORK:CARRY:MOVE）满配：12 组 = 48 部件 / 3000 能量。
     * 用户 2026-11-18：不再用 10:15:25 的重载货体型；且必须**交错排列**
     * `1W1C2M 1W1C2M …`，而不是把 WORK/CARRY/MOVE 分成三段 —— 受伤从 body
     * 前端扣部件时，每掉一组仍保持 1:1:2，不会先掉光某种能力。
     */
    preferredBuilderBody() {
        return pro.aidBodyChunks(12);
    },

    /** 交错 1:1:2 体型：每组 [WORK, CARRY, MOVE, MOVE]（250 能量），最多 12 组。 */
    aidBodyChunks(groups) {
        let body = [];
        for (let i = 0; i < groups; i++) body.push(WORK, CARRY, MOVE, MOVE);
        return body;
    },

    /** 按可用预算生成交错 1:1:2 体型（每组 250 能量），最多 12 组。 */
    affordableBuilderBody(energyBudget) {
        if (typeof energyBudget != "number" || energyBudget < 250) return [];
        return pro.aidBodyChunks(Math.min(12, Math.floor(energyBudget / 250)));
    },

    /** Clamp energy by live availability, the spawn manager's spent-this-tick cache, and hive capacity. */
    sourceSpawnEnergyBudget(room) {
        let available = room.getEnergyAvailable ? room.getEnergyAvailable() : room.energyAvailable;
        if (typeof available != "number" || !isFinite(available)) return 0;
        let budget = available;
        if (typeof room.currentEnergyAvailable == "number" && isFinite(room.currentEnergyAvailable)) {
            budget = Math.min(budget, room.currentEnergyAvailable);
        }
        let capacity = typeof room.getEnergyCapacityAvailable == "function"
            ? room.getEnergyCapacityAvailable() : room.energyCapacityAvailable;
        if (typeof capacity == "number" && isFinite(capacity)) budget = Math.min(budget, capacity);
        return Math.max(0, budget);
    },

    bodyCost(body) {
        if (global.Utils && typeof Utils.getBodyEnergyNeed == "function") return Utils.getBodyEnergyNeed(body);
        // Utils is mounted with StationHive in production. If a minimal test or
        // partial runtime omits it, let StationHive perform the authoritative
        // affordability check instead of maintaining a second cost table.
        return 0;
    },

    cleanupSourceReceipts() {
        let receipts = Memory.crossShardBuilderReceipts = Memory.crossShardBuilderReceipts || {};
        let timestamp = now();
        Object.keys(receipts).forEach(key => {
            let receipt = receipts[key];
            if (!receipt || timestamp - receipt.createdAt > SOURCE_RECEIPT_TTL_MS
                || Game.time - receipt.createdTick > SOURCE_RECEIPT_TTL_TICKS) delete receipts[key];
        });
        let keys = Object.keys(receipts);
        if (keys.length > SOURCE_RECEIPT_LIMIT) {
            keys.sort((left, right) => receipts[left].createdAt - receipts[right].createdAt);
            while (keys.length > SOURCE_RECEIPT_LIMIT) delete receipts[keys.shift()];
        }
        return receipts;
    },

    sendExpiredReceipt(data) {
        if (!data.targetShard || !global.ManagerCrossShard) return false;
        ManagerCrossShard.addCrossShardRequest(data.targetShard, {
            func:"crossShardBuilderSpawned",
            data:{roomName:data.targetRoomName, slotId:data.slotId, requestId:data.requestId, expired:true},
        }, "crossShardBuilderAck:" + data.requestId);
        return true;
    },

    sendSpawnReceipt(data, receipt) {
        if (!data.targetShard || !global.ManagerCrossShard) return false;
        ManagerCrossShard.addCrossShardRequest(data.targetShard, {
            func:"crossShardBuilderSpawned",
            data:{roomName:data.targetRoomName, slotId:data.slotId, requestId:data.requestId,
                creepName:receipt.creepName, spawned:true},
        }, "crossShardBuilderAck:" + data.requestId);
        return true;
    },

    /** Target-shard receipt; repeated acknowledgements are harmless. */
    crossShardBuilderSpawned(data) {
        if (!data || !data.roomName || !data.slotId) return true;
        pro.migrateLegacyConfig();
        let cfg = ensureBuildMap()[data.roomName];
        if (!cfg || !Array.isArray(cfg.pending)) return true;
        let pending = cfg.pending.find(item => item.slotId == data.slotId);
        if (!pending) return true;
        if (data.expired) {
            if (pending.state != "SPAWNING" && pending.requestId == data.requestId) pending.deadline = now();
            return true;
        }
        if (data.spawned && pending.state != "SPAWNING") {
            pending.state = "SPAWNING";
            pending.creepName = data.creepName;
            pending.acceptedAt = now();
            pending.deadline = now() + TRANSIT_TIMEOUT_MS;
            pro.recordOperation(cfg, "WORKER_IN_TRANSIT", {
                slotId:pending.slotId,
                creepName:pending.creepName,
                pending:cfg.pending.length,
            });
        }
        return true;
    },

    /** Compatibility helper retained for callers/tests, blueprint-only. */
    ensureSpawnSite(room) {
        let cfg = ensureBuildMap()[room.name] || {roomName:room.name, pending:[]};
        let roomMemory = getRoomMemory(room);
        let sites = room.find(FIND_MY_CONSTRUCTION_SITES);
        if (sites.some(site => site.structureType == STRUCTURE_SPAWN)) return true;
        if (!roomMemory.structMap?.[STRUCTURE_SPAWN]?.length && !pro.ensureBlueprint(room,cfg)) return false;
        roomMemory = getRoomMemory(room);
        if (roomMemory.structMap && global.StrategyClaim && StrategyClaim.ensureConstructionSites) {
            try { StrategyClaim.ensureConstructionSites(room); } catch (e) { /* retry */ }
        }
        return room.find(FIND_MY_CONSTRUCTION_SITES).some(site => site.structureType == STRUCTURE_SPAWN);
    },
};

function availableEnergyCaches(room) {
    let entries = [];
    let add = (object, kind, amount) => {
        if (object && typeof amount == "number" && amount > 0 && object.pos) {
            entries.push({object:object, kind:kind, amount:amount});
        }
    };
    if (typeof FIND_DROPPED_RESOURCES != "undefined") {
        room.find(FIND_DROPPED_RESOURCES).forEach(resource => {
            if (resource.resourceType == RESOURCE_ENERGY) add(resource, "drop", resource.amount);
        });
    }
    if (typeof FIND_TOMBSTONES != "undefined") {
        room.find(FIND_TOMBSTONES).forEach(tombstone => add(tombstone, "store",
            tombstone.store && tombstone.store[RESOURCE_ENERGY] || 0));
    }
    if (typeof FIND_RUINS != "undefined") {
        room.find(FIND_RUINS).forEach(ruin => add(ruin, "store", ruin.store && ruin.store[RESOURCE_ENERGY] || 0));
    }
    if (typeof FIND_STRUCTURES != "undefined") {
        room.find(FIND_STRUCTURES).forEach(structure => {
            // 绝不从 Hive（spawn/extension）抽能量：那是 invader 来时产防守爬的
            // 储备。援建爬只能从源/掉落/容器/废墟/墓碑取能，并负责把 Hive 填满。
            if (!["storage","terminal","container","link"].includes(structure.structureType)) return;
            if (structure.store) add(structure, "store", structure.store[RESOURCE_ENERGY] || 0);
        });
    }
    return entries;
}

// Full haulers must be able to leave a mining pocket. Use fresh native
// paths after a stall and let loaded builders move before incoming miners.
function builderStep(creep, target, range, task) {
    const p=creep.pos, key=p.x+50*p.y;
    const last=task.step;
    const stuck=last?.tile===key && last.target===target.id && last.tick===Game.time-1 && !creep.fatigue ? last.stuck+1 : 0;
    task.step={tile:key,target:target.id,tick:Game.time,stuck};
    const retry=stuck>=2 || creep.memory.lastPos?.time>=5;
    // Empty miners yield the lane to loaded returners at a crowded source.
    if (task.gathering && stuck>=2 && stuck<4 && creep.pos.nearPos && creep.room?.lookForAt) {
        const around=creep.pos.nearPos(1);
        if (around.some(pos=>creep.room.lookForAt(LOOK_CREEPS,pos.x,pos.y).some(o=>o.my &&
            o.memory.role==="crossShardBuilder" && o.store[RESOURCE_ENERGY] && !o.lastTask()?.gathering))) {
            const step=around.find(q=>!q.isBorder() && q.walkable(true) && q.getRangeTo(target)>1);
            if (step) return creep.move(creep.pos.getDirectionTo(step));
        }
    }
    if (retry && task.gathering && stuck>=4) {
        task.avoidSource=task.sourceId;
        task.retrySourceAt=Game.time+15;
        delete task.sourceId;
    }
    const native=retry && creep.originMoveTo && !global.StationDefense?.isCivilianMoveRestricted?.(creep);
    const result=(native ? creep.originMoveTo : creep.moveTo).call(creep,target,
        {range,maxRooms:1,reusePath:retry?0:10,ignoreCreeps:!retry});
    if (typeof ERR_NO_PATH!=="undefined" && result===ERR_NO_PATH && task.gathering && task.sourceId) {
        task.avoidSource=task.sourceId;
        task.retrySourceAt=Game.time+15;
        delete task.sourceId;
    }
}

function chooseEnergyTarget(creep, room, task) {
    let cached = availableEnergyCaches(room);
    let sources = room.find(FIND_SOURCES).filter(source => source.energy > 0)
        .map(source => ({object:source, kind:"source", amount:source.energy}));
    const siege=global.StationSiege?.get(room);
    if (siege) {
        sources=sources.filter(s=>siege.safe(s.object.pos));
        cached=cached.filter(s=>siege.safe(s.object.pos));
    }
    const blocked=task?.retrySourceAt>Game.time ? task.avoidSource : undefined;
    if (blocked) {
        cached=cached.filter(e=>e.object.id!==blocked);
        if (sources.length>1) sources=sources.filter(e=>e.object.id!==blocked);
    }
    // Reject expiring salvage even if it was pinned on an earlier tick.
    // Compare detour cost with local harvesting, including a return leg.
    const harvest = (creep.getActiveBodyparts?.(WORK)||0) * (global.HARVEST_POWER||2);
    cached=cached.filter(entry=>{
        const p=entry.object.pos, steps=Math.max(0,creep.pos.getRangeTo(p)-1);
        if (steps===0) return true;
        if (entry.object.ticksToDecay<=steps+1 || creep.ticksToLive<=steps+1) return false;
        if (!sources.length || !harvest) return true;
        if (p.x===0 || p.x===49 || p.y===0 || p.y===49) return false;
        const usable=Math.min(entry.amount,creep.store.getFreeCapacity(RESOURCE_ENERGY));
        return usable>=Math.min(2*steps*harvest,creep.store.getFreeCapacity(RESOURCE_ENERGY));
    });
    let candidates = cached.concat(sources);
    if (task && task.sourceId) {
        let selected = candidates.find(entry => entry.object.id == task.sourceId);
        if (selected) return selected;
    }
    if (cached.length) {
        cached.sort((left, right) => creep.pos.getRangeTo(left.object) - creep.pos.getRangeTo(right.object));
        return cached[0];
    }
    // Builders should spread across active sources. This only scans the local
    // builder set when a source has run dry or a task has no saved sourceId.
    let assigned = {};
    Object.keys(Game.creeps || {}).forEach(name => {
        let other = Game.creeps[name];
        if (other === creep || !other.memory || other.memory.roomName != room.name
            || other.memory.role != "crossShardBuilder") return;
        let tasks = other.memory.tasks || [];
        let buildTask = tasks.find(item => item && item.taskName == "buildCrossShardRoom");
        if (buildTask && buildTask.gathering!==false && buildTask.sourceId) assigned[buildTask.sourceId] = (assigned[buildTask.sourceId] || 0) + 1;
    });
    // Count the return trip to the actual project. A close-looking mining
    // spot behind a mountain can cost most of the remaining working life.
    const site=global.StationWork?.recoverySite?.(room);
    const score=entry=>{
        const src=entry.object, count=assigned[src.id]||0;
        if (!site || !src.pos.findPathTo) return count*100+creep.pos.getRangeTo(src);
        const lengths=room._aidLengths ||= {};
        if (lengths[src.id]===undefined) {
            const path=src.pos.findPathTo(site.pos,{range:3,maxRooms:1,ignoreCreeps:true,maxOps:1800});
            const end=path.at(-1)||src.pos;
            lengths[src.id]=Math.max(Math.abs(end.x-site.pos.x),Math.abs(end.y-site.pos.y))<=3 ? path.length : 100;
        }
        const length=lengths[src.id];
        return (2*length)+creep.pos.getRangeTo(src)+count*12;
    };
    sources.sort((a,b)=>score(a)-score(b));
    return sources[0];
}

function gatherBootstrapEnergy(creep, room, task) {
    let target = chooseEnergyTarget(creep, room, task);
    if (!target) return false;
    task.sourceId = target.object.id;
    let result;
    if (target.kind == "drop") result = creep.pickup(target.object);
    else if (target.kind == "store") result = creep.withdraw(target.object, RESOURCE_ENERGY);
    else result = creep.harvest(target.object);
    if (result == ERR_NOT_IN_RANGE) builderStep(creep,target.object,1,task);
    else if (result===OK) delete task.step;
    return result == OK || result == ERR_NOT_IN_RANGE;
}

function isRoadBootstrapUpgrader(creep, room) {
    if (room._crossShardRoadUpgrader === undefined) {
        // Choose one loaded builder closest to the controller. Room objects
        // are per tick, so the other builders share this decision.
        let lead = creep;
        let range = creep.pos.getRangeTo(room.controller);
        for (const other of room.find(FIND_MY_CREEPS)) {
            if (other === creep || other.spawning || other.memory?.role !== "crossShardBuilder"
                || !other.store[RESOURCE_ENERGY]) continue;
            const task = other.lastTask();
            if (task?.taskName !== "buildCrossShardRoom" || task.roomName !== room.name
                || (task.gathering && other.store.getFreeCapacity(RESOURCE_ENERGY) > 0)) continue;
            const d = other.pos.getRangeTo(room.controller);
            if (d < range || (d === range && other.name < lead.name)) {
                lead = other;
                range = d;
            }
        }
        room._crossShardRoadUpgrader = lead.name;
    }
    return room._crossShardRoadUpgrader === creep.name;
}

Creep.prototype.buildCrossShardRoom = function () {
    let task = this.lastTask();
    if (!task || !task.roomName) return;
    let roomName = task.roomName;
    this.memory.crossShardBuildRoom = roomName;
    if (task.slotId) this.memory.crossShardBuildSlotId = task.slotId;

    // Observer visibility does not mean the creep is physically in the target.
    if (this.pos.roomName != roomName) {
        if (pro.holdRelief(this)) return;
        this.goTo(new RoomPosition(25, 25, roomName));
        return;
    }
    let room = Game.rooms[roomName];
    if (!room) {
        this.goTo(new RoomPosition(25, 25, roomName));
        return;
    }
    if (room.memory?.downgradeReserveTicks && pro.reserveUpgrade(this)) return;
    let spawns = room.find(FIND_MY_SPAWNS);
    let level = room.controller ? (room.controller.level || 0) : 0;
    let requireKeeperPost = Memory.crossShardBuilds?.[roomName]?.requireKeeperPost === true;
    if (spawns.length && level >= 3
        && !(requireKeeperPost && (Number.isInteger(Memory.crossShardGarrisons?.[roomName]?.recoveryImpact)
            || room.find(FIND_MY_CONSTRUCTION_SITES).length))) {
        // Standard bootstrap hands off at RCL3. Keeper-post aid remains on
        // owned construction sites above RCL3, then hands off without losing cargo.
        this.memory.role = "worker";
        delete this.memory.crossShardBuildRoom;
        delete this.memory.crossShardBuildSlotId;
        this.memory.tasks.pop();
        return;
    }

    let rawSites = room.find(FIND_MY_CONSTRUCTION_SITES);
    let sites = rawSites.filter(site => !global.StationWork?.inNukeBlast?.(room, site.pos));
    let byRange = (left, right) => this.pos.getRangeTo(left) - this.pos.getRangeTo(right);
    // Prefer the spawn site; after a spawn exists, aid owned sites in normal
    // build priority order while bootstrap/keeper-post policy keeps this
    // creep in the building role. Sites inside an incoming nuke's 5x5 blast
    // are deferred until it lands so progress is not wasted.
    const recovery=global.StationWork?.recoverySite?.(room);
    let spawnSite = sites.filter(site => site.structureType == STRUCTURE_SPAWN).sort(byRange)[0];
    const buildPriority = site => global.StationWork && typeof global.StationWork.buildSitePriority === "function"
        ? global.StationWork.buildSitePriority(site)
        : (site.structureType == STRUCTURE_SPAWN ? 0 : 1);
    let buildSite = recovery;
    if (!buildSite) {
        buildSite = spawns.length
            ? sites.slice().sort((left, right) => buildPriority(left) - buildPriority(right) || byRange(left, right))[0]
            : sites.find(s=>s.structureType==="tower") || spawnSite;
        // A single incoming nuke can cover every planned spawn. Keep
        // building useful safe infrastructure until a safe spawn is available.
        if (!buildSite && !spawns.length && rawSites.some(s=>s.structureType===STRUCTURE_SPAWN)) {
            const order=[STRUCTURE_EXTENSION,STRUCTURE_TERMINAL,STRUCTURE_STORAGE];
            for (const type of order) {
                buildSite=sites.filter(s=>s.structureType===type).sort((a,b)=>
                    b.progress-a.progress || byRange(a,b))[0];
                if (buildSite) break;
            }
        }
    }
    const controller = room.controller;
    const controllerUrgent = controllerUpgradeDue(controller, level);

    // Once an empty builder starts gathering, fill a complete load before
    // walking back. One harvest intent is only 12 energy for this body, so
    // switching to construction immediately would waste most of its lifetime
    // commuting. Urgent controller upkeep still uses any carried energy.
    let energy = this.store[RESOURCE_ENERGY] || 0;
    if (energy == 0) task.gathering = true;
    // Leave enough life for the return and at least one build action.
    if (energy>0 && task.gathering && recovery && this.ticksToLive<=this.pos.getRangeTo(recovery)*2+12)
        task.gathering=false;
    if (task.gathering && !(controllerUrgent && energy > 0)) {
        if (this.store.getFreeCapacity(RESOURCE_ENERGY) > 0) {
            let gathering = gatherBootstrapEnergy(this, room, task);
            if (gathering || energy == 0) return;
        }
        // Full, or temporarily no more energy available. Use the load already
        // carried instead of waiting indefinitely on an exhausted source.
        task.gathering = false;
        delete task.sourceId;
    }

    // 降级保护只在剩余降级时间低于满值的 3/4 时升级；其余时间正常修建。
    if (controllerUrgent && energy > 0 && controller && !controller.upgradeBlocked) {
        let result = this.upgradeController(controller);
        if (result == ERR_NOT_IN_RANGE) this.moveTo(controller, {range:3, reusePath:20});
        return;
    }
    if (energy > 0) {
        // A new tower needs a firing reserve before ordinary hive logistics exist.
        if (!spawns.length || !room.storage) {
            const tower=room.tower?.find(t=>t.my!==false && t.isActive?.()!==false
                && !(room.used?.[t.id]>0) && (room.memory?.towerRefillAt!=null && global.StationTower?.needsRefill
                    ? StationTower.needsRefill(room,t) : (t.store?.[RESOURCE_ENERGY]||0)<(room.memory?.disableTowerRepair===true
                    ? (t.store?.getCapacity?.(RESOURCE_ENERGY)||1000) : 300)) && !t._reliefDelivery);
            if (tower) {
                tower._reliefDelivery=true;
                if (this.transfer(tower,RESOURCE_ENERGY)===ERR_NOT_IN_RANGE) builderStep(this,tower,1,task);
                return;
            }
        }
        // One courier restores local spawn capacity. The other builders
        // keep constructing extensions instead of all targeting the same spawn.
        if (requireKeeperPost && spawns.length && !room.storage && room.energyAvailable<300
            && !room._bootstrapDelivery && !room.creeps?.("worker",false)?.some(c=>c.spawning || c.ticksToLive>75)) {
            const spawn=spawns.find(s=>s.store?.getFreeCapacity(RESOURCE_ENERGY)>0);
            if (spawn) {
                room._bootstrapDelivery=true;
                if (this.transfer(spawn,RESOURCE_ENERGY)===ERR_NOT_IN_RANGE) builderStep(this,spawn,1,task);
                return;
            }
        }
        if (recovery) {
            delete task.sourceId;
            if (this.build(recovery)===ERR_NOT_IN_RANGE) builderStep(this,recovery,3,task);
            return;
        }
        // 优先填满 Hive（spawn/extension）：保证 invader 来时 spawn 有能量产防守爬。
        // 援建爬只往 Hive 填、绝不从 Hive 抽（gather 已排除 spawn/extension）。
        let hiveTarget = room.find(FIND_STRUCTURES)
            .filter(s => (s.structureType == STRUCTURE_SPAWN || s.structureType == STRUCTURE_EXTENSION)
                && s.store && s.store.getFreeCapacity(RESOURCE_ENERGY) > 0)
            .sort(byRange)[0];
        if (hiveTarget) {
            if (this.transfer(hiveTarget, RESOURCE_ENERGY) == ERR_NOT_IN_RANGE) builderStep(this,hiveTarget,1,task);
            return;
        }
        // RCL1 的蓝图会持续补道路工地。关键工地完成后留一只援建爬升
        // RCL2，其余继续施工；不依赖本地有常规 worker 或改变孵化政策。
        const roadUpgrade = level === 1 && spawns.length && controller && !controller.upgradeBlocked
            && sites.length && sites.every(site => site.structureType === STRUCTURE_ROAD)
            && isRoadBootstrapUpgrader(this, room);
        if (buildSite && !roadUpgrade) {
            if (this.build(buildSite) == ERR_NOT_IN_RANGE) builderStep(this,buildSite,3,task);
            return;
        }
        if (controller && !controller.upgradeBlocked && (controllerUrgent || roadUpgrade)) {
            let result = this.upgradeController(controller);
            if (result == ERR_NOT_IN_RANGE) this.moveTo(controller, {range:3, reusePath:20});
            return;
        }
        return;
    }
    gatherBootstrapEnergy(this, room, task);
};

global.StrategyBuildCrossShard = pro;
global.missionFunc = global.missionFunc || {};
global.missionFunc.spawnCrossShardBuilder = data => pro.spawnCrossShardBuilder(data);
global.missionFunc.crossShardBuilderSpawned = data => pro.crossShardBuilderSpawned(data);
