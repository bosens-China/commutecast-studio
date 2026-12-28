import { useState } from 'react';
import { Check, Copy, Download, Layers } from 'lucide-react';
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
  const [copiedWindowIndex, setCopiedWindowIndex] = useState<number | null>(null);
  const [exportingAll, setExportingAll] = useState(false);

  const voices = voiceNames.map((name) => ({ name }));

  const handleExportAll = async () => {
    setExportingAll(true);
    try {
      const md = await exportSkillMarkdownBundle({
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
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b pb-4">
        <div className="space-y-1">
          <CardTitle className="text-sm flex items-center gap-1.5">
            <Layers className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            原文分段预览与整包导出
          </CardTitle>
          <CardDescription className="text-xs">
            共切分 {windows.length} 段（不截断句子）；可将整包文件拖入 ChatGPT / Claude，或逐段复制处理。
          </CardDescription>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8"
          onClick={handleExportAll}
          disabled={exportingAll}
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          导出整包附件（提示词 + 完整字幕）
        </Button>
      </CardHeader>

      {windows.length > 0 && (
        <CardContent className="p-0 divide-y divide-border max-h-64 overflow-y-auto">
          {windows.map((win) => (
            <div
              key={win.index}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
            >
              <div className="min-w-0 space-y-0.5 flex-1">
                <div className="font-medium text-foreground">{win.label}</div>
                <div className="text-muted-foreground truncate">
                  {win.text.slice(0, 72)}...
                </div>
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
    </Card>
  );
}
