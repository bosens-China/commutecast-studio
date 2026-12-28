import { useMemo, useRef, useState } from 'react';
import { AlertCircle, Info } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type {
  ChapterTargetMinutes,
  EngineSettings,
  PodcastCastMember,
  PodcastChapter,
  PodcastMode,
  RewriteModel,
  RewriteQualityReport,
  ScriptSegment,
} from '../types';
import {
  CHAPTER_TARGET_OPTIONS,
  DEFAULT_VOICE_SPEAKER,
  buildSkillPromptPackage,
  extractUniqueSpeakers,
  formatScriptAsTaggedText,
  parseChapterPodcastScript,
} from '../utils/podcastPipeline';
import { ChapterSelectorList } from './rewrite/ChapterSelectorList';
import { ExternalAiPanel } from './rewrite/ExternalAiPanel';
import { InAppRewritePanel } from './rewrite/InAppRewritePanel';
import { QualityReportAlert } from './rewrite/QualityReportAlert';
import { requestInAppRewrite } from './rewrite/rewriteApi';
import { ScriptEditorCard } from './rewrite/ScriptEditorCard';

interface RewriteStageProps {
  sourceTranscript: string;
  jobId?: string;
  videoTitle: string;
  videoAuthor?: string;
  videoDescription: string;
  durationSec?: number;
  sourceDetectedSpeakers?: number;
  selectedPresetId: string;
  podcastMode: PodcastMode;
  chapterTargetMinutes: ChapterTargetMinutes;
  rewriteModel: RewriteModel;
  enableSearch: boolean;
  customPromptNote: string;
  podcastTitle: string;
  modeReason?: string;
  qualityReport?: RewriteQualityReport | null;
  outline: string[];
  segments: ScriptSegment[];
  chapters: PodcastChapter[];
  activeChapterId: string | null;
  engineSettings: EngineSettings;
  voiceNames: string[];
  hasGeminiPaidKey: boolean;
  localFallbackIsSingleDefault?: boolean;
  rewriteDisabledReason: string | null;
  onChangePodcastMode: (mode: PodcastMode) => void;
  onChangeChapterTargetMinutes: (minutes: ChapterTargetMinutes) => void;
  onChangeRewriteModel: (model: RewriteModel) => void;
  onChangeEnableSearch: (enabled: boolean) => void;
  onChangeCustomNote: (note: string) => void;
  onChangePodcastTitle: (title: string) => void;
  onChangeOutline: (outline: string[]) => void;
  onChangeSegments: (segments: ScriptSegment[]) => void;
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
  onProceedToSynthesize: () => void;
  onBackToExtract: () => void;
  onOpenKeysView: () => void;
}

