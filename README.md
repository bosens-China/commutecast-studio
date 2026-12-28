![CommuteCast Studio](./docs/assets/banner.png)

# 晨途播客工坊（CommuteCast Studio）

面向开车通勤、做家务、散步、睡前等无法看屏幕的听觉场景，将长视频、本地音视频或长文章转为结构清晰、纯听觉友好的多角色中文播客，支持网页内沉浸收听与成品 MP3 自动落盘。

## 核心能力

| 环节 | 说明 |
| --- | --- |
| 素材提取 | 免登录抓取 YouTube 长视频字幕，无字幕或本地音视频自动静音切分与断点续跑，也支持直接粘贴文本 |
| 脱屏改写 | 统一播客改写协议，按内容自动匹配单人深讲、双人对谈或多人圆桌，将代码、图表与生僻术语转为纯口语表达；支持内置 AI 或复制完整提示词交由外部 AI 协作 |
| 语音合成与音色库 | 支持小米 MiMo、Gemini 与本机模型切换，可录制或上传干声建档，按角色分段合成并输出带封面与 ID3 标签的 MP3 |
| 收听与分支管理 | 常驻底栏与全屏同步台词播放器；同一素材支持衍生不同音色、时长或改写版本并原地编辑对比 |
| 密钥与用量控制 | 支持 Gemini 免费与付费 Key 自动接力、月度预算提醒与本地用量账本，也支持全流程本机离线运行 |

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

# 运行环境与本地依赖体检
commutecast doctor --format json

# 提取视频字幕或本地音频并导出改写协作包
commutecast extract "https://www.youtube.com/watch?v=VIDEO_ID" --format json
```
