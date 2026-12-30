import { AlertCircle, BookOpen, Loader2, Sparkles } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface ProjectSelectionBarProps {
  selectedCount: number;
  submitting: boolean;
  disabled: boolean;
  hasMiniPlayer: boolean;
  onClear: () => void;
  onGenerate: () => void;
}

export function ProjectSelectionBar({
  selectedCount,
  submitting,
  disabled,
  hasMiniPlayer,
  onClear,
  onGenerate,
}: ProjectSelectionBarProps) {
  if (selectedCount === 0) return null;

  return (
    <div
      className={cn(
        'sticky z-30 rounded-xl border border-border bg-background/95 backdrop-blur-md shadow-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3',
        hasMiniPlayer
          ? 'bottom-[calc(9rem+env(safe-area-inset-bottom))] lg:bottom-24'
          : 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))] lg:bottom-4'
      )}
    >
      <div className="flex items-center gap-2 text-sm min-w-0">
        <span className="font-semibold tabular-nums text-foreground">已选 {selectedCount} 章</span>
        <span className="text-xs text-muted-foreground hidden sm:inline">
          将按顺序切片精写并合成 MP3，你可以随时离开页面
        </span>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <Button type="button" variant="ghost" size="sm" disabled={submitting} onClick={onClear}>
          取消
        </Button>
        <Button type="button" size="sm" disabled={submitting || disabled} onClick={onGenerate}>
          {submitting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          加入后台生成（{selectedCount} 章）
        </Button>
      </div>
    </div>
  );
}

interface ProjectDeleteDialogProps {
  open: boolean;
  projectTitle: string;
  deleting: boolean;
  error?: string | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

export function ProjectDeleteDialog({
  open,
  projectTitle,
  deleting,
  error,
  onOpenChange,
  onConfirm,
}: ProjectDeleteDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !deleting) onOpenChange(false);
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>删除长视频章节本</DialogTitle>
          <DialogDescription>
            确定要删除「{projectTitle}
            」的章节目录记录吗？已生成的播客音频仍会保留在播客库中，但此项目目录不可恢复。
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={deleting}
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button type="button" variant="destructive" disabled={deleting} onClick={onConfirm}>
            {deleting ? '删除中…' : '确认删除'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ProjectEmptyStateCard(props: {
  mode: 'loading' | 'error' | 'planning' | 'extracting' | 'empty';
  errorMessage?: string | null;
  replanning?: boolean;
  planDisabled?: boolean;
  onBack?: () => void;
  onReplan?: () => void;
}) {
  if (props.mode === 'loading') {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
        <p className="text-sm">正在加载长视频章节本…</p>
      </div>
    );
  }
  if (props.mode === 'error') {
    return (
      <Card className="py-12">
        <CardContent className="flex flex-col items-center gap-4 text-center">
          <AlertCircle className="h-8 w-8 text-destructive" aria-hidden="true" />
          <div className="flex flex-col gap-1">
            <h1 className="text-base font-semibold">无法打开该章节本</h1>
            <p className="text-xs text-muted-foreground">
              {props.errorMessage || '该项目可能已被删除或链接无效。'}
            </p>
          </div>
          <Button type="button" onClick={props.onBack}>
            返回制作台
          </Button>
        </CardContent>
      </Card>
    );
  }
  if (props.mode === 'planning' || props.mode === 'extracting') {
    return (
      <Card className="py-12">
        <CardContent className="flex flex-col items-center gap-3 text-center">
          <Loader2 className="h-6 w-6 animate-spin text-amber-600" aria-hidden="true" />
          <h2 className="text-sm font-medium">
            {props.mode === 'extracting' ? '正在提取原视频完整字幕…' : '正在通读全片规划章节目录…'}
          </h2>
          <p className="text-xs text-muted-foreground max-w-md">
            超长视频会按时间窗口完整通读并合并去重，完成后这里会自动展示全部章节供你按需勾选。
          </p>
        </CardContent>
      </Card>
    );
  }
  return (
    <Card className="py-12">
      <CardContent className="flex flex-col items-center gap-3 text-center">
        <BookOpen className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
        <h2 className="text-sm font-medium">还没有规划章节目录</h2>
        <p className="text-xs text-muted-foreground max-w-sm">
          点击下方按钮，由 AI 通读带时间轴的完整字幕，为你拆出可按章点选的目录。
        </p>
        <Button
          type="button"
          size="sm"
          disabled={props.replanning || props.planDisabled}
          onClick={props.onReplan}
        >
          {props.replanning ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          立即规划目录
        </Button>
      </CardContent>
    </Card>
  );
}
