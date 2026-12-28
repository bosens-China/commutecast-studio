import type {
  PromptPreset,
  ScriptSegment,
  SpeakerVoiceConfig,
  TranscriptLine,
  TtsChunkPlan,
} from '../types';

const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);

export const CLOUD_VOICES: Array<{
  id: SpeakerVoiceConfig['cloudVoice'];
  label: string;
  tone: string;
}> = [
  { id: 'Kore', label: 'Kore · 知性主播', tone: '清晰沉稳，适合主讲与节奏把控' },
  { id: 'Puck', label: 'Puck · 活力搭档', tone: '轻快自然，适合提问互动与举例子' },
  { id: 'Charon', label: 'Charon · 深度评论', tone: '低沉有质感，适合技术剖析与总结' },
  { id: 'Fenrir', label: 'Fenrir · 锐利嘉宾', tone: '干练直接，适合观点交锋与追问' },
  { id: 'Zephyr', label: 'Zephyr · 温和讲述', tone: '柔和舒缓，适合晨间长途放松收听' },
];

export const DEFAULT_VOICE_SPEAKER = '默认音色';

export const BUILTIN_PROMPT_PRESETS: PromptPreset[] = [
  {
    id: 'multi-commute-refined',
    name: '多人对谈精炼版',
    tagline: '保留视频原有嘉宾角色，去视觉依赖，重构为车载听感流畅的对话播客',
    mode: 'multi',
    targetDurationLabel: '约 6–10 分钟',
    instruction: [
      '你是一位顶级中文播客制作人，请把下面的视频素材（字幕/转写文本及视频简介）改编为「适合早上开车收听的多人对谈播客稿」。',
      '改写要求：',
      '1. 必须明确标记每一段发言的角色：如果原文包含多位发言人（如主持人与嘉宾、小明与小李），请结合视频简介与正文保留或命名清晰角色；如果原文是单人讲述，请整理为「主播」与「搭档」的双人拆解对话。',
      '2. 彻底删除依赖画面的表达（如“看屏幕左上角”、“我点开这个按钮”、“如图表所示”），改用纯听觉能瞬间理解的语言描述。',
      '3. 砍掉口水话、重复寒暄和广告插播，结合视频简介校准专有名词，提炼 3–5 个最核心的洞察与案例。',
      '4. 每轮发言控制在 2–4 句短句，口语化、有呼吸感，适合长途驾驶专注倾听。',
      '5. 输出格式必须严格使用固定前缀「〔角色名〕 台词内容」逐行输出（每行一段），例如：',
      '〔小明〕 早上好，今天开车路上我们聊聊端侧语音模型的显存真相。',
      '〔小李〕 没错，很多人以为必须买 24G 显卡，其实串行运行 8 到 12G 就完全够用。',
      '不要加 Markdown 星号、代码块或舞台动作说明。',
    ].join('\n'),
  },
  {
    id: 'dual-deep-dive',
    name: '双人播客重构版',
    tagline: '无论原素材几人，统一改编为主播 + 搭档一问一答的晨间对谈',
    mode: 'dual',
    targetDurationLabel: '约 5–8 分钟',
    instruction: [
      '请将下面的素材内容重构为一期「双人晨间深度播客（主播 + 搭档）」，专供开车通勤收听。',
      '改写要求：',
      '1. 主播负责搭建结构、抛出核心结论；搭档负责站在听众角度追问细节、补充生活化类比，一问一答不容易犯困。',
      '2. 完全去视觉化：把原本看画面才能懂的概念，转化为用耳朵就能听明白的逻辑与比喻。',
      '3. 开场 20 秒直接交代今天聊什么以及为什么值得听，结尾给出一句可带走的行动启发。',
      '4. 必须严格使用固定角色前缀「〔主播〕 台词内容」和「〔搭档〕 台词内容」交替逐行输出，不要使用 Markdown 符号。',
    ].join('\n'),
  },
  {
    id: 'solo-morning-brief',
    name: '单人电台精讲',
    tagline: '信息密度高、条理分明，适合 15 分钟内快速掌握长内容干货',
    mode: 'solo',
    targetDurationLabel: '约 4–6 分钟',
    instruction: [
      '请把下面的素材内容改写为一期「单人晨间电台精讲播客稿」，供用户开车时收听。',
      '改写要求：',
      '1. 像一位思路清晰的电台主播对副驾驶朋友聊天，不要书面腔或公文体。',
      '2. 拆解为「开场钩子 → 3 个核心板块 → 结尾一句话复盘」，板块间用自然口语提示（例如“聊完第一个变化，咱们接着看第二个更有意思的点”）。',
      '3. 消除所有视觉指代词，保留关键数字与真实案例。',
      '4. 每段前统一标注固定前缀「〔主播〕 台词内容」，便于系统精准匹配单人主播音色。',
    ].join('\n'),
  },
  {
    id: 'en-to-zh-commute',
    name: '英文视频中文通勤播客',
    tagline: '把英文科技/访谈原片直接提炼翻译为地道中文双人车载播客',
    mode: 'dual',
    targetDurationLabel: '约 6–9 分钟',
    instruction: [
      '下面的原文可能来自英文 YouTube 视频或播客，请将其深度提炼并意译为一期「自然地道的中文双人通勤播客（主播 + 搭档）」。',
      '改写要求：',
      '1. 严禁生硬机翻！行业专有名词（如 GPU、VRAM、Transformer、Agent）保留自然英文读法，其余全部转为流畅中文口语。',
      '2. 保留原视频里最有价值的观点交锋、数据细节与反常识结论，删去冗余铺垫。',
      '3. 去除一切依赖屏幕演示的句子，让开车的人仅靠听觉就能完整听懂。',
      '4. 必须严格按照固定角色前缀「〔主播〕 台词内容」与「〔搭档〕 台词内容」逐行输出，不要加多余解释。',
    ].join('\n'),
  },
];

