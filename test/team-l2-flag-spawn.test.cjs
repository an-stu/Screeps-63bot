const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "modules/teamL2.js"), "utf8");

function load({createMode = "immediate", dispatchResult, homeName = "HOME"} = {}) {
    let id = 0;
    const world = {
        createMode,
        createdNames: [],
        createCalls: [],
        dispatches: [],
        warnings: [],
        pendingCreate: null,
    };
    const homeRoom = {
        name:homeName,
        my:true,
        randomPosition() {
            return {
                x:10, y:10, roomName:homeName,
                createFlag(flagName) {
                    world.createdNames.push(flagName);
                    world.createCalls.push({flagName, position:{x:10, y:10, roomName:homeName}});
                    if (world.createMode === "reject") return -10;
                    world.pendingCreate = flagName;
                    if (world.createMode === "immediate") world.expose(flagName);
                    if (world.createMode === "undefined-immediate") {
                        world.expose(flagName);
                        return undefined;
                    }
                    return flagName;
                },
            };
        },
    };
    const ctx = {
        console: {log() {}},
        TOUGH:"tough", MOVE:"move", RANGED_ATTACK:"ranged_attack", HEAL:"heal",
        WORK:"work", ATTACK:"attack",
        Game:{time:1000, flags:{}, rooms:{[homeName]:homeRoom}, shard:{name:"shard2"}},
        Memory:{},
        ManagerCreeps:{
            calcBodyPart(groups) {
                return groups.flatMap(([type, count]) => Array.from({length:count}, () => type));
            },
        },
        StationLab:{
            generatorBoostFightBodyTask(body, level, room, options) {
                return {head:() => ({taskName:"boostCreepBodyPart", level, body:body.slice(), ...options})};
            },
        },
        UtilsTask:{
            taskData(taskName, regFun, data = {}) {
                return Object.assign({taskName, regFun}, data);
            },
        },
        WarTeamFlag:{
            getCreepSpawnUnit(flagName, body, backTasks = [], boost = false, boostOptions) {
                const tasks = [ctx.UtilsTask.taskData("doNothing", "registerFlag1t", {id:flagName})]
                    .concat(backTasks);
                if (boost !== false) tasks.push(ctx.StationLab.generatorBoostFightBodyTask(body, boost, undefined, boostOptions).head());
                return {body, tasks};
            },
        },
        Logger:{
            log() {},
            warning(...args) { world.warnings.push(args); },
        },
        ManagerCrossShard:{
            addCrossShardRequest(toShard, mission) {
                world.dispatches.push({toShard, mission});
                if (dispatchResult !== undefined) return dispatchResult;
                return `request-${world.dispatches.length}`;
            },
        },
        randomId() { return `id${++id}`; },
        global:null,
    };
    ctx.global = ctx;
    const context = vm.createContext(ctx);
    vm.runInContext("Array.prototype.head = function () { return this[0]; }", context);
    vm.runInContext(source, context, {filename:"teamL2.js"});

    world.ctx = ctx;
    world.template = (name, roomName = "TARGET") => ({
        name,
        memory:{},
        getNameSplit() { return name.split("_"); },
        pos:{
            x:37, y:31, roomName,
            createFlag() { throw new Error(`Could not access room ${roomName}`); },
        },
    });
    world.expose = name => {
        const createCall = world.createCalls.find(call => call.flagName === name);
        const control = {
            name,
            pos:createCall ? createCall.position : {x:10, y:10, roomName:homeName},
            memory:ctx.Memory.flags && ctx.Memory.flags[name] || {},
            remove() { delete ctx.Game.flags[name]; },
        };
        ctx.Game.flags[name] = control;
        return control;
    };
    return world;
}

function tick(world, amount = 3) {
    world.ctx.Game.time += amount;
}

