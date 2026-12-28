import { ChevronLeft, ChevronRight } from 'lucide-react';

interface ImmersiveBranchPillProps {
  branchIdx: number;
  branchCount: number;
  onStepBranch: (delta: number) => void;
}

export function ImmersiveBranchPill({
  branchIdx,
  branchCount,
  onStepBranch,
}: ImmersiveBranchPillProps) {
  if (branchCount <= 1) return null;
  return (
    <div className="inline-flex items-center gap-0.5 rounded-full bg-foreground/[0.06] border border-foreground/10 px-1.5 py-0.5 text-xs shrink-0">
      <button
        type="button"
        onClick={() => onStepBranch(-1)}
        aria-label="上一分支版本"
        className="p-0.5 rounded-full hover:bg-foreground/10 text-foreground/75 transition-colors"
      >
        <ChevronLeft className="h-3.5 w-3.5" />
      </button>
      <span className="tabular-nums px-1 text-foreground/85 font-medium">
        {branchIdx + 1} / {branchCount}
      </span>
      <button
        type="button"
        onClick={() => onStepBranch(1)}
        aria-label="下一分支版本"
        className="p-0.5 rounded-full hover:bg-foreground/10 text-foreground/75 transition-colors"
      >
        <ChevronRight className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
