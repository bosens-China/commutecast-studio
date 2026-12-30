import type { DoctorReport, EngineSettings, PublicConfig, WorkflowProfile } from '../types';

interface ReadinessCheck {
  id: string;
  label: string;
  ok: boolean;
  hint: string;
  targetView: 'keys' | 'engines';
}

export interface ReadinessSummary {
  profile: WorkflowProfile;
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

export const WORKFLOW_PROFILE_META: Record<
  WorkflowProfile,
  {
    title: string;
    tagline: string;
    asrMode: 'cloud' | 'local';
    ttsEngine: 'local' | 'gemini';
  }
> = {
  'hybrid-free': {
    title: '免费云端精选（推荐）',
    tagline: '免登录抓字幕 → 外部 AI / Gemini 免费改写 → Gemini 免费 TTS，零部署免下模型',
    asrMode: 'cloud',
    ttsEngine: 'gemini',
  },
  'cloud-full': {
    title: '双 Key 全自动',
    tagline: 'Gemini 免费→付费无缝接力 + Google 搜索查新名词，粘贴链接直出完整播客',
    asrMode: 'cloud',
    ttsEngine: 'gemini',
  },
  'local-offline': {
    title: '本机语音私享（M1 Pro / 7700 XT）',
    tagline: 'ASR 转写与 TTS 合成/克隆跑在本机，播客改写配合外部网页 AI 或 Gemini API',
    asrMode: 'local',
    ttsEngine: 'local',
  },
};

export function computeReadiness(
  config: PublicConfig | null,
  doctor: DoctorReport | null,
  settings: EngineSettings
): ReadinessSummary {
  const profile: WorkflowProfile = config?.workflowProfile ?? 'hybrid-free';
  const hasGemini = Boolean(config?.hasGeminiApiKey);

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
    asrDisabledReason = '缺少 ffmpeg（静音切分与音频封装必需），请前往「引擎与硬件」一键安装';
  } else if (settings.asrMode === 'local' && doctor && !localAsrOk) {
    asrDisabledReason = `本地 ASR 未连接（${settings.asrLocalBaseUrl}），请先启动 mlx_audio.server 或切换为云端 ASR`;
  } else if (settings.asrMode === 'cloud' && config && !hasGemini) {
    asrDisabledReason =
      '未配置 GEMINI_API_KEY，无法使用云端音视频转写（可切本地 ASR 或用 YouTube 字幕提取）';
  }

  const rewriteDisabledReason =
    config && !hasGemini
      ? '未配置 GEMINI_API_KEY：请切换到「外部 AI 整包 / 导入」零成本改写，或前往「密钥与用量」填入 Key'
      : null;

  let synthesizeDisabledReason: string | null = null;
  let synthesizeFixView: 'keys' | 'engines' = 'engines';
  if (settings.ttsEngine === 'local') {
    if (doctor && !localTtsOk) {
      synthesizeDisabledReason = `本地 TTS 未连接（${settings.ttsLocalBaseUrl}），请先启动 mlx_audio.server 或切换至 Gemini`;
    } else if (doctor && !ffmpegOk) {
      synthesizeDisabledReason = '缺少 ffmpeg，无法拼接与封装 MP3，请前往「引擎与硬件」一键安装';
    }
  } else if (settings.ttsEngine === 'gemini' && config && !hasGemini) {
    synthesizeDisabledReason =
      '未配置 GEMINI_API_KEY，请前往「密钥与用量」填写密钥或切换本地 TTS 引擎';
    synthesizeFixView = 'keys';
  }

  const checks: ReadinessCheck[] = [];
  if (profile === 'hybrid-free') {
    checks.push({
      id: 'ffmpeg',
      label: 'ffmpeg（音频拼接与 MP3 封装）',
      ok: ffmpegOk,
      hint: '前往「引擎与硬件」一键安装',
      targetView: 'engines',
    });
    checks.push({
      id: 'free-key',
      label: 'Gemini 免费层 Key（改写与免费 TTS）',
      ok: hasGemini,
      hint: '前往「密钥与用量」填写 Gemini Key',
      targetView: 'keys',
    });
  } else if (profile === 'cloud-full') {
    const hasFree = Boolean(config?.hasGeminiFreeKey || config?.hasGeminiApiKey);
    const hasPaid = Boolean(config?.hasGeminiPaidKey);
    checks.push({
      id: 'gemini-key',
      label: hasPaid
        ? 'Gemini 免费 + 付费双 Key（接力就绪）'
        : 'Gemini Key（已配免费 Key；如需无限额度与联网搜索可补付费 Key）',
      ok: hasFree || hasPaid,
      hint: '前往「密钥与用量」填入 Gemini 免费 / 付费 Key',
      targetView: 'keys',
    });
    checks.push({
      id: 'ffmpeg',
      label: 'ffmpeg（MP3 响度均衡与封装）',
      ok: ffmpegOk,
      hint: '前往「引擎与硬件」一键安装',
      targetView: 'engines',
    });
  } else {
    checks.push({
      id: 'ffmpeg',
      label: 'ffmpeg（静音切分与 MP3 封装）',
      ok: ffmpegOk,
      hint: '前往「引擎与硬件」一键安装',
      targetView: 'engines',
    });
    checks.push({
      id: 'local-asr',
      label: '本地 ASR 服务（8000）',
      ok: localAsrOk,
      hint: '在「引擎与硬件」一键启动 mlx-audio ASR',
      targetView: 'engines',
    });
    checks.push({
      id: 'local-tts',
      label: '本地 TTS 服务（8001）',
      ok: localTtsOk,
      hint: '在「引擎与硬件」一键启动 mlx-audio TTS',
      targetView: 'engines',
    });
  }

  const missingCount = checks.filter((c) => !c.ok).length;
  const hasMissingKey = checks.some((c) => !c.ok && c.targetView === 'keys');
  return {
    profile,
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
