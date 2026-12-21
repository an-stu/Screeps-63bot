/**
 boost 设计
 1.小于8级，boost的时候，停下reaction
 2.boost的时候按需分配 资源，boost结束后直接继续反应
 3.一种类型占一个格子（如果part超过100个则占用两个lab）
 4.boost的时候，一边生一边填充lab，填充lab优先级最高


 delete Game.rooms.W9N2.memory.stationLab.reacting
 */

global.LAB_REACTIONS = function (){
    let map = {}
    for(let a in REACTIONS){
        for(let b in REACTIONS[a]){
            if(!map[REACTIONS[a][b]]){
                map[REACTIONS[a][b]] = [a,b]
            }
        }
    }
    return map
} ()

// global.LAB_REACTIONS_KEYS = _.keys(LAB_REACTIONS).sort((a,b)=>a.length==b.length? REACTION_TIME[a]-REACTION_TIME[b]: a.length-b.length)
// 自定义排序
global.LAB_REACTIONS_KEYS = ["G","ZK","UL","GH","LH","OH","GH2O","LHO2","LO","KO","KH","ZO","GO","UO","UH","ZH","UHO2","KH2O","ZHO2","UH2O","KHO2","LH2O","GHO2","ZH2O","XUHO2","XZHO2","XLHO2","XUH2O","XKHO2","XKH2O","XLH2O","XGH2O","XGHO2","XZH2O"]
// log(LAB_REACTIONS_KEYS)

// 每个身体部件消耗 30 单位矿物，20 单位能量 WORK -> harvest build dismantle upgradeController
// BOOST_RES =  [
// {"harvest":["UO","UHO2","XUHO2"],
// "build":["LH","LH2O","XLH2O"],
// "dismantle":["ZH","ZH2O","XZH2O"],
// "upgradeController":["GH","GH2O","XGH2O"],
// "attack":["UH","UH2O","XUH2O"],
// "rangedAttack":["KO","KHO2","XKHO2"],
// "heal":["LO","LHO2","XLHO2"],
// "capacity":["KH","KH2O","XKH2O"],
// "fatigue":["ZO","ZHO2","XZHO2"],
// "damage":["GO","GHO2","XGHO2"]}]
global.FIGHT_BOOST_RES_MAP = {[MOVE]:"fatigue",[TOUGH]:"damage",[HEAL]:"heal",[RANGED_ATTACK]:"rangedAttack",[ATTACK]:"attack",[WORK]:"dismantle"}
global.BOOST_RES_HOLD = {
    "G":6000,
    "LH":9000,
    "GH":18000,
    "KH":9000,
    "KO":9000,
    "LO":12000,
    "GH2O":15000,
    "LH2O":15000,
    "LHO2":9000,
    "UH2O":15000,
    "UHO2":15000,
    "KH2O":9000,
    "ZHO2":9000,
    "GHO2":9000,
    "XLHO2":500000,
    'XLH2O':500000,
    "XGHO2":500000,
    'XGH2O':50000,
    "XZHO2":500000,
    "XZH2O":500000,
    "XUH2O":500000,
    "XUHO2":50000,
    "XKHO2":500000,
    'XKH2O':50000
}

global.BOOST_RES = function(){
    let map = {}
    _.values(BOOSTS).forEach(mp=>{
        for(let resType in mp){
            for(let action in mp[resType]){
                map[action] = map[action] || []
                map[action].push(resType)

            }
        }
    })
    for(let action in map){
        map[action] = map[action].sort((a,b)=>a.length-b.length)
    }
    return map
}()
delete BOOST_RES.rangedMassAttack // 重复
delete BOOST_RES.rangedHeal //重复
delete BOOST_RES.repair //重复
// ["harvest","build","dismantle","upgradeController","attack","rangedAttack","heal","capacity","fatigue","damage"]
global.BOOST_RES_KEYS = _.keys(BOOST_RES)
// log(BOOST_RES)

Creep.prototype.registerStationLabCarry=function () {
    this.mainRoom().carryLabs = true;
    this.mainRoom()._Lab_reaction_carrier = this
};

/*
data : {
    "UHO2":300 // UHO2 boost 10个part 需要 200 能量
}
 */
Creep.prototype.registerBoostCreep=function () {
    if(this.checkBoosted)return;
    this.checkBoosted = true;
    this.memory.isBoost = true; // 如果需要boost 这里会标记true来表示这个 creep 有 boost 行为
    this.room._boost_need = this.room._boost_need || [];
    const active = !this.spawning && this.lastTask();
    for(let task of this.memory.tasks){
        if(task.taskName == "boostCreepBodyPart"){
            this.room._boost_need.unshift(task.data);
            if (task === active) {
                const next = nextBoostCompound(task.data);
                if (next) (this.room._boost_waiting ||= new Set()).add(next);
            }
        }
    }
    // let task = this.headTask();
    // if(!task.data) return;
};

const DEFAULT_BOOST_WAIT = 200;
const REQUIRED_T3_BOOST_WAIT = 350;

function nextBoostCompound(data) {
    let next;
    for (const compound in data) {
        if (data[compound] > 0 && (!next || compound < next)) next = compound;
    }
    return next;
}

