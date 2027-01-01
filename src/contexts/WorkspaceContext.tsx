import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import type {
  AppView,
  LibraryTab,
  PodcastEpisode,
  PublicConfig,
  QueueStateResponse,
  SettingsTab,
  ThemePreference,
  WorkflowStep,
} from '../types';
import { loadThemePreference, saveThemePreference } from '../utils/storage';
import { useAppWorkspace } from '../hooks/useAppWorkspace';
import { useAudioPlayer } from '../hooks/useAudioPlayer';
import type { AudioPlayerController } from '../hooks/useAudioPlayer';
import { useRouteSyncedPlayer } from '../hooks/useRouteSyncedPlayer';

export interface WorkspaceContextValue {
  ws: ReturnType<typeof useAppWorkspace>;
  player: AudioPlayerController;
  activeView: AppView;
  settingsTab: SettingsTab;
  theme: ThemePreference;
  setTheme: (theme: ThemePreference) => void;
  showOnboarding: boolean;
  dismissOnboarding: () => void;
  openQuickSetup: () => void;
  handleCompleteSetup: () => Promise<void>;
  editingBranchEpisode: PodcastEpisode | null;
  setEditingBranchEpisode: (ep: PodcastEpisode | null) => void;
  branchNotice: string | null;
  setBranchNotice: (notice: string | null) => void;
  notifyBranchQueued: (nextState: QueueStateResponse | null | undefined, msg: string) => void;
  handleRenameEpisode: (
    id: string,
    patch: { title: string; branchLabel?: string }
  ) => Promise<void>;
  handleDeleteEpisode: (id: string) => Promise<void>;
  handleBringBackToStudio: (ep: PodcastEpisode) => void;
  handleResetSession: () => void;
  queueActions: {
    toggleEnabled: () => void;
    cancelRunning: () => void;
    restartTask: (id: string) => void;
    restartAllFailed: () => void;
    attachAudioAndRetry: (id: string, file: File) => void;
    deleteTask: (id: string) => void;
    clearCompleted: () => void;
  };
  goStudio: (opts?: { fineTune?: boolean; step?: WorkflowStep; replace?: boolean }) => void;
  goTasks: () => void;
  goProject: (projectId: string) => void;
  goLibrary: (tab?: LibraryTab, opts?: { replace?: boolean }) => void;
  goVoices: () => void;
  goSettings: (tab?: SettingsTab, opts?: { replace?: boolean }) => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function resolveViewFromPathname(pathname: string): AppView {
  if (pathname.startsWith('/radar')) return 'radar';
  if (pathname.startsWith('/tasks')) return 'tasks';
  if (
    pathname.startsWith('/library') ||
    pathname.startsWith('/listen/') ||
    pathname.startsWith('/projects/')
  ) {
    return 'library';
  }
  if (pathname.startsWith('/settings') || pathname.startsWith('/voices')) return 'settings';
  return 'studio';
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const ws = useAppWorkspace();
  const rawPlayer = useAudioPlayer(ws.episodes);
  const {
    setActiveView,
    setFineTuneOpen,
    setWorkflowStep,
    setServerConfig,
    setEpisodes,
    setSession,
    setQueueState,
    applyQueueRes,
    handleBringBackToStudio: wsBringBackToStudio,
    handleResetSession: wsResetSession,
  } = ws;
  const navigate = useNavigate();

  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const rawSearch = useRouterState({
    select: (s) => s.location.search as Record<string, unknown>,
  });

  const activeView = useMemo(() => resolveViewFromPathname(pathname), [pathname]);
  const settingsTab: SettingsTab =
    rawSearch?.tab === 'keys' || rawSearch?.tab === 'voices' || rawSearch?.tab === 'general'
      ? rawSearch.tab
      : 'engines';
  const player = useRouteSyncedPlayer(rawPlayer, pathname, rawSearch, settingsTab);
  const playingEpisodeId = player.playingEpisode?.id;

  const [theme, setTheme] = useState<ThemePreference>(() => loadThemePreference());
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const [onboardingForcedOpen, setOnboardingForcedOpen] = useState(false);
  const [editingBranchEpisode, setEditingBranchEpisode] = useState<PodcastEpisode | null>(null);
  const [branchNotice, setBranchNotice] = useState<string | null>(null);
  const branchNoticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setActiveView(activeView);
  }, [activeView, setActiveView]);

  useEffect(() => {
    saveThemePreference(theme);
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      const isDark = theme === 'dark' || (theme === 'system' && media.matches);
      document.documentElement.classList.toggle('dark', isDark);
    };
    applyTheme();
    if (theme !== 'system') return;
    media.addEventListener('change', applyTheme);
    return () => media.removeEventListener('change', applyTheme);
  }, [theme]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [pathname, ws.workflowStep]);

  useEffect(() => {
    return () => {
      if (branchNoticeTimerRef.current !== null) {
        window.clearTimeout(branchNoticeTimerRef.current);
      }
    };
  }, []);

  const goStudio = useCallback(
    (opts?: { fineTune?: boolean; step?: WorkflowStep; replace?: boolean }) => {
      if (opts?.fineTune !== undefined) setFineTuneOpen(opts.fineTune);
      if (opts?.step !== undefined) setWorkflowStep(opts.step);
      const search: { fineTune?: boolean; step?: WorkflowStep } = {};
      if (opts?.fineTune) {
        search.fineTune = true;
        if (opts.step) search.step = opts.step;
      }
      void navigate({ to: '/studio', search, replace: opts?.replace });
    },
    [navigate, setFineTuneOpen, setWorkflowStep]
  );

  const goTasks = useCallback(() => {
    void navigate({ to: '/tasks' });
  }, [navigate]);

  const goProject = useCallback(
    (projectId: string) => {
      void navigate({ to: '/projects/$projectId', params: { projectId } });
    },
    [navigate]
  );

  const goLibrary = useCallback(
    (tab?: LibraryTab, opts?: { replace?: boolean }) => {
      void navigate({
        to: '/library',
        search: !tab || tab === 'episodes' ? {} : { tab },
        replace: opts?.replace,
      });
    },
    [navigate]
  );

  const goVoices = useCallback(() => {
    void navigate({ to: '/settings', search: { tab: 'voices' } });
  }, [navigate]);

  const goSettings = useCallback(
    (tab?: SettingsTab, opts?: { replace?: boolean }) => {
      void navigate({
        to: '/settings',
        search: !tab || tab === 'engines' ? {} : { tab },
        replace: opts?.replace,
      });
    },
    [navigate]
  );

  const dismissOnboarding = useCallback(() => {
    setOnboardingDismissed(true);
    setOnboardingForcedOpen(false);
  }, []);

  const openQuickSetup = useCallback(() => {
    setOnboardingForcedOpen(true);
  }, []);

  const handleCompleteSetup = useCallback(async () => {
    try {
      const res = await fetch('/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setupCompleted: true }),
      });
      if (res.ok) setServerConfig((await res.json()) as PublicConfig);
    } finally {
      setOnboardingDismissed(true);
      setOnboardingForcedOpen(false);
    }
  }, [setServerConfig]);

  const handleDeleteEpisode = useCallback(
    async (id: string) => {
      const res = await fetch(`/api/episodes/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || '删除失败，请稍后重试');
      }
      if (playingEpisodeId === id) player.closePlayer();
      else player.removeFromQueue(id);
      setEpisodes((prev) => prev.filter((e) => e.id !== id));
      setSession((prev) =>
        prev.latestEpisodeId === id ? { ...prev, latestEpisodeId: null } : prev
      );
    },
    [playingEpisodeId, player, setEpisodes, setSession]
  );

  const handleBringBackToStudio = useCallback(
    (ep: PodcastEpisode) => {
      wsBringBackToStudio(ep);
      void navigate({ to: '/studio', search: { fineTune: true, step: 2 } });
    },
    [navigate, wsBringBackToStudio]
  );

  const handleResetSession = useCallback(() => {
    wsResetSession();
    void navigate({ to: '/studio', search: {} });
  }, [navigate, wsResetSession]);

  const notifyBranchQueued = useCallback(
    (nextState: QueueStateResponse | null | undefined, msg: string) => {
      if (nextState) setQueueState(nextState);
      setBranchNotice(msg);
      if (branchNoticeTimerRef.current !== null) {
        window.clearTimeout(branchNoticeTimerRef.current);
      }
      branchNoticeTimerRef.current = window.setTimeout(() => {
        setBranchNotice((cur) => (cur === msg ? null : cur));
      }, 6000);
    },
    [setQueueState]
  );

  const queueActions = useMemo(
    () => ({
      toggleEnabled: () =>
        void fetch(
          ws.queueState.running && !ws.queueState.paused ? '/api/queue/pause' : '/api/queue/start',
          { method: 'POST' }
        )
          .then(applyQueueRes)
          .catch(() => {}),
      cancelRunning: () =>
        void fetch('/api/queue/cancel-running', { method: 'POST' })
          .then(applyQueueRes)
          .catch(() => {}),
      restartTask: (id: string) =>
        void fetch(`/api/queue/tasks/${encodeURIComponent(id)}/retry`, { method: 'POST' })
          .then(applyQueueRes)
          .catch(() => {}),
      restartAllFailed: () =>
        void fetch('/api/queue/tasks/all-failed/retry', { method: 'POST' })
          .then(applyQueueRes)
          .catch(() => {}),
      attachAudioAndRetry: (id: string, file: File) => {
        const form = new FormData();
        form.append('file', file);
        void fetch(`/api/queue/tasks/${encodeURIComponent(id)}/attach-audio`, {
          method: 'POST',
          body: form,
        })
          .then(async (res) => {
            applyQueueRes(res);
            if (res.ok) {
              applyQueueRes(
                await fetch(`/api/queue/tasks/${encodeURIComponent(id)}/retry`, { method: 'POST' })
              );
            }
          })
          .catch(() => {});
      },
      deleteTask: (id: string) =>
        void fetch(`/api/queue/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' })
          .then(applyQueueRes)
          .catch(() => {}),
      clearCompleted: () =>
        void fetch('/api/queue/clear-completed', { method: 'POST' })
          .then(applyQueueRes)
          .catch(() => {}),
    }),
    [ws.queueState.running, ws.queueState.paused, applyQueueRes]
  );

  const isListenRoute = pathname.startsWith('/listen/');
  const hasConfiguredCloudKey = Boolean(
    ws.serverConfig?.hasTextLlmApiKey ?? ws.serverConfig?.hasGeminiApiKey
  );
  const showOnboarding =
    onboardingForcedOpen ||
    (!isListenRoute &&
      ws.serverConfig !== null &&
      !ws.serverConfig.setupCompleted &&
      !hasConfiguredCloudKey &&
      !onboardingDismissed);

  const value: WorkspaceContextValue = {
    ws,
    player,
    activeView,
    settingsTab,
    theme,
    setTheme,
    showOnboarding,
    dismissOnboarding,
    openQuickSetup,
    handleCompleteSetup,
    editingBranchEpisode,
    setEditingBranchEpisode,
    branchNotice,
    setBranchNotice,
    notifyBranchQueued,
    handleRenameEpisode: ws.handleRenameEpisode,
    handleDeleteEpisode,
    handleBringBackToStudio,
    handleResetSession,
    queueActions,
    goStudio,
    goTasks,
    goProject,
    goLibrary,
    goVoices,
    goSettings,
  };

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used inside WorkspaceProvider');
  }
  return ctx;
}
