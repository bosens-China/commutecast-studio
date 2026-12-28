import { getSpeechRateCharsPerMin } from './longVideo/durationBudget.ts';
import type { ChapterTargetMinutes, PodcastMode, ScriptSegment, TtsEngine } from './types.ts';

export type ResolvedPodcastMode = 'solo' | 'dual' | 'multi';

export interface CastMember {
  role: string;
  voiceId: string;
  persona: string;
  voiceDesignPrompt?: string;
}

export interface RewriteChapterDraft {
  id: string;
  index: number;
  title: string;
  timeRange?: string;
  format: string;
  outline: string[];
  roleHints?: Record<string, string>;
  segments: ScriptSegment[];
}

export interface RewriteDraft {
  title: string;
  mode: ResolvedPodcastMode;
  modeReason: string;
  cast: CastMember[];
  chapters: RewriteChapterDraft[];
}

export interface ValidationIssue {
  rule:
    | 'json_format'
    | 'chapters_valid'
    | 'audio_hygiene'
    | 'role_mode_compliance'
    | 'length_budget'
    | 'segment_hygiene'
    | 'style_cues';
  message: string;
}

export interface QualityReport {
  passed: boolean;
  attempts: number;
  remainingIssues: ValidationIssue[];
}

export interface ValidateRewriteOptions {
  requestedMode: PodcastMode;
  sourceDetectedSpeakers: number;
  sourceCharCount: number;
  targetChapterMinutes: ChapterTargetMinutes | number;
  ttsEngine?: TtsEngine;
  minCharsOverride?: number;
}

const STAGE_DIRECTION_REGEX =
  /[（([【]\s*(?:笑声?|大笑|轻笑|鼓掌|掌声|叹气|停顿|音乐起|片头曲|BGM|音效|咳嗽|沉默)\s*[）)\]】]/i;
const VISUAL_POINTER_REGEX =
  /看屏幕|如图所示|如图表|画面左|画面右|屏幕左|屏幕右|点击这个按钮|点开这个按钮|看这行代码|看这张图/;
const URL_REGEX = /https?:\/\/\S+/i;
const DIRTY_SPEAKER_REGEX = /[〔〕【】[\]<>]/;

function getMinChapterChars(
  targetMinutes: ChapterTargetMinutes | number,
  sourceCharCount: number,
  ttsEngine?: TtsEngine,
  minCharsOverride?: number
): number {
  if (
    typeof minCharsOverride === 'number' &&
    Number.isFinite(minCharsOverride) &&
    minCharsOverride > 0
  ) {
    return Math.round(minCharsOverride);
  }
  const rate = getSpeechRateCharsPerMin(ttsEngine);
  const safeMinutes = Math.max(5, Number(targetMinutes) || 45);
  const idealMin =
    safeMinutes >= 30
      ? Math.max(7500, Math.round(safeMinutes * rate * 0.78))
      : safeMinutes === 10
        ? Math.round(10 * rate * 0.65)
        : Math.round(safeMinutes * rate * 0.68);
  // Scale gracefully on genuinely short sources so AI is never forced to pad fluff
  const scaledBySource = Math.max(240, Math.round(sourceCharCount * 0.28));
  return Math.min(idealMin, scaledBySource);
}

/**
 * Deterministic zero-token quality validator enforcing 6 Skill v2 rules.
 */
