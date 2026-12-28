import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, ArrowUpRight, GitBranch, Loader2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useVoicePreview } from '../../hooks/useVoicePreview';
import type {
  LocalTtsCapabilities,
  PodcastEpisode,
  PresetVoiceOption,
  QueueStateResponse,
  ScriptSegment,
  SpeakerBinding,
  TtsEngine,
  VoiceProfile,
} from '../../types';
import { extractUniqueSpeakers } from '../../utils/podcastPipeline';
import {
  buildBindingOptions,
  inferBranchEngine,
  resolveSpeakerOption,
} from './branchBindingHelpers';
import { BranchSegmentsEditor } from './BranchSegmentsEditor';
import { BranchSpeakerBindingsSection } from './BranchSpeakerBindingsSection';

interface EditBranchDrawerProps {
  episode: PodcastEpisode | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  voiceProfiles: VoiceProfile[];
  mimoPresets: PresetVoiceOption[];
  geminiPresets: PresetVoiceOption[];
  localCapabilities: LocalTtsCapabilities | null;
  defaultTtsEngine: TtsEngine;
  onBranchQueued: (state: QueueStateResponse | null, message: string) => void;
  onBringBackToStudio: (episode: PodcastEpisode) => void;
}

export function EditBranchDrawer({
  episode,
  open,
  onOpenChange,
  voiceProfiles,
  mimoPresets,
  geminiPresets,
  localCapabilities,
  defaultTtsEngine,
  onBranchQueued,
  onBringBackToStudio,
}: EditBranchDrawerProps) {
  const [prevInitKey, setPrevInitKey] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [branchLabel, setBranchLabel] = useState('');
  const [ttsEngine, setTtsEngine] = useState<TtsEngine>(defaultTtsEngine);
  const [segments, setSegments] = useState<ScriptSegment[]>([]);
  const [bindingsBySpeaker, setBindingsBySpeaker] = useState<Record<string, SpeakerBinding>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const preview = useVoicePreview();
  const { stop: stopPreview, clearError: clearPreviewError } = preview;

  useEffect(() => {
    if (!open) {
      stopPreview();
      clearPreviewError();
    }
  }, [open, stopPreview, clearPreviewError]);

  const initKey = open && episode ? episode.id : null;
  if (initKey !== prevInitKey) {
    setPrevInitKey(initKey);
    if (episode && open) {
      setTitle(episode.title);
      setBranchLabel('');
      setTtsEngine(inferBranchEngine(episode, defaultTtsEngine));
      setSegments(
        episode.segments.map((seg, i) => ({
          id: seg.id || `seg-${i + 1}`,
          speaker: seg.speaker,
          style: seg.style || '',
          text: seg.text,
        }))
      );
      const map: Record<string, SpeakerBinding> = {};
      for (const b of episode.speakerBindings ?? []) map[b.speaker] = { ...b };
      setBindingsBySpeaker(map);
      setError(null);
    }
  }

  const localPresets = useMemo(() => localCapabilities?.presetVoices ?? [], [localCapabilities]);

  const bindingOptions = useMemo(
    () =>
      buildBindingOptions({
        ttsEngine,
        voiceProfiles,
        mimoPresets,
        geminiPresets,
        localPresets,
      }),
    [ttsEngine, voiceProfiles, mimoPresets, geminiPresets, localPresets]
  );

  const speakers = useMemo(() => extractUniqueSpeakers(segments), [segments]);

  const resolveOption = (speaker: string, idx: number) =>
    resolveSpeakerOption({
      speaker,
      idx,
      ttsEngine,
      bindingsBySpeaker,
      bindingOptions,
      voiceProfiles,
      mimoPresets,
      geminiPresets,
    });

  const updateBinding = (speaker: string, patch: Partial<SpeakerBinding>) => {
    setBindingsBySpeaker((prev) => {
      const existing = prev[speaker];
      const fallbackOpt = resolveOption(speaker, Math.max(0, speakers.indexOf(speaker)));
      return {
        ...prev,
        [speaker]: {
          speaker,
          source: existing?.source ?? fallbackOpt.source,
          voiceId: existing?.voiceId ?? fallbackOpt.voiceId,
          style: existing?.style ?? '',
          ...patch,
        },
      };
    });
  };

  const updateSegment = (index: number, patch: Partial<ScriptSegment>) => {
    setSegments((prev) => prev.map((seg, i) => (i === index ? { ...seg, ...patch } : seg)));
  };

  const addSegment = () => {
    const spk = speakers[0] || '主播';
    setSegments((prev) => [
      ...prev,
      {
        id: `seg-${Date.now()}-${prev.length + 1}`,
        speaker: spk,
        style: bindingsBySpeaker[spk]?.style || '',
        text: '',
      },
    ]);
  };

  const handleSubmitBranch = async () => {
    if (!episode) return;
    const validSegments = segments
      .map((s, idx) => ({
        id: s.id || `seg-${idx + 1}`,
        speaker: s.speaker.trim() || '主播',
        style: s.style.trim(),
        text: s.text.trim(),
      }))
      .filter((s) => s.text.length > 0);
    if (validSegments.length === 0) return setError('请至少保留一条非空台词再生成新分支。');

    const resolvedBindings: SpeakerBinding[] = extractUniqueSpeakers(validSegments).map(
      (spk, idx) => {
        const opt = resolveOption(spk, idx);
        return {
          speaker: spk,
          source: opt.source,
          voiceId: opt.voiceId,
          style: bindingsBySpeaker[spk]?.style?.trim() || undefined,
        };
      }
    );

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/queue/branch-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parentEpisodeId: episode.id,
          groupId: episode.groupId || episode.id,
          title: title.trim() || episode.title,
          originalTitle: episode.originalTitle,
          sourceUrl: episode.sourceUrl,
          sourceAuthor: episode.sourceAuthor,
          coverPath: episode.coverPath,
          coverUrl: episode.coverUrl,
          outline: episode.outline,
          segments: validSegments,
          speakerBindings: resolvedBindings,
          ttsEngine,
          branchLabel: branchLabel.trim() || undefined,
          autoStart: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as
        | (QueueStateResponse & { error?: string })
        | { state?: QueueStateResponse; error?: string };
      if (!res.ok) return setError(data.error || '提交新分支任务失败');
      const nextState = 'tasks' in data ? data : (data.state ?? null);
      onBranchQueued(
        nextState,
        `已开始后台生成「${title.trim() || episode.title}」的新分支，完成后将自动归档到同一卡片。`
      );
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '网络异常，请重试。');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          preview.stop();
          preview.clearError();
        }
        onOpenChange(next);
      }}
    >
      <SheetContent
        side="right"
        className="data-[side=right]:w-full data-[side=right]:sm:max-w-xl p-0 gap-0 flex flex-col"
      >
        <SheetHeader className="border-b border-border px-5 py-4 shrink-0">
          <SheetTitle className="flex items-center gap-2 text-base">
            <GitBranch className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            编辑并生成新分支
          </SheetTitle>
          <SheetDescription className="text-xs">
            不离开播客库，原地更换音色、调整语气或修改台词；新生成的 MP3
            将作为独立分支归档在同一卡片下。
          </SheetDescription>
        </SheetHeader>

        {episode && (
          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-5">
            {error && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" aria-hidden="true" />
                <AlertDescription className="text-xs">{error}</AlertDescription>
              </Alert>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="branch-title" className="text-xs">
                  播客标题
                </Label>
                <Input
                  id="branch-title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="branch-label" className="text-xs">
                  分支版本标签（可选）
                </Label>
                <Input
                  id="branch-label"
                  value={branchLabel}
                  onChange={(e) => setBranchLabel(e.target.value)}
                  placeholder="如：换音色 · 茉莉（留空自动命名）"
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <BranchSpeakerBindingsSection
              ttsEngine={ttsEngine}
              speakers={speakers}
              bindingOptions={bindingOptions}
              bindingsBySpeaker={bindingsBySpeaker}
              preview={preview}
              resolveOption={resolveOption}
              onEngineChange={setTtsEngine}
              onUpdateBinding={updateBinding}
            />

            <BranchSegmentsEditor
              segments={segments}
              onAddSegment={addSegment}
              onUpdateSegment={updateSegment}
              onDeleteSegment={(idx) => setSegments((p) => p.filter((_, i) => i !== idx))}
            />
          </div>
        )}

        <SheetFooter className="border-t border-border px-5 py-3.5 shrink-0 flex-row items-center justify-between gap-2 bg-background">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            disabled={!episode || submitting}
            onClick={() => {
              if (!episode) return;
              onOpenChange(false);
              onBringBackToStudio(episode);
            }}
          >
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            带回制作台重改写
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-8 text-xs"
            disabled={!episode || submitting}
            onClick={() => void handleSubmitBranch()}
          >
            {submitting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                提交中…
              </>
            ) : (
              <>
                <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
                后台生成新分支
              </>
            )}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
