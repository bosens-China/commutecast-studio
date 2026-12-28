import type {
  PromptPreset,
  ScriptSegment,
  SpeakerVoiceConfig,
  TtsChunkPlan,
} from '../types';
import { DEFAULT_VOICE_SPEAKER } from './skillProtocol';

export {
  createWavFromPcm,
  estimateReadingMinutes,
  estimateSpeechMinutes,
  formatFileSize,
  mergeWavBuffers,
  parseWavBuffer,
} from './audioWav';
export {
  extractShortDescriptionFromHtml,
  extractYouTubeVideoId,
  formatTimestamp,
  formatTranscriptLines,
  isValidYouTubeUrl,
  parseYouTubeCaptionXml,
} from './youtube';
export {
  CHAPTER_TARGET_OPTIONS,
  DEFAULT_VOICE_SPEAKER,
  PODCAST_MODE_LABELS,
  buildSkillPromptPackage,
  parseChapterPodcastScript,
  splitTranscriptIntoWindows,
} from './skillProtocol';

import { parseChapterPodcastScript } from './scriptParser';

export const BUILTIN_PROMPT_PRESETS: PromptPreset[] = [
  {
    id: 'tech-deep-plain',
    name: '技术干货大白话',
    tagline: '硬核技术视频专用：代码与架构图纯听觉转译，冷门术语 10 秒大白话科普，海外梗本地化',
    mode: 'dual',
    targetDurationLabel: '约 15–20 分钟',
    instruction: [
      '你是一位既懂工程架构又擅长讲大白话的中文科技播客总编，请将下面的技术视频/演讲/文章改编为「开车通勤、做家务、散步、睡前不看屏幕也能听懂的双人中文播客（主播 + 搭档）」。',
      '改写要求：',
      '1. 代码/架构图/对比图听觉转译：代码演示讲「输入→转换→解决的痛点」；架构图按「数据从入口到出口」顺次口播；性能图表转为「快了多少倍 + 体感类比」。',
      '2. 生僻术语 10 秒背景科普：首次出现冷门技术词或缩写（如 AST、零拷贝、RAG、eBPF、Rolldown）时，顺嘴用 1 句大白话交代背景和作用，让听众跟得上。',
      '3. 深度本地化与发音友好：把海外价格、计量单位、欧美产品梗转为中文听众秒懂的参照；避免让 TTS 读劈叉的符号堆叠。',
      '4. 主播负责搭骨架和讲原理，搭档负责替听众追问“为什么”“跟我有啥关系”并抛出生活类比，一问一答不犯困。',
      '5. 必须严格使用固定前缀「〔主播〕（语气）台词」与「〔搭档〕（语气）台词」逐行输出，不要使用 Markdown 加粗、代码块或舞台动作说明。',
    ].join('\n'),
  },
  {
    id: 'multi-commute-refined',
    name: '多人对谈精炼版',
    tagline: '保留视频原有嘉宾角色，去视觉依赖，重构为脱屏听感流畅的对话播客',
    mode: 'multi',
    targetDurationLabel: '约 6–10 分钟',
    instruction: [
      '你是一位顶级中文播客制作人，请把下面的视频素材（字幕/转写文本及视频简介）改编为「适合开车通勤、做家务、散步、睡前收听的多人对谈中文播客稿」。',
      '改写要求：',
      '1. 必须明确标记每一段发言的角色：如果原文包含多位发言人（如主持人与嘉宾、小明与小李），请结合视频简介与正文保留或命名清晰角色；如果原文是单人讲述，请整理为「主播」与「搭档」的双人拆解对话。',
      '2. 彻底删除依赖画面的表达（如“看屏幕左上角”、“我点开这个按钮”、“如图表所示”），改用纯听觉能瞬间理解的语言描述。',
      '3. 砍掉口水话、重复寒暄和广告插播，结合视频简介校准专有名词，提炼 3–5 个最核心的洞察与案例。',
      '4. 每轮发言控制在 2–4 句短句，口语化、有呼吸感，适合不看屏幕专注倾听。',
      '5. 输出格式必须严格使用固定前缀「〔角色名〕 台词内容」逐行输出（每行一段），例如：',
      '〔小明〕 欢迎收听，今天咱们不看屏幕，聊聊端侧语音模型的显存真相。',
      '〔小李〕 没错，很多人以为必须买 24G 显卡，其实串行运行 8 到 12G 就完全够用。',
      '不要加 Markdown 星号、代码块或舞台动作说明。',
    ].join('\n'),
  },
  {
    id: 'dual-deep-dive',
    name: '双人播客重构版',
    tagline: '无论原素材几人，统一改编为主播 + 搭档一问一答的脱屏深度对谈',
    mode: 'dual',
    targetDurationLabel: '约 5–8 分钟',
    instruction: [
      '请将下面的素材内容重构为一期「双人深度中文播客（主播 + 搭档）」，适合开车通勤、做家务、散步、睡前等不看屏幕的纯听觉场景。',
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
    tagline: '信息密度高、条理分明，适合 15 分钟内快速听懂长内容干货',
    mode: 'solo',
    targetDurationLabel: '约 4–6 分钟',
    instruction: [
      '请把下面的素材内容改写为一期「单人电台精讲中文播客稿」，供用户在开车通勤、做家务、散步或睡前收听。',
      '改写要求：',
      '1. 像一位思路清晰的电台主播跟老朋友聊天，不要书面腔或公文体。',
      '2. 拆解为「开场钩子 → 3 个核心板块 → 结尾一句话复盘」，板块间用自然口语提示（例如“聊完第一个变化，咱们接着看第二个更有意思的点”）。',
      '3. 消除所有视觉指代词，保留关键数字与真实案例。',
      '4. 每段前统一标注固定前缀「〔主播〕 台词内容」，便于系统精准匹配单人主播音色。',
    ].join('\n'),
  },
  {
    id: 'en-to-zh-commute',
    name: '英文视频中文播客',
    tagline: '把英文科技/访谈原片提炼本地化为地道中文双人脱屏播客',
    mode: 'dual',
    targetDurationLabel: '约 6–9 分钟',
    instruction: [
      '下面的原文可能来自英文 YouTube 视频或播客，请将其深度提炼并意译为一期「自然地道的中文双人脱屏播客（主播 + 搭档）」，适合开车通勤、做家务、散步、睡前收听。',
      '改写要求：',
      '1. 严禁生硬机翻！行业专有名词（如 GPU、VRAM、Transformer、Agent）保留自然英文读法，首次出现冷门缩写顺嘴用 1 句大白话交代背景；海外价格、单位、欧美产品梗转为中文听众秒懂的参照。',
      '2. 保留原视频里最有价值的观点交锋、数据细节与反常识结论，删去冗余铺垫。',
      '3. 去除一切依赖屏幕演示的句子，让不看画面的人仅靠听觉就能完整听懂。',
      '4. 必须严格按照固定角色前缀「〔主播〕 台词内容」与「〔搭档〕 台词内容」逐行输出，不要加多余解释。',
    ].join('\n'),
  },
];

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
 * Parses raw pasted AI text or plain text into flat ScriptSegments.
 * Delegates to the canonical chapter parser so legacy and v1 Markdown inputs share one code path.
 */
export function parsePodcastScript(rawText: string): ScriptSegment[] {
  const doc = parseChapterPodcastScript(rawText);
  return doc.chapters.flatMap((ch) => ch.segments);
}

/**
 * Formats structured ScriptSegments back into the canonical text representation:
 *   〔角色名〕 台词内容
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
        style: '清晰自然、适合脱屏收听的默认主播音色',
        localVoice: 'default',
      };
    }
    return {
      speaker,
      cloudVoice: voiceRotation[idx % voiceRotation.length],
      style:
        idx === 0 ? '沉稳清晰、节奏感强的播客主讲' : '轻松好奇、自然互动的对话搭档',
      localVoice: idx === 0 ? 'zh-host-warm' : `zh-guest-${idx}`,
    };
  });
}

/**
 * Splits a long podcast script into safe TTS batches (default max ~1500 chars for cloud TTS)
 * while keeping multi-speaker dialogue intact and splitting overly long individual turns at punctuation.
 */
export function chunkScriptForTts(
  segments: ScriptSegment[],
  maxCharsPerChunk = 1500
): TtsChunkPlan[] {
  const normalizedSegments: ScriptSegment[] = [];

  for (const seg of segments) {
    const text = seg.text.trim();
    if (!text) continue;
    if (text.length <= maxCharsPerChunk) {
      normalizedSegments.push({ ...seg, text });
    } else {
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
