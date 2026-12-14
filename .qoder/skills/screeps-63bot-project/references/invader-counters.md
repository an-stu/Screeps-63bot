# Invader 形态与防守方案对照

更新时间：2026-12-14（v0.78.673）。来源按可信度排序：

1. 游戏内 `BOOSTS` / 运行时常量（本文件所有倍率均已用 console 核对）；
2. 官方文档 `docs.screeps.com/invaders.html` 及六张官方 body 图（逐像素点数）；
3. Screeps 引擎源码 `screeps/engine`（Stronghold 的精确 body、population）；
4. 本项目线上 API 实况：shard2 `Memory.outerInvaderHistory`、`Memory.rooms.*.outerInvaderIntel`、`/game/room-objects`（2026-11-30/12-01）。

NPC Invader 的 `owner.username` 是 `"Invader"`（engine user id `"2"`）。Source Keeper 不算 Invader，不在本表。

## 0. 先分清 Light / Heavy（本项目的关键）

官方规则：**Light** 出在中立、被 reserve、以及 RCL≤3 的 claimed 房；**Heavy** 只出在 RCL≥4 的 claimed 房。

本项目的「外矿」都是 RCL0 的中立/预留房（现场核对 E48S29、E52S29、E42S29、E53S22：`controller.level=0`，只有 reservation），所以：

- **外矿 raid 只会是 Light，1000 hits，不是 Heavy。**
- 之前本文件把 E52S29/E53S22 的 10 部件 body 写成 Heavy，是分类错误；它们与官方 `smallMelee.png` 一致，实际是 Light。
- 只有把某个房间 claim 到 RCL4 后，它才按主房防守处理 Heavy；那时也不应再按「外矿 defenser」派兵。

线上证据（shard2，最近 9 条 operation history）：

| 观察 | 数量 | 说明 |
| --- | --- | --- |
| `a1 r1 h0 m5 w1`，无 boost，1000 hits | 5 | Light hybrid；E33S28/E33S29/E51S25/E57S29 等 |
| 同 body，`GO+KO+ZH+UH` 全 T1 强化 | 3 | Light boosted hybrid；E42S29/E51S28/E52S29 |
| `a0 r0 h5 m5`，无 boost，1000 hits | 2 | Light healer；E48S29 的 4 只小队 |
| 同 body，`LO` 强化 | 1 | Light LO healer；E48S29 |
| E48S29 4 只小队 | 1 波 | 3 healer（1 LO）+ 1 hybrid，当前策略 hold |
| shard3 | 0 条 | 最近没有外矿 raid 记录 |

## 1. Raid 规则（官方 docs）

- 每个持续采矿的房间约每 **100,000 采集能量**触发一次；普通是单只，**10% 概率**是 2~5 只小队。
- 小队角色：melee / ranged / healer；ranged 会保持 3 格距离风筝。
- 部分成员带 T1 强化：`UH`、`KO`、`LO`、`ZH`、`GO`。
- Invader 不能跨房移动；只会从中立出口出现。若目标房或出口被控制/预留，该出口不会刷 Invader。
- 单只 healer 没有攻击力；真正有威胁的是 melee/hybrid、ranged，以及 2 只以上的小队。

## 2. 精确 body 表

### 2.1 Light（RCL<4 / 中立 / reserved；外矿实际只会遇到这一档）

| 代号 | body（完整顺序，官方图） | 部件 / hits | 未强化输出 | 强化后的常见输出 |
| --- | --- | --- | --- | --- |
| L-HY | 2 TOUGH + 5 MOVE + 1 RANGED_ATTACK + 1 WORK + 1 ATTACK | 10 / 1000 | 30 melee（贴身）+ 10 ranged（≤3） | UH→60 melee；KO→20 ranged；ZH→dismantle×2；GO→受伤×0.7 |
| L-RA | 2 TOUGH + 5 MOVE + 3 RANGED_ATTACK | 10 / 1000 | 30 ranged（≤3） | KO→60 ranged；若同时有 GO，TOUGH 受伤×0.7 |
| L-H | 5 MOVE + 5 HEAL | 10 / 1000 | 60 heal/tick | LO→120 heal/tick |

实况 body 顺序有一处小差异：E52S29 的 boosted hybrid 是
`2 TOUGH + 4 MOVE + RA + WORK + ATTACK + 1 MOVE`（最后一个 MOVE 在 ATTACK 后面）；部件计数和官方图一致，战斗计算按计数/有效血量，不按顺序猜测。

### 2.2 Heavy（仅 RCL≥4 claimed；不是外矿 raid）

官方六张图逐像素点数得到的精确模板：

| 代号 | body | 部件 / hits | 未强化输出 |
| --- | --- | --- | --- |
| H-MELEE | 16 TOUGH + 25 MOVE + 3 RANGED_ATTACK + 4 WORK + 2 ATTACK | 50 / 5000 | 60 melee + 30 ranged；WORK 可 dismantle |
| H-RANGED | 6 TOUGH + 25 MOVE + 18 RANGED_ATTACK + 1 WORK | 50 / 5000 | 180 ranged（≤3） |
| H-HEALER | 25 MOVE + 25 HEAL | 50 / 5000 | 300 heal/tick |

