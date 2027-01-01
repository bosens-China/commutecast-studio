import { useMemo, useState } from 'react';
import { AlertCircle, Loader2, Pin, Square, Volume2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useVoicePreview } from '../../hooks/useVoicePreview';
import type { LocalTtsCapabilities, PresetVoiceOption, TtsEngine } from '../../types';
import { formatHostVoiceRef, parseHostVoiceRef } from '../../utils/ttsCapabilities';
import { FALLBACK_GEMINI_PRESETS } from '../synthesize/voiceBindingUtils';

interface PresetVoicePreviewCardProps {
  activeTtsEngine: TtsEngine;
  geminiPresets: PresetVoiceOption[];
  localCapabilities: LocalTtsCapabilities | null;
  defaultHostByEngine?: Partial<Record<TtsEngine, string>>;
  legacyDefaultHostVoiceId?: string;
  pinningRef?: string | null;
  onSetDefaultHostVoice?: (engine: TtsEngine, canonicalRef: string, displayName: string) => void;
}

export function PresetVoicePreviewCard({
  activeTtsEngine,
  geminiPresets,
  localCapabilities,
  defaultHostByEngine,
  legacyDefaultHostVoiceId,
  pinningRef = null,
  onSetDefaultHostVoice,
}: PresetVoicePreviewCardProps) {
  const [tab, setTab] = useState<TtsEngine>(activeTtsEngine);
  const [prevEngine, setPrevEngine] = useState<TtsEngine>(activeTtsEngine);
  const preview = useVoicePreview();

  if (activeTtsEngine !== prevEngine) {
    setPrevEngine(activeTtsEngine);
    setTab(activeTtsEngine);
  }

  const effectiveGemini = geminiPresets.length > 0 ? geminiPresets : FALLBACK_GEMINI_PRESETS;
  const localPresets = useMemo<PresetVoiceOption[]>(() => {
    const detected = localCapabilities?.presetVoices ?? [];
    if (detected.length > 0) return detected;
    return [
      {
        id: 'default',
        label: '本地默认单音色',
        engine: 'local',
        tone: '未检测到多预置模型时将使用当前本地默认声线',
      },
    ];
  }, [localCapabilities]);

  const activeList = tab === 'gemini' ? effectiveGemini : localPresets;
  const rawPinnedForTab = defaultHostByEngine?.[tab] || legacyDefaultHostVoiceId;
  const parsedPinned = parseHostVoiceRef(rawPinnedForTab, tab);

  return (
    <Card className="min-w-0 w-full">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-4 min-w-0">
        <div className="flex flex-col gap-0.5 min-w-0">
          <CardTitle className="text-sm flex items-center gap-1.5">
            <Volume2 className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
            默认内置音色试听与主持人选择
          </CardTitle>
          <CardDescription className="text-xs">
            试听各引擎内置音色，并可直接把任一内置音色设为对应引擎的「固定主持人」（与自录干声按引擎独立保存，互不覆盖）。
          </CardDescription>
        </div>

        <Tabs
          value={tab}
          onValueChange={(v) => {
            preview.stop();
            preview.clearError();
            setTab(v as TtsEngine);
          }}
        >
          <TabsList className="grid grid-cols-2 h-8 w-full sm:w-auto">
            <TabsTrigger value="gemini" className="text-xs px-2.5">
              Gemini
            </TabsTrigger>
            <TabsTrigger value="local" className="text-xs px-2.5">
              本地预置
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </CardHeader>

      <CardContent className="pt-4 flex flex-col gap-3 min-w-0">
        {preview.error && (
          <Alert variant="destructive" className="min-w-0">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            <AlertDescription className="text-xs min-w-0 break-words">
              {preview.error}
            </AlertDescription>
          </Alert>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 min-w-0">
          {activeList.map((preset) => {
            const source =
              tab === 'gemini'
                ? 'gemini-preset'
                : preset.id === 'default'
                  ? 'local-default'
                  : 'local-preset';
            const canPin = source === 'gemini-preset' || source === 'local-preset';
            const canonicalRef = canPin ? formatHostVoiceRef(source, preset.id) : '';
            const isPinned = Boolean(
              canPin && parsedPinned?.source === source && parsedPinned.voiceId === preset.id
            );
            const isPinning = Boolean(canonicalRef && pinningRef === canonicalRef);

            const key = `library-preset:${tab}:${preset.id}`;
            const isLoading = preview.loadingKey === key;
            const isPlaying = preview.playingKey === key;
            const actionLabel = isLoading ? '生成中' : isPlaying ? '停止' : '试听';

            return (
              <div
                key={preset.id}
                className={`flex flex-col gap-2 rounded-lg border px-3 py-2.5 min-w-0 overflow-hidden ${
                  isPinned
                    ? 'border-emerald-500/40 bg-emerald-500/5'
                    : 'border-transparent bg-muted/40'
                }`}
              >
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="text-xs font-medium text-foreground truncate"
                        title={preset.label}
                      >
                        {preset.label}
                      </span>
                      {preset.language && (
                        <Badge
                          variant="secondary"
                          className="min-w-0 shrink text-xs px-1.5 py-0 h-5"
                        >
                          {preset.language}
                        </Badge>
                      )}
                    </div>
                    {preset.tone && (
                      <p className="text-xs text-muted-foreground truncate">{preset.tone}</p>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-1.5 pt-0.5">
                  <Button
                    type="button"
                    variant={isPlaying ? 'default' : 'outline'}
                    size="xs"
                    onClick={() =>
                      void preview.togglePreview({
                        key,
                        source,
                        voiceId: preset.id,
                        engine: tab,
                      })
                    }
                    className="h-7 px-2.5 text-xs shrink-0"
                  >
                    {isLoading ? (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    ) : isPlaying ? (
                      <Square className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <Volume2 className="h-3 w-3" aria-hidden="true" />
                    )}
                    {actionLabel}
                  </Button>

                  {canPin && onSetDefaultHostVoice && (
                    <Button
                      type="button"
                      variant={isPinned ? 'secondary' : 'ghost'}
                      size="xs"
                      disabled={isPinning}
                      onClick={() =>
                        onSetDefaultHostVoice(tab, isPinned ? '' : canonicalRef, preset.label)
                      }
                      className={
                        isPinned
                          ? 'h-7 px-2 text-xs border border-emerald-600/30 bg-emerald-500/12 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300 shrink-0'
                          : 'h-7 px-2 text-xs text-muted-foreground hover:text-foreground shrink-0'
                      }
                    >
                      {isPinning ? (
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <Pin className="h-3 w-3" aria-hidden="true" />
                      )}
                      {isPinned ? '固定主持人' : '设为主持人'}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
