import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from './app.ts';
import { saveConfig } from './config.ts';
import { closeDb } from './db/database.ts';
import { executeWithGeminiPool } from './geminiPool.ts';
import { calculateUsageCost, getUsageSummary, recordUsage, resetUsageLedger } from './usage.ts';

let tempHome = '';
const originalHome = process.env.COMMUTECAST_HOME;
const savedEnvs = {
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GEMINI_FREE_API_KEY: process.env.GEMINI_FREE_API_KEY,
  GEMINI_PAID_API_KEY: process.env.GEMINI_PAID_API_KEY,
};

before(async () => {
  tempHome = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-keys-usage-'));
  process.env.COMMUTECAST_HOME = tempHome;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_FREE_API_KEY;
  delete process.env.GEMINI_PAID_API_KEY;
});

after(async () => {
  if (originalHome === undefined) delete process.env.COMMUTECAST_HOME;
  else process.env.COMMUTECAST_HOME = originalHome;

  for (const [k, v] of Object.entries(savedEnvs)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  closeDb(tempHome);
  await fs.rm(tempHome, { recursive: true, force: true });
});

describe('Unified API Key Pool & Zero Raw Key Leakage', () => {
  it('stores dual Gemini keys and NEVER leaks raw secrets from /api/config', async () => {
    const { app } = createApp();
    const rawFree = 'AIzaSyFreeSecretKey123456fnKA';
    const rawPaid = 'AIzaSyPaidSecretKey987654ThLA';

    const putRes = await app.request('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        geminiFreeApiKey: rawFree,
        geminiPaidApiKey: rawPaid,
        geminiKeyPolicy: 'free-first-fallback-paid',
        monthlyBudgetCny: 30,
      }),
    });
    assert.equal(putRes.status, 200);
    const putText = await putRes.text();
    assert.ok(!putText.includes(rawFree), 'PUT /api/config leaked raw free key');
    assert.ok(!putText.includes(rawPaid), 'PUT /api/config leaked raw paid key');

    const getRes = await app.request('/api/config');
    assert.equal(getRes.status, 200);
    const getText = await getRes.text();
    assert.ok(!getText.includes(rawFree), 'GET /api/config leaked raw free key');
    assert.ok(!getText.includes(rawPaid), 'GET /api/config leaked raw paid key');

    const pub = JSON.parse(getText) as {
      hasGeminiFreeKey: boolean;
      hasGeminiPaidKey: boolean;
      hasGeminiApiKey: boolean;
      geminiFreeKeyMasked: string;
      geminiPaidKeyMasked: string;
      geminiKeyPolicy: string;
      monthlyBudgetCny: number;
    };
    assert.equal(pub.hasGeminiFreeKey, true);
    assert.equal(pub.hasGeminiPaidKey, true);
    assert.equal(pub.hasGeminiApiKey, true);
    assert.ok(pub.geminiFreeKeyMasked.endsWith('fnKA'));
    assert.ok(pub.geminiPaidKeyMasked.endsWith('ThLA'));
    assert.equal(pub.geminiKeyPolicy, 'free-first-fallback-paid');
    assert.equal(pub.monthlyBudgetCny, 30);
  });
});

describe('Gemini Free->Paid Seamless 429 Failover Pool', () => {
  it('seamlessly fails over from Free Key to Paid Key on HTTP 429 under free-first-fallback-paid', async () => {
    const calledTiers: string[] = [];
    const result = await executeWithGeminiPool(
      {
        model: 'gemini-3.5-flash-lite',
        operation: 'rewrite',
        keyOverride: {
          freeKey: 'free-key-1',
          paidKey: 'paid-key-1',
          policy: 'free-first-fallback-paid',
        },
        maxRetries: 1,
        baseDelayMs: 1,
      },
      async ({ keyTier }) => {
        calledTiers.push(keyTier);
        if (keyTier === 'free') {
          const err = new Error('429 RESOURCE_EXHAUSTED') as Error & { status?: number };
          err.status = 429;
          throw err;
        }
        return 'paid-success';
      }
    );

    assert.deepEqual(calledTiers, ['free', 'paid']);
    assert.equal(result.data, 'paid-success');
    assert.equal(result.keyTier, 'paid');
    assert.equal(result.failoverFromFree, true);
  });

  it('strictly isolates Free Key under free-only policy and never touches Paid Key', async () => {
    const calledTiers: string[] = [];
    await assert.rejects(
      () =>
        executeWithGeminiPool(
          {
            model: 'gemini-3.5-flash-lite',
            operation: 'rewrite',
            keyOverride: {
              freeKey: 'free-key-1',
              paidKey: 'paid-key-1',
              policy: 'free-only',
            },
            maxRetries: 0,
            baseDelayMs: 1,
          },
          async ({ keyTier }) => {
            calledTiers.push(keyTier);
            const err = new Error('429 quota exceeded') as Error & { status?: number };
            err.status = 429;
            throw err;
          }
        ),
      /429/
    );
    assert.deepEqual(calledTiers, ['free']);
  });

  it('routes enableSearch directly to Paid Key and fails clearly if Paid Key is absent', async () => {
    const calledTiers: string[] = [];
    const paidRes = await executeWithGeminiPool(
      {
        model: 'gemini-helium',
        operation: 'rewrite',
        requiresPaidFeature: true,
        keyOverride: {
          freeKey: 'free-key-1',
          paidKey: 'paid-key-1',
          policy: 'free-first-fallback-paid',
        },
      },
      async ({ keyTier }) => {
        calledTiers.push(keyTier);
        return 'grounded-ok';
      }
    );
    assert.deepEqual(calledTiers, ['paid']);
    assert.equal(paidRes.keyTier, 'paid');
    assert.equal(paidRes.failoverFromFree, false);

    await assert.rejects(
      () =>
        executeWithGeminiPool(
          {
            model: 'gemini-helium',
            operation: 'rewrite',
            requiresPaidFeature: true,
            keyOverride: {
              freeKey: 'free-key-1',
              paidKey: '',
              policy: 'free-first-fallback-paid',
            },
          },
          async () => 'should-not-run'
        ),
      /密钥与用量/
    );
  });
});

