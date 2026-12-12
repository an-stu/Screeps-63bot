// Quick flags share the same queue, preparation and combat lifecycle.
// Keep all TOUGH in front and HEAL behind MOVE. The persistent r4 template
// must not accumulate requests while an earlier wave is still spawning.
const quickBodies = {
    assault: () => ({[TOUGH]:10, [ATTACK]:30, [MOVE]:10}),
    // A T3 pair must withstand a focus switch onto either member. With
    // 10 TOUGH, 3600 raw becomes 1267 HP, below a 30 HEAL direct heal.
    medic: () => ({[TOUGH]:10, [MOVE]:10, [HEAL]:30}),
    breach: () => ({[TOUGH]:10, [WORK]:30, [MOVE]:10}),
    ranger: () => ({[TOUGH]:10, [RANGED_ATTACK]:15, [MOVE]:10, [HEAL]:15}),
    solo: () => ({[TOUGH]:11, [RANGED_ATTACK]:6, [MOVE]:10, [HEAL]:23}),
};
const waves = {
    a4: ["assault", "medic", "breach", "medic"],
    a2: ["assault", "medic"],
    w2: ["breach", "medic"],
    r4: ["ranger", "ranger", "ranger", "ranger"],
    r1: ["solo"],
};

function enqueue(template) {
    const source = Game.flags[template];
    if (!source?.room?.my || !Game.flags.targetRoom) return;
    const roles = waves[template];
    const suffix = Game.time + "_" + template;
    const queue = "spawnTeam_" + source.room.name + "_" + suffix;
    const control = (roles.length === 4 ? "f4team_" : "f2team_") + suffix;
    const spawnList = roles.map(role => pro.getCreepSpawnUnit(control,
        ManagerCreeps.calcBodyPart(quickBodies[role]()), [], 2));
    if (source.pos.createFlag(control) !== control) return;
    Memory.flags[control] = {expectedSize:roles.length, createdAt:Game.time, requireFullT3:true};
    if (source.pos.createFlag(queue) !== queue) {
        Memory.flags[control].boostFailedAt = Game.time;
        return;
    }
    Memory.flags[queue] = {createdAt:Game.time, spawnList, requiredT3Flag:control};
    if (template !== "r4") source.remove();
}

function runQuickTeam(flag, size, targets) {
    const mem = flag.memory;
    // Keep the failed control flag until every spawned member has seen
    // the cancellation, including teammates still queued at the lab.
    if (mem.boostFailedAt) {
        if (Game.time > mem.boostFailedAt + CREEP_LIFE_TIME) flag.remove();
        return;
    }
    if (mem.createdAt + FLAG_TTL < Game.time
        || (mem.creeps?.length >= (mem.expectedSize || size)
            && !mem.creeps.some(id => Game.getObjectById(id)))) {
        flag.remove();
        return;
    }
    if (targets.length) flag._targets_select = targets;
    // New waves wait for every active Lab task to finish. A deployed wave
    // retains its orders on casualties. Old flags have no expectedSize.
    if (mem.expectedSize && !mem.fullT3Ready) {
        if (flag._creeps?.length !== mem.expectedSize) {
            if (mem.creeps?.some(id => !Game.getObjectById(id))) mem.boostFailedAt = Game.time;
            return;
        }
        mem.fullT3Ready = true;
    }
    // Damage sets the same tick's avoidance and filters non-combat tasks.
    ManageTeam.execCalDamage(flag);
    const ready = flag._creeps?.length >= (mem.fullT3Ready ? 1 : 2);
    if (flag.room?.my && ready && Game.flags.targetRoom) {
        flag.setPosition(Game.flags.targetRoom.pos);
    }
    if (ready || !flag.room?.my) ManageTeam.execCalTarget(flag);
}

function runQuickFlags(targets) {
    if (Game.time % 3 === 0) { enqueue("a4"); enqueue("w2"); }
    enqueue("a2");
    enqueue("r1");
    const r4 = Game.flags.r4;
    if (r4?.room && Game.time % 300 === 0 && !pro.hasPendingSpawnTeam(r4.room.name)) enqueue("r4");
    for (const flag of ManagerFlags.getFlagsByPrefix("f4team")) runQuickTeam(flag, 4, targets);
    for (const flag of ManagerFlags.getFlagsByPrefix("f2team")) runQuickTeam(flag, 2, targets);
}

global.FLAG_TTL = 1500*2


