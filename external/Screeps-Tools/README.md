# Screeps-Tools（选用离线计算与公开线索）

源：[Screeps-Tools](https://github.com/KurohaneKaoruko/Screeps-Tools) `14e80aabd4bc3831bfcc2dbd0ddcd901e0c93c92`。选用其独立的 `lib/creep-calculator.ts`，去类型后存为 `creep-calculator.mjs`，保留 [MIT 许可证](LICENSE)。没有接入 Next.js 站点、第三方代理、网页 Token 保存、Memory 或控制台。运行 CLI 只需要本项目既有的 Node.js 环境。

```sh
# 原始 Body Profile JSON，加一个可选理论 RCL 检查。
node scripts/screeps-tools.mjs body '{"work":4,"carry":8,"move":6}' --rcl=6
# 也可输入部件数组，在相同部件上使用不同强化。
node scripts/screeps-tools.mjs body '[{"type":"carry","count":25,"boost":"XKH2O"},{"type":"move","count":25}]'
# 只输出指定房间的核弹线索和最近 PvP tick，直连 Screeps，不读取或发送 Token。
node scripts/screeps-tools.mjs alerts shard2 W31N51 E58S26 --interval=500
```

- `body` 完全离线。验证部件上限、成本、强化类型，额外给出孵化 tick 和空/满载的单格移动耗时。RCL 检查只是理论容量，不是当前 Hive 能量。混合 TOUGH 的综合 EHP 不能由上游单一倍率可靠计算，故显示为 `null`；不做战斗或寻路仿真。
- `alerts` 并行请求 Screeps 的公开 `/api/experimental/nukes` 和 `/api/experimental/pvp`，输出精确房间过滤后的线索。分别记录接口失败和分片是否被报告；无结果、未报告、PvP 更新时间都不代表安全或正在战斗。核弹的发射房不是发射玩家，归因和最终通知仍用现有 `room_objects` 或回放核实。接口是实验性 HTTP API，可能变动；失败时回到原流程。
- 私有 Memory、市场操作和控制台仍走现有 Screeps MCP 或本机 Dashboard；不要把游戏 Token 给公开工具站。CLI 不打包到 `deploy/core-modules.json`，不会占游戏 CPU。

## 对照结果（2026-12-04）

无 Token、交替各 3 次，读取完整成功 JSON。在同一时段，两端都返回 **58 枚在途核弹**：

| 查询 | 中位响应 | 口径 |
| --- | ---: | --- |
| Screeps 公开 `/api/experimental/nukes` | 955 ms | 原始核弹清单 |
| 托管站 `/api/screeps?action=nukes` | 2,220 ms | 清单加分片时间、速度与房主信息 |
| 现有 MCP `room_objects`（W31N51，另测 3 次） | 983 ms | 单房对象快照，可核实同一个核弹 ID、坐标和落地 tick |

只要清单时，直连可省站点代理和不必要的补查，**不代表各接口或 UI 普遍快 2.3 倍**。单房 MCP 响应也接近 1 秒且有更完整证据，不替换；多房可用一次汇总先缩小范围，逐房核实。房间综合查询的前后端数据范围不同，且未认证的原始接口返回 401，未比较速度、未提交任何凭据。体型计算用于单次静态预检，不跟真实游戏推进的模拟器做不等价的速度比较；`4W/8C/6M` 的 1,100E、400 容量和空载平地/满载道路每格 1 tick，与之前的 [引擎实测](../../sim/audit/half-move-results.md) 一致。
