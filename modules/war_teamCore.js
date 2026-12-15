/**
 * 完全以旗帜为管理的战斗系统（适合微操）
 */


/**
 * creep._usingAttack 是否使用过近战击了
 * creep._usingHeal 是否使用过治疗击了
 * creep._usingRangeAttack 是否使用过范围攻击击了
 */


global.warMap = {
    roomCost: {},//缓存地形
    roomStructures: {},//缓存建筑
    roomCreeps: {},//敌对爬
    roomTowers:{},//塔伤
    roomDamegeMap:{}//伤害图
}


const POS_MARK = ['↖', '↗', '↘', '↙'];
const POS_MARK_INDEX = {['↖']:0, ['↗']:1, ['↘']:2, ['↙']:3};
const POS_MARK_MAP = {['↖']:[0, 0], ['↗']:[1, 0], ['↙']:[0, 1], ['↘']:[1, 1]};
const MASK_POS_MAP = [['↖','↗'],['↙', '↘']];
const SPAWN_TEAM_TTL = 2000;


Creep.prototype.doNothing=function () {
};


Creep.prototype.registerFlag1t=function () {
    if(this.spawning)return;
    let flag = this.headTaskFlag();
    if(flag){
        // Lab timeout must not admit a partially boosted 1W3H. Cancel its pending
        // departure and recycle the incomplete wave; the template may retry later.
        if (flag.memory.requireFullT3 && !flag.memory.fullT3Ready) {
            // execRegFun visits every task in the stack, including the future
            // combat registration while Lab boosting is still the active task.
            if (this.lastTask()?.taskName === 'boostCreepBodyPart') return;
            const complete = this.body?.length === 50 && this.body.every(p => p.boost?.startsWith('X'));
            if (flag.memory.boostFailedAt || !complete) {
                if (!flag.memory.boostFailedAt && this.memory.boostDoneTime === Game.time) return;
                flag.memory.boostFailedAt ||= Game.time;
                this.popTask().addTask(UtilsTask.taskData('recycleCreep'));
                return;
            }
        }
        if(!flag._creeps) flag._creeps = []
        if (!flag._creeps.includes(this)) flag._creeps.push(this);

        if(!flag.memory.creeps)flag.memory.creeps= []
        if(!flag.memory.creeps.contains(this.id))
            flag.memory.creeps.push(this.id)
    }
};

/**
 * 生产管理 粒度：小队
 * 旗子：spawnTeam_{roomName}_{index}
 * 生产时必须有3个以上的爬才会生产
 */
global.SpawnTeam = {
    getQueueMemory(flag) {
        if (!flag) return undefined;
        if (flag.memory && Array.isArray(flag.memory.spawnList)) return flag.memory;
        if (Game._powerBankSpawnQueues && Game._powerBankSpawnQueues[flag.name]) return Game._powerBankSpawnQueues[flag.name];
        return Memory.powerBankSpawnQueues && Memory.powerBankSpawnQueues[flag.name];
    },
    removeQueue(flag) {
        if (Game._powerBankSpawnQueues) delete Game._powerBankSpawnQueues[flag.name];
        if (Memory.powerBankSpawnQueues) delete Memory.powerBankSpawnQueues[flag.name];
        flag.remove();
    },
    hasSpawnList(flag) {
        let memory = this.getQueueMemory(flag);
        return !!(memory && Array.isArray(memory.spawnList));
    },
    exec (flag){
        if(!flag)return Logger.log("WarTeam", "flag can not exit");
        let memory = this.getQueueMemory(flag);
        if (!memory || !Array.isArray(memory.spawnList)) {
            Logger.warning("WarTeam", "Removing invalid spawnTeam flag", flag.name);
            this.removeQueue(flag);
            return;
        }
        if (Game.shard?.name==="shard3" && global.ResourceDispatch) {
            const task=memory.spawnList[0]?.tasks?.find(t=>t.taskName==="AttackerPB" || t.taskName==="HealerPB");
            if (task) {
                const mission=Game.flags[task.flagName];
                if (!mission) return this.removeQueue(flag);
                if (task.taskName==="AttackerPB" && !ResourceDispatch.allows("powerBank",mission)) return;
            }
        }
        if (memory.requiredT3Flag && Game.flags[memory.requiredT3Flag]?.memory?.boostFailedAt) {
            this.removeQueue(flag);
            return;
        }
        if (!memory.spawnList.length) {
            this.removeQueue(flag);
            return;
        }
        // Spawn queues are short-lived: once a request is blocked by an
        // unavailable spawn, keeping it forever turns one combat flag into a
        // permanent per-tick CPU cost. Old queues had no timestamp, so they
        // are deliberately treated as legacy state and discarded on reload.
        if (!Number.isFinite(memory.createdAt)
            || Game.time - memory.createdAt > SPAWN_TEAM_TTL) {
            Logger.warning("WarTeam", "Removing expired spawnTeam flag", flag.name);
            this.removeQueue(flag);
            return;
        }
        let room = Game.rooms[flag.pos.roomName];
        if(!room||!room.my){
            flag.remove();
            return Logger.log("WarTeam", "room "+flag.pos.roomName+" is not yours");
        }

        let list = memory.spawnList;
        // 训练房（Memory.trainingHome）不做 5-carrier 补车门槛：否则 spawn
        // 会一直补车、战队列饿死（私服实测 9 分钟无队员出生）。
        const needCarry = Memory.trainingHome ? 1 : list.length + 1;
        if(room.creeps("carrier",false).filter(e=>(e.ticksToLive||1500)>150).length<needCarry)
            if(room.creeps("carrier").filter(e=>(e.ticksToLive||1500)>150).length>=1)StationHive.trySpawn(room,room.name,StationCarry.getCarrierBodyConfig(room),"carrier",[])
        if(room.creeps("carrier",false).filter(e=>(e.ticksToLive||1500)>150).length<needCarry)
            return;

        let head = list.head();
        if(head){
            let result = StationHive.trySpawn(flag.room,flag.room.my?flag.room.name:"global",head.body,"team",head.tasks)
            if(result)list.shift();
        }

    }

}