describe('Local Usage & Cost Ledger + Monthly Budget Alert', () => {
  it('computes accurate pre/post-2027 Gemini pricing, free saved cost, and budgetExceeded', async () => {
    // Free tier rewrite: $0 actual, >0 saved
    const freeCost = calculateUsageCost({
      provider: 'gemini',
      keyTier: 'free',
      model: 'gemini-helium',
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    assert.equal(freeCost.estimatedCostUsd, 0);
    assert.equal(freeCost.estimatedCostCny, 0);
    // $1.5 + $7.5 = $9.0 * 7.25 = ¥65.25 saved
    assert.equal(freeCost.savedCostCny, 65.25);

    // Gemini TTS 2026 vs 2027 2x hike
    const tts2026 = calculateUsageCost({
      provider: 'gemini',
      keyTier: 'paid',
      model: 'gemini-3.8-flash-tts',
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      timestamp: Date.UTC(2026, 11, 28),
    });
    const tts2027 = calculateUsageCost({
      provider: 'gemini',
      keyTier: 'paid',
      model: 'gemini-3.8-flash-tts',
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      timestamp: Date.UTC(2027, 0, 2),
    });
    assert.equal(tts2026.estimatedCostUsd, 9.5);
    assert.equal(tts2027.estimatedCostUsd, 19);

    // Historical gemini-3.8-flash 2026 vs 2027 2x hike ($0.75/$3.75 -> $1.50/$7.50)
    const flash2026 = calculateUsageCost({
      provider: 'gemini',
      keyTier: 'paid',
      model: 'gemini-3.8-flash',
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      timestamp: Date.UTC(2026, 11, 28),
    });
    const flash2027 = calculateUsageCost({
      provider: 'gemini',
      keyTier: 'paid',
      model: 'gemini-3.8-flash',
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      timestamp: Date.UTC(2027, 0, 2),
    });
    assert.equal(flash2026.estimatedCostUsd, 4.5);
    assert.equal(flash2027.estimatedCostUsd, 9);

    // TTS fallback when outputTokens omitted uses 25 audio tokens/sec
    const ttsFallback = calculateUsageCost({
      provider: 'gemini',
      keyTier: 'paid',
      model: 'gemini-3.8-flash-tts',
      inputTokens: 0,
      outputTokens: 0,
      audioDurationSec: 100,
      timestamp: Date.UTC(2027, 0, 2),
    });
    // 100s * 25 = 2,500 tokens * $18/M = $0.045
    assert.equal(ttsFallback.estimatedCostUsd, 0.045);

    // Local inference is ¥0
    const localCost = calculateUsageCost({
      provider: 'local',
      keyTier: 'local',
      model: 'Qwen/Qwen3-TTS-12Hz-1.7B-Base',
      inputTokens: 50000,
      outputTokens: 50000,
    });
    assert.equal(localCost.estimatedCostCny, 0);

    // Ledger persistence + budget alert + HTTP routes
    await resetUsageLedger();
    await saveConfig({ monthlyBudgetCny: 10 });

    await recordUsage({
      provider: 'gemini',
      keyTier: 'free',
      operation: 'rewrite',
      model: 'gemini-3.5-flash-lite',
      inputTokens: 100_000,
      outputTokens: 50_000,
      status: 'ok',
    });
    await recordUsage({
      provider: 'gemini',
      keyTier: 'paid',
      operation: 'rewrite',
      model: 'gemini-helium',
      inputTokens: 500_000,
      outputTokens: 200_000,
      failoverFromFree: true,
      status: 'ok',
    });

    const summary = await getUsageSummary('month');
    assert.equal(summary.totalCalls, 2);
    assert.equal(summary.freeCalls, 1);
    assert.equal(summary.paidCalls, 1);
    assert.equal(summary.failoverCount, 1);
    // Paid cost = ($0.75 + $1.50) * 7.25 = ¥16.3125 >= ¥10 budget
    assert.equal(summary.budgetExceeded, true);
    assert.ok(summary.savedCostCny > 0);
    assert.equal(summary.byModel.length, 2);

    const { app } = createApp();
    const usageRes = await app.request('/api/usage?range=month');
    assert.equal(usageRes.status, 200);
    const usageJson = (await usageRes.json()) as {
      totalCalls: number;
      budgetExceeded: boolean;
      byOperation: Array<{ operation: string; calls: number; totalTokens: number }>;
      timeSeries: Array<{ key: string; totalTokens: number; calls: number }>;
    };
    assert.equal(usageJson.totalCalls, 2);
    assert.equal(usageJson.budgetExceeded, true);
    assert.equal(usageJson.byOperation.length, 1);
    assert.equal(usageJson.byOperation[0].operation, 'rewrite');
    assert.equal(usageJson.byOperation[0].totalTokens, 850_000);
    assert.ok(usageJson.timeSeries.length >= 1);
    assert.equal(
      usageJson.timeSeries.reduce((s, b) => s + b.totalTokens, 0),
      850_000
    );

    const resetRes = await app.request('/api/usage/reset', { method: 'POST' });
    assert.equal(resetRes.status, 200);
    const afterReset = await getUsageSummary('all');
    assert.equal(afterReset.totalCalls, 0);
  });
});
