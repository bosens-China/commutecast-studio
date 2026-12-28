import { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Sparkles,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import type { LocalTtsCapabilities, PresetVoiceOption, TtsEngine, VoiceProfile } from '../types';
import { PresetVoicePreviewCard } from './voices/PresetVoicePreviewCard';
import { SavedVoicesListCard } from './voices/SavedVoicesListCard';
import { VoiceUploadFormCard } from './voices/VoiceUploadFormCard';

interface VoiceLibraryViewProps {
  voices: VoiceProfile[];
  ttsEngine: TtsEngine;
  mimoPresets: PresetVoiceOption[];
  geminiPresets: PresetVoiceOption[];
  localCapabilities: LocalTtsCapabilities | null;
  onRefreshVoices: () => Promise<void>;
  onGoEngineSettings: () => void;
}

const FALLBACK_LABELS: Record<
  LocalTtsCapabilities['fallbackLevel'],
  { title: string; tone: 'ok' | 'warn' }
> = {
  presets: { title: '第 1 级：已检测到本地模型预置音色', tone: 'ok' },
  'voice-library': { title: '第 2 级：已就绪 ~/.commutecast/voices/ 离线克隆音色', tone: 'ok' },
  'single-default': {
    title: '第 3 级：仅剩单一默认音色（建议补充或一键生成声线包）',
    tone: 'warn',
  },
};

export function VoiceLibraryView({
  voices,
  ttsEngine,
  mimoPresets,
  geminiPresets,
  localCapabilities,
  onRefreshVoices,
  onGoEngineSettings,
}: VoiceLibraryViewProps) {
  const [showLocalCap, setShowLocalCap] = useState(ttsEngine === 'local');
  const [generatingPack, setGeneratingPack] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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

  const fallbackMeta = localCapabilities ? FALLBACK_LABELS[localCapabilities.fallbackLevel] : null;
  const fallbackAlert =
    localCapabilities && fallbackMeta ? (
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
    ) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">音色库与声线建档</h1>
          <p className="text-sm text-muted-foreground">
            提前保存 3 到 10 秒干声至{' '}
            <code className="font-mono text-xs text-foreground">~/.commutecast/voices/</code>，AI
            改写与合成自动共享人设。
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

      {fallbackAlert &&
        (ttsEngine === 'local' ? (
          fallbackAlert
        ) : (
          <div className="space-y-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => setShowLocalCap((v) => !v)}
            >
              {showLocalCap ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
              {showLocalCap
                ? '收起离线本地 TTS 音色能力说明'
                : '查看离线本地 TTS 音色能力（当前使用云端模式）'}
            </Button>
            {showLocalCap && fallbackAlert}
          </div>
        ))}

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

      <PresetVoicePreviewCard
        activeTtsEngine={ttsEngine}
        mimoPresets={mimoPresets}
        geminiPresets={geminiPresets}
        localCapabilities={localCapabilities}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <VoiceUploadFormCard
          onRefreshVoices={onRefreshVoices}
          onError={setError}
          onNotice={setNotice}
        />
        <SavedVoicesListCard
          voices={voices}
          onDelete={(id, voiceName) => void handleDelete(id, voiceName)}
          onRefreshVoices={onRefreshVoices}
          onError={setError}
          onNotice={setNotice}
        />
      </div>
    </div>
  );
}
