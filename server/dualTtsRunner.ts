import { loadConfig } from './config.ts';
import {
  buildBindingsForSpeakers,
  type CastHint,
  type ParsedChapterDraft,
} from './directScriptParser.ts';
import { formatChapterDisplayTitle } from './longVideo/chapterQueue.ts';
import type { PronunciationHint } from './scriptValidator.ts';
import { synthesizeEpisode, type SynthesizeEpisodeResult } from './synthesize.ts';
import { getTtsEngineCapabilities, resolveHostVoiceRef } from './ttsCapabilities.ts';
import type { EphemeralVoiceClip, QueueTask, TtsEngine, VoiceProfile } from './types.ts';
import { type LocalVoiceContext, resolveLocalVoiceContext } from './voiceCapabilities.ts';
import { extractEphemeralVoiceClipFromYouTube } from './youtubeVoiceExtract.ts';

const CLOUD_BRANCH_LABEL = '云端 Gemini';

export function formatLocalCompareBranchLabel(model?: string): string {
  const tail = (model || '').trim().split('/').pop() || '';
  const cleaned = tail
    .replace(
      /(?:^|[-_])(?:tts|12hz|24khz|custom[-_]?voice|voice[-_]?design|base|instruct|[468]bit|bf16|fp16)(?=$|[-_])/gi,
      ''
    )
    .replace(/[-_]+/g, ' ')
    .trim();
  return cleaned ? `本地 ${cleaned.slice(0, 22).trim()}` : '本地 TTS';
}

interface SynthesizeTaskChaptersParams {
  task: QueueTask;
  ttsEngine: TtsEngine;
  podcastTitle: string;
  originalTitle?: string;
  coverPath?: string;
  coverUrl?: string;
  author: string;
  sourceJobId?: string;
  sourceDurationSec?: number;
  chapters: ParsedChapterDraft[];
  customVoices: VoiceProfile[];
  castHints: CastHint[];
  pronunciationHints?: PronunciationHint[];
  patchTask: (id: string, patch: Partial<QueueTask>) => Promise<void>;
  isCancelled: () => boolean;
}

interface SynthesizeTaskChaptersResult {
  cancelled: boolean;
  firstEpisodeId?: string;
  totalDuration: number;
  stageMessage: string;
}

function makeSubJobId(base: string, suffix: string): string {
  return `${base.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 63 - suffix.length) || 'dual'}-${suffix}`;
}
const formatSec = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const toErrorMessage = (reason: unknown) =>
  (reason instanceof Error ? reason.message : String(reason ?? '')).trim() || '未知错误';
const formatChapterTitle = (t: string, ch: ParsedChapterDraft, idx: number, isMulti: boolean) =>
  isMulti ? formatChapterDisplayTitle(t, idx + 1, ch.title, 0) : t;

