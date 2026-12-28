import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getLocalTtsModelDir } from './localTtsScript.ts';
import type { RecommendedModelItem } from './p0p1Types.ts';

const MODEL_ID_REGEX = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/;

interface CuratedModelSpec {
  id: string;
  label: string;
  role: 'tts' | 'asr';
  hardware: 'm1-pro' | 'rx-7700xt';
  sizeLabel: string;
  note: string;
}

const CURATED_MODELS: CuratedModelSpec[] = [
  {
    id: 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-6bit',
    label: 'Qwen3-TTS 1.7B CustomVoice (6-bit MLX)',
    role: 'tts',
    hardware: 'm1-pro',
    sizeLabel: '~2.1 GB',
    note: '推荐高音质多角色预置（Vivian / Dylan / Uncle_Fu / Serena），音色自然富有层次',
  },
  {
    id: 'mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit',
    label: 'Qwen3-TTS 0.6B CustomVoice (8-bit MLX)',
    role: 'tts',
    hardware: 'm1-pro',
    sizeLabel: '~1.2 GB',
    note: '轻量极速多角色预置，首次下载快、内存占用低',
  },
  {
    id: 'mlx-community/Qwen3-TTS-12Hz-1.7B-Base-6bit',
    label: 'Qwen3-TTS 1.7B Base 克隆版 (6-bit MLX)',
    role: 'tts',
    hardware: 'm1-pro',
    sizeLabel: '~2.1 GB',
    note: '零样本 3–10 秒干声克隆专用，配合「音色库」克隆个人或声线包声音',
  },
  {
    id: 'mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-6bit',
    label: 'Qwen3-TTS 1.7B VoiceDesign 捏声线 (6-bit MLX)',
    role: 'tts',
    hardware: 'm1-pro',
    sizeLabel: '~2.1 GB',
    note: '支持文字描述离线生成默认播客声线包（陈默 / 小雨 / 林峰）',
  },
  {
    id: 'mlx-community/Qwen3-ASR-1.7B-8bit',
    label: 'Qwen3-ASR 1.7B (8-bit MLX)',
    role: 'asr',
    hardware: 'm1-pro',
    sizeLabel: '~2.0 GB',
    note: '中英混读高精度本地语音转文字，适合无字幕技术长视频',
  },
  {
    id: 'mlx-community/Qwen3-ASR-0.6B-8bit',
    label: 'Qwen3-ASR 0.6B (8-bit MLX)',
    role: 'asr',
    hardware: 'm1-pro',
    sizeLabel: '~0.9 GB',
    note: '超快轻量本地转写，低内存占用',
  },
  {
    id: 'Qwen/Qwen3-TTS-12Hz-1.7B-Base',
    label: 'Qwen3-TTS 1.7B Base 高品质克隆版 (Windows / Linux)',
    role: 'tts',
    hardware: 'rx-7700xt',
    sizeLabel: '~4.5 GB',
    note: '推荐高保真零样本语音克隆（自动去静音与响度归一），ModelScope 国内高速下载',
  },
  {
    id: 'Qwen/Qwen3-TTS-12Hz-0.6B-Base',
    label: 'Qwen3-TTS 0.6B Base 轻量克隆版 (Windows / Linux)',
    role: 'tts',
    hardware: 'rx-7700xt',
    sizeLabel: '~2.5 GB',
    note: '轻量备选零样本克隆模型，低显存 / CPU 设备快速体验',
  },
  {
    id: 'Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice',
    label: 'Qwen3-TTS 1.7B CustomVoice (GPU)',
    role: 'tts',
    hardware: 'rx-7700xt',
    sizeLabel: '~3.4 GB',
    note: '12GB VRAM 黄金甜点，内置多角色中文播客音色',
  },
  {
    id: 'FunAudioLLM/CosyVoice2-0.5B',
    label: 'CosyVoice 2 0.5B (GPU / ONNX)',
    role: 'tts',
    hardware: 'rx-7700xt',
    sizeLabel: '~2.2 GB',
    note: '中文口语自然度高，支持预置音色与参考音频克隆',
  },
  {
    id: 'Qwen/Qwen3-ASR-1.7B',
    label: 'Qwen3-ASR 1.7B (GPU / ROCm)',
    role: 'asr',
    hardware: 'rx-7700xt',
    sizeLabel: '~3.5 GB',
    note: '中英双语精准转写，支持 12GB 显存串行运行',
  },
];

