import { AudioWaveform, FileText, Sparkles } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type {
  EngineSettings,
  ExperimentResult,
  LocalTtsCapabilities,
  PodcastCastMember,
  PodcastChapter,
  PodcastEpisode,
  PresetVoiceOption,
  PronunciationHint,
  RewriteQualityReport,
  ScriptSegment,
  SettingsTab,
  SpeakerVoiceConfig,
  TextLlmProvider,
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
  geminiPresets: PresetVoiceOption[];
  localCapabilities: LocalTtsCapabilities | null;
  hasGeminiPaidKey: boolean;
  textLlmProvider?: TextLlmProvider;
  textLlmLabel?: string;
  listenerProfile?: string;
  latestEpisode: PodcastEpisode | null;
  onSelectStep: (step: WorkflowStep) => void;
  onUpdateSession: (patch: Partial<WorkflowSession>) => void;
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
      pronunciationHints?: PronunciationHint[];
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
      <section className="rounded-xl bg-muted/45 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground tabular-nums">
          已有未收起的精调草稿（
          {session.segments.length > 0
            ? `${session.segments.length} 段台词`
            : `${activeTranscript.length.toLocaleString()} 字原文`}
          ），可点击「继续分步精调」恢复。
        </span>
      </section>
    );
  }

  return (
    <section className="space-y-5 min-w-0">
      <div className="rounded-xl bg-muted/45 px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0 flex-1">
          <h2 className="text-sm font-semibold tracking-tight whitespace-nowrap hidden sm:block">
            分步精调
          </h2>
          <Tabs
            value={String(workflowStep)}
            onValueChange={(v) => {
              const next = Number(v);
              if (next === 1 || next === 2 || next === 3) {
                props.onSelectStep(next);
              }
            }}
            className="w-full sm:w-auto min-w-0"
          >
            <TabsList className="grid grid-cols-3 h-9 w-full sm:w-auto sm:inline-flex">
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
          textLlmProvider={props.textLlmProvider}
          textLlmLabel={props.textLlmLabel}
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
          listenerProfile={props.listenerProfile}
          localFallbackIsSingleDefault={localFallbackIsSingleDefault}
          rewriteDisabledReason={readiness.rewriteDisabledReason}
          onChangePodcastMode={(podcastMode) => props.onUpdateSession({ podcastMode })}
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
          pronunciationHints={session.pronunciationHints}
          speakerVoices={session.speakerVoices}
          engineSettings={engineSettings}
          voiceProfiles={voiceProfiles}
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
