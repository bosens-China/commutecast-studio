import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { closeDb } from './db/database.ts';
import { resolveSpeechPacingProfile } from './longVideo/durationBudget.ts';
import { synthesizeWithMimo } from './mimoTts.ts';
import { synthesizeGeminiBatches, synthesizeMimoSegments } from './synthesizeEngines.ts';
import { synthesizeCloudTts } from './tts.ts';
import {
  buildRetryPromptDirective,
  estimateSpokenDurationSec,
  evaluateClipSanity,
  inspectAudioClip,
  inspectPcmWavBuffer,
  normalizeTextForTts,
  synthesizeClipWithHarness,
} from './ttsHarness.ts';
import type { AppConfig, ScriptSegment } from './types.ts';
import { getUsageSummary, resetUsageLedger } from './usage.ts';

let tempHome = '';
const originalHome = process.env.COMMUTECAST_HOME;
const savedEnvs = {
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GEMINI_FREE_API_KEY: process.env.GEMINI_FREE_API_KEY,
  GEMINI_PAID_API_KEY: process.env.GEMINI_PAID_API_KEY,
  MIMO_API_KEY: process.env.MIMO_API_KEY,
};

before(async () => {
  tempHome = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-tts-harness-'));
  process.env.COMMUTECAST_HOME = tempHome;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_FREE_API_KEY;
  delete process.env.GEMINI_PAID_API_KEY;
  delete process.env.MIMO_API_KEY;
});

