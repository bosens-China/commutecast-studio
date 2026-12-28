import { ArrowRight, BookOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { SourceProjectSummary } from '../../types';

interface StudioYouTubeProjectBannerProps {
  project: SourceProjectSummary;
  onOpenProject: (projectId: string) => void;
}

export function StudioYouTubeProjectBanner({
  project,
  onOpenProject,
}: StudioYouTubeProjectBannerProps) {
  const progressText =
    project.chapterCount > 0
      ? `已生成 ${project.completedChapterCount} / ${project.chapterCount} 章`
      : '已入库，待规划章节';

  return (
    <div className="rounded-lg border border-emerald-600/30 bg-emerald-500/10 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
      <div className="flex items-start sm:items-center gap-2 min-w-0 text-emerald-950 dark:text-emerald-100">
        <BookOpen
          className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400 mt-0.5 sm:mt-0"
          aria-hidden="true"
        />
        <span className="leading-relaxed">
          该视频已在长视频章节本中（<span className="tabular-nums font-medium">{progressText}</span>
          ），无需重新提取。
        </span>
      </div>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        className="shrink-0 self-end sm:self-center"
        onClick={() => onOpenProject(project.id)}
      >
        直接打开接着生成
        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
      </Button>
    </div>
  );
}
