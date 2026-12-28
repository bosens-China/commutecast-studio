import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import type { ScriptSegment } from '../../types';

interface BranchSegmentsEditorProps {
  segments: ScriptSegment[];
  onAddSegment: () => void;
  onUpdateSegment: (index: number, patch: Partial<ScriptSegment>) => void;
  onDeleteSegment: (index: number) => void;
}

export function BranchSegmentsEditor({
  segments,
  onAddSegment,
  onUpdateSegment,
  onDeleteSegment,
}: BranchSegmentsEditorProps) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium">逐句台词（共 {segments.length} 段）</span>
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={onAddSegment}
          className="h-7 text-xs"
        >
          <Plus className="h-3 w-3" aria-hidden="true" />
          新增台词
        </Button>
      </div>
      <div className="space-y-2">
        {segments.map((seg, idx) => (
          <div
            key={seg.id || idx}
            className="rounded-lg border border-border bg-background p-2.5 space-y-2"
          >
            <div className="flex items-center gap-2">
              <span className="text-xs tabular-nums text-muted-foreground w-5 shrink-0">
                {idx + 1}.
              </span>
              <Input
                value={seg.speaker}
                onChange={(e) => onUpdateSegment(idx, { speaker: e.target.value })}
                placeholder="角色名"
                aria-label={`第 ${idx + 1} 段角色`}
                className="h-7 text-xs w-28 shrink-0"
              />
              <Input
                value={seg.style}
                onChange={(e) => onUpdateSegment(idx, { style: e.target.value })}
                placeholder="本句语气（可选）"
                aria-label={`第 ${idx + 1} 段语气`}
                className="h-7 text-xs flex-1"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={() => onDeleteSegment(idx)}
                aria-label={`删除第 ${idx + 1} 段`}
                className="text-muted-foreground hover:text-destructive shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
            <Textarea
              value={seg.text}
              rows={2}
              onChange={(e) => onUpdateSegment(idx, { text: e.target.value })}
              placeholder="输入台词内容..."
              className="text-xs leading-relaxed min-h-[54px]"
            />
          </div>
        ))}
      </div>
    </div>
  );
}
