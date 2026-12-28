import type {
  CastMember,
  ResolvedPodcastMode,
  RewriteChapterDraft,
  RewriteDraft,
} from './scriptValidator.ts';
import type { ScriptSegment } from './types.ts';

const FORMAT_LABELS: Record<ResolvedPodcastMode, string> = {
  solo: '单人电台精讲',
  dual: '双人晨间对谈',
  multi: '多人圆桌访谈',
};

export const REWRITE_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    title: { type: 'string', description: '吸引人且简明扼要的播客总标题（25字以内）' },
    mode: { type: 'string', enum: ['solo', 'dual', 'multi'] },
    modeReason: { type: 'string', description: '一句话说明为何选择该播客形式' },
    cast: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          role: { type: 'string', description: '纯净角色名，不含〔〕括号' },
          voiceId: {
            type: 'string',
            description: '从可用音色清单选择的 voice_id，或允许时使用 custom:<slug>',
          },
          persona: { type: 'string', description: '一句话音色与人设风格说明' },
          voiceDesignPrompt: {
            type: 'string',
            description: '仅当 voiceId 为 custom:<slug> 时填写声线描述',
          },
        },
        required: ['role', 'voiceId', 'persona'],
      },
    },
    chapters: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          title: { type: 'string' },
          timeRange: { type: 'string' },
          format: { type: 'string' },
          outline: { type: 'array', items: { type: 'string' } },
          segments: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                speaker: { type: 'string', description: '纯净角色名，不含〔〕括号' },
                style: {
                  type: 'string',
                  description: '2–8 字语气/节奏提示（如 沉稳开场、明快追问、转折过渡）',
                },
                text: {
                  type: 'string',
                  description: '60–240 字纯口语台词，零 Markdown/URL/视觉词/舞台动作',
                },
              },
              required: ['speaker', 'style', 'text'],
            },
          },
        },
        required: ['index', 'title', 'outline', 'segments'],
      },
    },
  },
  required: ['title', 'mode', 'modeReason', 'cast', 'chapters'],
};

interface RawRewritePayload {
  title?: string;
  mode?: string;
  modeReason?: string;
  cast?: Array<{ role?: string; voiceId?: string; persona?: string; voiceDesignPrompt?: string }>;
  chapters?: Array<{
    index?: number;
    title?: string;
    timeRange?: string;
    format?: string;
    outline?: string[];
    segments?: Array<{ speaker?: string; style?: string; text?: string }>;
  }>;
}

function stripMarkdownJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

export function normalizeRewritePayload(
  rawJson: string,
  fallbackTitle: string,
  defaultVoiceId: string,
  allowCustomVoiceProposal: boolean
): RewriteDraft {
  const parsed = JSON.parse(stripMarkdownJsonFence(rawJson)) as RawRewritePayload;
  const resolvedMode: ResolvedPodcastMode =
    parsed.mode === 'solo' || parsed.mode === 'dual' || parsed.mode === 'multi'
      ? parsed.mode
      : 'dual';

  const chapters: RewriteChapterDraft[] = (parsed.chapters ?? [])
    .map((ch, chIdx) => {
      const segments: ScriptSegment[] = (ch.segments ?? [])
        .map((seg, sIdx) => ({
          id: `ch${chIdx + 1}-seg-${sIdx + 1}`,
          speaker: (seg.speaker || '主播').trim(),
          style: (seg.style || '').trim(),
          text: (seg.text || '').trim(),
        }))
        .filter((s) => s.text.length > 0);
      return {
        id: `chapter-${chIdx + 1}`,
        index: typeof ch.index === 'number' && ch.index > 0 ? ch.index : chIdx + 1,
        title: (ch.title || `第 ${chIdx + 1} 章`).trim(),
        ...(ch.timeRange?.trim() ? { timeRange: ch.timeRange.trim() } : {}),
        format: (ch.format || FORMAT_LABELS[resolvedMode]).trim(),
        outline: (ch.outline ?? []).filter((x) => typeof x === 'string' && x.trim().length > 0),
        segments,
      };
    })
    .filter((ch) => ch.segments.length > 0);

  const cast: CastMember[] = (parsed.cast ?? [])
    .map((c) => {
      const role = (c.role || '主播').trim();
      let voiceId = (c.voiceId || defaultVoiceId).trim() || defaultVoiceId;
      if (!allowCustomVoiceProposal && voiceId.startsWith('custom:')) {
        voiceId = defaultVoiceId;
      }
      return {
        role,
        voiceId,
        persona: (c.persona || '自然清晰的播客讲述').trim(),
        ...(allowCustomVoiceProposal && voiceId.startsWith('custom:') && c.voiceDesignPrompt?.trim()
          ? { voiceDesignPrompt: c.voiceDesignPrompt.trim() }
          : {}),
      };
    })
    .filter((c) => c.role.length > 0);

  const roleHintMap: Record<string, string> = {};
  for (const c of cast) roleHintMap[c.role] = c.persona;
  for (const ch of chapters) {
    ch.roleHints = { ...roleHintMap };
  }

  return {
    title: parsed.title?.trim() || fallbackTitle || '晨途精选播客',
    mode: resolvedMode,
    modeReason:
      parsed.modeReason?.trim() || `结合内容密度与听觉节奏选择${FORMAT_LABELS[resolvedMode]}`,
    cast,
    chapters,
  };
}
