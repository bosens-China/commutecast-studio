# 晨途播客工坊（CommuteCast Studio）产品需求文档（PRD）

> **文档状态**：现行产品基线（已完成 v2 架构升级并验收）  
> **最后更新**：2026-12-28  
> **产品定位**：面向开车通勤场景的个人化「素材提取 → AI 播客改写 → 多角色语音合成」本地优先工作流工具  
> **关联文档**：[文档索引](./index.md) ｜ [播客改写协作 Skill 与脚本协议](./podcast-skill.md)

---

## 1. 产品背景、场景与三种使用梯队

### 1.1 使用场景

用户在早高峰开车通勤期间无法看屏幕，希望把长视频（含 10 小时级大会回放如 ViteConf）、本地音视频或长文章，转化为**纯听觉友好、节奏自然、支持多角色音色**的中文播客音频，生成后直接存进系统默认音频目录并在界面内预览收听。

### 1.2 三种使用梯队（核心原则）

系统同时覆盖三类使用习惯，用户可按预算和折腾意愿自由组合，**不强绑付费云端**：

1. **免费云端精选（默认首推）**：免登录抓字幕 → 外部 AI / Gemini 免费改写 → 小米 MiMo-V2.5 限免或 Gemini 免费 TTS，**6 秒高音质出片免下模型**。
2. **双 Key 全自动**：绑定 Gemini 免费/付费双 Key（免费优先 → 429 自动无缝切付费 + 可选 Google 搜索核实新名词）+ MiMo / Gemini TTS → 扔进链接全自动产出成品。
3. **本机离线私享（M1 Pro / RX 7700 XT）**：全流程运行在本机硬件，0 外部依赖、支持无限时长与零样本声音克隆。

---

## 2. 硬件环境与算力调研结论

| 设备 | 核心配置 | 推荐推理生态 | 适用角色 | 结论 |
| --- | --- | --- | --- | --- |
| **Apple M1 Pro** | 16GB / 32GB 统一内存 | MLX（`mlx-audio`） | **主力本地语音盒子** | 串行跑 Qwen3-ASR-1.7B（~2.5–4.5GB）与 Qwen3-TTS-1.7B / Fish Speech（~4–6GB）流畅无压力 |
| **AMD RX 7700 XT** | 12GB GDDR6 显存（RDNA 3） | Linux/WSL2 ROCm 6.x 或 Windows ONNX/DirectML | 本地 GPU 批处理 / 备选算力 | 12GB 显存单跑 ASR（~5GB）或 CosyVoice 2 / Fish Speech / Qwen3-TTS（~6–8GB）充裕，**串行显存复用** |

- **Google Colab 定位**：不作为日常在线推理后端，仅用于未来一次性训练/微调专属声线权重，导出后回本地推理。

---

## 3. 现行已实现功能基线（v2）

