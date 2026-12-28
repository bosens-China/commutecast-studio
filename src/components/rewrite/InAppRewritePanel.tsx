import { Loader2, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CardContent, CardFooter } from '@/components/ui/card';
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
import { ActionTooltip } from '../ui/action-tooltip';

const MODEL_OPTIONS: Array<{ value: RewriteModel; label: string }> = [
  { value: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite（快且省 · 默认）' },
  { value: 'gemini-helium', label: 'gemini-helium（高质量改写）' },
];

interface InAppRewritePanelProps {
  podcastMode: PodcastMode;
  rewriteModel: RewriteModel;
  enableSearch: boolean;
  customPromptNote: string;
  hasGeminiPaidKey: boolean;
  hasExistingSegments: boolean;
  generating: boolean;
  rewriteDisabledReason: string | null;
  onChangePodcastMode: (mode: PodcastMode) => void;
  onChangeRewriteModel: (model: RewriteModel) => void;
  onChangeEnableSearch: (enabled: boolean) => void;
  onChangeCustomNote: (note: string) => void;
  onOptimize: () => void;
  onOpenKeysView: () => void;
}

export function InAppRewritePanel({
  podcastMode,
  rewriteModel,
  enableSearch,
  customPromptNote,
  hasGeminiPaidKey,
  hasExistingSegments,
  generating,
  rewriteDisabledReason,
  onChangePodcastMode,
  onChangeRewriteModel,
  onChangeEnableSearch,
  onChangeCustomNote,
  onOptimize,
  onOpenKeysView,
}: InAppRewritePanelProps) {
  return (
    <>
      <CardContent className="py-5 space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="podcast-mode-select">播客形式</Label>
          <Select
            value={podcastMode}
            onValueChange={(v) => v && onChangePodcastMode(v as PodcastMode)}
          >
            <SelectTrigger id="podcast-mode-select" aria-label="播客形式" className="w-full h-9">
              <SelectValue>{PODCAST_MODE_LABELS[podcastMode].label}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(PODCAST_MODE_LABELS) as PodcastMode[]).map((key) => (
                <SelectItem key={key} value={key}>
                  {PODCAST_MODE_LABELS[key].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            {PODCAST_MODE_LABELS[podcastMode].description}
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="rewrite-model-select">内置改写模型</Label>
          <Select
            value={rewriteModel}
            onValueChange={(v) => v && onChangeRewriteModel(v as RewriteModel)}
          >
            <SelectTrigger
              id="rewrite-model-select"
              aria-label="内置改写模型"
              className="w-full h-9 text-xs"
            >
              <SelectValue>
                {MODEL_OPTIONS.find((m) => m.value === rewriteModel)?.label}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {MODEL_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div
          className={`flex items-start gap-2.5 rounded-md border border-border bg-muted/30 p-3 ${hasGeminiPaidKey ? '' : 'opacity-80'}`}
        >
          <Checkbox
            id="enable-search-grounding"
            checked={hasGeminiPaidKey && enableSearch}
            disabled={!hasGeminiPaidKey}
            onCheckedChange={(checked) => onChangeEnableSearch(Boolean(checked))}
            className="mt-0.5"
          />
          <div className="space-y-1 text-xs flex-1">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <label
                htmlFor="enable-search-grounding"
                className={`font-medium text-foreground ${hasGeminiPaidKey ? 'cursor-pointer' : ''}`}
              >
                联网核实人名与专有名词
              </label>
              <Badge
                variant={hasGeminiPaidKey ? 'outline' : 'secondary'}
                className={
                  hasGeminiPaidKey
                    ? 'border-blue-600/30 bg-blue-500/10 text-blue-700 dark:text-blue-400'
                    : undefined
                }
              >
                {hasGeminiPaidKey ? '付费 Key 已就绪' : '需付费 Key'}
              </Badge>
            </div>
            <p className="text-muted-foreground leading-relaxed">
              {hasGeminiPaidKey ? (
                '开启后将走付费兜底通道（每月赠送 5,000 次免费搜索）。'
              ) : (
                <>
                  联网核实仅限付费通道可用（当前未配置付费 Key）。{' '}
                  <button
                    type="button"
                    onClick={onOpenKeysView}
                    className="underline underline-offset-2 text-foreground"
                  >
                    去配置付费 Key
                  </button>
                </>
              )}
            </p>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="custom-prompt-note">补充要求（可选）</Label>
          <Input
            id="custom-prompt-note"
            value={customPromptNote}
            onChange={(e) => onChangeCustomNote(e.target.value)}
            placeholder="例如：多保留数据对比、语速偏轻松"
            className="h-9"
          />
        </div>
      </CardContent>

      <CardFooter className="flex-col items-stretch gap-2">
        <ActionTooltip tip={rewriteDisabledReason} className="w-full">
          <Button
            type="button"
            variant={hasExistingSegments ? 'outline' : 'default'}
            onClick={onOptimize}
            disabled={generating || Boolean(rewriteDisabledReason)}
            className="w-full h-9"
          >
            {generating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                正在生成播客稿...
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" />
                站内 AI 一键生成
              </>
            )}
          </Button>
        </ActionTooltip>
        {rewriteDisabledReason && (
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="truncate">未配置 Gemini Key，可改用外部 AI</span>
            <button
              type="button"
              onClick={onOpenKeysView}
              className="underline underline-offset-2 text-foreground shrink-0"
            >
              去配置密钥
            </button>
          </div>
        )}
      </CardFooter>
    </>
  );
}