async function runSingleEngineChapters(
  params: SynthesizeTaskChaptersParams,
  localCtx: LocalVoiceContext,
  defaultHostVoiceId?: string,
  ephemeralSourceClip?: EphemeralVoiceClip
): Promise<SynthesizeTaskChaptersResult> {
  const { task, ttsEngine, podcastTitle, originalTitle, coverPath, coverUrl, author, sourceJobId } =
    params;
  const { chapters, customVoices, castHints, patchTask, isCancelled } = params;
  let [totalDuration, lastFileName] = [0, ''];
  let firstEpisodeId: string | undefined;

  for (let i = 0; i < chapters.length; i++) {
    const [ch, isMulti] = [chapters[i], chapters.length > 1];
    const epTitle = formatChapterTitle(podcastTitle, ch, i, isMulti);

    await patchTask(task.id, {
      title: podcastTitle,
      originalTitle,
      coverPath,
      stage: 'synthesizing',
      stageMessage: isMulti
        ? `正在合成第 ${i + 1}/${chapters.length} 章「${ch.title}」...`
        : '正在进行多角色语音合成并落盘 MP3...',
      progressPct: Math.min(96, 70 + Math.round((i / chapters.length) * 26)),
    });

    const speakers = Array.from(new Set(ch.segments.map((s) => s.speaker)));
    const ephemeralVoiceClips =
      ttsEngine === 'local' && ephemeralSourceClip && speakers.length === 1
        ? { [speakers[0]]: ephemeralSourceClip }
        : undefined;
    const synth = await synthesizeEpisode({
      title: epTitle,
      originalTitle,
      coverPath,
      coverUrl,
      groupId: isMulti ? (task.groupId ? `${task.groupId}-ch${i + 1}` : undefined) : task.groupId,
      branchLabel: task.branchLabel,
      ...(isMulti ? { seriesTitle: podcastTitle } : {}),
      sourceJobId,
      sourceUrl: task.url,
      sourceAuthor: author,
      outline: ch.outline,
      segments: ch.segments,
      speakerBindings: buildBindingsForSpeakers(
        speakers,
        ttsEngine,
        ttsEngine === 'local' ? localCtx.effectiveCustomVoices : customVoices,
        castHints,
        ttsEngine === 'local' ? localCtx.localPresetIds : [],
        defaultHostVoiceId,
        customVoices
      ),
      ephemeralVoiceClips,
      ttsEngine,
      pronunciationHints: params.pronunciationHints,
      jobId: isMulti ? `${task.id}-ch${i + 1}` : task.id,
      onProgress: (pct, msg) =>
        isCancelled()
          ? undefined
          : patchTask(task.id, {
              stage: 'synthesizing',
              stageMessage: msg,
              progressPct: Math.min(98, 70 + Math.round(((i + pct / 100) / chapters.length) * 26)),
            }),
    });
    if (isCancelled()) return { cancelled: true, totalDuration, stageMessage: '' };
    if (!firstEpisodeId) firstEpisodeId = synth.episode.id;
    totalDuration += synth.episode.durationSec;
    lastFileName = synth.episode.fileName;
  }

  return {
    cancelled: false,
    firstEpisodeId,
    totalDuration,
    stageMessage:
      chapters.length > 1
        ? `已完成 ${chapters.length} 章播客（最新：${lastFileName}）`
        : `已完成：${lastFileName}`,
  };
}