Creep.prototype.boostCreepBodyPart = function () {
    if (this.spawning) return;
    let task = this.lastTask();
    // 期限锚定在**首次执行**：任务创建时写入的 boostExpire 会被排队等待吃掉
    // ——单 spawn 房 PB 团队的第二只（healer）要等第一只出生完才开始造，
    // 200 tick 窗口经常在执行前就耗尽，一进场就被判过期、裸奔出门送死。
    // 首次执行才给完整窗口：普通强化 200 tick，必须满 T3 的小队 350 tick。
    if (task.boostStart == null) {
        task.boostStart = Game.time;
        task.boostExpire = Game.time + (task.requireFullT3 ? REQUIRED_T3_BOOST_WAIT : DEFAULT_BOOST_WAIT);
    }
    const resType = nextBoostCompound(task.data);
    if (Game.time > task.boostExpire || !resType) {
        if (task.requireFullT3 && (resType || this.body?.length !== 50
            || !this.body.every(p => p.hits > 0 && p.boost?.startsWith("X")))) {
            this.memory.isBoost = false;
            const mem = this.room.memory[pro.stationName] ||= {};
            mem.lastRequiredBoostFailure = { tick: Game.time, creep: this.name, compound: resType || null };
            // Drop the entire mission so a partially boosted member cannot
            // register with its squad or start a portal journey after expiry.
            this.memory.roomName = this.room.name;
            this.memory.tasks = [];
            this.addTask(UtilsTask.taskData("recycleCreep"));
            return;
        }
        if (!task.requireFullT3) this.memory.isBoost = false;
        // 用户 2026-12-02：pathTime 从 boost 完成起算，首程来 lab 的路/等待不算。
        this.memory.boostDoneTime = Game.time;
        this.popTask().execLastTask();
        return;
    }
    let data = task.data;
    // 用户 2026-12-12：lab/仓库/终端/在途都没有这种化合物 ⇒ 等到过期也不会有，
    // 非强制满 T3 的任务直接跳过这一项，别让整队原地罚站到超时；
    // requireFullT3 的任务仍交给过期检查（不满足就回收），语义不变。
    if (!pro.getBoostSupply(this.room, resType)) {
        delete data[resType];
        if (!task.requireFullT3 && !nextBoostCompound(data)) {
            this.memory.isBoost = false;
            this.memory.boostDoneTime = Game.time;
            this.popTask().execLastTask();
        }
        return;
    }
    this.say(resType);
    let lab = pro.getBoostLab(this.room,resType);
    if(!lab)return;
    let boostCnt = Math.min(Math.floor((lab.store[resType] || 0) / 30),
        Math.floor((lab.store[RESOURCE_ENERGY] || 0) / 20), Math.floor(data[resType] / 30));
    if (!boostCnt) return;
    let code = lab._used ?ERR_TIRED : lab.boostCreep(this,boostCnt)
    if(code == OK){
        lab._used = true
        if(boostCnt*30==data[resType]) {
            delete data[resType];
            // this.memory.dontPullMe = false;
            // The successful Lab intent updates body boosts on the next tick.
            // 不能同 tick 立刻 execLastTask()：否则下一任务会读到「尚未生效的旧 body」
            // 把刚强化完的满配爬误判成未强化并当场送进 recycleCreep
            // （2026-12-20 shard2_78873711_2 实测：796→196→792，TTL≈1490 原地回收）。
            if(!task.requireFullT3 && !nextBoostCompound(data)) {
                // 用户 2026-12-02：boost 完成后才开始计 pathTime。
                this.memory.boostDoneTime = Game.time;
                this.popTask();
                return;
            }
        }
        else data[resType]-=boostCnt*30;
    }else{
        this.moveTo(lab)
        // this.memory.dontPullMe = false;
    }
}


Creep.prototype.registerCarryBoostRes=function () {
    this.mainRoom().carryLabs = true;
    this.room._boost_res_carry = this.room._boost_res_carry||{}
    for(let resType of this.store.getResTypeList()){
        this.room._boost_res_carry[resType] = this.store[resType]
    }
};


// REACTIONS
// REACTION_TIME
// BOOSTS


Creep.prototype.registerUnboostCreep=function () {

};

Creep.prototype.UnboostCreepBodyPart = function () {
    let needUnboost = this.body.filter(e=>e.boost).length;
    let container = this.lastTaskObj();
    if(needUnboost&&container){
        if(this.pos.isEqualTo(container)){
            let obj =  this.room.memory[pro.stationName]
            let labs = (obj["centerLabs"].concat(obj["otherLabs"])).map(id=>Game.getObjectById(id));
            for(let lab of labs){
                if(lab.pos.isNearTo(this)&&lab.cooldown==0){
                    lab.unboostCreep(this);
                    return;
                }
            }
            // let lab = container.pos.findInRange(FIND_STRUCTURES,1,{filter:e=>e.my&&e.structureType==STRUCTURE_LAB&& (e.cooldown==0) }).head()
            // // if(lab)this.say(lab.cooldown)
            // if(lab)lab.unboostCreep(this);
        }else{
            this.moveTo(container)
        }
    }else{
        this.popTask();
        let mainRoom = this.mainRoom();
        if (this.memory.role === "upgrader") {
            // Reconcile legacy in-flight tasks too. If the container vanished,
            // boosts still on the body must not be counted as recovered.
            this.memory.needUnboost = needUnboost;
            this.memory.unboostCheck = true;
            let pathTime = mainRoom && mainRoom.memory.stationUpgrade
                ? (mainRoom.memory.stationUpgrade.pathTime || 0) : 0;
            // 用户 2026-12-02：卸完后剩余寿命还超过 pathTime（够跑回控制器继续
            // 干活）就补回升级任务回去升级；否则直接自杀，别在 lab 旁白站。
            if (needUnboost === 0 && container && this.ticksToLive <= pathTime) {
                this.suicide();
                return;
            }
        }
        // 卸强化会把 upgrader 的**唯一一条**任务（`upgradeKeeper`）弹掉；卸干净
        // 且寿命够、或 `!container`（卸不了）时，都要把升级任务补回继续干活。
        if (this.memory.role == "upgrader"
            && this.ticksToLive > 0
            && this.memory.tasks && !this.memory.tasks.length
            && mainRoom && mainRoom.controller
            && global.StationUpgrade) {
            this.addTask(StationUpgrade.generatorUpgradeKeeperTask(mainRoom));
            this.registerStationUpgrade();
        }
        this.execLastTask();
    }
}



const REACTION_AMOUNT = typeof LAB_REACTION_AMOUNT === "undefined" ? 5 : LAB_REACTION_AMOUNT;
const LAB_MINERAL_CAP = 3000;
const LAB_ENERGY_CAP = 2000;
const LAB_ENERGY_RESERVE = 20000;

