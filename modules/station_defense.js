


Creep.prototype.repairWall = function () {

    if (this.store[RESOURCE_ENERGY] == 0) {
        return this.popTask()
    }
    let task = this.lastTask && this.lastTask();
    if (task && task.taskName === "repairWall"
        && pro.repairWallClaim && !pro.repairWallClaim(this, task)) {
        // 同一面墙已有别人在修，且没有第二面可去：在 storage 附近等，
        // 不要继续往同一格挤（用户 2026-11-30：worker 互相堵路）。
        let home = this.room && (this.room.storage || this.room.controller);
        if (home) this.moveTo(home, {range: 1, reusePath: 10});
        return;
    }
    let obj = this.lastTaskObj();
    let code = this.repair(obj);
    if (!obj || obj.hits >= obj.hitsMax) {
        return this.popTask();
    }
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


/**
 * 特殊防守房（用户 2026-11-30）：
 *   shard2/W31N51 被 T3 强化小队攻击过，重点补墙：
 *   · RCL6 起 rampart 维护目标至少 29M（该房 RCL6 rampart hitsMax=30M）；
 *   · 修墙能量闸放宽到 5 万（现场 storage 8.6 万，默认 10 万会一只都不派）；
 *   · 修墙编制 4 只（默认最多 2），墙低于目标 60% 时直接拉满；
 *   · RCL6 就开始给关键建筑上 rampart（默认要 RCL7），多一层保护。
 */
const SPECIAL_DEFENSE = {
    shard2: {
        W31N51: {
            minWallHits: 29000000,
            // 用户 2026-12-01：持续被打，修墙提速。storage 会随修复消耗下降，
            // 不能再用 5 万当硬闸；同时允许 worker boost。
            // 用户 2026-11-30（后续）：6 只 worker 会互相堵路，回落编制到 4，
            // 并让修墙目标按 worker 分配，不集中到同一面 rampart。
            repairEnergyFloor: 30000,
            repairWorkerLimit: 4,
            workerCap: 4,
            repairWorkerBoost: true,
            // rampart/核心区：北侧 y=31 一排 rampart、东侧 (45,28)，
            // 存储/终端/塔/控制器都在矩形内。入侵时 worker/carrier 等
            // 不离开这个区域，worker 只修区内 rampart。
            safeZone: {minX: 31, maxX: 45, minY: 28, maxY: 39},
        },
    },
};
function specialDefense(room) {
    return room && SPECIAL_DEFENSE[Game.shard.name] && SPECIAL_DEFENSE[Game.shard.name][room.name];
}

let pro = {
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
        return (cfg && cfg.workerCap) || 0;
    },
    /** 本 tick 房间内是否有带武装的敌对爬（safe zone / 暂停民用补员用）。 */
    armedHostiles(room) {
        if (!room) return [];
        if (room._stationArmedHostiles && room._stationArmedHostiles.tick === Game.time)
            return room._stationArmedHostiles.list;
        let hostiles = room.getHostileCreeps ? room.getHostileCreeps() : room.find(FIND_HOSTILE_CREEPS);
        let list = (hostiles || []).filter(c => c && (
            c.getActiveBodyparts(ATTACK) > 0 || c.getActiveBodyparts(RANGED_ATTACK) > 0));
        room._stationArmedHostiles = {tick: Game.time, list};
        return list;
    },
    inSafeZone(room, pos) {
        let cfg = specialDefense(room), zone = cfg && cfg.safeZone;
        if (!zone || !pos) return false;
        return pos.x >= zone.minX && pos.x <= zone.maxX
            && pos.y >= zone.minY && pos.y <= zone.maxY;
    },
    /**
     * 特殊房被武装敌人入侵时：
     *   · worker/carrier/upgrader/keeper 不离开 safeZone；
     *   · worker 优先修 zone 内受损 rampart；
     *   · 目标在 zone 外时留在 storage 附近，不出去送。
     * 返回 true 表示本 tick 已接管动作，不再执行原任务（任务链保留，敌情解除后恢复）。
     */
    safeZoneTick(creep) {
        if (!creep || !creep.room || creep.spawning) return false;
        let room = creep.room;
        let cfg = specialDefense(room);
        if (!cfg || !cfg.safeZone || !room.my) return false;
        let role = creep.memory && creep.memory.role;
        if (!["worker", "carrier", "upgrader", "harvester",
            "harvestEnergyKeeper", "harvestMineralKeeper", "harvestMineralOuterKeeper"].includes(role)) return false;
        if (!pro.armedHostiles(room).length) return false;
        let inside = pos => pro.inSafeZone(room, pos);
        let anchor = room.storage ? room.storage.pos
            : new RoomPosition(Math.round((cfg.safeZone.minX + cfg.safeZone.maxX) / 2),
                Math.round((cfg.safeZone.minY + cfg.safeZone.maxY) / 2), room.name);
        if (!inside(creep.pos)) {
            creep.moveTo(anchor, {range: 1, reusePath: 10});
            return true;
        }
        if (role === "worker") {
            // 修墙工空仓时先回核心 storage 取能，避免站在 rampart 边空转。
            if (creep.store && !(creep.store[RESOURCE_ENERGY] > 0)
                && room.storage && room.storage.store[RESOURCE_ENERGY] > 0) {
                if (creep.pos.isNearTo(room.storage.pos)) creep.withdraw(room.storage, RESOURCE_ENERGY);
                else creep.moveTo(room.storage, {range: 1, reusePath: 10});
                return true;
            }
            let ramparts = room.find(FIND_MY_STRUCTURES, {filter: s =>
                s.structureType === STRUCTURE_RAMPART && s.hits < s.hitsMax && inside(s.pos)})
                .sort((a, b) => a.hits - b.hits);
            if (ramparts.length) {
                // 按 worker 名字序分配不同 rampart。旧逻辑每只都选
                // hits 最低的那面，6 只修墙工会挤在同一格互相堵路；
                // 多出来的 worker 在核心区等待，不参与同一面墙。
                let mates = typeof room.creeps === "function"
                    ? room.creeps("worker", false).map(c => c.name).sort() : [];
                let slot = Math.max(0, mates.indexOf(creep.name));
                if (slot >= ramparts.length) {
                    creep.moveTo(anchor, {range: 1, reusePath: 10});
                    return true;
                }
                let rampart = ramparts[slot];
                creep.memory.repairWallTarget = rampart.id;
                if (creep.pos.getRangeTo(rampart.pos) <= 3) creep.repair(rampart);
                else creep.moveTo(rampart, {range: 3, reusePath: 10});
                return true;
            }
        }
        let task = creep.lastTask && creep.lastTask();
        let obj = creep.lastTaskObj && creep.lastTaskObj();
        if (obj && obj.pos && !inside(obj.pos)) {
            creep.moveTo(anchor, {range: 1, reusePath: 10});
            return true;
        }
        if (task && task.roomName && task.roomName !== room.name) {
            creep.moveTo(anchor, {range: 1, reusePath: 10});
            return true;
        }
        return false;
    },
    /** 特殊房被武装敌人入侵时暂停 energykeeper / upgrader 等民用补员。 */
    civilianSpawnPaused(room) {
        return !!(specialDefense(room) && pro.armedHostiles(room).length);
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
        let wall = pro.needRepairWallMap[room.name]
            && Game.getObjectById(pro.needRepairWallMap[room.name].head());
        let target = pro.wallHitsTarget(room);
        let special = specialDefense(room);
        if (special) {
            if (!wall || !target) return 1;
            // 特殊防守房：缺口大时拉满修墙编制（默认 1~2 只）。
            return wall.hits < target * 0.6 ? (special.repairWorkerLimit || 2) : 1;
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
    needBuildWall(room) {
        if (!pro.repairWallAffordable(room)) return false;
        if (!pro.needRepairWallMap[room.name]) return false;
        let wall = Game.getObjectById(pro.needRepairWallMap[room.name].head());
        let target = pro.wallHitsTarget(room);
        return wall && wall.hits < target*0.999
            || (isSaveCpu && Game.cpu.bucket > 8000 && room.level == 8 && wall && wall.hits < pro.HitsCPUSave);
    },
    needBuildWallWorkerFree(room) {
        // 动作侧：**没有能量闸**（见上方 2026-11-07 说明）——阈值管生产不管动作
        if (!pro.needRepairWallMap[room.name]) return false;
        let wall = Game.getObjectById(pro.needRepairWallMap[room.name].head());
        return wall && wall.hits < pro.wallHitsTarget(room);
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
        let objDist = obj.pos.getRangeTo(base.pos);
        // 已经比墙更靠近主房：就在这一侧修，不再为「换边」乱走。
        if (creep.pos.getRangeTo(base.pos) < objDist) return null;
        let key = obj.id || (obj.pos.roomName + ":" + obj.pos.x + ":" + obj.pos.y);
        let cached = creep.memory && creep.memory.repairWallStand;
        if (cached && cached.key === key) {
            return new RoomPosition(cached.x, cached.y, obj.pos.roomName);
        }
        let best, bestScore = Infinity;
        for (let dx = -3; dx <= 3; dx++) {
            for (let dy = -3; dy <= 3; dy++) {
                if ((!dx && !dy) || Math.max(Math.abs(dx), Math.abs(dy)) > 3) continue;
                let x = obj.pos.x + dx, y = obj.pos.y + dy;
                if (x < 1 || x > 48 || y < 1 || y > 48) continue;
                let pos = new RoomPosition(x, y, obj.pos.roomName);
                if (pos.getRangeTo(base.pos) >= objDist) continue;
                if (typeof pos.walkable == "function" && !pos.walkable()) continue;
                let score = pos.getRangeTo(base.pos) * 10 + creep.pos.getRangeTo(pos);
                if (score < bestScore) {
                    bestScore = score;
                    best = pos;
                }
            }
        }
        if (!best) return null;
        if (creep.memory) creep.memory.repairWallStand = {key: key, x: best.x, y: best.y};
        return best;
    },
    /**
     * 给一只 worker 分配一面**未被其他工人占用**的 rampart。
     *
     * 旧实现每次从共享 map 头部 shift；map 每 tick 重建，不同 tick 来领活的
     * worker 会反复拿到同一面最低血墙，最终一堆人挤在同一格。现在优先用
     * worker 自己记住的目标，其次按 map 顺序找没被别人占用的目标；都占满
     * 就不派修墙任务，让多余 worker 去做别的事（用户 2026-11-30：不要集中
     * 修一面墙、互相堵路）。
     */
    /**
     * 已有 repairWall 任务的目标去重：同墙多工只留名字序最靠前的一只，
     * 其余改到没人占用的受损 rampart；没有第二面可去就返回 false 让其等待。
     * 这是对旧任务（部署前已经生成）的在线纠偏，不依赖重新派工。
     */
    repairWallClaim(creep, task) {
        if (!creep || !task || !task.id || !creep.room) return true;
        let target = Game.getObjectById(task.id);
        if (!target || target.structureType !== STRUCTURE_RAMPART) return true;
        let room = creep.room;
        let workers = typeof room.creeps === "function" ? room.creeps("worker", false) : [];
        let same = workers.filter(c => c && c !== creep && c.memory
            && (c.memory.tasks || []).some(t => t.taskName === "repairWall" && t.id === target.id));
        if (!same.length) {
            if (creep.memory) creep.memory.repairWallTarget = target.id;
            return true;
        }
        let first = [creep.name].concat(same.map(c => c.name)).sort()[0];
        if (first === creep.name) {
            if (creep.memory) creep.memory.repairWallTarget = target.id;
            return true;
        }
        let used = new Set();
        for (let c of workers) {
            if (!c || c === creep || !c.memory) continue;
            for (let t of c.memory.tasks || []) {
                if (t.taskName === "repairWall") used.add(t.id);
            }
        }
        let candidate = (pro.needRepairWallMap[room.name] || [])
            .map(id => Game.getObjectById(id))
            .find(w => w && w.id !== target.id && w.hits < pro.wallHitsTarget(room) && !used.has(w.id));
        if (!candidate) return false;
        task.id = candidate.id;
        task.x = candidate.pos.x;
        task.y = candidate.pos.y;
        if (creep.memory) {
            creep.memory.repairWallTarget = candidate.id;
            delete creep.memory.repairWallStand;
        }
        return true;
    },
    generatorRepairTask(room, creep) {
        let map = pro.needRepairWallMap[room.name];
        if (!map || !map.length) return [];
        let target = pro.wallHitsTarget(room);
        let candidates = map.map(Game.getObjectById).filter(w => w && w.hits < target);
        if (!candidates.length) return [];
        let mates = typeof room.creeps === "function" ? room.creeps("worker", false) : [];
        let used = new Set();
        for (let mate of mates) {
            if (!mate || mate === creep || !mate.memory) continue;
            if (mate.memory.repairWallTarget) used.add(mate.memory.repairWallTarget);
        }
        let current = creep && creep.memory && creep.memory.repairWallTarget;
        let wall = current && candidates.find(w => w.id === current && !used.has(w.id));
        if (!wall) wall = candidates.find(w => !used.has(w.id));
        if (!wall) return [];
        if (creep && creep.memory) creep.memory.repairWallTarget = wall.id;
        return [UtilsTask.task(wall, "repairWall", "registerUsed")];
    },
    needRepairWallMap: {},
    update(room) {
        let needRepairs = [];

        if (!room.memory.structMap) return;
        if (!room.storage) return;

        let created = false
        let hasConSite = room.find(FIND_CONSTRUCTION_SITES).length
        if (!room.storage || !room.storage.my) return; // 4 级前什么都不做，防不住的
        // 5 级不生成 rampart/wall（也不维护旧 rampart），6 级开始再建墙
        if (room.level < 6) {
            delete pro.needRepairWallMap[room.name];
            return;
        }

        function createWallOrRampart(pos, structType) {
            let needRepair = pos.lookFor(LOOK_STRUCTURES).filter(e => e.structureType == structType).head();
            if (!needRepair && !hasConSite && !created) {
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
        // 8级后开始给东西上镀金
        let rampartCover = [STRUCTURE_SPAWN, STRUCTURE_TERMINAL, STRUCTURE_STORAGE, STRUCTURE_TOWER, STRUCTURE_POWER_SPAWN, STRUCTURE_FACTORY, STRUCTURE_NUKER, STRUCTURE_LAB]
        let coverMap = {}
        for (let i = 0; i < rampartCover.length; i++) { coverMap[rampartCover[i]] = i + 1; }
        if (room.level >= 7) {
            // 与 Tower.update 共享同一份每 tick 结构扫描缓存（getStructures）。
            needRepairs.push(...room.getStructures().filter(e => coverMap[e.structureType])
                .sort((a, b) => coverMap[a.structureType] - coverMap[b.structureType])
                .map(e => createWallOrRampart(e.pos, STRUCTURE_RAMPART)))
        }

        let nukes = room.find(FIND_NUKES);
        // let nukes = room.spawn.concat([room.storage]);
        needRepairs = needRepairs.flat().filter(e => e);
        let nukeHitsMap = {}
        if (nukes.length) {
            needRepairs.forEach((e) => nukes.forEach(n => {
                if (e.hits != e.hitsMax) {
                    if (e.pos.isEqualTo(n)) nukeHitsMap[e.id] = (nukeHitsMap[e.id] || 0) + 10000000
                    else if (e.pos.inRangeTo(n, 3)) nukeHitsMap[e.id] = (nukeHitsMap[e.id] || 0) + 5000000
                }
            }))
        }

        // log(nukeHitsMap)
        // log(needRepairs.sort((a, b) => a.hits-(nukeHitsMap[a.id]||0) - b.hits+(nukeHitsMap[b.id]||0)).map(e=>e.id+" "+(e.hits-(nukeHitsMap[e.id]||0))+" "+nukeHitsMap[e.id]));
        pro.needRepairWallMap[room.name] = needRepairs
            .sort((a, b) => a.hits - (nukeHitsMap[a.id] || 0) - b.hits + (nukeHitsMap[b.id] || 0))
            .map(e => e.id);
            
    },
    checkSafeMode(room, hostiles) {
        // HelperError.catchError(()=>StationDefense.checkSafeMode(room))
        // 援建中的低级跨 shard 房不自动开 safe mode：invader 不拆建筑，远程援建房
        // 被 NPC 打也不值得消耗 safe mode（用户政策：低 RCL 只援建、少反应）。
        if (Memory.crossShardBuilds && Memory.crossShardBuilds[room.name]) return;
        hostiles = hostiles || room.getHostileCreeps();
        let dangerous = false;
        for(let hostile of hostiles){
            let owner = hostile.owner && hostile.owner.username;
            // NPC（Invader / Source Keeper）不拆建筑，永不触发 safe mode。
            if(owner == "Invader" || owner == "Source Keeper")continue;
            let boostedHeal = 0;
            for(let part of hostile.body){
                if(part.type == HEAL && part.boost && ++boostedHeal >= 5){
                    dangerous = true;
                    break;
                }
            }
            if(dangerous)break;
        }
        if (!dangerous) return;
        // room.controller.pos.createFlag("raL1_W19N21_crossShard_114514")
        let MyRuinCnt = room.find(FIND_RUINS, {
            filter: e => e.structure.owner && e.structure.owner.username == room.controller.owner.username
                && e.structure.structureType != STRUCTURE_ROAD
                && e.structure.structureType != STRUCTURE_CONTAINER
                && e.structure.structureType != STRUCTURE_RAMPART
                && e.structure.structureType != STRUCTURE_EXTRACTOR
                && e.structure.structureType != STRUCTURE_LINK
        }).length
        if (!MyRuinCnt) return;
        room.controller.activateSafeMode()
    }
};



global.StationDefense = pro;
