# 晨途播客工坊（CommuteCast Studio）产品需求文档（PRD）

> **文档状态**：现行产品基线（已完成 v4 长视频多阶段 Model + Harness 架构、KV Cache、TTS 声学门禁、外部网页 AI 一键协作与 SQLite 统一存储升级）  
> **最后更新**：2026-12-29  
> **产品定位**：面向开车通勤、做家务、散步、睡前等不看屏幕场景的个人化「素材提取 → AI 播客脚本改写 → 多角色语音合成」本地优先工作流工具  
> **关联文档**：[文档索引](./index.md) ｜ [播客改写协作 Skill 与脚本协议](./podcast-skill.md)

---

## 1. 产品背景、场景与三种使用梯队

### 1.1 使用场景

用户在**开车通勤、做家务、散步、睡前**等无法看屏幕的纯听觉场景下，希望把长视频（尤其硬核技术视频与 10 小时级大会回放如 ViteConf）、本地音视频或长文章，转化为**纯听觉友好、逻辑清晰、支持多角色音色**的中文播客音频；既可在网页内沉浸收听，也可直接把带封面与标签的成品 MP3 同步到网盘或其他播放器。

### 1.2 三种使用梯队（核心原则）

系统同时覆盖三类使用习惯，用户可按预算和折腾意愿自由组合，**不强绑付费云端**：

1. **免费云端精选（默认首推）**：免登录抓字幕 → 外部网页 AI 一键协作（默认支持**一键复制 Skill + 原文并打开 Google Gemini / Google AI Studio**，直接复用个人网页会员）或 Gemini 免费 API 改写 → 小米 MiMo-V2.5 限免或 Gemini 免费 TTS，**6 秒高音质出片免下模型**。
2. **双 Key 全自动**：绑定 Gemini 免费/付费双 Key（免费优先 → 429 自动无缝切付费 + 可选 Google 搜索核实新名词）+ MiMo / Gemini TTS → 扔进链接全自动产出成品。
3. **本机语音私享（M1 Pro / RX 7700 XT）**：本地部署聚焦**本地 ASR 转写与本地 TTS 合成 / 零样本声音克隆**（不跑本地 LLM 写稿，脚本改写仍由外部网页 AI 一键协作或云端 Gemini API 完成），兼顾 0 语音边际成本、隐私与无限时长。

---

## 2. 硬件环境与算力调研结论

| 设备               | 核心配置                   | 推荐推理生态                                 | 适用角色                   | 结论                                                                                                     |
| ------------------ | -------------------------- | -------------------------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------- |
| **Apple M1 Pro**   | 16 GB / 32 GB 统一内存     | MLX（`mlx-audio`）                           | **主力本地语音盒子**       | 串行跑 Qwen3-ASR-1.7B（约 2.5–4.5 GB）与 Qwen3-TTS-1.7B / Fish Speech（约 4–6 GB）流畅无压力             |
| **AMD RX 7700 XT** | 12 GB GDDR6 显存（RDNA 3） | Linux/WSL2 ROCm 6.x 或 Windows ONNX/DirectML | 本地 GPU 批处理 / 备选算力 | 12 GB 显存单跑 ASR（约 5 GB）或 CosyVoice 2 / Fish Speech / Qwen3-TTS（约 6–8 GB）充裕，**串行显存复用** |

- **本地算力定位边界**：本地硬件专注串行承载 **本地 ASR（字幕转写）与本地 TTS（语音合成/零样本克隆）**，**不承担本地 LLM 写稿**；播客改写由「外部网页 AI（一键复制并打开 Gemini / Google AI Studio）」或「内置 Gemini API」负责，避免本地大语言模型拖慢长文质量与显存。
- **Google Colab 定位**：不作为日常在线推理后端，仅用于未来一次性训练/微调专属声线权重，导出后回本地推理。

---

## 3. 现行已实现功能基线（v3）

