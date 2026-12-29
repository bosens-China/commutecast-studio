![CommuteCast Studio](./docs/assets/banner.png)

# 晨途播客工坊（CommuteCast Studio）

面向开车通勤、做家务、健身、散步、睡前等不看屏幕的纯听觉场景，将长视频、本地音视频或长文章转为低密度、语速从容、多角色朗读的中文播客，支持网页内沉浸收听与成品 MP3 自动落盘。

## 核心能力

| 环节                 | 说明                                                                                                                                                                                                                                                |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 精选雷达             | 免登录订阅 YouTube 频道与播单公开 RSS，自动过滤 Shorts 与碎片短片、按月持久化归档，已配 Gemini Key 时自动批量翻译标题与简介，勾选即可一键入队生成播客                                                                                               |
| 素材提取             | 免登录抓取 YouTube 长视频字幕，无字幕或本地音视频自动静音切分与断点续跑，也支持直接粘贴文本                                                                                                                                                         |
| 脱屏改写             | 统一播客改写协议，严格忠实原意并按内容匹配单人精讲、双人对谈或多人圆桌；超长视频自动先规划完整章节目录，支持按需勾选章节分批续做，并通过静态前缀复用上下文缓存；支持可选 Google 搜索核实，或一键复制提示词并打开 Gemini / Google AI Studio 外部协作 |
| 语音合成与音色库     | 支持小米 MiMo、Gemini 与本机模型切换，默认偏慢从容语速与宽呼吸停顿；可录制或上传干声建档，输出带封面与 ID3 标签的 MP3                                                                                                                               |
| 收听、系列与分支管理 | 多章长视频自动聚合为系列合集抽屉，常驻极简底栏与全屏沉浸播放器支持临时待播列表、拖拽调序、锁屏与蓝牙上下集切控、单集分享直链与多版本分支对比                                                                                                        |
| 密钥与用量控制       | 支持 Gemini 免费与付费 Key 自动接力、上下文缓存节约统计、后台搜索核实开关、月度预算提醒与本地 SQLite 账本，也支持本机离线 ASR 转写与 TTS 语音合成/克隆                                                                                              |

## 一键部署（Docker Compose）

```bash
cp .env.example .env && docker compose up -d
```

启动后访问 `http://127.0.0.1:10107`。API Key 可在 `.env` 中预填，也可启动后在页面“设置”中配置。

如需将成品自动同步到手机或车机，可将 `docker-compose.yml` 中的 `./data/episodes` 替换为本机网盘同步目录（如 iCloud、阿里云盘或百度网盘目录），合成后的 MP3 会直接写入该目录。

## CLI 用法

CLI 支持单行无交互执行，并通过 `--format json` 输出结构化结果：

```bash
# 启动服务与 Web 界面
commutecast serve --port 10107

# 刷新并查看精选雷达长视频列表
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
