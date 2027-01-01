import { AlertTriangle, Users } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import type { VoiceCastingValidationResult } from '../../types';

interface VoiceCastingGuardBannerProps {
  validation: VoiceCastingValidationResult;
  allowDuplicateVoices: boolean;
  onToggleAllowDuplicateVoices: (next: boolean) => void;
  onOpenVoiceLibrary?: () => void;
  onRefreshVoices?: () => Promise<void>;
  checkboxId?: string;
}

export function VoiceCastingGuardBanner({
  validation,
  allowDuplicateVoices,
  onToggleAllowDuplicateVoices,
  onOpenVoiceLibrary,
  checkboxId = 'allow-duplicate-voices-check',
}: VoiceCastingGuardBannerProps) {
  if (validation.ok) return null;

  const canOverrideWithCheckbox = validation.issues.every(
    (issue) => issue.code !== 'UNRESOLVED_CUSTOM_VOICE'
  );

  return (
    <Alert className="border-amber-500/40 bg-amber-500/[0.06] dark:bg-amber-500/10">
      <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
      <AlertDescription className="flex flex-col gap-3 text-xs min-w-0">
        <div className="space-y-1 min-w-0">
          <div className="font-medium text-foreground">
            多角色音色防撞检查（需 {validation.requiredSpeakerCount} 个不同音色，当前{' '}
            <span className="tabular-nums">{validation.uniqueVoiceCount}</span> 个）
          </div>
          <ul className="space-y-1 text-muted-foreground leading-relaxed">
            {validation.issues.map((issue, idx) => (
              <li key={`${issue.code}-${idx}`} className="break-words">
                {issue.message}
              </li>
            ))}
          </ul>
        </div>

        {onOpenVoiceLibrary && (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="xs" onClick={onOpenVoiceLibrary}>
              <Users className="h-3 w-3" aria-hidden="true" />
              前往音色库录制 / 上传新音色
            </Button>
          </div>
        )}

        {canOverrideWithCheckbox && (
          <label
            htmlFor={checkboxId}
            className="flex items-center gap-2 pt-2 border-t border-border/60 text-foreground cursor-pointer select-none"
          >
            <Checkbox
              id={checkboxId}
              checked={allowDuplicateVoices}
              onCheckedChange={(checked) => onToggleAllowDuplicateVoices(Boolean(checked))}
            />
            <span className="leading-snug">我已知晓将共用同一音色，仍继续合成</span>
          </label>
        )}
      </AlertDescription>
    </Alert>
  );
}
