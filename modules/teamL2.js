/**
 GPL榜冲第一失败
 如果你能寻路在N步内走到距离敌人N+d步的地方，那下面的N步都能跟他保持至少d的距离
 所以比如说你findClosestByPath一圈距离敌人距离10+d的地方，你就可以保证10步之内都不会被打到


 teamL2_W19N21_workB2Team_crossShard&shard2_1
 teamL{teamNumber}_{roomName}_{teamType}_{crossShard&shardName}_{idnex}


 teamL4_E11N21_work2B2Team_crossShard&shard2_1
 teamL4_W9N38_workB4Team_crossShard&shard2_1
 teamL4_W9N38_wall2B2Team_crossShard&shard2_1
 teamL4_W9N38_W1H1Team_crossShard&shard2_1

 teamL2_E11N12_InRoomA1H1Team_1
 teamL2_E11N12_InRoomA1H1Team_1

 teamL4_E11N12_R2H2Team_1

 teamL4_E11N12_A2H2Team_1
 teamL4_E21N9_W1R1H2Team_1


 teamL1_E31S29_HighWayR1Team_1
 teamL1_W19N21_cleanBoostW1Team_crossShard&shard2_1

 teamL4_W8N7_work2B2Team_crossShard&6g3y-station_1
 teamL4_W8N7_work2B2Team_1
 teamL42_W8N7_attackB4Team_1

 teamL4_E29S29_R2H2Team_1
 teamL4_E34S29_W2H2Team_1


 teamL4_E11N21_R2H2Team_crossShard&shard2_1
 teamL4_E3S2_R2H2Team_1
 teamL4_E3S2_W2H2Team_1

 teamL4_E3S2_antiAttackTeam_1
 teamL4_W3N4_R2H2Team_1

 teamL4_E7S5_W1H3$3600_1

 */




global.teamL2Path = { path:
        [ { shard: 'shard2', roomName: 'E10N20', x: 6, y: 39 },
            { shard: 'shard1', roomName: 'E10N20', x: 34, y: 30 },
            { shard: 'shard0', roomName: 'E10N31', x: 7, y: 48 },
            { shard: 'shard0', roomName: 'W10N30', x: 22, y: 25 },
            { shard: 'shard1', roomName: 'W10N20', x: 11, y: 35 },
            { shard: 'shard0', roomName: 'W19N40', x: 1, y: 6 },
            { shard: 'shard0', roomName: 'W20N50', x: 43, y: 29 },
            { shard: 'shard1', roomName: 'W10N30', x: 10, y: 13 },
            { shard: 'shard0', roomName: 'W19N60', x: 1, y: 4 },
            { shard: 'shard0', roomName: 'W20N70', x: 39, y: 38 },
            { shard: 'shard1', roomName: 'W10N40', x: 20, y: 39 },
            { shard: 'shard2', roomName: 'W10N40', x:  40, y: 6 }],
    distance: 713,
    totalRooms: 72,
    startRoom: 'shard2_E11N21',
    endRoom: 'shard3_W10N50'
}


global.teamL2Path = { path:
        [ { shard: 'shard2', roomName: 'W10N40', x: 39, y: 38 },
            { shard: 'shard1', roomName: 'W10N40', x: 22, y: 29 },
            { shard: 'shard0', roomName: 'W10N82', x: 44, y: 48 },
            { shard: 'shard0', roomName: 'E69N80', x: 48, y: 35 },
            { shard: 'shard0', roomName: 'E70N20', x: 30, y: 9 },
            { shard: 'shard1', roomName: 'E40N10', x: 23, y: 34 },
            { shard: 'shard0', roomName: 'E70N9', x: 19, y: 1 },
            { shard: 'shard0', roomName: 'E61N10', x: 1, y: 47 },
            { shard: 'shard0', roomName: 'E60S11', x: 12, y: 1 },
            { shard: 'shard0', roomName: 'E39S10', x: 48, y: 16 },
            { shard: 'shard0', roomName: 'E40S0', x: 28, y: 34 },
            { shard: 'shard1', roomName: 'E20S0', x: 37, y: 14 } ],
    distance: 528,
    totalRooms: 156,
    startRoom: 'shard2_W9N38',
    endRoom: 'shard2_E20S0' }


