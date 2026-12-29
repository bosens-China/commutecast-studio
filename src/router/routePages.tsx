import { useCallback, useEffect, useRef } from 'react';
import { useNavigate } from '@tanstack/react-router';
import type { SettingsTab, SourceProjectSummary, WorkflowStep } from '../types';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { StudioView } from '../components/StudioView';
import { ProjectDetailView } from '../components/projects/ProjectDetailView';
import { WeeklyRadarSection } from '../components/studio/WeeklyRadarSection';
import { LibraryView } from '../components/LibraryView';
import { VoiceLibraryView } from '../components/VoiceLibraryView';
import { SettingsView } from '../components/SettingsView';
import { ListenRouteView } from '../components/player/ListenRouteView';

export interface StudioSearch {
  fineTune?: boolean;
  step?: WorkflowStep;
}

export interface SettingsSearch {
  tab?: SettingsTab;
}

export function StudioRoutePage({ search }: { search: StudioSearch }) {
  const { ws, player, queueActions, goLibrary, goProject, goVoices, goSettings } = useWorkspace();
  const { setFineTuneOpen, setWorkflowStep } = ws;
  const navigate = useNavigate();
  const latestStepRef = useRef<WorkflowStep>(search.step ?? ws.workflowStep);

  useEffect(() => {
    setFineTuneOpen(Boolean(search.fineTune));
  }, [search.fineTune, setFineTuneOpen]);

  useEffect(() => {
    latestStepRef.current = ws.workflowStep;
  }, [ws.workflowStep]);

  useEffect(() => {
    if (search.step !== undefined) {
      latestStepRef.current = search.step;
      setWorkflowStep(search.step);
    }
  }, [search.step, setWorkflowStep]);

  const handleToggleFineTune = (open: boolean) => {
    setFineTuneOpen(open);
    void navigate({
      to: '/studio',
      search: open ? { fineTune: true, step: latestStepRef.current } : {},
      replace: true,
    });
  };

  const handleSelectStep = (step: WorkflowStep) => {
    latestStepRef.current = step;
    setWorkflowStep(step);
    void navigate({
      to: '/studio',
      search: (prev) => (prev.fineTune || ws.fineTuneOpen ? { fineTune: true, step } : prev),
      replace: true,
    });
  };

  return (
    <StudioView
      session={ws.session}
      workflowStep={ws.workflowStep}
      fineTuneOpen={ws.fineTuneOpen}
      engineSettings={ws.engineSettings}
      readiness={ws.readiness}
      voiceProfiles={ws.voiceProfiles}
      voiceNames={ws.configuredVoiceNames}
      mimoPresets={ws.mimoPresets}
      geminiPresets={ws.geminiPresets}
      localCapabilities={ws.localCapabilities}
      hasGeminiPaidKey={Boolean(ws.serverConfig?.hasGeminiPaidKey)}
      listenerProfile={ws.serverConfig?.listenerProfile}
      episodes={ws.episodes}
      latestEpisode={ws.latestEpisode}
      projects={ws.projects}
      queueTasks={ws.queueState.tasks}
      queueEnabled={ws.queueState.running && !ws.queueState.paused}
      onToggleFineTune={handleToggleFineTune}
      onSelectStep={handleSelectStep}
      onUpdateSession={(patch) => ws.setSession((prev) => ({ ...prev, ...patch }))}
      onSetSegments={ws.handleSetSegments}
      onApplyChapters={ws.handleApplyChapters}
      onSelectChapter={ws.handleSelectChapter}
      onUpdateSettings={ws.handleUpdateSettings}
      onUpdateSpeakerVoice={(speaker, patch) =>
        ws.setSession((prev) => ({
          ...prev,
          speakerVoices: prev.speakerVoices.map((v) =>
            v.speaker === speaker ? { ...v, ...patch } : v
          ),
        }))
      }
      onEpisodeCreated={(ep) => {
        ws.setEpisodes((prev) => [ep, ...prev.filter((e) => e.id !== ep.id)]);
        ws.setSession((prev) => ({ ...prev, latestEpisodeId: ep.id }));
      }}
      onDirectTextToSynthesize={(rawText, title) => {
        latestStepRef.current = 3;
        ws.handleDirectTextToSynthesize(rawText, title);
        void navigate({ to: '/studio', search: { fineTune: true, step: 3 }, replace: true });
      }}
      onLoadSample={ws.handleLoadSample}
      onEnqueueYouTubeUrls={ws.handleEnqueueYouTubeUrls}
      onEnqueueAudioTask={ws.handleEnqueueAudioTask}
      onEnqueueTextTask={ws.handleEnqueueTextTask}
      onToggleQueueEnabled={queueActions.toggleEnabled}
      onCancelRunningTask={queueActions.cancelRunning}
      onRestartTask={queueActions.restartTask}
      onRestartAllFailed={queueActions.restartAllFailed}
      onAttachAudioAndRetry={queueActions.attachAudioAndRetry}
      onDeleteTask={queueActions.deleteTask}
      onClearCompletedHistory={queueActions.clearCompleted}
      onPlayEpisode={(ep) => player.playEpisode(ep)}
      onOpenImmersive={(ep) => player.playEpisode(ep, { openImmersive: true })}
      onOpenLibrary={goLibrary}
      onOpenProject={goProject}
      onProjectCreated={(project) =>
        ws.setProjects((prev) => [project, ...prev.filter((p) => p.id !== project.id)])
      }
      onOpenVoiceLibrary={goVoices}
      onOpenSettings={(tab) => goSettings(tab)}
      onRefreshVoices={ws.refreshVoices}
    />
  );
}

