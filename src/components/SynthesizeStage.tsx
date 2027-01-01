import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, AudioWaveform, CheckCircle2, Loader2 } from 'lucide-react';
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
  PronunciationHint,
  ScriptSegment,
  SpeakerVoiceConfig,
  TtsEngine,
  VideoMeta,
  VoiceCastingValidationResult,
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
  isLocalModelCloningUnsupported,
  resolveAllSpeakerBindings,
  resolveBindingForSpeaker,
} from './synthesize/voiceBindingUtils';
import { VoiceCastingGuardBanner } from './voices/VoiceCastingGuardBanner';
import {
  evaluateVoiceCastingPreflight,
  getCastingBlockState,
  VoiceCastingBlockedClientError,
} from './voices/voiceCastingPreflight';

interface SynthesizeStageProps {
  podcastTitle: string;
  videoMeta: VideoMeta | null;
  outline: string[];
  segments: ScriptSegment[];
  pronunciationHints?: PronunciationHint[];
  speakerVoices: SpeakerVoiceConfig[];
  engineSettings: EngineSettings;
  voiceProfiles: VoiceProfile[];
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

export function SynthesizeStage(props: SynthesizeStageProps) {
  const { segments, speakerVoices, engineSettings, voiceProfiles, latestEpisode } = props;
  const [synthesizing, setSynthesizing] = useState(false);
  const [progress, setProgress] = useState<JobProgressPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successNote, setSuccessNote] = useState<string | null>(null);
  const [allowDuplicateVoices, setAllowDuplicateVoices] = useState(false);
  const [serverCastingCheck, setServerCastingCheck] = useState<VoiceCastingValidationResult | null>(
    null
  );
  const [designingSpeaker, setDesigningSpeaker] = useState<string | null>(null);

  const validSegments = useMemo(() => segments.filter((s) => s.text.trim().length > 0), [segments]);
  const totalChars = useMemo(
    () => validSegments.reduce((sum, s) => sum + s.text.length, 0),
    [validSegments]
  );

  useEffect(
    () =>
      sharedWsClient.subscribe((msg) => {
        if (msg.type !== 'job:progress') return;
        const p = msg.payload as unknown as JobProgressPayload;
        if (p.stage === 'synthesizing' || p.stage === 'retrying') setProgress(p);
      }),
    []
  );

  const localPresets = useMemo(
    () => props.localCapabilities?.presetVoices ?? [],
    [props.localCapabilities]
  );
  const activeLocalModel = props.localCapabilities?.model || engineSettings.ttsLocalModel;
  const effectiveLocalVoiceProfiles = useMemo(
    () => (isLocalModelCloningUnsupported(activeLocalModel) ? [] : voiceProfiles),
    [activeLocalModel, voiceProfiles]
  );

