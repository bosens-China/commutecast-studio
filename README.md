![EarFlow](./docs/assets/banner.png)

# 耳畔播客（EarFlow）

眼忙时用耳听：面向健身、开车、散步、做家务、睡前等全脱屏听觉场景，将长视频与本地音视频转为低密度、语速从容、多角色朗读的中文播客，支持网页内沉浸收听与成品 MP3 自动落盘。

## 核心能力

| 环节                 | 说明                                                                                                                                                                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 期刊雷达             | 免登录订阅 YouTube 频道与播单公开 RSS，按「最新一期（近 30 天 / 近 7 天）」与「往期月刊」双层归档，自动过滤 Shorts 与短片、批量翻译标题与简介，勾选即可一键入队生成播客                                                                  |
| 制作台与任务中心     | 专注 YouTube 链接与本地音视频投喂，支持单条/批量入队与「提取原视频主讲人音色（用完即丢）」；独立任务中心集中追踪异步进度、暂停取消与失败重试，未配 Gemini Key 时支持一键跳分步精调外部 AI 协作                                           |
| 脱屏改写             | 统一播客改写协议，严格忠实原意并按内容匹配单人精讲、双人对谈或多人圆桌；超长视频自动先规划完整章节目录，通过静态前缀复用上下文缓存；支持可选 Google 搜索核实，或一键复制提示词并打开 Gemini / Google AI Studio                           |
| 语音合成与音色库     | 支持云端 Gemini TTS（默认）与本机 Qwen3-TTS 1.7B 双模型自动分工（内置预置声线 + 按需零样本克隆），支持同稿「云端 + 本地」双引擎对比与内置脱屏黄金语速（310 字/分）；音色库收口于设置页，可录制/上传常驻干声并输出带封面与 ID3 标签的 MP3 |
| 播客库与沉浸收听     | 顶部收口「已生成播客」与「长视频章节本」双 Tab，多章长视频自动聚合为系列合集抽屉；常驻极简底栏与全屏沉浸播放器支持临时待播列表、拖拽调序、锁屏与蓝牙上下集切控、单集分享直链与多版本分支对比                                             |
| 密钥、图表与本地引擎 | 支持 Gemini 免费与付费 Key 自动接力、月度预算提醒、Token 趋势与模型/环节占比可视化图表及本地 SQLite 账本，并支持本机离线 ASR 转写与 TTS 语音合成/克隆                                                                                    |

## 一键部署（Docker Compose）

```bash
cp .env.example .env && docker compose up -d
```

启动后访问 `http://127.0.0.1:10107`。API Key 可在 `.env` 中预填，也可启动后在页面「设置」中配置。

如需将成品自动同步到手机或车机，可将 `docker-compose.yml` 中的 `./data/episodes` 替换为本机网盘同步目录（如 iCloud、阿里云盘或百度网盘目录），合成后的 MP3 会直接写入该目录。

## CLI 用法

CLI 支持单行无交互执行，并通过 `--format json` 输出结构化结果：

```bash
# 启动服务与 Web 界面
commutecast serve --port 10107

# 刷新并查看期刊雷达长视频列表
commutecast radar refresh --format json
commutecast radar list --days 30 --format json

# 运行环境与本地依赖体检
commutecast doctor --format json

# 提取视频字幕或本地音频并导出改写协作包
commutecast extract "https://www.youtube.com/watch?v=VIDEO_ID" --format json

# 规划超长视频章节目录并按章节号分批生成播客
commutecast projects list --format json
commutecast projects plan "https://www.youtube.com/watch?v=VIDEO_ID" --format json
commutecast projects generate <projectId> --chapters 1,3 --format json
```
