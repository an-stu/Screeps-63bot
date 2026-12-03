import {fileURLToPath} from 'node:url';
import {runSim} from '../../external/Screeps-Simulation/index.mjs';

const bundle=fileURLToPath(new URL('./keeper-harvest-fixture.js',import.meta.url));
for (const work of [6,7,8,10]) for(const downtime of [0,30,60]) {
    const r=runSim({name:`keeper-${work}W-delay-${downtime}`,seed:7,ticks:300,alwaysVisible:true,bundle,
        // The engine's explicit-position format starts at 3000 even if energy is specified.
        // A single automatic source on flat terrain starts at (7,7) with the requested energy.
        memory:JSON.stringify({downtime}),rooms:[{name:'W5N6',terrain:{kind:'flat'},sources:{count:1,energy:4000},
            structures:[{type:'container',pos:[8,7]},{type:'keeperLair',pos:[6,8]}],
            creeps:[{name:'miner',pos:[8,7],body:[...Array(work).fill('work'),'move']}]}],asserts:[{kind:'noErrors'}]},{bundle});
    if(r.totalErrors||!Number.isFinite(r.energy?.harvested)) throw new Error(`Keeper source simulation failed for ${work}W/${downtime}t`);
    console.log(JSON.stringify({work,downtime,energy:r.energy.harvested,perTick:Number((r.energy.harvested/300).toFixed(2))}));
}
