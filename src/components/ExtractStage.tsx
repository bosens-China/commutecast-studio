import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Cookie,
  FileAudio,
  FlaskConical,
  Link2,
  Loader2,
  PenLine,
  Subtitles,
  Upload,
} from 'lucide-react';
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
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import type {
  ChapterTargetMinutes,
  CookiesBrowser,
  DownloadProgressPayload,
  EngineSettings,
  ExperimentResult,
  ExtractionMethod,
  JobChunkPayload,
  JobProgressPayload,
  PodcastMode,
  TranscriptWindow,
  VideoMeta,
} from '../types';
import {
  formatTimestamp,
  isValidYouTubeUrl,
  splitTranscriptIntoWindows,
} from '../utils/podcastPipeline';
import { sharedWsClient } from '../utils/wsClient';
import { ActionTooltip } from './ui/action-tooltip';
import { DirectTextTab } from './extract/DirectTextTab';
import { LiveProgressPanel } from './extract/LiveProgressPanel';
import { SourceComparisonAndPreview } from './extract/SourceComparisonAndPreview';
import { WindowPreviewList } from './extract/WindowPreviewList';

interface ExtractStageProps {
  videoUrl: string;
  videoMeta: VideoMeta | null;
  experimentA: ExperimentResult | null;
  experimentB: ExperimentResult | null;
  directText: ExperimentResult | null;
  activeSource: ExtractionMethod | null;
  engineSettings: EngineSettings;
  windowMinutes: number;
  cookiesBrowser: CookiesBrowser;
  podcastMode: PodcastMode;
  targetChapterMinutes: ChapterTargetMinutes;
  customNote: string;
  voiceNames: string[];
  asrDisabledReason: string | null;
  onChangeUrl: (url: string) => void;
  onChangeWindowMinutes: (mins: number) => void;
  onChangeCookiesBrowser: (browser: CookiesBrowser) => void;
  onUpdateVideoMeta: (meta: VideoMeta | null) => void;
  onUpdateVideoDescription: (description: string) => void;
  onSetExperimentA: (res: ExperimentResult) => void;
  onSetExperimentB: (res: ExperimentResult) => void;
  onSetDirectText: (res: ExperimentResult, title?: string) => void;
  onDirectTextToSynthesize: (rawText: string, title?: string) => void;
  onSelectActiveSource: (method: ExtractionMethod) => void;
  onLoadSample: () => void;
  onProceedToRewrite: () => void;
  onOpenEngineSettings: () => void;
}

type InputTab = 'media' | 'text' | 'youtube';

const COOKIE_OPTIONS: Array<{ value: CookiesBrowser; label: string }> = [
  { value: 'none', label: '不使用 Cookie（默认公开视频）' },
  { value: 'chrome', label: 'Chrome 浏览器' },
  { value: 'safari', label: 'Safari 浏览器' },
  { value: 'edge', label: 'Edge 浏览器' },
  { value: 'firefox', label: 'Firefox 浏览器' },
  { value: 'arc', label: 'Arc 浏览器' },
];

