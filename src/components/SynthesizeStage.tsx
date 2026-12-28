import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  AudioWaveform,
  CheckCircle2,
  Loader2,
  Sparkles,
  Users,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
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
import { DEFAULT_VOICE_SPEAKER, estimateReadingMinutes } from '../utils/podcastPipeline';
import { sharedWsClient } from '../utils/wsClient';
import { ActionTooltip } from './ui/action-tooltip';
import { CommutePlayer } from './CommutePlayer';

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

type BindingOption = {
  value: string;
  source: 'voice-library' | 'mimo-preset' | 'gemini-preset' | 'local-preset' | 'local-default';
  voiceId: string;
  label: string;
};

const FALLBACK_MIMO_PRESETS: PresetVoiceOption[] = [
  { id: 'mimo_default', label: 'mimo_default · 默认', engine: 'mimo', tone: '自然平衡' },
  { id: '冰糖', label: '冰糖', engine: 'mimo', tone: '清亮活泼' },
  { id: '茉莉', label: '茉莉', engine: 'mimo', tone: '温柔知性' },
  { id: '苏打', label: '苏打', engine: 'mimo', tone: '轻快少年' },
  { id: '白桦', label: '白桦', engine: 'mimo', tone: '沉稳男声' },
  { id: 'Mia', label: 'Mia', engine: 'mimo', tone: '英文自然女声' },
  { id: 'Chloe', label: 'Chloe', engine: 'mimo', tone: '英文活力女声' },
  { id: 'Milo', label: 'Milo', engine: 'mimo', tone: '英文沉稳男声' },
  { id: 'Dean', label: 'Dean', engine: 'mimo', tone: '英文低沉男声' },
];