let pro = {
    hasPendingSpawnTeam(roomName) {
        return ManagerFlags.getFlagsByPrefix("spawnTeam").some(flag =>
            flag.pos.roomName == roomName
            && Array.isArray(flag.memory && flag.memory.spawnList)
            && flag.memory.spawnList.length > 0);
    },
    /**
     *
     * @param flagName
     * @param body [Body]
     * @param backTasks []
     * @param boost {false, 0,1,2}
     * @return {{body: *, tasks: [*]}}
     */
    getCreepSpawnUnit(flagName, body , backTasks = [] , boost= false, boostOptions){
        let out = {
            body:body,
            tasks:[UtilsTask.taskData("doNothing","registerFlag1t",{id:flagName})].concat(backTasks)
        }
        // Logger.log("WarFlag", boost)
        if(boost!==false){
            out.tasks.push(StationLab.generatorBoostFightBodyTask(body,boost,undefined,boostOptions).head())
        }
        return out
    },
    /**
     * 创建一个省爬任务
     * @param memory : {spawnList:[SpawnUnit],roomName:String}
     * @return {boolean}
     */
    createSpawnFlag(memory){
        let targetRoomName = memory.roomName;
        let room = Game.rooms[targetRoomName];
        if(!room||!room.my){
            Logger.log("WarFlag", targetRoomName + " is not your room");
            return false;
        }
        let name = "spawnTeam_"+targetRoomName+"_"+randomId();
        room.randomPosition().createFlag(name)
        memory.createdAt = Game.time;
        Memory.flags[name] = memory
    },
    exec (){


        ManagerFlags.getFlagsByPrefix("spawnTeam").forEach(flag=>{
            SpawnTeam.exec(flag)
        })


        let targets = []
        ManagerFlags.getFlagsByPrefix("target").forEach(flag=>{
            if(flag.room)targets.push(...flag.pos.lookFor(LOOK_STRUCTURES))
        })


        runQuickFlags(targets);

        /**
         * team_4_123
         * team_{小队人数}_{id}
         */
        ManagerFlags.getFlagsByPrefix("team").forEach(flag=>{
            let targetss = (flag.room)?flag.pos.lookFor(LOOK_STRUCTURES):[]
            if(flag._creeps&&flag._creeps.head()){
                if(!targetss.length)targetss = targets.filter(e=>e.room.name==flag._creeps.head().room.name&&flag.room&&flag.room.name==e.room.name)
                // if(flag._creeps.head().room.name=="W20S40"){
                //     if(Game.flags.target_A)flag.setPositionNextTick(Game.flags.target_A.pos)
                // }
            }
            if(targetss.length) flag._targets_select = targetss
            let split = flag.getNameSplit()
            let teamNum = parseInt(split[1])// 小队里面有多少人

            if(!flag.memory.ttl)flag.memory.ttl = Game.time+FLAG_TTL;
            if(flag.memory.ttl<Game.time)flag.remove(); // 超时删除

            if(flag.memory.setPos){
                let p = flag.memory.setPos
                flag.memory.setPos = undefined
                flag.setPosition(new RoomPosition(p.x,p.y,p.roomName))
            }

            if (flag.memory.requireFullT3 && !flag.memory.fullT3Ready) {
                if (flag.memory.boostFailedAt || flag._creeps?.length !== teamNum) return;
                flag.memory.fullT3Ready = true;
            }
            if (flag.memory.creeps) {
                ManageTeam.execCalDamage(flag)
                if(flag.memory.creeps.length >= teamNum) {
                    flag._exec_cal_damage = true
                }
                // if (flag.memory.creeps.length >= teamNum && !flag.memory.creeps.find(id => Game.getObjectById(id)))  // 全死光了
                //     flag.remove();
            }
        })

        let roomMap = {}
        ManagerFlags.getFlagsByPrefix("team").forEach(flag=>{
            if (flag._creeps&&flag._exec_cal_damage&&flag._avoidObj) {
                if(!roomMap[flag.pos.roomName])
                    roomMap[flag.pos.roomName] = [];
                roomMap[flag.pos.roomName].push(...flag._avoidObj)
            }
        })
        
        _.keys(roomMap).forEach(k=>{
            let rampartArea = WarCache.getRampartArea(k)
            roomMap[k]=_.uniq(roomMap[k]).filter(e=>rampartArea.get(e.pos.x,e.pos.y)>3)
        })

        ManagerFlags.getFlagsByPrefix("team").forEach(flag=>{
            WarTeamControl.exec(flag)
            if (flag._creeps&&flag._exec_cal_damage) {
                flag._support_hostile = roomMap[flag.pos.roomName]
                ManageTeam.execCalTarget(flag)
            }
        })
    }
}


global.WarTeamFlag = pro;
