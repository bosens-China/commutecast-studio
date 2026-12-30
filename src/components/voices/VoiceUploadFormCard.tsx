import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Sparkles, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { CompactAudioPlayer } from '@/components/ui/CompactAudioPlayer';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { formatFileSize } from '../../utils/podcastPipeline';
import { VoiceRecorderControl } from './VoiceRecorderControl';

interface VoiceUploadFormCardProps {
  onRefreshVoices: () => Promise<void>;
  onError: (msg: string | null) => void;
  onNotice: (msg: string | null) => void;
}

export function VoiceUploadFormCard({
  onRefreshVoices,
  onError,
  onNotice,
}: VoiceUploadFormCardProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [name, setName] = useState('');
  const [persona, setPersona] = useState('');
  const [referenceText, setReferenceText] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedSource, setSelectedSource] = useState<'upload' | 'record'>('upload');
  const [recordedDurationSec, setRecordedDurationSec] = useState<number | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const transcribeAbortRef = useRef<AbortController | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [uploading, setUploading] = useState(false);

  const abortTranscription = useCallback(() => {
    transcribeAbortRef.current?.abort();
    transcribeAbortRef.current = null;
    setTranscribing(false);
  }, []);

  const replacePreviewUrl = useCallback((nextUrl: string | null) => {
    if (previewUrlRef.current && previewUrlRef.current !== nextUrl) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    previewUrlRef.current = nextUrl;
    setPreviewUrl(nextUrl);
  }, []);

  useEffect(() => {
    return () => {
      transcribeAbortRef.current?.abort();
      transcribeAbortRef.current = null;
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  const handleFilePicked = (file: File | null) => {
    if (!file) return;
    abortTranscription();
    setSelectedFile(file);
    setSelectedSource('upload');
    setRecordedDurationSec(null);
    replacePreviewUrl(URL.createObjectURL(file));
    if (!name.trim()) setName(file.name.replace(/\.[^.]+$/, ''));
    onError(null);
  };

  const handleRecorded = (file: File, url: string, durationSec?: number) => {
    abortTranscription();
    setSelectedFile(file);
    setSelectedSource('record');
    setRecordedDurationSec(durationSec ?? null);
    replacePreviewUrl(url);
    if (!name.trim()) setName('我的声音');
    onError(null);
    onNotice('已录制完成，可点击「AI 自动识别」填充参考文本，确认后保存至音色库。');
  };

  const handleAutoTranscribe = async () => {
    if (!selectedFile) return;
    abortTranscription();
    onError(null);
    onNotice(null);

    const controller = new AbortController();
    transcribeAbortRef.current = controller;
    setTranscribing(true);

    try {
      const form = new FormData();
      form.append('file', selectedFile);
      const res = await fetch('/api/voices/transcribe-ref', {
        method: 'POST',
        body: form,
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as {
        text?: string;
        engine?: string;
        error?: string;
      };
      if (controller.signal.aborted) return;
      if (!res.ok || !data.text?.trim()) {
        onError(data.error || `自动识别失败（HTTP ${res.status}），请手动填写参考文本。`);
        return;
      }
      setReferenceText(data.text.trim());
      const engineLabel = data.engine?.startsWith('local:')
        ? `本地 ASR（${data.engine.slice('local:'.length)}）`
        : 'Gemini 云端识别';
      onNotice(`已通过 ${engineLabel} 自动填充参考文本，核对无误后即可保存。`);
    } catch (err) {
      if (controller.signal.aborted) return;
      onError(err instanceof Error ? err.message : '自动识别请求失败，请手动输入参考文本。');
    } finally {
      if (transcribeAbortRef.current === controller) {
        transcribeAbortRef.current = null;
        setTranscribing(false);
      }
    }
  };

  const handleSaveVoice = async () => {
    onError(null);
    onNotice(null);
    if (!selectedFile) return onError('请先上传或录制 3 到 10 秒参考干声。');
    if (!name.trim()) return onError('请填写音色名称（例如「我的声音」「男主播」）。');

    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', selectedFile);
      form.append('name', name.trim());
      form.append('persona', persona.trim() || '自然清晰、适合通勤播客');
      form.append('referenceText', referenceText.trim());
      form.append('source', selectedSource);

      const res = await fetch('/api/voices', { method: 'POST', body: form });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onError(data.error || `保存音色失败（HTTP ${res.status}）`);
        return;
      }

      abortTranscription();
      setName('');
      setPersona('');
      setReferenceText('');
      setSelectedFile(null);
      setRecordedDurationSec(null);
      replacePreviewUrl(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await onRefreshVoices();
      onNotice('已永久保存至 ~/.commutecast/voices/，AI 改写与合成角色下拉将自动同步。');
    } catch (err) {
      onError(err instanceof Error ? err.message : '网络异常，请重试。');
    } finally {
      setUploading(false);
    }
  };

  return (
    <Card className="lg:col-span-5 min-w-0 w-full">
      <CardHeader className="grid-cols-1 border-b pb-4 min-w-0">
        <CardTitle className="text-sm">新增专属音色（3 到 10 秒干声）</CardTitle>
        <CardDescription className="text-xs">
          上传 WAV / MP3 / M4A，或直接用麦克风录制，供本地零样本声音克隆复用。
        </CardDescription>
      </CardHeader>

      <CardContent className="pt-4 flex flex-col gap-4 min-w-0">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,.wav,.mp3,.m4a,.webm,.ogg,.flac"
            className="hidden"
            onChange={(e) => handleFilePicked(e.target.files?.[0] ?? null)}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            上传干声文件
          </Button>
          <VoiceRecorderControl onRecorded={handleRecorded} onError={onError} />
        </div>

        {selectedFile && (
          <div className="rounded-md bg-muted/50 px-3 py-2 flex flex-col gap-2 text-xs min-w-0">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <span className="truncate font-medium min-w-0">{selectedFile.name}</span>
              <span className="tabular-nums text-muted-foreground shrink-0">
                {formatFileSize(selectedFile.size)}
              </span>
            </div>
            {previewUrl && (
              <CompactAudioPlayer
                src={previewUrl}
                preload="metadata"
                fallbackDurationSec={recordedDurationSec ?? undefined}
                ariaLabel={`试听待上传干声「${selectedFile.name}」`}
              />
            )}
          </div>
        )}

        <div className="flex flex-col gap-1.5 min-w-0">
          <Label htmlFor="voice-name-input" className="text-xs">
            音色名称
          </Label>
          <Input
            id="voice-name-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如：我的声音、男主播、女搭档"
          />
        </div>

        <div className="flex flex-col gap-1.5 min-w-0">
          <Label htmlFor="voice-persona-input" className="text-xs leading-snug">
            人设与风格描述（将动态注入 Skill 提示词）
          </Label>
          <Input
            id="voice-persona-input"
            value={persona}
            onChange={(e) => setPersona(e.target.value)}
            placeholder="例如：沉稳清晰，适合搭框架与总结"
          />
        </div>

        <div className="flex flex-col gap-1.5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <Label htmlFor="voice-reftext-input" className="text-xs leading-snug min-w-0">
              干声对应参考文本（提高本地克隆准确度）
            </Label>
            {selectedFile && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={transcribing || uploading}
                onClick={() => void handleAutoTranscribe()}
                className="shrink-0"
              >
                {transcribing ? (
                  <>
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    识别中...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    AI 自动识别
                  </>
                )}
              </Button>
            )}
          </div>
          <Textarea
            id="voice-reftext-input"
            value={referenceText}
            onChange={(e) => setReferenceText(e.target.value)}
            rows={2}
            placeholder="输入这段 3 到 10 秒音频里说的话..."
            className="text-xs"
          />
        </div>
      </CardContent>

      <CardFooter>
        <Button
          type="button"
          className="w-full"
          disabled={uploading || !selectedFile}
          onClick={() => void handleSaveVoice()}
        >
          {uploading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              保存中...
            </>
          ) : (
            '保存至音色库'
          )}
        </Button>
      </CardFooter>
    </Card>
  );
}