1. **TanStack Router 真实路由与 PC / H5 双壳层（`router.tsx`、`Sidebar`、`MobileBottomNav` & `TopBar`）**：接入 `@tanstack/react-router`（`/` 默认进入 `/radar`，覆盖 `/radar`、`/studio`、`/library`、`/listen/:episodeId`、`/voices`、`/settings` 真实路径与 SPA 回退）；PC 端采用左侧固定边栏（顶部「精选雷达 / 制作台 / 播客库 / 音色库」、底部统一「设置」入口与无重复标签的「环境就绪 · 快速向导」状态条）与满宽工作台；H5 移动端切换为顶部极简栏 + 底部原生感固定 5 Tab 导航栏与悬浮迷你播。
2. **统一极简制作台与零中断一键后台生成（`StudioView` & `StudioRightRail`）**：PC 端默认左 7 / 右 5 双栏（左：YouTube 单条/批量、音视频、粘贴文本输入与单行快捷偏好；右：实时后台任务队列 + 「最近播客速听」），打开「分步精调」平滑切为右侧精调工作区（1.素材 / 2.改写 / 3.合成）；H5 自动单列堆叠。云端/本地就绪后一键静默入队生成，仅未配 Gemini 需外部协作时中断。
   - **粘贴文本实时 Skill 卡片（`DirectTextTab` & `DirectTextSkillBar`）**：预拉取 `GET /api/skill/template` 展示并一键复制含当前引擎真实音色的完整 Skill v2 规范；内置 **「复制并去 Gemini」** / **「复制并去 AI Studio」** 快捷按钮（下方已填入非标准文章/笔记时自动打包 Skill + 原文，否则复制 Skill 模板）；自动识别 `Skill v2 YAML` / `〔角色〕` / 纯文本并匹配最佳主按钮。
   - **复制优先外部网页 AI 一键协作（`ExternalAiPanel` & `externalAiLinks.ts`）**：适配现代 LLM 1M 上下文，除「复制完整 Skill + 原文」主按钮外，默认提供 **「复制并打开 Gemini」**（`https://gemini.google.com/app`）与 **「复制并打开 AI Studio」**（`https://aistudio.google.com/prompts/new_chat`）一键复制并新标签页直达（`noopener,noreferrer`，自动处理剪贴板拒权与弹窗拦截提示），`.md` 导出降为次要按钮，分段预览默认折叠。
3. **技术视频听觉增强与中文标题翻译（`docs/podcast-skill.md`、`rewriteAgent` & `titleTranslate`）**：
   - Skill v2 升级为 10 条脱屏听觉改编铁律：首位明确「严格忠实原作者核心观点、立场与数据」，并涵盖「代码/架构图/性能图听觉转译」「生僻术语 10 秒大白话背景科普」「深度本地化与 TTS 发音友好」「脱屏降密短段（70–150 字只讲 1 个要点 + 听觉回顾锚点）」。
   - 内置预设新增 **`tech-deep-plain`（技术干货大白话，双人约 15–20 分钟）**；升级为 9 项确定性零 Token 质检 + 最多 2 轮自动返工修复、可选 Google Search Grounding（含后台队列 `enableSearchGrounding` 持久开关，仅在配置付费 Key 时生效）与无 55,000 字截断。
   - 提取 YouTube 视频时自动调用 `maybeTranslateTitleToChinese`（`gemini-3.5-flash-lite`）将外语标题翻译为简洁中文并保留 `originalTitle` 对照（无 Key 或异常时无感回退）。
