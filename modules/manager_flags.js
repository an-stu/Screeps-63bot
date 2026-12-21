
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
                if (flagMemory?.depositCreatedAt!=null) delete flagMemory.depositCreatedAt;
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
            // 前缀与任务房就是名字的两段，一次 split 取代两次 getPrefix/getRoomName。
            let nameParts = flag.name.split("_");
            let prefix = nameParts.length >= 1 ? nameParts[0] : nameParts;
            let roomName = flag.pos.roomName
            let room = Game.rooms[roomName]
            // nextPos is rare; read its Memory entry directly instead of the
            // engine flag.memory getter on almost every flag.
            let flagMemory = Memory.flags[name];
            if (flagMemory && flagMemory.nextPos) {
                let nextPos = flagMemory.nextPos;
                let rp = new RoomPosition(nextPos.x,nextPos.y,nextPos.roomName);
                if(flag.pos.isEqualTo(rp))delete flagMemory.nextPos;
                else flag.setPosition(rp)
            }

            if(prefixMap[prefix]) prefixMap[prefix].push(flag)
            else prefixMap[prefix] = [flag]

            let missionRoomName = nameParts.length >= 2 ? nameParts[1] : undefined;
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

// One accepted flag owns one slot until it disappears. Bucket changes
// affect admission only, including when the current count exceeds the limit.
const levels=[0,5000,6500,8000];
const quotas={deposit:[0,1,2,4],powerBank:[0,0,1,2]};
const RESOURCE_CPU_MARGIN={deposit:1,powerBank:4};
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
    const bucket=Game.cpu.bucket;
    // New power banks are only admitted once the bucket is back in the 5000
    // band; the old >3000 bonus opened two slots while CPU was still fragile.
    if (kind==="powerBank" && bucket<5000) return 0;
    const bonus=kind==="deposit" ? (bucket>5000 ? 1 : 0) : (bucket>=5000 ? 1 : 0);
    return quotas[kind][resourceTier()]+bonus;
}

// Delay only new sightings until every observer has reported. Keep accepted
// names across the short interval before Game.flags exposes a new flag.
function offer(kind,name,home,data,create) {
    if (Game.shard?.name!=="shard3" || Game.flags[name]) return create();
    if (!dispatchLimit(kind)) return;
    // Only gate discovery. Existing flags, replacement waves and cargo
    // returns never consult this window.
    const sample=Memory.resourceCpuWindow;
    const margin=RESOURCE_CPU_MARGIN[kind] ?? 1;
    if (sample && sample.tick<=Game.time && Game.time-sample.tick<=30 &&
        (sample.net>sample.limit-margin ||
            Game.time-(Memory.lastResourceAdmission??-Infinity)<150)) return;
    const candidates=Game._resourceCandidates ||= {deposit:new Map(),powerBank:new Map()};
    const distance=data.pathTime || 50*Game.map.getRoomLinearDistance(home,data.roomName);
    if (data.disappearTime-Game.time<=distance+200 || data.competitorUntil>Game.time) return;
    const value=Math.max(1,global.StrategyMarketPrice?._depoMaxProfit?.[data.depositType] || 1);
    const score=kind==="powerBank" ? data.power/(150+distance+(data.observedHits??2000000)/1800)
        : value/((10+(data.lastCooldown||0))*(100+distance));
    candidates[kind].set(name,{name,id:data.id,score,create});
}

function admitSightings() {
    const candidates=Game._resourceCandidates;
    if (!candidates) return;
    delete Game._resourceCandidates;
    for (const kind of ["powerBank","deposit"]) {
        if (!candidates[kind].size) continue;
        const names=new Set(), ids=new Set();
        const count=(name,m)=>{
            names.add(name);
            if (m?.id) ids.add(m.id);
        };
        for (const flag of pro.getFlagsByPrefix(kind)) count(flag.name,flag.memory);
        if (kind==="powerBank") {
            for (const [name,m] of Object.entries(Memory.pendingPowerBanks||{}))
                if (Game.time-m?.createdAt<=10) count(name,m);
        } else {
            for (const [name,m] of Object.entries(Memory.flags||{}))
                if (name.startsWith("deposit_") && Game.time-m?.depositCreatedAt<=10 && !Game.flags[name])
                    count(name,m);
        }
        const limit=dispatchLimit(kind);
        const ranked=[...candidates[kind].values()].sort((a,b)=>b.score-a.score || a.name.localeCompare(b.name));
        for (const item of ranked) {
            if (names.size>=limit) break;
            if (names.has(item.name) || ids.has(item.id)) continue;
            if (item.create()) {
                count(item.name,item);
                if (Game.shard?.name==="shard3" && Memory.resourceCpuWindow &&
                    Game.time-Memory.resourceCpuWindow.tick<=30) {
                    Memory.lastResourceAdmission=Game.time;
                    return;
                }
            }
        }
    }
}
global.ResourceDispatch={limit:dispatchLimit,offer,admitSightings};
