import { useState } from 'react';
import { FileAudio, Subtitles } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type {
  ChapterTargetMinutes,
  CookiesBrowser,
  EngineSettings,
  ExperimentResult,
  PodcastMode,
  RewriteModel,
  SourceProjectDetail,
  SourceProjectSummary,
  VideoMeta,
} from '../../types';
import { StudioMediaTab } from './StudioMediaTab';
import { StudioYouTubeTab } from './StudioYouTubeTab';

type StudioInputTab = 'youtube' | 'media';

export interface StudioInputCardProps {
  videoUrl: string;
  existingActiveVideoIds: Set<string>;
  projects: SourceProjectSummary[];
  rewriteModel: RewriteModel;
  podcastMode: PodcastMode;
  chapterTargetMinutes: ChapterTargetMinutes;
  customPromptNote: string;
  dualTtsCompare: boolean;
  cloneSourceSpeaker: boolean;
  windowMinutes: number;
  cookiesBrowser: CookiesBrowser;
  engineSettings: EngineSettings;
  asrDisabledReason: string | null;
  rewriteDisabledReason: string | null;
  synthesizeDisabledReason: string | null;
  cloudTtsReady: boolean;
  localTtsReady: boolean;
  onChangeUrl: (url: string) => void;
  onChangePodcastMode: (mode: PodcastMode) => void;
  onChangeCustomNote: (note: string) => void;
  onChangeDualTtsCompare: (enabled: boolean) => void;
  onChangeCloneSourceSpeaker: (enabled: boolean) => void;
  onEnqueueYouTubeUrls: (
    urls: string[],
    opts?: { dualTtsCompare?: boolean; cloneSourceSpeaker?: boolean }
  ) => void;
  onEnqueueAudioTask: (file: File, opts?: { dualTtsCompare?: boolean }) => void;
  onExtractedForFineTune: (payload: {
    meta?: VideoMeta | null;
    result: ExperimentResult;
    source: 'captions' | 'asr';
    goToStep: 1 | 2;
  }) => void;
  onOpenSettings: (tab: 'keys' | 'engines') => void;
  onOpenTasks: () => void;
  onOpenProject: (projectId: string) => void;
  onProjectCreated: (project: SourceProjectDetail) => void;
}

export function StudioInputCard(props: StudioInputCardProps) {
  const {
    videoUrl,
    existingActiveVideoIds,
    projects,
    rewriteModel,
    podcastMode,
    chapterTargetMinutes,
    customPromptNote,
    dualTtsCompare,
    cloneSourceSpeaker,
    windowMinutes,
    cookiesBrowser,
    engineSettings,
    asrDisabledReason,
    rewriteDisabledReason,
    synthesizeDisabledReason,
    cloudTtsReady,
    localTtsReady,
  } = props;

  const [inputTab, setInputTab] = useState<StudioInputTab>('youtube');

  const geminiReady = !rewriteDisabledReason;
  const ttsReady = !synthesizeDisabledReason;
  const asrReady = !asrDisabledReason;
  const audioAutoReady = asrReady && geminiReady && ttsReady;

  return (
    <Card className="overflow-hidden">
      <Tabs value={inputTab} onValueChange={(v) => setInputTab(v as StudioInputTab)}>
        <CardHeader className="border-b px-4 sm:px-6 pb-3.5 flex flex-row items-center justify-between gap-3">
          <TabsList className="grid h-9 w-full grid-cols-2">
            <TabsTrigger value="youtube" className="px-2 text-xs">
              <Subtitles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">YouTube 链接</span>
            </TabsTrigger>
            <TabsTrigger value="media" className="px-2 text-xs">
              <FileAudio className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">本地音视频</span>
            </TabsTrigger>
          </TabsList>
        </CardHeader>

        <TabsContent value="youtube" className="m-0">
          <StudioYouTubeTab
            videoUrl={videoUrl}
            existingActiveVideoIds={existingActiveVideoIds}
            projects={projects}
            podcastMode={podcastMode}
            chapterTargetMinutes={chapterTargetMinutes}
            rewriteModel={rewriteModel}
            customPromptNote={customPromptNote}
            dualTtsCompare={dualTtsCompare}
            cloneSourceSpeaker={cloneSourceSpeaker}
            ttsEngine={engineSettings.ttsEngine}
            windowMinutes={windowMinutes}
            cookiesBrowser={cookiesBrowser}
            rewriteDisabledReason={rewriteDisabledReason}
            synthesizeDisabledReason={synthesizeDisabledReason}
            cloudTtsReady={cloudTtsReady}
            localTtsReady={localTtsReady}
            onChangeUrl={props.onChangeUrl}
            onChangePodcastMode={props.onChangePodcastMode}
            onChangeCustomNote={props.onChangeCustomNote}
            onChangeDualTtsCompare={props.onChangeDualTtsCompare}
            onChangeCloneSourceSpeaker={props.onChangeCloneSourceSpeaker}
            onEnqueueYouTubeUrls={props.onEnqueueYouTubeUrls}
            onExtractedForFineTune={props.onExtractedForFineTune}
            onOpenSettings={props.onOpenSettings}
            onOpenTasks={props.onOpenTasks}
            onOpenProject={props.onOpenProject}
            onProjectCreated={props.onProjectCreated}
          />
        </TabsContent>

        <TabsContent value="media" className="m-0">
          <StudioMediaTab
            podcastMode={podcastMode}
            customPromptNote={customPromptNote}
            dualTtsCompare={dualTtsCompare}
            windowMinutes={windowMinutes}
            engineSettings={engineSettings}
            asrDisabledReason={asrDisabledReason}
            audioAutoReady={audioAutoReady}
            cloudTtsReady={cloudTtsReady}
            localTtsReady={localTtsReady}
            onChangePodcastMode={props.onChangePodcastMode}
            onChangeCustomNote={props.onChangeCustomNote}
            onChangeDualTtsCompare={props.onChangeDualTtsCompare}
            onEnqueueAudioTask={props.onEnqueueAudioTask}
            onExtractedForFineTune={props.onExtractedForFineTune}
            onOpenTasks={props.onOpenTasks}
          />
        </TabsContent>
      </Tabs>
    </Card>
  );
}
