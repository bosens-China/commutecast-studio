import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { createApp } from './app.ts';
import { getChatGptAuthFilePath } from './appPaths.ts';
import {
  base64UrlEncode,
  getChatGptAuthStatusSync,
  loadChatGptAuthStore,
  PLAN_USAGE_SCOPE,
  resetChatGptJwksCache,
  saveChatGptAuthStore,
} from './chatgptAuthStore.ts';
import {
  getChatGptAuthAttempt,
  getValidChatGptAccessToken,
  signOutChatGptAccount,
  startChatGptOAuth,
} from './chatgptOAuth.ts';
import {
  callChatGptResponses,
  listChatGptModels,
  testChatGptPlanConnection,
} from './chatgptResponses.ts';
import { getPublicConfig, saveConfig } from './config.ts';
import { closeDb } from './db/database.ts';
import {
  callOpenAiCompatibleChat,
  isTextLlmConfigured,
  resolveActiveTextLlmConfig,
} from './textLlmClient.ts';
import { calculateUsageCost, resetUsageLedger } from './usage.ts';

let tempHome = '';
const originalHome = process.env.COMMUTECAST_HOME;
const originalFetch = globalThis.fetch;

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicJwk = {
  ...(publicKey.export({ format: 'jwk' }) as Record<string, unknown>),
  kid: 'test-k1',
  alg: 'RS256',
  use: 'sig',
};

