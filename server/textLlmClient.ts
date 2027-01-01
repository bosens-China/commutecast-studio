import net from 'node:net';
import { hasActiveChatGptPlanGrantSync } from './chatgptAuthStore.ts';
import { callChatGptResponses } from './chatgptResponses.ts';
import { normalizeOpenAiStrictSchema } from './chatgptSse.ts';
import { isPrivateIpv4, isPrivateIpv6, resolvesToSafePublicIps } from './covers.ts';
import type { AppConfig, TextLlmProvider } from './types.ts';
import { wsHub } from './ws.ts';

export const DEFAULT_QWEN_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
export const DEFAULT_QWEN_MODEL = 'qwen3.7-plus';

const REQUEST_TIMEOUT_MS = 180_000;
const TEST_TIMEOUT_MS = 12_000;
const DASHSCOPE_MAAS_HOST_REGEX = /^[a-z0-9-]+\.[a-z0-9-]+\.maas\.aliyuncs\.com$/;
const DASHSCOPE_ALLOWED_HOSTS = new Set(['dashscope.aliyuncs.com', 'dashscope-intl.aliyuncs.com']);

function estimateTokensFallback(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const cjk = (trimmed.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) ?? []).length;
  return Math.max(1, Math.ceil(cjk * 1.4 + (trimmed.length - cjk) / 4));
}

function classifyIpv4Host(ip: string): 'blocked' | 'local' | 'remote' {
  const p = ip.split('.').map((x) => Number.parseInt(x, 10));
  if (p.length !== 4 || p.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) return 'blocked';
  const [a, b, c] = p;
  if (a === 0 || (a === 169 && b === 254) || a >= 224 || (a === 192 && b === 0 && c === 0))
    return 'blocked';
  if (a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168))
    return 'local';
  return isPrivateIpv4(ip) ? 'blocked' : 'remote';
}

function classifyOpenAiCompatHost(host: string): 'blocked' | 'local' | 'remote' {
  if (!host || /^(0x[0-9a-f]+|\d+)$/i.test(host)) return 'blocked';
  if (host === 'localhost' || host.endsWith('.localhost')) return 'local';
  const ipVersion = net.isIP(host);
  if (ipVersion === 4) return classifyIpv4Host(host);
  if (ipVersion === 6) {
    if (host === '::' || /^fe[89ab]/.test(host) || /^ff/.test(host)) return 'blocked';
    if (host.startsWith('::ffff:')) {
      const tail = host.slice(7);
      return net.isIPv4(tail) ? classifyIpv4Host(tail) : 'blocked';
    }
    if (host === '::1' || /^(fc|fd)/.test(host)) return 'local';
    return isPrivateIpv6(host) ? 'blocked' : 'remote';
  }
  if (host.endsWith('.local') || host.endsWith('.internal') || !host.includes('.'))
    return 'blocked';
  return 'remote';
}

export interface ValidatedBaseUrl {
  url: string;
  isLocalLan: boolean;
  needsDnsCheck: boolean;
}

/**
 * Validates text LLM provider Base URLs synchronously:
 * - `qwen`: strictly HTTPS on official DashScope / workspace MaaS hosts.
 * - `openai-compat`: no credentials, no trailing dot, no cloud metadata / link-local;
 *   `https://` required for remote hosts, `http://` allowed only on loopback / RFC1918 LAN.
 */
export function validateTextLlmBaseUrl(
  provider: 'qwen' | 'openai-compat',
  rawUrl: string
): ValidatedBaseUrl {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error(
      provider === 'qwen' ? '请填写千问 Base URL。' : '请填写自定义 OpenAI 兼容 Base URL。'
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Base URL 格式无效，请填写完整的 http(s):// 地址。');
  }
  if (parsed.username || parsed.password) throw new Error('Base URL 不允许包含内嵌凭据。');
  if (parsed.hostname.endsWith('.')) throw new Error('Base URL 主机名不允许以尾点结尾。');

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const url = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');

  if (provider === 'qwen') {
    if (parsed.protocol !== 'https:') throw new Error('千问 Base URL 必须使用 https:// 协议。');
    if (!DASHSCOPE_ALLOWED_HOSTS.has(host) && !DASHSCOPE_MAAS_HOST_REGEX.test(host)) {
      throw new Error(`千问 Base URL 仅允许阿里云百炼官方域名，已拒绝：${host}`);
    }
    return { url, isLocalLan: false, needsDnsCheck: false };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('自定义 OpenAI 兼容服务仅支持 https:// 或局域网 http:// 协议。');
  }
  const kind = classifyOpenAiCompatHost(host);
  if (kind === 'blocked') throw new Error(`已拒绝受限或元数据主机地址：${host}`);
  if (kind === 'remote' && parsed.protocol !== 'https:') {
    throw new Error('远程自定义服务必须使用 https://（仅本机与局域网允许 http://）。');
  }
  return { url, isLocalLan: kind === 'local', needsDnsCheck: kind === 'remote' && !net.isIP(host) };
}

