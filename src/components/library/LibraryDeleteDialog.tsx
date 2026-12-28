import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { PodcastEpisode } from '../../types';

export type LibraryDeleteTarget =
  | { mode: 'audio'; episode: PodcastEpisode }
  | { mode: 'branch'; episode: PodcastEpisode; siblingCount: number }
  | { mode: 'group'; branches: PodcastEpisode[] }
  | { mode: 'series'; title: string; episodes: PodcastEpisode[] }
  | { mode: 'batch'; episodes: PodcastEpisode[] };

export function getDeleteTargetEpisodes(target: LibraryDeleteTarget): PodcastEpisode[] {
  if (target.mode === 'batch' || target.mode === 'series') return target.episodes;
  if (target.mode === 'group') return target.branches;
  return [target.episode];
}

export function narrowDeleteTarget(
  target: LibraryDeleteTarget,
  deletedIds: Set<string>
): LibraryDeleteTarget | null {
  if (deletedIds.size === 0) return target;
  if (target.mode === 'batch') {
    const remaining = target.episodes.filter((e) => !deletedIds.has(e.id));
    return remaining.length > 0 ? { mode: 'batch', episodes: remaining } : null;
  }
  if (target.mode === 'series') {
    const remaining = target.episodes.filter((e) => !deletedIds.has(e.id));
    return remaining.length > 0
      ? { mode: 'series', title: target.title, episodes: remaining }
      : null;
  }
  if (target.mode === 'group') {
    const remaining = target.branches.filter((e) => !deletedIds.has(e.id));
    return remaining.length > 0 ? { mode: 'group', branches: remaining } : null;
  }
  return deletedIds.has(target.episode.id) ? null : target;
}

interface LibraryDeleteDialogProps {
  target: LibraryDeleteTarget | null;
  isDeleting: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
}

export function LibraryDeleteDialog({
  target,
  isDeleting,
  error,
  onClose,
  onConfirm,
}: LibraryDeleteDialogProps) {
  const title =
    target?.mode === 'batch'
      ? '批量删除播客'
      : target?.mode === 'series'
        ? '删除整套系列音频'
        : target?.mode === 'group'
          ? '删除整组音频'
          : target?.mode === 'branch'
            ? '删除当前分支'
            : '删除音频';

  const description =
    target?.mode === 'batch'
      ? `确定要批量删除已选的 ${target.episodes.length} 期播客吗？对应的本地音频文件都会被永久移除，且无法撤销。`
      : target?.mode === 'series'
        ? `确定要删除系列「${target.title}」的全部 ${target.episodes.length} 期音频吗？对应的本地 MP3 文件将被永久移除且无法撤销（长视频章节本目录仍会保留）。`
        : target?.mode === 'group'
          ? `确定要删除「${target.branches[0]?.title}」及其全部 ${target.branches.length} 个分支吗？对应的本地音频文件都会被永久移除，且无法撤销。`
          : target?.mode === 'branch'
            ? `确定要删除分支「${target.episode.branchLabel || target.episode.title}」吗？该分支的本地音频文件将被移除，其余 ${target.siblingCount} 个分支会保留。`
            : `确定要删除音频「${target?.episode.title}」吗？此操作会移除该期播客及本地音频文件，且无法撤销。`;

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!open && !isDeleting) onClose();
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={isDeleting} onClick={onClose}>
            取消
          </Button>
          <Button type="button" variant="destructive" disabled={isDeleting} onClick={onConfirm}>
            {isDeleting ? '删除中…' : '确认删除'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
