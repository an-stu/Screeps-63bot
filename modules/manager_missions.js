/**
 * mission {
 *     ttl :  time to live,
 *     func: exec function,
 *     data :{
 *          creepName,creepMmeory,……
 *     } ,
 * }
 */

let TTL = 5000 // 大概4小时

// return true if success else false （py写多了)
global.missionFunc = { //被crossShard引用 ，相当于交叉依赖了
    test (data) {
        log("test        ",data)
        return true;
    },
    setCreepMemory (data) {
         let creep = Game.creeps[data.name]
        if(creep){
            creep.memory = data.memory;
            return true;
        }
        return false;
    },
    /**
     * @param data : {spawnRoom:String,targetRoomName:String,body:[MOVE],role:String,tasks:[]}
     */
    spawnCreepCressShard (data) {
        // Only opt-in keeper flags share a pool. Never probe trySpawn on a
        // busy room: its spawnFailure would block local roles for this tick.
        if (data.role==="raL1" && Array.isArray(data.keeperRooms)) {
            // A previous order can still be boosting or walking to the
            // portal when the destination shard requests relief again.
            // Acknowledge that order, keeping different flags independent.
            if (data.flagName && Object.values(Game.creeps).some(c=>{
                const tasks=c.memory?.tasks;
                return c.memory?.role==="raL1" && tasks?.[0]?.id===data.flagName
                    && (tasks[0].nodeSlot||0)===(data.nodeSlot||0)
                    && (c.spawning || c.ticksToLive>300)
                    && tasks.some(t=>t.taskName==="moveCrossShardByPath");
            })) return true;
            const cost=Utils.getBodyEnergyNeed(data.body);
            const choices=[];
            for (const name of new Set(data.keeperRooms)) {
                const r=Game.rooms[name];
                if (!r?.my || r.spawnFailure || r._siege || r._keeperSent || r.controller?.level!==8) continue;
                const idle=r.spawn.filter(s=>!s.spawning && !r.spawnedMap?.[s.id] && s.isActive()).length;
                const energy=r.currentEnergyAvailable ?? r.getEnergyAvailable();
                if (idle<2 || energy<cost+2000 || (r.storage?.store.energy||0)<30000) continue;
                if (data.keeperBoosts && !StationLab.boostAble(r,data.keeperBoosts)) continue;
                choices.push({r,idle,energy});
            }
            choices.sort((a,b)=>b.idle-a.idle || b.energy-a.energy);
            for (const {r} of choices) {
                const name=StationHive.trySpawn(r,data.targetRoomName,data.body,data.role,data.tasks);
                if (name) {
                    r._keeperSent=true;
                    return name;
                }
            }
            return false;
        }
        let room = Game.rooms[data.spawnRoom]
        // log(data)
        if(!room||!room.my){
            Logger.log("Missions", Game.shard.name+ " " +data.spawnRoom+" is not yours")
            return true;
        }
        return StationHive.trySpawn(room, data.targetRoomName, data.body, data.role, data.tasks);
    },
    createSpawnFlagCressShard (data) {
        WarTeamFlag.createSpawnFlag(data)
        return true;
        // Memory.flags[data.flagName] = data.memory
    },
    /** 跨 shard claim 成功后，由 target shard 通知出发 shard 摘旗。
     *  旗子已不存在也算完成，避免 mission 在 TTL 内反复重试。 */
    removeFlag (data) {
        let flag = Game.flags[data.name]
        if (flag) flag.remove()
        return true;
    },
    /** {path:"creeps.xxxx.pos",data:{x:1,y:1,z:1}}
     * {path:"creeps.["xxxx"].pos",data:{x:1,y:1,z:1}}
     * @param data
     */
    setMemoryWithPath(data){
        // 安全写入：不再使用 eval 执行远端可控字符串
        let segments = [];
        (data.path || "").split(".").forEach(part => {
            let m = part.match(/^\["([^"]+)"\]$/);
            if (m) segments.push(m[1]);
            else if (part) segments.push(part);
        });
        if (!segments.length) return false;
        let node = Memory;
        for (let i = 0; i < segments.length - 1; i++) {
            let key = segments[i];
            if (key == "__proto__" || key == "constructor" || key == "prototype") return false;
            if (node[key] === undefined || node[key] === null) node[key] = {};
            node = node[key];
        }
        let last = segments[segments.length - 1];
        if (last == "__proto__" || last == "constructor" || last == "prototype") return false;
        node[last] = data.data;
        return true;
    },
    // /**
    //  * @param data : {fromRoomName:String,toRoomName:String,resType:ResourceConstant,amount:number}
    //  */
    sendRes (data){
        // data = {fromRoomName:fromRoomName,toRoomName:toRoomName,resType:resType,amount:amount}
        let from = Game.rooms[data.fromRoomName]
        if(from&&from.my){
            let terminal = from.terminal;
            // let resType = data.resType;
            if(terminal){
                // 原来这里维护 terminal._need_hold "预留"：只写不读且挂在每 tick
                // 重建的 terminal 对象上（跨 tick 无效），从未生效——已删除。
                // 真正的在途量管控应由消费方读 Memory 实现（待需要时再做）。
            }
            if(terminal&&from.terminal.cooldown==0){
                let want = Math.min(from.terminal.store[data.resType],data.amount);
                if(want&&(want==data.amount||want>=3000)){
                    // Terminal 始终用 energy 支付交易成本。发送 energy 时本体
                    // 和成本共享库存；发送其他资源时只检查独立的 energy 库存。
                    let energy = from.terminal.store[RESOURCE_ENERGY] || 0;
                    let affordable = amount => {
                        let cost = Game.market.calcTransactionCost(amount, data.fromRoomName, data.toRoomName);
                        return data.resType == RESOURCE_ENERGY ? amount + cost <= energy : cost <= energy;
                    };
                    let low = 0, high = want;
                    while(low < high){
                        let mid = Math.ceil((low + high) / 2);
                        if(affordable(mid)) low = mid;
                        else high = mid - 1;
                    }
                    let cnt = low;
                    if(cnt && (cnt==data.amount || cnt>=3000)){
                        let code = from.terminal.send(data.resType,cnt,data.toRoomName)
                        // Logger.log("Missions", code)
                        if(code==OK){
                            data.amount -= cnt;
                            if(!data.amount)return true;
                        }
                    }
                }
            }
        }
        return false;
    }
}