global.teamL2Path = { path:
        [ { shard: 'shard2', roomName: 'E10N20', x: 6, y: 39 },
            { shard: 'shard1', roomName: 'E10N20', x: 16, y: 21 },
            { shard: 'shard0', roomName: 'E10N41', x: 9, y: 48 },
            { shard: 'shard0', roomName: 'E0N40', x: 38, y: 10 },
            { shard: 'shard1', roomName: 'E0N20', x: 15, y: 24 },
            { shard: 'shard2', roomName: 'W0N20', x: 43, y: 38 } ],
    distance: 155,
    totalRooms: 12,
    startRoom: 'shard2_E11N21',
    endRoom: 'shard3_W0N20' }

global.teamL2Path = { path:
        [ { shard: 'shard2', roomName: 'E50S20', x: 36 , y: 26 }] }

const TEAM_TEMPLATE_INTERVAL = 600;
const TEAM_FLAG_PENDING_TTL = 10;
const FULL_T3_TEAM_BOOST = {requireFullT3:true};
const TEAM_TEMPLATE_NAME = /^teamL([124])_([^_]+)_([^_]+)(?:_crossShard&([^_]+))?_([0-9]+)$/;
const TEAM_TEMPLATE_FACTORIES = new Set([
    "W2H2Team", "cleanBoostW1Team", "cleanW1Team", "cleanWR1Team",
    "R1H1Team", "W1R1Team", "W1H1Team", "InRoomA1H1Team",
    "HighWayR1Team", "R2H2Team", "W1R1H2Team", "A2H2Team",
    "R1Team", "R3600Team", "antiAttackTeam", "W1H3$3600",
]);

function parseTeamTemplate(flag, expectedTeamNumber) {
    const match = flag && typeof flag.name == "string" && TEAM_TEMPLATE_NAME.exec(flag.name);
    if (!match) return null;

    const teamNumber = Number(match[1]);
    const teamType = match[3];
    if (teamNumber !== expectedTeamNumber || !TEAM_TEMPLATE_FACTORIES.has(teamType)
        || !Object.prototype.hasOwnProperty.call(pro, teamType)
        || typeof pro[teamType] != "function") return null;

    return {
        teamNumber,
        spawnRoomName: match[2],
        teamType,
        toShard: match[4] || undefined,
    };
}

function getControlFlagPosition(spawnRoomName, toShard) {
    const rooms = Game.rooms || {};
    const preferred = rooms[spawnRoomName];
    if (preferred && preferred.my && typeof preferred.randomPosition == "function")
        return preferred.randomPosition();

    if (!toShard) return undefined;
    const fallback = Object.values(rooms).find(room =>
        room && room.my && typeof room.randomPosition == "function");
    return fallback && fallback.randomPosition();
}

function deferTeamFlagPosition(flagName, position) {
    const target = {x:position.x, y:position.y, roomName:position.roomName};
    Memory.flags = Memory.flags || {};
    const memory = Memory.flags[flagName] || (Memory.flags[flagName] = {});
    memory.setPos = target;
    const flag = Game.flags && Game.flags[flagName];
    if (flag && flag.memory) flag.memory.setPos = target;
}

function hasAcceptedFlagCreate(result, flagName) {
    // Screeps normally returns the created flag name. Some runtimes return
    // undefined but expose the new flag immediately; in either case Game.flags
    // is authoritative when the create intent is already visible.
    return typeof result == "string" || !!(Game.flags && Game.flags[flagName]);
}

