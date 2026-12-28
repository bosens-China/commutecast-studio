import { Link } from '@tanstack/react-router';
import { Headphones, Radar, Settings, Sparkles, Users } from 'lucide-react';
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

type NavRoutePath = '/studio' | '/radar' | '/library' | '/voices' | '/settings';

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
      label: '雷达',
      icon: Radar,
    },
    {
      view: 'studio',
      to: '/studio',
      label: '制作台',
      icon: Sparkles,
      dot: queueRunning || queuePendingCount > 0 ? 'amber' : undefined,
    },
    {
      view: 'library',
      to: '/library',
      label: '播客库',
      icon: Headphones,
      count: episodeCount > 0 ? episodeCount : undefined,
    },
    {
      view: 'voices',
      to: '/voices',
      label: '音色库',
      icon: Users,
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
    <nav
      aria-label="移动端主导航"
      className="fixed bottom-0 inset-x-0 z-40 lg:hidden border-t border-border bg-background/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
    >
      <div className="grid grid-cols-5 h-16 px-1">
        {items.map(({ view, to, label, icon: Icon, dot, count }) => {
          const isActive = activeView === view;
          return (
            <Link
              key={view}
              to={to}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'flex flex-col items-center justify-center gap-1 min-h-[44px] rounded-lg transition-colors select-none',
                isActive
                  ? 'text-foreground'
                  : 'text-muted-foreground active:text-foreground'
              )}
            >
              <span
                className={cn(
                  'relative flex h-7 w-12 items-center justify-center rounded-full transition-colors',
                  isActive ? 'bg-accent text-accent-foreground' : 'bg-transparent'
                )}
              >
                <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                {dot === 'amber' && (
                  <span
                    className={cn(
                      'absolute top-1 right-2.5 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-background',
                      queueRunning && view === 'studio' && 'animate-pulse'
                    )}
                    aria-hidden="true"
                  />
                )}
                {count !== undefined && (
                  <span className="absolute -top-0.5 right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-muted text-xs leading-none tabular-nums text-muted-foreground flex items-center justify-center">
                    {count > 99 ? '99+' : count}
                  </span>
                )}
              </span>
              <span
                className={cn(
                  'text-xs leading-none whitespace-nowrap',
                  isActive ? 'font-medium' : 'font-normal'
                )}
              >
                {label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
