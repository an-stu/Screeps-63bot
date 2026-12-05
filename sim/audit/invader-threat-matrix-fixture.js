// Audit-only observations and candidate seams appended to the existing
// invader-wave-long fixture. Production modules remain otherwise unchanged.

const matrixCase = () => Memory.invaderThreatCase || {};
function matrixEmit(event, data = {}) {
    console.log("[invaderMatrix]" + JSON.stringify({event, tick: Game.time, ...data}));
}

// Parent-requested solo-healer candidates. The production dispatcher currently
// does not classify heal-only Invaders as threats; a separate temporary module
// variant opts them into the real OuterInvaderDefense.run path for these rows.
const matrixBaseChoose = OuterInvaderPlan.choose;
OuterInvaderPlan.choose = function (units, capacity) {
    const spec = matrixCase();
    const profileOf = unit => Array.isArray(unit?.body) ? OuterInvaderPlan.profile(unit) : unit;
    if (units?.length === 2 && spec.mode === "double-hybrid-14a") {
        const profiles = units.map(profileOf);
        const exactPair = profiles.every(profile => profile && profile.hp <= 1000
            && profile.a === 1 && profile.r === 1 && profile.h === 0 && profile.boosts.length === 0);
        const body = [...Array(14).fill("attack"), "heal", ...Array(15).fill("move")];
        if (exactPair && OuterInvaderPlan.cost(body) <= capacity) {
            return {key:"audit-2-light-hybrid-14A-1H-15M", kind:"melee", bodies:[body],
                rounds:profiles.reduce((ticks, profile) => ticks + Math.ceil(profile.hp / 420), 0),
                allowContact:true};
        }
    }
    if (units?.length === 1 && spec.mode === "solo-healer-9ra") {
        const target = profileOf(units[0]);
        const body = [...Array(9).fill("ranged_attack"), ...Array(9).fill("move")];
        if (target?.h > 0 && !target.a && !target.r && target.heal < 90
            && OuterInvaderPlan.cost(body) <= capacity) {
            return {key:"audit-solo-healer-9RA-9M", kind:"ranged", bodies:[body],
                rounds:Math.ceil(target.hp / Math.max(1,90-target.heal)), allowContact:false};
        }
    }
    if (units?.length === 1 && spec.mode === "solo-lo-healer-15ra") {
        const target = profileOf(units[0]);
        const body = [...Array(15).fill("ranged_attack"), ...Array(15).fill("move")];
        if (target?.h > 0 && !target.a && !target.r && target.heal >= 120
            && OuterInvaderPlan.cost(body) <= capacity) {
            return {key:"audit-solo-lo-healer-15RA-15M", kind:"ranged", bodies:[body],
                rounds:Math.ceil(target.hp / Math.max(1,150-target.heal)), allowContact:false};
        }
    }
    return matrixBaseChoose.call(OuterInvaderPlan, units, capacity);
};

const matrixBaseTrySpawn = StationHive.trySpawn;
StationHive.trySpawn = function (home, homeName, body, role, tasks) {
    matrixEmit("defenderBody", {
        bodyParts:body.length,
        bodyCost:OuterInvaderPlan.cost(body),
        boostedParts:body.filter(part => typeof part !== "string").length,
        counts:body.reduce((counts, part) => {
            const type = typeof part === "string" ? part : part.type;
            counts[type] = (counts[type] || 0) + 1;
            return counts;
        }, {}),
        role,
    });
    return matrixBaseTrySpawn.call(this, home, homeName, body, role, tasks);
};

