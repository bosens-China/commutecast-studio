import { type FormEvent, useId, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { PodcastEpisode } from '../../types';

export interface RenameEpisodeDialogProps {
  open: boolean;
  episode: PodcastEpisode | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: (patch: { title: string; branchLabel?: string }) => Promise<void> | void;
}

interface RenameEpisodeFormProps {
  episode: PodcastEpisode;
  saving: boolean;
  onSavingChange: (saving: boolean) => void;
  onCancel: () => void;
  onConfirm: (patch: { title: string; branchLabel?: string }) => Promise<void> | void;
  onSuccess: () => void;
}

function RenameEpisodeForm({
  episode,
  saving,
  onSavingChange,
  onCancel,
  onConfirm,
  onSuccess,
}: RenameEpisodeFormProps) {
  const titleId = useId();
  const branchId = useId();
  const [title, setTitle] = useState(episode.title);
  const [branchLabel, setBranchLabel] = useState(episode.branchLabel ?? '');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('播客标题不能为空');
      return;
    }

    const trimmedBranch = branchLabel.trim();
    setError(null);
    onSavingChange(true);
    try {
      await onConfirm({
        title: trimmedTitle,
        branchLabel: trimmedBranch,
      });
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请稍后重试');
    } finally {
      onSavingChange(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>重命名播客</DialogTitle>
        <DialogDescription>
          修改该单集的显示标题，或为不同音色版本补充简短的分支标签。
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-3.5">
        <div className="grid gap-1.5">
          <Label htmlFor={titleId}>单集标题</Label>
          <Input
            id={titleId}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (error) setError(null);
            }}
            placeholder="输入播客标题"
            disabled={saving}
            autoFocus
            maxLength={120}
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor={branchId}>
            分支标签
            <span className="text-xs font-normal text-muted-foreground">可选</span>
          </Label>
          <Input
            id={branchId}
            value={branchLabel}
            onChange={(e) => setBranchLabel(e.target.value)}
            placeholder="例如：女声通勤版 / 双人深度版"
            disabled={saving}
            maxLength={40}
          />
        </div>

        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
          取消
        </Button>
        <Button type="submit" disabled={saving || !title.trim()}>
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
          保存
        </Button>
      </DialogFooter>
    </form>
  );
}

export function RenameEpisodeDialog({
  open,
  episode,
  onOpenChange,
  onConfirm,
}: RenameEpisodeDialogProps) {
  const [saving, setSaving] = useState(false);

  return (
    <Dialog
      open={open && Boolean(episode)}
      onOpenChange={(nextOpen) => {
        if (!saving) onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="sm:max-w-md">
        {open && episode && (
          <RenameEpisodeForm
            key={`${episode.id}:${episode.title}:${episode.branchLabel ?? ''}`}
            episode={episode}
            saving={saving}
            onSavingChange={setSaving}
            onCancel={() => onOpenChange(false)}
            onConfirm={onConfirm}
            onSuccess={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
