/**
 * claim 房间 策略
 */

let isClaimCleanupTarget = function (room, structure) {
    if (!structure.hits || structure.structureType == STRUCTURE_CONTROLLER || structure.my) return false;
    // 别人的**存储类建筑先留着**（用户 2026-10-21）：
    //   「storage 有资源可以先保留，但是需要建自己的 storage 的时候必须摧毁别人的」
    // 判据：本房还建不了 storage（RCL < 4）或里面还有东西 ⇒ 留着；否则才拆。
    // terminal 同理（有货就留）。
    if (structure.structureType == STRUCTURE_STORAGE) {
        let hasGoods = structure.store && structure.store.getUsedCapacity() > 0;
        let canBuildOwn = room.controller && room.controller.level >= 4;
        if (hasGoods || !canBuildOwn) return false;
    }
    if (structure.structureType == STRUCTURE_TERMINAL) {
        let hasGoods = structure.store && structure.store.getUsedCapacity() > 0;
        if (hasGoods) return false;
    }
    // **只拆「有主的、别人的」结构**（用户 2026-10-21：「别拆中立的建筑比如墙」）。
    //
    // 原来还会把「蓝图里没有的无主建筑」一起拆 —— 结果 cleaner 去啃中立的
    // constructedWall，白耗 WORK 和寿命，还把房间原有的地形防护拆了。
    // 无主的墙 / 路 / 容器一律不碰；挡路的格子交给规划器绕开，真要清再人工处理。
    return !!structure.owner;
};

// Long claims use a private corridor. BetterMove's shared avoidance list stays intact.
function passage(room) {
    const ctrl=room.controller;
    if (ctrl?.owner && !ctrl.my) return "owned";
    if (room.find(FIND_HOSTILE_CREEPS).some(c=>c.getActiveBodyparts(ATTACK) || c.getActiveBodyparts(RANGED_ATTACK)))
        return "armed";
    return ctrl?.reservation ? "reserved" : "open";
}

function claimCorridor(flag,home) {
    const target=flag.pos.roomName, avoid=BetterMove.getAvoidRoomsMap();
    if (avoid[target] && !Game.rooms[target]?.my) return {};
    const observed=flag.memory.claimPassages ||= {};
    let pending;
    const route=Game.map.findRoute(home.name,target,{routeCallback(name) {
        const room=Game.rooms[name];
        if (room?.my) return 1;
        if (name===target) return room?.controller?.owner ? Infinity : 1;
        const seen=observed[name];
        if (!room && seen && Game.time-seen.tick<1500 && ["owned","armed"].includes(seen.state)) return Infinity;
        if (room?.controller?.owner) return Infinity;
        // Permanent exclusions remain closed. Only configurable exclusions
        // can be checked by an observer before the scout is dispatched.
        if (avoid[name] && !Memory.betterMoveAvoidRooms?.includes(name)) return Infinity;
        return 1;
    }});
    if (!Array.isArray(route) || route.length>24) return {};
    const rooms=[home.name,...route.map(r=>r.room)];
    for (const name of rooms.slice(1,-1)) {
        const room=Game.rooms[name];
        if (room) observed[name]={tick:Game.time,state:passage(room)};
        const seen=observed[name];
        if (seen && ["owned","armed"].includes(seen.state) && Game.time-seen.tick<1500) return {};
        if (!avoid[name] || room?.my) continue;
        if (!seen || Game.time-seen.tick>100) {
            if (!global.StationObserver?.requestRoom?.(name)) return {};
            pending=name;
        } else if (seen.state!=="reserved") return {};
    }
    return {rooms,pending};
}