Heavy raid 的强化池仍是 T1（UH/KO/LO/ZH/GO）；T2/T3 属于 Stronghold 防守，不是普通 raid。单只 50 部件 Heavy 不是 RCL4 外矿 defenser 能处理的量级，当前 `OuterInvaderPlan` 用 `hp>1000` 直接拒绝（返回 null，保持撤退）。

## 3. Raid 强化倍率（console `BOOSTS` 核对）

T1（raid 可能出现）：

| 化合物 | 作用 | 倍率 |
| --- | --- | --- |
| UH | attack | ×2 |
| KO | rangedAttack / rangedMassAttack | ×2 |
| LO | heal / rangedHeal | ×2 |
| ZH | dismantle | ×2 |
| GO | 受到伤害 | ×0.7 |

Stronghold 防守会用 T2/T3（不是普通 raid 的常见档，但必须认识）：

| 化合物 | 作用 | 倍率 |
| --- | --- | --- |
| UH2O / XUH2O | attack | ×3 / ×4 |
| KHO2 / XKHO2 | ranged | ×3 / ×4 |
| LHO2 / XLHO2 | heal | ×3 / ×4 |
| ZH2O / XZH2O | dismantle | ×3 / ×4 |
| ZHO2 / XZHO2 | fatigue（MOVE 效率） | ×3 / ×4 |
| GHO2 / XGHO2 | 受到伤害 | ×0.5 / ×0.3 |

判断是否强化：看 `body[]` 的 `part.boost`；`outerInvaderSeen.profile.boosted` 与 `outerInvaderIntel.units[].boostProvenance` 已落盘。

## 4. 单只目标的反制表（当前代码行为）

原则（用户 2026-12-01 定稿）：

- **hybrid / 带 ATTACK 的目标 → 近战进战**（它自己会贴上来，melee 能稳定输出）；
- **纯 RA（ATTACK=0）→ 远程 kiter**，不能派近战（会被一直风筝）；
- kiter **最多 2 个 HEAL**、MOVE ≥ 目标、体型取满足胜算的最小值；
- 算不出稳定胜算就返回 `null`，保持撤退，不送兵。

| 目标 profile | 方案 | 部件 / 成本 | 战斗估算 |
| --- | --- | --- | --- |
| L-HY 未强化 `a1 r1 h0` | melee `6A + 1H + 7M` | 14 / 1030 | 180 dps；6 tick 打完；承伤 ~168，HP 1400 |
| L-HY 强化 `GO+KO+ZH+UH` | melee `10A + 1H + 6M` | 17 / 1350 | GO 减伤后 ~210 dps；4~5 tick；HP 1700 |
| L-RA 未强化 `3RA`，完整 1000 血 | ranged `3RA + 2H + 5M` | 10 / 1200 | 30 dps vs 30 dps；34 tick；净承伤 204，HP 1000 |
| L-RA 未强化，残血 1~2 RA | ranged 动态搜索（最小可到 `2RA+1H+5M`，8 / 800） | 8~10 / 800~1000 | 按剩余 RA/血量重新算，不会套用满血体型 |
| L-RA `KO`（无 GO） | ranged `7RA + 2H + 7M` | 16 / 1900 | 70 dps vs 60 dps；15 tick；HP 1600 |
| L-RA `KO+GO` | ranged `7RA + 2H + 8M` | 17 / 1950 | 有效 1086 血；70 dps；16 tick；HP 1700 |
| L-H 单只 healer / LO | 9RA+9M / 15RA+15M | 18/1,800E；30/3,000E | 单独等到期也安全；想提前解锁时，无强化远程输出比治疗高 30/t。满能量仍付不起就等 TTL。 |

说明：

- 纯 RA 的 `oipRangedCandidate` 用目标实际 `ranged / heal / hp`、TOUGH 减伤、`MOVE ≥ max(5, 目标 MOVE)` 搜索；`HEAL` 上限 2。找不到满足 `HP > 2×预计承伤 + 500` 的体型就 hold。
- 近战方案仍用 `oipBoostedSingleCandidate` 的 10A 起步搜索；用户已定稿 10A 足以打 1000 血。
- `plan.rounds` 是偏保守的预计 tick 数，实际战斗还会按 `stalled` 和血量比例提前撤退。

## 5. 多只 / 小队

