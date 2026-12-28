import { useMemo, useState } from 'react';
import { AlertCircle, BookOpen, Loader2, SlidersHorizontal, Sparkles } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CardContent, CardFooter } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type {
  ChapterTargetMinutes,
  CookiesBrowser,
  ExperimentResult,
  PodcastMode,
  RewriteModel,
  SourceProjectDetail,
  SourceProjectSummary,
  VideoMeta,
} from '../../types';
import { createProjectFromYouTube } from '../../api/projectsApi';
import { parseBatchInput } from '../../utils/batchQueue';
import { extractYouTubeVideoId } from '../../utils/podcastPipeline';
import { StudioQuickPrefs } from './StudioQuickPrefs';
import { StudioYouTubeProjectBanner } from './StudioYouTubeProjectBanner';

interface StudioYouTubeTabProps {
  videoUrl: string;
  existingActiveVideoIds: Set<string>;
  projects: SourceProjectSummary[];
  podcastMode: PodcastMode;
  chapterTargetMinutes: ChapterTargetMinutes;
  rewriteModel: RewriteModel;
  customPromptNote: string;
  windowMinutes: number;
  cookiesBrowser: CookiesBrowser;
  rewriteDisabledReason: string | null;
  synthesizeDisabledReason: string | null;
  onChangeUrl: (url: string) => void;
  onChangePodcastMode: (mode: PodcastMode) => void;
  onChangeCustomNote: (note: string) => void;
  onEnqueueYouTubeUrls: (urls: string[]) => void;
  onExtractedForFineTune: (payload: {
    meta?: VideoMeta | null;
    result: ExperimentResult;
    source: 'captions' | 'asr';
    goToStep: 1 | 2;
  }) => void;
  onOpenSettings: (tab: 'keys' | 'engines') => void;
  onOpenProject: (projectId: string) => void;
  onProjectCreated: (project: SourceProjectDetail) => void;
}

export function StudioYouTubeTab(props: StudioYouTubeTabProps) {
  const {
    videoUrl,
    existingActiveVideoIds,
    projects,
    podcastMode,
    chapterTargetMinutes,
    rewriteModel,
    customPromptNote,
    windowMinutes,
    cookiesBrowser,
    rewriteDisabledReason,
    synthesizeDisabledReason,
  } = props;

  const [youtubeInput, setYoutubeInput] = useState(videoUrl);
  const [prevVideoUrl, setPrevVideoUrl] = useState(videoUrl);
  const [busyExtract, setBusyExtract] = useState(false);
  const [busyPlan, setBusyPlan] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  if (videoUrl !== prevVideoUrl) {
    setPrevVideoUrl(videoUrl);
    const currentFirstLine = youtubeInput.split('\n')[0]?.trim() || '';
    if (videoUrl !== currentFirstLine) {
      setYoutubeInput(videoUrl);
    }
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

  const matchedProject = useMemo(() => {
    const vid = singleExtractUrl ? extractYouTubeVideoId(singleExtractUrl) : null;
    if (!vid) return null;
    return projects.find((p) => p.videoId === vid) ?? null;
  }, [projects, singleExtractUrl]);

  const geminiReady = !rewriteDisabledReason;
  const ttsReady = !synthesizeDisabledReason;
  const youtubeAutoReady = geminiReady && ttsReady;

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

  const handlePlanChapterBook = async () => {
    setErrorMsg(null);
    setNoticeMsg(null);
    if (!singleExtractUrl) return setErrorMsg('请先粘贴 1 条有效的 YouTube 视频链接。');
    if (matchedProject) return props.onOpenProject(matchedProject.id);
    setBusyPlan(true);
    try {
      const { project } = await createProjectFromYouTube({
        url: singleExtractUrl,
        autoPlan: true,
        targetChapterMinutes: chapterTargetMinutes,
        model: rewriteModel,
        cookiesBrowser,
      });
      props.onProjectCreated(project);
      props.onOpenProject(project.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '规划章节本失败，请稍后重试。');
    } finally {
      setBusyPlan(false);
    }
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
              ? `YouTube 自动字幕（${data.language || 'auto'}）`
              : `YouTube 人工字幕（${data.language || 'manual'}）`),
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
    <>
      <CardContent className="px-4 sm:px-6 py-5 flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="studio-youtube-input">YouTube 视频链接（支持单条或多行批量）</Label>
            {youtubeInput.trim() && (
              <Badge variant="secondary" className="tabular-nums">
                识别 {parsedUrls.validItems.length} 条
                {parsedUrls.duplicateCount > 0 ? ` · 跳过重复 ${parsedUrls.duplicateCount}` : ''}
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
              'https://www.youtube.com/watch?v=...\n支持每行粘贴一条链接，超过 1 小时的长视频会自动规划章节本供你按需选章'
            }
            className="field-sizing-fixed max-h-36 overflow-y-auto text-sm"
          />
        </div>

        {matchedProject && (
          <StudioYouTubeProjectBanner
            project={matchedProject}
            onOpenProject={props.onOpenProject}
          />
        )}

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
        customPromptNote={customPromptNote}
        onChangePodcastMode={props.onChangePodcastMode}
        onChangeCustomNote={props.onChangeCustomNote}
      />

      <CardFooter className="px-4 sm:px-6 flex-wrap justify-between gap-2.5 border-t border-border pt-4">
        <span className="text-xs text-muted-foreground">
          {youtubeAutoReady ? (
            '常规视频一键出片，超长视频自动拆分章节本按需续做'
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
        <div className="w-full sm:w-auto flex flex-wrap items-center justify-end gap-2">
          {geminiReady && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="flex-1 sm:flex-none"
              disabled={busyPlan || busyExtract || !singleExtractUrl}
              onClick={() => void handlePlanChapterBook()}
            >
              {busyPlan ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {matchedProject ? '打开章节本' : '规划章节本'}
            </Button>
          )}
          {youtubeAutoReady ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="flex-1 sm:flex-none"
                disabled={busyExtract || busyPlan || !singleExtractUrl}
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
                className="w-full sm:w-auto"
                disabled={parsedUrls.validItems.length === 0 || busyPlan}
                onClick={handleYouTubeAutoEnqueue}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                一键后台生成
                {parsedUrls.validItems.length > 1 ? `（${parsedUrls.validItems.length} 条）` : ''}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              size="sm"
              className="w-full sm:w-auto"
              disabled={busyExtract || busyPlan || !singleExtractUrl}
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
    </>
  );
}
