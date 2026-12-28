import type { EngineSettings, HardwareProfile } from '../types';

export interface LocalPingResult {
  ok: boolean;
  latencyMs: number;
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
        model: 'Qwen3-TTS-1.7B (MLX) 或 Fish Speech',
        memoryUsage: '~4 – 6 GB',
        note: '支持 3 秒参考音色克隆，长播客自然度极佳',
      },
    ],
    asrCommand: `# 安装 mlx-audio 并启动 OpenAI 兼容 ASR 服务（开启浏览器 CORS）
pip install -U mlx-audio fastapi uvicorn
mlx_audio.server --host 127.0.0.1 --port 8000 --cors-origins "*"`,
    ttsCommand: `# 使用 mlx-audio 或 Qwen3-TTS 本地 OpenAI 兼容服务（端口 8001）
# 若与 ASR 共用同一个 mlx_audio.server，把 TTS 地址也填 http://127.0.0.1:8000 即可
mlx_audio.server --host 127.0.0.1 --port 8001 --cors-origins "*"`,
    ytDlpCommand: `# 仅下载 YouTube 纯音频轨（m4a）后拖入工作台实验 (b)
brew install yt-dlp ffmpeg
yt-dlp -f "bestaudio[ext=m4a]/bestaudio" -x --audio-format mp3 "YOUR_YOUTUBE_URL"`,
    tips: [
      'M1 Pro 上优先选 MLX 生态（mlx-audio），内存带宽利用率远高于 PyTorch MPS。',
      '因为工作流是「先转文字 → 改写 → 再合成音频」，ASR 和 TTS 串行调用即可，16GB 统一内存即可流畅跑完 1.7B 精度版本。',
      '浏览器直接访问 http://127.0.0.1 端口，请确保启动命令带有 CORS 允许参数。',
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
# Windows 用户建议使用 FunASR + ONNX Runtime DirectML 避免 ROCm 折腾
export HSA_OVERRIDE_GFX_VERSION=11.0.1
uvicorn local_asr_server:app --host 127.0.0.1 --port 8000`,
    ttsCommand: `# 串行显存策略：转写结束后再加载 TTS 服务（端口 8001，释放 ASR 显存）
# 兼容 OpenAI /v1/audio/speech 协议（支持 CosyVoice2 / Fish Speech / Qwen3-TTS 封装）
python -m fish_speech.webui --api --listen 127.0.0.1:8001 --cors`,
    ytDlpCommand: `# Windows PowerShell 一键只下载音频轨
winget install yt-dlp.yt-dlp Gyan.FFmpeg
yt-dlp -x --audio-format mp3 "YOUR_YOUTUBE_URL"`,
    tips: [
      'RX 7700 XT 拥有 12GB 显存，单跑 Qwen3-ASR-1.7B（~5GB）或 CosyVoice 2 / Qwen3-TTS-1.7B（~8GB）都很轻松，但切忌两个模型同时常驻显存。',
      '如果你同时拥有 M1 Pro 和 7700 XT，日常最省事的组合是：把 M1 Pro 当作常驻本地语音盒子（MLX 生态开箱即用），7700 XT 留给游戏或 Linux ROCm 批处理。',
      '本地服务需返回 Access-Control-Allow-Origin 响应头，以便浏览器直接通信。',
    ],
  },
};

function sanitizeLocalUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('本地服务地址必须以 http:// 或 https:// 开头');
  }
  return parsed.toString().replace(/\/+$/, '');
}

export async function pingLocalEndpoint(baseUrl: string): Promise<LocalPingResult> {
  const started = performance.now();
  try {
    const clean = sanitizeLocalUrl(baseUrl);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3500);
    const res = await fetch(`${clean}/v1/models`, {
      method: 'GET',
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    const latencyMs = Math.round(performance.now() - started);
    if (res.ok) {
      return {
        ok: true,
        latencyMs,
        message: `连接成功（HTTP ${res.status} · ${latencyMs} ms）`,
      };
    }
    return {
      ok: false,
      latencyMs,
      message: `服务已响应但状态为 HTTP ${res.status}，请确认兼容 OpenAI 接口路径`,
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - started);
    const detail = err instanceof Error ? err.message : '网络不可达';
    return {
      ok: false,
      latencyMs,
      message: `无法直连本机服务（${detail}）。请确认服务已启动并允许跨域 CORS。`,
    };
  }
}

/**
 * Calls a browser-reachable local OpenAI-compatible transcription endpoint (/v1/audio/transcriptions).
 */
export async function transcribeWithLocalAsr(
  file: File,
  settings: EngineSettings
): Promise<{ text: string; elapsedMs: number }> {
  const clean = sanitizeLocalUrl(settings.asrLocalBaseUrl);
  const started = performance.now();
  const form = new FormData();
  form.append('file', file);
  form.append('model', settings.asrLocalModel || 'Qwen/Qwen3-ASR-1.7B');

  const res = await fetch(`${clean}/v1/audio/transcriptions`, {
    method: 'POST',
    body: form,
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`本地 ASR 接口返回 HTTP ${res.status}${body ? `: ${body.slice(0, 160)}` : ''}`);
  }

  const contentType = res.headers.get('content-type') || '';
  let text = '';
  if (contentType.includes('application/json')) {
    const data = (await res.json()) as { text?: string; transcript?: string };
    text = (data.text ?? data.transcript ?? '').trim();
  } else {
    text = (await res.text()).trim();
  }

  if (!text) {
    throw new Error('本地 ASR 接口返回了空文本');
  }

  return {
    text,
    elapsedMs: Math.round(performance.now() - started),
  };
}

/**
 * Calls a browser-reachable local OpenAI-compatible speech endpoint (/v1/audio/speech).
 * Requests WAV format so the client stitcher can merge chunks seamlessly.
 */
export async function synthesizeChunkWithLocalTts(
  text: string,
  voice: string,
  settings: EngineSettings
): Promise<Uint8Array> {
  const clean = sanitizeLocalUrl(settings.ttsLocalBaseUrl);
  const payload: Record<string, unknown> = {
    model: settings.ttsLocalModel || 'Qwen/Qwen3-TTS-1.7B',
    input: text,
    voice: voice || 'zh-host-warm',
    response_format: 'wav',
  };

  if (settings.ttsReferenceClipBase64) {
    payload.reference_audio_base64 = settings.ttsReferenceClipBase64;
  }

  const res = await fetch(`${clean}/v1/audio/speech`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`本地 TTS 接口返回 HTTP ${res.status}${body ? `: ${body.slice(0, 160)}` : ''}`);
  }

  const arrayBuffer = await res.arrayBuffer();
  return new Uint8Array(arrayBuffer);
}
