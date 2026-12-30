import { BookOpen, CheckSquare, Headphones, Search, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { LibraryTab } from '../../types';

interface LibraryHeaderBarProps {
  activeTab: LibraryTab;
  episodeCount: number;
  projectCount: number;
  search: string;
  batchMode: boolean;
  onChangeTab: (tab: LibraryTab) => void;
  onChangeSearch: (value: string) => void;
  onToggleBatchMode: () => void;
}

export function LibraryHeaderBar({
  activeTab,
  episodeCount,
  projectCount,
  search,
  batchMode,
  onChangeTab,
  onChangeSearch,
  onToggleBatchMode,
}: LibraryHeaderBarProps) {
  const isProjects = activeTab === 'projects';
  const countBadge = isProjects
    ? projectCount > 0
      ? `${projectCount} 部`
      : null
    : episodeCount > 0
      ? `共 ${episodeCount} 期`
      : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-[-0.02em]">播客库</h1>
            {countBadge && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums text-muted-foreground">
                {countBadge}
              </span>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {isProjects ? (
              '超长视频自动保留原始字幕与章节目录，随时回来按章续做。'
            ) : (
              <>
                <span className="hidden lg:inline">
                  同系列多章自动折叠为合集，右键卡片可快捷管理。
                </span>
                <span className="lg:hidden">同系列多章自动折叠为合集，点卡片可展开或管理。</span>
              </>
            )}
          </p>
        </div>

        {!isProjects && (
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="relative min-w-0 flex-1 sm:w-64">
              <Search
                className="h-4 w-4 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={search}
                onChange={(e) => onChangeSearch(e.target.value)}
                aria-label="搜索播客库"
                placeholder="搜索标题、系列或作者"
                className="pl-8"
              />
            </div>
            {episodeCount > 0 && (
              <Button
                type="button"
                variant={batchMode ? 'secondary' : 'outline'}
                size="sm"
                className="shrink-0 h-9"
                onClick={onToggleBatchMode}
              >
                <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
                {batchMode ? '退出管理' : '批量管理'}
              </Button>
            )}
          </div>
        )}
      </div>

      <Tabs value={activeTab} onValueChange={(v) => onChangeTab(v as LibraryTab)}>
        <TabsList className="grid grid-cols-2 sm:inline-flex h-9 w-full sm:w-fit">
          <TabsTrigger value="episodes" className="px-3 text-xs sm:text-sm tabular-nums">
            <Headphones className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>已生成播客 ({episodeCount})</span>
          </TabsTrigger>
          <TabsTrigger value="projects" className="px-3 text-xs sm:text-sm tabular-nums">
            <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>长视频章节本 ({projectCount})</span>
          </TabsTrigger>
        </TabsList>
      </Tabs>
    </div>
  );
}

interface LibraryBatchToolbarProps {
  selectedCount: number;
  totalCount: number;
  allSelected: boolean;
  onToggleSelectAll: (checked: boolean) => void;
  onRequestBatchDelete: () => void;
  onExitBatchMode: () => void;
}

export function LibraryBatchToolbar({
  selectedCount,
  totalCount,
  allSelected,
  onToggleSelectAll,
  onRequestBatchDelete,
  onExitBatchMode,
}: LibraryBatchToolbarProps) {
  return (
    <div className="rounded-xl border border-border bg-muted/40 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      <label
        className={`inline-flex items-center gap-2.5 text-sm font-medium text-foreground select-none min-w-0 ${totalCount === 0 ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
      >
        <Checkbox
          checked={allSelected}
          disabled={totalCount === 0}
          aria-label="全选或取消全选播客"
          onCheckedChange={(checked) => onToggleSelectAll(Boolean(checked))}
        />
        <span className="tabular-nums truncate">
          {allSelected ? '取消全选' : '全选'}（已选 {selectedCount} 期 / 共 {totalCount} 期）
        </span>
      </label>

      <div className="flex items-center gap-2 shrink-0">
        <Button
          type="button"
          variant="destructive"
          size="sm"
          disabled={selectedCount === 0}
          onClick={onRequestBatchDelete}
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          删除所选（{selectedCount} 期）
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onExitBatchMode}>
          完成
        </Button>
      </div>
    </div>
  );
}

export function LibraryEmptyState(props: {
  kind: 'empty' | 'no-match';
  search?: string;
  onGoCreateNew?: () => void;
  onClearSearch?: () => void;
}) {
  if (props.kind === 'no-match') {
    return (
      <Card className="py-10 text-center">
        <CardContent className="flex flex-col items-center gap-2">
          <p className="text-sm font-medium">未找到匹配「{props.search}」的播客</p>
          <Button type="button" variant="ghost" size="sm" onClick={props.onClearSearch}>
            清空搜索关键词
          </Button>
        </CardContent>
      </Card>
    );
  }
  return (
    <Card className="py-12 text-center">
      <CardContent className="flex flex-col items-center gap-4">
        <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <Headphones className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-medium">播客库里还没有单集</h2>
          <p className="text-xs text-muted-foreground max-w-sm mx-auto">
            在制作台投喂 YouTube 链接或本地音视频，一键生成后会自动保存到本地并展示在这里。
          </p>
        </div>
        <Button type="button" onClick={props.onGoCreateNew}>
          前往制作第一期播客
        </Button>
      </CardContent>
    </Card>
  );
}

export function LibraryProjectsEmptyState({ onGoCreateNew }: { onGoCreateNew: () => void }) {
  return (
    <Card className="py-12 text-center">
      <CardContent className="flex flex-col items-center gap-4">
        <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <BookOpen className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-medium">还没有长视频章节本</h2>
          <p className="text-xs text-muted-foreground max-w-sm mx-auto">
            在制作台投喂超过 60 分钟的超长 YouTube
            视频，系统会自动拆解目录并保存在这里供跨天按章续做。
          </p>
        </div>
        <Button type="button" variant="outline" onClick={onGoCreateNew}>
          前往制作台提交长视频
        </Button>
      </CardContent>
    </Card>
  );
}