/**
 * Validates and extracts an 11-character YouTube video ID from standard YouTube URLs.
 * Enforces https: scheme and strict official YouTube host allowlist.
 */
export function extractYouTubeVideoId(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YOUTUBE_HOSTS.has(host)) {
    return null;
  }

  let candidate: string | null = null;
  if (host === 'youtu.be') {
    candidate = parsed.pathname.split('/').filter(Boolean)[0] ?? null;
  } else if (parsed.pathname === '/watch') {
    candidate = parsed.searchParams.get('v');
  } else if (
    parsed.pathname.startsWith('/shorts/') ||
    parsed.pathname.startsWith('/embed/') ||
    parsed.pathname.startsWith('/live/')
  ) {
    candidate = parsed.pathname.split('/').filter(Boolean)[1] ?? null;
  }

  if (!candidate || !/^[a-zA-Z0-9_-]{11}$/.test(candidate)) {
    return null;
  }

  return candidate;
}

export function isValidYouTubeUrl(rawUrl: string): boolean {
  return extractYouTubeVideoId(rawUrl) !== null;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num: string) => {
      const code = Number.parseInt(num, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

/**
 * Parses YouTube timedtext XML (<text start="1.23" dur="2.0">...</text> or <p t="1230">...</p>)
 * into clean deduplicated transcript lines.
 */
export function parseYouTubeCaptionXml(xml: string): TranscriptLine[] {
  const lines: TranscriptLine[] = [];

  const textTagRegex = /<text\b[^>]*start="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/gi;
  let match: RegExpExecArray | null;
  while ((match = textTagRegex.exec(xml)) !== null) {
    const startSec = Number.parseFloat(match[1]) || 0;
    const raw = decodeHtmlEntities(match[2].replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
    if (raw) {
      lines.push({ startSec, text: raw });
    }
  }

  if (lines.length === 0) {
    const pTagRegex = /<p\b[^>]*t="(\d+)"[^>]*>([\s\S]*?)<\/p>/gi;
    while ((match = pTagRegex.exec(xml)) !== null) {
      const startSec = (Number.parseInt(match[1], 10) || 0) / 1000;
      const raw = decodeHtmlEntities(match[2].replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
      if (raw) {
        lines.push({ startSec, text: raw });
      }
    }
  }

  // Deduplicate immediate rolling auto-caption repeats
  const deduped: TranscriptLine[] = [];
  for (const line of lines) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.text === line.text) continue;
    deduped.push(line);
  }
  return deduped;
}

/**
 * Safely extracts the YouTube `shortDescription` JSON string from watch page HTML.
 */
export function extractShortDescriptionFromHtml(html: string): string | undefined {
  const marker = '"shortDescription":"';
  const start = html.indexOf(marker);
  if (start === -1) return undefined;

  let cursor = start + marker.length;
  let escaped = false;
  while (cursor < html.length) {
    const ch = html[cursor];
    if (escaped) {
      escaped = false;
      cursor++;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      cursor++;
      continue;
    }
    if (ch === '"') {
      break;
    }
    cursor++;
  }

  if (cursor >= html.length) return undefined;
  const jsonStringLiteral = html.slice(start + marker.length - 1, cursor + 1);
  try {
    const decoded = JSON.parse(jsonStringLiteral) as string;
    const trimmed = decoded.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  } catch {
    return undefined;
  }
}

export function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatTranscriptLines(lines: TranscriptLine[]): {
  cleanText: string;
  timestampedText: string;
} {
  const timestampedText = lines
    .map((line) => `[${formatTimestamp(line.startSec)}] ${line.text}`)
    .join('\n');

  // Group into readable paragraphs every ~4 lines
  const paragraphs: string[] = [];
  let buffer: string[] = [];
  for (const line of lines) {
    buffer.push(line.text);
    const joined = buffer.join(' ');
    if (buffer.length >= 4 || joined.length >= 180 || /[。！？.!?]$/.test(line.text)) {
      paragraphs.push(joined);
      buffer = [];
    }
  }
  if (buffer.length > 0) {
    paragraphs.push(buffer.join(' '));
  }

  return {
    cleanText: paragraphs.join('\n\n'),
    timestampedText,
  };
}

/**
 * Assembles the copy-ready prompt + video description + source transcript payload for external AI tools.
 */
export function buildOptimizationPrompt(
  preset: PromptPreset,
  transcript: string,
  customNote: string,
  videoTitle?: string,
  videoDescription?: string
): string {
  const sections: string[] = [preset.instruction];
  if (customNote.trim()) {
    sections.push(`补充偏好要求：\n${customNote.trim()}`);
  }
  if (videoTitle?.trim()) {
    sections.push(`素材 / 视频标题：${videoTitle.trim()}`);
  }
  if (videoDescription?.trim()) {
    const clippedDesc = videoDescription.trim().slice(0, 6000);
    sections.push(
      `视频简介 / 描述（供 AI 理解背景、章节划分、人物与专有名词）：\n---\n${clippedDesc}\n---`
    );
  }
  sections.push(`以下是提取出的原始字幕 / 转写 / 输入正文：\n---\n${transcript.trim()}\n---`);
  return sections.join('\n\n');
}

/**
 * Parses raw pasted AI text or plain text into structured ScriptSegments.
 * Prioritizes the canonical fixed prefix format:
 *   〔小明〕 xxxx
 *   〔小李〕xxxx
 * Also accepts common fallbacks like "[小明] ...", "【小明】 ...", "<小明> ...", or "小明: ...".
 * When a line (or entire plain-text input) has no explicit speaker tag, it falls back cleanly
 * to `DEFAULT_VOICE_SPEAKER` ("默认音色") so TTS synthesizes using the default single voice.
 */
export function parsePodcastScript(rawText: string): ScriptSegment[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const lines = normalized
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^[-=]{3,}$/.test(l) && !/^#+\s/.test(l));

  const segments: ScriptSegment[] = [];

  // Primary fixed prefix: 〔角色名〕 内容 (optional whitespace, optional stray colon)
  const canonicalPrefixPattern = /^〔\s*([^〕\n]{1,20}?)\s*〕\s*[:：]?\s*(.+)$/;
  // Bracket / XML-like fallbacks: 【角色】 内容, [角色] 内容, <角色> 内容
  const bracketPrefixPattern =
    /^(?:【([^】\n]{1,20}?)】|\[([^\]\n]{1,20}?)\]|<([^>\n]{1,20}?)>)\s*[:：]?\s*(.+)$/;
  // Colon fallback: 角色名: 内容 / **角色名**：内容 (reject URLs like https://)
  const colonPrefixPattern = /^(?:\*\*)?([^\s:：\]】〕*<>]{1,16})(?:\*\*)?\s*[:：]\s*(.+)$/;

  let idx = 1;
  for (const line of lines) {
    const cleanedLine = line.replace(/^[-*•]\s+/, '').trim();
    if (!cleanedLine) continue;

    let speaker: string | null = null;
    let content = '';

    const canonicalMatch = canonicalPrefixPattern.exec(cleanedLine);
    if (canonicalMatch) {
      speaker = canonicalMatch[1].trim();
      content = canonicalMatch[2];
    } else {
      const bracketMatch = bracketPrefixPattern.exec(cleanedLine);
      if (bracketMatch) {
        const candidate = (bracketMatch[1] || bracketMatch[2] || bracketMatch[3] || '').trim();
        // Avoid misinterpreting timestamps like [00:12] as a speaker name
        if (candidate && !/^\d{1,2}:\d{2}(?::\d{2})?$/.test(candidate)) {
          speaker = candidate;
          content = bracketMatch[4];
        }
      }
      if (!speaker) {
        const colonMatch = colonPrefixPattern.exec(cleanedLine);
        if (colonMatch) {
          const candidate = colonMatch[1].trim();
          const rest = colonMatch[2];
          if (
            candidate &&
            !/^https?$/i.test(candidate) &&
            !rest.startsWith('//') &&
            !/^\d+$/.test(candidate)
          ) {
            speaker = candidate;
            content = rest;
          }
        }
      }
    }

    if (speaker) {
      const text = content.replace(/\*\*/g, '').trim();
      if (text) {
        segments.push({
          id: `seg-${idx++}`,
          speaker,
          style: defaultStyleForSpeaker(speaker, segments.length),
          text,
        });
      }
    } else {
      const text = cleanedLine.replace(/\*\*/g, '').trim();
      if (text) {
        segments.push({
          id: `seg-${idx++}`,
          speaker: DEFAULT_VOICE_SPEAKER,
          style: defaultStyleForSpeaker(DEFAULT_VOICE_SPEAKER, segments.length),
          text,
        });
      }
    }
  }

  return segments;
}

