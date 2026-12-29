import type { ChapterTargetMinutes, PodcastMode, TtsEngine } from '../types';
import { buildSkillPromptPackage, type SkillPromptVoicePersona } from './skillProtocol';

export function triggerTextFileDownload(fileName: string, content: string): void {
  const safeName = fileName.replace(/[\\/:*?"<>|]/g, '_').trim() || 'commutecast-skill.md';
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export interface ExportSkillBundleOptions {
  jobId?: string;
  windowParam: 'all' | number;
  mode: PodcastMode;
  targetChapterMinutes?: ChapterTargetMinutes;
  ttsEngine?: TtsEngine;
  voiceCount: number;
  voices: SkillPromptVoicePersona[];
  listenerProfile?: string;
  customNote?: string;
  videoTitle?: string;
  videoAuthor?: string;
  videoDescription?: string;
  durationSec?: number;
  windowLabel?: string;
  transcript: string;
  timestampedText?: string;
}

export async function exportSkillMarkdownBundle(
  options: ExportSkillBundleOptions
): Promise<string> {
  if (options.jobId) {
    const params = new URLSearchParams();
    params.set('window', String(options.windowParam));
    params.set('mode', options.mode);
    if (options.targetChapterMinutes) {
      params.set('targetChapterMinutes', String(options.targetChapterMinutes));
    }
    if (options.ttsEngine) {
      params.set('ttsEngine', options.ttsEngine);
    }
    params.set('voiceCount', String(options.voiceCount));
    if (options.voices.length > 0) {
      params.set('voices', options.voices.map((v) => v.name).join(','));
    }
    if (options.customNote?.trim()) {
      params.set('customNote', options.customNote.trim());
    }
    const res = await fetch(
      `/api/jobs/${encodeURIComponent(options.jobId)}/export?${params.toString()}`
    );
    if (res.ok) {
      return await res.text();
    }
  }

  return buildSkillPromptPackage({
    transcript: options.transcript,
    timestampedText: options.timestampedText,
    videoTitle: options.videoTitle,
    videoAuthor: options.videoAuthor,
    videoDescription: options.videoDescription,
    durationSec: options.durationSec,
    windowLabel: options.windowLabel,
    mode: options.mode,
    targetChapterMinutes: options.targetChapterMinutes,
    engineHint: options.ttsEngine,
    allowCustomVoiceProposal: options.ttsEngine ? options.ttsEngine !== 'gemini' : undefined,
    listenerProfile: options.listenerProfile,
    customNote: options.customNote,
    availableVoiceCount: options.voiceCount,
    voicePersonas: options.voices,
  });
}
