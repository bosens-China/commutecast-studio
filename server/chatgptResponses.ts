import { OPENAI_API_RESOURCE } from './chatgptAuthStore.ts';
import { getValidChatGptAccessToken } from './chatgptSession.ts';
import {
  ChatGptPlanError,
  consumeResponsesStream,
  estimateTokensFallback,
  mapStructuredError,
  normalizeOpenAiStrictSchema,
  parseErrorPayload,
} from './chatgptSse.ts';
import { wsHub } from './ws.ts';

const RESPONSES_ENDPOINT = `${OPENAI_API_RESOURCE}/responses`;
const MODELS_ENDPOINT = `${OPENAI_API_RESOURCE}/models`;
const REQUEST_TIMEOUT_MS = 180_000;
const TEST_TIMEOUT_MS = 25_000;

export interface ChatGptModelOption {
  slug: string;
  displayName: string;
}

export interface ChatGptResponsesParams {
  model: string;
  systemInstruction: string;
  input: string;
  jsonSchema?: Record<string, unknown>;
  maxRetries?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
  jobId?: string;
  label?: string;
}

export interface ChatGptResponsesResult {
  text: string;
  provider: 'chatgpt-plan';
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

export async function listChatGptModels(): Promise<ChatGptModelOption[]> {
  let refreshed = false;
  while (true) {
    const { accessToken } = await getValidChatGptAccessToken(refreshed);
    const res = await fetch(MODELS_ENDPOINT, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
      redirect: 'error',
      signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
    });
    if (res.status === 401 && !refreshed) {
      refreshed = true;
      continue;
    }
    if (!res.ok) {
      const parsed = parseErrorPayload(await res.text().catch(() => ''));
      throw mapStructuredError('ChatGPT 模型列表', res.status, parsed.code, parsed.message);
    }
    const data = (await res.json()) as {
      models?: Array<{ slug?: string; id?: string; display_name?: string; visibility?: string }>;
      data?: Array<{ id?: string; slug?: string; display_name?: string; visibility?: string }>;
    };
    const rawList = Array.isArray(data.models)
      ? data.models
      : Array.isArray(data.data)
        ? data.data
        : [];
    const visible = data.models
      ? rawList.filter((m) => !m.visibility || m.visibility === 'list')
      : rawList;
    const seen = new Set<string>();
    const options: ChatGptModelOption[] = [];
    for (const item of visible) {
      const slug = (item.slug || item.id || '').trim();
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      options.push({ slug, displayName: (item.display_name || slug).trim() });
    }
    return options;
  }
}

