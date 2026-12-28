import { AlertCircle, Loader2, Square, Volume2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { SpeakerBinding, TtsEngine } from '../../types';
import type { BindingOption } from './branchBindingHelpers';

interface VoicePreviewController {
  loadingKey: string | null;
  playingKey: string | null;
  error: string | null;
  stop: () => void;
  clearError: () => void;
  togglePreview: (params: {
    key: string;
    source: SpeakerBinding['source'];
    voiceId: string;
    engine: TtsEngine;
  }) => Promise<void>;
}

interface BranchSpeakerBindingsSectionProps {
  ttsEngine: TtsEngine;
  speakers: string[];
  bindingOptions: BindingOption[];
  bindingsBySpeaker: Record<string, SpeakerBinding>;
  preview: VoicePreviewController;
  resolveOption: (speaker: string, idx: number) => BindingOption;
  onEngineChange: (engine: TtsEngine) => void;
  onUpdateBinding: (speaker: string, patch: Partial<SpeakerBinding>) => void;
}

export function BranchSpeakerBindingsSection({
  ttsEngine,
  speakers,
  bindingOptions,
  bindingsBySpeaker,
  preview,
  resolveOption,
  onEngineChange,
  onUpdateBinding,
}: BranchSpeakerBindingsSectionProps) {
  return (
    <div className="space-y-3 rounded-lg border border-border p-3.5 bg-muted/20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium">合成引擎与角色音色</span>
        <Tabs
          value={ttsEngine}
          onValueChange={(v) => {
            preview.stop();
            preview.clearError();
            onEngineChange(v as TtsEngine);
          }}
        >
          <TabsList className="h-7">
            <TabsTrigger value="mimo" className="text-xs px-2">
              MiMo
            </TabsTrigger>
            <TabsTrigger value="local" className="text-xs px-2">
              本地 TTS
            </TabsTrigger>
            <TabsTrigger value="gemini" className="text-xs px-2">
              Gemini
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {preview.error && (
        <div className="flex items-start gap-1.5 rounded-md bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
          <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{preview.error}</span>
        </div>
      )}

      <div className="space-y-2.5">
        {speakers.map((spk, idx) => {
          const currentOpt = resolveOption(spk, idx);
          const previewKey = currentOpt ? `branch:${spk}:${currentOpt.value}` : '';
          const isLoading = previewKey !== '' && preview.loadingKey === previewKey;
          const isPlaying = previewKey !== '' && preview.playingKey === previewKey;
          return (
            <div
              key={spk}
              className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center rounded-md border border-border/70 bg-background p-2.5"
            >
              <div className="sm:col-span-3 text-xs font-medium truncate">〔{spk}〕</div>
              <div className="sm:col-span-5 flex items-center gap-1.5 min-w-0">
                <Select
                  value={currentOpt?.value}
                  onValueChange={(val) => {
                    const picked = bindingOptions.find((o) => o.value === val);
                    if (picked) {
                      preview.stop();
                      onUpdateBinding(spk, {
                        source: picked.source,
                        voiceId: picked.voiceId,
                      });
                    }
                  }}
                >
                  <SelectTrigger className="flex-1 min-w-0 h-8 text-xs">
                    <SelectValue>{currentOpt?.label || '选择音色'}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {bindingOptions.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {currentOpt && (
                  <Button
                    type="button"
                    variant={isPlaying ? 'default' : 'outline'}
                    size="icon-sm"
                    title={isPlaying ? `停止试听 ${currentOpt.label}` : `试听 ${currentOpt.label}`}
                    aria-label={
                      isPlaying ? `停止试听 ${currentOpt.label}` : `试听 ${currentOpt.label}`
                    }
                    onClick={() =>
                      void preview.togglePreview({
                        key: previewKey,
                        source: currentOpt.source,
                        voiceId: currentOpt.voiceId,
                        engine: ttsEngine,
                      })
                    }
                    className="h-8 w-8 shrink-0"
                  >
                    {isLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : isPlaying ? (
                      <Square className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </Button>
                )}
              </div>
              <div className="sm:col-span-4">
                <Input
                  value={bindingsBySpeaker[spk]?.style ?? ''}
                  onChange={(e) => onUpdateBinding(spk, { style: e.target.value })}
                  placeholder="语气指导（如：轻松自然）"
                  className="h-8 text-xs"
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
