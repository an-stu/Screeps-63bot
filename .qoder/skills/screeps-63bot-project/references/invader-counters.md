# Invader 形态与防守方案对照

更新时间：2026-11-30。来源按可信度排序：

1. 游戏内 `BOOSTS` / 运行时常量（本文件所有倍率均已用 console 核对）；
2. 官方文档 `docs.screeps.com/invaders.html`（raid 规则、轻/重体型、强化种类）；
3. Screeps 引擎源码 `screeps/engine`（强点/stronghold 的精确 body、population）；
4. 本项目实况扫描（shard2 可见 Invader body）。

NPC Invader 的 `owner.username` 是 `"Invader"`（engine user id `"2"`）。Source Keeper 不算 Invader，不在本表。

## 1. Raid Invader（会进房猎杀玩家爬）

官方规则（invaders.html）：

- 每个持续采矿的房间约每 100,000 采集能量触发一次；普通是单只，**10% 概率**是 2~5 只组成的小队。
- 小队角色：melee / ranged / healer；ranged 会保持距离风筝。
- 分两档：
  - **Light**：中立 / 被 reserve / RCL≤3 的房；
  - **Heavy**：RCL≥4 的房。
- 部分小队成员会带 T1 强化：`UH`、`KO`、`LO`、`ZH`、`GO`。
- Invader 不能跨房移动（docs 明示）。

### 1.1 本项目已实测的 Heavy body

| 代号 | body（按类型计数） | 部件/ hits | 输出（未强化） | 现场 |
| --- | --- | --- | --- | --- |
| R3 | `2 TOUGH + 5 MOVE + 3 RANGED_ATTACK` | 10 / 1000 | 30 ranged（≤3 格） | shard2/E53S22 |
| M1 | `2 TOUGH + 5 MOVE + 1 RANGED_ATTACK + 1 WORK + 1 ATTACK` | 10 / 1000 | 10 ranged + 30 melee（贴身）；WORK 可 dismantle | shard2/E52S29、E53S22 |

两只都未强化。扫描时 shard3 可见范围内没有 Invader，因此目前只确认这两种 Heavy 模板；Light 模板未公开，按“更少部件/更低 hits”处理，必须用现场扫描或 `Memory.rooms.*.outerInvaderSeen.profile` 确认，不能凭图猜数值。

### 1.2 Raid 强化倍率（console `BOOSTS` 核对）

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

判断一个 Invader 是否强化：看 `body[]` 的 `part.boost`；`outerInvaderSeen.profile.boosted` 已落盘。

## 2. Stronghold 防守 body（engine 精确表）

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

Stronghold 按 bunker 等级的 population（`stronghold.js`）：

- bunker2：1 × weakDefender（simple-melee）
- bunker3：2 × fullDefender（simple-melee）
- bunker4：从 `fortifier + 4×boostedDefender + 3×boostedRanger` 随机抽 4 只（coordinated）
- bunker5：fortifier + 从 `7×fullBoostedMelee + 9×fullBoostedRanger` 随机抽 8 只（coordinated）

强点不是外矿 defenser 能处理的量级；没有 T3 强化小队不要碰。

## 3. 针对性防守方案与胜负判断

先记住硬约束：

- hits = 部件数 × 100；RANGED_ATTACK 每部件 10 伤/ tick（≤3 格）；ATTACK 30 伤/ tick（贴身）；
- HEAL 每部件 12/tick 自奶（贴身 heal），ranged heal 4/tick；
- 部件伤害从 body **最前面**往后扣，前部 MOVE 被打光后无法 1 tick/格；
- 满速要求 MOVE 数 ≥ 其他部件数（空 CARRY 不计疲劳；TOUGH 会计）。

### 3.1 单只未强化小 Invader（profile n=1, heal=0, boosted=false, ranged+attack≤2）

已实现（v0.78.437）：**6 ATTACK + 6 MOVE + 1 HEAL = 1030 能量**。

- 13 部件 / 1300 hits；DPS 180；单只 1000 hits 约 6 tick 打完；
- 对手即使有 1A+1RA（40 伤/tick）也只吃 ~240 伤，自奶 12；**能打过**；
- 不需要 50 部件近战模板，更不需要按 RCL 容量放大的 15A/15M。

### 3.2 两只未强化 RA 组合（n=2, heal=0, boosted=false，两只都带 RA）

当前方案（v0.78.438）：**2 RA + 3 HEAL + 5 MOVE = 1300 能量，10 部件**，body 顺序 `HEAL×3 → MOVE×5 → RA×2`。

