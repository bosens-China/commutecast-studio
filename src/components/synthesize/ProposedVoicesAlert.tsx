import { Loader2, Sparkles } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import type { SpeakerVoiceConfig } from '../../types';

interface ProposedVoicesAlertProps {
  unresolvedCustomSpeakers: SpeakerVoiceConfig[];
  designingSpeaker: string | null;
  onDesignCustomVoice: (cfg: SpeakerVoiceConfig) => void;
  onOpenVoiceLibrary: () => void;
  onClearProposal: (speaker: string) => void;
}

export function ProposedVoicesAlert({
  unresolvedCustomSpeakers,
  designingSpeaker,
  onDesignCustomVoice,
  onOpenVoiceLibrary,
  onClearProposal,
}: ProposedVoicesAlertProps) {
  if (unresolvedCustomSpeakers.length === 0) return null;

  return (
    <Alert>
      <Sparkles className="h-4 w-4 text-blue-600" aria-hidden="true" />
      <AlertDescription className="space-y-2.5 text-xs">
        <div>
          <strong>声线补全校验：</strong>以下角色在 Skill v2 中提案了新音色（
          {unresolvedCustomSpeakers.map((c) => c.speaker).join('、')}），请选择补全方式后再合成：
        </div>
        <div className="space-y-2">
          {unresolvedCustomSpeakers.map((cfg) => (
            <div
              key={cfg.speaker}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2"
            >
              <div className="min-w-0">
                <span className="font-medium">〔{cfg.speaker}〕</span>
                <span className="text-muted-foreground ml-1.5 font-mono text-[11px]">
                  {cfg.proposedVoiceId}
                </span>
                {cfg.voiceDesignPrompt && (
                  <p className="text-[11px] text-muted-foreground truncate max-w-md mt-0.5">
                    描述：{cfg.voiceDesignPrompt}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <Button
                  type="button"
                  size="xs"
                  disabled={designingSpeaker === cfg.speaker}
                  onClick={() => onDesignCustomVoice(cfg)}
                >
                  {designingSpeaker === cfg.speaker ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Sparkles className="h-3 w-3" />
                  )}
                  一键按 AI 描述生成声线并入库
                </Button>
                <Button type="button" variant="outline" size="xs" onClick={onOpenVoiceLibrary}>
                  去音色库上传/录制
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => onClearProposal(cfg.speaker)}
                >
                  改选已有预置音色
                </Button>
              </div>
            </div>
          ))}
        </div>
      </AlertDescription>
    </Alert>
  );
}
