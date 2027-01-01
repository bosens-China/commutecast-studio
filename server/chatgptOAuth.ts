import crypto from 'node:crypto';
import http from 'node:http';
import {
  AGENT_NAME_HINT,
  base64UrlEncode,
  createPkcePair,
  DYNAMIC_AGENT_CLIENT_ID,
  getChatGptAuthStatusSync,
  loadChatGptAuthStore,
  OPENAI_API_RESOURCE,
  OPENAI_AUTH_ISSUER,
  OPENAI_AUTHORIZE_URL,
  OPENAI_TOKEN_URL,
  parseScopes,
  PLAN_USAGE_SCOPE,
  saveChatGptAuthStore,
  SIWC_SCOPES,
  verifyOpenAiIdToken,
} from './chatgptAuthStore.ts';
import { wsHub } from './ws.ts';

export {
  getValidChatGptAccessToken,
  removeChatGptAccount,
  selectChatGptAccount,
  signOutChatGptAccount,
} from './chatgptSession.ts';

const AUTH_ATTEMPT_TIMEOUT_MS = 5 * 60_000;
const OAUTH_HTTP_TIMEOUT_MS = 20_000;

export interface ChatGptAuthAttemptState {
  attemptId: string;
  status: 'pending' | 'completed' | 'declined' | 'error';
  message?: string;
  hasPlanUsage?: boolean;
  email?: string;
}

interface PendingAttempt {
  attemptId: string;
  authUrl: string;
  state: string;
  nonce: string;
  codeVerifier: string;
  redirectUri: string;
  requestedClientId: string;
  isNewRegistration: boolean;
  expectedSubject?: string;
  server: http.Server;
  timer: NodeJS.Timeout;
  consumed: boolean;
  result: ChatGptAuthAttemptState;
}

const pendingAttempts = new Map<string, PendingAttempt>();

