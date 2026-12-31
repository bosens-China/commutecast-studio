import { CheckSquare, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { PodcastMode, RewriteModel } from '../../types';
import { PODCAST_MODE_LABELS } from '../../utils/podcastPipeline';

const MODEL_LABELS: Record<RewriteModel, string> = {
  'gemini-3.8-flash': 'Gemini 3.8 Flash（快且稳）',
  'gemini-4-helium': 'Gemini 4 Helium（深度）',
};

interface ProjectPrefsToolbarProps {
  selectedCount: number;
  uncompletedCount: number;
  podcastMode: PodcastMode;
  model: RewriteModel;
  customNote: string;
  dualTtsCompare: boolean;
  onSelectAllUncompleted: () => void;
  onClearSelection: () => void;
  onChangeMode: (mode: PodcastMode) => void;
  onChangeModel: (model: RewriteModel) => void;
  onChangeCustomNote: (note: string) => void;
  onChangeDualTtsCompare: (next: boolean) => void;
}

export function ProjectPrefsToolbar({
  selectedCount,
  uncompletedCount,
  podcastMode,
  model,
  customNote,
  dualTtsCompare,
  onSelectAllUncompleted,
  onClearSelection,
  onChangeMode,
  onChangeModel,
  onChangeCustomNote,
  onChangeDualTtsCompare,
}: ProjectPrefsToolbarProps) {
  return (
    <div className="rounded-xl border border-border bg-card p-4 flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={uncompletedCount === 0}
            onClick={onSelectAllUncompleted}
          >
            <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
            全选未生成（{uncompletedCount}）
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={selectedCount === 0}
            onClick={onClearSelection}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            取消全选
          </Button>
        </div>

        <span className="text-xs text-muted-foreground tabular-nums shrink-0">
          当前已勾选 <strong className="text-foreground">{selectedCount}</strong> 章
        </span>
      </div>

      <div className="border-t border-border pt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <Label
            htmlFor="project-mode-select"
            className="text-xs text-muted-foreground whitespace-nowrap shrink-0 w-9 sm:w-auto"
          >
            形式
          </Label>
          <Select value={podcastMode} onValueChange={(v) => v && onChangeMode(v as PodcastMode)}>
            <SelectTrigger
              id="project-mode-select"
              className="h-8 w-full min-w-0 flex-1 text-xs bg-background"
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
            htmlFor="project-model-select"
            className="text-xs text-muted-foreground whitespace-nowrap shrink-0 w-9 sm:w-auto"
          >
            模型
          </Label>
          <Select value={model} onValueChange={(v) => v && onChangeModel(v as RewriteModel)}>
            <SelectTrigger
              id="project-model-select"
              className="h-8 w-full min-w-0 flex-1 text-xs bg-background"
            >
              <SelectValue>{MODEL_LABELS[model]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(MODEL_LABELS) as RewriteModel[]).map((m) => (
                <SelectItem key={m} value={m}>
                  {MODEL_LABELS[m]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2 min-w-0 sm:col-span-2 lg:col-span-1">
          <Label
            htmlFor="project-custom-note"
            className="text-xs text-muted-foreground whitespace-nowrap shrink-0 w-9 sm:w-auto"
          >
            补充
          </Label>
          <Input
            id="project-custom-note"
            value={customNote}
            onChange={(e) => onChangeCustomNote(e.target.value)}
            placeholder="可选：多举例、语气轻松"
            className="h-8 text-xs bg-background min-w-0 flex-1"
          />
        </div>
      </div>

      <div className="flex items-center gap-2 pt-0.5 text-xs">
        <Checkbox
          id="project-dual-tts-compare"
          checked={dualTtsCompare}
          onCheckedChange={(checked) => onChangeDualTtsCompare(Boolean(checked))}
        />
        <Label
          htmlFor="project-dual-tts-compare"
          className="text-xs text-muted-foreground cursor-pointer select-none"
        >
          同时生成云端 Gemini + 本地 TTS 对比版（同稿双分支）
        </Label>
      </div>
    </div>
  );
}
