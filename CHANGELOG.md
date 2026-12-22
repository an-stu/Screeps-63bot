## v0.78.813 — 2026-12-23 T3RA 专项双怪高火力放行与抗伤阵型

- 现场 shard2/E56S26（中九房，4 巢穴）：2 只 T3 强化 Invader（`XGHO2` TOUGH + `XKHO2` 3RA，每只 120 远攻、合计 240/t）来袭时，`keeperInvaderSquadPlan` 因 `invCount < 3 && heal < 180` 跳过；中九房 `guardLegacy` 又因 `outerLairCount` 返回 false 交给传统派发，而传统 `trySpawnOuterDefenser` 在 `outerInvaderCount > 0` 时直接返回 null——三条路全落空，矿房撤退空等到自然 TTL。
- 放行规则改为按合计有效火力判断：合计 `attack+ranged` 有效 DPS ≥ 180/t 的 2 只小队也允许派 T3RA 专项（2 只未强化低火力 3RA 合计 60/t 仍拒绝），视野与无视野情报两条分支一致。
- 体型与部件顺序改为 `[TOUGH(GHO2)×5, HEAL×4, RA(XKHO2)×16, MOVE×25]`（强化 `{XGHO2:150, XKHO2:480}`）：TOUGH 盾在前吸伤、HEAL 居中、RA 深护、MOVE 垫底保移速。本地引擎 120 组/套件矩阵中，对 2×T3 远程、2×T3+XLHO2 奶、540/720 重奶小队均 100% 清场、最低血量 ≥87%、存活 XKHO2 RA 保持 16/16（原顺序 `RA>HEAL>MOVE` 会先把带矿 RA 打光）。
- 强化校验改为按爬 memory `squadBoostRes` 动态核对 XKHO2 RA 数与 XGHO2 TOUGH 数（旧在途无该字段回退原 20 RA/600 XKHO2），出兵时写入 `squadBoostRes`；`StationSources.keeperInvaderSquadBody()` 的 JS/TS 同步保持 `diff-core` 一致。JS `main` 源码同步（线上运行的是 TS 包，本次 TS 部署 `0.78.813-ts`）。

## v0.78.812 — 2026-12-23 修复修墙工往返换目标

- 零点巡检发现 shard2/E53S21 的 worker 在 (11,25) 与 (11,26) 间往返超过 40 tick，能量 850、目标 hits 80801 均无变化。跨过与 Storage 等距的边界后，寻路在墙体和内侧站位之间切换。
- 已分配的工作格在进入维修范围前保持有效，到达主房侧且可维修时仍就地工作。未分配站位的普通房保留原始按范围接近逻辑。JS 和 TS 均增加回归，未部署。

## v0.78.811 — 2026-12-21 修复中九房 Source Keeper 误判为 mixed 卡死 Invader 计时

- 现场 shard2/E56S26：5 人 Invader 小队（2×3RA + 3×5H，其中 2 只 XLHO2）两波均未派兵；`outerInvaderIntel` 每次只剩 `{units:[], mixed:true, until:null}`，operation `until:null` 一直不结算（第一波 `E56S26:78908268` 直到 78910160 才 expired-unconfirmed，第二波 `E56S26:78912075` 拖到 78913818）。
- 根因：`OuterInvaderDefense.observe()` 把常驻的 Source Keeper（带 ATTACK/RANGED_ATTACK 部件）和 Keeper Lair 都算作非 Invader 威胁 → `mixed=true`；`confirmedDeadline()` 对 mixed 直接返回 null，导致 `intel.until`/`operation.until` 丢失，`keeperInvaderSquadPlan` 也拿不到有效截止时间。`outerDefenseKeeperInvaderRa` 本就清场即回收，普通任务无 Invader 仍会途中回收。
- 改动：`strategy_outerInvaderDefense.js` 的 `observe()` 在 mixed 判定中排除 `owner.username === "Source Keeper"` 的 Creep 与 `STRUCTURE_KEEPER_LAIR`；玩家/Invader/其他塔与 core 仍按原规则判 mixed。新增 `test/outer-invader-operation.test.cjs` 回归：Keeper+Lair+Invader 的 `mixed=false`、`until` 与 operation 截止时间正确写入、Invader 到期后 operation 按 TTL 结算；负对照玩家在场仍 `mixed=true`。
- 说明：E58S26 的 T3RA 专项队仍要求 600 XKHO2 才能 boost（`StationLab.boostAble`），本次同时补足库存后下一波可直接走 `keeperInvaderSquadPlan()`。

## v0.78.810 — 2026-12-21 降低 init 阶段 CPU

- 线上计时（临时包装已还原）：shard2 `init` 稳态约 1.7-1.8 CPU/tick，其中 `ManagerCreeps.init` 0.82、`ManagerFlags.init` 0.24、`ManagerCrossShard.init` 0.26、`prepareNukeEvacuation` 约 0.20；偶发一次 `prepareNukeEvacuation` 内 14.3 CPU（init 总 15.7，随后 46 tick 复测最大 0.82，形态像 GC 停顿而非核弹扫描常态）。shard3 `init` 平均 0.75（Creeps 0.40、Flags 0.09、CrossShard 每 5 tick 0.07、nuke 0.07）。
- shard2 的 `taskDispatchThrottle` 恒为 false，`ManagerCrossShard.init` 原本每 tick 解析本片 12KB + shard3 7KB InterShardMemory；现在 shard2 也按 5 tick 错峰扫描入站任务（最多延迟 4 tick），其他分片节奏不变。
- `ManagerCreeps.init`：房间供电启用检查每 10 tick、`powerCreepsGenerateOps` 每 5 tick、死爬 `Memory.creeps` 清理每 5 tick；每 tick 的 creep 分组、任务兜底和受伤房标记保持不变。
- `ManagerFlags.init`：每个旗名只 `split("_")` 一次（取代 `getPrefix()`+`getRoomName()` 两次拆分），`nextPos` 直接读 `Memory.flags[name]`，不再逐旗调用引擎 `flag.memory` getter。
- 新增 `test/init-cpu.test.cjs` 覆盖上述节流与旗表行为。

## v0.78.809 — 2026-12-21 修复外矿反复寻路，复用路点索引

- shard2 在 tick 78911726 和 78911735 均观测到 E33S28 的路线刚刚重算。容器 (6,47) 已存在，预留容器的裁剪仍删除第一步，使首点 (8,46) 不再邻接容器。现在已有容器的路线保留第一步，未建容器仍可预留工位。对应回归连续 30 次检查只调用一次 PathFinder。
- 按解码后的路线数组建立分房坐标索引，供偏航归位、过边界及查沿线工地共享。路线替换后重新索引。途经房下一跳成功缓存 50 tick，失败下一 tick 重试。威胁、占位、工地和战斗走位继续实时判断。
- 修复铺路和完整性检查共用的邻路集合残留到其他主房的问题，改由本 tick 的 Room 对象持有。未改变外矿编制和出兵策略。

## v0.78.808 — 2026-12-21 降低 shard2 外矿维护的每 tick 尖峰

- 线上逐 tick 采样：shard2 均值 170-185/260、p90≈259、尖峰 300-350，6-9% tick 超过 260；主因是 shard2 经济 pass 每 tick 跑，11 个自有房每个 tick 都执行 `StrategyOuterHarvest.exec`，反复做 36 面外矿旗扫描、~72 条外矿路线维护和车队均衡（实测该函数约 60 CPU/tick，单次调用尖峰 30-80）。shard3（16-19/20，桶回升）保持现状。
- shard2 的 high-level 外矿调用按房间序号错峰到每 3 tick 一次（仍比 shard3 的 7/14 更勤）。`orderOuterMines` 与 exec 拆核前置循环在 `hasStopRemoteFlag`/`invaderCoreBlocks` 之前跳过已归属其他自有主房的旗，避免每房每 pass 重复扫描全部 36 面旗。
- `getOuterRoadPath` 的路径解码缓存改为按路线字符串跨 tick 复用（调用方只读），不再每 tick 为全部外矿重建 RoomPosition 数组；`placeOuterRoadSites` 的 home 邻路判定改为每次调用构建一次房间道路格集合，替代每格 16 次 `lookForAt`。新增 `test/shard2-outer-cpu.test.cjs` 覆盖上述四项。

## v0.78.807 — 2026-12-21 修复 dash() 控制台详情无法点击展开

- 控制台用 ng-bind-html（innerHTML）渲染 HTML，内嵌 `<script>` 不会执行；v0.35.0 的悬停/点击浮层因此全部失效。`dash()` 和 `dash("ROOM")` 的详情改回原生 `<details>/<summary>` 点击展开：房间附加上下文（Terminal/Power/OPS/角色/任务）、Modules & feature gates、单房的 creep 任务详情与资源表、任务表都直接写在 DOM 里，无需脚本。
- 悬停改为 `<summary title>` 原生提示快速预览摘要；表头不再显示无法点击的 ⓘ 标记，页脚提示改为点击展开。
- 新增 `test/console-dashboard.test.cjs` 在 VM 中执行 `dash()`，校验输出不含 `<script>`/内联事件、原生 disclosure 数量、详情内容、动态值转义与无 logUnsafe 时的纯文本降级；负对照为旧脚本浮层实现必失败。

## v0.78.806 — 2026-12-21 通用断供节能与防区配置

- 自有 RCL8 房间的 Terminal 停用、曾启用后消失，或与所有其他可用自有 Terminal 断连时自动节能。每 25 tick 复查连通性。首座 Terminal 尚未建成、全片仅有一个可用终端时默认不按断连处理。节能限制升级、反应、生产和日常修墙，保留控制器续命、施工和临近核爆防护。
- 本房插 conserve_房名 可强制 RCL8 节能，拔旗回到自动判断。room.memory.conserveWhenIsolated=false 可关闭自动判断，true 在缺少终端或同片无其他终端时也节能。
- 本房插 fortress_房名 启用加强防守。读取 flag.memory.safeZone（含 minX、maxX、minY、maxY）和 perimeterTiles（形如 [[10,11],[11,11]]），缺省沿用本房 meleeDefense 的防区和扇区墙点。无有效防区不启用。无旗时也可用 Memory.fortresses[房名] 同格式配置。
- 跨片驻守不再内置旧房路线。两片 Memory.crossShardGarrisons[房名] 可指定 safeZone、watchRooms、originRoute、landingRoute、muster、originExits、squareExits、landingExits。确认控制器不再归己方时通知来源片停派，单纯丢视野不触发。旧哨兵迁移和 raL6 控制房分别由 Memory.legacySentryRoom 和 Memory.raL6Control 显式指定。

## v0.78.805 — 2026-12-21 单旗撤资与独立确认

- 在己方房间放置 evacuate_房名，排除常规市场、自动补货和物资平衡。断网时保留防守运营并预装资源，恢复后清理可搬库存，优先运走强化剂和 Power，再按七日中位价及运费筛选能量买单。遇袭或撤离时暂停。
- 旗帜 Memory 记录 phase、goods、energy、sent、sold、lastSend、sale。可搬库存、在途货物、房间订单和孵化清空并连续核验至少 10 tick 后停在 awaitingConfirmation。必须在该阶段另行写入 confirmUnclaim=房名@emptySince 才能放弃所有权。新货或断线使确认失效。Tower、Spawn 和 Extension 战备能量不属于可转移库存。
- stopCrossShardAid 阻止旧援建配置自动恢复。W31N51 本次仅撤资，不授权 unclaim。

## v0.78.804 — 2026-12-21 断供房分期核防与节能

- W31N51 双仓 2000 tick 净减 91864 能量。启用 conserveWhenIsolated 的八级房每 25 tick 核对其他自有终端，断连时暂停非紧急升级、烧 Power、普通合成和新 Lab、Nuker、Power Spawn 施工。保留强化、电池解压、保级、抢修与日常塔防，连通后恢复。
- 断供要塞先修 18000 tick 内累计核伤并留 20 万余量，实验室提前 14000 tick，双仓不足十万时实验室提前 4000 tick。保留薄墙与外围维护，避免在无威胁时冲常规高墙目标。工人上限计入当轮已成功下单数量。

## v0.78.803 — 虫洞守卫先到岗再派节点巡逻

- 独立 1A1H 先在出发片集结等待安全窗口，过门后留在回程虫洞旁。巡逻旗 requirePortalPost 指向该岗，双方满编、就位、寿命充足且落点安全才开始派第二组。首人放行前复查，已通过则治疗继续跟进。
- 观察站持续监控，短暂丢视野时保留堵门状态，过期情报不能放行。

## v0.78.802 — 2026-12-21 双人巡逻待机与资源任务暂停

- W31N51 漏停 PB，按出兵房暂停 PB 与 Deposit 的建单、排队和孵化，撤销遗留任务旗，其他房间不受影响。
- 巡逻旗支持 waitPortal。预派一组 1A1H，持续封锁不再重复组队。落点十格内无攻击单位或仅一只低伤远程，持续观测 100 tick，双方紧邻虫洞并且满强化后按序放行。失去视野不放行。落地后互相靠拢、自保反击，保留节点巡逻。

## v0.78.801 — 2026-12-21 巡逻队过门前识别外围伏击

- W30N50 回放 78906355，四名近战在回程虫洞外 6–7 格等待，五 tick 后已经贴近，两名前排随后阵亡。2A2H 首次过门前，同一落点 10 格内至少两名武装敌军也判为伏击，单个敌人沿用 5 格。已开始过门的队尾仍按顺序跟进。
- 保留无战斗部件、远处单人、其他分片虫洞的负对照。

## v0.78.800 — 巡逻尾队进入内侧才结束跨房

- W30N52 回程末位治疗仍在边界时提前解除等待。记录保留到全员进入内侧，分别分配空位，三人已过界时可找回掉队者。

## v0.78.799 — 节点重生前提前巡防

- W31N52 重生后约 30 tick 再次被拆。按实际相邻房间通路提前预警，保留重生瞬间的短暂情报空档，避免队伍在途中反向。全员仍在出口同侧且受阻时允许重新选路。

## v0.78.798 — 观察站调度外围节点巡逻

- 观察站轮询 nodeWatch，巡逻旗 nodePatrol 约束通路。2A2H 按受击、敌人距离和节点状态移动，优先保持方阵，同波过界等齐队尾。不使用出巡成员放行援建，保留原接班调度。
- W31N51 使用外侧巡逻旗，停止两面南侧一体机旗的续派。

## v0.78.797 — 2026-12-21 四人队清边与观察站优先施工

- 末位治疗越界后独立向内侧让位。重建房可开启 observerFirst，优先建设爆区外 Observer 和 Extension，保留临近核爆、危墙和交战保护。pauseMineral、pauseDeposit 分房暂停采矿及新派工。

## v0.78.796 — 2026-12-21 多枚核弹在途时保住薄护墙和塔工地

- 巡检 W31N51 已升八级，第三、四枚核弹覆盖原有 Spawn 与塔。两面护墙仅余 1901 和 1701 血，先按实际血量保住低于 5000 的薄墙，避免按累计核伤排序时自然衰减消失。
- 在有其他带能量工人、核弹超过 1500 tick 且无薄墙急需抢救时，允许一名工人完成爆区外护墙工地，剩余工人继续核防。保留延后重建和撤离开关。

## v0.78.795 — 2026-12-21 稳定驻守后排站位

- W31N51 四名成员满血入房后，后排治疗为到达预定位置绕过已占旗位，又因离开搭档而被召回，导致就绪状态持续为假。保留入口优先级与占位检查，等价位置优先保留原前排及能贴身治疗两名前排的原治疗位。

## v0.78.794 — 2026-12-21 驻守尾队清边与主防强化物流

- W31N51 回放 78897719–78897757，四人队最后一名治疗在边界反复跨房。协同战斗时让边界治疗先进入内侧，窄口可由前排让位。
- 哨兵等强化时，安全区外 Extension 任务长期占满 carrier。保留原任务栈，塔没有待补任务时借用一名空手且未负责抢修的搬运工补充强化材料。

## v0.78.793 — 2026-12-21 四人驻守落地后绕过远敌

- 巡检 78897627–78897651，W30N50 仅剩远处一只 hydralisk，接班队仍反复折返集合。两列均已贴身、四人血量均至少 90%，敌人距全队超过六格且未蹲守虫洞时恢复行军，沿途避开火力和虫洞。
- 保留近敌、真实堵门及失散时的集合与协同交战，下一房入口仍须通过原有检查，不改变援建放行。

## v0.78.792 — 主防防贴墙拆/修塔减耗优化与要塞终端排空直灌 storage

- 在 `W31N51` 实时地图上跑通 11 场景多 tick 主防仿真（含 `30W XZH2O` 拆墙机 + 双 `transfuser`、贴墙滑步、西门支援、东门 `(45,28)`、友军挡格、双拆墙机分拆、`emergencyRepair` 与 `worker` 协同）：`wallDelta` 普遍降低 `43%–58%`（双拆墙机从 `-9000` 变为 **`+1400` 净回血**），11 场景塔修浪费 **`twRep=0`**。
- [strategy_meleeDefense.js](modules/strategy_meleeDefense.js)：
  - 新增 `isDismantlerCreep()`：非 NPC 敌方 `≥5 WORK` 或带 `ZH` 系列拆墙 boost 的单位**见敌即识别为威胁**，不再等第一锤砸墙进 `eventLog` 才启动主防与支援；
  - `intercept()` 对 `≤2` 格内逼近的 `WORK` 拆墙机提前占位贴防（不改变远距离 `ATTACK` 不诱离岗位的约束），且优先居中站位；
  - 放行 `_gateSupport` 支援哨兵在同扇区内跟随拦截移动敌军。
- [station_siege.js](modules/station_siege.js) & [station_tower.js](modules/station_tower.js)：
  - `StationSiege` 同步按 `isDismantleBody` 提前识别 `WORK` 拆墙机；
  - 新增 `isWorkerCovering(room, wall)`：当已有携带能量（`≥ WORK`）的 `worker` 负责维修且墙体未处于危急（`hits ≥ 20k`、`ttl ≥ 30`）时，塔的 `towerRepair()` 与 `emergencyRepair` 均跳过该 rampart，确保**有 `worker` 修墙时塔 100% 配合主防战斗/治疗**。
- [strategy_resourceBalance.js](modules/strategy_resourceBalance.js)：
  - `drainTerminal` 专属 carrier 只要 `terminal` 能量 `>50k` 且 `storage` 有空余就持续排入 `storage`（不再被 `tm.free < 100k` 闸门提前停下）；
  - 指派 `drainCarrier` 时优先选择空闲且距离 `terminal` 最近的 carrier。

## v0.78.791 — A2H2 四人队多 tick 竞技场仿真验证与战斗逻辑全面修复

- 搭建精确多 tick Screeps 战斗仿真（含 `XGHO2/XUH2O/XLHO2/XKHO2/XZHO2` 逐部件 `TOUGH` 减伤与反伤、同时结算攻击/治疗/移动冲突及 3 塔援护），覆盖 11 个实战场景（正面对决、风筝 `transfuser`、切后排奶妈、虫洞散落集结、前后排颠倒、`W31N51` 3 塔主防、`98%` 奶妈预奶、`2× hydralisk + 2× transfuser`、中途残血、`3A3H` 换班交接、`1A2H` 减员），实测由 `1 WIN / 2 LOSS / 8 TIMEOUT` 提升至 `6 WIN / 0 LOSS / 5 TIMEOUT`（其余 5 项均为无限空地风筝/逃跑追逐，零阵亡或重创敌军）。
- [team_raL1.js](modules/team_raL1.js)：
  - `runGateColumnSquad()` 修复双 `30A` 集火下的治疗分裂与轻伤奶妈自奶：按预计承伤与 `focusTank` 锁奶，双奶妈集中预奶同一承伤前排；移除会拆散配对邻接的后排跨位逻辑；
  - 新增 `reserved` 占位与 `plannedPos` 协同推进，消除双前排争同一格互卡（`2× hydralisk` 场景从永久卡死变为 `4/4 100% HP` 追杀）并保持两前排紧贴（避免左右分翼拖垮跨队治疗）；
  - 放宽配对间距至 `range ≤ 2`、移除 `<50%` 强行踢出小队阈值，并吸纳落单存活 `ATTACK`（`loneAttackers`）与 `HEAL`（`loneMedics`），确保 `3A3H` 交接与减员时不断档；
  - 新增目标移动跟踪（紧咬后撤 `transfuser/hydralisk`）、双 `30A` 破 `TOUGH` 残血前排后撤喘息、以及 `inRangeCnt` 优先集火。
  - `landingSquareRally()` 接战中放宽续战条件（`≥35%`）防止中途切逃跑白挨打；`1A2H` 减员后不再永久逃跑；撤离避开边框墙防相互卡死并分配 `claimedFlee` 避免撞格。
  - `assistSquadAsHealer()` 修复仅检查 `allies[0]` 的相邻预奶 bug，并避开虫洞格。
- [a2h2-squad-combat.test.cjs](test/a2h2-squad-combat.test.cjs)：新增双 `30A` 锁奶/轻伤奶妈预奶、接战续战、`assistSquadAsHealer` 相邻预奶回归断言。

## v0.78.790 — crossShardGarrison 落单治疗继续跟随小队支援战斗不挂机（仅推送未部署）

- [team_raL1.js](modules/team_raL1.js)：
  - 新增 `assistSquadAsHealer()` 并接入 `garrisonSoloCombat()`：纯 `HEAL` 爬配对阵亡后不再原地发呆，优先自保（`<65%` 自奶），否则贴身跟随并跨队治疗本房受伤/承伤的友方战斗爬；若本房已无友军则在敌军 `≤5` 格内主动后撤风筝。
  - `runGateColumnSquad()` 额外吸纳队内落单存活的 `HEAL`，一起参与跨队治疗并跟随剩余前排推进。
  - `travelPair()` 落地重聚时若原配对阵亡，落单 `HEAL` 自动改跟同波其余存活前排。
- 仅同步 GitHub，与 `v0.78.786–0.78.789` 等待攒批部署。

## v0.78.789 — 扩充要塞房主防 T3 并纳入常用 LH 修墙/建造化合物囤料（仅推送未部署）

- [strategy_resourceBalance.js](modules/strategy_resourceBalance.js)：按 `shard2` 全局余量进一步抬高要塞房 `EMERGENCY_DEFENSE_BOOSTS` 并保持只进不出：`XUH2O: 18000`、`XGHO2: 6000`、`XZHO2: 9000`、`XLHO2: 12000`、`XKHO2: 6000`，新增 `XLH2O: 12000`、`LH2O: 6000`、`LH: 12000`（实测 `W31N51` 的 `XLH2O/LH2O` 原先为 `0`，而全局库存分别为 `53k/13.5k/320k`）。
- 同步更新 [fortress-terminal-recovery.test.cjs](test/fortress-terminal-recovery.test.cjs)。仅同步 GitHub，等待攒批部署。

## v0.78.788 — 完善四人队过虫洞顺序、方阵正反面朝向与前排换位保护

- [team_raL1.js](modules/team_raL1.js)：
  - 过虫洞按槽位严格排序（`0→1→2→3`）生成 `portalCrew.names`，杜绝乱序导致 `slot !== tag.slot` 永久卡门，确保快速一个一个按「攻-奶-攻-奶」依次过门；
  - 新增 `squareSlotsForTarget()` 用平方欧氏距离排布 `2×2` 方阵站位，消除斜向切比雪夫平局，确保两只 `ATTACK` 始终占朝向敌军的前排两格、两只 `HEAL` 始终紧贴后排两格；
  - `runGateColumnSquad()` 增加前后换位保护：若 `medic` 意外比配对 `attacker` 更靠近 `focus`（`range ≤ 2`），立刻对换位置让前排顶在前面；
  - `landingSquareRally()` 补刀宽限：敌方 `HEAL ≤ 2000 HP` 且全队 `≥ 50%` 时继续集火斩杀不中途撤退。

## v0.78.787 — A2H2 四人队出虫洞后远离敌方集结 2×2 方阵再协同接战（仅推送未部署）

- [team_raL1.js](modules/team_raL1.js)：
  - 新增 `landingSquareRally()`（仅对 `landingRoom` 的 `A2H2 gateColumn` 四人队生效）：发现虫洞房有敌军蹲门时，全队立刻绕开传送门/边界与敌方攻击圈，快速向远离敌军的安全 `2×2` 方阵点集结（前排两只 `ATTACK` 面向最近敌人、后排两只 `HEAL` 殿后并沿途互疗），不再出现两只先出被单抓或两只滞留分兵。
  - 一旦四人齐聚成紧凑 `2×2` 方阵且血量健康（`≥70%`），通过 `runGateColumnSquad(..., corridorMode=true)` 统一集火敌方 `transfuser`、跨队互奶协同清场后再北进。
- 与 `v0.78.786`（过门前落点检查）互补，实测 `shard3` 下一波 `wave 84988920` 正在 `W31N55` 完成孵化。

## v0.78.786 — 2026-12-21 驻守四人队首名成员过门前检查落点

- W30N50 回放 78894385–78894391 显示两只强化近战封住回程虫洞，首名前排落地后在队伍集合前死亡。目标片观察到对应虫洞五格内有攻击能力的敌爬时，2A2H 在源片等待。敌人远离后解除，丢视野短暂保留告警。
- 已开始过门的队列仍按原顺序放行，避免前排与治疗分离。侦察和援建安全检查不变。仅推送 GitHub。

## v0.78.785 — 定期清理失效建筑缓存与修复 worker 反复切换 repair 目标

- [station_upgrade.js](modules/station_upgrade.js)：`update()` 校验缓存的 `container`/`link` 是否存活、同房且有效，失效即删除并重新发现；`link` 无容器时也按控制器 `range ≤ 3` 兜底重绑，避免升级位 link 被炸重建后长期指向旧 ID（用 `[0]` 兼容无 `.head()` 环境）。
- [station_carry.js](modules/station_carry.js)：`update()` 在 `centerLink` 失效或不存在时删除旧 `stationCarry.link`，重选时过滤 `isActive()`。
- [station_sources.js](modules/station_sources.js)：`update()` 校验缓存 `container` 的类型、房间与相邻关系。
- [station_work.js](modules/station_work.js)：`recoveryRepair()` 正在修建关键建筑（`link/spawn/tower/storage/terminal`）时不再打断去修墙；新增 `room._recoveryWallClaims` 让多 worker 一人一面不扎堆；薄墙粘性阈值从 `20k` 放宽至 `50k`（修复刚修过 `20k` 就立刻切走导致反复横跳的问题）。
- 新增单测 [structure-cache-refresh.test.cjs](test/structure-cache-refresh.test.cjs)，与 `v0.78.784` 一并部署。

## v0.78.784 — 要塞房专属 terminal→storage 搬运 carrier 与 worker/upgrader 双上限 3（仅推送未部署）

- [strategy_resourceBalance.js](modules/strategy_resourceBalance.js)：启用 `meleeDefense.enabled === true` 的要塞房在 `terminal` 空位 `<100k`、能量 `>50k` 或 `XUH2O > 3k` 且 `storage` 有空余时，固定指派 1 只 `drainTerminal` 专属 `carrier` 持续将 `terminal` 多余能量/超额 T3（如 `XUH2O`）搬空到 `storage`，不受 `HiveNeedToFill` 与 `_balanceTerminalResource > 5` 打断，完成后自动释放回归普通物流。
- [station_defense.js](modules/station_defense.js) / [strategy_highLevel.js](modules/strategy_highLevel.js)：为 `shard2/W31N51` 新增 `maxWorkers: 3`（与 `maxUpgraders: 3` 对称，`workerTarget` 由 `4` 收至 `3`），避免能量囤满后 `workerStorageCap` 跳至 `5` 爆孵过多 worker。
- 仅同步 GitHub，等待攒批部署（线上已先将 1 只空闲 carrier 指派为 `drainTerminal` 立刻启动搬运）。

## v0.78.783 — W31N51 终端紧急排空、upgrader 限 3、W31N50 节点守卫禁扩 4

- [strategy_resourceBalance.js](modules/strategy_resourceBalance.js)：当 `terminal` 空位 `<30k` 且 `storage` 空位 `≥30k`（且 `terminal.energy > 100k` 或 `XUH2O > 3k`）时，不再被 `HiveNeedToFill` 挡住内部平衡，优先把多余能量（`>50k`）与超额储备（如 `XUH2O`）立刻排入 `storage`（解决 `W31N51` 终端 `298,350/300,000` 堵死买能/收发的问题）。
- [station_defense.js](modules/station_defense.js) / [station_upgrade.js](modules/station_upgrade.js)：为 `shard2/W31N51` 新增 `maxUpgraders: 3` 上限，避免 `storage` 灌满后爆孵大量 `upgrader` 挤占运营。
- [team_raL1.js](modules/team_raL1.js)：`nodeWatch()` 支持 `flag.memory.noNodeExpand === true` 跳过 4 席临时扩编，将 `W31N50` 严格控制在 2 只。

## v0.78.782 — 2026-12-20 四人驻守跨房接班

- W30N50 → W30N51 回放 78893002–78893031 显示两名前排过界后阵亡，两名治疗滞留。对已按双列行军的 2A2H 开放与 1A1H 一致的安全绕行和跨界重聚，两个治疗同 tick 分配不同出口格。
- 保留同组齐员、强化完好、敌控房、敌塔、敌方 Power Creep 和落点危险检查。普通四人方阵及民用队伍不放行。shard3 bucket 未达部署线，先入库。

## v0.78.781 — 2026-12-20 节点四远程增援

- W30N51 两名守卫被击杀后，四只远程持续攻击节点。分房 raL1 驻守区发现至少四只有效远程时，主旗补临时席位到四只，取消第二席的血量限制，按旗帜 nodePriority 排序。无四远程持续 50 tick 后恢复原编制，失去视野最多保留 150 tick。
- 援兵共享旗帜、独立计算在途和接班。要求全 T3 后出发，落地后在节点附近安全格结成四人方阵，统一移动、集火与互疗，缺员或近战逼近时重新集结。

## v0.78.780 — 2026-12-20 校验警戒区补给路径

- W31N51 容器位于安全矩形内但墙体隔断，原生寻路只返回部分路线。断供时检查路径终点，跳过不可达储备和填充目标，允许取未预留实验室超过 1000 的能量。

## v0.78.779 — 2026-12-20 驻守断供时保留塔能量

- 巡检发现 W31N51 双仓空、矿工避险，安全区容器仍有 1518 能量。空闲搬运工可取安全区 Link 和容器补给，避开抢修已占用的能源。
- 双仓断供时停止对无法破防的目标发起试射，保留有效集火、治疗和抢修，不改变用户塔修开关。

## v0.78.778 — 节点驻守分站与按血量增援

- 远程 keeper 跨房先到旗帜，绕过其他爬，过境不追敌。驻守优先站可走的近节点旗位，交班避开边界和已占格，节点迁移后跟随新位置。
- 第二面 raL1 旗设置 memory.nodeReserve=true 时，仅在可见节点 hits > 1300000 时下单。主旗照常接班，血量回落不撤销在途或在岗爬。

## v0.78.777 — 跨片节点守卫在途去重

- 分房派发前检查出生片同旗孵化、强化或在途的守卫，已有接班人则确认请求，不重复占用 Spawn。不同旗仍独立出兵。

## v0.78.776 — 已领工地的工人参与核防

- 重建房双仓齐备后，仍在执行普通施工的本房工人按主防排序优先修核防和即将衰减的薄墙，保留工地任务。保留延后核防开关和关键护盾工地优先级。

## v0.78.775 — 断供时恢复 Link、强化和核防维修

- W31N51 两仓无能量时，矿区 Link 已满却等待容器积累。双仓不足 2000 时允许就绪的矿区 Link 直接发往空中央 Link。要塞断供时允许从空闲实验室补充等待强化所缺的能量。
- 核防期间先保塔、Hive 和降级安全，再让一名空闲工人领取最多 500 能量修核防。核弹还剩 1500 tick 以上时，重建房爆区外低于 5000 血的薄墙优先防衰减。按授权在 shard3 bucket > 3000 时部署。
- 中立节点远程守卫优先集火拆节点者，规避近战，不追远处诱饵。交接重叠时按年轻守卫续班。跨片 _keeper 旗可用 memory.spawnRooms 指定可用出生房，按空闲 Spawn 和能量排序，每房每 tick 最多一单，保留一个空闲 Spawn 和 2000 能量。

## v0.78.774 — 中立房 _keeper 一体机防守爬默认贴近 terminalNode 驻守（仅推送未部署）

- [team_raL1.js](modules/team_raL1.js)：`Creep.prototype.raL1()` 中，当 `_keeper` 旗帜所在房间无敌方控制（`!controller?.owner`）且存在 `terminalNode` 时，无敌情空闲时默认 `tarPos` 自动指向该 `terminalNode`（`range: 1`），节点被拆后随机重生在新位置无需手动挪旗。
- 同步将线上 `W30N51`/`W31N50`/`W31N52` 的 `raL1`/`raL7` 旗帜贴近各自当前 `terminalNode`。仅推送 GitHub，等待攒批部署。

## v0.78.773 — 四人接班队通过狭道，核防工地允许施工

- 2026-12-20，回放确认 W30N51 两列前排在 (4,33) 和 (5,34) 间持续对穿，治疗无法跟上。在目标片最后一段安全通道，四人满血、无疲劳、两前排相邻且有治疗脱节时，按相邻顺序跟随前排向出口走一步。遇敌、跨界及正常成对行军不变。
- W31N51 的 Storage 和 Factory 护墙消失后，工地被核爆区普通建筑过滤规则拦住。允许在已有核心建筑上修建防核护墙，保留显式延后施工和 Extension 例外。无可建工地时让工人继续修墙。
- 更新既有市场测试中的普通升级房 12 万能量断言，兼容此前新增的要塞分支。仅发布本次驻守与恢复修复，v0.78.772 的独立旗帜换班仍待集中部署。

## v0.78.772 — 修复跨 shard _keeper 旗帜写死 spawnTime+1400 导致换班空档（仅推送未部署）

- [team_raL1.js](modules/team_raL1.js)：`execSpawnCrossShard()` 对 `_keeper` 常驻旗帜改为按在岗爬实时 TTL 提前换班（默认 `travelLead = 750t`）：
  - 在岗爬 `TTL ≤ 750` 且 `elapsed ≥ 300` 时立即发单，并记录 `replacedFor = live.name` 防每 tick 重复发单；
  - 战损早死（`!live && creepName && elapsed ≥ 800`）与兜底超时（`!live && elapsed > 1400`、`live.TTL ≤ 200 && elapsed ≥ 700`）自动重试；
  - 实测修复 `shard2/W31N50`、`W31N52`、`W30N51` 三处 `raL1`/`raL7` 原每次换班 `~350–450t` 的无守军空档。
- 仅同步 GitHub，等待攒批部署（线上 `W31N50` 当班 `raL1` 已先手动提前触发补单消除当前空档）。

## v0.78.771 — 要塞房 XUH2O 囤料目标提至 12000

- [strategy_resourceBalance.js](modules/strategy_resourceBalance.js)：`EMERGENCY_DEFENSE_BOOSTS.XUH2O` 从 `9000` 提至 **`12000`**（约 10× 满编 `37A meleeSentry`），同步更新 [fortress-terminal-recovery.test.cjs](test/fortress-terminal-recovery.test.cjs)。

## v0.78.770 — 终端恢复后要塞房高额囤料：主防 T3 扩仓、禁外流、能量尽量囤满（仅推送未部署）

- [strategy_resourceBalance.js](modules/strategy_resourceBalance.js)：
  - 提升要塞房（`meleeDefense.enabled === true`）紧急调拨目标：`XUH2O: 9000`、`XGHO2: 3000`、`XZHO2: 3000`、`XLHO2: 6000`、`XKHO2: 3000`（发送方仍保留 `900` 缓冲，走 `freightBudget`）；
  - 种子能量触发抬升为 `targetTmE < 5000 && total < 50000`、单笔最多 `15000 E`；
  - 普通平衡禁止将要塞房的主防 T3 与能量往外调出，确保囤料只进不出。
- [strategy_market.js](modules/strategy_market.js)：`autoBuyLowRclEnergy()` 新增 `fortressEnergyTarget(room)`，按 `storage + terminal` 剩余容量尽量囤满能量（预留 `100k` 给 boost/矿物/终端周转，上限 `1.15M`），要塞房直购单笔上限从 `25k` 提至 `100k`。
- 仅同步 GitHub，与 `v0.78.769` 攒批等待部署。

## v0.78.769 — 特殊防守房有驻守时保持正常运营（仅推送未部署）

- [station_defense.js](modules/station_defense.js)：新增 `hasActiveGarrison(room)`（命中 `CrossShardGarrison.keeperStatus(room)?.ready` 或本房在场 `crossShardGarrison` 至少含 `1` 武装 + `1` 治疗活爬时为 `true`）。当房间有驻守且非 `StationSiege` 破墙/非核弹撤离时，`safeZoneAlertActive()` 返回 `false`，不再暂停矿工/搬运/升级补员，也不再把民用爬锁回 `safeZone`。无驻守时仍维持原有保护。
- 仅同步 GitHub，等待攒批部署。

## v0.78.768 — 修复 A2H2 驻防小队面对 2A2H 敌军时前后脱节、原地不打的问题

- [team_raL1.js](modules/team_raL1.js)：
  - 线上实测 `shard2/W31N51` 已有 6 只满 T3 `A2H2`（`3A3H`）站在 `zGeneral` `2A2H` 旁 2–6 格却未发起合击：原因是 `gateColumn` 复用了面向单队 `A1H1` 的 `runGatePair`，触发 `pinned` 锁死后队、`clustered`/`melee.length===1` 禁追、`pressed>=2` 撤退及 `jointGateTarget` 遇 `ATTACK` 返回空。
  - 新增 `runGateColumnSquad()`（仅对本房 `≥2` 组健康相邻 `A2H2` 小队生效，不改 `A1H1` 行为）：统一集火敌方 `HEAL`（`transfuser`，避免接近时白吃 `30A` 反伤）→ 武装目标 → 其余目标；所有奶妈跨队优先奶残血/贴身承伤前排；前排统一推进贴脸，不再把后排钉死在旗帜上。

## v0.78.767 — 终端节点恢复后要塞房优先调拨主防 T3 并大量买能（仅推送未部署）

- [strategy_resourceBalance.js](modules/strategy_resourceBalance.js)：为启用 `meleeDefense.enabled === true` 且连通（`Utils.terminalLinked`）的房间新增紧急主防补给优先级：
  - 优先调拨 `XGHO2:180`、`XUH2O:2220`、`XZHO2:600`（不再受普通 `3×3000=9000` 平衡线限制；发送方保留 `900` 缓冲，实测 `shard2` 多座 RCL8 可立即供料）；
  - 当要塞房 `terminal` 能量 `<2000` 且总能量 `<20k` 时，先从连通房发 `5000 E` 种子能量用于 `market.deal` 付运费。
- [strategy_market.js](modules/strategy_market.js)：`autoBuyLowRclEnergy()` 中，启用 `meleeDefense` 的要塞房（`credits >= 50M`）能量目标抬升至 **`300k`**；当要塞房或 `<50k` 饥饿房的 `terminal` 已连通且有 `≥1000 E` 底火时，直接 `Game.market.deal` 价格合理（`≤max(avg×1.35, 100)`）的连通能量卖单加速恢复。
- 仅同步 GitHub，等待攒批部署。

## v0.78.766 — 新增无强化 20RA/25M/5H 一体机旗帜前缀 raL7（仅推送未部署）

- 现有 `raL3` 为 `20RA/25M/5H` + `raBoost3()`（`KO:150`），无对应不 boost 档位。
- 在 [team_raL1.js](modules/team_raL1.js)、[main.js](modules/main.js)、[station_defense.js](modules/station_defense.js) 新增 `raL7` 前缀（复用 `raBody3` = `[20RA, 25M, 5H]`，**不传 boost**，支持同 shard 与 `crossShard`）。
- 仅同步 GitHub，等待攒批部署。

## v0.78.765 — 战后补塔和 Hive 允许从中央 Link 和源容器少量取能

- 2026-12-20，W31N51 战后 Storage 和 Terminal 都为空，矿区容器装不满运输爬，中央 Link 有存量，补能任务却持续取消。无战斗且双仓零能量时，Hive 和塔的空车取能允许从未被预约的中央 Link 或至少 200 能量的矿区容器取货。普通运输保留整车门槛。仅部署战后恢复修复。

## v0.78.764 — 受袭时保护核心护墙并保留塔能量

- 2026-12-20，W31N51 的新核弹落点紧邻 Storage，警戒维修要求站在更靠近 Storage 的位置，导致核心旁的 worker 无法修复。目标和工人均在安全区内且射程足够时，允许维修 Storage 本格及相邻护墙。外围墙仍要求内侧站位。
- 低于 1 万库存且受击墙按当前伤害可维持超过 1500 tick 时，塔保留能量用于战斗与治疗。警戒补给沿用配置的补塔阈值。仅部署防守修复。

## v0.78.763 — 无驻守旗时释放侦察预留的孵化位

- 2026-12-20，W31N51 删旗停派后，侦察查询仍返回 W30N51，导致本地 worker 补员长期让位。现在补员和实际侦察共用旗帜与援建条件。无旗或尚缺首个本地工人且正在援建时不占用孵化位。保留删旗停派。官服仅发布此驻守修复，外矿让路改动留在 GitHub。

## v0.78.762 — 外矿 carrier 低能量容器单调让路（杜绝换位与堵路，仅推送未部署）

- [station_sources.js](modules/station_sources.js)：新增 `outerCarryYieldToLoader(creep, container, task)`，接在 `outerCarryShouldHold` 之后、`!this.pos.isNearTo(container)` 之前。
  - 当同源 `range <= 6` 内多只正在执行 `harvestEnergyOuterCarry`（`lastTask()`）的 carrier 争抢同一容器且 `container.store.energy <= 前序车辆剩余容量总和` 时，按严格单调序（已贴身 → 已装能量多 → 名字字典序小）让后车通过 `outerCarryHoldOffRoad()` 退至道路外 `2~4` 格独占待命格；能量充足时正常并行装货；带部分能量的让路车仍正常累加 `carryWait`。
- 更新 [outer-carry-dock.test.cjs](test/outer-carry-dock.test.cjs) 覆盖 5 组让路/防抖/并行/避路断言，全部相关单测通过。**仅同步 GitHub，攒批部署。**

## v0.78.761 — 修复 boostCreep 同 tick 误判回收并收紧强化防守寿命回本门槛

- **根因定位（`shard2_78873711_2` `XKHO2: 796→196→792`）**：
  - `station_lab.js:192` 在 `lab.boostCreep(this, boostCnt) == OK` 后**同 tick 立即 `execLastTask()`**；由于引擎在下一 tick 才更新 `creep.body[i].boost`，下一任务读到未生效的旧 `body`，误判为 `xkho2Count < 20` 并在 `TTL≈1490` 原地送去 `recycleCreep`（回收 `596/600 XKHO2`）。
  - 修复：[station_lab.js](modules/station_lab.js) 改为 `this.popTask(); return;`（留到下一 tick 生效后再执行任务）；同时在 `outerDefenseKeeperInvaderRa` 与 `OuterInvaderDefense.run` 中跳过 `boostDoneTime === Game.time` 当 tick 的强化校验。
- **强化防守寿命回本门槛（依据最后一次视野计算的 `until` 与 `expireAt`）**：
  - [station_sources.js](modules/station_sources.js) `keeperInvaderSquadPlan()`：未知 TTL 一律不派；寿命取 `intel.units.until` 与 `outerInvaderSeen/outerRetreat.expireAt` 的最小值；`travel` 取房内全部源点最大值；要求扣除孵化(`150`)+boost(`50`)+最远赶路+战斗(`30`)后仍能挽回 **`≥600t`** 采矿时间（如 `E56S26` 需 `>962t`，此前 `612t` 残余波不再盲派）。
  - [strategy_outerInvaderDefense.js](modules/strategy_outerInvaderDefense.js) `dispatch()`：同样对 `expireAt` 取小；T1 廉价强化（`KO`/`LO`/`UH`/`GO`）要求额外 `300t` 余量，T2/T3 要求额外 `600t` 余量。

## v0.78.760 — 全面补齐普通外矿 Invader 防守矩阵（无强化优先 + 强化后即 directRecycle）及 shard2 RCL8 常驻升级刷 GCL

- **普通外矿 Invader 全覆盖（[strategy_outerInvaderPlan.js](modules/strategy_outerInvaderPlan.js)、[strategy_outerInvaderDefense.js](modules/strategy_outerInvaderDefense.js)）**：
  - 保留原有全部 Tier 1 方案不动，新增 `oipGeneralSquadCandidate()` 覆盖其余 `2..5` 只外矿 Invader 小队（经 `vlab` 真实 `@screeps/engine` 20 场压测标定）：
    - 无纯远程风筝怪（仅近战/混编/治疗）：无强化 `[25M, 22A, 3H]`（`5010E`、0 化合物），实测对 `Y1+2H3(480 heal/t)` `37t` 胜、对 `Y3+4H3(960 heal/t)` `11t` 胜；
    - 含远程风筝怪、无 TOUGH 强化且治疗 `≤180/t`：无强化 `[20RA, 25M, 5H]`（`5500E`、0 化合物），实测对 `2R0+2H0(120 heal/t)` `39t` 无伤胜、对 `Y0+R0+3H0(180 heal/t)` `92t` 无伤胜；
    - 重治疗 / 强化远程小队：按最低成本强化档位自动选型 **`KO` → `KHO2` → `XKHO2` → `XKHO2+LHO2` → `XKHO2+XLHO2`**（实测廉价 T1 `KO` 即可赢下 `2R3` `14t`、`R0H3` `19t`、`2R1+3H1` `47t`、`Y1+R1+3H1` `50t`；`20RA(XKHO2)+5H(LHO2)` `25t` 无伤清满配 `2R3+3H3`；`22RA(XKHO2)+3H(XLHO2)` `28t` 胜 `Y3+R3+3H3`）。
  - 所有强化防守爬**一律不传 `requireFullT3: true`**，挂 `directRecycle: true` + `requiredBoostRes`，未接战前校验强化是否齐全（否则原地回收）；**清场 / 退队后零静默等待立即回主房 `spawn.recycleCreep`**（绝不驻守烧化合物）。
  - 若房间容量不足、缺少对应化合物或剩余 TTL 不划算 → 正常 `hold`（`insufficient-boost` 等）等待 Invader 自然消失。
  - `chaseRanged: true` 复用已验证的 `low_att_in3_r2`（集火 3 格内低血攻击手 + `range 2` 追击）。
- **shard2 RCL8 持续升级刷 GCL（[station_upgrade.js](modules/station_upgrade.js)）**：
  - `shard2` 上 RCL8 房移除 `ticksToDowngrade < 80000` 门控，常驻 **1 只** `[8M, 15W, 2C]` 贴合引擎 `CONTROLLER_MAX_UPGRADE_PER_TICK = 15 e/t` 上限（不叠第 2 只避免浪费能量与 CPU）；`shard3` 保持原逻辑不变。
- **跨 shard 驻守严格由旗帜控制（[team_raL1.js](modules/team_raL1.js)）**：
  - 移除无旗帜仍凭 `Memory.crossShardGarrisons[room].active` 持续派兵与自动建旗逻辑（此前 `shard2/W31N51` 删旗后 `Memory.crossShardGarrisons.W31N51.active` 仍为 `true`，导致 `shard3/W31N55` 继续派兵）。
  - 现在**只有目标 shard 房间存在 `crossShardGuard_<ROOM>`（或 `_1A1H` / `_2A2H` / `_A1H1Team` / `_A2H2Team` / `_InRoomA1H1Team` 后缀）旗帜时**才置 `open/prepare=true` 并派侦察/驻守；删旗即停（不写死房间名）。

## v0.78.759 — 修复中九房撤退无视野时无法派 20RA(XKHO2) 及 dispatch 抢先拦截

- 线上实测 `shard2/E56S26` 在全员撤退后 `Game.rooms.E56S26 === undefined`，且 `OuterInvaderDefense.dispatch` 会在 `trySpawnOuterDefenser` 之前拦截并返回 `{handled: true}`。
- `keeperInvaderSquadPlan()` 补齐 `!harRoom` 盲房分支：直接读取 `Memory.rooms[targetName].outerInvaderIntel`（忽略中九房因 `keeperLair` 置位的 `mixed: true`，仍校验 `!unknown`、无近期 `invaderCore`、`aggCount >= 2`、`invCount >= 3 || heal >= 180`、TTL 回本门槛与 `boostAble`）。
- `trySpawnOuterDefenser()` 中 `keeperInvaderSquadPlan` 判定提前到 `OuterInvaderDefense.dispatch` 之前。

## v0.78.758 — 中九房重治疗 Invader 小队专项 20RA(XKHO2) 与快速直接回收（directRecycle）

- **vlab 真实 `@screeps/engine` 16/16 全胜实测（针对 `shard2/E56S26` 实时五人队：`2× 2T/5M/3R` 1000 HP + `1× 5H/5M` + `2× 5H(XLHO2)/5M`）**：
  - 近战（`21A/4H` / `25A/0H`）全部被 `flee(3)` 风筝（0 击杀）；未强化 `20RA/5H` 打不动 `540 heal/t`（0 击杀）；`15RA(XKHO2)/10H` 僵局。
  - **`20RA(XKHO2)/5H/25M` + 集火 3 格内低血攻击手 + `range 2` 追击**（`low_att_in3_r2`）：**16/16 胜率 100%，12~19 tick 无伤（5000/5000 HP）清场**，包括 3×`XLHO2`（`720 heal/t`）极限场景；对比旧 `repo_kiter` 在东侧开局被拉扯至 `73t` 提速 **5×**。
- **新增专项逻辑（[station_sources.js](modules/station_sources.js)）**：
  - `keeperInvaderSquadPlan()`：仅在中九房（SK）且存在 ≥3 只或治疗总量 ≥180/t 的 Invader 小队、无塔/墙/core、`cap >= 5500`、`StationLab.boostAble({XKHO2:600})` 且剩余 TTL 足够覆盖孵化+boost+赶路+回本余量（`>150+travel+320`）时触发，每房最多同时派 1 只（跨 spawn/boost/在途全程去重）。
  - `outerDefenseKeeperInvaderRa()`：未接战前校验必须满 20 个 `XKHO2` RA（否则原地直接回收）；在途若目标房已无 Invader 立即原地回收；清场后**零静默等待**立即走 `directRecycle`。
  - 注：传给 `StationLab.generatorBoostResTask` **不带 `requireFullT3: true`**（避免 5H/25M 未带 `X` 强化被 `station_lab.js:146` 误回收）。
- **回收机制优化（[prototype_creep.js](modules/prototype_creep.js)）**：
  - 核对引擎源码 `recycle-creep.js` → `_die(target, 1.0)` 与 `unboost-creep.js`：直接 `spawn.recycleCreep` 在 `TTL > 750` 退回更多 `XKHO2` 与能量且 0 lab 冷却（`unboost` 锁单座 lab `5,700t`）。
  - `directRecycle` 标记将 `unboost` 阈值从 `700` 下调至 `500`（`TTL >= 500` 一律直接回收），并让跨房返回直接奔主房 `spawn`。
- **新增单测**：`test/keeper-invader-ra.test.cjs`。

## v0.78.757 — 优化全外矿（含中九房）carrier 动态体型与需求计算（合入 v0.78.756 之上）

- 用户 2026-12-19：同步至 `v0.78.756`（`9e4fc24`），保留其 `outerDockStage` / `outerPaverPlan` / `outerPaverBody`，叠加经 `vlab` 四组 2500t 对照实验（`v23`–`v26`）验证最优的 **`v24`** 动态需求与体型优化：
  - `getOuterHarCarrierBuildBodyConfig(energy, maxPart, targetCarry)`：按需求缩 `2W` 修路搬运体型，同时保留两参调用满编语义；`needsBuilder` 分支传入 `carrierTargetCarry`。
  - `outerCarrierDemand()`：缓存 `data.sourceCap`，无视野按 `sourceCap/300` 计算（消除盲房 `+20~33%` 虚高）；计入 `+4t` 装卸周转余量；中九房 `keeperSource` 计入 `+1.5 e/t` Keeper 墓碑/掉落收益。
  - 车队均衡与防翻倍：`carrierTargetCarry` 系数 `1.1 → 1.05`，`margin` 收紧为 `min(4, ceil(carrierCarryParts/8))`，`backlog` 门槛抬至 `max(1800, round(tripCap*1.2))`。
- **vlab 四组实测（`t>=1000`，`v24` 全面最优且 0 战斗死亡）**：总采能 `87.10 → 91.71 e/t`（`+4.61`），扣维护费净采 `66.88 → 69.90 e/t`（`+3.02`），`W1N6=100.0%`、`W2N5=99.6%`、`W3N5(SK)=32.72 e/t`（基线 `29.45`），`storage_end=170,499`（基线 `170,059`）。
- **回归**：同步更新 `outer-builder-balance.test.cjs` / `outer-bootstrap-tail.test.cjs` 并通过全部 11 项相关单测。

## v0.78.756 — 普通外矿按容器进度和道路施工量调整运输车

- 2026-12-19，重开矿点时旧容器 ID 不再长期授权派车。短暂失去视野可沿用最近 1500 tick 内确认过的容器。普通矿点工地至少完成 75%，在岗矿工余寿、可用能量与预计施工时间满足要求才可提前孵一辆车，完工前不补第二辆。
- 路线工地较多时根据运力缺口、车队现状和主房储能选择 4+2 WORK 双车或 6 WORK 搭配纯运输。少量维修沿用现有机制，铺好后按运力补纯运输车。保留主房优先和车队上限。
- vlab 对照见 sim/audit/outer-haul-start.md。仅推 GitHub，未部署官服。

## v0.78.755 — 外矿容器工地的待命车辆分开站位

- 2026-12-19，E59S26 两辆车先后选中尚未被占用的同一停车格。选位时排除同房其他车已预订的格子，旧缓存重复时在本 tick 重新分配。

## v0.78.754 — 预定生效后继续建造外矿容器

- 2026-12-19，E59S26 预定后矿源容量从 1500 增至 3000，剩余能量 924 触发采能限速。容器工地存在时矿工按需取能，仍受容量、敌情和停矿限制。容器未完工时空车沿用路外待命逻辑，避免停在出口反复跨房。

## v0.78.753 — 恢复外矿容器自动落地和施工

- 2026-12-19，E59S26 两名矿工已站在预选格且各有 50 能量。官服同格比较传普通坐标对象返回 false，改用 x、y 参数比较和移动。外矿工地缓存为空时直接使用 FIND_MY_CONSTRUCTION_SITES 找到的对应容器工地，保留原有附近工地回退。
- 覆盖预留格和自动选格两种情况，验证矿工放置容器后能在房间缓存为空时持续施工。

## v0.78.752 — 核爆重建完成后的无旗驻守恢复双人编制

- 2026-12-19，W31N51 的体型旗消失后，历史核弹落地记录导致无旗时持续派 2A2H。已恢复 Spawn、塔、Storage、Terminal 且无需援建的房间，无旗时下一波默认 1A1H。保留现有队伍、明确的旗帜指令及重建期间的四人保护。落地后的双人驻守状态显示为 guard。

## v0.78.751 — 保护穿过 Keeper 交战区的能量运输爬

- 2026-12-19，E56S26 连续观测 78870267–78870568 的完整刷新周期。北侧收取墓碑 622 和地面 778，西南侧分两车取完墓碑 622。下一次北侧刷新时，西南返程车经过守军贴身的 Keeper，携带能量由 500 降至 200。
- 能量运输车无论空载或回仓均保留 4 格避险与 6 格撤离滞回，避险车辆不抢占拾取任务。矿工贴身保护和普通外矿规则保持不变。

## v0.78.750 — 中九房运输爬按 Keeper Lair 对应的能量源主动拾取

- 2026-12-19，E56S26 的运输爬贴近容器才会检查墓碑，离开一格后又返回容器。现在在改绑、待命和进站前判断拾取任务，按巢穴最近的能量源匹配运输爬，同一格每 tick 只派一辆车。优先回收即将消失的墓碑，再取地面能量，满载或接近返程寿命时直接回仓。
- 保留容器积压、威胁、临近刷新与返程时间保护，矿物专属巢穴不调走能量车。仅推送 GitHub。

## v0.78.749 — 移除中九房能量矿工的单个 HEAL 部件

- 用户 2026-12-19：确认 `shard2/E56S26` 单守军蹲窝循环稳定后删掉能量矿工的单个 `HEAL`。
- **线上核查（`v0.78.747`，`t=78867712`）**：单守军 `(27,33) / 4432 HP` 正在边自愈边提前赶往最低冷却窝 `(42,45)`（`tts=55`）；3 只能量矿工（均存活约 600t，`ttl=893/893/895`）全部 **`1900/1900` 满血**；3 能量源零活体 Keeper，`E58S26` storage 回升至 **`123,411`**，`bucket=4531`，零报错。
- **改动**：`station_sources.js` 将中九房能量矿工 `keeperHeal` 设为 `0`（移除 1 `HEAL` 及配套 1 `MOVE`），保留双倍 `MOVE` 垫底；仅推送 `origin/main`，未部署。

## v0.78.748 — 守军贴身接战 Source Keeper 时友方爬不逃跑

- 用户 2026-12-19：有 `outerHarvestDefenser` 与 Source Keeper 战斗时，友方爬不要逃跑、正常完成任务。
- **改动**：`outerHostileSafetyFlee()` 中，当 `hunter` 为 `Source Keeper` 且房内有 `outerHarvestDefenser` 处于 `range <= 1` 贴身交战且 `!keeperHealing` 时，清除 `keeperFleeing` 并放行（仅针对 Source Keeper，不放松对 Invader/玩家的避险）。
- **回归**：`test/keeper-room-logic.test.cjs` 新增断言并通过全部 9 项测试。仅推送 `origin/main`，未部署。

## v0.78.747 — 修复守军把自己算进伤员导致原地罚站、不提前蹲守最低冷却 lair

- 用户 2026-12-19：发现 `shard2/E56S26` 守军 `shard2_78866899_4`（`4104 HP`）站在 `(6,37)` 不提前跑向最低冷却 lair `(42,45)`（`tts=32`）。
- **根因**：`outerDefense()` 第 1403 行 `findInRange(FIND_MY_CREEPS, 3, { filter: e => e.hits < e.hitsMax })` 没排除自己，守军打完 Keeper 掉血后把 `this` 当成伤员置位 `healingAlly=true`，被第 1566 行 `if (healingAlly || hurt.length) return;` 截断，原地罚站 60–80t 回满才走。
- **修复**：过滤条件补上 `e !== this`；现在守军边自愈（第 1412 行 `this.heal(this)`）边直接走去最低冷却 `keeperLair` 的 `range 1` 提前蹲守，仅在附近有其他受伤友军时留步治疗。
- **回归**：`test/keeper-room-logic.test.cjs` 新增 `e !== this` 契约断言，9 项回归测试全部通过。

## v0.78.746 — 中九房近战收割者调至 [20M,21A,4H,5M] 并边回血边靠近（range 6）

- 用户 2026-12-19：对比 `v21`（`22A/3H`）与 `v22`（`21A/4H` + 边回血边靠近）。
- **改动**：
  - `outerKeeperMeleeDefenseBody()` 调整为 `[[MOVE, 20], [ATTACK, 21], [HEAL, 4], [MOVE, 5]]`（3930E，50 部件）：`4×1260=5040` 保持 4 拍击杀，同时 `4 HEAL`（48/t）将回血时间缩短 20t（完整周期 `82t → 62t`）。
  - `keeperHealing` 在 `rangeToEm > 6` 时增加 `pro.defenseStep(this, em, 6)` 边奶边靠近（保持安全距离 6 格），并增加 `em.hits >= 4500 && this.hits < 4800` 回满闸门——修复 `v22` `t=1415` 旧 `22A/3H` 在 `4388 HP` 强开满血 Keeper 导致 `ATTACK` 提前被打光阵亡的边界。
- **vlab 数据（`e58-v22-final` vs `e58-v21-final`，2500t）**：新 `21A/4H` 上线后稳态窗（`t>=1800`）采能达 **`37.08 e/t`（`92.7%`）**（`v21` 为 `36.04 e/t / 90.1%`），`cont_full` 降至 **`5.6%`**（`v21` `9.4%`），`storage_end=163,072`（`v21` `162,315`）。
- **回归**：更新 `test/keeper-room-logic.test.cjs` 并通过 9 项回归测试。

## v0.78.745 — 中九房 3 能量窝单守军最优配置、Keeper 掉落搬运与 1–2 Invader 留房迎战

- 用户 2026-12-19：基于 `vlab` `v18`/`v19`/`v20` 三组 2500t 实测对照与 `shard2/E56S26` 现场 2 只 `1000 HP` 强化 Invader 导致整房停摆事件定稿。
- **改动**：
  - `defenseLairsForWork()`：不开 mineral 时排除远离所有能量源（`>6` 格）的仅守矿窝（如 `E56S26` 的 `(7,6)`），`outerDefenseQuota()` 在仅 3 个能量窝活跃时派 **1 只** `[20M,22A,3H,5M]` 近战收割者（`v19` 实测 `src_k=8.1%`、`0` 死亡、比 2 守军多净赚能量且省 `11.5%` spawn；`v20` 实测 1 守军守 4 窝 `src_k=42.6%/72.9%` 来不及）。开启 mineral 时恢复 4 窝 2 守军，并保留中九矿爬 `[22W,2C,1H,25M]`、矿物容器工兵 `[12W,13C,25M]` 与 `buildOuterMineralContainer` 避险。
  - `OUTER_KEEPER_FLEE_RANGE: 8 → 4`、`OUTER_KEEPER_FLEE_LATCH_RANGE: 14 → 6`：避免矿工无效长跑，让守军及时清场。
  - `outerCarryKeeperLoot()`：中九房搬运顺手捡取 Source Keeper 墓碑/掉落能量（每只约 ~600E）；贴身 `range<=1` 直接捡，`range 2..6`（≥100E 且周围 3 格无威胁）仅在容器 `<1500` 时去捡，防止满容器溢出停采（`v20` 实测 `cont_full` 从 `30.4%` 降至 `9.6%`、`storage_end` 达最高 `160,091`）。
  - **中九房 Invader 策略（Overmind `SourceReaperOverlord`）**：`outerDefense()` 在中九房遇 `1–2` 只 Invader 时（`keeperRoomInvaderFight`），不拉回近战收割者，留房直接击杀（矿工/搬运照旧避险）；`≥3` 只或非 Invader 强队才走常规撤退/专项流程。
  - 恢复 `shouldHarvestRemoteMineral()` 默认 `120` 价格门槛，低价矿（如 `U`）默认停采以启用 3 能量窝单守军模式；高价矿（`H`/`X`/`L`）或调低 `minRemoteMineralPrice` 自动切回 4 窝 2 守军。
- **vlab 总验收（`e58-v21-final-2500`，2500t，零补丁）**：**0 战斗死亡**、0 运行时错误；`E58S26` `storage_end=162,315`（+42,315，全场最高）、`spawn_busy_after400=55.1%`；稳态窗（`t>=1800`）`W3N5` 采能达 **`36.04 e/t`（`90.1%`）**、`src_k=9.8%`、`cont_full=9.4%`、`def_min=2376`。
- **回归**：`test/keeper-room-logic.test.cjs` 及 9 项 SK/外矿/升级/修墙单测全部通过。

## v0.78.744 — 中九房守军提前蹲守最低冷却 lair 并边巡逻边自愈

- 用户 2026-12-19：补齐 `outerDefensePatrolTarget()` 的最低 `ticksToSpawn` lair 提前蹲守（对齐 Overmind `getNextTargetLair()`）与无敌巡逻自愈。
- **问题**：此前 `outerDefensePatrolTarget()` 注释写了按倒计时排序，但代码实际只做 `patrolIdx` + `dwell` 固定轮换，没有读 `ticksToSpawn`；且无敌人巡逻/蹲守分支没有调用 `this.heal(this)`。
- **改动**：
  - `outerDefensePatrolTarget()`：本组 `mates.length < stable.length`（1 只守军管 2 窝）时，活体 Keeper 窝仍最高优先；无活体 Keeper 时直接提前走到本组 `ticksToSpawn` 最小的窝（`id` 定序），因 `posts` 已按 `defenseGroup` 拆分不会扎堆；无有限倒计时时保留原 `dwell` 轮换兜底。
  - `outerDefense()`：无敌人巡逻/蹲守窝点时，不满血且有 `HEAL` 部件即边走边自愈。
- **回归**：`test/keeper-room-logic.test.cjs` 新增 `outerDefensePatrolTarget` 最低冷却蹲守与活体 keeper 优先 VM 用例。

## v0.78.743 — 中九房近战收割者改用 Overmind 接战纪律与 [20M,22A,3H,5M] 体型

- 用户 2026-12-19：根据 vlab 对比与 Overmind `SourceReaperOverlord`（`sourceKeeperReeper.ts:122`）修正中九房近战守军。
- **问题根因**：上一版 WIP（`v16`）前置仅 12 MOVE 导致第 2 拍开始损失 ATTACK，且在 1v1 对拼 `<70%` 血量时触发 `keeperHealing` 中途撤离（同时 `finishing` 漏算 `attackBackPower`），每只 Keeper 存活拖到 28–75t；更早的 `[25M,22A,3H]` 全前置 MOVE 在跌破 2500 HP 后失速原地罚站（`v11` 战死 1 只）。
- **改动**：
  - `outerKeeperMeleeDefenseBody()` 改为 `[[MOVE, 20], [ATTACK, 22], [HEAL, 3], [MOVE, 5]]`（50 部件 / 3760E）：前 20 MOVE 保住前 3 拍满额 22 ATTACK 输出（1320/tick，4 拍击杀 5000 HP Keeper），尾置 5 MOVE 防止失速罚站。
  - `outerDefense()` 中九房接战纪律对齐 Overmind：接战前（`range >= 4`）不满血先回满；进入 `range <= 3` 且 `winnable` 时不中途 70% 退逃，直接收尾；仅多只打不过（`!winnable`）或 `<35%` 且未进入收尾时应急撤离；`finishing` 计入 `attackBackPower`。
  - 通用近战 `meleeBody` 拆分前后置 MOVE（`[12M,22A,3H,13M]`）；`outerDefenseQuota()` 四窝中九房编制 `ceil(4/2)=2` 只近战收割者。
- **vlab 验证（`e58-v17-final`，4293t）**：3000t 稳态窗 `W3N5` `34.06 e/t`（`85.1%`），旧守军退场后纯新版窗（`t=2000..4351`，2352t）达 **`35.07 e/t`（`87.7%`）**，`keeper_present` 降至 `23.5%`（`v16` 为 `56.3%`），`cont_full` 降至 `1.7%`，**0 战斗死亡**（守军最低血 `2340`），单只 Keeper 击杀降至 3–4t。
- **回归**：更新 `test/keeper-room-logic.test.cjs` 与 `test/edge-link.test.cjs`，连同 `v0.78.741`/`v0.78.742` 合并保留。

## v0.78.742 — RCL<8 upgrader 硬上限 4 只，超编转 worker 修建筑

- 2026-12-19，按用户要求检查 shard2/E41S19：RCL7、storage 146,950 能量，现场有 9 只 upgrader（8 在岗+1 孵化），旧动态除数在 ≥15 万时每 1.5 万能量加 1 只，导致过度堆叠、升级效率很低。现在 RCL<8 的 upgrader 硬上限为 4 只（无论能量多少），超出按剩余寿命保留 4 只，其余自动转为 `worker` 并清空升级任务，转去修墙/修建筑；RCL8 逻辑不变。
- 现场已把 E41S19 多出的 5 只 upgrader 转为 worker（保留 4 只），转换后已接 `repairWall` 等维修任务。回归：energy-allocation 覆盖 7 只/4 只不补、300k 能量也只补到第 4 只与 cap/demote 源码断言；相关 upgrader 测试通过。本次只推 GitHub，不部署。

## v0.78.741 — 重建完工后防止核心护墙自然衰减消失

- 2026-12-19，W31N51 外围已达 628 万血，三座塔的护墙仅剩约 5400–7400 血。修墙任务在工地清空后仍优先修外围，未沿用施工期的薄墙保护。重建房的外围修墙调度先处理核弹防护，再补不足 2 万血的 rampart，达到安全线后恢复外围优先。普通房、爆区避让和防御塔开关不变。

## v0.78.740 — 中九房（Source Keeper）独立外矿逻辑：单远程守军 + 统一避险

- 用户 2026-12-19：中九房只有 Source Keeper，没有 Invader 突然出现，与普通外矿房尽可能走不同逻辑。
- `outerInvaderCount` 新增 `otherThreats`（排除 `username == "Source Keeper"`）；`outerRetreatCheck` 改用 `otherThreats`，Keeper 不再写入 `outerRetreat`（修复看到 Keeper 即锁 1530t、守军回撤停车、矿工/搬运不派的停摆）；武装玩家/Invader 的撤退语义不变。
- `outerDefense` 新增 Keeper-only 分支：全房 Keeper 视为同一战场，不按窝区半径裁剪、不套普通外矿窝组纪律；守军按血量最低 + id 定序集火同一只 Keeper；对拼判定合并 8 格内友军守军战力（`30*ATTACK + 10*RANGED_ATTACK + 12*HEAL`）。
- 新增 `isKeeperRoom` 与容量门槛 `OUTER_KEEPER_DEFENSE_CAPACITY = 4200`（22A/3H/25M 实价 3760，预算 4200；RCL7 容量 5600 起执行）：低 RCL 不派被削弱的守军，也不放矿工/搬运。
- RCL8（容量 ≥ `OUTER_KEEPER_RANGED_DEFENSE_CAPACITY = 6000`）且无 Invader/玩家混入时，中九房改派 Overmind hydralisk 风格单只远程守军 `15RA/10HEAL/25MOVE`（实价 6000E），`outerDefenseQuota(..., spawnRoom)` 编制=1；body 顺序 `[RANGED_ATTACK, HEAL, MOVE]`（引擎 `_recalc-body` 从 `body[0]` 损血，MOVE 垫底保全程风筝）；射程 3 打完立刻后撤 1 格到 4 格，距离 <3 先拉开——Keeper 近战 300/发 + 远程 100/发，贴脸 400/发 几拍就死（vlab 修复前 t2036/2980 两次守军被贴脸阵亡）；1~2 只 Keeper 时不到 40% 血不撤，3 只以上贴到 4 格内才 90% 提前撤；RCL7 维持旧的 2 只近战编制。
- `execLastTask` 入口新增中九房专用 `StationSources.outerHostileSafetyFlee`：矿工、外矿搬运、修路/矿爬（含赶路 `goToNearPop`/`goToPop` 阶段）遇到 Keeper 威胁时统一滞回 8→14 格撤离；`outerKeeperFleeStep` 确定性选相邻可走格并避开沼泽疲劳陷阱，不再每 tick 跑 PathFinder，也不因防守爬在旁而留在原地。
- 修复引擎损血顺序导致的可撤离性 bug：外矿矿工 body 改为 `[WORK, CARRY, MOVE]`（MOVE 放最后）；中九矿工为 `8W/1C/1H/9M`（1550E，双倍 MOVE + 1 HEAL，满速 1 格/tick 甩开出窝 Keeper，被咬后采集中自动回血复原掉落的 WORK；普通 3000 矿源维持 6W/3M）；矿工撤离时先丢掉最多 50 能量保持满速（背 50 能量会让 8M/8W 掉到 0.5 速，实测被咬 900 血），外矿搬运不丢。
- 中九房（已知 `outerLairCount`）不再派 1-MOVE Invader 侦察爬；首次误入中九房的侦察爬登记站点记忆后返航回收，不再原地自杀。
- 回归：新增 `test/keeper-room-logic.test.cjs`（Keeper 不触发撤退 + 负对照、玩家/Invader 仍触发、Keeper-only 战斗/编制/容量门槛、body 顺序、双倍 MOVE+HEAL、射程 3 风筝、避险/沼泽/丢能量、中九侦察跳过）；更新 `core-profile`、keeper body 相关测试桩；全量 215 项测试通过。
- vlab 验证（6000t，RCL8/3 spawn，真实地形：E58S26 本部 + E57S26/E58S25/E59S26 + E56S26 中九）：0 战斗阵亡、0 受伤减员（仅自然老化 95、换代满血退役 2、满血回收 3；中九矿工最低被打到 1536/1900 后自动回满；守军最低 4600/5000 后回满）；59 只出窝 Keeper 全部被清；普通外矿稳态采能 92–100%（合计约 31.6 万），E56S26 稳态约 58%（保守风筝优先零阵亡，约 12.8 万）；主房 storage 12.0 万→31.9 万（1000t 后单调回升），容器满载占比最高 4.6%；errors 仅 vlab 启动期 1 条本机状态缓存空值，codeHealth 无报错。

## v0.78.739 — Deposit 运输预留卸货时间

- 2026-12-19，E41S20 运输爬携带 1166 biomass 在 E41S23 距仓库两格寿终。采集爬记录的最快路径已扣除 30 tick，返程现在补回这段时间并为入仓留 20 tick，同时保留长途 1.2 倍余量。仅推 GitHub，未部署。

## v0.78.738 — 双人驻守的援建任务结束后禁止单独过门

- 2026-12-19，W31N51 四只援建爬在驻守队抵达后 149–272 tick 才进房。援建配置消失时，过门逻辑会回退到驻守就绪判断。双人驻守改为必须通过同批护送名单及过门确认，不允许用已驻守队替代。过期援建请求停止孵化，源片余员在收到新鲜、安全且已无援建需求的报告后返回出兵房回收。已经进入目标片的成员继续执行原任务。
- 官服仅发布本次护送修复，保留其余仅推送 GitHub 的变更待集中发布。

## v0.78.737 — 恢复 W30N51 完整驻守侦察判定（仅保留 W30N51）

- 2026-12-19，按用户要求撤回上一版把 W30N51 scout 简化为“只报敌军存在”的改动：恢复 `garrisonTripwire` 的 hydralisk / spawns / preparing / assembled 判定，`tripwire` 继续按 `w31Garrison ? assembled : hydralisk`，`prepare` 继续使用 `preparing` 作为 staging 信号，方便守军接班与战斗准备。
- `GARRISON_W31_WATCH` 仍只保留 `["W30N51"]`，不恢复 W31N52；W31N52 的 scout/Memory 清理保持不变。本次只推 GitHub，不部署。

## v0.78.736 — 重建工地完工后及时清理施工任务

- 2026-12-19 零点巡检，W31N51 工地清零后两名 worker 仍长时间挂着 (33,35) 已完工的 buildConst。重建维修提前返回，实际修墙却保留了失效施工任务。现在先释放失效任务并继续执行任务栈，保留有效工地的抢修逻辑。仅推送 GitHub。

## v0.78.735 — 移除 W31N52 驻守侦察并简化 W30N51 敌军监视

- 2026-12-18，按用户要求把 W31N52 从 `team_raL1.js` 的 `GARRISON_W31_WATCH` 移除（只保留 W30N51），不再派 `garrisonTripwire` scout 去 W31N52，也不再读取其 `garrisonScout` 报告；相关测试改用 W30N51 监视房并加回归断言。
- 线上同步清理：结束 W31N52 的 `outerInvaderScout`（shard2_78850190_1），删除 `Memory.rooms.W31N52` 的 garrisonScout/stationSources 与 `crossShardGarrisons.W31N51.tripwireSentAt.W31N52`；在代码部署前用未来 `tripwireSentAt.W31N52` 抑制旧代码重派。本次只推 GitHub，不部署。
- 按用户要求 W30N51 监视 scouter 只报告敌军是否存在：W31 监视报告只写 `{tick, enemies}`，不再计算 hydralisk/spawns/preparing/assembled；W31 tripwire 改为 `enemies.length>0`，不再依赖 preparing 阶段。open/prepare 仍按 `armedPlayer || tripwire`（有 keeper 时仍为 true）联动。

## v0.78.734 — Deposit 取消 Mist 冷却上限减半

- 2026-12-18，按用户要求移除 `strategy_deposits.canHarvestDeposit` 里 `RESOURCE_MIST` 使用一半 `depositMaxCooldown` 的特例；Mist 与其他 Deposit 共用同一 `maxCoolDown()` 上限（shard3 默认 70、shard2 默认 100，Memory 覆盖照旧）。
- 回归：deposit-flag-cleanup 更新 Mist 在 99/100 上限边界与任务创建/清理断言；全量测试通过；只推 GitHub 不部署。

## v0.78.733 — 跨片导出压电池触发线提高到 300k

- 2026-12-18，按用户要求把 `StationFactory.energyCheck` 中跨片导出（`Memory.crossShardEnergy` / `batteryExportNeed()>0`）压电池的本房能量下限从 150k 提到 300k；普通本地压电池阈值仍为 700k，解压逻辑不变。这样 shard3 工厂不会在 15 万能量左右就抽干本地能量去压电池导出。
- 回归：factory-compress 增加 250k/300k 不导出、300001 才导出的断言；本次只推 GitHub，不部署。

## v0.78.732 — Invader 在场塔持续集火，不因友方受伤交替治疗

- 2026-12-18，shard2/E41S19 两只 Invader（攻击爬 2A3RA + 25H 治疗爬）。`room._siege` 令塔进入严格战斗窗口，`urgentMeleeCombatHeal` 每 tick 把被咬的友方爬当作患者，导致三座塔在“打 Invader 治疗爬”和“治疗友方爬”之间来回切换，Invader 治疗爬始终打不死。
- Invader-only 战斗不再让 `urgentMeleeCombatHeal` 抢占火力：只要存在可破防目标，塔集火打死（仍保留打不穿停火/奶妈打不穿换目标等原有判定）；只有全部目标打不穿（holdFire）时才治疗友方爬，不再交替。

## v0.78.731 — W31N51 扩编 4 只 worker，先修建筑再修外围墙

- 2026-12-18，W31N51 仅剩 1 只 worker：工地只剩 4 个时普通公式把 worker 上限算成 1，storage 66k 也只给 2 只上限，且 recoveryRepair 每 tick 只允许 1 只修墙。现为 W31N51 设 `workerTarget=4`（workerStorageCap/workerLimit 均至少放行 4 只），修墙允许多只并行。
- 重建期顺序调整为：受损核心建筑（spawn/tower）→ 安全工地（lab/extension/link 等建筑）全部修完 → 外围 rampart（39M 目标，粘滞防抖）→ 核心护墙；只要还有安全工地，所有载货 worker 先施工，工地清空后再并行修外围墙。

## v0.78.730 — 重建修墙目标保持粘滞

- 2026-12-18，W31N51 外围 rampart 血量接近（差几十到几百）时，recoveryRepair 每 tick 按最低血量选墙会让工人跨房来回换目标。现在同优先级内保留当前 `recoveryWallTarget`（滞回 25 万血），墙面升上来后不会立刻跑去另一面墙。

## v0.78.729 — 重建期保留施工手并优先修外围 rampart

- 2026-12-18，W31N51 在 storage/terminal 建好后仍处于 safeRecovery；旧 recoveryRepair 在 recoverySite 消失后会把所有载货 worker 都拉去修墙，导致剩余 lab/extension/link 工地停摆。现在只要房内还有安全工地，第一只载货 buildConst worker 继续施工，其余载货 worker 修墙。
- 战损房修墙顺序：先修低于 2 万的紧急护墙，其次外围 perimeter rampart，再修核心护墙，同档取最低血量。

## v0.78.728 — Power Creep 随身 ops 够用即可，多余存回 storage

- 2026-12-18，用户发现 P0 不产 ops 且一直拿满。实查 shard2 `P0`（E58S26 OPF，operator 18 级，容量 1900）`store.ops=1900` 且 `PWR_GENERATE_OPS` 冷却 0、任务空，storage ops 长期 0。根因：`manager_creeps.powerCreepsGenerateOps`（init 每 tick）只看 `freeCap>=opsCnt` → 把 PC 灌到 store 满（freeCap=0 停发）；`needGenerateOps` 按旧上限 1900 判断（满格永假）；`needSaveOps` 写成严格 `> 1900`，物理上不可能成立 → 既不产也不上缴的死锁。
- `OPS_MAX_CARRY_CNT` 1900 → 400（全局共享，严格小于 PC 容量；最大单次施法 OP_POWER 200 的 2 倍，也覆盖 `needOpPowerSpawn` 的 `store>=400` 门槛），`OPS_MIN_CARRY_CNT` 保持 200。`needSaveOps` 改为 `>= OPS_MAX_CARRY_CNT`；`powerCreepsGenerateOps` 增加 `storeOps < OPS_MAX_CARRY_CNT` 条件。到 400 停发 → `saveRoomOps` 把超出 200 的部分 `fillRes` 存入 storage（P0 首次解套 1700）→ 回 200 后继续产，200↔400 循环。
- 回归：新增 `test/pc-ops-carry-cap.test.cjs`（VM 载入 utils_task → prototype_powerCreep → manager_creeps：上限停发、`>=` 触发保存、`saveRoomOps` 数额、init 生成闸，含旧写法负对照）；全量 214 项测试通过。本次只推 GitHub，未上传游戏。

## v0.78.727 — 双人驻守常规交接目标约 100 tick

- 2026-12-18，按旧队两人中较短的剩余寿命，测量从请求接班到新队双人进房的实际耗时，另留 100 tick 和一轮报送余量。首轮用最近行程加孵化时间估算。堵门、迟到、升编、援建护送保留额外提前量，安全模式和旗位不变。

## v0.78.726 — 重建期并行铺路和维护运输线

- 2026-12-18，核爆后 W31N51 有 9 个道路工地，运输线最低仅 22%。核心施工保留一名带能量的 worker，维护工先抢修不高于半血的路，再铺路、维护低于 75% 的路，最后继续加厚墙。受损塔、Spawn 和不足 2 万血的护墙仍优先，跳过爆区和有敌情的非安全模式房间。

## v0.78.725 — 目标分片双人队分离后从安全出口会合

- 2026-12-18，接班队绕开 W30N51 敌方近战时近战先跨界，治疗没有过门记录，原重聚逻辑仅允许源片绕行。现允许目标片完整强化 1A1H 在中立通道贴近已过门的队友重聚，拒绝近敌、敌方塔、核心与 PowerCreep。援建爬放行条件不变。

## v0.78.724 — 补齐满级房最后一座 Extension

- 2026-12-18，shard2 的 E41S29、E48S19 边缘槽位持续返回 -7，E51S29 蓝图只有 59 格。满级房已建 59 座时，若唯一缺口在边缘且有对应错误记录，或仅规划了已建的 59 格，则尝试在现有 Extension 旁、邻接至少两格道路的空地补建。
- 保留既有槽位次序，避开其他蓝图、采集位、出口、旗帜、建筑和工地。仅工地创建成功后更新蓝图并记录原位置。重建、敌情和核弹期间暂停。仅推 GitHub。

## v0.78.723 — 重建期保护新 Spawn 和塔，保留施工人手

- 2026-12-17，W31N51 的 Spawn18 在 Storage 之前建成，无护墙。重建房刷新时为核爆区外的 Spawn 或塔补一处护墙，跳过已有建筑保护和工地，不给 Extension 镀墙。
- 有重建工地时留一名带能量的施工 worker，第二名可继续维护高血量墙。受损核心与低于 2 万血的薄墙仍优先抢修。

## v0.78.722 — W31N51 核弹重建：落地前补外围与修墙，落地后 terminal → storage

- 2026-12-17，用户要求检查 W31N51 工地并安排顺序。实查：在途核弹 (39,37) 约 6800 tick 落地，safeRecovery 房的 24 个工地里 20 个 road、2 个 container、1 个 link、1 个 extractor；`recoverySite` 的白名单没有 container/link，road 工地长期占住工人 → container/link/extractor 工地停在 0；`StationDefense.update` 无 storage 直接 return、`recoveryRepair` 只修 <2 万的薄墙 → rampart（2~2.6 万 vs 目标 29M/外围 39M）完全没修；核弹落地后 `tryCurrentBlueprintTier` 的 backlog 顺序会先 extension 再 terminal。
- `tryCurrentBlueprintTier` 对 safeRecovery 房按核弹阶段选序：落地前先 container/link/extractor/lab 等外围与基础设施（爆区核心照旧由 deferNukeRebuild 拦住）；落地后（房间无 NUKES）立刻 terminal → storage，再补其余核心。
- `StationWork.recoverySite` 同口径：落地前 worker 先修 container/link/extractor/road（再 lab/extension…），落地后 terminal → storage 优先。
- `StationWork.recoveryRepair` 重建期按 `repairTargetForWall`（29M / 外围 39M）修墙，取低于目标的最薄一面、跳过爆区；无 StationDefense 时退回原来的 2 万阈值。
- 回归：新增 `test/w31-nuke-recovery-sites.test.cjs`（核弹前/后 blueprint 选序、25k 墙按目标修）；更新 `cross-shard-builder-safe-build` 的 recoverySite 期望；全量 212 项测试通过。按用户要求随本次部署上传（含 v0.78.721 能量调度）。

## v0.78.721 — 能量调度：多修墙 / 多 upgrade / 富余外送与售卖

- 2026-12-17，用户要求检查 shard2 能量去向并安排「不要浪费」。实查：shard2 自身工厂在做解压（battery→energy，E41S29/E51S29 produce energy）；压缩在 shard3（7 个工厂 fill battery 6000 能量/批）——`Memory.crossShardEnergy`（enabled，targetPerRoom=400000）把 12 房×40 万 − 现有 2.78M ≈ 2.0M 缺口折算 20 万电池需求排进跨片 supply，shard3 能量 >15 万就压电池由 courier 送 E51S29。同时 `isEnergyAbundant` 被 W31N51 重建（0 能量）与 E51S9（RCL4 33k、无 terminal）拉成 min<40k，自 12-11 起长期 false ⇒ autoBuy 每 100 tick `pauseCommodityBuys`，非能量采购/高级合成一起停摆；RCL8 worker 编制被 `energy<100万→1只` 卡死；能量售卖门槛 60 万且最高房只有 56 万。
- `isEnergyAbundant` 只看有 Terminal 且非 safeRecovery 的正式经济房（shard2 恢复 true，shard3 结果不变）。
- RCL8 满级房多修墙：`getRepairWorkerLimit` 按本房 storage 能量分档（≥15/25/40 万 → 2/3/4 只；shard3/isSaveCpu 维持原口径）。shard2 RCL8 rampart 现仅 2~8M，远低于 150M 目标。
- 非满级房多 upgrade：`spawnUpgrader` 配额除数按 storage 能量收紧（≥15 万 1.5 万 / ≥8 万 2 万 / 其余 3 万）；`processRoom` 把非满级房的能量需求目标提到 20 万。
- 能量调拨：sendAble 不再要求 terminal≥50000（≥20000 即可）；满级且墙满房的 `energySurplus`（>15 万留存线）计入可发送量。发送前 `energySendWorthIt` 算价 —— 运费占比 ≤50% 且 txUnit×能量价 < 市场「卖掉+买入」价差（最优买单净价与最优卖单成本之差）才发，否则交给市场。满级且墙满房未调拨的富余能量每 40 tick 按净价直接卖给出价最高的外部买单（净价 ≥ 参考价 50% 才成交）。
- 回归：新增 `test/energy-allocation.test.cjs`（isEnergyAbundant 排除 + 负对照、upgrader 分档、比价/富余/售卖/processRoom 目标）；更新 repair-wall / core-profile / upgrader-replace-coverage 的旧阈值断言；全量 211 项测试通过。本次未上传游戏。

## v0.78.720 — 重建房分批恢复蓝图道路

- 2026-12-17，重建房有 Spawn 和至少 20 座 Extension 后，在塔与必要护墙之后优先铺路。独立补充道路工地，每批最多 6 格，房内同时最多 20 个道路工地，全片预留 10 个工地位。保留工作位，避开在途核弹覆盖区。

## v0.78.719 — 适配 Terminal Nodes：终端断链保护与环绕距离清理

- 2026-12-17，游戏 12-16 更新 Terminal Nodes：每房新增中立 `StructureTerminalNode`，非相邻房的 `terminal.send` / `Game.market.deal` 需要活跃节点链，断开时返回 `ERR_NO_PATH`。实查两片自有房节点全满且相互连通，未发生断链；以下为预防性适配。
- 新增 `Utils.terminalLinked`：委托 `Game.map.hasTerminalConnection` 并按 tick 缓存房间对结果，缺该 API 的旧引擎/私服视为连通。终端 `send` 包装对断链目标直接返回 `ERR_NO_PATH` 且不占用本 tick `_send` 位；`freightBudget` 对断链返回 0，房间平衡与调拨按既有 `<100` 规则跳过并继续下一个可达目标；终端撤离只选可达的安全房；GCL 房调拨目标同样过滤。
- 市场选单先剔除断链订单（`buySome` 买矿、`autoBuyDepo`、商品卖单循环与 watch 最高买价、资源买入循环、`factoryQuote` 可成交买单），断链订单不再以最低价/最高价堵住下一档可达订单。
- 去掉已废弃的 `getRoomLinearDistance(..., continuous)` 第三参（资源平衡目标排序与 `sendEmptyRoom`、GCL 房调拨、`station_hive` 出兵房、`war_teamControl`）：12-16 更新后终端运费不再按世界边缘环绕，按默认距离排序才与实际运费一致。
- 塔维护表跳过中立的 `terminalNode`（节点不可修理，被敌人打伤时曾进入维护表让塔的 `repair` 反复 `ERR_INVALID_TARGET`）；道路/容器的 `my` 同为 `null`，照常维护。
- 回归：新增 `test/terminal-node-connectivity.test.cjs` 覆盖连通性缓存、断链 `freightBudget`、`send` 包装闸、`buySome` 选单（含去掉过滤的负对照）、塔维护表（含负对照）与距离参数清理；全量测试通过。本次只推 GitHub，未上传游戏。

## v0.78.718 — SF 结束前预派驻守

- 2026-12-17，按单队驻守的提前量在保护结束前启动接班。目标片核对 SF 实际剩余时间和激活标记，源片收到新鲜确认后才派队，SF 内不放行援建。核弹会清除全房未完工工地，爆区外施工以完工为目标。

## v0.78.717 — 重建房本地 worker 接班

- 2026-12-17，援建结束后，无 Storage 的高等级房已有矿工和至少两只运输爬时，最后一只 worker 剩余寿命不超过 180 tick 就按当前预算补班，优先于额外运输爬换型。在孵的 worker 计入接班。

## v0.78.716 — 塔在交战中抢修受击建筑

- 2026-12-17，房间可单独开启 combatTowerRepair。日常禁修保持不变，按实际攻击记录安排一座塔间歇抢修，保留专职治疗和有效集火，跳过暂缓重建的核爆区。

## v0.78.715 — 安全模式停派驻守与外围重建

- 2026-12-17，安全模式全程暂停跨片驻守，通道受阻时提前换班和续侦察。仅在强化敌军直接攻击濒毁或刚被摧毁的核心建筑时尝试开启安全模式，记录决策。
- 重建房可优先建造外围护墙、维护受损 Spawn 与塔、养护薄墙，暂缓核弹覆盖区施工。

## v0.78.714 — 重建期仅剩一只 worker 时按可用能量补员

- 2026-12-17，五小时巡检确认 W31N51 的 Spawn 空闲，Hive 容量 700、可用 300，只有一只 worker，等不到原定 500 能量的体型。重建房缺人时允许按完整 250 能量组补员，恢复到两人后按原容量规划，保留敌情检查。

## v0.78.713 — 收紧 shard3 新 PB 准入

- 2026-12-17，shard3 bucket 从低点回升阶段，旧规则在 bucket>3000 即给新 PB 开放两个名额，且净 CPU 门槛只留 2 CPU 余量（当前 netCpu100=16.5 仍会放行）。现在新 PB 需 bucket≥5000 才开放 1 个名额（6500 档 2 个、8000 档 3 个），净 CPU 门槛收紧到 `limit-4`；已接 PB/deposit 任务、补员与运输不受影响，deposit 准入规则不变。
- 回归：shard3-resource-dispatch 覆盖各 bucket 档位、3001/4999 不再放行 PB、5000 档 1 个、净 CPU 16.5 阻断与 15 放行；全量测试通过。

## v0.78.712 — 接班紧急时也带上已集合的援建

- 2026-12-17，按用户要求本轮已在守军到岗、通道安全时单次放行。以后 1A1H 只缩短等候未到人员的时间，不再丢弃已集合队员。接应窗口从安全集合开始计算，按名单长度留出逐只过门时间。
- 需要援建时提前申请替补，等待中的申请计入接班提前量。保留已有槽位去重、手动旗位和本房自理后停止补援。

## v0.78.711 — 驻守跨房重聚与 shard3 负载控制

- 2026-12-17，源片 W30N51 远端敌人使接班前锋与治疗分居边界。允许完整强化的 1A1H 在中立通道安全入口重聚，绕开远端敌人向虫洞推进，保留敌占房、塔和近敌保护。援建仍须独立放行。
- shard3 以 100 tick 的 bucket 净变化约束新增 PB 和 deposit，每次新增后观察 150 tick；已接任务、补员和运输继续。低桶减少常规库存调拨，保留紧急供能与撤离，减少无任务房间调度，PB 只有一个工作位时避免重复争抢。
- 用户明确要求驻守修复立即部署，合并此前待发布的恢复、市场与 CPU 变更。

## v0.78.710 — shard2 按生产链缺口备货，高价买单复核

- 2026-12-17，按用户要求检查工厂、NPC 和玩家买单。修复 G 与 ghodium_melt 反向配方循环漏计原料的问题。顶级商品按原料、OPS、运费和中间件机会成本评估，优先生产有利润的缺料链，按买单深度为每种备 2–4 件，限制囤货。
- 工厂冷却期间可提前取出高级成品供下游，保留生产原料。shard2 持有高阶商品时每 10 tick 检查买单，净价同时满足成本、历史均价、近期日高和近期交易日均价上四分位数才允许成交。其他交易和 shard3 维持原频率。

## v0.78.709 — shard3 极低桶时减慢经济调度

- 2026-12-17 零点巡检，shard3 bucket 低至 333，最近 100 tick 平均 21.09 CPU。修正进入 MIN_CPU 后经济调度从每 14 tick 反而加快到每 10 tick 的问题。低于 1000 时每 18 tick，恢复至 1000–2399 时每 14 tick，不暂停已派任务、守军接班或塔防。
- E51S9 已 RCL3，1 Spawn、10 Extension、两采集两运输四升级，控制器满倒计时。W31N51 新旧双人队已交接，3 塔各 950，2 本地 worker，3 只援建在源片等候，第 4 只已接单。W30N51 仍有敌方双人队。E51S29 和 E58S26 已产出 frame 与 hydraulics，E51S26 待料。本次只推 GitHub，官服仍为 0.78.707。

## v0.78.708 — 首座 Spawn 重建后保留本地起步能量

- 2026-12-16，定时巡检确认 W31N51 的 Spawn3 已建成，但外围侦察反复消耗自然回能，援建仍在建设 Extension。重建期缺本地 worker 时安排一只援建补 Spawn，其他继续施工。恢复本地 worker 且至少有 350 能量后再从本房派外围预警侦察。

## v0.78.707 — 工厂按订单深度排产，补齐高级商品原料

- 2026-12-16，双片巡检发现 shard2 高级工厂缺少少量中间件，shard3 已装料任务受 bucket 限制停产。按目标库存与供给房保留量调拨，允许等级商品小额配送，记录发货请求和生产结果。空厂不再派清运，已装料继续生产，shard3 低桶限制新批次。
- 依据买单深度、历史价格、组件机会成本、OPS 和运费选择批次，允许部分备料开工。保留跨片电池需求和终端能源底线。L3/L4 预留下游用量再卖，L3 以上复核订单与净价，shard2 每次市场轮转检查三个高阶层级。未放宽采购价格上限。
- 本次提交待下一次巡检，先核查 W30N51、W31N51，再按部署条件发布并验证。

## v0.78.706 — 控制器提前保级，防御塔按低水位补满

- 2026-12-16，按用户要求仅为 shard2/W31N51 配置 2000 tick 的保级提前量和塔补能阈值 400。控制器到 75% 加提前量时选一只有能量的援建或 worker，补至 75% 加双倍提前量，接近下限时增加人手。
- 塔能量降到 400 或以下才启动补给，补满结束，援建与本地物流共享状态，保留塔禁修和战斗行为。

## v0.78.705 — 驻守排队时及时使用空闲孵化位

- 2026-12-16，W31N55 三座 Spawn 都在忙。已排队且等待孵化容量的 1A1H 在出现空闲 Spawn 时立即重试，常规巡检和其他编制保持原频率。

## v0.78.704 — 接班队清空入口再确认到达

- 2026-12-16，巡检发现接班前锋被治疗与旧队堵在出口。治疗先向室内让位，前锋进房时不再让治疗跟上边界。单个先行队员优先走空闲内侧格。边界成员不计入已到岗人数和援建等候余量。

## v0.78.703 — 驻守接班优先于援建集合

- 2026-12-16，按用户要求给接班 1A1H 增加 80 tick 余量，按近期慢速路程逐步回落，避免与原援建提前量叠加。无需侦察放行的路线优先孵化守军。
- 只按同一批在房双人队的较短寿命计算集合时间。2–4 名援建到齐即可过门，缺员时限时等候，守备紧急则直接接班。落地后按本房实际在岗寿命缩短等待。

## v0.78.702 — 护送防边界回弹，重建避开核爆区

- 2026-12-16，现场接应队误入相邻房，队尾跨房后又退回阵亡。集合先向内移动，寻路封闭非目标边界，主房有接应时允许安全过门，援建离开边界带后才交回施工。敌人封锁预定入口时选择安全备选入口。
- 用户要求优先安全塔、Hive、Terminal。蓝图放置过滤爆区，战斗用塔所在重建房优先补齐塔工地。现场在原蓝图上交换两个零进度 Spawn 与 Extension 槽位。

## v0.78.701 — 房间可保留塔能量用于战斗

- 2026-12-16，按用户要求仅在 shard2/W31N51 设置房间内存 disableTowerRepair。关闭日常维护和围城补墙，保留攻击、治疗及补能。重建期由一只援建爬继续为塔补至满电，其他援建照常施工。

## v0.78.700 — 有援建待护送时提前接班

- 2026-12-16，用户要求持续检查援建。现场三只援建已在源片等待，驻守队刚进房。允许已到岗的 1A1H 在同路线有寿命充足的援建等待时提前最多 250 tick 启动下一批，不重复派队，不调走本房守军。

## v0.78.699 — 1A1H 接班队随行护送援建，守军不出房巡逻

- 2026-12-16，用户要求援建爬持续向主房推进，近战在威胁与援建队之间掩护。删除本房守军自动出房清障，保留用户移旗调防，旧巡逻只回收。
- 接班队在源片虫洞登记同目标最多四只援建，双人落地确认后逐只放行。援建沿配置出口前进，接班队先过门、守住入口，队尾入房后转驻守。名单、波次、落地安全和时效单独校验，不开放无护送的通道。

## v0.78.698 — 驻守双人队贴身追击撤退的近战

- 2026-12-16，用户反馈 W30N51 堵门队反复拉开距离。以实况 32A + 34H6RA 对 30A + 30H 回归。仅在本房或主动巡逻、双人相邻且健康、单一武装近战且换血占优时，攻击同时跟进目标原位，失去接触后按贴身反击重新估算。保留边界、疲劳和不利换血保护。

## v0.78.697 — 驻守队追击失去战斗部件的残血目标

- 2026-12-16，用户反馈 W31N51 的 stomper_1 仅剩 883 血和 9 个 MOVE 时守军回旗。驻守和巡逻中的双人队继续追击已损毁全部攻击和治疗部件的敌方战斗爬，保留近战风险判断和回防条件。普通侦察爬不触发追击。

## v0.78.696 — 单只远程爬堵援建通道时允许巡逻

- 2026-12-16，定时巡检发现 W30N51 仅有一只带远程和治疗的 stomper_0，援建已暂停，原巡逻要求恰好两名敌人。允许驻守双人队清理已标记阻塞通道上的单只非近战远程爬，巡逻队轻伤时可继续跟进。保留本房告警召回和援建放行检查。

## v0.78.695 — 驻守双人队按敌情往返巡逻

- 2026-12-16，按用户要求，1A1H 在本房旗位就绪且清场后，可主动进入援建路线最后一间中立通道房清理敌方双人队，清场、超时、受损过重或家中再遇敌即回防。保留原旗和接班编制，巡逻中的队伍不签发援建放行信号。
- 按实时视野、门位和剩余寿命决定是否出动。驻守配置可设 patrolEnabled 为 false 关闭巡逻，外置旗、虫洞驻守和四人队保持原调度。

## v0.78.694 — 援建进房前核实通道，遇伏沿原路撤退

- 2026-12-16，用户定时巡检回放确认 W30N51 的三名援建连续遇袭。单队驻守时，侦察爬主动查验无视野的中间房并留观，援建须看到下一段安全才进入。已在敌房的援建向上一房撤离，避免沿边界向敌人移动。
- 来源分片同时核对堵路和旗帜冲突信号，拒绝与放行状态矛盾的报告。

## v0.78.693 — 外矿轻型 Invader 多人派兵与近战收尾

- 2026-12-16，按用户要求巡检 shard2 的 28 个外矿。E58S29 四只轻型 NPC 被拦在 unverified-group，近 40 条防守记录中另有 20 条 target-now-kites。
- 按完整阵容匹配三至五只轻型 NPC。混编、远程和治疗组合派 23RA2H25M，单混编带多治疗派 25A25M。保留能量、剩余寿命、混合敌情和增援检查。
- 近战继续攻击失去攻击部件的贴身目标并追击纯治疗。VLab 引擎接触测试覆盖 280 组集火顺序、攻击间隔和体型组合。

## v0.78.692 — 1A1H 多远程治疗与交接集火

- 2026-12-16，主房驻守交接时，两组完整队伍共同追击无近战的远程或治疗目标，协同时取消单队无净伤暂停。保留近战换血判断和外房驻守限制。
- 新 1A1H 治疗位使用 34H6RA10M，兼容原 38H、37H1RA 和 35H5RA。VLab 对照 5 至 8 RA，6 RA 能击杀 25H 目标并通过 32 种近战出手组合。

## v0.78.691 — 无 Spawn 重建房优先补塔工地

- 2026-12-16，W31N51 塔工地消失，两个 Spawn 工地和大量 Extension 工地令蓝图流程提前退出。重建房优先检查塔位，再排 Spawn，仍受分片工地总数限制。

## v0.78.690 — 极低 CPU 保仓与驻守对高治疗目标补火

- 2026-12-16，shard3 降至 MIN_CPU 后 11 个扩容仓库超容，OPF 任务栈停止执行。应急分支仍执行续命和扩容，保留撤离优先级与原任务栈。
- W31N51 出现 25 个 T3 HEAL 的移动目标，原 1A1H 连击五次无净伤。发现此类非近战目标时，后续 1A1H 在产能足够时改用 35H5RA10M，保留旧队兼容和完整强化校验。

## v0.78.689 — 直采工人避开已占用的矿位

- 2026-12-15，E51S9 工人在两格外反复换位，仍有邻矿空位。直采 worker 最后三格使用实时占位寻路，保留远距离及其他任务的路径复用。

## v0.78.688 — 新房道路积压时补建首批 Extension

- 2026-12-15，E51S9 升到 RCL2 后已有 48 个道路工地，普通房间的 10 工地限制使首批 Extension 无法排入。已有 Spawn 的 RCL2 至 RCL5 房间遇到道路积压时允许优先排塔和首批 Extension，保留全局工地上限及单次 3 个的限额。

## v0.78.687 — 驻守双人队协同救护与塔优先重建

- 2026-12-15，主房 1A1H 主队在双人满血且房内没有敌爬时，由治疗带队接近受伤友军，近战跟随。伤员恢复后归旗，遇敌或队员受伤立即恢复战斗与自保，外房、虫洞和接班队保持原调度。
- 重建先选安全 Tower 工地，再建 Hive。缺少 Spawn 或 Storage 时，跨片援建为低于 300 能量的塔补充首批能量。

## v0.78.686 — 主房驻守贴身连续追击

- 2026-12-15，W31N51 回放显示，攻击手贴身命中后停步，移动治疗爬拉开距离并回满。自有房内双人列在安全贴身时同 tick 攻击并跟进目标原格，治疗同步补入前排原格。仅追随无有效近战部件的远程或治疗目标，近战按双方反击、强化、减伤和治疗估算换血，劣势时不主动对砍。保留边界、虫洞、外房驻守和无净伤换目标限制。

## v0.78.685 — 跨片援建在全部 Spawn 工地受威胁时继续施工

- 2026-12-15，W31N51 新核弹覆盖全部蓝图 Spawn，四只带能援建爬没有可选目标。所有 Spawn 工地均受覆盖时，优先施工安全的 Extension、Terminal、Storage 和 Tower，出现安全 Spawn 后立即优先重建。

## v0.78.684 — shard3 恢复满能房间常规调度频率

- 2026-12-15，按用户要求取消低桶、满能、空闲 RCL8 房间的 28 tick 特例。常规省 CPU 模式下，bucket 低于 5000 每 14 tick 完整调度一次，达到 5000 每 7 tick 一次。保留 MIN_CPU 应急策略、矿点溢出分流与 Link 独立调度。
- 回归覆盖 3600、4000、4999、5000 四档下完整调度次数和 Link 调用频率。

## v0.78.683 — shard3 矿点溢出与空闲实验室降耗

- 2026-12-15，E55S31 两个源容器同时满仓，地面能量持续积压。shard3 六 Link 房保留中央搬运，允许一辆空闲车直取接近满仓的源容器。低桶时有积压的房间每 14 tick 检查中央 Link，完整经济调度仍可间隔 28 tick。
- Link 发送跳过冷却中的备用 Link，失败时让其他矿点尝试，只有实际接受的发送才更新轮转。两个接收端都占用时跳过矿点排序。
- shard3 低于 8000 bucket 时减少无强化需求的空闲和暂停反应实验室扫描，保留强化、围城和正常合成流程。
- 修正 90 号遥测段间隔采样重复使用上次快照的问题。shard3 新增 latest.netCpu100，使用连续 100 tick 的 bucket 净变化估算平均消耗，缺样或触及桶边界时暂不估算。

## v0.78.682 — shard3 资源任务按建旗时的名额准入

- 2026-12-15，按用户要求将 Deposit 与 Power Bank 的 bucket 限制移到建旗前。已建旗和等待生效的旗占用名额，降档后继续首派、补员、运输和收尾，超额期间不再接新任务。
- 同 tick 的新发现按收益与路程排序，创建失败不占名额。保留手动开关、采矿保障、竞争和剩余时间检查。极低桶分支也调度已有任务。

## v0.78.681 — 资源任务降耗与援建改道

- 2026-12-15，shard3 已抵达矿点的健康采集爬在冷却期间省去无效采集调用，保持登记和交货。Power Bank 已进入运输阶段后跳过重复发车时间估算。
- 远程援建遭遇封路时先尝试避开危险房改道，无法抵达时退回出兵房回收，避免沿途遇敌直接自毁。

## v0.78.680 — shard3 限制资源任务开工，保留在途执行与收尾

- 2026-12-15，Deposit 和 Power Bank 分片统一按 bucket 分档控制新开工、补员和孵化队列。优先延续已有任务，按资源收益、路程、剩余血量与时限择优，已出发的爬继续采集、交货或回收。
- PB 已出攻击手允许补齐治疗，按实际攻击部件、强化和双方寿命估算输出。已有队伍能完成的任务允许派运输车，不为已被竞争者开采的目标新开波次。保留主房采矿优先级、市场降频及其他分片策略。

## v0.78.679 — 新占房工人提前避险

- 2026-12-15，E51S9 回放确认两只援建工人完成 5400 点建设后遭 Invader 追击阵亡。低等级、无 Spawn 和塔及仓库的房间，工人提前在敌人射程外留出缓冲，优先沿平原拉开距离，退到边角时允许横移。其他房间沿用原防御逻辑。

## v0.78.678 — 虫洞集结与远距离首个 Spawn 援建

- 2026-12-15，修复四人队前排等待、治疗位被另一列挡在虫洞五格外的僵局。仅扩大独立靠近范围，跨片仍需完整队伍集结并依次通过。
- 已占领但没有 Spawn 的同片 claim 房，常规援建选房失败时复用侦察出发房并重新核对外矿通路。援建到房后交给普通 worker 调度，保留原有出兵房经济检查和并发上限。

## v0.78.677 — 远距离 Claim 侦察与路线复用

- 2026-12-15，远距离同片占领先派侦察爬到控制器旁，按实际耗时和寿命余量决定是否派 1 CLAIM + 5 MOVE。按旗帜去重，近距离占领与跨片任务沿用原流程。
- 仅任务内允许穿越近期观测到的无武装预定外矿，保留全局避让。敌方控制房、固定禁区、过时情报和出现攻击爬的路线不放行。目标房的归属和预定在执行占领前复核。

## v0.78.676 — 灾后援建预派与本房接管

- 2026-12-15，修复高等级无仓房只剩空车时等待满配工人的死锁。按可用能量自孵直采工，矿工缺位且车空时先补 Hive。
- 灾后四人驻守出发后可提前孵化援建，过虫洞仍需驻守到位与安全回报。本房可独立采运施工后停止跨片补派，在岗援建转普通工人，驻守独立接班。

## v0.78.675 — shard2 实验室持续补料快反与空闲 lab 预充能量

- 2026-12-15，shard2 10 个带 lab 房间排查：E41S29/E47S29/E58S26/E48S19 整房 lab 空转（无 reacting），其余房间也有大量 lab 只存少量产物/零能量。根因：`needReaction` 与反应状态机要求两种原料库存都 ≥3000 才选配方/开反应，差几百就整房停摆；center labs 只在 `fill` 阶段补料，`reacting` 期间断粮后立即清空产物；`generatorFillReactionTask` 的 resCount 固定 3000 未按库存/载量封顶；`needReaction` 在 shard2 也按 30 tick 复查。能量只在已登记 boost 时才补。
- `station_lab`（仅非 shard3；shard3 维持 3000 门槛、30 tick 复查与 fill-only 补料保护 20 CPU）：shard2 每 tick 选反应，原料够一次反应（5）即开工；`needReaction` 输出仍以 3000 为目标（高价值化合物沿用 `BOOST_RES_HOLD`）。
- 反应补料：`generatorFillReactionTask(room, capacity)` 同时服务 `fill` 与 `reacting`，按实际库存与 carrier 容量封顶、扣减在途 fillRes 预定量，优先补更空的 center；center labs 在反应期间持续补满，临时断粮时保持 `reacting` 等补料，不再清空产物；单只产物 lab 满（ERR_FULL）只跳过该 lab，全部产物 lab 满才进入 clear 回收。
- 空闲 lab 预充能量：新增 `generatorFillLabEnergyTask`，在 storage+terminal 能量保留 2 万地板之上，用空闲 carrier 把 lab 能量补到 2000，boost 请求到达可直接施放；`carrierOperatorBoost` 按 boost 需求 → 清残液/反应补料 → 预充能量顺序派车。
- 回归：新增 `test/lab-reaction-refill.test.cjs` 覆盖次 3000 原料开局、shard2 每 tick vs shard3 30 tick、5+5 即进入 reacting、按库存/容量/在途封顶、reacting 断粮等待与清空、ERR_FULL 跳过与全满清空、预充能量与 shard3 保护；全量 206 个测试通过。

## v0.78.674 — crossShardBuilder 只在降级低于 3/4 时升级，优先修建核弹区外工地

- 2026-12-15，shard2/W31N51 的 crossShardBuilder 在控制器满降级计时附近每隔几 tick 才动作一次并长期停在控制器旁升级，27 个工地（含核弹 5x5 (38,37) 外的 spawn 41,35、extension/container）未推进。根因：`buildCrossShardRoom` 的 recoveryImpact 预备分支只做升级，且按 `ticksToDowngrade >= CONTROLLER_DOWNGRADE[level]-1` 判断，计时到顶后每 2 tick 才触发一次升级；`StrategyBuildCrossShard.exec` 又受通用 5-tick 节流开关约束。
- `buildCrossShardRoom` 移除预备期只升级分支；只有 `ticksToDowngrade < CONTROLLER_DOWNGRADE[level] * 3/4` 才升级保级（RCL1 纯道路升 RCL2 的特殊分支保留），其余时间按 `StationWork.recoverySite` / `buildSitePriority` 正常修建（spawn > 普通建筑 > road > extension > lab）。无工地且高于阈值时待命，不再空烧能量升级。
- `StationWork` 新增 `nukesInRoom/inNukeBlast`（在途核弹 5x5，Chebyshev≤2），`recoverySite`、`generatorBuildTask` 和 crossShardBuilder 均跳过核弹爆炸区内的工地，等核弹落地后再重建；核弹区外工地按原优先级推进。
- shard2 不省 CPU：`StrategyBuildCrossShard.exec` 的 5-tick 派单节流只在 `isSaveCpu && taskDispatchThrottle` 生效，shard2 (`isSaveCpu=false`) 每 tick 执行。
- 回归：新增 `test/cross-shard-builder-safe-build.test.cjs` 覆盖 3/4 阈值两侧、核弹区外优先级选点、落地后恢复选点、StationWork 核弹过滤、shard2 每 tick 派单与 shard3 节流负对照；更新 `cross-shard-build` 旧「无工地必升级」断言。全量 205 个测试通过。

## v0.78.673 — 外矿双强化 Invader 反制与 kiter 实战修复

- 2026-12-14，shard2 E59S26/E52S29 外矿防守排查：E52S29 的 boosted hybrid(GO/KO/ZH/UH)+boosted ranger(GO/KO) 因 isTestedBoostedHybridRangerPair 只认单强化组合，dispatch 一直 hold(unverified-group) 不派兵；E59S26 的 13RA/2H/15M kiter 从西边界入房后在边格站桩输出，被同速 hybrid 逼近贴角后满血触发 no-safe-kite 收尾，operation 永久终止；中途敌人掉部件还会使 testedGroupPlan 误判 group-hold 回收。
- 扩展白名单：双 T1 强化的「纯 ranger + 带近战/远程 hybrid」纳入已验证组合，仍排除双 hybrid、T3 强化、>30 回合方案。
- 战斗逻辑：kiter 进房前按最后目击坐标选择远离敌人的边界入口（无坐标时避开边框中段），入房后在边缘安全距离外先收拢到内圈再开战；melee 敌人接近到 3 格即主动选择「远离近战 + 留在目标射程 + 不贴边/不踩沼泽」的落点；被贴身/无安全落点时按敌人实际输出与当前部件估算站桩胜负，可赢则继续输出+自愈，避免满血 no-safe-kite/melee-reached；敌人掉强化/部件后 liveGroupStillCovered 按初始 rated 档案判定，不再 mid-fight group-hold。
- observe 将 Invader 当前坐标写入 outerInvaderIntel.units[].pos 供安全入口选择。回归：outer-invader-plan 双强化白名单/负对照，outer-invader-operation 新增坐标记录、受损继续战斗、边格 staging、距离 3 主动风筝、贴身站桩、安全入口与无坐标兜底测试；本地 Screeps-Simulation 精确地形/站位引擎模拟 E59S26（0,43/0,22/1,30）与 E52S29（0,45/0,9/10,30）均 clear-after-contact，含敌方同时近战+远程的最坏动作模拟，最低剩余 78% 血。

## v0.78.672 — shard3 CPU 减负：常驻节流、房间通道与每 tick 固定开销

- 2026-12-14，官服 shard3（20 CPU）v0.78.671 实测 `averageCpu` 16.9~18.9、bucket 2312~2390 并进入 MIN_CPU；长样本 phases 为 rooms ~4.3~6.1、unitTasks ~10.5（carrier ~4.7、harvestEnergyKeeper ~3.4、power:OPF ~1.1），init ~0.5。逐函数插桩显示大量开销来自每房每 tick 的 power/link/tower 通道与每只活跃 creep 的首个动作 intent（约 0.2 CPU/次）。
- shard3 空闲 carrier 跳过改为常驻（不再只在 bucket<5000 生效）；bucket 回到 5000 以上时不再让二十多只空闲 carrier 每 tick 白跑。Keeper 采集改为按「单次采集量 / 源再生速率」分频并在所有 bucket 生效：主房大体型 keeper 升到 14 组（28W/14M/8C=50 部件），PWR_REGEN_SOURCE 4~5 级源下隔 tick 采集仍覆盖再生，直接砍半 harvest intent。`execLastTask`/`execRegFun` 缓存 memory 引用；控制器签名按房间每 tick 结算缓存；安全区路径在 shard3 无特殊防区/围城时快速返回。
- 每个房间每 tick 的固定通道减负：power 烧制同 tick 去重（ManagerRooms + 生成任务两入口只调一次 processPower），shard3 低桶（<6000 或 MIN_CPU）整段跳过并在 ManagerRooms 入口拦掉；`transformLink` 改用原始 store 数值、延迟 link2/container 查询；塔在无敌人/无近战窗口时走和平快路径并跳过战斗闭包，和平修墙间隔 3→8 tick（shard3）；`StationDefense.update` 用一次结构索引替代逐格 lookFor；核弹扫描在 shard3 按房间错峰 5 tick；终端资源平衡 cadence 10→20 tick 并预排序目标房能量；无 har 旗时外矿 pass 直接返回。
- 回归：power-spawn-burn 增加同 tick 去重断言，keeper-shard-sizing 覆盖 28W 大体型与高桶常驻节流，shard-cadence 覆盖高桶空闲 carrier 跳过；全量 test/*.test.cjs 通过。

## v0.78.671 — 分阶段保级援建与治疗目标切换

- 2026-12-14，目标分片驻守配置可用 recoveryImpact 指定本片落地 tick。落地前预备一名保级工人，驻守到位且路线安全再出发。控制器解除封锁后优先升级。最后 900 tick 暂停新援建，沿用撤离窗口。落地后普通驻守旗默认切换为两攻两疗，四人到岗后按原配置全面援建。显式体型旗仍优先。
- 近战连续五次命中治疗目标而血量没有净下降时暂停追击 30 tick。目标受伤或相关火力变化后允许重新评估，仍按实际武装威胁保护援建。

## v0.78.670 — 房内持续追击带远程部件的治疗爬

- 2026-12-14，W31N51 的敌方 12T 4RA 24H 10M 单位受击后每 tick 恢复 1152，刚好抵消 32A 的强化近战伤害。新一攻一疗队的治疗位改为 2T 37H 1RA 10M，贴身治疗时同步远程集火。保留已孵化 38H 的校验和过门资格。
- 自有房内锁定治疗目标，轻伤继续追击，近战威胁贴近时优先自保，敌人离房后回旗。修复前排满血时治疗位被远程消耗却一直给前排治疗的问题。外房拦截范围不变。
- vlab 引擎固定位置交战验证 32 种近战时序和带远程部件的自疗目标。

## v0.78.669 — 接班队过界让位与 shard3 低桶减负

- 2026-12-13，W30N51 南口治疗过界后内侧三格分别被墙、侦察和主攻占据。没有空格时让主攻向内走，治疗同步进入其原位置。接班队靠近后，旧队剩余寿命不足 66 tick 时让出驻点。
- shard3 在低桶时减少无任务搬运爬的重复检查，低于 4000 时错开满能、无孵化及强化需求的八级房经济调度并降低空闲实验室检查频率。保留防御、采矿、Link 和 PowerCreep 执行频率。

## v0.78.668 — 主房向外调岗时跨界会合

- 2026-12-13，主攻从宽出口提前过界，治疗没有记录到出口。主房向外调岗时按先到成员的位置选择相邻出口，避免治疗在主房等待。

## v0.78.667 — 驻守旗前移到主房入口外

- 2026-12-13，将主房的 crossShardGuard 旗移到落地路线最后一间无控制器的过道房，现役近战队从主房出门，接班队直接在旗面驻守。四格内拦截武装爬，结束后归位。主房继续接收援建，驻点失去视野、人员未到齐、主房或沿途有武装威胁时不放行。

## v0.78.666 — 战损房先恢复孵化能力，驻守队绕开堵门

- 2026-12-13，shard2 W30N51 南口有强化近战和治疗接班，原固定入口贴敌，整间房的敌情阻止门卫进入。完整强化的近战队可选择远离武装敌人的其他入口，保持结伴过界。援建仍须驻守到位、沿途安全。
- 高等级战损房先恢复首座 Spawn，再集中完成 Extension 和其余 Spawn，随后建 Terminal、Storage。外援受阻且容量低于 800 时最多六名本地工人，按矿位分配，最多两名同时填孵化池。恢复的 Terminal 可在仓库前接收能量。

## v0.78.665 — Safe Mode 误触与门卫补员死锁

- 2026-12-13，zGeneral 的 16T+24H+10M 纯治疗爬单独蹲进 W31N51，房间当时还有己方废墟，`checkSafeMode` 仅凭「≥5 个强化 HEAL」就判定危险并开掉了 20k tick 的 safe mode。现在必须同房存在 ATTACK/RANGED_ATTACK/WORK 进攻部件，强化奶量才算威胁；纯治疗/纯坦克爬不再触发。
- 同一现场还暴露死锁：safe mode 期间 `open=false` → 来源片不补门卫 → 门卫不在岗 → 援建要求门卫到岗，整个 safe mode 窗口内既不补员也不援建。keeper 房现在无视 safe mode 继续补员，safe mode 结束后驻守位不会为空。
- 回归：safe-mode-npc-guard 覆盖纯治疗不触发、进攻部件+强化奶触发、WORK 拆除手触发；w31-dual-cohort 覆盖 safe mode 下 keeper 派发仍为 open/prepare。

## v0.78.664 — 跨片门卫追击纯治疗爬

- 2026-12-13，官服 W31N51 的 crossShardGuard（A1H1 一攻一疗）驻守时只打贴脸目标：zGeneral 的 16T+24H+10M 纯治疗爬蹲在房里，被门卫完全无视。现在武装敌人仍优先；房内没有武装敌人后，门卫低优先级追击带 HEAL 且无 ATTACK/RANGED 部件的爬并击杀，清完回到驻守旗位。

## v0.78.663 — 虫洞集结与分散落地避险

- 2026-12-12，官服 W30N50 的治疗先落地，主攻落点相隔七格。治疗于 78726323 阵亡，主攻于 78726330 与敌方近战同归于尽。跨片驻守队改为在出发门边集结，按主攻、治疗的顺序过门。分散落地后，双方主动靠拢并规避威胁，治疗提前自疗，避开回程门。
- 援建路线上的已知武装威胁在失去视野时保留。驻守队可以继续行动，援建等待重新观察确认安全，房内工地继续施工。

## v0.78.662 — 跨片驻守旗选体型，虫洞队按波次结束

- 2026-12-12，目标片房内单队驻守支持 `crossShardGuard_房间名_1A1H` 和 `crossShardGuard_房间名_2A2H`。无后缀默认一攻一疗。拖旗调整站位，体型随下一波派发，冲突时暂停派发。四人队复用多人小队的近战和治疗体型，分两列过窄口，四人齐备后逐个过门，全部到岗才放行援建。
- 虫洞驻守可在两片指定同一个 `finalWave`，停止补员。最后一波离开来源片后预留过门时间，确认两片都无存活成员，再移除对应驻守旗和两侧配置。其他驻守任务独立运行。

## v0.78.661 — 中立虫洞独立驻守

- 2026-12-12，shard2 W30N50 的返程虫洞在 (4,21)，敌方近战曾抵达 (4,19)。单独启用一攻一疗，与 W31N51 分波次派发。核验双向虫洞房间与坐标，沿原有路线强化后依次过门。中立房的驻守报告不放行援建。
- 默认站在目标片 crossShardGuard_房间名 旗面。主队只短距离拦截虫洞周围一格的武装堵门爬，之后归位。移动避开房内所有虫洞。失去视野时只有已确认的虫洞任务可继续，确认虫洞消失或改变方向后关闭派发。孵化加速检查本房所有有效驻守队列。

## v0.78.660 — 援建取能排除即将消失的墓碑

- 2026-12-12，shard2 W31N51 一名空载援建爬正在绕路前往出口 (49,26) 的 23 能量墓碑，实际到达前就会腐烂。每次选取及复用缓存目标时检查剩余寿命、腐烂时间和绕行收益，有矿可采时不再远赴边界捡零头。相邻可拾取资源和无矿时的可达补给仍可使用。

## v0.78.659 — 全房民用避险、近战支援、受击护墙抢修和跨片驻点

- 2026-12-12，vlab 双门联攻中，旧版 W8N6 七级、八级房的五名搬运工均在前 106 tick 内阵亡，百万东门在第 450、447 tick 失守。所有自有房按敌人射程加一步避险，限制推挤和缓存移动，保留安全的内部运输与强化。按实际攻击、在位工人、库存和孵化占用补员，优先从内侧修受击墙，送能爬接力，塔群有余力才补修。
- 手工防区优先。未设置时按被攻击的私有护墙生成临时岗，显式关闭受尊重。低压区哨兵借用高压区空位，原区重新遇敌时回防。保留贴墙近战，避免在持续远攻下重复申请机动队。Lab 优先匹配已装填的强化物，主防只放行完整强化。
- 目标片 crossShardGuard_房间名 旗面为 A1H1 前排驻点，治疗与接班队分配独立位置。修复中立路口过路单位诱发的换位。驻守与援建按房间、来源片、落点检查。北矿满载援建爬连续堵塞，改为卡住时重新寻路、暂避拥堵矿点，并将回程长度计入选矿。高等级战损重建先恢复首座 Spawn 和两座 Extension，随后优先 Terminal、Storage。
- 同一 vlab 训练存档复测，初始攻击方为 2RA2H 加四名远程，预置 T3，使用适配过的 Overmind Swarm。七、八级房均未触发安全模式，东门最低分别 921160 和 894360，敌军寿命耗尽，无护墙损失。未预设防区的七级房另测 750 tick。上述数据对应本版主防实现，后续驻点和援建调整另有专项回归。

## v0.78.658 — W30N50 通道遇敌时保持接防

- 2026-12-12，W31N51 接防途中，shard2 的 W30N50 南口出现第三组敌方近战和治疗，原驻守队在北侧离敌人二十多格仍停步。新 1A1H 在无主通道内继续前往已确认的安全出口，近距离遇敌时同步预疗和接战。仍然校验下一房视野和归属，侦察仍如实回报落点风险。
- 跨片报告发现任一可见通道有武装敌人时，暂停从 shard3 放行 W31N51 的援建。房内工人继续建设。

## v0.78.657 — W31N51 战损重建、单队接防与 shard3 节能

- 2026-12-12，按用户最新要求，shard2 W31N51 后续用一攻一疗堵门。保留已经出发的旧队，停掉第二支驻守队和本房 300 能量孵出的 3 MOVE 加 1 ATTACK 追击爬。修复 Room 缓存把 24 字符的驻守判断字段当成对象 ID 后跳过核心区入侵检查的问题。
- W31N55 经 W31N56 和 W30 走廊到虫洞，再由 shard2 W30N50、W30N51 抵达东门。按实测地形和四个落地点算出 311 加 54 至 56 步。用首次全员抵达的最短剩余寿命估计强化、集结、行军耗时，加 150 tick 孵化和 80 tick 余量，提前量限定在 650 至 1100 tick。进房和到岗分开统计。援建发单、在途和过洞都核对同一批完整驻守与武装敌情。
- 近战爬使用 8 TOUGH、10 MOVE、32 ATTACK，治疗爬使用 2 TOUGH、10 MOVE、38 HEAL，全 T3。vlab 引擎按现场 30 ATTACK 及 30 HEAL 配置做固定接触测试。32 种出手序列均在 7 tick 内清敌，前排最低 915 血。双近战同时贴身时减少反伤并后撤，只验证第一轮存活，不保证能赢两队。复测脚本见 sim/gate-pair-contact.cjs。
- W31N51 的 Storage 丢失后，旧队列中 48 个 Extension 工地挤占了本房上限。允许核心工地有限度地超出本房配额，仍遵守全局上限。先恢复首座 Spawn 和两座 Extension，随后 Storage、Terminal、第二座 Spawn、塔和其余 Extension。警戒期间在区内建造和回收能量，先完成关键工地再修旧墙。高等级援建房恢复本地工人和无塔时的安全模式检查。修正紧急撤资的交易费用参数。
- P1、P5 的墓碑死亡时间分别是 84811891、84811918，均为寿命结束。OPF 剩余寿命低于 1000 时抢先续命，节能模式也会直接走向 PowerSpawn 续命。W31N55 在有孵化压力时优先给下一座可用 Spawn 加速，保留仓库扩容预算，派单优先使用加速等级高的空闲 Spawn。
- 仅 shard3 在 bucket 低于 5000 或 MIN_CPU 时暂停 deposit 与 Power Bank，允许载货搬运爬完成回程。低桶市场房间批次与自动采购保留原时隙的三分之一。原有紧急 CPU 白名单和分片配额不变。

## v0.78.656 — 过门协同、六塔攻坚与主防补员

- 2026-12-12，用户要求同步战斗代码并对抗 Overmind。以 3993ee8 为基线，vlab 两个独立玩家从完整训练存档出发，使用原始 Overmind 脚本。追踪到二人队在 W9N8 和 W8N8 交界反复进退、四人队被塔和远程守军同时转火后丢失前排。
- 二人队预留跨房一帧断疗的承伤空间。快捷队治疗手和拆迁手换用 10 TOUGH。按塔伤、受伤量和守军射程预疗，先清塔与 Spawn，最后一座 Spawn 倒下后仍允许破障。清守军时由近战手占接敌格。
- 主防独立记录近战和治疗补员，避免一台 Spawn 忙碌时整队多等 200 tick。敌人改攻其他门时，可把还在孵化或强化的哨兵转派给已接敌的空岗。塔群结合有效护甲、Power 效果与已提交的近战伤害选敌，接战时优先补塔。若待强化单位的药剂已到但 Lab 能量不足以强化一件，优先派一次小额补给。保留安全模式、主防哨兵和战斗开关。
- 新增 vlab 隔离对战脚本、逐 tick 评分和回归测试。测试范围、实测结果与已知限制见 docs/combat-validation.md。未上传官服。

## v0.78.655 — 统一一体机、小队与主防的战斗判定

- 2026-12-12，用户要求整合战斗代码并验证对抗 Overmind。同步至 c317022 后，排查出 r1 等第二名队员、旗队移动早于避险、远塔伤害归零、预判反复提交治疗、主防空窗补员等问题。
- 快捷旗按实际编制等齐 T3 再出发，战损后继续执行。按存活部件、护甲顺序、射程和敌方支援评估火力，分配近疗和远疗，优先处理选定目标和遮挡的护墙。主防联合塔和在岗近战受击判断，保留安全模式、救援与节电机制。
- 本地原生模拟接入 Overmind 指定版本的部分战斗方法。三塔、强制开火、加驻守远程的进攻对照，以及近战主防接触测试见 docs/combat-validation.md。vlab SSH 与转发端口不可达，尚无完整私服双 Bot 胜负结论。

## v0.78.654 — 旗队补上 execCalDamage：会走不会打

- 根因（训练服）：`WarTeamFlag` 的 f4team/f2team 循环只调
  `ManageTeam.execCalTarget`（选目标/移动），**从未调用 `execCalDamage`**
  （autoHeal/avoid/autoAttack）。a4 能走到塔旁、打伤道路/container，
  但对塔 0 伤害，二人队同样只走不打。
- 两个分支在 execCalTarget 后补 `ManageTeam.execCalDamage(flag)`；
  生产训练全部旗队生效。训练中 a4 贴塔后 34W 1–2 tick 拆 3000 血塔。
## v0.78.653 — 训练房不再被 5-carrier 门槛饿死战队列

- 私服实测：`spawnTeam` 队列 9 分钟无一只出生，spawn 全在补 carrier；
  `SpawnTeam.exec` 的 `list.length+1`（四人队=5）carrier 门槛在训练环境
  把战队列直接饿死。
- 仅当 `Memory.trainingHome` 存在（训练房标记）时把门槛降到 1；生产
  不带该标记，行为不变。
- 训练服热更后，Delta 的 a4 队列可正常出兵执行拆塔。
## v0.78.652 — 四人队残队（2~3 只）也能搬旗

- 与 v0.78.651 同源：`f4team` 搬旗只认 4 人 `checkSquare`，小队被打残
  到 2~3 只后旗子留在出兵房，残队原地待命，拆核/攻城命令无法继续。
- `WarTeamFlag.exec` 的 f4team 分支：两只以上到齐（`_creeps.length >= 2`）
  就搬旗到 `targetRoom`；满编行为不变。
- 测试扩展到 f2team + 完整/残编 f4team 搬旗与缺员不搬。
## v0.78.651 — 二人小队（f2team）搬旗下发

- 训练服现场：a2 出兵后两只爬一直停在出兵房。搬旗条件只有
  `ManageTeam.checkSquare`（要求 4 只），f2team 永远 false，目标房旗不动，
  小队拿不到目标，二人队命令等于没执行。
- `WarTeamFlag.exec` 的 f2team 分支：两只爬到齐（`_creeps.length >= 2`）
  也搬旗到 `targetRoom`；四人队逻辑不变。
- 新增 `test/war-team-f2-flag.test.cjs`：两只到齐搬旗、缺员不搬。
## v0.78.650 — 旗队目标列表限流：整房基地不再把 PathFinder 撑爆

- 私服训练服现场（W9N5/A4 旗队）：目标房 W8N5 没有敌对爬，`targetFilter`
  把 200+ 建筑/道路全部塞进 `_targets`；4 人小队每个目标再展开 4 个落点，
  PathFinder 6000 ops 内找不到路，`_direction` 恒 undefined，整队原地不动
  （实测 17 tick 位置不变、疲劳归零、lastCal=0 仍在重算）。
- `targetFilter` 对建筑目标按离旗距离排序后只保留最近 12 个；敌对爬/敌对
  power creep 全部保留（先截建筑再追加，不会被建筑挤出）。目标被打掉后
  下一 tick 自动刷新到下一批。
- `test/war-team-movement.test.cjs` 增加 50 建筑 + 2 敌对爬用例：目标数
  12+2、最近建筑保留、远处建筑剔除、敌对爬不丢。
## v0.78.649 — 强化缺料立即跳过 + 私服市场历史兼容

- 私服训练服（2026-12-12）：work 单位要 `XZH2O`（dismantle T3），房间
  lab/storage/terminal/在途全都没有，`boostCreepBodyPart` 会原地罚站到
  200 tick 超时才出发；healer/attacker 缺料同理，整队被拖住。
- `boostCreepBodyPart` 先查 `getBoostSupply(room,resType)`（已登记 lab +
  storage + terminal + 在途 carrier）：总补给为 0 ⇒ 该化合物永远不会到货，
  非 `requireFullT3` 任务立即删掉这一项（删空则结束强化直接执行后续任务）。
  有补给但尚未填进 lab 时仍等待，不改变正常物流节奏；`requireFullT3`
  任务保持原语义（到期限仍未满 T3 就回收），不提前放行半强化单位。
- `StrategyMarketPrice.getHistory`：私服（无市场成交）返回 `{}` 而非数组，
  `station_minetral.getMiningPolicy` 的 `hist.forEach` 每 tick 抛
  `TypeError`。现在对象结果取 `Object.values`，其余非数组退化为 `[]`。
- 新增 `test/boost-supply-skip.test.cjs`、`test/market-history-shape.test.cjs`；
  upgrader 源码断言适配新增的提前结束路径。
## v0.78.648 — boostAble 的能量底线把 lab 自身能量也算上

- W31N51 现场（84801430）：新波次 84801410 又卡在 `boostAble=false`——storage 0、终端被搬空到 1,542，但实验室自己有 4,860 能量、spawn/extension 有 12,900。强化消耗的是 lab 里的能量，房间其实够用。
- 能量底线改为 storage + terminal + 各 lab 能量合计。

## v0.78.647 — boostAble 的能量底线把终端能量也算上

- W31N51 现场（84800623）：shard3 出兵房 W31N55 的 `dispatchError` 一直是 `boostAble=false`，新驻防波次一只都派不出来。根因是 `StationLab.boostAble()` 第一行只看 storage 能量（该房 storage 为 0），而终端里有 21,601 能量、强化剂堆满仓库。
- 能量底线改为 storage + terminal 合计，房间缓冲够用就不再拦派兵；化合物可用量的判定不变。

## v0.78.646 — 守门员自己算方向，不再依赖 getDirectionTo

- W31N51 现场（78705903）：`pos.findPathTo` 返回的是普通坐标对象，`RoomPosition.getDirectionTo` 解析不了，`creep.move(undefined)` 直接失败——守门员因此一步没走（之前诊断里的「step」是假象）。
- 守门员改为按相邻格差值自己算方向（与风筝逻辑一致），算不出方向就丢弃座位重选。

## v0.78.645 — 守门员改由最低存活槽位担任

- W31N51 现场（78705797）：原 0 号守门员和 1 号先后离场（阵亡或被改派），只剩 2、3 号，而守门逻辑写死 0 号，于是门口没人。
- 守门员改为「当前波次里槽位号最小的存活成员」，任何成员减员后门口仍然有人；`doorGuard:false` 或房间恢复 spawn 后照旧关闭。

## v0.78.644 — 移除守门诊断字段

- v0.78.643 之后加的临时诊断（`Memory.rooms.<房>.garrisonDoorDebug`）已确认守门员正常逐格走向座位，诊断字段撤掉，保留「座位不可达就丢弃重选」的行为。

## v0.78.643 — 守门座位固定且必须走得到

- W31N51 现场（78705557）：座位每来一只敌爬就重选一次，守门员满房间追着座位跑；选到的边缘格又被墙隔开时，它卡在 (46,26) 一步不动。
- 记住的座位只要没被占、不是墙就保持不变，不再因新敌爬出现而重选；只有首次或座位失效时才按敌群位置挑，挑的时候要求该边缘格的房内邻格可走。
- 走到座位的房内寻路失败时丢弃该座位，下一 tick 重新挑，避免永久卡死。

## v0.78.642 — 守门员用房内寻路逐格走，不再穿房横跳

- W31N51 现场（78705491）：守门员仍在 (49,19) 与隔壁 W30N51 (1,23) 之间来回跳——座位落在边缘格上，而边缘列局部被墙挡住时 `moveTo` 会绕道隔壁房间。
- 守门员改为 `pos.findPathTo(seat,{maxRooms:1})` + 每 tick 走一格显式方向，寻路失败就原地不动；已到位则完全不移动。
- 回归新增：座位寻路必须 `maxRooms:1`、不使用 `moveTo`、到位后零移动。

## v0.78.641 — 守门员最后一格用显式方向，不再被缓存路径推出房间

- W31N51 现场（78705377）：守门员走到入口格 (49,18) 后，`moveTo` 的缓存路径又推了一格，把它送进隔壁 W30N51 (0,18)，随后被 travel 拉回，在两个房间之间反复横跳。
- 守门员距座位 1 格时改用 `creep.move(方向)`，更远才用 `moveTo` 且 `reusePath:0`；已到位则完全不移动。
- 回归新增「相邻时只走一格显式方向、不用缓存路径」。

## v0.78.640 — 房间重建期间留一只守门口

- 用户要求（2026-12-11）：房间清空后保留一只守在门口，打死所有进来的敌爬，直到房间完全恢复。
- 入口 Keeper 波次的 0 号成员在「房间没有 spawn」或 `Memory.crossShardGarrisons.<房>.doorGuard === true` 时改为守门：站到离敌群最近的房间边缘格（无敌人时用配置里的入口格并记住），照常对射程内目标开火，但不跟队推进；座位被占或变成墙就放弃并回到常规逻辑。
- 回归新增：守门员走到门口且不参与推进、只有指定成员守门、座位记忆与入口格回退、座位被堵时放弃。

## v0.78.639 — 落地闸可按房间关闭，不再等侦察

- 用户要求（2026-12-11）：一般没人堵落地房，不必派侦察，直接出击。
- `Memory.crossShardGarrisons.<房>.landingGate = false` 时，成员过洞不再要求「落地报告新鲜且 clear」；默认仍开启，其他房间行为不变。
- 回归补充：默认仍拦过期/不安全报告，显式关闭后放行。

## v0.78.638 — 近战贴脸先撤，保持射程输出

- W31N51 现场（78704653）：敌方换成近战配置，210 个攻击部件按 XUH2O 强化后贴身约 1.9 万/tick，远超我方四人队 2,088/tick 的治疗量；站桩或堵门都会被秒。
- 驻防帧与入口 Keeper 两条路径在开火之后先判风筝：只要有武装敌爬进入其威胁范围（远程 4 格、近战 2 格），就用 flee 搜索退到范围之外，保留本 tick 的远程齐射再移动。
- 回归新增「远处远程不触发后撤 / 近战进入触及范围必须后撤 / 空房不后撤」。

## v0.78.637 — 清不动就堵门，优先秒杀血最少的

- 用户要求（2026-12-11）：尽量清空房内敌爬；清不动时移到出口堵门并集火秒杀。
- 接敌目标改为「先血最少」：暴露在敌方治疗圈外的目标按剩余 hits 升序选，能一击打死的优先，避免把齐射摊在打不死的目标上。
- 房内所有目标都处在敌方治疗圈内时，不再硬冲：改为按槽位站到离敌群最近的房间边缘格（堵门），每名成员一个格、互不重叠，贴住入口让对方增援落不了地；一旦有目标进入射程仍照常集火。
- 回归新增堵门座位（边缘格、按敌群距离排序、避开墙与已占格、成员不共用格）。

## v0.78.636 — shard3 方阵寻路预算 2400 → 6000，放出卡在出兵房的增援

- W31N51 现场：shard3 上的 A2H2 内区增援（波次 84797460）四人已成 2×2 停在 W33N55 (25,36)–(26,37) 不动。出口是开阔的（北缘 x=15–43 全通），但从房中走到北缘要跨 36 格，2×2 代价矩阵在 2400 ops 内必然 `incomplete`，于是整队原地等。
- shard3 的驻防方阵寻路预算提到 6000（shard2 仍是 12000）。方阵寻路每 tick 每 key 只跑一次，且只在有波次在途时发生。

## v0.78.635 — 终端护墙将破时先把贵重资源转走

- 用户要求（2026-12-11）：W31N51 终端 (39,38) 的护墙低于 5M 且房里有敌爬时，把贵重资源转移到安全房间的终端，避免终端被拆后一起损失；重建留到后面。
- 转移顺序：T3 强化剂与 power/ops 最先，其次 bar/商品，最后基础矿物；贵重资源转完才转超出 2 万保留量的能量。目的地取最近的己方终端，要求该房无敌爬且终端还有 5k 以上空位；运费按 `calcTransactionCost` 预估，不够就不发。每 10 tick 检查一次，与终端冷却一致。
- 当前护墙 26.9M/100M，尚未触发；新增 `test/terminal-evac.test.cjs`（含健康护墙、无敌爬、冷却中、无安全房、目的地被攻击或已满等对照）。

## v0.78.634 — 没成方阵也接敌，不再守着门口编队

- W31N51 现场（78704071）：四人全部进房后停在岗位附近 (45,18)(46,17)(46,18)(46,20)，既没成 2×2 也够不着敌人——Keeper 分支在队伍未成阵时只按槽位回岗编队，互相占位就卡死。
- Keeper 路径改为：全队主火力都没有目标且房里有敌爬时，成阵走方阵接敌、未成阵直接单列接敌；只有在没有敌爬或已有目标时才回岗编队。安全模式在冷却开不了，清场只能靠武力。

## v0.78.633 — 让开门口按槽位散开，避免第二只又把门堵住

- v0.78.632 让落地成员统一退到同一格 (47,18)，第二只落地时该格已被占，moveTo 失败又停回门口。改为按槽位散成门口内侧的 2×2，四个成员各有落点。

## v0.78.632 — 落地成员让开门口，后续队员才能进房

- W31N51 现场（78703851）：先落地的一只站在入口格 (49,18) 不动——它已在目标房，直接走 `defend()` 的 Keeper 分支，队伍没齐时该分支直接返回，不会像 `travel()` 那样挪开落点；后面三只被堵在 W30N51 门口。
- 落地成员若站在房间边缘、且同波次还有成员在房外，就先退两格让开入口；全员落地后不再触发。

## v0.78.631 — 方阵接敌同样不许穿敌方火力

- 上一波四人队阵亡的根因是方阵接敌用的代价矩阵只把敌方火力格变贵（254）而不是不可通行，整队直接走进 4 只 T3 hydralisk 的齐射。
- 接敌搜索（岗位与安全进场格都走不通时的最后一档）改为把武装敌爬攻击范围内的格子设为 255，仅保留队员当前所在格可走；没有安全路线就原地开火，不再推进送死。
- 单列回退与方阵接敌现在使用同一条火力红线。

## v0.78.630 — 单列推进不许走进敌方火力

- W31N51 现场（78703585）：单列回退把四人队带进了 4 只 T3 hydralisk 的射程（合计 2,040/tick），四只防守爬损失三只，只剩 `shard3_84796790_1`。
- 单列推进的代价矩阵把「武装敌爬攻击范围内的格子」直接设为不可通行（远程 3 格、近战 1 格，自身所在格除外）；没有安全路线就不动，仍照常对射程内目标开火。

## v0.78.629 — 方阵走不动就单列推进接敌

- W31N51 现场（78703470）：四人队绕到 (47,20)–(48,21) 后停住，目标 ravager_27 在 8 格外——2×2 整体在窄地形/占位下走不动，导航返回失败就整队不动。
- 方阵当 tick 没有真正发出移动、且全队没有目标时，改为单列推进：离目标最近的成员先走到射程 3，其余成员先贴回前一名（保持连接）再跟进；寻路仍用带敌方火力的代价矩阵，不会走进 T3 远程覆盖。
- 驻防帧与入口 Keeper 两条路径都接了同一回退。

## v0.78.628 — 接敌优先挑奶不到的目标，齐射按净伤害排序

- W31N51 现场（78703287）：四只全部在打 (38,29) 的 transfuser——它自带 5×XGHO2 TOUGH 且能自奶 1,260/tick，我方 1,740 伤害扣掉治疗是负数；而两只 21RA 主攻手射程内只有它。驻防帧的排序用「治疗潜力加成」的启发值，把奶妈排到了拆墙手前面。
- 驻防帧目标排序改为：可击杀 > 可打穿治疗 > 净伤害高 > 血少，不再让奶不死的目标抢占齐射。
- 接敌推进优先选「3 格内没有敌方治疗」的拆墙手，其次任意无攻击部件目标，最后才打武装目标；不再把齐射送进对方治疗圈。
- 回归补充「被治疗覆盖的拆墙手不作为接敌目标」与「全部被覆盖时仍要接敌」。

## v0.78.627 — 主火力没目标就不算接敌，优先打能打穿治疗的目标

- W31N51 现场（78703164）：方阵已推进到 (35,25)–(36,26)，但只有两只 8RA 奶妈在打 (38,29) 的 transfuser，两只 21RA 主攻手射程内没有目标；敌方 212 个治疗部件把伤害全部奶回，看起来就是「打了但没效果」。
- 只要还有接近主火力的成员射程内没有目标，就继续推进接敌，不再因为「有人开火」而原地不动。
- Keeper 与通道战斗的目标排序改为先看净伤害（我方伤害 − 敌方在旁治疗）：能击杀 > 能打穿治疗 > 净伤害高 > 血少，避免把齐射浪费在奶不死的目标上。
- 回归新增「奶妈有目标而主攻手发呆时必须继续推进」。

## v0.78.626 — 入口 Keeper 不再守着空门发呆

- W31N51 现场（78703050）：这一波被登记为入口 Keeper，按设计死守 (46,18)；房里 28 只敌爬中 20 只是无攻击部件的拆墙手，不满足「武装入侵」判定，Keeper 逻辑永远不触发拦截，于是整队原地挂机。
- 守门方阵射程内没有目标、房里又有敌爬时，改为推进到敌爬射程 3 格内接敌（优先打不还手的拆墙手）；有目标时原地开火不退回岗位，清场后自动回岗。
- 新增守卫回归：空门有敌必须移动、有目标不许走位、清场后回岗，并附旧逻辑对照。

## v0.78.625 — 驻防不许挂机：岗位不可达就推进接敌

- W31N51 现场（78702063）：新一波四人队停在东北入口 (46,18)–(47,19) 不动。26 只敌爬（含 4 只 T3 远程 + 4 只 T3 奶）堵死了内区集火阵位，寻路 `maxOps` 只有 2400 又让整条路线直接 `incomplete`，于是既不开火也不移动。shard2 驻防寻路预算提到 12000（shard3 仍为 2400，保 20 CPU）。
- 岗位与安全进场格都走不通时，改为推进到敌爬射程 3 格内再打；优先挑没有攻击部件的拆墙手，不主动走进 T3 远程火力。挡路的敌爬是目标，不再当墙。回退路线每 tick 重算，敌情变化立即反映。
- 拿不到战斗帧、或不属于本帧小队波次的驻防爬，同样对射程内敌爬开火并自奶，不再整只发呆。
- 新增 `test/garrison-contact-advance.test.cjs`（含「没有接敌回退就不动」的负对照）。

## v0.78.624 — 通道接战先合方阵，窄口才走一线

- 指定 Keeper 进入授权通道后，有武装敌爬能命中时按同一交战帧集火，尽量保持 2×2；附近没有可用方阵或方阵集合走不通时才用一线。队列断开，先等后排接上；跨门后立即重新合方阵。

## v0.78.623 — W33N55 单次 A2H2 与指定波次通道防守

- 内区队列支持只派一波指定出兵房的 A2H2。两近战、两治疗分别按真实部件验满 T3，近战优先找能贴身的合法集火位置；本次指定 W33N55。该单次请求不改默认补防队体型。
- 在目标片按房间和波次允许指定 Keeper 通过武装中转房，边行动边治疗、还击。本次仅波次 `84796640` 在 `W30N51` 可用，仍不借此放行别的队伍、援建或他人控制房间。

## v0.78.622 — 分开维持入口 Keeper 与内区驻防

- W31N51 的 Keeper 仍由原 `W31N55` 波次接续。另设独立四槽内区驻防队列，首选 `W32N56`、备用 `W33N55`；限于已查通的源片路线，同一波一旦开孵就固定出兵房。选择前检查空闲 Spawn、孵化能量和整队 T3 用量。
- 两队的波次、补位、过洞释放分别登记，不会互相覆盖，也不会把新到的内区队判成 Keeper。两队均保留原先的满 T3、四人齐队、落点及武装通道闸门，本次不恢复援建。

## v0.78.621 — 四人入口常驻、内区拦截与战后援建闸门

- 可选的四人 Keeper 用独立固定 2×2 守点；新旧队分别占主阵与同样覆盖入口的接班阵。接班四只满 T3 并实际成阵前不交班；平时无敌也保持接班派发。W31N51 本次主阵配置为 `(46,18)`，不改变民用安全区边界。
- 已经进安全区的敌人优先交战。驻防队选有集火射程、可承受伤害的合法阵位，不会打不到时还守着 Rampart，也不会追出内区。只剩一支完整队时，先拦截内区还能攻击爬的敌人，再回入口。
- 援建按任务显式要求 Keeper 实到；有活的 ATTACK / RANGED_ATTACK 部件才封锁新派工人。纯 WORK 拆墙爬有射程就打，不阻塞援建。已有 Spawn 且仍有工地可继续援建，并补原蓝图内的塔工地；普通占领结案规则不变。

## v0.78.620 — 驻防可达进场阵位与射程内优先射击

- W31N51 官服：驻防队抵达东北入口 `(47,17)` 后，选择了有 Rampart 却不可达的内区集火阵位；原生 TeamL4 在东门近 y=29 交火后轮流穿门。驻防四人阵去不了首选阵位时，改用真实地形、占位、敌方直接攻击范围筛出的可达安全区 2×2，不再一直对同一个目标寻路失败。用同一帧共享路径和移动决策，不让四只分头挤路。
- 保持共用集火；成员够不到主目标时，改打自己射程内的敌爬，WORK 拆墙手、治疗和侦察均可作目标。相邻治疗不挡射击；抢占远程攻击意图的远程治疗只优先保有存活压力的队员。新增进场失败回退、实际射程和治疗冲突回归。

## v0.78.619 — 修复跨片小队强化断供和超时裸奔

- 官服 W31N55 的驻防队原波四只在出发前退场；TeamL4 对照队末只 `shard3_84795575_1` 在 `84795926` 结束等待，未经强化便出发。仓储有 XGHO2，但对应实验室在等待期内未及时补料。
- 有实际强化需求和空闲搬运时即时补算需求，不再要求 shard3 的 Lab 和经济派工周期同 tick 对齐。每趟只取送一种药，优先补已出孵队员正等待的品种；在保留 Spawn 和塔搬运的前提下，可用一只空闲车补药。普通房间原有 CPU 节流不变。
- TeamL4 的 R2H2、1W3H 和跨片驻防的满 T3 任务，出生后有 350 tick 强化窗口。最后一次强化意图生效并读回全身 T3 后才放行；超时或核验失败就在出兵房回收，不消耗裸爬的虫洞行程。普通强化仍是 200 tick；不改战斗走位和集火。

## v0.78.618 — 交火中散阵就近重组，治疗逐次重算

- W31N51 波次 84793790 在 78700033–38 阵亡，官服当时为 v0.78.614。回放显示四人始终未成 2×2，离开护墙后分头走向内区，敌方有十只武装爬且友塔无可用能量。本房散阵受火且没有护墙锚点时，也走共享的安全重组/撤离决策，不再回退到各走各的内区固定站位。
- 对治疗者按治疗能力排序，按实际距离和本轮还能调配的治疗优先救人。每派一次就扣预测缺口、重排，不把余下治疗继续固定给旧目标。新增 78700032 的散阵和治疗回归。

## v0.78.617 — 四人队散阵时保留健康护墙站位

- W31N51 回放 78698361：散阵治疗位在 (36,31) 的坚固护墙上，旧逻辑为补站位把它拉到无掩护格。现在优先固定已受健康护墙保护的人，让其他队员通过安全路线靠拢。只在找不到安全重组且全员可以向同一后方阵位转移时，才同步撤；两者均不安全便不强行离开掩护。
- 驻守编队用本房己方 Rampart 的实际剩余耐久先吸收攻击，再对可能落到爬身上的伤害应用 TOUGH。薄墙可能被先拆穿，不再按完全免伤估算治疗和走位。

## v0.78.616 — 跨片四人队入场还击，优先用护墙和集火

- W31N51 回放 78698335–78698365：四人队未整队就各自往内区站位，区外有射程也不还击，后排治疗位阵亡。现在入场先就近成阵，射程内可正常开火；优先选有可走私有护墙、能覆盖敌人的 2×2 阵位，不再交火中默认逐个进内区。
- 塔和驻守四人队优先集火可当轮击杀、其次可打穿治疗的敌爬。小队分配的自疗足够时，塔不抢奶；预测有生存缺口时只拨足够的塔，其余继续集火。无自疗的本地主防塔奶规则不变。

## v0.78.615 — 主防见敌再派，W31N51 优先修外墙

- 主防不再按安全模式倒计时出兵。安全模式结束后，本房看到还有攻击部件的敌爬（或仍在房内的已确认拆墙手）才派；优先覆盖受威胁防区，敌人刚进房时先补最近的可用防区。旧威胁记录不触发补员。
- 官服 W31N51 的五个外围护墙点常规目标加 10M（RCL7 为 39M，不超过结构上限）。优先补足在途核弹的叠加伤害和衰减余量，随后修外墙，达标后再补内墙；只剩安全内墙时修墙补员降到 1 只。警戒内侧修墙、已领取的维修任务和工人派发使用同一优先级。
- 主防孵化成功才登记 T3 需求，孵化期间按需分配 Lab、补药剂和能量，不做常驻预留。W31N51 警戒不再中断安全区内的强化、合成与卸强化回收搬运；搬运仍不能离开安全区。反应/卸强化冷却不阻止强化。

## v0.78.614 — 主防进护墙前获得治疗护航

- 移除 W31N52 专用侦察哨和见敌自动插一体机 keeper 旗的链路。旧哨兵退役，
  不动手动战斗旗或其他侦察及驻守逻辑。
- 本房主防在健康私有护墙外、已处于敌方有效攻击距离时，塔可对满血主防提交本 tick
  的治疗，避免等首轮伤害结算后才行动；治疗优先仍覆盖旧战斗小队塔指令。
- 进岗路线优先避开暴露格，保留唯一入口可走；沿已分配的健康私有护墙驻守不变。
  对纯远程仍可用现有 3 TOUGH / 37 ATTACK / 10 MOVE 的无自疗 T3 主防。

## v0.78.613 — 1W3H 等 Lab 任务完成再判定强化

- vlab 重打实测：任务登记会扫整个任务栈，第一名队员刚孵化、尚在排队强化时，
  严格 T3 小队就误判失败并撤销剩余孵化。等待当前 Lab 任务及强化意图结算，
  真正结束强化后仍缺部件才按原规则取消该波。

## v0.78.612 — 1W3H 必须全员完成 T3 才出发

- vlab 真实第二波有一只治疗位因 Lab 等待超时而未强化，却仍注册并参与进攻。
  `W1H3$3600` 现在只允许满 T3 单位注册，全员到齐才执行出击；失败的一波取消剩余
  队列并回收，保留模板的后续出兵节奏。其他体型不改变原强化兜底策略。

## v0.78.611 — 房间警戒期间允许孵化主防

- vlab 真实 W1H3 已越过房门，拆墙手对战斗旗所在 Rampart 产生 7,000/tick 的拆墙事件。
  守房检测到了受击，且有空 Spawn 与 5,600 能量，但主防被特殊房警戒白名单误拒。
  将 `meleeSentry` 列为防守角色；核弹撤离期的停孵规则不变。

## v0.78.610 — 四人队集结时不再原地互换

- vlab 的 W30N51→W31N51 实测：1W3H 四只均已真实孵化且完成 T3，但断开的队伍中，
  已经相邻的前两只互换位置，后两只无法归队。现在掉队时只移动有间隔的跟随者，
  前段保持不动；全队相邻后才继续向战斗旗走。不改主动避让、集火或塔治疗策略。

## v0.78.609 — 实战小队跟旗派发与主防塔治疗优先

- 用户 2026-12-10：在 vlab 用相邻 RCL8 出兵房验证 `W1H3$3600`。敌方控制旗可指向
  尚未看到的目标房；派发、控制旗和小队任务分开确认，避免首 tick 读不到新旗就中断。
- 明确作战旗目标在正常推进中不被周边敌爬替换，受威胁时仍执行原避让和撤退。
  本房作战小队不会提前占用需要治疗受伤主防的塔。
- vlab 实测定位：主防在 Lab 提交最后一次强化的同 tick 看到旧部件快照，误入回收；
  现在等下一 tick 确认真实强化结果，仍未完整时才回收。
- 私服返回非数组市场历史时沿用原有矿价回退，不再抛错干扰作战观测。

## v0.78.608 — 近战主防减少 TOUGH，塔先救主防

- 用户 2026-12-10：通用主防改成满 T3 的 3 TOUGH / 37 ATTACK / 10 MOVE，
  3,490 孵化能量，贴身原始伤害 4,440/tick。此前已孵化的 5/35/10 不提前回收。
- 主防掉血时，有能量且未被占用的塔先治疗最伤的主防，在见敌、脱战和节流 tick
  都优先于进攻、维修和其他单位治疗；旧式防守爬也不再在同 tick 指挥塔开火。
  无伤时继续按原规则配合守军集火。
- 185 个回归文件通过。新增本地引擎场景：三塔与一只主防，对四只脚本控制的
  满 T3 远程爬，逐 tick 记录护墙、血量、塔开火与实际治疗事件。
  验证仅靠塔治疗不能替代破墙后的掩护。本版只推 GitHub，不上传游戏。
- 模拟补充：改为墙外单格队列、三塔在内侧，区分只有前排交火和墙外后排远程覆盖。
  新增回归确认后排即使是塔的目标，也不会让主防下墙追击；不更改游戏运行代码。

## v0.78.607 — 房间通用近战主防，防区与护墙由配置定义

- 用户 2026-12-10：去掉主防对 `W31N51`、shard2 和固定横排的依赖。任意自有房
  显式配置 `Memory.rooms[房名].meleeDefense` 即可启用；支持多个不重叠的具名防区，
  以及在安全区内绕弯、斜接的私有 Rampart 路线。每区最多一只，补员不跨区。
- 已配置房的塔沿用按守军实际站位合击、优先救治、打不穿限频试探；
  保留未启用主防时 W31N51 原有跨片守军塔策略。普通房不受此配置影响。
- 独立迁移层保留旧 W31N51 开关、两个岗和已有分区的补员状态，不覆盖用户的新配置。
  [可直接填写的配置示例](docs/melee-defense.md)。本版只推 GitHub，不上传游戏。
- 185 个回归文件通过；在 shard3/E1N1 的本地战斗模拟复验连续护墙拦截、断点不跨和脱战回岗。

## v0.78.606 — W31N51 近战沿 Rampart 横移拦截

- 用户 2026-12-10：保留 (36,31)/(31,31) 两个防区，主防进入己方 Rampart 后
  沿 y=31 横移，优先贴到拆墙爬。每 tick 至多走一步；只走当前连通、可站、血量达标
  的己方非公开护墙。不跨缺口、不推挡路单位、不下墙追。已有贴身目标就从当前格攻击，
  脱战后仅沿可走的护墙回基准点，破口仍按原逻辑退到内侧。
- 两区分别记录受击或敌军抵近，安全模式结束后只补对应受威胁的区，每区一只；
  结束前的 500 tick 仍先准备两个岗，避免第一轮来袭时还在孵化。
- 塔仍只按近战**当 tick 实际站位**计算合击，不把下一步算进本 tick 的伤害。
- 184 个回归文件通过；本地引擎模拟验证连续护墙上横移、贴身攻击、脱战回岗，
  以及遇断点时不下墙。实地图中段 (35,31)–(37,31) 连通，西岗被地形墙隔开。
- 本版只推 GitHub，不上传游戏。

## v0.78.605 — W31N51 双近战 Rampart 驻守、塔治疗与轮换试探

- 2026-12-10：W31N51 回放 `78670305` 为两只 Hydralisk、一只 Ravager、一只
  Transfuser，四只全 T3；三塔打纯奶时未见掉血，北墙净损 6,760 HP/tick。
  后续 `78675011` 的 (37,31) 破口证明主防需要贴在北侧己方 Rampart。
- 新增仅限 shard2/W31N51 的显式开关 `Memory.rooms.W31N51.w31LocalDefense.enabled`：
  两只满体型 T3 近战分别守 (36,31)/(31,31)，不追击、不站破口。安全模式余
  500 tick 起准备；核弹撤离优先。体型 5 TOUGH + 35 ATTACK + 10 MOVE（3,350 能量）。
- 塔在交战中优先治疗受伤的近战/驻军；能破防时与近战或跨片小队集火，打不穿只在
  能量足够且能压过目标自疗的窗口限频轮换试探，实测不掉血即停火。其他房间不变。
- 184 个回归文件通过；本地引擎模拟确认两个岗只打相邻敌人，实伤 4,200/tick，
  低血 Rampart 会向内改岗。本版只推 GitHub；线上 2R2H 原有小队开关不依赖本版。

## v0.78.604 — deposit 远程守卫：不强化、有远程不派近战、风筝加固

- 用户 2026-12-09：远程守卫不要强化；派了远程守卫就不需要近战爬；检查风筝。
- `trySpawnDepositRangedGuard` 移除强化任务：22R25M3H **裸体**出发；
  模拟对实况 2×24A25M1H 无强化也能 55~72 tick 全灭、全程满血。
- 有存活的 `rangedGuard`（含 spawning）时不再派 10A `depositDefender`；
  已在岗的近战小守卫自动 `sendDepositCreepHome` 召回，避免抢位/堵路。
- `depositGuardKite` 加固：
  - 地形只取一次；跳过被 creep / 障碍建筑占用的格子，避免移动被引擎拒绝后原地挨打；
  - 没有比当前更远的落脚点就原地输出/自愈，不做无意义移动；
  - 保持「先 rangedAttack（≤3 格）再退」，仅近战贴到 ≤2 格时退。
- 测试：远程守卫任务栈禁止 boost、有守卫不派近战并召回、风筝避让占用格；
  全量测试通过后推送（默认不部署）。
## v0.78.603 — 塔打不穿就停火（伤害 ≤ 回复不再持续消耗）

- 用户 2026-12-09：伤害低于回复、打不穿就不要一直打。
- 通用塔逻辑：移除 Invader「打不穿也持续集火」分支；粘性集火也必须 `canBreak`。
  NPC 打不穿直接停火省电；玩家部队保留每 10 tick 一次 probe（不是每 tick 烧电）。
- W31N51 特例：probe/attrite 候选都先过 `canBreak`；打不穿就停火，
  只有上一 tick 实测掉血（实际伤害压过治疗）才继续追打。
- 测试更新：Invader 25H 贴身奶 / W31 hydra 打不穿 ⇒ 停火；可破防、联合破防、
  落单优先、粘性集火等行为保留。
- 全量测试通过后推送（默认不部署）。
## v0.78.602 — 修复塔对 >20 格目标不开火（塔的射程是整房）

- 用户 2026-12-09：shard2/E56S29 的 Invader 站在 (37,37)，三座塔在 (10~12,4~18)，
  距离 25~33 格，塔一直不攻击。
- 根因：`StructureTower.prototype.getDamageTo` 把距离 >20 当成 0 伤害，
  `towerDmgOn`/`canBreak` 恒假 ⇒ 目标被过滤，塔直接不选目标。
- 官方机制：塔在房间内**任意距离**都能攻击；`TOWER_FALLOFF_RANGE=20` 只是伤害
  衰减封顶，超过 20 格固定最低 150 伤/座（引擎 `tower_power` 把距离 clamp 到 20）。
- 修复：`getDamageTo` 直接返回 `calTowerDamage(range)`（>20 即 150），
  并把旧注释「超过 20 格塔根本打不到」纠正为「只有 150 伤/座但能持续消耗」。
- 现场 3 塔 × 150 = 450/tick，5000 血 Invader 约 12 tick 击杀。
- 新增 `test/tower-room-wide-range`；全量测试通过后推送（默认不部署）。

## v0.78.601 — 看到小一体机就放弃 deposit：撤任务、不采集不防守、不再重建

- 用户 2026-12-09：E50S30 的 deposit (10,31) 被 mikumiku 的小型 hybrid
  `a#B3D0C785`（3T XGHO2 + 8RA XKHO2 + 4M XZHO2 + 5H XLHO2，20 部件、满速风筝，
  3 格 128/tick、自愈 80/tick）守着；「看到这个小一体机并且没死就不采集和防守了，
  取消任务」「不要一直送爬」。
- 改动（`strategy_deposits`）：
  · 新增 `smallHybridThreat(room)`：玩家 hybrid（远程>0、奶>0、**任意强化**、≤30 部件）；
  · `createOrUpdateDepositMission`：房里有它就不建任务；另有 `Memory.depositAbandon`
    窗口（记到本次 deposit 消失时间），窗口内**即使它暂时不在视野也不重建**，
    避免它回家补能时又派一批采集爬去送；
  · `cleanFlag`：发现它就在场 → 撤旗 + 把在岗/在途爬全部 `sendDepositCreepHome`，
    并写 abandon 窗口。
- 注意：这只针对「小一体机」；普通 work/carry 小偷与 Zortea 特殊房流程不变
  （10A11M1H / 22R25M3H 远程守卫）。
- 测试：`deposit-defense` 新增「在场不建任务 / 撤旗+送爬回家 / 它离开视野也不重建 /
  deposit 过期后恢复」与「普通远程小偷不触发」负对照，全量回归通过。

## v0.78.600 — Zortea 坦克小队奶妈禁止任何强化（模拟：2×24A 同场会输）

- 用户 2026-12-09：「奶妈禁止强化」——只针对 **Zortea 特殊房 PB 坦克小队**；
  普通 PB / 外矿的 T1/T2/T3 强化车队不受影响（.599 的 XLHO2/LHO2 方案作废）。
- 改动：`PBZorteaHealerSpawnData` 不再生成任何强化任务（LO/LHO2/XLHO2 全不贴），
  体型保持 1R/20M/19H；坦克的 damage 强化（XGHO2 优先）不变。
- 模拟（`sim/zortea-tank-heal-sim.mjs`，按引擎 `_damage`/`_recalc-body` 逐行核对；
  结果记入 `sim/RESULTS.md`）：对方同型、奶妈同样不强化时 ——
  · 对方 2×T3 TOUGH（完全镜像）：贴身僵持（每 tick 净伤 224 < 治疗 228），
    3 格奶 10 tick 双方同亡（平局）；
  · 对方只有 1 个 T3 TOUGH 部件：我方贴身 ~12 tick 打死对方、自身近满血（胜）。
  ⇒ 奶妈不强化时，胜负取决于对方 T3 TOUGH 部件数；完全镜像打不死也磨不动 PB。
- 测试：Zortea 用例改为奶妈永不贴强化（T3 可用/只有 T1 两条路径都断言），
  并显式断言普通 PB 攻击手保留 D3、奶妈保留 LHO2 —— T1/T2/T3 车队不受影响。

## v0.78.599 — Zortea PB 坦克小队的奶妈不再贴 LO 治疗强化

- 用户 2026-12-09：「你的 tank 小队不要进行 LO 强化」。
- 原实现（.598）：坦克贴 damage 强化（XGHO2→GHO2→GO，T3 优先，2 个 TOUGH×30）；
  奶妈贴 heal 强化按 **LO→LHO2→XLHO2 最低可用档** ⇒ 默认就是 LO。
- 问题：LO（T1，治疗×2）19 HEAL = 456/tick，扛不住 Zortea 的 24A 近战
  （720/tick），贴了也是浪费。
- 改为：奶妈只用 **XLHO2（×4 = 912 > 720）优先、其次 LHO2**，两者都配不出就
  **不贴强化**（不再回退到 LO）；坦克的 damage 强化不变。
- 测试：`powerbank-zortea-tank` 断言坦克 T3 damage、奶妈 T3 heal 且不含 LO；
  新增「只有 LO 可用 ⇒ 奶妈不贴强化、坦克退回 T1 damage」用例。全量回归通过。

## v0.78.598 — deposit 不再派 PB 坦克：坦克只属于 Zortea 特殊房的 PB 采集小队

- 用户 2026-12-09：deposit 房派出了 `shard2_78660266_2`（depositMeleeTank，
  2×XGHO2 TOUGH+25M+23A 的 T3 坦克），而它只是 `deposit_E51S29_E50S30_10_31`
  的 deposit 任务 —— 房间里恰好有一个正在衰减的他家 power bank，
  deposit 守卫逻辑却按「有 PB ⇒ 派 PB 坦克奶小队」处理。
- 用户口径：**deposit 和 PowerBank 相互独立**。T3 TOUGH 坦克只属于
  「**有 powerBank 旗帜且房间在 Zortea 五格（E29S31 半径 5）内**」的 PB 采集队；
  普通 deposit 只派 10A11M1H 近战守卫（Zortea 特殊房 deposit 维持既有的
  22R25M3H 远程风筝守卫）。
- 改动：
  · `strategy_deposits`：删除 `pb` 分支、`trySpawnDepositMeleeSquad`、
    `depositMeleeTank`/`depositMeleeHealer` 处理器与角色优先级 —— deposit 模块
    不再含任何 PB 坦克逻辑；
  · `strategy_powerBank`：`spawnPBTeam` 在「PB 旗 + Zortea 五格内」改用
    坦克（2T/25M/23A，T3 damage 强化优先，无 HEAL）+ 专职奶（1R/20M/19H），
    其余 PB 任务保持原有攻击手+奶妈组合。
- 测试：`deposit-defense` 改为「有 PB 也只派 10A11M1H / 只有 PB 不派爬」并加
  源码 pin；新增 `powerbank-zortea-tank.test.cjs`（Zortea 房坦克+奶、普通房标准
  组合、负对照）。全量回归通过。

## v0.78.597 — Zortea 特殊房：远程守卫优先于采集/运输（仅推送，不部署）

- 用户 2026-12-09：E29S31 五格内的 deposit 房，以后先派远程守卫，再派采集/运输爬；
  远程守卫优先级高于 deposit harvester/carrier。
- exec 新增 `trySpawnDepositGuardFirst`：特殊房没有存活的 rangedGuard 时先尝试孵化，
  并让本轮直接跳过 harvester/carrier 补员；守卫孵出（含 spawning）后才放行。
  能量不足/没有空 spawn 时同样先挡住补员，避免采集爬把 spawn 占满、守卫一直排不上。
- 五格外普通房不受影响；PB 房仍按坦克+奶检查（在守卫之后）。
- 测试：守卫优先 / 守卫存活放行 / 普通房不受影响 / 源码顺序 pin；全量通过。
- 按要求只推 GitHub，不部署；线上保持 0.78.596。

## v0.78.596 — PB 坦克去掉自带 1H，改为 23A

- 用户 2026-12-09：坦克小队有专职 19H 奶，近战坦克不需要自带 HEAL；把 1H 改为 1 ATTACK。
- PB 坦克体型：2×XGHO2 TOUGH + 25 MOVE + 23 ATTACK（50 部件，3110 能量）。
- 模拟：该体型 + 1R19H20M 奶对 Zortea 1T3+25M24A / 1R19H20M 16 tick 全胜；
  对实况 2×24A25M1H 17 tick 全胜（坦克剩 3727 HP）。
- 测试更新后全量通过，推送并部署。

## v0.78.595 — shard2 PB 门槛 4000；deposit 分级驻守（Zortea 远程 / PB 坦克奶）；修 XGH2O 异常

- shard2 powerBank 采集阈值 6000 → **4000**（其他 shard 仍 6000）。
- 修复线上 `RESOURCE_XGH2O is not defined`：npcConvoy 改用本地字符串常量，
  线上 errorCount 1396 / lastError 不再增长。
- deposit 房防守分级（用户 2026-12-09 最终版）：
  - **普通房**：只有采集/运输爬时派 10A11M1H 小守卫；杀完在 deposit
    **range 3~4** 驻守（不在 2 格内堵路线）；优先 WORK，其次 CARRY，
    跳过 ≥10 攻击部件的大攻击爬。非 Zortea 的武装大攻击爬不触发重装小队。
  - **Zortea 特殊房**：E29S31 是 Zortea 的 RCL8 核心房（另有 E29S27/E31S34）。
    五格（房间线性距离）内的 deposit 房遇到 Zortea 时，纯 deposit 用
    **单只 22R25M3H** 远程驻守（不配奶），风筝近战；没遇到 Zortea 走普通流程。
    实况：E31S30 有 2× attacker-E29S31（24A25M1H）在抢采；E37S30（八格）
    暂未发现 Zortea，保持普通。每房遭遇写入旗记忆 `zorteaSeenAt/zorteaSample`。
  - **PB 房**：2×XGHO2 TOUGH+25M+22A+1H 近战坦克 + 1R19H20M 奶，
    清完敌方爬后正常打 PB，一对老了/死了自动接力下一对；强化省资源
    （坦克 TOUGH 用最高可用档，奶用最低可用档）。
  - 模拟：单只 22R（KO）风筝 Zortea 1T3+25M24A + 1R19H20M 全胜（35~43 tick）；
    对实况 2×24A25M1H 也全胜（KO 28~41 tick，无强化 55~72 tick），全程满血。
    坦克+奶对 Zortea 小队 16 tick、对 2×24A 17 tick 全灭。
- 测试：deposit-defense 覆盖普通房/Zortea 五格内外/PB 分级与风筝行为；全量后推送部署。

## v0.78.594 — deposit 被抢时派 10A11M1H 小攻击手

- 用户 2026-12-08：检查 deposit 任务，发现有人抢就派小 attack 打敌方采集爬。
- 现场：E40S33（home E41S29）有 Dakryolith 的 `Depositminer1E40S33`（20 WORK）；
  E54S30（home E51S29）有 3 只 mikumiku `a#…`（22 WORK）。PowerHarvester/PowerHealer
  （WORK=0）不算采集爬，不主动打。
- 新增 `depositDefender`：
  - `StrategyDeposits.trySpawnDepositDefender` 在 deposit 目标房可见且有非 NPC、
    WORK>0（采集）或 CARRY>0（运输）的敌方爬时，从 home spawn
    **10 ATTACK + 11 MOVE + 1 HEAL**；
  - 同一旗同时只保留一只，死后 300 tick 冷却才可再派；
  - 目标优先级：WORK 采集爬 > CARRY 运输爬；**ATTACK+RANGED_ATTACK ≥10 的
    大攻击爬不选**，不追着打；
  - 杀完/暂时无目标：在 deposit **range 3~4 驻守**（用户 2026-12-08：不要落在
    两格内堵采集路线）；有新抢矿者再出手；
  - TTL≤200 或旗被撤 → 回家回收；ROLE_PRIORITY 10。
- 测试：新增 deposit-defense；全量测试后推 GitHub 并部署。

## v0.78.593 — 取消 lab 反应的房间能量门槛

- 用户 2026-12-08：lab 反应不消耗能量，为什么还要看能量？门槛放低/取消。
- `StationLab.needReaction` 删除本房 storage+terminal 能量 ≥10 万/13 万的门槛：
  `runReaction` 只消耗两种矿物，不消耗 energy；shard3 的 bucket<8000 CPU 保护保留。
- 结果：E41S29（能量约 86k）也能正常选反应并填充 center labs；全房 lab 不再因
  能量数字停摆/反复清空反应。
- 工厂修复（同轮）：
  - 删除 `StationFactory.exec/needPower` 的账号级 `isEnergyAbundant()` 门槛：
    任一房缺能会把所有有 PC 的工厂一起重置（E34S29 20 万能量也不工作）；
  - `noLevel/highLevel` 的本房能量门槛 **10 万 → 5 万**；
  - E34S29（P12 OPF1）已进入 fill alloy；E41S29（P13 OPF2，约 86k）现在也能开始
    基础/高等级配方；P13 只有在工厂选中 level>0 配方时才施加 OPF2（noLevel 优先）。
- 全量测试后推 GitHub（按政策不自动部署）。

## v0.78.592 — 孵化格被占死时主动腾位（spawn 不再永久卡在 remainingTime 0）

- 用户 2026-12-06：shard2/E51S29「完全卡住」。
- 现场：Spawn1（11,15）的 `spawning` 在 `remainingTime 0` 上卡了 100+ tick，
  creep `shard2_78649234_3` 一直放不出来。引擎 `_born-creep` 要求 8 邻格至少
  一个可放（非墙、非 OBSTACLE 建筑、无 creep）；该蓝图上方三格是墙、左右下
  三格是 extension，只剩 (10,16)/(12,16) 两条路格 —— 原地修 storage rampart
  的 worker 和排队补能的 carrier 把它们长期占死，spawn 每 tick 重试每 tick 失败。
- 修法：`StationHive.rescueWaitingSpawns(rooms)`，在主循环 **creep 任务执行
  之后**运行（引擎同一 tick 先结算 movement 再跑 spawn tick）：
  · 找出 `spawning.remainingTime <= 0` 的 spawn，按引擎同一套规则枚举孵化格；
  · 已有一格空着 → 不打扰；全被己方爬占着 → 把其中一只挪到相邻空位
    （非墙、无障碍建筑、无爬），覆盖本 tick 移动意图；
  · 找不到空位就下个 tick 再试，不发无效 move、不抛错。
- 测试：新增 `test/spawn-hatch-rescue.test.cjs`（两格全堵 → 挪一只 / 已有空格
  → 不动 / spawn 未在等待 → 不动 / 无空位 → 不发 move / 挡路爬在孵化 → 跳过），
  全量回归通过。

## v0.78.591 — 驻守爬闲置时拆低级 invader core（别再看着它发呆）

- 用户 2026-12-06：shard2 `shard2_78647798_2`（E51S26 的 outerHarvestDefenser，
  6M/4A/1H）驻守 E52S26 时，房间 (23,17) 有已部署的 lv0 invader core，
  它却原地 park 等 coreBuster 专队走完 150+ tick 行军。
- 现场：该爬的任务带 `outerInvaderOrder`（E52S26:78647798，result
  `target-now-kites`、无活体敌人），raid 控制器在「操作已结束/无目标」分支
  直接 `garrison`；legacy `outerDefense` 的注释也明确「防守爬只打活体敌人」。
- 修法（用户 2026-12-06「看到 invader core 也打」）：
  · raid 控制器新增 `strikeIdleCore`：无危险时若房里有**已部署且等级 ≤1**
    的 core（1 级不刷怪、无塔），直接 attack/rangedAttack/接近；接进
    `engageOrGarrison`、`tryGarrison` 和「胜利后驻守」分支，core 优先于 park。
  · 同规则接进 legacy `outerDefense`（`defenderCoreTarget`，同 tick 同房缓存）
    并让 `outerDefenderIdleShouldRetire` 在有可拆 core 时不按闲置退役。
  · 未部署（攻击无效）与 ≥2 级（有塔+刷怪）的 core 仍交给 coreBuster 的
    T3 专队，驻守爬不硬啃。
- 测试：新增 `test/outer-core-idle-strike.test.cjs`（激活成员/非成员、近战/
  远程/接近、未部署/2 级不碰、负对照）；`outer-defense.test.cjs` 重写
  「不啃 core」用例为「有窝时岗位优先、没窝时拆已部署低级 core」。

## v0.78.590 — 同房寻路不再允许「出房绕行」：主房民用爬不会走出边界挨打

- 2026-12-08 用户现场 shard2/E51S29：carrier `shard2_78644806_2`（33C/17M）
  的任务全在本房（fillHive (15,19) + fillRes (5,14)），却从自家北边界走出去，
  在 E51S30 (18,3) 被 NPC 打。它没有跨房任务，`memory._move` 也没有跨房目标。
- 根因在移动层，不在任务层：`超级移动优化hotfix` 的 betterMove 在**同房**分支
  只设了 maxOps 和 roomCallback，没设 `maxRooms` ⇒ `PathFinder.search` 用缺省
  的 **16**；而 `roomCallback`/`bypassRoomCallback` 对任何房间都返回代价矩阵
  （未缓存的房间用 emptyCostMatrix，连障碍都没有）。于是房内走廊被爬堵住、
  或绕墙更贵时，解出来的是「出门绕一圈再回来」。
- 实测对照（console，E51S29 (18,1)→(32,41)，同一组 plain/swamp 参数）：
  `maxRooms:1` = 50 格全部在本房；`maxRooms:16` = 66 格、其中 13 格在 E52S29，
  两者 cost 都是 148 —— 一样便宜，但 16 的那条要出房。
- 修法：`findTemporalPath` 与 `findPath` 的同房分支都补
  `PathFinderOpts.maxRooms = PathFinderOpts.maxRooms || 1`，与原生 moveTo 的
  单房语义一致。调用方显式传 maxRooms（如外矿撤离用的 `maxRooms:2`）不受影响；
  跨房目标仍按 `route.length + 1` 放开。
- 回归：新增 `move-same-room-guard`，用桩 PathFinder 抓取真实 opts，覆盖
  ①同房钉 1 ②显式 maxRooms:2 保留 ③跨房 route.length+1 ④findTemporalPath
  同房也钉 1；负对照删除两处守卫后同房 maxRooms 回到 undefined（即 16 房搜索）。
  全量 178 个测试通过。
- 本版只推 GitHub，未上传游戏。

## v0.78.589 — 外矿 carrier 按需体型加 10C 下限，不再产出 2C1M 迷你车

- 2026-12-08 现场 shard2：`shard2_78644333_3` 的 body 是 `2C+1M`（150 能量、
  100 容量、3 部件），绑定 E54S21 矿点（`pathTime` 79~86）。单趟 160+ tick 只带
  100 能量（≈0.6/tick），而该源产出 10/tick；它还把 `carryAssigned` 记满，让
  下一轮补员认为「运力已够」不再派车，同时占一个 spawn 槽位跑满 1,500 tick。
- 成因：v0.78.500 的按需体型 `carrierTargetCarry = ceil(min(share, gap) * 1.1)`
  没有下限。车队只差 1 个 CARRY 部件时 `gap=1` ⇒ `targetCarry=2` ⇒ 恰好孵出
  2C1M；同批还有 6C3M、4C2M（线上 `<20 部件` 的车共 8 只）。
- 现在 `targetCarry` 有 `OUTER_CARRIER_MIN_CARRY = 10` 下限（10C/5M，600 能量），
  取自 `sim/RESULTS.md` 实测的最小能跟上产出的体型。残余缺口仍决定「要不要
  派车」，下限只决定「派多大的车」；预算不足时照旧由
  `getOuterHarCarrierBodyConfig` 按可负担上限收缩。
- 回归：`outer-bootstrap-tail` 复现现场（`pathTime` 80 → need 32C，一只 31C 车
  留下 1C 缺口 + 容器积压）断言产出的必须是 10C/5M，并附反向对照（32C 覆盖
  已满时一只都不孵）；`outer-builder-balance` 的重叠车用例从 6C/3M 改为
  10C/5M。负对照：把下限改回 `Math.max(1, ...)` 后两个用例都按预期失败
  （`got 2C/1M`，正是线上那只）。177 个测试全部通过。
- 本版只推 GitHub，未上传游戏。

## v0.78.588 — NPC 车队按 deposit/powerbank 模式自动插旗 + 容量/强化计算

- 用户 2026-12-08：对照 deposit/powerbank，有 NPC 小队才插旗；ob 看到一次
  记录情报后派指定任务；计算搬运容量和是否强化。没有车队时不得预插旗。
- NPC 车队本地任务改为：
  - observer 扫描到系统车队（owner `Screeps`，`creep<24hex>_<n>`，XGH2O）后
    **自动在目标房创建 `npcConvoy_<home>_<room>` 旗**，旗 memory 保存
    `{resource,cargo,amount,deathTick,seenTick,expires,x,y,auto}`；
  - 无视野时使用旗/Memory 里的一次性情报派发，不需要持续视野；
  - 无车队/情报过期时自动移除 auto 旗；旧 `energy/cargo=[]` 误任务执行端直接回家；
  - 按整个车队 XGH2O 总量计算搬运数（25C25M=1,250/只，最多 4 只）；
    一趟装不下且 `StationLab.boostAble` 能配出容量强化时，按 deposit carrier
    同口径加 KH（30/part）强化任务，否则不挂注定卡住的 boost 链；
  - 未看到车队时 observer 扫描按 `RECHECK_INTERVAL`（37 tick）轮询，避免
    v0.78.587 的每 tick 请求把 shard3 CPU 推到 21/20。
- 误建的 `npcConvoy_E34S29_E30S30` 旗已删除；现在无车队时没有旗。
- 测试更新；全量测试后推 GitHub 并部署。

## v0.78.587 — NPC 车队单次目击插旗任务 + 外矿危险途经房立即退出

- 用户 2026-12-08：NPC 车队任务改为插旗设计，只需看到一次视野并记录时间/信息，
  不需要持续视野；同时修复 shard2/E41S29 外矿爬在边界反复横跳。
- NPC 车队本地 salvage：
  - 支持 `npcConvoy_<home>_<room>` 旗（旗放在目标房，Memory 配置仍兼容）；
  - 无视野时只请求 observer 扫描（E30S30 由 E34S29 的 observer 覆盖，距离 4）；
  - 一次目击即把 `{resource:XGH2O,cargo,deathTick,seenTick,expires}` 记录到
    Memory 与旗 memory，之后无视野也可派发；不再每 tick 盲目请求/派发；
  - 只认系统账号 `Screeps`、名字 `creep<24hex>_<n>` 的 XGH2O cargo，及其
    XGH2O 墓碑；普通 energy 墓碑/掉落不再生成任务；
  - 旧 `resource=energy,cargo=[]` 误任务在执行端直接回主房回收；
  - 仍按 4 只上限、deathTick 前 LOCAL_LEAD+路程派第一波。
- 外矿途经房：
  - `moveOuterCarrierOnRoad` 入口增加 inside-danger 退出：民用爬一旦身处
    危险途经房（如 E48S29 有 Invader），立即朝主房边界退出，不再继续沿
    缓存路深入后被撤退逻辑赶回，消除 E48S29/E48S30 跨边界反复横跳
    （实测 shard2_78642330_3）；战斗爬仍豁免。
- 测试更新（npc convoy local salvage / outer transit avoid），全量测试后推 GitHub 并部署。

## v0.78.586 — 全防守体型 TOUGH 填充对比：仅 ranged-plus-hybrid 取 3 对（4,200 场引擎模拟）

- 用户 2026-12-07：其他体型也加 TOUGH 对做对比；考虑战斗速度和孵化时间，
  选最好的一批结果，每组至少 100 次模拟。
- 方法：`sim/audit/body-tough-matrix.mjs` + `body-tough-fixture.js`，直接跑真实
  引擎战斗（移动/疲劳/伤害/治疗/强化/部件损毁）；防守 AI 对齐
  `OuterInvaderDefense.fightSingle`（近战贴身后只攻击不奶；远程自愈+RA+后撤），
  敌方按官方 Invader 直走一步并治疗最残友军。40 个体型 × 3 地形 × 35 随机
  站位 = **每组 105 局、共 4,200 场**；孵化时间按 3 tick/部件另算。
- 结论：
  - 每对 TOUGH+MOVE 只增加 2 部件 = **+6 tick 孵化**，所有家族清场 p95 基本不变；
    TOUGH 只买到血量余量（例如 melee-plus-healer 最低剩余 91.5%→94.4%→96.0%
    对应 T5/T8/T11，但 p95 总时间 124→147→165）。
  - 10 个家族里 9 个的**生产体型就是总时间最优**，不加 TOUGH。
  - ranged-plus-hybrid：**3T+4RA+11M+4H**（2,180E / 22 部件 / 66 tick）
    105/105 全胜、最低剩余 82.7%、p95 总时间 128；原 5 对方案 26 部件/78 tick、
    最低 85.7%、总时间 139 —— 多 12 tick 只换 3% 余量，清场不变，故改为 3 对。
  - 填充件放尾部（RA 前、CARRY 后）同 22 部件仅 76/105：填充件必须放最前吸伤。
  - melee+healer 的 ATTACK 前置虽快 7 tick，但保守持续对拼边界差 20 血失败，
    生产保持 MOVE 前置。
- 仅推 GitHub（按部署政策不传游戏）；177 个测试全绿。详见
  `sim/audit/body-tough-results.md`。

## v0.78.585 — ranged-plus-hybrid 填充件改 1TOUGH+1MOVE（血量/能量最优）

- 用户 2026-12-07：比较 CARRY 填充与 1Tough1Move 配置，求最优解。
- 官方重量/疲劳：TOUGH 计入移动重量、空载 CARRY 不计；保持 MOVE=重量 即
  平地 1 格/tick。因此每加 1 TOUGH 必须配 1 MOVE：
  - **TOUGH+MOVE 对**：60 能量 = **200 血**（两部件各 100 血）→ 0.30 能量/血；
  - **CARRY**：50 能量 = 100 血 → 0.50 能量/血；
  - 同为 2300 预算：5 对 T+M = **2600 血** vs 6 CARRY = 2200 血（多 400 血；
    部件 26 vs 22，spawn 78 vs 66 tick）；同 2200 血只需 3 对（2180 能量，省 120）；
  - 50 部件上限：17 对 T+M = 5000 血 / 3020 能量（全 CARRY 5000 血要 3700）。
  - 前缓冲（保住 RA 输出更久的时间）CARRY 略优（50 vs 60 能量/100 血），
    但总血量/能量 T+M 完胜；planner 评分按总血算，故取 T+M。
- 方案：ranged-plus-hybrid 体型改为 **5TOUGH + 4RA + 13MOVE + 4HEAL**
  （2300 能量、2600 血、26 部件），TOUGH 最前、HEAL 最后。
  引擎实测：平地 40 格 40 tick（满速）；1/2/3 只 Invader 全胜，2590~2600/2600 血。
- 177 个测试全绿；按部署政策只推 GitHub。

## v0.78.584 — ranged-plus-hybrid kiter 的 MOVE 14→8（空载 CARRY 不计重量）

- 用户 2026-12-07：6C4RA14M4H 明显可以把 M 改小，仍应能一步一 tick。
- 引擎实测（external/Screeps-Simulation，官方 move_weight 只算非 MOVE/非
  CARRY 部件 + 载货）：
  - 平地 40 格：M8 = 40 tick、M14 = 40 tick（都是 1 格/tick），M7 = 79 tick；
  - 沼泽 40 格：M8 = 196 tick、M14 = 118 tick（沼泽靠额外 MOVE 提速）。
- 战斗模拟（1~3 只 Invader × 平地/沼泽 × 3 种子）：M8 体型 18/18 全胜、
  满血，只是沼泽清场慢一些（92/118/152 vs 77/102/142 tick）。
- 修改：
  - `ranged-plus-hybrid` 体型 6C+4RA+**8M**+4H，费用 2600→**2300**
    （RCL6 容量 2300 内即可出）；6 个空 CARRY 保留作廉价血量（300 能量
    换 600 血，且不计移动重量）。
  - `oipPlainSpeed` 改为官方重量口径（CARRY 不计入），此前把 CARRY 当成
    重量逼出了 M14；相关测试断言同步更新。
- 177 个测试全绿；按部署政策只推 GitHub。

## v0.78.583 — 外矿 Invader 防守全量模拟，其余组合测试后放开

- 用户 2026-12-07：大量模拟并打开其它未启用的 Invader 防守策略。
- 引擎模拟（external/Screeps-Simulation，NPC Invader 固定 5M+4A+1RA/只）：
  6 种防守体型 × Invader 1/2/3 只 × 平地/沼泽 × 3 种子 = **108 场全胜**。
  - 近战体型（two-melee / melee-plus-healer）：平地 23~42 tick 清场、
    剩余 64~86% 血；沼泽 79~137 tick、剩余 51~86%。
  - 远程体型（two-ranged / ranged-plus-hybrid / ranged-plus-healer / kiter）：
    100% 血、平地 32~89 tick、沼泽 75~152 tick；kiter(13RA) 最快（27~43）。
- 选型模型矩阵（Invader 组合 × 容量）：能产出方案的组合 ungated=0（全部放行）；
  纯奶、melee+ranger 等 planner 本身无方案，继续 group-hold。
- 本轮放行/放宽：
  - two-melee、melee-plus-healer、ranged-plus-hybrid、ranged-plus-healer
    四类多怪组合加入严格 profile 验证器（此前只有 plan key 没有验证入口）；
  - kiter 家族从「强化 hybrid + 无强化 ranger」放宽为「一只 GO/KO/UH/ZH
    强化 + 一只无强化 melee/hybrid/ranger」，并要求方案回合 ≤30（排除
    68/95 回合的马拉松组合）；
  - fighter+healer 家族的奶妈上限放宽到 heal 120（LO T1）。
- 测试：组合正/负例、回合上限钉、放行门控钉。177 个测试全绿。
- 按部署政策：本版只推 GitHub，不上传游戏。

## v0.78.582 — 远程 kiter 部件顺序修正：RA 最前、HEAL 最后

- 用户 2026-12-07：质疑 `boosted-hybrid-pair-kiter` 的 `[HEAL, MOVE, RA]`
  排列 —— HEAL 放最前、RA 放最后。
- 引擎事实（官方 `processor/intents/creeps/_recalc-body.js`，本地
  `external/Screeps-Simulation` 有 `damage_recalc_body_from_tail` 回归）：
  总 hits 从身体**尾部**倒序回填 ⇒ **头部部件先被打掉**；TOUGH 的减伤折算
  也从头部顺序生效。
- 旧排列把 HEAL 最前（最先死、RA 最安全），正好反了。所有远程方案统一改为
  `[RA…, MOVE…, HEAL…]`：先损失输出，MOVE 居中，HEAL（保命）最后；
  `ranged-plus-hybrid` 的 CARRY 留在最前。近战方案原本就是 HEAL 最后，不动。
- 测试：E52S29 用例增加体型顺序断言（首部件 `ranged_attack`、末部件 `heal`）。
  177 个测试全绿。
- 按部署政策：本版只推 GitHub，不上传游戏。

## v0.78.581 — 低级房 upgrader 动态放宽；E52S29 强化 hybrid+ranger 组合放行

- 同步：GitHub 直连（github.com:443）被 TLS 拦截，已用 GitHub Git Data API
  把远端 main（并行会话 v0.78.579/.580）的文件内容同步到本地并提交。
- 用户 2026-12-07（E41S19 upgrader 太少、能量溢出）：
  - `strategy_lowLevel` 的 upgrader 数量闸门动态化：默认上限 3 只，房内容器
    能量积压 >1500 / >3000 时放宽到 4 / 5 只；仍受 hive 缺能闸、spawn 与
    「本 tick 付得起」约束。E41S19（容器约 4.2k）上限变 5，把溢出能量转成
    升级进度；容器回落到阈值以下自动收回到 3 只。
- 用户 2026-12-07（E52S29 不派 defenser）：
  - 现场：2 只 Invader = 强化 hybrid（1A/1R/5M，GO/KO/ZH/UH）+ 无强化
    ranger（0A/3R/5M）。planner 能给出 `boosted-hybrid-pair-kiter` 反制，
    但旧已验证白名单没有这条组合 → dispatch 一直 group-hold，整场 raid 0 兵。
  - 新增 `isTestedBoostedHybridRangerPair`（严格校验该 profile），并在
    `testedGroup` / `testedGroupPlan` 放行 `boosted-hybrid-pair-kiter`。
- 测试：outer-invader-plan 增加该组合正/负例；outer-invader-operation 增
  门控钉；lowlevel-carrier-cap / lowlevel-economy-priority 按动态上限更新。
  177 个测试全绿。
- 按部署政策：本版只推 GitHub，不上传游戏。
## v0.78.580 — 核弹前全员撤离，越过房间边界后继续在外等待

- 2026-12-07：shard2/W31N51 第二枚核弹的回放在 `78623845` 显示全房伤害，
  4 只在房内的己方 creep 消失。旧路径只认 W31N51、跨边界即释放任务，
  且碰上 PvP 警戒时移动可能被安全区规则改写为回核心区。
- 任意有视野的房间距核弹落地不超过 250 tick 时，普通 creep 与 PC 优先走可达出口，
  不走即将中弹的邻房。越界后再往内走，不在单格出口走廊停车；保留撤离状态和
  原任务栈，直到相关核弹落地后 3 tick 才恢复。外来单位到达受威胁的共享边界也先等待，
  相近的多枚核弹延续同一窗口。
- 撤离动作不受低 CPU 角色节流或 W31N51 安全区围栏拦截；其他任务的移动不会在
  撤离或停车时接管。同房暂停孵化及 PC 重生，常规核弹前修墙逻辑保持不变。
- 177 个回归测试文件通过；本地模拟用注入倒计时验证 6 只爬均穿过单格出口，
  未堵在出口或回到目标房。本版只推 GitHub，未上传游戏。

## v0.78.579 — shard3 冷启动测量与削峰（CPU 上限保持 20）

- 2026-12-07：线上 v0.78.578 的 shard3 短窗均值约 18.7 CPU、bucket 5639。
  旧相位采样在挂载之后开始，不能用来归因重载成本。本版在首次触碰 Memory、
  挂载和运行之后分别取样；`Memory.codeHealth.coldBoot` 保留最近一次 shard3
  全局重启的前 50 tick 概况：首 tick、峰值及其 tick、BetterMove 实际寻路次数、
  bucket 起止和采样完整性。不在稳态持续采样，不把 BetterMove 次数当成全引擎计数。
- 前 50 tick 按阶段恢复可延后的市场、道路迁移、主动蓝图规划、闲聊、自动可视化。
  主要流程用到 18 CPU 时不再启动这些后台工作；每 tick 最多启动一项。防御、房间经济、
  已在途任务、Power Creep、跨片交接和手工蓝图显示不走该闸门。移除 shard3
  新全局首房的一次冗余移动缓存清理，保留后续逐房的原有维护节奏。
- 闲聊关闭时不求值约 450 KiB 语料；运行时重新开启、手动 `TalkAll()` 和
  `creep.randomSay()` 都仍可按需加载。两份语料仍随上传包交付。
- 修复新 Memory 在未命中相位采样的健康统计 tick 上读取空 `codeHealth.phases`。
  新增冷启动回归与负对照。本版仅推 GitHub，不上传游戏；实际降峰幅度待下一次批量上线实测。

## v0.78.578 — 外矿驻守彻底稳定：不再自占横跳/死角/战后离开

- 用户 2026-12-07（`shard2_78620502_1` 驻守一直在移动；打掉 invader 后爬
  仍离开房间、恢复左右横跳）：
  - `station_sources.parkOuterDefender`：`pos.lookFor(LOOK_CREEPS)` 会把驻守
    爬**自己**算进去 —— 旧逻辑永远认为脚下被占，每 tick 重挑相邻格，实测在
    E32S29 (9,2)/(9,3) 来回横跳。现在排除自己；并要求驻守点至少有一个可走
    邻格（拒绝「走不出去」的死角），附近找不到合格位置时返回 false 由调用方回收。
  - `strategy_outerInvaderDefense.run`：战斗结束（op 已结束 / 成员丢失 /
    until 过期 / plan 缺失）时，在矿房外的 defenser 不再直接回家回收 ——
    只要记忆里的矿房已清（零 Invader、非 mixed/unknown）就走回矿房驻守；
    矿房仍有危险才撤退/回收。
  - 胜利驻守分支改为**原地治疗**（自愈 / 3 格内友军 rangedHeal），不再调用
    会追着伤员走的 healOuterAfterInvader，保证找到位置后停住直到新 Invader。
- 测试：outer-defense 增加「脚下只有自己不得判被占」「死角不得驻守」；
  outer-invader-operation 增加「战后在矿房外必须走回驻守、不得回收」。
  176 个测试全绿。
- 按部署政策：本版只推 GitHub，不上传游戏。

## v0.78.577 — shard2 deposit 采集上限 100；超限即时撤旗清任务

- 用户 2026-12-07：shard2 的 deposit 最大 lastCooldown 改为 **100**，达到 100
  不再采集；超限/失效的 deposit **直接删除旗子和任务**，不等爬自然收工。
  - `MAX_COOL_DOWM_DEFAULT`：shard2 120 → 100（`Memory.marketSettings
    .depositMaxCooldown` 仍可覆盖；MIST 按一半 = 50）。
  - `cleanFlag`：超限/失效时，把所有带该 flagName 任务的爬（在岗/在途/
    孵化中）用 `sendDepositCreepHome` 清任务送回家回收，然后立即 remove 旗子。
- 现场清理（shard2）：E36S30 (36,5) 的 metal deposit 已挖到 112 ⇒ 已撤旗，
  1 采掘 + 3 搬运已进入 recycleCreep 回家；另一处 (5,39) 才 65，继续采。
- 测试：deposit-threshold / deposit-flag-cleanup 按 100 更新，钉住
  「超限撤旗 + 清任务」。176 个测试全绿。
- 部署条件（用户本次）：shard3 bucket > 6000 才上传游戏；当时 bucket = 5005
  ⇒ 本版只推 GitHub，随下一批集中部署。

## v0.78.576 — keeper 按 regen source 等级扩体型；塔先打落单 Invader

- 用户 2026-12-07（E34S29）：power creep P12 用 PWR_REGEN_SOURCE 3 级强化本房
  两个 source（每 15 tick 各 +150 = +10/tick），加自然再生 10/tick ⇒ 20/tick；
  旧 keeper 6 WORK 只能挖 12/tick，再生能量在源里浪费。
  - `getHarvesterBodyConfig`：`lastPowerTime` 在 3000 tick 内且等级 >0 时按
    regen = 3000/300 + level×50/15 计算所需 WORK（每组 2 WORK = 4/tick），
    组数上限 16（50 部件）。等级 3 → 10W/5M/3C；等级 5 → 14W/7M/4C；
    低能量仍按付得起的组数缩，不引入新地板；过期标记不放大体型。
  - keeper 接班本来就按 WORK 数判 undersized，现役 6W keeper 会被更大体型替换。
- 用户 2026-12-07（E53S21）：塔一直集火两只互相奶的大 healer，无视落单的
  2A/3RA 攻击手。`station_tower` 新增「先打落单的」：
  - 3 格内没有敌对奶妈支援、且塔能破防的目标优先（威胁降序、残血优先）；
  - 当前粘性目标本身在落单名单里时保持集火（不逐 tick 换目标）；
  - 打不穿的奶妈、玩家 probe、W31N51 专属窗口等原逻辑不变。
- 测试：keeper-shard-sizing 增 regen 3/5 级、过期、低能量四例；
  tower-target-breakable 增 E53S21 落单优先级用例。176 个测试全绿。
- 按新部署政策：本版只推 GitHub，不上传游戏。

## v0.78.575 — salvage 搬运改 1C1M 交替；部署策略改为只推 GitHub、批量上线

- 用户 2026-12-07：NPC 小队 salvage 的搬运爬改用 **1C1M 交替**
  （`[CARRY,MOVE]×25`，即 1C1M1C1M…），不再写 25C+25M 分组；总部件数、
  容量（XKH2O 强化 5000）、成本都不变。跨虫洞/本地 salvage 都走同一
  `haulerBody()`；战斗爬（FIGHTER，TOUGH 必须在前）不受影响。
- 用户 2026-12-07 部署策略（已写入 AGENTS.md）：默认只提交+推送 GitHub，
  **不逐次上传游戏**（热重载/部署节奏太占 CPU）；不重要的改动先入仓库，
  累计多次后集中部署一次；仅用户明确要求或线上紧急故障时立即部署。
  本版只推仓库、不部署。
- 测试：全量回归（体型断言按 carry/move 计数，不受排列影响）。

## v0.78.574 — E50S20 salvage 待命格扩到 5 个（吃满 2.5 万 XGH2O）

- 用户 2026-12-06：shard2/E50S20 的 NPC 小队是 11 只（5 只 cargo 各 5000 XGH2O），
  首版档案只有 4 个待命格，intel 会把 cargo 截断到 4 只、漏掉 5000。
- E50S20 档案 wait 增加 (21,6)，SALVAGE_WAIT 长度 → 5：intel 重发后
  shard3 的同一 mission 会按 5 只 cargo 更新（cargo.join 变化触发重发），
  5 只搬运全部出动。
- 测试：176 个测试全绿（档案默认值不影响既有用例）。

## v0.78.573 — 跨虫洞 salvage 支持 E50S20 档案

- 用户 2026-12-06：跨虫洞获取 shard2/E50S20 的 NPC 小队资源。
- `strategy_npcConvoy`：
  - salvage 路线从硬编码常量改为 `SALVAGE_PROFILES` 档案 +
    `Memory.npcConvoySalvageProfileRoom` 选择（缺省 E40S30，原行为不变）；
  - 新增 E50S20 档案：home = shard3/E53S21（RCL8、3 spawn、storage 9.9 万能量），
    route = E53S21→E53S20→E52S20→E51S20→E50S20，
    out = shard3/E50S20 (22,5) → shard2，back = shard2/E50S20 (4,15) → shard3，
    入口旁待命格 4 个；intel/观测请求/任务 handler 均按档案切换；
  - scouter 监视新增 E50S20（home E48S19；shard2 唯一 observer E34S29 距离 16 覆盖不到）。
  - 现场：shard2/E50S20 有 11 只系统小队（5 只 cargo 各 5000 XGH2O，共 2.5 万，ttl ~1290）。
- 测试：salvage-auto ③b（profile 切到 E50S20 后观测请求同步切换）。176 个测试全绿。

## v0.78.572 — claim 孵化抢在经济 pass 之前；在途 claimer 不再重复补派

- 用户 2026-12-06（E41S19「插 claim 没反应」）：出兵房 E48S19 只有一个
  spawn，经济 pass 每 tick 先把空闲 spawn 占满，`StrategyClaim.exec` 排在
  其后 —— claimer（CLAIM+MOVE+MOVE，9 tick 孵化）连续 300+ tick 孵不出来，
  看起来像没反应。
  - `main.js`：`StrategyClaim.exec()` 移到 ManagerRooms 经济 pass 之前（与
    npcConvoyLocal 同一条原则）；只在有 claim 旗时执行，平时零开销。
  - `strategy_claim.js`：claimer 去重从「只看 spawnRoom 里的 claimer」改为
    「按任务 id 全局查找（含已出发/在途）」—— 旧逻辑在 claimer 离开出兵房
    后会继续补派，空出兵房时会成串孵出重复 claimer。
- 现场：E41S19（中立，可占；GCL25 上限 25 房、现占 24 ⇒ 占它用掉最后名额），
  派兵房按旗名第二段固定为 E48S19。旧 claimer 因原旗被换掉而失任务，
  已被回收，等待新 claimer。
- 测试：claim-flow 增加「claim 调用必须早于经济 pass」与「按任务 id 全局
  去重」钉。175 个测试全绿。

## v0.78.571 — 蓝图分层判 complete 之后也要定期复查（nuke 炸掉的建筑要补回来）

- 用户 2026-12-06：shard2/W31N51 有建筑被 nuke 炸没了却不重建，「应该定时检查的」。
- 现场（只读核实，tick 78607740）：
  · 蓝图 79 条路、塔/实验室/spawn 全部满额；**in-tier 缺口只有 7 个**，且全部
    落在核弹 5x5 爆心 (38,37) 内：6 个 extension (38,35)/(37,36)/(37,38)/(38,39)/
    (40,39)/(36,39) + 1 个 link (39,36)；房间 **0 个工地**；
  · 还有 2 发核弹在途，落点同为 (38,37)。
- 根因：`tryBuildOnRclChange` 在分层判 `complete` 后 `delete check.nextTick`，
  于是 `check.nextTick == null` 永远 early-return —— 分层再也不会被复查。
  而 shard2 的 `autoPlanner` 特性是关的（`strategy_highLevel` 只保留蓝图路维护），
  所以 extension/link 被炸后没有任何补建路径。
- 修法：`check.nextTick == null` 时改为**低频复查**（600 tick + 房间错峰）：
  先用新增的只读判据 `blueprintTierHasGap(room)` 查一次本 RCL 分层是否真有缺口
  （in-tier 位置 - 已建 - 已立工地），有缺口才继续走 `tryCurrentBlueprintTier`
  补工地，没有就零成本返回。分层补建本身仍受 RCL 槽位、房间 10 工地上限、
  全局工地额度约束，不会在 shard2 打开整套规划器。
- 核弹相关行为不变：爆心内重要建筑（spawn/terminal/storage/factory/lab 等）的
  rampart 抗伤补墙仍由 `nukeBlastRampartPositions` 负责；extension/link 不在
  抗伤清单里，补回来后若再被炸，复查会再次补工地。
- 测试：新增 `test/blueprint-tier-audit.test.cjs`（complete + 缺口 → 精确补回缺失的
  in-tier 位置 / 无缺口零成本 / out-of-tier 与已立工地不算缺口 / autoBuildLabs=false
  不算缺口 / 复查节流 / 负对照：旧逻辑永不复查），全量回归通过。
(fix(claim): spawn claimers before the economy pass; dedupe by task id (v0.78.571))

## v0.78.570 — 确认清场即解撤退闩锁；observer 覆盖免常驻 scouter

- 用户 2026-12-06（E54S21「为什么不恢复」）：Invader 被打到 160 血后失去
  攻击部件、operation 以 `target-now-kites` 收尾；NPC 撤退闩锁只认
  OuterInvaderDefense 的 victorious（要求 operation 未结束 + 3 tick 内接触），
  于是即使房间有视野、零 Invader、我方防守爬就在房里，矿工/搬运仍被挡在
  门口直到 NPC 自然死亡时间（约 1000 tick）。
  - `outerRetreatCheck` 的 `pendingNpc` 分支新增确认清场例外：有视野、
    零 Invader、无 invaderCore、无武装玩家、且我方爬在房内 ⇒ 立即删除
    `outerRetreat`、按最后目击时刻标记 cleared。
- 用户 2026-12-06（E40S30）：observer 已能看 E40S30，不需要常驻 scouter。
  - `execScoutWatch`：每个监视房先问 `StationObserver.requestRoom`；有
    observer 覆盖 ⇒ 只登记观测请求，不孵 1-MOVE scouter。没有覆盖的
    E50S30（离最近 observer 16 房）仍照旧派。
  - 观测轮转看到 NPC 小队时 `execSalvageIntel` 照常投递 intel，shard3
    照常建对应的跨 shard 搬运任务（既有 salvage 流程不变）。
- 测试：`outer-retreat-policy` ⑧（确认清场解闩锁）、`npc-convoy-scout-watch`
  ⑦（ob 覆盖不派 scouter）。175 个测试全绿。

## v0.78.569 — 驻守爬不卡边界；外矿 stale intel 不再冻住出兵

- 用户 2026-12-06：「外矿 defenser 打完之后不要卡在边界上！找个地方驻守，
  或者 recycle 也行」。
- `station_sources.parkOuterDefender`（新）：道路/容器/**贴边格**都算堵路，
  在半径 3 格内找离边界 ≥2 格、不在道路/容器/别人身上的空位走过去；
  找不到就返回 false。
  - legacy `outerDefense`（无窝可守、非矿物房）不再原地站着：走
    `parkOuterDefender`，失败则 popTask + recycle；
  - `strategy_outerInvaderDefense.garrison` 复用同一站位（胜利后驻守、
    op 失配驻守都走它），失败则回收。
- E54S21（用户 2026-12-06 发现「不派 defenser」）：operation 已选好 plan
  但首轮 spawn 没成功（能量/队列），intel 过期后 needsScout 成立而在途
  raid 又不许派 scout —— 旧逻辑要求 plan 为空才允许盲派，出兵被冻到 raid
  自然过期。现在只要 intel 未过期且 operation 没有成员，就按记忆情报出兵。
- 测试：`outer-defense` 新增驻守站位 4 用例（贴边/道路/已站好/无空位）；
  `outer-invader-operation` 新增 E54S21 stale-intel 出兵回归。175 个测试全绿。

## v0.78.568 — 外矿豁免过路的玩家 PowerHarvester

- 用户 2026-12-06：Dakryolith 的 PowerHarvester 会穿过外矿房去 Power Bank
  矿区，虽带 ATTACK 部件但不攻击我们的爬，要求「当做不存在」。
- `station_sources.outerHostileIsThreat` 新增豁免：玩家（非 Invader NPC）
  名字以 `PowerHarvester` 开头（线上实测 `PowerHarvester1E33S30` 等）→
  不算威胁。连带生效：
  - `strategy_outerHarvest.roomNeedsDefense` 不再置 `lastHostileSeen`、
    不派外矿防守爬、不暂停民用补员；
  - `outerInvaderCount` 的 `otherHostiles` 不记账，失视野后的清理判定不被
    污染；`OuterInvaderDefense.observe` 的 `mixed` 不被过路爬误置；
  - 带 HEAL 的 PowerHealer 本来就没有攻击部件，天然不算。
- 测试：`outer-defense` 的分类用例加入 PowerHarvester（威胁=false）与
  Invader 同名 NPC（威胁=true）两组。175 个测试全绿。

## v0.78.567 — 房间到达 RCL8 时删除「upgrader 个数旗」

- 用户 2026-12-04：「upgrader 的个数旗帜在房间到达 RCL8 时候删除」。
- `station_upgrade.spawnUpgrader` 顶部：`room.level >= 8` 时把
  `room.flags("upgrade")` 全部 remove（放在所有早退之前，穷房/无容器时也会
  清理）；RCL<8 仍按旗子的数量控制升级爬。
- 测试：`upgrader-affordable-body` 增加 RCL8 删除 / RCL7 保留用例。
  175 个测试全绿。

## v0.78.566 — W31N51 nuke 期间 worker 默认 3 只

- 用户 2026-12-04：「shard2/W31N51 的 worker 默认三只直到不存在 nuke」。
- `station_defense`：
  - `getRepairWorkerLimit`：特殊房只要**有在途 nuke** → 固定 **3** 只
    （原「抢修期 +2=4 / 警戒期 2」的浮动规则取消）；nuke 全部落地后回普通公式
    （缺口大 2 / 平时 1）；
  - `repairWorkerCap`：nuke 在途 → 3 —— 抬 `workerStorageCap` 的地板，
    避免 storage 阶梯（<10 万 → 2）把编制压回两只。
- 测试：nuke-defense ③/⑦ 期望更新（nuke⇒3、无 nuke⇒2）；core-profile 的
  “return 3” 钉改为仅豁免 nuke 窗口。175 个测试全绿。

## v0.78.565 — 驻军遇新敌直接打；驻守自动让开道路

- 用户 2026-12-04：「有新危险尝试直接打，打不过就再派对应配置 defenser，
  注意驻守不要堵路了」。
- `strategy_outerInvaderDefense`：
  - `run()` 顶部判断「非当前订单编制」的 defenser（打完驻守的、被替换的）：
    在矿房内遇危险 Invader → `engageOrGarrison` **直接接战**（贴身 attack /
    3 格内 rangedAttack / 否则 moveTo 接战），该路径不再回收、不离开房间；
    没有危险则就地驻守；
  - `garrison()`：若站在道路/容器格上，自动让到相邻空闲非道路格 —— 驻守不堵路；
  - 「打不过就再派对应配置」仍由外矿策略的 op 系统按需派兵（既有链路不变，
    含新 verified 组合、retry attempts）。
- 测试：驻军用例扩展（遇新敌必须接战且不回收、不 pop）。175 个测试全绿。

## v0.78.564 — 所有 defenser 打完后原地驻守（不回收、不离开矿房）

- 用户 2026-12-04：「（shard2_78600514_1）打完之后在原地房间内驻守，不要
  recycle 或者离开房间」→「以后所有 defenser 都这样」。
- `strategy_outerInvaderDefense.run()`：清场类出口全部改为**原地驻守**——
  `tryGarrison`：creep 在矿房内且房里已无危险 Invader（a/r>0 的 Invader）
  时，只自愈、不 pop、不发任何出房移动；直到自然老死。覆盖：
  op 结束/订单不匹配、清场分支（units=0）、op.result、intel 过期、
  member-lost、目标从 intel 消失等出口。
- 危险仍在（未验证组合/敌人恢复/接战前遇袭等）的出口保持原样（回收回家）；
  驻守期间房间出现新的危险 Invader 时回到常规流程。
- 测试：outer-invader-operation 新增驻守用例（胜利后不 pop/不移动；op 删除后
  仍驻守）。175 个测试全绿。

## v0.78.563 — 外矿「混编攻击手 + 纯奶妈」也派防守（E42S29 不防守修复）

- 用户 2026-12-04：「shard2/E41S29 的外矿 invader 不防守」——现场 E42S29 一对
  Invader：1A+1R+1W 手（tough2/move5，GO/KO/ZH/UH T1 强化 → atk60/ranged20）
  + 5H 纯奶（heal60），TTL 满。
- 根因：.557 的 verified 白名单只认 `two-ranged` / `two-boosted-ranged-large` /
  `two-light-hybrid`；该组合不在名单 ⇒ dispatch 直接 `hold(unverified-group)`，
  从不选型出兵（op 存在但 names 永远为空）。
- 修复：
  - `OuterInvaderPlan.isTestedFighterHealerPair(units)`：已验证组合——1..3A +
    ≤1R + work1 的攻击手（≤1000hp / ≤5MOVE / 强化限 GO/KO/UH/ZH/LO）
    + 1..5H 纯奶（heal 12~60、无未知强化）；
  - `testedGroup` 承认该组合；`testedGroupPlan` 对 `boosted-melee-plus-healer`
    放行但**仅限**该组合（其余未验证组合继续 hold）。
  - 选型器本就对该组合给出 10A/1H/11M（1,600 能量；E48S29 实测近战对拼可胜）。
- 测试：plan 用例覆盖现场组合正/负样本；新增 outer-fighter-healer-defense 钉；
  175 个测试全绿。

## v0.78.562 — W31 worker 不修墙修复 + 修复目标 = RCL 目标 + 核弹伤害

- 用户 2026-12-04：「worker 为什么不修墙一直 upgrade」——根因：`upgrade` 任务
  会自己从 link/container 取能补给，永不弹栈 ⇒ worker 永不变 isFree；经济
  pass 只给空闲 worker 派修墙 ⇒ 修墙永远轮不到（实测 needBuildWallWorkerFree
  =true、维修目标 12M，但两只 worker 都卡在 upgrade）。
- `strategy_highLevel`：修墙缺人时把「只剩一条 upgrade 任务」的 worker 也拉进
  经济 pass；载货分支新增 upgrade-only 分支——Invader 威胁时塔优先、修墙缺人
  清栈改派修墙、都不需要则保持升级（不叠新任务）；升级 fallback 只给空栈。
- `station_defense`：每墙修复目标 = `wallHitsTarget + 该墙核弹总伤害`（用户：
  「减去 nuke.damage 之后仍 > 对应 RCL 需要的 ram，这些都要修」）：
  W31 中心 29M+20M=**49M**、单弹环 29M+10M=**39M**；`needBuildWall` /
  `needBuildWallWorkerFree` / `getRepairWorkerLimit` 改用 firstWallNeedingRepair
  （逐墙目标；map 头已达标也能找到下一面）。
- 测试：新增 `upgrade-stuck-repair`；nuke-defense 加「30M 中心墙单弹下仍要修」；
  repair-wall 钉更新。174 全绿。

## v0.78.561 — 核弹修墙不设保护阈值：只按「hits − 全部核弹伤害」排序

- 用户 2026-12-04：「不需要保护阈值，按我说的，nuke.damage 一定要算全，
  自然就会先修负数的 ram」。
- `station_defense`：
  - 删除 `nukeProtectHits`（12M/6M/×1.2 阈值概念）；
  - `generatorRepairTask` 候选只按维护目标（29M 等）过滤，排序
    `hits − nukeDamageOn` 升序（全部在途核弹伤害求和，中心 10M/环 5M），
    负数（还吃不下一发总伤害）自然排最前；
  - `nukeRepairActive`（修墙工 +2 窗口）改为「任一核弹覆盖墙 hits < 该墙
    总伤害」，有效值全部转正后自动回常规。
- 现场：两枚核弹同瞄 (38,37)（ttl 10,933 / 34,389）⇒ 中心墙有效值约
  −7.88M、环 (37,35)/(39,38) 约 −3.91M；修墙工已切到中心（12.13M 继续涨）。
- 测试：nuke-defense ④ 移除阈值期望，按有效值排序断言；173 全绿。

## v0.78.560 — 核弹保护阈值改为「实际总伤害 × 1.2」（发现第二枚核弹同格叠加）

- 现场：W31N51 出现**第二枚核弹**，与第一枚都瞄 (38,37)——中心累计伤害 **20M**、
  5x5 环 10M。固定阈值（中心 12M / 环 6M）会把已是 12.1M 的中心 rampart 误判
  为「已达标」、排除出抢修候选（两弹落地必毁 storage）。
- `station_defense.nukeProtectHits` 改为 `ceil(nukeDamageOn(wall, nukes) * 1.2)`：
  单弹仍是 12M / 6M，多弹叠在同一格自动升到 **24M / 12M**；与排序值
  `ram.hits - nuke.damage` 同源。`update()` 排序同步用真实命中圈（dist ≤ 2）。
- 测试：nuke-defense ④ 新增「双弹叠加工况」；173 个测试全绿。

## v0.78.559 — 修墙目标按「ram.hits − nuke.damage」取最小

- 用户 2026-12-04：「考虑 ram 最低的修，但要减去 nuke 的攻击伤害，按照
  ram.hits - nuke.damage 排序最小」。
- `station_defense`：
  - 新增 `nukeDamageOn`：核弹真实伤害——中心格 **10M**、5x5 环 **5M**（多枚叠加）；
  - `update()` 的排序从原 `inRangeTo(n,3)`（把 7x7 也扣 5M，失真）改为
    真实命中圈（dist ≤ 2），且不再跳过满血墙；
  - `generatorRepairTask`：候选按有效值 `hits − nukeDamage` 升序，worker
    总是选**最小**的那面；记住的旧墙若比最小者高 >25 万（滞回）就切走——
    不再出现「15M 那面修到 29M、5M 的排队等」的粘滞堆积。
  - 核弹保护阈值过滤（中心 12M / 环 6M）不变，达标的墙让位给下一面。
- 测试：nuke-defense ④ 更新期望（r2 → 最小墙）并新增滞回用例；173 全绿。

## v0.78.558 — 确认不封顶：覆盖 rampart 仍按周界墙目标维护（撤回实验）

- 用户 2026-12-04：「撤回上次修改，就这样」——曾实验给覆盖建筑 rampart
  （lab/factory 等）加 12M 维护封顶，现确认**不保留**：覆盖 rampart 仍按
  周界墙目标（W31 29M / RCL8 150M）维护，逻辑与 .556 完全一致（本版只含
  版本号与本说明；相对 .557 无 station_defense 改动）。
- 附「为什么别的几个 ram 不厚」的现场数据（行为不变，仅记录）：修墙是
  「单线施工 + 粘滞目标」——每只修墙工记住一面墙直到 29M 才换，同时只有
  ~2 只工。15.5M 的 lab@(35,37) 与 15.6M 的 spawn@(41,35) 是前几代工长期
  粘住的结果；其余覆盖墙多为 RCL7 后新建（~5.4–6.1M，部分只被核弹抢修推到
  中心 12M / 环 6M 阈值就停），正在排队逐个补上（当前工盯 (45,39) 5.48M）。

## v0.78.557 — 无强化外矿反制与精确 Invader 期限

- 普通外矿同一条撤退记录覆盖所有活 NPC（含无攻击力的奶妈）；截止取最后一次看到的 `Game.time + max(ticksToLive)`，不追加 30 tick。空帧或失去视野不提前释放，确认未混入其他威胁且防守爬刚战斗并看到 NPC 清零才可提前撤销。确认胜利或到期后不再被旧的威胁窗口卡住。
- 暂停入侵矿点的采矿、运输、修路与预留补员；已装货的旧运车也不穿越。采运爬在安全侧距边界 2 格优先找路旁停车位，避开道路、容器和其他等待者；停等不算拥堵。PvP、Source Keeper 和拆核心策略单独处理。
- 普通和 T1 单只 hybrid、纯远程、纯 healer 均有无强化选型；已验证的双纯远程（普通 2,600E、T1 5,600E）与双普通 hybrid（2,120E）只派单体。容量或剩余时间不足、混编和未验证小队维持撤退，不回落到旧强化派发。沼泽上持续缩短距离时，不把慢速接敌误判为卡死；杀掉一个后重新计搜寻另一目标的时间。
- 线上 v0.78.556 取证：shard2 E58S29、E48S29、E53S22 是单只普通 Light hybrid；E52S26 是普通 hybrid、LO healer、KO+GO ranger 三只小队。引擎对照、VM 回归与限制见 `sim/audit/invader-threat-results.md`。

## v0.78.556 — 外矿「先防守」加固 + 转场等待散开（E41S29）

- 用户 2026-12-04（shard2/E41S29）：「外矿优先派防守，怎么还在产外矿爬但不是
  defenser？全堵在路上了，也要散开」。
- 根因：E42S29 实测 `lastHostileSeen=…807`、下一 tick 扫描 `n=0` —— 游走
  Invader 在视野边缘进出，`roomNeedsDefense` 逐帧翻转；民用补员（keeper/
  carrier/矿物）趁机钻空继续生成，防守爬排队排不上，等待的爬全挤在同一个
  出口格。
- `strategy_outerHarvest`：
  - 新增 `outerThreatRecent`（最后威胁目击 150 tick 内）；
  - 民用补员让路闸改为 `isInvader || outerThreatRecent(...)` —— 游走怪期间
    民用暂停补员（防守满员才放行），**不**为过路怪额外烧防守爬（防守爬仍按
    活体威胁优先派）。
- `station_sources.outerTransitWait`：转场等待不再全员盯同一个出口格，按
  creep 名字哈希在最近出口 ±12 格内分散（出口格表按房间+方向缓存）。
- 测试：新增 `outer-threat-sticky`（让路闸 + 散列等待）；`outer-pass-cadence`
  harness 补 `outerThreatRecent`。173 个测试全绿。

## v0.78.555 — 本地 salvage：低寿命空车不再跑空趟

- E30S30 回收实测（t≈78,572,779 首笔 1,250 XGH2O 运回 E34S29 ✓）发现：
  卸完货的空车即使只剩 400+ tick 寿命也往矿点跑，半路老死白跑。
- `localSalvageReturn`：窗口内再出发要求 `ticksToLive > 800`（往返一趟约
  700~900 tick），否则直接回收；死的名额由 execLocal 自动补派。

## v0.78.554 — 塔集火粘滞：能破防就打到底，不许每 tick 换目标

- 用户 2026-12-04（shard2/E41S29）：「塔打 invader 不要一直换目标，能破防就
  集火打死」。
- `station_tower`：正常房（非 W31 专用窗口）的目标选择加**粘滞** ——
  上一 tick 集火的目标仍活着、仍打得到（towerDmgOn>0）、并且满足
  「能破防（含 Tough 修正）」或「全场都是 Invader（需要持续消耗）」时，
  直接沿用该目标；只有它死了/打不到/不再值得打才重新排序。奶妈优先、
  Safe Mode、garrison focus 等既有分支不变。
- 测试：`tower-target-breakable` 新增三帧粘滞用例（B 更残也不切目标）。

## v0.78.553 — 本地 salvage 修正：任务顺序 / 跨房 maxRooms / 不 boost（含 .551/.552）

- E30S30 车队回收实跑踩到几处（.551/.552 为中间修复版本，一并记录）：
  - .551：派发挪到经济 pass **之前**（economy 会占满本 tick 的 spawn 名额，
    spawnFailure 粘滞把排在后面的派发全吞掉）；允许无视野时按 Memory 里
    预置的 op 出发（爬一到目标房自带视野）。
  - .552：op 匹配容差（deathTick ±100 保留已派单位，避免视野到达时重置）。
  - .553：① 孵化不再带 boost 任务链 —— boost 任务在栈顶（LIFO）先执行，
    卡在实验室环节时搬运工停在主房不出发（实测 cap 仍 1,250 未强化）；
    ② `moveTo(跨房 RoomPosition)` 默认 `maxRooms:1` → ERR_NO_PATH 原地不动，
    统一 `maxRooms:16`；③ 两只已卡住的爬用 console 裁剪任务栈后恢复。
- 实测确认：cargo `ticksToLive` 就是 ageTime 倒计时（到期 tick ≈78,572,509）；
  贴身期间搬运工 hits 5000 满血 —— 护送队确实不攻击无攻击性的爬。

## v0.78.550 — scouter 孵化前清 spawnFailure 粘滞标记

- E30S30 常驻 scouter 实测一直不出：`E34S29.spawnFailure` 被同 tick 更早的
  失败尝试置真（economy pass 在前面），`StrategyScouter` 的 trySpawn 被静默
  吞掉。孵化前显式 `spawnRoom.spawnFailure = false`（与 npcConvoy 的
  execScoutWatch 同一写法）。

## v0.78.549 — 修复 StrategyScouter 远程旗标派不出 scouter

- `strategy_scouter` 调 `StationHive.getClosestSpawnRoom(room, 1)`：该函数
  `while (level >= minLevel)` 且 minLevel 默认 4，level=1 时循环一次都不执行
  ⇒ 非己方房的 `moveto` 旗标永远选不到出兵房、永远不派 scouter（以前只在
  自家房用过所以没暴露；E30S30 常驻视野需求第一次踩到）。
- 改为默认档 `getClosestSpawnRoom(room)`（7 → 逐级降到 4，按路线距离选最近的
  自给房），E30S30 现在会从 E34S29 派出 1-MOVE scouter 维持视野。

## v0.78.548 — npcConvoy 本地 salvage：同 shard 抢 NPC 车队到期货（E30S30→E34S29）

- 用户 2026-12-04 指正：不该用 pillage，机器人已有专用 NPC 车队代码
  （`strategy_npcConvoy` 的 salvage 链路，其 `salvageField` 注记也证实：
  护送队不会主动攻击没有攻击性的爬，scout 贴身 22+ tick 无伤）。
  撤回 .547 的 pillage 改动（墓碑目标/holdUntil 一并还原）。
- `strategy_npcConvoy` 新增**同 shard 本地 salvage**（不跨洞、不依赖 observer）：
  - `Memory.npcConvoyLocalWatch = [{room,home}]` 配置观察房 → 有视野
    （moveto scouter）时扫描系统车队（`creep<hex>_N` + system 账号）：
    按 `ticksToLive` 得 `deathTick`，到期前 `travel+350` 派 HAULER
    （25C/25M，能强化则 XKH2O 5,000 容量）去目标房；
  - `npcConvoySalvageLocal` 任务：死亡前按 slot **贴身**（salvagePark 安全路径）
    跟着自己的 cargo，到期抢墓碑/掉落 → 回家卸 terminal/storage → 窗口内
    反复往返，窗口结束回收；
  - 允许场内有无武装外来者（其他玩家的搬运工打不了我们），只对武装敌对
    与房主/塔保持规避（沿用 salvageField）。
- 顺手修复潜在 ReferenceError：`convoyGroup` 引用的 `SYSTEM_USERNAME` 在仓库
  中从未定义（此前各入口都被 feature 开关挡住没执行到）；现在用
  username "Screeps" + id `59ce491bd1d0df62f816a8e6` 双重识别。
- 测试：`npc-convoy-local-salvage`（本地任务分支/贴身先后/窗口/系统账号识别）。

## v0.78.546 — 干矿不空派车，未验证的 Invader 小队不送兵

- 普通外矿有视野、容器与矿点掉落确实为空，且该矿没有在岗、在途或本 tick 已接受的 keeper 时，暂不占 Spawn 派空车。工地、路线维护照常；看到货或接班矿工后下一次派发自动恢复，黑房与 Source Keeper 房沿用各自策略。
- 两只及以上 NPC Invader 的目标房不新派普通外矿防守爬，含缓存计划、旧派发后备路径；已在途的旧编制遇到仍有效的小队情报也撤回。确认目标转为可处理的单只后重新选型，不延长经济撤退的既有时限。
- 按 shard2/E51S29 的真实 RCL7 双 Spawn 与 43/96/111/136 格路线做并行长跑，另外模拟单可用槽位 100% 占用。干矿恢复对照净回流 +8,448、靠矿等货 −3,756 爬·tick；统一缩体型或缩提前量在若干压力场景退化，没有合入。结果见 `sim/audit/fleet-queue-results.md`。

## v0.78.545 — 外矿长跑：按道路状态配车，减少重复补员与无效防守选型

- 完工路线用纯搬运车的实际容量算编制，不用更小的 WORK 车容量强拆成两辆。已有覆盖时，增补体型按剩余 CARRY 缺口计算；同一矿点同 tick 已接受孵化后不重复排第二辆。
- 将 v0.78.543 的主房邻路识别同时用于铺工地和判完工：只避开真正的平行捷径，不被本路线自己的路压住。保留 v0.78.544 的蓝图占位豁免；真实工地、可铺缺口和损坏道路仍要施工。首车仍按短/长裸尾分档，没有全局换 MOVE 配比。
- 无可行 Invader 方案时缓存当前画像结果；敌人活部件、血量档、房间容量或版本变化立即重判，稳定情况每 40 tick 复核。长跑未证实可缩减双怪防守，维持原防守判据，不套到 Source Keeper 或 Stronghold。
- 实测 28 组运输、8 组防守均跑 6,000 tick/组，另有 7,200 tick 的生产逻辑冷启动对照。复现命令与结果见 `sim/audit/outer-long-run-results.md`。

## v0.78.544 — 蓝图占位格不再把外矿路线永久判成「未完成」

- 续 v0.78.543 的现场排查：E51S26 的第三个缺口 (12,19) 不是被 nearRoad 规则
  跳过的，而是**蓝图占位** —— `structMap.spawn` 的第 3 个 spawn 正好落在
  (12,19)，而房间是 RCL7（只允许 2 个 spawn）。
- `placeOuterRoadSites` 按设计不往蓝图占位格铺路（会把规划建筑堵死），但
  `outerRoadComplete` 仍把这种格子算成缺口：两条 E51S27 矿点路线因此**永远**
  `roadComplete=false`，系统持续补 WORK 型修路爬去修一个修不了的格子
  （实测 tick 78563444 两个矿点的 roadSiteBuildTick 一直在跑、却一个工地都立不出来）。
- 修法：`outerRoadComplete` 跳过 `roadBlockedByBlueprint(p)` 的路点（与边界格、
  容器格同一类「这格不可能有路」的豁免）。爬照常走这格空地；等蓝图建筑真的
  盖上去，由路线校验重算绕开。
- 测试：新增 `test/outer-road-blueprint-blocked.test.cjs`（占位格算完工 / 普通缺格
  仍判未完成 / 烂路仍判未完成 / 边界格不变 / 负对照：去掉豁免必须复现永久未完成），
  外矿路全量回归通过。

## v0.78.543 — 主房外矿走廊不再被自己的路「挤掉」一格

- 用户 2026-12-04：shard2/E51S26 的 road 有部分缺失。
- 现场（只读核实，tick 78563141）：
  · E51S26 是 E52S26 与 E51S27（两个矿）三条外矿路线的**主房**，三条路线
    `roadComplete` 全是 false；
  · 逐格解码 `roadPathStr` 对照房间实际道路：E52S26 路线缺 (22,8)/(25,8)，
    两条 E51S27 路线都缺 (12,19)；三格都是平地、无建筑、无蓝图占位、无工地；
  · 蓝图路（structMap.road 79 条）**全部建成**，缺口全在蓝图外的走廊上。
- 根因：`placeOuterRoadSites` 的主房短路「非蓝图路点紧邻既有道路就不立工地」
  把**本路线自己的路/工地**也算作「旁边有路」。走廊是按路线顺序一批批铺的，
  旁边那格先铺好，这一格就被永久跳过 —— 和注释里 W33N55 (1,25)/(2,25) 是
  同一类永久缺口，只是这次发生在走廊内部。
- 修法：只有「旁边有路、且没有一条属于本路线」时才跳过（`routeTiles` 判定）；
  旁边只要有本路线的路/工地，这一格就是走廊内部，必须补。E41S29 那条
  「主房路网已提供平行路」的抑制行为保持不变。
- 自动修复闭环（现已打通）：缺口格 → `placeOuterRoadSites` 每 100 tick 补工地
  → 主房 worker/修路 carrier 建成；已有路掉到 50% 以下 → `outerRoadComplete`
  判未完成并派修路爬，carrier 路过时顺手修（脚下 <90%、前方 3 格 <25%）。
- 测试：新增 `test/outer-road-home-gap.test.cjs`（路线内部缺口必补 / 纯主房平行路
  仍抑制 / 蓝图格不受影响 / 负对照：改回旧判据必须复现缺口），外矿路全量回归通过。

## v0.78.533 — scouter 改回单只轮换：3000t 是连续两代，不是两只同岗

- 用户 2026-12-04：一次只有一只 scouter 才是一直有视野；上一版把
  “两个 scouter 隔 1500t 再生”误实现成了两只同时在岗，这次修正。
- `SLOT_COUNT = 1`：
  - 一次只管理一只哨兵，从 spawn 起 1500t 换班；
  - 被打死也停在 `nextSpawnAt`，不立刻补；
  - 3000t 的撤退判定由**连续两代 1500t**接力完成，不再要求两只同时在岗；
  - 旧的双槽 Memory 迁移时只保留最新的一只在岗哨兵，旧爬自然老死；
    `cleanSince` 从本次部署重新起算，避免混入“两只同岗”的历史。
- 自然老死换班继承 `cleanSince`；早死清空，新爬上岗重新起算；
  任意敌方爬出现会清空窗口并删除 `enemyRetreated`。
- 两面 keeper 旗、确认撤退后删除两面的逻辑不变。
- 测试：单只收编不补第二只、早死等 1500t、3000t 边界、单只确认、
  双旗删除/敌人取消删除；全量回归通过。
## v0.78.542 — 恢复 rampartCover 里的塔（.541 改过头了）

- 用户 2026-12-04：「rampartCover 保留啊，可以打人的，不需要节省，你别随便改，
  我都没让你删」——.541 把 STRUCTURE_TOWER 从 **两处** 都删了，其中
  `rampartCover`（RCL≥7 常规镀金）不该删：塔在 rampart 下能持续输出，
  战时防拆价值高，不为省维护费牺牲。
- 现状态：
  · `rampartCover`：恢复含塔（spawn/terminal/storage/**tower**/powerSpawn/
    factory/nuker/lab）；
  · `nukeBlastRampartPositions`（核弹 5x5 抗伤补墙）：仍不含塔 —— 那是
    纯粹的一次性抗伤保险，比重建塔贵 10 倍，用户已确认不划算。
- 测试：nuke-defense ⑧ 增加「rampartCover 必须含 STRUCTURE_TOWER」钉。

## v0.78.541 — 塔不镀 rampart（算账后移除）

- 用户 2026-12-04：「tower 就算了，不值得吧？计算一下」——账：
  · 塔重建 5,000 能量（hitsMax 3,000，塔内最多 1,000 能量一起赔）；
  · 核弹 5x5 环的抗伤 rampart 要 5M hits = 5 万能量（余量 6M = 6 万），
    且吸收完自身归零被拆——比重建贵 10 倍以上；
  · W31 的常规镀金要把每面 rampart 填到 29M（29 万能量），塔更不值；
  · rampart 衰减仅 3 hits/tick（0.03 能量/tick），成本在维护目标本身。
- `station_defense`：`STRUCTURE_TOWER` 从两处移除 —— `nukeBlastRampartPositions`
  的补墙清单与 RCL≥7 的 `rampartCover` 镀金清单。已存在/在建的塔 rampart
  不再进维护表，自然衰减消失。storage/terminal/factory/nuker/powerSpawn
  （重建 3~10 万能量）与 lab（按用户要求）保留。
- 测试：nuke-defense ⑧ 增加「5x5 内裸塔不补」用例。

## v0.78.540 — 核弹落点内 lab/factory 补 rampart；覆盖建筑镀金不再被工地挡住

- 用户 2026-12-04：「nuke 需要新增被打的 lab 和 factory 的 rampart 维护」。
- 新增 `station_defense.nukeBlastRampartPositions`：核弹 5x5 内的重要建筑
  （spawn/terminal/storage/tower/powerSpawn/**factory**/**lab**/nuker）若没有
  rampart，`update()` 立即补 rampart 工地 —— 绕过「本房已有工地」的
  hasConSite 闸；同格还有主体工地时引擎拒绝放置（实测规则），主体建完后
  下一 tick 自动补上。rampart 工地进度只有 1（CONSTRUCTION_COST.rampart），
  建成即由核弹抢修目标接管（中心 12M / 环 6M）。
- 常规镀金（RCL≥7 的覆盖建筑）同样改为 force：本房有其它工地时也给
  spawn/terminal/storage/tower/factory/nuker/lab 补 rampart 工地。
- 测试：nuke-defense ⑧ 锁定落点扫描判据（已有 rampart / 普通建筑 / 该格有
  工地都跳过）与 `force` 传参。

## v0.78.539 — worker 不填 hive（有 carrier 时）+ 建造优先级 spawn 最高

- 用户 2026-12-04 两条：
  ① 高等级房（RCL≥6）有 ≥2 只 carrier（含孵化中）时，已载货 worker 不再去
     填 spawn/extension —— 新增 `strategy_highLevel.hiveFillByCarriers`，挂在
     worker 载货分支的填 hive 环节；hive 补给本来就由 carrierManager 按缺口
     派车，worker 直接进入建造/修墙/升级，省掉往返。
  ② 建造优先级 `station_work.buildSitePriority` 重排：spawn(0) 最高 >
     terminal/tower/container/rampart 等(1) > road(2) > **extension(3)** >
     lab(4)。原来 extension 与 terminal 并列最前（0），大批 ex 工地会让
     spawn 工地干等。
- 测试：`lowlevel-economy-priority` 3b 改为新排序（含 spawn 最远的用例）；
  新增 `worker-hive-fill-skip`（源码闸 + 判据行为）。

## v0.78.538 — 市场全量化：shard2 与 shard3 同策略（参与全量）

- 用户 2026-12-04：「参与全量」——shard2 不再走「本地矿物」轻量档，与 shard3
  跑同一套买卖/暂停逻辑（市场订单簿本来就是全球共享，此前只是机器人自己
  在非 shard3 上缩手）。
- `strategy_market.js` 去掉四道分片闸：
  - `autoBuyMineral`：不再回流 `autoBuyLocalMineral`，按全局需求（每房 6k +
    1 万缓冲 + lab 原料需求）挂买/改价；
  - `autoSellMineral`：不再回流 `autoSellLocalMineral`，按每房每矿保留
    `mineralKeep`（默认 20k）卖超出部分（防卖光 boost 原料的保护仍在）；
  - `pauseCommodityBuys`：低能量时所有分片一律撤非 energy 买单；
  - 房间采购循环（marketDealer）：shard2 也按 RES_BUY_* 表买基础矿物。
- 删除本地轻量档及无人引用的辅助：`autoBuyLocalMineral` /
  `autoSellLocalMineral` / `tryLocalMineralDeal` / `hasOwnMineralOrder` /
  `recentMineralPrice` / `LOCAL_MINERAL_*` 常量。
- 测试：`market-secondary-shard` 重写为「全量」钉（源码无分片闸 +
  shard2 低能量暂停行为）；`market-energy-order` 旧「shard2 保留手动单」
  断言改为同策略（撤非 energy 买单、保留 energy/卖单）。

## v0.78.537 — 核弹只加修墙人手：抢修期修墙工 +2，升级完全不动

- 用户 2026-12-04：「核弹你就多修墙就是了，但是这不关 upgrader 的事情，
  核弹期间你就 worker 多一两只就行」。
- `station_defense.nukeRepairActive(room)` 收紧为精确判据：有在途核弹、
  且 `needRepairWallMap` 里至少一面核弹 5x5 内 rampart 低于保护阈值
  （中心 12M / 环 6M）。所有核弹墙达标后自动失效。
- `getRepairWorkerLimit`：特殊房在抢修期间（nukeRepairActive）编制 +2
  （普通公式 2 → 4；警戒期同 +2）。升级孵化/任务/补给一律不受核弹影响。
- 核弹抢修期间 worker 仍按 `hits − 核弹打击值` 升序先修低 hits 墙；
  达标后回常规编制与目标。

## v0.78.536 — 撤销核弹期升级暂停：修了它引发的「整房不孵化」死锁

- 用户 2026-12-04：「shard2/W31N51 卡了？怎么不 spawn upgrader 和 worker」。
  现场：tick 78,559,144 时 worker 0 / upgrader 0 / spawn 空转；中心 rampart
  停在 4.86M（上一只 worker 死亡后无人补员），两面环墙衰减 ~2.4 万。
- 死锁链条：v.535 的「核弹期升级暂停」→ upgrader 归零 →
  `upgraderStarved`（RCL<8 且 0 upgrader 时不许派修墙工）→ 修墙 worker
  也孵不出来 → 全房无新爬。与 2026-12-03 警戒期那次自锁同一形态。
- 修法：
  1. **撤销** `station_upgrade.nukeUpgradePaused` 及五处闸门（升级恢复常规
     下发）——storage 当时已涨到 18.9 万，既有 25k 升级孵化闸足以自平衡；
  2. `station_defense.nukeRepairActive(room)`：核弹在途 = 修墙保命优先，
     加入 `upgraderStarved` 的例外（与警戒期例外并列）。
- 测试：upgrader-first-spawn 例外钉更新；nuке-defense ⑤ 改为「升级不得再挂
  核弹暂停 + nukeRepairActive 行为」；upgrade-container-buffer 去 stub。

## v0.78.535 — 核弹期暂停升级：能量全让给修墙

- 用户 2026-12-04：「正常修，除非实在来不及，你计算一下」——能量账：
  shard2/W31N51 本地收入仅 ~20/tick（2 个 keeper），升级吃 ~25-30/tick，
  修墙 ~22/tick。升级不停的话，库存 ~11.5 万（storage+terminal）只够
  ~4k tick，修墙会在中心 rampart 到 10M 之前断粮 —— 时间来得及、能量来不及。
- `station_upgrade.nukeUpgradePaused(room)`：核弹在途时暂停升级 ——
  `spawnUpgrader` / `rescueIdleUpgraders` / `generatorUpgradeTask` /
  `generatorUpgradeKeeperTask` / `generatorFillEnergyTask` 五处全闸。
  `controller.ticksToDowngrade` 实测 12 万 ≫ 核弹窗口 4.95 万，全程停也
  不降级；另留 1.5 万「续命阀」（任意升级即重置计时）。
- `station_defense.repairWallAffordable`：核弹在途时特殊房能量地板
  3 万 → 5k，避免半程掐断修墙工补员（地板只挡孵化，挡不住已出工的人）。
- 现场实测（.534 部署后）：塔能量 890/890 不再为核弹烧电；粘在 (45,28)
  20.3M 普通墙上的 worker 已改派中心 rampart (38,37)；两工合计修速
  ~2,030 hits/tick。
- 预算：余量目标（12M/6M）缺口 ≈2,330 万 hits → ~1.06 万 tick，
  剩余窗口 4.94 万 tick，余量 4.6 倍。

## v0.78.534 — 核弹防护改回 worker 常规修墙：先修低 hits 墙

- 用户 2026-12-04：**不需要塔浪费能量修核弹**（有 worker）；「不需要扎堆，
  正常修就行」；并明确「rampart 排序时要减去已有核弹打击值，先修低 hits 墙」。
- 撤掉 `station_tower` 的核弹抢修分支（v0.529 加的）：塔恢复只打怪/治疗/日常维护，
  核弹防护全部由修墙 worker 负责。
- `station_defense.generatorRepairTask`（核弹在途时）：
  - 候选墙按 `update()` 既有排序（hits − 核弹打击值 升序，中心 10M / 5x5 环 5M）
    取头部 = 最危险的墙；
  - 每面墙修到保护阈值即移出候选（中心 12M / 环 6M，引擎判定
    `damage -= rampartHits`，≥ 打击值才保住建筑），自然让位给下一面；
  - 不许粘在核弹圈外的旧墙 —— 实测 (45,28) 一面 20.3M 的普通墙占着一只
    worker，而中心 storage rampart 只有 324k、无人修；
  - 圈内各墙仍允许各自保留（不来回横跳）。
- 可行性计算（shard2/W31N51，核弹 78600390 落地）：2 只修墙工 × 11 WORK ×
  `REPAIR_POWER=100` = 2,200 hits/tick；余量目标还差 ≈2,330 万 hits →
  约 1.06 万 tick，剩余 4.95 万 tick 充足。修复能量 ≈23.3 万（`REPAIR_COST=0.01`），
  库存 storage 7.97 万 + terminal 4.4 万 + 外矿收入可覆盖。**不需要特批编制**。

## v0.78.532 — 外矿 kiter 改用非强化 RA 重型体型（13RA/2H/15M）

- 用户 2026-12-04：继续 kiter 体型方案、**不要强化**；针对 E57S29 实测的
  两只强化 Invader 求「R+H=M、RA 尽量多、H 尽量少」的最小非强化体型。
- `sim/invader-kiter-matrix.mjs` 蒙特卡洛（非强化 RA 10/HEAL 12，
  接触率 p=0/.25/.5/1 各 3000 次）：
  - 3/10/13 剩 45% 但 71 tick；9/4/13 剩 15% 24t；10/3/13 剩 12% 22t；
    11/2/13 剩 11% 20t；**12/2/14 剩 25% 18t**；**13/2/15 剩 34% 16t**。
  - 判据：击杀 ≤60 tick、永久贴脸仍剩 ≥25%、成本 ≤3,200（旧 5,320
    squad 的 60%）、HEAL 底线 2；在此之内取 RA 最多 → **13 RA / 2 HEAL /
    15 MOVE，3,200 能量**（无任何强化）。
- `strategy_outerInvaderPlan`：`oipBoostedHybridPairCandidate` 改为上述
  非强化求解（RA+HEAL=MOVE 同速风筝）；容量吃不下时回退旧小型搜索。
  旧的 2T/17RA/6H/25M（5,320，带 T3）squad 仅作拟拟合兜底。
- `station_sources.getOuterHarDefenseBodyConfig`：≥2 只 Invader 时优先用
  `OuterInvaderPlan.boostedKiter` 拟合的非强化 kiter。
- 测试：`outer-invader-plan` 增加 E57S29 实况 profile 用例（13/2/15、
  3,200、RA+HEAL=MOVE）；全量回归通过。

## v0.78.531 — 合并核弹防御（.529）与撤退判定（.530）

- 并行会话版本对齐：.529（W31N51 核弹防御：塔优先抢修 rampart、落地前
  全员撤离、临近落地暂停补员）与 .530（视野哨 3000t 撤退判定）合并后的
  统一版本；功能详情见各自小节。线上已按 .529 部署核弹防御部分。

## v0.78.530 — 撤退判定改为两只 scouter 各 3000t 未见敌方

- 用户 2026-12-04：撤退判定时间改为“两只爬 3000 tick 未见敌方”。
- 1500t 的再生节奏不变：每个槽仍从 spawn 起 1500t 才允许换班；
  但确认撤退的窗口从单只 1500t 改为：
  - slot0 与 slot1 各自的 `cleanSince` 都已满 **3000t**；
  - 两只当前都在 W31N52、且最近 15t 内有视野记录；
  - 两只的 `sawEnemy` 都为 false。
- `cleanSince` 语义：
  - 槽位第一次有爬/收编在役爬时开始计时（空槽为 null，不提前起算）；
  - 自然老死换班继承窗口，保证跨代连续观测；
  - 早死（未活满 1500t）把 `cleanSince` 清成 null，等新爬上岗重新起算；
  - 任意槽看到敌方爬会把两只都重置：在役槽重置到当前 tick，
    空槽置 null；同时删除 `enemyRetreated`。
- 确认撤退后仍删除 W30N52 的两面 keeper 旗；删除前再检查 W31N52，
  有敌人则先取消确认、不删。
- 测试：3000t 边界（2999 不确认、3000 两只都在岗才确认）、
  早死不确认、敌人重置、双旗删除；全量回归通过。

## v0.78.529 — raL1 双 keeper 旗：触发插两面，确认撤退后删除这两面

- 用户 2026-12-04：改为插两个旗帜；这次用户已插好 W30N52 (3,18)/(3,19)
  两面 `raL1_..._keeper_1/_2`；确认对方撤退后删除这两个。
- `strategy_raL1Watch` 的配置改为两个旗位：
  - 默认 `_1` (3,18)、`_2` (3,19)，均支持 `Memory.raL1Watch.flags` 覆盖；
  - 看到 hydralisk/武装玩家爬时，逐个补缺：两面都没有就插两面，
    只有一面就只补另一面，已有两面则不重复；
  - `Memory.raL1Watch.enemyRetreated` 一旦写定，`removeKeeperFlags` 删除
    配置里的两面旗，并记录 `lastRetreatRemoval`；
  - 删除前再检查一次 W31N52：若仍有敌方爬，先清掉 `enemyRetreated`，
    不删旗；避免“刚确认撤退又回来”时误撤防御；
  - 删除旗后 raL1 下 tick 找不到旗会按既有逻辑自杀/停止续派。
- 用户这次已插的两面旗不会被重建；等完整 scouter 生命周期确认撤退后才删。
- 测试：`raL1-watch` 覆盖双旗创建、单旗补缺、确认撤退删两面、
  敌人在场取消删除；全量回归通过。
## v0.78.529 — W31N51 核弹防御：rampart 抢修保建筑 + 落地前全员撤离

- 用户 2026-12-04：shard2/W31N51 被核弹瞄准（W34N53 发射，落点 (38,37)
  即 storage 格，tick 78600390 落地）。要求全力修 rampart 保住落点 5x5
  内的重要建筑。
- 现场：落点 5x5 内重要建筑 storage/spawn/terminal 均无 rampart；rampart
  吸收核弹伤害、保住其上建筑（wiki：inner structures can be protected by
  ramparts；中心格 10M、周边 5M 伤害）。已在线放置 3 个 rampart 工地
  （(38,37)/(37,35)/(39,38)）并写入 structMap，随 29M 维护目标持续修。
- 代码：
  - `station_tower`：和平期塔每 tick 抢修核弹落点 5x5 内低于抗伤阈值
    （中心 12M / 周边 6M，含余量）的 rampart，先于日常维护；有敌时仍先战斗。
  - `station_defense.nukeEvacTick`：特殊房核弹 timeToLand ≤ 120 时全员
    （含守军）撤到最近相邻房等待，落地后自动恢复；`civilianSpawnPaused`
    与 worker/carrier 补员在撤离窗口内暂停（孵化中的爬落地时会被抹掉）。
- 测试：新增 `nuke-defense`（撤离/补员暂停/塔抢修两态）；全量回归通过。

## v0.78.528 — 两个视野哨按 1500t 槽位再生；完整生命周期无敌人确认撤退

- 用户 2026-12-04：两个 scouter 隔 1500t 再生；被打死也不要立刻派；
  直到确保整个 scouter 生命周期没看到敌方爬，才确认对方撤退。
- `strategy_raL1Watch` 改为两个固定槽位：
  - 每槽 `nextSpawnAt = spawnedAt + 1500`；被打死也停在原定时器，绝不立刻补；
  - 已有单只哨兵收编为 slot0（保守标记 sawEnemy=true），slot1 立即补；
    两只都从零开始时也背靠背补满两个槽位；
  - 每 5 tick 扫描 W31N52；任何敌方爬都会把在役槽位标成 `sawEnemy`，
    并清掉之前的 `enemyRetreated`；
  - 槽位活满 1500t、末段仍在 W31N52 提供视野、且 `sawEnemy=false`，才写
    `Memory.raL1Watch.enemyRetreated={at,by}` 确认撤退；
  - 看到 hydralisk/武装玩家爬且没有 raL1 旗时，仍按原逻辑在 W30N52 (3,18)
    插 `raL1_..._keeper_1`。
- 已插的 raL1 keeper 旗/在役 raL1 不自动删除；撤退确认只写 Memory，
  避免敌方仍在 W31N51 时误撤防御。
- 测试：`raL1-watch` 覆盖双槽补齐、两只在役不重复、早死等 1500t、
  早死不确认、完整生命周期确认、任意敌方爬重置确认；全量回归通过。

## v0.78.527 — 途经危险房的爬必须退出：E58S29 的爬不许穿 E57S29

- 用户 2026-12-04：shard2/E57S29 invader 未清，E58S29 矿的 keeper/carrier
  仍在"进"E57S29 —— 违反"清理完成前不进危险房"。现场：E58S29 是 E56S29
  的外矿，其道路路线途经 E57S29；两只 E58S29 专职爬在房内被打
  （keeper 1000→460）。根因：撤退政策只看任务目标矿房（E58S29 安全），
  没有"当前所在房是途经危险房"的判定。
- 修法（station_sources）：
  - 新增 `outerTransitInsideDanger` / `outerTransitExit`：民用外矿爬发现
    自己在「不是自己矿、不是自己出兵房」的 Invader 房内 ⇒ 立刻朝主房一侧
    边界退出（range 0 到出口格），不许继续走向矿区路点；
  - `outerTransitHold` 与 `moveOuterCarrierOnRoad` 的路点级守卫都接入该分支
    （道路/兜底两条移动路径全覆盖）；战斗爬仍豁免（要进去清怪）。
- 测试：`outer-transit-avoid` 增加「房内退出」「道路级房内拦截」用例；
  全量回归通过。

## v0.78.525 — 跨 shard 搬运必须搬满：有缺口就按 1250 满编装

- 用户 2026-12-04：「就算只缺 500 L，体型满编能搬 1250 也必须搬 1250；
  除非主房间不够 1250。不要只是补缺口，不然一直缺。」
- 根因：`StrategyCrossShardSupply.loadLimit` 返回
  `min(BATCH, netShortage)` —— 每趟装载被裁到当前缺口（缺 500 装 500），
  管道永远贴着缺口跑。
- 修法：只要 `netShortage > 0` 就返回满编 `BATCH(1250)`；缺口被回执完全
  覆盖后才归零停发。出发房存量不足由下游 `availableStock` / `withdraw`
  的 `min()` 自然减量；`wantsAnotherLoad`（≥MIN_BATCH 才发新车）与
  `maxInFlight` 等发车闸门保持不变。
- 测试：`cross-shard-supply` 更新 loadLimit 用例（缺 700 也返回 1250；
  新快照仍缺 ⇒ 1250；回执覆盖缺口 ⇒ 0）；`strategy_crossShardHaul` 头注
  更新批量语义；全量回归通过。

## v0.78.524 — 防御波次失败后交回旧通道：defenser 不再被 handled 吞掉

- 用户 2026-12-04 排查 E57S29「有 invader 却不孵 defenser」的最终根因：
  `OuterInvaderDefense.dispatch` 在 operation 已结束（E57S29 的 kiter
  `result:"no-safe-kite"`、`engaged`）且不可重试时恒返回 `handled:true`，
  把后续出兵永久吞掉 —— 即便 `trySpawnOuterDefenser`（v0.78.523 已把
  ≥2 只 Invader 的旧硬闸拆掉）有能力按实际对手重新拟合体型出兵。
- 修法：ended 波次只要 `intel.units` 还有活着的威胁，dispatch 返回
  `{handled:false}` 交回旧通道重派 defenser；没有活威胁时行为不变。
  operation 自身的 retry/去重语义（engaged 不重试、roster 精确匹配、
  同 tick 单发）全部保留。
- 测试：`outer-invader-operation` 增加「failed wave + live threats →
  handled:false 且本模块不自派」用例；全量回归通过。

## v0.78.523 — 外矿 defenser 第一优先：≥2 只 Invader 不再等自然死亡

- 用户 2026-12-04：shard2/E57S29 有 invader 却不孵 defenser；外矿优先级
  第一就应该是 defenser。
- 根因：`trySpawnOuterDefenser` 对 ≥2 只 Invader 有硬闸 —— 只有可辨识
  duo（近战+heal）或「两只未强化 RA」组合才继续，其余一律 `return null`
  「等自然死亡」。E57S29 当时是 2 只**强化混合** Invader（profile
  ranged4/attack1/boosted），既非 duo 也非未强化 RA 对 → 永远不派兵，
  只剩采运爬在撤退。
- 修法：删除该硬闸；2 只以上交给既有体型拟合（可见时按实际对手算
  melee 可胜体型 / rangedKiter / squad，含 TTL 预算）决定，打不过或
  赶不上才不派。保留：duo 专队快路径、敌对塔/rampart/invaderCore 不派
  单兵、以及新增的「入侵者自然死亡窗口不够出兵+赶路」通用 TTL 闸
  （原只有 duo 有，防临死前白烧一个兵）。
- 测试：`outer-defense` 更新「larger groups still wait」为「大队也优先
  派 defenser」；补 VM realm 的 head/sum 预置与 mock 缺口；全量回归通过。

## v0.78.522 — 外矿途经房避让 Invader；塔打 Invader 不停火

- 用户 2026-12-03：
  ① 外矿房间的**必经之路**上有 Invader 时也不要进入该房间，而是在外面等待
  （例：shard2/E42S29 有 invader 时 E43S29 的爬不进入 E42S29）；
  ② shard2/E56S29 的塔打 invader 不一次性打死、还要休息，打得太慢。
- 途经房避让（station_sources）：
  - `moveOuterCarrierOnRoad` 在下一步路点将进入别的房间时先查该房情报：
    有武装 Invader ⇒ `outerTransitWait` 停在朝该出口的边界外（当前房内、
    出口格旁边）等待；有视野现场判定并顺手落盘 `outerInvaderSeen`
    （含 expireAt），失视野后按 TTL 到期继续拦截。
  - 去程 keeper/carrier/修路爬的 `goTo` 兜底同样接 `outerTransitHold`；
    战斗爬（带 ATTACK/RANGED_ATTACK）豁免 —— 它们必须进去清怪。
  - 外矿爬路过任意房间时顺手记录当前房情报，途经房没有常驻视野也能量到。
- 塔不停火（station_tower）：打不穿的 **Invader** 小队不再停火休息 ——
  每 tick 持续集火，优先治疗最弱/残血目标（一次性打死为止）；超 20 格
  塔打不到的目标先从候选剔除，避免空烧能量。玩家/SK 的既有 probe、
  停火策略不变。
- 测试：新增 `outer-transit-avoid`（下一房缓存/情报过期/边界等待/战斗
  豁免/路点级拦截）；`tower-target-breakable` 更新 NPC 持续集火用例；
  全量回归通过。

## v0.78.521 — 视野哨每 tick 抢 W31N51 spawn，不再等空窗

- 现场（2026-12-03 22:20）：0.78.520 已上线 `strategy_raL1Watch`，但
  `Memory.raL1Watch.lastSpawn` 仍是 10.8 万 tick 前的 78536795；W31N51 的
  单 spawn 一直在孵 45 部件的 carrier/worker，哨兵只在 `%5==0` 检查，
  永远碰不到“spawn 空闲的那一 tick”。
- `RaL1Watch.exec` 改为每 tick 调 `ensureScout`（`main.js` 中该调用在
  ManagerRooms 经济 pass 之前），用 50 能量 `[MOVE]` 的 3 tick 小爬抢在
  大型经济爬之前占用 spawn；`lastSpawn` 只在 `spawnCreep == OK` 时更新，
  失败不留 50 tick 冷却，下一 tick 继续抢。
- 视野扫描仍每 5 tick 一次；一次性旗清理仍每 10 tick。
- 测试：`raL1-watch` 增加“失败后下一 tick 重试、成功后 lastSpawn 才更新”
  用例；全量回归通过。

## v0.78.520 — 恢复 W31N52 视野哨/跨片 raL1，并加 reserve/claim 拆迁伤害模型

- 现场（2026-12-03）：`Memory.raL1Watch` 停在 `lastSpawn 78536795`，
  线上 `0.78.518` 的 `main_mount/main.js` 已经没有 `raL1Watch` 入口，
  `team_raL1` 也丢掉了 v0.78.506/507 的跨片出兵修复。原因是这些改动
  一直在未提交的本地工作区里，后续并行 0.78.511–.518 从 main 重新构建
  时把它们覆盖了；哨兵只在 0.78.510 短暂孵过一只，死后没人补派。
- 在 `0.78.519` 上重新合入并提交：
  - `team_raL1.execSpawnCrossShard` 恢复“出兵分片取 `pathData.path[0].shard`、
    目标=旗实际位置、校验目标分片”的修复，并内置 s2/s3 已验证虫洞路径；
    `main.js` 在 combat 关闭但 crossShard 开启时调用 `execCrossShard()`。
  - 新增 `strategy_raL1Watch`：shard2/W31N51 直接孵 50 能量 `[MOVE]` 哨兵，
    常驻 W31N52；看到 `hydralisk*` 或任意非 NPC 武装爬就按需在
    W30N52 (3,18) 插回 `raL1_..._keeper_1`，已有旗不重复。
  - 一次性 raL1 旗：`noRespawn` + `landedAt`，落地后死亡删旗；从未落地
    按 1600 tick 兜底删旗，不续派。
  - 新增 `strategy_raL1Siege`：目标房被别人 reserve/claim 时，按
    塔 → spawn → 资源建筑 → 其它建筑 → wall/rampart 拆；先算塔/敌对爬
    伤害、TOUGH 减伤和 HEAL，净掉血为正时要求拆完仍留 800 血，否则撤到
    塔射程外并 hold 100 tick；被 rampart 盖住的先拆 rampart。
- 测试：`team-ral1`（跨片 origin/任意目标房）、`raL1-watch`、`raL1-siege`、
  `changelog-integrity`、`ral6-*`、`ral-room-combat`、`cross-shard-path`；
  全量回归通过。
- 说明：本次同步基于 `origin/main 0.78.519`；本地旧工作区里
  `station_sources/tests/sim` 的未提交改动未合入（与本次 raL1 无关），
  已保留在原工作区。
## v0.78.520 — 修复 StructureTerminal.send 重复包装的无限递归

- 线上现场（shard2，codeHealth.lastError）：`crossShardSupply` 每 tick 报
  `RangeError: Maximum call stack size exceeded`，栈里
  `StructureTerminal.send [as $send] (prototype_store:75:21)` 自递归。
- 根因：`prototype_store` 的 send 包装 `$send = send; send = wrapper` 没有
  幂等闸，模块一旦被执行两次（并行会话的重新拼装/重载都可能触发），
  `$send` 就指回包装器自身 → send → $send → send 无限递归，terminal.send
  完全不可用（跨片能量/资源运输全断）。
- 修法：`if (!StructureTerminal.prototype.$send)` 幂等包装，语义与
  `_send`（同 tick 单发）保持不变。
- 测试：新增 `prototype-store-send-idempotent`（同 VM 连跑两遍源码仍返回
  OK；负对照内联旧实现必须爆栈）；部署后 lastErrorTick 停止推进。

## v0.78.519 — CPU 券安全续期、外矿首车与接班按路况配体型

- CPU Unlock 改为只由 shard3 检查账号墙钟到期时间：严格少于 3 天且库存大于 0 时用 1 张，成功之间至少隔 24 小时。订阅、PTR、不支持的运行时和重复状态不扣券；不买券、不改分配。`Memory.autoCpuUnlock = false` 可停用；`Memory.cpuUnlockRenewal` 查看时间、库存及结果。上线前账号剩约 4 天、库存 50 张。
- 保留每个源从矿点向外一次最多铺 20 个道路工地。已知安全、无车、有实际工地且至少积压 800 能量的普通外矿，允许主房核心岗位在岗时派一台冷启动 WORK 车：优先 `4W/8C/6M`（1100E），次选 `2W/8C/5M`（850E）。确认首批后仍留有较长裸路才加 MOVE；未知路线继续用原策略。每个出兵房只允许一台冷启动车在建路，完工后原车改正常运输。
- 纯搬运接班先按实际需求拼 `2C/1M`；满足需求就不再自动补 1C/1M。保留预算与体型卡在上限时的有效尾件，满配上限仍为 `33C/17M`。模拟的短路线接班由 `9C/5M` 变为 `8C/4M`。
- 可见的无控制器 4,000 能量源单独采用 8 WORK（低预算按原规则缩体型）；普通外矿继续 6 WORK，保留 shard3 省 CPU 配置和中央九房防守编制。修复跨房移动假定 `storage.pos` 存在、采矿及升级站尚未初始化时读空的问题。
- 回归覆盖续期阈值与防连扣、首车及路况选择、需求体型和中央九房；`sim/audit/` 保存冷启动跨房 A/B、移动负对照和满载道路实测。NPC 小队预定位/掉落逻辑未改动。

## v0.78.518 — 放弃 E46S29：记忆级停矿 + 占矿撤销即回收

- 用户 2026-12-03：对方防守爬打不过，不要 E46S29 这个外矿了。
- 新增记忆级停矿：`Memory.stopOuterMines[roomName] = true` 与 stopRemote 旗等价
  （`hasStopRemoteFlag` 同时读 Memory，无视野也生效）：该矿不再派 keeper/carrier/
  reserver/拆核/占矿。
- 在役外矿爬立即回收：`harvestEnergyOuterKeeper` / `harvestEnergyOuterCarry`
  看到停用标记就 `recycleCreep` 回主房；占矿爬在 `contestRooms` 撤销后
  （`outerOccupy` 开头）立即回收，不再继续交战。
- 线上已撤销 `Memory.contestRooms.E46S29` 并设置 `Memory.stopOuterMines.E46S29`。
- 回归：outer-defense 新增 Memory 停矿、占矿撤销回收断言；全量 159 测试通过。

## v0.78.517 — W31N51 取消特殊编制，worker/upgrader 恢复普通数量

- 用户 2026-12-03：W31N51 worker 太多，恢复正常水平，不要特殊给数量。
- 删除特殊配置 `repairWorkerLimit:4` / `workerCap:4` / `minUpgraders:3`；
  修墙编制回到普通公式（警戒 2 / 缺口大 2 / 平时 1），worker 上限与升级器
  数量走各房通用逻辑。保留 29M 维护目标、3 万能量地板、safeZone 与 worker boost。
- 已有超编 worker 按 1500 tick 寿命自然退役，不再补员。
- 回归：repair-wall / w31-in-zone-ops 的特殊编制断言改为普通口径（2 只、0 强制
  upgrader）；全量 159 个测试通过。

## v0.78.516 — 修墙允许同墙多工，目标固定、站位错开（W31N51 反复横跳）

- 用户 2026-12-03：允许 worker 重复修一面 rampart；W31N51 修墙工一直反复横跳。
  根因是「同墙去重」：`repairWallClaim` 每 tick 按名字序把后一名改派到别的墙、
  没墙就等待；`safeZoneTick` 又按 hits 排序取名字槽，血量一变目标就换。
- 现在：
  - `repairWallClaim` 不再改派，保留各自 `repairWallTarget`，多工可同墙；
  - `generatorRepairTask` 优先沿用自己记住的墙（即使别人在修），否则选第一面；
  - `safeZoneTick` 改用 sticky 目标（记忆里的墙仍受损就一直修），不再按名字槽；
  - `repairWallApproachPos` 给同墙多工分配**不同工作格**：避开队友已缓存的
    `repairWallStand`，确实无空位时才允许共用（用户：肯定有其他位置）。
- 回归：repair-wall 目标分配/claim 改为允许重复，新增同墙不同站位断言；
  W31N51 safe-zone 目标改为固定同墙。全量 159 个测试通过。

## v0.78.515 — 跨片能量：按缺口进口电池并在目标片解压

- 用户 2026-12-03：shard2 极缺能量、能量价格过高；一片缺、一片富余时跨片运电池
  并解压。开关：`Memory.crossShardEnergy = {enabled:true, targetPerRoom?:400000,
  minDeficit?:50000}`（两片都要开；默认关闭）。
- 目标片（shard2）：
  - `demands()` 把能量缺口折算成电池需求（50 battery→500 energy，即 1 电池=10 能量），
    缺口 ≥ minDeficit 才进口，并**排在补给队列最前**；
  - 缺能期间工厂解压阈值从 13 万抬到 `targetPerRoom`（默认 40 万），电池优先变能量；
  - 复用现有跨片供给管线：shard3 网关终端装 1250/批，courier 走传送门送 shard2。
- 源片（shard3）：按目标片 intel 的 battery shortage 触发工厂压缩 —— 本房能量
  超过 15 万就压（原门槛 70 万），压到满足导出需求 + 1000 库存为止。
- 回归：`cross-shard-supply` 新增缺口折算/队列最高优先/门槛/源片导出需求断言；
  全量 159 个测试通过。

## v0.78.514 — 玩家敌对只派一只防守爬；占矿房不叠常规防守

- 用户 2026-12-03：E46S29 派了两只防守爬，一只就够。
- 根因：`outerDefenseQuota` 对「玩家/其它敌对、无 lair」的外矿房落到
  `Math.max(base=2, 0)` → 配额 2。现在该分支直接返回 1（Invader/lair 的
  原有编制不变）。
- `trySpawnOuterDefenser`：开启 contest 的矿房且房里没有 Invader 时直接
  让位给占矿爬（AMH），避免「占矿爬 + 常规防守爬」两只同时进场。
- 回归：`outer-defense` 新增玩家敌对配额=1、无视野默认 1、占矿让位源码
  断言；全量 159 个测试通过。

## v0.78.513 — 占矿 AMH 体型 + 玩家敌对纳入撤退判据（E46S29 反杀修复）

- 占矿体型定稿为 **AMH**（用户 2026-12-03：不放 TOUGH）：A:M 1:1、HEAL≈A/4，
  按出兵房容量与 50 部件上限收缩；无武装对手仍是 2~6 对小 A:M。
- **玩家武装/体型未知的敌对现在触发外矿撤退**：`outerRetreatCheck` 的判据
  从 Invader-only 的 `threatCount` 改为 `effectiveThreat = Invader 威胁 +
  otherHostiles`，状态里 count/threatCount 合并计数。E46S29 实测：对方防守爬
  在场时 reserver 仍按“无威胁”进场被反杀；修复后 keeper/carrier/reserver 先撤。
- reserver 在占矿武装期不进场：`reserveOuterHar` 用房内视野就地观测（传字符串
  只读旧记忆的坑一并修掉），`outerOccupied.armed` 新鲜时在房外等待；
  `trySpawnReservers` 在武装占用期不再新派。
- 回归：恢复测试/撤退策略测试同步新语义（玩家敌对保留撤退、clear 标记仍只在
  全清时落）；`outer-defense` 更新 AMH 断言（2300 容量 11A/3H/11M、无 TOUGH）。
  全量 159 个测试通过。

## v0.78.512 — 占矿爬武装对抗：TOUGH 前置重近战，先杀对方防守爬

- 用户 2026-12-03：对面会派防守爬，占矿必须派“合适的近战”打掉并驻守。
- 占矿体型（`StationSources.occupierBody`）：
  - 对方无武装：仍为 2~6 对 A:M 小体型；
  - 对方带 ATTACK/RANGED：重近战，TOUGH 前置（按容量 2%，最多 4 个）承伤，
    A:M 1:1 按容量拉满（上限 50 部件），低容量保底 8 ATTACK。
    HEAL 不放进纯近战：attack 与 heal 同 tick 互斥，对拼时奶不出去。
- 占矿记忆 `outerOccupied.armed` 记录他方武装数量（无视野 500 tick 内仍按此选型）；
  武装房孵化失败重试间隔 50→100 tick。
- `outerOccupy` 目标优先级改为：武装防守爬（最近）→ 带 CLAIM 的 reserver →
  最近其它他方爬；清场后驻守/回收逻辑不变。
- 回归：`outer-defense` 新增武装优先击杀、TOUGH 前置、容量拉满、1:1 配比、
  低容量保底断言；全量 159 个测试通过。

## v0.78.511 — 外矿占矿：小 ATTACK 驻守清场，reserver 接管（contestRooms）

- 用户 2026-12-03：对外人 reserved/在采的外矿房，派一只小 ATTACK 驻守清场并占领。
- 开关：`Memory.contestRooms[roomName] = true`（逐房显式开启，默认关闭）。
- `trySpawnOuterOccupier`（station_sources）：房间可见时刷新 `outerOccupied`
  （外人 reservation 或他方采集爬，Invader/Source Keeper 除外）；有占用记忆
  500 tick 内（无视野也能续派）派一只 `outerOccupier`：
  - 体型 A:M = 1:1，最高 6 对，按出兵房容量收缩（与 coreBusterMeleeBody 同口径）；
  - 失败 50 tick 重试；同房同时只保留 1 只。
- `outerOccupy` 处理器：优先点掉带 CLAIM 的 reserver，其次最近的其它他方爬；
  清场后驻守控制器（本爬无 CLAIM，磨 reservation 由 reserver 负责）；
  清场且 reservation 归我方/消失满 120 tick，或关闭 contest 后回收。
- `strategy_outerHarvest`：contest 房每 pass 派占矿爬（不受撤退闸影响）；
  占矿期跳过该矿 keeper/carrier，避免替对方喂容器；reserver 补员照常。
- 回归：`outer-defense` 新增占矿爬行军/目标优先级/驻守/回收四组断言与策略接线
  断言；全量 159 个测试通过。

## v0.78.510 — 外矿补员防御性守卫 + 双方 bot 仿真对比脚手架

- `trySpawnOuterHarKeeper`：外矿房刚拿视野、`StationSources.update` 还没建立
  矿点记忆时直接 `return`。旧代码会对 undefined 执行 `delete[...]` 抛
  TypeError，把整轮外矿 exec 打断（仿真复现；线上靠 scouter 先建记忆没炸）。
- 新增 `sim/build-core-sim.cjs` / `sim/build-rosmarin-sim.cjs`：把 63bot
  （按 deploy/core-modules.json，二进制模块从 API 快照解码）与 Rosmarin-Bot
  （pnpm build 产物）分别打成 Simulation 单文件 bundle，附带只读计量
  （外矿源消耗=采集量、主房仓储净流入、spawn 占用）。
- `sim/compare/`：同一 RCL7 主房 + 两个 2 源外矿房场景，两套 bot 分别跑
  `screeps-sim` 并输出 JSON 报告；结果见 `sim/compare/results/`。
- 结论（详见对比报告）：全盘照搬 Rosmarin 外矿配置不合理——它的策略与
  mission 池/spawn pipeline/room mode 强耦合；只宜借鉴 backlog 定编、
  搬运动态换房、挂单上限、离线工位记忆、控制器容器优先等机制。

## v0.78.509 — 移除游戏内 dashboard（room panel + 控制台卡片）

- 用户 2026-12-03：删除最近提交里的 dashboard。移除 v0.78.497~.502 加入的
  游戏内面板：删除 `modules/helper_roomPanel.js`（`panel()` 全局）、
  `main_mount` 的 require、`deploy/core-modules.json` 条目与
  `test/room-panel.test.cjs`。
- 撤销 v0.78.502 给 `dash()` 加的「source-style」指标卡片（metricCards），
  控制台总览恢复为原有的房间表格 + 模块状态，不再从 tick 循环重绘任何面板。
- 保留 `external/ScreepsDashboard` 与 `external/Screeps-Simulation` 子模块
  作为参考实现（不进入部署载荷）；本机未跟踪的 `dashboard/`（旧 8787
  监控服务）未动。

## v0.78.508 — W31N51 警戒期防御运营 + 禁止修路

- 用户 2026-12-03：「被打了运营只考虑补墙和填 hive 填塔」「多使用 tower
  消耗对面，不要停下来」「禁止修 road，这段时间都不准修」。
- `safeZoneTick`：警戒期只放行补墙（worker 修区内 rampart）与向区内塔/
  spawn/extension 的 fillRes，其余任务全部转区内后勤或挂起；区内后勤按
  塔 → hive → 回 storage 取能；无 carrier 且 hive 见底时 worker 先帮补 hive。
- 警戒期修墙工编制 2 只，`workerManager` 修墙分支绕过 `upgraderStarved`。
- `station_tower`（仅 W31N51/shard2）：打不穿也持续消耗（追掉血目标/打
  治疗最弱目标），通用 10 tick probe 不再抢占 W31 目标选择。
- `SPECIAL_DEFENSE.shard2.W31N51.noRoadRepair = true`：塔维护列表排除
  STRUCTURE_ROAD，这段时间不修路。
- 修复安全区移动闸的方向映射（1=TOP…8=TOP_LEFT；此前 8 被当成右下）：
  南边界向北（方向 8）会被误判为区外而拦截，worker 卡在 (43,39) 挂机。
- 用户 2026-12-03（收尾）：对方撤兵，恢复正常运营 —— 解除
  `SPECIAL_DEFENSE.shard2.W31N51.noRoadRepair`（道路维护恢复）；
  警戒 50 tick 后自然失效，出兵白名单、区内后勤与修墙工编制全部恢复和平期。
- 用户 2026-12-03（追加）：区内后勤改为 **hive 优先**（不要一直补塔）；
  警戒期出兵白名单：`StationHive.trySpawn` 统一过
  `StationDefense.spawnAllowedDuringAlert` —— 只允许 carrier/worker 与
  防守/战斗队（team/raL1~5/outerHarvestDefenser/atk2/heal2），
  upgrader/keeper/reserver/raL6 等一律暂停到警戒结束。
- 测试：新增 w31-in-zone-ops / w31-no-road-repair，更新 tower-target-breakable
  与 w31-safe-zone；全量回归通过。

## v0.78.507 — raL1 跨片在目标分片 combat 暂停时仍能派兵

- 现场：shard2 `Memory.cpuFeatures.combat` 未开启（crossShard=true），`TeamRaL1.exec`
  被 combat 闸整体挡住；旗和 pathData 都正确时，shard2 上的跨片旗仍不会生成出兵请求。
- `main.js` 在 combat 关闭但 crossShard 开启时调用 `TeamRaL1.execCrossShard()`；
  只处理名称含 `crossShard` 的 raL1–raL5 旗，不恢复本地 RaL 出兵/不绕过 combat 暂停。
- 跨片出兵请求仍发往 route 出发分片，目标仍是旗的实际位置。
- 回归：`team-ral1` 增加「combat 暂停时只派 crossShard 旗、不派本地旗」用例。

## v0.78.506 — raL1 跨片：按路径首段分片出兵，目标=旗的实际位置

- 用户 2026-12-03：shard3/W31N55 不派兵；要求「我插在那就往哪派」，不要卡 W30N52。
- 根因：`team_raL1.execSpawnCrossShard` 写死 `addCrossShardRequest("shard2", ...)`；
  即使补 `global.pathData`，出兵任务也只在 shard2 执行，W31N55（shard3）永远收不到请求。
- 现在出兵分片取 `pathData.path[0].shard`（route 的出发分片），旗仍留在目标分片；
  `targetRoomName` 继续用 `flag.pos.roomName`，旗插在 W30N51/W30N52/任何房间就派到那里，
  不再要求固定房间。附加目标分片校验：route 最后一个 `s<N>` 必须等于旗所在分片。
- 内置 shard2↔shard3 四个已验证虫洞的默认路径（E50S30/E40S30/E50S20/W30N50，双向）；
  `Memory.pathData` 可覆盖或新增自定义 path，代码推送/global 重置后仍保留。
- 回归：`team-ral1` 增加 shard3 出兵、任意目标房（W30N51/W30N52/W29N51）、
  错误分片、缺失 pathData、Memory.pathData 覆盖用例。

## v0.78.505 — W31N51 区内后勤：被打先填塔再 hive；无 carrier 时 worker 帮补 hive

- 用户 2026-12-03：「被打优先填塔，之后是 hive。」
- `safeZoneLogistics` 目标顺序改为：区内未满的塔（能量最低优先）→
  spawn/extension → storage 倒回/anchor；不再「hive 先、塔后」。
- worker 区内分支：警戒期 carrier 全灭（含老死）且 hive < 98% 容量时，
  载能 worker 先帮 hive 补能 —— 否则付不起替补 carrier 的体型，警戒
  拖得越久房间越空（现场：唯一 carrier tick 78527902 老死，hive 只剩
  worker 孵化的尾数）。
- 测试：`w31-in-zone-ops` 增加「塔未满先补塔」「塔满才补 hive」「无
  carrier 时 worker 补 hive / 有 carrier 时继续修墙」用例；全量回归。

## v0.78.504 — W31N51 fillRes 服务位在区外时改走区内后勤

- 用户 2026-12-03（v0.78.503 上线后回读）：W31N51 的 carrier 仍停在 storage
  旁不动。现场任务为 `fillRes` → 升级容器 (45,28)（区内），但
  `StationUpgrade.getDeliveryPosition` 返回的服务位是 (45,27)（区外）。
- 根因：安全区只按**任务目标**判断；fillRes 的 `moveTo(delivery)` 目标在区外，
  被移动闸改写成 anchor（storage），爬已在锚点旁 → 原地卡死。
- `safeZoneTick`：fillRes（能量）任务在目标位于区内时再核对服务位，
  服务位在区外就按区外处理 → 转入区内后勤（补塔/hive、空手回取能）。
- 测试：`w31-in-zone-ops` 增加 delivery 在区外的用例（容器区内 + delivery
  区外 → 改补区内塔）；全量回归通过。

## v0.78.503 — W31N51 警戒期区内继续运营（carrier 补塔/hive、worker 修墙）

- 用户 2026-12-03：shard2/W31N51「被打就卡住」；要求 carrier 正常内部运营，
  只是不离开安全区 —— 填 hive 和塔照常进行，worker 可以继续修墙。
- 现场（shard2 tick ~78527645）：zGeneral 10 只 T3 hydralisk 驻在东墙外持续
  拆 (45,28) rampart（5.39M/30M），两塔 0/110 能量、spawn 300 + extension
  共 979，storage 8 万却没人补；房内只剩 1 carrier + 1 keeper，警戒把民用
  补员和 spawn 全部冻住，经济停摆。
- 根因两层：
  ① `safeZoneTick` 把载能 carrier 的任务改成回 anchor 站桩，不补塔/hive；
  ② 警戒期 upgrader 补员被 `civilianSpawnPaused` 暂停 ⇒ `upgraderStarved`
     恒真 ⇒ workerManager 修墙分支自锁，一只 worker 都孵不出。
- `StationDefense.safeZoneTick`：任务目标在区外/外房时先做区内后勤 ——
  塔 <300 优先补塔，否则补 spawn/extension，塔 <800 再补；空手回
  storage/terminal 取能；都满了载能爬倒回 storage。区内任务不受影响；
  worker 修区内 rampart 的既有路径不变。
- `getRepairWorkerLimit`：警戒期修墙工上限 1 只（spawn 优先补 carrier）；
  和平期仍按缺口拉满 4 只。
- `workerManager` 修墙分支：特殊防守房警戒期绕过 `upgraderStarved`
  （upgrader 补给此时本来就暂停，再要求有 upgrader 就是自锁）。
- 测试：新增 `w31-in-zone-ops`（载能补塔、空手回取能、hive 优先、区内
  任务不接管、警戒修墙编制、0 upgrader 出工及和平期负对照）；`repair-wall`
  mock 补 `getHostileCreeps`；`upgrader-first-spawn` 源码 pin 按新语义更新。
- 全量测试通过。

## v0.78.506 — raL1 跨片：按路径首段分片出兵，目标=旗的实际位置

- 用户 2026-12-03：shard3/W31N55 不派兵；要求「我插在那就往哪派」，不要卡 W30N52。
- 根因：`team_raL1.execSpawnCrossShard` 写死 `addCrossShardRequest("shard2", ...)`；
  即使补 `global.pathData`，出兵任务也只在 shard2 执行，W31N55（shard3）永远收不到请求。
- 现在出兵分片取 `pathData.path[0].shard`（route 的出发分片），旗仍留在目标分片；
  `targetRoomName` 继续用 `flag.pos.roomName`，旗插在 W30N51/W30N52/任何房间就派到那里，
  不再要求固定房间。附加目标分片校验：route 最后一个 `s<N>` 必须等于旗所在分片。
- 内置 shard2↔shard3 四个已验证虫洞的默认路径（E50S30/E40S30/E50S20/W30N50，双向）；
  `Memory.pathData` 可覆盖或新增自定义 path，代码推送/global 重置后仍保留。
- 回归：`team-ral1` 增加 shard3 出兵、任意目标房（W30N51/W30N52/W29N51）、
  错误分片、缺失 pathData、Memory.pathData 覆盖用例。

## v0.78.505 — W31N51 区内后勤：被打先填塔再 hive；无 carrier 时 worker 帮补 hive

- 用户 2026-12-03：「被打优先填塔，之后是 hive。」
- `safeZoneLogistics` 目标顺序改为：区内未满的塔（能量最低优先）→
  spawn/extension → storage 倒回/anchor；不再「hive 先、塔后」。
- worker 区内分支：警戒期 carrier 全灭（含老死）且 hive < 98% 容量时，
  载能 worker 先帮 hive 补能 —— 否则付不起替补 carrier 的体型，警戒
  拖得越久房间越空（现场：唯一 carrier tick 78527902 老死，hive 只剩
  worker 孵化的尾数）。
- 测试：`w31-in-zone-ops` 增加「塔未满先补塔」「塔满才补 hive」「无
  carrier 时 worker 补 hive / 有 carrier 时继续修墙」用例；全量回归。

## v0.78.504 — W31N51 fillRes 服务位在区外时改走区内后勤

- 用户 2026-12-03（v0.78.503 上线后回读）：W31N51 的 carrier 仍停在 storage
  旁不动。现场任务为 `fillRes` → 升级容器 (45,28)（区内），但
  `StationUpgrade.getDeliveryPosition` 返回的服务位是 (45,27)（区外）。
- 根因：安全区只按**任务目标**判断；fillRes 的 `moveTo(delivery)` 目标在区外，
  被移动闸改写成 anchor（storage），爬已在锚点旁 → 原地卡死。
- `safeZoneTick`：fillRes（能量）任务在目标位于区内时再核对服务位，
  服务位在区外就按区外处理 → 转入区内后勤（补塔/hive、空手回取能）。
- 测试：`w31-in-zone-ops` 增加 delivery 在区外的用例（容器区内 + delivery
  区外 → 改补区内塔）；全量回归通过。

## v0.78.503 — W31N51 警戒期区内继续运营（carrier 补塔/hive、worker 修墙）

- 用户 2026-12-03：shard2/W31N51「被打就卡住」；要求 carrier 正常内部运营，
  只是不离开安全区 —— 填 hive 和塔照常进行，worker 可以继续修墙。
- 现场（shard2 tick ~78527645）：zGeneral 10 只 T3 hydralisk 驻在东墙外持续
  拆 (45,28) rampart（5.39M/30M），两塔 0/110 能量、spawn 300 + extension
  共 979，storage 8 万却没人补；房内只剩 1 carrier + 1 keeper，警戒把民用
  补员和 spawn 全部冻住，经济停摆。
- 根因两层：
  ① `safeZoneTick` 把载能 carrier 的任务改成回 anchor 站桩，不补塔/hive；
  ② 警戒期 upgrader 补员被 `civilianSpawnPaused` 暂停 ⇒ `upgraderStarved`
     恒真 ⇒ workerManager 修墙分支自锁，一只 worker 都孵不出。
- `StationDefense.safeZoneTick`：任务目标在区外/外房时先做区内后勤 ——
  塔 <300 优先补塔，否则补 spawn/extension，塔 <800 再补；空手回
  storage/terminal 取能；都满了载能爬倒回 storage。区内任务不受影响；
  worker 修区内 rampart 的既有路径不变。
- `getRepairWorkerLimit`：警戒期修墙工上限 1 只（spawn 优先补 carrier）；
  和平期仍按缺口拉满 4 只。
- `workerManager` 修墙分支：特殊防守房警戒期绕过 `upgraderStarved`
  （upgrader 补给此时本来就暂停，再要求有 upgrader 就是自锁）。
- 测试：新增 `w31-in-zone-ops`（载能补塔、空手回取能、hive 优先、区内
  任务不接管、警戒修墙编制、0 upgrader 出工及和平期负对照）；`repair-wall`
  mock 补 `getHostileCreeps`；`upgrader-first-spawn` 源码 pin 按新语义更新。
- 全量测试通过。

## v0.78.505 — W31N51 区内后勤：被打先填塔再 hive；无 carrier 时 worker 帮补 hive

- 用户 2026-12-03：「被打优先填塔，之后是 hive。」
- `safeZoneLogistics` 目标顺序改为：区内未满的塔（能量最低优先）→
  spawn/extension → storage 倒回/anchor；不再「hive 先、塔后」。
- worker 区内分支：警戒期 carrier 全灭（含老死）且 hive < 98% 容量时，
  载能 worker 先帮 hive 补能 —— 否则付不起替补 carrier 的体型，警戒
  拖得越久房间越空（现场：唯一 carrier tick 78527902 老死，hive 只剩
  worker 孵化的尾数）。
- 测试：`w31-in-zone-ops` 增加「塔未满先补塔」「塔满才补 hive」「无
  carrier 时 worker 补 hive / 有 carrier 时继续修墙」用例；全量回归。

## v0.78.504 — W31N51 fillRes 服务位在区外时改走区内后勤

- 用户 2026-12-03（v0.78.503 上线后回读）：W31N51 的 carrier 仍停在 storage
  旁不动。现场任务为 `fillRes` → 升级容器 (45,28)（区内），但
  `StationUpgrade.getDeliveryPosition` 返回的服务位是 (45,27)（区外）。
- 根因：安全区只按**任务目标**判断；fillRes 的 `moveTo(delivery)` 目标在区外，
  被移动闸改写成 anchor（storage），爬已在锚点旁 → 原地卡死。
- `safeZoneTick`：fillRes（能量）任务在目标位于区内时再核对服务位，
  服务位在区外就按区外处理 → 转入区内后勤（补塔/hive、空手回取能）。
- 测试：`w31-in-zone-ops` 增加 delivery 在区外的用例（容器区内 + delivery
  区外 → 改补区内塔）；全量回归通过。

## v0.78.503 — W31N51 警戒期区内继续运营（carrier 补塔/hive、worker 修墙）

- 用户 2026-12-03：shard2/W31N51「被打就卡住」；要求 carrier 正常内部运营，
  只是不离开安全区 —— 填 hive 和塔照常进行，worker 可以继续修墙。
- 现场（shard2 tick ~78527645）：zGeneral 10 只 T3 hydralisk 驻在东墙外持续
  拆 (45,28) rampart（5.39M/30M），两塔 0/110 能量、spawn 300 + extension
  共 979，storage 8 万却没人补；房内只剩 1 carrier + 1 keeper，警戒把民用
  补员和 spawn 全部冻住，经济停摆。
- 根因两层：
  ① `safeZoneTick` 把载能 carrier 的任务改成回 anchor 站桩，不补塔/hive；
  ② 警戒期 upgrader 补员被 `civilianSpawnPaused` 暂停 ⇒ `upgraderStarved`
     恒真 ⇒ workerManager 修墙分支自锁，一只 worker 都孵不出。
- `StationDefense.safeZoneTick`：任务目标在区外/外房时先做区内后勤 ——
  塔 <300 优先补塔，否则补 spawn/extension，塔 <800 再补；空手回
  storage/terminal 取能；都满了载能爬倒回 storage。区内任务不受影响；
  worker 修区内 rampart 的既有路径不变。
- `getRepairWorkerLimit`：警戒期修墙工上限 1 只（spawn 优先补 carrier）；
  和平期仍按缺口拉满 4 只。
- `workerManager` 修墙分支：特殊防守房警戒期绕过 `upgraderStarved`
  （upgrader 补给此时本来就暂停，再要求有 upgrader 就是自锁）。
- 测试：新增 `w31-in-zone-ops`（载能补塔、空手回取能、hive 优先、区内
  任务不接管、警戒修墙编制、0 upgrader 出工及和平期负对照）；`repair-wall`
  mock 补 `getHostileCreeps`；`upgrader-first-spawn` 源码 pin 按新语义更新。
- 全量测试通过。

## v0.78.502 — 面板改用源仓库深色卡片/HTML 格式

- 用户 2026-12-02：使用 ScreepsDashboard 源仓库格式绘制；旧 RoomVisual 文本太丑。
- ScreepsDashboard 是 React/Tauri，无法在 Screeps VM 内运行；改为在 console 富 HTML
  中复刻其深色 metric-card + room table 汇总：`panel()` / `panel("all")` 全房，
  `panel("ROOM")` 单房详情。RoomVisual 自动面板关闭（不再每 tick 绘制）。
- `helper_consoleDashboard` 增加 CPU/bucket、GCL/GPL、rooms、hostiles 卡片。
- 样式为自研复刻，不复制 GPL 源码；Dashboard 仍作为外部应用。

## v0.78.501 — 未强化单体 Invader 也按最小可胜体型搜索

- 用户 2026-12-02：验证所有外矿 Invader 策略，找出还能缩减且能打过的体型。
- 未强化单只 hybrid/melee 原来固定 6A/1H/7M、7A/1H/8M；现在按实际
  attack/ranged/heal/hp 搜索 3..15 ATTACK、1..6 HEAL、MOVE≥ATTACK+HEAL，
  继续要求 `HP > 2×承伤 + 500`。
- 实例：Light 1A+1R hybrid 缩到 4A/1H/6M（870，11 部件）；
  简单 3A 目标缩到 5A/1H/6M（950）。强化单体仍走 10A 起步搜索；
  双人/多只策略保持原方案，避免未验证阵型变化。
- 测试：outer-invader-plan 更新最小体型；全量通过。

## v0.78.500 — 外矿 carrier 按距离/需求选型，避免固定拉满占 spawn

- 用户 2026-12-02：外矿以搬运为主；RCL6 外矿 4/5/6 个 source 需要合适体型，
  不挤占 spawn 又能带完。
- 模拟（Screeps-Simulation，带路）：单源 10/tick 下，d10 的 10C5M、
  d25 的 15C8M、d40 的 20C10M 即可带完；29C15M 只适合需要多车/更长距离，
  固定拉满会占用 132 tick spawn。
- `getOuterHarCarrierBodyConfig` 增加可选 `targetCarry`；
  `trySpawnOuterHarCarrier` 按 `ceil(totalCarryNeed / fleetCount * 1.1)` 传入，
  两参数旧调用仍保持满编行为。
- sim 增加 `road-haul-matrix` / `multi-haul-matrix` 与结果表。
- 全量测试通过。

## v0.78.499 — 修复 Memory task 传给 moveTo 的序列化对象错误

- 线上 shard2 控制台错误：`carryRes` 把 `lastTask()`（Memory 里的普通
  `{x,y,roomName}`）传给 `moveTo`，W31 安全区包装器原样交给原生 moveTo，
  触发 “serialized game object stored in Memory” 错误（约 700 次）。
- `carryRes`/`fillRes` 改为移动 live `obj`；安全区包装器新增 `nativeTarget`，
  把 task/坐标归一成 `RoomPosition`，id-only 任务先 `Game.getObjectById`。
- 保留安全区 fencing；面板和模拟器代码不受影响。
- 测试：全量回归；部署后以代码健康 errorCount/lastError 验证。

## v0.78.498 — 面板支持所有 shard2 主房；首轮搬运/建造模拟

- `panel("all")` 已在 shard2 开启，为所有自有房绘制 RoomVisual 面板。
- Screeps-Simulation 首轮参数矩阵：E58S29 双怪在≥1,800 容量仍选 4H/6M/2RA；
  搬运最大可负担体型在每个距离都最优；建造 11W/11C/11M（RCL6）平衡优于高 WORK 低 CARRY，
  RCL8 的 30W/10C/10M 在本场景各距离仍最优；RCL6/7 用满可负担的平衡体型。详见 `sim/RESULTS.md`。
- 其余按 .498 原说明。

## v0.78.498 — 面板支持所有 shard2 主房一键开启

- 用户 2026-12-02：先打开所有 shard2 主房间的 panel。
- `panel("all")` 会为当前 shard 所有自有房绘制 RoomVisual 面板；每个面板
tick/CPU/bucket/GCL/GPL、本房 RCL/储能/hive/hostile/降级时间和角色，
并带最多 8 个自有房的摘要条。`panel("ROOM")` 仍单房，`panel()` 关闭。
- 测试：room-panel 增加 all 模式覆盖；部署后在 shard2 执行 panel("all")。

## v0.78.497 — 外部模拟/面板接入与游戏内 RoomVisual 面板

- 外部仓库以 git submodule 引用：
  · `external/Screeps-Simulation`（ISC，固定提交 47c0cc8）用于本地战斗/参数模拟；
  · `external/ScreepsDashboard`（GPL-3.0，固定提交 3da5585）保持外部 React/Tauri 应用，
    不复制进 `modules/`、不进入部署 payload。
- 新增 `helper_roomPanel.js`：`panel("ROOM")` 在游戏内绘制 RoomVisual 面板，
  显示 tick/CPU/bucket、GCL/GPL、当前房 RCL/储能/hive/hostile/降级时间、角色统计
  和前几个自有房摘要；`panel()` 关闭，只有启用 visual 且设置 Memory.roomPanel 时工作。
- 新增 `sim/`：把 OuterInvaderPlan 源码注入轻量 fixture，用 Screeps-Simulation
  的 `.sim.mjs` 用例验证 E58S29 双怪方案仍选出 4H/6M/2RA、成本≤2300、含 RA/HEAL。
- `deploy/core-modules.json` 增加 room panel 模块；新增 `test/room-panel.test.cjs`。

## v0.78.496 — 外矿 legacy roadBuilder 任务缺 mineRoom 时也撤退

- E58S29 的 outer carrier `shard2_78523945_2` 在 Invader 出现前已进矿房；
  其 roadBuilder 任务只有 roomName=E56S29、没有 mineRoom，撤退闸被跳过，
  被打到 190 血才死，看起来像「明明有 Invader 还派爬进去」。
- `harvestEnergyOuterCarryRoadBuilder` 在任务缺 mineRoom 时，用当前所在矿房
  补判 outerRetreat；矿房外 roadDir=1 的回程仍放行。
- 同批 E58S29 双怪（纯 3RA + T1 hybrid）用 4H/6M/2RA kiter 已实测从
  1000 打到 220、防守爬仍 1200 血，现有体型保留。
- 测试：outer-retreat-policy 更新/增加 legacy mineRoom 兜底回归；全量通过。
- 基于并行开发 v0.78.495 rebase；保留远端 .473 的远程防守追击距离修复。

## v0.78.495 — 同房外矿优先补满仓且没有搬运车的矿点

- shard2/E58S29 实测：第一个矿点已有一辆 WORK 车和两辆普通车，第二个矿点满仓仍零车；固定遍历顺序让单 Spawn 把名额用于第一个矿点的小缺口。现在仅在有空 Spawn 时检查，优先给至少堆到大半车、没有在役或在途运力的矿点开线；真实工地仍优先用带 WORK 体型。
- 原有主房岗位、矿区安全、能量预算及车队上限不变。

## v0.78.494 — 一级 core 拆核体型按房间能量收缩：A:M = 1:1，最高 15 对

- 用户 2026-12-02：一级 invader core 用 ATTACK:MOVE = 1:1 的纯近战，
  最高各 15 对（1,950 能量），但必须符合出兵房的能量上限。
- 新增 `coreBusterMeleeBody(capacity)`：`pairs = min(15, max(1,
  floor(capacity / 130)))`；低 RCL 出兵房（容量 < 1,950）不再因付不起
  满配而一只拆核队都派不出，按 `floor(容量/130)` 自动缩小。
- 二级起仍沿用 T3 远程方案（塔伤下纯近战站不住），未改。
- 回归：`outer-defense` 断言 1950/1300/550/100 四档体型与 1:1 配比；
  全量测试通过。

## v0.78.493 — 外矿从矿点分批修路，带 WORK 的搬运车按需补位

- 每条缓存路线从矿点向主房一次最多补 20 个道路工地。未完工或这一批所在房间失去视野时不续铺；旧版遗留的有效工地保留，不再追加直到清空。
- 有真实道路工地和运输缺口的矿点，优先接收有富余的空载 WORK 搬运车，不必等主房 Spawn 空闲。只有原路线确认无待建工地、道路健康且剩余运力足够，才允许换绑；新路线已分配修路车时不重复调派。
- 新孵的运输车在路线无需修建时用纯搬运体型，能看到待建道路时优先用带 WORK 的体型。无需更改缓存路线或拆除已建道路。

## v0.78.492 — 外矿 invader core 及时拆：派发不再被经济闸门吞掉

- 用户 2026-12-02：外矿遇到 invader core 要**及时打掉**，近战 ATTACK 即可。
- 根因一：`spawnCoreBuster` 的调用点藏在 `orderOuterMines` 返回的 rows 循环里，
  而 `invaderCoreBlocks`（core 出现/临近成熟）会把整行矿从 rows 剔除 ⇒ 有 core
  的矿永远派不出拆核队。现在拆核专队在 rows 计算后、`!rows.length` 早退**之前**
  对全部归属本房的 har 矿独立派发（无视野/无 core 时自然跳过）。
- 根因二：`Creep.prototype.coreBuster` 原先**先**取 `Game.getObjectById(task.id)`
  再判行军段；跨房途中目标房无视野时该调用恒 null，拆核爬刚出门就被判「core
  没了」回收。现在先行军、进房后再取目标；id 失效时按 `STRUCTURE_INVADER_CORE`
  重新锁定并回写任务 id。
- `spawnCoreBuster` 开孵前解掉本 tick 经济孵化留下的 `spawnFailure`（与防守
  pre-pass 同口径），避免拆核尝试被前面的失败吞掉；仍受 stopRemote 旗约束。
- 一级 core 仍是单只 [ATTACK:15, MOVE:15] 近战（到达即拆，10 万血 450 dps
  ≈222 tick）；二级起沿用 T3 远程方案（塔伤下近战站不住）。未部署的无敌期
  仍等 `CORE_BUSTER_DEPLOY_LEAD=600` 再派，避免到场空站。
- 回归：`outer-defense` 新增无视野行军不回收、进房重新锁定 core、拆核派发在
  rows 早退之前且只有一个调用点；全量测试通过。

## v0.78.491 — 跨片搬运爬返程自动换货

- 自动补给爬交付后寿命够就返程。源片先继续有货可运的原单，否则把空车的同一在役名额转给另一种实际缺货的资源；没有可补货物或走不完下一趟才回收。仍最多三只、同种资源不重复派车，保留源房留存及路线安全闸。
- 换单编号隔离跨片回执，保留单爬的终身交付量，不把上一种货计入新单。新跨片车一律 25 MOVE + 25 CARRY；实际装量仍以库存和缺口为准。

## v0.78.488 — 外矿路：删掉「主房容器固定 2」，沼泽底价改 10

- 用户 2026-12-02：主房 container 固定 2 **没有道理**，删除。容器是工位，
  不分主房/矿区，统一按 `OUTER_ROAD_SOURCE_CONTAINER_COST = 40` 软惩罚；
  蓝图层 container 也回到 1（与其它房一致）。upgrader 蹲容器格时不再被抬到
  8（40 ≥ 8，保护语义由容器罚承担）。
- 用户 2026-12-02：沼泽底价 5 → **10**（`OUTER_ROAD_SWAMP_COST`）。阶梯变为
  蓝图内 road 1 < 蓝图外 road/工地 2 < 主房 rampart 2 < 空地 3 < 沼泽 10 <
  容器工作格 40 < 不可走建筑 255。宁可绕几格草地，也不成段踩沼泽。
- 主房 rampart 可走（2）保持不变；其他房蓝图 rampart 仍 255。
- 回归：`outer-road-keeper-tile` 断言主房容器 = 40（不再特判）、沼泽 = 10
  （主房/矿区各一例），负对照 2 项（沼泽改回 5、容器改回 2）均按预期失败；
  全量 155 通过。

## v0.78.487 — 外矿路代价阶梯：主房蓝图 road 最低、主房 rampart/container 可走

- 用户 2026-12-02 定案的新阶梯（`outerRoadRoomCallback`）：**蓝图内 road 1
  < 蓝图外 road / road 工地 2 < 空地 3 < 沼泽 5**；**主房 rampart 一律可走、
  主房 container 定档 2**；矿区源/升级容器工作格仍是 40 软惩罚，不可走建筑 255。
- 修掉的矛盾：蓝图里的 `rampart` 原来按「规划建筑 = 墙」写成 255，与
  「己方 rampart 可走」自相矛盾，主房内部会被切成一片不可走格。现在主房
  蓝图 rampart = 2（与已建成 rampart 一致）；**其他房**的蓝图 rampart 仍 255
  （规划墙体不引导路线穿墙）。
- 主房 container 从矿区的 40 罚改回 2：主房容器是工位，不该被当高速路吸引
  路线，也不该像 keeper 站桩位那样罚。upgrader 站位 8 只在非容器格生效，
  容器格固定 2。
- 蓝图外旧路 2 仍低于空地 3，「复用已有路、不铺平行路」的机制不变
  （E58S25/E58S26 只需保证路 < 草地）。
- 回归：`outer-road-keeper-tile` 覆盖 1/2/3/40/255 全阶梯、主房 rampart 可走、
  主房 container=2、非主房蓝图 rampart 仍 255、蓝图其他建筑仍 255；
  `outer-carrier-spawn` 的工地/合并折扣 pin 同步到常量。负对照 4 项
  （rampart 255、容器 40、空地 2、road 1）全部按预期失败。

## v0.78.490 — upgrader pathTime 从 boost 完成起算，无 boost 用默认值

- 用户 2026-12-02：新 upgrader 首程要先绕去 lab 打强化，这段路/等待不该算进
  pathTime。现在 `boostCreepBodyPart` 在完成/过期两条 pop 路径都记录
  `memory.boostDoneTime = Game.time`，`concatStationUpgrade` 只在这种爬首次
  到岗时写 `pathTime = 到岗 − boost 完成`。
- 不打强化的 upgrader 直接写「出壳 → 首次到岗」的时间（spawnTime 口径），
  两者都只测一次减法，不用 PathFinder。
- `spawnTime` 的重锚仍按出壳→到岗全程（hatchLead），RCL8 换代提前量语义不变。
- 为什么不直接算路径：50×50 PathFinder 一次 0.2~2 CPU；且 15 MOVE/50 部件
  在沼泽只有 ~0.17 格/tick，路径格数换不成真实用时。每只爬一次减法更准也更省。
- 回归：新增 `upgrader-path-time`（boost 起点、无 boost 写出壳口径、同 tick 夹 1、
  记忆缺失负对照、源码断言）；全量 156 个测试通过。

## v0.78.489 — upgrader 卸强化：pathTime×1.5+30 提前量，卸完寿命够才回岗

- 用户 2026-12-02 定稿：`ticksToLive < pathTime×1.5 + 30` 就提前去卸强化；
  卸完后**剩余寿命 > pathTime** 就把 `upgradeKeeper` 任务补回、回控制器
  继续升级；否则（≤ pathTime，连回岗的路都不够）在 lab 旁直接自杀。
- 撤销 v0.78.428~.478 的「按到 unboost 容器距离 ×1.5 + 20」提前量。
- 保留 v0.78.430 的「出发前先把身上能量升级用完」。
- shard2/E51S29 pathTime=23 ⇒ 门槛 64 tick（升级位到卸强化容器 15 格，
  约 15 tick；卸完约剩 49 tick > 23，会回岗继续升级）。
  shard2/E41S29 当前 pathTime=39 ⇒ 门槛 88 tick（历史注释里的 198 是
  2026-11-30 单只爬首程的实测离群值，不是房间常量；每只新 upgrader
  首次到岗都会覆写 pathTime）。
- 回归：卸完补任务/条件自杀（TTL 151>150 回岗、120≤150 自杀）、
  pathTime 门槛 285/284 与 60/59 边界、能量先升级；全量 155 通过。

## v0.78.486 — autoPlanner 关闭时仍维护内部蓝图路

- shard2/E56S29 内部路断的 4 格是蓝图 `(43,29)/(43,35)/(42,38)/(33,48)`：
  它们既没有 road 也没有 road site。E56S29 是 RCL6，内部路工地只由
  `tryAutoBuildHighLevel → tryCreateRoads` 负责；shard2 的
  `Memory.cpuFeatures.autoPlanner` 未开启（autoPlanner 是 opt-in），
  所以高 RCL 房的蓝图路缺口不会自动补工地，路衰减消失后就永久断了。
- 现在 `strategy_highLevel` 在 autoPlanner 关闭时增加轻量 fallback：
  每房每 25~32 tick 只调用 `tryCreateRoads` 补内部 blueprint 缺口，
  不运行完整规划器/可视化。E56S29 的 4 格已手工补回（现均为 road，
  5000 hits）；后续同类缺口会自动恢复。
- 回归：全量 155 个测试通过（道路 fallback 不改变 autoPlanner 开启路径）。

## v0.78.485 — 外矿路不再把公开 rampart 当墙

- `outerRoadStructureWalkable` / `outerRoadCanShareTile` 原来只允许
  `s.my` 的 rampart；公开 rampart（`isPublic=true`）对所有玩家可走，
  但会被判成 255 障碍，路线复检和站点铺设都可能误判。
- 现在允许 `s.my || s.isPublic`；私有敌方 rampart 仍然返回 false，保持
  正确阻挡。己方 rampart 原有行为不变。
- 回归：`outer-road-rampart-crossing` 增加公开 rampart 可走/可共格、
  私有敌方 rampart 仍阻挡的断言。

## v0.78.484 — 高 RCL 双强化 3RA 大 kiter；主房路线缺口不再补工地

- 用户 2026-12-01：只新增 `3RA + 3RA` 强化（T1 `KO`/`GO`）的大 creep 配置，
  不改其它 L-RA 方案。`two-boosted-ranged-large`：HEAL×10 → MOVE×29 →
  RA×11，5,600 能量、50 部件；两只 KO 3RA 合计 120 ranged/tick，刚好被
  120 heal 抵消；仅 `minCapacity=5600`（RCL7+）启用，RCL6 及以下 hold，
  必要时不 fallback 成小 pair。
- shard2/E41S29 多出的两个 road site 是 E43S29 外矿路线在主房
  `(22,12)/(21,12)` 的捷径；主房内部路网在相邻行已有完整道路。
  `placeOuterRoadSites` 现在跳过主房内**非蓝图、紧邻既有道路**的路线格，
  不再额外立工地。
- 回归：`outer-invader-plan` 覆盖大 kiter 的容量门槛和体型/成本。

## v0.78.483 — E48S29 强化 healer 组合改派近战

- 用户 2026-11-30：shard2/E48S29 的 Invader 为什么不防守，完全可以派
  近战。现场是 `1A+1RA hybrid` + `5H(LO)` healer：hybrid 输出
  30+10，healer 持续 120 heal/tick。
- 旧 `OuterInvaderPlan` 对任何 boosted 双怪只尝试远程 kiter；kiter 的
  净 DPS 被 120 heal 抵消，算不出可胜体型 ⇒ `plan:null`，不派兵。
- 现在带 boost 的 healer + 会近身的 hybrid（或 1A/1RA）优先走
  `boosted-melee-plus-healer`：10 ATTACK + 11 MOVE + 1 HEAL，1,600
  能量；300 DPS 对 120 heal 仍有净 180，贴身对拼可清两只。
- 回归：`outer-invader-plan` 覆盖 LO healer + hybrid 必须返回近战方案，
  且体型/成本在 RCL6 容量内。

## v0.78.482 — keeper 采集优先于修容器/工地

- 用户 2026-11-30：shard2/E41S29 的 6W keeper 在 transfer 那一 tick 不
  harvest。核对引擎意图优先级后确认：`transfer` 与 `harvest` 不冲突，
  真正顶掉 harvest 的是 **repair/build**（两者在冲突表中高于 harvest）。
- E41S29 的源容器 hits 约 202k/250k（<90%），keeper 近满载时每 3 tick
  调一次 `repair(container)`；那几个 tick 的 repair 意图把同 tick 的
  harvest 顶掉，源少采一轮。transfer 只是同时发生的动作，不是原因。
- 修复：只有**本 tick 没有可采源能量**（source 空/未到再生水位）时才做
  build/repair；有源可采时优先 harvest。transfer link/withdraw 容器积压
  不变，仍可与 harvest 同 tick。
- 回归：`keeper-cpu` 覆盖「有源时 repair/build 让路 harvest」，无源时
  build > 容器维修 > link 维修顺序不变；`keeper-site-index` 同理。

## v0.78.481 — 采集不因 link/容器满而停，容器只是站位

- 用户 2026-11-30：检查的是 shard2 的 6W keeper（E34S29 等均为
  6 WORK / 1 CARRY / 3 MOVE），不是 shard3；容器不需要 keeper transfer，
  采集溢出的能量会落在脚下。
- 引擎 `harvest` 在满载时仍会先加入 store，再把超容量部分 `drop` 到爬脚下
  （`processor/intents/creeps/harvest.js`），不会返回 ERR_FULL。旧
  `harvestSinkFree` 在自身/container/link 全满时停止 harvest，反而让源
  采不完；已删除该闸门，只保留源再生速率闸。
- 移除 v0.78.480 的「link 满时 transfer 容器」分支：container 只是站位。
  link 未满时仍 transfer link，并可 withdraw 容器积压；link 满则不倒，
  多余能量落到脚下。
- `transfer` 与 `harvest` 是独立意图，同 tick 可同时执行（引擎先处理
  transfer 再 harvest）；所以不需要增加 1M2W。
- 回归：`keeper-container-deposit`/`keeper-cpu`/`keeper-link-full` 改为
  「满仓仍 harvest、容器不接收 transfer」。

## v0.78.480 — link 满时 keeper 改倒容器，继续采完源

- 用户 2026-11-30：检查 W26N58 的 energykeeper。现场两个源 link 都
  800/800 满，容器还有空间；keeper 满载后 `notLinkFull=false`，旧代码
  既不 transfer link，也不走「无 link」容器分支，`harvest` 返回 ERR_FULL，
  源里能量采不完。增加 1M2W 只会多存更多能量，仍无出口。
- `transfer` 与 `harvest` 是独立意图，本 tick 可以同时执行（引擎 transfer
  先于 harvest）；问题不是冲突，而是 link 满时没有出口。
- 修复：link 满（或本房无 link）、keeper 接近满仓、容器有余量时，
  `transfer(container)` 腾出容量；同一 tick 的 `harvest` 照常执行。
  link 未满时仍优先 transfer link，行为不变。
- 回归：`keeper-container-deposit` 覆盖满 link + 容器头寸；新增
  `keeper-link-full` 覆盖满 link 倒容器、未满 link 仍倒 link，且都保留 harvest。

## v0.78.479 — E43S29 外矿路寻路房间预算放宽

- 用户 2026-11-30：shard2/E43S29 一直不铺外矿路。现场
  `roadPathError=ret=pathLen=116 incomplete=true ops=5326 from=E43S29:42,43
  to=E41S29:11,6`：PathFinder 在 E42S29 西边界 (0,23) 就判 incomplete，
  `maxRooms:8` 不够，虽然地图上只隔 E42S29 一个中间房。
- 线上用同一代价矩阵验证：`maxRooms:20` 时 154 格一次到 E41S29 storage
  (12,6)，`incomplete=false`，ops 仅 2,578。两条搜索（蓝图优先与建筑兜底）
  统一放宽到 `maxRooms:20`；该搜索只在缓存失效时运行。
- 回归：`core-profile` 固定外矿路线规划的房间/op 预算。

## v0.78.478 — 升级爬回收统一加 20 tick，跨片补给上限三只

- 有退强化容器时沿用原先的距离估算，无容器时沿用原先的 `pathTime` 兜底；两条分支最终都只增加 20 tick，不设置额外下限或叠加。E34S29 的 41 tick 阈值不变；仍先用完携带能量，再离开升级位。
- shard3 → shard2 自动补给最多三只在役、每种资源最多一只；入口终端预留 3,750 空间。保留实际缺口、源房留存与最近虫洞等发车条件，不挤掉在役任务。

## v0.78.477 — 外矿改绑按实际缺口，退强化多留 20 tick

- shard2/E52S29 短线 (6,28) 需求 21 个 CARRY，两只满编车却都被容器瞬时积压吸走。永久改绑只从留下的运力仍够的矿点调纯搬运车，只调向实际缺口；已在孵、在途和本 tick 预约的运力算一次，要到期的车不能撑起原矿点。空栈车恢复也不再追逐已够运力的满仓。不强制回收现役车，不砍真正需要两只车的长线。
- 升级爬退强化仍按当前位置到容器算，在旧估算上加 20 tick，并设最低阈值 35。E34S29 现场距离 14 格，阈值从 21 调到 41（严格小于，最早剩 40 tick 开始）；身上能量仍先用于升级。

## v0.78.476 — reserver 不再站在外矿路格上

- 用户 2026-11-30：shard2/E52S29 控制器旁的 claimer/reserver 站在 (4,26)，
  正好压在外矿缓存路 (5,27)→(4,26)→(3,25) 上，挡住道路检查；控制器
  旁边有不在路上的相邻格可用。
- `reserveOuterHar` 现在先选 `reserveOuterHarStandPos`：贴着控制器
  (range 1)，避开本房所有 stationSources/mineral 缓存路格、道路结构和
  不可走地形；站位写入 creep.memory 缓存。已在能 reserve 的当前位置时，
  也会先挪到旁侧站位，再继续 reserve/attackController。
- 回归：`edge-link` 覆盖 E52S29 控制器旁站位避开缓存路并缓存。

## v0.78.475 — raL 独立行动、同房协同

- raL1–6 各自行动；同房实际能打到同一敌人的成员才共享目标，优先能一起出手最多的目标。安全时帮助同房伤员，受威胁时优先自奶；没有能配合的队友时继续独立战斗。不改变专用驻守小队和侦察任务。
- shard3/W31N55 只为有效旗位派 raL6；各自过虫洞、经 W30N51 到岗，不等队友。到岗单位按自身射程和驻守规则开火，不出旗位追击。
- 删除一旗不关掉另一岗或自动补插；已越片的撤编爬有己方 Spawn 时回 W31N51 回收，出兵侧停派并禁止撤编单位过洞。保留安全模式、全 T3、虫洞校验和接班闸门。

## v0.78.474 — 外矿撤退待命让出进矿路口

- shard2/E41S29 → E42S29：防守爬在主房 (47,19) 卡了 500 多 tick，撤回的采运爬持续跑动并占用入口道路。撤退待命仍至少离边界两格，但在邻近格避开当前矿的缓存路线、已建道路、工作容器、占位及当 tick 已被选的格子，不再守在进矿路上。
- 无路旁空位时优先走向更深的可用格；不折返矿区、不把撤退爬拉回 storage，不改变 Invader 识别、派防守或载货回程规则。

## v0.78.473 — 外矿远程防守给混合 Invader 留出追击距离

- shard2/E51S28 回放 78505509–78505515：远程防守爬面对近战兼远程 Invader，在交战后被贴身且未击杀。禁止贴身的单体远程方案现在预留敌人可移动的一格：即使向后一步仍吃相同远程伤害，只要不会增加当前承伤、又能避开对方下一拍贴身，就继续射击并拉开距离。
- 已经贴身、没有安全格或疲劳走不动仍按原规则撤离，并分别记录贴身和无法风筝；不改近战、可贴身方案、双人阵型、采运撤退或出兵优先级。
## v0.78.472 — W31N51 三 link 布局与和平期 3 upgrader

- 用户 2026-12-01：RCL6 link 上限是 3，不需要拆南侧 source link，
  直接在 upgrade 补第三个 link。
- 蓝图 `structMap.link` 最终为 upgrade(46,28) / 北源(36,8) / 南源(31,22)
  （`VDLiGw`）；两处 link 工地已建，北侧旧 link 保留。
- W31N51 `SPECIAL_DEFENSE.minUpgraders=3`：无武装敌人时 upgrader 编制
  至少 3 只（动态公式不够时补），武装入侵时仍由 civilianSpawnPaused 暂停。
- 测试：upgrader-affordable-body 增加 W31N51 补到 3 只/普通房不强制；
  repair-wall 增加 minUpgraderCount 与 shard 隔离。
- 基于并行开发 v0.78.471 rebase；本版只叠加 W31N51 link/upgrader 规则。

## v0.78.471 — 一次性侦察就地退役与受击邮件巡检

- 外矿 Invader 单次侦察在写完现场情报或到达期限时直接就地退役，不返程回收；清掉属于本爬的主房占用，保留目标房重试间隔。普通外矿和 claim 侦察到达后先落盘再退役，不再追加移动。
- 保留 NPC 虫洞观察、前哨和驻守视野；NPC 回收 scout 仍等正确回执，带货和强化搬运爬仍回家卸货、退强化和回收。
- 四小时巡检新增 Screeps 受击邮件核对；按邮件所列 shard 联查实际损害、敌情和防守，没视野不判作安全。邮箱不可用仍继续游戏巡检。

## v0.78.470 — raL6 由目标 shard 验地形

- shard2/W30N52 的 (3,12)/(3,11) 都是平地，但 shard3 同名房同坐标都是墙，出兵端误用本 shard 地形导致双旗已确认仍没有孵化。改为只在 shard2 判旗位和地形；shard3 仍核对新鲜授权、双旗精确名称/坐标与虫洞目的地。不挪旗、不重新插旗，不恢复四人队。
- 项目技能固化：检查或巡检发现、确认且能安全修复的问题直接回归、推送及验证，不停在诊断；跨片地形回归使用两片同名房不同地形。

## v0.78.469 — 外矿按矿点排队，先调车后补车

- 先处理真实防守和主房补员。安全外矿按 source ID 识别缺岗；全房的矿工请求跑完，再派外矿车。满仓无车仍优先于普通运单，不抢缺岗矿工的 Spawn。
- 每个矿点只算一次在孵、在途、在役运力，临到期的不重复算成覆盖。小缺口没有足够积压不生整车，换班最多重叠一只。现有空载纯运输车先看同主房的其他安全矿点；能改绑时同步迁移注册，不因单点超编提早回收。真实修路工地至多补一只专职 WORK 车，路线、两格撤退和装车阈值不变。
- E34S29 曾给只有 1 MOVE 的路过侦察派防守。现在只对有活 ATTACK／RANGED_ATTACK 的过路爬开防守或撤退，不把无武装玩家记成混合敌情；真实 Invader、Source Keeper 与军事设施规则不变。

## v0.78.468 — 外矿近战预算例外与 Rampart 交叉口补路

- 仍优先 1:1。只有满能量容量也放不下、且有可信 NPC 实况时，纯近战才可只减 MOVE，保留 ATTACK／HEAL，且路上仍可每 tick 一格、平原最多两 tick 一格。贴身评级计入敌人近攻、远程和自动反击，不计我方同拍自奶；双敌同时验算两种击杀顺序。
- 慢体型用实际配速增加行军预算，来不及则不派。只是眼下能量不足仍等回满，不降体型；远程与双人风筝不走例外。没有可信胜算继续沿用安全兜底。
- E48S19 (22,6) 是 E48S18 外矿缓存路线经过规划 Rampart 的一格。己方 Rampart 可以叠路：现在允许缓存路线在规划或已建己方 Rampart 的格子修路，单有 Rampart 不算路完成；主房和过道清理也保留其他矿点仍在用的缓存工地。容器工作格、扩展等占位保护不变。

## v0.78.467 — 外矿防守平原 1 tick 一格

- 普通 Invader、强化混合怪、双人防守和 Source Keeper 的新防守体型统一为 MOVE 不少于其他部件（含 CARRY），按未强化算平原 1 tick 一格。Source Keeper 常驻近战保留 22 ATTACK，改为 25 MOVE／22 ATTACK／3 HEAL。
- 低 RCL 按完整的 MOVE＋战斗部件组合重选体型；有评级的方案不合预算就用可行双人组或保持撤退，不用减 MOVE 凑预算。旧的未派出慢速方案会重新计算；在役爬不强制退役。
- 防守爬不再被 shard3 的隔 tick 移动闸限速；有疲劳才等。矿工和搬运的原有节流保持。

## v0.78.466 — 跨 shard 优先补成品 bar

- 四种 bar（U/L/K/Z）提升为常规工厂原料：只为有启用工厂的终端房补货，每房目标 1,500，源房也留 1,500；在常用强化充足时优先于一般工厂商品。新增 G 熔块 `ghodium_melt`，只为能直接消费它的 3/5 级工厂补到 1,000。
- shard2 已有可用 bar 时先从本分片调给工厂，不重复跨片运输。保留原矿和强化成品需求，不新增自动解压或为了运输强制现做 bar。
- 仍是最近虫洞、最多两只车各搬一种资源；原有生命周期任务不抢占。

## v0.78.465 — 跨 shard 补给优先常用建造和升级强化

- 在自动补给中加入原先缺漏的 LH、LH2O，并提高 GH、GH2O 的优先级；常规施工/升级用 T1/T2，XLH2O、XGH2O 只保留每个终端房 900 单位。关键战斗强化保持独立缓冲，补上 XKH2O 搬运强化；工厂商品留给运输空档。
- shard2 每次正式库存快照至多做一笔本地强化剂调拨：LH/LH2O/GH2O/GH 只调超过供货房目标的终端现货，LH 优先给启用强化修墙的房间。有已到跨片货物实际分发的同一 tick 不做额外调拨。计算跨片缺口仍先扣全片库存和已确认回执。
- 保留最近的虫洞路线、同一时间至多两只且搬不同资源、单爬生命周期累计、源房保护库存；不撤换已发出的爬，也不增加车位。

## v0.78.464 — 外矿禁贴身远程防守先撤离

- shard2/E52S29 回放 78493649–78493667：禁贴身的远程防守爬被追到一格后沿西边界反复风筝，失血后常规撤退反而走入内侧，最终阵亡。真正被贴身时现在立即停止交火，能一步回到相邻主房就走最近安全的可走出口，否则沿原有撤退逻辑；不向未知邻房抢出口。
- 连续检验有效出口、无可走出口和禁止贴身分支；不改变允许贴身、双人阵型、普通矿工搬运、或 raL6 双旗任务。

## v0.78.463 — 安全模式结束后一次性放置 raL6 双旗

- shard2 接收显式启用的一次性任务 `Memory.raL6FlagOnce`（最早执行的本 shard tick）。只有实际可见且仍拥有 W31N51、控制器已无安全模式，才在同一 tick 请求放置 W30N52 的 (3,12) 和 (3,11) 两旗；看到两旗都在正确格子后才完成。
- 同名旗位置冲突不移动、不删除；临时失败限次重试缺的旗。完成后保留简短回执，不自动补插。未启用任务的玩家无自动插旗行为，不影响旧 raL 与四人队状态。

## v0.78.462 — raL6 双旗跨 shard 驻守

- 在 shard2/W30N52 同时插 raL6_W31N55_crossShard&s3W30N50-s2W30N50_keeper_1 于 (3,12)、同前缀的 _keeper_2 于 (3,11)。两旗有效且实际看到 W31N51 安全模式结束，shard3/W31N55 才派 4 TOUGH／27 RA／10 MOVE／9 HEAL 全 T3 的远程驻守。代码不自动插旗，也不启用 2R2H。
- 两只在 W30N51 邻位会合，从相邻两条出房格一起进驻，较快者等待掉队同伴。两只都站好后对射程重合的单个 Hydralisk 同步开火，不单独接战、不出房追击。
- 旗删除、安全模式重开、目标失去拥有权或授权超时均不再发兵；跨洞再次核对目标 shard/房间与全套强化。接班保留本分片出兵占位与过洞交接，防止重复孵化。不改变旧 raL1–raL5。

## v0.78.461 — W31N51 安全区、前哨和 2R2H 分阶段驻守

- [回放](https://screeps.com/a/#!/history/shard2/W31N51?t=78481626)核对：五至六只东侧 hydralisk 持续集火 (45,28)；空塔下复查到的 594 次治疗均为自奶。W31N51 的民用单步和缓存路线都受核心区边界约束，修墙只选朝核心的区内站位；保留四工上限和分墙。
- 两端驻守支持带同一目标 tick 的待启用标记。安全模式未结束不恢复；目标房确认结束后通知出兵端。东侧 W30N51 与北侧 W31N52 前哨监视可见的敌方孵化或集结，不凭不可见情况预测。
- 孵化预警可备 2R2H，但过虫洞另需实际武装威胁或已集结警报；确认四员齐全、T3 强化、落地安全，才依次跨洞。进入 W31N51 后只使用核心区防守站位，不出墙追。
- W31N51 两塔按 TOUGH 减伤验算。两塔均有至少 400 能量且能破单体自奶时，允许每 25 tick 轮换试探；实测掉血则保持同点，没掉血就停。紧急治疗和有净伤害的驻守联合火力优先。

## v0.78.460 — E52S29 撤退退深两格 + 强化 hybrid 双怪出兵

- 用户 2026-11-30：shard2/E52S29 的爬撤到相邻房后仍贴着矿区边界，
  在 E51S29 (48,24) 和后续撤退爬挤门口。`outerRetreatMove` 的房外待命点
  从「边界外 1 格」改为「相邻房内 2 格」（矿区在东时 49-2=47），
  仍在 0~2 格内的爬归位；更远的不折返。
- 为什么没派防守爬：E52S29 是 3RA 纯远程 + GO/KO/ZH/UH 1A+1RA hybrid
  的两只强化组合，`OuterInvaderPlan` 对任何 boosted 双怪直接返回 null。
  现在对「带 ATTACK 的 hybrid + 带 RA 的搭档」增加远程 kiter 方案：
  按两只的远程总伤、有效血量和 TOUGH 减伤选最小可胜体型，本次线上选出
  4 HEAL + 6 MOVE + 2 RA（1,600 能量，RCL6 容量内），`allowContact:false`。
- 回归：`edge-link` 更新两格待命；`outer-invader-plan` 覆盖该 hybrid 双怪
  不再返回 null，且仍保持纯远程/不入贴身。

## v0.78.459 — W31N51 修墙工编制回落并分散目标

- 用户 2026-11-30：W31N51 worker 太多、会互相堵路。`shard2_78492280_5`
  和 `shard2_78492795_7` 两只挤在同一面 (35,31) rampart，站位也缓存到同一格
  (36,34)，互相卡住。
- 特殊房修墙编制/workerCap 从 6 回落到 4；目标分配不再每次拿最低血墙：
  · `generatorRepairTask(room, creep)` 优先保留自己的目标，其次选未被其他
    worker 占用的 rampart，都有主时不再派修墙；
  · `repairWallClaim` 对部署前已存在的同墙任务在线纠偏：名字序靠后的改到
    空闲 rampart，没有空墙就回 storage 附近等待；
  · `safeZoneTick` 武装入侵时按 worker 名字序分配不同 rampart，多出的
    worker 留在核心区，不再一起挤同一面墙。
- 回归：`repair-wall` 覆盖目标去重/旧任务改派/无空墙等待；`w31-safe-zone`
  覆盖多 worker 分墙。

## v0.78.458 — 修复外矿防守提前退役和同波次补派

- 初见画像缺失时不再把创建 tick 当作敌人到期；同一批怪的可信新情报会同步更新行动和记录。防守爬按实际情报继续行军，区分情报缺失、敌人到期和混入其他威胁。
- 未接战且旧队已退场时，实际还活着的同一波可重新验算体型、孵化、路程和作战时间。只有成功派出新爬才计一次补派；不会因 Spawn 忙、缺能、情报不足或强敌混入而连续补兵。
- 回归覆盖 E48S29/E53S22 型时限不同步、旧版提前回收记忆、补派次数限制与安全闸；防守体型和强混合队的保守策略不变。

## v0.78.457 — 修墙工不再从墙外侧贴墙修

- 用户 2026-11-30：shard2/W31N51 的修墙 worker 仍在往外面走。`repairWall`
  虽然已经用 `moveTo(range:3)`，但范围只保证距离、不保证方向；从北侧绕到
  (45,28) rampart 的爬会停在墙外修。
- 现在 `repairWallApproachPos` 以 storage/controller 为主房参照：如果爬比
  rampart 更远离主房，就先选一个「更靠近主房、且在 repair 范围 3 内」的
  站位（每个目标缓存一次），走到主房侧再修；已经在主房侧的爬不再被动走动。
- 只作用于 rampart；道路维修（`repairWall` 的旧道路入口）不受影响。
- 回归：`repair-wall` 覆盖主房侧站位/缓存/已在内侧不走/道路不触发；
  `worker-repair-range` 覆盖墙外 worker 改用主房侧站位。
## v0.78.456 — W31N52 前哨不登记外矿，避免误触发采集

- `outerInvaderScout` 的 tripwire 模式只写 `garrisonScout` 视野报告，跳过
  `ManagerRooms.refreshRoom` 与 `StationSources.outerInvaderCount`；否则
  W31N52 会被写成 `stationSources`，外矿策略可能把它当矿区并派 keeper。
- 普通 outer scout 行为不变。

## v0.78.455 — W31N51 前哨优先：scout 未派出时暂缓 worker 占 spawn

- 修墙 worker 编制 6 后，W31N51 的 spawn 会连续排满，1-MOVE 前哨永远排不上；
  `workerManager` 在 W31N52 无视野且 `scoutSentAt` 过期时先让出 spawn，
  由 CrossShardGarrison.audit 派 scout；scout 派出后立即恢复正常 worker 补员。
- 仅 W31N51/shard2 生效，且本 tick 能量 ≥50 才让位，避免低能时把唯一 spawn 锁死。

## v0.78.454 — W31N52 前哨 scout 清除 spawnFailure 粘滞

- W31N51 的 spawn 刚孵完 worker 时可能留下本 tick 的 `spawnFailure`，
  1-MOVE 前哨 scout（50 能量）会被 `trySpawn` 静默挡掉，`scoutSentAt`
  永远不写，W31N52 一直没有视野。
- 前哨出兵前先 `room.spawnFailure=false`；只在需要补前哨时执行，不影响
  其它房/其它角色。测试沿用 garrison 全量。

## v0.78.453 — W31N52 前哨 tripwire；worker 用本地 LH，不再跨 shard 拉 T3

- 用户 2026-12-01：四人 R2H2 能打对面单独的一体机 hydralisk，且有双 tower
  集火；sf 期间先不跨 shard；W31N52 放 scouter，只有看到 hydralisk 才派队；
  worker 不需要 T3boost，用 shard2 其他房间 LH 经 terminal 传。
- `CrossShardGarrison.audit` 增加 `scoutRoom`（W31N51 默认 W31N52）：
  · W31N52 无视野时从 W31N51 派 1-MOVE `outerInvaderScout`（garrisonTripwire）；
  · scout 到房后把玩家敌编写入 `Memory.rooms.W31N52.garrisonScout`，报告
    180 tick 内且含 hydralisk（玩家 RA≥3 + HEAL≥1）才把 `tripwire` 置真；
  · `open = (W31N51 有敌 || tripwire) && safeMode<=lead`，sf 期间仍然不开闸。
- worker 特殊 boost 从 XLH2O(T3) 降为 **LH(T1)**：`boostAbleLevel(...,0)`；
  不再消耗 T3。已停用 W31N55→W31N51 的跨 shard XLH2O haul，并从
  shard2/E34S29 terminal `send(3000 LH → W31N51)`。
- 测试：garrison 增加 W31N52 tripwire（hydralisk 开闸 / clear 不开 / 过期不开）；
  全量通过。

## v0.78.452 — 驻军只在仍被攻击时开闸，避免敌人走了还派 T3

- 用户 2026-12-01：每隔一段时间检查，如果还被打再派小队。
- 原 `CrossShardGarrison.audit` 只看 safe mode 剩余 ≤ lead 就开闸；W31N51
  敌人已清空、sf 剩 20k tick 时，等 sf 快结束仍会白派一队 T3。
- 改为 `open = hostiles.length > 0 && safe <= lead`；目标房当前没有武装敌对爬
  时 origin 不派兵，下一波攻击出现后 audit 会自动重新开闸。
- 测试：garrison 第 1 节加入武装敌人，验证 lead 封顶/arm 条件；全量通过。

## v0.78.451 — W31N51 城防：tower 精确破防/换目标、safe zone、worker boost、驻军战斗

- 用户 2026-12-01：W31N51 一直在被打，增加修墙速度、worker 可 boost；
  tower 打不穿不要一直烧电，可以尝试切换目标；入侵时 carrier/worker 不离开
  rampart 安全区；每小时检查，仍被打就从 shard3 派 2R2H T3 小队；其他爬不要
  随便靠近敌人、不要被打还一直补员。
- 现场：shard2/W31N51 出现 zGeneral 的 **6 只 50 部件 XGHO2/XKHO2 hydralisk**
  （33 RA + 4 HEAL + 10 MOVE + 3 TOUGH），塔合计约 960 伤 vs 互奶 1,152，
  旧逻辑对玩家目标持续“削血”，把塔电烧空。已开 safe mode（20k tick，剩 3 次），
  并在两个 shard 写入 `Memory.crossShardGarrisons.W31N51`（W31N55 → W30N50 虫洞，
  4 人 R2H2 T3，anchor 41,35 / entry 45,18 / gate 0,18）。
- Tower：`getDamageTo` 超过 20 格按 0；只统计本 tick 有 ≥10 能量且未被占用的塔；
  有效治疗包含 2~3 格 ranged heal。任何 owner 的目标，只要本 tick 打不穿：
  · NPC：停火省电；
  · 玩家：每 10 tick 轮换目标试探（利用对方治疗切换不完美），若上次试探目标
    确实掉血则下一 tick 继续追打；塔电低于 300 不再试探。Safe Mode 期间停火。
- W31N51 `SPECIAL_DEFENSE`：修墙能量闸 5 万 → 3 万，编制 4 → 6，workerCap 6，
  允许 repair worker 走 T3/T2/T1 build boost（XLH2O/LH2O/LH 有货时）。
- Safe zone：武装敌人进房时，worker/carrier/upgrader/keeper 留在
  `{x:31..45,y:28..39}` 核心区；worker 空仓先回 storage 取能，然后修区内
  rampart；区外目标一律不追。`civilianSpawnPaused` 暂停 keeper/upgrader/
  mineral keeper 补员（worker/carrier 保留用于城防）。
- 驻军战斗：heal/rangedHeal 与 RA 同 tick 执行；目标贴身用 rangedMassAttack，
  2~3 格 rangedAttack；所有 healer 集中治疗同一位最危险伤员；塔通过
  `towerFocus` 与小队集火同一只。
- 测试：tower 新策略（空塔不破防、玩家 probe、NPC 停火）、W31N51 safe-zone、
  garrison 集中治疗/massRA、repair-wall 新编制；全量通过。

## v0.78.450 — 纯 RA Invader 一律远程 kiter；外矿形态分类纠正为 Light

- 用户 2026-12-01：宗旨是 hybrid 派近战进战，纯 RA 派远程，带很少治疗、
  体型小、能稳赢；给出外矿 Invader 完整表格。
- 官方文档 + 六张官方 body 图逐像素点数 + 线上 API 核对：
  · 外矿房都是 RCL0 中立/reserved，只会刷 **Light**（1,000 hits）；
    之前参考表把 10 部件的 Light 写成了 Heavy，已纠正。
  · Light：hybrid `2T+5M+1RA+1W+1A`、ranged `2T+5M+3RA`、
    healer `5M+5H`，各 10 部件 / 1,000 血。
  · 线上 shard2 近 9 条记录：5 只未强化 hybrid、3 只 GO+KO+ZH+UH hybrid、
    2 只 healer + 1 只 LO healer；E48S29 有一波 3 healer + hybrid 的 4 只小队。
- 新增 `oipRangedCandidate`：只要目标 `ATTACK=0` 且有 RA，就一律远程风筝，
  不再落入通用近战（带 GO 的纯 RA 原来会被误判成 melee，追不上必失败）。
  · 搜索 2..20 RA / 1..2 HEAL / MOVE≥max(5, 目标 MOVE)；
  · 把 TOUGH 的 GO/GHO2/XGHO2 减伤折进有效血量；
  · 仍要求 `HP > 2×预计承伤 + 500`，算不出就返回 null。
  · 实例：未强化 3RA → `3RA+2H+5M` 10 部件 1,200（旧 2RA/3H/5M 1,300）；
    KO+GO 3RA → `7RA+2H+8M` 17 部件 1,950（旧方案会误走近战）。
- 删除固定 `single-ranged-1-2/single-ranged-3` 与只认纯 KO 的
  `oipBoostedKoRanged`，统一由实际 profile 计算；hybrid/带 ATTACK 目标
  仍走近战，10A 起步的强化 hybrid 方案不变。
- 测试：3RA/KO/KO+GO 更新为新体型；新增「带 GO 的纯 RA 必须是 ranged、
  不得出现 ATTACK、HEAL≤2、MOVE≥5」；全量通过。
- 参考文档 `.qoder/skills/.../invader-counters.md` 重写：Light/Heavy 精确
  body、线上观察表、单只反制表、小队/hold 策略。

## v0.78.449 — 通用「强化单只 Invader」反制体型，不再逐类型漏

- 用户 2026-11-30：外矿爬各种问题，其他类型的 boost invader 会不会也有问题。
- 审计结果：`oipSingleCandidate` 只覆盖未强化体型 + 纯 KO 远程 + E42 的
  1A+1R hybrid；其他带 boost 的单只（XKHO2 远程、强化近战、2A+1R 等）都会
  `choose=null`，operation 就永远不出兵。
- 新增 `oipBoostedSingleCandidate`：不枚举 boost 类型，直接按 profile 的
  实际 attack/ranged/heal/hp + TOUGH 减伤，搜索 10..30 ATTACK、
  1..15 HEAL、1..25 MOVE 的最小可胜近战体型：
  · 至少 10 ATTACK（用户定稿：10A 打 1,000 血足够）；
  · 行军配速 MOVE ≥ ceil((A+H)/2)；
  · 生存余量要求 HP > 2×承伤 + 500；
  · >50 部件、>60 tick 或打不过 → 返回 null，保持撤退不送死。
- 现有 KO 纯远程风筝方案保留；其余单只强化目标统一走通用计算。
  E42 的 1A+1R hybrid 从 50 部件 5,360 能量缩到 **M10/A10/H1 21 部件
  1,550**（通用搜索在道路配速下可到 M6 17 部件 1,350），仍有 2,100 血、
  132 自奶，10A 300 raw dps 约 4~5 tick 打完。
- 多只强化 Invader（>1 只）仍维持“没有验证过的胜算就 hold”，不自动送兵；
  这是有意保守，不是漏判。
- 测试：outer-invader-plan 增加强化近战/XKHO2 远程/2A+1R 均有方案，
  以及过高强化目标仍返回 null；E42 小体型更新。

## v0.78.448 — boosted hybrid 防守改用 10A 小体型，plan=null 无视野也能出兵

- 用户 2026-11-30：哪里需要 50 部件？10 个 ATTACK 就够了，按最小体型确保打赢。
- 战斗估算（E42S29 目标：1,000 血、GO/KO/ZH/UH 强化、1A+1R、
  接触 60+20=80/tick、0 自奶）：
  · 10 ATTACK = 300 raw dps；GO tough 30% 减伤后约 210，4~5 tick 打完；
  · 期间最多吃 ~400 伤害；10MOVE/1HEAL 体型 2,100 血 + 12/tick 自奶，
    稳定剩余 >1,600 血。
- `single-boosted-hybrid` 体型从 M17/A22/H11（50 部件，5,360）缩到
  **M10/A10/H1（21 部件，1,550）**；低容量房付不起仍返回 null，不送死。
- dispatch：无视野但 operation 有有效 intel、plan 还是升级前缓存的 null 时，
  仍会请求 scout 刷新，但**不再 return**，而是先按内存 intel 重选方案并出兵，
  避免 E42S29 那种“plan=null + scout 循环”永远不派。
- 测试：outer-invader-plan 更新小体型/成本；outer-invader-operation 增加
  无视野 plan-null 时既派 scout 又派 defenser。

## v0.78.447 — 带强化的单只 hybrid Invader 也派防守；plan=null 缓存重算

- 用户 2026-11-30：shard2/E42S29 也没有正常发 defenser。
- 根因 1：该 Invader 是 **1A+1R hybrid，带 GO/KO/ZH/UH**；
  `OuterInvaderPlan.oipSingleCandidate` 所有未强化分支都跳过，boosted 单只
  只认纯 KO 远程，`choose` 返回 null ⇒ dispatch 一直 handled。
- 根因 2：operation 的 `choice` 已缓存 `plan:null`，dispatch 只在 signature
  变化时重选；升级出可用方案后 signature 不变，永远不会重算。
- 修复：
  · 新增 `single-boosted-hybrid` 应对：M17/A22/H11（5,360 能量），RCL7
    5,600 容量内可打 660 dps + 132 自奶；低容量房仍返回 null，不硬送。
  · dispatch 的选型条件加入 `!op.choice.plan`，旧 null choice 会被重算。
- 测试：outer-invader-plan 增加 boosted hybrid 选型/低容量拒绝；
  outer-invader-operation 增加 plan=null 缓存重算并派出 defenser。

## v0.78.446 — 防守操作不得在成员仍存活时判过期回收

- 用户 2026-11-30：`shard2_78480838_9` 为什么没到场，死了还是怎么回事。
- 历史记录 `outerInvaderHistory` 证据：`E57S29:78480796` 的 `until` 等于创建
  tick，`units:[null]`（旧 profile 未能识别 body）；防守爬 78480838 孵化，
  `ended:78480839`、`survivorsAtDecision:1` —— 孵化后仅 1 tick，operation
  被 `settleAbsent` 判成 `expired-unconfirmed`，随后 `run` 见 `op.result`
  把仍在路上的成员回收了。**不是被打死**。
- `settleAbsent`：只要 `op.names` 中还有成员活着（含孵化中），就不做
  expired/member-lost 结算；等成员真消失才由 member-lost 分支收尾。
- 测试：outer-invader-operation 增加“成员存活期间 until 已过仍不结算；
  成员真死后才标 member-lost”。

## v0.78.445 — Invader 防守操作未接敌过期后允许一次重试

- 用户 2026-11-30：shard2/E57S29 为什么不派 defenser。
- 根因：新 `OuterInvaderDefense` 的运营记录 `outerInvaderOperation` 在上一波
  防守爬未到场时被 `settleAbsent` 标成 `expired-unconfirmed`（E57S29:
  78480838 派出 `shard2_78480838_9` 后失联）。`observe` 只在 roster 出现**新
  id** 时建新 op，同一只 Invader 继续在房里时不会重启；`dispatch` 见
  `op.result` 直接 `handled`，把 legacy 兜底也压掉 ⇒ 永远不派。
- 修复：同一 roster、从未接敌、`expired-unconfirmed` 的操作允许重试**一次**
  （`attempt` 计数，最多 2 波）；没有视野且 scout 反复死时，可以用仍有效的
  内存 intel 直接重启一次，不再死等 `needsScout`。
- 仍保持“已接敌/成员损失不自动补波”的防送兵语义；只有从未接触的空白失败
  才会重试。
- 测试：outer-invader-operation 增加同 roster 重试一次、无视野 dispatch
  从内存 intel 重启并派出 outerHarvestDefenser 的用例。

## v0.78.444 — 满载外矿车撤退期仍可回主房卸货

- 用户 2026-11-30：shard2/E48S30 的 `shard2_78478268_3` 和 `shard2_78478025_2`
  满载 1,500 能量，却和撤退中的矿工一起被钉在矿区外，不能回主房卸货。
- 撤退政策只应禁止进入被 Invader 占据的外矿房；已经在矿房外、且
  `roadDir=1` 正在回主房的 carrier/roadBuilder 应放行。现在这类爬直接继续
  走缓存路回 storage，卸货后若威胁仍在再在安全房等待。
- 还在矿房内、或任务方向仍是进矿（`roadDir=-1`）的爬不受影响，继续撤退。
- 回归：`edge-link` 覆盖矿房外回程放行、矿房内不放行、进矿方向不放行；
  `outer-retreat-policy` 固定 roadBuilder 撤退闸必须带该例外。

## v0.78.443 — 外矿撤退优先沿缓存路回主房

- 用户 2026-11-30：shard2/E48S29 的采矿 keeper 在 Invader 出现后没有往
  E48S30 撤，反而往北/东穿过怪群，两只都在 (21,25) 附近被杀。
- 根因是 `outerRetreatMove` 对矿区内的爬按「离最近 hunter 最远的边界」选出口。
  E48S29 的北/西边界几何距离更远，但路径从东侧矿区横穿，正好经过
  (34,31) 的 Invader 群；缓存路明明是向南进 E48S30 的。
- 现在矿区内撤退：hunter 还在 `OUTER_KEEPER_FLEE_RANGE` 外，且缓存路前方
  `OUTER_RETREAT_ROUTE_LOOKAHEAD` 段没有敌对爬时，**先沿缓存路 +1 回主房**；
  只有 hunter 贴近或路线前方被堵时才退回「最远边界」出口。
- 已经在 (34,30) 被咬掉全部 MOVE 的那只救不回来；修复针对后续接班/其余矿工。
- 回归：`edge-link` 覆盖安全时走缓存路、路线前方有怪时不沿路线送死。

## v0.78.442 — 跨 shard 补货按单爬寿命结算

- 自动补货取消每单 2,500 总量。每趟仍最多 1,250，同一资源最多一只、全分片最多两只；目的分片仍缺货且剩余寿命够一个往返时，原爬继续装卸。
- 按每只车实际确认入库的数量累计，部分交付也发累计回执；重复、乱序和晚到的回执不能重复记账或释放新爬的名额。已有自动任务原地迁移，手动定量任务不变。
- 退役时在源 shard 的 `Memory.crossShardSupply.history` 保存最近 24 只车的到货量与结束原因。等到退役后的库存快照，再为仍然短缺的资源派下一只。

## v0.78.441 — 近战防守爬贴脸时不再自愈顶掉 attack

- 用户 2026-11-30：shard2/E51S27 的 `shard2_78478078_3`（15 ATTACK + 1 HEAL）
  打 invader 时一直 heal、不输出。根因是引擎意图优先级
  （`src/processor/intents/creeps/intents.js`）：`attack` 的冲突表含
  `heal`/`rangedHeal`，同 tick 有 heal 意图时 `attack` 不执行；只有
  `RANGED_ATTACK` 与 `heal` 可以同时生效。
- 旧版 `outerDefense` 先救 3 格内伤员/自愈、再 `attack`，所以每次挨打都只奶不砍；
  `coreBuster` 同样先自愈。现在近战贴脸那一 tick 只下 `attack`（含友军救援
  也推迟到打不到时）；打不到/后退时仍照常自愈。远程 RA 保持 heal + attack。
- 回归：`outer-defense` 覆盖近战贴脸不 heal、打不到时自愈、RA+HEAL 同 tick。

## v0.78.440 — 外矿按逐只 Invader 画像派守军

- 普通外矿按每只 NPC 的活 ATTACK/RANGED_ATTACK/HEAL/MOVE、强化和剩余寿命选型。无视野只用未过期的逐只记录；缺记录或记录过旧则每主房最多派一只 1 MOVE 侦察爬，不再按总 RA 数猜体型。Source Keeper、核心和玩家防守另走原逻辑。
- 默认按单怪、双近战、攻击加治疗、双远程及指定 T1 强化档选经过验算的体型；付不起单兵时，仅在前排输出和全队治疗有余量时派两只防守爬协战。人员、阵型或安全距离不足则撤退，不把体型盲目按容量缩小后送进房。
- 有 ATTACK 的混合怪按会贴身处理；纯 RA/HEAL 不让纯近战单独追逐。远程可一边集火一边治疗，近战贴身时不同时下 HEAL。实际见到攻击威胁清零后，自疗并照顾同房伤员再回收。
- `Memory.rooms[房名].outerInvaderIntel` 保留最新画像；`Memory.outerInvaderHistory` 最多 40 场，记录敌方组成、出兵、最低血线和结果。区分接触后清零、无战斗清零、过期未确认和撤退/减员；不会把 TTL 到期记为胜利。

## v0.78.439 — shard3 自动补货到 shard2

- 每 100 tick 汇总 shard2 自有可用 Terminal 房间的净缺口；优先补升级强化和基本矿物，不用跨 shard 爬搬散装能量。电力和工厂物料仅在分片有对应可用设施时纳入需求。
- 在已核对的直通虫洞中按两侧房间路线长度选最近的门房对；每房保留基础库存，其他房只用同 shard Terminal 向门房备货或从门房分发。
- shard3 同时最多两只跨 shard 货车，同一资源最多一只。单车按 1 CARRY : 1 MOVE，每趟最多 1,250；源房真实取货后才出发，目的 Terminal 实际入库后才记数，允许分次卸货。
- 状态可查 `Memory.crossShardSupply` 和 `Memory.crossShardHauls`；设 `Memory.crossShardSupply.enabled = false` 停止本分片自动计划。

## v0.78.438 — RA kiter 改用更小的 2RA/3HEAL/5MOVE

- 用户 2026-11-30：尽可能小体型但保证打赢。旧的 5RA/1H/6M（12 部件）
  实测失败：6 MOVE 在最前，被两只 RA 打光后失去 1 tick/格，B 的 1A 贴身，
  自奶 12 不够。
- 新体型 **2 RANGED_ATTACK + 3 HEAL + 5 MOVE = 1300 能量，10 部件**，
  body 顺序 `HEAL×3 → MOVE×5 → RA×2`：
  · 两只 RA 40 伤先打 HEAL，36 自奶把净伤压到 4/tick；
  · 先杀 3RA 约 50 tick、只消耗 2 个 HEAL，MOVE/RA 完好；
  · 之后只剩 B 的 10 伤，36 自奶净回血；DPS20 慢但稳。
- 低容量出兵房按同比例缩小；无视野画像同样选此体型。
- 回归：`outer-defense` 更新 kiter 体型/顺序/自奶断言；参考文档同步。

## v0.78.437 — 单只小 Invader 不再产 31 部件防守爬

- 用户 2026-11-30：E51S29 为 E52S29 派了 15A/15M/1H 的大防守爬，浪费能量。
- 现场 E52S29 只有 1 只未强化小 Invader（profile：ranged 1 / attack 1 /
  heal 0 / no boost）；无视野时旧 fallback 用 50 部件近战模板，再按 RCL6
  容量缩到 31 部件，确实过大。
- 现在无视野且有最后目击画像时：单只未强化、无 heal、`ranged+attack<=2`
  → **6 ATTACK + 6 MOVE + 1 HEAL**（1030 能量）；只有 invader 体型更大/
  强化/成对 RA 时才升级到对应体型。已在生成的旧大爬不追溯，下一只按新规则。
- 回归：`outer-defense` 覆盖单只小 Invader 的小体型选择。

## v0.78.436 — kiter 默认针对最近的 Invader 风筝

- 用户 2026-11-30：kiter 之前固定先打 3RA，会站在两只 Invader 的 3 格交集里
  同时挨打。现在目标选择改为：
  · **距离最近**的 Invader 优先；距离相同才按 RANGED_ATTACK/ATTACK 威胁排序；
  · 只在最近目标 3 格内攻击，最近目标未死前不分火；
  · 能打到最近目标时，选一个同时最大化与**所有** Invader 距离的相邻格后撤，
    不再只按最近一只的 flee 方向走；
  · 最近目标在 3 格外才向它靠到 3 格；
  · HEAL 仍在有 Invader 时每 tick 执行。
- 体型本轮不改（用户要求）。
- 回归：`outer-defense` 覆盖最近目标攻击与后撤。

## v0.78.435 — kiter 只要 Invader 在场就持续 heal

- 用户 2026-11-30：RA kiter 不应该等掉血才奶；只要房间还有 Invader，
  每 tick 都要 `heal(self)`，以抵消后续伤害。体型此轮按要求不改。
- `outerDefenseRangedKiter` 把 heal 放到“确认 live Invader 非空”之后，
  满血/尚未挨打也照按；Invader 清空后才 recycle。
- 回归：`outer-defense` 覆盖满血未受伤时仍按 heal。

## v0.78.434 — 纯 RA 双怪不再被 duo 早退挡住

- E53S22 两只纯 RA/RA 混合 Invader 没有 `state.duo`，`trySpawnOuterDefenser`
  在多敌分支里直接 `return trySpawnOuterInvaderDuo(...)`（返回 null），导致
  kiter 永远派不出来。现在：
  · 有 duo → 仍走专项 duo；
  · count=2 且是未强化 RA 组合（有视野或最后目击画像）→ 继续走 rangedKiter；
  · 3 只及以上仍只等专项判定，不落回普通无限补员。
- 这是 E53S21 spawn 空闲、能量满却一直不出兵的直接原因。
- 回归：`outer-defense`/`outer-retreat-policy` 更新断言。

## v0.78.433 — kiter 失视野画像 + defense pre-pass 清孵化失败

- E53S22 当前无视野：`trySpawnOuterDefenser` 原来只能回退近战体型。
  现在 `outerInvaderSeen` 落盘 Invader 结构画像（n/ranged/attack/heal/boosted），
  无视野时若最后目击为「两只未强化 RA」仍选 5RA+1HEAL+6MOVE kiter。
- defense pre-pass 调用前清 `room.spawnFailure`：同 tick 早先经济孵化的失败
  标记不再把最高优先的外矿防守挡掉（E53S21 现场 spawn 空闲、能量满却不出兵）。
- 回归：`outer-defense` 增加无视野画像选 kiter。

## v0.78.432 — E53S22 特化 RA kiter（5RA+1HEAL+6MOVE）

- 用户 2026-11-30：shard2/E53S22 是两只未强化 RA Invader
  （2T5M3RA + 2T5M1RA1W1A），主房 E53S21 只有 RCL4/1300 能量、无 lab。
- 新增识别 `isUnboostedRangedPair`：两只 Invader、都带活体 RA、无 HEAL、
  无 boost、无 tower/lair/core → 不再生成 22RA 大 squad 或近战回落，
  改为 5 RANGED_ATTACK + 1 HEAL + 6 MOVE（正好 1300 能量）。
- 新行为 `outerDefenseRangedKiter`：
  · 每 tick `heal(self)`（HEAL 持续进行）；
  · 优先打 RANGED_ATTACK 最高的目标（3RA 那只）；
  · 任何敌人进入 2 格内 → 用 PathFinder flee 撤到 3 格外；
  · 目标在 3 格外 → 靠到 3 格，不贴脸；
  · 清完 Invader 后回主房 recycle。
- 低容量出兵房按相同比例缩小 RA/MOVE；仍不够则回退近战。
- 回归：`outer-defense` 覆盖体型选择、优先目标、自奶与 2 格内后撤。

## v0.78.431 — 修墙 worker 移动到 3 格内即可

- 用户 2026-11-30：build/repair 有作用距离（3 格），worker 不需要贴到目标格。
  W31N51 (45,31) 修 (45,28) 的 rampart 就是 range=3。
- `station_defense.repairWall` 的 `moveTo` 原来没有 range（默认走到目标格），
  现改为 `{range:3, reusePath:20}`；已在 3 格内时 `repair` 返回 OK，不会再移动。
- `buildConst` / `repairFreshRampart` 本来就有 range:3，测试里加负对照防回退。
- 回归：新增 `worker-repair-range.test.cjs`。

## v0.78.430 — 卸强化前先升级完手中能量

- 用户 2026-11-30：回 lab 卸强化前，先把 upgrader 手里能量 upgrade 掉（很快），
  不再直接 drop 浪费。
- 到阈值且 `needUnboost` 时：若 store 有能量，优先 `upgradeController`（不在 3 格
  内则先走过去），本 tick 不安排 unboost、不置 `unboostCheck`；能量清空后下一
  tick 再走 `路程×1.5` 的卸强化流程。
- 升级被控制器阻止等异常时仍 `drop` 兜底；卸完强化后继续按 v0.78.429 自杀。
- 回归：`upgrader-unboost-retask` 增加「有能量先升级、不安排 unboost」用例。

## v0.78.429 — upgrader 卸强化：路程×1.5、完成后自杀

- 用户 2026-11-30 定稿：回程阈值按到 unboost 容器的**路程×1.5**（ceil，
  最低 1 tick），不再用 2×格数+30；没有卸强化容器时才退回旧口径。
- 卸强化前先 `drop(RESOURCE_ENERGY)` 清空能量；`UnboostCreepBodyPart` 在
  `needUnboost===0` 且容器仍在时直接 `suicide()`，不再回控制器继续升级。
  没有容器/lab（根本没卸成功）时保留升级任务，避免卸不了还自尽。
- 回归：`upgrader-unboost-retask` 覆盖「卸干净自杀」「无容器不自杀」与
  路程×1.5 的源码断言。

## v0.78.428 — upgrader 卸强化按 lab 距离，不再过早

- 用户 2026-11-30 发现 `shard2_78473526_4` 还剩近 300 tick 就回 lab 卸强化。
  现场 E41S29：`stationUpgrade.pathTime=198`，旧门槛 `1.5×pathTime=297`；
  但 unboost 容器在 (8,8)、升级位在 (40,10) 附近，实际单程约 32 格/45 tick，
  297 明显过早，白丢约 250 tick 的强化输出。
- 改为按**当前位置到 unboost 容器的距离**：`max(50, range×2 + 30)`；
  只有房间里没有卸强化容器时才退回旧口径（那时也不会真的派卸强化任务）。
- E41S29 的新门槛约 94 tick，留出单程+路况余量后才会去卸强化。
- 回归：`upgrader-unboost-retask` 增加距离门槛的源码断言与旧公式负对照。

## v0.78.427 — 修复升级爬和外矿修路车的任务链循环

- 升级爬在发起卸强化前记录本次处理，卸强化结束时同步实际强化部件数。即使卸强化容器不可用，也不会同 tick 返回升级后立刻重新发起。
- 外矿修路车不会把无视野当作到站：先沿缓存路径去记录的端点；端点确实消失时退出子任务。取货或卸货后等下一 tick 的能量更新再执行后续任务。
- 保留任务链深度保护和历史记录。补回归覆盖卸强化、端点失去视野和取货后不立即掉头。

## v0.78.426 — 同步线上本房搬运运力判定

- 外矿启用仍需本房矿工就绪；本房 carrier 改为按合计有效 CARRY 部件数判断，允许多只小体型 carrier 合计抵一只满配。补回归验证合计运力与损毁部件。

## v0.78.425 — 解除 alloy 市场出价上限 10，恢复正常市场价购买

- 用户 2026-11-30：Alloy 的 market 限制解除，正常购买，不要卡在单价 10。
- `DEFAULT_COMMODITY_BUY_CAP` 清空（原 `{ alloy: 10 }`）；T0/T1 扫货的
  `commodityBuyDecision` 不再把 alloy 建单价夹到 10，直接按
  max(竞争买价×1.02, 历史均价×0.9) 出价。
- 显式 `Memory.marketSettings.commodityBuyCap` 仍然生效，需要限价时可随时设置。
- 线上已有的 alloy 买单（50,000 @ 10，E41S23）已手动重挂到当前目标价；
  代码后续保持“不追价”策略，不会反复付费重挂。
- 测试：market-reprice 更新为“默认无上限”，并保留显式 cap 覆盖用例。

## v0.78.424 — 工地建造优先级：terminal = extension 最高，lab 垫底

- 用户 2026-11-30：worker 修 constructionSite 有没有顺序？要求 lab 最低，
  terminal 和 extension 同级；E47S29 一直在修 lab 太浪费时间。
- 原行为：RCL<4 有类型优先级；**RCL≥4 只按“离我最近”**，所以最近的 lab
  会把 worker 长期拽走。现在 RCL≥4 也按类型优先、同类型再按距离：
  · terminal / extension → 0（同级最高）
  · container / spawn / tower / extractor / 其它建筑 → 1
  · road → 2
  · **lab → 3（最低）**
- RCL<4 的容器/spawn → 塔 → extension 旧顺序保留。
- 测试：lowlevel-economy-priority 增加 lab 垫底、terminal/extension 同级、
  逐级建完后的目标切换；原“RCL4+ 最近优先”断言同步更新。

## v0.78.423 — worker 总编制按 storage 能量阶梯封顶

- 用户 2026-11-30：worker 有点多了，给 worker 加限制；storage < 2 万最多
  1 只，哪怕 constructionSite 很多；可以按阶梯 5 万 2 只以此类推。
- `StrategyHighLevel.workerStorageCap`：
  · storage < 5 万（含 <2 万硬线）→ 1 只
  · 5 万 → 2 只；10 万 → 3 只；15 万 → 4 只；20 万+ → 5 只
  · 没有 storage 的早期房不设闸，保留 bootstrap 行为。
- 闸门凌驾于 constructionSite 数量之上：`workerManager` 的 workerLimit 与
  `spawnWorker`/`spawnHighLevelWorker` 两个孵化入口都取 `min(原编制, 阶梯上限)`，
  工地再多也不会突破。
- 只限制新派 worker，不强制回收现有超编 worker（让它们自然老死）。
- 测试：spawn-body-budget 增加各阶梯边界与「<2 万 + 20 工地最多 1 只」用例。

## v0.78.422 — shard2/W31N51 特殊防守：RCL6 rampart 29M、放宽能量闸、4 修墙工

- 用户 2026-11-30：shard2/W31N51 被攻击过，特殊处理，多修墙；
  RCL6 的 rampart 上限设为 29M。
- `SPECIAL_DEFENSE.shard2.W31N51`：
  · `wallHitsTarget`：RCL6 起目标至少 **29,000,000**（现场 rampart hitsMax=30M）；
    RCL7 不回落，RCL8 仍取更高的 150M。
  · 修墙生产能量闸从 10 万放宽到 **5 万**（现场 storage 8.6 万，原闸一只都不派）。
  · 缺口大（低于目标 60%）时修墙编制 **4 只**（默认最多 2）。
  · 不新增墙体布局：引擎不允许在已有建筑格上放 rampart 工地
    （实测 W31N51 spawn 格 ERR_INVALID_TARGET），所以“多修墙”按提高修墙投入处理。
- 仅作用于 shard2/W31N51；其它房、shard3 同名房不受影响。
- 测试：repair-wall 增加目标/能量闸/编制/RCL6 结构 rampart/shard 隔离用例。

## v0.78.420 — task chain too deep 根治：断环 + 连续超深清链

- v0.78.419 只做了日志节流和现场记录；实测部署后各 shard 已没有新的超深
  递归（刷屏来自之前卡死的链），但没有根因样本，不能只靠节流。
- `execLastTask` 深度超限时**立即弹掉栈顶任务**，在一 tick 内打断 A↔B 这类
  互相递归；同一只爬连续 3 tick 仍然超深，说明链每次都会重新长出来，
  直接清空该爬的任务链，交给 station/strategy 下个 pass 重新派活。
- 保留 `Memory._taskChainDeep` 现场记录与每 100 tick 一条的日志节流，后续
  再出现可以定位具体 role/chain。
- 测试：controller-traffic-clearance 增加首次弹栈、连续三次清链的用例。

## v0.78.419 — task chain too deep：先止住刷屏并记录现场

- 用户 2026-11-30：日志全是 `task chain too deep`。该分支原来每只爬每次
  溢出都打一行，一个卡死的递归循环即可刷满控制台。
- 现在每 100 tick 全局最多打一条；同时把 role/chain/name/room 写进
  `Memory._taskChainDeep`（每 tick 最多记 50 条，样本上限 20 种），用于定位
  是哪条任务链在互相递归。定位后再做根因修复。

## v0.78.418 — keeper 建 source container 前先拆掉同格的旧 road 工地

- v0.78.417 把 source 邻格从 road 路径裁掉并记为 containerPos，但一格只能有
  一个工地：旧缓存时代已经铺下的 road 工地还压在那格，keeper 到岗后
  `createConstructionSite(container)` 一直失败。
- `ensureOuterKeeperContainerSite` 在立 container 工地前先 remove 同格 road
  工地；配合 `ensureOuterRoadContainerSite`（维护 pass 也会拆）保证 container
  能马上落地。E48S29 (3,44)/(45,40) 即刻生效。
- 测试沿用 outer-road-keeper-tile 的裁切/预留格用例（全量通过）。

## v0.78.417 — 外矿 road 不铺 source 邻格：终点退到 2 格外，邻格直接放 container

- 用户 2026-11-30：shard2/E48S29 的 (3,44) 与 (45,40) 不该铺 road，应该直接放
  container；外矿 road 蓝图应修到离 source 两格处，container 在 road 终点与
  source 之间；若路线经过 source 邻格，要弯一下留出 container 位且该格无 road。
- `trimOuterRoadSourceApproach`：路线靠近 source 的连续邻格（≤1 格）从 road
  路径裁掉，road 终点必须离 source ≥2 且贴着被裁掉的邻格；该邻格记为
  `data.containerPos`（没有已登记容器时）。切线型旧路不强行改道。
- 新路径与缓存路径都会裁：旧缓存下次维护自动重存，`saveOuterRoadPath` 同时
  清掉工地 build/cleanup 的节流，立刻重铺/清理。
- `outerRoadContainerTile` 把 `containerPos` 也当容器格：`placeOuterRoadSites`
  永不在这格铺 road；`ensureOuterRoadContainerSite` 在有视野时直接立 container
  工地，并拆掉占格的 road 工地。keeper 建容器时也优先用 `containerPos`。
- `outerRoadSourceContainerTileSet` 把预留 container 格并入工作格，路线穿格时
  照常触发局部绕行/保护。
- 测试：outer-road-keeper-tile 增加 E48S29 (3,44)/(45,40) 裁切、切线旧路不动、
  预留 container 格禁铺 road 的回归用例。

## v0.78.416 — 回收孵化提前量 900 → 650 tick

- 用户 2026-11-30：生产时间太早，预估偏多。实测 4 只 25C/25M：3 个 spawn
  两轮 300 tick + 加速/行军/过洞约 250 tick，650 已留 ~100 tick 余量；
  900 会让强化车在无主房空等太久，增加被其他玩家抢/打的风险。
- `SALVAGE_AUTO_LEAD = 650`；到点前 `execSalvage` 不占 spawn，到点后照常
  提前过洞、贴 cargo 等待。测试同步更新 launchAt 断言。

## v0.78.415 — 回收任务：crossed 跨 intel 更新保留；交付记账取最大值

- v0.78.414 的 `crossed` 标记没有列进 `salvageAuto` 同批次更新的保留字段：
  下一次 intel 重发（300 tick）会把 crossed 丢掉，随后 `execSalvage` 又会把
  已在 shard2 的成员误判为死亡并重复孵化。现在 units/crossed 一起保留。
- 交付记账改为 `max(旧值, 本次 delivered)`：晚到的空车/重复 crew 不能把其他人
  已交付的 5000 覆盖成 0。
- 测试：auto 用例断言 crossed 跨 intel 更新保留。

## v0.78.414 — 回收自动化修复：不依赖 npcConvoy 开关；跨洞成员不重复孵化

- 线上发现 1：shard2 的 `Memory.cpuFeatures.npcConvoy` 是 opt-in 且未开启，
  v0.78.413 的 `execSalvageIntel` 用它当闸门 ⇒ 永远不建任务。回收本身不攻击、
  只走跨 shard 通道，改为只看 `crossShard`（shard2 已开）。
- 线上发现 2：成员过洞后 origin（shard3）的 `Game.creeps` 查不到名字，v0.78.413
  的补位逻辑把它当成死亡，会重复孵化（已实测多孵了一只 scout）。现在过洞成功
  时在 cfg 写 `crossed[slot]`，`execSalvage` 见到 crossed 不再补位；正在
  `spawn.spawning` 队列里的名字仍算活着。
- 测试：npc-convoy-salvage-auto 增加「npcConvoy 关闭仍投递 intel」和
  「crossed 成员不补位」两个回归用例。

## v0.78.413 — NPC 小队全自动回收：发现即建任务、贴身抢墓碑、按精确死亡 tick 开抢

- 用户 2026-11-30：把 E40S30 回收写成自动化；scouter 看虫洞房、有 observer 后
  改走 ob；自动创建任务（类似 power bank），按时间孵化和搬运；NPC 不主动攻击
  无攻击性的爬，可以提前进房。
- 实测确认（shard2 E40S30，批次 6b0c49af…）：`ageTime` 就是死亡 tick，
  在线 `ticksToLive` 与之一致（当前 78460547 + 862 = 78461409）；用 1-MOVE
  scout 贴到 cargo 隔壁 (47,20) 站 22+ tick，hits 100/100，护送队 actionLog
  全空 ⇒ 健康护送队不会主动攻击无攻击性的爬。若小队成员掉血（有人在开战），
  恢复把护送队当威胁并撤离。
- `execSalvageIntel`（shard2）：E40S30 有视野（scouter / 未来的 observer /
  过洞回收爬）就每 3 tick 扫描批次；没有视野时每 37 tick 向任意可用 observer
  申请观测。连续 scouter 覆盖：视野消失/快老死（TTL≤60）就补 1-MOVE scouter，
  observer 覆盖时不再派。发现批次后通过跨 shard 请求投递 intel（同批次
  300 tick 内不重发）。
- `salvageAuto`（shard3，注册为 `missionFunc.npcConvoySalvageAuto`）：
  自动创建/更新 `Memory.npcConvoySalvage`，不再需要人工写配置；`launchAt`
  = deathTick 倒推 900 tick（覆盖 4 个 hauler × 150 tick 孵化、加速、~200 tick
  过洞行军），提前过洞落位；旧任务未完成不覆盖，同批次更新保留已孵化单位。
- 车可以提前进 E40S30：scout 的 stageHint 一直允许提前过洞；现改为每个 cargo
  记录自己的 `deathTicks`，到自己的死亡 tick 就开抢，不等整队（其他玩家会抢）；
  墓碑晚落地给 12 tick 宽限。回收位从 3 个扩到 4 个（20k XGH2O 全拿）。
- `execSalvage`：按 `launchAt` 定时孵化；提前死亡且未交付的成员可补位
  （正在 spawn 队列里的名字不算死亡，避免重复孵化）。
- 测试：新增 npc-convoy-salvage-auto（intel/建任务/定时孵化/补位/换批次）；
  更新 npc-convoy-salvage（健康护送队可贴脸、掉血才避让、精确死亡 tick 开抢、
  4 个 cargo）与 npc-convoy-scout-watch（连续覆盖/换代）。

## v0.78.412 — scouter 监视先判空闲 spawn / 能量，避免置脏 spawnFailure

- v0.78.411 的 `execScoutWatch` 无条件调 `StationHive.trySpawn`：E41S29 的
  spawn 正忙时每 tick 都失败并置 `spawnFailure`，会连累本 tick 后续
  rescue/aid/mineral 孵化（同 0.78.406 外矿补员的教训）。
- 改为先检查「有空闲且可用的 spawn」和「可用能量 ≥ 50（1 MOVE）」，
  不满足就静默等下一 tick；命中才清 `spawnFailure` 并孵化，失败不占
  3000 tick 窗口。
- 测试：npc-convoy-scout-watch 增加 spawn 全忙 / 能量不足两个负例。

## v0.78.411 — 每 3000 tick 派 scouter 监视 E40S30 / E50S30

- 用户 2026-11-29：观察 shard2/E40S30 的 NPC 小队，用现有逻辑经 shard3 搬运
  （稍微提前落位）；另外每 3000 tick 派 scouter 监视 E40S30 与 E50S30，
  随时准备回收 NPC 小队。
- 现有 `StrategyNpcConvoy` 的 E40S30 跨 shard 回收与 E50S30 直接拦截逻辑不变；
  本轮批次已写入 shard3 `Memory.npcConvoySalvage`（小队 id 6b0c49af…，按 ageTime
  推定 deathTick，货物 `_6/_7/_8` 各 5000 XGH2O），scout + hauler 提前过洞预置。
- 新增 `execScoutWatch`：shard2 每 3000 tick 从 E41S29 → E40S30、E51S29 → E50S30
  各派一只 1-MOVE `scouter`（`goToPop` 到 (25,25) 后原地观察）；同房间已有
  scouter 或未到 3000 tick 窗口不重复派；不受 spawnFailure 粘滞标记影响。
  `main.js` 每 tick 调用（函数内部节流）。
- 测试：新增 npc-convoy-scout-watch（首次派发/窗口节流/已有不重复/分片与
  功能闸）。

## v0.78.410 — 外矿撤退停在矿区边界外一格，防止反复横跳

- 用户 2026-11-29：撤退可以自己选出口，但出去之后要停在**边界外一格**
  防止反复横跳；房间安全后回归。
- `outerRetreatMove`：相邻房内距矿区边界 0~2 格的爬统一归位到紧贴边界外
  一格（原先停在 2 格）；已经逃到 >2 格外的爬不折返。出口方向由
  `describeExits` 判定（北/南/西/东），矿区内仍按「离 hostile 最远的出口」走。
  已在边界外一格时原地待命，不再每 tick 重发移动；撤退解除后正常任务恢复回矿。
- 测试：edge-link 1b 改为「边界外一格」；outer-retreat-policy 的待命点 pin 同步。

## v0.78.409 — 外矿撤退走离 Invader 最远的出口；defenser 不再被 spawnFailure 挡住

- 用户 2026-11-29：shard2_78458381_2 在 E51S27 有 Invader 时仍沿回主房路线
  往北扎进 (6,12) 的 Invader，挨打后 flee 一步、下 tick 又沿路回到怪前，
  来回震荡出不去；E51S26 迟迟不孵 defenser。
- `outerRetreatMove`：仍在矿区房内且看得到 hostile 时，不再沿缓存路 `+1`
  （回主房方向）；改为给每条出口边算「离 hunter 的距离」，优先走最远出口，
  先到本房边界格，到了边界再跨进相邻房（`maxRooms:2`）。看不到 hostile 时
  才回退原来的缓存路撤退。
- `trySpawnOuterDefenser`：移除 `spawnRoom.spawnFailure` 早返回。它只是
  「本 tick 有过一次孵化失败」的粘滞标记（主房 keeper/carrier/upgrader 付不起
  或 spawn 正忙都会置真），会让「敌人在场但 spawn 空闲」时防守爬永远不试；
  真正判据交给 `StationHive.trySpawn`。
- 说明：E51S26 当时 spawn 正在孵一只 99 tick 的外矿 carrier（E51S25），
  spawn 一旦开始不能取消，defenser 只能等它完成；此后一旦空闲会优先补。
- 测试：edge-link 增加「矿区内有 Invader 时走最远东侧出口」；outer-retreat-policy
  增加 defenser 补员不得被 spawnFailure 挡住的 pin。

## v0.78.408 — carrier 接班保留利用率闸门

- 用户 2026-11-29 指出：接班仍要考虑利用率。v0.78.407 里独立接班分支绕过了
  `haulerSaturated`，不符合要求；现撤销独立分支，合并回常规补员路径。
- 覆盖口径：按**满配车体**孵化时间 `body.length×3`（RCL8 50 部件 = 150 tick，
  RCL6 45 部件 = 135 tick）+ 3 tick 余量；`ttl <= 该值` 的车不算覆盖，
  孵化中的车算覆盖。仍要求 `haulerSaturated`（n<=1 时自动放行）才提前补。
- 这样利用率低时不会提前派车；利用率打满时才在老车死亡前孵化替补。
- 回归：`carrier-single-replenish` 同时覆盖「利用率满 → 提前补」与
  「利用率低 → 不补」。

## v0.78.407 — 主房 carrier 接班制（body×3 + 3 tick）

- 主房 carrier 改为接班制：用满配车体计算孵化时间 `body.length×3`
  （RCL8 50 部件 = 150 tick，RCL6 45 部件 = 135 tick），余量按用户定稿
  只留 **3 tick**；`ttl <= body×3+3` 的车不再计入有效覆盖，立即安排替补，
  不等老车死亡。
- 接班分支只数「有效覆盖」（孵化中的新车算覆盖），不看 haulerSaturated；
  编制仍由 carrierTarget 封顶，避免连环刷。
- 回归：`carrier-single-replenish` 覆盖「即将老死提前补」与「两只健康不补」。

## v0.78.406 — 外矿容器选 source 与路端点之间的中间格

- 用户 2026-11-29 澄清：容器应在**相邻 road 的那一格**，road 端点距 source
  刚好两格、中间隔着的就是容器。v0.78.405 先选「容器直接在 road 上」不对。
- 选址改为：跳过 road 格本身，优先 source 邻格中「本身空、且邻格有 road 端点
  距 source ≥2」的格子；没有这种格子才退回 road 邻格/开阔格/朝主房方向。
  E33S29 对应位置是 (35,22)，road 端点 (36,22) 距 source (34,22) 两格。
- 回归：`outer-road-keeper-tile` 断言选中 (35,11)，本身不是 road，且外侧有
  距 source 两格的 road。

## v0.78.405 — 外矿容器选路侧 + 无视野按 Invader TTL 判安全

- 后续外矿 source 容器不再由 keeper 随机站位决定：`ensureOuterKeeperContainerSite`
  在 source 邻格中优先选**已有道路**的格子（container 合法与 road 同格），
  没有路时按朝主房方向 + 开阔度确定性选择。keeper 先走到该格再立容器工地，
  road/container/keeper 工位重合，不再出现 E33S29 那种容器选到背街、
  路与容器之间空两格的错位。
- 无视野安全判定改用**最后目击时的 Invader 剩余 TTL**（`outerInvaderSeen.expireAt`，
  写入时按 `Game.time + maxTtl + margin`）；有视野仍只看实时威胁，不套 TTL。
  若此后又见过其它敌对爬，才退回原来的固定 3000 tick 记忆窗口。
- 回归：`outer-road-keeper-tile` 断言容器优先选 source 邻格的道路；
  `outer-recovery-dispatch` 断言无视野下 TTL 到期前后与固定窗口兜底。

## v0.78.404 — 外矿缓存路校验起点贴容器

- 用户 2026-11-29：shard2/E33S29 的 road 终点与 container 之间空着 (35,22)。
  实测缓存路首点是 (35,21)，容器在 (35,23)：旧缓存是在容器建成前从 source
  (34,22) 算的；`ensureOuterRoadPath` 只校验终点 storage，起点失配也一直复用，
  (35,22) 永远不会铺路。
- 现在缓存路线额外校验首点必须贴着当前容器（Chebyshev ≤1）；容器不存在时
  保持旧行为。首点失配 → 丢弃缓存、从容器位置重新寻路，修路爬会补上
  (35,22) 的连接格。
- 回归：`outer-road-keeper-tile` 增加「容器远离缓存首点必须完整重算」用例。

## v0.78.403 — 只剩无攻击性 Invader 视为安全

- 用户 2026-11-29：只剩没有攻击部件的 Invader（例如只有 HEAL 的奶妈）时，
  房间按安全处理，不需要等 Invader 全部阵亡。
- 新增 `outerInvaderIsAggressive` / `outerHostileIsThreat`：有活体 ATTACK /
  RANGED_ATTACK 的 Invader 才算威胁；拿不到 body 情报时保守按威胁处理。
- 接入点：`outerInvaderSeen` 记录威胁数、撤退状态的建立/解除、`roomNeedsDefense`、
  Observer 威胁记忆、防守编制（只剩奶妈且无 lair → 0）、防守爬目标筛选、
  idle/小队回收、`trySpawnOuterDefenser` 的敌人探测。奶妈不再被追打。
- 有攻击部件的 Invader + 奶妈仍按双怪处理（总数 2 触发 duo 情报）。
- 回归：`outer-defense` 覆盖「只剩 heal-only → 解除撤退、零编制、不攻击」；
  `outer-retreat-policy` 同步到 threatCount 语义。

## v0.78.402 — 双 Invader 防守先打最近目标

- 用户 2026-11-29：两个外矿 Invader 时，defenser 先打**距离最近**的，不再固定
  先打 heal 单位。`outerInvaderDuoIntel` 的 heal 排序只保留给可行性预算
  （按最坏情况估算）；实战 `fightOuterInvaderDuo` 按 `getRangeTo` 选目标，
  距离相同时优先非 heal 目标、再按 id 稳定排序。
- 回归：`outer-defense` 覆盖「近的是 striker → 打 striker」「同距离 → 非 heal」
  「近的是 healer → 打 healer」三种情况。

## v0.78.401 — 固化外矿 defenser 的 spawn 顺序

- 用户 2026-11-29：defenser 还要排在 upgrader 与 mineral 之前。实际调用顺序
  已经是「主房 keeper/carrier → 外矿 defenser pre-pass → upgrader → 本房
  mineral」，本次不改变运行时行为，只补注释并用回归测试钉死：
  `test/spawn-priority-order.test.cjs` 断言 high/low-level 与外矿 pass 内部
  的调用位置，防止后续重构把 upgrader/mineral 提前。
- 外矿 mineral keeper 在 outer pass 内本来就排在 defense pre-pass 之后。

## v0.78.400 — 外矿 defenser 优先于外矿经济爬

- 用户 2026-11-29：外矿 defenser 提到**外矿相关爬的最高优先**，但不能超过
  主房间 keeper / carrier。
- `StrategyOuterHarvest.exec` 在拿到矿点排序后先做一轮 defense pre-pass：
  对所有 `needsDefense` 或撤退中的矿各调用一次 `trySpawnOuterDefenser`，
  然后才轮到 reserver / keeper / carrier / 矿工 / 修路。
- 主房优先级不变：本函数仍在 `StrategyHighLevel` 的 `trySpawnHarKeeper` /
  `trySpawnCarrier` 之后调用，且 `homeCoreReady` 不满足时入口直接返回；
  low-level 同样在 keeper/carrier 之后。core/tower 专队保持只在未撤退时派。
- 回归：`outer-recovery-dispatch` 增加「defenser 必须是第一个外矿事件」；
  `outer-retreat-policy` 改为断言 pre-pass 顺序。

## v0.78.399 — 外矿重算不再另铺平行路

- 用户 2026-11-29 发现 shard2/E58S25 外矿路线重算后与已修好的路并行。
  实测：该矿清 invader 后重启（`outerInvaderClearedAt=78457835`），缓存在
  `78458131` 被判失效重算；主房 E58S26 的**蓝图外旧路**在
  `outerRoadRoomCallback` 里被抬到 cost 3（高于空地 2），于是寻路宁可走旁边
  草地，修路爬沿新线铺出平行工地（E58S26 (21,1)… 与旧路 (20,1)… 平行）。
- 修复：主房旧路不再特殊惩罚，所有可走建筑（含旧路）统一 cost 1。
  旧路要衰减就让它在无流量时自然掉血，不能靠外矿路线绕开它再铺新路。
- 现有 E58S25 缓存路线仍指向新线，部署后清两个源的 `roadPathStr/tick`
  强制重算；`cleanupOuterRoadSites` 会清掉不在新路线且不在主房蓝图内的工地。
- 回归：`outer-road-keeper-tile` 增加主房蓝图外旧路 cost=1 的断言。

## v0.78.398 — 外矿清场即恢复，停产与满仓矿优先补员

- 亲眼确认 Invader 清零，或仅有 Invader 的旧撤退记录按寿命到期后，不再用更长的旧敌情把采运留在闸外。仍尊重更新的玩家敌情、Keeper 和 Invader Core。
- 防守只约束当前矿。主房 keeper、worker、carrier 先补；剩余 Spawn 先给安全且无矿工的矿，再给有满容器却无对应车的矿。保留者不抢恢复档，正常时仍有优先机会。
- 撤退沿主房路线；出矿后在同室再向内至少两格，已远离边界则不折回。战后防守爬会自疗并接近伤员，贴身后优先治疗队友，不在战斗中抢近战动作。
- 将已在游戏运行的双 Invader 单近战分支纳入仓库：适打时复用防守爬或出 10 ATTACK、1 HEAL、11 MOVE，不强化，不追补来不及接战的旧目标。

## v0.78.398 — 循环任务去重

- deliver 与 return 原先各压一条 `crossShardHaulRestock`，回程成功后任务栈会
  同时存在两条装货任务并逐圈堆积。改为 deliver 只压 `crossShardHaulReturn`，
  过洞后由 return 补 `restock + moveCrossShardByPath`，一圈只有一条装货任务。

## v0.78.397 — 运输回执按实际转移量记账

- 0.78.396 的回执沿用 `amount - store` 计算；实测 transfer 后同一 tick 读
  store 仍是旧值，回执被记成 0（E51S29 terminal 已 +1,250 但 delivered=0）。
  改为按 `min(携带量, 目标空闲容量)` 作为回执金额，避免重复超运。

## v0.78.396 — 运输爬循环使用，送完不再自杀

- 用户 2026-11-29：送完空车回 shard3 继续装货，只有 TTL 不够跑完下一趟才回收。
- 交付任务在**首次到达**时记录单程耗时 `tripTicks = max(100, 1500 - ticksToLive)`
  （用户口径）；剩余 TTL > `2×tripTicks + 100` 且任务带 path/returnRoom 时：
  交付 → `crossShardHaulReturn`（在落点房找回 origin 的虫洞）→
  `crossShardHaulRestock`（按 sourceRooms 重新装货）→ 再出发，形成闭环。
- 回执 `loop=true` 时在途记录保留（amount 归零，不再占 outstanding）；
  `loop=false`/任务完成/超时才释放名额。旧版任务缺 path/returnRoom 时按退役处理。
- 最终回收走 `crossShardHaulRetire`：本房有 spawn 就回收，否则自杀，不再
  依赖 mainRoom（它指向目标 shard，回程后不可见）。

## v0.78.395 — 每房一只，两房各 3 万 GH，多源房回落

- 用户 2026-11-29 更正：不是合计 3 万，而是 **E41S29 / E51S29 各 30,000 GH**，
  每个房间同时只保留一只运输爬（两个任务合计最多两只）。
- 单源房 GH 不够：新增 `sourceRooms` 回落列表（主房 → 备用房），按库存选房；
  E41S29 用 E41S32 → E41S23，E51S29 用 E49S31 → E55S31 → E55S39。
- `Memory.crossShardHaulMaxInFlight` 调整为 2（每房一只），任务 `maxInFlight=1`。
- 已发出的旧批次（每房 2×1,250）继续完成，之后严格每房一只、单趟 1,250。

## v0.78.394 — 运输改为全局一只，目标 3 万 GH

- 新增 `Memory.crossShardHaulMaxInFlight`：设为 1 时全账号同时只允许一只
  跨 shard 运输爬，两个目标房按配置顺序轮流补货（当前任务合计 30,000 GH，
  E41S29 / E51S29 各 15,000）。
- 两个任务改为 `maxInFlight = 1`、单趟 1,250；已发出的 4 只（各 1,250）
  继续完成，之后严格一次一只。

## v0.78.393 — 运输爬体型不超过 50 部件

- v0.78.391 的默认批次 1,500 GH 要 30 CARRY + 30 MOVE = 60 部件，超过 Screeps
  单爬 50 部件上限，`spawnCreep` 返回错误、`trySpawn` 只置 spawnFailure，现场
  表现为「钩子跑了但没有爬」。单趟上限改为 25 CARRY + 25 MOVE = 1,250 GH
  （`MAX_HAUL_CARRY`），配置里的 1,500 批次会被自动夹到 1,250。
- 测试同步到 25/25 部件与 1,250 批次。

## v0.78.392 — 运输模块加入整包清单

- `deploy/core-modules.json` 漏了新增的 `strategy_crossShardHaul`，整包部署只写了
  75 个模块，main.js 的钩子因 `global.StrategyCrossShardHaul` 不存在而空转。
  补进清单并同步 `uploadedModules = 76`。

## v0.78.391 — 跨 shard 资源运输（GH 强化补给）

- 新增 `StrategyCrossShardHaul`：按 `Memory.crossShardHauls[目标房]` 配置，从
  出发 shard 的出兵房出 carrier（1 CARRY:1 MOVE，默认 1,500/趟），任务链
  `carryRes（源 terminal/storage）→ moveCrossShardByPath（虫洞）→
  crossShardHaulDeliver（目标房 terminal）`。送达后目标 shard 发
  `crossShardHaulReceipt` 回执；出发 shard 按 courier 幂等累加 `delivered`，
  超时 2,500 tick 未回执自动清 inFlight 并重派。
- 用途：shard2/E41S29（3 只 16 WORK upgrader 全裸）、shard2/E51S29 补 GH，
  让 `StationUpgrade` 的 `boostAbleLevel(...,"upgradeController",...,1)` 能挂上
  lab 强化。货物量按目标房 upgrader 每代 480 GH/只估，先各补 3,000。
- 主循环钩子仅在 `Memory.crossShardHauls` 存在且 crossShard 开启时运行；
  每 5 tick 检查一次，排在房间经济孵化之后，只吃剩余 spawn/能量。

## v0.78.390 — Observer 没有历史观测记录时也能排队

- shard2/E45S21 首次排 E45S20 时，迁移已完成但可能没有旧记录可迁，`Memory.observerWatch` 尚不存在；直接作下标访问中断了本房当 tick 的管理。
- 把缺失的观测表当成未观测，不分配额外 Memory，已有近期记录仍跳过。回归覆盖空历史首次迁移、迁移已标完成但表缺失，以及已有新记录三种情况。

## v0.78.381 — 跨 shard 援建房不让道路卡住 RCL1 升级

- shard2/E48S19 的首个 Spawn 已建且满能，控制器仍为 RCL1、进度 0；工地只剩道路。普通低级房已有道路绕过规则，但援建分支不经过它，跨 shard 援建爬会等到所有道路清空才主动升级。
- 已有 Spawn、Hive 满、且当前工地全是道路时，选一只载能的跨 shard 援建爬升级，其他爬继续施工。首个 Spawn、容器等关键工地与 Hive 补能政策不变；RCL3 前本地仍只孵防守爬。
- 回归覆盖双援建爬只选一只升级，以及有容器工地、Hive 缺能时不抢走建设或补能。

## v0.78.389 — 补给空时空手 upgrader 让开送货口，不再把 carrier 关在门外

- shard2/E58S26（RCL4）upgrader 进度 403,566/405,000 **连续 60+ tick 一动不动**，
  升级容器 (29,38) 恒为 0，而同一时刻 2 只 carrier 身上压着 1,385 能量、两个源容器
  各满 2,000。状态脚本两档全绿（卡位闸门只在采样那一拍看见 3 只爬，且其中 1 只是
  合法撤退、1 只随后走开）。
- 根因是自锁：容器 0 ⇒ 5 只**空手** upgrader 一起往容器挤；`moveTo` 默认
  `ignoreCreeps:true`，撞上就靠 `trySwap` 让双方「互相对穿」，而引擎不允许两只爬
  同 tick 互换格子（`trySwap` 只在挡路者没有 MOVE 部件时才 `pull`）⇒ 双方都下指令、
  双方都不动。(27,37) 那只空 upgrader 正好把 carrier 堵在 (26,37) 外面，能量进不了
  容器 ⇒ 容器继续是 0。
- 新判据 `waitOffUpgradeSupply`：**补给（link+容器）里一格能量都没有 + 自己空手 +
  引擎已判 `lastPos.time >= 6`（连续 6 tick 调了 moveTo 零位移）** 时，退到控制器 3 格
  以内、不贴着补给、不是道路、没人站的格子待命，并解除 `dontPullMe`（别人要能对穿）。
  补给一有能量，下一 tick 就照常走原来的取能量路径。三条件缺一不触发 ⇒ 正常流动的
  房间（含配了 `transitTiles`/`deliveryPosition` 的 13 个 RCL8 房）行为完全不变。
- 测试：新增 `upgrader-wait-off-supply`（6 条行为断言 + 调用点源码断言；负对照分别
  去掉能量守卫 / 去掉「不贴补给」/ 去掉「已卡住」三处，各自实测变红）。

## v0.78.388 — 外矿 carrier 按路径/产出动态定编，超编自动退役

- 用户 2026-11-29：shard2/E51S27 的 carrier 太多、堵在一起；要按外矿路径长度
  和实际产出动态调配，够搬但不超编。
- 单矿点只数上限的分母从写死 `12` 改为**本房实际体型的 CARRY 部件数**
  （RCL5 的 1,800 容量房是 20~24；原来 /12 会把上限放大 2~3 倍）。
- 每次补员把 `carryNeed`（`pathTime × 2 × 产出 / 50` 算出的 CARRY 需求）与
  `carryAssigned`（在役/在途、排除退役中的车）写回矿点记忆，作为动态调配依据。
- **超编退役**：在役运力比需求多出整只纯运输车、且矿点没有整趟积压时，挑一只
  **空载、无 WORK** 的车挂 `recycleCreep` 回主房回收；只退役到「退役后仍不欠
  运力」（`partSurplus + 该车 CARRY ≤ 0`）为止，防止退了又补。载货车等卸完、
  修路车（路没修完）保留。
- 退役中的车不再计入覆盖运力 / 修路编制，避免重复退役与配额误判。
- 测试：outer-builder-balance 增加超编退役行为用例（只退役一只纯运输车、
  修路车不动）；相关 harness 补 helper 桩。

## v0.78.387 — 外矿车每 tick 查脚下捡货 + 载货 TTL 闸

- 用户 2026-11-29：外矿 carrier 每 tick 只查**脚下这一格**的掉落/尸体，
  不再扫周围几格（`findInRange` 是全房对象扫描，贵；单格 `lookFor` 便宜）；
  同时载货车寿命不够回程时**直接不装货**（比取了再卸回 source container 好，
  keeper 只有 1 CARRY，指望它捡尸体没意义）。
- `harvestEnergyOuterCarry`：移除每 tick 的 `findInRange(drops, 8)` 与每 4 tick
  的 `findInRange(tombstones, 8)`，改为每 tick `pos.lookFor(LOOK_ENERGY /
  LOOK_TOMBSTONES)`，踩到哪格捡哪格。容器卸货口的 range-1 溢出堆捡取保留
  （`outerCarryNearbyDrop`）。
- 新增载货 TTL 闸：回程时间取实测 `pathTime`（缺失退回缓存路线长度），
  付不起 `pathTime + OUTER_CARRIER_LOAD_RETURN_MARGIN(50)` 时不从容器装货、
  也不捡脚下掉落，能量留在容器里给下一只车；空车老死在路上也不带货。
- 现场：E52S29 (5,27) 路面上 845 能量的 tombstone 就是满载车半路老死留下的。
- 测试：edge-link 增加「脚下掉落/尸体必捡」「远处不再扫」「低 TTL 不装货」
  三组断言。

## v0.78.386 — upgrader 体型：RCL<4 也只孵满配，小体型仅限应急

- 用户 2026-11-29：shard2_78452404_4 这种小体型爬不要产（除非应急）。现场
  shard2/E53S21 RCL3（容量 800）hive 只剩 300 时孵出
  WORK2/CARRY1/MOVE1 的 4 部件 upgrader，升级只有 2/tick，升级容器堆到
  1,944/2,000，能量白堆着没有及时转化为升级进度。
- `StationUpgrade.trySpawnUpgrader` 的 `minBudget`：RCL<4 从固定 300 改为
  **满容量**（与 RCL>=4 的「等真体型」同口径）；300 退化体只在 emergency
  （有效在岗 0 + 控制器 <5,000 tick 降级）允许。
- RCL1/2 容量本来就 300/550，满配仍是 300/500 体；RCL3 满配 = 6 WORK / 750。
- 测试：upgrader-affordable-body 增加 RCL3「hive 300 等待 / 800 出 6 WORK /
  快降级才出 2 WORK」三组；upgrader-degraded-body 的低 RCL 用例从
  「必须出 300」改为「等满配，快降级才出 300」。

## v0.78.385 — claimCrossShard 到 RCL3 一律停派

- 用户 2026-11-29：claimCrossShard 改为 RCL3 就不派了。
- 摘旗/停派条件从「RCL3 + 本房 spawn」放宽为**目标房 RCL3**（不论 spawn 是否
  建成、不论房是不是我们的）：别人的房已养到 RCL3 也不再派 claimer 去争；
  本房 RCL3 但 spawn 未建成时同样不再补 worker（建设由 StrategyBuildCrossShard
  的恢复配置继续，`recoverBootstrapConfigs` 会重建）。
- 回收空手站桩大爬的逻辑保持不变，但只在本房 RCL3 且有 spawn 时执行
  （没有本房 spawn 无处回收）。
- 测试：claim-worker-stream 增加「RCL3 无 spawn 也摘旗」「非己方 RCL3 房不派
  claimer」两组断言。

## v0.78.384 — upgrader 默认站位避开道路，不再占主干道

- 用户 2026-11-29：shard2/E58S26 的 `shard2_78449256_2` 长期站在主干道
  (30,37)，把路堵死；预期是默认在道路以外升级，只有去 link/container
  取能量时才经过道路。
- 根因：`getUpgradePosition` 的默认评分**刻意偏好铺装格**（`paved ? 0 : 1`，
  容器/道路优先）。该房没有配置 `transitTiles`/`deliveryPosition`，所以走
  旧选点，存下的 `upgradePosition` 就是道路格，还被 `dontPullMe` 钉住。
- 现在候选排序把**道路格排到最后**（同条件下再避开容器工作格），存下的
  站位若在道路上、且存在非道路候选就重新选点并写回 memory；整片候选都是
  道路的极端布局才保留原站位，避免每 tick 重扫/抖动。补给链（取能量时
  走到 link/container、取完回站位）不变。
- 测试：upgrader-container-stance 增加三组断言（道路存点被换掉 / 全是道路
  时保留 / 新选点不挑道路）。

## v0.78.383 — 占领后补派 worker 节流：RCL3 交接即停，最多 2 只

- 用户 2026-11-29：shard3_84553755_1 等"援建爬"在挂机。排查发现它们不是
  crossShardBuilder，而是 `StrategyClaimCrossShard` 在目标房占领后每 300 tick
  补派的 `{WORK:16,CARRY:18,MOVE:16}` 50 部件 worker —— claimCrossShard 旗
  要等 RCL4 storage 才摘，RCL3 本地接管后仍持续补派。
- RCL3 + 本房 spawn 即摘 claimCrossShard 旗（与 `StrategyBuildCrossShard`
  的完成线一致）：本地经济接管，不再从出兵房补派。现场 shard2/E48S19、
  E53S21 都是 RCL3 + spawn、storage 未建，凭这条在旗子存续期堆了 6~9 只
  大爬，空手站桩或拿着跨房取货任务在半路来回。
- 摘旗同时把**空手站桩**的跨 shard 补派 worker（>=48 部件的 50 件大爬；
  本地 worker 最高 45 部件）加 `recycleCreep` 回收，部件能量还给本房 spawn；
  正在干活或身上有货的保留，让它们干完自然老死。
- 补派窗口 300 → 600 tick（与 claimer 一致）；目标房在途/在役 worker 已有
  2 只（`MAX_CLAIM_WORKERS`）就不再叠第三只。
- 测试：新增 claim-worker-stream（RCL3 摘旗不补派 / 回收挂机大爬 / 600 tick
  窗口 / 满 2 只停止四个行为断言）。

## v0.78.382 — 能量储备过少的房间暂停矿物链

- 用户 2026-11-29：能量储备过少的房间不要采集 mineral 浪费能量。
- 新增 `StationMineral.energyTooLowToMine(room)`：只看 storage 能量（terminal
  是市场储备，不给可选消耗背书，同 WORKER_ENERGY_FLOOR 口径），默认线 10000，
  可用 `Memory.marketSettings.mineralEnergyFloor` 覆盖；没有 storage 的低级房
  （还没有 extractor）判据不适用。
- 主房矿物：`trySpawnHarKeeper` 低于线不再补员；`harvestMineralKeeper` 暂停
  harvest（移动/回家逻辑不动），回血后同一只矿爬自动恢复，否则自然老死退役。
- 外矿矿物：`StationSources.trySpawnOuterMineralKeeper` 按**出兵主房**储量判断，
  整条链（容器工地 / 建造爬 / 矿爬 / 矿物搬运）都不派；在役
  `harvestMineralOuterKeeper` 同样暂停 harvest。
- 现场：shard2/W31N51 storage 能量 0（防守消耗后）仍在采 O，矿爬老死后还会
  继续补 16W 矿爬；修复后暂停到 storage 回血 ≥ 1 万。
- 测试：mining-policy 增加 0 / 9999 / 10000 / 自定义 20000 阈值的行为断言；
  outer-mineral 增加主房穷时不补员、在役矿爬暂停/恢复采集断言。


## v0.78.380 — 容器格不需要路：不再修容器底下的旧路，任其自然衰减

- 用户 2026-11-29：外矿修路总是反复修 source container 底下同一格；那一格
  取货/交接都站在容器上，不需要路，既有旧路应自然老化、后续不再 repair。
- 根因：修路爬的 25% 危急前瞻扫描只找 road，不看同格容器 → 每趟路过都把
  容器格底下的旧路修回去；同时 `outerRoadComplete` 先判 road 血量（<50% 即
  未完成）再看容器，旧路一被放任衰减就把整条路线永久判成「未完成」，系统
  持续补 WORK 修路爬，修路爬反复跑到同一个容器格上"修路"。
- 新增 `StationSources.outerRoadContainerTile(room,x,y)`：容器或容器工地格。
  修路爬当前格作业、3 格危急前瞻、`outerRoadComplete`、`nearestOuterRoadSite`
  全部跳过这类格子 —— 不修、不建、不判未完成，让旧路随容器下的自然衰减消失。
- 现场例：shard2 E52S29/E51S28 的外矿路线穿过 E51S29:(16,20) 矿点容器格，
  该格旧路被持续修到 23,100/25,000；修复后不再维修。
- 测试：critical-repair 增加容器格负对照（旧逻辑会修、新逻辑不修）；
  edge-link 完成度用例增加「容器格旧路 <50% 仍算完成」「容器工地格算完成」。

## v0.78.379 — 修路 WORK carrier 修光能量回矿点 container 补能

- 用户 2026-11-29：外矿带 WORK 的 carrier 修路把能量修光后，沿回程方向空手
  回主房 storage；应先回该矿点 container 补能再继续修。
- `harvestEnergyOuterCarryRoadBuilder` 顶部：`keepBuilding + data + energy=0
  + roadDir != -1` 时立即掉头，新建 `roadDir=-1` 任务指向该矿点
  `getOuterMineTarget(data)`（container 优先，失视野用坐标）；不再继续空手
  走回主房。
- 到达矿点容器且空手时先 `withdraw(container, energy)`，用 `refilled` 记录
  同 tick 成功（store 更新可能延迟），再按原逻辑生成回程修路任务。
- edge-link 增加行为断言：空手 builder 的新任务必须指向 container、roadDir=-1。

## v0.78.378 — 外矿容器清理选取有剩余容量的 carrier

- v0.78.377 的巡检只接受 `storeEmpty()` 的 outer carrier；实测 E52S29 容器有
  异物时，在役 carrier 刚好装了一仓能量，巡检窗口找不到空车，脏资源继续占容量。
- 改为选择在同矿点在役、`store.getFreeCapacity() > 0` 的 carrier：先取出异物，
  回主房卸货后继续原来的采矿任务；仍不会在 Invader 撤退期派经济爬。

## v0.78.377 — 外矿 container 异物低频巡检与清理

- 用户 2026-11-29：外矿容器混入 boost 化合物等异物会一直占容量，需要隔很长时间
  巡检一次并派取货爬全部取出。现场 E52S29 第二个源容器有
  `energy 606 + GO10/KO5/ZH5/UH5`。
- 新增 `StationSources.cleanDirtyOuterContainers(spawnRoom)`，由
  strategy_highLevel 在 outerHarvest 开启时调用，每个出兵房
  `OUTER_CONTAINER_CLEAN_INTERVAL = 1000 tick` 节流一次。
- 巡检范围：该出兵房 har 旗对应的外矿 source container（预期只有 energy）和
  mineral container（预期只有自身矿物）；发现异物时找一只在该矿点在役、
  空仓的 `outerHarvestEnergyCarrier`，把**所有非预期资源**逐个 `carryRes`
  取出，任务栈底配 `fillRes` 回主房 storage/terminal，卸完恢复原采矿任务。
  在撤退状态（Invader 在场）时跳过，不派经济爬。
- 主房 container 原本已有 `strategy_highLevel.cleanDirtyContainers` 每 pass
  清理；本次补齐外矿侧。
- edge-link 增加行为断言（GO/UH 被取出、energy 不取、回主房卸货、1000 tick 节流）。

## v0.78.376 — 无视野时按 Invader 自然寿命解除外矿撤退

- 用户 2026-11-29：外矿 Invader 消失判断应分两种：有视野直接看是否还有
  Invader；没视野则按**最后目击时的剩余 TTL** 推算自然死亡时间，不打它们
  也会老死，不能无限停矿。
- `outerRetreat` 状态记录 `firstSeen/lastSeen/maxTtl/expireAt`；每次有视野
  刷新最大 `ticksToLive`，无视野时 `outerRetreatState` 在 `expireAt` 后自动
  删除状态并恢复生产。旧状态没有 `expireAt` 时按 `lastSeen/tick` +
  1500 + 30 tick 余量迁移。
- 有视野且 Invader=0 仍立即解除，优先级高于 TTL 等待；单/多 Invader 的
  撤退/defenser 政策不变。
- 撤退期不再派 **scouter/retreatProbe**：有 defenser 时由它直接确认清零；
  没有 defenser（≥2 Invader）时按 TTL 自然死亡，不需要额外探头。
- edge-link 增加行为测试（TTL 未到保持、到期解除）；outer-retreat-policy
  更新“有视野直判 / 无视野 TTL 兜底 / 不派 scouter”的源码钉。

## v0.78.375 — Invader 在场时不再补 reserver/claimer

- 用户 2026-11-29 点名 `shard2_78439166_2`：外矿 E51S27 有 Invader 时仍被
  `trySpawnReservers` 派去 reserve，白跑一趟。该高优先级补员从
  `strategy_highLevel` 调用，绕过了 `strategy_outerHarvest` 的撤退 continue。
- `trySpawnReservers` 现在逐个目标先查 `pro.outerRetreatCheck(targetRoomName)`；
  有撤退状态（Invader 在场/失视野未清零）就跳过，不再生任何 reserver/claimer。
  defenser 仍走独立的 `trySpawnOuterDefenser`，不受影响。
- outer-retreat-policy 增加源码钉，防止再次绕开撤退闸门。

## v0.78.374 — claimCrossShard claimer 重发窗口 300→600 tick

- 2026-11-29 占领 E48S19/E53S21 时出现同一目标多只 claimer：`claimCrossShard`
  每 300 tick 无条件重发，而跨 shard 行军往往超过 300 tick，老 claimer 还在
  途中就会再派一只。
- 普通 claimer 的重发窗口改为 `CLAIMER_RETRY_TICKS = 600`；`withAttack`
  仍保持 1000 tick。target 未占领前 600 tick 仍允许失败重试。
- claim-flow 增加源码钉，固定 600 tick 常量与调用点。

## v0.78.373 — 驻军和平时期必须能走到自己的驻守点（潜在缺口加固）

- 承接 v0.78.372 的现场：掉队者归队后整队从 W30N51 西侧边界进房，结成 2x2 停在 (46,17)。
  **现场结论：此处原判为误判**——W31N51 的配置里 `entryAnchor={x:45,y:18}`、`entryGate={x:0,y:18}`，
  `hasEntry` 成立，`posts[0]=(46,17)` 正是西门入口驻点，四只按设计在守门，不是卡死
  （`{x:41,y:35}` 只是内层锚点）。线上因此不做任何干预。
- 排查中确认的真实缺口：`garrisonManeuver` 只给「距 `posts[0]` ≤6 格」的格子打分，把方块
  整体送到驻点靠 `transfer`，而 `transfer` 原先硬要求 `hasEntry`（有 `entryAnchor` 且 4 个
  塔覆盖入口点）。若某驻军配置没有 `entryAnchor`（`posts` 回落到内层驻点），方块从边界
  进房后既超出 6 格机动范围、又永远拿不到 `transfer` ⇒ 原地站到老死。
- 修法：`transfer` 去掉 `hasEntry` 前置，改成 `(fallBack || !armed.length || hasEntry)`。
  即**和平时期**（无敌对武装）无论有没有入口点都整队走向驻点；有敌人时行为完全不变
  （仍只在回退或入口点齐备时整体转移，否则交给 6 格内的战斗机动）。
- 回归：`test/cross-shard-garrison.test.cjs` 第 20 节（2x2 远离驻点、无敌人 ⇒ 每 tick 恰好
  一次共享方块步、只出一条 PathFinder 路径）。负对照：`transfer` 退回带 `hasEntry` ⇒ 首例实测红。
- 注：以上属加固，**当前没有线上实例触发**（W31N51 有 `entryAnchor`），不影响现有驻军行为。

## v0.78.372 — 跨 shard 驻军在落地区（目标 shard）掉队也能归队

- 线上实例（shard3 W31N55 → shard2 W31N51，wave 84542970）：过完虫洞落地后
  走 W30N50 → W30N51 这段时掉了 1 只，slot 0/1/2 在 W30N51 (12,47)+ 集结、
  slot 3 单独在 W30N50 (16,3) 集结，两边各自等「四只到齐」，**零位移约 900 tick**，
  还剩 514 tick 就老死，离目标房还有两格房。
- 根因：v0.78.369 的 `garrisonRejoinStep` 有 `Game.shard.name!==task.originShard`
  硬门（且调用点只在 `!arrived` 分支），而 `garrisonMuster` 从不跨格房 ——
  落地区这一侧根本没有任何「掉队者走一格」的恢复路径。
- 修法：同一个函数按 `arrived` 选路线与 shard（origin 用 `originRoute`/`originShard`，
  落地用 `landingRoute`/`targetShard`），调用点不再依赖 `!arrived`。
  前缀守卫不变：只有「前面已经有人在更远的房」才走，且下一房必须
  `garrisonCanAdvance` 放行；origin 段仍旧只有整队能进目标房（`next===task.roomName`
  仍拦截），落地段允许掉队者补进已被占据的目标房（防守在打时需要最后一只补位）。
- 回归：`test/cross-shard-garrison.test.cjs` 第 19 节三例（掉队者走一格 / 下一房有
  敌对武装则一格不挪 / 全员同房只本地集结）。负对照：调用点退回 `!arrived` ⇒ 首例实测红。
- 线上验证（0.78.372 部署后）：掉队者约 140 tick 内走完 W30N50→W30N51→W31N51，
  四只成 2x2 进入目标房并到位西门入口驻点 `(46,17)`，`remote.members` 四槽 inRoom=true。

## v0.78.371 — 外矿撤退在主房一侧不反向折返

- 补 v0.78.370 的边界情况：已经越过矿区相邻房、回到主房一侧（或更远）的
  外矿爬原地等待 Invader 清零，不再被撤退逻辑反向拉回矿区；只有还在矿区房
  或相邻外侧时才执行外出/靠拢边界。避免载货车从 home 侧重新冲进战区。

## v0.78.370 — 外矿撤退只退到矿区房外 1~2 格

- 用户 2026-11-28：Invader 出现时外矿爬撤离，但**离开外矿房一两格就够了**，
  不要一路跑回主房 storage —— Invader 一死马上就要回矿，跑回主房既浪费往返
  又把车堆在 storage。
- `outerRetreatMove` 新增 `outerRetreatEdgeDistance`：按 `describeExits` 找到
  与矿区房共享的边界，距边界 ≤2 格（左右/上下/角房 Chebyshev）即原地待命；
  矿区房内沿缓存路 +1 往外出；还在相邻房但超过 2 格则沿缓存路 -1 **向矿区
  边界靠拢**（无缓存路朝矿区走，每 tick 先检边界距离，不会真正再进矿）；
  已经越过相邻房回到主房一侧则原地等待，不会被撤退逻辑重新拉回战区。
  有追兵进入当前房仍先 flee。
- 回归：edge-link 新增原地待命/反向靠拢行为断言；outer-retreat-policy 增加
  源码钉，确保不得退回“回 storage”旧逻辑。

## v0.78.369 — 修复跨 shard 驻军分成两拨后永不重聚

- 实测 shard3 驻军 wave `84534470` 卡死：slot 0/2 停在 W31N56 集合点 `(41,47)`/`(42,47)`，
  slot 1/3 停在 W31N55 集合点 `(2,15)`/`(3,15)`，两分钟内零位移、`roomExit` 四只全为
  `null`、TTL 从 162 一路衰减到 136。`cfg.wave` 仍等于任务 wave ⇒ `ensure()` 认为四个人
  全员在编，既不重派也不刷新，整队就在原地老死，一个都到不了虫洞。
- 根因：`team_raL1.travel()` 的集结分支只允许 `garrisonMuster` **在同一个房间内**重排
  方阵。队伍一旦被拆到两个房（后两只没拿到 `roomExit`、或被 `available` 过滤掉错过那次
  登记），前拨等四人齐、后拨等四人齐，**没有任何代码让后拨往前走一格** —— 结构性死锁。
- 修法：新增 `garrisonRejoinStep`。仅当「本房在 `originRoute` 上有队友已经在更靠前的
  房间」且「下一房 `garrisonCanAdvance` 判为无武装敌人/非他人占领」时，落后的一拨走一格
  （复用 `garrisonTravel`，W31N55 有北门时仍按 v0.78.368 的 `staging` 通道）。前拨继续
  在集合点等，两步汇合后回到原有「四人方阵才起步」的逻辑；从未离开主房的分队（`ahead`
  为假）照旧只在本房集结，不会自己去开路线。
- 回归覆盖 `test/cross-shard-garrison.test.cjs` 第 18 节三例：2/2 拆队后后拨走向北门、
  下一房有武装敌人时原地不动、四人同房时不开路线。第一例对旧代码实测红。

## v0.78.368 — 修复 W31N55 北门内外方阵不连通

- 实测 W31N55 集合点 `(2,14)` 所在的 2×2 连通区到不了旧北门 `(41,0)` 对应的边界站位；`y=3` 防线只有一格宽的通道。改为整队走到可达的内侧 `(37,4)` 方阵，从 `(38,0)` 单列短距离过门，到 W31N56 立即重组。保留原有虫洞、后续房间路线与其他出口逻辑。
- 回归覆盖：默认会选到墙后站位的北门地形，方阵改去墙内集合，只有齐队到达集合点后才登记统一跨房。

## v0.78.367 — 修复跨 shard 驻守队缓存和强化单串用

- 同一 tick 内驻守爬转去回收时，已有的队员缓存现在会核对当前任务，不再因读取旧队员的 `taskName` 使剩余成员报错，也不会把退出者算进四人方阵。
- 每只驻守爬独立持有 T3 强化清单，解决同角色先完成强化后清空后续爬清单的问题。W31N55 实测矿物库存充足、Lab 无强化需求，但两只未强化的驻守爬任务里 `data` 已空。
- 四只主力虽已占齐名额、但尚未到岗时，也能补濒临到期的侦察爬；避免落地证明过期后，主队和侦察互相等。过洞闸门与援建敌情拦截不变。
- 回归覆盖同 tick 撤销任务、同角色和下批成员的强化清单不被上一只修改、以及满编但还在出发分片时补侦察。

## v0.78.366 — 援建派单在武装敌人面前停手（W31N51 实测）

- 故障现场 shard2/W31N51（RCL5）：zGeneral 的 4~5 只满 boost hydralisk（各 50 部件，
  30 `RANGED_ATTACK` + 6 `HEAL`，tough/boost 全带）长期停在 spawn 工地 `(37,35)` 上；
  本房 0 个 spawn、0 只爬、0 塔能量（storage 尚有 43,081），援建工地 `spawn 0/15000`
  恒不动。
- 根因：`StrategyBuildCrossShard.dispatchBuilders` **没有任何威胁判据** —— 它只看
  「本地建筑爬 + pending 数量」，于是每轮照派 3 只 3,000 能量的 50 部件 builder 过虫洞。
  实测 W31N51 内两块 tombstone `shard3_84523960_1` / `shard3_84524005_1`（各带
  446 / 447 能量），死亡时刻与 `Memory.crossShardBuilds.W31N51.pending[*].acceptedAt`
  对得上 ⇒ 派出去的是纯损耗，还占着出兵房 W31N55 的 spawn 队列（该房同时要给驻守
  队孵 R2H2）。
- 修法：`dispatchBuilders` 开头加 `armedHostiles(room)` 闸 —— 目标房当前视野里存在
  `ATTACK`/`RANGED_ATTACK` 部件的敌对爬时，记 `BLOCKED_HOSTILES`（带只数与 owner）
  并直接 return，本 tick 不发请求、不登记 pending。敌情消失后下一次派单自动恢复，
  老 pending 仍走原有超时清理，不需要人工清状态。
- 不做「看不见就不援建」：没有视野（`Game.rooms` 里没有该房）时走既有
  `WAITING_FOR_OWNERSHIP` 分支，绝不报成敌对阻塞 —— 暗房被锁死是更坏的故障。
  RCL<3 持续援建、spawn 建成复检、源端 receipt 去重等既有路径全部不变。
- 测试：`test/cross-shard-build.test.cjs` 第 18 节（无武装敌对爬不拦、武装敌对爬
  拦且状态落 `claimOperations`、敌情消失自动恢复、无视野不误判）；对旧代码该节第二节红
  （负对照实测）。
- 顺带：`.gitignore` 收掉 `deploy/core-payload.json.bak-*`（`deploy.py` 每次上传前的
  旧产物备份，机器生成），让 `check-sync.cjs` 的「工作区干净」判据不再被它误伤。

## v0.78.365 — W31N51 门口射程与虫洞后路段侦察

- `(45,18)` 是站位搜索锚点，不限定方向。按 `entryGate` 对应的本房边界格优先安排能在射程 3 内同打一只的 2×2，再权衡占路与锚点距离；继续复用塔队共同目标与撤退逻辑。
- 跨 shard 落地后，非目标过路房没有当前视野或存在武装威胁时，主队不会开走；已登记的跨房动作也会复查。四只落地后侦察前移提供视野，必要时补侦察爬。
- 回归覆盖四只远程打到入房第一格、暗房和有武装的过路房不跨、失去视野时中止继续跨房、以及侦察等齐整队后前移。

## v0.78.364 — W31N51 跨 shard R2H2 驻守与塔队集火

- 使用 `teamL2.R2H2` 的两远程、两治疗体型（TOUGH 前置），实际完成 T3 后才能随整队行军。复用 WarTeamCore 的方阵校验和同向移动、WarCache 的 2×2 寻路；只有虫洞及房口短暂拆队，过后先重组。换班以整队为单位。
- Safe Mode 留最后最多 1,000 tick 才开始部署。1 MOVE 侦察先确认整个落地房无武装威胁，通信过期、虫洞目的地改变或同 tick 已有一只过洞时不让主力进入。不假定固定落地格。
- 方阵只在塔区内整队推进或退守。按本 tick 来伤、TOUGH 和未补血量集中治疗，塔与远程爬共用目标；遇武装进攻时补塔优先。记录最近一次有视野时的敌编。

## v0.78.363 — 无 link 房的 keeper 终于能把能量倒进容器

- 故障现场 shard2/E58S26（RCL3，无 link、无 storage）：控制器 `progress` 恒 654、
  `ticksToDowngrade` 只剩 1.47 万 tick（≈9.4 小时）就掉房；两只 keeper 恒 44~50/50
  站在源容器上，容器却只有 **10 / 16** 能量；3 只 carrier 因 `carryMin=300` 永远接不到
  单子，空手停在 21,14 一线；升级容器 0，upgrader `upgradeKeeper` 空转；房内 5 只
  36 部件的 worker 全员空手。
- 根因：`harvestEnergyKeeper` 唯一的「把身上能量交出去」的分支是
  `if (notLinkFull && container)` —— 需要**存在未满的 link**。低 RCL 房没有 link，
  keeper 满仓后什么都不做，只能继续 `this.harvest(source)`，而**满载的 creep 调
  `harvest` 返回 ERR_FULL、引擎不会把溢出倒进脚下的容器**（原注释「满仓溢出自动进
  容器」是错的）。于是 keeper 卡死满仓、容器永远攒不到 300、整条链断在上游。
- 修法：新增 `else if (!link && container && freeEnergyCapacity <= 0
  && container.getFreeCapacity(ENERGY) > 0 && pos.isNearTo(container))` ⇒ 显式
  `transfer(container)`。有 link 的房间行为完全不变（link 满时 keeper 满载空转是
  既定状态，能量留在源里不会烂），容器也满时不倒（避免落地衰减）。
- 测试：`test/keeper-container-deposit.test.cjs` 6 节（无 link 满仓必倒、满容器不倒
  且停挖、未满不倒、有 link 仍优先 link、link 满不改变行为、源低于再生闸门不挖）；
  对旧代码第一节红（负对照实测）。

## v0.78.362 — 把丢失的跨 shard 驻守代码补回线上（整包重部署）

- 故障：线上 `RUNTIME_PROFILE.version` 已是 0.78.361，但 `main` 与 `team_raL1`
  两个模块的正文**逐字节等于 v0.78.358**（109b326）—— 16:03 那次整包部署用了
  一份「main/team_raL1 还是 358、main_mount 已到 361」的混合产物。后果是
  `CrossShardGarrison` 在线上根本不存在：`main.js` 没有那行 hook，
  shard2/W31N51 的 `Memory.crossShardGarrisons.W31N51` 里连 `audit` 都不再写，
  360 的「safe mode 快结束才开闸」逻辑等于没上线（safe mode 剩 6,350 tick，
  ≤ leadTicks 2500 时不会有任何一方派兵）。
- 处理：本版不改游戏逻辑，只从 HEAD 重新整包构建/部署，把 359/360/361 的内容
  还原到线上；版本 +1 是为了让读回能证明「这次上传的确实是新产物」。
- 防复发：`deploy.py` 上传前先跑 `scripts/build-core-payload.cjs` 重建产物，
  不再使用磁盘上可能过期的 `deploy/core-payload.json`。
- 验证：读回 75 模块 0 mismatch、`main` 含 `CrossShardGarrison` hook、
  `team_raL1` 含驻守段、errorCount 0。

## v0.78.361 — 高 RCL upgrader 拒绝 4 部件小体型

- 用户 2026-11-27 点名：shard2/E56S29 的 `shard2_78408005_2`（WORK2/CARRY1/MOVE1，
  300 能量）出生时房间已是 RCL5（容量 1,800），不是低 RCL 遗留。根因是
  `trySpawnUpgrader` 的 `Math.max(300, …)` 下限：keeper/carrier 把 hive 抽到 300
  的瞬间就按 300 孵化，随后 3 只 20 部件正常体出生，小体格长期占「在岗」名额。
- 高 RCL（≥4）改为**攒够再孵**：最小预算 = min(容量, max(1,000, 容量的一半))
  （RCL5 1,000 / RCL6 1,150 / RCL7 1,500），攒不到就等，不再缩成 4 部件。
  唯一例外：有效在岗 0 只且控制器 <5,000 tick 降级（emergency）才允许退化体型。
  RCL<4 无 storage 的房仍保留 300 退化档，避免低 RCL 控制器停摆。
- 测试：`upgrader-affordable-body` 改为断言 1,150 才孵、1,000 等待；
  `upgrader-degraded-body` 重写为新政策并保留旧行为作负对照（hive 464 时旧代码
  确实孵 300 体）。

## v0.78.360 — 安全期不派兵，safe mode 快结束才开闸

- 用户 2026-11-27 明确：safe mode 期间房间安全，**等 sf 结束（快结束）再派**。
- 跨 shard 驻守改为 target shard 驱动：W31N51 的 audit 每 20 tick 读
  `controller.safeMode`，只有剩余 ≤ `leadTicks`（默认 2500，覆盖孵化 150 +
  boost + 过洞/陆行）或已归零时，才通过 `setMemoryWithPath` 把 origin shard3
  的 `Memory.crossShardGarrisons.W31N51.dispatchEnabled` 置 true；安全期内
  保持 false，origin 一只也不派。条件翻转立即发，平时每 300 tick 重发一次。
- origin `ensure` 增加 `dispatchEnabled === true` 硬闸门，避免安全期空烧 T3
  RA 的 1500 tick 生命周期。此前已早发在 shard3 途中的 6 只已改任务为
  `recycleCreep` 回 W31N55 回收，安全期内不留守；sf 临近结束时按开闸后的
  编制重新补满。

## v0.78.359 — shard2/W31N51 跨 shard T3 RA 驻守

- 2026-11-27 shard2/W31N51（RCL5）被使用 Overmind 的玩家攻击，已触发 safe mode
  （剩约 1.06 万 tick，safeModeAvailable=3）。来袭编成为 **4 人 heal+RA T3 强化
  小队**；Overmind 的 pair/swarm destroy 另有 T3 melee zergling + T3 transfuser
  模板，因此防守不能沿用 `raL1` 的贴脸打法。
- 新增 `CrossShardGarrison`（挂在 team_raL1.js，无需旗标）：从 shard3/W31N55
  （RCL8、3 spawn、X*HO2 库存充足）经 `W30N50(30,8)` 虫洞向 shard2/W31N51
  派送 **6 只 50 部件 T3 RA**（TeamRaL1.raBody1/raBoost1）。任务栈为
  `boost → moveCrossShardByPath → crossShardGarrison`。
- 驻守行为：有 ATTACK 近战时向 4 格外风筝；面对 heal+RA 小队时按
  HEAL 部件优先、残血其次的固定顺序集火，并贴近到 1 格打满 T3 RA 伤害；
  无敌人时回 anchor。6 个驻守位已按 W31N51 核心区可站立格排布。
- 跨 shard 后 origin 看不到爬：用 `Memory.crossShardGarrisons[room].dispatches`
  台账按 cycle 换班（默认 1150 tick），每次只保留一个 pending mission，避免
  失联漏派或重复刷兵。目标 shard 每 20 tick 写 `audit`：safe mode 剩余/可用次数、
  敌方 HEAL/RA/ATTACK 与强化数、garrison 实际存活、tower 能量（Codex 审计入口）。
- 代码内已写 `CODEX AUDIT` 注释，明确后续修改必须同时监视 W31N51 与审计
  shard3→shard2 的出兵/boost/虫洞链。开启方式：
  `Memory.crossShardGarrisons.W31N51 = {active:true, ...}`（两个 shard 各自配置）。

## v0.78.358 — 丢 spawn 的跨 shard 房重新援建，蓝图多槽位逐个试

- shard2/W31N51（RCL5、storage 43,982、hive 1500/1500 满、2 tower、0 只爬、0 工地、**0 个 spawn**）已停摆约 137k tick：spawn 被打掉后没 spawn 生不出爬，没爬又建不了 spawn。跨 shard 援建配置在 spawn 建成、RCL≥3 时即 COMPLETE 删除，而恢复逻辑只认「RCL<3 且没 storage」，因此已完成的房再也拿不回援建队。
- `recoverBootstrapConfigs` 改为：本房**没有 spawn** 时无条件从 `room.memory.crossShardBootstrap` 恢复援建配置（不再看等级/storage），由原出兵房派援建爬补回 spawn；有 spawn 的房仍按原判据（RCL<3 且无 storage）才恢复，避免白烧 CPU 与爬。
- `StrategyClaim.ensureConstructionSites` 的 spawn 工地改为遍历蓝图里所有 spawn 槽位：[0] 被结构占住或被工地占了就试下一个。旧写法只看第一个槽位，创建失败即静默返回，房间永远建不回 spawn。
- 巡检脚本新增判据「RCL≥3 却 0 个 spawn ⇒ 必须处理」（L1/L2 援建期不算），shard2 行同时打印 spawn 总数；含 4 条自检与负对照。

## v0.78.357 — NPC 安全提前占位与外矿搬运满载速度

- 侦察确认同批 NPC 连续静止、回程虫洞正常且接近路线安全后，才对具体货位签发短时放行。搬运可提前过洞，在货运爬附近等候，绕开远程护卫 4 格、近战护卫 2 格及其它虫洞。
- 仍须确认本批 NPC 消失且指定墓碑有货才取；武装外人会触发安全退路，未武装竞争者只作障碍，不再让回收白等。卸货、卸强化、回收流程不变。
- 带 WORK 的外矿搬运优先使用 `2C2M` 尾组，50 部件或预算不允许时保留 `1C2M`；普通外矿车去掉会拖慢满载速度的旧尾组。同步按实际孵化体型计算外矿运力配额。

## v0.78.356 — RCL<3 房 spawn 空闲时自己补 worker，不再空排援建队

- shard2/E58S26（RCL2、两个源）实测 1,280 tick 只有 1 只 worker：hive 满 550、本房 spawn 全程空闲，另一个源 2,188 能量无人采。原因是低级分支的补员只走 `getClosestSpawnRoom`（level 2 < 7 ⇒ 永远返回捐赠房 E51S29 RCL6），而援建体型 2,000 对上捐赠房容量 2,100 —— 援建请求排在捐赠房自己的经济孵化之后，它每 tick 孵一只自己的爬就把余额打到 2,000 以下。
- 本房 spawn 空闲、编制 worker < 2、hive 付得起本地低级体型时，先在本房自孵（本房 spawn 的能量搬不出去）。付不起或 spawn 忙时仍走原来的援建请求；编制满 2 只后不再本孵，避免 550 容量的小房堆满 worker。
- 巡检脚本：L1/L2 的控制器倒计时闸线与代码 `DOWNGRADE_PROTECTION_TICKS`（5,000）同源，5,000 以上的施工优先期下坡只记「值得知道」；跌破 5,000 仍是必须处理。

## v0.78.355 — 非 shard3 的基础矿按本房市场条件交易

- 初建房缺能不再阻止其它已建 Terminal 的房间采购基础矿；低能量模式仍暂停商品链计划，但在非 shard3 不再批量撤销既有非能量买单。基础矿补给只用活跃己方 Terminal，按本房能量、矿物库存和历史价格做小额直接成交。
- 非 shard3 可从 Terminal 直接出售保留量以上的基础矿，卖价扣除运费再判断；保留库存和 Terminal 能量缓冲，不自动撤销基础矿卖单。没有足够库存或有自己的同类单时不交易，shard3 策略保持原样。

## v0.78.354 — 援建与矿物孵化让位，本次 NPC 回收按货位派爬

- 本房经济和防守先使用 Spawn；普通本地／跨 shard 援建统一延后，矿物补员排在援建之后。全灭救援仍优先于普通援建，认领、在途支援与在役采矿任务保持原样。
- E40S30 NPC 回收按实际一至三个货位派队；两个货位只派一只侦察、两只搬运，继续由侦察确认自然到期和墓碑安全后放行。

## v0.78.353 — 缺能房可恢复一只外矿搬运，不再互相等待

- shard2/E51S29 的 storage 没有能量，升级储备闸暂停了新 upgrader；外矿 E51S28/E52S29 三个满容器却同时被 `needUpgrader0` 禁止派车。共用同一个升级库存判据，识别这类互锁。
- 仅在 upgrader 因库存不足不能孵化、确有一车货且本房核心正常时，允许一只正常体型的外矿搬运恢复供能；不增派专职修路爬。升级已可孵化或面临降级时，保留原先的升级优先级和库存底线。

## v0.78.352 — 房间市场与账号资源订单隔离

- 房间订单清理、去重和缺能暂停只处理带 Terminal 房间的订单，保留 CPU unlock、Pixel 等账号资源的订单。
- 缺能暂停时不再重挂商品采购；有余量时在当前分片选择己方有效 Terminal，不再向其他分片不存在的 E41S23 盲挂采购单。

## v0.78.351 — 补能量买单不再跟自己的报价

- 升级和缺能房间仍自动补能量；定价仅参考有现货的外部订单及历史成交价，避免每轮把自己的买单抬高 5%。只有己方已生效的 Terminal 才能创建或调整订单；无有效价格时不创建订单。

## v0.78.350 — NPC 侦察收到跨分片确认后原地结束

- E40S30 侦察验证 NPC 过期和墓碑后，等待 shard3 确认接收，再原地结束；不再为了回收 1 MOVE 往返虫洞。已返程的同批侦察可由 shard3 的既有确认就地结束。
- 搬运仍按原逻辑交货、卸强化和回收；未收到确认的侦察不会因等待超时而误判任务完成。

## v0.78.349 — Deposit 到上限不反复建旗，低 bucket 也清理空任务

- shard3 `deposit_E41S32_E40S30_8_6` 的 `lastCooldown` 与上限同为 70，旧规则建旗用 `>`、派发用 `<`，且低 bucket 在清理前返回。
- 建旗、派兵和清理统一使用有效冷却上限（含 MIST 半档）和寿命。Observer 仍刷新已有旗，但不给到期或达到上限的矿点重新建旗。低 bucket 仅挡派兵，空任务清理独立执行；保护在孵、在途和现场的任务爬。

## v0.78.348 — E40S30 搬运归队后先卸货、再卸强化、最后回收

- E41S32 的回收队卸空后优先站卸强化容器，由空闲己方 Lab 卸掉强化；原位不可用时选另一座就绪 Lab。只有确认为无强化才派回收，不再依赖通用回收任务的寿命阈值。
- 优先由卸强化容器接住返料；铺地的 `XKH2O` 一并带回，不计入 NPC 战利品。该收尾逻辑对已经出发的同批爬生效。
- 三只搬运分开在已核对的虫洞外格子等候，避免拥挤时反复交换站位。

## v0.78.347 — E40S30 跨分片 NPC 过期回收

- 与 E50S30 战斗拦截分开：仅在显式填入 `Memory.npcConvoySalvage` 的指定 NPC 批次时启用。shard3/E41S32 派一只侦察和三只 5,000 容量的强化搬运，不攻击 NPC。
- 侦察在 shard2 验证过期 tick、现场无敌对及真实匹配墓碑后才放行。搬运队先在 shard3/E40S30 虫洞外等待，按原 NPC 名分配墓碑，取货后从回程虫洞送回 E41S32。虫洞目的地和实际强化容量有校验。

## v0.78.346 — 仅 shard3 应用 CPU 降频，其他分片按任务就绪推进

- 收紧 `isSaveCpu`、低桶 `MIN_CPU` 和 `taskDispatchThrottle` 的分片边界。shard3 保留低桶保护和派发节流；其他分片即使 Memory 留着旧的 `true`，经济、补员和拾取仍正常推进，换 Pixel 后的低 bucket 不再暂停产线。
- 将领取任务、塔的敌情侦测、PC、占领/跨分片、蓝图派单及存款/PB 的纯 CPU 间隔限定在 shard3；Lab 在非 shard3 按实验室自己的冷却开工，Factory 不再因非 shard3 的低桶停批。
- 保留实际冷却、运输配额、市场批次、去重、建造失败退避、和平塔维修和遥测周期。只在有需求时扫描可拾取货物，保留路径缓存与蓝图同 tick 防重复。

## v0.78.345 — 本房和外矿 energy keeper 按新体型提前接班

- 普通体型为 6 WORK / 3 MOVE / 1 CARRY（800 能量），低级房容量不够或全空房救急时按实际预算减配；仅 shard3 的 `isSaveCpu` 保留原有大体型。非 shard3 不再因 bucket 低而让 keeper 隔 tick 挖矿；shard3 降频也必须有足够的 WORK 保持产量。
- 提前量按替补的孵化时间、矿点的实测到岗耗时与余量计算，单 Spawn 房另留最多 30 tick 排队缓冲。本房没有搬运车、外矿出兵房储备低都不会把已到接班窗口的矿工拖到老死才派；仍遵守孵化能量、出兵优先级和外矿撤退闸门。
- 新 keeper 在途或孵化时不重复补派；外矿接班可先靠近采集位，不再只尝试踩到旧 keeper 占用的容器格。

## v0.78.344 — 房外的满载 worker 不再接 fillHive（空转的第二条链）

- 现场延续 v0.78.343：本地自孵已生效（`shard2_78385477_1` 在 E58S26 内挖矿），
  但 `shard2_78384441_1` 仍在 E52S29 (4,25) 满载 350 能量、0 任务站到 900+ tick。
- 根因：低级房给「满载且空闲」的 worker 第一条就是 `fillHive`，而
  `Creep.prototype.fillHive` 第二句是 `if (this.pos.roomName !== room.name) return this.popTask()`
  ⇒ 房外的爬每 pass 领到、下一 tick 立刻弹掉，编制里永远「空闲」却没有任何
  任务能把它带回家。v0.78.343 的编制房工地修复因此永远轮不到它。
- 修法：房外的爬跳过 `fillHive`（本房 hive 归房内的爬管），改走施工 / 升级任务
  —— 两条执行器都会 `moveTo` 目标，能把爬拉回编制房；房内行为完全不变。

## v0.78.343 — 空房先自孵；走位途中的 worker 不再拿到空工地任务

- 现场（2026-11-26 shard2 E58S26，RCL2）：认领 COMPLETE 后房内 0 只爬、
  hive 300/300、spawn 空闲、11 个工地、控制器 5,649 tick 一路往下掉；唯一的
  「编制」是 4 只从 E52S29 / E54S28 走过来的援建 worker（4~9 个房间）。
- 根因 1：`room.creeps(role)` 按 `memory.roomName` 编队 ⇒ 还在路上的爬已被算成
  在职，`workerManager` 的 `worker+carrier == 0` 自救与低级房的应急 worker 同时
  认为「已经有 4 只」，本房 spawn 顶着满能量空转。新增
  `StrategyLowLevel.trySpawnLocalBootstrap`：房内 0 只己方爬 + spawn 空闲 +
  本 tick 预算 ≥200 时自孵一只；援建爬已在相邻 1 房内则继续等；RCL4+ 与
  `Memory.crossShardBuilds` 援建房不碰（用户政策）。
- 根因 2：`StationWork.generatorBuildTask` 在 `creep.room` 里找工地，而调用方判的是
  `creep.mainRoom()` ⇒ 走位途中的 worker 拿到 `[]`（`addTask([])` 是空操作），
  实测 `shard2_78384441_1` 满载 350 能量在 E52S29 (4,25) 站了 800+ tick。
  改为「编制房有工地就用编制房的，否则退回当前房」；RCL4+ 原位房仍是最近优先。
- 工具侧：`check-status.py` 的降级倒计时闸线改成 `min(20,000, 该 RCL 满值 × 0.75)`。
  E51S26（RCL2、倒计时 10,000 = 满值）此前恒被判「必须处理」。

## v0.78.342 — 外矿带 WORK 搬运爬满载道路满速

- 现场（2026-11-26 shard2 外矿）：带 WORK 的搬运爬是
  `2 WORK + 2T CARRY + T MOVE`，满载后道路每格疲劳 = `2T + 2`（WORK 也算
  重量），而 MOVE 只能抵消 `2T` ⇒ 每格固定残留 2 点，永远 2 tick 走一格。
- 体型改为把最后一组 `[CARRY,CARRY,MOVE]` 换成 `[CARRY,MOVE,MOVE]`：
  `2T-1 CARRY + T+1 MOVE + 2 WORK`，满载疲劳 `2T+1` ≤ MOVE 抵消 `2T+2`；
  造价与部件数不变，满编 31 CARRY + 17 MOVE + 2 WORK = 50 部件 / 1550 容量。
- `outerCarrierTripCapacity` 自动跟随实际体型：RCL6 出兵房 550、RCL8 1550；
  配额测试与 edge-link 体型测试同步更新，并新增“满载含 WORK 重量”的满速断言。

## v0.78.341 — Invader 塔优先支持抢占旧任务

- 现场 E51S29（2 Invader、双塔 0）验证发现：carrier 若还有入侵前领取的
  fillHive/extension 任务，不会空闲，v0.78.340 的优先派发要等它干完才生效。
- 现在 Invader 在场时，每个已载能本地 carrier/worker 都会在任务栈顶插入塔
  fillRes（无重复塔任务），立即转去补塔；原有任务保留在栈底，补塔后继续。
- 回归：tower-invader-priority 增加“已载货爬任务栈抢占”源码钉；全量通过。

## v0.78.340 — Invader 在场时塔优先补能

- 新增 `StationTower.invaderThreat(room)`：只识别 `username == "Invader"` 的活体。
- 低级与高级房的任务派发改为：Invader 在场时，空手 carrier 先接塔 fillRes
  再取能，已载货 carrier/worker 先补塔再补 hive；塔任务清完后恢复原顺序。
- 平时（无敌）仍保持 hive > 塔 > 升级容器，不改变正常经济优先级。
- 回归：新增 tower-invader-priority，覆盖 Invader/Source Keeper/玩家负例与
  空手、载货 carrier/worker 的顺序；worker-full-employment 保持原出口链断言。

## v0.78.339 — 本房已有小 carrier 时优先补满配 carrier，worker 让位

- 配合 v0.78.338 的外矿闸门：本地已有 carrier 但都未达到满配体型时，暂停
  worker 孵化，让同一 pass 后面的 carrier 分支先拿到 spawn，避免“小 carrier
  永远补不满 → 外矿永久暂停”的死锁。
- 完全没有 carrier 的早期房仍允许 worker 启动链；carrier 补齐后 worker 恢复。
- 回归：spawn-body-budget 新增「小 carrier 存在时 worker 不得抢先孵化」用例。

## v0.78.338 — 外矿派发让位于本房核心 keeper/carrier

- 用户 2026-11-26：外矿优先级低，本房必须先有至少 1 只正常体型的 home keeper
  和 1 只正常体型的本地 carrier，之后才允许孵化外矿相关爬。
- 新增 `StrategyOuterHarvest.homeCoreReady(room)`：keeper 必须任务目标为本房且
  WORK 数达到本房容量满配；carrier 只看本地 `carrier` 角色，体型成本必须达到
  容量满配。任一项不满足，整个外矿策略暂停派发；已在场的爬继续执行原任务。
- 回归：新增 outer-home-core-priority 测试，覆盖小 keeper、小 carrier、外矿
  keeper 冒充 home keeper 等负例；outer-pass-cadence 补上闸门桩。

## v0.78.337 — 低库存暂停 upgrader；外矿 carrier 非救急不再缩体型

- 用户 2026-11-26：能量库存太低时不要孵 upgrader，除非控制器快降级。
  `spawnUpgrader` 新增 storage 安全库存线 `(RCL-3.5)×10000`（RCL6=25k），
  低于该线且降级余量 ≥5000 tick 时不孵化；在位 upgrader 照常工作。
- 现场 E51S29 发现正在孵 9 部件外矿应急 carrier（6C3M/450 能量）：外矿 carrier
  仍按 `max(当前能量,550)` 缩体型。现改为正常阶段按出兵房容量等满配，付不起就等；
  只有 worker+carrier 同时为零才保留 550 档救急体型。
- 回归：upgrader-affordable-body 新增低库存禁止/临近降级破例用例；
  core-profile、edge-link 等测试更新到新预算口径。

## v0.78.336 — 全灭房不再永久躺死：出兵房要自给自足 + 隔壁救援

- 现场（shard2 E51S29，2026-11-26 08:5x）：RCL6、单 spawn、容量 1,850，`worker / carrier /
  keeper` 全 0，`spawnFailure` 粘滞，hive 14/1850，storage 9,456 没人搬；同一 tick 它的
  spawn 刚把最后的 244 能量孵成一只**外派** worker（`memory.roomName=E58S26`）走去隔壁。
- 三条自救出口同时关死：① `workerManager` 的空 hive 闸（244 < 925）② `workerHasEnergyToSpend`
  （storage 9,456 < 10,000 地板）③ `trySpawnCarrier` 的极端自救要先造满配 carrier（300）。
- 修法：① 出兵房必须自给自足 —— `getClosestSpawnRoom` 新增 `requireSelfSustaining`，本地代孵
  传入后跳过 worker/carrier 双零的房；② 全灭房（三类全 0）绕过上面两条"省能量"闸门 ——
  它们的理由是"别抢 keeper/升级爬的能量"，全灭房里没人能来抢；③ 新增
  `trySpawnExtinctionRescue`：本房连 200 都付不起、storage/terminal ≥ 2,000 时，向自给自足
  的隔壁房要一只最小搬运爬（150，带 `carryRes` 指向本房 storage）过来填 hive，等 keeper 接管；
  ④ `trySpawn` 拒绝空体型（`spawnCreep([])` 只会 ERR_INVALID_ARGS 并把 `spawnFailure` 置真）。
- 回归：`test/extinct-room-recovery.test.cjs` 覆盖全灭判定、四种负对照（hive≥200 / 已有救兵 /
  无存量 / 无健康出兵房）、出兵房过滤（去掉过滤后测试因行为失败）与空体型不进 spawnCreep。

## v0.78.335 — 新房仅剩道路工地时，预留一只工人升 RCL2

- shard2 E51S26 的首个 Spawn 建成约 3,800 tick 后仍为 RCL1、升级进度 0；三个容器已经建成，Spawn 满能，自动补充的道路工地持续压过升级派单。
- 仅在本房 RCL1、已有 Spawn、不缺孵化能量且剩余工地全是道路时，复用保级派单，最多让一只有能量的 worker 优先升级。其他工人照常施工；首 Spawn、容器及其他关键工地优先级和跨分片援建规则不变。
- 新增道路队列触发条件和单工人分配回归。

## v0.78.334 — 签名签不住时不再永久冻结执行者

- 现场（shard2 E51S26，2026-11-26）：控制器被系统口吻签着（新生区/保护区），
  `shard2_78376045_2` 从占房起就被选为 signer，任务栈里一条 `pickupRes` 指向早已
  消失的掉落物，2900+ tick 零位移、一次 `popTask` 都没发生（同房 4 只 worker 只剩 3 只干活）。
- 根因：`creep.signController()` 在签不住的房间仍返回 OK（下一 tick 服务器把控制器
  签回系统口吻），旧 `trySignController` 只判「当前签名不是我们的」，于是每 tick
  `return true` 吃掉本 tick 执行权 ⇒ 唯一负责签名的爬被永久冻结。
- 修法：签完记 `signPendingTick`；下一 tick 若签名又不是我们的口吻 ⇒ 判定「盖不住」，
  记 `signBlockedUntil = now + 10000` 停手（到期自动重试一次，新生区结束无需人工清
  Memory）；`signController` 返回非 OK 也进同一冷却。执行者的任务不再被装饰性签名吞掉。
- 回归：新增 `test/controller-sign-stick.test.cjs` 8 组，负对照（无 pending 记账 = 旧判据）
  在同样现场仍返回 true，证明冻结来自「没有记账」。

## v0.78.333 — shard3 完全不兑换 pixel，仅其他 shard 满桶兑换

- 用户 2026-11-26 定稿：shard3 的满桶保留给 20 CPU 缓冲，任何 tick 都不调用
  `generatePixel()`；shard0/1/2 每 tick 检查，bucket=10000 立即兑换。
- 回归：pixel-exchange 测试改为断言 shard3 永不兑换、其他 shard 始终允许。

## v0.78.332 — shard2 等非 shard3 满桶后每 tick 兑换 pixel

- 旧逻辑所有 shard 都只在 `Game.time % 100 == 0` 检查 `generatePixel()`；shard2
  的 bucket 回满后最多要等 99 tick 才转换。
- 现在 shard3 保持 100 tick 检查；非 shard3（如 shard2）每 tick 检查，bucket
  一到 10000 立即兑换 pixel，不浪费满桶时间。
- 回归：新增 pixel-exchange 测试，覆盖 shard2 每 tick、shard3 每 100 tick 的节奏。

## v0.78.331 — 任务派发节流开关：shard3 省 CPU，其他 shard 每 tick 派发

- 空窗根因不是 creep 执行，而是任务派发：RCL<3 房经济 pass `%3`、高 RCL 房
  `economyInterval`（非 shard3 为 5、shard3 为 7/14）、拾取任务缓存 9 tick 才刷新。
  空闲爬完成旧任务后只能等下一次 pass 才接新任务。
- 新增 `Memory.taskDispatchThrottle`（每个 shard 各自 Memory）：
  `true` 保持旧节流；`false` 让经济 pass 与拾取缓存每 tick 运行。
  默认值仅 shard3 为 true，shard2/其他 shard 默认 false；main.init 每 tick 重读，
  控制台修改下一 tick 生效。`MIN_CPU` 低桶保命模式仍对所有 shard 生效。
- 回归：新增 task-dispatch-throttle 测试，覆盖 shard/开关组合与源码闸门；
  shard-cadence 原行为保持不变。

## v0.78.330 — 外矿遇 Invader 全员撤退；defenser 单挑且贴身不移动

- 用户 2026-11-26 定稿：任何 Invader 出现，除 defenser 外的所有外矿采运/辅助爬
  先回主房等待。恰好 1 只 Invader 时由 defenser 留场清理；≥2 只时连 defenser 也不派，
  只靠侦察探头持续确认，直到实际看到 Invader=0 才恢复生产。
- 撤退解除不再依赖失视野超时：必须由 defenser 或侦察兵在有视野时数到 0。
  defenser 在 1 只时不受撤退状态影响，≥2 只时才回主房。
- 战斗修复：近战 defenser 命中相邻 Invader 后不再额外 `move` 推向目标格；
  旧 `attackAndChase` 会在双方同时迈步时互换位置、反复对穿，打断攻击节奏。
- 回归：outer-retreat-policy 重写为「1 打 / 2+ 只侦察」；outer-defense 增加
  「相邻命中后无 move/moveTo」钉子。

## v0.78.329 — 低 RCL 体型策略：满配优先，仅 worker+carrier 双缺才救急

- 用户 2026-11-26：低 RCL 房出现 `2WORK+1CARRY+1MOVE` 采集爬，临时 hive 低能量
  不应触发生成小体型；应急爬只在能量枯竭且 worker/carrier 同时为零时生产。
- 根因：本房 keeper 无在岗个体时，`trySpawnHarKeeper` 按当 tick 剩余能量算体型；
  300 能量正好生成 1C2W1M。此外低级 worker、carrier 和高级房的 150/300/750 应急
  分支也会按临时余额缩体型。
- 修复：worker/carrier/keeper 正常补员一律按房间容量满配，付不起就等，不缩体型；
  只有 worker 与 carrier 同时为零才启用救急分支，并取当前预算内最大体型。
  删除 150/300/750 固定小体型和 750 应急 carrier。
- 回归：spawn-body-budget、keeper-affordable-body、lowlevel-bootstrap-handoff、
  lowlevel-spawn-unstick 等按新策略更新；保留旧缩体型逻辑作为负对照。

## v0.78.328 — 外矿沿路行进的爬不再被派到「自己脚下」当路点

- 现场（2026-11-25 shard2 E57S29）：一格宽的缓存路上 6 只车反向对撞（3 满载回程 +
  3 空车进矿），`(2,10)`/`(3,10)` 两只每十几 tick 互换位置，两个矿点容器**双双顶满
  2,000**，吞吐归零 100+ tick；`outerRoadStuck` 恒为 0，所以「卡 3 tick 交 BetterMove」
  「卡 25 tick 作废路线」两道脱困闸门**一次都没响**。
- 逐 tick 抓到的事实：满载车 `(2,10)` 连续 13+ tick `outerRoadMoveTarget == "…:2:10"`
  —— **它脚下的那一格**。而 `moveToOuterRoadPoint` 见到 `range == 0` 直接 `return OK`
  （那是「到达终点」的语义）⇒ 这一 tick 一次 `creep.moveTo` 都没发。
- 为什么这等于死锁：对穿 / 让路 / 绕一格**全靠 moveTo 触发**（BetterMove 的交通逻辑
  挂在 moveTo 上）。不发 moveTo 的爬等于从交通系统里消失 —— 对向那只永远配不上对，
  两边一起钉死；`lastPos` / `outerRoadStuck` 也都停在 0，任何「不动」判据都看不见。
- 产生路径：`dist == 0` 分支做 `pathIndex += roadDir` 前进一格，若这一格已在路线端点
  之外，紧随的 `Math.min(index, len-1)` 又把它**夹回端点** —— 而端点格正是自己脚下。
  「前进」被无声撤销。
- 修法（`harvestEnergyOuterCarryRoadBuilder`）：沿路行进时若算出的路点正是自己脚下
  ⇒ 沿路线再推一格；已经到端点 ⇒ 交回 `moveTo(target)` 原生寻路（与
  `moveOuterCarrierOnRoad` 的「走到路线尽头」同一条兜底）。两种情形都保证这一 tick
  一定发出一次移动。只动这一处，不改缓存路本身、不改派车配额与优先级。
- 测试 `outer-road-own-tile-waypoint`：端点被夹回自己脚下必须 `moveTo(target)` /
  负对照（拆掉这段后同一组输入**一次 moveTo 都不发**）/ 反向 `roadDir=-1` 同判据。

## v0.78.327 — 升级爬可短暂借道取能，取完回到非干线站位

- 修复 shard2 E41S29、E51S29 在升级容器有库存时，范围外的升级爬却因干线保护一直空载挂起的问题。干线仍不参与固定站位选择，但缺能时可接近有货的容器或 link；取能成功当 tick 即返回站位，不在干线上挂机或设阻挡标记。
- 优先就近可取的补给；最近的补给无可用路径时尝试另一处。无库存或没有可用升级站位时主动离开干线，不守在卸货口。保留近距离补给和固定站位；未配置干线/卸货口的房间仍使用原逻辑。
- 新增 `upgrader-transit-refill` 回归；不改蓝图、外矿路和搬运派发。

## v0.78.326 — 搬运结束当 tick 让出控制器旁的外矿干线

- 任务栈最外层执行完成后统一检查空闲搬运爬；即使最后一个任务仅弹栈、不再递归，也能当 tick 让路。有下一条任务时保留它的移动指令，受保护路段上的搬运爬保持可让位，不影响继续交货或返回矿区。
- 优先一步迈入空闲的非干线格；单格窄口仅在下一格旁明确有空位时多迈一步，否则保持可让位。不走全局寻路，不占升级站位、容器、工地或其他爬已选的停车格。不改道路缓存和交货优先级。
- `controller-traffic-clearance` 新增实际 `fillRes` 同 tick 交货让路、直接弹栈、继续后续任务、窄口两步让路、疲劳及同 tick 停车冲突回归。

## v0.78.325 — 外矿路点被 keeper 占住时跳格，不再干等到作废整条路线

- 现场（2026-11-25 shard2 E57S29）：两个矿点的**容器格就是 `path[0]`**，而 keeper 的
  岗位恰恰是容器格（站桩挖矿）。满载车回程时停在容器**旁边**（range 1），`pathIndex`
  仍是 0 ⇒ 旧代码 `dist == 1` 既不前进也不跳过，每 tick `moveTo(容器格)`：引擎
  「目标格被占」把这一步静默取消 ⇒ 返回 OK 但一格没走（与 0.78.224 的裸 move 同病）。
  实测 `outerRoadStuck` 涨到 19~24（`(24,5)→(25,4)`、`(30,20)→(31,21)`，两格都是
  keeper 站着的容器），直到 25 才靠「作废整条共享路线 + 原生 moveTo」脱身 ——
  每趟回程白烧 ~25 tick，还把同矿点所有车共用的缓存路一起删掉（跟着重算、重铺）。
- 修法：新增 `outerRoadPointOccupied(creep, point)`（路点格是否被**别的爬**占着）与
  `skipOccupiedRoadPoint(path, index, dir, creep, maxSteps)`；两处推进都改用它
  —— `moveOuterCarrierOnRoad`（普通搬运/撤退）与 `harvestEnergyOuterCarryRoadBuilder`
  的 `pathIndex` 推进（最多跳 3 格，防连环占位）。路点只是路由提示，装/卸货都是
  range 1，站在旁边就够。
- 端点仍交回 goTo：被占的路点正好是本侧最后一格时 `return false`（同 0.78.319 的端点
  处理），原生寻路能绕一格/对穿，绝不原地报成功。
- 测试 `outer-road-waypoint-occupied`：跳过被占路点并朝下一格走 / 负对照（去掉跳过块
  必须复现「往被占格 moveTo 且报成功」）/ 没人站着不跳格 / 端点被占交回 goTo /
  连跳上限 / roadBuilder 分支接线。负对照在旧代码下因行为失败。

## v0.78.324 — 有效自愈要算贴身奶妈；NPC 打不穿就停火省电

- 承 v0.78.323：`canBreak` 只看目标**自己**的 HEAL 是不够的。0.78.323 部署后实测
  E56S29 的塔改打那只 0-HEAL 的攻击手，但 25-HEAL 的奶妈贴着它奶 300/tick
  ⇒ 单塔 150 伤照样打不动，**100 tick 内塔电 730→0**（15,000 伤害全被奶回去），
  房间彻底失去防御，本房 3 只爬继续掉血（最低血量比 63%→46%→29%→16%）。
- 现在 `effectiveHeal(target)` = 目标自身 HEAL + **1 格内敌对奶妈**的 HEAL
  （HEAL 只能奶 1 格内目标）；`canBreak = 全房塔伤 > effectiveHeal`。
- 新增「停火」：一只都打不穿、且敌对全是 NPC（Invader / Source Keeper）时不开火，
  把电留着等它们走进 ≤5 格（600 伤）或奶妈离开。玩家部队**不停火** —— 削血能逼
  对方奶妈贴身、压缩机动，老逻辑保留。
- 测试 `tower-target-breakable` 增至 6 组：现场复现 / 6 塔仍先打奶妈 / 只剩打不死的
  目标退回老逻辑 / 无奶妈按威胁排序 / 奶妈贴身 ⇒ NPC 停火 / 玩家部队不停火。
  负对照在旧代码下因行为失败（打的是 healer）。

## v0.78.323 — 塔不许把整轮火力喂给打不穿的奶妈

- `StationTower.exec` 选目标前先算「全房塔伤 vs 目标自愈」：奶妈自愈 ≥ 全房单 tick
  塔伤时，**不再**把它当第一目标（原实现是无条件分支），改打威胁最大且打得死的敌人；
  一个能打死的目标都没有时退回原逻辑（补刀 head / 每 15 tick 随机扫射），行为不变。
- 现场（shard2 E56S29，RCL4、只有 1 座塔、塔在 (12,16)）：Invader A 带 25×HEAL
  （自愈 300 血/tick）站在离塔 21~30 格，单塔每 tick 只有 150 伤
  （`WarDamageCal.calTowerDamage` 对 >20 格一律按 150）⇒ A 的血在 5,000/4,850
  之间摆、永远打不死；Invader B（2×ATTACK + 3×RANGED_ATTACK、0 HEAL）同一片区域
  一滴血不掉，把本房 4 只爬打到带伤（一只 2,400→400、一只 1,000→400，三采样持续掉血）。
- 测试 `tower-target-breakable`：现场复现（单塔 150 伤 ⇒ 必须打 attacker）+ 6 塔
  3,600 伤仍先打奶妈（原意图不回退）+ 只剩打不死的目标时退回老逻辑 + 无奶妈按威胁
  排序。负对照在旧代码下因行为失败（打的是 healer）。

## v0.78.322 — 低级房空手 worker 的第三条取能出口（修复工地永久冻结）

- `StrategyLowLevel.lowThresholdWorkerPickup(room, minEnergy = 100)`：无 storage 且有
  工地的房间，给空手 worker 单独一条 **100 门槛**的源容器取能流；已在本 pass 派给
  carrier 的容器按 `memory.tasks[].id` 排除，避免两边奔同一个容器白跑。
- 根因：低级房 carry 门槛是 300（为 2000 容量容器 + 满装 carrier 定的），RCL4 的
  worker 只有 250 容量。两条流共用 300 门槛 ⇒ carrier 每个 pass 把 ≥300 的单子认领
  干净，worker 永远排不上；而空手 worker 即使拿到 `buildConst`，也会被
  `buildConst` 里的 `storeEmpty()` 当场弹掉（只允许载货 worker 施工）。
  ⇒ 能量有、工地有、worker 有，但三条路互不相通。
- 现场（shard2 E47S29，RCL4、无 storage、17 个 extension）：4 个工地 10 分钟
  0 进度（其中一个 extension 恒 0/3000、storage 工地恒 10,430/30,000），
  hive 1150/1150 顶格、塔 950/1000，3 只 worker 全程空手无任务，两个源容器在
  192~384 之间来回摆动（`generatorCarryEnergyTask(room,300)` 连采 6 次全为空）。
- 位置不变：新出口排在 `carryTasks`（大单）与 `pickTasks`（掉落）**之后**，
  hive → 塔 → 升级容器的派发顺序、spawn 优先级、修墙配对全部未动。
- 测试 `lowlevel-worker-build-pickup`：接线钉子（helper 必须在 worker 派活前算、
  必须在 carryTasks 之后）+ 行为 5 组（只派 carrier 够不到的那个容器 / 认领排除 /
  有 storage 返回空 / 无工地返回空 / 无认领时两个都可见）+ 线上门槛语义钉子。
  负对照在旧代码下因行为失败（helper 不存在 ⇒ TypeError）。

## v0.78.321 — 控制器旁外矿干线不停车

- 为有堵塞的房间预留已验证的外矿通行路段。升级爬不再固定占用这些格，释放过去保留的旧站位；没有配置的房间继续使用原来的升级逻辑。
- 无当前任务的本房搬运爬会移到相邻非通行格，保留可能剩余的货物并保持可让位；外矿搬运仅在空手无任务时同样让路。不删外矿缓存、不铺新路。

## v0.78.320 — 空手车补能任务（修复塔/升级容器派发被 fillRes 自行丢弃）

- `StrategyHighLevel` 新增 `attachPickupForEmptyFill(creep, storageCarryTasks)`：
  凡是把 `fillRes` 派给**空手** carrier，都在栈顶补一条取能任务
  （有 `generatorCarryStorageEnergyTask` 就用现成的 storage→hive 链，否则退回
  `carryEnergyAuto` 自取）。调用点两处：塔派发 ×2（hive 分支的塔保底 + 主塔循环）、
  升级容器补给 ×1。
- 根因：`Creep.prototype.fillRes` 开头就判 `this.store[resType] == 0` 然后 `popTask()`
  —— 空手车拿到不带取能的 fillRes，下一 tick **原地丢掉**，这次派发等于没发生。
  它唯一的自救是 `prototype_creep.js:723` 的重定向：空手 + 本房 mass store 里够一整车
  时改去 storage 取。**storage 干、能量全压在源容器里的房两条路都不通。**
- 现场（shard2 E56S29，RCL4、无 terminal、storage 在 0~770 之间摆、三个容器合计 3.4k）：
  运行时插桩 26 tick 内 `StationUpgrade.generatorFillEnergyTask` 被调用 9 次，
  同一窗口「空手车执行 fillRes」也正好 9 次 —— **9/9 全部被丢弃**；升级容器被抽到 368，
  塔停在 587 反复生成补能任务却拿不到能量，同房 3 只 carrier 里常有 2 只任务为空站着。
  对照：W31N51（storage 10 万）不受影响，正是因为有 storage 可重定向。
- 顺序不变：取能任务必须**后加**（addTask 是栈，后加先跑），与 hive 分支
  `addTask(fillHive)` + `addTask(carryEnergyAuto)` 同一写法；塔仍排在升级容器之前，
  10-27 的 spawn 优先级约束与 11-23 的「有限缓冲先于无限下沉」都没有改动。
- 测试 `upgrade-fill-priority` 增 4 组：升级容器空手车必须拿到取能任务且取能排在栈顶、
  塔派发同修、带载荷的车不许被塞取能（负对照）、源码钉子（两处塔派发必须走 helper）。
  负对照在旧代码下确实因行为失败（实测 `tasks.length` 1 !== 2）。

## v0.78.319 — 外矿路端点交回 goTo 兜底（修复 E33S29 外矿静默停产）

- `StationSources.moveOuterCarrierOnRoad`：车正好站在缓存路的**端点格**上时不再
  「就地成功」。原写法把 index 夹到 `[0, len-1]` 后照常 `moveToOuterRoadPoint`，
  而它的 point 就是自己脚下 ⇒ 内部 `range == 0` 直接 `return OK` ⇒ 本函数把
  「走成功」报给调用方，`if (!moveOuterCarrierOnRoad(...)) goTo(容器)` 这条
  **唯一出口永不触发**（与 0.78.224 的裸 move 同病：报成功但一格没走）。
- 为什么会站在端点上：缓存路两端的工作格被 `spliceOuterRoadWorkTiles` 故意裁掉
  （源/容器周围要留给 keeper 站桩），所以 `path[0]` 离卸货口还有 1~2 格，最后一格
  历来由调用方的 goTo 完成 —— 这条路本身没问题，问题在于出口被吞掉了。
- 现场（shard2 E33S29，`har_E34S29` 旗在）：源满 3,000、容器 (35,23) 满 2,000、
  地面 113 能量按 1/tick 衰减；4 只空车 + 1 只 keeper 全钉在 `path[0]=(35,21)`
  （距容器 2 格），两只车每十几 tick 互换 (35,21)/(36,20)，因此连「零位移」判据
  都看不见，脚本两档全绿。
- 改法：端点处（`index + direction` 越界且脚下就是端点路点）`return false`，
  只放弃本 tick 的缓存路、**不作废共享路线**（invalidate 仍只挂在 NO_PATH 上），
  下一 tick 照常可用。中段推进、回程端（+1 走到最后一点）、站在端点上反向离开
  三种情形行为不变。
- 测试 `outer-road-endpoint-fallback`：端点返回 false / 中段照旧推进 /
  回程端同样兜底 / 端点上反向离开不受误伤，外加负对照（把守卫退回旧写法，
  同一组输入必须「返回 true 且一次 moveTo 都不调」）。

## v0.78.318 — 升级容器补给优先于源容器搬运（修复 W31N51 进度冻结）

- `StrategyHighLevel.carrierManager` 里「升级容器补给」从**源容器 → storage 派发之后**
  挪到**之前**（仍在 hive 与塔之后，10-27 的顺序约束不变）。原来那段会把每一个空闲空手
  carrier 都用 `carryEnergyAuto` 吃掉，升级容器只能吃剩饭 ⇒ 编制刚好等于「矿点 + 1」的房
  永远轮不到它。
- 现场（shard2 W31N51，RCL4、无升级 link、storage 21 万能量）：3 只 carrier 的编制
  `max(2, ceil((2 矿点 + 2 keeper)/2)) + 1 = 3`，两个源容器（1,976 / 774）每 pass 各吃一只、
  第三只被补位 ⇒ 升级容器恒 0/2,000，8 只 upgrader 抱 0 能量干站，控制器进度冻结在
  197,416 **280+ tick**。单独调用 `StationUpgrade.generatorFillEnergyTask` 是正常的
  （返回 fillRes），所以问题不在补给函数，而在同一 pass 内的派发顺序。
- 顺序改为按 MEMORY「有限缓冲先于无限下沉」：升级容器满（含 `room.used` 预订）时
  `generatorFillEnergyTask` 自己返回空，车立刻回落到源容器搬运，不会长期占车。
- 测试 `upgrade-fill-priority` 增：顺序钉子（必须在 `let emptyPool` 之前）、
  「只有一个空闲车时先补升级容器」（旧代码下确实失败）、容器满时的负对照、
  以及「只剩 1 个执行者」的退化情形（容器满后回到源容器）。

## v0.78.317 — 修正交货位缓存的线上空值

- 线上 Room 有时将未设置的自定义缓存读为 `null`。仅复用已验证的站位对象；缓存为空时重新计算，确保 W31N51 的专用交货位和入口实际生效。补充线上空值形态的回归。

## v0.78.316 — 升级容器补给可预留独立交货格

- 可通过房间的 `stationUpgrade.deliveryPosition` 为当前升级容器标记一个相邻交货位和可选临近入口。升级爬释放旧站位并避开这些格；给同一容器送能量的爬精确走到交货位。没有配置的房间保持原行为。
- W31N51 的四个有效邻格被升级爬占满，带货 carrier 停在两格外。保留道路 (45,27) 为交货位、(46,26) 为入口；不改地形、建筑或其他房间。

## v0.78.315 — 己方控制房自动豁免移动回避名单（修复 E47S29 全房不动）

- E47S29 曾被硬编码进 `avoidRooms`；该名单在载入时转成对象后，同房 `moveTo`
  的 PathFinder 回调会直接返回不可通行。实测 keeper 远距离移动返回 ERR_NO_PATH(-2)，
  但引擎原生 `findPathTo` 有 7 步路径；只有 1 格内移动绕过寻路才能成功。
- E47S29 的 keeper/worker 因此有任务却长期停在 spawn 旁；两个源容器满 2000、
  10 个 extension 全空、spawn 251/300、塔 8 能量。运行时解除回避后 keeper 立即
  走向矿点、worker 取得 50 能量，确认根因。
- 修复：从静态名单移除 E47S29；`isAvoidedRoom` 对所有当前己方控制房自动豁免，
  即使旧名单或 `Memory.betterMoveAvoidRooms` 残留也不会再锁死房内寻路。

## v0.78.314 — PB 任务撤旗后，搬运手与攻击手也要有出口

`StrategyPowerBank.exec` 删旗只有两条路径（`powerBank` 被打掉/过期、mission data 失效），
两条都等于任务结束。0.78.247 只给 `HealerPB` 补了「旗没了 ⇒ `recycleCreep`」这条出口，
`carrierPB` 与 `AttackerPB` 一直是漏的 —— 2026-11-23 巡检在 shard3 抓到整队搁浅：

- **2 只 4,200 hits 的 PBCarrier**（`shard3_84429366_1` / `shard3_84429456_1`）空车停在已死任务房
  E50S21 的 `(39,0)` / `(39,49)`，跨房界来回走位，`task.id` 指向已消失的 power bank，ttl 954/1,044
  一直烧；`carrierPB` 里 `Game.flags[...]` 为 undefined ⇒ 末尾整段被跳过 ⇒ 什么都不做。
- **1 只 PBer（AttackerPB）** `shard3_84429489_1` 在 E50S20 `(40,48)` 每 6 tick 重算路径、零位移
  577 tick：它的 suicide 分支带了 `task.roomName == this.room.name` 条件，在途永远走不到。

修法（不碰任何优先级/波次闸）：
- `carrierPB`：空车 + 旗没了 ⇒ `popTask` + `recycleCreep`（自带跨房走位）；`mainRoom()` 取不到
  才 `suicide`。**地上/残骸里有 power 时仍先收货**，任务结束不许把 power 丢掉。
- `AttackerPB`：旗没了就地 `suicide`（与它原有的房内分支同一处理），不再朝死目标走位。

测试：`pb-carrier-orphan-recycle`（空车回收 / 无主房自杀 / 旗在不动任务链 / 有 power 先收货 ×2 /
攻击手在途自杀 / 攻击手旗在不动）。

## v0.78.313 — RCL 升级立即按现有蓝图排工地

- 自有普通房间升级时，不等例行规划或经济调度周期，直接检查现有蓝图的当前等级槽位。受房间/全局工地配额约束时保留待建状态，不超等级，也不重新算完整布局。
- 保留首 Spawn 优先、RCL6 前只建能量源与升级容器、显式禁建 Lab 和原有城防策略。
- 现场：E51S28 缓存避开 E51S29 的计划 Link，沿已建的 (30,15) → (29,16) 绕行；本轮在 E51S29、E41S29 分别排 9、10 个额外扩展工地。

## v0.78.312 — 外矿改道保留已建干线，分片 CPU 降频收口

- 旧外矿路仍可通行时，绕开占用容器仅在同一房间、原路锚点之间做局部补丁；保留跨房出口与主房干线。小范围内无解则保留旧路，只有原路实际失效才重新计算整程。
- shard2/E52S29 远矿接回 E51S29 原有干线，取消错误分支上的工地并清除独有冗余道路；不改变主房蓝图。
- 市场在已有分批、低桶紧急保护之外的额外按 tick 降频仅在 shard3 生效。房间站点刷新在 shard3 保留 61 tick，其余 shard 使用 31 tick；寻路缓存、交易间隔和游戏冷却不变。

## v0.78.311 — 编制回归：keeper 房的编制不能被「单 invader」压到 1

用户 2026-11-21 纠正：**有 lair 的中九外矿房和普通外矿房是两套完全不同的逻辑**，
0.78.306 把「单只 invader ⇒ 编制 1」无条件套到所有房间，等于让一只爬同时守 4 个窝
再兼打 invader —— 那是错的。

现在按房间类型分层（`outerDefenseQuota`）：
- **普通外矿房（无 lair）**：单只 invader 就是全部威胁 ⇒ **1 只**（用户 2026-11-21 的规则）。
- **中九 keeper 房（有 lair）**：防守对象是 keeper，编制仍按 `ceil(lairs / 2)`（一爬管两窝），
  单只 invader 只决定「谁去打它」，**不压缩编制**；≥2 invader 时两类房间一致 ⇒ 1（撤退政策接管）。
- **无视野**时顺序也改了：**先看缓存窝数**（`outerLairCount`），再谈 invader —— 否则
  「看到过 1 只 invader ⇒ 1」会把 4 窝的 keeper 房压到 1 只。

0.78.306 里其余三条（待命不朝能量容器走 / 超编立刻退役 / 撤退盲态与探头）都是**与房间类型无关**
的通用修复，保留；`outerDefenderIdleShouldRetire` 本来就有 `defenseLairs().length ⇒ 永不退役`
的守卫，keeper 房不受影响。

测试：`edge-link` 增加三类对照（普通房 1 invader ⇒ 1；keeper 房 4 窝 + 1 invader ⇒ 2；
≥2 invader ⇒ 1），`outer-retreat-policy` 同步断言「不允许无条件压到 1」。全量 104 个测试通过。

## v0.78.310 — 占领蓝图失败告警、按分片调整经济调度

- 新房确认归属后，同 shard 与跨 shard 的自动建房共用蓝图检测。规划器失败或没有有效 Spawn 位时，输出黄色告警，写入 `claimLog(roomName)` 并在 250 tick 后重试。同一故障不刷屏，缺视野或 CPU 不足只显示等待。
- shard3 保留经济 7/14 tick 与 Lab 状态/补给降频；其他 shard 经济每 5 tick、Lab 不做额外奇偶/三相节流。保留紧急低桶保护、实际反应冷却与寻路缓存。
- 现场：撤回已放弃的 E55S29 专属 Lab 蓝图/建造设置；核对容器绕行工地，并删除 W33N53 已有同等道路替代的冗余 Road。

## v0.78.306 — 防守爬「对穿堵路」根因：待命时两只都朝同一个容器走

用户 2026-11-21 报 `shard2_78284761_1`（E52S29）两只防守爬对穿堵路。

**根因**：E52S29 是普通矿房（`lair = 0`）⇒ `outerDefensePosts()` 返回空 ⇒ 不走巡逻分支，
落到最后一段「朝任务目标走」—— 任务目标是 station 容器（能量矿点），**两只都朝同一格走**，
每 tick 互相把对方挤开，位置逐 tick 互换（实测 (37,12) ↔ (38,13)）。

三处修改：
- **待命不再朝能量容器走**：只有任务目标带 `mineralType`（矿物/存款）时才贴上去守；
  纯能量矿房原地待命。
- **超编立刻退役**：`mates.length > quota` 时按 ttl 最长者留一只、其余立刻 `recycleCreep`
  （原来要等 300 tick 安静期）。E52S29 那两只就是「编制 1 却站 2 只」的历史遗留。
- **单只 invader 一律 1 只编制**（用户明确要求）：去掉「keeper 房按窝数加编到 2」的分支。
  ⚠️ 权衡：1 invader + 4 lair 的 keeper 房现在只有 1 只防守，理论上 1 打 2 keeper 会吃亏；
  若观察到矿工被屠，把 `outerDefenseQuota` 里那行改回按窝数加编即可。

部署后实测：E52S29 两只都已进入 `recycleCreep` 回主房（不再对穿）。

测试：`outer-retreat-policy` 增加「待命不移动 / 超编只留一只 / 单 invader=1」；
`edge-link` 的 1 invader + 3 keeper 期望值 3 → 1。全量 104 个测试通过。

## v0.78.305 — 道路绕开采矿和升级容器

- 新蓝图、普通移动和外矿缓存统一避让采矿/升级容器（已建、工地、蓝图），保留这些格子的合法访问和无路时的通行兜底。
- 现有蓝图按房间分批迁移，只调整道路。就近连接容器两侧旧路，失败则保留原通路。补建按缺失坐标而不是总道路数判断。
- 线上仅按已核实的坐标清理工作容器同格的旧道路和工地；不自动拆其他道路或建筑。

## v0.78.304 — 只剩一只 upgrader 时站到升级容器上

用户 2026-11-21：单人 upgrader 要尽可能站在 upgrade container 那一格。

原来 `getUpgradePosition` 按「同时够到 link 与容器」的评分挑格（`supplyPenalty` /
`supplyRange` / 路面 / 距离 / 择序），选出来的常常是容器**旁边** —— 每趟取能量都要挪一格，
`withdraw` 还容易差一格白跑。单人没有站位争抢，直接站容器上：withdraw 距离 0、相邻 link 也够得到，
取完不用动。

实现（`station_upgrade.js: getUpgradePosition`）：
- 房内可用 upgrader ≤ 1 且 supplyTargets 里有容器，且**容器在控制器 3 格内**
  （`upgradeController` 有效距离 3，站远了就升不了级）→ 直接返回容器格并写入
  `memory.upgradePosition`；
- 容器格已被**别人**预占时不抢（多人场景照旧走原评分）；
- 没有容器、或容器超出 3 格 → 完全退回原逻辑。
- 顺带修掉一个真 bug：距离要用 `controller.pos`（游戏对象本身没有 x/y，直接传对象会得到 NaN）。

测试：新增 `test/upgrader-container-stance.test.cjs`（单人站容器 / 双人不抢 / 超出 3 格回退 /
无容器回退 / 自己预占幂等）。全量 103 个测试通过。

## v0.78.303 — 外矿防守：撤退盲态、单 invader 编制、闲置退役

在 0.78.301/302（卸货改 storage、退役边缘 link、源容器格软代价 40）之上，补外矿防守的四个洞：

- **撤退盲态宽限** `OUTER_RETREAT_BLIND_TICKS = 250`：全员撤出后房里没人 ⇒ 没视野 ⇒
  `outerRetreatCheck` 数不到 invader ⇒ 撤退状态解除不了，只能等 5000 tick（≈4.3 小时停矿）。
  现在盲态超 250 tick 就作废撤退；`StrategyOuterHarvest.retreatProbe()` 在盲态期间每 40 tick
  派一只 1-MOVE scouter 进去看一眼（50 能量），看到 0 只立刻恢复生产，看到 ≥2 当 tick 重新落闸。
- **撤退闸前移**：原来排在派兵之后，防守兵 / core 专队仍被派进战区、进去当 tick 又被撤，
  在房界来回走（用户看到的「卡着」）。现在撤退期间一律 `continue`，不派任何人。
- **无视野编制 = 1**：`outerDefenseQuota` 的 `!room` 分支原来 `return base`（2），而「没视野」
  正是外矿最常见状态 ⇒ 单个 invader 房间长期派 2 只。现在：看到过 invader ⇒ 1；
  有缓存的窝数（`defenseLairs` 写 `outerLairCount`）⇒ `ceil(lairs/2)`；普通矿房 ⇒ 1。
- **闲置退役** `outerDefenderIdleShouldRetire`：无 keeper 窝的普通矿房连续 300 tick 没有敌对爬，
  防守爬就 `recycleCreep` 回主房。实测 shard2 E52S29 `outerInvaderSeen={n:0}`、`outerLairCount=0`
  却长期站 2 只 —— 没窝就没岗位，它们只会站到 ttl 耗尽，还白占编制。

撤退覆盖补齐：矿物搬运 / 矿物容器建造 / 路线维修三个任务以前没有撤退检查，现在八个外矿任务
统一；已有 5 处检查加 `task &&` 判空（空任务栈时 `task.roomName` 抛 TypeError 会被吞掉 = 静默卡死）。

测试：`outer-retreat-policy` 扩到覆盖盲态宽限、编制三档、八任务覆盖、撤退闸顺序、闲置退役；
`edge-link` 的无视野编制断言同步。全量 102 个测试通过。

## v0.78.302 — 移除外矿边缘 Link

- 删除外矿专用 Link 的选址、建造和转发逻辑；外矿搬运继续直接卸入主房 Storage。保留旧搬运任务迁移，以兼容仍在路上的爬。
- 已有的外矿专用 Link 和对应未完成工地在线上按房间、位置和 ID 核对后单独清理，不影响主房蓝图、内矿、Storage 和升级 Link。游戏代码不自动执行批量拆除。

## v0.78.301 — 外矿能量直入 Storage，缓存避开其他矿工工位

- 外矿能量搬运及修路搬运只向主房 Storage 交货，不再自动选建或卸货到边缘 Link。旧任务在不中断搬运的前提下换目标；保留现有 Link 和内矿 Link 物流。
- 外矿寻路对源旁容器和容器工地使用较高通行代价，仍允许以自己的取货容器作为起点；只尝试改道有其他矿工工位横穿的旧缓存，不在无更好路线时反复换道。

## v0.78.300 — 外矿多 Invader：所有爬直接离房

- **≥2 Invader**：不派防守，keeper / carrier / 矿物 keeper / reserver / 防守爬**全部离房**回主房；撤退沿缓存外矿路线（+1），没有路线时从 `har_<home>` 旗解析主房并直接跨房走人（keeper 丢能量减重）。
- **1 个 Invader**：只派 **1 只**防守（编制=1；有 keeper/lair 的房沿用一爬管两窝），房内任何位置的 Invader 都是有效目标；防守爬不再因撤退状态跑路。
- 撤退状态 `Memory.rooms[room].outerRetreat`：≥2 进入；<2 持续 100 tick 解除；失去视野 5000 tick 硬过期；撤退期间整矿派发暂停。
- 回归：outer-retreat-policy（五种外矿爬均撤退、≥2 禁派防守、单 invader 编制=1）与 edge-link 编制断言更新。

## v0.78.299 — Lab 蓝图单房启用，主房道路绕开矿工容器

- RCL6 起，显式设置 `Memory.rooms[room].autoBuildLabs = true` 的房间可按现有蓝图分级建 Lab，无需打开整 shard 的自动规划。Lab 角色继续按反应几何识别；受控蓝图不自动创建蓝图外 unboost 容器。保留 30 tick 布局缓存，降级或 Lab 丢失时安全重新识别。
- 主房规划和常规寻路对**矿点相邻的容器格**设有限代价 40，不影响矿工进入自己的容器，也不抬高周围整圈。新规划和工地调度均不再把 Road 铺在矿工工位上。
- 现场方案：E55S29 只补入获准的 10 个 Lab 坐标，保留其他结构；E51S29 保留 `(30,16)` 的 Link，在旁边补绕行；E34S29 将 `(40,24)` 从道路蓝图移除、增加绕行，不强拆现存 Road。

## v0.78.298 — 撤回 lab 布局与 rampart 全部改动，不再修 lab

- 按用户要求撤销 v0.78.296 与 v0.78.297 的全部生产代码和测试，规划器恢复
  v0.78.295：原搜索找不到合法广场时跳过，不做全图兜底、extension 迁移或 rampart 围合。
- E55S29 恢复 0 lab、68 道路、60 extension、13 rampart；撤销本次新增的道路/rampart
  工地及可能已建成的对应结构，删除 showBlueprint 旗并关闭布局可视化。

## v0.78.296 — lab 广场可迁移未建 extension，并自动接入主路网

- 原核心区搜索失败时，在最终蓝图上搜索标准 4×4 lab 广场的两个镜像方向；lab 不压道路，
  广场道路可复用道路，rampart 可共存，其余建筑、地形墙、资源点均排除。
- 允许迁移仅存在于蓝图中的 extension；已建成 extension 与已有工地受保护。被占用的
  extension 会补到邻近道路的合法空格，总数保持不变；PathFinder 自动连接广场与主路网。
- 最多评估 24 个候选，连接或补位失败均不改写蓝图，成功后才一次性提交。全量测试通过；
  新增反应距离、道路连通、extension 迁移/保护及失败无副作用回归。

## v0.78.295 — 回退 lab 全图兜底搜索：找不到就跳过（用户定稿）

- 用户定稿（2026-11-21）：「找不到回退到不考虑就行」——撤销 v0.78.294 之后加的全图
  兜底搜索（按离 storage 最近找 4×4 区块），只保留 `labFound` 守卫：原搜索找不到
  合法广场时**整组跳过 lab 与环绕道路**，绝不在 (0-3,0-3) 角落兜底。
- E55S29 现场恢复原状：lab 清空、道路回退到 68 条（撤销广场周边环 18 条）、
  rampart 回退到原有 13 段（撤销 3 格圈与 12 格封口）、相关工地清零；viz 旗已删、
  `cpuFeatures.visual` 关回 false。
- 回归：planner-lab-fallback 重写为「跳过」语义（禁止兜底搜索 + 角落兜底行为回归）；
  98 测试全绿，audit 78/215。

## v0.78.294 — 规划器 lab 广场找不到合法区块时不再在 (0-3,0-3) 角落兜底

- 用户（2026-11-21，shard2/E55S29）：「为什么会在 wall2,3 之类的点修路？」——实测
  3 个 road 工地在 (1,2)/(2,1)/(2,3)，位于房间左上角。
- 根因：老规划器 `manager_planner` 的 lab 广场选点——搜索「最近的 4×4 全可建区块」，
  **找不到时 labX/labY 保持 0**，+1 后把 10 个 lab + 环绕道路铺到 (0-3,0-3) 角落
  （E55S29 蓝图 lab=[[0,0],[1,1],[2,2]...] 全在角落）。RCL3 的低级自动建造按蓝图
  立了那 3 个角落 road 工地。
- 修法：新增 `labFound` 标记，只有真的找到合法 4×4 广场才写入 lab 广场与环绕道路；
  否则整组跳过（宁可没有 lab 规划，也不在角落建垃圾）。
- 现场清理（shard2）：全房扫描后仅 E55S29 受影响——角落 lab 与 6 条角落道路已从
  structMap 删除，3 个角落 road 工地已撤（复验：sites 空、lab 空、road 74→68）。
- 回归：新增 `planner-lab-fallback`（标记/包裹结构断言 + 行为模拟：未找到广场时
  零 lab/零道路、找到时正常；负对照覆盖）。98 测试全绿，audit 78/215。

## v0.78.293 — 同组待命防守爬按名字序错开驻守距离，止血「两只对穿堵路」

- 用户（2026-11-21）：外矿防守爬在**没人的时候**两只一直对穿、把路堵住；要求
  「使用一只爬、或者两只不要站同一个位置」。
- 现状：待命巡逻分支固定 `moveTo(wp.pos, {range: 1})`——同组两只盯上同一个窝
  （窝数少于爬数、或 hot keeper 分支全组都选 `hotPosts[0]`）时两只挤同一圈，
  互相让位/对穿，单格外矿道上把搬运爬一起堵死。
- 修法：同组（`defenseGroup` 相同）防守爬 ≥2 只时，按**名字序槽位**错开驻守距离
  ——第 1 名贴窝 range1、第 2 名 range2、第 3 名 range3（确定性、不来回换位）。
  不同组各一只时不在同一窝、不计入错开，行为与原来完全一致（仍贴窝 range1）。
  想只要一只爬可用 `Memory.marketSettings.outerDefenseBase = 1`（已有旋钮，可逆）。
- 回归：outer-defense 新增「两只同组待命 → moveTo range 1/2 不同格」「单只仍 range1
  （负对照）」；moveTo 桩补记 opts。97 测试全绿，audit 78/215。

## v0.78.292 — 外矿搬运改绑只在矿区房内 + 冷却，止血「反复横跳」

- 用户（shard2/E52S29，E51S29 的外矿房）：两矿点 FAR(34,11) pt=103 / NEAR(7,28) pt=53，
  各注册 3 车（需求仅 ~2），NEAR 容器满 2000、FAR 1684；抱怨「远的车多近的少、反复横跳
  浪费时间」。
- 根因：动态改绑（0.78.225/0.78.251）**没有位置限制**——任何空车（含半路上的）每 tick 都
  按容器瞬时存量决定改绑；容器每 tick 波动（keeper 填 + 车抽）⇒ 空车在半路反复掉头。
  远矿点 drain 慢、容器常更满 ⇒ 持续把车吸过去，近矿点反而缺车。
- 修法（两闸）：
  1. **改绑只在矿区房内做**（`this.pos.roomName == task.roomName`）：途中先按自己的绑定
     抵达矿区，到了再看要不要换边——杜绝半路掉头。
  2. **改绑冷却 `OUTER_REBIND_COOLDOWN = 400` tick**（`task.rebindAt`）：改绑后至少稳定
     服务 ~2 趟才允许再改绑，防止到达新矿点后立刻换回去。
  阈值（400/800/1900/+200 滞回）、需求公式与优先级一律未动。
- 回归：outer-carry-overflow-rebalance 新增「途中不改绑」「冷却内不改绑/期满恢复」两用例；
  mock 的 pos 补 roomName（生产恒有）。86 测试全绿，audit 77/213。

## v0.78.292 — 外矿防守：Invader 全房可打，单个 Invader 编制=1

- 防守爬不再读取撤退状态：它必须去接战；撤退只适用于 keeper / carrier。
- 室内目标过滤：**Invader 无论位于房内何处都算威胁**（原来只打窝区半径或友军附近的敌人，游荡的 invader 会被无视 → 防守爬站在岗位上不动）。
- 编制：只有 1 个 Invader 且房里没有 keeper/lair 时编制=1（原来默认 2，会多派一只）；≥2 仍为 1 只强化远程小队；有 keeper 的房沿用「一爬管两窝」口径。
- 无视野时用 `Memory.rooms[room].outerInvaderSeen`（最近一次看到的数量，变化或每 50 tick 落盘）决定编制。
- 回归：outer-retreat-policy / edge-link 的编制与接战钉子更新。

## v0.78.291 — 低 RCL 出兵房的外矿防守体型按容量收缩（修复外矿死锁）

- 现象：E41S29（RCL4、容量 1300）的外矿 E42S29 完全不动。无视野但有近期敌人记忆时，派发要求「先有防守爬」，而 invader 防守体型固定 5,360 能量，永远孵不出 ⇒ keeper/carrier 被防守闸全部锁死（实测 ~3000 tick）。
- 修复：`trySpawnOuterDefenser` 在防守体型超过出兵房容量时，按容量缩成可负担的近战体型（MOVE:ATTACK 1:1 + 1 HEAL；1300 容量 ⇒ MOVE8/ATTACK8/HEAL1 ≈ 1290）。
- 另：E42S29 的 `har_E41S29` 外矿旗已丢失（station 仅剩过期登记），已在 E42S29 重建（spawnRoom=E41S29）。
- 回归：`outer-retreat-policy` 增加容量收缩钉子；全量测试通过。

## v0.78.290 — RCL4 后期允许第 2 只 upgrader（hive 满 + 升级容器有余量）

- 低级房升级爬条件追加：hive 满且升级容器能量 >300 时，允许 upgCnt 从 1 提升到 2（仍受 3 只上限与「hive 缺能不孵化」约束）。
- 现场 E41S29：RCL4 结构全部建满（20 extension / 1 tower / 4 container / 86 road、0 工地），单只 upgrader 仅 ~10/tick，房间看起来「不动」；控制器数值实际在涨（257078→257178）。此改动把富余能量转成升级速度。
- 回归：`lowlevel-carrier-cap` 的升级爬上限钉子更新（允许 surplus 分支）。

## v0.78.289 — ≥2 Invader 恢复派强化小队；撤退只冻结采运

- 撤销 v0.78.288 的「≥2 不派兵」守卫：`trySpawnOuterDefenser` 恢复原强化远程小队选择（Invader ≥2 → TOUGH2/RANGED22/HEAL6/MOVE20；lab 缺化合物时剥离 TOUGH 仍会出兵）。
- 派发循环调整：Invader≥2 时**先派防守**，随后才进入撤退闸暂停 keeper/carrier/scout 的新派发；采运爬按 v0.78.288 撤离，小队清到 <2 并稳定 100 tick 后自动回流。
- 回归：移除「≥2 禁派」钉子，改为断言必须保留远程小队体型。

## v0.78.288 — 外矿敌人政策：1 个 Invader 可打，≥2 全员撤退

- 新增撤退状态 `Memory.rooms[room].outerRetreat`：Invader 数量 **≥2** 时进入撤退；降到 <2 并持续 100 tick 解除；完全失去视野时 5000 tick 硬过期。
- 外矿派发循环读取撤退状态：撤退中暂停该矿全部派发（keeper / carrier / 防守 / core 专队）。Invader **=1** 时照常派近战防守清掉。
- 反转原「≥2 派强化远程小队」逻辑：`trySpawnOuterDefenser` 在 Invader≥2 时直接不派兵（全员撤离）。
- keeper / carrier / outerDefense 接到撤退状态后沿缓存外矿路线朝主房撤离；keeper 丢能量减重，无路线时朝远离敌人的方向逃。
- 回归：`outer-retreat-policy`（1 不撤 / ≥2 撤 / 降到 1 后 100 tick 解除 / 5000 tick 硬过期 / 派发与三种爬的钉子）。

## v0.78.287 — 本地援建统一按出兵房 RCL>=5 限制（移除黑名单）

- 撤销 `Memory.noAidSpawnRooms` 黑名单；改为通用规则：低级房的本地代孵只会选择 **RCL>=5** 的出兵房，RCL<5 一律拒绝（按房间总能量对应的等级判断）。
- 效果：E51S29（RCL4）及任何 RCL<5 的房间不再为他房派 worker；援助统一由跨 shard 援建承担。自己的房间出兵不受影响，占领出兵也不受影响。
- 回归：`getClosestSpawnRoom(room, 7, 5, 15)` + 显式 `level < 5` 守卫。

## v0.78.286 — 本地代孵黑名单：E51S29 不再派援建

- 新增 `Memory.noAidSpawnRooms`（每 shard 数组）：名单内的房间不再被选为他房的本地代孵出兵房（低级房 worker 代孵路径）；列表为空时行为不变，占领出兵不受影响。
- 用户要求：shard2 的援建统一走跨 shard 这一路出兵源，E51S29 只负责本房经济与占领出兵，不再给 E55S29/E56S29 等低级房代孵小 worker。
- 回归：黑名单检查必须位于 trySpawn 之前（`lowlevel-economy-priority`）。

## v0.78.285 — 跨 shard 援建 body 改为交错 1W1C2M 排列

- 上一版只改了比例（1:1:2），排列仍是「全部 WORK、全部 CARRY、全部 MOVE」三段式；受伤从 body 前端扣部件时会先掉光一种能力。
- 现在严格交错：每组 `[WORK, CARRY, MOVE, MOVE]` 循环，满配 12 组 = 48 部件 / 3000 能量；预算缩放同样按组交错（如 1200 → 4 组 W C M M ×4）。
- 回归：请求广告体型与缩放体型每 4 个部件必须是一组 1W1C2M。

## v0.78.284 — 跨 shard 援建改用普通援建的 1:1:2 体型

- 跨 shard builder 由 WORK10/CARRY15/MOVE25（50 部件重载）改为**普通援建同款 1:1:2**：满配 12 组 = WORK12/CARRY12/MOVE24（48 部件 / 3000 能量）。
- 按预算缩放时同样保持 1:1:2（每组 250 能量，最多 12 组），例如 1200 预算 = WORK4/CARRY4/MOVE8。
- 动机：更机动、被伏击时同造价下载货更少、损失更可控（用户 2026-11-18）。
- 回归：全部 body 断言（请求广告体型、容量/缓存/预算缩放、截止回退）更新为 1:1:2。

## v0.78.283 — 援建出兵房 RCL>4；援建房本地 worker 不再挂机

- 跨 shard 援建的**出兵房必须 RCL>4**：`spawnCrossShardBuilder` 对 RCL≤4 的出兵房直接拒绝（返回 false 让 mission 重试），避免容量不足时产出小体型 builder。
- 援建房（`Memory.crossShardBuilds` 存在）的**在场本地 worker 不再直接 return 挂机**：空手派直采任务，满载按 hive > 工地 > 升级 分配；仍然不孵化新的本地爬（重活交给援建爬）。
- 回归：出兵房 RCL4 拒绝援建请求、满配请求仍走 50 部件；lowLevel 援建闸保留任务分配；全量测试通过。

## v0.78.282 — 本地 worker 只出容量满配（援建体型太小的修复）

- 低级房本地 worker（建造主力）体型与 keeper/carrier 同口径：只按**房间容量**取满配（RCL4 = 6 组 WORK6/CARRY6/MOVE6 = 1200），hive 付不起就按住等回满，不再按当 tick 余额缩成 800/400 的小工。
- 唯一例外：全空房救急仍是 200 的 1 组 worker（否则没人挖矿填 hive）。
- 跨 shard 援建 builder 已是满配 50 部件（WORK10/CARRY15/MOVE25 = 3000），本次不动。
- 回归：`lowlevel-spawn-unstick` / `lowlevel-economy-priority` 钉子改为「满配 + 付得起才孵」。

## v0.78.281 — E50S30 NPC 商队：同 shard、RCL8 实测观测才允许截货

- 默认关闭。仅 `shard2/E50S30`；显式启用 `Memory.cpuFeatures.npcConvoy = true` 和 `combat = true`，且观测开关不能关闭。必须收到同 shard 己方 RCL8 Observer 当前 tick 的确认视野，发现系统账号 `Screeps` 的有货商队才允许计划。普通 `Invader`、玩家、旧情报、低桶或没有两座可用 Spawn 都不触发。
- 一波仅派满强化远程战斗爬和满强化搬运爬各一只。伤害、治疗、护甲、剩余寿命、虫洞距离、同 shard 路线、实验室库存和预估收益均设闸；不碰玩家，不跨虫洞追，不清护卫。搬运只在现场无敌对且确认新货物容器时进场，回本房存放。不买卖市场订单。
- 货物按买单深度估值，强化成本参考近期成交；允许用 `Memory.npcConvoyPrices` 以正数覆盖自用估值。不确定的回收价值打折，不足成本安全线跳过。回归覆盖观察者归属、阶级、战力与成本判断、限一次派遣、战斗与搬运退场；任务审计也加载本地新增模块。

## v0.78.280 — 防御塔补能优先于升级容器

- 主房搬运先保障 Spawn/Extension；在塔有未分配的补能任务时，先补塔，再派升级容器运输。修复 E51S29 空塔长期轮不到、两名搬运反复送往同一个升级容器的问题。
- 高级房在空手搬运不足时可直接用装有能量的空闲搬运补塔，不必先回仓库。升级保级 worker 仍可直接升级，不抢塔的搬运任务。
- 行为回归覆盖空塔与升级容器同时缺能、仅一名载能搬运、孵化设施补能优先，以及塔无需求时继续补升级容器。

## v0.78.279 — RCL6 前只补能量源和升级容器

- 已占领房的自动蓝图施工在 RCL1–5 只创建能量源、控制器旁的容器工地。低级扩建、高级扩建和占领援建入口均遵守；RCL6 起才允许矿物容器。
- 优先容器仍只用已有蓝图位，保留源优先于控制器的顺序；多个入口同 tick 调用时，最多提交一个优先容器工地。已有容器和工地保留，外矿规则不变。
- 回归覆盖低级和高级扩建、占领共享入口、RCL5/6 边界及同 tick 去重。

## v0.78.278 — carrier 编制只数满配（修复小体型占满名额不换班）

- v0.78.277 的替换条件 `carrierCnt <= carrierTarget` 会被小体型占满编制后失效：E51S29 三只 CARRY4/6/8 让 carrierCnt=3 > target=2，满配替换永不触发。
- 编制改为只数**满配** carrier（`fullCarrierCnt < carrierTarget`）：小体型不占名额，hive 付得起满配就补，补到满配数量后自动停止；`carryTasks` 非空且总数未到编制时仍可补。
- 回归：carrier 上限/满配钉子与 `lowlevel-bootstrap-handoff` 的 mock（满配 15 部件）同步。

## v0.78.277 — carrier 只出满配 + 小体型立即换班

- 低级房 carrier 不再按当下余额缩放：体型固定用满配（RCL3 = CARRY10/MOVE5 = 750），hive 付不起满配就按住不孵。之前 E51S29 出现 CARRY4/6/8 三只小 carrier，就是按 300/450/600 余额缩出来的。
- 已有小体型 carrier（body 造价 < 满配）且 hive 付得起满配时，立即补一只满配替换；允许临时超编一只，老的小体型自然到期。`undersized` 只统计有 body 的在编爬。
- 回归：更新 carrier 上限/满装/顺序钉子；`lowlevel-bootstrap-handoff` 补 Utils mock。

## v0.78.276 — RCL3 自营交接、矿工换班与降级保底

- 孵化不再因 Spawn 中心格上有单位而自行拒绝；实际可用 Spawn 继续按引擎判定。同 tick 已承诺的孵化能量计入 Hive 补能判断。
- 源容器未建成、矿工尚未到位时，每个源至多保留一名普通 worker 直采；空闲 carrier 不再阻止 200 能量的应急 worker。正常搬运上限保持不变，合并重复的源容器扫描和 carrier 孵化判断。
- 矿工接班者孵出后继续赶路，实际到达矿点才交班。低级房优先补齐蓝图上的能量源容器与控制器旁容器，不新建蓝图外建筑。
- 低级房以实际控制器降级余量（5000 tick）触发保底，只保留一名带能 worker 优先升级；控制器暂禁升级时不抢占施工任务。平时 Hive 补能仍优先于升级容器。
- 补充行为回归覆盖真实孵化接口、同 tick 能量、无容器直采、矿工在途、控制器容器和降级临界场景。

## v0.78.275 — 小体型 keeper 立即换班（不再等 TTL）

- 在岗 keeper 的 WORK 数低于「房间容量满配」时（历史 WORK2 小 keeper），只要 hive 付得起满配就**立即孵化满配接班人**，不再等 `ttl ≤ lead`（E51S29 两只 WORK2 原本还要 20+ 分钟才换班）。
- 仅限主房 keeper；外矿 keeper 仍是原提前量逻辑。接班成功后照旧在老者上打 `successorSpawned`，不会重复派。
- 回归：`keeper-successor-fullbody` 增加「ttl 1400 + hive 满 ⇒ 立即换班」「付不起 ⇒ 按住」两例。

## v0.78.274 — 低 RCL 经济重排：keeper/carrier 优先、hive 永远第一、容器先建

- **孵化优先级**（用户 2026-11-18）：全空房先给 200 的救急 worker（没有容器时 keeper 满 50 会停挖，必须有人先挖矿填 hive），之后 **keeper → carrier → worker → upgrader**。原顺序让 worker/upgrader 先吃掉本 tick 预算，hive 满 800 时一只工人就把能量花光，keeper 与 carrier 同 pass 都排不上。
- **carrier 提前保编制**：`carrierTarget`（2~3，缺能 +1）在 keeper 之后立即判定并孵化，体型按本 tick 预算（`getCarrierBodyConfig(room, carrierBudget)`，RCL3 满配 CARRY10/MOVE5）。
- **carrier 取能门槛**：无 storage 的低级房容器有 300 就搬（不再等 1200 批次门槛），且允许部分装载（`requireFullLoad: !!room.storage`）；高级房保持原口径。
- **hive 永远第一**：满载 worker 在 hive 缺能时**不进容器**，直接弹任务由策略派 `fillHive`；空手 worker 在容器没货时也去捡地上掉落；hive 缺能时**不孵 upgrader**（临近降级才例外），避免和能量链抢预算。
- **容器先建**：低 RCL 建造任务按 容器/spawn > 塔 > extension > 道路 选工地（RCL>=4 保持最近工地），配合 v0.78.272 的 `ensureSourceContainers`，源容器与升级容器优先落地。
- 回归：`test/lowlevel-economy-priority.test.cjs`（孵化顺序、hive 优先钉子、建造优先级行为），并更新既有 carrier 上限/满装钉子。

## v0.78.273 — 低级房孵化顺序：worker 按本 tick 预算、carrier 解除 spawnFailure

- `strategy_lowLevel`：worker 体型改为 `getMiddleLevelWorkerBodyConfig(room, workerBudget)`，预算取 `currentEnergyAvailable`（trySpawn 的本 tick 缓存）或实有能量；hive 不够 800 时不再拿满容量体型硬撞而置 `spawnFailure`。
- carrier 孵化前显式 `room.spawnFailure = false`，避免前面付不起的 worker/防御请求留下的粘滞标记挡住本可付得起的 carrier（与 station_upgrade / station_sources 同一处理）。
- 回归：`test/lowlevel-spawn-unstick.test.cjs`（源码顺序钉子 + bodyBudget 行为）。

## v0.78.272 — 修 E51S29 产能：keeper 满配体型、spawn 占格清理、源容器优先

- **keeper 接班按房间容量定体型**：在岗 keeper 还在时，用 `energyCapacityAvailable` 定体型并等 hive 攒够再孵（RCL3 容量 800 ⇒ WORK6+MOVE3+CARRY1）；只有「一只 keeper 都没有」的救急场景才按当前能量缩小。现场：E51S29 连续孵出 2 WORK 的小 keeper，单源收入锁死在 4/tick。
- **spawn 格占位自动清理**：`StationHive.trySpawn` 发现我方 creep / power creep 站在 spawn 格上时，把它挪到相邻空格并置 `spawnFailure`（spawnCreep 遇到占格会失败，且失败标记会挡住同 tick 后续孵化）。现场采样 37 tick 有 9 tick（24%）被 keeper 占格。
- **源旁容器优先于工地预算**：`ManagerAutoPlanner.ensureSourceContainers` 对「没有容器/容器工地的源」直接在规划点补一个容器工地，绕过「10 个工地/房」的硬预算。E51S29 的 7d 源因容器工地排不上队（规划在 (25,32)），keeper 满仓后 `harvestSinkFree=false` 停挖、整源零收入。
- 回归：`test/keeper-successor-fullbody.test.cjs`、`test/spawn-tile-guard.test.cjs`、`test/source-container-priority.test.cjs`。

## v0.78.271 — 援建爬不抽 Hive 反填 Hive + 低 RCL 允许对 invader 防守

- 用户指出两个真问题（并先要求查清 safe mode 触发源）：
  **safe mode 排查结论**：全仓唯一 `activateSafeMode` 是 station_defense.checkSafeMode
  （station_tower 每 3 tick 调用），需「非 Invader + ≥5 强化 HEAL + 己方建筑废墟」三条件
  同时成立；invader 无强化且被显式跳过，**不可能触发**。war_defenseCore.checkNeedDefense
  只对 RCL7-8 玩家强化奶妈建防守旗、不开 safe mode；无任何「最后一只爬死」应急开 sf 逻辑。
  E41S29 那次 sf 是玩家强化奶妈拆房或并行会话测试窗口手动激活，非 invader。
- 修复：
  1. **援建爬绝不从 Hive 抽能量**（strategy_buildCrossShard.availableEnergyCaches）：
     原来把所有带 store 的结构当能量源，含 spawn/extension → 反向抽干防守储备。现排除
     spawn/extension，只从源/掉落/容器/废墟/墓碑取能。
  2. **援建爬带能量优先填满 Hive**（buildCrossShardRoom）：spawn/extension 有缺能就先
     transfer 填满（保证 invader 来时 spawn 有能量产防守爬），Hive 满再援建工地，无工地
     升级控制器；控制器濒危仍最优先保级。
  3. **低 RCL 允许对 invader 产防守爬**（strategy_lowLevel）：撤销 v0.78.270 误加的 NPC
     防守过滤——用户政策是「防不住时可对 invader 防守」，safe mode 的 NPC 免疫另由
     checkSafeMode 保证，二者不冲突。
- 回归：cross-shard-build 新增 3 组（优先填 Hive / Hive 满才建 / 绝不从 Hive 抽能）；
  safe-mode-npc-guard 源码断言改为「lowLevel 不得过滤 invader 防守 + checkSafeMode 跳过
  两类 NPC」。86 测试全绿，audit 77/213。

## v0.78.270 — safe mode / 低 RCL 防守对 NPC 免疫（invader 不拆建筑）

- 现场：E41S29（shard2 RCL2 援建房）的 safe mode 被打出来一次（sfAvail 0、冷却中），
  用户强调「不要被 invader 打出 safe mode，invader 不会拆建筑」。
- 加固（station_defense.checkSafeMode）：
  1. **显式跳过所有 NPC**：原来只跳 `Invader`，现把 `Source Keeper` 一并跳过，并对
     `hostile.owner` 做空值保护——NPC 永不触发 safe mode。
  2. **援建中的低级跨 shard 房不自动开 safe mode**：`Memory.crossShardBuilds[room]`
     存在即直接 return（远程援建房被 NPC 打不值得消耗 safe mode；用户政策低 RCL 少反应）。
     玩家带 >=5 强化 HEAL 拆房的正当防卫对**非援建房**保留不变。
- 低 RCL 防守爬（strategy_lowLevel.exec）：援建房的防守触发敌情**过滤掉 Invader /
  Source Keeper**，只对玩家攻击产 lowLevelDefense（用户：低 RCL 只对被袭防守，或不生产）。
- 回归：新增 `safe-mode-npc-guard`（Invader/Source Keeper 满强化奶妈+废墟仍不开、玩家
  强化奶妈拆房开、无废墟不开、援建房不开、<5 强化不开、lowLevel NPC 闸源码断言）；
  86 测试全绿，audit 77/213。

## v0.78.269 — RCL<3 跨 shard 房持续援建、不自产（用户政策）

- 政策：跨 shard 认领房在 **RCL<3 期间一直靠跨 shard 建筑爬援建，不本地自产**；低级房
  spawn **只在被入侵时产防守爬**。原设计「spawn 建成即 COMPLETE 转本地经济」太早——
  实测 E51S29（RCL2）已转成 16 个本地 worker 自产，E41S29（RCL1）还在援建。
- 改动（四处，均围绕「援建持续到 RCL3」）：
  1. `strategy_buildCrossShard.execRoom`：COMPLETE 门槛从「有 spawn」提到「有 spawn 且
     RCL>=3」；RCL<3 已有 spawn 时跳过蓝图逻辑直接 `dispatchBuilders` 持续援建。
  2. `buildCrossShardRoom` 处理器：转 worker 同样要 RCL>=3；RCL<3 时建筑爬援建**任意工地**
     （spawn 未建优先 spawn，已建则 extensions/roads 等），不再只盯 spawn。
  3. `strategy_lowLevel.exec`（RCL<3 即 capacity<800 分支）：援建房（`Memory.crossShardBuilds[room]`
     存在）在自动立工地后**直接 return**，跳过本地 worker 生产/采集/升级；防守分支在其之前，
     入侵时仍产 lowLevelDefense。RCL<3 房只走 lowLevel（manager_rooms:124），故覆盖全部本地产出口。
  4. `claimRoom` 持久化 `room.memory.crossShardBootstrap`；`exec` 新增 `recoverBootstrapConfigs`：
     RCL<3 已占领房若丢了建设配置（旧版 COMPLETE 误删）据此恢复，保证援建不断档。
- 回归：cross-shard-build 新增 5 组（RCL<3 不转 worker/援建任意工地、RCL<3 不 COMPLETE 持续派、
  RCL3 才 COMPLETE、配置丢失恢复、lowLevel 闸+claimRoom 持久化源码断言）；既有「spawn 建成转
  worker」「完成后重启不重用收据槽」两用例改为 RCL3 模拟完成；claim-bootstrap-entry mock 补
  room.memory（生产恒有）。85 测试全绿，audit 77/213。
- 部署后需对 E51S29 恢复援建配置并写 crossShardBootstrap 标记（E41S29 配置仍在）。

## v0.78.268 — 援建等满配体型 + 默认虫洞改 E40S30

- 援建孵化优先满配 50 部件 worker：源房容量供得起 3000 但当前能量暂时不足时，按住请求等能量回满（mission 每 5 tick 重试），不再立即缩小体型；请求 15 分钟窗口的最后 5 分钟才回退到最大可负担体型，保证建设不卡死。容量本就不足 3000 的低本房不等待，直接派最大可负担体型。
- 跨 shard 占领默认路径改为 shard3 E40S30(14,8) 虫洞直达 shard2（落地 E40S30(30,37)），用于接下来占领 E41S29；E51S29 已冻结的 E50S30 建设路径不受影响。落地后由 goTo 自动寻路到目标控制器。
- 回归覆盖：能量暂缺时按住请求、截止临近回退缩放体型、能量充足直接满配、低容量房不等待；claim bootstrap 默认路径断言更新为 E40S30。

## v0.78.267 — 跨 shard 援建优先 50 部件大体型

- 援建优先使用 WORK10/CARRY15/MOVE25 的 50 部件 worker，造价 3000 energy、载荷 750，满载仍保持平原一格一 tick 的移动配比。
- 源 shard 按实际可用能量、当 tick 剩余孵化预算和房间容量选取尽可能大的体型。预算不足时缩小体型，旧版请求携带的小体型不会限制新 worker。
- 以 350 tick 的孵化与在途提前量补员。旧 worker 继续施工，在途 worker 仍占用接班配额，避免寿命末期才开始孵化，也防止重复派发。
- 回归覆盖满配 50 部件、预算与容量约束、低预算、旧请求升级体型、孵化失败重试，以及临近退役 worker 的提前换班。

## v0.78.266 — 跨 shard builder 满载后再往返施工

- 实查 E51S29 的 Spawn 工地已开始建设，但 worker 每次采到少量能量便切回施工。增加取能阶段，空手开始采集后装满再返回工地。
- 无能量可继续采集时使用已有载荷；控制器临近降级时仍立即用携带能量升级。保持 Spawn 优先、双源分工和 worker 完工交接。
- 回归覆盖部分载荷继续采集、满载切换建造及控制器紧急升级。

## v0.78.265 — 建设操作重新开始时隔离旧派工回执

- 在目标房的 worker 名额 ID 中加入操作时刻。房间完成建设后若再次开启建设，源 shard 保留的旧回执不会被误认为新 worker 已孵化。
- 现有在途名额 ID 保持有效，新增请求仍通过同一套回执和人数统计处理。
- 回归覆盖同一房间结束、再次启动后首个 worker 的名额 ID 不复用。

## v0.78.264 — 占领后自动建房与跨 shard 支援闭环

- 把跨 shard 建房模块同时接入 `main_mount`、主循环和上传清单。兼容当前 E51S29 的单房配置，并按房间保存后续建设操作。
- Claimer 的任务携带出兵 shard、出兵房和路径。下一 tick 确认控制器所有权后，先保存目标 shard 的建设配置，再通知源 shard 移除占领旗帜。
- 首个 Spawn 使用蓝图位置，复用占领模块的清障与建工地逻辑。规划失败节流重试，保留中立墙体。支援 worker 的请求和在途状态参与数量统计，出兵失败可重试。
- 支援 worker 进入目标房后本地取能、优先建 Spawn，并在控制器临近降级时补升级。Spawn 建成后转为本房 worker，保留寿命和所携资源，接续补能、孵化和扩建。
- 虫洞移动等待实际 shard 变化才确认跳转，避免移动被挡时提前弹出路径任务。兼容旧版末段索引与回程落点，并支持目标坐标为 0。
- 新增真实模块挂载、占领确认、自动配置、主循环派发的入口回归，并补充请求重试、蓝图、worker 交接和虫洞失败跳转测试。

## v0.78.263 — 跨 shard 建设阶段：spawn 工地 + 派 builder 修工地

- 新增 `strategy_buildCrossShard.js`（在**目标 shard** 上由 `Memory.crossShardBuild` 驱动，其它 shard 零开销）：
  - 目标房无 spawn ⇒ 一次性生成 structMap（复用 `ManagerAutoPlanner.computeRoom`）并走 `StrategyClaim.ensureConstructionSites` 建 spawn 工地；规划失败时绕 controller 螺旋找空位兜底。
  - 从 `originShard` 的 `spawnRoom` 派 `crossShardBuilder`（WORK6/CARRY6/MOVE12），任务链 `[buildCrossShardRoom, moveCrossShardByPath]`——任务栈**末尾先执行**，所以先跨虫洞再建造。路径复用 `StrategyClaimCrossShard.getPath()`（新增导出），不另存一份默认值。
  - 派车间隔用真实时间 8 分钟（工人在路上时目标 shard 看不到它），`builders` 满员停派，累计上限 6；spawn 建成后自动删除配置。
- 新增任务处理器 `buildCrossShardRoom`：无能量时到最近 source 采集（range 1），有能量时修最近的工地（range 3）；工地全完且 spawn 已建成 → 自杀收尾；工地被撤销但 spawn 未成 → 原地等待补建。
- `main.js`：`StrategyBuildCrossShard` 仅在存在 `Memory.crossShardBuild` 的 shard 上调用。
- 回归：`test/cross-shard-build.test.cjs`（工地创建/兜底、任务顺序与单段路径、8 分钟冷却、满员、完工摘配置、采集/建造/收尾、路径复用钉子）。

## v0.78.262 — 修复跨 shard 移动任务 index 死循环（claimer 原地不动）

- 现象：claimer 已跨到 shard2，但站在虫洞格上不动，claim 任务永远不执行。
- 根因：`moveCrossShardByPath` **每 tick 从 i=0 重扫**，用当前房间名把 `task.index` 无条件改回最后一个匹配的 waypoint。到达最后一段（其坐标就是对面回程虫洞格）后，index 在 `len-1 ↔ len` 之间反复横跳，`index==path.length` 永不成立 ⇒ 任务永不弹出。此外站在回程虫洞上时每 tick 还会把 creep memory 反向递回出发 shard（对端 mission 重试 5000 tick）。
- 修复：index 只向前推进（跨 shard 后匹配新 shard 的下一段），越过末段（`>= path.length`）立即弹任务；末段没有虫洞结构也视为到达；回程虫洞不再反向递 memory。
- 路径语义澄清：waypoint 是**出发侧虫洞**，最后一项的 destination 即目标 shard；默认路径改回单段 `shard3 E50S30(15,5)`（线上 `Memory.claimCrossShardPath` 的两段式也能正常工作，无需再改）。
- claim 成功后新增 `notifyClaimDone`：target shard 通过 InterShardMemory 通知出发 shard 执行 `removeFlag`，止住「源 shard 看不到目标房 ⇒ 每 300 tick 继续派 claimer」的循环。
- 回归：新增 `test/cross-shard-path.test.cjs`（末段推进/弹任务、中间跳递 memory、回程不反递、无虫洞落地、旧实现负对照、removeFlag 幂等）。

## v0.78.261 — 跨 shard claim 任务自带坐标（目标 shard 上没有旗子）

- 实测 shard2 claimer 卡死在 E50S30(15,5)。根因：`taskFlag` 只存旗子名，`claimRoom` 处理器在目标 shard 上通过 `Game.flags[obj.id]` 解析目标，而旗子只存在于源 shard（shard3）⇒ obj 为 undefined，处理器直接 return，永远不 claim。
- 修复：跨 shard claim 任务改为自带 `roomName/x/y`（`claimRoom` 处理器本就支持该路径），不再依赖目标 shard 的 Game.flags。顺带把 shard2 侧路径终点修正为回程虫洞 **(42,27)**（原写 15,5 是 shard3 侧坐标）。
- 之前卡住的 claimer 已通过控制台补丁任务链（移动作业指向 42,27，claim 任务带坐标）。
- 回归钉子：cross-shard claim 任务必须包含 `roomName: flag.pos.roomName` 与 `x: flag.pos.x`。

## v0.78.260 — 事故修复：移除自动 unlock（每 shard 每 100 tick 扣券）

- 事故：v0.78.258 的自动续 unlock 会**每次调用都扣一张券**（官方文档只写了 ERR_FULL 用于“已被订阅解锁”，实测非订阅账户重复调用仍扣券），且 tick 循环在**每个 shard 各跑一次** ⇒ 10 张券被连扣到 6 张（-4）。
- 已立即止血：shard3/shard2 的 `Memory._cpuUnlockTick` 锁到未来 1e9 tick；v0.78.260 起**彻底移除自动 unlock 调用**，仅保留满桶 `generatePixel()`。unlock 续期改为手动/监控触发（每次调用都会扣券，必须谨慎）。
- 影响：当前 6 张券 ≈ 6 天解锁；解锁仍有效（shard2 已获 250 CPU 分配、总量 270 说明解锁生效）。
- 回归钉子改为断言 main 中**不存在** `Game.cpu.unlock()`。

## v0.78.259 — CPU 分配落地 + unlock 续期冷却（防止等待期重复扣券）

- **CPU 分配**（用户 11-16）：解锁后总量 = 20 + GCL×10（GCL 25 → 270）。已执行 `Game.cpu.setShardLimits({ shard2: 250, shard3: 20 })`，实测生效：shard3 保持 20 CPU，shard2 获得 250（`Game.cpu.shardLimits` 已确认）。该方法有 12 小时冷却，后续调整需间隔。
- **unlock 续期冷却**：官方 unlock 生效最多需 5 分钟，等待期内每 100 tick 重复调用会**重复扣券**（实测 10 张被多扣 1 张，剩 8）。现在记录 `Memory._cpuUnlockTick`，仅当距上次成功超过 12,000 tick 才再次尝试；有效期内调用返回 ERR_FULL 不扣券，过期才续期。
- 满桶转 pixel 不变（每 100 tick 检查 `bucket >= 10000`）。
- 回归钉子更新：unlock 续期必须带冷却守卫。

## v0.78.258 — CPU 账户自动化：unlock 券自动续期 + bucket 满转 pixel

- 用户 11-16：跨 shard 前先激活 CPU unlock；多余的 CPU 在 bucket 满时转 pixel。主循环每 100 tick：
  - `Game.resources.cpuUnlock > 0` → 调用 `Game.cpu.unlock()`（24 小时/张；有效期内重复调用返回 ERR_FULL，不消耗券，因此可以无脑续期）；
  - `Game.cpu.bucket >= 10000` → `Game.cpu.generatePixel()`（10,000 bucket → 1 pixel）。
- 已手动执行一次 `Game.cpu.unlock()`（返回 OK，账户 10 张券，190M×10 买单已成交）。
- 注意：CPU/桶/段/Memory 都是 **每 shard 独立**；shard3 仍 20 CPU 上限，新 shard 的桶从满值开始，因此首次进入其他 shard 会立即产出 pixel。
- 回归：core-profile 增加两条钉子（unlock 续期、满桶转 pixel）。

## v0.78.257 — 跨 shard claim：路线可配置，默认走 E50S30 虫洞进 shard2

- 用户 11-16：开始向其他 shard 扩展，第一个目标房 **shard2:E51S29**，通过 **E50S30(15,5) 的跨 shard 虫洞**进入（同坐标对端虫洞；E50S30(27,22) 通往 shardX，忽略）。
- `strategy_claimCrossShard` 的路径改为 `Memory.claimCrossShardPath` 优先、内置默认值为 `shard3 E50S30(15,5) → shard2 E50S30(15,5)`；调整路线不必重传代码。mission 生成时读取一次。
- 机制不变：旗子 `claimCrossShard_<出兵 shard>_<出兵房>_<n>` 放在目标房名上 → 本 shard 出兵（默认 TOUGH15+MOVE16+CLAIM1）→ 沿路径踩虫洞（memory 经 InterShardMemory 递交目标 shard）→ 抵达后 `claimRoom` 占领。
- 使用前需开启 CPU 特性：`Memory.cpuFeatures.crossShard = true`、`Memory.cpuFeatures.claimCrossShard = true`（两者均为 opt-in）。
- 注意：shard3 仍然 20 CPU 上限；其他 shard 的 bucket/Memory 各自独立，段遥测/面板只覆盖 shard3。

## v0.78.256 — 全链核算修正：官方配方核实、可逆配方防循环、level 门槛修正

- 用户 11-12 指出采购利润表「绝对有问题」。核对官方 COMMODITIES（从官方文档 API 页提取，45 条）后确认两处硬错误：
  1. **T2+ 真实配方不是「10+10」**：高阶商品大量使用 oxidant / reductant / purifier / ghodium_melt / composite / crystal / liquid 等昂贵原料（例：switch ×5 = wire×40 + oxidant×95 + utrium_bar×35 + energy×20，冷却 70；circuit ×1 需 oxidant×115，冷却 800），漏算这些原料会把利润放大几十倍；
  2. **官方 COMMODITIES 里 bar↔矿物、energy↔battery 是互为配方的（可逆压缩）**，v0.78.255 的递归展开会在矿物与 bar 之间循环、成本变垃圾（guard 截断后数量也失真）。
- 修复：展开在**基础资源集**（U/L/K/Z/O/H/X/G + energy + ops + power）处终止，并加环检测（触发 guard 即整链作废）；官方 `level` 从 1 开始，扫描门槛由 `level ≥ 2` 修正为 `level ≥ 1`（不再漏掉 switch/tube/phlegm/concentrate 这些一级商品链）。
- 用官方配方重算：当前盘口 + 我们的挂单价 + 双边 5% 费 + 每级 ops + CPU 10% 下，**没有任何一条链达到 1000%**——最佳链为 microchip 608%（wire）、tube 519%（alloy）、fixtures 408%、spirit 314%（condensate）、transistor 217%、circuit 202%、frame 185%、extract 150%、concentrate 128%；cell 的最优链为负（phlegm -10%）。因此 1000% 门槛下不会新建 T0/T1 买单；已有单保持不动（不追价、不重挂）。
- 新增回归：可逆配方（bar↔矿物、energy↔battery）必须在基础资源处终止、成本只算一次；环检测触发即标记缺价。

## v0.78.255 — T0/T1 采购改为完整生产链核算（T2→T6，含每级 ops 与 CPU 加成）

- 用户 11-12：不能只看原料自产成本，要看**合成高级商品（T3/T4/T5…）的整条链利润**。扫货不再按「单步配方」评估，而是对每个终端商品（level ≥ 2）递归展开整条链到可采购的 T0/T1 原料：
  - 链上**每一级**的 ops、原料、能量成本全部计入（不只最终产品那一级）；
  - 收入取保守价 `min(最高买价, 历史均价)` 并扣 5% 卖出费，原料成本含 5% 买入费；
  - T0/T1 原料的采购上限由**整条链**的利润反推，取所有达标链的最高上限（再受按资源硬上限约束，如 alloy ≤ 10）。
- **CPU 开销**：新增 `chainCpuPremium`（默认按链成本 10%，可用 `Memory.marketSettings.chainCpuPremium` 覆盖），把工厂/搬运/反应的 CPU 消耗计入成本，利润不够就不买。
- 缺价原料：链上存在无历史价的原料时直接跳过该链，避免按 0 成本高估利润。
- 保持 0.78.254 的规则：只买 T0/T1、利润门槛 1000%（利润/成本）、不追价不重挂、alloy 硬顶 10。
- 新增回归：多级链展开（T3 → T2 → T1）的 T0/T1 数量与逐级 ops 汇总、CPU 加成默认值。

## v0.78.254 — T0/T1 扫货定稿：不追价不重挂、alloy 硬顶 10、成本含费收入取保守价

- **不追价、不反复重挂**（用户 11-12）：已有买单即使被市场买价超越也不动；只有现价**超过硬上限**时才一次性撤单重挂到上限（纠偏一次，之后不再动）。大单每次重挂付 5% 创建费，与 1,500 量级的小单打费用战在结构上不划算（我们的重挂费是对方的 ~33 倍）。
- **按资源硬上限** `commodityBuyCap`：默认 `{ alloy: 10 }`（用户指定 alloy 出价不得超过 10），可用 `Memory.marketSettings.commodityBuyCap` 覆盖/扩展。alloy 当前 126.552 的单会在下次扫描被纠偏到 10。
- **成本口径进一步收紧**（用户 11-12：成本要足够低、利润足够高）：
  - 原料成本 ×1.05（买入 5% 市场费）+ ops；
  - 收入取 `min(当前最高买价, 历史均价)`（防止一笔 1,500 量的薄盘假价放大利润），再 ×0.95（卖出 5% 市场费）；
  - 利润率门槛保持 1000%（利润/成本），新单链上限相应按含费收入/成本重算。
- 回归更新：不追价（被超越返回 none）、超上限纠偏一次、alloy 默认上限 10、双边费用与保守收入口径、竞争性追价分支必须不存在（负向钉子）。

## v0.78.253 — 同上，但换成**零额外 CPU** 的修法（0.78.252 的「不套缓冲」不划算）

- 0.78.252 的做法是「反应周期为奇数时不走 2 tick 缓冲，每 tick 都评估状态机」。
  逻辑正确（测试 4 条全绿），但拿线上 CPU 一算不划算：`used` 长期 18.4~20（limit 20）、
  `bucket` 7,194~8,387 贴着 `bucket<8000` 的闸门，而这条修法会在 5 个正在跑奇数周期反应
  的房（E41S32/E48S41/E49S31/E53S21 跑 LH=15、E59S38 跑 G=5）每 tick 多花 12 次
  `map + getObjectById`。**为 1 tick 的时效多付常驻 CPU 是错的取舍。**
- 改成动触发窗口而不是动缓冲：判据从
  `(Game.time+hashCode) % REACTION_TIME[res] == 0` 放宽到 `余数 <= 1`。
  被缓冲跳过的那一 tick 的下一个放行 tick，余数**恰好是 1**（RT=5、hash=1 时 t=4 触发点
  被跳过，t=5 余数 1），于是补跑一次；偶数 RT 下余数 1 是奇数，永远不可能落在放行的
  偶数 tick 上 ⇒ **偶数周期行为一个字节不变**。代价只有 1 tick 延迟（分钟级反应无感），
  CPU 与改前完全相同。
- 回归：`test/lab-reaction-parity-buffer.test.cjs` 同步改判据 —— ①RT=5 仍须 12 次
  （**负对照实测**：把判据换回 `== 0` 立刻 6≠12 判红）；②RT=10 仍 6 次；③偶数周期下
  缓冲必须还在（死 id 在奇数奇偶那一 tick 不许进状态机）；④RT=5 时 t=4 留在 reacting、
  t=5 必须补跑（stat=clear），这是「容差窗口」的定点对照。82 测试 + audit 77/212 全绿。

## v0.78.252 — 实验室 2 tick 缓冲把奇数周期反应打成半速（T3 化合物主链条）★ 修法已被 0.78.253 取代

- 现场（2026-11-15 21:xx 巡检）：脚本两档皆空、深探 8 组全否证（PB 掉速 630/1,800 per tick
  均大于剩余所需、外矿双采样在流、0 死任务 id/0 孤儿/0 死站台引用、降级余量 150k~194k）。
  顺手核 `REACTION_TIME` 才发现这条口径问题：**12 个反应的周期是奇数**
  （G/ZK/UL/LHO2/ZHO2/UHO2/KHO2/UH2O/KH2O = 5、LH/GH2O = 15、XLH2O = 65），
  正好覆盖 T3 化合物的主链条，而它们的实际触发频率只有设计值的一半。
- 根因：`StationLab.exec` 为了把 12 次 `getObjectById` 省一半，在反应分支入口挡了
  `(Game.time + room.hashCode()) % 2 != 0 → return`；真正的触发判据在下游是
  `(Game.time + hashCode) % REACTION_TIME[res] == 0`。RT 为偶数时任何倍数都是偶数，
  永远撞不上这条缓冲（行为正确）；**RT 为奇数时，每 2*RT 里必有一半的触发点落在被跳过的
  奇偶上** ⇒ 反应按 2*RT 跑。与 MEMORY 第 3 条「同一决策的两层阈值必须同源」同型：
  两条闸门各写各的周期，乘起来就成了 2 倍周期。
- 修：反应周期为奇数时不套缓冲（每 tick 都评估状态机）；偶数周期一个字节不变。
  多出来的开销落在「正在跑奇数周期反应」的房（线上实测 5 个），约 12 次
  map + `getObjectById` / tick —— 在 `used` 贴着 limit 20 的当下并不划算，见 v0.78.253。
  不动任何 spawn / 编制 / 能量路由（红线：谁优先吃 spawn 一律不动）。
- 回归：新增 `test/lab-reaction-parity-buffer.test.cjs`，vm 加载整个 `station_lab.js`、
  用真状态机做**行为**断言 4 条：①RT=5（G）60 tick 内 `runReaction` 必须调 **12** 次；
  ②RT=10（GH）仍是 6 次（触发窗口本来就是这个数，修法不许改）；③偶数周期 + centerLab
  死 id ⇒ 奇数奇偶那一 tick 必须**被缓冲挡住**（stat 留在 reacting）⇒ 证明缓冲没被拆掉；
  ④奇数周期 + 同一个死 id ⇒ 那一 tick 必须已经跑过（stat=clear），这是 ① 的定点对照。
  **负对照**实测：把入口换回旧的一行闸，用例 ① 立刻 0≠12 判红；恢复即绿。82 测试全绿。

## v0.78.251 — 外矿搬运改绑补上反方向：容器顶格把 keeper 顶死时，车才换边

- 现场（2026-11-15 16:2x 巡检，连续 3 次采样、跨度 445 tick）W26N59：
  矿点 (29,4) 容器 **2000/2000 一直满**、keeper 满仓站在容器上、源 2,680 → 2,940 → 3,000
  （回满 = 这面源 **100% 空转**）；同房矿点 (27,29) 容器 440 → 1,082 正常循环，
  1 只 1,600 容量的车往返这一侧。全账号外矿只这一面 `har` 旗，等于丢掉一半外矿产量。
- 根因：`harvestEnergyOuterCarry` 的动态改绑（0.78.225「carrier 有点不平衡」）只写了**一个方向**
  —— `storeEmpty()` 那一刻若「本矿点容器 < 400 而别的矿点 ≥ 800」才改绑。这只车静态绑定
  (27,29)，它每次空手时 (27,29) 都已经 ≥ 400 ⇒ 该分支**结构上不可达**；反方向的错位
  （别人顶格了、keeper 被满容器堵死）从来没有判据。MEMORY 第 3 条「闸门自锁」的又一实例。
- 修：触发条件做成双向，原方向一个字节不变 —— 本矿点 < 400 ⇒ 阈值仍是 800；
  本矿点 ≥ 400 但另一矿点 ≥ **1,900**（容器 2,000 的 95%，吸收 keeper 一个交接周期的抖动）
  ⇒ 才改绑到顶格那侧，并要求比本矿点 ≥ +200（防两侧都接近顶格时每趟来回倒腾）。
  改绑仍然只在 `storeEmpty()` 时发生、仍然走 `migrateOuterCarrierRegistration`，
  不改任何 spawn/编制/优先级 （红线：谁优先吃 spawn 一律不动）。
- 回归：新增 `test/outer-carry-overflow-rebalance.test.cjs`，用 vm 加载整个
  `station_sources.js` 做**行为**断言 5 条：①顶格 2000/本侧 700 必须换边且登记迁走；
  ②另一侧 1000（未顶格）不许动；③1900/2000 差距不足 200 不许动；④原方向
  （100/900）仍须换边；⑤两侧都没货（0/100）不许动。**负对照**把模块换回旧代码
  必须判红（实测 `'mineA' !== 'mineB'`）。81 测试 + audit 77/212 全绿。

## v0.78.250 — 满级房的 `Memory.stats.RCL` 不再冻结在 99.99%（14 房全 RCL8 时暴露）

- 现场（2026-11-15 07:5x 巡检）：14 个自有房**全部 RCL8**（W26N58 本轮刚满级，
  `controller.progress=0`、降级余量 198,628）。探针读 `Memory.stats.RCL` 拿到的是
  **14 条 99.99x%** 的僵尸数据 —— 看板 `renderRooms()` 直接拿它画进度条、且只在
  `p >= 99.99` 时才显示「RCL 满」⇒ 13 个满级房永远显示「99.99% 差一点」。
- 根因：`main.js` 的统计把 `level < 8` 塞在 **filter** 里（只统计还能升级的房），
  但随后的清理循环只删「不再属于我的房」。于是房间一旦满级就**不再被写、也不会被删**，
  最后一次 sub-100 的旧值永久冻结。这不是显示瑕疵：巡检/看板都读同一份
  `Memory.stats.RCL`，「已经满级」这个事实在数据里根本不存在。
- 修：filter 只按 `e.my`，写入端用三元 `room.level >= 8 ? 100 : progress/progressTotal*100`。
  RCL8 的 `progressTotal` 是 0，裸除法会写出 NaN，所以三元不是冗余保护而是必须。
  下游 `renderRooms()` 已有的 `capped = p >= 99.99 → "RCL 满"` 分支正好接住 100。
- 回归：新增 `test/rcl-stats-maxed.test.cjs` —— 剥行/块注释后断言写入端点带 `? 100 :`
  且 filter 里没有 `level < 8`；**负对照**把源码换回旧写法必须判红、换成裸除法必须被拦下、
  注释里出现旧写法不许误判。`check-status.py --selftest` 同步扩 3 条（RCL8 不判进度速率 /
  不许报停滞 / RCL7→8 仍记换级），全绿。
- 说明：本版**只改观测口径**，不动任何能量/孵化/搬运决策。

## v0.78.249 — CPU batch-2 低风险三项：carrying 扫描房级缓存 + keeper link2 条件查询 + observer 脏写守卫

- 背景（2026-11-13 CPU 分析）：均值 ~18.4/上限 20，bucket 稳 ~5000（真实均值贴近上限），
  unitTasks ~10（keeper 3.66 + carrier 3.30 占 65%），rooms ~6.2。审查 P2 清单逐条核实后，
  本批只做**可证等价**的三项（lodash find/sum 税属中风险，另批审计）：
  1. **carryEnergyAuto 房级 tick 缓存**（P2-5，prototype_creep.js）：原来每只空车每 tick
     对每个源重做 getObjectById + 建候选数组，同房 5-10 只车完全重复。改房级 tick 缓存
     原始库存列表（引擎 store 同 tick 内不变，读一次与每爬读逐例等价）；各车仍按自己的
     room.used / terminalReserve 过滤排序，选择结果不变。缓存只读共享，排序在每车新数组上。
  2. **keeper link2 条件查询**（station_sources.js harvestEnergyKeeper）：link2 只可能在
     「主 link 缺失」或「主 link 能量 ==800 且比 link2 多」时被选用（选择条件本身要求 ==800），
     主 link 不满时那次 getObjectById 是白查 —— 条件化跳过。双 link 房每 tick 省 1 次查询。
  3. **observer watchRoom 脏写守卫**（P2-10，station_observer.js）：原来每次调用无条件赋值
     Memory.observerWatch（值没变也写），每 tick 标脏整份 Memory；改只在创建时写。
- **核实后不做**：P2-8 hasActiveBodypart 已有 `_hasMovePart` 每爬每 tick 一次缓存，且健康
  身体从尾部 1-3 次迭代即短路返回，审查「每次 moveTo 全量扫」的前提已过时；P2-2 dontPullMe、
  P2-3 register 回写、P2-1 rest/ops 克隆均已在 earlier 批次修掉。
- 回归：新增 `cpu-batch2-equivalence`（新旧实现随机布局差分 500 轮 / 缓存 tick 失效 /
  预约与 allowStorage 语义不变 / link2 三态选择等价 / watchRoom 存在即不写 / 变异负对照）；
  既有 78 测试全绿，audit 77/212。
- **监测基线（部署前，tick ~84264100，cpuModuleTelemetry samples 23738）**：
  roles avg：harvestEnergyKeeper 3.662 / carrier 3.296 / outerHarvestEnergyCarrier 1.177 /
  power:OPF 1.163 / upgrader 0.882；phases：unitTasks ~10.87 / rooms ~5.88；
  last1000 avg 18.41 overLimit 185/1000。验收口径：部署后 24-48h 同 schema 对比
  carrier / harvestEnergyKeeper 均值与 overLimit 率（预期 carrier 降幅最明显）。

## v0.78.248 — 回避 W31N59（Daozen RCL8 塔房），deposit 队伍不再走最短路送死

- **根因**：`avoidRooms`（BetterMove 的「永不踏入」名单）是一份手写常量，漏了 W31N59。而
  `strategy_deposits` 的跨房走位只靠 `moveTo(flag)`，路线完全由 `routeCallback` 按这份名单裁剪
  —— 名单缺房就等于没人拦。W31N55 → W31N60 的**最短路必经** W31N59（Daozen 的 RCL8 房，
  2 座塔 + 42 面墙/rampart），进去就是死。
- **线上实证**（11-13 shard3）：W31N59 内 3 座我方墓碑 —— 2 只 `harDeposits`（22WORK/6CARRY/22MOVE）
  + 1 只 `carrierDeposits`（23CARRY/23MOVE），全部停在 (17,48) 南入口，墓碑 ttd 167/176/189
  ⇒ 同批团灭；`deposit_W31N55_W31N60_22_33`（silicon、`lastCooldown` 0、`beAttackTime` 74 tick 前
  又刷新）⇒ 替换爬正在往同一个坑里走。单只采集爬 ≈ 3,600 能量，已白扔 ≈ 1.1 万能量。
- **修法**：把 `W31N59` 加进 `modules/超级移动优化hotfix 0.9.4.js` 的 `avoidRooms` 常量（发版后
  载入即生效，且代码更新会重置模块级 path 缓存 ⇒ 在途爬当 tick 重算路线）。不改任何优先级、不动
  deposit 派兵节奏与门槛。
- **可达性已验证**：`Game.map.findRoute("W31N55","W31N60")` 原 5 房
  `W31N56,57,58,59,60`；回避后 7 房 `W31N56,57,58,W30N58,W30N59,W30N60,W31N60`（可达，多 2 房）。
- 回归：`test/deposit-route-avoid.test.cjs` —— 剥注释后解析 `avoidRooms` 字面量断言 W31N59 在列；
  负对照：① 只在注释里出现的 `W19N13` 不得被当成成员（防「剥注释」退化）；② deposit 目标房
  `W31N60` 不得被拉黑；③ 运行时 `Memory.betterMoveAvoidRooms` 追加通道与载入时建 map 必须保留。
  已验证「只留注释、删掉条目」时该测试按行为失败。

## v0.78.247 — PB 奶妈在任务结束后回主房回收（不再搁浅到老死）

- **根因**：`StrategyPowerBank.exec` 在 `powerBank` 被打掉/过期时 `flag.remove()`（唯一删旗路径）。活下来的
  `HealerPB` 从此 `Game.flags[task.flagName]` 为 undefined ⇒ `HealerPB` 里所有 `flag && ...` 条件全部短路 ⇒
  只剩结尾的 `heal(this)`，奶妈在外矿房**原地站到老死**。
- **线上实证**（11-13 E60S39）：`shard3_84237650_2`（PBer，boost 过）flag 已删、`memory.attacker` 已死、
  `task.id` 指向的 powerBank `getObjectById` = null、ttl 447、零位移；是全账号 55 条任务里**唯一**的死 id。
- **修法**：`HealerPB` 开头判任务旗 —— 旗没了 = 任务结束 ⇒ `popTask()` + `recycleCreep`（`recycleCreep` 自带跨房
  走位，ttl<700 时先 unboost，**回收化合物**）；没有主房可回时按 `AttackerPB` 的老做法 `suicide()`，不留永动闲爬。
- 与用户 10-10 的「任务要么不做、要么做完」一致：只是任务真的结束了（bank 没了）才回收，旗在时一路照旧
  （负对照测试锁死「旗还在时任务链不许被动」）。
- 回归：`test/pb-healer-orphan-recycle.test.cjs`（旗删 ⇒ 转 recycle 并当 tick 执行 / 无主房 ⇒ suicide /
  旗在 ⇒ 不动任务链 / 源码钉子：判旗必须在找敌对之前）。负对照已验：去掉修复后该测试按**行为**失败。

## v0.78.246 — T0/T1 扫货：门槛 1000%、成本计入 ops、只买 T0/T1 原料

- 用户 11-12：利润率门槛改为 **1000%**（利润 ≥ 成本 10 倍），`Memory.marketSettings.scanMarginPct` 可覆盖。
- 成本核算补全：`COMMODITIES.components` 只含原料与能量，**不含 ops**；现在按 `100/floor(1000/cooldown)` 计入每轮 ops 成本（按 ops 历史均价估值），避免高估利润。能量本来就在 components 里，一并计入。
- 明确购买范围：**只买 T0/T1 原料** —— T0 = silicon/metal/biomass/mist（deposit），T1 = wire/alloy/cell/condensate；switch/tube 等更高等级中间品不直接买入，由工厂合成。
- 已有买单的追价逻辑不变（盈亏平衡价内保持最高买价）；新单只在链利润率 ≥ 1000% 时建。
- 回归更新：默认 1000、利润/成本公式、成本预算公式、ops 计入成本四条钉子。

## v0.78.245 — T0/T1 扫货利润门槛改为 200%（利润/成本口径）

- 用户 11-12：50% 门槛太低，改为默认 **200%**（利润 ≥ 成本 2 倍），可用 `Memory.marketSettings.scanMarginPct` 覆盖。
- 同时把扫货的链利润率口径统一为**利润/成本**（`(revenue - totalCost) / totalCost * 100`），与 `StrategyMarketPrice.calculateAllCommoditiesProfit` 的 profitMargin 同源；新单成本上限相应改为 `revenue / (1 + marginPct%)`。原口径是「利润/收入」，200% 在该口径下不可达，两者不混用。
- 已有买单的追价逻辑不变：在盈亏平衡价以内持续保持全市场最高买价（0.78.244），不受新门槛影响。
- 回归新增三条口径钉子：默认 200、利润/成本公式、成本预算公式。

## v0.78.244 — 已有 T0/T1 买单持续保持最高买价（新单仍需利润达标）

- 0.78.243 的追价只发生在「链利润率仍 ≥ 门槛」时，链利润跌破门槛后已有买单不再维护——实测 shard3 alloy 单（E41S23 5.678×50,000）因此停在第二档，被 5.681 压 0.003。用户 11-12 指出：**没有挂卖单不代表没人卖，卖方会直接 deal 最高买价**，所以已有买单必须一直保持在最高档。
- 现在两条上限分开计算：
  - 新挂单：仍要求合成链利润率 ≥ `scanMarginPct`（默认 50%），上限 = 保持该利润率的原料最高价；
  - 已有买单：即使链利润跌破门槛，也在**盈亏平衡价**（利润率 0 的上限）以内追价，继续保持全市场最高买价（目标价仍为 max(竞争买价×1.02, 历史均价×0.9)，价差不足 2% 不重挂，避免 5% 创建费空烧）。
- 这样 alloy/wire/condensate 这类长期采购单不会因短期利润波动而失去头部位置；新资源仍只在利润足够时才建单。

## v0.78.243 — T0/T1 扫货：修复死节拍 + 动态追价（Alloy 等买不到的问题）

- **死节拍**：`scanUnderpricedCommodities` 内部用 `Game.time % 500 == 0` 限频，而 autoBuy 只在 `Game.time % 100 == 81` 被调用（main.js `shouldRun(100,19)`）⇒ 两个同余式互斥，**扫货代码自上线以来从未执行**，Alloy/wire/cell/condensate 等 T0/T1 买单从未挂出（与 autoBuyMineral 早年那个 bug 同类）。改为按 autoBuy 批次号 `Math.floor(Game.time/100) % 5 == 0`，每 500 tick 命中一次。
- **动态追价**：原实现只在「没有现存买单」时按 `max(最高买价×1.02, 历史均价×0.9)` 建单，挂出后永不重定价——被市场买价超越就永远排不上队。现在每次扫描对每个 T0/T1 原料：
  - 计算「链上限价」= 保持该合成链利润率 ≥ `scanMarginPct` 时的最高原料价（同一原料取多条链的最高上限）；
  - 目标价 = min(链上限, max(竞争买价×1.02, 历史均价×0.9))，竞争买价**排除自家单**（避免自己跟自己加价）；
  - 无单则建单；有单且目标价比现价高 2% 以上才撤单重挂——每次重挂付 5% 创建费，1% 级价差不足以覆盖费用；
  - 现价已高于链上限时不追（宁可等成交，不再加价亏损）。
- 修复后仍保持「只挂单不 deal」的既有策略（不让买方付跨房路费）；每 pass 处理本轮所有达标的 T0/T1 原料，不再受「每 pass 一单」限制。
- 新增回归 `market-reprice.test.cjs`：旧 `%500` 门与 autoBuy 偏移互斥（负对照）、新节拍每 500 tick 命中、建单/追价/不重挂/链上限夹价四类决策。

## v0.78.242 — 外矿 keeper 补上「容器满就停手」闸（主房 0.78.234 那条的遗漏）

- **现场（2026-11-12 巡检，W26N59）**：矿点 (29,5) 容器 `2000/2000` 顶满的三次采样
  （tick 84215307/315/323）期间，源 (29,4) 仍以 **10.3/tick** 下降（584→296/28 tick），
  同格地面堆 2,728→2,840 稳定上涨；空车补员此时在别的矿点，容器要等下一趟才被抽走。
  ⇒ 这一段时间的产量**全部掉在地上按 0.5%/tick 衰减**。
- **根因**：0.78.234 的 `harvestSinkFree` 闸只加在 `harvestEnergyKeeper`（主房），
  `harvestEnergyOuterKeeper` 一直是「源够肥就无条件 harvest」。keeper 站在矿点容器上
  挖矿时产出先落进脚下容器，容器顶满就直接掉地 —— 与 E53S21 那次是同一个形态。
  MEMORY 里「外矿 keeper 不需要 sink 闸」的旧结论来自一次源能量**本来就不动**的采样
  （源低于再生速率线，`(energy+100)/capacity > ticksToRegeneration/300` 恒假，
  根本没走到 harvest），不是「满仓被 ERR_FULL 挡住」。
- **改法**：外矿 keeper 加同一语义的闸 —— 自己身上有余量、或脚下容器有余量，任一成立
  才挖；两处全满就停手（源里的能量留着不会烂，容器被抽空后自动恢复）。
  **不判 link**：外矿房没有 `stationUpgrade` 记忆，link 永不转出，把「link 没满」算成
  sink 等于恒真（W26N59 三个 link 常年 0 能量且从不接收）。顺带给 `source` 补了
  空值守卫（原来 `source.energy` 在矿点对象丢失时会每 tick 抛 TypeError）。
- **未改**：harvest 的节流节奏、`ticksToLive % 7 < 2` 的捡拾/维修旁路、任何 spawn 优先级。
- **回归**：新增 `outer-keeper-sink`（6 组：满容器满仓**必须不挖** / 容器有余量照挖 /
  自己有余量照挖 / 无容器不锁死 / 源太瘦仍不挖 / 满容器下维修照跑）；
  **剥掉闸的变异负对照已验证**（第一组如实失败）；75 个测试 + core task audit
  （77 任务 / 212 handler）全绿。

## v0.78.241 — OP_STORAGE 容量悬崖：付不起就不挂任务 + OP_SPAWN 让出预算 + 阈值同源

- **现场（2026-11-12 巡检「必须处理」）**：W31N55 storage `4,741,167 / 1,000,000`，
  `getFreeCapacity()` = **-3,741,167** —— 效果过期后容量从 5M 掉回基础 1M，仓里 4.7M
  资源（7 种 T3 强化化合物 + 33854 power）不会消失，于是整仓**再也进不了货**。
  该房唯一的 PC `P7` 只有 46~52 ops，而 `usePower(PWR_OPERATE_STORAGE)` 成本是 **100**。
- **根因（两层）**：
  1. `needOpStorage` 只看「用满 95 万 + 效果快没了」，**不看付不付得起**。OpStorage 对
     `ERR_NOT_ENOUGH_RESOURCES` 是弹栈 → 每 3 tick 挂一次、下一 tick 必然失败弹掉，
     PC 整个周期耗在这条注定失败的重试上（实测 tasks 恒空）。
  2. 同一个决策有两个阈值：`strategy_GCLRoom` 写的是「storage **能量** > 90 万 + ops >= 100」，
     `needOpStorage` 写的是「**已用容量** > 95 万」。对 T3 储备房（能量 14 万、化合物 4.7M）
     第一套**恒假** ⇒ 断档后再没人扩容量 = 自锁。
- **改法**：
  - `needOpStorage` 增加 `store[ops] >= POWER_INFO[PWR_OPERATE_STORAGE].ops` 的前置检查；
    拦掉后 PC 继续用 `GENERATE_OPS` 自产（4 级 6 点 / 50 tick），攒够 100 自动重开闸。
  - 新增 `storageOnCapacityCliff()`（`getUsedCapacity() > OPS_STORAGE_CLIFF_CNT=950000`），
    `needOpSpawn` 在悬崖边上要求 `200 + 100`：一次 OP_SPAWN 花掉的 100 ops ≈ 该 PC
    900 tick 的全部收入，换来的只是孵化提速 10~40%，不能挤掉容量悬崖的刷新预算。
  - `strategy_GCLRoom` 的 OP_STORAGE 分支改为复用 `pc.needOpStorage(room.storage)`，
    删掉「能量 > 90 万 / ops >= 100」两处重复判据。
- **未改**：`needOpPowerSpawn`（用户指定的烧 power 链，另有 400 ops + 600 库存双重门槛）、
  任何 spawn / 外矿的优先级顺序。
- **回归**：新增 `op-storage-cliff`（付不起拦停 / 边界 100 / 无悬崖不放宽 / **剥掉判据的
  变异负对照** / 95 万只出现一次 / OP_SPAWN 预留 250-300 边界 / GCL 旧阈值已删），
  74 个测试 + core task audit（77 任务 / 212 handler）全绿。
- 待决策（沿用）：W31N55 缺 ops 的**供给**问题本身没修 —— 该房 terminal ops=0，而
  `RESOURCE_OPS=3000` 的平衡阀要求发送端 terminal 满格且运费够，实测没发过来。
  要不要给 OPF 房做一条「PC 施法预算」专用补 ops 线（powerSpawn.process 或定向 send），
  属于战略选择，先报用户。

## v0.78.240 — RoomVisual 缓存按 tick 失效 + MODULES.tsv 重新生成（两项低风险清理）

- **helper_visual.getRoomVisual 跨 tick 静默不渲染**（CODE_REVIEW 4-2  flagged，9 月审查遗留）：
  `roomMap` 是模块级永久缓存，`new RoomVisual(...)` 只在房间名第一次出现时创建。引擎的
  RoomVisual 只收集**创建当 tick** 的绘制指令，复用上一 tick 的实例画什么都不显示 ⇒
  每个房间第一次之后的塔伤面板 / showText / showLine / showPath 全部静默失效。
  目前线上 `cpuFeatures.visual=false` 所以休眠，一开可视化就会踩到。
  改法：缓存按 tick 失效（`roomMapTick !== Game.time` 时重建）——同 tick 复用省 CPU，
  跨 tick 重建保渲染。showRoomStructures 本来就每次 new，不受影响。
- **MODULES.tsv 过期**（同审查条目）：原索引是 7 月快照，列着磁盘/线上都不存在的
  `调用栈分析器.js`，缺 helper_consoleLogger / helper_consoleDashboard / helper_telemetrySegment
  等新模块。按当前部署 payload（73 模块，与线上 default 分支一致）重新生成，
  口径沿用「模块名 + 部署内容长度」，WASM 二进制模块按 binary 串长度计。
- 回归：新增 `visual-room-cache`（同 tick 复用 / 跨 tick 重建 / 对象与房名归一 /
  showText 端到端 / 永久缓存变异负对照）；72 个既有测试全绿。
- 运行时影响面：visual 开关关闭时零行为变化；开启后可视化恢复渲染。TSV 纯文档。

## v0.78.239 — 外矿运力动态平衡：修路编制按工地派 + 在途车占编制（5 只车对 2 只需求）

- 现场（2026-11-12，用户报「外矿运力过剩」）：W26N58 → W26N59 两个矿点，运输需求按公式
  `ceil(pathTime×2×产出/50)` = 32 + 26 = 58 CARRY ≈ **2 只** 32 CARRY 的车；实际车队 **5 只**
  （160 CARRY，全是 2WORK+32CARRY 修路体型）。容器 272/360 近空、地面无掉落、源 1592/2024 健康
  —— 车在等货，不是货等车。`__outerWhy=noFreeSpawn` 说明补员还在试图加车。
- 根因两条，都在 `trySpawnOuterHarCarrier` 的修路分支：
  1. **编制盲点**：`builderCnt < OUTER_ROAD_BUILDER_CNT(2)` 只数已登记（carryCreeps）且寿命够的
     WORK 车。登记发生在爬抵达矿房执行任务时，而孵化 150 tick + 赶路 ~80 tick 的窗口里新车不可见
     ⇒ 每个 economy pass 都判「不足 2」继续派。2026-10-30 给运输路径修过的「在途扣减」
     （`roomCarriers` 按 headTask 目标矿点折算）这条分支漏了。
  2. **阈值不同源**（MEMORY 第 3 条）：修路编制拿 `outerRoadComplete`（50% 血线）当判据，而沿途
     维修的触发线是 25%（前瞻）/90%（本格）。路线 95% 完工、只剩主房出口 3~4 个高流量格落在
     26~47% 衰减带、**没有任何工地**时，roadComplete 恒假 ⇒ 每矿点永久要 2 只专职修路爬。
     而这些衰减格本来就有在岗 WORK 车沿途修（运输补员的体型选择保证每矿点 ≥1 只 WORK）。
- 改法（阈值、运输需求公式、让位闸、优先级一律未动）：
  1. 新增 `outerRoadSiteCount(data)`：只数缓存路线路点格上的 road 工地（与 nearestOuterRoadSite
     同口径）；任一路线房无视野返回 -1，调用方退回旧判据，盲飞行为不变。
  2. 修路编制 `builderNeed = 有工地 ? OUTER_ROAD_BUILDER_CNT : 0`；`builderCnt` 增加在途/在孵
     WORK 车计数（headTask 目标矿点键，与运输路径在途扣减同源）。
  3. 运输补员的体型选择 `carrierBuildCreep` 同样把在途 WORK 车算作「已有修路覆盖」，
     有 WORK 在途时造普通体型，不再重复造修路体型。
- 收敛路径：不杀在役车（避免浪费已投孵化能量），超编车自然老死、补员只按真实缺口派 ⇒
  车队在 ≤1500 tick 内收敛到运输需求（~2 只，每矿点 ≥1 只 WORK 负责沿途修路）。
  路格烂穿出现工地时编制自动恢复 2 只/矿点，修完即回落 —— 自纠正闭环。
- 回归：新增 `outer-builder-balance`（无工地不派专职修路爬 / 有工地恢复编制 / 在途 WORK 占编制 /
  在途 WORK 使运输补员造普通体型 / 无视野退回旧判据 / 负对照逐条验证）；71 个既有测试全绿。

## v0.78.238 — 无 OPERATE_POWER 效果时复位烧制窗口状态（powerBurning / powerBurnCredit 残值）

- `tryProcessPower` 的 `!fx0` 分支（没有 OPERATE_POWER 效果 ⇒ 按普通速率烧）直接 `return`，从不清理**只在 `fx` 分支里写**的 `Memory.marketSettings.powerBurning` / `powerBurnCredit`。效果一过期，这两个值就永久挂在 Memory 里。
- 现场（2026-11-11 21:00，`check-status` 两档全绿之后的深探）：13 个 powerSpawn **一个效果都没有**，Memory 仍是 `powerBurning=true, powerBurnCredit=8112`。
- 两个后果都正好抵消这套闸的设计意图：
  1. `generatorFillPowerSpawnTask` 的 `wantBurn` 吃 `!!msC.powerBurning` ⇒ 试点房（W32N56）永远走「30k 就灌料」分支，哪怕它此刻不被授权烧（storage < 15 万开闸线）；
  2. 下一个窗口开局 credit 已有 8,112（≈32 发满速）⇒ 「把一次效果摊到整个 duration」的配速在最需要它的时刻失效，一开窗就按满速抽水。
- 改法只清状态：`!fx0` 分支入口先 `ms.powerBurning = false; ms.powerBurnCredit = 0;`，且放在**所有** return 之前（含 `powerSpawnOtherRooms=false` 的房 —— 状态属于窗口、不属于房）。阈值、配速公式、开闸线、试点房分支一律未动。
- 一致性：真实窗口内 `tryProcessPower` 先跑并置 `powerBurning=true`，`wantBurn` 随后才读，所以 10 万~15 万恢复带内的试点房照旧灌料；窗口外残值不再有权开闸。
- 回归：`power-spawn-burn` 新增 3 组（无效果必须复位 / 关闭开关的房也要复位 / 新窗口首 tick 不许沿用旧 credit 满速），`power-spawn-fill-gate` ④ 改为真实效果窗口、新增 ⑥ 残值负对照；去掉这两行复位，三处用例如实失败（已逐条验证）。71 测试 + audit 77/211 全绿。

## v0.78.237 — powerSpawn 灌料闸的 power 下限与烧制侧同源（0.78.229 漏掉的那一半）

- 0.78.229 只统一了**能量**口径（灌料 17 万 / 烧制 15 万 → 同一个 `openC`），power 口径仍留叉子：灌料要「全房 power > 1000」，而 `tryProcessPower` 只要 `> powerSpawnLow`（默认 100）、`StrategyHighLevel.processPowerSpawn`（第二条烧制路径）只要 ps 里有 ≥1 power。
- 后果：storage ≥ 15 万而全房 power 落在 1~1000 的房「被烧、不给补」——ps 的 100 power 库存 100 tick 烧空后 `processPower` 恒 ERR，5,000 能量缓冲一起晾在泵里，直到全房 power 重新 > 1000 才解冻。
- 现场（2026-11-11 19:50）：W32N56 6,079 / W33N55 6,048 / W34N52 6,001 / W33N53 5,953 power，四房都在往下烧，掉进 1000 以下只是时间问题。
- 改法只把 `fillGate` clause1 的 power 下限 `> 1000` 降为 `> 0`（有 power 就灌），能量闸、`powerSpawnLow`、`powerSpawnOpenEnergy`、试点房分支与烧制节奏一律未动。
- 回归：`power-spawn-fill-gate` 新增三组 —— storage 20 万 + power 500 必须有补料任务、power 0 必须空表（行为负对照）、源码断言 clause1 不许再出现 `powerCnt > 1000`；退回旧门槛时用例 ⑥ 如实失败，已逐条验证。

## v0.78.236 — RawMemory 段遥测镜像，Grafana Cloud 直读无需本地进程

- 新增 `helper_telemetrySegment`：每 10 tick 把运行遥测写入 RawMemory 段 90，供 Grafana Cloud 的 Infinity 数据源直接读取 `/api/user/memory-segment`（Memory API 全量 gz 压缩，Infinity 无法解压；段接口返回原始字符串）。
- 段内容：`latest` 快照（tick、CPU/均值、bucket、爬数/power creep、错误数、GCL/GPL 百分比与等级、阶段/角色/分房 CPU、storage+terminal+factory+lab 资源汇总）+ `rows` 环形历史（600 行 × 7 列，约 6000 tick）。
- 成本控制：只在 `Game.time % 10 == 0` 写入，整段约 30-40KB；资源汇总只扫核心库存建筑；写段异常全部吞掉，不影响主循环。首个 tick 先 `setActiveSegments([90])`，避免首周期丢写。
- 新增回归：段激活时机、10 tick 节奏、latest 字段与资源聚合、环形上限裁剪、global 重置后从段恢复、异常不冒泡。
- 面板侧：Grafana Cloud 仪表盘改用 Infinity 直读段数据（本地面板进程仅作参考，可停用）。

## v0.78.235 — CPU 第一批：可证等价减负 + keeper 工地查表

- 任务栈访问器（headTask/lastTask/lastTaskObj/headTaskObj/headTaskFlag）与数组 head/last 改直接下标，空栈/稀疏/含假值元素与 lodash 语义逐例一致；find/sum/contains 覆盖本批未动（动态谓词/thisArg/稀疏审计未完成）。
- PC 策略每 pass 只求值一次 `StationFactory.needPower`（纯读；会改任务栈的停车抢占分支要么提前 return 要么不进 isFree 链，复用安全），停车抢占顺序保留；needOpTower 与 PC 待命敌情改用房级 tick 缓存 `getHostileCreeps`，敌对 PowerCreep 仍单独查询。
- registerStationSources / registerStationSourcesDefenseOutRoom 的三次 headTask() 合为局部变量，空栈抛错语义不变。
- 极致建筑缓存的 resolved map 与 Hub 复用 `room.getStructures()` tick 缓存，不再自行 find(FIND_STRUCTURES)；structure-cache 测试夹具按生产契约补 getStructures。
- 外矿修路爬非边界格不再做全路径边界扫描（core-profile 锁定字面量 `this.pos.isBorder() && borderIndex.dist == 0` 原样保留）。
- keeper 工地查找改每房每 tick「tile→最早列表序号」索引，O(9) 邻格查表替代无邻接工地时每 tick 的全房 `.find(isNearTo)`；多工地/同格/房间边缘均取列表最早者，与 .find 完全同果；keeperCsId 值变才写，9 tick 重扫节奏与 build>修容器>修 link 优先级不变。
- 新增 cpu-batch1-equivalence 与 keeper-site-index 两组回归：旧/新实现同输入差分（含 500 轮随机布局）、扫描计数、逐项负对照（改回旧实现或破坏排序必须 fail，已逐条验证）。70 测试全过，audit 77 生成点/211 处理器。
- 收益为方向性估计，待上线后按同 schema 同 startTick 的 24-48h 遥测增量核验（见 qoder.md v2 验收口径）。

## v0.78.234 — 主房 keeper 满仓无处倒料时停手，不再把矿倒在地上衰减

- 主房 keeper 站在矿点容器上挖矿时，自己满仓后的溢出先进脚下容器，容器也满就直接掉在地上衰减。RCL8 房 0 只 upgrader 时 link 链条是死胡同（升级 link 没人抽 → hub link 永不清空 → 矿点 link 恒 800），容器一旦被顶满，此后每 tick 的产量都是纯损失：E53S21 容器 2000/2000 + link 800/800 时地面 26/tick 稳定上涨。
- 新判据只看当 tick 的溢出有没有地方去：自己身上有余量、矿点 link 没满、或脚下容器还有余量，任一成立就照常挖；三处全满才停手。源里的能量留着不会烂，容器或 link 被抽空后自动恢复。
- 采矿节奏、link 转出、容器取货、建设维修优先级与 bucket 降频一律未动；回归新增四组闸门用例（饱和停手 + 三种单出口仍挖），并带「去掉闸门即失败」的负对照。

## v0.78.233 — 主房搬运与采矿减负，PB 历史强化常驻

- PB 历史遇袭记录永久提高目标房所有波次的强化优先级，优先 L2，化合物不足时按库存降级。是否跳过补波间隔和常规波次限制，仍只看当前可见威胁。
- 主房 carrier 先检查取货对象和负载，再决定是否移动。途中只提交移动，抵达才调用 `withdraw`。源容器派工沿用满载门槛，跳过取不到货的任务，保留 hive、link、Terminal 储备及任务优先级。
- Hive 补能直接在缺能建筑缓存内选择最近未预约目标，保留同距顺序，无需再次创建候选数组。
- 能量 keeper 抵达作业位后才解析 link，并减少工地检查的重复工作。采矿节奏、补 link 和建设维修优先级保持不变。
- 回归覆盖 PB 后续波次强化及安静时的上限、carrier 途中和抵达行为、Hive 目标预约、keeper 采矿与施工。

## v0.78.232 — 外矿运力登记与 PB 遇袭状态分离

- 外矿 carrier 换绑矿点时同步迁移 `carryCreeps` 登记。补员统计会剔除已经换绑的旧登记和同源重复项，避免旧矿点把别处的车算作本点运力。
- PB 历史遇袭只提高首波强化优先级，优先 L2，资源不足时按可用强化降级。只有当前可见、在 PB 附近且仍有攻击部件的玩家 creep 才会解除常规补波限制。威胁消失后恢复正常间隔与波次限制，已排队的队伍仍按原顺序孵化。
- 外矿防守、拆 core 和拆塔复用同一 tick 的敌对对象缓存。PB 在无任务或无需补员时提前返回或跳过孵化检查，避免重复扫描和计算。
- 回归覆盖 carrier 换绑与历史旧登记、PB 首波强化与威胁解除、外矿防守读取同 tick 缓存。

## v0.78.231 — 按矿点让位、矿物应急停采与外矿危路维修

- Power Bank 孵化按本房每个能量矿点的实际登记判断。活着或在孵的 keeper 只覆盖它登记的矿点。缺员时保留 PB 队列并让出 Spawn，覆盖恢复后继续派发。
- 主房矿物 keeper 的孵化和采集共用应急上限。`Memory.mineralSettings[资源].stop` 比较本房 Storage、Terminal 与矿物容器的合计库存。库存低于上限会恢复，`0` 可停采，未配置时仍按市场价格判断。
- 外矿搬运爬能提前维修缓存路线内三格以内、耐久低于 25% 的道路。`StructureRoad` 没有 `my` 属性，路线外的道路不参与判断。
- `Memory.codeHealth.version` 记录实际运行版本，供 MCP `status` 和发布后核验使用。
- 同步 Screeps MCP 1.2.0。默认使用只读遥测，控制台命令只提交一次。部署预览绑定本地产物和线上分支的哈希，正式部署先备份再上传，并回读指定分支。市场挂单和协议错误处理也已修正。

回归覆盖 PB 两个矿点在换班时的队列让位与恢复、矿物库存边界及降库存后的恢复、缓存内外道路维修，以及 MCP 的只读权限、取消请求、部署备份失败和分支回读。

## v0.78.230 — PB 让位闸：出兵房自己的矿点没人挖时不许再抢 spawn

巡检发现 E53S21 的**第 2 个矿点（bc20）已经 ~740 tick 没有 keeper**（`spawnTime=84177216`
之后 `creeps: []`），矿点容器 2,000/2,000 顶满、矿点 link 800/800（bc1e 那一侧）、
keeper 把能量往地上倒（地面 2,502→3,427 在涨），而该房 storage 只有 3~5 万还在掉。

根因不是 keeper 判据，而是 **PB 把 spawn 100% 吃掉造成的自锁**（MEMORY 第 3 条）：
`dispatchPBSpawnQueue` 跑在 `exec` 的 `%3` 闸门**之前**、每 tick 一次 ⇒ 任何一个 spawn
空出来就立刻被 PB 填走；而主房 keeper 补员只在 economy pass（`%7`，bucket<5000 时 `%14`）
里试一次 ⇒ 永远抢不到。实测 26 tick × 10 次采样，E53S21 的 3 个 spawn `idle=0`
**一次都没空过**，全是 PBer；keeper 恒为 1。触发条件是 `Memory.powerBankAttackedRooms`
（永久记账，0.78.222）把 E52S20 整场标成被打 ⇒ `needSpawn` 恒真 ⇒ 波次不设限，
而此刻目标房**已经没有袭击者**（0 hostiles，窝还剩 242,858/2,000,000 血）。

修复：新增 `spawnRoomMiningBroken(room)`，在**两处**让位（`exec` 的 `needSpawn`、
以及每 tick 的 `dispatchPBSpawnQueue` 派发前）。判据读登记表而非 `find(FIND_SOURCES)`
（在每 tick 路径上，不扫全房），**两个条件同时成立**才算破：① 登记矿点里有一个没有
任何活着的采集者（在孵的接班人也算有人）；② 本房在岗+在孵 keeper 数 < 登记矿点数。
keeper 一到岗，下一 pass 自动恢复。**波次上限、T2 强化、被打就补的策略、spawn 优先级
一律没动**，只是多了一条状态闸 —— 不让可选的军事支出把本房的挖矿饿死。

测试 `test/pb-yield-to-unmanned-source.test.cjs`：线上那一幕必须让位；keeper 数已够
（负对照，只判「某矿点 creeps 空」的实现在这里挂）、在孵接班人、死 id、无登记表、
单矿点房不误报、两处调用点与顺序（闸在 `trySpawn` 循环之前）、不许删旗/改上限。
变异验证：判据改成 `return true` 与去掉「无人」条件，两种改法都被测试咬住。

## v0.78.229 — powerSpawn 灌料闸与烧制闸同源（15~17 万死区互锁）

巡检发现两个非试点房的 power spawn 长期空转：W33N53 storage 能量 168,694、
powerSpawn 能量 31↔1,181 反复；W33N55 storage 168,762、powerSpawn 能量 **1**、power 59。
两房的 `roomMassStoreCnt(power)` 都是 5,9xx，都恰好落在闸门内侧一点。

根因是**同一决策的两层阈值不同源**：
`tryProcessPower` 的开闸线是 `powerSpawnOpenEnergy`（缺省 `floor+50000` = 15 万），
而 `generatorFillPowerSpawnTask` 的非试点分支写死 `energyCnt > 170000`。
15~17 万之间的房间于是「被授权烧制、却不给补料」：powerSpawn 的 5,000 能量缓冲
（100 tick × 50/tick）烧完就归零 → `processPower` 需要 ≥50 能量，从此每 tick 白调；
而 storage 又再也翻不过 17 万 ⇒ **两只闸互锁、永久停摆**（MEMORY 第 3 条）。
烧掉的那 5,000 缓冲正是「它确实曾经在烧」的铁证。

修复：灌料线改用与烧制闸同源的 `openC`（`powerSpawnOpenEnergy` 或 `floorC + 50000`）。
**阈值本身一个都没动**（10 万停烧 / 15 万开烧原封不动），试点房 W32N56 的
`energyCnt > 30000` 分支也不动。测试 `test/power-spawn-fill-gate.test.cjs`：
死区 16.8 万必须补料（复现即题）、14.5 万负对照必须空表、旋钮同源双向验证、
试点房不受影响、源码禁止再写死 170000。
## v0.78.228 — keeper 补员不再清掉本 tick 的孵化预算缓存（spawn 白丢一个 pass）

巡检复盘 `trySpawnOuterHarKeeper` 时发现：`trySpawn` 前留着一行
`spawnRoom.currentEnergyAvailable = undefined;`。它是 2026-10-30（06fc3725）
从 carrier 路径照抄的「两个缓存一起清」，而 2026-11-05（9542722）已经证伪了清预算
那半边并删掉了 carrier / 外矿搬运两条路径的同一行 —— **keeper 这条漏了**。

`currentEnergyAvailable` 是本 tick 的孵化预算缓存（首个 `trySpawn` 初始化、每次成功
孵化扣减），而 `room.energyAvailable` 在**同一 tick 内不反映刚花掉的能量**
（9542722 实测：孵完 2,200 的 worker 后读回仍是 2,300）。清掉它 ⇒ `trySpawn` 用旧
满格值重新初始化 ⇒ 同一 economy pass 里排在 keeper 后面的角色（carrier / upgrader 走
`spawnTickBudget = min(energyAvailable, currentEnergyAvailable)`）都按**虚高**预算定体型
⇒ `spawnCreep` 被引擎以 ERR_NOT_ENOUGH_ENERGY 拒绝、`spawnFailure` 置真 ⇒ 该角色白丢
一个 pass。keeper 补员（每只 keeper 每 1,500 tick 一次、全场 ~28 只）正是这条路径，
所以它一直在稳定地给 carrier/upgrader 制造一次性失败。

修复：keeper 补员只解粘滞的 `spawnFailure`，**不清** `currentEnergyAvailable`
（与 `station_upgrade.js` / `strategy_highLevel.js` 同一结论，也回到 MEMORY 第 6 条）。
调用顺序（keeper → carrier → 外矿 → upgrader）与任何优先级都没动。

测试：`test/keeper-spawn-budget-cache.test.cjs`（源码断言 + 行为断言 + 内建负对照：
把那一行加回去时，后续角色读到的预算 2,600 vs 真实余量 400，必须虚高）。

## v0.78.227 — upgrader 数量闸门补「换代提前量」：即将老死的那只不再占用配额

巡检实测（2026-11-09 23:0x，W26N58 RCL7、双 spawn、hive 满 5,600）：两只 upgrader
的 `ticksToLive` 分别是 **152** 和 936，storage 能量 ~85,000 ⇒ 数量闸门
`(85,000 - 35,000) / 30,000 = 1.67` 对**裸计数 2** 判成「够了，不补」。

于是那只 ttl 152 的老死后裸计数才变 1、才放行，而孵一只 50 部件（30 WORK）要
`50 × 3 = 150` tick —— 这 150 tick 里整房只有一只 upgrader 在产（实测控制器速率
从 ~115/tick 掉到 ~55/tick）。外矿 carrier 早就用
`ttl > body.length*3 + pathTime + PRESPAWN` 的口径（0.78.x 换代替换），upgrader 漏了。

修复：新增 `StationUpgrade.upgraderCoverageCount(room)`，
`ttl > body.length*3 + 50` 才算有效在岗（孵化中的算、缺字段的桩保守算），
RCL<8 的数量闸门四处（0 只兜底 / 必产 flag / 盈余配额 / storage 富余必产）
全部改用这个计数。判据只提前「该派的时刻」，**不改调用顺序**
（keeper → carrier → 外矿 → upgrader）；稳态下仍是同一只替换同一只，不增加净能量消耗，
storage 配额为负时照旧不许硬抽（有测试兜底）。

测试：`test/upgrader-replace-coverage.test.cjs`（7 组，含负对照 —— 换回裸计数时
现场必须孵不出来）。

## v0.78.225 — 外矿「卡住计数」自锁：搬运爬在边境弹跳 450 tick 后永久不走缓存路线

巡检实测（2026-11-08 01:5x，W26N59 刚重启）：唯一的外矿搬运爬
`shard3_84131356_1` 在 W26N58(13,0) / W26N59(13,49) 边境**来回弹跳约 450 tick**
（`lastPos.time` 冻结在 84131725，期间容器 0、矿点 0 出货），任务上的
`outerRoadStuck` 一路涨到 **197**。

根因（两处，都是「闸门自锁」，MEMORY 第 3 条）：

1. **计数只比「同一格 + 同一路点」，不要求连续 tick**。车在边境两格之间弹跳时，
   每隔一拍才回到同一格、指向同一路点，计数照样 +1 —— 但它明明在动。
2. **越过 `OUTER_ROAD_STUCK_INVALIDATE`(25) 之后计数器不归零**。之后**每次**调用
   都在函数第一道闸直接 `return ERR_NO_PATH` ⇒ 调用方 `moveOuterCarrierOnRoad`
   每 tick 判「路线不可达」并 `invalidateOuterRoadPath`（共享路线被反复作废/重算），
   车永久退化成原生 `goTo`，再也走不回缓存路线。计数又永远不降 ⇒ 只有重新孵化
   才能恢复。

修复：`moveToOuterRoadPoint` 记录 `outerRoadStuckTick`，**只统计连续 tick**
（`Game.time - 1`），非连续即归零；判过一次 `ERR_NO_PATH` 后立刻把计数清零，
让下一轮从 0 重新数（重算路线是调用方那一 tick 的动作，不需要永久记住）。

验证：新增 `test/outer-road-stuck-latch.test.cjs`（59/59 全绿）——
① 连续 5 tick 卡住计数=4 且继续尝试移动；② 隔拍调用 60 次计数恒为 0、
永不返回 ERR_NO_PATH（现场形态）；③ 连续卡满 INVALIDATE 只判一次，之后必须
能重新开口；④ 负对照：把两处修复退回源码变体，②的序列必须真的锁死
（最后一次仍是 ERR_NO_PATH）。部署后实测该爬已恢复：13,0 → 21,35 → 28,6
每 tick 一格正常行进并装到 940 能量。

## v0.78.226 — 外矿 carrier 动态平衡：空车自动换绑到有货的容器

用户指示（2026-11-08）：「外矿 carrier 爬好像有点不平衡，检查一下，动态平衡」。

**检查确认的不平衡**（W26N59 实测）：carrier 与源**静态绑死**（生成时 taskOutView
写死源 id，每车永久服务一个源），负载不均/重启期会摆出「源1容器 1896 满仓压着
keeper 停采、源2容器 16 空仓养着闲车」的错位——绑到源2的车在空容器边等，绑源1
的车来不及拉。运力总量 4 车 × 1,600 ≈ 80/tick，远超全矿流入 16/tick，问题不在
车少，在**绑错位**。

**修复**（harvestEnergyOuterCarry 空手分支最前）：空手 + 绑定容器 <400 能量 +
同房另一矿点容器 ≥800（≥半整车）⇒ 任务**就地换绑**（id/x/y/stationId 一起改，
roadBuilder 子任务同步，returnPathIndex 作废走新路），换绑后立即按新绑点行动。
阈值 800 防抖：两边都低时不动，两辆空车不会互相倒腾。
测试：outer-carry-dock ⑤（换绑三断言：carry.id/坐标/roadBuilder.stationId 同步
+ returnPathIndex 作废 + 立即行动）+ ⑤b 防抖负对照（另一容器 300 <800 不换绑）；
edge-link 两个 creep mock 补 storeEmpty（新闸门调用的既有方法）。

## v0.78.224 — 外矿边境不再用裸 move(exit) + 弃坑废墟塔不拆

用户两项指示（2026-11-08）：

1. **「inactive 的 tower 等建筑不用拆，没用的」**：W26N59 是玩家 skyfox 弃坑的房
   （controller 无主），他的 spawn/塔/extension 全部失效（塔没有主人的控制器就
   开不了火）。但 `spawnTowerBuster` 用 `FIND_HOSTILE_STRUCTURES` 抓塔——把这种
   废墟塔当成 invader 塔派了只 [A15,H10,M15] 白跑。修复：只有**塔的主人还控制着
   房**（`controller.owner == tower.owner`，能开火）才算真威胁；弃坑废墟直接跳过。
   线上那只已派出的 towerBuster 经控制台撤任务转回收。
2. **「外矿 carrier 在对应 container 能量不足的时候也靠近 container，不要卡在
   边界堵路」**：边境跨房的裸 `move(exit)` 在**对面落点格被占**时返回 OK 但移动被
   引擎静默取消（与单格 move 同一个坑，边境分支漏改）——W26N59 重启实测
   carrier 84131356_1 在出口格 (13,0) 趴了 500+ tick，把 reserver 84131510_2
   （卡死计数满格 + dontPullMe）和整条走廊堵死。修复：`moveToOuterRoadPoint` 与
   `stepFromOuterRoadPoint` 的跨房分支全部改 `moveTo(路点)`——BetterMove 处理
   落点占用（对穿/让位/等待）；空车进矿后由房内既有 hold 逻辑接管，自动停在
   container 附近的路线外待命位。
测试：sticky-spawn-failure ⑥ 重写（inactive 不派 / active+付不起不派 /
active+付得起照常派），core-profile 新增「边境不得裸 move(exit)」源码 pin。

## v0.78.223 — 被打房永久记账：收过攻击的 PB 目标房直接 T2，不再等检测

用户指示（2026-11-07）：「补太慢了来不及，你直接检查收过攻击的房间，然后直接这些
房间都用 T2 强化就行」。

0.78.221 的检测依赖**当下视野**——PB 房只在 observer 扫到时可见，袭击瞬间常常无
视野，等看到再补波已经来不及。改为**记账制**：

- 检测到玩家袭击时，目标房写入 `Memory.powerBankAttackedRooms`（{user, tick}，
  永久，不设过期）；
- 每 pass 对每个 PB 旗检查目标房是否在账上：在 ⇒ `beingAttack` 强制置真 +
  `lastSpawnTime=0` 立即补波 ⇒ 走 0.78.221 的被打分支（L2 > L1 > DAMAGE，波次
  不设限），**从第一波起就是 T2**，不再从 L1 爬坡。
- 存量任务同步生效：`powerBank_E49S31_E46S30_30_23`（被 Apple 打过）部署时经
  控制台把 E46S30 记入账本，下一 pass 即 T2 补波。
测试：power-bank-respawn ⑤c 源码 pin（记账写入、每 pass 查账、beingAttack 强制、
lastSpawnTime 归零）。

## v0.78.222 — 修墙配对把唯一 worker 锁死在无底洞上：有工地时不配对

0.78.220 上线 4 分钟后的巡检实测（W26N58，RCL7）：**6 个工地合计 26.5 万进度，
连续 450+ tick 一丝不动**，而同房唯一那只 50 部件 worker 正在修一面
`rampart 369,921 / 100,000,000` 血。`room.find(FIND_CONSTRUCTION_SITES)`、缓存、
`StationWork.constructionNeedBuild()` 三项都对（6 / 6 / true），瓶颈不在工地侧。

根因：0.78.220 的空手配对把 `repairWall` 压在栈底、取能压在栈顶。`repairWall`
只在**能量归零**或 `hits >= hitsMax` 时弹栈，而本房 rampart 的 `hitsMax` 是 1 亿、
`levelWallHits[7]` 只有 500 万 ⇒ 弹栈后又是空手 ⇒ 又命中配对 ⇒ 又压一层
`repairWall`，**每趟循环都被重新绑回墙**，永远走不到 loaded 分支的
`constructionNeedBuild → generatorBuildTask`。修墙是无限下沉、工地是有限消费，
这正是「先满足有限上限的，再给无限下沉的」被破掉的情形。

修复：空手侧的修墙配对加 `!StationWork.constructionNeedBuild(buildRoom)` 前置 ——
有工地就只取能，装货后由 loaded 分支接走 build（该分支 **本来** 就把工地排在
修墙之前，这里只是让空手侧与它同序）。无工地时配对照旧，0.78.220 要消的
「取完等下个 pass」空窗不受影响。
测试：worker-full-employment ⑪ 新增（工地 + 墙缺口同时成立 ⇒ 只有 carryRes、
无 repairWall；负对照去掉闸门即失败），⑨ 加源码 pin，①⑧⑩ 原钉不破。

## v0.78.221 — PB 被打自动升阶：玩家袭击 ⇒ 一直派更高一级小队（L2 不再受白名单锁）

用户报告（2026-11-07）：任务 `powerBank_E49S31_E46S30_30_23` 的小队被玩家 **Apple**
攻击，但 bot 毫无反应。根因三处：

1. **被打检测整段注释掉**（exec 里 10-10 时代的 `beingAttack` 自动检测被注释，
   只能手动设）⇒ 被打后零反应。恢复并加强：PB 周围 10 格内出现**玩家**（非
   Invader）带 ATTACK/RANGED 的爬 ⇒ 置 `beingAttack`（黏性至任务结束）、记录
   `hostileUser`/`hostileTick`、`lastSpawnTime=0` 立刻补波。
2. **非 L1 波次硬上限 4 波**（index>3 停派）⇒ 被打时解除：`pbWaveBlocked` 加
   `beingAttack` 直通——4 波上限与 L1/L2 单波闩锁在被打态全部失效，一波接一波
   一直派（spawnAble 自然限流，不会挤爆孵化队列）。
3. **L2 强化被硬编码 hostileRoom 白名单锁死**（E46S30 不在名单 ⇒ 永远到不了 L2）
   ⇒ 被打时升阶不再看名单：能上多高上多高（L2 > L1 > DAMAGE > NO_BOOST），
   t2 化合物该用就用。

Lab 出不了 L1/L2 时维持 10-10 原则：有人在外面就保留旗打完/撤退，没人才撤旗。
Memory 清理（同日用户指示）：删除 51 个孤儿键（97→56）——2M tick 前的一次性
diag/_ 探针、claim 战役遗留、旧版本空结构（RoomControlData/TeamData 等）、marketAudit、
__P_ 价格缓存残留；全部经 grep 确认无代码引用。diagBuy/diagSell/marketSales/
cpuTelemetry 等活缓存保留。
测试：power-bank-respawn ⑤b 新增被打直通两例 + 源码 pin（检测必须在 exec 生效、
Invader 不触发、pbWaveBlocked 必须有 beingAttack 分支）。

## v0.78.220 — worker 取能+修墙配对压栈：消掉「取完等 pass」的可见空窗

用户报告（2026-11-07）：「shard3_84124997_1 怎么 worker 又在挂机」。六连拍实测：
repairWall 连续修墙（274→34 线性耗能），唯一样本空闲是**采空弹任务后的单 pass
空窗**——bucket<5000 时经济 pass 间隔 14 tick，worker 每趟修完都要站着等下一个
pass 才拿到取能/修墙任务。判定：非卡死（谓词全绿、缺口 44 面墙全 <300M、任务
连续），但空窗肉眼可见。

修复：空手 worker 的取能分支做**修墙配对**——`needBuildWallWorkerFree`（缺口存在，
0.78.216 语义）命中时把 repair 任务一起压栈：栈 LIFO，先压修墙（栈底）、再压取能
（栈顶）⇒ 取能完成当 tick 经 `execLastTask` 无缝接修墙，省掉每趟最多 14 tick 的
派工等待。与 0.78.212 塔兜底的配对同构。
测试：worker-full-employment ⑩ 新增配对断言（[repairWall, carryRes] 顺序），①⑧
原钉不破（工地消费时不配对）。

## v0.78.219 — 矿物容器里的能量也算脏货：空闲 carrier 转运掉，别挤占采集容量

用户报告（2026-11-07）：「mineral container 有莫名其妙的能量以及其他东西，注意
carrier 空闲时候转移掉，不要卡住」。实测四房矿物容器混着能量：E41S23×2 /
E49S31×92 / W26N58×106 / W33N55×106。

根因：`cleanDirtyContainers` 的脏货分类把**能量无条件豁免**（`r == RESOURCE_ENERGY
→ 永不脏`）——对源容器/升级容器是对的（能量就是它们的正货），但矿物容器成了
永久盲区：能量进去就再也出不来，还**挤占采集容量**（keeper 只在
`freeCapacity(resType) > 80` 时 harvest，脏货直接顶掉矿石空间）。

修复：脏货分类改为**按容器角色**——矿物容器只豁免「自己那种矿物」，能量与其他
杂物（boost 残留 GO/KO、biomass、power）一律算脏；普通容器仍只豁免能量。
空闲 carrier 每 pass 清一个容器（既有机制，无需新派发路径），单次容量 1,650
足以一次清完现有量。
测试：container-cleanup ②c 新增矿物容器能量负例（X 244 + energy 106 ⇒ 只搬
energy），①②b③ 原钉不破。

## v0.78.218 — 采集政策价格源修波动矿失真：H 被默认价 1.1 误判「不值一采」

0.78.217 上线后的政策快照暴露数据源缺陷：能量价 17.86（半价 8.93）下 U/K/Z/O/L/X
全部正确判「采」，唯独 **H 的价格地图值是 1.1 = DEFAULT_PRICE.H 兜底值，不是行情**
（真实行情：挂单 100+、14 天均价 36+、量 7 万+）。根因：`getMarketPriceMap` 把
`stddev > avgPrice` 的波动日整条过滤，H 这类波动矿全窗口被滤空 → 掉默认价 →
四个 H 矿房（E53S21/E59S38/W31N55/W33N53，存量 0.8~5.6 万）误停采。

修复：`getMiningPolicy` 的矿价取 `max(价格地图, 原始 14 天成交量加权均价)`——
原始历史（Game.market.getHistory，不过滤波动）兜底，只有**所有信号**都说便宜
才停采（有矿就采的默认方向不变）。能量价不受影响（地图的波动过滤器本来就豁免
RESOURCE_ENERGY）。
测试：mining-policy ②b 新增波动矿兜底两例（地图 1.1 + 原始 36 ⇒ 采；地图 1.1 +
原始 1.2 ⇒ 停）。

## v0.78.217 — 采集政策改价格闸：矿价 > 能量价一半就采，有矿就采，多余 >2 万挂卖单

用户指示（2026-11-07）：「只采集单价大于能量一半价格的 mineral……有 mineral 可以就
采集」「多余的 mineral 直接挂卖单售卖 >20k」。

- **采集判据动态化**（station_minetral.getMiningPolicy）：`mine = 矿价 > 能量价/2`
  （价格源与市场模块同源：StrategyMarketPrice.getResTypeHistory 14 天均价，缺价默认
  采）。**废除**静态 U/K/Z 永不采黑名单与 20k 存量停采线——按当日 shard3 快照，
  七种基础矿均价（U 10.2 / K 16.3 / Z 18.7 / O 22.1 / H 36.5 / L 135 / X 304）全部
  高于能量均价 16.0 的一半（8.0）⇒ 当前七种全采（此前 U/K/Z 三种完全不采 = 漏采）；
  某矿价跌破线（如 U < 8）自动回到「只买不采」。
- **采集侧不再设存量上限**（stop 默认 Infinity，有矿就采）；Memory.mineralSettings
  [resType].stop 仍可应急设上限。
- **多余矿物 >2 万直接挂卖单**（strategy_market.autoSellMineral）：mineralKeep
  150000 → **20000**，单房存量超 2 万的部分直接出 surplus 挂卖单。全局存量买入线
  （每房 6000+1 万）滞回保留——全局不足买入线时不卖，防 autoBuyMineral 自买自卖；
  矿量累积越线后自然开卖。
- 泄压链完整：矿价 > 线 ⇒ 无限采 → 单房 >2 万挂卖单 → 收入 credits；矿价 ≤ 线 ⇒
  停采只买。
- 测试：新增 `test/mining-policy.test.cjs`（①价格闸七矿全过 ②缺价默认采 ③上限
  默认 Infinity/可覆盖 ④源码 pin「孵化/动作只看 policy.mine、黑名单与 mineStop 必须删除」
  ⑤autoSell keep=20000 + 全局滞回保留）。

## v0.78.216 — 修墙阈值改管「生产」不管「动作」：要么别 spawn，生了就正常工作

用户指示（2026-11-07）：「修墙的阈值你应该控制 worker 的生产而不是动作」。

旧语义（10-13 引入、0.78.213-215 沿用）：`needBuildWall`（出兵）和
`needBuildWallWorkerFree`（把空闲 worker 派去修墙）**都**挂 `repairWallAffordable`
能量闸 —— 于是 worker 出生时修得起、干到一半 storage 跌穿 10 万闸就关，动作被打断
⇒ 原地站桩（E41S23 挂机循环的动作侧根源）。

新语义：
- **生产侧保留闸**：`needBuildWall`（出兵）与 `getRepairWorkerLimit`（编制 → 0）
  仍看 `repairWallAffordable` —— 穷房不许开启修墙战役（E53S21 教训防复发）；
- **动作侧拆闸**：`needBuildWallWorkerFree` 只看「墙是否低于目标」（< levelWallHits），
  已出生的 worker 每次 trip 只取 ~1.5k 能量，缺口本身有界（0.97M 缺口 ≈ 7 个 trip ≈
  1 万能量），storage 中途跌穿 10 万不再打断它 —— 防无底洞的责任收敛到生产侧。

配套闭环：worker 全程工作直至缺口关闭（< 300M 的判据在动作侧）→ 缺口关闭后无活
→ 850 tick 回收 → decay 跌回 299.7M 且 storage ≥10 万时生产闸重开再孵 ——
「要么别生，生了必须全程工作」在修墙这条主线上完整成立。
测试：`repair-wall.test.cjs` ⑥⑦ 随语义更新（穷房动作侧必须放行 + 源码 pin
「动作侧不得挂闸、生产侧必须挂闸」）。

## v0.78.215 — 非试点房烧制开闸线 15 万（滞回）：10~15 万恢复带归修墙独占

0.78.214 上线后的现场复核（E41S23，41 tick 采样）：`processPowerSpawn` 已停，但
storage 99.4~100.1k 闪断带里两条烧制通路合计闪烧 12 发（psE -600 / psP -12）——
**烧制与修墙共用同一条 10 万线**，烧制的连续抽水（50/tick）把 storage 钉在闸门正
下方：worker 刚取完能量，下一个经济 pass 修墙闸就关了，永远凑不齐一个完整修墙
trip（取货+走路+修理需要 ≥10 万维持 2-3 分钟）。

修复：给非试点房的烧制加**滞回开闸线** —— `POWER_SPAWN_ENERGY_OPEN = 150000`
（= 修墙储备 10 万 + 5 万恢复带）：

- `roomEnergyAbundant`（strategy_highLevel）：storage ≥ **15 万**才开闸；
- `tryProcessPower` 非试点分支（station_carry）：同样 ≥15 万；试点房（powerSpawnRoom）
  不受影响，仍走 powerBurning/配速机制（停烧线 10 万 + OPERATE_POWER 效果期摊薄）；
- 旋钮 `Memory.marketSettings.powerSpawnOpenEnergy` 可覆盖（两条路同源）。

效果分区：**<10 万** 修墙/烧制全停（真稀缺，worker 850 tick 回收兜底）；**10~15 万**
修墙/经济独占（worker 有完整修墙窗口，ops 让位）；**≥15 万** ops 恢复生产。
E41S23（99.5k）从此完全静默，storage 以 ~20/tick 回升越闸，worker 复工修墙。
测试：power-spawn.test.cjs 边界更新（10 万不烧/149999 不烧/150000 烧/16 万烧/
powerSpawnOpenEnergy 覆盖），power-spawn-burn 新增非试点开闸线两例。

## v0.78.214 — station_carry 烧制/灌能闸改 storage 单口径（terminal 存货不再背书）

0.78.213 上线后的现场复核：E41S23 storage 97~99k 时 power spawn 仍被灌了 2,850 能量
+93 power（改版前开闸窗口的在途任务余波，一次性），且审查发现 `station_carry.js` 里
还有**同族口径问题**：

- `tryProcessPower` 与 `generatorFillPowerSpawnTask` 的能量口径都是
  `roomMassStoreCnt` = **storage + terminal**。而文档自己写着「terminal 是市场储备，
  不给可选消耗背书」（POWER_SPAWN_ENERGY_FLOOR 的推导）——市场房 terminal 堆 10 万
  货、storage 归零时，质量口径照样开闸烧/送料，**正是 2026-10-08 W33N55 那个 bug
  （storage 0 + terminal 41636 照烧）在这条路上的残留形态**。
- 修墙闸（repairWallAffordable）与 0.78.213 改的 roomEnergyAbundant 都是 storage
  单口径 ⇒ 三处口径从此同源：**可选消耗（烧 ops / 灌 power spawn）只认 storage**。

改动：两处 `roomMassStoreCnt(room, RESOURCE_ENERGY)` → `room.storage.store[ENERGY]`
（power 保持质量口径不动——账号 power 百万级富余，瓶颈从来是能量）。
测试：`power-spawn-burn.test.cjs` 新增 terminal 背书负例（storage 9 万 + terminal 5 万
⇒ 必须停烧，旧口径下 14 万会照烧）；makeRoom 桩随口径更新。

## v0.78.213 — ops 烧制地板 3 万 → 10 万（与修墙储备同源），拔掉 worker 挂机的抽水机

2026-11-07 用户追问「worker 为什么挂机，是不是修 rampart 出问题」。排查结论：**修墙
管线本身没有 bug**（E41S23 37 面 rampart 最低 299.03M < 300M 目标，差 ~0.97M ≈ 1 万
能量修理量，有活），挂机是**能量侧把修墙预算抽穿了**：

- E41S23 **不是**试点房（`powerSpawnRoom` 未设，默认 W32N56；`powerBurning: false`），
  但 `processPowerSpawn`（每房每 tick 那条路，`powerSpawnOtherRooms: true`）在烧：
  本房闸门用的是 10-08 时代定的 `POWER_SPAWN_ENERGY_FLOOR = 30,000`。
- 修墙闸（`repairWallAffordable`）是 10-21 抬到 **10 万**（storage 单口径）。
  于是存在 **3 万~10 万的窗口带**：storage 9.7 万 ⇒ 烧 power 照常（≥3 万 + 账号充裕），
  修墙闸却关着（<10 万）⇒ worker 生出来无活可干。
- 25 tick 实测：power spawn **-48 energy/tick**（1 power+50 能量/tick 满速）、塔 -9.6，
  而全房净收入 ~20/tick —— 烧制独自超过产能，storage 在 10 万闸门附近锯齿震荡，
  worker「过闸孵化 → 几分钟被抽穿 → 挂机 → 回收」循环（三只 worker 全验证）。

修复：`POWER_SPAWN_ENERGY_FLOOR` 30,000 → **100,000**，且 `roomEnergyAbundant` 默认取
`StationDefense.repairWallEnergyFloor`（与修墙储备**同源**，改一处两边跟）；
`Memory.marketSettings.powerSpawnEnergyFloor` 仍可显式覆盖。效果：烧 ops 与修墙
共用同一条 10 万储备线，"烧 power 但 worker 无墙可修"的窗口带归零 —— storage ≥10 万
时两者都开（修墙 trip 只拿 ~1 万，余量归 ops），<10 万时两者都停（此时 worker 闲置
属政策正确，850 tick 回收兜底）。
测试：`power-spawn.test.cjs` 边界随地板更新（③ 99999 不烧 / ③b 旧 3 万区不烧 /
④ 10 万正边界烧），`process-power-switch` 注释同步。

## v0.78.212 — worker「要么别生，生了必须全程工作」：空手出口链补全 + 长时空闲回收

2026-11-07 用户报告：E41S23 `shard3_84111958_1`（满 boost 30W 高级 worker）tasks 恒 []、
0 能量、原地站桩 600+ tick。四条出路全关：hive 满 12,900/12,900、0 工地、RCL8 不能升、
修墙被 storage 98,671 < 100,000 地板闸挡住（差 1,329）。取能侧又被 `workerHasConsumer`
挡住（取了没下家，0.78.205 语义）——于是从出生闲到老死，满 boost 化合物跟着陪跑。

出口链补全（`workerManagerAfterCarrier` 空手分支，优先级从高到低）：

- ① storage 取能（`workerHasConsumer` 有下家，原样不动）
- ② 无 carrier 时挖源（lowEnergyCarry，原样不动）
- ③ **填塔兜底**：塔 <600 有缺口 → `[fillRes, carryRes]` 配对。任务栈 LIFO，先压填塔
  再压取能 ⇒ 先取能、到塔再 fillRes（与 carrierManager 给 carrier 的配对一致）；
  塔任务复用 carrierManager 同 pass 的 `room._fillTowerTasks` 缓存，不算两遍
- ④ **源容器直运兜底**：容器 >1200（显式传参，与 carrier 派车的容量×75% 门槛互补，
  `room.used` 每 tick 去重不撞车）→ 取回后走 loaded 分支的 `fillAllMainRoomStorage`
  自动倒库
- ⑤ **终极兜底：长时空闲回收**：连续 850 tick 无任何出口 → `recycleCreep` 回收
  （动作自带 ttl<700 先 unboost 回收化合物，再返还将部分孵化能量）。迟滞 850 保证
  从出生就闲的爬 ttl=650<700 必命中 unboost；豁免 repair 旗编制（用户明确要人）与
  「无 carrier 独苗」（空房 bootstrap）；拿到活即清 `idleSince` 计时。

效果：worker 要么有活干、要么被回收腾 spawn 位等真需求重孵；运行期条件漂移
（storage 跌穿修墙地板闸等）不再产生「从出生站到老死」的永久闲爬。
测试：`test/worker-full-employment.test.cjs`（①~⑨），`worker-no-consumer` 原钉不破。

## v0.78.211 — 「snapshot reconcile」把两个已修好的补员闸门退回旧版（keeper 550 下限 / PB 波次闩锁）

2026-11-07 01:14 巡检：主脚本两档皆空，但 `node test/*.cjs` 三红。前两条不是测试坏了，
是**线上代码真的退回去了** —— `71d01c3 snapshot: reconcile local HEAD over the parallel remote state`
拿一份「有 0.78.190 新功能、但早于 0.78.202/0.78.203 两个修复」的本地副本整份覆盖，
把 `modules/station_sources.js`（1 个 hunk）和 `modules/strategy_powerBank.js`（3 个 hunk）
一起盖回旧内容，同时还把 `main_mount.js` 的版本号从 0.78.203 退回 0.78.202。

两个被吃掉的修复，后果都是「静默停摆」，脚本看不出来：

- **本房 keeper 预算又被抬回 550**（0.78.203 修的就是这个）：`Math.max(energyAvailable, 550)`
  让 RCL6 单 spawn 房（hive 容量 2,300、长期在 300~500 打转）每 pass 都付不起 ⇒
  `trySpawn` 静默失败 + `spawnFailure` 粘滞 ⇒ 整房零收入。测试实测 550 > 400 直接断言失败。
- **L1/L2 波次闩锁又变永久**、`carrierCnt` 又按「累计派过几只」比：`pbFightersAlive` /
  `pbLiveCarrierCnt` / `pbWaveBlocked` 三个函数整体消失，exec 里退回那行手写条件 ⇒
  攻击手老死后没人补位、6 只 carrier 在窝门口干等到旗子过期（0.78.202 修的）。

处置：`git checkout 71d01c3^ -- modules/station_sources.js modules/strategy_powerBank.js`
定向还原（**只**这两处；`71d01c3` 同时带进来的 `main.js` 源容器监控、`strategy_highLevel.js`
的 transformLink 每 tick 执行是前进改动，保留）。两个测试随即转绿。

判据补充：**「脚本全绿 + 测试有红」= 线上代码被覆盖，先看 git 图再谈深探**。
`71d01c3` 这类快进提交在 git 上没有任何冲突痕迹（等于用旧内容覆盖新内容），
只有 `test/*.cjs` 和 `check-sync` 会响。以后合并远端后，先跑测试再看指标。

## v0.78.210 — T0/T1 商品扫货（市场价低于合成价值就挂买单）

`scanUnderpricedCommodities()`：每 500 tick 从 `COMMODITIES` 动态构建 T0/T1 合成链，
按历史均价算原料成本、按当前买单价算产物收入，利润率 > 50%（`Memory.marketSettings.scanMarginPct`
可覆盖）就对原料挂大额买单。只管挂单不管 deal —— deal 吃卖单要付路费，挂单让卖方送上门。
信用点 < 1,000,000 时不扫。

## v0.78.204 — high-margin ingredient buys track market price (no avg cap)

User: T0 原料价格高也要买，L5 产品 1000%+ 利润足以覆盖。

The ingredient buying logic capped maxBuyPrice at `historyPrice × (1 +
buyPremium)`. When the market ask exceeded this cap, the ingredient was
added to `noCheap` and skipped — even when the downstream L5 product's
realMargin was 1000%+ (device 1167%, organism 1486%). The silicon cost of
~30k credits against a 44M credit revenue is a rounding error, but the
average-price cap blocked the entire production chain.

Fix: when realMargin > 500%, `maxBuyPrice = Infinity` — the system buys at
whatever the market asks, knowing the margin absorbs it. Below 500% margin,
the original avg-price cap still applies.

## v0.78.203 — 本房 keeper 按「本 tick 真剩下多少能量」定体型（550 下限把缺能房锁死 650 tick）

2026-11-06 08:17 巡检：W26N58（RCL6 单 spawn、容量 2,300）报告「hive 只有 300/2300
而 storage 99,115」「keeper 0 < 矿点 2」。深探时间线：

- 两只 keeper 的 `spawnTime` 都是 84095966（记录龄 + ttl 恒 = 1,500）⇒ **84097466 同时老死**；
- 此后 **650 tick 一只 keeper 都补不出来**：全房零收入，storage 99,115 一动不动，
  W26N59 外矿跟着掉到 1 只 keeper（`__outerWhy=keeper<src1<2`）、容器 2,000 满 + 地面 5,098；
- hive 在 228 / 300 / 400 / 550 之间打转（1 只 carrier 要补 40 个 extension，还被 tower 抽）；
- **hive 一冲到 650（tick 84098118）当场就孵出 keeper** —— 卡点就是 550 这条线。

根因：`trySpawnOuterHarKeeper` 的
`energyBudget = Math.min(cap, Math.max(room.energyAvailable, 550))`
把预算**强行抬到 550**（= 2WORK+2MOVE+1CARRY），而 `StationHive.trySpawn` 的判据是
`currentEnergyAvailable < spend ⇒ 静默失败`（`station_hive.js:177`）⇒ **hive 长期 < 550 的房
永远孵不出 keeper**，与那行注释「让缺能房先恢复挖矿」正好相反。同一个病根在 0.78.193
（`f704f98`）刚修过 upgrader 的 600 下限，keeper 这条漏了（MEMORY 第 5 条：阈值不能
写死成大房量级）。

修法（`station_sources.js`）：

1. **本房** keeper 的预算 = 本 tick 真剩余能量（`currentEnergyAvailable`，缺省
   `getEnergyAvailable()`），不再抬 550 ⇒ hive 300 就派 300 体型的 keeper（2 WORK，
   4 能量/tick 的产出也好过 0）；hive 充裕时仍按 `innerMaxPartCnt` 放大到 800。
2. 连 1 组都付不起（`getHarvesterBodyConfig` 返回空体型）或算出来的体型比预算贵一格
   （循环里多带 1 个 CARRY）时**这一轮不试**：`spawnCreep([])` 是 `ERR_INVALID_ARGS`，
   硬试只会在 `trySpawn` 里静默失败并把 `spawnFailure` 置真、拖累同 tick 后面的
   carrier / upgrader。
3. 外矿 keeper 保留 550 下限（要飞外矿、可能要扛 source keeper，小体型是送人头）。

新增 `test/keeper-affordable-body.test.cjs`：现场复刻（hive 400 + 0 只 keeper 必须孵出
且体型 ≤ 400）、hive 300 退化档、hive 满格放大到 800、hive ≤ 250 不硬造空体型；
负对照把预算改回 550 下限后，hive 400 实测孵不出来（证明测的是行为而不是字面）。

## v0.78.202 — Power Bank 补员闸门：L1/L2 闩锁只挡「还有攻击手在打」，carrier 数活的

线上两个 powerBank 旗子同时停摆：`powerBank_E55S39_E57S40_5_29`（窝已打剩
**171,200 / 2,000,000** 血、离 disappearTime 还有 2,521 tick）与
`powerBank_E41S23_E39S20_25_42`（7,518 power、剩 576 tick）。两边的 `attacker` / `healer`
id `Game.getObjectById` 全为 null（老死），6 只 PBCarrier 在 (1,26~31) 干等、ttl 只剩 335~482。

根因两条，都属「闸门自锁」：

1. `exec` 的波次上限 `(boostModel == BOOST_L1 && L1Boosted)` 是**永久闩锁**：L1 波次一旦派出，
   `L1Boosted` 永久为真 ⇒ 那波老死后**再不出兵**。而一波 attacker 只有 1,500 tick 命、
   一个窝要 ~2,000,000 点伤害（一波约打 1.8M）—— 一波打不完是常态，后半程必然停摆。
   改成 `pro.pbWaveBlocked(flag)`：L1/L2 只在 `pbFightersAlive(flag)`（**只看 attacker/healer**）
   为真时挡。**不能**复用 `pbTeamAlive`：它把 carrier 算作「队伍还在」（撤旗用是对的），
   6 只 carrier 全活着 ⇒ 恒真 ⇒ 等于没修。
2. carrier 补员比的是 `flag.memory.carrierCnt`（**累计派过几只**），搬运老死后不回落 ⇒
   到目标数就永久停派，攻击手把窝打开也没人搬。改成 `pro.pbLiveCarrierCnt(flag)`
   （`flag.memory.carrier` 逐个查活）；`carrierCnt` 继续写回，只作观测值。

非 L1/L2 的 `index > 3` 硬上限原样保留；不动 spawn 优先级顺序。
新增 `test/power-bank-respawn.test.cjs`（把旧表达式塞回 `pbWaveBlocked` 实测红：actual true / expected false）。

## v0.78.201 — carrier 换代提前量：拿「不含将死」的编制去对标目标

`strategy_highLevel.carrierManager` 的补员触发条件原来是 `carrierCnt < carrierTarget`，
而 `carrierCnt` **包含**已将死的爬（ttl ≤ 3×body）。于是老车必须真的死掉、编制掉到目标以下，
才轮到孵新车 —— 一辆 50 部件车的孵化是 150 tick，**每次换代必然留 ~150 tick 的运力空档**，
和 0.78.187 修的外矿车队震荡是同一个模式。

改成 `aliveCarrierCnt < carrierTarget`（`aliveCarrierCnt` 早就存在，只被饱和度判断用过）。
老车还剩 3×body tick 时接替车已经开孵 ⇒ 无缝交接。`haulerSaturated` 的 `n=1` 豁免沿用
0.78.187 的写法，编制仍由 `carrierTarget` 封顶，不会变成棘轮。

## v0.78.200 — 撤回 `isEmpty → getFreeCapacity`：那处改动只是表面功夫

`station_carry.transformLink` 里 hub link 的发送条件被改成
`centerLink.store.getFreeCapacity(ENERGY) > minFreeSend`，但真正饿死第二个矿点 link 的
是 0.78.194 修的**发送顺序**（固定键序轮），不是这个比较。改回去（`centerLink.store.isEmpty()`），
避免用一个没验证过的条件掩盖已修好的公平性轮转。

## v0.78.199 — 「snapshot reconcile」把本地 HEAD 覆盖回远端，本文件丢了 11 节

一次 `snapshot: reconcile local HEAD over the parallel remote state` 的提交（69/72 模块
从本地快照恢复）顺带把 `CHANGELOG.md` 整份换成了**过期的本地副本**：净删 284 行，
v0.78.187 / v0.78.188（两条）/ v0.78.189~v0.78.195 / v0.78.198 共 **11 个小节**整段消失。
这是同一个故障的**第二次**发生（02:39 那次是 a3acce0 删的 10 节，已还原过一次）。

本次从 `810ba39` 逐字还原（274 个 `## v` 标题对 263 个），并新增
`test/changelog-integrity.test.cjs`：标题数下限 + 「已发布但极易被旧副本吃掉」的版本哨兵，
以后再被整份覆盖会**当场变红**，而不是靠人肉比对。

## v0.78.198 — 源容器派车门槛：载体容量的 0.75（196/197 是它的两次中间态）

`strategy_highLevel.carrierManager` 给空载体派「去源容器取货」时，原来的门槛是
`container.store[energy] > carrier 满容量`。一只 1,500 容量的车因此只认 1,500 以上的容器，
而容器里常年 900~1,400（keeper 10/tick 在填，车还没来）⇒ 这些容器**永远没人清**，
满了就溢出到地面衰减。

一个周期内改了三次（都是 `source.amount > X` 这一个表达式）：

1. 0.78.196：`> capacity` → `> 200`（现场证据：1,309 能量的容器一次都没被服务过）；
2. 0.78.197：`> 200` → `> capacity * 0.5`（固定 200 对小车身没意义，门槛应随车身缩放）；
3. 0.78.198：`> capacity * 0.5` → `> capacity * 0.75`（对齐 Overmind UpgradeSite 的
   `inThreshold` Larva 阶段取值，少跑空趟）。

现状（tick 84091800 复测）：地面能量 45,061 → 43,393（−41/tick，仍在降），
14 个自有房 hive 全满，`errorCount=0`。门槛仍低于容器上限 2,000，所以不会把容器锁死。

> 注：本条由 2026-11-06 01:1x 的巡检补写 —— 196/197/198 三次提交都只改了版本号没写
> CHANGELOG，且同一次提交（a3acce0）把本文件顶部 v0.78.188~v0.78.195 十个小节整段删掉了，
> 本次一并还原（净 +263 行，与 96f756c 的条目集合逐条核对一致）。

## v0.78.195 — 站在自己下一格上的爬被永久钉死（W26N58 的 hive 一整天回不了血）

巡检「必须处理：W26N58 hive 只有 300/2300 而 storage 有 88,495」。房内 4 只爬
（载体 8152、外矿 8614/8544、upgrader 39,7）全部原地不动几十 tick，`lastPos.time`
都卡在 6 —— 逐只读 `BetterMove.creepPathCache` 才看清是一条链：

```
8152(38,10)   下一格 37,9  ← 被 8614 占着
8614(37,9)    下一格 38,8  ← 被 8544 占着
8544(38,8)    下一格 38,8  ← 就是自己站的格子   ← 钉子
upgrader(39,7) 下一格 38,8 ← 被 8544 占着
```

8544 走到缓存路终点后，`moveOneStep` 无条件 `idx++` 越过终点 ⇒ 下一次
`directionArray[len]` 是 undefined；再下一次落到 `getDirection(this.pos, this.pos)`，
而 getDirection 对同一个点**返回 undefined** ⇒ `originMove(undefined)` 每 tick 一条
无效意图。爬一动不动，后面一整队跟着堵死，hive 六小时没人补，38 个 extension 全空，
房连一只爬都发不出来。

修三处（都在移动优化器里，只让「无效意图」变成「安静/重寻路」）：

1. `moveOneStep`：`idx` 已到最后一个路点就**安静返回 OK**，不再自增；
2. `betterMoveTo` 的 `idx-1` 兜底分支：自己就站在 `posArray[idx-1]` 上时
   `deletePath()` 去重新寻路，不再 `originMove(undefined)`；
3. `moveTo` 包装层：连续 6 tick 调了 moveTo 却一厘米没挪 ⇒ 作废**本爬**的缓存路
   （每 6 tick 最多一次，不动共享 path 对象；原地干活、根本不调 moveTo 的爬不受影响）。

新增 `test/move-pin-guard.test.cjs`：终点不自增 / `idx-1` 自指必须作废缓存 /
6 tick 停滞作废缓存三条，每条都带「把守卫改回去」的负对照（实测退化回
`originMove(undefined)`）。

## v0.78.194 — 矿点 link 的发送按固定键序轮，第二个矿点被永久饿死

巡检「必须处理：地面能量在堆积 68,881（+8.3/tick）」。逐房拆开看是同一副形态：
**所有矿点的 link 都卡在 800/800、hub link 卡 776、容器 2000/2000 满、地面在涨**
（E55S39 13.6k、E55S31 10.7k、E48S41 10.7k、W31N55 7.6k、W32N56 6.1k）。

`StationCarry.transformLink` 里，一个 pass 只允许一个矿点把能量发给 hub link ——
这是物理约束（hub 容量 800 = 一个矿点 link 的存量，发完它就不再 `isEmpty`）。但遍历顺序
是 `_.values(memory.stationSources)` 的**固定键序**，于是排在前面的矿点每轮都先发，
后面的矿点只能等「它刚好不满」的间隙。对一个 10/tick 一直在灌的矿点来说这个间隙几乎不存在。

现场（E55S39，RCL8、6 link、两个矿点）：

```
(14,8)  两个 link 每轮 800 → 400 → 800 地周转        ← 永远排在前面，每轮都发
(39,20) 两个 link 连续 30+ tick 卡 800/800、容器 2000   ← 一次都没轮到
        keeper 站在 (38,20) 抱着 400，只能往地上倒 10/tick
```

修：候选矿点按 `lastLinkSend` 升序（从没发过的视为 0 排最前）**轮转**，真正发出去了才写
`lastLinkSend = Game.time`。仍然是一个 pass 发一个（吞吐上限不变），改的只是「谁拿到这次
机会」。副作用只有一条 tick 数写 Memory，每 pass 一次。

新增 `test/link-send-fairness.test.cjs`：两个矿点都满、hub 每轮被清空 ⇒ 两轮内两个矿点
必须各发到一次；负对照（去掉排序 = 回到固定键序）实测第二个矿点两轮都发不出去。

## v0.78.193 — upgrader 的「退化体型下限」把它自己锁死（600 ⇒ 恒付不起）

0.78.192 修掉 `spawnFailure` 粘滞标记后，W26N58 当天确实出过 upgrader；但下午又开始
0 只、控制器冻在 2,302,949 约 30 分钟。这次不是 spawn 被抢，而是**体型预算的下限**：

```
let bodyBudget = Math.max(600, Math.min(cap, cachedEnergy));
```

下限 600 会把预算**强行抬到 600**，`getBodyLowLevel(600)` 造出 4 WORK 的 **550 能量**
体型；而 `StationHive.trySpawn` 的判据是 `currentEnergyAvailable < spend ⇒ 静默失败`。
RCL6 单 spawn 房里 keeper（950）与 carrier（1,100~1,500）轮流把 hive 抽干，hive 长期停在
**300~500** ⇒ 550 的体型**永远付不起** ⇒ 和这行代码自己的注释「体型必须本 tick 真付得起」
正好相反（MEMORY 第 3/5 条：闸门不许自锁、下限不能写死成大房量级）。

现场（tick 84084819~84084827 逐格采样）：storage 161,167、terminal 151,523、升级容器
1,870、spawn 大段空闲、hive 158/300/464/704 打转；唯一一次冲到 1,354 时 spawn 正在孵
keeper（84084680 起 64 tick），等它空出来 hive 又掉回 400。

修：下限 600 → **300**（`getBodyLowLevel` 的 num=1 档：2 WORK + 1 MOVE + 1 CARRY）。
300 比 keeper 的 950 还便宜 ⇒ 抢不走 keeper 的孵化费（keeper 仍是 spawn 队列第一位），
但能让「0 只 upgrader + spawn 空着 + hive 400」这个真实窗口孵出一只真在升级的爬。
hive 充足时行为不变（体型照样按真实能量放大到 16 WORK）。

新增 `test/upgrader-degraded-body.test.cjs`：按线上 `trySpawn` 语义（付不起就失败）复刻
现场，hive 464 + 0 只 upgrader 必须孵出 ≤464 的体型；负对照把下限改回 600 实测红
（同一现场一只都孵不出来）。`test/upgrader-affordable-body.test.cjs` 的源码断言同步到 300。

## v0.78.192 — `spawnFailure` 粘滞标记吞掉 upgrader（真正的根因）

0.78.191 那道「退化态先救生长」的闸只是止血。继续查 `__ts` 埋点发现真正的原因在更上游：

`StationHive.trySpawn` 第一行是 `if (room.spawnFailure) return null`，而 `spawnFailure`
的含义只是「**本 tick** 已经有过一次孵化尝试失败」，**既不代表 spawn 被占，也不代表
我们付不起**。W26N58 这一 tick 里排在 upgrader 前面尝试孵化的角色依次是
coreBuster / towerBuster / keeper / carrier / 外矿搬运，任何一个付不起都会把它置真。

现场（tick 84082272 / 84082286 的 pass 记录）：

```
worker(2,200)              → Y（hive 2,300 → 100，spawn 被占 99 tick）
towerBuster(4,450)         → N  ← 就这一只把 spawnFailure 置真
outerHarvestEnergyCarrier  → N
upgrader(2,100 / 550)      → N  ← 被上面的标记吞掉，连试都没试
```

而 `towerBuster` 之所以每个 pass 都被尝试，是因为外矿房 **W26N59 里有一座敌方塔**
（12,41 与 13,42，各 3,000 血；同房还有敌方 spawn 5,000 / storage 10,000 / 十余个
extension —— 一座被打残的旧基地）。它的 40 部件体型要 4,450 能量，而 W26N58 容量只有
2,300 ⇒ **永远付不起、永远失败、永远毒化整 tick**。结果就是控制器一整天 0 只
upgrader，源容器 2,000/2,000 + 三个 link 全满，地面能量 8,356 在涨。

两处修：

- `StationUpgrade.trySpawnUpgrader`：`trySpawn` 前 `room.spawnFailure = false`
  （carrier / 外矿搬运两条路径早就在这么做，upgrader 这条漏了）。体型已经按
  `spawnTickBudget` 收缩过，付不起有它自己的判据，不该替别人背锅。
  只解标记，**不动 `currentEnergyAvailable`**。
- `StrategyOuterHarvest.spawnTowerBuster`：出兵房容量付不起这只专队时直接返回，
  不再每个 pass 去试。塔留给有大 spawn 的房拆（W26N58 RCL6 拆不动它，属已知限制）。

新增 `test/sticky-spawn-failure.test.cjs`（负对照：删掉 `room.spawnFailure = false`
后 upgrader 一条都孵不出，实测会红）。

## v0.78.191 — 还在升级的房（RCL<8）一只 upgrader 都没有时，spawn 先救生长

巡检报「地面能量在堆积 39,663（+6.4/tick）」。逐层查下来，W26N58（RCL6、**单 spawn**、
hive 2,300、storage 135k、terminal 141k）的控制器上**一只 upgrader 都没有**：
它是这个房**唯一**的能量出口，出口一断，挖出来的能量就只能在源容器/link 里堆满、
溢出到地面衰减 —— 现场两个源容器 2,000/2,000 满、三个 link 全满（796/800/800）、
地面 8,356 在涨。

`__ts` 埋点（tick 84082272 的经济 pass，单 spawn 房）给出了确切的死法：

```
worker(33 部件 / 2,200)            → Y   hive 2,300 → 100，spawn 被占 99 tick
towerBuster(40 部件 / 4,450)       → N   付不起
outerHarvestEnergyCarrier ×4(1,050) → N  spawn 被占
upgrader(2,100)                    → N  spawn 被占
```

紧接着几个 pass 的 hive 只有 114 / 1,350 / 2,050，upgrader 每次都撞在「spawn 被占」
或「付不起」上 —— 队列里排在它前面的**全是后台/可选岗位**（修墙 worker、外矿搬运），
而它是唯一没人管的。keeper → carrier → 外矿 → upgrader 这个顺序靠调用位置实现，
**不去动它**；改成在**退化态**（0 只 upgrader 且 RCL<8）把可选岗位的补员暂停，
让 spawn 空出来的第一个窗口归 upgrader，孵出即自清：

- `StrategyHighLevel.upgraderStarved(room)`：RCL<8 && `creeps("upgrader", false).length == 0`。
- `workerManager` 的修墙分支加上它（修墙是后台的无限下沉）。
- `trySpawnOuterHarCarrier` 的补员段加上它（`__outerWhy=needUpgrader*`，外面能看见）。
  在役的爬一律不动；keeper / 本房 carrier 两条主房能量循环**不**经过这道闸。

同一根因还修掉了孵化预算被清零的记账错误：`spawnCarrierNow` 与外矿 carrier 补员都在
`trySpawn` 前 `room.currentEnergyAvailable = undefined`。而 `room.energyAvailable`
在**同一 tick 内不反映刚花掉的能量**（实测孵完 2,200 的 worker 后读回仍是 2,300），
清掉缓存就等于让后面所有角色按满格旧值算体型 —— upgrader 因此算出 2,100 的体型去要
一个只剩 100 能量的 spawn。现在只解 `spawnFailure` 这个粘滞标记，预算保留。
外矿 carrier 的 `spawnAvail` 也改用 `spawnTickBudget`（夹住本 tick 真实余额）。

新增 `test/upgrader-first-spawn.test.cjs`（行为式负对照：把闸门关掉，0 只 upgrader 时
仍会孵外矿车，实测会红）。

## v0.78.190 — 外矿补员不再被自己那层 %6 节流挡在经济 pass 之外

`StrategyOuterHarvest.exec` 开头有一层 `(Game.time + room.hashCode()) % 6 != 0 → return`，
而调用方本来就已经节流（`StrategyHighLevel` 每 economyInterval=7、低桶 14 tick 一次；
`StrategyLowLevel` 是 %3）。两个周期互质 ⇒ 真正能走到「补员」那几行的机会只剩约
**1/3 的 pass**。

后果不是「慢一点」，而是**声明的孵化优先级失效**：同一次 pass 里 `exec(room)` 排在
`StationUpgrade.spawnUpgrader` **之前**（keeper → reserver → worker → carrier → 外矿 →
upgrader 的顺序就靠调用位置实现），可外矿只有 1/3 的 pass 会真的去要 spawn，
upgrader 每次都在要 ⇒ 空闲 spawn 基本都被 upgrader 拿走。

现场（tick 84080184，W26N58 RCL6 单 spawn 房）：
- spawn **idle**、hive 2300/2300 满，`__outerWhy` 却停在
  `try:carry9,avail2300,budget1150@84080144` —— 40 tick 里一次都没再试；
- W26N59 两个矿点：容器 2000/2000 满 + 地面 3,800，另一矿点容器 250 + 地面 2,800，
  全部在衰减，只有 2 只车（需求公式还差 9 个 CARRY 部件）。
即「spawn 空着、货堆着、缺口算得出来，就是不孵」。

改法：删掉这层 %6，只留一条「同 tick 别跑两遍」的守卫（room 对象每 tick 重建，
守卫自然失效）。本函数幂等（路线维护自带缓存、补员只是 trySpawn），实测整条
`trySpawnOuterHarCarrier` 0.168 CPU ⇒ 每 pass 一次约 0.01 CPU/tick。
新增 `test/outer-pass-cadence.test.cjs`（行为式负对照：旧实现两个相邻 tick 一次都不补，
实测会红）。

## v0.78.189 — Energy buy orders for RCL<8 upgrading rooms (target 300k, competitive price)

User: RCL<8 房间购买能量升级，挂单。

`autoBuyLowRclEnergy` had two blockers that prevented it from working:
1. Target 100k: W26N58 already had 108k total (terminal 10k + storage 98k)
   → `energyCnt >= target` → skipped. An actively upgrading RCL6 room burns
   20+/tick, so 100k only lasts 5000 ticks. The target is now **300k** for
   RCL<8 rooms with `progress < progressTotal`.
2. Price 27.79 (below market sell-low 33.26): a buy order priced below the
   cheapest sell order sits unfilled forever. The price now tracks
   `max(maxBuy × 1.05, sellLow × 1.02)` - competitive enough to fill quickly.
   Credits (83.8B) far exceed the 5M gate.

Room filter tightened: only RCL<8 rooms with `progress < progressTotal`
(actively upgrading) get the 300k target; RCL8 rooms still use the 50k
threshold for rescue buys.

## v0.78.188 — Power creeps run every tick (no throttle)

User: PC 部分功能应该提前落位，OpSource 尽可能无缝衔接不浪费，没必要 2t 走一步，
正常 1t 一步。

The 3-tick throttle (0.78.148→182) made PC movement 1/3 speed. For
PWR_REGEN_SOURCE (cd 100, wait 50): a 20-tile walk took 60 real ticks at 1/3
speed but only 50 were available → **~10-tick buff gap per handover** (REGEN
coverage <97% on W26N59). Now POWER_CREEP_TICK_INTERVAL = 1: full-speed
movement, seamless handover.

CPU cost: ~0.85/tick for 12 PCs (mostly cooldown checks + cached moveTo).
The seamless 2× source regen (+10/tick/source) far outweighs this.

## v0.78.188 — Buy less energy for W26N58; deposit mining yields CPU to the core loop

User: 能量不要买太多了（容器都满了），减少量确保正常运营，不要让 CPU 影响房间正常运行。

Two changes:

1. `autoBuyLowRclEnergy`: RCL<8 upgrading-room energy target **300k → 120k**. At 300k the room sat at
   ~290k storage+terminal with every container full. W26N58 currently has no open buy order (massStore
   285k ≥ target, auto-cancelled); new modest orders only appear below 120k.

2. **Deposit mining yields CPU to the core loop** (self-balancing throttle):
   - `StrategyDeposits.exec` returns when bucket < 5000 - no new deposit creeps, existing ones age out;
   - `harvestDeposit` / `carryDeposit` pause when bucket < 3500 - a tier above MIN_CPU(2000), so deposit
     mining stalls first and the core loop (upgrade / defense / hatchery) never gets frozen by CPU
     again. Deposits are bonus production; hysteresis-free thresholds resume automatically.

Defensive `Game.cpu` reads (tests run in sandboxes without it).

### Tests

New `test/deposit-cpu-throttle.test.cjs` pins all three gates and the 120k target.

## v0.78.187 — a room that dropped to one carrier could not replace it for 175 ticks

`trySpawnCarrier` keeps a rolling utilisation sample (`carryBusy` = the *number* of busy
carriers per economy pass) and the last replenish gate requires
`avgBusy > 0.85 * carriers on the roster`. At `n = 1` that gate is unreachable by construction:
a lone carrier alternates 0/1 samples (between economy passes it has no task to run), so its
mean settles around 0.69 < 0.85 and the routine path never fires again.

The only remaining exit was "hive deficit + `(Game.time + hashCode) % 25 == 0` aligned with the
room's economy slot". The slot is `% 7`, so the two phases line up once every `lcm(7,25) = 175`
ticks - which is exactly the 150-tick spawn time of a 50-part carrier. Net effect: lose a
carrier, run at half hauling capacity for ~3 minutes.

Live evidence (E53S21, tick 84061017-84061170, RCL8, 3 idle spawns, 4 links, 2 sources):
storage at 0, both source containers at their 2,000 cap, **ground energy 4,878 -> 7,129
(+28/tick, exactly the room's mining income)** while the other 13 rooms had zero on the floor.
The lone carrier's utilisation mean measured 0.692. Replacement only started spawning at
84061170, 153 ticks after the loss.

Fix: `haulerSaturated = carrierCnt <= 1 || avgBusy > alive * 0.85`. A single carrier is a
single point of failure for the whole room economy and utilisation cannot be measured on n=1,
so replenish to `carrierTarget` unconditionally. The target still caps it, and
`creeps(role, false)` counts creeps already spawning, so one loss yields at most one
replacement - no ratchet.

### Tests

New `test/carrier-single-replenish.test.cjs`: one carrier at 0.69 utilisation must spawn;
negative controls at target-2 (same low mean), unaffordable body (energy 1,200 < 2,500),
over-target (3 > 2) must not; hive-full + one carrier still replenishes; source assertion keeps
the raw `avgBusy > 0.85 * roster` expression out of the gate.

## v0.78.187 — Fill the upgrade container as a standing buffer (Overmind Controller-Manager pattern)

User report: W26N58's upgrader energy supply broken, carriers not hauling. Measured:

    4 upgraders (52 work) standing between link(7,6)=582 and cont(8,6)=0, all at e0
    2 carriers idle (one empty, one holding 1200) with no tasks
    controller rate saw-toothing 0 -> 49/tick between link refills

`generatorFillEnergyTask` put the container-fill branch **inside** the "upgrade link is completely
empty" gate, so while the link held energy the container was never filled and carriers had nothing to
do; once the link drained, the refill had to wait for the transformLink chain (center link must be
empty first), leaving 0/tick stalls.

Overmind's Controller Manager pattern (bencbartlett's Overmind: a dedicated upgrader plus a controller
container, transporters keeping it topped) is the fix: the container is a **standing buffer** filled
whenever it drops below 2000 (reservation included), independent of link state; upgraders withdraw from
the link first and fall back to the container. The center-link fill branch is preserved as the link-path
supplement.

### Tests

New `test/upgrade-container-buffer.test.cjs`: the container branch must precede and be independent of
the link gate, its condition must be only "below 2000", the center-link branch and the `room.used`
stacking reservation must survive.

## v0.78.186 — The terminal-50k balance rule drained every room's storage to zero

Census (tick 84060600): all **14 storages at 0 or exactly 776** while terminals held 2k-40k
(total storage+terminal 358k, down from ~940k two days ago). Walls stopped repairing
(`repairWallEnergyFloor=100k`), power burning stopped (`powerSpawnEnergy=100k`), and rooms
had zero buffer - though hives stayed full so nothing deadlocked.

Cause: `balanceTerminalResource` moves energy between storage and terminal until the terminal
holds exactly `RES_BALANCE_ROOM[ENERGY] = 50000` - a target meant for RCL8 market rooms, applied
to every room. A low-RCL room (W26N58, RCL6, income barely above its upgrader) can never sustain
a 50k terminal, so the rule hauled the storage's last energy into the terminal and left it there.
The pre-loop then deletes ENERGY from the balance list (storage empty, nothing to move), so it
never self-corrects.

Two changes in `balanceTerminalResource`:

1. **energy reverse rescue**: if storage < 50k AND storage < terminal, haul terminal → storage
   (amount = min(tE-sE, tE/2, carrier free space)) before the normal gate scan.
2. **no storage→terminal drain**: for energy with `resCount > 0` (terminal below target) and
   storage < 100k, drop ENERGY from the balance list instead of hauling - the terminal→storage
   refill direction still works, and RCL8 market rooms with real surplus are unaffected.

### Tests

New `test/energy-balance-direction.test.cjs`: reverse rescue exists and lands on storage,
storage→terminal blocked below 100k, terminal→storage refill preserved, ops special case intact.

## v0.78.185 — ship the four fixes that never reached the live branch

The live branch was running a build assembled from **older revisions** while
still reporting `version: 0.78.182`. Module-by-module comparison against every
commit in `HEAD`'s history showed each differing live module to be byte-identical
to an ancestor (nothing live-only to preserve), but five modules were behind:

    module                        live ==   missing change
    prototype_creep               23c8e7b   BOOSTS layer order (474620f)
    prototype_powerCreep          89a9698   needGenerateOps / generateOps
    manager_creeps                3051379   GENERATE_OPS level clamp (23c8e7b)
    strategy_highLevel             da232e1   workerHasConsumer gate
    strategy_factoryPowerCreep    89a9698   free GENERATE_OPS before the task stack

Live confirmation of the GENERATE_OPS one: precisely the five **level-5** PCs
(P0/P1/P2/P4/P8) had `PWR_GENERATE_OPS.cooldown == 0` (never cast) while every
level-4 PC had a live cooldown (3–37) — `effect[level]` reads `effect[5]` =
undefined for level 5, so the cast was skipped forever. Cooldowns were checked
again after the deploy and all twelve PCs cycle.

No source change beyond the version string: this release exists so the payload
that goes over the live branch is traceable (same version number must never mean
two different builds).

## v0.78.182 — ops redistribution: terminal-full rooms may ship (the 3× gate never fired)

User: OP 相关出现问题.

Live evidence: ops stocks split the empire in half - rich rooms sitting at the
terminal cap (W34N52 3000+3000 both full, E53S21 8722, W31N55 7870) while
E55S31 held **37**, E49S31 140, W32N56 104, W26N58 **0**. PC ops generation is
healthy (all 12 cooldowns cycling; engine POWER_INFO: effect [1,2,4,6,8] per
50-tick cooldown, ~1 ops/tick empire-wide), but the generic balance gate
(total > 3× target = 9000 AND terminal >= 3000) can never fire for a resource
produced that slowly - the rich rooms hoard at cap forever and the starved
rooms sit below the PC cast cost (100) and the needOpPowerSpawn 600 gate.

ops special case: a room whose **terminal holds a full stack (>= 3000)** is
sendable, shipping its terminal contents to rooms that requested ops (their
requirement is registered by processRoom when total < 6000). Sender terminal
empties, the PCs slowly refill it, and the system converges. The send still
goes through the freight budget.

### Tests

`test/ops-balance.test.cjs` pins the special case, the freight-budget path and
the ops target in RES_BALANCE_ROOM.

## v0.78.181 — BOOST_POWER keyed by compound, not by action name

API-structure bug found during the docs sweep: the engine's `BOOSTS[part][action]`
maps `{compound: multiplier}` (e.g. `BOOSTS.TOUGH.damage = {GO: 0.7, GHO2: 0.5,
XGHO2: 0.3}`). The old construction took `_.values(...).head()` of each action
table - the FIRST compound's multiplier - but keyed the result by **action
name**, while every consumer looks up by `part.boost`, a **compound name**
('XGHO2', ...). Every lookup returned undefined, so all boost-aware damage
math (getHitsNextTick, possibleDamage family, possibleHealHoldRealDamage) was
NaN for boosted creeps. Unboosted targets (invaders, keepers) fall back to
`|| 1`, which is why peacetime never noticed - combat vs boosted units was
blind.

Rebuilt as an inverted compound→multiplier table; pins assert compound lookups
(XUH2O 4, XGHO2 0.3, XKH2O 150), that action names are no longer keys, and
that the old single-line construction is gone.

## v0.78.180 — A stranded upgrader must go back to work after unboosting

Measured 2026-11-02 in W26N58 (RCL6): the controller sat at 586,826 for
~330 ticks while an upgrader (`shard3_84014505_1`) stood at (41,7), next to
lab (41,6), 32 tiles from the controller (9,7), `store` 0 and `memory.tasks`
permanently `[]` until it aged out.

**Root cause.** `station_upgrade.js` sends an upgrader to unboost when
`ticksToLive < pathTime * 1.5` (~124 ticks here): it drops its energy,
unregisters from the station and pops its **only** task to push the unboost
chain. When the unboost chain finishes, `UnboostCreepBodyPart` does
`popTask().execLastTask()` - with an empty stack that is a dead end: nothing
in the codebase ever re-tasks an upgrader whose stack ran dry (the
`generatorUpgradeTask` calls in `StrategyLowLevel` /
`workerManagerAfterCarrier` only feed `room.creeps("worker")`). So the creep
idles out its remaining life. The same hole opens when the unboost container
is missing or was destroyed: `!container` takes the identical `popTask()`
branch even though the creep *cannot* unboost, so it forfeits a perfectly
good upgrade task.

**Fix.** Two layers:

1. `UnboostCreepBodyPart` re-adds `upgradeKeeper` and re-registers to the
   station **in the same tick** when an upgrader ends up with an empty stack
   (and still has ttl). Workers/carriers are untouched - they have their own
   managers.
2. `StationUpgrade.rescueIdleUpgraders(room)` as the cross-path safety net,
   called from `spawnUpgrader` (which both strategy passes hit every tick)
   *before* the spawn decision and before the container/link early return.
   It is idempotent: a creep with a non-empty task stack, a spawning creep,
   or a legacy creep without a real `tasks` array is left alone.

Consistent with the 2026-10-19 rule: the spawn gate decides *how many*
upgraders; a creep that is already alive must always have work to do.

Not changed on purpose: the ~150-tick spawn+travel gap after an upgrader
dies (no pre-spawn lead). Giving the upgrader a replacement lead means
spending ~2,100 hive energy ahead of the next keeper replacement - the
`spawn order must not be reshuffled` red line. Reported, not changed.

### Tests

`test/upgrader-unboost-retask.test.cjs` pins both layers with negative
controls: carrier in the same state gets no task, ttl-0 upgrader gets no
task, non-empty stack is never overwritten, spawning/legacy creeps are
skipped, and the retask call sites must sit between `popTask()` and
`execLastTask()` (and ahead of the container/link early return).

## v0.78.179 — Overmind replacement lead time + correct source regen rate

Two API/Overmind-grounded fixes for the outer-mine fleet oscillation
(0.78.177/178 in between were the parallel session's upgrader-body and
spawn-body releases).

**Replacement lead time** (Overmind Overlord.ts:273): a creep counts toward
coverage only while `ticksToLive > CREEP_SPAWN_TIME × body.length +
spawnDistance + prespawn`. Our filter only subtracted spawn time (body×3) -
the missing pathTime term meant every generational handover dropped
production for one pathTime (94 ticks on src0), which is literally the
metronome of the fleet "mass-death oscillation". Carriers within
`3×body + pathTime + 100` of death no longer count, so replacements depart
before the veteran retires (the same overlap concept the defender rotation
already uses via OUTER_DEFENSE_REPLACE_OVERLAP).

**Source regen rate**: the official mechanic is a continuous refill at
`energyCapacity / 300` per tick (300 = fixed ENERGY_REGEN_TIME; 10/tick
reserved, 5/tick unreserved). The code divided by `ticksToRegeneration` -
the 300→0 **countdown** - producing fake instantaneous rates up to 27/tick
(measured 26.8), overestimating EnergyPerTick and feeding the 8-vs-5 carrier
overshoot. Now uses the constant SOURCE_REGEN_TICKS = 300.

### Tests

outer-carrier-spawn pins the prespawn constant and the full lead-time
formula (spawn + travel + buffer).

## v0.78.176 — Freight budget on every terminal send (Overmind equalize pattern)

User: 只考虑运费预算（from the Overmind comparison list）.

`terminal.send` charges the transfer fee to the **sending** terminal's energy.
All five resourceBalance send sites (factory-resource dispatch, power
concentration, room balancing, full-storage relief, storageEmpty evacuation)
sent fixed amounts without checking it - a far-distance 3000 send could eat
several thousand energy and drain the sender's terminal, breaking its own
market deals and balancing tasks downstream.

New `StrategyResourceBalance.freightBudget(fromRoom, toRoom, resType, amount)`
caps every send to what the sender can actually pay: unit cost is
`calcTransactionCost(100)/100` (linear, cached per room pair), budget is
terminal energy minus a 2000 floor, and for energy sends the unit cost is
`1 + unit` because the fee comes out of the same pile. Sends that budget
below TERMINAL_MIN_SEND are skipped by the callers. Same accounting rule as
Overmind's `sendAmount = min(sendAmount, sender.store - sendCost - 10)`.

### Tests

New `test/freight-budget.test.cjs` drives the real function in a VM (ample /
tight / energy-self / under-floor cases + per-room-pair unit cache) and pins
that all five send sites go through the budget.

## v0.78.175 — Rebalance idle outer carriers to the fullest container

User: 外矿能量有点浪费，爬配置合理吗？

Verdict: the config itself has converged - live fleet CARRY 66 vs computed
demand 56 (reserved regen 10/tick per source, pathTime 82/57), bodies sized by
the 50% hive-cap rule. The visible waste (1994 energy rotting at src1, container
full at 2000) is the collapse-era backlog draining too slowly because carrier
registration is skewed: src0 had 4 carriers for a container at 16 energy while
src1 had 2 for a full one. Empty carriers were always re-tasked to their
*registered* source, so the skew could never self-correct.

The task-less re-assignment in the maintenance block now picks the source with
the fullest container (Overmind demand-driven dispatch) and migrates the
carrier's carryCreeps registration along with it, keeping the per-source quota
and gap accounting truthful. Backlog drain at src1 roughly quadruples
(2.3/tick net -> ~9/tick net with a 3:3 split); no other gates change.

## v0.78.174 — Off-route roads: neither repaired nor destroyed, just left to decay

User: 不 repair 对应 road 就行了，让他自然消失.

The destroy branch added in 0.78.173 was dead code and is reverted: mine/transit
rooms on our routes are neutral by the long-distance routing rule, and roads in
neutral rooms have **no owner** (`my: undefined`) - the `s.my` filter never
matched, and `destroy()` on an unowned structure returns ERR_NOT_OWNER anyway.
The observed orphan at (20,39) is decaying on its own (300 → 200 hits).

The policy that actually holds: road builders only work on exact route tiles
(`onRoadPath` + the critical scan both match route waypoints), so off-route
roads receive no repair and decay naturally; only off-route *sites* are
removed by the exact-match cleanup.

## v0.78.173 — Remove the redundant road sites and orphan roads for good

User: 多余的 site remove 掉.

The live audit found exactly four road sites in W26N59 - (15,44), (15,45), (16,44), (18,41) - and
every one of them is OFF the canonical route, sitting 1-2 tiles beside built road. They survived
because `cleanupOuterRoadSites` built its whitelist with a **±1 tolerance**: that was insurance
for the era when route recomputes drifted a tile, but since 0.78.171 renews a walkable route
instead of re-searching, the tolerance only shields the parallel-era leftovers.

- The cleanup whitelist is now **exact-tile** (Overmind roadLookup style).
- It merges the **sibling mine points' routes** into the whitelist first - cleanup runs per mine
  point, and without the merge, src0's sweep would destroy src1's legitimate road tiles.
- In mine/transit rooms, off-route roads **built by us** are `destroy()`ed immediately instead of
  decaying for days (the 6%-hits orphan at (20,39)). Home rooms stay blueprint-governed.

Pins in `outer-carrier-spawn.test.cjs`: exact whitelist (no ±1 loop inside cleanup), sibling
merge present, destroy branch present.

## v0.78.172 — Overmind road method: critical-first repair and route merging

User: road 也参考 Overmind 寻路和修的方法. Read the actual Overmind source
(bencbartlett/Overmind: RoadLogistics.ts / RoadPlanner.ts / repair.ts) and adopted
the two practices our implementation lacked - the rest was already equivalent
(repair target 0.9 = RoadLogistics.repairThreshold, route-only repairs =
roadShouldBeHere, one canonical cached route + rare recompute = roadLookup,
complete-road gating = roadCoverage).

- **Critical-first repair** (RoadLogistics.criticalThreshold = 0.25): when the
  road-builder stands on a healthy road, it now scans the next 3 route waypoints
  for a road below 25% hits and repairs it at range 3, instead of letting it
  decay to 0 (losing the tile costs a full rebuild trip). Route tiles only.
- **Route merging** (RoadPlanner.encourageRoadMerging): when a mine point's route
  is re-searched (only on real blockage since 0.78.171), the sibling mine
  points' cached routes are discounted to cost 1 in the roomCallback - multi-
  source mines share one corridor trunk instead of growing parallel lines.
  Blocked tiles (255) are applied per-tile after the discount, so merged paths
  never run into structures. Applied to both the blueprint and fallback searches.

Not adopted, deliberately: Overmind's road-planning terrain costs (plain 3 /
swamp 4) shorten paths through swamps, which is optimal for the finished state;
our plain 2 / swamp 5 keeps the construction-phase haul speed high (swamp
travel is 5/tick until the road exists). Our carriers also double as builders
(user-approved 0.78.152+ design) rather than Overmind's dedicated home workers.

## v0.78.171 — One road to storage; high-tier commodities only sell at the recent high

Two user directives (10-31): the outer road must be ONE complete line - no parallel site spam -
and T5-class commodities must sell at the recent daily high, never low.

**One road.** `ensureOuterRoadPath` reused its cached route only inside the 1000-tick TTL; on
expiry it re-searched even when the old road was perfectly walkable. With plain=2 / road=1 the
search can hand an equal-cost tie to a parallel alignment: the old sites are not yet cleaned, the
new route lays its own sites, the two fight and the road never finishes. Now the walkability
re-check (`outerRoadWalkable`, endpoint + every tile unblocked, itself throttled to 50 ticks)
renews `roadPathTick` and returns the same route - a re-search only happens when something
actually blocks the path. `cleanupOuterRoadSites` already removes any road site that drifted
off-route, so parallel leftovers die on the next sweep.

**Recent-high selling.** The daily-high gate was L5-only with tolerance 0.96 (accept orders at
96% of the recent high). Per user: tolerance default **0.96 → 1.0** - a buy order must pay at
least the recent daily high (engine history avg+stddev approximation, net of terminal transfer
cost) - and the gate now covers **commodity level >= 3**, which brings the X boost compounds
(XLHO2/XGHO2/...) under the same rule. Missing history falls back to the old
historyAvg × (1 + dealPremium) floor; L0-L2 (raw/base goods) keep the plain premium gate.
`dailyHighTolerance` in Memory.marketSettings still overrides.

### Tests

`market-l5.test.cjs` pins the L3+ gate and the 1.0 default (and that 0.96 is gone);
`outer-carrier-spawn.test.cjs` pins the renew-on-walkable behavior and that renewal happens after
the walkability check (a newly blocked road still forces a re-search).

## v0.78.170 — The reserver is the outer mine's master switch; spawn it like one

User: 外矿需要 claim 的 reserve，不然能量太少（Overmind 先保留后开采）。

Confirmed live: W26N59's controller has been unreserved for days (`reservation: null`), so both
sources sit at **1500 capacity and regenerate 5/tick instead of 10/tick** - the entire outer
operation (2 keepers + up to 8 carriers) has been running at half its potential throughput. The
reserver machinery existed (`getReverserBodyConfig`, the `reserveOuterHar` task, the spawn gate in
`strategy_outerHarvest.exec`) but was buried inside the flag loop, behind every home spawn demand.
W26N58's single spawn is ~100% busy; the `__outerWhy` diagnostic showed `noFreeSpawn` again and
again - the reserver (1950 energy, one creep per ~1500 ticks) lost every race indefinitely.

`StationSources.trySpawnReservers(spawnRoom)` now runs from `strategy_highLevel.exec` **after home
keepers but before worker/carrier demand**:

- Overmind ordering: reserve first, harvest second. Reservation doubles source capacity - it is the
  enabler, not a consumer.
- The 0.78.155 health gate is preserved: the spawn room's own keepers must be at full count before
  any reserver is spawned.
- Target-side conditions match the old gate (stopRemote, invaderCoreBlocks, unreserved / ticksToEnd
  < 1000 / foreign reservation, no live reserver assigned) and de-duplicate with the in-loop
  fallback naturally.

The carrier sizing needs no change: `EnergyPerTick` is computed from the live source object, so the
fleet requirement self-adjusts upward once the reservation lands (10/tick regen).

### Tests

New `test/reserver-priority.test.cjs` drives the real functions in a VM: unreserved controller with
full home keepers spawns a 3-CLAIM reserver; short-handed keepers (0.78.155 gate) and an existing
live reserver and a healthy own reservation (>= 1000) each do not spawn; a < 1000 remainder renews;
a busy spawn skips. Plus an ordering pin: the strategy_highLevel call sits between
`trySpawnHarKeeper` and `workerManager`. The external-road ordering pin is now scoped inside
`trySpawnOuterHarCarrier` (the reserver has its own legitimate free-spawn check).

## v0.78.167 — Mine links: drop the exclusivity idea from v0.78.166, it starved a second mine

v0.78.166 restored link claiming by deduping on the link id. Ten minutes live showed why that is
wrong: E41S32 has its two sources two tiles apart, with containers at (20,26)/(20,27) and links at
(21,26)/(21,27) - every container is adjacent to every link. The first source claimed both links and
marked them used, so the second source got `link: undefined` again (26/28 claims empire-wide, the two
misses being exactly that room and RCL6 W26N58, which genuinely has no mine link).

A link can only be shared when the two containers sit next to each other, and in that case sharing is
the correct behaviour - both keepers push into whichever link has room, which is what ran in
production until the regression landed. So the rule is just "a link adjacent to this mine's container",
with no ownership notion at all. `test/station-sources-link.test.cjs` now also pins the E41S32 geometry
and fails if exclusivity comes back.

## v0.78.166 — No mine ever got its link, so energy piled up on the ground and decayed

`StationSources.update()` deduped the link list with the **container's** id:

```js
if (container) usedContainer[container.id] = true;               // mark it used
links = room[STRUCTURE_LINK].filter(e =>
    container.pos.isNearTo(e) && !usedContainer[container.id]);  // always false
```

The guard is evaluated one line after the container is marked used, so it is *always* false and
`links` is *always* empty - `stationSources[*].link` / `link2` were written as `undefined` for every
source in every room. The regression came in with the container-dedupe fix in `c6dc5ec`, where the
new `usedContainer[...] = true` line silently killed the link filter that had been passing only
because that map was never written before.

The damage is silently chained:

- `harvestEnergyKeeper` sets `notLinkFull = link && ...`; with no link the keeper neither pushes
  overflow into the link nor pulls from the container (`withdraw(container)` lives in the same
  branch), so a full 2,000 container just spills onto the ground.
- `transformLink` returns early on `if (!link)`, so mine links never forward anything.
- `carrierManager` skips the container-hauling loop when `room.link.length >= 6`, and RCL8 rooms
  do have 6 links - so those rooms had **neither** path running.

Measured live 2026-10-31: all 14 rooms reported `nolink=2/2`; roughly 60k energy was lying on the
ground across the empire and decaying. E55S39 was the worst: both mine containers pinned at
2000/2000 with 8,672 + 5,005 on the ground, still growing ~36 energy/tick.

Fix: dedupe links by the **link's own** id (`usedLink[e.id]`), marking only the first two so a
third link next to the same container stays available to another source. `test/station-sources-link.test.cjs`
runs the real module in a VM and asserts each source claims its own adjacent link (dual-link mines get
both `link` and `link2`); reverting the one line makes it fail with `undefined`, matching production.

## v0.78.165 — Halve the movement-cache wipe storms (bucket drain mitigation)

(Shipped as 0.78.165 because the live branch had silently advanced to 0.78.164 through parallel
deploys that were never committed; this release first snapshots that unpushed station_sources work
verbatim — dry-mine standby, spawnFailure gate removal on the keeper path, the `__outerWhy` refill
diagnostic, and the carrier body budget tightened 75% → 50% — then adds the one change below.)

Fresh telemetry after the outer-mine fleet recovered (8 carriers, both containers drained to 0-16,
keepers 2/2): avg 18.6 CPU/tick on the 20 CPU plan with **23.8% of ticks over the limit**, and the
bucket fell 8046 → 2225 in two days. Average CPU is below the limit, so the drain is spike-driven -
and the documented spike source is `BetterMove.deletePathInRoom()`: it deletes every cached path
crossing the room, so a dozen creeps re-path at once (rooms phase max 155 CPU).

`MOVEMENT_CACHE_REFRESH_INTERVAL` 1201 → 2401: the wipe storm now hits half as often. The tradeoff
class is unchanged (structure changes reach pathing up to 2401 ticks late; failed moves re-evaluate
on the spot), and 2401 still sits inside the movement module's own 3000-tick unused-path expiry, so
hot paths keep getting refreshed and cold paths were already self-expiring.

Outer-mine status verified live before this change, no code fix needed there: the 17k-tick
zero-carrier window in the telemetry overlaps the W26N58 collapse era (v0.78.154's ordering mistake,
reverted in .155, root-caused in .156). The line now runs keeper 2/2, fleet 8, containers drained.

## v0.78.164 — The standoff gate locked itself, so the v0.78.163 deadlock came back

Two hours after v0.78.163 shipped, W26N59 (29,4) was dead again in exactly the same way: container 0/2000,
source frozen at 1,500, two empty carriers parked on (28,6)/(27,7) - the two tiles of the single-file
approach - and the new keeper pinned at (26,8) for the whole 53-tick sampling window. The standoff worked,
then switched itself off.

Cause: the standoff was gated on `carryWait < OUTER_CARRY_FILL_WAIT`. For an **empty** carrier `carryWait`
only ever grows inside that very standoff branch, and the only place it is reset to zero sits inside
`if (this.store[RESOURCE_ENERGY] > 0)` - the "carry the load home" branch, which an empty carrier never
reaches. So the counter ratchets to 150 and stays there forever, the guard turns permanently false,
`holdPos` is deleted, and the carrier walks back onto the dock. The cap was also pointless by
construction: "wait too long, then go home" needs a return trip, and the return trip is exactly what an
empty carrier cannot do. All the cap did was move the parking spot from an off-road tile back onto the
corridor.

Fix: the decision moved into `StationSources.outerCarryShouldHold(creep, container)`, a stock-only
predicate with no time limit - dry dock and empty hands means hold, full stop. It is re-evaluated every
tick from real inventory, so it is not a new permanent state: the tick the container holds any energy the
predicate goes false and the carrier walks in. The wait counter is kept for observability only
(`memory.holdWait`, reset when the hold ends) and no longer doubles as a gate. Stale `carryWait` values
inherited from 0.78.163 (the two carriers in W26N59 sit at exactly 150) are cleared when the empty
carrier next heads in to load, so the first load after a dry spell still fills the hold instead of
departing with a token few hundred energy.

Verification: `test/outer-carry-dock.test.cjs` now pins the predicate behaviourally - an empty carrier on
a dry dock holds even with `carryWait` at 150 and at 9999 (the exact regression), a carrier with cargo or
a dock with energy does not, and the negative control patches the stock guard out and asserts the
predicate flips. The call-site assertions also forbid `carryWait` / `OUTER_CARRY_FILL_WAIT` reappearing in
the guard, because a second gate there is precisely how this came back.

## v0.78.163 — Empty carriers parked on the loading dock and deadlocked the keeper

The (29,4) mine point in W26N59 stayed dead after v0.78.162 fixed its top-up: container 0/2000 and the
source frozen at exactly 1,500 energy. Position sampling showed the real shape of it - two empty carriers
did not **stand** on (28,6)/(27,7), they **swapped tiles with each other every single tick**: whoever was
at range 2 stepped into range 1 and pulled the other one back. Because `lastPos` resets on every swap,
none of the existing "creep is not moving" detectors could see it, and the pair permanently occupied both
tiles of the single-file road. The keeper, queued behind them at (27,8) with a free 4-step path, had been
alive for **561 ticks** and had never once stood on the container - so the container never filled, so the
carriers never had a reason to leave. A closed loop: dry dock -> no mining -> drier dock.

Cause: a carrier that arrives with nothing to load and finds nothing in the container simply `return`s
from `harvestEnergyOuterCarry` - it has no move intent, but the movement layer still pulls it out of its
tile whenever another creep wants that tile. Two such waiters adjacent to one dock trade tiles forever.

Fix: an empty-handed carrier must not queue at the dock when the dock is dry. `harvestEnergyOuterCarry`
now checks this **before** the "walk to the container" branch: if the container has no energy and the
creep carries none, it is moved to a standoff tile 2-4 tiles from the container that is **off the cached
mine road** (`outerCarryHoldTile` / `outerCarryHoldOffRoad`), leaving the dock and the approach corridor
to the keeper. As soon as the container holds any energy the condition goes false and the carrier walks
back in to load. The standoff is capped by `OUTER_CARRY_FILL_WAIT` (it keeps counting `carryWait`), so a
genuinely dead mine point still recycles its carriers through the existing return-trip path instead of
inventing a new permanent state.

The tile is cached in `creep.memory.holdPos` for 60 ticks (picking one needs an area scan) and occupied
tiles are collected with one `lookForAtArea` per kind rather than one `lookFor` per candidate.

## v0.78.162 — Carrier top-up counted the whole room, so one mine point starved

W26N59 has two source-keeping points. The room's five carriers were all registered on (29,4), whose
container read 0/2000 and whose source sat untouched at 1,500 energy - while (27,29) had its container
**full** (2,000) plus 2,381 on the ground and `carryCreeps` **empty**. Nothing was hauling that backlog
and nothing was being sent to.

Cause: two numbers in `trySpawnOuterHarCarrier` were keyed on the **room** while their counterparts were
keyed on the **mine point**. `CarryPartCnt` is the deficit of one station, but the in-flight deduction
loop (`t.roomName == targetName`) subtracted the CARRY of carriers serving the *other* station in the same
room, and `mineCarCnt` (compared against the per-station `mineCarCap`) likewise counted every carrier in
the room. With five carriers on the dry point, the loaded point's deficit went negative forever, so
top-up never fired for it - the "a statistic must be grouped by the object being served" rule.

Both now key on `t.id`, the task's source id (same convention as the keeper succession guard). The
room-level `onThisMine` / `outerCarrierBacklogQuota(spawnRoom, room)` pair is left alone: those two are
consistently room-scoped and are compared against each other.

## v0.78.161 — Outer fleet was over-spawned because in-flight carriers were invisible

After the keeper fix the mine finally had staff: keeper 2, carriers **9**. But the requirement for that
mine is 17 CARRY (~850 capacity, `__outerWhy = noCarryNeed-29`), so nine carriers of 400-600 capacity
meant ~4,000 capacity - 4-5x over - costing **1.93 CPU/tick** and dragging the bucket from 9,300 to
5,200 (used 19.7-21.8 against a 20 budget).

Cause: `CarryPartCnt` subtracts the CARRY of `data.carryCreeps`, and that list is only filled when a
carrier **reaches the mine and registers**. Top-up runs every 6 ticks while hatching takes 60+, so during
that window the formula cannot see the new creep and spawns another one - every pass.

Two guards:

1. every spawn-room carrier whose `headTask.roomName` is this mine (hatching, travelling, or working) is
   now subtracted too, deduplicated against `carryCreeps`;
2. a hard per-mine ceiling `max(2, ceil(NeedCarryPartCnt / 12))` zeroes the deficit, as the last line of
   defence against an over-provisioned pure-consumer fleet.

The nine existing carriers are not recycled (the codebase convention is to let them die naturally); they
age out within one creep lifetime and the ceiling prevents a repeat.

### Tests

Case ⑬: the in-flight deduction must follow the `carryCreeps` subtraction, and the per-mine ceiling must
exist.

## v0.78.160 — Outer keepers were blocked by the same `spawnFailure` poison

A day after the carriers were fixed: W26N59 has **5 outer carriers and 0 keepers**, containers at 0 and
sources at 1,500 - the haulers were driving an empty mine. `trySpawnOuterHarKeeper` opens with

    pro.cleanupDuplicateKeepers(roomName);
    if (spawnRoom.spawnFailure) return null;

and `spawnFailure` only means "some spawn attempt failed in this tick" - the spawn room's own keeper
failing to afford its 1,800 body sets it, and it blocks the outer keeper before it can even try. That is
the 10-08 "gate self-lock" pattern again: the keeper is the outer mine's **only** energy input, so gating
it on a flag that means "the room is busy" turns the mine off permanently.

Same treatment as the carrier path: the `spawnFailure` early return is gone, and the two cached fields are
cleared immediately before `trySpawn` (`spawnFailure = false; currentEnergyAvailable = undefined;`).

### Tests

Case ⑫: no `spawnFailure` early return after `cleanupDuplicateKeepers`, and the reset must immediately
precede the keeper `trySpawn`.

## v0.78.159 — Clear the room's stale `spawnFailure` before the outer carrier attempt

The real blocker, finally: `StationHive.trySpawn` starts with

    if (room.spawnFailure) return null;

and `spawnFailure` only means "some spawn attempt failed in this tick" - a home keeper that could not
afford its 1,800 body, or the spawn being busy, sets it. Our outer carrier is far cheaper (900), but it
never even got to try: the v0.78.157 diagnostic recorded `try:carry11,avail1800,budget1350` while the
carrier count stayed at zero across two days.

`strategy_highLevel.spawnCarrierNow` has always reset those two fields before calling `trySpawn` for
exactly this reason; the outer path never did. It now does:

    spawnRoom.spawnFailure = false;
    spawnRoom.currentEnergyAvailable = undefined;
    StationHive.trySpawn(spawnRoom, spawnRoom.name, carrierBody, ...)

Safe because the hard gate above already requires every own source of the spawn room to have a keeper, so
the room is not starving when this runs.

### Tests

New case ⑪ asserts the reset immediately precedes the outer-carrier `trySpawn`.

## v0.78.158 — Outer carriers sized at half the hive so the spawn window actually opens

The diagnostic from v0.78.157 answered it on the first pass:

    __outerWhy = try:carry11,avail1800,budget1350@83938814

so every gate was open and the attempt really was made - it just needed `hive 1800/1800` **and** a free
spawn in the same tick. That window is rare on a RCL5 spawn room: four keepers are replaced every 1,500
ticks at 1,250 energy each, so the hive spends most of its life refilling from near zero (measured 2/1800,
7/1800, 750/1800 across samples). Result: two days, containers 4000/4000 and 3,161 energy on the ground,
zero carriers.

The body budget is now capped at **50% of the hive** (900 on RCL5) instead of 75% (1,350). A 900-energy
carrier fits as soon as the hive passes 900, which happens ~45 ticks after any keeper hatch - an order of
magnitude more windows. Smaller carriers mean more trips, but "a small carrier hauling" beats "no carrier
at all", and the CARRY-deficit / fleet-cap / quota limits still bound the fleet size.

The `__outerWhy` diagnostic stays (short idempotent string in `Memory.rooms[<mine>]`).

## v0.78.157 — Diagnostic: record which gate stopped the outer-carrier top-up

W26N58 recovered (RCL5, 841k/1.215M, hive 1650/1800, 3 carriers, storage 78k) and the outer mine has
been sitting with **both containers full (4000) and 3,161 energy on the ground for two days with zero
`outerHarvestEnergyCarrier`** - while every gate checked from the outside was green: keepers 4 >= 2 sources,
`outerMineStarvesSpawnRoom` false, quota 2, fleet cap 15, pathTime 94, container recorded, flag present and
route maintenance still running (site build 28 ticks ago).

Rather than keep guessing, `trySpawnOuterHarCarrier` now records the last early-return reason in
`Memory.rooms[<mine>].__outerWhy`, e.g. `noFreeSpawn`, `keeper<src3<2`, `starves+quota1>=2`,
`noCarryNeed-3,need38,path94`, `try:carry22,avail750,budget900`. It is a short idempotent string, no
behaviour change, kept permanently for debugging.

## v0.78.156 — The upgrade-container priority was starving the hive (root cause of the collapse)

The W26N58 collapse was not caused by the outer mine alone. v0.78.144 moved the upgrade-container
assignment to the **top of `carrierManager`**, in front of the hive branch. In a room with one carrier
(which is exactly what a starved room has), that single carrier was sent to fill the controller container:

- `spawn`/`extension` never got filled (hive sat at 300/1800),
- so the room's own keepers could never pay the ~1,250 respawn and died of old age,
- income went to zero and nothing in the room could recover - not even a worker (needs 300 in the hive).

Measured: hive 300/1800 for minutes, the single carrier `isFree() && storeEmpty()` yet with **0 tasks**,
`HiveNeedToFill = true`, and a manual `addTask(generatorFillHiveTask(...))` worked fine - the task simply
never got assigned because the upgrade-container block had already popped the carrier.

Removed that block. The hive branch is back to first place in `carrierManager`; the upgrade container is
only fed later, in `workerManagerAfterCarrier` (the v0.78.143 placement, which runs after hive and tower,
when a carrier is still free).

### Tests

`upgrade-fill-priority` case ⑤ inverted: `carrierManager` must **not** contain the early upgrade-container
call, and the hive branch must still exist.

## v0.78.155 — Revert the carrier priority; a room must be healthy before it feeds the mine

v0.78.154 moved the outer-carrier top-up in front of the room's own hatches so it would see a full hive.
Two and a half hours later W26N58 was dead: **no keepers, no upgrader, one carrier, hive at 300/1800**
while sitting on 58k in storage - the room's own mining had stopped completely.

That is the E53S21 failure mode with a different cast: the 1,250-energy outer carrier (70% of a RCL5
hive) took the energy first every time, so the room's own keepers could never pay for their 1,250-1,700
respawn, died of old age, and the income went to zero. My earlier reasoning ("only the carrier, and the
carrier does not produce energy") missed that the carrier still spends the *keeper's* spawn budget.

Reverted: the outer-carrier call is back behind the room's own spawning, and
`trySpawnOuterHarCarrier` now refuses to run at all when the spawn room does not have a keeper on every
own source:

    if (targetName != spawnRoom.name
        && spawnRoom.creeps("harvestEnergyKeeper", false).length < ownSourceCnt) return null;

A spawn room feeding an outer mine must be healthy first; the outer mine is a surplus consumer, never a
priority consumer.

### Tests

Case ⑩ rewritten: the hard gate must exist, and `strategy_highLevel` must not contain the early
carrier call any more.

## v0.78.154 — Outer carriers now spawn before the room's own hatches

Follow-up to the W26N59 investigation: carriers were replenished only sporadically.

Measured at tick 83899291 with **everything else green**: `CarryPartCnt = 22` (needs 38 CARRY, one car
supplies 14), `outerMineStarvesSpawnRoom = false`, quota 2, spawn **idle**, hive **1800/1800** - and yet
no carrier for 80+ ticks while the containers sat at 2000/2000 and 6,000 energy rotted on the ground.

The reason was ordering, not gates. A hand call showed `room.currentEnergyAvailable = 450` at pass time:
the room's own keeper/worker/carrier/upgrader spawning (lines just above) had already eaten 1,350 of the
1,800 hive, so the 1,250-energy outer carrier could never pay. End-of-tick probes read 1800 because the
home carriers refill the hive during creep execution, after the pass.

The outer **carrier** top-up now runs right after `transformLink`, before the room's own hatches, so it
sees the fresh hive. Only the carrier is moved: keepers/workers/carriers stay behind the home spawns, and
the whole `StrategyOuterHarvest.exec` chain stays where it was - the E53S21 crash came from outer *keepers*
taking the home spawn energy, and that ordering is untouched. The carrier is bounded anyway by
`outerCarrierBacklogQuota` (2), the CARRY deficit and the fleet cap.

### Tests

`test/outer-carrier-spawn.test.cjs` case ⑩: the early call must exist, must precede
`trySpawnHarKeeper(room)`, and the full outer chain must still come after it. Negative control: removing
the early call fails.

## v0.78.153 — Route planning treats road construction sites as finished road

User: containers do not need roads; just plan the path as if the road were already there.

The outer-route cost matrix only discounted **built** roads (cost 1) and left everything else at terrain
cost (plain 2, swamp 5). Consequences:

- a route is computed, `placeOuterRoadSites` lays sites along it, but on the next recompute
  (`OUTER_ROAD_PATH_TTL`) those sites still look like plain ground, so PathFinder drifts onto the grass
  beside them and a *second* line of sites gets laid - the two fight each other and the road never
  finishes;
- the cached travel time therefore always reflects the unbuilt terrain, which is also what fed the carrier
  requirement.

`outerRoadRoomCallback` now sets cost 1 for every `STRUCTURE_ROAD` construction site (skipping tiles that
hold a blocking structure). Only road sites are discounted - container tiles need no road and
`placeOuterRoadSites` already skips any tile that has a structure, so nothing is laid on top of them.

### Tests

`test/outer-carrier-spawn.test.cjs` case ⑨: the callback must iterate construction sites, only discount
`STRUCTURE_ROAD`, and set cost 1. Negative control: removing the discount fails.

## v0.78.152 — Carrier quota divided by the wrong number, and the path cap halved the need

User: keep building the outer road, but do not treat "road unfinished" as a reason to size the fleet down.

Two arithmetic defects kept W26N59 at exactly one carrier (containers 2000/2000, 6,800 energy on the
ground, spawn idle, hive 1800/1800):

**1. `outerCarrierBacklogQuota` divided the backlog by the car's *price*.** `floor(4000 / 2500)` = 1,
where 2,500 is `OUTER_CARRIER_COST` (what a carrier costs to build), not what it can carry. One carrier
moves ~1,000-1,700 per trip, so a 2-source mine (20 energy/tick) can never be cleared by one. New
`OUTER_CARRIER_TRIP = 1700` (matching the existing "一趟运 1700" comments): 4,000 backlog -> 2 carriers,
6,000 -> 3. Empty backlog still yields 0, so the gate cannot be permanently bypassed.

**2. The requirement was capped at `roadTiles * 1.2`.** That factor assumes a finished road (1 tile ~ 1
tick); with the road unbuilt, plain terrain is 2 ticks/tile and swamp 5, so the real round trip is 94
ticks while the cap said 36 - `needCarry` came out 13 and the existing 20-CARRY carrier satisfied it. As
instructed, the cap no longer depends on road state: the requirement uses the measured `pathTime`
directly, with only an absolute sanity clamp of 10..400 ticks (still guards against the historical corrupt
values such as 843).

### Tests

`test/outer-carrier-spawn.test.cjs` cases ⑥/⑦ cover both; `edge-link`'s quota expectations were updated
to the trip-based numbers (6,000 -> 3) and its "fleet at quota" scene now uses three cars.

## v0.78.151 — The carrier requirement was underestimated while the road is unbuilt

v0.78.150 removed the wrong guard, but W26N59 still kept exactly one carrier. The arithmetic was the
problem:

    capPath    = cached road path (about 30 waypoints)
    pathCap    = round(30 * 1.2) = 36        // assumes a road: 1 tile ~ 1 tick
    effPathTime= min(94, 36) = 36
    needCarry  = ceil(36 * 2 * 8.62 / 50) = 13
    CarryPartCnt = 13 - 2 - 20 (the existing carrier) = -9  -> "enough", never spawn

But the road is **not built** (15 sites queued): plain terrain costs 2 ticks per tile and swamp 5, so the
real round trip is ~94 ticks. One 1000-capacity carrier therefore moves ~5.3 energy/tick against 20/tick
of production - containers at 2000/2000, 6,800 energy on the ground.

`pathCap` now uses the 1.2 factor **only when `outerRoadComplete(data)`** is true; otherwise 3x, which is
still an upper bound (it keeps guarding against the historical corrupt values like 843) but no longer
halves the requirement. The road-builder top-up path also stopped using `spawnFailure` as a gate, for the
same reason as the main path.

### Tests

`test/outer-carrier-spawn.test.cjs` cases ⑥/⑦: the requirement cap must branch on `outerRoadComplete`, and
the builder top-up must not be gated on `spawnFailure`. Negative control: reverting the cap to a flat 1.2
fails.

## v0.78.150 — Outer carriers: stop gating top-up on "is a carrier already at the container"

Follow-up to v0.78.149, which got the first carrier hatched in W26N59 but not the second.

State after that fix: **one** `outerHarvestEnergyCarrier` (capacity 1000), containers at 2000/2000 with
6,800 energy on the ground, spawn idle, hive full at 1800/1800. Throughput of one carrier on a 94-tick
route is ~5.3 energy/tick against 20/tick of production, so three or four are needed - and none came.

`trySpawnOuterHarCarrier` had a second guard:

    let isNearToAny = container ? carrierCreeps.filter(e => e.pos.isNearTo(container)).head() : undefined
    if (CarryPartCnt > 0 && !isNearToAny) { spawn }

`CarryPartCnt` already subtracts the CARRY capacity of every existing carrier, so it *is* the remaining
deficit. Gating on "no carrier is adjacent to the container" makes a loading carrier look like enough
capacity, and the pass (every 6 ticks) usually runs while the single carrier is at the container - so the
deficit never caused a spawn. The guard is gone; top-up is driven purely by the capacity deficit.

**Answering the size question**: the carrier built was 32 parts - 2 WORK + 20 CARRY + 10 MOVE, 1,700
energy, capacity 1000 - i.e. the "road builder" variant (`carrierBuildCreep` = false because no carrier
has WORK yet). The pure-carry template tops out at 50 parts / 2,500 energy, and since v0.78.149 the budget
is additionally capped at 75% of the hive (1,350 on a RCL5 spawn room), so later ones will be ~18 CARRY
(900 capacity) unless the hive grows.

### Tests

`test/outer-carrier-spawn.test.cjs` case ⑤ asserts the `isNearToAny` guard is gone and the condition is
just the capacity deficit. Negative control: restoring the guard fails.

## v0.78.149 — Outer carriers were being starved by `spawnFailure` and an oversized body

W26N59 was added as an outer mine yesterday. Twelve hours later: **both containers at 2000/2000**,
**6,700 energy lying on the ground** next to them, two keepers happily mining, and **zero
`outerHarvestEnergyCarrier`** - nothing was hauling.

Diagnosis (all numbers measured live):

- both mine points had `pathTime` 94 / 64, containers assigned, road paths cached, `carryCreeps` **0**;
- `outerMineStarvesSpawnRoom` = false, fleet cap 15, quota 1 - none of those gates blocked it;
- calling `trySpawnOuterHarCarrier` by hand returned `undefined` and set `spawnFailure = true`, i.e. the
  spawn attempt itself failed while the hive was momentarily drained (`energy 109/1800`, spawn busy).

Two causes, both in `trySpawnOuterHarCarrier`:

**1. `if (spawnRoom.spawnFailure) return;`** - that flag means "some spawn attempt failed this tick",
and the room's *own* keeper/carrier/upgrader attempts set it too whenever the single spawn is busy. The
outer pass runs every 6 ticks, so it was blocked almost every time. Replaced with the accurate check
"is there a free, active spawn right now?" (the route refresh still runs before it, as the core-profile
test demands).

**2. Body budget ignored the hive ceiling.** The body is sized from `getEnergyCapacityAvailable()`, so on
RCL5 (1800) it asked for the full 1800. Hatching a 1800-energy carrier takes ~56 ticks and drains the hive
to ~100, during which the room cannot spawn anything else and the outer carrier itself competes with home
creeps. The budget is now additionally capped at **75% of the hive**, which trades a slightly smaller
carrier for actually getting one.

### Tests

New `test/outer-carrier-spawn.test.cjs`: no `spawnFailure` early return, the free-spawn check is present,
the budget is capped at 75% of the hive **and** still scaled by currently available energy. Negative
controls: restoring the `spawnFailure` gate, and dropping the 75% cap, each fail. `core-profile` was
updated in two places (route-refresh ordering, body-budget intent).

## v0.78.148 — RCL8 keeps two carriers, and only adds more when the hive is really drained

User: two carriers per room is fine, as long as room operations do not suffer.

Measured on 2026-10-26: 44 carriers at 6.25 CPU (60% of `unitTasks`), 17 of them **idle and empty**,
while `carrierTarget` for the thirteen RCL8 rooms was 2. So the carriers were not needed - they were
accumulated by the target itself flapping:

    carrierTarget = 2; if (link < 4) +1; if (HiveNeedToFill) +2;

`HiveNeedToFill` only means "not full", and in an active room the hive is almost never full
(spawns and upgraders draw from it constantly), so the target sat at 4 most of the time. Since there is
no recycle path, the extras only leave by dying -「加编 → 老死 → 再加编」, a ratchet.

The hive bump now requires **both** a real deficit (> 30% of capacity) **and** that the existing carriers
are actually busy (`busyCnt >= carrierCnt - 1`, ignoring ones still hatching):

- steady state: 2 per room;
- hive drained (e.g. 3000/12900) with both carriers busy: temporary 4, collapsing back as soon as the
  deficit closes;
- hive merely "not full" or carriers idling: no bump.

Surplus carriers are not recycled - they die naturally, as everywhere else in this codebase, so the count
decays to 2/room within one creep lifetime (~1500 ticks) without touching spawn queues.

### Tests

New `test/carrier-target-tighten.test.cjs` drives the real `trySpawnCarrier` in a VM: steady state at 2
does not spawn, a small hive deficit does not spawn (this is what used to ratchet), a big deficit with
**idle** carriers does not spawn (stale busy history must not fool it), a big deficit with **busy**
carriers still spawns (rooms must not stall), and above the emergency ceiling of 4 nothing spawns.
Negative controls: reverting to the plain `HiveNeedToFill` bump, and dropping the busy check, each fail.

### Same version, deployed on top: power creep cadence + structure-cache getter fix

A second pass over the post-0.78.147 telemetry (avg 18.8 CPU/tick, 20.5% of ticks over the 20 CPU
allowance) found no fat left in the working creeps - 30 carriers and 30 keepers run at 0.13-0.15 CPU
each, and the rooms pass is fully cadenced. Two changes shipped under this version number:

- `POWER_CREEP_TICK_INTERVAL` 2 → 3. `power:OPF` still cost ~1.0 CPU/tick at every-2nd-tick. The
  shortest skill cooldown is 50 ticks (`GENERATE_OPS`), the rest are 300-800+, so firing up to 2 ticks
  late is invisible; the power-burn credit pacing self-corrects over the effect window. Saves ~0.3
  CPU/tick.
- 极致建筑缓存's `room.<resource>` getters (例5/例6) cached `last_fetch_time`/`sum` in a per-type
  prototype closure: reading `roomA.energy` then `roomB.energy` in the same tick returned roomA's sums
  for roomB. No business code uses these getters (everything goes through `roomMassStoreCnt`), but the
  library documents them - the cache is now keyed per room, pinned by
  `test/structure-cache-resources.test.cjs`.

## v0.78.147 — Same path caching for keeper movement

Follow-up to v0.78.146, applied to the largest remaining role: `harvestEnergyKeeper` at 4.4 CPU for 30
creeps (~0.15 each).

Five `moveTo` calls in `station_sources.js` had no `reusePath`, and all five target static map objects:

- walking onto the source container (`range: 0`), the source itself (`range: 1`, two call sites),
- returning to the container, and returning to the storage.

They get `reusePath: 15` (shorter than the 25 used for power creeps: keeper movement is short-range and
happens around congested source tiles, so a stale path should expire sooner).

Left alone: the ranged-attack movement (`moveTo(target, {range: ...})` in the combat helper) and the
border/centre-room helpers - their targets move or change every tick.

## v0.78.146 — Moving creeps finally cache their paths (measured ~1 CPU/tick)

CPU audit at average 18.2/20 with `unitRoles` showing `power:OPF` at 2.56 - the largest single line.
Tracing it: twelve power creeps, eight of them parked on `goToNearPop`, five actually still walking
(distances 6/10/24/25/30 to their target).

`Creep.prototype.goToNearPop` ended with

    else this.moveTo(position, { visualizePathStyle: ... })

with **no `reusePath`**, so every one of them ran a fresh path search every tick. Measured directly in
the console, same five creeps:

    moveTo(position)                   1.105 CPU
    moveTo(position, {reusePath: 30})  0.109 CPU

Ten times cheaper for a target that never moves (storage / terminal / power spawn).

Fixed in the same spirit:

- `goToNearPop` and all ten `PowerCreep` operation handlers (`OpStorage`, `OpSource`, `OpSpawn`,
  `OpTower`, `OpFactory`, `OpPowerSpawn`, `OpLab`, `OpMineral`, ...) get `reusePath: 25` - their targets
  are all static structures;
- the generic resource handlers (`fillRes`, the `carryRes`-style mover) and `build` get
  `reusePath: 20`.

Deliberately **not** changed: `goTo(obj)`, `pickup`, `recycle` and the border-escape helper - their
targets can be moving or one-shot, where a cached path is wasted or wrong.

## v0.78.145 — Linkless rooms keep one spare carrier

v0.78.144 restored the upgrade feed, but only while the room had two carriers. Sampling showed the room
oscillating between one and two: `carrierTarget` is `clamp(ceil((sources + keepers) / 2), 2, 3)` = 2, and
whenever the second carrier died the controller container sat at 0 again (progress frozen at 115,043 for
40+ ticks, `empty & free carriers = 0` in every sample). The moment the replacement hatched, the rate
jumped straight back to 10/tick.

A linkless room (RCL4-5) has one extra standing consumer - the controller container - that link rooms
feed through the upgrade link instead, so it gets `carrierTarget + 1` (capped at 4). Cost: one 800-energy
carrier; benefit: the upgrade feed stops depending on a single creep's lifetime.

### Tests

`test/upgrade-fill-priority.test.cjs` asserts the `+1` for rooms without an upgrade link. Negative
control: removing that line fails.

## v0.78.144 — The upgrade container outranks hive and storage in carrierManager

v0.78.143 moved the upgrade-container assignment in front of the storage-carry gate, but the room stayed
frozen: the container was still 0/2000. Tracing the single remaining carrier showed it walking to
**the storage at (38,9) with 800 energy** - the controller container never entered the pipeline at all.

The pipeline lives in `carrierManager`, which runs earlier: loaded carriers go to the hive, empty ones to
hive + `carryEnergyAuto`, then towers, and only after that does `workerManagerAfterCarrier` hand out
anything else. With a hive that is always "full" and a storage that is 1,000,000 capacity - i.e. never
full - the controller container (2,000 capacity) never wins a carrier.

That is the recorded design error "serve the capped consumer before the bottomless one", so the
assignment now happens at the **top of `carrierManager`**, before the hive branch, and it takes the first
free carrier. Rooms with an upgrade link are unaffected (`generatorFillEnergyTask` returns nothing when
the link exists), so only linkless RCL4-5 rooms change.

Measured before the fix: progress frozen at 115,043 for 20+ ticks, container 0, upgrader 0 energy with
220 ticks to live, single carrier loaded with 800 energy bound for the storage.

### Tests

`test/upgrade-fill-priority.test.cjs` gains the ordering assertion inside `carrierManager` (the fill call
must precede that function's own `if (StationHive.HiveNeedToFill(room))` branch). Negative control:
moving the block after the hive branch fails.

## v0.78.143 — Feeding the upgrade container must not hide behind the storage-carry gate

Same failure shape as v0.78.139 and v0.78.140, now in the *high-level* economy path that W26N58 switched
to once it finished its storage.

Measured: `controller.progress` frozen at 115,043 for 20+ ticks, the upgrade container at 0/2000, the
upgrader standing on it with 0 energy and 220 ticks to live, while two carriers walked around with 800
energy each.

Cause: `workerManagerAfterCarrier` assigns the upgrade-container fill inside
`if (StorageCarryEnergyTasks.length)`. That list comes from `generatorCarryStorageEnergyTask`, and in a
room whose hive is already full (1300/1300) **and which has no link yet** (RCL4-5) it is empty - so the
whole block is skipped and nobody ever feeds the controller container. The low-level path had the same
bug in a different place (v0.78.139: tower first; v0.78.140: spawn spam).

The upgrade fill is now assigned **before** that gate, to the first free carrier. `fillRes` already
handles an empty carrier by sending it to the storage first (`prototype_creep.js:626`), so no extra
plumbing is needed. Rooms that have a link are unaffected: `generatorFillEnergyTask` returns nothing
when an upgrade link exists, so this only adds work in linkless rooms.

The duplicated assignment that used to hand the same task to two carriers inside the block went away with
the move (one carrier per pass is enough: 800 energy lasts an upgrader ~130 ticks at 6 WORK).

### Tests

`test/upgrade-fill-priority.test.cjs` gained a case on `strategy_highLevel`: the
`generatorFillEnergyTask` call must appear before `if (StorageCarryEnergyTasks.length)`, and that gate
must still exist. Negative control: moving the block back inside the gate fails the assertion.

## v0.78.142 — The power switch now covers every burn call site

Health check 19 hours later, and one thing did not add up: `Memory.marketSettings.powerSpawnOtherRooms`
has been `false` since 2026-10-21, yet `Game.gpl.progress` was rising **13 per tick** and the fourteen
storages lost 770k energy in 2.6 hours.

There are **two** places that call `processPower()`:

- `station_carry.tryProcessPower` - the pilot room, with the OPERATE_POWER pacing (this one honoured the
  switch);
- `strategy_highLevel.processPowerSpawn` - pre-existing, runs for **every room every tick**, and it only
  checked the account-level energy flag plus the room's own 30k floor. It never looked at the switch.

So the switch was effectively cosmetic: thirteen RCL8 rooms kept burning 1 power/tick each (50 energy
each), while the room I thought I had limited kept burning on its own path. This is the same class of
mistake already recorded twice - "a decision with several call sites must be checked at every one".

`processPowerSpawn` now:

- returns for the **pilot room** (that one belongs to `tryProcessPower`, otherwise a single power spawn
  burns twice a tick);
- returns when `powerSpawnOtherRooms === false`;
- keeps both original gates (account-level abundance, and the room's own storage floor).

### Tests

New `test/process-power-switch.test.cjs` loads the real module in a VM: switch off means a non-pilot
room does not burn, switch on still burns exactly once, the pilot room never burns here, and both
original gates (account level, 30k room floor) still block. Negative controls: removing the switch check
and removing the pilot-room skip each fail on their own assertion.

## v0.78.141 — Bound the upgrader count as well

Follow-up to v0.78.140, observed live within a minute of deploying it.

With the carrier spam stopped, the room finally had 800 energy free, so an upgrader could be spawned -
and then another, and another. The low-level branch used "free carriers carrying energy, minus one" as
the upgrader target. That reads as 1-2 in a healthy room, but with 19 surplus carriers it is always
true, so the room would have kept spawning 800-energy upgraders it cannot feed.

`strategy_lowLevel` now caps upgraders at **3** (`upgCnt < 3`), counted with `spawned=false` so a creep
still hatching is included (otherwise the condition fires again the next pass). Three of them are
6 WORK each = 18 energy/tick, which matches the room's ~20 energy/tick income; a fourth would only take
spawn slots and CPU.

Measured right after v0.78.140: upgrade rate went **6/tick -> 12/tick** as the second upgrader came
online (progress 114,221 -> 114,737 in 53 ticks), and the upgrade container stayed at ~1,900/2,000,
i.e. supply now keeps up with two upgraders.

### Tests

`test/lowlevel-carrier-cap.test.cjs` gained the upgrader assertions (count with `spawned=false`, the
`upgCnt < 3` bound). Negative control: dropping the `< 3` bound fails on its own assertion.

## v0.78.140 — Cap carriers in low-level rooms (they were spawned without a limit)

Health check on the claimed W26N58, 22 hours after v0.78.139:

    RCL3, progress 12,336 -> 113,507 / 135,000   (+5.97/tick, 6 WORK worth)
    ticksToDowngrade back to 20,000 (the max)    - downgrade risk gone
    bucket 10,000 (full), errorCount 0, used 13.8/20

But the room had **20 carriers**, 16 of them idle, 19 holding 500 energy each - roughly 9,500
energy parked on creeps that had nothing to do, while the upgrade container sat at 1,946/2,000 and the
single upgrader could only burn 6 energy/tick.

Cause: the low-level branch spawned a carrier whenever `carrier count < 1 || carryTasks.length`, and
`carryTasks` is non-empty as long as the source containers hold anything. That is a spawn every 3 ticks,
forever. Worse, each carrier costs 400 energy and occupies the spawn, so the 800-energy upgrader could
never get a slot - the room was paying for carriers it could not use instead of upgrading.

The carrier count is now bounded exactly like the high-level branch already did:

    carrierTarget = clamp(ceil((sources + keepers) / 2), 2, 3)
    +1 when the hive needs filling, still capped at 3
    spawn only when carrierCnt < 1, or (carryTasks and carrierCnt < carrierTarget)

For W26N58 that is 3 carriers for a 20 energy/tick income (3 x 500 per ~60 tick round trip = 25/tick),
which frees the spawn and the energy for a second upgrader (`getBodyLowLevel()` gives 6 WORK per 800
energy, so two of them double the upgrade rate). Surplus carriers are not recycled - they die naturally,
as the codebase already does elsewhere.

### Tests

New `test/lowlevel-carrier-cap.test.cjs` (comment-stripped source): the bounded target formula, the spawn
condition requiring `carrierCnt < carrierTarget`, no RCL8-style target of 7 in the low-level branch, the
"no carrier at all" self-rescue path, and that `strategy_highLevel` keeps the same 2-3 formula.
Negative controls: reverting to the unbounded condition, and raising the target to 7, each fail.

## v0.78.139 — The upgrade container must be fed before the tower

Found while checking the newly claimed W26N58 (RCL3, no storage): `controller.progress` was frozen at
**12,336 for dozens of ticks** while `ticksToDowngrade` fell by 1 per tick, the upgrade container sat at
**0/2000**, and the upgrader stood on it with **0 energy**. Meanwhile 1-4 carriers were idle on the same
tiles holding 500 energy each, and the tower's free capacity kept growing (it repairs the old walls and
drains itself continuously).

Cause: in `strategy_lowLevel` (the branch used by rooms with no storage / RCL < 4), the tower fill loop
runs **before** the upgrade-container assignment, and it hands a task to *every* free loaded carrier.
Because the tower in a young room is a bottomless sink, `fillTowerTasks` is never empty, so the
upgrade-container block at the end (`head()` of the *still free* carriers) never found anyone. Energy
existed; nobody carried it the last 20 tiles.

Changes:

- the upgrade-container assignment now runs **first**, taking a single carrier (the container holds only
  2,000, so this cannot crowd out the tower);
- when the hive and the tower are both satisfied and the room has no storage, the remaining loaded
  carriers now **deliver to the upgrade container** instead of idling with a full load.

### Tests

New `test/upgrade-fill-priority.test.cjs` asserts, on the comment-stripped source, that the upgrade fill
call appears **before** `fillTowerTasks`, that the no-storage fallback exists, and that no empty `else`
branch swallows the task. Negative controls: moving the block after the tower loop, and deleting the
fallback, each fail on their own assertion.

## v0.78.138 — Power burning keeps a 100k energy floor per room

User: raise the floor, without disturbing anything else.

The default `powerSpawnEnergy` goes 60k -> **100k** (both the burn decision and the fill gate). That is
the only change: rooms stop burning while they are still holding a healthy reserve, and the twelve
rooms that just started normal-rate burning stop sooner.

Overridable as always with `Memory.marketSettings.powerSpawnEnergy`.

## v0.78.137 — Rooms without an OPERATE_POWER creep burn at the normal rate

User: the other rooms, if they have no operator creep with OPERATE_POWER, should just burn normally.

`tryProcessPower` no longer starts by demanding the target room. It now branches on the effect:

- `PWR_OPERATE_POWER` present -> the paced window described in v0.78.136 (1+level per call, spread
  over the remaining effect duration so none of it is wasted);
- **absent** -> a plain `processPower()` per tick (1 power + 50 energy) whenever that room has power
  above `powerSpawnLow` (100) and energy above `powerSpawnEnergy` (60k). A room that never got an
  operator creep therefore keeps converting its own surplus instead of sitting idle.

`Memory.marketSettings.powerSpawnOtherRooms = false` switches the second branch off if the energy cost
turns out to be unwelcome.

Note this has a real energy price: each such room burns 50 energy/tick while above its floor, so a
dozen rooms can pull down to their floors. The floors are per room, so nothing starves; the conversion
is simply energy -> GPL.

### Tests

`test/power-spawn-burn.test.cjs` now expects a burn (not a skip) for a foreign room with no effect, a
skip when `powerSpawnOtherRooms` is false, a normal-rate burn once the effect expires, and a
normal-rate burn when the only effect present is a different power.

## v0.78.136 — Pace the burn so a whole OPERATE_POWER window is used up

User: don't waste the rest of the current operation - raise the energy threshold later, and try to burn
a full cycle.

Burning flat out at 5 power/tick empties the room down to the energy floor in a few hundred ticks and
leaves the remaining ~400 ticks of the effect unused - the ops were paid for nothing.

`tryProcessPower` now keeps a per-tick credit:

    budgetPerTick = max(0, roomEnergy - floor) / ticksLeftOfEffect
    credit += budgetPerTick;  burn only when credit >= (1+level)*50

When the room can afford full speed the credit is always positive and it burns every tick exactly as
before; when it cannot, the burn is spread over the remaining window instead of stopping early. The
effect is therefore consumed along its whole duration.

The threshold for *applying* a new OPERATE_POWER stays at one full window
(`50 * (1+level) * 1000`, i.e. 250k for level 4, overridable with `powerBatchEnergy`) - that is the
"raise the threshold" part: it was a flat 90k before.

### Tests

`test/power-spawn-burn.test.cjs`: with a tight budget (100k energy, 500 ticks left) four ticks produce
exactly one burn and the credit stays under one burn's cost; with a rich budget three ticks produce
three burns (pacing must not slow the full-speed case).

## v0.78.135 — Only open OPERATE_POWER when the whole window is affordable

Follow-up to v0.78.134: the burn now runs 5 power per tick, so one operation consumes
`(1+level) x duration x 50` energy - 5 x 1000 x 50 = **250,000** for level 4. Applying the effect with
less than that in storage means it expires half-burned and the ops are wasted.

`needOpPowerSpawn` now requires `room.storage.energy >= 50 * (1 + level) * 1000` (override with
`Memory.marketSettings.powerBatchEnergy`), instead of the flat 90,000 that only guaranteed a few
hundred ticks.

Measured right after v0.78.134 deployed: GPL progress +30 over 6 ticks and +45 over 9 ticks - a steady
**5 power/tick** - while the spawn's own energy went 3,050 -> 3,145 -> 4,145, i.e. the haulers keep the
nozzle fed.

## v0.78.134 — Process power every tick, inside one OPERATE_POWER window

User: call it every tick, but keep the energy topped up - burn one OPERATE_POWER through completely,
then rest until the next one.

Measured first with the effect active: one `processPower()` burns **5 power** (1 + level 4) and 250
energy, but it was only invoked by the factory loop every ~8 ticks, so a batch crawled at ~0.6
power/tick.

- The call now sits in `ManagerRooms.exec(room)`, which runs for every room **every tick**
  (`tryProcessPower` returns immediately for non-target rooms).
- The burn window is the **`PWR_OPERATE_POWER` effect itself**: `tryProcessPower` looks for
  `spawn.effects.find(e => e.power == PWR_OPERATE_POWER)` and does nothing when it is absent, so the
  spawn rests between operations instead of trickling.
- The energy floor still applies (`powerSpawnEnergy`, 60k, and the room's power must stay above
  `powerSpawnLow`), which is what stops the burn from draining the room if a refill falls behind.

The fill gate still stocks the spawn while `wantBurn` is true, and since the spawn holds 5,000 energy
that is only ~20 ticks of burning at the new rate - the next measurement will show whether the energy
logistics keep up or whether the spawn needs a dedicated feeder.

## v0.78.133 — OPERATE_POWER was blocked by an account-wide energy check

User: with the operator's OPERATE_POWER one tick burns three or four units instead of one, which is
exactly what saves the ticks (and CPU) spent burning.

The skill was wired all along - `needOpPowerSpawn()` returns the spawn and `OpPowerSpawn` calls
`usePower(PWR_OPERATE_POWER, spawn)` - but the very first line was

    if (!StationHive.isEnergyAbundant()) return false;

and the account-wide flag is false, while W32N56 was otherwise completely ready: storage power 6,000,
storage energy 181,512, room ops 8,820, the creep holds 820 ops, `OPERATE_POWER` level **4**, cooldown
0, and the spawn had no effect. So it never fired once.

The account-wide check is gone; the room-level preconditions right below it (storage power >= 3,000,
storage energy >= 90,000, creep ops >= 400, room ops >= 600) are the ones that actually protect the
energy, and they already bound the operation to a room that can afford it. This is the same lesson we
already recorded for factories: an account-wide "plenty of energy" flag cannot stand in for "this room
can afford it".

With level 4 the spawn should process several units per tick, so a 500-power batch finishes in ~100
ticks instead of ~500 - the same total energy (50 per power), just fewer tick calls.

## v0.78.132 — Power processing was locked out by the spawn's own 100-unit capacity

User: use the power spawn to save CPU, concentrate the power, burn more per run.

Measured first: `Game.gpl.progress` had not moved (**+0 over 14 ticks**) and `powerBurning` was
false. Two defects in v0.78.127:

**1. The threshold read the wrong store.** `tryProcessPower` compared `powerSpawn.store.power` with
`powerSpawnHigh = 500`, but `POWER_SPAWN_POWER_CAPACITY` is **100** - the spawn can never hold 500,
so the gate could never open. The judgement now uses the **room** stock
(`roomMassStoreCnt(room, RESOURCE_POWER)`), which is the thing we deliberately concentrated
(W32N56 holds 5,945).

**2. The fill gate refused to feed it.** `generatorFillPowerSpawnTask` only moved power in when the
room had 170k energy/1000 power or 100k/6000 - W32N56 sits at 5,945 power, just under, so the spawn
stayed at 65 power and nothing could burn. The gate now follows the burn policy: in the configured
`powerSpawnRoom`, once the room is at/above the high-water mark (or already burning) and has energy
above the floor, the spawn gets stocked.

Model that matches the API: **the power spawn is a nozzle, not a tank** - 100 power / 5,000 energy,
one `processPower()` per tick consuming 1 power + 50 energy (`POWER_SPAWN_ENERGY_RATIO`). So "burn a
batch" means keep it fed continuously while the batch is open, which is what the hysteresis now does;
the CPU cost is a single API call per tick.

### Tests

`test/power-spawn-burn.test.cjs` now stubs room-level power/energy and adds a case proving the gate
opens from room stock even when the spawn itself is empty. The fill-gate source assertion follows the
new `wantBurn` expression.

## v0.78.131 — The claim cleaner is gone entirely

User: if we are going to claim the room anyway, drop the cleaner - delete that logic.

Since `structure.destroy()` deletes other players' structures inside our own room in a single call
(v0.78.130), the whole cleaner path was dead weight: a spawn, a body, a cross-room walk, and up to 600
ticks of a claim-clock life. Removed:

- `Creep.prototype.clearClaimRoom` (the dismantle loop, its cached `claimCleanupTarget`, and the
  "become a worker when finished" hand-off)
- `StrategyClaim.spawnCleaner` and its remaining call site in the pre-claim branch
- `isPlannedClaimStructure`, which nothing reads any more (`isClaimCleanupTarget` only looks at
  ownership now)

What remains is a single rule: `destroyForeignStructures(room)` walks an owned room and calls
`destroy()` on other players' structures, honouring the storage/terminal keep rules.

### Tests

`claim-flow`, `core-profile` and `claim-cleanup` were updated: the cleaner-body, cached-target and
`clearClaimRoom` assertions are replaced by assertions that the machinery is **gone**
(`!strategyClaim.includes("claimCleaner")`, no `claimCleanupTarget`, zero `spawnCleaner` matches) and
that `destroyForeignStructures` iterates the room calling `struct.destroy()`.

## v0.78.130 — Destroy foreign structures directly instead of sending a cleaner

User: `structure.destroy()` can delete other players' buildings inside your own room - use that
instead of a cleaner.

Verified live: calling `destroy()` on Rutt's extension at (26,34) in W26N58 returned **OK (0)** and the
structure vanished the same tick. So the whole cleaner path was unnecessary for owned rooms: it cost a
spawn, a body, a walk across the room and up to 600 ticks of life for something one API call does.

`StrategyClaim.destroyForeignStructures(room)` walks the room and calls `destroy()` on everything
`isClaimCleanupTarget` accepts (i.e. other players' structures, with the storage/terminal keep rules),
and `exec()` calls it in the "room is ours" branch. The operation log now records how many structures
were destroyed that tick.

The cleaner is only spawned while the room is **not yet ours** (destroy is not permitted there); that
single remaining call site is asserted by the tests.

### Tests

`test/claim-cleanup.test.cjs` gains a behavioural case: a room with a foreign tower/extension/spawn,
a foreign storage at RCL3, a neutral container, a neutral wall and our own extension - exactly the
three foreign ones are destroyed. Source assertions require `destroyForeignStructures(targetRoom)` in
the owned branch and exactly one remaining `spawnCleaner` call site. Negative control (destroy not
actually called) fails.

## v0.78.129 — Claim cleanup touches only other players' structures, never neutral ones

User: do not dismantle neutral buildings such as walls - and pointed at why it matters: claim creeps
only live 600 ticks, so a cleaner chewing on a neutral wall wastes its entire life.

`isClaimCleanupTarget` now returns true **only for structures with a foreign owner**. Ownerless walls,
roads and containers are never targets; the planner routes around them and they can be removed by
hand if a specific tile is needed. (The old rule also removed "ownerless structures the blueprint does
not use", which is exactly how the cleaner ended up dismantling `constructedWall@19,2`.)

The cached `claimCleanupTarget` is also re-validated every tick, so a target that stops matching the
predicate (rule change, ownership change) is dropped instead of being chewed forever.

Storage rule unchanged: a foreign storage is kept while it holds goods or while our controller is
below RCL4, and destroyed once we can build our own.

### Note on the earlier 574 ttl

Not a bug: creeps with CLAIM parts have **600 ticks** of life (`CREEP_CLAIM_LIFE_TIME`), which is why
the claimer looked "pre-aged". Long-distance claims must be planned around 600 ticks, not 1500.

### Tests

`test/claim-cleanup.test.cjs` and `test/claim-flow.test.cjs` now assert that ownerless containers,
roads and walls are **not** targets, alongside the previous foreign-structure and storage cases.

## v0.78.128 — Claim cleanup actually runs (and keeps the foreign storage for now)

User: the claimed room still had another player's spawn/extensions - those were dismantled by hand.
Check whether the automation runs at all.

It did not, for two independent reasons:

**1. The pipeline declared COMPLETE as soon as our own spawn existed.** `exec()` removed the
`claim_*` flag on `room.my && mySpawns.length`, before the cleanup branch ever ran, so a room with
leftover hostile structures lost its cleanup permanently (W26N58 still holds `tower` 3000 hits, two
extensions 1000 each and a storage - the flag was already gone).

COMPLETE now also requires `cleanupTargets === 0`.

**2. The cleaner could never be spawned in a young room.** The body was hard-coded to 5 WORK + 5
CARRY + 5 MOVE = **1000 energy**, but a freshly claimed RCL3 room only has 650 capacity, so
`trySpawn` always failed. The body now scales to the spawning room's capacity (one W+C+M set per 200
energy, capped at 5), and when the target room already has its own spawn the cleaner is spawned
**there** instead of walking 8 rooms from W31N55.

**3. Storage rule (as instructed).** `isClaimCleanupTarget` now keeps a foreign `storage` while it
holds goods **or** while our controller is below RCL4 (we cannot build our own yet); a foreign
terminal is kept while it holds goods. Everything else of another owner - spawn, extension, tower -
is still dismantled, because it occupies tiles and blocks `createConstructionSite`.

### Tests

New `test/claim-cleanup.test.cjs`: spawn/extension/tower are targets, storage is kept at RCL3 and
when non-empty but dismantled when empty at RCL4, terminal kept while stocked, our own structures and
the controller never targeted, ownerless structures only when the blueprint does not use them, plus
source assertions that COMPLETE waits for cleanup, that the cleaner spawns locally and that the body
scales. Negative controls: dropping the storage guard, forcing `canBuildOwn = false`, and dropping
`!cleanupTargets` each fail. `core-profile` was updated for the new capacity-scaled body.

## v0.78.127 — Batch power processing (accumulate, then burn down, then accumulate)

User: some rooms have a power spawn worth running, but it burns power and must not run on a thin
energy budget - accumulate first, burn most of a batch in one go, then accumulate again; try it in
W32N56 and move surrounding energy/power there.

Nothing called `processPower()` anywhere in the code, which is why 1.29M power sat in the terminals
and the twelve power spawns held 1-100 each. The real constraint is energy: **1 power costs 50
energy**, so the whole stock would need 64M energy - far more than we hold. Hence a batch cycle, not
a trickle.

`StationCarry.tryProcessPower(room)` (called from `generatorFillPowerSpawnTask`, which every room
reaches each round):

    open  when  power >= powerSpawnHigh(500)  AND  room energy >= powerSpawnEnergy(60k)
    burn  while power >  powerSpawnLow(100)   AND  room energy >= floor/2
    then  close and re-accumulate

Hysteresis is kept in `Memory.marketSettings.powerBurning`, so it cannot flicker on and off at the
low mark. Knobs: `powerSpawnRoom` (default W32N56, set "" to disable), `powerSpawnHigh`,
`powerSpawnLow`, `powerSpawnEnergy` - all live, no redeploy.

The fill gate in `generatorFillPowerSpawnTask` also recognises the burning state and relaxes from
"170k energy / 1000 power" to "30k energy / 50 power", otherwise the spawn empties after a few
processPower calls and the burn stalls.

Measured today: W32N56 holds 5,945 power and ~144k energy, so the first batch (500) needs 25k energy
and runs 500 ticks; the 12 OPF rooms together hold ~1.29M power, i.e. power will never be the limit -
energy throughput is.

On the CPU question: `power:OPF` (1.96) is the operator-factory production logic, not the power
spawn. `processPower` is a single API call per tick (~0.001 CPU), so enabling it does not save CPU;
the factory chain is already gated on `bucket >= 8000`, which is what actually protects the bucket.

### Tests

`test/power-spawn-burn.test.cjs` (real module in a VM): non-target room does nothing, below the high
mark does nothing, enough power but thin energy does nothing, a full batch burns and records the
state, the low mark stops it, energy under half the floor stops it, no flicker at 400 power, and the
knobs work. Negative controls: dropping the hysteresis, dropping the energy floor, and ignoring the
low mark each fail.

## v0.78.126 — Only compress bars with a 40% margin, scanned every 500 ticks

User: ignore anything below 40%; scan profitability periodically.

`StrategyMarket.scanCompressMargin()` (called from `autoBuy`, which runs every 100 ticks, internally
rate-limited to 500) prices each bar pair on the **cheapest sell orders**:

    cost   = 5 * rawAsk + 2 * energyAsk        // one bar is 5 raw + 2 energy
    margin = (barAsk - cost) / barAsk * 100

and writes `Memory.marketSettings.compressBars` (per-bar margin), `compressBarsDetail`
(ask/cost for inspection) and `compressMinMargin` (the 40 threshold - a single source of truth, the
factory does not carry its own copy).

`station_factory.noLevel()` now refuses to compress when the margin is below that threshold **or
when the market has not been scanned yet** - unknown means don't burn energy on a guessed price.

At the prices seen today this leaves only three bars above 40%: utrium_bar (57%), oxidant (46%),
keanium_bar (44%). zynthium_bar lands at 35%, purifier 14%, lemergium_bar 9%, reductant 9%, so those
four stay raw and are bought if genuinely needed.

### Tests

`test/factory-compress.test.cjs` gains the margin cases (39.9% -> no compression, exactly 40% ->
allowed, no scan -> no compression) and a source-level check that the scanner writes both Memory
keys, prices with 5 raw + 2 energy, and is rate limited to 500 ticks. Negative controls: dropping
the factory gate and lowering the threshold to 30 each fail.

## v0.78.125 — Keep more raw minerals, count the energy, and stop decompressing

User: keep more raw mineral, avoid decompression (it burns energy and energy is not cheap), and
recompute the compression cost with energy included.

**Compression cost, energy included.** One bar is 5 raw + **2 energy** (500 raw + 200 energy -> 100
bars), not the one energy the market guard used. At the cheapest energy sell order (20.83, so 41.7
per bar):

| bar | 5 raw | + 2 energy | total | market ask | saved |
|---|---|---|---|---|---|
| utrium_bar | 78.6 | 41.7 | 120.3 | 278.4 | 158 (57%) |
| keanium_bar | 74.8 | 41.7 | 116.4 | 209.4 | 93 (44%) |
| zynthium_bar | 73.8 | 41.7 | 115.5 | 176.6 | 61 (35%) |
| oxidant | 105.5 | 41.7 | 147.2 | 272.5 | 125 (46%) |
| lemergium_bar | 740.0 | 41.7 | 781.7 | 858.1 | 76 (9%) |
| reductant | 720.0 | 41.7 | 761.7 | 835.2 | 73 (9%) |
| purifier | 1292.7 | 41.7 | 1334.4 | 1544.1 | 210 (14%) |

Still positive everywhere, but lemergium / reductant / purifier are thin (9-14%). At the expensive
energy price (34.79) those three drop to 5-12% while utrium/keanium/zynthium/oxidant stay at 19-47%.

**Changes**

- `BASE_COMPRESSION_RESERVE` 1000 -> **2000**: 3,000 raw per room now yields only 200 bars, and the
  bulk stays raw for the labs.
- The market guard (`barPrice = maxPrice * 5 + ...`) now counts **2 energy** per bar instead of one,
  so "make it yourself" is no longer under-priced and we do not buy bars we could make cheaply.
- Decompression is effectively off: the gate moved from `bar > 9000 && energy > 120k` to
  `bar > 30000 && raw < reserve && energy > 300k`. Missing material for a higher-tier recipe is
  still handled by `checkNoLevelRes` recursively compressing, which is the cheap direction.

### Tests

`test/factory-compress.test.cjs`: 3,000 raw makes 200 bars, raw at the 2,000 reserve makes nothing,
9,000 raw caps at 600, 1,500 bars stops it, the 100k room-energy guard holds, oxidant maps the same
way, 20,000 bars + 400k energy no longer decompresses (the old gate would), 35,000 bars + 400k energy
still does, and `strategy_market` must price a bar at 5 raw + 2 energy. Negative controls (reserve
1000, old decompress gate, one energy unit) each fail on their own assertion.

## v0.78.124 — Mineral compression could never trigger; it now keeps a lab reserve

Survey on request: the market has plenty of buy orders for the element bars (utrium_bar 290.5,
keanium_bar 227.7, zynthium_bar 187.8, oxidant 259.5, reductant 701, purifier 1518) while all
thirteen factories sat at **cooldown 0** and the terminals held **39,000 of every raw mineral**.

`station_factory.noLevel()` already had a compression branch, but it required

    roomMassStoreCnt(room, rawMineral) >= 6000

and our minerals are deliberately spread **evenly at 3,000 per room**. So the branch never ran once.
The rule is now "compress whatever is above a reserve":

    reserve = 1,000 per room per mineral        (BASE_COMPRESSION_RESERVE)
    makeable = floor((raw - reserve) / (components/amount))     // per bar, not per batch
    bars     = min(600, floor(makeable / amount) * amount)

With the real numbers (3,000 raw, 1,000 kept) each room makes **400 bars from 2,000 raw + 800
energy**. The reserve exists because labs need the raw minerals for boost compounds and the reverse
branch only decompresses above 9,000 bars - converting everything would have locked the labs out.

Worth doing (market prices vs 5 raw per bar): utrium_bar 290.5 vs 78.6, keanium_bar 227.7 vs 74.8,
zynthium_bar 187.8 vs 73.8, oxidant 259.5 vs 105.5, reductant 701 vs 720 (flat), purifier 1518 vs
1292.7. Compressing instead of buying saves 79-445 per bar; selling the bars instead of the raw
minerals is 1.2x-3x the credits.

Note the factory is still gated on `bucket >= 8000` and on room energy >= 100,000, so nothing runs
until the bucket recovers - which is exactly why the outer mine was paused in the same pass.

### Tests

New `test/factory-compress.test.cjs` loads the real module in a VM: 3,000 raw makes 400 bars, raw at
the reserve makes nothing, 9,000 raw caps at 600, 1,500 existing bars stops it, the 100k room energy
guard still holds, and oxidant maps through the same path. Three negative controls (reserve 0, the
old >=6000 gate, dropping the "enough bars" stop) each fail on their own assertion.

## v0.78.123 — A defender's post must not depend on lair countdowns

Follow-up to v0.78.122, caught by watching the live output rather than by reading the code.

The first cut ordered a group's lairs by "keeper alive first, then smallest spawn countdown" and handed
out slots by that order. The countdowns advance at different rates, so the order flips over time -
within 60 ticks of deploying, 0485 and 1115 **swapped posts** and started walking 30+ tiles past each
other. Two creeps crossing the room is exactly the oscillation the previous release set out to remove.

The ordering is now **by lair id**, which never changes, and the slot is fixed by the creep's position
among its sorted group-mates. Coverage is deterministic and cannot drift:

- group has at least as many creeps as lairs -> `stable[slot % stable.length]`, one lair each;
- fewer creeps than lairs -> hold the lair with a live keeper, else rotate by dwell (the dwell timer
  only advances after arrival, see v0.78.122).

The "keeper alive" preference therefore only applies where it is needed: when a group is too thin to
cover its lairs at once. With one creep per lair the keeper's lair is already covered by its own
creep, and that creep is 3 tiles from the keeper - well inside attack range.

### Tests

Case ① now asserts the two creeps get **different** lairs and that repeating the call returns the
same lair, and case ⑥ asserts the assignment does not change when the two countdowns are reversed.
Three negative controls: no keeper priority, advancing the rotation before arrival, and sorting by
`ticksToSpawn` - each fails on its own assertion.

## v0.78.122 — A defender now covers its own lair, and the lair with a live keeper comes first

Two defects, both visible in W34N55 and both in the "no enemies nearby, hold a lair" branch.

**1. Both creeps of a group picked the same lair.** The rule was "if any lair has a spawn countdown,
hold the one that spawns soonest". Two consequences:

- with two defenders in a group, both took that lair and the group's **other lair was never visited**;
- a lair with a **live keeper** has `ticksToSpawn === undefined` (a lair does not schedule the next
  keeper while its own is alive), so it **always sorted last** - the one lair that needed attention
  was the one nobody went to.

Measured: a full-health keeper (5000/5000) sat at (4,16), three tiles from lair 7,17, for a whole
day. Group 0's two defenders held 41,14 - about 30 tiles away - and never moved. Group 1's two
oscillated around (22,32)/(23,31).

`Strategy`/`StationSources.outerDefensePatrolTarget(creep, posts)` now decides this and is unit
testable:

- ordering: **a lair with a live Source Keeper first**, then by spawn countdown (smallest first);
- if the group has at least as many creeps as lairs, each creep takes its own slot by its position
  in the **sorted member names** - one creep per lair, deterministic, no swapping;
- otherwise hold the lair with a live keeper (leaving it alone lets the keeper eat our miners),
  and if none, rotate by dwell as before.

**2. The rotation advanced before arrival.** The old code bumped the index whenever the creep was
not yet in range 1 of the current post, so the target flipped between the two lairs **every tick**:
the creeps swapped tiles indefinitely (fatigue 32 every sample, net displacement zero over 200+
ticks). The index now only advances after the creep has arrived **and** dwelled out.

### Tests

`test/outer-defense.test.cjs` gains five cases against the real module in a VM: two creeps of one
group get **different** lairs and the name-first one gets the keeper's lair; a lone creep prefers
the keeper's lair even though the other has a smaller countdown; without keepers the spawn countdown
still wins; arrival/dwell/switch; and a travelling creep's target is **stable across ticks**.
Three negative controls (drop keeper priority, advance before arrival, drop slot splitting) each
fail on their own assertion.

## v0.78.121 — Defence rebalancing was gated behind "never assigned", so one group went unmanned

Why nobody attacked the last Source Keeper in W34N55: all four defenders carried the **same**
`defenseLairIds` (one 49-character group key = one group's two lair ids), so the group lookup
`keys.indexOf(creep.memory.defenseLairIds)` resolved everyone to the same group. The only thing that
could have spread them out was the load-balancing line, and it was guarded by

    if (creep.memory.defenseLairIds === undefined && cnt[g] > least) ...

i.e. it only ran for creeps that had never been assigned. Since the spawn-time assignment writes
`defenseLairIds` for every defender, that condition was **never** true - the imbalance could never be
corrected. Result: the east/middle group had everyone, the west group (lairs 7,17 and 7,38) had
nobody, and a full-health keeper sat at (4,16) untouched.

The rebalance is now unconditional. Stability does not come from the removed guard but from the
"exclude yourself" count: once one creep moves, both counts are equal and nothing flips back
(the 10-04 oscillation was two creeps pushing each other, not balancing itself).

### Tests

`test/outer-defense.test.cjs` asserts the unconditional rebalance line is present and that the
old "never assigned" guard is gone.

## v0.78.120 — Outer defence quota is one defender per two lairs

User: the outer mine sent three defenders; the lairs are four, and the requirement is two - one
creep handles two lairs.

The old formula counted **Source Keeper creeps** one-to-one: `max(base, min(4, keepers))`. A source
keeper room has **4 lairs but 3 sources**, so at mission start there were 3 keepers and the quota
came out as 3. Now it is `max(base, min(4, ceil(lairs / 2)))` - 4 lairs gives 2, which is the
original "one defender watches two lairs" design. The keeper-based fallback stays for the case where
the room is not visible (no lair list).

Consequence to be aware of: the existing third defender has no over-quota retirement (only keepers
have that), so it will finish its life unless removed manually.

### Tests

`test/outer-defense.test.cjs` asserts the quota uses `ceil(lairs / 2)` over keeper lairs; negative
control drops that branch and fails.

## v0.78.119 — Deposit boost switched off (kept behind a Memory switch)

User: turn the deposit boost off.

Instead of deleting the machinery, it now sits behind a switch that defaults to **off**:

    Memory.marketSettings.depositBoost === true   // required for any boost

`needBoost = boostEnabled && remainLife > ...` - a missing or non-true value means no boost, so the
feature is off out of the box and can be re-enabled by setting that one value (no redeploy).

### Tests

`test/deposit-threshold.test.cjs` asserts the switch exists and that `needBoost` starts with
`boostEnabled &&` (i.e. default off). The assertions run against the comment-stripped source, since
the explanatory comment itself mentions the switch name. Negative control (dropping the switch)
fails on "needBoost 必须先过开关".

## v0.78.118 — Deposit boost was structurally unreachable; judge it by remaining life

User: "the boost still does not open."

It never could. The boost is decided in the harvester-spawn branch only:

    if (harTtlCreepCnt < walkableAroundCnt && ...) {
        let needBoost = lastCooldown > boostCoolDown() && !alreadyBoosted;
        trySpawnHarDeposits(room, memory, needBoost);   // boost = a lab task at spawn time
        return;
    }

But the team is filled at the **start** of the mission, when `lastCooldown` is about 0, and by the
time it passes the threshold `harTtlCreepCnt` already equals `walkableAroundCnt`, so no further
spawn happens - and the harvesters live 1500 ticks, longer than a deposit mission, so no death
replaces them either. The branch is therefore never entered. (The 10-10 fix addressed a different
layer: the threshold was 90, above the reachable range.)

Now the judgement is the deposit's **remaining life**:

    remainLife = flag.memory.disappearTime - Game.time
    needBoost  = remainLife > pathTime * 2 + 600 && !alreadyBoosted

which is known at spawn time, so the first team is spawned already boosted and never has to walk
home to a lab. `boostCoolDown()` is kept as a knob (`Memory.marketSettings.depositBoostCooldown`)
but no longer decides the boost.

### Tests

`test/deposit-threshold.test.cjs`: the old "must call boostCoolDown()" contract is replaced by
"must judge by remainLife" plus "must not use the old `lastCooldown > boostCoolDown()`"; negative
control reverts the judgement and fails on the new assertion.

## v0.78.117 — shard3 deposit harvest cap 40 -> 70

User: "shard3 to 70."

`MAX_COOL_DOWM_DEFAULT` for shard3 is now 70 (other shards untouched: 120 / 120 / 120, unknown 50).
Recall `lastCooldown` is the **amount already harvested** (0 = fresh, monotonically growing), not a
time cooldown - so 40 meant stopping at roughly two thirds, 70 goes substantially deeper.

Set in two places so they cannot drift:

- live: `Memory.marketSettings.depositMaxCooldown = 70` (takes effect immediately, no reload)
- code default: so a Memory reset does not silently fall back to 40

The boost point follows automatically (`maxCoolDown()/2`), now **35** rather than 20.

### Tests

`test/deposit-threshold.test.cjs` updated: shard3 default 70, the live-read case 70, the invalid-knob
fallback 70, and the derived boost point 35.

## v0.78.116 — An Invader Core that is about to mature pauses the outer mine

User: after turning W34N55 back on, add a rule - if an Invader Core exists **and is close to
maturing**, stop the outer mining; reopen it after it has been gone for long enough.

Detection follows the pattern `StationObserver.observeLastRoom` already uses for `lastHostileSeen`:
observation only grants **one tick** of vision while the outer-harvest strategy decides every six
ticks, so the two beats essentially never line up - the observer therefore records the core itself
the moment it has the room in view:

    Memory.rooms[room].invaderCore = { lastSeen: Game.time, deployAt: Game.time + core.ticksToDeploy }

`StrategyOuterHarvest.invaderCoreBlocks(roomName)` reads only that memory (never the current
visibility - the creeps leave once we stop dispatching) and answers:

- core **exists and is about to mature** (`deployAt - now <= INVADER_CORE_MATURE_WARN`, 5000 ticks,
  enough for an in-service keeper to retire naturally) -> pause the mine
- core **absent for long enough** (`now - lastSeen > INVADER_CORE_GONE_CLEAR`, 3000 ticks, generous
  against the observer's ~100-tick round) -> resume

It sits next to the existing `stopRemote` guard in the dispatch loop.

### Tests

`test/invader-core-gate.test.cjs` (real module in a VM): no memory, near-maturity (stop), far from
maturity (keep mining), gone-for-long (resume), just inside the gone threshold, both maturity
boundaries, plus call-site assertions for the gate and for the observer's write. Two negative
controls (dropping the recovery branch, ignoring maturity) each fail on their own assertion.

## v0.78.115 — An upgrader that exists always works; the spawn gate decides the count

User: "shard3_83743327_1 is an upgrader sitting there not working. If it is alive it must work. Low
energy / close to downgrade means don't SPAWN upgraders - not pause the work. Don't waste."

That creep was in W33N53 with `ticksToDowngrade` right at 120k, a stock of 150k, its `upgradeKeeper`
task queued and 70 energy in its store. `main.js`'s `shouldRunCreep` was freezing it:

    if (room.controller.ticksToDowngrade > 120000) return false;   // plus stock <30k stop, <60k half speed
    // plus a bucket-based interval

But `station_upgrade.js:398~429` already owns the spawn decision completely: below RCL8 it spawns on
no-upgrader / progress / stock conditions, and at RCL8 it only tops up when
`ticksToDowngrade < 80000`. So the main-loop throttle was **duplicate and pure waste** - the energy
already spent on spawning the creep and its 1500 ticks of life were parked for nothing.

`shouldRunCreep` now returns true: upgraders run like every other role, and whether an upgrader
should exist is decided solely by the spawn gate. The bucket<=40 MIN_CPU emergency path still goes
through `ROLE_PRIORITY` - that is CPU survival, unrelated to this.

### Tests

`test/core-profile.test.cjs` no longer asserts the old throttle; it now asserts the opposite (no
`ticksToDowngrade > 120000` pause, no `stock < 30000` pause), that the spawn gate still holds the
`ticksToDowngrade < 80000` RCL8 top-up, and that a room with no upgrader still spawns one.

## v0.78.113 — Only deal cheap component asks; no 20k resting metal order

### Changed

- `autoBuyHighProfitComponents` no longer places resting buy orders. It only deals against asks
  whose price is at most `history × (1 + highProfitBuyPremium)` (default **0.02**); otherwise it
  logs `noCheap` and waits. Single-order size is capped by `highProfitOrderMax` (default **10000**).
- This removes the source of the 21,000-unit metal bid at 239.6: that order was below the asks
  (254–255), never filled (remaining 21,000), and was already canceled by v0.78.112 when machine
  real margin was 829% < 1000%. The actual metal buys that cost 40.95M/14h came from `buySome`
  paying the 254–255 asks under the old 1.2× tolerance; that tolerance is now 1.02×.

### Notes

- `Memory.diagBuy.noCheap` records `[component, cheapestAsk, maxBuyPrice]` when the market is too
  expensive. No changes to `autoBuyMineral` (lab/O/U/Z needs) or to the L5 daily-high sell logic.

## v0.78.112 — Cancel low-profit component buy orders

### Fixed

- When a high-profit candidate fails the real-margin gate, its component buy orders were left in
  place and could still fill (the machine chain was real 795% < 1000%, but the metal buy order
  remained). `autoBuyHighProfitComponents` now cancels our buy orders for those components in the
  OPF factory rooms, except components still needed by a passing high-profit product
  (`keepComponents`). Cancellations are logged in `Memory.diagBuy.canceled`.
- Example: `metal` is canceled for machine (795%), while `zynthium_bar` / `energy` stay because
  organism (real 1119%) still needs them.

## v0.78.111 — L5 sells against the recent daily high; buys must clear a real-profit gate

### Changed

- **L5 sell reference** (`strategy_market.js`): L5 now uses `StrategyMarketPrice.getRecentDailyHigh()`
  instead of `historyAvg * (1 + dealPremium)`. The helper uses the latest day's
  `avgPrice + stddevPrice` (the API has no true daily high) and a configurable tolerance
  `Memory.marketSettings.dailyHighTolerance` (default `0.96`, i.e. within 4% of the daily high).
  L0–L4 keep the old `historyAvg * (1 + dealPremium)` gate.
- **Real-profit buying** (`autoBuyHighProfitComponents`): before buying machine/organism components,
  compute `realMargin` from the **current sell-order prices** of the expanded components and the
  **current best buy order** of the product. Only buy when `realMargin >= highProfitMargin`
  (default 1000%); skip on `low-margin`, `no-buy-order`, or `no-cost`. Historical margin is only
  used for ranking.
- **Logs**: `Memory.diagBuy` now records historical vs real margin, actions, and skip reasons;
  `Memory.diagSell` records the L5 daily high / tolerance / max price; `Memory.marketSales` keeps
  the last 50 successful deals. `tools/monitor.py` prints these and the CPU phase/telemetry from
  the current `cpuModuleTelemetry` / `cpuTelemetry` keys.

### Notes

- Deliberately unchanged: `highProfitMargin` value, `MAX_COMMODITY_KEEP`, the outer-road
  PathFinder fallback, and commodity sell-order creation.
- Tests: 18/18 passed (new `test/market-l5.test.cjs`).

## v0.78.110 — L5 commodities can trade, 5 small bugs, factory parking yields to OP

### Fixed

- `strategy_market.js`: the minimum commodity deal was a flat 100 units. Every L5 buy order is
  only 1–18 units (organism 10, machine 3/5/10, device 10, essence 2/5/5), so **all L5 deals were
  skipped** — E55S31 terminal held 1002 organism, 137 machine, 283 device and 18 essence with
  zero `market.sell` in the money history. L5 now uses a 1-unit floor; L0–L4 keep 100.
- `strategy_factoryPowerCreep.js`: when a factory is in `produce + !powered`, a PC parked on
  `goToNearPop` starves `needPower`. The parking task is popped and `OpFactory` is queued
  immediately (E53S21 hydraulics had been stuck for 16k ticks).
- `strategy_GCLRoom.js:454`: `!room.level>=6` → `room.level < 6`.
- `strategy_highLevel.js`: `onlyEnergy` was an implicit global → `let`.
- `strategy_minSizeRoom.js`: the terminal rampart check used the spawn's `rampart` variable.
- `station_upgrade.js`: `moveTo(obj, opts, {range:3})` passed `{range:3}` as a third argument,
  which the engine ignores.
- `station_carry.js`: `if (resCount < 0) break` could never fire → `<= 0`.

### Notes

- Deliberately did **not** touch `highProfitMargin`, `MAX_COMMODITY_KEEP[5]`, the outer-road
  PathFinder fallback, or other behavior-sensitive optimizations.
- Tests: 17/17 passed.

## v0.78.109 — Keeper succession margin 6 -> 16

User: "all energy keeper handovers get another 10 ticks, nothing else changes."

`KEEPER_SUCCESSION_MARGIN` 6 -> 16, so the dispatch fires `pathTime + body*3 + 16` ticks before the
incumbent dies and the successor arrives with 16 ticks of slack instead of 6. One constant, no other
behaviour touched. The test reads the margin out of the source, so its formula assertions follow
automatically, and the policy assertion (`> 0 && <= 30`) still holds.

## v0.78.108 — The chatter was not running at all: my edit had deleted its entry point

User: "singing was never deployed? one line per tick."

They were right, and the cause was mine. When v0.78.106 rewrote the playback into a per-creep song
cursor, the scripted edit computed its cut point one line short and **removed the entire
`global.TalkAll = function () { ... }` block**, leaving only `randomSay`. Consequences:

- the file was still **syntactically valid**, so `node --check` and the build passed;
- `main.js` calls `global.TalkAll && ... `, so the guard was simply false **every tick** and the
  chatter silently never ran - no exception, nothing in `errorCount`, no log line.

My verification missed it because I checked `randomSay` and `global.TalkCustom` (200 songs loaded)
but not that the **export** still existed. A coverage hole, not bad luck.

### Fixed

- `global.TalkAll` restored, with the chance handling and the periodic `creepMap` cleanup.
- Cadence is now **one page per tick** (was every other tick) per the same request.
- Two diagnostic counters on `global` (readable from the console, deliberately not named `_` so
  lodash is untouched): `__chatAll` (how many times TalkAll ran) and `__chatSays` (how many lines
  actually went out). These separate "the driver is not running" from "the driver runs but says
  nothing" - the distinction that cost time here.

### Tests

`test/chat-recite.test.cjs` gains case ⑦: `TalkAll` must be a function, calling it must make a
creep speak, and both counters must advance. Its negative control **reproduces the accident**
(delete the block) and fails on "global.TalkAll 必须存在（main.js 靠它驱动）".

Live after deploy: `__chatAll` = 14 after 14 ticks, `__chatSays` = 1064 with 75 creeps - about 76
lines a tick, i.e. every creep speaking every tick. `errorCount` 0.

## v0.78.107 — Containers that are not mineral containers hold energy only

User report: some containers hold more than one kind of thing - clean them up and move the excess to
the storage; the ones next to sources should hold energy only.

Survey (13 rooms) found **10 mixed containers**. Three sources of contamination:

- **boost compound residue** - GO/KO/ZH/UH/OH in the source containers of E41S32, E55S31, E55S39,
  W33N55 (and OH in E41S32)
- **biomass** - 593 and 528 left in E41S32 / E48S41, residue from the deposit harvesting
- **power** - 100 sitting in an E49S31 container from a power bank run

The other five mixed containers are the **mineral containers** (H/O), which are supposed to hold
their mineral while waiting for the hauler - so they are exempt.

`StrategyHighLevel.cleanDirtyContainers(room, freeCarries)` is called from the carrier dispatch
right after `freeCarries` is refreshed. For each container it takes one free carrier, queues a
`carryRes` for **each non-energy resource** (never energy) and then `fillAllMainRoomStorage()`, and
returns immediately - one container per tick per room, so this tidy-up work cannot drain hauling
capacity. A container with nothing dirty returns the carrier to the pool. Full storage, or no free
carrier, means no action.

### Tests

New `test/container-cleanup.test.cjs` (loads the real module in a VM): only non-energy resources
get a `carryRes`, the target is that container, the follow-up is `fillAllMainRoomStorage`; the
mineral container is exempt; a clean container queues nothing and the carrier comes back; no free
carrier and a full storage are both no-ops; plus a call-site assertion. Two negative controls -
dropping the mineral exemption, and dropping the non-energy filter - each fail on their assertion.

## v0.78.106 — A creep recites one song in order, and only then changes song

User: no random line-hopping - a creep should sing one song straight through and pick the next one
only after it is completely finished.

The old logic picked a random array entry every time a creep started a line, so a creep jumped
between songs line by line. Two things had to change:

- **The corpus lost its song boundaries.** `scripts/build-chat-corpus.cjs` flattened everything into
  one array, so "which song am I in and is it finished" was not representable. It now emits **one
  sub-array per song**, in lyric order (still time-axis/metadata/credit-free, now deduplicated
  within a song rather than globally, since two songs may share a line). 200 songs, 6933 lines.
- **The playback is now a per-creep cursor** `{s, i, p}` (song, line, page): advance the page, when
  the line is done move to the next line, and only when the last line of a song is done switch
  songs, then wrap around. `SONGS()` accepts either the nested corpus or a flat array (treated as
  a single song).

Starting song is a hash of the creep's name - reproducible, not random, and different names spread
across songs so the field is not all on one track. `Memory.chatChance` now means *which* creeps
sing; once a creep starts, the probability no longer gates it and it recites to the end.

### Tests

New `test/chat-recite.test.cjs` (loads the real module in a VM, feeds a two-song corpus with a
17-character line): drives `randomSay` tick by tick and asserts the **complete expected page
sequence** - line order, 10-character paging, song switch only after the last line, wraparound -
plus reproducible starting song, spread across creeps, `chance=0` behaviour, and the flat-array
corpus. Negative control (switch song after every line) fails on "逐句完全符合：行内 10 字分页、
整首唱完才换歌".

## v0.78.105 — Import the locally provided lyric pack as the chatter corpus

The user supplied an offline pack at `/Users/an/Documents/hot200-lyrics` (their own fetch, 219 LRC
files covering the NetEase hot-200 plus 19 translations) and asked for it to be imported and
cleaned. That is the path offered in v0.78.104 - material supplied by the user, wiring and cleaning
on this side - so it is a mechanical transform of their own data, not sourcing.

`scripts/build-chat-corpus.cjs` reads the pack and writes `modules/闲聊语料自定义.js`
(`global.TalkCustom = [...]`), which `闲聊 v1.0`'s `TALK()` picks up automatically.

Cleaning, as requested:

- strip the `[mm:ss.xxx]` time axis - **including the repeated-timestamp form**
  (`[00:12.3][00:15.6]lyric`, used for reused choruses), which the first pass missed and which left
  11 entries with a stray stamp in the live check
- drop `[ti:]/[ar:]/[al:]/[by:]/[rank:]/[offset:]` metadata
- drop credit lines (`作词 : …`, `作曲 : …`, `编曲 : …`, `制作人 : …`, more)
- drop instrumental markers and lines shorter than 3 characters, cap at 120 with a break at a
  punctuation mark, and de-duplicate globally (choruses repeat a lot)

Result: 200 songs -> **6820 unique lines**, 246 KB, `uploadedModules` 72. Live: 6820 entries, zero
entries still carrying a timestamp or a credit prefix, `errorCount` 0.

## v0.78.104 — Every creep sings, and the corpus is pluggable

Follow-up to v0.78.103, per "as much as possible every creep should sing, and split anything longer
than ten characters into several phrases".

- `TalkAll` used to call `randomSay(0.15)`, so a creep spoke roughly once every seven ticks and most
  creeps were silent at any moment. It now defaults to **1** - every creep gets its turn each
  invocation, keeps reciting the line it is in the middle of, and starts a new one when it finishes.
  Rate is tunable at runtime with `Memory.chatChance` (0..1).
- Paging is now explicit: `substr(p*10, 10)` for both the first phrase and the continuations. It used
  to be `substr(p*10)`, which returned the whole remainder and relied on the engine truncating the
  bubble to ten characters.
- The corpus is pluggable: if `global.TalkCustom` is a non-empty array it wins over the built-in
  `global.Talk`, resolved on every call so it can be swapped at runtime. That is the hook for
  supplying your own corpus without touching this module.

### Not done, deliberately

A corpus of popular song lyrics was requested, including fetching it from public lyrics APIs. Lyrics
are protected works - under 《著作权法》第二十三条 the term is the author's life plus fifty years,
which covers essentially all current pop songs - and bundling a hundred of them into the repository
is reproduction, not personal use. What I can do instead: any corpus the user supplies goes in
through `global.TalkCustom`, or a public-domain corpus (Tang/Song poems and older) can be installed.

## v0.78.103 — Turn the chatter back on (creep say-bubbles)

The bot had a `闲聊 v1.0` module that was never in the build: it existed only in the read-only
`.screeps-code.json` snapshot from 2026-07-31 and in a stale `MODULES.tsv`, while `modules/` and
`deploy/core-modules.json` did not carry it (noted in CODE_REVIEW.md at the time). Restored:

- `modules/闲聊 v1.0.js` - the module verbatim from the snapshot. `global.Talk` is 8124 lines of
  group-chat log (compiled by 6g3y, up to 2020-10), `Creep.prototype.randomSay` makes a creep say
  a line **ten characters at a time** (the `say` limit), and `global.TalkAll()` drives it.
- `require('闲聊 v1.0')` in main_mount, `"闲聊 v1.0"` added to the deploy list (71 modules now),
  and `TalkAll()` called from `main.js`'s optional phase.

Cost control: `MIN_CPU` and `bucket < 5000` skip it, and it runs every other tick - which halves
the page advance rate, so a bubble update is a little slower. The switch is
`Memory.cpuFeatures.chat` (the `chat` key is not in `CPU_OPT_IN_FEATURES`, so it defaults **on**;
set it to `false` to silence the creeps).

The corpus is one enormous line at the top of the module (`global.Talk = [ ... ]`). Swapping it is
that line and nothing else - see the note in the module about the options.

## v0.78.102 — Keeper succession margin back to 6 ticks

User decision: with spawn and hive assumed healthy, 6 ticks of margin is enough - it does not need
the 150 added in v0.78.101.

That is right, and the reason is worth recording: the batch of keepers that were genuinely failing
to hand over was **not** a margin problem. The two real defects were

1. the trigger read `data["spawnTime"]`, which `registerStationSources` overwrites to the birth
   tick during spawning, so the lead collapsed to zero (v0.78.99 moved the trigger onto the
   creep's own `ticksToLive`), and
2. the "prioritise haulers" guard counted only grown carriers, so a keeper handover was blocked
   for the whole ~150 ticks of a carrier replacement (v0.78.100).

With those fixed the margin only has to absorb the jitter between spawning completing and the
creep taking its first step, so `KEEPER_SUCCESSION_MARGIN` goes back to **6** - the same order as
the `- 6` in the original code. It stays overridable via
`Memory.marketSettings.keeperSuccessionMargin` if reality disagrees.

### Tests

The `MARGIN` policy assertion moves from `>= 100` to `> 0 && <= 30` (small positive, not large,
so two keepers do not end up sharing a source for long), with the reasoning in a comment.

## v0.78.101 — Give the keeper successor real slack, not 10 ticks

User: "harvestEnergyKeeper 明显没有接力上，没有提前孵化". The live audit right after v0.78.100
showed the succession *is* firing - every keeper past the line had `successorSpawned` set and a
successor spawning toward its source - but the lead left no slack at all:

    W34N52: lead = pathTime(7) + body*3(141) + 10 = 158, successor needs 141 + 7 = 148
            -> arrives ~10 ticks before the incumbent dies

Ten ticks of margin means the spawn must start on the exact tick with a free spawn and a charged
hive. One carrier or worker taking a spawn slot and the mine goes dark until the next attempt.

`KEEPER_SUCCESSION_MARGIN` goes from 10 to **150**, and is now overridable at runtime via
`Memory.marketSettings.keeperSuccessionMargin` (no re-upload needed, like the other knobs). The
cost is two keepers on one source for ~10% of a keeper's life, and a source's regeneration rate is
the cap anyway, so the overlap does not produce extra energy - it just buys tolerance for 100-150
ticks of spawn-queue jitter.

### Tests

The suite reads the margin out of the source so it cannot drift from the constant, and a policy
assertion requires `MARGIN >= 100` so a later edit cannot quietly go back to a just-in-time lead.

## v0.78.100 — Carriers that are still spawning count as carriers

`trySpawnOuterHarKeeper` opens with a function-level early return meant to give haulers priority:

    if (roomName == spawnRoom.name
        && spawnRoom.creeps("harvestEnergyKeeper").filter(e => e.ticksToLive > 300).length
        && spawnRoom.creeps("carrier").filter(e => e.ticksToLive > 300).length == 0) return;

It only counted **grown** carriers (`ttl > 300`), so during the ~150 ticks a carrier is being
replaced the room reads as "no haulers at all" and keeper succession is blocked with it. Live:
W34N52 had `carrier=[孵, 孵]`, a keeper at ttl 71 and no grown carrier, so the dispatch returned
and the room had to wait for the new carriers to mature before replacing the keeper that was
about to die. Found while re-auditing the home keeper succession after v0.78.99.

A carrier already in the spawning queue is a carrier. The gate now also requires that there are no
spawning carriers - the same "one in flight is enough" rule the keeper's own guard uses.

### Tests

`test/keeper-succession.test.cjs`, two new cases: with the room's only carriers still spawning the
keeper dispatch must proceed, and with no carriers at all (not even spawning) it must still defer
to haulers. The case needed a grown keeper on the room's *other* source, because that is what the
guard actually keys on. Negative control removing the exemption fails on "搬运爬都在孵化时，
keeper 续派不能也被挡".

## v0.78.99 — The keeper successor was never dispatched early: the trigger read a clobbered field

User asked to audit the *home* rooms' keeper succession with outer mining stopped. It showed a
clean signature: for every home source, `age + ttl == 1500` exactly. That is not a coincidence,
it means `spawnTime` holds the keeper's **birth tick**, so the trigger
`Game.time - data["spawnTime"] > 1500` only becomes true **at the moment of death** - the advance
is exactly zero and every handover costs the full spawn time plus travel.

`spawnTime` is written during spawning, every tick, by `registerStationSources`
(station_sources.js:262):

    if (this.spawning) { source["spawnTime"] = Game.time }

so it ends up holding the last tick of spawning, i.e. the birth. The intended correction is
`concatStationSources`, which on arrival records `arrival - (travel + body*3 + margin)`, but the
field cannot be relied on: whatever the ordering, a freshly spawned keeper reads back as birth.

The trigger now uses an **immutable fact** - the incumbent's own `ticksToLive` - rather than a
field other code rewrites:

    let inc = mine.filter(e => !e.spawning).head();
    let lead = (data.pathTime || 0) + (inc ? inc.body.length * 3 : 150) + KEEPER_SUCCESSION_MARGIN;
    if ((inc && inc.ticksToLive <= lead) || mine.length == 0) { ...spawn... }

This is the same rule as the v0.78.97 lesson, applied where it actually bites.

### Tests

`test/keeper-succession.test.cjs` now feeds a **realistic** `spawnTime` (age = 1500 - ttl, exactly
what the live game shows) so the negative control is meaningful: restoring the old trigger then
fails on "到点就要提前派（提前量必须生效）" - i.e. the old code provably does not dispatch on
time. Ten cases total.

## v0.78.98 — The outer keeper dispatch no longer locks itself out

User report: `shard3_83651808_1`, an outer keeper, was nearly out of TTL with no successor
dispatched.

`trySpawnOuterHarKeeper` opened with a function-level early return:

    if (roomName != spawnRoom.name && pro.outerMineStarvesSpawnRoom(spawnRoom, false)) return null;

That is the "home room comes first" gate - and for an outer mine it has no exemption. A keeper
**is** the mine's only energy input, so blocking it when the home room is poor zeroes the mine's
income and the home room never recovers. Live: W33N55's disposable energy fell to 4-8k (the
keeper threshold is 20k), so every outer keeper dispatch was refused while it lasted; when the
incumbent died nothing replaced it. The gate has since opened again (W33N55 is back to 119k) and
a sweep of all 26 keepers currently finds none past its trigger without a successor - but the
lock-out is real and intermittent.

The same gate already had exactly this exemption on the carrier side
(`onThisMine >= outerCarrierBacklogQuota(...)`). The keeper gate now matches: it moved into the
per-source loop and only defers when that source **already has an on-station keeper**. An empty
mine - new, or with the incumbent just dead - is never deferred.

### Tests

`test/keeper-succession.test.cjs` extended: an outer mine whose home room is starved and which has
no keeper must still dispatch; the same mine with a keeper on station must defer. Negative control
removing the exemption fails on "主房穷、但矿点一只 keeper 都没有 ⇒ 必须派（否则闸门自锁）".

## v0.78.97 — The keeper advance is measured off the creep itself

Two defects from the previous change, surfaced by a live report about W32N56 and confirmed by the
user's own formulation: **the advance is the spawn-to-source walk, plus the body's spawn time,
plus a few ticks of margin.**

### 1. The travel time was never measured honestly

It came from `Game.time - data["spawnTime"]`, but `spawnTime` is itself back-dated, so that only
holds for the first generation. From the second on it measures "ticks since the last record"
rather than the walk (live: W32N56's own-room keepers read 50 and 15 where they should read 1-5),
and the `-=` idiom then pushed every generation further ahead until the sanitiser clamped it to
"now" and fired an immediate replacement (E41S32 was already clamped).

The travel is now read off the creep itself, exactly as the user suggested: `ticksToLive` only
starts counting once spawning completes - it is `undefined` while spawning - and keepers walk
straight to their source, so `1500 - ticksToLive` **is** the spawn-to-source walk. The record is
an **assignment** from the arrival tick rather than a decrement, so generations cannot drift.
`pathTime`, which `trySpawnOuterHarCarrier` reads as its capacity input, keeps its capped value
so the congestion feedback loop described in that comment stays broken.

### 2. The guard let successors snowball

It only checked the flag on the incumbent. Once the incumbent dies, its memory - and the flag -
vanish, while the spawning successor carries no flag yet, so the trigger's
`data.creeps.length == 0` clause fired immediately and dispatched another keeper.
Live: E41S32 had 4 keepers for 2 sources with 3 of them spawning at once, W33N55 had 5,
E49S31 4.

The guard now also returns when any keeper serving that source is **currently spawning** - one
successor in flight is enough, and the flag covers the on-station case.

### Tests

`test/keeper-succession.test.cjs`: the advance is asserted to be exactly
`travel + body*3 + margin`; a second generation is asserted to recompute from its own arrival
rather than accumulate; a spawning successor must block dispatch. Negative controls restore the
decrement and the old single-condition guard.

## v0.78.96 — The keeper handover guard blocks only real duplicates

User report: the room's sources sat at full energy in W33N53, and the question was whether the
replacement keeper is dispatched early enough and whether the spawn was saturated.

The advance IS computed. On arrival a keeper back-dates its own spawn moment:

    data["spawnTime"] -= pathTime + this.body.length * 3 - 6;

so the dispatch trigger `Game.time - data["spawnTime"] > 1500` fires exactly
`pathTime + body*3 - 6` ticks before the predecessor dies - designed for a seamless handover.
Live numbers check out (W33N53's sources report spawnTime ages of 58/51, i.e. its body's spawn
time).

**But the guard defeated it.** The dispatch counted keepers with

    spawnRoom.creeps("harvestEnergyKeeper", false)

and `Room.prototype.creeps(role, spawned = true)` returns **everything, including spawning
creeps**, when the second argument is false (prototype_room.js:7). So while the predecessor was
alive the count was 1, the guard returned, and the advance-time branch was never reached: the
replacement could only start once the predecessor was gone, making the real gap the full spawn
time (66-99 ticks) plus travel instead of the designed ~6.

Spawn saturation was **not** the cause: 12 of 13 rooms had 0/3 spawns busy, and the account-wide
spawn occupancy works out around 16%.

### Changed

The guard now blocks only real duplicates, using an explicit marker on the incumbent's memory
(user's suggestion): after `StationHive.trySpawn` **returns success**, `successorSpawned` is set
on the keepers serving that source. While any keeper of that source carries the flag - spawning
or on station - no further keeper is dispatched. The predecessor's memory disappears with it, so
the successor starts clean and the next cycle triggers normally. A failed spawn sets nothing, so
the dispatch keeps retrying until a spawn slot and the energy are available.

That is safe against double-crewing: `cleanupDuplicateKeepers` only culls within `data.creeps`,
and a spawning successor is not registered there yet, so the incumbent is not killed early; if
both do end up registered, the lower-TTL one is culled, which is the wanted direction.

### Tests

New `test/keeper-succession.test.cjs` (loads the real module): incumbent far from expiry -> no
spawn; **at the deadline with the incumbent at 60 TTL -> spawn, and the flag is set** (the case
the old guard blocked); flag present -> no spawn; spawn failure -> no flag, so it retries;
empty mine -> immediate spawn; plus source assertions that the old guard is gone and that the
flag is only set after a successful `trySpawn`. Negative control restoring the old guard fails on
"到点就要提前派（提前量必须生效）".

## v0.78.95 — The rampart energy gate has to cover both entrances

Follow-up to v0.78.94, same instruction. Gating `getRepairWorkerLimit` alone was not enough: it
only covers the *spawn* path (`workerManager`'s wall branch). The other entrance is
`workerManagerAfterCarrier`, which hands an **already idle worker** the repair task via
`needBuildWallWorkerFree(room)` - so a room that happened to have a worker from construction work
would still be sent to grind ramparts it cannot afford.

`needBuildWall` (the spawn gate) and `needBuildWallWorkerFree` (the task-assignment gate) now both
short-circuit on `repairWallAffordable(room)`. Those two predicates are the only entrances to
rampart repair, so the energy rule sits on the rule itself rather than on one of its callers;
`getRepairWorkerLimit`'s 0 stays as the second layer.

Side effect worth knowing: in a room below RCL8 that is too poor to repair, the task chain now
falls through to the upgrade branch (`!needBuildWallWorkerFree && room.level < 8`) instead of
repair - RCL progress rather than rampart grinding, which is the intent.

### Tests

`test/repair-wall.test.cjs` extended: for a poor room both predicates must be false (and the
limit 0), while a room with 500k storage still reports both true. Negative control removing only
the `needBuildWallWorkerFree` gate fails on "穷房：也不该把空闲 worker 派去修墙".

## v0.78.94 — Rampart repair has to be affordable for *that* room

User instruction (2026-10-13): a room's repair worker should check whether **that room** has
enough energy - it should not just keep grinding.

`getRepairWorkerLimit` only ever lowered the count, never refused:

    if (!wall || !target || energy < 1000000) return 1;

Since no room holds anything like 1,000,000 energy (they run 42k-99k), the limit was **always 1**,
so every room kept one repair worker regardless of what it could afford. Repairing is a pure
sink: 1 energy buys 100 hits, an RCL8 rampart caps at 300M hits, so **one wall costs about 3M
energy** - tens of times a room's entire storage. Live, E53S21 was the room paying for it: all 38
of its ramparts sat at 29M hits (the other twelve rooms are already at the 300M cap), and topping
it up would take ~100M energy.

### Changed

- `StationDefense.repairWallAffordable(room)`: storage holds at least `repairWallEnergyFloor`
  (**100000**, overridable via `Memory.marketSettings.repairWallEnergyFloor`). Storage only, not
  `storage + terminal` - the terminal is the market reserve and does not vouch for optional
  spending, the same rule as `POWER_SPAWN_ENERGY_FLOOR`. A room without a storage yet is never
  affordable: it should build its economy first.
- `getRepairWorkerLimit` returns **0** when unaffordable, which makes `workerCount < workerLimit`
  permanently false and cuts that spawn path off at a single point. Construction is unaffected -
  it goes through the `room.constructionSite.length` branch.

### Tests

New `test/repair-wall.test.cjs`: the floor boundary (200k yes, 50k and 99999 no), no storage, no
room, the Memory override, and `getRepairWorkerLimit` returning 0 at 46k while still returning 1
at 200k and 2 for a storage >= 1M with a wall far below target. Negative control (removing the
gate) fails on "storage 4.6 万（实测 E53S21）→ 一只都不派".

## v0.78.93 — A dead raL1 team's flag is cleaned up again

User decision (2026-10-13): raL1 teams are one-shot — when the team dies the mission is over and
it is not rebuilt, so the flag should be removed. Option (a) of the two offered.

The cleanup already existed in the file, commented out under `execSpawn` (lines 352-364):

    // if(!Game.creeps[flag.memory.creepName]){
    //     if(flag.name.indexOf("_keeper")>=0){ ...clear the name so it respawns... }
    //     else{ flag.remove(); }

With it disabled, nothing ever clears `flag.memory.creepName`, so the rebuild condition on the
first line of `execSpawn` (`!flag.memory.creepName`) is permanently false: **a dead team neither
respawns nor gets cleaned up.** `raL1_E59S38_1` was still holding the name of a creep that had
been dead for ~340k ticks.

### Added

`TeamRaL1.expireDeadTeamFlag(flag)`, called at the top of `execSpawn` and returning true when the
flag has been handled. Deliberately conservative:

- `_keeper` flags are the standing variant (they clear the name and respawn) - untouched.
- Flags with a `taskId` belong to the cross-shard flow - untouched.
- **Debounced against the spawn race**: in the tick or two right after `trySpawn`, `Game.creeps`
  may not list the creep yet, and removing the flag then would kill a team that is spawning
  normally. It takes 3 consecutive misses (exec runs every 3 ticks, so ~9 ticks) and at least 10
  ticks since `spawnTime` before anything is removed.
- No `creepName` at all means no team has been dispatched yet - left to the spawn logic below.

### Tests

New `test/team-ral1.test.cjs` (loads the real module): removal after 3 misses; a live creep never
removes and resets the miss counter; a fresh `spawnTime` is never removed; `_keeper` and `taskId`
flags are never removed; no `creepName` is not removed; plus a call-site assertion. Negative
control: deleting the call site fails on "execSpawn 开头必须挂这道清理".

## v0.78.92 — "Unreachable" counted travel, so every source was written off

User asked why the PCs in E53S21 and elsewhere were not using PWR_REGEN_SOURCE. The answer was
worse than a per-room issue: **all 26 sources in the account had no effect at all.**

    P10 (E53S21)  lv4 cd0  774 ops  busy (1 task)  needOpSource -> 8,4
    P3  (E55S39)  lv4 cd0  706 ops  free, 0 tasks  needOpSource -> false
    P2  (E49S31)  lv5 cd0 1260 ops  free, 0 tasks  needOpSource -> false

`needOpSource` returning false while every source is bare means only one thing: they are all
marked unreachable, and they were - **all 12 creeps had both of their sources marked**, with
3-189 ticks left on each.

### Root cause (my own regression from v0.78.88)

The stuck counter I added then incremented on **every tick the creep was out of range**, and
gave up after 3. But a creep walks from the power spawn to the source - tens of tiles - and is
out of range the whole way while moving perfectly well. So it walked three tiles, decided the
source was unreachable, marked it for 200 ticks and popped the task. Both sources, every room,
forever: mark -> TTL lapses -> try -> 3 ticks -> mark again.

The counter now keys on **whether the position actually changed** (same shape as the existing
`outerStuck` / `outerRoadStuck` handles): travelling resets it, and only three consecutive
ticks in the identical tile count as stuck. The semantics are "3 ticks in the same place", so
the first sighting counts as 1.

Also split out a second case: in range with the cooldown at 0 but `usePower` still failing
(insufficient ops, bad target). That pops the task - it must not stay queued forever - but it
does **not** mark the source unreachable, because that failure says nothing about reachability.

### Tests

`test/power-source.test.cjs`: a creep that moves 30 ticks while out of range must never pop and
must never be marked; one that sits still for 3 ticks must pop and be marked; an in-range
`usePower` failure must pop without marking. Negative control: restoring the unconditional
counter fails on "一路在移动就绝不弹栈（这是原来 26/26 全灭的根因）".

## v0.78.91 — The lair-group cache was being invalidated by its own two callers

CPU review of the outer-mining code (user request: cut CPU without changing behaviour). The
target was already identified by profile: `outerHarvestDefenser` costs **3.47 CPU/tick for 3
creeps (1.16 each, 37% of all creep CPU)**, while keepers and haulers are healthy (0.074 and
0.094 per creep).

`outerDefenseLairGroups` caches its pairing table in `room.memory` under
`defenseLairGroupsKey`, which is built as `lairs.map(e => e.id).join(",")` - **the key depends on
the order the caller passes the lairs in.** And the two callers disagreed:

    outerDefense          -> pro.defenseHostileStructures(room).filter(...)   // engine order
    outerDefensePosts     -> the same, then .sort(by x, then y)              // sorted order

So each caller evicted the other's cache on every tick, and every miss re-runs the **whole
pathfinding batch** inside `outerDefenseLairGroups` - `PathFinder.search` for every pair of
lairs (4 lairs = 6 cross-room searches). With three defenders calling in twice a tick that is
tens of cross-room searches per tick, which is the right order of magnitude for the 1.16
CPU/creep.

### Fixed

- `defenseLairs(room)` (new): the keeper-lair list, **sorted by coordinates**, cached on the
  room object (which the engine rebuilds every tick, so it cannot go stale). All three callers
  now use it - `outerDefense`, `outerDefensePosts`, `outerDefenseAssignmentForSpawn` - so the
  cache key is stable and the pathfinding batch runs once per room per tick at most.
- `outerDefenseAssignmentForSpawn` was building its own list with a raw
  `harRoom.find(FIND_HOSTILE_STRUCTURES)`, bypassing both the cached accessor and the whitelist
  path; it now shares the same cached list.
- Filtering and sorting the lairs per defender per tick is gone with it (4-element sort, small,
  but it was per defender per tick).

### Not measured

The outer mining is paused right now (`stopRemote` on W34N55), so the engagement path cannot be
exercised to confirm the delta. The mechanism is covered by test instead: the new case asserts
that the same list hits the cache while a reordered list misses it, and that no other call site
builds its own list.

### Tests

`test/outer-defense.test.cjs`: `defenseLairs` sorts and caches, the group table is computed once
for a repeated call and recomputed for a reordered one, plus source assertions that only
`defenseLairs` builds the list and that `outerDefensePosts` uses it. Two pre-existing harness
gaps had to be fixed on the way: the defence test reused one room stub across two simulated
ticks (the engine rebuilds the room object every tick, which these caches rely on **and** which
is what exposed the stale read), and it had no `PathFinder` stub - `outerDefenseLairGroups` had
never actually been reached in that test before, because the stale cache short-circuited it.
Negative control: making `outerDefense` build its own list again fails on "只允许 defenseLairs
内部自建列表".

## v0.78.90 — A mission that has been committed to gets finished

User instruction (2026-10-10): **do not pause an unfinished power bank / deposit mission** - a
paused mission never completes. Reported symptom: `shard3_83543262_1` stranded in E53S20, the
first highway room on the way from E53S21 to the deposit at E57S20.

That creep had already expired by the time it was investigated (it was ~1400 of its 1500 ticks
old), so the two mechanisms that can strand a committed team were found by reading instead.

### Deposit

- **The post-attack sleep could freeze a running mission.** `harvestDeposit` sets
  `flag.memory.beAttackTime` as soon as one harvester has lost 1000 hits, and the maintenance
  loop then did `return` unconditionally for `ATTACKED_SLEEP` (1200 ticks) - no reinforcement, no
  over-cap cleanup, and the mission would run out of creeps and never finish. It is now gated on
  `harvesters.length == 0 && carriers.length == 0`: the sleep may stop a mission **nobody has
  been sent to**, but never one that is already being worked.
- **A hauler whose task flag disappeared idled in place.** `carryDeposit` only checked
  `Game.flags[task.flagName]` in the branch for *already in the target room*; the travelling
  branch just called `goTo(task)` and kept heading for a room whose mission had ended - arriving
  only to stand there until it died. The check now happens before the room comparison, so a
  hauler turns around wherever it is and goes home (`sendDepositCreepHome`: pop the task, recycle,
  unload into the main room). The old in-room `return;` became the same call.
- Removed a duplicate `Creep.prototype.harvestDeposit` definition. The file had two; the second
  silently overrode the first, so the first was dead code that would have to be maintained for no
  reason.

### Power bank

- `if (beingAttack && boostLevel != L1/L2) return flag.remove();` deleted the mission flag
  outright, which takes away the task reference the dispatched team is holding - the same
  stranding shape. It now removes only when `pbTeamAlive(flag)` is false (attacker / healer /
  carrier arrays all dead); with anyone still out there the flag stays so their own task logic
  can finish or retreat, and this path just stops reinforcing.
- Left alone: the two `flag.remove()` calls for "the power bank no longer exists / has expired"
  (lines 513/517). Those are the target disappearing, not a pause on an unfinished mission.

### Tests

New `test/deposit-mission.test.cjs`, loading both real modules. Deposit: transit with a live flag
-> `goTo`; transit and in-room with a dead flag -> pop + recycle + unload, and explicitly **no
`goTo`**; the sleep gate must carry the "nobody committed" condition; `harvestDeposit` defined
exactly once. Power bank: `pbTeamAlive` for live/dead teams, object-shaped `healer` and
array-shaped `carrier`, undefined flag; plus a call-site assertion. Negative controls: the old
deposit code fails on "任务没了要先弹掉任务", and reverting the power bank call site fails on
"「被打又出不了 T2」必须先在 pbTeamAlive 为空时才撤任务".

## v0.78.89 — A room with nothing to spend does not get a worker

User instruction (2026-10-11): rooms with no energy should not produce workers - they cannot be
used anyway. Every worker job (build / repair rampart / upgrade / deliver) spends energy per
tick, so in a room with nothing to spend the worker either idles or competes with the spawn and
the keepers for the dregs.

`workerManager` previously only checked the *hive*: `HiveNeedToFill(room) && energyAvailable <
2500`. That says nothing about the room's own pool - a room whose storage is dry but whose hive
happens to hold 2500 still got a repair worker, and `StationDefense.needBuildWall(room) &&
EnergyOk` alone is enough to keep spawning one.

### Changed

- `StrategyHighLevel.workerHasEnergyToSpend(room)`, checked at the top of `workerManager`. True
  if either (a) **the room still has a live keeper** - there is income, so what the worker spends
  comes back, and it is demonstrably not "unusable"; or (b) storage holds at least
  `WORKER_ENERGY_FLOOR` (10000), overridable with `Memory.marketSettings.workerEnergyFloor`.
  Storage only, not `storage + terminal`: the terminal is the market reserve and does not vouch
  for optional spending (same rule as `POWER_SPAWN_ENERGY_FLOOR`).
- **The dead-room self-rescue path is deliberately untouched.** `workerManagerAfterCarrier`'s
  bootstrap spawns a worker that goes *straight to mining* - its product is energy itself - so
  putting a stock threshold in front of it would lock a dead room out permanently.

### Note

This is protection, not an immediate behaviour change: all 13 rooms currently hold 7270+ in
storage and 2+ keepers, so every room passes. It bites when a room loses its keepers *and* its
storage.

### Tests

`test/power-spawn.test.cjs` +1 case: stock above/below the floor, keeper-only rooms (allowed),
`9999` (blocked), no storage (blocked), a missing room (false), the Memory override, and a
**call-site** assertion - helper tests alone cannot catch "helper exists but nobody calls it".
Negative control: deleting the call-site guard fails on "workerManager 开头必须挂这道闸".

## v0.78.88 — A wedged OpSource task was blocking the whole power creep

User asked why the OP-source ability (PWR_REGEN_SOURCE) is not used when so many rooms have it,
and pointed out that **both** sources need it or the energy income drops.

It *is* used: 12 power creeps all carry `PWR_REGEN_SOURCE` at lv4-5 with cooldown 0, and 19 of
the 26 sources carry the effect. But **7 sources are bare**, and the reason is not the ability:

    P5  (E59S38)  pc=41,31  target=38,35  d=4  effect none
    P9  (E41S23)  pc=31,46  target=27,45  d=4  effect none

`PWR_REGEN_SOURCE` has **range 3**. Both creeps sit at distance 4 and do not move (P5 was at
41,31 at tick 83544466 and still there 13 ticks later). And `OpSource` only pops its task when
`usePower` returns OK:

    if (code == OK) { ...; this.popTask().addTask(goToNearPop).execLastTask(); }

so the failing `usePower` left the task queued **forever**. `isFree()` stayed false, which means
`StrategyFactoryPowerCreep.execRoom`'s `if (pc.isFree())` block never ran again - the creep could
not do *anything* else (OpExt, OpSpawn, OpStorage, ...) and that source never got its effect.
All four probed creeps were stuck on exactly one task: `OpSource`.

### Fixed

- `OpSource` counts consecutive failures (out of range, or `usePower` != OK) and, after
  `OP_SOURCE_STUCK_ATTEMPTS` (3), **pops the task** and marks that source unreachable for
  `OP_SOURCE_UNREACHABLE_TTL` (200 ticks). The counter and the mark are cleared on success.
- `needOpSource` **skips sources marked unreachable**, so the creep goes and does the *other*
  source instead of hammering the one it cannot reach - which is the behaviour the user asked
  for. The mark expires, so it retries later rather than giving up for good.

### Also found (not changed)

**W34N52 has no power creep and no `OPF` flag at all** (12 flags for 13 rooms), so neither of its
sources can ever get the effect. Spawning a 13th power creep is a bigger decision (power creep
count is capped by GCL), so it is reported rather than done.

### Tests

New `test/power-source.test.cjs` (loads the real module in a VM; the top level copies
`Creep.prototype` onto `PowerCreep.prototype`, so `_` and `Creep` must exist before it loads, and
the array `head` extension is needed too). Covers: both sources covered -> no action; one bare ->
that one; **one marked unreachable -> the other one**; both unreachable -> nothing; TTL expiry ->
retry; cooldown -> nothing; and for `OpSource`, that 3 consecutive failures pop the task and set
the unreachable mark (both for out-of-range and for a failing `usePower`), plus the success path
clearing both. Negative control: the old implementation fails on
"a 暂时够不到 → 换 b，而不是死磕 a".

## v0.78.87 — A stopped mineral chain must not keep a container site around

User instruction (2026-10-10): if the mineral chain is off, do not build a container next to
the mineral.

Live, the mismatch was visible: W34N55's mineral (H, 42,16) had a container construction site
parked beside it at **0/5000 progress**, while **zero** `harMineralOuterKeeper` and **zero**
`harMineralOuterCarrier` existed anywhere in the account. Nothing was going to build it, and
it occupies that room's construction-site quota indefinitely.

### Changed

- `trySpawnOuterMineralKeeper` now checks `StationSources.outerMineralOff(roomName)` before
  creating the site, and **removes any lingering container site next to the mineral** (and
  clears `data.containerSite`) when the chain is off.
- `outerMineralOff` keys on the *same* predicate `strategy_outerHarvest` uses to decide whether
  to dispatch mineral creeps - `Memory.stopOuterMineral` or
  `StrategyOuterHarvest.shouldHarvestRemoteMineral(room)` - so "no creeps dispatched, site still
  built" cannot happen. With no `StrategyOuterHarvest` available it returns false rather than
  guessing the chain is off.

### Tests

`test/outer-mineral.test.cjs` +1 case: `outerMineralOff` for all four states (running, global
pause, filtered out, strategy object missing), and that the cleanup removes only container
sites **next to the mineral** while leaving a road site alone. Plus a source assertion on the
**call site**, because testing the helpers alone cannot catch "helper exists but nobody calls
it" - the first version of the negative control (deleting the call-site guard) passed until
that assertion was added.

## v0.78.86 — The hive refill was locking the outer mines out of their own income

Checked the outer mines today and found W34N55 stalled: **three containers full at 2000 each,
one defender in the room, zero miners, zero haulers.**

### Root cause: a transient hive gap decided the keeper gate

`trySpawnOuterHarKeeper` bails out on `outerMineStarvesSpawnRoom(spawnRoom, false)` (threshold
20000 for keepers), which computed

    disposable = storage + max(0, terminal - reserve) - (capacity - available)

That last term is the spawn/extension **gap right now**. With a hive capacity of 12900 and three
spawns working, the gap is routinely several thousand - 60%+ of the keeper threshold - so the
gate flips with the spawning rhythm. And the outer keeper is the **home room's income**, so
closing it is self-defeating:

    W33N55: storage 17166  terminal 24212  hive 7580/12900
    disposableEnergy = 21378, deficit = 5320 -> disposable = 16058 < 20000 -> "starved"
    -> no keeper is ever dispatched -> 3 full containers, no income -> still "starved"

The gap also double-counts: the hive is refilled by the room's **own** carriers, and that gate
never blocks them. The term is gone; `disposable = disposableEnergy`.

Verified live before and after on the same numbers: 16058 -> 21378, i.e. the gate opens. The
frame still cuts in for a genuinely poor room (storage 1000 -> starved), asserted.

### Boost threshold is now derived from the mining limit (user instruction)

`BOOST_COOL_DOWN = 90` could never fire: boosting needs `lastCooldown > 90` while the mining
gate closes at `maxCoolDown() + offset` (80, now 60), so **deposit harvesters were never
boosted** and the compounds the code prepares were never spent. It is now
`boostCoolDown() = floor(maxCoolDown() / 2)` (20 on shard3), so the two move together and the
condition can never fall out of reach again. Overridable with
`Memory.marketSettings.depositBoostCooldown`.

### Tests

- `test/edge-link.test.cjs`: the hive gap must not mark a room poor (the live numbers), and a
  genuinely poor room must still be marked poor. Negative control re-adding the deficit fails
  on "hive 缺口不能把主房判穷（否则外矿矿工永远派不出去）".
- `test/deposit-threshold.test.cjs`: `boostCoolDown()` = 20, strictly below `maxCoolDown()`,
  tracks it when the limit changes, honours its own override, **and** asserts on the call site
  (`lastCooldown > boostCoolDown()`, no hardcoded 90). The first version of that assertion only
  checked the constant, so hardcoding the call site back to 90 slipped through; the comment
  stripper also had to learn block comments, since the docs quote the removed expression.

## v0.78.85 — The deposit limit has to govern reinforcement too, or nothing changes

v0.78.84 lowered the deposit bar to 40 but **nothing moved**: the seven live missions kept the
same 13 `harDeposits` / 6 `carrierDeposits` and the ones sitting at `lastCooldown` 45 / 56 / 57
kept being reinforced.

The reason is that there were two bars on the same decision:

    createOrUpdateDepositMission:  lastCooldown > maxCoolDown()        -> do not commit
    reinforcement gate:            lastCooldown < maxCoolDown() + offset

`offset = walkableAroundCnt * 10 - 10` (up to +20) was meant to let a deposit with more
walkable tiles keep going longer. But it sits on the *continue* side, so raising the bar to 40
still left reinforcement running to 60 - the new number was silently overridden by the second
copy, exactly the pattern v0.78.83 fixed for the power bank bar.

### Fixed

- Both gates now use `maxCoolDown()`. `walkableAroundCnt` still decides **how many harvesters
  stand on the deposit at once** - it no longer decides **how long we keep mining it**.
- Dead `offset` local removed.

### Tests

`test/deposit-threshold.test.cjs` +2 assertions: the reinforcement gate must not add anything
to `maxCoolDown()`, and the `offset` local must not come back. Negative control: re-introducing
the `+ offset` fails on "续派闸不能再用 offset 放宽上限".

Also carries a small v0.78.84 addendum: the earlier entry described the offset as retained, which
was true of that deploy and is corrected here.

## v0.78.84 — Mine deposits less, and stop committing teams to spent ones

User instruction (2026-10-09): keep deposit harvesting, but there are seven missions running -
are there really that many? Mine less of each deposit and be more efficient about it.

Live, all seven were `biomass`, holding 19 creeps between them:

    mission            type      lastCooldown  remaining life  har  carrier  walkable
    E41S32/E44S30      biomass        61            48309       0      0        3
    E53S21/E57S20      biomass        56            49042       2      1        3
    E41S23/E40S19      biomass        57            48633       3      1        3
    E41S23/E40S23      biomass        35            48618       1      1        1
    E53S21/E50S21      biomass        45            49052       1      1        3
    E49S31/E50S28      biomass        37            49135       3      1        3
    E41S32/E40S29      biomass        16            49145       3      1        3

`lastCooldown` is the **amount already extracted** (0 = fresh, larger = closer to spent), and it
only ever grows while the remaining resource shrinks. The tail of a deposit is the worst part
of it: a mission still costs 1-3 `harDeposits` plus a `carrierDeposits` and a full one-way
`pathTime` of walking, for a shrinking return. Those creeps are better spent on a fresh
deposit.

### Changed

- `MAX_COOL_DOWM` on shard3: **60 -> 40** (roughly two thirds extracted, then stop).
  The other shards keep 120/120/120/50. Note the spawn gate still adds `offset`
  (`walkableAroundCnt * 10 - 10`, up to +20), so a deposit that already has a team is
  reinforced up to 60 - the 40 only governs committing a *new* team.
- The constant is no longer frozen at module load. `maxCoolDown()` reads
  `Memory.marketSettings.depositMaxCooldown` on every call, so retuning no longer needs a
  code upload. `MAX_COOL_DOWM_DEFAULT` keeps the per-shard defaults.
- Cleaned the name: the old `MAX_COOL_DOWM` is gone so there is exactly one place that
  answers "how far do we mine this", rather than a second copy that a future edit could miss.

### Found, not changed

`BOOST_COOL_DOWN = 90` is unreachable. Boosting needs `lastCooldown > 90`, but the spawning
gate above it closes at `maxCoolDown() + offset` <= 80 (and <= 60 now), so the branch that
sets `needBoost` can never see a qualifying value - deposit harvesters are never boosted, and
the boost compounds the code prepares are never spent. Left as-is because tuning boost is a
separate decision; flagged here.

### Tests

New `test/deposit-threshold.test.cjs` slices the constant block out of the module (same trick
as `market-phase.test.cjs`, since the module's top level needs live game objects) and asserts:
shard3 = 40, the other shards unchanged, the Memory override wins, and that the override is
read **live** (mutating Memory flips the answer without reloading). Two negative controls:
restoring 60 fails, and freezing it back into a load-time constant fails.

## v0.78.83 — Stop buying power, and raise the power bank bar to 6000

Two user instructions (2026-10-08).

### `autoBuyPower` no longer buys anything

It was already unreachable - its only call site in `autoBuy()` was commented out, and live
there is exactly one buy order (40k energy in W33N55, no power). But the **body** still built
orders, so re-enabling one line would have started buying 3000 power per room again (price
capped at 2200) and repricing existing ones.

It is now the opposite: cancel any power buy order we own, and the call is wired back in so
it runs every 100 ticks. `Game.market.orders` only ever contains our own orders, so this
cannot touch anybody else's. It only cancels **buys** - a power sell order is left alone.

### Power bank collection threshold: 5000 -> 6000

`strategy_powerBank.js` had two thresholds stacked on the same decision:

    if (isSaveCpu && powerBankData.power < Math.min(10000 - bucket, 5000)) skip
    if (powerBankData.power < MIN_POWER) skip          // MIN_POWER = 5000

The first one is a no-op and always has been: `Math.min(10000 - bucket, 5000)` can never
exceed 5000, so the `MIN_POWER` check right below it was the binding one. Worse, it is a
second copy of the same number - raising `MIN_POWER` to 6000 would have left it there
silently pulling the bar back to 5000 whenever the bucket dropped. Both the dead expression
and the redundant branch are gone; `MIN_POWER = 6000` is now the single source of truth.

### Tests

New `test/power-market.test.cjs`. It loads the real `strategy_market.js` in a VM and asserts
that two power buys are cancelled, no order is created, no price is touched, and that energy
/ ops buys and power **sells** survive. Plus a source-level guard tying `MIN_POWER` to 6000
and asserting the dead bucket-adaptive expression is gone (the assertion strips `//` comments
first - the explanatory comment quotes the removed expression verbatim, which is exactly how
the first version of this test failed).

Negative control is behavioural, not a stub artifact: restoring the old `autoBuyPower` makes
it fail on "自家 power 买单要全部撤掉" (the stub deliberately *records* `changeOrderPrice`
instead of throwing, so the old code runs to completion).

## v0.78.82 — A room that cannot afford energy does not get to burn it on ops

`StrategyHighLevel.processPowerSpawn` converts 50 energy + 1 power into 1 ops per tick. Its
only gate was the **account-level** `StationHive.isEnergyAbundant()`, so a room whose storage
had run dry kept burning as long as the account as a whole looked comfortable. Live today:

    ecoBalance: abundant=true  avg=91699  min=41636

    room      storage   terminal   powerSpawn [energy, power]
    W33N55          0      41636    [15, 41]      <- storage empty, still counted as rich
    E41S32       3077      57202    [4016, 40]
    E41S23      11901      57740    [4987, 89]
    W32N56      29325      59688    [4970, 34]
    ...

`isEnergyAbundant` turns on at `avg >= 120000 && min >= 40000` and off at `avg < 80000 ||
min < 20000`, so its hysteresis band (20k-40k) is exactly where a room is already poor.

### Fixed

- `StrategyHighLevel.roomEnergyAbundant(room)` (new): the **room-level** counterpart, and
  `processPowerSpawn` now requires both gates. Threshold `POWER_SPAWN_ENERGY_FLOOR = 30000`,
  overridable with `Memory.marketSettings.powerSpawnEnergyFloor`.
- It deliberately reads **storage only, not `storage + terminal`**. The terminal holds the
  market reserve, and letting it vouch for optional energy spending is what produced the
  W33N55 row above - a room with an empty storage and 41k parked in its terminal. The same
  reasoning that made `OUTER_TERMINAL_RESERVE` a reserve in the first place.
- The account-level gate is untouched and still runs first: a rich room in a poor account
  still stops (asserted).

### Tests

New `test/power-spawn.test.cjs` (8 assertions) runs the real module in a VM: storage 0 /
3077 / 29999 must not burn, exactly 30000 and 120000 must, a room without storage must not,
the account gate must still veto, and the Memory override must be honoured. Negative control:
restoring the account-only version fails on "storage 0 的房绝不能再烧 50 energy/tick".

## v0.78.81 — Cut the far outer room, and make stopRemote survive losing vision

The account is CPU-budget-saturated (see v0.78.80): recent 100-tick buckets average ~20.6
against a limit of 20, so the bucket sits on the `bucket > 40` floor and the bot runs at
roughly 90% duty. The work has to come down; the outer mines are the cheapest thing to give
up, and among them W35N55 is twice the haul of W34N55:

    room     source   pathTime   route len
    W34N55   2d12        78          76
    W34N55   2d15        43          45
    W34N55   2d16        68          68
    W35N55   2af3       106          88
    W35N55   2af4       125         125
    W35N55   2af5       108         104

W35N55 is two rooms from the home room W33N55 and its hauls cross W34N55, so it costs ~2x
the in-flight time for the same throughput.

### Changed (live state, no code)

- **Deleted the `har_W33N55_W35N55` flag.** `StrategyOuterHarvest.exec` only ever iterates
  `har*` flags, so with the flag gone W35N55 stops being dispatched entirely — no keepers, no
  haulers, no defenders. Creeps already in the room are deliberately left alone (the same
  rule the congestion pause documents), so they finish their trips and die out instead of
  being stranded mid-route. Reversible: recreate the flag (its memory was `{spawnRoom:
  "W33N55"}`, position W35N55 (25,25), colour 1; a backup is kept at
  `.workbuddy/tmp/flag-backup-har_W33N55_W35N55.json`).
- The energy parked there is not lost: container contents and never-decaying ground piles
  stay put, so reopening the mine later still finds them.

### Fixed

- **The `stopRemote` pause silently stopped working without vision.** It was
  `Game.rooms[targetRoomName] && Game.rooms[targetRoomName].flags("stopRemote").length` -
  which requires us to currently *see* the room. That is exactly backwards for a permanent
  opt-out: the moment the creeps leave and vision drops, the guard disappears and the mine
  quietly comes back (keepers do not need vision, see the "普通外矿不依赖当前视野" note in the
  same function). It now scans `Game.flags` by name prefix + room name via
  `StrategyOuterHarvest.hasStopRemoteFlag`, matching the engine's `Room.flags(name)` prefix
  semantics without needing vision. Nothing uses `stopRemote` today, so live behaviour is
  unchanged - this only makes the existing switch actually work if it is used.

### Tests

`test/outer-defense.test.cjs` +1 case, including the regression that matters: it asserts
`hasStopRemoteFlag` is true **while `Game.rooms` is undefined**, i.e. with no vision at all.

## v0.78.80 — The hauling backlog is per mine, not per account

v0.78.79 broke the outer-hauler deadlock and the chain came back (0 -> 8 haulers, 32 keepers,
W33N55 storage 4242 -> 8448). But the exemption it added compared a **global** quota against a
**global** fleet, and haulers do not spread themselves across mines:

    W34N55   5 haulers   3070 in containers
    W35N55   2 haulers   6000 in containers + 7105 on the ground (never decays)

`outerCarrierBacklogQuota` returned `floor(3070 / 2500) = 1` for the whole spawn room, so with
7 haulers alive both target rooms were told "you have enough". W35N55 kept its ~13k.

### Fixed

- `outerMineEnergyWaiting(spawnRoom, roomFilter)` and
  `outerCarrierBacklogQuota(spawnRoom, roomFilter)` now take the target mine, and the per-tick
  cache is keyed by it. A hauler only ever runs one mine's route, so the quota has to be read
  per mine.
- The gate counts the haulers **on that mine** (`headTask().roomName == targetName`), not the
  whole fleet. `roomCarriers` is already fetched for the fleet cap, so this is a filter over
  ~8 creeps, not a second scan.

The global cap (`outerCarrierFleetCap` / `Memory.marketSettings.outerCarrierMax`) is unchanged
and still runs first-class; this only corrects which number the starvation exemption compares
against.

### Tests

`test/edge-link.test.cjs` +1 case with two outer rooms of different depth (3070 vs 6000),
asserting that the same global fleet that satisfies W34N55 must still let W35N55 recruit.

### Note on the CPU budget

The revived outer chain costs roughly 1.8 CPU/tick, which this account does not have: recent
100-tick buckets average ~20.6 against a limit of 20, so the bucket has settled against the
`bucket > 40` floor in `main.js` and the bot is running at roughly half duty. That is a
budget problem, not a bug in this change - it is what reviving six outer mines costs. Tracked
separately.

## v0.78.79 — The outer hauler gate could not be satisfied by its own output

Live: **zero** `outerHarvestEnergyCarrier` in the whole account, both outer rooms of W33N55
dead, and ~18k energy parked outside while the home room looked poor.

    W33N55 (home)   storage 4242   terminal 48350
    W34N55          3 containers 2000/2000 (full) + 5714 on the ground   no creeps at all
    W35N55          3 containers 2000/2000 (full)                        no creeps at all

`trySpawnOuterHarCarrier` gated recruitment on `outerMineStarvesSpawnRoom(spawnRoom, true)`,
which gates on the **home room's** energy - and the home room's energy is exactly what the
outer haulers produce. That is a feedback lock:

    no haulers -> the freight never comes home -> the home looks starved
               -> the gate stays true -> no haulers are ever spawned

### Fixed

- **The market reserve was larger than the gate it feeds.** `OUTER_TERMINAL_RESERVE` is
  50000 and the carrier threshold is 30000, so a terminal contributed **nothing** until it
  passed 50000, and a room needed 80000 in the terminal to clear the bar at all. W33N55 had
  48350 sitting in its terminal and was scored as "4242 disposable". The reserve is now
  clamped to the threshold (`Math.min(reserve, threshold)`), which is what the 2026-10-04
  comment intended when it started counting the terminal in the first place.
- **`outerMineEnergyWaiting(spawnRoom)`** (new): how much freight is stacked in the outer
  rooms of this home (the `stationSources[*].container` stores, plus ground spills when the
  containers alone are not conclusive). Same "home-room route" predicate as
  `outerRouteUnion` / `outerCarrierFleetCap` so the three cannot drift apart. Cached per tick.
- **`outerCarrierBacklogQuota(spawnRoom)`** (new): `backlog / OUTER_CARRIER_COST` - how many
  haulers the *freight itself* justifies (one costs 2500 and hauls 1700, so anything above
  2500 pays for itself in one trip). The carrier gate is now
  `starved && fleet >= quota`, so the deadlock breaks while the gate keeps working: the
  quota falls to 0 the moment the freight is cleared, so this cannot permanently disable it.

`outerMineEnergyWaiting` reads the containers by the ids recorded in station memory, so it is
0 without vision - deliberately conservative, it just falls back to the old gate.

### Fixed (cont.)

- **Sub-500 spills next to the hauler were uncollectable.** `outerCarryNearbyDrop` used the
  same `amount > 500` filter as the travelling detour scan, so the small piles that spill
  onto the container tile while a keeper stands on it were never collected by anyone - the
  container is full and nothing else can reach them. Live: 145 on (32,31) and 191 next to
  (9,34). The 500 bar only ever made sense for *detouring* (that is
  `OUTER_CARRY_DROP_PICK`, on the 8-tile scan); at range 1 the pile is underfoot and picking
  it up costs nothing, so that path is now unconditional. The existing test asserted the old
  behaviour while its own comment said the opposite - the fixture also ignored
  `findInRange`'s `range` argument, which is why "next to me" and "8 tiles away" were
  indistinguishable in the suite. Both are fixed, and the two cases are now asserted
  separately.

### Investigated, no change needed

- **Towers cannot heal outer creeps** and that is not a bug: heal is the tower's *first*
  branch (`station_tower.js:102`, ahead of attack and repair), but a tower cannot reach
  another room and the outer rooms are keeper rooms where we own nothing. Field healing is
  the defenders' job (they carry 11 HEAL and heal allies every tick,
  `station_sources.js` `outerDefense`); keepers and haulers carry no HEAL and disengage.
- **W34N55 (34,29) does have a road** (2100/5000) and is waypoint #1 of two routes - it was
  on the miss-list only during the v0.78.58 maintenance-stall window. The real symptom is
  that it decayed below the 50% repair bar with nobody walking the route.
- **The duplicate T3 defenders were already fixed** in `6cd06b0` (`outerDefenseQuota` returns
  1 for an invader kite squad instead of the baseline 2). No boosted creeps beyond T2 exist
  online now.

## v0.78.78 — The flee search was the 13.7 CPU/tick hotspot (never compute PathFinder every tick)

Round-16 telemetry still showed the bucket pinned near zero with `roles last` naming the
defenders again - this time **13.72 CPU/tick**. The hotspot is a single line:

    let flee = PathFinder.search(this.pos, { pos: em.pos, range: 5 }, { flee: true, maxRooms: 1 }).path[0];

Every defender below 90% health ran a **flee search every tick**, and the identical pattern
existed for the keepers' evacuation (`harvestEnergyOuterKeeper`:

    PathFinder.search(this.pos, { pos: hunter.pos, range: OUTER_KEEPER_FLEE_RANGE + 4 }, ...)

With 5 defenders and a dozen-plus keepers that is a worst case of twenty-plus path searches per
tick - far more than a 20 CPU budget can pay for, even with `maxRooms: 1`.

Both sites now cache the computed step in `creep.memory.fleeStep` and only recompute it every
4 ticks (or when the creep has reached the cached step / the cached entry is gone). That is
sound because these bodies are 50 parts with 17-20 MOVE - about 2 fatigue per tile, so they can
only advance one tile every two ticks - and the enemy (a keeper) moves at roughly 0.35 tiles per
tick. The keeper evacuation also now uses the shared ally scan instead of its own
`room.find(FIND_MY_CREEPS)`.

### Tests
core-profile +1 assertion that both flee sites cache; full suite green.

## v0.78.77 — Freeze the optional resource ops under MIN_CPU too (emergency CPU relief)

Live: the bucket was pinned at **47** (cached window 834567) with windows running 18.4-23.9 CPU
and 23-68 of every 100 ticks over the limit. `MIN_CPU` was on, yet the tick was still over
budget - because the roles it freezes are only `worker`/`upgrader` plus the optional strategy
modules, while the **power bank** (`PBer` 50, `PBCarrier` 10) and the **deposit mining**
(`harDeposits` 9, `carrierDeposits` 9) carry *positive* priorities and therefore keep running
at full tilt in the emergency. Measured together they are ~3-4 CPU/tick of work that produces
resources but no energy - a net loss precisely when the carrier/keeper energy loop is being
truncated mid-tick.

- `PBer` / `PBCarrier` / `harDeposits` / `carrierDeposits` are now priority `-1`, so
  `ROLE_PRIORITY_ALLOWED` freezes them whenever the bucket is under the MIN_CPU line. They
  resume by themselves as soon as the bucket recovers - no manual step.
- the power creeps (`power:OPF`, ~1-2 CPU/tick on their own) are gated on `!MIN_CPU` at all
  three execution sites as well.

Defence was deliberately left alone: `defenser`, the combat teams and the outer defenders
(`outerHarvestDefenser` is not in the table and therefore always allowed) keep running even in
the emergency.

### Tests
Full suite green (the change is a priority table plus three call-site guards).

## v0.78.76 — Smooth the economy passes: schedule them by room ordinal, not by random hash

The remaining bucket problem is not the average but the **variance**. Live windows read
`avg 18.5` with **37-52 of every 100 ticks over the limit** - a bimodal shape (troughs around
15, spikes around 24) that drains the bucket even though the mean is under 20. The bucket sat at
1999, flipping `MIN_CPU` on and off.

The biggest per-tick variable cost is the room economy pass (`StrategyHighLevel.exec`: spawn
planning plus task dispatch, roughly 1-3 CPU per room). It was scheduled with

    if ((Game.time + room.hashCode()) % economyInterval != 0) return;

and thirteen random hashes into a 7- or 10-tick interval cluster - some ticks run three or four
passes at once, others none. The pass is now scheduled by the room's **ordinal** in the owned
room list (`pro.economySlot`), so a tick runs at most `rooms / interval` (~2) passes and the
load spreads evenly. Special rooms and offline fixtures fall back to the old hashCode rule.

### Tests
core-profile +2 structural assertions; full suite green.

## v0.78.75 — Outer carrier bodies were sized against the hive's full capacity, so spawns idled

The oscillation behind the round-2/3/7 findings finally has a concrete mechanism. The outer
carrier spawner asked for the body like this:

    pro.getOuterHarCarrierBodyConfig(spawnRoom.getEnergyCapacityAvailable(), maxPart)

`getEnergyCapacityAvailable()` is the hive's **full** capacity (12,900), so every request was
for the maximum 50-part / ~2,500-energy body - while the hive, being drained by continuous
spawning, actually sits around 2,000-5,000. A body the hive cannot pay for is simply not
spawned, the spawn sits idle, and the fleet collapses from 15 to 1-2 and cannot climb back for
thousands of ticks. `trySpawnOuterHarKeeper` has scaled its body to the energy actually
available for a long time (`energyBudget`); the carrier path never did.

The carrier (and road-builder) body budget is now
`min(hiveCapacity, max(energyAvailable, 550))`, so a half-filled hive spawns a proportionally
smaller hauler instead of nothing. The floor keeps the body from degenerating (and v0.78.73
still refuses zero-CARRY bodies).

### Tests
core-profile +1 structural assertion; the full suite is green (the offline fixture uses the
`energyAvailable` property, so the code prefers the getter and falls back to the property).

## v0.78.74 — The defender engagement was the CPU sink (10.7 CPU/tick)

Round-5 telemetry, with no deploy in the window to confuse it, was unambiguous:

    834478 a15.3 o4   834479 a16.7 o15   <- clean steady state
    834480 a21.7 o52  834481 a27.2 o99  834482 a27.3 o50
    roles last: outerHarvestDefenser 10.72    bucket 1093 -> 291, lastError empty

So the steady state really is 15-17 CPU, and what pushes it over 20 is the **defender
engagement** - the same 9.17 figure seen earlier. While engaged, every defender ran up to six
raw `room.find()` scans per tick (allies, lairs, hostiles x3, allies again) and called
`moveTo(enemy, {range})` every tick against a **moving** target, which defeats BetterMove's path
cache (its key contains the target's coordinates) and forces a full path search per tick.

### Fixed

- one shared `FIND_MY_CREEPS` scan per room per tick (`defenseAllies`, cached on the per-tick
  room object) instead of two or three per creep;
- hostile scans go through the room's cached accessors (`getHostileCreeps` /
  `getHostileStructures`), with a `find` fallback so offline fixtures keep working;
- approach movement re-paths only every other tick (`defenseStep`). A 50-part / 17-20 MOVE body
  accrues about 2 fatigue per tile - it can only advance one tile every two ticks anyway - so
  this costs nothing in speed while halving the path searches. Flee and reaper moves use the
  same helper.

Functionality is untouched: combat decisions, healing priority and target selection still run
every tick; only redundant work was removed.

### Tests

core-profile +3 structural assertions; outer-defense.test.cjs (the pre-existing handler suite)
stays green.

## v0.78.73 — Degenerate zero-CARRY "carriers" filled the quota and deadlocked the hive

Live (W33N55, t=83446140): three creeps with role `carrier`, a completely empty task stack,
0 energy, and **no CARRY part at all**. The hive was at 406-1156 of 12,900 while the storage
held 45k, so the 2600-energy defender body and the 2500-energy outer hauler body could never be
paid for - `trySpawnOuterDefenser` called by hand produced nothing, the outer fleet sat at 2,
and `outerDefendersFull` kept the whole outer production blocked.

Why those bodies exist: when the hive is drained, `ManagerCreeps.calcBodyPart` scales the
requested ratio down to whatever energy is left, which can drop the CARRY parts entirely. The
resulting creep still carries role `carrier`, so `trySpawnCarrier` counted it:

    let carrierList = room.creeps("carrier", false);
    let carrierCnt = carrierList.length;

The room therefore believed it had enough haulers (target 2/room) and never spawned a real one,
the hive never refilled, and every expensive body stayed unaffordable - a self-closing loop
around the whole outer chain.

### Fixed
- the headcount now ignores creeps with no CARRY part, so a degenerate body cannot masquerade
  as a hauler and block replenishment;
- `spawnCarrierNow` refuses to spawn a carrier body without a CARRY part (better to skip a tick
  than to plant another quota ghost).

### Tests
core-profile +2 structural assertions for both guards.

## v0.78.72 — The task chain could recurse until the call stack blew (carryRes <-> fillHive)

Live, right after v0.78.71: `RangeError: Maximum call stack size exceeded`, 37 hits,
`averageCpu` 32.96 and the bucket fell from 3280 to **73**.

    at trySwap (超级移动优化:583)
    at Creep.moveTo (超级移动优化:1653)
    at Creep.carryRes (prototype_creep:461)
    at Creep.execLastTask (prototype_creep:248)
    at Creep.fillHive (station_hive:36)
    at Creep.execLastTask (prototype_creep:248)
    at Creep.carryRes (prototype_creep:465)
    ... repeating

`carryRes` and `fillHive` bounce tasks off each other: `fillHive` (empty store, storage has
energy) adds a storage `carryRes` and immediately executes it; `carryRes` then sees
`storeFull()` - which for a creep with **zero CARRY capacity** is trivially true
(`getFreeCapacity() <= 0`) - pops itself and executes the chain again, forever. It surfaced now
only because the storage finally had energy to hand out (the v0.78.68 gate fix); the recursion
itself was latent.

Two fixes, one general and one specific:

- `execLastTask` bounds a single tick's task-chain expansion (`TASK_EXEC_MAX_DEPTH = 10`) and
  logs when it trips. Normal chains are 2-3 deep, so this is slack; it protects every handler
  pair from the same class of mutual recursion. The counter lives on the creep object, so it
  resets every tick by construction.
- `fillHive` no longer hands a carry task to a zero-capacity creep (`getCapacity(ENERGY) == 0`
  -> pop), an assignment that could only ever bounce.

### Tests

- recent-regressions +1 behavioural: a self-recursing task handler must not overflow the stack
  (verified: without the guard it dies with `Maximum call stack size exceeded`), while a normal
  two-deep pop-and-continue chain still runs both handlers.
- core-profile +1 structural assertion for the `fillHive` capacity guard.

## v0.78.71 — Defender march fallback: centre target, no range, never goTo

v0.78.70 shipped the road-path march, but its no-route fallback called `goTo(task)` - the very
source-tile march that `outer-defense.test.cjs` forbids, because it is what wedged defenders on
the W33N55(0,18) border tile until their ttl ran out. That assertion caught it (the suite failed
on the deploy), which is exactly what it is for.

The fallback is now a centre-target `moveTo` **without a `range`**: cross-room distances are
measured with the in-room tile delta, so any positive range declares most of the spawn room
"already arrived" (the bug being fixed), while `range: 0` can only misfire on the single centre
tile.

### Tests
- `outer-defense.test.cjs` (pre-existing) and `edge-link.test.cjs` +1 both green: the march uses
  the road path with direction -1, and the no-route fallback moves toward the room centre without
  a range and never calls `goTo`.

## v0.78.70 — The defender march never left the spawn room (cross-room moveTo range is a trap)

The W33N55 outer chain stayed dead after the crash and gate fixes, and the reason turned out to
be the defence gate itself: `outerDefendersFull` blocks the **entire** outer production
(keepers, carriers, minerals) while any threatened room's defender quota is unmet — and the
defenders could never get there:

    this.moveTo(new RoomPosition(25, 25, task.roomName), { range: 20 });

The engine measures the distance to a **cross-room** target using the **in-room tile delta
only**: live, `W33N55(8,37).getRangeTo(new RoomPosition(25,25,'W34N55'))` returns **17**. So
`range: 20` declared most of the spawn room "already arrived" and the defenders never moved —
three of them sat in W33N55 for 287 / 1319 / 1469 ticks with a 0% travel record. No defender
arrives -> the quota stays unmet -> no keeper/carrier dispatch -> no vision of the outer rooms
-> exactly the same state next tick. A self-closing loop that also explains the exploding
ground piles (36k across the six mines).

They now march along the **outer road path**, exactly like the haulers do
(`moveOuterCarrierOnRoad(creep, task, data, -1)`), with a centre-target march as the fallback when no
route is cached (see v0.78.71 for why that fallback may not use `goTo`). The direction is taken from live data rather than guessed: for all six
stations the path's **last** point is the home end (`W33N55 21,33`) while index 0 sits beside
the mine container, so travelling to the mine is index-decreasing = direction **-1** — the same
direction `harvestEnergyOuterCarry` uses when it is outside the mine room.

### Tests

edge-link +1: the march must call the road-path helper with direction -1 and must not fall back
to a cross-room `moveTo`; without cached route data it falls back to `goTo`.

## v0.78.69 — No vision is not evidence that the road is gone (and the blind turn-around threw every tick)

Follow-up to the W33N55 outage. Once the outer chain died, the hub lost vision of its outer
mines — which exposed two blind-vision bugs in the road-builder path:

1. `outerRoadComplete` treated `Game.rooms[p.roomName] === undefined` as `roadComplete = false`.
   With no vision every route therefore looked unfinished, so the bot kept spawning WORK-type
   road builders and kept them in the `keepBuilding` turn-around loop — burning exactly the
   spawn capacity the fleet needed to recover.
2. `getOuterMineTarget` falls back to a `RoomPosition` when the source container is not visible,
   and `UtilsTask.task()` requires `.pos` — which a `RoomPosition` does not have:

       TypeError: UtilsTask.task: invalid target for harvestEnergyOuterCarryRoadBuilder
           at Creep.harvestEnergyOuterCarryRoadBuilder (station_sources:1242)

   the live error on `shard3_83436569_2` (errorCount 6), thrown every tick so that builder was
   frozen.

### Fixed

- `outerRoadComplete` keeps the previous verdict while blind (`undefined` -> complete): only
  *seeing* a missing or decayed road is evidence. The 10-tick cache still bounds the cost.
- the turn-around builds its task through `taskOutView(containerId, roomName, x, y, ...)` when
  the target is a bare position, so the creep keeps walking the cached road and re-resolves the
  real object as soon as it has vision again.
- `if (!target || this.pos.isNearTo(target) ...)` — `lastTaskObj()` returns `undefined` when the
  destination room is not visible, and `isNearTo(undefined)` throws.

### Tests

- edge-link +4: no vision with no prior verdict counts as complete, the previous verdict is kept
  both ways, and a visible missing road is still incomplete. Verified to fail against the
  un-fixed module.
- core-profile +2 structural assertions covering the two crash guards.

## v0.78.68 — The energy gate must count the terminal, or it locks itself out

Immediately after v0.78.67 removed the crash, the outer chain stayed dead for a second, purely
structural reason: W33N55's **storage was 0 while its terminal held 98k** (energy other rooms
had sent as a rescue), and

    outerMineStarvesSpawnRoom:  disposable = storageEnergy - deficit  <  30000

so the gate that is supposed to protect the spawn room's last energy instead blocked every
outer carrier forever: no haulers -> no outer income -> the storage never comes back. Nothing
was moving the terminal energy down, either, because carriers only withdraw from the terminal
in the `HiveNeedToFill(room)` branch of `carrierManager` - and W33N55's hive was full
(12900/12900), so the 98k just sat there.

`disposableEnergy` is now `storage + max(0, terminal - OUTER_TERMINAL_RESERVE)`, where the
50k reserve is the same market reserve `carryEnergyAuto` already honours. The gate still
protects a genuinely poor room (storage 0 + terminal 49k still counts as starving), but a room
whose energy merely happens to be parked in the terminal can feed the outer chain again.

Live: the room was also given a manual nudge (one free carrier tasked with
`fillAllMainRoomStorage` + `carryEnergyAuto {allowStorage:true}`) so the storage starts
climbing while the fix is deployed.

### Tests

edge-link +6: storage 0 with a 98k terminal is not starving; storage 0 with a 49k terminal is;
10k storage + 20k spendable terminal just clears the 30k bar; no terminal falls back to
storage-only; the keeper threshold (20k) counts the terminal too; a room that is not ours is
starving.

## v0.78.67 — The congestion breaker crashed on its first trip and silently killed a spawn room's whole outer strategy

Live symptom (2026-10-04, W33N55): `outerHarvestEnergyCarrier: 0` (it had been 8), three spawns
idle, W33N55's storage drained to **0**, and `Memory.codeHealth.lastError` =
`TypeError: Cannot set properties of undefined (setting 'W34N55')` at
`strategy_outerHarvest.exec`.

Root cause, one line:

    if (Memory.outerPaused && Memory.outerPaused[targetRoomName] > Game.time) continue;
    if (stuckCnt >= OUTER_CONGESTION_PAUSE_CNT) {
        Memory.outerPaused[targetRoomName] = Game.time + OUTER_CONGESTION_PAUSE_TICKS;   // <- crash

The read was guarded, the write was not - and `Memory.outerPaused` is only ever created by that
very write, so the breaker could never fire even once. `HelperError.catchError` swallowed the
exception (no failed tick), but `exec` had already aborted: from then on that spawn room's outer
strategy threw every 6 ticks, so keepers, carriers and defenders were never dispatched again.

What triggered it: four defenders jammed in the spawn room (each burning ~2.3 CPU re-pathing
around the others, i.e. 9.17 CPU/tick for the role). The breach then killed the haulers, so no
outer energy arrived, so the storage emptied, and `outerMineStarvesSpawnRoom` (storage - deficit
< 30000) locked the outer chain out - a loop that closes itself and stays closed.

Fixed by creating the map before writing. Live recovery: `Memory.outerPaused` initialised, the
four jammed creeps executed, and at the same moment the bucket crossed 2000 so `MIN_CPU` lifted
(workers/upgraders resume, and the W33N55 edge link had already been built by them).

### Tests

- edge-link +1 behavioural case reproducing the production error: with `Memory.outerPaused`
  deleted and four stuck creeps, `exec` must not throw, must execute the jammed creeps and must
  really write the pause. Verified against the un-fixed module - it fails with the exact live
  message `Cannot set properties of undefined (setting 'W34N55')`.
- core-profile +1 structural assertion that the write is preceded by the map's creation.

## v0.78.66 — The home-mining throttle leaked through a transient condition (and queued 3000 ticks of spawns)

v0.78.64's throttle used `HiveNeedToFill(room)` as one of its conditions. That condition is
**transient** - it goes true whenever the spawn/extensions are short - so a single flip let
all 20 throttled stations hand a keeper to the spawn **at the same time** (each body is ~150
ticks of spawn time, i.e. a **3000-tick spawn queue**). The live check caught it: keepers went
9 -> 27 while the outer carrier fleet starved down to 9 against a demand of 12-13, because the
spawns were busy building keepers nobody needed.

Neither transient condition is a reason to mine:

- the hive's shortfall is filled by carriers **from the storage**, and the emergency
  `HiveNeedToFill` branches in `trySpawnCarrier` still spawn those carriers;
- construction sites likewise draw from the storage, which by definition holds 200k+.

The throttle is now one hard condition (storage above the threshold) plus:

- **hysteresis** (`room.memory.miningPaused`): once paused, mining resumes only below 75% of
  the threshold, so a room sitting near the line cannot flap - and every flap used to cost a
  fresh 1350-energy keeper;
- **a safety valve**: a room with no carriers at all is never paused (its hive can only be
  rescued by its own mining).

### Tests

edge-link section 15 rewritten: a construction site no longer un-pauses the room, a
carrierless room is never paused, the pause sticks through a dip to 160k and releases at
140k, and the spawn-suppression + resume wiring still holds.

## v0.78.65 — Power creeps run every other tick, and the movement cache is not force-cleared every 301 ticks

Follow-up to v0.78.64 ("reduce the load, get the average under 20"). The bot's own CPU
telemetry (`Memory.cpuTelemetry` / `cpuModuleTelemetry`, readable for free over the REST API)
showed exactly where the remaining CPU goes and why the bucket stays empty:

    recent 100-tick windows   average 18.1-18.9 CPU - already under 20 -
                              but 20-55 of every 100 ticks are OVER the limit
    phases                    unitTasks 11.08 (max 34.72), rooms 5.77 (max 155.68 =
                              the post-deploy bootstrap refresh), init 0.69, registration 0.37

The bucket gains +1 per tick and loses the overage of every over-limit tick, so an 18.6
average with ~20 ticks at ~25 CPU is exactly break-even. Two concrete spike sources:

- **`power:OPF` = 1.04 CPU/tick for 12 power creeps.** `StrategyFactoryPowerCreep.exec()`
  already throttles itself to every 3rd tick, but the creeps' own task handlers ran *every*
  tick - including straight through the `bucket <= 40` emergency path, which deliberately
  skips normal creeps. Their tasks spend nearly all their time waiting on skill cooldowns
  (`PWR_OPERATE_FACTORY` is 800 ticks), so they now execute and register every other tick
  (`POWER_CREEP_TICK_INTERVAL = 2` + `shouldRunPowerCreeps()`), saving ~0.5 CPU/tick. A
  structural test asserts that **every** power creep execution site goes through the guard.
- **`MOVEMENT_CACHE_REFRESH_INTERVAL` 301 -> 1201.** `BetterMove.deletePathInRoom()` deletes
  the room's cost matrix *and every cached path crossing that room*, i.e. every creep in the
  room re-paths on the next tick (10-30 CPU at once), and with 14 rooms one room fired it
  every ~21 ticks. The movement module already expires unused paths after 3000 ticks and
  cleans its cost matrices on a timer, so 301 was 10x more aggressive than the underlying
  policy. 1201 cuts the spike frequency 4x; a move into a newly-blocked tile still fails and
  re-evaluates on the spot.

### Tests

`test/core-profile.test.cjs` +3: the power creep interval constant and guard function exist,
no unguarded `runEach(objects.powerCreeps...)` site remains, and the movement cache interval
is 1201.

## v0.78.64 — Home mining pauses while the energy is already piling up (CPU relief)

User 10-04: reduce the load, get the average CPU back under 20. Before this change:
`averageCpu` 20.7-24.1, bucket 47-207, and on a profiled tick the **creep phase alone**
(`unitTasks`) measured **26 CPU** against a 20 CPU limit, so ticks were being truncated.
`MIN_CPU` was therefore on (workers/upgraders frozen), which is why the W33N55 edge-link
site had sat at 0/5000 for 20k ticks and construction/upgrading were dead.

Where the CPU actually went (runtime instrumentation earlier this session): keeper
0.137 CPU/call x31, outer carriers ~0.28 x17, home carriers ~0.1 x36, defenders 0.17 x3.
Two whole fleets were doing nothing:

    home carriers  36 spawns, **23 of them with no task at all**, every room `hive0`
    home keepers   26 (2/room), while the empire held 8.8M energy in storage
                   (288k-1501k per room) and every room was `hive0`

### Changed

- **`HOME_MINING_PAUSE_ENERGY` (200000) + `StationSources.homeMiningPaused(room)`**: a *home*
  room's own sources stop being refilled while (a) storage holds more than the threshold,
  (b) the hive does not need filling, and (c) the room has no construction site. Existing
  keepers retire naturally (each one is 0.137 CPU/tick); mining resumes automatically on the
  next pass once the storage drops, the hive is short, or a site appears. Outer keepers are
  never touched - they are the income. `Memory.marketSettings.homeMiningPauseEnergy = 0`
  disables the throttle, any positive value retunes the threshold.
- **RCL8 `carrierTarget` 4-5 -> 2** (+1 when the room has fewer than 4 links, +2 while the
  hive needs filling, so the emergency top-up branches still work). The fleet declines by
  attrition; nothing is recycled or killed.
- `Memory.marketSettings.outerCarrierMax = 13` set live (measured aggregate demand 408
  CARRY parts = 12-13 haulers): the outer fleet declines 17 -> 13 by attrition.

### Expected relief

-24 home keepers (~3.3 CPU) -10 home carriers (~1.2) -4 outer carriers (~1.1) = **~5.6 CPU**,
so the average should land around 15-17 even after `MIN_CPU` lifts and workers/upgraders
resume - which is what unblocks the edge link.

### Tests

`test/edge-link.test.cjs` +8: the throttle triggers only with storage above the threshold, a
full hive and no sites; it stays off below the threshold, with a site, or when the hive needs
filling; the Memory knob disables it and can retune the threshold; no storage means no pause;
and end-to-end `trySpawnOuterHarKeeper` spawns nothing for a home room while throttled, then
resumes on the next pass once the storage drops.

## v0.78.63 — A stored post is stable, but an *empty* lair group still gets covered

v0.78.62 made the post sticky and was deployed; the live room immediately showed the hole in
it. W34N55 had two defenders left, both recorded on group 0, and group 1's defender had just
died - under the old "move to the emptiest" rule one of them would have walked over at once,
but with posts now sticky **group 1 (two lairs) stayed uncovered**.

The two goals are not in conflict, they just need different thresholds:

- **stable**: nobody chases the "least loaded" group any more, so a 2/1 split never trades
  places (that was the churn v0.78.62 removed);
- **covered**: a defender may leave its post only when (a) its own group still has someone
  else in it (`cnt[g] > 0`, so leaving cannot empty it) **and** (b) some other group has
  **zero** defenders. Then it fills that empty group and the new post is written back.

Deliberately narrow: it fills *empty* groups, never "less crowded" ones.

### Tests

`test/edge-link.test.cjs` +3 cases: a 2/1 split with both groups manned leaves everyone where
they are; with both defenders recorded on group 0 and group 1 empty, exactly one moves (and
its `defenseLairIds` is rewritten), while the second stays because its group would otherwise
be empty.

## v0.78.62 — A defender is now born with its post written down, and the successor inherits it

User 10-04: "接替的爬没有储存目标信息，分工不够明确" - the replacement creep stores no target,
so the division of labour is not clear. That was literal: `trySpawnOuterDefenser` gave every
defender the memory `{role, roomName, tasks}` and nothing about **which lairs it owns**.

### What was actually wrong (all three)

1. **The successor did not take over the post.** `outerDefensePosts` derived
   `creep.memory.defenseGroup` at runtime with "count defenders per group, move to the
   emptiest". A replacement cut loose from the creep it replaced could join the *other*
   group - so when the old defender died, the group it had been covering could be empty
   while the successor stood on the wrong lairs.
2. **Posts could swap.** Because the rule re-evaluated every tick, a defender whose group
   became the more crowded one simply moved over. Two defenders can trade posts that way.
3. **The record of who guards what was wrong.** Every defender's task pointed at the room's
   **first** station (`_.values(...).find(e => e && e.id)`), so in a room with three
   defenders over two groups, `registerStationSourcesDefenseOutRoom` filed all of them under
   the same station in `stationSources[*].defenseCreeps`.

### Fixed

- **`defenseGroupKey(lairs)`** - the post is identified by its **lair ids** (sorted, joined
  with `|`), not by the group index: when lairs are destroyed/rebuilt the grouping is
  recomputed and indices change meaning, ids do not.
- **`outerDefenseAssignmentForSpawn(harRoom, front, replacingFront)`** - decides the post
  *before* the creep exists: a replacement **inherits** the post of the creep it replaces
  (by key, falling back to the group index for pre-deploy creeps), a top-up takes the
  least-populated group. Empty when there is no vision or no lairs, in which case runtime
  assignment fills it in as before.
- **`defenseGroupStation(room, groupLairs)`** + `generatorOuterHarDefenseTask(data, ops)` -
  the task now carries `defenseGroup` / `defenseLairIds`, and its target station is the one
  **nearest that group of lairs** rather than the room's first station. So the task is the
  creep's actual orders: "guard these two lairs, and you belong to this mine's record".
- The assignment is written to `creep.memory` on the spawn tick (a just-spawned creep is
  already in `Game.creeps`), and `outerDefensePosts` now **trusts the stored post**: a creep
  whose `defenseLairIds` still exists keeps that group and never chases the emptiest one.
  Only creeps with no stored post at all (pre-deploy memory) get a single balancing pass,
  and a post whose lairs are gone falls back to the group index and rewrites the key.

Result: when the old defender expires, its successor is already standing on the same pair
of lairs, the other group stays covered, and posts stop trading places.

### Tests

`test/edge-link.test.cjs` +9 cases: the post key is order-independent; the station is the
one nearest the group; a replacement inherits the post by key (and by group index for old
memory); a top-up takes the emptiest group; no vision / no lairs leaves it empty; an
assigned creep does **not** move to an emptier group; an unassigned creep is balanced once
and has the post written down; a stale key falls back and is rewritten; and end-to-end
`trySpawnOuterDefenser` fills the task target with the group's own station (`sEast`, while
`data` was `sWest`), carries the post in the task, and writes it into the new creep's memory
while still setting `hasSendSpawn` on the old one.

## v0.78.61 — The hauler cap is a runaway guard at 3 per mine, not the demand itself

v0.78.60 sized the cap as `mines * 2` (= 12 for W33N55) from an estimate. Live numbers say
the estimate was low, so the cap was truncating the fleet and leaving one station at 44%.

Measured demand, per station (`effPathTime * 2 * energyPerTick / 50`, replicated in the
console), all six stations at once:

    W34N55  3,17  path  85  len  76  ept 20.0  need 68 CARRY   have 66  (2 haulers)
    W34N55 32,32  path  52  len  45  ept 20.0  need 42 CARRY   have 64  (2)
    W34N55 10,33  path  74  len  68  ept 20.0  need 60 CARRY   have 66  (2)
    W35N55 41,10  path 106  len  88  ept 20.0  need 85 CARRY   have 98  (3)
    W35N55  4,15  path 149  len 125  ept 13.5  need 81 CARRY   have 64  (2)
    W35N55 37,41  path 124  len 104  ept 14.3  need 72 CARRY   have 32  (1)  <- short

Total 408 CARRY parts = ~12-13 haulers of real need, but the formula rounds *up* to a whole
carrier whenever any residual remains, so its steady state is 16 (each station keeps one
extra for a residual of a few parts). A cap of 12 was therefore below the formula and the
fleet sat exactly on it with (37,41) starved - and (37,41) is the station whose pile kept
growing.

### Fixed

- Default cap is now `max(4, mines * 3)` = 18 for six mines. It no longer binds the
  formula's ~16, it only stops the congestion feedback (whose demand side is already
  clamped by the path-length x1.2 factor). `Memory.marketSettings.outerCarrierMax` still
  overrides.

### Measured cost (runtime instrumentation, 47-tick window, 13-14 haulers)

    keeper (harvestEnergyKeeper x32)      3.28 CPU/tick   24.0 calls/tick
    roadBuilder (outer, WORK)             1.97 CPU/tick    7.6 calls/tick
    outerCarry (outer, plain)             1.69 CPU/tick    5.9 calls/tick
    defense                               0.50 CPU/tick    3.0 calls/tick
    outerRoadComplete                     0.05 CPU/tick    7.6 calls/tick
    nearestOuterRoadSite                  0.15 CPU/tick    4.8 calls/tick
    outerCarryNearbyDrop (v0.78.58)       0.01 CPU/tick    1.5 calls/tick

So the whole outer hauler chain is ~3.9 CPU/tick, of which the v0.78.58 drop pickup is
noise (0.013) - the fleet size is what costs. Settled `Memory.codeHealth.averageCpu` with
12 haulers was 17.9, so the formula's ~16 should land near 19. If the bucket ever drains,
`Memory.marketSettings.outerCarrierMax` is the one-line throttle.

### Tests

The fleet-cap cases now expect 18 for six mines (floor 4 unchanged, the Memory knob still
overrides, and the functional backfill case is unaffected).

## v0.78.60 — The outer hauler cap is sized from the number of mines, not a fixed 8

While verifying v0.78.58 the W35N55 piles kept growing even though the pickup fix was live.
The reason was upstream of the pickup code: **two of its three stations had no hauler at
all**.

    W34N55 3,17  pathTime  85  live 3   dead 0
    W34N55 32,32 pathTime  45  live 2   dead 0
    W34N55 10,33 pathTime  78  live 1   dead 0
    W35N55 41,10 pathTime 104  live 1   dead 0     <- replacement still spawning
    W35N55 4,15  pathTime 149  live 0   dead 1     <- container full, ground 6261
    W35N55 37,41 pathTime 124  live 0   dead 1     <- container full, ground 4758

`trySpawnOuterHarCarrier` returned early when `roomCarriers.length >= carrierMax`, with the
default `carrierMax` a hard-coded 8 (the comment sizes it as "3 mines x 2"). The count is
**per spawn room**, and W33N55 is the home of six mines (three in W34N55, three in
W35N55) - the demand formula asks for ~9.5 carriers (2.34/1.63/1.96 for W35N55 alone,
because its round trips are 250-300 ticks). At a fleet of 7-8 the two W35N55 stations that
lost their haulers could never be backfilled: first-come-first-served, and the first six
never die at the same time. That is why those two containers stayed full and their ground
piles reached 6000+.

### Fixed

- **`outerCarrierFleetCap(spawnRoom)`**: `Memory.marketSettings.outerCarrierMax` still wins
  when set; otherwise the cap is `max(4, mines * 2)`, where a "mine" is a station whose
  cached route lists this room (same prefilter as `outerRouteUnion`, counted once per tick
  on the room object). Six mines -> 12. The demand formula remains the real bound; this is
  only the safety net that stops the congestion feedback loop the old constant existed for.
- The spawn gate now uses it, so a station with zero live haulers can be refilled while the
  fleet is still under the sized cap.

### Tests

`test/edge-link.test.cjs` +5 cases: no routes -> floor of 4; six mines -> 12; a route whose
home is another room does not count; the Memory knob still overrides the formula; and a
functional case where the fleet is at 8 (the old cap, so the old code returned early) with a
station whose `carryCreeps` are all dead must spawn a replacement.

## v0.78.59 — The T3 invader-squad defender is recycled once the squad is dead

The squad body (`{TOUGH:2, RANGED_ATTACK:22, HEAL:6, MOVE:20}`) costs 7010 energy plus
~900 units of T3 compounds, and it is only ever spawned because >= 2 Invader creeps were
seen. Once they are dead the creep has nothing left to do: it patrolled the lairs until it
expired at 1500 ticks, taking the compounds with it (the pair from v0.78.58's report,
`shard3_83402855_1` / `shard3_83402885_2`, both died of old age). User 10-04: bring it home
and either unboost it or recycle it next to the spawn.

### Fixed

- **`squadDefenderShouldRecycle(creep, task)`** is consulted as the first line of
  `Creep.prototype.outerDefense`. It fires when the creep has boosted parts, is **inside its
  target room**, and has seen no `Invader` creep for `OUTER_DEFENSE_RECYCLE_QUIET` (150)
  ticks. `creep.memory.invaderLastSeen` is refreshed on every sighting and seeded on
  arrival, so a room cleared by the *other* defender also starts the clock, and a room with
  a spawning invaderCore never triggers (the counter keeps being refreshed). While the
  creep is still marching there is no verdict at all - no mid-route U-turns.
- The trigger swaps the task stack to `recycleCreep` (the existing handler walks back to
  the main room, and, if `ticksToLive < 700`, unboosts at a lab first). No new movement or
  recycle code.

### Why recycle beats unboost here

The engine refunds on a **lifetime-scaled** basis (`_die(creep, 1.0)`,
`dropRate = ticksToLive / 1500`, `src/processor/intents/creeps/_die.js`): each boosted part
returns `LAB_BOOST_MINERAL (30) * ttl/1500` compounds **plus** the body part energy. A
defender that just won a fight has ttl ~1300-1400, i.e. 26-28 compounds per part, and
recycling also returns the 7010-energy body.

`StructureLab.unboostCreep` returns a flat `LAB_UNBOOST_MINERAL = 15` per part (verified
in game) and drops it on the ground for a hauler to collect, and it puts that lab on
cooldown for `sum(parts * REACTION_TIME * 15/5)` ticks - ~4000-6000 ticks for 30 parts of
T3 (REACTION_TIME 60-150). So for a young creep, recycling recovers about twice the
compounds, recovers the body, and leaves the labs alone. The unboost path still exists for
old creeps (ttl < 700, where 15 > 30 * ttl/1500), which is exactly what
`Creep.prototype.recycleCreep` already does.

### Tests

`test/edge-link.test.cjs` +8 cases: an unboosted defender never recycles, invaders present
block it and refresh the timer, the 150-tick quiet window is respected, arrival with no
record starts the clock, a long-quiet T3 defender returns true, marching (not in the target
room) is never judged, and the `outerDefense` wiring replaces the stack with `recycleCreep`
and executes it immediately - while the stack is left alone when the condition is not met.

## v0.78.58 — Outer haulers collect the container-tile pile, fill up, and the road never goes bare

Four live reports from W33N55 / W34N55 / W35N55, plus the T3 spend on an invader squad.

### 1. The energy that falls on the container tile was invisible

`harvestEnergyOuterKeeper` parks a keeper **on** the container and harvests the source next
to it. The engine's `harvest` puts the yield into the creep's store and drops the excess
(`engine/src/processor/intents/creeps/harvest.js`) - and when the creep is standing on a
container that container takes it first, so the overflow only hits the ground once the
container is **full**. Live, right now:

```
W35N55 (36,40)  container 2000/2000  ground 6261
W35N55 ( 5,16)  container 1130/2000  ground 4758
W35N55 (42,11)  container 2000/2000  ground  719
W34N55 (42,15)  ground 1605   (mineral container still a site)
```

The carrier could not see any of it: the pickup branch used `this.pos.lookFor(LOOK_ENERGY)`,
i.e. **its own tile only**, and the keeper permanently occupies the container tile, so the
carrier is always one tile away. The drop pile grew while the lane's throughput was already
short.

- `outerCarryNearbyDrop(creep)` looks in **range 1** (the engine's `pickup` accepts
  `|dx| <= 1 && |dy| <= 1` - verified in `engine/.../creeps/pickup.js`), picks the biggest
  stack, and runs every tick while the carrier has free capacity. Same order as Overmind's
  hauler (`src/overlords/situational/hauler.ts`: "Pick up drops first", then withdraw).
- The route sweep now also runs every tick (was `ticksToLive % 4`) and its threshold went
  from 50 to 500 (`OUTER_CARRY_DROP_PICK`): a big pile is worth a detour, a small one is
  not. Sub-500 piles next to the container are still taken unconditionally.

### 2. "1700 capacity, only 1300 delivered"

Departure only required **half** a load, and a single `withdraw` can only take what the
container holds at that instant - so "the container had 1300" became "this trip carries
1300". The fixed cost of a trip (150+ ticks of travel plus the home-room unload) is
identical either way; the missing 400 is pure loss, and the mine's 13.3-20 energy/tick
keeps arriving while the carrier waits, so waiting is always the better trade.

- The carrier now stays until its store is **full**. Two bounded escapes keep it from ever
  wedging: with the mine still producing (container has energy, or a keeper is alive) the
  wait caps at `OUTER_CARRY_FILL_WAIT` (150 - more than the ~85-128 ticks needed to fill
  1700 from empty); with the mine genuinely dry (no keeper, empty container) it caps at the
  existing `OUTER_CARRY_DRY_WAIT` (60).

### 3. Towers did not heal creeps that came home injured from the outer mines

v0.78.38 gated the injured-creep scan on "this room has seen a hostile within 400 ticks".
That premise is wrong: **every outer fight happens in the outer room**, so the home room's
`lastHostileTimeMap` is never armed and a keeper / defender / hauler limping home was never
healed (the commit's "a creep that limps home after remote combat still gets healed" claim
did not hold).

- `ManagerCreeps.init` already walks every `Game.creeps` each tick; it now also records
  `Game._injuredRoomTick[roomName] = Game.time` when one of our creeps is below full hits
  and we can see its room. One `hits` comparison, and the signal is independent of where
  the damage came from.
- `StationTower.exec` scans when that mark is set for its room, in addition to the existing
  400-tick hostile window. A peaceful room with nobody hurt still does **zero** room-wide
  finds, so the CPU win from v0.78.38 is preserved.

### 4. Two identical T3-boosted defenders for one invader squad

Live: W35N55 ran `shard3_83402855_1` and `shard3_83402885_2` - the same 50-part
`{TOUGH:2, RANGED_ATTACK:22, HEAL:6, MOVE:20}` squad body, 30 boosted parts each
(~900 units of T3 compounds per creep). `getOuterHarDefenseBodyConfig` swaps to that T3
body for an invader **kiting squad** (>= 2 Invader creeps), where one creep already does
880 dps + 288 heal behind XGHO2; the second was only a second copy of the same compound
bill. It was spawned because `outerDefenseQuota` returned the baseline 2.

- `outerDefenseQuota(room)` now returns **1** when >= 2 Invader creeps are visible. It is
  the quota (not the spawn call) that has to carry the rule: the same number feeds
  `StrategyOuterHarvest.outerDefendersFull`, so capping only at the spawn site would leave
  the production gate waiting for a second defender that is never sent.

### 5. Why a route tile can show up with no road at all

Reported as "W34N55 (34,29) has no road". At check time it *does* - a road at 4800/5000
hits, the newest tile on the corridor (its neighbours on the same trunk sit at 2100-2600).
Two independent defects could leave it (or any route tile) bare, and both are fixed.

**5a. Outer-road maintenance was sitting behind the carrier spawn gate.** The route
recompute, `placeOuterRoadSites`, `cleanupOuterRoadSites` and `ensureOuterEdgeLink` all
live inside `trySpawnOuterHarCarrier`'s per-station loop - *after* two early returns
(`outerMineStarvesSpawnRoom` and `roomCarriers.length >= outerCarrierMax`). So the moment
the carrier count reached its cap of 8, **every** piece of outer-road maintenance stopped:

    live: 10 carriers in W33N55           -> maintenance block never reached
    route W34N55 src(32,32) recomputed at 83403755 -> (34,29) becomes a waypoint
    ... but placeOuterRoadSites never ran again, so no site was ever placed there

That is exactly the "no road on a route tile" window - the route had moved onto the tile
and nothing was filling it in. The same stall explains the pile-up of decayed roads (min
hits 1000-2600 across five of six routes) and the half-finished edge-link site: at
tick 83404325 the stale site at W33N55 (2,22) was removed and (5,22) selected (its junk
road destroyed), but the room's carrier count crossed 8 in the same stretch, so the
follow-up `createConstructionSite(5,22)` never ran.

- The maintenance loop now runs **unconditionally** (vision aside), before the starve and
  cap gates; only the *spawn* work is gated. Maintenance is idempotent and cheap (each
  station is throttled to one pass per 100 ticks), so this costs almost nothing and can
  never be blocked by "we have enough haulers".

**5b. `outerRoadComplete` only asked whether a road exists.** After the initial build
nothing repaired the surface: it decayed 1 hit/tick until the tile reached zero, and only
then did the completeness check fail, spawn WORK carriers and place a site. Rebuilding a
tile from zero costs 5000 progress where repairing it back from 50% costs ~250 energy
(`REPAIR_COST = 0.1`).

- `outerRoadComplete` now treats a road below `OUTER_ROAD_KEEP_HITS` (50%, i.e. 2500 hits,
  ~2500 ticks of headroom) as incomplete, so the existing keep-building loop tops it up
  long before it can disappear.

**5c. An orphaned edge-link site was pinned to a route tile.** Live, W33N55 had a link
site at (2,22) while the recorded position was already (5,22) - the `site.remove()` and the
re-selection were split across two ticks by the cap stall above, leaving the old site
behind. `placeOuterRoadSites` skips any tile that already carries a site, so the road at
(2,22) could never be built, `outerRoadComplete` stayed false forever and builders would
have been topped up forever to work on a tile that can never be filled.

- `pruneStaleEdgeLinkSites(room, keepPos)` removes link construction sites that are
  neither in the room's blueprint (`structMap.link`) nor at the recorded edge-link
  position. A non-blueprint link site can only have been created by
  `ensureOuterEdgeLink`, so this cannot touch the planner's work; it no-ops entirely when
  no position is recorded (better to miss one than to delete a good site).

### Tests

`test/edge-link.test.cjs` +8 carrier cases (pile on the container tile is picked at range 1;
a 120 stack is not chased; 1300/1700 with a live mine must not leave; full leaves at once;
dry mine leaves only after the bounded wait; keeper-alive-but-empty keeps waiting a little
longer), a road-health case (5000 and 2500 pass, 2499 fails, no road fails), a
maintenance-decoupling case (with 9 carriers and a starving spawn room, `ensureOuterRoadPath`
/ `placeOuterRoadSites` / `cleanupOuterRoadSites` / `ensureOuterEdgeLink` must all still run
while nothing is spawned) and a prune case (orphan removed, recorded site kept, blueprint
site untouched).
`test/recent-regressions.test.cjs` +3 tower cases: injured with the new room mark heals,
the 400-tick hostile window still heals, and a quiet room with nobody hurt does not scan.
`test/edge-link.test.cjs` also asserts the invader-squad quota is 1 (2 and 5 Invader creeps)
while 1 Invader and keeper rooms keep the old numbers, and that a squad room with one
defender already in service spawns nothing further.

## v0.78.57 — The edge link is re-checked when the outer routes are recomputed

Live symptom: the W33N55 edge link site sat at 0/5000 on **(4,22)** - a tile that, by the
time anybody looked, was **on** an outer route. A link is not walkable, so that site was
going to be a plug in the middle of the outer lane.

### Root cause

The placement was correct when it was chosen (v0.78.53): (4,22) was a junk road, covered all
six routes and was not on any of them. But the route cache is rebuilt **at most every 1000
ticks** (`OUTER_ROAD_PATH_TTL`, `ensureOuterRoadPath`), and a recomputed route may run
anywhere - nothing was re-checking the recorded position afterwards. `sc.edgeLinkPos` was
trusted forever.

The routes did change. Live, after the recompute:

    route W34N55 src(3,17)   (0,18) (1,19) (2,20) (3,21) (4,22) (5,23) ...   <- runs through (4,22)
    route W34N55 src(32,32)  (0,25) (1,24) (2,23) (3,23) (4,23) ...          <- east along y=23
    route W34N55 src(10,33)  (0,24) (1,23) (2,23) (3,23) ...
    route W35N55 src(41,10)  (0,19) (1,20) (2,21) (3,22) ...
    route W35N55 src(4,15)   (0,18) (1,19) (2,20) (3,21) ...
    route W35N55 src(37,41)  (0,18) (1,19) (2,20) (3,21) ...

and the live candidate table is now led by the tile the user asked for:

    (2,22) cover=6 entry=1 ROAD(junk)     <- best: every route passes within range 1, closest to the gate
    (5,22) cover=6 entry=4 ROAD(junk)
    (6,22) cover=6 entry=5 free

So the fix is not "write 2:22 into Memory" - the selection code was right, the *record* had
gone stale, and the same thing would happen again ~1000 ticks later.

### Fixed

- **`outerRouteUnion(spawnRoom)`** (extracted from the selection loop): the union of the
  home-room leg of every route this room is the home of, plus the earliest index per tile.
  Cheaper than before - a raw-string room-list prefilter skips the ~30 stations of the rest
  of the empire before any coordinate is decoded.
- **`edgeLinkPosStale(spawnRoom, sc, x, y)`**: a recorded-but-not-yet-built position is
  re-validated, and only under two conditions - the link is not built yet, and at least one
  relevant route has `roadPathTick` newer than `edgeLinkPosTick`. Without those the verdict
  is `false` and nothing is decoded, so "select once" is preserved (that rule exists so the
  wrapper does not drift to a neighbouring tile once the junk road is gone).
- When it *is* stale: the old site is removed (it was holding a link slot), the record is
  cleared, and the next selection runs on the current routes. The site moves on its own.
- The link-slot check now runs **after** the recorded-position block. A stale site counted
  towards the cap, so on a room at the link limit the check would return early and the site
  could never be cleared.
- `used >= cap` / route decoding are unchanged; the stamp `edgeLinkPosTick` is written at
  selection time.

### Tests

`test/edge-link.test.cjs` +3 cases (plus a tick-stamp assertion on the existing placement
test). The negative control is the interesting pair: the same
fixture with `edgeLinkPosTick = 99990` and `roadPathTick = 99999` must reselect, while
`edgeLinkPosTick = 99999` (route not recomputed since) must keep the site. A third case
checks a route whose room list does not contain the home room is skipped by the prefilter.

## v0.78.56 — Outer carriers pick up again (a partial load used to wedge them)

Live: three carriers parked next to the W34N55 container with 10-20 energy in a 1600-1700
store, and one of them (shard3_83402075_3) shuttling back and forth indefinitely.

### Fixed

- **The pickup branch required an *empty* store.** `if (this.storeEmpty())` meant a carrier
  that already held a little energy - normal, road tombstones get looted - could never top
  up from the container, while the departure rule below required a half load. It sat at the
  container until it died. The gate is now `store.getFreeCapacity(energy) > 0`.
- **Without a keeper the carrier left with whatever it had.** The old comment said "when the
  keeper is away the container rarely fills, so take it and go", which with a dry container
  became a 10-energy shuttle between the mine and storage (the wandering carrier above).
  Both cases now wait for a half load, with one escape hatch: if the container is dry and
  the wait has lasted OUTER_CARRY_DRY_WAIT (60) ticks, the carrier leaves with what it has.

Note the wait counter is only cleared on departure: inside the same tick the engine has not
yet written a withdrawal into `this.store`, so "did I make progress" cannot be observed
there - resetting on "store is non-empty" (the first version of this fix) meant the dry-out
counter never reached its limit and the wedge came straight back.

## v0.78.55 — Outer defence strength is now a Memory knob

`StationSources.outerDefenseQuota()` honours `Memory.marketSettings.outerDefenseBase`
(default 2, clamped 1-4) before the keeper-count scaling. Setting it to 1 runs a single
defender for the whole room, which the measured Patrol budget says is feasible:

    single defender, closed loop over four lairs   168 tick / 300   (44% slack)

That figure already includes the live terrain, the 93 existing road tiles, the
post-fight slowdown (a 1424-damage fight deletes 14 of 17 MOVE parts outright, dropping
the creep to 0.18 tiles/tick until it heals on the march) and healing-while-walking.

What a single defender costs, none of which show up in that tick budget:
1. every source is keeper-occupied for roughly twice as long, and our miners stop
   working while a keeper camps next to them - this is throughput, not safety;
2. it is a single point of failure: the replacement needs 150+ ticks, and keepers farm
   the miners meanwhile;
3. when an invader squad walks in, one defender leaving to fight it leaves all four
   lairs unattended (with two, one can fight while the other holds).

The knob takes effect on the next spawn decision; existing defenders simply retire at
the end of their life, so it can be A/B tested without another deploy.

## v0.78.54 — Defence groups own their own lairs; the patrol budget is measured, not guessed

### Added

- **Group discipline** (user direction): a keeper belonging to another group's lair may
  only be engaged by that group's defender, unless the challenger is at least 20 tiles
  closer (and when the owning group has nobody alive, anyone may take it). Without this
  both defenders drift to whichever half of the room is louder - observed live: an
  invader squad pulled group 0 to (15,5) while its own lair (41,14) was counting down.
- `StationSources.hostileDefenseGroup()` maps a hostile to the group whose lair it is
  standing next to, reusing the cached path-distance pairing.

### Measured (W34N55, live terrain + the 93 existing road tiles, per-tick simulation)

The walk cost uses the engine's fatigue rules: weight 33 (A22+H11, constant - it counts
body length, not surviving parts), recovery 2 x surviving MOVE, so a tile costs
33xterrain/(2xMOVE) ticks: 1.0 on road, 1.94 on plain, 9.7 in swamp.

    single defender, full loop over all four lairs       168 tick / 300  (44% slack)
    two defenders (current quota), 2 lairs each         ~90-125 tick / 300 (60%+ slack)
    lair-to-lair legs at full health: 25 / 32 / 48 / 98 tick

Damage matters: `_recalc-body` hands out hits from the tail backwards, so a fight that
costs 1424 hit points **destroys the first 14 parts outright** - with MOVE leading that
is 14 of 17 MOVE gone, and the creep drops to 0.18 tiles/tick until healed. Healing runs
while walking (heal and move are independent intents), so it recovers about 11 ticks into
each march. That recovery is included in the 168 tick figure; earlier hand estimates that
added a separate "heal timer" (and used lair-to-lair legs only) were pessimistic.

Road option, if a wider margin is ever wanted: paving the 12 plain tiles of the
(41,14)<->(36,29) leg (the path already runs through (43,20)/(42,21)/(41,22)) makes that
leg 16 instead of 25 ticks; paving the 13 plain tiles of the west leg saves ~12. ~25 tiles
total. Note that nobody repairs roads that are neither blueprint nor on an outer route
(they decay), so any such road must be attached to a maintenance path first.

## v0.78.53 — Melee duels are decided by arithmetic, and the retreat actually retreats

Three defects in the melee defender, all found by reading the engine and confirmed by
the tick-by-tick simulator:

### Fixed

- **The "retreat to range 4 and heal" never ran.** The guard was
  `if (!this.pos.inRangeTo(em, 4))`, which is *true even when adjacent* (range 1 <= 4),
  so a hurt defender simply kept standing next to the keeper taking 400/tick against
  132/tick of self-healing (net -268/tick). It is now `getRangeTo(em.pos) < 4`.
  Overmind's own reaper has the same structure but works because it compares
  `range <= 3` against the *intended* approach range.
- **"Hug always" is not always right.** Engines facts that decide the duel:
  keepers never chase (`creeps/keepers/pretick.js` walks to its remembered source), while
  invaders do (`invaders/findAttack.js` paths to the closest enemy), and a keeper deals
  400/tick adjacent (10 ATTACK + 10 RANGED_ATTACK) but only 100/40/10 at ranges 2/3/4.
  The defender now computes the exchange from its own parts - output = 30 x ATTACK,
  sustain = 12 x HEAL, incoming = sum over hostiles within 5 of (30 x their ATTACK +
  10 x their RANGED_ATTACK) - and only hugs when `incoming < output + sustain` (792 for
  the standard body). Two keepers adjacent are 800 > 792, so it steps out instead of
  losing the race; one wounded keeper that is two ticks from dying is finished anyway
  (finisher exception, so two parked defenders cannot stalemate a room).
- The 5-tile radius for counting incoming damage (not 3) is deliberate: with 3 the creep
  steps out, sees nobody in range, steps back in, and oscillates.

### Body order (v0.78.52 follow-up)

Melee and ranged squad bodies both lead with the cheapest part so the win condition
survives: melee `[MOVE, ATTACK, HEAL]` (matches Overmind's `zerglings.sourceKeeper`,
whose `ordered: true` grouping produces `[MOVE x20, ATTACK x20, HEAL x5, MOVE x5]`),
ranged squad `[TOUGH, RANGED_ATTACK, HEAL, MOVE]` because boosted TOUGH reduction is
consumed front-to-back and a kiter cannot lose MOVE before its own damage.

Simulator: `.workbuddy/tmp/edge/keeper_fight_sim.py` (engine rules: 100 HP/part,
front-to-back destruction, 30/ATTACK, 12/HEAL, keeper ranged `[10,10,4,1]`, no boosts).
Numbers: `[A22,H11,M17]` loses a straight brawl (17 ticks, keeper survives on 1850);
`[M17,A22,H11]` wins it in 8 ticks with 3444 left.

## v0.78.52 — Melee defenders stop using their damage as the damage sponge

The body order of the melee outer defender was `[ATTACK x22, HEAL x11, MOVE x17]`.
Damage destroys body parts front to back (`engine/creeps/_recalc-body.js`), so the first
2200 points of incoming damage deleted the entire damage output while the keeper's own
attack parts sit behind 3000 HP of TOUGH + MOVE and keep firing at full rate.

Tick-by-tick simulation with the engine's rules (100 HP/part, 30/ATTACK, keeper ranged
damage `[10,10,4,1]` per distance, 12/HEAL, no boosts on either side):

    [A22,H11,M17]  straight brawl      LOSE  t=17, defender dead, keeper at 1850
    [M17,A22,H11]  straight brawl      WIN   t=8,  keeper dead, defender at 3444
    [A22,H11,M17]  retreat-and-heal    WIN   t=38, but takes ~4x as long

### Changed

- Melee defender body order is now MOVE -> ATTACK -> HEAL (part counts unchanged: the
  user's {A22,H11,M17}). MOVE is the cheapest part (50 energy) and is only needed to
  march and close in - after a successful attack the creep also steps toward its target -
  while ATTACK and HEAL are the win condition. In an 8-tick fight the MOVE parts are only
  damaged, not destroyed (a part with hits > 0 still functions), so nothing is lost.
- Same reorder for the small melee body, the nest-only body, and the enemy-scaled body.
- The ranged squad body keeps `[TOUGH, RANGED_ATTACK, HEAL, MOVE]`: boosted TOUGH damage
  reduction is consumed front-to-back so TOUGH must lead, and a kiter cannot afford to
  lose MOVE before its own damage.

Regression test locks the order (and the negative control - restoring the old order - fails
it). Simulation script: `.workbuddy/tmp/edge/keeper_fight_sim.py`.

## v0.78.51 — Edge link sits on a redundant west-side road, not on clean land

The first placement picked the westernmost *free* tile adjacent to the route every outer
source shares (W33N55 (6,22)). That premise was wrong: the west entrance carries a lot of
**redundant road** left over from earlier route generations, and the route intersection
only starts at x=6, so the search threw away the better tiles closer to the border.

Live candidate table (coverage = how many of the 6 outer routes pass within range 1):

    (4,22) cover=6 entry=3 ROAD(junk)     <- chosen
    (7,22) cover=6 entry=6 free
    (6,22) cover=6 entry=6 free           <- previous pick
    (1,21) cover=4 entry=2 ROAD(junk)
    (2,22) cover=4 entry=3 ROAD(junk)

### Changed

- Candidate tiles now come from the **union** of all route tiles (not the intersection),
  ranked by how many routes pass within range 1, then by how close to the mine entrance
  the tile sits, then by preferring a redundant road over clean terrain.
- A redundant road tile (a road that is neither a route waypoint nor blueprint road) is
  recycled: the road is destroyed to make room and the link site goes up on the next tick
  (`destroy` and `createConstructionSite` in the same tick have no guaranteed intent
  order). Live: W33N55 (4,22) road removed, `link:4,22` site created the following tick.
- The recorded position is now trusted once chosen: when it is empty, the site is created
  there instead of re-running the selection (a recycled road disappears from the ranking,
  so re-selecting would drift to a neighbouring tile).
- The stale (6,22) site was cancelled by hand (it was 62% built but strictly worse and
  would have consumed a link slot: RCL8 allows 6, of which 4 are already in use).

`test/core-profile.test.cjs` used to reject any `road.destroy()` in station_sources to
keep off-route roads decaying naturally; the assertion now allows exactly one — inside the
edge-link placement — and still fails on any bulk road maintenance.

## v0.78.50 — Outer defence reaches the numbers the room actually needs (Overmind audit)

Audited every outer-mining mechanic against Overmind's source (`SourceReaperOverlord`,
`MiningOverlord`, `CombatZerg`, `CombatTargeting`, `Movement`, `CreepSetup`) and kept the
findings that survive the engine's own maths (`screeps/engine`: movement.js, _recalc-body.js,
creeps/tick.js, keepers/pretick.js).

### Fixed

- **Defender counting never saw the defenders that mattered.** `trySpawnOuterDefenser`
  counted `spawnRoom.creeps("outerHarvestDefenser")`, i.e. only the creeps physically
  still at home: a defender standing on post in the outpost was invisible, so the room
  was judged short-staffed every 6 ticks and kept requesting replacements (live: two
  replacements 144 ticks apart, ~5300 energy each) and the TTL lead never applied to the
  defender that actually needed replacing. Counting now goes through
  `StationSources.outerDefenseAssignments()`: a per-tick global scan by
  `headTask().roomName`, so in-service and in-transit both count.

### Changed

- **Defence quota reacts to the room, not just the lair count.** Baseline stays
  `OUTER_DEFENSE_TARGET_CNT` (2, one defender per two lairs for patrol coverage), but a
  room holding more than two source keepers now asks for one defender per keeper (cap 4 =
  lairs). Fight maths: `{A22,H11,M17}` beats a keeper 1v1 (8 ticks, ~2800/5000 HP left)
  but loses 1v2 (800 incoming per tick at range 1). Live W34N55 (4 lairs) had piled up
  three keepers and killed two defenders plus four miners in one wave. The same helper
  feeds the defenders-first gate, so production waits until the quota is actually staffed.
- **Melee defenders keep contact** (`attackAndChase` from Overmind): after a successful
  adjacent attack the creep also steps toward the target, so a target that retreats the
  same tick cannot buy a free round.
- **Target choice prefers what is already bleeding** (Overmind's
  `hitsMax - hits + healPotential` score) but only inside the engagement spread — an
  unbounded chase after a wounded keeper is a regression we have paid for before.

### Verified / kept from Overmind after checking the engine

- Melee defender body order: MOVE last, boosted TOUGH first. Damage destroys parts from
  the front (`_recalc-body.js`) and boosted damage reduction is consumed front-to-back
  (`_applyDamage`), so MOVE-front (what Overmind's `ordered:true` grouping produces for
  `zerglings.sourceKeeper`) trades away the ability to disengage. Overmind's own `armored`
  pattern puts MOVE last, i.e. it is not a consistent guide.
- Fatigue is order-independent: `(non-MOVE, non-CARRY parts + loaded CARRY) x terrain`
  (road 1 / plain 2 / swamp 10), recovery `2 x MOVE` per tick. A hauler body is
  road-full-speed at 2:1 (`2*MOVE >= CARRY`) and plain-full-speed at 1:1.
- Source keepers do not chase: they walk to their remembered source every tick and shoot
  the lowest-hits creep in range, with per-part ranged damage `[10,10,4,1]` at range 1-4.
  That is why "stand at range 4 and self-heal" works and why the sustain-heavy melee body
  is kept over Overmind's faster `{A20,H5,M25}`.
- Not adopted: the `TransportRequestGroup` request pool (a logistics rewrite, no
  measurable win at this scale), `rangedMassAttack` (only reaches range 1), and
  invasion-specific pathing costs (the shared movement optimiser owns our pathing).

## v0.78.49 — Edge link: outer haulers turn around at the home border

The outer roads of both mined rooms (W34N55, W35N55 -> W33N55) converge into one shared
corridor inside the home room, so every hauler walked the whole corridor to storage and
back. A link next to that corridor lets it drop its load at the border.

### Added

- `StationSources.ensureOuterEdgeLink()` picks the free tile adjacent to the route segment
  every outer source shares, closest to the mine entrance; never on a route tile (links
  are not walkable — that would plug the single-lane road), never on an existing
  structure or site, inside the RCL8 link budget. Live pick: W33N55 (6,22). The site is
  built by the home room's ordinary build chain.
- `StationSources.outerCarryDropOff()`: the return trip targets the edge link when it
  exists, storage otherwise (same route, no detour).
- `StationCarry.transformLink` drains the edge link first (it is the chain's only 800-wide
  buffer) into the storage-side hub link, falling back to the upgrade link. Kill switch:
  `Memory.marketSettings.edgeLink === false`.

### Changed

- A link holds 800 while a hauler carries 1250+, so the delivery transfer now dumps what
  fits and then waits (bounded: only zero-progress ticks count, cap 12) for the link to
  forward it; the stack's `fillRes(storage)` layer takes whatever is left. It cannot wedge.
- The `ensureOuterEdgeLink` call is wrapped in `HelperError.catchError` so a bug in this
  optional feature cannot abort the whole outer pass.

## v0.78.48 — Restore the outer production chain

`0d55a80` declared a defenders-first spawn gate but never defined `allDefendersFull`, so
`StrategyOuterHarvest.exec` threw a ReferenceError on its `else` branch every 6 ticks.
`HelperError.catchError` swallowed it, which silently killed everything after that line:
no keepers, no haulers and no mineral chain were dispatched for any outer room (live: 0
outer carriers, 0 keepers in W34N55/W35N55) while defenders — spawned before the throw —
looked healthy.

### Fixed

- `outerDefendersFull()` implements the gate the commit intended (see v0.78.50 for the
  counting and quota details that landed with it).
- `getOuterHarCarrierBuildBodyConfig` emitted `[WORK,WORK] + 25x[CARRY,CARRY,MOVE]` = 77
  parts, past the 50-part limit, so road-building haulers could never spawn
  (`ERR_INVALID_ARGS`) and the roads had no maintainer.
- `getOuterHarCarrierBodyConfig` was still 1:1 `[CARRY,MOVE]x25` (1250 capacity) although
  the same commit advertised 2:1/1700. Both bodies are now `[CARRY,CARRY,MOVE]` groups —
  hauler 34 CARRY + 16 MOVE (1700), builder 2 WORK + 32 CARRY + 16 MOVE (50 parts) — and
  still shrink with the room's available energy.

## v0.78.47 — Ranged defenders must actually walk into range; adopt live 0.78.40

Two independent stalls, both caught on 10-02 after adopting the parallel
session's ranged-defender body:

### Fixed

- **The ranged defender never closed distance.** The engagement code called
  only `this.attack(em)` and moved on `ERR_NOT_IN_RANGE` — but the new kiting
  body has no ATTACK parts, so `attack` returns ERR_NO_BODYPART (-12) forever
  and the move never fires. Both defenders stood at the cross-room door pair
  (0,17)/(49,17) with a locked target, full HP, until ttl ran out (one died
  in place; replacements inherited the same parking spot). The attack method
  now follows the body: ranged bodies use `rangedAttack` at range 3 and close
  to it when out of range; melee bodies attack at range 1. Any non-OK result
  (including the cross-border -7) drives movement. Verified live within
  minutes: the (9,34) keeper died and the squad moved onto the last one.
- **Out-of-room travel targets the room centre** (same fix as the core
  buster): `goTo(task)` aimed at the source tile, which is exactly where the
  hostile keeper stands, so the cross-room cache collided with the in-room
  engage move.

### Adopted from the parallel session (live build 0.78.40)

Ranged core buster plan for lv2+ cores (2 TOUGH + 3 HEAL + 20 RA + 25 MOVE,
needsT3 gate), ranged kiting defender body, road-border tiles excluded from
`outerRoadComplete` (six routes were permanently "missing" 2-4 impossible
tiles), 50-part outer carriers, `Memory.stopOuterMineral` kill switch, and
observer-side `lastHostileSeen` refresh. Local + git synced to it (rebased
over its 6 commits, tests updated to the new plan shapes).

## v0.78.46 — Outer defenders: no T3 compounds, and a lead that waits for the spawn queue

### Changed

- **Outer mining defenders never consume compounds.** When a transient hostile
  crowd (an invader squad visiting while a keeper is up) pushed the computed
  body past 50 parts, the config escalated to T3 (XLHO2/XUH2O/XGHO2): ~1500
  units of compounds, 1.5M+ credits, for a threat the unboosted 50-part body
  already beats (keeper tombstones outnumber ours; the 3-invader squad died to
  two unboosted defenders). The config now scales the body to 50 parts instead;
  an extra 50-part defender costs 7010 energy — three orders of magnitude
  cheaper. Player-scale threats remain the business of the defenseHighWay
  boost system.
- **The replacement lead now includes the measured spawn-queue wait.** The old
  lead (spawn 150 + travel + 10 + overlap 60) assumed a spawn is free the tick
  the request fires; with three busy spawns the replacement queued for
  hundreds of uncounted ticks and the old defender died first. The request
  now stamps its time, a successful replacement writes the measured wait back
  into `spawnRoom.memory.defSpawnQueueWait` (max observed, capped 600, floor
  150), and the lead adds it. Overlap raised 60 → 100. W34N55: lead 310 → 500,
  replacements request at ttl 500 and are on station before the old one dies.

## v0.78.45 — The mineral container clog actually delivers this time

The outer mineral container kept filling with energy (1840 of 2000) until the
mined H tail (160) could not get out either. The earlier "clear crowded
containers" fix withdrew energy into the carrier — but the trip-home condition
counted only `store[H]`, so the energy rode the creep's back forever: withdraw
→ ERR_FULL → stand there. Cleared energy never left the room.

### Fixed

- **Anything on board counts as cargo.** `harvestMineralOuterCarry` now goes
  home whenever `store.getUsedCapacity() > 0` and unloads every carried
  resource at storage (H, the looted energy, anything else). Withdrawn energy
  actually reaches home now.
- **Clog is cleared proactively, not only at 100%.** When the container is
  over half full of energy (loot from dead keepers/invaders; while mining is
  active it competes with H for the same 2000 slots), the carrier hauls a load
  home instead of waiting for the next H batch. H keeps priority: full batch,
  or tail-clearing once the mineral runs dry.
- **The keeper stops looting into a full container** (`getFreeCapacity()`
  guard) — grabbing energy it cannot place is what wedged its 200-capacity
  store in the first place.

### Verified live

W34N55 (43,15): H tail 160 → 0 and one full 1150-energy haul reached home
within a minute of deployment; the chain then idled by design with the mineral
deposit exhausted (keeper/carrier respawn gates require `mineralAmount > 0`).

## v0.78.44 — Invader cores are invulnerable until deployed; bust them on schedule

The new [A15,M15] buster reached the core, stood adjacent, and dealt zero
damage for 20+ minutes. Instrumented, the engine's answer was definitive:
`attack` returns **ERR_INVALID_TARGET (-7) every tick** against an invader core
with `ticksToDeploy > 0`, same room, range 1, ATTACK parts alive. The old
two-crawler squad's hours of pounding only ever chipped the 100k rampart — the
core itself was untouchable the whole time. It becomes attackable (and starts
spawning invaders at lv2, every 6 ticks) when `ticksToDeploy` reaches 0.

### Changed

- **The buster squad deploys on the deploy countdown, not before.**
  `spawnCoreBuster` gates on `ticksToDeploy > CORE_BUSTER_DEPLOY_LEAD (600)`,
  which covers spawn (90 ticks) + cross-room travel (~300) + margin: the creep
  arrives right as the core becomes vulnerable. Once the core has taken any
  damage the gate no longer blocks replacements. Until then the parked buster
  is recycled instead of idling to ttl death (its 1950 energy comes home).
- **Cross-room oscillation at the border was fixed for real.** The buster
  ping-ponged W33N55(0,24)↔W34N55(49,24) every ~15 ticks for 40 minutes:
  its travel (`goTo`) and attack (`moveTo(core, {range:1})`) phases shared one
  movement-cache target, the cross-room path got reused after the border
  crossing with its index desynced, the creep stalled, and passers-by swapped
  it back and forth like an obstacle. Travel now targets the task room's
  centre (`range: 20`) — a different cache target — and the attack phase
  repaths from scratch inside the room. Locked by test.
- `attack` returns **-7, not -9, across a room border**; the handler now moves
  on any non-OK attack result.

### Test

- `test/outer-defense.test.cjs` grows real Screeps error constants (inline
  with the engine: NOT_IN_RANGE=-9, NO_BODYPART=-12, INVALID_TARGET=-7), a
  travel/attack cache-separation case, and invulnerable-core cases: -7 with
  `ticksToDeploy > 0` releases the buster; after deploy it keeps fighting.

## v0.78.43 — Outer defense: engagement rules, and a core buster that can actually finish

W34N55 kept bleeding miners around the edges of the system: defenders stood next
to invader squads without engaging, marched off to grind on the 100k-hit
invaderCore they can never kill, and the two-part [ATTACK,ATTACK,MOVE] core
buster squad crawled at 0.2 tiles/tick with no hope of out-damaging anything.

### Changed

- **Defenders never leave their posts to chew on the invaderCore any more.**
  With no live hostiles around, the old target selection fell back to the core —
  100k hits of invincible target — and both defenders walked 40+ tiles to stand
  under it for the night (one measured at the east edge `(49,18)`, its lair
  uncovered) while keepers slaughtered the miners. Core duty now belongs to the
  coreBuster squad alone; a defender's `targetId` can only ever be a live creep,
  and stale structure ids in old memory are dropped on the next tick.
- **Engagement follows threats, not just lair proximity.** Hostiles within
  `OUTER_DEFENSE_HELP_RADIUS` (8) of any of our creeps — invader squads camp
  right on the haul routes — now count as threats, and of the defenders in the
  room only the **closest one to the target** breaks off to fight; the others
  hold their lair groups. Guard-radius threats work the same way, which also
  removes the old "both defenders converge on one keeper" behavior.
- **The core buster is one big creep, not two crawlers** (user spec:
  ATTACK = MOVE = 15). 450 DPS kills the 100k-hit core in ~222 ticks of contact
  and ~400 ticks door to door, well inside one creep's lifetime — the old pair
  summed to 120 DPS and 0.2 tiles/tick on plains. A level-2+ core adds 5 HEAL
  (invaders spawn from lv2, `INVADER_CORE_CREEP_SPAWN_TIME`), and the handler
  now self-heals alongside attacking (independent intents, same tick). The
  rampart-over-core barrier rule is unchanged and regression-locked.
- **Rooms we lost vision of remember recent hostiles.** An invader squad in
  W35N55 killed every creep we had there; with no vision, `roomNeedsDefense`
  fell back to the flag name (no `invader` in it), so no defender was ever sent
  while keeper/carrier spawns kept marching into the grinder. Seeing hostiles
  now stamps `lastHostileSeen` in room memory; for `OUTER_HOSTILE_MEMORY_TICKS`
  (3000) after losing vision the room still counts as threatened — defenders
  spawn, and miner/mineral/carrier dispatch pauses until one arrives and
  restores vision. No room-specific logic anywhere.

### Test

- New `test/outer-defense.test.cjs` (VM, real module sources): coreBuster plan
  shape, rampart-before-core and self-heal, recycle on dead core; defenders
  drop structure targets, re-acquire live ones per tick, and the
  closest-defender-engages / others-hold rule; `lastHostileSeen` stamp and
  expiry. 5/5 test files green, task audit clean, live sha256 MATCH.

## v0.78.42 — Remote minerals: one container, a crew that can build it, and a way home

Remote mineral harvesting was dead end to end: **zero `harvestMineralOuterKeeper`
existed account-wide**, and W34N55's 35000 H had never been touched. Four
separate defects, each independently sufficient to stop it.

### Fixed

- **A container site was dropped on every non-wall tile around the mineral.**
  `trySpawnOuterMineralKeeper` looped over all 9 neighbours and called
  `createConstructionSite` on each one that was not a wall, with no `break`.
  W34N55 measured: 5 of the 9 tiles are wall, the centre is the mineral itself,
  so it landed **three** sites — `(42,15)`, `(43,15)`, `(43,16)` — 15000 of build
  work that nothing could finish, two of them permanently burning construction
  site quota. `ensureOuterMineralContainerSite` now picks **one** tile (skip the
  mineral tile, skip walls, prefer the tile with the most open neighbours) and
  additionally collapses any legacy duplicates on sight.
- **The "worker" sent to build it never left the home room.** When a site
  already existed the code spawned a `worker` **with an empty task list**, in the
  spawn room. A worker with no tasks just builds whatever is next to it at home;
  it never walks to the remote room. Every mineral container therefore sat at
  `0/5000` forever, and since the harvester's own spawn condition was
  `container` existing, the harvester was never spawned either. Replaced with a
  dedicated `outerMineralContainerBuilder` role.
- **`harvestMineralOuterKeeper` read the wrong Memory path and would have thrown
  every tick.** It did
  `Memory.rooms[room][StationSources.stationName][mineralId]` — but a mineral
  record lives under `StationMineral.stationName` as one flat object per room,
  not keyed by id. That lookup returns `undefined`, so the next line
  `station["container"]` is a guaranteed `TypeError`. Latent only because no
  mineral keeper ever spawned; it would have detonated the moment this chain
  started working. Now reads `stationMineral` and null-checks it.
- **`generatorOuterMineTask` filed the mineral under `stationSources`.** Its
  `regFun` was `registerStationSources`, which writes
  `stationSources[mineralId]`. `trySpawnOuterHarKeeper` iterates
  `stationSources` looking for anything with an `id`, so it would have treated
  the mineral as a mining spot and dispatched an energy keeper to harvest it.
  `regFun` is now empty; remote mineral replenishment is decided by role + task
  room instead.

### Added

- **`outerMineralContainerBuilder`** — `{WORK:16, CARRY:17, MOVE:17}`, 50 parts.
  The container is 5000 progress at 1 energy per progress, and a creep carries
  at most 850, so a single trip cannot finish it. The task
  (`buildOuterMineralContainer`) is a self-repeating loop rather than a fixed
  stack: when it runs dry it pushes one `carryRes` against the home storage,
  which pops itself on withdrawal and hands control back. Verified in game —
  it spawned, withdrew a full 850 energy, and set off for W34N55. Six trips
  finish the container; it then recycles itself instead of idling.
- **`harvestMineralOuterCarry`** — the transport link that did not exist at all.
  Nothing in the codebase carried a remote mineral home: the harvester is a
  static `{MOVE:15, WORK:30, CARRY:4}` that only fills the container, and
  `trySpawnOuterHarCarrier` walks `stationSources` and never sees
  `stationMineral`. Without this the container just fills up and the whole
  chain is pointless. A `{CARRY:25, MOVE:25}` shuttle moves 1250 per ~160 tick
  round trip (≈7.8 H/tick), about 6× faster than letting the harvester do it
  itself (200 per trip). It only spawns once a harvester is already on site, so
  it never idles in an empty room.

### Notes

- Verified after deploy: the three mineral sites collapsed to one at `(43,15)`,
  `containerSite` recorded in `Memory.rooms.W34N55.stationMineral`, the builder
  spawned with the intended body and left carrying 850 energy.
- Source `(32,32)`'s container completed during this window. That matters beyond
  minerals: `trySpawnOuterHarCarrier` is gated on `data["container"]`, and road
  sites are only laid by the road-builder carrier, so a new remote room has no
  roads at all until its first container finishes.

## v0.78.41 — Remote defence: patrol the lairs, scope the mineral record, size the keepers

### Fixed

- **Outer defenders camped on a single lair and missed the others.**
  `outerDefense` used to stand at the lair with the smallest `ticksToSpawn` and wait
  there. When a keeper came out of any of the other three lairs the defender was not
  present and the miners took hits. It now patrols the lairs in a fixed order (sorted
  by position so the route does not jitter), dwelling at each for
  `OUTER_DEFENSE_PATROL_DWELL` (90 ticks, `Memory.marketSettings.outerDefensePatrolDwell`)
  while healing itself, so all four spawn points are covered within one lap. Also:
  picking an injured ally to heal uses `findClosestByRange` instead of `findClosestByPath`
  (no pathfinding needed to choose a nearby ally), and self-healing is unconditional, so
  the defender tops up while dwelling rather than only while out of melee range.
- **`StationMineral` records now only cover rooms we actually mine.**
  The previous change kept a mineral record whenever an extractor existed, which meant an
  enemy room's extractor (seen through the observer) left a `stationMineral` entry we can
  never mine but still pay to serialise. A non-owned room now only keeps the record when
  it carries a `har` flag. Owned rooms are unchanged: extractor present → record written,
  no extractor → cleared, so `trySpawnHarKeeper` still never dispatches a mineral keeper
  for a room that cannot mine.
- **Outer keepers were too small to drain a Source Keeper source.**
  A source in a Source Keeper room holds 4000 energy and resets every 300 ticks, i.e. a
  reset rate of ~13.33 energy/tick. `outerMaxPartCnt` was 3, producing
  `{MOVE:3, WORK:6, CARRY:1}` — 6 WORK parts = 12 energy/tick, **below the reset rate**, so
  the source never drained and the keeper permanently chased regeneration. Three sources
  together only produced ~36 energy/tick while costing three keepers plus their defenders.
  Raised to 5 → `{MOVE:5, WORK:10, CARRY:2}` = 20 energy/tick, comfortably above the reset
  rate: a source drains in ~200 ticks, leaving ~100 ticks of slack. Overridable via
  `Memory.marketSettings.outerMaxPartCnt`.

### Notes

- The three outer keepers alive at deploy time keep the old body until they expire, then
  respawn at the new size. Home-room keepers are untouched (`innerMaxPartCnt`), and
  `getMineralHarvesterBodyConfig` is unchanged.

## v0.78.40 — Remote mining: harvest only high-priced minerals (H / X / L)

### Added

- **`shouldHarvestRemoteMineral` gate for remote mineral mining.** Mineral prices
  differ by more than an order of magnitude, and cheap ones (K≈15, Z≈12, U≈9) are
  not worth the spawn quota, carrier trips, and — in the sector's centre nine rooms —
  the extra defenders needed to work under Source Keepers. Only minerals at or
  above `Memory.marketSettings.minRemoteMineralPrice` (default 120) are mined,
  which selects X≈266 / H≈205 / L≈160 and skips O≈38 / K≈15 / Z≈12 / U≈8.6.
- The price is taken from the **live market floor** (lowest sell order, via the
  existing 100-tick order cache), not from `StrategyMarketPrice.getResTypeHistory`.
  That cache was badly wrong for H: it recorded 1.1 while H actually trades around
  205, which would have made the bot skip one of the most valuable minerals. The
  history value is only a fallback when a mineral has no sell orders at all.
- `StationSources.trySpawnOuterMineralKeeper` is now actually called
  (`strategy_outerHarvest` had it commented out), behind the gate above.

### Notes

- W34N55 (4 keeper lairs, Source Keepers resident, H mineral) is being brought up
  first via `har_W33N55_invader_W34N55`. The centre room W35N55 (no lairs, K
  mineral — too cheap to mine) is deferred until W34N55 is stable.

## v0.78.39 — Fix remote-mining defenders healing and stop selling low-tier commodities

### Fixed

- **Remote defenders stopped healing themselves while in melee range.**
  `outerDefense` had `heal(this)` inside the `attack(...) == ERR_NOT_IN_RANGE`
  branch. `Creep.attack()` only returns OK at range 1, so the moment the defender
  closed into melee it stopped entering that branch and **stopped healing at
  all** — while eating a Source Keeper's melee + ranged output (about 400/tick
  for the tough17/attack10/ranged_attack10/move13 keepers in the sector's centre
  nine rooms). Combined with the undersized fixed body below, defenders died on
  arrival and were replaced forever. `heal(this)` is now unconditional, and
  `rangedAttack` is only called within range 3.
- **Defender bodies no longer ignore the actual garrison.**
  `getOuterHarDefenseBodyConfig` returns body + boost requirement sized from the
  room's live hostile creeps (damage at range 2, their heal, and the toughest
  unit that heal can sustain). Falls back to the previous fixed bodies when
  there is no vision or no live hostiles, so the unobserved path is unchanged.
  When the unboosted body would not fit in 50 parts it asks for boost (heal
  first, then attack) — matching the approach already used by
  `getDefenseHighWayData`.
- **Defender rotation could spawn an extra creep every 6 ticks.**
  The guard read `if (defenser && ttl>170 && !hasSendSpawn && length>1) return;`
  — once `hasSendSpawn` was set, `!hasSendSpawn` was permanently false, so the
  condition never held and a defender was queued on every pass. Rewritten with
  an explicit reason: spawn when none exists, when the oldest is within
  `OUTER_DEFENSE_REPLACE_TTL` (250 ticks, enough for spawn + boost hauling +
  march) **and** no replacement has been requested yet, or when the standing
  count is below `OUTER_DEFENSE_TARGET_CNT` (2 for keeper/invader rooms). Plain
  remote rooms still only spawn on a confirmed hostile / lair / core.
- **Low-tier commodities are no longer sold.**
  Two separate problems, both fixed:
  - `autoSellDeposit` sold silicon / metal / biomass / mist — the level 0 base
    deposits that every higher commodity is synthesised from. Its reserve was
    only 3000, so any surplus was listed for sale; Biomass from the E41S23
    deposit room (E40S22) was sold this way. The reserve is now 100000
    (`Memory.marketSettings.baseDepositKeep`, -1 disables selling entirely):
    normal production is consumed by the factory, and it only acts as a
    blow-off valve when output hugely exceeds what the factory can take.
  - `getBestCommoditiesToSell` accepted `item.level > 0`, so level 1 and 2
    goods (for example tissue, level 2) entered the sell price table and were
    sold by the instant-deal sell path even though they are worth more when
    synthesised further up. Now gated at level >= 3
    (`Memory.marketSettings.minSellCommodityLevel`).

### Notes

- Verified in game that no Biomass sell order remains (the earlier one had already
  been filled and cleared by the zero-remaining cleanup), and the remaining orders
  are the intended high-tier / energy ones.

## v0.78.38 — Stop the tower injured-creep scan in rooms with no hostile contact

### Fixed

- **`StationTower.exec` was the largest per-room cost after the economy pass**
  (0.706 CPU/tick measured with runtime instrumentation) in a colony where every
  owned room is peaceful. On each scan tick (every 10 ticks per room) it ran two
  filtered full-room finds:
  `room.find(FIND_MY_CREEPS, {filter: hits < hitsMax})` concat the same for
  power creeps. Structures and towers cannot attack across a room boundary, so a
  creep inside an owned room can only be damaged if a hostile was in that room at
  the time - in a room that has been quiet those two finds, each building an
  options object and a closure for the engine to call back into, cannot return
  anything.
  They now run only while the room has seen a hostile within
  `PEACEFUL_HEAL_WINDOW` (400 ticks), which re-arms on any contact, so a creep
  that limps home after remote combat still gets healed and a room with hostiles
  present always scans.
  Measured with the same instrumentation before and after: 0.408 -> 0.242 mCPU
  per call (-41%), i.e. 0.706 -> 0.394 CPU/tick. Towers kept repairing
  throughout (6 towers per room with live repair targets, repair queues intact).
  Verified live that the guard is exercised rather than just always-true: at
  check time `lastHostileTimeMap` held W32N56 and E48S41, both ~90 ticks after
  real contacts, while the other eleven rooms skipped the scan.

- **Duplicate buy orders now converge at the end of the pass as well.**
  De-duplication only ran at the start of `autoBuy`, but `autoBuyLowRclEnergy` -
  the first of the creation paths - cancels an order whose remaining amount
  overshoots the current shortfall and immediately replaces it, so the replacement
  was only cleaned up at the start of the *next* pass. In between,
  `Game.market.orders` showed two energy buy orders for the same room (observed on
  E55S31, two orders with identical `createdTimestamp`). The logic is now
  `pro.convergeBuyOrders()`, run before and after the creation paths. Verified
  across 110 ticks spanning an autoBuy pass: duplicates stayed at 0.

### Investigated and deliberately not changed

- **The resource-balance terminal transfers have no in-flight accounting, but it
  is not worth fixing here.** `balanceWithOtherRoom` records nothing about goods
  already in transit, and the destination's `processRoom` recomputes its demand
  from live stock every 10 ticks, so in principle the same shortfall can be
  filled repeatedly while the first shipment is still travelling. Measured over
  225 ticks with `StructureTerminal.prototype.send` instrumented: 10 sends
  total, every gap between sends to the same destination (20/48/82 ticks) far
  exceeding the transit time (2-26 ticks), and no repeated fill of the same
  gap. The rooms are close enough that transit is shorter than the refresh
  cadence, transaction cost is essentially linear in amount, and the extra
  `ceil` rounding across 10 small sends came to roughly 5 energy per 225 ticks.
  Adding Memory-backed in-flight tracking would cost more than it saves.

### Notes

- Full per-function CPU breakdown from the same instrumentation run, for the
  next round of work: `rooms` 6.079 (of which `hl` 2.130 with a 5.78 single-call
  peak, `tower` 0.706, `resBal` 0.498, `lab` 0.477, `factory` 0.431, `obsOver`
  0.196, and about 1.64 of `ManagerRooms.exec`'s own overhead - largely the
  every-61-tick `refreshRoom`). The instrumentation itself inflates every call by
  roughly 0.005 CPU, so treat these as relative weights, not absolutes.

## v0.78.37 — Cut market fee waste, decouple lab/factory from account-wide energy

### Fixed

- **Duplicate market buy orders.** `autoBuyMineral` and `autoBuySome` tested
  "does this room already have an order" with `remainingAmount <= buyCnt`, but
  `buyCnt` is recomputed every pass. When the previous round ordered more than
  this round's gap, `remainingAmount > buyCnt` and the room was counted as having
  no order at all, so another one was created - each duplicate paying the 5%
  creation fee again, freezing more credits and competing with itself on price.
  The test is now the sum of that room's BUY remaining, independent of `buyCnt`.
- **Both of those filters omitted `e.type == ORDER_BUY`.** Our own SELL order for
  the resource (whenever its remaining amount happened to be `<= buyCnt`) removed
  that room from the buy list, so it could never restock.
- **`changeOrderPrice` was called unconditionally and without a type filter.**
  The missing type filter meant our own sell orders were repriced to the buy
  price - quietly marked down for sale. Screeps also charges 5% of
  `(newPrice - oldPrice) x remainingAmount` on any price *increase*, so
  re-issuing an unchanged price is pure loss. Both call sites now filter by
  `ORDER_BUY` and skip unless the price moved by at least 0.001 (the minimum
  increment); `autoBuyPower` got the same idempotency guard.
- **`pauseCommodityBuys` was immediately undone.** It cancels every non-energy
  buy order when energy is tight, but `autoBuyMineral` ran later in the same
  `autoBuy` pass and created them again - a cancel/create cycle every 100 ticks,
  where the cancelled order's 5% is not refunded. The creation path now yields
  while the pause marker is set for the current tick.
- **Labs and factories stopped account-wide on a single starving room.**
  `isEnergyAbundant()` takes the minimum storage+terminal energy across every
  owned room, so one low room forced every lab with a reaction in progress to
  `stat='clear'` and had its centre reagents hauled back to storage, and stopped
  both factory levels from starting batches. Recovering then hauled the same
  reagents straight back in: for an RCL7 ten-lab room that is up to 3000 units in
  each of 10 labs, roughly 30k units moved twice (~20 carrier trips each way),
  plus whatever reaction batch was in flight being voided.
  Labs and the two factory levels now gate on their own room's energy, which is
  what actually constrains them (`station_lab` already tested
  `roomEnergy < 100000`, `station_factory` already tested
  `roomMassStoreCnt(energy) < 100000` - the account signal was stacked on top).
  `isEnergyAbundant()` stays account-wide for genuinely account-level decisions:
  commodity purchasing, factory OP power, powerSpawn processing and the OPF power
  creep - and the paired `exec()` rollback in `station_factory` keeps using the
  same condition, so a factory can never land in the "no OP, no rollback" state.

- **`Memory.cpuTelemetry.buckets` could never shrink back to its cap.** The trim
  was `push(); if (length > cap) shift()`, which only ever holds the array at
  whatever length it already had - push makes it N+1 and shift brings it back to
  N. Once it was over the cap (which happens whenever the cap is lowered, as it
  was when `longTermMaxBuckets` went from 100 to 50) it stayed there. It was
  sitting at 100 buckets against a cap of 50, about 4.7KB of payload that the
  whole Memory tree re-serialises every tick. `splice()` now trims in one go.
- **Duplicate buy orders are converged, not just prevented.** Every creation path
  had some de-duplication, but none could clean up orders that already existed:
  E55S31 was carrying two byte-identical energy buy orders with the same
  `createdTimestamp`. Both freeze credits, both paid the 5% creation fee, and
  they undercut each other. `autoBuy` now keeps only the largest remaining buy
  per (room, resource) and cancels the rest. Verified live: 9 orders -> 7, no
  duplicates.
- **The per-room lab energy gate now has hysteresis.** A single 100000 threshold
  means a room parked on the line flaps - it starts a reaction, has reagents
  hauled in, drops below the line, is forced to clear and has them hauled back
  out. E55S31 was sitting at 100580, right on the boundary. A room already
  reacting stops at 100000; an idle room needs 130000 to start.

### Changed

- Movement and action wrappers no longer allocate per call: `betterMoveTo`
  computes the visual gate into a local instead of cloning the options object,
  `Creep.prototype.moveTo` uses plain parameters instead of a rest array plus
  spread, `lastPos` is mutated in place, and the build/repair/upgradeController/
  dismantle/harvest/attack wrappers only write `dontPullMe` when the value
  actually flips (keepers and upgraders were writing it ~45-60 times per tick).
  `hasActiveBodypart` is cached per creep per tick instead of rescanning a 30-50
  part body on every `moveTo`. `registerStationSourcesCarryOutRoom` and
  `registerStationSourcesDefenseOutRoom` only rewrite their arrays on change.

### Notes

- **Measurement honesty:** the 100-tick `cpuTelemetry` buckets have a noise band
  of roughly +/-1 CPU, so the movement-layer work above is *not* resolvably
  faster in the bucket data - an early 83-sample reading suggested ~0.75 CPU but
  it did not survive at 245 samples (17.067 vs 17.023 for the previous stage).
  The allocation and Memory-write reductions are provable by inspection; the CPU
  claim is not. The market phase fix genuinely added work (13 rooms now run the
  per-room passes that previously only ran for one), so the net CPU is expected
  to sit at or slightly above where it started. `Memory.marketSettings
  .slowPassTicks` (default 80) is the knob if that needs to be traded back.

## v0.78.36 — Make the market passes reachable, replenish combat squads, raise the mineral keep

### Fixed

- **Per-room market gates were mathematically unreachable.** `autoSellMineral`,
  `autoSellDeposit`, the per-room buy block and commodity deals all gate on
  `(Game.time + room.hashCode()) % 80`. `StrategyMarket.exec` is only called when
  `shouldRun(10)` fires, i.e. `Game.time % 10 == 0`, so the congruence needs
  `hash % 10 == 0` to have any solution. Of the 13 owned rooms only E55S39
  (hash -99040) satisfied it. Instrumented in game: 4/4 calls landed on
  `Game.time % 10 == 0` ticks and only that room ever evaluated to 0.
  `autoBuy()`'s own comment records the same class of mistake.
  Replaced with `marketSlowPass()`, built on `Math.floor(Game.time / 40)` which
  increments once per room per 40 ticks and therefore visits every value; rooms
  are spread by hash into `period` phases. Period is tunable via
  `Memory.marketSettings.slowPassTicks` (default 80). `autoSell` moved from a
  `Game.time % 290` gate that only landed on exec's first batch to a 280 tick
  phase.
  Confirmed live: within minutes, rooms that could never sell before
  (E41S23, E41S32, E55S31, E49S31, E59S38, W34N52) started creating sell orders.
  E41S23 is the clean proof: hash -140668, zero hits across 80000 valid exec
  ticks under the old gate, and its X stock of 35955 minus the 30000 keep
  produced exactly the 5955 unit order that appeared.
- **Minerals were sold far too eagerly.** The mineral keep is now 150000 per
  room instead of 30000, so only genuine surplus leaves a room. Orders that fall
  back below the keep are now cancelled - previously the function returned early
  and the stale order kept selling the room down past its retention target.
  Override with `Memory.marketSettings.mineralKeep`.
- **`strategy_atkL2` never spawned anything.** `execSpawn` gated its spawn block
  on `spawnRoom.length <= 8`, but `StationHive.getClosestSpawnRoom` returns a
  Room object, so the comparison was `undefined <= 8 === false` forever.
  Verified in game.
- **Half-dead squads never replenished.** `atkL2`, `defenseAH` and the defense
  flags cleared nothing when a member died: `!flag.memory.attacker` tested a
  stored id rather than a live creep, so the missing half was never rebuilt and
  the flag was never released. A single dead defender was enough to hold
  `room.flags("defenseAH").length < 2` and block every future team. Dead ids are
  now dropped so the member is respawned, with a short cooldown window against
  duplicate spawns before `register*` runs, plus a 300 tick no-hostile cleanup so
  replenished flags do not live forever.
- **`war_defenseCore.exec` aborted its whole pass.** `flag.room` is undefined
  without vision and `room.hashCode()` threw; the exception escaped the `forEach`,
  so every other defense flag went unprocessed that tick and the bad flag was
  never cleaned up.
- **`clearPathCache` ran exactly once per global lifetime.** It latched on
  `Game.__clearPathCache`, which nothing ever reset, so `teamPathCache` grew
  unbounded with one-shot flag names. Now latched per tick.
- **`team_raL1` round-trip patrol index was unbounded**; past `roundRoom.length`
  it built `new RoomPosition(25, 25, undefined)` and threw, stopping the patrol.
- **`delete Game.creeps[name]` did nothing and raised every tick.**
  `pro.init()` had already snapshotted `Game._coreObjects` before
  `ManagerCreeps.init()` ran, so the creep still executed, and with
  `memory.tasks` undefined both `execRegFun`'s `for...of` and `execLastTask`'s
  `.length` threw a TypeError each tick. The memory is now backfilled so the
  creep idles safely until the shard manager fills it in.
- **MIN_CPU silently froze unlisted roles.** The filter used
  `ROLE_PRIORITY[role] > 0`, which is `undefined > 0 === false`, so `reserver`,
  `harvestMineralKeeper`, `outerHarvestEnergyCarrier`, `minRoomWorker` and
  `pillager` were frozen with no log even though the table only marks
  worker/upgrader as pausable. Unlisted roles now run by default via
  `ROLE_PRIORITY_ALLOWED`; the `bucket <= 40` branch keeps its strict whitelist.
- **`HelperError.throwAllError` skipped the whole loop tail.** It threw when
  `pro_err.print === 0` while its call site sits before `HelperCpuUsed.exec`,
  `recordLongTerm`, `updateCodeHealth` and `Memory.stats`, so every throwing tick
  lost telemetry and stats. It also had an unreachable `if(!tmp.length)` branch.
  It now only records and rate-limits logging, so no call site had to move.
- **`station_minetral.update` used `&&` where `||` was meant**, so owned rooms
  without an extractor kept a `stationMineral` entry that `trySpawnHarKeeper`
  would then staff. Also guards a missing `Memory.rooms` entry.
- **`strategy_deposits`** carrier removal was a no-op by construction
  (`if (!contains(id)) without(id)`); the intent was to remove self.
- **Power Creeps carried on after discarding their task.** `OpSource`,
  `OpPowerSpawn`, `OpFactory` and `OpMineral` called `popTask().execLastTask()`
  without returning and then went on to `moveTo`/`usePower` an already-discarded
  (or undefined) target. `needOpMineral` dereferenced
  `room.memory[stationMineral]` without a guard.
- **`RoomPosition.hashCode` ignored `roomCoordinate.y`** and used
  `roomCoordinate.x` twice, so rooms in the same column collided. The value is
  used as a Set key in `war_teamCore` and `strategy_GCLRoom`.
- **`manager_rooms`** wrote `room.Memory` (capital M) - a typo that was never
  read anywhere and did not achieve its stated purpose.

### Changed

- `Memory.codeHealth.moduleCpu` and `cpuLongTerm` were full copies of
  `HelperCpuUsed.profileSummary()` / `longTermSummary()`, duplicating what
  `Memory.cpuModuleTelemetry` and `Memory.cpuTelemetry` already store. Both are
  gone; the dashboard computes them on demand. Measured Memory payload dropped
  from 147215 to 139918 bytes (-5.0%), and both legacy keys are deleted on the
  next code-health write.

### Notes

- Deployed and monitored: `errorCount` stayed at 0, `missingTaskHandlers` empty,
  bucket returned to 10000 and the CPU average settled at 16.84 - below the 17.64
  measured before the change.
- Adds `test/market-phase.test.cjs`, whose negative control proves the old
  formula can never fire for any hash that is not a multiple of 10, while the new
  phase is reachable for every room and lands on an exact period.

## v0.78.35 — Stop energy transaction-cost churn between healthy rooms

### Fixed

- `StrategyResourceBalance` used to create an emergency energy-send buffer
  whenever a room had terminal >=20k and total >=60k, then send to any room
  below the 100k requirement. With every room sitting around 40–60k, this
  caused repeated room-to-room `terminal.send(energy, ...)` calls, each of
  which burns transaction energy.
- Low-energy mode now only allows energy sending to genuinely starving
  rooms (<20k storage+terminal) and only from rooms with a >40k reserve.
  Healthy rooms are no longer shuffled around just to satisfy the 100k
  requirement, so transaction energy is preserved.

### Notes

- Normal energy balancing resumes once `StationHive.isEnergyAbundant()`
  is true.

## v0.78.34 — Stop duplicate keeper/deposit spawns and stuck factories

### Fixed

- **Energy keepers:** `trySpawnOuterHarKeeper` now counts existing keepers
  by `headTask().id` before spawning. Spawning creeps are not yet in the
  source `data.creeps` array, so the old code could queue two or three
  keepers for the same source during the spawn window. E53S21 and W33N53
  were each carrying 4 keepers for 2 sources.
- **Deposit harvesters:** `StrategyDeposits` now includes unregistered
  spawning `harDeposits` in its active count and recycles registered
  over-cap harvesters back down to `walkableAroundCnt`. E49S31's deposit
  had 6 harvesters against a cap of 3.
- **Factory deadlock:** when energy is not abundant, `StationFactory.exec`
  now clears `FILL` and unpowered `PRODUCE` states back to `clear`.
  Previously a high-level `produce` batch waiting for `PWR_OPERATE_FACTORY`
  could stay stuck forever while the energy-surplus gate kept OP disabled
  (E41S32 `phlegm` was stuck with `lastCooldown` 24k ticks in the past).
- **Power spawn energy:** `processPowerSpawn` is paused while the energy
  surplus flag is off, so power is not turned into ops at 50 energy/tick
  while the economy is trying to build its energy reserve.

### Notes

- These changes reduce wasted spawn energy from duplicate creeps and stop
  the last non-essential energy sink (power processing) until energy is
  abundant again.

## v0.78.33 — Cheaper PB detection for spawn power

### Changed

- `PowerCreep.hasPBInRoom` now checks only the persistent `powerBank`
  flags instead of also scanning every owned creep in the room on each
  spawn-power evaluation. This keeps the PB-spawn power logic but removes
  a repeated `FIND_MY_CREEPS` scan from up to four PCs.

## v0.78.32 — Spend PC ops only on PB, combat and essential energy

### Changed

- `PWR_OPERATE_SPAWN` is no longer maintained for ordinary hive
  replenishment. It is only used by a PC whose room has an active
  `powerBank` mission (or live `PBer` / `PBCarrier` / `PBHeal` creeps)
  and only while the PC carries at least 200 ops. This keeps the ops
  reserve for high-value missions.
- `PWR_OPERATE_TOWER` is now combat-only: it requires hostile creeps
  (or hostile power creeps) in the room. Peace-time tower repair no
  longer spends ops.
- `PWR_OPERATE_POWER` additionally requires the global energy-surplus
  flag and a 400-ops buffer, so power processing does not compete with
  cheaper/safer uses.
- Essential energy powers are unchanged and still take priority:
  `PWR_REGEN_SOURCE`, `PWR_OPERATE_EXTENSION` and the existing
  storage-capacity condition. `PWR_OPERATE_FACTORY` remains gated by the
  energy-surplus and factory-need checks added in v0.78.30.

### Notes

- Already-active spawn/tower effects expire naturally; they will not be
  re-applied outside PB / combat conditions.
- `PWR_GENERATE_OPS` still runs whenever the ops store has room, so the
  ops pool keeps accumulating for these targeted uses.

## v0.78.31 — Low-purchase mode cancels commodity buy orders

### Changed

- When `StationHive.isEnergyAbundant()` is false, `StrategyMarket.autoBuy`
  now calls `pauseCommodityBuys`, which cancels every non-energy buy order.
  Basic mineral/O supply will be recreated by the normal `autoBuyMineral`
  rotation once energy is abundant again; labs and factories are already
  paused.
- `autoBuyMineral` no longer buys bar / intermediate products
  (`utrium_bar`, `reductant`, `oxidant`, `purifier`, etc.) while energy is
  not abundant. This removes the main source of the observed commodity-chain
  buy orders.

### Notes

- The first `autoBuy` pass in low-energy mode cancels the current
  commodity/lab/factory buy book; later passes maintain only energy and the
  base mineral reserve.

## v0.78.30 — Energy-surplus gate for labs, factory and commodity buys

### Added

- `StationHive.isEnergyAbundant()`: a per-tick global energy-surplus
  indicator with hysteresis. It averages owned-room `storage + terminal`
  energy and tracks the lowest room:
  - enable when average >= 120k **and** every room >= 40k;
  - disable when average < 80k **or** any room < 20k.
  State is kept in `Memory.ecoBalance` and cached in
  `Game._ecoAbundance` for the tick.

### Changed

- `StationLab.needReaction` no longer starts or maintains lab reactions
  unless the global surplus flag is on **and** the room itself holds at
  least 100k energy. Existing `reacting` state is cleared when the room
  drops below the gate, so reactions pause instead of consuming inputs.
- `StationFactory.needPower`, `noLevel` and `highLevel` are gated by the
  same flag plus a 100k per-room energy floor. `energyCheck` battery
  decompression remains available so low-energy rooms can still turn
  batteries back into energy.
- `autoBuyHighProfitComponents` stops buying commodity-chain inputs while
  energy is not abundant.
- `autoBuyMineral` no longer inflates its purchase line by lab-reaction
  demand while energy is not abundant; base per-room reserves are still
  maintained.

### Notes

- Labs, factories and high-profit commodity buying will turn back on
  automatically once the energy surplus recovers, producing a natural
  on/off cycle instead of continuously spending credits and energy.

## v0.78.29 — Ops buffer for tower power and mineral sell cache fix

### Changed

- `PWR_OPERATE_TOWER` now requires at least 300 carried ops instead of
  100, leaving headroom for factory power on the same PC. P0 (1,642 ops)
  and P4 (490 ops) can maintain it; P2 (260 ops) stays on factory duty.
- `autoSellMineral` no longer skips a mineral when `autoBuyMineral` has
  already written `global._resCnt.tick` for the same tick but only filled
  the one or two resources it happened to be rotating through. Missing
  resource counts are computed on demand, so U/K/Z stockpiles can actually
  be listed for sale.

## v0.78.28 — Mineral mining caps and idle PC power usage

### Changed

- **Mineral mining is no longer “mine until the mineral depletes”.**
  `StationMineral` now pauses a room's mineral keeper when the room's
  storage + terminal + source container holds 20,000 of that mineral. The
  cap sits below `autoSellMineral`'s 30,000 sale trigger, so the room never
  mines just to sell the result.
- **U / K / Z are buy-only.** Their market price (≈9–20 credits) is far
  below the spawn-energy cost of a large mineral keeper, so the bot now
  relies on `autoBuyMineral` for them instead of mining. L / X / O / H
  remain mined up to the 20k cap.
- **Power Creep operator tasks gained the missing useful powers:**
  - `PWR_OPERATE_SPAWN` is used only by PCs with at least 600 carried ops,
    on a room with an active spawning spawn (or a hive deficit), saving
    100 ops per 1,000 ticks on a level-4 PC while shortening spawn time.
  - `PWR_OPERATE_TOWER` is maintained on one tower with ≥500 energy by the
    two PCs that have it, costing 10 ops per 100 ticks and improving tower
    repair/attack efficiency.
  Existing `PWR_GENERATE_OPS`, `PWR_REGEN_SOURCE`, `PWR_OPERATE_STORAGE`,
  `PWR_OPERATE_EXTENSION`, `PWR_OPERATE_FACTORY` and `PWR_OPERATE_POWER`
  behavior is unchanged.

### Notes

- `Memory.mineralSettings[resType].stop` can override the per-mineral
  mining cap; `mineStop` defaults to 20,000.
- PCs without `PWR_OPERATE_SPAWN` / `PWR_OPERATE_TOWER`, or with a low ops
  buffer, are untouched so factory/ops reserves are not diverted.

## v0.78.27 — Stop buying 800k energy after E53S21 reached RCL8

### Changed

- E53S21 reached RCL8, so the dedicated 800k energy buffer is no longer
  needed. `autoBuyLowRclEnergy` now uses the 800k target only while E53S21
  is still below RCL8; afterwards it returns to the normal 100k target.
- Rooms with an existing energy buy order are now always included in the
  management pass, even after their stored energy rises above 50k. This
  lets the code cancel or shrink legacy oversized orders instead of leaving
  them on the market to drain credits.
- Duplicate per-room energy buy orders are cancelled; an order significantly
  larger than the remaining target gap is cancelled and recreated at the
  correct size.

## v0.78.26 — Restore E53S21's dedicated 800k energy buffer

### Changed

- The credit-drain hotfix reduced every room's energy target to 100k. That is
  right for the other rooms, but E53S21 is the only RCL7 room racing to RCL8
  and the user explicitly asked for an 800k buffer. `autoBuyLowRclEnergy` now
  uses an 800k target for E53S21 and 100k for everyone else. Existing
  E53S21 orders are extended to keep ~800k covered, and any order is still
  cancelled once its room reaches its own target.

## v0.78.25 — Cancel energy buy orders once a room reaches its target

### Changed

- `autoBuyLowRclEnergy` now cancels a room's remaining energy buy order
  when stored energy reaches 100,000. Previously the order stayed on the
  market after the room recovered, so a later price spike or market dump
  could fill it and spend credits on energy the room no longer needed.

## v0.78.24 — Let RCL8 upgraders use terminal reserves

### Fixed

- `Creep.prototype.upgradeKeeper` still had a legacy storage gate that
  stopped calling `upgradeController` whenever storage energy was below
  10,000. With most rooms holding their reserve in the terminal while storage
  sat at 0–8k, this left active upgraders standing at the controller with
  70 energy and `ticksToDowngrade` still falling. The gate is removed;
  `shouldRunCreep` already stops RCL8 upgrades when total storage+terminal
  energy is below 30k (or runs them at half speed below 60k).

## v0.78.23 — Power Bank carriers yield to a missing RCL8 upgrader

### Fixed

- E41S23's active Power Bank mission queued three `PBCarrier` spawns while
  its controller had fallen to 51k ticks and had no upgrader at all. The
  spawns were all occupied, so the room could not restore its downgrade
  timer. `trySpawnPBCarrier` now declines to spawn while an RCL8 controller
  is below 80k ticks and has no upgrader (including one currently spawning);
  the Power Bank mission retries on later ticks, while `StationUpgrade` can
  use the free spawn that tick.

## v0.78.22 — Right-size RCL8 carrier fleets dynamically

### Changed

- RCL8 carrier target was a fixed 7 per room. `carryBusy` history showed
  E41S23 averaging 1.9 busy carriers while spawning 3 more, and E59S38/W34N52
  similarly keeping 5–7 around. Those idle carriers held spawn time and
  energy that the recovering upgraders needed. The target is now dynamic:
  4 carriers for 6-link rooms, 5 carriers for rooms with 4–5 links.

## v0.78.21 — RCL8 upgrader spawn no longer blocked by low CPU bucket

### Fixed

- `StationUpgrade.spawnUpgrader` required `Game.cpu.bucket > 9000` before
  spawning an RCL8 upgrader. With average CPU around 17.8/20 the bucket sat
  near 7.8k, so every RCL8 room lost its upgrader and their downgrade timers
  decayed to 51k–78k while three idle spawns and 12.9k energy sat unused.
  Spawning is now decoupled from the bucket; the actual upgrade intents remain
  throttled by `shouldRunCreep` (bucket interval plus 30k/60k energy floors).
  RCL8 rooms will again spawn one upgrader once `ticksToDowngrade < 80k` and
  let it idle once the timer is back above 120k.

### Analysis

- `CONTROLLER_DOWNGRADE_RESTORE` is 100 ticks per successful upgrade action,
  so restoring 70k ticks only costs ~700 upgrade actions (~10.5k energy).
  Long-term RCL8 upkeep is therefore tiny; the previous continuous-upgrade
  drain was not the root cause of the recent energy shortage.

# Changelog

## v0.78.20 — Throttle low-RCL energy buys and auto-sell deposit surplus

### Fixed

- Low-RCL energy buying was draining credits extremely fast: the target was
  300,000 energy and the order followed the top market buy price (75+/unit).
  Money history showed ~250M credits spent in ~1,600 ticks, almost entirely
  energy buys. The target is now 100,000 stored energy and the price is
  capped at `max(history, min(topBuy*1.05, history*1.5))`, so E53S21 and
  starved RCL8 rooms buy enough to upgrade without draining credits.
- Added `autoSellDeposit`: silicon / metal / biomass / mist above a 3,000
  per-room reserve are automatically listed for sale, so deposit harvesting
  produces credits instead of only being consumed by the factory chain.

### Analysis

- Recent money history (deduplicated, tick 83106375–83108032) showed
  `market.buy` −248.9M and `market.fee` −10.4M with **zero sale income**;
  energy buys alone were −244M. That is why credits dropped visibly.
- Deposits were not auto-selling raw output; they fed factory synthesis, and
  only qualifying high-tier commodities are auto-sold.

## ## v0.78.19 — Keep low-RCL energy buy orders competitive

### Changed

- `autoBuyLowRclEnergy` now maintains the price of an existing energy buy
  order for RCL < 8 rooms (and energy-starved RCL8 rooms). Previously it only
  created an order once and skipped rooms that already had one, so an order
  placed at 51 would sit unfilled after the market's top buy price rose.
  Existing orders are now raised to `max(history, topBuy) * 1.05` when they
  fall more than 0.5% below the competitive price.

### Analysis

- Low-RCL rooms still target 300,000 stored energy and do not depend on the
  `Memory.stats.buyEnergy` switch, so buying continues until the room reaches
  RCL8.

## ## v0.78.18 — More downgrade margin and stronger upgrader energy guard

### Changed

- RCL8 upgrader spawn threshold raised from `ticksToDowngrade < 30,000`
  to `< 80,000`, so a room starts refilling the downgrade timer much earlier.
- RCL8 upgraders now idle until `ticksToDowngrade < 120,000` (was < 50,000);
  the 80k/120k hysteresis keeps a 40k safety margin without continuous
  upgrading.
- Energy floor for running RCL8 upgraders raised from 10k/30k to
  **30k/60k** combined storage+terminal: stop below 30k, half speed below
  60k. This is the main protection against the recurring energy shortage.

### Analysis

- A two-source RCL8 room produces at most 20 energy/tick. A full-time
  RCL8 upgrader consumes ~15 energy/tick, and creep replacement (spawn
  upkeep) adds another ~11–19 energy/tick. That is why rooms repeatedly ran
  out of energy when upgraders ran continuously.
- The new 80k/120k schedule plus 30k/60k energy floor lets the upgrader run
  only when the room can actually afford it, and stops it while the hive and
  economy rebuild buffers.

## ## v0.78.17 — Skip construction planning while in min-CPU mode

### Analysis

- `StrategyHighLevel.exec` calls `ManagerAutoPlanner.tryAutoBuildHighLevel`
  directly on every economy pass, bypassing the `isCpuFeatureEnabled`
  and MIN_CPU gates that main.js applies to the full planner. During
  min-CPU mode (deposit expeditions, bucket crises) workers do not run
  (ROLE_PRIORITY -5), so the planned extension/road sites sat unbuilt
  while the prune pass, extension scan and road-gap check still burned
  CPU every pass.

### Changed

- `tryAutoBuildHighLevel` returns early in MIN_CPU mode, keeping only a
  low-gate (bucket > 300) emergency extension site creation for rooms
  whose extension coverage falls below 60% - that gate prevents a
  bootstrap room from stalling because spawn cannot grow its body size.
  Routine extension/road planning and the out-of-tier site prune stay
  suspended until min-CPU mode lifts.

## v0.78.16 — Cheaper health diagnostics and stale RCL stat pruning

### Changed

- The `missingTaskHandlers` diagnostic scan in `updateCodeHealth` now runs
  every 100 ticks instead of every 20 (it walks every creep × every task);
  between scans the last result is carried forward. It exists to catch
  missing modules after a deploy, where a 100-tick detection window is
  plenty.
- `Memory.stats.RCL` entries are pruned when the room is no longer owned.
  The writer only ever added keys, so lost rooms (E43S31, W23N55) stayed
  in Memory forever.

## v0.78.15 — Share one structure scan per refresh pass between tower and defense

### Changed

- `StationTower.update` and `StationDefense.update` both run inside the same
  every-61-tick room refresh and each issued its own full-room
  `FIND_STRUCTURES` scan (~200 structures on an RCL8 room). Both now read
  `room.getStructures()`, the per-tick cache in `prototype_room`, so the
  refresh pass performs at most one scan and later readers reuse it. Filter
  semantics are unchanged (the cache returns the same unfiltered set).
- No behavior change: repair target selection, safe-mode checks and wall
  maintenance run exactly as before, one full scan cheaper per refresh.

## v0.78.14 — Spread market auto-buy scans across ticks

### Analysis

- `MARKET_ORDER_TTL` (100) exactly matches the auto-buy cadence
  (`shouldRun(100, 19)`), so on every auto-buy tick all cached order lists
  expired simultaneously and the tick performed fresh `getAllOrders` scans
  for all 7 base minerals plus the high-profit component analysis — 10-20
  CPU stacked onto an already ~18 CPU tick. This was the main contributor
  to the `optional` phase lifetime max of 24.2 and to the over-limit tail.

### Changed

- `StrategyMarket.autoBuy` now rotates base minerals two per invocation
  (full coverage every 400 ticks; per-resource decision latency is
  immaterial for orders that fill over hours) and runs the high-profit
  component arbitrage every other invocation (200 ticks). Energy buys keep
  their every-100-tick schedule. The every-100-tick spike becomes a small
  distributed cost, directly shrinking the over-limit tail that drains the
  bucket.

## v0.78.13 — Shrink Memory payload: observer bookkeeping out of Memory.rooms

### Analysis

- Live measurement showed `RawMemory` at ~141 KB with `Memory.rooms` at
  ~78 KB (136 entries). Owned-room data is legitimate working state (~41 KB),
  but ~30 KB was observer scheduling bookkeeping (`stationObserver` entries:
  lastUpdateTime / closedMyRoom / priorityVisibleTick / lastPowerBank) spread
  across 123 non-owned highway rooms, plus a per-observer-room `roomNames`
  neighbor cache that was written and only read within the same update call.
  The whole Memory tree is re-serialized every tick, so this was pure
  per-tick overhead.

### Changed

- Observer scheduling bookkeeping now lives in a flat compact map,
  `Memory.observerWatch = {roomName: {u,c,cl,p,pb}}`, written and read through
  `StationObserver.watchRoom`. A one-time migration ports existing
  `Memory.rooms[*].stationObserver` fields and deletes the old keys; stale
  entries (not observed for 3 scheduling windows) are pruned.
- `StrategyObserver.update` no longer persists `roomNames` (the neighbor list
  is a local variable now) and no longer creates `Memory.rooms` entries just
  to stamp `lastUpdateTime`.
- Consumers updated: `strategy_claim` reads `priorityVisibleTick` from the
  watch map; `strategy_powerBank.recordMissionDecision` stores `lastPowerBank`
  there too (it had no other readers).
- `HelperCpuUsed.longTermMaxBuckets` 100 → 50: 5000 ticks of trend buckets is
  enough to judge income/spend, saves ~5 KB of Memory.

## v0.78.12 — Trim fixed per-tick overhead in init and room passes

### Changed

- Cross-shard inbox scans `InterShardMemory` every 5 ticks instead of every
  tick. Each scan reads the local segment plus three remote segments and
  JSON-parses all four, which was the main driver of the init-phase average
  (0.73 CPU) and its 22-CPU spikes. Cross-shard missions run on multi-tick
  timescales, so the added inbound latency (≤5 ticks) is invisible. Outbound
  requests are unaffected: `addCrossShardRequest` still flushes through
  `ManagerCrossShard.afterWork` every tick.
- `ManagerRooms.init` prunes expired room memory every 10 ticks instead of
  every tick. The observer coverage keeps ~138 rooms in `Memory.rooms`, so
  this loop was pure fixed overhead; the 20,000-tick TTL window makes a
  10-tick pruning delay irrelevant.
- `StrategyResourceBalance` reuses the per-tick flag list cached by
  `ManagerFlags.init` instead of running two `FIND_FLAGS` room scans per
  economy pass. The cached list is populated from `Game.flags` for visible
  rooms at the start of the same tick, so the result is identical.

## v0.78.11 — Energy-priority upgrader throttle and market buy filtering

### Changed

- RCL8 controllers are no longer upgraded continuously. Spawning an RCL8
  upgrader requires `ticksToDowngrade < 30,000` and at least 2,500 energy;
  the upgrader only runs while `ticksToDowngrade < 50,000`, so once the timer
  is refilled it idles and the room keeps its energy. RCL8 upgrading used to
  be the largest continuous sink (~15 energy/tick, about 75% of a two-source
  room's production).
- Downgrade emergencies bypass the bucket safety: when `ticksToDowngrade`
  drops below 5,000, an RCL8 upgrader spawns even if the CPU bucket is under
  9,000 (E53S21 fell to ttd 4,909 while the bucket was ~7,000 and the normal
  gate blocked the rescue spawn).
- RCL8 upgraders still respect room energy stock: they stop below 10,000
  combined storage+terminal energy and run at half rate below 30,000.
- Deposits stay enabled (`Memory.cpuFeatures.deposits = true`); deposit
  harvest missions are required. What is filtered is *market buying*: for
  high-profit component ingredients, if there are no sell orders or the
  cheapest sell price is clearly above the acceptable price, no buy order is
  created, so unfillable orders no longer accumulate.

### Analysis

- T3 lab reactions consume about 5 energy per reaction (well under 1/tick)
  and factory batches only 64–1,200 energy each, so compound synthesis is not
  the main energy drain.
- Main drains: RCL8 upgrader energy/tick and repeated creep body replacement
  (spawn upkeep). Rooms therefore cannot fully self-sustain while running a
  full-time RCL8 upgrader on a 2-source budget.
- PC energy production (`PWR_REGEN_SOURCE`, power 13) is active: E53S21's P10
  keeps a level-4 effect on one source (`ticksRemaining` refreshed).
  However, it only boosts regeneration on one source at a time and still
  requires keepers to harvest the extra energy and carriers to move it; if
  keepers/carriers die or upgrade/spawn drain exceeds the boosted output, the
  room still stalls. PC regen is a multiplier, not a replacement for the
  harvest/carry chain.

## v0.78.10 — Faster road rebuild after road decay

### Fixed

- Planned road construction was only re-evaluated every 600 ticks. Rooms whose
  roads decayed to nothing (W33N53, W34N52, E53S21) could sit with missing
  roads for a long time. `tryAutoBuildHighLevel` now checks planned-vs-actual
  road count on every economy pass and immediately re-queues road sites (up to
  the existing per-room construction-site budget).
- `boostCreepBodyPart` no longer waits forever when lab boost resources are
  missing. Boost tasks now carry a `boostExpire` deadline (200 ticks for new
  tasks, 50 ticks retrofit for legacy tasks), after which the creep drops the
  boost task and resumes normal work. W33N53/W34N52 workers were permanently
  stuck on boosting instead of building their missing roads.
- Dead-room bootstrap now counts only *usable* stored energy (terminal + the
  storage portion above 2,000 + containers/links). A room with only a few
  hundred storage energy and no keeper/worker spawns a mining worker instead
  of a carrier that has nothing it can withdraw.
- `autoBuyLowRclEnergy` now also covers RCL8 rooms whose stored energy is
  below 50,000 (e.g. E53S21), so a room whose manual buy order was consumed
  gets a fresh competitive energy order automatically.
- Cross-room resource balancing now sorts targets so rooms with less than
  20,000 stored energy are served first, instead of the nearest room always
  being chosen; starved rooms like E53S21 no longer lose the race to nearer
  ordinary deficits.

## v0.78.9 — Unblock bootstrap carriers after failed expensive spawns

### Fixed

- A failed keeper spawn (expensive body) used to set `room.spawnFailure` for
  the rest of the tick, and since keepers now run first, the 150-energy
  bootstrap carrier could never spawn in a dead room. Carrier bootstrap/
  emergency/recovery spawns now reset `spawnFailure` and re-evaluate current
  energy, so rooms like W33N53 and W34N52 can restart from terminal energy.
- Dead-room bootstrap now runs every economy pass instead of waiting for the
  `%10` (bootstrap) and `%7` (economy) schedules to align, which could delay
  it for dozens of ticks.
- Dead-room fallback: if there is stored energy to haul (storage/terminal/
  container/link) it spawns a 150-energy carrier; if there is no stored energy
  it spawns a 200–300 energy worker with a harvest task instead, so source
  energy can restart the room directly.
- Resource balance no longer assigns `balanceTerminalResource` to the room's
  only free carrier while `HiveNeedToFill` is true; that task was stealing the
  bootstrap carrier in W33N53/W34N52 and keeping spawn/extensions empty.

## v0.78.8 — Continuous energy buying for RCL < 8 rooms

### Added

- `StrategyMarket.autoBuyLowRclEnergy()` keeps a competitive energy buy order
  on every owned room below RCL 8 while credits exceed 5,000,000. It targets
  300,000 stored energy per room and does not depend on `Memory.stats.buyEnergy`.

## v0.78.7 — Bootstrap harvester when hive energy is low

### Fixed

- Keeper spawning always used the room's full energy capacity to size the
  body, so a room like E53S21 with ~1,500 available energy could never afford
  the 3,650-energy full-size keeper, `spawnFailure` stayed set, and the second
  source had no harvester. Keeper body budget now shrinks to the room's
  current available energy (minimum 550), so low-energy rooms can bootstrap
  mining and recover instead of stalling.
- Keeper spawning now runs before worker/carrier spawns in the room economy
  pass; previously carriers consumed the empty hive's last spawn energy and
  the keeper (energy producer) could never spawn.
- `carrierManager` only reserves a tower-filling carrier when at least two
  free carriers exist; with a single free carrier the hive always wins, so a
  dead room cannot get stuck filling towers while spawn/extensions are empty.
- `carryEnergyAuto` can now drain terminal energy down to 0 when it is running
  as a hive-fill task (`allowStorage`), instead of always keeping a 50,000
  market reserve that empty hives cannot afford.
- Added a 150-energy `CARRY*2 + MOVE` bootstrap carrier when a room has no
  carriers, a hive deficit, and only 150–750 available energy, breaking the
  "no creep to move terminal energy, no energy to spawn a creep" deadlock.
- While a hive is in deficit with less than 2,500 available energy, normal
  worker, upgrader, and avgBusy-driven carrier spawns are paused; only keepers
  and the bootstrap/emergency carrier paths may spawn.
- RCL8 rooms now keep at least one upgrader whenever 2,000+ energy is
  available (previously they waited for 150,000 storage energy or
  `ticksToDowngrade < 5000`, which let controllers slide toward downgrade).
  Low-level rooms also spawn an upgrader when they have none and can afford
  the body, instead of waiting for large storage reserves.
- `spawnUpgrader` no longer aborts when the controller container is missing;
  it only aborts when both container and link are gone, so a room with a
  working upgrade link keeps its controller leveled (E53S21).

## v0.78.6 — Tower maintenance during hive deficit and emergency energy sharing

### Changed

- `carrierManager` now reserves one free carrier for tower filling even while
  the hive is in deficit, so towers no longer sit at 0 energy and ramparts
  decay while every carrier chases spawn/extension energy.
- `StrategyResourceBalance` can now send emergency energy from a room with
  terminal energy ≥ 20,000 and storage+terminal energy > 60,000 even when the
  old 150,000-total threshold is not met; this lets nearby rooms feed a room
  whose storage has collapsed (E53S21).

## v0.78.5 — Carrier count control and hive energy guard

### Changed

- Carrier spawn target is now dynamic for low-level rooms (RCL < 8, e.g.
  E53S21): base target is `ceil((sources + harvestEnergyKeepers) / 2)` with a
  minimum of 2 and maximum of 3; while `HiveNeedToFill` is true the target
  gets +1 (capped at 3). High-level rooms keep the original 7-carrier ceiling.
- Emergency/recovery/starved carrier spawns all respect the room target, so
  an empty hive no longer overshoots into too many carriers.
- Excess carriers are not force-recycled; the target only controls spawning,
  so over-target rooms naturally decay back to the target over the carrier
  lifespan.

### Fixed

- Hive energy dispatch remains the highest carrier priority, and the dynamic
  target always rises while `HiveNeedToFill` is true, so spawn/extension
  energy is protected during recovery.

## v0.78.4 — Hive energy recovery priority

### Fixed

- `HiveNeedToFill` compared `room.energyAvailable + room.hiveEnergySending`
  where the reservation counter starts `undefined`, so an empty hive with no
  in-flight `fillHive` task evaluated `NaN < capacity` as false and never
  requested energy. This was the root cause of the E53S21 starvation.
- `generatorFillHiveTask` now initializes the same per-tick reservation
  counter before adding to it.

### Changed

- `carrierManager` now treats hive (spawn/extension) energy as the highest
  carrier priority: when the hive has a deficit, free carriers are assigned
  `fillHive + carryEnergyAuto` first, and low-priority link/tower/lab dispatch
  is skipped until the deficit is covered by reservations. Free-carrier lists
  are recomputed after each dispatch group, fixing duplicate assignment to a
  carrier already given lab work.
- Starved hives with at most two carriers now bypass the `avgBusy` spawn
  threshold: below 2,500 room energy they spawn a small emergency carrier
  (`CARRY*10 + MOVE*5`, 750 energy) every 50 ticks, and at or above 2,500
  they spawn the normal full-size carrier every 25 ticks until the hive has
  enough carriers again.

## v0.78.3 — Tactical scan throttling and Memory churn reduction

### Performance

- Tower rooms no longer scan `FIND_HOSTILE_CREEPS` every tick: the tactical
  pass keeps its ~10-tick cadence, and the safe-mode check runs on a 3-tick
  staggered schedule. Hostile presence still forces a scan every tick.
- Rooms without towers skip the tower station pass entirely, and observed
  (non-owned) rooms skip lab/factory/tower passes.
- High-level economy planning runs every 7 ticks instead of 5 for normal rooms
  (MIN_CPU keeps 10); task dispatch and spawning tolerate the extra delay.
- `Room#my` / `Room#level` are cached per tick, and unknown room-property
  lookups no longer issue a useless `Game.getObjectById` through the structure
  cache prototype proxy.
- BetterMove's stuck-position tracker only writes `lastPos` / `dontPullMe` when
  the value actually changes, reducing per-tick Memory serialization churn.
- Keeper registration and duplicate-keeper cleanup write Memory only when the
  alive-creep list changed, and cleanup runs once per room economy pass instead
  of twice.
- Per-phase CPU samples are persisted on every profile tick instead of only
  when the 97-tick sampler and 20-tick health snapshot align (once per 1,940
  ticks), keeping `Memory.codeHealth.phases` actionable for online tuning.

### Changed

- Towers prioritize HEAL-armed hostiles so tanks under continuous healing can
  still be brought down; the healer is located once per room scan.

## v0.78.2 — Crash guards, memory leak, and config fixes

### Fixed

- `carryRes` passed `Math.min(undefined)` (NaN) to `withdraw` when a task had
  no `resCount`, leaving carriers stuck re-attempting the same task every tick.
- `trySpawnCarrier` read `room.storage[RESOURCE_ENERGY]` (missing `.store`), so
  the storage-has-energy spawn branch never fired.
- `harvestMineralOuterKeeper` dereferenced `mineral`/`container` out of scope
  after `goTo`, throwing `ReferenceError` on the tombstone-pickup branch.
- `unregisterStationUpgrade` reassigned a local instead of `source.creeps`,
  leaking dead upgrader ids into Memory.
- `upgrade()` popped its task on empty energy then kept executing against the
  wrong target; now returns immediately.
- Planner: `createRoads` flood-fill operator precedence, `computeRoom` null
  guard when `computeManor` fails, and a leaked module-global `objects` array.
- Combat (dormant by default): `flag._creeps` null guards, `maxBy` over an empty
  list, and `!range>N` operator-precedence dead branches.
- Market/resource: OPS auto-buy configured amount/min-hold for BATTERY instead
  of OPS, `" GH2O"` leading-space key, and a dead terminal-refill condition.


## v0.78.1 — Preserve manual upgrade flags

### Changed

- Stop hard-coding automatic creation of `upgrade_E53S21_3`. Existing upgrade
  flags remain untouched and continue to control upgrader counts normally.

## v0.78.0 — Carrier dispatch and terminal correctness

### Fixed

- Calculate Terminal transaction energy independently from the resource being
  sent, including the shared inventory constraint when sending energy itself.
- Cache each automatic carrier's selected source in its task so it no longer
  rescans and changes destination every tick; only the current tick's task
  registry is used for collision avoidance, removing stale `_carryClaim`
  Memory writes.
- Match carrier dispatch thresholds to actual creep capacity, count no source
  as no work, and size hive assignments from real carrier capacities.
- Stop manually mutating Screeps `Store` proxies in the newly added automatic
  carrier/worker branches, defer their follow-up task until the intent is
  visible next tick, and guard missing `carryRes` targets before reading them.
- Complete `OPERATE_STORAGE` tasks after success or a terminal error instead of
  leaving the Power Creep on a stale task.

## v0.77.0 — CPU, market, lab, and pillage overhaul

### Performance (CPU 25-27 → ~20, at limit; bucket stabilized)

- Market exec batch cadence 5 → 10 ticks per room; commodity deal scans,
  mineral auto-sell, and buy scans throttled to ~80 ticks per room with
  per-room staggering. `calcTransactionCost` unit cost cached permanently
  on `global` (previously recomputed per candidate order every exec).
- `StationLab.checkLabs` cached for 30 ticks (was per-tick `room.lab.filter`
  plus ~12 `getObjectById`); reaction state machine runs every 2 ticks.
- Main-room `harvestEnergyKeeper` moves straight to the container with
  `moveTo` instead of pushing `goToPop` task stacks every tick.
- Online telemetry (`Memory.codeHealth.phases.roomDetails`) identified
  E55S39 (3.64ms) and W33N55 (2.84ms) as the two hot rooms; both were
  StationLab.exec costs.

### Fixed

- Border crossing: recompute range after re-anchoring so a carrier that
  lands on the opposite exit waypoint advances instead of bouncing between
  the two rooms every tick.
- Pillage flags in foreign rooms now dispatch from the nearest owned room
  (`flag.memory.spawnRoom` claim, mirroring the har_ mechanism); the old
  code only scanned flags physically inside owned rooms.
- Pillage target selection ranks resources by the fixed `RES_PRIORITY_LIST`
  value order rather than market price (XGHO2 had no market history, so its
  fallback price lost to energy and kept hauling energy first).
- `autoBuy` removed its internal `(Game.time)%100==0` gate that never
  aligned with main.js's `shouldRun(100,19)` offset — mineral buying for lab
  feedstocks (X/H) had never executed, starving every lab reaction.
- `autoSellMineral` lists the full sellable amount on one order (buyers
  deal 3k at a time) instead of 3k-sized orders; spent (`remainingAmount=0`)
  and duplicate orders are cancelled; carriers keep refilling the terminal.
- Commodity deals require a premium over the historical average price
  (`Memory.marketSettings.dealPremium`, default 10%) instead of the
  cost-based minimum, avoiding dumping high-value goods like organism.

### Added

- Minerals are mined without the 200k stock cap; excess is auto-sold.
- `autoBuyMineral` accounts for lab reaction feedstocks (BOOST_RES_HOLD,
  capped 300k) and raises bids toward market history when labs starve.
- `autoBuyHighProfitComponents` buys expanded base feedstocks for
  commodities with `profitMargin >= 1000%` (default; configurable) into
  OPF factory rooms. Profit ranking is by margin, not level: level-5
  organism (+1694%)/machine (+1109%) lead, but level-5 essence (+431%)
  and level-4 hydraulics (+61%) trail level-3 frame (+232%).
- Outer-harvest carriers loot tombstone/drop energy within 8 tiles on
  their route (not just their own tile), so a new carrier can take over
  the haul left by a predecessor that died on the path.
- Outer-harvest keepers repair the container beneath them (below 95% hits,
  every 3 ticks) before transferring mined energy.

### Notes

- Factory level = the power creep's PWR_OPERATE_FACTORY (P19) skill level,
  unrelated to the PC name (P0-P9). Online: E55S31 (P4) is level 5 — the
  only room able to produce level-5 goods.

## v0.76.0 — Border waypoint index synchronization

### Fixed

- Persist the next cached-path index while advancing from a border point. The
  prior border fix moved the creep one tile but retained the old index, causing
  the following tick to return it to the border in a two-tile loop.

## v0.75.0 — Cached route border progression

### Fixed

- Force a carrier standing on an exact cached border waypoint to advance to
  the next cached point. This fixes road-builder tasks repeatedly targeting
  their own exit tile instead of entering the adjacent route tile.

## v0.74.0 — Exact cached-road movement

### Fixed

- External carriers now use `Creep.move` between adjacent cached road points,
  preventing `moveTo` from choosing parallel shortcuts. Displaced creeps first
  return to their nearest cached point; a short path search is a recovery-only
  fallback after repeated failed direct steps.

## v0.73.0 — Non-destructive external-road maintenance

### Fixed

- Remove the unused destructive external-road cleanup routine. Roads outside
  the cached route are neither repaired nor rebuilt and now decay naturally;
  only off-route construction sites are removed to preserve the global site
  quota.

## v0.72.0 — Persistent blueprint visual

### Fixed

- Render a `showBlueprint` flag every tick while it exists, instead of only on
  the auto-planner's 25-tick cadence. No visual or CPU work is performed
  without that explicit flag.

## v0.71.0 — External carrier delivery and road-build priority

### Fixed

- Keep ordinary `outerHarvestEnergyCarrier` units delivering energy to Storage
  while the dedicated WORK carrier repairs the external route.
- Use the cached external-road waypoints in both directions; ordinary movement
  is now a fallback only when that cached route is missing or blocked.
- Repair the nearest route-bound road construction site to completion before
  moving on; legacy non-WORK carriers caught in a repair task now resume
  delivery immediately.
- Once the last route site is complete, the WORK carrier delivers its remaining
  energy rather than making another empty repair shuttle.

## v0.70.0 — On-demand external road visual

### Added

- `Memory.visualOuterRoad` enables a temporary, persistent RoomVisual of one
  cached external route: cyan route, green source marker, amber destination,
  and ten-step labels. It auto-expires at `until`.

## v0.69.0 — Reachable external-road fallback

### Fixed

- If the blueprint-aware external route has no solution, retry once with
  Screeps' native obstacle matrix and cache that complete route. The fallback
  is used only for an otherwise unreachable storage endpoint.

## v0.68.0 — Sufficient external-route search budget

### Fixed

- Raise the one-time cached external-route search budget to 8,000 operations.
  The default 2,000 operations was returning an incomplete route at the home
  room entrance; no incomplete result is cached.

## v0.67.0 — Spawn-independent route refresh

### Fixed

- Refresh and validate an existing external-road path before checking Spawn
  availability. Local spawn pressure can no longer leave a broken cached road
  path untouched indefinitely.

## v0.66.0 — Complete external-road routes

### Fixed

- Reject cached PathFinder results that do not actually reach storage and
  invalidate the old incomplete route immediately.
- Treat unbuilt blueprint structures as very expensive rather than impassable
  while calculating external roads, so a route can enter the home room and
  reach storage without laying arbitrary roads.

## v0.65.0 — Full-load carrier pickups

### Fixed

- Source-container and external-mining carriers now withdraw only when the
  container holds strictly more energy than that creep's full carry capacity.
  Insufficient loads are left in place instead of triggering a partial trip.

## v0.64.0 — Fully reinforce fresh ramparts

### Fixed

- Keep a builder on its newly completed rampart until its carried energy is
  exhausted (or the rampart is full), rather than releasing it after one
  repair intent.

## v0.63.0 — Strict RCL blueprint tiers

### Fixed

- Restrict Extension construction to the first blueprint slots unlocked by
  the current RCL. Missing slots remain diagnostics, never a reason to place
  an Extension in a future-RCL position.
- Remove Extension construction sites outside the current RCL tier, including
  sites created by the prior fallback implementation.

## v0.62.0 — Immediate extension placement diagnostics

### Fixed

- Retry a missing Extension on every staggered high-level economy pass rather
  than waiting for its background construction time slot after an RCL upgrade.
- Record the latest extension site creation failure code, coordinate, and
  global construction-site count in compact `Memory.rooms[room].autoBuild`.
  A full account-wide site limit is now visible instead of failing silently.

## v0.61.0 — Deterministic construction and remote roads

### Fixed

- A remembered external source now launches its keeper and carrier directly
  without waiting for a new scout to restore vision. Scouts remain first-use
  discovery only.
- Restrict external road build/repair to the cached source-to-storage route
  and periodically remove off-route road construction sites in remote rooms.
- Retry extension placement every 150 ticks, count queued extension sites,
  and search all blueprint candidates so blocked early positions cannot leave
  a room permanently two extensions short.
- When a rampart construction site completes, keep that builder on a targeted
  repair task on the next tick, immediately lifting it above the 1-hit decay
  floor before ordinary maintenance resumes.

## v0.60.0 — Recoverable remote harvesting

### Fixed

- Treat a remote room without current vision as requiring its scoped scout,
  even when historical room Memory exists. This prevents a dead keeper from
  leaving an external source permanently idle after vision expires.
- Dispatch external harvesting before ordinary local staffing so a one-Spawn
  supply room can actually launch its scout, keeper, and road-capable carrier.
- Make legacy external road-builder tasks default to the source-to-storage
  direction. Their previous missing direction turned the cached route index
  into `NaN` and stranded road construction.
- Use source-station data for external defence tasks and safely handle a
  newly queued defender, preventing a null-memory error during hostile scans.

## v0.59.0 — Reliable mission Flag handoff

### Fixed

- Dispatch active PB queues before ordinary room staffing. A freshly idle
  Spawn now creates the waiting healer before optional workers can consume it.
- Give all newly-created Flag Memory a ten-tick visibility grace period.
  Deposit and dynamic combat Flags are now protected from the same delayed
  `createFlag` handoff race as Power Banks.
- Restore the normal conservative PB first-observation lifetime threshold to
  4,200 ticks after resolving the creation bug.

## v0.58.0 — Correct Power Bank Flag creation result

### Fixed

- Treat a visible newly-created PB Flag as success even when this shard's
  `createFlag` call returns `undefined`. The prior string-only check removed
  its mission Memory and explains the E50S42 discovery failure.

## v0.57.0 — Wider Power Bank launch window

### Changed

- Lower the first-observation PB lifetime threshold from 4,200 to 3,400
  ticks. This still reserves a 300-tick travel budget while accepting viable
  nearby 2M-hit banks such as E50S42.

## v0.56.0 — Durable Power Bank Flag handoff

### Fixed

- Keep a newly created Power Bank mission in a ten-tick pending handoff until
  its Flag is visible. This closes the delayed-Flag race where generic orphan
  cleanup could erase a valid PB mission immediately after discovery.

## v0.55.0 — Compact persistent diagnostics

### Optimized

- Retain long-term room CPU telemetry only for owned rooms. One-tick Observer
  vision no longer accumulates remote-room timing records in Memory.
- Prune legacy remote CPU timing records periodically and expire stale error
  stacks/counters after 5,000 ticks, while preserving current diagnostics.
- Record one compact PB mission decision per observed target, including its
  remaining lifetime and selected spawn room, so rejected targets are
  diagnosable without retaining scan histories.

## v0.54.0 — Sparse near-cap rampart maintenance

### Optimized

- Near the RCL8 300M rampart target, maintain only one repair Worker and let
  it expire once the threshold is reached. Two Workers are allowed only when
  the weakest defense falls below 60% of its target.
- Construction staffing now grows with site count: one for small batches, two
  after five sites, and three only after ten sites.

## v0.53.0 — Bounded rampart repair staffing

### Optimized

- Cap background construction and rampart-repair Workers at three per room.
  Repair staffing now scales only from one to three at meaningful energy
  thresholds, preventing large storage reserves from monopolizing Spawns and
  creep CPU.

## v0.52.0 — PB target task snapshots

### Fixed

- Build explicit, immutable attacker/healer task data from the PB flag instead
  of enumerating its transient Memory proxy. New PB pairs always retain their
  flag name, target ID, and destination room after boosting.

## v0.51.0 — PB mission validation

### Fixed

- Reject stale Power Bank flags lacking a target ID, amount, or expiry before
  they enter the spawn queue. This prevents an obsolete Observer record from
  creating a lone attacker with no valid Power Bank target.

## v0.50.0 — Persistent PB pair queue

### Fixed

- Store the pending attacker/healer pair directly on its Power Bank mission
  flag. This preserves the second half of a pair until a Spawn becomes free.

## v0.49.0 — Synchronized PB attacker/healer dispatch

### Fixed

- Dispatch PB queues every tick. Two idle Spawns launch attacker and healer in
  the same tick; a single Spawn launches the second half on the next tick.

## v0.48.0 — Persistent PB direct-queue state

### Fixed

- Store PB direct spawn queues and per-mission cooldowns in ordinary Memory,
  not `Game` globals, so the throttle remains effective across runtime resets.

## v0.47.0 — Flag-free Power Bank team spawning

### Fixed

- Power Bank attack/heal pairs no longer create `spawnTeam` flags. They use a
  PB-local runtime queue and direct spawn dispatch, removing the Flag Memory
  reset path responsible for repeated invalid-team logs.

## v0.46.0 — PB queue cache independent of Flag Memory

### Fixed

- Moved short-lived PB spawn queues to a tick-persistent `Game` cache and
  added a per-PB respawn cooldown. This stops repeated empty `spawnTeam`
  creation even when the game resets the flag's Memory object.

## v0.45.0 — Durable Power Bank team queues

### Fixed

- Store Power Bank spawn queues in a dedicated Memory map and let the generic
  spawn-team worker read it when Screeps exposes an empty flag Memory object.
  This prevents the PB queue from being mistaken for an invalid manual flag.

## v0.44.0 — Reliable Power Bank spawn-team handoff

### Fixed

- Fixed repeated `Removing invalid spawnTeam flag` logs from Power Bank rooms.
  New PB queues are retained briefly outside `Memory.flags` and attached when
  their newly created flag is visible, preventing orphan cleanup from erasing
  `spawnList` during the creation boundary.

## v0.43.0 — Remove Deposit-triggered RaL combat

### Fixed

- Removed the legacy Deposit hostile-response code that created `raL3`/`raL4`
  combat flags, including the obsolete `raL3_E49S31_1` experiment.
- Orphaned RaL creeps now retire safely when their control flag is removed.
- Power Bank attack and hauling logic remains enabled and independent.

## v0.42.0 — Stable room CPU display and combat queue back-pressure

### Optimized

- Dashboard room CPU now shows the persisted sampled average rather than a
  single profiling tick that can exaggerate transient pathing spikes.
- A persistent `r4` combat flag now waits for its existing spawn queue before
  requesting another squad, preventing queue accumulation when spawning stalls.

### Maintenance

- Removed obsolete claim diagnostic snapshots from live Memory; active claim
  operation state, room state, creeps, market data, and CPU telemetry remain.

## v0.41.0 — Bounded combat spawn queues

### Fixed

- Added a creation timestamp and a bounded 2,000-tick lifetime to every combat
  spawn-team request, preventing blocked queues from becoming permanent CPU work.
- Made RaL combat spawning honour `Memory.cpuFeatures.combat`, so the emergency
  combat pause stops both team execution and new combat spawn requests.

## v0.40.0 — Safe spawn-team validation

### Fixed

- Validate the `spawnList` contract before combat spawn-team logic reads it.
  Invalid legacy or manually created `spawnTeam` flags are logged once and
  removed instead of throwing every tick and draining the CPU bucket.

## v0.39.0 — Staggered optional CPU scheduling

### Optimized

- Move market auto-buy, automatic planning, and room visuals onto separate tick
  offsets so their periodic peaks no longer coincide every 100 ticks.
- Sample detailed module CPU every 97 ticks. The prime interval rotates across
  normal task schedules and produces representative long-term averages instead
  of repeatedly measuring the same worst-case tick.
- Keep market room batches and auto-buy independently scheduled so moving the
  low-frequency order scan cannot accidentally disable it.

## v0.38.0 — Full production gates and persistent CPU profiling

### Added

- Persist low-frequency CPU profiles for loop phases, creep roles, and owned
  rooms in `Memory.codeHealth.moduleCpu`, including average, maximum, latest
  sample, and sample count.
- Include cross-shard `afterWork` serialization in the measured phase costs.

### Optimized

- Write `InterShardMemory` only when requests or acknowledgements actually
  changed instead of serializing and publishing identical data every tick.

### Fixed

- Reject unknown cross-shard mission handlers without throwing and guard
  optional callbacks.
- Safely initialize local cross-shard data when a request is queued before the
  manager has run in the current tick.

## v0.37.0 — Unique signs and highway harvesting

### Added

- Restore Power Bank discovery, mission creation, attack/heal teams, and power
  carriers behind `Memory.cpuFeatures.powerBank`.
- Allow PB-only spawn teams to run independently when the general combat
  feature is disabled.

### Changed

- Replace controller signs with sixteen author-free poetic lines and persist a
  unique assignment for every currently owned room. More than sixteen rooms
  receive a room-name suffix so uniqueness remains guaranteed.
- Keep Deposit and Power Bank room strategies dormant unless matching mission
  flags exist; Observer scans use the same online feature gates.

### Fixed

- Guard missing PB targets, flags, attackers, healers, and carrier-heal targets.
- Avoid stale PB mission Memory when flag creation fails and only advance team
  counters after a spawn-team flag was created successfully.
- Dispatch remote Deposit and PB flags through the spawn room encoded in their
  names instead of the remote room containing the flag; index this mapping once
  per tick to avoid repeated scans.

## v0.36.0 — Full planner, fixed upgrader positions, poetic signs

### Changed

- Allow the complete automatic-planning pipeline whenever the feature is
  enabled and the CPU bucket is at least 6000. The manual planner dispatcher
  remains staggered at 25 ticks; low-level blueprint checks run every 150 ticks
  and high-level construction checks every 600 ticks.
- Record planner CPU cost in `Memory.codeHealth.autoPlanner` (`last`, `average`,
  `max`, `samples`, and `lastTick`).
- Give every controller upgrader a persistent, independently reserved walkable
  position within range three. Keeper positions prefer access to the controller
  link or container.
- Add sixteen short Chinese and English poetry signatures. Each owned room
  deterministically selects one and is re-signed once by a nearby upgrader or
  worker before normal work resumes.

## v0.20.0 — GCL room restoration

### Added

- Restore `strategy_GCLRoom` as the explicit opt-in
  `Memory.cpuFeatures.GCLRoom` feature.

### Optimized

- Require both the feature switch and a room-local `GCLRoom` flag before the
  specialized room strategy can replace normal room execution.

## v0.19.0 — Opt-in Deposit restoration

### Added

- Restore `strategy_deposits` as the explicit opt-in
  `Memory.cpuFeatures.deposits` feature; observer scans and room execution share
  the same gate.

### Fixed

- Prevent an undeclared combat-flag global and guard removed Deposit flags and
  absent transfer targets.
- Avoid creating stale `Memory.flags` entries before a suitable spawn room and
  acceptable cooldown are known.

## v0.18.0 — Cross-shard strategies

### Added

- Restore trade and claim cross-shard strategies behind separate explicit
  opt-ins, both additionally requiring the cross-shard manager switch.

### Optimized

- Reduce inventory publication from every 163 ticks to every 1,000 ticks and
  price only resources actually present in owned-room storage.

### Fixed

- Remove accidental `String` fields from cross-shard spawn missions, stop work
  after completed flags are removed, and defer claim blueprints below 9500
  bucket.

## v0.17.0 — Cross-shard foundation

### Added

- Restore `manager_missions` and `manager_crossShard` as the opt-in
  `Memory.cpuFeatures.crossShard` foundation.

### Fixed

- Stop shadowing the official `InterShardMemory` object and remove the old
  unconditional early returns that made the manager inert.
- Parse empty/corrupt remote payloads safely, batch request serialization in
  `afterWork`, and ignore unknown local mission handlers without throwing.
- Fix the leaked global variable in `sendRes`.

## v0.16.0 — Dormant flag utilities

### Added

- Restore `strategy_cleanBuild`, `strategy_blockRoom`, and `strategy_pillage`
  behind independent feature switches and active flag gates.

### Fixed

- Guard removed block-room flags, absent pillage storage, empty last-position
  state, and missing clean-build worker counts.
- Remove per-tick block-room registration logging and avoid sorting cached flag
  objects unnecessarily.

## v0.15.0 — Flag-gated claim restoration

### Added

- Restore `strategy_claim` behind `Memory.cpuFeatures.claim` and an active
  `claim` flag prefix.

### Fixed

- Guard empty scouter tasks, select claimers by their target flag, and stop
  processing immediately after a completed claim flag is removed.
- Defer the expensive first room blueprint until the CPU bucket exceeds 9500.

## v0.14.0 — Planner foundation

### Added

- Restore `helper_visual`, `manager_planner`, and `manager_autoPlanner` as
  opt-in dependencies for later claim and combat modules.

### Optimized

- Gate automatic planning calls in low/high-level room strategies and raL
  visuals behind their feature switches, leaving both at zero runtime work
  until explicitly enabled.
- Skip tower-damage visualization safely until `war_cache` is restored.

## v0.13.0 — Opt-in market restoration

### Added

- Restore `strategy_marketPrice` and `strategy_market` as an explicit opt-in
  feature (`Memory.cpuFeatures.market = true`).

### Optimized

- Remove the full market-price calculation from script initialization.
- Cache market history for 1,000 ticks, commodity sell prices for 1,000 ticks,
  and order lists for 20 ticks.
- Spread the twelve-room market pass across four five-tick batches.

### Fixed

- Consume the `commodities` field returned by profit analysis instead of
  treating the wrapper object as the commodity map.
- Suppress the large profit-analysis HTML unless explicitly requested.

## v0.12.0 — Flag-gated scouter restoration

### Added

- Restore `strategy_scouter` behind `Memory.cpuFeatures.scouter`.
- Add `ManagerFlags.hasPrefix()` so dormant flag-driven modules can avoid
  entering their strategy functions on ordinary ticks.

### Fixed

- Safely handle a `moveto` flag being removed while its scouter is alive.

## v0.11.0 — Remote harvesting restoration

### Added

- Restore `strategy_outerHarvest` behind
  `Memory.cpuFeatures.outerHarvest`; existing `stopRemote` flags still take
  precedence.

### Optimized

- Return immediately in rooms with no `har` flags and process the cached flag
  list only once per scheduling pass.
- Guard scouter, reserver and defender task inspection against empty tasks.

## v0.10.0 — Observer restoration

### Added

- Restore `station_observer` behind `Memory.cpuFeatures.observer` and keep it
  enabled by default outside emergency low-CPU mode.
- Add a shared optional-feature gate so later modules can be disabled without
  another code upload.

### Fixed

- Allow observer scans to run before Deposit and Power Bank strategies are
  restored. Missing strategies are skipped, so PB missions remain paused.
- Initialize remote-room observer memory defensively.

## v0.9.0 — Adaptive 20 CPU scheduling

### Optimized

- Spread high-level room economy and spawn planning over five ticks instead of
  three; tower defense, labs, factories and Power Creeps remain independent.
- When the CPU bucket drops below 9800, stagger only safe RCL8 upgrader ticks.
  Controllers below 20,000 downgrade ticks bypass the throttle immediately.
- Reduce detailed per-room/per-role profiling from every 20 ticks to every 100
  ticks while retaining lightweight health reporting every 20 ticks.

## v0.8.0 — Movement instrumentation control

### Optimized

- Disable BetterMove's per-call CPU analyzer by default. It previously called
  `Game.cpu.getUsed()` before and after every `moveTo`, plus during cache lookup.
- Keep the analyzer available for short diagnostic sessions with
  `BetterMove.setCpuStats(true)` without charging normal gameplay for profiling.

## v0.7.0 — Active raL creep strategy

### Added

- Restore `team_raL1`, covering the active `raL3_E49S31_1` flag and its creep
  task handler. Cross-shard variants remain paused while their manager is off.

### Fixed

- Keep construction-site state local to the raL task and guard the optional
  visual helper.
- Ensure `room.flags()` returns an empty array in rooms with no flags, fixing a
  resource-balancing exception introduced by the room index refactor.
- Record low-frequency CPU phase timings in `Memory.codeHealth.phases` so
  optimization work targets measured runtime costs.
- On profiling ticks, break room CPU down by room name and unit-task CPU down
  by creep role.

## v0.6.0 — Per-tick room indexes

### Optimized

- Build the global flag-prefix map during the existing flag initialization
  pass instead of scanning all flags again on first use.
- Index room flags by their actual position rather than assuming the second
  name segment is always a room name.
- Reuse the per-room flag cache in the room manager instead of repeatedly
  calling `room.find(FIND_FLAGS)`.
- Correct undefined cache initialization for room creep and flag lists.
- Cache room, creep, and Power Creep arrays once per tick for reuse across the
  main lifecycle.
- Remove the redundant full `JSON.stringify(Memory)`/`RawMemory.set` pass every
  127 ticks; the runtime already persists the assigned parsed Memory object.
- Reuse the global Memory cache only across consecutive ticks, falling back to
  the runtime Memory object after a tick gap.
- Execute creep, Power Creep, room, and market batches through one guarded loop
  per group instead of allocating a new try/catch closure for every object.

## v0.5.1 — Tower idle CPU reduction

### Optimized

- Run peaceful tower repairs every three ticks instead of every tick; hostile
  rooms still attack every tick.
- Sort repair targets by damage ratio and never issue an attack with an
  undefined random target.

## v0.5.0 — Factory economy loop

### Added

- Restore `station_factory` for factory carry tasks, energy compression and
  decompression, base commodities, powered commodities, and OPF integration.

### Optimized

- Skip factory dispatch in rooms without a factory.
- Guard stale Power Creep room assignments before reading the room name.

## v0.4.0 — Core lab and boost tasks

### Added

- Restore `station_lab`, which provides the existing `boostCreepBodyPart` task
  handler and the boost/unboost task generators used by room spawning logic.
- Resume lab filling, clearing, reactions, and boost allocation in owned rooms.

### Optimized

- Skip the lab subsystem entirely in rooms with no labs.
- Correct the controller-level active-lab capacity check.
- Add a core task dependency audit and ignore null entries when composing task
  arrays, preventing one unavailable target from corrupting a creep task stack.
- Record a lightweight `Memory.codeHealth` snapshot every 20 ticks with the
  recent average CPU, bucket, unit counts, and missing live task handlers.
- Preserve the most recent caught error and tick in `Memory.codeHealth`.

## v0.3.1 — Power Creep task-target hotfix

### Fixed

- Return the storage object from `needOpStorage` instead of boolean `true`, so
  `UtilsTask.task` receives a valid target.
- Build task room names from `RoomPosition.roomName` and report invalid targets
  explicitly, including the affected task name.

## v0.3.0 — Storage and terminal balancing

### Added

- Restore `strategy_resourceBalance` to keep terminal target stocks balanced,
  redistribute shortages, and evacuate resources from nearly full storages.

### Optimized

- Keep the existing staggered ten-tick schedule for per-room work.
- Use total storage free capacity for fullness decisions rather than a
  resource-specific capacity query.
- Skip factory commodity balancing until the factory module and its tables are
  deliberately restored.

## v0.2.0 — Power Creep survival profile

### Added

- Restore `strategy_factoryPowerCreep` as the only new runtime module. It runs
  every three ticks and keeps renewal, storage capacity, extension filling,
  source regeneration, Power Spawn operation, and mineral regeneration active.

### Fixed

- Spawn a dead Power Creep only after `spawnCooldownTime` has elapsed; the old
  comparison prevented respawning once the cooldown was actually over.
- Refresh `PWR_OPERATE_STORAGE` when its effect is absent or below 100 ticks,
  instead of retrying while a long effect was active.
- Skip factory operation safely while `station_factory` remains disabled.

## v0.1.1 — Shard-name startup hotfix

### Fixed

- Initialize `LOCAL_SHARD_NAME` in `main_mount` so creep initialization and
  high-level worker spawning run without loading the costly cross-shard module.

## v0.1.0 — CPU bootstrap profile

### Changed

- Reworked `helper_cpuUsed` into a five-tick, 600-sample ring buffer. It no
  longer appends two values every tick or slices 20,000-element arrays.
- Enter `MIN_CPU` automatically below a bucket of 2,000, while retaining the
  existing `Memory.mincpu` manual override.
- Throttled market work to once every five ticks. Auto-planning and visuals
  are disabled by default and can be enabled with `Memory.cpuFeatures`.
- Made the entry point and room manager skip unloaded optional modules rather
  than throwing errors on every tick.

### Bootstrap deployment profile

- `deploy/core-modules.json` defines the first upload payload: 32 survival
  modules (entry point, mining, hauling, spawning, upgrading, and tower
  defense) plus their required helpers.
- Removed 568,248 source characters from this first payload. Market, combat,
  cross-shard coordination, remote operations, deposits, power banks,
  observers, planners, factory production, lab production, visuals, and
  team-control modules remain local and are not loaded.
- High-level worker logic now falls back to unboosted workers when Lab support
  is intentionally absent, and skips Factory/autoplanner work when unavailable.
- Existing creep tasks whose implementation belongs to an omitted optional
  module are paused without throwing every tick. They remain in Memory so the
  matching module can be restored before the operation is resumed.

### Deployment status

- Power Bank tasks were explicitly cleared before deploying the bootstrap
  profile. Power Bank automation remains disabled.

### Validation

- `node test/core-profile.test.cjs`
- `node --check` for every JavaScript module in the core manifest (the
  PriorityQueue WASM module is verified as a binary module and intentionally
  excluded from JavaScript parsing).

### Enable optional work deliberately

After its module group has been uploaded and its `require` restored, enable a
feature with `Memory.cpuFeatures.<name> = true`; disable it with `false`.
Current feature switches are `market`, `autoPlanner`, and `visual`.
## v0.21.0 — Advanced combat package

### Added

- Restored the damage, cache, team core/control/flag, attack-room, defense,
  Power Creep operator, L2 attack, and highway-defense modules as one
  dependency-complete package.
- Added the explicit `Memory.cpuFeatures.combat` opt-in. Every combat
  dispatcher also requires a matching active flag, keeping idle CPU cost low.

### Fixed

- Guarded missing Power Creeps, unregistered defense teams, and absent highway
  targets instead of throwing during combat ticks.
- Corrected highway defender range checks and task creation to use the actual
  flag rather than an undefined variable.
- Applied the visual feature gate inside drawing helpers so combat code cannot
  accidentally spend CPU on visuals while visuals are disabled.
## v0.22.0 — Room and movement hot paths

### Added

- Added an on-demand colored console dashboard. Run `dash()` for the owned-room
  overview or `dash("ROOM")` for resource, role, and current-task details. It
  is never called by the tick loop and therefore has no ongoing CPU cost.

### Changed

- Reused the tower hostile scan for advanced defense detection instead of
  scanning every owned room again on every tick.
- Selected one damaged friendly target per room for tower healing rather than
  repeating two closest-target searches for every tower.
- Replaced carrier hive-target `findClosestByPath` calls with range selection
  over the cached spawn/extension arrays; BetterMove still handles routing.
- Suppressed legacy `visualizePathStyle` options inside BetterMove whenever
  the global visual feature is disabled.
- Increased staggered full room/station discovery from 31 to 61 ticks to
  reduce periodic room-management spikes while retaining prompt recognition
  of completed structures.
## v0.23.0 — Tactical query and target caching

### Added

- Expanded `dash("ROOM")` with a per-creep task table showing role, TTL,
  current task, target, and carried capacity for stalled-task diagnosis.

### Changed

- Added per-tick hostile creep/structure caches on visible Room objects and
  shared them across safe-mode, tower, advanced-defense, and team calculations.
- Preserved immediate safe-mode checks while removing duplicate hostile scans
  from downstream tower and combat logic.
- Reused hostile and tower lists across every member of a combat team during
  incoming-damage evaluation.
- Reworked highway-defense target selection to use one room scan and cheap
  range selection, and removed a duplicate PathFinder call used only for logs.
- Added a three-tick attack-room target cache so active attackers do not repeat
  up to seven `findClosestByPath` searches every tick.
## v0.23.1 — Room cache-key hotfix

### Fixed

- Renamed tactical Room cache fields with a project-specific prefix so they
  cannot collide with Screeps engine internals.
## v0.23.2 — Room Proxy compatibility hotfix

### Fixed

- Validate tactical cache values as arrays because the legacy structure-cache
  Proxy returns `null`, rather than `undefined`, for unknown Room fields.
## v0.24.0 — Compact interactive console dashboard

### Changed

- Reduced the default `dash()` overview from twelve columns to eight; hover a
  room name to see terminal, Power, OPS, role, and task summaries.
- Moved per-creep task rows and complete resource lists in `dash("ROOM")` into
  collapsed sections that can be expanded independently.
- Added task tooltips with the full target, position, and registration handler,
  while truncating long IDs in the visible table.
## v0.25.0 — Combat spatial and target reuse

### Fixed

- Switched the console dashboard to `console.logUnsafe`, the explicit rich
  output API required after Screeps began escaping HTML in `console.log`.
  Dynamic room, creep, task, and resource values remain HTML-escaped.
- Limited resource enumeration to own Store keys so prototype helper methods
  no longer appear as `NaN` resource rows.

### Changed

- Added a per-tick all-structure Room query cache and reused it in tower-damage,
  rampart-area, permit-area, and combat CostMatrix generation.
- Limited `WarCache.getRoomStructures` to one visible-room scan per tick even
  when several teams or path searches request the same room.
- Added three-tick selected-target caches to raL1 and atkL2 combat creeps while
  preserving explicit console target overrides and all existing priorities.
## v0.26.0 — Persistent CPU telemetry and smooth surplus use

### Added

- Added persistent per-tick CPU totals plus 100-tick buckets for exact
  since-version, approximately 1000-tick, and approximately 10000-tick
  averages. Statistics include peaks, over-limit ticks, and bucket delta.
- Exposed the uploaded/restored/excluded module profile to the on-demand
  console dashboard.
- Replaced unreliable hover-only dashboard details with native click-to-expand
  room, task, resource, and module sections.

### Changed

- Added a two-tick upgrader interval between bucket 9800 and 9950, smoothing
  the previous jump from one-third speed directly to full speed.

## v0.27.0 — Room manager and runtime cleanup

### Changed

- Reorganized room-management scheduling with descriptive constants and
  method names, while retaining compatibility aliases for older console code.
- Standardized the transient spawn-failure property and cross-shard strategy
  global; legacy public names remain as aliases during staged deployment.
- Added an explicit `dash.help` hint for correct console invocation.

### Optimized

- Removed the unused account-specific tick dispatcher, obsolete manual Power
  Creep routine, and historical debug blocks from the production runtime.
- Execute wake tasks without allocating a Lodash key/value array and calculate
  each room's scheduling hash only once per tick.

### Fixed

- Clear the first refreshed room's movement cache after a script reload as
  originally intended, rather than losing the bootstrap flag too early.
- Corrected `spawnFailue` and `setChangeFindClostestByPath` spellings while
  preserving the latter as a compatibility alias.
- Route resource reports, CPU charts, and commodity-profit HTML through
  `console.logUnsafe`, with readable text fallbacks on older servers.
- Correct empty Store SVG percentages and size each resource background bar
  to its requested width.

## v0.28.0 — Unit-management allocation cleanup

### Added

- Add a central escaped rich-text logger that standardizes all ordinary
  `console.log` output as green `INFO`, yellow `WARNING`, or red `ERROR` lines.
- Highlight Screeps resource names with their mineral/commodity colors while
  leaving explicit dashboards and charts on their raw rich-output path.

### Optimized

- Reuse one filtered alive-PowerCreep list across initialization, room-power
  checks, and OPS generation instead of rebuilding it for each pass.
- Merge live-Creep validation and room grouping into one traversal and replace
  the temporary Lodash group-key array with a direct object iteration.
- Cache main-room, station, body-part, and free-capacity values inside the two
  highest-cost upgrader/harvester task handlers.

### Fixed

- Replace an accidental bitwise `&` in upgrader movement throttling with the
  intended short-circuit boolean condition.
- Remove the duplicate `Creep.prototype.headTask` definition.

## v0.29.0 — Safe claim operations

### Added

- Allow a claim flag to pin its spawning room through
  `flag.memory.spawnRoom`, keeping long-range expansion on an audited route.
- Persist manually excluded BetterMove rooms in
  `Memory.betterMoveAvoidRooms` so route safety survives script reloads.

### Fixed

- Extend clean-build workers to dismantle inactive hostile spawns and other
  damageable hostile structures that block construction in a newly claimed
  room.
- Keep cleanup flags until the target controller is owned and hostile
  structures are actually gone.

## v0.30.0 — Integrated claim cleanup

### Changed

- Replace the separate long-lived clean-build flag for expansion with one
  bounded 5 WORK / 5 CARRY / 5 MOVE claim cleaner spawned by the claim
  strategy only when hostile structures are visible.
- After dismantling the old structure and gaining controller ownership, the
  cleaner automatically becomes a normal bootstrap worker in the new room.

## v0.31.0 — Automatic claim bootstrap

### Added

- Keep the claim operation active after controller ownership and immediately
  create the spawn, extension, and source-container construction sites allowed
  by the current RCL from the saved room blueprint.
- Complete the expansion as one workflow: scout, plan, claim, dismantle old
  structures, create bootstrap sites, and reuse the cleaner as a local worker.

### Optimized

- Cache the current hostile structure ID and use a range lookup only when the
  target changes, avoiding a full `findClosestByPath` search on every cleanup
  tick.

### Fixed

- Allow RCL1 workers to build the first spawn construction site instead of
  always upgrading the controller until RCL2.

## v0.32.0 — Observer-assisted claiming

### Added

- Let claim operations automatically select an owned Observer within its
  10-room range and request priority vision for the target room.
- Refresh target-room stations and generate the blueprint directly from the
  Observer visibility tick, avoiding a manual console observation step.

### Optimized

- Keep claim observations in a separate priority queue so ordinary highway
  scans cannot overwrite them, while issuing at most one Observer intent per
  room and tick.
- Run the claim strategy on its normal three-tick cadence, with an additional
  pass only on the exact priority-vision tick.
- Spawn the short-lived claimer before the reusable cleanup worker when both
  are missing from a long-range expansion.

## v0.33.0 — Claim safety audit and persistent diagnostics

### Added

- Persist a bounded state history and latest room snapshot under
  `Memory.claimOperations[roomName]`; inspect it with `claimLog("E53S21")`.
- Record observation, scouting, planning, claiming, cleanup, first-spawn
  construction, completion, and blocking states without unbounded Memory use.

### Fixed

- Count only `FIND_MY_SPAWNS` when selecting a spawn room or completing an
  expansion, so an old hostile spawn can never satisfy the operation.
- Dismantle every non-blueprint structure that blocks the new layout, while
  retaining ownerless roads, containers, and walls already used by the saved
  blueprint.
- Create only the first spawn site while the room is spawnless; secondary
  extension and container sites are added after that spawn exists, ensuring
  bootstrap workers cannot choose lower-priority construction first.
- Spawn the reusable cleaner/bootstrap worker even in an already-empty target
  room, guaranteeing that the first spawn has a local builder after claiming.

## v0.34.0 — Low-RCL blueprint construction recovery

### Fixed

- Treat construction from an already saved room blueprint as essential
  low-level room maintenance rather than an optional auto-planning feature.
- RCL1–3 rooms now continue creating their allowed spawn, extension,
  container, tower, storage, and road sites on the staggered 150-tick cadence
  even when expensive planner computation and visuals remain disabled.

## v0.35.0 — Interactive reports and commodity economics

### Added

- Add local pointer/click tooltips to `dash()` and `dash("ROOM")`, matching the
  interaction model that already works in `HelperRoomResource.showAllRes()`.
- Add a cached deposit-commodity economics engine that recursively expands
  every level of the factory reaction path into base deposits, minerals,
  energy, and per-level factory OPS costs.
- Persist a compact ranked result in `Memory.marketCommodityAnalysis` and
  expose exact per-resource details through
  `StrategyMarketPrice.getCommodityAnalysis(resourceType)`.

### Changed

- Replace the room-resource ECharts/CDN hover dependency with a self-contained
  console tooltip, avoiding CSP, network, and external `eval` failures.
- Select up to two profitable level-1+ commodities per deposit series for
  automatic sales, using a configurable minimum margin (default 15%).
- Evaluate current buy orders after transaction-energy cost and use bounded
  100–10,000 unit deals; never deal with our own order or below reaction cost.
- Cache full reaction-chain analysis for 5,000 ticks and derive all market
  prices from one weighted history snapshot instead of one history request per
  commodity.

### CPU safety

- Auto-planning may be enabled, but runs only with bucket at least 6,000 and a
  recent 1,000-tick average below 95% of the account CPU limit. Without an
  `autoBlueprint`, `saveBlueprint`, or `showBlueprint` flag its scheduled pass
  is effectively a no-op.