- 目标默认**最近**的 Invader；同距离按 RA 威胁；有 Invader 就每 tick `heal(self)`；
- 目标 3 格外靠到 3 格；能攻击时选同时拉开所有 Invader 距离的相邻格后撤；
- HEAL 放最前：两只 RA 的 40 伤先打 HEAL 而不是 MOVE；3 HEAL =36 自奶，净 4 伤/tick；
- 先杀 3RA：约 50 tick，承受 200 伤（只消耗 2 个 HEAL，MOVE/RA 完好）；
- 之后只剩 B 的 10 伤，自奶 36，净回血；B 即使追也追不上满速 5 MOVE。
- 理论总伤害约 200~300，1000 hits + 36 自奶，**能稳赢**；代价是 DPS 只有 20，战斗约 100 tick。

对比：旧 **5RA/1H/6M** 实测 `shard2_78476236_2` 阵亡——6 MOVE 在最前，被打光后无法 1 tick/格，B 的 1 ATTACK 贴近，自奶 12 不够。新 body 用“HEAL 前置吸伤 + 高自奶 + MOVE 完整”解决这个问题；仍要求开阔地形能维持 3 格，房间被堵角时需换位/第二只。

### 3.3 近战 + healer 双怪（duo）

现有 `outerInvaderDuoIntel` 只对“可近战拦截 + 有 healer 支撑”的组合返回 duo；body 由 `trySpawnOuterDefenser` 按出兵房容量缩放（RCL4 通常付不起 1,600 的 `MOVE11/ATTACK10/HEAL1`）。RCL4 不推荐硬打；RCL≥5 有足够容量/lab 再评估。

### 3.4 Raid 2~5 只 / 带 healer / 带强化

- 不要用单只 RCL4 defenser 接：healer 会把输出抵消，T1 强化后伤害 ×2、受伤 ×0.7；
- 优先策略：外矿爬撤退，等 TTL；或从有 lab 的高 RCL 房派 **T3 强化小队**（至少 RA/HEAL 成对，按对方 HEAL 和 RA 数量配比）；
- 若必须用无强化 local 防守，先确认对方没有 healer/boost，并至少保证 MOVE 数 ≥ 其他部件，且不要站进多只的 3 格交集。

### 3.5 Stronghold

按 bunker 等级直接对照第 2 节：bunker4/5 的 boosted ranger/melee 不是普通外矿防守能处理的；需要 T3 强化小队 + 集火/风筝，先算 `damage > 对方 heal` 再进场。

## 4. 快速判断流程

1. 读 `Memory.rooms[room].outerInvaderSeen.profile`：`n / ranged / attack / heal / boosted`；有视野时直接扫 body 并核对 `part.boost`。
2. 单只、无 heal、无 boost、`ranged+attack≤2` → 6A/6M/1H。
3. 两只、无 heal、无 boost、都有 RA → 2RA/3H/5M（HEAL 前置；理论稳赢，待线上复验）。
4. 有 healer / boosted / n≥3 → 不派普通 defenser；撤退等 TTL 或调 T3 小队。
5. 任何方案计算：`hits = parts×100`、`dps = 10×RA (+30×A 若贴身)`、`heal = 12×H`，并检查 body 前部被破坏后 MOVE 是否仍 ≥ 非 MOVE；不满足就不能承诺“打过”。


## 5. 来源与待办

来源：

- Raid 规则/轻中重型/强化种类：https://docs.screeps.com/invaders.html
- Stronghold body/population：https://github.com/screeps/engine/blob/master/src/processor/intents/invader-core/stronghold/creeps.js 与同目录 `stronghold.js`
- 强化倍率：游戏内 console `BOOSTS.attack / ranged_attack / heal / tough / work / move`（2026-11-30 已核对）
- 实况 body：shard2 E52S29 / E53S22 的 `FIND_HOSTILE_CREEPS` 扫描（`owner.username=="Invader"`）

待办：

- [ ] 线上复验新 2RA/3H/5M kiter（HEAL 前置、MOVE 在后）是否稳定打过两只未强化 RA。
- [ ] 按 profile 自动选择 body（单小怪已实现；duo/healer/boosted 还要补）。
- [ ] 用引擎规则做离线战斗模拟，把每种形态的 defenser 胜负固化成测试/表格。
- [ ] 更新 Light Invader 的精确 body（当前无公开数组，需要现场扫描）。
