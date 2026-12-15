
let pro={
    globalFlags:[],
    init(){
        pro.globalFlags = []

        if(!Memory.flags)Memory.flags = {}
        // `createFlag` can become visible one tick after its Memory entry is
        // written. Keep short-lived spawn queues outside `Memory.flags` until
        // the game exposes the flag, otherwise the generic orphan cleanup
        // below deletes a valid newly-created Power Bank queue.
        let pendingSpawnTeams = Memory.pendingSpawnTeams;
        if (pendingSpawnTeams) {
            for (let name in pendingSpawnTeams) {
                let data = pendingSpawnTeams[name];
                if (Game.flags[name]) {
                    Memory.flags[name] = data;
                    delete pendingSpawnTeams[name];
                } else if (!data || Game.time - (data.createdAt || 0) > 10) {
                    delete pendingSpawnTeams[name];
                }
            }
            if (!Object.keys(pendingSpawnTeams).length) delete Memory.pendingSpawnTeams;
        }
        // `RoomPosition.createFlag` may return its name one tick before the
        // Flag is available through `Game.flags`. PB missions used to write
        // straight into Memory.flags and were then erased by the orphan pass
        // below. Promote their short pending record only after the Flag is
        // visible, matching the spawn-team handoff above.
        let pendingPowerBanks = Memory.pendingPowerBanks;
        if (pendingPowerBanks) {
            for (let name in pendingPowerBanks) {
                let data = pendingPowerBanks[name];
                if (Game.flags[name]) {
                    delete data.createdAt;
                    Memory.flags[name] = data;
                    delete pendingPowerBanks[name];
                } else if (!data || Game.time - (data.createdAt || 0) > 10) {
                    delete pendingPowerBanks[name];
                }
            }
            if (!Object.keys(pendingPowerBanks).length) delete Memory.pendingPowerBanks;
        }
        for (let name in Memory.flags) {
            let flagMemory = Memory.flags[name];
            if (Game.flags[name]) {
                // Drop the transient handoff marker as soon as the engine
                // exposes the Flag normally.
                if (flagMemory && flagMemory._flagPendingAt !== undefined) delete flagMemory._flagPendingAt;
                continue;
            }
            // createFlag can be visible a tick later on this shard. Keep all
            // newly written Flag Memory briefly, so Deposit and dynamic combat
            // flags get the same protection as PB queues before orphan cleanup.
            if (flagMemory && !flagMemory._flagPendingAt) {
                flagMemory._flagPendingAt = Game.time;
                continue;
            }
            if (!flagMemory || Game.time - flagMemory._flagPendingAt > 10) {
                delete Memory.flags[name];
            }
        }

        let flagRoomMap = {}
        let prefixMap = Game._flagPerfixMap = {}
        let prefixRoomMap = Game._flagPrefixRoomMap = {}

        for (let name in Game.flags) {
            let flag = Game.flags[name]
            let prefix = flag.getPrefix()
            let roomName = flag.pos.roomName
            let room = Game.rooms[roomName]
            // nextPos is rare; avoid the memory getter on almost every flag.
            if (flag.memory && flag.memory.nextPos) {
                let nextPos = flag.memory.nextPos;
                let rp = new RoomPosition(nextPos.x,nextPos.y,nextPos.roomName);
                if(flag.pos.isEqualTo(rp))delete flag.memory.nextPos;
                else flag.setPosition(rp)
            }

            if(prefixMap[prefix]) prefixMap[prefix].push(flag)
            else prefixMap[prefix] = [flag]

            let missionRoomName = flag.getRoomName();
            if (missionRoomName) {
                let roomKey = prefix + ":" + missionRoomName;
                if (prefixRoomMap[roomKey]) prefixRoomMap[roomKey].push(flag);
                else prefixRoomMap[roomKey] = [flag];
            }

            if(room){
                flagRoomMap[roomName] = flagRoomMap[roomName]||[]
                flagRoomMap[roomName].push(flag)
            }
        }

        for(let name in flagRoomMap){
            Game.rooms[name].setFlagList(flagRoomMap[name])
        }


    },
    getFlagsByPrefix (prefix){
        return Game._flagPerfixMap[prefix]||[]
    },
    getFlagsByPrefixAndRoom(prefix, roomName) {
        return Game._flagPrefixRoomMap[prefix + ":" + roomName] || [];
    },
    hasPrefix (prefix){
        let flags = Game._flagPerfixMap[prefix];
        return !!(flags && flags.length);
    },
    hasAnyPrefix (prefixes){
        for(let prefix of prefixes){
            if(pro.hasPrefix(prefix))return true;
        }
        return false;
    }

};


