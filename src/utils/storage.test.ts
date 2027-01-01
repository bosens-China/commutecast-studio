import assert from 'node:assert/strict';
import test from 'node:test';
import { loadSessionDraft } from './storage';

const SESSION_DRAFT_KEY = 'commutecast.sessionDraft.v1';

function withMockLocalStorage(initial: Record<string, string>, fn: () => void) {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const store = new Map<string, string>(Object.entries(initial));
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: mockStorage,
  });
  try {
    fn();
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  }
}

test('loadSessionDraft normalizes legacy rewriteModel values without dropping other fields', () => {
  for (const legacyModel of [
    'gemini-3.8-flash',
    'gemini-3.5-flash-lite',
    'unknown-model',
    undefined,
  ]) {
    const payload = {
      activeView: 'studio',
      workflowStep: 2,
      podcastTitle: '保留标题',
      customPromptNote: '保留备注',
      chapterTargetMinutes: 30,
      ...(legacyModel === undefined ? {} : { rewriteModel: legacyModel }),
    };
    withMockLocalStorage({ [SESSION_DRAFT_KEY]: JSON.stringify(payload) }, () => {
      const draft = loadSessionDraft();
      assert.ok(draft);
      assert.equal(draft.rewriteModel, 'gemini-4-helium');
      assert.equal(draft.podcastTitle, '保留标题');
      assert.equal(draft.customPromptNote, '保留备注');
      assert.equal(draft.chapterTargetMinutes, 30);
      assert.equal(draft.workflowStep, 2);
      assert.equal(draft.activeView, 'studio');
    });
  }
});

test('loadSessionDraft preserves gemini-4-helium rewriteModel', () => {
  const payload = {
    activeView: 'studio',
    workflowStep: 1,
    rewriteModel: 'gemini-4-helium',
    podcastTitle: '深度单集',
  };
  withMockLocalStorage({ [SESSION_DRAFT_KEY]: JSON.stringify(payload) }, () => {
    const draft = loadSessionDraft();
    assert.ok(draft);
    assert.equal(draft.rewriteModel, 'gemini-4-helium');
    assert.equal(draft.podcastTitle, '深度单集');
  });
});
