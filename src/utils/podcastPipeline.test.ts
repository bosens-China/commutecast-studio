import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_PROMPT_PRESETS,
  DEFAULT_VOICE_SPEAKER,
  buildOptimizationPrompt,
  chunkScriptForTts,
  createWavFromPcm,
  extractShortDescriptionFromHtml,
  extractYouTubeVideoId,
  formatScriptAsTaggedText,
  formatTimestamp,
  formatTranscriptLines,
  isValidYouTubeUrl,
  mergeWavBuffers,
  parsePodcastScript,
  parseWavBuffer,
  parseYouTubeCaptionXml,
  syncSpeakerVoiceConfigs,
} from './podcastPipeline';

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
  // 0.1s mono 16-bit PCM = 2400 samples * 2 bytes = 4800 bytes
  const pcmA = new Uint8Array(4800).fill(1);
  const pcmB = new Uint8Array(4800).fill(2);
  const wavA = createWavFromPcm(pcmA, sampleRate, 1, 16);
  const wavB = createWavFromPcm(pcmB, sampleRate, 1, 16);

  const { wavBytes, durationSec } = mergeWavBuffers([wavA, wavB], 100);
  const parsed = parseWavBuffer(wavBytes);
  assert.equal(parsed.sampleRate, 24000);
  assert.equal(parsed.numChannels, 1);
  // 0.1s + 0.1s gap + 0.1s = 0.3s -> 14400 bytes PCM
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

  // Pure plain text without speaker markers -> DEFAULT_VOICE_SPEAKER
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
  assert.ok(out.includes('〔小明〕'));
  assert.ok(out.includes('多讲一点显卡显存细节'));
  assert.ok(out.includes('测试视频标题'));
  assert.ok(out.includes('00:00 开场与 Qwen3-ASR 实测'));
  assert.ok(out.includes('原始字幕文本示例'));
});
