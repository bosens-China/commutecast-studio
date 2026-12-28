import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  AudioWaveform,
  Check,
  Copy,
  FileText,
  Sparkles,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CardContent, CardFooter } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { ChapterTargetMinutes, ExperimentResult, PodcastMode, TtsEngine } from '../../types';
import { buildSkillPromptPackage } from '../../utils/podcastPipeline';

export interface DirectTextTabProps {
  initialText: string;
  podcastMode?: PodcastMode;
  targetChapterMinutes?: ChapterTargetMinutes;
  ttsEngine?: TtsEngine;
  voiceNames?: string[];
  customNote?: string;
  rewriteReady?: boolean;
  synthesizeReady?: boolean;
  onSetDirectText: (res: ExperimentResult, title?: string) => void;
  onDirectTextToSynthesize: (rawText: string, title?: string) => void;
  onProceedToRewrite: () => void;
  onEnqueueTextTask?: (payload: { title?: string; rawText: string; skipRewrite: boolean }) => void;
}

function detectStandardScriptFormat(raw: string): { isStandard: boolean; label: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { isStandard: false, label: '待输入内容' };
  const hasYamlFrontmatter = /^---\s*\n[\s\S]*?(?:protocol|cast|podcast_title|title)\s*:/i.test(
    trimmed
  );
  const hasSpeakerTags = /^\s*〔[^〕\n]{1,20}〕/m.test(trimmed);
  if (hasYamlFrontmatter) return { isStandard: true, label: 'Skill v2 标准播客稿（含 YAML 头部）' };
  if (hasSpeakerTags) return { isStandard: true, label: '标准角色台词稿（含 〔角色〕 标记）' };
  return { isStandard: false, label: '纯文本 / 文章笔记' };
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
  podcastMode = 'auto',
  targetChapterMinutes = 20,
  ttsEngine,
  voiceNames = [],
  customNote = '',
  rewriteReady = true,
  synthesizeReady = true,
  onSetDirectText,
  onDirectTextToSynthesize,
  onProceedToRewrite,
  onEnqueueTextTask,
}: DirectTextTabProps) {
  const [manualTitle, setManualTitle] = useState('');
  const [manualText, setManualText] = useState(initialText);
  const [prevInitialText, setPrevInitialText] = useState(initialText);
  const [errorText, setErrorText] = useState<string | null>(null);

  if (initialText !== prevInitialText) {
    setPrevInitialText(initialText);
    setManualText(initialText);
    if (!initialText) setManualTitle('');
  }
  const [copiedSkill, setCopiedSkill] = useState(false);
  const [copyingSkill, setCopyingSkill] = useState(false);

  const detected = useMemo(() => detectStandardScriptFormat(manualText), [manualText]);

  const handleCopySkillTemplate = async () => {
    setCopyingSkill(true);
    setErrorText(null);
    let markdown = '';
    try {
      const params = new URLSearchParams();
      if (ttsEngine) params.set('ttsEngine', ttsEngine);
      params.set('mode', podcastMode);
      params.set('targetChapterMinutes', String(targetChapterMinutes));
      const res = await fetch(`/api/skill/template?${params.toString()}`);
      if (res.ok) {
        const data = (await res.json()) as { markdown?: string };
        if (typeof data.markdown === 'string' && data.markdown.trim()) {
          markdown = data.markdown;
        }
      }
    } catch {
      // fall back to client protocol builder
    }

    if (!markdown) {
      markdown = buildSkillPromptPackage({
        transcript: '（请在此处粘贴你的文章、笔记或视频字幕）',
        mode: podcastMode,
        targetChapterMinutes,
        engineHint: ttsEngine,
        allowCustomVoiceProposal: ttsEngine ? ttsEngine !== 'gemini' : undefined,
        customNote,
        availableVoiceCount: Math.max(1, voiceNames.length),
        voicePersonas: voiceNames.map((name) => ({ name })),
      });
    }

    try {
      await navigator.clipboard.writeText(markdown);
      setCopiedSkill(true);
      window.setTimeout(() => setCopiedSkill(false), 2000);
    } catch {
      setErrorText('浏览器未授予剪贴板写入权限，请稍后重试。');
    } finally {
      setCopyingSkill(false);
    }
  };

  const handleEnqueue = (skipRewrite: boolean) => {
    const t = manualText.trim();
    if (t.length < 4) return setErrorText('请先输入至少 4 个字的内容。');
    if (onEnqueueTextTask) {
      onEnqueueTextTask({
        title: manualTitle.trim() || undefined,
        rawText: t,
        skipRewrite,
      });
      return;
    }
    onSetDirectText(buildDirectTextResult(t), manualTitle.trim() || undefined);
    if (skipRewrite) {
      onDirectTextToSynthesize(t, manualTitle.trim() || undefined);
    } else {
      onProceedToRewrite();
    }
  };

  const handleFineTune = (target: 'rewrite' | 'synthesize') => {
    const t = manualText.trim();
    const minLen = target === 'synthesize' ? 4 : 10;
    if (t.length < minLen) return setErrorText(`请输入至少 ${minLen} 个字。`);
    onSetDirectText(buildDirectTextResult(t), manualTitle.trim() || undefined);
    if (target === 'synthesize') {
      onDirectTextToSynthesize(t, manualTitle.trim() || undefined);
    } else {
      onProceedToRewrite();
    }
  };

  return (
    <>
      <CardContent className="px-4 sm:px-6 py-5 space-y-4">
        <div className="rounded-lg border border-border bg-muted/40 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
              <FileText className="h-3.5 w-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
              <span>Skill 协作规范（支持直接粘贴外部 AI 输出）</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="secondary" className="font-mono font-normal">
                Skill v2 YAML Frontmatter
              </Badge>
              <Badge variant="secondary" className="font-mono font-normal">
                〔角色名〕（语气）台词
              </Badge>
              <Badge variant="secondary" className="font-normal">
                纯文本自动单人朗读
              </Badge>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0 w-full sm:w-auto"
            disabled={copyingSkill}
            onClick={() => void handleCopySkillTemplate()}
          >
            {copiedSkill ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                已复制 Skill 提示词
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                复制 Skill 提示词
              </>
            )}
          </Button>
        </div>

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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="direct-text-body">播客原文或角色台词</Label>
            <div className="flex items-center gap-2 text-xs">
              {manualText.trim() && (
                <Badge
                  variant={detected.isStandard ? 'outline' : 'secondary'}
                  className={
                    detected.isStandard
                      ? 'border-emerald-600/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : undefined
                  }
                >
                  {detected.label}
                </Badge>
              )}
              <span className="font-mono tabular-nums text-muted-foreground">
                {manualText.trim().length.toLocaleString()} 字
              </span>
            </div>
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
              '粘贴任意文章/笔记，或直接粘贴外部 AI 生成的播客稿：\n〔主播〕（轻松开场）早上好，今天聊端侧语音模型。'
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

      <CardFooter className="px-4 sm:px-6 flex-wrap justify-between gap-2.5 border-t border-border pt-4">
        <span className="text-xs text-muted-foreground">
          {detected.isStandard
            ? '已识别标准播客稿，可跳过改写直接后台合成'
            : '纯文本默认走 AI 改写；无角色标记直接朗读将使用默认音色'}
        </span>

        <div className="flex flex-wrap items-center gap-2">
          {detected.isStandard ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!manualText.trim()}
                onClick={() => handleFineTune('synthesize')}
              >
                进入音色精调
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!manualText.trim() || !synthesizeReady}
                onClick={() => handleEnqueue(true)}
              >
                <AudioWaveform className="h-3.5 w-3.5" aria-hidden="true" />
                一键后台合成
              </Button>
            </>
          ) : rewriteReady ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={!manualText.trim()}
                onClick={() => handleFineTune('rewrite')}
              >
                分步精调
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!manualText.trim() || !synthesizeReady}
                onClick={() => handleEnqueue(true)}
              >
                <AudioWaveform className="h-3.5 w-3.5" aria-hidden="true" />
                直接朗读合成
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!manualText.trim() || !synthesizeReady}
                onClick={() => handleEnqueue(false)}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                一键后台改写
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!manualText.trim() || !synthesizeReady}
                onClick={() => handleEnqueue(true)}
              >
                <AudioWaveform className="h-3.5 w-3.5" aria-hidden="true" />
                直接朗读合成
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!manualText.trim()}
                onClick={() => handleFineTune('rewrite')}
              >
                载入外部 AI 改写
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </>
          )}
        </div>
      </CardFooter>
    </>
  );
}
