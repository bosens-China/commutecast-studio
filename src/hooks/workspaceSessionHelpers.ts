import type {
  ChapterRoleHint,
  PodcastCastMember,
  PodcastEpisode,
  SpeakerVoiceConfig,
  VoiceProfile,
  WorkflowSession,
} from '../types';
import {
  extractUniqueSpeakers,
  formatScriptAsTaggedText,
  syncSpeakerVoiceConfigs,
} from '../utils/podcastPipeline';
import type { SessionDraft } from '../utils/storage';

export function createInitialSession(): WorkflowSession {
  return {
    videoUrl: '',
    videoMeta: null,
    experimentA: null,
    experimentB: null,
    directText: null,
    activeSource: null,
    selectedPresetId: 'default',
    podcastMode: 'auto',
    chapterTargetMinutes: 45,
    rewriteModel: 'gemini-3.5-flash-lite',
    enableSearch: false,
    customPromptNote: '',
    dualTtsCompare: false,
    windowMinutes: 45,
    cookiesBrowser: 'none',
    activeJobId: null,
    podcastTitle: '',
    outline: [],
    segments: [],
    chapters: [],
    activeChapterId: null,
    speakerVoices: [],
    latestEpisodeId: null,
  };
}

export function createSessionFromDraft(initialDraft: SessionDraft | null): WorkflowSession {
  const base = createInitialSession();
  if (!initialDraft) return base;
  const restoredDirect = initialDraft.directTextSnippet?.trim()
    ? {
        method: 'text' as const,
        engineLabel: '直接输入（已自动恢复）',
        elapsedMs: 1,
        rawText: initialDraft.directTextSnippet,
        charCount: initialDraft.directTextSnippet.length,
        detectedSpeakers: 1,
        sourceNote: '已从本机草稿自动恢复文本',
      }
    : null;
  return {
    ...base,
    videoUrl: initialDraft.videoUrl ?? base.videoUrl,
    videoMeta: initialDraft.videoMeta ?? base.videoMeta,
    directText: restoredDirect,
    activeSource: initialDraft.activeSource ?? (restoredDirect ? 'text' : null),
    selectedPresetId: initialDraft.selectedPresetId ?? base.selectedPresetId,
    podcastMode: initialDraft.podcastMode ?? base.podcastMode,
    chapterTargetMinutes: initialDraft.chapterTargetMinutes ?? base.chapterTargetMinutes,
    rewriteModel: initialDraft.rewriteModel ?? base.rewriteModel,
    enableSearch: initialDraft.enableSearch ?? base.enableSearch,
    cookiesBrowser: initialDraft.cookiesBrowser ?? base.cookiesBrowser,
    windowMinutes: initialDraft.windowMinutes ?? base.windowMinutes,
    customPromptNote: initialDraft.customPromptNote ?? base.customPromptNote,
    activeJobId: initialDraft.activeJobId ?? null,
    podcastTitle: initialDraft.podcastTitle ?? '',
    modeReason: initialDraft.modeReason,
    qualityReport: initialDraft.qualityReport,
    cast: initialDraft.cast,
    outline: initialDraft.outline ?? [],
    chapters: initialDraft.chapters ?? [],
    activeChapterId: initialDraft.activeChapterId ?? null,
    segments: initialDraft.segments ?? [],
    speakerVoices: initialDraft.speakerVoices ?? [],
    latestEpisodeId: initialDraft.latestEpisodeId ?? null,
  };
}