export class ModelValidationError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'ModelValidationError';
  }
}

export function validateModelId(raw: string | undefined): string {
  const trimmed = (raw || '').trim();
  if (!MODEL_ID_REGEX.test(trimmed) || trimmed.includes('..')) {
    throw new ModelValidationError(
      `模型 ID「${raw || ''}」格式无效，必须严格匹配 HuggingFace 格式 <org>/<repo>（仅允许字母、数字、._-）。`
    );
  }
  return trimmed;
}

function getHuggingFaceHubCacheDir(): string {
  const hfHome = process.env.HF_HOME?.trim();
  if (hfHome) return path.join(hfHome, 'hub');
  return path.join(os.homedir(), '.cache', 'huggingface', 'hub');
}

export function getModelCacheFolderPath(modelId: string): string {
  const safeId = validateModelId(modelId);
  const [org, repo] = safeId.split('/');
  return path.join(getHuggingFaceHubCacheDir(), `models--${org}--${repo}`);
}

export function getModelScopeTargetDir(modelId: string): string {
  const safeId = validateModelId(modelId);
  return getLocalTtsModelDir(safeId);
}

export async function computeDirSizeBytes(dirPath: string): Promise<number> {
  let total = 0;
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += await computeDirSizeBytes(full);
      } else if (entry.isFile()) {
        const st = await fs.stat(full).catch(() => null);
        if (st) total += st.size;
      }
    }
  } catch {
    // Missing cache folder
  }
  return total;
}

async function isModelCached(modelId: string): Promise<{ cached: boolean; cachedBytes: number }> {
  // 1. Check ~/.commutecast/local-tts/models/<repo> (ModelScope local_dir download)
  const localTtsDir = getModelScopeTargetDir(modelId);
  try {
    await fs.access(path.join(localTtsDir, 'config.json'));
    const bytes = await computeDirSizeBytes(localTtsDir);
    if (bytes > 1024 * 1024) {
      return { cached: true, cachedBytes: bytes };
    }
  } catch {
    // Not in local-tts/models
  }

  // 2. Check ~/.cache/modelscope/hub
  const [org, repo] = modelId.split('/');
  const msRoot = path.join(os.homedir(), '.cache', 'modelscope', 'hub');
  for (const msDir of [path.join(msRoot, 'models', org, repo), path.join(msRoot, org, repo)]) {
    try {
      await fs.access(path.join(msDir, 'config.json'));
      const bytes = await computeDirSizeBytes(msDir);
      if (bytes > 1024 * 1024) {
        return { cached: true, cachedBytes: bytes };
      }
    } catch {
      // Not in this ModelScope folder
    }
  }

  // 3. Check HuggingFace hub cache
  const folder = getModelCacheFolderPath(modelId);
  const blobsDir = path.join(folder, 'blobs');
  const snapshotsDir = path.join(folder, 'snapshots');
  const cachedBytes = await computeDirSizeBytes(blobsDir);
  try {
    const snaps = await fs.readdir(snapshotsDir);
    if (snaps.length > 0 && cachedBytes > 1024 * 1024) {
      return { cached: true, cachedBytes };
    }
  } catch {
    // Not cached yet
  }
  return { cached: false, cachedBytes };
}

export async function listRecommendedModels(): Promise<{
  models: RecommendedModelItem[];
  cacheDir: string;
}> {
  const items = await Promise.all(
    CURATED_MODELS.map(async (spec) => {
      const cacheState = await isModelCached(spec.id);
      return {
        ...spec,
        cached: cacheState.cached,
        cachedBytes: cacheState.cachedBytes,
      };
    })
  );
  return {
    models: items,
    cacheDir: getHuggingFaceHubCacheDir(),
  };
}
