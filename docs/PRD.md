# 耳畔播客（EarFlow）产品需求文档（PRD）

> **文档状态**：现行产品基线（已完成 v5 品牌升级与工作台五区重构、期刊雷达、专注制作台、独立任务中心、播客库章节本 Tab、本地双模型分工与 Token 用量图表）  
> **最后更新**：2026-12-31  
> **产品定位**：面向健身、开车、散步、做家务、睡前等全脱屏听觉场景的个人化「素材提取 → AI 播客脚本改写 → 多角色语音合成」本地优先工作流工具  
> **关联文档**：[文档索引](./index.md) ｜ [播客改写协作 Skill 与脚本协议](./podcast-skill.md)

---

## 1. 产品背景、场景与三种使用梯队

### 1.1 使用场景

用户在**开车通勤、做家务、散步、睡前**等无法看屏幕的纯听觉场景下，希望把长视频（尤其硬核技术视频与 10 小时级大会回放如 ViteConf）、本地音视频或长文章，转化为**纯听觉友好、逻辑清晰、支持多角色音色**的中文播客音频；既可在网页内沉浸收听，也可直接把带封面与标签的成品 MP3 同步到网盘或其他播放器。

### 1.2 三种使用梯队（核心原则）

系统同时覆盖三类使用习惯，用户可按预算和折腾意愿自由组合，**不强绑付费云端**：

1. **本地优先（推荐）**：本地免 API Key 下载音频与提取字幕（无字幕时可本地 ASR 转写，事后按需单次送云端改写或复制给外部网页 AI）+ **本地 Qwen3-TTS 1.7B 合成 / 零样本声音克隆**（不跑本地 LLM 写稿），兼顾 0 语音边际成本、隐私与无限时长。
2. **免费云端精选**：免登录抓字幕 → 外部网页 AI 一键协作（默认支持**一键复制 Skill + 原文并打开 Google Gemini / Google AI Studio**，直接复用个人网页会员）或内置文本模型（**`Google Gemini` / `千问（阿里云百炼 DashScope）` / `ChatGPT 订阅（OpenAI）` / `自定义 OpenAI 兼容`**）改写 → 可选 Gemini TTS 云端批量合成，**高音质中英混读免下模型**。
3. **全自动闭环**：绑定 Gemini 免费/付费双 Key（免费优先 → 429 自动无缝切付费 + 可选 Google 搜索核实新名词），或接入千问（百炼）/ ChatGPT 订阅 / 自定义 OpenAI 兼容模型 → 搭配本地或可选云端 Gemini TTS → 扔进链接全自动产出成品。

---

## 2. 硬件环境与算力调研结论

| 设备               | 核心配置                   | 推荐推理生态                                | 适用角色                   | 结论                                                                                                                  |
| ------------------ | -------------------------- | ------------------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Apple M1 Pro**   | 16 GB / 32 GB 统一内存     | MLX（`mlx-audio`）                          | **主力本地语音盒子**       | 统一使用 8-bit MLX 1.7B：串行跑 `Qwen3-ASR-1.7B-8bit`（约 2.3 GB）与 `Qwen3-TTS-1.7B-8bit`（约 2.5–3.5 GB）流畅无压力 |
| **AMD RX 7700 XT** | 12 GB GDDR6 显存（RDNA 3） | Linux/WSL2 ROCm 6.x 或 Windows PyTorch/ROCm | 本地 GPU 批处理 / 备选算力 | 12 GB 显存单跑 `Qwen3-ASR-1.7B`（约 3.5–5 GB）或 `Qwen3-TTS-1.7B`（约 4.5–6 GB）充裕，**串行显存复用**                |

- **本地算力定位边界**：本地硬件专注串行承载 **本地 ASR（字幕转写）与本地 TTS（语音合成/零样本克隆）**，**不承担本地 LLM 写稿**；播客改写由「外部网页 AI（一键复制并打开 Gemini / Google AI Studio）」或「内置文本模型（`Google Gemini` / `千问（阿里云百炼 DashScope）` / `ChatGPT 订阅（OpenAI）` / `自定义 OpenAI 兼容`）」负责，避免本地大语言模型拖慢长文质量与显存。
- **Google Colab 定位**：不作为日常在线推理后端，仅用于未来一次性训练/微调专属声线权重，导出后回本地推理。

---

## 3. 现行已实现功能基线（v5）

