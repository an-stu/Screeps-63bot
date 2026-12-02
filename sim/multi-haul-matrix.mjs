import {runSim} from '../external/Screeps-Simulation/index.mjs'
const bodies = {
    '10c5m': [ ...Array(10).fill('carry'), ...Array(5).fill('move') ],
    '15c8m': [ ...Array(15).fill('carry'), ...Array(8).fill('move') ],
    '20c10m': [ ...Array(20).fill('carry'), ...Array(10).fill('move') ],
    '25c13m': [ ...Array(25).fill('carry'), ...Array(13).fill('move') ],
    '29c15m': [ ...Array(29).fill('carry'), ...Array(15).fill('move') ],
}
for (const [label, body] of Object.entries(bodies)) {
    for (const sources of [4, 5, 6]) {
        for (const distance of [10, 25, 40]) {
            const structures = [{type:'spawn',pos:[24,24],energy:300},{type:'storage',pos:[5+distance,25]}]
            const creeps = []
            for (let i=0;i<sources;i++) {
                structures.push({type:'terminal',pos:[5,3+i*2],store:{energy:100000}})
                creeps.push({name:'carrier'+i,body,pos:[5,4+i*2]})
            }
            const sim={name:'multi-'+label+'-s'+sources+'-d'+distance,ticks:300,alwaysVisible:true,
                bundle:new URL('./fixtures/multi-haul-bot.js',import.meta.url).pathname,
                rooms:[{name:'W1N1',terrain:{kind:'flat'},controller:{level:6,pos:[25,25]},structures,creeps}]}
            const r=runSim(sim,{bundle:sim.bundle})
            const stored=r.final&&r.final.storage||0
            console.log(label,'s='+sources,'d='+distance,'stored='+stored,'spawn='+(body.length*3),'cpu='+(r.cpu?.avg||0).toFixed(2))
        }
    }
}
