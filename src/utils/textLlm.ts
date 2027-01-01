import type { PublicConfig, TextLlmProvider } from '../types';

export const QWEN_REGION_PRESETS = [
  {
    id: 'cn',
    label: '国内北京（默认）',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  },
  {
    id: 'intl',
    label: '国际新加坡',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  },
] as const;

export const QWEN_MODEL_PRESETS = [
  { id: 'qwen3.7-plus', label: 'qwen3.7-plus（推荐默认）' },
  { id: 'qwen4-max', label: 'qwen4-max（旗舰）' },
  { id: 'qwen3.8-flash', label: 'qwen3.8-flash（极速低价）' },
] as const;

export const DEFAULT_QWEN_BASE_URL = QWEN_REGION_PRESETS[0].baseUrl;
export const DEFAULT_QWEN_MODEL = QWEN_MODEL_PRESETS[0].id;
export const CHATGPT_USAGE_SETTINGS_URL = 'https://chatgpt.com/settings/usage';

export function isTextLlmConfigured(config: PublicConfig | null): boolean {
  if (!config) return false;
  return Boolean(config.hasTextLlmApiKey ?? config.hasGeminiApiKey);
}

export function formatActiveTextLlmLabel(config: PublicConfig | null): string {
  const provider: TextLlmProvider = config?.textLlmProvider ?? 'gemini';
  if (provider === 'qwen') {
    const model = config?.qwenModel?.trim() || DEFAULT_QWEN_MODEL;
    return `千问 ${model}`;
  }
  if (provider === 'chatgpt-plan') {
    const model = config?.chatgptPlanModel?.trim();
    return model ? `ChatGPT 订阅 · ${model}` : 'ChatGPT 订阅';
  }
  if (provider === 'openai-compat') {
    const model = config?.openaiModel?.trim();
    return model ? `OpenAI 兼容 · ${model}` : 'OpenAI 兼容';
  }
  return 'Gemini 4 Helium';
}
