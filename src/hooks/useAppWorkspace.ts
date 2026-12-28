import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AppView,
  ChapterRoleHint,
  ChapterTargetMinutes,
  DoctorReport,
  EngineSettings,
  ExperimentResult,
  ExtractionMethod,
  LocalTtsCapabilities,
  PodcastCastMember,
  PodcastChapter,
  PodcastEpisode,
  PresetVoiceOption,
  PublicConfig,
  QueueStateResponse,
  RewriteQualityReport,
  ScriptSegment,
  SpeakerVoiceConfig,
  UsageFailoverEvent,
  VoiceProfile,
  WorkflowProfile,
  WorkflowSession,
  WorkflowStep,
} from '../types';
import {
  BUILTIN_PROMPT_PRESETS,
  extractUniqueSpeakers,
  formatScriptAsTaggedText,
  parsePodcastScript,
  syncSpeakerVoiceConfigs,
} from '../utils/podcastPipeline';
import { summarizeQueueCounts } from '../utils/batchQueue';
import { computeReadiness } from '../utils/readiness';
import {
  clearSessionDraft,
  loadEngineSettings,
  loadSessionDraft,
  saveEngineSettings,
  saveSessionDraft,
} from '../utils/storage';
import { SAMPLE_EXPERIMENT_A, SAMPLE_EXPERIMENT_B, SAMPLE_VIDEO_META } from '../utils/sampleData';
import { sharedWsClient } from '../utils/wsClient';

function createInitialSession(): WorkflowSession {
  return {
    videoUrl: '', videoMeta: null, experimentA: null, experimentB: null, directText: null, activeSource: null,
    selectedPresetId: BUILTIN_PROMPT_PRESETS[0].id, podcastMode: 'auto', chapterTargetMinutes: 20,
    rewriteModel: 'gemini-3.5-flash-lite', enableSearch: false, customPromptNote: '', windowMinutes: 45,
    cookiesBrowser: 'none', activeJobId: null, podcastTitle: '', outline: [], segments: [],
    chapters: [], activeChapterId: null, speakerVoices: [], latestEpisodeId: null,
  };
}

function applyCastAndHintsToVoices(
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
        ? { ...v, style, bindingSource: 'voice-library', voiceProfileId: existing.id, proposedVoiceId: undefined, voiceDesignPrompt: designPrompt }
        : { ...v, style, proposedVoiceId: voiceId, voiceDesignPrompt: designPrompt };
    }
    const stripped = voiceId.replace(/^(?:library|voice_lib):/, '');
    const matched = profileMap.get(stripped) ?? profileByName.get(stripped);
    if (matched) return { ...v, style, bindingSource: 'voice-library', voiceProfileId: matched.id, proposedVoiceId: undefined };
    if (['Puck', 'Kore', 'Charon', 'Fenrir', 'Zephyr'].includes(voiceId)) {
      return { ...v, style, cloudVoice: voiceId as SpeakerVoiceConfig['cloudVoice'], proposedVoiceId: undefined };
    }
    return { ...v, style, mimoVoice: voiceId, localVoice: voiceId, proposedVoiceId: undefined };
  });
}