export function RewriteStage(props: RewriteStageProps) {
  const {
    sourceTranscript,
    videoTitle,
    videoDescription,
    podcastMode,
    chapterTargetMinutes,
    customPromptNote,
    podcastTitle,
    segments,
    engineSettings,
    voiceNames,
    rewriteDisabledReason,
  } = props;

  const chapterListRef = useRef<HTMLDivElement | null>(null);
  const [modeTab, setModeTab] = useState<'in-app' | 'external'>(
    rewriteDisabledReason ? 'external' : 'in-app'
  );
  const [copiedScriptText, setCopiedScriptText] = useState(false);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [searchInfo, setSearchInfo] = useState<string | null>(null);

  const hasSingleDefaultLocalVoice =
    engineSettings.ttsEngine === 'local' && Boolean(props.localFallbackIsSingleDefault);

  const assembledPrompt = useMemo(
    () =>
      buildSkillPromptPackage({
        transcript: sourceTranscript,
        videoTitle,
        videoAuthor: props.videoAuthor,
        videoDescription,
        durationSec: props.durationSec,
        mode: podcastMode,
        targetChapterMinutes: chapterTargetMinutes,
        engineHint: engineSettings.ttsEngine,
        allowCustomVoiceProposal: engineSettings.ttsEngine !== 'gemini',
        customNote: customPromptNote,
        availableVoiceCount: Math.max(1, voiceNames.length),
        voicePersonas: voiceNames.map((name) => ({ name })),
      }),
    [
      sourceTranscript,
      videoTitle,
      props.videoAuthor,
      videoDescription,
      props.durationSec,
      podcastMode,
      chapterTargetMinutes,
      engineSettings.ttsEngine,
      customPromptNote,
      voiceNames,
    ]
  );

  const totalScriptChars = useMemo(
    () => segments.reduce((sum, s) => sum + s.text.length, 0),
    [segments]
  );
  const uniqueSpeakers = useMemo(() => extractUniqueSpeakers(segments), [segments]);

  const applyParsedMarkdown = (raw: string) => {
    const doc = parseChapterPodcastScript(raw);
    if (doc.chapters.length === 0) {
      setPasteNotice('未识别到有效台词段落，请确保内容非空。');
      return;
    }
    const first = doc.chapters[0];
    const resolvedTitle =
      doc.podcastTitle || podcastTitle.trim() || videoTitle.trim() || '晨途精选播客';
    setSearchInfo(null);
    setGenerateError(null);
    props.onApplyChapters(resolvedTitle, doc.chapters, first.id, {
      modeReason: doc.modeReason,
      qualityReport: null,
      cast: doc.cast,
    });
    const speakers = extractUniqueSpeakers(first.segments);
    const plainOnly = speakers.length === 1 && speakers[0] === DEFAULT_VOICE_SPEAKER;
    setPasteNotice(
      doc.hasChapters
        ? `已成功拆解 ${doc.chapters.length} 个章节，默认载入第 1 章（${first.segments.length} 段）。`
        : plainOnly
          ? `未检测到角色标记，已按纯文本导入 ${first.segments.length} 段并分配「${DEFAULT_VOICE_SPEAKER}」。`
          : `已导入 ${first.segments.length} 段台词，识别出 ${speakers.length} 位角色（${speakers.join('、')}）。`
    );
    window.setTimeout(() => {
      chapterListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 0);
  };

  const handleInAppOptimize = async () => {
    setGenerateError(null);
    setPasteNotice(null);
    setSearchInfo(null);
    if (!sourceTranscript.trim()) return setGenerateError('请先在第一步提取素材原文。');

    setGenerating(true);
    try {
      const result = await requestInAppRewrite({
        transcript: sourceTranscript,
        presetId: props.selectedPresetId,
        mode: podcastMode,
        targetChapterMinutes: chapterTargetMinutes,
        model: props.rewriteModel,
        enableSearch: props.enableSearch,
        customNote: customPromptNote,
        videoTitle,
        videoDescription,
        durationSec: props.durationSec,
        sourceDetectedSpeakers: props.sourceDetectedSpeakers,
        ttsEngine: engineSettings.ttsEngine,
        voiceNames,
        jobId: props.jobId,
      });
      props.onApplyChapters(
        result.title,
        result.chapters,
        result.chapters[0]?.id ?? null,
        result.meta
      );
      if (result.searchInfo) setSearchInfo(result.searchInfo);
      window.setTimeout(() => {
        chapterListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 0);
    } catch (err) {
      setGenerateError(err instanceof Error ? err.message : '网络请求失败');
    } finally {
      setGenerating(false);
    }
  };

  const handleCopyTaggedScript = async () => {
    const tagged = formatScriptAsTaggedText(segments);
    if (!tagged) return;
    try {
      await navigator.clipboard.writeText(tagged);
      setCopiedScriptText(true);
      window.setTimeout(() => setCopiedScriptText(false), 2000);
    } catch {
      setPasteNotice('浏览器未授予剪贴板写入权限。');
    }
  };

  if (!sourceTranscript.trim()) {
    return (
      <Card className="py-10 text-center">
        <CardContent className="space-y-4">
          <div className="space-y-1">
            <h1 className="text-base font-semibold">需要先准备原始素材</h1>
            <p className="text-sm text-muted-foreground max-w-md mx-auto">
              请先在第 1 步提取字幕、转写音视频或输入文本。
            </p>
          </div>
          <Button type="button" onClick={props.onBackToExtract}>
            返回第一步准备素材
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">02. AI 播客脚本改写</h1>
        <p className="text-sm text-muted-foreground">
          支持站内 Gemini 改写与外部 AI 多章节稿件导入，点击任意章节即可送入语音合成。
        </p>
      </div>

      {hasSingleDefaultLocalVoice && podcastMode !== 'solo' && (
        <Alert>
          <Info className="h-4 w-4" aria-hidden="true" />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span>检测到当前本地 TTS 仅配置了 1 个默认音色，建议先用「单人电台精讲」模式获得最稳听感。</span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => props.onChangePodcastMode('solo')}
            >
              切换为单人精讲
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {generateError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{generateError}</AlertDescription>
        </Alert>
      )}

      <QualityReportAlert
        searchInfo={searchInfo}
        modeReason={props.modeReason}
        qualityReport={props.qualityReport}
      />

      <div ref={chapterListRef}>
        <ChapterSelectorList
          chapters={props.chapters}
          activeChapterId={props.activeChapterId}
          onSelectChapter={props.onSelectChapter}
          onSendChapterToSynthesize={(id) => {
            props.onSelectChapter(id);
            props.onProceedToSynthesize();
          }}
        />
      </div>

      <div className="flex flex-col gap-6">
        <Card>
          <Tabs value={modeTab} onValueChange={(v) => setModeTab(v as 'in-app' | 'external')}>
            <CardHeader className="border-b pb-4 space-y-3">
              <TabsList className="w-full h-9">
                <TabsTrigger value="in-app" className="flex-1">站内 AI 改写</TabsTrigger>
                <TabsTrigger value="external" className="flex-1">外部 AI 整包 / 导入</TabsTrigger>
              </TabsList>

              <div className="space-y-1.5">
                <Label htmlFor="chapter-target-select" className="text-xs">
                  每集目标收听时长（长视频自动拆成多集）
                </Label>
                <Select
                  value={String(chapterTargetMinutes)}
                  onValueChange={(v) => v && props.onChangeChapterTargetMinutes(Number(v) as ChapterTargetMinutes)}
                >
                  <SelectTrigger id="chapter-target-select" aria-label="每集目标收听时长" className="w-full h-9 text-xs">
                    <SelectValue>{CHAPTER_TARGET_OPTIONS[chapterTargetMinutes].label}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {([10, 20, 30] as ChapterTargetMinutes[]).map((m) => (
                      <SelectItem key={m} value={String(m)}>{CHAPTER_TARGET_OPTIONS[m].label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-muted-foreground">
                  {CHAPTER_TARGET_OPTIONS[chapterTargetMinutes].rangeLabel}
                  {chapterTargetMinutes === 30 ? '；外部 AI 会分上半与下半两轮续写并自动合并。' : ''}
                </p>
              </div>
            </CardHeader>

            <TabsContent value="in-app" className="m-0">
              <InAppRewritePanel
                podcastMode={podcastMode}
                rewriteModel={props.rewriteModel}
                enableSearch={props.enableSearch}
                customPromptNote={customPromptNote}
                hasGeminiPaidKey={props.hasGeminiPaidKey}
                hasExistingSegments={segments.length > 0}
                generating={generating}
                rewriteDisabledReason={rewriteDisabledReason}
                onChangePodcastMode={props.onChangePodcastMode}
                onChangeRewriteModel={props.onChangeRewriteModel}
                onChangeEnableSearch={props.onChangeEnableSearch}
                onChangeCustomNote={props.onChangeCustomNote}
                onOptimize={() => void handleInAppOptimize()}
                onOpenKeysView={props.onOpenKeysView}
              />
            </TabsContent>

            <TabsContent value="external" className="m-0">
              <ExternalAiPanel
                jobId={props.jobId}
                sourceTranscript={sourceTranscript}
                videoTitle={videoTitle}
                videoAuthor={props.videoAuthor}
                videoDescription={videoDescription}
                durationSec={props.durationSec}
                podcastMode={podcastMode}
                targetChapterMinutes={chapterTargetMinutes}
                ttsEngine={engineSettings.ttsEngine}
                customNote={customPromptNote}
                voiceCount={Math.max(1, voiceNames.length)}
                voiceNames={voiceNames}
                hasScript={segments.length > 0}
                assembledPrompt={assembledPrompt}
                pasteNotice={pasteNotice}
                onApplyMarkdown={applyParsedMarkdown}
                onSetPasteNotice={setPasteNotice}
              />
            </TabsContent>
          </Tabs>
        </Card>

        <ScriptEditorCard
          podcastTitle={podcastTitle}
          outline={props.outline}
          segments={segments}
          uniqueSpeakers={uniqueSpeakers}
          totalScriptChars={totalScriptChars}
          copiedScriptText={copiedScriptText}
          onCopyTaggedScript={() => void handleCopyTaggedScript()}
          onProceedToSynthesize={props.onProceedToSynthesize}
          onChangePodcastTitle={props.onChangePodcastTitle}
          onChangeSegments={props.onChangeSegments}
        />
      </div>
    </div>
  );
}
