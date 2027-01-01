import { Card, CardHeader } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type {
  ChapterTargetMinutes,
  PodcastMode,
  RewriteModel,
  TextLlmProvider,
  TtsEngine,
} from '../../types';
import { ExternalAiPanel } from './ExternalAiPanel';
import { InAppRewritePanel } from './InAppRewritePanel';

interface RewriteModeTabsCardProps {
  modeTab: 'in-app' | 'external';
  jobId?: string;
  sourceTranscript: string;
  videoTitle: string;
  videoAuthor?: string;
  videoDescription: string;
  durationSec?: number;
  podcastMode: PodcastMode;
  chapterTargetMinutes: ChapterTargetMinutes;
  rewriteModel: RewriteModel;
  textLlmProvider?: TextLlmProvider;
  textLlmLabel?: string;
  enableSearch: boolean;
  listenerProfile?: string;
  customPromptNote: string;
  ttsEngine: TtsEngine;
  voiceNames: string[];
  hasGeminiPaidKey: boolean;
  hasExistingSegments: boolean;
  generating: boolean;
  rewriteDisabledReason: string | null;
  assembledPrompt: string;
  pasteNotice: string | null;
  onChangeModeTab: (tab: 'in-app' | 'external') => void;
  onChangePodcastMode: (mode: PodcastMode) => void;
  onChangeEnableSearch: (enabled: boolean) => void;
  onChangeCustomNote: (note: string) => void;
  onOptimize: () => void;
  onOpenKeysView: () => void;
  onApplyMarkdown: (raw: string) => void;
  onSetPasteNotice: (msg: string | null) => void;
}

export function RewriteModeTabsCard({
  modeTab,
  jobId,
  sourceTranscript,
  videoTitle,
  videoAuthor,
  videoDescription,
  durationSec,
  podcastMode,
  chapterTargetMinutes,
  rewriteModel,
  textLlmProvider,
  textLlmLabel,
  enableSearch,
  listenerProfile,
  customPromptNote,
  ttsEngine,
  voiceNames,
  hasGeminiPaidKey,
  hasExistingSegments,
  generating,
  rewriteDisabledReason,
  assembledPrompt,
  pasteNotice,
  onChangeModeTab,
  onChangePodcastMode,
  onChangeEnableSearch,
  onChangeCustomNote,
  onOptimize,
  onOpenKeysView,
  onApplyMarkdown,
  onSetPasteNotice,
}: RewriteModeTabsCardProps) {
  return (
    <Card>
      <Tabs value={modeTab} onValueChange={(v) => onChangeModeTab(v as 'in-app' | 'external')}>
        <CardHeader className="border-b pb-4">
          <TabsList className="w-full h-9">
            <TabsTrigger value="in-app" className="flex-1">
              站内 AI 改写
            </TabsTrigger>
            <TabsTrigger value="external" className="flex-1">
              外部 AI 整包 / 导入
            </TabsTrigger>
          </TabsList>
        </CardHeader>

        <TabsContent value="in-app" className="m-0">
          <InAppRewritePanel
            podcastMode={podcastMode}
            rewriteModel={rewriteModel}
            textLlmProvider={textLlmProvider}
            textLlmLabel={textLlmLabel}
            enableSearch={enableSearch}
            customPromptNote={customPromptNote}
            hasGeminiPaidKey={hasGeminiPaidKey}
            hasExistingSegments={hasExistingSegments}
            generating={generating}
            rewriteDisabledReason={rewriteDisabledReason}
            onChangePodcastMode={onChangePodcastMode}
            onChangeEnableSearch={onChangeEnableSearch}
            onChangeCustomNote={onChangeCustomNote}
            onOptimize={onOptimize}
            onOpenKeysView={onOpenKeysView}
          />
        </TabsContent>

        <TabsContent value="external" className="m-0">
          <ExternalAiPanel
            jobId={jobId}
            sourceTranscript={sourceTranscript}
            videoTitle={videoTitle}
            videoAuthor={videoAuthor}
            videoDescription={videoDescription}
            durationSec={durationSec}
            podcastMode={podcastMode}
            targetChapterMinutes={chapterTargetMinutes}
            ttsEngine={ttsEngine}
            listenerProfile={listenerProfile}
            customNote={customPromptNote}
            voiceCount={Math.max(1, voiceNames.length)}
            voiceNames={voiceNames}
            hasScript={hasExistingSegments}
            assembledPrompt={assembledPrompt}
            pasteNotice={pasteNotice}
            onApplyMarkdown={onApplyMarkdown}
            onSetPasteNotice={onSetPasteNotice}
          />
        </TabsContent>
      </Tabs>
    </Card>
  );
}