function routeStep(creep,task,goal) {
    const p=creep.pos, key=p.x*50+p.y;
    if (task.here!==p.roomName) {
        task.here=p.roomName;
        delete task.steps;
    }
    if (task.steps?.[0]===key) task.steps.shift();
    if (!task.steps?.length || task.last===key || p.getRangeTo(Math.floor(task.steps[0]/50),task.steps[0]%50)>1) {
        const remaining=task.route.slice(task.route.indexOf(p.roomName));
        const result=PathFinder.search(p,{pos:goal,range:1},{
            maxRooms:remaining.length,maxOps:45000,plainCost:1,swampCost:3,
            roomCallback(name) {
                if (!remaining.includes(name)) return false;
                const room=Game.rooms[name];
                if (!room) return;
                const costs=new PathFinder.CostMatrix();
                for (const s of room.find(FIND_STRUCTURES)) {
                    if (OBSTACLE_OBJECT_TYPES.includes(s.structureType) || s.structureType===STRUCTURE_PORTAL
                        || (s.structureType===STRUCTURE_RAMPART && !s.my && !s.isPublic))
                        costs.set(s.pos.x,s.pos.y,255);
                }
                for (const other of room.find(FIND_CREEPS))
                    if (other!==creep) costs.set(other.pos.x,other.pos.y,255);
                return costs;
            }
        });
        if (result.incomplete) return false;
        task.steps=result.path.filter(q=>q.roomName===p.roomName).map(q=>50*q.x+q.y);
    }
    task.last=key;
    const next=task.steps[0];
    if (next===undefined) return false;
    return creep.move(p.getDirectionTo(Math.floor(next/50),next%50))===OK;
}

// Ownership ends the claim task but the first spawn still needs the same corridor.
function aidPlan(room) {
    if (!room.my || room.spawn.length || !room.controller?.my) return;
    const flag=global.ManagerFlags?.getFlagsByPrefix?.("claim")?.find(f=>f.pos.roomName===room.name);
    if (!flag || flag.memory.aidRetry>Game.time) return;
    const survey=flag.memory.claimSurvey;
    const pin=flag.memory.spawnRoom || flag.getRoomName?.();
    const homes=Object.values(Game.rooms).filter(r=>r.my && r.level>=5 && r.spawn?.length
        && (!pin || r.name===pin) && (r.creeps("worker",false).length || r.creeps("carrier",false).length)
        && Game.map.getRoomLinearDistance(r.name,room.name)<=13);
    homes.sort((a,b)=>Number(b.name===survey?.route[0])-Number(a.name===survey?.route[0])
        || Game.map.getRoomLinearDistance(a.name,room.name)-Game.map.getRoomLinearDistance(b.name,room.name));
    for (const home of homes) {
        const {rooms,pending}=claimCorridor(flag,home);
        if (pending) {
            flag.memory.claimWatch=pending;
            return;
        }
        if (!rooms) continue;
        const site=room.find(FIND_MY_CONSTRUCTION_SITES).find(s=>s.structureType===STRUCTURE_SPAWN);
        const goal=site?.pos || room.controller.pos;
        return {home,tasks:[{taskName:"claimRoute",aid:true,id:flag.name,roomName:room.name,
            route:rooms,x:goal.x,y:goal.y}]};
    }
}

// A route becoming unsafe is not grounds to destroy a worker. Replan
// around the blocked room; if that fails, return it to the donor economy.
function divertAid(creep,t,flag,blocked) {
    const current=creep.room.name;
    const origin=t.route[0];
    const donor=Game.rooms[origin];
    if (flag?.pos.roomName===t.roomName && Game.rooms[t.roomName]?.controller?.my && !t.diverted) {
        const avoid=BetterMove.getAvoidRoomsMap();
        const route=Game.map.findRoute(current,t.roomName,{routeCallback(n) {
            if (Game.rooms[n]?.my) return 1;
            const seen=flag.memory.claimPassages?.[n];
            if (n===blocked || avoid[n] || Game.rooms[n]?.controller?.owner ||
                (seen && Game.time-seen.tick<1500 && ["owned","armed"].includes(seen.state))) return Infinity;
            return /^([WE]\d*0[NS]\d+|[WE]\d+[NS]\d*0)$/.test(n)?1:2;
        }});
        if (Array.isArray(route) && route.length && route.length*50+100<creep.ticksToLive) {
            t.origin=origin;
            t.route=[current,...route.map(v=>v.room)];
            t.diverted=true;
            t.failures=0;
            delete t.steps;
            delete t.here;
            return;
        }
    }
    const home=Game.rooms[t.origin] || donor;
    if (flag) flag.memory.aidRetry=Game.time+100;
    const fallback=home?.my ? home : Object.values(Game.rooms).find(r=>r.my && r.spawn?.length);
    if (!fallback) return;
    creep.memory.roomName=fallback.name;
    creep.memory.tasks=[UtilsTask.taskData("recycleCreep")];
    creep.memory.dontPullMe=false;
}

