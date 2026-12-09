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

## Zortea PB 坦克小队：镜像对拼模拟（2026-12-09）

模型：`sim/zortea-tank-heal-sim.mjs`（按引擎 `_damage`/`_recalc-body` 逐行核对：
血池 5000、XGHO2 TOUGH 的减伤只在部件有 hits 时生效、治疗只回血池、`_recalc-body`
从 body 尾部往前分配 hits）。双方配置相同：坦克 2T(XGHO2)+25M+23A（690/tick），
奶妈 1R+20M+19H，**双方奶妈都不强化**（用户定稿）。我方奶妈强化档位仅作对照。

| 对方坦克 TOUGH | 奶妈强化（对照） | 贴身 12/part | 3 格 4/part |
| --- | --- | --- | --- |
| 2×T3（完全镜像） | 无强化（定稿） | 僵持 | 10t 双方同亡（平局） |
| 2×T3 | LO/LHO2/XLHO2 | 僵持 | LO 11t 我方后亡 / T2+ 我方僵持 |
| 1×T3 | 无强化（定稿） | **我方胜，对方 12t 阵亡、自身近满血** | 我方胜，对方 9t 阵亡 |
| 1×T3 | LO/LHO2/XLHO2 | 我方胜 | 我方胜（T2+ 更稳） |

结论：

- 贴身奶时每 tick 净伤 224 < 治疗 228 —— 对方的坦克打不死，我方也一样；
  完全镜像 ⇒ **僵持**，坦克被牵制、PB 伤害为 0。
- 对方少一个 T3 TOUGH 部件（只带一个）⇒ 我方坦克 ~12 tick 打死对方、自身近满血。
- 破局关键在「对方 T3 TOUGH 部件数」与「先拆对方奶妈/提高 DPS」，
  我方奶妈强化与否只影响我方存活，不改变对方被奶住的事实。
- PB 200 万血按 690/tick 需要 ~2899 tick，远超单只坦克寿命，必须多波磨。