4. **素材提取与持久化 4 类任务队列（`ExtractStage`、`queue` & `queueRunner`）**：免登录提取 10 小时级 YouTube 字幕（升级 `ANDROID`/`IOS` Innertube 与 `yt-dlp` 兜底，实测 ViteConf 2026 `PfyIEgLzNYI` · 10.25 小时 / 423,664 字 / 11,881 行零截断）并提供可选浏览器 Cookie；无字幕音频流式 multipart 落盘（无 18 MB / Base64 限制）→ `ffmpeg silencedetect` 静音切分与断点续跑 → WS 实时推流。后端队列持久化于 `~/.commutecast/queue.json`，支持 `youtube` / `audio` / `text` / `branch` 4 类任务（`POST /api/queue/audio-task`、`text-task`、`branch-task`），重启服务可自动恢复。
5. **音色库与默认音色试听（`VoiceLibraryView`、`PresetVoicePreviewCard` & `voicePreview.ts`）**：支持干声上传或浏览器现场录制（3–10 秒），永久落盘 `~/.commutecast/voices/`（支持 HTTP Range `206` 试听）；支持在**快速向导弹窗（选定模式后）、音色库、制作台第 3 步绑定与编辑分支抽屉**一键试听 MiMo / Gemini / 本地预置音色与自定义干声（预置试听经 `POST /api/voices/preview` 合成并持久缓存于 `~/.commutecast/voice-previews/`，二次点击零 Token 秒播）；展示本地 TTS 3 级兜底能力探测，提供「一键生成默认播客声线包」与**按 AI 描述单条生成声线入库**（`POST /api/voices/design-single`）；真实音色库人设自动注入 Skill 动态补充栏。
6. **封面内嵌、ID3v2.3 标签与网盘友好 MP3（`covers.ts`、`audioStitcher.ts` & `synthesize.ts`）**：
   - 自动抓取并缓存 YouTube 封面至 `~/.commutecast/covers/`（SSRF 安全校验：仅 HTTPS、阻断私有网段与不安全重定向、10 秒超时、≤ 5 MB），经 `GET /api/episodes/:id/cover` 流式提供展示。
   - 合成阶段精确探测每段切片时长 + 停顿写入 `ScriptSegment.startSec`/`endSec`（Gemini 批处理按字数比例分配），并由 `ffmpeg` 封装带 **ID3v2.3 标题/作者/专辑 + `attached_pic` 封面** 的 128 kbps MP3（封面异常时无感降级为无封面 MP3）落盘至 `outputDir`（默认 `~/Music/CommuteCast`，可直接指向网盘同步目录）。
   - 支持小米 MiMo-V2.5（默认）、本地代理 TTS 与 Gemini TTS 三引擎切换、声线补全校验与动态停顿/`loudnorm` `-16 LUFS`。
