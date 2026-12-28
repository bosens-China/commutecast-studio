import type { EngineSettings, PodcastEpisode } from '../types';

const ENGINE_SETTINGS_KEY = 'commutecast.engineSettings.v1';
const THEME_KEY = 'commutecast.theme.v1';

const DB_NAME = 'commutecast-studio-db';
const DB_VERSION = 1;
const STORE_EPISODES = 'episodes';

const DEFAULT_ENGINE_SETTINGS: EngineSettings = {
  asrMode: 'cloud',
  asrLocalBaseUrl: 'http://127.0.0.1:8000',
  asrLocalModel: 'Qwen/Qwen3-ASR-1.7B',
  ttsMode: 'cloud',
  ttsLocalBaseUrl: 'http://127.0.0.1:8001',
  ttsLocalModel: 'Qwen/Qwen3-TTS-1.7B',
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
    // Ignore storage quota errors for optional reference audio
  }
}

export function loadThemePreference(): 'light' | 'dark' {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // ignore
  }
  return 'light';
}

export function saveThemePreference(theme: 'light' | 'dark'): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // ignore
  }
}

function openEpisodeDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前浏览器环境不支持 IndexedDB'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_EPISODES)) {
        const store = db.createObjectStore(STORE_EPISODES, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('无法打开本地播客库'));
  });
}

export async function listSavedEpisodes(): Promise<PodcastEpisode[]> {
  try {
    const db = await openEpisodeDb();
    return await new Promise<PodcastEpisode[]>((resolve, reject) => {
      const tx = db.transaction(STORE_EPISODES, 'readonly');
      const store = tx.objectStore(STORE_EPISODES);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result as PodcastEpisode[]) ?? [];
        items.sort((a, b) => b.createdAt - a.createdAt);
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveEpisodeToLibrary(episode: PodcastEpisode): Promise<void> {
  const db = await openEpisodeDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_EPISODES, 'readwrite');
    const store = tx.objectStore(STORE_EPISODES);
    store.put(episode);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('保存播客失败'));
  });
}

export async function deleteEpisodeFromLibrary(id: string): Promise<void> {
  const db = await openEpisodeDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_EPISODES, 'readwrite');
    const store = tx.objectStore(STORE_EPISODES);
    store.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('删除播客失败'));
  });
}
