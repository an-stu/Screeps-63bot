# Screeps-63bot

处理本项目的游戏巡检、排障、修改或发布前，阅读项目技能：
[screeps-63bot-project](.qoder/skills/screeps-63bot-project/SKILL.md)。
其中的检查后修复约定同样适用于定时巡检；明确只读的请求和授权范围限制仍然有效。

设计 Creep 体型、强化、负重或检验道路配比时，先用本地 `node scripts/screeps-tools.mjs body` 算静态参数，再用模拟器验证实际派发与吞吐。核弹或 PvP 跨房线索可按需用 `node scripts/screeps-tools.mjs alerts` 扫描，必须以针对房间的 MCP 快照或回放核实，空结果不代表安全。这不扩大任何定时巡检的范围。调用方式见 [Screeps-Tools 接入说明](external/Screeps-Tools/README.md)。

涉及分片判断（改代码会不会拖垮 20 CPU 的 shard3、配置该写哪一片、为什么某功能在 shard2 不生效）
时，再读分片技能：[screeps-shard2-shard3](.qoder/skills/screeps-shard2-shard3/SKILL.md)。
shard3 是成熟基地（14 房全 RCL8、20 CPU），shard2 是主要发育方向（10 房 RCL6~7、250 CPU）；
代码部署是全局的，两片同时生效。

## GitHub 同步硬性规则（用户 2026-12-22）

- **每次改动都必须提交并推送 GitHub**：任何代码、脚本、测试或配置改动验证通过后，当次会话立即 commit 并 `git push` 到 GitHub（`origin/main` 或当前分支），不能只留本地未推提交，也不能只部署到游戏而不推源码。
- 按具体文件名 `git add`（禁止 `git add -A`/`git add .`），绝不提交 token、`screeps.json`、临时文件；push 前若远端有新提交先 `git fetch` + `git pull --rebase`，`github.com` 阻断时重试或走 Git Data API 兜底。

## 发布与部署策略（用户 2026-12-07）

- **默认只推 GitHub、不上传游戏**：改完代码 → 构建/全量测试 → 提交 → 推送；
  **不要**每次改动都 `tools/deploy.py`。逐次上传/热重载太占 CPU、打断线上节奏。
- 不重要的改动先入仓库；累计多次后，由用户说「集中上传」或攒够一批时，
  再一次性构建 payload 部署到游戏。部署前照旧 `git pull --rebase` +
  `tools/diff_live.py` 校验并行会话，部署后做线上验证。
- 例外：线上紧急故障（房间卡死、防御失效、经济断链等）且用户明确要求上线时，
  立即部署并验证。
- **NPC 小队 salvage 搬运体型**统一用 **1C1M 交替**（`[CARRY,MOVE]×N`），
  不再写 25C+25M 分组；总部件数/容量/成本不变。战斗爬保持 TOUGH 在最前。