export function ProjectDetailRoutePage({ projectId }: { projectId: string }) {
  const { ws, player, goStudio, goSettings, goVoices } = useWorkspace();
  const { setProjects } = ws;
  const handleProjectSynced = useCallback(
    (project: SourceProjectSummary) => {
      setProjects((prev) => [project, ...prev.filter((p) => p.id !== project.id)]);
    },
    [setProjects]
  );
  const handleProjectDeleted = useCallback(
    (id: string) => {
      setProjects((prev) => prev.filter((p) => p.id !== id));
    },
    [setProjects]
  );

  return (
    <ProjectDetailView
      key={projectId}
      projectId={projectId}
      episodes={ws.episodes}
      hasMiniPlayer={Boolean(player.playingEpisode && !player.immersiveOpen)}
      defaultMode={ws.session.podcastMode}
      defaultTargetMinutes={ws.session.chapterTargetMinutes}
      defaultModel={ws.session.rewriteModel}
      defaultCustomNote={ws.session.customPromptNote}
      defaultTtsEngine={ws.engineSettings.ttsEngine}
      defaultEnableSearch={ws.session.enableSearch}
      rewriteDisabledReason={ws.readiness.rewriteDisabledReason}
      synthesizeDisabledReason={ws.readiness.synthesizeDisabledReason}
      onPlayEpisode={(ep) => player.playEpisode(ep)}
      onOpenImmersive={(ep) => player.playEpisode(ep, { openImmersive: true })}
      onBackToStudio={() => goStudio()}
      onOpenSettings={(tab) => goSettings(tab)}
      onOpenVoiceLibrary={goVoices}
      onRefreshVoices={ws.refreshVoices}
      onProjectSynced={handleProjectSynced}
      onProjectDeleted={handleProjectDeleted}
    />
  );
}

export function RadarRoutePage() {
  const { ws, goSettings, goStudio } = useWorkspace();
  return (
    <WeeklyRadarSection
      onEnqueueYouTubeUrls={ws.handleEnqueueYouTubeUrls}
      onOpenSettings={(tab) => goSettings(tab)}
      onGoStudio={() => goStudio()}
    />
  );
}

export function LibraryRoutePage() {
  const {
    ws,
    player,
    branchNotice,
    setBranchNotice,
    setEditingBranchEpisode,
    handleRenameEpisode,
    handleDeleteEpisode,
    handleResetSession,
    goProject,
  } = useWorkspace();

  return (
    <LibraryView
      episodes={ws.episodes}
      projects={ws.projects}
      playingEpisodeId={player.playingEpisode?.id ?? null}
      isPlaying={player.isPlaying}
      branchNotice={branchNotice}
      onDismissBranchNotice={() => setBranchNotice(null)}
      onPlayEpisode={(ep, opts) => player.playEpisode(ep, opts)}
      onTogglePlay={player.togglePlay}
      onOpenImmersive={(ep, opts) => player.playEpisode(ep, { ...opts, openImmersive: true })}
      onAddToQueue={player.addToQueue}
      onOpenProject={goProject}
      onEditBranch={setEditingBranchEpisode}
      onRenameEpisode={handleRenameEpisode}
      onDeleteEpisode={handleDeleteEpisode}
      onGoCreateNew={handleResetSession}
    />
  );
}

export function VoicesRoutePage() {
  const { ws, goSettings } = useWorkspace();
  return (
    <VoiceLibraryView
      voices={ws.voiceProfiles}
      ttsEngine={ws.engineSettings.ttsEngine}
      mimoPresets={ws.mimoPresets}
      geminiPresets={ws.geminiPresets}
      localCapabilities={ws.localCapabilities}
      onRefreshVoices={ws.refreshVoices}
      onGoEngineSettings={() => goSettings('engines')}
    />
  );
}

export function SettingsRoutePage({ search }: { search: SettingsSearch }) {
  const { ws, theme, setTheme, goVoices, goSettings } = useWorkspace();
  return (
    <SettingsView
      activeTab={search.tab ?? 'general'}
      onChangeTab={(tab) => goSettings(tab, { replace: true })}
      theme={theme}
      onChangeTheme={setTheme}
      config={ws.serverConfig}
      engineSettings={ws.engineSettings}
      onConfigUpdated={ws.setServerConfig}
      onUpdateSettings={ws.handleUpdateSettings}
      onOpenVoiceLibrary={goVoices}
    />
  );
}

export function ListenRoutePage({ episodeId }: { episodeId: string }) {
  const { ws, player, goLibrary } = useWorkspace();
  return (
    <ListenRouteView
      episodeId={episodeId}
      episodes={ws.episodes}
      episodesLoaded={ws.episodesLoaded}
      player={player}
      onBackToLibrary={goLibrary}
    />
  );
}
