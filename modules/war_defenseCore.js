// Mobile defense and stationary sentries share StationTower's decision.
// A successful spawn reserves its own slot by name until registration
// supplies a creep id. An unavailable second spawn must not stall the pair.
function reserveDefender(flag, slot, makeBody, register, task) {
    const room = flag.room, mem = flag.memory;
    const id = mem[slot];
    const current = id && Game.getObjectById(id);
    if (current && current.memory.tasks?.some(t => t.regFun === register && t.flagName === flag.name)) return;
    if (id) delete mem[slot];
    const key = slot + "Pending";
    const pending = mem[key];
    if (pending) {
        if (pending.tick === Game.time || Game.creeps[pending.name] ||
            room.spawn.some(s => s.spawning?.name === pending.name)) return;
        delete mem[key];
    }
    if (room.spawnFailure || !room.spawn.some(s => !s.spawning && !room.spawnedMap?.[s.id] && s.isActive())) return;
    const body = makeBody();
    if ((room.currentEnergyAvailable ?? room.energyAvailable) < Utils.getBodyEnergyNeed(body)) return;
    const boost = StationLab.getFightBodyResMap(body, 2);
    if (!StationLab.boostAble(room, boost)) return;
    const tasks = [
        UtilsTask.taskData("doNothing", register, {flagName:flag.name}),
        UtilsTask.taskData(task, "registerFlag1t", {flagName:flag.name}),
        ...StationLab.generatorBoostResTask(boost, undefined, {requireFullT3:true}),
    ];
    const name = StationHive.trySpawn(room,room.name,body,"team",tasks);
    if (name) {
        mem[key] = {name, tick:Game.time};
        (room._boost_need ||= []).unshift(boost);
    }
}

Creep.prototype.registerDefenseAttacker = function (){
    let headTask = this.headTask();
    let flag = Game.flags[headTask.flagName];
    if(flag) {
        flag.memory.attacker = this.id;
        delete flag.memory.attackerPending;
    }
}
Creep.prototype.registerDefenseHealer = function (){
    let headTask = this.headTask();
    let flag = Game.flags[headTask.flagName];
    if(flag) {
        flag.memory.healer = this.id;
        delete flag.memory.healerPending;
    }
}

Creep.prototype.defenseAttacker=function () {
    let task= this.headTask();
    let flag = Game.flags[task.flagName];
    if(flag && (flag.memory.changeTime||0)+300<Game.time && !this.pos.isEqualTo(flag.pos)){
        flag.setPosition(this.pos)
        flag.memory.changeTime=Game.time
    }
    // 单参比较器恒返回正数：排序结果由引擎实现决定。按血量升序才是意图。
    let target = this.pos.findInRange(FIND_HOSTILE_CREEPS,1).sort((a,b)=>a.hits-b.hits).head()
    if(target&&this.room.my){
        // Creep tasks run after StationTower. Never replace a sentry heal with this legacy volley.
        if(this.room._towerCombatTick !== Game.time && !this.room._meleeDefenseFocus && !this.room.controller?.safeMode
            && this.room._meleeDefenseHealTick!==Game.time) this.room.tower.forEach(e=>e.attack(target))
        this.moveTo(target);
        // 旗可能已被 exec 删除（房间不可见/敌情消失 200 tick），41 行有
        // flag 守卫而这里没有——补上，否则敌爬路过即抛 TypeError
        let healer = flag && Game.getObjectById(flag.memory.healer)
        if(healer)healer.moveTo(this)
    }
    if(flag && (flag.memory.changeTime||0)+10<Game.time && this.pos.findInRange(FIND_HOSTILE_CREEPS,7).length){
        let targetPos = this.pos.findClosestByRange(FIND_HOSTILE_CREEPS).pos
        if(!targetPos.isBorder())flag.setPosition(targetPos)
        flag.memory.changeTime=Game.time
    }
};

Creep.prototype.defenseHealer=function () {
    // The pair's shared forecast in ManageTeam assigns its heal and move.
};

