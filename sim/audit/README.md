# 外矿与房间经济模拟审查 · 2026-12-03

目的：测出哪个改动值得上线。这里的替换选项只修改临时 V8 bundle；这轮未改动、上传游戏模块，也没有修改线上 Memory。

后续实验：[移动判空、外矿首车和多种 WORK 体型](bootstrap-results.md)。原始 RCL6 场景的 extension 内圈不可达，因此不把低至 358 的供能结果外推到线上。

## 复现

```sh
node external/Screeps-Simulation/bin/screeps-sim.mjs doctor
# 使用 doctor 报告的引擎路径，或预先设置 SCREEPS_SIM_BIN。
node sim/audit/core-sanity.cjs /path/to/screeps-sim
node sim/audit/core-sanity.cjs /path/to/screeps-sim --storage-guard
node sim/audit/core-sanity.cjs /path/to/screeps-sim --storage-guard --upgrade-guard
node sim/audit/core-sanity.cjs /path/to/screeps-sim --road-case --road-batch=20
node sim/audit/core-sanity.cjs /path/to/screeps-sim --road-case --road-batch=5
node sim/audit/keeper-harvest.mjs
node sim/haul-matrix.mjs
node sim/multi-haul-matrix.mjs
node sim/road-haul-matrix.mjs
```

引擎 `Screeps-Simulation 0.1.0`（源码子模块 `47c0cc8`）；完整 bot 基准及最初道路 A/B 取 `d0d3fa5`（游戏版本 `0.78.510`）。在验证期间本地推进到 `f95c026`（`0.78.514`），重新运行 RCL6 和道路 A/B 得到同样的关键结果。运行器输出对应本地 Git 提交与游戏模块是否存在工作区差异。生成的场景、bundle、报告、Memory 和可选 intent 记录都在工具打印的临时目录。完整 bot 场景以 20 tick 采样一次；路径矩阵和单源测试是隔离实验。

## 1. 冷启动建路：优先解决无人施工，不减 20 上限

同一个平地场景：RCL7 主房，两个相邻的双源外矿，共四条源路线，3,000 tick。只替换每条路线的分批上限：

| 每条路线每批 | 首次建 site | 首次施工 | 首条完工进度达到 | 建 site 意图 | 完成目标数 | 回到主房 storage/terminal |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 20 | t1 | t477 | t481 | 80 | 12 | 0 |
| 5 | t1 | t477 | t481 | 20 | 9 | 0 |

第一位实际施工者是 12W/12C/24M 的工人，不是 2W 修路搬运车；每个完工目标收到 5 个构造意图。两组均未形成稳定回流，不用这些数据估算建路回本。另一个 RCL6 全 bot 场景：外矿最终两条 road、29 个未施工 road site、两个容器总计 4,000；`wait:fullCarrier2300>358` 说明当时缺的是可负担的第一辆车。可见性、共享走廊中剩下的 on-route site、100 tick 补单间隔、房间工地额度与 `ERR_FULL` 都会推迟后续批次。

建议先保留用户指定的 **每条路线从矿点向外，最多 20，完工再补**。只在安全、满仓、没有覆盖中的 WORK 车且主房核心补员无缺口时，A/B 一次性的低预算首辆 WORK 车。先测最小上线预算、t首卸货、t首路、1,500/3,000 tick 净回流和逾期补员，再考虑把同一条路上未完成的共享工地单独协调；不要靠直接减小常规批次或重算旧路解决。

## 2. 体型：先判断路况和阶段，再判断需要多少运力

把当前生产 body 生成器的最大平路/道路体型带入预置爬、无限供料的隔离实验。以下为单车、d25、300 tick 的**送达能量**，不是自然矿点产出。

| RCL | 纯搬运 / WORK 车（部件） | 平地：纯 / WORK | 铺路：纯 / WORK | 全沼泽：纯 / WORK |
| --- | --- | ---: | ---: | ---: |
| 4 | 17C9M / 2W14C8M | 3,400 / 2,800 | 5,100 / 4,200 | 850 / 700 |
| 6 | 30C15M / 2W27C15M | 6,000 / 5,400 | 9,000 / 8,100 | 1,500 / 1,350 |
| 8 | 33C17M / 2W31C17M | 6,600 / 6,200 | 9,900 / 9,300 | 1,650 / 1,550 |

