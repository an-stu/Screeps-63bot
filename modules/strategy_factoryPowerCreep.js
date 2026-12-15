/**
 * powerCreep operator factory strategy
 *
 *
 * 1-5级 的 PC 的管理策略
 * Operator Factory level= OP + F + level
 * creepName = “OPF”+level 例如 OPF1,OPF2
 *
 * _.keys(Game.powerCreeps).sort()
 */

// log(POWER_INFO)
function ownedPowerSpawn(powerSpawn, roomName) {
    if (!powerSpawn || powerSpawn.my === false) return false;
    if (powerSpawn.structureType && typeof STRUCTURE_POWER_SPAWN !== "undefined"
        && powerSpawn.structureType !== STRUCTURE_POWER_SPAWN) return false;
    if (powerSpawn.room?.my === false || (powerSpawn.room?.name && powerSpawn.room.name !== roomName)) return false;
    return typeof powerSpawn.isActive !== "function" || powerSpawn.isActive();
}

function opfContext(flag) {
    const parts = typeof flag?.getNameSplit === "function" ? flag.getNameSplit() : null;
    if (!Array.isArray(parts) || parts[0] !== "OPF" || !parts[1]
        || (flag.name && ![`OPF${parts[1]}`, `OPF_${parts[1]}`].includes(flag.name))) return;
    const pc = Game.powerCreeps?.[parts[1]];
    if (!pc || pc.my === false || (pc.name && pc.name !== parts[1])
        || (pc.memory?.role && pc.memory.role !== "OPF")) return;

    const flagRoom = flag.room;
    const roomName = flag.pos?.roomName || flagRoom?.name;
    if (!roomName || flagRoom?.my !== true || (flagRoom.name && flagRoom.name !== roomName)
        || (pc.memory?.roomName && pc.memory.roomName !== roomName)) return;

    const localShard = Game.shard?.name
        || (typeof LOCAL_SHARD_NAME !== "undefined" ? LOCAL_SHARD_NAME : undefined);
    const pcShard = pc.shard
        || (typeof LOCAL_SHARD_NAME !== "undefined" ? LOCAL_SHARD_NAME : localShard);
    if (localShard && pcShard && localShard !== pcShard) return;

    const room = pc.ticksToLive
        ? (typeof pc.mainRoom === "function" ? pc.mainRoom() : undefined)
        : ((typeof pc.mainRoom === "function" && pc.mainRoom()) || flagRoom);
    if (!room || room.my === false || (room.name && room.name !== roomName)) return;
    const powerSpawn = room.powerSpawn;
    const flagPowerSpawn = flagRoom.powerSpawn;
    if (!ownedPowerSpawn(powerSpawn, roomName) || !ownedPowerSpawn(flagPowerSpawn, roomName)
        || (powerSpawn.id && flagPowerSpawn.id && powerSpawn.id !== flagPowerSpawn.id)) return;
    return {pc, room, powerSpawn, roomName};
}

function queueRenewal(pc) {
    pc.memory ||= {};
    if (!Array.isArray(pc.memory.tasks)) pc.memory.tasks = [];
    const tasks = pc.memory.tasks;
    const renewals = tasks.filter(task => task?.taskName === "renewMainRoom").length;
    if (renewals === 1 && tasks.at(-1)?.taskName === "renewMainRoom") return;
    if (renewals) pc.memory.tasks = tasks.filter(task => task?.taskName !== "renewMainRoom");
    pc.addRenewMainRoomTask();
}

function renewDuringMinCpu(pc, powerSpawn) {
    // The ordinary PowerCreep task loop is paused under MIN_CPU. Keep its
    // recoverable work on the stack, but do not queue a renew task it cannot run.
    if (pc.memory?.tasks?.some(task => task?.taskName === "renewMainRoom"))
        pc.memory.tasks = pc.memory.tasks.filter(task => task?.taskName !== "renewMainRoom");
    if (pc.pos?.isNearTo?.(powerSpawn) && typeof pc.renew === "function") {
        const result = pc.renew(powerSpawn);
        if (result !== ERR_NOT_IN_RANGE) return;
    }
    pc.moveTo?.(powerSpawn, {reusePath:25});
}

