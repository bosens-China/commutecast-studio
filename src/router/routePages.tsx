import { useCallback, useEffect, useRef } from 'react';
import { useNavigate } from '@tanstack/react-router';
import type { LibraryTab, SettingsTab, SourceProjectSummary, WorkflowStep } from '../types';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { StudioView } from '../components/StudioView';
import { TasksView } from '../components/tasks/TasksView';
import { ProjectDetailView } from '../components/projects/ProjectDetailView';
import { WeeklyRadarSection } from '../components/studio/WeeklyRadarSection';
import { LibraryView } from '../components/LibraryView';
import { SettingsView } from '../components/SettingsView';
import { ListenRouteView } from '../components/player/ListenRouteView';

export interface StudioSearch {
  fineTune?: boolean;
  step?: WorkflowStep;
}

export interface LibrarySearch {
  tab?: LibraryTab;
}

export interface SettingsSearch {
  tab?: SettingsTab;
}

export function StudioRoutePage({ search }: { search: StudioSearch }) {
  const { ws, goTasks, goProject, goVoices, goSettings } = useWorkspace();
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
      geminiPresets={ws.geminiPresets}
      localCapabilities={ws.localCapabilities}
      hasGeminiPaidKey={Boolean(ws.serverConfig?.hasGeminiPaidKey)}
      listenerProfile={ws.serverConfig?.listenerProfile}
      latestEpisode={ws.latestEpisode}
      projects={ws.projects}
      queueTasks={ws.queueState.tasks}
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
      onOpenTasks={goTasks}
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

export function TasksRoutePage() {
  const { ws, player, queueActions, goStudio, goProject } = useWorkspace();
  return (
    <TasksView
      tasks={ws.queueState.tasks}
      episodes={ws.episodes}
      queueEnabled={ws.queueState.running && !ws.queueState.paused}
      onToggleQueueEnabled={queueActions.toggleEnabled}
      onCancelRunningTask={queueActions.cancelRunning}
      onRestartTask={queueActions.restartTask}
      onRestartAllFailed={queueActions.restartAllFailed}
      onAttachAudioAndRetry={queueActions.attachAudioAndRetry}
      onDeleteTask={queueActions.deleteTask}
      onClearCompletedHistory={queueActions.clearCompleted}
      onPlayEpisode={(ep) => player.playEpisode(ep)}
      onOpenImmersive={(ep) => player.playEpisode(ep, { openImmersive: true })}
      onOpenProject={goProject}
      onGoStudio={() => goStudio()}
      onLoadSample={() => {
        ws.handleLoadSample();
        goStudio({ fineTune: true, step: 1 });
      }}
    />
  );
}

export function ProjectDetailRoutePage({ projectId }: { projectId: string }) {
  const { ws, player, goLibrary, goSettings, goVoices } = useWorkspace();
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
      onBackToStudio={() => goLibrary('projects')}
      onOpenSettings={(tab) => goSettings(tab)}
      onOpenVoiceLibrary={goVoices}
      onRefreshVoices={ws.refreshVoices}
      onProjectSynced={handleProjectSynced}
      onProjectDeleted={handleProjectDeleted}
    />
  );
}

export function RadarRoutePage() {
  const { ws, goSettings, goTasks } = useWorkspace();
  return (
    <WeeklyRadarSection
      onEnqueueYouTubeUrls={ws.handleEnqueueYouTubeUrls}
      onOpenSettings={(tab) => goSettings(tab)}
      onGoTasks={goTasks}
    />
  );
}

export function LibraryRoutePage({ search }: { search: LibrarySearch }) {
  const {
    ws,
    player,
    branchNotice,
    setBranchNotice,
    setEditingBranchEpisode,
    handleRenameEpisode,
    handleDeleteEpisode,
    handleResetSession,
    goLibrary,
    goProject,
  } = useWorkspace();

  return (
    <LibraryView
      activeTab={search.tab ?? 'episodes'}
      onChangeTab={(tab) => goLibrary(tab, { replace: true })}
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

export function SettingsRoutePage({ search }: { search: SettingsSearch }) {
  const { ws, theme, setTheme, goVoices, goSettings } = useWorkspace();
  const defaultHostVoiceId =
    ws.serverConfig?.defaultHostVoiceId ?? ws.engineSettings.defaultHostVoiceId ?? '';
  return (
    <SettingsView
      activeTab={search.tab ?? 'general'}
      onChangeTab={(tab) => goSettings(tab, { replace: true })}
      theme={theme}
      onChangeTheme={setTheme}
      config={ws.serverConfig}
      engineSettings={ws.engineSettings}
      voices={ws.voiceProfiles}
      defaultHostVoiceId={defaultHostVoiceId}
      geminiPresets={ws.geminiPresets}
      localCapabilities={ws.localCapabilities}
      onConfigUpdated={(cfg) => {
        ws.setServerConfig(cfg);
        ws.handleUpdateSettings({ defaultHostVoiceId: cfg.defaultHostVoiceId ?? '' });
      }}
      onUpdateSettings={ws.handleUpdateSettings}
      onRefreshVoices={ws.refreshVoices}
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
      onBackToLibrary={() => goLibrary()}
    />
  );
}
