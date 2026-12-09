# Simulation results (first pass)

Engine: Screeps-Simulation 0.1.0, flat terrain, 260–300 ticks, deterministic
scenarios. These are engine-level parameter checks, not full-bot replays.

## Combat plan (E58S29: pure 3RA + T1 hybrid)

| Source room capacity | Plan | Body | Cost | Rounds |
| --- | --- | --- | ---: | ---: |
| 1,300 | hold | null | — | — |
| 1,800 | boosted-hybrid-pair-kiter | 4H/6M/2RA | 1,600 | 100 |
| 2,300 | boosted-hybrid-pair-kiter | 4H/6M/2RA | 1,600 | 100 |
| 3,100 | boosted-hybrid-pair-kiter | 4H/6M/2RA | 1,600 | 100 |
| 5,600 | boosted-hybrid-pair-kiter | 4H/6M/2RA | 1,600 | 100 |

The live E58S29 fight matched the model: clear-after-contact, defender at
1,200/1,200, enemies reduced to movement-only leftovers. Keep the plan.

## Carrier throughput on ROADS (terminal → storage)

Single source at 10 energy/tick; a carrier of each body was run for 300 ticks.
Minimum that keeps up: **10C/5M at d10, 15C/8M at d25, 20C/10M at d40**.
The 29C/15M body is overkill at these distances and costs 132 spawn ticks.

| Body | spawn | d10 | d25 | d40 |
| --- | ---: | ---: | ---: | ---: |
| 10C/5M | 45 | 10.0/t | 6.7/t | 5.0/t |
| 15C/8M | 69 | 15.0/t | 10.0/t | 7.5/t |
| 20C/10M | 90 | 20.0/t | 13.3/t | 10.0/t |
| 25C/13M | 114 | 25.0/t | 16.7/t | 12.5/t |
| 29C/15M | 132 | 29.0/t | 19.3/t | 14.5/t |

Implementation: `getOuterHarCarrierBodyConfig(..., targetCarry)` and the
spawn caller pass `ceil(totalCarryNeed / fleetCount * 1.1)`, so short/near
mines spawn small carriers while long mines naturally use larger ones.

## Carrier throughput (no roads, old reference)

Stored energy after 260 ticks; larger CARRY/MOVE bodies win at every tested
distance, so use the maximum body the source room can afford.

| Body | d=10 | d=25 | d=40 |
| --- | ---: | ---: | ---: |
| 17C/9M (1,300) | 8,500 | 3,400 | 1,700 |
| 23C/12M (1,750) | 11,500 | 4,600 | 2,300 |
| 29C/15M (2,200) | 14,500 | 5,800 | 2,900 |
| 33C/17M (2,500) | 16,500 | 6,600 | 3,300 |
| 10C/10M (1,000) | 7,000 | 2,500 | 1,500 |

This confirms `getOuterHarCarrierBodyConfig`'s maximum-affordable-body policy;
do not shrink carriers for distance.

## Worker build throughput (terminal → road sites)

Built progress after 300 ticks. Balanced W/C/M wins at long distance; very
high WORK with only 10 CARRY is not better once the trip is long.

| Body | d=10 | d=25 | d=40 |
| --- | ---: | ---: | ---: |
| 6W/6C/6M | 270 | 90 | 60 |
| 9W/9C/9M | 390 | 135 | 90 |
| 11W/11C/11M | 465 | 165 | 110 |
| 15W/15C/15M (RCL7) | 675 | 225 | 150 |
| 20W/10C/10M (RCL7) | 600 | 200 | 100 |
| 30W/10C/10M (RCL8) | 750 | 300 | 150 |
| 20W/15C/15M (RCL8) | 600 | 200 | 100 |

Recommendations:

- RCL6 outer worker: use the full affordable equal W/C/M body (11/11/11);
  current `getMiddleLevelWorkerBodyConfig` already does this.
- RCL8 high-stock/save-CPU worker: 30W/10C/10M is still best at all tested
  distances in this simple road-site scenario; keep it. Balanced W/C/M is only
  preferable when the body is constrained by the smaller RCL6/7 capacity.
- RCL4/5: keep the smaller affordable body; do not use a fixed 50-part body.
- Next pass should measure the **actual task distances** from
  `stationSources`/`stationUpgrade` and choose a near vs far worker body,
  rather than applying one body to every wall/construction target.


## Unboosted single Invader shrink

The generic melee search now uses the same `2×damage + 500` margin and plain
terrain full-speed rule (`MOVE ≥ ATTACK + HEAL`). Test profiles:

| Target | New body | Cost | Old body |
| --- | --- | ---: | --- |
| Light 1A+1R hybrid (1,000 hp) | 4A/1H/6M | 870 | 6A/1H/7M (1,080) |
| Synthetic 3A melee (600 hp) | 5A/1H/6M | 950 | 7A/1H/8M (1,210) |

Boosted single targets still use the existing 10A-minimum search; pair and
multi-unit strategies remain unchanged pending a separate formation simulation.

## Zortea PB 坦克小队：奶妈强化档位 vs 24A 攻击手（2026-12-09）

模型：`sim/zortea-tank-heal-sim.mjs`（解析模拟，按引擎「伤害逐部件结算」：
XGHO2 TOUGH 先吃 0.3 倍，再按 body 顺序）。我方坦克 2T(XGHO2)+25M+23A =
690/tick、有效血量约 5466；奶妈 1R+20M+19H（贴身 heal 12/part，3 格
rangedHeal 4/part）。敌方 Zortea 24A25M1H：720/tick、5000 血、自愈 12/tick。
用户 2026-12-09 决定：**Zortea 小队的奶妈禁止任何强化**（只针对 Zortea，
普通 PB / 外矿的 T1/T2/T3 车队不受影响）。

| 奶妈强化 | 1 敌（贴身） | 2 敌（贴身） | 1 敌（3 格） | 2 敌（3 格） |
| --- | --- | --- | --- | --- |
| 无强化 | 胜 9t，剩 43% | **败 5t** | 胜 9t，剩 7% | **败 4t** |
| LO (T1) | 胜 9t，剩 100% | **败 6t** | 胜 9t，剩 23% | **败 5t** |
| LHO2 (T2) | 胜 9t，剩 100% | **败 7t** | 胜 9t，剩 43% | **败 5t** |
| XLHO2 (T3) | 胜 9t，剩 100% | 胜 17t，剩 62% | 胜 9t，剩 100% | **败 5t** |

结论：

- 奶妈不强化时，对**落单**的 24A 能赢（坦克剩 43%，3 格奶只剩 7%，尽量贴身站）；
- **两只 24A 同时贴脸时，无强化/LO/LHO2 全败**；只有 XLHO2（×4=912 > 720/tick）
  并且奶妈贴身才稳赢（17 tick、剩 62%）。
- 按用户「奶妈禁止强化」的定稿，这套小队**不应在两只 24A 同时在场的房间开打**：
  要么等它们分开、要么先不打（或另行决策是否恢复 XLHO2）。
