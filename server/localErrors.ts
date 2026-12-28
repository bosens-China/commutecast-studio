export class LocalServiceUnavailableError extends Error {
  readonly statusCode = 503;
  readonly code = 'LOCAL_SERVICE_UNAVAILABLE';
  readonly kind: 'asr' | 'tts';
  readonly baseUrl: string;

  constructor(kind: 'asr' | 'tts', baseUrl: string, message: string) {
    super(message);
    this.name = 'LocalServiceUnavailableError';
    this.kind = kind;
    this.baseUrl = baseUrl;
  }
}

export class LocalServiceTimeoutError extends Error {
  readonly statusCode = 504;
  readonly code = 'LOCAL_SERVICE_TIMEOUT';
  readonly kind: 'asr' | 'tts';
  readonly baseUrl: string;

  constructor(kind: 'asr' | 'tts', baseUrl: string, message: string) {
    super(message);
    this.name = 'LocalServiceTimeoutError';
    this.kind = kind;
    this.baseUrl = baseUrl;
  }
}

export function isTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {
    name?: string;
    code?: string;
    message?: string;
    cause?: unknown;
    errors?: unknown[];
  };
  if (e.name === 'AbortError' || e.name === 'TimeoutError') return true;
  if (
    e.code &&
    /^(ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT)$/.test(
      e.code
    )
  ) {
    return true;
  }
  const msg = (e.message || '').toLowerCase();
  if (/aborted due to timeout|timed?\s*out|timeout/i.test(msg)) return true;
  if (e.cause && isTimeoutError(e.cause)) return true;
  if (Array.isArray(e.errors) && e.errors.some((sub) => isTimeoutError(sub))) return true;
  return false;
}

export function isNetworkConnectionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {
    name?: string;
    code?: string;
    message?: string;
    cause?: unknown;
    errors?: unknown[];
  };
  if (e.name === 'AbortError' || e.name === 'TimeoutError') return true;
  if (
    e.code &&
    /^(ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT|ECONNRESET|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET)$/.test(
      e.code
    )
  ) {
    return true;
  }
  const msg = (e.message || '').toLowerCase();
  if (
    /fetch failed|econnrefused|enotfound|ehostunreach|etimedout|socket hang up|aborted|timeout|network/i.test(
      msg
    )
  ) {
    return true;
  }
  if (e.cause && isNetworkConnectionError(e.cause)) return true;
  if (Array.isArray(e.errors) && e.errors.some((sub) => isNetworkConnectionError(sub))) {
    return true;
  }
  return false;
}

export function buildLocalServiceUnavailableError(
  kind: 'asr' | 'tts',
  baseUrl: string
): LocalServiceUnavailableError {
  if (kind === 'tts') {
    return new LocalServiceUnavailableError(
      'tts',
      baseUrl,
      `无法连接本地 TTS 服务（${baseUrl}）。请先在本机启动 mlx_audio.server（例如：mlx_audio.server --host 127.0.0.1 --port 8001 --allowed-origins "*"），或前往「引擎与硬件」将 TTS 引擎切换为小米 MiMo-V2.5 / Gemini 云端合成。`
    );
  }
  return new LocalServiceUnavailableError(
    'asr',
    baseUrl,
    `无法连接本地 ASR 服务（${baseUrl}）。请先在本机启动 mlx_audio.server（例如：mlx_audio.server --host 127.0.0.1 --port 8000 --allowed-origins "*"），或前往「引擎与硬件」将 ASR 引擎切换为云端 Gemini 转写。`
  );
}

export function buildLocalServiceTimeoutError(
  kind: 'asr' | 'tts',
  baseUrl: string
): LocalServiceTimeoutError {
  if (kind === 'tts') {
    return new LocalServiceTimeoutError(
      'tts',
      baseUrl,
      `本地 TTS 请求超时（${baseUrl}）：若为首次使用该模型，后台可能仍在下载权重文件，请稍候片刻再重试（下载完成后即可秒速合成）。`
    );
  }
  return new LocalServiceTimeoutError(
    'asr',
    baseUrl,
    `本地 ASR 请求超时（${baseUrl}）：若为首次使用该模型，后台可能仍在下载权重文件，或当前音频切片较长，请稍候片刻再重试。`
  );
}
