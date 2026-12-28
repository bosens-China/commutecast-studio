import { optimizeScript } from './ai.ts';
import { processAudioExtract } from './audio.ts';
import { loadConfig } from './config.ts';
import { synthesizeEpisode } from './synthesize.ts';
import type { QueueTask, SpeakerBinding } from './types.ts';
import { listCustomVoices } from './voices.ts';
import { wsHub } from './ws.ts';
import { extractYouTubeTranscript } from './youtube.ts';

export async function runQueuedPodcastTask(params: {
  task: QueueTask;
  patchTask: (id: string, patch: Partial<QueueTask>) => Promise<void>;
  isCancelled: () => boolean;
}): Promise<void> {
  const { task, patchTask, isCancelled } = params;
  try {
    await patchTask(task.id, {
      status: 'running',
      stage: 'extracting',
      stageMessage: '正在提取视频字幕或音频素材...',
      progressPct: 12,
      attempts: task.attempts + 1,
      startedAt: Date.now(),
      errorMessage: undefined,
    });

    const config = await loadConfig();
    let transcript = '';
    let title = task.title;
    let author = task.author || 'YouTube 频道';
    let description = task.videoDescription;

    if (task.attachedAudioPath) {
      await patchTask(task.id, {
        stage: 'transcribing',
        stageMessage: `正在流式转写附加音频：${task.attachedAudioName || 'audio'}...`,
        progressPct: 28,
      });
      const audioRes = await processAudioExtract({
        filePath: task.attachedAudioPath,
        title: task.title,
        asrMode: config.asrMode,
      });
      transcript = audioRes.rawText;
    } else {
      const ytRes = await extractYouTubeTranscript({
        url: task.url,
        windowMinutes: config.defaultWindowMinutes,
        cookiesBrowser: config.defaultCookiesBrowser,
      });
      title = ytRes.meta.title;
      author = ytRes.meta.author;
      description = ytRes.meta.description;
      if (!ytRes.hasCaptions || !ytRes.rawText) {
        throw new Error(ytRes.reason || '该视频无公开字幕，请点击「附加音频」后重试。');
      }
      transcript = ytRes.rawText;
    }

    if (isCancelled()) return;

    await patchTask(task.id, {
      title,
      author,
      videoDescription: description,
      charCount: transcript.length,
      stage: 'rewriting',
      stageMessage: '正在按统一 Skill 协议改写通勤播客脚本...',
      progressPct: 55,
    });

    const customVoices = await listCustomVoices();
    const rewrite = await optimizeScript({
      transcript,
      presetId: task.presetId,
      mode: task.mode ?? 'auto',
      customNote: task.customNote,
      videoTitle: title,
      videoDescription: description,
      voiceCount: Math.max(2, customVoices.length),
      voices: customVoices.slice(0, 4).map((v) => `${v.name}（${v.persona || '自定义音色'}）`),
      jobId: task.id,
    });

    if (isCancelled()) return;

    await patchTask(task.id, {
      title: rewrite.title,
      stage: 'synthesizing',
      stageMessage: '正在进行多角色语音合成并落盘到系统音频目录...',
      progressPct: 78,
    });

    const ttsEngine = task.ttsEngine ?? config.ttsEngine;
    const speakers = Array.from(new Set(rewrite.segments.map((s) => s.speaker)));
    const speakerBindings: SpeakerBinding[] = speakers.map((speaker, idx) => {
      if ((ttsEngine === 'local' || ttsEngine === 'mimo') && customVoices[idx]) {
        return { speaker, source: 'voice-library', voiceId: customVoices[idx].id };
      }
      return {
        speaker,
        source:
          ttsEngine === 'mimo'
            ? 'mimo-preset'
            : ttsEngine === 'gemini'
              ? 'gemini-preset'
              : 'local-default',
        voiceId:
          ttsEngine === 'mimo'
            ? idx === 0
              ? '白桦'
              : '冰糖'
            : ttsEngine === 'gemini'
              ? idx === 0
                ? 'Kore'
                : 'Puck'
              : 'default',
      };
    });

    const synth = await synthesizeEpisode({
      title: rewrite.title,
      sourceUrl: task.url,
      sourceAuthor: author,
      outline: rewrite.outline,
      segments: rewrite.segments,
      speakerBindings,
      ttsEngine,
      allowSingleDefaultFallback: true,
      jobId: task.id,
    });

    if (isCancelled()) return;

    await patchTask(task.id, {
      status: 'completed',
      stage: 'done',
      stageMessage: `已完成：${synth.episode.fileName}`,
      progressPct: 100,
      completedAt: Date.now(),
      episodeId: synth.episode.id,
      durationSec: synth.episode.durationSec,
    });
  } catch (err) {
    if (isCancelled()) return;
    const msg = err instanceof Error ? err.message : '队列任务执行失败';
    await patchTask(task.id, {
      status: 'failed',
      stage: 'idle',
      stageMessage: '执行失败',
      errorMessage: msg,
    });
    wsHub.emitError(task.id, { message: msg, code: 'QUEUE_TASK_FAILED', recoverable: true });
  }
}
