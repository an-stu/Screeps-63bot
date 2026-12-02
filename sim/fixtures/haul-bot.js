exports.loop = function () {
    const room = Game.rooms.W1N1;
    if (!room) return;
    const creep = room.find(FIND_MY_CREEPS)[0];
    const terminal = room.find(FIND_STRUCTURES, {filter: s => s.structureType === STRUCTURE_TERMINAL})[0];
    const storage = room.find(FIND_STRUCTURES, {filter: s => s.structureType === STRUCTURE_STORAGE})[0];
    if (!creep || !terminal || !storage) return;
    if (creep.store.getFreeCapacity(RESOURCE_ENERGY) > 0) {
        if (creep.pos.isNearTo(terminal)) creep.withdraw(terminal, RESOURCE_ENERGY);
        else creep.moveTo(terminal, {range: 1, reusePath: 10});
    } else if (creep.pos.isNearTo(storage)) {
        creep.transfer(storage, RESOURCE_ENERGY);
    } else {
        creep.moveTo(storage, {range: 1, reusePath: 10});
    }
};