function cleanupAttempt(attempt: PendingAttempt): void {
  clearTimeout(attempt.timer);
  attempt.server.close();
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderCallbackHtml(title: string, detail: string, ok: boolean): string {
  const accent = ok ? '#059669' : '#dc2626';
  const safeTitle = escapeHtml(title);
  const safeDetail = escapeHtml(detail);
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${safeTitle}</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#fafafa;color:#111;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}
.card{max-width:420px;background:#fff;border:1px solid #e5e7eb;border-radius:14px;padding:24px 28px;box-shadow:0 6px 24px rgba(0,0,0,.06)}
h1{font-size:18px;margin:0 0 8px;color:${accent}}p{font-size:14px;line-height:1.6;color:#4b5563;margin:0}</style></head>
<body><div class="card"><h1>${safeTitle}</h1><p>${safeDetail}</p></div>${
    ok ? '<script>setTimeout(()=>{try{window.close()}catch{}},1500)</script>' : ''
  }</body></html>`;
}

async function handleOAuthCallback(
  attempt: PendingAttempt,
  reqUrl: URL
): Promise<{ status: number; title: string; detail: string; ok: boolean }> {
  const returnedState = reqUrl.searchParams.get('state') || '';
  if (!returnedState || returnedState !== attempt.state) {
    attempt.result = {
      attemptId: attempt.attemptId,
      status: 'error',
      message: 'OAuth state 不匹配',
    };
    return {
      status: 400,
      title: '授权校验失败',
      detail: 'OAuth state 不匹配，请返回耳畔播客重试。',
      ok: false,
    };
  }

  const oauthError = reqUrl.searchParams.get('error');
  if (oauthError) {
    const desc = reqUrl.searchParams.get('error_description') || oauthError;
    attempt.result = {
      attemptId: attempt.attemptId,
      status: oauthError === 'access_denied' ? 'declined' : 'error',
      message: oauthError === 'access_denied' ? '你取消了 ChatGPT 授权。' : `授权失败：${desc}`,
    };
    wsHub.broadcast('chatgpt:auth', { ...getChatGptAuthStatusSync(), attempt: attempt.result });
    return {
      status: 200,
      title: '未完成授权',
      detail: attempt.result.message || '已取消授权。',
      ok: false,
    };
  }

  const code = reqUrl.searchParams.get('code') || '';
  const callbackClientId = reqUrl.searchParams.get('client_id') || '';
  if (!code) {
    attempt.result = {
      attemptId: attempt.attemptId,
      status: 'error',
      message: '回调缺少授权码（code）',
    };
    return { status: 400, title: '授权参数不完整', detail: '未收到授权码，请重试。', ok: false };
  }

  let issuedClientId = attempt.requestedClientId;
  if (attempt.isNewRegistration) {
    if (!callbackClientId || callbackClientId === DYNAMIC_AGENT_CLIENT_ID) {
      attempt.result = {
        attemptId: attempt.attemptId,
        status: 'error',
        message: '动态注册未返回有效 client_id，请重新登录。',
      };
      return { status: 400, title: '注册未完成', detail: attempt.result.message!, ok: false };
    }
    issuedClientId = callbackClientId;
  } else if (callbackClientId && callbackClientId !== attempt.requestedClientId) {
    attempt.result = {
      attemptId: attempt.attemptId,
      status: 'error',
      message: '回调返回的 client_id 与原账号不匹配，已拒绝替换。',
    };
    return { status: 400, title: '账号校验失败', detail: attempt.result.message!, ok: false };
  }

  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: issuedClientId,
    code,
    code_verifier: attempt.codeVerifier,
    redirect_uri: attempt.redirectUri,
    resource: OPENAI_API_RESOURCE,
  });
  const tokenRes = await fetch(OPENAI_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    redirect: 'error',
    signal: AbortSignal.timeout(OAUTH_HTTP_TIMEOUT_MS),
  });
  const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    id_token?: string;
    token_type?: string;
    expires_in?: number;
    earliest_refresh_at?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  if (!tokenRes.ok || !tokenJson.access_token || !tokenJson.id_token) {
    const msg = tokenJson.error_description || tokenJson.error || `HTTP ${tokenRes.status}`;
    attempt.result = {
      attemptId: attempt.attemptId,
      status: 'error',
      message: `换取令牌失败：${msg}`,
    };
    wsHub.broadcast('chatgpt:auth', { ...getChatGptAuthStatusSync(), attempt: attempt.result });
    return { status: 400, title: '登录失败', detail: attempt.result.message!, ok: false };
  }

  const identity = await verifyOpenAiIdToken(tokenJson.id_token, issuedClientId, attempt.nonce);
  if (attempt.expectedSubject && identity.sub !== attempt.expectedSubject) {
    attempt.result = {
      attemptId: attempt.attemptId,
      status: 'error',
      message: '登录账号与选中的已保存账号不一致，已拒绝覆盖凭证。',
    };
    wsHub.broadcast('chatgpt:auth', { ...getChatGptAuthStatusSync(), attempt: attempt.result });
    return { status: 400, title: '账号不一致', detail: attempt.result.message!, ok: false };
  }

  const scopes = parseScopes(tokenJson.scope);
  const hasPlanUsage = scopes.includes(PLAN_USAGE_SCOPE);
  const store = await loadChatGptAuthStore();
  const expiresInSec = typeof tokenJson.expires_in === 'number' ? tokenJson.expires_in : 3600;
  store.accounts[issuedClientId] = {
    client_id: issuedClientId,
    subject: identity.sub,
    email: identity.email,
    name: identity.name,
    issuer: OPENAI_AUTH_ISSUER,
    id_token: tokenJson.id_token,
    access_token: tokenJson.access_token,
    refresh_token: tokenJson.refresh_token,
    token_type: tokenJson.token_type || 'Bearer',
    expires_at: Date.now() + expiresInSec * 1000,
    earliest_refresh_at:
      typeof tokenJson.earliest_refresh_at === 'number'
        ? tokenJson.earliest_refresh_at * 1000
        : undefined,
    scopes,
    saved_at: new Date().toISOString(),
  };
  store.activeAccountKey = issuedClientId;
  await saveChatGptAuthStore(store);

  attempt.result = {
    attemptId: attempt.attemptId,
    status: 'completed',
    hasPlanUsage,
    email: identity.email,
    message: hasPlanUsage
      ? '已连接 ChatGPT 订阅额度，可直接开始改写。'
      : '已登录 ChatGPT，但未授予订阅额度权限，可在设置中重新授权。',
  };
  wsHub.broadcast('chatgpt:auth', { ...getChatGptAuthStatusSync(), attempt: attempt.result });
  return {
    status: 200,
    title: hasPlanUsage ? 'ChatGPT 订阅已连接' : '已登录（未授权订阅额度）',
    detail: `${attempt.result.message} 你可以关闭此标签页返回耳畔播客。`,
    ok: hasPlanUsage,
  };
}

export async function startChatGptOAuth(options?: {
  attemptId?: string;
  clientId?: string;
  forceConsent?: boolean;
}): Promise<{ attemptId: string; authUrl: string }> {
  const requestedAttemptId =
    options?.attemptId && /^[a-zA-Z0-9_-]{8,64}$/.test(options.attemptId)
      ? options.attemptId
      : undefined;
  if (requestedAttemptId) {
    const existing = pendingAttempts.get(requestedAttemptId);
    if (existing && existing.result.status === 'pending') {
      return { attemptId: existing.attemptId, authUrl: existing.authUrl };
    }
  }
  const store = await loadChatGptAuthStore();
  const existingAccount = options?.clientId ? store.accounts[options.clientId] : undefined;
  const isNewRegistration = !existingAccount;
  const requestedClientId = existingAccount ? existingAccount.client_id : DYNAMIC_AGENT_CLIENT_ID;
  const { verifier, challenge } = createPkcePair();
  const state = base64UrlEncode(crypto.randomBytes(24));
  const nonce = base64UrlEncode(crypto.randomBytes(24));
  const attemptId = requestedAttemptId || crypto.randomUUID();

  let pendingRef: PendingAttempt | null = null;
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (req.method !== 'GET' || reqUrl.pathname !== '/auth/callback' || !pendingRef) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const activeAttempt = pendingRef;
    const returnedState = reqUrl.searchParams.get('state') || '';
    if (!returnedState || returnedState !== activeAttempt.state) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        renderCallbackHtml('授权校验失败', 'OAuth state 不匹配，请返回耳畔播客重试。', false)
      );
      return;
    }
    if (activeAttempt.consumed) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderCallbackHtml('授权已处理', '本次登录回调已处理完成，可关闭当前标签页。', true));
      return;
    }
    activeAttempt.consumed = true;
    void handleOAuthCallback(activeAttempt, reqUrl)
      .then((out) => {
        res.writeHead(out.status, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderCallbackHtml(out.title, out.detail, out.ok));
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : '授权回调处理失败';
        activeAttempt.result = { attemptId, status: 'error', message: msg };
        wsHub.broadcast('chatgpt:auth', {
          ...getChatGptAuthStatusSync(),
          attempt: activeAttempt.result,
        });
        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderCallbackHtml('授权失败', msg, false));
      })
      .finally(() => {
        cleanupAttempt(activeAttempt);
      });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  server.unref();
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  if (!port) {
    server.close();
    throw new Error('无法启动本地 OAuth 回调监听端口');
  }
  const redirectUri = `http://127.0.0.1:${port}/auth/callback`;

  const timer = setTimeout(() => {
    if (pendingRef && pendingRef.result.status === 'pending') {
      pendingRef.result = { attemptId, status: 'error', message: '授权等待超时，请重试。' };
      cleanupAttempt(pendingRef);
    }
  }, AUTH_ATTEMPT_TIMEOUT_MS);
  timer.unref();

  const params = new URLSearchParams({
    client_id: requestedClientId,
    ext_agent_host_id: store.ext_agent_host_id,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: SIWC_SCOPES,
    resource: OPENAI_API_RESOURCE,
    state,
    nonce,
    code_challenge_method: 'S256',
    code_challenge: challenge,
  });
  if (isNewRegistration) {
    params.set('agent_name_hint', AGENT_NAME_HINT);
  } else {
    if (existingAccount.id_token) params.set('id_token_hint', existingAccount.id_token);
    if (existingAccount.email) params.set('login_hint', existingAccount.email);
    if (options?.forceConsent) params.set('prompt', 'consent');
  }
  const authUrl = `${OPENAI_AUTHORIZE_URL}?${params.toString()}`;

  pendingRef = {
    attemptId,
    authUrl,
    state,
    nonce,
    codeVerifier: verifier,
    redirectUri,
    requestedClientId,
    isNewRegistration,
    expectedSubject: existingAccount?.subject,
    server,
    timer,
    consumed: false,
    result: { attemptId, status: 'pending' },
  };
  pendingAttempts.set(attemptId, pendingRef);
  if (pendingAttempts.size > 10) {
    const oldestKey = pendingAttempts.keys().next().value;
    if (oldestKey && oldestKey !== attemptId) {
      const oldest = pendingAttempts.get(oldestKey);
      if (oldest) cleanupAttempt(oldest);
      pendingAttempts.delete(oldestKey);
    }
  }
  return { attemptId, authUrl };
}

export function getChatGptAuthAttempt(attemptId: string): ChatGptAuthAttemptState | null {
  return pendingAttempts.get(attemptId)?.result ?? null;
}
