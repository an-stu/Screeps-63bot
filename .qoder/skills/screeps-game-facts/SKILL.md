---
name: screeps-game-facts
description: Screeps 官方 API/机制硬事实与 63bot 项目约定。用于编写或审查 Screeps 模块、计算 creep 体型/成本、跨 shard 运输与虫洞、排查 spawn 失败/能量不足、处理 store 转账记账、Memory/InterShardMemory 等问题。含 MAX_CREEP_SIZE=50、1500 tick 寿命、3 tick/部件、intent 次 tick 生效等容易记错的点。
---

# Screeps 硬事实与验证方法

## 原则

- 不要凭印象写常量或机制。权威顺序：**游戏内实时常量**（console `return MAX_CREEP_SIZE`）> **官方文档**（docs.screeps.com）> 本项目实测注记。
- 不确定先查文档/运行时常量，再改代码；查到的新事实补进本 skill，而不是只留在对话里。
- 官方文档入口：creeps.html、game-loop.html、simultaneous-actions.html、api/#Constants、api/#InterShardMemory、api/#StructurePortal。

## Creep 体型与生命周期（官方）

- 体型最多 **50 个部件**（creeps.html；运行时 `MAX_CREEP_SIZE = 50`）。超过 50 的 `spawnCreep` 直接失败；在 `StationHive.trySpawn` 这类封装里只会留下 `spawnFailure`，看起来像「钩子没跑」。
- 寿命 **1500 tick**（`CREEP_LIFE_TIME`）；孵化耗时 **3 tick/部件**（`CREEP_SPAWN_TIME`），50 部件 = 150 tick。
- 孵化能量：spawn 提供 300，每个 extension 额外 50；开孵时所需能量必须**全部已在 spawn+extensions 中**。
- 部件成本（`BODYPART_COST`）：TOUGH 10 / MOVE 50 / CARRY 50 / ATTACK 80 / WORK 100 / RANGED_ATTACK 150 / HEAL 250 / CLAIM 600。
- CARRY 容量 50/部件；creep 总 hits = 100×存活部件数，伤害按 body 数组从前到后结算。

## 修复 / 核弹（引擎源码 + 运行时实测，2026-12-04）

- `REPAIR_POWER = 100`（每 WORK 部件每 tick 修复 100 hits），`REPAIR_COST = 0.01`
  （每 hit 0.01 能量）—— 实测 console 返回值；修墙很快、耗能是主要约束。
  `BUILD_POWER = 5` 才是建造速度（2 万差距，勿混淆）。
- 核弹落地（引擎 `processor/intents/nukes/tick.js`）：
  - `damage`：落点格 10,000,000；5x5 内（Chebyshev ≤2）其它格 5,000,000。
  - rampart 吸收：先对 rampart 结算 `damage`，再 `damage -= rampartHits`
    —— rampart **现有 hits ≥ 打击值**（中心 10M / 环 5M）就完整吸收、保住
    底下所有建筑；不足则 rampart 毁、残余伤害打到该格所有建筑。
  - 全房 creep / 工地 / 掉落资源 / 墓碑 / 遗迹直接清除（无视 rampart），
    生成中 spawn 的 `spawning` 被清空。
- RCL6 控制器 `ticksToDowngrade` 上限实测 **120,000**（核弹 5 万 tick 窗口
  全程不升级也不会降级）。

## 移动与疲劳（官方 creeps.html）

- 每个**非 MOVE** 部件移动时产生疲劳：道路 1、平原 2、沼泽 10 点；每个 MOVE 部件每 tick 抵消 2 点。
- 疲劳 > 0 时不能移动。要满速 1 格/tick，需要 MOVE 数量 ≥ 其他部件总数。
- **空 CARRY 不产生疲劳**；装载后才按 CARRY 部件计。

## Rampart 与交火距离（官方 API）