{
    // A local template may sit in the target room; the name's room field still
    // chooses the owned spawn room. W1H3$3600 is a valid factory name.
    const world = load();
    const flag = world.template("teamL4_HOME_W1H3$3600_1", "ENEMY");
    world.ctx.teamL2.execSpawn(flag, 4);
    assert.equal(world.dispatches.length, 1);
    assert.equal(world.dispatches[0].toShard, undefined, "local templates use the local mission path");
    assert.equal(world.dispatches[0].mission.func, "createSpawnFlagCressShard");

    const memory = world.dispatches[0].mission.data;
    assert.equal(memory.roomName, "HOME", "spawn room comes from the flag name, not its position");
    assert.equal(world.createCalls[0].position.roomName, "HOME",
        "control flags are created in a visible owned room, not the unseen target room");
    assert.deepEqual(ctxMemorySetPos(world, world.createdNames[0]), {x:37, y:31, roomName:"ENEMY"},
        "the control flag keeps the template's unseen target through deferred setPos");
    assert.equal(memory.spawnList.length, 4);
    assert.equal(memory.requiredT3Flag, world.createdNames[0]);
    assert.ok(memory.spawnList.every(unit => unit.body.length === 50), "all four W1H3 bodies stay within the 50-part cap");
    assert.ok(memory.spawnList.every(unit => unit.tasks[0].id === world.createdNames[0]),
        "all four creeps register under the control-flag name");
    assert.ok(memory.spawnList.every(unit => unit.tasks.at(-1).taskName === "boostCreepBodyPart"
        && unit.tasks.at(-1).level === 2 && unit.tasks.at(-1).requireFullT3),
        "each W1H3 unit must complete its T3 lab task before deploying");
}

{
    // createFlag can be accepted before Game.flags exposes the new object.
    // Dispatch is built from {name}, and a repeat tick does not duplicate it.
    const world = load({createMode:"delayed"});
    const flag = world.template("teamL4_HOME_R2H2Team_1");
    assert.doesNotThrow(() => world.ctx.teamL2.execSpawn(flag, 4));
    assert.equal(world.dispatches.length, 1);
    assert.equal(world.dispatches[0].mission.data.spawnList.length, 4);
    assert.ok(world.dispatches[0].mission.data.spawnList.every(unit => unit.body.length === 50));
    assert.equal(flag.memory.pendingTeamFlagName, world.pendingCreate);

    tick(world);
    world.ctx.teamL2.execSpawn(flag, 4);
    assert.equal(world.dispatches.length, 1, "delayed visibility must not queue a second wave");

    world.expose(world.pendingCreate);
    tick(world);
    world.ctx.teamL2.execSpawn(flag, 4);
    assert.equal(world.dispatches.length, 1, "visibility clears pending state but preserves the 600-tick cadence");
    assert.equal(flag.memory.pendingTeamFlagName, undefined);
}

{
    // Pending creation and cleanup markers are transient rather than permanent
    // blockers if a runtime never exposes an accepted/rejected flag intent.
    const accepted = load({createMode:"delayed"});
    const acceptedFlag = accepted.template("teamL4_HOME_R2H2Team_1");
    accepted.ctx.teamL2.execSpawn(acceptedFlag, 4);
    tick(accepted, 11);
    accepted.ctx.teamL2.execSpawn(acceptedFlag, 4);
    assert.equal(acceptedFlag.memory.pendingTeamFlagName, undefined);
    assert.equal(accepted.dispatches.length, 1, "expiry still honors the 600-tick wave cadence");

    const rejected = load({createMode:"delayed", dispatchResult:false});
    const rejectedFlag = rejected.template("teamL4_HOME_R2H2Team_1");
    rejected.ctx.teamL2.execSpawn(rejectedFlag, 4);
    tick(rejected, 11);
    rejected.ctx.teamL2.execSpawn(rejectedFlag, 4);
    assert.equal(rejectedFlag.memory.pendingTeamFlagCleanup, undefined);
    assert.equal(rejected.dispatches.length, 1, "expired cleanup does not duplicate a rejected queue");
}

{
    // A runtime may expose the Flag immediately but return undefined from
    // createFlag; the visible object is sufficient evidence of success.
    const world = load({createMode:"undefined-immediate"});
    const flag = world.template("teamL4_HOME_R2H2Team_1");
    world.ctx.teamL2.execSpawn(flag, 4);
    assert.equal(world.dispatches.length, 1);
}

