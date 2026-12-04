/**
 * claim 房间 策略
 */


Creep.prototype.registerMoveTo=function () {
    if(this.spawning){
        let flag = this.headTaskFlag();
        if(flag)flag.memory.spawnTime = Game.time
    }
};

Creep.prototype.moveto=function () {
    let obj = this.headTaskFlag()
    if(obj&&!this.pos.isEqualTo(obj)){
        this.goTo(obj);
    }else if(!obj){
        this.popTask();
    }
};

let pro = {
    exec () {
        if(global.taskDispatchThrottle !== false && Game.time%3!=0)return;
        if(!ManagerFlags.hasPrefix("moveto"))return;
        ManagerFlags.getFlagsByPrefix("moveto").forEach(flag=> {
            let spawnRoom;
            if (Game.rooms[flag.getRoomName()] && Game.rooms[flag.getRoomName()].my) spawnRoom = Game.rooms[flag.getRoomName()]
            // 远程旗标必须用默认档（7，minLevel 4）：`(room, 1)` 会让
            // getClosestSpawnRoom 的 while(level>=minLevel) 一次都不跑，
            // 非己方房的 moveto 旗标永远派不出 scouter（2026-12-04 修）。
            else spawnRoom = StationHive.getClosestSpawnRoom(flag.pos.roomName)
            if(!spawnRoom){
                log("no active able room");
                return;
            }

            // log(spawnRoom.name,passByRoomCnt)
            let scouter = spawnRoom.creeps("scouter", false).filter(e => e.headTaskFlag()&&e.headTaskFlag().name == flag.name).head();
            let nameSplit = flag.name.split("_");
            let minTime = 0
            if (nameSplit.length >= 3) {
                minTime = parseInt(nameSplit[2])
            }
            if (!scouter&&Game.time-(flag.memory.spawnTime||0)>minTime) {
                let tasks = [UtilsTask.taskFlag(flag,  "moveto","registerMoveTo")]
                // spawnFailure 是同 tick 粘滞标记：economy pass 里任何一次失败尝试
                // 都会把它置真，把排在后面的 scouter 静默吞掉（2026-12-04 实测
                // E34S29 一直 sf=true，E30S30 的 scouter 永远孵不出来）。
                spawnRoom.spawnFailure = false;
                StationHive.trySpawn(spawnRoom, spawnRoom.name, [MOVE], "scouter", tasks)
            }
        });
    }
}


global.StrategyScouter=pro;
