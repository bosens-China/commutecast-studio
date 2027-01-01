import {
  getChatGptAuthStatusSync,
  hasLiveTokens,
  loadChatGptAuthStore,
  OPENAI_API_RESOURCE,
  OPENAI_AUTH_ISSUER,
  OPENAI_OPENID_CONFIG_URL,
  OPENAI_TOKEN_URL,
  parseScopes,
  PLAN_USAGE_SCOPE,
  type PublicChatGptAuthStatus,
  saveChatGptAuthStore,
} from './chatgptAuthStore.ts';

const REFRESH_LEEWAY_MS = 5 * 60_000;
const OAUTH_HTTP_TIMEOUT_MS = 20_000;
const TERMINAL_REFRESH_ERRORS = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
]);

const refreshInFlight = new Map<string, Promise<string>>();
let cachedRevocationUrl: string | null = null;

export async function selectChatGptAccount(clientId: string): Promise<PublicChatGptAuthStatus> {
  const store = await loadChatGptAuthStore();
  if (!Object.hasOwn(store.accounts, clientId)) throw new Error('未找到对应的已保存 ChatGPT 账号');
  store.activeAccountKey = clientId;
  await saveChatGptAuthStore(store);
  return getChatGptAuthStatusSync();
}

async function resolveRevocationEndpoint(): Promise<string> {
  if (cachedRevocationUrl) return cachedRevocationUrl;
  try {
    const res = await fetch(OPENAI_OPENID_CONFIG_URL, {
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const meta = (await res.json()) as { revocation_endpoint?: string };
      if (
        typeof meta.revocation_endpoint === 'string' &&
        meta.revocation_endpoint.startsWith('https://')
      ) {
        cachedRevocationUrl = meta.revocation_endpoint;
        return cachedRevocationUrl;
      }
    }
  } catch {
    // Fallback to standard OpenAI revocation endpoint
  }
  return `${OPENAI_AUTH_ISSUER}/api/accounts/oauth/revoke`;
}

export async function signOutChatGptAccount(
  clientId?: string
): Promise<{ status: PublicChatGptAuthStatus; remoteRevoked: boolean }> {
  const snapshot = await loadChatGptAuthStore();
  const targetId = clientId || snapshot.activeAccountKey;
  const snapAcc =
    targetId && Object.hasOwn(snapshot.accounts, targetId)
      ? snapshot.accounts[targetId]
      : undefined;
  const revokeToken = snapAcc?.refresh_token;
  const revokeClientId = snapAcc?.client_id;
  let remoteRevoked = true;
  if (revokeToken && revokeClientId) {
    const endpoint = await resolveRevocationEndpoint();
    remoteRevoked = false;
    for (let i = 0; i < 2; i += 1) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            token: revokeToken,
            token_type_hint: 'refresh_token',
            client_id: revokeClientId,
          }).toString(),
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) {
          remoteRevoked = true;
          break;
        }
        if (res.status < 500) break;
      } catch {
        // retry once on transient network error
      }
      await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }
  if (targetId && snapAcc) {
    const latest = await loadChatGptAuthStore();
    const acc = Object.hasOwn(latest.accounts, targetId) ? latest.accounts[targetId] : undefined;
    if (acc && (!revokeToken || !acc.refresh_token || acc.refresh_token === revokeToken)) {
      delete acc.access_token;
      delete acc.refresh_token;
      delete acc.id_token;
      delete acc.expires_at;
      acc.scopes = [];
      await saveChatGptAuthStore(latest);
    }
  }
  return { status: getChatGptAuthStatusSync(), remoteRevoked };
}

export async function removeChatGptAccount(clientId: string): Promise<PublicChatGptAuthStatus> {
  await signOutChatGptAccount(clientId);
  const store = await loadChatGptAuthStore();
  delete store.accounts[clientId];
  if (store.activeAccountKey === clientId) {
    store.activeAccountKey = Object.keys(store.accounts)[0];
  }
  await saveChatGptAuthStore(store);
  return getChatGptAuthStatusSync();
}

