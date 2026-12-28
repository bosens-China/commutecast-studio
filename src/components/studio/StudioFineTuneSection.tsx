import {
  AudioWaveform,
  FileText,
  PanelRightClose,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ActionTooltip } from '../ui/action-tooltip';
import type {
  ChapterTargetMinutes,
  EngineSettings,
  ExperimentResult,
  LocalTtsCapabilities,
  PodcastCastMember,
  PodcastChapter,
  PodcastEpisode,
  PresetVoiceOption,
  RewriteQualityReport,
  ScriptSegment,
  SettingsTab,
  SpeakerVoiceConfig,
  VoiceProfile,
  WorkflowSession,
  WorkflowStep,
} from '../../types';
import type { ReadinessSummary } from '../../utils/readiness';
import { ExtractStage } from '../ExtractStage';
import { RewriteStage } from '../RewriteStage';
import { SynthesizeStage } from '../SynthesizeStage';

const STEP_ITEMS: Array<{ step: WorkflowStep; label: string; icon: typeof FileText }> = [
  { step: 1, label: '1. 素材', icon: FileText },
  { step: 2, label: '2. 改写', icon: Sparkles },
  { step: 3, label: '3. 合成', icon: AudioWaveform },
];

interface StudioFineTuneSectionProps {
  session: WorkflowSession;
  activeResult: ExperimentResult | null;
  activeTranscript: string;
  workflowStep: WorkflowStep;
  fineTuneOpen: boolean;
  engineSettings: EngineSettings;
  readiness: ReadinessSummary;
  voiceProfiles: VoiceProfile[];
  voiceNames: string[];
  mimoPresets: PresetVoiceOption[];
  geminiPresets: PresetVoiceOption[];
  localCapabilities: LocalTtsCapabilities | null;
  hasGeminiPaidKey: boolean;
  latestEpisode: PodcastEpisode | null;
  onToggleFineTune: (open: boolean) => void;
  onSelectStep: (step: WorkflowStep) => void;
  onUpdateSession: (patch: Partial<WorkflowSession>) => void;
  onChangeChapterTargetMinutes: (minutes: ChapterTargetMinutes) => void;
  onSetSegments: (segments: ScriptSegment[]) => void;
  onSetDirectText: (res: ExperimentResult, title?: string) => void;
  onApplyChapters: (
    title: string,
    chapters: PodcastChapter[],
    activeId: string | null,
    meta?: {
      modeReason?: string;
      qualityReport?: RewriteQualityReport | null;
      cast?: PodcastCastMember[];
    }
  ) => void;
  onSelectChapter: (chapterId: string) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onUpdateSpeakerVoice: (speaker: string, patch: Partial<SpeakerVoiceConfig>) => void;
  onEpisodeCreated: (episode: PodcastEpisode) => void;
  onDirectTextToSynthesize: (rawText: string, title?: string) => void;
  onLoadSample: () => void;
  onOpenVoiceLibrary: () => void;
  onOpenSettings: (tab: SettingsTab) => void;
  onRefreshVoices: () => Promise<void>;
}