let pro={
    getBoostAttack (room){
        let totalEnergy = room.getEnergyCapacityAvailable();
        let body = [ATTACK,ATTACK,ATTACK,ATTACK,MOVE];
        let bodyEnergy = Utils.getBodyEnergyNeed(body);
        let num = 0
        for(let i=1;i*bodyEnergy<=totalEnergy;i++){
            if(num>=10)break;
            num+=1
        }
        return ManagerCreeps.calcBodyPart([[ATTACK,4*num],[MOVE,num]]);

    },
    isFullSpawn(room){
        return room.getEnergyCapacityAvailable()>=9300;
    },
    getFullBoostAttack (){
        return ManagerCreeps.calcBodyPart([[TOUGH,10],[ATTACK,30],[MOVE,10]])
    },
    getFullBoostHeal (){
        return ManagerCreeps.calcBodyPart([ [TOUGH,10],[MOVE,9],[HEAL,30],[MOVE,1]])
    },

    checkNeedDefense(room, hostiles){
        // let upgradeFlag = room.flags("defense").head()
        // if(upgradeFlag)return true;
        // if((Game.time+room.hashCode())%30!=0)return;
        if (room.level < 7 || room.controller?.safeMode) return;
        hostiles = hostiles || room.getHostileCreeps();
        let healCnt = 0;
        for(let hostile of hostiles){
            if(hostile.spawning || hostile.owner?.username === "Invader" || hostile.owner?.username === "Source Keeper")continue;
            for(let part of hostile.body){
                if(part.hits > 0 && part.type == HEAL && part.boost == "XLHO2")healCnt++;
            }
        }
        let flag  = Game.flags["defense_"+room.name];
        if(room.level==8&&healCnt>=12||(room.level==7&&healCnt>=6)){
            if(!flag)room.randomPosition().createFlag("defense_"+room.name);
            if(flag)flag.memory.lastCheck=Game.time+2000
        }
        if(flag&&flag.memory.lastCheck<Game.time)flag.remove();
    },

    exec(){
        // let t1 = Game.cpu.getUsed()
        ManagerFlags.getFlagsByPrefix("defense").forEach(flag=>{
            let room = flag.room
            // flag.room 在房间不可见时是 undefined。原写法直接 room.hashCode() 会抛
            // TypeError，被 catchError 吞掉后**其余防御旗子本 tick 全部不再处理**，
            // 而这个旗子也永远清不掉（hasAnyPrefix 恒为 true，每 tick 白发 CPU）。
            if(!room?.my) return flag.remove();
            if(global.taskDispatchThrottle !== false && (Game.time+room.hashCode())%3!=0)return;

            if (!room.getHostileCreeps().length) {
                if ((flag.memory.lastHostileTime || 0) + 200 <= Game.time) flag.remove();
                return;
            }
            flag.memory.lastHostileTime = Game.time;

            if (room.controller?.safeMode || !pro.isFullSpawn(room)) return;
            // Ranged pressure on a defended wall needs repair capacity, not
            // a second automatic pair competing for the same labs and spawns.
            if (global.MeleeDefense?.enabled?.(room) && global.StationSiege?.get(room)?.targets.length
                && room.getHostileCreeps().every(c=>!c.getActiveBodyparts(ATTACK) && !c.getActiveBodyparts(WORK))) return;
            if ((flag.memory.lastSpawnTime ?? -Infinity) + 300 > Game.time || room.flags("defenseAH").length >= 2) return;
            const name = "defenseAH_" + room.name + "_" + Game.time;
            if (room.randomPosition().createFlag(name) === name) flag.memory.lastSpawnTime = Game.time;
        })
        ManagerFlags.getFlagsByPrefix("defenseAH").forEach(flag=>{
            const room = flag.room;
            if (!room?.my) { flag.remove(); return; }
            if (!room.getHostileCreeps().length || room.controller?.safeMode) {
                flag.memory.noHostileSince ??= Game.time;
                if (Game.time - flag.memory.noHostileSince > 300) { flag.remove(); return; }
            } else {
                delete flag.memory.noHostileSince;
                reserveDefender(flag, "attacker", pro.getFullBoostAttack, "registerDefenseAttacker", "defenseAttacker");
                reserveDefender(flag, "healer", pro.getFullBoostHeal, "registerDefenseHealer", "defenseHealer");
            }
            if(flag._creeps && flag._creeps.length){
                ManageTeam.execCalDamage(flag);
                ManageTeam.execCalTarget(flag);
            }
        });
        ManagerFlags.getFlagsByPrefix("defenseRA").forEach(flag=>{
            // 清理内存
            if(!flag.memory.creeps)flag.memory.creeps = [];
            let creeps = flag.memory.creeps.map(e=>Game.getObjectById(e)).filter(e=>e)
            flag.memory.creeps = creeps.map(e=>e.id)

        });
        // log(Game.cpu.getUsed()-t1)
    }
};

global.WarDefenseCore = pro;