export async function callChatGptResponses(
  params: ChatGptResponsesParams
): Promise<ChatGptResponsesResult> {
  let model = params.model.trim();
  if (!model) {
    const models = await listChatGptModels();
    model = models[0]?.slug || '';
  }
  if (!model) throw new Error('请先在「设置 → 密钥与用量」为 ChatGPT 订阅选择一个可用模型。');

  const label = params.label || `ChatGPT 订阅 · ${model}`;
  const maxRetries = params.maxRetries ?? 2;
  const baseDelayMs = params.baseDelayMs ?? 1200;
  const timeoutMs = params.timeoutMs ?? REQUEST_TIMEOUT_MS;
  let formatMode: 'strict' | 'loose' | 'json_object' | 'none' = params.jsonSchema
    ? 'strict'
    : 'none';
  let retries = 0;
  let hasRefreshed = false;
  let nextForceRefresh = false;

  while (true) {
    const { accessToken } = await getValidChatGptAccessToken(nextForceRefresh);
    nextForceRefresh = false;
    const body: Record<string, unknown> = {
      model,
      instructions: params.systemInstruction,
      input: [{ role: 'user', content: params.input }],
      store: false,
      stream: true,
    };
    if (formatMode === 'strict' && params.jsonSchema) {
      body.text = {
        format: {
          type: 'json_schema',
          name: 'response',
          strict: true,
          schema: normalizeOpenAiStrictSchema(params.jsonSchema),
        },
      };
    } else if (formatMode === 'loose' && params.jsonSchema) {
      body.text = {
        format: {
          type: 'json_schema',
          name: 'response',
          strict: false,
          schema: params.jsonSchema,
        },
      };
    } else if (formatMode === 'json_object') {
      body.text = { format: { type: 'json_object' } };
    }

    try {
      const res = await fetch(RESPONSES_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 401 && !hasRefreshed) {
        hasRefreshed = true;
        nextForceRefresh = true;
        continue;
      }
      if (!res.ok) {
        const rawErr = await res.text().catch(() => '');
        const parsed = parseErrorPayload(rawErr);
        if (
          res.status === 400 &&
          formatMode !== 'none' &&
          /text\.format|json_schema|json_object|schema|subscription_sharing_unsupported_capability/i.test(
            `${parsed.code ?? ''} ${parsed.param ?? ''} ${parsed.message}`
          )
        ) {
          formatMode =
            formatMode === 'strict' ? 'loose' : formatMode === 'loose' ? 'json_object' : 'none';
          continue;
        }
        throw mapStructuredError(label, res.status, parsed.code, parsed.message);
      }

      const streamOut = await consumeResponsesStream(res, label);
      if (!streamOut.text) throw new Error(`${label} 未返回有效文本内容，请重试。`);
      const inputTokens =
        streamOut.inputTokens ??
        estimateTokensFallback(`${params.systemInstruction}\n${params.input}`);
      const outputTokens = streamOut.outputTokens ?? estimateTokensFallback(streamOut.text);
      const cachedTokens = Math.min(inputTokens, streamOut.cachedTokens ?? 0);
      return {
        text: streamOut.text,
        provider: 'chatgpt-plan',
        model,
        inputTokens,
        outputTokens,
        cachedTokens,
      };
    } catch (err) {
      if (err instanceof ChatGptPlanError && err.retryable && retries < maxRetries) {
        const delayMs = baseDelayMs * 2 ** retries;
        retries += 1;
        if (params.jobId) {
          wsHub.emitProgress(params.jobId, {
            stage: 'retrying',
            progressPct: 0,
            message: `${label} 暂时不可用，${(delayMs / 1000).toFixed(1)}s 后第 ${retries}/${maxRetries} 次重试...`,
            retryInMs: delayMs,
          });
        }
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      throw err;
    }
  }
}

export async function testChatGptPlanConnection(modelOverride?: string): Promise<{
  ok: boolean;
  message: string;
  latencyMs: number;
  model: string;
  models?: ChatGptModelOption[];
  usageLimitExceeded?: boolean;
}> {
  const started = Date.now();
  let chosenModel = modelOverride?.trim() || '';
  try {
    const models = await listChatGptModels();
    if (!chosenModel && models.length > 0) chosenModel = models[0].slug;
    if (!chosenModel) {
      return {
        ok: false,
        message: '已连接账号，但未拉取到可用模型，请手动填写模型 slug 后重试。',
        latencyMs: Date.now() - started,
        model: '',
        models,
      };
    }
    await callChatGptResponses({
      model: chosenModel,
      systemInstruction: 'Connectivity test.',
      input: 'Reply OK',
      maxRetries: 0,
      timeoutMs: TEST_TIMEOUT_MS,
      label: `ChatGPT 订阅 (${chosenModel})`,
    });
    return {
      ok: true,
      message: `ChatGPT 订阅额度连通正常（${chosenModel}）`,
      latencyMs: Date.now() - started,
      model: chosenModel,
      models,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : '网络异常';
    const usageLimitExceeded =
      err instanceof ChatGptPlanError && err.code === 'subscription_sharing_usage_limit_exceeded';
    return {
      ok: false,
      message,
      latencyMs: Date.now() - started,
      model: chosenModel,
      usageLimitExceeded,
    };
  }
}
