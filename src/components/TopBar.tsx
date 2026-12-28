import { Menu, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from 'cn';
import type { AppView, WorkflowStep } from '../types';

interface TopBarProps {
  activeView: AppView;
  workflowStep: WorkflowStep;
  onSelectStep: (step: WorkflowStep) => void;
  onResetSession: () => void;
  onOpenMobileMenu: () => void;
}

const STEP_ITEMS: Array<{ step: WorkflowStep; label: string }> = [
  { step: 1, label: '1. 素材输入' },
  { step: 2, label: '2. AI 改写' },
  { step: 3, label: '3. 音频合成' },
];

export function TopBar({
  activeView,
  workflowStep,
  onSelectStep,
  onResetSession,
  onOpenMobileMenu,
}: TopBarProps) {
  const breadcrumbText =
    activeView === 'workflow'
      ? `制作工作流 / ${STEP_ITEMS.find((s) => s.step === workflowStep)?.label ?? ''}`
      : activeView === 'queue'
        ? '批量任务队列'
        : activeView === 'library'
          ? '车载音频库'
          : '引擎与硬件配置';

  return (
    <header className="sticky top-0 z-30 h-14 bg-background/95 backdrop-blur border-b border-border px-4 sm:px-6 flex items-center justify-between gap-4">
      {/* Left: mobile menu + breadcrumb */}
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

      {/* Center: clean step switcher when in workflow */}
      {activeView === 'workflow' && (
        <nav aria-label="工作流步骤切换" className="hidden md:flex items-center gap-1">
          {STEP_ITEMS.map(({ step, label }, idx) => {
            const active = workflowStep === step;
            return (
              <div key={step} className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onSelectStep(step)}
                  className={cn(
                    'px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap',
                    active
                      ? 'bg-secondary text-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {label}
                </button>
                {idx < STEP_ITEMS.length - 1 && (
                  <span className="text-muted-foreground/40 text-xs select-none" aria-hidden="true">
                    /
                  </span>
                )}
              </div>
            );
          })}
        </nav>
      )}

      {/* Right: single calm secondary action */}
      <div className="shrink-0">
        <Button type="button" variant="outline" size="sm" onClick={onResetSession}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          新建播客
        </Button>
      </div>
    </header>
  );
}
