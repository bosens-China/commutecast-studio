import { useState } from 'react';
import { ArrowRight, BookOpen } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import type { SourceProjectSummary } from '../../types';
import {
  formatCharCountCompact,
  formatDurationCompact,
  resolveProjectStatusDisplay,
} from '../projects/projectHelpers';

interface LongVideoProjectsCardProps {
  projects: SourceProjectSummary[];
  onOpenProject: (projectId: string) => void;
}

export function LongVideoProjectsCard({ projects, onOpenProject }: LongVideoProjectsCardProps) {
  const [failedCovers, setFailedCovers] = useState<Record<string, boolean>>({});

  if (projects.length === 0) return null;

  return (
    <Card className="gap-0 overflow-hidden">
      <CardHeader className="px-4 sm:px-6 border-b pb-3.5 flex flex-row flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5 min-w-0">
          <CardTitle className="text-sm flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
            <span>长视频章节本</span>
            <span className="text-xs font-normal text-muted-foreground tabular-nums">
              {projects.length} 部可续做
            </span>
          </CardTitle>
        </div>
        <span className="text-xs text-muted-foreground">
          原始字幕自动保留，随时可回来续做剩余章节
        </span>
      </CardHeader>

      <CardContent className="p-0 divide-y divide-border">
        {projects.map((project) => {
          const statusDisplay = resolveProjectStatusDisplay(project);
          const total = project.chapterCount;
          const done = project.completedChapterCount;
          const pct = total > 0 ? Math.round((done / total) * 100) : 0;
          const showCover = Boolean(project.coverUrl && !failedCovers[project.id]);

          return (
            <div
              key={project.id}
              className="p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 hover:bg-muted/30 transition-colors"
            >
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => onOpenProject(project.id)}
                  aria-label={`打开章节本「${project.title}」`}
                  className="relative h-14 w-24 shrink-0 overflow-hidden rounded-md bg-gradient-to-br from-slate-800 via-zinc-900 to-indigo-950 text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  {showCover ? (
                    <img
                      src={project.coverUrl!}
                      alt=""
                      loading="lazy"
                      onError={() => setFailedCovers((prev) => ({ ...prev, [project.id]: true }))}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center">
                      <BookOpen className="h-4 w-4 opacity-80" aria-hidden="true" />
                    </span>
                  )}
                </button>

                <div className="flex flex-col gap-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenProject(project.id)}
                      title={project.title}
                      className="text-sm font-semibold text-foreground text-left truncate max-w-full hover:underline underline-offset-2"
                    >
                      {project.title}
                    </button>
                    <Badge
                      variant="outline"
                      className={`min-w-0 shrink ${statusDisplay.badgeClass}`}
                    >
                      <span className="truncate">{statusDisplay.label}</span>
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                    {project.author && (
                      <>
                        <span className="truncate max-w-[140px]">{project.author}</span>
                        <span aria-hidden="true">·</span>
                      </>
                    )}
                    <span className="tabular-nums">
                      {formatDurationCompact(project.durationSec)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {formatCharCountCompact(project.charCount)}
                    </span>
                    {total > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums font-medium text-foreground">
                          已生成 {done} / {total} 章
                        </span>
                      </>
                    )}
                  </div>

                  {total > 0 && (
                    <div className="max-w-xs">
                      <Progress value={pct} />
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onOpenProject(project.id)}
                >
                  打开选章
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