global.ManagerFlags = pro;

// Flags represent sightings, not necessarily active missions. Count live
// assignments (including boosting/spawning), then rank the remaining slots.
const levels=[0,5000,6500,8000];
const quotas={deposit:[0,1,2,4],powerBank:[0,0,1,2]};
function resourceTier() {
    if (Game._resourceTier!==undefined) return Game._resourceTier;
    const bucket=Game.cpu.bucket;
    let tier=Memory.resourceDispatchTier;
    if (!Number.isInteger(tier) || tier<0 || tier>=levels.length)
        tier=levels.filter(n=>bucket>=n).length-1;
    while (tier && bucket<levels[tier]) tier--;
    while (tier<levels.length-1 && bucket>=levels[tier+1]+300) tier++;
    if (global.MIN_CPU) tier=0;
    if (Memory.resourceDispatchTier!==tier) Memory.resourceDispatchTier=tier;
    return Game._resourceTier=tier;
}
function dispatchLimit(kind) {
    if (Game.shard?.name!=="shard3") return Infinity;
    if (global.MIN_CPU) return 0;
    const bonus=kind==="deposit" ? (Game.cpu.bucket>5000 ? 1 : 0) : (Game.cpu.bucket>3000 ? 2 : 0);
    return quotas[kind][resourceTier()]+bonus;
}

function selection(kind) {
    const cache=Game._resourceSelection ||= {};
    if (cache[kind]) return cache[kind];
    const limit=dispatchLimit(kind);
    const chosen=cache[kind]=new Set();
    if (!limit) return chosen;
    if (!Game._resourceAssignments) {
        const active=Game._resourceAssignments=new Set();
        for (const c of Object.values(Game.creeps)) {
            const name=c.memory.tasks?.[0]?.flagName;
            if (name) active.add(name);
        }
    }
    const active=Game._resourceAssignments, pb=kind==="powerBank";
    const live=[], idle=[];
    for (const flag of ManagerFlags.getFlagsByPrefix(kind)) {
        const m=flag.memory, left=m.disappearTime-Game.time;
        if (!m.id || !(left>0) || !Game.rooms[flag.getRoomName()]?.my) continue;

        const inUse=active.has(flag.name) || (pb && m.directSpawnQueue?.spawnList?.length===1);
        if (!inUse && pb && global.StrategyPowerBank?.canStartWave?.(flag)===false) continue;
        const distance=m.pathTime || 50*Game.map.getRoomLinearDistance(flag.getRoomName(),flag.pos.roomName);
        if (!inUse && (left<=distance+200 || (pb && (m.power<6000 || (!m.index && left<=4200))))) continue;
        if (!pb && !inUse && m.beAttackTime+1200>Game.time) continue;
        // Never issue a market query in the spawn loop.
        const value=Math.max(1,global.StrategyMarketPrice?._depoMaxProfit?.[m.depositType] || 1);
        const hits=pb && Game.getObjectById(m.id)?.hits;
        const score=pb ? (m.competitorUntil>Game.time ? 0 : m.power/(150+distance+(hits??2000000)/1800)) : value/((10+(m.lastCooldown||0))*(100+distance));
        (inUse?live:idle).push({name:flag.name,score});
    }
    const byYield=(a,b)=>b.score-a.score || a.name.localeCompare(b.name);
    for (const f of live.sort(byYield).concat(idle.sort(byYield))) {
        if (chosen.size>=limit) break;
        chosen.add(f.name);
    }
    return chosen;
}
global.ResourceDispatch={
    limit:dispatchLimit,
    discover:kind=>dispatchLimit(kind)>0,
    allows:(kind,flag)=>Game.shard?.name!=="shard3" || selection(kind).has(flag.name)
};
