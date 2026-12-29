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
  RewriteQualityReport,
  ScriptSegment,
  SettingsTab,
  SourceProjectDetail,
  SourceProjectSummary,
  SpeakerVoiceConfig,
  VideoMeta,
  VoiceProfile,
  WorkflowSession,
  WorkflowStep,
} from '../types';
import type { ReadinessSummary } from '../utils/readiness';
import { StudioInputCard } from './studio/StudioInputCard';
import { BackgroundTasksPanel } from './studio/BackgroundTasksPanel';
import { LongVideoProjectsCard } from './studio/LongVideoProjectsCard';
import { StudioFineTuneSection } from './studio/StudioFineTuneSection';
import { StudioRightRail } from './studio/StudioRightRail';

export interface StudioViewProps {
  session: WorkflowSession;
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
  listenerProfile?: string;
  episodes: PodcastEpisode[];
  latestEpisode: PodcastEpisode | null;
  projects: SourceProjectSummary[];
  queueTasks: BatchTask[];
  queueEnabled: boolean;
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
    }
  ) => void;
  onSelectChapter: (chapterId: string) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onUpdateSpeakerVoice: (speaker: string, patch: Partial<SpeakerVoiceConfig>) => void;
  onEpisodeCreated: (episode: PodcastEpisode) => void;
  onDirectTextToSynthesize: (rawText: string, title?: string) => void;
  onLoadSample: () => void;
  onEnqueueYouTubeUrls: (urls: string[]) => void;
  onEnqueueAudioTask: (file: File) => void;
  onEnqueueTextTask: (payload: { title?: string; rawText: string; skipRewrite: boolean }) => void;
  onToggleQueueEnabled: () => void;
  onCancelRunningTask: () => void;
  onRestartTask: (taskId: string) => void;
  onRestartAllFailed: () => void;
  onAttachAudioAndRetry: (taskId: string, file: File) => void;
  onDeleteTask: (taskId: string) => void;
  onClearCompletedHistory: () => void;
  onPlayEpisode?: (episode: PodcastEpisode) => void;
  onOpenImmersive?: (episode: PodcastEpisode) => void;
  onOpenLibrary?: () => void;
  onOpenProject: (projectId: string) => void;
  onProjectCreated: (project: SourceProjectDetail) => void;
  onOpenVoiceLibrary: () => void;
  onOpenSettings: (tab: SettingsTab) => void;
  onRefreshVoices: () => Promise<void>;
}

export function StudioView(props: StudioViewProps) {
  const {
    session,
    fineTuneOpen,
    engineSettings,
    readiness,
    voiceNames,
    episodes,
    projects,
    queueTasks,
    queueEnabled,
  } = props;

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

  const inputCardNode = (
    <StudioInputCard
      videoUrl={session.videoUrl}
      existingActiveVideoIds={existingActiveVideoIds}
      projects={projects}
      rewriteModel={session.rewriteModel}
      directTextInitial={session.directText?.rawText ?? ''}
      podcastMode={session.podcastMode}
      chapterTargetMinutes={session.chapterTargetMinutes}
      customPromptNote={session.customPromptNote}
      windowMinutes={session.windowMinutes}
      cookiesBrowser={session.cookiesBrowser}
      engineSettings={engineSettings}
      voiceNames={voiceNames}
      asrDisabledReason={readiness.asrDisabledReason}
      rewriteDisabledReason={readiness.rewriteDisabledReason}
      synthesizeDisabledReason={readiness.synthesizeDisabledReason}
      onChangeUrl={(videoUrl) => props.onUpdateSession({ videoUrl })}
      onChangePodcastMode={(podcastMode) => props.onUpdateSession({ podcastMode })}
      onChangeCustomNote={(customPromptNote) => props.onUpdateSession({ customPromptNote })}
      onEnqueueYouTubeUrls={props.onEnqueueYouTubeUrls}
      onEnqueueAudioTask={props.onEnqueueAudioTask}
      onEnqueueTextTask={props.onEnqueueTextTask}
      onExtractedForFineTune={handleExtractedForFineTune}
      onSetDirectText={handleSetDirectText}
      onDirectTextToSynthesize={(rawText, title) => {
        props.onDirectTextToSynthesize(rawText, title);
        props.onSelectStep(3);
        props.onToggleFineTune(true);
      }}
      onOpenFineTuneStep={(step) => {
        props.onSelectStep(step);
        props.onToggleFineTune(true);
      }}
      onOpenSettings={props.onOpenSettings}
      onOpenProject={props.onOpenProject}
      onProjectCreated={props.onProjectCreated}
    />
  );

  const tasksPanelNode = (
    <BackgroundTasksPanel
      tasks={queueTasks}
      episodes={episodes}
      queueEnabled={queueEnabled}
      onToggleQueueEnabled={props.onToggleQueueEnabled}
      onCancelRunningTask={props.onCancelRunningTask}
      onRestartTask={props.onRestartTask}
      onRestartAllFailed={props.onRestartAllFailed}
      onAttachAudioAndRetry={props.onAttachAudioAndRetry}
      onDeleteTask={props.onDeleteTask}
      onClearCompletedHistory={props.onClearCompletedHistory}
      onPlayEpisode={props.onPlayEpisode}
      onOpenImmersive={props.onOpenImmersive}
      onOpenProject={props.onOpenProject}
    />
  );

  const fineTuneNode = (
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
      mimoPresets={props.mimoPresets}
      geminiPresets={props.geminiPresets}
      localCapabilities={props.localCapabilities}
      hasGeminiPaidKey={props.hasGeminiPaidKey}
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
  );

  return (
    <div className="space-y-6 min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <h1 className="text-xl font-semibold tracking-tight">制作台</h1>
          <p className="text-sm text-muted-foreground">
            把长视频、本地音视频或文章一键转为适合开车通勤、做家务、散步、睡前收听的中文播客。
          </p>
        </div>
        <Button
          type="button"
          variant={fineTuneOpen ? 'secondary' : 'outline'}
          size="sm"
          className="shrink-0"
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
        <div className="space-y-5 min-w-0">
          {queueTasks.length > 0 && tasksPanelNode}
          {fineTuneNode}
        </div>
      ) : (
        <div className="flex flex-col gap-6 min-w-0">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 min-w-0 flex flex-col gap-6">
              {inputCardNode}
              <LongVideoProjectsCard projects={projects} onOpenProject={props.onOpenProject} />
            </div>
            <div className="lg:col-span-5 min-w-0">
              <StudioRightRail
                queueTasks={queueTasks}
                episodes={episodes}
                queueEnabled={queueEnabled}
                onToggleQueueEnabled={props.onToggleQueueEnabled}
                onCancelRunningTask={props.onCancelRunningTask}
                onRestartTask={props.onRestartTask}
                onRestartAllFailed={props.onRestartAllFailed}
                onAttachAudioAndRetry={props.onAttachAudioAndRetry}
                onDeleteTask={props.onDeleteTask}
                onClearCompletedHistory={props.onClearCompletedHistory}
                onLoadSample={props.onLoadSample}
                onPlayEpisode={props.onPlayEpisode}
                onOpenImmersive={props.onOpenImmersive}
                onOpenProject={props.onOpenProject}
                onOpenLibrary={props.onOpenLibrary}
              />
            </div>
          </div>
          {hasDraftWork && fineTuneNode}
        </div>
      )}
    </div>
  );
}
