import { ArrowRight, BookOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { PodcastChapter } from '../../types';
import { extractUniqueSpeakers } from '../../utils/podcastPipeline';

interface ChapterSelectorListProps {
  chapters: PodcastChapter[];
  activeChapterId: string | null;
  onSelectChapter: (chapterId: string) => void;
  onSendChapterToSynthesize: (chapterId: string) => void;
}

export function ChapterSelectorList({
  chapters,
  activeChapterId,
  onSelectChapter,
  onSendChapterToSynthesize,
}: ChapterSelectorListProps) {
  if (chapters.length === 0) return null;

  return (
    <Card>
      <CardHeader className="border-b pb-3">
        <CardTitle className="text-sm flex items-center gap-1.5">
          <BookOpen className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          已拆解章节列表（共 {chapters.length} 章）
        </CardTitle>
        <CardDescription className="text-xs">
          点击任意章节切换至右侧编辑器精修，或直接送入第 3 步合成音频。
        </CardDescription>
      </CardHeader>

      <CardContent className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
        {chapters.map((ch) => {
          const selected = ch.id === activeChapterId;
          const speakers = extractUniqueSpeakers(ch.segments);
          const charCount = ch.segments.reduce((sum, s) => sum + s.text.length, 0);

          return (
            <div
              key={ch.id}
              className={`rounded-lg border p-3.5 flex flex-col justify-between gap-2.5 transition-colors ${
                selected
                  ? 'border-foreground bg-muted/60'
                  : 'border-border hover:border-foreground/40 hover:bg-muted/30'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectChapter(ch.id)}
                className="text-left space-y-1.5 w-full focus:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-xs font-mono tabular-nums text-muted-foreground">
                      章节 {String(ch.index).padStart(2, '0')}
                      {ch.timeRange ? `｜${ch.timeRange}` : ''}
                    </div>
                    <div className="text-sm font-medium text-foreground leading-snug">
                      {ch.title}
                    </div>
                  </div>
                  {ch.format && (
                    <span className="shrink-0 rounded-md border border-border bg-background px-1.5 py-0.5 text-[11px] text-muted-foreground">
                      {ch.format}
                    </span>
                  )}
                </div>

                {ch.outline.length > 0 && (
                  <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                    {ch.outline.join('；')}
                  </p>
                )}
              </button>

              <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-muted-foreground">
                <span className="truncate">
                  {ch.segments.length} 段 · {charCount.toLocaleString()} 字 ·{' '}
                  {speakers.join(' / ') || '无角色'}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="h-7"
                  onClick={() => onSendChapterToSynthesize(ch.id)}
                >
                  去合成
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </Button>
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
