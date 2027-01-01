import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import { ensureAppDirs, getChatGptAuthFilePath } from './appPaths.ts';

export const OPENAI_AUTH_ISSUER = 'https://auth.openai.com';
export const OPENAI_AUTHORIZE_URL = `${OPENAI_AUTH_ISSUER}/api/accounts/authorize`;
export const OPENAI_TOKEN_URL = `${OPENAI_AUTH_ISSUER}/api/accounts/oauth/token`;
export const OPENAI_OPENID_CONFIG_URL = `${OPENAI_AUTH_ISSUER}/.well-known/openid-configuration`;
const OPENAI_JWKS_URL = `${OPENAI_AUTH_ISSUER}/.well-known/jwks.json`;
export const OPENAI_API_RESOURCE = 'https://api.openai.com/v1';
export const CHATGPT_USAGE_SETTINGS_URL = 'https://chatgpt.com/settings/usage';
export const DYNAMIC_AGENT_CLIENT_ID = 'dynamic_agent_client';
export const AGENT_NAME_HINT = 'EarFlow';
export const PLAN_USAGE_SCOPE = 'chatgpt.tokens.use.direct';
export const SIWC_SCOPES = `openid profile email offline_access resource.invoke ${PLAN_USAGE_SCOPE}`;

const OAUTH_HTTP_TIMEOUT_MS = 20_000;
const CLOCK_SKEW_SEC = 60;

export interface ChatGptAccountRecord {
  client_id: string;
  subject: string;
  email?: string;
  name?: string;
  issuer: string;
  id_token?: string;
  access_token?: string;
  refresh_token?: string;
  token_type?: string;
  expires_at?: number;
  earliest_refresh_at?: number;
  scopes: string[];
  saved_at: string;
}

export interface ChatGptAuthStore {
  ext_agent_host_id: string;
  activeAccountKey?: string;
  accounts: Record<string, ChatGptAccountRecord>;
}

interface PublicChatGptAccount {
  clientId: string;
  email?: string;
  name?: string;
  label: string;
  connected: boolean;
  signedInOnly: boolean;
  hasPlanUsage: boolean;
  active: boolean;
  savedAt: string;
}

export interface PublicChatGptAuthStatus {
  connected: boolean;
  signedInOnly: boolean;
  activeClientId?: string;
  activeEmail?: string;
  activeLabel?: string;
  accounts: PublicChatGptAccount[];
  usageSettingsUrl: string;
}

interface JwkEntry {
  kid?: string;
  kty: string;
  alg?: string;
  [key: string]: unknown;
}

let cachedJwks: { fetchedAt: number; keys: JwkEntry[] } | null = null;

