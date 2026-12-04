---
name: screeps-shard2-shard3
description: shard2 与 shard3 的差异与注意事项。用于 63bot 改代码、调参、部署、排障时判断「这一改会不会拖垮 20 CPU 的 shard3」「配置该写在哪一片」「为什么某功能在 shard2 不生效」。含 CPU 250/20 分配、GCL25 只剩 1 房名额、shard2 无 RCL8 设施/无 power creep、跨片 Memory 归属、代码全局部署等硬事实。
---

# shard2 / shard3 差异与注意事项

> 本文是**现场实测 + 源码证据**的备忘，不是推测。数据时间见文末更新记录。
> 凡是「线上状态」类的结论都会随游戏推进变化，引用前先按 §10 重新探一次。

## 0. 一句话结论

| | shard3 | shard2 |
|---|---|---|
| 定位 | **成熟基地**，产出源 | **主要发育方向**，扩张/建设重点 |
| 房间 | 14 房，**全部 RCL8**（100%） | 10 房，RCL6~7，**没有一间 RCL8** |
| CPU | **20**（省电模式 `isSaveCpu=true`） | **250**（全速模式 `isSaveCpu=false`） |
| 产能 | 12 只 power creep、observer、nuker、powerSpawn、能升到 L1~L5 的 factory、核弹 | 205 creep（外矿为主），无 PC、无 observer、factory 只能 L0 |

**最重要的那句：代码部署是全局的。** 一次 `POST /user/code` 到 `default` 分支，两片同时生效（实测两片 `codeHealth.version` 都是 0.78.546）。所以**任何改动都要按"最穷的那片"验收 —— 也就是 shard3 的 20 CPU 基线**，不能按 shard2 的 250 CPU 感觉良好就上线。

## 1. 硬事实速查（2026-12-04 实测）

| 项 | shard3 | shard2 |
|---|---|---|
| `Game.cpu.limit` | **20** | **250** |
| `Game.cpu.tickLimit` | 500（桶充足时；实测 shard2 侧 = 500） | 500（实测） |
| `Game.cpu.shardLimits` | `{shard2:250, shard3:20}`（总 270 = 20 + 10×GCL25，CPU unlock 生效中） | 同左 |
| 桶 `Game.cpu.bucket` | 4,848 | 6,836（**每片独立**，跑满 10000 会自动换 pixel） |
| `codeHealth.averageCpu` | **18.79**（贴着 20 上限） | 88.35 |
| `codeHealth.cpuMode` | `{save:true, dispatchThrottle:true, minCpu:false}` | `{save:false, dispatchThrottle:false, minCpu:false}` |
| creep 数 | 84 | **205** |
| power creep | **12** | 0 |
| 源容器满格 | 2 / 28 | 0 / 20 |
| `Game.time` | 84,665,820 | 78,569,860（**独立推进，差约 610 万 tick，绝不能跨片比较**） |
| `Memory.rooms{}` 体积 | 62,710 B | 102,835 B |
| 账号 GCL / GPL | 25 / 297（账号级，两片相同） | 25 / 297 |
| 房间上限 | GCL 25 → 可占 25 房，现占 24 房（10+14）＝**只剩 1 个名额** | 同 |

## 2. shard2 房间现状（2026-12-04）

| 房间 | RCL | 到下一级 | spawn | tower | lab | link | factory | rampart |
|---|---|---|---|---|---|---|---|---|
| E34S29 | 7 | 69.0% | 2 | 3 | 6 | 4 | 1 | 41 |
| E41S29 | 7 | 61.6% | 2 | 3 | 6 | 4 | 1 | 30 |
| E51S29 | 7 | 51.1% | 2 | 3 | 6 | 4 | 1 | 20 |
| E47S29 | 7 | 22.6% | 2 | 3 | 6 | 4 | 1 | 22 |
| E56S29 | 7 | 10.4% | 2 | 3 | 6 | 4 | 1 | 20 |
| E51S26 | 7 | 8.2% | 2 | 3 | 6 | 4 | 1 | 32 |
| W31N51 | 7 | 4.7% | 2 | 3 | 6 | 3 | 1 | 19 |
| E58S26 | 6 | 86.2% | 1 | 2 | 3 | 3 | 0 | 13 |
| E48S19 | 6 | 26.9% | 1 | 2 | 3 | 3 | 0 | 18 |
| E53S21 | 6 | 21.4% | 1 | 2 | 3 | 3 | 0 | 32 |