1. **TanStack Router 真实路由与 PC / H5 100% 对称五区壳层（`router.tsx`、`Sidebar`、`MobileBottomNav` & `TopBar`）**：接入 `@tanstack/react-router`（`/` 默认进入 `/radar`，覆盖 `/radar`、`/studio`、`/tasks`、`/library`、`/projects/:projectId`、`/listen/:episodeId`、`/settings` 真实路径，旧 `/voices` 自动重定向 `/settings?tab=voices`）；PC 端采用左侧固定边栏（顶部「期刊雷达 / 制作台 / 任务中心 / 播客库」、底部统一「设置」与「环境就绪 · 快速向导」状态条）；H5 端对应底部固定 5 Tab 栏（期刊 / 制作台 / 任务 / 播客库 / 设置）；顶栏去除重复「新建播客」按钮，仅保留嵌套面包屑、进行中后台任务胶囊（点击直达 `/tasks`）与 H5 紧凑状态点。
2. **专注制作台与独立任务中心（`StudioView`、`StudioInputCard` & `TasksView`）**：
   - **专注制作台（`/studio`）**：单栏居中聚焦输入卡，仅保留 `YouTube 链接` 与 `本地音视频` 2 个 Tab（移除主页面「粘贴文本」、右侧「最近播客速听」、右侧队列与「长视频章节本」）；YouTube 偏好栏支持勾选 **「提取原视频主讲人音色（用完即丢）」**（单人/自动模式 + 本地克隆可用时启用）；云端改写就绪时提交后留在本页并提示直达「任务中心」；未配置当前文本模型 API Key（纯本地/外部 AI 路线）时，提取字幕或转写音频后自动快捷跳转至「分步精调 → 第 2 步」直接复制去 Gemini / AI Studio 并粘贴回流。
   - **独立任务中心（`/tasks`）**：专职管理所有异步后台队列、实时进度、暂停/恢复、取消、单条与批量重试、失败附带音频重试、清理已完成记录及一键跳转成品/章节本。
   - **复制优先外部网页 AI 一键协作（`ExternalAiPanel` & `externalAiLinks.ts`）**：保留在分步精调第 2 步，默认提供 **「复制并打开 Gemini」**（`https://gemini.google.com/app`）与 **「复制并打开 AI Studio」**（`https://aistudio.google.com/prompts/new_chat`）纯手动一键直达（`noopener,noreferrer`），**不做** AI Studio 网页端浏览器/RPA 自动化脚本。
3. **技术视频听觉增强与中文标题翻译（`docs/podcast-skill.md`、`rewriteAgent` & `titleTranslate`）**：
   - Skill v2 升级为 10 条脱屏听觉改编铁律：首位明确「严格忠实原作者核心观点、立场与数据」，并涵盖「代码/架构图/性能图听觉转译」「生僻术语 10 秒大白话背景科普」「深度本地化与 TTS 发音友好」「脱屏降密短段（70–150 字只讲 1 个要点 + 听觉回顾锚点）」。
   - 内置预设新增 **`tech-deep-plain`（技术干货大白话，双人约 15–20 分钟）**；升级为 9 项确定性零 Token 质检 + 最多 2 轮自动返工修复、可选 Google Search Grounding（含后台队列 `enableSearchGrounding` 持久开关，仅在配置付费 Key 时生效）与无 55,000 字截断。
   - 提取 YouTube 视频时自动调用 `maybeTranslateTitleToChinese`（跟随当前激活文本模型，默认 `gemini-4-helium`）将外语标题翻译为简洁中文并保留 `originalTitle` 对照（无 Key 或异常时无感回退）。
4. **素材提取与持久化 4 类任务队列（`ExtractStage`、`queue` & `queueRunner`）**：免登录提取 10 小时级 YouTube 字幕（升级 `ANDROID`/`IOS` Innertube 与 `yt-dlp` 兜底，实测 ViteConf 2026 `PfyIEgLzNYI` · 10.25 小时 / 423,664 字 / 11,881 行零截断）并提供可选浏览器 Cookie；无字幕音频流式 multipart 落盘（无 18 MB / Base64 限制）→ `ffmpeg silencedetect` 静音切分与断点续跑 → WS 实时推流。后端队列持久化于 SQLite `~/.commutecast/commutecast.db`，支持 `youtube` / `audio` / `text` / `branch` 4 类任务（`POST /api/queue/audio-task`、`text-task`、`branch-task`），重启服务可自动恢复。
5. **本地 TTS 双模型自动分工、临时主讲人克隆与瘦身版音色库（`VoiceLibraryView`、`OnboardingBanner`、`LocalDualModelChecklist` & `youtubeVoiceExtract.ts`）**：
   - **本地双模型自动分工**：引导页选择「本地优先」时，直接展示并引导配齐 **内置播客声线（Qwen3-TTS 1.7B CustomVoice）+ 主讲人克隆引擎（Qwen3-TTS 1.7B Base）+ 可选人声剥离（Demucs）**；日常普通播客自动使用 `CustomVoice` 内置预置声线，克隆原视频主讲人或绑定自录干声时后端自动切至 `Base` 模型（Windows/Linux `server.py` 切模型前自动 `gc.collect()` + `torch.cuda.empty_cache()` 保护显存）。
   - **制作台动态主讲人克隆（用完即丢）**：勾选「提取原视频主讲人音色」后，后台流水线经 `extractEphemeralVoiceClipFromYouTube` 临时截取 8 秒人声（优先 Demucs 剥离，缺失降级 FFmpeg 滤波）完成单人播客合成并立即清理临时文件，绝不污染音色库。
   - **瘦身版音色库（迁入「设置 → 音色库」Tab）**：移除原「YouTube 粘贴提取」与「一键生成默认播客声线包」，专注管理预置音色试听（持久化缓存 `~/.commutecast/voice-previews/`）、3–10 秒干声上传/浏览器录制与频道固定主持人钉选（`defaultHostVoiceId`）。
