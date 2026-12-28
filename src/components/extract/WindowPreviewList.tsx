import { useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, Download, Layers } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { ChapterTargetMinutes, PodcastMode, TranscriptWindow, TtsEngine } from '../../types';
import { exportSkillMarkdownBundle, triggerTextFileDownload } from '../../utils/exportDownload';

interface WindowPreviewListProps {
  jobId?: string;
  videoTitle: string;
  videoAuthor?: string;
  videoDescription?: string;
  durationSec?: number;
  fullTranscript: string;
  fullTimestampedText?: string;
  windows: TranscriptWindow[];
  podcastMode: PodcastMode;
  targetChapterMinutes?: ChapterTargetMinutes;
  ttsEngine?: TtsEngine;
  customNote: string;
  voiceCount: number;
  voiceNames: string[];
}

export function WindowPreviewList({
  jobId,
  videoTitle,
  videoAuthor,
  videoDescription,
  durationSec,
  fullTranscript,
  fullTimestampedText,
  windows,
  podcastMode,
  targetChapterMinutes = 20,
  ttsEngine,
  customNote,
  voiceCount,
  voiceNames,
}: WindowPreviewListProps) {
  const [copiedAll, setCopiedAll] = useState(false);
  const [copiedWindowIndex, setCopiedWindowIndex] = useState<number | null>(null);
  const [exportingAll, setExportingAll] = useState(false);
  const [showWindows, setShowWindows] = useState(false);

  const voices = voiceNames.map((name) => ({ name }));

  const buildAllMarkdown = () =>
    exportSkillMarkdownBundle({
      jobId,
      windowParam: 'all',
      mode: podcastMode,
      targetChapterMinutes,
      ttsEngine,
      voiceCount,
      voices,
      customNote,
      videoTitle,
      videoAuthor,
      videoDescription,
      durationSec,
      transcript: fullTranscript,
      timestampedText: fullTimestampedText,
    });

  const handleCopyAll = async () => {
    setExportingAll(true);
    try {
      const md = await buildAllMarkdown();
      try {
        await navigator.clipboard.writeText(md);
        setCopiedAll(true);
        window.setTimeout(() => setCopiedAll(false), 2000);
      } catch {
        const baseTitle = videoTitle.trim() || 'commutecast-transcript';
        triggerTextFileDownload(`${baseTitle}-Skill整包.md`, md);
      }
    } finally {
      setExportingAll(false);
    }
  };

  const handleExportAll = async () => {
    setExportingAll(true);
    try {
      const md = await buildAllMarkdown();
      const baseTitle = videoTitle.trim() || 'commutecast-transcript';
      triggerTextFileDownload(`${baseTitle}-Skill整包.md`, md);
    } finally {
      setExportingAll(false);
    }
  };

  const handleCopyWindow = async (win: TranscriptWindow) => {
    const md = await exportSkillMarkdownBundle({
      jobId,
      windowParam: win.index,
      mode: podcastMode,
      targetChapterMinutes,
      ttsEngine,
      voiceCount,
      voices,
      customNote,
      videoTitle,
      videoAuthor,
      videoDescription,
      durationSec,
      windowLabel: win.label,
      transcript: win.text,
      timestampedText: win.timestampedText,
    });
    try {
      await navigator.clipboard.writeText(md);
      setCopiedWindowIndex(win.index);
      window.setTimeout(() => setCopiedWindowIndex(null), 2000);
    } catch {
      triggerTextFileDownload(`${videoTitle || 'window'}-${win.index + 1}.md`, md);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 pb-4">
        <div className="space-y-1">
          <CardTitle className="text-sm flex items-center gap-1.5">
            <Layers className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            外部 AI 协作整包（适配 1M 上下文）
          </CardTitle>
          <CardDescription className="text-xs">
            直接复制完整 Skill + 原文粘贴到 ChatGPT / Claude / Gemini 即可；共{' '}
            {fullTranscript.length.toLocaleString()} 字
            {windows.length > 0 ? `（可选切分 ${windows.length} 段）` : ''}。
          </CardDescription>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="default"
            size="sm"
            className="h-8"
            onClick={() => void handleCopyAll()}
            disabled={exportingAll}
          >
            {copiedAll ? (
              <>
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                已复制完整 Skill + 原文
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                复制完整 Skill + 原文
              </>
            )}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8"
            onClick={() => void handleExportAll()}
            disabled={exportingAll}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            导出 .md 附件
          </Button>
        </div>
      </CardHeader>

      {windows.length > 0 && (
        <div className="border-t border-border">
          <button
            type="button"
            onClick={() => setShowWindows((v) => !v)}
            className="w-full flex items-center justify-between px-4 py-2.5 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/30 transition-colors"
          >
            <span>查看分段预览（仅超长素材手动分批时需要 · 共 {windows.length} 段）</span>
            {showWindows ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>

          {showWindows && (
            <CardContent className="p-0 border-t border-border divide-y divide-border max-h-64 overflow-y-auto">
              {windows.map((win) => (
                <div
                  key={win.index}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div className="min-w-0 space-y-0.5 flex-1">
                    <div className="font-medium text-foreground">{win.label}</div>
                    <div className="text-muted-foreground truncate">{win.text.slice(0, 72)}...</div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono tabular-nums text-muted-foreground">
                      {win.charCount.toLocaleString()} 字
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => void handleCopyWindow(win)}
                    >
                      {copiedWindowIndex === win.index ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                          已复制
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" aria-hidden="true" />
                          复制本窗
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              ))}
            </CardContent>
          )}
        </div>
      )}
    </Card>
  );
}
