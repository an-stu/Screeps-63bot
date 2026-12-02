import {runSim} from '../external/Screeps-Simulation/index.mjs'
const bodies = {
    '10c5m':[...Array(10).fill('carry'),...Array(5).fill('move')],
    '15c8m':[...Array(15).fill('carry'),...Array(8).fill('move')],
    '20c10m':[...Array(20).fill('carry'),...Array(10).fill('move')],
    '25c13m':[...Array(25).fill('carry'),...Array(13).fill('move')],
    '29c15m':[...Array(29).fill('carry'),...Array(15).fill('move')],
}
for (const [label,body] of Object.entries(bodies)) for (const d of [10,25,40]) {
    const structures=[{type:'spawn',pos:[24,24],energy:300},{type:'terminal',pos:[5,5],store:{energy:100000}},{type:'storage',pos:[5+d,25]}]
    for(let x=6;x<5+d;x++) structures.push({type:'road',pos:[x,5]})
    for(let y=6;y<25;y++) structures.push({type:'road',pos:[5,y]})
    const sim={name:'road-'+label+'-d'+d,ticks:300,alwaysVisible:true,bundle:new URL('./fixtures/haul-bot.js',import.meta.url).pathname,
        rooms:[{name:'W1N1',terrain:{kind:'flat'},controller:{level:6,pos:[25,25]},structures,creeps:[{name:'carrier',body,pos:[6,5]}]}]}
    const r=runSim(sim,{bundle:sim.bundle});const stored=r.final?.storage||0
    console.log(label,'d='+d,'stored='+stored,'perTick='+(stored/300).toFixed(2),'spawn='+(body.length*3))
}
