import type { DoctorReport, EngineSettings, PublicConfig, WorkflowProfile } from '../types';
import { formatActiveTextLlmLabel, isTextLlmConfigured } from './textLlm';
import { getRequiredCredentials, type RequiredCredentials } from './ttsCapabilities';

type AutomationLevel = 'full-auto' | 'semi-auto' | 'blocked';
export type WorkflowPresetId = Exclude<WorkflowProfile, 'custom'>;

interface ReadinessCheck {
  id: string;
  label: string;
  ok: boolean;
  optional?: boolean;
  hint: string;
  targetView: 'keys' | 'engines';
}

export interface ReadinessSummary {
  profile: WorkflowProfile;
  isCustomMix: boolean;
  automationLevel: AutomationLevel;
  requiredCredentials: RequiredCredentials;
  checks: ReadinessCheck[];
  missingCount: number;
  allReady: boolean;
  hasMissingKey: boolean;
  cloudTtsReady: boolean;
  localTtsReady: boolean;
  asrDisabledReason: string | null;
  rewriteDisabledReason: string | null;
  synthesizeDisabledReason: string | null;
  synthesizeFixView: 'keys' | 'engines';
}

export const WORKFLOW_PRESET_ORDER: WorkflowPresetId[] = [
  'hybrid-local',
  'local-only',
  'cloud-full',
];

export const WORKFLOW_PROFILE_META: Record<
  WorkflowProfile,
  {
    title: string;
    shortTitle: string;
    tagline: string;
    asrMode: 'cloud' | 'local';
    ttsEngine: 'local' | 'gemini';
  }
> = {
  'hybrid-local': {
    title: '混合模式（推荐）',
    shortTitle: '混合推荐',
    tagline: '本地免 Key 听写与 Qwen3 配音/克隆 + 线上模型一键改写（Gemini / 千问 / ChatGPT 订阅）',
    asrMode: 'local',
    ttsEngine: 'local',
  },
  'local-only': {
    title: '纯本地 · 半自动',
    shortTitle: '纯本地',
    tagline: '零 API 费用：本地听写与配音，改写时一键复制去外部网页 AI 再贴回标准格式',
    asrMode: 'local',
    ttsEngine: 'local',
  },
  'cloud-full': {
    title: '全云端模式',
    shortTitle: '全云端',
    tagline:
      '免下本地模型：支持单家省心闭环，也可跨厂商自由混搭（如 ChatGPT 订阅写稿 + Gemini 配音）',
    asrMode: 'cloud',
    ttsEngine: 'gemini',
  },
  custom: {
    title: '自定义混搭',
    shortTitle: '自定义',
    tagline: '按听写、改写、配音三个环节自由组合本地引擎与不同云端厂商',
    asrMode: 'local',
    ttsEngine: 'local',
  },
};

function deriveWorkflowProfile(
  config: PublicConfig | null,
  settings: Pick<EngineSettings, 'asrMode' | 'ttsEngine'>
): WorkflowProfile {
  if (settings.asrMode === 'cloud' && settings.ttsEngine === 'gemini') {
    return 'cloud-full';
  }
  if (settings.asrMode === 'local' && settings.ttsEngine === 'local') {
    if (config?.workflowProfile === 'local-only' && !isTextLlmConfigured(config)) {
      return 'local-only';
    }
    return 'hybrid-local';
  }
  return 'custom';
}