function storeAmount(object, resType) {
    if (!object || !object.store) return 0;
    const store = object.store;
    if (typeof store.getUsedCapacity === "function") return store.getUsedCapacity(resType) || 0;
    return store[resType] || 0;
}
function roomMassStock(room, resType) {
    return storeAmount(room && room.storage, resType) + storeAmount(room && room.terminal, resType);
}
function storeFreeCapacity(object, resType, cap) {
    if (!object || !object.store) return 0;
    if (typeof object.store.getFreeCapacity === "function") return object.store.getFreeCapacity(resType) || 0;
    return Math.max(0, cap - storeAmount(object, resType));
}
function reactionMinInput() {
    return Game.shard?.name === "shard3" ? 3000 : REACTION_AMOUNT;
}
function fastLabRefill() {
    return Game.shard?.name !== "shard3";
}
function pendingFillAmounts(room) {
    const pending = {};
    if (!room || typeof room.creeps !== "function") return pending;
    for (const creep of room.creeps("carrier") || []) {
        for (const task of (creep && creep.memory && creep.memory.tasks) || []) {
            if (!task || task.taskName !== "fillRes" || !task.id || !task.resType
                || !Number.isFinite(task.resCount)) continue;
            const key = task.id + ":" + task.resType;
            pending[key] = (pending[key] || 0) + task.resCount;
        }
    }
    return pending;
}

