import { useMemo, useState } from 'react';
import { AlertCircle, Loader2, Square, Volume2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useVoicePreview } from '../../hooks/useVoicePreview';
import type { LocalTtsCapabilities, PresetVoiceOption, TtsEngine } from '../../types';
import { FALLBACK_GEMINI_PRESETS } from '../synthesize/voiceBindingUtils';

interface PresetVoicePreviewCardProps {
  activeTtsEngine: TtsEngine;
  geminiPresets: PresetVoiceOption[];
  localCapabilities: LocalTtsCapabilities | null;
}

export function PresetVoicePreviewCard({
  activeTtsEngine,
  geminiPresets,
  localCapabilities,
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

  return (
    <Card className="min-w-0 w-full">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-4 min-w-0">
        <div className="flex flex-col gap-0.5 min-w-0">
          <CardTitle className="text-sm flex items-center gap-1.5">
            <Volume2 className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
            默认预置音色试听
          </CardTitle>
          <CardDescription className="text-xs">
            直接试听各引擎内置音色，首次生成会自动本地缓存；不合胃口可在下方上传或录制专属干声。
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

        <div className="grid grid-cols-2 lg:grid-cols-3 gap-2 min-w-0">
          {activeList.map((preset) => {
            const source =
              tab === 'gemini'
                ? 'gemini-preset'
                : preset.id === 'default'
                  ? 'local-default'
                  : 'local-preset';
            const key = `library-preset:${tab}:${preset.id}`;
            const isLoading = preview.loadingKey === key;
            const isPlaying = preview.playingKey === key;
            const actionLabel = isLoading ? '生成中' : isPlaying ? '停止' : '试听';
            const labelParts = preset.label.split(/\s*·\s*/);
            const shortName = labelParts[0] || preset.label;
            const roleSubtitle = labelParts.slice(1).join(' · ');
            const mobileSubtitle = roleSubtitle || preset.tone || '';

            return (
              <div
                key={preset.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-2 rounded-lg bg-muted/40 px-2.5 py-2 sm:px-3 sm:py-2.5 min-w-0 overflow-hidden"
              >
                <div className="flex items-center justify-between gap-1.5 min-w-0 sm:flex-1 sm:flex-col sm:items-start sm:gap-0.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="sm:hidden text-xs font-semibold text-foreground truncate"
                      title={preset.label}
                    >
                      {shortName}
                    </span>
                    <span
                      className="hidden sm:inline text-xs font-medium text-foreground truncate"
                      title={preset.label}
                    >
                      {preset.label}
                    </span>
                    {preset.language && (
                      <Badge
                        variant="secondary"
                        className="hidden sm:inline-flex min-w-0 shrink text-xs px-1.5 py-0 h-5"
                      >
                        {preset.language}
                      </Badge>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant={isPlaying ? 'default' : 'outline'}
                    size="icon-sm"
                    aria-label={`${actionLabel} ${preset.label}`}
                    onClick={() =>
                      void preview.togglePreview({
                        key,
                        source,
                        voiceId: preset.id,
                        engine: tab,
                      })
                    }
                    className="sm:hidden shrink-0 h-7 w-7"
                  >
                    {isLoading ? (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    ) : isPlaying ? (
                      <Square className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <Volume2 className="h-3 w-3" aria-hidden="true" />
                    )}
                  </Button>
                  {preset.tone && (
                    <p className="hidden sm:block text-xs text-muted-foreground truncate w-full">
                      {preset.tone}
                    </p>
                  )}
                </div>

                {mobileSubtitle && (
                  <p
                    className="sm:hidden text-xs text-muted-foreground truncate"
                    title={preset.tone ? `${preset.label}（${preset.tone}）` : preset.label}
                  >
                    {mobileSubtitle}
                  </p>
                )}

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
                  className="hidden sm:inline-flex shrink-0 h-7 px-2.5 text-xs"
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
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
