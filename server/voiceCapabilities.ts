import { loadConfig } from './config.ts';
import { pingLocalEndpoint } from './doctor.ts';
import { GEMINI_PRESET_VOICES, MIMO_PRESET_VOICES } from './mimoTts.ts';
import type {
  LocalFallbackLevel,
  LocalTtsCapabilities,
  PresetVoiceOption,
  VoiceProfile,
} from './types.ts';
import { sanitizeLocalServiceUrl } from './urlSecurity.ts';
import { listCustomVoices } from './voices.ts';

function inferMatrixPresets(modelNames: string[]): {
  presets: PresetVoiceOption[];
  supportsVoiceDesign: boolean;
} {
  const joined = modelNames.join(' ').toLowerCase();
  const supportsVoiceDesign = joined.includes('voicedesign') || joined.includes('voice-design');

  if (joined.includes('customvoice') || joined.includes('custom-voice')) {
    return {
      supportsVoiceDesign,
      presets: [
        {
          id: 'Vivian',
          label: 'Vivian · Qwen3 明亮中文女声',
          engine: 'local',
          tone: '清晰自然，适合轻快女搭档与主讲',
          language: 'zh/en',
        },
        {
          id: 'Serena',
          label: 'Serena · Qwen3 温和中文女声',
          engine: 'local',
          tone: '温和知性播客腔，适合晨间陪伴',
          language: 'zh/en',
        },
        {
          id: 'Uncle_Fu',
          label: 'Uncle_Fu · Qwen3 沉稳中文男声',
          engine: 'local',
          tone: '低沉浑厚，适合技术主讲与深度总结',
          language: 'zh',
        },
        {
          id: 'Dylan',
          label: 'Dylan · Qwen3 北京自然男声',
          engine: 'local',
          tone: '自然口语化，适合对谈追问与案例拆解',
          language: 'zh',
        },
        {
          id: 'Eric',
          label: 'Eric · Qwen3 活络中文男声',
          engine: 'local',
          tone: '语调生动明快，适合观点交锋与互动',
          language: 'zh',
        },
        {
          id: 'Ryan',
          label: 'Ryan · Qwen3 清晰英文男声',
          engine: 'local',
          tone: '节奏明快，适合中英混读技术播客',
          language: 'en/zh',
        },
      ],
    };
  }

  if (joined.includes('cosyvoice')) {
    return {
      supportsVoiceDesign,
      presets: [
        {
          id: '中文女',
          label: '中文女 · CosyVoice 预置',
          engine: 'local',
          tone: '标准清晰中文女声',
          language: 'zh',
        },
        {
          id: '中文男',
          label: '中文男 · CosyVoice 预置',
          engine: 'local',
          tone: '沉稳中文男声',
          language: 'zh',
        },
        {
          id: '英文女',
          label: '英文女 · CosyVoice 预置',
          engine: 'local',
          tone: '自然英文女声',
          language: 'en',
        },
      ],
    };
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

/**
 * Builds an OpenAI/mlx-audio compatible `/v1/audio/speech` JSON payload.
 * Enforces mlx-audio `qwen3_tts.py` rules:
 * - Voice cloning (`ref_audio` / `ref_text`) MUST omit `voice` and `instruct`.
 * - Non-cloning CustomVoice maps `'default'` to `'Vivian'` and passes `instruct`, `speed`, & `lang_code`.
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
  const payload: Record<string, unknown> = {
    model: params.model,
    input: params.input,
    response_format: params.responseFormat || 'wav',
  };

  if (typeof params.speed === 'number' && Number.isFinite(params.speed) && params.speed > 0) {
    payload.speed = Number(params.speed.toFixed(2));
  }

  const hasCjk = /[\u4e00-\u9fff]/.test(params.input);
  const effectiveLangCode = params.langCode || (hasCjk ? 'zh' : undefined);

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

  const lowerModel = params.model.toLowerCase();
  const isCustomVoice = lowerModel.includes('customvoice') || lowerModel.includes('custom-voice');
  const isVoiceDesign = lowerModel.includes('voicedesign') || lowerModel.includes('voice-design');

  let effectiveVoice = (params.voice || 'default').trim();
  if ((!effectiveVoice || effectiveVoice === 'default') && isCustomVoice) {
    effectiveVoice = 'Vivian';
  }
  if (effectiveVoice && !isVoiceDesign) {
    payload.voice = effectiveVoice;
  }

  const effectiveInstruct = (params.instruct ?? params.style ?? '').trim();
  if (effectiveInstruct && (isCustomVoice || isVoiceDesign)) {
    payload.instruct = effectiveInstruct;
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

  const [ping, endpointVoices] = await Promise.all([
    pingLocalEndpoint(baseUrl),
    probeLocalVoicesEndpoint(baseUrl, model),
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
      '第 3 级（单默认音色提醒）：当前本地模型未检测到多个预置音色且音色库不足 2 个干声；建议上传/录制干声或「一键生成默认播客声线包」，否则多人播客将由单一默认音色朗读。';
  }

  return {
    reachable: ping.ok,
    baseUrl,
    model,
    detectedModels,
    presetVoices,
    supportsVoiceDesign: matrix.supportsVoiceDesign,
    customVoiceCount,
    fallbackLevel,
    hint,
  };
}

export async function getVoicesPayload(): Promise<{
  voices: VoiceProfile[];
  mimoPresets: PresetVoiceOption[];
  geminiPresets: PresetVoiceOption[];
  localCapabilities: LocalTtsCapabilities;
}> {
  const voices = await listCustomVoices();
  const localCapabilities = await detectLocalTtsCapabilities({ customVoiceCount: voices.length });
  return {
    voices,
    mimoPresets: MIMO_PRESET_VOICES,
    geminiPresets: GEMINI_PRESET_VOICES,
    localCapabilities,
  };
}
