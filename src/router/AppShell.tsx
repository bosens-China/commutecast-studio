import { Outlet } from '@tanstack/react-router';
import { cn } from 'cn';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { Sidebar } from '../components/Sidebar';
import { TopBar } from '../components/TopBar';
import { MobileBottomNav } from '../components/layout/MobileBottomNav';
import { OnboardingBanner } from '../components/OnboardingBanner';
import { MiniPlayerBar } from '../components/player/MiniPlayerBar';
import { ImmersivePlayerOverlay } from '../components/player/ImmersivePlayerOverlay';
import { PlayQueueSheet } from '../components/player/PlayQueueSheet';
import { EditBranchDrawer } from '../components/library/EditBranchDrawer';

export function AppShell() {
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
    goVoices,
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
                检测到免费额度用完或拥堵（{ws.failoverBanner.model}），已自动切换至 Gemini
                付费兜底通道继续执行。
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

          <Outlet />
        </main>
      </div>

      <OnboardingBanner
        open={showOnboarding}
        activeProfile={ws.readiness.profile}
        readiness={ws.readiness}
        checking={ws.initialReadinessLoading}
        mimoPresets={ws.mimoPresets}
        localCapabilities={ws.localCapabilities}
        onSelectProfile={ws.handleSelectProfile}
        onCompleteSetup={handleCompleteSetup}
        onDismissForSession={dismissOnboarding}
        onOpenEngineSettings={() => goSettings('engines')}
        onOpenKeysView={() => goSettings('keys')}
        onOpenVoiceLibrary={goVoices}
      />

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
      <PlayQueueSheet player={player} />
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
        onOpenVoiceLibrary={goVoices}
        onRefreshVoices={ws.refreshVoices}
      />
    </div>
  );
}
