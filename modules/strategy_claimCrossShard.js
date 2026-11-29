/**
 * claimCrossShard 房间 策略
 * claimCrossShard_shard3_W19N21_1
 * claimCrossShard_shard2_E11N21_1
 * claimCrossShard_shard2_E22N12_1
 *
 * claimCrossShard_shard2_W9N38_1
 * claimCrossShard_shard2_W9N38_withAttack_1
 */

// let pathData = {
//     path: [
//         { shard: 'shard3', roomName: 'W20N20', x: 13, y: 24 },
//         { shard: 'shard2', roomName: 'W20N20', x: 13, y: 12 },
//         { shard: 'shard1', roomName: 'W20N20', x: 38, y: 12 },
//         { shard: 'shard0', roomName: 'W30N39', x: 40, y: 1 },
//         { shard: 'shard0', roomName: 'W20N40', x: 24, y: 23 },
//         { shard: 'shard1', roomName: 'W10N20', x: 14, y: 38 },
//         { shard: 'shard0', roomName: 'W10N31', x: 37, y: 48 },
//         { shard: 'shard0', roomName: 'E10N30', x: 41, y: 22 },
//         { shard: 'shard1', roomName: 'E10N20', x: 25, y: 8 }
//     ],
//     distance: 269,
//     totalRooms: 19
// }
// let pathData = { path:
//         [ { shard: 'shard3', roomName: 'W40S10', x: 20, y: 20 },
//             { shard: 'shard2', roomName: 'W40S10', x: 41, y: 20 },
//             { shard: 'shard1', roomName: 'W40S10', x: 37, y: 34 },
//             { shard: 'shard0', roomName: 'W71S20', x: 48, y: 36 },
//             { shard: 'shard0', roomName: 'W70S79', x: 43, y: 47 },
//             { shard: 'shard0', roomName: 'W40S80', x: 22, y: 4 },
//             { shard: 'shard1', roomName: 'W20S40', x: 34, y: 39 },
//             { shard: 'shard0', roomName: 'W30S79', x: 38, y: 48 },
//             { shard: 'shard0', roomName: 'W20S80', x: 27, y: 4 },
//             { shard: 'shard1', roomName: 'W10S40', x: 7, y: 34 },
//             { shard: 'shard0', roomName: 'W10S71', x: 44, y: 1 },
//             { shard: 'shard0', roomName: 'E40S70', x: 18, y: 13 },
//             { shard: 'shard1', roomName: 'E20S40', x: 9, y: 21 },
//             { shard: 'shard0', roomName: 'E31S70', x: 1, y: 2 },
//             { shard: 'shard0', roomName: 'E30S50', x: 30, y: 14 },
//             { shard: 'shard1', roomName: 'E20S30', x: 42, y: 29 },
//             { shard: 'shard2', roomName: 'E20S30', x: 15, y: 32 },
//             { shard: 'shard3', roomName: 'E30S30', x: 5, y: 16 }
//         ],
//     distance: 318,
//     totalRooms: 89 }
// let pathData ={ path: [ { shard: 'shard3', roomName: 'E30S30', x: 5, y: 16 } ],
//     distance: 0,
//     totalRooms: 75 }

// let pathData = { path:
//   [ { shard: 'shard3', roomName: 'W40S10', x: 20, y: 20 },
//      { shard: 'shard2', roomName: 'W40S10', x: 41, y: 20 },
//      { shard: 'shard1', roomName: 'W40S10', x: 37, y: 34 },
//      { shard: 'shard0', roomName: 'W71S20', x: 48, y: 36 },
//      { shard: 'shard0', roomName: 'W70S79', x: 43, y: 47 },
//      { shard: 'shard0', roomName: 'W40S80', x: 22, y: 4 },
//      { shard: 'shard1', roomName: 'W20S40', x: 34, y: 39 },
//      { shard: 'shard0', roomName: 'W30S79', x: 38, y: 48 },
//      { shard: 'shard0', roomName: 'W20S80', x: 27, y: 4 },
//      { shard: 'shard1', roomName: 'W10S40', x: 18, y: 42 },
//      { shard: 'shard2', roomName: 'W10S40', x: 18, y: 22 } ],
//   distance: 164,
//   totalRooms: 22 }

