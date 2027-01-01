import assert from 'node:assert/strict';
import test from 'node:test';
import type { EngineSettings, PublicConfig } from '../types';
import { computeReadiness } from './readiness';
import { formatActiveTextLlmLabel, isTextLlmConfigured } from './textLlm';

const BASE_CONFIG: PublicConfig = {
  host: '127.0.0.1',
  port: 10108,
  outputDir: '/tmp/out',
  asrMode: 'local',
  asrLocalBaseUrl: 'http://127.0.0.1:8000',
  asrLocalModel: 'qwen3-asr',
  ttsEngine: 'local',
  ttsMode: 'local',
  ttsLocalBaseUrl: 'http://127.0.0.1:8001',
  ttsLocalModel: 'qwen3-tts',
  preferredHardware: 'm1-pro',
  defaultWindowMinutes: 45,
  defaultCookiesBrowser: 'none',
  cacheRetentionDays: 14,
  hasGeminiApiKey: false,
  geminiKeySource: 'none',
  geminiApiKeyMasked: '',
};

const BASE_SETTINGS: EngineSettings = {
  asrMode: 'local',
  asrLocalBaseUrl: 'http://127.0.0.1:8000',
  asrLocalModel: 'qwen3-asr',
  ttsEngine: 'local',
  ttsMode: 'local',
  ttsLocalBaseUrl: 'http://127.0.0.1:8001',
  ttsLocalModel: 'qwen3-tts',
  ytDlpLocalBridgeUrl: 'http://127.0.0.1:8002',
  preferredHardware: 'm1-pro',
};

test('formatActiveTextLlmLabel displays active provider and model cleanly', () => {
  assert.equal(formatActiveTextLlmLabel(null), 'Gemini 4 Helium');
  assert.equal(
    formatActiveTextLlmLabel({ ...BASE_CONFIG, textLlmProvider: 'gemini' }),
    'Gemini 4 Helium'
  );
  assert.equal(
    formatActiveTextLlmLabel({ ...BASE_CONFIG, textLlmProvider: 'qwen', qwenModel: 'qwen4-max' }),
    '千问 qwen4-max'
  );
  assert.equal(
    formatActiveTextLlmLabel({ ...BASE_CONFIG, textLlmProvider: 'qwen' }),
    '千问 qwen3.7-plus'
  );
  assert.equal(
    formatActiveTextLlmLabel({
      ...BASE_CONFIG,
      textLlmProvider: 'openai-compat',
      openaiModel: 'deepseek-chat',
    }),
    'OpenAI 兼容 · deepseek-chat'
  );
});

test('computeReadiness unlocks rewrite when hasTextLlmApiKey is true without Gemini key', () => {
  const qwenConfig: PublicConfig = {
    ...BASE_CONFIG,
    textLlmProvider: 'qwen',
    hasQwenApiKey: true,
    hasTextLlmApiKey: true,
    hasGeminiApiKey: false,
  };
  assert.equal(isTextLlmConfigured(qwenConfig), true);
  const summary = computeReadiness(qwenConfig, null, BASE_SETTINGS);
  assert.equal(summary.rewriteDisabledReason, null);
});

test('computeReadiness falls back to hasGeminiApiKey and tailors missing-key hint per provider', () => {
  const legacyGeminiReady: PublicConfig = { ...BASE_CONFIG, hasGeminiApiKey: true };
  assert.equal(isTextLlmConfigured(legacyGeminiReady), true);
  assert.equal(
    computeReadiness(legacyGeminiReady, null, BASE_SETTINGS).rewriteDisabledReason,
    null
  );

  const qwenMissing = computeReadiness(
    { ...BASE_CONFIG, textLlmProvider: 'qwen', hasTextLlmApiKey: false },
    null,
    BASE_SETTINGS
  );
  assert.match(qwenMissing.rewriteDisabledReason ?? '', /千问/);

  const oaiMissing = computeReadiness(
    { ...BASE_CONFIG, textLlmProvider: 'openai-compat', hasTextLlmApiKey: false },
    null,
    BASE_SETTINGS
  );
  assert.match(oaiMissing.rewriteDisabledReason ?? '', /OpenAI/);

  const chatgptMissing = computeReadiness(
    { ...BASE_CONFIG, textLlmProvider: 'chatgpt-plan', hasTextLlmApiKey: false },
    null,
    BASE_SETTINGS
  );
  assert.match(chatgptMissing.rewriteDisabledReason ?? '', /ChatGPT/);
});

test('computeReadiness supports semi-auto local-only and cross-vendor custom mix', () => {
  const readyDoctor = {
    ok: true,
    platform: 'darwin',
    checkedAt: Date.now(),
    diskFreeBytes: 10_000_000_000,
    outputDir: '/tmp/out',
    jobsDir: '/tmp/jobs',
    checks: [
      {
        id: 'ffmpeg' as const,
        label: 'ffmpeg',
        status: 'ok' as const,
        detail: '',
        requiredFor: 'audio-split' as const,
      },
      {
        id: 'local-asr' as const,
        label: 'asr',
        status: 'ok' as const,
        detail: '',
        requiredFor: 'local' as const,
      },
      {
        id: 'local-tts' as const,
        label: 'tts',
        status: 'ok' as const,
        detail: '',
        requiredFor: 'local' as const,
      },
    ],
  };

  // Pure local without LLM => semi-auto, allReady = true, gemini credential NOT required
  const semiAuto = computeReadiness(
    {
      ...BASE_CONFIG,
      workflowProfile: 'local-only',
      textLlmProvider: 'qwen',
      hasTextLlmApiKey: false,
    },
    readyDoctor,
    BASE_SETTINGS
  );
  assert.equal(semiAuto.profile, 'local-only');
  assert.equal(semiAuto.automationLevel, 'semi-auto');
  assert.equal(semiAuto.allReady, true);
  assert.equal(semiAuto.requiredCredentials.gemini, false);
  assert.equal(semiAuto.requiredCredentials.localRuntime, true);

  // Mix-and-match: Local ASR + ChatGPT Plan LLM + Gemini TTS => custom mix, requires both gemini & chatgptPlan
  const mixed = computeReadiness(
    {
      ...BASE_CONFIG,
      textLlmProvider: 'chatgpt-plan',
      hasTextLlmApiKey: true,
      hasGeminiApiKey: true,
    },
    readyDoctor,
    { ...BASE_SETTINGS, asrMode: 'local', ttsEngine: 'gemini', ttsMode: 'cloud' }
  );
  assert.equal(mixed.profile, 'custom');
  assert.equal(mixed.isCustomMix, true);
  assert.equal(mixed.automationLevel, 'full-auto');
  assert.equal(mixed.requiredCredentials.gemini, true);
  assert.equal(mixed.requiredCredentials.chatgptPlan, true);
  assert.equal(mixed.requiredCredentials.localRuntime, true);
});
