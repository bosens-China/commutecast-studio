import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, Mic, Pin, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CompactAudioPlayer } from '@/components/ui/CompactAudioPlayer';
import { Input } from '@/components/ui/input';
import type { PublicConfig, TtsEngine } from '../types';
import { formatHostVoiceRef } from '../utils/ttsCapabilities';
import { VoiceRecorderControl } from './voices/VoiceRecorderControl';

const SAMPLE_READ_LINE = '大家好，欢迎收听今天的耳畔播客，我们边走边聊，一起拆解最有意思的干货。';

interface OnboardingHostRecorderProps {
  ttsEngine: TtsEngine;
  onConfigUpdated: (next: PublicConfig) => void;
  onRefreshVoices?: () => Promise<void>;
}

export function OnboardingHostRecorder({
  ttsEngine,
  onConfigUpdated,
  onRefreshVoices,
}: OnboardingHostRecorderProps) {
  const [recordedFile, setRecordedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [durationSec, setDurationSec] = useState<number | undefined>(undefined);
  const [voiceName, setVoiceName] = useState('我的声音（主持人）');
  const [referenceText, setReferenceText] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleRecorded = (file: File, nextUrl: string, sec?: number) => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setRecordedFile(file);
    setPreviewUrl(nextUrl);
    setDurationSec(sec);
    setSavedNotice(null);
    setError(null);
  };

  const handleSaveAsHost = async () => {
    if (!recordedFile) return;
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const form = new FormData();
      form.append('file', recordedFile);
      form.append('name', voiceName.trim() || '我的声音（主持人）');
      form.append('persona', '自然亲切、专属固定主持人');
      form.append('referenceText', referenceText.trim());
      form.append('source', 'record');
      if (durationSec !== undefined) form.append('durationSec', String(durationSec));

      const uploadRes = await fetch('/api/voices', { method: 'POST', body: form });
      const uploaded = (await uploadRes.json().catch(() => ({}))) as {
        id?: string;
        name?: string;
        voice?: { id?: string; name?: string };
        error?: string;
      };
      const voiceId = uploaded.voice?.id ?? uploaded.id;
      const savedName = uploaded.voice?.name ?? uploaded.name ?? voiceName;
      if (!uploadRes.ok || !voiceId) {
        setError(uploaded.error || '保存录音失败，请重试。');
        return;
      }

      const canonicalRef = formatHostVoiceRef('voice-library', voiceId);
      const cfgRes = await fetch('/api/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          defaultHostVoiceByEngine: { [ttsEngine]: canonicalRef },
        }),
      });
      if (!cfgRes.ok) {
        await onRefreshVoices?.();
        setError(
          `声音「${savedName}」已存入音色库，但设为默认主持人失败，请前往「设置 → 音色与主持」手动钉选。`
        );
        return;
      }
      onConfigUpdated((await cfgRes.json()) as PublicConfig);
      await onRefreshVoices?.();
      setSavedNotice(`已保存「${savedName}」并设为固定主持人！`);
      setRecordedFile(null);
      setReferenceText('');
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存录音时发生网络异常');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-lg bg-muted/45 p-3.5 flex items-start gap-2.5 text-xs">
        <Sparkles className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
        <div className="flex flex-col gap-0.5 min-w-0">
          <span className="font-medium text-foreground">原视频主讲人克隆（推荐：更有亲近感）</span>
          <span className="text-muted-foreground leading-relaxed">
            在制作台勾选「提取原视频主讲人音色」，生成单人播客时会自动截取约 8
            秒干净人声来播报，用完即自动销毁、不占音色库。
          </span>
        </div>
      </div>

      <div className="rounded-lg border border-border bg-background p-3.5 flex flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
            <Mic className="h-3.5 w-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
            推荐：录 5 秒自己的声音，设为固定主持人（可选）
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">
            双人对谈或串场时用自己的声音当主持人会更自然亲切；暂不想录也没关系，可直接跳过用内置音色。
          </p>
        </div>

        <div className="rounded-md bg-muted/40 px-3 py-2 text-xs text-foreground/90 leading-relaxed flex flex-wrap items-center justify-between gap-2">
          <span>
            <span className="text-muted-foreground">推荐照念示例词：</span>「{SAMPLE_READ_LINE}」
          </span>
          {recordedFile && referenceText.trim() !== SAMPLE_READ_LINE && (
            <button
              type="button"
              className="text-primary underline underline-offset-2 shrink-0"
              onClick={() => setReferenceText(SAMPLE_READ_LINE)}
            >
              我照念了示例词，一键填入
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <VoiceRecorderControl
            idleLabel="照着念 5 秒录自己的声音"
            onRecorded={handleRecorded}
            onError={setError}
          />
          {recordedFile && (
            <Button
              type="button"
              size="sm"
              className="h-8 text-xs"
              disabled={saving}
              onClick={() => void handleSaveAsHost()}
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Pin className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              保存并设为固定主持人
            </Button>
          )}
        </div>

        {previewUrl && (
          <div className="flex flex-col gap-2 pt-1">
            <CompactAudioPlayer
              src={previewUrl}
              fallbackDurationSec={durationSec}
              ariaLabel="试听刚录制的声音"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <Input
                aria-label="主持人名称"
                value={voiceName}
                onChange={(e) => setVoiceName(e.target.value)}
                placeholder="我的声音（主持人）"
                className="h-8 text-xs"
              />
              <Input
                aria-label="参考文本（需与实际说出的话一致，即兴录音可留空）"
                value={referenceText}
                onChange={(e) => setReferenceText(e.target.value)}
                placeholder="照念示例词点上方一键填入；即兴发言请填原话或留空"
                className="h-8 text-xs"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              提示：参考文本必须与你实际说出的话一致（不符会导致克隆失真）；即兴录音可填实际原话或直接留空。
            </p>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-1.5 rounded-md bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
            <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
        {savedNotice && (
          <div className="flex items-center gap-1.5 rounded-md bg-emerald-500/10 px-2.5 py-2 text-xs text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{savedNotice}</span>
          </div>
        )}
      </div>
    </div>
  );
}
