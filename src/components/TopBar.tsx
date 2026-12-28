import { Link } from '@tanstack/react-router';
import { Loader2, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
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
  onJumpToStudio: () => void;
  onResetSession: () => void;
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

export function TopBar({
  activeView,
  settingsTab,
  activeTask,
  queuePendingCount = 0,
  readinessLoading = false,
  readinessMissingCount = 0,
  onJumpToStudio,
  onResetSession,
  onOpenQuickSetup,
}: TopBarProps) {
  const mobileTitle =
    activeView === 'studio'
      ? '制作台'
      : activeView === 'radar'
        ? '精选雷达'
        : activeView === 'library'
          ? '播客库'
          : activeView === 'voices'
            ? '音色库'
            : '设置';

  const breadcrumbText =
    activeView === 'settings'
      ? settingsTab === 'engines'
        ? '设置 / 引擎与硬件'
        : settingsTab === 'keys'
          ? '设置 / 密钥与用量'
          : '设置'
      : mobileTitle;

  const isRunning = Boolean(activeTask && activeTask.status === 'running');
  const showBackgroundPill = isRunning || queuePendingCount > 0;
  const pillPct = activeTask ? Math.round(activeTask.progressPct ?? 0) : 0;
  const pillText =
    isRunning && activeTask
      ? `后台生成中 ${pillPct}% · ${STAGE_SHORT[activeTask.stage] || activeTask.stageMessage || '处理中…'}`
      : `后台队列待处理 ${queuePendingCount} 项`;
  const compactPillText = isRunning ? `${pillPct}%` : `队列 ${queuePendingCount}`;

  return (
    <header className="sticky top-0 z-30 h-14 bg-background/95 backdrop-blur border-b border-border px-3.5 sm:px-6 lg:px-8 flex items-center justify-between gap-2.5">
      <div className="flex items-center gap-2.5 min-w-0">
        {/* H5 Compact Brand Mark + Page Title */}
        <div className="flex lg:hidden items-center gap-2 min-w-0">
          <Link to="/radar" className="shrink-0" aria-label="返回精选雷达">
            <BrandWaveformIcon className="h-6 w-6 rounded-md" />
          </Link>
          <span className="text-sm font-semibold tracking-tight text-foreground whitespace-nowrap truncate">
            {mobileTitle}
          </span>
        </div>

        {/* PC Breadcrumb */}
        <span className="hidden lg:inline text-sm font-medium text-foreground whitespace-nowrap truncate">
          {breadcrumbText}
        </span>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 min-w-0">
        {showBackgroundPill && (
          <button
            type="button"
            onClick={onJumpToStudio}
            className="inline-flex items-center gap-1.5 h-8 max-w-[110px] sm:max-w-[260px] rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 sm:px-3 text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-500/15 transition-colors cursor-pointer"
            title="点击前往制作台查看后台进度"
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
            className="lg:hidden inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-background hover:bg-accent transition-colors shrink-0"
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

        {activeView !== 'studio' && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onResetSession}
            className="h-8 px-2.5 sm:px-3"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">新建播客</span>
            <span className="sm:hidden">新建</span>
          </Button>
        )}
      </div>
    </header>
  );
}
