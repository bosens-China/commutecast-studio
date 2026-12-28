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
- **脱屏场景与技术听觉增强**：产品面向开车通勤、做家务、散步、睡前等不看屏幕场景，界面禁止回退狭义「车载」标签；Skill v2 保持代码/架构图听觉转译、生僻术语 10 秒科普、本地化与复制优先（适配 1M 上下文）。
- **封面、存储与容器安全红线**：客户端传入的 `coverPath` 必须经 `resolveSafeCoverPath` 校验严格位于 `~/.commutecast/covers/` 内，禁止任意本地路径传入 `ffmpeg`；远程封面拉取须拦截尾点域名与 DNS 私有 IP（SSRF）并严格校验图片魔数；`episodes.json` 写操作须串行原子落盘；Docker 以非 root `USER node` 监听固定端口 `10107`。
- **路由与 PC / H5 双壳层**：前端使用 TanStack Router（`/studio`、`/radar`、`/library`、`/listen/:episodeId`、`/voices`、`/settings`），PC 端满宽工作台且「设置」沉底，H5 端使用底部固定 5 Tab 栏；播客库卡片支持右键菜单并按单版本 / 多分支区分删除文案。
- **H5 防破版与单源布局**：每页保持单一 `<h1>`（子阶段与子 Tab 用 `<h2>`，禁重复 `01./02.` 前缀）；展开 `fineTuneOpen` 时隐藏重复快捷输入卡且仅留单一主切换入口；H5 Tab 用等分 `grid-cols-3` 配短文案，行内截断 `<Badge>` 须加 `min-w-0 shrink`（避开默认 `shrink-0` 挤撞），输入行操作组用 `min-w-0 flex-1`（禁死写 `min-w-[200px]`），统计表在 `< md` 改用堆叠条目免横滑，鼠标/方位文案按端区分（右键 vs 右下角菜单、左侧 vs 上方）。
- **排版基线与双端复检**：全站仅加载 `DM Sans` + `Noto Sans SC`（普通数字用 `tabular-nums`，`font-mono` 仅限路径/URL/命令/模型 ID），禁增 `text-[10px]/[11px]` 与 `transition-all`，优先用 `divide-y` 与浅底色块减少嵌套边框卡片；改动界面后须在 `1440×900` 与 `390×844` 双端复检无横向溢出、遮挡或裁切。
- **YouTube 字幕提取底线**：禁止回退旧版 Innertube 客户端（如 `ANDROID 19.29.37` 会返回 400）或依赖裸 Watch HTML `timedtext`（受 PO-Token 影响返回 0 字节）；保持 `ANDROID 20.10.38` / `IOS 20.10.4` + `yt-dlp` 兜底。
- **MiMo VoiceDesign 协议约束**：调用 `mimo-v2.5-tts-voicedesign` 时禁止传 `messages[0].role === 'system'`（直接 400）；音色描述放 `role: 'user'`，待朗读正文放 `role: 'assistant'`。
- **本地 `mlx-audio` 约束**：服务端安装用 `mlx-audio[server]`，跨域参数为 `--allowed-origins`（非 `--cors-origins`）；传入 `ref_audio` + `ref_text` 克隆时**严禁**同时传 `voice` 或 `instruct`。
- **Gemini 计费与请求安全边界**：绑定结算的项目从第 1 个 Token 即计费，须保持「免费项目 Key 优先 + 429 切付费项目 Key、联网搜索直走付费 Key」的隔离策略；本地探测/代理仅放行 loopback 与私网并拦截云元数据网段，带云端 API Key 的可配置 Base URL 强制 HTTPS 官方域名白名单。
