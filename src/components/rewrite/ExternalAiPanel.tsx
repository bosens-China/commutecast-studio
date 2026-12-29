import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CardContent } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { Textarea } from '@/components/ui/textarea';
import { exportSkillMarkdownBundle, triggerTextFileDownload } from '../../utils/exportDownload';
import {
  copyTextAndOpenExternalAi,
  EXTERNAL_AI_TARGETS,
  type ExternalAiTarget,
  type ExternalAiTargetId,
} from '../../utils/externalAiLinks';
import type { ChapterTargetMinutes, PodcastMode, TtsEngine } from '../../types';

interface ActionNoticeState {
  tone: 'ok' | 'warn';
  text: string;
  fallbackTarget?: ExternalAiTarget;
}

interface ExternalAiPanelProps {
  jobId?: string;
  sourceTranscript: string;
  videoTitle: string;
  videoAuthor?: string;
  videoDescription: string;
  durationSec?: number;
  podcastMode: PodcastMode;
  targetChapterMinutes: ChapterTargetMinutes;
  ttsEngine?: TtsEngine;
  listenerProfile?: string;
  customNote: string;
  voiceCount: number;
  voiceNames: string[];
  hasScript?: boolean;
  assembledPrompt: string;
  pasteNotice: string | null;
  onApplyMarkdown: (raw: string) => void;
  onSetPasteNotice: (msg: string | null) => void;
}