- 7 个 RCL7 房**全都有 factory**（RCL7 解锁），但只能是 **level 0**（没有 PC 施放 `PWR_OPERATE_FACTORY`，见 §5）。
- **W31N51 是特殊防守房**（被 T3 强化小队打过，`SPECIAL_DEFENSE` 里有 29M 墙体目标 + safeZone 矩形，[station_defense.js:52](Screeps-63bot/modules/station_defense.js#L52)）。
- shard3 的 14 房全部 RCL8：`W34N52 W33N55 W33N53 W32N56 W31N55 W26N58 E41S23 E41S32 E48S41 E49S31 E53S21 E55S31 E55S39 E59S38`。
  ⚠️ `E53S21` **两片同名**，但地形/归属各自独立，改代码/写 Memory 时别串片。
- shard2 flags 以 `har_<房间>`（外矿）和 `upgrade_<房间>_<n>` 为主（23 面）；shard3 flags 是 `OPF_P*`（power 工厂干员）和 `deposit_*`（21 面）。

## 3. 代码里显式的分片分支（改这些地方要特别小心）

| 位置 | shard3 | 其它（shard2） | 影响 |
|---|---|---|---|
| [main_mount.js:2](Screeps-63bot/modules/main_mount.js#L2) | `isSaveCpu=true` | `false` | **所有省电逻辑的总开关** |
| [main_mount.js:7](Screeps-63bot/modules/main_mount.js#L7) | 可开 `taskDispatchThrottle` | 强制 false | 经济 pass/拾取缓存每 tick 跑 |
| [main.js:298](Screeps-63bot/modules/main.js#L298) | **不换 pixel**（留满桶当缓冲） | 桶 ≥10000 就换 | shard2 会持续产出 pixel |
| [main.js:383](Screeps-63bot/modules/main.js#L383) + [helper_cpuUsed.js:285](Screeps-63bot/modules/helper_cpuUsed.js#L285) | 唯一负责续 `cpu.unlock` | 完全不碰 | 账号级 CPU unlock 只在 shard3 续，避免重复扣费 |
| [manager_rooms.js:12](Screeps-63bot/modules/manager_rooms.js#L12) | 站台刷新 61 tick | 31 tick | shard2 刷新更勤 |
| [strategy_highLevel.js:1069](Screeps-63bot/modules/strategy_highLevel.js#L1069) | `minCpu?10: bucket<5000?14:7` | 恒 `1`（每 tick 跑） | shard2 经济 pass 全速 |
| [strategy_market.js:1397](Screeps-63bot/modules/strategy_market.js#L1397) | 按桶再叠 4 道节流 | 直接 true | shard2 每 10 tick 的市场批全部执行 |
| [station_lab.js:342](Screeps-63bot/modules/station_lab.js#L342) / [601](Screeps-63bot/modules/station_lab.js#L601) / [732](Screeps-63bot/modules/station_lab.js#L732) | boost 需求 `%3`、桶<8000 跳过、反应 2 tick 缓冲 | 全部不节流 | shard2 lab 反应/boost 更实时 |
| [station_sources.js:2188](Screeps-63bot/modules/station_sources.js#L2188) | 大编组 keeper（外 5 组 / 主 13 组） | 上限 4/3 组（6 WORK 级） | shard2 keeper 体型更小 |
| [station_defense.js:546](Screeps-63bot/modules/station_defense.js#L546) | RCL8 墙/rampart 目标 **300M** | **150M** | shard2 将来升 RCL8 时按 150M |
| [strategy_deposits.js:21](Screeps-63bot/modules/strategy_deposits.js#L21) | deposit 挖到 70 刻度收手 | 120 | shard2 挖得更尽（但该功能默认关，见 §4） |
| [strategy_claim.js:29](Screeps-63bot/modules/strategy_claim.js#L29) | 建蓝图要桶 ≥9500 | ≥6000 | |
| [station_observer.js:6](Screeps-63bot/modules/station_observer.js#L6) | 回避房集合 A | 回避房集合 B | 两片地图不同，别互相抄 |

## 4. 功能开关在两片的真实状态（**最容易踩的坑**）

`isCpuFeatureEnabled()` 对 `CPU_OPT_IN_FEATURES`（market / autoPlanner / visual / crossShard / crossShardTrade / claimCrossShard / deposits / powerBank / npcConvoy / GCLRoom / combat）要求 `Memory.cpuFeatures[x] === true`；**没写的键 = 关**。非 opt-in 的（observer / outerHarvest / scouter / claim / cleanBuild / blockRoom / pillage）没写 = **开**。

| 功能 | shard3 | shard2 | 依据 |
|---|---|---|---|
| `market` | ✅ true | ✅ true | Memory.cpuFeatures |
| `crossShard` / `claimCrossShard` | ✅ | ✅ | 同上 |
| `autoPlanner` | ✅ true | ❌ **未设 = 关** | 代码注释也写明「shard2 当前未开启」 |
| `deposits` | ✅ true | ❌ **关** | shard2 不挖 deposit |
| `powerBank` | ✅ true | ❌ **关** | |
| `GCLRoom` | ✅ true | ❌ **关** | |
| `combat` | ✅ true | ❌ **关** | ⇒ `WarDefenseCore` / `teamL2` / `StrategyAtkl2` / 本地 `TeamRaL1` / `WarPowerCreepOperator` / `WarAttackRoom` **在 shard2 全部不跑** |
| `crossShardTrade` | ✅ true | ❌ **关** | shard2 不发起跨片市场搬运 |
| `observer` / `outerHarvest` / `scouter` / `cleanBuild` / `blockRoom` / `pillage` | 都 true | 未设 ⇒ **开** | 但 shard2 没有 observer 建筑，实际无事可做（`observerWatch` 为空） |
| `visual` / `chat` | false / false | false / false | 省 CPU |
| `taskDispatchThrottle` | true | false | Memory 顶层 |
| `mincpu` | false | 未设 | |

推论（务必记住）：

1. **shard2 目前是「非战斗」状态**。W31N51 的防守靠 `station_defense` 的 safeZone/修墙/塔（这些不走 combat 开关）+ `TeamRaL1.execCrossShard()`（只走 crossShard 开关），`Memory.crossShardGarrisons.W31N51.active = false`。
   要真的发兵/开防御队，必须在 **shard2 的 Memory** 里显式 `Memory.cpuFeatures.combat = true`，否则插了旗也不出兵。
2. shard2 的 `crossShardBuilds` 是空 `{}`，`StrategyBuildCrossShard` 只有配置了才动。
3. shard3 与 shard2 的 `Memory.cpuFeatures` **各自独立**，改一片不会影响另一片；新增 opt-in 功能必须两片分别开。

## 5. shard2 的结构性限制（不是配置能解决的）

| 限制 | 原因 | 后果 |
|---|---|---|
| 无 observer | observer 要 RCL8 | 视野靠 scouter / 过路爬；`/game/room-objects` 外部探测是主要情报源 |
| 无 nuker / powerSpawn | 同上 | 不能造核弹；**不能养 power creep** |
| **无 power creep** | PC 只能在自家 powerSpawn 重生 | `PWR_OPERATE_FACTORY` 无法施放 ⇒ **shard2 的 factory 只能是 level 0**，只能压/解 bars、oxidant、reductant、purifier、battery 和区域基础料（wire/cell/alloy/condensate），**做不了 L1~L5 商品链**。成品料从 shard3 进口（[strategy_crossShardSupply.js:43](Screeps-63bot/modules/strategy_crossShardSupply.js#L43) 注释明说「avoid using scarce shard2 factory」） |
| 无 `PWR_REGEN_SOURCE` | 同上 | shard2 的 source 只有 3000 容量，没有 2× 产出加成 |
| 墙/rampart 目标 150M | 非 shard3 分支 | 将来升 RCL8 后的维护量是 shard3 的一半 |
| **只剩 1 个房间名额** | GCL 25，已占 24 | 再 claim 一间就顶格；扩张前必须先算 GCL 或放弃某房 |

## 6. 跨片配置的归属（写错片 = 静默不生效）

| Memory 键 | 实测所在片 | 语义 |
|---|---|---|
| `crossShardHauls.<targetRoom>` | **shard3**（出发侧） | 现有两条 `E41S29` / `E51S29`，资源 GH 各 30000，`done:true` |
| `crossShardSupply` | **两片都有**，内容不同：shard3 存 `route/history/recheckAfter/lastIntelAt`，shard2 存 `incoming/recentReceipts` | shard3→shard2 单向补给（进度由 shard2 回执） |
| `crossShardEnergy` | **两片都要 `enabled:true`** | 能量缺口按 battery 进口；现 `targetPerRoom:400000` |
| `crossShardGarrisons.W31N51` | **两片都有**（shard3 是权威，`active:false`） | 跨片 T3 RA 驻守，从 shard3 `W31N55` 出，走 `W30N50` 虫洞落到 shard2 |
| `crossShardBuilds` / `crossShardBuild` | shard2（现空 `{}`） | 目标片援建配置 |
| `npcConvoySalvage` | **shard3**（出发侧，16 键） | NPC 车队回收，`deathTick` 用 shard2 时钟 |
| `cpuFeatures` / `marketSettings` / `mincpu` / `ecobalance` / flags | **各片独立** | 改哪片只影响哪片 |
| `InterShardMemory` | 每片 100KB，只能写自己那片 | creep 过虫洞**不带 memory**，靠它传递 |

**已验证的 shard3 ↔ shard2 虫洞对**（`strategy_crossShardSupply.PORTALS` / `team_raL1.js`，四处，坐标是**出发侧虫洞格**）：

| 房间 | shard3 侧 | shard2 侧 |
|---|---|---|
| E50S30 | (15, 5) | (42, 27) |
| E40S30 | (14, 8) | (30, 37) |
| E50S20 | (22, 5) | (4, 15) |
| W30N50 | (30, 8) | (4, 21) |

⚠️ `StructurePortal.destination` 只有 `{shard, room}`，**没有坐标**；落地格是目标房任意空格。回程必须在目标片重新找 `STRUCTURE_PORTAL` 并按 `destination.shard` 过滤。

## 7. 改代码检查清单（P0）

1. **先想 shard3**：新增任何**每 tick 固定开销**，先看 shard3 的 `averageCpu`（18.8 / 20，余量不到 1.3 CPU）。放在 `isSaveCpu` 分支外的新逻辑等于直接扣 shard3 的桶。
2. **新逻辑要标分片**：能省则省的地方沿用 `isSaveCpu` / `Game.shard.name === "shard3"` 的既有模式；shard2 可以更实时。
3. **opt-in 开关**：新功能如果要花大 CPU，加进 `CPU_OPT_IN_FEATURES`，并在两片分别开；不要默认开。
4. **Memory 新键**：两片都会跑同一份代码。要么两片都写、都迁移，要么用 `Memory.x || {}` 容忍缺失。
5. **体型/常量**：`MAX_CREEP_SIZE=50`、`CREEP_SPAWN_TIME=3`、`BODY_PART_COST` 与分片无关；但 `usesLargeEnergyKeeper()` 这类**按片改体型**的函数要检查调用方是否已经处理付不起的情况。
6. **测试**：`for f in test/*.test.cjs; do node "$f"; done` 全绿（写此条时 171 个）。测试默认跑在"无分片"的桩里，**新增分片分支要自己加钉**（参考 `test/shard-cadence.test.cjs`、`market-secondary-shard.test.cjs`、`keeper-shard-sizing.test.cjs`）。
7. **体型用工具算，别手推**：`node scripts/screeps-tools.mjs body` 离线给出 cost / hits / 疲劳 / 孵化 tick，再用 `sim/` 的矩阵验派发与吞吐。跨片出兵（驻守、援建、RaL）的体型还要按**目标片**的 spawn 容量算，不能按出兵片。
8. **版本 + CHANGELOG**：改 `main_mount.js` 的 `version`，CHANGELOG 顶部加同名小节，`node test/changelog-integrity.test.cjs` 必过。
9. **纯文档（如本 skill）不需要升版本**：changelog 闸门只要求"当前 version 有对应小节"，不要求文档留档。

## 8. 部署与验证

- 部署是**账号级、分支级**的：`node scripts/build-core-payload.cjs` → `python3 tools/diff_live.py` → `python3 tools/deploy.py`（推 `default`）。**两片同时换代码**，没有"只更一片"的选项。
- 发布闸门（项目约定）：shard3 的 bucket 要 **> 3000**；shard2 低桶不拦截。
  - 实测现在 shard3 桶 4848、shard2 6836，都过线。
- 部署后**两片都要回读** `Memory.codeHealth.version`，并看 `errorCount` / `lastError`（现在两片都是 null）。
- **动手前先对齐远端**：用户会并行在其他会话提交并部署，本地 HEAD 的版本号可能**远低于**线上（本次实测本地 0.78.542 vs 线上 0.78.546，且两条历史已经分叉）。
  - 先 `git fetch origin && git log --oneline origin/main -3`，再探一次 `codeHealth.version`；
  - 本地有未推的提交时，用 `git rebase --onto origin/main <分叉点>` 只把**本次的提交**搬过去，不要把整条旧血脉一起 rebase（会撞 CHANGELOG/main_mount 冲突）；
  - 动手前给本地历史打个 `backup/*` tag 兜底，不推它。
- `Game.cpu.setShardLimits` **12 小时只能调一次**，且总和必须等于账号总额（270）。要动分配就一次想好，别反复试。
- 断线判别：shard2 与 shard3 的 `Game.time` 差 600 万，**任何跨片超时判定只能用 `Date.now()` 毫秒**（`strategy_raL6.js` 的 `FRESH_MS = 90000` 就是为此）。

## 9. 常见坑

1. **`Game.time` 不可跨片比较**，桶也不共享。
2. **同名房间不同地形**：`E53S21` 两片都有。目标片的墙位/地形只能由**目标片**验（`Game.map.getRoomTerrain` 在出兵片取到的是出兵片的地图）。
3. **Memory 不共享**：`Memory.rooms[room]` 各片独立；链路里看到的 `stationXxx` 只属于当前片。
4. **pixel**：只有 shard2 换（shard3 刻意保留满桶做 20 CPU 的缓冲）。
5. **`cpuFeatures` 没写 ≠ 继承别片**：shard2 的 `combat/deposits/powerBank/GCLRoom/autoPlanner/crossShardTrade` 现在都是**关**的。
6. **shard2 房间快满**（24/25），claim/跨片 claim 相关的任何操作先算名额。
7. **W31N51 有特殊规则**：safeZone 矩形内才允许民用爬活动，修墙目标 29M，核弹在途时能量地板降到 5k；别用普通房的算式套它。
8. **safe mode 一个 shard 同时只有一间房**能开，跨片不冲突但同片会互相挤。
9. 外矿路线要避开**其他玩家控制中**的房间（无人控制的可通行），派兵前用 `/game/map-stats` 的 `owner0` 核对。

## 10. 快速探针（只读，别把 token 打出来）

```python
# GET /api/auth/me                      -> username / cpu(总额) / gcl
# GET /api/user/overview?shard=shard2   -> shards[*].rooms（两片的房间清单）
# GET /api/user/memory?shard=X&path=codeHealth   -> version / averageCpu / bucket / cpuMode / creeps / powerCreeps
# GET /api/user/memory?shard=X&path=stats        -> gclLevel / RCL（每房到下一级的百分比）
# GET /api/user/memory?shard=X&path=cpuFeatures  -> 两片开关差异
# GET /api/game/room-objects?shard=X&room=Y      -> controller.level + 各建筑数量
```

console 探针（会短暂写 Memory，用完删）：

```js
// shard2 上执行，读回 Memory.__probe 后 delete Memory.__probe
Memory.__probe={limit:Game.cpu.limit,tick:Game.cpu.tickLimit,limits:Game.cpu.shardLimits};0
```

实测结果：`{"limit":250,"tick":500,"limits":{"shard2":250,"shard3":20}}`。
⚠️ 表达式过长（约 >1KB）会静默失败；一段探针只做一件事。

## 11. 更新记录

- **2026-12-04 初版**：确立 CPU 250/20、shard2 10 房 RCL6~7 无 RCL8、GCL25 剩 1 房名额、shard2 combat/deposits/powerBank/GCLRoom/autoPlanner 默认关、跨片配置归属、部署全局生效等事实。后续每次排查/改动若发现新差异，直接追加到对应小节并在本节记一行。
- **2026-12-04 二次**：按线上 v0.78.546 对齐（测试数 171、`scripts/screeps-tools.mjs body` 体型工具）；补「动手前先对齐远端」的并行会话流程（本次实测本地 0.78.542 / 线上 0.78.546 且历史已分叉）。
