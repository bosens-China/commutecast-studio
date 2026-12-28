import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { ChapterTargetMinutes, PodcastMode } from '../../types';
import { CHAPTER_TARGET_OPTIONS, PODCAST_MODE_LABELS } from '../../utils/podcastPipeline';

interface StudioQuickPrefsProps {
  podcastMode: PodcastMode;
  chapterTargetMinutes: ChapterTargetMinutes;
  customPromptNote: string;
  onChangePodcastMode: (mode: PodcastMode) => void;
  onChangeChapterTargetMinutes: (minutes: ChapterTargetMinutes) => void;
  onChangeCustomNote: (note: string) => void;
}

export function StudioQuickPrefs({
  podcastMode,
  chapterTargetMinutes,
  customPromptNote,
  onChangePodcastMode,
  onChangeChapterTargetMinutes,
  onChangeCustomNote,
}: StudioQuickPrefsProps) {
  return (
    <div className="px-4 sm:px-6 py-3 border-t border-border bg-muted/30 flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 sm:gap-3 text-xs">
      <div className="flex items-center gap-2 min-w-0">
        <Label
          htmlFor="studio-mode-select"
          className="text-xs text-muted-foreground whitespace-nowrap w-8 sm:w-auto shrink-0"
        >
          形式
        </Label>
        <Select
          value={podcastMode}
          onValueChange={(v) => v && onChangePodcastMode(v as PodcastMode)}
        >
          <SelectTrigger
            id="studio-mode-select"
            className="h-8 w-full min-w-0 sm:w-44 text-xs bg-background"
          >
            <SelectValue>{PODCAST_MODE_LABELS[podcastMode].label}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(PODCAST_MODE_LABELS) as PodcastMode[]).map((k) => (
              <SelectItem key={k} value={k}>
                {PODCAST_MODE_LABELS[k].label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex items-center gap-2 min-w-0">
        <Label
          htmlFor="studio-target-select"
          className="text-xs text-muted-foreground whitespace-nowrap w-8 sm:w-auto shrink-0"
        >
          时长
        </Label>
        <Select
          value={String(chapterTargetMinutes)}
          onValueChange={(v) =>
            v && onChangeChapterTargetMinutes(Number(v) as ChapterTargetMinutes)
          }
        >
          <SelectTrigger
            id="studio-target-select"
            className="h-8 w-full min-w-0 sm:w-28 text-xs bg-background"
          >
            <SelectValue>{CHAPTER_TARGET_OPTIONS[chapterTargetMinutes].shortLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {([10, 20, 30] as ChapterTargetMinutes[]).map((m) => (
              <SelectItem key={m} value={String(m)}>
                {CHAPTER_TARGET_OPTIONS[m].shortLabel}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex items-center gap-2 flex-1 min-w-0 sm:min-w-[180px]">
        <Label
          htmlFor="studio-custom-note"
          className="text-xs text-muted-foreground whitespace-nowrap w-8 sm:w-auto shrink-0"
        >
          补充
        </Label>
        <Input
          id="studio-custom-note"
          value={customPromptNote}
          onChange={(e) => onChangeCustomNote(e.target.value)}
          placeholder="可选：语气轻松、多讲对比"
          className="h-9 sm:h-8 text-xs bg-background min-w-0"
        />
      </div>
    </div>
  );
}
