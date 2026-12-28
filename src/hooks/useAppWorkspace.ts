import { useMemo, useState } from 'react';
import type { AppView, EngineSettings, WorkflowSession, WorkflowStep } from '../types';
import { summarizeQueueCounts } from '../utils/batchQueue';
import { computeReadiness } from '../utils/readiness';
import { loadEngineSettings, loadSessionDraft } from '../utils/storage';
import { createSessionFromDraft } from './workspaceSessionHelpers';
import { useWorkspaceSync } from './useWorkspaceSync';
import { useWorkspaceActions } from './useWorkspaceActions';

export function useAppWorkspace() {
  const [initialDraft] = useState(() => loadSessionDraft());
  const [activeView, setActiveView] = useState<AppView>(() => initialDraft?.activeView ?? 'studio');
  const [workflowStep, setWorkflowStep] = useState<WorkflowStep>(
    () => initialDraft?.workflowStep ?? 1
  );
  const [fineTuneOpen, setFineTuneOpen] = useState(false);
  const [engineSettings, setEngineSettings] = useState<EngineSettings>(() => loadEngineSettings());
  const [session, setSession] = useState<WorkflowSession>(() =>
    createSessionFromDraft(initialDraft)
  );

  const activeResult = useMemo(() => {
    if (session.activeSource === 'captions' && session.experimentA) return session.experimentA;
    if (session.activeSource === 'asr' && session.experimentB) return session.experimentB;
    if (session.activeSource === 'text' && session.directText) return session.directText;
    return session.experimentA ?? session.experimentB ?? session.directText;
  }, [session.activeSource, session.experimentA, session.experimentB, session.directText]);

  const sync = useWorkspaceSync({
    initialDraft,
    activeView,
    workflowStep,
    session,
    setSession,
    setEngineSettings,
    activeResult,
  });

  const readiness = useMemo(
    () => computeReadiness(sync.serverConfig, sync.doctorReport, engineSettings),
    [sync.serverConfig, sync.doctorReport, engineSettings]
  );
  const queueCounts = useMemo(
    () => summarizeQueueCounts(sync.queueState.tasks),
    [sync.queueState.tasks]
  );
  const activeTask = useMemo(
    () =>
      sync.queueState.tasks.find((t) => t.id === sync.queueState.activeTaskId) ??
      sync.queueState.tasks.find((t) => t.status === 'running') ??
      null,
    [sync.queueState]
  );
  const episodeGroupCount = useMemo(
    () => new Set(sync.episodes.map((e) => e.groupId || e.id)).size,
    [sync.episodes]
  );
  const latestEpisode = useMemo(
    () =>
      session.latestEpisodeId
        ? (sync.episodes.find((e) => e.id === session.latestEpisodeId) ?? null)
        : null,
    [sync.episodes, session.latestEpisodeId]
  );
  const configuredVoiceNames = useMemo(() => {
    if (sync.voiceProfiles.length > 0) {
      return sync.voiceProfiles.map((v) => `${v.name}（${v.persona}）`);
    }
    if (engineSettings.ttsEngine === 'mimo' && sync.mimoPresets.length > 0) {
      return sync.mimoPresets.slice(0, 4).map((p) => p.label);
    }
    if (engineSettings.ttsEngine === 'local' && sync.localCapabilities?.presetVoices.length) {
      return sync.localCapabilities.presetVoices.map((p) => p.label);
    }
    return session.speakerVoices.length > 0
      ? session.speakerVoices.map((v) => v.speaker)
      : ['默认音色'];
  }, [
    sync.voiceProfiles,
    engineSettings.ttsEngine,
    sync.mimoPresets,
    sync.localCapabilities,
    session.speakerVoices,
  ]);

  const actions = useWorkspaceActions({
    session,
    engineSettings,
    voiceProfiles: sync.voiceProfiles,
    setSession,
    setEngineSettings,
    setServerConfig: sync.setServerConfig,
    setEpisodes: sync.setEpisodes,
    setActiveView,
    setWorkflowStep,
    setFineTuneOpen,
    applyQueueRes: sync.applyQueueRes,
  });

  return {
    activeView,
    setActiveView,
    workflowStep,
    setWorkflowStep,
    fineTuneOpen,
    setFineTuneOpen,
    engineSettings,
    session,
    setSession,
    serverConfig: sync.serverConfig,
    setServerConfig: sync.setServerConfig,
    initialReadinessLoading: sync.initialReadinessLoading,
    failoverBanner: sync.failoverBanner,
    setFailoverBanner: sync.setFailoverBanner,
    episodes: sync.episodes,
    setEpisodes: sync.setEpisodes,
    episodesLoaded: sync.episodesLoaded,
    projects: sync.projects,
    setProjects: sync.setProjects,
    refreshProjects: sync.refreshProjects,
    voiceProfiles: sync.voiceProfiles,
    mimoPresets: sync.mimoPresets,
    geminiPresets: sync.geminiPresets,
    localCapabilities: sync.localCapabilities,
    queueState: sync.queueState,
    setQueueState: sync.setQueueState,
    readiness,
    queueCounts,
    activeTask,
    episodeGroupCount,
    latestEpisode,
    configuredVoiceNames,
    refreshVoices: sync.refreshVoices,
    applyQueueRes: sync.applyQueueRes,
    ...actions,
  };
}