function travelClaim(creep) {
    const t=creep.lastTask(), flag=Game.flags[t.id];
    if (t.aid && creep.room.name===t.roomName && creep.room.controller?.my) {
        creep.popTask();
        return;
    }
    if (!flag || flag.pos.roomName!==t.roomName)
        return t.aid ? divertAid(creep,t,undefined) : creep.suicide();
    const room=creep.room, ctrl=room.controller, name=room.name;
    const atTarget=name===t.roomName, state=passage(room);
    if (!atTarget && !room.my && state==="reserved")
        (flag.memory.claimPassages ||= {})[name]={tick:Game.time,state};
    const fail=reason=>{
        if (t.aid) return divertAid(creep,t,flag,t.route[t.route.indexOf(name)+1]);
        delete flag.memory.claimRouteActive;
        flag.memory.claimRetry=Game.time+250;
        delete flag.memory.claimSurvey;
        pro.recordOperation(flag,reason,{room:name});
        return creep.suicide();
    };
    if (!t.route.includes(name)) return fail("BLOCKED_OFF_ROUTE");
    if (atTarget && ctrl?.my) {
        delete flag.memory.claimRouteActive;
        return creep.suicide();
    }
    if (state==="owned" || state==="armed" || (atTarget && (!ctrl || ctrl.reservation))) {
        (flag.memory.claimPassages ||= {})[name]={tick:Game.time,state};
        return fail("BLOCKED_CLAIM_THREAT");
    }
    if (!atTarget && !room.my && BetterMove.getAvoidRoomsMap()[name] && state!=="reserved")
        return fail("BLOCKED_CLAIM_PASSAGE");
    const next=t.route[t.route.indexOf(name)+1];
    if (next && !Game.rooms[next]?.my && BetterMove.getAvoidRoomsMap()[next]) {
        const visible=Game.rooms[next], seen=flag.memory.claimPassages?.[next];
        if (visible) {
            const actual=passage(visible);
            (flag.memory.claimPassages ||= {})[next]={tick:Game.time,state:actual};
            if (actual!=="reserved") return fail("BLOCKED_CLAIM_PASSAGE");
        } else if (seen?.state!=="reserved" || Game.time-seen.tick>150) {
            if (!global.StationObserver?.requestRoom?.(next) || (t.wait=(t.wait||0)+1)>5)
                return fail("BLOCKED_CLAIM_PASSAGE");
            return;
        }
        if (!Memory.betterMoveAvoidRooms?.includes(next)) return fail("BLOCKED_CLAIM_PASSAGE");
        t.wait=0;
    }
    if (next && Game.rooms[next] && ["owned","armed"].includes(passage(Game.rooms[next])))
        return fail("BLOCKED_CLAIM_THREAT");
    if (atTarget && creep.pos.isNearTo(ctrl)) {
        if (t.scout) {
            delete flag.memory.claimRouteActive;
            const elapsed=CREEP_LIFE_TIME-creep.ticksToLive;
            flag.memory.claimSurvey={tick:Game.time,route:t.route,elapsed,x:ctrl.pos.x,y:ctrl.pos.y};
            pro.recordOperation(flag,"SURVEYED",{elapsed});
            return creep.suicide();
        }
        const code=creep.claimController(ctrl);
        if (code!==OK) return fail("BLOCKED_CLAIM_"+code);
        return;
    }
    if (creep.fatigue) return;
    const goal=atTarget?ctrl.pos:new RoomPosition(t.x,t.y,t.roomName);
    if (routeStep(creep,t,goal)) t.failures=0;
    else if ((t.failures=(t.failures||0)+1)>=3) return fail("BLOCKED_CLAIM_PATH");
}

