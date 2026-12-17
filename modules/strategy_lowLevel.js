/**
 * 在没有 storage使用的策略
 */


const DOWNGRADE_PROTECTION_TICKS = 5000;

function isTaskDispatchThrottled() {
    return typeof taskDispatchThrottle == "undefined" ? true : !!taskDispatchThrottle;
}

function rebuildingColony(room) {
    return (room?.controller?.level ?? room?.level) >= 6 && !room.storage?.my;
}

Creep.prototype.lowLevelDefense = function () {
    const home = Game.rooms?.[this.memory.roomName];
    if (rebuildingColony(home)) {
        const adjacent = this.pos.findInRange(FIND_HOSTILE_CREEPS, 1)[0];
        if (adjacent) this.attack(adjacent);
        this.memory.dontPullMe = false;
        const anchor = home.spawn?.[0] || home.controller;
        if (anchor && !adjacent && !this.pos.inRangeTo(anchor, 2))
            this.moveTo(anchor, {range:2, maxRooms:this.room.name === this.memory.roomName ? 1 : 2});
        return;
    }
    let em = this.pos.findClosestByPath(FIND_HOSTILE_CREEPS);
    if (em) {
        this.attack(em)
        this.moveTo(em)
        return;
    }
    this.memory.dontPullMe = false;
}

