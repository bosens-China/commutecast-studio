import { useMemo, useState } from 'react';
import { AlertCircle, Loader2, Square, Volume2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useVoicePreview } from '../../hooks/useVoicePreview';
import type { LocalTtsCapabilities, PresetVoiceOption, TtsEngine } from '../../types';
import { FALLBACK_GEMINI_PRESETS, FALLBACK_MIMO_PRESETS } from '../synthesize/voiceBindingUtils';

interface PresetVoicePreviewCardProps {
  activeTtsEngine: TtsEngine;
  mimoPresets: PresetVoiceOption[];
  geminiPresets: PresetVoiceOption[];
  localCapabilities: LocalTtsCapabilities | null;
}

export function PresetVoicePreviewCard({
  activeTtsEngine,
  mimoPresets,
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

  const effectiveMimo = mimoPresets.length > 0 ? mimoPresets : FALLBACK_MIMO_PRESETS;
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

  const activeList =
    tab === 'mimo' ? effectiveMimo : tab === 'gemini' ? effectiveGemini : localPresets;

  return (
    <Card>
      <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-4">
        <div className="space-y-0.5 min-w-0">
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
          <TabsList className="grid grid-cols-3 h-8 w-full sm:w-auto">
            <TabsTrigger value="mimo" className="text-xs px-2.5">
              MiMo
            </TabsTrigger>
            <TabsTrigger value="gemini" className="text-xs px-2.5">
              Gemini
            </TabsTrigger>
            <TabsTrigger value="local" className="text-xs px-2.5">
              本地预置
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </CardHeader>

      <CardContent className="pt-4 space-y-3">
        {preview.error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            <AlertDescription className="text-xs">{preview.error}</AlertDescription>
          </Alert>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {activeList.map((preset) => {
            const source =
              tab === 'mimo'
                ? 'mimo-preset'
                : tab === 'gemini'
                  ? 'gemini-preset'
                  : preset.id === 'default'
                    ? 'local-default'
                    : 'local-preset';
            const key = `library-preset:${tab}:${preset.id}`;
            const isLoading = preview.loadingKey === key;
            const isPlaying = preview.playingKey === key;

            return (
              <div
                key={preset.id}
                className="flex items-center justify-between gap-2.5 rounded-lg bg-muted/40 px-3 py-2.5"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-medium text-foreground truncate">
                      {preset.label}
                    </span>
                    {preset.language && (
                      <Badge variant="secondary" className="min-w-0 shrink text-xs px-1.5 py-0 h-5">
                        {preset.language}
                      </Badge>
                    )}
                  </div>
                  {preset.tone && (
                    <p className="text-xs text-muted-foreground truncate">{preset.tone}</p>
                  )}
                </div>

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
                  className="shrink-0 h-7 px-2.5 text-xs"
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
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
