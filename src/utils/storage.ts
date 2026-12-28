import type {
  AppView,
  ChapterTargetMinutes,
  CookiesBrowser,
  EngineSettings,
  ExtractionMethod,
  PodcastCastMember,
  PodcastChapter,
  PodcastMode,
  RewriteModel,
  RewriteQualityReport,
  ScriptSegment,
  SpeakerVoiceConfig,
  ThemePreference,
  VideoMeta,
  WorkflowStep,
} from '../types';

const ENGINE_SETTINGS_KEY = 'commutecast.engineSettings.v1';
const THEME_KEY = 'commutecast.theme.v1';
const SESSION_DRAFT_KEY = 'commutecast.sessionDraft.v1';
const MAX_DIRECT_TEXT_CHARS = 60_000;

export interface SessionDraft {
  activeView: AppView;
  workflowStep: WorkflowStep;
  activeJobId: string | null;
  videoUrl: string;
  videoMeta: VideoMeta | null;
  activeSource: ExtractionMethod | null;
  selectedPresetId: string;
  podcastMode: PodcastMode;
  chapterTargetMinutes: ChapterTargetMinutes;
  rewriteModel: RewriteModel;
  enableSearch?: boolean;
  cookiesBrowser: CookiesBrowser;
  windowMinutes: number;
  customPromptNote: string;
  podcastTitle: string;
  modeReason?: string;
  qualityReport?: RewriteQualityReport | null;
  cast?: PodcastCastMember[];
  outline: string[];
  chapters: PodcastChapter[];
  activeChapterId: string | null;
  segments: ScriptSegment[];
  speakerVoices: SpeakerVoiceConfig[];
  latestEpisodeId: string | null;
  directTextSnippet?: string;
  directTextTitle?: string;
}

const DEFAULT_ENGINE_SETTINGS: EngineSettings = {
  asrMode: 'cloud',
  asrLocalBaseUrl: 'http://127.0.0.1:8000',
  asrLocalModel: 'Qwen/Qwen3-ASR-1.7B',
  ttsEngine: 'mimo',
  ttsMode: 'cloud',
  ttsLocalBaseUrl: 'http://127.0.0.1:8001',
  ttsLocalModel: 'mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit',
  mimoModel: 'mimo-v2.5-tts',
  ytDlpLocalBridgeUrl: 'http://127.0.0.1:8002',
  preferredHardware: 'm1-pro',
};

export function loadEngineSettings(): EngineSettings {
  try {
    const raw = localStorage.getItem(ENGINE_SETTINGS_KEY);
    if (!raw) return DEFAULT_ENGINE_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<EngineSettings>;
    return { ...DEFAULT_ENGINE_SETTINGS, ...parsed };
  } catch {
    return DEFAULT_ENGINE_SETTINGS;
  }
}

export function saveEngineSettings(settings: EngineSettings): void {
  try {
    localStorage.setItem(ENGINE_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadThemePreference(): ThemePreference {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'system' || saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore
  }
  return 'system';
}

export function saveThemePreference(theme: ThemePreference): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // ignore
  }
}

const VALID_APP_VIEWS = new Set<AppView>(['studio', 'library', 'voices', 'settings']);
const VALID_WORKFLOW_STEPS = new Set<WorkflowStep>([1, 2, 3]);

function migrateActiveView(rawView: unknown): AppView {
  if (typeof rawView === 'string') {
    if (VALID_APP_VIEWS.has(rawView as AppView)) return rawView as AppView;
    if (rawView === 'workflow' || rawView === 'queue') return 'studio';
    if (rawView === 'keys' || rawView === 'engines') return 'settings';
  }
  return 'studio';
}

export function loadSessionDraft(): SessionDraft | null {
  try {
    const raw = localStorage.getItem(SESSION_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SessionDraft>;
    if (!parsed || typeof parsed !== 'object') return null;
    const activeView = migrateActiveView(parsed.activeView);
    const workflowStep: WorkflowStep =
      parsed.workflowStep && VALID_WORKFLOW_STEPS.has(parsed.workflowStep)
        ? parsed.workflowStep
        : 1;
    return {
      ...(parsed as SessionDraft),
      activeView,
      workflowStep,
    };
  } catch {
    return null;
  }
}

export function saveSessionDraft(draft: SessionDraft): void {
  try {
    const safeDraft: SessionDraft = {
      ...draft,
      directTextSnippet:
        draft.directTextSnippet && draft.directTextSnippet.length < MAX_DIRECT_TEXT_CHARS
          ? draft.directTextSnippet
          : undefined,
    };
    localStorage.setItem(SESSION_DRAFT_KEY, JSON.stringify(safeDraft));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearSessionDraft(): void {
  try {
    localStorage.removeItem(SESSION_DRAFT_KEY);
  } catch {
    // ignore
  }
}
