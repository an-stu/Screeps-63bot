const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const A = "attack", R = "ranged_attack", H = "heal", M = "move", C = "carry";
const ctx = {Game:{time:100}};
ctx.global = ctx;
vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../modules/strategy_outerInvaderPlan.js"),"utf8"),ctx);
const plan = (enemies,capacity) => ctx.OuterInvaderPlan.choose(enemies.map((e,i) => {
    const parts = Object.entries(e).flatMap(([type,n]) => Array(n).fill(type));
    while(parts.length<10) parts.unshift("tough");
    return ctx.OuterInvaderPlan.profile({id:"npc"+i,ticksToLive:1000,body:parts.map(type => ({type,hits:100}))});
}),capacity);

// Stand-and-fight envelope: incoming parts are kept at full output until
// their owner drops, even after real attrition would disable some. Attack
// and retal on a melee turn do not credit our own HEAL/automatic hit-back.
function fight(body, enemies, {melee=false, close=false, secondHeal=0} = {}) {
    const max = body.length*100;
    let hp = max, low = hp;
    const units = enemies.map(e => ({...e,hp:1000}));
    for (let turns=1; turns<=400 && hp>0; turns++) {
        const active = type => body.filter((part,i) => part===type && hp>(body.length-1-i)*100).length;
        const heal = melee ? 0 : active(H)*12+secondHeal;
        const damage = melee ? active(A)*30 : active(R)*10;
        const target = units[0];
        const enemyHeal = units.reduce((n,e) => n+(e[H]||0)*12,0);
        const inDamage = units.reduce((n,e) => n+(e[R]||0)*10+((close||melee)?(e[A]||0)*30:0),0)
            +(melee?(target[A]||0)*30:0);
        hp = Math.min(max,hp+heal-inDamage);
        low = Math.min(low,hp);
        target.hp = Math.min(1000,target.hp-damage+enemyHeal);
        if (target.hp<=0) units.shift();
        if (!units.length) return {won:hp>0,turns,low};
    }
    return {won:false,low};
}

test("E53S22 close-contact bound rejects the experimental 1250 solo and accepts the actual table body",() => {
    const enemies = [{[A]:1,[R]:1,work:1},{[R]:3}];
    const old = [...Array(3).fill(C),...Array(3).fill(H),...Array(4).fill(M),R];
    assert.equal(fight(old,enemies,{close:true}).won,false);
    // 用户 2026-12-07：3 对 TOUGH+MOVE = 22 部件/66 spawn tick，2180 能量；
    // 与 CARRY 版孵化时间相同且 105 局/组全胜，故 2179 以下才回退双人组。
    const validated = plan(enemies,2300);
    assert.equal(validated.kind,"ranged");
    assert.equal(ctx.OuterInvaderPlan.cost(validated.bodies[0]),2180);
    assert.ok(ctx.OuterInvaderPlan.plainSpeed(validated.bodies[0]));
    assert.equal(plan(enemies,2180).kind,"ranged","the 3-pair body still fits exactly at 2,180");
    assert.equal(plan(enemies,2179).kind,"pair","below 2,180 falls back to the pair plan");
    assert.equal(fight(validated.bodies[0],enemies,{close:true}).won,true);
});

test("RCL4 double guard is viable with only one shooter, medic adjacent and free of damage",() => {
    const enemies = [{[A]:1,[R]:1,work:1},{[R]:3}];
    const validated = plan(enemies,1300);
    assert.equal(validated.kind,"pair");
    const cover = validated.bodies[1].filter(p=>p===H).length*12;
    const result = fight(validated.bodies[0],enemies,{secondHeal:cover});
    assert.equal(result.won,true);
    assert.ok(result.turns <= validated.rounds);
    assert.equal(result.low,validated.bodies[0].length*100);
});

test("dual melee and melee with maximum documented support survive hit-back without self-healing",() => {
    for (const enemies of [[{[A]:3},{[A]:3}],[{[H]:5},{[A]:3,[R]:1}]]) {
        const validated = plan(enemies,2000);
        assert.equal(validated.kind,"melee");
        const result = fight(validated.bodies[0],enemies,{melee:true});
        assert.equal(result.won,true);
        assert.ok(result.low > validated.bodies[0].length*35);
    }
});

test("an 870-energy minimum melee body keeps all attack through hit-back without self-healing",()=>{
    const enemies=[{[A]:1,[R]:1}];
    const validated=plan(enemies,930);
    assert.ok(validated);
    assert.equal(ctx.OuterInvaderPlan.cost(validated.bodies[0]),870);
    assert.equal(validated.bodies[0].filter(p=>p===M).length,6);
    assert.equal(validated.bodies[0].filter(p=>p===A).length,4);
    assert.equal(validated.bodies[0].filter(p=>p===H).length,1);
    const result=fight(validated.bodies[0],enemies,{melee:true});
    assert.equal(result.won,true);
    assert.ok(result.low>validated.bodies[0].length*35,"still above the retreat threshold");
});
