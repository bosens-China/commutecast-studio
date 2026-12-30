import type { ChapterTargetMinutes, PodcastMode, TranscriptLine, TranscriptWindow } from '../types';
import { formatTimestamp, formatTranscriptLines } from './youtube';

export { DEFAULT_VOICE_SPEAKER, parseChapterPodcastScript } from './scriptParser';

const CHAPTER_TARGET_OPTIONS: Record<
  ChapterTargetMinutes,
  { label: string; shortLabel: string; charBudget: number; rangeLabel: string }
> = {
  10: {
    label: '精炼 10 分钟（~3,100 字）',
    shortLabel: '10 分钟',
    charBudget: 3100,
    rangeLabel: '约 9–11 分钟（2,800–3,400 中文字）',
  },
  20: {
    label: '标准深度 20 分钟（~6,200 字）',
    shortLabel: '20 分钟',
    charBudget: 6200,
    rangeLabel: '约 18–22 分钟（5,600–6,800 中文字）',
  },
  30: {
    label: '深度长聊 30 分钟（~9,300 字）',
    shortLabel: '30 分钟',
    charBudget: 9300,
    rangeLabel: '约 27–33 分钟（8,400–10,200 中文字）',
  },
  45: {
    label: '30–45 分钟深度播客 · AI 自适应（默认 ~45 分钟 / ~13,950 字）',
    shortLabel: '30–45 分钟',
    charBudget: 13950,
    rangeLabel: '约 30–45 分钟（按内容密度自适应，9,300–13,950 中文字）',
  },
  60: {
    label: '超长深度 60 分钟（~18,600 字）',
    shortLabel: '60 分钟',
    charBudget: 18600,
    rangeLabel: '约 55–62 分钟（17,000–19,200 中文字）',
  },
};

export const PODCAST_MODE_LABELS: Record<PodcastMode, { label: string; description: string }> = {
  auto: {
    label: 'AI 自动判断（推荐）',
    description: '单人演讲/大会/纪录片默认单人深度精讲，双人访谈用对谈，仅真实 3+ 人用圆桌',
  },
  solo: {
    label: '单人深度精讲',
    description: '单人演讲、大会、纪录片默认，1 位主播高密度连贯拆解',
  },
  dual: {
    label: '双人深度对谈',
    description: '原生访谈还原或平等同行对谈（非捧哏问答），双声线互补碰撞',
  },
  multi: {
    label: '多人圆桌访谈',
    description: '仅限原素材包含真实 3+ 位独立发言人的圆桌或论坛',
  },
};

export interface SkillPromptVoicePersona {
  name: string;
  voiceId?: string;
  description?: string;
}

interface SkillPromptPackageOptions {
  transcript: string;
  timestampedText?: string;
  videoTitle?: string;
  videoAuthor?: string;
  videoDescription?: string;
  durationSec?: number;
  windowLabel?: string;
  mode?: PodcastMode;
  targetChapterMinutes?: ChapterTargetMinutes;
  targetDurationLabel?: string;
  listenerProfile?: string;
  customNote?: string;
  engineHint?: string;
  allowCustomVoiceProposal?: boolean;
  availableVoiceCount?: number;
  voicePersonas?: SkillPromptVoicePersona[];
}