  const bindingOptions = useMemo(
    () =>
      buildBindingOptions({
        ttsEngine: engineSettings.ttsEngine,
        voiceProfiles,
        geminiPresets: props.geminiPresets,
        localPresets,
        localModel: activeLocalModel,
      }),
    [engineSettings.ttsEngine, voiceProfiles, props.geminiPresets, localPresets, activeLocalModel]
  );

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
      await props.onRefreshVoices();
      handleUpdateSpeakerVoice(cfg.speaker, {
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

  const activeHostVoiceId =
    engineSettings.defaultHostVoiceByEngine?.[engineSettings.ttsEngine] ??
    engineSettings.defaultHostVoiceId;

  const resolvedSpeakerBindings = useMemo(
    () =>
      resolveAllSpeakerBindings({
        speakerVoices,
        ttsEngine: engineSettings.ttsEngine,
        bindingOptions,
        voiceProfiles,
        localPresets,
        localModel: activeLocalModel,
        defaultHostVoiceId: activeHostVoiceId,
      }),
    [
      speakerVoices,
      engineSettings.ttsEngine,
      activeHostVoiceId,
      bindingOptions,
      voiceProfiles,
      localPresets,
      activeLocalModel,
    ]
  );

  const preflightCasting = useMemo(
    () =>
      evaluateVoiceCastingPreflight({
        speakers: speakerVoices.map((s) => s.speaker),
        bindings: resolvedSpeakerBindings,
        ttsEngine: engineSettings.ttsEngine,
        voiceProfiles: effectiveLocalVoiceProfiles,
        localPresetCount: localPresets.length,
        unresolvedCustomSpeakers: unresolvedCustomSpeakers.map((s) => s.speaker),
      }),
    [
      speakerVoices,
      resolvedSpeakerBindings,
      engineSettings.ttsEngine,
      effectiveLocalVoiceProfiles,
      localPresets.length,
      unresolvedCustomSpeakers,
    ]
  );

  const {
    effective: effectiveCasting,
    hasUnresolvedCustom,
    blocked: castingBlocked,
  } = getCastingBlockState(preflightCasting, serverCastingCheck, allowDuplicateVoices);
  const synthesizeBlockTip =
    props.synthesizeDisabledReason ||
    (castingBlocked
      ? hasUnresolvedCustom
        ? '存在未解析的自定义音色，请先生成或更换可用音色'
        : '多角色绑定了相同音色，请先分配不同音色或在下方勾选确认'
      : null);

  const resetCastingState = () => {
    setServerCastingCheck(null);
    setAllowDuplicateVoices(false);
  };
  const handleUpdateSpeakerVoice: SynthesizeStageProps['onUpdateSpeakerVoice'] = (spk, patch) => {
    resetCastingState();
    props.onUpdateSpeakerVoice(spk, patch);
  };
  const handleEngineSwitch = (next: TtsEngine) => {
    resetCastingState();
    props.onUpdateSettings({ ttsEngine: next, ttsMode: next === 'local' ? 'local' : 'cloud' });
    void fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttsEngine: next }),
    }).catch(() => {});
  };

  const handleSynthesize = async () => {
    setError(null);
    setSuccessNote(null);
    setServerCastingCheck(null);
    if (validSegments.length === 0)
      return setError('当前播客脚本为空，请先在第二步完成改写或粘贴稿件。');
    setSynthesizing(true);
    setProgress({
      stage: 'synthesizing',
      progressPct: 5,
      message: '正在提交多角色合成任务至后端...',
    });
    try {
      const episode = await requestEpisodeSynthesis({
        title: props.podcastTitle,
        videoMeta: props.videoMeta,
        outline: props.outline,
        segments: validSegments,
        speakerBindings: resolvedSpeakerBindings,
        ttsEngine: engineSettings.ttsEngine,
        pronunciationHints: props.pronunciationHints,
        allowDuplicateVoices,
      });
      props.onEpisodeCreated(episode);
      resetCastingState();
      setSuccessNote('已完成自然停顿拼接与播客音量均衡，成品 MP3 已内嵌封面与标签并保存。');
    } catch (err) {
      if (err instanceof VoiceCastingBlockedClientError && err.castingCheck)
        setServerCastingCheck(err.castingCheck);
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
          <Button type="button" onClick={props.onBackToRewrite}>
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
          <ActionTooltip tip={synthesizeBlockTip} align="right">
            <Button
              type="button"
              disabled={synthesizing || Boolean(props.synthesizeDisabledReason) || castingBlocked}
              onClick={() => void handleSynthesize()}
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
          {props.synthesizeDisabledReason && (
            <button
              type="button"
              onClick={
                props.synthesizeFixView === 'keys'
                  ? props.onOpenKeysView
                  : props.onOpenEngineSettings
              }
              className="text-xs text-amber-700 dark:text-amber-400 underline underline-offset-2"
            >
              {props.synthesizeFixView === 'keys' ? '密钥未配置，去填写 →' : '引擎未就绪，去配置 →'}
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
        onOpenVoiceLibrary={props.onOpenVoiceLibrary}
        onClearProposal={(speaker) =>
          handleUpdateSpeakerVoice(speaker, { proposedVoiceId: undefined })
        }
      />

      {!effectiveCasting.ok && (
        <VoiceCastingGuardBanner
          validation={effectiveCasting}
          allowDuplicateVoices={allowDuplicateVoices}
          onToggleAllowDuplicateVoices={setAllowDuplicateVoices}
          onOpenVoiceLibrary={props.onOpenVoiceLibrary}
          onRefreshVoices={async () => {
            resetCastingState();
            await props.onRefreshVoices?.();
          }}
          checkboxId="synthesize-allow-duplicate-voices"
        />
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
        getBindingForSpeaker={(cfg, idx) =>
          resolveBindingForSpeaker({
            cfg,
            idx,
            ttsEngine: engineSettings.ttsEngine,
            bindingOptions,
            voiceProfiles,
            localPresets,
            localModel: activeLocalModel,
            defaultHostVoiceId: activeHostVoiceId,
          })
        }
        onSwitchEngine={handleEngineSwitch}
        onUpdateSpeakerVoice={handleUpdateSpeakerVoice}
        onOpenVoiceLibrary={props.onOpenVoiceLibrary}
      />
    </div>
  );
}