- v0.78.557 开放已验证的双普通 Light hybrid：`14A+1H+15M`（2,120E）；两只纯远程 Light：普通 `4RA+6H+10M`（2,600E），T1 KO/GO 用 `11RA+10H+29M`（5,600E）。只送单体，无己方强化；容量不够不能退回一半队伍。
- 当前仍不派未验证的双混编或 3~5 只小队。可见只剩单只可以重新选型；缓存方案不能绕过闸门。`OuterInvaderPlan.choose` 中的其他双怪分析型候选仅供模拟，不接入真实出兵。
- 线上 E48S29 的 4 只小队（3 healer + hybrid）当前正确 hold；不要用一只小 defenser 接小队。
- 若必须清小队：优先外矿爬撤退等 TTL；或从有 lab 的高 RCL 房派 T3 强化小队。不要让普通 defenser 进入多只 3 格交集。
- 2026-12-14（v0.78.673）E52S29 现场：`GO/KO/UH/ZH` 强化 hybrid + `GO/KO` 强化 3RA ranger 两只都带 T1 强化；已验证白名单现已同时放行「单强化」与「一纯 ranger + 一带近战 hybrid 双强化」，RCL8 容量下 planner 给 `13RA/2H/15M`（3,200E，16 回合），双 hybrid 与 T3 仍拒绝。
- 2026-12-14 E59S26 复盘：kiter 从边格入房后原地站桩输出，被同速 hybrid 逼到边界死角后满血触发 `no-safe-kite` 并终结 operation；同时敌人被打掉部件/强化后 `testedGroupPlan` 会用受损画像重验而误判 `group-hold`。现改为：入房前按最后目击坐标/无视野兜底选择远离敌人的边界入口；贴边先收拢到内圈；melee 接近 3 格即主动风筝（评分含远离近战、保持目标 3 格、边距与沼泽）；被贴身时按当前部件与最坏 DPS 估算可站桩则继续打；受损敌人按初始 `rated` 判定覆盖。

## 6. Stronghold 防守 body（engine 精确表）

`screeps/engine/src/processor/intents/invader-core/stronghold/creeps.js`：

| 代号 | body | 强化 |
| --- | --- | --- |
| fortifier | 15 WORK + 15 CARRY + 15 MOVE | WORK 全部 `XLH2O` |
| weakDefender | 15 ATTACK + 15 MOVE | 无 |
| fullDefender | 25 ATTACK + 25 MOVE | 无 |
| boostedDefender | 25 ATTACK + 25 MOVE | ATTACK 全部 `UH2O` |
| boostedRanger | 25 RANGED_ATTACK + 25 MOVE | RA 全部 `KHO2` |
| fullBoostedMelee | 44 ATTACK + 6 MOVE | ATTACK `XUH2O`，MOVE `XZHO2` |
| fullBoostedRanger | 44 RANGED_ATTACK + 6 MOVE | RA `XKHO2`，MOVE `XZHO2` |

Stronghold 按 bunker 等级的 population：

- bunker2：1 × weakDefender（simple-melee）
- bunker3：2 × fullDefender（simple-melee）
- bunker4：从 `fortifier + 4×boostedDefender + 3×boostedRanger` 随机抽 4 只（coordinated）
- bunker5：fortifier + 从 `7×fullBoostedMelee + 9×fullBoostedRanger` 随机抽 8 只（coordinated）

强点不是外矿 defenser 能处理的量级；没有 T3 强化小队不要碰。

## 7. 快速判断流程

1. 读 `Memory.rooms[room].outerInvaderIntel.units[]`（或 `outerInvaderSeen.profile`）：`n / a / r / h / m / hp / boosts`。
2. 确认目标房 controller：`level=0` + reservation ⇒ Light；RCL≥4 claimed ⇒ Heavy，按主房防守处理。
3. 单只：
   - `a>0` ⇒ melee 方案（hybrid 也进战）；
   - `a=0, r>0` ⇒ ranged kiter（HEAL≤2，MOVE≥5）；
   - `a=0, r=0, h>0` ⇒ 只按已经验证的普通/LO 单奶妈选择无强化纯远程。
4. 2 只纯远程 Light 或两只普通 Light hybrid：只派可负担的已验证单体；其余 hold。
5. 3 只以上、混编双怪、Heavy 或不明画像：外矿守卫不盲派；Stronghold 拆核心和主房 Heavy 走各自策略。
6. 所有活 NPC （包括奶妈）的撤退期限以最后目击的最大剩余 TTL 为准；空帧不早清，确认防守击杀或者到期才放行。
7. 任何方案都算：`hits = parts×100`、`dps = 10×RA (+30×A 若贴身)`、`heal = 12×H`，并检查 body 前部被破坏后 MOVE 是否仍足够；不满足就不能承诺“打过”。

## 8. 来源与待办

来源：

- Raid 规则/轻中重型/强化种类：https://docs.screeps.com/invaders.html
- 官方 body 图：`https://docs.screeps.com/img/{small,big}{Melee,Ranged,Healer}.png`（2026-12-01 逐像素点数）
- Stronghold body/population：https://github.com/screeps/engine/blob/master/src/processor/intents/invader-core/stronghold/creeps.js 与同目录 `stronghold.js`
- 强化倍率：游戏内 console `BOOSTS.attack / ranged_attack / heal / tough / work / move`（2026-11-30 已核对）
- 实况 body：shard2 `E48S29/E52S29/E42S29/E53S22` 的 room-objects 与 `outerInvaderHistory`（2026-11-30/12-01）

待办：

- [ ] 线上复验 13RA/2H/15M kiter 对双强化 hybrid+ranger 的实战（v0.78.673 本地精确地形引擎模拟已过，线上待部署后观察 E52S29/E59S26）。
- [x] 两只纯 RA / KO+GO、Light 三模板和单只 kiter 的离线引擎对照：`sim/audit/invader-threat-matrix.mjs`。
