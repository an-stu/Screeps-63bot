// Read-only engine hooks. No game or bot code is injected by the recorder.
const fs = require('node:fs');
const write = (file, data) => fs.appendFileSync(file, JSON.stringify(data) + '\n');
module.exports = config => {
    if (!config.engine?.on) return;
    let user;
    config.engine.on('runnerLoopStage', (stage, result) => {
        if (stage === 'runUser') user = result;
        if (stage !== 'saveResultStart') return;
        if (result.error) write('errors.jsonl', {user, error:String(result.error).slice(0, 1500)});
        const raw = result.memory?.data;
        if (typeof raw !== 'string') return;
        const m = JSON.parse(raw);
        if (!m.trainingHome) {
            if (m.Overmind) write('opponent.jsonl', {age:m.stats?.persistent?.globalAge,
                lastError:m.stats?.persistent?.lastErrorTick, colony:!!m.colonies?.W8N8});
            return;
        }
        const teams = Object.entries(m.creeps || {}).filter(([,c])=>['team','meleeSentry'].includes(c.role))
            .map(([name,c])=>[name,c.role,c.tasks?.at(-1)?.taskName]);
        const flags = Object.entries(m.flags || {}).filter(([name])=>/^(f[24]team|spawnTeam)/.test(name))
            .map(([name,f])=>[name,f.spawnList?.length,f.fullT3Ready,f.boostFailedAt,f.pathMode,f.targetPos]);
        const h = m.codeHealth || {};
        write('status.jsonl',{version:h.version,errors:h.errorCount,last:h.lastError,teams,flags});
    });
    config.engine.on('processRoom', (room, info, objects, terrain, tick, bulk, users, events) => {
        const all = Object.values(objects);
        if (!['W8N6','W8N8'].includes(room) && !all.some(o=>o.type==='creep')) return;
        const units = [], towers = [], spawns = [], cores = [];
        for (const o of all) {
            const a = o.actionLog || {};
            if (o.type === 'creep') {
                const body = o.body.filter(p=>['heal','attack','work','ranged_attack'].includes(p.type));
                if (!body.length && !o.name.startsWith('transfuser')) continue;
                units.push([o.name,o.x,o.y,o.hits,o.body.filter(p=>p.boost).length,
                    o.spawning?1:0,Object.keys(a).filter(k=>a[k] && k!=='say'),o._id]);
            } else if (o.type === 'tower') towers.push([o.x,o.y,o.hits,o.store.energy,a.attack,a.heal]);
            else if (o.type === 'spawn') spawns.push([o.name,o.hits,o.spawning?.name]);
            else if (['storage','terminal'].includes(o.type)) cores.push([o.type,o.hits]);
        }
        write('frames.jsonl', {tick,room,units,towers,spawns,cores,
            safe:all.some(o=>o.type==='controller'&&o.safeMode>tick),
            events:events.filter(e=>[1,2,6].includes(e.event))});
    });
};