/**
 * 跨 shard 路径：每一项都是**出发侧虫洞格**，按顺序踩过去；最后一项的
 * destination 就应该是目标 shard。跨过去后当前房间不再匹配任何 waypoint，
 * moveCrossShardByPath 会弹掉本任务、继续执行后面的 claim 任务。
 *
 * ⚠️ 不要把「落地侧」的坐标追加成最后一项：落地格就是回程虫洞，
 * 旧版 handler 每 tick 回扫房间名会把 index 拉回去，形成 index 1↔2 的
 * 死循环（claimer 站在虫洞上不动）。0.78.262 已修复推进逻辑，但路径
 * 语义保持不变更稳。
 *
 * 可用 `Memory.claimCrossShardPath`（{ path: [...] }）覆盖，调整路线不必重传代码。
 * 当前默认：shard3 E40S30(14,8) 虫洞直达 shard2（落地 E40S30(30,37)），
 * 跨过后步行到目标房 claim。E51S29 旧建设配置已冻结 E50S30 路径，不受此默认影响。
 */
let DEFAULT_CLAIM_PATH = {
    path: [
        { shard: 'shard3', roomName: 'E40S30', x: 14, y: 8 },
    ],
};
// claimer 重发窗口：300 tick 时，跨 shard 行军还没走完就会再派一只，
// 一次占领会出现多只 claimer（2026-11-29 实测）。600 tick 给行军留出
// 时间，同时仍能在 claimer 早死时重试。
const CLAIMER_RETRY_TICKS = 600;
// 占领后补派 worker 的窗口（同上）：300 tick 会在行军途中反复叠加，
// 目标房 RCL3 本地接管后这些 50 部件大爬又排不上活，只能空手站桩。
const WORKER_RETRY_TICKS = 600;
// 目标房在途/在役的补派 worker 上限（含已跨 shard 到达的）。
const MAX_CLAIM_WORKERS = 2;
let getClaimPath = function () {
    let p = Memory.claimCrossShardPath;
    if (p && Array.isArray(p.path) && p.path.length) return p;
    return DEFAULT_CLAIM_PATH;
};
/**
 * claim 任务必须**自带目标坐标**：旗子只存在于源 shard，目标 shard 上
 * `Game.flags[flag.name]` 为空，claimRoom 处理器会解析不到目标直接 return
 * （实测 shard2 claimer 卡死在虫洞格）。claimRoom 本就支持 roomName/x/y。
 */
let claimTaskFlag = function (flag) {
    let parts = flag.name.split("_");
    return {
        taskName: "claimRoom", id: flag.name, roomName: flag.pos.roomName, x: flag.pos.x, y: flag.pos.y,
        claimFlagShard: Game.shard.name,
        bootstrap: {
            originShard: parts[1], spawnRoom: parts[2], builders: flag.memory.builders || 2,
            path: JSON.parse(JSON.stringify(getClaimPath())),
        },
    };
};

// pathData = { path:
//         [{ shard: 'shard2', roomName: 'E20N10', x: 38, y: 29 }]
// }

