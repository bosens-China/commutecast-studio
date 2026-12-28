import { useEffect, useRef } from 'react';
import {
  Outlet,
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
  useNavigate,
} from '@tanstack/react-router';
import { cn } from 'cn';
import type { SettingsTab, WorkflowStep } from './types';
import { WorkspaceProvider, useWorkspace } from './contexts/WorkspaceContext';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { MobileBottomNav } from './components/layout/MobileBottomNav';
import { OnboardingBanner } from './components/OnboardingBanner';
import { StudioView } from './components/StudioView';
import { WeeklyRadarSection } from './components/studio/WeeklyRadarSection';
import { LibraryView } from './components/LibraryView';
import { VoiceLibraryView } from './components/VoiceLibraryView';
import { SettingsView } from './components/SettingsView';
import { MiniPlayerBar } from './components/player/MiniPlayerBar';
import { ImmersivePlayerOverlay } from './components/player/ImmersivePlayerOverlay';
import { ListenRouteView } from './components/player/ListenRouteView';
import { EditBranchDrawer } from './components/library/EditBranchDrawer';

interface StudioSearch {
  fineTune?: boolean;
  step?: WorkflowStep;
}

interface SettingsSearch {
  tab?: SettingsTab;
}

function parseStudioSearch(search: Record<string, unknown>): StudioSearch {
  const out: StudioSearch = {};
  if (search.fineTune === true || search.fineTune === 'true' || search.fineTune === 1 || search.fineTune === '1') {
    out.fineTune = true;
  }
  const rawStep = typeof search.step === 'number' ? search.step : Number(search.step);
  if (rawStep === 1 || rawStep === 2 || rawStep === 3) out.step = rawStep;
  return out;
}

function parseSettingsSearch(search: Record<string, unknown>): SettingsSearch {
  if (search.tab === 'general' || search.tab === 'keys' || search.tab === 'engines') {
    return { tab: search.tab };
  }
  return {};
}

function AppShell() {
  const {
    ws,
    player,
    activeView,
    settingsTab,
    showOnboarding,
    dismissOnboarding,
    openQuickSetup,
    handleCompleteSetup,
    editingBranchEpisode,
    setEditingBranchEpisode,
    notifyBranchQueued,
    handleBringBackToStudio,
    handleResetSession,
    goStudio,
    goSettings,
  } = useWorkspace();

  const queuePendingCount = ws.queueCounts.running + ws.queueCounts.queued;
  const queueRunning = ws.queueCounts.running > 0;
  const readinessMissingCount = ws.initialReadinessLoading ? 0 : ws.readiness.missingCount;
  const showMiniBar = Boolean(player.playingEpisode && !player.immersiveOpen);

  return (
    <div className="min-h-screen flex bg-background text-foreground">
      <Sidebar
        activeView={activeView}
        episodeCount={ws.episodes.length}
        episodeGroupCount={ws.episodeGroupCount}
        voiceCount={ws.voiceProfiles.length}
        queuePendingCount={queuePendingCount}
        queueRunning={queueRunning}
        readinessLoading={ws.initialReadinessLoading}
        readinessMissingCount={readinessMissingCount}
        engineSettings={ws.engineSettings}
        onOpenQuickSetup={openQuickSetup}
      />

      <div
        className={cn(
          'flex-1 min-w-0 flex flex-col',
          showMiniBar ? 'pb-36 lg:pb-24' : 'pb-20 lg:pb-0'
        )}
      >
        <TopBar
          activeView={activeView}
          settingsTab={settingsTab}
          activeTask={ws.activeTask}
          queuePendingCount={queuePendingCount}
          readinessLoading={ws.initialReadinessLoading}
          readinessMissingCount={readinessMissingCount}
          onJumpToStudio={() => goStudio()}
          onResetSession={handleResetSession}
          onOpenQuickSetup={openQuickSetup}
        />

        <main className="flex-1 w-full px-5 sm:px-6 lg:px-8 py-5 sm:py-6 space-y-6">
          {ws.failoverBanner && (
            <div className="rounded-lg border border-blue-600/30 bg-blue-500/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-blue-900 dark:text-blue-200">
              <span>
                检测到免费额度用完或拥堵（{ws.failoverBanner.model}），已自动切换至 Gemini 付费兜底通道继续执行。
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    goSettings('keys');
                    ws.setFailoverBanner(null);
                  }}
                  className="underline underline-offset-2 font-medium"
                >
                  查看用量账本
                </button>
                <button
                  type="button"
                  onClick={() => ws.setFailoverBanner(null)}
                  className="opacity-70 hover:opacity-100"
                >
                  关闭
                </button>
              </div>
            </div>
          )}

          {showOnboarding && (activeView === 'radar' || activeView === 'studio') && (
            <OnboardingBanner
              activeProfile={ws.readiness.profile}
              readiness={ws.readiness}
              checking={ws.initialReadinessLoading}
              onSelectProfile={ws.handleSelectProfile}
              onCompleteSetup={handleCompleteSetup}
              onDismissForSession={dismissOnboarding}
              onOpenEngineSettings={() => {
                dismissOnboarding();
                goSettings('engines');
              }}
              onOpenKeysView={() => {
                dismissOnboarding();
                goSettings('keys');
              }}
            />
          )}

          <Outlet />
        </main>
      </div>

      <MobileBottomNav
        activeView={activeView}
        episodeCount={ws.episodes.length}
        queuePendingCount={queuePendingCount}
        queueRunning={queueRunning}
        readinessLoading={ws.initialReadinessLoading}
        readinessMissingCount={readinessMissingCount}
      />

      <MiniPlayerBar player={player} />
      <ImmersivePlayerOverlay player={player} onEditBranch={setEditingBranchEpisode} />
      <EditBranchDrawer
        episode={editingBranchEpisode}
        open={Boolean(editingBranchEpisode)}
        onOpenChange={(open) => {
          if (!open) setEditingBranchEpisode(null);
        }}
        voiceProfiles={ws.voiceProfiles}
        mimoPresets={ws.mimoPresets}
        geminiPresets={ws.geminiPresets}
        localCapabilities={ws.localCapabilities}
        defaultTtsEngine={ws.engineSettings.ttsEngine}
        onBranchQueued={notifyBranchQueued}
        onBringBackToStudio={handleBringBackToStudio}
      />
    </div>
  );
}