export async function assertSafeTextLlmUrl(
  provider: 'qwen' | 'openai-compat',
  rawUrl: string
): Promise<ValidatedBaseUrl> {
  const validated = validateTextLlmBaseUrl(provider, rawUrl);
  if (validated.needsDnsCheck && !(await resolvesToSafePublicIps(validated.url))) {
    throw new Error('自定义 Base URL 域名解析到私有/内网 IP，已拦截（SSRF 防护）。');
  }
  return validated;
}

export function isTextLlmConfigured(config: AppConfig): boolean {
  if (config.textLlmProvider === 'qwen') {
    return Boolean(
      config.qwenApiKey?.trim() && config.qwenBaseUrl.trim() && config.qwenModel.trim()
    );
  }
  if (config.textLlmProvider === 'chatgpt-plan') {
    return hasActiveChatGptPlanGrantSync();
  }
  if (config.textLlmProvider === 'openai-compat') {
    return Boolean(
      config.openaiApiKey?.trim() && config.openaiBaseUrl.trim() && config.openaiModel.trim()
    );
  }
  const free =
    process.env.GEMINI_FREE_API_KEY?.trim() ||
    process.env.GEMINI_API_KEY?.trim() ||
    config.geminiFreeApiKey?.trim() ||
    config.geminiApiKey?.trim() ||
    '';
  const paid = process.env.GEMINI_PAID_API_KEY?.trim() || config.geminiPaidApiKey?.trim() || '';
  return config.geminiKeyPolicy === 'free-only' ? Boolean(free) : Boolean(free || paid);
}

export type ActiveTextLlmTarget =
  | { provider: 'gemini' }
  | {
      provider: 'qwen' | 'openai-compat' | 'chatgpt-plan';
      baseUrl: string;
      apiKey: string;
      model: string;
    };

export function resolveActiveTextLlmConfig(config: AppConfig): ActiveTextLlmTarget {
  if (config.textLlmProvider === 'qwen') {
    return {
      provider: 'qwen',
      baseUrl: config.qwenBaseUrl || DEFAULT_QWEN_BASE_URL,
      apiKey: config.qwenApiKey?.trim() || '',
      model: config.qwenModel.trim() || DEFAULT_QWEN_MODEL,
    };
  }
  if (config.textLlmProvider === 'chatgpt-plan') {
    return {
      provider: 'chatgpt-plan',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: config.chatgptPlanModel.trim(),
    };
  }
  if (config.textLlmProvider === 'openai-compat') {
    return {
      provider: 'openai-compat',
      baseUrl: config.openaiBaseUrl.trim(),
      apiKey: config.openaiApiKey?.trim() || '',
      model: config.openaiModel.trim(),
    };
  }
  return { provider: 'gemini' };
}

export function formatTextLlmLabel(provider: TextLlmProvider, model: string): string {
  if (provider === 'qwen') return `千问 ${model}`;
  if (provider === 'chatgpt-plan') return model ? `ChatGPT 订阅 · ${model}` : 'ChatGPT 订阅';
  if (provider === 'openai-compat') return `OpenAI 兼容 · ${model}`;
  return model;
}

export interface OpenAiCompatChatParams {
  provider: 'qwen' | 'openai-compat' | 'chatgpt-plan';
  baseUrl: string;
  apiKey: string;
  model: string;
  systemInstruction: string;
  input: string;
  jsonSchema?: Record<string, unknown>;
  maxTokens?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
  jobId?: string;
  label?: string;
}

export interface OpenAiCompatChatResult {
  text: string;
  provider: 'qwen' | 'openai-compat' | 'chatgpt-plan';
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

interface OpenAiChatResponse {
  choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
    completion_tokens_details?: { reasoning_tokens?: number };
  };
}

function parseChatResult(
  data: OpenAiChatResponse,
  params: OpenAiCompatChatParams,
  model: string,
  label: string
): OpenAiCompatChatResult {
  const raw = data.choices?.[0]?.message?.content;
  const text = (
    typeof raw === 'string'
      ? raw
      : Array.isArray(raw)
        ? raw.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('')
        : ''
  ).trim();
  if (!text) throw new Error(`${label} 未返回有效文本内容，请重试。`);
  const usage = data.usage;
  const finite = (n?: number) =>
    typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.round(n)) : undefined;
  const inputTokens =
    finite(usage?.prompt_tokens) ??
    estimateTokensFallback(`${params.systemInstruction}\n${params.input}`);
  const completionTokens = finite(usage?.completion_tokens) ?? estimateTokensFallback(text);
  const reasoningTokens = finite(usage?.completion_tokens_details?.reasoning_tokens) ?? 0;
  const cachedTokens = Math.min(
    inputTokens,
    finite(usage?.prompt_tokens_details?.cached_tokens) ?? 0
  );
  // OpenAI completion_tokens already includes reasoning_tokens; max avoids double-counting.
  return {
    text,
    provider: params.provider,
    model,
    inputTokens,
    outputTokens: Math.max(completionTokens, reasoningTokens),
    cachedTokens,
  };
}

