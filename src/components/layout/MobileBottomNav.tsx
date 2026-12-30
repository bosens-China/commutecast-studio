import { Link } from '@tanstack/react-router';
import { Headphones, ListTodo, Radar, Settings, Sparkles } from 'lucide-react';
import { cn } from 'cn';
import type { AppView } from '../../types';

export interface MobileBottomNavProps {
  activeView: AppView;
  episodeCount: number;
  queuePendingCount: number;
  queueRunning: boolean;
  readinessLoading: boolean;
  readinessMissingCount: number;
}

type NavRoutePath = '/radar' | '/studio' | '/tasks' | '/library' | '/settings';

export function MobileBottomNav({
  activeView,
  episodeCount,
  queuePendingCount,
  queueRunning,
  readinessLoading,
  readinessMissingCount,
}: MobileBottomNavProps) {
  const items: Array<{
    view: AppView;
    to: NavRoutePath;
    label: string;
    icon: typeof Sparkles;
    dot?: 'amber';
    count?: number;
  }> = [
    {
      view: 'radar',
      to: '/radar',
      label: '期刊',
      icon: Radar,
    },
    {
      view: 'studio',
      to: '/studio',
      label: '制作台',
      icon: Sparkles,
    },
    {
      view: 'tasks',
      to: '/tasks',
      label: '任务',
      icon: ListTodo,
      dot: queueRunning ? 'amber' : undefined,
      count: !queueRunning && queuePendingCount > 0 ? queuePendingCount : undefined,
    },
    {
      view: 'library',
      to: '/library',
      label: '播客库',
      icon: Headphones,
      count: episodeCount > 0 ? episodeCount : undefined,
    },
    {
      view: 'settings',
      to: '/settings',
      label: '设置',
      icon: Settings,
      dot: !readinessLoading && readinessMissingCount > 0 ? 'amber' : undefined,
    },
  ];

  return (
    <div className="fixed bottom-0 inset-x-0 z-40 lg:hidden pointer-events-none px-3 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
      <nav
        aria-label="移动端主导航"
        className="pointer-events-auto mx-auto max-w-[400px] apple-glass rounded-[26px] border border-black/[0.08] dark:border-white/[0.12] shadow-[0_8px_28px_rgba(0,0,0,0.09)] dark:shadow-[0_8px_28px_rgba(0,0,0,0.45)] p-1"
      >
        <div className="grid grid-cols-5 gap-0.5">
          {items.map(({ view, to, label, icon: Icon, dot, count }) => {
            const isActive = activeView === view;
            return (
              <Link
                key={view}
                to={to}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'relative flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-[20px] transition-colors select-none',
                  isActive
                    ? 'bg-primary/12 text-primary'
                    : 'text-muted-foreground active:text-foreground'
                )}
              >
                <span className="relative flex items-center justify-center">
                  <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                  {dot === 'amber' && (
                    <span
                      className={cn(
                        'absolute -top-0.5 -right-1.5 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-card',
                        queueRunning && view === 'tasks' && 'animate-pulse'
                      )}
                      aria-hidden="true"
                    />
                  )}
                  {count !== undefined && (
                    <span className="absolute -top-1.5 -right-3.5 min-w-[16px] h-4 px-1 rounded-full bg-foreground/10 text-xs leading-none tabular-nums text-foreground flex items-center justify-center">
                      {count > 99 ? '99+' : count}
                    </span>
                  )}
                </span>
                <span
                  className={cn(
                    'text-xs leading-none whitespace-nowrap',
                    isActive ? 'font-semibold' : 'font-normal'
                  )}
                >
                  {label}
                </span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
