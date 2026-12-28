import { getEffectiveMimoKey } from './config.ts';
import { synthesizeWithMimo } from './mimoTts.ts';
import type { VoiceProfile } from './types.ts';
import { sanitizeLocalServiceUrl } from './urlSecurity.ts';
import { buildLocalTtsSpeechPayload, detectLocalTtsCapabilities } from './voiceCapabilities.ts';
import { listCustomVoices, saveGeneratedVoiceClip } from './voices.ts';

const STARTER_PACK_SPECS = [
  {
    name: '陈默',
    persona: '沉稳男主播：声音浑厚清晰、节奏稳健，适合搭建框架与提炼核心结论',
    voiceDescription: '沉稳成熟的中国男性电台主播，吐字清晰、语速适中、有质感，适合开车收听',
    referenceText: '早上好，欢迎来到晨途播客。今天开车路上，我们用十分钟把最核心的技术变化讲透。',
  },
  {
    name: '小雨',
    persona: '轻快女搭档：声音灵动自然、好奇敏锐，擅长替听众追问细节与补生活类比',
    voiceDescription: '轻快自然、有亲和力的年轻女性播客搭档，语调生动活泼，适合一问一答对谈',
    referenceText: '听起来挺有意思的，但咱们平时在真实项目里落地的时候，到底哪一步最容易踩坑呢？',
  },
  {
    name: '林峰',
    persona: '干练技术嘉宾：语速明快直接、逻辑犀利，适合工程实践拆解与观点交锋',
    voiceDescription: '干练直接的技术架构师男声，表达利落有说服力，适合圆桌访谈与深度观点输出',
    referenceText: '从工程实测来看，真正的瓶颈往往不在模型参数量，而在流水线编排和显存调度。',
  },
] as const;

const DEFAULT_DESIGN_SAMPLE_TEXT =
  '早上好，欢迎收听晨途播客。今天开车路上，我们一起用最接地气的大白话把核心干货拆解清楚。';

export class VoiceDesignUnavailableError extends Error {
  readonly code = 'VOICE_DESIGN_UNAVAILABLE';
  readonly hint: string;

  constructor(message: string, hint: string) {
    super(message);
    this.name = 'VoiceDesignUnavailableError';
    this.hint = hint;
  }
}

async function synthesizeViaLocalVoiceDesign(params: {
  baseUrl: string;
  model: string;
  text: string;
  voiceDescription: string;
}): Promise<{ audioBytes: Buffer; mimeType: string }> {
  const clean = sanitizeLocalServiceUrl(params.baseUrl);
  const res = await fetch(`${clean}/v1/audio/speech`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(
      buildLocalTtsSpeechPayload({
        model: params.model,
        input: params.text,
        instruct: params.voiceDescription,
        responseFormat: 'wav',
      })
    ),
    signal: AbortSignal.timeout(600_000),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      `本地 VoiceDesign 接口返回 HTTP ${res.status}${errText ? `: ${errText.slice(0, 160)}` : ''}`
    );
  }
  const ab = await res.arrayBuffer();
  return {
    audioBytes: Buffer.from(ab),
    mimeType: res.headers.get('content-type') || 'audio/wav',
  };
}

async function resolveVoiceDesignProvider(): Promise<{
  provider: 'mimo' | 'local';
  localBaseUrl?: string;
  localModel?: string;
}> {
  const mimoKey = await getEffectiveMimoKey();
  if (mimoKey) return { provider: 'mimo' };

  const localCaps = await detectLocalTtsCapabilities();
  if (localCaps.reachable && localCaps.supportsVoiceDesign) {
    return { provider: 'local', localBaseUrl: localCaps.baseUrl, localModel: localCaps.model };
  }

  throw new VoiceDesignUnavailableError(
    '尚未配置可用的声线生成引擎，无法自动生成声线干声。',
    '请先在左侧「密钥与用量」填写小米 MIMO_API_KEY（支持 mimo-v2.5-tts-voicedesign），或启动本地 Qwen3-TTS-VoiceDesign 服务；也可以在音色库手动上传/录制 3–10 秒干声。'
  );
}

export async function designSingleVoice(params: {
  name: string;
  voiceDesignPrompt: string;
  persona?: string;
  referenceText?: string;
}): Promise<{ provider: 'mimo' | 'local'; voice: VoiceProfile }> {
  const cleanName = params.name.trim();
  const cleanPrompt = params.voiceDesignPrompt.trim();
  if (!cleanName || !cleanPrompt) {
    throw new Error('请填写声线名称与声线描述（voiceDesignPrompt）。');
  }

  const resolved = await resolveVoiceDesignProvider();
  const sampleText = params.referenceText?.trim() || DEFAULT_DESIGN_SAMPLE_TEXT;

  const audio =
    resolved.provider === 'mimo'
      ? await synthesizeWithMimo({
          text: sampleText,
          mode: 'voicedesign',
          voiceDescription: cleanPrompt,
        })
      : await synthesizeViaLocalVoiceDesign({
          baseUrl: resolved.localBaseUrl!,
          model: resolved.localModel!,
          text: sampleText,
          voiceDescription: cleanPrompt,
        });

  const voice = await saveGeneratedVoiceClip({
    audioBytes: audio.audioBytes,
    mimeType: audio.mimeType,
    name: cleanName.slice(0, 40),
    referenceText: sampleText.slice(0, 400),
    persona: (params.persona?.trim() || cleanPrompt).slice(0, 200),
  });

  return { provider: resolved.provider, voice };
}

export async function generateStarterVoicePack(options?: {
  overwrite?: boolean;
}): Promise<{ provider: 'mimo' | 'local'; created: VoiceProfile[]; voices: VoiceProfile[] }> {
  const resolved = await resolveVoiceDesignProvider();
  const existing = await listCustomVoices();
  const existingNames = new Set(existing.map((v) => v.name));
  const created: VoiceProfile[] = [];

  for (const spec of STARTER_PACK_SPECS) {
    if (!options?.overwrite && existingNames.has(spec.name)) {
      continue;
    }

    const audio =
      resolved.provider === 'mimo'
        ? await synthesizeWithMimo({
            text: spec.referenceText,
            mode: 'voicedesign',
            voiceDescription: spec.voiceDescription,
          })
        : await synthesizeViaLocalVoiceDesign({
            baseUrl: resolved.localBaseUrl!,
            model: resolved.localModel!,
            text: spec.referenceText,
            voiceDescription: spec.voiceDescription,
          });

    const profile = await saveGeneratedVoiceClip({
      audioBytes: audio.audioBytes,
      mimeType: audio.mimeType,
      name: spec.name,
      referenceText: spec.referenceText,
      persona: spec.persona,
    });
    created.push(profile);
  }

  return {
    provider: resolved.provider,
    created,
    voices: await listCustomVoices(),
  };
}
