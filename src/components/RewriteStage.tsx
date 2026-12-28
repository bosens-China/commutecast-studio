import { useMemo, useRef, useState } from 'react';
import { AlertCircle, Info, Loader2, Sparkles } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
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
  PODCAST_MODE_LABELS,
  buildSkillPromptPackage,
  extractUniqueSpeakers,
  formatScriptAsTaggedText,
  parseChapterPodcastScript,
} from '../utils/podcastPipeline';
import { ActionTooltip } from './ui/action-tooltip';
import { ChapterSelectorList } from './rewrite/ChapterSelectorList';
import { ExternalAiPanel } from './rewrite/ExternalAiPanel';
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

const MODEL_OPTIONS: Array<{ value: RewriteModel; label: string }> = [
  { value: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite（快且省 · 默认）' },
  { value: 'gemini-helium', label: 'gemini-helium（高质量改写）' },
];

export function RewriteStage(props: RewriteStageProps) {
  const {
    sourceTranscript,
    jobId,
    videoTitle,
    videoAuthor,
    videoDescription,
    durationSec,
    sourceDetectedSpeakers,
    selectedPresetId,
    podcastMode,
    chapterTargetMinutes,
    rewriteModel,
    enableSearch,
    customPromptNote,
    podcastTitle,
    modeReason,
    qualityReport,
    outline,
    segments,
    chapters,
    activeChapterId,
    engineSettings,
    voiceNames,
    hasGeminiPaidKey,
    localFallbackIsSingleDefault = false,
    rewriteDisabledReason,
  } = props;

  const chapterListRef = useRef<HTMLDivElement | null>(null);
  const [modeTab, setModeTab] = useState<'in-app' | 'external'>(
    rewriteDisabledReason ? 'external' : 'in-app'
  );
  const [showQualityDetails, setShowQualityDetails] = useState(false);
  const [copiedScriptText, setCopiedScriptText] = useState(false);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [searchInfo, setSearchInfo] = useState<string | null>(null);

  const hasSingleDefaultLocalVoice =
    engineSettings.ttsEngine === 'local' && localFallbackIsSingleDefault;

  const assembledPrompt = useMemo(
    () =>
      buildSkillPromptPackage({
        transcript: sourceTranscript,
        videoTitle,
        videoAuthor,
        videoDescription,
        durationSec,
        mode: podcastMode,
        targetChapterMinutes: chapterTargetMinutes,
        engineHint: engineSettings.ttsEngine,
        allowCustomVoiceProposal: engineSettings.ttsEngine !== 'gemini',
        customNote: customPromptNote,
        availableVoiceCount: Math.max(1, voiceNames.length),
        voicePersonas: voiceNames.map((name) => ({ name })),
      }),
    [sourceTranscript, videoTitle, videoAuthor, videoDescription, durationSec, podcastMode, chapterTargetMinutes, engineSettings.ttsEngine, customPromptNote, voiceNames]
  );

  const totalScriptChars = useMemo(() => segments.reduce((sum, s) => sum + s.text.length, 0), [segments]);
  const uniqueSpeakers = useMemo(() => extractUniqueSpeakers(segments), [segments]);

  const applyParsedMarkdown = (raw: string) => {
    const doc = parseChapterPodcastScript(raw);
    if (doc.chapters.length === 0) {
      setPasteNotice('未识别到有效台词段落，请确保内容非空。');
      return;
    }
    const first = doc.chapters[0];
    const resolvedTitle = doc.podcastTitle || podcastTitle.trim() || videoTitle.trim() || '晨途精选播客';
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
      const res = await fetch('/api/script/optimize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: sourceTranscript,
          presetId: selectedPresetId,
          mode: podcastMode,
          targetChapterMinutes: chapterTargetMinutes,
          model: rewriteModel,
          enableSearch,
          customNote: customPromptNote,
          videoTitle,
          videoDescription,
          durationSec,
          sourceDetectedSpeakers,
          ttsEngine: engineSettings.ttsEngine,
          voiceCount: Math.max(1, voiceNames.length),
          voices: voiceNames,
          jobId,
        }),
      });
      const data = await res.json();
      if (!res.ok) return setGenerateError(data.error || '站内 AI 改写失败，请重试。');

      const meta = {
        modeReason: typeof data.modeReason === 'string' ? data.modeReason : undefined,
        qualityReport: data.qualityReport as RewriteQualityReport | undefined,
        cast: Array.isArray(data.cast) ? (data.cast as PodcastCastMember[]) : undefined,
      };

      if (Array.isArray(data.chapters) && data.chapters.length > 0) {
        const mappedChapters: PodcastChapter[] = data.chapters.map(
          (ch: {
            id?: string;
            index?: number;
            title?: string;
            timeRange?: string;
            format?: string;
            outline?: string[];
            roleHints?: Record<string, string>;
            segments?: ScriptSegment[];
          }, idx: number) => ({
            id: ch.id || `ch-${idx + 1}`,
            index: ch.index ?? idx + 1,
            title: ch.title || `章节 ${idx + 1}`,
            timeRange: ch.timeRange,
            format: ch.format,
            outline: Array.isArray(ch.outline) ? ch.outline : [],
            roleHints: ch.roleHints
              ? Object.entries(ch.roleHints).map(([speaker, style]) => ({ speaker, style }))
              : [],
            segments: Array.isArray(ch.segments) ? ch.segments : [],
          })
        );
        props.onApplyChapters(data.title || videoTitle || '晨途精选播客', mappedChapters, mappedChapters[0].id, meta);
      } else if (typeof data.markdown === 'string' && data.markdown.trim()) {
        const doc = parseChapterPodcastScript(data.markdown);
        if (doc.chapters.length > 0) {
          props.onApplyChapters(doc.podcastTitle || data.title || videoTitle || '晨途精选播客', doc.chapters, doc.chapters[0].id, {
            modeReason: meta.modeReason || doc.modeReason,
            qualityReport: meta.qualityReport,
            cast: meta.cast || doc.cast,
          });
        }
      } else {
        const fallbackSegments: ScriptSegment[] = Array.isArray(data.segments) ? data.segments : [];
        const singleChapter: PodcastChapter = {
          id: 'ch-1',
          index: 1,
          title: data.title || videoTitle || '晨途精选播客',
          format: PODCAST_MODE_LABELS[podcastMode].label,
          outline: Array.isArray(data.outline) ? data.outline : [],
          roleHints: [],
          segments: fallbackSegments,
        };
        props.onApplyChapters(singleChapter.title, [singleChapter], singleChapter.id, meta);
      }
      window.setTimeout(() => {
        chapterListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 0);

      if (data.searchGrounded) {
        setSearchInfo(`已使用 ${data.modelUsed || rewriteModel} 并开启联网核实人名与专有名词`);
      } else if (data.modelUsed) {
        setSearchInfo(`已使用 ${data.modelUsed} 完成改写`);
      }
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
            <p className="text-sm text-muted-foreground max-w-md mx-auto">请先在第 1 步提取字幕、转写音视频或输入文本。</p>
          </div>
          <Button type="button" onClick={props.onBackToExtract}>返回第一步准备素材</Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">02. AI 车载播客改写</h1>
        <p className="text-sm text-muted-foreground">
          支持站内 Gemini 改写与外部 AI 多章节稿件导入，点击任意章节即可送入语音合成。
        </p>
      </div>

      {hasSingleDefaultLocalVoice && podcastMode !== 'solo' && (
        <Alert>
          <Info className="h-4 w-4" aria-hidden="true" />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span>检测到当前本地 TTS 仅配置了 1 个默认音色，建议先用「单人电台精讲」模式获得最稳听感。</span>
            <Button type="button" variant="outline" size="xs" onClick={() => props.onChangePodcastMode('solo')}>
              切换为单人精讲
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {generateError && <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertDescription>{generateError}</AlertDescription></Alert>}
      {(searchInfo || modeReason || qualityReport) && (
        <Alert>
          <Sparkles className="h-4 w-4 text-emerald-600" />
          <AlertDescription className="text-xs space-y-2 w-full">
            <div className="flex flex-wrap items-center gap-2">
              {qualityReport && (
                <span
                  className={`rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${
                    qualityReport.passed
                      ? 'border-emerald-600/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 dark:bg-emerald-500/15'
                      : 'border-amber-600/30 bg-amber-500/10 text-amber-800 dark:text-amber-300 dark:bg-amber-500/15'
                  }`}
                >
                  {qualityReport.passed
                    ? qualityReport.attempts <= 1
                      ? '质检通过 · 1 轮直出'
                      : `经 ${qualityReport.attempts - 1} 轮自动修复通过`
                    : `已修复 ${qualityReport.attempts - 1} 轮（剩余 ${qualityReport.remainingIssues.length} 项提示）`}
                </span>
              )}
              {modeReason && <span>形式依据：{modeReason}</span>}
              {searchInfo && <span className="text-muted-foreground">· {searchInfo}</span>}
              {qualityReport && qualityReport.remainingIssues.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowQualityDetails((v) => !v)}
                  className="underline underline-offset-2 text-amber-800 dark:text-amber-300 font-medium"
                >
                  {showQualityDetails ? '收起提示详情' : '查看提示详情'}
                </button>
              )}
            </div>
            {showQualityDetails && qualityReport && qualityReport.remainingIssues.length > 0 && (
              <ul className="list-disc list-inside space-y-1 text-amber-900 dark:text-amber-200 bg-amber-500/10 dark:bg-amber-500/15 rounded-md px-3 py-2">
                {qualityReport.remainingIssues.map((issue, idx) => (
                  <li key={`${issue.rule}-${idx}`}>{issue.message}</li>
                ))}
              </ul>
            )}
          </AlertDescription>
        </Alert>
      )}

      <div ref={chapterListRef}>
        <ChapterSelectorList
          chapters={chapters}
          activeChapterId={activeChapterId}
          onSelectChapter={props.onSelectChapter}
          onSendChapterToSynthesize={(id) => {
            props.onSelectChapter(id);
            props.onProceedToSynthesize();
          }}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-5">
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
                <p className="text-[11px] text-muted-foreground">
                  {CHAPTER_TARGET_OPTIONS[chapterTargetMinutes].rangeLabel}
                  {chapterTargetMinutes === 30 ? '；外部 AI 会分上半与下半两轮续写并自动合并。' : ''}
                </p>
              </div>
            </CardHeader>

            <TabsContent value="in-app" className="m-0">
              <CardContent className="py-5 space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="podcast-mode-select">播客形式</Label>
                  <Select value={podcastMode} onValueChange={(v) => v && props.onChangePodcastMode(v as PodcastMode)}>
                    <SelectTrigger id="podcast-mode-select" aria-label="播客形式" className="w-full h-9">
                      <SelectValue>{PODCAST_MODE_LABELS[podcastMode].label}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(PODCAST_MODE_LABELS) as PodcastMode[]).map((key) => (
                        <SelectItem key={key} value={key}>{PODCAST_MODE_LABELS[key].label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">{PODCAST_MODE_LABELS[podcastMode].description}</p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="rewrite-model-select">内置改写模型</Label>
                  <Select value={rewriteModel} onValueChange={(v) => v && props.onChangeRewriteModel(v as RewriteModel)}>
                    <SelectTrigger id="rewrite-model-select" aria-label="内置改写模型" className="w-full h-9 text-xs">
                      <SelectValue>{MODEL_OPTIONS.find((m) => m.value === rewriteModel)?.label}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {MODEL_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <label
                  className={`flex items-start gap-2.5 rounded-md border border-border bg-muted/30 p-3 ${
                    hasGeminiPaidKey ? 'cursor-pointer' : 'opacity-80'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={hasGeminiPaidKey && enableSearch}
                    disabled={!hasGeminiPaidKey}
                    onChange={(e) => props.onChangeEnableSearch(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-foreground disabled:cursor-not-allowed"
                  />
                  <div className="space-y-1 text-xs flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-medium text-foreground">
                        联网核实人名与专有名词
                      </span>
                      <span
                        className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${
                          hasGeminiPaidKey
                            ? 'border-blue-600/30 bg-blue-500/10 text-blue-700 dark:text-blue-400'
                            : 'border-border bg-background text-muted-foreground'
                        }`}
                      >
                        {hasGeminiPaidKey ? '付费 Key 已就绪' : '需付费 Key'}
                      </span>
                    </div>
                    <p className="text-muted-foreground leading-relaxed">
                      {hasGeminiPaidKey ? (
                        '开启后将走付费兜底通道（每月赠送 5,000 次免费搜索）。'
                      ) : (
                        <>
                          联网核实仅限付费通道可用（当前未配置付费 Key）。{' '}
                          <button
                            type="button"
                            onClick={props.onOpenKeysView}
                            className="underline underline-offset-2 text-foreground"
                          >
                            去配置付费 Key
                          </button>
                        </>
                      )}
                    </p>
                  </div>
                </label>

                <div className="space-y-1.5">
                  <Label htmlFor="custom-prompt-note">补充要求（可选）</Label>
                  <Input id="custom-prompt-note" value={customPromptNote} onChange={(e) => props.onChangeCustomNote(e.target.value)} placeholder="例如：多保留数据对比、语速偏轻松" className="h-9" />
                </div>
              </CardContent>

              <CardFooter className="flex-col items-stretch gap-2">
                <ActionTooltip tip={rewriteDisabledReason} className="w-full">
                  <Button
                    type="button"
                    variant={segments.length > 0 ? 'outline' : 'default'}
                    onClick={() => void handleInAppOptimize()}
                    disabled={generating || Boolean(rewriteDisabledReason)}
                    className="w-full h-9"
                  >
                    {generating ? <><Loader2 className="h-4 w-4 animate-spin" />正在生成播客稿...</> : <><Sparkles className="h-4 w-4" />站内 AI 一键生成</>}
                  </Button>
                </ActionTooltip>
                {rewriteDisabledReason && (
                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span className="truncate">未配置 Gemini Key，可改用外部 AI</span>
                    <button
                      type="button"
                      onClick={props.onOpenKeysView}
                      className="underline underline-offset-2 text-foreground shrink-0"
                    >
                      去配置密钥
                    </button>
                  </div>
                )}
              </CardFooter>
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
          outline={outline}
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