- 己方单位可站在私有 Rampart 上攻击。敌方不能走进该格，试图普通近战或单体远程攻击被护住的单位时，伤害结算到 Rampart。
- 普通近战只能打相邻格，单体远程可以打三格内目标。所以单格通道可以限制贴墙人数，但后排仍可能同时远程打墙。
- 本项目的 `safeZone` 是己方行为配置，不是控制器的安全模式，也不会替地形和私有 Rampart 阻挡对手。
  [普通攻击](https://docs.screeps.com/api/#Creep.attack) · [远程攻击](https://docs.screeps.com/api/#Creep.rangedAttack)

## intents 与 store（官方 game-loop.html）

- 代码里的 `transfer/withdraw/harvest` 等只登记 intent；对象属性（含 `store`、`pos`、`hits`）在**下一 tick 开始**才更新。
- 同一 tick 内 `transfer` 后读 `creep.store` / `target.store` 仍是旧值。记账、回执必须用**意图转移量**，例如 `min(携带量, target.store.getFreeCapacity(res))`；不要用转移前后的 store 差值。
- 同一 pipeline 的动作只执行最右一个；`transfer` 每 tick 只能对一个目标执行一次（simultaneous-actions.html）。

## 跨 shard（官方 API + 实测）

- 每个 shard 的 `Memory` 相互隔离；互通用 `InterShardMemory`：每 shard 100 KB 字符串，只能写自己的，读别人的是只读。它与 `Memory` 内容无关。
- **creep 过虫洞不会自动携带 memory**。官方 `RawMemory.interShardSegment` 示例即手工复制 `creep.memory`；本项目由 `moveCrossShardByPath` / `submitCrossShardCreepMemory` 通过 InterShardMemory 传递。
- 跨 shard 虫洞的 `StructurePortal.destination` 只有 `{shard, room}`，**没有精确坐标**；creep 落在目标房任意空格。不要拿落地坐标做往返路径点，回程要在目标侧重新找虫洞。
- 虫洞稳定 10 天，`ticksToDecay` 常为 30,000（`PORTAL_DECAY`）；本世界实测各 shard 的 `Game.time` 独立推进，**不能跨 shard 比较 tick**。
- 常用容量：terminal 300,000（`TERMINAL_CAPACITY`）；lab 矿物 3,000 / 能量 2,000；lab 反应耗时见 `REACTION_TIME`。

## 本项目约定（63bot）

- 任务栈 `execLastTask()` 执行**最后一个**元素；`addTask(array)` 按数组顺序 append。需要 A→B 时压 `[B, A]`。
- 跨 shard 路径的每个 waypoint 是**出发侧虫洞格**；最后一个 waypoint 的 destination shard 才是目标 shard。不要把落地侧回程虫洞追加成最后一项（会造成 index 回跳/任务不弹出）。
- 回程路径必须在目标 shard 动态找 `STRUCTURE_PORTAL`（按 `destination.shard == originShard` 和 `destination.room` 过滤），再用单点 `moveCrossShardByPath` 过洞。
- 新增模块必须加入 `deploy/core-modules.json`；`scripts/build-core-payload.cjs` 只打包清单里的模块。漏加时 `main.js` 的引用存在、线上模块缺失，表现为静默空转。
- 测试直接跑 `node test/<name>.test.cjs`；仓库根目录没有 `package.json`，`npm test` 不保证跑的是本项目测试。
- 实时核查优先用 `.workbuddy/skills/screeps-console-probe` 的 `probe()`：console 只接受单条 `return`、表达式约 850 字符上限、Memory 回读写入约一半会丢，必须重试。

## 快速核查片段

```js
// console / probe 一次取回关键常量
return {max:MAX_CREEP_SIZE, life:CREEP_LIFE_TIME, spawn:CREEP_SPAWN_TIME,
        cost:BODYPART_COST, carry:CARRY_CAPACITY, terminal:TERMINAL_CAPACITY};
```

```js
// 跨 shard 虫洞：确认目标侧回程门户
return Game.rooms["E50S30"].find(FIND_STRUCTURES, {filter:s =>
    s.structureType == STRUCTURE_PORTAL && s.destination && s.destination.shard == "shard3"});
```

## 参考

- https://docs.screeps.com/creeps.html — 体型上限、寿命、孵化、疲劳
- https://docs.screeps.com/game-loop.html — intent 与属性生效时机
- https://docs.screeps.com/simultaneous-actions.html — 动作冲突/优先级
- https://docs.screeps.com/api/#Constants — 运行时常量
- https://docs.screeps.com/api/#InterShardMemory — 跨 shard 通信
- https://docs.screeps.com/api/#StructurePortal — 虫洞 destination 语义
