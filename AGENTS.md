# AGENTS.md

修改产品行为、接口契约或流程前，请先阅读以下权威文档：

- [docs/index.md](./docs/index.md) — 文档总索引
- [docs/PRD.md](./docs/PRD.md) — 现行产品基线与关键决策（ADR）
- [docs/podcast-skill.md](./docs/podcast-skill.md) — 唯一标准的播客改写协作 Skill 与脚本协议

## 核心约束

- **单一 Skill 协议**：固定底座不变，导出 `.md` 或调用内置 AI 时动态追加运行时补充栏（可用音色数量、音色库人设、偏好风格/时长、模式覆盖）。
- **本地 TTS 3 级兜底**：无自定义克隆干声时依次为「预置音色自动接管 → 一键生成默认播客声线包（`~/.commutecast/voices/`）→ 单默认音色显式引导」。
- **后端与存储边界**：业务元数据统一落盘原生 `node:sqlite` 数据库 `~/.commutecast/commutecast.db`（WAL + 外键约束 + `schema_migrations`），密钥配置保留独立 `config.json`（`0o600`），大文件（封面、干声、受项目本保护的字幕目录）落盘 `~/.commutecast/`，成品 MP3 落盘 `~/Music/CommuteCast`；禁止重新引入 18MB Base64 上传限制、55,000 字硬截断、IndexedDB 主存储或浏览器直连 `127.0.0.1` 模型端口。
- **长视频保真与多阶段 Agent 约束**：本地严禁对字幕正文做破坏性正则删词，必须完整保留 `[HH:MM:SS]` 时间锚点交由 AI 判断噪音；超 60 分钟视频走「Planner 目录规划 → 按章 `[startSec - 30s, endSec + 30s]` 切片精写」两阶段流程，Prompt 保持静态前缀置顶以复用 Gemini 隐式 KV Cache，用量账本优先记录真实 `total_cached_tokens`。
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
- **快速向导弹窗与默认音色试听**：快速向导固定以独立居中 `Dialog` 弹窗呈现（不混入 `/radar` 或 `/studio` 页面流、打开时不强制跳转路由），自动弹出须避开 `/listen/:episodeId` 分享播放页但允许主动点击打开；默认预置音色须在向导弹窗（选模式后）、音色库、制作台第 3 步绑定与编辑分支抽屉支持一键试听，并经 `resolveSafeVoicePreviewPath` 缓存至 `~/.commutecast/voice-previews/`；前端试听统一由 `useVoicePreview` 管理，须在组件卸载与弹窗/抽屉 `open === false` 时通过 `AbortController` 立即中止在途请求并停播。
- **代码门禁与 400 行红线**：仓库通过 `.githooks/pre-commit`（自动格式化完整暂存文件、对部分暂存文件按 `git show ":$file"` 校验格式与 `oxlint`）与 GitHub Actions（`lint`、`format:check`、`knip`、`test`、`build`）守门；新增或修改的非测试源码保持严格 `< 400` 行，不得遗留未使用的 `export`。
- **真实音频播放验收**：改动 TTS 合成、试听或播放器后，除单测与双端 UI 走查外，须做真实音频验收——用 `ffprobe` 与 `ffmpeg`（`volumedetect` / `silencedetect`）检查封装、响度与无异常冷场，实际听取音频核对流畅度与音色，并在浏览器验证 `<audio>` `readyState >= 2`、`currentTime` 匀速推进且无 `stalled` / `error`。
- **Windows 兼容、格式化与 AMD ROCm 本地克隆红线**：仓库脚本（如 `package.json` 的 `prepare`）须保持 Windows/macOS/Linux 跨平台（禁止 `>/dev/null` 等 Unix 专用片段）；测试销毁临时 SQLite 目录前须先 `closeDb()` 避免 `EBUSY`；Windows 下严禁运行全局 `pnpm format`（防 CRLF 全仓脏 diff），仅对本次改动文件执行 `pnpm exec oxfmt --write <files>`。本地 `Qwen3-TTS-12Hz-1.7B-Base` 在 Windows AMD ROCm 下须于 `import torch` 前默认设置 `MIOPEN_FIND_MODE=FAST`（防 MIOpen Conv1D 卡顿），国内下载优先 `ModelScope`；克隆前须保留完整 `referenceText` 并对参考干声做 `silenceremove + loudnorm` 预处理。
- **科学语速单源联动与角色–音色防撞红线**：全链路以 `AppConfig.speechPacing`（`relaxed 220` / `balanced 255` 默认 / `brisk 300` 字/分）作为唯一真源，同步驱动 Planner 估算、Writer 字数预算、三端 TTS 语速/本地 `atempo` 与 `audioStitcher` 无损结构停顿；写稿层保持内容驱动选角，不因本机暂仅 1 个音色而反向阉割内容形式，合成前统一经 `voiceCastingGuard` 拦截多角色同音色或未生成 `custom:`（HTTP 409），仅允许用户显式勾选 `allowDuplicateVoices` 放行，且该标记须持久化在任务 payload 中（禁止仅存易失内存 `Set`，并严禁在调用处硬编码 `allowSingleDefaultFallback: true` 短路）。
- **泛领域通用化与纯盲听质量底线**：面向大众的写稿 Prompt、Skill 底座、Glossary 锁定表与确定性质检正则必须保持全领域通用（覆盖科技、财经、商业、纪录片等），严禁将单一视频的专名或错词硬编码进全局规则，视觉词与多义词拦截须结合上下文防误杀（如允许正常讨论 PPT 或 Web3 代币）；多节续写须做好边界去重与大纲实体覆盖校验，禁止将「听觉小锚点」等内部元术语泄露进台词。
- **Model + Harness 编排与 TTS 门禁约束**：长视频规划须保留 Map-Reduce 与迭代缺口补全（iterative gap recovery）；单章精写须保持非投毒 Glossary Lock、停顿感知切片（pause-aware splitting）、`store: true` 隐式 KV Cache、`gemini-helium` 的 `thinking_level: 'medium'`（`flash-lite` 不设 `thinking_level`）与 `429 -> gemini-3.5-flash-lite` 自动降级，以及全局跨节去重与防提前收尾（anti-premature-ending）；TTS 合成须经罗马数字发音护栏、声学体检门禁（acoustic sanity gate）与非限流 4xx 快速失败（fail-fast），并保持 MiMo `voiceclone` `data-URL` 载荷与 Gemini 多角色合成协议正确。
- **本地部署边界与外部网页 AI 一键协作**：本地部署聚焦**本地 ASR 与本地 TTS（非本地 LLM 写稿）**；外部网页 AI 协作（`ExternalAiPanel` 与 `DirectTextTab`）须默认提供一键复制 Skill（或 Skill + 原文）并新标签页打开 Google Gemini（`https://gemini.google.com/app`）与 Google AI Studio（`https://aistudio.google.com/prompts/new_chat`）（统一经 `externalAiLinks.ts`，使用 `noopener,noreferrer` 并妥善提示剪贴板拒权/弹窗拦截）。
