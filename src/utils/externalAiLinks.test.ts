import assert from 'node:assert/strict';
import test from 'node:test';
import { copyTextAndOpenExternalAi, EXTERNAL_AI_TARGETS } from './externalAiLinks.ts';

test('EXTERNAL_AI_TARGETS exposes official Gemini and Google AI Studio URLs', () => {
  assert.equal(EXTERNAL_AI_TARGETS.gemini.url, 'https://gemini.google.com/app');
  assert.equal(EXTERNAL_AI_TARGETS.aistudio.url, 'https://aistudio.google.com/prompts/new_chat');
});

test('copyTextAndOpenExternalAi copies text and opens target with noopener,noreferrer', async () => {
  const copiedValues: string[] = [];
  const openCalls: Array<[string, string | undefined, string | undefined]> = [];

  const result = await copyTextAndOpenExternalAi('skill + source', 'gemini', {
    contentLabel: '完整 Skill + 原文',
    clipboard: {
      writeText: async (value: string) => {
        copiedValues.push(value);
      },
    },
    openWindow: (url, target, features) => {
      openCalls.push([url, target, features]);
      return { closed: false };
    },
  });

  assert.deepEqual(copiedValues, ['skill + source']);
  assert.deepEqual(openCalls, [['https://gemini.google.com/app', '_blank', 'noopener,noreferrer']]);
  assert.equal(result.copied, true);
  assert.equal(result.opened, true);
  assert.equal(result.popupBlocked, false);
  assert.equal(result.fallbackTarget, undefined);
  assert.equal(result.message, '已复制完整 Skill + 原文并打开 Gemini，直接粘贴即可生成。');
});

test('copyTextAndOpenExternalAi uses global navigator.clipboard and window.open by default', async () => {
  const origNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const openCalls: Array<[string, string | undefined, string | undefined]> = [];
  let written = '';

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      clipboard: {
        writeText: async (value: string) => {
          written = value;
        },
      },
    },
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      open: (url: string, target?: string, features?: string) => {
        openCalls.push([url, target, features]);
        return {};
      },
    },
  });

  try {
    const result = await copyTextAndOpenExternalAi('hello aistudio', 'aistudio');
    assert.equal(written, 'hello aistudio');
    assert.deepEqual(openCalls, [
      ['https://aistudio.google.com/prompts/new_chat', '_blank', 'noopener,noreferrer'],
    ]);
    assert.equal(result.copied, true);
    assert.equal(result.opened, true);
    assert.equal(result.fallbackTarget, undefined);
  } finally {
    if (origNavigator) Object.defineProperty(globalThis, 'navigator', origNavigator);
    else Reflect.deleteProperty(globalThis, 'navigator');
    if (origWindow) Object.defineProperty(globalThis, 'window', origWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('copyTextAndOpenExternalAi returns clear fallback and skips window.open when clipboard fails', async () => {
  let openCount = 0;

  const result = await copyTextAndOpenExternalAi('payload', 'aistudio', {
    contentLabel: 'Skill 提示词',
    clipboard: {
      writeText: async () => {
        throw new Error('NotAllowedError');
      },
    },
    openWindow: () => {
      openCount += 1;
      return {};
    },
  });

  assert.equal(openCount, 0);
  assert.equal(result.copied, false);
  assert.equal(result.opened, false);
  assert.equal(result.popupBlocked, false);
  assert.deepEqual(result.fallbackTarget, EXTERNAL_AI_TARGETS.aistudio);
  assert.match(result.message, /剪贴板写入权限/);
  assert.match(result.message, /未能自动复制 Skill 提示词/);
  assert.match(result.message, /AI Studio/);
  assert.doesNotMatch(result.message, /https?:\/\//);
});

test('copyTextAndOpenExternalAi returns popup-blocked fallback when window.open returns null or throws', async () => {
  const nullResult = await copyTextAndOpenExternalAi('payload', 'gemini', {
    contentLabel: 'Skill + 原文',
    clipboard: { writeText: async () => undefined },
    openWindow: () => null,
  });

  assert.equal(nullResult.copied, true);
  assert.equal(nullResult.opened, false);
  assert.equal(nullResult.popupBlocked, true);
  assert.equal(nullResult.openFailed, false);
  assert.deepEqual(nullResult.fallbackTarget, EXTERNAL_AI_TARGETS.gemini);
  assert.match(nullResult.message, /已复制 Skill \+ 原文/);
  assert.match(nullResult.message, /拦截了弹窗/);
  assert.doesNotMatch(nullResult.message, /https?:\/\//);

  const throwResult = await copyTextAndOpenExternalAi('payload', 'aistudio', {
    clipboard: { writeText: async () => undefined },
    openWindow: () => {
      throw new Error('Blocked');
    },
  });

  assert.equal(throwResult.copied, true);
  assert.equal(throwResult.opened, false);
  assert.equal(throwResult.popupBlocked, true);
  assert.equal(throwResult.openFailed, true);
  assert.deepEqual(throwResult.fallbackTarget, EXTERNAL_AI_TARGETS.aistudio);
  assert.doesNotMatch(throwResult.message, /https?:\/\//);
});
