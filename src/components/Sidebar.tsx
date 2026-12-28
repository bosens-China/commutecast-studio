import { useId } from 'react';
import { Link } from '@tanstack/react-router';
import { Headphones, Settings, Sparkles, Users } from 'lucide-react';
import { cn } from 'cn';
import type { AppView, EngineSettings } from '../types';

export interface SidebarProps {
  activeView: AppView;
  episodeCount: number;
  episodeGroupCount?: number;
  voiceCount: number;
  queuePendingCount: number;
  queueRunning: boolean;
  readinessLoading: boolean;
  readinessMissingCount: number;
  engineSettings: EngineSettings;
  onOpenQuickSetup: () => void;
}

export function BrandWaveformIcon({ className }: { className?: string }) {
  const gradId = useId();
  return (
    <svg
      viewBox="0 0 32 32"
      className={cn('h-7 w-7 shrink-0 rounded-lg shadow-xs', className)}
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="16" y1="6" x2="16" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fbbf24" />
          <stop offset="100%" stopColor="#f59e0b" />
        </linearGradient>
      </defs>
      <rect
        x="0.5"
        y="0.5"
        width="31"
        height="31"
        rx="7.5"
        fill="#18181b"
        stroke="#27272a"
        strokeWidth="1"
      />
      <rect x="5" y="13" width="3" height="6" rx="1.5" fill="#d4d4d8" />
      <rect x="9.75" y="9" width="3" height="14" rx="1.5" fill="#fafafa" />
      <rect x="14.5" y="6" width="3" height="20" rx="1.5" fill={`url(#${gradId})`} />
      <rect x="19.25" y="10" width="3" height="12" rx="1.5" fill="#fafafa" />
      <rect x="24" y="12.5" width="3" height="7" rx="1.5" fill="#d4d4d8" />
    </svg>
  );
}

type NavRoutePath = '/studio' | '/library' | '/voices' | '/settings';

export function Sidebar({
  activeView,
  episodeCount,
  episodeGroupCount,
  voiceCount,
  queuePendingCount,
  queueRunning,
  readinessLoading,
  readinessMissingCount,
  engineSettings,
  onOpenQuickSetup,
}: SidebarProps) {
  const libraryBadge =
    episodeGroupCount !== undefined && episodeGroupCount !== episodeCount
      ? `${episodeGroupCount}/${episodeCount}`
      : String(episodeGroupCount ?? episodeCount);

  const navItems: Array<{
    view: AppView;
    to: NavRoutePath;
    label: string;
    icon: typeof Sparkles;
    badge?: string;
    highlightBadge?: boolean;
  }> = [
    {
      view: 'studio',
      to: '/studio',
      label: '制作台',
      icon: Sparkles,
      badge:
        queueRunning || queuePendingCount > 0
          ? queueRunning
            ? `运行 · ${queuePendingCount}`
            : String(queuePendingCount)
          : undefined,
      highlightBadge: queueRunning,
    },
    {
      view: 'library',
      to: '/library',
      label: '播客库',
      icon: Headphones,
      badge: libraryBadge,
    },
    {
      view: 'voices',
      to: '/voices',
      label: '音色库',
      icon: Users,
      badge: String(voiceCount),
    },
  ];

  const isSettingsActive = activeView === 'settings';
  const settingsModeLabel =
    engineSettings.asrMode === 'local' || engineSettings.ttsMode === 'local' ? '本地' : '云端';

  return (
    <aside className="hidden lg:block w-60 shrink-0 h-screen sticky top-0 border-r border-sidebar-border">
      <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
        {/* Brand */}
        <Link
          to="/studio"
          className="flex h-14 items-center gap-2.5 px-4 border-b border-sidebar-border hover:bg-sidebar-accent/40 transition-colors"
        >
          <BrandWaveformIcon />
          <span className="font-semibold text-sm tracking-tight whitespace-nowrap truncate">
            晨途播客工坊
          </span>
        </Link>

        {/* Primary Navigation */}
        <nav aria-label="主工作台导航" className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {navItems.map(({ view, to, label, icon: Icon, badge, highlightBadge }) => {
            const isActive = activeView === view;
            return (
              <Link
                key={view}
                to={to}
                className={cn(
                  'w-full flex items-center justify-between gap-2 px-2.5 h-9 rounded-md text-sm transition-colors',
                  isActive
                    ? 'bg-sidebar-accent text-sidebar-accent-foreground font-medium'
                    : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
                )}
              >
                <span className="flex items-center gap-2.5 whitespace-nowrap min-w-0">
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{label}</span>
                </span>
                {badge !== undefined && (
                  <span
                    className={cn(
                      'font-mono text-xs tabular-nums whitespace-nowrap shrink-0',
                      highlightBadge
                        ? 'text-amber-600 dark:text-amber-400 font-medium'
                        : 'text-muted-foreground'
                    )}
                  >
                    {badge}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        {/* Footer: Settings + Environment Readiness */}
        <div className="p-3 border-t border-sidebar-border space-y-2">
          <Link
            to="/settings"
            className={cn(
              'w-full flex items-center justify-between gap-2 px-2.5 h-9 rounded-md text-sm transition-colors',
              isSettingsActive
                ? 'bg-sidebar-accent text-sidebar-accent-foreground font-medium'
                : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
            )}
          >
            <span className="flex items-center gap-2.5 whitespace-nowrap min-w-0">
              <Settings className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">设置</span>
            </span>
            <span className="text-xs text-muted-foreground whitespace-nowrap shrink-0">
              {settingsModeLabel}
            </span>
          </Link>

          <button
            type="button"
            onClick={onOpenQuickSetup}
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
        </div>
      </div>
    </aside>
  );
}
