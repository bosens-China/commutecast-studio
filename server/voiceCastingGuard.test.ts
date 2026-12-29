import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from './app.ts';
import { stitchEpisodeAudio } from './audioStitcher.ts';
import { saveConfig } from './config.ts';
import { closeDb } from './db/database.ts';
import { replaceProjectChapters, upsertSourceProject } from './db/projectsRepo.ts';
import { resolveSpeechPacingProfile } from './longVideo/durationBudget.ts';
import { GEMINI_PRESET_VOICES } from './mimoTts.ts';
import { resolveSegmentPacing } from './pacing.ts';
import { batchQueue } from './queue.ts';
import type { VoiceProfile } from './types.ts';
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

  it('aligns resolveSegmentPacing speeds and structural pauses with scientific pacing presets', () => {
    const relaxedSame = resolveSegmentPacing('自然讲述', false, 'relaxed');
    const relaxedTurn = resolveSegmentPacing('自然讲述', true, 'relaxed');
    const relaxedTrans = resolveSegmentPacing('转折过渡', true, 'relaxed');
    assert.equal(relaxedSame.speed, 0.78);
    assert.equal(relaxedSame.pauseAfterMs, 450);
    assert.equal(relaxedTurn.pauseAfterMs, 700);
    assert.equal(relaxedTrans.pauseAfterMs, 1250);
    assert.equal(relaxedTrans.isTransition, true);

    const balancedTurn = resolveSegmentPacing('自然讲述', true, 'balanced');
    const balancedCalm = resolveSegmentPacing('沉稳放缓', false, 'balanced');
    assert.equal(balancedTurn.speed, 0.86);
    assert.equal(balancedTurn.pauseAfterMs, 550);
    assert.equal(balancedCalm.speed, 0.82);
    assert.equal(balancedCalm.pauseAfterMs, 350);

    const briskTurn = resolveSegmentPacing('自然讲述', true, 'brisk');
    const briskExcited = resolveSegmentPacing('明快兴奋', false, 'brisk');
    const briskTrans = resolveSegmentPacing('小节收束', false, 'brisk');
    assert.equal(briskTurn.speed, 0.95);
    assert.equal(briskTurn.pauseAfterMs, 420);
    assert.equal(briskExcited.speed, 0.99);
    assert.equal(briskExcited.pauseAfterMs, 260);
    assert.equal(briskTrans.pauseAfterMs, 800);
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
        { speaker: '主播', source: 'mimo-preset', voiceId: '白桦' },
        { speaker: '搭档', source: 'mimo-preset', voiceId: '白桦' },
      ],
      ttsEngine: 'mimo',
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
      speakerBindings: [{ speaker: '主播', source: 'mimo-preset', voiceId: 'custom:tech_host' }],
      ttsEngine: 'mimo',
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

  it('applies relaxed vs brisk pausesMs accurately in stitchEpisodeAudio', async () => {
    const dir = path.join(tempHome, 'stitch-pacing');
    await fs.mkdir(dir, { recursive: true });
    const wavA = path.join(dir, 'a.wav');
    const wavB = path.join(dir, 'b.wav');
    makeTinyWavFile(wavA, 0.25);
    makeTinyWavFile(wavB, 0.25);

    const relaxedProfile = resolveSpeechPacingProfile('relaxed');
    const briskProfile = resolveSpeechPacingProfile('brisk');

    const relaxedOut = await stitchEpisodeAudio({
      segments: [
        { filePath: wavA, speaker: '主播', isTransition: true },
        { filePath: wavB, speaker: '搭档' },
      ],
      outputPath: path.join(dir, 'relaxed.mp3'),
      pausesMs: relaxedProfile.pausesMs,
      tempDir: dir,
    });
    const briskOut = await stitchEpisodeAudio({
      segments: [
        { filePath: wavA, speaker: '主播', isTransition: true },
        { filePath: wavB, speaker: '搭档' },
      ],
      outputPath: path.join(dir, 'brisk.mp3'),
      pausesMs: briskProfile.pausesMs,
      tempDir: dir,
    });

    // relaxed transition (1250ms) - brisk transition (800ms) = ~0.45s longer
    assert.ok(
      relaxedOut.durationSec - briskOut.durationSec >= 0.35,
      `expected relaxed (${relaxedOut.durationSec}s) > brisk (${briskOut.durationSec}s) by >= 0.35s`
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
        ttsEngine: 'mimo',
        segments: [
          { speaker: '主播', style: '沉稳', text: '第一句。' },
          { speaker: '搭档', style: '好奇', text: '第二句。' },
        ],
        speakerBindings: [
          { speaker: '主播', source: 'mimo-preset', voiceId: '白桦' },
          { speaker: '搭档', source: 'mimo-preset', voiceId: '白桦' },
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
        { speaker: '主播', source: 'mimo-preset', voiceId: '冰糖' },
        { speaker: '搭档', source: 'mimo-preset', voiceId: '冰糖' },
      ],
      ttsEngine: 'mimo',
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
});
