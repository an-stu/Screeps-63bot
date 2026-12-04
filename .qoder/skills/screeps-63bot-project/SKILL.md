---
name: screeps-63bot-project
description: Screeps-63bot 项目开发与线上运维指南。用于修改 modules/ 模块、排查线上房间/creep/spawn/外矿/跨 shard 问题、写测试、升版本与 CHANGELOG、构建 payload 与部署、通过 screeps.com HTTP API 探测实时状态。强调验证优先：先查官方文档与游戏内运行时常量，不凭印象猜机制（例如 creep 体型上限是 MAX_CREEP_SIZE=50，不是 48/64）。官方机制细节见 .qoder/skills/screeps-game-facts/SKILL.md。
---

# Screeps-63bot 项目开发与运维

## 0. 第一原则：先验证，再动手

- **核实后直接修复。** 此项目中的“检查”“排查”和定时巡检默认是查明并处理问题，不是只写诊断。已有明确证据、修复属于当前授权范围且风险可控时，直接做最小修复、补回归、跑全量测试、记录日志并推送；满足上线条件再发布、回读代码和实际分片状态。用户明确要求只读、先给方案或不要改时例外。
- 用证据区分真正卡死、正常在途和数据不足。没有可靠根因不猜改；受权限、并发变更或 bucket 阻挡时，先完成可安全完成的步骤，记录具体阻塞和待办供下一轮接续。不为巡检停掉正常任务、扩大写入目标或绕过预检。
- 不要凭印象写常量、body 组成、API 字段或跨 shard 语义。按以下顺序取证：
  1. **游戏内运行时常量**（console 里 `return {max:MAX_CREEP_SIZE, life:CREEP_LIFE_TIME, ...}`）；
  2. **官方文档**（docs.screeps.com、api/#Constants、api/#InterShardMemory、api/#StructurePortal）；
  3. **本项目源码/实测注记**（modules/ 注释、test/ 回归、Memory 里的诊断埋点）。
- 典型易错点：**一个 creep 最多 50 个部件**（`MAX_CREEP_SIZE=50`；超过 50 的 `spawnCreep` 直接失败，封装层只留下 `spawnFailure`，看起来像“闸门没跑”）。body part 常量是小写字符串（`"carry"`/`"move"`），`calcBodyPart({CARRY:33})` 用**变量键**才是对的，字面量 `{CARRY:33}` 会生成非法部件名。
- 官方硬事实（寿命 1500、3 tick/部件、intent 次 tick 生效、store 记账、虫洞 destination 无坐标等）见
  `.qoder/skills/screeps-game-facts/SKILL.md`，本 skill 不重复。

## 1. 工作区与仓库

- Codex 桌面工作区可以是 `/Users/an/Documents/Screeps`；先以当前仓库为准。优先用 Screeps MCP 的 `status`、`memory_get`、`room_objects`。下列 `/mnt/d/...` 路径是 WSL 环境的工具位置。
- 代码：`/mnt/d/Codes/Screeps/Screeps-63bot`（git，线上 `default` 分支快照）。
- 常驻工具：`/mnt/d/Codes/Screeps/tools/`：
  - `monitor.py`：版本、codeHealth、CPU 分桶、实时状态；
  - `deploy.py`：把 `deploy/core-payload.json` 传到 default；
  - `diff_live.py`：部署前逐模块 diff 线上代码。
- 工作区规则：`/mnt/d/Codes/Screeps/AGENTS.md`（WSL 命令、临时 python 脚本、token 位置、长途路线避开他人控制房）。
- 凭据由当前环境提供：WSL 使用 `~/.screeps_token`、`~/.git-credentials`，Codex 优先使用已配置的 MCP。不要输出凭据、把它复制进源码，或提交凭据文件。

### 定时巡检：先看受击