global.ManageTeam = {
    checkSquare(flag){
        let creeps = flag._creeps;
        if(!creeps||creeps.filter(e=>!e.spawning).length<4)return false;
        return action.team4checkSquarePos(flag)
    },
    execCalDamage  ( flag ){
        if(flag._creeps)flag._creeps = flag._creeps.filter(e=>!e.spawning && e.lastTask()?.regFun==="registerFlag1t")
        if(!flag._creeps||!flag._creeps.length)return false;

        action.autoHealTeamActive(flag); // 得到是否逃跑
        action.avoidHostile(flag);
        action.autoAttackTeam(flag);

        // log(Game.cpu.getUsed() - t)
    },

    execCalTarget  ( flag ){
        if(!flag._creeps || !flag._creeps.length) return;
        action.targetFilter(flag);
        let creeps = flag._creeps;
        if(creeps)creeps.forEach(e=>WarCache.getRoomStructures(e.room.name))//刷新全部建筑缓存
        if(creeps.length==1)ManageTeam.execTeam2(flag);
        else if(creeps.length==2)ManageTeam.execTeam2(flag);
        else if(creeps.length>2)ManageTeam.execTeam4(flag);

        // log(Game.cpu.getUsed() - t)
    },
    execTeam2(flag){

        if (action.finishPairCrossing(flag)) return;
        if(flag.memory.mode=="line"){
            if(flag._creeps.length==2)action.team4together(flag)
            else flag._creeps[0].moveTo(flag)
        }
        else if(!action.checkTeam2(flag)){
            action.team2together(flag)
        }else {
            action.targetFocus(flag)
            action.team2moveToTarget(flag)
        }

    },
    execTeam4(flag){

        if(action.debugShow)flag._creeps.filter(e=>e.body).map(e=>HelperVisual.showText(e,e.possibleHealDamage(),undefined,"green",0.3))

        // let currRoom = flag._creeps.head().room;
        // if(currRoom.my&&!currRoom.find(FIND_HOSTILE_CREEPS).length&&(flag.pos.roomName!=currRoom.name)){
        //     action.team4together(flag)
        // }
        // else
        if(flag.memory.mode=="line"){
            action.team4together(flag)
        }
        else if(!action.team4checkSquarePos(flag)){
            if(!action.team4reSquarePos(flag))
                action.team4together(flag)
        }else {
            action.targetFocus(flag)
            action.team4moveToTarget(flag)
        }
    }
}



let teamPathCache={}