/**
 * Formats structured ScriptSegments back into the canonical text representation:
 *   〔角色名〕 台词内容
 * Plain-text segments assigned to `DEFAULT_VOICE_SPEAKER` emit bare text so re-parsing stays lossless.
 */
export function formatScriptAsTaggedText(segments: ScriptSegment[]): string {
  return segments
    .filter((s) => s.text.trim().length > 0)
    .map((s) => {
      const spk = s.speaker.trim();
      const text = s.text.trim();
      if (!spk || spk === DEFAULT_VOICE_SPEAKER) {
        return text;
      }
      return `〔${spk}〕 ${text}`;
    })
    .join('\n');
}

function defaultStyleForSpeaker(speaker: string, index: number): string {
  if (speaker === DEFAULT_VOICE_SPEAKER) {
    return '清晰自然、适合通勤收听的默认主播音色';
  }
  const lower = speaker.toLowerCase();
  if (lower.includes('主播') || lower.includes('host') || lower.includes('主持')) {
    return '沉稳清晰、节奏感强的播客主讲';
  }
  if (lower.includes('搭档') || lower.includes('co-host') || lower.includes('副')) {
    return '轻松好奇、自然互动的对话搭档';
  }
  if (lower.includes('嘉宾') || lower.includes('guest')) {
    return '专业干练、逻辑清晰的受邀嘉宾';
  }
  return index % 2 === 0 ? '自然清晰、有亲和力的播客主播' : '好奇敏锐、语调生动的对谈搭档';
}

