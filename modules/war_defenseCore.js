/**
 * 缓存全局的 CostMatrix
 * 塔伤
 * 建筑
 */

Creep.prototype.registerDefenseAttacker = function (){
    let headTask = this.headTask();
    let flag = Game.flags[headTask.flagName];
    if(flag) {
        flag.memory.attacker = this.id
    }
}
Creep.prototype.registerDefenseHealer = function (){
    let headTask = this.headTask();
    let flag = Game.flags[headTask.flagName];
    if(flag) {
        flag.memory.healer = this.id
    }
}

Creep.prototype.defenseAttacker=function () {
    let task= this.headTask();
    let flag = Game.flags[task.flagName];
    // let healer = flag&&flag.memory.healer
    // healer = Game.getObjectById(healer)
    // this.room.tower.forEach(e=>e.heal(this))
    if(flag && (flag.memory.changeTime||0)+300<Game.time && !this.pos.isEqualTo(flag.pos)){
        flag.setPosition(this.pos)
        flag.memory.changeTime=Game.time
    }
    // 单参比较器恒返回正数：排序结果由引擎实现决定。按血量升序才是意图。
    let target = this.pos.findInRange(FIND_HOSTILE_CREEPS,1).sort((a,b)=>a.hits-b.hits).head()
    if(target&&this.room.my){
        // Creep tasks run after StationTower. Never replace a sentry heal with this legacy volley.
        if(!this.room._meleeDefenseFocus && !this.room.controller?.safeMode
            && this.room._meleeDefenseHealTick!==Game.time) this.room.tower.forEach(e=>e.attack(target))
        this.moveTo(target);
        // 旗可能已被 exec 删除（房间不可见/敌情消失 200 tick），41 行有
        // flag 守卫而这里没有——补上，否则敌爬路过即抛 TypeError
        let healer = flag && Game.getObjectById(flag.memory.healer)
        if(healer)healer.moveTo(this)
    }
    // flag.memory.changeTime= 0
    // log(flag && (flag.memory.changeTime||0)+15<Game.time && this.pos.findInRange(FIND_HOSTILE_CREEPS,7).length)
    if(flag && (flag.memory.changeTime||0)+10<Game.time && this.pos.findInRange(FIND_HOSTILE_CREEPS,7).length){
        let targetPos = this.pos.findClosestByRange(FIND_HOSTILE_CREEPS).pos
        if(!targetPos.isBorder())flag.setPosition(targetPos)
        flag.memory.changeTime=Game.time
    }
};

Creep.prototype.defenseHealer=function () {
    // let task= this.headTask();
    // let flag = Game.flags[task.flagName];
    // let attacker = flag&&flag.memory.attacker
    // attacker = Game.getObjectById(attacker)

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
        if(room.level < 7)return;
        hostiles = hostiles || room.getHostileCreeps();
        let healCnt = 0;
        for(let hostile of hostiles){
            if(hostile.owner.username == "Invader")continue;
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
            if(!room) return flag.remove();
            if(global.taskDispatchThrottle !== false && (Game.time+room.hashCode())%3!=0)return;

            if(!flag.memory.lastSpawnTime)flag.memory.lastSpawnTime=Game.time-290;

            if (!room.getHostileCreeps().length) {
                if ((flag.memory.lastHostileTime || 0) + 200 <= Game.time) flag.remove();
                return;
            }
            flag.memory.lastHostileTime = Game.time;

            if((flag.memory.lastSpawnTime||0)+300>Game.time)return;

            if(pro.isFullSpawn(room)){
                if(room.flags("defenseAH").length<2){//先出两人小队
                    room.randomPosition().createFlag("defenseAH_"+room.name+"_"+Game.time)
                    flag.memory.lastSpawnTime = Game.time
                }else{// 再出ra

                }
            }else {// 7级的策略吧
                // let attackBoostResMap = StationLab.getFightBodyResMap(pro.getBoostAttack(flag.room),2)
                // log(StationLab.boostAble(flag.room,attackBoostResMap))
            }


            // flag.
        })
        ManagerFlags.getFlagsByPrefix("defenseAH").forEach(flag=>{
            // 清掉已阵亡成员的名字。原实现只写不删：`!flag.memory.attacker` 判断的是
            // 「存过的 id」而不是「活着的爬」，于是死掉的那一半永远补不回来；而删除
            // flag 只在两人同时阵亡时发生，只死一个就留下一个僵死 flag，占住
            // room.flags("defenseAH").length<2 的位置，后续防御队再也生不出来。
            // 孵化中的爬按"存活"算（Game.spawns 的 spawning 队列里有名字），
            // 否则 150 tick 孵化期内会重复排队。
            let aliveOrSpawning = n => Game.getObjectById(n)
                || _.values(Game.spawns).some(s => s.spawning && s.spawning.name == n);
            if(flag.memory.attacker && !aliveOrSpawning(flag.memory.attacker)) delete flag.memory.attacker;
            if(flag.memory.healer && !aliveOrSpawning(flag.memory.healer)) delete flag.memory.healer;

            let room = flag.room;
            if(!room){ flag.remove(); return; }
            // 威胁消失后收摊，否则开了补员就会无限重生
            if(!room.getHostileCreeps().length){
                flag.memory.noHostileSince = flag.memory.noHostileSince || Game.time;
                if(Game.time - flag.memory.noHostileSince > 300){ flag.remove(); return; }
            }else{
                delete flag.memory.noHostileSince;
            }

            // 刚出生、register 还没跑到的空窗期：冷却窗口防止重复补员。
            // 注意不能 return，否则下面的伤害/目标计算会被一起跳过。
            // 冷却必须覆盖孵化时长（50 部件 ≈ 150 tick）：原 10 tick 冷却
            // 过期后孵化中的爬仍不在 Game.creeps/ObjectById 里，
            // `!flag.memory.attacker` 会再次排队 —— 3 个 spawn 各排一只，
            // 每旗多烧 2 份全额小队能量。
            let canSpawn = !flag.memory.noHostileSince && (flag.memory.lastSpawnTime||0)+200 <= Game.time;
            let spawned = false;
            if(canSpawn && !flag.memory.attacker){
                let body = pro.getFullBoostAttack ();
                let tasks=[
                    UtilsTask.taskData("doNothing","registerDefenseAttacker",{flagName:flag.name}),
                    UtilsTask.taskData("defenseAttacker","registerFlag1t",{flagName:flag.name}),
                    StationLab.generatorBoostFightBodyTask(body,2).head()
                ]
                spawned = !!StationHive.trySpawn(room,room.name,body,"team",tasks) || spawned;
            }
            if(canSpawn && !flag.memory.healer){
                let body = pro.getFullBoostHeal();
                let tasks=[
                    UtilsTask.taskData("doNothing","registerDefenseHealer",{flagName:flag.name}),
                    UtilsTask.taskData("defenseHealer","registerFlag1t",{id:flag.name}),
                    StationLab.generatorBoostFightBodyTask(body,2).head()
                ]
                spawned = !!StationHive.trySpawn(room,room.name,body,"team",tasks) || spawned;
            }
            if(spawned) flag.memory.lastSpawnTime = Game.time;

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
