# 外矿 Invader 防守体型 × TOUGH 填充对比（2026-12-07）

用户要求：其他体型也加 TOUGH 对做对比，考虑战斗速度和孵化时间，选最好的一批结果；
每组至少 100 次模拟。

## 方法

- 引擎：Screeps-Simulation 0.1.0（真实移动/疲劳/伤害/治疗/强化/部件损毁）。
- 夹具：`sim/audit/body-tough-fixture.js`
  - 防守方 AI 与 `OuterInvaderDefense.fightSingle` 一致：近战贴身后只攻击
    （ATTACK 与 HEAL 互斥），不贴身时自愈+接近；远程自愈与 RA 独立，
    近战威胁 ≤2 格时后撤保持 3 格。
  - 敌方 AI：官方 Invader 式“朝目标直走一步”（非 A*），避免双方寻路绕圈；
    治疗者先奶最残的友军。
  - 强化按官方 BOOSTS 结算；敌方模板为现场观测的 Light hybrid / ranger /
    healer / LO 奶，以及 T1（GO/KO/ZH/UH）强化版本。
- 每个候选：3 种地形（平原 / 全沼泽 / 横向沼泽带）× 35 个随机初始站位
  （包围圆环 6–10 格）= **105 局**；总计 40 个体型 ×105 = **4,200 场**。
- 每局记录：胜率、清场 tick、最低血量百分比。孵化时间按官方
  3 tick/部件另算；`p95 total = 孵化 tick + 清场 p95`。
- 复现：`node sim/audit/body-tough-matrix.mjs`（结果 JSON 不入库）。

## 总表（105 局/组）

| family | candidate | role | E | parts | spawn | win | clear p50 | clear p95 | p95 total | lowest min% | mean% |
|---|---|---|---|---|---|---|---|---|---|---|---|
| single-melee | single-melee-base | production | 950 | 12 | 36 | 105/105 | 8 | 20 | 56 | 76.7 | 76.92 |
| single-melee | single-melee-T2 | tough | 1070 | 16 | 48 | 105/105 | 8 | 20 | 68 | 82.5 | 82.68 |
| single-melee | single-melee-T5 | tough | 1250 | 22 | 66 | 105/105 | 9 | 20 | 86 | 87.3 | 87.42 |
| two-melee | two-melee-base | production | 1860 | 26 | 78 | 105/105 | 13 | 43 | 121 | 72.3 | 76.66 |
| two-melee | two-melee-T4 | tough | 2100 | 34 | 102 | 105/105 | 12 | 38 | 140 | 79.2 | 81.37 |
| two-melee | two-melee-T7 | tough | 2280 | 40 | 120 | 105/105 | 12 | 38 | 158 | 82 | 84.19 |
| melee-plus-healer | melee-healer-base | production | 1600 | 22 | 66 | 105/105 | 19 | 58 | 124 | 91.5 | 93.24 |
| melee-plus-healer | melee-healer-T5 | tough | 1900 | 32 | 96 | 105/105 | 15 | 51 | 147 | 94.4 | 95.38 |
| melee-plus-healer | melee-healer-T8 | tough | 2080 | 38 | 114 | 105/105 | 15 | 51 | 165 | 95.3 | 96.14 |
| melee-plus-healer | melee-healer-T11 | tough | 2260 | 44 | 132 | 105/105 | 17 | 56 | 188 | 96 | 96.65 |
| boosted-melee-plus-healer | boost-melee-healer-base | production | 1600 | 22 | 66 | 105/105 | 21 | 63 | 129 | 80.9 | 85.73 |
| boosted-melee-plus-healer | boost-melee-healer-T5 | tough | 1900 | 32 | 96 | 105/105 | 17 | 57 | 153 | 85.3 | 90.12 |
| boosted-melee-plus-healer | boost-melee-healer-T8 | tough | 2080 | 38 | 114 | 105/105 | 16 | 52 | 166 | 88.1 | 91.68 |
| boosted-melee-plus-healer | boost-melee-healer-T11 | tough | 2260 | 44 | 132 | 105/105 | 17 | 52 | 184 | 91.2 | 92.89 |
| ranged-plus-hybrid | ranged-hybrid-carry | old-carry | 2300 | 22 | 66 | 105/105 | 52 | 62 | 128 | 82.5 | 93.79 |
| ranged-plus-hybrid | ranged-hybrid-carry-order | old-carry-order（填充件放尾） | 2300 | 22 | 66 | 76/105 | 56 | 66 | 132 | 1.4 | 70.23 |
| ranged-plus-hybrid | **ranged-hybrid-T3** | **采用（3 对 T+M）** | **2180** | **22** | **66** | **105/105** | **52** | **62** | **128** | **82.7** | **94.14** |
| ranged-plus-hybrid | ranged-hybrid-T5 | 原 5 对方案 | 2300 | 26 | 78 | 105/105 | 52 | 61 | 139 | 85.7 | 95.2 |
| ranged-plus-healer | ranged-healer-base | production | 2500 | 22 | 66 | 105/105 | 53 | 72 | 138 | 98.6 | 98.6 |
| ranged-plus-healer | ranged-healer-T4 | tough | 2740 | 30 | 90 | 105/105 | 53 | 68 | 158 | 99 | 99 |
| ranged-plus-healer | ranged-healer-T8 | tough | 2980 | 38 | 114 | 105/105 | 53 | 73 | 187 | 99.2 | 99.2 |
| ranged-plus-healer | ranged-healer-T12 | tough | 3220 | 46 | 138 | 105/105 | 54 | 63 | 201 | 99.3 | 99.3 |
| two-ranged | two-ranged-base | production | 2600 | 20 | 60 | 105/105 | 53 | 61 | 121 | 97 | 97.38 |
| two-ranged | two-ranged-T5H5 | tough | 2600 | 28 | 84 | 105/105 | 52 | 62 | 146 | 97.9 | 98.45 |
| two-ranged | two-ranged-T9H4 | tough | 2540 | 34 | 102 | 105/105 | 52 | 62 | 164 | 92.4 | 95.84 |
| boosted-hybrid-pair-kiter | boost-pair-kiter-base | production | 3200 | 30 | 90 | 105/105 | 20 | 35 | 125 | 83.9 | 95.67 |
| boosted-hybrid-pair-kiter | boost-pair-kiter-T5 | tough | 3500 | 40 | 120 | 105/105 | 20 | 35 | 155 | 87 | 96.56 |
| boosted-hybrid-pair-kiter | boost-pair-kiter-T10 | tough | 3800 | 50 | 150 | 105/105 | 20 | 36 | 186 | 91.7 | 97.18 |
| single-boosted-counter | boost-single-base | production | 1600 | 22 | 66 | 105/105 | 6 | 18 | 84 | 84.5 | 85.83 |
| single-boosted-counter | boost-single-T5 | tough | 1900 | 32 | 96 | 105/105 | 6 | 18 | 114 | 89.6 | 90.23 |
| single-boosted-counter | boost-single-T8 | tough | 2080 | 38 | 114 | 105/105 | 6 | 18 | 132 | 91.3 | 91.81 |
| single-boosted-counter | boost-single-T11 | tough | 2260 | 44 | 132 | 105/105 | 6 | 18 | 150 | 92.1 | 92.93 |
| two-boosted-ranged-large | boost-large-base | production | 5600 | 50 | 150 | 105/105 | 23 | 38 | 188 | 97.6 | 98.55 |
| two-boosted-ranged-large | boost-large-T5H9 | tough | 5200 | 50 | 150 | 105/105 | 23 | 41 | 191 | 96.4 | 98.32 |

