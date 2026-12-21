/**
 * 大眼睛看过道
 */

let AVOID_ROOMS = (function () {
    if(Game.shard.name == "shard2")return new Set([
        "E10N21","E10N22","E10N23","E10N24","E10N25","E10N26","E10N27","E10N28","E20N18","E20N19","E20N20",
        // "E2N20","E3N20","E4N20","E12N20","E13N20","E14N20","E15N20","E16N20",
        "E10N1","E10N2","E10N3","E10N4",//"E10N5","E10N6",//"E10N12","E10N13","E10N14","E10N15","E10N16",
        // "E1N10","E2N10","E3N10","E4N10",//"E5N10","E6N10","E7N10","E8N10","E9N10","E10N10","E11N10","E12N10","E13N10","E14N10","E15N10","E16N10",
        // "E19N10",
        // "E9N20","E11N20",
        // "E23N10","E24N10","E25N10","E25N20","E20N14","E20N15","E20N16",
        "E27S30","E28S30","E29S30",
        "E30S30","E30S31","E30S32","E30S33","E30S34",
    ])
    if(Game.shard.name == "shard3")return new Set(["W14N20"
        ,"E0S45","E0S46","E0S47","W0S46"])//nanachi
    return new Set();
})();


let pro={
    stationName:"stationObserver",
    ObserveRoomQueue:{},// id:room
    PriorityObserveRoomQueue:{},
    // 观测调度的每房间记账原本散在 Memory.rooms[rn].stationObserver 里，
    // 123 个过道房间积了 ~30KB，而整份 Memory 每 tick 都要重新序列化。
    // 收敛到 Memory.observerWatch 扁平 map + 短键：u=lastUpdateTime,
    // c=closedMyRoom, cl=closedMyRoomLastUpdate, p=priorityVisibleTick,
    // pb=lastPowerBank。迁移在首次 update 时执行一次。
    watchRoom (roomName) {
        // 只在创建时写 Memory：原来每次调用都无条件赋值（值没变也写），
        // 每 tick 把整份 Memory 标脏加重序列化（P2-10，2026-11-13 batch-2）。
        let watch = Memory.observerWatch;
        if (!watch) watch = Memory.observerWatch = {};
        return watch[roomName] || (watch[roomName] = {});
    },
    migrateWatchMemory () {
        if (Memory.observerWatchMigratedV2) return;
        for (let rn in Memory.rooms) {
            let om = Memory.rooms[rn].stationObserver;
            if (om) {
                let w = pro.watchRoom(rn);
                if (om.lastUpdateTime) w.u = om.lastUpdateTime;
                if (om.closedMyRoom) w.c = om.closedMyRoom;
                if (om.closedMyRoomLastUpdate) w.cl = om.closedMyRoomLastUpdate;
                if (om.priorityVisibleTick) w.p = om.priorityVisibleTick;
                if (om.lastPowerBank) w.pb = om.lastPowerBank;
                delete Memory.rooms[rn].stationObserver;
            }
            // 观测遗留条目：非拥有房间若只剩 ttl（和已迁移的 stationObserver），
            // 没有任何业务数据，TTL 巡检却会不断给它续命——整个条目直接清除。
            // 有其它键（structMap、station 数据等）的条目一律保留。
            let roomObj = Game.rooms[rn];
            if (!(roomObj && roomObj.my)
                && !Object.keys(Memory.rooms[rn]).some(k => k != "ttl" && k != "stationObserver")) {
                delete Memory.rooms[rn];
            }
        }
        Memory.observerWatchMigratedV2 = true;
    },
    pruneWatch (checkTimeDelay) {
        let watch = Memory.observerWatch || {};
        for (let rn in watch) {
            let w = watch[rn];
            if (!w || !(w.u || w.cl || w.p || w.pb)) { delete watch[rn]; continue; }
            // 观测环内的房间每 ~checkTimeDelay 刷新一次 u；u 长期不刷新说明
            // 已退出观测范围。closedMyRoom 缓存新鲜时保留，避免重复 BFS。
            if ((Game.time - (w.u || 0)) > checkTimeDelay * 3
                && !(w.c && Game.time - (w.cl || 0) < 10000)) delete watch[rn];
        }
    },
    requestRoom(roomName, preferredObserverRoom, force = false) {
        if (Game.rooms[roomName] && !force) return preferredObserverRoom;
        let preferred = preferredObserverRoom && Game.rooms[preferredObserverRoom];
        let observerRoom = preferred && preferred.my && preferred.observer
            && Game.map.getRoomLinearDistance(preferred.name, roomName) <= 10
            ? preferred
            : Object.values(Game.rooms)
                .filter(room => room.my && room.observer && Game.map.getRoomLinearDistance(room.name, roomName) <= 10)
                .sort((left, right) => Game.map.getRoomLinearDistance(left.name, roomName)
                    - Game.map.getRoomLinearDistance(right.name, roomName))[0];
        if (!observerRoom) return;
        let queue = pro.PriorityObserveRoomQueue[observerRoom.observer.id]
            = pro.PriorityObserveRoomQueue[observerRoom.observer.id] || [];
        if (!queue.includes(roomName)) queue.push(roomName);
        return observerRoom.name;
    },
    getClosedMyRoomName (roomName){
        if(AVOID_ROOMS.has(roomName))return;
        let w = pro.watchRoom(roomName);
        if (Game.time - (w.cl || 0) >10000) {
            w.c = undefined
        }
        let closedMyRoom = w.c;
        if(closedMyRoom){
            if(Game.rooms[closedMyRoom]&&Game.rooms[closedMyRoom].my&&Game.rooms[closedMyRoom].observer){
                return closedMyRoom;
            }
        }
        let visited = {[roomName]:1};
        let currentList = [roomName];
        for(let i=0;i<5;i++){// 计算5个联通房间内的房子
            let tmpList = []
            for(let rn of currentList){
                let nextNames = _.values(Game.map.describeExits(rn)).filter(e=>!visited[e])
                for(let nn of nextNames){
                    tmpList.push(nn)
                    visited[nn]=true;
                    if(Game.rooms[nn]&&Game.rooms[nn]&&Game.rooms[nn].my&&Game.rooms[nn].level==8&&Game.rooms[nn].observer){
                        w.c = nn
                        w.cl = Game.time
                        return nn;
                    }
                }
            }
            currentList = tmpList;
        }
        return undefined;
    },
    getNearRoom(room){
        // Game.map.describeExits();
        let allRoom = []
        let visited = {[room.name]:1};
        let currentList = [room.name];
        for(let i=0;i<5;i++){// 计算5个联通房间内的房子
            let tmpList = []
            for(let rn of currentList){
                let nextNames = _.values(Game.map.describeExits(rn)).filter(e=>!visited[e])
                for(let nn of nextNames){
                    tmpList.push(nn)
                    allRoom.push(nn)
                    visited[nn]=true
                }
            }
            currentList = tmpList;
        }
        return allRoom;
    },
    inNovice(room,Obj){
        if (room.find(FIND_STRUCTURES).find(e => e.structureType == STRUCTURE_WALL)) {//如果有墙壁
            if (room.lookForAtArea(LOOK_STRUCTURES, Math.min(Obj.pos.y, 25), Math.min(Obj.pos.x, 25), Math.max(Obj.pos.y, 25), Math.max(Obj.pos.x, 25),true)
                .find(e => e.structure.structureType == STRUCTURE_WALL)) {
                return true
            }
        }
        return false
    },
    observeLastRoom (room){
        if(AVOID_ROOMS.has(room.name))return;
        pro.watchRoom(room.name).u= Game.time
        // 优先观测只给 **1 tick** 视觉，而 StrategyOuterHarvest 的决策周期是
        // 每 6 tick —— 两个节拍几乎必然错开，观测看到的威胁永远进不了决策。
        // 趁有视野在这里就地刷新威胁记忆（与 roomNeedsDefense 的盲区分支
        // 同一个键），观测到敌人 = 盲区房间也能自动触发"先防守后采运"。
        let hostiles = room.find(FIND_HOSTILE_CREEPS);
        let threats = hostiles.filter(h => !global.StationSources
            || typeof StationSources.outerHostileIsThreat != "function"
            || StationSources.outerHostileIsThreat(h));
        if (threats.length) {
            Memory.rooms[room.name] = Memory.rooms[room.name] || {};
            Memory.rooms[room.name].lastHostileSeen = Game.time;
        }
        // Observer vision may last only one tick, between economy passes.
        if (Memory.rooms[room.name]?.outerRetreat) global.StationSources?.outerRetreatCheck?.(room);
        // Invader Core 记忆（用户 2026-10-19：「核心存在且快长大了就停止外矿，足够久消失后再开」）。
        // 与 lastHostileSeen 同一个套路：观测只给 1 tick 视野，而外矿策略每 6 tick 才决策一次，
        // 两个节拍几乎必然错开 —— 所以必须**趁有视野时就地刷新**，别指望决策时能看见。
        // 记两个数：lastSeen（最近一次看到核心）与 deployAt（它的下一次成熟时刻）。
        if (global.StrategyOuterHarvest) {
            Memory.rooms[room.name] = Memory.rooms[room.name] || {};
            let core = room.find(FIND_STRUCTURES).find(e => e.structureType == STRUCTURE_INVADER_CORE);
            if (core) {
                Memory.rooms[room.name].invaderCore = {
                    lastSeen: Game.time,
                    deployAt: Game.time + (core.ticksToDeploy || 0),
                };
            }
        }
        let deposits = global.StrategyDeposits && isCpuFeatureEnabled("deposits") ? room.find(FIND_DEPOSITS) : [];
        let powerBanks = global.StrategyPowerBank && isCpuFeatureEnabled("powerBank")
            ? room.find(FIND_STRUCTURES,{filter:e=>e.structureType==STRUCTURE_POWER_BANK}) : [];
        deposits.filter(e=>!pro.inNovice(room,e)).map(e=>{return {id:e.id,x:e.pos.x,y:e.pos.y,disappearTime:Game.time+e.ticksToDecay,depositType:e.depositType,lastCooldown:e.lastCooldown}})
            .forEach(data=> StrategyDeposits.createOrUpdateDepositMission(room.name,data));
        // if(Game.shard.name == "shard3")return;
        powerBanks.filter(e=>!pro.inNovice(room,e)).map(e=>{return {id:e.id,x:e.pos.x,y:e.pos.y,disappearTime:Game.time+e.ticksToDecay,power:e.power,observedHits:e.hits}})
            .forEach(data=> StrategyPowerBank.createOrUpdatePowerBankMission(room.name,data));

        // sm.powerBanks = powerBanks.map(e=>{return {x:e.pos.x,y:e.pos.y,disappearTime:Game.time+e.ticksToDecay}});
        // log(room.name,sm.powerBanks)
        // log(room.name,sm.deposits )
    },
    obOverRooms (room){
        if(!room.observer)return;// 如果没有ob就不动
        let stationMemory = room.memory[pro.stationName] = room.memory[pro.stationName] || {};
        let lastRoomName = stationMemory.lastRoomName
        if(lastRoomName&&Game.rooms[lastRoomName]){
            // log(room.name,Game.time,pro.ObserveRoomQueue[room.observer.id])
            pro.observeLastRoom(Game.rooms[lastRoomName]);
            delete stationMemory.lastRoomName;
        }
        const watch=room.memory.nodeWatch;
        if (Array.isArray(watch) && watch.length) {
            const intel=room.memory.nodeIntel ||= {};
            for(const name of watch) {
                const seen=Game.rooms[name];
                if(!seen)continue;
                const node=seen.find(FIND_STRUCTURES).find(s=>s.structureType==="terminalNode");
                const ruin=!node && seen.find(FIND_RUINS).find(o=>o.structure?.structureType==="terminalNode");
                const foes=seen.find(FIND_HOSTILE_CREEPS).filter(c=>c.owner?.username!=="lp136" &&
                    (c.getActiveBodyparts(ATTACK)||c.getActiveBodyparts(RANGED_ATTACK)||c.getActiveBodyparts(WORK)))
                    .map(c=>({x:c.pos.x,y:c.pos.y,d:node?c.pos.getRangeTo(node):25}));
                const prior=intel[name];
                const respawn=ruin ? Game.time+ruin.ticksToDecay
                    : !node && prior?.respawn>=Game.time-10 ? prior.respawn : undefined;
                intel[name]={tick:Game.time,owned:!!seen.controller?.owner,node:node?.pos,hits:node?.hits,
                    loss:!!node && prior?.hits>node.hits,respawn,
                    priority:watch.length-watch.indexOf(name),foes};
            }
            // Skip rooms already visible via a post. Leave one turn in
            // four for the existing scout/resource queues.
            if (Game.time%4) {
                const next=watch.filter(n=>!Game.rooms[n]).sort((a,b)=>(intel[a]?.tick||0)-(intel[b]?.tick||0))[0];
                if(next && room.observer.observeRoom(next)===OK){
                    stationMemory.lastRoomName=next;
                    return;
                }
            }
        }
        let priorityQueue = pro.PriorityObserveRoomQueue[room.observer.id];
        let regularQueue = pro.ObserveRoomQueue[room.observer.id];
        let isPriorityObservation = priorityQueue && priorityQueue.length;
        let roomName = isPriorityObservation
            ? priorityQueue.shift()
            : regularQueue && regularQueue.length ? regularQueue.shift() : undefined;
        if(roomName){
            let observeResult = room.observer.observeRoom(roomName);
            if (observeResult == OK && global.StrategyNpcConvoy
                && StrategyNpcConvoy.watches(roomName)) {
                StrategyNpcConvoy.recordObservation(room, roomName, Game.time + 1);
            }
            if (observeResult == OK && isPriorityObservation) {
                pro.watchRoom(roomName).p = Game.time + 1;
            }
            if (observeResult == OK) stationMemory.lastRoomName=roomName;
            else if (isPriorityObservation && !priorityQueue.includes(roomName)) priorityQueue.unshift(roomName);
        }
    },
    update (room) {
        if(!room.observer)return;// 如果没有ob就不动
        pro.migrateWatchMemory();
        // if(room.name=="W1N4")log(pro.getNearRoom(room))
        let checkTimeDelay = 31*7;//checkTimeDelay tick 更新一次
        if((Game.time+room.hashCode())%(checkTimeDelay)!=0)return;
        // 邻居清单只在本次调度内使用，不再持久化到观测者房间的 Memory。
        let roomNames = pro.getNearRoom(room)
        let overRoomNames = roomNames.filter(e=>e.indexOf("0")>0)// 过道
        pro.ObserveRoomQueue[room.observer.id] = []
        for(let rn of overRoomNames){
            const lastUpdate = Memory.observerWatch?.[rn]?.u || 0
            if(Game.time - lastUpdate>checkTimeDelay/2){
                pro.ObserveRoomQueue[room.observer.id].push(rn)
            }
        }
        // 情报常亮（Overmind 式 intel）：有 stationSources 记忆但**失联**的外矿房
        // 周期性重新排队优先观测。没有这一步，"袭击→keeper 全灭→失明→威胁记忆
        // 过期→房间被遗忘"会进入死循环，keeper 一只只派进去喂怪（W35N55 实测
        // 18k tick 没有任何爬活着到达）。观测刷新 lastHostileSeen / 矿点状态，
        // 让 roomNeedsDefense 的盲区分支持续拿到真实威胁情报。
        for(let rn in Memory.rooms){
            let rm = Memory.rooms[rn];
            if(!rm.stationSources || Game.rooms[rn])continue;   // 只看失联的矿房
            if(Game.map.getRoomLinearDistance(room.name, rn) > 10)continue;
            let w = pro.watchRoom(rn);
            if(Game.time - (w.sw||0) < 600)continue;            // 每房 600 tick 一次
            w.sw = Game.time;
            if(StationObserver.requestRoom(rn, room.name)) break; // 每个观测者每轮排一个
        }
        pro.pruneWatch(checkTimeDelay);
    },
};



global.StationObserver=pro;
