exports.loop = function () {
    const room = Game.rooms.W1N1;
    if (!room) return;
    const storage = room.find(FIND_STRUCTURES, {filter: s => s.structureType === STRUCTURE_STORAGE})[0];
    const sources = room.find(FIND_STRUCTURES, {filter: s => s.structureType === STRUCTURE_TERMINAL});
    if (!storage) return;
    let i = 0;
    for (const creep of room.find(FIND_MY_CREEPS)) {
        const source = sources[i++];
        if (!source) continue;
        if (creep.store.getFreeCapacity(RESOURCE_ENERGY) > 0) {
            if (creep.pos.isNearTo(source)) creep.withdraw(source, RESOURCE_ENERGY);
            else creep.moveTo(source, {range: 1, reusePath: 10});
        } else if (creep.pos.isNearTo(storage)) {
            creep.transfer(storage, RESOURCE_ENERGY);
        } else {
            creep.moveTo(storage, {range: 1, reusePath: 10});
        }
    }
};
