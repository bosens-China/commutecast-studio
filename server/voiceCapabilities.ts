import { loadConfig } from './config.ts';
import { pingLocalEndpoint } from './doctor.ts';
import { findBinaryInEnhancedPath } from './envPath.ts';
import { estimateSpokenDurationSec } from './ttsHarness.ts';
import type {
  AppConfig,
  LocalFallbackLevel,
  LocalTtsCapabilities,
  PresetVoiceOption,
  VoiceProfile,
} from './types.ts';
import { sanitizeLocalServiceUrl } from './urlSecurity.ts';
import { listCustomVoices } from './voices.ts';

const GEMINI_VOICE_SPECS: ReadonlyArray<readonly [string, string, string]> = [
  ['Kore', 'Kore · 知性主播', '清晰沉稳，适合主讲与节奏把控'],
  ['Puck', 'Puck · 活力搭档', '轻快自然，适合同行互动与举例子'],
  ['Charon', 'Charon · 深度评论', '低沉有质感，适合硬核技术剖析与精讲'],
  ['Fenrir', 'Fenrir · 锐利嘉宾', '干练直接，适合观点交锋与追问'],
  ['Zephyr', 'Zephyr · 温和讲述', '柔和舒缓，适合长途放松收听'],
  ['Aoede', 'Aoede · 明快女声', '清亮自然，适合娓娓道来与案例串讲'],
  ['Leda', 'Leda · 青春女声', '轻盈灵动，适合好奇追问与节奏活跃'],
  ['Orus', 'Orus · 稳重男声', '浑厚笃定，适合深度分析与权威解读'],
  ['Callirrhoe', 'Callirrhoe · 随和搭档', '轻松亲切，适合闲聊过渡与生活类比'],
  ['Alnilam', 'Alnilam · 笃定男声', '干脆有力，适合要点拆解与清晰收束'],
];

export const GEMINI_PRESET_VOICES: PresetVoiceOption[] = GEMINI_VOICE_SPECS.map(
  ([id, label, tone]) => ({ id, label, engine: 'gemini', tone, language: 'zh/en' })
);

const QWEN_CUSTOM_VOICE_SPECS: ReadonlyArray<readonly [string, string, string, string]> = [
  [
    'Serena',
    'Serena · Qwen3 温和中文女声',
    '温和知性播客腔，中英衔接自然，适合主讲与陪伴',
    'zh/en',
  ],
  ['Ryan', 'Ryan · Qwen3 清晰中英男声', '节奏明快、中英混读清晰，适合技术拆解与搭档', 'en/zh'],
  ['Vivian', 'Vivian · Qwen3 明亮中文女声', '清晰自然，适合轻快女搭档与主讲', 'zh/en'],
  ['Uncle_Fu', 'Uncle_Fu · Qwen3 沉稳中文男声', '低沉浑厚，适合技术主讲与深度总结', 'zh'],
  ['Dylan', 'Dylan · Qwen3 北京自然男声', '自然口语化，适合对谈追问与案例拆解', 'zh'],
  ['Eric', 'Eric · Qwen3 活络中文男声', '语调生动明快，适合观点交锋与互动', 'zh'],
];

function inferMatrixPresets(modelNames: string[]): {
  presets: PresetVoiceOption[];
  supportsVoiceDesign: boolean;
} {
  const joined = modelNames.join(' ').toLowerCase();
  const supportsVoiceDesign = joined.includes('voicedesign') || joined.includes('voice-design');
  const toLocal = (specs: ReadonlyArray<readonly [string, string, string, string]>) =>
    specs.map(([id, label, tone, language]): PresetVoiceOption => ({
      id,
      label,
      engine: 'local',
      tone,
      language,
    }));

  if (joined.includes('customvoice') || joined.includes('custom-voice')) {
    return { supportsVoiceDesign, presets: toLocal(QWEN_CUSTOM_VOICE_SPECS) };
  }
  return { presets: [], supportsVoiceDesign };
}