7. **分支版本与系列合集播客库、批量管理与原地编辑抽屉（`LibraryView`、`LibraryBatchToolbar`、`SeriesAlbumCard`、`SeriesDrawer`、`EpisodeBranchCard`、`RenameEpisodeDialog` & `EditBranchDrawer`）**：同长视频项目生成 ≥ 2 个不同章节时，播客库自动折叠为 1 张堆叠封面「系列合集卡」（`系列 · 已生成 X / Y 章`），点击滑出右侧合集抽屉按 `chapterIndex` 升序展示各章并支持一键「从头连播本系列」、打开原网页与直达所属章节本；支持「批量管理」模式进行全选/多选（含整套系列）与二次确认批量删除；单章项目与普通播客保持按 `groupId` 聚合的满宽 16:9 卡片（右上角 `branchLabel`，多分支支持 `< 1 / N >` 左右切换）；支持右键卡片（H5 通过 `⋯` 菜单）执行播放、沉浸、加入待播、打开原网页、重命名（`PATCH /api/episodes/:id`）、编辑分支、打开文件夹、下载 MP3 与按单版本 / 多分支 / 整套系列区分删除文案；点击「编辑」右侧滑出抽屉原地修改并后台生成新分支。
8. **QQ 音乐风格极简底栏 + 沉浸播放器、纯临时待播列表与分享直链（`useAudioPlayer`、`usePlayQueueState`、`useRouteSyncedPlayer`、`MiniPlayerBar`、`PlayQueueSheet` & `ImmersivePlayerOverlay`）**：全站单一持久化 `<audio>` 实例切页不断播，接入浏览器 `MediaSession` 适配蓝牙/锁屏控制（队列 > 1 首时支持方向盘/蓝牙上一首/下一首）；支持纯本次会话内存临时待播列表（播放系列任意章自动按章节顺序装入全系列并播完连播下一章，单集支持「加入待播」拼单，刷新页面自动恢复默认）；待播抽屉（`z-[60]` 浮于沉浸页上方）支持点击切集、拖拽与上移/下移调序及移出队列；底栏迷你条保持极简仅增加 1 个「待播列表」按钮，沉浸页底栏配齐「上一集 / 下一集」、循环模式（顺序播完即停 / 列表循环 / 单集循环）与「待播列表」；进入沉浸页同步地址栏 `/listen/:episodeId`（分享直链优先自动播放，拦截时一键补播），台词区采用适合中文长段阅读的舒适字号比例（PC 激活 `17px–18px` / 非激活 `14px–15px`，H5 激活 `15px` / 非激活 `13px`，`max-w-[60ch]`），右侧半裁旋转毛玻璃唱片（全站统一采用 shadcn `Slider` / `Checkbox` / `Badge` / `ContextMenu` / `Dialog` / `Sheet`）。
9. **统一设置视图（`SettingsView` & `ListenerProfileCard`）、Docker 一键部署与 CLI（`commutecast`）**：设置收口为 **「外观与常规（默认跟随系统 `auto` / 浅色 / 深色、科学 3 档语速、全局听众背景与讲解偏好 `listenerProfile` + 3 个通用一键示例自动注入内置改写与外部协作包、网盘同步指引与 GitHub 仓库/问题反馈入口）/ 密钥与用量 / 引擎与硬件」** 3 个 shadcn `Tabs`；提供多阶段 `Dockerfile`（内置 `ffmpeg` / `yt-dlp`）与 `docker-compose.yml`（固定端口 `10107`，支持 `COMMUTECAST_OUTPUT_DIR` 挂载网盘同步目录）。CLI 保持单行无交互并支持 `--format json`（`serve` / `doctor` / `extract` / `voices` / `episodes` / `usage` / `radar` / `projects`）。
10. **YouTube 精选雷达、按月期数归档与标题/简介持久批量翻译（`radar.ts`、`radarPresets.ts`、`radarTranslate.ts`、`WeeklyRadarSection` & `RadarSourcesDialog`）**：独立首位菜单 `/radar`，免登录、免 YouTube API Key 拉取频道与「稍后听」播单公开 RSS，持久归档至 SQLite（保留历史月份不自动清空，支持「近 30 天（默认）/ 近 7 天 / 按月期数如 `2026年12月期`」切换并默认全量展示）；内置面向程序员（前端与构建、Rust/Go/Python 与系统底层、AI 底层与新软件形态）及理性经济/全球纪实的 31 个一手高信噪比频道包并支持自由增删；默认过滤 Shorts 与短于 10 分钟碎片视频，自动标注「已入库 / 排队中」防重；已配 Gemini Key 时刷新自动批量调用 `gemini-3.5-flash-lite`（走现有密钥池与用量账本）将外语**标题与简介**一并翻译并持久复用（已译条目不再重复翻译），并可选触发「AI 挑 3 期」，勾选后一键批量入队生成播客。
11. **长视频多阶段 Agent、点菜式章节本与 SQLite 统一存储（`server/db/`、`server/longVideo/`、`ProjectDetailView` & `cliProjects.ts`）**：
    - **原生 SQLite 统一存储**：基于 Node.js 内置 `node:sqlite`（`DatabaseSync` + WAL + 外键约束 + `schema_migrations`；Docker 基础镜像升级至 `node:24-bookworm-slim`），将长视频项目本、章节进度、播客单集、音色库元数据、后台队列、精选雷达与 API 用量账本统一收口至 `~/.commutecast/commutecast.db`；首次启动无损导入旧 JSON 并归档至 `~/.commutecast/legacy-json-backup/`；`config.json`（含密钥 `0o600`）与大文件（MP3/封面/干声/字幕目录）保留磁盘，且被项目本引用的字幕目录受保护免受 7 天自动清理。
    - **Model + Harness 长视频架构与科学 3 档语速单源联动**：
      - **Planner Harness**：本地零删词清洗完整保留 `[HH:MM:SS]` 时间锚点；超长视频（> 60 分钟）采用 Map-Reduce（`gemini-3.5-flash-lite` 扫描 + 强模型 Reduce）与**迭代缺口补全（iterative gap recovery）**，确保全片时间轴零遗漏且大纲严格对齐，并按当前科学语速档位（`深度慢听 220` / `舒适通勤 255（默认）` / `高效明快 300` 字/分）落盘 `recommendedMinutes` 与 `densityReason`。
      - **Writer & KV Cache Harness**：按章 `[startSec - 30s, endSec + 30s]` 切片并做**停顿感知切分（pause-aware splitting）**，注入**非投毒 Glossary Lock 术语锁定表**；Prompt 静态前缀置顶且显式开启 `store: true` 复用 Gemini 隐式 KV Cache（实测跨节与返工轮高命中率，用量账本直接读取 `total_cached_tokens`）；精写默认采用 `gemini-helium` 配 `thinking_level: 'medium'`（兼顾推理深度与 KV Cache TTL），触发 `429` 时自动无缝切换 `gemini-3.5-flash-lite` 续写；配合**全局跨节去重、防提前收尾（anti-premature-ending）**与 9 项确定性零 Token 质检，产出真实 30–60 分钟高质量纯听觉音频。
      - **TTS Harness（`ttsHarness.ts`、`mimoTts.ts` & `synthesizeEngines.ts`）**：合成前执行**罗马数字发音护栏（Roman-numeral guard）**（区分序数词与字母缩写，不污染展示脚本）；每段切片经**声学体检门禁（acoustic sanity gate）**检测空音频、死静音、截断、失控跑飞与异常长静音并自动重试/兜底；非限流 **4xx 客户端错误快速失败（fail-fast）** 避免无效退避；同步修复 MiMo `voiceclone` 干声 `data-URL` 载荷格式与 Gemini 多角色（multi-speaker）合成配置。
    - **点菜式章节工作台与 CLI**：保持 4 个主菜单，制作台展示「长视频章节本」进度卡片与同 `videoId` 复用提示，独立可刷新详情页 `/projects/:projectId` 支持多选勾选批量入队、已生成章节绿勾试听与跨天续做；播客库单集支持直达所属章节本；CLI 新增 `commutecast projects list|plan|generate [--chapters 1,3] --format json`。

