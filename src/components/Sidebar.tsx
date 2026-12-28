import {
  AudioWaveform,
  Check,
  Cpu,
  Headphones,
  KeyRound,
  ListOrdered,
  Mic,
  Moon,
  Radio,
  Sparkles,
  Sun,
  Users,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { cn } from 'cn';
import type { AppView, EngineSettings, WorkflowStep } from '../types';

interface SidebarProps {
  activeView: AppView;
  workflowStep: WorkflowStep;
  hasTranscript: boolean;
  hasScript: boolean;
  episodeCount: number;
  voiceCount: number;
  queuePendingCount: number;
  queueRunning: boolean;
  readinessLoading: boolean;
  readinessMissingCount: number;
  engineSettings: EngineSettings;
  theme: 'light' | 'dark';
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectView: (view: AppView) => void;
  onSelectStep: (step: WorkflowStep) => void;
  onOpenQuickSetup: () => void;
  onToggleTheme: () => void;
}

export function Sidebar({
  activeView,
  workflowStep,
  hasTranscript,
  hasScript,
  episodeCount,
  voiceCount,
  queuePendingCount,
  queueRunning,
  readinessLoading,
  readinessMissingCount,
  engineSettings,
  theme,
  mobileOpen,
  onCloseMobile,
  onSelectView,
  onSelectStep,
  onOpenQuickSetup,
  onToggleTheme,
}: SidebarProps) {
  const steps: Array<{
    step: WorkflowStep;
    title: string;
    icon: typeof Mic;
    done: boolean;
  }> = [
    { step: 1, title: '1. 素材输入', icon: Mic, done: hasTranscript },
    { step: 2, title: '2. AI 改写', icon: Sparkles, done: hasScript },
    { step: 3, title: '3. 音频合成', icon: AudioWaveform, done: false },
  ];

  const handleStepClick = (step: WorkflowStep) => {
    onSelectView('workflow');
    onSelectStep(step);
    onCloseMobile();
  };

  const handleViewClick = (view: AppView) => {
    onSelectView(view);
    onCloseMobile();
  };

  const navContent = (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      {/* Brand */}
      <div className="flex h-14 items-center gap-2.5 px-4 border-b border-sidebar-border">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <Radio className="h-3.5 w-3.5" aria-hidden="true" />
        </div>
        <span className="font-semibold text-sm tracking-tight whitespace-nowrap truncate">
          晨途播客工坊
        </span>
      </div>

      {/* Navigation */}
      <nav aria-label="主工作台导航" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        <div className="space-y-1">
          <p className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">制作工作流</p>
          {steps.map(({ step, title, icon: Icon, done }) => {
            const isActive = activeView === 'workflow' && workflowStep === step;
            return (
              <button
                key={step}
                type="button"
                onClick={() => handleStepClick(step)}
                className={cn(
                  'w-full flex items-center justify-between gap-2 px-2.5 h-9 rounded-md text-sm transition-colors',
                  isActive
                    ? 'bg-sidebar-accent text-sidebar-accent-foreground font-medium'
                    : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
                )}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate whitespace-nowrap">{title}</span>
                </span>
                {done && (
                  <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                )}
              </button>
            );
          })}
        </div>

        <Separator />

        <div className="space-y-1">
          <p className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">队列与资源</p>

          <button
            type="button"
            onClick={() => handleViewClick('queue')}
            className={cn(
              'w-full flex items-center justify-between gap-2 px-2.5 h-9 rounded-md text-sm transition-colors',
              activeView === 'queue'
                ? 'bg-sidebar-accent text-sidebar-accent-foreground font-medium'
                : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
            )}
          >
            <span className="flex items-center gap-2.5 whitespace-nowrap">
              <ListOrdered className="h-4 w-4 shrink-0" aria-hidden="true" />
              批量任务队列
            </span>
            <span
              className={cn(
                'font-mono text-xs tabular-nums whitespace-nowrap',
                queueRunning
                  ? 'text-amber-600 dark:text-amber-400 font-medium'
                  : 'text-muted-foreground'
              )}
            >
              {queueRunning ? `运行 · ${queuePendingCount}` : queuePendingCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleViewClick('library')}
            className={cn(
              'w-full flex items-center justify-between gap-2 px-2.5 h-9 rounded-md text-sm transition-colors',
              activeView === 'library'
                ? 'bg-sidebar-accent text-sidebar-accent-foreground font-medium'
                : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
            )}
          >
            <span className="flex items-center gap-2.5 whitespace-nowrap">
              <Headphones className="h-4 w-4 shrink-0" aria-hidden="true" />
              车载音频库
            </span>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              {episodeCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleViewClick('voices')}
            className={cn(
              'w-full flex items-center justify-between gap-2 px-2.5 h-9 rounded-md text-sm transition-colors',
              activeView === 'voices'
                ? 'bg-sidebar-accent text-sidebar-accent-foreground font-medium'
                : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
            )}
          >
            <span className="flex items-center gap-2.5 whitespace-nowrap">
              <Users className="h-4 w-4 shrink-0" aria-hidden="true" />
              音色库
            </span>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              {voiceCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleViewClick('keys')}
            className={cn(
              'w-full flex items-center justify-between gap-2 px-2.5 h-9 rounded-md text-sm transition-colors',
              activeView === 'keys'
                ? 'bg-sidebar-accent text-sidebar-accent-foreground font-medium'
                : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
            )}
          >
            <span className="flex items-center gap-2.5 whitespace-nowrap">
              <KeyRound className="h-4 w-4 shrink-0" aria-hidden="true" />
              密钥与用量
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleViewClick('engines')}
            className={cn(
              'w-full flex items-center justify-between gap-2 px-2.5 h-9 rounded-md text-sm transition-colors',
              activeView === 'engines'
                ? 'bg-sidebar-accent text-sidebar-accent-foreground font-medium'
                : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
            )}
          >
            <span className="flex items-center gap-2.5 whitespace-nowrap">
              <Cpu className="h-4 w-4 shrink-0" aria-hidden="true" />
              引擎与硬件
            </span>
            <span className="text-xs text-muted-foreground whitespace-nowrap">
              {engineSettings.asrMode === 'local' || engineSettings.ttsMode === 'local'
                ? '本地'
                : '云端'}
            </span>
          </button>
        </div>
      </nav>

      {/* Footer */}
      <div className="p-3 border-t border-sidebar-border space-y-2.5">
        <button
          type="button"
          onClick={() => {
            onOpenQuickSetup();
            onCloseMobile();
          }}
          className={cn(
            'w-full flex items-center justify-between gap-2 px-2.5 h-8 rounded-md border text-xs transition-colors',
            readinessLoading
              ? 'border-border bg-muted/40 text-muted-foreground'
              : readinessMissingCount === 0
                ? 'border-emerald-600/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/15'
                : 'border-amber-600/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/15'
          )}
        >
          <span className="font-medium whitespace-nowrap truncate">
            {readinessLoading
              ? '检测环境中…'
              : readinessMissingCount === 0
                ? `环境就绪 · ${
                    engineSettings.ttsEngine === 'mimo'
                      ? 'MiMo'
                      : engineSettings.ttsEngine === 'local'
                        ? '本地'
                        : 'Gemini'
                  } / ${engineSettings.asrMode === 'local' ? '本地' : '云端'}`
                : `待配置 ${readinessMissingCount} 项`}
          </span>
          {!readinessLoading && (
            <span className="text-[11px] opacity-80 whitespace-nowrap shrink-0">
              {readinessMissingCount === 0 ? '设置' : '去检查'}
            </span>
          )}
        </button>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onToggleTheme}
          className="w-full justify-center"
        >
          {theme === 'dark' ? (
            <>
              <Sun className="h-3.5 w-3.5" aria-hidden="true" />
              浅色外观
            </>
          ) : (
            <>
              <Moon className="h-3.5 w-3.5" aria-hidden="true" />
              深色外观
            </>
          )}
        </Button>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-60 shrink-0 h-screen sticky top-0 border-r border-sidebar-border">
        {navContent}
      </aside>

      <Sheet open={mobileOpen} onOpenChange={(open) => !open && onCloseMobile()}>
        <SheetContent side="left" className="w-64 p-0" showCloseButton={false}>
          <SheetTitle className="sr-only">主工作台导航</SheetTitle>
          <SheetDescription className="sr-only">
            切换制作步骤、批量队列、音频库或引擎设置
          </SheetDescription>
          {navContent}
        </SheetContent>
      </Sheet>
    </>
  );
}