function longClaim(flag,normal) {
    const dest=flag.pos.roomName;
    const pin=flag.memory.spawnRoom || flag.getRoomName?.();
    const pinned=pin && Game.rooms[pin]?.my ? Game.rooms[pin] : undefined;
    const source=pinned || normal;
    if (normal && !flag.memory.claimSurvey && !flag.memory.claimRouteActive && source
        && Game.map.getRoomLinearDistance(source.name,dest)<9) return false;
    if (flag.memory.claimRetry>Game.time) return true;
    const active=Game.creeps[flag.memory.claimRouteActive] || Object.values(Game.creeps).find(c=>c.memory.tasks?.some(t=>t.id===flag.name
        && (t.taskName==="claimRoute" || t.taskName==="claimRoom")));
    if (active) {
        pro.recordOperation(flag,active.memory.role==="claimer"?"CLAIMING":"SCOUTING",{name:active.name});
        return true;
    }
    if (flag.memory.claimRouteActive) {
        const lostClaim=!!flag.memory.claimSurvey;
        delete flag.memory.claimSurvey;
        delete flag.memory.claimRouteActive;
        flag.memory.claimRetry=Game.time+150;
        pro.recordOperation(flag,lostClaim?"CLAIMER_LOST":"SCOUT_LOST");
        return true;
    }
    const homes=(pinned?[pinned]:Object.values(Game.rooms)).filter(r=>r.my && r.spawn?.length
        && r.energyCapacityAvailable>=850 && Game.map.getRoomLinearDistance(r.name,dest)<=13)
        .sort((a,b)=>Game.map.getRoomLinearDistance(a.name,dest)-Game.map.getRoomLinearDistance(b.name,dest));
    let survey=flag.memory.claimSurvey;
    if (survey && (Game.time-survey.tick>1000 || survey.route.at(-1)!==dest || !homes.some(r=>r.name===survey.route[0]))) {
        delete flag.memory.claimSurvey;
        survey=undefined;
    }
    if (survey && survey.elapsed+15>=CREEP_CLAIM_LIFE_TIME) {
        pro.recordOperation(flag,"BLOCKED_CLAIM_DISTANCE",{elapsed:survey.elapsed});
        return true;
    }
    for (const home of homes) {
        if (survey && home.name!==survey.route[0]) continue;
        const {rooms,pending}=claimCorridor(flag,home);
        if (!rooms) continue;
        if (pending) {
            flag.memory.claimWatch=pending;
            pro.recordOperation(flag,"OBSERVING_PASSAGE",{room:pending});
            return true;
        }
        delete flag.memory.claimWatch;
        if (survey && rooms.join()!==survey.route.join()) {
            delete flag.memory.claimSurvey;
            survey=undefined;
        }
        if (Game.rooms[dest]?.controller?.reservation || Game.rooms[dest]?.controller?.owner) {
            pro.recordOperation(flag,"BLOCKED_CLAIM_OCCUPIED");
            return true;
        }
        const task={taskName:"claimRoute",id:flag.name,roomName:dest,route:rooms,scout:!survey,
            x:survey?.x??flag.pos.x,y:survey?.y??flag.pos.y};
        const body=survey?[MOVE,MOVE,MOVE,MOVE,MOVE,CLAIM]:[MOVE];
        const name=StationHive.trySpawn(home,home.name,body,survey?"claimer":"scouter",[task]);
        if (name) flag.memory.claimRouteActive=name;
        else flag.memory.claimRetry=Game.time+5;
        pro.recordOperation(flag,name?(survey?"CLAIMING":"SCOUTING"):"WAITING_FOR_SPAWN",{home:home.name,name});
        return true;
    }
    pro.recordOperation(flag,"BLOCKED_NO_SPAWN");
    flag.memory.claimRetry=Game.time+50;
    return true;
}