function cleanupPendingTeamFlag(flag) {
    const name = flag.memory && flag.memory.pendingTeamFlagCleanup;
    if (!name) return false;

    const since = Number.isFinite(flag.memory.pendingTeamFlagCleanupAt)
        ? flag.memory.pendingTeamFlagCleanupAt : Game.time;
    const expired = Game.time - since > TEAM_FLAG_PENDING_TTL;
    const orphan = Game.flags && Game.flags[name];
    if (!orphan) {
        if (expired) {
            delete flag.memory.pendingTeamFlagCleanup;
            delete flag.memory.pendingTeamFlagCleanupAt;
            return false;
        }
        return true;
    }

    orphan.remove();
    if (Game.flags[name] && !expired) return true;
    delete flag.memory.pendingTeamFlagCleanup;
    delete flag.memory.pendingTeamFlagCleanupAt;
    return false;
}

function waitForPendingTeamFlag(flag) {
    const name = flag.memory && flag.memory.pendingTeamFlagName;
    if (!name) return false;
    const since = Number.isFinite(flag.memory.pendingTeamFlagSince)
        ? flag.memory.pendingTeamFlagSince : Game.time;
    if (!(Game.flags && Game.flags[name])
        && Game.time - since <= TEAM_FLAG_PENDING_TTL) return true;
    delete flag.memory.pendingTeamFlagName;
    delete flag.memory.pendingTeamFlagSince;
    return false;
}

