# Screeps-63bot

处理本项目的游戏巡检、排障、修改或发布前，阅读项目技能：
[screeps-63bot-project](.qoder/skills/screeps-63bot-project/SKILL.md)。
其中的检查后修复约定同样适用于定时巡检；明确只读的请求和授权范围限制仍然有效。

设计 Creep 体型、强化、负重或检验道路配比时，先用本地 `node scripts/screeps-tools.mjs body` 算静态参数，再用模拟器验证实际派发与吞吐。核弹或 PvP 跨房线索可按需用 `node scripts/screeps-tools.mjs alerts` 扫描，必须以针对房间的 MCP 快照或回放核实，空结果不代表安全。这不扩大任何定时巡检的范围。调用方式见 [Screeps-Tools 接入说明](external/Screeps-Tools/README.md)。
