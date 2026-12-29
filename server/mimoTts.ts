import { withRateLimitRetry } from './ai.ts';
import { getEffectiveMimoKey, loadConfig } from './config.ts';
import { resolveSpeechPacingProfile } from './longVideo/durationBudget.ts';
import type { PresetVoiceOption, SpeechPacingPreset } from './types.ts';
import { sanitizeMimoBaseUrl } from './urlSecurity.ts';
import { estimateTextTokens, recordUsage } from './usage.ts';

export const MIMO_PRESET_VOICES: PresetVoiceOption[] = [
  {
    id: 'mimo_default',
    label: 'MiMo 默认音色',
    engine: 'mimo',
    tone: '自然均衡，通用播客讲述',
    language: 'zh/en',
  },
  {
    id: '冰糖',
    label: '冰糖 · 清甜女声',
    engine: 'mimo',
    tone: '清脆明快，适合轻快搭档与日常对谈',
    language: 'zh',
  },
  {
    id: '茉莉',
    label: '茉莉 · 温柔女声',
    engine: 'mimo',
    tone: '温和知性，适合长途通勤陪伴',
    language: 'zh',
  },
  {
    id: '苏打',
    label: '苏打 · 活力青年',
    engine: 'mimo',
    tone: '朝气有节奏，适合追问互动与案例拆解',
    language: 'zh',
  },
  {
    id: '白桦',
    label: '白桦 · 沉稳男声',
    engine: 'mimo',
    tone: '低沉稳重，适合硬核科技主讲与总结',
    language: 'zh',
  },
  {
    id: 'Mia',
    label: 'Mia · Natural English Female',
    engine: 'mimo',
    tone: 'Clear, engaging podcast host',
    language: 'en',
  },
  {
    id: 'Chloe',
    label: 'Chloe · Warm English Female',
    engine: 'mimo',
    tone: 'Warm conversational co-host',
    language: 'en',
  },
  {
    id: 'Milo',
    label: 'Milo · Steady English Male',
    engine: 'mimo',
    tone: 'Steady analytical tech host',
    language: 'en',
  },
  {
    id: 'Dean',
    label: 'Dean · Crisp English Male',
    engine: 'mimo',
    tone: 'Crisp interview guest tone',
    language: 'en',
  },
];

export const GEMINI_PRESET_VOICES: PresetVoiceOption[] = [
  {
    id: 'Kore',
    label: 'Kore · 知性主播',
    engine: 'gemini',
    tone: '清晰沉稳，适合主讲与节奏把控',
    language: 'zh/en',
  },
  {
    id: 'Puck',
    label: 'Puck · 活力搭档',
    engine: 'gemini',
    tone: '轻快自然，适合提问互动与举例子',
    language: 'zh/en',
  },
  {
    id: 'Charon',
    label: 'Charon · 深度评论',
    engine: 'gemini',
    tone: '低沉有质感，适合技术剖析与总结',
    language: 'zh/en',
  },
  {
    id: 'Fenrir',
    label: 'Fenrir · 锐利嘉宾',
    engine: 'gemini',
    tone: '干练直接，适合观点交锋与追问',
    language: 'zh/en',
  },
  {
    id: 'Zephyr',
    label: 'Zephyr · 温和讲述',
    engine: 'gemini',
    tone: '柔和舒缓，适合晨间长途放松收听',
    language: 'zh/en',
  },
  {
    id: 'Aoede',
    label: 'Aoede · 明快女声',
    engine: 'gemini',
    tone: '清亮自然，适合娓娓道来与案例串讲',
    language: 'zh/en',
  },
  {
    id: 'Leda',
    label: 'Leda · 青春女声',
    engine: 'gemini',
    tone: '轻盈灵动，适合好奇追问与节奏活跃',
    language: 'zh/en',
  },
  {
    id: 'Orus',
    label: 'Orus · 稳重男声',
    engine: 'gemini',
    tone: '浑厚笃定，适合深度分析与权威解读',
    language: 'zh/en',
  },
  {
    id: 'Callirrhoe',
    label: 'Callirrhoe · 随和搭档',
    engine: 'gemini',
    tone: '轻松亲切，适合闲聊过渡与生活类比',
    language: 'zh/en',
  },
  {
    id: 'Alnilam',
    label: 'Alnilam · 笃定男声',
    engine: 'gemini',
    tone: '干脆有力，适合要点拆解与清晰收束',
    language: 'zh/en',
  },
];

export interface MimoSynthesizeParams {
  text: string;
  style?: string;
  voiceId?: string;
  mode: 'preset' | 'voiceclone' | 'voicedesign';
  speechPacing?: SpeechPacingPreset;
  referenceAudioBase64?: string;
  referenceMimeType?: string;
  referenceText?: string;
  voiceDescription?: string;
  promptDirective?: string;
  jobId?: string;
}

interface MimoChatCompletionResponse {
  choices?: Array<{
    message?: {
      audio?: {
        data?: string;
        format?: string;
      };
      content?: string;
    };
  }>;
  error?: { message?: string };
}

