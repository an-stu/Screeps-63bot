const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// 1) station_upgrade.update clears stale container/link and rebinds rebuilt link even without container
{
    const src = fs.readFileSync(path.join(__dirname, "../modules/station_upgrade.js"), "utf8");
    const start = src.indexOf("    update(room) {");
    const end = src.indexOf("    generatorFillEnergyTask(", start);
    assert.ok(start > 0 && end > start);
    const code = `var pro = { stationName: "stationUpgrade", ${src.slice(start, end)} }; pro.update(room);`;

    const objects = {
        newLink: {id: "newLink", structureType: "link", room: {name: "W31N51"}, isActive: () => true, pos: {x: 46, y: 28}},
    };
    const room = {
        my: true, name: "W31N51",
        controller: {
            id: "ctrl1",
            pos: {
                x: 44, y: 29,
                findInRange: () => Object.assign([], {head: () => undefined}),
                inRangeTo: o => { const p = o.pos || o; return Math.max(Math.abs(p.x - 44), Math.abs(p.y - 29)) <= 3; },
            },
        },
        link: [objects.newLink],
        memory: {stationUpgrade: {container: "deadCont", link: "deadLink", creeps: []}},
    };
    const ctx = vm.createContext({
        Game: {getObjectById: id => objects[id]},
        Memory: {rooms: {W31N51: room.memory}},
        FIND_STRUCTURES: "s", STRUCTURE_CONTAINER: "container", STRUCTURE_LINK: "link", STRUCTURE_CONTROLLER: "controller",
        room,
    });
    vm.runInContext(code, ctx);
    assert.equal(room.memory.stationUpgrade.container, undefined, "dead container id must be deleted");
    assert.equal(room.memory.stationUpgrade.link, "newLink", "dead link id must rebind to active link near controller");

    // When no link exists, stale link id is deleted
    room.link = [];
    room.memory.stationUpgrade.link = "deadLink2";
    vm.runInContext(code, ctx);
    assert.equal(room.memory.stationUpgrade.link, undefined, "dead link id must be cleared when no link exists");
}

// 2) station_carry.update clears stale centerLink when destroyed or inactive
{
    const src = fs.readFileSync(path.join(__dirname, "../modules/station_carry.js"), "utf8");
    const start = src.indexOf("    update(room) {");
    const end = src.indexOf("    generatorFillNukerTask(", start);
    assert.ok(start > 0 && end > start);
    const code = `var pro = { stationName: "stationCarry", ${src.slice(start, end)} }; pro.update(room);`;

    const room = {
        my: true, name: "W31N51",
        storage: {pos: {x: 38, y: 36}},
        link: [{id: "deadL", isActive: () => false, pos: {isNearTo: () => true}}],
        memory: {stationCarry: {link: "oldDeadLink"}},
    };
    const ctx = vm.createContext({STRUCTURE_LINK: "link", room});
    vm.runInContext(code, ctx);
    assert.equal(room.memory.stationCarry.link, undefined, "stale/inactive centerLink must be cleared");

    room.link = [{id: "liveL", isActive: () => true, pos: {isNearTo: () => true}}];
    vm.runInContext(code, ctx);
    assert.equal(room.memory.stationCarry.link, "liveL", "active centerLink must be cached");
}

console.log("structure cache refresh checks passed");
