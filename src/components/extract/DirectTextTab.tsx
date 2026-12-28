import { useState } from 'react';
import { AlertCircle, ArrowRight, AudioWaveform } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { CardContent, CardFooter } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { ExperimentResult } from '../../types';

interface DirectTextTabProps {
  initialText: string;
  onSetDirectText: (res: ExperimentResult, title?: string) => void;
  onDirectTextToSynthesize: (rawText: string, title?: string) => void;
  onProceedToRewrite: () => void;
}

function buildDirectTextResult(trimmed: string): ExperimentResult {
  const taggedSpeakers = new Set<string>();
  const tagRegex = /^〔\s*([^〕\n]{1,20}?)\s*〕/gm;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(trimmed)) !== null) {
    taggedSpeakers.add(match[1].trim());
  }
  return {
    method: 'text',
    engineLabel: taggedSpeakers.size > 0 ? '直接输入（含〔角色〕标记）' : '直接输入纯文本',
    elapsedMs: 1,
    rawText: trimmed,
    charCount: trimmed.length,
    detectedSpeakers: Math.max(1, taggedSpeakers.size),
    sourceNote:
      taggedSpeakers.size > 0
        ? `直接文本 · 已识别角色：${Array.from(taggedSpeakers).join('、')}`
        : '直接文本 · 无角色标记时将使用默认音色',
  };
}

export function DirectTextTab({
  initialText,
  onSetDirectText,
  onDirectTextToSynthesize,
  onProceedToRewrite,
}: DirectTextTabProps) {
  const [manualTitle, setManualTitle] = useState('');
  const [manualText, setManualText] = useState(initialText);
  const [errorText, setErrorText] = useState<string | null>(null);

  return (
    <>
      <CardContent className="py-5 space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="direct-text-title">素材标题（可选）</Label>
          <Input
            id="direct-text-title"
            value={manualTitle}
            onChange={(e) => setManualTitle(e.target.value)}
            placeholder="例如：早间科技周报"
          />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="direct-text-body">播客原文或角色台词</Label>
            <span className="text-xs font-mono tabular-nums text-muted-foreground">
              {manualText.trim().length.toLocaleString()} 字
            </span>
          </div>
          <Textarea
            id="direct-text-body"
            value={manualText}
            onChange={(e) => {
              setManualText(e.target.value);
              setErrorText(null);
            }}
            rows={6}
            placeholder={
              '粘贴任意文章进入 AI 改写，或直接输入固定角色前缀：\n〔主播〕（轻松开场）早上好，今天聊端侧语音模型。'
            }
            className="max-h-56 overflow-y-auto field-sizing-fixed"
          />
        </div>
        {errorText && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            <AlertDescription>{errorText}</AlertDescription>
          </Alert>
        )}
      </CardContent>
      <CardFooter className="flex-wrap justify-between gap-3">
        <span className="text-xs text-muted-foreground">
          纯文本不标角色默认使用「默认音色」单人朗读
        </span>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={!manualText.trim()}
            onClick={() => {
              const t = manualText.trim();
              if (t.length < 4) return setErrorText('请先输入待合成内容。');
              onSetDirectText(buildDirectTextResult(t), manualTitle.trim() || undefined);
              onDirectTextToSynthesize(t, manualTitle.trim() || undefined);
            }}
          >
            <AudioWaveform className="h-4 w-4" aria-hidden="true" />
            跳过改写直接合成
          </Button>
          <Button
            type="button"
            disabled={!manualText.trim()}
            onClick={() => {
              const t = manualText.trim();
              if (t.length < 10) return setErrorText('请输入至少 10 个字。');
              onSetDirectText(buildDirectTextResult(t), manualTitle.trim() || undefined);
              onProceedToRewrite();
            }}
          >
            载入并去 AI 改写
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </CardFooter>
    </>
  );
}
