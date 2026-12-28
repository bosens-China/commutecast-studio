import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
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
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const replacePreviewUrl = useCallback((nextUrl: string | null) => {
    if (previewUrlRef.current && previewUrlRef.current !== nextUrl) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    previewUrlRef.current = nextUrl;
    setPreviewUrl(nextUrl);
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  const handleFilePicked = (file: File | null) => {
    if (!file) return;
    setSelectedFile(file);
    setSelectedSource('upload');
    replacePreviewUrl(URL.createObjectURL(file));
    if (!name.trim()) setName(file.name.replace(/\.[^.]+$/, ''));
    onError(null);
  };

  const handleRecorded = (file: File, url: string) => {
    setSelectedFile(file);
    setSelectedSource('record');
    replacePreviewUrl(url);
    if (!name.trim()) setName('我的声音');
    onError(null);
    onNotice('已录制完成，请填写对应的参考文本后点击「保存至音色库」。');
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

      setName('');
      setPersona('');
      setReferenceText('');
      setSelectedFile(null);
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
    <Card className="lg:col-span-5">
      <CardHeader className="border-b pb-4">
        <CardTitle className="text-sm">新增专属音色（3 到 10 秒干声）</CardTitle>
        <CardDescription className="text-xs">
          上传 WAV / MP3 / M4A，或直接用麦克风录制，供 MiMo 克隆与本地零样本克隆复用。
        </CardDescription>
      </CardHeader>

      <CardContent className="pt-4 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,.wav,.mp3,.m4a,.webm,.ogg,.flac"
            className="sr-only"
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
          <div className="rounded-md bg-muted/50 px-3 py-2 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium">{selectedFile.name}</span>
              <span className="tabular-nums text-muted-foreground shrink-0">
                {formatFileSize(selectedFile.size)}
              </span>
            </div>
            {previewUrl && <audio src={previewUrl} controls className="w-full h-8" />}
          </div>
        )}

        <div className="space-y-1.5">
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

        <div className="space-y-1.5">
          <Label htmlFor="voice-persona-input" className="text-xs">
            人设与风格描述（将动态注入 Skill 提示词）
          </Label>
          <Input
            id="voice-persona-input"
            value={persona}
            onChange={(e) => setPersona(e.target.value)}
            placeholder="例如：沉稳清晰，适合搭框架与总结"
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="voice-reftext-input" className="text-xs">
            干声对应参考文本（提高本地克隆准确度）
          </Label>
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