let pro={
    stationName:"stationLab",
    /**
     * 看看这个房间的资源是否够 boost
     * @param room
     * @param boostResMap { "GH2O":3, "KH":3 }
     */
    boostAble(room,boostResMap){
        // The energy floor exists so the boost run has fuel; the terminal is
        // just as usable as storage, and a room whose terminal is full while
        // storage sits at 0 used to fail every dispatch (W31N55, 2026-12-11).
        // Lab energy counts too: boosting spends the lab's own energy, and a
        // room that moved its buffer into the hive still boosts fine.
        const boostEnergy=(room&&room.storage?room.storage.store[RESOURCE_ENERGY]||0:0)
            +(room&&room.terminal?room.terminal.store[RESOURCE_ENERGY]||0:0)
            +(room&&room.lab?room.lab.reduce((n,l)=>n+(l.store[RESOURCE_ENERGY]||0),0):0);
        if(room&&room.storage&&boostEnergy<10000)return false;
        if(room.controller.progress>room.controller.progressTotal)return false;
        let obj =  room.memory[pro.stationName] || (room.memory[pro.stationName] = {})
        if(!obj["centerLabs"]||!obj["centerLabs"].length)return false;
        let fillingRes = {}
        if(obj["stat"]=='fill'){ // 填充的时候要
            // 手工复位（delete memory.stationLab.reacting）会留下
            // stat=='fill' 而 reacting 为空的组合：裸查 LAB_REACTIONS[undefined]
            // 抛 TypeError，之后每次 spawn 规划调 boostAble 都炸
            if(!obj["reacting"])return false;
            // centerLabs 里的 id 可能已死（lab 被拆后 30 tick 缓存窗口）：
            // 裸取 .store 抛 TypeError 会让**所有** spawn 规划失败
            let labA = Game.getObjectById(obj["centerLabs"][0])
            let labB = Game.getObjectById(obj["centerLabs"][1])
            if(!labA || !labB) return false;
            let a = LAB_REACTIONS[obj["reacting"]][0]
            let aCnt = (labA.store[a]||0)
            fillingRes[a] = 3000 - aCnt
            let b = LAB_REACTIONS[obj["reacting"]][1]
            let bCnt = (labB.store[b]||0)
            fillingRes[b] = 3000 - bCnt
            if(room._Lab_reaction_carrier){
                fillingRes[a] -= room._Lab_reaction_carrier.store[a] || 0
                fillingRes[b] -= room._Lab_reaction_carrier.store[b] || 0
            }
        }
        let registerMap = pro.getRegBoostMap(room) //这里是注册的，注册的时候这部分资源应该减去
        for(let resType in boostResMap){
            let carryCnt = room._boost_res_carry?(room._boost_res_carry[resType]||0):0;
            let storeCnt = room.storage?room.storage.store[resType]||0:0;
            storeCnt += room.terminal&&room.terminal.store[resType]||0;
            room.memory[pro.stationName].boostLabMap = room.memory[pro.stationName].boostLabMap || {}
            // boostLabMap 里的死 id（lab 被拆）在这里同样要滤掉
            let labCnt = (room.memory[pro.stationName].boostLabMap[resType]||[]).map(id=>Game.getObjectById(id)).filter(Boolean).reduce((all,lab)=>all+(lab.store[resType]||0),0)
            // log(resType,storeCnt,carryCnt,labCnt,boostResMap[resType])
            if((storeCnt+carryCnt+labCnt - (fillingRes[resType]||0)) - (registerMap[resType] ||0)<boostResMap[resType] && boostResMap[resType]>0) return false;
        }
        // return false;
        return true;
    },
    getFightBodyResMap(bodys,level){
        // calcBodyPart 产出的是**大写**部位名（"WORK"/"MOVE"），而
        // FIGHT_BOOST_RES_MAP 的键是**小写**（由 [MOVE]="move" 等常量构造）。
        // 不归一的话查表恒 undefined，boost 清单变成 {undefined:N}，
        // boostAble 恒 false —— 所有战争强化静默空转。
        return bodys.reduce((a,e)=>{let t= BOOST_RES[FIGHT_BOOST_RES_MAP[e.toLowerCase()]][level];a[t]=(a[t]||0)+30;return a},{})
    },
    boostAbleLevel(room,action,partCnt,maxLevel = 2,minLevel = 0){
        for(let i=maxLevel;i>=minLevel;i--){
            if(pro.boostAble(room,{[BOOST_RES[action][i]]:partCnt*30})){
                return i;
            }
        }
        return -1;
    },
    generatorBoostLevelTask(room,action, partCnt, level){
        let data = {[BOOST_RES[action][level]]:partCnt*30}
        return pro.generatorBoostResTask(data,room);
    },
    generatorBoostFightBodyTask(bodys,level,room,options){
        return pro.generatorBoostResTask(pro.getFightBodyResMap(bodys,level),room,options);
    },
    generatorBoostResTask(data,room,options){
        if(room){
            if(!room._boost_need)room._boost_need = []
            room._boost_need.unshift(data)
        }
        const required = options?.requireFullT3 === true;
        return [UtilsTask.taskData("boostCreepBodyPart","registerBoostCreep",{
            data, boostExpire:Game.time + (required ? REQUIRED_T3_BOOST_WAIT : DEFAULT_BOOST_WAIT),
            ...(required ? {requireFullT3:true} : {})
        })];
    },
    getRegBoostMap(room){ // 从 register 中拿到的，进行计算
        let boostMap = {}
        if(room._boost_need)
            for(let boosNeed of room._boost_need){
                for(let resType in boosNeed){
                    boostMap[resType] = (boostMap[resType]||0) + (boosNeed[resType]||0)
                }
            }
        return boostMap;
    },
    getBoostLab(room,resType){
        let obj =  room.memory[pro.stationName] || (room.memory[pro.stationName] = {})
        let boostLabMap = (obj.boostLabMap = obj.boostLabMap||{} ); // 使用中的lab
        // boostLabMap 里的 id 可能已死（lab 被拆）：滤掉后再取，否则
        // b.getLabReactionCnt() 对 null 抛 TypeError
        let labs = (boostLabMap[resType]||[]).map(id=>Game.getObjectById(id)).filter(Boolean)
            .sort((a,b)=>b.getLabReactionCnt()-a.getLabReactionCnt())
        return labs.head();
    },
    /**
     * 房间内这种化合物的总补给：已登记 lab + storage + terminal + 在途 carrier。
     * 为 0 表示 boost 永远等不到，调用方应跳过而不是耗到超时（训练服缺 XZH2O 实测）。
     */
    getBoostSupply(room,resType){
        if(!room)return 0;
        let cnt = 0;
        let obj = room.memory && room.memory[pro.stationName];
        let ids = (obj && obj.boostLabMap && obj.boostLabMap[resType]) || [];
        for(let id of ids){
            let lab = Game.getObjectById(id);
            if(lab) cnt += lab.store[resType] || 0;
        }
        if(room.storage) cnt += room.storage.store[resType] || 0;
        if(room.terminal) cnt += room.terminal.store[resType] || 0;
        if(room._boost_res_carry) cnt += room._boost_res_carry[resType] || 0;
        return cnt;
    },
    getNoBoostLab(room,resType){
        let obj =  room.memory[pro.stationName] || (room.memory[pro.stationName] = {})
        let boostLabMap = (obj.boostLabMap = obj.boostLabMap||{} ); // 使用中的lab
        // 同 getBoostLab：死 id（lab 被拆）过滤后再参与排序/取用
        let labs = (obj["otherLabs"].concat(obj["centerLabs"])).map(id=>Game.getObjectById(id)).filter(Boolean);
        let allUsed_= _.values(boostLabMap).flat()
        const free = labs.filter(e=>!allUsed_.contains(e.id));
        let out = free.find(e=>resType && e.store?.[resType]>0)
            || free.find(e=>!e.mineralType) || free[0]
        if(!obj["centerLabs"]||!out) return undefined;
        if((obj["centerLabs"].contains(out.id))){ //如果动到了 中心lab 就停止反应
            obj["stat"]='clear'
        }
        return out;
    },
    checkBoostLabsNeed(room, force = false){ //计算lab还需要填充哪些东西
        if(!force && Game.shard?.name === "shard3" && (Game.time+room.hashCode())%3!=0)return;
        let obj =  room.memory[pro.stationName]
        let boostLabMap = obj.boostLabMap; // 使用中的lab
        let regBoostMap = pro.getRegBoostMap(room) ;//需要的数量

        for(let resType in boostLabMap) {
            if(!regBoostMap[resType])delete boostLabMap[resType];
        }

        let boostRequires = {} // boost 还没填好的

        for(let resType in regBoostMap){
            if(!boostLabMap[resType])boostLabMap[resType] = []
            let currentLabs = boostLabMap[resType].map(id=>Game.getObjectById(id)).filter(e=>e)
            let regCnt = regBoostMap[resType]
            let carryCnt = room._boost_res_carry?(room._boost_res_carry[resType]||0):0;
            let currentSum = currentLabs.reduce((all,a)=>all+(a.store[resType]||0),0) + carryCnt;
            if(currentSum<regCnt){
                boostRequires[resType] = regCnt - currentSum
                while(true){
                    let allCap = currentLabs.length*3000
                    if(allCap>= regCnt)break;
                    let freeLab = pro.getNoBoostLab(room,resType);
                    if(freeLab&&currentLabs.length==0){// 只填一个 后期再改
                        currentLabs.push(freeLab)
                        boostLabMap[resType] = currentLabs.map(e=>e.id)
                    }
                    else break;
                }
            }
        }
        room._boost_requires = boostRequires;
        return boostRequires
    },
    generatorUnboostTask(room){
        let container = StationLab.getUnboostContainer(room);
        if(!container)return [];
        return [UtilsTask.task(container,"UnboostCreepBodyPart","registerUnboostCreep")];
    },
    getUnboostContainer (room){
        if(room.memory[pro.stationName]&&room.memory[pro.stationName].unboostContainer)
            return Game.getObjectById(room.memory[pro.stationName].unboostContainer)
    },
    /**
     * 两个centerlab必须靠近
     * @param room
     * @param centerLabs
     * @return {string|any|undefined}
     */
    checkUnboostContainer (room,centerLabs){
        let labs = centerLabs.map(id=>Game.getObjectById(id))
        if(labs.length!=2 || !labs[0] || !labs[1] || !labs[0].pos || !labs[1].pos
            || !labs[0].pos.isNearTo(labs[1]))return undefined;
        for(let container of room.container){
            let cnt = 0
            for(let lab of labs){
                if (lab.pos.isNearTo(container)) cnt +=1
            }
            if(cnt == 2) return container
        }
        // Explicit lab-blueprint opt-in keeps StationLab's fallback container
        // inside the blueprint. Legacy rooms retain the historical auto-place.
        let plannedContainerTiles;
        if(room.memory && room.memory.autoBuildLabs === true){
            let encoded = room.memory.structMap && room.memory.structMap[STRUCTURE_CONTAINER];
            let planned = encoded ? Utils.decodePosArray(encoded) : [];
            plannedContainerTiles = new Set(planned.map(e=>e.x+":"+e.y));
            if(!plannedContainerTiles.size)return undefined;
        }
        let x = labs[0].pos.x;
        let y = labs[0].pos.y;
        for(let i=-1;i<=1;i++){
            for(let j=-1;j<=1;j++) {
                if(i||j){
                    let pos = new RoomPosition(x+i,y+j,room.name)
                    if(pos.isNearTo(labs[1])&&pos.walkable()
                        && (!plannedContainerTiles || plannedContainerTiles.has(pos.x+":"+pos.y))){
                        if(pos.lookFor(LOOK_CONSTRUCTION_SITES).length==0)pos.createConstructionSite(STRUCTURE_CONTAINER)
                        return undefined;
                    }
                }
            }
        }
        return undefined;
    },
    checkLabs (room) {
        if(!room.my)return;
        // Layout discovery is throttled to 30 ticks. Check the room's RCL before
        // touching room.lab so the ordinary cached tick stays allocation-free.
        let labMem = room.memory[pro.stationName] || (room.memory[pro.stationName] = {});
        let cached = labMem._labCheckedTick;
        let cachedCenters = labMem.centerLabs;
        let cachedOthers = labMem.otherLabs;
        let cachedLayout = cachedCenters && cachedCenters.length == 2
            && cachedOthers && cachedOthers.length > 0;
        let cachedNoLayout = labMem._labCheckedNoLayout === true;
        if(cached && Game.time-cached<30 && labMem._labCheckedLevel === room.level){
            if(cachedLayout && !cachedNoLayout)return true;
            if(!cachedLayout && cachedNoLayout)return false;
        }

        let obj = labMem
        obj["centerLabs"]=obj["centerLabs"]||[]
        obj["otherLabs"]=obj["otherLabs"]||[]
        let notCheckActive = room.level >= 8 || CONTROLLER_STRUCTURES[STRUCTURE_LAB][room.level] >= room.lab.length
        let labs = room.lab.filter(e=>notCheckActive||e.isActive()).sort((a,b)=>a.id<b.id) //  先按id排序
        let activeLabIds = new Set(labs.map(e=>e.id));
        let selectedIds = obj["centerLabs"].concat(obj["otherLabs"]);
        let selectedLabsStillActive = selectedIds.length > 0
            && selectedIds.every(id=>activeLabIds.has(id));

        let previousCenters = obj["centerLabs"].slice();
        let previousOthers = obj["otherLabs"].slice();
        if(labs.length<3){
            // Rooms with no cached labs need no per-tick rewrites. If a prior
            // layout went inactive (for example after an RCL downgrade), clear
            // it once and let the negative cache hold until the next rescan.
            if(selectedIds.length || obj["reacting"] || (obj["stat"] && obj["stat"]!='clear')){
                obj.task = [];
                obj["centerLabs"] = [];
                obj["otherLabs"] = [];
                obj["unboostContainer"] = undefined;
                obj["stat"] = 'clear';
                delete obj["reacting"];
            }
            obj._labCheckedNoLayout = true;
            obj._labCheckedLevel = room.level;
            obj._labCheckedLabCount = labs.length;
            obj._labCheckedTick = Game.time;
            return false;
        }else{
            let labCnt = selectedIds.filter(id=>Game.getObjectById(id)).length;
            let historyCnt = selectedIds.length;
            if(labCnt!=labs.length || historyCnt!=labCnt || !selectedLabsStillActive
                || labMem._labCheckedLevel !== room.level || labMem._labCheckedLabCount !== labs.length){
                let centerLabs = [undefined,undefined,[]];//[labA,labB,Cnt]
                let previousPairValid = previousCenters.length == 2
                    && activeLabIds.has(previousCenters[0]) && activeLabIds.has(previousCenters[1]);
                let previousA = previousPairValid ? labs.find(e=>e.id==previousCenters[0]) : undefined;
                let previousB = previousPairValid ? labs.find(e=>e.id==previousCenters[1]) : undefined;
                // Seed with the prior pair when it is still geometrically valid.
                // Equal-scoring layouts then retain the centers (and reagent order).
                if(previousA && previousB && previousA.pos.isNearTo(previousB)){
                    let previousOthers = labs.filter(labC=>labC!=previousA&&labC!=previousB
                        && previousA.pos.inRangeTo(labC,2)&&previousB.pos.inRangeTo(labC,2));
                    if(previousOthers.length){
                        centerLabs = [previousA,previousB,previousOthers];
                    }
                }
                for(let i=0;i<labs.length;i++){
                    let labA = labs[i]
                    for(let j=i+1;j<labs.length;j++){
                        let labB = labs[j]
                        let otherLabs = []
                        // Keep the existing adjacent-center / range-2 geometry rule.
                        if(labA.pos.isNearTo(labB))
                            labs.forEach(labC=>{
                                if(labC!=labA&&labC!=labB&&labA.pos.inRangeTo(labC,2)&&labB.pos.inRangeTo(labC,2)){
                                    otherLabs.push(labC)
                                }
                            })
                        if(otherLabs.length>centerLabs[2].length){
                            centerLabs = [labA,labB,otherLabs]
                        }
                    }
                }
                if(centerLabs[0]){
                    obj.centerLabs = [centerLabs[0].id,centerLabs[1].id]
                    obj.otherLabs = centerLabs[2].map(e=>e.id)
                }else{
                    obj.centerLabs = []
                    obj.otherLabs = []
                }
                let sameCenters = previousCenters.length==2 && obj.centerLabs.length==2
                    && previousCenters[0]==obj.centerLabs[0] && previousCenters[1]==obj.centerLabs[1];
                let sameOthers = previousOthers.length==obj.otherLabs.length
                    && previousOthers.every(id=>obj.otherLabs.includes(id));
                if(!sameCenters || !sameOthers){
                    obj.task = [];
                    obj["unboostContainer"] = undefined;
                }
                if(!sameCenters){
                    obj["stat"] = 'clear';
                    delete obj["reacting"];
                }
            }
        }
        obj._labCheckedNoLayout = !(obj["centerLabs"].length==2 && obj["otherLabs"].length>0);
        if(labs.length>=3 && obj["centerLabs"].length==2){
            if(!Game.getObjectById(obj["unboostContainer"])){ // change by an_w
                obj["unboostContainer"]=undefined
                let container = pro.checkUnboostContainer(room,obj.centerLabs);
                if(container)obj["unboostContainer"] = container.id
            }
        }
        obj._labCheckedLevel = room.level;
        obj._labCheckedLabCount = labs.length;
        let ok = obj["centerLabs"].length==2&&obj["otherLabs"].length;
        obj._labCheckedTick = Game.time;
        return ok
    },
    generatorOperatorBoostTask (room, capacity = Infinity){
        let stationMemory = room.memory[pro.stationName];
        let boostLabMap = stationMemory && stationMemory.boostLabMap; // 使用中的lab
        if(!boostLabMap || room.carryLabs || !room.storage || !(capacity > 0)) return [];
        // Room scratch state is rebuilt each tick. Under shard3's %3 Lab
        // and %7/%14 economy cadence, demand and a free carrier rarely align.
        // Reuse this tick's calculation if present; only recalculate when a
        // carrier can actually do work and a registered boost needs supplies.
        if (!room._boost_requires && room._boost_need?.length) pro.checkBoostLabsNeed(room, true);
        const needs = room._boost_requires;
        if (!needs) return [];

        const types = Object.keys(needs);
        const waiting = room._boost_waiting;
        if (waiting?.size) types.sort((a,b) => Number(waiting.has(b)) - Number(waiting.has(a)));
        for (const resType of types) {
            const storageStock = room.storage.store[resType] || 0;
            const terminalStock = room.terminal?.store[resType] || 0;
            const from = storageStock >= terminalStock ? room.storage : room.terminal;
            const stock = Math.max(storageStock, terminalStock);
            if (!stock || needs[resType] <= 0) continue;
            for (const id of (boostLabMap[resType] || [])) {
                const lab = Game.getObjectById(id);
                if (!lab) continue;
                const existing = lab.store.getLabReactionResType();
                if (existing && existing !== resType) {
                    const resCount = Math.min(capacity, lab.store[existing] || 0);
                    if (!resCount) continue;
                    return [UtilsTask.task(room.storage, "fillRes", undefined,
                        {resType:existing, resCount, fromStorage:false, labLogistics:true}),
                        UtilsTask.task(lab, "carryRes", "registerCarryBoostRes", {resType:existing, resCount})];
                }
                const resCount = Math.min(capacity, 3000 - (lab.store[resType] || 0), needs[resType], stock);
                if (!resCount) continue;
                // Task stacks run last first. Pair one withdrawal with its
                // delivery; multiple withdrawals can fill the carrier and
                // silently skip the resources the waiting creeps need first.
                needs[resType] -= resCount;
                if (!needs[resType]) delete needs[resType];
                return [UtilsTask.task(lab, "fillRes", "registerCarryBoostRes", {resType, resCount, fromStorage:false}),
                    UtilsTask.task(from, "carryRes", "registerCarryBoostRes", {resType, resCount})];
            }
        }
        return [];
    },
    needReaction (room){
        let obj =  room.memory[pro.stationName];
        // 用户 2026-12-08：lab 反应本身**不消耗能量**（runReaction 只扣两种矿物），
        // 原来的 10 万/13 万能量门槛会让新 RCL8 房（如 E41S29，96k）永远不起反应。
        // 取消能量门槛；shard3 的 CPU bucket 保护仍保留在下面。
        if(obj["reacting"]) return obj["reacting"];
        if (Game.shard?.name === "shard3" && Game.cpu.bucket < 8000) return obj["reacting"];
        // shard2 不省 CPU：每 tick 检查；shard3 维持 30 tick 复查。
        const checkGap = Game.shard?.name === "shard3" ? 30 : 0;
        if(checkGap && Game.time-(obj.lastCheckNeedReactionTick||0)<=checkGap)return obj["reacting"];
        obj.lastCheckNeedReactionTick = Game.time;

        let getTotal = resType => roomMassStock(room, resType);
        const minInput = reactionMinInput();
        for(let res of LAB_REACTIONS_KEYS){
            let a = LAB_REACTIONS[res][0]
            let b = LAB_REACTIONS[res][1]
            if(getTotal(res)<3000 &&getTotal(a)>=minInput &&getTotal(b)>=minInput){
                obj["reacting"] = res;
                break;
            }
        }
        let min = 1e20;
        let currentLevel = 9;
        if(obj["reacting"])currentLevel = obj["reacting"].length // 先t2在t3
        for(let k in BOOST_RES_HOLD){
            let total = getTotal(k);
            let a = LAB_REACTIONS[k][0]
            let b = LAB_REACTIONS[k][1]
            if((total<BOOST_RES_HOLD[k]&&total<min && currentLevel>=k.length )&&getTotal(a)>=minInput &&getTotal(b)>=minInput){
                currentLevel = k.length
                min = total
                obj["reacting"] = k
            }
        }
        return obj["reacting"];
    },
    generatorFillEnergyTask (room){
        if(!_.keys(room._boost_need).length)return [];
        let obj =  room.memory[pro.stationName];
        let boostingLab = new Set(_.values(obj.boostLabMap).flat())
        // if(!obj||!obj.centerLabs||!obj.centerLabs.length)return[];
        room.used = room.used||{}
        return room.lab.filter(e => e && boostingLab.has(e.id) && e.store.getFreeCapacity(RESOURCE_ENERGY) > 1000 && !room.used[e.id] )
            .map(lab => UtilsTask.task(lab, "fillRes", "registerUsed", {
                resType: RESOURCE_ENERGY, resCount: lab.store.getFreeCapacity(RESOURCE_ENERGY)
            }));
    },
    generatorFillReactionTask (room, capacity = Infinity){
        if(room.carryLabs)return [];
        let obj =  room.memory[pro.stationName];
        if(!obj||!obj.centerLabs||!obj.centerLabs.length)return[];
        if(!obj["reacting"])return [];
        if(obj["stat"] != "fill" && !(fastLabRefill() && obj["stat"] == "reacting"))return [];
        let pair = LAB_REACTIONS[obj["reacting"]];
        if(!pair) return [];
        let a = pair[0], b = pair[1];
        let centerLab = obj.centerLabs.map(id => Game.getObjectById(id));
        if(centerLab.length < 2 || !centerLab[0] || !centerLab[1]) return [];
        const pending = pendingFillAmounts(room);
        const options = [];
        const addOption = (lab, resType) => {
            if(!lab || !lab.store) return;
            const pendingCnt = pending[lab.id + ":" + resType] || 0;
            const free = storeFreeCapacity(lab, resType, LAB_MINERAL_CAP) - pendingCnt;
            const stock = roomMassStock(room, resType);
            const amount = Math.min(free, stock, capacity);
            if(amount > 0) options.push({lab, resType, amount,
                cnt: storeAmount(lab, resType) + pendingCnt});
        };
        addOption(centerLab[0], a);
        addOption(centerLab[1], b);
        if(!options.length) return [];
        // 先补更空的一侧，让两个 center lab 尽快同时具备开反应的条件；
        // reacting 期间同样继续补料，不再等 3000 全满才启动/中途断粮。
        options.sort((left, right) => left.cnt - right.cnt || right.amount - left.amount);
        const choice = options[0];
        return [UtilsTask.task(choice.lab, "fillRes", "registerStationLabCarry",
            {resType: choice.resType, resCount: Math.floor(choice.amount)})];
    },
    /** 空闲 lab 能量提前充满：boost 请求到达时可直接施放。 */
    generatorFillLabEnergyTask (room, capacity = Infinity){
        if(!fastLabRefill() || !room || !room.lab || !room.lab.length) return [];
        const available = Math.max(0, roomMassStock(room, RESOURCE_ENERGY) - LAB_ENERGY_RESERVE);
        if(!(available > 0)) return [];
        const pending = pendingFillAmounts(room);
        let best = null, bestEnergy = LAB_ENERGY_CAP;
        for(const lab of room.lab){
            if(!lab || !lab.store) continue;
            const pendingEnergy = pending[lab.id + ":" + RESOURCE_ENERGY] || 0;
            const energy = storeAmount(lab, RESOURCE_ENERGY) + pendingEnergy;
            if(energy >= LAB_ENERGY_CAP) continue;
            const free = storeFreeCapacity(lab, RESOURCE_ENERGY, LAB_ENERGY_CAP) - pendingEnergy;
            if(!(free > 0)) continue;
            if(energy < bestEnergy){
                bestEnergy = energy;
                best = {lab, free};
            }
        }
        if(!best) return [];
        const amount = Math.min(best.free, available, capacity);
        if(!(amount > 0)) return [];
        return [UtilsTask.task(best.lab, "fillRes", "registerUsed",
            {resType: RESOURCE_ENERGY, resCount: Math.floor(amount)})];
    },
    generatorClearLabRes (room){
        if(room.carryLabs)return [];
        let obj =  room.memory[pro.stationName];
        if(!obj||!obj.centerLabs||!obj.centerLabs.length)return[];
        let fillTask = [UtilsTask.task(room.storage, "fillAllTask", undefined, {labLogistics:true})]

        let container = pro.getUnboostContainer(room)
        if(container&&!room.used[container.id]&&container.store.getResTypeList().length){ // 如果 container 里面有东西先清理掉
            return fillTask.concat([UtilsTask.task(container,"carryAllTask","registerUsed")])
        }


        let boostingLab = new Set(_.values(obj.boostLabMap).flat())
        if(obj["stat"] != "clear"){
            if(obj["stat"]=="reacting"){
                fillTask = fillTask.concat(obj.otherLabs.map(id => Game.getObjectById(id)).filter(e => e && !boostingLab.has(e.id) && e.store.getLabReactionResType() != undefined && e.store.getLabReactionResType()!=obj["reacting"]).map(lab=>{
                    return UtilsTask.task(lab, "carryRes", "registerStationLabCarry",
                        {resType: lab.store.getLabReactionResType()})
                }));
                if(fillTask.length>1)return fillTask;
                else return [];
            }
            else return [];
        }//!obj["reacting"]||
        let labs = obj.centerLabs.concat(obj.otherLabs).map(id => Game.getObjectById(id)).filter(e => e && e.store.getLabReactionCnt())
        if(labs.length==0)obj["stat"] = undefined
        fillTask = fillTask.concat(labs.filter(e=> !boostingLab.has(e.id) ).map(lab=>{
            return UtilsTask.task(lab, "carryRes", "registerStationLabCarry",
                {resType: lab.store.getLabReactionResType()})
        }))
        if(fillTask.length>1)return fillTask
        else return []
    },
    exec (room){

        // if ((Game.time+room.hashCode()) % 30 != 0)return;
        if(!room.storage)return;
        room.memory[pro.stationName] = room.memory[pro.stationName]||{}
        const idle=room.memory[pro.stationName];
        // Reactions are disabled below 8000. Avoid resolving the full lab
        // layout every other tick for a paused recipe; never delay boosts.
        if (Game.shard?.name==="shard3" && Game.cpu.bucket<8000 && global.taskDispatchThrottle!==false
            && !room._boost_need?.length && (!idle.reacting || idle.stat==="reacting")
            && !Object.keys(idle.boostLabMap||{}).length
            && !room._siege && (Game.time+room.hashCode())%9!==0) return;
        if(!this.checkLabs(room))return;
        let obj =  room.memory[pro.stationName];
        let boostLabMap = (obj.boostLabMap = obj.boostLabMap||{} ); // 使用中的lab
        // obj.lastCheckNeedReactionTick = Game.time;
        let resType = global.StationDefense?.conserving?.(room) ? undefined : pro.needReaction(room)
        // room._boost_need = []
        // room._boost_need.push({"GH":1000,"KH":800,"G":1100,"K":1100,"L":1100,"X":1100,"O":1100,"H":1100,"Z":1100});
        // room._boost_need.push({"GH":2000,"KH":1001});
        pro.checkBoostLabsNeed(room)
        // obj["stat"] = "clear"
        // delete obj["reacting"]
        // return;

        // HelperVisual.showText(Game.getObjectById(obj["centerLabs"][1]),JSON.stringify(obj.boostLabMap))
        // HelperVisual.showText(Game.getObjectById(obj["centerLabs"][0]),JSON.stringify(room._boost_need))

        // HelperVisual.showText(Game.getObjectById(obj["centerLabs"][0]),(obj["stat"] + " "+ obj["reacting"]))
        if(resType){
            // 合成中的 lab 每 tick 要检查状态，但 12 次 getObjectById 开销大。
            // 缓冲 2 tick：合成（REACTION_TIME 分钟级）状态变化慢，2 tick
            // 延迟无影响，却能省一半的 map + getObjectById。
            const buffered = Game.shard?.name === "shard3";
            const staggered = buffered && global.taskDispatchThrottle !== false;
            if (staggered && (Game.time + room.hashCode()) % 2 != 0) return;
            let otherLabs = obj.otherLabs.map(id => Game.getObjectById(id))
            let centerLabs = obj.centerLabs.map(id => Game.getObjectById(id))
            // Layout cache can expire between checks, so react defensively to a
            // destroyed center or output lab and let checkLabs rebuild next tick.
            if(centerLabs.some(e => !e) || otherLabs.some(e => !e)){
                obj["stat"] = 'clear'
                delete obj["reacting"];
                delete obj._labCheckedTick;
                return;
            }
            if(obj["stat"]=='clear'||obj["stat"]==undefined){
                if(otherLabs.concat(centerLabs).filter(e => e && e.store.getLabReactionCnt()).length == 0) {
                    obj["stat"] = 'fill'
                }else{
                    obj["stat"] = 'clear'
                }
            }else if(obj["stat"]=='fill'){
                let a = LAB_REACTIONS[obj["reacting"]][0]
                let b = LAB_REACTIONS[obj["reacting"]][1]
                const centerA = storeAmount(centerLabs[0], a);
                const centerB = storeAmount(centerLabs[1], b);
                const minInput = reactionMinInput();
                if(centerA >= minInput && centerB >= minInput){
                    obj["stat"] = 'reacting' //两边各有一次用量就开跑，carrier 继续补满
                }
                if((centerLabs[0].store.getLabReactionResType()!=a&&centerLabs[0].store.getLabReactionCnt()!=0)||
                    (centerLabs[1].store.getLabReactionResType()!=b&&centerLabs[1].store.getLabReactionCnt()!=0)){
                    obj["stat"] = 'clear' // 如果混进其他东西
                    delete obj["reacting"];
                }
                else if(!room.carryLabs&&((centerA + roomMassStock(room,a) < minInput)||
                    (centerB + roomMassStock(room,b) < minInput))){
                    obj["stat"] = 'clear'
                    delete obj["reacting"];
                }
            }
            let reactRt = REACTION_TIME[obj["reacting"]] || 0;
            if (obj["stat"] == 'reacting' && (!obj["reacting"]||
                (centerLabs[0].store.getLabReactionResType()||LAB_REACTIONS[obj["reacting"]][0])!=LAB_REACTIONS[obj["reacting"]][0]||
                (centerLabs[1].store.getLabReactionResType()||LAB_REACTIONS[obj["reacting"]][1])!=LAB_REACTIONS[obj["reacting"]][1])){
                obj["stat"] = 'clear'
            }else if(obj["stat"] == 'reacting' && reactRt > 0){
                // Actual cooldown avoids a second phase lock on shard3's
                // buffered scan, notably for odd reaction durations.
                if(buffered && Game.cpu.bucket < 8000) return;
                const a = LAB_REACTIONS[obj["reacting"]][0];
                const b = LAB_REACTIONS[obj["reacting"]][1];
                const boosting = new Set(_.values(boostLabMap).flat());
                let eligible = 0, fullBlocked = 0;
                for(let lab of otherLabs){
                    if(lab.cooldown > 0)continue;
                    if(boosting.has(lab.id))continue;
                    eligible++;
                    let code = lab.runReaction(centerLabs[0],centerLabs[1])
                    if(code==ERR_TIRED){
                        continue;
                    }else if(code == ERR_FULL){
                        // 单只产物 lab 满了不该中断整间反应
                        fullBlocked++;
                        continue;
                    }else if(code == ERR_NOT_ENOUGH_RESOURCES){
                        const supplyA = storeAmount(centerLabs[0],a) + roomMassStock(room,a);
                        const supplyB = storeAmount(centerLabs[1],b) + roomMassStock(room,b);
                        // shard2 仓库/终端还有料、只是 carrier 还在补 center lab：保持反应态等待；
                        // 真正没料了才收尾换配方。shard3 维持原立即收尾，避免额外轮询。
                        if(fastLabRefill() && supplyA >= REACTION_AMOUNT && supplyB >= REACTION_AMOUNT) break;
                        obj["stat"] = 'clear'
                        delete obj["reacting"];
                        break;
                    }
                }
                if(obj["stat"] == 'reacting' && eligible > 0 && fullBlocked == eligible){
                    obj["stat"] = 'clear'
                    delete obj["reacting"];
                }
            }
        }
        // else{
        //     obj["stat"]='clear'
        // }
        // obj["stat"]='clear'
        // delete obj["reacting"];
    },

};

// Game.creeps["820508"].addTask(StationLab.generatorBoostTask("build",16,0)).addTask(StationLab.generatorBoostTask("capacity",17,0))
// Game.creeps["818719"].addTask(StationLab.generatorBoostTask("capacity",50-17,0))
// StationHive.trySpawn(Game.rooms.W8N3,"global",ManagerCreeps.calcBodyPart({ [MOVE]: 5, [HEAL]: 5 }),"heal",StationLab.generatorBoostTask("heal",5,0).concat(StationLab.generatorBoostTask("fatigue",5,0)))
// StationHive.trySpawn(Game.rooms.W8N3,"W8N3",ManagerCreeps.calcBodyPart({ [MOVE]: 17, [CARRY]: 33 }),"carrier",StationLab.generatorBoostTask("capacity",33,0))
//

global.StationLab=pro;