- 通过已授权的邮件客户端查最新 Screeps 官方通知（`contact@screeps.com`，标题 `Screeps game notifications`）；从上次成功检查接续，重叠去重。不转发、不回复、不删除，不保存邮箱地址、正文或凭据。现有有界巡检快照只存时间、shard、房间、事件和核实结果。邮箱/桌面不可用则明确标记，并继续游戏巡检。
- 通知是线索，按通知来源 shard 查同名房间的归属、受击单位和任务；用最新有效视野、回放或有时间戳的 Memory 核实。区分玩家袭击、NPC、过路单位和陈旧邮件；空快照或过期样本不代表安全。优先检查受威胁自有房间的破口、关键建筑、安全模式、塔补给、维修和民用退避。确认问题立即按 §0 修复并复查。四小时是巡检周期，不是实时响应承诺。

## 2. 开发流程（按顺序）

1. **同步**：先核对 GitHub `main` 和游戏实际版本。用户开发会话会并行提交/部署；保留本地改动，需隔离时从已核对的远端提交开 worktree，不强推。
   - github.com 偶发 TLS 阻断：重试、`git -c http.version=HTTP/1.1`，或改用 api.github.com Git Data API 逐提交推送。
2. **改代码**：优先复用现有 station/strategy/manager 机制；新模块必须同时加入
   `deploy/core-modules.json`，否则 `build-core-payload.cjs` 不打包，线上表现为 `main.js` 引用了但模块缺失、静默空转。
3. **加测试**：`test/*.test.cjs` 直接 `node test/<name>.test.cjs` 运行（仓库根目录没有 package.json）。
   - 行为改动要有 VM/桩测试 + 负对照（把实现改回旧逻辑，测试必须失败）；纯约定可用源码 pin。
   - 全量：`for f in test/*.test.cjs; do node "$f"; done`。
4. **版本/变更记录**：改 `modules/main_mount.js` 的 version；在 CHANGELOG.md 顶部加同版本的一节（用户/日期/现场证据/改动）。
   `node test/changelog-integrity.test.cjs` 必须通过。
5. **部署**：
   - `node scripts/build-core-payload.cjs`；
   - Codex/MCP 用 `deploy_code` 先预览并核对线上/产物哈希和本次模块差异，再备份、上传、逐模块回读；确认受影响分片实际上报新版本且无新增异常。当前约定 shard3 的 bucket 须 **大于 3000**，shard2 低 bucket 本身不拦截。条件未到就先推经测试的代码，保留待发布事项给下一轮巡检。
   - `cd /mnt/d/Codes/Screeps && python3 tools/diff_live.py`（真实内容差异应只有本次改的模块；CRLF-only 差异是噪音）；
   - `python3 tools/deploy.py`（读 `~/.screeps_token`）；
   - 确认 `RUNTIME_PROFILE.version` 已变为新版本；优先用 `status` / `Memory.codeHealth` 回读，不必用 token 读取网页控制台。
6. **涉及线上状态**（Memory 配置、删旗/删配置、回收 creep）属于不可逆动作：先说明再执行；不要用破坏性命令绕过检查。

## 3. 项目机制要点

- **任务栈 LIFO**：`execLastTask()` 执行**最后一个**任务；`addTask(array)` 按数组顺序 append。
  需要 A→B 时压 `[B, A]`（最后元素先执行）。
- **Memory 分区**：
  - `Memory.rooms[roomName].stationSources / stationUpgrade / stationMineral / stationLab / stationCarry`；
  - `Memory.rooms[roomName].stationSources[*].carryCreeps` 是外矿补员需求的注册表；
  - `Memory.crossShardBuilds`（目标 shard，援建配置）；
  - `Memory.crossShardGarrisons`（跨 shard 驻守配置；`active:false` 或删除 key 即停派/停审计）；
  - `Memory.crossShardHauls`（出发 shard，跨 shard 资源运输任务）。
- **外矿**：`station_sources.js` 是核心。派兵/派车前核对路线、keeper 数、容器存量、`pathTime`；长途路线不得经过其他玩家**控制中**的房间（用 `/game/map-stats` 的 `owner0` 核对；user `"2"` 是 Invader NPC）。Invader 撤退、TTL、容器异物巡检等策略都在源码注释里有现场依据。
  Invader 各形态（含 raid/stronghold 强化倍率）与针对性 defenser、胜负判断见
  [references/invader-counters.md](references/invader-counters.md)。
