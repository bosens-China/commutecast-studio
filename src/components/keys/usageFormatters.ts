export const USAGE_OP_LABEL: Record<string, string> = {
  asr: '语音转写',
  rewrite: 'AI 改写',
  tts: '语音合成',
  voicedesign: '声线生成',
  voiceclone: '声音克隆',
};

export function formatCny(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '¥0.00';
  if (val < 0.01) return '< ¥0.01';
  return `¥${val.toFixed(2)}`;
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function formatUsageModelName(rawModel: string): string {
  const trimmed = rawModel.trim();
  if (!trimmed) return '未知模型';
  const base = trimmed.includes('/') ? trimmed.slice(trimmed.lastIndexOf('/') + 1) : trimmed;

  const qwenTts = base.match(
    /qwen3-tts(?:-[\d.]+hz)?-([\d.]+b)(?:-(base|customvoice|voicedesign))?/i
  );
  if (qwenTts) {
    const size = qwenTts[1].toUpperCase();
    const variant = qwenTts[2]?.toLowerCase();
    if (variant === 'base') return `Qwen3-TTS ${size} Base`;
    if (variant === 'voicedesign') return `Qwen3-TTS ${size} VoiceDesign`;
    return `Qwen3-TTS ${size}`;
  }

  const qwenAsr = base.match(/qwen3-asr-([\d.]+b)/i);
  if (qwenAsr) return `Qwen3-ASR ${qwenAsr[1].toUpperCase()}`;

  if (/whisper-large-v3-turbo/i.test(base)) return 'Whisper Large v3 Turbo';

  return base.replace(/-(?:[48]bit|bf16|fp16|int[48])$/i, '');
}