let pro = {
    getPowerCreep(room, flag) {
        if (!flag) flag = ManagerFlags.getFlagsByPrefix("OPF").filter(e => e.pos.roomName == room.name).head()
        if (flag) {
            let pc = Game.powerCreeps[flag.getNameSplit()[1]]
            if (!pc || !pc.ticksToLive || LOCAL_SHARD_NAME != (pc.shard || LOCAL_SHARD_NAME))
                return;
            return pc;
        }
    },
    getPowerFactoryLevel(room, flag) {
        let pc = pro.getPowerCreep(room, flag)
        if (!pc) return undefined
        let power = pc.powers[PWR_OPERATE_FACTORY]
        if (power)
            return power.level
    },
    execRoom(flag) {
        // Game.powerCreeps.OPF1.memory = {role: "OPF",roomName:flag.pos.roomName,tasks:[]}
        // 提示日志按旗节流（每 300 tick 一条）：房间失视野/RCL<8 期间
        // 这些分支每 3 tick 刷一条，无限刷屏烧 CPU
        let hint = msg => {
            if (Game.time - (flag.memory.lastHintTick || 0) > 300) {
                flag.memory.lastHintTick = Game.time;
                Logger.log("FactoryPC", flag.name + ": " + msg)
            }
        };
        let room = flag.room;
        if (!room || !room.my) return hint("不是自己的房间")
        if (!room.powerSpawn) return hint("没有 PowerSpawn")
        const context = opfContext(flag);
        if (!context) return hint("OPF 旗子与本房 PowerCreep/PowerSpawn 不匹配")
        const {pc, room: mainRoom, powerSpawn, roomName} = context;
        const evacuating = !!global.StationDefense?.nukeEvacActive?.(mainRoom);
        // spawnCooldownTime is the timestamp when spawning becomes available.
        if (!pc.ticksToLive) {
            if (!evacuating && (!pc.spawnCooldownTime || pc.spawnCooldownTime <= Date.now()))
                pc.spawnPowerCreep(powerSpawn, "OPF", roomName)
            return;
        }
        // Renewal has priority over the idle parking, ops collection and all
        // ordinary power work. In normal mode this pushes one resumable task to
        // the top; MIN_CPU executes the intent here because execLastTask is paused.
        if (!evacuating && typeof pc.needRenewInRoom === "function" && pc.needRenewInRoom()) {
            if (typeof MIN_CPU !== "undefined" && MIN_CPU) renewDuringMinCpu(pc, powerSpawn);
            else queueRenewal(pc);
            return;
        }
        // MIN_CPU pauses the PC task executor. Maintain storage directly
        // without replacing suspended source/boost tasks or evacuation orders.
        if (global.MIN_CPU && Game.shard?.name==="shard3" && !evacuating
            && mainRoom.storage && pc.needOpStorage?.(mainRoom.storage)) {
            const storage=mainRoom.storage;
            if (pc.pos.inRangeTo(storage,3)) pc.usePower(PWR_OPERATE_STORAGE,storage);
            else pc.moveTo(storage,{range:3,reusePath:15,maxRooms:pc.room.name===mainRoom.name?1:2});
            return;
        }
        // **先把免费的 ops 生成用了**（瞬时、不占任务栈）：ops 归零的 PC 多半
        // 就是因为所在房 ops < 200、needGetOps 永远轮不到，而 GENERATE_OPS 本可白产。
        if (pc.needGenerateOps()) pc.generateOps();
        if (mainRoom.name === "W31N55" && Game.shard?.name === "shard3"
            && pc.serviceReliefSpawn?.(mainRoom)) return;
        // needPower 纯读；会改任务栈的停车抢占分支要么提前 return 要么不进 isFree 链，两处可安全复用同一结果。
        let factoryNeedsPower = !!(global.StationFactory && mainRoom.factory
            && pc.powers[PWR_OPERATE_FACTORY] && StationFactory.needPower(mainRoom));
        // 工厂卡在 produce + !powered 时，PC 可能正停在 goToNearPop（停车）上，
        // 导致 needPower 永远轮不到。停车可以稍后再做，先把工厂的电补上。
        // （E53S21 hydraulics 曾因此 16k tick 不推进；2026-10-18）
        if (factoryNeedsPower) {
            let head = pc.headTask && pc.headTask();
            if (head && head.taskName == "goToNearPop") {
                pc.popTask();
                if (pc.isFree()) {
                    pc.addTask(UtilsTask.task(mainRoom.factory, "OpFactory"));
                    return;
                }
            }
        }
        if (pc.isFree()) {
            let obj = undefined
            if (pc.needGetOps()) pc.getRoomOps();
            else if (obj = pc.needOpExt()) pc.addTask(UtilsTask.task(obj, "OpExt"))
            else if (mainRoom.storage && (obj = pc.needOpStorage(mainRoom.storage))) pc.addTask(UtilsTask.task(obj, "OpStorage"))
            else if (obj = pc.needOpSource()) pc.addTask(UtilsTask.task(obj, "OpSource"))
            else if (obj = pc.needOpSpawn()) pc.addTask(UtilsTask.task(obj, "OpSpawn"))
            else if (obj = pc.needOpTower()) pc.addTask(UtilsTask.task(obj, "OpTower"))
            else if (factoryNeedsPower) pc.addTask(UtilsTask.task(mainRoom.factory, "OpFactory"))
            else if (obj = pc.needOpPowerSpawn()) pc.addTask(UtilsTask.task(obj, "OpPowerSpawn"))
            // else if (obj = pc.needOpLab()) pc.addTask(UtilsTask.task(obj, "OpLab"))
            else if (obj = pc.needOpMineral()) pc.addTask(UtilsTask.task(obj, "OpMineral"))
            else if (pc.needSaveOps()) pc.saveRoomOps();
            else if (Game.time % 60 == 0 || pc.room.getHostileCreeps().length) {
                let obj = mainRoom.storage || mainRoom.terminal || mainRoom.powerSpawn
                if (obj) pc.addTask(UtilsTask.task(obj, "goToNearPop"));
            }
        }
    },
    exec() {
        if (global.taskDispatchThrottle !== false && Game.time % 3 != 0) return;
        ManagerFlags.getFlagsByPrefix("OPF")
            .forEach(flag => HelperError.catchError(() => pro.execRoom(flag)));
    }
}


global.StrategyFactoryPowerCreep = pro;