6. **封面内嵌、ID3v2.3 标签与网盘友好 MP3（`covers.ts`、`audioStitcher.ts` & `synthesize.ts`）**：
   - 自动抓取并缓存 YouTube 封面至 `~/.commutecast/covers/`（SSRF 安全校验：仅 HTTPS、阻断私有网段与不安全重定向、10 秒超时、≤ 5 MB），经 `GET /api/episodes/:id/cover` 流式提供展示。
   - 合成阶段精确探测每段切片时长 + 停顿写入 `ScriptSegment.startSec`/`endSec`（Gemini 批处理按字数比例分配），并由 `ffmpeg` 封装带 **ID3v2.3 标题/作者/专辑 + `attached_pic` 封面** 的 128 kbps MP3（封面异常时无感降级为无封面 MP3）落盘至 `outputDir`（默认 `~/Music/CommuteCast`，可直接指向网盘同步目录）。
   - 支持本地 Qwen3-TTS 1.7B（推荐默认）与可选云端 Gemini TTS 双引擎切换（已移除小米 MiMo 引擎）、声线补全校验与内置脱屏黄金停顿/`loudnorm` `-16 LUFS`；支持在制作台一键勾选**「双引擎对比（云端 + 本地）」**（`dualTtsCompare`），同一份改写脚本经 `Promise.allSettled` 并行合成「云端 Gemini」与「本地 Qwen3 1.7B」两个同 `groupId` 兄弟分支供播客库 `< 1 / 2 >` 直接 A/B 盲听对比，单侧引擎失败时自动保留另一侧成品并报告部分失败原因。