let action = {
    debugShow:false,
    // neutralStructures: new Set(['road','keeperLair','container','controller','extractor']), //,'terminal','storage'
    /** 根据爬的伤害先排个序 */
    sortTeamByDamage: creeps => creeps.map(e=>[e,e.possibleDamage(true,1,false,true)])
        // 原比较器返回布尔（coerce 成 0/1 且 > 分支返回 0 视为相等），排序不一致
        .sort((a,b)=>a[1]==b[1]?a[0].id.localeCompare(b[0].id):b[1]-a[1])
        .map(a=>a[0]),
    // checkCreeps  (flag) {
    //     if(!flag._creeps) return;
    //
    //     // log(flag._creeps.map(e=>e.id))
    // },
    /** 标记 爬的位置 */
    checkTeam4Pos  (flag){
        let originPos = action.getOriginPos(flag)
        flag._directCreeps= {}
        flag._creeps.forEach(e=>{
            let pos = e.pos.crossRoomSubPos(originPos)
            // HelperVisual.showText(e,pos.x+" "+pos.y)// 如果出现 2 和 -1的情况说明在边界并且下一tick不会重合
            // 小队跨房门 / 非标准队形时差值会出现 -1/2，MASK_POS_MAP 只有 0/1：
            // 裸查表 undefined 下标抛 TypeError，该旗当 tick 全队停摆。越界爬
            // 本 tick 不参与队形标记。
            const mark = MASK_POS_MAP[pos.x] && MASK_POS_MAP[pos.x][pos.y];
            if (mark) flag._directCreeps[mark] = e
        })
    },
    /**
     * 附近有敌人时不休眠
     * @param flag
     */
    checkNotSleep(flag){
        if (flag._creeps.find(e => e.pos.findInRange(FIND_HOSTILE_CREEPS, 5).length > 0))
            flag.memory.lastCalPath=0
    },
    switchTeam4Pos  (flag){
        let originPos = action.getOriginPos(flag)
        let targetPos = flag._targetPos;
        if (flag._creeps.map(e => e.pos.roomName).toSet().size>1) return false;// 如果不都是一个房间的
        // if(flag._creeps.find(e=>e.pos.isBorder()))return false;
        if(!targetPos||Game.time%2==0)return false;

        if(action.debugShow&&targetPos.roomName==originPos.roomName){
            HelperVisual.showLine(
                {x:originPos.x+0.5,y:originPos.y+0.5,roomName:originPos.roomName},
                {x:targetPos.x,y:targetPos.y,roomName:targetPos.roomName},
                "yellow")
        }

        let diff = targetPos.crossRoomSubPos(originPos)
        diff.x-=0.5;diff.y-=0.5;

        if(Math.min(Math.abs(diff.x),Math.abs(diff.y))>5)return false;

            let directA = MASK_POS_MAP[diff.x>0?1:0][diff.y>0?1:0];// 第一个输出位置
        let directB//第二个输出位置
        let directC//第三个输出位置 B的反方向
        let directD = POS_MARK[(POS_MARK_INDEX[directA]+2)%4] //第4个输出位置， A的反方向

        // let t = []
        let rotate45 = {x:-diff.x+diff.y,y:diff.x+diff.y} // 先旋转45度
        if(rotate45.x==0||rotate45.y==0){// 正好在对线上
            directB = POS_MARK[(POS_MARK_INDEX[directA]+3)%4]; //直接找邻座的
        }else{
            directB = MASK_POS_MAP[rotate45.y>0?1:0][rotate45.x>0?1:0]; // 旋转后就算第二个输出的位置
            if(directA==directB)directB=POS_MARK[(POS_MARK_INDEX[directA]+3)%4] // 如果位置和第一个一样就换个方向
        }
        directC = POS_MARK[(POS_MARK_INDEX[directB]+2)%4]

        // if (action.debugShow) {
        //     [directA,directB,directC,directD].forEach(directA=>
        //         HelperVisual.showText(originPos.roomName,directA, {x:originPos.x+POS_MARK_MAP[directA][0],y:originPos.y+POS_MARK_MAP[directA][1]})
        //     )
        // }

        // 现在已经获取了位置了
        // 开始交换位置

        // A dismantler cannot damage a creep. Give the contact tile to
        // the melee attacker when clearing the remaining guards.
        const fightingCreep = flag._targets?.some(t => t.body && t.pos.isEqualTo(targetPos));
        const damageMap = flag._creeps.map(c => [c.id,c.possibleDamage(!fightingCreep,1,false,true)]).toMap()
        let switchPos = function (dir,others){
            let currentCreep = flag._directCreeps[dir]; // 这里可以为空
            let currentDamage = flag._directCreeps[dir]?damageMap[flag._directCreeps[dir].id]:0;
            let damage = 0;
            let damageCreep = 0;
            let direct = undefined
            others.map(e=>[e,flag._directCreeps[e]]).forEach(e=>{if(e[1]){ // 找比他伤害更高的爬
                let d = damageMap[e[1].id];
                if(damage<d){
                    damage = d;
                    damageCreep = e[1];
                    direct = e[0]
                }}
            })
            if(direct&&currentDamage<damage){ // 交换位置
                flag._directCreeps[direct]=currentCreep;
                flag._directCreeps[dir]=damageCreep;
            }
        }
        switchPos(directA,[directB,directC,directD]);
        switchPos(directB,[directC,directD]);
        switchPos(directC,[directD]);
        flag._creeps.forEach(e=>e.memory.dontPullMe=false)
        let switched = false;// 标记是否交换过
        for(let k in flag._directCreeps){
            let creep = flag._directCreeps[k];
            if (creep) {
                let vec = POS_MARK_MAP[k]
                if(!vec)continue;
                if(originPos.x+vec[0]<0||originPos.x+vec[0]>49||originPos.y+vec[1]<0||originPos.y+vec[1]>49)continue
                let pos = new RoomPosition(originPos.x+vec[0],originPos.y+vec[1],creep.pos.roomName);
                if(pos.x!=creep.pos.x||pos.y!=creep.pos.y){
                    creep.moveTo(pos)
                    switched =true
                }
            }
        }
        flag._creeps.forEach(e=>e.memory.dontPullMe=true)
        return switched
    },
    /**  获取左上角的位置,3个爬的时候,new 一个新的RoomPosition */
    getOriginPos (flag) {
        if(flag._creeps.length<3)return flag._creeps.head().pos
        if(flag._originPos)return flag._originPos;

        if(flag._creeps.length<3)throw new Error("creeps should more than 2")
        let creeps = flag._creeps;
        let pos =  (() => {
            let top = undefined;// 如果是上面的改成左上角的
            for (let i = 0; i < creeps.length; i++) {
                for (let j = 0; j < creeps.length; j++) {
                    if (i == j) continue
                    let vector = creeps[j].pos.crossRoomSubPos(creeps[i])
                    if (vector.x >= 1 && vector.y >= 1)
                        return creeps[i].pos //如果是左上角的直接返回
                    if (vector.x >= 1 && vector.y == 0) {
                        top = creeps[i].pos// 记录右上角的
                    }
                }
            }
            if(flag._creeps.length==3&&top){ // 如果只有3个特判一下
                let cnt = 0;
                creeps.forEach(e=>{
                    let vec = e.pos.crossRoomSubPos(top)
                    if(vec.x>=1&&vec.y==0)cnt+=1
                    if(vec.y>=1&&vec.x==0)cnt+=1
                })
                if(cnt==2)return top;
            }
            if (top) return top.getDirectPos(LEFT)// 右上角的左边
        })()
        flag._originPos = pos;
        // if(pos)HelperVisual.showText({pos:pos},"X")
        return pos
    },
    /**
     * 添加{pos,range}
     * @param flag
     * @param objs []
     */
    addAvoidObj(flag,objs) {
        if(!flag._avoidObj)flag._avoidObj = objs
        else flag._avoidObj = flag._avoidObj.concat(objs)
    },
    avoidInRange(flag,range){
        let creeps = flag._creeps
        let rooms = creeps.map(e=>e.room)
        if(flag.room)rooms.push(flag.room)
        rooms=_.uniq(rooms)
        let hostiles = rooms.map(e=>e.find(FIND_HOSTILE_CREEPS)).flat().filter(e=>{
            if(!e.getActiveBodyparts(RANGED_ATTACK)&&!e.getActiveBodyparts(ATTACK))return;
            return !creeps.find(c=>c.pos.crossRoomGetRangeTo(e)>range+5)
        })
        return hostiles.map(e=>{return {pos:e.pos,range:range+(e.getActiveBodyparts(RANGED_ATTACK)?3:1)}})
    },
    /** 获得小队内全部近距离治疗的sum */
    // getTeamHeal:flag=>flag._creeps.filter(e=>e.body).map(e=>e.pos.isBorder()?e.possibleHealDamage()/2:e.possibleHealDamage()).sum(),
    getSmallMove(flag) {
        let startPos = action.getOriginPos(flag); // 第一个爬作为起始位置
        let checkTeamMoveAble = (direction)=>{
            let pos = startPos.getDirectPos(direction)
            let nextTeamPos = _.values(POS_MARK_MAP).map(e=>new RoomPosition(pos.x+e[0],pos.y+e[1],pos.roomName))
            let nextCheckPos = nextTeamPos.filter(e=>!flag._creeps.find(c=>c.pos.isEqualTo(e)))
            return nextCheckPos.every(e=>e.walkable(true))
        }
        if (flag._attackingTarget) {
            let targetPos = flag._attackingTarget.pos
            let diffX =targetPos.x-startPos.x
            let diffY =targetPos.y-startPos.y
            if(diffX==-1&&diffY==-1){ // 左上角
                if(checkTeamMoveAble(LEFT))return LEFT
                if(checkTeamMoveAble(TOP))return TOP
            }else if(diffX==2&&diffY==-1){// 右上角
                if(checkTeamMoveAble(TOP))return TOP
                if(checkTeamMoveAble(RIGHT))return RIGHT
            }else if(diffX==2&&diffY==2){// 右下角
                if(checkTeamMoveAble(RIGHT))return RIGHT
                if(checkTeamMoveAble(BOTTOM))return BOTTOM
            }else if(diffX==-1&&diffY==2){// 左下角
                if(checkTeamMoveAble(BOTTOM))return BOTTOM
                if(checkTeamMoveAble(LEFT))return LEFT
            }
        }
        return undefined
        // if (!(startPos.x > 0 && startPos.y > 0 && startPos.x < 48 && startPos.y < 48)) return undefined; // 边界不移动
    },
    /**
     *
     * @param flag
     * @param nextPos
     * @return {Boolean|OK} OK 能走 , true 代表被creep挡住了，false代表被建筑挡住了
     * ！！！ false == 0 切记用 ===
     */
    getNextMoveOtherCreepInTheWay(flag, nextPos){
        if(!nextPos)return true;
        let creeps = flag._creeps;
        // if (creeps.map(e => e.pos.roomName).toSet().size>1) return 1;// 如果不都是一个房间的
        let direct = [RIGHT,BOTTOM_RIGHT,BOTTOM];
        let poss = creeps.length>=3?direct.map(d=>nextPos.getDirectPos(d)):[];
        poss.push(nextPos);
        if(!poss.every(e=>creeps.find(c=>e.isEqualTo(c))||e.walkable(true))){ // 如果无法通行
            return !poss.find(e => Game.rooms[e.roomName] && e.lookFor(LOOK_STRUCTURES).find(e => e.hits));

        }
        return OK;
    },
    /**
     * 如果没有危险的时候 进行休眠操作
     * @param flag
     */
    stayAndSleepFindPath(flag){
        if(flag._creeps.head().ticksToLive%7==0)return action.getSmallMove(flag)
        // if(flag._needFlee||flag._needAvoid)flag.memory.lastCalPath = 0;
        // else {
        //     delete teamPathCache[flag.name]
        // }
    },
    checkCachePathOK(flag){
        let startPos = action.getOriginPos(flag);
        return  teamPathCache[flag.name]&&teamPathCache[flag.name].length&&startPos.isCrossRoomNearTo(teamPathCache[flag.name][0])
    },
    directionByCachePath(flag){
        let startPos = action.getOriginPos(flag);
        if(!(teamPathCache[flag.name]&&teamPathCache[flag.name].length&&startPos.isCrossRoomNearTo(teamPathCache[flag.name][0])))return undefined;
        let nextPos = teamPathCache[flag.name][0];
        let direct = startPos.getDirectionTo(nextPos)
        teamPathCache[flag.name].shift();
        if(!direct){// 如果是边界，会两边的边界都会有pos，简直妈的智障
            nextPos = teamPathCache[flag.name][0];
            direct = startPos.getDirectionTo(nextPos);
            teamPathCache[flag.name].shift();
        }

        let result = action.getNextMoveOtherCreepInTheWay(flag,nextPos);
        if(result===OK)return direct;
        if(result===false){
            // action.stayAndSleepFindPath();
            return undefined;
        }
    },
    /** 获得小队的路径 */
    getTeamPathDirection (flag, goals,pathMode){

        if(flag._creeps.filter(e=>e.fatigue).length)return undefined;// 有人疲劳不走
        //goal 可以是一个object 也可以是一个数组很多个object {pos,range}
        let creeps = flag._creeps;
        let lastPathMode = flag.memory.pathMode;
        flag.memory.pathMode = pathMode;
        let startPos = action.getOriginPos(flag);


        let flee1Tick = pathMode==lastPathMode && (creeps.every(e=>e.hitsMax==e.hits) || !creeps.find(e=>e.pos.isBorder()));
        if((flee1Tick&&!pathMode)&&action.checkCachePathOK(flag))
            return action.directionByCachePath(flag)

        // 如果不是我的房间启动阀清理spawn模式
        const forceSpawn = flag.room && !flag.room.my
            && creeps.some(c => Game.map.getRoomLinearDistance(c.room.name,flag.room.name) <= 1)
            && goals.some(s => s.structureType === STRUCTURE_SPAWN || s.structureType === STRUCTURE_TOWER);
        let checkAttackingStructs = ()=>creeps.every(e=>!e.pos.isBorder())&&goals.find(e=>creeps.find(c=>e.pos.isNearTo(c))) // 如果靠近建筑就不寻路了
        if((flee1Tick&&!pathMode)&&(flag.memory.lastCalPath+10 > Game.time || (forceSpawn&&creeps.head().ticksToLive%30&&checkAttackingStructs()))){
            if(flag._creeps.head().ticksToLive%7==0)return action.getSmallMove(flag)
            return undefined;
        }
        let newGoals = [];

        let needFlee = pathMode=="flee"?1:0
        // todo 改距离
        const reach = !pathMode && action.checkRanged(flag) ? 3 : 1;
        goals.forEach(e=>e._range=(!needFlee||!e.body)?reach:(e.getActiveBodyparts(RANGED_ATTACK)?5:(e.getActiveBodyparts(ATTACK)?3:1)))

        let visited = {}
        let rangePlus = pathMode=="avoid"?2:(pathMode=="flee"?7:0);
        if(creeps.length==2&&rangePlus)rangePlus+=1//两人小队要多一个格
        goals = goals.sort((a,b)=>(b._range||0)-(a._range||0))
        if(creeps.length<3){
            for (const item of goals) { // 1-2人模式
                if (item.pos.x == 0 || item.pos.y == 0 || item.pos.x == 49 || item.pos.y == 49) continue;//在边缘的不算移动目标 防止卡房门了
                let p = new RoomPosition(item.pos.x, item.pos.y, item.pos.roomName)
                if(!visited[p.hashCode()]){
                    visited[p.hashCode()]=true
                    newGoals.push({ pos: p, range: rangePlus+(item._range || 1) });
                }
            }
        }else {
            for (const item of goals) { // 4人模式
                if (item.pos.x == 0 || item.pos.y == 0 || item.pos.x == 49 || item.pos.y == 49) continue;//在边缘的不算移动目标 防止卡房门了
                for (const itemA of [[0, 0], [-1, 0], [0, -1], [-1, -1]]) {
                    let p = new RoomPosition(item.pos.x + itemA[0], item.pos.y + itemA[1], item.pos.roomName)
                    if(!visited[p.hashCode()]){
                        visited[p.hashCode()]=true
                        newGoals.push({ pos: p, range: rangePlus+(item._range || 1) });
                    }
                }
            }
        }

        let avoidHostile =  (flag.memory.forceStructs) && (pathMode!="flee"&&pathMode!="avoid") //creeps.find(creep=>creep.getActiveBodyparts(WORK)) ||
        let ret = PathFinder.search(
            startPos, newGoals, {
                roomCallback (roomName) {
                    return WarCache.getMoveAbleCostMatrix(
                        roomName,
                        flag._creeps,
                        flag._canHeal ,
                        flag._avoidObj,
                        rangePlus,
                        avoidHostile,
                        creeps.length>=3,
                        forceSpawn,
                        pathMode?50:5, pathMode==="flee"
                    );
                },
                flee: pathMode=="flee",
                maxRooms:creeps.head().pos.roomName==flag.pos.roomName?2:16,
                maxOps:6000
            }
        );

        if(action.debugShow){
            // HelperVisual.showText(creeps.last(),action.getNextMoveOtherCreepInTheWay(flag,ret.path.head()),"blue")
            if(ret.path.length)HelperVisual.showPath(ret.path,"red")
        }
        if(ret.path.length==0||action.getNextMoveOtherCreepInTheWay(flag,ret.path.head())!==OK){
            action.stayAndSleepFindPath(flag)
            flag.memory.lastCalPath = Game.time;
            return undefined;
        }
        teamPathCache[flag.name] = ret.path
        flag.memory.targetPos = ret.path.last();
        return startPos.getDirectionTo(ret.path.shift())
    },
    // Predict each possible focus separately: a tower cannot fire at all
    // four members at once. Forecasting must never submit an intent.
    incoming(flag, tick) {
        const {power, afterTough, distance, support} = WarDamageCal;
        const creeps = flag._creeps;
        const hostileCreepsByRoom = flag._hostileCreepsByRoom ||= {};
        const hostileTowersByRoom = flag._hostileTowersByRoom ||= {};
        return creeps.map(c => {
            const room = c.room;
            const enemies = hostileCreepsByRoom[room.name] ||= room.getHostileCreeps();
            const towers = hostileTowersByRoom[room.name] ||= room.getHostileStructures()
                .filter(t => t.structureType === STRUCTURE_TOWER && t.store[RESOURCE_ENERGY] >= 10);
            const tower = towers.reduce((sum,t) => sum + t.getDamageTo(c), 0);
            let raw = tower;
            for (const enemy of enemies) {
                const d = distance(c, enemy);
                if (d > 3 + tick || enemy.spawning) continue;
                const p = power(enemy);
                const reaches = r => d <= r || (d <= r + tick && !enemy.fatigue
                    && enemy.touchAbleNTickInRange(c, tick, r, 1));
                if (p.ranged && reaches(3)) raw += p.ranged;
                if (p.melee && reaches(1)) raw += p.melee;
            }
            const damage = afterTough(c, raw), available = support(c, creeps);
            const remaining = Math.min(c.hitsMax, c.hits - damage + available);
            // A second volley sees only the armor actually left after healing.
            const unsafe = raw > 0 && (remaining <= 0 || damage > available
                && afterTough(c, raw, remaining) > available);
            return {c, raw, tower, damage, missing:c.hitsMax - c.hits, unsafe};
        });
    },
    healTeam(flag, forecast) {
        const {power, distance} = WarDamageCal;
        const patients = forecast.map(f => ({...f, need:f.missing + f.damage}));
        // Mobile defenders frequently mark a patient before the battery
        // fires. Attribute their shots once, to a reachable wounded unit
        // or healer. Keep the conservative per-member forecast for retreat.
        for (const [roomName,enemies] of Object.entries(flag._hostileCreepsByRoom || {})) {
            if (!flag._hostileTowersByRoom?.[roomName]?.length) continue;
            for (const enemy of enemies) {
                if (enemy.spawning) continue;
                const p = power(enemy);
                if (!p.ranged && !p.melee) continue;
                let focus, best = -1, incoming = 0;
                for (const patient of patients) {
                    const d = distance(enemy, patient.c);
                    const raw = (d <= 3 ? p.ranged : 0) + (d <= 1 ? p.melee : 0);
                    if (!raw) continue;
                    const score = patient.missing + power(patient.c).heal / HEAL_POWER + (patient.marked || 0);
                    if (score > best) { focus = patient; best = score; incoming = raw; }
                }
                if (focus) focus.marked = (focus.marked || 0) + incoming;
            }
        }
        // Spend direct heals first. A ranged heal consumes the ranged shot.
        const healers = flag._creeps.filter(c => power(c).heal)
            .sort((a,b) => power(b).heal - power(a).heal);
        for (const healer of healers) {
            let best, score = 0, amount = 0, ranged;
            for (const patient of patients) {
                if (patient.need <= 0) continue;
                const d = distance(healer, patient.c);
                if (d > 3) continue;
                const heal = d <= 1 ? power(healer).heal : power(healer).rangedHeal;
                // A full-health frontliner under six close towers can lose
                // all its armor in a single tick. Estimate focus from unmitigated
                // tower pressure, missing HP and active healing potential.
                const emergency = patient.need >= patient.c.hitsMax;
                const priority = (emergency ? 100000 : 0) + (patient.tower
                    ? patient.tower + power(patient.c).heal / HEAL_POWER
                        + patient.missing + (patient.marked || 0)
                        - (d > 1 ? power(healer).heal - heal : 0)
                    : Math.min(patient.need, heal) + patient.missing + patient.need / 10);
                if (priority > score) {
                    best = patient; score = priority; amount = heal; ranged = d > 1;
                }
            }
            if (!best) continue;
            const result = ranged ? healer.rangedHeal(best.c) : healer.heal(best.c);
            if (result !== OK) continue;
            best.need -= amount;
            healer._usingHeal = true;
            if (ranged) healer._usingRangeAttack = true;
        }
    },
    // Rank only hittable tiles. A private rampart inherits the objective
    // underneath it. Roads and containers never draw fire off a live tower.
    structures(flag, creep) {
        const selected = flag._targets_select || [];
        const priority = {tower:1, spawn:2, rampart:3, constructedWall:4, road:8, container:8};
        const tiles = new Map();
        for (const s of creep.pos.findInRange(FIND_STRUCTURES, 3)) {
            if (!s.hits || s.my || s.structureType === "powerBank" || s.structureType === "controller") continue;
            const key = s.pos.x * 50 + s.pos.y;
            const score = selected.some(t => t.pos.isEqualTo(s.pos)) ? 0 : priority[s.structureType] ?? 5;
            const previous = tiles.get(key);
            if (!previous) tiles.set(key, {target:s, score});
            else {
                if (s.structureType === STRUCTURE_RAMPART
                    || previous.target.structureType !== STRUCTURE_RAMPART && score < previous.score) previous.target = s;
                previous.score = Math.min(previous.score, score);
            }
        }
        return [...tiles.values()].sort((a,b) => a.score-b.score || a.target.hits-b.target.hits)
            .map(t => t.target);
    },
    autoAttack(flag, creep, list) {
        if (!list.length) return;
        const {distance, power} = WarDamageCal;
        const p = power(creep);
        if (p.ranged && !creep._usingRangeAttack) {
            const target = list.find(t => distance(creep, t) <= 3);
            if (target) {
                // At range one splash retains full primary damage. Neutral
                // walls and roads require a single-target intent.
                const splash = distance(creep, target) === 1 && target.owner && list.length > 1;
                const code = splash ? creep.rangedMassAttack() : creep.rangedAttack(target);
                if (code === OK) {
                    creep._usingRangeAttack = true;
                    flag._attackingTarget ||= target;
                }
            }
        }
        if (creep._usingHeal || creep._usingAttack || !(p.work || p.melee)) return;
        const target = list.find(t => (p.melee || t.structureType) && distance(creep,t) <= 1);
        if (!target) return;
        const code = target.structureType && p.work > p.melee ? creep.dismantle(target) : creep.attack(target);
        if (code === OK) {
            creep._usingAttack = true;
            flag._attackingTarget ||= target;
            if (creep.room.my && !target.structureType && creep.lastTask()?.taskName === "defenseAttacker") {
                const hits = creep.room._defenseHits ||= new Map();
                hits.set(target, (hits.get(target) || 0) + p.melee);
            }
        }
        // Room towers belong to StationTower (sentry rescue, safe mode and
        // shared focus). Never spend a tower intent from a travelling squad.
    },
    antiAttackAble(flag){
        if(flag._creeps.length!=4)return false;
        if(flag._creeps.find(e=>e.pos.isBorder()))return false;
        let attacker = flag._creeps.filter(e=>e.getActiveBodyparts(ATTACK));
        if(attacker.length!=2)return false;
        if(flag._creeps.find(e=>e.hits!=e.hitsMax))return false;
        let hostile_all = attacker[0].pos.findInRange(FIND_HOSTILE_CREEPS,4).filter(e=>e.getActiveBodyparts(ATTACK)||e.getActiveBodyparts(RANGED_ATTACK))
        let hostile_attacker = hostile_all.filter(e=>e.getActiveBodyparts(ATTACK)&&attacker.every(a=>e.pos.inRangeTo(a,3)))
        if(hostile_attacker.length!=1)return false;
        if(hostile_attacker[0].pos.findInRange(FIND_HOSTILE_STRUCTURES,2,{filter:e=>e.structureType==STRUCTURE_RAMPART}).length)return false;
        return true;
    },
    combatTargets(members) {
        const room = members[0].room;
        const enemies = room.getHostileCreeps().concat(room.find(FIND_HOSTILE_POWER_CREEPS));
        const {power, distance, volleyScore} = WarDamageCal;
        const scored = [];
        for (const enemy of enemies) {
            if (enemy.spawning || enemy.owner?.username === "lp136") continue;
            let raw = 0;
            for (const c of members) {
                const d = distance(c,enemy), p = power(c);
                if (d <= 3 && !c._usingRangeAttack) raw += p.ranged;
                if (d <= 1 && !c._usingHeal) raw += p.melee;
            }
            if (raw && !enemy.pos.coverRampart()) scored.push({enemy, score:volleyScore(enemy, raw, enemies)});
        }
        return scored.sort((a,b) => b.score-a.score || a.enemy.hits-b.enemy.hits
            || String(a.enemy.id).localeCompare(String(b.enemy.id))).map(e => e.enemy);
    },
    checkRanged(flag){
        return !flag._creeps.find(e=>e.getPartCnt(WORK)+e.getPartCnt(ATTACK))
    },
    clearPathCache(){
        // 原来是 `if(Game.__clearPathCache) return; Game.__clearPathCache = true`：
        // Game 上的属性每 tick 由引擎重建，但整个仓库都没有复位这个标记，所以
        // 本函数在全局生命周期里只会真正执行一次，之后 teamPathCache 只增不减
        // （一次性旗名 f4team_<time>_<rand> 会一直堆积）。
        // 改成按 tick 门闩后每 tick 最多清理一次。
        if(Game._clearPathCacheTick === Game.time) return;
        Game._clearPathCacheTick = Game.time
        for(let flagName in teamPathCache){
            if(!Game.flags[flagName]){
                delete teamPathCache[flagName]
            }
        }
    },
    // /**
    //  * 排队等待
    //  * @param flag
    //  * @return {boolean}
    //  */
    // teamLinedPos (flag){
    //     let creeps = flag._creeps;
    //     creeps[0].moveTo(flag)
    //     for(let i = 1;i<creeps.length;i++){
    //         creeps[i].moveTo(creeps[i-1])
    //     }
    //     return true;
    // },
    /**
     * 排队等待
     * @param flag
     * @return {boolean}
     */
    team4together (flag){
        let creeps = flag._creeps;
        creeps.forEach(e=>e.memory.dontPullMe = false);
        let allNear = true;
        // for(let i=0;i<creeps.length;i++)HelperVisual.showText(creeps[i],i)
        for(let i=1;i<creeps.length;i++){
            if(!creeps[i].pos.isCrossRoomNearTo(creeps[i-1]))
                allNear = false
        }
        // creeps[i-1].moveOuterBorder(i>1?creeps[i-2]:undefined,true);
        if(flag._creeps.find(e=>e.fatigue))return true;// 有人疲劳不走


        if(allNear){
            if(!flag.pos.isCrossRoomNearTo(creeps.head())){
                creeps.head().moveTo(flag);
                for(let i=1;i<creeps.length;i++){
                    creeps[i].moveTo(creeps[i-1]);
                }
                return true;
            }
        }else {
            // Keep the front of a disconnected column still. Moving two already
            // adjacent leaders into one another's tile made them swap in place,
            // while the trailing members kept chasing a changing destination.
            for(let i=1;i<creeps.length;i++){
                if(!creeps[i].pos.isCrossRoomNearTo(creeps[i-1]))
                    creeps[i].moveTo(creeps[i-1], {range: 1, reusePath: 5});
            }
            return false;
        }
        if(action.team4checkSquarePos(flag)) return true;
        return !action.team4reSquarePos(flag)
    },
    // In the handoff tick the front is already on the destination edge.
    // Waiting there bounces it back. The rear must step onto the matching
    // exit while the front steps inward, without counting a cross-room heal.
    finishPairCrossing(flag) {
        const pair = flag._creeps;
        if (pair.length !== 2 || pair[0].pos.roomName === pair[1].pos.roomName
            || flag.memory.mode === "flee" || pair.some(c => c.fatigue)) return false;
        const lead = pair.find(c => c.pos.isBorder());
        if (!lead) return false;
        const rear = pair.find(c => c !== lead);
        const exit = lead.pos.borderNextPos();
        if (rear.pos.isBorder() || !rear.pos.isNearTo(exit) || !exit.walkable(true)) return false;
        if (flag._needFlee || flag._needAvoid) {
            const risk = flag._forecast?.find(f => f.c === lead);
            if (!risk?.tower || risk.raw !== risk.tower || flag._avoidObj?.length) return false;
            const nextHits = lead.hits - risk.damage;
            const heal = WarDamageCal.power(rear).heal + WarDamageCal.power(lead).heal;
            if (nextHits <= 0 || WarDamageCal.afterTough(lead, risk.raw, nextHits) > heal) return false;
        }
        const step = lead.pos.nearPos(1).filter(p => !p.isBorder() && p.walkable(true))
            .sort((a,b) => a.crossRoomGetRangeTo(flag.pos) - b.crossRoomGetRangeTo(flag.pos))[0];
        if (!step) return false;
        const moved = lead.move(lead.pos.getDirectionTo(step));
        if (moved !== OK) return false;
        rear.move(rear.pos.getDirectionTo(exit));
        delete teamPathCache[flag.name];
        flag.memory.lastCalPath = 0;
        return true;
    },
    team2together (flag){
        let creeps = flag._creeps;
        if(creeps.last().pos.isBorder()){// 在边界的时候
            if(!creeps.head().pos.inRangeTo(creeps.last(),1))creeps.last().moveTo(creeps.head());//距离一格的时候，先移动最后面的
            if(!creeps.head().pos.inRangeTo(creeps.last(),2))creeps.head().moveTo(creeps.last());//否则一起移动
        }else {
            if(!creeps.head().pos.inRangeTo(creeps.last(),1))creeps.head().moveTo(creeps.last());//两个靠近
            if(!creeps.head().pos.inRangeTo(creeps.last(),2))creeps.last().moveTo(creeps.head());//输出优先后退
        }
        flag.memory.lastCalPath=0
        return true;
    },
    autoHealTeamActive(flag) {
        const members = flag._creeps;
        flag._canHeal = Math.min(...members.map(c =>
            WarDamageCal.rawHealCapacity(c, WarDamageCal.support(c, members))));
        const current = flag._forecast = action.incoming(flag, 0);
        action.healTeam(flag, current);
        const mode = flag.memory.mode;
        flag._needFlee = mode === "flee";
        flag._needAvoid = false;
        if (!flag._needFlee && mode !== "rash" && !action.antiAttackAble(flag)) {
            flag._needFlee = current.some(f => f.unsafe);
            // Static tower pressure was already checked. Look ahead only
            // when a mobile threat is close enough to change the outcome.
            if (!flag._needFlee && members.some(c => flag._hostileCreepsByRoom[c.room.name]
                .some(e => WarDamageCal.distance(c,e) <= 5))) {
                flag._needFlee = action.incoming(flag, 1).some(f => f.unsafe);
                flag._needAvoid = !flag._needFlee && action.incoming(flag, 2).some(f => f.unsafe);
            }
        }
        return flag._needFlee;
    },
    autoAttackTeam(flag) {
        const rooms = new Map();
        for (const c of flag._creeps) {
            if (!rooms.has(c.room)) rooms.set(c.room, []);
            rooms.get(c.room).push(c);
        }
        for (const [room,members] of rooms) {
            const enemies = action.combatTargets(members);
            for (const c of members) {
                const p = WarDamageCal.power(c);
                const structures = !room.my && (p.melee || p.ranged || p.work) ? action.structures(flag,c) : [];
                // Finish an exposed tower/spawn instead of chasing a worker
                // that the hostile battery can heal faster than we can shoot.
                const first = flag.memory.forceStructs || structures.some(s =>
                    (s.structureType === STRUCTURE_TOWER || s.structureType === STRUCTURE_SPAWN ||
                        flag._targets_select?.some(t => t.pos.isEqualTo(s.pos)))
                    && WarDamageCal.distance(c,s) <= (p.ranged && !c._usingRangeAttack ? 3 : 1));
                action.autoAttack(flag,c,first ? structures : enemies);
                action.autoAttack(flag,c,first ? enemies : structures);
            }
        }
    },
    avoidHostile (flag){
        if(flag._needAvoid||flag._needFlee)flag.memory.avoidLastTick=Game.time
        if(flag.memory.avoidLastTick+7>Game.time){
            let objects = action.avoidInRange(flag,1);
            action.addAvoidObj(flag,objects)
        }
    },
    team4checkSquarePos (flag){
        let creeps = flag._creeps;
        if(creeps.filter(e=>e.pos.isBorder()).map(e=>e.pos.roomName).toSet().size>1)return false;
        for(let i = 0;i<creeps.length;i++){
            for(let j = i+1;j<creeps.length;j++) {
                if (!creeps[i].pos.isCrossRoomNearTo(creeps[j])) {
                    creeps.forEach(e=>e.memory.dontPullMe = false);
                    return false
                }
            }
        }
        creeps.forEach(e=>e.memory.dontPullMe = true);
        return true;
    },
    checkTeam2 (flag){
        let isNear = flag._creeps.head().pos.isCrossRoomNearTo(flag._creeps.last());
        if(isNear&&flag._creeps.length==2){
            if (!flag._creeps.head().pos.isBorder()) {
                flag._creeps.last().moveOuterBorder(flag._creeps.head())
            }
        }
        return isNear
    },
    /**
     * 重新整队
     * @param flag
     * @return {boolean}
     */
    team4reSquarePos (flag){
        let creeps = flag._creeps.take(4);
        creeps = _.shuffle(creeps);
        if (creeps.map(e => e.pos.roomName).toSet().size>1) return false;// 如果不都是一个房间的

        for(let i = 0;i<creeps.length;i++){
            for(let j = i+1;j<creeps.length;j++) {
                if (creeps[i].pos.getRangeTo(creeps[j])>3) { // 如果走不到
                    return false
                }
            }
        }
        function checkAble(x,y){return (x>=0&&y>=0&&x<=49&&y<=49)}
        let posVisited = {}
        let offset = [[1,1],[0,1],[1,0],[0,0]];
        for(let checkBorder = 0;checkBorder<=1;checkBorder++){
            for(let t = 0;t<creeps.length;t++){
                offset = _.shuffle(offset);
                let pos = creeps[t].pos
                for(let k of offset){
                    let i=k[0]
                    let j=k[1]
                    // for(let i=-1;i<0;i++){
                    // for(let j=-1;j<0;j++) {
                    let hash = (pos.x+i)*50+pos.y+j;
                    if(posVisited[hash])continue;
                    posVisited[hash] = true
                    if(offset.every(o=>checkAble(pos.x+i-o[0],pos.y+j-o[1]))){
                        let poss = offset.map(o=>new RoomPosition(pos.x+i-o[0],pos.y+j-o[1],creeps[0].pos.roomName))
                        if(!poss.every(e=>(!e.isBorder()||checkBorder)&&creeps.find(c=>e.isEqualTo(c))||e.walkable(true)))continue;
                        let isAllNear = creeps.every(c=>poss.find(p=>p.isNearTo(c)))
                        // log(flag.name,poss,creeps.map(e=>e.pos))
                        if(isAllNear){
                            poss.forEach(e=>HelperVisual.showText({pos:e},e.walkable(true),"","red",0.4))
                            bipartiteGraphMatching(creeps,poss,(a,b)=>a.pos.isNearTo(b)).forEach(e=>{
                                if(action.debugShow)HelperVisual.showLine(e[0],e[1]);
                                e[0].moveTo(e[1])
                            })
                            return true
                        }
                    }
                }
            }
        }
        // creeps.forEach(e=>e.memory.dontPullMe = true);
        return false;
    },
    moveByDirection (flag){
        if(flag._creeps.find(e=>e.fatigue))return false;// 有人疲劳不走
        if(!flag._direction&&flag._creeps.length==2){
            if(flag._creeps[1].pos.isBorder()&&flag._creeps[0].pos.isNearTo(flag._creeps[1]))
                flag._creeps[1].moveOuterBorder(flag._creeps[0])
        }// 没有path不走
        if(!flag._direction)return false;
        if(flag._creeps.length>=3&&flag._creeps.find(e=>e.pos.isBorder()&&e.pos.getDirectPos(flag._direction).roomName!=e.pos.roomName)) return false;// 下一步是跨房间的不走

        if(flag._creeps.length>=3)flag._creeps.forEach(e=>e.move(flag._direction))
        else{
            let a = flag._creeps.head();
            // log(a.move(flag._direction))
            a.move(flag._direction)
            if(flag._creeps.length>1){
                let b = flag._creeps.last();
                b.move(b.pos.getDirectionTo(a))
            }
        }
        return true
    },
    /**
     * 过滤有用目标
     * @param flag
     */
    targetFilter(flag) {
        if(flag._targets_select?.length)flag._targets = flag._targets_select // 如果旗帜已经带进来了
        if(flag._needFlee)flag.memory.lastFleeTime = Game.time;

        // Rejoin the explicitly flagged structure after a defensive evasive move;
        // nearby support contacts should not silently replace the attack objective.
        if(flag._support_hostile?.length && flag.memory.mode == 'attack'
            && (!flag._targets_select?.length || flag._needFlee || flag._needAvoid)) flag._targets =flag._support_hostile

        if (flag._needFlee && flag._avoidObj?.length) {
            // Run from actual nearby threats even when a distant building
            // is explicitly selected. Keep the order for the next advance.
            flag._targets = flag._avoidObj.map(o => ({pos:o.pos}));
        }
        if(!flag._targets){
            let room = Game.rooms[flag.pos.roomName]
            let out = []
            let forceStructs = flag._creeps && flag._creeps.find(e=>e.getActiveBodyparts(WORK)) // 工兵不打人

            if(room){
                if(!room.my){
                    let structs = room.find(FIND_STRUCTURES).filter(e=>e.hits && !e.my && e.structureType !== "powerBank")
                    const objectives = structs.filter(e => e.structureType === "tower"
                        || e.structureType === STRUCTURE_SPAWN);
                    if (objectives.length) structs = objectives;
                    else structs = structs.filter(e => e.structureType !== "road" && e.structureType !== "container")
                    // 整房 RCL8 基地有 200+ 建筑；4 人小队每个目标再展开 4 个落点，
                    // PathFinder 6000 ops 直接找不到路，整队原地不动（私服 W9N5 实测）。
                    // 只保留离旗最近的 12 个建筑，打完会自动刷新到下一批。
                    if(structs.length>12){
                        structs = structs.map(e=>[e,flag.pos.getRangeTo(e.pos)])
                            .sort((a,b)=>a[1]-b[1]).slice(0,12).map(e=>e[0])
                    }
                    out.push(...structs)
                }
                const siege = out.some(s => s.structureType === "tower" || s.structureType === STRUCTURE_SPAWN);
                const canFight = !forceStructs || flag._creeps.some(c => {
                    const p = WarDamageCal.power(c);
                    return p.melee || p.ranged;
                });
                if(!siege && canFight && !flag.memory.forceStructs){
                    out.push(...room.find(FIND_HOSTILE_POWER_CREEPS))
                    out.push(...room.find(FIND_HOSTILE_CREEPS))
                }
                // out.forEach(e=>!e.body?1:(HelperVisual.showText(e,e._range)))
            }
            if(out.length==0)out.push(flag)
            flag._targets = out
        }
    },
    targetFocus(flag) {
        let originPos = action.getOriginPos(flag)
        let targetPos = undefined;
        if(flag._targets){
            let target = !flag._targets_select?.length && flag._attackingTarget
                || originPos.findClosestByRange(flag._targets || [])
            if(flag.memory.findTarget)flag.memory.findTarget--;
            if(target&&originPos.getRangeTo(target.pos.x+0.5,target.pos.y+0.5)<7){
                flag.memory.targetPos = target.pos;
                if(!target.structureType&&target.name!=flag.name
                    &&teamPathCache[flag.name]&&teamPathCache[flag.name].length>5){
                    teamPathCache[flag.name]=teamPathCache[flag.name].take(5)
                    flag.memory.lastCalPath = 0; // 寻路休眠取消
                }
                flag.memory.findTarget = 3;
            }
            else if(flag.memory.findTarget&&flag.memory.lastCalPath&&flag._creeps.map(e => e.pos.roomName).toSet().size==1){ // 如果没找到目标马上找下一个目标
                flag.memory.lastCalPath = 0; // 寻路休眠取消
                flag.memory.findTarget = 0;
                delete teamPathCache[flag.name]; // 删除寻路缓存
            }
        }
        if (flag.memory.targetPos) {
            let t = flag.memory.targetPos;
            targetPos = new RoomPosition(t.x,t.y,t.roomName)
        }
        flag._targetPos = targetPos
    },
    team4moveToTarget(flag){
        action.checkTeam4Pos(flag);
        let switched = flag._needFlee?false:action.switchTeam4Pos(flag);// 是否交换位置了
        if(!switched){
            action.clearPathCache();
            action.checkNotSleep(flag);
            let pathMode = flag._needFlee?"flee":(flag._needAvoid?"avoid":undefined)
            if(pathMode=="avoid"){
                flag._direction = action.getTeamPathDirection(flag,flag._targets,pathMode)
                if(!flag._direction&&!action.checkRanged(flag)&&(flag.memory.lastCheckAvoid||0)+7 < Game.time){
                    flag.memory.lastCheckAvoid = Game.time
                    flag._direction = action.getTeamPathDirection(flag,flag._targets,"flee")
                }
            }
            else flag._direction = action.getTeamPathDirection(flag,flag._targets,pathMode)
            if(flag._direction)action.moveByDirection(flag)
            else if(flag._needFlee||flag._needAvoid)action.switchTeam4Pos(flag);
        }
    },
    team2moveToTarget(flag){
        flag._creeps = action.sortTeamByDamage(flag._creeps)
        if(flag._needFlee)flag._creeps = flag._creeps.reverse()
        action.clearPathCache();
        action.checkNotSleep(flag);
        let pathMode = flag._needFlee?"flee":(flag._needAvoid?"avoid":undefined)
        if(pathMode=="avoid"){
            flag._direction = action.getTeamPathDirection(flag,flag._targets,pathMode)
            if(!flag._direction&&!action.checkRanged(flag))flag._direction = action.getTeamPathDirection(flag,flag._targets,"flee")
        }
        else flag._direction = action.getTeamPathDirection(flag,flag._targets,pathMode)
        if(flag._direction)action.moveByDirection(flag)
    }
}

global.ManageTeam = ManageTeam
global.WarTeamCore = {
    action:action,
    ManageTeam:ManageTeam,
    SpawnTeam:SpawnTeam
}