export function base64UrlEncode(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str: string): Buffer {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = base64UrlEncode(crypto.randomBytes(32));
  const challenge = base64UrlEncode(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

export function parseScopes(scopeRaw: unknown): string[] {
  if (typeof scopeRaw !== 'string') return [];
  return Array.from(new Set(scopeRaw.split(/\s+/).filter(Boolean)));
}

export function hasLiveTokens(acc: ChatGptAccountRecord): boolean {
  return Boolean(acc.access_token || acc.refresh_token);
}

function formatAccountLabel(acc: ChatGptAccountRecord, all: ChatGptAccountRecord[]): string {
  const base = acc.email || acc.name || acc.subject.slice(0, 12);
  const duplicates = acc.email ? all.filter((item) => item.email === acc.email).length : 0;
  return duplicates > 1 ? `${base} (${acc.client_id.slice(-6)})` : base;
}

function readChatGptAuthStoreSync(): ChatGptAuthStore | null {
  try {
    const raw = fsSync.readFileSync(getChatGptAuthFilePath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<ChatGptAuthStore>;
    if (!parsed || typeof parsed.ext_agent_host_id !== 'string' || !parsed.ext_agent_host_id) {
      return null;
    }
    const rawAccounts =
      parsed.accounts && typeof parsed.accounts === 'object' && !Array.isArray(parsed.accounts)
        ? parsed.accounts
        : {};
    const safeAccounts: Record<string, ChatGptAccountRecord> = {};
    for (const [k, v] of Object.entries(rawAccounts)) {
      if (v && typeof v === 'object' && typeof v.client_id === 'string') {
        safeAccounts[k] = {
          ...v,
          scopes: Array.isArray(v.scopes) ? v.scopes : [],
        };
      }
    }
    return {
      ext_agent_host_id: parsed.ext_agent_host_id,
      activeAccountKey:
        typeof parsed.activeAccountKey === 'string' ? parsed.activeAccountKey : undefined,
      accounts: safeAccounts,
    };
  } catch {
    return null;
  }
}

export async function loadChatGptAuthStore(): Promise<ChatGptAuthStore> {
  const existing = readChatGptAuthStoreSync();
  if (existing) return existing;
  const fresh: ChatGptAuthStore = {
    ext_agent_host_id: `urn:uuid:${crypto.randomUUID()}`,
    accounts: {},
  };
  await saveChatGptAuthStore(fresh);
  return fresh;
}

export async function saveChatGptAuthStore(store: ChatGptAuthStore): Promise<void> {
  await ensureAppDirs();
  const filePath = getChatGptAuthFilePath();
  const tmpPath = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    await fs.writeFile(tmpPath, `${JSON.stringify(store, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    await fs.chmod(tmpPath, 0o600).catch(() => undefined);
    await fs.rename(tmpPath, filePath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => undefined);
    throw err;
  }
}

export function getChatGptAuthStatusSync(): PublicChatGptAuthStatus {
  const store = readChatGptAuthStoreSync();
  if (!store) {
    return {
      connected: false,
      signedInOnly: false,
      accounts: [],
      usageSettingsUrl: CHATGPT_USAGE_SETTINGS_URL,
    };
  }
  const records = Object.values(store.accounts).sort((a, b) =>
    (b.saved_at || '').localeCompare(a.saved_at || '')
  );
  const activeKey =
    store.activeAccountKey && store.accounts[store.activeAccountKey]
      ? store.activeAccountKey
      : records[0]?.client_id;
  const accounts: PublicChatGptAccount[] = records.map((acc) => {
    const live = hasLiveTokens(acc);
    const hasPlanUsage = live && acc.scopes.includes(PLAN_USAGE_SCOPE);
    return {
      clientId: acc.client_id,
      email: acc.email,
      name: acc.name,
      label: formatAccountLabel(acc, records),
      connected: hasPlanUsage,
      signedInOnly: live && !hasPlanUsage,
      hasPlanUsage,
      active: acc.client_id === activeKey,
      savedAt: acc.saved_at,
    };
  });
  const active = accounts.find((a) => a.active);
  return {
    connected: Boolean(active?.connected),
    signedInOnly: Boolean(active?.signedInOnly),
    activeClientId: active?.clientId,
    activeEmail: active?.email,
    activeLabel: active?.label,
    accounts,
    usageSettingsUrl: CHATGPT_USAGE_SETTINGS_URL,
  };
}

export function hasActiveChatGptPlanGrantSync(): boolean {
  return getChatGptAuthStatusSync().connected;
}

export function resetChatGptJwksCache(): void {
  cachedJwks = null;
}

async function fetchJwks(forceRefresh = false): Promise<JwkEntry[]> {
  if (!forceRefresh && cachedJwks && Date.now() - cachedJwks.fetchedAt < 30 * 60_000) {
    return cachedJwks.keys;
  }
  const res = await fetch(OPENAI_JWKS_URL, {
    redirect: 'error',
    signal: AbortSignal.timeout(OAUTH_HTTP_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`拉取 OpenAI JWKS 公钥失败（HTTP ${res.status}）`);
  const data = (await res.json()) as { keys?: JwkEntry[] };
  if (!Array.isArray(data.keys) || data.keys.length === 0) {
    throw new Error('OpenAI JWKS 返回空密钥列表');
  }
  cachedJwks = { fetchedAt: Date.now(), keys: data.keys };
  return data.keys;
}

export async function verifyOpenAiIdToken(
  idToken: string,
  expectedClientId: string,
  expectedNonce: string
): Promise<{ sub: string; email?: string; name?: string }> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('OpenAI ID Token 格式无效');
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as {
    iss?: string;
    aud?: string | string[];
    exp?: number;
    nbf?: number;
    nonce?: string;
    sub?: string;
    email?: string;
    name?: string;
  };

  if (payload.iss !== OPENAI_AUTH_ISSUER) throw new Error('ID Token issuer 不匹配');
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.includes(expectedClientId)) throw new Error('ID Token audience 与客户端不匹配');
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp + CLOCK_SKEW_SEC < nowSec) {
    throw new Error('ID Token 已过期');
  }
  if (typeof payload.nbf === 'number' && payload.nbf - CLOCK_SKEW_SEC > nowSec) {
    throw new Error('ID Token 尚未生效');
  }
  if (payload.nonce !== expectedNonce) throw new Error('ID Token nonce 校验失败');
  if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('ID Token 缺少 sub 身份');

  let keys = await fetchJwks(false);
  let jwk = keys.find((k) => (!header.kid || k.kid === header.kid) && k.kty);
  if (!jwk) {
    keys = await fetchJwks(true);
    jwk = keys.find((k) => (!header.kid || k.kid === header.kid) && k.kty);
  }
  if (!jwk) throw new Error('未找到匹配的 OpenAI JWKS 公钥');

  const keyObj = crypto.createPublicKey({ key: jwk as crypto.JsonWebKey, format: 'jwk' });
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
  const signature = base64UrlDecode(sigB64);
  const alg = header.alg || 'RS256';
  let ok = false;
  if (alg === 'RS256' || alg === 'RS384' || alg === 'RS512') {
    ok = crypto.verify(`RSA-SHA${alg.slice(2)}`, signingInput, keyObj, signature);
  } else if (alg === 'PS256' || alg === 'PS384' || alg === 'PS512') {
    ok = crypto.verify(
      `sha${alg.slice(2)}`,
      signingInput,
      {
        key: keyObj,
        padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
        saltLength: crypto.constants.RSA_PSS_SALTLEN_DIGEST,
      },
      signature
    );
  } else if (alg === 'ES256' || alg === 'ES384' || alg === 'ES512') {
    ok = crypto.verify(
      `sha${alg.slice(2)}`,
      signingInput,
      { key: keyObj, dsaEncoding: 'ieee-p1363' },
      signature
    );
  } else {
    throw new Error(`不支持的 ID Token 签名算法：${alg}`);
  }
  if (!ok) throw new Error('OpenAI ID Token 签名校验失败');

  return {
    sub: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    name: typeof payload.name === 'string' ? payload.name : undefined,
  };
}