全沼泽 d40，在此 300 tick 窗口两种车都没完成一次送达；不是证明长期产能为零。铺路样本保住道路满载 `2×MOVE ≥ CARRY+WORK` 条件。保持稳态每线至多一只必要 WORK 车，其余用按缺口定体型的 2C:1M；长线启动先测较机动的首车与堵点施工，不宜把所有车永久改成 1:1，也不宜照着纯道路吞吐给未铺路线配编。历史 `sim/compare/config-matrix.md` 以最大纯搬运体型做估算，不能代替生产调用的 `targetCarry`、混合体型保守容量、实际空载/满载时间及 Spawn 占用。

## 3. 中央九房：按实际 lair 和开采窗口分层，不按坐标整片套同一编制

真实快照（只读）中，shard3/W34N55 是 3 个 4,000 源、4 个 lair；W35N55 同样是 3 个 4,000 源，却没有 lair。W34N55 实际可见四只 50 部件 Keeper；模拟场景是四个 lair 生成八只 40 部件 Keeper，且不是同一体型。故不可拿当前全 bot 中央 RCL6/RCL8 场景的存活或失守结果来改线上防守编制。起步代码默认四个 lair 配两名防守并按路径分成两组；继续保留，低级房只开能持续覆盖、能按时换班的源。没确认覆盖前，不把三条采运线和矿物线同时拉起。

独立的 4,000 能量单源采集（300 tick，固定中途停采）：

| WORK | 停采 0 tick | 停采 30 tick | 停采 60 tick |
| ---: | ---: | ---: | ---: |
| 6 | 3,600 | 3,240 | 2,880 |
| 7 | 4,000 | 3,780 | 3,360 |
| 8 | 4,000 | 4,000 | 3,840 |
| 10 | 4,000 | 4,000 | 4,000 |

普通源不用从 6W 整体加码；在确认稳定的 4,000 源，可优先试 8W，遮断频繁再考虑 10W。无 lair 的平稳 4,000 源，7W 已够理论满产，但给走位/换班留下的时间不多。有 lair 的房间应把防守、矿工、搬运各自到岗率以及实际维修和强化成本分开记账。死亡时不把“已孵化”当作“已就位”。机制参见官方 [Source](https://docs.screeps.com/api/#Source)、[KeeperLair](https://docs.screeps.com/api/#StructureKeeperLair)、[Road](https://docs.screeps.com/api/#StructureRoad) 与 [Creep 移动](https://docs.screeps.com/creeps.html)。

## 4. 模块运行、CPU 与后续优先级

- 完整 bot 的本房 RCL6 控制组无内部异常；含外矿时，单看引擎 `noErrors` 会漏掉 bot 捕获的错误。基准普通外矿捕获 180 次错误，表现为 `betterMoveTo` 在房间 `storage` 属性存在、值缺失时读取 `.pos`。仅给临时 bundle 加存储判空，普通场景错误归零，首条实际 road 的采样从约 t400 提前到约 t300；仍未恢复搬运。需要补正式移动回归，再核对线上触发条件，不能把模拟器契约差异当成已知线上故障。
- 中央两种配置还暴露出 `StationUpgrade.generatorFillEnergyTask`、`spawnUpgrader` 与 `harvestEnergyKeeper` 对未初始化站点 Memory 的边界。单独给前者判空未消除其余异常；下一轮应先做“首次初始化 / Memory 暂缺”回归，再评估优化收益。
- 线上累计相位（跨版本，不是本次版本独占统计）：shard2 3,480 个样本，`unitTasks` 19.65 / `rooms` 9.06；shard3 27,664 个采样周期，`unitTasks` 10.74 / `rooms` 6.08。优先减少外矿爬的空转、重复寻路和任务重试；不把本机模拟的 CPU 数值换算成线上 GCL CPU。市场、实际跨 shard、长期对手行为及生产规模未做端到端重放。
