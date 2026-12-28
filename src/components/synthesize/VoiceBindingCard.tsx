import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import type { ScriptSegment, SpeakerVoiceConfig, TtsEngine } from '../../types';
import { DEFAULT_VOICE_SPEAKER, estimateReadingMinutes } from '../../utils/podcastPipeline';
import type { BindingOption } from './voiceBindingUtils';

interface VoiceBindingCardProps {
  ttsEngine: TtsEngine;
  speakerVoices: SpeakerVoiceConfig[];
  validSegments: ScriptSegment[];
  totalChars: number;
  bindingOptions: BindingOption[];
  getBindingForSpeaker: (cfg: SpeakerVoiceConfig, idx: number) => BindingOption;
  onSwitchEngine: (engine: TtsEngine) => void;
  onUpdateSpeakerVoice: (speaker: string, patch: Partial<SpeakerVoiceConfig>) => void;
  onOpenVoiceLibrary: () => void;
}

export function VoiceBindingCard({
  ttsEngine,
  speakerVoices,
  validSegments,
  totalChars,
  bindingOptions,
  getBindingForSpeaker,
  onSwitchEngine,
  onUpdateSpeakerVoice,
  onOpenVoiceLibrary,
}: VoiceBindingCardProps) {
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b pb-4">
        <div className="space-y-0.5">
          <CardTitle className="text-sm">
            多角色音色绑定（共 {speakerVoices.length} 位角色 · {totalChars.toLocaleString()} 字 · 约{' '}
            {estimateReadingMinutes(totalChars)} 分钟）
          </CardTitle>
          <CardDescription className="text-xs">
            支持绑定「音色库」干声克隆（~/.commutecast/voices/）或各引擎内置预置音色。
          </CardDescription>
        </div>

        <Tabs value={ttsEngine} onValueChange={(v) => onSwitchEngine(v as TtsEngine)}>
          <TabsList className="h-8">
            <TabsTrigger value="mimo" className="text-xs px-2.5">
              小米 MiMo-V2.5
            </TabsTrigger>
            <TabsTrigger value="local" className="text-xs px-2.5">
              本地代理 TTS
            </TabsTrigger>
            <TabsTrigger value="gemini" className="text-xs px-2.5">
              Gemini TTS
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </CardHeader>

      <CardContent className="p-0 divide-y divide-border">
        {speakerVoices.map((cfg, idx) => {
          const current = getBindingForSpeaker(cfg, idx);
          return (
            <div
              key={cfg.speaker}
              className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center px-4 py-3.5"
            >
              <div className="sm:col-span-3">
                <div className="text-sm font-medium">
                  {cfg.speaker === DEFAULT_VOICE_SPEAKER ? cfg.speaker : `〔${cfg.speaker}〕`}
                </div>
                <div className="text-xs text-muted-foreground font-mono tabular-nums">
                  {validSegments.filter((s) => s.speaker === cfg.speaker).length} 段发言
                </div>
              </div>

              <div className="sm:col-span-5 space-y-1">
                <Label htmlFor={`binding-${cfg.speaker}`} className="text-xs text-muted-foreground">
                  绑定音色
                </Label>
                <Select
                  value={current?.value}
                  onValueChange={(val) => {
                    if (!val) return;
                    const picked = bindingOptions.find((o) => o.value === val);
                    if (!picked) return;
                    onUpdateSpeakerVoice(cfg.speaker, {
                      bindingSource: picked.source,
                      proposedVoiceId: undefined,
                      voiceProfileId: picked.source === 'voice-library' ? picked.voiceId : undefined,
                      mimoVoice: picked.source === 'mimo-preset' ? picked.voiceId : cfg.mimoVoice,
                      localVoice: picked.source === 'local-preset' ? picked.voiceId : cfg.localVoice,
                      cloudVoice:
                        picked.source === 'gemini-preset'
                          ? (picked.voiceId as SpeakerVoiceConfig['cloudVoice'])
                          : cfg.cloudVoice,
                    });
                  }}
                >
                  <SelectTrigger id={`binding-${cfg.speaker}`} className="w-full h-8 text-xs">
                    <SelectValue>{current?.label || '选择音色'}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {bindingOptions.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="sm:col-span-4 space-y-1">
                <Label htmlFor={`style-${cfg.speaker}`} className="text-xs text-muted-foreground">
                  语气指导
                </Label>
                <Textarea
                  id={`style-${cfg.speaker}`}
                  value={cfg.style}
                  rows={2}
                  onChange={(e) => onUpdateSpeakerVoice(cfg.speaker, { style: e.target.value })}
                  className="text-xs leading-relaxed min-h-[56px] resize-y"
                />
              </div>
            </div>
          );
        })}
      </CardContent>

      <CardFooter className="justify-between gap-3 text-xs text-muted-foreground">
        <span>播客标准响度均衡 MP3 · 内嵌封面与 ID3 标签并自动保存至输出目录</span>
        <Button type="button" variant="ghost" size="xs" onClick={onOpenVoiceLibrary}>
          管理音色库 →
        </Button>
      </CardFooter>
    </Card>
  );
}