function RootComponent() {
  return (
    <WorkspaceProvider>
      <AppShell />
    </WorkspaceProvider>
  );
}

function StudioRoutePage() {
  const { ws, player, queueActions, goLibrary, goVoices, goSettings } = useWorkspace();
  const { setFineTuneOpen, setWorkflowStep } = ws;
  const navigate = useNavigate();
  const search = studioRoute.useSearch();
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
      episodes={ws.episodes}
      latestEpisode={ws.latestEpisode}
      queueTasks={ws.queueState.tasks}
      queueEnabled={ws.queueState.running && !ws.queueState.paused}
      onToggleFineTune={handleToggleFineTune}
      onSelectStep={handleSelectStep}
      onUpdateSession={(patch) => ws.setSession((prev) => ({ ...prev, ...patch }))}
      onChangeChapterTargetMinutes={ws.handleChangeChapterTargetMinutes}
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
      onOpenVoiceLibrary={goVoices}
      onOpenSettings={(tab) => goSettings(tab)}
      onRefreshVoices={ws.refreshVoices}
    />
  );
}

function RadarRoutePage() {
  const { ws, goSettings, goStudio } = useWorkspace();
  return (
    <WeeklyRadarSection
      onEnqueueYouTubeUrls={ws.handleEnqueueYouTubeUrls}
      onOpenSettings={(tab) => goSettings(tab)}
      onGoStudio={() => goStudio()}
    />
  );
}

function LibraryRoutePage() {
  const {
    ws,
    player,
    branchNotice,
    setBranchNotice,
    setEditingBranchEpisode,
    handleRenameEpisode,
    handleDeleteEpisode,
    handleResetSession,
  } = useWorkspace();

  return (
    <LibraryView
      episodes={ws.episodes}
      playingEpisodeId={player.playingEpisode?.id ?? null}
      isPlaying={player.isPlaying}
      branchNotice={branchNotice}
      onDismissBranchNotice={() => setBranchNotice(null)}
      onPlayEpisode={(ep) => player.playEpisode(ep)}
      onTogglePlay={player.togglePlay}
      onOpenImmersive={(ep) => player.playEpisode(ep, { openImmersive: true })}
      onEditBranch={setEditingBranchEpisode}
      onRenameEpisode={handleRenameEpisode}
      onDeleteEpisode={handleDeleteEpisode}
      onGoCreateNew={handleResetSession}
    />
  );
}

function VoicesRoutePage() {
  const { ws, goSettings } = useWorkspace();
  return <VoiceLibraryView voices={ws.voiceProfiles} ttsEngine={ws.engineSettings.ttsEngine} localCapabilities={ws.localCapabilities} onRefreshVoices={ws.refreshVoices} onGoEngineSettings={() => goSettings('engines')} />;
}

function SettingsRoutePage() {
  const { ws, theme, setTheme, goVoices, goSettings } = useWorkspace();
  const search = settingsRoute.useSearch();
  return <SettingsView activeTab={search.tab ?? 'general'} onChangeTab={(tab) => goSettings(tab, { replace: true })} theme={theme} onChangeTheme={setTheme} config={ws.serverConfig} engineSettings={ws.engineSettings} onConfigUpdated={ws.setServerConfig} onUpdateSettings={ws.handleUpdateSettings} onOpenVoiceLibrary={goVoices} />;
}

function ListenRoutePage() {
  const { ws, player, goLibrary } = useWorkspace();
  const { episodeId } = listenRoute.useParams();
  return <ListenRouteView episodeId={episodeId} episodes={ws.episodes} episodesLoaded={ws.episodesLoaded} player={player} onBackToLibrary={goLibrary} />;
}

const rootRoute = createRootRoute({ component: RootComponent });
const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', beforeLoad: () => { throw redirect({ to: '/radar' }); } });
const studioRoute = createRoute({ getParentRoute: () => rootRoute, path: '/studio', validateSearch: parseStudioSearch, component: StudioRoutePage });
const radarRoute = createRoute({ getParentRoute: () => rootRoute, path: '/radar', component: RadarRoutePage });
const libraryRoute = createRoute({ getParentRoute: () => rootRoute, path: '/library', component: LibraryRoutePage });
const listenRoute = createRoute({ getParentRoute: () => rootRoute, path: '/listen/$episodeId', component: ListenRoutePage });
const voicesRoute = createRoute({ getParentRoute: () => rootRoute, path: '/voices', component: VoicesRoutePage });
const settingsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/settings', validateSearch: parseSettingsSearch, component: SettingsRoutePage });
const catchAllRoute = createRoute({ getParentRoute: () => rootRoute, path: '$', beforeLoad: () => { throw redirect({ to: '/studio' }); } });

export const router = createRouter({
  routeTree: rootRoute.addChildren([indexRoute, studioRoute, radarRoute, libraryRoute, listenRoute, voicesRoute, settingsRoute, catchAllRoute]),
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