export function computeReadiness(
  config: PublicConfig | null,
  doctor: DoctorReport | null,
  settings: EngineSettings
): ReadinessSummary {
  const profile = deriveWorkflowProfile(config, settings);
  const isCustomMix = profile === 'custom';
  const hasGemini = Boolean(config?.hasGeminiApiKey);
  const hasTextLlm = isTextLlmConfigured(config);
  const textLlmProvider = config?.textLlmProvider ?? 'gemini';
  const requiredCredentials = getRequiredCredentials({
    asrMode: settings.asrMode,
    textLlmProvider,
    ttsEngine: settings.ttsEngine,
  });

  const findDoctor = (id: DoctorReport['checks'][number]['id']) =>
    doctor?.checks.find((c) => c.id === id);

  const ffmpegCheck = findDoctor('ffmpeg');
  const localAsrCheck = findDoctor('local-asr');
  const localTtsCheck = findDoctor('local-tts');

  const ffmpegOk = ffmpegCheck ? ffmpegCheck.status === 'ok' : true;
  const localAsrOk = localAsrCheck ? localAsrCheck.status === 'ok' : false;
  const localTtsOk = localTtsCheck ? localTtsCheck.status === 'ok' : false;

  let asrDisabledReason: string | null = null;
  if (doctor && !ffmpegOk) {
    asrDisabledReason = '缺少 ffmpeg（静音切分与音频封装必需），请前往「引擎与路线」一键安装';
  } else if (settings.asrMode === 'local' && doctor && !localAsrOk) {
    asrDisabledReason = '本地语音听写服务未启动，请先在「引擎与路线」一键启动，或切换至云端听写';
  } else if (settings.asrMode === 'cloud' && config && !hasGemini) {
    asrDisabledReason =
      '尚未配置 Gemini API Key，无法使用云端音视频听写（可切换本地听写或使用 YouTube 字幕提取）';
  }

  const rewriteDisabledReason =
    config && !hasTextLlm
      ? textLlmProvider === 'qwen'
        ? '未配置千问（百炼）API Key：请前往「凭证与用量」填入 Key，或改用外部网页 AI 复制粘贴半自动改写'
        : textLlmProvider === 'chatgpt-plan'
          ? '尚未连接 ChatGPT 订阅：请前往「凭证与用量」点击 Continue with ChatGPT 授权，或改用外部网页 AI 半自动改写'
          : textLlmProvider === 'openai-compat'
            ? '未配置自定义 OpenAI 兼容模型（Base URL / Model / API Key）：请前往「凭证与用量」补全，或改用外部网页 AI 半自动改写'
            : '未配置 Gemini API Key：可先使用「外部 AI 整包 / 导入」半自动改写，或前往「凭证与用量」补配任一文本模型'
      : null;

  let synthesizeDisabledReason: string | null = null;
  let synthesizeFixView: 'keys' | 'engines' = 'engines';
  if (settings.ttsEngine === 'local') {
    if (doctor && !localTtsOk) {
      synthesizeDisabledReason =
        '本地语音合成服务未启动，请前往「引擎与路线」一键启动或切换至云端 TTS';
    } else if (doctor && !ffmpegOk) {
      synthesizeDisabledReason = '缺少 ffmpeg，无法拼接与封装 MP3，请前往「引擎与路线」一键安装';
    }
  } else if (settings.ttsEngine === 'gemini' && config && !hasGemini) {
    synthesizeDisabledReason =
      '尚未配置 Gemini API Key，请前往「凭证与用量」填写密钥或切换至本地 TTS 引擎';
    synthesizeFixView = 'keys';
  }

  const checks: ReadinessCheck[] = [
    {
      id: 'ffmpeg',
      label: 'ffmpeg（音频切分、响度均衡与 MP3 封装）',
      ok: ffmpegOk,
      hint: '前往「引擎与路线」一键安装',
      targetView: 'engines',
    },
  ];

  if (settings.asrMode === 'local') {
    checks.push({
      id: 'local-asr',
      label: '听写 ASR · 本地 Qwen3-ASR',
      ok: localAsrOk,
      hint: '在「引擎与路线」一键启动本地听写服务',
      targetView: 'engines',
    });
  } else {
    checks.push({
      id: 'cloud-asr',
      label: '听写 ASR · 云端 Gemini',
      ok: hasGemini,
      hint: '前往「凭证与用量」填写 Gemini API Key',
      targetView: 'keys',
    });
  }

  const activeLlmName = formatActiveTextLlmLabel(config);
  const isSemiAutoRoute = profile === 'local-only' && !hasTextLlm;
  checks.push({
    id: 'text-llm',
    label: hasTextLlm
      ? `改写 LLM · ${activeLlmName}`
      : isSemiAutoRoute
        ? '改写 LLM · 外部网页 AI（半自动复制粘贴）'
        : `改写 LLM · ${activeLlmName}（未配置，可先走半自动粘贴）`,
    ok: hasTextLlm || isSemiAutoRoute,
    optional: !hasTextLlm,
    hint: '前往「凭证与用量」配置任意线上模型即可升级一键全自动',
    targetView: 'keys',
  });

  if (settings.ttsEngine === 'local') {
    checks.push({
      id: 'local-tts',
      label: '语音 TTS · 本地 Qwen3-TTS（支持克隆）',
      ok: localTtsOk,
      hint: '在「引擎与路线」一键启动本地语音服务',
      targetView: 'engines',
    });
  } else {
    checks.push({
      id: 'cloud-tts',
      label: '语音 TTS · 云端 Gemini TTS',
      ok: hasGemini,
      hint: '前往「凭证与用量」填写 Gemini API Key',
      targetView: 'keys',
    });
  }

  const ttsOk = settings.ttsEngine === 'local' ? localTtsOk : hasGemini;
  const asrOk = settings.asrMode === 'local' ? localAsrOk : hasGemini;
  let automationLevel: AutomationLevel = 'full-auto';
  if (!ffmpegOk || !ttsOk || (!asrOk && settings.asrMode === 'cloud')) {
    automationLevel = 'blocked';
  } else if (!hasTextLlm) {
    automationLevel = 'semi-auto';
  }

  const missingCount = checks.filter((c) => !c.ok).length;
  const hasMissingKey = checks.some((c) => !c.ok && c.targetView === 'keys');
  return {
    profile,
    isCustomMix,
    automationLevel,
    requiredCredentials,
    checks,
    missingCount,
    allReady: missingCount === 0,
    hasMissingKey,
    cloudTtsReady: Boolean(hasGemini && ffmpegOk),
    localTtsReady: Boolean(localTtsOk && ffmpegOk),
    asrDisabledReason,
    rewriteDisabledReason,
    synthesizeDisabledReason,
    synthesizeFixView,
  };
}
