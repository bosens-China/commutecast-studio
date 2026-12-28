import { useState } from 'react';
import { FileAudio, PenLine, Sparkles, Subtitles } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
import { DirectTextTab } from '../extract/DirectTextTab';
import { StudioMediaTab } from './StudioMediaTab';
import { StudioQuickPrefs } from './StudioQuickPrefs';
import { StudioYouTubeTab } from './StudioYouTubeTab';

type StudioInputTab = 'youtube' | 'media' | 'text';

export interface StudioInputCardProps {
  videoUrl: string;
  existingActiveVideoIds: Set<string>;
  projects: SourceProjectSummary[];
  rewriteModel: RewriteModel;
  directTextInitial: string;
  podcastMode: PodcastMode;
  chapterTargetMinutes: ChapterTargetMinutes;
  customPromptNote: string;
  windowMinutes: number;
  cookiesBrowser: CookiesBrowser;
  engineSettings: EngineSettings;
  voiceNames: string[];
  asrDisabledReason: string | null;
  rewriteDisabledReason: string | null;
  synthesizeDisabledReason: string | null;
  onChangeUrl: (url: string) => void;
  onChangePodcastMode: (mode: PodcastMode) => void;
  onChangeCustomNote: (note: string) => void;
  onEnqueueYouTubeUrls: (urls: string[]) => void;
  onEnqueueAudioTask: (file: File) => void;
  onEnqueueTextTask: (payload: { title?: string; rawText: string; skipRewrite: boolean }) => void;
  onExtractedForFineTune: (payload: {
    meta?: VideoMeta | null;
    result: ExperimentResult;
    source: 'captions' | 'asr';
    goToStep: 1 | 2;
  }) => void;
  onSetDirectText: (res: ExperimentResult, title?: string) => void;
  onDirectTextToSynthesize: (rawText: string, title?: string) => void;
  onOpenFineTuneStep: (step: 1 | 2 | 3) => void;
  onOpenSettings: (tab: 'keys' | 'engines') => void;
  onOpenProject: (projectId: string) => void;
  onProjectCreated: (project: SourceProjectDetail) => void;
}

export function StudioInputCard(props: StudioInputCardProps) {
  const {
    videoUrl,
    existingActiveVideoIds,
    projects,
    rewriteModel,
    directTextInitial,
    podcastMode,
    chapterTargetMinutes,
    customPromptNote,
    windowMinutes,
    cookiesBrowser,
    engineSettings,
    voiceNames,
    asrDisabledReason,
    rewriteDisabledReason,
    synthesizeDisabledReason,
  } = props;

  const [inputTab, setInputTab] = useState<StudioInputTab>('youtube');
  const [textNoticeMsg, setTextNoticeMsg] = useState<string | null>(null);

  const geminiReady = !rewriteDisabledReason;
  const ttsReady = !synthesizeDisabledReason;
  const asrReady = !asrDisabledReason;
  const audioAutoReady = asrReady && geminiReady && ttsReady;

  return (
    <Card className="overflow-hidden">
      <Tabs
        value={inputTab}
        onValueChange={(v) => {
          setInputTab(v as StudioInputTab);
          setTextNoticeMsg(null);
        }}
      >
        <CardHeader className="border-b px-4 sm:px-6 pb-3.5 flex flex-row items-center justify-between gap-3">
          <TabsList className="grid h-9 w-full grid-cols-3">
            <TabsTrigger value="youtube" className="px-2 text-xs">
              <Subtitles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">YouTube</span>
            </TabsTrigger>
            <TabsTrigger value="media" className="px-2 text-xs">
              <FileAudio className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">音视频</span>
            </TabsTrigger>
            <TabsTrigger value="text" className="px-2 text-xs">
              <PenLine className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">粘贴文本</span>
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
            windowMinutes={windowMinutes}
            cookiesBrowser={cookiesBrowser}
            rewriteDisabledReason={rewriteDisabledReason}
            synthesizeDisabledReason={synthesizeDisabledReason}
            onChangeUrl={props.onChangeUrl}
            onChangePodcastMode={props.onChangePodcastMode}
            onChangeCustomNote={props.onChangeCustomNote}
            onEnqueueYouTubeUrls={props.onEnqueueYouTubeUrls}
            onExtractedForFineTune={props.onExtractedForFineTune}
            onOpenSettings={props.onOpenSettings}
            onOpenProject={props.onOpenProject}
            onProjectCreated={props.onProjectCreated}
          />
        </TabsContent>

        <TabsContent value="media" className="m-0">
          <StudioMediaTab
            podcastMode={podcastMode}
            customPromptNote={customPromptNote}
            windowMinutes={windowMinutes}
            engineSettings={engineSettings}
            asrDisabledReason={asrDisabledReason}
            audioAutoReady={audioAutoReady}
            onChangePodcastMode={props.onChangePodcastMode}
            onChangeCustomNote={props.onChangeCustomNote}
            onEnqueueAudioTask={props.onEnqueueAudioTask}
            onExtractedForFineTune={props.onExtractedForFineTune}
          />
        </TabsContent>

        <TabsContent value="text" className="m-0">
          <StudioQuickPrefs
            podcastMode={podcastMode}
            customPromptNote={customPromptNote}
            onChangePodcastMode={props.onChangePodcastMode}
            onChangeCustomNote={props.onChangeCustomNote}
          />
          {textNoticeMsg && (
            <div className="px-4 sm:px-6 pt-3">
              <Alert>
                <Sparkles className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                <AlertDescription className="text-xs">{textNoticeMsg}</AlertDescription>
              </Alert>
            </div>
          )}
          <DirectTextTab
            initialText={directTextInitial}
            podcastMode={podcastMode}
            targetChapterMinutes={chapterTargetMinutes}
            ttsEngine={engineSettings.ttsEngine}
            voiceNames={voiceNames}
            customNote={customPromptNote}
            rewriteReady={geminiReady}
            synthesizeReady={ttsReady}
            onSetDirectText={props.onSetDirectText}
            onDirectTextToSynthesize={props.onDirectTextToSynthesize}
            onProceedToRewrite={() => props.onOpenFineTuneStep(2)}
            onEnqueueTextTask={(payload) => {
              props.onEnqueueTextTask(payload);
              setTextNoticeMsg('已提交后台文本播客生成任务，下方可查看实时进度。');
            }}
          />
        </TabsContent>
      </Tabs>
    </Card>
  );
}
