import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from './app.ts';
import { probeAudioDuration } from './audioMedia.ts';
import { stitchEpisodeAudio } from './audioStitcher.ts';
import { saveConfig } from './config.ts';
import { closeDb } from './db/database.ts';
import { replaceProjectChapters, upsertSourceProject } from './db/projectsRepo.ts';
import { resolveSpeechPacingProfile } from './longVideo/durationBudget.ts';
import { resolveSegmentPacing } from './pacing.ts';
import { batchQueue } from './queue.ts';
import { synthesizeEpisode } from './synthesize.ts';
import type { VoiceProfile } from './types.ts';
import { GEMINI_PRESET_VOICES } from './voiceCapabilities.ts';
import {
  assertSpeakerVoiceBindings,
  validateSpeakerVoiceBindings,
  VoiceCastingBlockedError,
} from './voiceCastingGuard.ts';

function makeVoice(id: string, name: string): VoiceProfile {
  return {
    id,
    name,
    referenceText: '测试干声参考文本',
    persona: '清晰自然',
    source: 'upload',
    fileName: `${id}.wav`,
    mimeType: 'audio/wav',
    byteSize: 1024,
    createdAt: Date.now(),
  };
}

function makeTinyWavFile(targetPath: string, durationSec = 0.25): void {
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=440:duration=${durationSec}`,
      '-ar',
      '24000',
      '-ac',
      '1',
      targetPath,
    ],
    { stdio: 'ignore' }
  );
}

describe('Expanded Gemini Presets & Scientific Pacing Linkage', () => {
  it('exposes 10 distinct Gemini prebuilt voices including the 5 new official additions', () => {
    const ids = GEMINI_PRESET_VOICES.map((v) => v.id);
    assert.equal(ids.length, 10);
    for (const expected of [
      'Kore',
      'Puck',
      'Charon',
      'Fenrir',
      'Zephyr',
      'Aoede',
      'Leda',
      'Orus',
      'Callirrhoe',
      'Alnilam',
    ]) {
      assert.ok(ids.includes(expected), `missing Gemini voice ${expected}`);
    }
    assert.equal(new Set(ids).size, 10);
    for (const voice of GEMINI_PRESET_VOICES) {
      assert.ok(voice.tone.trim().length >= 6, `tone description missing for ${voice.id}`);
    }
  });

  it('aligns resolveSegmentPacing speeds and structural pauses with built-in golden pacing', () => {
    const same = resolveSegmentPacing('自然讲述', false);
    const turn = resolveSegmentPacing('自然讲述', true);
    const calm = resolveSegmentPacing('沉稳放缓', false);
    const brisk = resolveSegmentPacing('明快兴奋', false);
    const trans = resolveSegmentPacing('转折过渡', true);

    assert.equal(same.speed, 1.06);
    assert.equal(same.pauseAfterMs, 220);
    assert.equal(turn.pauseAfterMs, 340);
    assert.equal(calm.speed, 1.02);
    assert.equal(brisk.speed, 1.1);
    assert.equal(trans.pauseAfterMs, 680);
    assert.equal(trans.isTransition, true);
  });
});

describe('VoiceCastingGuard Pure Validation', () => {
  it('allows single-speaker scripts and distinct multi-speaker bindings', () => {
    const solo = validateSpeakerVoiceBindings({
      speakers: ['主播'],
      speakerBindings: [{ speaker: '主播', source: 'local-default', voiceId: 'default' }],
      ttsEngine: 'local',
      customVoices: [],
    });
    assert.equal(solo.ok, true);
    assert.equal(solo.requiredSpeakerCount, 1);
    assert.equal(solo.uniqueVoiceCount, 1);

    const dualCloud = validateSpeakerVoiceBindings({
      speakers: ['主播', '搭档'],
      speakerBindings: [
        { speaker: '主播', source: 'gemini-preset', voiceId: 'Orus' },
        { speaker: '搭档', source: 'gemini-preset', voiceId: 'Aoede' },
      ],
      ttsEngine: 'gemini',
      customVoices: [],
    });
    assert.equal(dualCloud.ok, true);
    assert.equal(dualCloud.uniqueVoiceCount, 2);

    const dualLocal = validateSpeakerVoiceBindings({
      speakers: ['主播', '搭档'],
      speakerBindings: [
        { speaker: '主播', source: 'voice-library', voiceId: 'v-1' },
        { speaker: '搭档', source: 'voice-library', voiceId: 'v-2' },
      ],
      ttsEngine: 'local',
      customVoices: [makeVoice('v-1', '男主播'), makeVoice('v-2', '女搭档')],
    });
    assert.equal(dualLocal.ok, true);
    assert.equal(dualLocal.uniqueVoiceCount, 2);
  });

  it('blocks duplicate cloud/library/local-default bindings and insufficient local voices', () => {
    const dupCloud = validateSpeakerVoiceBindings({
      speakers: ['主播', '搭档'],
      speakerBindings: [
        { speaker: '主播', source: 'gemini-preset', voiceId: 'Charon' },
        { speaker: '搭档', source: 'gemini-preset', voiceId: 'Charon' },
      ],
      ttsEngine: 'gemini',
      customVoices: [],
    });
    assert.equal(dupCloud.ok, false);
    assert.equal(dupCloud.issues.length, 1);
    assert.equal(dupCloud.issues[0].code, 'DUPLICATE_VOICE_BINDING');
    assert.deepEqual(dupCloud.issues[0].speakers, ['主播', '搭档']);

    const insufficientLocal = validateSpeakerVoiceBindings({
      speakers: ['主播', '搭档'],
      speakerBindings: [
        { speaker: '主播', source: 'voice-library', voiceId: 'v-1' },
        { speaker: '搭档', source: 'voice-library', voiceId: 'v-1' },
      ],
      ttsEngine: 'local',
      customVoices: [makeVoice('v-1', '我的声音')],
    });
    assert.equal(insufficientLocal.ok, false);
    assert.ok(insufficientLocal.issues.some((i) => i.code === 'DUPLICATE_VOICE_BINDING'));
    assert.ok(insufficientLocal.issues.some((i) => i.code === 'INSUFFICIENT_LOCAL_VOICES'));
    assert.throws(
      () =>
        assertSpeakerVoiceBindings({
          speakers: ['主播', '搭档'],
          ttsEngine: 'local',
          customVoices: [],
        }),
      (err: unknown) =>
        err instanceof VoiceCastingBlockedError &&
        err.status === 409 &&
        err.code === 'VOICE_CASTING_BLOCKED' &&
        err.validation.issues.some((i) => i.code === 'DUPLICATE_VOICE_BINDING')
    );
  });

  it('allows explicit allowDuplicateVoices override while still blocking unresolved custom voices', () => {
    const overridden = validateSpeakerVoiceBindings({
      speakers: ['主播', '搭档'],
      speakerBindings: [
        { speaker: '主播', source: 'voice-library', voiceId: 'v-1' },
        { speaker: '搭档', source: 'voice-library', voiceId: 'v-1' },
      ],
      ttsEngine: 'local',
      customVoices: [makeVoice('v-1', '我的声音')],
      allowDuplicateVoices: true,
    });
    assert.equal(overridden.ok, true);
    assert.equal(overridden.issues.length, 0);

    const unresolvedCustom = validateSpeakerVoiceBindings({
      speakers: ['主播'],
      speakerBindings: [{ speaker: '主播', source: 'gemini-preset', voiceId: 'custom:tech_host' }],
      ttsEngine: 'gemini',
      customVoices: [],
      allowDuplicateVoices: true,
    });
    assert.equal(unresolvedCustom.ok, false);
    assert.equal(unresolvedCustom.issues[0].code, 'UNRESOLVED_CUSTOM_VOICE');

    const deletedLibVoice = validateSpeakerVoiceBindings({
      speakers: ['主播'],
      speakerBindings: [{ speaker: '主播', source: 'voice-library', voiceId: 'voice-deleted' }],
      ttsEngine: 'local',
      customVoices: [],
      allowDuplicateVoices: true,
    });
    assert.equal(deletedLibVoice.ok, false);
    assert.equal(deletedLibVoice.issues[0].code, 'UNRESOLVED_CUSTOM_VOICE');
  });
});

describe('HTTP 409 Blocking Routes & Stitcher Pacing Pauses', () => {
  let tempHome = '';
  const prevHome = process.env.COMMUTECAST_HOME;

  before(async () => {
    tempHome = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-casting-guard-'));
    process.env.COMMUTECAST_HOME = tempHome;
    batchQueue.resetLoadedCache();
    await saveConfig({
      outputDir: path.join(tempHome, 'output'),
      ttsEngine: 'local',
      ttsLocalModel: 'Qwen/Qwen3-TTS-12Hz-1.7B-Base',
    });
  });

  after(async () => {
    await batchQueue.cancelRunning().catch(() => undefined);
    await batchQueue.pause().catch(() => undefined);
    batchQueue.resetLoadedCache();
    if (prevHome === undefined) delete process.env.COMMUTECAST_HOME;
    else process.env.COMMUTECAST_HOME = prevHome;
    closeDb(tempHome);
    await fs.rm(tempHome, { recursive: true, force: true });
  });

  it('applies built-in golden pausesMs accurately in stitchEpisodeAudio', async () => {
    const dir = path.join(tempHome, 'stitch-pacing');
    await fs.mkdir(dir, { recursive: true });
    const wavA = path.join(dir, 'a.wav');
    const wavB = path.join(dir, 'b.wav');
    makeTinyWavFile(wavA, 0.25);
    makeTinyWavFile(wavB, 0.25);

    const profile = resolveSpeechPacingProfile();

    const transOut = await stitchEpisodeAudio({
      segments: [
        { filePath: wavA, speaker: '主播', isTransition: true },
        { filePath: wavB, speaker: '搭档' },
      ],
      outputPath: path.join(dir, 'trans.mp3'),
      pausesMs: profile.pausesMs,
      tempDir: dir,
    });
    const sameOut = await stitchEpisodeAudio({
      segments: [
        { filePath: wavA, speaker: '主播' },
        { filePath: wavB, speaker: '主播' },
      ],
      outputPath: path.join(dir, 'same.mp3'),
      pausesMs: profile.pausesMs,
      tempDir: dir,
    });

    // transition (680ms) - sameSpeaker (220ms) = ~0.46s longer
    assert.ok(
      transOut.durationSec - sameOut.durationSec >= 0.35,
      `expected transition (${transOut.durationSec}s) > same (${sameOut.durationSec}s) by >= 0.35s`
    );

    // tempoFactor 0.90 stretches speech clips by ~1/0.90 while keeping pauses exact
    const longWav = path.join(dir, 'speech-1s.wav');
    makeTinyWavFile(longWav, 1.0);
    const base1s = await stitchEpisodeAudio({
      segments: [
        { filePath: longWav, speaker: '主播' },
        { filePath: longWav, speaker: '主播' },
      ],
      outputPath: path.join(dir, 'tempo-base.mp3'),
      pausesMs: profile.pausesMs,
      tempDir: dir,
    });
    const slowed1s = await stitchEpisodeAudio({
      segments: [
        { filePath: longWav, speaker: '主播' },
        { filePath: longWav, speaker: '主播' },
      ],
      outputPath: path.join(dir, 'tempo-090.mp3'),
      pausesMs: profile.pausesMs,
      tempoFactor: 0.9,
      tempDir: dir,
    });
    const expectedDelta = 2.0 * (1 / 0.9 - 1); // ~0.222s on 2.0s of speech (pause unchanged)
    const actualDelta = slowed1s.durationSec - base1s.durationSec;
    assert.ok(
      Math.abs(actualDelta - expectedDelta) < 0.08,
      `expected tempoFactor=0.90 to add ~${expectedDelta.toFixed(2)}s, got ${actualDelta.toFixed(2)}s`
    );
  });

  it('returns HTTP 409 VOICE_CASTING_BLOCKED on duplicate bindings across synthesize, tts, branch, and project generate routes', async () => {
    const { app } = createApp();

    // 1. POST /api/episodes/synthesize
    const synthRes = await app.request('/api/episodes/synthesize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '同音色拦截测试',
        ttsEngine: 'gemini',
        segments: [
          { speaker: '主播', style: '沉稳', text: '第一句。' },
          { speaker: '搭档', style: '好奇', text: '第二句。' },
        ],
        speakerBindings: [
          { speaker: '主播', source: 'gemini-preset', voiceId: 'Charon' },
          { speaker: '搭档', source: 'gemini-preset', voiceId: 'Charon' },
        ],
      }),
    });
    assert.equal(synthRes.status, 409);
    const synthJson = (await synthRes.json()) as {
      code: string;
      castingCheck: { ok: boolean; issues: Array<{ code: string }> };
    };
    assert.equal(synthJson.code, 'VOICE_CASTING_BLOCKED');
    assert.equal(synthJson.castingCheck.ok, false);
    assert.equal(synthJson.castingCheck.issues[0].code, 'DUPLICATE_VOICE_BINDING');

    // 2. POST /api/tts/synthesize
    const ttsRes = await app.request('/api/tts/synthesize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        segments: [
          { speaker: '主播', text: '第一句。' },
          { speaker: '搭档', text: '第二句。' },
        ],
        speakerVoices: [
          { speaker: '主播', cloudVoice: 'Kore' },
          { speaker: '搭档', cloudVoice: 'Kore' },
        ],
      }),
    });
    assert.equal(ttsRes.status, 409);
    const ttsJson = (await ttsRes.json()) as { code: string };
    assert.equal(ttsJson.code, 'VOICE_CASTING_BLOCKED');

    // 3. POST /api/queue/branch-task (blocked by default, allowed with allowDuplicateVoices: true)
    const branchPayload = {
      groupId: 'grp-guard-1',
      title: '双人分支冲突测试',
      segments: [
        { speaker: '主播', style: '沉稳', text: '第一句。' },
        { speaker: '搭档', style: '好奇', text: '第二句。' },
      ],
      speakerBindings: [
        { speaker: '主播', source: 'gemini-preset', voiceId: 'Kore' },
        { speaker: '搭档', source: 'gemini-preset', voiceId: 'Kore' },
      ],
      ttsEngine: 'gemini',
      autoStart: false,
    };
    const branchBlocked = await app.request('/api/queue/branch-task', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(branchPayload),
    });
    assert.equal(branchBlocked.status, 409);
    const branchAllowed = await app.request('/api/queue/branch-task', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...branchPayload, allowDuplicateVoices: true }),
    });
    assert.equal(branchAllowed.status, 201);

    // 4. POST /api/projects/:id/generate with local engine & dual mode when local voices < 2
    const proj = upsertSourceProject({
      id: 'proj-guard-test',
      sourceType: 'youtube',
      sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      sourceJobId: 'job-guard-1',
      title: '本地双人拦截测试项目',
      durationSec: 7200,
      charCount: 30000,
      status: 'ready',
    });
    const chs = replaceProjectChapters(proj.id, [
      {
        chapterIndex: 1,
        title: '第一章：架构拆解',
        startSec: 0,
        endSec: 3600,
        timeRange: '00:00:00 - 01:00:00',
        outline: ['架构要点'],
        suggestedMode: 'dual',
      },
    ]);
    const projBlocked = await app.request(`/api/projects/${proj.id}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chapterIds: [chs[0].id],
        mode: 'dual',
        ttsEngine: 'local',
      }),
    });
    assert.equal(projBlocked.status, 409);
    const projBlockedJson = (await projBlocked.json()) as {
      code: string;
      castingCheck: { issues: Array<{ code: string }> };
    };
    assert.equal(projBlockedJson.code, 'VOICE_CASTING_BLOCKED');
    assert.ok(
      projBlockedJson.castingCheck.issues.some((i) => i.code === 'INSUFFICIENT_LOCAL_VOICES')
    );

    const projAllowed = await app.request(`/api/projects/${proj.id}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chapterIds: [chs[0].id],
        mode: 'dual',
        ttsEngine: 'local',
        allowDuplicateVoices: true,
        autoStart: false,
      }),
    });
    assert.equal(projAllowed.status, 200);
    await batchQueue.pause();
  });

  it('stitches >30 segments in batches with single-pass tempoFactor=0.90, preserves boundary pauses, and cleans up temp files', async () => {
    const workDir = path.join(tempHome, 'stitch-batch-31');
    await fs.mkdir(workDir, { recursive: true });
    const segments = Array.from({ length: 31 }, (_, i) => {
      const clipPath = path.join(workDir, `seg-${String(i).padStart(2, '0')}.wav`);
      makeTinyWavFile(clipPath, 0.25);
      return {
        filePath: clipPath,
        pauseAfterMs: i < 30 ? 220 : 0,
        speaker: i % 2 === 0 ? '主播' : '搭档',
      };
    });
    const outputPath = path.join(workDir, 'stitched-31.mp3');
    const stitched = await stitchEpisodeAudio({
      segments,
      outputPath,
      metadata: { title: '31段分批拼接测试', artist: '测试' },
      tempoFactor: 0.9,
    });
    // Speech: 31 * (0.25 / 0.90) ≈ 8.61s + pauses: ~29*0.22s + boundary pause (~0.34s) ≈ 15.3s
    assert.ok(
      stitched.durationSec >= 13.0 && stitched.durationSec <= 18.0,
      `unexpected stitched duration: ${stitched.durationSec}`
    );
    const probed = await probeAudioDuration(outputPath);
    assert.ok(probed >= 13.0 && probed <= 18.0, `unexpected probed mp3 duration: ${probed}`);
    const leftover = (await fs.readdir(workDir)).filter((f) => f.includes('_stitch-'));
    assert.deepEqual(leftover, [], 'all temporary _stitch-*.wav batch files must be cleaned up');
  });

  it('scales Gemini episode segment timestamps by 1/cloudTempoFactor without stretching pauses', async () => {
    const origFetch = globalThis.fetch;
    const prevFree = process.env.GEMINI_FREE_API_KEY;
    const prevPaid = process.env.GEMINI_PAID_API_KEY;
    const prevApi = process.env.GEMINI_API_KEY;
    process.env.GEMINI_FREE_API_KEY = 'test-free-key-timing';
    delete process.env.GEMINI_PAID_API_KEY;
    delete process.env.GEMINI_API_KEY;

    const wavPath = path.join(tempHome, 'gemini-mock-4s.wav');
    makeTinyWavFile(wavPath, 4.0);
    const wavBase64 = (await fs.readFile(wavPath)).toString('base64');

    globalThis.fetch = (async (input: unknown) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({ output_audio: { data: wavBase64, mime_type: 'audio/wav' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    try {
      const { episode: ep } = await synthesizeEpisode({
        title: '时间戳缩放验证',
        ttsEngine: 'gemini',
        segments: [
          { speaker: '主播', style: '沉稳', text: '第一段同样长度的中文测试播报内容。' },
          { speaker: '主播', style: '沉稳', text: '第二段同样长度的中文测试播报内容。' },
        ],
        speakerBindings: [{ speaker: '主播', source: 'gemini-preset', voiceId: 'Kore' }],
      });
      const expectedTotal = 4.0 / resolveSpeechPacingProfile().cloudTempoFactor; // 4 / 0.90 = 4.44s
      const lastEnd = ep.segments[ep.segments.length - 1]?.endSec ?? 0;
      assert.ok(
        Math.abs(lastEnd - expectedTotal) <= 0.25,
        `expected last segment endSec ≈ ${expectedTotal.toFixed(2)}, got ${lastEnd}`
      );
    } finally {
      globalThis.fetch = origFetch;
      if (prevFree === undefined) delete process.env.GEMINI_FREE_API_KEY;
      else process.env.GEMINI_FREE_API_KEY = prevFree;
      if (prevPaid === undefined) delete process.env.GEMINI_PAID_API_KEY;
      else process.env.GEMINI_PAID_API_KEY = prevPaid;
      if (prevApi === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevApi;
    }
  });
});
