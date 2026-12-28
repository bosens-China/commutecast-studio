import { useRef } from 'react';
import { AlertCircle, Loader2, Upload } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { CardContent, CardFooter } from '@/components/ui/card';
import type { EngineSettings } from '../../types';
import { ActionTooltip } from '../ui/action-tooltip';

interface MediaUploadTabProps {
  engineSettings: EngineSettings;
  asrDisabledReason: string | null;
  selectedFile: File | null;
  loading: boolean;
  error: string | null;
  onSelectFile: (file: File | null) => void;
  onStartExtract: () => void;
  onOpenEngineSettings: () => void;
}

export function MediaUploadTab({
  engineSettings,
  asrDisabledReason,
  selectedFile,
  loading,
  error,
  onSelectFile,
  onStartExtract,
  onOpenEngineSettings,
}: MediaUploadTabProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <>
      <CardContent className="py-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>支持超大音视频直接上传，自动分段转文字并实时显示进度</span>
          <button
            type="button"
            onClick={onOpenEngineSettings}
            className="underline underline-offset-4 hover:text-foreground"
          >
            当前引擎：
            {engineSettings.asrMode === 'local'
              ? `本地 ${engineSettings.asrLocalModel}`
              : '云端 Gemini 3.5 Transcribe'}
          </button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,video/*,.mp3,.m4a,.wav,.webm,.ogg,.flac,.mp4,.mov,.mkv"
          onChange={(e) => onSelectFile(e.target.files?.[0] ?? null)}
          className="sr-only"
          id="asr-audio-upload"
        />
        <label
          htmlFor="asr-audio-upload"
          className="flex flex-col items-center justify-center gap-2 min-h-[144px] px-4 py-6 rounded-lg border border-dashed border-border bg-muted/40 text-center hover:border-foreground/40 hover:bg-muted/60 cursor-pointer transition-colors"
        >
          <Upload className="h-5 w-5 text-muted-foreground" />
          <div className="text-sm font-medium text-foreground max-w-full truncate">
            {selectedFile
              ? `${selectedFile.name} (${(selectedFile.size / (1024 * 1024)).toFixed(2)} MB)`
              : '点击选择本地视频或音频文件'}
          </div>
          <div className="text-xs text-muted-foreground">
            无文件大小限制，转写结果会实时显示在下方
          </div>
        </label>
        {error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </CardContent>
      <CardFooter className="flex-wrap justify-between gap-3">
        <span className="text-xs text-muted-foreground truncate">
          {asrDisabledReason || '切片临时缓存默认保留 7 天，可在引擎设置页一键清空。'}
        </span>
        <ActionTooltip tip={asrDisabledReason}>
          <Button
            type="button"
            disabled={loading || !selectedFile || Boolean(asrDisabledReason)}
            onClick={onStartExtract}
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                流式转写中...
              </>
            ) : (
              '开始音视频流式转写'
            )}
          </Button>
        </ActionTooltip>
      </CardFooter>
    </>
  );
}