function buildMimoModelName(mode: MimoSynthesizeParams['mode'], configuredModel: string): string {
  if (mode === 'voicedesign') return 'mimo-v2.5-tts-voicedesign';
  if (mode === 'voiceclone') return 'mimo-v2.5-tts-voiceclone';
  return configuredModel || 'mimo-v2.5-tts';
}

export async function synthesizeWithMimo(
  params: MimoSynthesizeParams
): Promise<{ audioBytes: Buffer; mimeType: string; modelUsed: string }> {
  const apiKey = await getEffectiveMimoKey();
  if (!apiKey) {
    throw new Error(
      '未配置 MIMO_API_KEY。请在引擎设置中填写小米 MiMo API Key，或通过环境变量 MIMO_API_KEY 提供。'
    );
  }

  const config = await loadConfig();
  const pacingProfile = resolveSpeechPacingProfile(params.speechPacing ?? config.speechPacing);
  const baseUrl = sanitizeMimoBaseUrl(config.mimoBaseUrl || 'https://api.xiaomimimo.com/v1');
  const model = buildMimoModelName(params.mode, config.mimoModel);
  const rawStyle = params.style?.trim();
  const mergedStyle = rawStyle
    ? `${pacingProfile.mimoSpeedHint}，${rawStyle}`
    : pacingProfile.mimoSpeedHint;
  const styleTag =
    params.mode === 'voicedesign'
      ? rawStyle
        ? `<style>${rawStyle}</style>`
        : ''
      : `<style>${mergedStyle}</style>`;
  const spokenPrompt = `${styleTag}${params.text.trim()}`;

  if (params.mode === 'voiceclone' && !params.referenceAudioBase64?.trim()) {
    const err = new Error(
      '小米 MiMo 声音克隆模式缺少参考干声数据（referenceAudioBase64）。'
    ) as Error & {
      status?: number;
    };
    err.status = 400;
    throw err;
  }

  const messages: Array<Record<string, unknown>> = [];

  if (params.mode === 'voicedesign') {
    messages.push({
      role: 'user',
      content: `请按以下声音人设设计并合成自然、清晰、适合中文播客克隆采样的干声：${params.voiceDescription || '自然清晰的中文播客主播'}`,
    });
    messages.push({ role: 'assistant', content: spokenPrompt });
  } else {
    const directive = params.promptDirective?.trim();
    messages.push({
      role: 'user',
      content: directive
        ? `${directive} 语调参考：${pacingProfile.mimoSpeedHint}。`
        : `请用适合开车、做家务、散步时轻松收听的中文播客语调朗读以下台词：${pacingProfile.mimoSpeedHint}，不要赶节奏。`,
    });
    messages.push({ role: 'assistant', content: spokenPrompt });
  }

  const audioConfig: Record<string, unknown> = { format: 'wav' };
  if (params.mode === 'preset') {
    audioConfig.voice = params.voiceId || 'mimo_default';
  } else if (params.mode === 'voiceclone') {
    const ref = params.referenceAudioBase64!.trim();
    const audioMime =
      params.referenceMimeType?.includes('mp3') || params.referenceMimeType?.includes('mpeg')
        ? 'audio/mpeg'
        : 'audio/wav';
    audioConfig.voice = ref.startsWith('data:') ? ref : `data:${audioMime};base64,${ref}`;
  }

  const body = {
    model,
    messages,
    modalities: ['text', 'audio'],
    audio: audioConfig,
  };

  const result = await withRateLimitRetry(
    async () => {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        const err = new Error(
          `小米 MiMo TTS 返回 HTTP ${res.status}${errText ? `: ${errText.slice(0, 220)}` : ''}`
        ) as Error & { status?: number };
        err.status = res.status;
        throw err;
      }

      return (await res.json()) as MimoChatCompletionResponse;
    },
    { jobId: params.jobId, label: `小米 MiMo (${model})` }
  );

  const audioData = result.choices?.[0]?.message?.audio?.data;
  if (!audioData) {
    throw new Error(
      `小米 MiMo (${model}) 未返回音频数据${result.error?.message ? `：${result.error.message}` : ''}`
    );
  }

  const fmt = (result.choices?.[0]?.message?.audio?.format || 'wav').toLowerCase();
  const mimeType = fmt === 'mp3' ? 'audio/mpeg' : 'audio/wav';
  const audioBytes = Buffer.from(audioData, 'base64');
  const approxAudioSec = Math.max(
    1,
    Math.round((params.text.length / pacingProfile.charsPerMin) * 60)
  );

  void recordUsage({
    provider: 'mimo',
    keyTier: 'free',
    operation:
      params.mode === 'voicedesign'
        ? 'voicedesign'
        : params.mode === 'voiceclone'
          ? 'voiceclone'
          : 'tts',
    model,
    inputTokens: estimateTextTokens(params.text),
    outputTokens: Math.round(approxAudioSec * 32),
    audioDurationSec: approxAudioSec,
    status: 'ok',
    jobId: params.jobId,
  }).catch(() => undefined);

  return {
    audioBytes,
    mimeType,
    modelUsed: model,
  };
}