let pro = {
    /** 供其它跨 shard 策略复用同一份路径（含 Memory.claimCrossShardPath 覆盖）。 */
    getPath() {
        return getClaimPath();
    },
    getClaimerBody(withAttack) {
        if (!withAttack) return ManagerCreeps.calcBodyPart({ [TOUGH]: 15, [MOVE]: 16, [CLAIM]: 1 });
        return ManagerCreeps.calcBodyPart({ [MOVE]: 34, [CLAIM]: 16 });
    },
    exec() {
        if (global.taskDispatchThrottle !== false && Game.time % 3 != 0) return;
        if(!ManagerFlags.hasPrefix("claimCrossShard"))return;
        ManagerFlags.getFlagsByPrefix("claimCrossShard").forEach(flag => {
            let room = Game.rooms[flag.pos.roomName];
            if (room && room.my && room.storage && room.storage.my) {//&&Game.rooms[flag.pos.roomName].spawn.length>0
                flag.remove();
                return;
            }
            // RCL3 起停止 claimCrossShard 的一切派发（用户 2026-11-29）：
            // 不论房是不是我们的（别人已养到 RCL3 的房不再派 claimer 去争），
            // 也不再补 worker/立工地。原来要等 RCL4 storage 才摘旗：其间每
            // 300 tick 从出兵房补派一只 50 部件 worker，而 RCL3 房（无 storage、
            // 收入低）根本排不出这么多活。2026-11-29 实测 shard2/E48S19、
            // E53S21 累计 6~9 只大爬空手站桩，用户报"援建爬在挂机"。
            let level = room && room.controller ? (room.controller.level || 0) : 0;
            if (room && level >= 3) {
                // 本房 + 有 spawn 时，把空手站桩的跨 shard 大爬转去回收：RCL3
                // 房排不出它们的活，回收能把部件能量还给本房 spawn。判断用体型
                // （>=48 部件只有跨 shard 补派 worker / builder，本地 worker 最高
                // 45），正在干活或身上有货的保留。
                if (room.my && room.find(FIND_MY_SPAWNS).length
                    && typeof room.creeps == "function" && global.UtilsTask) {
                    room.creeps("worker", false).forEach(creep => {
                        if (!creep || !creep.body || creep.body.length < 48) return;
                        if (creep.store && creep.store.getUsedCapacity
                            && creep.store.getUsedCapacity() > 0) return;
                        if (creep.memory && Array.isArray(creep.memory.tasks)
                            && creep.memory.tasks.length) return;
                        creep.addTask([UtilsTask.taskData("recycleCreep")]);
                    });
                }
                flag.remove();
                return;
            }
            if (!flag.memory.spawnTime) flag.memory.spawnTime = 0
            let withAttack = flag.name.indexOf("withAttack") >= 0
            if (!room || !room.my) {// 如果房间不是我的
                if (Game.time - flag.memory.spawnTime > (withAttack ? 1000 : CLAIMER_RETRY_TICKS)) {
                    let split = flag.name.split("_");
                    let mission = {
                        func: "spawnCreepCressShard",
                        data: {
                            spawnRoom: split[2],
                            targetRoomName: flag.pos.roomName,
                            body: pro.getClaimerBody(withAttack),
                            role: "claimer",
                            tasks: [
                                claimTaskFlag(flag),
                                UtilsTask.taskData("moveCrossShardByPath", undefined, getClaimPath())
                            ],
                        }
                    }
                    flag.memory.spawnTime = Game.time
                    ManagerCrossShard.addCrossShardRequest(split[1], mission)
                }
            } else {
                if (!room.memory.structMap?.[STRUCTURE_SPAWN]?.length && flag.room) {
                    const planned = StrategyClaim.ensureClaimBlueprint(room,6000);
                    if (planned.state) StrategyClaim.recordOperation(flag,planned.state,planned);
                } else {
                    if (Game.time - flag.memory.spawnTime > WORKER_RETRY_TICKS) {
                        // 补员不是定期投喂：目标房已有 2 只（含行军途中/已到达，
                        // 按 memory.roomName 统计）就不再叠加。否则每 300 tick
                        // 无脑派一只，行军慢时会堆出一群同样体型的 worker。
                        if (typeof room.creeps == "function"
                            && room.creeps("worker", false).length >= MAX_CLAIM_WORKERS) return;
                        let split = flag.name.split("_");
                        let mission = {
                            func: "spawnCreepCressShard",
                            data: {
                                spawnRoom: split[2],
                                targetRoomName: flag.pos.roomName,
                                body: ManagerCreeps.calcBodyPart({ [WORK]: 16, [CARRY]: 18, [MOVE]: 16 }),// 这里写死了
                                role: "worker",
                                tasks: [
                                    UtilsTask.taskData("moveCrossShardByPath", undefined, getClaimPath())
                                ],
                            }
                        }
                        flag.memory.spawnTime = Game.time
                        ManagerCrossShard.addCrossShardRequest(split[1], mission)
                    }
                }
            }
        });
    }
}


global.StrategyClaimCrossShard = pro;
