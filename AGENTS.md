# AGENTS.md

修改产品行为、接口契约或流程前，请先阅读以下权威文档：

- [docs/index.md](./docs/index.md) — 文档总索引
- [docs/PRD.md](./docs/PRD.md) — 现行产品基线与关键决策（ADR）
- [docs/podcast-skill.md](./docs/podcast-skill.md) — 唯一标准的播客改写协作 Skill 与脚本协议

## 核心约束

- **单一 Skill 协议**：固定底座不变，导出 `.md` 或调用内置 AI 时动态追加运行时补充栏（可用音色数量、音色库人设、偏好风格/时长、模式覆盖）。
- **本地 TTS 3 级兜底**：无自定义克隆干声时依次为「预置音色自动接管 → 一键生成默认播客声线包（`~/.commutecast/voices/`）→ 单默认音色显式引导」。
- **后端与存储边界**：配置、任务、音色、单集与队列统一落盘 `~/.commutecast/`，成品 MP3 落盘 `~/Music/CommuteCast`；禁止重新引入 18MB Base64 上传限制、55,000 字硬截断、IndexedDB 主存储或浏览器直连 `127.0.0.1` 模型端口。
- **AI-First CLI**：CLI 命令保持单行无交互并支持 `--format json`。
- **文档规范**：每份 PRD 文档保持精炼并控制在 400 行以内。