async function runDualTtsChapters(
  params: SynthesizeTaskChaptersParams,
  localCtx: LocalVoiceContext,
  localBranchLabel: string,
  hostVoices: { gemini?: string; local?: string },
  ephemeralSourceClip?: EphemeralVoiceClip
): Promise<SynthesizeTaskChaptersResult> {
  const { task, podcastTitle, originalTitle, coverPath, coverUrl, author, sourceJobId } = params;
  const { chapters, customVoices, castHints, patchTask, isCancelled } = params;
  const baseGroupId = task.groupId?.trim() || `grp-${task.id}`;
  let [totalDuration, geminiOkCount, localOkCount, totalGeminiMs, totalLocalMs] = [0, 0, 0, 0, 0];
  let [lastGeminiFile, lastLocalFile, lastGeminiErr, lastLocalErr] = ['', '', '', ''];
  let firstEpisodeId: string | undefined;

  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    const isMulti = chapters.length > 1;
    const epTitle = formatChapterTitle(podcastTitle, ch, i, isMulti);
    const chapterGroupId = isMulti ? `${baseGroupId}-ch${i + 1}` : baseGroupId;
    const chapterJobBase = isMulti ? `${task.id}-ch${i + 1}` : task.id;
    const chPrefix = isMulti ? `第 ${i + 1}/${chapters.length} 章 · ` : '';
    const chStartPct = 70 + Math.round((i / chapters.length) * 26);
    const chSpanPct = Math.max(1, Math.round(26 / chapters.length));

    const speakers = Array.from(new Set(ch.segments.map((s) => s.speaker)));
    const geminiBindings = buildBindingsForSpeakers(
      speakers,
      'gemini',
      customVoices,
      castHints,
      [],
      hostVoices.gemini
    );
    const localBindings = buildBindingsForSpeakers(
      speakers,
      'local',
      localCtx.effectiveCustomVoices,
      castHints,
      localCtx.localPresetIds,
      hostVoices.local,
      customVoices
    );

    const progressState: Record<TtsEngine, { pct: number; state: 'running' | 'done' | 'failed' }> =
      {
        gemini: { pct: 0, state: 'running' },
        local: { pct: 0, state: 'running' },
      };
    let lastEmitKey = '';
    let patchChain = Promise.resolve();

    const emitDualProgress = (force = false) => {
      if (isCancelled()) return;
      const g = progressState.gemini;
      const l = progressState.local;
      const gText = g.state === 'done' ? '已完成' : g.state === 'failed' ? '失败' : `${g.pct}%`;
      const lText = l.state === 'done' ? '已完成' : l.state === 'failed' ? '失败' : `${l.pct}%`;
      const avg = Math.round(
        ((g.state === 'running' ? g.pct : 100) + (l.state === 'running' ? l.pct : 100)) / 2
      );
      const overallPct = Math.min(98, chStartPct + Math.round((avg / 100) * chSpanPct));
      const key = `${overallPct}:${gText}:${lText}`;
      if (!force && key === lastEmitKey) return;
      lastEmitKey = key;
      const stageMessage = `${chPrefix}并行双引擎合成中（${CLOUD_BRANCH_LABEL} ${gText} · ${localBranchLabel} ${lText}）...`;
      patchChain = patchChain
        .then(() => {
          if (isCancelled()) return;
          return patchTask(task.id, {
            title: podcastTitle,
            originalTitle,
            coverPath,
            groupId: baseGroupId,
            stage: 'synthesizing',
            stageMessage,
            progressPct: overallPct,
          });
        })
        .catch(() => undefined);
    };

    emitDualProgress(true);
    await patchChain;

    const runEngine = async (engine: TtsEngine): Promise<SynthesizeEpisodeResult> => {
      const isCloud = engine === 'gemini';
      try {
        const result = await synthesizeEpisode({
          title: epTitle,
          originalTitle,
          coverPath,
          coverUrl,
          groupId: chapterGroupId,
          branchLabel: isCloud ? CLOUD_BRANCH_LABEL : localBranchLabel,
          ...(isMulti ? { seriesTitle: podcastTitle } : {}),
          sourceJobId,
          sourceUrl: task.url,
          sourceAuthor: author,
          outline: ch.outline,
          segments: ch.segments,
          speakerBindings: isCloud ? geminiBindings : localBindings,
          ...(!isCloud && ephemeralSourceClip && speakers.length === 1
            ? { ephemeralVoiceClips: { [speakers[0]]: ephemeralSourceClip } }
            : {}),
          ttsEngine: engine,
          pronunciationHints: params.pronunciationHints,
          jobId: makeSubJobId(chapterJobBase, isCloud ? 'gem' : 'loc'),
          onProgress: (pct) => {
            progressState[engine].pct = Math.max(
              progressState[engine].pct,
              Math.min(99, Math.round(pct))
            );
            emitDualProgress();
          },
        });
        progressState[engine] = { pct: 100, state: 'done' };
        emitDualProgress(true);
        return result;
      } catch (err) {
        progressState[engine].state = 'failed';
        emitDualProgress(true);
        throw err;
      }
    };

    const [geminiSettled, localSettled] = await Promise.allSettled([
      runEngine('gemini'),
      runEngine('local'),
    ]);
    await patchChain;
    if (isCancelled()) return { cancelled: true, totalDuration, stageMessage: '' };

    const gemOk = geminiSettled.status === 'fulfilled' ? geminiSettled.value : null;
    const locOk = localSettled.status === 'fulfilled' ? localSettled.value : null;
    const gemErr = geminiSettled.status === 'rejected' ? toErrorMessage(geminiSettled.reason) : '';
    const locErr = localSettled.status === 'rejected' ? toErrorMessage(localSettled.reason) : '';
    if (!gemOk && !locOk) {
      throw new Error(
        `${chPrefix}双引擎合成均失败 — ${CLOUD_BRANCH_LABEL}：${gemErr}；${localBranchLabel}：${locErr}`
      );
    }
    if (gemOk) {
      geminiOkCount += 1;
      totalGeminiMs += gemOk.elapsedMs;
      lastGeminiFile = gemOk.episode.fileName;
      firstEpisodeId ||= gemOk.episode.id;
    } else lastGeminiErr = gemErr;
    if (locOk) {
      localOkCount += 1;
      totalLocalMs += locOk.elapsedMs;
      lastLocalFile = locOk.episode.fileName;
      firstEpisodeId ||= locOk.episode.id;
    } else lastLocalErr = locErr;
    totalDuration += gemOk?.episode.durationSec ?? locOk?.episode.durationSec ?? 0;
  }

  console.info(
    `[Dual-TTS] task=${task.id} group=${baseGroupId} gemini=${geminiOkCount}/${chapters.length}(${formatSec(totalGeminiMs)}) local=${localOkCount}/${chapters.length}(${formatSec(totalLocalMs)})`
  );

  let stageMessage = '';
  const bothOk = geminiOkCount === chapters.length && localOkCount === chapters.length;
  if (chapters.length === 1) {
    stageMessage = bothOk
      ? `已完成云端 + 本地双版本（云端 ${formatSec(totalGeminiMs)} · 本地 ${formatSec(totalLocalMs)}）：${lastGeminiFile} / ${lastLocalFile}`
      : geminiOkCount === 1
        ? `已完成${CLOUD_BRANCH_LABEL}（${lastGeminiFile}）；${localBranchLabel}合成失败：${lastLocalErr}`
        : `已完成${localBranchLabel}（${lastLocalFile}）；${CLOUD_BRANCH_LABEL}合成失败：${lastGeminiErr}`;
  } else if (bothOk) {
    stageMessage = `已完成 ${chapters.length} 章云端 + 本地双版本（云端 ${formatSec(totalGeminiMs)} · 本地 ${formatSec(totalLocalMs)}，最新：${lastGeminiFile} / ${lastLocalFile}）`;
  } else {
    const reason = lastLocalErr
      ? `${localBranchLabel}：${lastLocalErr}`
      : `${CLOUD_BRANCH_LABEL}：${lastGeminiErr}`;
    stageMessage = `已完成 ${chapters.length} 章（云端成功 ${geminiOkCount}/${chapters.length} · 本地成功 ${localOkCount}/${chapters.length}；部分失败 — ${reason}）`;
  }

  return { cancelled: false, firstEpisodeId, totalDuration, stageMessage };
}

