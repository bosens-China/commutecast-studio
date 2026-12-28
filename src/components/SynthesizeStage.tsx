import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  AudioWaveform,
  CheckCircle2,
  Loader2,
  Users,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import type {
  EngineSettings,
  JobProgressPayload,
  LocalTtsCapabilities,
  PodcastEpisode,
  PresetVoiceOption,
  ScriptSegment,
  SpeakerVoiceConfig,
  TtsEngine,
  VideoMeta,
  VoiceProfile,
} from '../types';
import { sharedWsClient } from '../utils/wsClient';
import { ActionTooltip } from './ui/action-tooltip';
import { CommutePlayer } from './CommutePlayer';
import { ProposedVoicesAlert } from './synthesize/ProposedVoicesAlert';
import { requestDesignCustomVoice, requestEpisodeSynthesis } from './synthesize/synthesizeApi';
import { VoiceBindingCard } from './synthesize/VoiceBindingCard';
import {
  buildBindingOptions,
  FALLBACK_GEMINI_PRESETS,
  FALLBACK_MIMO_PRESETS,
  resolveBindingForSpeaker,
} from './synthesize/voiceBindingUtils';

interface SynthesizeStageProps {
  podcastTitle: string;
  videoMeta: VideoMeta | null;
  outline: string[];
  segments: ScriptSegment[];
  speakerVoices: SpeakerVoiceConfig[];
  engineSettings: EngineSettings;
  voiceProfiles: VoiceProfile[];
  mimoPresets: PresetVoiceOption[];
  geminiPresets: PresetVoiceOption[];
  localCapabilities: LocalTtsCapabilities | null;
  latestEpisode: PodcastEpisode | null;
  synthesizeDisabledReason: string | null;
  synthesizeFixView: 'keys' | 'engines';
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onUpdateSpeakerVoice: (speaker: string, patch: Partial<SpeakerVoiceConfig>) => void;
  onEpisodeCreated: (episode: PodcastEpisode) => void;
  onBackToRewrite: () => void;
  onOpenVoiceLibrary: () => void;
  onOpenEngineSettings: () => void;
  onOpenKeysView: () => void;
  onRefreshVoices: () => Promise<void>;
}