after(async () => {
  if (originalHome === undefined) delete process.env.COMMUTECAST_HOME;
  else process.env.COMMUTECAST_HOME = originalHome;
  for (const [k, v] of Object.entries(savedEnvs)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  closeDb(tempHome);
  await fs.rm(tempHome, { recursive: true, force: true });
});

/** Builds a valid 16-bit mono PCM WAV buffer with configurable audible/silent segments. */
function buildSyntheticWav(
  segments: Array<{ durationSec: number; amplitude: number }>,
  options?: { sampleRate?: number; extraJunkChunk?: boolean; streamingDataSize?: boolean }
): Buffer {
  const sampleRate = options?.sampleRate ?? 24000;
  const totalSamples = segments.reduce((sum, s) => sum + Math.round(s.durationSec * sampleRate), 0);
  const dataBytes = totalSamples * 2;
  const junkChunk = options?.extraJunkChunk
    ? Buffer.from('JUNK\x04\x00\x00\x00abcd', 'ascii')
    : Buffer.alloc(0);
  const header = Buffer.alloc(36);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + junkChunk.byteLength + dataBytes, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // byteRate
  header.writeUInt16LE(2, 32); // blockAlign
  header.writeUInt16LE(16, 34); // bitsPerSample

  const dataHeader = Buffer.alloc(8);
  dataHeader.write('data', 0, 'ascii');
  dataHeader.writeUInt32LE(options?.streamingDataSize ? 0xffffffff : dataBytes, 4);

  const pcm = Buffer.alloc(dataBytes);
  let sampleIdx = 0;
  for (const seg of segments) {
    const count = Math.round(seg.durationSec * sampleRate);
    for (let i = 0; i < count; i++, sampleIdx++) {
      const val = Math.round(
        Math.sin((2 * Math.PI * 440 * sampleIdx) / sampleRate) * seg.amplitude * 32767
      );
      pcm.writeInt16LE(Math.max(-32768, Math.min(32767, val)), sampleIdx * 2);
    }
  }
  return Buffer.concat([header, junkChunk, dataHeader, pcm]);
}

describe('TTS Input Normalization (Domain-Agnostic & Engine-Aware)', () => {
  it('separates Roman-colliding acronyms with spaces for MiMo across tech, finance, and medical/daily domains', () => {
    const tech = normalizeTextForTts('用 CLI 工具跑 CI/CD 流水线，结合 ML 模型校验 ID 权限。', {
      engine: 'mimo',
    });
    assert.equal(tech, '用 C L I 工具跑 C I/C D 流水线，结合 M L 模型校验 I D 权限。');

    const finance = normalizeTextForTts(
      '投资组合里有 CD 存单，DC 养老计划，MD 总监常看 ETF 和 GDP。',
      {
        engine: 'mimo',
      }
    );
    assert.equal(finance, '投资组合里有 C D 存单，D C 养老计划，M D 总监常看 ETF 和 GDP。');

    const medicalDaily = normalizeTextForTts(
      '急诊 IV 输液，测 VI 指标，尺码选 XL 或 2XL，长度 60 CM 和 60CM，容量 500ML。',
      {
        engine: 'mimo',
      }
    );
    assert.equal(
      medicalDaily,
      '急诊 I V 输液，测 V I 指标，尺码选 X L 或 2 X L，长度 60 C M 和 60 C M，容量 500 M L。'
    );
  });

  it('preserves genuine Roman ordinals, English uppercase words, and hex literals', () => {
    const text =
      'World War II 之后，Stage IV 病例、Phase II 试验、Chapter IV、第 IV 章、II 型糖尿病、IV 期临床、路易 XIV 世，以及 MIX、CIVIL、0xCD 保持原样。';
    const out = normalizeTextForTts(text, { engine: 'mimo' });
    assert.equal(out, text);
  });

  it('does NOT split Roman-colliding acronyms for Gemini or Local engines', () => {
    const raw = '**CLI** 和 `ID` 在 CI/CD 与 XL 尺码里保持原样。';
    assert.equal(
      normalizeTextForTts(raw, { engine: 'gemini' }),
      'CLI 和 ID 在 CI/CD 与 XL 尺码里保持原样。'
    );
    assert.equal(
      normalizeTextForTts(raw, { engine: 'local' }),
      'CLI 和 ID 在 CI/CD 与 XL 尺码里保持原样。'
    );
  });

  it('stabilizes punctuation and softens short runaway questions on retry attempt >= 2', () => {
    const firstRetry = normalizeTextForTts('是什么原因？！……', {
      engine: 'mimo',
      stabilizeRetry: true,
      retryAttempt: 1,
      previousAnomalies: ['runaway'],
    });
    assert.equal(firstRetry, '是什么原因？。');

    const secondRetry = normalizeTextForTts('是什么原因？', {
      engine: 'mimo',
      stabilizeRetry: true,
      retryAttempt: 2,
      previousAnomalies: ['runaway'],
    });
    assert.equal(secondRetry, '是什么原因。');
    assert.ok(buildRetryPromptDirective(1, ['runaway'])?.includes('切勿自行回答问题'));
    assert.ok(buildRetryPromptDirective(1, ['truncated'])?.includes('不要跳过或提前截断'));
  });
});

describe('Zero-Subprocess PCM WAV Inspector & Acoustic Sanity Gate', () => {
  it('accurately measures WAV duration, RMS, internal silence, and trailing silence without ffprobe', () => {
    const wav = buildSyntheticWav(
      [
        { durationSec: 1.5, amplitude: 0.4 },
        { durationSec: 3.2, amplitude: 0.0 },
        { durationSec: 1.5, amplitude: 0.4 },
        { durationSec: 2.6, amplitude: 0.0 },
      ],
      { extraJunkChunk: true }
    );
    const metrics = inspectPcmWavBuffer(wav);
    assert.ok(metrics);
    assert.equal(metrics.format, 'pcm-wav');
    assert.ok(Math.abs(metrics.durationSec - 8.8) < 0.05);
    assert.ok((metrics.maxInternalSilenceSec ?? 0) >= 3.1);
    assert.ok((metrics.trailingSilenceSec ?? 0) >= 2.5);
    assert.ok((metrics.rmsDb ?? -99) > -20);

    const streamingWav = buildSyntheticWav([{ durationSec: 2.0, amplitude: 0.3 }], {
      streamingDataSize: true,
    });
    const streamMetrics = inspectPcmWavBuffer(streamingWav);
    assert.ok(streamMetrics && Math.abs(streamMetrics.durationSec - 2.0) < 0.05);

    // Malformed WAV header with byteRate > 0 but sampleRate === 0 must be rejected cleanly
    const malformedWav = Buffer.from(streamingWav);
    malformedWav.writeUInt32LE(0, 24); // sampleRate = 0 while byteRate remains > 0
    assert.equal(inspectPcmWavBuffer(malformedWav), null);
  });

  it('falls back to external duration probe for non-WAV / MP3 buffers', async () => {
    const fakeMp3 = Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x10' + 'x'.repeat(256));
    let probedPath = '';
    const metrics = await inspectAudioClip(fakeMp3, 'audio/mpeg', {
      fallbackProbe: async (p) => {
        probedPath = p;
        return 4.32;
      },
    });
    assert.equal(metrics.format, 'other');
    assert.equal(metrics.durationSec, 4.32);
    assert.ok(probedPath.endsWith('.mp3'));
  });

  it('passes healthy clips (including fast Gemini cadence) and catches runaway, truncation, dead silence, and abnormal silence', () => {
    // 1. Short Gemini clip at fast 0.53x cadence (6 chars -> 0.75s, verified by @tts-bench)
    const fastShort = evaluateClipSanity(
      '是什么原因？',
      { durationSec: 0.75, byteLength: 36000, format: 'pcm-wav', rmsDb: -16, silenceRatio: 0.1 },
      255
    );
    assert.equal(fastShort.ok, true);

    // 2. Runaway short-question hallucination (6 chars -> 6.08s)
    const runawayShort = evaluateClipSanity(
      '是什么倡议？',
      { durationSec: 6.08, byteLength: 290000, format: 'pcm-wav', rmsDb: -18, silenceRatio: 0.2 },
      255
    );
    assert.equal(runawayShort.ok, false);
    assert.ok(runawayShort.anomalies.includes('runaway'));

    // 3. Runaway medium hallucination (44 chars -> 21.12s)
    const medText =
      '那你觉得这种技术架构上的演进，对普通一线研发团队的日常工作，到底会带来哪些最直接的影响呢？';
    assert.ok(
      estimateSpokenDurationSec(medText, 255) > 8 && estimateSpokenDurationSec(medText, 255) < 13
    );
    const runawayMed = evaluateClipSanity(
      medText,
      {
        durationSec: 21.12,
        byteLength: 1000000,
        format: 'pcm-wav',
        rmsDb: -18,
        silenceRatio: 0.15,
      },
      255
    );
    assert.equal(runawayMed.ok, false);
    assert.ok(runawayMed.anomalies.includes('runaway'));

    // 4. Severe truncation (100 chars -> 2.1s)
    const longText =
      '今天我们来聊一聊全球半导体供应链在过去五年里的结构性变化，从晶圆代工的资本开支周期，到先进封装产能的瓶颈，再到下游终端需求的冷暖交替，其实每一环都和大家的消费电子价格息息相关。';
    const truncated = evaluateClipSanity(
      longText,
      { durationSec: 2.1, byteLength: 100000, format: 'pcm-wav', rmsDb: -16, silenceRatio: 0.1 },
      255
    );
    assert.equal(truncated.ok, false);
    assert.ok(truncated.anomalies.includes('truncated'));

    // 5. Dead silence WAV
    const silentWav = buildSyntheticWav([{ durationSec: 2.0, amplitude: 0.0 }]);
    const dead = evaluateClipSanity('这是一段测试语音。', inspectPcmWavBuffer(silentWav)!, 255);
    assert.equal(dead.ok, false);
    assert.ok(dead.anomalies.includes('dead_silence'));

    // 6. Abnormal internal silence inside single clip
    const gapWav = buildSyntheticWav([
      { durationSec: 1.5, amplitude: 0.4 },
      { durationSec: 3.1, amplitude: 0.0 },
      { durationSec: 1.5, amplitude: 0.4 },
    ]);
    const gapReport = evaluateClipSanity(
      '这段音频中间出现了超过三秒的异常冷场停顿，需要被拦截。',
      inspectPcmWavBuffer(gapWav)!,
      255
    );
    assert.equal(gapReport.ok, false);
    assert.ok(gapReport.anomalies.includes('abnormal_silence'));
  });
});

describe('Harness Auto-Retry, Best Candidate & Cross-Engine Fallback', () => {
  it('retries runaway clip with stabilized prompt directive and succeeds on retry', async () => {
    const seenInputs: Array<{ text: string; promptDirective?: string }> = [];
    const runawayWav = buildSyntheticWav([{ durationSec: 6.2, amplitude: 0.35 }]);
    const cleanWav = buildSyntheticWav([{ durationSec: 1.7, amplitude: 0.35 }]);
    let calls = 0;

    const result = await synthesizeClipWithHarness({
      rawText: '是什么原因？',
      engine: 'mimo',
      charsPerMin: 255,
      maxRetries: 2,
      synthesize: async (input) => {
        seenInputs.push({ text: input.text, promptDirective: input.promptDirective });
        calls++;
        return {
          audioBytes: calls === 1 ? runawayWav : cleanWav,
          mimeType: 'audio/wav',
        };
      },
    });

    assert.equal(result.sanity.ok, true);
    assert.equal(result.attempts, 2);
    assert.equal(result.retried, true);
    assert.equal(result.usedFallback, false);
    assert.equal(seenInputs[0].promptDirective, undefined);
    assert.ok(seenInputs[1].promptDirective?.includes('切勿自行回答问题'));
  });

  it('picks the best-scoring candidate when all attempts have mild anomalies and no fallback is configured', async () => {
    const w1 = buildSyntheticWav([{ durationSec: 9.0, amplitude: 0.35 }]);
    const w2 = buildSyntheticWav([{ durationSec: 5.0, amplitude: 0.35 }]);
    const w3 = buildSyntheticWav([{ durationSec: 7.5, amplitude: 0.35 }]);
    const seq = [w1, w2, w3];
    let idx = 0;
    let diagnosticMsg = '';

    const result = await synthesizeClipWithHarness({
      rawText: '是什么原因？',
      engine: 'mimo',
      charsPerMin: 255,
      maxRetries: 2,
      synthesize: async () => ({ audioBytes: seq[idx++], mimeType: 'audio/wav' }),
      onDiagnostic: (msg) => {
        diagnosticMsg = msg;
      },
    });

    assert.equal(result.attempts, 2); // attempt index 1 -> 2nd call had 5.0s (best score among runaway clips)
    assert.ok(Math.abs(result.durationSec - 5.0) < 0.05);
    assert.ok(diagnosticMsg.includes('选用最佳候选'));
  });

  it('falls back to Gemini when MiMo persistently produces dead silence or severe runaway', async () => {
    const deadWav = buildSyntheticWav([{ durationSec: 2.0, amplitude: 0.0 }]);
    const goodGeminiWav = buildSyntheticWav([{ durationSec: 1.8, amplitude: 0.4 }]);
    let fallbackText = '';

    const result = await synthesizeClipWithHarness({
      rawText: '用 CLI 检查 ID。',
      engine: 'mimo',
      charsPerMin: 255,
      maxRetries: 1,
      synthesize: async () => ({ audioBytes: deadWav, mimeType: 'audio/wav' }),
      fallback: {
        engine: 'gemini',
        synthesize: async ({ text }) => {
          fallbackText = text;
          return { audioBytes: goodGeminiWav, mimeType: 'audio/wav' };
        },
      },
    });

    assert.equal(result.usedFallback, true);
    assert.equal(result.fallbackEngine, 'gemini');
    assert.equal(result.sanity.ok, true);
    // Gemini fallback receives clean unsplit acronyms
    assert.equal(fallbackText, '用 CLI 检查 ID。');
  });

  it('fails fast on deterministic 4xx client/param/auth errors without burning retries or fallback', async () => {
    let primaryCalls = 0;
    let fallbackCalls = 0;
    let retryEvents = 0;

    await assert.rejects(
      () =>
        synthesizeClipWithHarness({
          rawText: '测试参数错误快速失败。',
          engine: 'mimo',
          charsPerMin: 255,
          maxRetries: 2,
          synthesize: async () => {
            primaryCalls++;
            const err = new Error('小米 MiMo TTS 返回 HTTP 400: Param Incorrect') as Error & {
              status?: number;
            };
            err.status = 400;
            throw err;
          },
          fallback: {
            engine: 'gemini',
            synthesize: async () => {
              fallbackCalls++;
              return {
                audioBytes: buildSyntheticWav([{ durationSec: 2, amplitude: 0.3 }]),
                mimeType: 'audio/wav',
              };
            },
          },
          onRetry: () => {
            retryEvents++;
          },
        }),
      /HTTP 400/
    );

    assert.equal(primaryCalls, 1);
    assert.equal(retryEvents, 0);
    assert.equal(fallbackCalls, 0);

    // Transient 503 still retries and falls back gracefully
    let transientCalls = 0;
    let transientFallbackCalls = 0;
    const recovered = await synthesizeClipWithHarness({
      rawText: '测试瞬时故障重试并回退。',
      engine: 'mimo',
      charsPerMin: 255,
      maxRetries: 1,
      synthesize: async () => {
        transientCalls++;
        const err = new Error('HTTP 503 Service Unavailable') as Error & { status?: number };
        err.status = 503;
        throw err;
      },
      fallback: {
        engine: 'gemini',
        synthesize: async () => {
          transientFallbackCalls++;
          return {
            audioBytes: buildSyntheticWav([{ durationSec: 2.8, amplitude: 0.3 }]),
            mimeType: 'audio/wav',
          };
        },
      },
    });
    assert.equal(transientCalls, 2);
    assert.equal(transientFallbackCalls, 1);
    assert.equal(recovered.usedFallback, true);
  });

  it('rejects empty_audio fallback when all primary attempts threw (best === null)', async () => {
    let fallbackCalls = 0;
    await assert.rejects(
      () =>
        synthesizeClipWithHarness({
          rawText: '主引擎报错且兜底返回空音频。',
          engine: 'mimo',
          charsPerMin: 255,
          maxRetries: 1,
          synthesize: async () => {
            const err = new Error('HTTP 503 Service Unavailable') as Error & { status?: number };
            err.status = 503;
            throw err;
          },
          fallback: {
            engine: 'gemini',
            synthesize: async () => {
              fallbackCalls++;
              return { audioBytes: Buffer.alloc(0), mimeType: 'audio/wav' };
            },
          },
        }),
      /HTTP 503/
    );
    assert.equal(fallbackCalls, 1);
  });

  it('fails fast on HTTP 409, Gemini key/policy rejections, and local TTS unreachable/timeout errors', async () => {
    const cases: Array<{ label: string; makeErr: () => Error }> = [
      {
        label: 'HTTP 409 VoiceCastingBlockedError',
        makeErr: () => Object.assign(new Error('多角色音色重复冲突（HTTP 409）'), { status: 409 }),
      },
      {
        label: 'local TTS timeout',
        makeErr: () => new Error('本地 TTS 服务请求超时（600s），请检查模型负载。'),
      },
      {
        label: 'local TTS unreachable',
        makeErr: () => new Error('无法连接本地 TTS 服务（http://127.0.0.1:8001）'),
      },
      {
        label: 'Gemini missing key / policy rejection',
        makeErr: () => new Error('尚未配置 Gemini API Key，请前往设置填写。'),
      },
    ];

    for (const tc of cases) {
      let primaryCalls = 0;
      let retryEvents = 0;
      let fallbackCalls = 0;
      await assert.rejects(() =>
        synthesizeClipWithHarness({
          rawText: '测试快速失败边界。',
          engine: 'local',
          charsPerMin: 255,
          maxRetries: 2,
          synthesize: async () => {
            primaryCalls++;
            throw tc.makeErr();
          },
          fallback: {
            engine: 'gemini',
            synthesize: async () => {
              fallbackCalls++;
              return {
                audioBytes: buildSyntheticWav([{ durationSec: 2, amplitude: 0.3 }]),
                mimeType: 'audio/wav',
              };
            },
          },
          onRetry: () => {
            retryEvents++;
          },
        })
      );
      assert.equal(primaryCalls, 1, `${tc.label}: should not retry`);
      assert.equal(retryEvents, 0, `${tc.label}: should not emit onRetry`);
      assert.equal(fallbackCalls, 0, `${tc.label}: should not invoke fallback`);
    }
  });
});

describe('MiMo VoiceClone Protocol', () => {
  it('sends reference audio as data URL in audio.voice and plain user prompt (no input_audio block)', async () => {
    const prevFetch = globalThis.fetch;
    process.env.MIMO_API_KEY = 'sk-mimo-voiceclone-test';
    const goodWav = buildSyntheticWav([{ durationSec: 2.2, amplitude: 0.35 }]);
    let capturedBody: {
      model?: string;
      audio?: { format?: string; voice?: string };
      messages?: Array<{ role?: string; content?: unknown }>;
    } = {};

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body || '{}')) as typeof capturedBody;
      return new Response(
        JSON.stringify({
          choices: [{ message: { audio: { data: goodWav.toString('base64'), format: 'wav' } } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const refB64 = Buffer.from('fake-wav-sample').toString('base64');
      await synthesizeWithMimo({
        text: '测试声音克隆协议。',
        mode: 'voiceclone',
        referenceAudioBase64: refB64,
        referenceMimeType: 'audio/wav',
        promptDirective: '请严格逐字朗读下方台词。',
      });
      assert.equal(capturedBody.model, 'mimo-v2.5-tts-voiceclone');
      assert.equal(capturedBody.audio?.voice, `data:audio/wav;base64,${refB64}`);
      assert.equal(capturedBody.messages?.[0]?.role, 'user');
      assert.equal(typeof capturedBody.messages?.[0]?.content, 'string');
      assert.ok(String(capturedBody.messages?.[0]?.content).includes('请严格逐字朗读下方台词'));
      assert.equal(capturedBody.messages?.[1]?.role, 'assistant');

      // MP3 reference audio uses audio/mpeg data URL
      await synthesizeWithMimo({
        text: '测试 MP3 干声克隆。',
        mode: 'voiceclone',
        referenceAudioBase64: refB64,
        referenceMimeType: 'audio/mpeg',
      });
      assert.equal(capturedBody.audio?.voice, `data:audio/mpeg;base64,${refB64}`);

      // Missing referenceAudioBase64 fails fast with status 400
      await assert.rejects(
        () => synthesizeWithMimo({ text: '缺少干声', mode: 'voiceclone' }),
        (err: Error & { status?: number }) => err.status === 400
      );
    } finally {
      globalThis.fetch = prevFetch;
      delete process.env.MIMO_API_KEY;
    }
  });
});

describe('Engine Integration: MiMo Harness & Gemini Multi-Speaker Fix', () => {
  it('synthesizeMimoSegments normalizes spoken text only, preserves displayed segments, and retries runaway clips', async () => {
    const prevFetch = globalThis.fetch;
    process.env.MIMO_API_KEY = 'sk-mimo-harness-test';
    const prevFree = process.env.GEMINI_FREE_API_KEY;
    const prevPaid = process.env.GEMINI_PAID_API_KEY;
    const prevGem = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_FREE_API_KEY;
    delete process.env.GEMINI_PAID_API_KEY;
    delete process.env.GEMINI_API_KEY;

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-mimo-harness-'));
    const capturedRequests: Array<{ user: string; assistant: string }> = [];
    const runawayWav = buildSyntheticWav([{ durationSec: 15.0, amplitude: 0.35 }]);
    const goodWav = buildSyntheticWav([{ durationSec: 4.5, amplitude: 0.35 }]);
    let callIdx = 0;

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body || '{}')) as {
        messages?: Array<{ role: string; content: string }>;
      };
      capturedRequests.push({
        user: parsed.messages?.[0]?.content ?? '',
        assistant: parsed.messages?.[1]?.content ?? '',
      });
      callIdx++;
      const wav = callIdx === 1 ? runawayWav : goodWav;
      return new Response(
        JSON.stringify({
          choices: [{ message: { audio: { data: wav.toString('base64'), format: 'wav' } } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const cleanSegments: ScriptSegment[] = [
        {
          id: 'seg-1',
          speaker: '主讲人',
          style: '自然清晰',
          text: '用 CLI 工具检查 CI/CD 和用户 ID。',
        },
      ];
      const res = await synthesizeMimoSegments({
        jobId: 'job-harness-1',
        segDir: tmpDir,
        config: {
          mimoModel: 'mimo-v2.5-tts',
          mimoBaseUrl: 'https://api.xiaomimimo.com/v1',
        } as AppConfig,
        pacingProfile: resolveSpeechPacingProfile('balanced'),
        cleanSegments,
        uniqueSpeakers: ['主讲人'],
        bindingsMap: new Map(),
      });

      assert.equal(capturedRequests.length, 2);
      assert.ok(capturedRequests[0].assistant.includes('C L I'));
      assert.ok(capturedRequests[0].assistant.includes('C I/C D'));
      assert.ok(capturedRequests[0].assistant.includes('I D'));
      assert.ok(capturedRequests[1].user.includes('切勿自行回答问题'));
      // Displayed segment text MUST remain untouched
      assert.equal(cleanSegments[0].text, '用 CLI 工具检查 CI/CD 和用户 ID。');
      assert.ok(Math.abs(res.clipTimings[0].durationSec - 4.5) < 0.05);
    } finally {
      globalThis.fetch = prevFetch;
      delete process.env.MIMO_API_KEY;
      if (prevFree !== undefined) process.env.GEMINI_FREE_API_KEY = prevFree;
      if (prevPaid !== undefined) process.env.GEMINI_PAID_API_KEY = prevPaid;
      if (prevGem !== undefined) process.env.GEMINI_API_KEY = prevGem;
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('synthesizeCloudTts multi-speaker omits spoken speaker prefix and records real usage / 25 tok/s fallback', async () => {
    const prevFetch = globalThis.fetch;
    process.env.GEMINI_FREE_API_KEY = 'test-gemini-free-key';
    await resetUsageLedger();
    const goodWav = buildSyntheticWav([{ durationSec: 4.0, amplitude: 0.3 }]);
    let capturedBody: {
      input?: Array<{ text?: string; annotations?: Array<{ speaker?: string; style?: string }> }>;
    } = {};
    let callCount = 0;

    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const rawBody =
        input instanceof Request ? await input.clone().text() : String(init?.body || '{}');
      capturedBody = JSON.parse(rawBody || '{}') as typeof capturedBody;
      callCount++;
      // Call 1 returns explicit API usage; Call 2 omits usage to verify 25 tok/sec fallback (4s * 25 = 100)
      return new Response(
        JSON.stringify({
          output_audio: { data: goodWav.toString('base64'), mime_type: 'audio/wav' },
          ...(callCount === 1
            ? { usage: { total_input_tokens: 42, total_output_tokens: 99 } }
            : {}),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const res = await synthesizeCloudTts({
        segments: [
          { speaker: '主播', style: '沉稳', text: '欢迎来到今天的节目。' },
          { speaker: '嘉宾', style: '明快', text: '很高兴和大家聊天。' },
        ],
        speakerVoices: [
          { speaker: '主播', cloudVoice: 'Orus' },
          { speaker: '嘉宾', cloudVoice: 'Aoede' },
        ],
      });
      assert.ok(res.audioBase64.length > 0);
      assert.equal(capturedBody.input?.[0]?.text, '欢迎来到今天的节目。');
      assert.equal(capturedBody.input?.[0]?.annotations?.[0]?.speaker, '主播');
      assert.equal(capturedBody.input?.[1]?.text, '很高兴和大家聊天。');
      assert.equal(capturedBody.input?.[1]?.annotations?.[0]?.speaker, '嘉宾');

      await synthesizeCloudTts({
        segments: [{ speaker: '主播', style: '沉稳', text: '这是一段单人测试台词。' }],
        speakerVoices: [{ speaker: '主播', cloudVoice: 'Kore' }],
      });

      // Poll briefly for fire-and-forget usage recording instead of fixed sleep
      const waitForUsage = async (expectedTokens: number, timeoutMs = 200) => {
        const deadline = Date.now() + timeoutMs;
        let current = await getUsageSummary('all');
        while (current.totalOutputTokens < expectedTokens && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 5));
          current = await getUsageSummary('all');
        }
        return current;
      };
      const summary = await waitForUsage(99 + 100);
      assert.equal(summary.totalOutputTokens, 99 + 100);
    } finally {
      globalThis.fetch = prevFetch;
      delete process.env.GEMINI_FREE_API_KEY;
    }
  });

  it('synthesizeGeminiBatches retries an empty/truncated batch through the Harness without mutating script', async () => {
    const prevFetch = globalThis.fetch;
    process.env.GEMINI_FREE_API_KEY = 'test-gemini-free-key';
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-gemini-batch-'));
    const tinyTruncatedWav = buildSyntheticWav([{ durationSec: 0.2, amplitude: 0.3 }]);
    const healthyWav = buildSyntheticWav([{ durationSec: 5.5, amplitude: 0.3 }]);
    let attempts = 0;

    globalThis.fetch = (async () => {
      attempts++;
      const wav = attempts === 1 ? tinyTruncatedWav : healthyWav;
      return new Response(
        JSON.stringify({
          output_audio: { data: wav.toString('base64'), mime_type: 'audio/wav' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const cleanSegments: ScriptSegment[] = [
        {
          id: 'seg-1',
          speaker: '主播',
          style: '清晰',
          text: '今天我们来聊聊医疗里的 IV 输液规范，以及 CLI 工具在自动化部署里的作用。',
        },
      ];
      const res = await synthesizeGeminiBatches({
        jobId: 'job-gem-batch-1',
        segDir: tmpDir,
        config: {} as AppConfig,
        pacingProfile: resolveSpeechPacingProfile('balanced'),
        cleanSegments,
        uniqueSpeakers: ['主播'],
        bindingsMap: new Map(),
      });
      assert.equal(attempts, 2);
      assert.ok(Math.abs(res.clipTimings[0].durationSec - 5.5) < 0.05);
      assert.equal(
        cleanSegments[0].text,
        '今天我们来聊聊医疗里的 IV 输液规范，以及 CLI 工具在自动化部署里的作用。'
      );
    } finally {
      globalThis.fetch = prevFetch;
      delete process.env.GEMINI_FREE_API_KEY;
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
