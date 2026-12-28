import { useRef, useState } from 'react';
import { AlertCircle, Loader2, Sparkles, Upload } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { CardContent, CardFooter } from '@/components/ui/card';
import type { EngineSettings, ExperimentResult } from '../../types';
import { ActionTooltip } from '../ui/action-tooltip';
import { StudioQuickPrefs } from './StudioQuickPrefs';
import type { ChapterTargetMinutes, PodcastMode } from '../../types';

interface StudioMediaTabProps {
  podcastMode: PodcastMode;
  chapterTargetMinutes: ChapterTargetMinutes;
  customPromptNote: string;
  windowMinutes: number;
  engineSettings: EngineSettings;
  asrDisabledReason: string | null;
  audioAutoReady: boolean;
  onChangePodcastMode: (mode: PodcastMode) => void;
  onChangeChapterTargetMinutes: (minutes: ChapterTargetMinutes) => void;
  onChangeCustomNote: (note: string) => void;
  onEnqueueAudioTask: (file: File) => void;
  onExtractedForFineTune: (payload: {
    result: ExperimentResult;
    source: 'asr';
    goToStep: 2;
  }) => void;
}

export function StudioMediaTab({
  podcastMode,
  chapterTargetMinutes,
  customPromptNote,
  windowMinutes,
  engineSettings,
  asrDisabledReason,
  audioAutoReady,
  onChangePodcastMode,
  onChangeChapterTargetMinutes,
  onChangeCustomNote,
  onEnqueueAudioTask,
  onExtractedForFineTune,
}: StudioMediaTabProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [busyExtract, setBusyExtract] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const handleAudioExtractFineTune = async () => {
    setErrorMsg(null);
    setNoticeMsg(null);
    if (!selectedFile) return setErrorMsg('请先选择本地音视频文件。');
    setBusyExtract(true);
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
      if (!res.ok) return setErrorMsg(data.error || '音视频转写失败');
      onExtractedForFineTune({
        source: 'asr',
        goToStep: 2,
        result: {
          method: 'asr',
          engineLabel:
            data.engineLabel ||
            (engineSettings.asrMode === 'local'
              ? `本地 ${engineSettings.asrLocalModel}`
              : '云端 Gemini 3.5 Transcribe'),
          elapsedMs: data.elapsedMs,
          rawText: data.rawText,
          timestampedText: data.timestampedText,
          charCount: data.charCount,
          detectedSpeakers: data.detectedSpeakers || 1,
          jobId: data.jobId,
          windows: data.windows,
          durationSec: data.durationSec,
          sourceNote: data.sourceNote || `流式转写 · 文件：${selectedFile.name}`,
        },
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '音视频转写异常');
    } finally {
      setBusyExtract(false);
    }
  };

  return (
    <>
      <CardContent className="py-5 space-y-3">
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,video/*,.mp3,.m4a,.wav,.webm,.ogg,.flac,.mp4,.mov,.mkv"
          onChange={(e) => {
            setSelectedFile(e.target.files?.[0] ?? null);
            setErrorMsg(null);
            setNoticeMsg(null);
          }}
          className="sr-only"
          id="studio-audio-upload"
        />
        <label
          htmlFor="studio-audio-upload"
          className="flex flex-col items-center justify-center gap-2 min-h-[128px] px-4 py-5 rounded-lg border border-dashed border-border bg-muted/40 text-center hover:border-foreground/40 hover:bg-muted/60 cursor-pointer transition-colors"
        >
          <Upload className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
          <div className="text-sm font-medium text-foreground max-w-full truncate">
            {selectedFile
              ? `${selectedFile.name} (${(selectedFile.size / (1024 * 1024)).toFixed(2)} MB)`
              : '点击选择本地视频或音频文件'}
          </div>
          <div className="text-xs text-muted-foreground">
            流式直传本机任务目录，无文件大小上限
          </div>
        </label>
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
        onChangePodcastMode={onChangePodcastMode}
        onChangeChapterTargetMinutes={onChangeChapterTargetMinutes}
        onChangeCustomNote={onChangeCustomNote}
      />

      <CardFooter className="flex-wrap justify-between gap-2.5 border-t border-border pt-4">
        <span className="text-xs text-muted-foreground truncate">
          {asrDisabledReason ||
            `当前转写引擎：${engineSettings.asrMode === 'local' ? `本地 ${engineSettings.asrLocalModel}` : '云端 Gemini 3.5 Transcribe'}`}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <ActionTooltip tip={asrDisabledReason}>
            <Button
              type="button"
              variant={audioAutoReady ? 'outline' : 'default'}
              size="sm"
              disabled={busyExtract || !selectedFile || Boolean(asrDisabledReason)}
              onClick={() => void handleAudioExtractFineTune()}
            >
              {busyExtract ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              转写并分步精调
            </Button>
          </ActionTooltip>
          {audioAutoReady && (
            <Button
              type="button"
              size="sm"
              disabled={!selectedFile}
              onClick={() => {
                if (!selectedFile) return;
                onEnqueueAudioTask(selectedFile);
                setNoticeMsg(`已将「${selectedFile.name}」加入后台转写与生成队列。`);
                setSelectedFile(null);
                if (fileInputRef.current) fileInputRef.current.value = '';
              }}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              一键后台转写并生成
            </Button>
          )}
        </div>
      </CardFooter>
    </>
  );
}
