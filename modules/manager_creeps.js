global.ROLE_PRIORITY= {
    "team":50,
    "raL1":50,
    "atk2":50,
    "heal2":50,
    // ⚠️ 负值 = bucket 低于 MIN_CPU 阈值时**也冻掉**（见 ROLE_PRIORITY_ALLOWED）。
    //
    // shard3 资源爬由主循环单独放行，低桶仅收紧派遣。
    "PBer":-1,
    "PBCarrier":-1,
    "defenser":10,
    "harDeposits":-1,
    "carrierDeposits":-1,
    "depositDefender":10,
    "depositRangedGuard":10,
    "carrier":1,
    "harvestEnergyKeeper":1,
    "worker":-5,
    "upgrader":-10,
}

/**
 * MIN_CPU 紧急模式下该角色是否继续执行。
 *
 * 语义：**只有被显式写成负数的角色才停**。未列出的角色（reserver、
 * harvestMineralKeeper、outerHarvestEnergyCarrier、minRoomWorker、pillager 等
 * 经济命脉）照常运行。原实现用 `ROLE_PRIORITY[role] > 0` 判断，未列出的角色是
 * `undefined > 0 === false`，会被静默冻死且没有任何日志。
 */
global.ROLE_PRIORITY_ALLOWED = role => {
    let priority = ROLE_PRIORITY[role];
    return priority === undefined || priority > 0;
};





