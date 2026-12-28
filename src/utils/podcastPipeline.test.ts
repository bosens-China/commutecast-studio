import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_PROMPT_PRESETS,
  DEFAULT_VOICE_SPEAKER,
  buildOptimizationPrompt,
  buildSkillPromptPackage,
  chunkScriptForTts,
  createWavFromPcm,
  estimateReadingMinutes,
  estimateSpeechMinutes,
  extractShortDescriptionFromHtml,
  extractYouTubeVideoId,
  formatScriptAsTaggedText,
  formatTimestamp,
  formatTranscriptLines,
  isValidYouTubeUrl,
  mergeWavBuffers,
  parseChapterPodcastScript,
  parsePodcastScript,
  parseWavBuffer,
  parseYouTubeCaptionXml,
  splitTranscriptIntoWindows,
  syncSpeakerVoiceConfigs,
} from './podcastPipeline';
import { resolveDirectScriptTitle } from './scriptParser';

test('extractYouTubeVideoId validates official YouTube hosts and rejects non-YouTube URLs', () => {
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://youtu.be/abcDEF123_-?t=42'), 'abcDEF123_-');
  assert.equal(extractYouTubeVideoId('https://m.youtube.com/shorts/1234567890A'), '1234567890A');
  assert.equal(extractYouTubeVideoId('http://127.0.0.1:8000/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(extractYouTubeVideoId('https://evil.example.com/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(extractYouTubeVideoId('javascript:alert(1)'), null);
  assert.equal(isValidYouTubeUrl('not-a-url'), false);
});

test('parseYouTubeCaptionXml cleans entities, deduplicates repeats, and formats timestamps', () => {
  const xml = `
    <transcript>
      <text start="0.5" dur="2.0">Hello &amp; welcome</text>
      <text start="2.5" dur="2.0">Hello &amp; welcome</text>
      <text start="65.2" dur="3.0">Let&#39;s talk about Qwen3-ASR.</text>
    </transcript>
  `;
  const lines = parseYouTubeCaptionXml(xml);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].text, 'Hello & welcome');
  assert.equal(lines[1].text, "Let's talk about Qwen3-ASR.");

  const formatted = formatTranscriptLines(lines);
  assert.match(formatted.timestampedText, /\[00:00\] Hello & welcome/);
  assert.match(formatted.timestampedText, /\[01:05\] Let's talk about Qwen3-ASR\./);
  assert.equal(formatTimestamp(3661), '01:01:01');
});

test('splitTranscriptIntoWindows splits long transcripts at sentence boundaries without cutting mid-sentence', () => {
  assert.deepEqual(splitTranscriptIntoWindows([], 45), []);

  const lines = [
    { startSec: 0, text: 'Opening talk starts here' },
    { startSec: 1795, text: 'still inside the same sentence' },
    { startSec: 1815, text: 'and finishes cleanly right here.' },
    { startSec: 1825, text: 'Second topic begins now.' },
    { startSec: 3650, text: 'Wrapping up the second window cleanly.' },
  ];

  const windows = splitTranscriptIntoWindows(lines, 30);
  assert.equal(windows.length, 2);
  assert.equal(windows[0].index, 0);
  assert.equal(windows[0].startSec, 0);
  // Boundary should wait for the sentence end at 1815s rather than cutting at 1795s
  assert.equal(windows[0].endSec, 1815);
  assert.ok(windows[0].text.includes('finishes cleanly right here.'));
  assert.ok(windows[0].timestampedText.includes('[30:15]'));
  assert.equal(windows[0].charCount, windows[0].text.length);
  assert.match(windows[0].label, /片段 01｜00:00 - 30:15/);

  assert.equal(windows[1].index, 1);
  assert.equal(windows[1].startSec, 1825);
  assert.ok(windows[1].text.includes('Second topic begins now.'));
});

test('buildSkillPromptPackage injects dynamic context and switches to 2-step flow when > 60 min', () => {
  const shortPkg = buildSkillPromptPackage({
    transcript: '短素材字幕正文',
    videoTitle: '端侧语音实测',
    mode: 'dual',
    targetDurationLabel: '6–8 分钟',
    customNote: '保留内存对比数据',
    availableVoiceCount: 2,
    voicePersonas: [
      { name: '主播', description: '沉稳清晰' },
      { name: '搭档', description: '轻松好奇' },
    ],
    durationSec: 1800,
  });

  assert.ok(shortPkg.includes('双人深度对谈'));
  assert.ok(shortPkg.includes('6–8 分钟'));
  assert.ok(shortPkg.includes('保留内存对比数据'));
  assert.ok(shortPkg.includes('可用音色数量：2'));
  assert.ok(shortPkg.includes('主播（沉稳清晰）'));
  assert.ok(shortPkg.includes('直接按 Skill v2 协议生成约 30–60 分钟'));
  assert.ok(!shortPkg.includes('先输出章节规划菜单'));

  const longPkg = buildSkillPromptPackage({
    transcript: '10 小时大会回放字幕',
    videoTitle: 'ViteConf 2026',
    mode: 'auto',
    availableVoiceCount: 1,
    durationSec: 36900,
  });

  assert.ok(longPkg.includes('先输出章节规划菜单'));
  assert.ok(longPkg.includes('AI 自动判断（推荐）'));
  assert.ok(longPkg.includes('严禁在单人素材中擅自使用 `multi`'));
});

test('parseChapterPodcastScript parses canonical Markdown multi-chapter protocol with styles and role hints', () => {
  const md = `# 播客标题：ViteConf 2026 核心干货通勤播客

## 章节 01｜00:00:00 - 00:42:15｜尤雨溪：Agent 时代的开发工具
> 形式：双人晨间对谈
> 摘要：
> - Vite 周下载量已突破 1.5 亿
> - AI Agent 时代工具链速度至关重要
> 角色：
> - 主播：沉稳清晰，擅长搭结构
> - 搭档：轻快好奇，擅长追问细节

〔主播〕（沉稳开场）早上好，今天一起拆解 ViteConf 2026。
〔搭档〕（好奇追问）这跟平时用的 Vite 有啥关系？

## 章节 02｜00:42:15 - 01:28:00｜Rolldown 与 Oxc 底层演进
> 形式：单人电台精讲
> 摘要：
> - Rust 工具链全面落地

〔主播〕这一章没有显式括号语气指导，应继承角色默认风格。
`;

  const doc = parseChapterPodcastScript(md);
  assert.equal(doc.hasChapters, true);
  assert.equal(doc.podcastTitle, 'ViteConf 2026 核心干货通勤播客');
  assert.equal(doc.chapters.length, 2);

  const ch1 = doc.chapters[0];
  assert.equal(ch1.index, 1);
  assert.equal(ch1.timeRange, '00:00:00 - 00:42:15');
  assert.equal(ch1.title, '尤雨溪：Agent 时代的开发工具');
  assert.equal(ch1.format, '双人晨间对谈');
  assert.deepEqual(ch1.outline, ['Vite 周下载量已突破 1.5 亿', 'AI Agent 时代工具链速度至关重要']);
  assert.equal(ch1.roleHints.length, 2);
  assert.equal(ch1.segments.length, 2);
  assert.equal(ch1.segments[0].speaker, '主播');
  assert.equal(ch1.segments[0].style, '沉稳开场');
  assert.equal(ch1.segments[0].text, '早上好，今天一起拆解 ViteConf 2026。');
  assert.equal(ch1.segments[1].speaker, '搭档');
  assert.equal(ch1.segments[1].style, '好奇追问');

  const ch2 = doc.chapters[1];
  assert.equal(ch2.index, 2);
  assert.equal(ch2.format, '单人电台精讲');
  assert.equal(ch2.segments.length, 1);
  assert.equal(ch2.segments[0].speaker, '主播');
  assert.equal(ch2.segments[0].text, '这一章没有显式括号语气指导，应继承角色默认风格。');
});

test('parsePodcastScript parses multi-speaker lines including markdown bold and Chinese colons', () => {
  const raw = `
    **主播**：早上好，欢迎收听今天的通勤播客。
    嘉宾A: 大家好，今天我们聊聊本地语音模型在 M1 Pro 上的实测表现。
    [搭档]: 听起来很实用，具体需要多少内存呢？
  `;
  const segments = parsePodcastScript(raw);
  assert.equal(segments.length, 3);
  assert.equal(segments[0].speaker, '主播');
  assert.equal(segments[1].speaker, '嘉宾A');
  assert.equal(segments[2].speaker, '搭档');

  const voices = syncSpeakerVoiceConfigs(['主播', '嘉宾A', '搭档'], []);
  assert.equal(voices.length, 3);
  assert.equal(voices[0].cloudVoice, 'Kore');
  assert.equal(voices[1].cloudVoice, 'Puck');
});

test('chunkScriptForTts splits long scripts into bounded chunks without losing text', () => {
  const longSentence = '这是一段测试播客内容，用来验证超长文本分段是否按标点安全切分。'.repeat(12);
  const chunks = chunkScriptForTts(
    [
      { id: '1', speaker: '主播', style: '稳重', text: longSentence },
      { id: '2', speaker: '搭档', style: '活泼', text: '确实非常清晰！' },
    ],
    120
  );
  assert.ok(chunks.length >= 3);
  for (const chunk of chunks) {
    assert.ok(chunk.charCount <= 120);
  }
  const reconstructed = chunks.flatMap((c) => c.segments.map((s) => s.text)).join('');
  assert.ok(reconstructed.includes('确实非常清晰！'));
});

test('mergeWavBuffers produces valid RIFF/WAVE binary with expected stitched duration', () => {
  const sampleRate = 24000;
  const pcmA = new Uint8Array(4800).fill(1);
  const pcmB = new Uint8Array(4800).fill(2);
  const wavA = createWavFromPcm(pcmA, sampleRate, 1, 16);
  const wavB = createWavFromPcm(pcmB, sampleRate, 1, 16);

  const { wavBytes, durationSec } = mergeWavBuffers([wavA, wavB], 100);
  const parsed = parseWavBuffer(wavBytes);
  assert.equal(parsed.sampleRate, 24000);
  assert.equal(parsed.numChannels, 1);
  assert.equal(parsed.pcmData.byteLength, 14400);
  assert.ok(Math.abs(durationSec - 0.3) < 0.001);
});

test('parsePodcastScript prioritizes canonical 〔角色名〕 syntax and falls back to 默认音色 for plain text', () => {
  const taggedRaw = `
    〔小明〕 早上好，今天路上我们聊聊端侧语音模型。
    〔小李〕没错，12G 显存串行运行完全够用。
  `;
  const taggedSegments = parsePodcastScript(taggedRaw);
  assert.equal(taggedSegments.length, 2);
  assert.equal(taggedSegments[0].speaker, '小明');
  assert.equal(taggedSegments[0].text, '早上好，今天路上我们聊聊端侧语音模型。');
  assert.equal(taggedSegments[1].speaker, '小李');
  assert.equal(taggedSegments[1].text, '没错，12G 显存串行运行完全够用。');

  const roundTrip = formatScriptAsTaggedText(taggedSegments);
  assert.equal(
    roundTrip,
    '〔小明〕 早上好，今天路上我们聊聊端侧语音模型。\n〔小李〕 没错，12G 显存串行运行完全够用。'
  );

  const plainRaw = `
    这是一段没有任何角色标记的纯文本内容，适合直接用默认音色朗读。
    第二段同样没有角色前缀，也应当归入默认音色。
  `;
  const plainSegments = parsePodcastScript(plainRaw);
  assert.equal(plainSegments.length, 2);
  assert.equal(plainSegments[0].speaker, DEFAULT_VOICE_SPEAKER);
  assert.equal(plainSegments[1].speaker, DEFAULT_VOICE_SPEAKER);

  const defaultVoices = syncSpeakerVoiceConfigs([DEFAULT_VOICE_SPEAKER], []);
  assert.equal(defaultVoices[0].speaker, DEFAULT_VOICE_SPEAKER);
  assert.equal(defaultVoices[0].cloudVoice, 'Kore');
  assert.equal(defaultVoices[0].localVoice, 'default');
});

test('extractShortDescriptionFromHtml decodes escaped YouTube description strings cleanly', () => {
  const html =
    '{"videoDetails":{"title":"Demo","shortDescription":"第一行简介\\n00:00 开场 \\"重点\\"\\n链接: https://example.com"}}';
  const desc = extractShortDescriptionFromHtml(html);
  assert.equal(desc, '第一行简介\n00:00 开场 "重点"\n链接: https://example.com');
  assert.equal(extractShortDescriptionFromHtml('<html>no description</html>'), undefined);
});

test('buildOptimizationPrompt includes preset instructions, custom note, title, description, and transcript', () => {
  const out = buildOptimizationPrompt(
    BUILTIN_PROMPT_PRESETS[0],
    '原始字幕文本示例',
    '多讲一点显卡显存细节',
    '测试视频标题',
    '这是视频简介章节：00:00 开场与 Qwen3-ASR 实测'
  );
  assert.ok(out.includes('〔主播〕'));
  assert.ok(out.includes('代码/架构图/对比图听觉转译'));
  assert.ok(out.includes('多讲一点显卡显存细节'));
  assert.ok(out.includes('测试视频标题'));
  assert.ok(out.includes('00:00 开场与 Qwen3-ASR 实测'));
  assert.ok(out.includes('原始字幕文本示例'));
});

test('estimateSpeechMinutes calculates realistic durations for Chinese, English, and bilingual transcripts', () => {
  assert.equal(estimateSpeechMinutes(''), 0);
  assert.equal(estimateSpeechMinutes('   '), 0);

  // 240 Chinese chars -> ~1 min; 480 Chinese chars -> ~2 min
  assert.equal(estimateSpeechMinutes('今天早上开车听播客非常轻松。'.repeat(18)), 1);
  assert.equal(estimateSpeechMinutes('今天早上开车听播客非常轻松。'.repeat(37)), 2);

  // 1500 English words (~8k-9k chars) -> ~10 min (NOT 35+ min from dividing chars by 240)
  const englishTranscript = 'hello world testing speech duration words '.repeat(250); // 1500 words
  assert.equal(estimateSpeechMinutes(englishTranscript), 10);

  // Mixed: 240 CJK chars (1 min) + 300 English words (2 min) -> 3 min
  const mixed = `${'晨途播客测试文字'.repeat(30)} ${'word '.repeat(300)}`;
  assert.equal(estimateSpeechMinutes(mixed), 3);

  // Backwards compatibility for estimateReadingMinutes
  assert.equal(estimateReadingMinutes(0), 0);
  assert.equal(estimateReadingMinutes(480), 2);
});

test('parseChapterPodcastScript strips accidental AI thinking preamble before canonical headings', () => {
  const withPreamble = `Okay, let me think about how to rewrite this ViteConf talk.
I should keep the tone conversational and remove visual references.

# 播客标题：ViteConf 2026 精华拆解

## 章节 01｜00:00:00 - 00:25:00｜尤雨溪主题演讲
> 形式：双人晨间对谈
> 摘要：
> - Vite+ 统一前端工具链方向

〔主播〕（沉稳开场）早上好，今天聊 ViteConf 2026。
〔搭档〕（好奇追问）这次最重磅的发布是什么？`;

  const doc = parseChapterPodcastScript(withPreamble);
  assert.equal(doc.hasChapters, true);
  assert.equal(doc.podcastTitle, 'ViteConf 2026 精华拆解');
  assert.equal(doc.chapters.length, 1);
  assert.equal(doc.chapters[0].segments.length, 2);
  assert.equal(doc.chapters[0].segments[0].speaker, '主播');
  assert.equal(doc.chapters[0].segments[1].speaker, '搭档');
  assert.ok(
    doc.chapters[0].segments.every(
      (s) => s.speaker !== DEFAULT_VOICE_SPEAKER && !s.text.includes('let me think')
    )
  );
});

test('buildSkillPromptPackage injects chapter target duration budget and 30-60 min continuation guidance', () => {
  const pkg10 = buildSkillPromptPackage({
    transcript: '测试素材内容',
    targetChapterMinutes: 10,
  });
  assert.ok(pkg10.includes('2,800 字'));
  assert.ok(pkg10.includes('切勿硬拆'));
  assert.ok(!pkg10.includes('30–60 分钟长章防截断策略'));

  const pkg30 = buildSkillPromptPackage({
    transcript: '测试素材内容',
    targetChapterMinutes: 30,
  });
  assert.ok(pkg30.includes('8,400 字'));
  assert.ok(pkg30.includes('30–60 分钟长章防截断策略'));
  assert.ok(pkg30.includes('上半'));
  assert.ok(pkg30.includes('下半'));
});

test('parseChapterPodcastScript preserves role hints and merges consecutive continuation chapter headings', () => {
  const twoPart = `# 播客标题：ViteConf 深度单章

## 章节 01｜00:00:00 - 00:25:00｜尤雨溪主题演讲（上半）
> 形式：双人晨间对谈
> 摘要：
> - Vite+ 统一工具链
> 角色：
> - 主播：沉稳清晰，擅长搭建框架
> - 搭档：轻快好奇，擅长追问细节

〔主播〕上半场先聊工具链背景。
〔搭档〕那 Vite+ 到底解决什么痛点？

## 章节 01｜00:00:00 - 00:25:00｜尤雨溪主题演讲（下半）
> 摘要：
> - Rolldown 与 Oxc 实测提速

〔主播〕下半场继续拆解构建耗时对比。
〔搭档〕这个提升非常惊人！`;

  const doc = parseChapterPodcastScript(twoPart);
  assert.equal(doc.chapters.length, 1);
  const ch = doc.chapters[0];
  assert.equal(ch.segments.length, 4);
  assert.equal(ch.roleHints.length, 2);
  assert.equal(ch.segments[0].style, '沉稳清晰，擅长搭建框架');
  assert.equal(ch.segments[3].style, '轻快好奇，擅长追问细节');
  assert.deepEqual(ch.outline, ['Vite+ 统一工具链', 'Rolldown 与 Oxc 实测提速']);
});

test('parseChapterPodcastScript parses Skill v2 YAML Frontmatter with custom voice proposals and mode override', () => {
  const v2 = `Thinking preamble before frontmatter should be ignored.

---
protocol: commutecast-v2
title: ViteConf 2026 核心精华
mode: dual
mode_reason: 原演讲概念密集，双人追问更适合开车理解
engine_hint: mimo
target_minutes: 20
cast:
  - role: 主播
    voice_id: 白桦
    persona: 沉稳清晰，擅长搭结构
  - role: 搭档
    voice_id: custom:curious_engineer
    persona: 轻快好奇的前端工程师
    voice_design_prompt: 二十多岁明快女声，语速略快，充满好奇心
---

## 章节 01｜00:00:00 - 00:25:00｜尤雨溪主题演讲
> 形式：单人电台精讲
> 摘要：
> - Vite+ 统一工具链

〔主播〕（沉稳开场）今天一起拆解 ViteConf 2026。
〔搭档〕（好奇追问）Vite+ 到底解决了什么痛点？`;

  const doc = parseChapterPodcastScript(v2);
  assert.equal(doc.protocol, 'commutecast-v2');
  assert.equal(doc.podcastTitle, 'ViteConf 2026 核心精华');
  assert.equal(doc.mode, 'dual');
  assert.equal(doc.modeReason, '原演讲概念密集，双人追问更适合开车理解');
  assert.equal(doc.engineHint, 'mimo');
  assert.equal(doc.targetMinutes, 20);
  assert.equal(doc.cast?.length, 2);
  assert.equal(doc.cast?.[0].voiceId, '白桦');
  assert.equal(doc.cast?.[1].voiceId, 'custom:curious_engineer');
  assert.equal(doc.cast?.[1].voiceDesignPrompt, '二十多岁明快女声，语速略快，充满好奇心');

  assert.equal(doc.chapters.length, 1);
  assert.equal(doc.chapters[0].format, '单人电台精讲');
  assert.equal(doc.chapters[0].segments.length, 2);
  assert.equal(doc.chapters[0].roleHints[1].voiceId, 'custom:curious_engineer');
});

test('buildSkillPromptPackage v2 injects voice catalog and allowCustomVoiceProposal rules', () => {
  const mimoPkg = buildSkillPromptPackage({
    transcript: '测试单人演讲',
    engineHint: 'mimo',
    allowCustomVoiceProposal: true,
    voicePersonas: [{ name: '白桦', voiceId: '白桦', description: '沉稳男声' }],
  });
  assert.ok(mimoPkg.includes('protocol: commutecast-v2'));
  assert.ok(mimoPkg.includes('voice_id="白桦"'));
  assert.ok(mimoPkg.includes('自定义声线提案：允许'));
  assert.ok(mimoPkg.includes('严禁在单人素材中擅自使用 `multi`'));

  const geminiPkg = buildSkillPromptPackage({
    transcript: '测试单人演讲',
    engineHint: 'gemini',
    allowCustomVoiceProposal: false,
    voicePersonas: [{ name: 'Kore', voiceId: 'Kore', description: '知性主播' }],
  });
  assert.ok(geminiPkg.includes('自定义声线提案：禁止'));
});

test('resolveDirectScriptTitle extracts YAML frontmatter title, Markdown H1 title, or falls back cleanly', () => {
  // 1. YAML frontmatter title takes priority over H1
  const yamlScript = `---
protocol: commutecast-v2
title: ViteConf 2026 开场精选
mode: solo
---

# 备用一级标题

〔主播〕早上好，今天聊聊 ViteConf。`;
  assert.equal(resolveDirectScriptTitle(yamlScript), 'ViteConf 2026 开场精选');
  assert.equal(resolveDirectScriptTitle(yamlScript, '手动覆盖标题'), '手动覆盖标题');

  // 2. Markdown # H1 extraction (both plain H1 and with ## chapters underneath)
  const h1WithChapters = `# 我的声音克隆试听 · ViteConf 2026 开场

## 章节 01｜开场试听
〔我的声音〕早上好，这是一段声音克隆试听。`;
  const h1Doc = parseChapterPodcastScript(h1WithChapters);
  assert.equal(h1Doc.podcastTitle, '我的声音克隆试听 · ViteConf 2026 开场');
  assert.equal(h1Doc.chapters.length, 1);
  assert.equal(h1Doc.chapters[0].segments.length, 1);
  assert.equal(resolveDirectScriptTitle(h1WithChapters), '我的声音克隆试听 · ViteConf 2026 开场');

  // 3. Explicit # 标题： prefix extraction without chapters
  const explicitPrefix = `# 标题：端侧语音合成实测
〔主播〕今天直接听效果。`;
  assert.equal(resolveDirectScriptTitle(explicitPrefix), '端侧语音合成实测');

  // 4. Plain text without frontmatter or H1 falls back to default
  const plainScript = `〔主播〕这是一段没有任何标题的纯台词稿。
〔搭档〕那应该使用默认回退标题。`;
  assert.equal(resolveDirectScriptTitle(plainScript), '直接文本播客');
  assert.equal(resolveDirectScriptTitle(plainScript, '   '), '直接文本播客');
  assert.equal(resolveDirectScriptTitle(plainScript, '', '自定义兜底'), '自定义兜底');
});
