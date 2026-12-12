const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const source=fs.readFileSync(path.join(__dirname,"../modules/超级移动优化hotfix 0.9.4.js"),"utf8");
const fragment=source.slice(source.indexOf("function lockedCivilian("),source.indexOf("let temporalAvoidFrom"));
let swaps=0;
const ctx={Game:{time:10},StationDefense:{isCivilianMoveRestricted:c=>c.name==="protected"},
    LOOK_CREEPS:101,LOOK_POWER_CREEPS:102,ERR_NOT_FOUND:-5,ERR_INVALID_TARGET:-7,ERR_NO_BODYPART:-12,OK:0,
    originMove(){swaps++;return 0;},getDirection:()=>3,creepMoveCache:{},testTrySwap:0};
ctx.global=ctx;
vm.runInNewContext(fragment,ctx);
const blocked={name:"protected",my:true,room:{name:"W31N51"},memory:{}};
const mover={pos:{},room:{lookForAt:type=>type===101?[blocked]:[]}};
assert.equal(ctx.trySwap(mover,{},true,true),-7);
assert.equal(swaps,0,"captured engine move must not push a protected civilian even before its task ran");
blocked.room.name="E51S29";
assert.equal(ctx.trySwap(mover,{},true,true),-7,"protection follows the alert regardless of room name");
blocked.name="unprotected";
assert.equal(ctx.trySwap(mover,{},true,true),0);
assert.equal(swaps,1,"ordinary swapping outside this defense zone is unchanged");