let pro={
    _time:0,
    otherCreeps:[],
    checkPowerCreepRoomPowered(){
        pro.getAllAlivePowerCreeps().filter(pc=>pc.isFree()).forEach(pc=>{
            let room = pc.mainRoom()
            if(room&&room.my&&!room.controller.isPowerEnabled){
                let tasks = [UtilsTask.task(room.controller,"roomPowerEnable")]
                pc.addTask(tasks)
            }
        })
    },
    powerCreepsGenerateOps(){
        pro.getAllAlivePowerCreeps().forEach(pc=>{
            let pcPower = pc.powers[PWR_GENERATE_OPS]//
            if(pcPower&&!pcPower.cooldown){
                // effect 数组与 level 平行（0~4）：[1,2,4,6,8]，cooldown 固定 50。
                // 两次踩坑记录：
                //   · 原始 `effect[level-1]`：level 0 取 effect[-1] = undefined ⇒ 该 PC 永不产 ops；
                //   · 10-24 的审查修复改成 `effect[level]`：**level 5 取 effect[5] = undefined**，
                //     恰好杀死了所有 5 级 PC（实测 4 只 5 级 PC ops=0、4 级的 7 只一直正常）。
                // 正确写法：按数组长度夹住下标，任何等级都能取到当档产量。
                let opsCnt = POWER_INFO[PWR_GENERATE_OPS]
                    .effect[Math.min(pcPower.level, POWER_INFO[PWR_GENERATE_OPS].effect.length - 1)]
                let freeCap = pc.store.getFreeCapacity(RESOURCE_OPS)
                // 随身「够用就行」（用户 2026-12-18）：到 OPS_MAX_CARRY_CNT 就停，
                // 不再把 PC 灌到容量满（P0 容量 1900 时 freeCap=0 → 永不产 ops）；
                // 多余部分由 OPF 的 needSaveOps/saveRoomOps 存回 storage。
                let storeOps = pc.store[RESOURCE_OPS] || 0
                if(freeCap>=opsCnt && storeOps < OPS_MAX_CARRY_CNT){
                    pc.usePower(PWR_GENERATE_OPS)
                }
            }
        })
    },
    getAllAlivePowerCreeps(){
        if (!Game._alivePowerCreeps) {
            let powerCreeps = Game._coreObjects ? Game._coreObjects.powerCreeps : Object.values(Game.powerCreeps);
            Game._alivePowerCreeps = powerCreeps.filter(pc => pc.ticksToLive && LOCAL_SHARD_NAME == (pc.shard || LOCAL_SHARD_NAME));
        }
        return Game._alivePowerCreeps;
    },
    init(){

        if(!Memory.powerCreeps)Memory.powerCreeps = {}
        let powerCreeps = Game._coreObjects ? Game._coreObjects.powerCreeps : Object.values(Game.powerCreeps);
        for(let pc of powerCreeps)//清理pc内存 如果已经死了 或者跨shard了
            if(!pc.ticksToLive
                ||LOCAL_SHARD_NAME!=(pc.shard||LOCAL_SHARD_NAME)) // 私服没有 pc.shard ，坑B dev
                delete Memory.powerCreeps[pc.name];

        for(let pcName in Memory.powerCreeps)
            if(!Game.powerCreeps[pcName])
                delete Memory.powerCreeps[pcName];

        // 电源开启与 GENERATE_OPS 都是分钟级状态，没必要每 tick 把全部 PC
        // 扫一遍；错峰检查只带来最多几 tick 延迟。
        if (Game.time % 10 === 0) pro.checkPowerCreepRoomPowered();
        if (Game.time % 5 === 0) pro.powerCreepsGenerateOps();

        pro.otherCreeps = [];
        let creeps = {};
        // 死爬内存只有本管理器读取，按 5 tick 清理可省掉每 tick 300+ 次查找，
        // 残留最多 4 tick 的少量记忆。
        if (Game.time % 5 === 0) {
            for (let name in Memory.creeps) {
                if (!Game.creeps[name]) delete Memory.creeps[name];
            }
        }
        for (let name in Game.creeps) {
            let creep = Game.creeps[name];
            let creepMemory = Memory.creeps[name];
            if (!creepMemory || !creepMemory.tasks) {
                // 跨分片到达的爬由 shard manager 负责写入真正的任务。原来这里是
                // `delete Game.creeps[name]; continue;`，三个问题：
                //   1. pro.init() 里的 getTickObjects() 已经生成了 Game._coreObjects
                //      快照，删除对后面的执行阶段毫无影响，pro.exec() 照样会跑到它；
                //   2. memory.tasks 仍是 undefined，execRegFun（for...of undefined）
                //      与 execLastTask（.length）每 tick 抛 TypeError，被 runEach
                //      捕获后白烧 CPU 并污染 codeHealth.errorCount；
                //   3. delete 引擎提供的 Game.creeps 对象属未定义行为。
                // 改成补齐最小内存让它安全空转，真正的任务仍由 shard manager 写入。
                if (!creepMemory) creepMemory = Memory.creeps[name] = {};
                creepMemory.tasks = creepMemory.tasks || [];
                creepMemory.role = creepMemory.role || "crossShardPending";
            }
            let roomName = creepMemory.roomName;
            let groupName = !name.startsWith("!") && roomName ? roomName : "global";
            (creeps[groupName] || (creeps[groupName] = [])).push(creep);
            // 受伤标记：StationTower 的「受伤扫描」在 0.78.38 之后只在**本房**
            // 最近见过敌人时才跑，但外矿战斗全部发生在外矿房 —— 主房永远不会
            // 因此打上 lastHostileTimeMap，带伤回城的 keeper / 防守爬 / 搬运爬
            // 一只都奶不到（用户 10-04 报告）。这里在「每 tick 本来就要遍历
            // 全部 Game.creeps」的循环里顺手记一下哪个房间有己方受伤爬，塔按
            // 这个标记决定扫不扫：成本只有一次 hits 比较，而且对伤害来源
            // （外矿 keeper、invader、摔落……）完全免疫。
            if (creep.hits < creep.hitsMax) {
                let p = creep.pos;
                if (p && Game.rooms[p.roomName]) {
                    (Game._injuredRoomTick || (Game._injuredRoomTick = {}))[p.roomName] = Game.time;
                }
            }
        }
        for (let groupName in creeps) {
            if (groupName == "global") pro.otherCreeps = creeps[groupName];
            else if (Game.rooms[groupName]) Game.rooms[groupName].setCreepsList(creeps[groupName]);
        }
    },
    /**=
     * @param bodySet :{ [MOVE]: 8, [WORK]: 15, [CARRY]: 2} | [ [MOVE,8] ,[WORK,9] ,[MOVE,1] ]
     * @return {[]|*[]}
     */
    calcBodyPart(bodySet) {
        if(bodySet.length){
            let ls = []
            bodySet.forEach(e=>{
                for(let i=0;i<e[1];i++){
                    if(e[0] instanceof Array){
                        ls.push(...pro.calcBodyPart(e[0]))
                    }else
                        ls.push(e[0])
                }
            })
            return ls
        }
        // 把身体配置项拓展成如下形式的二维数组
        // [ [ TOUGH ], [ WORK, WORK ], [ MOVE, MOVE, MOVE ] ]
        const bodys = Object.keys(bodySet).map(type => Array(bodySet[type]).fill(type));
        // 把二维数组展平
        return [].concat(...bodys)
    },
    getBodyEnergyNeed(body){
        let need=0;
        body.forEach(e=>{if(BODYPART_COST[e])need+=BODYPART_COST[e]});
        return need;
    },

};


global.ManagerCreeps = pro;