async function probeLocalVoicesEndpoint(
  baseUrl: string,
  model: string
): Promise<PresetVoiceOption[]> {
  let clean = '';
  try {
    clean = sanitizeLocalServiceUrl(baseUrl);
  } catch {
    return [];
  }

  const candidateUrls = [
    `${clean}/v1/audio/voices?model=${encodeURIComponent(model)}`,
    `${clean}/v1/voices`,
  ];

  for (const url of candidateUrls) {
    try {
      const res = await fetch(url, {
        method: 'GET',
        signal: AbortSignal.timeout(2500),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        voices?: Array<string | { id?: string; name?: string; description?: string }>;
        data?: Array<string | { id?: string; name?: string; description?: string }>;
      };
      const rawList = Array.isArray(data.voices)
        ? data.voices
        : Array.isArray(data.data)
          ? data.data
          : [];
      const presets: PresetVoiceOption[] = [];
      for (const item of rawList) {
        if (typeof item === 'string' && item.trim()) {
          presets.push({
            id: item.trim(),
            label: `${item.trim()} · 本地预置`,
            engine: 'local',
            tone: '本地服务端预置音色',
          });
        } else if (item && typeof item === 'object') {
          const id = (item.id || item.name || '').trim();
          if (id) {
            presets.push({
              id,
              label: `${item.name || id} · 本地预置`,
              engine: 'local',
              tone: item.description || '本地服务端预置音色',
            });
          }
        }
      }
      if (presets.length > 0) return presets;
    } catch {
      // Try next candidate URL
    }
  }
  return [];
}

function isLocalModelCloningUnsupported(model: string): boolean {
  const lower = model.toLowerCase();
  return (
    lower.includes('customvoice') ||
    lower.includes('custom-voice') ||
    lower.includes('voicedesign') ||
    lower.includes('voice-design')
  );
}

/** Dual-model routing: resolve Base cloning model for current platform when cloning is needed. */
export function resolveLocalCloneModel(configuredModel: string): string {
  const trimmed = (configuredModel || '').trim();
  if (trimmed && !isLocalModelCloningUnsupported(trimmed)) {
    return trimmed;
  }
  const isMlx =
    trimmed.startsWith('mlx-community/') ||
    (process.platform === 'darwin' && process.arch === 'arm64' && !trimmed.startsWith('Qwen/'));
  return isMlx ? 'mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit' : 'Qwen/Qwen3-TTS-12Hz-1.7B-Base';
}

/** Dual-model routing: resolve CustomVoice built-in preset model when no reference clip is used. */
export function resolveLocalPresetModel(configuredModel: string): string {
  const trimmed = (configuredModel || '').trim();
  const lower = trimmed.toLowerCase();
  if (lower.includes('customvoice') || lower.includes('custom-voice')) {
    return trimmed;
  }
  // Pass through third-party local OpenAI-compatible TTS models unchanged
  if (trimmed && !lower.includes('qwen3-tts')) {
    return trimmed;
  }
  const isMlx =
    trimmed.startsWith('mlx-community/') ||
    (process.platform === 'darwin' && process.arch === 'arm64' && !trimmed.startsWith('Qwen/'));
  return isMlx
    ? 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit'
    : 'Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice';
}

export interface LocalVoiceContext {
  localPresetIds: string[];
  allowVoiceCloning: boolean;
  effectiveCustomVoices: VoiceProfile[];
}

export async function resolveLocalVoiceContext(
  config: Pick<AppConfig, 'ttsLocalBaseUrl' | 'ttsLocalModel'>,
  customVoices: VoiceProfile[]
): Promise<LocalVoiceContext> {
  try {
    const caps = await detectLocalTtsCapabilities({
      baseUrl: config.ttsLocalBaseUrl,
      model: config.ttsLocalModel,
      customVoiceCount: customVoices.length,
    });
    const allowVoiceCloning = !isLocalModelCloningUnsupported(caps.model);
    return {
      localPresetIds: caps.presetVoices.map((v) => v.id),
      allowVoiceCloning,
      effectiveCustomVoices: allowVoiceCloning ? customVoices : [],
    };
  } catch {
    const allowVoiceCloning = !isLocalModelCloningUnsupported(config.ttsLocalModel);
    return {
      localPresetIds: [],
      allowVoiceCloning,
      effectiveCustomVoices: allowVoiceCloning ? customVoices : [],
    };
  }
}

/** Returns true for Apple Silicon mlx-audio Qwen3-TTS checkpoints (which ignore `speed` and expect full language names). */
export function isMlxQwenTtsModel(model: string): boolean {
  const lower = (model || '').trim().toLowerCase();
  return lower.startsWith('mlx-community/') && lower.includes('qwen3-tts');
}

const QWEN_PODCAST_INSTRUCT_BASE =
  '用自然从容、吐字清晰、节奏流畅的中文播客主播语气讲述，中英文自然衔接，避免播音腔或过度夸张起伏';

function formatQwenCustomVoiceInstruct(rawStyle: string): string {
  const clean = rawStyle.trim();
  if (!clean) return QWEN_PODCAST_INSTRUCT_BASE;
  if (clean.length >= 28 || clean.includes('播客') || clean.includes('语气')) return clean;
  return `${QWEN_PODCAST_INSTRUCT_BASE}。当前段落：${clean}`;
}

/**
 * Builds an OpenAI/mlx-audio compatible `/v1/audio/speech` JSON payload.
 * Enforces mlx-audio `qwen3_tts.py` rules:
 * - Voice cloning (`ref_audio` / `ref_text`) MUST omit `voice` and `instruct`.
 * - Non-cloning CustomVoice maps `'default'` to `'Serena'`, binds `lang_code: 'chinese'`
 *   (matching `codec_language_id`), applies steady podcast sampling, and omits `speed`
 *   for mlx-audio Qwen3-TTS (where `speed` is ignored and disables continuous batching).
 */
export function buildLocalTtsSpeechPayload(params: {
  model: string;
  input: string;
  voice?: string;
  style?: string;
  instruct?: string;
  langCode?: string;
  speed?: number;
  responseFormat?: string;
  refAudio?: string;
  refText?: string;
  referenceAudioBase64?: string;
  referenceMimeType?: string;
  referenceText?: string;
}): Record<string, unknown> {
  const lowerModel = params.model.toLowerCase();
  const isQwenTts = lowerModel.includes('qwen3-tts');
  const isMlxQwen = isMlxQwenTtsModel(params.model);
  const payload: Record<string, unknown> = {
    model: params.model,
    input: params.input,
    response_format: params.responseFormat || 'wav',
  };

  if (
    !isMlxQwen &&
    typeof params.speed === 'number' &&
    Number.isFinite(params.speed) &&
    params.speed > 0
  ) {
    payload.speed = Number(params.speed.toFixed(2));
  }

  if (isQwenTts) {
    payload.temperature = 0.65;
    payload.top_p = 0.9;
    payload.top_k = 40;
    payload.repetition_penalty = 1.08;
    const expectedSec = estimateSpokenDurationSec(params.input, 310);
    // Qwen3-TTS 12Hz emits 12 frames/sec; bound max_tokens (~2.1x expected duration)
    // so a missed EOS fails fast in ~15-30s instead of hitting checkpoint default 8192 (~11 min audio).
    payload.max_tokens = Math.min(1440, Math.max(120, Math.ceil(expectedSec * 2.1 * 12)));
  }

  const hasCjk = /[\u4e00-\u9fff]/.test(params.input);
  const effectiveLangCode =
    params.langCode || (hasCjk ? (isQwenTts ? 'chinese' : 'zh') : undefined);

  const rawRefAudio = params.refAudio?.trim() || params.referenceAudioBase64?.trim();
  if (rawRefAudio) {
    const mime = (params.referenceMimeType || 'audio/wav').split(';')[0].trim();
    payload.ref_audio = rawRefAudio.startsWith('data:')
      ? rawRefAudio
      : `data:${mime};base64,${rawRefAudio}`;
    const effectiveRefText = (params.refText ?? params.referenceText ?? '').trim();
    if (effectiveRefText) {
      payload.ref_text = effectiveRefText;
    }
    if (effectiveLangCode) {
      payload.lang_code = effectiveLangCode;
    }
    // Strictly omit `voice` and `instruct` when cloning (qwen3_tts.py rejects them with HTTP 400)
    return payload;
  }

  const isCustomVoice = lowerModel.includes('customvoice') || lowerModel.includes('custom-voice');
  const isVoiceDesign = lowerModel.includes('voicedesign') || lowerModel.includes('voice-design');

  let effectiveVoice = (params.voice || 'default').trim();
  if ((!effectiveVoice || effectiveVoice === 'default') && isCustomVoice) {
    effectiveVoice = 'Serena';
  }
  if (effectiveVoice && !isVoiceDesign) {
    payload.voice = effectiveVoice;
  }

  const rawInstruct = (params.instruct ?? params.style ?? '').trim();
  if (isCustomVoice) {
    payload.instruct = formatQwenCustomVoiceInstruct(rawInstruct);
  } else if (rawInstruct && isVoiceDesign) {
    payload.instruct = rawInstruct;
  }

  if (effectiveLangCode && (isCustomVoice || isVoiceDesign)) {
    payload.lang_code = effectiveLangCode;
  }

  return payload;
}

export async function detectLocalTtsCapabilities(options?: {
  baseUrl?: string;
  model?: string;
  customVoiceCount?: number;
}): Promise<LocalTtsCapabilities> {
  const config = await loadConfig();
  const baseUrl = options?.baseUrl?.trim() || config.ttsLocalBaseUrl;
  const model = options?.model?.trim() || config.ttsLocalModel;
  const customVoiceCount =
    typeof options?.customVoiceCount === 'number'
      ? options.customVoiceCount
      : (await listCustomVoices()).length;

  const [ping, endpointVoices, demucsBin] = await Promise.all([
    pingLocalEndpoint(baseUrl),
    probeLocalVoicesEndpoint(baseUrl, model),
    findBinaryInEnhancedPath('demucs'),
  ]);

  const detectedModels = ping.models ?? [];
  const matrix = inferMatrixPresets([model, ...detectedModels]);
  const presetVoices = endpointVoices.length > 0 ? endpointVoices : matrix.presets;

  let fallbackLevel: LocalFallbackLevel = 'single-default';
  let hint = '';

  if (presetVoices.length >= 2) {
    fallbackLevel = 'presets';
    hint = `第 1 级（预置多音色接管）：检测到 ${presetVoices.length} 个本地预置音色，多角色播客可直接自动区分声线。`;
  } else if (customVoiceCount >= 2) {
    fallbackLevel = 'voice-library';
    hint = `第 2 级（音色库克隆接管）：当前本机音色库已有 ${customVoiceCount} 个参考干声，多角色播客可离线自动分配不同声线。`;
  } else {
    fallbackLevel = 'single-default';
    hint =
      '当前本地模型未检测到多个预置音色且音色库不足 2 个干声；建议下载本地 CustomVoice 内置声线模型，或在「设置 → 音色库」上传/录制干声。';
  }

  return {
    reachable: ping.ok,
    baseUrl,
    model,
    detectedModels,
    presetVoices,
    supportsVoiceDesign: matrix.supportsVoiceDesign,
    demucsAvailable: Boolean(demucsBin),
    customVoiceCount,
    fallbackLevel,
    hint,
  };
}

export async function getVoicesPayload(): Promise<{
  voices: VoiceProfile[];
  geminiPresets: PresetVoiceOption[];
  localCapabilities: LocalTtsCapabilities;
}> {
  const voices = await listCustomVoices();
  const localCapabilities = await detectLocalTtsCapabilities({ customVoiceCount: voices.length });
  return {
    voices,
    geminiPresets: GEMINI_PRESET_VOICES,
    localCapabilities,
  };
}