7. **双 Tab 播客库（已生成播客 + 长视频章节本）、批量管理与原地编辑抽屉（`LibraryView`、`LibraryBatchToolbar`、`SeriesAlbumCard`、`SeriesDrawer`、`EpisodeBranchCard`、`RenameEpisodeDialog` & `EditBranchDrawer`）**：播客库顶部收口为 **「已生成播客」** 与 **「长视频章节本」** 两个 Tab（支持 `/library?tab=projects` 直达），统一管理成品收听与超长视频续做；同长视频项目生成 ≥ 2 个不同章节时，已生成播客自动折叠为 1 张堆叠封面「系列合集卡」（`系列 · 已生成 X / Y 章`），点击滑出右侧合集抽屉按 `chapterIndex` 升序展示各章并支持一键「从头连播本系列」、打开原网页与直达所属章节本；支持「批量管理」模式进行全选/多选（含整套系列）与二次确认批量删除；单章项目与普通播客保持按 `groupId` 聚合的满宽 16:9 卡片（右上角 `branchLabel`，多分支支持 `< 1 / N >` 左右切换）；支持右键卡片（H5 通过 `⋯` 菜单）执行播放、沉浸、加入待播、打开原网页、重命名（`PATCH /api/episodes/:id`）、编辑分支、打开文件夹、下载 MP3 与按单版本 / 多分支 / 整套系列区分删除文案；点击「编辑」右侧滑出抽屉原地修改并后台生成新分支。
8. **QQ 音乐风格极简底栏 + 沉浸播放器、纯临时待播列表与分享直链（`useAudioPlayer`、`usePlayQueueState`、`useRouteSyncedPlayer`、`MiniPlayerBar`、`PlayQueueSheet` & `ImmersivePlayerOverlay`）**：全站单一持久化 `<audio>` 实例切页不断播，接入浏览器 `MediaSession` 适配蓝牙/锁屏控制（队列 > 1 首时支持方向盘/蓝牙上一首/下一首）；支持纯本次会话内存临时待播列表（播放系列任意章自动按章节顺序装入全系列并播完连播下一章，单集支持「加入待播」拼单，刷新页面自动恢复默认）；待播抽屉（`z-[60]` 浮于沉浸页上方）支持点击切集、拖拽与上移/下移调序及移出队列；底栏迷你条保持极简仅增加 1 个「待播列表」按钮，沉浸页底栏配齐「上一集 / 下一集」、循环模式（顺序播完即停 / 列表循环 / 单集循环）与「待播列表」；进入沉浸页同步地址栏 `/listen/:episodeId`（分享直链优先自动播放，拦截时一键补播），台词区采用适合中文长段阅读的舒适字号比例（PC 激活 `17px–18px` / 非激活 `14px–15px`，H5 激活 `15px` / 非激活 `13px`，`max-w-[60ch]`），右侧半裁旋转毛玻璃唱片（全站统一采用 shadcn `Slider` / `Checkbox` / `Badge` / `ContextMenu` / `Dialog` / `Sheet`）。
9. **统一四 Tab 设置视图（`SettingsView`、`PipelineComposerCard`、`UsageDashboardCard`、`UsageChartsPanel` & `ListenerProfileCard`）、Docker 一键部署与 CLI（`commutecast`）**：设置收口为 **「引擎与路线 / 凭证与用量 / 音色与主持 / 常规」** 4 个同源 shadcn `Tabs`（顶栏面包屑统一词典）；「引擎与路线」首屏内置 **3 选 1 快捷路线（混合推荐 / 纯本地半自动 / 全云端）+ 三环节流水线编排（听写 ASR → 改写 LLM → 配音 TTS）**，任意调整自动派生「自定义混搭」且就绪度按三环节实时计算（区分全自动 / 半自动可用 / 阻塞）；「凭证与用量」内置 **4 预设文本模型选择器（`Google Gemini` / `千问（阿里云百炼 DashScope）` / `ChatGPT 订阅（OpenAI）` / `自定义 OpenAI 兼容`）**，仅展开当前三环节实际依赖的厂商凭证（未用 Gemini 时双 Key 池自动折叠备用，全量实时自动保存 + 0 成本测连接），配精简 4 KPI 卡片 + Token 消耗趋势堆叠柱状图 + 按模型/环节占比图；「音色与主持」按 `TtsEngineCapabilities` 动态呈现，支持内置预置音色与自录干声按引擎分槽钉选固定主持人（`defaultHostVoiceByEngine`，跨引擎与双引擎对比互不覆盖）；「常规」收拢外观、听众画像、成品输出目录与分窗配置及关于反馈。提供多阶段 `Dockerfile`（内置 `ffmpeg` / `yt-dlp`）与 `docker-compose.yml`（固定端口 `10108`，支持 `COMMUTECAST_OUTPUT_DIR` 挂载网盘同步目录）。CLI 保持单行无交互并支持 `--format json`（`serve` / `doctor` / `extract` / `voices` / `episodes` / `usage` / `radar` / `projects`）。
10. **YouTube 期刊雷达、双层期号归档与标题/简介持久批量翻译（`radar.ts`、`radarPresets.ts`、`radarTranslate.ts`、`WeeklyRadarSection` & `RadarToolbar`）**：独立首位菜单 `/radar`，免登录、免 YouTube API Key 拉取频道与「稍后听」播单公开 RSS 并持久归档至 SQLite；顶层提供 **「最新一期（默认）」** 与 **「往期月刊（如 `2026年12月刊`、`2026年11月刊`）」** 双层期刊切换，浏览最新一期时内部提供 `近 30 天 / 近 7 天` 筛选（跨月首日不空屏），翻阅往期月刊时自动隐藏相对天数筛选；内置 31 个高信噪比频道包并支持自由增删；默认过滤 Shorts 与短于 10 分钟碎片视频，自动标注「已入库 / 排队中」防重；已配激活文本模型 Key 时刷新自动批量翻译外语标题与简介并持久复用；勾选后一键批量入队并直达「任务中心」（已彻底移除「AI 挑 3 期」）。
11. **长视频多阶段 Agent、点菜式章节本与 SQLite 统一存储（`server/db/`、`server/longVideo/`、`ProjectDetailView` & `cliProjects.ts`）**：
    - **原生 SQLite 统一存储**：基于 Node.js 内置 `node:sqlite`（`DatabaseSync` + WAL + 外键约束 + `schema_migrations`；Docker 基础镜像升级至 `node:24-bookworm-slim`），将长视频项目本、章节进度、播客单集、音色库元数据、后台队列、精选雷达与 API 用量账本统一收口至 `~/.commutecast/commutecast.db`；首次启动无损导入旧 JSON 并归档至 `~/.commutecast/legacy-json-backup/`；`config.json`（含密钥 `0o600`）与大文件（MP3/封面/干声/字幕目录）保留磁盘，且被项目本引用的字幕目录受保护免受 7 天自动清理。
    - **Model + Harness 长视频架构与内置脱屏黄金语速单源联动**：
      - **Planner Harness**：本地零删词清洗完整保留 `[HH:MM:SS]` 时间锚点；超长视频（> 60 分钟）采用 Map-Reduce（跟随激活文本模型，Gemini 预设统一 `gemini-4-helium` 静态前缀置顶、`store: false`）与**迭代缺口补全（iterative gap recovery）**，确保全片时间轴零遗漏且大纲严格对齐，并按内置黄金语速（**310 字/分**，含结构停顿）落盘 `recommendedMinutes` 与 `densityReason`。
      - **Writer & KV Cache Harness**：按章 `[startSec - 30s, endSec + 30s]` 切片并做**停顿感知切分（pause-aware splitting）**，注入**非投毒 Glossary Lock 术语锁定表**；Gemini 预设采用纯隐式 KV 前缀缓存（`store: false`，无服务端会话状态链与跨 Key 失效风险；Prompt 静态前缀严格置顶，用量账本直接读取 `total_cached_tokens`，缓存读倍率 Gemini 4 / Helium `0.05×`、旧模型 `0.1×`），并配 `thinking_level: 'medium'`（限流交由免费→付费双 Key 池重试）；千问（DashScope）与自定义 OpenAI 兼容预设经原生 `fetch` 走 `POST ${baseUrl}/chat/completions`（自动 `json_schema` → `json_object` 降级，千问隐式缓存读按 `0.2×` 计费）；配合**全局跨节去重、防提前收尾（anti-premature-ending）**与 9 项确定性零 Token 质检（含拦禁「下一节/上一节」元术语泄露），产出真实 30–45 分钟高质量纯听觉音频。
      - **TTS Harness（`ttsHarness.ts` & `synthesizeEngines.ts`）**：合成前执行**通用发音护栏**（含 `Vite+`/`C++` 等加号处理与本地罗马数字护栏，不污染展示脚本）；每段切片经**声学体检门禁（acoustic sanity gate）**检测空音频、死静音、截断、失控跑飞与异常长静音并自动重试；非限流 **4xx 客户端错误快速失败（fail-fast）** 避免无效退避，并保持 Gemini 多角色（multi-speaker）合成配置正确。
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
- **动态音色目录与新声线提议**：导出 `.md` 包或调用内置 AI 时，动态注入当前引擎真实预置 `voice_id` 与 `~/.commutecast/voices/` 自定义干声人设；当引擎支持音色设计/克隆时（如带 VoiceDesign 的本地引擎），允许 AI 提议 `custom:<slug>` + `voice_design_prompt`；云端 Gemini 仅使用 10 个固定预置音色。
- **素材原生结构驱动选角规则（告别“懂王+捧哏”，严禁滥用多人圆桌）**：单人演讲、技术大会（单场或合集）、教程、科普、商业评论与纪录片一律默认 `solo`（单人深度精讲，保持严密逻辑不断流）；`dual` 默认仅用于原素材本身就是 2 人真实访谈或双主理人播客（用户显式指定 `dual` 解读单人素材时须为平等资深同行切磋，严禁“懂王+小白捧哏”）；仅当原素材本身包含 ≥ 3 位真实发言人（圆桌/辩论）时才允许 `multi`。
- **多章节自愈改写 Agent（9 项质检 + 最多 2 轮自动返工）**：内置改写生成后先跑零 Token 确定性质检（章节完整性、纯听觉去视觉与提示词/分节词防泄露卫生、角色与模式合规、目标时长字数预算、单段 ≤ 260 字、非空 `style` 提示、跨段查重、双人防霸麦与大纲核心实体覆盖）；若未通过，自动将具体问题作为返工指令回传模型修复（最多 2 轮），并将质检状态展示给用户。
- **内置脱屏黄金语速单源联动与长视频 30–45 分钟自适应**：基于实测听感校准将云端与本地收敛至同一舒适通勤语速，全链路内置唯一 **`DEFAULT_SPEECH_PACING`（310 字/分、云端 `atempo 0.90`、本地 `1.06x`、无损停顿 `220 / 340 / 680 ms`）** 做减法免配置；同步驱动 Planner 规划、Writer 字数预算、双端 TTS 与 `audioStitcher`；超长视频拆分后的每个章节按内容密度自适应落在 **30–45 分钟**，而 `<= 25 分钟` 的短素材始终严格按原长封顶绝不注水，并引入角色–音色防撞校验守门。
- **关于 MCP Fetch**：本应用不依赖外部 `mcp-fetch` 执行 YouTube 抓取（普通网页抓取会被 YouTube 字幕风控返回 0 字节）；外部 AI Agent 若已挂载搜索/网页抓取工具，可直接按 Skill 按需查证专有名词。