export function StudioFineTuneSection(props: StudioFineTuneSectionProps) {
  const {
    session,
    activeResult,
    activeTranscript,
    workflowStep,
    fineTuneOpen,
    engineSettings,
    readiness,
    voiceProfiles,
    voiceNames,
    mimoPresets,
    geminiPresets,
    localCapabilities,
    hasGeminiPaidKey,
    latestEpisode,
  } = props;

  const localFallbackIsSingleDefault =
    engineSettings.ttsEngine === 'local' &&
    voiceProfiles.length === 0 &&
    (localCapabilities?.presetVoices.length ?? 0) <= 1;

  if (!fineTuneOpen) {
    return (
      <section className="rounded-xl border border-border bg-muted/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground tabular-nums">
          当前有未收起的精调草稿（
          {session.segments.length > 0
            ? `${session.segments.length} 段台词`
            : `${activeTranscript.length.toLocaleString()} 字原文`}
          ）
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => props.onToggleFineTune(true)}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          展开分步精调
        </Button>
      </section>
    );
  }

  return (
    <section className="space-y-5 min-w-0">
      <div className="rounded-xl border border-border bg-card px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0 flex-1">
          <h2 className="text-sm font-semibold tracking-tight whitespace-nowrap">分步精调</h2>
          <Tabs
            value={String(workflowStep)}
            onValueChange={(v) => {
              const next = Number(v);
              if (next === 1 || next === 2 || next === 3) {
                props.onSelectStep(next);
              }
            }}
            className="min-w-0"
          >
            <TabsList className="h-8 max-w-full">
              {STEP_ITEMS.map(({ step, label, icon: Icon }) => (
                <TabsTrigger
                  key={step}
                  value={String(step)}
                  className="px-2.5 text-xs whitespace-nowrap"
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>

        <ActionTooltip tip="收起分步精调">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="收起分步精调"
            onClick={() => props.onToggleFineTune(false)}
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            <PanelRightClose className="h-4 w-4" aria-hidden="true" />
          </Button>
        </ActionTooltip>
      </div>

      {fineTuneOpen && workflowStep === 1 && (
        <ExtractStage
          videoUrl={session.videoUrl}
          videoMeta={session.videoMeta}
          experimentA={session.experimentA}
          experimentB={session.experimentB}
          directText={session.directText}
          activeSource={session.activeSource}
          engineSettings={engineSettings}
          windowMinutes={session.windowMinutes}
          cookiesBrowser={session.cookiesBrowser}
          podcastMode={session.podcastMode}
          targetChapterMinutes={session.chapterTargetMinutes}
          customNote={session.customPromptNote}
          voiceNames={voiceNames}
          asrDisabledReason={readiness.asrDisabledReason}
          onChangeUrl={(videoUrl) => props.onUpdateSession({ videoUrl })}
          onChangeWindowMinutes={(windowMinutes) => props.onUpdateSession({ windowMinutes })}
          onChangeCookiesBrowser={(cookiesBrowser) => props.onUpdateSession({ cookiesBrowser })}
          onUpdateVideoMeta={(videoMeta) => props.onUpdateSession({ videoMeta })}
          onUpdateVideoDescription={(description) =>
            props.onUpdateSession({
              videoMeta: session.videoMeta ? { ...session.videoMeta, description } : null,
            })
          }
          onSetExperimentA={(res) =>
            props.onUpdateSession({
              experimentA: res,
              activeSource: 'captions',
              activeJobId: res.jobId ?? session.activeJobId,
            })
          }
          onSetExperimentB={(res) =>
            props.onUpdateSession({
              experimentB: res,
              activeSource: 'asr',
              activeJobId: res.jobId ?? session.activeJobId,
            })
          }
          onSetDirectText={props.onSetDirectText}
          onDirectTextToSynthesize={(rawText, title) => {
            props.onDirectTextToSynthesize(rawText, title);
            props.onSelectStep(3);
          }}
          onSelectActiveSource={(activeSource) => props.onUpdateSession({ activeSource })}
          onLoadSample={props.onLoadSample}
          onProceedToRewrite={() => props.onSelectStep(2)}
          onOpenEngineSettings={() => props.onOpenSettings('engines')}
        />
      )}

      {fineTuneOpen && workflowStep === 2 && (
        <RewriteStage
          sourceTranscript={activeTranscript}
          jobId={activeResult?.jobId ?? session.activeJobId ?? undefined}
          videoTitle={session.videoMeta?.title ?? ''}
          videoAuthor={session.videoMeta?.author}
          videoDescription={session.videoMeta?.description ?? ''}
          durationSec={activeResult?.durationSec ?? session.videoMeta?.durationSec}
          sourceDetectedSpeakers={activeResult?.detectedSpeakers}
          selectedPresetId={session.selectedPresetId}
          podcastMode={session.podcastMode}
          chapterTargetMinutes={session.chapterTargetMinutes}
          rewriteModel={session.rewriteModel}
          enableSearch={session.enableSearch}
          customPromptNote={session.customPromptNote}
          podcastTitle={session.podcastTitle}
          modeReason={session.modeReason}
          qualityReport={session.qualityReport}
          outline={session.outline}
          segments={session.segments}
          chapters={session.chapters}
          activeChapterId={session.activeChapterId}
          engineSettings={engineSettings}
          voiceNames={voiceNames}
          hasGeminiPaidKey={hasGeminiPaidKey}
          localFallbackIsSingleDefault={localFallbackIsSingleDefault}
          rewriteDisabledReason={readiness.rewriteDisabledReason}
          onChangePodcastMode={(podcastMode) => props.onUpdateSession({ podcastMode })}
          onChangeChapterTargetMinutes={props.onChangeChapterTargetMinutes}
          onChangeRewriteModel={(rewriteModel) => props.onUpdateSession({ rewriteModel })}
          onChangeEnableSearch={(enableSearch) => props.onUpdateSession({ enableSearch })}
          onChangeCustomNote={(customPromptNote) => props.onUpdateSession({ customPromptNote })}
          onChangePodcastTitle={(podcastTitle) => props.onUpdateSession({ podcastTitle })}
          onChangeOutline={(outline) => props.onUpdateSession({ outline })}
          onChangeSegments={props.onSetSegments}
          onApplyChapters={props.onApplyChapters}
          onSelectChapter={props.onSelectChapter}
          onProceedToSynthesize={() => props.onSelectStep(3)}
          onBackToExtract={() => props.onSelectStep(1)}
          onOpenKeysView={() => props.onOpenSettings('keys')}
        />
      )}

      {fineTuneOpen && workflowStep === 3 && (
        <SynthesizeStage
          podcastTitle={session.podcastTitle}
          videoMeta={session.videoMeta}
          outline={session.outline}
          segments={session.segments}
          speakerVoices={session.speakerVoices}
          engineSettings={engineSettings}
          voiceProfiles={voiceProfiles}
          mimoPresets={mimoPresets}
          geminiPresets={geminiPresets}
          localCapabilities={localCapabilities}
          latestEpisode={latestEpisode}
          synthesizeDisabledReason={readiness.synthesizeDisabledReason}
          synthesizeFixView={readiness.synthesizeFixView}
          onUpdateSettings={props.onUpdateSettings}
          onUpdateSpeakerVoice={props.onUpdateSpeakerVoice}
          onEpisodeCreated={props.onEpisodeCreated}
          onBackToRewrite={() => props.onSelectStep(2)}
          onOpenVoiceLibrary={props.onOpenVoiceLibrary}
          onOpenEngineSettings={() => props.onOpenSettings('engines')}
          onOpenKeysView={() => props.onOpenSettings('keys')}
          onRefreshVoices={props.onRefreshVoices}
        />
      )}
    </section>
  );
}
