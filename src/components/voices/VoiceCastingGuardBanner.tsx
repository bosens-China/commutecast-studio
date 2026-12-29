import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Sparkles, Users } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import type { VoiceCastingValidationResult, VoiceProfile } from '../../types';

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
  onRefreshVoices,
  checkboxId = 'allow-duplicate-voices-check',
}: VoiceCastingGuardBannerProps) {
  const [generatingPack, setGeneratingPack] = useState(false);
  const [packError, setPackError] = useState<string | null>(null);
  const [packNotice, setPackNotice] = useState<string | null>(null);

  if (validation.ok) return null;

  const canOverrideWithCheckbox = validation.issues.every(
    (issue) => issue.code !== 'UNRESOLVED_CUSTOM_VOICE'
  );

  const handleGenerateStarterPack = async () => {
    setPackError(null);
    setPackNotice(null);
    setGeneratingPack(true);
    try {
      const res = await fetch('/api/voices/generate-starter-pack', { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        hint?: string;
        created?: VoiceProfile[];
      };
      if (!res.ok) {
        setPackError(
          data.hint
            ? `${data.error || '生成失败'}：${data.hint}`
            : data.error || '当前未配置支持 VoiceDesign 的引擎，请前往音色库录制或上传干声。'
        );
        return;
      }
      if (onRefreshVoices) await onRefreshVoices();
      setPackNotice(
        `已生成 ${data.created?.length ?? 3} 条默认搭档声线并存入音色库，可直接为不同角色分配不同声音。`
      );
    } catch (err) {
      setPackError(err instanceof Error ? err.message : '生成声线包请求失败，请前往音色库操作。');
    } finally {
      setGeneratingPack(false);
    }
  };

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

        <div className="flex flex-wrap items-center gap-2">
          {onOpenVoiceLibrary && (
            <Button type="button" variant="outline" size="xs" onClick={onOpenVoiceLibrary}>
              <Users className="h-3 w-3" aria-hidden="true" />
              前往音色库录制 / 上传新音色
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            size="xs"
            disabled={generatingPack}
            onClick={() => void handleGenerateStarterPack()}
          >
            {generatingPack ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-3 w-3" aria-hidden="true" />
            )}
            {generatingPack ? '正在生成声线包…' : '一键生成默认搭档声线包'}
          </Button>
        </div>

        {packNotice && (
          <div className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="break-words">{packNotice}</span>
          </div>
        )}
        {packError && <p className="text-destructive break-words">{packError}</p>}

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