---

## 4. 关键技术与产品决策记录（ADR）

### 4.1 产品分发与服务形态：一体化 CLI + Hono + WebSocket + Web UI

- **决策**：采用**一体化 CLI + 本地 Hono 服务 + WebSocket 实时通知 + Web UI**，一套 Core 逻辑同时驱动 CLI 与 UI，暂不打包重型桌面应用。
- **CLI 命令规范（AI-First）**：单行无交互、默认支持 `--format json`，覆盖 `commutecast serve`（启动服务与 UI）、`commutecast doctor`（启动前环境体检）、`commutecast extract <url>`（抓取/分窗导出）等。
- **安全边界**：配置与 API Key 统一存在本机 `~/.commutecast/config.json`（页面可配 + 环境变量覆盖）；服务默认仅监听 `127.0.0.1`，仅在显式传 `--host 0.0.0.0` 时向局域网开放。

### 4.2 成品目录、封面内嵌、缓存落盘与播放交付

- **成品输出目录**：生成后的播客音频默认写入系统音频目录（macOS 为 `~/Music/CommuteCast`，Windows 为 `%USERPROFILE%\Music\CommuteCast`，支持将 `outputDir` 直接指向 iCloud / 阿里云盘 / 百度网盘同步目录）。
- **封面缓存与 ID3v2.3 内嵌**：封面图安全校验并缓存于 `~/.commutecast/covers/`，同步以 `attached_pic` 内嵌到成品 MP3；异常图片自动降级跳过，绝不阻断合成。
- **播放与分支交付**：网页内提供常驻底部迷你播放条与全屏同步台词沉浸播放页，支持 `groupId` 分支版本对比切换与「编辑分支」后台衍生新版本；RSS 订阅留待后续扩展。
- **同步与外部分发边界（非目标）**：本工具专注产出带封面与 ID3v2.3 标签的标准 MP3 及网页沉浸收听体验，**不做**隔空投送（AirDrop）封装、QQ 音乐微云盘/B 站自动上传、U 盘自动同步或自动探测网盘路径；用户通过手动配置默认输出路径（`outputDir`）及「打开文件夹」自行衔接各类外部同步与播放渠道。浏览器侧提供 `/listen/:episodeId` 分享直链（打开默认直达沉浸播放页，优先自动播放并在被浏览器拦截时降级为一键点击播放）。
- **任务与缓存策略**：彻底移除 18 MB 内存/JSON 上传上限；长音频与切片流式落盘至 `~/.commutecast/jobs/`，支持**断点续跑**；临时原始音轨与切片默认**保留 7 天后自动清理**，同时支持界面一键手动清空。

### 4.3 统一协作 Skill 协议与 AI 场景自适应

