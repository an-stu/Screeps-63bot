// Isolate a Keeper-room energy source from defense, hauling, and construction.
module.exports.loop = function () {
    const creep=Game.creeps.miner;
    const room=creep.room;
    const source=room.find(FIND_SOURCES)[0];
    if(Game.time===0&&source.energyCapacity!==4000) throw new Error('Fixture requires a 4000-energy Keeper source');
    if(Game.time>=100&&Game.time<100+Memory.downtime) return;
    creep.harvest(source);
};
