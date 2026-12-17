const assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const read=n=>fs.readFileSync(path.join(__dirname,"../modules",n+".js"),"utf8");
const src=read("manager_autoPlanner");
const method=src.slice(src.indexOf("    restoreLastExtension(room)"),src.indexOf("    /** A level change"));
const ctx={Game:{time:400},STRUCTURE_EXTENSION:"extension",STRUCTURE_ROAD:"road",ERR_INVALID_TARGET:-7,
    FIND_MY_CONSTRUCTION_SITES:1,FIND_NUKES:2,FIND_STRUCTURES:3,LOOK_CREEPS:4,LOOK_FLAGS:5,
    RoomPosition:class{constructor(x,y){Object.assign(this,{x,y})}lookFor(){return []}}};
ctx.global=ctx;
vm.runInNewContext(read("utils"),ctx);
vm.runInNewContext("this.plan=(()=>{const pro={"+method+"};return pro})()",ctx);
const p=(x,y)=>({x,y}),encode=ctx.Utils.encodePosArray;
const built=Array.from({length:59},(_,i)=>p(10+i%10,10+Math.floor(i/10)));
const roads=[p(20,15),p(20,16)];
function room(edge=true){
    const extension=[...built];
    if(edge)extension.splice(29,0,p(39,1));
    return {my:true,level:8,storage:{my:true,pos:p(15,20)},source:[],spawn:[],
        memory:{structMap:{road:encode(roads),extension:encode(extension)},
            autoBuild:{extensionFailure:{code:-7,tick:300,x:39,y:1}}},
        extension:built.map(pos=>({pos})),constructionSite:[],getTerrain:()=>({get:()=>0}),
        getHostileCreeps:()=>[],find:k=>k===3?roads.map(pos=>({structureType:"road",pos})):[]};
}
for(const edge of [true,false]){
    const r=room(edge);
    ctx.plan.tryCreateCons=(pos,type)=>pos.x===19&&pos.y===16&&type==="extension";
    assert.equal(ctx.plan.restoreLastExtension(r),true);
    assert.equal(r.memory.extensionCorrection.index,edge?29:59);
    const slots=ctx.Utils.decodeLayoutPositions(r.memory.structMap.extension);
    assert.equal(new Set(slots.map(v=>v.x+50*v.y)).size,60);
    slots.splice(edge?29:59,1);
    assert.equal(encode(slots),encode(built));
}
for(const mutate of [r=>r.level=7,r=>r.memory.safeRecovery=true,r=>r.memory.autoBuild.extensionFailure.code=-8,
    r=>r.memory.structMap.lab=encode([p(19,16),p(19,15)]),r=>r.find=()=>[{}],r=>r.getHostileCreeps=()=>[{}],
    r=>r.constructionSite.push({}),r=>r.memory.autoBuild.extensionFailure.x=38]){
    const r=room(),before=r.memory.structMap.extension;
    mutate(r);
    ctx.plan.tryCreateCons=()=>assert.fail("unexpected site");
    ctx.plan.restoreLastExtension(r);
    assert.equal(r.memory.structMap.extension,before);
}
const rejected=room(),before=rejected.memory.structMap.extension;
ctx.plan.tryCreateCons=()=>false;
ctx.plan.restoreLastExtension(rejected);
assert.equal(rejected.memory.structMap.extension,before);
assert.equal(rejected.memory.extensionCorrection,undefined);
console.log("Last extension repair: OK");