let pro = {
    pickTasksMap: {},
    tryCreateCons(pos, struct) {
        let head = pos.lookFor(LOOK_STRUCTURES).filter(e => e.structureType == struct).head()
        if (!head) pos.createConstructionSite(struct)
    },
    trySpawnLowLevelDefense(room) {
        // Losing storage at RCL7 selected the beginner defense. A 300-energy
        // hive could only send 3 MOVE + 1 ATTACK against a fully boosted pair.
        if (rebuildingColony(room)) return;
        let totalEnergy = room.getEnergyCapacityAvailable(room);
        let attackNeed = BODYPART_COST[ATTACK] + 3 * BODYPART_COST[MOVE]
        let cnt = Math.floor(totalEnergy / attackNeed)
        let body = ManagerCreeps.calcBodyPart({ [MOVE]: cnt * 3, [ATTACK]: cnt })
        StationHive.trySpawn(room, room.name, body, "lowLevelDefense", [UtilsTask.taskData("lowLevelDefense")])
    },
    pickTasks(room, freeCarries, onlyEnergy = false) {
        if (!freeCarries.length && !isTaskDispatchThrottled()) return;
        // 捡起任务 9tick更新一次，比较耗时 缓存起来
        let pickTasks = pro.pickTasksMap[room.name] || []
        if (!isTaskDispatchThrottled() || (Game.time + room.hashCode()) % 9 == 0) {
            pickTasks = StationCarry.generatorPickTask(room, onlyEnergy).concat(StationMineral.generatorCarryMineralTask(room))
        }
        if (freeCarries.length && pickTasks.length) { freeCarries.pop().addTask(pickTasks.shift()); }
        pro.pickTasksMap[room.name] = pickTasks;
    },
    directHarvestSources(room) {
        const stations = room.memory[StationSources.stationName];
        if (!stations) return [];
        return (room.source || []).filter(source => {
            const data = stations[source.id];
            if (!data) return false;
            const ids = data.creeps || [];
            if (room.storage) return ids.length === 0;
            const container = data.container && Game.getObjectById(data.container);
            const ready = container && container.pos.isNearTo(source.pos) && ids.some(id => {
                const keeper = Game.getObjectById(id);
                return keeper && !keeper.spawning && keeper.pos.isEqualTo(container.pos);
            });
            return !ready;
        });
    },
    rebuildStaff(room) {
        const blocked=Memory.crossShardGarrisons?.[room.name]?.aidBlockedRooms?.length;
        const target=blocked && room.getEnergyCapacityAvailable()<800 ? 6 : 3;
        const count=room.creeps("worker",false).filter(c=>c.spawning || (c.ticksToLive??1500)>75).length;
        if (count>=target) return false;
        if (room.spawn.some(s=>!s.spawning) && !room.find(FIND_HOSTILE_CREEPS)
            .some(c=>c.getActiveBodyparts(ATTACK)||c.getActiveBodyparts(RANGED_ATTACK))) {
            const budget=room.currentEnergyAvailable??room.getEnergyAvailable();
            const body=StationWork.getLowLevelWorkerBodyConfig(room);
            // With one worker left, don't wait for full extensions while
            // a complete WORK/CARRY/MOVE/MOVE group is already affordable.
            if (count<=1 && body.length>4 && Utils.getBodyEnergyNeed(body)>budget) {
                const groupCost=Utils.getBodyEnergyNeed(body.slice(0,4));
                body.length=Math.max(0,Math.floor(budget/groupCost))*4;
            }
            if (body.length && Utils.getBodyEnergyNeed(body)<=budget)
                StationHive.trySpawn(room,room.name,body,"worker",[]);
        }
        return true;
    },
    assignDirectHarvest(room, sources, workers) {
        if (rebuildingColony(room) && Memory.crossShardBuilds?.[room.name]) {
            const orders=workers.map(c=>c.headTask?.()).filter(t=>t?.taskName==="harvestEnergy");
            const mines=sources.filter(s=>s.energy>0).map(s=>({s,limit:s.pos.walkableAroundCnt(),
                n:orders.filter(t=>t.id===s.id).length}));
            for (const c of workers) {
                if (!c.isFree() || !c.storeEmpty()) continue;
                if (room.terminal?.my && room.terminal.store[RESOURCE_ENERGY]>=100) {
                    c.addTask(UtilsTask.task(room.terminal,"carryRes",undefined,{resType:RESOURCE_ENERGY}));
                    continue;
                }
                const score=m=>m.n*20+c.pos.getRangeTo(m.s);
                const best=mines.filter(m=>m.n<m.limit).sort((a,b)=>score(a)-score(b))[0];
                if (!best) continue;
                best.n++;
                c.addTask(StationSources.generatorReleaseAbleHarTask(room.memory[StationSources.stationName][best.s.id]));
            }
            return;
        }
        if (!sources.length) return;
        const assigned = new Set();
        const available = [];
        for (const worker of workers) {
            const task = worker.headTask();
            if (task && task.taskName === "harvestEnergy") assigned.add(task.id);
            if (worker.isFree() && worker.storeEmpty()) available.push(worker);
        }
        for (const source of sources) {
            if (!available.length) break;
            if (!source.energy || assigned.has(source.id)) continue;
            available.shift().addTask(StationSources.generatorReleaseAbleHarTask(room.memory[StationSources.stationName][source.id]));
        }
    },
    /**
     * 无 storage 的低级房：空手 worker 的**低门槛**取能流（0.78.322）。
     *
     * 为什么必须单独一条：本房 carry 门槛是 300（`carryMin`，为 2000 容量容器 +
     * 满装 carrier 定的），而 RCL4 的 worker 只有 250 容量、一趟取 100~200 就能
     * 开工。两条流共用 300 门槛时，carrier 每个 pass 会把 ≥300 的单子认领干净，
     * worker 永远排不上；而空手 worker 就算拿到 `buildConst` 也会被它自己的
     * `storeEmpty()` 当场弹掉（`buildConst` 只允许载货 worker 施工）。
     *
     * 实测 E47S29（shard2 / RCL4 / 无 storage）：4 个工地 10 分钟 0 进度
     * （其中一个 extension 恒 0/3000）、hive 1150/1150 顶格、塔 950/1000、
     * 3 只 worker 全程空手无任务，而两个源容器在 192~384 之间来回 —— 能量明明
     * 有，就是没有一条流能流到 worker 手里。
     *
     * 只在本房「没有 storage 且有工地」时启用（有 storage 的房走现成的
     * storage→工地链，不要在这里抢）；本 pass 已经派给 carrier 的容器要排除，
     * 否则两边奔同一个容器、后到的白跑一趟。
     */
    lowThresholdWorkerPickup(room, minEnergy = 100) {
        if (room.storage) return [];
        if (!room.constructionSite || !room.constructionSite.length) return [];
        const claimed = {};
        (room.creeps("carrier") || []).forEach(creep => {
            (creep.memory.tasks || []).forEach(task => {
                if (task && task.id) claimed[task.id] = 1;
            });
        });
        return StationSources.generatorCarryEnergyTask(room, minEnergy)
            .filter(list => list && list.length && !claimed[list[0].id]);
    },
    needsDowngradeProtection(room) {
        const controller = room.controller;
        return !!(room.spawn.length && controller && !controller.upgradeBlocked
            && controller.ticksToDowngrade <= DOWNGRADE_PROTECTION_TICKS);
    },
    needsRcl1RoadBypass(room) {
        // Roads keep refilling the queue from the blueprint. Once essential
        // construction is done, one worker can unlock RCL2 in parallel.
        return !!(room.my && room.level === 1 && room.spawn.length && room.controller
            && !room.controller.upgradeBlocked && room.constructionSite?.length
            && room.constructionSite.every(site => site.structureType === STRUCTURE_ROAD)
            && !StationHive.HiveNeedToFill(room));
    },
    /**
     * 房内一只爬都没有、但**本房 spawn 有能量**时自孵一只（2026-11-26 E58S26）。
     *
     * 新房（认领流程 COMPLETE 之后）的第一个工人是出兵房派来的，援建爬要走过
     * 4~9 个房间、路上几百 tick。而 `room.creeps(role)` 是按 `memory.roomName`
     * 编队的 ⇒ 还在路上的爬已经被算成「在职」，于是：
     *   · `workerManager` 的 `worker + carrier == 0` 自救分支不触发；
     *   · 低级房分支的 `hasWorker` 同理（`strategy_lowLevel` 的应急 worker）；
     *   · 采集任务派给路上的爬（它们得先走到），本房 0 收入、控制器一路衰减。
     * 同一时间本房 spawn 顶着 300/300 的能量空转 —— spawn 的能量**只有本房能用**
     * （能量搬不动，只能靠爬），这段产能是纯浪费。
     *
     * 触发条件全部取「本房真的没人」的极端值：
     *   · 房内 0 只己方爬；编制里在路上的不算「有人」，但只要有一只已经在相邻
     *     1 房内就继续等它（避免双份孵化）；
     *   · spawn 没在孵、本 tick 预算 ≥ 200（最小 [WORK,CARRY,MOVE]）；
     *   · 只救 RCL<4 的小房（大房由 `trySpawnExtinctionRescue` / `workerManager` 管）；
     *   · 援建房（`Memory.crossShardBuilds`）跳过 —— 用户政策：援建房不本产爬。
     */
    trySpawnLocalBootstrap(room) {
        if (!room || !room.my || !room.spawn || !room.spawn.length) return;
        if ((room.level || 0) >= 4) return;
        if (Memory.crossShardBuilds && Memory.crossShardBuilds[room.name]) return;
        if (room.find(FIND_MY_CREEPS).length) return;
        if (room.spawn.some(spawn => spawn.spawning)) return;
        let budget = global.StrategyHighLevel
            ? StrategyHighLevel.spawnTickBudget(room) : room.energyAvailable;
        if (budget < 200) return;
        // 援建爬已经在隔壁：再等它一程，不要双份。
        let nearby = room.creeps("worker", false).concat(room.creeps("carrier", false))
            .some(creep => Game.map.getRoomLinearDistance(creep.pos.roomName, room.name) <= 1);
        if (nearby) return;
        // 同 tick 前面的 keeper/救援尝试可能置真了这个粘滞标记。
        room.spawnFailure = false;
        StationHive.trySpawn(room, room.name,
            StationWork.getMiddleLevelWorkerBodyConfig(room, budget), "worker", []);
    },
    assignDowngradeProtection(room, workers, urgent = pro.needsDowngradeProtection(room)) {
        if (!urgent) return;
        // 优先升级只保留一只有能量的 worker；优先空闲者，必要时中断施工。
        if (workers.some(worker => {
            const task = worker.lastTask();
            return task && task.taskName === "upgrade" && task.id === room.controller.id && !worker.storeEmpty();
        })) return;
        let builder;
        for (const worker of workers) {
            if (worker.storeEmpty()) continue;
            if (worker.isFree()) {
                worker.addTask(StationUpgrade.generatorUpgradeTask(room));
                return;
            }
            const task = worker.lastTask();
            if (!builder && task && task.taskName === "buildConst" && task.roomName === room.name) builder = worker;
        }
        if (builder) {
            builder.popTask();
            builder.addTask(StationUpgrade.generatorUpgradeTask(room));
        }
    },
    exec(room) {
        if (isTaskDispatchThrottled() && (Game.time + room.hashCode()) % 3 != 0) {
            return
        }
        // 内层变量原来遮蔽外层：部件对象与字符串 MOVE 比较恒不等，
        // 过滤器形同虚设——纯 MOVE 侦察兵也会触发防御生产。
        // 低 RCL 防不住时允许对 invader 产防守爬（用户政策）；safe mode 另由
        // checkSafeMode 对 NPC 免疫，二者不冲突。
        if (room.spawn.length && room.find(FIND_HOSTILE_CREEPS).filter(e => e.body.filter(p => p.type != MOVE).length).length) {// 如果有敌人的爬且不是侦察兵
            if (room.creeps("lowLevelDefense").length < 3 && room.tower.length == 0) pro.trySpawnLowLevelDefense(room)
        }
        // 全空房 + 本房 spawn 有能量 ⇒ 先自孵一只（援建爬还在路上时别让 hive 空转）。
        // 放在防守之后、所有经济分支之前：孵化顺序上它不抢任何在岗岗位的能量 ——
        // 触发条件就是「本房一只爬都没有」。
        HelperError.catchError(() => pro.trySpawnLocalBootstrap(room), "localBootstrap:" + room.name);
        // if ((room.getEnergyCapacityAvailable(room) < 800 || (room.storage && !room.storage.my))) {
        if ((room.getEnergyCapacityAvailable(room) < 800 )) {
            // Creating structures from an existing blueprint is core room
            // maintenance, not the expensive auto-planning job. Keep this
            // active even when optional planner computation/visuals are off.
            if (global.ManagerAutoPlanner) ManagerAutoPlanner.tryAutoBuildLowLevel0(room);
            // RCL<3 跨 shard 援建房：建设由跨 shard 建筑爬负责，本地 spawn 只产防守爬
            // （上面入侵分支已处理），不本地产 worker / 采集 / 升级（用户政策：一直援建、不自产）。
            if (Memory.crossShardBuilds && Memory.crossShardBuilds[room.name]) {
                const localWorkers = room.creeps("worker");
                const rebuilding = rebuildingColony(room);
                const hiring = rebuilding && pro.rebuildStaff(room);
                let fillers = localWorkers.filter(c=>c.headTask?.()?.taskName==="fillHive").length;
                pro.assignDirectHarvest(room, pro.directHarvestSources(room), localWorkers);
                localWorkers.filter(e => e.isFree()).forEach(creep => {
                    if (creep.storeEmpty()) return;
                    if (rebuilding && StationWork.recoverySite(room) && !room.isDownGrade()
                        && (!hiring || fillers>=2 || !StationHive.HiveNeedToFill(room)))
                        creep.addTask(StationWork.generatorBuildTask(creep));
                    else if (StationHive.HiveNeedToFill(room)) { fillers++; creep.addTask(StationHive.generatorFillHiveTask(room, creep)); }
                    else if (StationWork.constructionNeedBuild(room) && !room.isDownGrade()) creep.addTask(StationWork.generatorBuildTask(creep));
                    else creep.addTask(StationUpgrade.generatorUpgradeTask(room));
                });
                return;
            }
            pro.assignDowngradeProtection(room, room.creeps("worker"),
                pro.needsDowngradeProtection(room) || pro.needsRcl1RoadBypass(room));
            // if((Game.time+room.hashCode()) % 150 == 0  && Game.cpu.bucket>50 && room.memory.structMap){
            //     room.memory.structMap[STRUCTURE_SPAWN].take(1).forEach(e=>{pro.tryCreateCons(new RoomPosition(e[0],e[1],room.name),STRUCTURE_SPAWN)})
            //     room.memory.structMap[STRUCTURE_EXTENSION].take(10).forEach(e=>{pro.tryCreateCons(new RoomPosition(e[0],e[1],room.name),STRUCTURE_EXTENSION)})
            // }
            let creeps = room.creeps("worker").filter(e => e.storeEmpty() && e.isFree())
            pro.pickTasks(room, creeps, true)

            /** 利用 和 生成 新的 worker*/
            _.values(room.memory[StationSources.stationName]).filter(e => Game.getObjectById(e.id).energy)
                .sort((a, b) => Game.getObjectById(b.id) ? Game.getObjectById(b.id).energy - Game.getObjectById(a.id).energy : 0) // 如果有视野 按能量多少从大到小排序
                .forEach(data => {
                    // room[data["id"]].pos.findInRange(FIND_STRUCTURES,1).filter(e=>e.structureType = STRUCTURE_WALL).length;
                    let posLen = room[data["id"]].pos.nearPos(1).filter(e => e.walkable()).length
                    let targetCnt = posLen * 1.5 - room.creeps("worker").filter(e => e.headTask() && e.headTask().id == data["id"]).length;
                    if (Math.min(6, Math.ceil(targetCnt)) > 0) {
                        let creep = room.creeps("worker").filter(e => e.storeEmpty() && e.isFree()).head()
                        // log(StationWork.getLowLevelWorkerBodyConfig(spawnRoom,false))
                        if (creep) creep.addTask(StationSources.generatorReleaseAbleHarTask(data))
                        else if (room.creeps("worker").length < 20 && !room.find(FIND_FLAGS).filter(e => e.getPrefix() == "claimCrossShard").length) {
                            // **出兵房必须先养活自己**（2026-11-26）：`requireSelfSustaining`
                            // 会跳过 worker/carrier 双零的房。实测 E51S29（RCL6）：自己
                            // 一只爬都不剩、hive 只剩 244，仍被选作出兵房，把最后 244
                            // 能量孵成一只外派 worker 走去 E58S26 ⇒ 再也生不出自己的
                            // keeper（hive 14/1850），而 storage 里的 9,456 没人能搬。
                            // **本房 spawn 空闲且付得起本地体型 ⇒ 自己生**（2026-11-26
                            // E58S26 实测）。RCL2 房 2 个源只 1 只 worker、hive 满 550、
                            // spawn 全程空闲 1,280 tick：因为 level 2 < 7，`getClosestSpawnRoom`
                            // 永远返回捐赠房（E51S29 RCL6），而援建体型 2,000 对上捐赠房容量
                            // 2,100 —— `deferSpawn` 排在捐赠房自己的经济孵化之后，它每 tick
                            // 孵一只自己的爬就把余额打到 2,000 以下 ⇒ 结构性抢不到 spawn。
                            // 本地 500 的体型当场生得出来，而且本房 spawn 的能量搬不出去。
                            // 编制 <2 才走这条：避免 550 容量的小房堆满 worker。
                            const selfBody = StationWork.getLowLevelWorkerBodyConfig(room);
                            const selfBudget = room.currentEnergyAvailable === undefined
                                ? room.getEnergyAvailable() : room.currentEnergyAvailable;
                            const selfIdle = room.spawn.some(spawn => !spawn.spawning);
                            if (selfIdle && room.creeps("worker", false).length < 2
                                && selfBody && selfBody.length
                                && selfBudget >= Utils.getBodyEnergyNeed(selfBody)) {
                                // 同 tick 前面的 keeper/自孵尝试可能置真了这个粘滞标记。
                                room.spawnFailure = false;
                                StationHive.trySpawn(room, room.name, selfBody, "worker", []);
                                return;
                            }
                            let spawnRoom = StationHive.getClosestSpawnRoom(room, 7, 5, 15, { requireSelfSustaining: true })
                            let aid;
                            if (!spawnRoom && !room.spawn.length && !room._workerAidChecked
                                && room.creeps("worker", false).length<4 && global.StrategyClaim?.aidPlan) {
                                room._workerAidChecked=true;
                                aid=StrategyClaim.aidPlan(room);
                                spawnRoom=aid?.home;
                            }
                            if (!spawnRoom) return;
                            // 用户政策（2026-11-18）：出兵房按容量对应的 RCL<5 一律禁止
                            // 本地援建（小房出兵只能产小体型，援建统一走跨 shard）。
                            if (spawnRoom.name != room.name && (spawnRoom.level || 0) < 5) return;
                            if (spawnRoom.name != room.name && room.creeps("worker", false).length >= 4) return;// 如果不是自己的房间最多生4个
                            if (spawnRoom.name === room.name) {
                                StationHive.trySpawn(spawnRoom, room.name, StationWork.getLowLevelWorkerBodyConfig(spawnRoom), "worker", []);
                            } else if (!room._workerAidQueued) {
                                room._workerAidQueued = true;
                                StationHive.deferSpawn("aid", () => {
                                    if (room.creeps("worker", false).length >= 4) return;
                                    StationHive.trySpawn(spawnRoom, room.name, StationWork.getLowLevelWorkerBodyConfig(spawnRoom), "worker", aid?.tasks || []);
                                });
                            }
                        }
                    }
                });

            creeps = room.creeps("worker").filter(e => e.storeEmpty() && e.isFree())
            if (creeps.length) {
                if (StationCarry.roomMassStoreCnt(room, RESOURCE_ENERGY) > 2000) {
                    creeps.pop().addTask(StationCarry.generatorCarryStorageEnergyTask(room));
                }
            }

            room.creeps("worker").filter(e => !e.storeEmpty() && e.isFree()).forEach(creep => {
                // **在房外的爬不许接 fillHive**（2026-11-26 E58S26）：`Creep.prototype.fillHive`
                // 第二句就是 `if (this.pos.roomName !== room.name) return this.popTask()`
                // —— 走位途中的爬每 pass 领到一次、下一 tick 立刻弹掉，编制里永远「空闲」
                // 却又没有一条能把它带回家的任务（实测 shard2_78384441_1 在 E52S29 满载
                // 350 能量站了 900+ tick）。施工/升级任务的执行器都会 `moveTo` 目标，
                // 所以给它们跨房任务反而能把爬拉回编制房。
                let outOfRoom = creep.pos && creep.pos.roomName !== room.name;
                if (StationHive.HiveNeedToFill(room) && !outOfRoom) {
                    creep.addTask(StationHive.generatorFillHiveTask(room, creep));
                } else if (StationWork.constructionNeedBuild(creep.mainRoom()) && !room.isDownGrade()) {
                    creep.addTask(StationWork.generatorBuildTask(creep))
                }
                else {
                    // 升级任务的执行器会 `moveTo` 本房控制器 ⇒ 房外的爬也会被拉回来。
                    creep.addTask(StationUpgrade.generatorUpgradeTask(room));
                }
            })
        } else { // 3级的时候可以分化creep来了
            if (global.ManagerAutoPlanner) ManagerAutoPlanner.tryAutoBuildLowLevel800(room);

            const workers = room.creeps("worker");
            const fallbackSources = pro.directHarvestSources(room);
            const downgradeUrgent = pro.needsDowngradeProtection(room);
            pro.assignDowngradeProtection(room, workers, downgradeUrgent);

            // 低 RCL 孵化优先级（用户 2026-11-18）：**keeper（收入）→ carrier（搬运）
            // → worker → upgrader**；但**全空房**先给一只 200 的救急 worker —— 没有
            // 容器时 keeper 满 50 就停挖（harvestSinkFree=false），必须有人先挖矿填
            // hive，否则 keeper/loader 谁也付不起。原顺序是 worker/upgrader 先吃满
            // 预算，hive 800 时一只工人就把能量花光，keeper 与 carrier 同 pass 都排不上。
            const hasWorker = room.creeps("worker", false).length > 0;
            // An empty hauler cannot restart a destroyed mining chain.
            const stranded = rebuildingColony(room) && !room.creeps("harvestEnergyKeeper", false).length
                && !room.creeps("carrier", false).some(c=>c.store?.[RESOURCE_ENERGY]>0)
                && !room.terminal?.store?.[RESOURCE_ENERGY] && fallbackSources.length>0;
            if (!hasWorker && (!room.creeps("carrier", false).length || stranded)) {
                let rescueBudget = room.currentEnergyAvailable === undefined
                    ? room.getEnergyAvailable() : room.currentEnergyAvailable;
                if (rescueBudget >= 200) {
                    room.spawnFailure = false;
                    const body = StationWork.getMiddleLevelWorkerBodyConfig(room, rescueBudget);
                    if (stranded && Utils.getBodyEnergyNeed(body)>rescueBudget) {
                        const n=Math.min(16,Math.floor(rescueBudget/200));
                        StationHive.trySpawn(room,room.name,ManagerCreeps.calcBodyPart({[WORK]:n,[CARRY]:n,[MOVE]:n}),"worker",[]);
                    } else StationHive.trySpawn(room, room.name, body, "worker", []);
                }
            }

            StationSources.trySpawnHarKeeper(room);

            // After bootstrap ends, capacity can grow faster than the hive
            // refills. Replace the final builder before optional carrier upgrades.
            let reliefOrdered=false;
            if (rebuildingColony(room) && room.constructionSite.length && !stranded
                && room.creeps("harvestEnergyKeeper",false).length && room.creeps("carrier",false).length>=2
                && !room.creeps("worker",false).some(c=>c.spawning || (c.ticksToLive??1500)>180)) {
                const budget=room.currentEnergyAvailable??room.getEnergyAvailable();
                const groups=Math.min(16,Math.floor(budget/200));
                if (groups>=(hasWorker?4:1)) {
                    room.spawnFailure=false;
                    const body=ManagerCreeps.calcBodyPart({[WORK]:groups,[CARRY]:groups,[MOVE]:groups});
                    reliefOrdered=!!StationHive.trySpawn(room,room.name,body,"worker",[]);
                }
            }

            const carryMin = room.storage ? (StationHive.HiveNeedToFill(room) ? 1200 : 300) : 300;
            const carryTasks = StationSources.generatorCarryEnergyTask(room, carryMin);
            {
                let keeperCnt = room.creeps("harvestEnergyKeeper", false).length;
                let sourceCnt = room.source ? room.source.length : 2;
                let carrierTarget = Math.max(2, Math.min(3, Math.ceil((sourceCnt + keeperCnt) / 2)));
                if (StationHive.HiveNeedToFill(room)) carrierTarget = Math.min(3, carrierTarget + 1);
                let carrierCnt = room.creeps("carrier", false).length;
                // 无 storage 的低级房：容器有 300 就值得搬（不再等 1200 的批次门槛，
                // 那是给 RCL8 大容器准备的；2000 上限的容器经常攒不到）。
                let carrierBudget = room.currentEnergyAvailable === undefined
                    ? room.getEnergyAvailable() : room.currentEnergyAvailable;
                // 体型策略与 keeper 一致（用户 2026-11-18：尽可能大）：只在付得起
                // **满配**时出 carrier。编制只数**满配** carrier —— 小体型不占编制，
                // 否则 3 只小 carrier 会把名额占满、永远不换（E51S29 实测 4/6/8 各一只）。
                let fullCarrierBody = StationCarry.getCarrierBodyConfig(room);
                let fullCarrierCost = Utils.getBodyEnergyNeed(fullCarrierBody);
                let partCost = part => (typeof BODYPART_COST != "undefined"
                    ? (BODYPART_COST[part.type] || 0) : 50);
                let fullCarrierCnt = room.creeps("carrier", false).filter(c => c.body && c.body.length
                    && c.body.reduce((sum, p) => sum + partCost(p), 0) >= fullCarrierCost).length;
                let needCarrier = fullCarrierCnt < carrierTarget
                    || (carryTasks.length && carrierCnt < carrierTarget);
                if (needCarrier && carrierBudget >= fullCarrierCost) {
                    room.spawnFailure = false;
                    StationHive.trySpawn(room, room.name, fullCarrierBody, "carrier", []);
                }
            }
            // 与 high-level 一致：主房 keeper/carrier 之后才排外矿（外矿需 storage
            // 接收能量，无 storage 的低级房此调用为空操作）。外矿 pass 的 defense
            // pre-pass 因此也排在下面的 upgrader 之前（用户 2026-11-29）。
            if (global.StrategyOuterHarvest && isCpuFeatureEnabled("outerHarvest") && !room.flags("stopRemote").length) {
                HelperError.catchError(() => StrategyOuterHarvest.exec(room), room.name);
            }


            let creeps = room.creeps("worker").filter(e => e.storeEmpty() && e.isFree())
            if (creeps.length) {
                if (StationCarry.roomMassStoreCnt(room, RESOURCE_ENERGY) > 2000) {
                    creeps.pop().addTask(StationCarry.generatorCarryStorageEnergyTask(room));
                }
            }

            // 新矿工仅登记、尚未到位或源容器仍是工地时，每源留一只可释放的直采 worker。
            pro.assignDirectHarvest(room, fallbackSources, workers);

            if (!reliefOrdered && (room.constructionSite.length || room.creeps(undefined, false).length == 0)  // 有工地的时候在造worker 或者全死光了
                && (room.creeps("worker", false).length < 2 ||
                    ((room.creeps("carrier").filter(e => e.isFree()).length > room.creeps("worker", false).length)
                        && room.creeps("worker", false).filter(e => e.isFree()).length < 2))) {
                // 体型与 keeper/carrier 同口径（用户 2026-11-18：援建体型派大一点）：
                // 只出**容量满配** worker（RCL4 = 6 组 WORK6/CARRY6/MOVE6 = 1200），
                // 付不起就等 hive 回满，不再按当 tick 余额缩成 800/400 的小工。
                // 空房救急仍走上面的 200 小 worker（那是唯一的例外）。
                let fullWorkerBody = StationWork.getMiddleLevelWorkerBodyConfig(room);
                let fullWorkerCost = Utils.getBodyEnergyNeed(fullWorkerBody);
                let workerBudget = room.currentEnergyAvailable === undefined
                    ? room.getEnergyAvailable() : room.currentEnergyAvailable;
                if (workerBudget >= fullWorkerCost) {
                    StationHive.trySpawn(room, room.name, fullWorkerBody, "worker", [])
                }
            }


            // 生 升级的 —— **上限 3 只**。hive 缺能时**不孵**：低级房的第一优先级
            // 永远是把 spawn/extension 填满（用户 2026-11-18），升级爬会和 keeper/
            // carrier 抢本 tick 的孵化预算。控制器临近降级时例外。
            //
            // 原条件把「空闲且有货的搬运数 - 1」当目标，正常房（2~3 只搬运）等于 1~2 只；
            // 但搬运一旦超编（2026-10-22 实测 W26N58 有 19 只）它就恒真，
            // 会一路派到十几只 upgrader，每只要 800 能量，而本房收入只有 ~20 能量/tick。
            // 3 只 × 6 WORK = 18/tick 正好吃满收入，再多为纯浪费（占 spawn 槽 + CPU）。
            // 计数用 `spawned=false`（**含孵化中**），否则连派。
            // station 记忆由 refreshRoom（每 61 tick 错峰）首次写入：新占房在
            // 首次 refresh 前该键不存在，裸取 [STRUCTURE_CONTAINER] 抛 TypeError
            // 让整个 lowLevel pass 中断到多 61 tick。
            let upgradeContainer = room.memory[StationUpgrade.stationName]
                && Game.getObjectById(room.memory[StationUpgrade.stationName][STRUCTURE_CONTAINER]);
            if ((!StationHive.HiveNeedToFill(room) || downgradeUrgent || room.isDownGrade()) && upgradeContainer) {
                let upgCnt = room.creeps("upgrader", false).length;
                let loadedFree = room.creeps("carrier").filter(e => e.isFree() && e.store[RESOURCE_ENERGY] > 0).length;
                // RCL4 后期结构建满、没有工地时，单只 upgrader 只有 ~10/tick，
                // 房间看起来「不动」。hive 满且升级容器有余量（>300）时允许第 2 只，
                // 把富余能量转成升级速度（用户 2026-11-18）；仍受 3 只上限与缺能闸约束。
                let surplus = !StationHive.HiveNeedToFill(room)
                    && (upgradeContainer.store[RESOURCE_ENERGY] || 0) > 300;
                // 用户 2026-12-07（E41S19）：能量明显溢出时动态放宽 upgrader 数量。
                // 默认上限 3（3×6WORK≈18/tick ≈ 本房收入）；房内容器能量积压
                // 超过 1500 / 3000 时放宽到 4 / 5 只，把溢出的能量转成升级进度。
                // 仍受 hive 缺能闸、spawn 与「本 tick 付得起」约束。
                let containerStock = 0;
                try {
                    const structures = room.getStructures ? room.getStructures()
                        : (typeof FIND_STRUCTURES !== "undefined" ? room.find(FIND_STRUCTURES) : []);
                    for (const s of structures) {
                        if (s.structureType === STRUCTURE_CONTAINER && s.store)
                            containerStock += s.store[RESOURCE_ENERGY] || 0;
                    }
                } catch (e) { containerStock = 0; }
                let maxUpg = containerStock > 3000 ? 5 : containerStock > 1500 ? 4 : 3;
                if (upgCnt == 0 || (upgCnt < maxUpg && (upgCnt < loadedFree - 1 || surplus))) {
                    StationUpgrade.spawnUpgrader(room)
                }
            }

            // 内矿的能量搬运 和掉落资源
            let pickTasks = StationCarry.generatorPickTask(room, true)
            let storageTasks = StationCarry.generatorCarryStorageEnergyTask(room);
            // Invader 在场时塔优先于 hive：空手车先接塔任务，再把取能任务压在栈顶。
            const invaderThreat = StationTower.invaderThreat ? StationTower.invaderThreat(room) : false;
            const fillTowerTasks = StationTower.generatorFillEnergyTasks(room);
            if (invaderThreat && fillTowerTasks.length) {
                let hasTowerFill = creep => (creep.memory.tasks || []).some(t => {
                    if (!t || t.taskName != "fillRes") return false;
                    let target = Game.getObjectById(t.id);
                    return target && target.structureType == STRUCTURE_TOWER;
                });
                let loadedHelpers = room.creeps("carrier").concat(room.creeps("worker"))
                    .filter(e => e && e.store[RESOURCE_ENERGY] > 0 && !hasTowerFill(e));
                for (let creep of loadedHelpers) {
                    if (!fillTowerTasks.length) break;
                    creep.addTask(fillTowerTasks.shift());
                }
            }
            room.creeps("carrier").filter(e => e.storeEmpty() && e.isFree()).forEach(creep => {
                if (invaderThreat && fillTowerTasks.length) {
                    creep.addTask(fillTowerTasks.shift());
                    if (carryTasks.length) creep.addTask(carryTasks.pop());
                    else if (storageTasks.length) creep.addTask(storageTasks.shift());
                    else creep.addTask(UtilsTask.task(creep, "carryEnergyAuto"));
                    return;
                }
                if (StationHive.HiveNeedToFill(room)) {
                    // hive 是第一优先级：空手 carrier 先取容器（keeper 新挖的
                    // 新鲜能量，认领表已防重复），容器没货再取 storage 兜底
                    if (carryTasks.length) {
                        creep.addTask(carryTasks.pop());
                        creep.addTask(StationHive.generatorFillHiveTask(room, creep));
                        return;
                    }
                    if (storageTasks.length) {
                        creep.addTask(storageTasks.shift());
                        creep.addTask(StationHive.generatorFillHiveTask(room, creep));
                        return;
                    }
                }
                if (carryTasks.length) {
                    creep.addTask(carryTasks.pop())
                } else if (pickTasks.length) {
                    creep.addTask(pickTasks.shift())
                }
            })

            if (!creeps.length) creeps = room.creeps("carrier").filter(e => e.storeEmpty() && e.isFree())
            if (creeps.length) {
                if (StationCarry.roomMassStoreCnt(room, RESOURCE_ENERGY) > 2000) {
                    creeps.pop().addTask(StationCarry.generatorCarryStorageEnergyTask(room));
                }
            }

            // 剩下的给 worker 搬运。容器没货时也去捡地上的掉落（keeper 满仓溢出），
            // 捡满后下一 tick 会按「hive 优先」填进去 —— 低级房不能只靠 carrier。
            // 第三条出口（0.78.322）：上面两条都被 carrier 吃干净时，worker 用自己的
            // 100 门槛再取一次源容器 —— 没有它，工地会在「hive 顶格 + 源容器 200 上下」
            // 这种房里永久冻结（见 lowThresholdWorkerPickup 的注释）。
            const workerPickup = pro.lowThresholdWorkerPickup(room);
            workers.filter(e => e.storeEmpty() && e.isFree()).forEach(creep => {
                if (carryTasks.length) {
                    creep.addTask(carryTasks.pop())
                } else if (pickTasks.length) {
                    creep.addTask(pickTasks.shift())
                } else if (workerPickup.length) {
                    creep.addTask(workerPickup.pop())
                }
            })

            // 平时 Hive > 塔 > 升级容器；Invader 在场时塔 > Hive > 升级容器。
            // 临近降级仍由 assignDowngradeProtection 保留直接升级的 worker。
            let upgradeConsidered = false;
            room.creeps("carrier").filter(e => !e.storeEmpty() && e.isFree()).forEach(creep => {
                if (invaderThreat && fillTowerTasks.length) {
                    creep.addTask(fillTowerTasks.shift());
                    return;
                }
                if (StationHive.HiveNeedToFill(room)) {
                    creep.addTask(StationHive.generatorFillHiveTask(room, creep));
                    return;
                }
                if (fillTowerTasks.length) {
                    creep.addTask(fillTowerTasks.shift());
                    return;
                }
                // 保留原来的余量去向：有 storage 时每轮最多派一只去升级容器。
                if (!room.storage || !upgradeConsidered) {
                    upgradeConsidered = true;
                    const task = StationUpgrade.generatorFillEnergyTask(room.name, creep.getPartCnt(CARRY) * 50);
                    if (task.length) {
                        creep.addTask(task);
                        return;
                    }
                }
                if (room.storage) {
                    creep.addTask(UtilsTask.task(room.storage, "fillRes", undefined, {resType: RESOURCE_ENERGY}));
                }
            });

            workers.filter(e => !e.storeEmpty() && e.isFree()).forEach(creep => {
                if (invaderThreat && fillTowerTasks.length) {
                    creep.addTask(fillTowerTasks.shift());
                } else if (rebuildingColony(room) && !downgradeUrgent && StationWork.recoverySite?.(room)
                    && (!StationHive.HiveNeedToFill(room) || (room.creeps("carrier").length &&
                        (room.creeps("harvestEnergyKeeper").length || room.creeps("carrier").some(c=>c.store?.[RESOURCE_ENERGY]>0))))) {
                    creep.addTask(StationWork.generatorBuildTask(creep));
                } else if (StationHive.HiveNeedToFill(room)) {
                    creep.addTask(StationHive.generatorFillHiveTask(room, creep));
                } else if (StationWork.constructionNeedBuild(creep.mainRoom()) && !room.isDownGrade()) {
                    creep.addTask(StationWork.generatorBuildTask(creep));
                } else {
                    creep.addTask(StationUpgrade.generatorUpgradeTask(room));
                }
            })
        }
    }
}


global.StrategyLowLevel = pro;
