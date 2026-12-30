import { Link, useRouterState } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { cn } from 'cn';
import type { AppView, BatchTask, SettingsTab } from '../types';
import { BrandWaveformIcon } from './Sidebar';

export interface TopBarProps {
  activeView: AppView;
  settingsTab?: SettingsTab;
  activeTask?: BatchTask | null;
  queuePendingCount?: number;
  readinessLoading?: boolean;
  readinessMissingCount?: number;
  onJumpToTasks: () => void;
  onOpenQuickSetup: () => void;
}

const STAGE_SHORT: Record<BatchTask['stage'], string> = {
  idle: '等待调度',
  extracting: '提取字幕…',
  transcribing: '转写音频…',
  rewriting: '改写脚本…',
  synthesizing: '正在合成…',
  done: '已完成',
};

const SETTINGS_TAB_LABEL: Record<SettingsTab, string> = {
  general: '外观与常规',
  keys: '密钥与用量',
  engines: '引擎与硬件',
  voices: '音色库',
};

export function TopBar({
  activeView,
  settingsTab = 'general',
  activeTask,
  queuePendingCount = 0,
  readinessLoading = false,
  readinessMissingCount = 0,
  onJumpToTasks,
  onOpenQuickSetup,
}: TopBarProps) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const isProjectDetail = pathname.startsWith('/projects/');

  const mobileTitle = isProjectDetail
    ? '章节本'
    : activeView === 'studio'
      ? '制作台'
      : activeView === 'tasks'
        ? '任务中心'
        : activeView === 'radar'
          ? '期刊雷达'
          : activeView === 'library'
            ? '播客库'
            : '设置';

  const settingsSubLabel = SETTINGS_TAB_LABEL[settingsTab] ?? '外观与常规';

  const isRunning = Boolean(activeTask && activeTask.status === 'running');
  const showBackgroundPill = isRunning || queuePendingCount > 0;
  const pillPct = activeTask ? Math.round(activeTask.progressPct ?? 0) : 0;
  const pillText =
    isRunning && activeTask
      ? `后台生成中 ${pillPct}% · ${STAGE_SHORT[activeTask.stage] || activeTask.stageMessage || '处理中…'}`
      : `后台队列待处理 ${queuePendingCount} 项`;
  const compactPillText = isRunning ? `${pillPct}%` : `队列 ${queuePendingCount}`;

  return (
    <header className="sticky top-0 z-30 h-14 apple-glass border-b border-border/70 px-4 sm:px-6 lg:px-8 flex items-center">
      <div className="w-full max-w-[1440px] mx-auto flex items-center justify-between gap-2.5 min-w-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {/* H5 Compact Brand Mark + Page Title */}
          <div className="flex lg:hidden items-center gap-2 min-w-0">
            <Link to="/radar" className="shrink-0" aria-label="返回期刊雷达">
              <BrandWaveformIcon className="h-6 w-6 rounded-md" />
            </Link>
            <span className="text-sm font-semibold tracking-tight text-foreground whitespace-nowrap truncate">
              {mobileTitle}
            </span>
          </div>

          {/* PC Breadcrumb — shown only on nested sub-pages so top-level pages never double-title */}
          {isProjectDetail && (
            <nav
              aria-label="页面路径"
              className="hidden lg:flex items-center gap-1.5 text-sm min-w-0"
            >
              <Link
                to="/library"
                search={{ tab: 'projects' }}
                className="text-muted-foreground hover:text-foreground transition-colors whitespace-nowrap"
              >
                播客库
              </Link>
              <span className="text-muted-foreground/60" aria-hidden="true">
                /
              </span>
              <span className="font-medium text-foreground whitespace-nowrap truncate">
                长视频章节本
              </span>
            </nav>
          )}
          {!isProjectDetail && activeView === 'settings' && (
            <div className="hidden lg:flex items-center gap-1.5 text-sm min-w-0">
              <span className="text-muted-foreground whitespace-nowrap">设置</span>
              <span className="text-muted-foreground/60" aria-hidden="true">
                /
              </span>
              <span className="font-medium text-foreground whitespace-nowrap truncate">
                {settingsSubLabel}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 min-w-0">
          {showBackgroundPill && (
            <button
              type="button"
              onClick={onJumpToTasks}
              className="inline-flex items-center gap-1.5 h-8 max-w-[120px] sm:max-w-[260px] rounded-full border border-amber-500/40 bg-amber-500/12 px-2.5 sm:px-3 text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-500/18 transition-colors cursor-pointer"
              title="点击前往任务中心查看后台进度"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />
              <span className="sm:hidden truncate whitespace-nowrap tabular-nums">
                {compactPillText}
              </span>
              <span className="hidden sm:inline truncate whitespace-nowrap tabular-nums">
                {pillText}
              </span>
            </button>
          )}

          {/* H5 Quick Setup Readiness Status Dot */}
          {!readinessLoading && (
            <button
              type="button"
              onClick={onOpenQuickSetup}
              title={
                readinessMissingCount === 0
                  ? '环境就绪，点击查看快速配置'
                  : `待配置 ${readinessMissingCount} 项`
              }
              aria-label={
                readinessMissingCount === 0
                  ? '环境就绪，点击查看快速配置'
                  : `待配置 ${readinessMissingCount} 项，点击检查`
              }
              className="lg:hidden inline-flex h-8 w-8 items-center justify-center rounded-full border border-border/80 bg-card hover:bg-muted transition-colors shrink-0"
            >
              <span
                className={cn(
                  'h-2 w-2 rounded-full',
                  readinessMissingCount === 0
                    ? 'bg-emerald-500'
                    : 'bg-amber-500 ring-2 ring-amber-500/25'
                )}
                aria-hidden="true"
              />
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
