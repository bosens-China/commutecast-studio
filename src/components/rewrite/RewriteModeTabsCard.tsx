import { Card, CardHeader } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { ChapterTargetMinutes, PodcastMode, RewriteModel, TtsEngine } from '../../types';
import { CHAPTER_TARGET_OPTIONS } from '../../utils/podcastPipeline';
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
  enableSearch: boolean;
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
  onChangeChapterTargetMinutes: (minutes: ChapterTargetMinutes) => void;
  onChangeRewriteModel: (model: RewriteModel) => void;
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
  enableSearch,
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
  onChangeChapterTargetMinutes,
  onChangeRewriteModel,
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
        <CardHeader className="border-b pb-4 space-y-3">
          <TabsList className="w-full h-9">
            <TabsTrigger value="in-app" className="flex-1">
              站内 AI 改写
            </TabsTrigger>
            <TabsTrigger value="external" className="flex-1">
              外部 AI 整包 / 导入
            </TabsTrigger>
          </TabsList>

          <div className="space-y-1.5">
            <Label htmlFor="chapter-target-select" className="text-xs">
              每集目标收听时长（长视频自动拆成多集）
            </Label>
            <Select
              value={String(chapterTargetMinutes)}
              onValueChange={(v) =>
                v && onChangeChapterTargetMinutes(Number(v) as ChapterTargetMinutes)
              }
            >
              <SelectTrigger
                id="chapter-target-select"
                aria-label="每集目标收听时长"
                className="w-full h-9 text-xs"
              >
                <SelectValue>{CHAPTER_TARGET_OPTIONS[chapterTargetMinutes].label}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {([10, 20, 30] as ChapterTargetMinutes[]).map((m) => (
                  <SelectItem key={m} value={String(m)}>
                    {CHAPTER_TARGET_OPTIONS[m].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {CHAPTER_TARGET_OPTIONS[chapterTargetMinutes].rangeLabel}
              {chapterTargetMinutes === 30 ? '；外部 AI 会分上半与下半两轮续写并自动合并。' : ''}
            </p>
          </div>
        </CardHeader>

        <TabsContent value="in-app" className="m-0">
          <InAppRewritePanel
            podcastMode={podcastMode}
            rewriteModel={rewriteModel}
            enableSearch={enableSearch}
            customPromptNote={customPromptNote}
            hasGeminiPaidKey={hasGeminiPaidKey}
            hasExistingSegments={hasExistingSegments}
            generating={generating}
            rewriteDisabledReason={rewriteDisabledReason}
            onChangePodcastMode={onChangePodcastMode}
            onChangeRewriteModel={onChangeRewriteModel}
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
