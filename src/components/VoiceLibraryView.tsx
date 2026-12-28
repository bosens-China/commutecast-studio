import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Play,
  Sparkles,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
import type { LocalTtsCapabilities, TtsEngine, VoiceProfile } from '../types';
import { formatFileSize } from '../utils/podcastPipeline';
import { VoiceRecorderControl } from './voices/VoiceRecorderControl';

interface VoiceLibraryViewProps {
  voices: VoiceProfile[];
  ttsEngine: TtsEngine;
  localCapabilities: LocalTtsCapabilities | null;
  onRefreshVoices: () => Promise<void>;
  onGoEngineSettings: () => void;
}

const SOURCE_BADGE: Record<VoiceProfile['source'], string> = {
  upload: '上传干声',
  record: '麦克风录制',
  voicedesign: '声线包生成',
};

const FALLBACK_LABELS: Record<LocalTtsCapabilities['fallbackLevel'], { title: string; tone: 'ok' | 'warn' }> = {
  presets: { title: '第 1 级：已检测到本地模型预置音色', tone: 'ok' },
  'voice-library': { title: '第 2 级：已就绪 ~/.commutecast/voices/ 离线克隆音色', tone: 'ok' },
  'single-default': { title: '第 3 级：仅剩单一默认音色（建议补充或一键生成声线包）', tone: 'warn' },
};

