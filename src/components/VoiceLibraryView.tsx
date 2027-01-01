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
import {
  formatHostVoiceRef,
  getTtsEngineCapabilities,
  parseHostVoiceRef,
  resolveHostVoiceRef,
} from '../utils/ttsCapabilities';
import { PresetVoicePreviewCard } from './voices/PresetVoicePreviewCard';
import { SavedVoicesListCard } from './voices/SavedVoicesListCard';
import { VoiceUploadFormCard } from './voices/VoiceUploadFormCard';

interface VoiceLibraryViewProps {
  embedded?: boolean;
  voices: VoiceProfile[];
  ttsEngine: TtsEngine;
  config?: PublicConfig | null;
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
  config,
  defaultHostVoiceId,
  geminiPresets,
  localCapabilities,
  onRefreshVoices,
  onConfigUpdated,
  onGoEngineSettings,
}: VoiceLibraryViewProps) {
  const [pinningRef, setPinningRef] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const caps = getTtsEngineCapabilities(ttsEngine);
  const localHostRef =
    resolveHostVoiceRef(
      config ?? { defaultHostVoiceId, defaultHostVoiceByEngine: undefined },
      'local'
    ) ?? '';

  const handleSetScopedHostVoice = async (
    targetEngine: TtsEngine,
    canonicalRef: string,
    displayName?: string
  ) => {
    setError(null);
    setNotice(null);
    const activeBefore = config?.defaultHostVoiceByEngine?.[targetEngine] ?? defaultHostVoiceId;
    setPinningRef(canonicalRef || activeBefore);
    try {
      const payload: Record<string, unknown> = {
        defaultHostVoiceByEngine: { [targetEngine]: canonicalRef },
      };
      if (targetEngine === 'local' && !canonicalRef) {
        payload.defaultHostVoiceId = '';
      }
      const res = await fetch('/api/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as PublicConfig & { error?: string };
      if (!res.ok) {
        setError(data.error || `更新固定主持人失败（HTTP ${res.status}）`);
        return;
      }
      onConfigUpdated(data);
      const engineLabel = getTtsEngineCapabilities(targetEngine).label;
      if (canonicalRef) {
        setNotice(`已将「${displayName || canonicalRef}」设为 ${engineLabel} 固定主持人。`);
      } else {
        setNotice(`已取消 ${engineLabel} 固定主持人，后续按默认策略自动选角。`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新固定主持人请求异常');
    } finally {
      setPinningRef(null);
    }
  };

  const handlePinCustomVoice = (voiceId: string) => {
    if (!voiceId) {
      void handleSetScopedHostVoice('local', '');
      return;
    }
    const picked = voices.find((v) => v.id === voiceId);
    void handleSetScopedHostVoice(
      'local',
      formatHostVoiceRef('voice-library', voiceId),
      picked?.name ?? voiceId
    );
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
      const parsedLocal = parseHostVoiceRef(localHostRef, 'local');
      if (parsedLocal?.source === 'voice-library' && parsedLocal.voiceId === id) {
        await handleSetScopedHostVoice('local', '');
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
          <h1 className="text-xl font-semibold tracking-tight">音色与固定主持人</h1>
          <p className="text-sm text-muted-foreground">
            试听并固定各引擎内置主持人，或录制 5 秒自己的声音作为专属固定主持人。
          </p>
        </div>
      )}

      <Alert className="bg-muted/40 border-border min-w-0">
        <Info className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        <AlertDescription className="min-w-0 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 break-words">
            {caps.supportsCloning ? (
              <>
                当前引擎 <strong className="text-foreground">{caps.label}</strong> 支持声音克隆：
                常规播客可用内置音色，制作台勾选可自动提取原视频主讲人声线（用完即丢），也可录制自己的声音作为固定主持人。
              </>
            ) : (
              <>
                当前引擎 <strong className="text-foreground">{caps.label}</strong>{' '}
                使用内置预置音色（暂不支持克隆）：可直接点选任一内置音色设为固定主持人；如需提取原主讲人或录自己声音，可切至支持克隆的引擎。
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
            切换引擎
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
        defaultHostByEngine={config?.defaultHostVoiceByEngine}
        legacyDefaultHostVoiceId={defaultHostVoiceId}
        pinningRef={pinningRef}
        onSetDefaultHostVoice={(engine, canonicalRef, label) =>
          void handleSetScopedHostVoice(engine, canonicalRef, label)
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start min-w-0">
        <VoiceUploadFormCard
          onRefreshVoices={onRefreshVoices}
          onError={setError}
          onNotice={setNotice}
        />
        <SavedVoicesListCard
          voices={voices}
          defaultHostVoiceId={localHostRef}
          cloningSupported={caps.supportsCloning}
          pinningVoiceId={pinningRef}
          onSetDefaultHostVoice={handlePinCustomVoice}
          onDelete={(id, voiceName) => void handleDelete(id, voiceName)}
          onRefreshVoices={onRefreshVoices}
          onError={setError}
          onNotice={setNotice}
        />
      </div>
    </div>
  );
}