（表中省略了 order-only 对照行：单近战/双近战/melee+healer 的 ATTACK 前置
清场快 0–7 tick，但保守对拼边界不通过或血量略低，故生产保持 MOVE 前置；
其数据可在结果 JSON 中查看。）

## 结论

1. **加 TOUGH 对不会加快清场**：每对 +2 部件 = **+6 tick 孵化**，所有家族的
   clear p95 基本不变（±3 tick 内）。TOUGH 换来的是血量余量：例如
   melee-plus-healer 最低剩余 91.5% → 94.4%（T5）→ 96.0%（T11），
   但 p95 总时间 124 → 147 → 188 tick。
2. **现有体型几乎都是“总时间最优”**：single-melee、two-melee、
   melee-plus-healer、boosted-melee-plus-healer、ranged-plus-healer、
   two-ranged、boosted-hybrid-pair-kiter、single-boosted-counter、
   two-boosted-ranged-large 均直接采用生产体型；只有需要更高翻车余量时
   才考虑 T5/T8（见上表）。
3. **ranged-plus-hybrid 的最优批次是 3 对 TOUGH**：
   - 3T+4RA+11M+4H：2180 能量、22 部件、66 孵化 tick、105/105、
     最低剩余 82.7%、p95 总时间 128；
   - 原 5 对：2300 能量、26 部件、78 孵化 tick、最低剩余 85.7%、
     p95 总时间 139 —— 多 12 tick 孵化只换来 3 个百分点最低血量，清场不变；
   - CARRY 版同为 22 部件/66 tick，但**填充件放尾部**时仅 76/105：
     头部先被打掉的是 RA/MOVE/HEAL，填充血在后面永远来不及吸收。
4. **TOUGH/填充件必须放最前**（HEAL 最后）：这条与之前的 kiter 结论一致，
   本次额外用 76/105 vs 105/105 的对照证实。

## 采用

- `ranged-plus-hybrid` 生产体型：`5TOUGH+4RA+13MOVE+4HEAL` →
  **`3TOUGH+4RA+11MOVE+4HEAL`**（2300→2180 能量，26→22 部件，
  孵化 78→66 tick，105 局全胜）。
- 其余计划体型保持不变；不为它们添加 TOUGH 对（只增加孵化时间）。
