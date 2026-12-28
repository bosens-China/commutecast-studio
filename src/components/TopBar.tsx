import { Menu, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { AppView, WorkflowStep } from '../types';

interface TopBarProps {
  activeView: AppView;
  workflowStep: WorkflowStep;
  onResetSession: () => void;
  onOpenMobileMenu: () => void;
}

const STEP_LABELS: Record<WorkflowStep, string> = {
  1: '1. 素材输入',
  2: '2. AI 改写',
  3: '3. 音频合成',
};

export function TopBar({
  activeView,
  workflowStep,
  onResetSession,
  onOpenMobileMenu,
}: TopBarProps) {
  const breadcrumbText =
    activeView === 'workflow'
      ? `制作工作流 / ${STEP_LABELS[workflowStep]}`
      : activeView === 'queue'
        ? '批量任务队列'
        : activeView === 'library'
          ? '车载音频库'
          : activeView === 'voices'
            ? '音色库'
            : activeView === 'keys'
              ? '密钥与用量'
              : '引擎与硬件';

  return (
    <header className="sticky top-0 z-30 h-14 bg-background/95 backdrop-blur border-b border-border px-4 sm:px-6 flex items-center justify-between gap-4">
      <div className="flex items-center gap-2.5 min-w-0">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onOpenMobileMenu}
          aria-label="打开导航菜单"
          className="lg:hidden -ml-1"
        >
          <Menu className="h-4 w-4" />
        </Button>
        <span className="text-sm font-medium text-foreground whitespace-nowrap truncate">
          {breadcrumbText}
        </span>
      </div>

      <div className="shrink-0">
        <Button type="button" variant="outline" size="sm" onClick={onResetSession} className="h-8">
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          新建播客
        </Button>
      </div>
    </header>
  );
}