1. **阶段 01：素材提取（`ExtractStage`）**：免登录提取 10 小时级 YouTube 字幕（升级 `ANDROID`/`IOS` Innertube 与 `yt-dlp` 兜底，实测 ViteConf 2026 `PfyIEgLzNYI` · 10.25h / 423,664 字 / 11,881 行零截断）并提供可选浏览器 Cookie；无字幕音频改为流式 multipart 落盘（无 18MB / Base64 限制）→ `ffmpeg silencedetect` 静音切分与断点续跑 → WebSocket 实时推流；支持 30–60 分钟句末安全分窗与整包 `.md` / 分窗导出。
2. **阶段 02：AI 改写（`RewriteStage`）**：内置**多章节自愈改写 Agent**（`gemini-3.5-flash-lite` / `gemini-helium`、可选 Google Search Grounding、6 项确定性零 Token 质检 + 最多 2 轮自动返工修复、无 55,000 字截断）与外部 AI `.md` 导入/粘贴回流；完整支持 **Skill v2 YAML Frontmatter**（`mode`/`mode_reason`/`cast[]`）并 100% 向后兼容 v1 `# 播客标题：` 与纯文本回退。
3. **音色库（`VoiceLibraryView`）**：支持干声上传或浏览器现场录制（3–10 秒），永久落盘 `~/.commutecast/voices/`（支持 HTTP Range `206` 试听）；展示本地 TTS 3 级兜底能力探测，提供「一键生成默认播客声线包」与**按 AI 描述单条生成声线入库**（`POST /api/voices/design-single`）；真实音色库人设自动注入 Skill 动态补充栏。
4. **阶段 03：三引擎多角色合成与播放（`SynthesizeStage`、`LibraryView` & `CommutePlayer`）**：支持小米 MiMo-V2.5（默认：`tts` / `voicedesign` / `voiceclone`）、本地代理 TTS（后端转发无 CORS/直连限制）与 Gemini TTS（~1,500–2,000 字批处理 + 429 重试）；**合成前声线补全校验**自动识别 `custom:<slug>` 提议并支持一键生成入库、去上传/录制或改选预置；本地仅单默认音色且多角色时显式提供双选；后端 `ffmpeg` 拼接（动态停顿 + `loudnorm` `-16 LUFS`）封装 128k MP3 落盘至 `~/Music/CommuteCast`；播放器支持 HTTP Range `206` 拖播、音量/静音、倍速 `0.8x–2.0x`、大纲预览、下载与「在文件夹中显示」。
5. **后端持久化批量队列（`BatchQueueView`）**：持久化于 `~/.commutecast/queue.json`，关闭浏览器或重启服务后仍可继续执行与自动恢复任务；支持优先级排序、暂停/取消、失败重试与附加音频流式上传；通过 WS `queue:updated` / `episode:created` 实时同步 UI。
6. **密钥与用量（`KeysUsageView`）**：统一集中管理 **Gemini 免费层 Key**、**Gemini 付费层 Key（第 1 层级）** 与 **小米 MiMo Key**（掩码展示、**未保存草稿 Key 即时「测连通」**、零明文回传）；支持双 Key 接力策略与本地实时用量账本（`~/.commutecast/usage.json`），展示省钱统计、预估费用、切换次数及月度预算告警。
7. **引擎设置与环境体检（`EngineSettingsView`）**：Pre-flight Doctor 状态徽标、OS 对应安装命令一键复制、7 天缓存清理（`POST /api/cache/clear`）、推荐模型预下载（含 `hf-mirror.com` 镜像与 30 秒无进度停滞看门狗 / 断点续传 / 清空重下）、受控一键启停本机 `mlx-audio` 服务（8000/8001 串行内存提醒）、`~/.commutecast/config.json` 同步及 `mimo / local / gemini` 三引擎切换（密钥管理统一收口至「密钥与用量」）。
8. **CLI 入口（`commutecast`）**：单行无交互并支持 `--format json`，提供 `serve`、`doctor`、`extract`、`voices`、`episodes`、`usage` 命令。

---

## 4. 关键技术与产品决策记录（ADR）

### 4.1 产品分发与服务形态：一体化 CLI + Hono + WebSocket + Web UI

- **决策**：采用**一体化 CLI + 本地 Hono 服务 + WebSocket 实时通知 + Web UI**，一套 Core 逻辑同时驱动 CLI 与 UI，暂不打包重型桌面应用。
- **CLI 命令规范（AI-First）**：单行无交互、默认支持 `--format json`，覆盖 `commutecast serve`（启动服务与 UI）、`commutecast doctor`（启动前环境体检）、`commutecast extract <url>`（抓取/分窗导出）等。
- **安全边界**：配置与 API Key 统一存在本机 `~/.commutecast/config.json`（页面可配 + 环境变量覆盖）；服务默认仅监听 `127.0.0.1`，仅在显式传 `--host 0.0.0.0` 时向局域网开放。

### 4.2 成品目录、缓存落盘与播放交付

- **成品输出目录**：生成后的播客音频默认写入系统音频目录（macOS 为 `~/Music/CommuteCast`，Windows 为 `%USERPROFILE%\Music\CommuteCast`，支持自定义路径）。
- **播放与预览**：当前聚焦界面内预览播放器（进度条、音量调节、倍速切换、本地文件定位/下载），网盘同步与 RSS 订阅留待后续扩展。
- **任务与缓存策略**：彻底移除 18MB 内存/JSON 上传上限；长音频与切片流式落盘至 `~/.commutecast/jobs/`，支持**断点续跑**；临时原始音轨与切片默认**保留 7 天后自动清理**，同时支持界面一键手动清空。

### 4.3 统一协作 Skill 协议与 AI 场景自适应

