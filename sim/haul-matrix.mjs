import {runSim} from '../external/Screeps-Simulation/index.mjs'
const bin = process.env.SCREEPS_SIM_BIN
if (bin) process.env.SCREEPS_SIM_BIN = bin
const bodies = {
    'rcl4-17c9m': ['carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','move','move','move','move','move','move','move','move','move'],
    'rcl5-23c12m': ['carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','move','move','move','move','move','move','move','move','move','move','move','move'],
    'rcl6-29c15m': ['carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','move','move','move','move','move','move','move','move','move','move','move','move','move','move','move'],
    'max-33c17m': ['carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','carry','move','move','move','move','move','move','move','move','move','move','move','move','move','move','move','move','move'],
    'small-10c10m': [...Array(10).fill('carry'), ...Array(10).fill('move')],
}
for (const [label, body] of Object.entries(bodies)) {
    for (const distance of [10, 25, 40]) {
        const sim = {
            name: 'haul-' + label + '-' + distance, ticks: 260, alwaysVisible: true,
            bundle: new URL('./fixtures/haul-bot.js', import.meta.url).pathname,
            rooms: [{
                name: 'W1N1', terrain: {kind: 'flat'}, controller: {level: 6, pos: [25, 25]},
                structures: [
                    {type: 'spawn', pos: [25, 24], energy: 300},
                    {type: 'terminal', pos: [5, 5], store: {energy: 100000}},
                    {type: 'storage', pos: [5 + distance, 5]},
                ],
                creeps: [{name: 'carrier', body, pos: [5, 6]}],
            }],
        }
        const r = runSim(sim, {bundle: new URL('./fixtures/haul-bot.js', import.meta.url).pathname})
        const delivered = r.final && r.final.storage ? r.final.storage : 0
        console.log(label, 'd=' + distance, 'stored=' + delivered, 'ticks=' + r.ticks, 'cpu=' + (r.cpu && r.cpu.avg || 0).toFixed(2))
    }
}