- **唯一规范（Skill v2）**：内部多章节自愈 Agent、外部网页 AI 与本地 AI Agent 共用 [播客改写协作 Skill 与脚本协议（v2）](./podcast-skill.md)，采用 `---` YAML Frontmatter（`protocol: commutecast-v2`、`mode`、`mode_reason`、`target_minutes`、`cast[]`）+ Markdown 正文，并 **100% 向后兼容 v1**。
- **动态音色目录与新声线提议**：导出 `.md` 包或调用内置 AI 时，动态注入当前引擎真实预置 `voice_id` 与 `~/.commutecast/voices/` 自定义干声人设；当引擎支持音色设计/克隆时（如 MiMo 或带 VoiceDesign 的本地引擎），允许 AI 提议 `custom:<slug>` + `voice_design_prompt`。
- **内容驱动形式硬规则（严禁滥用多人圆桌）**：单人素材默认 `solo`（概念密集可升级 `dual` 并在 `mode_reason` 说明理由）；**仅当原始素材本身包含 ≥ 2 位明确说话人时才允许使用 `multi`**（混编长视频支持章节级 `> 形式：` 局部覆写）。
- **多章节自愈改写 Agent（9 项质检 + 最多 2 轮自动返工）**：内置改写生成后先跑零 Token 确定性质检（章节完整性、纯听觉去视觉与提示词防泄露卫生、角色与模式合规、目标时长字数预算、单段 ≤ 260 字、非空 `style` 提示、跨段查重、双人防霸麦与大纲核心实体覆盖）；若未通过，自动将具体问题作为返工指令回传模型修复（最多 2 轮），并将质检状态展示给用户。
- **科学 3 档语速单源联动与 30–60 分钟自适应**：`AppConfig.speechPacing`（`relaxed 220` / `balanced 255（默认）` / `brisk 300` 字/分）作为唯一真源同时驱动 Planner 规划、Writer 字数预算、TTS 语速/本地 `atempo` 与 `audioStitcher` 无损结构化停顿（`450/700/1250ms`、`350/550/1050ms`、`260/420/800ms`）；长章节按内容密度自适应落在 **30–60 分钟**（< 25 分钟短素材按原长封顶不注水），后台 3–6 节分节精写复用 Gemini 静态前缀 KV Cache（含 Glossary Lock 术语锁定），并引入角色–音色防撞校验守门（多角色绑定同一音色时默认拦截并提供补齐干声或显式放行）。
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
- **本地与云端多角色合成与脱屏科学韵律**：后端按剧本逐行调度不同角色对应的音色/干声，并由 `speechPacing` 统一驱动三端语速与无损结构化停顿（默认 `balanced` 255 字/分、本地 `0.86x`、停顿 `350 / 550 / 1050 ms`；支持 `relaxed` 220 字/分与 `brisk` 300 字/分），再经 `ffmpeg` 执行响度均衡（`loudnorm -16 LUFS`）与 MP3 封装，避免高密度“机关枪”式念稿。
- **本地 TTS 3 级兜底与 AI 声线补全校验**：
  - **AI 自定义声线补全（阶段 03 合成前校验）**：剧本含未入库的 `custom:<slug>` 声线提议或当前引擎不支持的音色时，合成前显式提醒并提供 3 项操作：「一键按 AI 描述生成声线并入库（`POST /api/voices/design-single`）」「去音色库上传/录制」「改选已有预置音色」。
  - **切到本地 TTS 且无自定义干声时 3 级兜底**：1. 自动接管模型内置预置音色（如 Qwen3-TTS CustomVoice / CosyVoice 2）；2. 音色库「一键生成默认播客声线包」（调用 MiMo `voicedesign` 或本地 VoiceDesign 生成 3 段 5 秒干声永久存入 `~/.commutecast/voices/`）；3. 若仍仅 1 个默认音色，阶段 02 温和建议单人模式，阶段 03 显式提示双选。

### 4.6 本机环境体检与 YouTube 认证边界