- **唯一规范（Skill v2）**：内部多章节自愈 Agent、外部网页 AI 与本地 AI Agent 共用 [播客改写协作 Skill 与脚本协议（v2）](./podcast-skill.md)，采用 `---` YAML Frontmatter（`protocol: commutecast-v2`、`mode`、`mode_reason`、`target_minutes`、`cast[]`）+ Markdown 正文，并 **100% 向后兼容 v1**。
- **动态音色目录与新声线提议**：导出 `.md` 包或调用内置 AI 时，动态注入当前引擎真实预置 `voice_id` 与 `~/.commutecast/voices/` 自定义干声人设；当引擎支持音色设计/克隆时（如 MiMo 或带 VoiceDesign 的本地引擎），允许 AI 提议 `custom:<slug>` + `voice_design_prompt`。
- **内容驱动形式硬规则（严禁滥用多人圆桌）**：单人素材默认 `solo`（概念密集可升级 `dual` 并在 `mode_reason` 说明理由）；**仅当原始素材本身包含 ≥ 2 位明确说话人时才允许使用 `multi`**（混编长视频支持章节级 `> 形式：` 局部覆写）。
- **多章节自愈改写 Agent（6 项质检 + 最多 2 轮自动返工）**：内置改写生成后先跑零 Token 确定性质检（章节完整性、纯听觉去视觉卫生、角色与模式合规、目标时长字数预算、单段 ≤ 320 字、非空 `style` 提示）；若未通过，自动将具体问题作为返工指令回传模型修复（最多 2 轮），并将质检状态展示给用户。
- **长视频章节机制（区分「输入分窗」与「输出章节」）**：完整提取原始素材不截断 → **输入分窗**（默认 45 分钟，30–60 分钟可调）仅用于给 AI 安全消化超长字幕；**输出章节**以最终音频时长/中文字数为基准（按实测 ~270–280 字/分）：`快听精炼 ~10 分钟（~2,600 字）`、`标准深度 ~20 分钟（~5,400 字，推荐）`、`长途深聊 ~30 分钟（~8,000 字）`。短演讲不硬拆碎章，超长大会按主题合并至目标时长；外部网页 AI 生成 30 分钟长章时允许分「上半 / 下半」两轮续写并合并入同一章节。
- **关于 MCP Fetch**：本应用不依赖外部 `mcp-fetch` 执行 YouTube 抓取（普通网页抓取会被 YouTube 字幕风控返回 0 字节）；外部 AI Agent 若已挂载搜索/网页抓取工具，可直接按 Skill 按需查证专有名词。

### 4.4 云端引擎成本调研与选型（2026-12-28 核实）

- **TTS 渠道策略（三选一插件化）**：
  1. **小米 MiMo-V2.5-TTS（当前云端首选）**：`mimo-v2.5-tts`、`mimo-v2.5-tts-voicedesign`（文本捏音色）、`mimo-v2.5-tts-voiceclone`（零样本克隆）目前在小米 MiMo 开放平台全系**限时免费（¥0 / \$0）**，兼容 OpenAI 接口格式、中文自然度高且国内直连。
  2. **本地 MLX / GPU TTS（0 元长期保底）**：Qwen3-TTS / Fish Speech / CosyVoice 2，防止云端限免结束后产生固定成本。
  3. **Gemini TTS（可选备胎）**：`gemini-3.8-flash(-lite)-tts` 在 Google AI Studio 有免费层（RPD 偏紧，适合每天 10–15 分钟播客）；注意 **2027-01-01 起优惠到期标准价翻倍**（Lite \$12/1M ≈ 1.3 元/10 分钟，Flash \$18/1M ≈ 1.9 元/10 分钟）。需将分批字数从 420 字扩大到 ~1,500–2,000 字以减少每日请求次数并加 429 自动退避重试。
- **ASR 与改写渠道策略**：
  - **Gemini ASR（`gemini-3.5-transcribe`）**：免费层提供 **300 RPD / 100k TPM**（1 小时音频 = 90k tokens，每天免费转 1 小时绰绰有余），付费约 1.5–3.5 元/小时。
  - **Gemini 改写（`gemini-helium` / `gemini-3.5-flash-lite`）**：均有免费层；付费极便宜（1 小时字幕改写仅约 1–4 毛）。**内置 Google Search Grounding**：免费层不可用，付费层每月赠送 **5,000 次免费搜索**，作为设置中的可选开关提供给愿走全云端的用户。
- **Gemini 免费/付费双 Key 无缝接力与用量账本**：
  - **统一密钥池**：所有云端密钥集中收口至「密钥与用量」（Gemini 免费层 Key、Gemini 付费第 1 层级 Key、小米 MiMo Key）；接口仅返回掩码与来源，绝不回传明文。
  - **智能接力策略**：默认 `free-first-fallback-paid`（免费 Key 优先永不扣费 → 遇到 `429` / 配额耗尽时自动无缝切换至付费 Key 并通过 WebSocket 提醒）；亦可选 `free-only`（严格隔离绝不扣费）或 `paid-first`；开启 **Google Search Grounding** 时直达付费 Key，未配则明确引导前往配置。
  - **本地账本与预算告警**：调用记录落盘 `~/.commutecast/usage.json`（保留最新 2,000 条），按今日/本月/全部汇总模型用量、免费 Key 累计省下（¥）、付费预估费用、免费→付费切换次数与月度预算警戒线告警；CLI 提供 `commutecast usage [--range today|month|all] --format json`。

### 4.5 音色库建档与多角色本地合成机制

- **两层分离（建档 vs 使用）**：
  - **建档层（「音色库」）**：提前上传或录制 3–10 秒干声（如「我的声音」「男主播」「女搭档」）并填写参考文本，永久保存在本机音色库，无需每期重复上传。
  - **使用层（「第 3 步：语音合成」）**：按剧本识别出的每个 `〔角色名〕` 从下拉框直接绑定音色库条目或预置音色。