export async function synthesizeTaskChapters(
  params: SynthesizeTaskChaptersParams
): Promise<SynthesizeTaskChaptersResult> {
  const needsLocal = Boolean(params.task.dualTtsCompare) || params.ttsEngine === 'local';
  const config = await loadConfig();
  const localCtx: LocalVoiceContext = needsLocal
    ? await resolveLocalVoiceContext(config, params.customVoices)
    : { localPresetIds: [], allowVoiceCloning: true, effectiveCustomVoices: params.customVoices };

  let ephemeralSourceClip: EphemeralVoiceClip | undefined;
  let cloneFallbackNote = '';
  const hasSoloChapter = params.chapters.some(
    (ch) => new Set(ch.segments.map((s) => s.speaker)).size === 1
  );
  const supportsExtract =
    getTtsEngineCapabilities(params.ttsEngine).supportsSourceSpeakerExtraction ||
    Boolean(params.task.dualTtsCompare);
  if (
    supportsExtract &&
    params.task.cloneSourceSpeaker &&
    params.task.url &&
    hasSoloChapter &&
    (params.task.kind ?? 'youtube') === 'youtube'
  ) {
    await params.patchTask(params.task.id, {
      stage: 'synthesizing',
      stageMessage: '正在临时提取原视频主讲人干声用于本次克隆（用完即丢）...',
      progressPct: 66,
    });
    try {
      const dur = params.sourceDurationSec;
      const startSec =
        typeof dur === 'number' && dur > 0 && dur < 90
          ? Math.max(0, Math.floor(dur * 0.15))
          : undefined;
      const extracted = await extractEphemeralVoiceClipFromYouTube({
        url: params.task.url,
        startSec,
        cookiesBrowser: config.defaultCookiesBrowser,
      });
      if (params.isCancelled()) return { cancelled: true, totalDuration: 0, stageMessage: '' };
      ephemeralSourceClip = extracted.clip;
    } catch (err) {
      if (params.isCancelled()) return { cancelled: true, totalDuration: 0, stageMessage: '' };
      const reason = err instanceof Error ? err.message : '提取失败';
      cloneFallbackNote = `（原主讲人干声提取失败：${reason.slice(0, 60)}，已回退本地内置声线）`;
    }
  }

  const hostVoices = {
    gemini: resolveHostVoiceRef(config, 'gemini'),
    local: resolveHostVoiceRef(config, 'local'),
  };
  const res = params.task.dualTtsCompare
    ? await runDualTtsChapters(
        params,
        localCtx,
        formatLocalCompareBranchLabel(config.ttsLocalModel),
        hostVoices,
        ephemeralSourceClip
      )
    : await runSingleEngineChapters(
        params,
        localCtx,
        hostVoices[params.ttsEngine],
        ephemeralSourceClip
      );
  return cloneFallbackNote && !res.cancelled
    ? { ...res, stageMessage: `${res.stageMessage}${cloneFallbackNote}` }
    : res;
}
