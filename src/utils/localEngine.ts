import type { HardwareProfile } from '../types';

export interface LocalPingResult {
  ok: boolean;
  latencyMs: number;
  status?: number;
  models?: string[];
  message: string;
}

export interface HardwareGuide {
  id: HardwareProfile;
  title: string;
  subtitle: string;
  vramSummary: string;
  recommendedStack: Array<{
    stage: string;
    model: string;
    memoryUsage: string;
    note: string;
  }>;
  asrCommand: string;
  ttsCommand: string;
  ytDlpCommand: string;
  tips: string[];
}

export const HARDWARE_GUIDES: Record<HardwareProfile, HardwareGuide> = {
  'm1-pro': {
    id: 'm1-pro',
    title: 'Apple M1 Pro（统一内存 · MLX 原生加速）',
    subtitle: '最省心的本地方案，原生跑通 Qwen3-ASR 与 Qwen3-TTS / Fish Speech，无 CUDA 依赖',
    vramSummary: '16GB / 32GB 统一内存 · 串行运行无压力',
    recommendedStack: [
      {
        stage: '音频抓取',
        model: 'yt-dlp (audio-only)',
        memoryUsage: '< 100 MB',
        note: '仅下载 m4a/mp3 音轨，比下视频省 90% 流量与时间',
      },
      {
        stage: '语音转文字 (ASR)',
        model: 'Qwen3-ASR-1.7B (MLX) 或 SenseVoiceSmall',
        memoryUsage: '~2.5 – 4.5 GB',
        note: 'Apple Silicon MLX 推理极快，中英混读精准',
      },
      {
        stage: '语音合成 / 克隆 (TTS)',
        model: 'Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit (MLX)',
        memoryUsage: '~1 – 3 GB',
        note: '内置 Vivian / Serena / Uncle_Fu / Dylan / Eric / Ryan 等中英音色，支持 VoiceDesign 与克隆',
      },
    ],
    asrCommand: `# 安装 mlx-audio[server] 并启动 OpenAI 兼容 ASR 服务
uv tool install "mlx-audio[server]"
mlx_audio.server --host 127.0.0.1 --port 8000 --allowed-origins "*"`,
    ttsCommand: `# 启动本地 TTS OpenAI 兼容服务（端口 8001）
# 若与 ASR 共用同一个 mlx_audio.server，把 TTS 地址也填 http://127.0.0.1:8000 即可
mlx_audio.server --host 127.0.0.1 --port 8001 --allowed-origins "*"`,
    ytDlpCommand: `# 安装依赖工具（或由本机 Hono 服务自动调用）
brew install yt-dlp ffmpeg
yt-dlp -f "bestaudio[ext=m4a]/bestaudio" -x --audio-format mp3 "YOUR_YOUTUBE_URL"`,
    tips: [
      'M1 Pro 上优先选 MLX 生态（mlx-audio），内存带宽利用率远高于 PyTorch MPS。',
      '因为工作流是「先转文字 → 改写 → 再合成音频」，ASR 和 TTS 串行调用即可，16GB 统一内存即可流畅跑完 1.7B 精度版本。',
      '所有本地 API 请求已由本机 Hono 后端统一代理，无需再为浏览器手动配置 CORS。',
    ],
  },
  'rx-7700xt': {
    id: 'rx-7700xt',
    title: 'AMD Radeon RX 7700 XT（12GB VRAM · RDNA 3）',
    subtitle: '12GB 显存充裕，推荐 Linux / WSL2 + ROCm，或 Windows 下 ONNX / Vulkan 加速',
    vramSummary: '12GB GDDR6 显存 · 串行卸载模型轻松跑满 FP16',
    recommendedStack: [
      {
        stage: '音频抓取',
        model: 'yt-dlp + ffmpeg',
        memoryUsage: '< 100 MB',
        note: '命令行一键提取纯音轨，免下载 4K 视频流',
      },
      {
        stage: '语音转文字 (ASR)',
        model: 'SenseVoiceSmall (ONNX) 或 Qwen3-ASR-1.7B (ROCm)',
        memoryUsage: '~2 – 5 GB VRAM',
        note: 'Windows 推荐 ONNX/DirectML 跑 SenseVoice；Linux/WSL2 可直接 ROCm 跑 Qwen3-ASR',
      },
      {
        stage: '语音合成 / 克隆 (TTS)',
        model: 'CosyVoice 2 / GPT-SoVITS / Qwen3-TTS-1.7B',
        memoryUsage: '~6 – 8 GB VRAM',
        note: '12GB 显存刚好处于 8–12GB 黄金甜点区间，零样本克隆游刃有余',
      },
    ],
    asrCommand: `# Linux / WSL2 (ROCm 6.x) 启动本地 ASR OpenAI 兼容服务（端口 8000）
export HSA_OVERRIDE_GFX_VERSION=11.0.1
uvicorn local_asr_server:app --host 127.0.0.1 --port 8000`,
    ttsCommand: `# 串行显存策略：转写结束后再加载 TTS 服务（端口 8001，释放 ASR 显存）
python -m fish_speech.webui --api --listen 127.0.0.1:8001`,
    ytDlpCommand: `# Windows PowerShell 一键安装依赖
winget install yt-dlp.yt-dlp Gyan.FFmpeg
yt-dlp -x --audio-format mp3 "YOUR_YOUTUBE_URL"`,
    tips: [
      'RX 7700 XT 拥有 12GB 显存，单跑 Qwen3-ASR-1.7B（~5GB）或 CosyVoice 2 / Qwen3-TTS-1.7B（~8GB）都很轻松，但切忌两个模型同时常驻显存。',
      '如果你同时拥有 M1 Pro 和 7700 XT，日常最省事的组合是：把 M1 Pro 当作常驻本地语音盒子，7700 XT 留给批处理。',
      '所有本地 API 请求已由本机 Hono 后端统一代理，浏览器不直接请求 127.0.0.1。',
    ],
  },
};

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('本地服务地址必须以 http:// 或 https:// 开头');
  }
  return parsed.toString().replace(/\/+$/, '');
}

/**
 * Tests connectivity to a local OpenAI-compatible ASR/TTS endpoint via the Hono backend proxy.
 */
export async function pingLocalEndpoint(
  baseUrl: string,
  kind: 'asr' | 'tts' = 'asr'
): Promise<LocalPingResult> {
  try {
    const clean = normalizeBaseUrl(baseUrl);
    const res = await fetch('/api/local/ping', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl: clean, kind }),
    });
    const data = (await res.json()) as Partial<LocalPingResult> & { error?: string };
    if (!res.ok) {
      return {
        ok: false,
        latencyMs: data.latencyMs ?? 0,
        message: data.error || data.message || `代理探测失败（HTTP ${res.status}）`,
      };
    }
    return {
      ok: Boolean(data.ok),
      latencyMs: data.latencyMs ?? 0,
      status: data.status,
      models: data.models,
      message: data.message || (data.ok ? '连接成功' : '无法连接本地服务'),
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : '网络不可达';
    return {
      ok: false,
      latencyMs: 0,
      message: `无法通过本机后端代理连接服务（${detail}）。`,
    };
  }
}