function signTestIdToken(payload: Record<string, unknown>): string {
  const header = base64UrlEncode(
    Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'test-k1' }))
  );
  const body = base64UrlEncode(Buffer.from(JSON.stringify(payload)));
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${body}`), privateKey);
  return `${header}.${body}.${base64UrlEncode(sig)}`;
}

function makeSseResponse(events: Array<Record<string, unknown>>): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const ev of events) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
      }
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

before(async () => {
  tempHome = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-chatgpt-plan-'));
  process.env.COMMUTECAST_HOME = tempHome;
});

beforeEach(async () => {
  globalThis.fetch = originalFetch;
  resetChatGptJwksCache();
  await fs.rm(getChatGptAuthFilePath(), { force: true });
  await resetUsageLedger();
  await saveConfig({ textLlmProvider: 'chatgpt-plan', chatgptPlanModel: '' });
});

after(async () => {
  globalThis.fetch = originalFetch;
  if (originalHome === undefined) delete process.env.COMMUTECAST_HOME;
  else process.env.COMMUTECAST_HOME = originalHome;
  closeDb(tempHome);
  await fs.rm(tempHome, { recursive: true, force: true });
});

describe('ChatGPT SIWC OAuth dynamic registration & token lifecycle', () => {
  it('completes dynamic registration, verifies JWKS ID token, stores 0600 credentials, and reuses client_id on reauth', async () => {
    const started = await startChatGptOAuth();
    const authUrl = new URL(started.authUrl);
    assert.equal(authUrl.origin, 'https://auth.openai.com');
    assert.equal(authUrl.pathname, '/api/accounts/authorize');
    assert.equal(authUrl.searchParams.get('client_id'), 'dynamic_agent_client');
    assert.equal(authUrl.searchParams.get('agent_name_hint'), 'EarFlow');
    assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(authUrl.searchParams.get('resource'), 'https://api.openai.com/v1');
    assert.ok(authUrl.searchParams.get('scope')?.includes(PLAN_USAGE_SCOPE));
    const redirectUri = authUrl.searchParams.get('redirect_uri') || '';
    assert.match(redirectUri, /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);

    const state = authUrl.searchParams.get('state') || '';
    const nonce = authUrl.searchParams.get('nonce') || '';
    const issuedClientId = 'oaiapp_test_12345';

    let tokenExchangeBody = '';
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('http://127.0.0.1:')) return originalFetch(input, init);
      if (url === 'https://auth.openai.com/.well-known/jwks.json') {
        return new Response(JSON.stringify({ keys: [publicJwk] }), { status: 200 });
      }
      if (url === 'https://auth.openai.com/api/accounts/oauth/token') {
        tokenExchangeBody = String(init?.body || '');
        const idToken = signTestIdToken({
          iss: 'https://auth.openai.com',
          aud: issuedClientId,
          sub: 'user_sub_001',
          email: 'alice@example.com',
          nonce,
          exp: Math.floor(Date.now() / 1000) + 3600,
        });
        return new Response(
          JSON.stringify({
            access_token: 'at_initial_1',
            refresh_token: 'rt_initial_1',
            id_token: idToken,
            token_type: 'Bearer',
            expires_in: 3600,
            scope: `openid profile email offline_access resource.invoke ${PLAN_USAGE_SCOPE}`,
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    const cbRes = await originalFetch(
      `${redirectUri}?code=auth_code_xyz&state=${encodeURIComponent(state)}&client_id=${issuedClientId}`
    );
    assert.equal(cbRes.status, 200);
    assert.ok(tokenExchangeBody.includes(`client_id=${issuedClientId}`));
    assert.ok(!tokenExchangeBody.includes('dynamic_agent_client'));

    const attempt = getChatGptAuthAttempt(started.attemptId);
    assert.equal(attempt?.status, 'completed');
    assert.equal(attempt?.hasPlanUsage, true);

    const status = getChatGptAuthStatusSync();
    assert.equal(status.connected, true);
    assert.equal(status.activeEmail, 'alice@example.com');
    assert.equal(status.activeClientId, issuedClientId);

    const stat = await fs.stat(getChatGptAuthFilePath());
    if (process.platform !== 'win32') {
      assert.equal(stat.mode & 0o777, 0o600);
    }

    const pubCfg = await getPublicConfig();
    assert.equal(pubCfg.chatgptPlanConnected, true);
    assert.equal(pubCfg.hasTextLlmApiKey, true);
    assert.equal(
      isTextLlmConfigured({
        ...(await (await import('./config.ts')).loadConfig()),
        textLlmProvider: 'chatgpt-plan',
      }),
      true
    );

    // Reauthorization reuses issued client_id, omits agent_name_hint, includes hints & prompt=consent
    const reauth = await startChatGptOAuth({ clientId: issuedClientId, forceConsent: true });
    const reauthUrl = new URL(reauth.authUrl);
    assert.equal(reauthUrl.searchParams.get('client_id'), issuedClientId);
    assert.equal(reauthUrl.searchParams.get('agent_name_hint'), null);
    assert.equal(reauthUrl.searchParams.get('login_hint'), 'alice@example.com');
    assert.ok(reauthUrl.searchParams.get('id_token_hint'));
    assert.equal(reauthUrl.searchParams.get('prompt'), 'consent');
  });

  it('marks signedInOnly and blocks inference when chatgpt.tokens.use.direct scope is omitted', async () => {
    const started = await startChatGptOAuth();
    const authUrl = new URL(started.authUrl);
    const redirectUri = authUrl.searchParams.get('redirect_uri') || '';
    const state = authUrl.searchParams.get('state') || '';
    const nonce = authUrl.searchParams.get('nonce') || '';
    const issuedClientId = 'oaiapp_id_only';

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('http://127.0.0.1:')) return originalFetch(input, init);
      if (url === 'https://auth.openai.com/.well-known/jwks.json') {
        return new Response(JSON.stringify({ keys: [publicJwk] }), { status: 200 });
      }
      if (url === 'https://auth.openai.com/api/accounts/oauth/token') {
        const idToken = signTestIdToken({
          iss: 'https://auth.openai.com',
          aud: issuedClientId,
          sub: 'user_sub_002',
          email: 'idonly@example.com',
          nonce,
          exp: Math.floor(Date.now() / 1000) + 3600,
        });
        return new Response(
          JSON.stringify({
            access_token: 'at_id_only',
            refresh_token: 'rt_id_only',
            id_token: idToken,
            expires_in: 3600,
            scope: 'openid profile email offline_access',
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    await originalFetch(
      `${redirectUri}?code=code_only&state=${encodeURIComponent(state)}&client_id=${issuedClientId}`
    );
    const status = getChatGptAuthStatusSync();
    assert.equal(status.connected, false);
    assert.equal(status.signedInOnly, true);
    await assert.rejects(() => getValidChatGptAccessToken(), /未开启订阅额度授权/);
  });

  it('serializes concurrent refresh requests, rotates refresh token, and clears on invalid_grant', async () => {
    const store = await loadChatGptAuthStore();
    store.activeAccountKey = 'oaiapp_refresh';
    store.accounts.oaiapp_refresh = {
      client_id: 'oaiapp_refresh',
      subject: 'sub_ref',
      email: 'ref@example.com',
      issuer: 'https://auth.openai.com',
      access_token: 'at_expired',
      refresh_token: 'rt_v1',
      expires_at: Date.now() - 10_000,
      scopes: ['openid', 'offline_access', PLAN_USAGE_SCOPE],
      saved_at: new Date().toISOString(),
    };
    await saveChatGptAuthStore(store);

    let refreshCalls = 0;
    let lastBody = '';
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      refreshCalls += 1;
      lastBody = String(init?.body || '');
      await new Promise((r) => setTimeout(r, 20));
      return new Response(
        JSON.stringify({
          access_token: 'at_v2',
          refresh_token: 'rt_v2',
          expires_in: 3600,
          scope: `openid offline_access ${PLAN_USAGE_SCOPE}`,
        }),
        { status: 200 }
      );
    }) as typeof fetch;

    const [r1, r2] = await Promise.all([
      getValidChatGptAccessToken(),
      getValidChatGptAccessToken(),
    ]);
    assert.equal(refreshCalls, 1);
    assert.equal(r1.accessToken, 'at_v2');
    assert.equal(r2.accessToken, 'at_v2');
    assert.ok(lastBody.includes('grant_type=refresh_token'));
    assert.ok(!lastBody.includes('scope='));

    // Terminal refresh error clears tokens while keeping account record
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })) as typeof fetch;
    await assert.rejects(() => getValidChatGptAccessToken(true), /已过期或被断开/);
    assert.equal(getChatGptAuthStatusSync().connected, false);
    assert.equal(getChatGptAuthStatusSync().accounts.length, 1);
  });

  it('revokes refresh token on signOut while preserving host/client mapping', async () => {
    const store = await loadChatGptAuthStore();
    store.activeAccountKey = 'oaiapp_signout';
    store.accounts.oaiapp_signout = {
      client_id: 'oaiapp_signout',
      subject: 'sub_so',
      email: 'so@example.com',
      issuer: 'https://auth.openai.com',
      access_token: 'at_so',
      refresh_token: 'rt_so',
      expires_at: Date.now() + 3600_000,
      scopes: [PLAN_USAGE_SCOPE],
      saved_at: new Date().toISOString(),
    };
    await saveChatGptAuthStore(store);

    let revokedBody = '';
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('openid-configuration')) {
        return new Response(
          JSON.stringify({
            revocation_endpoint: 'https://auth.openai.com/api/accounts/oauth/revoke',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/revoke')) {
        revokedBody = String(init?.body || '');
        return new Response(null, { status: 200 });
      }
      throw new Error(`Unexpected URL ${url}`);
    }) as typeof fetch;

    const out = await signOutChatGptAccount();
    assert.equal(out.remoteRevoked, true);
    assert.equal(out.status.connected, false);
    assert.ok(revokedBody.includes('token=rt_so'));
    assert.ok(revokedBody.includes('client_id=oaiapp_signout'));
  });
});

describe('ChatGPT Responses API SSE, models & textLlmClient dispatch', () => {
  beforeEach(async () => {
    const store = await loadChatGptAuthStore();
    store.activeAccountKey = 'oaiapp_live';
    store.accounts.oaiapp_live = {
      client_id: 'oaiapp_live',
      subject: 'sub_live',
      email: 'live@example.com',
      issuer: 'https://auth.openai.com',
      access_token: 'at_live_token',
      refresh_token: 'rt_live_token',
      expires_at: Date.now() + 3600_000,
      scopes: ['openid', 'offline_access', PLAN_USAGE_SCOPE],
      saved_at: new Date().toISOString(),
    };
    await saveChatGptAuthStore(store);
    await saveConfig({ textLlmProvider: 'chatgpt-plan', chatgptPlanModel: 'gpt-6.2-sol' });
  });

  it('filters visible models and streams Responses API with store:false, stream:true, instructions, and strict schema', async () => {
    let capturedBody: Record<string, unknown> | null = null;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://api.openai.com/v1/models') {
        return new Response(
          JSON.stringify({
            models: [
              { slug: 'gpt-6.2-sol', display_name: 'GPT-6.2 Sol', visibility: 'list' },
              { slug: 'hidden-internal', display_name: 'Hidden', visibility: 'hide' },
              { slug: 'gpt-6.1-luna', display_name: 'GPT-6.1 Luna', visibility: 'list' },
            ],
          }),
          { status: 200 }
        );
      }
      if (url === 'https://api.openai.com/v1/responses') {
        capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        return makeSseResponse([
          { type: 'response.output_text.delta', delta: '{"ok":' },
          { type: 'response.output_text.delta', delta: 'true}' },
          {
            type: 'response.completed',
            response: {
              usage: {
                input_tokens: 1200,
                output_tokens: 340,
                input_tokens_details: { cached_tokens: 800 },
              },
            },
          },
        ]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const models = await listChatGptModels();
    assert.deepEqual(
      models.map((m) => m.slug),
      ['gpt-6.2-sol', 'gpt-6.1-luna']
    );

    const cfg = await (await import('./config.ts')).loadConfig();
    const target = resolveActiveTextLlmConfig(cfg);
    assert.equal(target.provider, 'chatgpt-plan');
    const res = await callOpenAiCompatibleChat({
      provider: 'chatgpt-plan',
      baseUrl: target.baseUrl,
      apiKey: '',
      model: 'gpt-6.2-sol',
      systemInstruction: '你是中文播客编辑',
      input: '整理这段稿件',
      jsonSchema: {
        type: 'object',
        properties: { ok: { type: 'boolean' }, note: { type: 'string' } },
        required: ['ok'],
      },
    });
    assert.equal(res.text, '{"ok":true}');
    assert.equal(res.provider, 'chatgpt-plan');
    assert.equal(res.inputTokens, 1200);
    assert.equal(res.outputTokens, 340);
    assert.equal(res.cachedTokens, 800);

    assert.ok(capturedBody);
    assert.equal((capturedBody as Record<string, unknown>).store, false);
    assert.equal((capturedBody as Record<string, unknown>).stream, true);
    assert.equal((capturedBody as Record<string, unknown>).instructions, '你是中文播客编辑');
    assert.equal((capturedBody as Record<string, unknown>).max_output_tokens, undefined);
    assert.equal((capturedBody as Record<string, unknown>).temperature, undefined);
    const textFmt = (capturedBody as { text?: { format?: { schema?: Record<string, unknown> } } })
      .text?.format;
    assert.equal(textFmt?.schema?.additionalProperties, false);
  });

  it('surfaces subscription_sharing_usage_limit_exceeded immediately without retry and routes API endpoints cleanly', async () => {
    let calls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://api.openai.com/v1/models') {
        return new Response(
          JSON.stringify({
            models: [{ slug: 'gpt-6.2-sol', display_name: 'GPT-6.2 Sol', visibility: 'list' }],
          }),
          { status: 200 }
        );
      }
      if (url === 'https://api.openai.com/v1/responses') {
        calls += 1;
        return makeSseResponse([
          {
            type: 'response.failed',
            response: {
              error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'Limit hit' },
            },
          },
        ]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    await assert.rejects(
      () =>
        callChatGptResponses({
          model: 'gpt-6.2-sol',
          systemInstruction: 'sys',
          input: 'hi',
          maxRetries: 2,
        }),
      /用量上限/
    );
    assert.equal(calls, 1);

    const testOut = await testChatGptPlanConnection('gpt-6.2-sol');
    assert.equal(testOut.ok, false);
    assert.equal(testOut.usageLimitExceeded, true);

    // Usage billing for chatgpt-plan records 0 USD / CNY
    const cost = calculateUsageCost({
      provider: 'chatgpt-plan',
      keyTier: 'paid',
      model: 'gpt-6.2-sol',
      inputTokens: 100_000,
      outputTokens: 20_000,
    });
    assert.equal(cost.estimatedCostCny, 0);

    // HTTP route auto-selects first visible model when config model is blank
    await saveConfig({ chatgptPlanModel: '' });
    const { app } = createApp();
    const modelsRes = await app.request('/api/chatgpt/models');
    assert.equal(modelsRes.status, 200);
    const modelsJson = (await modelsRes.json()) as { selectedModel: string; models: unknown[] };
    assert.equal(modelsJson.selectedModel, 'gpt-6.2-sol');
    assert.equal(modelsJson.models.length, 1);
  });
});
