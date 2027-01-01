import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import type {
  AppView,
  DoctorReport,
  EngineSettings,
  ExperimentResult,
  ExtractionMethod,
  LocalTtsCapabilities,
  PodcastEpisode,
  PresetVoiceOption,
  PublicConfig,
  QueueStateResponse,
  SourceProjectSummary,
  UsageFailoverEvent,
  VoiceProfile,
  WorkflowSession,
  WorkflowStep,
} from '../types';
import { fetchProjects } from '../api/projectsApi';
import { extractProjectFromWsPayload } from '../components/projects/projectHelpers';
import { saveEngineSettings, saveSessionDraft, type SessionDraft } from '../utils/storage';
import { sharedWsClient } from '../utils/wsClient';

interface UseWorkspaceSyncParams {
  initialDraft: SessionDraft | null;
  activeView: AppView;
  workflowStep: WorkflowStep;
  session: WorkflowSession;
  setSession: Dispatch<SetStateAction<WorkflowSession>>;
  setEngineSettings: Dispatch<SetStateAction<EngineSettings>>;
  activeResult: ExperimentResult | null;
}

export function useWorkspaceSync({
  initialDraft,
  activeView,
  workflowStep,
  session,
  setSession,
  setEngineSettings,
  activeResult,
}: UseWorkspaceSyncParams) {
  const [serverConfig, setServerConfig] = useState<PublicConfig | null>(null);
  const [doctorReport, setDoctorReport] = useState<DoctorReport | null>(null);
  const [initialReadinessLoading, setInitialReadinessLoading] = useState(true);
  const [failoverBanner, setFailoverBanner] = useState<UsageFailoverEvent | null>(null);
  const [episodes, setEpisodes] = useState<PodcastEpisode[]>([]);
  const [episodesLoaded, setEpisodesLoaded] = useState(false);
  const [projects, setProjects] = useState<SourceProjectSummary[]>([]);
  const [voiceProfiles, setVoiceProfiles] = useState<VoiceProfile[]>([]);
  const [geminiPresets, setGeminiPresets] = useState<PresetVoiceOption[]>([]);
  const [localCapabilities, setLocalCapabilities] = useState<LocalTtsCapabilities | null>(null);
  const [queueState, setQueueState] = useState<QueueStateResponse>({
    running: false,
    paused: false,
    activeTaskId: null,
    tasks: [],
  });

  const refreshProjects = useCallback(async () => {
    try {
      const list = await fetchProjects();
      setProjects(list);
    } catch {
      /* ignore */
    }
  }, []);

  const refreshVoices = useCallback(async () => {
    try {
      const res = await fetch('/api/voices');
      if (!res.ok) return;
      const d = (await res.json()) as {
        voices?: VoiceProfile[];
        geminiPresets?: PresetVoiceOption[];
        localCapabilities?: LocalTtsCapabilities;
      };
      setVoiceProfiles(Array.isArray(d.voices) ? d.voices : []);
      setGeminiPresets(Array.isArray(d.geminiPresets) ? d.geminiPresets : []);
      if (d.localCapabilities) setLocalCapabilities(d.localCapabilities);
    } catch {
      /* ignore */
    }
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const cfgRes = await fetch('/api/config');
      if (cfgRes.ok) {
        const cfg = (await cfgRes.json()) as PublicConfig;
        setServerConfig(cfg);
        setEngineSettings((prev) => {
          const resolvedTtsEngine =
            cfg.ttsEngine === 'local' || cfg.ttsEngine === 'gemini'
              ? cfg.ttsEngine
              : cfg.ttsMode === 'local'
                ? 'local'
                : 'gemini';
          const next: EngineSettings = {
            ...prev,
            asrMode: cfg.asrMode,
            asrLocalBaseUrl: cfg.asrLocalBaseUrl,
            asrLocalModel: cfg.asrLocalModel,
            ttsEngine: resolvedTtsEngine,
            ttsMode: resolvedTtsEngine === 'local' ? 'local' : 'cloud',
            ttsLocalBaseUrl: cfg.ttsLocalBaseUrl,
            ttsLocalModel: cfg.ttsLocalModel,
            defaultHostVoiceId: cfg.defaultHostVoiceId || '',
            defaultHostVoiceByEngine: cfg.defaultHostVoiceByEngine,
            preferredHardware: cfg.preferredHardware,
          };
          saveEngineSettings(next);
          return next;
        });
        if (cfg.defaultChapterTargetMinutes)
          setSession((p) => ({ ...p, chapterTargetMinutes: cfg.defaultChapterTargetMinutes! }));
      }
    } catch {
      /* ignore */
    }
    try {
      const docRes = await fetch('/api/doctor');
      if (docRes.ok) setDoctorReport((await docRes.json()) as DoctorReport);
    } catch {
      /* ignore */
    } finally {
      setInitialReadinessLoading(false);
    }
    try {
      const [epRes, qRes] = await Promise.all([fetch('/api/episodes'), fetch('/api/queue')]);
      if (epRes.ok) {
        const d = (await epRes.json()) as { episodes?: PodcastEpisode[] };
        setEpisodes(Array.isArray(d.episodes) ? d.episodes : []);
      }
      if (qRes.ok) setQueueState((await qRes.json()) as QueueStateResponse);
    } catch {
      /* ignore */
    } finally {
      setEpisodesLoaded(true);
    }
    await Promise.all([refreshVoices(), refreshProjects()]);
  }, [refreshProjects, refreshVoices, setEngineSettings, setSession]);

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
      } else if (msg.type === 'project:updated') {
        const deletedId =
          msg.payload.deleted === true && typeof msg.payload.id === 'string'
            ? msg.payload.id
            : null;
        if (deletedId) {
          setProjects((prev) => prev.filter((p) => p.id !== deletedId));
        } else {
          const updated = extractProjectFromWsPayload(msg.payload);
          if (updated) {
            setProjects((prev) => [updated, ...prev.filter((p) => p.id !== updated.id)]);
          } else {
            void refreshProjects();
          }
        }
      } else if (msg.type === 'doctor:status')
        setDoctorReport(msg.payload as unknown as DoctorReport);
      else if (msg.type === 'usage:failover')
        setFailoverBanner(msg.payload as unknown as UsageFailoverEvent);
    });
    return () => {
      window.clearTimeout(timer);
      unsub();
      sharedWsClient.disconnect();
    };
  }, [refreshAll, refreshProjects]);

  useEffect(() => {
    const jobId = initialDraft?.activeJobId;
    if (!jobId) return;
    let cancelled = false;
    fetch(`/api/jobs/${encodeURIComponent(jobId)}`)
      .then((r) =>
        r.status === 404
          ? (setSession((p) => (p.activeJobId === jobId ? { ...p, activeJobId: null } : p)), null)
          : r.ok
            ? r.json()
            : null
      )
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
            engineLabel:
              job.sourceEngine ||
              (method === 'asr' ? '音频转写（已恢复）' : 'YouTube 字幕（已恢复）'),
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
          setSession((p) => ({
            ...p,
            videoMeta: p.videoMeta ?? job.meta ?? null,
            experimentA: method === 'captions' ? hydrated : p.experimentA,
            experimentB: method === 'asr' ? hydrated : p.experimentB,
            activeSource: p.activeSource ?? method,
          }));
        }
      )
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [initialDraft?.activeJobId, setSession]);

  useEffect(() => {
    saveSessionDraft({
      activeView,
      workflowStep,
      activeJobId:
        activeResult?.jobId ??
        (session.activeSource === 'text' ? null : session.activeJobId) ??
        null,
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

  return {
    serverConfig,
    setServerConfig,
    doctorReport,
    initialReadinessLoading,
    failoverBanner,
    setFailoverBanner,
    episodes,
    setEpisodes,
    episodesLoaded,
    projects,
    setProjects,
    refreshProjects,
    voiceProfiles,
    geminiPresets,
    localCapabilities,
    queueState,
    setQueueState,
    refreshVoices,
    applyQueueRes,
  };
}