async function performRefresh(clientId: string): Promise<string> {
  const snapshot = await loadChatGptAuthStore();
  const snapAcc = Object.hasOwn(snapshot.accounts, clientId)
    ? snapshot.accounts[clientId]
    : undefined;
  const usedRefreshToken = snapAcc?.refresh_token;
  if (!snapAcc || !usedRefreshToken) {
    throw new Error(
      'ChatGPT 登录已失效，请前往「设置 → 凭证与用量」重新点击 Continue with ChatGPT。'
    );
  }
  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: snapAcc.client_id,
    refresh_token: usedRefreshToken,
    resource: OPENAI_API_RESOURCE,
  });
  const res = await fetch(OPENAI_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    redirect: 'error',
    signal: AbortSignal.timeout(OAUTH_HTTP_TIMEOUT_MS),
  });
  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    id_token?: string;
    expires_in?: number;
    earliest_refresh_at?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  const latest = await loadChatGptAuthStore();
  const acc = Object.hasOwn(latest.accounts, clientId) ? latest.accounts[clientId] : undefined;
  if (!res.ok || !data.access_token) {
    const code = data.error || '';
    if (TERMINAL_REFRESH_ERRORS.has(code)) {
      if (acc && acc.refresh_token === usedRefreshToken) {
        delete acc.access_token;
        delete acc.refresh_token;
        delete acc.expires_at;
        acc.scopes = [];
        await saveChatGptAuthStore(latest);
      }
      throw new Error('ChatGPT 订阅授权已过期或被断开，请前往「设置 → 凭证与用量」重新登录。');
    }
    throw new Error(
      `刷新 ChatGPT 令牌失败（HTTP ${res.status}）：${data.error_description || code || '未知错误'}`
    );
  }
  if (!acc || acc.refresh_token !== usedRefreshToken) {
    throw new Error('ChatGPT 登录状态在刷新期间已变更，请重试。');
  }
  acc.access_token = data.access_token;
  if (data.refresh_token) acc.refresh_token = data.refresh_token;
  if (data.id_token) acc.id_token = data.id_token;
  if (typeof data.expires_in === 'number') acc.expires_at = Date.now() + data.expires_in * 1000;
  if (typeof data.earliest_refresh_at === 'number') {
    acc.earliest_refresh_at = data.earliest_refresh_at * 1000;
  }
  if (typeof data.scope === 'string') acc.scopes = parseScopes(data.scope);
  acc.saved_at = new Date().toISOString();
  await saveChatGptAuthStore(latest);
  if (!acc.scopes.includes(PLAN_USAGE_SCOPE)) {
    throw new Error('当前 ChatGPT 账号未授权订阅额度，请在「设置 → 凭证与用量」重新授权。');
  }
  return acc.access_token;
}

export async function getValidChatGptAccessToken(forceRefresh = false): Promise<{
  accessToken: string;
  clientId: string;
}> {
  const store = await loadChatGptAuthStore();
  const clientId = store.activeAccountKey || Object.keys(store.accounts)[0];
  const acc = clientId ? store.accounts[clientId] : undefined;
  if (!acc || !hasLiveTokens(acc)) {
    throw new Error(
      '尚未连接 ChatGPT 订阅，请前往「设置 → 密钥与用量」点击 Continue with ChatGPT。'
    );
  }
  if (!acc.scopes.includes(PLAN_USAGE_SCOPE)) {
    throw new Error('已登录 ChatGPT 但未开启订阅额度授权，请在「设置 → 密钥与用量」重新授权。');
  }
  const needsRefresh =
    forceRefresh ||
    !acc.access_token ||
    (acc.expires_at !== undefined && acc.expires_at - Date.now() < REFRESH_LEEWAY_MS);
  if (!needsRefresh && acc.access_token) {
    return { accessToken: acc.access_token, clientId: acc.client_id };
  }
  let inFlight = refreshInFlight.get(acc.client_id);
  if (!inFlight) {
    inFlight = performRefresh(acc.client_id).finally(() => {
      refreshInFlight.delete(acc.client_id);
    });
    refreshInFlight.set(acc.client_id, inFlight);
  }
  return { accessToken: await inFlight, clientId: acc.client_id };
}