### 4.4 云端引擎成本调研与选型（2026-12-28 核实）

- **TTS 渠道策略（本地优先双引擎极简化，2026-12-30 移除小米 MiMo）**：
  1. **本地 MLX / GPU TTS（推荐默认，0 元长期主力）**：统一精简至 `Qwen3-TTS 1.7B`（Mac 8-bit MLX / GPU 原版，移除 0.6B 与小众备选），兼顾 0 成本、离线隐私与专属干声克隆。
  2. **Gemini TTS（可选云端引擎）**：`gemini-3.8-flash-lite-tts` 天生支持中英混读与原生多角色批量对话流（分批 1,650 字减少请求数），10 个沉稳广播级预置音色彻底解决技术播客口播突兀与英文专名读崩问题；配合免费/付费双 Key 池与 429 退避重试。
  - _(历史决策：实测小米 MiMo-V2.5 在技术类内容中音色突兀、中英混读与代码专名识别偏差严重且存在偶发尾句截断，已于 2026-12-30 彻底移除以减少维护负担。)_
- **下载/ASR 与 4 预设文本模型策略（本地下载优先 + 零依赖多模型与订阅接入）**：
  - **音频/字幕下载与转写（推荐本地模式）**：推荐在本地免 API Key 完成音视频下载、字幕提取与必要时的本地 ASR 转写；产出文本后，可按需一次性送往云端改写或复制至外部网页 AI。
  - **文本 LLM 四预设**：
    1. **`Google Gemini`（默认兼容）**：文本改写 / 规划 / 翻译统一采用单模型 **`gemini-4-helium`**（无低质文本分流，有免费层，付费极便宜：1 小时字幕改写仅约 1–4 毛，缓存读 `0.05×`），搭配可选 Gemini TTS 与按需启用的 **Gemini ASR（`gemini-3.5-transcribe`）**（免费层提供 **300 RPD / 100k TPM**，付费约 1.5–3.5 元/小时）。**内置 Google Search Grounding**：默认关闭，仅在 Gemini 预设且绑定付费 Key 时生效（付费层每月赠送 **5,000 次免费搜索**）。
    2. **`千问（阿里云百炼 DashScope）`**：默认国内北京节点 `https://dashscope.aliyuncs.com/compatible-mode/v1`（可选国际新加坡节点 `https://dashscope-intl.aliyuncs.com/compatible-mode/v1`）；推荐默认 **`qwen3.7-plus`**（国内约 ¥2/¥8 每百万 Token，10 小时 ViteConf 约 ¥2.99），亦可选旗舰 **`qwen4-max`**（¥10/¥30，10 小时约 ¥12.39）与轻量 **`qwen3.8-flash`**（¥0.8/¥2.7，10 小时约 ¥1.07）；对比 Gemini Helium（10 小时约 ¥19.05）具显著国内直连与成本优势，隐式缓存读 `0.2×`，新账号享每模型 100 万 Token / 90 天免费额度。
    3. **`ChatGPT 订阅（OpenAI）`**：基于官方 **Sign in with ChatGPT（SIWC）开源/本地动态注册流**（`client_id=dynamic_agent_client` + `ext_agent_host_id` + `127.0.0.1` 本地回环回调 + PKCE/JWKS 验签，凭证以 `0o600` 独立落盘 `~/.commutecast/chatgpt-auth.json`，不接触用户聊天记录）；授权 `chatgpt.tokens.use.direct` 后，支持动态拉取账号可用模型（`GET https://api.openai.com/v1/models`）并经官方公开 **`POST https://api.openai.com/v1/responses`**（强制 `store: false`、`stream: true`、顶层 `instructions`）复用用户 ChatGPT Go/Plus/Pro/Business 套餐额度（仅用于文本改写/拆章/翻译，不用于 ASR/TTS；按量 API 费用记为 ¥0.00 并提供官方「管理用量」直链）。
    4. **`自定义 OpenAI 兼容`**：通过原生 `fetch` 调用 `POST ${baseUrl}/chat/completions`（零新增依赖），用户自填远端 `https://` Base URL（仅 loopback/LAN 允许 `http://`）、模型 ID 与独立 Key，严格阻断 `user:pass@`、云元数据网段、链路本地 IPv6、尾点域名与 DNS 私有 IP SSRF，请求 `redirect: 'error'` 且按提供商严格隔离 API Key。
  - **不做 AI Studio 网页自动化脚本（非目标）**：外部网页 AI 协作（`ExternalAiPanel`）仅保留纯手动「一键复制 + 打开网页」，明确拒绝脆弱易断且存在风控/封号风险的 AI Studio 网页端浏览器/RPA 模拟点击自动化脚本。
