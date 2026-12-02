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

## Carrier throughput (terminal → storage, full round trip)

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
