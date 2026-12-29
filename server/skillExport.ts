import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.ts';
import {
  getSpeechRateCharsPerMin,
  resolveSpeechPacingProfile,
} from './longVideo/durationBudget.ts';
import { GEMINI_PRESET_VOICES, MIMO_PRESET_VOICES } from './mimoTts.ts';
import type {
  ChapterTargetMinutes,
  PodcastMode,
  PresetVoiceOption,
  SpeechPacingPreset,
  TtsEngine,
  VideoMeta,
  VoiceProfile,
} from './types.ts';
import { detectLocalTtsCapabilities } from './voiceCapabilities.ts';
import { listCustomVoices } from './voices.ts';
import { formatTimestamp } from './windowing.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SKILL_DOC_PATH = path.resolve(__dirname, '../docs/podcast-skill.md');

export interface DynamicVoiceCatalog {
  engine: TtsEngine;
  presets: PresetVoiceOption[];
  customVoices: VoiceProfile[];
  allowCustomVoiceProposal: boolean;
  validVoiceIds: string[];
  catalogMarkdown: string;
}

export async function buildDynamicVoiceCatalog(options?: {
  ttsEngine?: TtsEngine;
}): Promise<DynamicVoiceCatalog> {
  const config = await loadConfig();
  const engine: TtsEngine = options?.ttsEngine ?? config.ttsEngine ?? 'mimo';
  const customVoices = await listCustomVoices();

  let presets: PresetVoiceOption[] = [];
  let allowCustomVoiceProposal = false;

  if (engine === 'mimo') {
    presets = MIMO_PRESET_VOICES;
    allowCustomVoiceProposal = true;
  } else if (engine === 'gemini') {
    presets = GEMINI_PRESET_VOICES;
    allowCustomVoiceProposal = false;
  } else {
    const localCaps = await detectLocalTtsCapabilities({ customVoiceCount: customVoices.length });
    presets = localCaps.presetVoices;
    allowCustomVoiceProposal = true;
  }

  const validVoiceIds = [
    ...presets.map((p) => p.id),
    ...customVoices.map((v) => `library:${v.id}`),
  ];

  const lines: string[] = [`### 当前引擎可用音色清单（引擎：\`${engine}\`）`, ''];

  if (presets.length > 0) {
    lines.push('- **引擎预置音色（直接填写 `voice_id`）**：');
    for (const p of presets) {
      lines.push(`  - \`${p.id}\`：${p.label}（${p.tone}）`);
    }
  } else {
    lines.push(
      '- **引擎预置音色**：当前本地引擎未内置多预置，仍请按内容本质选角（如硬核技术优先 dual），优先从下方音色库选声线或按需提议 `custom:<slug>` 新声线（合成前将做角色-音色匹配校验）。'
    );
  }

  if (customVoices.length > 0) {
    lines.push('- **用户本机音色库（克隆干声，填写 `library:<id>`）**：');
    for (const v of customVoices) {
      lines.push(`  - \`library:${v.id}\`：${v.name}（${v.persona || '用户自定义克隆声线'}）`);
    }
  }

  if (allowCustomVoiceProposal) {
    lines.push(
      '- **允许 AI 按需提议新声线（`custom:<slug>`）**：✅ 允许。请按内容本质选角（勿因本机暂只有 1 个音色就强行降级为单人）；若现有音色不足以区分角色，可将 `voice_id` 设为 `custom:<英文短标识>`（如 `custom:warm_architect`）并填写 `voice_design_prompt`，合成前软件会引导一键生成或上传补齐！'
    );
  } else {
    lines.push(
      `- **允许 AI 按需提议新声线**：❌ 禁用（当前 Gemini TTS 仅支持上述 ${presets.length} 个固定预置音色）。\`cast[].voice_id\` **必须**从上述预置 ID 中选择不同音色区分角色，严禁编造 \`custom:\` 声线。`
    );
  }

  return {
    engine,
    presets,
    customVoices,
    allowCustomVoiceProposal,
    validVoiceIds,
    catalogMarkdown: lines.join('\n'),
  };
}