export function VoiceLibraryView({
  voices,
  ttsEngine,
  localCapabilities,
  onRefreshVoices,
  onGoEngineSettings,
}: VoiceLibraryViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [showLocalCap, setShowLocalCap] = useState(ttsEngine === 'local');
  const [name, setName] = useState('');
  const [persona, setPersona] = useState('');
  const [referenceText, setReferenceText] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedSource, setSelectedSource] = useState<'upload' | 'record'>('upload');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);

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

  const [uploading, setUploading] = useState(false);
  const [generatingPack, setGeneratingPack] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleFilePicked = (file: File | null) => {
    if (!file) return;
    setSelectedFile(file);
    setSelectedSource('upload');
    replacePreviewUrl(URL.createObjectURL(file));
    if (!name.trim()) setName(file.name.replace(/\.[^.]+$/, ''));
    setError(null);
  };

  const handleRecorded = (file: File, url: string) => {
    setSelectedFile(file);
    setSelectedSource('record');
    replacePreviewUrl(url);
    if (!name.trim()) setName('我的声音');
    setError(null);
    setNotice('已录制完成，请填写对应的参考文本后点击「保存至音色库」。');
  };

  const handleSaveVoice = async () => {
    setError(null);
    setNotice(null);
    if (!selectedFile) return setError('请先上传或录制 3 到 10 秒参考干声。');
    if (!name.trim()) return setError('请填写音色名称（例如「我的声音」「男主播」）。');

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
        setError(data.error || `保存音色失败（HTTP ${res.status}）`);
        return;
      }

      setName('');
      setPersona('');
      setReferenceText('');
      setSelectedFile(null);
      replacePreviewUrl(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await onRefreshVoices();
      setNotice('已永久保存至 ~/.commutecast/voices/，AI 改写与合成角色下拉将自动同步。');
    } catch (err) {
      setError(err instanceof Error ? err.message : '网络异常，请重试。');
    } finally {
      setUploading(false);
    }
  };

  const handleGenerateStarterPack = async () => {
    setError(null);
    setNotice(null);
    setGeneratingPack(true);
    try {
      const res = await fetch('/api/voices/generate-starter-pack', { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        hint?: string;
        provider?: 'mimo' | 'local';
        created?: VoiceProfile[];
      };
      if (!res.ok) {
        setError(
          data.hint
            ? `${data.error || '生成失败'}：${data.hint}`
            : data.error ||
                '生成默认声线包失败：请先在「引擎与硬件」配置 MIMO_API_KEY 或启用支持 VoiceDesign 的本地 TTS 服务。'
        );
        return;
      }
      await onRefreshVoices();
      setNotice(
        `已通过 ${data.provider === 'local' ? '本地 VoiceDesign' : '小米 MiMo VoiceDesign'} 生成 ${data.created?.length ?? 3} 条默认播客声线并存入 ~/.commutecast/voices/。`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '请求失败，请检查服务端状态。');
    } finally {
      setGeneratingPack(false);
    }
  };

  const handleDelete = async (id: string, voiceName: string) => {
    setError(null);
    try {
      const res = await fetch(`/api/voices/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error || `删除音色「${voiceName}」失败`);
        return;
      }
      await onRefreshVoices();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除请求异常');
    }
  };

  const fallbackMeta = localCapabilities
    ? FALLBACK_LABELS[localCapabilities.fallbackLevel]
    : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">音色库与声线建档</h1>
          <p className="text-sm text-muted-foreground">
            提前保存 3 到 10 秒干声至 <code className="font-mono text-xs text-foreground">~/.commutecast/voices/</code>，AI 改写与合成自动共享人设。
          </p>
        </div>

        <Button
          type="button"
          disabled={generatingPack}
          onClick={() => void handleGenerateStarterPack()}
        >
          {generatingPack ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              正在生成默认声线包...
            </>
          ) : (
            <>
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              一键生成默认播客声线包
            </>
          )}
        </Button>
      </div>

      {localCapabilities && fallbackMeta && (
        ttsEngine === 'local' ? (
          <Alert>
            {fallbackMeta.tone === 'ok' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
            )}
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span>
                <strong className="text-foreground">{fallbackMeta.title}</strong> ·{' '}
                {localCapabilities.hint}
              </span>
              <Button type="button" variant="outline" size="xs" onClick={onGoEngineSettings}>
                引擎设置
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          <div className="space-y-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => setShowLocalCap((v) => !v)}
            >
              {showLocalCap ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              {showLocalCap ? '收起离线本地 TTS 音色能力说明' : '查看离线本地 TTS 音色能力（当前使用云端模式）'}
            </Button>
            {showLocalCap && (
              <Alert>
                {fallbackMeta.tone === 'ok' ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
                )}
                <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span>
                    <strong className="text-foreground">{fallbackMeta.title}</strong> ·{' '}
                    {localCapabilities.hint}
                  </span>
                  <Button type="button" variant="outline" size="xs" onClick={onGoEngineSettings}>
                    引擎设置
                  </Button>
                </AlertDescription>
              </Alert>
            )}
          </div>
        )
      )}

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}
      {notice && (
        <Alert>
          <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          <AlertDescription className="text-xs">{notice}</AlertDescription>
        </Alert>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Upload / Record Form */}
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
              <VoiceRecorderControl onRecorded={handleRecorded} onError={setError} />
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

        {/* Saved Voice Profiles */}
        <Card className="lg:col-span-7">
          <CardHeader className="border-b pb-4">
            <CardTitle className="text-sm flex items-center gap-1.5">
              <Users className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              已建档音色（共 {voices.length} 个）
            </CardTitle>
            <CardDescription className="text-xs">
              新建或生成的声线可直接在第 3 步按角色名下拉绑定。
            </CardDescription>
          </CardHeader>

          <CardContent className="p-0 divide-y divide-border">
            {voices.length === 0 ? (
              <div className="py-12 px-4 text-center space-y-2">
                <p className="text-sm font-medium">暂无自定义音色</p>
                <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                  <span className="hidden lg:inline">在左侧</span>
                  <span className="lg:hidden">在上方</span>
                  上传或录制 3 到 10 秒干声，或点击「一键生成默认播客声线包」（需已配置 MiMo Key 或本地 VoiceDesign）。
                </p>
              </div>
            ) : (
              voices.map((v) => (
                <div key={v.id} className="p-4 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-foreground">{v.name}</span>
                        <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                          {SOURCE_BADGE[v.source]}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">{v.persona}</p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`删除音色「${v.name}」`}
                      onClick={() => void handleDelete(v.id, v.name)}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>

                  {v.referenceText && (
                    <p className="text-xs text-foreground/80 bg-muted/40 rounded px-2.5 py-1.5">
                      参考文本：{v.referenceText}
                    </p>
                  )}

                  <div className="flex items-center gap-2">
                    <Play className="h-3.5 w-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
                    <audio
                      src={v.audioUrl || `/api/voices/${encodeURIComponent(v.id)}/audio`}
                      controls
                      preload="metadata"
                      className="w-full h-8"
                    />
                    <span className="tabular-nums text-xs text-muted-foreground shrink-0">
                      {formatFileSize(v.byteSize)}
                    </span>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