- **启动前环境监测（Pre-flight Doctor）与本机服务受控启停**：启用任意非云端能力时，服务启动前及页面初始化自动检测 `ffmpeg`、`yt-dlp`、`mlx-audio`、本地 ASR/TTS 服务连通性与磁盘剩余空间，缺项给出对应平台安装命令；页面内支持严格白名单受控**一键启停本机 `mlx-audio` 服务**（`8000` / `8001`，同时运行时提示串行内存占用）。
- **下载进度与 30 秒停滞看门狗**：本机模型预下载（含硬件推荐列表与 `hf-mirror.com` 镜像切换）与 `yt-dlp` 长音轨下载均提供实时进度条与网速显示；采用 **30 秒无进度停滞看门狗**（有网速永不超时，连续 30 秒无字节增长自动判停滞），停滞或失败后支持**断点续传**或**清空重下**。
- **YouTube 登录与风控策略**：普通公开视频（已实测 10.25 小时 ViteConf 2026）**无需登录**即可提取字幕；仅在触发机器人校验、18+ 年龄限制或会员/私享视频时，提供可选的本机浏览器 Cookie 读取（如 `--cookies-from-browser`），不保存用户密码。

### 4.7 首次进入轻向导、精准能力守门与渐进式界面减负

- **首次进入轻向导（独立弹窗）**：首次打开或点击侧边栏底部/移动端顶栏状态入口时以独立 `Dialog` 弹窗呈现（不混入 `/radar` 列表、不强制跳转页面，且不遮挡 `/listen/:episodeId` 分享播放直链），提供 3 路线轻量选择卡片（**免费云端精选（推荐） / 双 Key 全自动 / 本机语音私享**，支持跳过先逛逛），选择模式后同步默认引擎、展示该路线缺失项与对应引擎默认预置音色试听，并支持一键前往音色库定制。
- **精准能力守门（Tooltip + 禁用保护）**：按各步骤真实依赖精准禁用不可用操作（如缺失 `ffmpeg`、本地 ASR/TTS 未启动或对应 API Key 未配置），悬停 Tooltip 明确说明原因并提供一键跳转修复。**绝不禁用**零依赖的 YouTube 字幕提取、直接文本输入与外部 AI `.md` 导出/粘贴回流。
- **渐进式界面减负**：云端模式下自动将全绿的体检卡、本机模型预下载与 `mlx-audio` 启停卡收起为单行折叠条；Cookie / 分窗 / 手动部署命令与长 Skill 预览默认收起至折叠开关内，保持主路径清爽直觉。

### 4.8 v3 数据契约向后兼容与极简 UX 决策

- **100% 向后兼容的可选字段扩展**：`ScriptSegment` 新增 `startSec`/`endSec`（旧单集回退按字数比例估算）；`VideoMeta` 新增 `originalTitle`/`coverPath`/`coverUrl`；`EpisodeRecord` 新增 `originalTitle`/`coverPath`/`coverUrl`/`groupId`/`branchLabel`/`parentEpisodeId`/`sourceJobId`/`speakerBindings`；`QueueTask` 新增 `kind?: 'youtube' | 'audio' | 'text' | 'branch'` 及对应载荷。
- **极简制作台与零中断原则**：侧边栏由 8 项收口为 4 项，批量队列并入制作台内联进度面板；常规输入默认一键后台静默入队生成，分步精调按需折叠展开，避免表单墙与重复中断。
- **实时 Skill 模板端点**：新增 `GET /api/skill/template`（无字幕依赖），确保「粘贴文本」Tab 与外部协作复制内容始终携带最新引擎音色清单与 v3 听觉规则。

---

## 5. 当前工程技术栈

- **质量与测试**：`pnpm` + `TypeScript` + `oxlint` + `oxfmt` + `knip` + `tsx --test`
- **前端**：React 19 + TanStack Router + Vite 8 + Tailwind CSS v4 + shadcn/ui + lucide-react
- **后端与部署**：Hono + `@hono/node-server` + `@hono/node-ws`（WebSocket）+ `zod` + `ffmpeg` + `yt-dlp` + Docker Compose（固定端口 `10107`）；配置/任务/音色/单集/队列统一落盘 `~/.commutecast/`，成品 MP3 默认输出 `~/Music/CommuteCast`（Windows `%USERPROFILE%\Music\CommuteCast`，支持 `COMMUTECAST_OUTPUT_DIR` 覆盖）
- **CLI**：`commutecast`（`serve` / `doctor` / `extract` / `voices` / `episodes` / `usage` / `radar`，统一支持 `--format json`）