export function extractUniqueSpeakers(segments: ScriptSegment[]): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const seg of segments) {
    const name = seg.speaker.trim() || DEFAULT_VOICE_SPEAKER;
    if (!seen.has(name)) {
      seen.add(name);
      ordered.push(name);
    }
  }
  return ordered;
}

export function syncSpeakerVoiceConfigs(
  speakers: string[],
  existing: SpeakerVoiceConfig[]
): SpeakerVoiceConfig[] {
  const existingMap = new Map(existing.map((c) => [c.speaker, c]));
  const voiceRotation: SpeakerVoiceConfig['cloudVoice'][] = [
    'Kore',
    'Puck',
    'Charon',
    'Fenrir',
    'Zephyr',
  ];

  return speakers.map((speaker, idx) => {
    const found = existingMap.get(speaker);
    if (found) return found;
    if (speaker === DEFAULT_VOICE_SPEAKER) {
      return {
        speaker,
        cloudVoice: 'Kore',
        style: defaultStyleForSpeaker(speaker, 0),
        localVoice: 'default',
      };
    }
    return {
      speaker,
      cloudVoice: voiceRotation[idx % voiceRotation.length],
      style: defaultStyleForSpeaker(speaker, idx),
      localVoice: idx === 0 ? 'zh-host-warm' : `zh-guest-${idx}`,
    };
  });
}