{
    // Rejected create intents dispatch no queue. Rejected dispatches remove
    // their control flag immediately or defer cleanup until it becomes visible.
    const rejectedCreate = load({createMode:"reject"});
    const createFlag = rejectedCreate.template("teamL4_HOME_R2H2Team_1");
    assert.equal(rejectedCreate.ctx.teamL2.execSpawn(createFlag, 4), false);
    assert.equal(rejectedCreate.dispatches.length, 0);
    tick(rejectedCreate);
    rejectedCreate.ctx.teamL2.execSpawn(createFlag, 4);
    assert.equal(rejectedCreate.createdNames.length, 1, "a rejected create is throttled by the normal cadence");

    const rejectedDispatch = load({createMode:"delayed", dispatchResult:false});
    const dispatchFlag = rejectedDispatch.template("teamL4_HOME_R2H2Team_1");
    assert.equal(rejectedDispatch.ctx.teamL2.execSpawn(dispatchFlag, 4), false);
    assert.equal(rejectedDispatch.dispatches.length, 1);
    assert.equal(dispatchFlag.memory.pendingTeamFlagCleanup, rejectedDispatch.pendingCreate);

    rejectedDispatch.expose(rejectedDispatch.pendingCreate);
    tick(rejectedDispatch);
    rejectedDispatch.ctx.teamL2.execSpawn(dispatchFlag, 4);
    assert.equal(rejectedDispatch.ctx.Game.flags[rejectedDispatch.pendingCreate], undefined,
        "a late-visible control flag from a rejected queue is removed");
    assert.equal(rejectedDispatch.dispatches.length, 1, "cleanup does not enqueue a duplicate");
    assert.equal(dispatchFlag.memory.pendingTeamFlagCleanup, undefined);
}

{
    // Validate both the documented name grammar and factory availability
    // before creating a control flag or mission.
    const world = load();
    for (const name of [
        "teamL4_HOME_missingFactory_1",
        "teamL4_HOME_R2H2Team_crossShard&_1",
        "teamL4_HOME_R2H2Team_1_extra",
    ]) {
        assert.equal(world.ctx.teamL2.execSpawn(world.template(name), 4), false);
    }
    assert.equal(world.createdNames.length, 0);
    assert.equal(world.dispatches.length, 0);
}

{
    // Cross-shard missions still carry the configured destination and the
    // movement task, while local templates do not acquire that task.
    const world = load();
    const flag = world.template("teamL4_REMOTEHOME_R2H2Team_crossShard&shard3_1");
    world.ctx.teamL2.execSpawn(flag, 4);
    const dispatch = world.dispatches[0];
    assert.equal(dispatch.toShard, "shard3");
    assert.equal(dispatch.mission.data.roomName, "REMOTEHOME");
    assert.equal(world.createCalls[0].position.roomName, "HOME",
        "cross-shard templates fall back to a local owned room to create the control flag");
    assert.ok(dispatch.mission.data.spawnList.every(unit =>
        unit.tasks.some(task => task.taskName === "moveCrossShardByPath"
            && task.path === world.ctx.teamL2Path.path)));
    assert.equal(dispatch.mission.data.requiredT3Flag, world.createdNames[0]);
    assert.equal(world.ctx.Memory.flags[world.createdNames[0]].requireFullT3, true);
    assert.ok(dispatch.mission.data.spawnList.every(unit =>
        unit.tasks.at(-1).taskName === "boostCreepBodyPart" && unit.tasks.at(-1).requireFullT3),
        "R2H2 checks full T3 at the source, before reaching its portal task");
}

console.log("team-l2-flag-spawn.test.cjs: all assertions passed");

function ctxMemorySetPos(world, name) {
    const position = world.ctx.Memory.flags[name] && world.ctx.Memory.flags[name].setPos;
    return position && JSON.parse(JSON.stringify(position));
}