export function validateRewriteDraft(
  draft: RewriteDraft,
  options: ValidateRewriteOptions
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  // Rule 1: Non-empty valid chapters, title, outline, cast
  if (!draft.title.trim()) {
    issues.push({ rule: 'chapters_valid', message: '缺少总标题（title）。' });
  }
  if (!Array.isArray(draft.cast) || draft.cast.length === 0) {
    issues.push({
      rule: 'chapters_valid',
      message: '缺少角色阵容（cast），必须列出所有发言角色。',
    });
  }
  if (!Array.isArray(draft.chapters) || draft.chapters.length === 0) {
    issues.push({ rule: 'chapters_valid', message: '未生成任何有效章节（chapters 为空）。' });
    return issues;
  }

  const allSegments: ScriptSegment[] = [];
  for (const ch of draft.chapters) {
    if (!ch.title.trim()) {
      issues.push({ rule: 'chapters_valid', message: `章节 ${ch.index} 缺少标题。` });
    }
    if (!Array.isArray(ch.outline) || ch.outline.length === 0) {
      issues.push({
        rule: 'chapters_valid',
        message: `章节 ${ch.index} 缺少听觉要点摘要（outline）。`,
      });
    }
    if (!Array.isArray(ch.segments) || ch.segments.length === 0) {
      issues.push({
        rule: 'chapters_valid',
        message: `章节 ${ch.index} 缺少台词片段（segments）。`,
      });
      continue;
    }
    allSegments.push(...ch.segments);
  }

  if (allSegments.length === 0) return issues;

  // Rule 2: Pure audio hygiene
  const hygieneViolations: string[] = [];
  for (const seg of allSegments) {
    if (seg.text.includes('**') || seg.text.includes('```')) {
      hygieneViolations.push(
        `台词含 Markdown 符号（** 或 \`\`\`）：「${seg.text.slice(0, 28)}...」`
      );
      break;
    }
    if (URL_REGEX.test(seg.text)) {
      hygieneViolations.push(`台词含 URL 链接：「${seg.text.slice(0, 28)}...」`);
      break;
    }
    if (STAGE_DIRECTION_REGEX.test(seg.text)) {
      hygieneViolations.push(
        `台词含舞台动作括号说明（如笑声/鼓掌）：「${seg.text.slice(0, 28)}...」`
      );
      break;
    }
    if (VISUAL_POINTER_REGEX.test(seg.text)) {
      hygieneViolations.push(`台词含视觉指代词（如看屏幕/如图）：「${seg.text.slice(0, 28)}...」`);
      break;
    }
  }
  for (const msg of hygieneViolations) {
    issues.push({ rule: 'audio_hygiene', message: msg });
  }

  // Rule 3: Role & mode compliance
  const uniqueSpeakers = Array.from(
    new Set(allSegments.map((s) => s.speaker.trim()).filter(Boolean))
  );
  if (uniqueSpeakers.some((spk) => DIRTY_SPEAKER_REGEX.test(spk))) {
    issues.push({
      rule: 'role_mode_compliance',
      message: 'speaker 角色名中包含多余括号字符（〔〕/【】/[]/<>），请只输出纯净角色名。',
    });
  }
  if (
    draft.mode === 'multi' &&
    options.sourceDetectedSpeakers <= 1 &&
    options.requestedMode !== 'multi'
  ) {
    issues.push({
      rule: 'role_mode_compliance',
      message:
        '原始素材仅检测到单人讲述，严禁在用户未强制指定时选用 multi（多人圆桌访谈）；请改为 solo（单人精讲）或 dual（双人对谈）。',
    });
  }
  if (draft.mode === 'solo' && uniqueSpeakers.length !== 1) {
    issues.push({
      rule: 'role_mode_compliance',
      message: `模式为 solo（单人精讲），但实际出现了 ${uniqueSpeakers.length} 位角色（${uniqueSpeakers.join('、')}），必须严格为 1 位角色。`,
    });
  }
  if (draft.mode === 'dual' && uniqueSpeakers.length !== 2) {
    issues.push({
      rule: 'role_mode_compliance',
      message: `模式为 dual（双人对谈），但实际出现了 ${uniqueSpeakers.length} 位角色（${uniqueSpeakers.join('、')}），必须严格为 2 位角色。`,
    });
  }

  // Rule 4: Target audio length budget
  const minCharsPerChapter = getMinChapterChars(
    options.targetChapterMinutes,
    options.sourceCharCount,
    options.ttsEngine,
    options.minCharsOverride
  );
  const totalSpokenChars = allSegments.reduce((sum, s) => sum + s.text.trim().length, 0);
  const avgCharsPerChapter = totalSpokenChars / draft.chapters.length;
  if (avgCharsPerChapter < minCharsPerChapter) {
    issues.push({
      rule: 'length_budget',
      message: `当前平均单章台词仅 ${Math.round(avgCharsPerChapter)} 字，显著低于目标时长（${options.targetChapterMinutes} 分钟，最低需 ≥ ${minCharsPerChapter} 字）的听觉内容饱满度，请补充核心案例、推导细节与自然互动，不要过度压缩。`,
    });
  }

  // Rule 5: Segment length hygiene (<= 260 chars, no empty text)
  const overlongSeg = allSegments.find((s) => s.text.trim().length > 260);
  if (overlongSeg) {
    issues.push({
      rule: 'segment_hygiene',
      message: `存在单段台词超过 260 字（${overlongSeg.text.trim().length} 字），请拆分为 70–180 字的自然短口语段落便于脱屏收听与呼吸停顿。`,
    });
  }
  const emptySeg = allSegments.find((s) => s.text.trim().length === 0);
  if (emptySeg) {
    issues.push({ rule: 'segment_hygiene', message: '存在空台词片段（text 为空）。' });
  }

  // Rule 6: Concise non-empty style cue on every segment
  const missingStyle = allSegments.find((s) => !s.style || !s.style.trim());
  if (missingStyle) {
    issues.push({
      rule: 'style_cues',
      message:
        '每条台词必须包含简短清晰的语气/节奏提示（style，2–8 字，如 沉稳开场、明快追问、转折过渡）。',
    });
  }

  return issues;
}

