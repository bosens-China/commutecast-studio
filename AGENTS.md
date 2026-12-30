# AGENTS.md

修改产品行为、接口契约或流程前，请先阅读以下权威文档：

- [docs/index.md](./docs/index.md) — 文档总索引
- [docs/PRD.md](./docs/PRD.md) — 现行产品基线与关键决策（ADR）
- [docs/podcast-skill.md](./docs/podcast-skill.md) — 唯一标准的播客改写协作 Skill 与脚本协议

## 核心约束

- **单一 Skill 协议**：固定底座不变，导出 `.md` 或调用内置 AI 时动态追加运行时补充栏（可用音色数量、音色库人设、偏好风格/时长、模式覆盖）。
- **本地 TTS 双模型分工与临时主讲人克隆**：本地模式引导页集成「内置预置声线（`CustomVoice`）+ 主讲人克隆引擎（`Base`）+ 可选去噪（`Demucs`）」分工；普通播客直用 `CustomVoice`，在制作台勾选「提取原视频主讲人音色（用完即丢）」或绑定自录干声时后台自动调度 `Base` 模型（Windows/Linux `server.py` 切模型前清理显存），临时提取干声任务完成即清理不入音色库；音色库迁入「设置 → 音色库」且不再保留 YouTube 粘贴提取卡与一键生成声线包按钮。
- **后端与存储边界**：业务元数据统一落盘原生 `node:sqlite` 数据库 `~/.commutecast/commutecast.db`（WAL + 外键约束 + `schema_migrations`），密钥配置保留独立 `config.json`（`0o600`），大文件（封面、干声、受项目本保护的字幕目录）落盘 `~/.commutecast/`，成品 MP3 落盘 `~/Music/CommuteCast`；禁止重新引入 18MB Base64 上传限制、55,000 字硬截断、IndexedDB 主存储或浏览器直连 `127.0.0.1` 模型端口。
- **长视频保真与多阶段 Agent 约束**：本地严禁对字幕正文做破坏性正则删词，必须完整保留 `[HH:MM:SS]` 时间锚点交由 AI 判断噪音；超 60 分钟视频走「Planner 目录规划 → 按章 `[startSec - 30s, endSec + 30s]` 切片精写」两阶段流程，Prompt 保持静态前缀置顶以复用 Gemini 隐式 KV Cache，用量账本优先记录真实 `total_cached_tokens`。
- **AI-First CLI**：CLI 命令保持单行无交互并支持 `--format json`。
- **文档规范**：每份 PRD 文档保持精炼并控制在 400 行以内。
- **脱屏场景与技术听觉增强**：产品面向开车通勤、做家务、散步、睡前等不看屏幕场景，界面禁止回退狭义「车载」标签；Skill v2 保持代码/架构图听觉转译、生僻术语 10 秒科普、本地化与复制优先（适配 1M 上下文）。
- **封面、存储与容器安全红线**：客户端传入的 `coverPath` 必须经 `resolveSafeCoverPath` 校验严格位于 `~/.commutecast/covers/` 内，禁止任意本地路径传入 `ffmpeg`；远程封面拉取须拦截尾点域名与 DNS 私有 IP（SSRF）并严格校验图片魔数；`episodes.json` 写操作须串行原子落盘；Docker 以非 root `USER node` 监听固定端口 `10107`。
- **路由与 PC / H5 对称五区壳层**：界面品牌统一为「耳畔播客（EarFlow）」（磁盘目录 `~/.commutecast/` 与 CLI 路径不变）；前端使用 TanStack Router（`/radar`、`/studio`、`/tasks`、`/library`（双 Tab：已生成播客 / 长视频章节本）、`/projects/:projectId`、`/listen/:episodeId`、`/settings`（四 Tab：常规 / 密钥用量图表 / 引擎硬件 / 音色库），旧 `/voices` 自动重定向 `/settings?tab=voices`）；PC 侧边栏 4 主项 + 底部设置，H5 底部固定 5 Tab 完全对称；顶栏不放「新建播客」按钮；播客库卡片支持右键菜单并按单版本 / 多分支区分删除文案。
- **H5 防破版与单源布局**：每页保持单一 `<h1>`（子阶段与子 Tab 用 `<h2>`，禁重复 `01./02.` 前缀）；展开 `fineTuneOpen` 时隐藏重复快捷输入卡且仅留单一主切换入口；H5 Tab 用等分 `grid-cols-3` 配短文案，行内截断 `<Badge>` 须加 `min-w-0 shrink`（避开默认 `shrink-0` 挤撞），输入行操作组用 `min-w-0 flex-1`（禁死写 `min-w-[200px]`），统计表在 `< md` 改用堆叠条目免横滑，鼠标/方位文案按端区分（右键 vs 右下角菜单、左侧 vs 上方）。
- **排版基线、去噪减法与三视口复检**：全站仅加载 `DM Sans` + `Noto Sans SC`（普通数字用 `tabular-nums`，`font-mono` 仅限路径/URL/命令/模型 ID），禁增 `text-[10px]/[11px]` 与 `transition-all`；PC 顶栏禁与正文 `<h1>` 双标题复读，禁向终端用户裸露本机绝对路径/变量名/内部任务 ID，每屏仅留 1 个实心主 CTA、封面最多 1 枚角标、低频与危险操作收进 `⋯` 菜单；沉浸页顶底零重复且切分支统一从 `00:00` 播放并置顶台词，H5 迷你播固定于底栏上方且高频分支触控区 `≥ 32px`；改动界面后须在 `1440×900`、`600×900`（中屏）与 `390×844` 三视口复检零横向溢出。
- **YouTube 字幕提取底线**：禁止回退旧版 Innertube 客户端（如 `ANDROID 19.29.37` 会返回 400）或依赖裸 Watch HTML `timedtext`（受 PO-Token 影响返回 0 字节）；保持 `ANDROID 20.10.38` / `IOS 20.10.4` + `yt-dlp` 兜底。
- **本地 1.7B 三变体与 `mlx-audio` 约束**：本地模型统一精简至 Qwen3 1.7B（Mac 8-bit MLX 默认走 `hf-mirror`、Win/Linux 原版默认走 `modelscope`，禁回退 `0.6B` 与 `CosyVoice 2`），按需保留 `CustomVoice` / `Base` / `VoiceDesign` 三变体；服务端安装用 `mlx-audio[server]`，跨域参数为 `--allowed-origins`（非 `--cors-origins`）；`CustomVoice`/`VoiceDesign` 不支持克隆，前后端自动选角必须经 `isLocalModelCloningUnsupported` 跳过 `voice-library` 防 HTTP 400；走 `Base` 传 `ref_audio` + `ref_text` 克隆时**严禁**同时传 `voice` 或 `instruct`；16GB 机严禁 ASR(`8000`) 与 TTS(`8001`) 同时常驻。
- **Gemini 计费与请求安全边界**：绑定结算的项目从第 1 个 Token 即计费，须保持「免费项目 Key 优先 + 429 切付费项目 Key、联网搜索直走付费 Key」的隔离策略；本地探测/代理仅放行 loopback 与私网并拦截云元数据网段，带云端 API Key 的可配置 Base URL 强制 HTTPS 官方域名白名单。
- **快速向导弹窗与默认音色试听**：快速向导固定以独立居中 `Dialog` 弹窗呈现（不混入 `/radar` 或 `/studio` 页面流、打开时不强制跳转路由），自动弹出须避开 `/listen/:episodeId` 分享播放页但允许主动点击打开；默认预置音色须在向导弹窗（选模式后）、音色库、制作台第 3 步绑定与编辑分支抽屉支持一键试听，并经 `resolveSafeVoicePreviewPath` 缓存至 `~/.commutecast/voice-previews/`；前端试听统一由 `useVoicePreview` 管理，须在组件卸载与弹窗/抽屉 `open === false` 时通过 `AbortController` 立即中止在途请求并停播。
- **代码门禁与 400 行红线**：仓库通过 `.githooks/pre-commit`（自动格式化完整暂存文件、对部分暂存文件按 `git show ":$file"` 校验格式与 `oxlint`）与 GitHub Actions（`lint`、`format:check`、`knip`、`test`、`build`）守门；新增或修改的非测试源码保持严格 `< 400` 行，不得遗留未使用的 `export`。
- **真实音频播放验收**：改动 TTS 合成、试听或播放器后，除单测与双端 UI 走查外，须做真实音频验收——用 `ffprobe` 与 `ffmpeg`（`volumedetect` / `silencedetect`）检查封装、响度与无异常冷场，实际听取音频核对流畅度与音色，并在浏览器验证 `<audio>` `readyState >= 2`、`currentTime` 匀速推进且无 `stalled` / `error`。
- **Windows 兼容、格式化与 AMD ROCm 本地克隆红线**：仓库脚本（如 `package.json` 的 `prepare`）须保持 Windows/macOS/Linux 跨平台（禁止 `>/dev/null` 等 Unix 专用片段）；测试销毁临时 SQLite 目录前须先 `closeDb()` 避免 `EBUSY`；Windows 下严禁运行全局 `pnpm format`（防 CRLF 全仓脏 diff），仅对本次改动文件执行 `pnpm exec oxfmt --write <files>`。本地 `Qwen3-TTS-12Hz-1.7B-Base` 在 Windows AMD ROCm 下须于 `import torch` 前默认设置 `MIOPEN_FIND_MODE=FAST`（防 MIOpen Conv1D 卡顿），国内下载优先 `ModelScope`；克隆前须保留完整 `referenceText` 并对参考干声做 `silenceremove + loudnorm` 预处理。
- **内置脱屏黄金语速单源联动、素材原生选角与角色–音色防撞红线**：全链路以 `DEFAULT_SPEECH_PACING`（**310 字/分**、云端 `atempo 0.90`、本地 `1.06x`、停顿 `220 / 340 / 680 ms`）作为唯一内置真源（不暴露多档语速选择器），同步驱动 Planner 估算、Writer 字数预算、Gemini/本地双端 TTS 与 `audioStitcher` 无损结构停顿；写稿层遵循素材原生结构选角（单人演讲/技术大会/教程/科普/商业评论/纪录片默认 `solo` 单人精讲，仅原生双人访谈/双主理人播客默认 `dual`，显式指定 `dual` 时须为平等同行切磋严禁“懂王+小白捧哏”，`multi` 仅限真实 3+ 人圆桌）；合成前统一经 `voiceCastingGuard` 拦截多角色同音色或未生成 `custom:`（HTTP 409），仅允许用户显式勾选 `allowDuplicateVoices` 放行，且该标记须持久化在任务 payload 中（禁止仅存易失内存 `Set`，并严禁在调用处硬编码 `allowSingleDefaultFallback: true` 短路）。
- **泛领域通用化与纯盲听质量底线**：面向大众的写稿 Prompt、Skill 底座、Glossary 锁定表与确定性质检正则必须保持全领域通用（覆盖科技、财经、商业、纪录片等），严禁将单一视频的专名或错词硬编码进全局规则，视觉词与多义词拦截须结合上下文防误杀（如允许正常讨论 PPT 或 Web3 代币）；多节续写须做好边界去重与大纲实体覆盖校验，禁止将「听觉小锚点」「下一节/上一节」等内部元术语泄露进台词。
- **Model + Harness 编排与 TTS 门禁约束**：`30–45 分钟`黄金带专指超长视频（2–10 小时）拆解后的单集，`≤ 25 分钟`短片有真实时长时严格按原长成集不注水；20–60 分钟 YouTube 与本地音频上传均走单章多节精写，无付费 Key 或 `free-only` 时自动直选 `gemini-3.5-flash-lite` 避开 429 退避；超长视频规划保留 Map-Reduce 与迭代缺口补全，单章精写保留非投毒 Glossary Lock、`store: true` KV Cache、`gemini-helium`（`thinking_level: 'medium'`）+ `429 -> flash-lite` 降级与全局跨节去重；TTS 仅保留云端 Gemini（默认）与本地 Qwen3-TTS（支持 `dualTtsCompare` 同稿并行双分支），**严禁向本地 Qwen3-TTS 注入国际音标 IPA（`/.../`，会幻觉乱读且时长暴涨 2.1×）**，改用全领域通用口播拼读（`pronunciation_hints` 大小写敏感、单遍最长优先替换、绝不修改展示台词）+ 声学体检门禁与非限流 4xx 快速失败。
- **YouTube 原声剥离、固定主持人与配置容错红线**：`yt-dlp` 截取参考干声严格限定只读隔离临时目录内的 `slice.<ext>`（禁止信任 `--print` 输出路径），优先走 Demucs 人声剥离、缺失时无感降级 FFmpeg 滤波；固定主持人 `defaultHostVoiceId` 在多角色选角时须与 AI 建议去重防 409，删除被置顶音色时后端须同步清空该配置；`loadConfig()` 须逐字段校验兜底（单个非法/旧字段绝不清空 API Key），`saveConfig()` 须原子落盘并保持 `0o600`。
- **本地部署边界与外部网页 AI 一键协作**：本地部署聚焦**本地 ASR 与本地 TTS（非本地 LLM 写稿）**；外部网页 AI 协作（`ExternalAiPanel`）须默认提供一键复制 Skill（或 Skill + 原文）并新标签页打开 Google Gemini（`https://gemini.google.com/app`）与 Google AI Studio（`https://aistudio.google.com/prompts/new_chat`）（统一经 `externalAiLinks.ts`，使用 `noopener,noreferrer` 并妥善提示剪贴板拒权/弹窗拦截）。
