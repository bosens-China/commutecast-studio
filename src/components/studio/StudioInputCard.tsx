import { useMemo, useState } from 'react';
import {
  AlertCircle,
  FileAudio,
  Loader2,
  PenLine,
  SlidersHorizontal,
  Sparkles,
  Subtitles,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import type {
  ChapterTargetMinutes,
  CookiesBrowser,
  EngineSettings,
  ExperimentResult,
  PodcastMode,
  VideoMeta,
} from '../../types';
import { parseBatchInput } from '../../utils/batchQueue';
import { extractYouTubeVideoId } from '../../utils/podcastPipeline';
import { DirectTextTab } from '../extract/DirectTextTab';
import { StudioMediaTab } from './StudioMediaTab';
import { StudioQuickPrefs } from './StudioQuickPrefs';

type StudioInputTab = 'youtube' | 'media' | 'text';

export interface StudioInputCardProps {
  videoUrl: string;
  existingActiveVideoIds: Set<string>;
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
  onChangeChapterTargetMinutes: (minutes: ChapterTargetMinutes) => void;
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
}

export function StudioInputCard(props: StudioInputCardProps) {
  const {
    videoUrl,
    existingActiveVideoIds,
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
  const [youtubeInput, setYoutubeInput] = useState(videoUrl);
  const [prevVideoUrl, setPrevVideoUrl] = useState(videoUrl);
  const [busyExtract, setBusyExtract] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  if (videoUrl !== prevVideoUrl) {
    setPrevVideoUrl(videoUrl);
    setYoutubeInput(videoUrl);
  }

  const parsedUrls = useMemo(
    () => parseBatchInput(youtubeInput, existingActiveVideoIds),
    [youtubeInput, existingActiveVideoIds]
  );

  const singleExtractUrl = useMemo(() => {
    const first = parsedUrls.validItems[0]?.url;
    if (first) return first;
    const raw = youtubeInput.trim();
    return extractYouTubeVideoId(raw) ? raw : '';
  }, [parsedUrls.validItems, youtubeInput]);

  const geminiReady = !rewriteDisabledReason;
  const ttsReady = !synthesizeDisabledReason;
  const asrReady = !asrDisabledReason;
  const youtubeAutoReady = geminiReady && ttsReady;
  const audioAutoReady = asrReady && geminiReady && ttsReady;

  const handleYouTubeAutoEnqueue = () => {
    setErrorMsg(null);
    setNoticeMsg(null);
    if (parsedUrls.validItems.length === 0) {
      return setErrorMsg(
        parsedUrls.duplicateCount > 0
          ? '链接已在后台队列中执行，无需重复添加。'
          : '请粘贴 1 条或多条有效的 YouTube 视频链接（每行一条）。'
      );
    }
    const urls = parsedUrls.validItems.map((i) => i.url);
    props.onEnqueueYouTubeUrls(urls);
    setYoutubeInput('');
    setNoticeMsg(`已加入 ${urls.length} 条任务，后台正在静默生成，你可以自由浏览其他页面。`);
  };

  const handleYouTubeExtractFineTune = async () => {
    setErrorMsg(null);
    setNoticeMsg(null);
    if (!singleExtractUrl) {
      return setErrorMsg('请先粘贴 1 条有效的 YouTube 视频链接用于提取字幕。');
    }
    setBusyExtract(true);
    try {
      const res = await fetch('/api/youtube/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: singleExtractUrl,
          windowMinutes,
          cookiesBrowser: cookiesBrowser === 'none' ? undefined : cookiesBrowser,
        }),
      });
      const data = await res.json();
      if (!res.ok) return setErrorMsg(data.error || '字幕提取失败，请检查链接。');
      if (!data.hasCaptions) {
        return setErrorMsg(data.reason || '未获取到公开字幕，可切换到「上传音视频」处理。');
      }
      props.onChangeUrl(singleExtractUrl);
      props.onExtractedForFineTune({
        meta: data.meta ?? null,
        source: 'captions',
        goToStep: geminiReady ? 1 : 2,
        result: {
          method: 'captions',
          engineLabel:
            data.sourceEngine ||
            (data.isAutoGenerated
              ? `YouTube 自动字幕 (${data.language || 'auto'})`
              : `YouTube 人工字幕 (${data.language || 'manual'})`),
          elapsedMs: data.elapsedMs,
          rawText: data.rawText,
          timestampedText: data.timestampedText,
          charCount: data.charCount,
          detectedSpeakers: data.detectedSpeakers || 1,
          language: data.language,
          tracks: data.tracks,
          jobId: data.jobId,
          windows: data.windows,
          lines: data.lines,
          durationSec: data.meta?.durationSec,
          sourceNote: `YouTube 提取 · ${data.selectedTrackName || data.language}`,
        },
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '网络请求异常，请重试。');
    } finally {
      setBusyExtract(false);
    }
  };

  return (
    <Card className="overflow-hidden">
      <Tabs
        value={inputTab}
        onValueChange={(v) => {
          setInputTab(v as StudioInputTab);
          setErrorMsg(null);
          setNoticeMsg(null);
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
          <CardContent className="px-4 sm:px-6 py-5 space-y-3">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="studio-youtube-input">YouTube 视频链接（支持单条或多行批量）</Label>
                {youtubeInput.trim() && (
                  <Badge variant="secondary" className="font-mono tabular-nums">
                    识别 {parsedUrls.validItems.length} 条
                    {parsedUrls.duplicateCount > 0
                      ? ` · 跳过重复 ${parsedUrls.duplicateCount}`
                      : ''}
                  </Badge>
                )}
              </div>
              <Textarea
                id="studio-youtube-input"
                value={youtubeInput}
                onChange={(e) => {
                  setYoutubeInput(e.target.value);
                  props.onChangeUrl(e.target.value.split('\n')[0]?.trim() || '');
                  setErrorMsg(null);
                  setNoticeMsg(null);
                }}
                rows={3}
                placeholder={
                  'https://www.youtube.com/watch?v=...\n支持每行粘贴一条链接，后台自动按顺序静默生成中文播客'
                }
                className="field-sizing-fixed max-h-36 overflow-y-auto text-sm"
              />
            </div>

            {errorMsg && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" aria-hidden="true" />
                <AlertDescription className="text-xs">{errorMsg}</AlertDescription>
              </Alert>
            )}
            {noticeMsg && (
              <Alert>
                <Sparkles className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                <AlertDescription className="text-xs">{noticeMsg}</AlertDescription>
              </Alert>
            )}
          </CardContent>

          <StudioQuickPrefs
            podcastMode={podcastMode}
            chapterTargetMinutes={chapterTargetMinutes}
            customPromptNote={customPromptNote}
            onChangePodcastMode={props.onChangePodcastMode}
            onChangeChapterTargetMinutes={props.onChangeChapterTargetMinutes}
            onChangeCustomNote={props.onChangeCustomNote}
          />

          <CardFooter className="px-4 sm:px-6 flex-wrap justify-between gap-2.5 border-t border-border pt-4">
            <span className="text-xs text-muted-foreground">
              {youtubeAutoReady ? (
                '自动缓存封面、翻译中文标题并内嵌 ID3 标签'
              ) : (
                <>
                  未就绪（{rewriteDisabledReason ? '缺 Gemini Key' : '缺 TTS 配置'}）·{' '}
                  <button
                    type="button"
                    onClick={() => props.onOpenSettings(rewriteDisabledReason ? 'keys' : 'engines')}
                    className="underline underline-offset-2 text-foreground"
                  >
                    去设置
                  </button>
                </>
              )}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {youtubeAutoReady ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busyExtract || !singleExtractUrl}
                    onClick={() => void handleYouTubeExtractFineTune()}
                  >
                    {busyExtract ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    提取字幕精调
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={parsedUrls.validItems.length === 0}
                    onClick={handleYouTubeAutoEnqueue}
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    一键后台生成
                    {parsedUrls.validItems.length > 1
                      ? `（${parsedUrls.validItems.length} 条）`
                      : ''}
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  disabled={busyExtract || !singleExtractUrl}
                  onClick={() => void handleYouTubeExtractFineTune()}
                >
                  {busyExtract ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  提取字幕（复制给外部 AI）
                </Button>
              )}
            </div>
          </CardFooter>
        </TabsContent>

        <TabsContent value="media" className="m-0">
          <StudioMediaTab
            podcastMode={podcastMode}
            chapterTargetMinutes={chapterTargetMinutes}
            customPromptNote={customPromptNote}
            windowMinutes={windowMinutes}
            engineSettings={engineSettings}
            asrDisabledReason={asrDisabledReason}
            audioAutoReady={audioAutoReady}
            onChangePodcastMode={props.onChangePodcastMode}
            onChangeChapterTargetMinutes={props.onChangeChapterTargetMinutes}
            onChangeCustomNote={props.onChangeCustomNote}
            onEnqueueAudioTask={props.onEnqueueAudioTask}
            onExtractedForFineTune={props.onExtractedForFineTune}
          />
        </TabsContent>

        <TabsContent value="text" className="m-0">
          <StudioQuickPrefs
            podcastMode={podcastMode}
            chapterTargetMinutes={chapterTargetMinutes}
            customPromptNote={customPromptNote}
            onChangePodcastMode={props.onChangePodcastMode}
            onChangeChapterTargetMinutes={props.onChangeChapterTargetMinutes}
            onChangeCustomNote={props.onChangeCustomNote}
          />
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
              setNoticeMsg('已提交后台文本播客生成任务，下方可查看实时进度。');
            }}
          />
        </TabsContent>
      </Tabs>
    </Card>
  );
}