export function applyCastAndHintsToVoices(
  voices: SpeakerVoiceConfig[],
  roleHints?: ChapterRoleHint[],
  cast?: PodcastCastMember[],
  voiceProfiles?: VoiceProfile[]
): SpeakerVoiceConfig[] {
  const hintMap = new Map((roleHints ?? []).map((h) => [h.speaker, h]));
  const castMap = new Map((cast ?? []).map((c) => [c.role, c]));
  const profileMap = new Map((voiceProfiles ?? []).map((p) => [p.id, p]));
  const profileByName = new Map((voiceProfiles ?? []).map((p) => [p.name, p]));
  return voices.map((v) => {
    const hint = hintMap.get(v.speaker);
    const castItem = castMap.get(v.speaker);
    const style = hint?.style || castItem?.persona || v.style;
    const voiceId = castItem?.voiceId || hint?.voiceId;
    const designPrompt = castItem?.voiceDesignPrompt || hint?.voiceDesignPrompt;
    if (!voiceId) return { ...v, style };
    if (voiceId.startsWith('custom:')) {
      const existing = profileByName.get(v.speaker);
      return existing
        ? {
            ...v,
            style,
            bindingSource: 'voice-library',
            voiceProfileId: existing.id,
            proposedVoiceId: undefined,
            voiceDesignPrompt: designPrompt,
          }
        : { ...v, style, proposedVoiceId: voiceId, voiceDesignPrompt: designPrompt };
    }
    const stripped = voiceId.replace(/^(?:library|voice_lib):/, '');
    const matched = profileMap.get(stripped) ?? profileByName.get(stripped);
    if (matched)
      return {
        ...v,
        style,
        bindingSource: 'voice-library',
        voiceProfileId: matched.id,
        proposedVoiceId: undefined,
      };
    if (['Puck', 'Kore', 'Charon', 'Fenrir', 'Zephyr'].includes(voiceId)) {
      return {
        ...v,
        style,
        cloudVoice: voiceId as SpeakerVoiceConfig['cloudVoice'],
        proposedVoiceId: undefined,
      };
    }
    return { ...v, style, localVoice: voiceId, proposedVoiceId: undefined };
  });
}

export function buildSessionFromEpisode(
  prev: WorkflowSession,
  ep: PodcastEpisode
): WorkflowSession {
  const scriptText = formatScriptAsTaggedText(ep.segments);
  const syncedVoices = syncSpeakerVoiceConfigs(extractUniqueSpeakers(ep.segments), []).map((v) => {
    const b = ep.speakerBindings?.find((item) => item.speaker === v.speaker);
    if (!b) return v;
    const validBindingSource =
      b.source === 'voice-library' ||
      b.source === 'gemini-preset' ||
      b.source === 'local-preset' ||
      b.source === 'local-default'
        ? b.source
        : undefined;
    return {
      ...v,
      bindingSource: validBindingSource,
      voiceProfileId: b.source === 'voice-library' ? b.voiceId : undefined,
      localVoice: b.source === 'local-preset' ? b.voiceId : v.localVoice,
      cloudVoice:
        b.source === 'gemini-preset'
          ? (b.voiceId as SpeakerVoiceConfig['cloudVoice'])
          : v.cloudVoice,
      style: b.style || v.style,
    };
  });
  return {
    ...prev,
    videoUrl: ep.sourceUrl || prev.videoUrl,
    videoMeta: ep.sourceUrl
      ? {
          url: ep.sourceUrl,
          videoId: '',
          title: ep.title,
          originalTitle: ep.originalTitle,
          author: ep.sourceAuthor,
          coverPath: ep.coverPath,
          coverUrl: ep.coverUrl,
          durationSec: ep.durationSec,
        }
      : prev.videoMeta,
    directText: {
      method: 'text',
      engineLabel: '从播客库载入重改写',
      elapsedMs: 1,
      rawText: scriptText,
      charCount: scriptText.length,
      detectedSpeakers: ep.speakers.length || 1,
      sourceNote: `载自「${ep.title}」`,
    },
    activeSource: 'text',
    activeJobId: ep.sourceJobId ?? null,
    podcastTitle: ep.title,
    outline: ep.outline,
    segments: ep.segments,
    chapters: [],
    activeChapterId: null,
    speakerVoices: syncedVoices,
  };
}