export function useAppWorkspace() {
  const [initialDraft] = useState(() => loadSessionDraft());
  const [activeView, setActiveView] = useState<AppView>(() => initialDraft?.activeView ?? 'studio');
  const [workflowStep, setWorkflowStep] = useState<WorkflowStep>(() => initialDraft?.workflowStep ?? 1);
  const [fineTuneOpen, setFineTuneOpen] = useState(false);
  const [engineSettings, setEngineSettings] = useState<EngineSettings>(() => loadEngineSettings());
  const [session, setSession] = useState<WorkflowSession>(() => {
    const base = createInitialSession();
    if (!initialDraft) return base;
    const restoredDirect = initialDraft.directTextSnippet?.trim()
      ? { method: 'text' as const, engineLabel: '直接输入（已自动恢复）', elapsedMs: 1, rawText: initialDraft.directTextSnippet, charCount: initialDraft.directTextSnippet.length, detectedSpeakers: 1, sourceNote: '已从本机草稿自动恢复文本' }
      : null;
    return {
      ...base,
      videoUrl: initialDraft.videoUrl ?? base.videoUrl, videoMeta: initialDraft.videoMeta ?? base.videoMeta,
      directText: restoredDirect, activeSource: initialDraft.activeSource ?? (restoredDirect ? 'text' : null),
      selectedPresetId: initialDraft.selectedPresetId ?? base.selectedPresetId, podcastMode: initialDraft.podcastMode ?? base.podcastMode,
      chapterTargetMinutes: initialDraft.chapterTargetMinutes ?? base.chapterTargetMinutes, rewriteModel: initialDraft.rewriteModel ?? base.rewriteModel,
      enableSearch: initialDraft.enableSearch ?? base.enableSearch, cookiesBrowser: initialDraft.cookiesBrowser ?? base.cookiesBrowser,
      windowMinutes: initialDraft.windowMinutes ?? base.windowMinutes, customPromptNote: initialDraft.customPromptNote ?? base.customPromptNote,
      activeJobId: initialDraft.activeJobId ?? null, podcastTitle: initialDraft.podcastTitle ?? '', modeReason: initialDraft.modeReason,
      qualityReport: initialDraft.qualityReport, cast: initialDraft.cast, outline: initialDraft.outline ?? [],
      chapters: initialDraft.chapters ?? [], activeChapterId: initialDraft.activeChapterId ?? null,
      segments: initialDraft.segments ?? [], speakerVoices: initialDraft.speakerVoices ?? [], latestEpisodeId: initialDraft.latestEpisodeId ?? null,
    };
  });

  const [serverConfig, setServerConfig] = useState<PublicConfig | null>(null);
  const [doctorReport, setDoctorReport] = useState<DoctorReport | null>(null);
  const [initialReadinessLoading, setInitialReadinessLoading] = useState(true);
  const [failoverBanner, setFailoverBanner] = useState<UsageFailoverEvent | null>(null);
  const [episodes, setEpisodes] = useState<PodcastEpisode[]>([]);
  const [episodesLoaded, setEpisodesLoaded] = useState(false);
  const [voiceProfiles, setVoiceProfiles] = useState<VoiceProfile[]>([]);
  const [mimoPresets, setMimoPresets] = useState<PresetVoiceOption[]>([]);
  const [geminiPresets, setGeminiPresets] = useState<PresetVoiceOption[]>([]);
  const [localCapabilities, setLocalCapabilities] = useState<LocalTtsCapabilities | null>(null);
  const [queueState, setQueueState] = useState<QueueStateResponse>({ running: false, paused: false, activeTaskId: null, tasks: [] });

  const refreshVoices = useCallback(async () => {
    try {
      const res = await fetch('/api/voices');
      if (!res.ok) return;
      const d = (await res.json()) as { voices?: VoiceProfile[]; mimoPresets?: PresetVoiceOption[]; geminiPresets?: PresetVoiceOption[]; localCapabilities?: LocalTtsCapabilities };
      setVoiceProfiles(Array.isArray(d.voices) ? d.voices : []);
      setMimoPresets(Array.isArray(d.mimoPresets) ? d.mimoPresets : []);
      setGeminiPresets(Array.isArray(d.geminiPresets) ? d.geminiPresets : []);
      if (d.localCapabilities) setLocalCapabilities(d.localCapabilities);
    } catch { /* ignore */ }
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const cfgRes = await fetch('/api/config');
      if (cfgRes.ok) {
        const cfg = (await cfgRes.json()) as PublicConfig;
        setServerConfig(cfg);
        setEngineSettings((prev) => {
          const next: EngineSettings = {
            ...prev, asrMode: cfg.asrMode, asrLocalBaseUrl: cfg.asrLocalBaseUrl, asrLocalModel: cfg.asrLocalModel,
            ttsEngine: cfg.ttsEngine ?? (cfg.ttsMode === 'local' ? 'local' : 'mimo'), ttsMode: cfg.ttsMode,
            ttsLocalBaseUrl: cfg.ttsLocalBaseUrl, ttsLocalModel: cfg.ttsLocalModel, mimoModel: cfg.mimoModel ?? prev.mimoModel, preferredHardware: cfg.preferredHardware,
          };
          saveEngineSettings(next);
          return next;
        });
        if (cfg.defaultChapterTargetMinutes) setSession((p) => ({ ...p, chapterTargetMinutes: cfg.defaultChapterTargetMinutes! }));
      }
    } catch { /* ignore */ }
    try {
      const docRes = await fetch('/api/doctor');
      if (docRes.ok) setDoctorReport((await docRes.json()) as DoctorReport);
    } catch { /* ignore */ } finally {
      setInitialReadinessLoading(false);
    }
    try {
      const [epRes, qRes] = await Promise.all([fetch('/api/episodes'), fetch('/api/queue')]);
      if (epRes.ok) {
        const d = (await epRes.json()) as { episodes?: PodcastEpisode[] };
        setEpisodes(Array.isArray(d.episodes) ? d.episodes : []);
      }
      if (qRes.ok) setQueueState((await qRes.json()) as QueueStateResponse);
    } catch { /* ignore */ } finally { setEpisodesLoaded(true); }
    await refreshVoices();
  }, [refreshVoices]);

  useEffect(() => {
    sharedWsClient.connect();
    const timer = window.setTimeout(() => void refreshAll(), 0);
    const unsub = sharedWsClient.subscribe((msg) => {
      if (msg.type === 'queue:updated') setQueueState(msg.payload as unknown as QueueStateResponse);
      else if (msg.type === 'episode:created') {
        const ep = msg.payload as unknown as PodcastEpisode;
        if (ep?.id) {
          setEpisodes((prev) =>
            prev.some((e) => e.id === ep.id)
              ? prev.map((e) => (e.id === ep.id ? ep : e))
              : [ep, ...prev]
          );
        }
      } else if (msg.type === 'doctor:status') setDoctorReport(msg.payload as unknown as DoctorReport);
      else if (msg.type === 'usage:failover') setFailoverBanner(msg.payload as unknown as UsageFailoverEvent);
    });
    return () => { window.clearTimeout(timer); unsub(); sharedWsClient.disconnect(); };
  }, [refreshAll]);

  useEffect(() => {
    const jobId = initialDraft?.activeJobId;
    if (!jobId) return;
    let cancelled = false;
    fetch(`/api/jobs/${encodeURIComponent(jobId)}`)
      .then((r) => (r.status === 404 ? (setSession((p) => (p.activeJobId === jobId ? { ...p, activeJobId: null } : p)), null) : r.ok ? r.json() : null))
      .then((job: { jobId?: string; kind?: 'youtube' | 'audio'; meta?: WorkflowSession['videoMeta']; rawText?: string; timestampedText?: string; windows?: ExperimentResult['windows']; charCount?: number; durationSec?: number; detectedSpeakers?: number; sourceEngine?: string } | null) => {
        if (cancelled || !job?.rawText) return;
        const method: ExtractionMethod = job.kind === 'audio' ? 'asr' : 'captions';
        const hydrated: ExperimentResult = { method, engineLabel: job.sourceEngine || (method === 'asr' ? '音频转写（已恢复）' : 'YouTube 字幕（已恢复）'), elapsedMs: 1, rawText: job.rawText, timestampedText: job.timestampedText, charCount: job.charCount ?? job.rawText.length, detectedSpeakers: job.detectedSpeakers ?? 1, jobId: job.jobId ?? jobId, windows: job.windows, durationSec: job.durationSec ?? job.meta?.durationSec, sourceNote: `已从任务 ${jobId} 自动恢复完整原文` };
        setSession((p) => ({ ...p, videoMeta: p.videoMeta ?? job.meta ?? null, experimentA: method === 'captions' ? hydrated : p.experimentA, experimentB: method === 'asr' ? hydrated : p.experimentB, activeSource: p.activeSource ?? method }));
      }).catch(() => {});
    return () => { cancelled = true; };
  }, [initialDraft?.activeJobId]);

  const activeResult = useMemo(() => {
    if (session.activeSource === 'captions' && session.experimentA) return session.experimentA;
    if (session.activeSource === 'asr' && session.experimentB) return session.experimentB;
    if (session.activeSource === 'text' && session.directText) return session.directText;
    return session.experimentA ?? session.experimentB ?? session.directText;
  }, [session.activeSource, session.experimentA, session.experimentB, session.directText]);

  useEffect(() => {
    saveSessionDraft({
      activeView, workflowStep, activeJobId: activeResult?.jobId ?? (session.activeSource === 'text' ? null : session.activeJobId) ?? null,
      videoUrl: session.videoUrl, videoMeta: session.videoMeta, activeSource: session.activeSource, selectedPresetId: session.selectedPresetId,
      podcastMode: session.podcastMode, chapterTargetMinutes: session.chapterTargetMinutes, rewriteModel: session.rewriteModel,
      enableSearch: session.enableSearch, cookiesBrowser: session.cookiesBrowser, windowMinutes: session.windowMinutes, customPromptNote: session.customPromptNote,
      podcastTitle: session.podcastTitle, modeReason: session.modeReason, qualityReport: session.qualityReport, cast: session.cast,
      outline: session.outline, chapters: session.chapters, activeChapterId: session.activeChapterId, segments: session.segments,
      speakerVoices: session.speakerVoices, latestEpisodeId: session.latestEpisodeId, directTextSnippet: session.directText?.rawText,
    });
  }, [activeView, workflowStep, session, activeResult]);

  const readiness = useMemo(() => computeReadiness(serverConfig, doctorReport, engineSettings), [serverConfig, doctorReport, engineSettings]);
  const queueCounts = useMemo(() => summarizeQueueCounts(queueState.tasks), [queueState.tasks]);
  const activeTask = useMemo(() => queueState.tasks.find((t) => t.id === queueState.activeTaskId) ?? queueState.tasks.find((t) => t.status === 'running') ?? null, [queueState]);
  const episodeGroupCount = useMemo(() => new Set(episodes.map((e) => e.groupId || e.id)).size, [episodes]);
  const latestEpisode = useMemo(() => (session.latestEpisodeId ? episodes.find((e) => e.id === session.latestEpisodeId) ?? null : null), [episodes, session.latestEpisodeId]);
  const configuredVoiceNames = useMemo(() => {
    if (voiceProfiles.length > 0) return voiceProfiles.map((v) => `${v.name}（${v.persona}）`);
    if (engineSettings.ttsEngine === 'mimo' && mimoPresets.length > 0) return mimoPresets.slice(0, 4).map((p) => p.label);
    if (engineSettings.ttsEngine === 'local' && localCapabilities?.presetVoices.length) return localCapabilities.presetVoices.map((p) => p.label);
    return session.speakerVoices.length > 0 ? session.speakerVoices.map((v) => v.speaker) : ['默认音色'];
  }, [voiceProfiles, engineSettings.ttsEngine, mimoPresets, localCapabilities, session.speakerVoices]);

  const applyQueueRes = useCallback((res: Response) => {
    if (!res.ok) return;
    void res
      .json()
      .then((d: QueueStateResponse | { state?: QueueStateResponse }) => {
        const next = 'tasks' in d ? d : d.state;
        if (next) setQueueState(next);
      })
      .catch(() => {});
  }, []);

  const handleUpdateSettings = useCallback((patch: Partial<EngineSettings>) => {
    setEngineSettings((prev) => { const next = { ...prev, ...patch }; saveEngineSettings(next); return next; });
  }, []);

  const handleSetSegments = useCallback((segments: ScriptSegment[]) => {
    setSession((p) => ({
      ...p, segments, speakerVoices: syncSpeakerVoiceConfigs(extractUniqueSpeakers(segments), p.speakerVoices),
      chapters: p.activeChapterId && p.chapters.length > 0 ? p.chapters.map((ch) => (ch.id === p.activeChapterId ? { ...ch, segments } : ch)) : p.chapters,
    }));
  }, []);

  const handleApplyChapters = useCallback((title: string, chapters: PodcastChapter[], activeId: string | null, meta?: { modeReason?: string; qualityReport?: RewriteQualityReport | null; cast?: PodcastCastMember[] }) => {
    setSession((p) => {
      const target = chapters.find((c) => c.id === activeId) ?? chapters[0] ?? null;
      const segments = target?.segments ?? [];
      return {
        ...p, podcastTitle: title || p.podcastTitle, modeReason: meta?.modeReason, qualityReport: meta ? meta.qualityReport : null, cast: meta?.cast,
        chapters, activeChapterId: target?.id ?? null, segments, outline: target?.outline ?? [],
        speakerVoices: applyCastAndHintsToVoices(syncSpeakerVoiceConfigs(extractUniqueSpeakers(segments), p.speakerVoices), target?.roleHints, meta?.cast, voiceProfiles),
      };
    });
  }, [voiceProfiles]);

  const handleSelectChapter = useCallback((chapterId: string) => {
    setSession((p) => {
      const target = p.chapters.find((c) => c.id === chapterId);
      if (!target) return p;
      return {
        ...p, activeChapterId: target.id, podcastTitle: target.title || p.podcastTitle, outline: target.outline, segments: target.segments,
        speakerVoices: applyCastAndHintsToVoices(syncSpeakerVoiceConfigs(extractUniqueSpeakers(target.segments), p.speakerVoices), target.roleHints, p.cast, voiceProfiles),
      };
    });
  }, [voiceProfiles]);

  const handleSelectProfile = useCallback(async (profile: WorkflowProfile, patch: Partial<EngineSettings>) => {
    handleUpdateSettings(patch);
    try {
      const res = await fetch('/api/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ workflowProfile: profile, asrMode: patch.asrMode, ttsEngine: patch.ttsEngine }) });
      if (res.ok) setServerConfig((await res.json()) as PublicConfig);
    } catch { /* ignore */ }
  }, [handleUpdateSettings]);

  const handleChangeChapterTargetMinutes = useCallback((minutes: ChapterTargetMinutes) => {
    setSession((p) => ({ ...p, chapterTargetMinutes: minutes }));
    void fetch('/api/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ defaultChapterTargetMinutes: minutes }) })
      .then(async (r) => { if (r.ok) setServerConfig((await r.json()) as PublicConfig); }).catch(() => {});
  }, []);

  const handleDirectTextToSynthesize = useCallback((rawText: string, title?: string) => {
    const parsed = parsePodcastScript(rawText);
    if (parsed.length === 0) return;
    setSession((p) => ({ ...p, podcastTitle: title || p.podcastTitle || p.videoMeta?.title || '直接文本播客', segments: parsed, speakerVoices: syncSpeakerVoiceConfigs(extractUniqueSpeakers(parsed), p.speakerVoices) }));
    setFineTuneOpen(true);
    setWorkflowStep(3);
  }, []);

  const handleLoadSample = useCallback(() => {
    setSession((p) => ({ ...p, videoUrl: SAMPLE_VIDEO_META.url, videoMeta: SAMPLE_VIDEO_META, experimentA: SAMPLE_EXPERIMENT_A, experimentB: SAMPLE_EXPERIMENT_B, activeSource: 'captions', podcastTitle: SAMPLE_VIDEO_META.title }));
  }, []);

  const handleEnqueueYouTubeUrls = useCallback((urls: string[]) => {
    void fetch('/api/queue/tasks', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls, priority: 'normal', presetId: session.selectedPresetId, mode: session.podcastMode, targetChapterMinutes: session.chapterTargetMinutes, customNote: session.customPromptNote, ttsEngine: engineSettings.ttsEngine, autoStart: true }),
    }).then(applyQueueRes).catch(() => {});
  }, [session.selectedPresetId, session.podcastMode, session.chapterTargetMinutes, session.customPromptNote, engineSettings.ttsEngine, applyQueueRes]);

  const handleEnqueueAudioTask = useCallback((file: File) => {
    const form = new FormData();
    form.append('file', file);
    form.append('presetId', session.selectedPresetId);
    form.append('mode', session.podcastMode);
    form.append('targetChapterMinutes', String(session.chapterTargetMinutes));
    form.append('customNote', session.customPromptNote);
    form.append('ttsEngine', engineSettings.ttsEngine);
    form.append('autoStart', 'true');
    void fetch('/api/queue/audio-task', { method: 'POST', body: form }).then(applyQueueRes).catch(() => {});
  }, [session.selectedPresetId, session.podcastMode, session.chapterTargetMinutes, session.customPromptNote, engineSettings.ttsEngine, applyQueueRes]);

  const handleEnqueueTextTask = useCallback((payload: { title?: string; rawText: string; skipRewrite: boolean }) => {
    void fetch('/api/queue/text-task', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, mode: session.podcastMode, targetChapterMinutes: session.chapterTargetMinutes, customNote: session.customPromptNote, ttsEngine: engineSettings.ttsEngine, autoStart: true }),
    }).then(applyQueueRes).catch(() => {});
  }, [session.podcastMode, session.chapterTargetMinutes, session.customPromptNote, engineSettings.ttsEngine, applyQueueRes]);

  const handleBringBackToStudio = useCallback((ep: PodcastEpisode) => {
    const scriptText = formatScriptAsTaggedText(ep.segments);
    const syncedVoices = syncSpeakerVoiceConfigs(extractUniqueSpeakers(ep.segments), []).map((v) => {
      const b = ep.speakerBindings?.find((item) => item.speaker === v.speaker);
      if (!b) return v;
      return {
        ...v, bindingSource: b.source,
        voiceProfileId: b.source === 'voice-library' ? b.voiceId : undefined,
        mimoVoice: b.source === 'mimo-preset' ? b.voiceId : v.mimoVoice,
        localVoice: b.source === 'local-preset' ? b.voiceId : v.localVoice,
        cloudVoice: b.source === 'gemini-preset' ? (b.voiceId as SpeakerVoiceConfig['cloudVoice']) : v.cloudVoice,
        style: b.style || v.style,
      };
    });
    setSession((p) => ({
      ...p, videoUrl: ep.sourceUrl || p.videoUrl,
      videoMeta: ep.sourceUrl ? { url: ep.sourceUrl, videoId: '', title: ep.title, originalTitle: ep.originalTitle, author: ep.sourceAuthor, coverPath: ep.coverPath, coverUrl: ep.coverUrl, durationSec: ep.durationSec } : p.videoMeta,
      directText: { method: 'text', engineLabel: '从播客库载入重改写', elapsedMs: 1, rawText: scriptText, charCount: scriptText.length, detectedSpeakers: ep.speakers.length || 1, sourceNote: `载自「${ep.title}」` },
      activeSource: 'text', activeJobId: ep.sourceJobId ?? null, podcastTitle: ep.title, outline: ep.outline, segments: ep.segments, chapters: [], activeChapterId: null, speakerVoices: syncedVoices,
    }));
    setActiveView('studio');
    setFineTuneOpen(true);
    setWorkflowStep(2);
  }, []);

  const handleRenameEpisode = useCallback(
    async (id: string, patch: { title: string; branchLabel?: string }) => {
      const res = await fetch(`/api/episodes/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `重命名失败（HTTP ${res.status}）`);
      }
      const data = (await res.json()) as { episode?: PodcastEpisode };
      if (data.episode) {
        const updated = data.episode;
        setEpisodes((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
      }
    },
    []
  );

  const handleResetSession = useCallback(() => {
    clearSessionDraft();
    setSession(createInitialSession());
    setActiveView('studio');
    setWorkflowStep(1);
    setFineTuneOpen(false);
  }, []);
  return {
    activeView, setActiveView, workflowStep, setWorkflowStep, fineTuneOpen, setFineTuneOpen,
    engineSettings, session, setSession, serverConfig, setServerConfig, initialReadinessLoading,
    failoverBanner, setFailoverBanner, episodes, setEpisodes, episodesLoaded, voiceProfiles, mimoPresets, geminiPresets,
    localCapabilities, queueState, setQueueState, readiness, queueCounts, activeTask, episodeGroupCount,
    latestEpisode, configuredVoiceNames, refreshVoices, applyQueueRes, handleUpdateSettings, handleSetSegments,
    handleApplyChapters, handleSelectChapter, handleSelectProfile, handleChangeChapterTargetMinutes,
    handleDirectTextToSynthesize, handleLoadSample, handleEnqueueYouTubeUrls, handleEnqueueAudioTask,
    handleEnqueueTextTask, handleBringBackToStudio, handleRenameEpisode, handleResetSession,
  };
}
