const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = file => fs.readFileSync(path.join(__dirname, "../modules", file), "utf8");

const HOME = "W31N51";
function setup({shard = "shard2", name = HOME, legacy, current} = {}) {
    function Creep() {}
    const calls = [];
    const room = {
        name, controller:{my:true},
        memory: {w31LocalDefense:legacy, meleeDefense:current},
        units: [],
        creeps(role) { return this.units.filter(unit => unit.memory.role === role); },
    };
    const ctx = {
        Creep, Game:{shard:{name:shard}, rooms:{[room.name]:room}}, Memory:{legacySentryRoom:shard==="shard2"?HOME:undefined,rooms:{}},
        BODYPART_COST:{tough:10, attack:80, move:50},
        RoomPosition:function (x,y,roomName) { Object.assign(this,{x,y,roomName}); },
        UtilsTask:{taskData:taskName=>({taskName})},
    };
    ctx.global = ctx;
    vm.runInNewContext(read("strategy_meleeDefense.js") + "\n" + read("strategy_meleeDefenseLegacy.js"), ctx);
    ctx.MeleeDefense.hold = (creep, task) => calls.push({creep, task});
    return {ctx, room, calls, oldGuard(slot) {
        const creep = new Creep();
        const oldTask = {taskName:"holdW31Sentry", slot};
        creep.memory = {roomName:room.name, role:"w31Sentry", tasks:[oldTask]};
        creep.lastTask = () => oldTask;
        room.units.push(creep);
        return creep;
    }};
}

{
    const old = {enabled:true, pressure:{0:12}, roster:{1:{name:"west-old",tick:7}}};
    const {ctx, room, oldGuard, calls} = setup({legacy:old});
    const guard = oldGuard(1);
    assert.equal(ctx.MeleeDefenseLegacy.migrate(room), true);
    const migrated = JSON.parse(JSON.stringify(room.memory.meleeDefense));
    assert.equal(migrated.enabled, true);
    assert.deepEqual(migrated.sectors.north, {post:[36,31],tiles:[[35,31],[36,31],[37,31]]});
    assert.deepEqual(migrated.sectors.west, {post:[31,31],tiles:[[31,31]]});
    assert.deepEqual(migrated.roster, {west:{name:"west-old",tick:7}});
    assert.equal(migrated.pressure, undefined, "legacy pressure is stale and is not copied forward");
    assert.equal(guard.memory.role, "meleeSentry");
    assert.deepEqual(guard.lastTask(), {taskName:"holdMeleeSentry",roomName:HOME,sector:"west"});
    assert.ok(ctx.MeleeDefense.enabled(room), "migrated data passes the generic validator");
    guard.holdW31Sentry();
    assert.deepEqual(calls, [{creep:guard,task:guard.lastTask()}]);

    delete room.memory.meleeDefense;
    assert.equal(ctx.MeleeDefenseLegacy.migrate(room), false, "do not re-enable a removed generic config");
    assert.equal(room.memory.meleeDefense, undefined);
}

{
    const explicit = {enabled:false};
    const {ctx, room} = setup({legacy:{enabled:true}, current:explicit});
    assert.equal(ctx.MeleeDefenseLegacy.migrate(room), true);
    assert.equal(room.memory.meleeDefense, explicit, "migration cannot overwrite an explicit disable");
}

for (const where of [{name:"E34S29"}, {shard:"shard3"}]) {
    const {ctx, room} = setup({...where, legacy:{enabled:true}});
    assert.equal(ctx.MeleeDefenseLegacy.migrate(room), false);
    assert.equal(room.memory.meleeDefense, undefined, "legacy layout never crosses room or shard");
}
console.log("melee defense migration and task compatibility: OK");
