import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, FileAudio, FlaskConical, PenLine, Subtitles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type {
  ChapterTargetMinutes,
  CookiesBrowser,
  EngineSettings,
  ExperimentResult,
  ExtractionMethod,
  PodcastMode,
  TranscriptWindow,
  VideoMeta,
} from '../types';
import { isValidYouTubeUrl, splitTranscriptIntoWindows } from '../utils/podcastPipeline';
import { DirectTextTab } from './extract/DirectTextTab';
import { requestMediaAsrExtract, requestYouTubeExtract } from './extract/extractApi';
import { LiveProgressPanel } from './extract/LiveProgressPanel';
import { MediaUploadTab } from './extract/MediaUploadTab';
import { SourceComparisonAndPreview } from './extract/SourceComparisonAndPreview';
import { useExtractLiveProgress } from './extract/useExtractLiveProgress';
import { WindowPreviewList } from './extract/WindowPreviewList';
import { YouTubeExtractTab } from './extract/YouTubeExtractTab';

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

  const [inputTab, setInputTab] = useState<InputTab>('youtube');
  const [loadingA, setLoadingA] = useState(false);
  const [errorA, setErrorA] = useState<string | null>(null);
  const [noticeA, setNoticeA] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(cookiesBrowser !== 'none');
  const [showCookiePicker, setShowCookiePicker] = useState(cookiesBrowser !== 'none');

  const [loadingB, setLoadingB] = useState(false);
  const [errorB, setErrorB] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  const { liveProgress, setLiveProgress, downloadProgress, liveChunks, setLiveChunks } =
    useExtractLiveProgress();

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
    if (!isValidYouTubeUrl(videoUrl))
      return setErrorA('链接格式无效：仅支持官方 youtube.com 或 youtu.be 视频链接。');

    setLoadingA(true);
    setLiveChunks([]);
    setLiveProgress({
      stage: 'extracting',
      progressPct: 5,
      message: '正在连接 YouTube 提取完整字幕...',
    });
    try {
      const result = await requestYouTubeExtract({
        url: videoUrl,
        windowMinutes,
        cookiesBrowser,
      });
      if (!result.ok) {
        if (result.needsCookiesHint) {
          setShowAdvanced(true);
          setShowCookiePicker(true);
        }
        setErrorA(result.error || '字幕与简介抓取失败，请检查链接。');
        return;
      }
      const data = result.data!;
      if (data.meta) props.onUpdateVideoMeta(data.meta);
      if (data.needsCookiesHint) {
        setShowAdvanced(true);
        setShowCookiePicker(true);
      }
      if (!data.hasCaptions || !data.experiment) {
        setNoticeA(
          `${data.reason || '未能获取到公开字幕，可切换到「上传音视频」或开启浏览器 Cookie 重试。'}${data.meta?.description ? '（已抓取视频简介）' : ''}`
        );
        return;
      }
      props.onSetExperimentA(data.experiment);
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
    setLiveProgress({
      stage: 'splitting',
      progressPct: 5,
      message: `正在流式上传「${selectedFile.name}」至本机任务目录...`,
    });
    try {
      const result = await requestMediaAsrExtract({
        file: selectedFile,
        engineSettings,
        windowMinutes,
      });
      if (!result.ok) return setErrorB(result.error);
      props.onSetExperimentB(result.experiment);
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
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setErrorA(null);
            setNoticeA(null);
            setErrorB(null);
            props.onLoadSample();
            setInputTab('youtube');
          }}
        >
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
              {showAdvanced ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
              高级选项
            </Button>
          </CardHeader>

          <TabsContent value="youtube" className="m-0">
            <YouTubeExtractTab
              videoUrl={videoUrl}
              videoMeta={videoMeta}
              windowMinutes={windowMinutes}
              cookiesBrowser={cookiesBrowser}
              hasActiveResult={Boolean(activeResult)}
              loading={loadingA}
              error={errorA}
              notice={noticeA}
              showAdvanced={showAdvanced}
              showCookiePicker={showCookiePicker}
              onChangeUrl={(url) => {
                props.onChangeUrl(url);
                setErrorA(null);
                setNoticeA(null);
              }}
              onChangeWindowMinutes={props.onChangeWindowMinutes}
              onChangeCookiesBrowser={props.onChangeCookiesBrowser}
              onUpdateVideoDescription={props.onUpdateVideoDescription}
              onSubmit={handleRunYouTubeExtract}
            />
          </TabsContent>

          <TabsContent value="media" className="m-0">
            <MediaUploadTab
              engineSettings={engineSettings}
              asrDisabledReason={asrDisabledReason}
              selectedFile={selectedFile}
              loading={loadingB}
              error={errorB}
              onSelectFile={(file) => {
                setSelectedFile(file);
                setErrorB(null);
              }}
              onStartExtract={() => void handleRunMediaAsr()}
              onOpenEngineSettings={props.onOpenEngineSettings}
            />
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