export function SynthesizeStage({
  podcastTitle,
  videoMeta,
  outline,
  segments,
  speakerVoices,
  engineSettings,
  voiceProfiles,
  mimoPresets,
  geminiPresets,
  localCapabilities,
  latestEpisode,
  synthesizeDisabledReason,
  synthesizeFixView,
  onUpdateSettings,
  onUpdateSpeakerVoice,
  onEpisodeCreated,
  onBackToRewrite,
  onOpenVoiceLibrary,
  onOpenEngineSettings,
  onOpenKeysView,
  onRefreshVoices,
}: SynthesizeStageProps) {
  const [synthesizing, setSynthesizing] = useState(false);
  const [progress, setProgress] = useState<JobProgressPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successNote, setSuccessNote] = useState<string | null>(null);
  const [allowSingleFallback, setAllowSingleFallback] = useState(false);
  const [designingSpeaker, setDesigningSpeaker] = useState<string | null>(null);

  const validSegments = useMemo(() => segments.filter((s) => s.text.trim().length > 0), [segments]);
  const totalChars = useMemo(
    () => validSegments.reduce((sum, s) => sum + s.text.length, 0),
    [validSegments]
  );

  useEffect(() => {
    return sharedWsClient.subscribe((msg) => {
      if (msg.type === 'job:progress') {
        const p = msg.payload as unknown as JobProgressPayload;
        if (p.stage === 'synthesizing' || p.stage === 'retrying') {
          setProgress(p);
        }
      }
    });
  }, []);

  const effectiveMimoPresets = mimoPresets.length > 0 ? mimoPresets : FALLBACK_MIMO_PRESETS;
  const effectiveGeminiPresets = geminiPresets.length > 0 ? geminiPresets : FALLBACK_GEMINI_PRESETS;
  const localPresets = useMemo(() => localCapabilities?.presetVoices ?? [], [localCapabilities]);

  const bindingOptions = useMemo(
    () =>
      buildBindingOptions({
        ttsEngine: engineSettings.ttsEngine,
        voiceProfiles,
        effectiveMimoPresets,
        effectiveGeminiPresets,
        localPresets,
      }),
    [
      engineSettings.ttsEngine,
      voiceProfiles,
      effectiveMimoPresets,
      effectiveGeminiPresets,
      localPresets,
    ]
  );

  const getBinding = (cfg: SpeakerVoiceConfig, idx: number) =>
    resolveBindingForSpeaker({
      cfg,
      idx,
      ttsEngine: engineSettings.ttsEngine,
      bindingOptions,
      effectiveMimoPresets,
      voiceProfiles,
      localPresets,
    });

  const unresolvedCustomSpeakers = useMemo(
    () =>
      speakerVoices.filter(
        (cfg) =>
          cfg.proposedVoiceId?.startsWith('custom:') &&
          !(cfg.bindingSource === 'voice-library' && cfg.voiceProfileId)
      ),
    [speakerVoices]
  );

  const handleDesignCustomVoice = async (cfg: SpeakerVoiceConfig) => {
    setDesigningSpeaker(cfg.speaker);
    setError(null);
    setSuccessNote(null);
    try {
      const voice = await requestDesignCustomVoice(cfg);
      await onRefreshVoices();
      onUpdateSpeakerVoice(cfg.speaker, {
        bindingSource: 'voice-library',
        voiceProfileId: voice.id,
        proposedVoiceId: undefined,
      });
      setSuccessNote(`已按 AI 描述生成「${voice.name}」并入库自动绑定。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '请求失败，请重试。');
    } finally {
      setDesigningSpeaker(null);
    }
  };

  const needsSingleDefaultConfirmation =
    engineSettings.ttsEngine === 'local' &&
    speakerVoices.length > 1 &&
    voiceProfiles.length === 0 &&
    localPresets.length <= 1;

  const handleEngineSwitch = (next: TtsEngine) => {
    setAllowSingleFallback(false);
    onUpdateSettings({
      ttsEngine: next,
      ttsMode: next === 'local' ? 'local' : 'cloud',
    });
    void fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttsEngine: next }),
    }).catch(() => {});
  };

  const handleSynthesize = async (forceSingleDefault = false) => {
    setError(null);
    setSuccessNote(null);

    if (validSegments.length === 0) {
      setError('当前播客脚本为空，请先在第二步完成改写或粘贴稿件。');
      return;
    }

    const speakerBindings = speakerVoices.map((cfg, idx) => {
      const binding = getBinding(cfg, idx);
      return {
        speaker: cfg.speaker,
        source: binding.source,
        voiceId: binding.voiceId,
        style: cfg.style,
      };
    });

    setSynthesizing(true);
    setProgress({
      stage: 'synthesizing',
      progressPct: 5,
      message: '正在提交多角色合成任务至后端...',
    });
    try {
      const episode = await requestEpisodeSynthesis({
        title: podcastTitle,
        videoMeta,
        outline,
        segments: validSegments,
        speakerBindings,
        ttsEngine: engineSettings.ttsEngine,
        allowSingleDefaultFallback: forceSingleDefault || allowSingleFallback,
      });
      onEpisodeCreated(episode);
      setSuccessNote(
        '已完成自然停顿拼接与播客音量均衡，成品 MP3 已内嵌封面与标签并保存至输出目录。'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '音频合成请求失败，请重试。');
    } finally {
      setSynthesizing(false);
    }
  };

  if (validSegments.length === 0) {
    return (
      <Card className="py-10 text-center">
        <CardContent className="space-y-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold">尚未准备好可合成的播客脚本</h2>
            <p className="text-sm text-muted-foreground max-w-md mx-auto">
              请先在第二步通过「站内 AI 一键优化」或「外部 AI 导入」生成至少一段台词。
            </p>
          </div>
          <Button type="button" onClick={onBackToRewrite}>
            返回第二步编写脚本
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold tracking-tight">音频合成与试听</h2>
          <p className="text-sm text-muted-foreground">
            为角色选好声音，一键生成脱屏好听的中文播客 MP3。
          </p>
        </div>

        <div className="flex flex-col items-end gap-1">
          <ActionTooltip tip={synthesizeDisabledReason}>
            <Button
              type="button"
              disabled={synthesizing || Boolean(synthesizeDisabledReason)}
              onClick={() => void handleSynthesize(false)}
            >
              {synthesizing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  合成中 ({Math.round(progress?.progressPct ?? 0)}%)
                </>
              ) : (
                <>
                  <AudioWaveform className="h-4 w-4" aria-hidden="true" />
                  合成并保存至音频库
                </>
              )}
            </Button>
          </ActionTooltip>
          {synthesizeDisabledReason && (
            <button
              type="button"
              onClick={synthesizeFixView === 'keys' ? onOpenKeysView : onOpenEngineSettings}
              className="text-xs text-amber-700 dark:text-amber-400 underline underline-offset-2"
            >
              {synthesizeFixView === 'keys' ? '密钥未配置，去填写 →' : '引擎未就绪，去配置 →'}
            </button>
          )}
        </div>
      </div>

      {synthesizing && progress && (
        <Card>
          <CardContent className="pt-4 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium">{progress.message}</span>
              <span className="tabular-nums text-muted-foreground">
                {Math.round(progress.progressPct)}%
              </span>
            </div>
            <Progress value={progress.progressPct} />
          </CardContent>
        </Card>
      )}

      <ProposedVoicesAlert
        unresolvedCustomSpeakers={unresolvedCustomSpeakers}
        designingSpeaker={designingSpeaker}
        onDesignCustomVoice={(cfg) => void handleDesignCustomVoice(cfg)}
        onOpenVoiceLibrary={onOpenVoiceLibrary}
        onClearProposal={(speaker) => onUpdateSpeakerVoice(speaker, { proposedVoiceId: undefined })}
      />

      {needsSingleDefaultConfirmation && (
        <Alert>
          <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <span>
              当前本地 TTS 仅检测到 1 个默认音色，但本脚本包含{' '}
              <strong>{speakerVoices.length}</strong>{' '}
              位角色。建议前往音色库补齐声线或一键生成声线包，也可选择继续用单默认音色合成。
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <Button type="button" variant="outline" size="xs" onClick={onOpenVoiceLibrary}>
                <Users className="h-3 w-3" aria-hidden="true" />
                去音色库补齐 / 一键生成声线包
              </Button>
              <Button
                type="button"
                size="xs"
                disabled={synthesizing || Boolean(synthesizeDisabledReason)}
                onClick={() => {
                  setAllowSingleFallback(true);
                  void handleSynthesize(true);
                }}
              >
                继续用单默认音色合成
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}
      {successNote && (
        <Alert>
          <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          <AlertDescription className="text-xs">{successNote}</AlertDescription>
        </Alert>
      )}

      {latestEpisode && <CommutePlayer episode={latestEpisode} />}

      <VoiceBindingCard
        ttsEngine={engineSettings.ttsEngine}
        speakerVoices={speakerVoices}
        validSegments={validSegments}
        totalChars={totalChars}
        bindingOptions={bindingOptions}
        getBindingForSpeaker={getBinding}
        onSwitchEngine={handleEngineSwitch}
        onUpdateSpeakerVoice={onUpdateSpeakerVoice}
        onOpenVoiceLibrary={onOpenVoiceLibrary}
      />
    </div>
  );
}