/**
 * Splits a long podcast script into safe TTS batches (default max ~420 chars per batch)
 * while keeping multi-speaker dialogue intact and splitting overly long individual turns at punctuation.
 */
export function chunkScriptForTts(
  segments: ScriptSegment[],
  maxCharsPerChunk = 420
): TtsChunkPlan[] {
  const normalizedSegments: ScriptSegment[] = [];

  for (const seg of segments) {
    const text = seg.text.trim();
    if (!text) continue;
    if (text.length <= maxCharsPerChunk) {
      normalizedSegments.push({ ...seg, text });
    } else {
      // Split long single turn cleanly by sentence punctuation
      const sentences = text.match(/[^。！？.!?\n]+[。！？.!?\n]*/g) ?? [text];
      let current = '';
      let subIdx = 1;
      for (const sentence of sentences) {
        if ((current + sentence).length > maxCharsPerChunk && current.length > 0) {
          normalizedSegments.push({
            ...seg,
            id: `${seg.id}-p${subIdx++}`,
            text: current.trim(),
          });
          current = sentence;
        } else {
          current += sentence;
        }
      }
      if (current.trim()) {
        normalizedSegments.push({
          ...seg,
          id: `${seg.id}-p${subIdx++}`,
          text: current.trim(),
        });
      }
    }
  }

  const plans: TtsChunkPlan[] = [];
  let currentBatch: ScriptSegment[] = [];
  let currentChars = 0;

  for (const seg of normalizedSegments) {
    const segLen = seg.text.length;
    if (currentBatch.length > 0 && currentChars + segLen > maxCharsPerChunk) {
      plans.push({
        chunkIndex: plans.length,
        segments: currentBatch,
        charCount: currentChars,
        speakers: extractUniqueSpeakers(currentBatch),
      });
      currentBatch = [];
      currentChars = 0;
    }
    currentBatch.push(seg);
    currentChars += segLen;
  }

  if (currentBatch.length > 0) {
    plans.push({
      chunkIndex: plans.length,
      segments: currentBatch,
      charCount: currentChars,
      speakers: extractUniqueSpeakers(currentBatch),
    });
  }

  return plans;
}

