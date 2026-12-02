import {runSim} from '../external/Screeps-Simulation/index.mjs'
const bodies = {
    'rcl4-6w6c6m': [...Array(6).fill('work'), ...Array(6).fill('carry'), ...Array(6).fill('move')],
    'rcl5-9w9c9m': [...Array(9).fill('work'), ...Array(9).fill('carry'), ...Array(9).fill('move')],
    'rcl6-11w11c11m': [...Array(11).fill('work'), ...Array(11).fill('carry'), ...Array(11).fill('move')],
    'rcl7-15w15c15m': [...Array(15).fill('work'), ...Array(15).fill('carry'), ...Array(15).fill('move')],
    'rcl7-20w10c10m': [...Array(20).fill('work'), ...Array(10).fill('carry'), ...Array(10).fill('move')],
    'rcl8-30w10c10m': [...Array(30).fill('work'), ...Array(10).fill('carry'), ...Array(10).fill('move')],
    'rcl8-20w15c15m': [...Array(20).fill('work'), ...Array(15).fill('carry'), ...Array(15).fill('move')],
}
for (const [label, body] of Object.entries(bodies)) {
    for (const distance of [10, 25, 40]) {
        const sim = {
            name: 'build-' + label + '-' + distance, ticks: 300, alwaysVisible: true,
            bundle: new URL('./fixtures/build-bot.js', import.meta.url).pathname,
            rooms: [{
                name: 'W1N1', terrain: {kind: 'flat'}, controller: {level: 6, pos: [25, 25]},
                structures: [
                    {type: 'spawn', pos: [25, 24], energy: 300},
                    {type: 'terminal', pos: [5, 5], store: {energy: 100000}},
                ],
                creeps: [{name: 'builder', body, pos: [5, 6]}],
            }],
        }
        // Override the target distance in the bundle through Memory injection:
        // scenario memory is read by the bot before its first loop.
        sim.memory = JSON.stringify({simBuild: {x: 5 + distance, y: 5}})
        const r = runSim(sim, {bundle: sim.bundle})
        const built = r.energy && r.energy.built || 0
        console.log(label, 'd=' + distance, 'built=' + built, 'ticks=' + r.ticks, 'cpu=' + (r.cpu && r.cpu.avg || 0).toFixed(2))
    }
}