export async function callOpenAiCompatibleChat(
  params: OpenAiCompatChatParams
): Promise<OpenAiCompatChatResult> {
  if (params.provider === 'chatgpt-plan') {
    return callChatGptResponses({
      model: params.model,
      systemInstruction: params.systemInstruction,
      input: params.input,
      jsonSchema: params.jsonSchema,
      maxRetries: params.maxRetries,
      baseDelayMs: params.baseDelayMs,
      timeoutMs: params.timeoutMs,
      jobId: params.jobId,
      label: params.label,
    });
  }
  const validated = await assertSafeTextLlmUrl(params.provider, params.baseUrl);
  const apiKey = params.apiKey.trim();
  const model = params.model.trim();
  if (!model) throw new Error('请先配置模型 ID（model）。');
  if (!apiKey) {
    throw new Error(
      `尚未配置${params.provider === 'qwen' ? '千问（DashScope）' : '自定义 OpenAI 兼容'} API Key，请前往「设置 → 密钥与用量」填写。`
    );
  }

  const endpoint = `${validated.url}/chat/completions`;
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` };
  const label = params.label || formatTextLlmLabel(params.provider, model);
  const [maxRetries, baseDelayMs, timeoutMs] = [
    params.maxRetries ?? 2,
    params.baseDelayMs ?? 1200,
    params.timeoutMs ?? REQUEST_TIMEOUT_MS,
  ];
  let formatMode: 'json_schema' | 'json_object' | 'none' = params.jsonSchema
    ? 'json_schema'
    : 'none';
  let retries = 0;

  while (true) {
    const body: Record<string, unknown> = {
      model,
      messages: [
        { role: 'system', content: params.systemInstruction },
        { role: 'user', content: params.input },
      ],
      ...(params.maxTokens !== undefined ? { max_tokens: params.maxTokens } : {}),
    };
    if (formatMode === 'json_schema' && params.jsonSchema) {
      body.response_format = {
        type: 'json_schema',
        json_schema: {
          name: 'response',
          strict: true,
          schema: normalizeOpenAiStrictSchema(params.jsonSchema),
        },
      };
    } else if (formatMode === 'json_object') {
      body.response_format = { type: 'json_object' };
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) {
      return parseChatResult((await res.json()) as OpenAiChatResponse, params, model, label);
    }

    const errText = await res.text().catch(() => '');
    if (
      res.status === 400 &&
      /json_schema|response_format|json_object|schema|additionalProperties/i.test(errText)
    ) {
      if (formatMode === 'json_schema' || formatMode === 'json_object') {
        formatMode = formatMode === 'json_schema' ? 'json_object' : 'none';
        continue;
      }
    }
    if ((res.status === 429 || res.status === 503) && retries < maxRetries) {
      const delayMs = baseDelayMs * 2 ** retries;
      retries += 1;
      if (params.jobId) {
        wsHub.emitProgress(params.jobId, {
          stage: 'retrying',
          progressPct: 0,
          message: `${label} 返回 HTTP ${res.status}，${(delayMs / 1000).toFixed(1)}s 后第 ${retries}/${maxRetries} 次重试...`,
          retryInMs: delayMs,
        });
      }
      await new Promise((r) => setTimeout(r, delayMs));
      continue;
    }
    const cleanErr = errText.replace(/\s+/g, ' ').trim();
    const snippet = (apiKey ? cleanErr.split(apiKey).join('***') : cleanErr).slice(0, 220);
    throw new Error(`${label} 请求失败（HTTP ${res.status}）${snippet ? `：${snippet}` : ''}`);
  }
}

export async function testOpenAiCompatibleConnection(params: {
  provider: 'qwen' | 'openai-compat';
  baseUrl: string;
  apiKey: string;
  model: string;
}): Promise<{ ok: boolean; message: string; latencyMs: number; model: string }> {
  const started = Date.now();
  const model = params.model.trim();
  const label = params.provider === 'qwen' ? '千问（百炼）' : '自定义 OpenAI 兼容服务';
  try {
    await callOpenAiCompatibleChat({
      ...params,
      model,
      systemInstruction: 'Connectivity test.',
      input: 'Reply OK',
      maxTokens: 16,
      maxRetries: 0,
      timeoutMs: TEST_TIMEOUT_MS,
      label,
    });
    return { ok: true, message: `${label} 鉴权与连通正常`, latencyMs: Date.now() - started, model };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : '网络异常';
    const safeKey = params.apiKey.trim();
    const message = safeKey ? rawMsg.split(safeKey).join('***') : rawMsg;
    return { ok: false, message, latencyMs: Date.now() - started, model };
  }
}
