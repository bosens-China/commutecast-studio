import { ArrowRight, Check, Copy, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { ScriptSegment } from '../../types';
import { estimateReadingMinutes } from '../../utils/podcastPipeline';

interface ScriptEditorCardProps {
  podcastTitle: string;
  outline: string[];
  segments: ScriptSegment[];
  uniqueSpeakers: string[];
  totalScriptChars: number;
  copiedScriptText: boolean;
  onCopyTaggedScript: () => void;
  onProceedToSynthesize: () => void;
  onChangePodcastTitle: (title: string) => void;
  onChangeSegments: (segments: ScriptSegment[]) => void;
}

export function ScriptEditorCard({
  podcastTitle,
  outline,
  segments,
  uniqueSpeakers,
  totalScriptChars,
  copiedScriptText,
  onCopyTaggedScript,
  onProceedToSynthesize,
  onChangePodcastTitle,
  onChangeSegments,
}: ScriptEditorCardProps) {
  const updateSegment = (id: string, patch: Partial<ScriptSegment>) => {
    onChangeSegments(segments.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  return (
    <Card className="lg:col-span-7">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b pb-4">
        <div className="space-y-1">
          <CardTitle className="text-sm">当前章节脚本编辑器</CardTitle>
          <CardDescription className="text-xs flex flex-wrap items-center gap-1.5">
            <span className="font-mono tabular-nums">{segments.length} 段</span>
            <span>·</span>
            <span className="font-mono tabular-nums">{totalScriptChars.toLocaleString()} 字</span>
            <span>·</span>
            <span className="font-mono tabular-nums">
              约 {estimateReadingMinutes(totalScriptChars)} 分钟
            </span>
            {uniqueSpeakers.length > 0 && (
              <>
                <span>·</span>
                <span>角色：{uniqueSpeakers.join('、')}</span>
              </>
            )}
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          {segments.length > 0 && (
            <Button type="button" variant="outline" size="sm" onClick={onCopyTaggedScript}>
              {copiedScriptText ? (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  已复制
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  复制文本
                </>
              )}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            disabled={segments.length === 0}
            onClick={onProceedToSynthesize}
          >
            前往音频合成
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      </CardHeader>

      <CardContent className="pt-4 space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="podcast-episode-title">本期 / 本章播客标题</Label>
          <Input
            id="podcast-episode-title"
            value={podcastTitle}
            onChange={(e) => onChangePodcastTitle(e.target.value)}
            placeholder="输入本期车载播客标题"
          />
        </div>

        {outline.length > 0 && (
          <div className="rounded-md bg-muted/40 px-3.5 py-2.5 space-y-1">
            <div className="text-xs font-medium text-muted-foreground">听觉大纲</div>
            <ul className="space-y-0.5 text-xs text-foreground/85 list-disc list-inside">
              {outline.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          </div>
        )}

        {segments.length === 0 ? (
          <div className="py-12 text-center space-y-2 border border-dashed border-border rounded-lg">
            <p className="text-sm font-medium">脚本区暂无台词</p>
            <p className="text-xs text-muted-foreground">
              在左侧运行站内 AI 生成，或导入外部 AI 返回的多章节稿件。
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border border-t border-b max-h-[460px] overflow-y-auto">
            {segments.map((seg, index) => (
              <div key={seg.id} className="py-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-1 min-w-0">
                    <span className="text-xs font-mono tabular-nums text-muted-foreground w-5 shrink-0">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <span className="inline-flex items-center rounded-md border border-input bg-background px-1.5 h-8 text-xs font-medium shrink-0">
                      <span className="text-muted-foreground select-none">〔</span>
                      <input
                        type="text"
                        aria-label={`第 ${index + 1} 段角色名称`}
                        value={seg.speaker}
                        onChange={(e) => updateSegment(seg.id, { speaker: e.target.value })}
                        className="w-20 min-w-[72px] bg-transparent text-center focus:outline-none text-foreground"
                      />
                      <span className="text-muted-foreground select-none">〕</span>
                    </span>
                    <Input
                      aria-label={`第 ${index + 1} 段语气指导`}
                      value={seg.style}
                      onChange={(e) => updateSegment(seg.id, { style: e.target.value })}
                      placeholder="语气指导"
                      className="h-8 text-xs flex-1 min-w-[120px]"
                    />
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`删除第 ${index + 1} 段台词`}
                    onClick={() => onChangeSegments(segments.filter((s) => s.id !== seg.id))}
                    className="h-8 w-8 text-muted-foreground hover:text-destructive shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
                <Textarea
                  value={seg.text}
                  onChange={(e) => updateSegment(seg.id, { text: e.target.value })}
                  rows={Math.max(2, Math.ceil(seg.text.length / 46))}
                  className="text-sm leading-relaxed"
                />
              </div>
            ))}
          </div>
        )}
      </CardContent>

      <CardFooter className="justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            onChangeSegments([
              ...segments,
              {
                id: `seg-${Date.now()}`,
                speaker:
                  uniqueSpeakers.length >= 2
                    ? uniqueSpeakers[segments.length % uniqueSpeakers.length]
                    : '主播',
                style: '自然口语过渡',
                text: '',
              },
            ])
          }
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          新增一段台词
        </Button>
        <span className="text-xs text-muted-foreground">修改实时同步至当前章节与合成角色表</span>
      </CardFooter>
    </Card>
  );
}
