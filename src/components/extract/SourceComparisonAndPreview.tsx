import { useState } from 'react';
import { ArrowRight, Check, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { ExperimentResult, ExtractionMethod } from '../../types';
import { estimateSpeechMinutes, formatTimestamp } from '../../utils/podcastPipeline';

interface SourceComparisonAndPreviewProps {
  availableSources: Array<{ label: string; res: ExperimentResult; key: ExtractionMethod }>;
  activeSource: ExtractionMethod | null;
  activeResult: ExperimentResult | null;
  onSelectActiveSource: (method: ExtractionMethod) => void;
  onProceedToRewrite: () => void;
}

export function SourceComparisonAndPreview({
  availableSources,
  activeSource,
  activeResult,
  onSelectActiveSource,
  onProceedToRewrite,
}: SourceComparisonAndPreviewProps) {
  const [showTimestamps, setShowTimestamps] = useState(false);

  return (
    <>
      {availableSources.length >= 2 && (
        <Card>
          <CardHeader className="border-b pb-3">
            <CardTitle className="text-sm">已获取素材源对比</CardTitle>
            <CardDescription className="text-xs">
              当前有 {availableSources.length} 份素材，可随时切换采用哪一份进入改写。
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">输入方式</TableHead>
                  <TableHead>来源 / 引擎</TableHead>
                  <TableHead className="text-right">耗时</TableHead>
                  <TableHead className="text-right">字数</TableHead>
                  <TableHead className="text-right pr-4">选用</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {availableSources.map(({ label, res, key }) => (
                  <TableRow key={key} data-state={activeSource === key ? 'selected' : undefined}>
                    <TableCell className="pl-4 font-medium">{label}</TableCell>
                    <TableCell className="text-muted-foreground">{res.engineLabel}</TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {(res.elapsedMs / 1000).toFixed(2)}s
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {res.charCount.toLocaleString()} 字
                    </TableCell>
                    <TableCell className="text-right pr-4">
                      {activeSource === key ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium">
                          <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                          当前采用
                        </span>
                      ) : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => onSelectActiveSource(key)}
                        >
                          切换使用
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {activeResult && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b pb-4">
            <div className="space-y-1">
              <CardTitle className="text-sm">当前选定原文预览</CardTitle>
              <CardDescription className="text-xs flex flex-wrap items-center gap-1.5">
                <span>{activeResult.sourceNote}</span>
                <span>·</span>
                <span className="font-mono tabular-nums">
                  {activeResult.charCount.toLocaleString()} 字
                </span>
                <span>·</span>
                <span className="font-mono tabular-nums">
                  {activeResult.durationSec && activeResult.durationSec > 0
                    ? `时长 ${formatTimestamp(activeResult.durationSec)}`
                    : `约 ${estimateSpeechMinutes(activeResult.rawText)} 分钟`}
                </span>
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              {activeResult.timestampedText && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowTimestamps((v) => !v)}
                >
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  {showTimestamps ? '隐藏时间戳' : '显示时间戳'}
                </Button>
              )}
              <Button type="button" size="sm" onClick={onProceedToRewrite}>
                进入 AI 车载改写
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            <div className="max-h-64 overflow-y-auto rounded-md bg-muted/40 p-3.5 text-sm leading-relaxed text-foreground/90 whitespace-pre-wrap">
              {showTimestamps && activeResult.timestampedText
                ? activeResult.timestampedText
                : activeResult.rawText.slice(0, 12000)}
              {!showTimestamps && activeResult.rawText.length > 12000
                ? `\n\n…（预览仅展示前 12,000 字，完整 ${activeResult.charCount.toLocaleString()} 字已保留且可直接导出整包 .md）`
                : ''}
            </div>
          </CardContent>
        </Card>
      )}
    </>
  );
}