const FALLBACK_GEMINI_PRESETS: PresetVoiceOption[] = [
  { id: 'Kore', label: 'Kore · 知性主播', engine: 'gemini', tone: '清晰沉稳' },
  { id: 'Puck', label: 'Puck · 活力搭档', engine: 'gemini', tone: '轻快自然' },
  { id: 'Charon', label: 'Charon · 深度评论', engine: 'gemini', tone: '低沉有质感' },
  { id: 'Fenrir', label: 'Fenrir · 锐利嘉宾', engine: 'gemini', tone: '干练直接' },
  { id: 'Zephyr', label: 'Zephyr · 温和讲述', engine: 'gemini', tone: '柔和舒缓' },
];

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
  const localPresets = useMemo(
    () => localCapabilities?.presetVoices ?? [],
    [localCapabilities]
  );

  const bindingOptions = useMemo<BindingOption[]>(() => {
    const opts: BindingOption[] =
      engineSettings.ttsEngine === 'gemini'
        ? []
        : voiceProfiles.map((vp) => ({
            value: `voice-library:${vp.id}`,
            source: 'voice-library',
            voiceId: vp.id,
            label: `音色库 · ${vp.name}`,
          }));

    if (engineSettings.ttsEngine === 'mimo') {
      for (const p of effectiveMimoPresets) {
        opts.push({
          value: `mimo-preset:${p.id}`,
          source: 'mimo-preset',
          voiceId: p.id,
          label: `MiMo · ${p.label}`,
        });
      }
    } else if (engineSettings.ttsEngine === 'gemini') {
      for (const p of effectiveGeminiPresets) {
        opts.push({
          value: `gemini-preset:${p.id}`,
          source: 'gemini-preset',
          voiceId: p.id,
          label: `Gemini · ${p.label}`,
        });
      }
    } else {
      for (const p of localPresets) {
        opts.push({
          value: `local-preset:${p.id}`,
          source: 'local-preset',
          voiceId: p.id,
          label: `本地预置 · ${p.label}`,
        });
      }
      opts.push({
        value: 'local-default:default',
        source: 'local-default',
        voiceId: 'default',
        label: '本地默认单音色',
      });
    }
    return opts;
  }, [engineSettings.ttsEngine, voiceProfiles, effectiveMimoPresets, effectiveGeminiPresets, localPresets]);

  const resolveBindingForSpeaker = (cfg: SpeakerVoiceConfig, idx: number): BindingOption => {
    if (
      engineSettings.ttsEngine !== 'gemini' &&
      cfg.bindingSource === 'voice-library' &&
      cfg.voiceProfileId
    ) {
      const found = bindingOptions.find((o) => o.value === `voice-library:${cfg.voiceProfileId}`);
      if (found) return found;
    }
    if (engineSettings.ttsEngine === 'mimo') {
      const target = cfg.mimoVoice || effectiveMimoPresets[idx % effectiveMimoPresets.length]?.id || 'mimo_default';
      return (
        bindingOptions.find((o) => o.value === `mimo-preset:${target}`) ??
        bindingOptions.find((o) => o.source === 'mimo-preset') ??
        bindingOptions[0]
      );
    }
    if (engineSettings.ttsEngine === 'gemini') {
      return (
        bindingOptions.find((o) => o.value === `gemini-preset:${cfg.cloudVoice}`) ??
        bindingOptions.find((o) => o.source === 'gemini-preset') ??
        bindingOptions[0]
      );
    }
    if (cfg.bindingSource === 'local-preset' && cfg.localVoice) {
      const foundLocal = bindingOptions.find((o) => o.value === `local-preset:${cfg.localVoice}`);
      if (foundLocal) return foundLocal;
    }
    if (cfg.bindingSource === 'local-default') {
      const foundDef = bindingOptions.find((o) => o.source === 'local-default');
      if (foundDef) return foundDef;
    }
    if (voiceProfiles.length > 0) {
      const vp = voiceProfiles[idx % voiceProfiles.length];
      const match = bindingOptions.find((o) => o.value === `voice-library:${vp.id}`);
      if (match) return match;
    }
    if (localPresets.length > 0) {
      const lp = localPresets[idx % localPresets.length];
      const match = bindingOptions.find((o) => o.value === `local-preset:${lp.id}`);
      if (match) return match;
    }
    return bindingOptions.find((o) => o.source === 'local-default') ?? bindingOptions[0];
  };

  const unresolvedCustomSpeakers = useMemo(() => {
    return speakerVoices.filter(
      (cfg) =>
        cfg.proposedVoiceId?.startsWith('custom:') &&
        !(cfg.bindingSource === 'voice-library' && cfg.voiceProfileId)
    );
  }, [speakerVoices]);

  const handleDesignCustomVoice = async (cfg: SpeakerVoiceConfig) => {
    const prompt = cfg.voiceDesignPrompt?.trim() || cfg.style?.trim();
    if (!prompt) return setError(`角色「${cfg.speaker}」缺少音色描述，请前往音色库手动上传或录制。`);
    setDesigningSpeaker(cfg.speaker);
    setError(null);
    setSuccessNote(null);
    try {
      const res = await fetch('/api/voices/design-single', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cfg.speaker,
          voiceDesignPrompt: prompt,
          persona: cfg.style || prompt,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        voice?: VoiceProfile;
        error?: string;
        hint?: string;
      };
      if (!res.ok || !data.voice) {
        setError(data.hint ? `${data.error || '生成失败'} — ${data.hint}` : data.error || '生成声线失败');
        return;
      }
      await onRefreshVoices();
      onUpdateSpeakerVoice(cfg.speaker, {
        bindingSource: 'voice-library',
        voiceProfileId: data.voice.id,
        proposedVoiceId: undefined,
      });
      setSuccessNote(`已按 AI 描述生成「${data.voice.name}」并入库自动绑定。`);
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
      const binding = resolveBindingForSpeaker(cfg, idx);
      return {
        speaker: cfg.speaker,
        source: binding.source,
        voiceId: binding.voiceId,
        style: cfg.style,
      };
    });

    setSynthesizing(true);
    setProgress({ stage: 'synthesizing', progressPct: 5, message: '正在提交多角色合成任务至后端...' });
    try {
      const res = await fetch('/api/episodes/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: podcastTitle.trim() || videoMeta?.title || '晨途播客单集',
          sourceUrl: videoMeta?.url || '',
          sourceAuthor: videoMeta?.author || '自定义脚本',
          outline,
          segments: validSegments,
          speakerBindings,
          ttsEngine: engineSettings.ttsEngine,
          allowSingleDefaultFallback: forceSingleDefault || allowSingleFallback,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        episode?: PodcastEpisode;
        error?: string;
        hint?: string;
      };
      if (!res.ok || !data.episode) {
        setError(
          data.hint ? `${data.error || '合成失败'} — ${data.hint}` : data.error || '音频合成失败'
        );
        return;
      }

      onEpisodeCreated(data.episode);
      setSuccessNote('已完成自然停顿拼接与车载音量均衡，成品 MP3 已保存至系统音乐目录。');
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
            <h1 className="text-base font-semibold">尚未准备好可合成的播客脚本</h1>
            <p className="text-sm text-muted-foreground max-w-md mx-auto">
              请先在第二步通过「站内 AI 一键优化」或「外部 AI 导入」生成至少一段台词。
            </p>
          </div>
          <Button type="button" onClick={onBackToRewrite}>返回第二步编写脚本</Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">03. 音频合成与试听</h1>
          <p className="text-sm text-muted-foreground">为角色选好声音，一键生成车载 MP3。</p>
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
              className="text-[11px] text-amber-700 dark:text-amber-400 underline underline-offset-2"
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
              <span className="font-mono tabular-nums text-muted-foreground">
                {Math.round(progress.progressPct)}%
              </span>
            </div>
            <Progress value={progress.progressPct} />
          </CardContent>
        </Card>
      )}

      {unresolvedCustomSpeakers.length > 0 && (
        <Alert>
          <Sparkles className="h-4 w-4 text-blue-600" aria-hidden="true" />
          <AlertDescription className="space-y-2.5 text-xs">
            <div>
              <strong>声线补全校验：</strong>以下角色在 Skill v2 中提案了新音色（
              {unresolvedCustomSpeakers.map((c) => c.speaker).join('、')}），请选择补全方式后再合成：
            </div>
            <div className="space-y-2">
              {unresolvedCustomSpeakers.map((cfg) => (
                <div
                  key={cfg.speaker}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2"
                >
                  <div className="min-w-0">
                    <span className="font-medium">〔{cfg.speaker}〕</span>
                    <span className="text-muted-foreground ml-1.5 font-mono text-[11px]">
                      {cfg.proposedVoiceId}
                    </span>
                    {cfg.voiceDesignPrompt && (
                      <p className="text-[11px] text-muted-foreground truncate max-w-md mt-0.5">
                        描述：{cfg.voiceDesignPrompt}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <Button
                      type="button"
                      size="xs"
                      disabled={designingSpeaker === cfg.speaker}
                      onClick={() => void handleDesignCustomVoice(cfg)}
                    >
                      {designingSpeaker === cfg.speaker ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Sparkles className="h-3 w-3" />
                      )}
                      一键按 AI 描述生成声线并入库
                    </Button>
                    <Button type="button" variant="outline" size="xs" onClick={onOpenVoiceLibrary}>
                      去音色库上传/录制
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() =>
                        onUpdateSpeakerVoice(cfg.speaker, { proposedVoiceId: undefined })
                      }
                    >
                      改选已有预置音色
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </AlertDescription>
        </Alert>
      )}

      {needsSingleDefaultConfirmation && (
        <Alert>
          <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <span>
              当前本地 TTS 仅检测到 1 个默认音色，但本脚本包含{' '}
              <strong>{speakerVoices.length}</strong> 位角色。建议前往音色库补齐声线或一键生成声线包，也可选择继续用单默认音色合成。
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

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b pb-4">
          <div className="space-y-0.5">
            <CardTitle className="text-sm">
              多角色音色绑定（共 {speakerVoices.length} 位角色 · {totalChars.toLocaleString()} 字 · 约{' '}
              {estimateReadingMinutes(totalChars)} 分钟）
            </CardTitle>
            <CardDescription className="text-xs">
              支持绑定「音色库」干声克隆（~/.commutecast/voices/）或各引擎内置预置音色。
            </CardDescription>
          </div>

          <Tabs
            value={engineSettings.ttsEngine}
            onValueChange={(v) => handleEngineSwitch(v as TtsEngine)}
          >
            <TabsList className="h-8">
              <TabsTrigger value="mimo" className="text-xs px-2.5">小米 MiMo-V2.5</TabsTrigger>
              <TabsTrigger value="local" className="text-xs px-2.5">本地代理 TTS</TabsTrigger>
              <TabsTrigger value="gemini" className="text-xs px-2.5">Gemini TTS</TabsTrigger>
            </TabsList>
          </Tabs>
        </CardHeader>

        <CardContent className="p-0 divide-y divide-border">
          {speakerVoices.map((cfg, idx) => {
            const current = resolveBindingForSpeaker(cfg, idx);
            return (
              <div
                key={cfg.speaker}
                className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center px-4 py-3.5"
              >
                <div className="sm:col-span-3">
                  <div className="text-sm font-medium">
                    {cfg.speaker === DEFAULT_VOICE_SPEAKER ? cfg.speaker : `〔${cfg.speaker}〕`}
                  </div>
                  <div className="text-xs text-muted-foreground font-mono tabular-nums">
                    {validSegments.filter((s) => s.speaker === cfg.speaker).length} 段发言
                  </div>
                </div>

                <div className="sm:col-span-5 space-y-1">
                  <Label htmlFor={`binding-${cfg.speaker}`} className="text-xs text-muted-foreground">
                    绑定音色
                  </Label>
                  <Select
                    value={current?.value}
                    onValueChange={(val) => {
                      if (!val) return;
                      const picked = bindingOptions.find((o) => o.value === val);
                      if (!picked) return;
                      onUpdateSpeakerVoice(cfg.speaker, {
                        bindingSource: picked.source,
                        proposedVoiceId: undefined,
                        voiceProfileId: picked.source === 'voice-library' ? picked.voiceId : undefined,
                        mimoVoice: picked.source === 'mimo-preset' ? picked.voiceId : cfg.mimoVoice,
                        localVoice: picked.source === 'local-preset' ? picked.voiceId : cfg.localVoice,
                        cloudVoice:
                          picked.source === 'gemini-preset'
                            ? (picked.voiceId as SpeakerVoiceConfig['cloudVoice'])
                            : cfg.cloudVoice,
                      });
                    }}
                  >
                    <SelectTrigger id={`binding-${cfg.speaker}`} className="w-full h-8 text-xs">
                      <SelectValue>{current?.label || '选择音色'}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {bindingOptions.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="sm:col-span-4 space-y-1">
                  <Label htmlFor={`style-${cfg.speaker}`} className="text-xs text-muted-foreground">
                    语气指导
                  </Label>
                  <Textarea
                    id={`style-${cfg.speaker}`}
                    value={cfg.style}
                    rows={2}
                    onChange={(e) => onUpdateSpeakerVoice(cfg.speaker, { style: e.target.value })}
                    className="text-xs leading-relaxed min-h-[56px] resize-y"
                  />
                </div>
              </div>
            );
          })}
        </CardContent>

        <CardFooter className="justify-between gap-3 text-xs text-muted-foreground">
          <span>车载标准音量均衡 MP3 · 自动保存至系统音乐目录</span>
          <Button type="button" variant="ghost" size="xs" onClick={onOpenVoiceLibrary}>
            管理音色库 →
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
