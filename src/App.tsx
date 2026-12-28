import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AppView,
  BatchTask,
  ChapterRoleHint,
  ChapterTargetMinutes,
  CookiesBrowser,
  DoctorReport,
  EngineSettings,
  ExperimentResult,
  ExtractionMethod,
  LocalTtsCapabilities,
  PodcastCastMember,
  PodcastChapter,
  PodcastEpisode,
  PodcastMode,
  PresetVoiceOption,
  PublicConfig,
  QueueStateResponse,
  RewriteModel,
  RewriteQualityReport,
  ScriptSegment,
  SpeakerVoiceConfig,
  TaskPriority,
  UsageFailoverEvent,
  VoiceProfile,
  WorkflowProfile,
  WorkflowSession,
  WorkflowStep,
} from './types';
import {
  BUILTIN_PROMPT_PRESETS,
  extractUniqueSpeakers,
  parsePodcastScript,
  syncSpeakerVoiceConfigs,
} from './utils/podcastPipeline';
import { summarizeQueueCounts } from './utils/batchQueue';
import { computeReadiness } from './utils/readiness';
import {
  clearSessionDraft,
  loadEngineSettings,
  loadSessionDraft,
  loadThemePreference,
  saveEngineSettings,
  saveSessionDraft,
  saveThemePreference,
} from './utils/storage';
import { SAMPLE_EXPERIMENT_A, SAMPLE_EXPERIMENT_B, SAMPLE_VIDEO_META } from './utils/sampleData';
import { sharedWsClient } from './utils/wsClient';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { OnboardingBanner } from './components/OnboardingBanner';
import { ExtractStage } from './components/ExtractStage';
import { RewriteStage } from './components/RewriteStage';
import { SynthesizeStage } from './components/SynthesizeStage';
import { BatchQueueView } from './components/BatchQueueView';
import { LibraryView } from './components/LibraryView';
import { VoiceLibraryView } from './components/VoiceLibraryView';
import { KeysUsageView } from './components/KeysUsageView';
import { EngineSettingsView } from './components/EngineSettingsView';

function createInitialSession(): WorkflowSession {
  return {
    videoUrl: '',
    videoMeta: null,
    experimentA: null,
    experimentB: null,
    directText: null,
    activeSource: null,
    selectedPresetId: BUILTIN_PROMPT_PRESETS[0].id,
    podcastMode: 'auto',
    chapterTargetMinutes: 20,
    rewriteModel: 'gemini-3.5-flash-lite',
    enableSearch: false,
    customPromptNote: '',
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

    if (!voiceId) {
      return { ...v, style };
    }
    if (voiceId.startsWith('custom:')) {
      const existingByName = profileByName.get(v.speaker);
      if (existingByName) {
        return {
          ...v,
          style,
          bindingSource: 'voice-library',
          voiceProfileId: existingByName.id,
          proposedVoiceId: undefined,
          voiceDesignPrompt: designPrompt,
        };
      }
      return {
        ...v,
        style,
        proposedVoiceId: voiceId,
        voiceDesignPrompt: designPrompt,
      };
    }
    const strippedVoiceId = voiceId.replace(/^(?:library|voice_lib):/, '');
    const matchedProfile = profileMap.get(strippedVoiceId) ?? profileByName.get(strippedVoiceId);
    if (matchedProfile) {
      return {
        ...v,
        style,
        bindingSource: 'voice-library',
        voiceProfileId: matchedProfile.id,
        proposedVoiceId: undefined,
      };
    }
    if (['Puck', 'Kore', 'Charon', 'Fenrir', 'Zephyr'].includes(voiceId)) {
      return {
        ...v,
        style,
        cloudVoice: voiceId as SpeakerVoiceConfig['cloudVoice'],
        proposedVoiceId: undefined,
      };
    }
    return {
      ...v,
      style,
      mimoVoice: voiceId,
      localVoice: voiceId,
      proposedVoiceId: undefined,
    };
  });
}

