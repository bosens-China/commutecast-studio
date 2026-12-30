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
    <div className="inline-flex items-center rounded-full bg-foreground/[0.06] border border-foreground/10 p-0.5 text-xs shrink-0">
      <button
        type="button"
        onClick={() => onStepBranch(-1)}
        aria-label="上一分支版本"
        className="inline-flex h-8 w-8 min-h-8 min-w-8 items-center justify-center rounded-full hover:bg-foreground/10 text-foreground/75 hover:text-foreground transition-colors cursor-pointer"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      </button>
      <span className="tabular-nums px-1 text-foreground/85 font-medium select-none">
        {branchIdx + 1} / {branchCount}
      </span>
      <button
        type="button"
        onClick={() => onStepBranch(1)}
        aria-label="下一分支版本"
        className="inline-flex h-8 w-8 min-h-8 min-w-8 items-center justify-center rounded-full hover:bg-foreground/10 text-foreground/75 hover:text-foreground transition-colors cursor-pointer"
      >
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
