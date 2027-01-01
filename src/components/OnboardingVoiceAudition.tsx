import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, Pin, Play, Square, Users, Volume2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { useVoicePreview } from '../hooks/useVoicePreview';
import type { HardwareProfile, PresetVoiceOption, TtsEngine } from '../types';
import { formatHostVoiceRef, parseHostVoiceRef } from '../utils/ttsCapabilities';

interface OnboardingVoiceAuditionProps {
  activeTtsEngine: TtsEngine;
  preferredHardware?: HardwareProfile;
  visiblePresets: PresetVoiceOption[];
  hiddenCount: number;
  ttsReadyForPreview: boolean;
  disabledReason: string | null;
  activeHostVoiceRef?: string;
  pinningRef?: string | null;
  preview: ReturnType<typeof useVoicePreview>;
  onPinHostVoice?: (canonicalRef: string, label: string) => void;
  onOpenKeysView?: () => void;
  onShowAll: () => void;
  onOpenVoiceLibrary: () => void;
}

export function OnboardingVoiceAudition({
  activeTtsEngine,
  preferredHardware = 'm1-pro',
  visiblePresets,
  hiddenCount,
  ttsReadyForPreview,
  disabledReason,
  activeHostVoiceRef,
  pinningRef = null,
  preview,
  onPinHostVoice,
  onOpenKeysView,
  onShowAll,
  onOpenVoiceLibrary,
}: OnboardingVoiceAuditionProps) {
  const [startingTts, setStartingTts] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const startAbortRef = useRef<AbortController | null>(null);
  const parsedPinned = parseHostVoiceRef(activeHostVoiceRef, activeTtsEngine);

  useEffect(() => {
    return () => {
      startAbortRef.current?.abort();
    };
  }, []);

  const handleStartLocalTts = async () => {
    startAbortRef.current?.abort();
    const ac = new AbortController();
    startAbortRef.current = ac;
    setStartingTts(true);
    setStartError(null);
    const mirror = preferredHardware === 'm1-pro' ? 'hf-mirror' : 'modelscope';
    try {
      const res = await fetch('/api/local/runtime/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'tts', mirror }),
        signal: ac.signal,
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (ac.signal.aborted) return;
      if (!res.ok) {
        setStartError(data.error || '启动本地语音服务失败，可前往「引擎与路线」查看日志。');
        return;
      }
      // Refresh doctor status a few times while local TTS boots up so buttons unlock automatically
      for (let i = 0; i < 6; i += 1) {
        if (ac.signal.aborted) return;
        const docRes = await fetch('/api/doctor', { signal: ac.signal }).catch(() => null);
        if (ac.signal.aborted) return;
        if (docRes?.ok) {
          const doc = (await docRes.json()) as {
            checks?: Array<{ id: string; status: string }>;
          };
          if (doc.checks?.some((c) => c.id === 'local-tts' && c.status === 'ok')) break;
        }
        await new Promise((r) => setTimeout(r, 1500));
      }
    } catch (err) {
      if (ac.signal.aborted) return;
      setStartError(err instanceof Error ? err.message : '启动请求失败');
    } finally {
      if (!ac.signal.aborted) setStartingTts(false);
    }
  };

  return (
    <div className="rounded-lg bg-muted/40 p-3.5 flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5 min-w-0">
          <div className="text-xs font-medium text-foreground">
            {activeTtsEngine === 'local'
              ? '内置预置音色试听（不录音也可直接选）'
              : '默认内置音色试听与主持人选择'}
          </div>
          <p className="text-xs text-muted-foreground">
            {ttsReadyForPreview
              ? '试听喜欢的声音，并可直接点「设主持」作为该引擎默认主讲声线。'
              : '现在就能直接点「设主持」；要现场试听，请先启动语音服务或配置密钥。'}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={onOpenVoiceLibrary}
          className="text-xs text-muted-foreground hover:text-foreground shrink-0"
        >
          <Users className="h-3.5 w-3.5" aria-hidden="true" />
          前往音色库
        </Button>
      </div>

      {!ttsReadyForPreview && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs">
          <span className="flex items-center gap-1.5 text-foreground min-w-0 flex-1">
            <AlertCircle className="h-3.5 w-3.5 text-amber-600 shrink-0" aria-hidden="true" />
            <span className="leading-snug">
              {disabledReason ||
                (activeTtsEngine === 'local'
                  ? '本地语音合成服务尚未启动，暂时无法现场试听。'
                  : '尚未配置 Gemini API Key，暂时无法现场试听。')}
            </span>
          </span>
          {activeTtsEngine === 'local' ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={startingTts}
              onClick={() => void handleStartLocalTts()}
              className="h-7 px-2.5 text-xs shrink-0 bg-background"
            >
              {startingTts ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="h-3 w-3" aria-hidden="true" />
              )}
              {startingTts ? '正在启动...' : '立即启动本地语音'}
            </Button>
          ) : (
            onOpenKeysView && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={onOpenKeysView}
                className="h-7 px-2.5 text-xs shrink-0 bg-background"
              >
                去配置 Gemini Key
              </Button>
            )
          )}
        </div>
      )}

      {(preview.error || startError) && (
        <div className="flex items-start gap-1.5 rounded-md bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
          <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{startError || preview.error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {visiblePresets.map((preset) => {
          const source =
            activeTtsEngine === 'local'
              ? preset.id === 'default'
                ? 'local-default'
                : 'local-preset'
              : 'gemini-preset';
          const canPin = source === 'gemini-preset' || source === 'local-preset';
          const canonicalRef = canPin ? formatHostVoiceRef(source, preset.id) : '';
          const isPinned = Boolean(
            canPin && parsedPinned?.source === source && parsedPinned.voiceId === preset.id
          );
          const isPinning = Boolean(canonicalRef && pinningRef === canonicalRef);

          const key = `onboarding:${activeTtsEngine}:${preset.id}`;
          const isLoading = preview.loadingKey === key;
          const isPlaying = preview.playingKey === key;

          return (
            <div
              key={preset.id}
              className={`flex items-center justify-between gap-2 rounded-md border px-3 py-2 ${
                isPinned
                  ? 'border-emerald-500/40 bg-emerald-500/5'
                  : 'border-transparent bg-background'
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-foreground truncate">{preset.label}</div>
                {preset.tone && (
                  <div className="text-xs text-muted-foreground truncate">{preset.tone}</div>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  type="button"
                  variant={isPlaying ? 'default' : 'outline'}
                  size="xs"
                  disabled={!ttsReadyForPreview && !isPlaying}
                  title={!ttsReadyForPreview ? (disabledReason ?? undefined) : undefined}
                  onClick={() =>
                    void preview.togglePreview({
                      key,
                      source,
                      voiceId: preset.id,
                      engine: activeTtsEngine,
                    })
                  }
                  className="shrink-0 h-7 px-2 text-xs"
                >
                  {isLoading ? (
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  ) : isPlaying ? (
                    <Square className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <Volume2 className="h-3 w-3" aria-hidden="true" />
                  )}
                  {isLoading ? '生成中' : isPlaying ? '停止' : '试听'}
                </Button>
                {canPin && onPinHostVoice && (
                  <Button
                    type="button"
                    variant={isPinned ? 'secondary' : 'ghost'}
                    size="xs"
                    disabled={isPinning}
                    onClick={() => onPinHostVoice(isPinned ? '' : canonicalRef, preset.label)}
                    className={
                      isPinned
                        ? 'h-7 px-2 text-xs border border-emerald-600/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 shrink-0'
                        : 'h-7 px-2 text-xs text-muted-foreground hover:text-foreground shrink-0'
                    }
                  >
                    {isPinning ? (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <Pin className="h-3 w-3" aria-hidden="true" />
                    )}
                    {isPinned ? '主持人' : '设主持'}
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={onShowAll}
          className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2 self-start cursor-pointer"
        >
          展开其余 {hiddenCount} 个预置音色
        </button>
      )}
    </div>
  );
}
