import { useEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ChapterTargetMinutes, PodcastMode, TtsEngine } from '../../types';
import {
  copyTextAndOpenExternalAi,
  EXTERNAL_AI_TARGETS,
  type ExternalAiTarget,
  type ExternalAiTargetId,
} from '../../utils/externalAiLinks';
import { buildSkillPromptPackage } from '../../utils/podcastPipeline';

interface DirectTextSkillBarProps {
  manualTitle: string;
  manualText: string;
  isStandardScript: boolean;
  podcastMode: PodcastMode;
  targetChapterMinutes: ChapterTargetMinutes;
  ttsEngine?: TtsEngine;
  voiceNames: string[];
  customNote: string;
}

interface SkillNoticeState {
  tone: 'ok' | 'warn';
  text: string;
  fallbackTarget?: ExternalAiTarget;
}

function computeMarkdownFence(content: string): string {
  let maxRun = 0;
  const matches = content.match(/`+/g);
  if (matches) {
    for (const run of matches) {
      if (run.length > maxRun) maxRun = run.length;
    }
  }
  return '`'.repeat(Math.max(3, maxRun + 1));
}

export function DirectTextSkillBar({
  manualTitle,
  manualText,
  isStandardScript,
  podcastMode,
  targetChapterMinutes,
  ttsEngine,
  voiceNames,
  customNote,
}: DirectTextSkillBarProps) {
  const [copiedAction, setCopiedAction] = useState<'skill' | ExternalAiTargetId | null>(null);
  const [skillNotice, setSkillNotice] = useState<SkillNoticeState | null>(null);
  const [serverSkillTemplate, setServerSkillTemplate] = useState<string | null>(null);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (ttsEngine) params.set('ttsEngine', ttsEngine);
    params.set('mode', podcastMode);
    params.set('targetChapterMinutes', String(targetChapterMinutes));
    void fetch(`/api/skill/template?${params.toString()}`, { signal: controller.signal })
      .then((res) => (res.ok ? (res.json() as Promise<{ markdown?: string }>) : null))
      .then((data) => {
        if (typeof data?.markdown === 'string' && data.markdown.trim()) {
          setServerSkillTemplate(data.markdown);
        }
      })
      .catch(() => {
        // Keep client protocol fallback when template endpoint is unreachable or aborted.
      });
    return () => controller.abort();
  }, [ttsEngine, podcastMode, targetChapterMinutes]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const willBundleRaw = Boolean(manualText.trim()) && !isStandardScript;

  const flashCopied = (key: 'skill' | ExternalAiTargetId) => {
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
    }
    setCopiedAction(key);
    copiedTimerRef.current = window.setTimeout(() => {
      copiedTimerRef.current = null;
      setCopiedAction((current) => (current === key ? null : current));
    }, 2000);
  };

  const buildSkillCopyPayload = (): { text: string; bundledRaw: boolean } => {
    const raw = manualText.trim();
    const bundledRaw = Boolean(raw) && !isStandardScript;
    const title = manualTitle.trim();
    const trimmedNote = customNote.trim();
    if (serverSkillTemplate) {
      const baseTemplate = trimmedNote
        ? `${serverSkillTemplate.trim()}\n\n- 用户补充要求：${trimmedNote}`
        : serverSkillTemplate.trim();
      if (!bundledRaw) return { text: `${baseTemplate}\n`, bundledRaw: false };
      const fence = computeMarkdownFence(raw);
      const parts = ['---', '## 待改写原始素材'];
      if (title) parts.push(`- 标题：${title}`);
      parts.push(`${fence}text\n${raw}\n${fence}`);
      return { text: `${baseTemplate}\n\n${parts.join('\n\n')}\n`, bundledRaw: true };
    }
    return {
      text: buildSkillPromptPackage({
        transcript: bundledRaw ? raw : '（请在此处粘贴你的文章、笔记或视频字幕）',
        videoTitle: bundledRaw && title ? title : undefined,
        mode: podcastMode,
        targetChapterMinutes,
        engineHint: ttsEngine,
        allowCustomVoiceProposal: ttsEngine ? ttsEngine !== 'gemini' : undefined,
        customNote,
        availableVoiceCount: Math.max(1, voiceNames.length),
        voicePersonas: voiceNames.map((name) => ({ name })),
      }),
      bundledRaw,
    };
  };

  const handleCopySkillTemplate = async () => {
    const { text, bundledRaw } = buildSkillCopyPayload();
    try {
      await navigator.clipboard.writeText(text);
      flashCopied('skill');
      setSkillNotice({
        tone: 'ok',
        text: bundledRaw
          ? '已复制 Skill + 原文，直接粘贴到任意外部 AI 即可生成播客稿。'
          : '已复制 Skill 提示词，直接粘贴到外部 AI 并附上原文即可。',
      });
    } catch {
      setSkillNotice({
        tone: 'warn',
        text: '浏览器未授予剪贴板写入权限，请稍后重试。',
      });
    }
  };

  const handleCopyAndOpenExternal = async (targetId: ExternalAiTargetId) => {
    const { text, bundledRaw } = buildSkillCopyPayload();
    const result = await copyTextAndOpenExternalAi(text, targetId, {
      contentLabel: bundledRaw ? 'Skill + 原文' : 'Skill 提示词',
    });
    if (result.copied) flashCopied(targetId);
    setSkillNotice({
      tone: result.copied && !result.openFailed ? 'ok' : 'warn',
      text: result.message,
      fallbackTarget: result.fallbackTarget,
    });
  };

  return (
    <div className="rounded-lg bg-muted/45 p-3 flex flex-col gap-2.5">
      <div className="flex flex-col gap-1 min-w-0">
        <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
          <FileText className="h-3.5 w-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
          <span>Skill 协作规范</span>
        </div>
        <p className="text-xs text-muted-foreground leading-relaxed">
          {isStandardScript
            ? '当前已识别为标准播客稿，上方按钮仅复制空白 Skill 模板（不会附带当前台词）。'
            : '支持直接粘贴 Skill v2 或〔角色名〕台词稿；若下方已填入文章或笔记，一键复制会自动附带原文。'}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void handleCopySkillTemplate()}
        >
          {copiedAction === 'skill' ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              {willBundleRaw ? '已复制 Skill + 原文' : '已复制 Skill'}
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              {willBundleRaw ? '复制 Skill + 原文' : '复制 Skill 提示词'}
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
      </div>
      {skillNotice && (
        <p
          role="status"
          aria-live="polite"
          className={
            skillNotice.tone === 'ok'
              ? 'text-xs text-emerald-700 dark:text-emerald-400 leading-relaxed break-words'
              : 'text-xs text-amber-700 dark:text-amber-400 leading-relaxed break-words'
          }
        >
          <span>{skillNotice.text}</span>
          {skillNotice.fallbackTarget && (
            <>
              {' '}
              <a
                href={skillNotice.fallbackTarget.url}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2 font-medium whitespace-nowrap"
              >
                手动打开 {skillNotice.fallbackTarget.label}
              </a>
            </>
          )}
        </p>
      )}
    </div>
  );
}
