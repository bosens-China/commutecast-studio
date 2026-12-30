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
  VoiceCastingValidationResult,
  VoiceProfile,
} from '../../types';
import { extractUniqueSpeakers } from '../../utils/podcastPipeline';
import { VoiceCastingGuardBanner } from '../voices/VoiceCastingGuardBanner';
import {
  getCastingBlockState,
  VoiceCastingBlockedClientError,
} from '../voices/voiceCastingPreflight';
import {
  buildBindingOptions,
  buildBranchInitialState,
  evaluateBranchCasting,
  normalizeBranchSegments,
  requestCreateBranchTask,
  resolveSpeakerOption,
} from './branchBindingHelpers';
import { BranchSegmentsEditor } from './BranchSegmentsEditor';
import { BranchSpeakerBindingsSection } from './BranchSpeakerBindingsSection';

interface EditBranchDrawerProps {
  episode: PodcastEpisode | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  voiceProfiles: VoiceProfile[];
  geminiPresets: PresetVoiceOption[];
  localCapabilities: LocalTtsCapabilities | null;
  localTtsModel?: string;
  defaultTtsEngine: TtsEngine;
  onBranchQueued: (state: QueueStateResponse | null, message: string) => void;
  onBringBackToStudio: (episode: PodcastEpisode) => void;
  onOpenVoiceLibrary?: () => void;
  onRefreshVoices?: () => Promise<void>;
}

export function EditBranchDrawer(props: EditBranchDrawerProps) {
  const { episode, open, voiceProfiles, geminiPresets, localCapabilities, defaultTtsEngine } =
    props;
  const [prevInitKey, setPrevInitKey] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [branchLabel, setBranchLabel] = useState('');
  const [ttsEngine, setTtsEngine] = useState<TtsEngine>(defaultTtsEngine);
  const [segments, setSegments] = useState<ScriptSegment[]>([]);
  const [bindingsBySpeaker, setBindingsBySpeaker] = useState<Record<string, SpeakerBinding>>({});
  const [allowDuplicateVoices, setAllowDuplicateVoices] = useState(false);
  const [serverCastingCheck, setServerCastingCheck] = useState<VoiceCastingValidationResult | null>(
    null
  );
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
      const init = buildBranchInitialState(episode, defaultTtsEngine);
      setTitle(init.title);
      setBranchLabel('');
      setTtsEngine(init.ttsEngine);
      setSegments(init.segments);
      setBindingsBySpeaker(init.bindingsBySpeaker);
      setAllowDuplicateVoices(false);
      setServerCastingCheck(null);
      setError(null);
    }
  }

  const localPresets = useMemo(() => localCapabilities?.presetVoices ?? [], [localCapabilities]);
  const activeLocalModel = localCapabilities?.model || props.localTtsModel;

  const bindingOptions = useMemo(
    () =>
      buildBindingOptions({
        ttsEngine,
        voiceProfiles,
        geminiPresets,
        localPresets,
        localModel: activeLocalModel,
      }),
    [ttsEngine, voiceProfiles, geminiPresets, localPresets, activeLocalModel]
  );

  const speakers = useMemo(() => {
    const nonEmpty = segments.filter((s) => s.text.trim().length > 0);
    return extractUniqueSpeakers(nonEmpty.length > 0 ? nonEmpty : segments);
  }, [segments]);

  const resolveOption = (speaker: string, idx: number) =>
    resolveSpeakerOption({
      speaker,
      idx,
      ttsEngine,
      bindingsBySpeaker,
      bindingOptions,
      voiceProfiles,
      geminiPresets,
      localPresets,
      localModel: activeLocalModel,
    });

  const preflightCasting = useMemo(
    () =>
      evaluateBranchCasting({
        speakers,
        ttsEngine,
        bindingsBySpeaker,
        bindingOptions,
        voiceProfiles,
        geminiPresets,
        localPresets,
        localPresetCount: localPresets.length,
        localModel: activeLocalModel,
      }),
    [
      speakers,
      ttsEngine,
      bindingsBySpeaker,
      bindingOptions,
      voiceProfiles,
      geminiPresets,
      localPresets,
      activeLocalModel,
    ]
  );

  const { effective: effectiveCasting, blocked: castingBlocked } = getCastingBlockState(
    preflightCasting,
    serverCastingCheck,
    allowDuplicateVoices
  );

  const resetCasting = () => {
    setServerCastingCheck(null);
    setAllowDuplicateVoices(false);
  };
  const updateBinding = (speaker: string, patch: Partial<SpeakerBinding>) => {
    resetCasting();
    setBindingsBySpeaker((prev) => {
      const existing = prev[speaker];
      const fallback = resolveOption(speaker, Math.max(0, speakers.indexOf(speaker)));
      return {
        ...prev,
        [speaker]: {
          speaker,
          source: existing?.source ?? fallback.source,
          voiceId: existing?.voiceId ?? fallback.voiceId,
          style: existing?.style ?? '',
          ...patch,
        },
      };
    });
  };
  const updateSegment = (index: number, patch: Partial<ScriptSegment>) => {
    if (patch.speaker !== undefined) resetCasting();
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
    const validSegments = normalizeBranchSegments(segments);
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
    setServerCastingCheck(null);
    try {
      const nextState = await requestCreateBranchTask({
        episode,
        title,
        branchLabel,
        segments: validSegments,
        speakerBindings: resolvedBindings,
        ttsEngine,
        allowDuplicateVoices,
      });
      setAllowDuplicateVoices(false);
      props.onBranchQueued(
        nextState,
        `已开始后台生成「${title.trim() || episode.title}」的新分支，完成后将自动归档到同一卡片。`
      );
      props.onOpenChange(false);
    } catch (err) {
      if (err instanceof VoiceCastingBlockedClientError && err.castingCheck)
        setServerCastingCheck(err.castingCheck);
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
        props.onOpenChange(next);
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
                  placeholder="如：换音色 · Kore（留空自动命名）"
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
              onEngineChange={(next) => {
                setTtsEngine(next);
                setAllowDuplicateVoices(false);
                setServerCastingCheck(null);
              }}
              onUpdateBinding={updateBinding}
            />

            {!effectiveCasting.ok && (
              <VoiceCastingGuardBanner
                validation={effectiveCasting}
                allowDuplicateVoices={allowDuplicateVoices}
                onToggleAllowDuplicateVoices={setAllowDuplicateVoices}
                onOpenVoiceLibrary={
                  props.onOpenVoiceLibrary
                    ? () => {
                        props.onOpenChange(false);
                        props.onOpenVoiceLibrary?.();
                      }
                    : undefined
                }
                onRefreshVoices={async () => {
                  resetCasting();
                  await props.onRefreshVoices?.();
                }}
                checkboxId="branch-allow-duplicate-voices"
              />
            )}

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
              props.onOpenChange(false);
              props.onBringBackToStudio(episode);
            }}
          >
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            带回制作台重改写
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-8 text-xs"
            disabled={!episode || submitting || castingBlocked}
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
