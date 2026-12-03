// Use direct move intents so PathFinder cannot route around the measured tile type.
module.exports.loop = function () {
    const creep=Game.creeps.car;
    const step=creep.pos.x-10;
    const s=Memory.speed||(Memory.speed={last:0,ticks:[]});
    if(step>s.last) {s.ticks.push(Game.time);s.last=step;}
    if(step===12) {
        if(!s.reported) console.log('[speed]'+JSON.stringify(s.ticks));
        s.reported=true;
        return;
    }
    creep.move(RIGHT);
};
