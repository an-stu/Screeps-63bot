
/**
 * 外矿防守爬的轮换参数。
 *
 * REPLACE_TTL：最老的防守爬剩余寿命低于这个值时，派一只接替，保证防守不断档。
 * 需要覆盖「生成时间（50 部件约 150 tick）+ boost 搬运（约 50~100 tick）+ 行军到外矿房（约 50 tick）」，
 * 取 250 比较稳妥。
 * TARGET_CNT：中间九房（Source Keeper / invader 房）的常驻防守爬数量。轮换时会有两只同时在场。
 */
const OUTER_DEFENSE_REPLACE_TTL = 250;
const OUTER_DEFENSE_TARGET_CNT = 2;
/** 中九房守军最低满编容量：22A/3H/25M 实际造价 3760，按 4200 预算门槛（RCL7 容量 5600 起）。 */
const OUTER_KEEPER_DEFENSE_CAPACITY = 4200;
/**
 * 防守爬生成耗时（tick）：50 部件 × 3。
 * 接替兵的提前量至少要覆盖它 + 行军时间，见 outerDefenseReplaceLead。
 */
const OUTER_DEFENSE_SPAWN_TICKS = 150;
/** 接替兵提前量的缓冲（tick），见 outerDefenseReplaceLead */
const OUTER_DEFENSE_REPLACE_MARGIN = 10;
/**
 * 接替兵「重叠期」（tick）：新兵要比老兵**早这么多**站到岗位上。
 *
 * 只按「生成 + 行军」派兵，新兵恰好赶在老兵死的那一刻到 —— 余量为零，
 * 出生队列排一下、或者路上比 1 格/tick 慢一点，就出现**防守空档**，
 * 而空档期正是 keeper 打死我们矿工的时候。
 *
 * 留出重叠期就得到一条硬保证：新兵到位后老兵才死，该组**任何时刻都有防守爬**。
 * 溢出期间同组两只 defenseGroup 会被分组逻辑摊到两组，等于两侧临时都有覆盖。
 */
const OUTER_DEFENSE_REPLACE_OVERLAP = 100;
/** 拿不到路线缓存时的行军时间保守估计（tick） */
const OUTER_DEFENSE_TRAVEL_FALLBACK = 150;
/** keeper 撤离触发距离：敌对爬进入该半径且无防守爬接战就撤（Overmind flee 语义） */
const OUTER_KEEPER_FLEE_RANGE = 4;
/** 已进入撤离状态后的脱离距离：Keeper 射程 3，留足余量并不因边界抖动立刻回矿。 */
const OUTER_KEEPER_FLEE_LATCH_RANGE = 6;
/**
 * 外矿撤退政策（用户 2026-11-26 / 2026-11-29）：
 *  · 任何 Invader 在场 ⇒ 所有采运爬撤到矿区房外等待，defenser 留场清理；
 *  · 有视野 ⇒ 直接按 Invader 数量判断，看到 0 立刻解除；
 *  · 无视野 ⇒ 按最后一次看到时 Invader 的剩余寿命（ticksToLive）推算自然
 *    死亡时间，超时自动解除；不打它们也会自然老死，不能无限停矿。
 */
const OUTER_INVADER_LIFE_FALLBACK = 1500;
const OUTER_INVADER_EXPIRE_MARGIN = 30;
const OUTER_INVADER_DUO_INTEL_TTL = 250;
/**
 * 矿区内撤退时优先沿缓存路回主房（例如 E48S29 → E48S30）。
 *
 * 旧逻辑按「离 hunter 最远的边界」选出口：E48S29 四个出口里北/西边界离
 * 怪更远，但那条路会把爬从东侧矿区带回怪物群，反而越走越近。缓存路是
 * 已知可走、且通向主房的路，只要前方这一段没有敌对爬就优先走它。
 */
const OUTER_RETREAT_ROUTE_LOOKAHEAD = 8;
const OUTER_RETREAT_ROUTE_DANGER = 4;
/** 外矿 container 异物巡检间隔（tick）：低频扫描，避免每 pass 扫全量容器。 */
const OUTER_CONTAINER_CLEAN_INTERVAL = 1000;
/**
 * 无威胁的普通矿房，防守爬安静多少 tick 后退役（回收成能量）。
 *
 * 实测（2026-11-21 shard2 E52S29）：`outerInvaderSeen={n:0}`、`outerLairCount=0`，
 * 却长期站着 2 只防守爬 —— 没有窝就没有岗位（outerDefensePosts 为空），
 * 它们只会原地站到 ttl 耗尽，还白占编制与 CPU。300 tick ≈ 16 分钟安静期。
 */
const OUTER_DEFENDER_IDLE_RECYCLE = 300;
/**
 * 「我方矿工站位」的寻路代价：**只有源旁的容器/容器工地那一格**（keeper 站桩位）。
 *
 * 为什么要抬高：矿点旁的 container 在代价矩阵里是最低代价 1（为了让寻路复用已有路），
 * 结果**外矿路线会特意从主房 keeper 的岗位上穿过去** —— 实测 W33N55 的路线压在
 * (3,24) 上，而主房 keeper 正是站在那儿挖 (4,25) 的。两者互相挤占，影响正常挖矿。
 *
 * 取 40：比空地、沼泽和已修道路都高，鼓励远程路线绕开；仍是软代价，
 * 必要时能穿过，绝不封死自己的必经起点。
 *
 * ⚠️ 只保护容器格本身（2026-11-18 用户定案）：原来的「矿点 3×3 整圈」会让路线
 * 无谓绕路（E41S29 的 road 全被抬到 8）。keeper 的工位是容器格，其余邻格不必让。
 */
const OUTER_ROAD_WORK_TILE_COST = 8;
const OUTER_ROAD_SOURCE_CONTAINER_COST = 40;
/**
 * 外矿路线的代价阶梯（用户 2026-12-02 定案）。
 *
 *   蓝图内的 road              **1**（最低，主房只认自己的路网）
 *   蓝图外的 road / road 工地   **2**
 *   空地                       **3**
 *   沼泽                       **10**
 *   主房 rampart               **2**（可走，与「可走建筑」同档）
 *   源/升级容器工作格          40（软惩罚，keeper/upgrader 站桩位）
 *   不可走建筑 / 墙            255
 *
 * 「road 比草地便宜」是复用已有路、不再铺平行线的**唯一机制**（E58S25/E58S26
 * 实测：把路抬到草地之上就会让重算绕草地，再沿新线铺一条平行路）。
 * 蓝图内 road 再低一档，效果是主房内部尽量收进规划路网；但偏离蓝图的格子
 * 仍有 2 的路可走，不会被判成墙（W33N55 的永久缺口就是这么来的）。
 */
const OUTER_ROAD_PLAN_ROAD_COST = 1;
const OUTER_ROAD_ROAD_COST = 2;
const OUTER_ROAD_PLAIN_COST = 3;
/** 沼泽底价：明显高于空地，避免为省几格去踩沼泽（用户 2026-12-02 定为 10）。 */
const OUTER_ROAD_SWAMP_COST = 10;
/**
 * 主房的 rampart 一律可走，按「可走建筑」计 2（用户 2026-12-02）。
 *
 * rampart 不再按「规划建筑 = 墙」处理：主房墙体/墙环上的 rampart 是我们自己
 * 的防护结构，路线必须能通过（原来蓝图里的 rampart 会被写成 255，把主房
 * 内部切成一堆不可走的格子）。**容器不在这里特判**：容器是工位，统一按
 * 源/升级容器工作格 40 处理（用户 2026-12-02 明确否掉「主房容器固定 2」）。
 */
const OUTER_ROAD_HOME_RAMPART_COST = 2;
/**
 * 巡逻时在每个 keeperLair 驻守点停留多久（tick）。
 *
 * lair 每 300 tick 出一只 keeper。4 个 lair 一圈 = 移动时间（W34N55 约 100 tick）+ 4×停留。
 * 停留 90 tick 时一圈 ≈ 460 tick，对每个 lair 的 300 tick 周期覆盖 ~30%——剩下的靠 keeper 主动来找我们的 miner，defenser 巡逻路上会撞见（findClosestByRange 会截住它们。
 *
 * 想提高覆盖率就调大这个值（一圈变长），或提高 OUTER_DEFENSE_TARGET_CNT 让多只错开巡逻。
 * 可用 Memory.marketSettings.outerDefensePatrolDwell 调。
 */
const OUTER_DEFENSE_PATROL_DWELL = 90;
/**
 * 每只外矿防守爬认领几个 keeperLair。
 *
 * 原来 1 只爬要在一圈里走完 4 个窝：W34N55 一圈约 103 格 + 4×90 停留 ≈ 463 tick，
 * 而 lair 每 300 tick 出一只 keeper —— 某个窝最长要等 460 tick 才有人来，而外矿
 * keeper 只有 17 部件（1700 血），被 source keeper 约 400/发打几下就没了。
 *
 * 改成对半分：组0 守西边两个窝（挨着源 (3,17)/(10,33)），组1 守东边两个窝
 * （挨着源 (32,32) 和矿物 (42,16)），覆盖率从 ~19% 提到 ~45%。
 */
const OUTER_DEFENSE_LAIRS_PER_CREEP = 2;
/**
 * 只打离自己这组窝多近的敌人。
 *
 * 原来是 `findClosestByPath(FIND_HOSTILE_CREEPS)` 全房找最近的一只：defenser
 * 会被另一头的 keeper 一路牵着走，自己该守的矿工反而没人管（W34N55 实测
 * defenser 出现在 (16,3)/(24,32)/(33,2)，离它该守的窝很远）。
 * 现在只在自己的窝附近接战，超出这个半径的交给另一只。
 */
const OUTER_DEFENSE_GUARD_RADIUS = 8;
/**
 * T3 强化的「invader 小队」防守爬在目标房**连续多少 tick** 没见过 Invader 爬之后
 * 回主房回收（见 squadDefenderShouldRecycle 与 Creep.prototype.outerDefense 的触发点）。
 *
 * 150 的理由：invader 小队是 3~5 只一起游荡的，清完一波不会再零散刷；而 invaderCore
 * 会持续刷（每 6/3/2/1 tick 一只），那种房里的 `invaders.length` 会一直刷新计数器，
 * 永远不会触发回收 —— 这是想要的行为（core 在场就不该撤）。150 tick 也短于一只防守爬
 * 的接替提前量，所以撤了以后补员来得及。
 */
const OUTER_DEFENSE_RECYCLE_QUIET = 150;
/**
 * 「友军遇袭」接战半径：敌人在任意己方爬这一距离内，就算威胁到我们的作业，
 * 由**距它最近**的那只防守爬出手（见 outerDefense 的选敌注释）。
 *
 * 来源：invader 小队（1000 血 × 3~4 只）会游荡到窝区守卫半径之外、正卡在我们的
 * 运输路线上（实测 W34N55 北缘 (11~16,3) 一队就贴着去 W35N55 的走廊），
 * 原规则下防守爬在旁边 3 格也不理 —— 矿工/搬运被逐个咬死。
 */
const OUTER_DEFENSE_HELP_RADIUS = 8;
/**
 * 同一只防守爬能兼顾的目标散布半径：已接战的防守爬对这一距离内的其它敌人
 * 仍然"负责"（range 3 对射下换目标只需一两 tick），不另派第二只；超过它
 * 才由空闲的次近者接手。
 */
const OUTER_DEFENSE_ENGAGE_SPREAD = 10;
/**
 * 主房**自己的**矿点在 storage 高于这个能量时暂停补员（外矿链永不停）。
 *
 * 实测（10-04，13 个 L8 房）：storage 合计 8.8M（单房 288k~1501k），13 个房
 * **全部 hive0**（spawn/extension 满），升级爬在 MIN_CPU 下被冻结 —— 挖出来的
 * 能量只是往 storage 里堆；而 26 只主房 keeper 实测 0.137 CPU/次 ≈ **3.6 CPU/tick**，
 * 是整个 bot 里单角色第三贵的开销（13 房 carrier 39 只里 23 只空转是另一笔）。
 *
 * 三个条件**同时**成立才暂停：storage 高于阈值、hive 不缺能、**没有工地**。
 * storage 掉回阈值以下 / hive 缺能 / 出现工地 → 下一次评估立刻恢复补员。
 * 只影响本房自己的矿点，外矿 keeper 是收入来源不受影响。
 * `Memory.marketSettings.homeMiningPauseEnergy = 0` 可整个关掉这个节流。
 */
const HOME_MINING_PAUSE_ENERGY = 200000;
/**
 * 在两个窝之间来回跑时，每个窝待多久。
 *
 * lair 每 300 tick 出一只 keeper。让「两个窝各待 D + 两趟路上 T」≈ 300，
 * 回到同一个窝时正好赶上它下一次出怪 —— 这就是「确保时间足够」。
 * T 用两窝之间的切比雪夫距离估（外矿还没修路时约 1 格/tick）。
 * W34N55 实测：西组两窝相距 21 格 → D=129；东组相距 16 格 → D=134。
 */
const OUTER_DEFENSE_LAIR_CYCLE = 300;
const OUTER_DEFENSE_MIN_DWELL = 60;
const OUTER_DEFENSE_MAX_DWELL = 240;
/**
 * 道路未完工时，至少保持几只带 WORK 的 carrier 在铺路。
 *
 * 别调太高：外矿路线是单格宽的单行道，去程（keeper）和回程（carrier）共用，
 * 爬一多就互相堵死（W33N55 实测 13 只挤在 12×7 的范围里，19 tick 只挪 1~3 格）。
 * 2 只是「修路能并行 + 不至于把路堵死」的折中，路修完后这里自然不再补。
 */
/** 每轮每个矿点最多立多少个外矿道路工地（避免一个 tick 里 createConstructionSite 刷爆 CPU） */
const OUTER_ROAD_SITE_BATCH = 20;
/** 两次铺路间隔（tick）。铺路是幂等的，只是别每 tick 都全路线扫一遍 */
const OUTER_ROAD_SITE_REFRESH = 100;
/**
 * 单个房间同时保留多少工地就停手。Screeps 每房上限 100 个工地，而多个外矿路线
 * 常常共用主房（W33N55 同时是 3 个矿点的主房），全速铺很容易撞上限，
 * `createConstructionSite` 会返回 ERR_FULL。留出余量给容器等其他工地。
 */
const OUTER_ROAD_SITE_ROOM_LIMIT = 85;
/**
 * 外矿路「掉到满血的这个比例以下」就算未完成，要派修路爬补回来。
 *
 * 原判据只看**有没有** road：有路 = 完成 → 不派修路爬 → 路面一直衰减到 0 消失，
 * 那时这一格才是"没有 road"，爬得走空地/沼泽，而且重建一格要 5000 进度
 * （≈5000 能量）。崩到 50% 就修回来的话：修 2500 血只花 250 能量
 * （REPAIR_COST=0.1：1 能量 = 10 血），比从 0 重建便宜一个数量级，
 * 而且用户永远看不到"这里没有路"的空窗（用户 10-04 报的 W34N55 (34,29) 就是
 * 一条刚刚从 0 重建起来的路，hits 4800 而两侧老路面只有 2100~2600）。
 *
 * 取 50% 是因为它给了 ~2500 tick 的余量（路衰减 1 血/tick）：修路爬排队、
 * 赶路、施工都来得及，也不会让修路爬长期占着 spawn。
 */
const OUTER_ROAD_KEEP_HITS = 0.5;
/**
 * 缓存路线「还走不走得通」的复检间隔（tick）。
 *
 * 主房里随时会盖起新建筑（实测 nuker 一盖好，缓存路线当场被堵死），而路线缓存
 * 原本要等 1000 tick 才重算 —— 期间所有外矿爬全卡在那一段。
 * 每 50 tick 复检一次：3 个矿点 × ~76 个路点 ≈ 4.6 次 lookForAt/tick，开销可接受。
 */
const OUTER_ROAD_VALIDATE_INTERVAL = 50;
/**
 * 路线缓存本身的有效期（tick）—— 超过就重算。
 */
const OUTER_ROAD_PATH_TTL = 1000;
/**
 * 外矿路点上连续卡住多久就改用移动优化器（而不是裸 creep.move）。
 * 单格宽单行道上一有互堵，裸 move 会被引擎静默取消；交给 BetterMove 的
 * 交通逻辑（对穿/让路）才解得开。见 moveToOuterRoadPoint 的说明。
 */
const OUTER_ROAD_STUCK_FALLBACK = 3;
/** 卡到这么久才认定路线真的不可达、去重算（原来也是 10，但它同时会删整条缓存） */
const OUTER_ROAD_STUCK_INVALIDATE = 25;
/**
 * 沿缓存外矿路线走不通时，容忍多少 tick 才认定「路线真被堵死」并作废重算。
 *
 * 这份缓存是**同一个矿点所有爬共用的一份**（keeper、carrier、修路爬都读它）。
 * 原来一遇到 ERR_NO_PATH / ERR_NO_BODYPART 就 delete roadPathStr：任何一只爬
 * 在某一 tick 被 keeper 挡了一下、踩到工地或沼泽，整条路线就对所有爬一起消失。
 * 而重建路线的唯一入口 ensureOuterRoadPath 挂在 trySpawnOuterHarCarrier 里，
 * 那个函数开头就被 spawnFailure 挡住 —— 主房 spawn 忙时根本进不去。于是路线
 * 长时间缺失，路点就一直铺不下去（W34N55 实测：3 个矿点 roadPathStr 全空，
 * 路停在 34 条 / 约需 90 条）。
 *
 * 现在单次失败只回退到原生 moveTo（照样走得动），连续失败超过这个 tick 数才作废。
 */
const OUTER_ROAD_FAIL_TOLERANCE = 100;
/**
 * 矿区干涸时，搬运爬最多在容器边等多少个 tick 再带着「不满半仓」的货回主房。
 *
 * 外矿 keeper 死后（或矿点没在采）容器里可能只剩几十能量，如果「取到就走」，
 * carrier 会在主房和矿区之间来回搬碎货（实测一只一直往返挂机，store 10/1700）。
 * 等够这个数就说明真的没得等了，带走总比空转强。
 */
const OUTER_CARRY_DRY_WAIT = 60;
/**
 * 矿区还在出货时，搬运爬最多在容器边等多少个 tick **装满**再回主房。
 *
 * 原来只要求「半仓」就出发，于是「容器里当时有 1300」就变成「这一趟只运 1300」
 * —— 一趟的固定成本（来回 ~150 tick + 主房卸货）完全一样，少运的 400 能量是
 * 纯损失。矿区单源产出 13.3~20/tick，而搬运爬的均摊运力只有 5~11/tick，
 * 所以**多等一会永远划算**；这个上限只用来兜住「keeper 还活着但一直不出货」
 * （被打跑 / 卡住 / 容器被拆）的情况，到点就带着手上的货走，绝不楔死。
 *
 * 取值 150 > 从空仓装满 1700 所需的 85~128 tick，正常情况都能等满。
 */
const OUTER_CARRY_FILL_WAIT = 150;
/**
 * terminal 里留给市场的能量储备（`carryEnergyAuto` 的 terminalReserve 同值）：
 * 低于这个数的 terminal 能量不算「可支配」，不能被外矿补员当成资本。
 */
const OUTER_TERMINAL_RESERVE = 50000;
/**
 * 一只满编外矿搬运爬的 spawn 成本：33 CARRY × 50 + 17 MOVE × 50 = 2500。
 *
 * 用途见 outerCarrierBacklogQuota —— 外矿堆着的货「够喂饱几只搬运爬」是按这个
 * 数折算的：一只一趟能运 1650，所以存货超过 2500 就意味着出这一只立刻回本。
 * 体型见 getOuterHarCarrierBodyConfig，两者必须一起改。
 */
const OUTER_CARRIER_COST = 2500;
/**
 * 一只普通外矿搬运爬**一趟大约能运多少能量**：满编 50 部件 = 1,650（33 CARRY）。
 *
 * 配额（outerCarrierBacklogQuota）要按它折算「这批存货需要几只车」——
 * 用 `OUTER_CARRIER_COST`（造车价 2,500）当分母是单位错配：那是**成本**，
 * 不是**运力**，会把「4,000 货」算成 1 只（实际要 4 只），车队被封死在 1。
 */
const OUTER_CARRIER_TRIP = 1650;

/**
 * 外矿车换代缓冲（Overmind Overlord.ts 的 `prespawn` 项）。
 *
 * 换代判定 = `ttl > 生成时间(3×body) + 行军(pathTime) + PRESPAWN`。PRESPAWN
 * 覆盖「接替请求发出时 spawn 正忙」的排队等待——守卫车换代已有实测校准机制
 * （defSpawnQueueWait，封顶 600），搬运车先给固定 100：略早出发好过断档。
 */
const OUTER_CARRIER_PRESPAWN = 100;

/**
 * 按需体型（v0.78.500 `targetCarry`）的**最小 CARRY 下限** = 10 个部件。
 *
 * 现场 2026-12-08 shard2：`shard2_78644333_3` 只有 `2C+1M`（150 能量、100 容量），
 * 而它跑的 E54S21 矿点 `pathTime` 是 79~86 tick ⇒ 单趟 160+ tick 只带 100 能量
 * （≈0.6/tick），源产出却是 10/tick。它还把车队的 `carryAssigned` 记满，
 * 让下一次补员认为「运力已够」不再派车。
 *
 * 成因：`carrierTargetCarry = ceil(min(share, gap) * 1.1)`，`gap` 是**残余缺口**。
 * 当车队只差 1~2 个 CARRY 部件时，`gap=1` 会算成 `targetCarry=2` ⇒ 直接产出
 * 2C1M。而当容器积压（`backlog`）已经成立时，真正缺的是吞吐，不是这 1 个部件。
 *
 * 10 来自 sim/RESULTS.md 实测的**最小能跟上产出的体型**（10C/5M，600 能量）；
 * 预算吃不下时由 `getOuterHarCarrierBodyConfig` 照旧按可负担上限收缩。
 */
const OUTER_CARRIER_MIN_CARRY = 10;

/**
 * 装货前的最低回程 TTL 余量（用户 2026-11-29）。
 *
 * 回程时间取实测 `pathTime`（keeper 走完整条路的时间；缺失时退回路线长度）。
 * `ttl < pathTime + 这个余量` 的外矿车不再从容器装货：能量留在容器里给下一只
 * 车，空车自然老死也不带走一车能量 —— 现场 E52S29 (5,27) 路面上 845 能量的
 * tombstone 就是满载车半路老死留下的。
 */
const OUTER_CARRIER_LOAD_RETURN_MARGIN = 50;

/**
 * 外矿搬运爬改绑冷��（tick）。用户 2026-11-17："远的车多近的少、反复横跳浪费
 * 时间"——空车每 tick 按容器瞬时存量决定改绑，会在两矿点之间来回掉头。改绑后
 * 至少稳定服务这么久才允许再次改绑：远矿点往返约 2×pathTime≈200 tick，400 约
 * 两趟，足以让分配稳定下来。
 */
const OUTER_REBIND_COOLDOWN = 400;

/**
 * 源的平均产能 = energyCapacity / ENERGY_REGEN_TIME。
 * 普通已占领/保留矿为 3000 / 300 = 10/tick；未保留矿为 5/tick。
 * `ticksToRegeneration` 只是 300→0 的倒计时，**不是**分母。
 */
const SOURCE_REGEN_TICKS = 300;

Creep.prototype.registerStationSources = function () {
    // let rm = Memory.rooms[this.memory["roomName"]];
    let head = this.headTask();
    let rm = Memory.rooms[head.roomName];
    if (rm && rm[pro.stationName] && rm[pro.stationName][head.id]) {
        let source = rm[pro.stationName][head.id];
        if (this.spawning) {
            source["spawnTime"] = Game.time
        }
        // 只在实际内容变化时写回 Memory：清理死爬、首次注册自己。
        let rmHarList = source["creeps"] || [];
        let changed = false;
        let alive = [];
        for (let id of rmHarList) {
            if (Game.getObjectById(id)) alive.push(id);
            else changed = true;
        }
        if (!alive.includes(this.id)) {
            alive.push(this.id);
            changed = true;
        }
        if (changed) source["creeps"] = alive; // 避免无意义的每 tick 序列化抖动
    }
};


Creep.prototype.registerStationSourcesCarryInRoom = function () {
    let room = Game.rooms[this.memory["roomName"]]
    if (!room) return;
    room.used = room.used || {}
    room.used[this.headTask().id] = true
    // 活跃任务会在每 tick 注册到 room.used；无需把认领关系持久化到
    // Memory。顺便清除早期版本遗留的两种认领表。
    if (room.memory._carryClaim) delete room.memory._carryClaim;
    if (room.memory[pro.stationName] && room.memory[pro.stationName]._carryClaim) {
        delete room.memory[pro.stationName]._carryClaim;
    }
};

/**
 * keeper 接班的**额外余量**（tick），默认 6，可用
 * `Memory.marketSettings.keeperSuccessionMargin` 覆盖。
 *
 * 提前量 = 移动时间（spawn→source）+ 孵化时间（体型×3）+ 本余量；判据写成
 * 「在岗那只的 `ticksToLive` ≤ 提前量就派」，因此接班人会在老那只死前**余量** tick 到位。
 *
 * 用户 10-16 定案：**6 就够**（与老代码那句 `- 6` 同量级）—— 前提是 spawn 与 hive 正常。
 * 之前那批「接不上」并不是余量不够，而是两个真 bug：
 *   1) 触发判据读 `data.spawnTime`，而它被 `registerStationSources` 在孵化期写成出生时刻
 *      ⇒ 提前量整个归零（已改成用爬自己的 `ticksToLive`，见下面循环里 ④）；
 *   2) 「优先生搬运爬」那条守卫只数长大的搬运爬，搬运换班期间把 keeper 交接一起挡掉（已修）。
 * 这两条修好之后，余量只用来吸收「孵化完成 → 迈出第一步」的抖动，6 tick 足够。
 */
let KEEPER_SUCCESSION_MARGIN = 16;   // 6 → 16：用户 10-16「所有 energykeeper 的接力再加 10t」
const KEEPER_TRAVEL_CAP = 600;

Creep.prototype.concatStationSources = function () {
    let rm = Memory.rooms[this.headTask().roomName];
    if (rm) {
        // 取不到登记表就跳过记账，但必须把任务弹掉再往下走。
        //
        // 任务 id 取的是**根任务**（headTask）的 id，而这个任务既可能挂在 source
        // 上，也可能挂在 container 上（harvestEnergyOuterKeeper /
        // harvestMineralOuterKeeper 都往栈里推过它）。外矿矿物爬的根任务是**矿物**，
        // 登记在 stationMineral 而不是 stationSources —— 于是原来那句
        // `rm[stationName][id]["spawnTime"]` 必然抛 TypeError。
        //
        // 后果不只是刷错误日志：execLastTask 只执行栈顶任务、**不 pop**，抛错的
        // 栈顶会一直留着，爬卡在容器上一动不动直到老死 —— 矿物容器建好之后矿物爬
        // 也永远采不到矿。Memory.codeHealth.lastError 里记的就是这一条
        // （errorCount 4187，lastErrorTick 83305893）。
        let data = rm[pro.stationName] && rm[pro.stationName][this.headTask().id];
        if (!data) {
            this.popTask();
            this.execLastTask();
            return;
        }
        // ===== 移动时间：**用爬自己的存活时长量**（用户 10-14 强调，之前量错了）=====
        //
        // `ticksToLive` 是**孵化完成之后**才开始扣的（孵化期间为 undefined），
        // 而 keeper 一出生就直奔矿点，所以 `1500 - ticksToLive` 就是「出生 → 抵达」的
        // 移动时间。原写法 `Game.time - data["spawnTime"]` **只在第一代成立** ——
        // spawnTime 本来就被倒推过，第二代起量到的是「上次记录到此刻的间隔」
        // （实测 W32N56 本房 keeper 被量成 50 / 15，本该是 1~5）。
        let travel = Math.max(1, 1500 - (this.ticksToLive || 1500));
        // 运力需求（trySpawnOuterHarCarrier 会读 pathTime）仍要留个**有上界**的值，
        // 否则会形成「路上堵 → pathTime 变大 → 派更多 carrier → 堵得更厉害」的正反馈
        // （W33N55 实测 pathTime 飙到 843，一次性堆了 8 只 carrier）。
        let path = pro.getOuterRoadPath(data);
        let cap = path && path.length ? Math.round(path.length * 1.2) : 300;
        data["pathTime"] = Math.min(travel, cap);
        // ===== 提前量 = 移动时间 + 孵化时间 + 余量 =====
        //
        // 触发判据是 `Game.time - spawnTime > 1500`，所以只要把 spawnTime 记成
        // 「抵达时刻 − 提前量」，续派就正好在**老那只死前 `提前量` tick** 发出，
        // 接班人在老那只死前 KEEPER_SUCCESSION_MARGIN tick 到位（有余量，不留空档）。
        //
        // ⚠️ 必须是**赋值**，不能像原来那样 `-=`：累减会让每一代再往前推一段，
        // 越派越早，最后 spawnTime 低到被上面那句净化钳成「现在」⇒ 立刻补员
        // （实测 E41S32 的 spawnTime 已被钳成 0）。
        data["spawnTime"] = Game.time - (travel + this.body.length * 3 + KEEPER_SUCCESSION_MARGIN);
    }
    this.popTask();
    this.execLastTask();
};

Creep.prototype.harvestEnergyOuterKeeper = function () {
    let task = this.headTask();
    if (task && global.StrategyOuterHarvest?.hasStopRemoteFlag?.(task.roomName))
        return this.popTask().addTask([UtilsTask.taskData("recycleCreep")]).execLastTask();
    if (task && pro.outerRetreatCheck(task.roomName)) return pro.outerRetreatMove(this, true);
    if (task.roomName != this.room.name) {
        // 去程沿缓存路径走（路径方向 source→storage，去程是反向 -1），不脱离路线
        let data = Memory.rooms[task.roomName] && Memory.rooms[task.roomName][pro.stationName]
            && Memory.rooms[task.roomName][pro.stationName][task["id"]];
        if (!pro.moveOuterCarrierOnRoad(this, task, data, -1)
            && !pro.outerTransitHold(this, task.roomName)) this.goTo(task);
    } else {
        // 撤离由 execLastTask 在任务派发前统一执行（outerHostileSafetyFlee），
        // 这样 goToNearPop/goToPop 赶路途中被 Keeper 盯上也会立刻掉头，而不是
        // 埋头走到矿点再送命。
        let source = Game.getObjectById(task["id"]);
        const station = Memory.rooms[task.roomName]?.[pro.stationName]?.[task.id];
        if (!station) return; // 可见矿房的站点刚初始化时，等待登记再工作。
        let container = Game.getObjectById(station["container"]);
        // 中九矿工带 1 HEAL：被出窝 Keeper 咬伤后先回血（同时朝工位走），
        // 满血再采；否则残血/掉 WORK 会一路带到自然老死。
        if (this.hits < this.hitsMax && this.getActiveBodyparts(HEAL) > 0) {
            this.heal(this);
            if (container && !container.pos.isEqualTo(this)) this.moveTo(container, {range:0, reusePath:15});
            else if (source && !source.pos.isNearTo(this)) this.moveTo(source, {range:1, reusePath:15});
            return;
        }
        if (container && !container.pos.isEqualTo(this)) {
            // Do not issue an exact-tile task when the outgoing keeper still
            // occupies the container. The successor can approach the source
            // normally so cleanup can hand over once it is in working range.
            const occupied = container.pos.lookFor(LOOK_CREEPS).length > 0;
            if (!occupied) {
                this.addTask(UtilsTask.task(container, "concatStationSources"));
                this.addTaskAndExec(UtilsTask.task(container, "goToPop"));
                return;
            }
            if (source && !source.pos.isNearTo(this)) {
                this.moveTo(source, {range:1, reusePath:15});
                return;
            }
        } else if (source && !source.pos.isNearTo(this)) {
            this.addTask(UtilsTask.task(source, "concatStationSources"));
            this.addTaskAndExec(UtilsTask.task(source, "goToNearPop"));
            return;
        }
        if (task.keeperArrivalPending && source) pro.recordKeeperArrival(this, task, station);
        // **容器满了就别挖**（2026-11-12，与主房 harvestEnergyKeeper 的
        // harvestSinkFree 同源 —— 那条闸 0.78.234 只加在主房，外矿这条漏了）。
        //
        // 外矿 keeper 站在矿点容器上挖矿，产出先落进脚下容器；容器顶满之后
        // 每一 tick 的产量直接掉在地上按 0.5%/tick 衰减。实测 W26N59 (29,5)：
        // 容器 2000/2000 期间（tick 84215307~84215323 三次采样全满），源 (29,4)
        // 仍以 10.3/tick 下降（584→296/28 tick），同格地面堆 2,728→2,840 上涨
        // —— 这段产量是纯损失。等搬运把容器抽空、地面堆被捡回去才恢复。
        //
        // 判据只看「这一 tick 的溢出有没有地方去」：自己身上有余量、或脚下容器
        // 还有余量，任一成立就照常挖（能量被接住，不是浪费）。外矿不判 link：
        // 外矿房没有 stationUpgrade 记忆，link 永不转出，把「link 没满」算成
        // sink 等于恒真（W26N59 三个 link 常年 0 能量且从不接收）。
        let harvestSinkFree = this.store.getFreeCapacity(RESOURCE_ENERGY) > 0
            || !!(container && container.store.getFreeCapacity(RESOURCE_ENERGY) > 0);
        // Reservation can double capacity mid-cycle without adding energy.
        // A miner constructing its own container needs that energy immediately.
        const site = !container && pro.ensureOuterKeeperContainerSite(this, source);
        if (source && harvestSinkFree && source.energy
            && (site || (source.energy + 100) / source.energyCapacity > (source.ticksToRegeneration || 300) / 300)) {
            this.harvest(source);
        }
        // 站在容器上挖矿：store 满后的溢出能量自动进入脚下容器（Screeps
        // 机制），无需 transfer；**容器也满时溢出直接掉地**（所以上面那道闸
        // 必须存在）。若容器被占只能站旁边，则仍手动 transfer 兜底，
        // 避免能量滞留 keeper 身上/掉地上
        if (container && this.store[RESOURCE_ENERGY] > 0) {
            if (container.hits < container.hitsMax * 0.95 && this.ticksToLive % 3 == 0) {
                this.repair(container);
            }
            if (!this.pos.isEqualTo(container)) {
                this.transfer(container, RESOURCE_ENERGY);
            }
        }
        if (this.store.getFreeCapacity(RESOURCE_ENERGY) < this.getPartCnt(WORK) * 2) {
            const target = site || this.room.constructionSite?.find(e => e.pos.isNearTo(this));
            if (target) this.build(target);
        }

        if (container && (global.taskDispatchThrottle === false || this.ticksToLive % 7 < 2)) {
            //捡起掉落的能量
            let dropEnergy = this.pos.lookFor(LOOK_ENERGY).head();
            if (dropEnergy && container) {
                this.pickup(dropEnergy);
                this.transfer(container, RESOURCE_ENERGY)
            }
            //捡起尸体的能量
            let tombstone = this.pos.lookFor(LOOK_TOMBSTONES).head();
            if (tombstone && container) {
                this.withdraw(tombstone, RESOURCE_ENERGY);
                this.transfer(container, RESOURCE_ENERGY)
            }
            //捡起container的能量
        }
    }
};

Creep.prototype.harvestMineralOuterKeeper = function () {
    let task = this.headTask();
    if (task && pro.outerRetreatCheck(task.roomName)) return pro.outerRetreatMove(this, false);
    // 矿物记录挂在 StationMineral.stationName（一房一条、不按 id 分桶），
    // 不是本模块的 "stationSources"。原来按 [pro.stationName][task["id"]] 取，
    // 拿到的是 undefined，下一行 station["container"] 必定抛 TypeError ——
    // 外矿矿物爬一旦出生就会每 tick 报错。改成取 stationMineral 并判空。
    //
    // mineral / container 必须声明在 if/else **之外**：下面「捡尸体 / 捡掉落物」的
    // 收尾块在 else 块之外，也要用它们；而原来它们是 else 块里的 let，
    // 收尾块一执行就必然 `ReferenceError: container is not defined`（310/315 行）。
    // 症状（实测）：矿物爬身旁 3 格内在(43,15)(42,13)有带能量的墓碑时，
    // 每 17 tick 抛一次异常 —— Memory.codeHealth 里记的就是这一条
    // （errorCount 4198，lastErrorTick 83308420）。后果是收尾逻辑整段失效 +
    // 错误日志污染健康面板。
    let mineral = Game.getObjectById(task["id"]);
    let station = Memory.rooms[task.roomName]
        && Memory.rooms[task.roomName][StationMineral.stationName];
    let container = station && Game.getObjectById(station["container"]);
    if (task.roomName != this.room.name) {
        this.goTo(task);
        return;
    } else {
        if (container && !container.pos.isEqualTo(this)) {
            this.addTask(UtilsTask.task(container, "concatStationSources"));
            this.addTaskAndExec(UtilsTask.task(container, "goToPop"));
            return;
        }
        if (mineral && mineral.mineralAmount > 0) {
            // 出兵主房能量储备过少 → 暂停采集（用户 2026-11-29）。外矿房没有
            // storage，真正出能量的是主房；挖出来的矿还要占 spawn 预算去换
            // 矿爬/搬运。站桩等主房回血，补员那道闸也已经关了。
            let home = this.mainRoom ? this.mainRoom() : undefined;
            if (home && global.StationMineral && global.StationMineral.energyTooLowToMine
                && global.StationMineral.energyTooLowToMine(home)) return;
            let res = this.harvest(mineral);
            // 容器可能被 keeper 打掉（container 为 null）：harvest 照旧跑，
            // 但不能拿 null 去 repair —— 那会另外抛 TypeError。
            if (res !== OK && container && this.store.getUsedCapacity(RESOURCE_ENERGY) > 0) {
                this.repair(container)
            }
        }
    }
    if (this.ticksToLive % 17 == 0 && this.ticksToLive > 40 && container
        && container.store.getFreeCapacity() > 50) {
        // 容器没空位就不捡（捡了卸不下，200 容量的爬会被自己拿的东西塞死，
        // harvest ERR_FULL + repair 空操作 = 卡到老死）。搬运爬会来清出空间。
        // find tombstone range 3 and withdraw the energy
        let tombstone = this.pos.findInRange(FIND_TOMBSTONES, 3).head();
        if (tombstone && mineral && tombstone.store[RESOURCE_ENERGY] > 0) {
            // put the mineral into the container first
            this.transfer(container, mineral.mineralType)
            this.withdraw(tombstone, RESOURCE_ENERGY);
        }
        let dropEnergy = this.pos.findInRange(FIND_DROPPED_RESOURCES, 3).head();
        if (dropEnergy && mineral) {
            this.transfer(container, mineral.mineralType)
            this.pickup(dropEnergy);
        }
        // 顺手捡到的能量必须当 tick 卸进容器，不能在身上过夜。
        //
        // 体型是 {MOVE:15, WORK:30, CARRY:4} —— 只有 200 容量。能量留在身上就占满
        // store，之后每一 tick 的 harvest(mineral) 都返回 ERR_FULL；而兜底的
        // this.repair(container) 在容器**满血**时是空操作（(43,15) 常态就是
        // 250000/250000），能量永远倒不掉 —— 整只采集爬会卡到老死为止，而
        // trySpawnOuterMineralKeeper 看到「有采集爬」就不会补员，矿物链断一整轮。
        if (this.store.getUsedCapacity(RESOURCE_ENERGY) > 0) {
            this.transfer(container, RESOURCE_ENERGY);
        }
    }
};

/**
 * 外矿矿物搬运：矿物容器 -> 主房 storage，来回跑。
 *
 * 外矿的矿物**没有任何搬运链**（全代码库搜不到第二个 MineralOuter / 矿物 carrier）：
 * harvestMineralOuterKeeper 是 {MOVE:15,WORK:30,CARRY:4} 的固定采集爬，只会把 H 塞进
 * 旁边的容器；trySpawnOuterHarCarrier 只遍历 stationSources，不认 stationMineral。
 * 也就是说容器满了之后 H 就永远堆在外矿，一条链白建。这里补上搬运那一环。
 *
 * 不走 harvestEnergyOuterCarry 那条路是因为它整条链路都把 RESOURCE_ENERGY 写死了
 * （fillRes / 路点缓存 / 修路任务），改成通用资源要动十几处，风险大得多。
 */
Creep.prototype.harvestMineralOuterCarry = function () {
    let task = this.headTask();
    // 撤退政策要覆盖**所有**外矿爬（用户 2026-11-21）：矿物搬运以前没有这一行，
    // ≥2 invader 时它照样进房送死。
    if (task && pro.outerRetreatCheck(task.roomName)) return pro.outerRetreatMove(this, false);
    let rm = Memory.rooms[task.roomName];
    let data = rm && rm[StationMineral.stationName];
    let resType = data && data["resType"];
    let container = data && Game.getObjectById(data["container"]);
    // 记录被清 / 容器没了 → 回主房回收，不留闲爬
    if (!data || !resType || !container) {
        return this.popTask().addTask([UtilsTask.taskData("recycleCreep")]).execLastTask();
    }
    // 身上有**任何**货就回家卸干净。
    //
    // 原来回家条件是 `store[resType] > 0`（只认 H）：「清能量」分支取到身上的能量
    // 永远不算货 → 爬扛着能量站在容器边 withdraw→ERR_FULL 死循环，能量清了但
    // 一克都运不回家，容器照样被堵死（实测 (43,15)：能量 1840 / H 160）。
    if (this.store.getUsedCapacity() > 0) {
        let home = Game.rooms[task.homeRoom] || this.mainRoom();
        let storage = home && home.storage;
        if (!storage) return;
        if (!this.pos.isNearTo(storage)) {
            this.moveTo(storage, { reusePath: 20, visualizePathStyle: { stroke: '#fffa00' } });
            return;
        }
        // 每种资源都卸（H + 顺手清的能量/伴生矿）
        for (let res in this.store) {
            if (this.store[res] > 0) this.transfer(storage, res);
        }
        return;
    }
    if (!this.pos.isNearTo(container)) {
        this.moveTo(container, { reusePath: 20, visualizePathStyle: { stroke: '#fffa00' } });
        return;
    }
    let cap = this.store.getCapacity(resType) || this.store.getCapacity();
    let storedH = container.store[resType] || 0;
    let mineral = Game.getObjectById(data["id"]);
    let mining = mineral && mineral.mineralAmount > 0;
    // H 攒够一趟就搬；矿已采空则把尾量清回来，避免永远留在外矿
    if (storedH > 0 && (storedH >= cap * 0.8 || !mining)) {
        this.withdraw(container, resType);
        return;
    }
    // 容器被**能量**占掉近半 → 主动清能量（这次会真的运回家）。
    //
    // 能量是采集爬捡 keeper/invader 尸体的伴生品，随它积攒会把 2000 的容器
    // 堵死：H 塞不进去、采集爬也卸不下来，整条矿物链双双卡死
    // （实测 (43,15)：2000/2000 里能量 1840、H 160，谁都出不来）。
    // 通用规则：任何外矿容器被非目标资源占满一半以上就清，与房间/资源无关。
    if ((container.store[RESOURCE_ENERGY] || 0) > container.store.getCapacity() / 2) {
        this.withdraw(container, RESOURCE_ENERGY);
        return;
    }
    // 剩下的情况：等 H 攒批。矿没在产、容器也没能量可清时，站到容器边待命。
};

/**
 * 修外矿矿物容器（自循环，不写死任务栈）。
 *
 * 容器 5000 进度，build 是 1 能量换 1 进度，而爬身上只有几百容量，所以必须来回运。
 * 每 tick 看状态自己补一步：能量空了就插一条回主房 storage 取能量的 carryRes，
 * 那条任务取完自己 pop 掉，下一 tick 又回到本任务继续修。
 * 容器建成后（data["container"] 由 StationMineral.update 写上）回收，不留闲爬。
 */
Creep.prototype.buildOuterMineralContainer = function () {
    let task = this.headTask();
    if (task && pro.outerRetreatCheck(task.roomName)) return pro.outerRetreatMove(this, false);
    let rm = Memory.rooms[task.roomName];
    let data = rm && rm[StationMineral.stationName];
    let container = data && Game.getObjectById(data["container"]);
    if (!data || container) {
        return this.popTask().addTask([UtilsTask.taskData("recycleCreep")]).execLastTask();
    }
    let site = (data["containerSite"] && Game.getObjectById(data["containerSite"]))
        || Game.getObjectById(task.id);
    if (!site) {
        return this.popTask().addTask([UtilsTask.taskData("recycleCreep")]).execLastTask();
    }
    if (this.store[RESOURCE_ENERGY] == 0) {
        let home = Game.rooms[task.homeRoom];
        let storage = home && home.storage;
        // 主房也没能量就原地等，别空跑去取
        if (!storage || storage.store[RESOURCE_ENERGY] == 0) return;
        this.addTask(UtilsTask.task(storage, "carryRes", undefined, { resType: RESOURCE_ENERGY }));
        return this.execLastTask();
    }
    if (!this.pos.inRangeTo(site, 3)) {
        this.moveTo(site, { range: 3, visualizePathStyle: { stroke: '#fffa00' } });
        return;
    }
    this.build(site);
};

// 同房间同一 tick 的 keeper 可能都没看到工地。把「空房」结果只保留到
// 当前 tick，避免每只爬都重新读取/扫描空列表；下一 tick 必定重查，不在 Memory 留负缓存。
let keeperEmptyConstructionRoomsTick = -1;
let keeperEmptyConstructionRooms = Object.create(null);

function getKeeperConstructionSites(room) {
    if (keeperEmptyConstructionRoomsTick !== Game.time) {
        keeperEmptyConstructionRoomsTick = Game.time;
        keeperEmptyConstructionRooms = Object.create(null);
    }
    if (keeperEmptyConstructionRooms[room.name]) return undefined;

    let sites = room.constructionSite;
    if (!sites || sites.length == 0) {
        keeperEmptyConstructionRooms[room.name] = true;
        return undefined;
    }
    return sites;
}

// 每房每 tick「tile → 最早列表序号工地」索引。旧实现在没有邻接工地时
// keeperCsId 恒 undefined，导致每 tick 对全房工地 .find(isNearTo)；改为
// O(9) 邻格查表。必须保留 .find 语义：多个邻接工地取列表序号最早者
// （同格多个工地也取最早），房间边缘外无工地、不得越界。
let keeperSiteIndexTick = -1;
let keeperSiteIndexRooms = Object.create(null);

function getKeeperSiteTileIndex(room) {
    if (keeperSiteIndexTick !== Game.time) {
        keeperSiteIndexTick = Game.time;
        keeperSiteIndexRooms = Object.create(null);
    }
    if (room.name in keeperSiteIndexRooms) return keeperSiteIndexRooms[room.name];
    let sites = getKeeperConstructionSites(room);
    if (!sites) return keeperSiteIndexRooms[room.name] = null;
    let index = Object.create(null);
    for (let i = 0; i < sites.length; i++) {
        let p = sites[i].pos;
        let key = p.x * 50 + p.y;
        if (index[key] === undefined) index[key] = i;
    }
    return keeperSiteIndexRooms[room.name] = { sites, index };
}

function keeperNearestSite(room, pos) {
    let entry = getKeeperSiteTileIndex(room);
    if (!entry) return undefined;
    let best;
    for (let dx = -1; dx <= 1; dx++) {
        let x = pos.x + dx;
        if (x < 0 || x > 49) continue;
        for (let dy = -1; dy <= 1; dy++) {
            let y = pos.y + dy;
            if (y < 0 || y > 49) continue;
            let i = entry.index[x * 50 + y];
            if (i !== undefined && (best === undefined || i < best)) best = i;
        }
    }
    return best === undefined ? undefined : entry.sites[best];
}

Creep.prototype.harvestEnergyKeeper = function () {
    let task = this.headTask();
    if (task.roomName != this.room.name) {
        this.goTo(task);
    } else {
        const station = Memory.rooms[task.roomName]?.[pro.stationName]?.[task.id];
        if (!station) return;
        let container = Game.getObjectById(station["container"]);

        if (container && !container.pos.isEqualTo(this)) {
            let occupied = container.pos.lookFor(LOOK_CREEPS).length > 0
                || container.pos.lookFor(LOOK_POWER_CREEPS).length > 0;
            if (!occupied) {
                // 站到容器上：creep 站在 container 上挖矿时，store 满后的溢出
                // 能量自动进入脚下的容器（Screeps 机制），无需每 tick transfer。
                this.moveTo(container, { range: 0, reusePath: 15, visualizePathStyle: { stroke: '#67ffed' } });
                return;
            }
        }
        // 容器被占或不在采矿范围时，仍按矿点位置决定站位。
        let source = Game.getObjectById(task.id);
        if (!source) return;
        if (!source.pos.isNearTo(this)) {
            this.moveTo(source, { range: 1, reusePath: 15, visualizePathStyle: { stroke: '#67ffed' } });
            return;
        }
        if (task.keeperArrivalPending) pro.recordKeeperArrival(this, task, station);
        // 搬到作业位前不需要 link 状态；把这些对象查询挪到抵达分支之后，避免
        // 每 tick 行进时都解析 link/link2（双 link 房尤其多一次 getObjectById）。
        let link = station.link ? Game.getObjectById(station.link) : undefined;
        // link2 是双 link 房间才有的（少数），缺失时跳过查询省 getObjectById。
        // link2 只可能在两种情况被选用：主 link 缺失，或主 link 能量满（==800）
        // 且比 link2 多（见下方选择条件）——主 link 不满时查了也是白查，省掉那次
        // getObjectById（2026-11-13 batch-2，可证等价：选择条件要求 ==800）。
        let link2;
        if (!link || link.store[RESOURCE_ENERGY] == 800) {
            link2 = station["link2"] ? Game.getObjectById(station["link2"]) : undefined;
        }
        if (!link && link2) link = link2;
        if (link && link2 && (link.store.getUsedCapacity(RESOURCE_ENERGY) > link2.store.getUsedCapacity(RESOURCE_ENERGY)) && link.store[RESOURCE_ENERGY] == 800) link = link2
        let freeEnergyCapacity = this.store.getFreeCapacity(RESOURCE_ENERGY);
        let notLinkFull = link && link.store[RESOURCE_ENERGY] != 800;
        // 引擎 harvest 在满载时仍会先把产量加进 store，再把超出容量那部分
        // `drop` 到爬脚下；keeper 站在 container 上，落点就是容器格。
        // 所以**不能因为自身/容器/link 满就停止 harvest**，否则源里的能量
        // 永远采不完（用户 2026-11-30）。容器不需要 keeper 主动 transfer。
        let canHarvest = (source.energy + 300) / source.energyCapacity
            > (source.ticksToRegeneration || 300) / 300 && source.energy;
        let harvested = false;
        if (canHarvest) {
            if (!pro.skipKeeperHarvestForCpu(this, source, station)) {
                this.harvest(source);
                harvested = true;
            }
        }
        if (this.ticksToLive % 3 == 0 || freeEnergyCapacity <= 0) {
            let nearFull = freeEnergyCapacity < this.getPartCnt(WORK) * 2;
            // 引擎优先级：repair/build 高于 harvest，同 tick 下 repair/build 会把
            // harvest 顶掉。E41S29 复现：container hits<90%、keeper 近满载时每 3 tick
            // 修一次容器，那几个 tick 源就少采一轮。这里让采集优先，维护留到本房
            // 没有可采能量（source 空/未到再生水位）时再做。
            if (nearFull && !harvested) {
                // 工地扫描按 9 tick 节流（附近工地几乎不变），避免每 tick filter 全房工地
                if (this.ticksToLive % 9 == 0 || !this.memory.keeperCsId) {
                    let cs = keeperNearestSite(this.room, this.pos);
                    let csId = cs ? cs.id : undefined;
                    if (this.memory.keeperCsId != csId) this.memory.keeperCsId = csId;
                }
                let constructionSite = this.memory.keeperCsId ? Game.getObjectById(this.memory.keeperCsId) : undefined;
                if (constructionSite) {
                    this.build(constructionSite);
                } else if (container && container.hits / container.hitsMax < 0.9) {
                    this.repair(container);
                } else if (link && link.hits / link.hitsMax < 0.9) {
                    this.repair(link);
                }
            }
            // 只往 link 倒；link 满就不倒，原地产出的多余能量由引擎落脚下。
            // 容器里的积压仍可 withdraw 给 link（不是 transfer 到容器）。
            if (notLinkFull && container && nearFull) {
                this.transfer(link, RESOURCE_ENERGY);
                if (container.store.getUsedCapacity(RESOURCE_ENERGY) > this.getPartCnt(CARRY) * 50)
                    this.withdraw(container, RESOURCE_ENERGY);
            }
        }

        if (container && (global.taskDispatchThrottle === false || this.ticksToLive % 6 <= 1)) {
            //捡起掉落的能量
            let dropEnergy = this.pos.lookFor(LOOK_ENERGY).head();
            if (dropEnergy && container) {
                this.pickup(dropEnergy);
                if (!notLinkFull) this.transfer(container, RESOURCE_ENERGY)
            }
            //捡起尸体的能量
            let tombstone = this.pos.lookFor(LOOK_TOMBSTONES).head();
            if (tombstone && container) {
                this.withdraw(tombstone, RESOURCE_ENERGY);
                if (!notLinkFull) this.transfer(container, RESOURCE_ENERGY)
            }
            //捡起container的能量
        }
        let dontPullMe = this.ticksToLive % 40 != 0 // add by an_w
        if (this.memory.dontPullMe != dontPullMe) this.memory.dontPullMe = dontPullMe
    }
};



Creep.prototype.harvestEnergy = function () {
    let task = this.lastTask();
    let station = this.room.memory[pro.stationName] && this.room.memory[pro.stationName][task.id];
    // 主房有 storage（高等级）：该源已有活 keeper 时 worker 顶替挖矿结束，
    // 交还任务让出容器格，否则 worker 占容器格会卡死 keeper（E53S21 复现）
    if (this.mainRoom().storage
        && station && station["creeps"] && station["creeps"].some(id => {
            let c = Game.getObjectById(id);
            return c && c.ticksToLive;
        })) {
        this.popTask();
        return;
    }
    // 空手：优先取能量，不随便挖源 —— 先取源旁容器，storage 健康再取 storage；
    // 只有仓库确实没能量才挖源（最后兜底）
    if (this.store[RESOURCE_ENERGY] == 0) {
        let container = station && Game.getObjectById(station.container);
        if (container && container.store[RESOURCE_ENERGY] > 0) {
            if (this.pos.isNearTo(container)) {
                let amount = Math.min(container.store[RESOURCE_ENERGY], this.store.getFreeCapacity(RESOURCE_ENERGY));
                if (this.withdraw(container, RESOURCE_ENERGY, amount) == OK) {
                    this.popTask();
                }
            } else {
                this.moveTo(container, { reusePath: 15 });
            }
            return;
        }
        let storage = this.mainRoom().storage;
        if (storage && storage.store[RESOURCE_ENERGY] > 10000) { // storage 健康才取，避免抽干
            if (this.pos.isNearTo(storage)) {
                let amount = Math.min(storage.store[RESOURCE_ENERGY], this.store.getFreeCapacity(RESOURCE_ENERGY));
                if (this.withdraw(storage, RESOURCE_ENERGY, amount) == OK) {
                    this.popTask();
                }
            } else {
                this.moveTo(storage, { reusePath: 15 });
            }
            return;
        }
    }
    // 仓库没能量：真的挖源（最后兜底）
    if (this.store.getFreeCapacity(RESOURCE_ENERGY) <= this.getActiveBodyparts(WORK) * 2) {
        // 满载：有 carrier 且源旁有 container 时先放进 container 让 carrier 搬运，
        // 否则自己带回去（worker 自给自足路径，避免 carrier 挂机）。
        // **hive 缺能时不进容器**：直接弹任务，让策略给 worker 派 fillHive ——
        // 低级房 hive 永远是第一优先级（用户 2026-11-18），绕一次容器转手会多花
        // 几十 tick，正是小房「能量有、spawn 却一直空」的来源。
        let container = station && Game.getObjectById(station.container);
        if (container && this.pos.isNearTo(container) && this.room.creeps("carrier", false).length > 0
            && !(global.StationHive && StationHive.HiveNeedToFill(this.room))) {
            let code = this.transfer(container, RESOURCE_ENERGY);
            if (code == ERR_FULL || this.store[RESOURCE_ENERGY] == 0) this.popTask();
            return;
        }
        this.popTask()
    }
    if (task.roomName != this.room.name) {
        this.goTo(task);
    } else {
        let source = Game.getObjectById(task["id"]);
        if (source && !source.pos.isNearTo(this)) {
            this.addTaskAndExec(UtilsTask.task(source, "goToNearPop"));
            return;
        }
        if (!source || source.energy == 0) {
            this.popTask();
            return;
        }
        this.harvest(source);
    }
    // 满载且相邻主房 storage/terminal（或矿区 container）：直接填充，
    // 不依赖 fillRes 任务链——路径终点若未紧贴 storage，任务链可能永不触发填充
    if (this.store[RESOURCE_ENERGY] > 0 && this.room.my) {
        let storage = this.mainRoom().storage;
        if (storage && this.pos.isNearTo(storage)) {
            this.transfer(storage, RESOURCE_ENERGY);
        }
    }

    if (this.ticksToLive % 4 == 0) {
        //捡起掉落的能量
        let dropEnergy = this.pos.lookFor(LOOK_ENERGY).head();
        if (dropEnergy) this.pickup(dropEnergy);
        //捡起尸体的能量
        let tombstone = this.pos.lookFor(LOOK_TOMBSTONES).head();
        if (tombstone) this.withdraw(tombstone, RESOURCE_ENERGY);
        //捡起container的能量
    }
};

/** 预定 */
/**
 * 占矿：Memory.contestRooms[room] 显式开启后，对「别人 reserved / 别人在采」的
 * 外矿房派一只小 ATTACK 驻守：
 *   - 目标优先级：带 CLAIM 的 reserver > 最近的其它他方爬；Invader / Source Keeper
 *     不归它管（现有 outer defense 负责）。
 *   - 清场后驻守控制器；reservation 仍是别人的时由我方 reserver 磨（本爬无 CLAIM）。
 *   - 清场且 reservation 归我方/为空满 120 tick → 回收，经济补员恢复。
 * 经济（keeper/carrier）在占矿期间由 strategy 跳过，避免替对方喂容器。
 */
Creep.prototype.outerOccupy = function () {
    let task = this.headTask();
    if (!task) return;
    // 占矿开关撤销（用户 2026-12-03）：立即回收，不再继续交战。
    if (!Memory.contestRooms || !Memory.contestRooms[task.roomName])
        return this.popTask().addTask([UtilsTask.taskData("recycleCreep")]).execLastTask();
    if (task.roomName != this.room.name) {
        this.moveTo(new RoomPosition(25, 25, task.roomName), {range: 18});
        return;
    }
    let targets = this.room.find(FIND_HOSTILE_CREEPS).filter(c => c.owner
        && c.owner.username !== "Invader" && c.owner.username !== "Source Keeper");
    if (targets.length) {
        delete this.memory.occupyClearSince;
        // 对方带武装时先清武装：防守爬会在我们打 reserver/矿工时反杀。
        let armed = targets.filter(c => typeof c.getActiveBodyparts === "function"
            && (c.getActiveBodyparts(ATTACK) > 0 || c.getActiveBodyparts(RANGED_ATTACK) > 0));
        let reserver = targets.find(c => c.getActiveBodyparts(CLAIM) > 0);
        let target = armed.length ? this.pos.findClosestByRange(armed)
            : (reserver || this.pos.findClosestByRange(targets));
        let code = this.attack(target);
        if (code == ERR_NOT_IN_RANGE) this.moveTo(target, {range: 1});
        else if (code != OK && code != ERR_NO_BODYPART
            && this.hits < this.hitsMax && this.getActiveBodyparts(HEAL)) this.heal(this);
        return;
    }
    let controller = this.room.controller;
    if (controller && controller.reservation && controller.reservation.username != WHO_AM_I) {
        // 没有 CLAIM 帮不上忙，驻守等 reserver 磨掉。
        delete this.memory.occupyClearSince;
        return this.moveTo(controller, {range: 3});
    }
    this.memory.occupyClearSince = this.memory.occupyClearSince || Game.time;
    if (!Memory.contestRooms || !Memory.contestRooms[task.roomName]
        || Game.time - this.memory.occupyClearSince > 120) {
        return this.popTask().addTask([UtilsTask.taskData("recycleCreep")]).execLastTask();
    }
    if (controller) this.moveTo(controller, {range: 3});
};

Creep.prototype.reserveOuterHar = function () {
    let task = this.headTask();
    if (task) {
        // 用房间对象时 outerRetreatCheck 会**就地观测**并写入威胁记忆；
        // 原来传字符串只读旧记忆 —— 经济被占矿闸停掉后没人观测，reserver
        // 会带着过期状态直接走进有武装防守爬的房间。
        let probe = this.room && this.room.name == task.roomName ? this.room : task.roomName;
        if (pro.outerRetreatCheck(probe)) return pro.outerRetreatMove(this, false);
        // 占矿期对方武装未清：在房外等待，由 occupier 先打。
        let occ = Memory.rooms && Memory.rooms[task.roomName] && Memory.rooms[task.roomName].outerOccupied;
        if (occ && occ.armed && Game.time - occ.at <= 500) return pro.outerRetreatMove(this, false);
    }
    if (task.roomName != this.room.name) {
        this.goTo(task); // reserver 目标是控制器，不走矿区道路
    } else {
        let controller = this.headTaskObj();
        let stand = controller && pro.reserveOuterHarStandPos(this, controller);
        if (controller && controller.reservation && controller.reservation.username != WHO_AM_I) {
            let code = this.attackController(controller);
            if (code == ERR_NOT_IN_RANGE) {
                if (stand) this.moveTo(stand, {range: 0, reusePath: 10});
                else this.moveTo(controller);
            } else if (stand && !this.pos.isEqualTo(stand)) {
                this.moveTo(stand, {range: 0, reusePath: 10});
            }
        }
        else if (controller) {
            let code = this.reserveController(controller);
            if (code == ERR_NOT_IN_RANGE) {
                if (stand) this.moveTo(stand, {range: 0, reusePath: 10});
                else this.moveTo(controller);
            } else if (stand && !this.pos.isEqualTo(stand)) {
                // 已经能 reserve，但当前格可能压在外矿路上；先挪到旁侧站位。
                this.moveTo(stand, {range: 0, reusePath: 10});
            }
        }
    }
    this.memory.dontPullMe = this.ticksToLive % 3 != 0//给爬让路
}

Creep.prototype.registerStationSourcesCarryOutRoom = function () {
    // let rm = Memory.rooms[this.memory["roomName"]];
    let headTask = this.headTask();
    let rm = Memory.rooms[headTask.roomName];
    if (rm && rm[pro.stationName] && rm[pro.stationName][headTask.id]) {
        let source = rm[pro.stationName][headTask.id];
        let rmHarList = source["carryCreeps"] || [];
        // 只在内容真的变化时写回。原来是每 tick 无条件重写整个数组（注释还写着
        // "必须始终写回"），满编 carrier 会让 Memory 持续处于脏状态——而整份
        // Memory 每 tick 都要序列化一次。同一文件的 registerStationSources 已经
        // 用了 "changed 才写" 的写法，这里对齐。
        let changed = false;
        let alive = [];
        for (let id of rmHarList) {
            if (Game.getObjectById(id)) alive.push(id);
            else changed = true;
        }
        if (!alive.includes(this.id)) {
            alive.push(this.id);
            changed = true;
        }
        if (changed) source["carryCreeps"] = alive;
    }
};

/** 防御 */
/**
 * 拆 invaderCore 的专队（任务处理器）。
 *
 * 关键：core 上面压着 **rampart** 时，直接打 core 是打不动的 —— rampart 会挡住
 * 对其下方结构的伤害。所以先拆掉压在上面的 rampart，再打 core。
 * 规模由 StrategyOuterHarvest.coreBusterPlan 按 core 等级决定
 * （一级单只 [ATTACK:15,MOVE:15]；二级起带 HEAL，见其注释）。
 */
Creep.prototype.coreBuster = function () {
    let task = this.headTask();
    if (!task) return;
    // 行军段与攻击段必须用**两个不同的移动缓存目标**：若都指向 core 坐标，
    // 跨房路径缓存在跨过房间边界后会被攻击段的同目标 moveTo 复用，边界上
    // idx 错位导致爬**原地不动**，再被过路爬的对穿来回搬运 —— 实测在
    // W33N55(0,24)↔W34N55(49,24) 边界上每 15 tick 振荡一次，40 分钟没前进
    // 一格（插桩证据：attack 每 tick 返回 -7、moveTo 从未被调用）。
    // 行军只负责「进房间」，目标取房间中心；进房后改走攻击段的全新短路径。
    // 被对穿弹回另一个房时也会自然走回这里，自愈。
    if (task.roomName != this.room.name) {
        this.moveTo(new RoomPosition(25, 25, task.roomName), { range: 20 });
        return;
    }
    // 取目标必须在**进房之后**：行军途中目标房无视野，Game.getObjectById 恒
    // null，旧顺序会把它当成「core 没了」直接回收 —— 跨房拆核队永远到不了。
    // 进房后若 id 失效（core 被换/旧记忆），按结构类型重新找一次。
    let core = task.id ? Game.getObjectById(task.id) : undefined;
    if (!core) {
        core = this.room.find(FIND_STRUCTURES)
            .find(e => e.structureType == STRUCTURE_INVADER_CORE);
        if (core) task.id = core.id;
    }
    if (!core) {
        return this.popTask().addTask([UtilsTask.taskData("recycleCreep")]).execLastTask();
    }
    // 压在 core 上的己方外的 rampart（core 自带的护盾）必须先拆。
    let barrier = core.pos.lookFor(LOOK_STRUCTURES)
        .filter(e => e.structureType == STRUCTURE_RAMPART && !e.my).head();
    let target = (barrier && barrier.hits > 0) ? barrier : core;
    // 引擎意图优先级（screeps/engine src/processor/intents/creeps/intents.js）：
    // attack 的冲突表包含 heal/rangedHeal，同 tick 有 heal 时 attack 不会执行；
    // 只有 RANGED_ATTACK 与 heal 不冲突。近战体型必须先 attack，自愈只能放在
    // 「这一 tick 打不到」的分支里（纯输出体型没 HEAL 部件，调用也只返回 -12）。
    let ranged = this.getActiveBodyparts(RANGED_ATTACK) > 0;
    if (ranged && this.hits < this.hitsMax && this.getActiveBodyparts(HEAL) > 0) this.heal(this);
    // ranged 体型在 range 3 就能输出：不必贴脸 1 格（塔伤随距离衰减，
    // 而且远程对刷出来的 invader 守卫也能对射）。attack/rangedAttack 隔着
    // 房间边界时返回的都是 **-7 (ERR_INVALID_TARGET)** 而不是 -2
    // (ERR_NOT_IN_RANGE) —— 只判 -2 会把爬钉死在边界格上。所以只要
    // 攻击没真正生效就继续向 core 移动。
    let ret = ranged ? this.rangedAttack(target) : this.attack(target);
    if (ret == ERR_INVALID_TARGET && !barrier && core.ticksToDeploy > 0) {
        // core 还在无敌期（未部署，attack/rangedAttack 恒 -7，实测几千 tick 零伤害）。
        // 与其让这只爬在旁边站到 ttl 耗尽，不如现在就回收，
        // spawnCoreBuster 会在破防临近（剩 CORE_BUSTER_DEPLOY_LEAD）时重新派队。
        return this.popTask().addTask([UtilsTask.taskData("recycleCreep")]).execLastTask();
    }
    if (!ranged && ret != OK && ret != ERR_NO_BODYPART
        && this.hits < this.hitsMax && this.getActiveBodyparts(HEAL) > 0) this.heal(this);
    if (ret != OK && ret != ERR_NO_BODYPART) this.moveTo(target, { range: ranged ? 3 : 1 });
};

Creep.prototype.outerDefense = function () {
    let task = this.headTask();
    const raid = global.OuterInvaderDefense;
    if (task?.outerInvaderOrder && raid) return raid.run(this, task);
    if (task && task.keeperInvaderRa) return pro.outerDefenseKeeperInvaderRa(this, task);
    let retreat = task && pro.outerRetreatCheck(task.roomName);
    const atMine = task && this.room.name === task.roomName;
    if (task && raid && (retreat || task.rangedKiter || task.invaderDuoSpawn)) {
        if (raid.guardLegacy(task.roomName, Game.rooms[task.roomName])) {
            if (this.hits < this.hitsMax && this.getActiveBodyparts(HEAL)) this.heal(this);
            return raid.retireLegacy(this, task, true);
        }
        if (task.rangedKiter || task.invaderDuoSpawn) {
            if (atMine && !retreat && pro.healOuterAfterInvader(this)) return;
            return raid.retireLegacy(this, task, false);
        }
    }
    if (task && task.rangedKiter) return pro.outerDefenseRangedKiter(this, task);
    if (retreat && atMine) this.memory.outerHealAfterInvader = true;
    if (!retreat && atMine && this.memory.outerHealAfterInvader
        && !pro.defenseHostiles(this.room).some(h => pro.outerHostileIsThreat(h))) {
        if (pro.healOuterAfterInvader(this)) return;
        delete this.memory.outerHealAfterInvader;
    }
    // Overmind SourceReaperOverlord 策略：中九房遇 1~2 只 Invader 时，
    // 不整房拉回近战收割者，留房直接击杀（矿工/搬运照旧避险）；
    // ≥3 只或非 Invader 强队才走常规撤退/专项流程。
    const keeperRoomInvaderFight = retreat && retreat.invadersOnly && retreat.count <= 2
        && pro.isKeeperRoom(undefined, task.roomName)
        && this.getActiveBodyparts(ATTACK) >= 15;
    if (retreat && !keeperRoomInvaderFight && (retreat.count >= 2 || task.invaderDuoKey)) {
        if (task.invaderDuoKey && task.invaderDuoAbandoned === task.invaderDuoKey) {
            return pro.outerRetreatMove(this, false);
        }
        if (retreat.count >= 2) {
            if (pro.outerInvaderDuoFighter(task.roomName, retreat) !== this) {
                if (this.hits < this.hitsMax) this.heal(this);
                return pro.outerRetreatMove(this, false);
            }
            task.invaderDuoKey = retreat.duo.key;
        }
        if (this.room.name === task.roomName) return pro.fightOuterInvaderDuo(this, task, retreat);
        if (this.hits < this.hitsMax) this.heal(this);
    } else if (task?.invaderDuoSpawn) {
        return this.popTask().addTask([UtilsTask.taskData("recycleCreep")]).execLastTask();
    } else if (task?.invaderDuoKey) {
        delete task.invaderDuoKey;
        delete task.invaderDuoContact;
    }
    // T3 强化的小队防守爬：目标房的 invader 清干净一段时间 → 回主房贴 spawn 回收。
    // 放在最前面：回收期间不再接战、不再巡逻，直接走人（见 squadDefenderShouldRecycle）。
    if (pro.squadDefenderShouldRecycle(this, task)) {
        return this.popTask().addTask([UtilsTask.taskData("recycleCreep")]).execLastTask();
    }
    // 普通矿房清干净之后没有岗位可守（没有窝 ⇒ outerDefensePosts 为空），
    // 不退役就会一直站到 ttl 耗尽（实测 shard2 E52S29 站了 2 只）。
    if (pro.outerDefenderIdleShouldRetire(this, this.room)) {
        delete this.memory.targetId;
        return this.popTask().addTask([UtilsTask.taskData("recycleCreep")]).execLastTask();
    }
    if (task.roomName != this.room.name) {
        // 行军：沿**外矿路线**一格一格走到矿区（和搬运爬出行同一套已验证的跨房
        // 行军），不能把「目标房里的坐标」直接交给 moveTo。
        //
        // 原因：引擎判定跨房目标的距离**只用房内格差**。实测 W33N55(8,37) 到
        // (25,25,W34N55) 的 getRangeTo 返回 **17**，于是
        // `moveTo(new RoomPosition(25,25,task.roomName), {range:20})`
        // 让出兵房里大半张图都算「已到达」→ 防守爬一出生就原地站死
        // （实测 3 只分别卡 287 / 1319 / 1469 tick，出行率 0）。而
        // `StrategyOuterHarvest.outerDefendersFull` 只要有一个威胁房编制不满，
        // 就把**整条外矿生产**挡住（keeper / carrier / 矿物链全不派）——
        // 没人进矿区 → 永远拿不回视野 → 自我锁死几千 tick（这就是 W33N55
        // 那次外矿全灭的第二层原因）。
        //
        // 路线点集方向（实测 6 个矿点）：index 0 = 矿区容器旁，**最后一点** =
        // 主房 W33N55(21,33)。所以「去矿区」= index 递减 = direction **-1**，
        // 与搬运爬 `harvestEnergyOuterCarry` 出行时的方向完全一致。
        // 拿不到路线时退回原来的 goTo（有总比站着不动好）。
        let defenseData = Memory.rooms[task.roomName]
            && Memory.rooms[task.roomName][pro.stationName]
            && Memory.rooms[task.roomName][pro.stationName][task.id];
        if (!defenseData || !pro.moveOuterCarrierOnRoad(this, task, defenseData, -1)) {
            // 没有路线缓存时退回「朝目标房中心走」，**且不带 range**：
            // 跨房距离只按房内格差算（见上），range>0 会让出兵房大半张图都算
            // 「已到达」；range 0 只在恰好踩到 (25,25) 那一格时才可能误判。
            // **绝不能退回 goTo(task)** —— 直奔源点坐标正是历史上把防守爬
            // 钉死在边境门格（W33N55 0,18）、ttl 耗尽在门口的做法
            // （outer-defense.test.cjs 明确断言过这一点）。
            this.moveTo(new RoomPosition(25, 25, task.roomName));
        }
    } else {
        let posts = pro.outerDefensePosts(this);
        // 防守爬只打**活体敌人**，不再去啃 invaderCore —— 拆 core 是 coreBuster
        // 专队的活（规模按 core 等级，见 StrategyOuterHarvest.coreBusterPlan）。
        //
        // 原来没有活体敌人时会退而求其次去打 core：core 10 万血根本拆不动，
        // 两只防守爬于是离开岗位走几十格围着它敲（实测守 (41,14) 窝的爬走到了
        // 房间东缘 (49,18)），窝区没人守，keeper 一出窝就屠杀矿工 ——
        // 9-30 早上丢 13 只爬的根因之一。而且一级 core 本来就不刷怪
        // （INVADER_CORE_CREEP_SPAWN_TIME lv1 = 0），它的威胁只在升级之后，
        // 而那由专队在升级前拆掉。
        let target = Game.getObjectById(this.memory.targetId);
        if (this.memory.targetId && (!target || !target.body)) {
            // 目标没了；或者还钉在 invaderCore 这类**结构**上（老 memory 遗留）
            // → 一律丢弃，防守爬的 targetId 只会是活体敌人的 id。
            delete this.memory.targetId;
            target = undefined;
        }
        // 活体敌人**每 tick 重查**，优先级高于一切静态目标。
        //
        // 威胁范围有两类：
        //  1) 守卫半径内的窝区敌人（keeper 出窝）；
        //  2) **友军遇袭**：敌人贴着我们任何一只爬（OUTER_DEFENSE_HELP_RADIUS）。
        //     invader 小队会游荡到窝区半径外、正卡在运输路线上——不扩范围的话，
        //     防守爬在旁边 3 格也不理，矿工/搬运被逐个咬死。
        // 然后只有**距目标最近**的那只防守爬出手（本组守窝是它的特例），
        // 其余留在岗位，避免两只同时弃岗、全房失守。
        // 威胁判定**全房统一**：keeper 靠近**任一** lair（不分自己组的），或贴近
        // 任何己方爬。原来按各自组的岗位半径算，会错位——威胁只有组 0 看得见，
        // 最近接手者却是看不见它的组 1，两边都不动（实测 (4,15) keeper 无人接战，
        // 西源矿工被屠）。
        let allies = pro.defenseAllies(this.room);
        // 与 outerDefensePosts / hostileDefenseGroup 共用**同一份排序好的**列表，
        // 否则各自的顺序不同会把 outerDefenseLairGroups 的缓存互相打掉（见 defenseLairs）。
        let allLairs = pro.defenseLairs(this.room);
        let defenseThreats = pro.defenseHostiles(this.room).filter(e => pro.outerHostileIsThreat(e));
        // 中九房只有 Source Keeper（没有 Invader 突袭）：全房 Keeper 视为同一场战斗，
        // 不按窝区半径裁剪，也不走普通外矿的 Invader 分组纪律；两只守军成对集火。
        let keeperOnly = defenseThreats.length > 0
            && defenseThreats.every(e => e.owner && e.owner.username == "Source Keeper");
        let activeLairs = keeperOnly ? pro.defenseLairsForWork(this.room) : allLairs;
        let hostileCreeps = keeperOnly
            ? defenseThreats.filter(e => activeLairs.some(l => e.pos.getRangeTo(l.pos) <= OUTER_DEFENSE_GUARD_RADIUS)
                || allies.some(c => c.pos.getRangeTo(e.pos) <= OUTER_DEFENSE_HELP_RADIUS))
            : defenseThreats.filter(e => {
                // 带攻击部件的 Invader 全房可打；只剩 heal-only Invader 视为安全，
                // 不追着奶妈打（用户 2026-11-29）。
                if (e.owner && e.owner.username == "Invader") return true;
                return allLairs.some(l => e.pos.getRangeTo(l.pos) <= OUTER_DEFENSE_GUARD_RADIUS)
                    || allies.some(c => c.pos.getRangeTo(e.pos) <= OUTER_DEFENSE_HELP_RADIUS);
            });
        if (hostileCreeps.length && !keeperOnly) {
            // 分组纪律（用户 10-03 定稿）：**窝区威胁归它所在组的防守爬**；
            // 别组的爬只有「比本组最近的防守爬还近 ≥20 格」才许接手 —— 否则两组
            // 会互相跑去对方那半边，各自的窝反而没人守（实测：北边一队 invader
            // 把组0 勾到 (15,5)，而它该守的 (41,14) 正在倒计时）。
            // 本组没人（防守爬死了/还没出生）时直接放行，别让窝空着。
            let myGroup = this.memory.defenseGroup;
            hostileCreeps = hostileCreeps.filter(h => {
                if (myGroup === undefined) return true;
                let hg = pro.hostileDefenseGroup(this.room, allLairs, h);
                if (hg === undefined || hg == myGroup) return true;
                let ownerNear = Infinity;
                allies.forEach(c => {
                    if (c === this || c.memory.role != "outerHarvestDefenser") return;
                    if (c.memory.defenseGroup != hg) return;
                    let r = c.pos.getRangeTo(h.pos);
                    if (r < ownerNear) ownerNear = r;
                });
                if (ownerNear === Infinity) return true;                 // 本组无人 → 我来
                return this.pos.getRangeTo(h.pos) + 20 <= ownerNear;      // 必须近 ≥20 格
            });
        }
        if (hostileCreeps.length) {
            hostileCreeps = hostileCreeps.filter(h => {
                let d = this.pos.getRangeTo(h.pos);
                return allies.every(c => c === this || c.memory.role != "outerHarvestDefenser"
                    // 已接战别的目标的防守爬不参与本轮竞争——但**邻近**目标例外：
                    // 远程体型 range 3 能兼顾身边一圈的敌人，挨得近的两个由同一只
                    // 打（用户确认的语义），不另派人。
                    || (c.memory.targetId && c.memory.targetId != h.id
                        && c.pos.getRangeTo(h.pos) > OUTER_DEFENSE_ENGAGE_SPREAD)
                    // 有人重伤退守/回血时，他锁定的 Keeper 不再归他专享，健康守军可接手收尾
                    || c.memory.keeperHealing || c.hits < c.hitsMax * 0.7
                    || c.pos.getRangeTo(h.pos) >= d);
            });
        }
        if (hostileCreeps.length) {
            // 目标取舍：**优先打已经在流血的那只**（Overmind CombatTargeting 的打分
            // `hitsMax - hits + healPotential`），但只在接战半径
            // （OUTER_DEFENSE_ENGAGE_SPREAD）内比较 —— 无界地追残血目标会为了几十格
            // 外的一只 keeper 走开，把正在被咬的矿工丢在原地（这是踩过的回归）。
            // 同分（都没掉血）退回「最近」，贴身时天然不抖。
            let wounded = hostileCreeps.filter(h => this.pos.getRangeTo(h.pos) <= OUTER_DEFENSE_ENGAGE_SPREAD
                && h.hits < h.hitsMax);
            let pick;
            if (keeperOnly) {
                // 同一目标：血量最低优先、id 定序，全部守军集火同一只 Keeper。
                pick = hostileCreeps.slice().sort((a, b) => (a.hits - b.hits)
                    || String(a.id).localeCompare(String(b.id)))[0];
            } else if (wounded.length) {
                wounded.sort((a, b) => (b.hitsMax - b.hits) - (a.hitsMax - a.hits)
                    || this.pos.getRangeTo(a.pos) - this.pos.getRangeTo(b.pos));
                pick = wounded.head();
            } else {
                pick = this.pos.findClosestByRange(hostileCreeps);
            }
            if (pick && (!target || target.id != pick.id)) {
                target = pick;
                this.memory.targetId = pick.id;
            }
        } else if (target) {
            // 本 tick 没有活体 → 目标作废，回岗位贴窝（见下面的巡逻分支）。
            // 「当前目标还有效」和「当前目标还值得打」是两回事，优先级必须每 tick 重算。
            delete this.memory.targetId;
            target = undefined;
        }
        let em = Game.getObjectById(this.memory.targetId);
        let ranged = this.getActiveBodyparts(RANGED_ATTACK) > 0;
        // 引擎意图优先级（screeps/engine src/processor/intents/creeps/intents.js）：
        // attack 的冲突表含 heal / rangedHeal，同 tick 只要设置了 heal 意图，
        // attack **不会执行**；只有 RANGED_ATTACK 与 heal 不冲突。
        // 近战贴脸那一 tick 必须先 attack，否则就是「一直奶、一刀不砍」
        // （实测 shard2_78478078_3：15A/1H 打 1A+1RA invader，只自愈不输出）。
        let meleeStrike = !!em && !ranged && this.getActiveBodyparts(ATTACK) > 0
            && this.pos.getRangeTo(em.pos) <= 1;
        // ★ 治疗：**每一 tick 都要做**，不能放进「没有敌人」的分支里。
        //
        // 原来的写法是 `if (em) { attack...; return; }`，只要有目标就直接返回 ——
        // 而那个目标经常是 10 万血、打不动的 invaderCore（见上面选敌的注释）。
        // 于是治疗分支永远执行不到：挖矿爬被 source keeper 咬着掉血，旁边的防守爬
        // 在自顾自地砍 core / 只自愈，矿工就这么被磨死（W34N55 一晚上丢了 13 只爬）。
        //
        // 现在：不管有没有敌人，都先救 3 格内**掉血比例最高**的己方爬（rangedHeal，
        // ≤3 格；贴身时用 heal 效率更高）。没有伤员时才自愈。唯一例外是近战
        // 贴脸出手的 tick（meleeStrike）：heal 会让 attack 被引擎跳过，所以那一 tick
        // 只 attack；打不到时的自愈/救人照旧。
        // 排除自己（e !== this）：否则守军打完 Keeper 自己掉血后会被当成「伤员」，
        // 触发下面 `if (healingAlly || hurt.length) return;` 原地罚站 60~80t 回满血，
        // 错过提前赶往最低冷却 keeperLair 蹲守（shard2 E56S26 t=78867408 实测）。
        let hurt = this.pos.findInRange(FIND_MY_CREEPS, 3, { filter: e => e !== this && e.hits < e.hitsMax });
        let healingAlly = false;
        if (!meleeStrike) {
            if (hurt.length) {
                hurt.sort((a, b) => a.hits / a.hitsMax - b.hits / b.hitsMax);
                let ally = hurt[0];
                let code = this.pos.getRangeTo(ally) <= 1 ? this.heal(ally) : this.rangedHeal(ally);
                if (code == ERR_NOT_IN_RANGE) pro.defenseStep(this, ally, 1);
                healingAlly = true;
            } else if (this.hits < this.hitsMax) {
                this.heal(this);
            }
        }
        this.memory.dontPullMe = false;

        if (em) {
            // 攻击手段跟着**实际体型**走：远程体型（风筝反制，RA 部件没有 ATTACK）
            // 在 range 3 用 rangedAttack 对射，近战体型贴身 attack。
            //
            // 原来只调 this.attack(em)：远程体型没有 ATTACK 部件，attack 恒返回
            // **ERR_NO_BODYPART（-12）≠ ERR_NOT_IN_RANGE（-9）**，moveTo 永远不会
            // 被调用 —— 防守爬在门口锁定目标后一步都不走，满血站到 ttl 耗尽
            // （实测两只钉死在 (0,17)/(49,17) 门格对上，接替兵进来也接着站）。
            // attack/rangedAttack 没真正生效（含跨房边界的 -7）就继续接近目标。
            if (!ranged) {
                // ===== 近战对拼规则：**能不能赢算了再打**，不是无脑贴脸 =====
                //
                // 引擎事实（screeps/engine 源码）：
                //   · source keeper **不追人**（creeps/keepers/pretick.js：每 tick 走向
                //     自己记住的 source，只打 range 1 内的目标）→ 打不过可以退，退开它
                //     就回矿点，range 4 只吃 10/发而自愈 132/发 → 4 格是免费医院。
                //   · invader / 玩家爬**会追**（invaders/findAttack.js：findClosestByPath
                //     直追最近的敌人）→ 退了它照样贴上来，白丢一轮输出，还不如站着对拼。
                //   · keeper 伤害：贴身 10 ATTACK×30 + 10 RA×10 = 400/发；range 2 = 100、
                //     range 3 = 40、range 4 = 10、≥5 = 0（远程按距离 [10,10,4,1]/部件）。
                //
                // 对拼账（用**自己的实际部件**算，不写死）：
                //   我们每 tick 输出 30×ATTACK 数、自愈 12×HEAL 数；
                //   对方贴身总伤害 = Σ(30×其 ATTACK + 10×其 RA)。
                //   总伤害 ≥ 输出+自愈 时这场对拼**赢不了**（两只 keeper 贴身 = 800 >
                //   660+132 = 792，实测就是这个数才输的）→ 那就别贴，退到 4 格自愈等队友。
                let keeper = !!(em.owner && em.owner.username == "Source Keeper");
                let partCnt = (c, part) => typeof c.getPartCnt == "function" ? c.getPartCnt(part)
                    : typeof c.getActiveBodyparts == "function" ? c.getActiveBodyparts(part)
                    : (c.body || []).filter(p => p && p.type == part && p.hits !== 0).length;
                let ours = 30 * partCnt(this, ATTACK) + 10 * partCnt(this, RANGED_ATTACK) + 12 * partCnt(this, HEAL);
                for (let mate of pro.defenseAllies(this.room)) {
                    if (!mate || mate === this || mate.memory?.role != "outerHarvestDefenser") continue;
                    if (!mate.pos || !this.pos || mate.pos.getRangeTo(this.pos) > 8) continue;
                    ours += 30 * partCnt(mate, ATTACK) + 10 * partCnt(mate, RANGED_ATTACK) + 12 * partCnt(mate, HEAL);
                }
                let incoming = 0;
                pro.defenseHostiles(this.room).forEach(c => {
                    // 半径 5：这一场里「很快能加入」的敌人都算进来（keeper 平地 0.35 格/tick，
                    // 5 格外 15 tick 内就到场）。只看 3 格会导致「贴上去才发现打不过 →
                    // 退开 → 敌人不在 3 格内又判定能打 → 再贴」的来回抖。
                    if (this.pos.getRangeTo(c.pos) > 5) return;
                    incoming += 30 * c.getActiveBodyparts(ATTACK)
                        + 10 * c.getActiveBodyparts(RANGED_ATTACK);
                });
                let winnable = incoming < ours;
                // Overmind SourceReaper 接战纪律（sourceKeeperReeper.ts:122）：
                //   - 接战前（range >= 4）：只要不满血就原地/退后自愈到满血（hits == hitsMax）；
                //   - 已经投入战斗（range <= 3）且本场 winnable：直接贴脸收掉（不在 70% 血量中途逃跑，
                //     否则前几版每只 Keeper 都被拖到 40~60 tick 才死）；
                //   - 仅当算下来打不过（多只 Keeper）或极低血（<35%）且未进入收尾时才撤退回血。
                // finishing 计入 attackBackPower（对阵近战 Keeper 实际每秒伤害翻倍）。
                let meleeDps = 30 * partCnt(this, ATTACK) * (keeper ? 2 : 1);
                let finishing = em.hits <= meleeDps * 2;
                if (keeper) {
                    let rangeToEm = this.pos.getRangeTo(em.pos);
                    let healing = !!this.memory.keeperHealing;
                    if (!winnable) healing = true;
                    else if (!healing && rangeToEm >= 4 && this.hits < this.hitsMax) healing = true;
                    else if (!healing && em.hits >= 4500 && this.hits < 4800) healing = true;
                    else if (healing && winnable && this.hits >= this.hitsMax) healing = false;
                    if (!finishing && !healing && this.hits < this.hitsMax * 0.35) healing = true;
                    if (healing) this.memory.keeperHealing = Game.time;
                    else delete this.memory.keeperHealing;
                    if (!finishing && healing) {
                        if (meleeStrike && this.hits < this.hitsMax
                            && this.getActiveBodyparts(HEAL) > 0) this.heal(this);
                        // 远离目标必须用 flee 步：moveTo(em,{range:4}) 在已贴身时不后退。
                        if (rangeToEm < 6) {
                            let step = pro.outerKeeperFleeStep(this, em);
                            if (step) { this.memory.fleeStep = { x: step.x, y: step.y, t: Game.time }; pro.defenseStep(this, step, 0); }
                        } else if (rangeToEm > 6) {
                            pro.defenseStep(this, em, 6);
                        }
                        return;
                    }
                }
                // 账算得赢（或对手会追人退不掉）→ 贴脸对拼，输出最大化
                let ret = this.attack(em);
                // 贴身命中后**原地攻击，不再朝目标格移动**（用户 2026-11-26）。
                // 旧实现照搬 Overmind attackAndChase，每 tick 都发一次向敌方位的
                // move；双方一起迈步时会互换位置/反复对穿，命中节奏被打断。
                if (ret == OK) return;
                if (ret != ERR_NO_BODYPART) {
                    pro.defenseStep(this, em, 1);
                }
                return;
            }
            let ret = this.rangedAttack(em);
            let keeperFight = keeperOnly && em.owner && em.owner.username == "Source Keeper";
            if (keeperFight) {
                // Keeper 近战 300+远程100，贴脸就死。射程 3 打完立即后撤到 4 格，
                // 4 格外的回血 tick (120) 足以盖过下一发远程 (100/只)；
                // 距离 <3 时更要先把距离拉回 3+，不能原地站桩。
                let dist = this.pos.getRangeTo(em.pos);
                if (dist < 3 || (dist === 3 && ret === OK)) {
                    let away = pro.outerKeeperFleeStep(this, em);
                    if (away) pro.defenseStep(this, away, 0);
                } else if (ret != OK && ret != ERR_NO_BODYPART) {
                    pro.defenseStep(this, em, 3);
                }
            } else if (ret != OK && ret != ERR_NO_BODYPART) {
                pro.defenseStep(this, em, 3);
            }
            // Overmind hydralisk 语义：血 <90% 就风筝后撤一格（保持 3~4 格对射）；
            // 单 keeper 时贴近近战 reaper 当奶妈（rangedHeal 接战中的队友）。
            // Keeper-only 房间：远程体型 15RA/10H 对 1~2 只 Keeper；90% 就撤会
            // 原地抖永远打不出输出，因此 1~2 只时低于 40% 才撤，3 只贴到 4 格内
            // 则 90% 提前撤。
            // 3 只以上 Keeper 同时贴到 4 格内：300/发 vs 120 自疗，13t 内会打光 MOVE 缓冲，
            // 必须 90% 血就提前后撤（此时 MOVE 还够 0.5 速甩开 0.25 速的 Keeper）。
            let nearKeeperCnt = keeperFight ? pro.defenseHostiles(this.room).filter(h =>
                h && h.owner && h.owner.username == "Source Keeper" && pro.outerHostileIsThreat(h)
                && this.pos.getRangeTo(h.pos) <= 4).length : 0;
            let keeperFleeRatio = keeperFight ? (nearKeeperCnt >= 3 ? 0.9 : 0.4) : 0.9;
            if (this.hits < this.hitsMax * keeperFleeRatio) {
                // 风筝后撤：**PathFinder 绝不能每 tick 跑**。
                //
                // 实测（10-04 第 16 轮）防守爬交战期单项 **13.72 CPU/tick**，热点就是
                // 旧版每 tick 都对低于 90% 血的防守爬重算 flee 搜索，连带重建
                // 代价矩阵。只缓存选到的单步，不跳过实际移动；到达或 4 tick 后再算。
                // 缓存写在 creep.memory 里（creep 对象每 tick 重建，不能挂在对象上）。
                let fs = this.memory.fleeStep;
                if (!fs || Game.time - fs.t >= 4 || (this.pos.x == fs.x && this.pos.y == fs.y)) {
                    let step = PathFinder.search(this.pos, { pos: em.pos, range: 5 },
                        { flee: true, maxRooms: 1 }).path[0];
                    if (step) {
                        fs = this.memory.fleeStep = { x: step.x, y: step.y, t: Game.time };
                    } else {
                        delete this.memory.fleeStep;
                        fs = null;
                    }
                }
                if (fs) this.moveTo(new RoomPosition(fs.x, fs.y, this.room.name));
            } else if (!keeperFight && pro.defenseHostiles(this.room).filter(h => pro.outerHostileIsThreat(h)).length == 1) {
                let reaper = pro.defenseAllies(this.room).filter(c =>
                    c.memory.role == "outerHarvestDefenser" && c != this && c.memory.targetId)[0];
                if (reaper && reaper.hits < reaper.hitsMax && this.pos.getRangeTo(reaper) <= 3) {
                    this.rangedHeal(reaper);
                } else if (reaper && this.pos.getRangeTo(reaper) > 3) {
                    pro.defenseStep(this, reaper, 3);
                }
            }
            // 自愈/救人都已在上面做过；这里只在还在掉血且没在救别人时补一次自愈。
            if (!healingAlly && this.hits < this.hitsMax) this.heal(this);
            return;
        }
        // 有伤员在场（且自己不是那个伤员）就专心救人，先别去巡逻/贴窝。
        if (healingAlly || hurt.length) {
            return;
        }

        // 没有敌人也没有伤员 → 回到自己认领的窝旁边贴守。
        //
        // ★ 2026-10-20 重写（用户：defenser 不干活、没人去打最后那只 keeper）。
        //
        // 原策略是「有倒计时就守**最快要出**的那个窝」。它有两个致命后果，实测 W34N55：
        //   · **同组两只爬都选中同一个窝** ⇒ 同组另一个窝永远没人；
        //   · keeper **活着**的窝 `ticksToSpawn` 恒为 undefined（窝上还有 keeper 时不会
        //     再排下一只），于是它在「选倒计时最小」里**永远垫底** ⇒ 最该打的窝排最后。
        //     实测 keeper 满血 5000/5000 站在 (4,16)（紧贴 7,17 窝）一整天没人碰，而两只
        //     防守爬都守在 30 多格外的 41,14；另一组两只在 36,29 附近来回对调（净位移为 0）。
        //
        // 现在的分工：
        //   · 先排优先级：**有活体 keeper 的窝优先**，其次出怪倒计时小的；
        //   · 同组人够（≥ 窝数）→ 按**同伴名字序**取自己的槽位，一人守一个窝，确定性分工；
        //   · 人比窝少 → 有 keeper 的窝钉住（不清掉它，矿工就会被咬），否则按 dwell 轮换。
        if (posts.length) {
            let wp = pro.outerDefensePatrolTarget(this, posts);
            // 贴着窝站（range 1）。隔三格是打不到刚出窝的 keeper 的，
            // 而且只有贴着才会成为「最近的爬」，把 keeper 钉在原地。
            // **同组多只防守爬按名字序错开驻守距离**（用户 2026-11-21：待命时两只
            // 一直对穿/堵路）。第 1 名贴窝 range1、第 2 名 range2、第 3 名 range3——
            // 确定性、不来回换位，保证两只不同格；不同组各一只时 mates.length=1，
            // 行为与原来完全一致（仍贴窝 range1）。
            let standRange = 1;
            let mates = pro.defenseAllies(this.room)
                .filter(c => c.memory.role == "outerHarvestDefenser"
                    && c.memory.defenseGroup === this.memory.defenseGroup)
                .map(c => c.name).sort();
            if (mates.length >= 2) {
                let slot = mates.indexOf(this.name);
                if (slot >= 0) standRange = 1 + (slot % 3);
            }
            if (this.hits < this.hitsMax && this.getActiveBodyparts(HEAL) > 0) this.heal(this);
            if (wp && !this.pos.inRangeTo(wp.pos, standRange)) {
                this.moveTo(wp.pos, { range: standRange });
            }
            return;
        }

        // 用户 2026-12-06（shard2 E52S26）：没有活体威胁、也没有窝可守时，
        // 看到**已部署的 1 级以下** invader core 直接拆（1 级不刷怪、无塔；
        // 2 级起交给 coreBuster 专队）。之前这里只 park/回收，core 就在旁边
        // 干等专队走完 150+ tick 的行军。
        let idleCore = pro.defenderCoreTarget(this.room);
        let coreMelee = this.getActiveBodyparts(ATTACK) > 0;
        let coreRanged = this.getActiveBodyparts(RANGED_ATTACK) > 0;
        if (idleCore && (coreMelee || coreRanged)) {
            let coreDist = this.pos.getRangeTo(idleCore.pos);
            if (coreMelee && coreDist <= 1) {
                // 近战命中 tick：heal 会顶掉 attack（引擎冲突表），这一 tick 不奶。
                this.attack(idleCore);
                return;
            }
            if (coreRanged && coreDist <= 3) this.rangedAttack(idleCore);
            let keepRange = coreRanged && !coreMelee ? 3 : 1;
            if (coreDist > keepRange) pro.defenseStep(this, idleCore, keepRange);
            if (this.hits < this.hitsMax) this.heal(this);
            return;
        }

        // **没有窝可守时不许再朝任务目标（能量矿的容器）走**。
        // 实测 shard2 E52S29（2026-11-21）：普通矿房 lair=0 ⇒ outerDefensePosts 返回空，
        // 两只防守爬于是都朝同一个 station 容器走，每 tick 互相把对方挤开 ——
        // 就是用户看到的「对穿/堵路」（两只位置逐 tick 互换）。
        // 只有任务目标是**矿物/存款**（有 mineralType）时才需要贴上去守；
        // 纯能量矿房就原地待命，等安静期到点退役。
        let obj = this.headTaskObj();
        let mineralTarget = obj && obj.mineralType !== undefined;
        if (mineralTarget) {
            if (!this.pos.inRangeTo(obj, 3)) this.moveTo(obj);
        } else if (!pro.parkOuterDefender(this)) {
            // 用户 2026-12-06：驻守不堵路——附近找不到能站的空位就回收
            //（recycle 也行），绝不站在原地堵门/堵路。
            this.popTask().addTask([UtilsTask.taskData("recycleCreep")]).execLastTask();
        }
    }
};
Creep.prototype.registerStationSourcesDefenseOutRoom = function () {
    // let rm = Memory.rooms[this.memory["roomName"]];
    let head = this.headTask();
    let rm = Memory.rooms[head.roomName];
    if (rm && rm[pro.stationName] && rm[pro.stationName][head.id]) {
        let source = rm[pro.stationName][head.id];
        let rmHarList = source["defenseCreeps"] || [];
        // 同 registerStationSourcesCarryOutRoom：内容变化才写回
        let changed = false;
        let alive = [];
        for (let id of rmHarList) {
            if (Game.getObjectById(id)) alive.push(id);
            else changed = true;
        }
        if (!alive.includes(this.id)) {
            alive.push(this.id);
            changed = true;
        }
        if (changed) source["defenseCreeps"] = alive;
    }
};


/** 搬运修路策略 */
Creep.prototype.harvestEnergyOuterCarryRoadBuilder = function () {
    let task = this.lastTask();
    // 路线维修爬同样在矿房里干活 → 撤退政策一视同仁（任务里矿房叫 mineRoom）。
    // 例外：已经在矿房外、且正在回主房（roadDir=1）的爬只是路过安全区，
    // 不能拦着它回主房卸货；只有「还要进矿」的才继续撤退。
    // 旧任务的 roadBuilder 可能没有 mineRoom（实测 E58S29 carrier
    // shard2_78523945_2：任务只有 roomName=E56S29，明明在矿房里被 Invader
    // 打到 190 血也不撤，最后阵亡）。任务缺 mineRoom 时，以「当前正在
    // 矿房里」为准补一道撤退闸；已在矿房外回程的仍按原放行规则。
    let retreatRoom = task && task.mineRoom;
    if (!retreatRoom && task && this.room && this.memory.roomName
        && this.room.name !== this.memory.roomName
        && pro.outerRetreatCheck(this.room.name)) retreatRoom = this.room.name;
    if (retreatRoom && pro.outerRetreatCheck(retreatRoom)
        && !pro.outerCarrierReturningDuringRetreat(this, task))
        return pro.outerRetreatMove(this, false);
    let target = this.lastTaskObj();
    // Migrate an active legacy edge-link task in place. Preserve its task stack,
    // payload, and cached-path index; only restore the source-to-storage endpoint.
    if ((target && target.structureType == STRUCTURE_LINK)
        || (!target && task.roadDir !== -1 && task.roomName === this.memory?.roomName)) {
        let home = this.mainRoom();
        if (!home || !home.storage) return;
        target = home.storage;
        task.id = target.id;
        task.roomName = target.pos.roomName;
        task.x = target.pos.x;
        task.y = target.pos.y;
        task.roadDir = 1;
        delete task.edgeLinkWait;
    }
    let data = task.mineRoom && Memory.rooms[task.mineRoom]
        && Memory.rooms[task.mineRoom][pro.stationName]
        && Memory.rooms[task.mineRoom][pro.stationName][task.stationId];
    if (!target) {
        // An out-of-view endpoint is not an arrival. Travel with the saved
        // coordinates; if the endpoint is gone in sight, yield after popping
        // so the parent cannot rebuild and execute this child in the same tick.
        if (task.roomName && this.room.name !== task.roomName
            && Number.isInteger(task.x) && Number.isInteger(task.y)
            && task.x >= 0 && task.x < 50 && task.y >= 0 && task.y < 50) {
            const dir = task.roadDir === -1 ? -1 : 1;
            if (!data || !pro.moveOuterCarrierOnRoad(this, task, data, dir)) {
                if (!pro.outerTransitHold(this, task.roomName))
                    this.moveTo(new RoomPosition(task.x, task.y, task.roomName), {reusePath:20});
            }
        } else this.popTask();
        return;
    }
    let complete = !data || pro.outerRoadComplete(data);
    if (data && complete) {
        const root=this.headTask?.();
        if (root?.roadBootstrap) delete root.roadBootstrap;
    }
    let canBuild = this.getPartCnt(WORK) > 0 && this.getActiveBodyparts(WORK) > 0;
    // 修路把能量修光时，不能继续空手往主房 storage 走：掉头回该矿点的
    // container 补能，补到能量后再沿路回程继续修。只有已经在回矿方向的
    // 任务（roadDir=-1）才放行，避免每 tick 重建任务。
    if (task.keepBuilding && data && this.store[RESOURCE_ENERGY] === 0
        && task.roadDir != -1) {
        let nextTarget = pro.getOuterMineTarget(data);
        if (nextTarget) {
            this.popTask();
            let ops = {
                mineRoom: task.mineRoom,
                stationId: task.stationId,
                keepBuilding: true,
                roadDir: -1,
            };
            if (nextTarget.pos) {
                this.addTask(UtilsTask.task(nextTarget, "harvestEnergyOuterCarryRoadBuilder", undefined, ops));
            } else {
                this.addTask(UtilsTask.taskOutView(data.container, nextTarget.roomName,
                    nextTarget.x, nextTarget.y, "harvestEnergyOuterCarryRoadBuilder", undefined, ops));
            }
            this.execLastTask();
            return;
        }
    }
    // Older deployments put every carrier (including pure CARRY/MOVE haulers)
    // into the keepBuilding loop. They can never make progress there, so they
    // kept returning to the source instead of delivering to Storage. Let such
    // legacy haulers immediately resume the normal delivery task, still on the
    // cached road (the builder task moves along it even without WORK parts).
    if (task.keepBuilding && !canBuild && this.store[RESOURCE_ENERGY] > 0) {
        this.popTask();
        let dropHome = this.mainRoom();
        let dropOff = pro.outerCarryDropOff(dropHome);
        if (!dropOff) return;
        this.addTask([
            UtilsTask.task(dropHome.storage, "fillRes", undefined, { resType: RESOURCE_ENERGY }),
            UtilsTask.task(dropOff, "harvestEnergyOuterCarryRoadBuilder", undefined, {
                mineRoom: task.mineRoom, stationId: task.stationId, roadDir: 1,
            }),
        ]);
        return this.execLastTask();
    }
    // Once the final road site has become a road, do not keep a WORK carrier
    // shuttling empty-handed. Deliver its remaining load before returning to
    // the source container, still walking the cached road.
    if (task.keepBuilding && complete && this.store[RESOURCE_ENERGY] > 0) {
        this.popTask();
        let doneHome = this.mainRoom();
        let doneDropOff = pro.outerCarryDropOff(doneHome);
        if (!doneDropOff) return;
        this.addTask([
            UtilsTask.task(doneHome.storage, "fillRes", undefined, { resType: RESOURCE_ENERGY }),
            UtilsTask.task(doneDropOff, "harvestEnergyOuterCarryRoadBuilder", undefined, {
                mineRoom: task.mineRoom, stationId: task.stationId, roadDir: 1,
            }),
        ]);
        return this.execLastTask();
    }
    // 到达端点：先填充所有能量到 storage（即使道路未修完也要先送货），
    // 然后才决定掉头修路或返回矿区。
    //
    // 注意这里原来多了一个 `|| this.store[RESOURCE_ENERGY] == 0`：**空载时不论
    // 人在哪**都会进这个分支并 `popTask()`。任务栈一旦被扒空，全代码库没有任何
    // 地方会再给它补任务 —— 爬就永久闲置在原地。W33N55 实测 6 只空载 carrier
    // （`lastTask()` 已经是 undefined）就这样趴在 storage 附近不动：0 能量、
    // 占着格子、照常吃 CPU，从外面看就是「堵车」。
    // 只有拿不到矿区信息（data 为空、无处可去）时才允许把任务清掉。
    let noRoute = !data;
    if ((this.room.name === (target.pos?.roomName || task.roomName) && this.pos.isNearTo(target))
        || (this.store[RESOURCE_ENERGY] == 0 && noRoute)) {
        if (target && target.store && this.store[RESOURCE_ENERGY] > 0) this.transfer(target, RESOURCE_ENERGY);
        // 修路爬空手到达矿区容器：先补能，再生成回程任务。withdraw 的
        // store 更新可能在本 tick 末才体现，所以用 refilled 记住本次成功。
        let refilled = false;
        if (data && data.container && target && target.id == data.container
            && this.store[RESOURCE_ENERGY] <= 0 && target.store
            && target.store[RESOURCE_ENERGY] > 0) {
            if (this.withdraw(target, RESOURCE_ENERGY) == OK) refilled = true;
        }
        this.popTask();
        if (task.keepBuilding && (this.store[RESOURCE_ENERGY] > 0 || refilled) && data) {
            // 确定完成后再退出：端点强制刷新完成度检查
            complete = pro.outerRoadComplete(data, true);
            if (!complete) {
                let backHome = this.mainRoom();
                let nextTarget = task.roadDir == 1 ? pro.getOuterMineTarget(data)
                    : pro.outerCarryDropOff(backHome);
                let ops = {
                    mineRoom: task.mineRoom,
                    stationId: task.stationId,
                    keepBuilding: true,
                    roadDir: task.roadDir == 1 ? -1 : 1,
                };
                if (nextTarget && nextTarget.pos) {
                    this.addTask(UtilsTask.task(nextTarget, "harvestEnergyOuterCarryRoadBuilder", undefined, ops));
                } else if (nextTarget) {
                    // getOuterMineTarget 在**看不到容器**时返回的是 RoomPosition
                    // （有 x/y/roomName，**没有 .pos**），直接喂 UtilsTask.task 会抛
                    // `UtilsTask.task: invalid target for harvestEnergyOuterCarryRoadBuilder`
                    // —— 实测 shard3_83436569_2 在外矿失视野期间每 tick 抛一次，
                    // 这只修路爬就此卡死（HelperError 也把它记成一条线上错误）。
                    // 用 taskOutView 显式写坐标 + 容器 id：走到有视野的地方
                    // lastTaskObj() 会重新解析成真对象。
                    this.addTask(UtilsTask.taskOutView(data && data.container, nextTarget.roomName,
                        nextTarget.x, nextTarget.y, "harvestEnergyOuterCarryRoadBuilder", undefined, ops));
                }
            }
        }
        // Transfer/withdraw are intents; store still reflects the old load.
        // Execute the next task next tick instead of immediately reversing it.
        return;
    }
    // 旧任务没有 roadDir 时曾使 pathIndex += undefined 变成 NaN。外矿路径
    // 由 source 指向 storage，默认正向即可兼容历史任务并保持路线唯一。
    let roadDir = task.roadDir == -1 ? -1 : 1;
    task.roadDir = roadDir;
    // 规划路径：固定路线修路，路点索引增量推进（O(1)，不每 tick 全路径扫描）
    let roadPath = data && pro.getOuterRoadPath(data);
    if (roadPath && roadPath.length) {
        // Exit tiles are special: a creep may arrive on a cached border point
        // while its task index still names that same point. Force one exact
        // cached step immediately, otherwise it can repeatedly select the
        // border as its own movement target and never enter the next tile.
        let borderIndex = this.pos.isBorder() ? pro.nextRoadPathIndex(roadPath, this.pos) : undefined;
        if (this.pos.isBorder() && borderIndex.dist == 0) {
            let nextIndex = borderIndex.index + roadDir;
            if (nextIndex >= 0 && nextIndex < roadPath.length) task.pathIndex = nextIndex;
            let borderCode = pro.stepFromOuterRoadPoint(this, roadPath, borderIndex.index, roadDir);
            if (borderCode != ERR_NO_PATH) return;
        }
        // A road builder must finish the nearest existing road site before
        // continuing along the route. This prevents a single carrier from
        // walking past several sites, spreading a tiny amount of progress
        // across all of them, and then starving Storage indefinitely.
        let pendingSite = canBuild && this.store[RESOURCE_ENERGY] > 0
            ? pro.nearestOuterRoadSite(roadPath, this.pos) : undefined;
        if (pendingSite) {
            task.pathIndex = pendingSite.index;
            if (!this.pos.inRangeTo(pendingSite.site, 3)) {
                this.moveTo(pendingSite.site, { range: 3, reusePath: 10, visualizePathStyle: { stroke: '#fffa00' } });
            } else {
                this.build(pendingSite.site);
            }
            return;
        }
        let pathIndex = task.pathIndex;
        if (pathIndex == undefined) pathIndex = roadDir == 1 ? 0 : roadPath.length - 1;
        let wp = roadPath[Math.max(0, Math.min(pathIndex, roadPath.length - 1))];
        let dist = wp.roomName == this.pos.roomName ? Math.max(Math.abs(wp.x - this.pos.x), Math.abs(wp.y - this.pos.y)) : 999;
        if (dist > 1) {
            // 偏离路径（或路径刚重算）：重新定位到最近路点
            pathIndex = pro.nextRoadPathIndex(roadPath, this.pos).index;
        } else if (dist == 0) {
            pathIndex += roadDir; // 到达当前路点，前进
        } else if (pro.outerRoadPointOccupied(this, wp)) {
            // 站在路点旁边、而路点被别的爬长期占着（keeper 站容器格是常态，
            // 容器格又常常就是 `path[0]`）：旧代码在 dist==1 时既不前进也不
            // 跳过，每 tick moveTo 到那一格 → 引擎「目标格被占」静默取消 →
            // 报 OK 但一格没走，直到 outerRoadStuck 攒到 25 才靠「作废整条
            // 共享路线 + 原生 moveTo」脱身（每趟回程白烧 ~25 tick）。
            // 实测 2026-11-25 shard2 E57S29 矿点：满载车轮流卡在 (24,5)→(25,4)
            // 与 (30,20)→(31,21)，两个目标格都是 keeper 站桩的容器。
            // 路点只是路由提示 ⇒ 沿路线跳一格（最多 3 格，防连环占位）。
            let skip = pro.skipOccupiedRoadPoint(roadPath, pathIndex, roadDir, this, 3);
            if (skip >= 0) pathIndex = skip;
        }
        pathIndex = Math.max(0, Math.min(pathIndex, roadPath.length - 1));
        task.pathIndex = pathIndex;
        wp = roadPath[pathIndex];
        // ── 走路的爬不许被派到「自己脚下」当路点（0.78.328）──────────────────
        // `moveToOuterRoadPoint` 见到 range==0 会直接 return OK —— 那是给「到达
        // 终点」用的语义。可它一旦落在**沿路行进**的中间路上，这一 tick 就一次
        // `creep.moveTo` 都没发：对穿/让路/绕一格全靠 moveTo 触发，不发就等于从
        // 交通系统里消失，对向的车永远配不上对，单格宽的路直接死锁。
        // 实测 2026-11-25 shard2 E57S29：满载车 (2,10) 连续 13+ tick
        // `outerRoadMoveTarget` 就是自己脚下，位置一格没动，`outerRoadStuck`
        // 还因为目标/位置没变而停在 0（脱困闸门全不响）；同一条路上 6 只车
        // （3 满载回程 + 3 空车进矿）反向对撞 100+ tick，两个容器双双顶满 2,000。
        //   · 前方还有路点 ⇒ 沿路线再推一格（只推一格）；
        //   · 已经推到端点 ⇒ 交回任务目标的原生寻路（与 moveOuterCarrierOnRoad
        //     的「走到路线尽头」同一条兜底，绝不静默 return OK）。
        if (wp.roomName == this.pos.roomName && wp.x == this.pos.x && wp.y == this.pos.y) {
            let ahead = pathIndex + roadDir;
            if (ahead >= 0 && ahead < roadPath.length) {
                pathIndex = ahead;
                task.pathIndex = pathIndex;
                wp = roadPath[pathIndex];
            } else {
                return this.moveTo(target, { reusePath: 5, visualizePathStyle: { stroke: '#fffa00' } });
            }
        }
        // 只操作缓存路线的当前/相邻路点。Creep 在被挤开或跨房转向时不能
        // 顺手在偏离路线的格子铺路，否则会消耗全局 construction site 配额。
        let onRoadPath = [pathIndex - 1, pathIndex, pathIndex + 1].some(i => {
            let p = roadPath[i];
            return p && p.roomName == this.pos.roomName && p.x == this.pos.x && p.y == this.pos.y;
        });
        if (canBuild && onRoadPath && !this.pos.isBorder()
            && !pro.outerRoadContainerTile(this.room, this.pos.x, this.pos.y)) {
            const structures = this.pos.lookFor(LOOK_STRUCTURES);
            if (pro.outerRoadCanShareTile(structures)) {
                let road = structures.find(e => e.structureType == STRUCTURE_ROAD);
                if (road) {
                    if (road.hits < road.hitsMax / 10 * 9) {
                        this.$repair(road)
                    } else {
                        // **危急优先**（Overmind RoadLogistics.criticalThreshold = 0.25）：
                        // 本格健康时向前扫 3 个路点，有 hits < 25% 的路就隔格修
                        // （repair 合法 range 3）—— 不等搬运路过完这一整趟，
                        // 防止它烂到 0 消失后再花一整趟重建。只扫缓存路线上的格子。
                        for (let i = pathIndex + 1; i <= pathIndex + 3; i++) {
                            let wpAhead = roadPath[i];
                            if (!wpAhead || wpAhead.roomName != this.room.name) break;
                            // 容器格不需要路（用户 2026-11-29）：容器底下的旧路
                            // 不修，任其自然衰减；继续看后面 3 格里的别的危急路。
                            if (pro.outerRoadContainerTile(this.room, wpAhead.x, wpAhead.y)) continue;
                            let roadAhead = this.room.lookForAt(LOOK_STRUCTURES, wpAhead.x, wpAhead.y)
                                .filter(s => s.structureType == STRUCTURE_ROAD).head();
                            if (roadAhead && roadAhead.hits < roadAhead.hitsMax / 4) {
                                this.$repair(roadAhead);
                                break;
                            }
                        }
                    }
                } else {
                    let cs = this.pos.lookFor(LOOK_CONSTRUCTION_SITES).filter(e => e.structureType == STRUCTURE_ROAD).head();
                    if (cs) {
                        this.$build(cs)
                    } else if (this.ticksToLive > 300 && !pro.roadBlockedByBlueprint(this.pos)
                        && !this.pos.lookFor(LOOK_CONSTRUCTION_SITES).length) {
                        this.pos.createConstructionSite(STRUCTURE_ROAD)
                    }
                }
            }
        }
        let code = pro.moveToOuterRoadPoint(this, task, wp);
        if (code == ERR_NO_PATH || code == ERR_NO_BODYPART) {
            // 走不通：本 tick 先退回原生 moveTo（照样走得动），只有连续失败才作废缓存
            pro.invalidateOuterRoadPath(data);
            this.moveTo(target, { visualizePathStyle: { stroke: '#fffa00' } })
        } else {
            pro.clearOuterRoadPathFail(data);
        }
        return;
    }
    // 还没有可用缓存时只移动，不临时铺一条随机路线；下一次路径计算会
    // 生成唯一的 source → storage 路径后再开始建设。
    this.moveTo(target, { visualizePathStyle: { stroke: '#fffa00' } })
}

/** 搬运策略 */
Creep.prototype.harvestEnergyOuterCarry = function () {
    let task = this.headTask();
    if (task && global.StrategyOuterHarvest?.hasStopRemoteFlag?.(task.roomName))
        return this.popTask().addTask([UtilsTask.taskData("recycleCreep")]).execLastTask();
    if (task && pro.outerRetreatCheck(task.roomName)) return pro.outerRetreatMove(this, false);
    let rm = Memory.rooms[this.headTask().roomName];
    // 载货 TTL 闸（用户 2026-11-29）：回程 pathTime + 余量都付不起的爬不再装货，
    // 能量留在容器里给下一只车；空车自然老死也不会带着一车能量死在路上。
    let boundStation = task && rm && rm[pro.stationName] && rm[pro.stationName][task.id];
    let lowForReturn = !!(this.ticksToLive && boundStation
        && this.ticksToLive < pro.outerCarryReturnTicks(boundStation) + OUTER_CARRIER_LOAD_RETURN_MARGIN);
    // Decide before rebinding, parking or approaching the dock. A carrier
    // filled away from its container must be able to leave immediately.
    const keeperMine = boundStation && this.room.name === task.roomName && rm.outerLairCount > 0;
    const returning = keeperMine && this.store[RESOURCE_ENERGY] > 0
        && (lowForReturn || this.store.getFreeCapacity(RESOURCE_ENERGY) === 0);
    if (keeperMine && !returning && !lowForReturn && pro.outerCarryKeeperLoot(this)) return;
    if (boundStation && !returning) {
        // ── 动态平衡（0.78.225，用户 2026-11-08「carrier 有点不平衡，动态平衡」）──
        // 车与源**静态绑死**（生成时 taskOutView 写死源 id），负载不均或重启期会
        // 摆出「一个容器 1896 满仓压着 keeper 停采、另一个 16 空仓养着闲车」的
        // 错位（W26N59 实测 2026-11-08）。空手且绑定的容器没货时，改绑到同房
        // 另一个 ≥800（≥半整车）有货的矿点——阈值防抖：两边都低时不动，两辆
        // 空车不会互相倒腾。改写是**就地**的（task 对象直接换 id/x/y/stationId），
        // 保留栈位与下方 roadBuilder 子任务；returnPathIndex 作废走新路。
        // 改绑只在**矿区房里**、且距上次改绑超过冷却期才做（用户 2026-11-17：
        // 空车在半路按容器瞬时波动反复掉头，远的矿点 drain 慢更常满而把车吸过去，
        // 近的矿点反而缺车。途中先按自己的绑定抵达矿区，到了再看要不要换边；
        // rebindAt 冷却防止到达新矿点后又立刻换回去）。
        if (this.storeEmpty() && this.pos.roomName == task.roomName && !this.getPartCnt?.(WORK)
            && !(task.rebindAt && Game.time - task.rebindAt < OUTER_REBIND_COOLDOWN)) {
            let pinnedId = task.id;   // 先捕获：carry 任务就地改写后 task.id 会变
            let myData = rm[pro.stationName][pinnedId];
            let myCt = myData && myData[STRUCTURE_CONTAINER] ? Game.getObjectById(myData[STRUCTURE_CONTAINER]) : null;
            let myE = myCt ? (myCt.store[RESOURCE_ENERGY] || 0) : 0;
            // ── 改绑条件必须是**双向**的（0.78.251）──────────────────────────
            // 0.78.225 只写了「我没货、别人有货」这一个方向（本矿点 < 400 才去找
            // ≥800 的另一矿点）。反向的错位它看不见：**别人顶格了**（keeper 已经被
            // 满容器顶死、那面源在空转），而自己这一侧还在正常循环 ⇒ 车永远不换边。
            //
            // 实测 2026-11-15 W26N59（连续 3 次采样、跨度 445 tick）：
            //   矿点 (29,4)  容器 **2000/2000 一直满**、keeper 满仓站桩、
            //                源 2,680 → 2,940 → 3,000（回满 = 这面源 100% 空转）；
            //   矿点 (27,29) 容器 440 → 1,082 正常循环，1 只 1,600 容量的车往返这一侧。
            // 车的静态绑定是 (27,29)，`storeEmpty()` 那一刻它**总是 ≥ 400**
            // ⇒ 旧分支结构上不可达，(29,4) 那 2,000 永远没人搬。
            //
            // 阈值：顶格线取容器容量 2,000 的 95% = 1,900（留 100 的余量吸收
            // keeper 一个交接周期的抖动）；并要求比本矿点明显更满（+200），
            // 否则两个都接近顶格时会每趟来回倒腾。
            let lowMine = !myCt || myE < 400;
            let best = null, bestE = lowMine ? 800 : 1900;
            const home = Game.rooms[this.memory.roomName];
            for (let sid in rm[pro.stationName]) {
                if (sid == pinnedId) continue;
                let d = rm[pro.stationName][sid];
                if (!d || !d[STRUCTURE_CONTAINER] || d.roomName != task.roomName) continue;
                let c2 = Game.getObjectById(d[STRUCTURE_CONTAINER]);
                let e2 = c2 ? (c2.store[RESOURCE_ENERGY] || 0) : 0;
                if (e2 >= bestE && (lowMine || e2 >= myE + 200)
                    && pro.canRebindOuterCarrier(home,this,myData,d)) { best = d; bestE = e2; }
            }
            if (best) {
                (this.memory.tasks || []).forEach(function (t) {
                    if ((t.taskName == 'harvestEnergyOuterCarry' && t.id == pinnedId)
                        || (t.taskName == 'harvestEnergyOuterCarryRoadBuilder' && t.stationId == pinnedId)) {
                        t.id = best.id;
                        t.x = best.x;
                        t.y = best.y;
                        if (t.stationId !== undefined) t.stationId = best.id;
                        delete t.returnPathIndex;
                        delete t.outerRoadMovePos;
                        delete t.outerRoadMoveTarget;
                        delete t.outerRoadStuck;
                        delete t.outerRoadStuckTick;
                    }
                });
                // The registration is the source of truth for replacement demand.
                // Move it with the task now (not when the carrier next enters the
                // mine), removing every stale copy from the old source and ensuring
                // there is exactly one registration at the new source. Older copies
                // at still earlier targets are pruned in the quota-time validation.
                pro.migrateOuterCarrierRegistration(myData, best, this.id);
                task.rebindAt = Game.time;
                this.memory.carryWait=0;
                this.memory.holdWait=0;
                return this.execLastTask();
            }
        }
        if (task.roomName != this.room.name) {
            let data = rm[pro.stationName][task.id];
            // Return trips use the same cached road in reverse. Apart from
            // keeping roads unique, this avoids a fresh cross-room PathFinder
            // search whenever a carrier leaves Storage for the source.
            if (!pro.moveOuterCarrierOnRoad(this, task, data, -1)
                && !pro.outerTransitHold(this, task.roomName)) this.goTo(task);
        } else {
            let sm = rm[pro.stationName][this.headTask().id];
            let container = Game.getObjectById(sm[STRUCTURE_CONTAINER]);
            if (!container && this.storeEmpty() && !lowForReturn) {
                // A reopened mine can lose its container while carriers are
                // already en route. Get off the exit and wait off the road.
                const site = pro.outerSourceContainerSite(this.room, Game.getObjectById(task.id));
                if (site && pro.outerCarryHoldOffRoad(this, sm, site)) return;
            }
            if (container) {
                // ── 干涸的矿点：空手搬运爬不许守在卸货口 / 矿区路线上 ──────────
                //
                // 实测 2026-10-31 W26N59 矿点 (29,4)：容器 0/2000、源卡在 1,500
                // 一动不动；两只空车在 (28,6)/(27,7) **每 tick 互相对穿**（不是站着
                // 不动，是来回换位，lastPos 一直复位所以任何「不动」判据都看不见），
                // 把 keeper 钉在 (27,8) 三格之外 —— 它已经活了 561 tick 还没上过容器。
                // 结果就是「容器空 ⇒ 没人采 ⇒ 容器更空」的自锁。
                //
                // 规则：**容器里没货、自己也没货** 时不要往卸货口凑，退到路线外
                // 2~4 格的待命位等货；容器一有能量，下一 tick 自然回来装。
                // 只挡「凑到卸货口」这一步，不影响装货 / 回程 / 修路（修路在回程任务里）。
                //
                // **不要给这里加时长上限**（0.78.163 加过，0.78.164 拆掉）：空车身上
                // 没有货，「到点回主房」那条路对它根本不成立 —— 回程任务只挂在
                // `if (this.store[RESOURCE_ENERGY] > 0)` 分支下面，空车走到那儿什么也
                // 不做。于是上限一到，车只是从「路线外的待命格」被赶回**卸货口**，
                // 正好把上面那个死锁原样装回去；而且 carryWait 只在**有货回程**时才
                // 清零（见下面的 `this.memory.carryWait = 0`），空车一旦累到 150 就
                // 永久失效 —— 闸门自锁。实测 2026-10-31 05:4x W26N59 (29,4) 又是
                // 容器 0 / 源卡 1,500 / 两只 cw=150 的空车停在 (28,6)/(27,7) /
                // keeper 钉在 (26,8) 53 tick 没动。
                //
                // 待命本身是**从库存推出来的**、每 tick 重算，不是新状态：卸货口一有
                // 能量判据立刻变假，车下一 tick 就回来装，不存在「永久驻留」。
                if (pro.outerCarryShouldHold(this, container)
                    && pro.outerCarryHoldOffRoad(this, sm, container)) {
                    this.memory.holdWait = (this.memory.holdWait || 0) + 1;
                    return;
                }
                // 容器能量不足以喂饱优先级更高的同源搬运爬时，退到路线外待命格让路，
                // 避免两只搬运爬在干/低容器旁来回换位（且不占路、不挡矿工进出）。
                if (pro.outerCarryYieldToLoader(this, container, task)
                    && pro.outerCarryHoldOffRoad(this, sm, container)) {
                    this.memory.holdWait = (this.memory.holdWait || 0) + 1;
                    if (this.store[RESOURCE_ENERGY] > 0) {
                        this.memory.carryWait = (this.memory.carryWait || 0) + 1;
                        let keeperAlive = sm && sm["creeps"] && Game.getObjectById(sm["creeps"][0]);
                        let limit = (keeperAlive || container.store[RESOURCE_ENERGY] > 0) ? OUTER_CARRY_FILL_WAIT : OUTER_CARRY_DRY_WAIT;
                        if (this.memory.carryWait < limit) return;
                    } else {
                        return;
                    }
                }
                if (this.memory.holdPos) delete this.memory.holdPos;
                if (this.memory.holdWait) this.memory.holdWait = 0;
                // 等货结束（卸货口重新有货）：把上一轮的等待计数归零。旧版本把空车的
                // carryWait 写死在 150，不归零的话这趟装到几十能量就会被上限赶回主房。
                if (!(this.store[RESOURCE_ENERGY] > 0) && this.memory.carryWait) this.memory.carryWait = 0;
                if (!this.pos.isNearTo(container)) {
                    // 矿区内部也沿缓存路径反向走到 container，避免 BetterMove
                    // 走出与缓存路径不同的新路线（如 18,40 vs 路径 18,39）
                    let data = rm[pro.stationName][task.id];
                    if (!pro.moveOuterCarrierOnRoad(this, task, data, -1)) this.goTo(container);
                    return;
                }
                // 从 source 旁边的 container / 地上掉落取能量：**只要有空位就补**
                //（原来写的是 `if (this.storeEmpty())`，于是"身上已经有几十一百能量"
                // 的 carrier 永远补不上货：取货分支进不去，而下面的「等攒满再回」
                // 又要求半仓 —— 它就在容器边干等到老死。实测 3 只 carrier 卡在
                // W34N55 容器边 store 10~20/1700，一只还一直往返挂机搬碎货）。
                // 身上的能量可能来自路上捡的墓碑/掉落，属于正常状态，不能当"空手"判。
                // 寿命不够回程（lowForReturn）时**一点都不装**：能量留容器给下一只车。
                if (this.store.getFreeCapacity(RESOURCE_ENERGY) > 0) {
                    if (!lowForReturn) {
                        // 优先捡地上的掉落（keeper 掉落的能量堆），再拿 container 里的
                        //（Overmind 的 hauler 同样是 drops first）。
                        //
                        // **必须按范围找，不能只看自己脚下**：keeper 站在容器上挖矿，
                        // 容器满时溢出的能量全部掉在**容器那一格**；而容器格被 keeper
                        // 占着，搬运爬只能停在旁边 —— 原来用 `this.pos.lookFor(LOOK_ENERGY)`
                        // 永远看不到这堆货。实测 W35N55 三个矿点的容器格上分别堆着
                        // 4758 / 6261 / 719 能量没人捡。引擎的 pickup 判定是
                        // |dx|<=1 && |dy|<=1（engine/src/processor/intents/creeps/pickup.js），
                        // 所以站在容器旁边就能直接捡走。
                        // Keeper salvage already has one assigned vehicle per tile.
                        let drop = keeperMine ? null : pro.outerCarryNearbyDrop(this);
                        if (drop) this.pickup(drop);
                        if (this.store.getFreeCapacity(RESOURCE_ENERGY) > 0 && container.store[RESOURCE_ENERGY] > 0) {
                            let code = this.withdraw(container, RESOURCE_ENERGY)
                            if (code == ERR_NOT_IN_RANGE)
                                this.moveTo(container)
                        }
                    }
                    // 注意：**不要**在这里重置 carryWait —— 同一 tick 里引擎还没把
                    // withdraw 的结果写进 this.store，"有没有进展"判断不出来；而
                    // 「身上有零星能量」是常态（路上捡的墓碑）顺手重置会让
                    // 「干涸等待」永远累积不到上限、又变回死等。计数器只在
                    // 真正出发（回程）时清零，见下面。
                }
                else if (container.store[RESOURCE_ENERGY] != container.store.getUsedCapacity()) { // add by an_w
                    let ResType = Object.keys(container.store).filter(e => e != RESOURCE_ENERGY).head()
                    if (ResType) {
                        let code = this.withdraw(container, ResType)
                        if (code == ERR_NOT_IN_RANGE)
                            this.moveTo(container)
                    }
                }
            }
        }
    }

    // 用户 2026-11-29：只查**脚下这一格**（每 tick，单格 lookFor 很便宜），
    // 不再做 8 格全房扫描（findInRange 是拿全房对象逐个算距离，贵得多）。
    // 路上速度 1 格/tick，踩到掉落/尸体那一格就能捡；周围几格的货留给下一只
    // 路过的空车，不为它偏离路线。寿命不够回程时也不捡，免得带一车能量死在路上。
    if (!keeperMine && !lowForReturn && this.store.getFreeCapacity(RESOURCE_ENERGY) > 0) {
        let dropEnergy = this.pos.lookFor(LOOK_ENERGY).head();
        if (dropEnergy) this.pickup(dropEnergy);
        if (this.store.getFreeCapacity(RESOURCE_ENERGY) > 0) {
            let tombstone = this.pos.lookFor(LOOK_TOMBSTONES).head();
            if (tombstone && tombstone.store && tombstone.store[RESOURCE_ENERGY] > 0) {
                this.withdraw(tombstone, RESOURCE_ENERGY);
            }
        }
    }
    if (this.store[RESOURCE_ENERGY] > 0) {
        // 只要有能量就准备回程。
        let sm = rm && rm[pro.stationName] && rm[pro.stationName][task.id];
        let keeperAlive = sm && sm["creeps"] && Game.getObjectById(sm["creeps"][0]);
        // 攒批再回（别搬碎货），而且**要装满**：
        //   · 矿区还在出货（容器里有货，或 keeper 还活着）：等到装满为止，
        //     上限 OUTER_CARRY_FILL_WAIT。原来只要求半仓就走，于是"到场时容器里
        //     有 1300"就变成"这趟只运 1300" —— 一趟的固定成本完全相同，少运的
        //     400 是纯损失（实测容量 1700 的搬运爬常态化只带 1300 回主房）。
        //   · 矿区确实干涸（没有 keeper 且容器空的）：只等 OUTER_CARRY_DRY_WAIT，
        //     到点带着手上的货走。原来写成「取到就回」，于是容器只剩几十能量时
        //     carrier 会在主房与矿区之间来回搬 10 能量的碎货（实测一只
        //     shard3_83402075_3 一直往返挂机）。
        // 两个上限都只为「绝不楔死」：keeper 活着但被打跑/卡住时到点就撤。
    // 只在**已到矿区**后才计等待：出库途中身上带着顺路捡的能量时
    // carryWait 也会累积，到上限就在半路掉头回家送几十能量、再重新出库，
    // 白跑一个往返（OUTER_CARRY_*_WAIT 的语义是"在容器边等"）。
    if (!returning && task.roomName == this.room.name && this.store.getFreeCapacity(RESOURCE_ENERGY) > 0) {
        let cont = sm && Game.getObjectById(sm[STRUCTURE_CONTAINER]);
            let dry = !cont || !(cont.store[RESOURCE_ENERGY] > 0);
            this.memory.carryWait = (this.memory.carryWait || 0) + 1;
            let limit = (keeperAlive || !dry) ? OUTER_CARRY_FILL_WAIT : OUTER_CARRY_DRY_WAIT;
            if (this.memory.carryWait < limit) return;
        }
        this.memory.carryWait = 0;
        let data = task.roomName && task.id
            ? (Memory.rooms[task.roomName] && Memory.rooms[task.roomName][pro.stationName]
                && Memory.rooms[task.roomName][pro.stationName][task.id]) : undefined;
        let home = this.mainRoom();
        if (!home || !home.storage) return;   // 主房/storage 拿不到：本 tick 跳过（此前这里抛 TypeError 刷 lastError）
        let dropOff = pro.outerCarryDropOff(home);
        let isRoadBuilder = this.getPartCnt(WORK) > 0 && this.getActiveBodyparts(WORK) > 0;
        if (data && !pro.outerRoadComplete(data) && isRoadBuilder) {
            // 道路未修好时只让带 WORK 的专职 carrier 修路。普通搬运爬
            // 仍然沿缓存路线把能量送入 Storage，不能让修路任务饿死主房。
            this.addTask(UtilsTask.task(dropOff, "harvestEnergyOuterCarryRoadBuilder", undefined, {
                mineRoom: task.roomName, stationId: task.id, keepBuilding: true, roadDir: 1,
            }));
        } else {
            let roadTask = [
                UtilsTask.task(home.storage, "fillRes", undefined, { resType: RESOURCE_ENERGY }),
                // 栈顶：沿缓存路线走回主房，到场后卸到 storage。
                UtilsTask.task(dropOff, "harvestEnergyOuterCarryRoadBuilder", undefined, {
                    mineRoom: task.roomName, stationId: task.id, roadDir: 1,
                }) // 想致富先修路：source -> storage
            ]
            this.addTask(roadTask);
        }
        // this.execLastTask();
    }
}



/**
 * Large keeper groups are only for shard3's CPU-saving mode. Elsewhere
 * standard energy keepers cap at 6 WORK (12 energy/tick before repairs).
 */
const LARGE_OUTER_KEEPER_GROUPS = 5;
// 14 组 = 28 WORK + 14 MOVE + 8 CARRY = 50 部件：单次采集 56 能量/tick，
// 足以在 PWR_REGEN_SOURCE 等级 5（26.67/tick）下隔 tick 采集仍覆盖再生。
const LARGE_HOME_KEEPER_GROUPS = 14;


let pro = {
    stationName: "stationSources",
    /**
     * 主房能量保护：storage 可支配能量（扣除 spawn/extension 已耗）低于
     * 阈值时，外矿 keeper/carrier 缓生，优先保证主房自身 spawn、worker、
     * carrier、upgrader 的补员与能量供应。防止外矿爬先吃光能量后触发
     * spawnFailure 连锁，把主房经济拖垮（E53S21 事件：storage 7 万、
     * spawn 74、extension 395、tower 0，主房只剩 3 只爬）。
     * 注意：阈值不能太高——外矿 keeper 是主房的能量输入（挖 E52S21 的
     * 矿运回主房），把它也挡了主房永远起不来。storage 有 2 万以上就
     * 允许外矿 keeper；外矿 carrier（纯消耗）要求 8 万。
     */
    outerMineStarvesSpawnRoom(spawnRoom, isCarrier) {
        if (!spawnRoom || !spawnRoom.my) return true;
        if (!spawnRoom.storage) return false; // 无 storage 的低级房不做限制
        // 可支配能量 = storage + **terminal 里超出市场储备的部分**。
        //
        // 只看 storage 会把「能量暂存在 terminal」变成永久死锁（2026-10-04 实测）：
        // W33N55 的 storage 被抽到 0，而 terminal 里躺着 9.8 万（别的房送来的
        // 救济），可是 carrier 只在 **hive 缺能** 时才去 terminal 取
        // （strategy_highLevel.carrierManager 的 `if (HiveNeedToFill)` 分支），
        // hive 满时这笔钱一动不动。于是 `0 - deficit < 30000` 恒真 →
        // 外矿 carrier 永远不补 → 没有外矿收入 → storage 永远回不来，
        // 整条链把自己锁死（实测锁了几千 tick，6 个矿点 0 只外矿搬运爬）。
        // keeper 是能量输入（低阈值 2 万），carrier 是外矿搬运链必要环节
        // （没它 keeper 挖的能量滞留外矿），阈值也放低到 3 万
        let threshold = isCarrier ? 30000 : 20000;
        let terminalEnergy = spawnRoom.terminal ? (spawnRoom.terminal.store[RESOURCE_ENERGY] || 0) : 0;
        // 市场储备**不能比闸门阈值本身还大**：`reserve = 50000 > threshold = 30000`
        // 意味着 terminal 要超过 5 万才有贡献，而只有超过 8 万才可能过闸 —— 于是
        // terminal 里躺着 48350 也会被判成「只剩 storage 那点」。这是纯口径错误，
        // 和「terminal 的货能不能动」无关：夹一刀到 threshold，语义就回到
        // 「terminal 至少给市场留住 threshold，超出的那部分算可支配」。
        let reserve = Math.min(OUTER_TERMINAL_RESERVE, threshold);
        let disposableEnergy = (spawnRoom.storage.store[RESOURCE_ENERGY] || 0)
            + Math.max(0, terminalEnergy - reserve);
        // ⚠️ **不要**再减 spawn/extension 的缺口。原来是
        //   `disposable = disposableEnergy - (capacity - available)`
        // 意图是「hive 还等着补，那部分算已被占用」。但那个缺口是**瞬时值**：
        // hive 容量 12900，只要正在出爬（3 个 spawn 同时工作很常见），缺口就是
        // 几千到一万四，而它相对 keeper 阈值（2 万）占了 60%+。结果是闸门**跟着
        // 出爬节奏反复开合**，而外矿 keeper 恰恰是主房的能量来源 —— 一关就没收入，
        // 房间更穷，闸门关得更死。2026-10-10 实测 W34N55：
        //   storage 17166 / terminal 24212 / hive 7580/12900
        //   disposableEnergy 21378 → 减掉 deficit 5320 = 16058 < 20000 → 判穷
        //   ⇒ 三个容器 2000/2000 全满、房里 0 只矿工、0 只搬运爬
        // 而且 hive 的补员是由**本房 carrier** 做的，那道闸从来不挡它们 ——
        // 缺口被重复扣了一次。去掉这一项后同一时刻 21378 > 20000，闸门正常放开。
        let disposable = disposableEnergy;
        return disposable < threshold;
    },
    usesLargeEnergyKeeper() {
        return Game.shard?.name === "shard3" && typeof isSaveCpu !== "undefined" && isSaveCpu;
    },
    getHarvesterBodyConfig(energy, isOutRoom, level, data) {
        // 4,000 源在 300 tick 内要挖完，6W 不够；普通远矿仍用 6W。
        let maxGroups = isOutRoom && data?.keeperSource ? 4 : 3;
        if (pro.usesLargeEnergyKeeper()) {
            const configured = Number(Memory.marketSettings?.outerMaxPartCnt);
            maxGroups = level < 8 ? 4 : isOutRoom
                ? (configured > 0 ? Math.floor(configured) : LARGE_OUTER_KEEPER_GROUPS)
                : LARGE_HOME_KEEPER_GROUPS;
            maxGroups = Math.max(1, Math.min(16, maxGroups));
        }
        // 用户 2026-12-07（E34S29）：source 被 PWR_REGEN_SOURCE 强化后，
        // 自然再生 10/tick + 每级 50/15≈3.33/tick 的额外产出，6W（12/tick）
        // 挖不过来。按当前加成等级把 WORK 补到能覆盖再生速率：
        // 每组 2 WORK = HARVEST_POWER*2 = 4/tick。等级上限 16 组 = 50 部件。
        const powerActive = !!(data && Number.isFinite(data.lastPowerTime)
            && Game.time - data.lastPowerTime <= 3000 && (data.lastPowerLevel || 0) > 0);
        let regenCarry = false;
        if (powerActive) {
            const regen = (data.energyCapacity || 3000) / SOURCE_REGEN_TICKS
                + (data.lastPowerLevel || 0) * 50 / 15;
            const need = Math.ceil(regen / (HARVEST_POWER * 2));
            if (need > maxGroups) { maxGroups = need; regenCarry = true; }
        }
        maxGroups = Math.max(1, Math.min(16, maxGroups));
        // 中九房矿工双倍 MOVE（8W/8M）：4 MOVE 的 8W 矿工 3 tick/格 (0.33/s)，
        // 只比出窝 Keeper (0.25/s) 快一点点，2 格贴脸时跑不出射程 3 会在 13 击
        // 内被打死（vlab 实测 t1048/1383/1722）；8 MOVE 可 1 格/tick 甩开。
        const keeperMobility = !!(isOutRoom && data && data.keeperSource);
        const movesPerGroup = keeperMobility ? 2 : 1;
        // 中九房单守军循环已实测稳定（v0.78.747 连续 ~600t 三矿工全程 1900/1900 满血），
        // 移除矿工 1 HEAL 及配套 1 MOVE，省造价。
        const keeperHeal = 0;
        const extraMove = keeperHeal; // HEAL 也计入移速重量：MOVE 数 = WORK+HEAL
        const groupCost = BODYPART_COST[WORK] * 2 + BODYPART_COST[MOVE] * movesPerGroup;
        const carryFor = groups => !isOutRoom && groups === LARGE_HOME_KEEPER_GROUPS
            ? 8
            : regenCarry && groups >= 5 ? Math.min(8, Math.max(3, Math.ceil(groups / 2)))
            : Math.min(2, Math.ceil(groups / 5));
        let num = 0;
        let carry = 0;
        for (let groups = 1; groups <= maxGroups; groups++) {
            const nextCarry = carryFor(groups);
            const cost = groups * groupCost + nextCarry * BODYPART_COST[CARRY]
                + keeperHeal * BODYPART_COST[HEAL] + extraMove * BODYPART_COST[MOVE];
            if (!(cost <= energy)) break;
            num = groups;
            carry = nextCarry;
        }
        // 引擎从 body[0] 开始扣血（_recalc-body 从尾部填满 hits）：WORK 在前、
        // MOVE 垫底；中九矿工配 1 HEAL 垫在 MOVE 前——每波被出窝 Keeper 咬掉
        // 2~3 块 WORK 后，采集中自动回满血复原（HARVEST 16/tick > 再生 13.33）。
        return num ? ManagerCreeps.calcBodyPart([[WORK, num * 2], [CARRY, carry],
            ...(keeperHeal ? [[HEAL, keeperHeal]] : []),
            [MOVE, num * movesPerGroup + extraMove]]) : [];
    },
    skipKeeperHarvestForCpu(creep, source, station) {
        if (!pro.usesLargeEnergyKeeper()) return false;
        const regen = (source.energyCapacity || 3000) / SOURCE_REGEN_TICKS
            + (station && station.lastPowerTime + 3000 > Game.time ? (station.lastPowerLevel || 0) * 50 / 15 : 0);
        const work = creep.getActiveBodyparts?.(WORK) ?? creep.getPartCnt(WORK);
        if (!work || !(regen > 0)) return false;
        // One harvest call yields HARVEST_POWER * WORK (2 * WORK) energy.
        // On shard3 keepers are oversized relative to source regeneration, so
        // spread their harvest intents over several ticks instead of paying
        // the ~0.2 CPU first-intent cost every tick. Keep a small margin so
        // skipped phases never reduce source output. This is unconditional on
        // shard3 (not bucket-gated): recovering the bucket above 5000 used to
        // immediately re-enable every-tick harvest and drain it again.
        const yieldPerCall = work * (typeof HARVEST_POWER === "number" ? HARVEST_POWER : 2);
        let step = Math.floor(yieldPerCall / regen);
        while (step > 1 && yieldPerCall / step < regen * 1.03) step--;
        if (step <= 1) return false;
        return ((creep.ticksToLive || 0) % step) !== 0;
    },
    recordKeeperArrival(creep, task, data) {
        if (!Number.isFinite(creep.ticksToLive) || creep.ticksToLive <= 0) return;
        delete task.keeperArrivalPending;
        // Dedicated estimate: the carrier's pathTime is capped by road
        // length and doesn't necessarily reflect slow terrain or congestion.
        data.keeperTravelTime = Math.min(KEEPER_TRAVEL_CAP, Math.max(1, 1500 - creep.ticksToLive));
    },
    keeperSuccessionLead(spawnRoom, roomName, data, body) {
        let travel = Number(data.keeperTravelTime) || Number(data.pathTime);
        if (!(travel > 0)) {
            if (roomName === spawnRoom.name) {
                const ranges = (spawnRoom.spawn || []).map(s => s.pos
                    ? Math.max(Math.abs(s.pos.x - data.x), Math.abs(s.pos.y - data.y)) : NaN).filter(Number.isFinite);
                travel = ranges.length ? Math.max(1, 2 * Math.min(...ranges)) : 30;
            } else {
                const route = pro.getOuterRoadPath(data);
                const rooms = Game.map?.getRoomLinearDistance?.(spawnRoom.name, roomName) || 1;
                travel = route?.length ? route.length * 2 : 50 * rooms + 25;
            }
        }
        const value = Memory.marketSettings?.keeperSuccessionMargin;
        const margin = Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : KEEPER_SUCCESSION_MARGIN;
        const spawnTicks = body.length * (typeof CREEP_SPAWN_TIME === "number" ? CREEP_SPAWN_TIME : 3);
        const sharedSpawnBuffer = spawnRoom.spawn?.length === 1 ? Math.min(spawnTicks, 30) : 0;
        return Math.min(travel, KEEPER_TRAVEL_CAP) + spawnTicks + margin + sharedSpawnBuffer;
    },
    getMineralHarvesterBodyConfig(energy, keeperRoom) {
        if (keeperRoom) {
            // 中九房矿爬：50 部件（3800E），1:1 MOVE 保证满载平原 1 格/tick，
            // 1 HEAL 处理 Keeper 远程溅射，MOVE 垫底防受伤失速。
            return ManagerCreeps.calcBodyPart([[WORK, 22], [CARRY, 2], [HEAL, 1], [MOVE, 25]]);
        }
        return ManagerCreeps.calcBodyPart({ [MOVE]: 15, [WORK]: 30, [CARRY]: 4 });
    },
    getReverserBodyConfig(energy) {
        let current = 0;
        let cost = BODYPART_COST[CLAIM] + BODYPART_COST[MOVE];
        let num = 0;
        while (current + cost <= energy) {
            num += 1;
            current += cost
            if (num >= 8) break;
        }
        return ManagerCreeps.calcBodyPart({ [MOVE]: num, [CLAIM]: num });
    },
    /**
     * 普通外矿搬运爬体型：道路满载全速的 `[CARRY,CARRY,MOVE]` 组，最后有空间和
     * 预算时再加 `[CARRY,MOVE]`。满编为 33 CARRY + 17 MOVE = 50 部件 / 1,650 容量。
     * 每组按 2:1 排列，最后的 1:1 补件保证满载时仍有足够 MOVE；能量不足则只取
     * 最大可负担的组数，付不起一组就不生成无效体型。
     */
    getOuterHarCarrierBodyConfig(energy, maxPart, targetCarry) {
        let partLimit = Math.min(50, Math.max(0, Math.floor(maxPart || 0)));
        let budget = Math.max(0, energy || 0);
        let triples = Math.min(Math.floor(partLimit / 3), 16);
        // Optional demand-sized body: one 2C1M group carries 2 parts. Caller
        // passes need/fleet + margin; two-arg callers keep the historical max.
        if (Number.isFinite(targetCarry) && targetCarry > 0)
            triples = Math.min(triples, Math.ceil(targetCarry / 2));
        while (triples > 0 && triples * (BODYPART_COST[CARRY] * 2 + BODYPART_COST[MOVE]) > budget) triples--;
        if (triples == 0) return [];
        let body = [];
        for (let i = 0; i < triples; i++) body.push(CARRY, CARRY, MOVE);
        let extraCost = BODYPART_COST[CARRY] + BODYPART_COST[MOVE];
        const needsTail=!Number.isFinite(targetCarry)||targetCarry<=0||triples*2<targetCarry;
        if (needsTail && body.length + 2 <= partLimit && triples * (BODYPART_COST[CARRY] * 2 + BODYPART_COST[MOVE]) + extraCost <= budget) {
            body.push(CARRY, MOVE);
        }
        return body;
    },
    /**
     * 修路爬（前缀 2 个 WORK + 搬运组）。
     *
     * 修路版固定 2 WORK，其余优先 `[CARRY,CARRY,MOVE]` 组。满载道路全速必须满足
     * `2×MOVE ≥ CARRY+WORK`。若在最大可负担组数上多一个 MOVE 同时仍在预算和部件
     * 上限内，把最后一组升级为 `[CARRY,CARRY,MOVE,MOVE]`；放不下时退回旧的
     * `[CARRY,MOVE,MOVE]` 尾组。50 部件满编因此是 31 CARRY + 17 MOVE + 2 WORK
     * （1,550 容量）；32 CARRY + 17 MOVE + 2 WORK 会超过 50 部件。
     */
    getOuterHarCarrierBuildBodyConfig(energy, maxPart, targetCarry) {
        let partLimit = Math.min(50, Math.max(0, Math.floor(maxPart || 0)));
        let budget = Math.max(0, energy || 0);
        let workCost = BODYPART_COST[WORK] * 2;
        let groupCost = BODYPART_COST[CARRY] * 2 + BODYPART_COST[MOVE];
        let triples = Math.max(0, Math.min(Math.floor((partLimit - 2) / 3), 16));
        if (Number.isFinite(targetCarry) && targetCarry > 0) {
            triples = Math.min(triples, Math.max(1, Math.ceil(targetCarry / 2)));
        }
        while (triples > 0 && triples * groupCost + workCost > budget) triples--;
        if (triples == 0) return [];
        let body = [WORK, WORK];
        for (let i = 0; i < triples; i++) {
            if (i == triples - 1) body.push(CARRY, MOVE, MOVE);
            else body.push(CARRY, CARRY, MOVE);
        }
        let extraMoveCost = BODYPART_COST[MOVE];
        const needFullLast = !Number.isFinite(targetCarry) || targetCarry <= 0 || triples * 2 - 1 < targetCarry;
        if (needFullLast && body.length + 1 <= partLimit && triples * groupCost + workCost + extraMoveCost <= budget) {
            // The extra MOVE replaces the fallback tail with a 2C2M final group.
            body.splice(body.length - 3, 3, CARRY, CARRY, MOVE, MOVE);
        }
        return body;
    },
    /** Cold-start exception: exactly one compact WORK hauler, not a fleet-wide budget change. */
    getOuterBootstrapCarrierBody(energy, longBareTail) {
        for (const work of [4,2]) {
            const carry=8;
            const move=longBareTail ? work+carry : Math.ceil((work+carry)/2);
            if (work*BODYPART_COST[WORK]+carry*BODYPART_COST[CARRY]+move*BODYPART_COST[MOVE] <= energy)
                return [...Array(work).fill(WORK),...Array(carry).fill(CARRY),...Array(move).fill(MOVE)];
        }
    },
    /** Approximate the loaded leg still unpaved after the source-nearest batch. */
    outerBootstrapNeedsMoreMove(data) {
        const path=pro.getOuterRoadPath(data);
        if (!path?.length) return undefined;
        let missing=0,tailWeight=0;
        for (const p of path) {
            if (p.x===0||p.x===49||p.y===0||p.y===49) continue;
            const room=Game.rooms[p.roomName];
            if (!room) return undefined;
            const buildings=room.lookForAt(LOOK_STRUCTURES,p.x,p.y);
            if (buildings.some(s=>s.structureType===STRUCTURE_ROAD||s.structureType===STRUCTURE_CONTAINER)
                || !pro.outerRoadCanShareTile(buildings)) continue;
            if (++missing<=OUTER_ROAD_SITE_BATCH) continue;
            tailWeight+=room.getTerrain().get(p.x,p.y)===TERRAIN_MASK_SWAMP ? 5 : 1;
            if (tailWeight>=12) return true;
        }
        return false;
    },
    /**
     * 外矿防守爬的体型与 boost 需求。
     *
     * 原来只有两套写死的体型（invader 房 50 部件 ATTACK 型、普通房 20 部件），
     * 和房间里实际驻守的 NPC 强度完全无关。中间九房（Source Keeper 房）常驻的
     * keeper 是 tough17 / attack10 / ranged_attack10 / move13 的满编 50 部件单位，
     * 两只同时贴上来约 800 伤害/发，而固定体型只带 11 个 HEAL（132 奶/发）——
     * 防守爬进去就被打死，然后又被无脑补员，形成「生一只、死一只」的循环。
     *
     * 现在按房间里的实际敌情估算：
     *   ATTACK 数 = 打穿对面「能奶起来的最大有效血量」所需的量（ATTACK 部件 30 伤）
     *   HEAL 数   = 扛住入射伤害所需的量（带上 XGHO2 后只有 30% 真正掉血，HEAL 部件 12 奶）
     *
     * 没有视野、或房间里没有活体敌人时退回原来的固定体型，行为不变。
     *
     * @return {{body: string[], boostRes: Object}}
     */
    /** 两只未强化、都会 RA 的 Invader（E53S22 型）：专门用 RCL4 可造的 RA kiter。 */
    isUnboostedRangedPair(room, hostiles) {
        if (!room || !hostiles) return false;
        const relevant=hostiles.filter(c=>c.owner?.username==="Invader"||pro.outerHostileIsThreat(c));
        if (relevant.length!==2) return false;
        let invaders = hostiles.filter(c => c.owner && c.owner.username == "Invader");
        if (invaders.length !== 2) return false;
        if (pro.defenseHostileStructures(room).some(s => s.structureType == STRUCTURE_TOWER
            || s.structureType == STRUCTURE_RAMPART || s.structureType == STRUCTURE_INVADER_CORE
            || s.structureType == STRUCTURE_KEEPER_LAIR)) return false;
        for (let c of invaders) {
            if (!c.body || !c.body.length || c.body.some(p => p.boost)) return false;
            if (!c.body.some(p => p.hits !== 0 && p.type == RANGED_ATTACK)) return false;
            if (c.body.some(p => p.hits !== 0 && p.type == HEAL)) return false;
        }
        return true;
    },
    /** 无视野时用最后目击画像判断是否为「两只未强化 RA Invader」。 */
    isUnboostedRangedPairMemory(roomName) {
        let seen = roomName && Memory.rooms && Memory.rooms[roomName] && Memory.rooms[roomName].outerInvaderSeen;
        let p = seen && seen.profile;
        return !!(p && p.n === 2 && p.ranged > 0 && p.heal === 0 && !p.boosted);
    },
    getOuterHarDefenseBodyConfig(isInvader, harRoom, roomName) {
        // 近战 reaper（Overmind zerglings.sourceKeeper 同源思路）：前 12 MOVE 承伤、
        // ATTACK 居中保住输出、HEAL 放最后，后置 13 MOVE 保护到重伤阶段（仍 0.5 速
        // 快过 Keeper 0.33 速可退到 range 4 自愈）。旧版 25 MOVE 全在前排，掉血超
        // 2500 后 MOVE 全灭原地被 Keeper 磨死（vlab t723 首次派兵实测）。
        const meleeBody = () => ({
            body: ManagerCreeps.calcBodyPart([[MOVE,12],[ATTACK,22],[HEAL,3],[MOVE,13]]), boostRes: {}});
        const smallBody = () => ({body: ManagerCreeps.calcBodyPart({[MOVE]: 10, [ATTACK]: 9, [HEAL]: 1}), boostRes: {}});
        if (!harRoom) {
            // 无视野：优先按最后目击画像选体型，不要动不动就回 50 部件近战。
            let seen = roomName && Memory.rooms && Memory.rooms[roomName] && Memory.rooms[roomName].outerInvaderSeen;
            let profile = seen && seen.profile;
            if (isInvader && profile && profile.n === 1 && profile.heal === 0 && !profile.boosted
                && (profile.ranged + profile.attack) <= 2) {
                // 小混合怪保持 6 ATTACK 和 1 HEAL，补足平原速度。
                return {body: ManagerCreeps.calcBodyPart({[MOVE]:7, [ATTACK]:6, [HEAL]:1}), boostRes:{}};
            }
            if (isInvader && pro.isUnboostedRangedPairMemory(roomName)) {
                return {kind:"rangedKiter", body: ManagerCreeps.calcBodyPart({[HEAL]:3, [MOVE]:5, [RANGED_ATTACK]:2}), boostRes:{}};
            }
            return isInvader ? meleeBody() : smallBody();
        }

        // invader **远程风筝小队**（≥2 只 Invader 爬）：纯近战摸不到边退边打的
        // 小队（实测被磨死），才换强化远程（TOUGH 前置先结算减伤）。资源够时
        // boostAble 通过即挂 T3；拿不出化合物则由 trySpawnOuterDefenser 剥 TOUGH。
        const squadBody = () => ({
            body: ManagerCreeps.calcBodyPart({[TOUGH]: 2, [RANGED_ATTACK]: 17, [HEAL]: 6, [MOVE]: 25}),
            boostRes: {
                [BOOST_RES["damage"][2]]: 2 * 30,
                [BOOST_RES["heal"][2]]: 6 * 30,
                [BOOST_RES["rangedAttack"][2]]: 17 * 30,
            },
        });
        let hostiles = harRoom.getHostileCreeps().filter(c=>
            c.owner?.username==="Invader"||pro.outerHostileIsThreat(c));
        if (!hostiles.length) {
            // 没有活体敌人：只有 lair / invaderCore 时用能拆掉它的配置即可
            let hasNest = harRoom.find(FIND_HOSTILE_STRUCTURES)
                .some(e => e.structureType == STRUCTURE_KEEPER_LAIR || e.structureType == STRUCTURE_INVADER_CORE);
            if (!hasNest) return {body: ManagerCreeps.calcBodyPart({[MOVE]: 6, [ATTACK]: 5, [HEAL]: 1}), boostRes: {}};
            return isInvader ? meleeBody() : smallBody();
        }

        if (isInvader && pro.isUnboostedRangedPair(harRoom, hostiles)) {
            // E53S22 实测：2T5M3RA + 2T5M1RA1W1A，两只未强化 RA 怪。
            // 它们会把纯近战/大 squad 风筝死；RCL4 出兵房只有 1300 能量，
            // 2RA + 3HEAL + 5MOVE = 1300，保持平原满速。
            return {kind:"rangedKiter", body: ManagerCreeps.calcBodyPart({[HEAL]:3, [MOVE]:5, [RANGED_ATTACK]:2}), boostRes:{}};
        }
        if (isInvader && hostiles.filter(e => e.owner.username == "Invader").length >= 2) {
            // 用户 2026-12-04：优先派「RA+HEAL=MOVE 的最小非强化 kiter」
            // （按实际对手求最小可稳赢；sim/invader-kiter-matrix.mjs 标定，
            // E57S29 双强化 Invader 对应 3RA/10HEAL/13MOVE = 3,600）。
            // 老 2T/17RA/6H/25M 大 squad（5,320）只在拟合不出来时兜底。
            const invaderProfiles = hostiles.filter(e => e.owner.username == "Invader")
                .map(e => global.OuterInvaderPlan?.profile
                    ? global.OuterInvaderPlan.profile(e) : null)
                .filter(Boolean);
            const kite = invaderProfiles.length >= 2 && global.OuterInvaderPlan?.boostedKiter
                ? global.OuterInvaderPlan.boostedKiter(invaderProfiles) : null;
            if (kite) {
                kite.kind = "rangedKiter";
                return kite;
            }
            return squadBody();
        }
        let sumDamage = hostiles.map(e => e.possibleDamage(false, 2)).sum();      // 距离 2 时的全部伤害
        let sumHeal = hostiles.map(e => e.possibleHealDamage(1, false)).sum();    // 对面全部奶量
        // 注意：这里原来是 e.possibleToughBeHitsDamage(sumHeal)，那个方法
        // **全代码库都不存在** —— 只要看得见敌人就抛 TypeError，外矿 defenser
        // 直接生不出来。改用 WarDamageCal.possibleBreakDamage（见其注释）。
        let maxTough = hostiles.map(e => WarDamageCal.possibleBreakDamage(e, sumHeal)).maxBy(e => e) || 0;
        let attackCnt = Math.max(1, Math.ceil(maxTough / 30) + Math.ceil(sumDamage * 0.3 / 30));
        let healCnt = Math.max(1, Math.ceil(sumDamage * 0.3 / 12));
        // 50 部件只能带 25 个非 MOVE；压缩作战部件比例而不是减 MOVE。
        if (attackCnt + healCnt > 25) {
            healCnt = Math.max(1, Math.min(24, Math.floor(25 * healCnt / (attackCnt + healCnt))));
            attackCnt = 25 - healCnt;
        }
        const moveCnt = attackCnt + healCnt;
        const boostRes = {};
        // 同上：MOVE 放最前当肉盾，ATTACK/HEAL 放后面保住输出与续航
        let body = ManagerCreeps.calcBodyPart([[MOVE, moveCnt], [ATTACK, attackCnt], [HEAL, healCnt]]);
        // 中间九房的 source keeper 是满配 50 部件（约 5000 血，贴身时近战+远程
        // 合计约 400/发）。上面是按「当前看得见的那几只、且按 dis=2 只算远程」
        // 估的体型，实战一贴身就会奶量不足被反杀 —— 实测算出来只有
        // 16 ATTACK + 5 HEAL，常驻模板保留了 22 ATTACK 作为贴身输出底线。
        // 所以入侵房（isInvader）一律不低于手工调好的 bigBody。
        if (isInvader) {
            let big = meleeBody().body;
            if (body.length < big.length) return { body: big, boostRes: {} };
        }
        return {body: body, boostRes: boostRes};
    },
    fitOuterDefenseBody(cfg, capacity, meleeTargets) {
        const body = cfg?.body;
        if (!body?.length || body.length > 50 || body.filter(type => type === MOVE).length * 2 < body.length) return null;
        if (!Number.isFinite(capacity)) return cfg;
        const cost = parts => parts.reduce((total,type) => total + (BODYPART_COST[type] ?? Infinity),0);
        if (cost(body) <= capacity) return cfg;
        if (meleeTargets && !body.includes(RANGED_ATTACK) && !Object.keys(cfg.boostRes||{}).length) {
            const fit=global.OuterInvaderPlan?.fitMelee?.(body,capacity,meleeTargets());
            if (fit) return {...cfg,...fit};
        }
        if (cfg.kind === "rangedKiter") {
            let ra = 2, heal = 3;
            const price = () => ra * (BODYPART_COST[RANGED_ATTACK] + BODYPART_COST[MOVE])
                + heal * (BODYPART_COST[HEAL] + BODYPART_COST[MOVE]);
            if (price() > capacity) ra = 1;
            while (price() > capacity && heal > 1) heal--;
            return price() <= capacity ? {kind:cfg.kind,
                body:ManagerCreeps.calcBodyPart([[HEAL,heal],[MOVE,ra+heal],[RANGED_ATTACK,ra]]),boostRes:{}} : null;
        }
        const attack = Math.min(24,Math.floor((capacity - BODYPART_COST[HEAL] - BODYPART_COST[MOVE])
            / (BODYPART_COST[ATTACK] + BODYPART_COST[MOVE])));
        return attack >= 1 ? {body:ManagerCreeps.calcBodyPart([[MOVE,attack+1],[ATTACK,attack],[HEAL,1]]),boostRes:{}} : null;
    },
    generatorHarTask(data) {
        return [
            UtilsTask.taskOutView(data["id"], data["roomName"], data["x"], data["y"], "harvestEnergyKeeper", "registerStationSources", {keeperArrivalPending:true})
        ]
    },
    generatorOuterHarTask(data) {
        return [
            UtilsTask.taskOutView(data["id"], data["roomName"], data["x"], data["y"], "harvestEnergyOuterKeeper", "registerStationSources", {keeperArrivalPending:true})
        ]
    },
    generatorOuterMineTask(data) {
        // regFun 原来是 "registerStationSources"：它把矿物 id 当成 source id 写进
        // stationSources[mineralId]，于是 trySpawnOuterHarKeeper 遍历 stationSources
        // 时会把矿物当成一个矿点，给它派 harvestEnergyKeeper（对着 mineral 挖能量）。
        // 外矿矿物爬的补员由 trySpawnOuterMineralKeeper 按 role + 任务房间判断，
        // 不需要登记表，所以 regFun 置空。
        return [
            UtilsTask.taskOutView(data["id"], data["roomName"], data["x"], data["y"], "harvestMineralOuterKeeper", undefined)
        ]
    },
    generatorOuterHarCarryTask(data) {
        return [
            UtilsTask.taskOutView(data["id"], data["roomName"], data["x"], data["y"], "harvestEnergyOuterCarry", "registerStationSourcesCarryOutRoom")
        ]
    },
    /**
     * Move one carrier's source registration while keeping it unique at the target.
     * Dynamic retasking and the empty-task recovery path both use this: stale copies
     * left by older retasks must not keep the old mine's replacement count inflated.
     */
    migrateOuterCarrierRegistration(fromData, toData, creepId) {
        if (!toData || creepId === undefined || creepId === null) return;
        if (fromData && fromData !== toData && Array.isArray(fromData.carryCreeps)) {
            let oldList = fromData.carryCreeps;
            let nextList = oldList.filter(id => id !== creepId);
            if (nextList.length !== oldList.length) fromData.carryCreeps = nextList;
        }

        let targetList = toData.carryCreeps || [];
        let found = false;
        let changed = !toData.carryCreeps;
        let uniqueList = [];
        for (let id of targetList) {
            if (id === creepId) {
                if (found) { changed = true; continue; }
                found = true;
            }
            uniqueList.push(id);
        }
        if (!found) {
            uniqueList.push(creepId);
            changed = true;
        }
        if (changed) toData.carryCreeps = uniqueList;
    },
    /**
     * 蓝图位置归一化：structMap 值为编码字符串或 [[x,y]] 数组
     */
    structMapPositions(value) {
        if (typeof value == 'string') return Utils.decodePosArray(value);
        if (Array.isArray(value)) return value;
        return [];
    },
    /** 路径坐标编码：0-49 → 单字符（与房间索引共用 62 字符字母表） */
    rc(n) { return "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"[n]; },
    dc(c) { return "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz".indexOf(c); },
    /**
     * 外矿路径紧凑序列化：房间名表 + 每路点 3 字符（房间索引 + x + y）。
     * 不依赖 Room.serializePath（其对 PathFinder 路径的房间跨界步编码不稳定）
     */
    serializeOuterRoadPath(path) {
        let rooms = [];
        let roomIndex = {};
        path.forEach(p => {
            if (roomIndex[p.roomName] === undefined) {
                roomIndex[p.roomName] = rooms.length;
                rooms.push(p.roomName);
            }
        });
        let code = rooms.join(",") + ";";
        path.forEach(p => {
            code += pro.rc(roomIndex[p.roomName]) + pro.rc(p.x) + pro.rc(p.y);
        });
        return code;
    },
    /**
     * 外矿路线的寻路代价矩阵（两次搜索都必须用）。
     *
     * 原来兜底那次 `PathFinder.search` **完全没有 roomCallback** —— 等于不加载
     * 任何建筑代价。于是首选搜索因为主房蓝图约束返回 incomplete 时，兜底就会解出
     * 一条**直接从 extension、甚至 constructedWall 上穿过去**的路线。
     *
     * 实测（W34N55 外矿路线，71 个路点）：其中 6 个压在自家建筑上 ——
     * W33N55:(2,19) constructedWall、(13,28) rampart、
     * (16,28)/(19,28)/(20,29)/(21,32) extension。
     * carrier 走到那儿就被挡死、只能在原地来回蹭，同时因为路点永远"还没到"，
     * `outerRoadComplete` 也就永远为假 —— 路看起来"永远修不完"。
     *
     * 代价约定（决定了路线长什么样，用户 2026-12-02 定案）：
     *   蓝图内 road 1 < 蓝图外 road / road 工地 2 < 主房 rampart 2 <
     *   空地 3 < 沼泽 10 < 源/升级容器工作格 40 < 不可走建筑 255
     *
     * 「路比草地便宜」是复用已有路、不再另铺一条平行线**唯一**的机制：
     * 老版本 road 1 / 空地 2，E58S25/E58S26 证实把蓝图外旧路抬到空地上方，
     * 重算就会绕草地、再沿新线铺一条平行路。蓝图内 road 再低一档的效果是
     * 主房内部尽量收进规划路网，但偏离蓝图的格子仍有 2 的路可走，不会被判成墙。
     * 主房的 rampart 一律可走（按可走建筑记 2）；容器不分主房/矿区，
     * 统一按工位 40 罚（用户 2026-12-02）。
     *
     * useBlueprint=true：首选搜索，按主房蓝图路网走。
     * useBlueprint=false：兜底搜索，不要蓝图，但**必须**保留「已建成建筑不可走」。
     */
    /**
     * 该房蓝图里**规划为可走**（road / container）的格子集合，形如 "x:y"。
     * 按房间对象缓存，一个 tick 只算一次。
     *
     * 用途：主房的路网由本地规划器维护，我们只「复用蓝图内已有的路」；
     * 蓝图之外那些历史遗留的多余道路不修、不铺，让它自然衰减掉。
     */
    /**
     * 缓存路线是否仍然「整条都走得通」。
     *
     * 判据与代价矩阵同一套：路点上出现任何**不可走建筑**（不是 road / container /
     * 己方 rampart / link）就算废了。与具体是什么建筑无关，所以 nuker、塔、lab、
     * extension、墙……任何新盖起来的建筑都会被自动识别。
     *
     * 结果按 OUTER_ROAD_VALIDATE_INTERVAL 缓存，避免每 tick 全路线 lookForAt。
     * 没视野的房间先放过（看不到就无从判断，等有视野再复检）。
     */
    /**
     * 外矿路线上「爬能站上去」的判定 —— **全代码库只允许有这一份**。
     *
     * 只有三种：己方的 rampart、container、road。
     * **link 不算**：Screeps 里除 road / container / 己方 rampart 之外，其余建筑
     * 都会挡住移动。之前代价矩阵把 link 也算可走，等于默许路线穿过 link，爬到那儿
     * 就卡住 —— 和 nuker / extension 是同一类坑。
     *
     * 这个判定被四处共用，任何一处不一致都会造成「寻路认为能走、实际走不了」：
     *   - outerRoadRoomCallback：寻路代价矩阵（可走 → 1，其余 → 255）
     *   - outerRoadWalkable：缓存路线复检
     *   - outerRoadComplete：路线是否已全部铺成路
     *   - placeOuterRoadSites：铺工地时跳过已有建筑
     */
    /** 单个建筑能不能被爬踩：只有路、容器、**己方或公开** rampart 三种。 */
    outerRoadStructureWalkable(s) {
        return s.structureType == STRUCTURE_ROAD
            || s.structureType == STRUCTURE_CONTAINER
            || (s.structureType == STRUCTURE_RAMPART && (s.my || s.isPublic));
    },
    // A road can be built and repaired under our own or a public rampart.
    // Containers and every other built structure retain their original exclusions.
    outerRoadCanShareTile(structures) {
        return structures.every(s => s.structureType === STRUCTURE_ROAD
            || s.structureType === STRUCTURE_RAMPART && (s.my || s.isPublic));
    },
    outerRoadTileWalkable(structures) {
        // 判据就一句：**把可走的建筑滤掉，只要还剩东西，这格就站不上人**。
        //
        // 一格最多只会有一个不可走建筑（rampart 是可以叠的，其他建筑不行），
        // 所以不需要去数、也不需要管多个。
        //
        // 反例（踩过）：原来写的是「some 是路/容器/己方 rampart 就可走」——
        // 等于「有一个可走就算可走」，同格的 rampart 会把 nuker 掩盖掉。
        // 实测 (22,30) 上 nuker 与己方 rampart 共存，判定成可走，寻路直接穿过 nuker。
        return !structures.some(s => !pro.outerRoadStructureWalkable(s));
    },
    /**
     * 容器工作格（容器、或还没建成的容器工地）：**不需要路，也不修这一格的旧路**
     * （用户 2026-11-29）。
     *
     * 取货/交接都是站在容器那一格上完成的，它不是运输通道上的"路过格"；底下
     * 即使还留着历史道路，也不值当用自己的能量去修 —— 让它自然衰减掉。
     *
     * 现场：shard2 多条外矿路线穿过 E51S29:(16,20) 这类矿点容器格，修路爬的
     * 25% 危急扫描每趟路过都把它修回去，路永远烂不掉；而且那一格只要旧路低于
     * 50%，outerRoadComplete 就把整条路线判成「未完成」，系统持续补 WORK 型
     * 修路爬 —— 修路爬反复跑到同一个容器格上"修路"。
     *
     * 判定必须覆盖**容器工地**：容器还没建成时，那一格的土层迟早会被容器占掉，
     * 提前铺路只会等容器一建成又变成同一条要衰减的旧路。
     */
    outerRoadContainerTile(room, x, y) {
        if (!room || !room.lookForAt) return false;
        if (room.lookForAt(LOOK_STRUCTURES, x, y).some(s => s.structureType == STRUCTURE_CONTAINER)) return true;
        if (typeof LOOK_CONSTRUCTION_SITES != "undefined"
            && room.lookForAt(LOOK_CONSTRUCTION_SITES, x, y).some(s => s.structureType == STRUCTURE_CONTAINER)) return true;
        return pro.outerRoadReservedContainerTileSet(room).has(x + ":" + y);
    },
    /**
     * 路书为 source 预留的 container 格（离 source 1 格，road 只到它外侧 2 格处）。
     * 用户 2026-11-30：E48S29 的 (3,44)/(45,40) 不该铺 road，直接放 container。
     * 容器还没建成、工地也还没立时，只能靠 stationSources.containerPos 记住这一格。
     */
    outerRoadReservedContainerTileSet(room) {
        if (!room) return new Set();
        let cached = room._outerRoadReservedContainerTiles;
        if (cached && cached.tick == Game.time) return cached.tiles;
        let tiles = new Set();
        let sm = Memory.rooms?.[room.name]?.[pro.stationName];
        if (sm) {
            for (let id in sm) {
                let d = sm[id];
                if (d && d.containerPos && d.roomName == room.name)
                    tiles.add(d.containerPos.x + ":" + d.containerPos.y);
            }
        }
        room._outerRoadReservedContainerTiles = {tick:Game.time, tiles:tiles};
        return tiles;
    },
    /**
     * 把路书靠近 source 的相邻格裁掉：road 终点必须离 source ≥2 格，
     * source 与 road 终点之间那一格留给 container（不铺路）。
     * 返回 {path, containerPos}；containerPos 仅在确实裁出合法形状时给出。
     */
    trimOuterRoadSourceApproach(path, data) {
        if (!path || path.length < 2 || !data || data.x === undefined || data.y === undefined)
            return {path:path, containerPos:undefined};
        // Only reserve the first source neighbour before a container exists.
        // A route starting at the actual container must retain its first step,
        // even when that step is another neighbour of the same source.
        if (data.container) return {path, containerPos:undefined};
        let i = 0;
        while (i < path.length && path[i].roomName == data.roomName
            && Math.max(Math.abs(path[i].x - data.x), Math.abs(path[i].y - data.y)) <= 1) i++;
        if (!i) return {path:path, containerPos:undefined};
        let first = path[0];
        if (Math.max(Math.abs(first.x - data.x), Math.abs(first.y - data.y)) != 1)
            return {path:path, containerPos:undefined}; // 首点就是 source 本身，不处理
        let next = path[i];
        if (!next || next.roomName != data.roomName
            || Math.max(Math.abs(next.x - data.x), Math.abs(next.y - data.y)) < 2
            || Math.max(Math.abs(next.x - first.x), Math.abs(next.y - first.y)) > 1)
            return {path:path, containerPos:undefined};
        return {path:path.slice(i), containerPos:{x:first.x, y:first.y}};
    },
    /**
     * 外矿 source 容器选址：优先 source 邻格中**已有道路**的那格。
     * 容器合法地与 road/rampart 同格（现网 E34S29/E41S29 等都这样），
     * 这样容器、keeper 工位、运输路三者重合，不会出现「路在 35,21、
     * 容器在 35,23、中间 35,22 空两格」的错位（E33S29 实测）。
     * 没有道路时按「朝主房方向 + 邻格开阔度」挑，保证确定性。
     */
    preferredOuterSourceContainerPosition(room, source) {
        if (!room || !source || !source.pos) return;
        if (!Game.map || typeof Game.map.getRoomTerrain != "function") return;
        let terrain = Game.map.getRoomTerrain(room.name);
        let parse = name => {
            let m = /^([WE])(\d+)([NS])(\d+)$/.exec(name || "");
            return m ? {x:(m[1] == "W" ? -1 : 1) * +m[2], y:(m[3] == "S" ? -1 : 1) * +m[4]} : null;
        };
        let homeName = pro.outerHomeRoom(room.name);
        let a = parse(room.name), b = homeName && parse(homeName);
        let homeVec = a && b ? {x:b.x - a.x, y:b.y - a.y} : null;
        let candidates = [];
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                if (!dx && !dy) continue;
                let x = source.pos.x + dx, y = source.pos.y + dy;
                if (x < 1 || x > 48 || y < 1 || y > 48) continue;
                if (terrain.get(x, y) & TERRAIN_MASK_WALL) continue;
                let structures = room.lookForAt(LOOK_STRUCTURES, x, y) || [];
                if (structures.some(st => st.structureType != STRUCTURE_ROAD
                    && st.structureType != (typeof STRUCTURE_RAMPART != "undefined" ? STRUCTURE_RAMPART : "rampart"))) continue;
                let sites = (typeof LOOK_CONSTRUCTION_SITES != "undefined" && room.lookForAt)
                    ? room.lookForAt(LOOK_CONSTRUCTION_SITES, x, y) || [] : [];
                if (sites.length) continue;                 // 已有工地（含 road）先不抢格
                let hasRoad = structures.some(st => st.structureType == STRUCTURE_ROAD);
                let roadNear = 0, roadTwo = 0;
                for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) {
                    if ((!ox && !oy) || terrain.get(x + ox, y + oy) & TERRAIN_MASK_WALL) continue;
                    let at = room.lookForAt(LOOK_STRUCTURES, x + ox, y + oy) || [];
                    let road = at.some(st => st.structureType == STRUCTURE_ROAD);
                    if (!road && typeof LOOK_CONSTRUCTION_SITES != "undefined") {
                        let nearSites = room.lookForAt(LOOK_CONSTRUCTION_SITES, x + ox, y + oy) || [];
                        road = nearSites.some(st => st.structureType == STRUCTURE_ROAD);
                    }
                    if (!road) continue;
                    roadNear++;
                    // 容器应该是 source 与路端点之间的那一格：路端点距 source 2 格
                    // （中间隔着容器），优先这种 roadTwo，而不是贴着 source 的路。
                    if (Math.max(Math.abs(x + ox - source.pos.x), Math.abs(y + oy - source.pos.y)) >= 2) roadTwo++;
                }
                let open = 0;
                for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) {
                    if ((!ox && !oy) || terrain.get(x + ox, y + oy) & TERRAIN_MASK_WALL) continue;
                    open++;
                }
                let toward = homeVec ? homeVec.x * dx + homeVec.y * dy : 0;
                candidates.push({x, y, selfRoad:hasRoad ? 1 : 0, roadTwo:-roadTwo,
                    roadNear:-roadNear, toward:-toward, open:-open});
            }
        }
        if (!candidates.length) return;
        candidates.sort((l, r) => l.selfRoad - r.selfRoad || l.roadTwo - r.roadTwo
            || l.roadNear - r.roadNear || l.toward - r.toward || l.open - r.open
            || l.x - r.x || l.y - r.y);
        return {x:candidates[0].x, y:candidates[0].y, roomName:room.name};
    },
    outerSourceContainerSite(room, source) {
        if (!source) return;
        const sites = (typeof FIND_MY_CONSTRUCTION_SITES != "undefined" && typeof room.find == "function")
            ? room.find(FIND_MY_CONSTRUCTION_SITES) || []
            : room.constructionSite || [];
        return sites.find(site => site.structureType == STRUCTURE_CONTAINER && site.pos.isNearTo(source.pos));
    },
    /** 外矿 source 容器不存在时：把 keeper 定到优选格并在那里立容器工地。 */
    ensureOuterKeeperContainerSite(creep, source) {
        if (!creep || !source || !creep.room) return;
        let room = creep.room;
        const existing = pro.outerSourceContainerSite(room, source);
        if (existing) {
            if (!creep.pos.isEqualTo(existing.pos)) creep.moveTo(existing, {range:0});
            return existing;
        }
        let pos = pro.preferredOuterSourceContainerPosition(room, source);
        // 路书已经把 source 邻格定为 container 位（road 终点退到 2 格外），优先用它。
        let station = room.memory && room.memory[pro.stationName] && room.memory[pro.stationName][source.id];
        let reserved = station && station.containerPos;
        if (reserved && Math.max(Math.abs(reserved.x - source.pos.x), Math.abs(reserved.y - source.pos.y)) == 1)
            pos = {x:reserved.x, y:reserved.y, roomName:room.name};
        if (!pos) {
            if (creep.ticksToLive % 7 == 0 && typeof creep.pos.createConstructionSite == "function") {
                creep.pos.createConstructionSite(STRUCTURE_CONTAINER);
            }
            return;
        }
        // Both planned and inferred positions are plain coordinates.
        if (!creep.pos.isEqualTo(pos.x, pos.y)) {
            creep.moveTo(pos.x, pos.y, {range:0});
            return;
        }
        if (creep.ticksToLive % 7 == 0 && typeof room.createConstructionSite == "function") {
            // 路书预留格上可能还压着旧的 road 工地（一个格只能有一个工地）；
            // 先拆掉它，container 才能落地（用户 2026-11-30 E48S29）。
            let sites = (typeof LOOK_CONSTRUCTION_SITES != "undefined" && room.lookForAt)
                ? (room.lookForAt(LOOK_CONSTRUCTION_SITES, pos.x, pos.y) || []) : [];
            sites.filter(s => s.structureType == STRUCTURE_ROAD).forEach(s => s.remove());
            room.createConstructionSite(pos.x, pos.y, STRUCTURE_CONTAINER);
        }
    },
    /** Energy-source and upgrade-container work tiles, once per visible room and tick. */
    outerRoadSourceContainerTileSet(room) {
        if (!room) return new Set();
        let cached = room._outerRoadSourceContainerTileCache;
        if (cached && cached.tick == Game.time) return cached.tiles;
        let sources = room.find ? (room.find(FIND_SOURCES) || []) : (room.source || []);
        let controller = room.controller?.my || room.my ? room.controller : undefined;
        if (!sources.length && !controller) {
            let empty = new Set();
            room._outerRoadSourceContainerTileCache = {tick: Game.time, tiles: empty};
            return empty;
        }
        let structures = room.getStructures ? room.getStructures()
            : (room.find ? (room.find(FIND_STRUCTURES) || []) : []);
        let sites = room.constructionSite || (room.find && typeof FIND_CONSTRUCTION_SITES != "undefined"
            ? (room.find(FIND_CONSTRUCTION_SITES) || []) : []);
        let containerTiles = new Set();
        let structuresByTile = {};
        structures.forEach(s => {
            let key = s.pos.x + ":" + s.pos.y;
            (structuresByTile[key] || (structuresByTile[key] = [])).push(s);
            if (s.structureType == STRUCTURE_CONTAINER) containerTiles.add(key);
        });
        sites.forEach(s => {
            if (s.structureType == STRUCTURE_CONTAINER) containerTiles.add(s.pos.x + ":" + s.pos.y);
        });
        let planned = room.memory && room.memory.structMap && room.memory.structMap[STRUCTURE_CONTAINER];
        pro.structMapPositions(planned).forEach(p => {
            containerTiles.add((p.x != undefined ? p.x : p[0]) + ":" + (p.y != undefined ? p.y : p[1]));
        });
        // 路书预留的 container 格（road 终点在 2 格外）：还没立工地也要当工作格保护。
        let sm = room.memory && room.memory[pro.stationName];
        if (sm) {
            for (let id in sm) {
                let d = sm[id];
                if (d && d.containerPos && d.roomName == room.name)
                    containerTiles.add(d.containerPos.x + ":" + d.containerPos.y);
            }
        }
        let tiles = new Set();
        const addTile = (x,y) => {
            let key = x + ":" + y;
            if (!containerTiles.has(key)) return;
            let at = structuresByTile[key] || [];
            if (!at.some(s => !pro.outerRoadStructureWalkable(s))) tiles.add(key);
        };
        sources.concat(controller ? [controller] : []).forEach(src => {
            let pos = src.pos || src;
            for (let dx = -1; dx <= 1; dx++) {
                for (let dy = -1; dy <= 1; dy++) {
                    let x = pos.x + dx, y = pos.y + dy;
                    if (x < 0 || x > 49 || y < 0 || y > 49) continue;
                    if (dx || dy) addTile(x,y);
                }
            }
        });
        let upgradeId = controller && room.memory?.stationUpgrade?.container;
        let upgrade = upgradeId && Game.getObjectById(upgradeId);
        if (upgrade?.structureType === STRUCTURE_CONTAINER && upgrade.pos?.roomName === room.name) {
            addTile(upgrade.pos.x,upgrade.pos.y);
        }
        room._outerRoadSourceContainerTileCache = {tick: Game.time, tiles: tiles};
        return tiles;
    },
    /** Visible container work tiles on a route, excluding this mine's start. */
    outerRoadSourceContainerPassThroughs(path, data) {
        let ownContainer = data && data.container && data.container.pos ? data.container
            : (data && data.container && Game.getObjectById ? Game.getObjectById(data.container) : undefined);
        let ownPos = ownContainer && ownContainer.pos;
        let tilesByRoom = {};
        let crossings = new Set();
        for (let i = 0; i < path.length; i++) {
            let p = path[i];
            let room = Game.rooms[p.roomName];
            if (!room) continue;
            if (!tilesByRoom[p.roomName]) tilesByRoom[p.roomName] = pro.outerRoadSourceContainerTileSet(room);
            let key = p.x + ":" + p.y;
            if (!tilesByRoom[p.roomName].has(key)) continue;
            let isOwnStart = i === 0 && ownPos && (ownPos.roomName || data.roomName) == p.roomName
                && ownPos.x == p.x && ownPos.y == p.y;
            // If the source has only a visible container site, its first path
            // tile may be the start even before a container ID is registered.
            if (!isOwnStart && !ownPos && i === 0 && data && p.roomName == data.roomName
                && Math.max(Math.abs(p.x - data.x), Math.abs(p.y - data.y)) <= 1) isOwnStart = true;
            if (!isOwnStart) crossings.add(p.roomName + ":" + key);
        }
        return Array.from(crossings).sort();
    },
    outerRoadWalkable(path, data) {
        if (data.roadValidateTick && Game.time - data.roadValidateTick < OUTER_ROAD_VALIDATE_INTERVAL) {
            return data.roadValidateOk !== false;
        }
        data.roadValidateTick = Game.time;
        for (let p of path) {
            let room = Game.rooms[p.roomName];
            if (!room) continue;
            let st = room.lookForAt(LOOK_STRUCTURES, p.x, p.y);
            if (!st.length) continue;
            if (!pro.outerRoadTileWalkable(st)) {
                data.roadValidateOk = false;
                data.roadSourceContainerCrossingSig = "";
                delete data.roadSourceContainerAttemptSig;
                return false;
            }
        }
        let crossings = pro.outerRoadSourceContainerPassThroughs(path, data);
        let visibleRooms = new Set(path.filter(p => Game.rooms[p.roomName]).map(p => p.roomName));
        let priorCrossings = (data.roadSourceContainerCrossingSig || "").split("|").filter(Boolean);
        // Keep previously observed pass-throughs for route rooms that are now
        // unseen; lack of vision is not evidence that the crossing disappeared.
        let retained = priorCrossings.filter(key => !visibleRooms.has(key.slice(0, key.indexOf(":"))));
        data.roadSourceContainerCrossingSig = Array.from(new Set(retained.concat(crossings))).sort().join("|");
        data.roadValidateOk = true;
        return true;
    },
    blueprintWalkableSet(room) {
        if (!room._plannedRoadSet) {
            let set = new Set();
            let sm = room.memory && room.memory.structMap;
            if (sm) {
                ['road', 'container'].forEach(type => {
                    if (!sm[type]) return;
                    pro.structMapPositions(sm[type]).forEach(p => {
                        let x = p.x != undefined ? p.x : p[0];
                        let y = p.y != undefined ? p.y : p[1];
                        set.add(x + ":" + y);
                    });
                });
            }
            room._plannedRoadSet = set;
        }
        return room._plannedRoadSet;
    },
    outerRoadRoomCallback(roomName, useBlueprint, homeRoom, mergePaths) {
        let room = Game.rooms[roomName];
        let cm = new PathFinder.CostMatrix();
        let terrain = Game.map.getRoomTerrain(roomName);
        for (let y = 0; y < 50; y++) {
            for (let x = 0; x < 50; x++) {
                let t = terrain.get(x, y);
                // 地形底价（用户 2026-12-02）：空地 3、沼泽 10、墙 255。
                // 下面每一层「可走建筑」都比空地便宜，寻路才会优先复用已有路；
                // 沼泽明显高于空地：宁可绕几格走草地，也别一大段踩沼泽。
                cm.set(x, y, t == TERRAIN_MASK_WALL ? 255
                    : (t == TERRAIN_MASK_SWAMP ? OUTER_ROAD_SWAMP_COST : OUTER_ROAD_PLAIN_COST));
            }
        }
        // **合并激励**（Overmind RoadPlanner.encourageRoadMerging）：重算某条矿点
        // 路线时，把兄弟矿点的缓存路线压到代价 1 —— 多源矿在共享走廊里走同一条
        // 主干路，而不是各铺各的平行线。此折扣先写，下面「不可走建筑」的 255
        // 会按格覆盖回来，不会把路开进墙里。
        if (mergePaths) {
            for (let mergePath of mergePaths) {
                for (let p of mergePath) {
                    if (p.roomName == roomName && cm.get(p.x, p.y) < 254) cm.set(p.x, p.y, OUTER_ROAD_PLAN_ROAD_COST);
                }
            }
        }
        if (!room) return cm;
        // 「主房」= 这条路线的出兵房（终点 storage 所在房）。
        let isHomeRoom = !!homeRoom && homeRoom == roomName;
        if (useBlueprint) {
            let structMap = room.memory && room.memory.structMap;
            if (structMap) {
                for (let type in structMap) {
                    // 蓝图代价（用户 2026-12-02）：
                    //   road                → 1（最低）
                    //   container           → 1（所有房，主房也一样；工位靠 40 罚）
                    //   主房 rampart        → 2（可走）
                    //   其他房的 rampart    → 255（规划墙不引导路线穿墙）
                    //   其余任何规划建筑    → 255 当墙
                    //
                    // 原来非路建筑给的是软代价 50（担心"硬墙会让房间唯一出口不可达"），
                    // 真正导致 incomplete 的是「storage 自己是建筑、目标格不可站」；
                    // 判据改成 reachesDestination 之后硬墙完全可行。软代价 50 的后果是
                    // 路线穿过规划中还没盖的建筑，nuker/塔一盖好缓存路线当场废掉。
                    let planned;
                    if (type == 'road') planned = OUTER_ROAD_PLAN_ROAD_COST;
                    else if (type == 'container') planned = 1;
                    else if (type == 'rampart') planned = isHomeRoom ? OUTER_ROAD_HOME_RAMPART_COST : 255;
                    else planned = 255;
                    pro.structMapPositions(structMap[type]).forEach(p => {
                        let x = p.x != undefined ? p.x : p[0];
                        let y = p.y != undefined ? p.y : p[1];
                        if (planned >= 254) { cm.set(x, y, 255); return; }
                        if (cm.get(x, y) < 254) cm.set(x, y, planned);
                    });
                }
            }
        }
        // 已有建筑：可走的压到 2（蓝图内 road 保持 1），不可走的封死 255。
        //
        // **必须让可走建筑比空地便宜**：否则房间内已有的路和旁边的草地同价，
        // 寻路毫无理由偏向已有的路，就会在草地/沼泽上另走一条，逼我们为了
        // 这一段又铺一条新路。这里是通用规则，任何房间都是「能复用就复用」。
        //
        // **主房旧路也不许抬到空地以上（2026-11-29 E58S25/E58S26 实测）。**
        // 原先把主房蓝图外的既有道路设成 3（高于空地 2），本意是让冗余路自然
        // 衰减；但外矿路线重算时寻路宁可走旁边的草地，`placeOuterRoadSites`
        // 随后就沿着新线铺一条与旧路平行的路。旧路没衰减，反而多修一条。
        // 现在蓝图外旧路一律 2（低于空地 3、高于蓝图内 road 1）；要衰减的路
        // 靠「不再有流量」自然掉血，不能靠让外矿路线绕开它。
        // **分两遍写，按「格」而不是按「建筑」下结论。**
        //
        // 一遍写到底会出错：遍历顺序决定谁最后写，同一格上后写的可走建筑（rampart）
        // 会把先写的不可走建筑（nuker）标记覆盖回可走。实测就是这么放过 nuker 的。
        // 先把所有「不可走」的格钉死，再回头给可走的格打折，结果与遍历顺序无关。
        room.getStructures().forEach(s => {
            if (!pro.outerRoadStructureWalkable(s)) cm.set(s.pos.x, s.pos.y, 255);
        });
        room.getStructures().forEach(s => {
            if (!pro.outerRoadStructureWalkable(s)) return;
            let current = cm.get(s.pos.x, s.pos.y);
            if (current >= 254) return;                        // 该格另有不可走建筑，保持封死
            if (current <= OUTER_ROAD_ROAD_COST) return;       // 蓝图内 road(1)/已定档的 2 不再抬
            cm.set(s.pos.x, s.pos.y, OUTER_ROAD_ROAD_COST);
        });
        // **修路工地按「已经修好的路」算代价** —— 用户 2026-10-27：
        // 「container 上不需要修路，直接考虑 road 修好的路径就行」。
        //
        // 原来是只看**已建成**的路。于是路线算出来之后 placeOuterRoadSites 沿它铺工地，
        // 但下一次重算（OUTER_ROAD_PATH_TTL）时代价矩阵里那些工地还是空地 3、沼泽 5，
        // 寻路会漂到旁边的草地/沼泽上 → 再铺一条新路 → 工地与路线互相打架，
        // 路永远修不完，爬也一直按「没路」的速度跑。
        // 把 road 工地直接当已修好的路之后：路线稳定、按「有路」计时，铺好即兑现。
        //
        // 容器格不需要路（容器本身可走，placeOuterRoadSites 也会因为「已有建筑」跳过），
        // 这里只对 road 类型的工地打折，不会给容器格额外铺路。
        (room.constructionSite || []).forEach(site => {
            if (site.structureType != STRUCTURE_ROAD) return;
            let current = cm.get(site.pos.x, site.pos.y);
            if (current >= 254) return;   // 该格有不可走建筑，保持封死
            if (current <= OUTER_ROAD_ROAD_COST) return;
            cm.set(site.pos.x, site.pos.y, OUTER_ROAD_ROAD_COST);
        });
        // 源/升级容器（含蓝图和工地）软惩罚 40，主房与矿区同一口径
        // （用户 2026-12-02 否掉「主房容器固定 2」）。仍可走，邻格道路继续复用。
        pro.outerRoadSourceContainerTileSet(room).forEach(key => {
            let xy = key.split(":");
            let x = Number(xy[0]), y = Number(xy[1]);
            if (cm.get(x, y) < OUTER_ROAD_SOURCE_CONTAINER_COST) cm.set(x, y, OUTER_ROAD_SOURCE_CONTAINER_COST);
        });
        // 动态 upgrader 站位另加轻惩罚，不覆盖容器格上的高代价。
        room.find(FIND_MY_CREEPS).forEach(creep => {
            // 只保护**专职 upgrader** 的站位：worker 的临时 upgradePosition
            // （降级应急升级等）不该把 road 抬价、逼外矿路线绕行（用户 2026-11-18）。
            if (!creep.memory || creep.memory.role != "upgrader") return;
            let pos = creep.memory.upgradePosition;
            if (!pos || !room.controller || pos.controllerId != room.controller.id) return;
            if (cm.get(pos.x, pos.y) >= OUTER_ROAD_WORK_TILE_COST) return;
            cm.set(pos.x, pos.y, OUTER_ROAD_WORK_TILE_COST);
        });
        return cm;
    },
    /** Return only the new interior between two unchanged same-room anchors. */
    outerRoadLocalDetour(path, first, last) {
        const before = path[first-1], after = path[last+1], conflict = path[first];
        const name = conflict.roomName, room = Game.rooms[name];
        if (!room || before?.roomName !== name || after?.roomName !== name) return;
        const tile = p => p.x+50*p.y;
        const start = tile(before), goal = tile(after);
        if (start === goal) return;
        const fixed = new Set(path.filter((p,i) => p.roomName === name && (i < first-1 || i > last+1)).map(tile));
        const work = pro.outerRoadSourceContainerTileSet(room);
        const terrain = Game.map.getRoomTerrain(name);
        const resources = new Set([room.controller, room.mineral,
            ...(room.source || (room.find ? room.find(FIND_SOURCES) || [] : []))]
            .filter(o=>o?.pos).map(o=>tile(o.pos)));
        const costs = new Map([[start,1],[goal,1]]);
        const weight = (t,x,y) => {
            if (costs.has(t)) return costs.get(t);
            let cost = 0;
            // One three-tile radius around the conflict; do not pick a new exit.
            if (x>0 && x<49 && y>0 && y<49 && Math.abs(x-conflict.x)<=3 && Math.abs(y-conflict.y)<=3
                && !fixed.has(t) && !resources.has(t) && !work.has(x+":"+y)
                && !(terrain.get(x,y) & TERRAIN_MASK_WALL)
                && !pro.roadBlockedByBlueprint({x,y,roomName:name})) {
                const structures = room.lookForAt(LOOK_STRUCTURES,x,y);
                const sites = room.lookForAt(LOOK_CONSTRUCTION_SITES,x,y);
                if (pro.outerRoadTileWalkable(structures) && pro.outerRoadTileWalkable(sites)) {
                    cost = structures.some(s=>s.structureType===STRUCTURE_ROAD) ? 1
                        : (terrain.get(x,y) & TERRAIN_MASK_SWAMP) ? 10 : 4;
                }
            }
            costs.set(t,cost);
            return cost;
        };
        const pending = new Map([[start,0]]), previous = new Map(), visited = new Set();
        while (pending.size) {
            let current, best = Infinity;
            for (const [t,d] of pending) if (d < best) { current=t; best=d; }
            if (current === goal) {
                const detour = [];
                for (let t=previous.get(goal); t!==start; t=previous.get(t)) {
                    detour.push(new RoomPosition(t%50,Math.floor(t/50),name));
                }
                // Avoid trading one occupied tile for a long new road.
                if (detour.length <= last-first+5) return detour.reverse();
                return;
            }
            pending.delete(current);
            visited.add(current);
            const cx=current%50, cy=Math.floor(current/50);
            for (let dy=-1;dy<=1;dy++) for (let dx=-1;dx<=1;dx++) {
                if ((!dx&&!dy)||cx+dx<0||cx+dx>49||cy+dy<0||cy+dy>49) continue;
                const t=current+dx+50*dy;
                if (visited.has(t)) continue;
                const cost=weight(t,cx+dx,cy+dy);
                if (!cost||best+cost>=(pending.get(t)??Infinity)) continue;
                pending.set(t,best+cost);
                previous.set(t,current);
            }
        }
    },
    spliceOuterRoadWorkTiles(path, crossingSig) {
        const remaining = new Set(crossingSig.split("|"));
        const key = p => p.roomName+":"+p.x+":"+p.y;
        let replacement;
        for (let first=1; first<path.length-1; first++) {
            if (!remaining.has(key(path[first]))) continue;
            let last=first;
            while (last+1<path.length-1 && path[last+1].roomName===path[first].roomName
                && remaining.has(key(path[last+1]))) last++;
            const detour = pro.outerRoadLocalDetour(path,first,last);
            if (!detour) { first=last; continue; }
            for (let i=first;i<=last;i++) remaining.delete(key(path[i]));
            replacement = path = path.slice(0,first).concat(detour,path.slice(last+1));
            first += detour.length-1;
        }
        if (replacement) return {path:replacement,crossingSig:[...remaining].sort().join("|")};
    },
    saveOuterRoadPath(data, path, crossingSig) {
        const serialized = pro.serializeOuterRoadPath(path);
        if (serialized !== data.roadPathStr) delete data.roadSiteBatch;
        data.roadPathStr = serialized;
        data.roadPathTick = Game.time;
        data.roadSourceContainerCrossingSig = crossingSig;
        data.roadValidateTick = Game.time;
        data.roadValidateOk = true;
        delete data.roadCompleteTick;
        delete data.roadPath;
        delete data.roadPathError;
        // 路线形状变了：立即重铺/清理工地（尤其 source 旁被裁掉的 container 格）。
        delete data.roadSiteBuildTick;
        delete data.roadSiteCleanupTick;
        return pro.getOuterRoadPath(data);
    },
    /**
     * 外矿修路路径：从矿区容器到主房间 storage 一次性寻路，
     * 主房间按蓝图路网走（规划的其他建筑不可走），结果按房间
     * serializePath 紧凑序列化存储，OUTER_ROAD_PATH_TTL tick 重算一次
     */
    ensureOuterRoadPath(data, spawnRoom) {
        let to = spawnRoom.storage && spawnRoom.storage.pos;
        if (data.roadPathStr && data.roadPathStr.indexOf("undefined") < 0 && data.roadPathTick) {
            let cached = pro.getOuterRoadPath(data);
            let end = cached && cached.last();
            // 起点也要校验：容器可能是在缓存路线**之后**才建成的（E33S29:
            // 旧缓存从 source (34,22) 出发，首点 (35,21)；容器后来建在
            // (35,23)，中间 (35,22) 没有路，keeper 多走两格）。首点必须贴着
            // 当前容器；容器不存在时退回旧行为（不校验，交给 from 兜底）。
            let startObj = data.container && Game.getObjectById(data.container);
            let first = cached && cached[0];
            let startOk = !startObj || !startObj.pos || (first
                && first.roomName == startObj.pos.roomName
                && Math.max(Math.abs(first.x - startObj.pos.x), Math.abs(first.y - startObj.pos.y)) <= 1);
            // PathFinder can return a non-empty but incomplete path. The old
            // code cached it anyway, making a road-builder stop at a room
            // entrance forever instead of ever reaching storage.
            // 端点对 + **整条路线当前仍走得通** 才复用缓存。
            // 只校验端点是不够的：主房随时会盖起新建筑，一次新建筑就能把中段堵死，
            // 而缓存原本要等 1000 tick 才重算（实测 nuker 盖好后外矿爬全卡住）。
            if (end && to && end.roomName == to.roomName
                && Math.max(Math.abs(end.x - to.x), Math.abs(end.y - to.y)) <= 1
                && startOk
                && pro.outerRoadWalkable(cached, data)) {
                // 旧缓存可能是「road 直接压在 source 邻格」的年代：先把 source
                // 相邻的首点裁掉，road 终点退到 2 格外，那一格留给 container。
                let approach = pro.trimOuterRoadSourceApproach(cached, data);
                if (approach.containerPos && approach.path.length > 1
                    && approach.path.length != cached.length) {
                    if (!data.container) data.containerPos = approach.containerPos;
                    return pro.saveOuterRoadPath(data, approach.path,
                        pro.outerRoadSourceContainerPassThroughs(approach.path, data).join("|"));
                }
                let crossingSig = data.roadSourceContainerCrossingSig || "";
                if (crossingSig && data.roadSourceContainerAttemptSig !== crossingSig) {
                    // A soft work-tile conflict merits only a small local patch:
                    // preserve exits and the already paved road in other rooms.
                    data.roadSourceContainerAttemptSig = crossingSig;
                    const repaired = pro.spliceOuterRoadWorkTiles(cached,crossingSig);
                    if (repaired) {
                        if (repaired.crossingSig) data.roadSourceContainerAttemptSig = repaired.crossingSig;
                        else delete data.roadSourceContainerAttemptSig;
                        return pro.saveOuterRoadPath(data,repaired.path,repaired.crossingSig);
                    }
                }
                // **一条路走到底（用户 10-31）：只要路线仍走得通就续期，绝不为省几格
                // 代价而换道。** 原来只有 TTL 内复用；TTL（1000 tick）一到就算旧路
                // 完好也强制重算 —— plain=2 / road=1 下等价路径随时可能判给另一条
                // 平行线，旧工地还没清、新路 site 已经铺上，两线打架路永远修不完。
                // 走不通（被新建筑封死）才走下面的 delete + 重算。
                if (Game.time - data.roadPathTick >= OUTER_ROAD_PATH_TTL) data.roadPathTick = Game.time;
                return cached;
            } else {
                delete data.roadPathStr;
                delete data.roadPathTick;
                delete data.roadSourceContainerCrossingSig;
                delete data.roadSourceContainerAttemptSig;
            }
        }
        let from = Game.getObjectById(data.container);
        from = from ? from.pos : new RoomPosition(data.x, data.y, data.roomName);
        if (!from || !to) {
            data.roadPathError = "no endpoints: from=" + (from || "none") + " to=" + (to || "none") + " tick=" + Game.time;
            return undefined;
        }
        let ret;
        // 合并激励的输入：兄弟矿点的缓存路线（重算只在缓存真失效时发生，成本可忽略）
        let mergePaths = undefined;
        let siblingMem = Memory.rooms[data.roomName] && Memory.rooms[data.roomName][pro.stationName];
        if (siblingMem) {
            mergePaths = [];
            _.values(siblingMem).forEach(s => {
                if (s && s.id != data.id && s.roadPathStr) {
                    let p = pro.getOuterRoadPath(s);
                    if (p && p.length) mergePaths.push(p);
                }
            });
            if (!mergePaths.length) mergePaths = undefined;
        }
        try {
            ret = PathFinder.search(from, { pos: to, range: 1 }, {
            plainCost: 1,
            swampCost: 5,
            // E43S29 实测：maxRooms:8 会在 E42S29 西边界提前判 incomplete，
            // 放宽到 20 后 154 格一次到 E41S29 storage（incomplete=false）。
            // 该搜索只在缓存失效时运行，房间预算不作为常态 CPU 开销。
            maxRooms: 20,
            // 两房路线叠加主房蓝图代价时，默认 2,000 ops 会在刚进主房
            // 就提前结束。此搜索仅在缓存失效时运行，允许一次完整求解。
            maxOps: 20000,
            roomCallback: roomName => pro.outerRoadRoomCallback(roomName, true, spawnRoom.name, mergePaths),
        });
        } catch (e) {
            data.roadPathError = "search threw: " + e.message + " tick=" + Game.time;
            return undefined;
        }
        // 蓝图约束可能把主房入口到 storage 的所有格子封死。首选确实无解时，退回
        // **不带蓝图但保留建筑代价**的搜索。
        //
        // 原来这里是一次**完全没有 roomCallback** 的搜索（注释写的是"退回原生障碍
        // 矩阵"）—— 那等于彻底无视建筑，会解出直接穿过 extension / constructedWall
        // 的路线。实测缓存路线 71 个路点里有 6 个压在自家建筑上，carrier 走到那儿
        // 就卡死原地蹭，路也永远"修不完"。现在兜底同样带建筑代价，只是去掉蓝图软代价。
        if (!ret || ret.incomplete) {
            try {
                ret = PathFinder.search(from, { pos: to, range: 1 }, {
                    plainCost: 1,
                    swampCost: 5,
                    maxRooms: 20,
                    maxOps: 20000,
                    roomCallback: roomName => pro.outerRoadRoomCallback(roomName, false, spawnRoom.name, mergePaths),
                });
            } catch (e) {
                data.roadPathError = "fallback search threw: " + e.message + " tick=" + Game.time;
                return undefined;
            }
        }
        let end = ret && ret.path && ret.path.last();
        // 判据只看「终点是否贴着 storage（≤1 格）」。
        //
        // **不能再用 `!ret.incomplete`**：storage 本身是建筑，在代价矩阵里是 255，
        // PathFinder 够不到目标格时会返回 `incomplete=true`，但路径其实已经停在
        // storage 旁边 —— 那正是我们要的（代码本来就会把终点那格 strip 掉）。
        // 加上这个条件等于永远缓存不了路线：实测同一组参数下
        //   inc=true, ops=2642, path.len=77, last=W33N55:(20,34)  ← 就在 storage 旁边
        // 结果三个矿点全部 `no path`、路一直修不下去。
        // `reachesDestination` 本身就是比 incomplete 更精确的判据：它明确要求
        // 终点在目标 1 格以内，所以既不会缓存半途而废的路线，也不会漏掉合法路线。
        let reachesDestination = end && to && end.roomName == to.roomName
            && Math.max(Math.abs(end.x - to.x), Math.abs(end.y - to.y)) <= 1;
        if (ret && reachesDestination && ret.path.length > 1) {
            let roadPath = ret.path;
            // 剔除终点=storage 自身的位置：被建筑占位，爬永远走不上去会卡死。
            // PathFinder 会把被阻挡的 goal（range>0）也放进 path。
            if (end && end.roomName == to.roomName && end.x == to.x && end.y == to.y) {
                roadPath = ret.path.slice(0, -1);
            }
            if (roadPath.length > 1) {
                // road 不铺到 source 邻格：终点离 source ≥2，中间那格留给 container。
                let approach = pro.trimOuterRoadSourceApproach(roadPath, data);
                if (approach.containerPos && approach.path.length > 1
                    && approach.path.length != roadPath.length) {
                    if (!data.container) data.containerPos = approach.containerPos;
                    roadPath = approach.path;
                }
                delete data.roadSourceContainerAttemptSig;
                return pro.saveOuterRoadPath(data,roadPath,pro.outerRoadSourceContainerPassThroughs(roadPath,data).join("|"));
            }
        }
        data.roadPathError = "no path: ret=" + (ret ? "pathLen=" + (ret.path || []).length + " incomplete=" + ret.incomplete + " ops=" + ret.ops : "undefined")
            + " from=" + from.roomName + ":" + from.x + "," + from.y + " to=" + to.roomName + ":" + to.x + "," + to.y + " tick=" + Game.time;
        return undefined;
    },
    /** 读取外矿路径：反序列化结果按路线字符串全局缓存；调用方只读，不修改返回数组 */
    getOuterRoadPath(data) {
        let str = data.roadPathStr;
        if (str && str.indexOf("undefined") >= 0) {
            // 无效序列化（旧格式残留），清除待重算
            delete data.roadPathStr;
            delete data.roadPathTick;
            str = undefined;
        }
        if (!str && data.roadPath) {
            // 旧格式（对象数组）迁移为紧凑字符串
            try { str = data.roadPathStr = pro.serializeOuterRoadPath(data.roadPath); } catch (e) {}
            delete data.roadPath;
        }
        if (!str) return undefined;
        let cache = global._outerRoadPathCache = global._outerRoadPathCache || {};
        let key = data.roomName + ":" + data.id;
        let c = cache[key];
        if (!c || c.str !== str) {
            let path = [];
            let sep = str.indexOf(";");
            if (sep < 0) return undefined;
            let rooms = str.slice(0, sep).split(",");
            let body = str.slice(sep + 1);
            for (let i = 0; i + 2 < body.length; i += 3) {
                path.push(new RoomPosition(pro.dc(body[i + 1]), pro.dc(body[i + 2]), rooms[pro.dc(body[i])]));
            }
            cache[key] = c = { str: str, path: path };
        }
        return c.path;
    },
    /** 清除外矿房中不在缓存路线上的旧 road 工地，释放全局工地配额。 */
    /**
     * 按缓存路线**批量**把缺失的路点立成工地。
     *
     * 原来的做法是「修路爬走到哪个路点，就在那个路点立工地」，条件极其苛刻：
     * 必须正好站在缓存路点上（onRoadPath）、脚下没有建筑和工地、而且
     * `ticksToLive > 300`。W34N55 实测那只修路爬 ttl 只剩 154，于是**完全
     * 不再立工地**，路就停在 34 条好几天。而且一次只立一格 —— 就算派了
     * 3 只 carrier 也没法并行施工，前一只没修完，后一只走到那儿也不立。
     *
     * 现在从矿点向主房按批次铺缺失的点，让带 WORK 的 carrier 先完成近端，
     * 完工一批再补下一批，不抢占太多全局工地名额。
     *
     * 通用性 / 健壮性要点（都是踩过坑补的，不针对任何具体房间）：
     *  1. **主房只复用蓝图路网，矿区房全铺**。
     *     主房的路网由本地规划器维护：只有蓝图里规划为 road/container 的格子才铺
     *     （`blueprintWalkableSet`），蓝图之外的历史遗留道路不修、不铺，让它自然衰减。
     *     矿区房没有任何蓝图，能走的地方就该有路，按通用判据铺即可
     *     （`roadBlockedByBlueprint`：规划了非路建筑的格子不铺）。
     *     注意 road / container / rampart / wall **不占房间建筑配额**，所以铺路不会
     *     挤掉规划器要盖的建筑。
     *  2. **尊重每房工地上限**：Screeps 每房最多 100 个工地，多个外矿路线常共用同一
     *     个主房，全速铺会撞上限并让 `createConstructionSite` 返回 ERR_FULL。
     *     见 OUTER_ROAD_SITE_ROOM_LIMIT。
     *  3. **幂等**：已有建筑 / 已有工地 / 蓝图占位 / 边界格的都跳过，重复调用无副作用，
     *     所以可以放心每隔 OUTER_ROAD_SITE_REFRESH tick 全路线扫一遍。
     *  4. 每个矿点从 source 向外铺，每批最多 OUTER_ROAD_SITE_BATCH 格；
     *     路线上仍有工地时不往外补下一批。
     */
    /**
     * source 旁预留格：直接立 container 工地，并把占格的 road 工地拆掉
     * （用户 2026-11-30：E48S29 (3,44)/(45,40) 不铺 road，直接放 container）。
     */
    ensureOuterRoadContainerSite(data, spawnRoom) {
        if (!data || !data.containerPos) return;
        if (data.container && Game.getObjectById(data.container)) return;
        let room = Game.rooms[data.roomName];
        if (!room || !room.lookForAt) return;
        let x = data.containerPos.x, y = data.containerPos.y;
        let structures = room.lookForAt(LOOK_STRUCTURES, x, y) || [];
        if (structures.some(s => s.structureType == STRUCTURE_CONTAINER)) return;
        if (structures.some(s => !pro.outerRoadStructureWalkable(s))) return;
        let sites = room.lookForAt(LOOK_CONSTRUCTION_SITES, x, y) || [];
        if (sites.some(s => s.structureType == STRUCTURE_CONTAINER)) return;
        sites.filter(s => s.structureType == STRUCTURE_ROAD).forEach(s => s.remove());
        if (typeof room.createConstructionSite == "function")
            room.createConstructionSite(x, y, STRUCTURE_CONTAINER);
    },
    /** Home shortcut beside the existing/planned roads: do not create a parallel road. */
    outerRoadSkipsHomeShortcut(room, p, routeTiles) {
        if(pro.blueprintWalkableSet(room).has(p.x + ":" + p.y)) return false;
        // Both placement and completeness checks use this snapshot. Room
        // objects live one tick and never share tiles with another home.
        let roadTiles = room._outerShortcutRoadTiles;
        if (!roadTiles && room.getStructures) {
            roadTiles = room._outerShortcutRoadTiles = new Set();
            for (const s of room.getStructures() || []) {
                if (s.structureType === STRUCTURE_ROAD) roadTiles.add(s.pos.x + ":" + s.pos.y);
            }
            const sites = typeof FIND_MY_CONSTRUCTION_SITES !== "undefined" && room.find
                ? (room.find(FIND_MY_CONSTRUCTION_SITES) || []) : [];
            for (const s of sites) {
                if (s.structureType === STRUCTURE_ROAD) roadTiles.add(s.pos.x + ":" + s.pos.y);
            }
        }
        let nearOtherRoad=false;
        for(let dx=-1; dx<=1; dx++) for(let dy=-1; dy<=1; dy++) {
            if(dx===0&&dy===0) continue;
            const x=p.x+dx,y=p.y+dy;
            const hasRoad = roadTiles
                ? roadTiles.has(x + ":" + y)
                : room.lookForAt(LOOK_STRUCTURES,x,y).some(s=>s.structureType===STRUCTURE_ROAD)
                    || room.lookForAt(LOOK_CONSTRUCTION_SITES,x,y).some(s=>s.structureType===STRUCTURE_ROAD);
            if (!hasRoad) continue;
            // The cache's own road/site is part of the corridor, not a reason
            // to suppress the next tile (v0.78.543 E51S26 regression).
            if(routeTiles.has(p.roomName+":"+x+":"+y)) return false;
            nearOtherRoad=true;
        }
        return nearOtherRoad;
    },
    placeOuterRoadSites(data, spawnRoom) {
        if (data.roadSiteBuildTick && Game.time - data.roadSiteBuildTick < OUTER_ROAD_SITE_REFRESH) return;
        data.roadSiteBuildTick = Game.time;
        pro.ensureOuterRoadContainerSite(data, spawnRoom);
        let path = pro.getOuterRoadPath(data);
        if (!path || !path.length) return;
        if (data.roadSiteBatch) {
            // 房间失去视野不代表工地已完工；等重新见到它再确认。
            if (data.roadSiteBatch.some(([name,x,y]) => !Game.rooms[name]
                || Game.rooms[name].lookForAt(LOOK_CONSTRUCTION_SITES,x,y)
                    .some(s => s.my && s.structureType === STRUCTURE_ROAD))) return;
            delete data.roadSiteBatch;
        }
        // 兼容旧版本遗留/其他矿点共用的工地，不拆也不叠加。
        if (pro.outerRoadSiteCount(data,true)>0) return;
        const created = [];
        let roomSites = {};
        const routeTiles = new Set(path.map(q => q.roomName + ":" + q.x + ":" + q.y));
        for (let p of path) {
            if (created.length >= OUTER_ROAD_SITE_BATCH) break;
            // 边界格不能盖路
            if (p.x == 0 || p.x == 49 || p.y == 0 || p.y == 49) continue;
            let room = Game.rooms[p.roomName];
            if (!room) break; // 不确定更近路段的状态，不跳过它往远处铺
            // 容器格（已建成/已立工地/路书预留）不铺路：road 只到它外侧 2 格。
            if (pro.outerRoadContainerTile(room, p.x, p.y)) continue;
            // 注意：**这里不再要求主房必须是「蓝图内的路」**。
            //
            // 上一版加过 `if (room.name == spawnRoom.name && !blueprintWalkableSet.has(...)) continue;`，
            // 想着"主房只复用蓝图路网"。但它把「路线怎么走」和「蓝图怎么规划」绑死了：
            // 路线本身不会 100% 落在蓝图路网上（代价只是 1 vs 2 的偏好，不是硬约束），
            // 凡是偏离的格子就**永远没有路**，爬只能走空地 —— 和"确保该路线 road 都要修"冲突。
            // 实测 W33N55 (1,25)/(2,25) 就是这么留下的两个永久缺口。
            //
            // 「复用已有道路」由代价矩阵保证：主房内外的既有路、road 工地一律代价 1，
            // 空地 3、沼泽 10，寻路自然优先走旧路。**不要再给主房蓝图外的路抬价**：
            // 那会让重算绕到旁边草地，进而铺出平行路（E58S25/E58S26 实测）。
            // 冗余路要衰减就让它没有流量自然掉血，不能靠外矿路线绕开它。
            // 所以主房也走下面那套通用判据（边界 / 已有建筑 / 已有工地 / 蓝图占位），
            // 与矿区房完全一致，没有任何房间特定的分支。
            // 每房工地余量（见 OUTER_ROAD_SITE_ROOM_LIMIT）
            if (roomSites[p.roomName] === undefined) {
                roomSites[p.roomName] = room.find(FIND_MY_CONSTRUCTION_SITES).length;
            }
            if (roomSites[p.roomName] >= OUTER_ROAD_SITE_ROOM_LIMIT) break;
            // E41S29 现场：E43S29 的外矿路线在主房走了一条未铺的
            // (22,12)/(21,12) 捷径，而主房内部路网在相邻行已有完整道路。
            if (p.roomName === spawnRoom.name && pro.outerRoadSkipsHomeShortcut(room,p,routeTiles)) continue;
            const structures = room.lookForAt(LOOK_STRUCTURES,p.x,p.y);
            if (!pro.outerRoadCanShareTile(structures) || structures.some(s=>s.structureType===STRUCTURE_ROAD)) continue;
            if (room.lookForAt(LOOK_CONSTRUCTION_SITES, p.x, p.y).length) continue;
            if (pro.roadBlockedByBlueprint({ roomName: p.roomName, x: p.x, y: p.y })) continue;
            const result=room.createConstructionSite(p.x,p.y,STRUCTURE_ROAD);
            if (result === ERR_FULL) break; // 全局工地额度耗尽，不逐点重复尝试
            if (result === OK) {
                room._outerShortcutRoadTiles?.add(p.x + ":" + p.y);
                created.push([p.roomName,p.x,p.y]);
                roomSites[p.roomName]++;
            }
        }
        if (created.length) data.roadSiteBatch = created;
        return created.length;
    },
    cleanupOuterRoadSites(data, spawnRoom) {
        if (data.roadSiteCleanupTick && Game.time - data.roadSiteCleanupTick < 250) return;
        data.roadSiteCleanupTick = Game.time;
        let path = pro.getOuterRoadPath(data);
        if (!path || !path.length) return;
        // **精确匹配，不搞 ±1 容差**（Overmind roadLookup 式白名单）。
        //
        // ±1 容差是「路线会整体平移一格」年代的保险：重算漂移时 ±1 内的工地不算
        // 垃圾。0.78.171 之后路线只要走得通就续期复用、根本不再漂移，容差反而
        // **保护了平行时代的残留**——实测 W26N59 的 4 个旧工地 (15,44)/(15,45)/
        // (16,44)/(18,41) 全部不在路线精确格上、却都贴着路线 1 格内被容差豁免，
        // 顶着已建路旁边的空地永远不删（用户 10-31：多余的 site remove 掉）。
        let route = {};
        let rooms = {};
        path.forEach(p => {
            route[p.roomName + ":" + p.x + ":" + p.y] = true;
            rooms[p.roomName] = true;
        });
        // **兄弟矿点的路线也算「该在的路」**：cleanup 按矿点逐个调用，
        // 不合并的话 src0 的清理会把 src1 路线上的正规路/工地当垃圾拆掉。
        let siblingMem = Memory.rooms[data.roomName] && Memory.rooms[data.roomName][pro.stationName];
        if (siblingMem) {
            _.values(siblingMem).forEach(s => {
                if (s && s.id != data.id && s.roadPathStr) {
                    let p = pro.getOuterRoadPath(s);
                    if (p) p.forEach(q => {
                        route[q.roomName + ":" + q.x + ":" + q.y] = true;
                        rooms[q.roomName] = true;
                    });
                }
            });
        }
        // Other mines can share this home room or corridor. They are not
        // siblings in Memory.rooms; whitelist their routes on the rooms we
        // are about to clean, without widening the cleanup itself.
        for (const [mine,mem] of Object.entries(Memory.rooms||{})) {
            if (mine===data.roomName || !mem?.[pro.stationName]) continue;
            for (const station of Object.values(mem[pro.stationName])) {
                const str=station?.roadPathStr;
                const sep=typeof str==="string" ? str.indexOf(";") : -1;
                if (sep<0 || !str.slice(0,sep).split(",").some(name=>rooms[name])) continue;
                for (const p of pro.getOuterRoadPath(station)||[]) {
                    if (rooms[p.roomName]) route[p.roomName+":"+p.x+":"+p.y]=true;
                }
            }
        }
        Object.keys(rooms).forEach(roomName => {
            let room = Game.rooms[roomName];
            if (!room) return;
            // 主房要额外保护本地规划器：**蓝图内**的路（含规划中未建成的）绝不动。
            //
            // 但「主房一律不清理」是不对的：工地不像建成后的路那样会自然衰减，
            // 一旦有历史遗留的、既不在路线上也没被蓝图规划的修路工地，它会永远
            // 留在那儿白占每房 100 个工地的配额。所以主房里只清「路线外 + 蓝图外」
            // 这种明确的垃圾工地。
            let isHome = roomName == spawnRoom.name;
            let planned = isHome ? pro.blueprintWalkableSet(room) : null;
            room.find(FIND_MY_CONSTRUCTION_SITES)
                .filter(site => site.structureType == STRUCTURE_ROAD
                    && !route[roomName + ":" + site.pos.x + ":" + site.pos.y]
                    && (!isHome || !planned.has(site.pos.x + ":" + site.pos.y)))
                .forEach(site => site.remove());
            // 偏离路线的**已建路**不拆也不修，任其自然衰减（用户 10-31 定稿）：
            // 矿区/过道房是无主中立房，路在这里没有 owner（my=undefined）、
            // destroy() 会 ERR_NOT_OWNER 根本拆不动；修路爬只在路线精确格上
            // 作业（onRoadPath + 危急扫描都只认路线格），离线路得不到任何维修，
            // 会自己烂完——实测 (20,39) 孤儿路 300→200 hits 持续衰减中。
        });
    },
    /** 路径上离当前位置最近的路点 */
    // Decoded routes are immutable. A replacement array gets a new index,
    // and the old index can be collected together with its route.
    outerRoadRoomIndex(roadPath, roomName) {
        const indexes = pro._outerRoadIndexes ||= new WeakMap();
        let rooms = indexes.get(roadPath);
        if (!rooms) {
            rooms = new Map();
            for (let i = 0; i < roadPath.length; i++) {
                const p = roadPath[i];
                let part = rooms.get(p.roomName);
                if (!part) rooms.set(p.roomName, part = {indices:[], first:new Map(), last:new Map()});
                const key = p.x * 50 + p.y;
                part.indices.push(i);
                if (!part.first.has(key)) part.first.set(key, i);
                part.last.set(key, i);
            }
            indexes.set(roadPath, rooms);
        }
        return rooms.get(roomName);
    },
    nextRoadPathIndex(roadPath, pos) {
        const part = pro.outerRoadRoomIndex(roadPath, pos.roomName);
        if (!part) return {index:0, dist:roadPath.length ? 999 : Infinity};
        const exact = part.first.get(pos.x * 50 + pos.y);
        if (exact !== undefined) return {index:exact, dist:0};
        let best = 0, bestDist = Infinity;
        for (const i of part.indices) {
            const wp = roadPath[i];
            const dist = Math.max(Math.abs(wp.x - pos.x), Math.abs(wp.y - pos.y));
            if (dist < bestDist) {
                bestDist = dist;
                best = i;
                if (dist === 1) break;
            }
        }
        return {index:best, dist:bestDist};
    },
    /** Lightweight combat facts; use actual live parts and boosts. */
    outerInvaderDuoStats(creep) {
        let attack = 0, ranged = 0, heal = 0, toughness = 1, extraArmor = 0;
        for (const part of creep.body || []) {
            if (part.hits <= 0) continue;
            const boost = global.BOOSTS?.[part.type]?.[part.boost];
            if (part.type === ATTACK) attack += 30 * (boost?.attack || 1);
            if (part.type === RANGED_ATTACK) ranged += 10 * (boost?.rangedAttack || 1);
            if (part.type === HEAL) heal += 12 * (boost?.heal || 1);
            if (part.type === TOUGH) {
                const multiplier = boost?.damage || 1;
                toughness = Math.min(toughness, multiplier);
                extraArmor += part.hits * (1 / multiplier - 1);
            }
        }
        return {id:creep.id, hits:creep.hits, attack, ranged, heal, toughness, extraArmor};
    },
    /** 有活体 ATTACK / RANGED_ATTACK 部件的 Invader 才算战斗威胁。 */
    outerInvaderIsAggressive(creep) {
        if (!creep) return false;
        if (creep.owner && creep.owner.username != "Invader") return false;
        if (typeof creep.getActiveBodyparts == "function") {
            return creep.getActiveBodyparts(ATTACK) > 0 || creep.getActiveBodyparts(RANGED_ATTACK) > 0;
        }
        // 拿不到 body 的情报不当作「无攻击性」，保守按威胁处理。
        if (!Array.isArray(creep.body)) return true;
        return creep.body.some(part =>
            part && part.hits !== 0 && (part.type == ATTACK || part.type == RANGED_ATTACK));
    },
    /**
     * 玩家的 Power Bank 收割爬（如 Dakryolith 的 PowerHarvester1E33S30）去
     * 矿区时只能穿过外矿房，虽带 ATTACK 部件但不攻击我们的爬。按不存在
     * 处理，不触发外矿防守、民用暂停或 otherHostiles 记账（用户 2026-12-06）。
     * 只豁免玩家爬；Invader NPC 永远按威胁算。
     */
    outerHostileIsPassiveHarvester(creep) {
        if (!creep || creep.my || !creep.owner) return false;
        if (creep.owner.username === "Invader") return false;
        return /^power[\s_-]*harvester/i.test(String(creep.name || ""));
    },
    /** FIND_HOSTILE_CREEPS 也含别人无武装的矿工/搬运；外矿只认活攻击部件。 */
    outerHostileIsThreat(creep) {
        if (!creep || creep.my) return false;
        if (pro.outerHostileIsPassiveHarvester(creep)) return false;
        if (typeof creep.getActiveBodyparts === "function")
            return creep.getActiveBodyparts(ATTACK)>0 || creep.getActiveBodyparts(RANGED_ATTACK)>0;
        // Unknown body stays conservative; a confirmed empty weapon list is safe.
        return !Array.isArray(creep.body) || creep.body.some(p=>p && p.hits!==0
            && (p.type===ATTACK || p.type===RANGED_ATTACK));
    },
    outerInvaderDuoIntel(room, invaders) {
        if (room.controller?.owner && !room.controller.my) return;
        if (invaders.some(c => !c.id || !c.body?.length || !Number.isFinite(c.hits) || !Number.isFinite(c.ticksToLive))) return;
        if (pro.defenseHostileStructures(room).some(s => s.structureType === STRUCTURE_TOWER
            || s.structureType === STRUCTURE_RAMPART || s.structureType === STRUCTURE_INVADER_CORE
            || s.structureType === STRUCTURE_KEEPER_LAIR)) return;
        // 这个顺序只用于**可行性预算**（按最坏情况先算掉 heal 单位）。
        // 实战选目标在 fightOuterInvaderDuo 里按距离重排，见用户 2026-11-29：
        // 「两个 Invader 先打近的，而不是固定先打 heal」。
        const targets = invaders.map(pro.outerInvaderDuoStats)
            .sort((a,b) => b.heal - a.heal || (a.id < b.id ? -1 : 1));
        // A melee defender can intercept a melee attacker with a supporting
        // healer. Do not assume it can catch a purely ranged kiting pair.
        if (!targets.some(t => t.attack) || targets.some(t => t.ranged && !t.attack)) return;
        return {key:targets.map(t => t.id).sort().join(":"), targets,
            until:Game.time + Math.min(...invaders.map(c => c.ticksToLive))};
    },
    outerInvaderDuoFightTicks(targets, body, hits) {
        const attack = pro.outerInvaderDuoStats({body}).attack;
        if (!attack || !body.some(p => p.type === MOVE && p.hits > 0)
            || !body.some(p => p.type === HEAL && p.hits > 0)) return 0;
        let rounds = 0, damage = 3 * targets.reduce((n,t) => n + t.ranged, 0);
        for (let i = 0; i < targets.length; i++) {
            const target = targets[i], remaining = targets.slice(i);
            const net = attack - remaining.reduce((n,t) => n + t.heal, 0) / target.toughness;
            if (net <= 0) return 0;
            const ticks = Math.ceil((target.hits + target.extraArmor) / net);
            rounds += ticks;
            // ATTACK and HEAL conflict. Do not count self-heal in contact;
            // melee targets also deal automatic hit-back on top of intents.
            damage += ticks * remaining.reduce((n,t) => n + t.attack + t.ranged, target.attack);
        }
        let armor = 0;
        for (const p of body) { if (p.type === ATTACK) break; armor += Math.max(0, p.hits); }
        // A nick to the first ATTACK part is fine, but don't budget for
        // destroying it; that would invalidate the damage estimate.
        return rounds > 0 && damage < Math.min(hits * 0.65, armor + 100) ? rounds : 0;
    },
    outerInvaderDuoFighter(roomName, state) {
        const duo = state.count === 2 && state.duo;
        if (!duo || Game.time >= duo.until || Game.time - state.lastSeen > OUTER_INVADER_DUO_INTEL_TTL) return;
        let best, rank = Infinity;
        for (const c of pro.outerDefenseAssignments(roomName)) {
            if (c.spawning || c.headTask().invaderDuoAbandoned === duo.key
                || (typeof c.lastTask === "function" && c.lastTask()?.taskName !== "outerDefense")) continue;
            const edge = pro.outerRetreatEdgeDistance(c.pos, roomName);
            const travel = c.room.name === roomName ? 0 : edge >= 0 ? edge + 10
                : Game.map.getRoomLinearDistance(c.room.name, roomName) * 50;
            const rounds = pro.outerInvaderDuoFightTicks(duo.targets, c.body || [], c.hits);
            if (!rounds || (c.ticksToLive || 0) <= rounds + travel || Game.time + travel + rounds >= duo.until) continue;
            if (travel < rank || (travel === rank && (!best || c.name < best.name))) { best = c; rank = travel; }
        }
        return best;
    },
    /**
     * 特化 RA 风筝手（E53S22 两只未强化 RA Invader）：
     *   · 每 tick 自奶（HEAL 一直进行）；
     *   · 优先打 RANGED_ATTACK 最高的目标（3RA 那只）；
     *   · 任何一只敌人进入 2 格内 → 反向风筝到 3 格外；
     *   · 目标在 3 格外时向它靠到 3 格，不贴脸。
     * 击杀顺序与体型由 getOuterHarDefenseBodyConfig 的 rangedKiter 分支决定。
     */
    /**
     * 中九房（SK）多怪/高治疗 Invader 小队专项防卫（如 shard2 E56S26 五人队：
     * 2× 2T/5M/3R + 1× 5H/5M + 2× 5H(XLHO2)/5M）。
     * vlab 真实 @screeps/engine 16/16 实测：
     *   · 近战 / 未强化 20RA 全被风筝或奶住；
     *   · 20RA(XKHO2)/5H/25M + 集火低血攻击手 + range 2 追击：
     *     16/16 全部 12~19 tick 无伤（5000/5000 HP）清场，包括 3×XLHO2(720 heal/t)；
     *   · 清场后**零静默等待直接回主房 spawn.recycleCreep**（directRecycle，
     *     TTL≈1245 时退回 ~497 XKHO2 + ~4,484 E 且 0 lab 冷却；每多等 100t 多亏 ~2,222 E）。
     */
    keeperInvaderSquadBody() {
        // XGHO2 TOUGH 盾在前吸伤、HEAL 居中续航、XKHO2 RA 深护输出、MOVE 垫底保移速。
        // 120 组/套件引擎矩阵：T3双远程 / T3双远程+奶 / 540与720重奶均 100% 清场、最低血量≥87%、RA全存活。
        return {
            body: ManagerCreeps.calcBodyPart([[TOUGH, 5], [HEAL, 4], [RANGED_ATTACK, 16], [MOVE, 25]]),
            boostRes: { XGHO2: 5 * 30, XKHO2: 16 * 30 }, // 150 XGHO2 + 480 XKHO2
        };
    },
    keeperInvaderSquadAssigned(targetName) {
        if (!targetName || !Game.creeps) return false;
        for (let name in Game.creeps) {
            let c = Game.creeps[name];
            if (!c || !c.memory || c.memory.role !== "outerHarvestDefenser") continue;
            if (!c.memory.keeperInvaderRa) continue;
            let tasks = c.memory.tasks;
            if (Array.isArray(tasks) && tasks.some(t =>
                t && t.taskName === "outerDefense" && t.roomName === targetName && t.keeperInvaderRa)) {
                return true;
            }
        }
        return false;
    },
    keeperInvaderSquadPlan(harRoom, spawnRoom, data, targetName) {
        targetName = targetName || (harRoom && harRoom.name);
        if (!targetName || !spawnRoom) return null;
        if (!pro.isKeeperRoom(harRoom, targetName)) return null;
        if (pro.keeperInvaderSquadAssigned(targetName)) return null;
        let cap = spawnRoom.getEnergyCapacityAvailable?.() ?? spawnRoom.energyCapacityAvailable;
        if (Number.isFinite(cap) && cap < 5500) return null;
        let invCount = 0;
        let aggCount = 0;
        let totalHeal = 0;
        let totalIncoming = 0;
        let maxInvaderTtl = 0;
        let hasFiniteTtl = false;
        let mem = Memory.rooms && Memory.rooms[targetName];
        if (harRoom) {
            if (pro.defenseHostileStructures(harRoom)
                .some(s => [STRUCTURE_TOWER, STRUCTURE_RAMPART, STRUCTURE_INVADER_CORE]
                    .includes(s.structureType))) return null;
            let allInvaders = pro.defenseHostiles(harRoom)
                .filter(c => c.owner && c.owner.username === "Invader");
            let invaders = allInvaders.filter(c => pro.outerInvaderIsAggressive(c));
            invCount = allInvaders.length;
            aggCount = invaders.length;
            for (let c of allInvaders) {
                const ds = pro.outerInvaderDuoStats(c);
                totalHeal += ds.heal || 0;
                totalIncoming += (ds.attack || 0) + (ds.ranged || 0);
                if (Number.isFinite(c.ticksToLive)) {
                    hasFiniteTtl = true;
                    if (c.ticksToLive > maxInvaderTtl) maxInvaderTtl = c.ticksToLive;
                }
            }
        } else {
            // 全房撤退后常无视野（Game.rooms[targetName] 为 undefined），改读落盘情报 outerInvaderIntel。
            // 注：中九房因含 keeperLair 会把 intel.mixed 置 true，故只校验 !unknown 与有效 unit。
            let intel = mem && mem.outerInvaderIntel;
            if (!intel || intel.unknown || !Array.isArray(intel.units) || !intel.units.length) return null;
            if (mem.invaderCore && mem.invaderCore.lastSeen && Game.time - mem.invaderCore.lastSeen <= 3000) return null;
            let liveUnits = intel.units.filter(u => u && Number.isFinite(u.until) && u.until > Game.time);
            invCount = liveUnits.length;
            aggCount = liveUnits.filter(u => (u.attack || 0) > 0 || (u.ranged || 0) > 0).length;
            totalHeal = liveUnits.reduce((sum, u) => sum + (u.heal || 0), 0);
            totalIncoming = liveUnits.reduce((sum, u) => sum + (u.attack || 0) + (u.ranged || 0), 0);
            for (let u of liveUnits) {
                hasFiniteTtl = true;
                let ttl = u.until - Game.time;
                if (ttl > maxInvaderTtl) maxInvaderTtl = ttl;
            }
        }
        // 与最后一次视野记录的 expireAt 对齐（防止过时/偏大的 until 放行残余波）。
        if (mem) {
            for (let exp of [mem.outerInvaderSeen && mem.outerInvaderSeen.expireAt, mem.outerRetreat && mem.outerRetreat.expireAt]) {
                if (Number.isFinite(exp)) {
                    let ttl = exp - Game.time;
                    if (!hasFiniteTtl || ttl < maxInvaderTtl) {
                        maxInvaderTtl = ttl;
                        hasFiniteTtl = true;
                    }
                }
            }
        }
        if (aggCount < 2) return null;
        // ≥3 只或重治疗小队照常动用专项；高火力小队（合计 ≥180/t）即使只有 2 只也放行；
        // 2 只低火力普通怪仍不派，避免中九房 guardLegacy=false + outerInvaderCount>0 拦截造成零防守空等 TTL。
        if (invCount < 3 && totalHeal < 180 && totalIncoming < 180) return null;
        // 必须从最后一次视野确认到明确剩余寿命，未知寿命一律不盲派强化兵。
        if (!hasFiniteTtl) return null;
        let cfg = pro.keeperInvaderSquadBody();
        if (!global.StationLab || !StationLab.boostAble(spawnRoom, cfg.boostRes)) return null;
        // 经济性门槛：用最远矿点 travel（而非第一个源点），要求扣除
        // 孵化(150t) + boost(50t) + 赶路(maxTravel) + 战斗(30t) 后仍能挽回 ≥600t 采矿时间
        // （按 24 e/t 约 14,400 E，即便低能价 E=50 也稳赚），否则等待 Invader 自然过期。
        let travel = 0;
        let ss = mem && mem[pro.stationName];
        if (ss && typeof ss === "object") {
            for (let sid in ss) {
                let sd = ss[sid];
                if (!sd || typeof sd !== "object") continue;
                let t = sd.keeperTravelTime || sd.pathTime || 0;
                if (t > travel) travel = t;
            }
        }
        if (!travel) travel = (data && (data.keeperTravelTime || data.pathTime))
            || Game.map.getRoomLinearDistance(spawnRoom.name, targetName) * 50 + 25;
        if (cfg.body.length * 3 + 50 + travel + 30 + 600 >= maxInvaderTtl) return null;
        return cfg;
    },
    retireKeeperInvaderRa(creep) {
        if (!creep) return;
        creep.memory.directRecycle = true;
        return creep.popTask().addTask([UtilsTask.taskData("recycleCreep")]).execLastTask();
    },
    outerDefenseKeeperInvaderRa(creep, task) {
        if (!creep || !task || !task.roomName) return;
        // 必须带足本编制要求的 XKHO2 RA 与 XGHO2 TOUGH 强化（未强化满在出门接战前立即回收，不白烧 TTL）；
        // 旧在途爬无 squadBoostRes 时回退原 600 XKHO2（20 RA）判据。
        if (!creep.memory.keeperInvaderRaEngaged && creep.memory.boostDoneTime !== Game.time) {
            const br = creep.memory.squadBoostRes || { XKHO2: 600 };
            const needXk = Math.round((br.XKHO2 || 0) / 30);
            const needXg = Math.round((br.XGHO2 || 0) / 30);
            const body = creep.body || [];
            const xkho2Count = body.filter(p => p && p.type === RANGED_ATTACK && p.hits > 0 && p.boost === "XKHO2").length;
            const xgCount = body.filter(p => p && p.type === TOUGH && p.hits > 0 && p.boost === "XGHO2").length;
            if (xkho2Count < needXk || xgCount < needXg) return pro.retireKeeperInvaderRa(creep);
        }
        let targetRoom = Game.rooms[task.roomName];
        // 在途（甚至还在主房刚 boost 完）若目标房有视野且已无 Invader → 立刻回家/原地回收，省掉整段来回损耗。
        if (creep.room.name !== task.roomName) {
            if (targetRoom) {
                let anyInv = pro.defenseHostiles(targetRoom)
                    .some(c => c.owner && c.owner.username === "Invader");
                if (!anyInv) return pro.retireKeeperInvaderRa(creep);
            }
            if (creep.hits < creep.hitsMax && creep.getActiveBodyparts(HEAL) > 0) creep.heal(creep);
            let defenseData = Memory.rooms[task.roomName]
                && Memory.rooms[task.roomName][pro.stationName]
                && Memory.rooms[task.roomName][pro.stationName][task.id];
            if (!defenseData || !pro.moveOuterCarrierOnRoad(creep, task, defenseData, -1)) {
                creep.moveTo(new RoomPosition(25, 25, task.roomName));
            }
            return;
        }
        let live = pro.defenseHostiles(creep.room)
            .filter(c => c.owner && c.owner.username === "Invader");
        if (!live.length) {
            // 清场即回收（零静默等待）：每多蹲 100t 多亏 ~40 XKHO2 + ~310 E（≈2,222 E）。
            return pro.retireKeeperInvaderRa(creep);
        }
        creep.memory.keeperInvaderRaEngaged = true;
        if (creep.getActiveBodyparts(HEAL) > 0) creep.heal(creep);
        // vlab 16/16 实测最优策略（low_att_in3_r2）：
        // 优先集火 3 格内低血攻击手（RANGED_ATTACK / ATTACK），追击到 range 2，
        // 避免 repo_kiter 后退让残血攻击手逃出 3 格被 3 个治疗奶满。
        let attackers = live.filter(h => (h.body || []).some(p =>
            p && p.hits > 0 && (p.type === RANGED_ATTACK || p.type === ATTACK)));
        let list = (attackers.length ? attackers : live).slice().sort((a, b) => {
            let aIn3 = creep.pos.getRangeTo(a) <= 3 ? 0 : 1;
            let bIn3 = creep.pos.getRangeTo(b) <= 3 ? 0 : 1;
            if (aIn3 !== bIn3) return aIn3 - bIn3;
            if (a.hits !== b.hits) return a.hits - b.hits;
            return creep.pos.getRangeTo(a) - creep.pos.getRangeTo(b);
        });
        let target = list[0];
        let r = creep.pos.getRangeTo(target);
        if (r <= 3) {
            creep.rangedAttack(target);
        } else {
            let in3 = live.filter(h => creep.pos.getRangeTo(h) <= 3)
                .sort((a, b) => a.hits - b.hits);
            if (in3.length) creep.rangedAttack(in3[0]);
        }
        if (r > 2) {
            creep.moveTo(target, { range: 2, reusePath: 1, ignoreCreeps: false });
        }
    },
    outerDefenseRangedKiter(creep, task) {
        if (!creep || !task) return;
        if (creep.room.name != task.roomName) {
            creep.goTo(new RoomPosition(25, 25, task.roomName));
            return;
        }
        let live = pro.defenseHostiles(creep.room)
            .filter(c => c.owner && c.owner.username == "Invader" && pro.outerInvaderIsAggressive(c));
        if (!live.length) {
            return creep.popTask().addTask([UtilsTask.taskData("recycleCreep")]).execLastTask();
        }
        // 只要房里还有 Invader，HEAL 每 tick 都按下；没挨打/满血也照按，
        // 不能等掉血后才开始奶（用户 2026-11-30）。
        creep.heal(creep);
        // 默认针对**最近的** Invader 风筝；距离相同才按 RA 威胁排序。
        // 这样不会固定先打远处的 3RA 而一直吃两只的伤害。
        let stats = new Map(live.map(c => [c.id, pro.outerInvaderDuoStats(c)]));
        let primary = live.slice().sort((a,b) => {
            let range = creep.pos.getRangeTo(a) - creep.pos.getRangeTo(b);
            if (range) return range;
            let sa = stats.get(a.id) || {}, sb = stats.get(b.id) || {};
            return (sb.ranged - sa.ranged) || (sb.attack - sa.attack) || (a.id < b.id ? -1 : 1);
        })[0];
        let primaryRange = creep.pos.getRangeTo(primary);
        if (primaryRange <= 3) creep.rangedAttack(primary);

        if (primaryRange > 3) {
            creep.moveTo(primary, {range:3, reusePath:8});
            return;
        }
        // 已经能打到最近目标：找一格同时拉开与所有 Invader 距离的落点，
        // 避免站在两只的 3 格交集里。
        let best, bestMin = -1, bestTarget = -1;
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                if (!dx && !dy) continue;
                let x = creep.pos.x + dx, y = creep.pos.y + dy;
                if (x < 1 || x > 48 || y < 1 || y > 48) continue;
                let pos = new RoomPosition(x, y, creep.room.name);
                if (typeof pos.walkable == "function" && !pos.walkable()) continue;
                let minRange = Infinity, targetRange = 0;
                for (let enemy of live) {
                    let range = pos.getRangeTo(enemy.pos);
                    if (range < minRange) minRange = range;
                    if (enemy === primary) targetRange = range;
                }
                if (minRange > bestMin || (minRange === bestMin && targetRange > bestTarget)) {
                    best = pos;
                    bestMin = minRange;
                    bestTarget = targetRange;
                }
            }
        }
        if (best) creep.moveTo(best, {range:0, reusePath:4});
    },
    fightOuterInvaderDuo(creep, task, state) {
        const hostiles = pro.defenseHostiles(creep.room);
        const key = task.invaderDuoKey;
        const ids = key.split(":");
        const live = hostiles.filter(c => ids.includes(c.id));
        const rated = state.count === 2 && state.duo?.key === key;
        const targets = rated ? state.duo.targets : live.map(pro.outerInvaderDuoStats);
        task.invaderDuoContact ??= Game.time;
        if (!live.length || live.length !== hostiles.length || Game.time - task.invaderDuoContact > 55
            || (!rated && !pro.outerInvaderDuoFightTicks(targets, creep.body, creep.hits))) {
            task.invaderDuoAbandoned = key;
            if (creep.hits < creep.hitsMax) creep.heal(creep);
            return pro.outerRetreatMove(creep, false);
        }
        // 先打最近的：距离相同时优先非 heal 目标（heal 在后），再按 id 稳定排序。
        const statsById = new Map(targets.map(t => [t.id, t]));
        const target = live.slice().sort((a,b) => {
            const range = creep.pos.getRangeTo(a) - creep.pos.getRangeTo(b);
            if (range) return range;
            const heal = (statsById.get(a.id)?.heal || 0) - (statsById.get(b.id)?.heal || 0);
            if (heal) return heal;
            return a.id < b.id ? -1 : 1;
        })[0];
        creep.memory.targetId = target.id;
        if (creep.attack(target) === OK) return; // no self-heal intent may cancel this attack
        if (creep.hits < creep.hitsMax) creep.heal(creep);
        pro.defenseStep(creep, target, 1);
    },
    trySpawnOuterInvaderDuo(roomName, spawnRoom, state) {
        const duo = state.count === 2 && state.duo;
        if (!duo || state.duoSent || Game.time - state.lastSeen > OUTER_INVADER_DUO_INTEL_TTL
            || pro.outerInvaderDuoFighter(roomName,state)) return null;
        const data = Object.values(Memory.rooms[roomName]?.[pro.stationName] || {}).find(e => e?.id);
        if (!data) return null;
        const fullBody = ManagerCreeps.calcBodyPart([[MOVE,11],[ATTACK,10],[HEAL,1]]);
        const capacity = spawnRoom.getEnergyCapacityAvailable?.() ?? spawnRoom.energyCapacityAvailable;
        const fit = global.OuterInvaderPlan?.fitMelee?.(fullBody,capacity,duo.targets);
        const body = fit?.body || fullBody;
        const rounds = fit?.rounds || pro.outerInvaderDuoFightTicks(duo.targets, body.map(type => ({type,hits:100})), body.length * 100);
        const travel = (data.keeperTravelTime || data.pathTime || Game.map.getRoomLinearDistance(spawnRoom.name,roomName) * 50)
            * (fit?.meleeBudget.travelFactor || 1);
        if (!rounds || Game.time + body.length * 3 + travel + rounds + 10 >= duo.until) return null;
        const cost = body.reduce((n,p) => n + BODYPART_COST[p], 0);
        const budget = spawnRoom.currentEnergyAvailable ?? spawnRoom.energyAvailable;
        if (Number.isFinite(capacity) && capacity < cost || !(budget >= cost)) return null;
        const tasks = pro.generatorOuterHarDefenseTask(data,{invaderDuoSpawn:true,invaderDuoKey:duo.key});
        const name = StationHive.trySpawn(spawnRoom,spawnRoom.name,body,"outerHarvestDefenser",tasks);
        if (name) state.duoSent = name;
        return name;
    },
    outerInvaderCount(room) {
        if (!room) return 0;
        let cache = Game._outerInvaderCnt || (Game._outerInvaderCnt = {});
        let hit = cache[room.name];
        if (hit && hit.t === Game.time) return hit.n;
        let hostiles = room.getHostileCreeps ? room.getHostileCreeps() : room.find(FIND_HOSTILE_CREEPS);
        global.OuterInvaderDefense?.observe(room, hostiles);
        let invaders = hostiles.filter(e => e.owner && e.owner.username == "Invader");
        let aggressive = invaders.filter(pro.outerInvaderIsAggressive);
        let n = invaders.length;                 // 总数：双怪判定仍要含 healer
        let threatCount = aggressive.length;     // 只有带攻击部件的才算威胁
        let maxTtl = null;
        for (const invader of invaders) {
            const ttl = Number.isFinite(invader.ticksToLive) && invader.ticksToLive >= 0
                ? invader.ticksToLive : OUTER_INVADER_LIFE_FALLBACK;
            if (maxTtl === null || ttl > maxTtl) maxTtl = ttl;
        }
        // maxTtl 供无视野时的自然死亡推算；没有 TTL 的 NPC 用标准寿命兜底。
        const otherHostiles = hostiles.filter(e=>e.owner?.username!=="Invader"&&pro.outerHostileIsThreat(e)).length;
        // 中九房只有 Source Keeper：它们不是突袭威胁，不能触发外矿撤退闩锁。
        const otherThreats = hostiles.filter(e=>e.owner?.username!=="Invader"&&e.owner?.username!=="Source Keeper"&&pro.outerHostileIsThreat(e)).length;
        const invadersOnly = n > 0 && otherHostiles === 0;
        const duo = invaders.length === 2 && !otherHostiles
            ? pro.outerInvaderDuoIntel(room, invaders) : undefined;
        cache[room.name] = {t: Game.time, n: n, threatCount: threatCount, maxTtl: maxTtl, duo, invadersOnly, otherHostiles, otherThreats};
        // 供无视野时的编制决策使用（有变化或每 50 tick 落一次，避免 Memory 抖动）。
        // n remains the offensive count for legacy callers; profile.n and expiry
        // include passive healers. Don't erase a still-pending sighting on a zero frame.
        let mem = Memory.rooms[room.name] || (Memory.rooms[room.name] = {});
        let seen = mem.outerInvaderSeen;
        const expireAt = maxTtl === null ? undefined : Game.time + maxTtl;
        const retained = !n && ((mem.outerRetreat?.npc && mem.outerRetreat.expireAt > Game.time)
            || ((seen?.profile?.n || seen?.n) > 0 && seen.expireAt > Game.time
                && (mem.outerInvaderClearedAt ?? -Infinity) < seen.t));
        if (!retained && (!seen || seen.n !== threatCount || seen.profile?.n !== n || seen.expireAt !== expireAt
            || Boolean(seen.otherHostiles) !== Boolean(otherHostiles) || Game.time - seen.t >= 50)) {
            // 结构画像：失视野后仍能判断「两只未强化 RA 组合」，选择特化 kiter，
            // 而不是退回近战/22RA 大 squad。
            let profile = {n:invaders.length, ranged:0, attack:0, heal:0, boosted:false};
            for (let invader of invaders) {
                for (let part of (invader.body || [])) {
                    if (!part || part.hits === 0) continue;
                    if (part.boost) profile.boosted = true;
                    if (part.type == RANGED_ATTACK) profile.ranged++;
                    else if (part.type == ATTACK) profile.attack++;
                    else if (part.type == HEAL) profile.heal++;
                }
            }
            mem.outerInvaderSeen = {n:threatCount, t:Game.time, otherHostiles:otherHostiles || undefined,
                maxTtl:maxTtl ?? undefined, expireAt, profile};
        }
        return n;
    },
    /** 当前威胁 Invader 数（只有 heal/无攻击部件的不计）。 */
    outerInvaderThreatCount(room) {
        if (!room) return 0;
        pro.outerInvaderCount(room);
        let hit = Game._outerInvaderCnt && Game._outerInvaderCnt[room.name];
        return hit && Number.isFinite(hit.threatCount) ? hit.threatCount : 0;
    },
    outerRetreatState(roomName) {
        let mem = Memory.rooms && Memory.rooms[roomName];
        let state = mem && mem.outerRetreat;
        if (!state && mem) {
            const seen=mem.outerInvaderSeen;
            const count=seen?.profile?.n || seen?.n;
            // A transit observation can exist without a retreat record. Seed it
            // once using the time of that observation, never the blind current tick.
            if (count>0 && Number.isFinite(seen.t) && (mem.outerInvaderClearedAt ?? -Infinity)<seen.t) {
                const expireAt=Number.isFinite(seen.maxTtl) ? seen.t+seen.maxTtl
                    : seen.expireAt ?? seen.t+OUTER_INVADER_LIFE_FALLBACK;
                if (Game.time<expireAt) state=mem.outerRetreat={npc:true,count,threatCount:seen.n,
                    invadersOnly:!seen.otherHostiles,otherHostiles:seen.otherHostiles||0,
                    tick:seen.t,firstSeen:seen.t,lastSeen:seen.t,expireAt};
                else {
                    if (!seen.otherHostiles && (mem.lastHostileSeen ?? -Infinity)<=seen.t)
                        pro.markOuterInvaderCleared(mem,seen.t);
                    delete seen.expireAt;
                }
            }
        }
        if (!state) return null;
        // Normalize pre-upgrade raids once; their old +30 grace isn't part of
        // the observed Invader lifetime. Keep the non-NPC fallback unchanged.
        if (!state.npc && state.invadersOnly === true && Number.isFinite(state.maxTtl)
            && Number.isFinite(state.lastSeen)) {
            state.npc = true;
            state.expireAt = state.lastSeen + state.maxTtl;
        }
        // 兼容旧状态：没有 expireAt 的按最后目击 + 标准寿命补齐。
        if (!state.expireAt) {
            let lastSeen = state.lastSeen || state.tick || Game.time;
            state.expireAt = lastSeen + OUTER_INVADER_LIFE_FALLBACK + OUTER_INVADER_EXPIRE_MARGIN;
        }
        if (state.npc ? Game.time >= state.expireAt : Game.time > state.expireAt) {
            let coveredAt = Number.isFinite(state.lastSeen) ? state.lastSeen
                : Number.isFinite(state.tick) ? state.tick : null;
            let explicitlyMixed = state.invadersOnly === false
                || (Number.isFinite(state.otherHostiles) && state.otherHostiles > 0);
            // A later generic hostile sighting may be a player/keeper, not an Invader.
            // Never let an old Invader episode clear threat intel newer than its last sighting.
            let newerHostile = Number.isFinite(mem.lastHostileSeen)
                && Number.isFinite(coveredAt) && mem.lastHostileSeen > coveredAt;
            let legacyInvadersOnly = state.invadersOnly === undefined && state.otherHostiles === undefined;
            if (Number.isFinite(coveredAt) && !explicitlyMixed && !newerHostile
                && (state.invadersOnly === true || legacyInvadersOnly)) {
                pro.markOuterInvaderCleared(mem, coveredAt);
            }
            delete mem.outerRetreat;
            if (state.npc && (mem.outerInvaderSeen?.expireAt ?? Infinity) <= state.expireAt)
                delete mem.outerInvaderSeen.expireAt;
            return null;
        }
        return state;
    },
    markOuterInvaderCleared(mem, coveredAt) {
        if (!mem || !Number.isFinite(coveredAt)) return;
        let prev = mem.outerInvaderClearedAt;
        if (!Number.isFinite(prev) || coveredAt > prev) mem.outerInvaderClearedAt = coveredAt;
    },
    clearOuterInvaderRaid(roomName) {
        const mem=Memory.rooms[roomName];
        if (!mem) return;
        const state=mem.outerRetreat;
        // A live player or Keeper is tracked separately and must not be cleared
        // by winning a fight against the NPCs.
        if (state?.npc) delete mem.outerRetreat;
        if (mem.outerInvaderSeen) delete mem.outerInvaderSeen.expireAt;
        pro.markOuterInvaderCleared(mem,Game.time);
    },
    outerRetreatCheck(roomOrName) {
        let rooms = Game.rooms || {};
        let room = typeof roomOrName == "string" ? rooms[roomOrName] : roomOrName;
        let roomName = room ? room.name : roomOrName;
        if (!roomName) return null;
        let mem = Memory.rooms[roomName] || (Memory.rooms[roomName] = {});
        if (room && (typeof room.find==="function" || typeof room.getHostileCreeps==="function")) {
            // Keep the prior observation before outerInvaderCount refreshes its cache entry.
            let previousSeen = mem.outerInvaderSeen;
            let previousLastHostileSeen = mem.lastHostileSeen;
            let total = pro.outerInvaderCount(room);
            let threatCount = pro.outerInvaderThreatCount(room);
            let liveInfo = (Game._outerInvaderCnt && Game._outerInvaderCnt[room.name]) || {};
            // 武装**玩家**爬同样是威胁：原来只有 Invader 的 threatCount 触发撤退，
            // 玩家武装爬只记在 otherHostiles —— 结果 keeper/reserver 看着“无威胁”
            // 直接走进别人的防守爬堆（E46S29 实测被反杀）。
            let otherThreats = Number.isFinite(liveInfo.otherThreats) ? liveInfo.otherThreats
                : Number.isFinite(liveInfo.otherHostiles) ? liveInfo.otherHostiles : 0;
            const prior = total ? mem.outerRetreat : pro.outerRetreatState(roomName);
            const pendingNpc = !total && prior?.npc;
            let effectiveThreat = total + otherThreats;
            if (!effectiveThreat && !pendingNpc) {
                let oldRetreat = mem.outerRetreat;
                let oldSeenTick = previousSeen && previousSeen.n > 0 && Number.isFinite(previousSeen.t)
                    ? previousSeen.t : null;
                let oldRetreatTick = oldRetreat && (Number.isFinite(oldRetreat.lastSeen)
                    ? oldRetreat.lastSeen : Number.isFinite(oldRetreat.tick) ? oldRetreat.tick : null);
                let trace = oldRetreat || oldSeenTick !== null || Number.isFinite(previousLastHostileSeen);
                let latest = Math.max(Number.isFinite(oldSeenTick) ? oldSeenTick : -Infinity,
                    Number.isFinite(oldRetreatTick) ? oldRetreatTick : -Infinity,
                    Number.isFinite(previousLastHostileSeen) ? previousLastHostileSeen : -Infinity);
                let alreadyCovered = Number.isFinite(mem.outerInvaderClearedAt)
                    && mem.outerInvaderClearedAt >= latest;
                if (trace && latest <= Game.time && !alreadyCovered) {
                    pro.markOuterInvaderCleared(mem, Game.time);
                }
            }
            if (pendingNpc) {
                // A single visible zero frame (or no vision) is not a
                // confirmed win. Preserve the original expiry; don't add TTL.
                //
                // 例外（用户 2026-12-06 E54S21）：房间**有视野**、零 Invader、
                // 我方爬就在房里（防守爬清场驻守）且没有 invaderCore/武装玩家
                // —— 这就是亲眼确认的清场。旧逻辑只认 OuterInvaderDefense 的
                // “victorious”（要求 operation 未结束、3 tick 内有接触），
                // operation 以 target-now-kites 之类的非胜利结果收尾时闩锁
                // 要一直挂到 NPC 自然死亡时间，矿工/搬运在门口干等 ~1000 tick。
                let own = pro.defenseAllies(room).filter(c => !c.spawning);
                let core = pro.defenseHostileStructures(room)
                    .some(s => s.structureType === STRUCTURE_INVADER_CORE);
                if (!total && !otherThreats && own.length && !core) {
                    pro.markOuterInvaderCleared(mem,
                        prior.lastSeen ?? prior.tick ?? Game.time);
                    delete mem.outerRetreat;
                    if (mem.outerInvaderSeen) delete mem.outerInvaderSeen.expireAt;
                    return null;
                }
                return prior;
            }
            if (effectiveThreat >= 1) {
                let info = liveInfo;
                let maxTtl = Number.isFinite(info.maxTtl) ? info.maxTtl : OUTER_INVADER_LIFE_FALLBACK;
                let prev = mem.outerRetreat;
                // Avoid rewriting a same-tick state, but always continue through expiry handling.
                if (prev?.tick !== Game.time) {
                    let firstSeen = prev && prev.firstSeen ? prev.firstSeen : Game.time;
                    const otherHostiles = otherThreats;
                    const invadersOnly = total > 0 && !otherHostiles;
                    mem.outerRetreat = {
                        tick: Game.time,
                        count: total + otherHostiles,
                        threatCount: threatCount + otherHostiles,
                        firstSeen: firstSeen,
                        lastSeen: Game.time,
                        maxTtl: maxTtl,
                        npc: total > 0,
                        expireAt: Game.time + maxTtl + (total > 0 ? 0 : OUTER_INVADER_EXPIRE_MARGIN),
                        duo: info.duo,
                        duoSent: info.duo && info.duo.key === prev?.duo?.key ? prev.duoSent : undefined,
                        invadersOnly: invadersOnly,
                        otherHostiles: otherHostiles,
                    };
                }
            } else if (mem.outerRetreat) delete mem.outerRetreat;
        }
        // NPC clearance comes from the defender or the last observed deadline.
        return pro.outerRetreatState(roomName);
    },
    /**
     * 撤退到外矿房**外面 1~2 格**等待，不再跑回 main room 的 storage。
     *
     * 用户 2026-11-28：Invader 出现时外矿爬撤离，但离开矿区房一两格即可，
     * 因为 Invader 一死就要马上回矿；跑回主房既浪费往返，也把车堆到 storage。
     *
     * 矿区内沿缓存路向主房撤，进入相邻房后离开边界两格再待命。
     * 已经更远的爬不折返，避免重复跨房间门口。
     */
    outerRetreatEdgeDistance(pos, mineRoom) {
        if (!pos || !mineRoom || pos.roomName == mineRoom) return -1;
        let exits = Game.map && Game.map.describeExits ? Game.map.describeExits(pos.roomName) : null;
        if (!exits) return -2;
        for (let dir in exits) {
            if (exits[dir] != mineRoom) continue;
            let d = Number(dir);
            if (d == 1) return pos.y;                 // 上方
            if (d == 5) return 49 - pos.y;            // 下方
            if (d == 7) return pos.x;                 // 左侧
            if (d == 3) return 49 - pos.x;            // 右侧
            if (d == 8) return Math.max(pos.x, pos.y); // 左上角
            if (d == 2) return Math.max(49 - pos.x, pos.y);
            if (d == 6) return Math.max(pos.x, 49 - pos.y);
            if (d == 4) return Math.max(49 - pos.x, 49 - pos.y);
        }
        return -2; // 不与该矿区房相邻
    },
    /**
     * 撤退期间允许「已经在矿区外、且正在回主房」的搬运爬继续走完回程。
     *
     * 用户 2026-11-30 shard2/E48S30：两只满载 carrier 被撤退政策钉在矿区
     * 外一格，既不能进矿也不能回主房卸货。撤退只禁止进入被侵矿房，不禁止
     * 回主房；roadDir=1 的返程任务本来就只会往主房走。
     */
    outerCarrierReturningDuringRetreat(creep, task) {
        return !!(creep && task && task.mineRoom && creep.room
            && !pro.outerRetreatState(task.mineRoom)?.npc
            && creep.room.name !== task.mineRoom && task.roadDir !== -1);
    },
    /**
     * 缓存路前方一小段是否有敌对爬。撤退优先走回主房路线，但不能把
     * 「路线」当成无视怪物的安全带（E51S27 曾有 Invader 正站在路线格上）。
     */
    outerRetreatRoadBlocked(creep, data, threats) {
        let path = pro.getOuterRoadPath(data);
        if (!path || !path.length) return true;
        let nearest = pro.nextRoadPathIndex(path, creep.pos);
        if (nearest.dist >= 999) return true;
        let end = Math.min(path.length, nearest.index + OUTER_RETREAT_ROUTE_LOOKAHEAD + 1);
        for (let i = nearest.index; i < end; i++) {
            let point = path[i];
            for (let h of threats) {
                if (!h.pos || h.pos.roomName != point.roomName) continue;
                if (h.pos.getRangeTo(point) <= OUTER_RETREAT_ROUTE_DANGER) return true;
            }
        }
        return false;
    },
    /** 本房所有外矿缓存路上的格子（x:y），用于避开 reserver 站位。 */
    outerRoadTiles(roomName) {
        let tiles = new Set();
        let station = Memory.rooms[roomName] && Memory.rooms[roomName][pro.stationName];
        if (station) {
            for (let id in station) {
                let path = pro.getOuterRoadPath(station[id]);
                for (let p of path || []) {
                    if (p.roomName == roomName) tiles.add(p.x + ":" + p.y);
                }
            }
        }
        let mineralStation = global.StationMineral && Memory.rooms[roomName]
            && Memory.rooms[roomName][StationMineral.stationName];
        if (mineralStation) {
            for (let id in mineralStation) {
                let path = pro.getOuterRoadPath(mineralStation[id]);
                for (let p of path || []) {
                    if (p.roomName == roomName) tiles.add(p.x + ":" + p.y);
                }
            }
        }
        return tiles;
    },
    /**
     * reserver 在控制器旁的站位：贴着控制器（range 1），但避开
     * 外矿缓存路上的格子，避免挡住 carrier/keeper 的路线检查。
     * 用户 2026-11-30：E52S29 (4,26) 的 claimer 正好压在外矿路
     * (5,27)→(4,26)→(3,25) 上；控制器旁边有非道路格可用。
     */
    reserveOuterHarStandPos(creep, controller) {
        if (!creep || !creep.pos || !controller || !controller.pos) return null;
        let room = controller.room;
        if (!room) return null;
        let roadTiles = pro.outerRoadTiles(room.name);
        let usable = pos => {
            if (pos.getRangeTo(controller.pos) != 1) return false;
            if (roadTiles.has(pos.x + ":" + pos.y)) return false;
            if (typeof pos.walkable === "function" && !pos.walkable()) return false;
            if (typeof pos.lookFor === "function") {
                let road = pos.lookFor(LOOK_STRUCTURES).some(s => s.structureType == STRUCTURE_ROAD);
                if (road) return false;
            }
            return true;
        };
        let cached = creep.memory && creep.memory.reserveStand;
        if (cached && cached.id === controller.id) {
            let pos = new RoomPosition(cached.x, cached.y, room.name);
            if (usable(pos)) return pos;
        }
        let best, bestScore = Infinity;
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                if (!dx && !dy) continue;
                let x = controller.pos.x + dx, y = controller.pos.y + dy;
                if (x < 1 || x > 48 || y < 1 || y > 48) continue;
                let pos = new RoomPosition(x, y, room.name);
                if (!usable(pos)) continue;
                let score = creep.pos.getRangeTo(pos);
                if (score < bestScore) {
                    bestScore = score;
                    best = pos;
                }
            }
        }
        if (!best) return null;
        if (creep.memory) creep.memory.reserveStand = {id: controller.id, x: best.x, y: best.y};
        return best;
    },
    /**
     * 还在矿区房里、且看得到 Invader 时的撤退出口（用户 2026-11-29）。
     *
     * 旧实现只沿缓存路 `+1`（回主房方向）撤：E51S27 的南矿路线要往北经过
     * x=6,y=11 才出矿房，Invader 恰好站在那，车在「路线→挨打→flee→路线」
     * 之间来回震荡、始终出不去。这里改成为**每条出口边**算一个目标，按
     * 「离 hunter 越远越优先」排序；先走本房边界格，到了边界再跨进相邻房。
     * 调用方逐个尝试，返回第一个有路的出口。
     */
    outerRetreatExitTargets(creep, hunter) {
        if (!creep || !creep.pos || !hunter || !hunter.pos) return null;
        let roomName = creep.pos.roomName;
        let exits = Game.map && Game.map.describeExits ? Game.map.describeExits(roomName) : null;
        if (!exits) return null;
        let targets = [];
        for (let dirKey in exits) {
            let adjacent = exits[dirKey];
            if (!adjacent) continue;
            let dir = Number(dirKey);
            let bx = creep.pos.x, by = creep.pos.y;
            if (dir == 1) by = 0;
            else if (dir == 5) by = 49;
            else if (dir == 7) bx = 0;
            else if (dir == 3) bx = 49;
            else continue; // describeExits 只有四个正方向
            let border = new RoomPosition(bx, by, roomName);
            let dist = Math.max(Math.abs(bx - hunter.pos.x), Math.abs(by - hunter.pos.y));
            targets.push({dir:dir, adjacent:adjacent, border:border, dist:dist});
        }
        targets.sort((a, b) => b.dist - a.dist);
        let result = [];
        for (let t of targets) {
            // 已在本房边界格：直接跨进相邻房；否则先走到这条边的边界格。
            if (creep.pos.x == t.border.x && creep.pos.y == t.border.y) {
                let across;
                if (t.dir == 1) across = new RoomPosition(creep.pos.x, 49, t.adjacent);
                else if (t.dir == 5) across = new RoomPosition(creep.pos.x, 0, t.adjacent);
                else if (t.dir == 7) across = new RoomPosition(49, creep.pos.y, t.adjacent);
                else across = new RoomPosition(0, creep.pos.y, t.adjacent);
                result.push(across);
            }
            result.push(t.border);
        }
        return result.length ? result : null;
    },
    /** 当前房与矿区房相邻的方向（describeExits 的 key）；不相邻返回 null。 */
    outerRetreatMineSide(roomName, mineRoom) {
        let exits = Game.map && Game.map.describeExits ? Game.map.describeExits(roomName) : null;
        if (!exits) return null;
        for (let dir in exits) {
            if (exits[dir] == mineRoom) return Number(dir);
        }
        return null;
    },
    outerRetreatMove(creep, dropEnergy, targetRoom) {
        let task = creep.headTask?.();
        if (targetRoom && !task) task = {roomName:targetRoom};
        if (!task) return;
        let mineRoom = targetRoom || task.mineRoom || task.roomName;
        const stations=Memory.rooms[mineRoom]?.[pro.stationName];
        let data=stations?.[task.stationId || task.id] || Object.values(stations||{}).find(s=>s?.roadPathStr);
        const raid=pro.outerRetreatState(mineRoom);
        if (raid?.npc && creep.memory) creep.memory.outerRaidWaitRoom=mineRoom;
        if (dropEnergy && creep.pos.roomName===mineRoom && creep.store?.[RESOURCE_ENERGY]>0) creep.drop(RESOURCE_ENERGY);

        // 先看当前房里的追兵：已经在待命点但 Invader 追出来时要继续拉开。
        // room.find + 数组 findClosestByRange 只扫一次房；路线安全检查要用全部敌人，
        // 不能只看离自己最近的那只（另一只可能正站在回主房的路线格上）。
        let hostiles = creep.room && creep.room.find
            ? (creep.room.getHostileCreeps?.() ?? creep.room.find(FIND_HOSTILE_CREEPS)).filter(pro.outerHostileIsThreat) : null;
        let hunter = hostiles
            ? creep.pos.findClosestByRange(hostiles)
            : creep.pos.findClosestByRange(FIND_HOSTILE_CREEPS);
        let threats = hostiles || (hunter ? [hunter] : []);
        const {x, y, roomName} = creep.pos;
        const outside = roomName !== mineRoom;

        if (hunter && outside && creep.pos.getRangeTo(hunter) <= 3) {
            let step = PathFinder.search(creep.pos, {pos:hunter.pos, range:8}, {flee:true, maxRooms:1}).path[0];
            if (step && (!outside || (step.x > 0 && step.x < 49 && step.y > 0 && step.y < 49))) {
                return pro.defenseStep(creep, new RoomPosition(step.x, step.y, creep.room.name), 0);
            }
        }
        if (outside) {
            // E41S29 → E42S29：撤退爬待命在 (48,20)/(47,20) 一带，反复挡住
            // 按道路进场的防守爬。待命应离边界至少两格，同时避开交通格。
            let side = pro.outerRetreatMineSide(roomName, mineRoom);
            let edge = side ? pro.outerRetreatEdgeDistance(creep.pos, mineRoom) : -2;
            if (!side || edge < 0) {
                // Already-safe distant workers may stage along their known road.
                // An explicit transit target must stay local and never path into it.
                if (!targetRoom && raid?.npc && data && !creep.fatigue)
                    pro.moveOuterCarrierOnRoad(creep,task,data,-1);
                return;
            }
            if (creep.fatigue) return;
            let holdX = Math.max(1, Math.min(48, x)), holdY = Math.max(1, Math.min(48, y));
            if (side == 1) holdY = 2;        // 矿区在北
            else if (side == 5) holdY = 47;  // 矿区在南
            else if (side == 7) holdX = 2;   // 矿区在西
            else if (side == 3) holdX = 47;  // 矿区在东
            const terrain = Game.map?.getRoomTerrain?.(roomName);
            const local = creep.room;
            const byMine = local && (local._outerRetreatLanes ||= Object.create(null));
            let lanes = byMine?.[mineRoom];
            if (!lanes) {
                lanes = new Set();
                for (const source of Object.values(Memory.rooms[mineRoom]?.[pro.stationName] || {})) {
                    if (!source?.id) continue;
                    for (const p of pro.getOuterRoadPath(source) || [])
                        if (p.roomName === roomName) lanes.add(p.x * 50 + p.y);
                }
                if (byMine) byMine[mineRoom] = lanes;
            }
            const parking = local && (local._outerRetreatParking ||= new Set());
            const structuresAt = (tx, ty) => local?.lookForAt?.(LOOK_STRUCTURES,tx,ty) || [];
            const onLane = (tx, ty, structures) => lanes.has(tx * 50 + ty)
                || structures.some(s => s.structureType === STRUCTURE_ROAD);
            const safeStructures = structures => structures.every(s => s.structureType !== STRUCTURE_CONTAINER
                && pro.outerRoadStructureWalkable(s));
            if (edge >= 2 && edge <= 4) {
                const structures = structuresAt(x,y);
                if (!onLane(x,y,structures) && safeStructures(structures)) return;
            }
            const depth = (tx, ty) => side === 1 ? ty : side === 5 ? 49 - ty : side === 7 ? tx : 49 - tx;
            const options = {range:0, maxRooms:1, maxOps:250, reusePath:4, ignoreCreeps:false};
            let fallback;
            for (const wantedDepth of [2,3,4]) for (let r = 0; r <= 3; r++) {
                for (let tx = Math.max(1, holdX-r); tx <= Math.min(48, holdX+r); tx++) {
                    for (let ty = Math.max(1, holdY-r); ty <= Math.min(48, holdY+r); ty++) {
                        if (Math.max(Math.abs(tx-holdX), Math.abs(ty-holdY)) !== r) continue;
                        const key = tx * 50 + ty, d = depth(tx,ty);
                        if (d !== wantedDepth || (tx === x && ty === y) || parking?.has(key)
                            || terrain?.get(tx,ty) === TERRAIN_MASK_WALL
                            || local?.lookForAt?.(LOOK_CREEPS,tx,ty)?.length) continue;
                        const structures = structuresAt(tx,ty);
                        if (!safeStructures(structures)) continue;
                        if (onLane(tx,ty,structures)) {
                            // 狭窄通道没有路旁格时，至少进到更深处，不停回门口。
                            if (d > Math.max(edge,2) && (!fallback || d > fallback.d)) fallback = {tx,ty,key,d};
                            continue;
                        }
                        const result = creep.moveTo(new RoomPosition(tx,ty,roomName),options);
                        if (result === ERR_NO_PATH) continue;
                        if (result === OK) parking?.add(key);
                        return result;
                    }
                }
            }
            if (fallback) {
                const result = creep.moveTo(new RoomPosition(fallback.tx,fallback.ty,roomName),options);
                if (result === OK) parking?.add(fallback.key);
                return result;
            }
            return; // do not fall back across the border
        }

        // 还在矿区房内：**先走缓存路回主房，路线前方有怪才换出口**。
        //
        // 用户 2026-11-30 E48S29：旧逻辑按「离 hunter 最远的边界」出口，
        // 从东侧矿区往北/西横穿，反而扎进 (34,31) 的怪群；实际应沿缓存路
        // 向南进 E48S30。只有 hunter 已经贴近（≤FLEE_RANGE）或路线前方
        // LOOKAHEAD 段有敌对爬时，才退回「最远边界」的应急出口。
        if (!outside && hunter) {
            if (creep.pos.getRangeTo(hunter.pos) > OUTER_KEEPER_FLEE_RANGE
                && data && !pro.outerRetreatRoadBlocked(creep, data, threats)) {
                if (pro.moveOuterCarrierOnRoad(creep, task, data, 1)) return;
            }
            let exits = pro.outerRetreatExitTargets(creep, hunter);
            if (exits) {
                for (let target of exits) {
                    let code = creep.moveTo(target, {range:0, maxRooms:2, reusePath:4});
                    if (typeof ERR_NO_PATH == "undefined" || code !== ERR_NO_PATH) return code;
                }
            }
        }

        // 仍在矿区房内（或看不到 hunter）：沿缓存路 +1 往主房方向撤离。
        if (pro.moveOuterCarrierOnRoad(creep, task, data, 1)) return;
        // 兜底：缓存路不可用时仍先离开矿区房；跨房 moveTo 支持。
        let home = creep.memory?.roomName || pro.outerHomeRoom(mineRoom);
        if (home && home != creep.pos.roomName) {
            return creep.moveTo(new RoomPosition(25, 25, home));
        }
        if (hunter) {
            let step = PathFinder.search(creep.pos, {pos:hunter.pos, range:8}, {flee:true, maxRooms:1}).path[0];
            if (step) return pro.defenseStep(creep, new RoomPosition(step.x, step.y, creep.room.name), 0);
        }
    },
    /** 外矿房对应的主房：读放在该矿区、名字为 har_<home> 的旗。 */
    outerHomeRoom(mineRoom) {
        for (let name in Game.flags) {
            let flag = Game.flags[name];
            if (flag.pos.roomName == mineRoom && name.indexOf("har_") == 0) {
                let home = flag.memory?.spawnRoom || name.slice(4).split("_")[0];
                if (home) return home;
            }
        }
        return null;
    },
    /**
     * 这个路点格是不是被**别的爬**占着（典型：keeper 站在容器格上挖矿）。
     *
     * 缓存路是从**矿区容器格**开始寻路的，所以 `path[0]` 经常就是容器本身；
     * 而 keeper 的岗位恰恰是容器格（`harvestEnergyOuterKeeper` 站桩挖矿），
     * 于是「路点」与「永久占位」是同一个格子。`creep.moveTo(point, {range:0})`
     * 在这种情况下返回 OK、但引擎会把「走进被占格」这一步静默取消 —— 车看起来
     * 每 tick 都在走，实际一格没动（与 0.78.224 的裸 move 完全同病）。
     * 只能靠 `outerRoadStuck` 攒到 25 才由「作废整条共享路线 + 原生 moveTo」脱身。
     */
    outerRoadPointOccupied(creep, point) {
        if (!point || point.roomName != creep.pos.roomName) return false;
        let room = creep.room;
        if (!room || !room.lookForAt) return false;
        let there = room.lookForAt(LOOK_CREEPS, point.x, point.y) || [];
        return there.some(c => c && c.name != creep.name);
    },
    /**
     * 沿路线跳过被别的爬占住的连续路点，返回新的 index。
     * 越界或连跳 `maxSteps` 格都还占着 ⇒ 返回 -1（调用方自己决定兜底方式）。
     */
    skipOccupiedRoadPoint(path, index, direction, creep, maxSteps) {
        for (let step = 1; step <= (maxSteps || 1); step++) {
            let skip = index + step * direction;
            if (skip < 0 || skip >= path.length) return -1;
            if (pro.outerRoadPointOccupied(creep, path[skip])) continue;
            return skip;
        }
        return -1;
    },
    /**
     * Advance a normal outer carrier one waypoint along its cached road.
     * `direction` is +1 for mine -> Storage and -1 for Storage -> mine.
     * Returns false only when the cache cannot be used, allowing the caller
     * to take one native-path fallback and trigger a later route rebuild.
     */
    /** 外矿路上的「下一房」缓存（Game 每 tick 重建，天然按 tick 失效）。 */
    outerNextRoomToward(fromRoom, toRoom) {
        if (!fromRoom || !toRoom || fromRoom === toRoom) return null;
        // Only static map topology. Check Invaders and retreat orders live.
        const cache = pro._outerHops ||= new Map();
        const key = fromRoom + ">" + toRoom;
        const hit = cache.get(key);
        if (hit && Game.time < hit.until) return hit.next;
        let route = Game.map && Game.map.findRoute ? Game.map.findRoute(fromRoom, toRoom) : null;
        let next = route && route !== ERR_NO_PATH && route.length ? route[0].room : null;
        if (cache.size >= 256 && !hit) cache.delete(cache.keys().next().value);
        cache.set(key, {next, until:Game.time + (next ? 50 : 1)});
        return next;
    },
    /** 战斗爬（防守/清怪）不拦：它们就是去处理敌人的。 */
    outerTransitExempt(creep) {
        return !!(creep && creep.getActiveBodyparts
            && (creep.getActiveBodyparts(ATTACK) > 0 || creep.getActiveBodyparts(RANGED_ATTACK) > 0));
    },
    /**
     * 途经房当前是否有 Invader 威胁（用户 2026-12-03）：
     *   「外矿房间必经之路上存在 invader 时也不要进入该房间」。
     * 有视野按活体武装 Invader 判并顺手把情报落盘（outerInvaderSeen 含
     * expireAt，失视野后可继续拦截）；无视野按同源情报的 TTL 到期推算。
     */
    outerTransitThreat(roomName) {
        if (!roomName) return false;
        let room = Game.rooms && Game.rooms[roomName];
        if (room?.controller?.my) return false;
        if (room) {
            // Observe the raid without changing player/SK transit policy.
            if (pro.outerInvaderCount(room)>0) return !!pro.outerRetreatCheck(roomName)?.npc;
            return !!pro.outerRetreatState(roomName)?.npc;
        }
        let state = pro.outerRetreatState(roomName);
        if (state) return state.npc || (state.threatCount || state.count || 0) > 0;
        let mem = Memory.rooms && Memory.rooms[roomName];
        let seen = mem && mem.outerInvaderSeen;
        if (seen && (seen.profile?.n || seen.n) > 0
            && (mem.outerInvaderClearedAt ?? -Infinity) < (seen.t ?? 0)) {
            if (Number.isFinite(seen.expireAt)) return Game.time < seen.expireAt;
            return Game.time - (Number.isFinite(seen.t) ? seen.t : 0)
                < OUTER_INVADER_LIFE_FALLBACK + OUTER_INVADER_EXPIRE_MARGIN;
        }
        return false;
    },
    /** 停在当前房内、朝危险房出口的边界外等待（不进入该房间）。 */
    outerTransitWait(creep, dangerRoom) {
        if (!pro.outerRetreatMineSide(creep.room?.name,dangerRoom)) return false;
        pro.outerRetreatMove(creep,false,dangerRoom);
        return true;
    },
    /**
     * 已身处危险房（途经房）内：朝主房一侧的边界**退出**，不许继续深入
     * （用户 2026-12-04：清理完成前不要待在危险房里）。
     */
    outerTransitExit(creep, homeRoom) {
        let dir = creep.room && creep.room.findExitTo ? creep.room.findExitTo(homeRoom) : ERR_NO_PATH;
        if (typeof dir !== "number" || dir < 0) return false;
        let exit = creep.pos.findClosestByRange(dir);
        if (!exit) return false;
        let ret = creep.moveTo(exit, {range: 0, reusePath: 0, maxRooms: 1});
        return typeof ERR_NO_PATH == "undefined" || ret !== ERR_NO_PATH;
    },
    /** 民用外矿爬在「不是自己矿房」的 Invader 房里：true（应立刻退出）。 */
    outerTransitInsideDanger(creep, targetRoomName) {
        if (!creep || !creep.room || !creep.pos) return false;
        let here = creep.pos.roomName;
        if (!here || here === targetRoomName) return false;   // 自己矿房由撤退政策处理
        let home = creep.memory && creep.memory.roomName;
        if (!home || home === here) return false;              // 在自己出兵房里不算途经
        return pro.outerTransitThreat(here);
    },
    /**
     * 目标路上（下一房）有 Invader 时接管移动：停在边界外等待；
     * 若已经身处途经危险房内，则朝主房边界退出（不许继续深入）。
     * 返回 true 表示已接管（调用方不要再发起跨房移动）。
     */
    outerTransitHold(creep, toRoomName) {
        if (!creep || !creep.room || !toRoomName || creep.room.name === toRoomName) return false;
        if (pro.outerTransitExempt(creep)) return false;
        if (pro.outerTransitInsideDanger(creep, toRoomName)) {
            pro.outerTransitExit(creep, creep.memory.roomName);
            return true;
        }
        let next = pro.outerNextRoomToward(creep.room.name, toRoomName);
        if (!next || !pro.outerTransitThreat(next)) return false;
        pro.outerTransitWait(creep, next);
        return true;
    },
    moveOuterCarrierOnRoad(creep, task, data, direction) {
        // 途经房情报留档：外矿爬路过时把当前房的 Invader 情况写进
        // outerInvaderSeen（含 expireAt）—— 途经房没有常驻视野，只有靠
        // 路过的爬留档，后面的车（以及失视野后）才能据此在边界外等待。
        if (creep && creep.room && !pro.outerTransitExempt(creep)
            && (creep.room.getHostileCreeps || creep.room.find)) {
            pro.outerTransitThreat(creep.room.name);
        }
        // 已经身处危险的途经房：不要继续沿缓存路深入，先朝主房边界撤出。
        // 旧逻辑只在“下一点房间危险”时等待；一旦从边界挤进来，moveOuterCarrierOnRoad
        // 会继续沿路走，随后撤退逻辑又把它赶回去，形成跨边界反复横跳
        // （实测 shard2_78642330_3 在 E48S29/E48S30 之间）。
        if (task && !pro.outerTransitExempt(creep)
            && pro.outerTransitInsideDanger(creep, task.roomName)) {
            pro.outerTransitExit(creep, creep.memory.roomName);
            return true;
        }
        let path = data && pro.getOuterRoadPath(data);
        if (!path || !path.length) return false;
        let index = task.returnPathIndex;
        if (index == undefined || index < 0 || index >= path.length) {
            let nearest = pro.nextRoadPathIndex(path, creep.pos);
            if (nearest.dist >= 999) return false;
            index = nearest.index;
        }
        let point = path[index];
        let range = point.roomName == creep.pos.roomName
            ? Math.max(Math.abs(point.x - creep.pos.x), Math.abs(point.y - creep.pos.y)) : 999;
        if (range > 1) {
            let nearest = pro.nextRoadPathIndex(path, creep.pos);
            if (nearest.dist >= 999) return false;
            index = nearest.index;
            // 重新定位后必须重算 range：若正好落在路点上（如跨房后到达对面
            // 边界格），需继续推进 index，否则永远停在边界两侧来回横跳
            point = path[index];
            range = point.roomName == creep.pos.roomName
                ? Math.max(Math.abs(point.x - creep.pos.x), Math.abs(point.y - creep.pos.y)) : 999;
        }
        if (range == 0) {
            // ── 走到路线尽头：必须交回调用方的 goTo 兜底（0.78.319）────────────
            // 缓存路的**两端工作格是被故意裁掉的**（`spliceOuterRoadWorkTiles`：
            // 源/容器周围要留给 keeper 站桩），所以 `path[0]` 离卸货口还有 1~2 格，
            // 最后一格历来由调用方的 `if (!moveOuterCarrierOnRoad(...)) goTo(容器)`
            // 兜底（见 `harvestEnergyOuterCarry` 的最终进近分支）。
            //
            // 原来的写法是把 index 夹到 [0, len-1] 后就地 moveToOuterRoadPoint：
            // 车正好站在端点格时 point 就是自己脚下 → 里面 `range == 0` 直接
            // `return OK` → 本函数把「走成功」报给调用方 → 兜底永不触发。
            // 实测 2026-11-24 shard2 E33S29 矿点：4 只空车 + 1 只 keeper 全钉在
            // path[0]=(35,21)（容器在 (35,23)，源满 3,000、容器满 2,000、地面
            // 113 能量 1/tick 衰减），两只车每十几 tick 互换 (35,21)/(36,20)
            // 让「不动」判据也看不见 —— 整个外矿房静默停产。
            //
            // 端点上没有下一格路点 = 这段路已经到头，唯一的出口是原生 goTo
            // （它能让路/对穿/绕一格）。这里 return false 只是「本 tick 不走缓存路」，
            // 不作废共享路线（invalidate 只挂在 NO_PATH 上），下一 tick 照常可用。
            let next = index + (direction == 1 ? 1 : -1);
            if (next < 0 || next >= path.length) return false;
            index = next;
        }
        // ── 路点被别的爬占住：沿路线跳过这一格（0.78.325）────────────────────
        // 车辆停在容器**旁边**（range 1）、而路点就是容器格时，旧代码既不前进
        // 也不跳过，每 tick 往那一格 moveTo：引擎静默取消 → 报 OK 但一格没走。
        // 实测 2026-11-25 shard2 E57S29 两个矿点：4 只满载车轮流卡在
        // `(24,5)→(25,4)` / `(30,20)→(31,21)`（两格都是容器，keeper 站桩），
        // `outerRoadStuck` 一路涨到 19~24，到 25 才作废整条共享路线 + 原生 moveTo
        // 脱身 —— 每趟回程白烧 ~25 tick，还把同矿点所有车共用的缓存路一起删掉。
        // 路点只是路由提示，站在旁边就够（装/卸货都是 range 1），跳一格即可。
        let here = path[index];
        let near = here && here.roomName == creep.pos.roomName
            ? Math.max(Math.abs(here.x - creep.pos.x), Math.abs(here.y - creep.pos.y)) : 999;
        if (here && near <= 1 && pro.outerRoadPointOccupied(creep, here)) {
            // 这一侧已经没有下一格可跳 = 路点就是路线端点：同端点的处理，
            // 交回调用方的 goTo 兜底（原生寻路能绕一格 / 对穿）。
            let skip = pro.skipOccupiedRoadPoint(path, index, direction, creep, 1);
            if (skip < 0) return false;
            index = skip;
        }
        index = Math.max(0, Math.min(index, path.length - 1));
        task.returnPathIndex = index;
        point = path[index];
        // 已经在途经危险房内（不是自己的矿）：朝主房边界退出，不许继续深入
        // （用户 2026-12-04：清理完成前不要待在危险房里）。
        if (!pro.outerTransitExempt(creep) && pro.outerTransitInsideDanger(creep, task.roomName)) {
            pro.outerTransitExit(creep, creep.memory.roomName);
            return true;
        }
        // 途经房有 Invader：不进入该房间，停在边界外等待（用户 2026-12-03）。
        // 战斗爬（防守/清怪）例外 —— 它们必须进去处理敌人。
        if (point.roomName !== creep.pos.roomName && !pro.outerTransitExempt(creep)
            && pro.outerTransitThreat(point.roomName)) {
            pro.outerTransitWait(creep, point.roomName);
            return true;
        }
        let code = pro.moveToOuterRoadPoint(creep, task, point);
        if (code != ERR_NO_PATH && code != ERR_NO_BODYPART) {
            pro.clearOuterRoadPathFail(data);
            return true;
        }
        // 同 harvestEnergyOuterCarryRoadBuilder：单次失败只作废本次移动，
        // 连续失败超过 OUTER_ROAD_FAIL_TOLERANCE 才真的丢掉共享路线
        pro.invalidateOuterRoadPath(data);
        delete task.returnPathIndex;
        return false;
    },
    /**
     * 沿缓存路线走不通时的作废判定（见 OUTER_ROAD_FAIL_TOLERANCE 的说明）。
     * 缓存是同矿点所有爬共用的，一次瞬时的挡路不该把它整份抹掉。
     */
    invalidateOuterRoadPath(data) {
        if (!data || !data.roadPathStr) return;
        if (!data.roadPathFailTick) data.roadPathFailTick = Game.time;
        if (Game.time - data.roadPathFailTick < OUTER_ROAD_FAIL_TOLERANCE) return;
        delete data.roadPathStr;
        delete data.roadPathTick;
        delete data.roadPathFailTick;
        delete data.roadPathError;
    },
    /** 成功沿路线走了一步：清掉失败计时 */
    clearOuterRoadPathFail(data) {
        if (data && data.roadPathFailTick) delete data.roadPathFailTick;
    },
    /**
     * Walk an external route exactly one cached waypoint at a time. Both
     * same-room and cross-room steps go through `moveTo` (never a bare
     * `creep.move(dir)` — the engine silently cancels those when the landing
     * tile is occupied, see 0.78.224). A creep displaced from the road
     * force-moves back to its nearest cached point with `moveTo` (a
     * single-step move would be blocked by walls/buildings and get
     * misreported as an invalid path).
     */
    moveToOuterRoadPoint(creep, task, point) {
        let positionKey = creep.pos.roomName + ":" + creep.pos.x + ":" + creep.pos.y;
        let targetKey = point.roomName + ":" + point.x + ":" + point.y;
        // 卡住计数只统计**连续 tick**：上一次调用不在上一 tick（车中途真的挪过、
        // 或被经济 pass 跳过几 tick）就必须重置。
        //
        // 原来只比「同一格 + 同一路点」，隔拍调用照样累加 —— 2026-11-08 实测
        // shard3_84131356_1 在 W26N58(13,0) / W26N59(13,49) 边境来回弹跳约 450 tick，
        // outerRoadStuck 一路涨到 197，越过 OUTER_ROAD_STUCK_INVALIDATE(25) 之后
        // **每次**调用都在下面第一道闸直接 return ERR_NO_PATH ⇒ 调用方每 tick 判
        // 「路线不可达」并作废共享路线、车永久退化成原生 goTo，再也走不回缓存路线
        // （闸门自锁，MEMORY 第 3 条）。
        if (task.outerRoadMovePos == positionKey && task.outerRoadMoveTarget == targetKey
            && task.outerRoadStuckTick === Game.time - 1) {
            task.outerRoadStuck = (task.outerRoadStuck || 0) + 1;
        } else {
            task.outerRoadStuck = 0;
        }
        task.outerRoadMovePos = positionKey;
        task.outerRoadMoveTarget = targetKey;
        task.outerRoadStuckTick = Game.time;
        // 同一路点反复无法到达（如路点被建筑永久占据）：返回 ERR_NO_PATH，
        // 让调用方失效缓存路径并触发重算（重算已剔除 storage/terminal 终点）
        // 连续卡住时**先交给移动优化器**，不要死磕裸 creep.move。
        //
        // moveToOuterRoadPoint 沿路点是「一格一格 creep.move(dir)」，完全绕过
        // BetterMove 的交通逻辑（对穿 / 让路 / 绕障）。单格宽的外矿道上只要有
        // 两只爬互相占住对方的下一格，裸 move 就直接被引擎静默取消，谁也过不去。
        // 原来的唯一出路是卡满 10 tick 后返回 ERR_NO_PATH —— 而调用方拿到它
        // 会**删掉整条共享路线缓存**（invalidateOuterRoadPath），于是所有爬一起
        // 退化成原生寻路，路也白修了。一拥堵就更堵，就是这个回路。
        //
        // 现在：卡 OUTER_ROAD_STUCK_FALLBACK 个 tick 就改用 moveTo（仍朝同一路点），
        // 把交通问题交给优化器；只有卡到 OUTER_ROAD_STUCK_INVALIDATE 才认定路线
        // 真的不可达、去重算。
        if (task.outerRoadStuck >= OUTER_ROAD_STUCK_INVALIDATE) {
            // 判一次就够：计数器必须在这里归零。否则它一直 ≥ 阈值，这只爬
            // **永远**不再尝试走缓存路线（每 tick 都在这里 return），而调用方
            // 每 tick 都会 invalidate 共享路线 —— 双向下不来。调用方这一 tick
            // 已经去重算路线，下一轮从 0 重新数即可。
            task.outerRoadStuck = 0;
            return ERR_NO_PATH;
        }
        if (task.outerRoadStuck >= OUTER_ROAD_STUCK_FALLBACK) {
            return creep.moveTo(point, { range: 0, reusePath: 3 });
        }
        if (creep.pos.roomName == point.roomName) {
            let range = creep.pos.getRangeTo(point);
            if (range == 0) return OK;
            if (range == 1) {
                // 这里原来是「creep.move(dir) 试 8 个方向，最后一个 return OK」。
                // 问题：裸 creep.move **在目标格被别的爬占住时会返回 OK，但引擎
                // 会把这次移动静默取消** —— 于是本函数对外报「走成功」，调用方
                // moveOuterCarrierOnRoad 也 return true，可爬一格都没动。
                // 实测 6 只外矿 carrier 全部处于「返回 true 但 pos 不变」，而且
                // 下一格是空的（真正的目标格被同队爬占着）。
                // 裸 move 也做不了对穿/拉人，单格宽单行道上一堵就是死锁。
                // 统一交给 BetterMove 的 moveTo（reusePath 很短，开销可控），
                // 它能做对穿、拉人、绕一格，正是解开这种堵所需的。
                return creep.moveTo(point, { range: 0, reusePath: 3, visualizePathStyle: { stroke: '#fffa00' } });
            }
            // 偏离路径：强行 moveTo 回到最近缓存路点，绕开墙体/建筑
            return creep.moveTo(point, { range: 0, reusePath: 5, visualizePathStyle: { stroke: '#fffa00' } });
        }
        // 跨房：边界格持续向目标房间位移。**不要用裸 move(exit)**（0.78.224，
        // 用户：「外矿 carrier 路被卡了」实测 W26N59 重启时 shard3_84131356_1 在
        // (13,0) 趴了 500+ tick）——落点格被别的爬占住时裸 move 返回 OK 但移动被
        // 引擎静默取消（与上面单格 move 同一个坑），车在出口格一动不动，把
        // reserver/keeper 的必经走廊整个堵死（reserver 84131510_2 卡死计数满格、
        // dontPullMe 拉不动）。改 moveTo(对面路点)：BetterMove 处理落点占用
        // （对穿 / 让位 / 等待）；路点固定朝矿房方向，不会有「退回造成边界来回
        // 弹跳」的旧问题——旧写法注释里担心的两个死法都只属于「退回/等待」型。
        if (creep.pos.isBorder()) {
            return creep.moveTo(point, { reusePath: 3, visualizePathStyle: { stroke: '#fffa00' } });
        }
        return creep.moveTo(point, { range: 0, reusePath: 5, visualizePathStyle: { stroke: '#fffa00' } });
    },
    /** Move exactly from one cached route point to its next point. */
    stepFromOuterRoadPoint(creep, roadPath, index, direction) {
        let next = roadPath[index + direction];
        if (!next) return ERR_NO_PATH;
        if (next.roomName == creep.pos.roomName) {
            // 同 moveToOuterRoadPoint：不用裸 move（目标格被占时它返回 OK 但移动
            // 被静默取消，且无法对穿/拉人），交给 BetterMove。
            return creep.moveTo(next, { range: 0, reusePath: 3 });
        }
        // 跨房同理（0.78.224）：裸 move(exit) 的落点格被占时被引擎静默取消——
        // 一趴几百 tick 堵走廊。moveTo(下一路点) 让 BetterMove 处理落点占用。
        return creep.moveTo(next, { reusePath: 3 });
    },
    /**
     * Return the closest route-bound road construction site in the creep's
     * current room. Scanning the room's small site list is much cheaper than
     * PathFinder and avoids selecting a site behind an unseen room border.
     */
    nearestOuterRoadSite(roadPath, pos) {
        let room = Game.rooms[pos.roomName];
        if (!room) return undefined;
        const routeIndex = pro.outerRoadRoomIndex(roadPath, pos.roomName)?.last;
        if (!routeIndex) return;
        let best;
        room.find(FIND_MY_CONSTRUCTION_SITES).forEach(site => {
            if (site.structureType != STRUCTURE_ROAD) return;
            // 容器格不需要路（用户 2026-11-29）：容器/容器工地占着的格子上即使
            // 残留修路工地也不接活，让既有旧路（若有）自然衰减。
            const index = routeIndex.get(site.pos.x * 50 + site.pos.y);
            if (index === undefined || pro.outerRoadContainerTile(room, site.pos.x, site.pos.y)) return;
            let range = pos.getRangeTo(site);
            if (!best || range < best.range || (range == best.range && index < best.index)) {
                best = { site: site, index: index, range: range };
            }
        });
        return best;
    },
    /** 矿区目标（修路端点）：容器优先，否则源点 */
    getOuterMineTarget(data) {
        let container = Game.getObjectById(data.container);
        return container ? container : new RoomPosition(data.x, data.y, data.roomName);
    },
    /**
     * 外矿道路是否完整：路径上每个可修路的位置都有一格**血量够**的 road
     *（低于 OUTER_ROAD_KEEP_HITS 视为未完成，提前派修路爬补，见该常量的说明）。
     * 每 10 tick 检查一次并缓存；force 强制刷新；有房间不可见时视为未完成（不搬运）。
     */
    outerRoadComplete(data, force) {
        if (!force && data.roadCompleteTick && Game.time - data.roadCompleteTick < 10) return data.roadComplete;
        data.roadCompleteTick = Game.time;
        let path = pro.getOuterRoadPath(data);
        if (!path || !path.length) { data.roadComplete = false; return false; }
        const homeName=data.pathOriginRoom || path[path.length-1].roomName;
        let routeTiles;
        for (let p of path) {
            // 房间边界格（x/y=0/49）在 Screeps 里不能放任何建筑，永远不可能有路。
            // 不跳过它们 complete 永远为假：实测 W34N55/W35N55 六条外矿路线每条
            // 都卡在 2-4 个边界格上（W34N55:49,19 / W33N55:0,19 这类配对），
            // 系统因此一直补 WORK 型修路 carrier、修路爬永远跑 keepBuilding
            // —— 把运力白白换成了修不了的"缺口"。
            if (p.x == 0 || p.x == 49 || p.y == 0 || p.y == 49) continue;
            let room = Game.rooms[p.roomName];
            if (!room) {
                // **没视野 ≠ 路没了**。原来一律判「未完成」，于是外矿一失视野
                // （搬运爬死光/防守爬还在路上时很常见）系统就持续补 WORK 型修路爬，
                // 修路爬反复 keepBuilding 掉头，而掉头目标在无视野时是
                // RoomPosition，还会连带抛 `UtilsTask.task: invalid target`
                // （实测 shard3_83436569_2 每 tick 抛一次）。盲飞期间沿用上一次的
                // 判定：只有**亲眼看到**缺路/烂路才算未完成。10 tick 的缓存
                // （函数开头已写 roadCompleteTick）保证不会每 tick 重扫。
                return data.roadComplete === undefined ? true : data.roadComplete;
            }
            let structures = room.lookForAt(LOOK_STRUCTURES, p.x, p.y);
            // 容器格不要求路（用户 2026-11-29）：容器/容器工地占着的格子即使还留着
            // 历史道路，也不按血量判定、不修 —— 让它自然衰减。否则旧路掉到 50% 以下
            // 会把整条路线永远判成「未完成」，系统持续补修路爬，修路爬每趟都跑到
            // 同一个容器格上"修路"。
            if (pro.outerRoadContainerTile(room, p.x, p.y)) continue;
            let road = structures.find(s => s.structureType == STRUCTURE_ROAD);
            // 有路也要看血量：崩到 OUTER_ROAD_KEEP_HITS 以下就算未完成，让修路爬
            // 提前补回来，而不是等它烂到 0 消失（那时这一格是真的"没有路"）。
            if (road && road.hits >= road.hitsMax * OUTER_ROAD_KEEP_HITS) continue; // 已有健康的路
            if (road) { data.roadComplete = false; return false; }
            // 容器在上面已跳过；单独的己方 rampart 可以叠路，不能算完工。
            if (pro.outerRoadSourceContainerTileSet(room).has(p.x + ":" + p.y)) continue;
            // 蓝图占位格（规划了非路建筑）按设计**永远铺不了路**：
            // placeOuterRoadSites 明确跳过它，这里再把它算成缺口，整条路线就
            // 永久「未完成」—— 实测 shard2 E51S26 (12,19) 是蓝图里的第 3 个
            // spawn（房间 RCL7 只允许 2 个），两条 E51S27 路线因此一直
            // roadComplete=false，系统持续补修路爬去修一个修不了的格子。
            // 爬照常走这格空地，只是没有路；真被建筑占住时由路线校验重算。
            if (pro.roadBlockedByBlueprint(p)) continue;
            // A missing unplanned home shortcut next to the existing road can never
            // get a site by policy. Do not keep the car in repair mode forever. An
            // actual site on the exact route (or a damaged road above) still counts.
            if (p.roomName===homeName && pro.outerRoadCanShareTile(structures)
                && !room.lookForAt(LOOK_CONSTRUCTION_SITES,p.x,p.y).some(s=>s.structureType===STRUCTURE_ROAD)) {
                routeTiles ||= new Set(path.map(q=>q.roomName+":"+q.x+":"+q.y));
                if(pro.outerRoadSkipsHomeShortcut(room,p,routeTiles)) continue;
            }
            data.roadComplete = false;
            return false;
        }
        data.roadComplete = true;
        return true;
    },
    /**
     * 缓存路线上的修路工地数量（修路编制动态平衡的判据，见 trySpawnOuterHarCarrier）。
     * 只数落在路点格上的 road 工地（与 nearestOuterRoadSite 同口径）——房间里
     * 别处的工地不是这条路线的活。默认任一路线房无视野时返回 -1；
     * visibleOnly 只确认眼前有活，不能用它来断定盲区已完工。
     */
    outerRoadSiteCount(data, visibleOnly=false) {
        let path = pro.getOuterRoadPath(data);
        if (!path || !path.length) return -1;
        let routeTiles = {};
        path.forEach(p => {
            (routeTiles[p.roomName] = routeTiles[p.roomName] || {})[p.x + ":" + p.y] = true;
        });
        let cnt = 0;
        for (let roomName in routeTiles) {
            let room = Game.rooms[roomName];
            if (!room) {
                if (!visibleOnly) return -1;
                continue;
            }
            room.find(FIND_MY_CONSTRUCTION_SITES).forEach(site => {
                if (site.structureType != STRUCTURE_ROAD) return;
                if (routeTiles[roomName][site.pos.x + ":" + site.pos.y]) cnt++;
            });
        }
        return cnt;
    },
    /** 蓝图保护：排除冲突建筑。保护用 rampart 可叠加在道路上。 */
    roadBlockedByBlueprint(pos) {
        let room = Game.rooms[pos.roomName];
        if (!room) return false;
        if (pro.outerRoadSourceContainerTileSet(room).has(pos.x + ":" + pos.y)) return true;
        if (!room.memory || !room.memory.structMap) return false;
        if (!room._plannedBlockedSet) {
            room._plannedBlockedSet = new Set();
            for (let type in room.memory.structMap) {
                if (type == 'road' || type == 'container' || type == 'rampart') continue;
                pro.structMapPositions(room.memory.structMap[type]).forEach(p => {
                    room._plannedBlockedSet.add((p.x != undefined ? p.x : p[0]) + ":" + (p.y != undefined ? p.y : p[1]));
                });
            }
        }
        return room._plannedBlockedSet.has(pos.x + ":" + pos.y);
    },
    /** 外矿搬运固定送到主房 Storage。 */
    outerCarryDropOff(home) {
        return home && home.storage;
    },
    /**
     * 外矿车回主房需要多少 tick（装货 TTL 闸用，用户 2026-11-29）。
     * 优先用实测 `pathTime`（keeper 走完整条路的时间，写入端已按路线长度×1.2 封顶）；
     * 缺失时退回缓存路线长度（每格约 1 tick），再退回 300。
     */
    outerCarryReturnTicks(data) {
        let pathTime = Number(data && data.pathTime);
        if (pathTime > 0) return pathTime;
        let path = data && pro.getOuterRoadPath(data);
        return (path && path.length) || 300;
    },
    /**
     * 搬运爬**身边**值得捡的地面掉落能量堆（只挑能量）。
     *
     * 用途见 harvestEnergyOuterCarry：keeper 站在容器上、容器满时溢出的能量全部
     * 掉在容器那一格，而那一格被 keeper 占着，搬运爬只能停在旁边。引擎的 pickup
     * 判定是切比雪夫 ≤1（engine/src/processor/intents/creeps/pickup.js：
     * `Math.abs(target.x - object.x) > 1 || ...`），所以站在旁边就能捡。
     *
     * **范围 1 内不设数量门槛**：它就在身边、不用绕路，捡多少都是净赚；带 500
     * 门槛会让容器边上那些「一点一点溢出来」的小堆永远没人收（容器已满、
     * 别处也收不走）。行进途中不再做 8 格扫描，只捡脚下这一格；本函数只在
     * 容器卸货口使用。取**最大**的一堆：范围 1 内通常只有一堆（容器格），
     * 被挤开时可能有两堆。
     */
    outerCarryNearbyDrop(creep) {
        if (!creep || !creep.pos) return undefined;
        return creep.pos.findInRange(FIND_DROPPED_RESOURCES, 1, {
            filter: e => e.resourceType == RESOURCE_ENERGY && e.amount > 0
        }).maxBy(e => e.amount);
    },
    // Assign by lair -> nearest energy source, never by container position.
    // Room objects expire each tick. Recompute only once, so a dead, loaded
    // or returning hauler cannot leave a persistent reservation behind.
    keeperLootAssignments(room) {
        if (room._keeperLoot) return room._keeperLoot;
        const jobs = room._keeperLoot = new Map();
        const lairs = pro.defenseLairs(room);
        if (!lairs.length) return jobs;
        const tombs = room.find(FIND_TOMBSTONES).filter(t => t.store[RESOURCE_ENERGY] > 0);
        const drops = room.find(FIND_DROPPED_RESOURCES).filter(d => d.resourceType === RESOURCE_ENERGY && d.amount > 0);
        if (!tombs.length && !drops.length) return jobs;
        const sources = room.find(FIND_SOURCES);
        const stations = Memory.rooms[room.name][pro.stationName];
        const threats = pro.defenseHostiles(room).filter(pro.outerHostileIsThreat);
        const carriers = pro.defenseAllies(room).filter(c => !c.spawning
            && c.memory?.tasks?.at(-1)?.taskName === "harvestEnergyOuterCarry"
            && c.store.getFreeCapacity(RESOURCE_ENERGY) > 0 && !c.memory.keeperFleeing
            && !threats.some(h => c.pos.getRangeTo(h.pos) <= OUTER_KEEPER_FLEE_RANGE));
        const nearest = (pos, list) => {
            let best, distance = Infinity;
            for (const obj of list) {
                const range = pos.getRangeTo(obj.pos);
                if (range < distance || (range === distance && obj.id < best.id)) {
                    best = obj;
                    distance = range;
                }
            }
            return best;
        };
        const assignedTiles = new Set();
        const byLair = new Map(lairs.map(l => [l, nearest(l.pos, sources)]));
        // The Keeper name includes the lair id. A ground pile has no owner,
        // so use the closest lair and ignore unrelated distant road spills.
        for (const loot of [...tombs.sort((a,b) => a.ticksToDecay - b.ticksToDecay),
                             ...drops.sort((a,b) => b.amount - a.amount)]) {
            const pos = loot.pos, tile = pos.x * 50 + pos.y;
            if (assignedTiles.has(tile)) continue;
            const origin = loot.creep?.owner?.username === "Source Keeper"
                && lairs.find(l => loot.creep.name === "Keeper" + l.id);
            const lair = origin || nearest(pos, lairs);
            const source = byLair.get(lair);
            const station = source && stations[source.id];
            if (!station || lair.pos.getRangeTo(source.pos) > 6) continue; // mineral-only lair
            const container = station.container && Game.getObjectById(station.container);
            const atDock = container && pos.isNearTo(container.pos);
            if (!origin && !atDock && pos.getRangeTo(lair.pos) > 6) continue;
            if (threats.some(h => pos.getRangeTo(h.pos) <= OUTER_KEEPER_FLEE_RANGE)) continue;
            let best, distance = Infinity;
            for (const c of carriers) {
                const task = c.memory.tasks.at(-1);
                if (jobs.has(c.name) || task.id !== source.id || task.roomName !== room.name) continue;
                const range = c.pos.getRangeTo(pos), walk = Math.max(0, range - 1);
                if (walk && ((!atDock && (container?.store[RESOURCE_ENERGY] || 0) >= 1500)
                    || (loot.store ? loot.store[RESOURCE_ENERGY] : loot.amount) < 100)) continue;
                if (loot.ticksToDecay <= walk || (Number.isFinite(lair.ticksToSpawn) && lair.ticksToSpawn <= walk + 5)
                    || c.ticksToLive < pro.outerCarryReturnTicks(station) + OUTER_CARRIER_LOAD_RETURN_MARGIN + walk) continue;
                if (range < distance || (range === distance && c.name < best.name)) {
                    best = c;
                    distance = range;
                }
            }
            if (best) {
                jobs.set(best.name, loot);
                assignedTiles.add(tile);
            }
        }
        return jobs;
    },
    outerCarryKeeperLoot(creep) {
        const loot = pro.keeperLootAssignments(creep.room).get(creep.name);
        if (!loot) return false;
        if (creep.pos.isNearTo(loot.pos)) {
            return (loot.store ? creep.withdraw(loot, RESOURCE_ENERGY) : creep.pickup(loot)) === OK;
        }
        return creep.moveTo(loot.pos, {range:1, maxRooms:1, reusePath:4}) === OK;
    },
    /**
     * 干涸矿点上「空手等货」的待命格：离容器 2~4 格、**不在矿区路线上**、没人占。
     *
     * 为什么要有这个：外矿的卸货口只有容器的相邻格，而 keeper 必须站**容器那一格**
     * 才能把溢出的能量吃进容器。空车要是堵在卸货口和进门那条单格路上，keeper 就
     * 上不了容器 —— 2026-10-31 W26N59 (29,4) 实测：两只空车在 (28,6)/(27,7) 每 tick
     * 互相对穿（各自的下一格就是对方），keeper 被钉在 (27,8) 561 tick，矿点整条链停摆。
     *
     * 所以等货必须退出「进门路线 + 卸货口」，退到路线外 2~4 格去。容器一旦有货，
     * 调用点（harvestEnergyOuterCarry）下一 tick 就不再判待命，车自然回来装。
     *
     * `roadSet` / `isFree` 由调用方给，函数本身只做几何挑选 —— 便于单测（不需要
     * 造整个房间），也避免在这里每格调一次 walkable（40 格 = 40 次地形+建筑扫描，
     * 这笔开销只该在**重算待命格**时付一次，见 outerCarryHoldOffRoad 的缓存）。
     *
     * @param {RoomPosition} creepPos 当前爬位置（用来挑最近的待命格）
     * @param {RoomPosition} containerPos 卸货容器位置
     * @param {Object} roadSet 形如 {"x,y": true} 的路线格集合，命中即跳过
     * @param {function(number,number):boolean} isFree 该格是否可站（地形/建筑/别的爬）
     * @return {{x:number,y:number,roomName:string}|undefined}
     */
    outerCarryHoldTile(creepPos, containerPos, roadSet, isFree) {
        if (!creepPos || !containerPos) return undefined;
        let best, bestScore = Infinity;
        for (let dx = -4; dx <= 4; dx++) {
            for (let dy = -4; dy <= 4; dy++) {
                let d = Math.max(Math.abs(dx), Math.abs(dy));
                // 1 格内是卸货口，5 格外太远（回来装货要多走一段）
                if (d < 2 || d > 4) continue;
                let x = containerPos.x + dx, y = containerPos.y + dy;
                if (x < 1 || x > 48 || y < 1 || y > 48) continue;
                if (roadSet && roadSet[x + "," + y]) continue;
                if (isFree && !isFree(x, y)) continue;
                // 优先离自己近（少走路），其次偏向 3 格（既不挡门也不至于太远）
                let score = creepPos.getRangeTo(x, y) + Math.abs(d - 3) * 2;
                if (score < bestScore) {
                    bestScore = score;
                    best = { x: x, y: y, roomName: containerPos.roomName };
                }
            }
        }
        return best;
    },
    /**
     * 干涸卸货口上的空车要不要退到路线外待命 —— **纯判据**（只读库存，不移动）。
     *
     * 之所以单独抽出来：这里是「等货」这条路的唯一闸门，而 0.78.163 就栽在闸门上
     * 加了一个永远到不了/永远回不来的时长条件（见调用点的长注释）。判据必须能
     * 单测，且必须**只依赖库存**这两件事：容器里有货就该去装，身上有货就不该退开。
     *
     * 注意不要在这里加「keeper 是否还活着」之类的**派生**条件：keeper 刚死、接班
     * 的还在路上，正是卸货口干涸的原因，用它当闸门等于把需要保护的场景排除掉。
     *
     * @return {boolean} true = 该退到路线外等货
     */
    outerCarryShouldHold(creep, container) {
        if (!creep || !creep.store || !container || !container.store) return false;
        if (container.store[RESOURCE_ENERGY] > 0) return false;   // 卸货口有货：去装
        if (creep.store[RESOURCE_ENERGY] > 0) return false;       // 带半车货的不许退开
        return true;
    },
    /**
     * 两只及以上外矿搬运爬同时盯住同一个 container、且容器能量不够喂饱前面的车时，
     * 返回 true 表示当前爬应当退到路线外待命格让路，杜绝来回换位与堵路。
     *
     * 排序严格单调（防抖、不可能互换）：
     *   1. 已贴身（range <= 1）的优先（正在装货的不赶走）；
     *   2. 身上已有能量多的优先（半车先装满走人，尽快腾位置）；
     *   3. 名字字典序小的优先（稳定全序，绝不来回翻）。
     *
     * 容器能量 > 前序所有车辆剩余容量总和时返回 false，两边正常并行装货、不损失吞吐。
     */
    outerCarryYieldToLoader(creep, container, task) {
        if (!creep || !creep.pos || !creep.room || !creep.store || !container || !container.pos || !container.store) return false;
        if (!task || !task.id || !task.roomName) return false;
        if (typeof FIND_MY_CREEPS === "undefined" || typeof creep.room.find !== "function") return false;
        let containerEnergy = container.store[RESOURCE_ENERGY] || 0;
        let allies = pro.defenseAllies(creep.room) || [];
        let peers = [];
        for (let i = 0; i < allies.length; i++) {
            let c = allies[i];
            if (!c || c.spawning || !c.pos || !c.store || !c.memory) continue;
            let t = typeof c.lastTask === "function" ? c.lastTask()
                : (Array.isArray(c.memory.tasks) ? c.memory.tasks[c.memory.tasks.length - 1] : null);
            if (!t || t.taskName !== "harvestEnergyOuterCarry") continue;
            if (t.id !== task.id || t.roomName !== task.roomName) continue;
            if (c.pos.getRangeTo(container.pos) > 6) continue;
            let free = typeof c.store.getFreeCapacity === "function"
                ? (c.store.getFreeCapacity(RESOURCE_ENERGY) || 0) : 0;
            if (free <= 0) continue;
            peers.push({
                creep: c,
                near: c.pos.getRangeTo(container.pos) <= 1 ? 0 : 1,
                used: c.store[RESOURCE_ENERGY] || 0,
                free: free,
                name: c.name || "",
            });
        }
        if (peers.length < 2) return false;
        peers.sort((a, b) => {
            if (a.near !== b.near) return a.near - b.near;
            if (a.used !== b.used) return b.used - a.used;
            return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
        });
        let reserved = 0;
        for (let i = 0; i < peers.length; i++) {
            if (peers[i].creep === creep) {
                return i > 0 && containerEnergy <= reserved;
            }
            reserved += peers[i].free;
        }
        return false;
    },
    /**
     * 把「等货的空车」挪到 `outerCarryHoldTile` 选出的待命格；已经在待命格就不动。
     *
     * 待命格缓存在 `creep.memory.holdPos`（60 tick 有效）：选格要扫一片区域，
     * 不该每 tick 重算；而 60 tick 刷新一次又能跟上「别人先占了这格」的变化。
     * 返回 false 表示连一格都挑不出来（整片被堵），调用方按原逻辑处理即可。
     *
     * @return {boolean} 是否已经把这只爬安置在路线外
     */
    outerCarryHoldOffRoad(creep, data, container) {
        if (!creep || !creep.pos || !creep.room || !container) return false;
        let here = creep.pos;
        let mem = creep.memory.holdPos;
        // A tile reserved by an approaching carrier is still physically empty.
        // Claim cached and new destinations alike, including during handoffs.
        const holds = creep.room._outerHoldClaims ||= new Map();
        const key = mem && mem.x * 50 + mem.y;
        if (mem && mem.room == here.roomName && Game.time - mem.t < 60
            && Math.max(Math.abs(container.pos.x-mem.x),Math.abs(container.pos.y-mem.y)) <= 4
            && (!holds.has(key) || holds.get(key) === creep.name)) {
            holds.set(key,creep.name);
            if (mem.x == here.x && mem.y == here.y) return true;   // 已经站好了：不再寻路
            creep.moveTo(new RoomPosition(mem.x, mem.y, mem.room), { reusePath: 20 });
            return true;
        }
        // 路线格：keeper 与进出的车都走这一条，待命位必须让开
        let roadSet = {};
        let path = data && pro.getOuterRoadPath(data);
        if (path) {
            for (let i = 0; i < path.length; i++) {
                let q = path[i];
                if (q.roomName == container.pos.roomName) roadSet[q.x + "," + q.y] = true;
            }
        }
        // 占用格：一次区域扫描建集合（别对每个候选格各调一次 lookFor）
        let taken = {};
        let top = Math.max(0, container.pos.y - 4), left = Math.max(0, container.pos.x - 4);
        let bottom = Math.min(49, container.pos.y + 4), right = Math.min(49, container.pos.x + 4);
        creep.room.lookForAtArea(LOOK_CREEPS, top, left, bottom, right, true).forEach(o => {
            if (o.creep && o.creep.name == creep.name) return;      // 自己脚下算空的
            taken[o.x + "," + o.y] = true;
        });
        creep.room.lookForAtArea(LOOK_STRUCTURES, top, left, bottom, right, true).forEach(o => {
            let st = o.structure && o.structure.structureType;
            if (st && OBSTACLE_OBJECT_TYPES.indexOf(st) >= 0) taken[o.x + "," + o.y + "#wall"] = true;
        });
        let terrain = creep.room.getTerrain();
        for (const other of pro.defenseAllies(creep.room)) {
            const p = other.memory?.holdPos;
            if (other !== creep && p?.room === here.roomName && Game.time - p.t < 60)
                taken[p.x + "," + p.y] = true;
        }
        let tile = pro.outerCarryHoldTile(here, container.pos, roadSet, (x, y) =>
            !holds.has(x * 50 + y) && terrain.get(x, y) != TERRAIN_MASK_WALL && !taken[x + "," + y] && !taken[x + "," + y + "#wall"]);
        if (!tile) return false;
        holds.set(tile.x * 50 + tile.y,creep.name);
        creep.memory.holdPos = { x: tile.x, y: tile.y, room: tile.roomName, t: Game.time };
        if (here.x == tile.x && here.y == tile.y) return true;
        creep.moveTo(new RoomPosition(tile.x, tile.y, tile.roomName), { reusePath: 20 });
        return true;
    },
    /**
     * 防守爬的出生任务。
     *
     * `ops` 会把**岗位**一起写进任务里（`defenseGroup` / `defenseLairIds`），
     * 也就是「这只爬负责哪几个窝」——出生时就随任务下达，而不是等运行时
     * `outerDefensePosts` 现场猜。任务里的矿点也换成**离它那组窝最近的矿点**
     * （见 defenseGroupStation），不再一律挂在房里第一个矿点下。
     */
    generatorOuterHarDefenseTask(data, ops) {
        return [
            UtilsTask.taskOutView(data["id"], data["roomName"], data["x"], data["y"], "outerDefense", "registerStationSourcesDefenseOutRoom", ops)
        ]
    },
    /**
     * 返回1-2个 任务，注意！
     * @param roomName
     * @param minEnergy
     * @return {[undefined]}
     */
    generatorCarryEnergyTask(roomName, minEnergy = 1200) {
        let rm = Memory.rooms[roomName.name || roomName];
        let room = Game.rooms[roomName.name || roomName]
        room.used = room.used || {}
        let tasks = [];
        if (rm) {
            // level 8 默认门槛 1600；但调用方显式传了更低门槛（如 hive 满
            // 时抽容器传 300）时以显式参数为准——否则容器 900-1000 能量在
            // level 8 房永远不搬、积压溢出
            if (room.level == 8 && arguments.length < 2) minEnergy = 1600;
            let maxContainerEnergyCnt = 0;
            for (let resm of _.values(rm[pro.stationName])) {
                let container = Game.getObjectById(resm["container"]);
                if (container && container.store[RESOURCE_ENERGY] > maxContainerEnergyCnt)
                    maxContainerEnergyCnt = container.store[RESOURCE_ENERGY]
                if (container && container.store[RESOURCE_ENERGY] > minEnergy && !room.used[container.id]) {
                    tasks.push([UtilsTask.task(container, "carryRes", "registerStationSourcesCarryInRoom", {
                        resType: RESOURCE_ENERGY,
                        // 高级房保留「满装才发车」：容器里刚好一车能量时留给 keeper 当缓冲。
                        // 低级房没有 storage，满装要求会让 carrier 永远等不到（2000 上限的
                        // 容器被 keeper 缓慢填充），hive 因此长期缺能 —— 允许部分装载。
                        requireFullLoad: !!room.storage,
                    })])
                }
            }
        }
        return tasks;
    },
    generatorCarryEnergyFromLinkTask(roomName, minEnergy = 1200) {
        let rm = Memory.rooms[roomName.name || roomName];
        let room = Game.rooms[roomName.name || roomName]
        let tasks = [];
        if (rm) {
            let needCarry = 0;
            for (let resm of _.values(rm[pro.stationName])) {
                let container = Game.getObjectById(resm["container"]);
                let link = Game.getObjectById(resm["link"]);
                let link2 = Game.getObjectById(resm["link2"]);

                if (!needCarry) {
                    needCarry = (container && container.store[RESOURCE_ENERGY]) > ((link && link2 && (link.store.isFull() && link2.store.isFull())) ? 0 : 800)
                }
            }
            let centerLink = rm[StationCarry.stationName] && Game.getObjectById(rm[StationCarry.stationName][STRUCTURE_LINK]);
            if (needCarry && centerLink && !centerLink.store.isEmpty() && !room.used[centerLink.id]) {
                if (room.storage) tasks.push([
                    UtilsTask.task(room.storage, "fillRes", "registerStationSourcesCarryInRoom", { resType: RESOURCE_ENERGY }),
                    UtilsTask.task(centerLink, "carryRes", "registerStationSourcesCarryInRoom", { resType: RESOURCE_ENERGY }),
                ])
                else tasks.push([
                    UtilsTask.task(centerLink, "carryRes", "registerStationSourcesCarryInRoom", { resType: RESOURCE_ENERGY })
                ])
            }
        }
        return tasks;
    },
    generatorReleaseAbleHarTask(data) {
        return [
            UtilsTask.taskOutView(data["id"], data["roomName"], data["x"], data["y"], "harvestEnergy")
        ]
    },
    /**
     * 重复 keeper 清理：正常只留 1 只；换班途中暂留 incumbent + 已接受的接班人，
     * 接班人真正抵达矿点后再退役 incumbent。避免新爬刚孵出/还在路上就把在岗爬杀掉。
     */
    cleanupDuplicateKeepers(roomName) {
        let targetRoomName = roomName.name || roomName;
        let harMemory = Memory.rooms[targetRoomName] && Memory.rooms[targetRoomName][StationSources.stationName];
        if (!harMemory) return;
        _.values(harMemory).forEach(data => {
            // 跳过认领表等辅助字段，只处理真正的挖矿点
            if (!data || typeof data != "object" || !data.id) return;
            let ids = data.creeps || [];
            if (!ids.length) return;
            let alive = [];
            for (let id of ids) {
                let creep = Game.getObjectById(id);
                if (creep && creep.ticksToLive) alive.push(creep);
            }
            if (alive.length > 1) {
                // succession 标记在老 keeper 身上；successorName 精确指向成功孵化请求。
                // 旧版只有 successorSpawned 时，退回到同矿点另一只爬作为接班人候选。
                let incumbent = alive.find(e => e.memory && e.memory.successorSpawned);
                let successor;
                if (incumbent) {
                    let successorName = incumbent.memory.successorName;
                    successor = successorName
                        ? alive.find(e => e !== incumbent && (e.name == successorName || e.id == successorName))
                        : alive.filter(e => e !== incumbent).sort((a, b) => b.ticksToLive - a.ticksToLive)[0];
                }
                if (incumbent && successor) {
                    // 任意 source 邻格都是可工作的矿位。若 incumbent 正站在 container 上，
                    // successor 会先落在另一个 source 邻格；仍应交接，不能要求它先踩上
                    // 被 incumbent 占着的 container，否则两只会永久互相挡位。
                    let source = Game.getObjectById(data.id);
                    let pos = successor.pos;
                    let sourcePos = source && source.pos;
                    let range = pos && sourcePos
                        ? (pos.getRangeTo ? pos.getRangeTo(sourcePos)
                            : Math.max(Math.abs(pos.x - sourcePos.x), Math.abs(pos.y - sourcePos.y)))
                        : Infinity;
                    const successorInRoom = !successor.spawning && successor.ticksToLive > 0
                        && pos && pos.roomName == targetRoomName
                        && sourcePos && sourcePos.roomName == targetRoomName;
                    let successorAtPost = successorInRoom && range <= 1;
                    if (successorInRoom && !successorAtPost && !successor.fatigue && data.container
                        && (successor.getActiveBodyparts?.(MOVE) ?? 1) > 0) {
                        // A narrow mine may have no other source-adjacent
                        // tile. Yield if the successor is one step from the
                        // usable container that only the incumbent blocks.
                        const post = Game.getObjectById(data.container)?.pos;
                        const old = incumbent.pos;
                        successorAtPost = !!(post && old && post.roomName === targetRoomName
                            && old.roomName === targetRoomName && old.x === post.x && old.y === post.y
                            && pos.getRangeTo(post) === 1 && sourcePos.getRangeTo(post) === 1);
                    }
                    let keep = successorAtPost ? [successor] : [incumbent, successor];
                    alive.filter(e => !keep.includes(e)).forEach(e => e.suicide());
                    data.creeps = keep.map(e => e.id);
                    return;
                }
                if (incumbent) {
                    // 接班请求仍在路上、尚未注册到矿点时，保护原岗位；只清掉其它真重复。
                    alive.filter(e => e !== incumbent).forEach(e => e.suicide());
                    data.creeps = [incumbent.id];
                    return;
                }
                // 非接班场景保持原规则：真正的重复只留寿命最长（通常是最新）的那只。
                alive.sort((a, b) => b.ticksToLive - a.ticksToLive);
                alive.slice(1).forEach(e => e.suicide());
            }
            // 只在确实清出死爬时才写回，减少 Memory 抖动
            if (alive.length != ids.length) data["creeps"] = alive.map(e => e.id);
        });
    },
    trySpawnHarKeeper(room) {
        // 清理动作收敛到 trySpawnOuterHarKeeper 内部，避免同一 room 的
        // economy pass 重复执行两次 cleanupDuplicateKeepers。
        pro.trySpawnOuterHarKeeper(room.name, room);
    },
    /**
     * 主房矿点补员暂停机制已于 2026-10-25 按用户指令**永久关闭**：
     * 「keeper 永远生成，power 看能量多就烧」——富余能量的出路是
     * 消耗（烧 power：tryProcessPower 的 per-room `energy >= 10 万`
     * 闸门就是"能量多才烧"）和市场售卖，而不是停挖。
     *
     * 历史背景（原机制，保留供回溯）：storage ≥ 20 万时暂停本房补员、
     * keeper 自然退役省 spawn/CPU，滞回到 15 万以下恢复。实测副作用：
     * 房间卡在 15-20 万滞回带里长期无 keeper（W31N55 等 6 房），
     * 挖矿收入归零。
     */
    homeMiningPaused(room) {
        // 恒 false；顺带清掉历史滞回标记（不影响行为，只清内存）。
        if (room && room.memory) delete room.memory.miningPaused;
        return false;
    },
    trySpawnOuterHarKeeper(roomName, spawnRoom) {
        // The outer strategy still checks the home economy and mine safety
        // before calling this. Here, protect the actual spawn budget rather
        // than delaying an already due replacement until after the gap.
        if (roomName!==spawnRoom.name && pro.outerRetreatCheck?.(roomName)) return;
        pro.cleanupDuplicateKeepers(roomName);
        // 特殊防守房被武装敌人入侵时，暂停 keeper 补员；在岗的按 safeZone 回撤。
        if (global.StationDefense?.civilianSpawnPaused?.(spawnRoom)) return;
        // **不再用 `spawnRoom.spawnFailure` 早返回**（2026-10-30 实测 W26N59：5 只搬运、
        // 0 只 keeper —— 矿房没人挖、容器清零）。这个标记只是「本 tick 有过一次孵化尝试
        // 失败」，本房 keeper 付不起体型 / spawn 正忙都会置真，而 keeper 是外矿**唯一的
        // 能量输入**，用它当闸门就是 10-08 记过的闸门自锁。
        // 真正该判的是「有没有空闲 spawn」，交给下面的 trySpawn 去判（它自己会置位这个标记）。
        // log(roomName,spawnRoom.name)
        const isOutRoom = roomName !== spawnRoom.name;
        const waitingForCarrier = !isOutRoom
            && spawnRoom.creeps("harvestEnergyKeeper").filter(e => e.ticksToLive > 300).length
            && spawnRoom.creeps("carrier").filter(e => e.ticksToLive > 300).length == 0
            // ⚠️ 已经在孵化的搬运爬也算「有搬运」。原判据只数**长大**的（ttl>300），
            // 于是搬运爬换班的那 ~150 tick 里 keepers 的续派被一起挡住 ——
            // 实测 W34N52：carrier=[孵,孵]、keeper ttl=71、carrier(>300)=0 ⇒ 直接 return，
            // 老 keeper 死后要等新搬运爬长大才补 ⇒ 白丢一段挖矿。
            // 与 keeper 自己那条守卫同理：**有一个在路上就够了**。
            && spawnRoom.creeps("carrier", false).filter(e => e.spawning).length == 0;
        // 外矿房刚拿视野、还没跑过 StationSources.update（sim/旗标直连也会这样）时
        // 没有矿点记忆；旧代码会对 undefined 执行 delete[...] 抛 TypeError，
        // 把整轮外矿 exec 打断。
        if (!Memory.rooms[roomName] || !Memory.rooms[roomName][StationSources.stationName]) return;
        delete Memory.rooms[roomName][StationSources.stationName]["undefined"]

        for (let k in Memory.rooms[roomName][StationSources.stationName])
            if (!Memory.rooms[roomName][StationSources.stationName][k]) delete Memory.rooms[roomName][StationSources.stationName][k]

        // 主房节流（见 HOME_MINING_PAUSE_ENERGY）：storage 已经堆到用不完、hive 满、
        // 没有工地时，**本房自己的**矿点暂停补员 —— 在役 keeper 自然老死退役，
        // 一只退役省 0.137 CPU/tick。外矿（roomName != spawnRoom.name）不受影响。
        // 整个循环里所有 data 都属于本房，所以这里直接 return。
        if (roomName == spawnRoom.name && pro.homeMiningPaused(spawnRoom)) return;
        // 缺岗矿点先拿到本房这一轮的孵化机会，之后再按旧矿工的剩余寿命。
        const keepersBySource = new Map();
        for (const creep of spawnRoom.creeps("harvestEnergyKeeper",false)) {
            const task=creep.headTask?.();
            if(!task?.id || task.roomName&&task.roomName!==roomName || creep.lastTask?.()?.taskName==="recycleCreep") continue;
            if(!keepersBySource.has(task.id)) keepersBySource.set(task.id,[]);
            keepersBySource.get(task.id).push(creep);
        }
        const urgency = data => !keepersBySource.has(data.id) ? -1
            : Math.min(...keepersBySource.get(data.id).map(c=>c.ticksToLive??Infinity));
        const mines=_.values(Memory.rooms[roomName][StationSources.stationName]).filter(data=>data?.id)
            .sort((a,b)=>urgency(a)-urgency(b));
        mines.forEach(data => {
            if (!data || typeof data != "object" || !data["id"]) return;
            // 净化被污染的 spawnTime（重复 concat 造成的极端负数会让生爬条件恒真）
            if (!data["spawnTime"] || data["spawnTime"] < -1000 || data["spawnTime"] > Game.time) data["spawnTime"] = Game.time;
            // 防止 spawn 完成/注册前重复补员：spawning creep 也有 memory.tasks，
            // 直接按目标 source id 计数，避免同一矿点一次生 2~3 只 keeper。
            // ⚠️ 守卫**只挡真正的重复**（用户 10-14 定案）：不能一看见「本矿点已经有人」
            // 就 return —— 那条路会把上面精心算出来的提前量整个作废。
            //
            // 原实现是 `spawnRoom.creeps(role, false).filter(...).length > 0 ⇒ return`，
            // 而 `creeps(role, false)` 的 false 表示**不滤掉正在孵化的**（见
            // prototype_room.js:7 的注释）⇒ 老 keeper 还活着时它恒为 1 ⇒ 提前量判据
            // （`Game.time - spawnTime > 1500`，设计上是「老那只死前 pathTime+体型时间-6
            // tick」触发）永远走不到 ⇒ 实际只能等老那只**死掉**才派，断档 = 整个孵化时间
            // （66~99 tick）+ 赶路，而不是设计的 ~6 tick。实测 W33N53 的源因此满仓。
            //
            // 现在改成显式标记：派出接班人时，在在岗那只的 memory 上记
            // `successorSpawned + successorName`。只要这个命名接班人还存在（在孵、
            // 行军或已到矿点），就不再重复派；若它消失则清标记，让 incumbent 可重派。
            // 老那只退役/死亡后，它的标记一并消失，接班人是干净的，下一轮照常触发。
            // Room.creeps is grouped by creep.memory.roomName (the spawn room for this
            // role), not by physical position, so it continues to include remote successors
            // while they travel. Avoid a shard-wide Game.creeps scan inside this source loop.
            const mine = keepersBySource.get(data.id)||[];
            // ① **已经有接班人在孵化** ⇒ 别重复派。
            //    这一条不能省：在岗那只一旦死掉，它的 memory（连同标记）一并消失，
            //    而孵化中的接班人还没打标记 ⇒ 触发条件里 `data.creeps.length == 0`
            //    立刻成立 ⇒ 又派一只（实测 E41S32 2 个源同时有 3 只在孵、W33N55 5 只 keeper）。
            if (mine.some(e => e.spawning)) return;
            // ② 在岗那只已被标记（接班人在路上）⇒ 也别重复派；接班人不在了则下方解标记。
            let markedIncumbents = mine.filter(e => e.memory && e.memory.successorSpawned);
            let successorPending = markedIncumbents.some(inc => {
                let successorName = inc.memory.successorName;
                if (successorName) {
                    // Game.creeps[name] is an O(1) lookup and includes spawning creeps.
                    return !!(Game.creeps && Game.creeps[successorName]);
                }
                // 兼容旧版只有 boolean 标记的 creep。
                return mine.some(e => e !== inc);
            });
            if (successorPending) return;
            // 被接受的接班人已消失（死亡/丢失任务），解除标记以便 incumbent 仍在时重派。
            markedIncumbents.forEach(e => {
                delete e.memory.successorSpawned;
                delete e.memory.successorName;
            });
            // The absence of a carrier can defer opening an additional home
            // source, but must not delay replacing a keeper already on duty.
            const inc = mine[0]; // The spawning guard above already returned.
            if (!inc && waitingForCarrier) return;
            const capacity = spawnRoom.getEnergyCapacityAvailable();
            const capacityBody = StationSources.getHarvesterBodyConfig(capacity, isOutRoom, spawnRoom.level, data);
            if (!capacityBody?.length) return;
            // Use the size of the body we're about to spawn, not the outgoing
            // keeper's body. Keep the actual spawn-energy and defense gates;
            // the home stock reserve must not postpone a due remote handoff
            // until the old keeper dies (the replacement would then spawn anyway).
            const due = inc && inc.ticksToLive <= pro.keeperSuccessionLead(spawnRoom, roomName, data, capacityBody);
            // 体型升级换班（2026-11-18）：历史小体型 keeper（WORK2）原本要等
            // ttl ≤ lead 才换，房间会被 4/tick 的收入锁 20+ 分钟（E51S29）。
            // 在岗 keeper 的 WORK 数低于容量满配、且 hive 付得起满配时立即换班；
            // 接班成功后会在老 keeper 上打 successorSpawned，不会重复派。
            const undersized = !isOutRoom && inc && !due && !waitingForCarrier
                && inc.body.filter(p => p.type === WORK).length < capacityBody.filter(p => p === WORK).length;
            if (due || !inc || undersized) {
                // 正常补员按房间容量取满配；临时 hive 低能量只在 worker + carrier
                // 同时为零时允许缩成当前预算内最大的救急体型（用户 2026-11-26）。
                let budgetLeft = spawnRoom.currentEnergyAvailable;
                if (budgetLeft == undefined) budgetLeft = spawnRoom.getEnergyAvailable
                    ? spawnRoom.getEnergyAvailable() : (spawnRoom.energyAvailable || 0);
                // 接班（在岗 keeper 还在）时按**房间容量**定体型：RCL3 容量 800
                // ⇒ 3 组 = WORK6 + MOVE3 + CARRY1，等 hive 攒够再孵，不再被
                // 当下余额锁成 WORK2 的小体型（E51S29 实测收入被锁死在 4/tick）。
                // 只有「一只 keeper 都没有」的救急场景才按当前能量缩小，
                // 避免断档（见 test/keeper-affordable-body 的零收入现场）。
                // 临时 hive 低能量不再缩体型：只要房里还有 worker 或 carrier，就等满容量。
                // 只有 worker + carrier 同时为零（收入与搬运全断）才允许救急缩体型。
                let depleted = !spawnRoom.creeps("worker", false).length
                    && !spawnRoom.creeps("carrier", false).length;
                let energyBudget;
                if (inc || !depleted) {
                    energyBudget = capacity;
                } else if (!isOutRoom) {
                    energyBudget = Math.min(capacity, budgetLeft);
                } else {
                    energyBudget = Math.min(capacity, Math.max(budgetLeft, 550));
                }
                let harBody = energyBudget === capacity ? capacityBody
                    : StationSources.getHarvesterBodyConfig(energyBudget, isOutRoom, spawnRoom.level, data);
                // 连 1 组（300）都付不起时 getHarvesterBodyConfig 返回**空体型**，
                // spawnCreep([]) 是 ERR_INVALID_ARGS；而它算出来的体型也常比预算贵
                // 一格（循环里多带 1 个 CARRY）—— 两种情况都只会在 trySpawn 里静默
                // 失败并把 spawnFailure 置真、拖累同 tick 后面的 carrier/upgrader：
                // 干脆这一轮不试，等 hive 攒够。
                if (!harBody || !harBody.length) return;
                // 沙盒测试里可能没有 BODYPART_COST（真引擎一定有），缺了就跳过这道判据。
                if (typeof BODYPART_COST != "undefined") {
                    let bodyCost = 0;
                    for (let p of harBody) bodyCost += (BODYPART_COST[p] || 0);
                    if (bodyCost > budgetLeft) return;
                }
                let tasks = (roomName == spawnRoom.name) ? StationSources.generatorHarTask(data) : StationSources.generatorOuterHarTask(data)
                // `trySpawn` 第一行就是 `if (room.spawnFailure) return null`，而那个标记只是
                // 「本 tick 有过一次失败尝试」—— 本房 keeper 付不起 1,800 的体型也会置真，
                // 于是外矿这只更便宜的 keeper 连试都不试（与 carrier 同一处病根，见 2026-10-29）。
                spawnRoom.spawnFailure = false;
                // **只解粘滞标记，绝不清 `currentEnergyAvailable`。**（2026-11-10）
                //
                // 这一行是 2026-10-30（06fc3725）从 carrier 路径照抄的「两个缓存一起清」，
                // 而 2026-11-05（9542722）已经证伪了清预算那半边：`currentEnergyAvailable`
                // 是本 tick 的孵化预算缓存（首个 trySpawn 初始化、每次成功孵化扣减），
                // 而 `room.energyAvailable` 在同一 tick 内**不反映刚花掉的能量**。
                // 清掉它 ⇒ trySpawn 用旧满格值重新初始化 ⇒ 同一 pass 里排在 keeper 后面的
                // 角色（carrier / upgrader 走 `spawnTickBudget = min(energyAvailable,
                // currentEnergyAvailable)`）都按虚高的预算定体型 ⇒ spawnCreep 被引擎以
                // ERR_NOT_ENOUGH_ENERGY 拒绝、spawnFailure 置真 ⇒ 白丢一个 spawn pass。
                // 结论与 station_upgrade.js / strategy_highLevel.js 同一处完全一致。
                let successorName = StationHive.trySpawn(spawnRoom, spawnRoom.name, harBody, "harvestEnergyKeeper", tasks);
                if (successorName) {
                    if (isOutRoom) (spawnRoom._outerKeepersQueued ||= new Set()).add(data.id);
                    // 派成功了才打标记：接班人在路上，其余的在岗爬不用再补
                    mine.forEach(e => {
                        if (e.memory && !e.spawning) {
                            e.memory.successorSpawned = true;
                            if (typeof successorName == "string") e.memory.successorName = successorName;
                        }
                    });
                }
            }
        });
    },
    /**
     * 外矿矿物：容器工地只放**一个**，并派一只带 WORK 的爬去修。
     *
     * 原实现有两个致命问题，合起来让外矿矿物采集完全跑不起来：
     *  1) 没有容器时，对 mineral 周围**每一格非墙格子**都 createConstructionSite。
     *     W34N55 实测一次落下 (42,15)/(43,15)/(43,16) 三个 container 工地（其余 5 格
     *     是墙、正中那格是 mineral 自己），5000×3 的工程量没人修得完，而且
     *     `isNearTo(mineral)` 只随机命中其中一个，另外两个永久占着工地配额。
     *  2) 工地存在时 spawn 的是 "worker" 且 tasks 是**空数组**：在主房出生、没有任何
     *     任务，只会去修主房自己的工地，永远不会走到外矿房。于是矿物容器永远停在
     *     0/5000，而下面矿爬的生出条件又是 `container` 存在 —— 全服 0 只
     *     harvestMineralOuterKeeper 就是这么来的（W34N55 的 35000 H 一直没人动）。
     */
    trySpawnOuterMineralKeeper(roomName, spawnRoom) {
        if (pro.outerRetreatCheck?.(roomName)) return;
        if (global.StationDefense?.civilianSpawnPaused?.(spawnRoom)) return null;
        if (spawnRoom.spawnFailure) return null;
        // 出兵主房能量储备过少 → 整条外矿矿物链暂停（用户 2026-11-29）：
        // 容器工地/建造爬/矿爬/矿物搬运全都不派（外矿房没有 storage，真正出
        // 能量的是主房，见 StationMineral.energyTooLowToMine）。已有矿爬在
        // harvestMineralOuterKeeper 里同样暂停采集，等主房回血或老死退役。
        if (global.StationMineral && global.StationMineral.energyTooLowToMine
            && global.StationMineral.energyTooLowToMine(spawnRoom)) return null;
        let harRoom = Game.rooms[roomName.name || roomName];
        if (!harRoom) return;
        let data = Memory.rooms[roomName] && Memory.rooms[roomName][StationMineral.stationName];
        if (!data || !data["id"]) return;
        /**
            @type {Mineral}
        */
        let mineral = Game.getObjectById(data["id"]);
        if (!mineral) return;
        let container = Game.getObjectById(data["container"]);
        // 容器被拆/过期时把记录清掉，下次重新走建容器流程
        data["container"] = container ? container.id : undefined;
        if (!container) {
            // 矿物链**停用时不在这里立工地**（用户 10-10 指示）。
            // 判据与 strategy_outerHarvest 派发矿物爬那道闸同源：一键暂停开关
            // `Memory.stopOuterMineral`，或这个矿的价值不够（shouldHarvestRemoteMineral）。
            // 停用时顺手**清掉遗留工地**：没人修会一直占着该房的工地配额，
            // 而且矿爬的生出条件正是「container 存在」（见上面的函数注释）——
            // 矿不采了，容器既没用又挡事。
            if (pro.outerMineralOff(harRoom.name)) {
                pro.removeOuterMineralContainerSites(harRoom, mineral, data);
                return;
            }
            let site = pro.ensureOuterMineralContainerSite(harRoom, mineral, data);
            if (site && mineral.mineralAmount > 0) pro.trySpawnOuterMineralContainerBuilder(roomName, spawnRoom, site);
            return;
        }
        if (mineral.mineralAmount > 0) {
            // 原写法 e.headTask().roomName 在爬还在出生时 headTask() 可能为 undefined
            let harCreeps = spawnRoom.creeps("harvestMineralOuterKeeper", false).filter(e => {
                let t = e.headTask && e.headTask();
                return t && t.roomName == harRoom.name;
            });
            if (harCreeps.length == 0) {
                let harBody = pro.getMineralHarvesterBodyConfig(
                    spawnRoom.getEnergyCapacityAvailable(),
                    pro.isKeeperRoom(harRoom, harRoom.name));
                let tasks = pro.generatorOuterMineTask(data);
                StationHive.trySpawn(spawnRoom, spawnRoom.name, harBody, "harvestMineralOuterKeeper", tasks);
            }
            // 采集爬之外还得有搬运，否则 H 只是从矿物搬进了外矿的容器
            pro.trySpawnOuterMineralCarrier(roomName, spawnRoom, data);
        }
    },
    /**
     * 外矿矿物搬运爬。体型纯 CARRY/MOVE：一趟 1250，来回约 160 tick，
     * 约 7.8 H/tick —— 35000 的矿点 28 趟搬完，比让 {CARRY:4} 的采集爬自己
     * 往返（200/趟，1.25 H/tick）快 6 倍。
     */
    trySpawnOuterMineralCarrier(roomName, spawnRoom, data) {
        const role = "outerMineralCarrier";
        let targetName = roomName.name || roomName;
        let carriers = spawnRoom.creeps(role, false).filter(e => {
            let t = e.headTask && e.headTask();
            return t && t.roomName == targetName;
        });
        if (carriers.length) return;
        if (!spawnRoom.storage) return;    // 没有 storage 就没有卸货点
        if (spawnRoom.creeps("harvestMineralOuterKeeper", false).filter(e => {
            let t = e.headTask && e.headTask();
            return t && t.roomName == targetName;
        }).length == 0) return;            // 采集爬不在就先别派搬运，免得空转
        let body = ManagerCreeps.calcBodyPart({ [CARRY]: 25, [MOVE]: 25 });
        if (Utils.getBodyEnergyNeed(body) > spawnRoom.getEnergyCapacityAvailable()) {
            body = ManagerCreeps.calcBodyPart({ [CARRY]: 15, [MOVE]: 15 });
        }
        let tasks = [UtilsTask.taskOutView(data["id"], targetName, data["x"], data["y"],
            "harvestMineralOuterCarry", undefined, { homeRoom: spawnRoom.name })];
        StationHive.trySpawn(spawnRoom, spawnRoom.name, body, role, tasks);
    },
    /**
     * 外矿矿物链是否**已停用**：一键暂停开关 `Memory.stopOuterMineral`，
     * 或这个房不值得采矿（价值过滤 H/X/L）。
     *
     * 判据必须与 `strategy_outerHarvest` 派发矿物爬的那道闸**同源**
     * （那里是 `harRoom && !Memory.stopOuterMineral && shouldHarvestRemoteMineral(...)`），
     * 否则会出现「矿物爬不派、但容器工地照立」的错配。
     */
    outerMineralOff(roomName) {
        if (Memory.stopOuterMineral) return true;
        let S = global.StrategyOuterHarvest;
        if (S && typeof S.shouldHarvestRemoteMineral == "function") {
            return !S.shouldHarvestRemoteMineral(roomName);
        }
        return false;
    },
    /** 清掉 mineral 旁边遗留的容器工地与记录（链停用时用，用户 10-10 指示） */
    removeOuterMineralContainerSites(harRoom, mineral, data) {
        if (!harRoom || !mineral) return;
        harRoom.find(FIND_MY_CONSTRUCTION_SITES)
            .filter(e => e.structureType == STRUCTURE_CONTAINER && e.pos.isNearTo(mineral.pos))
            .forEach(e => e.remove());
        if (data) delete data["containerSite"];
    },
    /**
     * 外矿矿物容器：整房只保留**一个**工地，id 写进 data["containerSite"]。
     *
     * 选格规则（固定顺序，多只爬同时进来也只会选中同一格）：
     *   1. 必须是 mineral 的相邻格（keeper 站上去挖，carrier 贴着取货）
     *   2. 排除墙、排除 mineral 自己那一格（那格只能放 extractor）
     *   3. 候选里挑「周围可走格子最多」的那格，保证 keeper / carrier 站得开
     *   4. 已有 container → 记 id 返回 undefined；已有工地 → 复用，多余的一律清掉
     */
    ensureOuterMineralContainerSite(harRoom, mineral, data) {
        let nearMineral = e => e.pos.isNearTo(mineral.pos);
        let container = harRoom.find(FIND_STRUCTURES)
            .find(e => e.structureType == STRUCTURE_CONTAINER && nearMineral(e));
        if (container) {
            data["container"] = container.id;
            delete data["containerSite"];
            return undefined;
        }
        let sites = harRoom.find(FIND_MY_CONSTRUCTION_SITES)
            .filter(e => e.structureType == STRUCTURE_CONTAINER && nearMineral(e));
        if (sites.length) {
            // 历史遗留的多工地只留一个（留进度最高的），其余清掉
            sites.sort((a, b) => b.progress - a.progress);
            sites.slice(1).forEach(e => e.remove());
            data["containerSite"] = sites[0].id;
            return sites[0];
        }
        let terrain = new Room.Terrain(harRoom.name);
        let candidates = [];
        for (let x = mineral.pos.x - 1; x <= mineral.pos.x + 1; x++) {
            for (let y = mineral.pos.y - 1; y <= mineral.pos.y + 1; y++) {
                if (x == mineral.pos.x && y == mineral.pos.y) continue;   // mineral 自己那格不能盖
                if (x < 1 || x > 48 || y < 1 || y > 48) continue;
                if (terrain.get(x, y) == TERRAIN_MASK_WALL) continue;
                let open = 0;
                for (let dx = -1; dx <= 1; dx++) {
                    for (let dy = -1; dy <= 1; dy++) {
                        if (!dx && !dy) continue;
                        if (terrain.get(x + dx, y + dy) != TERRAIN_MASK_WALL) open++;
                    }
                }
                candidates.push({ x: x, y: y, open: open });
            }
        }
        if (!candidates.length) return undefined;
        candidates.sort((a, b) => b.open - a.open || (a.x - b.x) || (a.y - b.y));
        let pick = candidates[0];
        if (harRoom.createConstructionSite(pick.x, pick.y, STRUCTURE_CONTAINER) != OK) return undefined;
        let site = harRoom.find(FIND_MY_CONSTRUCTION_SITES)
            .find(e => e.structureType == STRUCTURE_CONTAINER && e.pos.x == pick.x && e.pos.y == pick.y);
        if (site) data["containerSite"] = site.id;
        return site;
    },
    /**
     * 派一只带 WORK 的爬去修外矿矿物容器。
     *
     * 任务是一条自循环（见 Creep.prototype.buildOuterMineralContainer）：
     *   能量空了 → 回主房 storage 取（carryRes）→ 回到工地修 → 空了再去取 …
     * 容器建成后走 recycleCreep 回主房回收，不留闲爬。
     *
     * 体型 WORK/CARRY 各半、MOVE 补齐：CARRY 决定一趟能修多少（1 能量 = 1 进度，
     * 5000 的容器要运 5000 能量），MOVE 保证在还没修路的外矿房走得动。
     */
    trySpawnOuterMineralContainerBuilder(roomName, spawnRoom, site) {
        const role = "outerMineralContainerBuilder";
        let targetName = roomName.name || roomName;
        let builders = spawnRoom.creeps(role, false).filter(e => {
            let t = e.headTask && e.headTask();
            return t && t.roomName == targetName;
        });
        if (builders.length) return;
        if (!spawnRoom.storage) return;   // 没有 storage 就没有取能量的地方
        let body = pro.isKeeperRoom(undefined, targetName)
            ? ManagerCreeps.calcBodyPart([[WORK, 12], [CARRY, 13], [MOVE, 25]])
            : ManagerCreeps.calcBodyPart({ [WORK]: 16, [CARRY]: 17, [MOVE]: 17 });
        if (Utils.getBodyEnergyNeed(body) > spawnRoom.getEnergyCapacityAvailable()) {
            body = StationWork.getMiddleLevelWorkerBodyConfig(spawnRoom);
        }
        let tasks = [UtilsTask.taskOutView(site.id, site.pos.roomName, site.pos.x, site.pos.y,
            "buildOuterMineralContainer", undefined, { homeRoom: spawnRoom.name })];
        StationHive.trySpawn(spawnRoom, spawnRoom.name, body, role, tasks);
    },
    /**
     * 外矿搬运爬的全局上限。
     *
     * `Memory.marketSettings.outerCarrierMax` 显式给了正数就听它的；否则按
     * **本房供几个矿点**算：每点 3 只，下限 4。W33N55 供 6 个矿点 → 18。
     *
     * 为什么是 3 而不是需求公式算出来的 2.x：这个上限只是**防跑飞的兜底**
     * （老常数 8 存在的理由），真正的约束是需求公式。实测（10-04，6 个矿点）
     * 各点需求 ≈ 68/42/60/85/81/72 CARRY 部件 = 合计 408 部件 ≈ 12~13 只，
     * 但公式是「还有剩余就再派一只整爬」，每点最多多算一只 → 稳态 16 只。
     * 3×矿点数 = 18 不挡这个稳态，同时把「pathTime 被拥堵抬高 → 正反馈多派」
     * 挡住（需求侧的 effPathTime 本身也已被路线长度 ×1.2 钳住，双保险）。
     * 缺省 8 则是**真的会饿死矿点**：它是按「三矿点 × 2」估的，而一个出兵房
     * 常常供多个外矿房 —— 实测 W35N55 两个矿点的 carryCreeps 全死光、容器堆满、
     * 地面堆到 6000+，总数却卡在 7~8，补员被早返回挡住，永远没人去清。
     * 矿点数按「以本房为主房的外矿路线」数。
     */
    outerCarrierFleetCap(spawnRoom) {
        let knob = Number(Memory.marketSettings && Memory.marketSettings.outerCarrierMax);
        if (knob > 0) return knob;
        if (spawnRoom._outerCarrierFleetCap !== undefined) return spawnRoom._outerCarrierFleetCap;
        let stations = 0;
        for (let roomName in Memory.rooms) {
            if (roomName == spawnRoom.name) continue;
            let stationsMem = Memory.rooms[roomName][pro.stationName];
            if (!stationsMem) continue;
            _.values(stationsMem).forEach(data => {
                if (!data || !data.id || !data.roadPathStr) return;
                let sep = data.roadPathStr.indexOf(";");
                if (sep < 0) return;
                if (data.roadPathStr.slice(0, sep).split(",").indexOf(spawnRoom.name) < 0) return;
                stations++;
            });
        }
        let cap = Math.max(4, stations * 3);
        spawnRoom._outerCarrierFleetCap = cap;      // room 对象每 tick 重建，不需要清
        return cap;
    },
    /**
     * 外矿房里**堆着等运**的能量总量。
     *
     * `roomFilter` 给定时只统计那一个外矿房，否则统计本房主房下的全部外矿房。
     * **必须能按房分开算**：出货的缺口是**分矿点**的，一辆车也只能服务一条路线
     * —— 只按全局总量判，会出现「W34N55 挤了 5 只、W35N55 一只没有，而全局
     * 车数已够」这种分布失衡（2026-10-08 实测：W34N55 3070/5 只，W35N55
     * 6000 容器 + 7105 地面/2 只）。
     *
     * 「以本房为主房」的判据与 outerCarrierFleetCap 一致
     * （roadPathStr 的房间清单含本房）。
     * 容器读的是 `stationSources[*].container` 记的对象 —— 有视野才读得到 store，
     * 没视野自然算 0（保守：退回原来的闸门行为，不会误放行）。
     *
     * 地面掉落只在**容器存量已经不足以说明问题**时才扫：容器满时溢出的那部分全
     * 掉在容器那一格，正常情况下容器存量本身就已经远超判据，不必再多做两次
     * `room.find(FIND_DROPPED_RESOURCES)`（带 filter 的全房扫描不便宜）。
     */
    outerMineEnergyWaiting(spawnRoom, roomFilter) {
        let cacheKey = roomFilter || "*";
        let cache = spawnRoom._outerMineWaiting;
        if (!cache) cache = spawnRoom._outerMineWaiting = {};   // room 对象每 tick 重建
        if (cache[cacheKey] !== undefined) return cache[cacheKey];
        let total = 0;
        let outerRooms = {};
        for (let roomName in Memory.rooms) {
            if (roomName == spawnRoom.name) continue;
            if (roomFilter && roomName != roomFilter) continue;
            let stations = Memory.rooms[roomName][pro.stationName];
            if (!stations) continue;
            _.values(stations).forEach(data => {
                if (!data || !data.id || !data.roadPathStr) return;
                let sep = data.roadPathStr.indexOf(";");
                if (sep < 0) return;
                if (data.roadPathStr.slice(0, sep).split(",").indexOf(spawnRoom.name) < 0) return;
                outerRooms[roomName] = true;
                let container = data[STRUCTURE_CONTAINER] && Game.getObjectById(data[STRUCTURE_CONTAINER]);
                if (container && container.store) total += container.store[RESOURCE_ENERGY] || 0;
            });
        }
        if (total < OUTER_CARRIER_COST) {
            for (let roomName in outerRooms) {
                let room = Game.rooms[roomName];
                if (!room) continue;
                room.find(FIND_DROPPED_RESOURCES, { filter: e => e.resourceType == RESOURCE_ENERGY })
                    .forEach(e => { total += e.amount || 0; });
            }
        }
        cache[cacheKey] = total;
        return total;
    },
    /**
     * **单个矿点**堆着等运的能量（容器 + 容器那一格的掉落）。
     *
     * 补员闸原来用房间口径（`outerMineEnergyWaiting(spawnRoom, targetName)`）：
     * 一个外矿房 2 个矿点时，「本房存货/配额」把两边的货加在一起，而车辆计数
     * 也按房名，于是**一个矿点被塞满、另一个矿点一只车都没有**时判成「够了」。
     *
     * 2026-11-01 实测 W26N59（出兵房 W26N58）：(29,4) 容器 0~16、2 只车围着它转，
     * (27,29) 容器 2000/2000 满 + (28,30) 地面 2,249 且 **+2.3/tick 在涨**、
     * 0 只车；`__outerWhy=starves+quota2>=2` —— 闸门拿对面矿点的 2 只车当「本矿点够了」，
     * 那堆 4.2k 就一直在衰减（分矿点需求公式其实算得对，就是到不了那里）。
     * 与 MEMORY 第 1 条「统计键必须是被服务的对象」同源。
     *
     * 掉落**只认容器那一格**：全房掉落归属不了具体矿点，把两边的货加到一起
     * 又会造出新的偏差（正是这次要修的东西）。容器不可见时退回读 Memory 的坐标。
     */
    outerMineWaitingByMine(spawnRoom, roomName, data) {
        let cache = spawnRoom._outerMineWaitingByMine;
        if (!cache) cache = spawnRoom._outerMineWaitingByMine = {};   // room 对象每 tick 重建
        if (cache[data.id] !== undefined) return cache[data.id];
        let total = 0;
        let container = data[STRUCTURE_CONTAINER] && Game.getObjectById(data[STRUCTURE_CONTAINER]);
        if (container && container.store) total += container.store[RESOURCE_ENERGY] || 0;
        let room = Game.rooms[roomName];
        let x = container ? container.pos.x : data.x;
        let y = container ? container.pos.y : data.y;
        if (room && room.lookForAtArea && x !== undefined && y !== undefined) {
            // 容器满了以后，keeper 采出来的那部分就掉在自己脚下（= 容器那一格），
            // 不把它算进存货，光看容器存量永远等于「刚好一趟」，补员永远停在 1 只。
            room.lookForAtArea(LOOK_RESOURCES, y, x, y, x, true).forEach(e => {
                if (e.resource && e.resource.resourceType == RESOURCE_ENERGY) total += e.resource.amount || 0;
            });
        }
        cache[data.id] = total;
        return total;
    },
    /**
     * Shared body budget used by spawning and its backlog-quota denominator.
     * Normal rooms use full hive capacity. Only when both worker and home-carrier
     * populations are empty do we use the bounded half-hive emergency budget,
     * matching the actual spawn policy.
     */
    outerCarrierSpawnBudget(spawnRoom, spawnAvail) {
        let hiveCap = typeof spawnRoom.getEnergyCapacityAvailable == "function"
            ? spawnRoom.getEnergyCapacityAvailable()
            : (typeof spawnRoom.energyCapacityAvailable == "number" ? spawnRoom.energyCapacityAvailable : 0);
        if (!hiveCap) return 0;
        let depleted = typeof spawnRoom.creeps == "function"
            && !spawnRoom.creeps("worker", false).length
            && !spawnRoom.creeps("carrier", false).length;
        if (!depleted) return hiveCap;
        if (spawnAvail === undefined) {
            let high = global.StrategyHighLevel;
            spawnAvail = high && typeof high.spawnTickBudget == "function"
                ? high.spawnTickBudget(spawnRoom)
                : (spawnRoom.getEnergyAvailable
                    ? spawnRoom.getEnergyAvailable() : (spawnRoom.energyAvailable || 0));
        }
        return Math.min(Math.floor(hiveCap * 0.5), Math.max(spawnAvail, 550));
    },
    /**
     * Nominal per-trip capacity for the body this room can currently spawn.
     * The ordinary maximum is 1,650 (33 CARRY); roads/work bodies carry less.
     */
    outerCarrierTripCapacity(spawnRoom) {
        if (spawnRoom._outerCarrierTripCap !== undefined) return spawnRoom._outerCarrierTripCap;
        let budget = pro.outerCarrierSpawnBudget(spawnRoom);
        // Capacity unknown (VM stub / very early room): retain the nominal full-body fallback.
        if (!budget) { spawnRoom._outerCarrierTripCap = OUTER_CARRIER_TRIP; return OUTER_CARRIER_TRIP; }
        let maxPart = 50;
        let plain = pro.getOuterHarCarrierBodyConfig(budget, maxPart);
        let build = pro.getOuterHarCarrierBuildBodyConfig(budget, maxPart);
        spawnRoom._outerPureCarryParts=plain.filter(p=>p===CARRY).length;
        let carryParts = Math.min(
            spawnRoom._outerPureCarryParts,
            build.filter(p => p == CARRY).length);
        // 一个 CARRY 部件 = CARRY_CAPACITY(50) 能量。
        let cap = Math.min(OUTER_CARRIER_TRIP, Math.max(1, carryParts * 50));
        spawnRoom._outerCarrierTripCap = cap;
        return cap;
    },
    /**
     * 本房当前能孵出的搬运体型有多少个 CARRY 部件（用户 2026-11-29）。
     * 用于按「实际一只车能带多少」折算单矿点最多几只 —— 原来写死 /12，
     * RCL5 的 1,800 容量房实际是 20~24 CARRY，会把上限算大 2~3 倍。
     */
    outerCarrierCarryParts(spawnRoom, pureOnly=false) {
        let trip = pro.outerCarrierTripCapacity(spawnRoom);
        if(pureOnly&&spawnRoom._outerPureCarryParts>0) return spawnRoom._outerPureCarryParts;
        return Math.max(1, Math.round(trip / 50));
    },
    /** 已被标记退役（recycleCreep）的搬运爬：不再计入运力/编制，避免重复退役。 */
    outerCarrierRetiring(creep) {
        return !!(creep && creep.memory && Array.isArray(creep.memory.tasks)
            && creep.memory.tasks.some(t => t && t.taskName == "recycleCreep"));
    },
    outerCarrierCovers(c, pathTime) {
        return c.spawning || !Number.isFinite(c.ticksToLive)
            || c.ticksToLive > (c.body?.length||0)*3 + pathTime + OUTER_CARRIER_PRESPAWN;
    },
    outerCarrierNeedKnown(data) {
        return Number.isFinite(data?.pathTime) && data.pathTime>0 && Number.isFinite(data.carryNeed)
            && data.carryNeed>0 && (!Number.isFinite(data.carryNeedAt) || Game.time-data.carryNeedAt<=300);
    },
    outerCarrierDemand(home,data) {
        const body=pro.getHarvesterBodyConfig(home.getEnergyCapacityAvailable(),true,home.level,data);
        const harvestRate=body.filter(p=>p===WORK).length*HARVEST_POWER;
        const source=Game.getObjectById(data.id);
        if (source && source.energyCapacity>0) data.sourceCap=source.energyCapacity;
        const fallbackCap=Number.isFinite(data.sourceCap)&&data.sourceCap>0
            ? data.sourceCap : (data.keeperSource ? 4000 : 3000);
        const regenRate=(source ? source.energyCapacity : fallbackCap)/SOURCE_REGEN_TICKS;
        const lootBonus=data.keeperSource ? 1.5 : 0;
        const rate=Math.max(1,Math.min(harvestRate,regenRate)||10)+lootBonus;
        // Use the measured loaded-trip time plus a small load/unload turnaround margin.
        const pathTime=Math.max(10,Math.min(data.pathTime||300,400));
        return {carryParts:Math.ceil((pathTime*2+4)*rate/50),pathTime};
    },
    outerCarrierMineHasNoSupply(home, targetName, data) {
        // Only a visible ordinary mine with a usable endpoint can prove that
        // there is nothing to haul. A blind route or a Keeper mine is not dry intel.
        if (targetName===home.name || !Game.rooms[targetName]?.controller) return false;
        const container=data.container && Game.getObjectById(data.container);
        if (!container?.store || container.store[RESOURCE_ENERGY]>0) return false;
        if (home._outerKeepersQueued?.has(data.id)) return false;
        const assigned=c=> {
            const task=c?.headTask?.();
            return task?.id===data.id && task.roomName===targetName
                && c.lastTask?.()?.taskName!=="recycleCreep"
                && (c.spawning || (c.getActiveBodyparts?.(WORK)??c.getPartCnt?.(WORK))>0);
        };
        if (home.creeps("harvestEnergyKeeper",false).some(assigned)
            || data.creeps?.some(id=>assigned(Game.getObjectById(id)))) return false;
        return pro.outerMineWaitingByMine(home,targetName,data)===0;
    },
    /** Count current head assignments, not container registration or just creeps in sight. */
    outerCarrierBoundParts(home, data, except, includeQueued=true) {
        let parts=includeQueued ? home?._outerCarrierQueuedParts?.[data.id]||0 : 0;
        const seen=new Set();
        for (const c of home?.creeps?.("outerHarvestEnergyCarrier",false)||[]) {
            const key=c.id||c.name||c, task=c.headTask?.();
            if(c===except||(except?.id&&c.id===except.id)||seen.has(key)||!task
                ||task.roomName!==data.roomName||task.id!==data.id
                ||pro.outerCarrierRetiring(c)||!pro.outerCarrierCovers(c,data.pathTime)) continue;
            seen.add(key);
            parts+=c.getActiveBodyparts?.(CARRY)??c.getPartCnt(CARRY);
        }
        return parts;
    },
    noteOuterCarrierQueued(home,data,body) {
        home._outerCarriersQueued=(home._outerCarriersQueued||0)+1;
        const parts=home._outerCarrierQueuedParts||=(Object.create(null));
        parts[data.id]=(parts[data.id]||0)+body.filter(p=>p===CARRY).length;
    },
    canRebindOuterCarrier(home, creep, from, to) {
        if(!home||!pro.outerCarrierNeedKnown(from)||!pro.outerCarrierNeedKnown(to)
            ||(from.pathOriginRoom&&from.pathOriginRoom!==home.name)
            ||(to.pathOriginRoom&&to.pathOriginRoom!==home.name)
            ||!(creep.ticksToLive>2*to.pathTime+30)) return false;
        // A full container can be waiting for its own truck already on the road.
        // Never move a truck just because of a temporary load difference.
        return pro.outerCarrierBoundParts(home,to)<to.carryNeed
            && pro.outerCarrierBoundParts(home,from,creep,false)>=from.carryNeed;
    },
    /** Reassign at most one idle home truck before opening any new slots. */
    rebalanceOuterCarriers(home, eligibleRooms) {
        const mines=new Map(), surplus=[];
        const key=(name,id)=>name+":"+id;
        for (const name of new Set(eligibleRooms)) {
            if (!Game.rooms[name]) continue; // never guess the cargo or safety of a blind room
            for (const data of Object.values(Memory.rooms[name]?.[pro.stationName]||{})) {
                if (!data?.id || !data.container || !(data.pathTime>0) || !data.roadPathStr
                    || data.pathOriginRoom&&data.pathOriginRoom!==home.name) continue;
                const container=Game.getObjectById(data.container);
                if (!container?.store) continue;
                const queued=home._outerCarrierQueuedParts?.[data.id]||0;
                const need=pro.outerCarrierNeedKnown(data) ? data.carryNeed : 0;
                mines.set(key(name,data.id),{data,need,parts:0,queued,waiting:container.store[RESOURCE_ENERGY]||0});
            }
        }
        if (mines.size<2) return;
        for (const creep of home.creeps("outerHarvestEnergyCarrier",false)) {
            const task=creep.headTask?.();
            const mine=mines.get(key(task?.roomName,task?.id));
            if (!mine || pro.outerCarrierRetiring(creep)) continue;
            const parts=creep.getActiveBodyparts?.(CARRY)??creep.getPartCnt(CARRY);
            const work=(creep.getActiveBodyparts?.(WORK)??creep.getPartCnt(WORK))>0;
            const counted=pro.outerCarrierCovers(creep,mine.data.pathTime) ? parts : 0;
            mine.parts+=counted;
            if (counted && work) mine.hasBuilder=true;
            if (!parts || creep.spawning || creep.room?.name!==home.name
                || !creep.storeEmpty?.() || creep.lastTask?.()!==task
                || Game.time-(task.rebindAt??-Infinity)<400) continue;
            surplus.push({creep,mine,parts,counted,work});
        }
        if (!surplus.length) return;
        const donors=surplus.filter(({mine,parts,counted})=>mine.need && mine.parts-counted>=mine.need
            && mine.waiting<parts*50);
        if (!donors.length) return;
        const workDonors=donors.filter(({work,mine})=>work
            && (mine.canDonateBuilder??=(pro.outerRoadSiteCount(mine.data)===0 && pro.outerRoadComplete(mine.data))));
        const targets=[...mines.values()].filter(m=>{
            if (!m.waiting) return false;
            m.needsBuilder=!m.queued && workDonors.some(d=>d.mine!==m && m.waiting>=d.parts*50*0.75)
                && !m.hasBuilder && pro.outerRoadSiteCount(m.data,true)>0;
            if (m.needsBuilder && !m.need) m.need=pro.outerCarrierDemand(home,m.data).carryParts;
            return m.parts+m.queued<m.need;
        }).sort((a,b)=>Number(b.needsBuilder)-Number(a.needsBuilder)
            || Number(!b.parts)-Number(!a.parts) || (b.need-b.parts)-(a.need-a.parts) || b.waiting-a.waiting);
        for (const to of targets) {
            const reaches=({creep,mine,parts})=>mine!==to
                && to.waiting>=parts*50*0.75
                && creep.ticksToLive>2*to.data.pathTime+30;
            const from=(to.needsBuilder && workDonors.find(reaches))
                || (pro.outerCarrierNeedKnown(to.data) && donors.find(d=>!d.work && reaches(d)));
            if (!from) continue;
            const tasks=pro.generatorOuterHarCarryTask(to.data);
            tasks[0].rebindAt=Game.time;
            pro.migrateOuterCarrierRegistration(from.mine.data,to.data,from.creep.id);
            from.creep.memory.tasks=tasks;
            from.creep.memory.carryWait=0;
            return from.creep.name;
        }
    },
    /**
     * 外矿有货等着运时，**按存货**该有几只搬运爬 —— 不看主房穷不穷。
     *
     * 这道判据专门用来破 `outerMineStarvesSpawnRoom` 的自锁：那个闸门的输入
     * （主房能量）恰好是外矿搬运爬的产出，车一没就成环 ——
     * 车没了 → 货回不来 → 主房穷 → 闸门恒真 → 永远不出车。
     *   2026-10-04：W33N55 storage 被抽到 0，而 terminal 躺着 9.8 万（别的房送来
     *   的救济），闸门只看 storage → 锁了几千 tick、6 个矿点 0 只搬运爬。
     *   2026-10-07：W33N55 storage 4242 / terminal 48350，但 reserve(50000) 比
     *   carrier 阈值(30000) 还大 → terminal 一分都不算；同一时刻 W34N55 三个容器
     *   2000/2000 全满 + 地面堆 5714、W35N55 三个容器全满且一只爬都没有，
     *   两侧约 1.8 万能量滞留、外矿整条链停摆。
     *
     * 返回值 = 存货能喂饱几只（每只成本 OUTER_CARRIER_COST、一趟最多运 1650），
     * 天然收敛：货清完就归零，**不会把闸门永久架空**。所以只在闸门判真时拿它
     * 当豁免，不用它取代闸门。
     *
     * `roomFilter` 必须按**目标矿房**传（调用点已经有一个 targetName）：
     * 一辆搬运爬只跑一条矿点路线，拿全局配额去比全局车数会把「A 房挤了 5 只、
     * B 房一只没有」判成「够了」。见 outerMineEnergyWaiting 的实测数字。
     */
    outerCarrierBacklogQuota(spawnRoom, roomFilter) {
        let cacheKey = roomFilter || "*";
        let cache = spawnRoom._outerCarrierBacklogQuota;
        if (!cache) cache = spawnRoom._outerCarrierBacklogQuota = {};
        if (cache[cacheKey] !== undefined) return cache[cacheKey];
        // **按「存货 / 一趟运力」算，不是「存货 / 车的造价」。**
        //
        // 原来除的是 `OUTER_CARRIER_COST`(2500) —— 那是**造一只车**的价格，被当成了
        // 「一只车能清掉多少货」。容器存 4,000 时算出来 floor(4000/2500) = **1 只**，
        // 而一只车一趟只运 1,000 左右 ⇒ 一个 2 源矿（20 能量/tick）永远清不完，
        // 配额却把车队封在 1（实测 2026-10-27 W26N59：spawn 空闲、能量满 1800/1800、
        // 容器 2000/2000 + 地面 6,800，就是不孵第二只）。
        // 换算成「一趟运力」后：无货仍为 0（不会把闸门永久架空），4,000 货 ⇒ 4 只。
        // 分母必须用本房按共享预算实际孵得出的体型运力，不能直接用满编常数。
        let quota = Math.floor(pro.outerMineEnergyWaiting(spawnRoom, roomFilter) / pro.outerCarrierTripCapacity(spawnRoom));
        cache[cacheKey] = quota;
        return quota;
    },
    /** 占矿目标房当前是否“被别人占着”（记忆由 trySpawnOuterOccupier 在有视野时刷新）。 */
    outerContested(roomName) {
        let occ = Memory.rooms?.[roomName]?.outerOccupied;
        return !!occ && Game.time - occ.at <= 500;
    },
    /**
     * 占矿爬体型（用户 2026-12-03）：
     *   - 对方无武装：小 A:M 1:1（2~6 对），够杀掉 reserver/矿工即可；
     *   - 对方带 ATTACK/RANGED：AMH 近战，A:M 1:1、HEAL≈A/4，按出兵房容量
     *     与 50 部件上限收缩（不放 TOUGH：用户定稿直接 AMH）。
     */
    occupierBody(capacity, armed) {
        capacity = capacity || 0;
        let pairCost = BODYPART_COST[ATTACK] + BODYPART_COST[MOVE];
        if (!armed) {
            let pairs = Math.max(2, Math.min(6, Math.floor(capacity / pairCost)));
            return ManagerCreeps.calcBodyPart({[MOVE]: pairs, [ATTACK]: pairs});
        }
        let atk = Math.max(2, Math.floor(capacity / pairCost));
        let healOf = n => Math.max(1, Math.ceil(n / 4));
        while (atk > 2 && (atk + healOf(atk) + atk > 50
            || atk * BODYPART_COST[ATTACK] + healOf(atk) * BODYPART_COST[HEAL]
                + atk * BODYPART_COST[MOVE] > capacity)) atk--;
        return ManagerCreeps.calcBodyPart({[ATTACK]: atk, [HEAL]: healOf(atk), [MOVE]: atk});
    },
    /**
     * 占矿（用户 2026-12-03）：Memory.contestRooms[room] 显式开启的矿房，
     * 若被别人 reserved 或有他方采集爬，派一只小 ATTACK 驻守清场，随后
     * 由 reserver 接管控制器；占矿期间 strategy 暂停该矿的 keeper/carrier，
     * 避免替对方喂容器。
     */
    trySpawnOuterOccupier(targetRoomName, spawnRoom) {
        if (!Memory.contestRooms || !Memory.contestRooms[targetRoomName]) return;
        let room = Game.rooms[targetRoomName];
        let mem = Memory.rooms[targetRoomName] || (Memory.rooms[targetRoomName] = {});
        if (room && room.controller && !room.controller.my) {
            let foreignRes = !!room.controller.reservation
                && room.controller.reservation.username != WHO_AM_I;
            let foreignCreeps = room.find(FIND_HOSTILE_CREEPS).filter(c => c.owner
                && c.owner.username !== "Invader" && c.owner.username !== "Source Keeper");
            let armed = foreignCreeps.filter(c => typeof c.getActiveBodyparts === "function"
                ? (c.getActiveBodyparts(ATTACK) > 0 || c.getActiveBodyparts(RANGED_ATTACK) > 0)
                : true).length;
            if (foreignRes || foreignCreeps.length) mem.outerOccupied = {at: Game.time, resv: foreignRes, armed};
            else delete mem.outerOccupied;
        }
        let occ = mem.outerOccupied;
        if (!occ || Game.time - occ.at > 500) return;
        if (spawnRoom.creeps("outerOccupier", false).some(e => {
            let t = e.headTask && e.headTask();
            return t && t.roomName == targetRoomName;
        })) return;
        if (mem.occupierRetryAt && Game.time < mem.occupierRetryAt) return;
        let capacity = spawnRoom.getEnergyCapacityAvailable
            ? spawnRoom.getEnergyCapacityAvailable() : spawnRoom.energyCapacityAvailable;
        let body = pro.occupierBody(capacity, occ.armed > 0);
        let tasks = [UtilsTask.taskOutView(undefined, targetRoomName, 25, 25, "outerOccupy")];
        spawnRoom.spawnFailure = false;
        let name = StationHive.trySpawn(spawnRoom, spawnRoom.name, body, "outerOccupier", tasks);
        if (!name) mem.occupierRetryAt = Game.time + (occ.armed > 0 ? 100 : 50);
        return name;
    },
    /**
     * 外矿保留者（reserver）补员 —— **外矿产量的总开关**。
     *
     * 未保留的控制器让源容量减半（1500 vs 3000，即 5/tick vs 10/tick 的再生），
     * 而保留者本身便宜（RCL5/6 出兵房 3 CLAIM ≈ 1950，每 ~1500 tick 才一只）。
     * 原来它的孵化埋在旗循环深处（strategy_outerHarvest.exec），排在主房全部
     * 经济补员之后 —— 单 spawn 房常年 100% 忙，实测永远抢不到坑
     * （W26N59 `noFreeSpawn` 连续数日，控制器始终裸奔）。
     *
     * 由外矿策略在主房核心和紧急恢复之后、普通外矿工作之前调用；保护
     * 保留换班，同时不让它抢走空矿或满仓矿的唯一 Spawn。
     *
     * 目标侧条件与旗循环老入口一致；两边靠「无在役 reserver」天然去重，
     * 谁先碰到空闲 spawn 都算数。每 pass 最多排一只。
     */
    trySpawnReservers(spawnRoom) {
        let ownSourceCnt = spawnRoom.source ? spawnRoom.source.length : 2;
        if (spawnRoom.creeps("harvestEnergyKeeper", false).length < ownSourceCnt) return;
        if (spawnRoom.spawn && !spawnRoom.spawn.some(e => !e.spawning && e.isActive())) return;
        let flags = ManagerFlags.getFlagsByPrefix("har");
        for (let flag of flags) {
            if (flag.memory.spawnRoom && flag.memory.spawnRoom != spawnRoom.name) continue;
            let targetRoomName = flag.pos.roomName;
            // 用户 2026-11-29：外矿有 Invader 时，除 defenser 外**一只外矿爬都
            // 不再生**（包括 reserver/claimer）。这条高优先级补员绕过
            // strategy_outerHarvest 的撤退 continue，曾在 E51S27 有 Invader 时
            // 仍派 shard2_78439166_2 去 reserve，白跑一趟。
            if (pro.outerRetreatCheck && pro.outerRetreatCheck(targetRoomName)) continue;
            if (global.StrategyOuterHarvest) {
                if (StrategyOuterHarvest.hasStopRemoteFlag(targetRoomName)) continue;
                if (StrategyOuterHarvest.invaderCoreBlocks(targetRoomName)) continue;
            }
            let roomMem = Memory.rooms[targetRoomName];
            if (!roomMem || !roomMem[pro.stationName]) continue;
            // 占矿期对方武装未清：不再新派 reserver，等 occupier 打完再进场。
            let occMem = roomMem.outerOccupied;
            if (occMem && occMem.armed && Game.time - occMem.at <= 500) continue;
            let harRoom = Game.rooms[targetRoomName];
            if (!harRoom || !harRoom.controller || harRoom.controller.my) continue;
            let resv = harRoom.controller.reservation;
            // 自己的保留且余量充足 → 不用管；没有保留 / 快到期 / 别人的保留 → 派
            if (resv && resv.username == WHO_AM_I && resv.ticksToEnd >= 1000) continue;
            let assigned = spawnRoom.creeps("reserver", false).some(e => {
                let t = e.headTask && e.headTask();
                return t && t.roomName == targetRoomName;
            });
            if (assigned) continue;
            let body = pro.getReverserBodyConfig(spawnRoom.getEnergyCapacityAvailable());
            let tasks = [UtilsTask.task(harRoom.controller, "reserveOuterHar")];
            StationHive.trySpawn(spawnRoom, spawnRoom.name, body, "reserver", tasks);
            return;
        }
    },
    /**
     * 外矿 source/mineral container 异物巡检（用户 2026-11-29）。
     *
     * 外矿容器偶尔会混入 boost 化合物等不该存在的资源，占容量后 source 的
     * 能量/矿物就堆不进去。每 OUTER_CONTAINER_CLEAN_INTERVAL tick 扫一次，
     * 用该矿点已在役的空 outer carrier 把非预期资源全部取出，随后按任务栈
     * 回主房 storage/terminal 卸货，再恢复原来的采矿任务。
     * 撤退期直接跳过（Invader 在场不派任何经济爬）。
     */
    cleanDirtyOuterContainers(spawnRoom) {
        if (!spawnRoom || !spawnRoom.memory) return;
        if (spawnRoom.memory.outerContainerCleanAt > Game.time) return;
        spawnRoom.memory.outerContainerCleanAt = Game.time + OUTER_CONTAINER_CLEAN_INTERVAL;
        let home = spawnRoom.storage || spawnRoom.terminal;
        if (!home || !home.store) return;
        let flags = ManagerFlags.getFlagsByPrefix("har");
        for (let flag of flags) {
            if (flag.memory && flag.memory.spawnRoom && flag.memory.spawnRoom != spawnRoom.name) continue;
            let targetName = flag.pos.roomName;
            let room = Game.rooms[targetName];
            if (!room || !room.memory) continue;
            if (pro.outerRetreatCheck && pro.outerRetreatCheck(targetName)) continue;
            let stations = room.memory[pro.stationName];
            if (!stations) continue;
            let expected = {};
            let containers = [];
            for (let sourceId in stations) {
                let data = stations[sourceId] || {};
                if (!data.container) continue;
                expected[data.container] = RESOURCE_ENERGY;
                containers.push(data.container);
            }
            let mineral = global.StationMineral && room.memory[StationMineral.stationName];
            if (mineral && mineral.container && mineral.resType) {
                expected[mineral.container] = mineral.resType;
                containers.push(mineral.container);
            }
            for (let containerId of containers) {
                let container = Game.getObjectById(containerId);
                if (!container || !container.store) continue;
                let exp = expected[containerId];
                let dirty = Object.keys(container.store).filter(r =>
                    r != exp && (container.store[r] || 0) > 0);
                if (!dirty.length) continue;
                let carrier = spawnRoom.creeps("outerHarvestEnergyCarrier", false).find(e => {
                    if (!e.store || e.store.getFreeCapacity() <= 0) return false;
                    return (e.memory.tasks || []).some(t => t && t.roomName == targetName);
                });
                if (!carrier) continue;   // 下次低频巡检再试
                // 栈底放卸货，栈顶放取货：LIFO 先逐个取出，最后回主房卸货。
                let tasks = [];
                for (let resType of dirty) {
                    tasks.push(UtilsTask.task(home, "fillRes", undefined, {resType: resType}));
                }
                for (let resType of dirty) {
                    tasks.push(UtilsTask.task(container, "carryRes", "registerStationCarryDrop", {
                        resType: resType, resCount: container.store[resType],
                    }));
                }
                carrier.addTask(tasks);
                carrier.execLastTask();
            }
        }
    },
    // Resolve the actual dock before buying transport. A long-abandoned
    // container ID can survive until the first miner restores vision.
    outerDockStage(home, name, data, fleet) {
        const room = Game.rooms?.[name];
        if (data.container && Game.getObjectById(data.container)) return "open";
        if (!room) {
            const age = Game.time - data.containerSeen;
            return data.container && age >= 0 && age <= 1500 ? "open" : "wait";
        }
        if (name === home.name || !room.controller || room.controller.owner) return "wait";
        const source = Game.getObjectById(data.id);
        const site = source && pro.outerSourceContainerSite(room,source);
        if (!site || site.progress < site.progressTotal * 0.75 || fleet.some(c => {
            const t=c.headTask?.();
            return t?.roomName===name && t.id===data.id;
        })) return "wait";
        const miner = room.find(FIND_MY_CREEPS).find(c => c.memory?.role==="harvestEnergyKeeper"
            && c.headTask()?.id===data.id && c.pos.isNearTo(site) && !c.spawning);
        if (!miner) return "wait";
        // Harvest and build alternate. Reserve a tick per load for rounding
        // and do not project income across a source regeneration gap.
        const work = miner.getActiveBodyparts(WORK);
        const remaining = site.progressTotal - site.progress;
        const load = miner.store.getCapacity(RESOURCE_ENERGY);
        if (!work || !load || source.energy + miner.store[RESOURCE_ENERGY] < remaining) return "wait";
        const eta = Math.ceil(remaining / (work * HARVEST_POWER)) + Math.ceil(remaining / (work * BUILD_POWER))
            + Math.ceil(remaining / load);
        return miner.ticksToLive > eta && eta <= Math.min(data.pathTime,150) ? "first" : "wait";
    },
    // High construction demand splits a long lane into two smaller loads.
    // When reserves are tight one truck keeps delivering during paving.
    outerPaverPlan(home, need, sites) {
        if (sites < 8) return;
        if (sites < 16 || need < 30) return {slots:1,work:[4]};
        const reserves=(home.storage?.store?.[RESOURCE_ENERGY] || 0)
            + Math.max(0,(home.terminal?.store?.[RESOURCE_ENERGY] || 0)-30000);
        return {slots:2,work:reserves<60000 ? [6] : [4,2]};
    },
    // Size a road crew for the visible backlog, leaving transport headroom.
    outerPaverBody(budget, targetCarry, work, bare) {
        const moveRatio = bare ? 1 : 2;
        for (let carry=Math.min(31,Math.max(OUTER_CARRIER_MIN_CARRY,targetCarry)); carry>=OUTER_CARRIER_MIN_CARRY; carry--) {
            const move=Math.ceil((work+carry)/moveRatio);
            if (work+carry+move>50 || work*BODYPART_COST[WORK]+carry*BODYPART_COST[CARRY]
                +move*BODYPART_COST[MOVE]>budget) continue;
            return [...Array(work).fill(WORK),...Array(carry).fill(CARRY),...Array(move).fill(MOVE)];
        }
    },
    trySpawnOuterHarCarrier(roomName, spawnRoom) {
        let targetName = roomName.name || roomName;
        // 记忆直接从 Memory 取（room.memory 本就是 Memory.rooms[name] 的
        // getter，两者同一对象）。原来 `Game.rooms[targetName]` 为空（矿房
        // 失视野）就整体早退：路线维护（只需主房）与「按缓存 ID/坐标孵化」
        // 的补员一起停摆 —— 与下面"container 不可见时仍可孵化"的注释矛盾，
        // keeper 全灭失明后外矿被锁死到有新爬走完全程为止。
        let roomMem = Memory.rooms[targetName];
        if (!roomMem) return;
        let sm = roomMem[pro.stationName];
        if (!sm) return;
        // **诊断埋点**：把「本次补员卡在哪道闸」写进 Memory.rooms[矿房].__outerWhy。
        // 用户 2026-10-29 排查「外矿车迟迟没有」时，从外面逐条验闸全是通的，
        // 只能靠这个定位真实早退点。只写一个短字符串，幂等、无副作用，长期留着。
        let why = (tag) => { roomMem.__outerWhy = tag + "@" + Game.time; };
        // ── 维护（路线缓存 / 路上工地）必须先于任何「补员闸」──
        //
        // 这一段原来写在下面的补员循环里，被上面 `outerMineStarvesSpawnRoom` 与
        // `roomCarriers.length >= carrierMax` 两个早返回一起挡掉了。实测后果：
        // carrier 数一到上限 8 就**整条外矿路的维护全停** ——
        //   · 路线换道后新路面永远没有工地（用户 10-04 报的 W34N55 (34,29) 没有
        //     road 就是这个窗口：route 2d16 在 83403755 换道经过 (34,29)，可那
        //     之后 carrier 数已到 8，placeOuterRoadSites 一次都没再跑）；
        //   · 旧路面衰减到 0 也没人补（outerRoadComplete 现在按血量判，见
        //     OUTER_ROAD_KEEP_HITS，但判定再准也没用 —— 修路爬同样生不出来）。
        // 维护是幂等且便宜的（每个矿点最多 100 tick 一次），和出不出兵无关，
        // 所以放在早返回之前。路线只在外矿（跨房）才用得上：主房自己的
        // keeper/carrier 不走这条缓存，所以主房不做寻路维护。
        if (targetName != spawnRoom.name) {
            _.values(sm).forEach(data => {
                // 预先计算并缓存固定修路路径（一次性寻路，避免多个修路爬各走各的路线）
                pro.ensureOuterRoadPath(data, spawnRoom);
                pro.placeOuterRoadSites(data, spawnRoom);
                pro.cleanupOuterRoadSites(data, spawnRoom);
                // 安全网：任务栈被扒空的 carrier 没有任何地方会补任务，会永久闲置
                // 在原地（见 harvestEnergyOuterCarryRoadBuilder 里 store==0 分支的
                // 注释）。这里发现就立刻把搬运任务派回去，比事后在控制台里一只只
                // 救省事得多。
                //
                // 仍按积压恢复任务，但别把空栈车重派给已有足够运力的其他矿点。
                (data["carryCreeps"] || []).map(e => Game.getObjectById(e))
                    .filter(e => e && (!e.memory.tasks || !e.memory.tasks.length))
                    .forEach(e => {
                        let target = data;
                        let best = 0;
                        _.values(sm).forEach(d2 => {
                            if (!d2 || !d2.container) return;
                            let c2 = Game.getObjectById(d2.container);
                            let e2 = c2 ? (c2.store.energy || 0) : 0;
                            if (d2!==data && (!pro.outerCarrierNeedKnown(d2)
                                || pro.outerCarrierBoundParts(spawnRoom,d2)>=d2.carryNeed)) return;
                            if (e2 > best) { best = e2; target = d2; }
                        });
                        if (target != data) {
                            pro.migrateOuterCarrierRegistration(data, target, e.id);
                        }
                        e.memory.tasks = pro.generatorOuterHarCarryTask(target);
                    });
            });
        }
        // Route bookkeeping above may continue; civilian recruitment must not.
        if (targetName!==spawnRoom.name && pro.outerRetreatCheck?.(targetName)) return;
        // ─────────────── 以下才是补员，可以被能量 / 上限 / spawn 挡住 ───────────────
        // 外矿搬运爬**全局上限**，缺省**按矿点数**算（见 outerCarrierFleetCap），
        // Memory.marketSettings.outerCarrierMax 可显式覆盖。
        //
        // 原来缺省是拍死的 8（注释按「三个矿点、每点 2 只」估的），但一个出兵房
        // 常常同时供多个外矿房：W33N55 同时是 W34N55(3 点) + W35N55(3 点) 的主房，
        // 需求公式算出来 ≈ 9~10 只。8 这个数于是把整条链卡成「谁先占满谁活着」：
        // 实测 W35N55 的 (4,15)/(37,41) 两点 carryCreeps 全是死 id、容器堆满、
        // 地面堆到 6000+，而总数停在 7~8 → 补员被这里的早返回挡住，永远没人去清。
        let roomCarriers = spawnRoom.creeps("outerHarvestEnergyCarrier", false).filter(c=>!pro.outerCarrierRetiring(c));
        let carrierMax = pro.outerCarrierFleetCap(spawnRoom);
        const fleetFull = () => roomCarriers.length+(spawnRoom._outerCarriersQueued||0)>=carrierMax;
        // 主房 carrier（roomName == spawnRoom.name）负责填 hive/搬 link，
        // 是主房能量循环的一部分，不能挡；只挡外矿 carrier（纯消耗，8 万阈值）。
        //
        // **但闸门不能自锁**：它的输入（主房能量）恰好是外矿搬运爬的产出，
        // 车一没就是环 —— 车没了 → 货回不来 → 主房穷 → 闸门恒真 → 永远不出车。
        // 实测两次（2026-10-04 / 2026-10-07 / 10-08，见 outerCarrierBacklogQuota 注释）。
        // 豁免按**本矿房存货**折算出该有几只（每只成本 2500、一趟最多运 1650），
        // 存货清完自动失效，所以不会把闸门永久架空；本矿房的车队已经到配额就不再多出。
        //
        // 计数与配额**都必须落到矿点**（`t.id`），不能停在房间：
        //   · 房间口径的计数会把「A 矿点挤了 5 只、B 矿点一只没有」判成「够了」
        //     （2026-10-08 实测 W34N55 5 只 / W35N55 2 只，而 W35N55 还压着
        //     6000 容器 + 7105 地面）；
        //   · 房间口径的配额会把两边的货加在一起，于是「对面矿点有车」就能替
        //     本矿点挡掉补员 —— 2026-11-01 实测 W26N59：(29,4) 2 只车、
        //     (27,29) 容器 2000 满 + 地面 2,249 在涨、0 只车，闸门记
        //     `starves+quota2>=2` 直接放过了它，那 4.2k 一路衰减。
        // 判据本体搬进下面的按矿点循环（`outerMineWaitingByMine`）。
        // **出兵房自己的 keeper 没满员就一律不补外矿搬运。**
        //
        // 2026-10-27 现场：把外矿搬运提前到本房孵化之前（v0.78.154）之后，W26N58 的
        // 1,800 hive 被 1,250 的外矿车反复抽干，本房 keeper 永远付不起孵化费 →
        // keeper 老死、收入归零 → hive 停在 300、连 worker 都生不出来。
        // 这是 E53S21 的同一形态（外矿抢主房能量导致崩盘），只是从 keeper 换成了 carrier。
        // 判据：本房矿点数 > 在岗 keeper 数 ⇒ 本房自己都在挨饿，先别抽它的能量。
        // 主房自身的经济链（keeper 补员）排在外矿之前，这一点不能被优化掉。
        let ownSourceCnt = spawnRoom.source ? spawnRoom.source.length : 2;
        if (targetName != spawnRoom.name
            && spawnRoom.creeps("harvestEnergyKeeper", false).length < ownSourceCnt) {
            why("keeper<src" + spawnRoom.creeps("harvestEnergyKeeper", false).length + "<" + ownSourceCnt);
            return null;
        }
        if (fleetFull()) { why("fleetCap" + roomCarriers.length + ">=" + carrierMax); return null; }
        // **「本房一只 upgrader 都没有」⇒ 先别把 spawn 给外矿搬运。**
        //
        // 外矿搬运是纯消耗的运力，而 upgrader 是还在升级的房（RCL<8）**唯一**的
        // 能量出口：出口一断，挖出来的能量就只能在源容器/link 里堆满并溢出到地面
        // 衰减。2026-11-05 W26N58（RCL6 单 spawn）实测：容器 2,000/2,000 满 +
        // 三 link 全满 + 地面 8,356 在涨，控制器 0 只 upgrader；经济 pass 的
        // spawn 队列里外矿搬运排在 upgrader **之前**（keeper → carrier → 外矿 →
        // upgrader 这个顺序靠调用位置实现，不去动它），于是 spawn 一空出来就被
        // 外矿拿走，upgrader 连续 5 个 pass 都因「spawn 被占」失败。
        //
        // 守卫只在**退化态**（0 只 upgrader）生效，孵出第一只立刻自清；
        // 在役的外矿搬运不受影响（岗位闸门只控数量），keeper / 本房 carrier
        // 两条主房能量循环也都不经过这里。
        let high = global.StrategyHighLevel;
        const needsUpgrader = targetName != spawnRoom.name && high && typeof high.upgraderStarved == "function"
            && high.upgraderStarved(spawnRoom);
        // A deliberate stock hold and an upgrade spawn reservation must not
        // block each other: allow one vehicle to bring back a proven backlog
        // while the upgrader is ineligible. The normal body and quota still apply.
        const stockRecovery = needsUpgrader && global.StationUpgrade?.isSpawnBlockedByEnergyStock?.(spawnRoom);
        if (needsUpgrader && (!stockRecovery || roomCarriers.length || spawnRoom._outerStockRecoverySpawned)) {
            why("needUpgrader" + roomCarriers.length);
            return null;
        }
        // 注意：这里**不能**用 spawnFailure 提前返回。路线是同矿点所有爬共用的一份
        // 缓存，而它一旦缺失，修路爬就没有路点可铺、carrier 也退化成原生 moveTo。
        // 主房 spawn 常年是忙的（spawnFailure 常真），把路线维护挡在后面等于
        // 让路线长时间缺失（W34N55 实测三个矿点的 roadPathStr 同时为空）。
        // （路线维护已经挪到上面的早返回之前，这里只保留补员。）
        const hasFreeSpawn=()=>!spawnRoom.spawn || spawnRoom.spawn.some(e=>!e.spawning
            && !spawnRoom.spawnedMap?.[e.id] && e.isActive());
        if (!hasFreeSpawn()) { why("noFreeSpawn"); return; }

        const jobs=_.values(sm);
        if (jobs.length>1) {
            // 同一远房先给满仓但没车的矿点开线，不让第一个矿点先连补几辆。
            // 只在 Spawn 可用时检查，并用实际任务算覆盖（含孵化中/在路上的车）。
            const covered=new Set();
            for (const carrier of roomCarriers) {
                const task=carrier.headTask?.();
                if (task?.roomName===targetName && sm[task.id]
                    && pro.outerCarrierCovers(carrier,sm[task.id].pathTime)) covered.add(task.id);
            }
            const almostFullLoad=pro.outerCarrierTripCapacity(spawnRoom)*0.75;
            const unserved=new Set();
            for (const data of jobs) {
                if (!data?.id || !data.container || !(data.pathTime>0) || covered.has(data.id)
                    || spawnRoom._outerCarrierQueuedParts?.[data.id]) continue;
                if ((Game.getObjectById(data.container)?.store?.[RESOURCE_ENERGY]||0)>=almostFullLoad)
                    unserved.add(data.id);
            }
            if (unserved.size) jobs.sort((a,b)=>Number(unserved.has(b?.id))-Number(unserved.has(a?.id)));
        }
        jobs.forEach(data => {
            if (!data?.id || fleetFull() || stockRecovery && spawnRoom._outerStockRecoverySpawned) return;
            // Accepted spawn intents may not be visible in Game.creeps yet.
            // Let the next pass see the shipment before opening another slot on this mine.
            if (spawnRoom._outerCarrierQueuedParts?.[data.id]>0) return;
            let pathTime = data["pathTime"];
            // 补员才需要空闲 Spawn：单 Spawn 房若先尝试本地补员，spawnFailure
            // 不能阻止已有外矿 carrier 修正其过期路径。
            // `spawnFailure` 是「本 tick 有一次孵化尝试失败」的粘滞标记：**本房自己的**
            // 补员失败（spawn 正忙 / 能量不够）也会把它置真，用它挡外矿补员会大面积误伤
            // —— MEMORY 里记过「spawnFailure 为真不代表没有空闲 spawn」。
            // 2026-10-27 实测 W26N58：容器 2000 满 + 地面堆 6,700，12 小时一只外矿搬运
            // 都没孵出来，就是这个标记把补员几乎每次都挡掉了。改成直接看有没有空闲 spawn。
            // 真机上 room.spawn 一定有；VM 桩里可能没定义，缺失时不做这层判断。
            if (!hasFreeSpawn()) return;
            // **「主房穷时按存货配额收敛」这道闸必须按矿点判。**
            //
            // 原来它写在循环外面，配额和车辆计数都按**房间**：一个外矿房两个矿点时，
            // 「本房存货 / 一趟运力」把两边的货加起来，车辆又按房名数 —— 于是
            // 「(29,4) 2 只车、(27,29) 容器 2000 满 + 地面 2,249 且 +2.3/tick 在涨、
            // 0 只车」被 `onThisMine(2) >= quota(2)` 判成「够了」，那 4.2k 一路衰减
            // （2026-11-01 实测 W26N59，`__outerWhy=starves+quota2>=2`；分矿点需求
            //  公式本来算得对，只是根本走不到那里）。
            // 改到矿点粒度后总和上限几乎不变（Σ floor(w_i/1650) ≤ floor(Σw/1650)+矿点数-1），
            // 只是把「谁该分到车」判对 —— 与 MEMORY 第 1 条同一条规则。
            if (stockRecovery || (targetName != spawnRoom.name && pro.outerMineStarvesSpawnRoom(spawnRoom, true))) {
                // 配额的分母必须是**本房实际孵得出的体型**的运力（见
                // outerCarrierTripCapacity）：直接用满编常数会把小车房的豁免配额算小，
                // 于是「主房穷」时那道豁免形同虚设 —— 容器永远满、keeper 塞不下。
                let mineQuota = Math.floor(pro.outerMineWaitingByMine(spawnRoom, targetName, data) / pro.outerCarrierTripCapacity(spawnRoom));
                let mineCarriers = roomCarriers.filter(c => {
                    let t = c.headTask && c.headTask();
                    return t && t.roomName == targetName && t.id == data["id"];
                }).length;
                if (mineCarriers >= mineQuota) {
                    why("starves+mineQ" + mineCarriers + ">=" + mineQuota + "@" + data.x + "," + data.y);
                    return;
                }
            }
            if (!(pathTime>0)) return;
            const stage=pro.outerDockStage(spawnRoom,targetName,data,roomCarriers);
            if (stage==="open" || (stage==="first" && !stockRecovery)) {
                let storedCarryCreeps = data.carryCreeps || [];
                // Validate registrations against the live assignment before using them
                // for replacement demand. This prunes duplicates and stale source IDs
                // left by older dynamic retasks, including entries at mines the carrier
                // no longer serves. Resolve each registered ID once and only write the
                // normalized array when a stale/dead/duplicate entry was removed.
                let registeredIds = Object.create(null);
                let normalizedCarryCreeps = [];
                let carrierCreeps = [];
                const usable = c => pro.outerCarrierCovers(c,pathTime);
                for (let id of storedCarryCreeps) {
                    if (registeredIds[id]) continue;
                    registeredIds[id] = true;
                    let creep = Game.getObjectById(id);
                    if (!creep) continue;
                    if (typeof creep.headTask == "function") {
                        let task = creep.headTask();
                        if (!task || task.id != data["id"] || task.roomName != targetName) continue;
                    }
                    normalizedCarryCreeps.push(id);
                    if (pro.outerCarrierRetiring(creep)) continue;
                    if (usable(creep)) {
                        carrierCreeps.push(creep);
                    }
                }
                if (normalizedCarryCreeps.length != storedCarryCreeps.length) data.carryCreeps = normalizedCarryCreeps;
                // **换代提前量**（Overmind Overlord.ts:273 的计数公式
                // `ttl > CREEP_SPAWN_TIME × body.length + spawnDistance + prespawn`）：
                // 剩余寿命不足以「再孵一只 + 走到矿点」的老车不再计入覆盖运力，
                // 缺口立刻回填 → 接替车在老车退役前就出发，交接零空档。
                // 原来只减生成时间（body×3），换代必然掉产一拍（pathTime 的缺口
                // 就是车队「团灭震荡」的节拍器）。
                let carrierBuildCreep = carrierCreeps.find(e => e.getPartCnt(WORK) > 0);
                // 在途/在孵的 WORK 车也算「已有修路覆盖」：carryCreeps 要等爬抵达矿房
                // 执行任务才登记，新车还在孵化/赶路时这里看不见它，于是每轮运输补员
                // 都再造一只修路体型 —— 与下面修路编制盲点同根因（2026-11-12 W26N59
                // 实测 5 只修路体型车对 ~2 只的运输需求）。有 WORK 在途就造普通体型。
                if (!carrierBuildCreep) {
                    carrierBuildCreep = roomCarriers.find(c => {
                        if (pro.outerCarrierRetiring(c)) return false;
                        let t = c.headTask && c.headTask();
                        if (!t || t.roomName != targetName || t.id != data["id"]) return false;
                        return c.getPartCnt(WORK) > 0;
                    });
                }
                const {carryParts:NeedCarryPartCnt,pathTime:effPathTime}=pro.outerCarrierDemand(spawnRoom,data);
                // Count each assignment once. An expiring registered truck
                // must not reappear as in-transit coverage in the second scan.
                const assigned=new Map(carrierCreeps.map(c=>[c.id||c.name,c]));
                const physical = roomCarriers.filter(c=>{
                    const t=c.headTask?.();
                    return t?.roomName===targetName&&t.id===data.id;
                });
                for (const c of physical) if (usable(c)) assigned.set(c.id||c.name,c);
                const assignedCarry=[...assigned.values()].reduce((sum,c)=>
                    sum+(c.getActiveBodyparts?.(CARRY)??c.getPartCnt(CARRY)),0);
                data.carryNeed=NeedCarryPartCnt;
                data.carryNeedAt=Game.time;
                data.carryAssigned=assignedCarry;
                // A finished road permits pure haulers. Dividing by the smaller
                // WORK body's capacity here can split one affordable car into two.
                const carrierCarryParts=pro.outerCarrierCarryParts(spawnRoom,data.roadComplete===true);
                const gap=NeedCarryPartCnt-assignedCarry;
                let siteCount;
                const hasRoadSites=()=>(siteCount ??= pro.outerRoadSiteCount(data,true))>0;
                const mine=Game.rooms?.[targetName];
                const plan=gap>0 && !stockRecovery && data.roadPathStr && mine?.controller && !mine.controller.owner
                    && (data.roadComplete!==true || !carrierBuildCreep)
                    && spawnRoom.getEnergyCapacityAvailable()>=1800 && hasRoadSites()
                    && pro.outerPaverPlan(spawnRoom,NeedCarryPartCnt,siteCount);
                const mineCarCap=Math.max(plan?.slots || 1,Math.ceil(NeedCarryPartCnt/carrierCarryParts));
                const waiting=gap>0&&assigned.size ? pro.outerMineWaitingByMine(spawnRoom,targetName,data) : 0;
                const backlog=waiting>=Math.max(1800,Math.round(pro.outerCarrierTripCapacity(spawnRoom)*1.2));
                const margin=Math.min(4,Math.ceil(carrierCarryParts/8));
                // One overlap for succession or replacing undersized coverage.
                // Ignore a small residual gap until a real load backs up.
                let CarryPartCnt=physical.length<mineCarCap+1&&(assigned.size<mineCarCap||backlog)
                    && (!assigned.size||backlog||gap>margin) ? gap : 0;
                // Don't spend a scarce spawn slot to wait at a proven empty mine
                // without a keeper. Also avoid sending a dedicated WORK body that
                // would have no energy to build; its site/route maintenance above remains.
                if ((CarryPartCnt>0 || !stockRecovery && !carrierBuildCreep && physical.length<=mineCarCap && hasRoadSites())
                    && stage==="open" && pro.outerCarrierMineHasNoSupply(spawnRoom,targetName,data)) {
                    why("wait:keeperOrCargo@"+data.x+","+data.y);
                    return;
                }
                // 体型按「总 CARRY 需求 / 车队数 + 10% 余量」选，不再无条件拉满。
                // 实测（Screeps-Simulation，带路，单源 10/tick）：
                //   d10 10C5M、d25 15C8M、d40 20C10M 即可带完；
                // 拉满 29C15M 只是更长 spawn（132t vs 45~90t），会挤占主房 spawn。
                // 车队数量仍由 CARRY 缺口决定；只有需要多车/长距离时才自然用大车。
                const share=NeedCarryPartCnt/mineCarCap;
                // 残余缺口很小（只差 1~2 个 CARRY 部件）也**不许**产出迷你车：
                // 按需体型至少 10C（见 OUTER_CARRIER_MIN_CARRY 的现场证据）。
                // 车队只差一个部件时，多出来的这 1 个部件本身没有运输意义，
                // 但一只 100 容量的车会把 `carryAssigned` 记满、占 spawn 槽位
                // 并跑满 1,500 tick；给到 10C 才能真的把积压运走。
                const carrierTargetCarry = Math.max(OUTER_CARRIER_MIN_CARRY,
                    Math.ceil(Math.min(share, gap) * 1.05));
                let maxPart = 50
                // 出兵预算按**当前可用能量**算，而不是 hive 满容量。
                //
                // 原写法传 getEnergyCapacityAvailable()（满容量 12,900）→ 永远按
                // 50 部件满配体型去试，而 hive 在连续出兵时长期只有 2,000~5,000 能量
                // ⇒ **体型付不起就直接不出兵，spawn 空转**。实测外矿 fleet 反复从
                // 15 只整批老死到 1~2 只、几千 tick 补不回来（keeper 早就是按可用
                // 能量收缩体型的写法，见 trySpawnOuterHarKeeper 的 energyBudget，这里漏了）。
                let spawnAvail = high && typeof high.spawnTickBudget == "function"
                    ? high.spawnTickBudget(spawnRoom)
                    : (spawnRoom.getEnergyAvailable
                        ? spawnRoom.getEnergyAvailable() : (spawnRoom.energyAvailable || 0));
                // Normal outer carriers wait for full hive capacity; only the
                // worker+carrier-depleted recovery state uses the bounded fallback.
                let bodyBudget = pro.outerCarrierSpawnBudget(spawnRoom, spawnAvail);
                // ⚠️ 这里原先是 `CarryPartCnt > 0 && !isNearToAny`：只要**有一只搬运贴在容器边上**
                // 就不再补员。而 `CarryPartCnt` 本身已经把现有车队的 CARRY 减掉了，剩下的正缺口
                // 才是要补的量 —— 用「有没有车贴着容器」再挡一次，等于把「车在装卸」误判成
                // 「运力够了」。实测 2026-10-27 W26N59：只有 1 只 1000 容量的搬运在跑（吞吐
                // 5.3/tick，产出 20/tick），容器 2000 满 + 地面堆 6,800，spawn 空闲且能量满
                // (1800/1800) —— 就是不孵第二只。去掉这个多余的守卫，补员只按容量缺口走。
                if (CarryPartCnt <= 0) why("noCarryNeed" + CarryPartCnt + ",need" + NeedCarryPartCnt + ",path" + effPathTime);
                let spawnedForMine=false;
                if (CarryPartCnt > 0) {
                    why("try:carry" + CarryPartCnt + ",avail" + spawnAvail + ",budget" + bodyBudget);
                    const needsBuilder=!carrierBuildCreep
                        && (!data.roadPathStr || !pro.outerRoadComplete(data) || hasRoadSites());
                    let paver;
                    if (plan && bodyBudget>=1800) {
                        const builders=[...assigned.values()].filter(c=>c.getPartCnt(WORK)>0).length;
                        const work=plan.work[builders];
                        if (work) {
                            const bare=pro.outerBootstrapNeedsMoreMove(data);
                            if (bare!==undefined) paver=pro.outerPaverBody(bodyBudget,
                                Math.ceil(share*1.1),work,bare);
                        }
                    }
                    let bootstrapBody;
                    if (paver && paver.reduce((n,p)=>n+BODYPART_COST[p],0)>spawnAvail) paver=undefined;
                    if (!paver && needsBuilder && !stockRecovery && !physical.length && !assigned.size
                        && targetName!==spawnRoom.name && data.roadPathStr && spawnAvail>=850
                        && !spawnRoom._outerBootstrapQueued && !roomCarriers.some(c=>c.headTask?.()?.roadBootstrap)
                        && data.container && (Game.getObjectById(data.container)?.store?.[RESOURCE_ENERGY]||0)>=800) {
                        if (mine?.controller && !mine.controller.owner && hasRoadSites()
                            && spawnRoom.creeps("carrier",false).some(c=>!c.spawning)
                            && spawnRoom.creeps("harvestEnergyKeeper",false).filter(c=>!c.spawning
                                && c.headTask?.()?.roomName===spawnRoom.name).length>=ownSourceCnt
                            && !pro.outerRetreatCheck(targetName) && !mine.find(FIND_HOSTILE_CREEPS).length) {
                            const longBareTail=pro.outerBootstrapNeedsMoreMove(data);
                            if (longBareTail!==undefined) bootstrapBody=pro.getOuterBootstrapCarrierBody(spawnAvail,longBareTail);
                        }
                    }
                    const carrierBody=paver || bootstrapBody || (needsBuilder ? pro.getOuterHarCarrierBuildBodyConfig(bodyBudget,maxPart,carrierTargetCarry)
                        : pro.getOuterHarCarrierBodyConfig(bodyBudget,maxPart,carrierTargetCarry));
                    // 非救急阶段付不起满配就等 hive 回充，绝不再产 450 能量的 9 部件小爬。
                    let carrierCost = 0;
                    for (let part of carrierBody)
                        carrierCost += (typeof BODYPART_COST != "undefined" ? BODYPART_COST[part] || 0 : 50);
                    if (carrierCost > spawnAvail) {
                        why("wait:fullCarrier" + carrierCost + ">" + spawnAvail);
                    } else {
                    let tasks = pro.generatorOuterHarCarryTask(data)
                    if (bootstrapBody) tasks[0].roadBootstrap=true;
                    // `StationHive.trySpawn` 开头就是 `if (room.spawnFailure) return null`，
                    // 而这个标记的含义只是「本 tick 有过一次孵化尝试失败」——本房 keeper 付不起、
                    // spawn 正忙都会把它置真，于是我们这只**更便宜**的车连试都不试就被吞掉。
                    // 2026-10-29 实测：__outerWhy 记到 `try:carry11,avail1800,budget1350`，
                    // 但调用后车数不变 ⇒ 就被这个标记挡了（两天零辆车、容器 4000 满）。
                    // strategy_highLevel 的 spawnCarrierNow 一直在用同样的重置写法，这里照做。
                    // 安全性：本房 keeper 已满员（上面的硬闸），不会抢走主房的救命能量。
                    // **只解粘滞标记，绝不清 `currentEnergyAvailable`。**
                    // 后者是本 tick 的孵化预算缓存（首个 trySpawn 初始化、每次成功孵化
                    // 扣减），`room.energyAvailable` 在同一 tick 内并不反映刚花掉的能量
                    // （2026-11-05 W26N58 实测：孵完 2,200 的 worker 后读回仍是 2,300）。
                    // 清掉它 ⇒ 同一 pass 里后面所有角色（尤其紧挨着的 upgrader）
                    // 都按满格旧值算体型去要 spawn，实测 upgrader 因此算出 2,100 的
                    // 体型而实际只剩 100 能量，白丢一个 pass。
                    spawnRoom.spawnFailure = false;
                    const spawned = StationHive.trySpawn(spawnRoom, spawnRoom.name, carrierBody, "outerHarvestEnergyCarrier", tasks);
                    if (spawned) {
                        spawnedForMine=true;
                        pro.noteOuterCarrierQueued(spawnRoom,data,carrierBody);
                        if (bootstrapBody) spawnRoom._outerBootstrapQueued=true;
                    }
                    if (stockRecovery && spawned) {
                        spawnRoom._outerStockRecoverySpawned = true;
                        why("stockRecovery:" + spawned);
                    }
                    }
                }
                // With transport covered, only add a dedicated builder for
                // a visible site if the mine has no WORK carrier at all.
                if (stage==="open" && !stockRecovery && !spawnedForMine && !fleetFull() && !carrierBuildCreep
                    && physical.length<=mineCarCap && hasRoadSites()) {
                    const body=pro.getOuterHarCarrierBuildBodyConfig(bodyBudget,maxPart);
                    const cost=body.reduce((n,p)=>n+(BODYPART_COST[p]||0),0);
                    if (body.length && cost<=spawnAvail) {
                        spawnRoom.spawnFailure=false;
                        if(StationHive.trySpawn(spawnRoom,spawnRoom.name,body,"outerHarvestEnergyCarrier",
                            pro.generatorOuterHarCarryTask(data)))
                            pro.noteOuterCarrierQueued(spawnRoom,data,body);
                    }
                }
            } else why("wait:container@"+data.x+","+data.y);
        })
    },
    /**
     * 这只防守爬认领的 keeperLair（见 OUTER_DEFENSE_LAIRS_PER_CREEP）。
     *
     * 分组由 outerDefenseLairGroups 按**真实寻路距离**做最优两两配对（不按坐标切）。
     * 分组号写在 memory.defenseGroup；没有分组的爬（本次部署前出生的老爬）
     * 在这里**当场**挑人最少的那组，不需要等它自然死亡就能生效。
     */
    /**
     * 该提前多少 tick 派防守爬接替（老那只 ttl 降到这个值时就生接替兵）。
     *
     * 提前量 = **实测行军时间**（pathTime，退回路线长度）+ **150**（50 部件生成）
     *        + **实测 spawn 排队耗时**（见 defSpawnQueueWait）+ **10**（余量）
     *        + **100**（重叠期，见 OUTER_DEFENSE_REPLACE_OVERLAP）。
     *
     * 只算「生成+行军」是不够的：提前量到了还得**等 spawn 空出来**——主房三个
     * spawn 一忙就是上百 tick 的干等，老兵死了接替还在排队，防守空档照旧。
     * 所以接替请求首次发出时记时刻，成功生成后把差值写回
     * spawnRoom.memory.defSpawnQueueWait（封顶 600），提前量自动长出这一段。
     * 例：W34N55 最长 pathTime 85、排队实测 150 → 150+85+150+10+100 = **495**。
     * 例：W34N55 最长 pathTime 85 → 150 + 85 + 10 + 60 = **305**。
     *
     * 原来是个拍脑袋的固定 250：路线一长就不够（75 格时只剩 25 tick 余量），
     * 一旦路上再堵一下（曾经堵到 0.02 格/tick），接替兵必定赶不到，老那只先死就出现
     * **防守空档**，keeper 直接去打我们的矿工。改成按实际路线长度算，路长多少就多提前多少。
     *
     * 可用 Memory.marketSettings.outerDefenseReplaceTtl 直接指定固定值覆盖。
     */
    outerDefenseReplaceLead(roomName, spawnRoom) {
        let fixed = Number(Memory.marketSettings && Memory.marketSettings.outerDefenseReplaceTtl);
        if (fixed > 0) return fixed;
        // 行军时间优先用**实测值**：`pathTime` 是 keeper 实打实走完这条路花的 tick 数，
        // 已经包含拥堵、沼泽、跨房这些真实因素；拿不到才退回路线长度（1 格/tick 的理想值）。
        // keeper 与防守爬都是 1 格/tick 档，可以直接借用。
        // 取该房**所有矿点里最长的那个** —— 防守爬要能覆盖全房，按最坏情况留提前量。
        let travel = 0;
        let mem = Memory.rooms[roomName.name || roomName];
        let stations = mem && mem[pro.stationName];
        if (stations) {
            _.values(stations).forEach(e => {
                if (!e || !e.id) return;
                let t = e.pathTime > 0 ? e.pathTime : (pro.getOuterRoadPath(e) || []).length;
                if (t > travel) travel = t;
            });
        }
        if (!travel) travel = OUTER_DEFENSE_TRAVEL_FALLBACK;
        // 排队耗时用**实测值**：没观测过就先给 150 的保守底（首次接替按这个算），
        // 每次成功接替后自动校准（见 trySpawnOuterDefenser 的记录逻辑）。
        let queueWait = spawnRoom.memory && spawnRoom.memory.defSpawnQueueWait || 0;
        return OUTER_DEFENSE_SPAWN_TICKS + travel + Math.max(queueWait, 150)
            + OUTER_DEFENSE_REPLACE_MARGIN + OUTER_DEFENSE_REPLACE_OVERLAP;
    },
    /**
     * 一组窝的**稳定标识**：把 lair id 排序后用 `|` 连起来。
     *
     * 岗位用这个 key 存进 `creep.memory.defenseLairIds`，而不是组号 ——
     * 窝被打掉/重建后 `outerDefenseLairGroups` 会整张重算，组号会换含义，
     * id 集合不会。于是「这只爬守哪几个窝」是**记下来的**，不是每 tick 现猜的。
     */
    defenseGroupKey(lairs) {
        return (lairs || []).map(e => e && e.id).filter(e => e).sort().join("|");
    },
    /**
     * 这一组窝应该挂在哪个矿点下（防守爬的任务目标）。
     *
     * 取**离该组最近的矿点**（按组内各窝到矿点的切比雪夫距离之和）。
     * 原来防守爬的任务一律指向 `.find(e => e && e.id)` 找到的**第一个**矿点：
     * 一个房 3 只防守爬守着 2 组窝，却在记录里全登记在同一个矿点下 ——
     * 分工在 Memory 里是错的（用户 10-04 指出）。
     * 找不到矿点时返回 undefined（保留原行为）。
     */
    defenseGroupStation(room, groupLairs) {
        let stations = room && room.memory && room.memory[pro.stationName];
        if (!stations || !groupLairs || !groupLairs.length) return undefined;
        let best, bestD = Infinity;
        _.values(stations).forEach(d => {
            if (!d || !d.id) return;
            let dist = 0;
            groupLairs.forEach(l => { dist += Math.max(Math.abs(l.pos.x - d.x), Math.abs(l.pos.y - d.y)); });
            if (dist < bestD) { bestD = dist; best = d; }
        });
        return best;
    },
    /**
     * 给**即将出生的**防守爬定岗：它要守哪一组窝、这组属于哪个矿点。
     *
     * - 接替兵（`replacingFront`）：**继承**被接替者的岗位。它就是来接这个岗的，
     *   所以继承之后「谁守哪组」是连续的 —— 老兵死掉那一刻，新人已经在原来的
     *   岗位上，不会出现「两组里空了一组」。
     * - 补员兵：挑当时**人最少**的那组，出生即定岗。
     *
     * 判据优先用岗位 key（`defenseLairIds`）；只有老 memory 还没这个字段时，
     * 才退回被接替者的组号。房间不可见 / 没有窝时返回 `{}`（memory 留空，
     * 运行时的 `outerDefensePosts` 会补上）。
     */
    outerDefenseAssignmentForSpawn(harRoom, front, replacingFront) {
        if (!harRoom) return {};
        // 与运行时共用同一份缓存列表（排序一致 = 分组表缓存命中），
        // 且顺带走 `defenseHostileStructures` 的访问器而不是裸 find。
        let lairs = pro.defenseLairs(harRoom);
        if (!lairs.length) return {};
        let groups = pro.outerDefenseLairGroups(harRoom, lairs);
        if (!groups || !groups.length) return {};
        let keys = groups.map(g => pro.defenseGroupKey(g));
        let pick = g => ({ station: pro.defenseGroupStation(harRoom, groups[g]), group: g, lairIds: keys[g] });
        if (replacingFront && front && front.memory) {
            let gi = keys.indexOf(front.memory.defenseLairIds);
            // 岗位 key 还没有（本次部署前出生的老爬）→ 用它当前记的组号兜
            if (gi < 0) {
                let fg = front.memory.defenseGroup;
                if (fg !== undefined && fg >= 0 && fg < groups.length) gi = fg;
            }
            if (gi >= 0) return pick(gi);
        }
        // 补员：挑人最少的那组（统计时不含还没出生的自己）
        let cnt = [];
        for (let i = 0; i < groups.length; i++) cnt.push(0);
        harRoom.find(FIND_MY_CREEPS).forEach(c => {
            if (!c.memory || c.memory.role != "outerHarvestDefenser") return;
            let g = c.memory.defenseGroup;
            if (g >= 0 && g < groups.length) cnt[g]++;
        });
        let least = Math.min.apply(null, cnt);
        return pick(cnt.indexOf(least));
    },
    /**
     * 本房 keeper lair 列表（**已按坐标排序**），同 tick 同房只算一次。
     *
     * 三个地方要用它：`outerDefense`（威胁判定）、`outerDefensePosts`（岗位分配）、
     * `hostileDefenseGroup` → `outerDefenseLairGroups`（分组表）。
     *
     * ⚠️ **排序不是为了好看，是为了缓存键稳定**：`outerDefenseLairGroups` 的键就是
     * `lairs.map(id).join(",")`，所以**传入顺序不同 = 两个不同的键**。
     * 原来 `outerDefense` 传的是 `room.find()` 的引擎顺序、`outerDefensePosts` 传的是
     * 坐标排序后的顺序 ⇒ 两边每 tick 互相把对方的缓存打掉，
     * **整组 `PathFinder.search`（4 个窝 = 6 次跨房寻路）被反复重算**，
     * 3 只防守爬一 tick 能跑几十次 —— 实测 `outerHarvestDefenser` 3 只吃
     * 3.47 CPU/tick（1.16/只，占全部爬的 37%），这里就是主因。
     * 统一成一份排序好的列表，缓存键就稳定了。
     *
     * room 对象每 tick 重建 ⇒ 缓存天然过期，不会读到跨 tick 的旧位置。
     */
    defenseLairs(room) {
        if (!room) return [];
        if (room._defLairsCache) return room._defLairsCache;
        let lairs = pro.defenseHostileStructures(room)
            .filter(e => e.structureType == STRUCTURE_KEEPER_LAIR)
            .sort((a, b) => (a.pos.x - b.pos.x) || (a.pos.y - b.pos.y));
        room._defLairsCache = lairs;
        // 无视野时的编制要用「上次看到几个窝」（keeper 房编制 = ceil(lairs/2)）。
        if (lairs.length && room.memory && room.memory.outerLairCount !== lairs.length) {
            room.memory.outerLairCount = lairs.length;
        }
        return lairs;
    },
    /**
     * 当前需要守卫的 keeperLair：不开 mineral 时排除远离所有能量源的仅守矿窝
     * （如 E56S26 的 (7,6)），使单只近战收割者专注清理 3 个能量窝。
     */
    defenseLairsForWork(room) {
        let lairs = pro.defenseLairs(room);
        if (!room || lairs.length <= 1) return lairs;
        if (pro.outerMineralOff(room.name)) {
            let sources = room.find(FIND_SOURCES);
            let active = lairs.filter(l => sources.some(s => l.pos.getRangeTo(s.pos) <= 6));
            if (active.length) return active;
        }
        return lairs;
    },
    /** 中九房（Source Keeper 房）：有 Keeper Lair；无视野时退回缓存的窝数。 */
    isKeeperRoom(room, roomName) {
        if (room && pro.defenseLairs(room).length) return true;
        let mem = Memory.rooms && Memory.rooms[roomName || (room && room.name)];
        return !!(mem && Number(mem.outerLairCount) > 0);
    },
    /**
     * 防守爬共用的「我方爬列表」缓存：同 tick 同房只扫一次。
     *
     * 交战的 `outerDefense` 每只爬每 tick 会用到它 2~3 次（找伤员、找被咬的友军、
     * 找 reaper），原来是每处一次裸 `room.find(FIND_MY_CREEPS)` —— 实测交战期
     * `outerHarvestDefenser` 单项吃 10+ CPU/tick。room 对象每 tick 重建，所以这个
     * 缓存天然每 tick 失效，不会读到过期数据。
     */
    defenseAllies(room) {
        if (!room._defAllyCache) room._defAllyCache = room.find(FIND_MY_CREEPS);
        return room._defAllyCache;
    },
    /** 敌对爬：优先房间缓存访问器（免掉每只防守爬每 tick 的裸全房扫描） */
    defenseHostiles(room) {
        return room.getHostileCreeps ? room.getHostileCreeps() : room.find(FIND_HOSTILE_CREEPS);
    },
    /** 敌建（keeper lair / invaderCore）：同上走缓存 */
    defenseHostileStructures(room) {
        return room.getHostileStructures ? room.getHostileStructures() : room.find(FIND_HOSTILE_STRUCTURES);
    },
    /**
     * 驻守爬可拆的 invader core（用户 2026-12-06，shard2 E52S26 现场：
     * 驻守爬到矿房后看着 core 发呆、等 coreBuster 的 150+ tick 行军）。
     * 只认**已部署**（未部署时攻击无效）且**等级 ≤1**（1 级不刷怪、无塔；
     * 2 级起有塔和刷怪，交给 coreBuster 的 T3 专队）。同 tick 同房只查一次。
     */
    defenderCoreTarget(room) {
        if (!room) return undefined;
        if (room._defCoreTargetTick === Game.time) return room._defCoreTarget;
        room._defCoreTargetTick = Game.time;
        let core = pro.defenseHostileStructures(room)
            .find(s => s && s.structureType == STRUCTURE_INVADER_CORE);
        let attackable = !!core && !(core.ticksToDeploy > 0) && (core.level || 0) <= 1;
        return room._defCoreTarget = attackable ? core : undefined;
    },
    /**
     * 防守爬配了平原满速，不能沿用旧慢体型的隔 tick 限制；有疲劳才等。
     * 该辅助函数也给矿工和搬运撤离使用，它们保留原有 shard3 节流。
     */
    defenseStep(creep, target, range) {
        if (creep.fatigue > 0) return;
        if (creep.memory?.role !== "outerHarvestDefenser"
            && global.taskDispatchThrottle !== false && Game.time % 2 !== 0) return;
        creep.moveTo(target, { range: range });
    },
    /**
     * 中九房矿工撤离步：选一个可走、离猎手最远的相邻格（不跨房，避免出口格乒乓）。
     * Keeper 不会离开矿区追人，矿工保持距离 >3 等防守爬接手即可。
     */
    outerKeeperFleeStep(creep, hunter) {
        if (!creep || !creep.pos || !creep.room || !hunter || !hunter.pos) return null;
        let pos = creep.pos, h = hunter.pos, room = creep.room;
        let cur = Math.max(Math.abs(pos.x - h.x), Math.abs(pos.y - h.y));
        let awayX = Math.sign(pos.x - h.x), awayY = Math.sign(pos.y - h.y);
        let best = null, bestScore = -Infinity, bestD = -1;
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
            if (!dx && !dy) continue;
            let x = pos.x + dx, y = pos.y + dy;
            if (x < 1 || x > 48 || y < 1 || y > 48) continue;
            let p = new RoomPosition(x, y, pos.roomName);
            if (typeof p.walkable === "function" && !p.walkable()) continue;
            if (room.lookForAt && (room.lookForAt(LOOK_CREEPS, x, y) || []).some(c => c && c !== creep)) continue;
            let d = Math.max(Math.abs(x - h.x), Math.abs(y - h.y));
            // 逃进沼泽会立刻吃 10×体重的疲劳（矿工要 10t 才能再动），原地被 Keeper
            // 打死；平原优先于沼泽，哪怕距离相同。
            let swamp = false;
            try {
                if (typeof p.lookFor === "function") swamp = (p.lookFor("terrain") || []).indexOf("swamp") >= 0;
                else if (room.lookForAt) swamp = (room.lookForAt("terrain", x, y) || []).indexOf("swamp") >= 0;
            } catch (e) {}
            let score = d * 10 + Math.sign(dx) * awayX + Math.sign(dy) * awayY - (swamp ? 100 : 0);
            if (score > bestScore) { bestScore = score; bestD = d; best = { x: x, y: y }; }
        }
        if (!best || bestD < cur) return null;
        return new RoomPosition(best.x, best.y, pos.roomName);
    },
    /**
     * 中九房外矿通用避险：矿工/搬运/修路/矿爬在任务派发前检查周围 Keeper/武装爬。
     * 必须放在 execLastTask 入口：任务栈顶常见 goToNearPop/goToPop（赶路），
     * 旧版只在 harvestEnergyOuterKeeper 内检查，赶路途中撞上出窝 Keeper 的
     * 矿工完全不躲（vlab 实测 808/833t 阵亡）。
     */
    outerHostileSafetyFlee(creep) {
        if (!creep || !creep.pos || !creep.room || !creep.memory) return false;
        if (creep.memory.role == "outerHarvestDefenser") return false;
        // 只接管中九（Keeper）房间；普通外矿房的 Invader/玩家突袭继续走
        // outerRetreatCheck/outerRetreatMove 的整房撤退逻辑，不改旧行为。
        if (!(Number(Memory.rooms[creep.room.name]?.outerLairCount) > 0)) return false;
        let tasks = creep.memory.tasks;
        if (!Array.isArray(tasks) || !tasks.length) return false;
        let outerTask = tasks.some(t => t && (
            t.taskName == "harvestEnergyOuterKeeper" || t.taskName == "harvestEnergyOuterCarry"
            || t.taskName == "harvestEnergyOuterCarryRoadBuilder"
            || t.taskName == "harvestMineralOuterKeeper" || t.taskName == "harvestMineralOuterCarry"
            || t.taskName == "buildOuterMineralContainer"));
        if (!outerTask) return false;
        let fleeLatched = creep.memory.keeperFleeing && Game.time - creep.memory.keeperFleeing <= 200;
        let hunter = creep.pos.findInRange(FIND_HOSTILE_CREEPS,
            fleeLatched ? OUTER_KEEPER_FLEE_LATCH_RANGE : OUTER_KEEPER_FLEE_RANGE)
            .find(pro.outerHostileIsThreat);
        if (!hunter) {
            if (creep.memory.keeperFleeing) delete creep.memory.keeperFleeing;
            return false;
        }
        // A pinned Keeper can still switch targets and hit passing haulers.
        // Keep the miner exemption, but protect cargo on both legs of the trip.
        const hauling = tasks.some(t => t && (t.taskName === "harvestEnergyOuterCarry"
            || t.taskName === "harvestEnergyOuterCarryRoadBuilder"));
        if (!hauling && hunter.owner && hunter.owner.username == "Source Keeper"
            && pro.defenseAllies(creep.room).some(d => d && d.memory
                && d.memory.role == "outerHarvestDefenser"
                && !d.memory.keeperHealing
                && d.pos && d.pos.getRangeTo(hunter.pos) <= 1)) {
            if (creep.memory.keeperFleeing) delete creep.memory.keeperFleeing;
            return false;
        }
        creep.memory.keeperFleeing = Game.time;
        // 矿工最多带 50 能量；背着它移动重量 +1，8W/8M 的净速度会从 1 格/tick
        // 掉到 0.5 格/tick，被出窝 Keeper 从 2 格贴脸连咬 9 口（实测 900 血）。
        // 丢弃这 50 能量换满速甩开；外矿搬运（可带 1650）不丢。
        if (creep.memory.role == "harvestEnergyKeeper" && creep.store
            && (creep.store[RESOURCE_ENERGY] || 0) > 0) creep.drop(RESOURCE_ENERGY);
        else if (creep.hits < creep.hitsMax && typeof creep.getActiveBodyparts === "function"
            && creep.getActiveBodyparts(HEAL) > 0) creep.heal(creep);
        let step = pro.outerKeeperFleeStep(creep, hunter);
        if (step) pro.defenseStep(creep, step, 0);
        return true;
    },
    /**
     * 中九房近战收割者：参考 Overmind SourceReaperOverlord 的 zerglings.sourceKeeper
     * （25MOVE/20ATTACK/5HEAL，RCL7 起），调整为 25MOVE/22ATTACK/3HEAL——满速 50 部件、
     * 更高 ATTACK 抢在 Keeper 咬死前打完。近战对拼时引擎会结算 attackBackPower：
     * 22 ATTACK 每次贴身同时打出 660 本体 + 660 反击 = 1320 伤害，约 4 tick 清一只
     * Keeper（RA kiter 保守风筝只有 ~75 伤害/tick，落后一个数量级）。四窝中九房编制 2 只，
     * 同房集火同一只 Keeper，避免两只同源 Keeper 贴脸时单只被反杀。
     * body 顺序 [MOVE20, ATTACK21, HEAL4, MOVE5]（3930E，50 部件）：
     * 前 20 MOVE 保住前 3 拍满额 21 ATTACK 输出（1260/tick，4×1260=5040 同样 4 拍击杀 5000 HP Keeper），
     * 尾置 5 MOVE 防止受伤失速罚站；4 HEAL = 48/tick，脱战回满比 3 HEAL 快 20 tick（62t vs 82t 完整周期）。
     */
    outerKeeperMeleeDefenseBody() {
        return ManagerCreeps.calcBodyPart([[MOVE, 20], [ATTACK, 21], [HEAL, 4], [MOVE, 5]]);
    },
    /**
     * 防守爬驻守站位（用户 2026-12-06）：道路/容器/贴边格都算堵路。
     * 实测 E53S22 边境门格 (26,0)/(26,49)：驻守爬停在门口被路过车流挤得
     * 两侧来回横跳几百 tick。附近找一个离边界 ≥2 格、不在道路/容器/别人
     * 身上的空位走过去。返回 false = 附近没有可站的地方（调用方按用户
     * 允许的方式回收）。
     */
    parkOuterDefender(creep) {
        if (!creep || !creep.pos) return true;
        const pos = creep.pos;
        const inner = p => p.x >= 2 && p.x <= 47 && p.y >= 2 && p.y <= 47;
        // 用户 2026-12-07：lookFor(LOOK_CREEPS) 会把自己也算进去 —— 旧写法永远
        // 认为脚下「被占」，每 tick 重新挑相邻格，驻守爬在 (9,2)/(9,3) 左右横跳。
        const blocked = (p, self) => {
            if (typeof p.lookFor !== "function") return false;
            if ((p.lookFor(LOOK_STRUCTURES) || []).some(s => s.structureType === STRUCTURE_ROAD
                || s.structureType === STRUCTURE_CONTAINER)) return true;
            return (p.lookFor(LOOK_CREEPS) || []).some(c => c !== self);
        };
        // 驻守点不能是「走不出去」的死角：至少有一个可走邻格。
        const open = p => {
            for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
                if (!dx && !dy) continue;
                const x = p.x + dx, y = p.y + dy;
                if (x < 0 || x > 49 || y < 0 || y > 49) continue;
                const q = new RoomPosition(x, y, p.roomName);
                if (typeof q.walkable !== "function" || q.walkable()) return true;
            }
            return false;
        };
        if (inner(pos) && !blocked(pos, creep) && open(pos)) return true;
        for (let r = 1; r <= 3; r++) {
            let best;
            for (let dx = -r; dx <= r && !best; dx++) for (let dy = -r; dy <= r; dy++) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
                const x = pos.x + dx, y = pos.y + dy;
                if (x < 2 || x > 47 || y < 2 || y > 47) continue;
                const tile = new RoomPosition(x, y, pos.roomName);
                if (typeof tile.walkable === "function" && !tile.walkable()) continue;
                if (blocked(tile, creep) || !open(tile)) continue;
                best = tile;
                break;
            }
            if (best) {
                creep.moveTo(best, { reusePath: 10 });
                return true;
            }
        }
        return false;
    },
    healOuterAfterInvader(creep) {
        if (!creep.getActiveBodyparts(HEAL)) return false;
        let patient, distance = Infinity;
        for (const ally of pro.defenseAllies(creep.room)) {
            if (ally === creep || ally.spawning || !(ally.hits < ally.hitsMax)) continue;
            const range = creep.pos.getRangeTo(ally);
            if (range < distance || (patient && range === distance
                && ally.hits / ally.hitsMax < patient.hits / patient.hitsMax)) {
                patient = ally;
                distance = range;
            }
        }
        if (patient && distance <= 1) {
            creep.heal(patient);
            return true;
        }
        const hurt = creep.hits < creep.hitsMax;
        if (hurt) creep.heal(creep);
        if (patient) {
            if (!hurt && distance <= 3) creep.rangedHeal(patient);
            pro.defenseStep(creep, patient, 1);
        }
        return !!patient || hurt;
    },
    /**
     * 没有敌人时该贴哪个窝。
     *
     * ★ 2026-10-20 重写（用户：defenser 不干活、没人去打最后那只 keeper）。
     *
     * 原策略是「有倒计时就守**最快要出**的那个窝」，有两个致命后果（实测 W34N55）：
     *   · **同组两只爬都选中同一个窝**（哨位不分摊）⇒ 同组另一个窝永远没人；
     *   · keeper **活着**的窝 `ticksToSpawn` 恒为 undefined（窝上还有 keeper 时不会再排
     *     下一只），于是在「选倒计时最小」里**永远垫底** ⇒ 最该打的窝排最后。
     * 结果：keeper 满血 5000/5000 站在 (4,16)（紧贴 7,17 窝）一整天没人碰，而两只防守爬
     * 都守在 30 多格外的 41,14；另一组两只在 36,29 附近来回对调、净位移为 0。
     *
     * 现在的规则：
     *   1. 先排优先级：**有活体 keeper 的窝优先**，其次按出怪倒计时（小的先）。
     *   2. 同组人够（≥ 窝数）→ 按**同伴名字序**取自己的槽位，一人守一个窝，确定性分工
     *      （名字不变 ⇒ 槽位不变，不会来回抢）。
     *   3. 人比窝少 → 有 keeper 的窝钉住（不清掉它，矿工就会被咬），否则按 dwell 轮换。
     *
     * 返回要贴的窝；返回 null 表示「本 tick 原地不动」（轮换取到 dwell 没到时）。
     */
    outerDefensePatrolTarget(creep, posts) {
        let activeLairs = pro.defenseLairsForWork(creep.room);
        if (activeLairs.length && activeLairs.length < pro.defenseLairs(creep.room).length) {
            posts = activeLairs;
        }
        let hot = Object.create(null);
        pro.defenseHostiles(creep.room).forEach(h => {
            if (!h.owner || h.owner.username != "Source Keeper") return;
            for (let l of posts) {
                if (h.pos.getRangeTo(l.pos) <= OUTER_DEFENSE_GUARD_RADIUS) hot[l.id] = true;
            }
        });
        // **稳定序：按 lair id 排，绝不能按 ticksToSpawn。**
        // 倒计时此消彼长，按它排会让已经站好的两只爬互换岗位（实测 60 tick 内 0485 与 1115
        // 就互换了，各自要白走 30 多格）。
        let stable = posts.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        let hotPosts = stable.filter(l => hot[l.id]);
        let mates = pro.defenseAllies(creep.room)
            .filter(c => c.memory.role == "outerHarvestDefenser"
                && c.memory.defenseGroup === creep.memory.defenseGroup)
            .map(c => c.name).sort();
        let slot = mates.indexOf(creep.name);

        // 人够（同组爬数 ≥ 窝数）→ **一人一窝**：槽位由「名字在同伴里的序号」定，
        // 与倒计时无关 ⇒ 确定性、不漂移、不重复。三只爬两个窝时第三人跟第一人同窝。
        if (slot >= 0 && mates.length >= stable.length) {
            delete creep.memory.patrolIdx;
            delete creep.memory.patrolArrive;
            return stable[slot % stable.length];
        }

        // 人比窝少：有 keeper 的窝优先（不清掉它，矿工就会被咬），
        // 其次提前走到本组 ticksToSpawn 最小的窝蹲守（Overmind getNextTargetLair）。
        // 因为 posts 已按 defenseGroup 拆分，不同组的守军不会扎堆同一个窝。
        if (hotPosts.length) {
            delete creep.memory.patrolIdx;
            delete creep.memory.patrolArrive;
            return hotPosts[0];
        }
        let soonest = stable
            .filter(l => Number.isFinite(l.ticksToSpawn))
            .sort((a, b) => (a.ticksToSpawn - b.ticksToSpawn)
                || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
        if (soonest) {
            delete creep.memory.patrolIdx;
            delete creep.memory.patrolArrive;
            return soonest;
        }
        // 轮换索引**只能在「已经到达并待够」之后才前进**。
        // 原写法是「只要不在 range 1 就先 idx+1 再走向新目标」⇒ 每 tick 目标在两个窝之间
        // 翻转，爬原地来回对调、净位移为 0（实测 W34N55 两只在 (23,31)/(22,32) 之间
        // 互换了 200+ tick，fatigue 一直 32 却没走出去）。
        let idx = creep.memory.patrolIdx || 0;
        if (idx >= stable.length) idx = 0;
        let wp = stable[idx];
        if (creep.pos.inRangeTo(wp.pos, 1)) {
            if (creep.memory.patrolArrive === undefined) { creep.memory.patrolArrive = Game.time; return null; }
            if (Game.time - creep.memory.patrolArrive < pro.outerDefenseDwell(stable)) return null;
            idx = (idx + 1) % stable.length;
            creep.memory.patrolIdx = idx;
            delete creep.memory.patrolArrive;
            wp = stable[idx];
        }
        return wp;
    },
    outerDefensePosts(creep) {
        let room = creep.room;
        // 走房间缓存访问器（内部优先 room.getHostileStructures），否则每只防守爬
        // 每 tick 一次裸 room.find(FIND_HOSTILE_STRUCTURES)。
        // 顺序必须与 outerDefense / hostileDefenseGroup 一致：那份顺序就是
        // outerDefenseLairGroups 的缓存键（见 defenseLairs）。
        let lairs = pro.defenseLairs(room);
        if (!lairs.length) return [];
        let groups = pro.outerDefenseLairGroups(room, lairs);
        let keys = groups.map(g => pro.defenseGroupKey(g));
        // 分组号：默认/越界/或者自己这组已经比别组挤，就重新挑人最少的那组。
        // 统计时排除自己，否则两只爬会互相把对方挤走、来回抖。
        let cnt = [];
        for (let i = 0; i < groups.length; i++) cnt.push(0);
        pro.defenseAllies(room).forEach(c => {
            if (c === creep) return;
            if (c.memory.role == "outerHarvestDefenser" && c.memory.defenseGroup >= 0
                && c.memory.defenseGroup < groups.length) cnt[c.memory.defenseGroup]++;
        });
        let least = Math.min.apply(null, cnt);
        // 优先认**记下来的岗位**（出生时就写好，接替兵继承自被接替者）：
        // 目标那组窝还在 → 就守这一组，不再「看谁少往谁那儿跑」。
        // 这样分工是记忆里的、稳定的：老兵死那一刻新人已经在原来的岗位上，
        // 不会两只爬互相对调岗位来回抖（用户 10-04：接替的爬没有储存目标信息）。
        let g = keys.indexOf(creep.memory.defenseLairIds);
        if (g < 0) {
            // 岗位的窝没了（分组表重算过）→ 用记下来的组号兜；组号也越界 → 挑人最少的组
            g = creep.memory.defenseGroup;
            if (g === undefined || g < 0 || g >= groups.length) g = cnt.indexOf(least);
        }
        // 均衡：只要**自己这组比别组挤**，就换到人最少的那组。
        //
        // 原来这里有一道 `creep.memory.defenseLairIds === undefined` 的前置条件，
        // 意思是「只给从没定过岗的老爬做一次均衡」。后果是：一旦出生时把
        // **同一组的 defenseLairIds 写给了所有防守爬**（2026-10-20 实测 W34N55：
        // 4 只爬的 defenseLairIds 完全相同，都是同一个 49 字符组键），
        // 这个记忆就永远"已定义"，均衡再也不执行 → 4 只全挤在一组、另一组（西侧的
        // 7,17 / 7,38）整组无人，keeper 站在那儿满血 5000/5000 没人打。
        //
        // 现在无条件均衡。稳定性靠下面「排除自己」的计数保证：移动方一拍之后
        // 两组计数相等，不会再来回对调（10-04 的抖动问题是两只互相挤，而非均衡本身）。
        if (cnt[g] > least) g = cnt.indexOf(least);
        // 覆盖兜底：**别组一个人都没有**时，才允许离开自己记下来的岗位去补位。
        //
        // 为什么需要它：工位稳定之后就没人「看谁少去哪」了，而岗位的交接总有
        // 对不上的时候 —— 实测 W34N55 的接替兵是在部署前出生的、按老规则落到了
        // g0，原 g1 那只一死，g1 就整组没人（两个窝的 keeper 没人管）。
        // 判据刻意很窄：只补**空组**，不拣「人少的组」——
        //   · 2/1 的分工不会来回对调（两组都有人 → 都不动）；
        //   · 自己那组还有别人（cnt[g] > 0）才准走，所以不会把本组走空。
        if (cnt[g] > 0) {
            let empty = cnt.indexOf(0);
            if (empty >= 0 && empty != g) g = empty;
        }
        creep.memory.defenseGroup = g;
        creep.memory.defenseLairIds = keys[g];
        return groups[g] || [];
    },
    /**
     * 把 lair 两两配对，使「每组内部来回要走的路」最短 —— **按真实寻路距离**，
     * 不是按坐标排序后对半切。
     *
     * 坐标排序是拍脑袋的：W34N55 里 (7,17) 和 (7,38) 直线只差 21 格，看着像
     * "西边一对"，但中间隔着一道墙，**实际要绕 83 格**；而 (36,29)↔(41,14)
     * 只要 14 格。按坐标切出来的分组是
     *   {(7,17),(7,38)}=83 + {(36,29),(41,14)}=14   合计 97
     * 最优其实是
     *   {(7,17),(41,14)}=42 + {(7,38),(36,29)}=26   合计 68
     * 差了 30%。
     *
     * 这里是小规模（n ≤ 6）的最小权完美匹配：枚举所有「两两配对」的分法，
     * 取代价（各组内部距离之和）最小的一种。lair 不会移动，结果按 lair id
     * 集合缓存进 room.memory，只算一次 —— 不会每 tick 跑 PathFinder。
     */
    /**
     * 该房当前**在役 + 在途**的防守爬（按任务栈的目标房名全局统计）。
     *
     * 为什么不能用 `spawnRoom.creeps("outerHarvestDefenser")`：那只能看到「物理上
     * 还在出兵房里的爬」——已经到岗站在外矿房里的那只看不见，于是
     *   ① 编制判断永远差一只 → 每 6 tick 都再派一只（实测 W34N55 的接替兵
     *      间隔只有 144 tick，一路白吃 spawn 队列和 5300 能量）；
     *   ② 老兵的 ttl 提前量失去意义（真正该被接替的那只根本没进 front）。
     * 防守爬的任务栈在出生时就写好了目标房名（generatorOuterHarDefenseTask），
     * 所以按 headTask().roomName 全局数既能算在役的、也能算在途的。
     *
     * 每 tick 只扫一遍 Game.creeps，结果缓存在 Game 上给全房共用。
     */
    outerDefenseAssignments(roomName) {
        if (Game._outerDefAssignTick != Game.time) {
            Game._outerDefAssignTick = Game.time;
            let all = Game._outerDefAssignAll = {};
            for (let name in Game.creeps) {
                let c = Game.creeps[name];
                if (c.memory.role != "outerHarvestDefenser") continue;
                let t = c.headTask && c.headTask();
                if (!t || !t.roomName) continue;
                (all[t.roomName] = all[t.roomName] || []).push(c);
            }
        }
        return Game._outerDefAssignAll[roomName] || [];
    },
    /**
     * T3 强化的「invader 小队」防守爬该不该回主房回收。
     *
     * 背景：invader **远程风筝小队**（≥2 只 Invader 爬）会把我们的防守爬临时换成
     * T3 远程体型（squadBody：TOUGH2 / RA22 / HEAL6 / MOVE20 = 30 个强化部件，
     * ≈900 单位化合物 + 7010 能量）。小队清完之后这只爬没有别的活，如果不管它，
     * 它就只在窝区巡逻到老死 —— 那 900 单位化合物白烧（用户 10-04 指示：打完回
     * 主房回收，可以 unboost，也可以直接在 spawn 旁边回收）。
     *
     * 选 **spawn.recycleCreep**（`recycleCreep` 任务自己会走回主房、贴到 spawn 旁边
     * 再回收）而不是 lab.unboostCreep，账是这样的：
     *   · 引擎 `_die(creep, 1.0)` 的返还是按**剩余寿命比例** dropRate=ttl/1500 算的
     *     （`src/processor/intents/creeps/_die.js`）：每个强化部件返还
     *     `LAB_BOOST_MINERAL(30) × ttl/1500` 单位化合物 + 部件能量。
     *     刚打完的爬 ttl ≈ 1300~1400 → 每部件拿回 26~28 单位。
     *   · unboost 只返还 `LAB_UNBOOST_MINERAL = 15`（固定，与 ttl 无关），而且要把
     *     那座 lab 冷却 ≈ Σ 部件数 × 反应时间 × 15/5 tick（T3 反应时间 60~150）
     *     —— 30 个部件 ≈ 4000~6000 tick，等于把强化产线停半天。
     *   所以「直接回收」在 ttl > 750 时**回收的化合物更多、还顺带拿回部件能量、
     *   且不动 lab**。只有爬已经老了（ttl < 700，见 prototype_creep.recycleCreep）
     *   才先走 lab unboost —— 那时 15 > 30×ttl/1500，化合物比 lab 冷却值钱。
     *
     * 触发条件：T3 强化过 + **已在目标房内** + 连续 OUTER_DEFENSE_RECYCLE_QUIET tick
     * 没见过 Invader 爬。用 `memory.invaderLastSeen` 记「最后一次见到 Invader 的时刻」：
     * 见到就刷新；到场时没见到（例如另一只防守爬先清完了）就从到场那 tick 起算。
     * 只在目标房内起算，行军途中不会误触发。
     */
    squadDefenderShouldRecycle(creep, task) {
        if (!creep || !task || !task.roomName) return false;
        if (!creep.room || creep.room.name != task.roomName) return false;   // 到场再判
        if (!creep.body || !creep.body.some(p => p.boost)) return false;     // 只有 T3 小队体型
        let invaders = creep.room.find(FIND_HOSTILE_CREEPS)
            .filter(c => c.owner && c.owner.username == "Invader" && pro.outerInvaderIsAggressive(c));
        if (invaders.length) {
            creep.memory.invaderLastSeen = Game.time;
            return false;
        }
        if (!creep.memory.invaderLastSeen) creep.memory.invaderLastSeen = Game.time;
        return Game.time - creep.memory.invaderLastSeen > OUTER_DEFENSE_RECYCLE_QUIET;
    },
    /**
     * 该外矿房需要几只防守爬（编制）。
     *
     * 基线 `OUTER_DEFENSE_TARGET_CNT`（2）：一只盯 2 个窝轮值，够覆盖出怪周期。
     *
     * **超过 2 只 keeper 时按 1 只防守爬对 1 只 keeper 加编**（上限 4 = lair 数，
     * 同时存在的 keeper 不会多过窝数）。战斗账：{A22,H11,M17} 单挑 keeper 稳赢
     * （8 tick 打完，自身还剩 ~2800/5000 血），但 1 打 2 必死（range 1 吃 800/发，
     * 7 tick 被打空）。实测 W34N55（4 个 lair）攒了 3 只 keeper 时，2 只防守爬
     * 连同 4 只矿工在一波里全被打掉 —— 编制按「窝数/巡逻覆盖」定，没跟上敌情。
     *
     * 这个数同时给「派兵」和「满员闸」用：编制不满 → 该矿只守不产，keeper
     * 先被打掉、防守到位后才放矿工进去。没有视野时退回基线（不凭想象加派）。
     *
     * 例外：房里出现 ≥2 只 Invader 爬（远程风筝小队）时编制固定 **1** —— 那时
     * 防守爬会换 T3 远程体型，一只就够（见下面 invader 分支的说明）。
     */
    /**
     * 无威胁的**普通矿房**（没有 keeper 窝）里，安静的防守爬应当退役回主房。
     * keeper 房永远需要驻守（窝会持续出 keeper），只要还有 lair 就一律留下。
     */
    outerDefenderIdleShouldRetire(creep, room) {
        if (!creep || !creep.memory || !room) return false;
        // 单元测试的 room 桩 / 无视野伪 room：一律不退役
        if (typeof room.find != "function") return false;
        if (pro.defenseLairs(room).length) { delete creep.memory.idleSince; return false; }
        // 有可拆的 core = 有活干，别按“闲置”退役（用户 2026-12-06）。
        if (pro.defenderCoreTarget(room)) { delete creep.memory.idleSince; return false; }
        let hostiles = pro.defenseHostiles(room).filter(h => pro.outerHostileIsThreat(h));
        if (hostiles.length) { delete creep.memory.idleSince; return false; }
        // **超编立刻退**：编制 1 只却站着 2 只（历史遗留、或单个 invader 清完没退），
        // 按 ttl 最长者留一只，其余立刻回收 —— 不用等 300 tick 安静期。
        try {
            let mates = pro.outerDefenseAssignments(room.name);
            let quota = pro.outerDefenseQuota(room, room.name);
            if (mates.length > quota) {
                let keep = mates.slice().sort((a, b) =>
                    (b.ticksToLive || 0) - (a.ticksToLive || 0) || (a.name < b.name ? -1 : 1))[0];
                if (keep && keep.name !== creep.name) return true;
            }
        } catch (e) { /* 单元测试桩缺 FIND_* 全局：跳过超编判定，游戏里不会走到 */ }
        if (!creep.memory.idleSince) { creep.memory.idleSince = Game.time; return false; }
        return Game.time - creep.memory.idleSince > OUTER_DEFENDER_IDLE_RECYCLE;
    },
    outerDefenseQuota(room, roomName) {
        // 基线可用 Memory.marketSettings.outerDefenseBase 覆盖（缺省 2）：
        // 设成 1 = 只留一只防守爬兜整个房间。逐 tick 模拟（含地形/现有道路/受伤降速）
        // 显示单只走完 4 个窝的闭环只要 168 tick / 300（44% 余量）——**来得及**，
        // 但代价在别处：① 每个矿点被 keeper 占着的时长翻倍 → 矿工停工时间变长；
        // ② 单点故障：唯一那只死了要 150+ tick 才补上，期间 keeper 屠矿工；
        // ③ invader 小队来时它去接战 = 4 个窝全空（两只可以一只接战一只守窝）。
        let base = Number(Memory.marketSettings && Memory.marketSettings.outerDefenseBase)
            || OUTER_DEFENSE_TARGET_CNT;
        base = Math.max(1, Math.min(4, base));
        roomName = roomName || (room && room.name);
        if (!room) {
            let mem = (roomName && Memory.rooms[roomName]) || {};
            // **keeper 房优先按缓存的窝数算**：顺序颠倒的话，「看到过 1 只 invader ⇒ 1」
            // 会把中九房（4 窝）压到 1 只 —— 那套编制逻辑属于普通外矿房，不能混用。
            let lairs = Number(mem.outerLairCount) || 0;
            if (lairs) return (pro.outerMineralOff(roomName) && lairs <= 4) ? 1 : Math.max(base, Math.min(4, Math.ceil(lairs / 2)));
            // 普通外矿房（没有 lair 记录）：一只防守就够，不凭想象加派。
            // 「没视野」正是外矿最常见状态，旧实现退回 base=2 ⇒ 单 invader 房间长期派 2 只。
            return 1;
        }
        let hostiles = room.find(FIND_HOSTILE_CREEPS);
        // 双怪只由专项策略评估，最多一只近战，不挂 T3；打不过则维持撤退。
        // 只剩 heal-only Invader 不算威胁（用户 2026-11-29）。
        let invaders = hostiles.filter(c => c.owner && c.owner.username == "Invader"
            && pro.outerInvaderIsAggressive(c));
        let otherHostiles = hostiles.filter(c => !(c.owner && c.owner.username == "Invader"));
        if (hostiles.length && !invaders.length && !otherHostiles.length) {
            let lairs = room.find(FIND_STRUCTURES)
                .filter(s2 => s2.structureType == STRUCTURE_KEEPER_LAIR).length;
            if (!lairs) return 0;                 // 只剩 heal-only Invader：房间已安全
        }
        if (invaders.length >= 2) return 1;
        // 单个 Invader：一只防守就够（用户 2026-11-18）。有 lair 的 keeper 房仍按
        // 「一爬管两窝」的旧口径，避免为了一只 invader 额外加编。
        // **单只 invader：两类房间要分开算**（用户 2026-11-21 纠正）。
        //
        //   · 中九 keeper 房（有 lair）：防守对象是 **keeper**（每 300 tick 出窝），
        //     编制按窝数「一爬管两窝」算，单只 invader 只影响「谁去打它」，
        //     **不压缩编制** —— 压到 1 只等于让一只爬同时守 4 个窝再兼打 invader。
        //   · 普通外矿房（无 lair）：单只 invader 就是全部威胁，一只防守足够。
        if (invaders.length === 1) {
            let lairs = room.find(FIND_STRUCTURES)
                .filter(s2 => s2.structureType == STRUCTURE_KEEPER_LAIR).length;
            if (lairs) return Math.max(1, Math.min(4, Math.ceil(lairs / 2)));
            return 1;
        }
        // 用户 2026-10-20：编制改成按 **lair 数量 ÷ 2**（一爬管两个窝），不再按 Source Keeper 数量 1:1。
        // 一个 source keeper 房是 **4 个 lair / 3 个源** —— 按源数或按 keeper 数都会算错：
        // 实测 W34N55 开局 3 只 keeper ⇒ 派了 3 只，清到只剩 1 只后第 3 只就白站（且没有退役逻辑）。
        // 4 lair ⇒ ceil(4/2) = 2 只，正好是「一只盯两窝」的原始设计。
        let activeLairs = pro.defenseLairsForWork(room).length;
        if (activeLairs === 3) return 1;
        let lairs = room.find(FIND_STRUCTURES).filter(s2 => s2.structureType == STRUCTURE_KEEPER_LAIR).length;
        if (lairs) return Math.max(base, Math.min(4, Math.ceil(lairs / 2)));
        // 没视野 / 拿不到 lair 数据时按 Source Keeper 数退回旧口径。
        let keepers = hostiles.filter(c => c.owner && c.owner.username == "Source Keeper").length;
        let otherFoes = hostiles.some(c => !(c.owner && c.owner.username == "Invader"));
        // 普通外矿房的玩家/其它敌对：一只近战就够（用户 2026-12-03）。
        if (keepers == 0 && otherFoes) return 1;
        return Math.max(base, Math.min(4, keepers));
    },
    /**
     * 该敌人贴在**哪个防守组的窝**边上（返回组号；不在任何窝的守卫半径内 → undefined）。
     *
     * 分组表由 outerDefenseLairGroups 按真实寻路距离算出并缓存进 room.memory，
     * 与 outerDefensePosts 用的是同一份 —— 两边不会打架。
     */
    hostileDefenseGroup(room, lairs, hostile) {
        if (!room || !room.memory || !lairs || !lairs.length) return undefined;
        let groups = pro.outerDefenseLairGroups(room, lairs);
        for (let gi = 0; gi < groups.length; gi++) {
            if (pro.nearDefensePosts(hostile.pos, groups[gi])) return gi;
        }
        return undefined;
    },
    outerDefenseLairGroups(room, lairs) {
        // 键是「lair id 按传入顺序 join」⇒ **所有调用点必须传同一个顺序**。
        // 现在三处（outerDefense / outerDefensePosts / outerDefenseAssignmentForSpawn）
        // 统一走 `defenseLairs(room)`（坐标排序 + 同 tick 缓存），所以键是稳定的；
        // 原来 outerDefense 传的是 room.find 的引擎顺序、outerDefensePosts 传的是
        // 坐标排序顺序，两边每 tick 互相把对方的缓存打掉 —— 整组 PathFinder
        // （4 个窝 = 6 次跨房寻路）被反复重算，那是 outerHarvestDefenser
        // 1.16 CPU/只的主因。新增调用点时请务必也用 defenseLairs。
        let key = lairs.map(e => e.id).join(",");
        let mem = room.memory;
        if (mem.defenseLairGroups && mem.defenseLairGroupsKey == key) {
            let byId = {};
            lairs.forEach(e => byId[e.id] = e);
            let cached = mem.defenseLairGroups.map(ids => ids.map(id => byId[id]).filter(e => e));
            if (cached.length && cached.every(x => x.length)) return cached;
        }
        let n = lairs.length;
        let dist = [];
        for (let i = 0; i < n; i++) {
            dist.push([]);
            for (let j = 0; j < n; j++) {
                if (i == j) dist[i].push(0);
                else if (j < i) dist[i].push(dist[j][i]);
                else {
                    let p = PathFinder.search(lairs[i].pos, lairs[j].pos,
                        { maxRooms: 1, plainCost: 1, swampCost: 5, range: 1 });
                    dist[i].push(p && p.path ? p.path.length : 999);
                }
            }
        }
        let target = Math.ceil(n / OUTER_DEFENSE_LAIRS_PER_CREEP);
        let best = null, used = [], cur = [];
        let evalCur = () => {
            if (cur.length != target) return;
            let cost = 0;
            cur.forEach(g => {
                let mx = 0;
                for (let a = 0; a < g.length; a++) {
                    for (let b = a + 1; b < g.length; b++) mx = Math.max(mx, dist[g[a]][g[b]]);
                }
                cost += mx;
            });
            if (!best || cost < best.cost) best = { cost: cost, groups: cur.map(g => g.slice()) };
        };
        let rec = () => {
            if (cur.length > target) return;
            let i = -1;
            for (let k = 0; k < n; k++) if (!used[k]) { i = k; break; }
            if (i < 0) { evalCur(); return; }
            used[i] = true;
            for (let j = i + 1; j < n; j++) {
                if (used[j]) continue;
                used[j] = true;
                cur.push([i, j]);
                rec();
                cur.pop();
                used[j] = false;
            }
            cur.push([i]);
            rec();
            cur.pop();
            used[i] = false;
        };
        rec();
        let groups = best ? best.groups.map(g => g.map(k => lairs[k])) : [lairs];
        mem.defenseLairGroupsKey = key;
        mem.defenseLairGroups = groups.map(g => g.map(e => e.id));
        return groups;
    },
    /**
     * 两个窝之间来回跑时，每个窝待多久（见 OUTER_DEFENSE_LAIR_CYCLE 的推导）。
     * 可用 Memory.marketSettings.outerDefensePatrolDwell 直接指定固定值覆盖。
     */
    outerDefenseDwell(posts) {
        let fixed = Number(Memory.marketSettings && Memory.marketSettings.outerDefensePatrolDwell);
        if (fixed > 0) return fixed;
        if (posts.length < 2) return OUTER_DEFENSE_PATROL_DWELL;
        let a = posts[0].pos, b = posts[1].pos;
        let travel = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
        let dwell = Math.round((OUTER_DEFENSE_LAIR_CYCLE - travel * 2) / 2);
        return Math.max(OUTER_DEFENSE_MIN_DWELL, Math.min(OUTER_DEFENSE_MAX_DWELL, dwell));
    },
    /** 该位置是否在这组窝的接战半径内 */
    nearDefensePosts(pos, posts) {
        if (!posts || !posts.length) return true;   // 没有窝就不限制，退回原来的全房接战
        for (let p of posts) {
            if (pos.roomName == p.pos.roomName && pos.getRangeTo(p.pos) <= OUTER_DEFENSE_GUARD_RADIUS) return true;
        }
        return false;
    },
    /**
     * 外矿防守爬的派发与轮换。
     *
     * 原来的轮换条件有 bug：
     *   if (defenser && ttl>170 && !hasSendSpawn && length>1) return;
     * 一旦 hasSendSpawn 被置成 true，`!hasSendSpawn` 恒为 false → 条件恒假 →
     * 每 6 tick（本文件的 exec 频率）补生一只防守爬。加上防守爬进去就被 keeper
     * 打死（体型与敌情脱节 + 贴身不自愈，见 getOuterHarDefenseBodyConfig 与
     * outerDefense 的注释），就成了「生一只、死一只」的无限补员。
     *
     * 现在的规则（编制数见 outerDefenseQuota）：
     *   - 一只都没有 → 生
     *   - 最老的快死了（ttl <= outerDefenseReplaceLead）且还没派过接替 → 生一只接替，并打标记（**一次只派一只**）
     *   - 在役 + 在途的数量不足编制（有威胁的房 2 只起、keeper 更多时按 1:1 加编）→ 生
     *   - 普通外矿房：只有真的看到敌人 / lair / invaderCore 才派，且已有就不派
     */
    trySpawnOuterDefenser(roomName, spawnRoom, isInvader) {
        // 不能用 spawnRoom.spawnFailure 早返回：它只是「本 tick 有过一次失败」
        // 的粘滞标记（主房 keeper/carrier/upgrader 付不起或 spawn 正忙都会置真），
        // 拿它挡防守爬会让「敌人在场但 spawn 空闲」时也永远不试。真正的判据交给
        // StationHive.trySpawn（没有空闲 spawn / 付不起时会自己置位）。
        let targetName = roomName.name || roomName;
        let harRoom = Game.rooms[targetName];
        // 占矿房里的**玩家**敌对由占矿爬（AMH 近战）负责，不再叠一只常规防守爬；
        // 只有确实有 Invader 时才保留常规防御（2026-12-03 用户：一只就够了）。
        if (harRoom && Memory.contestRooms && Memory.contestRooms[targetName]) {
            let hasInvader = harRoom.find(FIND_HOSTILE_CREEPS)
                .some(c => c.owner && c.owner.username == "Invader");
            if (!hasInvader) return null;
        }
        let sourceMemory = Memory.rooms[targetName];
        let data = sourceMemory && sourceMemory[pro.stationName]
            && _.values(sourceMemory[pro.stationName]).find(e => e && e.id);
        const keeperRoom = pro.isKeeperRoom(harRoom, targetName);
        if (keeperRoom && data) {
            let squadCfg = pro.keeperInvaderSquadPlan(harRoom, spawnRoom, data, targetName);
            if (squadCfg) {
                let tasks = pro.generatorOuterHarDefenseTask(data, { keeperInvaderRa: true });
                tasks.push(StationLab.generatorBoostResTask(squadCfg.boostRes, spawnRoom).head());
                let name = StationHive.trySpawn(spawnRoom, spawnRoom.name, squadCfg.body, "outerHarvestDefenser", tasks);
                if (name && Game.creeps[name]) {
                    Game.creeps[name].memory.keeperInvaderRa = true;
                    Game.creeps[name].memory.directRecycle = true;
                    Game.creeps[name].memory.squadBoostRes = squadCfg.boostRes;
                }
                return name;
            }
        }
        let retreat = pro.outerRetreatState(targetName);
        if (global.OuterInvaderDefense) {
            const result = OuterInvaderDefense.dispatch(targetName, spawnRoom, harRoom, pro.generatorOuterHarDefenseTask);
            if (result.handled) return result.name;
        }
        // Legacy dispatch cannot re-open a failed NPC pair or bypass visible
        // group intel. A new single is eligible as soon as vision confirms it.
        if (harRoom ? pro.outerInvaderCount(harRoom) > 0 : retreat?.npc || retreat?.count >= 2) return null;
        if (!data) return;

        // 在役 + 在途的防守爬（见 outerDefenseAssignments：必须按任务栈全局数，
        // 只数「还站在出兵房里的」会永远差一只 → 每 6 tick 白派一只）。
        // front = 最老的那只（ttl 最小的）；还在出生的（ttl undefined）排最后。
        let defensers = pro.outerDefenseAssignments(targetName).slice();
        defensers.sort((a, b) => (a.ticksToLive || 9999) - (b.ticksToLive || 9999));
        let front = defensers.head();
        let quota = pro.outerDefenseQuota(harRoom, targetName);

        let needSpawn = false;
        let replacingFront = false;
        if (isInvader) {
            if (!front) needSpawn = true;
            else if (front.ticksToLive <= pro.outerDefenseReplaceLead(targetName, spawnRoom)) {
                // 派接替：hasSendSpawn 保证「对同一只老爬只派一次」，避免每 6 tick 重复生。
                //
                // 但光有这个标记会把补员锁死：如果那次派出的接替**已经死了**（被打死、
                // 或者路上损耗），标记仍在，老那只又已经低于提前量，就再也不会补 ——
                // 防守直接断档。所以场上数量掉回目标以下时，必须无视标记继续补。
                if (!front.memory.hasSendSpawn || defensers.length < quota) {
                    needSpawn = true;
                    replacingFront = true;
                }
            }
            else if (defensers.length < quota) needSpawn = true;
        } else {
            // 普通外矿：确认有威胁才派
            if (!harRoom) return;
            let em = harRoom.find(FIND_HOSTILE_CREEPS).filter(h => pro.outerHostileIsThreat(h)).head();
            if (!em) em = harRoom.find(FIND_HOSTILE_STRUCTURES)
                .filter(e => e.structureType == STRUCTURE_INVADER_CORE || e.structureType == STRUCTURE_KEEPER_LAIR).head();
            if (em && !front) needSpawn = true;
        }
        if (!needSpawn) return;
        // 首次提出接替请求时记下时刻：成功生成后，差值就是「排队+生成」的真实
        // 耗时，写回 spawnRoom.memory.defSpawnQueueWait 供提前量使用（见上）。
        if (replacingFront && front && !front.memory.replaceRequestAt) {
            front.memory.replaceRequestAt = Game.time;
        }

        // This is max room capacity, not a temporary partly filled hive.
        // Only a current, bounded NPC matchup may authorize a slower melee body.
        const defenseCapacity = spawnRoom.getEnergyCapacityAvailable?.() ?? spawnRoom.energyCapacityAvailable;
        // 中九房只有 Source Keeper：容量不足 4200 时只能凑出被削弱的守军，1v1 也打不过 5000 血 Keeper；
        // 不派兵、上层防守满员闸也不放矿工/搬运（RCL7 容量 5600 起才开）。
        if (keeperRoom && Number.isFinite(defenseCapacity)
            && defenseCapacity < OUTER_KEEPER_DEFENSE_CAPACITY) return null;
        let melee;
        const meleeTargets = harRoom && (() => {
            const live=pro.defenseHostiles(harRoom);
            if(live.some(c=>!["Invader","Source Keeper"].includes(c.owner?.username)||!c.body?.length)
                || pro.defenseHostileStructures(harRoom).some(s=>
                    [STRUCTURE_TOWER,STRUCTURE_RAMPART,STRUCTURE_INVADER_CORE].includes(s.structureType))) return null;
            melee=live;
            return live.map(pro.outerInvaderDuoStats);
        });
        const otherKeeperRoomThreat = keeperRoom && harRoom && pro.defenseHostiles(harRoom)
            .some(c => c.owner?.username !== "Source Keeper" && pro.outerHostileIsThreat(c));
        const keeperMelee = keeperRoom && !otherKeeperRoomThreat;
        const cfg = keeperMelee
            ? { body: pro.outerKeeperMeleeDefenseBody(), boostRes: {} }
            : pro.fitOuterDefenseBody(pro.getOuterHarDefenseBodyConfig(isInvader,harRoom,targetName),
                defenseCapacity,meleeTargets);
        if (!cfg) return;
        if(cfg.meleeBudget) {
            const ttl=Math.min(...melee.filter(c=>c.owner.username==="Invader")
                .map(c=>Number.isFinite(c.ticksToLive)?c.ticksToLive:0));
            const travel=(data.keeperTravelTime||data.pathTime
                || Game.map.getRoomLinearDistance(spawnRoom.name,targetName)*50+25)*cfg.meleeBudget.travelFactor;
            if(!(cfg.body.length*3+travel+cfg.rounds+35<ttl)) return;
        }
        // 入侵者塔（invader core 部署后的防塔）/核心不派单兵试探：交给拆核/专项逻辑。
        if (harRoom && pro.defenseHostileStructures(harRoom)
            .some(s => [STRUCTURE_TOWER, STRUCTURE_RAMPART, STRUCTURE_INVADER_CORE]
                .includes(s.structureType))) return null;
        // 自然死亡窗口不够出兵+赶路+接战就不派（与 duo 预算同口径）：
        // 「defenser 优先」只针对值得打的局面，临死前的入侵者不值得再烧一个兵。
        if (harRoom) {
            let invaderTtl = Infinity;
            for (let c of pro.defenseHostiles(harRoom)) {
                if (!c.owner || c.owner.username !== "Invader") continue;
                if (Number.isFinite(c.ticksToLive) && c.ticksToLive < invaderTtl) invaderTtl = c.ticksToLive;
            }
            let travel = data.keeperTravelTime || data.pathTime
                || Game.map.getRoomLinearDistance(spawnRoom.name, targetName) * 50 + 25;
            if (Number.isFinite(invaderTtl) && cfg.body.length * 3 + travel + 35 >= invaderTtl) return null;
        }
        // 出生即定岗：接替兵**继承**被接替者的岗位（它接的就是这个岗），补员兵挑
        // 当时人最少的那组。岗位连同「离这组窝最近的矿点」一起写进任务，见
        // outerDefenseAssignmentForSpawn / generatorOuterHarDefenseTask。
        let assign = pro.outerDefenseAssignmentForSpawn(harRoom, front, replacingFront);
        let assignOps = assign.group === undefined
            ? undefined : { defenseGroup: assign.group, defenseLairIds: assign.lairIds };
        if (cfg.kind == "rangedKiter")
            assignOps = Object.assign({}, assignOps || {}, {rangedKiter:true});
        let tasks = pro.generatorOuterHarDefenseTask(assign.station || data, assignOps);
        if (cfg.boostRes && _.keys(cfg.boostRes).length) {
            if (StationLab.boostAble(spawnRoom, cfg.boostRes)) {
                tasks.push(StationLab.generatorBoostResTask(cfg.boostRes).head());
            } else {
                // 换成等数量 RA 不影响 MOVE 比例，但成本会上升；放不进预算
                // 就保留未强化护甲，不让派兵失败卡住主房孵化。
                const replacement = cfg.body.map(type => type === TOUGH ? RANGED_ATTACK : type);
                const cost = replacement.reduce((n,type) => n + BODYPART_COST[type],0);
                if (!Number.isFinite(defenseCapacity) || cost <= defenseCapacity) cfg.body = replacement;
                cfg.boostRes = {};
            }
        }
        let name = StationHive.trySpawn(spawnRoom, spawnRoom.name, cfg.body, "outerHarvestDefenser", tasks);
        // 任务里的岗位同时落到 creep.memory（outerDefensePosts 优先认它）。
        // 新爬出生后**当 tick 就能**在 Game.creeps 里取到（spawning=true）。
        if (name && assign.group !== undefined) {
            let fresh = Game.creeps[name];
            if (fresh) {
                fresh.memory.defenseGroup = assign.group;
                fresh.memory.defenseLairIds = assign.lairIds;
            }
        }
        // 只有「为了接替最老那只而生的」才打标记，避免标记落到别的爬身上
        if (replacingFront && name) {
            front.memory.hasSendSpawn = true;
            // 实测本次「请求→成功生成」的排队耗时，回写进提前量公式。
            // 取历史最大值（封顶 600）：宁可提前量偏大多站一会，也不要空档。
            if (front.memory.replaceRequestAt) {
                let mem = spawnRoom.memory;
                let wait = Game.time - front.memory.replaceRequestAt;
                mem.defSpawnQueueWait = Math.min(600, Math.max(wait, mem.defSpawnQueueWait || 0));
                delete front.memory.replaceRequestAt;
            }
        }
        return name;
    },
    powerSource(room, source, level) {
        let tmp = room.memory[pro.stationName] = room.memory[pro.stationName] || {};
        if (source.id && !tmp[source.id]) tmp[source.id] = {};
        tmp[source.id]["lastPowerTime"] = Game.time;
        tmp[source.id]["lastPowerLevel"] = level;
    },
    sourcePathTime(room, source) {
        let tmp = room.memory[pro.stationName] = room.memory[pro.stationName] || {};
        if (source.id && !tmp[source.id]) tmp[source.id] = {};
        return tmp[source.id]["pathTime"] || 50;
    },
    /** 仅在 Memory.visualOuterRoad 配置时绘制缓存外矿路线，零常驻开销。 */
    drawOuterRoadDebug() {
        let debug = Memory.visualOuterRoad;
        if (!debug) return;
        if (debug.until && debug.until < Game.time) {
            delete Memory.visualOuterRoad;
            return;
        }
        let stations = Memory.rooms[debug.roomName] && Memory.rooms[debug.roomName][pro.stationName];
        if (!stations) return;
        // 画**所有矿点**的路线（除非指定 stationId）。原来只取第一个有路线的矿点画一条，
        // 看上去像「只有一条路」，主房出来后的分叉完全看不见。
        let list = debug.stationId
            ? [stations[debug.stationId]].filter(e => e && e.roadPathStr)
            : _.values(stations).filter(e => e && e.id && e.roadPathStr);
        if (!list.length) return;
        let palette = ["#00e5ff", "#ff9f43", "#a78bfa", "#34d399", "#f472b6"];
        list.forEach((data, si) => {
            let path = pro.getOuterRoadPath(data);
            if (!path || !path.length) return;
            let lineColor = palette[si % palette.length];
            path.forEach((pos, index) => {
                let previous = path[index - 1];
                let visual = new RoomVisual(pos.roomName);
                if (previous && previous.roomName == pos.roomName) {
                    visual.line(previous.x, previous.y, pos.x, pos.y, { color: lineColor, width: 0.12, opacity: 0.75 });
                }
                // 每个路点按**当前状态**上色，直接回答「这段路修好了没」：
                //   绿 = 已经是路   黄 = 已立工地   红 = 既无路也无工地（缺口）
                //   灰 = 被其它建筑占位（本来就无需铺路）
                let room = Game.rooms[pos.roomName];
                if (!room) return;
                let state = "gap";
                let st = room.lookForAt(LOOK_STRUCTURES, pos.x, pos.y);
                if (st.some(s => s.structureType == STRUCTURE_ROAD)) state = "road";
                else if (st.length) state = "other";
                else if (room.lookForAt(LOOK_CONSTRUCTION_SITES, pos.x, pos.y)
                    .some(s => s.structureType == STRUCTURE_ROAD)) state = "site";
                let color = state == "road" ? "#22c55e"
                    : state == "site" ? "#eab308"
                        : state == "other" ? "#94a3b8" : "#ef4444";
                visual.circle(pos.x, pos.y, { radius: 0.12, fill: color, opacity: 0.9 });
            });
            let start = path[0];
            let end = path.last();
            new RoomVisual(start.roomName).circle(start.x, start.y, { radius: 0.42, fill: "#22c55e", opacity: 0.85 });
            new RoomVisual(end.roomName).circle(end.x, end.y, { radius: 0.42, fill: "#f59e0b", opacity: 0.85 });
        });
    },
    update(room) {
        let sources = room[LOOK_SOURCES];
        let usedContainer = {};
        // ⚠️ link **不能**跟着容器一起去重。原来那行写的是
        // `container.pos.isNearTo(e) && !usedContainer[container.id]`，也就是
        // 紧接着上面刚置位的同一个键 ⇒ 过滤条件**恒为假** ⇒ `links` 永远是空
        // 数组 ⇒ 所有矿点的 link / link2 都被写成 undefined。
        //
        // 后果是链式的，而且全程不报错：
        //   · `harvestEnergyKeeper` 里 `notLinkFull` 恒假 ⇒ keeper 既不往 link
        //     塞能量、也不再从容器里掏（`withdraw(container)` 在同一分支里）；
        //     容器 2000 塞满后溢出**掉到地面衰减**。
        //   · `transformLink` 里 `if (!link) return` ⇒ 矿点 link 永不转出。
        //   · 更隐蔽的一层：`carrierManager` 判「link≥6 就不用搬运爬扫容器」，
        //     而 link 其实没接上 ⇒ RCL8 多 link 房**两头都不搬**。
        // 2026-10-31 实测 14 房 28 个矿点全部 `link=undefined`（nolink=2/2），
        // 地面散落约 6 万能量在持续衰减（E55S39 两矿 17.6k 且以 ~36/tick 增长）。
        //
        // 也别改成「一个 link 只归一个矿点」：E41S32 的两个源只隔 2 格，容器
        // (20,26)/(20,27) 与 link (21,26)/(21,27) 互相都在 1 格内，独占会让后
        // 一个源一只 link 都拿不到（实测）—— 而 link 能被两个矿点共用，恰恰
        // 要求它们的容器彼此相邻，那时候共用就是对的。所以判据只留「贴着本矿
        // 点的容器」，与 2026-10-31 之前长期跑通的语义一致。
        let tmp = room.memory[pro.stationName] = room.memory[pro.stationName] || {};

        sources.forEach(e => {
            if (!tmp[e.id]) tmp[e.id] = tmp[e.id] || {};
            /** todo 更新寻找的算法 */
            let container = Game.getObjectById(tmp[e.id]["container"])
            if (container && (container.structureType !== STRUCTURE_CONTAINER
                || container.room?.name !== room.name || !container.pos?.isNearTo?.(e))) {
                container = null;
            }
            if (!container) container = room[STRUCTURE_CONTAINER].filter(c => c.pos.isNearTo(e) && !usedContainer[c.id]).head();
            // "一容器只归一个源"的去重：原来 usedContainer 只读从不写，
            // 恒为空对象，两个源共享容器时会被同时登记
            if (container) usedContainer[container.id] = true;
            let links = [];
            if (container) {
                links = room[STRUCTURE_LINK].filter(e => container.pos.isNearTo(e));
            }
            tmp[e.id]["roomName"] = e.room.name;
            tmp[e.id]["id"] = e.id;
            tmp[e.id]["x"] = e.pos.x;
            tmp[e.id]["y"] = e.pos.y;
            tmp[e.id]["creeps"] = tmp[e.id]["creeps"] || [];
            tmp[e.id]["spawnTime"] = tmp[e.id]["spawnTime"] || 0;
            tmp[e.id]["pathTime"] = tmp[e.id]["pathTime"] || undefined;
            if (!room.controller && e.energyCapacity === (typeof SOURCE_ENERGY_KEEPER_CAPACITY==="number" ? SOURCE_ENERGY_KEEPER_CAPACITY : 4000))
                tmp[e.id].keeperSource=true;
            else delete tmp[e.id].keeperSource;
            tmp[e.id]["container"] = container ? container.id : undefined;
            if (container && !room.controller?.my) tmp[e.id].containerSeen=Game.time;
            else delete tmp[e.id].containerSeen;
            tmp[e.id]["link"] = links[0] ? links[0].id : undefined;
            tmp[e.id]["link2"] = links[1] ? links[1].id : undefined;
        });
    },

};



global.StationSources = pro;
