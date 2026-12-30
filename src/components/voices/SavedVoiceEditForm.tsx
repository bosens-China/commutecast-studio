import { Check, Loader2, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

export interface SavedVoiceEditDraft {
  name: string;
  persona: string;
  referenceText: string;
}

interface SavedVoiceEditFormProps {
  voiceId: string;
  draft: SavedVoiceEditDraft;
  isSaving: boolean;
  isTranscribing: boolean;
  onChangeDraft: (patch: Partial<SavedVoiceEditDraft>) => void;
  onAutoTranscribe: () => void;
  onCancel: () => void;
  onSave: () => void;
}

export function SavedVoiceEditForm({
  voiceId,
  draft,
  isSaving,
  isTranscribing,
  onChangeDraft,
  onAutoTranscribe,
  onCancel,
  onSave,
}: SavedVoiceEditFormProps) {
  const isBusy = isSaving || isTranscribing;

  return (
    <div className="rounded-lg bg-muted/40 p-3 flex flex-col gap-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`edit-voice-name-${voiceId}`} className="text-xs">
            音色名称
          </Label>
          <Input
            id={`edit-voice-name-${voiceId}`}
            value={draft.name}
            maxLength={40}
            onChange={(e) => onChangeDraft({ name: e.target.value })}
            className="h-8 text-xs bg-background"
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`edit-voice-persona-${voiceId}`} className="text-xs">
            人设与风格描述
          </Label>
          <Input
            id={`edit-voice-persona-${voiceId}`}
            value={draft.persona}
            maxLength={200}
            onChange={(e) => onChangeDraft({ persona: e.target.value })}
            placeholder="例如：自然清晰、适合通勤播客"
            className="h-8 text-xs bg-background"
          />
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor={`edit-voice-reftext-${voiceId}`} className="text-xs">
            干声对应参考文本
          </Label>
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={isBusy}
            onClick={onAutoTranscribe}
          >
            {isTranscribing ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-3 w-3" aria-hidden="true" />
            )}
            {isTranscribing ? '识别中...' : 'AI 自动识别'}
          </Button>
        </div>
        <Textarea
          id={`edit-voice-reftext-${voiceId}`}
          value={draft.referenceText}
          maxLength={400}
          rows={2}
          onChange={(e) => onChangeDraft({ referenceText: e.target.value })}
          placeholder="输入这段干声对应的逐字稿，提升克隆自然度..."
          className="text-xs bg-background"
        />
      </div>

      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" disabled={isSaving} onClick={onCancel}>
          取消
        </Button>
        <Button type="button" size="sm" disabled={isSaving || !draft.name.trim()} onClick={onSave}>
          {isSaving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {isSaving ? '保存中...' : '保存'}
        </Button>
      </div>
    </div>
  );
}
