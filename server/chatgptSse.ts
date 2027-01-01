import { CHATGPT_USAGE_SETTINGS_URL } from './chatgptAuthStore.ts';

export class ChatGptPlanError extends Error {
  code?: string;
  status?: number;
  retryable: boolean;
  constructor(message: string, opts?: { code?: string; status?: number; retryable?: boolean }) {
    super(message);
    this.name = 'ChatGptPlanError';
    this.code = opts?.code;
    this.status = opts?.status;
    this.retryable = Boolean(opts?.retryable);
  }
}

export function estimateTokensFallback(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const cjk = (trimmed.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) ?? []).length;
  return Math.max(1, Math.ceil(cjk * 1.4 + (trimmed.length - cjk) / 4));
}

export function normalizeOpenAiStrictSchema(node: unknown): unknown {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return node;
  const obj = node as Record<string, unknown>;
  const out: Record<string, unknown> = { ...obj };
  if (obj.type === 'object' && obj.properties && typeof obj.properties === 'object') {
    const reqSet = new Set(Array.isArray(obj.required) ? obj.required.map(String) : []);
    const props = obj.properties as Record<string, unknown>;
    const nextProps: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(props)) {
      const child = normalizeOpenAiStrictSchema(val);
      if (!reqSet.has(key) && child && typeof child === 'object' && !Array.isArray(child)) {
        const cObj = child as Record<string, unknown>;
        if (typeof cObj.type === 'string') {
          nextProps[key] = { ...cObj, type: [cObj.type, 'null'] };
          continue;
        }
      }
      nextProps[key] = child;
    }
    out.properties = nextProps;
    out.required = Object.keys(nextProps);
    out.additionalProperties = false;
  } else if (obj.type === 'array' && obj.items) {
    out.items = normalizeOpenAiStrictSchema(obj.items);
  }
  return out;
}

export function mapStructuredError(
  label: string,
  status: number,
  code: string | undefined,
  rawMsg: string
): ChatGptPlanError {
  if (code === 'subscription_sharing_usage_limit_exceeded') {
    return new ChatGptPlanError(
      `${label} 已触达 ChatGPT 订阅或应用用量上限，请前往 ChatGPT 设置 → Usage（${CHATGPT_USAGE_SETTINGS_URL}）查看或调整限额。`,
      { code, status, retryable: false }
    );
  }
  if (code === 'subscription_sharing_user_not_eligible') {
    return new ChatGptPlanError(
      `${label} 当前 ChatGPT 账号或工作空间不支持第三方订阅额度授权，请确认账号套餐或管理员设置。`,
      { code, status, retryable: false }
    );
  }
  if (
    code === 'subscription_sharing_usage_unavailable' ||
    code === 'subscription_sharing_user_unavailable'
  ) {
    return new ChatGptPlanError(
      `${label} 暂时无法校验 ChatGPT 订阅额度（${code}），正在稍后重试。`,
      { code, status, retryable: true }
    );
  }
  if (code === 'subscription_sharing_invalid_user' || status === 401) {
    return new ChatGptPlanError(
      `${label} 的 ChatGPT 授权凭证已失效或被断开，请前往「设置 → 密钥与用量」重新点击 Continue with ChatGPT。`,
      { code: code || 'unauthorized', status, retryable: false }
    );
  }
  if (
    code === 'chatpass_v2_scope_not_authorized' ||
    code === 'chatpass_v2_invalid_authorization_context' ||
    code === 'subscription_sharing_route_not_supported'
  ) {
    return new ChatGptPlanError(`${label} 权限校验未通过（${code}），请重新授权订阅额度。`, {
      code,
      status,
      retryable: false,
    });
  }
  const snippet = rawMsg.replace(/\s+/g, ' ').trim().slice(0, 220);
  return new ChatGptPlanError(
    `${label} 请求失败（HTTP ${status}${code ? ` · ${code}` : ''}）${snippet ? `：${snippet}` : ''}`,
    { code, status, retryable: status === 503 || status === 502 || status === 504 }
  );
}

export function parseErrorPayload(rawText: string): {
  code?: string;
  param?: string;
  message: string;
} {
  try {
    const parsed = JSON.parse(rawText) as {
      error?: { code?: string; param?: string; message?: string };
      detail?: string;
    };
    if (parsed.error && typeof parsed.error === 'object') {
      return {
        code: typeof parsed.error.code === 'string' ? parsed.error.code : undefined,
        param: typeof parsed.error.param === 'string' ? parsed.error.param : undefined,
        message: typeof parsed.error.message === 'string' ? parsed.error.message : rawText,
      };
    }
    if (typeof parsed.detail === 'string') return { message: parsed.detail };
  } catch {
    // Non-JSON error body
  }
  return { message: rawText };
}