export function formatChapterTargetGuidance(
  targetMinutes: ChapterTargetMinutes | number = 45,
  ttsEngine?: TtsEngine,
  speechPacing?: SpeechPacingPreset
): string {
  const profile = resolveSpeechPacingProfile(speechPacing);
  const rate = getSpeechRateCharsPerMin(ttsEngine, profile.preset);
  const exactTarget = Math.round(targetMinutes * rate);
  const lowTarget = Math.round(exactTarget * 0.88);
  const highTarget = Math.round(exactTarget * 1.12);
  if (targetMinutes === 10) {
    return `快听精炼 ~10 分钟（${profile.label} ~${rate} 字/分，每章目标约 ${exactTarget.toLocaleString('en-US')} 字，范围 ${lowTarget.toLocaleString('en-US')}–${highTarget.toLocaleString('en-US')} 字）`;
  }
  if (targetMinutes === 20) {
    return `标准深度 ~20 分钟（${profile.label} ~${rate} 字/分，每章目标约 ${exactTarget.toLocaleString('en-US')} 字，范围 ${lowTarget.toLocaleString('en-US')}–${highTarget.toLocaleString('en-US')} 字）`;
  }
  if (targetMinutes === 30) {
    return `长途深聊 ~30 分钟（${profile.label} ~${rate} 字/分，每章目标约 ${exactTarget.toLocaleString('en-US')} 字，范围 ${lowTarget.toLocaleString('en-US')}–${highTarget.toLocaleString('en-US')} 字；若外部网页 AI 单轮输出受限，允许分「上半 / 下半」两轮续写并保持相同 \`## 章节 XX｜...\` 标题，软件会自动合并为同一章）`;
  }
  if (targetMinutes >= 55) {
    return `深度长播客 ~${Math.round(targetMinutes)} 分钟（${profile.label} ~${rate} 字/分，每章目标约 ${exactTarget.toLocaleString('en-US')} 字，范围 ${lowTarget.toLocaleString('en-US')}–${highTarget.toLocaleString('en-US')} 字；建议分多轮续写并沿用相同 \`## 章节 XX｜...\` 标题，软件会自动合并为同一章）`;
  }
  return `30–60 分钟深度播客 · AI 依内容密度自适应（${profile.label} ~${rate} 字/分，默认基准约 ${Math.round(targetMinutes)} 分钟 / ${exactTarget.toLocaleString('en-US')} 字，30–60 分钟区间约 ${Math.round(30 * rate).toLocaleString('en-US')}–${Math.round(60 * rate).toLocaleString('en-US')} 字；不足 25 分钟短素材按原长比例不注水；外部网页 AI 可分「上半 / 下半」或多轮沿用相同 \`## 章节 XX｜...\` 标题续写自动合并）`;
}

export async function loadCanonicalSkillMarkdown(): Promise<string> {
  try {
    return await fs.readFile(SKILL_DOC_PATH, 'utf8');
  } catch {
    return [
      '# CommuteCast Studio 播客改写协作 Skill 与脚本协议（v2）',
      '',
      '请将素材改写为适合开车通勤、做家务、散步、睡前等不看屏幕也能听懂的中文播客脚本，顶部输出 `---` YAML Frontmatter（`protocol: commutecast-v2`、`title`、`mode`、`mode_reason`、`engine_hint`、`target_minutes`、`cast[]`），正文按 `## 章节 XX` 与 `〔角色名〕（语气指导）台词正文` 输出。',
    ].join('\n');
  }
}

export interface ExportSkillOptions {
  meta: VideoMeta;
  timestampedText: string;
  durationSec?: number;
  windowLabel?: string;
  mode?: PodcastMode;
  targetChapterMinutes?: ChapterTargetMinutes;
  ttsEngine?: TtsEngine;
  speechPacing?: SpeechPacingPreset;
  voiceCount?: number;
  voices?: string[];
  customNote?: string;
  listenerProfile?: string;
}

export interface SkillTemplateResult {
  markdown: string;
  engine: TtsEngine;
  allowCustomVoiceProposal: boolean;
  voices: Array<{ id: string; label: string; kind: 'preset' | 'library'; tone?: string }>;
}

const MODE_LABELS: Record<PodcastMode, string> = {
  auto: 'AI 内容驱动判断（硬核底层/编译器/内存/架构演讲默认双人对谈 dual，由搭档替听众打断追问大白话；轻松单人综述用 solo；多演讲合集用固定 1–2 主播串讲，严禁单人演讲编造 multi，且勿因本地当前音色少就降级选角！）',
  solo: '单人电台精讲（严格 1 角色：主播）',
  dual: '双人深度对谈（严格 2 角色：主播 + 搭档，严格交替发言）',
  multi: '多人圆桌访谈（2–4 角色：主持人 + 嘉宾）',
};

