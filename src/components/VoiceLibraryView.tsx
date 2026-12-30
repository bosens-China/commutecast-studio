import { useState } from 'react';
import { AlertCircle, CheckCircle2, Info } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import type {
  LocalTtsCapabilities,
  PresetVoiceOption,
  PublicConfig,
  TtsEngine,
  VoiceProfile,
} from '../types';
import { PresetVoicePreviewCard } from './voices/PresetVoicePreviewCard';
import { SavedVoicesListCard } from './voices/SavedVoicesListCard';
import { VoiceUploadFormCard } from './voices/VoiceUploadFormCard';

interface VoiceLibraryViewProps {
  embedded?: boolean;
  voices: VoiceProfile[];
  ttsEngine: TtsEngine;
  defaultHostVoiceId: string;
  geminiPresets: PresetVoiceOption[];
  localCapabilities: LocalTtsCapabilities | null;
  onRefreshVoices: () => Promise<void>;
  onConfigUpdated: (cfg: PublicConfig) => void;
  onGoEngineSettings: () => void;
}

export function VoiceLibraryView({
  embedded = false,
  voices,
  ttsEngine,
  defaultHostVoiceId,
  geminiPresets,
  localCapabilities,
  onRefreshVoices,
  onConfigUpdated,
  onGoEngineSettings,
}: VoiceLibraryViewProps) {
  const [pinningVoiceId, setPinningVoiceId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleSetDefaultHostVoice = async (voiceId: string) => {
    setError(null);
    setNotice(null);
    setPinningVoiceId(voiceId || defaultHostVoiceId);
    try {
      const res = await fetch('/api/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ defaultHostVoiceId: voiceId }),
      });
      const data = (await res.json().catch(() => ({}))) as PublicConfig & { error?: string };
      if (!res.ok) {
        setError(data.error || `更新固定主持人失败（HTTP ${res.status}）`);
        return;
      }
      onConfigUpdated(data);
      if (voiceId) {
        const picked = voices.find((v) => v.id === voiceId);
        setNotice(`已将「${picked?.name ?? voiceId}」设为频道固定主持人声线。`);
      } else {
        setNotice('已取消固定主持人声线，后续按默认策略自动选角。');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新固定主持人请求异常');
    } finally {
      setPinningVoiceId(null);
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
      if (defaultHostVoiceId === id) {
        void handleSetDefaultHostVoice('');
      }
      await onRefreshVoices();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除请求异常');
    }
  };

  return (
    <div className="flex flex-col gap-5 min-w-0 w-full overflow-x-clip">
      {!embedded && (
        <div className="flex flex-col gap-1 min-w-0">
          <h1 className="text-xl font-semibold tracking-tight">音色库与声线建档</h1>
          <p className="text-sm text-muted-foreground">
            试听内置预置音色，或保存 3–10 秒个人常用干声并设定固定主持人。
          </p>
        </div>
      )}

      <Alert className="bg-muted/40 border-border min-w-0">
        <Info className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        <AlertDescription className="min-w-0 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 break-words">
            {ttsEngine === 'gemini' ? (
              <>
                当前为 <strong className="text-foreground">云端 Gemini 模式</strong>
                （使用内置预置音色）；下方保存的自录/上传干声将在切换至本地 TTS 后自动生效。
              </>
            ) : (
              <>
                当前为 <strong className="text-foreground">本地 TTS 双模型分工模式</strong>
                ：常规播客直接使用内置预置音色（CustomVoice），使用下方自录干声或在制作台勾选「提取原视频主讲人音色」时自动切至克隆模型（Base）。
              </>
            )}
          </span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            className="shrink-0"
            onClick={onGoEngineSettings}
          >
            引擎与硬件
          </Button>
        </AlertDescription>
      </Alert>

      {error && (
        <Alert variant="destructive" className="min-w-0">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription className="text-xs min-w-0 break-words">{error}</AlertDescription>
        </Alert>
      )}
      {notice && (
        <Alert className="min-w-0">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          <AlertDescription className="text-xs min-w-0 break-words">{notice}</AlertDescription>
        </Alert>
      )}

      <PresetVoicePreviewCard
        activeTtsEngine={ttsEngine}
        geminiPresets={geminiPresets}
        localCapabilities={localCapabilities}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start min-w-0">
        <VoiceUploadFormCard
          onRefreshVoices={onRefreshVoices}
          onError={setError}
          onNotice={setNotice}
        />
        <SavedVoicesListCard
          voices={voices}
          defaultHostVoiceId={defaultHostVoiceId}
          pinningVoiceId={pinningVoiceId}
          onSetDefaultHostVoice={(voiceId) => void handleSetDefaultHostVoice(voiceId)}
          onDelete={(id, voiceName) => void handleDelete(id, voiceName)}
          onRefreshVoices={onRefreshVoices}
          onError={setError}
          onNotice={setNotice}
        />
      </div>
    </div>
  );
}