function extractOutputTextFromResponse(resp: Record<string, unknown> | undefined): string {
  if (!resp) return '';
  if (typeof resp.output_text === 'string' && resp.output_text.trim()) return resp.output_text;
  const output = resp.output;
  if (!Array.isArray(output)) return '';
  const chunks: string[] = [];
  for (const item of output) {
    if (!item || typeof item !== 'object') continue;
    const content = (item as { content?: unknown }).content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (
        part &&
        typeof part === 'object' &&
        typeof (part as { text?: unknown }).text === 'string'
      ) {
        chunks.push((part as { text: string }).text);
      }
    }
  }
  return chunks.join('');
}

export interface ParsedSseResult {
  text: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
}

export async function consumeResponsesStream(
  res: Response,
  label: string
): Promise<ParsedSseResult> {
  if (!res.body) throw new ChatGptPlanError(`${label} 未返回有效流式响应体`, { retryable: true });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let completed = false;
  let usage: {
    input_tokens?: number;
    output_tokens?: number;
    input_tokens_details?: { cached_tokens?: number };
    output_tokens_details?: { reasoning_tokens?: number };
  } | null = null;

  const processEventBlock = (block: string) => {
    const dataLines = block
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim());
    if (dataLines.length === 0) return;
    const joined = dataLines.join('\n');
    if (joined === '[DONE]') return;
    let ev: Record<string, unknown>;
    try {
      ev = JSON.parse(joined) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = typeof ev.type === 'string' ? ev.type : '';
    if (type === 'response.output_text.delta' && typeof ev.delta === 'string') {
      text += ev.delta;
    } else if (type === 'response.output_text.done' && !text && typeof ev.text === 'string') {
      text = ev.text;
    } else if (type === 'response.completed') {
      completed = true;
      const resp = ev.response as Record<string, unknown> | undefined;
      if (!text) text = extractOutputTextFromResponse(resp);
      if (resp?.usage && typeof resp.usage === 'object') {
        usage = resp.usage as typeof usage;
      }
    } else if (type === 'response.failed') {
      const resp = ev.response as { error?: { code?: string; message?: string } } | undefined;
      const code = resp?.error?.code;
      const msg = resp?.error?.message || code || 'response.failed';
      throw mapStructuredError(
        label,
        code === 'subscription_sharing_usage_limit_exceeded' ? 429 : 500,
        code,
        msg
      );
    } else if (type === 'response.incomplete') {
      const resp = ev.response as { incomplete_details?: { reason?: string } } | undefined;
      throw new ChatGptPlanError(
        `${label} 响应未完整结束（${resp?.incomplete_details?.reason || 'incomplete'}），请重试。`,
        { retryable: true }
      );
    } else if (type === 'error') {
      const errObj = ev.error as { code?: string; message?: string } | undefined;
      const code = typeof ev.code === 'string' ? ev.code : errObj?.code;
      const msg = typeof ev.message === 'string' ? ev.message : errObj?.message || 'stream error';
      throw mapStructuredError(label, 500, code, msg);
    }
  };

  let doneReading = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (value) buffer += decoder.decode(value, { stream: true });
      if (done) {
        doneReading = true;
        buffer += decoder.decode();
      }
      const normalized = buffer.replace(/\r\n/g, '\n');
      const parts = normalized.split('\n\n');
      buffer = parts.pop() ?? '';
      for (const part of parts) processEventBlock(part);
      if (done) break;
    }
    if (buffer.trim()) processEventBlock(buffer.replace(/\r\n/g, '\n'));
  } finally {
    if (!doneReading) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }

  if (!completed) {
    throw new ChatGptPlanError(`${label} 流式连接提前中断（未收到 response.completed）。`, {
      retryable: true,
    });
  }
  const finite = (n?: number) =>
    typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.round(n)) : undefined;
  const u = usage as {
    input_tokens?: number;
    output_tokens?: number;
    input_tokens_details?: { cached_tokens?: number };
    output_tokens_details?: { reasoning_tokens?: number };
  } | null;
  return {
    text: text.trim(),
    inputTokens: finite(u?.input_tokens),
    outputTokens:
      finite(u?.output_tokens) !== undefined
        ? Math.max(
            finite(u?.output_tokens)!,
            finite(u?.output_tokens_details?.reasoning_tokens) ?? 0
          )
        : undefined,
    cachedTokens: finite(u?.input_tokens_details?.cached_tokens),
  };
}