- **本地多角色合成原理与动态韵律微调**：本地 TTS 虽无原生多角色会话接口，但由后端按剧本逐行调度不同角色对应的音色/干声，合成后通过 `ffmpeg` 做**换人停顿插入（250–350ms，转折/收束段落动态放宽至 350–450ms）+ 响度均衡（loudnorm）+ 轻量 MP3 音频封装**。角色语气/节奏标签除传入模型 `instruct` / `<style>` 外，还联动微调语速 `speed`（`0.94x`–`1.06x`），让听感更具起伏。
- **本地 TTS 3 级兜底与 AI 声线补全校验**：
  - **AI 自定义声线补全（阶段 03 合成前校验）**：剧本含未入库的 `custom:<slug>` 声线提议或当前引擎不支持的音色时，合成前显式提醒并提供 3 项操作：「一键按 AI 描述生成声线并入库（`POST /api/voices/design-single`）」「去音色库上传/录制」「改选已有预置音色」。
  - **切到本地 TTS 且无自定义干声时 3 级兜底**：1. 自动接管模型内置预置音色（如 Qwen3-TTS CustomVoice / CosyVoice 2）；2. 音色库「一键生成默认播客声线包」（调用 MiMo `voicedesign` 或本地 VoiceDesign 生成 3 段 5s 干声永久存入 `~/.commutecast/voices/`）；3. 若仍仅 1 个默认音色，阶段 02 温和建议单人模式，阶段 03 显式提示双选。

### 4.6 本机环境体检与 YouTube 认证边界

- **启动前环境监测（Pre-flight Doctor）与本机服务受控启停**：启用任意非云端能力时，服务启动前及页面初始化自动检测 `ffmpeg`、`yt-dlp`、`mlx-audio`、本地 ASR/TTS 服务连通性与磁盘剩余空间，缺项给出对应平台安装命令；页面内支持严格白名单受控**一键启停本机 `mlx-audio` 服务**（`8000` / `8001`，同时运行时提示串行内存占用）。
- **下载进度与 30 秒停滞看门狗**：本机模型预下载（含硬件推荐列表与 `hf-mirror.com` 镜像切换）与 `yt-dlp` 长音轨下载均提供实时进度条与网速显示；采用 **30 秒无进度停滞看门狗**（有网速永不超时，连续 30 秒无字节增长自动判停滞），停滞或失败后支持**断点续传**或**清空重下**。
- **YouTube 登录与风控策略**：普通公开视频（已实测 10.25 小时 ViteConf 2026）**无需登录**即可提取字幕；仅在触发机器人校验、18+ 年龄限制或会员/私享视频时，提供可选的本机浏览器 Cookie 读取（如 `--cookies-from-browser`），不保存用户密码。

### 4.7 首次进入轻向导、精准能力守门与渐进式界面减负

- **首次进入轻向导**：首次打开提供 3 路线轻量选择卡片（**免费云端精选（推荐） / 双 Key 全自动 / 本机离线私享**，支持跳过先逛逛），选择后同步默认引擎并仅展示该路线真正缺失的依赖或 Key；侧边栏合并展示单一就绪状态胶囊，随时可重开配置。
- **精准能力守门（Tooltip + 禁用保护）**：按各步骤真实依赖精准禁用不可用操作（如缺失 `ffmpeg`、本地 ASR/TTS 未启动或对应 API Key 未配置），悬停 Tooltip 明确说明原因并提供一键跳转修复。**绝不禁用**零依赖的 YouTube 字幕提取、直接文本输入与外部 AI `.md` 导出/粘贴回流。
- **渐进式界面减负**：云端模式下自动将全绿的体检卡、本机模型预下载与 `mlx-audio` 启停卡收起为单行折叠条；Cookie / 分窗 / 手动部署命令与长 Skill 预览默认收起至折叠开关内，保持主路径清爽直觉。

---

## 5. 当前工程技术栈

- **质量与测试**：`pnpm` + `TypeScript` + `oxlint` + `oxfmt` + `knip` + `tsx --test`
- **前端**：React 19 + Vite 8 + Tailwind CSS v4 + shadcn/ui + lucide-react
- **后端与存储**：Hono + `@hono/node-server` + `@hono/node-ws`（WebSocket）+ `zod` + `ffmpeg` + `yt-dlp`；配置/任务/音色/单集/队列统一落盘 `~/.commutecast/`，成品 MP3 默认输出 `~/Music/CommuteCast`（Windows `%USERPROFILE%\Music\CommuteCast`）
- **CLI**：`commutecast`（`serve` / `doctor` / `extract` / `voices` / `episodes` / `usage`，统一支持 `--format json`）