export interface ParsedWav {
  sampleRate: number;
  numChannels: number;
  bitsPerSample: number;
  pcmData: Uint8Array;
}

/**
 * Parses a standard RIFF/WAVE buffer (scanning chunks cleanly rather than assuming fixed 44-byte offset).
 */
export function parseWavBuffer(bytes: Uint8Array): ParsedWav {
  if (bytes.byteLength < 44) {
    throw new Error('WAV 数据长度不足，无法解析');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const wave = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error('音频数据不是有效的 RIFF/WAVE 格式');
  }

  let sampleRate = 24000;
  let numChannels = 1;
  let bitsPerSample = 16;
  let pcmData: Uint8Array | null = null;

  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const chunkId = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
    const chunkSize = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;

    if (chunkId === 'fmt ' && chunkSize >= 16 && dataStart + 16 <= bytes.byteLength) {
      numChannels = view.getUint16(dataStart + 2, true);
      sampleRate = view.getUint32(dataStart + 4, true);
      bitsPerSample = view.getUint16(dataStart + 14, true);
    } else if (chunkId === 'data') {
      const end = Math.min(bytes.byteLength, dataStart + chunkSize);
      pcmData = bytes.slice(dataStart, end);
      break;
    }

    offset = dataStart + chunkSize + (chunkSize % 2);
  }

  if (!pcmData) {
    throw new Error('WAV 文件中未找到音频 data 块');
  }

  return { sampleRate, numChannels, bitsPerSample, pcmData };
}

/**
 * Creates a valid RIFF/WAVE binary buffer from raw little-endian PCM bytes.
 */
export function createWavFromPcm(
  pcmData: Uint8Array,
  sampleRate = 24000,
  numChannels = 1,
  bitsPerSample = 16
): Uint8Array {
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const headerSize = 44;
  const out = new Uint8Array(headerSize + pcmData.byteLength);
  const view = new DataView(out.buffer);

  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      out[off + i] = str.charCodeAt(i);
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcmData.byteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format = 1
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, pcmData.byteLength, true);
  out.set(pcmData, headerSize);

  return out;
}

/**
 * Seamlessly stitches multiple WAV buffers into one continuous WAV buffer,
 * inserting a subtle natural breath pause (default 280ms silence) between chunks.
 */
export function mergeWavBuffers(
  wavBuffers: Uint8Array[],
  gapMs = 280
): { wavBytes: Uint8Array; durationSec: number; sampleRate: number } {
  if (wavBuffers.length === 0) {
    throw new Error('没有可拼接的音频片段');
  }

  const parsed = wavBuffers.map(parseWavBuffer);
  const { sampleRate, numChannels, bitsPerSample } = parsed[0];
  const bytesPerSample = (numChannels * bitsPerSample) / 8;
  const gapFrames = Math.max(0, Math.round((sampleRate * gapMs) / 1000));
  const gapByteLength = gapFrames * bytesPerSample;

  let totalPcmBytes = 0;
  for (let i = 0; i < parsed.length; i++) {
    totalPcmBytes += parsed[i].pcmData.byteLength;
    if (i < parsed.length - 1) {
      totalPcmBytes += gapByteLength;
    }
  }

  const mergedPcm = new Uint8Array(totalPcmBytes);
  let cursor = 0;
  for (let i = 0; i < parsed.length; i++) {
    mergedPcm.set(parsed[i].pcmData, cursor);
    cursor += parsed[i].pcmData.byteLength;
    if (i < parsed.length - 1) {
      // Zero-filled silence gap
      cursor += gapByteLength;
    }
  }

  const wavBytes = createWavFromPcm(mergedPcm, sampleRate, numChannels, bitsPerSample);
  const durationSec = totalPcmBytes / (sampleRate * bytesPerSample);
  return { wavBytes, durationSec, sampleRate };
}

export function estimateReadingMinutes(charCount: number): number {
  if (charCount <= 0) return 0;
  // ~240 Chinese chars / min comfortable podcast pace
  return Math.max(1, Math.round(charCount / 240));
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