- **密钥隔离、Gemini 双 Key 接力与用量账本**：
  - **统一密钥池**：所有云端密钥集中收口至「密钥与用量」（Gemini 免费/付费 Key、千问 DashScope Key、自定义 OpenAI 兼容 Key 相互严格隔离，绝不跨提供商混发）；接口仅返回掩码与来源，绝不回传明文。
  - **Gemini 智能接力策略**：默认 `free-first-fallback-paid`（免费 Key 优先永不扣费 → 遇到 `429` / 配额耗尽时自动无缝切换至付费 Key 并通过 WebSocket 提醒）；亦可选 `free-only`（严格隔离绝不扣费）或 `paid-first`；开启 **Google Search Grounding** 时直达付费 Key，未配则明确引导前往配置。
  - **本地账本与预算告警**：调用记录落盘 SQLite `~/.commutecast/commutecast.db`（`usage_records` 表，`provider` 支持 `gemini` / `local` / `qwen` / `chatgpt-plan` / `openai-compat`），按今日/本月/全部汇总模型用量、免费 Key 累计省下（¥）、付费预估费用、免费→付费切换次数与月度预算警戒线告警；缓存读按模型计费（Gemini 4 / Helium `0.05×`，千问隐式 `0.2×`，旧模型 `0.1×`），账本保留历史 `gemini-3.8-flash` 单价与 `2027-01-01` 调价节点以兼容旧记录；CLI 提供 `commutecast usage [--range today|month|all] --format json`。