- **侦察退役**：一次性 scout 确认情报已保存（跨 shard 交付则等相符回执）后就地退役，不专程回 Spawn。明确负责持续视野的虫洞 watcher、`moveto` 和防守前哨不套用；有后续任务、货物或强化的爬也不按 scout 强杀。
- **跨 shard**：
  - 每 shard `Memory` 隔离；creep 过虫洞**不会自动携带 memory**，由 `moveCrossShardByPath` / `submitCrossShardCreepMemory` 通过 InterShardMemory 传递。
  - 同名房间在不同 shard 上地形可以不同。由目标 shard 验旗位、地形和本地安全状态；出兵侧只验证新鲜授权与固定目的地标识，不能用自己的 `Game.map.getRoomTerrain(roomName)` 代验目标。在虫洞前仍校验实际 destination。
  - 路径 waypoint 是**出发侧虫洞格**；回程必须在目标 shard 动态找 `STRUCTURE_PORTAL`（按 `destination.shard`/`destination.room` 过滤）。虫洞 `destination` 只有 `{shard, room}`，没有坐标。
  - `strategy_crossShardHaul.js`：配置 `Memory.crossShardHauls.<targetRoom>`，字段 `originShard/sourceRoom(s)/targetShard/targetRoom/resource/amount/batch/path/delivered/inFlight/enabled`；batch 默认 1250（25 CARRY×50，50 部件上限），送达由 `crossShardHaulReceipt` 累加。
- **体型**：所有 body 必须 ≤50 部件且 spawn 开孵时能量**全部已在 spawn+extensions**。修路/搬运/升级等体型都有源码里的成本与配比注释；先读再改。

## 4. 线上 API 速查（screeps.com/api，头 `X-Token`）

- `GET /user/memory?shard=<shard>&path=X`：`data` 为 `gz:<base64 gzip>`，需解压；path 不存在为 null。
- `POST /user/console` `{expression, shard}`：异步，约下一 tick 执行，HTTP 不返回输出。
  - 表达式尽量短（约 850~1000 字符上限，长表达式会静默失败）；把结果写 `Memory.probeX` 再读回，用完 `delete`；写入/回读可能丢，需重试。
- `POST /game/map-stats` `{rooms, shard, statName:"owner0"}`：免视野查归属。
- `GET /game/room-objects?shard=&room=`：对象清单（`type/x/y/store/body/actionLog` 等；不要假设所有字段都存在，先打印原始 JSON）。
- `GET /game/room-terrain?shard=&room=`：不带 `encoded` 时返回 wall/swamp 点列表；带 encoded 形状不同，先看返回结构再解析。
- `POST /user/code`：部署 payload；`GET /user/code` 可拉线上模块做 diff。
- 实时排查优先写一次性 python（放工作区临时文件，执行后删除），不要在仓库留下脚本或 token。

## 5. 常见坑核对清单

- [ ] 新模块已加进 `deploy/core-modules.json`。
- [ ] body ≤50 部件；部件名来自常量变量，不是字面量大写。
- [ ] spawn 能量在 spawn+extensions 内够；孵化时长 = 3×部件数。
- [ ] task 栈顺序是 LIFO；跨 shard 任务不要把落地侧回程点追加为最后 waypoint。
- [ ] 跨 shard 的 Memory 不共享；目标侧回程虫洞要动态查找。
- [ ] `transfer/withdraw` 当 tick 读不到新 store；记账用意图量。
- [ ] 版本号 + CHANGELOG + changelog-integrity 测试一致。
- [ ] 部署前核对 GitHub 和线上内容预检；并行会话的版本可能更高。

## 参考

- Screeps 官方文档：https://docs.screeps.com/creeps.html、game-loop.html、simultaneous-actions.html、api/#Constants、api/#InterShardMemory、api/#StructurePortal
- 官方硬事实与快速 probe：`.qoder/skills/screeps-game-facts/SKILL.md`
- **分片差异与注意事项**：`.qoder/skills/screeps-shard2-shard3/SKILL.md`
  （shard3 = 成熟基地 14 房全 RCL8 / 20 CPU；shard2 = 主要发育方向 10 房 RCL6~7 / 250 CPU；
  代码部署全局生效，改动要按 20 CPU 的 shard3 验收）
- 工作区规则：`/mnt/d/Codes/Screeps/AGENTS.md`