export function ExtractStage(props: ExtractStageProps) {
  const {
    videoUrl,
    videoMeta,
    experimentA,
    experimentB,
    directText,
    activeSource,
    engineSettings,
    windowMinutes,
    cookiesBrowser,
    podcastMode,
    targetChapterMinutes,
    customNote,
    voiceNames,
    asrDisabledReason,
  } = props;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [inputTab, setInputTab] = useState<InputTab>('youtube');
  const [loadingA, setLoadingA] = useState(false);
  const [errorA, setErrorA] = useState<string | null>(null);
  const [noticeA, setNoticeA] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(cookiesBrowser !== 'none');
  const [showCookiePicker, setShowCookiePicker] = useState(cookiesBrowser !== 'none');

  const [loadingB, setLoadingB] = useState(false);
  const [errorB, setErrorB] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  const [liveProgress, setLiveProgress] = useState<JobProgressPayload | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgressPayload | null>(null);
  const [liveChunks, setLiveChunks] = useState<JobChunkPayload[]>([]);

  useEffect(() => {
    const unsubscribe = sharedWsClient.subscribe((msg) => {
      if (msg.type === 'job:progress') {
        setLiveProgress(msg.payload as unknown as JobProgressPayload);
      } else if (msg.type === 'download:progress' || msg.type === 'download:status') {
        const dp = msg.payload as unknown as DownloadProgressPayload;
        if (dp.kind === 'yt-dlp') setDownloadProgress(dp);
      } else if (msg.type === 'job:chunk') {
        const chunk = msg.payload as unknown as JobChunkPayload;
        setLiveChunks((prev) => {
          const exists = prev.findIndex((c) => c.chunkIndex === chunk.chunkIndex);
          if (exists >= 0) {
            const copy = [...prev];
            copy[exists] = chunk;
            return copy;
          }
          return [...prev, chunk].sort((a, b) => a.chunkIndex - b.chunkIndex);
        });
      }
    });
    return unsubscribe;
  }, []);

  const activeResult =
    activeSource === 'captions'
      ? experimentA
      : activeSource === 'asr'
        ? experimentB
        : activeSource === 'text'
          ? directText
          : (experimentA ?? experimentB ?? directText);

  const derivedWindows: TranscriptWindow[] = useMemo(() => {
    if (!activeResult) return [];
    if (activeResult.windows && activeResult.windows.length > 0) return activeResult.windows;
    if (activeResult.lines && activeResult.lines.length > 0) {
      return splitTranscriptIntoWindows(activeResult.lines, windowMinutes);
    }
    return [];
  }, [activeResult, windowMinutes]);

  const availableSources = [
    { label: '本地音视频转写', res: experimentB, key: 'asr' as const },
    { label: '直接输入文本', res: directText, key: 'text' as const },
    { label: 'YouTube 字幕抓取', res: experimentA, key: 'captions' as const },
  ].filter((row): row is { label: string; res: ExperimentResult; key: ExtractionMethod } =>
    Boolean(row.res)
  );

  const handleRunYouTubeExtract = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setErrorA(null);
    setNoticeA(null);
    if (!videoUrl.trim()) return setErrorA('请先粘贴一个 YouTube 视频链接。');
    if (!isValidYouTubeUrl(videoUrl)) return setErrorA('链接格式无效：仅支持官方 youtube.com 或 youtu.be 视频链接。');

    setLoadingA(true);
    setLiveChunks([]);
    setLiveProgress({ stage: 'extracting', progressPct: 5, message: '正在连接 YouTube 提取完整字幕...' });
    try {
      const res = await fetch('/api/youtube/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: videoUrl.trim(),
          windowMinutes,
          cookiesBrowser: cookiesBrowser === 'none' ? undefined : cookiesBrowser,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.needsCookiesHint) {
          setShowAdvanced(true);
          setShowCookiePicker(true);
        }
        setErrorA(data.error || '字幕与简介抓取失败，请检查链接。');
        return;
      }
      if (data.meta) props.onUpdateVideoMeta(data.meta);
      if (data.needsCookiesHint) {
        setShowAdvanced(true);
        setShowCookiePicker(true);
      }
      if (!data.hasCaptions) {
        setNoticeA(
          `${data.reason || '未能获取到公开字幕，可切换到「上传音视频」或开启浏览器 Cookie 重试。'}${data.meta?.description ? '（已抓取视频简介）' : ''}`
        );
        return;
      }
      props.onSetExperimentA({
        method: 'captions',
        engineLabel: data.sourceEngine || (data.isAutoGenerated ? `YouTube 自动字幕 (${data.language || 'auto'})` : `YouTube 人工字幕 (${data.language || 'manual'})`),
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
        sourceNote: `YouTube 提取 · ${data.selectedTrackName || data.language}${data.windows?.length ? ` · ${data.windows.length} 段原文` : ''}`,
      });
      setLiveProgress(null);
    } catch (err) {
      setErrorA(err instanceof Error ? err.message : '网络请求异常，请重试。');
    } finally {
      setLoadingA(false);
    }
  };

  const handleRunMediaAsr = async () => {
    setErrorB(null);
    if (!selectedFile) return setErrorB('请先选择一个本地视频或音频文件。');

    setLoadingB(true);
    setLiveChunks([]);
    setLiveProgress({ stage: 'splitting', progressPct: 5, message: `正在流式上传「${selectedFile.name}」至本机任务目录...` });
    try {
      const form = new FormData();
      form.append('file', selectedFile);
      form.append('asrMode', engineSettings.asrMode);
      form.append('windowMinutes', String(windowMinutes));
      form.append('title', selectedFile.name.replace(/\.[^.]+$/, ''));
      if (engineSettings.asrMode === 'local') {
        form.append('asrLocalBaseUrl', engineSettings.asrLocalBaseUrl);
        form.append('asrLocalModel', engineSettings.asrLocalModel);
      }

      const res = await fetch('/api/audio/extract', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) return setErrorB(data.error || '音视频流式提取失败');

      props.onSetExperimentB({
        method: 'asr',
        engineLabel: data.engineLabel || (engineSettings.asrMode === 'local' ? `本地 ${engineSettings.asrLocalModel}` : '云端 Gemini 3.5 Transcribe'),
        elapsedMs: data.elapsedMs,
        rawText: data.rawText,
        timestampedText: data.timestampedText,
        charCount: data.charCount,
        detectedSpeakers: data.detectedSpeakers || 1,
        jobId: data.jobId,
        windows: data.windows,
        durationSec: data.durationSec,
        sourceNote: data.sourceNote || `流式转写 · 文件：${selectedFile.name}`,
      });
      setLiveProgress(null);
    } catch (err) {
      setErrorB(err instanceof Error ? err.message : '音视频转写异常');
    } finally {
      setLoadingB(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold tracking-tight">素材输入与提取</h2>
          <p className="text-sm text-muted-foreground">
            支持 10 小时级 YouTube 完整字幕抓取、无上限流式音视频转写，或直接粘贴文本。
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => { setErrorA(null); setNoticeA(null); setErrorB(null); props.onLoadSample(); setInputTab('youtube'); }}>
          <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
          加载三人圆桌示例体验
        </Button>
      </div>

      <Card>
        <Tabs value={inputTab} onValueChange={(v) => setInputTab(v as InputTab)}>
          <CardHeader className="border-b pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <TabsList className="grid h-9 w-full sm:w-auto sm:inline-flex grid-cols-3">
              <TabsTrigger value="youtube" className="px-2 sm:px-3 text-xs sm:text-sm">
                <Subtitles className="h-3.5 w-3.5 shrink-0" />
                <span className="sm:hidden truncate">YouTube</span>
                <span className="hidden sm:inline">YouTube 完整抓取</span>
              </TabsTrigger>
              <TabsTrigger value="media" className="px-2 sm:px-3 text-xs sm:text-sm">
                <FileAudio className="h-3.5 w-3.5 shrink-0" />
                <span className="sm:hidden truncate">音视频</span>
                <span className="hidden sm:inline">上传视频 / 音频</span>
              </TabsTrigger>
              <TabsTrigger value="text" className="px-2 sm:px-3 text-xs sm:text-sm">
                <PenLine className="h-3.5 w-3.5 shrink-0" />
                <span className="sm:hidden truncate">文本</span>
                <span className="hidden sm:inline">直接输入文本</span>
              </TabsTrigger>
            </TabsList>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground self-end sm:self-auto"
              onClick={() => setShowAdvanced((v) => !v)}
            >
              {showAdvanced ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              高级选项
            </Button>
          </CardHeader>

          <TabsContent value="youtube" className="m-0">
            <CardContent className="py-5 space-y-4">
              <form onSubmit={handleRunYouTubeExtract} className="space-y-2">
                <Label htmlFor="youtube-url-input">YouTube 视频网页链接</Label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Link2 className="h-4 w-4 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <Input id="youtube-url-input" type="url" value={videoUrl} onChange={(e) => { props.onChangeUrl(e.target.value); setErrorA(null); setNoticeA(null); }} placeholder="https://www.youtube.com/watch?v=... 或 https://youtu.be/..." className="pl-8 h-9" />
                  </div>
                  <Button
                    type="submit"
                    variant={activeResult ? 'outline' : 'default'}
                    className="h-9"
                    disabled={loadingA}
                  >
                    {loadingA ? <><Loader2 className="h-4 w-4 animate-spin" />抓取中...</> : '提取字幕与简介'}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">公开视频免登录直接提取；超长大会回放自动保存并按句子边界分段。</p>
              </form>

              {(showAdvanced || showCookiePicker) && (
                <div className="rounded-md border border-border bg-muted/40 p-3 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs">
                      <Label htmlFor="window-minutes-select" className="text-muted-foreground whitespace-nowrap">原文分段时长</Label>
                      <Select value={String(windowMinutes)} onValueChange={(v) => v && props.onChangeWindowMinutes(Number(v))}>
                        <SelectTrigger id="window-minutes-select" className="h-8 w-32 text-xs">
                          <SelectValue>{windowMinutes} 分钟</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="30">30 分钟</SelectItem>
                          <SelectItem value="45">45 分钟（推荐）</SelectItem>
                          <SelectItem value="60">60 分钟</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="flex items-center gap-2 text-xs">
                      <Cookie className="h-3.5 w-3.5 text-muted-foreground" />
                      <Select value={cookiesBrowser} onValueChange={(v) => v && props.onChangeCookiesBrowser(v as CookiesBrowser)}>
                        <SelectTrigger className="h-8 w-52 text-xs">
                          <SelectValue>{COOKIE_OPTIONS.find((o) => o.value === cookiesBrowser)?.label}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {COOKIE_OPTIONS.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>
              )}

              {errorA && <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertDescription>{errorA}</AlertDescription></Alert>}
              {noticeA && <Alert><AlertCircle className="h-4 w-4" /><AlertDescription>{noticeA}</AlertDescription></Alert>}

              {videoMeta && (
                <>
                  <Separator />
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-sm font-medium text-foreground">{videoMeta.title}</span>
                      <div className="text-xs text-muted-foreground flex items-center gap-2">
                        <span>{videoMeta.author}</span>
                        {videoMeta.durationSec ? <span className="tabular-nums">· {formatTimestamp(videoMeta.durationSec)}</span> : null}
                      </div>
                    </div>
                    {showAdvanced && videoMeta.description !== undefined && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <Label htmlFor="video-description-context" className="text-xs">视频描述 / 简介（已自动附带给 AI 校正专有名词）</Label>
                          <span className="text-xs tabular-nums text-muted-foreground">{videoMeta.description.length} 字</span>
                        </div>
                        <Textarea id="video-description-context" value={videoMeta.description} onChange={(e) => props.onUpdateVideoDescription(e.target.value)} rows={3} className="text-xs leading-relaxed max-h-32 overflow-y-auto field-sizing-fixed" />
                      </div>
                    )}
                  </div>
                </>
              )}
            </CardContent>
          </TabsContent>

          <TabsContent value="media" className="m-0">
            <CardContent className="py-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>支持超大音视频直接上传，自动分段转文字并实时显示进度</span>
                <button type="button" onClick={props.onOpenEngineSettings} className="underline underline-offset-4 hover:text-foreground">
                  当前引擎：{engineSettings.asrMode === 'local' ? `本地 ${engineSettings.asrLocalModel}` : '云端 Gemini 3.5 Transcribe'}
                </button>
              </div>
              <input ref={fileInputRef} type="file" accept="audio/*,video/*,.mp3,.m4a,.wav,.webm,.ogg,.flac,.mp4,.mov,.mkv" onChange={(e) => { setSelectedFile(e.target.files?.[0] ?? null); setErrorB(null); }} className="sr-only" id="asr-audio-upload" />
              <label htmlFor="asr-audio-upload" className="flex flex-col items-center justify-center gap-2 min-h-[144px] px-4 py-6 rounded-lg border border-dashed border-border bg-muted/40 text-center hover:border-foreground/40 hover:bg-muted/60 cursor-pointer transition-colors">
                <Upload className="h-5 w-5 text-muted-foreground" />
                <div className="text-sm font-medium text-foreground max-w-full truncate">
                  {selectedFile ? `${selectedFile.name} (${(selectedFile.size / (1024 * 1024)).toFixed(2)} MB)` : '点击选择本地视频或音频文件'}
                </div>
                <div className="text-xs text-muted-foreground">无文件大小限制，转写结果会实时显示在下方</div>
              </label>
              {errorB && <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertDescription>{errorB}</AlertDescription></Alert>}
            </CardContent>
            <CardFooter className="flex-wrap justify-between gap-3">
              <span className="text-xs text-muted-foreground truncate">
                {asrDisabledReason || '切片临时缓存默认保留 7 天，可在引擎设置页一键清空。'}
              </span>
              <ActionTooltip tip={asrDisabledReason}>
                <Button
                  type="button"
                  disabled={loadingB || !selectedFile || Boolean(asrDisabledReason)}
                  onClick={() => void handleRunMediaAsr()}
                >
                  {loadingB ? <><Loader2 className="h-4 w-4 animate-spin" />流式转写中...</> : '开始音视频流式转写'}
                </Button>
              </ActionTooltip>
            </CardFooter>
          </TabsContent>

          <TabsContent value="text" className="m-0">
            <DirectTextTab
              initialText={directText?.rawText ?? ''}
              onSetDirectText={props.onSetDirectText}
              onDirectTextToSynthesize={props.onDirectTextToSynthesize}
              onProceedToRewrite={props.onProceedToRewrite}
            />
          </TabsContent>
        </Tabs>
      </Card>

      <LiveProgressPanel
        progress={liveProgress}
        downloadProgress={downloadProgress}
        chunks={liveChunks}
        active={loadingA || loadingB}
      />

      {activeResult && (
        <WindowPreviewList
          jobId={activeResult.jobId}
          videoTitle={videoMeta?.title || '晨途播客素材'}
          videoAuthor={videoMeta?.author}
          videoDescription={videoMeta?.description}
          durationSec={activeResult.durationSec ?? videoMeta?.durationSec}
          fullTranscript={activeResult.rawText}
          fullTimestampedText={activeResult.timestampedText}
          windows={derivedWindows}
          podcastMode={podcastMode}
          targetChapterMinutes={targetChapterMinutes}
          ttsEngine={engineSettings.ttsEngine}
          customNote={customNote}
          voiceCount={Math.max(1, voiceNames.length)}
          voiceNames={voiceNames}
        />
      )}

      <SourceComparisonAndPreview
        availableSources={availableSources}
        activeSource={activeSource}
        activeResult={activeResult}
        onSelectActiveSource={props.onSelectActiveSource}
        onProceedToRewrite={props.onProceedToRewrite}
      />
    </div>
  );
}