global.missionCallBack = { //被crossShard引用 ，相当于交叉依赖了
    testCallBack(data){
        log("testCallBack",data)
    },
    setFlagMemory (data) {
        let flag = Game.flags[data.flagName]
        if(flag){
            for(let t in data.flagMemory){
                flag.memory[t] = data.flagMemory[t];
            }
            return true;
        }
        return false;
    },
}

let pro={
    isBuilderAid(mission) {
        return mission?.func === "spawnCrossShardBuilder"
            || (mission?.func === "spawnCreepCressShard" && mission.data?.role === "worker");
    },
    runMission(missions, id, mission) {
        if (missions[id] !== mission || !missionFunc[mission.func]?.(mission.data)) return;
        if (mission.callBack) {
            const callback = missionCallBack[mission.callBack];
            if (callback) callback(mission.data);
            else Logger.log("Missions", "no callBack name : " + mission.callBack);
        }
        delete missions[id];
    },
    getTaskId (){
        Game._mission_cnt = ( Game._mission_cnt || 0 ) + 1;
        return Game.time +"_"+ Game._mission_cnt;
    },
    addMission(data,id){
        Memory.missions = Memory.missions || {};
        Memory.missions[id?id:pro.getTaskId()] = data;
    },
    init() {
        if(Memory.missions instanceof Array) Memory.missions = {}
        let missions  = (Memory.missions = Memory.missions || {});
        if(!Object.keys(missions).length)return;

        Object.entries(missions).forEach(l=>{
            let id = l[0];
            let e = l[1];
            HelperError.catchError(()=>{
                e.ttl = e.ttl===undefined ? TTL:e.ttl-1;
                if(!e.ttl)delete missions[id];
                else if(pro.isBuilderAid(e)) StationHive.deferSpawn("aid", () => pro.runMission(missions, id, e));
                else pro.runMission(missions, id, e);
            },"mission in : "+id)
        })
    },

};

global.sendRes = function(fromRoomName,toRoomName,resType,amount) {
    let data = {data: {fromRoomName:fromRoomName,toRoomName:toRoomName,resType:resType,amount:amount}, func:'sendRes'}
    pro.addMission(data)
    return 0;
};

global.ManagerMissions = pro;