function escapeYamlScalar(value: string): string {
  const cleaned = value.replace(/\r?\n/g, ' ').trim();
  if (!cleaned) return '""';
  if (/[:#[\]{}&*!|>'"%@`]/.test(cleaned) || /^\s|\s$/.test(cleaned)) {
    return JSON.stringify(cleaned);
  }
  return cleaned;
}

export function formatSegmentsAsTaggedText(segments: ScriptSegment[]): string {
  return segments
    .filter((s) => s.text.trim().length > 0)
    .map((s) => {
      const spk = s.speaker.trim();
      const style = s.style.trim();
      const text = s.text.trim();
      if (!spk || spk === '默认音色') return text;
      return style ? `〔${spk}〕（${style}）${text}` : `〔${spk}〕 ${text}`;
    })
    .join('\n');
}

/**
 * Serializes a RewriteDraft into canonical Skill v2 Markdown with `---` YAML Frontmatter.
 */
export function serializeSkillV2Markdown(
  draft: RewriteDraft,
  meta: { engineHint: TtsEngine; targetMinutes: ChapterTargetMinutes | number }
): string {
  const yamlLines: string[] = [
    '---',
    'protocol: commutecast-v2',
    `title: ${escapeYamlScalar(draft.title)}`,
    `mode: ${draft.mode}`,
    `mode_reason: ${escapeYamlScalar(draft.modeReason)}`,
    `engine_hint: ${meta.engineHint}`,
    `target_minutes: ${meta.targetMinutes}`,
    'cast:',
  ];

  for (const member of draft.cast) {
    yamlLines.push(`  - role: ${escapeYamlScalar(member.role)}`);
    yamlLines.push(`    voice_id: ${escapeYamlScalar(member.voiceId)}`);
    yamlLines.push(`    persona: ${escapeYamlScalar(member.persona)}`);
    if (member.voiceDesignPrompt?.trim()) {
      yamlLines.push(`    voice_design_prompt: ${escapeYamlScalar(member.voiceDesignPrompt)}`);
    }
  }
  yamlLines.push('---');

  const bodyBlocks: string[] = [yamlLines.join('\n'), `# 播客标题：${draft.title}`];

  for (const ch of draft.chapters) {
    const num = String(ch.index).padStart(2, '0');
    const heading = ch.timeRange?.trim()
      ? `## 章节 ${num}｜${ch.timeRange.trim()}｜${ch.title}`
      : `## 章节 ${num}｜${ch.title}`;
    const outlineLines =
      ch.outline.length > 0 ? ch.outline.map((item) => `> - ${item}`) : ['> - 通勤听觉精炼要点'];
    const chSpeakers = Array.from(new Set(ch.segments.map((s) => s.speaker)));
    const roleLines = chSpeakers.map((spk) => {
      const castEntry = draft.cast.find((c) => c.role === spk);
      const hint = ch.roleHints?.[spk] || castEntry?.persona || '自然清晰的播客讲述';
      return `> - ${spk}：${hint}`;
    });

    bodyBlocks.push(
      [
        heading,
        `> 形式：${ch.format}`,
        '> 摘要：',
        ...outlineLines,
        '> 角色：',
        ...roleLines,
        '',
        formatSegmentsAsTaggedText(ch.segments),
      ].join('\n')
    );
  }

  return bodyBlocks.join('\n\n');
}