export default function App() {
  const [initialDraft] = useState(() => loadSessionDraft());
  const [activeView, setActiveView] = useState<AppView>(() => initialDraft?.activeView ?? 'workflow');
  const [workflowStep, setWorkflowStep] = useState<WorkflowStep>(() => initialDraft?.workflowStep ?? 1);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [theme, setTheme] = useState<'light' | 'dark'>(() => loadThemePreference());
  const [engineSettings, setEngineSettings] = useState<EngineSettings>(() => loadEngineSettings());
  const [session, setSession] = useState<WorkflowSession>(() => {
    const base = createInitialSession();
    if (!initialDraft) return base;
    const restoredDirect =
      initialDraft.directTextSnippet && initialDraft.directTextSnippet.trim().length > 0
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
  });

  // Backend-persisted resources (Phase 2)
  const [serverConfig, setServerConfig] = useState<PublicConfig | null>(null);
  const [doctorReport, setDoctorReport] = useState<DoctorReport | null>(null);
  const [initialReadinessLoading, setInitialReadinessLoading] = useState(true);
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const [onboardingForcedOpen, setOnboardingForcedOpen] = useState(false);
  const [failoverBanner, setFailoverBanner] = useState<UsageFailoverEvent | null>(null);
  const [episodes, setEpisodes] = useState<PodcastEpisode[]>([]);
  const [voiceProfiles, setVoiceProfiles] = useState<VoiceProfile[]>([]);
  const [mimoPresets, setMimoPresets] = useState<PresetVoiceOption[]>([]);
  const [geminiPresets, setGeminiPresets] = useState<PresetVoiceOption[]>([]);
  const [localCapabilities, setLocalCapabilities] = useState<LocalTtsCapabilities | null>(null);
  const [queueState, setQueueState] = useState<QueueStateResponse>({
    running: false,
    paused: false,
    activeTaskId: null,
    tasks: [],
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    saveThemePreference(theme);
  }, [theme]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [activeView, workflowStep]);

  const refreshVoices = useCallback(async () => {
    try {
      const res = await fetch('/api/voices');
      if (!res.ok) return;
      const data = (await res.json()) as {
        voices?: VoiceProfile[];
        mimoPresets?: PresetVoiceOption[];
        geminiPresets?: PresetVoiceOption[];
        localCapabilities?: LocalTtsCapabilities;
      };
      setVoiceProfiles(Array.isArray(data.voices) ? data.voices : []);
      setMimoPresets(Array.isArray(data.mimoPresets) ? data.mimoPresets : []);
      setGeminiPresets(Array.isArray(data.geminiPresets) ? data.geminiPresets : []);
      if (data.localCapabilities) setLocalCapabilities(data.localCapabilities);
    } catch {
      // ignore offline transient fetch error
    }
  }, []);

  const refreshEpisodes = useCallback(async () => {
    try {
      const res = await fetch('/api/episodes');
      if (!res.ok) return;
      const data = (await res.json()) as { episodes?: PodcastEpisode[] };
      setEpisodes(Array.isArray(data.episodes) ? data.episodes : []);
    } catch {
      // ignore
    }
  }, []);

  const refreshQueue = useCallback(async () => {
    try {
      const res = await fetch('/api/queue');
      if (!res.ok) return;
      const data = (await res.json()) as QueueStateResponse;
      setQueueState(data);
    } catch {
      // ignore
    }
  }, []);

  const refreshConfigAndDoctor = useCallback(async () => {
    try {
      const cfgRes = await fetch('/api/config');
      if (cfgRes.ok) {
        const cfg = (await cfgRes.json()) as PublicConfig;
        setServerConfig(cfg);
        setEngineSettings((prev) => {
          const next: EngineSettings = {
            ...prev,
            asrMode: cfg.asrMode,
            asrLocalBaseUrl: cfg.asrLocalBaseUrl,
            asrLocalModel: cfg.asrLocalModel,
            ttsEngine: cfg.ttsEngine ?? (cfg.ttsMode === 'local' ? 'local' : 'mimo'),
            ttsMode: cfg.ttsMode,
            ttsLocalBaseUrl: cfg.ttsLocalBaseUrl,
            ttsLocalModel: cfg.ttsLocalModel,
            mimoModel: cfg.mimoModel ?? prev.mimoModel,
            preferredHardware: cfg.preferredHardware,
          };
          saveEngineSettings(next);
          return next;
        });
        if (cfg.defaultChapterTargetMinutes) {
          setSession((prev) => ({
            ...prev,
            chapterTargetMinutes: cfg.defaultChapterTargetMinutes!,
          }));
        }
      }
    } catch {
      // ignore
    }

    try {
      const docRes = await fetch('/api/doctor');
      if (docRes.ok) {
        const doc = (await docRes.json()) as DoctorReport;
        setDoctorReport(doc);
      }
    } catch {
      // ignore
    } finally {
      setInitialReadinessLoading(false);
    }
  }, []);

  useEffect(() => {
    sharedWsClient.connect();
    const timer = window.setTimeout(() => {
      void refreshConfigAndDoctor();
      void refreshVoices();
      void refreshEpisodes();
      void refreshQueue();
    }, 0);

    const unsubscribe = sharedWsClient.subscribe((msg) => {
      if (msg.type === 'queue:updated') {
        setQueueState(msg.payload as unknown as QueueStateResponse);
      } else if (msg.type === 'episode:created') {
        const ep = msg.payload as unknown as PodcastEpisode;
        if (ep?.id) {
          setEpisodes((prev) => [ep, ...prev.filter((e) => e.id !== ep.id)]);
        }
      } else if (msg.type === 'doctor:status') {
        setDoctorReport(msg.payload as unknown as DoctorReport);
      } else if (msg.type === 'usage:failover') {
        setFailoverBanner(msg.payload as unknown as UsageFailoverEvent);
      }
    });

    return () => {
      window.clearTimeout(timer);
      unsubscribe();
      sharedWsClient.disconnect();
    };
  }, [refreshConfigAndDoctor, refreshVoices, refreshEpisodes, refreshQueue]);

  const readiness = useMemo(
    () => computeReadiness(serverConfig, doctorReport, engineSettings),
    [serverConfig, doctorReport, engineSettings]
  );

  const showOnboarding =
    onboardingForcedOpen ||
    (serverConfig !== null && !serverConfig.setupCompleted && !onboardingDismissed);

  const queueCounts = useMemo(() => summarizeQueueCounts(queueState.tasks), [queueState.tasks]);

  const activeResult = useMemo(() => {
    if (session.activeSource === 'captions' && session.experimentA) return session.experimentA;
    if (session.activeSource === 'asr' && session.experimentB) return session.experimentB;
    if (session.activeSource === 'text' && session.directText) return session.directText;
    return session.experimentA ?? session.experimentB ?? session.directText;
  }, [session.activeSource, session.experimentA, session.experimentB, session.directText]);

  const activeTranscript = activeResult?.rawText ?? '';

  // Real voice names fed into Skill dynamic context block
  const configuredVoiceNames = useMemo(() => {
    if (voiceProfiles.length > 0) {
      return voiceProfiles.map((v) => `${v.name}（${v.persona}）`);
    }
    if (engineSettings.ttsEngine === 'mimo' && mimoPresets.length > 0) {
      return mimoPresets.slice(0, 4).map((p) => p.label);
    }
    if (engineSettings.ttsEngine === 'local' && localCapabilities && localCapabilities.presetVoices.length > 0) {
      return localCapabilities.presetVoices.map((p) => p.label);
    }
    if (session.speakerVoices.length > 0) {
      return session.speakerVoices.map((v) => v.speaker);
    }
    return ['默认音色'];
  }, [voiceProfiles, engineSettings.ttsEngine, mimoPresets, localCapabilities, session.speakerVoices]);

  const latestEpisode = useMemo(() => {
    if (!session.latestEpisodeId) return null;
    return episodes.find((e) => e.id === session.latestEpisodeId) ?? null;
  }, [episodes, session.latestEpisodeId]);

  const handleUpdateSettings = useCallback((patch: Partial<EngineSettings>) => {
    setEngineSettings((prev) => {
      const next = { ...prev, ...patch };
      saveEngineSettings(next);
      return next;
    });
  }, []);

  const handleSetSegments = useCallback((segments: ScriptSegment[]) => {
    setSession((prev) => {
      const speakers = extractUniqueSpeakers(segments);
      const speakerVoices = syncSpeakerVoiceConfigs(speakers, prev.speakerVoices);
      const chapters =
        prev.activeChapterId && prev.chapters.length > 0
          ? prev.chapters.map((ch) => (ch.id === prev.activeChapterId ? { ...ch, segments } : ch))
          : prev.chapters;
      return { ...prev, segments, chapters, speakerVoices };
    });
  }, []);

  const handleApplyChapters = useCallback(
    (
      title: string,
      chapters: PodcastChapter[],
      activeId: string | null,
      meta?: {
        modeReason?: string;
        qualityReport?: RewriteQualityReport | null;
        cast?: PodcastCastMember[];
      }
    ) => {
      setSession((prev) => {
        const target = chapters.find((c) => c.id === activeId) ?? chapters[0] ?? null;
        const segments = target?.segments ?? [];
        const outline = target?.outline ?? [];
        const speakers = extractUniqueSpeakers(segments);
        const speakerVoices = applyCastAndHintsToVoices(
          syncSpeakerVoiceConfigs(speakers, prev.speakerVoices),
          target?.roleHints,
          meta?.cast,
          voiceProfiles
        );
        return {
          ...prev,
          podcastTitle: title || prev.podcastTitle,
          modeReason: meta ? meta.modeReason : undefined,
          qualityReport: meta ? meta.qualityReport : null,
          cast: meta?.cast,
          chapters,
          activeChapterId: target?.id ?? null,
          segments,
          outline,
          speakerVoices,
        };
      });
    },
    [voiceProfiles]
  );

  const handleSelectChapter = useCallback((chapterId: string) => {
    setSession((prev) => {
      const target = prev.chapters.find((c) => c.id === chapterId);
      if (!target) return prev;
      const speakers = extractUniqueSpeakers(target.segments);
      const speakerVoices = applyCastAndHintsToVoices(
        syncSpeakerVoiceConfigs(speakers, prev.speakerVoices),
        target.roleHints,
        prev.cast,
        voiceProfiles
      );
      return {
        ...prev,
        activeChapterId: target.id,
        podcastTitle: target.title || prev.podcastTitle,
        outline: target.outline,
        segments: target.segments,
        speakerVoices,
      };
    });
  }, [voiceProfiles]);

  const handleSelectProfile = useCallback(
    async (profile: WorkflowProfile, patch: Partial<EngineSettings>) => {
      handleUpdateSettings(patch);
      try {
        const res = await fetch('/api/config', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            workflowProfile: profile,
            asrMode: patch.asrMode,
            ttsEngine: patch.ttsEngine,
          }),
        });
        if (res.ok) {
          const updated = (await res.json()) as PublicConfig;
          setServerConfig(updated);
        }
      } catch {
        // ignore
      }
    },
    [handleUpdateSettings]
  );

  const handleCompleteSetup = useCallback(async () => {
    try {
      const res = await fetch('/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setupCompleted: true }),
      });
      if (res.ok) {
        const updated = (await res.json()) as PublicConfig;
        setServerConfig(updated);
      }
    } finally {
      setOnboardingDismissed(true);
      setOnboardingForcedOpen(false);
    }
  }, []);

  const handleChangeChapterTargetMinutes = useCallback((minutes: ChapterTargetMinutes) => {
    setSession((prev) => ({ ...prev, chapterTargetMinutes: minutes }));
    void fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ defaultChapterTargetMinutes: minutes }),
    })
      .then(async (res) => {
        if (res.ok) setServerConfig((await res.json()) as PublicConfig);
      })
      .catch(() => {});
  }, []);

  const handleEpisodeCreated = useCallback((episode: PodcastEpisode) => {
    setEpisodes((prev) => [episode, ...prev.filter((e) => e.id !== episode.id)]);
    setSession((prev) => ({ ...prev, latestEpisodeId: episode.id }));
  }, []);

  const handleDeleteEpisode = useCallback(async (id: string) => {
    const res = await fetch(`/api/episodes/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!res.ok) return;
    setEpisodes((prev) => prev.filter((e) => e.id !== id));
    setSession((prev) => (prev.latestEpisodeId === id ? { ...prev, latestEpisodeId: null } : prev));
  }, []);

  const applyQueueResponse = useCallback((res: Response) => {
    if (!res.ok) return;
    void res.json().then((data: QueueStateResponse | { state?: QueueStateResponse }) => {
      const next = 'tasks' in data ? data : data.state;
      if (next) setQueueState(next);
    });
  }, []);

  const handleAddBatchTasks = useCallback(
    (
      items: Array<{ url: string; videoId: string; title?: string; isDemoTask?: boolean }>,
      options: { priority: TaskPriority; presetId: string; customNote: string; autoStart: boolean }
    ) => {
      void fetch('/api/queue/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          urls: items.map((i) => i.url),
          priority: options.priority,
          presetId: options.presetId,
          customNote: options.customNote,
          ttsEngine: engineSettings.ttsEngine,
          autoStart: options.autoStart,
        }),
      }).then(applyQueueResponse);
    },
    [engineSettings.ttsEngine, applyQueueResponse]
  );

  const handleToggleQueueEnabled = useCallback(() => {
    const endpoint = queueState.running && !queueState.paused ? '/api/queue/pause' : '/api/queue/start';
    void fetch(endpoint, { method: 'POST' }).then(applyQueueResponse);
  }, [queueState.running, queueState.paused, applyQueueResponse]);

  const handleAttachAudioAndRetry = useCallback(
    (taskId: string, file: File) => {
      const form = new FormData();
      form.append('file', file);
      void (async () => {
        const attachRes = await fetch(`/api/queue/tasks/${encodeURIComponent(taskId)}/attach-audio`, {
          method: 'POST',
          body: form,
        });
        if (!attachRes.ok) return;
        applyQueueResponse(attachRes);
        const retryRes = await fetch(`/api/queue/tasks/${encodeURIComponent(taskId)}/retry`, {
          method: 'POST',
        });
        applyQueueResponse(retryRes);
      })();
    },
    [applyQueueResponse]
  );

  const handleResetSession = useCallback(() => {
    clearSessionDraft();
    setSession(createInitialSession());
    setActiveView('workflow');
    setWorkflowStep(1);
  }, []);

  // Rehydrate full transcript + windows from backend job store on F5 refresh
  useEffect(() => {
    const jobId = initialDraft?.activeJobId;
    if (!jobId) return;
    let cancelled = false;
    fetch(`/api/jobs/${encodeURIComponent(jobId)}`)
      .then((res) => {
        if (res.status === 404) {
          if (!cancelled) {
            setSession((prev) => (prev.activeJobId === jobId ? { ...prev, activeJobId: null } : prev));
          }
          return null;
        }
        return res.ok ? res.json() : null;
      })
      .then(
        (
          job: {
            jobId?: string;
            kind?: 'youtube' | 'audio';
            meta?: WorkflowSession['videoMeta'];
            rawText?: string;
            timestampedText?: string;
            windows?: ExperimentResult['windows'];
            charCount?: number;
            durationSec?: number;
            detectedSpeakers?: number;
            sourceEngine?: string;
          } | null
        ) => {
          if (cancelled || !job?.rawText) return;
          const method: ExtractionMethod = job.kind === 'audio' ? 'asr' : 'captions';
          const hydrated: ExperimentResult = {
            method,
            engineLabel: job.sourceEngine || (method === 'asr' ? '音频转写（已恢复）' : 'YouTube 字幕（已恢复）'),
            elapsedMs: 1,
            rawText: job.rawText,
            timestampedText: job.timestampedText,
            charCount: job.charCount ?? job.rawText.length,
            detectedSpeakers: job.detectedSpeakers ?? 1,
            jobId: job.jobId ?? jobId,
            windows: job.windows,
            durationSec: job.durationSec ?? job.meta?.durationSec,
            sourceNote: `已从任务 ${jobId} 自动恢复完整原文`,
          };
          setSession((prev) => ({
            ...prev,
            videoMeta: prev.videoMeta ?? job.meta ?? null,
            experimentA: method === 'captions' ? hydrated : prev.experimentA,
            experimentB: method === 'asr' ? hydrated : prev.experimentB,
            activeSource: prev.activeSource ?? method,
          }));
        }
      )
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [initialDraft?.activeJobId]);

  // Persist lightweight draft state for zero-loss F5 refresh
  useEffect(() => {
    const activeJobId =
      activeResult?.jobId ?? (session.activeSource === 'text' ? null : session.activeJobId) ?? null;
    saveSessionDraft({
      activeView,
      workflowStep,
      activeJobId,
      videoUrl: session.videoUrl,
      videoMeta: session.videoMeta,
      activeSource: session.activeSource,
      selectedPresetId: session.selectedPresetId,
      podcastMode: session.podcastMode,
      chapterTargetMinutes: session.chapterTargetMinutes,
      rewriteModel: session.rewriteModel,
      enableSearch: session.enableSearch,
      cookiesBrowser: session.cookiesBrowser,
      windowMinutes: session.windowMinutes,
      customPromptNote: session.customPromptNote,
      podcastTitle: session.podcastTitle,
      modeReason: session.modeReason,
      qualityReport: session.qualityReport,
      cast: session.cast,
      outline: session.outline,
      chapters: session.chapters,
      activeChapterId: session.activeChapterId,
      segments: session.segments,
      speakerVoices: session.speakerVoices,
      latestEpisodeId: session.latestEpisodeId,
      directTextSnippet: session.directText?.rawText,
    });
  }, [activeView, workflowStep, session, activeResult]);

  return (
    <div className="min-h-screen flex bg-background text-foreground">
      <Sidebar
        activeView={activeView}
        workflowStep={workflowStep}
        hasTranscript={activeTranscript.length > 0}
        hasScript={session.segments.length > 0}
        episodeCount={episodes.length}
        voiceCount={voiceProfiles.length}
        queuePendingCount={queueCounts.running + queueCounts.queued}
        queueRunning={queueState.running || queueCounts.running > 0}
        readinessLoading={initialReadinessLoading}
        readinessMissingCount={initialReadinessLoading ? 0 : readiness.missingCount}
        engineSettings={engineSettings}
        theme={theme}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onSelectView={setActiveView}
        onSelectStep={setWorkflowStep}
        onOpenQuickSetup={() => {
          setActiveView('workflow');
          setOnboardingForcedOpen(true);
        }}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar
          activeView={activeView}
          workflowStep={workflowStep}
          onResetSession={handleResetSession}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
          {failoverBanner && (
            <div className="rounded-lg border border-blue-600/30 bg-blue-500/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-blue-900 dark:text-blue-200">
              <span>
                检测到免费额度用完或拥堵（{failoverBanner.model}），已自动切换至 Gemini 付费兜底通道继续执行。
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setActiveView('keys');
                    setFailoverBanner(null);
                  }}
                  className="underline underline-offset-2 font-medium"
                >
                  查看用量账本
                </button>
                <button
                  type="button"
                  onClick={() => setFailoverBanner(null)}
                  className="opacity-70 hover:opacity-100"
                >
                  关闭
                </button>
              </div>
            </div>
          )}

          {showOnboarding && activeView === 'workflow' && (
            <OnboardingBanner
              activeProfile={readiness.profile}
              readiness={readiness}
              checking={initialReadinessLoading}
              onSelectProfile={handleSelectProfile}
              onCompleteSetup={handleCompleteSetup}
              onDismissForSession={() => {
                setOnboardingDismissed(true);
                setOnboardingForcedOpen(false);
              }}
              onOpenEngineSettings={() => {
                setOnboardingDismissed(true);
                setOnboardingForcedOpen(false);
                setActiveView('engines');
              }}
              onOpenKeysView={() => {
                setOnboardingDismissed(true);
                setOnboardingForcedOpen(false);
                setActiveView('keys');
              }}
            />
          )}

          {activeView === 'workflow' && workflowStep === 1 && (
            <ExtractStage
              videoUrl={session.videoUrl}
              videoMeta={session.videoMeta}
              experimentA={session.experimentA}
              experimentB={session.experimentB}
              directText={session.directText}
              activeSource={session.activeSource}
              engineSettings={engineSettings}
              windowMinutes={session.windowMinutes}
              cookiesBrowser={session.cookiesBrowser}
              podcastMode={session.podcastMode}
              targetChapterMinutes={session.chapterTargetMinutes}
              customNote={session.customPromptNote}
              voiceNames={configuredVoiceNames}
              asrDisabledReason={readiness.asrDisabledReason}
              onChangeUrl={(videoUrl) => setSession((prev) => ({ ...prev, videoUrl }))}
              onChangeWindowMinutes={(windowMinutes) => setSession((prev) => ({ ...prev, windowMinutes }))}
              onChangeCookiesBrowser={(cookiesBrowser: CookiesBrowser) => setSession((prev) => ({ ...prev, cookiesBrowser }))}
              onUpdateVideoMeta={(videoMeta) => setSession((prev) => ({ ...prev, videoMeta, podcastTitle: prev.podcastTitle || videoMeta?.title || '' }))}
              onUpdateVideoDescription={(description) => setSession((prev) => (prev.videoMeta ? { ...prev, videoMeta: { ...prev.videoMeta, description } } : prev))}
              onSetExperimentA={(res: ExperimentResult) => setSession((prev) => ({ ...prev, experimentA: res, activeSource: 'captions', podcastTitle: prev.podcastTitle || prev.videoMeta?.title || '' }))}
              onSetExperimentB={(res: ExperimentResult) => setSession((prev) => ({ ...prev, experimentB: res, activeSource: 'asr', podcastTitle: prev.podcastTitle || prev.videoMeta?.title || '' }))}
              onSetDirectText={(res: ExperimentResult, title?: string) => setSession((prev) => ({ ...prev, directText: res, activeSource: 'text', podcastTitle: title || prev.podcastTitle || prev.videoMeta?.title || '' }))}
              onDirectTextToSynthesize={(rawText: string, title?: string) => {
                const parsed = parsePodcastScript(rawText);
                if (parsed.length === 0) return;
                setSession((prev) => ({
                  ...prev,
                  podcastTitle: title || prev.podcastTitle || prev.videoMeta?.title || '直接文本播客',
                  segments: parsed,
                  speakerVoices: syncSpeakerVoiceConfigs(extractUniqueSpeakers(parsed), prev.speakerVoices),
                }));
                setWorkflowStep(3);
              }}
              onSelectActiveSource={(activeSource: ExtractionMethod) => setSession((prev) => ({ ...prev, activeSource }))}
              onLoadSample={() => setSession((prev) => ({ ...prev, videoUrl: SAMPLE_VIDEO_META.url, videoMeta: SAMPLE_VIDEO_META, experimentA: SAMPLE_EXPERIMENT_A, experimentB: SAMPLE_EXPERIMENT_B, activeSource: 'captions', podcastTitle: SAMPLE_VIDEO_META.title }))}
              onProceedToRewrite={() => setWorkflowStep(2)}
              onOpenEngineSettings={() => setActiveView('engines')}
            />
          )}

          {activeView === 'workflow' && workflowStep === 2 && (
            <RewriteStage
              sourceTranscript={activeTranscript}
              jobId={activeResult?.jobId}
              videoTitle={session.videoMeta?.title || ''}
              videoAuthor={session.videoMeta?.author}
              videoDescription={session.videoMeta?.description || ''}
              durationSec={activeResult?.durationSec ?? session.videoMeta?.durationSec}
              sourceDetectedSpeakers={activeResult?.detectedSpeakers}
              selectedPresetId={session.selectedPresetId}
              podcastMode={session.podcastMode}
              chapterTargetMinutes={session.chapterTargetMinutes}
              rewriteModel={session.rewriteModel}
              enableSearch={session.enableSearch}
              customPromptNote={session.customPromptNote}
              podcastTitle={session.podcastTitle}
              modeReason={session.modeReason}
              qualityReport={session.qualityReport}
              outline={session.outline}
              segments={session.segments}
              chapters={session.chapters}
              activeChapterId={session.activeChapterId}
              engineSettings={engineSettings}
              voiceNames={configuredVoiceNames}
              hasGeminiPaidKey={Boolean(serverConfig?.hasGeminiPaidKey)}
              localFallbackIsSingleDefault={localCapabilities?.fallbackLevel === 'single-default'}
              rewriteDisabledReason={readiness.rewriteDisabledReason}
              onChangePodcastMode={(podcastMode: PodcastMode) => setSession((prev) => ({ ...prev, podcastMode }))}
              onChangeChapterTargetMinutes={handleChangeChapterTargetMinutes}
              onChangeRewriteModel={(rewriteModel: RewriteModel) => setSession((prev) => ({ ...prev, rewriteModel }))}
              onChangeEnableSearch={(enableSearch) => setSession((prev) => ({ ...prev, enableSearch }))}
              onChangeCustomNote={(customPromptNote) => setSession((prev) => ({ ...prev, customPromptNote }))}
              onChangePodcastTitle={(podcastTitle) => setSession((prev) => ({ ...prev, podcastTitle }))}
              onChangeOutline={(outline) => setSession((prev) => ({ ...prev, outline }))}
              onChangeSegments={handleSetSegments}
              onApplyChapters={handleApplyChapters}
              onSelectChapter={handleSelectChapter}
              onProceedToSynthesize={() => setWorkflowStep(3)}
              onBackToExtract={() => setWorkflowStep(1)}
              onOpenKeysView={() => setActiveView('keys')}
            />
          )}

          {activeView === 'workflow' && workflowStep === 3 && (
            <SynthesizeStage
              podcastTitle={session.podcastTitle}
              videoMeta={session.videoMeta}
              outline={session.outline}
              segments={session.segments}
              speakerVoices={session.speakerVoices}
              engineSettings={engineSettings}
              voiceProfiles={voiceProfiles}
              mimoPresets={mimoPresets}
              geminiPresets={geminiPresets}
              localCapabilities={localCapabilities}
              latestEpisode={latestEpisode}
              synthesizeDisabledReason={readiness.synthesizeDisabledReason}
              synthesizeFixView={readiness.synthesizeFixView}
              onUpdateSettings={handleUpdateSettings}
              onUpdateSpeakerVoice={(speaker: string, patch: Partial<SpeakerVoiceConfig>) =>
                setSession((prev) => ({
                  ...prev,
                  speakerVoices: prev.speakerVoices.map((v) => (v.speaker === speaker ? { ...v, ...patch } : v)),
                }))
              }
              onEpisodeCreated={handleEpisodeCreated}
              onBackToRewrite={() => setWorkflowStep(2)}
              onOpenVoiceLibrary={() => setActiveView('voices')}
              onOpenEngineSettings={() => setActiveView('engines')}
              onOpenKeysView={() => setActiveView('keys')}
              onRefreshVoices={refreshVoices}
            />
          )}

          {activeView === 'queue' && (
            <BatchQueueView
              tasks={queueState.tasks as BatchTask[]}
              episodes={episodes}
              queueEnabled={queueState.running && !queueState.paused}
              engineSettings={engineSettings}
              onAddBatchTasks={handleAddBatchTasks}
              onToggleQueueEnabled={handleToggleQueueEnabled}
              onCancelRunningTask={() => void fetch('/api/queue/cancel-running', { method: 'POST' }).then(applyQueueResponse)}
              onChangePriority={(taskId, priority) => void fetch(`/api/queue/tasks/${encodeURIComponent(taskId)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ priority }) }).then(applyQueueResponse)}
              onPromoteToTop={(taskId) => void fetch(`/api/queue/tasks/${encodeURIComponent(taskId)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ priority: 'high', promoteToTop: true }) }).then(applyQueueResponse)}
              onReorderTask={(taskId, direction) => void fetch(`/api/queue/tasks/${encodeURIComponent(taskId)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ direction }) }).then(applyQueueResponse)}
              onRestartTask={(taskId) => void fetch(`/api/queue/tasks/${encodeURIComponent(taskId)}/retry`, { method: 'POST' }).then(applyQueueResponse)}
              onRestartAllFailed={() => void fetch('/api/queue/tasks/all-failed/retry', { method: 'POST' }).then(applyQueueResponse)}
              onAttachAudioAndRetry={handleAttachAudioAndRetry}
              onDeleteTask={(taskId) => void fetch(`/api/queue/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' }).then(applyQueueResponse)}
              onClearCompletedHistory={() => void fetch('/api/queue/clear-completed', { method: 'POST' }).then(applyQueueResponse)}
            />
          )}

          {activeView === 'library' && (
            <LibraryView episodes={episodes} onDeleteEpisode={handleDeleteEpisode} onGoCreateNew={handleResetSession} />
          )}

          {activeView === 'voices' && (
            <VoiceLibraryView
              voices={voiceProfiles}
              ttsEngine={engineSettings.ttsEngine}
              localCapabilities={localCapabilities}
              onRefreshVoices={refreshVoices}
              onGoEngineSettings={() => setActiveView('engines')}
            />
          )}

          {activeView === 'keys' && (
            <KeysUsageView
              config={serverConfig}
              onConfigUpdated={(next) => setServerConfig(next)}
            />
          )}

          {activeView === 'engines' && (
            <EngineSettingsView
              settings={engineSettings}
              onUpdateSettings={handleUpdateSettings}
              onOpenVoiceLibrary={() => setActiveView('voices')}
              onOpenKeysView={() => setActiveView('keys')}
            />
          )}
        </main>
      </div>
    </div>
  );
}
