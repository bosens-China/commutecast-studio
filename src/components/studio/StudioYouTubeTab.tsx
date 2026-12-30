import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Loader2,
  MoreHorizontal,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CardContent, CardFooter } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Textarea } from '@/components/ui/textarea';
import type {
  ChapterTargetMinutes,
  CookiesBrowser,
  ExperimentResult,
  PodcastMode,
  RewriteModel,
  SourceProjectDetail,
  SourceProjectSummary,
  TtsEngine,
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
  dualTtsCompare: boolean;
  cloneSourceSpeaker: boolean;
  ttsEngine: TtsEngine;
  windowMinutes: number;
  cookiesBrowser: CookiesBrowser;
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

export function StudioYouTubeTab(props: StudioYouTubeTabProps) {
  const [youtubeInput, setYoutubeInput] = useState(props.videoUrl);
  const [prevVideoUrl, setPrevVideoUrl] = useState(props.videoUrl);
  const [busyExtract, setBusyExtract] = useState(false);
  const [busyPlan, setBusyPlan] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  if (props.videoUrl !== prevVideoUrl) {
    setPrevVideoUrl(props.videoUrl);
    if (props.videoUrl !== (youtubeInput.split('\n')[0]?.trim() || '')) {
      setYoutubeInput(props.videoUrl);
    }
  }

  const parsedUrls = useMemo(
    () => parseBatchInput(youtubeInput, props.existingActiveVideoIds),
    [youtubeInput, props.existingActiveVideoIds]
  );
  const singleExtractUrl = useMemo(() => {
    const first = parsedUrls.validItems[0]?.url;
    if (first) return first;
    const raw = youtubeInput.trim();
    return extractYouTubeVideoId(raw) ? raw : '';
  }, [parsedUrls.validItems, youtubeInput]);
  const matchedProject = useMemo(() => {
    const vid = singleExtractUrl ? extractYouTubeVideoId(singleExtractUrl) : null;
    return vid ? (props.projects.find((p) => p.videoId === vid) ?? null) : null;
  }, [props.projects, singleExtractUrl]);

  const geminiReady = !props.rewriteDisabledReason;
  const youtubeAutoReady = geminiReady && !props.synthesizeDisabledReason;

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
    const effectiveClone =
      props.cloneSourceSpeaker &&
      (props.podcastMode === 'solo' || props.podcastMode === 'auto') &&
      (props.ttsEngine === 'local' || props.dualTtsCompare);
    props.onEnqueueYouTubeUrls(urls, {
      dualTtsCompare: props.dualTtsCompare,
      cloneSourceSpeaker: effectiveClone,
    });
    setYoutubeInput('');
    props.onChangeUrl('');
    setNoticeMsg(
      props.dualTtsCompare
        ? `已加入 ${urls.length} 条双引擎对比任务，后台将并行合成云端与本地双版本。`
        : effectiveClone
          ? `已加入 ${urls.length} 条任务，后台将临时提取原视频主讲人音色完成本地克隆（用完即丢）。`
          : `已加入 ${urls.length} 条任务，后台正在静默生成。`
    );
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
        targetChapterMinutes: props.chapterTargetMinutes,
        model: props.rewriteModel,
        cookiesBrowser: props.cookiesBrowser,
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
    if (!singleExtractUrl) return setErrorMsg('请先粘贴 1 条有效的 YouTube 视频链接用于提取字幕。');
    setBusyExtract(true);
    try {
      const res = await fetch('/api/youtube/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: singleExtractUrl,
          windowMinutes: props.windowMinutes,
          cookiesBrowser: props.cookiesBrowser === 'none' ? undefined : props.cookiesBrowser,
        }),
      });
      const data = await res.json();
      if (!res.ok) return setErrorMsg(data.error || '字幕提取失败，请检查链接。');
      if (!data.hasCaptions) {
        return setErrorMsg(data.reason || '未获取到公开字幕，可切换到「本地音视频」处理。');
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
            `YouTube ${data.isAutoGenerated ? '自动' : '人工'}字幕（${data.language || 'auto'}）`,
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
        <div className="flex flex-col gap-2">
          {youtubeInput.trim() && (
            <div className="flex items-center justify-end">
              <Badge variant="secondary" className="tabular-nums shrink-0 whitespace-nowrap">
                识别 {parsedUrls.validItems.length} 条
                {parsedUrls.duplicateCount > 0 ? ` · 跳过重复 ${parsedUrls.duplicateCount}` : ''}
              </Badge>
            </div>
          )}
          <Textarea
            id="studio-youtube-input"
            aria-label="YouTube 视频链接"
            value={youtubeInput}
            onChange={(e) => {
              setYoutubeInput(e.target.value);
              props.onChangeUrl(e.target.value.split('\n')[0]?.trim() || '');
              setErrorMsg(null);
              setNoticeMsg(null);
            }}
            rows={4}
            placeholder={
              '粘贴 YouTube 视频链接（支持每行一条批量入队）\nhttps://www.youtube.com/watch?v=...'
            }
            className="field-sizing-fixed max-h-40 overflow-y-auto text-sm"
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
            <AlertDescription className="text-xs flex flex-wrap items-center justify-between gap-2">
              <span>{noticeMsg}</span>
              <button
                type="button"
                onClick={props.onOpenTasks}
                className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-2 shrink-0 cursor-pointer"
              >
                前往任务中心查看
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </AlertDescription>
          </Alert>
        )}
      </CardContent>

      <StudioQuickPrefs
        podcastMode={props.podcastMode}
        customPromptNote={props.customPromptNote}
        dualTtsCompare={props.dualTtsCompare}
        ttsEngine={props.ttsEngine}
        showCloneSourceSpeaker
        cloneSourceSpeaker={props.cloneSourceSpeaker}
        cloudTtsReady={props.cloudTtsReady}
        localTtsReady={props.localTtsReady}
        onChangePodcastMode={props.onChangePodcastMode}
        onChangeCustomNote={props.onChangeCustomNote}
        onChangeDualTtsCompare={props.onChangeDualTtsCompare}
        onChangeCloneSourceSpeaker={props.onChangeCloneSourceSpeaker}
      />

      <CardFooter className="px-4 sm:px-6 flex-wrap justify-between gap-2.5 border-t border-border pt-4">
        <span className="text-xs text-muted-foreground">
          {youtubeAutoReady ? (
            '提交后进入后台「任务中心」静默生成'
          ) : (
            <>
              {props.rewriteDisabledReason
                ? '未配 Gemini Key：提取字幕后自动跳转外部 AI 改写'
                : '缺 TTS 配置'}{' '}
              ·{' '}
              <button
                type="button"
                onClick={() =>
                  props.onOpenSettings(props.rewriteDisabledReason ? 'keys' : 'engines')
                }
                className="underline underline-offset-2 text-foreground cursor-pointer"
              >
                去设置
              </button>
            </>
          )}
        </span>
        <div className="w-full sm:w-auto flex items-center justify-end gap-2">
          {geminiReady && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={busyPlan || busyExtract || !singleExtractUrl}
                    aria-label="更多生成选项"
                    title="更多生成选项"
                    className="shrink-0 text-muted-foreground hover:text-foreground"
                  />
                }
              >
                {busyPlan ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                )}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" sideOffset={6} className="w-auto min-w-40">
                <DropdownMenuItem onClick={() => void handlePlanChapterBook()}>
                  <BookOpen aria-hidden="true" />
                  {matchedProject ? '打开章节本' : '手动规划章节本'}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {youtubeAutoReady ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="flex-1 sm:flex-none whitespace-nowrap"
                disabled={busyExtract || busyPlan || !singleExtractUrl}
                onClick={() => void handleYouTubeExtractFineTune()}
              >
                {busyExtract ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                分步精调
              </Button>
              <Button
                type="button"
                size="sm"
                className="flex-1 sm:flex-none whitespace-nowrap"
                disabled={parsedUrls.validItems.length === 0 || busyPlan}
                onClick={handleYouTubeAutoEnqueue}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                一键生成
                {parsedUrls.validItems.length > 1 ? `（${parsedUrls.validItems.length} 条）` : ''}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              size="sm"
              className="flex-1 sm:flex-none whitespace-nowrap"
              disabled={busyExtract || busyPlan || !singleExtractUrl}
              onClick={() => void handleYouTubeExtractFineTune()}
            >
              {busyExtract ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              提取字幕并去外部 AI 改写
            </Button>
          )}
        </div>
      </CardFooter>
    </>
  );
}
