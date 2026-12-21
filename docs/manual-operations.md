# 63bot 人工操作手册（手动部分）

> 只列需要人手插的旗子和手动命令；自动生成的旗（deposit_、powerBank_、spawnTeam_、f2team/f4team、
> defenseAH_* 等）不写。以当前 `modules/` 源码为准。

## 旗帜通用规则

- 名字 `前缀_房间_...`，用 `_` 分段，第一段是前缀；第二段多数是**出兵房/主房**；**旗插在哪个房间，哪个房间才是目标房**。
- 插旗后下一 tick 生效；删旗用 Delete 或 `Game.flags['名'].remove()`。残留的 `Memory.flags[名]` ~11 tick 自动清。
- 功能开关 `Memory.cpuFeatures.<名字>`（改完即生效）：
  - opt-in，必须显式 `true`：`market` `autoPlanner` `visual` `crossShard` `crossShardTrade` `claimCrossShard` `deposits` `powerBank` `npcConvoy` `GCLRoom` `combat`
  - 默认开，写 `false` 才关：`observer` `outerHarvest` `scouter` `claim` `cleanBuild` `blockRoom` `pillage`
- shard3 节流：`Memory.taskDispatchThrottle`（默认 `true`）下多数策略只 `Game.time%3==0` 跑；`Memory.mincpu=true` 低 CPU 模式；bucket<5000 部分新旗被配额挡。
- 控制台改 Memory 等 1–2 tick 回读（可能被缓存覆盖）；长表达式 ≤~850 字符，多语句用 `(function(){...})()` 包起来 + `return`。

## 经济 / 资源

- `har_<主房>[_<n>]` — 插在外矿房 → 派 reserver/矿工/外矿 carrier 运营该外矿（`outerHarvest` 默认开）。
- `stopRemote` — 插在外矿房 → 该外矿常驻停派。
- `storageEmpty` / `storageEmpty_<目标房>` / `storageEmpty_random` — 插在己方有 storage+terminal 的房 → 用 terminal 把 storage 清空外送（最近 / 指定房 / 随机）。
- `evacuate_<房名>` — 插在该房内 → 退房撤离：撤买单、外运库存；清空后停 `flag.memory.phase="awaitingConfirmation"`，再写 `flag.memory.confirmUnclaim="<房名>@<emptySince>"` 才 unclaim。
- `OPF_<PC名>`（如 `OPF_P7`）— 插房间 → 该房工厂跑高级商品合成（需工厂 power creep）。
- `GCLRoom_<主房>_<PC名>[_right]` — 需 `cpuFeatures.GCLRoom=true` → 专用 GCL 升级产线。
- `minSizeRoom` — 插己方房 → 最小体量房特殊流程。
- 房间暂停：`Memory.rooms[房].pauseDeposit / pauseMineral / pausePowerBank = true`。
- 市场：`Memory.marketSettings.depositMaxCooldown`（shard3 70 / shard2 100）、`depositBoost`（默认关）。

## 占领 / 建设 / 清理

- `claim_<出兵房>` — 旗插目标房（第 2 段=出兵房，可省或用 `flag.memory.spawnRoom`；`cpuFeatures.claim`）→ 派 claimer、拆外来结构、建 spawn 蓝图与工地，完成后自动删旗；状态在 `Memory.claimOperations[房]`。
- `claimCrossShard_<源片>_<出兵房>[_withAttack]_<n>` — 旗插目标片目标房 → 跨片 claim（`crossShard`+`claimCrossShard`）；`_withAttack` 带 16 CLAIM 攻击体型。
- `cleanBuild_<主房>_<出兵房>_<n>` — 旗插待清理房 → 派 n 个 worker 拆非己方建筑、修蓝图路、建工地；清完自动删旗。
- `blockRoom_<主房>_<n>` — 旗插目标房 → 1 claimer + 1 工人：占控制器 → RCL2 → 出口建墙封房，完成自杀删旗（RCL≤2 还会 unclaim）。
- `pillage_<主房>_<n>` — 旗插目标房 → 派 pillager 搬高价值资源回主房 storage。
- `moveto_<出兵房>_<minTime>` — 旗插想看的房 → 派 1 MOVE scouter 到位（视野）；删旗后退役。

## 防御 / 驻守

- `crossShardGuard_<房名>[_1A1H|_2A2H|_InRoomA1H1Team|_A1H1Team|_A2H2Team]` — 插目标房（可拖到前置房）；拖旗改现役驻点，后缀选下一波体型；需 `Memory.crossShardGarrisons[房名].active` + `combat`；旗子只调整已有任务、不单独发兵；删旗回默认驻点。详见 [melee-defense.md](melee-defense.md)。
- `defense` — 插己方被攻击房 → 自动派 T3 1A1H 双人防守队；无敌 200 tick 自动删旗（`combat`）。
- `meleeDefense` — 不是旗：`Memory.rooms[房].meleeDefense`（字段见 melee-defense.md），`enabled=false` 停派。
- `showRoomTowerDamage` — 显示塔伤害可视化。

## 战斗队伍

- `raL1`–`raL5`、`raL7` — `raL<n>_<目标房>[_crossShard&s3<闸>-s2<闸>_...]_<序号>`：单只 Ra 战斗爬；`crossShard` 段 = 跨片出兵（旗插目标片）。

  | 前缀 | 体型 | 强化 |
  | --- | --- | --- |
  | `raL1` | 6T + 22RA + 11M + 12H | T3 满 |
  | `raL2` | 4T + 28RA + 10M + 8H | T3 满 |
  | `raL3` | 20RA + 25M + 5H | T1(RA) |
  | `raL4` | 10A + 11M + 1H | 无 |
  | `raL5` | 7RA + 7M | 无 |
  | `raL7` | 20RA + 25M + 5H | 无 |

