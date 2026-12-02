exports.loop = function () {
    const room = Game.rooms.W1N1;
    if (!room) return;
    const creep = room.find(FIND_MY_CREEPS)[0];
    const terminal = room.find(FIND_STRUCTURES, {filter: s => s.structureType === STRUCTURE_TERMINAL})[0];
    if (!creep || !terminal) return;
    const target = Memory.simBuild || (Memory.simBuild = {x: 15, y: 5});
    let site = room.find(FIND_CONSTRUCTION_SITES)[0];
    if (!site) {
        if (target.y >= 45) return;
        const code = new RoomPosition(target.x, target.y, 'W1N1').createConstructionSite(STRUCTURE_ROAD);
        if (code === OK) target.y += 1;
        site = room.find(FIND_CONSTRUCTION_SITES)[0];
    }
    if (!site) return;
    if (creep.store.getFreeCapacity(RESOURCE_ENERGY) > 0) {
        if (creep.pos.isNearTo(terminal)) creep.withdraw(terminal, RESOURCE_ENERGY);
        else creep.moveTo(terminal, {range: 1, reusePath: 10});
    } else if (creep.pos.isNearTo(site)) {
        creep.build(site);
    } else {
        creep.moveTo(site, {range: 1, reusePath: 10});
    }
};