### 4.5 音色库建档与多角色本地合成机制

- **两层分离（建档 vs 使用）**：
  - **建档层（「音色库」）**：提前上传或录制 3–10 秒干声（如「我的声音」「男主播」「女搭档」）并填写参考文本，永久保存在本机音色库，无需每期重复上传。
  - **使用层（「第 3 步：语音合成」）**：按剧本识别出的每个 `〔角色名〕` 从下拉框直接绑定音色库条目或预置音色。
- **本地与云端多角色合成与内置脱屏黄金韵律**：后端按剧本调度不同角色音色，由唯一内置 `DEFAULT_SPEECH_PACING` 统一驱动双端语速与无损结构化停顿（310 字/分、云端 `atempo 0.90`、本地 `1.06x`、停顿 `220 / 340 / 680 ms`），再经 `ffmpeg` 执行响度均衡（`loudnorm -16 LUFS`）与 MP3 封装。
- **本地 TTS 3 级兜底与 AI 声线补全校验**：
  - **AI 自定义声线补全（阶段 03 合成前校验）**：剧本含未入库的 `custom:<slug>` 声线提议或当前引擎不支持的音色时，合成前显式提醒并提供 3 项操作：「一键按 AI 描述生成声线并入库（本地 VoiceDesign `POST /api/voices/design-single`）」「去音色库上传/录制」「改选已有预置音色」。
  - **本地 TTS 双模型分工与兜底**：1. 常规播客默认直用内置预置音色（`CustomVoice`）；2. 使用音色库自录/上传干声或在制作台勾选「提取原视频主讲人音色（用完即丢）」时后台自动切至克隆模型（`Base`）；3. 若仍仅 1 个默认音色，阶段 03 显式提示补齐或放行。

### 4.6 本机环境体检与 YouTube 认证边界

- **启动前环境监测（Pre-flight Doctor）与本机服务受控启停**：启用任意非云端能力时，服务启动前及页面初始化自动检测 `ffmpeg`、`yt-dlp`、`mlx-audio`、本地 ASR/TTS 服务连通性与磁盘剩余空间，缺项给出对应平台安装命令；页面内支持严格白名单受控**一键启停本机 `mlx-audio` 服务**（`8000` / `8001`，同时运行时提示串行内存占用）。
- **下载进度与 30 秒停滞看门狗**：本机模型预下载（含硬件推荐列表与 `hf-mirror.com` 镜像切换）与 `yt-dlp` 长音轨下载均提供实时进度条与网速显示；采用 **30 秒无进度停滞看门狗**（有网速永不超时，连续 30 秒无字节增长自动判停滞），停滞或失败后支持**断点续传**或**清空重下**。
- **YouTube 登录与风控策略**：普通公开视频（已实测 10.25 小时 ViteConf 2026）**无需登录**即可提取字幕；仅在触发机器人校验、18+ 年龄限制或会员/私享视频时，优先支持可选的本地 `~/.commutecast/youtube-cookies.txt` 文件（`--cookies` 兜底），未放置文件时回退本机浏览器 Cookie 读取（如 `--cookies-from-browser`），不保存用户密码。