const TECH_LISTENING_GUIDANCE =
  '- **纯听觉脱屏与防泄词硬约束**：每段只讲透 1 个小点（70–160 字，严禁念出「听觉小锚点/分节进度」等内部提示词，严禁提及「幻灯片/Slide/PPT/把镜头转」）；先用 1 句生活类比讲透机制（如 IPC/SIMD/位图）再抛性能指标；人物与项目首次登场必做 1 句身份介绍，绝不出现未介绍的幽灵前向引用；每条 `style` 限 2–6 字单标签。';

export async function buildSkillTemplateMarkdown(options?: {
  ttsEngine?: TtsEngine;
  mode?: PodcastMode;
  targetChapterMinutes?: ChapterTargetMinutes;
  speechPacing?: SpeechPacingPreset;
  listenerProfile?: string;
}): Promise<SkillTemplateResult> {
  const [skillDoc, catalog, config] = await Promise.all([
    loadCanonicalSkillMarkdown(),
    buildDynamicVoiceCatalog({ ttsEngine: options?.ttsEngine }),
    loadConfig(),
  ]);
  const mode: PodcastMode = options?.mode ?? 'auto';
  const targetMinutes: ChapterTargetMinutes = options?.targetChapterMinutes ?? 45;
  const speechPacing: SpeechPacingPreset = options?.speechPacing ?? config.speechPacing;
  const listenerProfile = (options?.listenerProfile ?? config.listenerProfile)?.trim() ?? '';

  const contextLines: string[] = [
    '## 运行时动态补充栏（CommuteCast Studio Skill v2 实时模板）',
    '',
    `- **收听场景**：开车通勤、做家务、散步、睡前等不看屏幕也能听懂的纯听觉中文播客`,
    `- **期望播客形式**：${MODE_LABELS[mode]}`,
    `- **单章目标音频时长与字数预算**：${formatChapterTargetGuidance(targetMinutes, catalog.engine, speechPacing)}`,
    TECH_LISTENING_GUIDANCE,
    ...(listenerProfile
      ? [
          `- **听众背景与讲解偏好（请严格按此知识水位与节奏定制，且仍遵守忠实原意铁律）**：\n  ${listenerProfile.replace(/\n+/g, '\n  ')}`,
        ]
      : []),
    `- **顶部 YAML Frontmatter 规范**：请务必以 \`---\` 包裹输出 \`protocol: commutecast-v2\`、\`title\`、\`mode\`、\`mode_reason\`、\`engine_hint: ${catalog.engine}\`、\`target_minutes: ${targetMinutes}\` 与 \`cast\`（含 \`role\`、\`voice_id\`、\`persona\`${catalog.allowCustomVoiceProposal ? '，按需含 `voice_design_prompt`' : ''}）。`,
    '',
    catalog.catalogMarkdown,
    '',
    '## 使用说明',
    '',
    '请把要改写的文章、字幕或转写正文粘贴在下方，然后直接按 Skill v2 协议输出完整播客脚本（无需再发额外解释）。',
  ];

  const voices: SkillTemplateResult['voices'] = [
    ...catalog.presets.map((p) => ({
      id: p.id,
      label: p.label,
      kind: 'preset' as const,
      tone: p.tone,
    })),
    ...catalog.customVoices.map((v) => ({
      id: `library:${v.id}`,
      label: v.name,
      kind: 'library' as const,
      tone: v.persona || undefined,
    })),
  ];

  return {
    markdown: [skillDoc.trim(), '---', contextLines.join('\n'), ''].join('\n\n'),
    engine: catalog.engine,
    allowCustomVoiceProposal: catalog.allowCustomVoiceProposal,
    voices,
  };
}