let pro = {
    longClaim, travelClaim, aidPlan,
    ensureClaimBlueprint(room, minBucket = global.isSaveCpu !== false && Game.shard?.name === "shard3" ? 9500 : 6000) {
        if (!room?.controller?.pos || !room.memory) return {state:"WAITING_FOR_VISION"};
        const memory = room.memory;
        const hasSpawnSlot = () => !!memory.structMap?.[STRUCTURE_SPAWN]?.length;
        if (hasSpawnSlot()) {
            delete memory.claimBlueprintFailure;
            return {ready:true};
        }
        let failure = memory.claimBlueprintFailure;
        const report = () => {
            if (room.my && global.Logger && failure.warnedReason !== failure.reason) {
                const message = {missing_room_data:"缺少控制器、矿物或能量源坐标",
                    no_valid_layout:"未找到可用布局", missing_spawn_slot:"蓝图没有有效的首个 Spawn 位置",
                    planner_exception:"规划器报错"}[failure.reason] || failure.reason;
                Logger.warning("ClaimBlueprint", room.name, "新占领房间的蓝图未生成：", message,
                    failure.error || "", "下次重试 tick", failure.retryAt);
                failure.warnedReason = failure.reason;
            }
            return {state:"PLANNER_FAILED", reason:failure.reason, error:failure.error, retryAt:failure.retryAt};
        };
        if (failure?.retryAt > Game.time) return report();
        if (!global.ManagerAutoPlanner || typeof ManagerAutoPlanner.computeRoom !== "function")
            return {state:"WAITING_FOR_PLANNER", reason:"planner_unavailable"};
        const bucket = Game.cpu?.bucket || 0;
        if (global.isSaveCpu !== false && bucket < minBucket) return {state:"WAITING_FOR_PLANNER_CPU", bucket};
        let result, error;
        try {
            result = ManagerAutoPlanner.computeRoom({room, pos:room.controller.pos});
        } catch (e) {
            error = String(e?.message || e).slice(0,120);
        }
        if (hasSpawnSlot()) {
            delete memory.claimBlueprintFailure;
            return {ready:true};
        }
        const reason = error ? "planner_exception" : result?.reason || "no_valid_layout";
        failure = memory.claimBlueprintFailure = {reason, error, tick:Game.time, retryAt:Game.time+250,
            warnedReason:failure?.warnedReason};
        return report();
    },
    recordOperation(flag, state, details) {
        Memory.claimOperations = Memory.claimOperations || {};
        let operation = Memory.claimOperations[flag.pos.roomName]
            = Memory.claimOperations[flag.pos.roomName] || {
                roomName: flag.pos.roomName,
                startedAt: Game.time,
                history: [],
            };
        let changed = operation.state != state;
        operation.state = state;
        operation.updatedAt = Game.time;
        operation.spawnRoom = flag.memory.spawnRoom;
        operation.observerRoom = flag.memory.observerRoom;
        operation.status = details || {};
        if (changed) {
            operation.history.push({tick: Game.time, state: state});
            if (operation.history.length > 40) operation.history.shift();
            if (global.Logger && state !== "PLANNER_FAILED") {
                if (state.indexOf("BLOCKED_") == 0) Logger.warning("Claim", flag.pos.roomName, state);
                else Logger.info("Claim", flag.pos.roomName, state);
            }
        }
        return changed;
    },
    mySpawns(room) {
        return room ? room.find(FIND_MY_SPAWNS) : [];
    },
    getSpawnRoom(flag) {
        let configuredRoom = flag.memory.spawnRoom && Game.rooms[flag.memory.spawnRoom];
        if (configuredRoom && configuredRoom.my && pro.mySpawns(configuredRoom).length) return configuredRoom;
        return StationHive.getClosestSpawnRoom(flag.pos.roomName, 7, 3, 15);
    },
    /**
     * 直接删掉本房里**别人的**结构：`Structure.destroy()`。
     *
     * 用户 2026-10-21：在自己房间里 `structure.destroy()` 可以直接删除别人的建筑，
     * **不用派 cleaner 爬过去拆**。实测（W26N58 的 Rutt 留下的 extension）返回 OK(0)，
     * 结构当场消失。成本 = 每结构一次 API 调用，没有爬、没有寻路、
     * 也不会浪费「带 CLAIM 的爬只有 600 tick」那种寿命。
     *
     * 保留规则仍由 `isClaimCleanupTarget` 决定（别人的 storage/terminal 按存量与 RCL 判断）。
     */
    destroyForeignStructures(room) {
        if (!room || !room.my) return 0;
        let n = 0;
        room.find(FIND_STRUCTURES).forEach(structure => {
            if (!isClaimCleanupTarget(room, structure)) return;
            if (structure.destroy() == OK) n++;
        });
        return n;
    },
    ensureConstructionSites(room) {
        if (!room || !room.my || !room.memory.structMap || !global.ManagerAutoPlanner) return {};
        // Build the first spawn before secondary sites so the bootstrap worker
        // cannot spend its lifetime on containers while the room is spawnless.
        let result = {spawnSite: false};
        if (!pro.mySpawns(room).length) {
            // 蓝图可能留了多个 spawn 槽位（RCL8 允许 3 个）。第一个槽位被占/被工地占了
            // 就试下一个 —— 只看 [0] 时，站点创建会静默失败，spawn 空房永远建不起来
            // （2026-11-27 shard2 W31N51 丢 spawn 后要重新援建，就是这条路）。
            let spawnPositions = Utils.decodePosArray(room.memory.structMap[STRUCTURE_SPAWN] || "");
            for (let i = 0; i < spawnPositions.length && !result.spawnSite; i++) {
                let spawnPosition = spawnPositions[i];
                if (!spawnPosition) continue;
                let position = new RoomPosition(spawnPosition.x, spawnPosition.y, room.name);
                let existingSite = position.lookFor(LOOK_CONSTRUCTION_SITES)
                    .some(site => site.my && site.structureType == STRUCTURE_SPAWN);
                let blockingStructure = position.lookFor(LOOK_STRUCTURES)
                    .some(structure => structure.structureType != STRUCTURE_ROAD
                        && structure.structureType != STRUCTURE_RAMPART);
                if (existingSite || blockingStructure) continue;
                result.createResult = position.createConstructionSite(STRUCTURE_SPAWN);
                result.spawnSite = result.createResult == OK;
                result.spawnPosition = {x:spawnPosition.x, y:spawnPosition.y};
            }
        }
        if (!pro.mySpawns(room).length) return result;
        [STRUCTURE_EXTENSION, STRUCTURE_CONTAINER].forEach(structureType =>
            ManagerAutoPlanner.tryCreateStructs(room, room.memory.structMap, structureType));
        return result;
    },
    exec () {
        if(!ManagerFlags.hasPrefix("claim"))return;
        ManagerFlags.getFlagsByPrefix("claim").forEach(flag=>{
            let targetRoom = Game.rooms[flag.pos.roomName];
            // 观测可见性记账已从 Memory.rooms[*].stationObserver 迁到
            // Memory.observerWatch（p = priorityVisibleTick）。
            let watch = Memory.observerWatch && Memory.observerWatch[flag.pos.roomName];
            let priorityVisionTick = targetRoom && watch
                && watch.p == Game.time;
            const passageVision=flag.memory.claimWatch && Game.rooms[flag.memory.claimWatch];
            if (passageVision) {
                (flag.memory.claimPassages ||= {})[passageVision.name]={tick:Game.time,state:passage(passageVision)};
                delete flag.memory.claimWatch;
            }
            if (global.taskDispatchThrottle !== false && Game.time % 3 != 0 && !priorityVisionTick && !passageVision) return;
            if (!targetRoom && global.StationObserver && isCpuFeatureEnabled("observer")) {
                flag.memory.observerRoom = StationObserver.requestRoom(flag.pos.roomName, flag.memory.observerRoom)
                    || flag.memory.observerRoom;
            }
            let ownedSpawns = pro.mySpawns(targetRoom);
            const planner = targetRoom?.my && !ownedSpawns.length
                && !targetRoom.memory.structMap?.[STRUCTURE_SPAWN]?.length
                ? pro.ensureClaimBlueprint(targetRoom) : undefined;
            let constructionStatus = targetRoom && targetRoom.my && (!planner || planner.ready)
                ? pro.ensureConstructionSites(targetRoom) : {};
            // 残留结构必须先拆干净才能立工地（用户 2026-10-21）：
            // 别人的 spawn / extension 会占住位置，`createConstructionSite` 直接失败。
            // 原来 COMPLETE 只看「有自己的 spawn 了」就删旗 ⇒ 房间里的 tower/extension
            // 再也没人管（实测 W26N58：Rutt 的塔和 2 个 extension 一直留着）。
            let cleanupTargets = targetRoom && targetRoom.my
                ? targetRoom.find(FIND_STRUCTURES)
                    .filter(structure => isClaimCleanupTarget(targetRoom, structure)).length
                : 0;
            if (targetRoom && targetRoom.my && ownedSpawns.length && !cleanupTargets) {
                pro.recordOperation(flag, "COMPLETE", {
                    level: targetRoom.controller.level,
                    mySpawns: ownedSpawns.length,
                    constructionSites: targetRoom.find(FIND_MY_CONSTRUCTION_SITES).length,
                });
                flag.remove();
                return;
            }
            if (targetRoom && targetRoom.my) {
                // 别人的结构**直接 destroy**（用户 2026-10-21），不派 cleaner 爬过去拆。
                // 实测 destroy() 在本房内对别人的结构返回 OK；一次调用即删，零 CPU、零寿命浪费。
                let destroyed = pro.destroyForeignStructures(targetRoom);
                pro.recordOperation(flag, planner?.state || (cleanupTargets ? "CLEANING" : "BUILDING_SPAWN"), {
                    ...planner,
                    level: targetRoom.controller.level,
                    cleanupTargets: cleanupTargets,
                    destroyed: destroyed,
                    constructionSites: targetRoom.find(FIND_MY_CONSTRUCTION_SITES).length,
                    spawnSite: constructionStatus.spawnSite,
                    createResult: constructionStatus.createResult,
                });
                return;
            }
            const donor=flag.memory.claimRouteActive || flag.memory.claimSurvey || flag.memory.claimRetry>Game.time
                ? undefined : pro.getSpawnRoom(flag);
            if (longClaim(flag,donor)) return;
            if (targetRoom && (!Memory.rooms[flag.pos.roomName]
                || !Memory.rooms[flag.pos.roomName][StationSources.stationName])) {
                ManagerRooms.refreshRoom(targetRoom);
            }
            if(!Memory.rooms[flag.pos.roomName]||!Memory.rooms[flag.pos.roomName][StationSources.stationName]){
                let spawnRoom = donor;
                if(!spawnRoom){
                    pro.recordOperation(flag, "BLOCKED_NO_SPAWN");
                    return;
                }
                if(Game.rooms[flag.getRoomName()]&&Game.rooms[flag.getRoomName()].my)spawnRoom=Game.rooms[flag.getRoomName()]
                let scouter = spawnRoom.creeps("scouter",false).filter(e=>{
                    let task=e.headTask();
                    return task&&task.roomName == flag.pos.roomName;
                }).head();
                if(!scouter){
                    let tasks = [UtilsTask.taskOutView(flag.id,flag.pos.roomName,undefined,undefined,"scouterToRoom")]
                    StationHive.trySpawn(spawnRoom,spawnRoom.name,[MOVE],"scouter",tasks)
                }
                pro.recordOperation(flag, flag.memory.observerRoom ? "OBSERVING" : "SCOUTING", {
                    scouter: !!scouter,
                });
            }else {
                if(!Memory.rooms[flag.pos.roomName].structMap?.[STRUCTURE_SPAWN]?.length && flag.room){
                    const planned = pro.ensureClaimBlueprint(flag.room);
                    pro.recordOperation(flag, planned.state || "PLANNING", planned);
                }else {
                    let spawnRoom = donor;
                    if(!spawnRoom){
                        pro.recordOperation(flag, "BLOCKED_NO_SPAWN");
                        return;
                    }
                    if(Game.rooms[flag.getRoomName()]&&Game.rooms[flag.getRoomName()].my)spawnRoom=Game.rooms[flag.getRoomName()]
                    // let controller = Memory.rooms[flag.pos.roomName][StationUpgrade.stationName][STRUCTURE_CONTROLLER]
                    // 已出发的 claimer 不在出兵房里，spawnRoom.creeps 看不到 —— 旧逻辑
                    // 会在它离开后继续尝试孵化，空出兵房时成串重复派（E41S19 2026-12-06）。
                    // 按任务 id 全局找一次即可。
                    let claimer = Object.values(Game.creeps).find(e => {
                        let task = e.headTask && e.headTask();
                        return task && task.taskName === "claimRoom" && task.id == flag.name;
                    });
                    if(!claimer){
                        let task = [UtilsTask.taskFlag(flag,"claimRoom")]
                        StationHive.trySpawn(spawnRoom,spawnRoom.name,[CLAIM,MOVE,MOVE],"claimer",task)
                    }
                    pro.recordOperation(flag, "CLAIMING", {
                        visible: !!targetRoom,
                        claimer: !!claimer,
                        hostileStructures: targetRoom ? targetRoom.find(FIND_HOSTILE_STRUCTURES).length : undefined,
                    });
                }

            }
        });
    }
}


pro.isClaimCleanupTarget = isClaimCleanupTarget;
global.StrategyClaim=pro;
global.claimLog = function (roomName) {
    let operation = Memory.claimOperations && Memory.claimOperations[roomName];
    if (!operation) {
        Logger.warning("Claim", roomName, "no saved operation log");
        return;
    }
    Logger.log("Claim", JSON.stringify(operation, null, 2));
    return operation;
};
global.claimLog.help = 'claimLog("E53S21") — show the saved claim state and bounded history';