// The old fixture supplies simple Invader movement/attack. Add actual engine
// HEAL / RANGED_HEAL intents for seeded healers and their nearby damaged allies.
const matrixOriginalHeal = Creep.prototype.heal;
Creep.prototype.heal = function (target) {
    const seededEnemy = this.name?.startsWith("audit-seeded-");
    const wasMine = this.my;
    if (seededEnemy) this.my = true; // bypass only the shim's player-action owner check
    let result;
    try { result = matrixOriginalHeal.call(this, target); }
    finally { if (seededEnemy) this.my = wasMine; }
    if (this.name?.startsWith("audit-seeded-") && result === OK) {
        matrixEmit("enemyHealIntent", {creep:this.name, target:target?.name || target?.id || null, kind:"heal"});
    }
    return result;
};
const matrixOriginalRangedHeal = Creep.prototype.rangedHeal;
Creep.prototype.rangedHeal = function (target) {
    const seededEnemy = this.name?.startsWith("audit-seeded-");
    const wasMine = this.my;
    if (seededEnemy) this.my = true; // bypass only the shim's player-action owner check
    let result;
    try { result = matrixOriginalRangedHeal.call(this, target); }
    finally { if (seededEnemy) this.my = wasMine; }
    if (this.name?.startsWith("audit-seeded-") && result === OK) {
        matrixEmit("enemyHealIntent", {creep:this.name, target:target?.name || target?.id || null, kind:"rangedHeal"});
    }
    return result;
};

function matrixSeededHealers(room) {
    const hostiles = room.find(FIND_HOSTILE_CREEPS).filter(creep =>
        creep.name.startsWith("audit-seeded-") && creep.getActiveBodyparts(HEAL) > 0);
    for (const healer of hostiles) {
        const allies = room.find(FIND_HOSTILE_CREEPS).filter(creep =>
            creep !== healer && creep.name.startsWith("audit-seeded-") && creep.hits < creep.hitsMax)
            .sort((a, b) => (a.hits / a.hitsMax) - (b.hits / b.hitsMax));
        const target = allies[0] || (healer.hits < healer.hitsMax ? healer : null);
        if (!target) continue;
        const distance = matrixRange(healer.pos, target.pos);
        if (distance <= 1) healer.heal(target);
        else if (distance <= 3) healer.rangedHeal(target);
        else healer.moveTo(target, {range: 1, maxRooms: 1, reusePath: 5});
    }
}

function matrixRange(a, b) {
    return Math.max(Math.abs(a.x-b.x), Math.abs(a.y-b.y));
}

let matrixPreviousSignature = "";
const matrixOriginalLoop = module.exports.loop;
module.exports.loop = function () {
    const room = Game.rooms["W1N1"];
    if (room) matrixSeededHealers(room);
    matrixOriginalLoop();
    if (!room) return;

    const hostiles = room.find(FIND_HOSTILE_CREEPS).filter(creep => creep.owner?.username === "Invader");
    const hostileProfiles = hostiles.map(creep => {
        const profile = OuterInvaderPlan.profile(creep);
        return profile ? {
            name:creep.name, hp:Math.floor(profile.hp/100)*100, a:profile.a, r:profile.r, h:profile.h,
            attack:profile.attack, ranged:profile.ranged, heal:profile.heal, boosts:profile.boosts,
            until:profile.until,
        } : {name:creep.name, unknown:true};
    });
    const op = Memory.rooms?.["W1N1"]?.outerInvaderOperation;
    const row = op && (Memory.outerInvaderHistory || []).find(item => item.id === op.id);
    const defenders = Object.values(Game.creeps).filter(creep => creep.name.startsWith("audit-defender-"))
        .map(creep => ({name:creep.name, spawning:!!creep.spawning, hits:Math.floor(creep.hits/100)*100,
            bodyParts:creep.body.length, boostedParts:creep.body.filter(part => !!part.boost).length,
            pos:[creep.pos.x,creep.pos.y]}));
    const state = {
        case:matrixCase().id,
        mode:matrixCase().mode,
        hostileProfiles,
        operation:op ? {id:op.id, result:op.result || null, plan:op.choice?.plan?.key || null,
            bodyParts:op.choice?.plan?.bodies?.[0]?.length || 0, sent:op.names?.length || 0,
            historyPlan:row?.plan || null, until:op.until} : null,
        defenders,
        energyAvailable:room.energyAvailable,
        energyCapacityAvailable:room.energyCapacityAvailable,
    };
    const signature = JSON.stringify(state);
    if (signature !== matrixPreviousSignature) {
        matrixPreviousSignature = signature;
        matrixEmit("state", state);
    }
};