export async function buildSkillExportMarkdown(options: ExportSkillOptions): Promise<string> {
  const [skillDoc, catalog, config] = await Promise.all([
    loadCanonicalSkillMarkdown(),
    buildDynamicVoiceCatalog({ ttsEngine: options.ttsEngine }),
    loadConfig(),
  ]);
  const mode = options.mode ?? 'auto';
  const targetMinutes: ChapterTargetMinutes = options.targetChapterMinutes ?? 45;
  const speechPacing: SpeechPacingPreset = options.speechPacing ?? config.speechPacing;
  const durationMin = options.durationSec ? Math.round(options.durationSec / 60) : 0;
  const isLongForm = durationMin > 60 && !options.windowLabel;

  const contextLines: string[] = [
    '## 运行时动态补充栏（CommuteCast Studio Skill v2 自动注入）',
    '',
    '- **收听场景**：开车通勤、做家务、散步、睡前等不看屏幕也能听懂的纯听觉中文播客',
    `- **期望播客形式**：${MODE_LABELS[mode]}`,
    '- **多人模式红线**：仅当原始素材本身包含 ≥ 2 位真实发言人（访谈、对谈、圆桌）或用户显式指定时，才允许使用 `multi`；单人演讲/单人文章严禁虚构 3+ 人圆桌。',
    `- **单章目标音频时长与字数预算**：${formatChapterTargetGuidance(targetMinutes, catalog.engine, speechPacing)}`,
    '- **分章铁律（区分输入分窗与输出章节）**：45 分钟「输入分窗」仅用于安全投喂长字幕；输出章节以最终音频时长为基准——若原素材仅 20–30 分钟且目标为 20–30 分钟一章，请保留丰富细节与案例合并为 **1 个饱满深度章**，不要硬拆成多个 7 分钟碎章；超长大会则按主题合并演讲以凑足目标时长。',
    TECH_LISTENING_GUIDANCE,
    `- **顶部 YAML Frontmatter 规范**：请务必以 \`---\` 包裹输出 \`protocol: commutecast-v2\`、\`title\`、\`mode\`、\`mode_reason\`、\`engine_hint: ${catalog.engine}\`、\`target_minutes: ${targetMinutes}\` 与 \`cast\`（含 \`role\`、\`voice_id\`、\`persona\`${catalog.allowCustomVoiceProposal ? '，按需含 `voice_design_prompt`' : ''}）。`,
  ];

  if (typeof options.voiceCount === 'number' && options.voiceCount > 0) {
    contextLines.push(`- **用户可用音色数参考**：${options.voiceCount} 个`);
  }
  if (options.voices && options.voices.length > 0) {
    contextLines.push(`- **用户补充音色人设**：${options.voices.join('；')}`);
  }
  const listenerProfile = (options.listenerProfile ?? config.listenerProfile)?.trim() ?? '';
  if (listenerProfile) {
    contextLines.push(
      `- **听众背景与讲解偏好（请严格按此知识水位与节奏定制，且仍遵守忠实原意铁律）**：\n  ${listenerProfile.replace(/\n+/g, '\n  ')}`
    );
  }
  if (options.customNote?.trim()) {
    contextLines.push(`- **用户额外要求**：${options.customNote.trim()}`);
  }
  if (isLongForm) {
    contextLines.push(
      `- **超长素材提醒（约 ${durationMin} 分钟）**：请严格执行协议中的「模式 B 两步协作法」——先输出完整「章节规划菜单」（每章按约 ${targetMinutes} 分钟成片规划），等我回复要生成的章节后再按 Skill v2 协议逐章输出播客稿。`
    );
  } else {
    contextLines.push(
      '- **输出指引**：本份素材可直接执行「模式 A」，一次性按 Skill v2 标准协议（含顶部 YAML Frontmatter）输出完整播客脚本。'
    );
  }

  contextLines.push('', catalog.catalogMarkdown);

  const metaLines: string[] = [
    '## 素材元信息',
    '',
    `- **标题**：${options.meta.title}`,
    `- **作者 / 频道**：${options.meta.author}`,
  ];
  if (options.meta.url) metaLines.push(`- **来源链接**：${options.meta.url}`);
  if (options.durationSec) {
    metaLines.push(
      `- **总时长**：${formatTimestamp(options.durationSec)}（约 ${durationMin} 分钟）`
    );
  }
  if (options.windowLabel) {
    metaLines.push(`- **当前分窗**：${options.windowLabel}`);
  }
  if (options.meta.description?.trim()) {
    metaLines.push(
      '',
      '### 视频简介 / 背景参考',
      '',
      options.meta.description.trim().slice(0, 6000)
    );
  }

  return [
    skillDoc.trim(),
    '---',
    contextLines.join('\n'),
    '---',
    metaLines.join('\n'),
    '---',
    '## 完整带时间戳原始字幕 / 转写正文',
    '',
    options.timestampedText.trim(),
    '',
  ].join('\n\n');
}