const SENTENCE_END_REGEX = /[。！？.!?…」”"’']$/;

export function splitTranscriptIntoWindows(
  lines: TranscriptLine[],
  windowMinutes = 45
): TranscriptWindow[] {
  const cleaned = lines.filter((line) => line.text.trim().length > 0);
  if (cleaned.length === 0) return [];

  const clampedMinutes = Math.min(60, Math.max(30, Math.round(windowMinutes) || 45));
  const windowSec = clampedMinutes * 60;
  const maxOvershootSec = 120;

  const windows: TranscriptWindow[] = [];
  let bucket: TranscriptLine[] = [];
  let bucketStartSec = cleaned[0].startSec;

  const flushBucket = () => {
    if (bucket.length === 0) return;
    const startSec = bucket[0].startSec;
    const endSec = bucket[bucket.length - 1].startSec;
    const { cleanText, timestampedText } = formatTranscriptLines(bucket);
    const index = windows.length;
    windows.push({
      index,
      startSec,
      endSec,
      label: `片段 ${String(index + 1).padStart(2, '0')}｜${formatTimestamp(startSec)} - ${formatTimestamp(endSec)}`,
      charCount: cleanText.length,
      text: cleanText,
      timestampedText,
    });
    bucket = [];
  };

  for (let i = 0; i < cleaned.length; i++) {
    const line = cleaned[i];
    if (bucket.length === 0) bucketStartSec = line.startSec;
    bucket.push(line);

    if (i === cleaned.length - 1) {
      flushBucket();
      break;
    }

    const elapsed = line.startSec - bucketStartSec;
    const endsSentence = SENTENCE_END_REGEX.test(line.text.trim());
    const nextElapsed = cleaned[i + 1].startSec - bucketStartSec;
    if (elapsed >= windowSec && (endsSentence || nextElapsed - windowSec >= maxOvershootSec)) {
      flushBucket();
    }
  }

  return windows;
}

const CANONICAL_SKILL_V2_BASE = `# CommuteCast Studio 播客改写协作 Skill（v2 · YAML Frontmatter）

你是一位资深中文播客总编。听众**正在开车通勤、做家务、散步或睡前闭眼收听，完全看不到任何视频画面**。
请将原始素材重构为**纯听觉友好、逻辑清晰、不易犯困、可直接交给多角色 TTS 朗读**的中文播客脚本。

## 核心铁律
1. **严格忠实原作者原意与事实（第一底线）**：完整保留原作者核心观点、论证主线与关键数据，严禁歪曲立场、删减核心论据或凭空编造；所有生活类比与背景补充须服务于帮听众听懂原意。
2. **彻底去视觉化与防提示词泄露**：严禁“看屏幕左边/如图所示/点开这个按钮/看这页幻灯片”等视觉指代词，严禁将“听觉小锚点/下一节/上一节”等内部规则词念进台词。
3. **具体小例子落地与因果闭环**：代码或流程演示讲「输入→转换→解决的痛点」；架构与流程图按「入口到出口」口播；抽象或跨领域机制先拆清关键名词并配 1 个具体小例子再报指标；看似矛盾的现象必补齐中间阈值差防逻辑跳步。
4. **首登场身份介绍与陌生名词/英文词自然科普**：人物、项目或机构首次登场用 1 句话交代定位；保留真实行业/技术英文词不强行硬译，首次出现时自然顺嘴用 1 句大白话交代背景与用途，杜绝未介绍先引用的幽灵前向引用。
5. **单位本地化与发音友好**：计量单位转为中文日常说法（如 gigabytes→G、milliseconds→毫秒、billion→十亿）；避免让 TTS 读劈叉的符号堆叠或裸念带多点号/下划线的长标识符。
6. **校验专有名词**：结合素材简介与上下文修正自动字幕错字；若具备联网能力，遇不确定的专名先核实再写。
7. **口语短段与呼吸感**：每轮发言 **70–150 字（约 18–35 秒，硬上限 ≤ 240 字）**，每段只讲透 1 个小点，每 2–3 个要点用自然口语帮听众捋顺主线。
8. **内容驱动形式约束**：
   - 单人演讲、大会分享、教程、商业评论、科普与纪录片默认用 \`solo\`（单人深度精讲）；
   - 仅原生双人访谈或用户显式指定时用 \`dual\`（平等同行切磋，严禁“懂王+小白捧哏”），并在 \`mode_reason\` 说明理由；
   - **严禁在单人素材中擅自使用 \`multi\`（多人圆桌访谈）**，仅当原素材本身包含真实 3+ 位独立发言人时才允许使用 \`multi\`；
   - 混合型长视频可在具体章节下用 \`> 形式：...\` 单独覆盖。
9. **输出章节以真实成片音频时长为准（内置黄金脱屏语速 ~310 字/分）**：长视频按内容密度产出 30–45 分钟深度单章（9,300–13,950 字），不足 25 分钟的短素材按原长比例不注水，切勿硬拆碎章。
10. **纯净朗读文本与简洁语气标签**：台词正文严禁加粗（**）、代码块、URL、Emoji 或舞台动作说明（如“（笑声）”）；语气标签控制在 2–6 字。

## 标准输出协议（Skill v2）
必须以 \`---\` YAML Frontmatter 开头，正文使用 \`## 章节\` 与 \`〔角色名〕（语气指导）台词\`（同时兼容旧版无 Frontmatter 格式）：

\`\`\`markdown
---
protocol: commutecast-v2
title: 25字以内总标题
mode: solo
mode_reason: 原素材为单人深度分享，采用单人精讲保证逻辑连贯不断流
engine_hint: gemini
target_minutes: 45
cast:
  - role: 主播
    voice_id: Kore
    persona: 沉稳清晰，擅长搭建框架与拆解因果
---

## 章节 01｜00:00:00 - 00:35:00｜章节标题
> 摘要：
> - 核心要点 1
> - 核心要点 2

〔主播〕（沉稳开场）纯口语台词正文……
\`\`\``;

export function buildSkillPromptPackage(options: SkillPromptPackageOptions): string {
  const {
    transcript,
    timestampedText,
    videoTitle,
    videoAuthor,
    videoDescription,
    durationSec,
    windowLabel,
    mode = 'auto',
    targetChapterMinutes = 45,
    targetDurationLabel,
    listenerProfile,
    customNote,
    engineHint,
    allowCustomVoiceProposal,
    availableVoiceCount,
    voicePersonas,
  } = options;

  const isLongForm = Boolean(durationSec && durationSec > 3600 && !windowLabel);
  const modeInfo = PODCAST_MODE_LABELS[mode];
  const targetMeta = CHAPTER_TARGET_OPTIONS[targetChapterMinutes] ?? CHAPTER_TARGET_OPTIONS[45];

  const dynamicLines: string[] = ['## 运行时动态补充栏（由软件自动生成）'];
  dynamicLines.push(`- 播客模式：${mode}（${modeInfo.label} · ${modeInfo.description}）`);
  dynamicLines.push(
    mode === 'auto'
      ? '- 形式约束：请结合素材发言人数与内容密度判断，并在 mode_reason 说明原因；单人素材严禁用 multi。'
      : '- 形式约束：用户已显式指定形式，请严格遵循。'
  );
  if (engineHint?.trim()) dynamicLines.push(`- 当前 TTS 引擎：${engineHint.trim()}`);
  dynamicLines.push(
    `- 目标单章音频时长：${targetDurationLabel?.trim() || targetMeta.rangeLabel}（目标约 ${targetMeta.charBudget.toLocaleString()} 中文字）`
  );
  dynamicLines.push(
    '- 章节粒度原则：若素材本身与目标时长相近，请保持为 1 个饱满深度章，切勿硬拆成多个碎章；超长大会按主题合并至目标时长。'
  );
  if (targetChapterMinutes >= 30) {
    dynamicLines.push(
      `- 30–45 分钟长章防截断策略：若单次回复难以写满 ~${targetMeta.charBudget.toLocaleString()} 字，请分「上半 / 下半」或多轮连续输出，并沿用完全相同的 \`## 章节 01｜...\` 标题（续写轮勿重复开场寒暄），软件会自动无缝合并为一章。`
    );
  }
  if (typeof availableVoiceCount === 'number' && availableVoiceCount > 0) {
    dynamicLines.push(`- 可用音色数量：${availableVoiceCount}`);
  }
  if (voicePersonas && voicePersonas.length > 0) {
    dynamicLines.push('- 当前引擎可用 voice_id 与音色人设：');
    for (const p of voicePersonas) {
      dynamicLines.push(
        `  - ${p.voiceId ? `voice_id="${p.voiceId}" ` : ''}${p.name}${p.description ? `（${p.description}）` : ''}`
      );
    }
  }
  if (allowCustomVoiceProposal === true) {
    dynamicLines.push(
      '- 自定义声线提案：允许！若现有音色均不契合角色，可在 `cast[]` 中写 `voice_id: custom:<英文slug>` 并附带 `voice_design_prompt: <音色描述>`，软件第 3 步将提供一键生成入库。'
    );
  } else if (allowCustomVoiceProposal === false) {
    dynamicLines.push(
      '- 自定义声线提案：禁止！当前引擎仅支持上方固定 `voice_id` 列表，请直接从列表中选择。'
    );
  }
  if (listenerProfile?.trim()) {
    dynamicLines.push(
      `- 听众背景与讲解偏好（请严格按此知识水位与节奏定制，且仍遵守忠实原意铁律）：\n  ${listenerProfile.trim().replace(/\n+/g, '\n  ')}`
    );
  }
  if (customNote?.trim()) dynamicLines.push(`- 用户补充要求：${customNote.trim()}`);

  const workflowLines: string[] = ['## 本次协作流程指令'];
  if (isLongForm) {
    workflowLines.push(
      `本素材总时长约 ${formatTimestamp(durationSec ?? 0)}（超过 60 分钟）。请先输出章节规划菜单询问我想先生成哪几章，待我点菜后再按 Skill v2 协议逐章生成。`
    );
  } else {
    workflowLines.push(
      windowLabel
        ? `当前为已切分输入窗口「${windowLabel}」，请按目标单章时长（${targetMeta.shortLabel} / ~${targetMeta.charBudget.toLocaleString()} 字）按 Skill v2 输出。`
        : `本素材时长 ≤ 60 分钟，请直接按 Skill v2 协议生成约 ${targetMeta.shortLabel}（~${targetMeta.charBudget.toLocaleString()} 字）的饱满播客稿。`
    );
  }

  const metaLines: string[] = ['## 素材元信息'];
  if (videoTitle?.trim()) metaLines.push(`- 标题：${videoTitle.trim()}`);
  if (videoAuthor?.trim()) metaLines.push(`- 作者 / 频道：${videoAuthor.trim()}`);
  if (durationSec && durationSec > 0) metaLines.push(`- 总时长：${formatTimestamp(durationSec)}`);
  if (windowLabel?.trim()) metaLines.push(`- 当前输入窗口：${windowLabel.trim()}`);
  if (videoDescription?.trim()) {
    metaLines.push('', '### 视频简介 / 描述', videoDescription.trim().slice(0, 6000));
  }

  const sourceSection = [
    '## 原始字幕 / 转写正文',
    '```text',
    timestampedText?.trim() || transcript.trim(),
    '```',
  ].join('\n');

  return [
    CANONICAL_SKILL_V2_BASE,
    dynamicLines.join('\n'),
    workflowLines.join('\n'),
    metaLines.join('\n'),
    sourceSection,
  ].join('\n\n---\n\n');
}
