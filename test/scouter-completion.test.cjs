const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../modules/prototype_creep.js"), "utf8");

function scoutAt(roomName, {known, retreat} = {}) {
    const target = "E52S29", room = {name: roomName}, calls = [];
    const rooms = known ? {[roomName]: {stationSources: {}}} : {};
    const ctx = {
        Creep: function () {}, Room: function () {},
        RoomPosition: function (x, y, name) { Object.assign(this, {x, y, roomName: name}); },
        PathFinder: {CostMatrix: function () {}}, Memory: {rooms},
        WORK: "work", RANGED_ATTACK: "ranged_attack", ATTACK: "attack", HEAL: "heal",
        DISMANTLE_POWER: 50, RANGED_ATTACK_POWER: 10, ATTACK_POWER: 30, HEAL_POWER: 12,
        BOOSTS: {}, _: {keys: Object.keys},
        StationSources: {
            stationName: "stationSources",
            outerRetreatState: () => retreat,
            outerRetreatCheck(r) {
                assert.ok(rooms[r.name]?.stationSources, "refresh must precede retreat confirmation");
                calls.push("confirm retreat");
            },
        },
        ManagerRooms: {refreshRoom(r) { rooms[r.name] = {stationSources: {}}; calls.push("record intel"); }},
    };
    ctx.global = ctx;
    vm.runInNewContext(source, ctx);
    const task = {roomName: target};
    const creep = Object.assign(new ctx.Creep(), {
        room, memory: {tasks: Object.assign([task], {last: () => task})},
        goTo(pos) { calls.push("travel to " + pos.roomName); },
        suicide() { calls.push("retire"); },
    });
    creep.scouterToRoom();
    return calls;
}

assert.deepEqual(scoutAt("E52S29", {retreat: true}), ["record intel", "confirm retreat", "retire"]);
assert.deepEqual(scoutAt("E52S29", {known: true}), ["retire"], "do not move after retirement");
assert.deepEqual(scoutAt("E51S29", {known: true}), ["travel to E52S29"]);
console.log("scouter completion tests passed");
