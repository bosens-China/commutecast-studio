import { isRetryableTransientError } from './geminiPool.ts';
import {
  type OptimizeScriptInput,
  type OptimizeScriptResult,
  runRewriteAgent,
} from './rewriteAgent.ts';
import { wsHub } from './ws.ts';

export async function withRateLimitRetry<T>(
  operation: () => Promise<T>,
  options?: {
    jobId?: string;
    label?: string;
    maxRetries?: number;
    baseDelayMs?: number;
  }
): Promise<T> {
  const maxRetries = options?.maxRetries ?? 4;
  const baseDelayMs = options?.baseDelayMs ?? 2000;
  const label = options?.label ?? '云端 API 请求';

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (attempt >= maxRetries || !isRetryableTransientError(err)) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 500);
      const delayMs = baseDelayMs * 2 ** attempt + jitter;
      if (options?.jobId) {
        wsHub.emitProgress(options.jobId, {
          stage: 'retrying',
          progressPct: 0,
          message: `${label}触发限流（429），${(delayMs / 1000).toFixed(1)}s 后进行第 ${attempt + 1}/${maxRetries} 次退避重试...`,
          retryInMs: delayMs,
        });
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw lastError;
}

export async function optimizeScript(input: OptimizeScriptInput): Promise<OptimizeScriptResult> {
  return runRewriteAgent(input);
}
