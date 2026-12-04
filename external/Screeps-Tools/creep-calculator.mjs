// Screeps-Tools lib/creep-calculator.ts, stripped to JavaScript without behavior changes.
// Upstream: 14e80aabd4bc3831bfcc2dbd0ddcd901e0c93c92; MIT, Copyright (c) 2026 Kaoruko.
export const BODY_PART_COSTS = {
    tough: 10,
    move: 50,
    work: 100,
    carry: 50,
    attack: 80,
    ranged_attack: 150,
    heal: 250,
    claim: 600
};
export const BODY_PART_HP = {
    tough: 100,
    move: 100,
    work: 100,
    carry: 100,
    attack: 100,
    ranged_attack: 100,
    heal: 100,
    claim: 100
};
export const BOOSTS = {
    work: {
        UO: {
            harvest: 3
        },
        UHO2: {
            harvest: 5
        },
        XUHO2: {
            harvest: 7
        },
        LH: {
            build: 1.5,
            repair: 1.5
        },
        LH2O: {
            build: 1.8,
            repair: 1.8
        },
        XLH2O: {
            build: 2,
            repair: 2
        },
        ZH: {
            dismantle: 2
        },
        ZH2O: {
            dismantle: 3
        },
        XZH2O: {
            dismantle: 4
        },
        GH: {
            upgradeController: 1.5
        },
        GH2O: {
            upgradeController: 1.8
        },
        XGH2O: {
            upgradeController: 2
        }
    },
    attack: {
        UH: {
            attack: 2
        },
        UH2O: {
            attack: 3
        },
        XUH2O: {
            attack: 4
        }
    },
    ranged_attack: {
        KO: {
            rangedAttack: 2,
            rangedMassAttack: 2
        },
        KHO2: {
            rangedAttack: 3,
            rangedMassAttack: 3
        },
        XKHO2: {
            rangedAttack: 4,
            rangedMassAttack: 4
        }
    },
    heal: {
        LO: {
            heal: 2,
            rangedHeal: 2
        },
        LHO2: {
            heal: 3,
            rangedHeal: 3
        },
        XLHO2: {
            heal: 4,
            rangedHeal: 4
        }
    },
    carry: {
        KH: {
            capacity: 2
        },
        KH2O: {
            capacity: 3
        },
        XKH2O: {
            capacity: 4
        }
    },
    move: {
        ZO: {
            fatigue: 2
        },
        ZHO2: {
            fatigue: 3
        },
        XZHO2: {
            fatigue: 4
        }
    },
    tough: {
        GO: {
            damage: 0.7
        },
        GHO2: {
            damage: 0.5
        },
        XGHO2: {
            damage: 0.3
        }
    },
    claim: {}
};
export const BOOSTS_FOR_PART = {
    tough: [
        'GO',
        'GHO2',
        'XGHO2'
    ],
    move: [
        'ZO',
        'ZHO2',
        'XZHO2'
    ],
    work: [
        'UO',
        'UHO2',
        'XUHO2',
        'LH',
        'LH2O',
        'XLH2O',
        'ZH',
        'ZH2O',
        'XZH2O',
        'GH',
        'GH2O',
        'XGH2O'
    ],
    carry: [
        'KH',
        'KH2O',
        'XKH2O'
    ],
    attack: [
        'UH',
        'UH2O',
        'XUH2O'
    ],
    ranged_attack: [
        'KO',
        'KHO2',
        'XKHO2'
    ],
    heal: [
        'LO',
        'LHO2',
        'XLHO2'
    ],
    claim: []
};
export const BOOST_DESCRIPTIONS = {
    UH: '攻击×2',
    UH2O: '攻击×3',
    XUH2O: '攻击×4',
    UO: '采集×3',
    UHO2: '采集×5',
    XUHO2: '采集×7',
    KH: '容量×2',
    KH2O: '容量×3',
    XKH2O: '容量×4',
    KO: '远攻×2',
    KHO2: '远攻×3',
    XKHO2: '远攻×4',
    LH: '修建×1.5',
    LH2O: '修建×1.8',
    XLH2O: '修建×2',
    LO: '治疗×2',
    LHO2: '治疗×3',
    XLHO2: '治疗×4',
    ZH: '拆解×2',
    ZH2O: '拆解×3',
    XZH2O: '拆解×4',
    ZO: '移动×2',
    ZHO2: '移动×3',
    XZHO2: '移动×4',
    GH: '升级×1.5',
    GH2O: '升级×1.8',
    XGH2O: '升级×2',
    GO: '减伤30%',
    GHO2: '减伤50%',
    XGHO2: '减伤70%'
};
export const CONTROLLER_LEVELS = {
    1: 300,
    2: 550,
    3: 800,
    4: 1300,
    5: 1800,
    6: 2300,
    7: 5600,
    8: 12900
};
export function calculateCreepStats(parts, tickDuration = 1) {
    let totalCost = 0;
    let totalParts = 0;
    let hp = 0;
    let capacity = 0;
    let attack = 0;
    let rangedAttack = 0;
    let heal = 0;
    let rangedHeal = 0;
    let work = 0;
    let claim = 0;
    let fatigue = 0;
    let harvest = 0;
    let repair = 0;
    let dismantle = 0;
    let build = 0;
    let upgradeController = 0;
    let toughHp = 0;
    let damageReduction = 1;
    parts.forEach((part)=>{
        const cost = BODY_PART_COSTS[part.type];
        const count = part.count;
        const boostEffect = part.boost ? BOOSTS[part.type]?.[part.boost] || {} : {};
        totalCost += cost * count;
        totalParts += count;
        hp += BODY_PART_HP[part.type] * count;
        switch(part.type){
            case 'carry':
                capacity += 50 * count * (boostEffect.capacity || 1);
                break;
            case 'attack':
                attack += 30 * count * (boostEffect.attack || 1);
                break;
            case 'ranged_attack':
                rangedAttack += 10 * count * (boostEffect.rangedAttack || 1);
                break;
            case 'heal':
                heal += 12 * count * (boostEffect.heal || 1);
                rangedHeal += 4 * count * (boostEffect.rangedHeal || 1);
                break;
            case 'work':
                work += count;
                harvest += 2 * count * (boostEffect.harvest || 1);
                repair += 100 * count * (boostEffect.repair || 1);
                dismantle += 50 * count * (boostEffect.dismantle || 1);
                build += 5 * count * (boostEffect.build || 1);
                upgradeController += 1 * count * (boostEffect.upgradeController || 1);
                break;
            case 'claim':
                claim += count;
                break;
            case 'move':
                fatigue += 2 * count * (boostEffect.fatigue || 1);
                break;
            case 'tough':
                toughHp += 100 * count;
                if (boostEffect.damage) {
                    damageReduction = boostEffect.damage;
                }
                break;
        }
    });
    const otherHp = hp - toughHp;
    const effectiveHp = toughHp > 0 ? Math.floor(toughHp / damageReduction) + otherHp : hp;
    return {
        totalCost,
        totalParts,
        hp,
        effectiveHp,
        damageReduction,
        capacity,
        attack,
        rangedAttack,
        heal,
        rangedHeal,
        work,
        claim,
        fatigue,
        harvest,
        repair,
        dismantle,
        build,
        upgradeController
    };
}
export function calculateTimeStats(baseStats, tickDuration) {
    const ticksPerHour = 3600 / tickDuration;
    const ticksPerDay = 86400 / tickDuration;
    const multiplyStats = (stats, multiplier)=>({
            totalCost: stats.totalCost * multiplier,
            totalParts: stats.totalParts * multiplier,
            hp: stats.hp * multiplier,
            effectiveHp: stats.effectiveHp * multiplier,
            damageReduction: stats.damageReduction,
            capacity: stats.capacity * multiplier,
            attack: stats.attack * multiplier,
            rangedAttack: stats.rangedAttack * multiplier,
            heal: stats.heal * multiplier,
            rangedHeal: stats.rangedHeal * multiplier,
            work: stats.work * multiplier,
            claim: stats.claim * multiplier,
            fatigue: stats.fatigue * multiplier,
            harvest: stats.harvest * multiplier,
            repair: stats.repair * multiplier,
            dismantle: stats.dismantle * multiplier,
            build: stats.build * multiplier,
            upgradeController: stats.upgradeController * multiplier
        });
    const workCount = baseStats.work || 1;
    const perWorkStats = {
        ...baseStats,
        harvest: baseStats.harvest / workCount,
        repair: baseStats.repair / workCount,
        dismantle: baseStats.dismantle / workCount,
        build: baseStats.build / workCount,
        upgradeController: baseStats.upgradeController / workCount
    };
    return {
        perTick: baseStats,
        perUnit: perWorkStats,
        perHour: multiplyStats(baseStats, ticksPerHour),
        perDay: multiplyStats(baseStats, ticksPerDay)
    };
}
export function getRemainingEnergy(totalCost, controllerLevel) {
    const maxEnergy = CONTROLLER_LEVELS[controllerLevel] || 300;
    return maxEnergy - totalCost;
}
export function generateBodyProfile(parts) {
    const profile = {};
    parts.forEach((part)=>{
        if (part.count > 0) {
            profile[part.type] = (profile[part.type] || 0) + part.count;
        }
    });
    return JSON.stringify(profile);
}
export function parseBodyProfile(profile) {
    try {
        const parsed = JSON.parse(profile);
        return Object.entries(parsed).map(([type, count])=>({
                type: type,
                count: count,
                boost: ''
            }));
    } catch  {
        return [];
    }
}