### 4.7 首次进入轻向导、精准能力守门与渐进式界面减负

- **首次进入两步轻向导（独立弹窗）**：首次打开或点击侧边栏底部/移动端顶栏状态入口时以独立 `Dialog` 弹窗呈现（不混入 `/radar` 列表、不强制跳转页面，且不遮挡 `/listen/:episodeId` 分享播放直链）：**第 1 步**提供 3 路线轻量预设（**混合模式（推荐） / 纯本地 · 半自动 / 全云端模式**，已手动混搭时不强行覆盖），选混合/全云端时内置 **`Google / 千问 / ChatGPT 订阅 / 自定义 OpenAI`** 快捷配置并留半自动退路，选纯本地时隐藏 Key 表单并展示半自动说明，同步按实际三环节展示环境检查；**第 2 步**按当前 TTS 能力自适应——支持克隆时重点介绍「提取原视频主讲人音色（用完即丢）」并内联推荐「录 5 秒自己的声音设为固定主持人（参考文本默认留空防错位失真，照念示例词可一键填入）」，同时支持试听并点选内置音色当主持人；不支持克隆的云端引擎则直接试听并一键将任意内置音色设为固定主持人。
- **精准能力守门（Tooltip + 禁用保护）**：按各步骤真实依赖精准禁用不可用操作（如缺失 `ffmpeg`、本地 ASR/TTS 未启动或对应 API Key 未配置），悬停 Tooltip 明确说明原因并提供一键跳转修复。**绝不禁用**零依赖的 YouTube 字幕提取、直接文本输入与外部 AI `.md` 导出/粘贴回流。
- **渐进式界面减负**：云端模式下自动将全绿的体检卡、本机模型预下载与 `mlx-audio` 启停卡收起为单行折叠条；Cookie / 分窗 / 手动部署命令与长 Skill 预览默认收起至折叠开关内，保持主路径清爽直觉。

### 4.8 v3 数据契约向后兼容与极简 UX 决策

- **100% 向后兼容的可选字段扩展**：`ScriptSegment` 新增 `startSec`/`endSec`（旧单集回退按字数比例估算）；`VideoMeta` 新增 `originalTitle`/`coverPath`/`coverUrl`；`EpisodeRecord` 新增 `originalTitle`/`coverPath`/`coverUrl`/`groupId`/`branchLabel`/`parentEpisodeId`/`sourceJobId`/`speakerBindings`；`QueueTask` 新增 `kind?: 'youtube' | 'audio' | 'text' | 'branch'`、`dualTtsCompare?: boolean`（SQLite `queue_tasks.dual_tts_compare` 默认 `0` 自动迁移）及对应载荷。
- **极简制作台与零中断原则**：导航采用 PC 4 主项 + 底部设置、H5 底部 5 Tab 对称结构，异步队列独立进入「任务中心（`/tasks`）」；制作台专注 YouTube 与本地音视频输入，默认一键后台静默入队生成，分步精调按需展开。
- **实时 Skill 模板端点**：提供 `GET /api/skill/template`（无字幕依赖），确保外部 AI 协作复制内容始终携带最新引擎音色清单与听觉规则。

---

## 5. 当前工程技术栈

- **质量与测试**：`pnpm` + `TypeScript` + `oxlint` + `oxfmt` + `knip` + `tsx --test`
- **前端**：React 19 + TanStack Router + Vite 8 + Tailwind CSS v4 + shadcn/ui + lucide-react
- **后端与部署**：Hono + `@hono/node-server` + `@hono/node-ws`（WebSocket）+ `zod` + `ffmpeg` + `yt-dlp` + Docker Compose（固定端口 `10108`）；配置/任务/音色/单集/队列统一落盘 `~/.commutecast/`，成品 MP3 默认输出 `~/Music/CommuteCast`（Windows `%USERPROFILE%\Music\CommuteCast`，支持 `COMMUTECAST_OUTPUT_DIR` 覆盖）
- **CLI**：`commutecast`（`serve` / `doctor` / `extract` / `voices` / `episodes` / `usage` / `radar` / `projects`，统一支持 `--format json`）
