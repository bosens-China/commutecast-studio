import { useMemo } from 'react';
import { PanelRightClose, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type {
  BatchTask,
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
  SourceProjectDetail,
  SourceProjectSummary,
  SpeakerVoiceConfig,
  TextLlmProvider,
  VideoMeta,
  VoiceProfile,
  WorkflowSession,
  WorkflowStep,
} from '../types';
import type { ReadinessSummary } from '../utils/readiness';
import { StudioInputCard } from './studio/StudioInputCard';
import { StudioContextRail } from './studio/StudioContextRail';
import { StudioFineTuneSection } from './studio/StudioFineTuneSection';

export interface StudioViewProps {
  session: WorkflowSession;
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
  projects: SourceProjectSummary[];
  queueTasks: BatchTask[];
  onToggleFineTune: (open: boolean) => void;
  onSelectStep: (step: WorkflowStep) => void;
  onUpdateSession: (patch: Partial<WorkflowSession>) => void;
  onSetSegments: (segments: ScriptSegment[]) => void;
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
  onEnqueueYouTubeUrls: (
    urls: string[],
    opts?: { dualTtsCompare?: boolean; cloneSourceSpeaker?: boolean }
  ) => void;
  onEnqueueAudioTask: (file: File, opts?: { dualTtsCompare?: boolean }) => void;
  onOpenTasks: () => void;
  onOpenProject: (projectId: string) => void;
  onProjectCreated: (project: SourceProjectDetail) => void;
  onOpenVoiceLibrary: () => void;
  onOpenSettings: (tab: SettingsTab) => void;
  onRefreshVoices: () => Promise<void>;
}

export function StudioView(props: StudioViewProps) {
  const { session, fineTuneOpen, engineSettings, readiness, projects, queueTasks } = props;

  const existingActiveVideoIds = useMemo(
    () =>
      new Set(
        queueTasks
          .filter((t) => (t.status === 'queued' || t.status === 'running') && t.videoId)
          .map((t) => t.videoId)
      ),
    [queueTasks]
  );

  const activeResult = useMemo<ExperimentResult | null>(() => {
    if (session.activeSource === 'captions' && session.experimentA) return session.experimentA;
    if (session.activeSource === 'asr' && session.experimentB) return session.experimentB;
    if (session.activeSource === 'text' && session.directText) return session.directText;
    return session.experimentA ?? session.experimentB ?? session.directText;
  }, [session.activeSource, session.experimentA, session.experimentB, session.directText]);

  const activeTranscript = activeResult?.rawText ?? '';
  const hasDraftWork = activeTranscript.length > 0 || session.segments.length > 0;

  const handleExtractedForFineTune = (payload: {
    meta?: VideoMeta | null;
    result: ExperimentResult;
    source: 'captions' | 'asr';
    goToStep: 1 | 2;
  }) => {
    props.onUpdateSession({
      videoMeta: payload.meta !== undefined ? payload.meta : session.videoMeta,
      experimentA: payload.source === 'captions' ? payload.result : session.experimentA,
      experimentB: payload.source === 'asr' ? payload.result : session.experimentB,
      activeSource: payload.source,
      activeJobId: payload.result.jobId ?? session.activeJobId,
    });
    props.onSelectStep(payload.goToStep);
    props.onToggleFineTune(true);
  };

  const handleSetDirectText = (res: ExperimentResult, title?: string) => {
    props.onUpdateSession({
      directText: res,
      activeSource: 'text',
      activeJobId: null,
      videoMeta: title
        ? { url: '', videoId: 'direct-text', title, author: '直接文本' }
        : session.videoMeta,
      podcastTitle: title || session.podcastTitle,
    });
  };

  return (
    <div className="w-full flex flex-col gap-6 min-w-0">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1 min-w-0">
          <h1 className="text-2xl font-semibold tracking-[-0.02em]">制作台</h1>
          <p className="text-sm text-muted-foreground">
            投喂 YouTube 链接或本地音视频，一键生成适合健身、开车、散步与睡前收听的中文播客。
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0 whitespace-nowrap bg-card"
          onClick={() => props.onToggleFineTune(!fineTuneOpen)}
        >
          {fineTuneOpen ? (
            <>
              <PanelRightClose className="h-3.5 w-3.5" aria-hidden="true" />
              返回快捷制作
            </>
          ) : (
            <>
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              {hasDraftWork ? '继续分步精调' : '打开分步精调'}
            </>
          )}
        </Button>
      </div>

      {fineTuneOpen ? (
        <StudioFineTuneSection
          session={props.session}
          activeResult={activeResult}
          activeTranscript={activeTranscript}
          workflowStep={props.workflowStep}
          fineTuneOpen={fineTuneOpen}
          engineSettings={props.engineSettings}
          readiness={props.readiness}
          voiceProfiles={props.voiceProfiles}
          voiceNames={props.voiceNames}
          geminiPresets={props.geminiPresets}
          localCapabilities={props.localCapabilities}
          hasGeminiPaidKey={props.hasGeminiPaidKey}
          textLlmProvider={props.textLlmProvider}
          textLlmLabel={props.textLlmLabel}
          listenerProfile={props.listenerProfile}
          latestEpisode={props.latestEpisode}
          onSelectStep={props.onSelectStep}
          onUpdateSession={props.onUpdateSession}
          onSetSegments={props.onSetSegments}
          onSetDirectText={handleSetDirectText}
          onApplyChapters={props.onApplyChapters}
          onSelectChapter={props.onSelectChapter}
          onUpdateSettings={props.onUpdateSettings}
          onUpdateSpeakerVoice={props.onUpdateSpeakerVoice}
          onEpisodeCreated={props.onEpisodeCreated}
          onDirectTextToSynthesize={props.onDirectTextToSynthesize}
          onLoadSample={props.onLoadSample}
          onOpenVoiceLibrary={props.onOpenVoiceLibrary}
          onOpenSettings={props.onOpenSettings}
          onRefreshVoices={props.onRefreshVoices}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start min-w-0">
          <div className="lg:col-span-8 min-w-0">
            <StudioInputCard
              videoUrl={session.videoUrl}
              existingActiveVideoIds={existingActiveVideoIds}
              projects={projects}
              rewriteModel={session.rewriteModel}
              podcastMode={session.podcastMode}
              chapterTargetMinutes={session.chapterTargetMinutes}
              customPromptNote={session.customPromptNote}
              dualTtsCompare={session.dualTtsCompare}
              cloneSourceSpeaker={Boolean(session.cloneSourceSpeaker)}
              windowMinutes={session.windowMinutes}
              cookiesBrowser={session.cookiesBrowser}
              engineSettings={engineSettings}
              asrDisabledReason={readiness.asrDisabledReason}
              rewriteDisabledReason={readiness.rewriteDisabledReason}
              synthesizeDisabledReason={readiness.synthesizeDisabledReason}
              cloudTtsReady={readiness.cloudTtsReady}
              localTtsReady={readiness.localTtsReady}
              onChangeUrl={(videoUrl) => props.onUpdateSession({ videoUrl })}
              onChangePodcastMode={(podcastMode) => props.onUpdateSession({ podcastMode })}
              onChangeCustomNote={(customPromptNote) => props.onUpdateSession({ customPromptNote })}
              onChangeDualTtsCompare={(dualTtsCompare) => props.onUpdateSession({ dualTtsCompare })}
              onChangeCloneSourceSpeaker={(cloneSourceSpeaker) =>
                props.onUpdateSession({ cloneSourceSpeaker })
              }
              onEnqueueYouTubeUrls={props.onEnqueueYouTubeUrls}
              onEnqueueAudioTask={props.onEnqueueAudioTask}
              onExtractedForFineTune={handleExtractedForFineTune}
              onOpenSettings={props.onOpenSettings}
              onOpenTasks={props.onOpenTasks}
              onOpenProject={props.onOpenProject}
              onProjectCreated={props.onProjectCreated}
            />
          </div>
          <div className="lg:col-span-4 min-w-0">
            <StudioContextRail
              engineSettings={engineSettings}
              readiness={readiness}
              queueTasks={queueTasks}
              onOpenTasks={props.onOpenTasks}
              onOpenSettings={props.onOpenSettings}
              onLoadSample={() => {
                props.onLoadSample();
                props.onToggleFineTune(true);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