export function ExternalAiPanel({
  jobId,
  sourceTranscript,
  videoTitle,
  videoAuthor,
  videoDescription,
  durationSec,
  podcastMode,
  targetChapterMinutes,
  ttsEngine,
  listenerProfile,
  customNote,
  voiceCount,
  voiceNames,
  hasScript = false,
  assembledPrompt,
  pasteNotice,
  onApplyMarkdown,
  onSetPasteNotice,
}: ExternalAiPanelProps) {
  const mdInputRef = useRef<HTMLInputElement | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const [copiedAction, setCopiedAction] = useState<'copy' | ExternalAiTargetId | null>(null);
  const [actionNotice, setActionNotice] = useState<ActionNoticeState | null>(null);
  const [pasteBuffer, setPasteBuffer] = useState('');
  const [showPromptPreview, setShowPromptPreview] = useState(false);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const flashCopied = (key: 'copy' | ExternalAiTargetId) => {
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
    }
    setCopiedAction(key);
    copiedTimerRef.current = window.setTimeout(() => {
      copiedTimerRef.current = null;
      setCopiedAction((current) => (current === key ? null : current));
    }, 2000);
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(assembledPrompt);
      flashCopied('copy');
      setActionNotice({
        tone: 'ok',
        text: '已复制完整 Skill + 原文，直接粘贴到任意外部 AI 即可生成。',
      });
    } catch {
      setActionNotice({
        tone: 'warn',
        text: '浏览器未授予剪贴板写入权限，请手动全选文本框复制或点击导出 .md 附件。',
      });
    }
  };

  const handleCopyAndOpenExternal = async (targetId: ExternalAiTargetId) => {
    const result = await copyTextAndOpenExternalAi(assembledPrompt, targetId, {
      contentLabel: '完整 Skill + 原文',
    });
    if (result.copied) flashCopied(targetId);
    setActionNotice({
      tone: result.copied && !result.openFailed ? 'ok' : 'warn',
      text: result.message,
      fallbackTarget: result.fallbackTarget,
    });
  };

  const handleDownloadSkillMd = async () => {
    try {
      const md = await exportSkillMarkdownBundle({
        jobId,
        windowParam: 'all',
        mode: podcastMode,
        targetChapterMinutes,
        ttsEngine,
        voiceCount,
        voices: voiceNames.map((name) => ({ name })),
        listenerProfile,
        customNote,
        videoTitle,
        videoAuthor,
        videoDescription,
        durationSec,
        transcript: sourceTranscript,
      });
      triggerTextFileDownload(`${videoTitle.trim() || 'commutecast'}-Skill整包.md`, md);
    } catch {
      setActionNotice({
        tone: 'warn',
        text: '导出 .md 附件失败，请稍后重试或直接点击上方复制按钮。',
      });
    }
  };

  const handlePasteFromClipboard = async () => {
    onSetPasteNotice(null);
    try {
      const clipText = await navigator.clipboard.readText();
      if (!clipText.trim()) {
        onSetPasteNotice('剪贴板为空，也可以直接在下方输入框粘贴或上传 .md 文件。');
        return;
      }
      onApplyMarkdown(clipText);
    } catch {
      onSetPasteNotice('请直接在下方输入框内按 Ctrl+V / Cmd+V 粘贴后点击「解析并导入」。');
    }
  };

  const handleUploadMdFile = async (file: File | null) => {
    if (!file) return;
    try {
      const content = await file.text();
      onApplyMarkdown(content);
    } catch {
      onSetPasteNotice('读取 .md 文件失败，请确认文件为 UTF-8 文本格式。');
    } finally {
      if (mdInputRef.current) mdInputRef.current.value = '';
    }
  };

  return (
    <CardContent className="py-5 flex flex-col gap-5">
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-col gap-2.5">
          <div className="min-w-0">
            <div className="text-sm font-medium">1. 复制完整 Skill + 原文发给外部 AI</div>
            <p className="text-xs text-muted-foreground">
              现代大模型均支持 1M 上下文，含动态音色人设与{' '}
              {sourceTranscript.length.toLocaleString()} 字原文
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={() => void handleCopyPrompt()}
            >
              {copiedAction === 'copy' ? (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  已复制
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  复制完整 Skill + 原文
                </>
              )}
            </Button>
            {(['gemini', 'aistudio'] as const).map((targetId) => (
              <Button
                key={targetId}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleCopyAndOpenExternal(targetId)}
              >
                {copiedAction === targetId ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                ) : (
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                复制并打开 {EXTERNAL_AI_TARGETS[targetId].label}
              </Button>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleDownloadSkillMd()}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              导出 .md 附件
            </Button>
          </div>
          {actionNotice && (
            <p
              role="status"
              aria-live="polite"
              className={
                actionNotice.tone === 'ok'
                  ? 'text-xs text-emerald-700 dark:text-emerald-400 leading-relaxed break-words'
                  : 'text-xs text-amber-700 dark:text-amber-400 leading-relaxed break-words'
              }
            >
              <span>{actionNotice.text}</span>
              {actionNotice.fallbackTarget && (
                <>
                  {' '}
                  <a
                    href={actionNotice.fallbackTarget.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline underline-offset-2 font-medium whitespace-nowrap"
                  >
                    手动打开 {actionNotice.fallbackTarget.label}
                  </a>
                </>
              )}
            </p>
          )}
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-start px-2 text-xs text-muted-foreground hover:text-foreground"
          onClick={() => setShowPromptPreview((v) => !v)}
        >
          {showPromptPreview ? (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {showPromptPreview
            ? '收起提示词与原文预览'
            : `预览提示词与原文（共 ${assembledPrompt.length.toLocaleString()} 字）`}
        </Button>

        {showPromptPreview && (
          <Textarea
            readOnly
            aria-label="拼装好的 Skill 与原文预览"
            value={assembledPrompt.slice(0, 8000)}
            rows={5}
            className="h-36 max-h-40 overflow-y-auto field-sizing-fixed text-xs font-mono bg-muted/40"
          />
        )}
      </div>

      <Separator />

      <div className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm font-medium">2. 导入外部 AI 返回的多章节稿件</div>
            <p className="text-xs text-muted-foreground">
              自动识别播客标题、章节边界与角色台词，无角色纯文本默认用单人音色
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              ref={mdInputRef}
              type="file"
              accept=".md,.txt,text/markdown,text/plain"
              className="sr-only"
              onChange={(e) => void handleUploadMdFile(e.target.files?.[0] ?? null)}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => mdInputRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              上传 .md
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handlePasteFromClipboard()}
            >
              <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
              剪贴板
            </Button>
          </div>
        </div>

        <Textarea
          value={pasteBuffer}
          onChange={(e) => setPasteBuffer(e.target.value)}
          rows={4}
          aria-label="粘贴外部 AI 返回的播客 Markdown"
          placeholder={
            '# 播客标题：ViteConf 2026 核心精华\n\n## 章节 01｜00:00:00 - 00:42:15｜Agent 时代的开发工具\n〔主播〕（沉稳开场）早上好，欢迎收听晨途播客。'
          }
          className="h-28 max-h-36 overflow-y-auto field-sizing-fixed text-xs font-mono"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            role="status"
            aria-live="polite"
            className="text-xs text-muted-foreground min-w-0 flex-1 break-words leading-relaxed"
          >
            {pasteNotice || '粘贴或上传 .md 后自动拆解为可选章节卡片'}
          </span>
          <Button
            type="button"
            variant={hasScript ? 'outline' : 'default'}
            size="sm"
            className="shrink-0"
            disabled={!pasteBuffer.trim()}
            onClick={() => {
              onApplyMarkdown(pasteBuffer);
              setPasteBuffer('');
            }}
          >
            解析并导入
          </Button>
        </div>
      </div>
    </CardContent>
  );
}
