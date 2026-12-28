import { useMemo, useState } from 'react';
import { AlertCircle, AudioWaveform, CheckCircle2, Loader2 } from 'lucide-react';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type {
  EngineSettings,
  PodcastEpisode,
  ScriptSegment,
  SpeakerVoiceConfig,
  VideoMeta,
} from '../types';
import {
  CLOUD_VOICES,
  DEFAULT_VOICE_SPEAKER,
  chunkScriptForTts,
  estimateReadingMinutes,
  mergeWavBuffers,
} from '../utils/podcastPipeline';
import { synthesizeChunkWithLocalTts } from '../utils/localEngine';
import { CommutePlayer } from './CommutePlayer';

interface SynthesizeStageProps {
  podcastTitle: string;
  videoMeta: VideoMeta | null;
  outline: string[];
  segments: ScriptSegment[];
  speakerVoices: SpeakerVoiceConfig[];
  engineSettings: EngineSettings;
  latestEpisode: PodcastEpisode | null;
  onUpdateSpeakerVoice: (speaker: string, patch: Partial<SpeakerVoiceConfig>) => void;
  onEpisodeCreated: (episode: PodcastEpisode) => Promise<void>;
  onBackToRewrite: () => void;
  onOpenEngineSettings: () => void;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function splitForMaxTwoSpeakers(segments: ScriptSegment[]): ScriptSegment[][] {
  const groups: ScriptSegment[][] = [];
  let current: ScriptSegment[] = [];
  let activeSpeakers = new Set<string>();

  for (const seg of segments) {
    if (!activeSpeakers.has(seg.speaker) && activeSpeakers.size >= 2) {
      groups.push(current);
      current = [];
      activeSpeakers = new Set<string>();
    }
    current.push(seg);
    activeSpeakers.add(seg.speaker);
  }
  if (current.length > 0) {
    groups.push(current);
  }
  return groups;
}

export function SynthesizeStage({
  podcastTitle,
  videoMeta,
  outline,
  segments,
  speakerVoices,
  engineSettings,
  latestEpisode,
  onUpdateSpeakerVoice,
  onEpisodeCreated,
  onBackToRewrite,
  onOpenEngineSettings,
}: SynthesizeStageProps) {
  const [synthesizing, setSynthesizing] = useState(false);
  const [progressCurrent, setProgressCurrent] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const [statusLabel, setStatusLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [successNote, setSuccessNote] = useState<string | null>(null);

  const validSegments = useMemo(() => segments.filter((s) => s.text.trim().length > 0), [segments]);
  const chunkPlans = useMemo(() => chunkScriptForTts(validSegments, 420), [validSegments]);
  const totalChars = useMemo(
    () => validSegments.reduce((sum, s) => sum + s.text.length, 0),
    [validSegments]
  );

  const handleSynthesize = async () => {
    setError(null);
    setSuccessNote(null);

    if (validSegments.length === 0) {
      setError('当前播客脚本为空，请先在第二步完成改写或粘贴稿件。');
      return;
    }

    setSynthesizing(true);
    try {
      const wavBuffers: Uint8Array[] = [];
      let usedEngineLabel =
        engineSettings.ttsMode === 'local'
          ? `本地 ${engineSettings.ttsLocalModel}`
          : 'Gemini 3.8 TTS';

      if (engineSettings.ttsMode === 'local') {
        setProgressTotal(validSegments.length);
        const voiceMap = new Map(speakerVoices.map((v) => [v.speaker, v.localVoice]));

        for (let i = 0; i < validSegments.length; i++) {
          const seg = validSegments[i];
          setProgressCurrent(i + 1);
          setStatusLabel(
            `正在本机合成第 ${i + 1} / ${validSegments.length} 段（${seg.speaker}）...`
          );
          const bytes = await synthesizeChunkWithLocalTts(
            seg.text,
            voiceMap.get(seg.speaker) || 'zh-host-warm',
            engineSettings
          );
          wavBuffers.push(bytes);
        }
      } else {
        const batches = chunkPlans.flatMap((plan) =>
          plan.speakers.length > 2 ? splitForMaxTwoSpeakers(plan.segments) : [plan.segments]
        );
        setProgressTotal(batches.length);

        for (let i = 0; i < batches.length; i++) {
          const batch = batches[i];
          setProgressCurrent(i + 1);
          const batchSpeakers = Array.from(new Set(batch.map((s) => s.speaker))).join(' / ');
          setStatusLabel(`正在合成第 ${i + 1} / ${batches.length} 批（${batchSpeakers}）...`);

          const res = await fetch('/api/tts/synthesize', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              segments: batch,
              speakerVoices,
            }),
          });
          const data = await res.json();
          if (!res.ok) {
            throw new Error(data.error || `第 ${i + 1} 批合成失败`);
          }
          if (data.engineLabel) {
            usedEngineLabel = data.engineLabel;
          }
          wavBuffers.push(base64ToUint8Array(data.audioBase64));
        }
      }

      setStatusLabel('正在无缝拼接完整 WAV 播客音频...');
      const { wavBytes, durationSec } = mergeWavBuffers(wavBuffers, 260);
      const audioBlob = new Blob([new Uint8Array(wavBytes)], { type: 'audio/wav' });

      const episode: PodcastEpisode = {
        id: `ep-${Date.now()}`,
        title: podcastTitle.trim() || videoMeta?.title || '晨途播客单集',
        sourceUrl: videoMeta?.url || '',
        sourceAuthor: videoMeta?.author || '自定义脚本',
        createdAt: Date.now(),
        durationSec,
        engineLabel: usedEngineLabel,
        speakers: speakerVoices.map((s) => s.speaker),
        outline,
        segments: validSegments,
        audioBlob,
        audioMimeType: 'audio/wav',
        byteSize: audioBlob.size,
      };

      await onEpisodeCreated(episode);
      setSuccessNote('完整播客音频已合成并自动存入「车载音频库」，可直接试听或下载 WAV。');
    } catch (err) {
      setError(err instanceof Error ? err.message : '音频合成失败，请重试。');
    } finally {
      setSynthesizing(false);
      setStatusLabel('');
    }
  };

  if (validSegments.length === 0) {
    return (
      <Card className="py-10 text-center">
        <CardContent className="space-y-4">
          <div className="space-y-1">
            <h1 className="text-base font-semibold">尚未准备好可合成的播客脚本</h1>
            <p className="text-sm text-muted-foreground max-w-md mx-auto">
              请先在第二步通过「站内 AI 一键优化」或「外部 AI 粘贴」生成至少一段台词。
            </p>
          </div>
          <Button type="button" onClick={onBackToRewrite}>
            返回第二步编写脚本
          </Button>
        </CardContent>
      </Card>
    );
  }

  const pct = progressTotal > 0 ? Math.round((progressCurrent / progressTotal) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">03. 音频合成与试听</h1>
          <p className="text-sm text-muted-foreground">
            按角色分配音色并分批安全合成，无缝拼接为单条完整 WAV 音频。
          </p>
        </div>

        <Button type="button" disabled={synthesizing} onClick={handleSynthesize}>
          {synthesizing ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              合成中 ({progressCurrent}/{progressTotal})
            </>
          ) : (
            <>
              <AudioWaveform className="h-4 w-4" aria-hidden="true" />
              合成完整车载音频
            </>
          )}
        </Button>
      </div>

      {/* Live progress */}
      {synthesizing && (
        <Card>
          <CardContent className="pt-4 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium">{statusLabel}</span>
              <span className="font-mono tabular-nums text-muted-foreground">{pct}%</span>
            </div>
            <Progress value={pct} />
          </CardContent>
        </Card>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {successNote && (
        <Alert>
          <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          <AlertDescription>{successNote}</AlertDescription>
        </Alert>
      )}

      {latestEpisode && <CommutePlayer episode={latestEpisode} />}

      {/* Voice assignment + Chunk plan */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-7">
          <CardHeader className="border-b pb-4">
            <CardTitle className="text-sm">
              {speakerVoices.length === 1 && speakerVoices[0]?.speaker === DEFAULT_VOICE_SPEAKER
                ? '纯文本默认音色配置（未标注角色）'
                : `多角色音色配置（共识别 ${speakerVoices.length} 位）`}
            </CardTitle>
            <CardDescription className="text-xs">
              当前引擎：
              <button
                type="button"
                onClick={onOpenEngineSettings}
                className="underline underline-offset-4 hover:text-foreground ml-1"
              >
                {engineSettings.ttsMode === 'local'
                  ? `本地 ${engineSettings.ttsLocalModel}${engineSettings.ttsReferenceClipName ? ` · 参考：${engineSettings.ttsReferenceClipName}` : ''}`
                  : speakerVoices.length > 1
                    ? '云端 Gemini 3.8 Flash TTS（多人模式）'
                    : '云端 Gemini 3.8 Flash Lite TTS（默认单人音色）'}
              </button>
            </CardDescription>
          </CardHeader>

          <CardContent className="p-0 divide-y divide-border">
            {speakerVoices.map((cfg) => {
              const cloudLabel =
                CLOUD_VOICES.find((v) => v.id === cfg.cloudVoice)?.label ?? cfg.cloudVoice;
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

                  {engineSettings.ttsMode === 'cloud' ? (
                    <div className="sm:col-span-4 space-y-1">
                      <Label
                        htmlFor={`voice-${cfg.speaker}`}
                        className="text-xs text-muted-foreground"
                      >
                        云端音色
                      </Label>
                      <Select
                        value={cfg.cloudVoice}
                        onValueChange={(val) =>
                          val &&
                          onUpdateSpeakerVoice(cfg.speaker, {
                            cloudVoice: val as SpeakerVoiceConfig['cloudVoice'],
                          })
                        }
                      >
                        <SelectTrigger id={`voice-${cfg.speaker}`} className="w-full h-8 text-xs">
                          <SelectValue>{cloudLabel}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {CLOUD_VOICES.map((v) => (
                            <SelectItem key={v.id} value={v.id}>
                              {v.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ) : (
                    <div className="sm:col-span-4 space-y-1">
                      <Label
                        htmlFor={`local-voice-${cfg.speaker}`}
                        className="text-xs text-muted-foreground"
                      >
                        本地音色 ID
                      </Label>
                      <Input
                        id={`local-voice-${cfg.speaker}`}
                        type="text"
                        value={cfg.localVoice}
                        onChange={(e) =>
                          onUpdateSpeakerVoice(cfg.speaker, { localVoice: e.target.value })
                        }
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                  )}

                  <div className="sm:col-span-5 space-y-1">
                    <Label
                      htmlFor={`style-${cfg.speaker}`}
                      className="text-xs text-muted-foreground"
                    >
                      播客语气指导
                    </Label>
                    <Input
                      id={`style-${cfg.speaker}`}
                      type="text"
                      value={cfg.style}
                      onChange={(e) => onUpdateSpeakerVoice(cfg.speaker, { style: e.target.value })}
                      className="h-8 text-xs"
                    />
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader className="border-b pb-4">
            <CardTitle className="text-sm">安全分段拼接计划</CardTitle>
            <CardDescription className="text-xs flex items-center gap-1.5">
              <span className="font-mono tabular-nums">{chunkPlans.length} 批次</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{totalChars.toLocaleString()} 字</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                约 {estimateReadingMinutes(totalChars)} 分钟
              </span>
            </CardDescription>
          </CardHeader>

          <CardContent className="p-0 divide-y divide-border max-h-72 overflow-y-auto">
            {chunkPlans.map((plan) => (
              <div
                key={plan.chunkIndex}
                className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-medium text-foreground">
                    批次 {String(plan.chunkIndex + 1).padStart(2, '0')} ·{' '}
                    {plan.speakers.join(' / ')}
                  </div>
                  <div className="text-muted-foreground truncate mt-0.5">
                    {plan.segments[0]?.text.slice(0, 36)}...
                  </div>
                </div>
                <span className="font-mono tabular-nums text-muted-foreground shrink-0">
                  {plan.charCount} 字
                </span>
              </div>
            ))}
          </CardContent>

          <CardFooter className="text-xs text-muted-foreground leading-relaxed">
            每批约 420 字以内，合成后于浏览器端 24kHz 无损 PCM 拼接并插入 260ms 自然换气停顿。
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