let pro = {

    getHighWayBoostRangeAttack (){
        return ManagerCreeps.calcBodyPart([ [TOUGH,4],[MOVE,9],[RANGED_ATTACK,28],[HEAL,8],[MOVE,1]])
    },
    getBoostWork (){
        return ManagerCreeps.calcBodyPart([ [WORK,3], [TOUGH,11], [WORK,11],[WORK,15],[MOVE,10]])
    },
    getBoostCleanWork (){
        return ManagerCreeps.calcBodyPart([ [RANGED_ATTACK,5],[WORK,5],[WORK,30],[MOVE,10]])
    },
    getBoostCleanWorkRangeAttack (){
        return ManagerCreeps.calcBodyPart([ [WORK,37],[MOVE,10],[RANGED_ATTACK,3]])
    },
    getCleanWork (){
        return ManagerCreeps.calcBodyPart([ [WORK,32],[MOVE,17],[RANGED_ATTACK,1]])
    },
    getInRoomBoostAttack (){
        return ManagerCreeps.calcBodyPart([ [TOUGH,10],[MOVE,10],[ATTACK,30]])
    },
    getBoostAttack (){
        return ManagerCreeps.calcBodyPart([ [TOUGH,5],[TOUGH,10],[ATTACK,25],[MOVE,10]])
    },
    getBoostRangeAttack (){
        return ManagerCreeps.calcBodyPart([ [TOUGH,10],[RANGED_ATTACK,30],[MOVE,10]])
        // return ManagerCreeps.calcBodyPart({[RANGED_ATTACK]: 10} )
        //     .concat(ManagerCreeps.calcBodyPart({ [RANGED_ATTACK]: 25,[TOUGH]: 5,[MOVE]: 10 }))
    },
    getBoostRangeAttackWithHeal (){
        return ManagerCreeps.calcBodyPart([ [TOUGH,5],[RANGED_ATTACK,30],[HEAL,5],[MOVE,10]])
    },
    getBoostHeal (){
        return ManagerCreeps.calcBodyPart([ [TOUGH,11],[MOVE,5],[HEAL,29],[MOVE,5]])
    },
    getBoostHealRA (){
        return ManagerCreeps.calcBodyPart([ [RANGED_ATTACK,5],[TOUGH,6],[MOVE,5],[HEAL,29],[MOVE,5]])
    },
    getBoostWallRangeAttack (){
        return ManagerCreeps.calcBodyPart({ [RANGED_ATTACK]: 35,[HEAL]: 5,[MOVE]: 10 })
    },
    getBoostWallWork (){
        return ManagerCreeps.calcBodyPart([[TOUGH,5],[WORK,35],[MOVE,10]])
    },
    W2H2Team (flag,spawnRoomName,crossShard) {
        let spawnList = [pro.getBoostWork (),pro.getBoostHeal (),pro.getBoostWork (),pro.getBoostHeal ()].map(e=>
            WarTeamFlag.getCreepSpawnUnit(flag.name ,e ,
                (crossShard)?[UtilsTask.taskData("moveCrossShardByPath",undefined,teamL2Path)]:[], 2))
        let memory = {
            roomName:spawnRoomName,
            spawnList:spawnList
        }
        return memory
    },
    cleanBoostW1Team (flag,spawnRoomName,crossShard) {
        let spawnList = [pro.getBoostCleanWork ()].map(e=>
            WarTeamFlag.getCreepSpawnUnit(flag.name ,e ,
                (crossShard)?[UtilsTask.taskData("moveCrossShardByPath",undefined,teamL2Path)]:[],2))
        let memory = {
            roomName:spawnRoomName,
            spawnList:spawnList
        }
        return memory
    },
    cleanW1Team (flag,spawnRoomName,crossShard) {
        let spawnList = [pro.getCleanWork ()].map(e=>
            WarTeamFlag.getCreepSpawnUnit(flag.name ,e ,
                (crossShard)?[UtilsTask.taskData("moveCrossShardByPath",undefined,teamL2Path)]:[]))
        let memory = {
            roomName:spawnRoomName,
            spawnList:spawnList
        }
        return memory
    },
    cleanWR1Team (flag,spawnRoomName,crossShard) {
        let spawnList = [pro.getBoostCleanWorkRangeAttack()].map(e=>
            WarTeamFlag.getCreepSpawnUnit(flag.name ,e ,
                (crossShard)?[UtilsTask.taskData("moveCrossShardByPath",undefined,teamL2Path)]:[],2))
        let memory = {
            roomName:spawnRoomName,
            spawnList:spawnList
        }
        return memory
    },
    R1H1Team (flag,spawnRoomName,crossShard) {
        let spawnList = [pro.getBoostRangeAttackWithHeal (),pro.getBoostHeal ()].map(e=>
            WarTeamFlag.getCreepSpawnUnit(flag.name ,e ,
                (crossShard)?[UtilsTask.taskData("moveCrossShardByPath",undefined,teamL2Path)]:[], 2))
        let memory = {
            roomName:spawnRoomName,
            spawnList:spawnList
        }
        return memory
    },
    W1R1Team (flag,spawnRoomName,crossShard) {
        let spawnList = [pro.getBoostWallWork (),pro.getBoostWallRangeAttack ()].map(e=>
            WarTeamFlag.getCreepSpawnUnit(flag.name ,e ,
                (crossShard)?[UtilsTask.taskData("moveCrossShardByPath",undefined,teamL2Path)]:[], 2))
        let memory = {
            roomName:spawnRoomName,
            spawnList:spawnList
        }
        return memory
    },
    W1H1Team (flag,spawnRoomName,crossShard) {
        let spawnList = [pro.getBoostWallWork (),pro.getBoostHealRA ()].map(e=>
            WarTeamFlag.getCreepSpawnUnit(flag.name ,e ,
                (crossShard)?[UtilsTask.taskData("moveCrossShardByPath",undefined,teamL2Path)]:[], 2))
        let memory = {
            roomName:spawnRoomName,
            spawnList:spawnList
        }
        return memory
    },
    InRoomA1H1Team (flag,spawnRoomName,crossShard) {
        let spawnList = [pro.getInRoomBoostAttack(),pro.getBoostHeal ()].map(e=>
            WarTeamFlag.getCreepSpawnUnit(flag.name ,e ,
                (crossShard)?[UtilsTask.taskData("moveCrossShardByPath",undefined,teamL2Path)]:[], 2))
        let memory = {
            roomName:spawnRoomName,
            spawnList:spawnList
        }
        return memory
    },
    HighWayR1Team (flag,spawnRoomName,crossShard) {
        let spawnList = [pro.getHighWayBoostRangeAttack()].map(e=>
            WarTeamFlag.getCreepSpawnUnit(flag.name ,e ,
                (crossShard)?[UtilsTask.taskData("moveCrossShardByPath",undefined,teamL2Path)]:[], 2))
        let memory = {
            roomName:spawnRoomName,
            spawnList:spawnList
        }
        return memory
    },
    getR2H2ra (){
        return ManagerCreeps.calcBodyPart([ [RANGED_ATTACK,5],[TOUGH,11],[MOVE,5],[RANGED_ATTACK,16],[HEAL,8],[MOVE,5]])
    },
    getR2H2heal (){
        return ManagerCreeps.calcBodyPart([ [RANGED_ATTACK,2],[TOUGH,11],[RANGED_ATTACK,6],[MOVE,9],[HEAL,21],[MOVE,1]])
    },
    R2H2Team (flag,spawnRoomName,crossShard) {
        let spawnList = [pro.getR2H2ra(),pro.getR2H2heal (),pro.getR2H2ra (),pro.getR2H2heal ()].map(e=>
            WarTeamFlag.getCreepSpawnUnit(flag.name ,e ,
                (crossShard)?[UtilsTask.taskData("moveCrossShardByPath",undefined,teamL2Path)]:[], 2,FULL_T3_TEAM_BOOST))
        let memory = {
            roomName:spawnRoomName,
            spawnList:spawnList
        }
        return memory
    },
    W1R1H2Team (flag,spawnRoomName,crossShard) {
        let spawnList = [pro.getBoostWork (),pro.getBoostHeal (),pro.getBoostRangeAttack (),pro.getBoostHeal ()].map(e=>
            WarTeamFlag.getCreepSpawnUnit(flag.name ,e ,
                (crossShard)?[UtilsTask.taskData("moveCrossShardByPath",undefined,teamL2Path)]:[], 2))
        let memory = {
            roomName:spawnRoomName,
            spawnList:spawnList
        }
        return memory
    },
    A2H2Team (flag,spawnRoomName,crossShard) {
        let spawnList = [pro.getBoostAttack (),pro.getBoostHeal (),pro.getBoostAttack (),pro.getBoostHeal ()].map(e=>
            WarTeamFlag.getCreepSpawnUnit(flag.name ,e ,
                (crossShard)?[UtilsTask.taskData("moveCrossShardByPath",undefined,teamL2Path)]:[], 2))
        let memory = {
            roomName:spawnRoomName,
            spawnList:spawnList
        }
        return memory
    },
    R1Team (flag,spawnRoomName,crossShard) {
        let ra =  ManagerCreeps.calcBodyPart([ [TOUGH,9],[RANGED_ATTACK,13],[MOVE,9],[HEAL,17],[MOVE,1],[HEAL,1]])
        let spawnList = [ra].map(e=>
            WarTeamFlag.getCreepSpawnUnit(flag.name ,e ,
                (crossShard)?[UtilsTask.taskData("moveCrossShardByPath",undefined,teamL2Path)]:[], 2))
        let memory = {
            roomName:spawnRoomName,
            spawnList:spawnList
        }
        return memory
    },
    R3600Team (flag,spawnRoomName,crossShard) {
        let ra =  ManagerCreeps.calcBodyPart([ [TOUGH,11],[RANGED_ATTACK,6],[MOVE,9],[HEAL,22],[MOVE,1],[HEAL,1]])
        let spawnList = [ra].map(e=>
            WarTeamFlag.getCreepSpawnUnit(flag.name ,e ,
                (crossShard)?[UtilsTask.taskData("moveCrossShardByPath",undefined,teamL2Path)]:[], 2))
        let memory = {
            roomName:spawnRoomName,
            spawnList:spawnList
        }
        return memory
    },
    antiAttackTeam (flag,spawnRoomName,crossShard) {
        let heal = ManagerCreeps.calcBodyPart([ [TOUGH,10],[MOVE,9],[HEAL,30],[MOVE,1]])
        let attack = ManagerCreeps.calcBodyPart([ [TOUGH,8],[ATTACK,9],[MOVE,9],[ATTACK,8],[TOUGH,3],[ATTACK,12],[MOVE,1]])
        let attack2 = ManagerCreeps.calcBodyPart([ [ATTACK,5],[TOUGH,16],[ATTACK,5],[MOVE,9],[[[TOUGH,1],[ATTACK,1]],7],[MOVE,1]])
        // let range = ManagerCreeps.calcBodyPart([ [TOUGH,11],[RANGED_ATTACK,29],[MOVE,10]])
        let spawnList = [attack2,heal,attack2,heal].map(e=>
            WarTeamFlag.getCreepSpawnUnit(flag.name ,e ,
                (crossShard)?[UtilsTask.taskData("moveCrossShardByPath",undefined,teamL2Path)]:[], 2))
        let memory = {
            roomName:spawnRoomName,
            spawnList:spawnList
        }
        return memory
    },
    W1H3$3600 (flag,spawnRoomName,crossShard) {
        let heal = ManagerCreeps.calcBodyPart([ [TOUGH,11],[MOVE,9],[HEAL,29],[MOVE,1]])
        let heal2 = ManagerCreeps.calcBodyPart([ [TOUGH,11],[RANGED_ATTACK,17],[MOVE,9],[HEAL,12],[MOVE,1]])
        let work = ManagerCreeps.calcBodyPart([ [WORK,15],[TOUGH,5],[WORK,20],[MOVE,10]])
        // let range = ManagerCreeps.calcBodyPart([ [TOUGH,11],[RANGED_ATTACK,29],[MOVE,10]])
        let spawnList = [heal2,heal,work,heal].map(e=>
            WarTeamFlag.getCreepSpawnUnit(flag.name ,e ,
                (crossShard)?[UtilsTask.taskData("moveCrossShardByPath",undefined,teamL2Path)]:[], 2,FULL_T3_TEAM_BOOST))
        let memory = {
            roomName:spawnRoomName,
            spawnList:spawnList
        }
        return memory
    },
    execSpawn(flag,teamNumber){
        if (!flag || !flag.memory) return false;
        if (cleanupPendingTeamFlag(flag) || waitForPendingTeamFlag(flag)) return false;

        if (Number.isFinite(flag.memory.spawnTime)
            && flag.memory.spawnTime + TEAM_TEMPLATE_INTERVAL > Game.time) return false;

        // Stamp attempts before validation/intents so invalid templates or
        // failed work cannot log/retry every combat tick.
        flag.memory.spawnTime = Game.time;

        const template = parseTeamTemplate(flag, teamNumber);
        if (!template) {
            Logger.warning("TeamL2", "Skipping invalid team template", flag.name);
            return false;
        }

        if (!flag.pos || !global.ManagerCrossShard
            || typeof ManagerCrossShard.addCrossShardRequest != "function") {
            Logger.warning("TeamL2", "Team template dependencies unavailable", flag.name);
            return false;
        }
        if (!Number.isInteger(flag.pos.x) || !Number.isInteger(flag.pos.y)
            || typeof flag.pos.roomName != "string") {
            Logger.warning("TeamL2", "Team template has an invalid target position", flag.name);
            return false;
        }

        // A local spawn queue is created by WarTeamFlag.createSpawnFlag, which
        // requires a visible owned room. The template flag itself may be in an
        // enemy target room; its position is for the team flag, not the spawn.
        if (!template.toShard) {
            const spawnRoom = Game.rooms && Game.rooms[template.spawnRoomName];
            if (!spawnRoom || !spawnRoom.my) {
                Logger.warning("TeamL2", "Local team spawn room is not visible/owned", template.spawnRoomName);
                return false;
            }
        }

        const flagName = "team_" + template.teamNumber + "_" + randomId();
        if (Game.flags && Game.flags[flagName]) {
            Logger.warning("TeamL2", "Generated team flag name already exists", flagName);
            return false;
        }

        const controlFlagPosition = getControlFlagPosition(template.spawnRoomName, template.toShard);
        if (!controlFlagPosition || typeof controlFlagPosition.createFlag != "function") {
            Logger.warning("TeamL2", "No visible owned room can host the team flag", flag.name);
            return false;
        }

        let spawnMemory;
        try {
            // Team constructors only require the flag name. Do not depend on
            // Game.flags exposing the createFlag intent in the same tick.
            spawnMemory = pro[template.teamType]({name:flagName},
                template.spawnRoomName, template.toShard);
        } catch (error) {
            Logger.warning("TeamL2", "Team template construction failed", flag.name, error && error.message);
            return false;
        }
        if (!spawnMemory || spawnMemory.roomName !== template.spawnRoomName
            || !Array.isArray(spawnMemory.spawnList)
            || spawnMemory.spawnList.length !== template.teamNumber) {
            Logger.warning("TeamL2", "Team template roster does not match prefix", flag.name);
            return false;
        }

        Logger.log("TeamL2", pro[template.teamType]);
        let createResult;
        try {
            // RoomPosition.createFlag requires vision. Templates are often
            // placed on unseen enemy targets, so create locally and use the
            // existing deferred setPos contract to move the control flag.
            createResult = controlFlagPosition.createFlag(flagName);
        } catch (error) {
            Logger.warning("TeamL2", "Team flag creation failed", flagName, error && error.message);
            return false;
        }
        if (!hasAcceptedFlagCreate(createResult, flagName)) {
            Logger.warning("TeamL2", "Team flag creation rejected", flagName, createResult);
            return false;
        }

        deferTeamFlagPosition(flagName, flag.pos);
        if (template.teamType === "W1H3$3600" || template.teamType === "R2H2Team") {
            Memory.flags[flagName].requireFullT3 = true;
            spawnMemory.requiredT3Flag = flagName;
        }

        if (!(Game.flags && Game.flags[flagName])) {
            // The create intent was accepted, but the Flag object is not yet
            // visible. Keep this template from queueing another wave until the
            // original control flag appears; the spawn tasks already carry its
            // stable name.
            flag.memory.pendingTeamFlagName = flagName;
            flag.memory.pendingTeamFlagSince = Game.time;
        }

        let dispatchId;
        try {
            dispatchId = ManagerCrossShard.addCrossShardRequest(template.toShard, {
                func: "createSpawnFlagCressShard",
                data: spawnMemory,
            });
        } catch (error) {
            Logger.warning("TeamL2", "Spawn queue dispatch failed", flag.name, error && error.message);
        }
        if (!dispatchId) {
            Logger.warning("TeamL2", "Spawn queue dispatch rejected", flag.name);
            delete flag.memory.pendingTeamFlagName;
            delete flag.memory.pendingTeamFlagSince;

            const createdFlag = Game.flags && Game.flags[flagName];
            if (Memory.flags) delete Memory.flags[flagName];
            if (createdFlag) {
                createdFlag.remove();
                if (!Game.flags[flagName]) return false;
            }
            flag.memory.pendingTeamFlagCleanup = flagName;
            flag.memory.pendingTeamFlagCleanupAt = Game.time;
            return false;
        }

        return dispatchId;
    },
    exec () {
        if(global.taskDispatchThrottle !== false && Game.time%3!=0)return;
        ManagerFlags.getFlagsByPrefix("teamL2").forEach(flag=>{
            pro.execSpawn(flag,2)
        });
        ManagerFlags.getFlagsByPrefix("teamL1").forEach(flag=>{
            pro.execSpawn(flag,1)
        });
        ManagerFlags.getFlagsByPrefix("teamL4").forEach(flag=>{
            pro.execSpawn(flag,4)
        });
    }
}

global.teamL2=pro;