- `warAttackRoom_<房名>[_crossShard&<shard>][_attackController]_<n>` — 攻击房间 / 打控制器。
- `teamL1`/`teamL2`/`teamL4_<目标房>_<队型>[_crossShard&<shard>]_<n>`、`l2_...` — 旧队伍 / 两人小队。
- `OPSCarry_<房>_<数量>`、`disCtrl_<房>_<数量>`、`PCAtk_<...>` — power creep 操作（`WarPowerCreepOperator`）。

## 调试 / 展示

- `autoBlueprint` — 插己方房（`cpuFeatures.autoPlanner=true`，shard3 桶≥6000）→ 定期按蓝图补规划/修路。
- `saveBlueprint` — 插己方房 → 当前布局存入 `Memory.rooms[房].structMap`（围墙不闭合会放弃并删旗）。
- `showBlueprint` — 插己方房 → 渲染蓝图。
- `showRoomTowerDamage` — 塔伤害可视化。
- `Memory.visualOuterRoad = true` — 画外矿道路 debug。

## 控制台

**查看 / 查询**

```js
dash(); dash("W31N55")                         // HTML 总览 / 单房详情（同 ConsoleDashboard.show）
HelperCpuUsed.show()                           // CPU/bucket 曲线
HelperCpuUsed.longTermSummary()                // 长期 CPU 统计
HelperCpuUsed.profileSummary()                 // phase/role/room CPU avg/max
ManagerFlags.getFlagsByPrefix("claim")         // 按前缀列旗
ManagerFlags.getFlagsByPrefixAndRoom("har","E51S26")
Logger.log("Core", 123)                        // 带色控制台日志（info/warn/error 同）
RUNTIME_PROFILE.version; Game.cpu.limit; Game.cpu.bucket; Memory.codeHealth.averageCpu
```

**一次性操作**

```js
// 回收一只 creep
Game.creeps['名字'].memory.tasks = [{taskName:'recycleCreep'}]

// 某房我方爬全部自杀
for (const c of Object.values(Game.creeps)) if (c.room.name === 'W31N51') c.suicide()

// rampart 公开 / 收私
for (const s of Game.rooms['W31N51'].find(FIND_STRUCTURES, {filter:s=>s.structureType===STRUCTURE_RAMPART && s.my})) s.setPublic(true)

// 删旗 / 终端发货 / 换 pixel
Game.flags['旗名'].remove()
Game.rooms['E41S23'].terminal.send('energy', 1000, 'E41S29')
if (Game.cpu.bucket >= 10000) Game.cpu.generatePixel()   // shard3 平时自动不换

// CPU：重置运行时（=脚本重载，冷启动首 tick ~140 CPU）/ 调配额（12h 一次，总和=账号总额）
Game.cpu.halt()
Game.cpu.setShardLimits({shard2:250, shard3:20})

// WAKE_TASK：global 内一次性定时任务（重载即失）
WAKE_TASK.probe = { tryTime: 5, sleep: 10, task(t){ Logger.log('Core', Game.time); return false; } }
// sleep 间隔 tick；task 返回真值 tryTime--，返回 'done' 立即删除，返回假值不扣次数
```

**数据在哪（Memory 只读）**

- `Memory.codeHealth` — `version` `cpu` `averageCpu` `bucket` `cpuMode` `phases` `coldBoot` `errorCount`/`lastError`
- `Memory.cpuTelemetry` / `Memory.cpuModuleTelemetry` — 长期 CPU / phase·role·room 统计
- `Memory.rooms[房]` — `stationSources` `stationLab` `stationFactory` `structMap` `meleeDefense` `nodeWatch` 等
- `Memory.crossShardGarrisons` / `crossShardBuilds` / `crossShardHauls` / `crossShardEnergy` / `crossShardSupply`
- `Memory.marketSettings` / `Memory.observerWatch` / `Memory.claimOperations` / `Memory.cpuUnlockRenewal`

**开关速查**

```js
Memory.cpuFeatures.combat = true          // opt-in 必须显式 true
Memory.cpuFeatures.market = false         // 默认开的写 false 才关
Memory.taskDispatchThrottle = false       // shard3 关 %3 节流（更耗 CPU）
Memory.mincpu = true                      // 强开低 CPU 模式
Memory.autoCpuUnlock = false              // 停自动续 CPU unlock
Memory.rooms['W31N51'].meleeDefense.enabled = false
Memory.crossShardGarrisons['W31N51'].active = false   // 停驻守（相关片各一份）
```

## 已知坑

- 控制台写 Memory 可能被主循环缓存覆盖 → 等 1–2 tick 回读确认。
- `flag.remove()` 后 `Memory.flags` 条目还留 ~11 tick；期间代码可能重建同名旗。
- 删 `crossShardGuard_*` 只是回默认驻点，不是停驻守；停驻守改 `crossShardGarrisons[房].active=false`。
- 跨片旗落点：`claimCrossShard_*` 与 `raL*_crossShard&...` 插目标片；`har_` 插外矿房、名字写主房。
- `Game.time` 不能跨片比较（shard2 / shard3 差几百万 tick），跨片超时只看 `Date.now()`。
