import {binaryInfo} from '../../external/Screeps-Simulation/index.mjs';
import {runBinaryCapture} from '../../external/Screeps-Simulation/runner/binary.mjs';
import {fileURLToPath} from 'node:url';

const bundle=fileURLToPath(new URL('./move-speed-fixture.js',import.meta.url));
const {ok,path}=binaryInfo();
if(!ok||!path) throw new Error('Install the simulator binary (see doctor)');
for(const move of [6,12]) for(const kind of ['road','plain','swamp']) for(const energy of [0,400]) {
    const rows=Array.from({length:50},()=>'.'.repeat(50));
    if(kind==='swamp') rows[25]='.'.repeat(11)+'~'.repeat(12)+'.'.repeat(27);
    const structures=kind==='road'?Array.from({length:12},(_,i)=>({type:'road',pos:[11+i,25]})):[];
    const body=[...Array(4).fill('work'),...Array(8).fill('carry'),...Array(move).fill('move')];
    const scenario={name:`speed-${move}-${kind}-${energy}`,ticks:130,always_visible:true,
        rooms:[{name:'W1N1',terrain:{kind:'rows',rows},sources:{count:0},controller:{level:6,pos:[40,40]},structures,
            creeps:[{name:'car',pos:[10,25],body,store:{energy}}]}],asserts:[{kind:'noErrors'}]};
    const r=runBinaryCapture(path,['--scenario','-','--bundle',bundle,'--json-report','-','--verbose'],JSON.stringify(scenario));
    const match=r.stderr.match(/\[speed\](\[[0-9,]+\])/);
    if(r.status!==0||!match) throw new Error(`${scenario.name}: ${r.stderr.slice(-1000)}`);
    const ticks=JSON.parse(match[1]);
    const differences=ticks.slice(1).map((t,i)=>t-ticks[i]);
    const terrainCost={road:1,plain:2,swamp:10}[kind];
    const expected=Math.ceil((4+Math.ceil(energy/50))*terrainCost/(2*move));
    if(ticks.length!==12||differences.some(d=>d!==expected)) throw new Error(`Unexpected cadence: ${scenario.name} ${ticks}`);
    console.log(JSON.stringify({move,kind,energy,ticksPerStep:[...new Set(differences)],first:ticks[0],last:ticks.at(-1)}));
}
