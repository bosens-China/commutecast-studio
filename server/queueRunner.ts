import { optimizeScript } from './ai.ts';
import { processAudioExtract } from './audio.ts';
import { loadConfig } from './config.ts';
import { GEMINI_PRESET_VOICES, MIMO_PRESET_VOICES } from './mimoTts.ts';
import { synthesizeEpisode } from './synthesize.ts';
import type { QueueTask, ScriptSegment, SpeakerBinding, TtsEngine, VoiceProfile } from './types.ts';
import { listCustomVoices } from './voices.ts';
import { wsHub } from './ws.ts';
import { extractYouTubeTranscript } from './youtube.ts';

interface CastHint {
  role: string;
  voiceId?: string;
  persona?: string;
}

interface ParsedChapterDraft {
  title: string;
  outline: string[];
  segments: ScriptSegment[];
}

export interface ParsedDirectScript {
  title: string;
  cast: CastHint[];
  chapters: ParsedChapterDraft[];
}

function unquoteScalar(raw: string): string {
  const s = raw.trim();
  return (s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))
    ? s.slice(1, -1).trim()
    : s;
}

function applyCastKv(target: CastHint, line: string): void {
  const kv = /^([a-zA-Z_]+)\s*:\s*(.*)$/.exec(line);
  if (!kv) return;
  const val = unquoteScalar(kv[2]);
  if (kv[1] === 'role') target.role = val;
  else if (kv[1] === 'voice_id' || kv[1] === 'voiceId') target.voiceId = val;
  else if (kv[1] === 'persona') target.persona = val;
}

/**
 * Lightweight server-side Skill v2 / dialogue / plain-text parser for `text` tasks with `skipRewrite: true`.
 */
export function parseDirectPodcastScript(rawText: string, fallbackTitle: string): ParsedDirectScript {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  const cast: CastHint[] = [];
  let title = '';
  let body = normalized;

  const fmMatch = /^---\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/.exec(normalized);
  if (fmMatch) {
    body = fmMatch[2];
    let inCast = false;
    let cur: CastHint | null = null;
    const flush = () => {
      if (cur?.role) cast.push(cur);
      cur = null;
    };
    for (const line of fmMatch[1].split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      if (inCast) {
        if (/^-\s+/.test(t)) {
          flush();
          cur = { role: '' };
          applyCastKv(cur, t.replace(/^-\s+/, ''));
          continue;
        }
        if (/^\s+/.test(line) && cur) {
          applyCastKv(cur, t);
          continue;
        }
        flush();
        inCast = false;
      }
      if (/^cast\s*:\s*$/.test(t)) {
        inCast = true;
        continue;
      }
      const kv = /^([a-zA-Z_]+)\s*:\s*(.*)$/.exec(t);
      if (kv && kv[1] === 'title') title = unquoteScalar(kv[2]);
    }
    flush();
  }

  const roleStyleMap = new Map(cast.filter((c) => c.persona).map((c) => [c.role, c.persona!]));
  const chapters: ParsedChapterDraft[] = [];
  let current: ParsedChapterDraft | null = null;
  let seq = 1;

  const ensureChapter = () => {
    if (!current) {
      current = { title: title || fallbackTitle || '粘贴文本播客', outline: [], segments: [] };
      chapters.push(current);
    }
    return current;
  };

  for (const rawLine of body.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed || /^[-=]{3,}$/.test(trimmed) || /^```/.test(trimmed)) continue;

    const h1 = /^#\s*(?:播客标题\s*[:：]\s*)?(.+)$/.exec(trimmed);
    if (h1 && !trimmed.startsWith('##')) {
      if (!title) title = h1[1].trim();
      continue;
    }
    const h2 = /^##\s*(?:章节\s*)?(.+)$/.exec(trimmed);
    if (h2) {
      const parts = h2[1].split(/[｜|]/).map((p) => p.trim()).filter(Boolean);
      current = { title: parts[parts.length - 1] || `章节 ${chapters.length + 1}`, outline: [], segments: [] };
      chapters.push(current);
      continue;
    }
    if (trimmed.startsWith('>')) {
      const bullet = /^[-*•]\s*(.+)$/.exec(trimmed.replace(/^>\s*/, '').trim());
      if (bullet && !/^[^:：]+[:：].+$/.test(bullet[1])) ensureChapter().outline.push(bullet[1].trim());
      continue;
    }

    const cleaned = trimmed.replace(/^[-*•]\s+/, '').trim();
    const canon = /^〔\s*([^〕]{1,20}?)\s*〕(?:\s*[（(]([^）)]{1,28}?)[）)])?\s*[:：]?\s*(.+)$/.exec(cleaned);
    const bracket = !canon
      ? /^(?:【([^】]{1,20}?)】|\[([^\]]{1,20}?)\])(?:\s*[（(]([^）)]{1,28}?)[）)])?\s*[:：]?\s*(.+)$/.exec(cleaned)
      : null;
    const colon = !canon && !bracket
      ? /^(?:\*\*)?([^\s:：\]】〕*<>]{1,16})(?:\*\*)?\s*[:：]\s*(.+)$/.exec(cleaned)
      : null;

    let speaker = '主播';
    let style = '自然清晰';
    let text = cleaned.replace(/\*\*/g, '').trim();
    if (canon) {
      speaker = canon[1].trim();
      style = canon[2]?.trim() || roleStyleMap.get(speaker) || '自然清晰';
      text = canon[3].replace(/\*\*/g, '').trim();
    } else if (bracket) {
      const candidate = (bracket[1] || bracket[2] || '').trim();
      if (candidate && !/^\d{1,2}:\d{2}(?::\d{2})?$/.test(candidate)) {
        speaker = candidate;
        style = bracket[3]?.trim() || roleStyleMap.get(speaker) || '自然清晰';
        text = bracket[4].replace(/\*\*/g, '').trim();
      }
    } else if (colon && !/^https?$/i.test(colon[1]) && !colon[2].startsWith('//') && !/^\d+$/.test(colon[1])) {
      speaker = colon[1].trim();
      style = roleStyleMap.get(speaker) || '自然清晰';
      text = colon[2].replace(/\*\*/g, '').trim();
    }
    if (text) ensureChapter().segments.push({ id: `seg-${seq++}`, speaker, style, text });
  }

  return {
    title: title || fallbackTitle || '粘贴文本播客',
    cast,
    chapters: chapters.filter((c) => c.segments.length > 0),
  };
}

function buildBindingsForSpeakers(
  speakers: string[],
  ttsEngine: TtsEngine,
  customVoices: VoiceProfile[],
  cast: CastHint[] = []
): SpeakerBinding[] {
  const castMap = new Map(cast.map((c) => [c.role, c]));
  const voiceIds = new Set(customVoices.map((v) => v.id));
  const mimoIds = new Set(MIMO_PRESET_VOICES.map((v) => v.id));
  const geminiIds = new Set(GEMINI_PRESET_VOICES.map((v) => v.id));

  return speakers.map((speaker, idx) => {
    const hint = castMap.get(speaker);
    if (hint?.voiceId) {
      if (hint.voiceId.startsWith('library:')) {
        const vid = hint.voiceId.slice('library:'.length);
        if (voiceIds.has(vid)) return { speaker, source: 'voice-library', voiceId: vid, style: hint.persona };
      } else if (ttsEngine === 'mimo' && mimoIds.has(hint.voiceId)) {
        return { speaker, source: 'mimo-preset', voiceId: hint.voiceId, style: hint.persona };
      } else if (ttsEngine === 'gemini' && geminiIds.has(hint.voiceId)) {
        return { speaker, source: 'gemini-preset', voiceId: hint.voiceId, style: hint.persona };
      }
    }
    if ((ttsEngine === 'local' || ttsEngine === 'mimo') && customVoices[idx]) {
      return { speaker, source: 'voice-library', voiceId: customVoices[idx].id };
    }
    if (ttsEngine === 'mimo') return { speaker, source: 'mimo-preset', voiceId: idx === 0 ? '白桦' : '冰糖' };
    if (ttsEngine === 'gemini') return { speaker, source: 'gemini-preset', voiceId: idx === 0 ? 'Kore' : 'Puck' };
    return { speaker, source: 'local-default', voiceId: 'default' };
  });
}

export async function runQueuedPodcastTask(params: {
  task: QueueTask;
  patchTask: (id: string, patch: Partial<QueueTask>) => Promise<void>;
  isCancelled: () => boolean;
}): Promise<void> {
  const { task, patchTask, isCancelled } = params;
  const kind = task.kind ?? 'youtube';

  try {
    const config = await loadConfig();
    const ttsEngine: TtsEngine = task.ttsEngine ?? config.ttsEngine;

    if (kind === 'branch') {
      if (!task.branchPayload || task.branchPayload.segments.length === 0) throw new Error('分支任务缺少可合成的台词脚本。');
      await patchTask(task.id, {
        status: 'running', stage: 'synthesizing', stageMessage: `正在合成新分支版本「${task.branchLabel || task.title}」...`,
        progressPct: 35, attempts: task.attempts + 1, startedAt: Date.now(), errorMessage: undefined,
      });
      if (isCancelled()) return;
      const synth = await synthesizeEpisode({
        title: task.title, originalTitle: task.originalTitle, coverPath: task.coverPath, coverUrl: task.coverUrl,
        groupId: task.groupId, branchLabel: task.branchLabel, parentEpisodeId: task.parentEpisodeId,
        sourceUrl: task.branchPayload.sourceUrl || task.url, sourceAuthor: task.branchPayload.sourceAuthor || task.author,
        outline: task.branchPayload.outline, segments: task.branchPayload.segments,
        speakerBindings: task.branchPayload.speakerBindings, ttsEngine, allowSingleDefaultFallback: true, jobId: task.id,
      });
      if (isCancelled()) return;
      await patchTask(task.id, {
        status: 'completed', stage: 'done', stageMessage: `新分支已完成：${synth.episode.fileName}`,
        progressPct: 100, completedAt: Date.now(), episodeId: synth.episode.id, durationSec: synth.episode.durationSec,
      });
      return;
    }

    await patchTask(task.id, {
      status: 'running',
      stage: kind === 'text' ? 'rewriting' : 'extracting',
      stageMessage:
        kind === 'audio'
          ? `正在流式转写本地音视频：${task.attachedAudioName || task.title}...`
          : kind === 'text'
            ? task.skipRewrite ? '正在解析播客脚本...' : '正在按 Skill v2 协议改写粘贴文本...'
            : '正在提取 YouTube 字幕、封面与中文标题...',
      progressPct: 12,
      attempts: task.attempts + 1,
      startedAt: Date.now(),
      errorMessage: undefined,
    });

    let transcript = '';
    let title = task.title;
    let originalTitle = task.originalTitle;
    let coverPath = task.coverPath;
    let coverUrl = task.coverUrl;
    let author = task.author || (kind === 'text' ? '粘贴文本' : kind === 'audio' ? '本地音视频' : 'YouTube 频道');
    let description = task.videoDescription;
    let sourceJobId: string | undefined;

    if (kind === 'audio' || (kind === 'youtube' && task.attachedAudioPath)) {
      if (!task.attachedAudioPath) throw new Error('音频任务缺少本地音频文件路径。');
      await patchTask(task.id, { stage: 'transcribing', stageMessage: `正在流式转写音频：${task.attachedAudioName || task.title}...`, progressPct: 28 });
      const audioRes = await processAudioExtract({ filePath: task.attachedAudioPath, title: task.title, asrMode: config.asrMode });
      transcript = audioRes.rawText;
      sourceJobId = audioRes.jobId;
    } else if (kind === 'youtube') {
      const ytRes = await extractYouTubeTranscript({
        url: task.url,
        windowMinutes: config.defaultWindowMinutes,
        cookiesBrowser: config.defaultCookiesBrowser,
      });
      title = ytRes.meta.title;
      originalTitle = ytRes.meta.originalTitle;
      coverPath = ytRes.meta.coverPath;
      coverUrl = ytRes.meta.coverUrl || ytRes.meta.thumbnailUrl;
      author = ytRes.meta.author;
      description = ytRes.meta.description;
      sourceJobId = ytRes.jobId;
      if (!ytRes.hasCaptions || !ytRes.rawText) throw new Error(ytRes.reason || '该视频无公开字幕，请附加音频后重试。');
      transcript = ytRes.rawText;
    } else {
      transcript = (task.rawInputText || '').trim();
      if (!transcript) throw new Error('粘贴文本内容为空。');
    }

    if (isCancelled()) return;
    const customVoices = await listCustomVoices();
    let podcastTitle = title;
    let castHints: CastHint[] = [];
    let chapters: ParsedChapterDraft[] = [];

    if (kind === 'text' && task.skipRewrite) {
      const parsed = parseDirectPodcastScript(transcript, title);
      if (parsed.chapters.length === 0) throw new Error('未能从粘贴内容中解析出有效播客台词，请检查格式。');
      podcastTitle = parsed.title;
      castHints = parsed.cast;
      chapters = parsed.chapters;
    } else {
      const hasPaidGeminiKey = Boolean(
        config.geminiPaidApiKey?.trim() || process.env.GEMINI_PAID_API_KEY?.trim()
      );
      const enableSearch = Boolean(
        config.enableSearchGrounding && hasPaidGeminiKey && config.geminiKeyPolicy !== 'free-only'
      );

      await patchTask(task.id, {
        title,
        originalTitle,
        coverPath,
        coverUrl,
        author,
        videoDescription: description,
        charCount: transcript.length,
        stage: 'rewriting',
        stageMessage: enableSearch
          ? '正在按 Skill v2 协议改写中文播客脚本（含 Google 搜索核实）...'
          : '正在按 Skill v2 协议改写中文播客脚本...',
        progressPct: 50,
      });
      const rewrite = await optimizeScript({
        transcript,
        presetId: task.presetId,
        mode: task.mode ?? 'auto',
        targetChapterMinutes: task.targetChapterMinutes ?? config.defaultChapterTargetMinutes,
        enableSearch,
        customNote: task.customNote,
        videoTitle: title,
        videoDescription: description,
        ttsEngine,
        voiceCount: Math.max(2, customVoices.length),
        voices: customVoices.slice(0, 4).map((v) => `${v.name}（${v.persona || '自定义音色'}）`),
        jobId: task.id,
      });
      podcastTitle = rewrite.title || title;
      castHints = rewrite.cast;
      chapters = rewrite.chapters.length > 0
        ? rewrite.chapters.map((ch) => ({ title: ch.title, outline: ch.outline, segments: ch.segments }))
        : [{ title: podcastTitle, outline: rewrite.outline, segments: rewrite.segments }];
    }

    if (isCancelled()) return;
    let totalDuration = 0;
    let firstEpisodeId: string | undefined;
    let lastFileName = '';

    for (let i = 0; i < chapters.length; i++) {
      const ch = chapters[i];
      const isMulti = chapters.length > 1;
      const epTitle = isMulti
        ? ch.title.startsWith(podcastTitle) ? ch.title : `${podcastTitle} · 第${i + 1}章 ${ch.title}`
        : podcastTitle;

      await patchTask(task.id, {
        title: podcastTitle,
        originalTitle,
        coverPath,
        stage: 'synthesizing',
        stageMessage: isMulti ? `正在合成第 ${i + 1}/${chapters.length} 章「${ch.title}」...` : '正在进行多角色语音合成并落盘 MP3...',
        progressPct: Math.min(96, 70 + Math.round((i / chapters.length) * 26)),
      });

      const speakers = Array.from(new Set(ch.segments.map((s) => s.speaker)));
      const synth = await synthesizeEpisode({
        title: epTitle,
        originalTitle,
        coverPath,
        coverUrl,
        groupId: isMulti ? (task.groupId ? `${task.groupId}-ch${i + 1}` : undefined) : task.groupId,
        branchLabel: task.branchLabel,
        sourceJobId,
        sourceUrl: task.url,
        sourceAuthor: author,
        outline: ch.outline,
        segments: ch.segments,
        speakerBindings: buildBindingsForSpeakers(speakers, ttsEngine, customVoices, castHints),
        ttsEngine,
        allowSingleDefaultFallback: true,
        jobId: isMulti ? `${task.id}-ch${i + 1}` : task.id,
      });
      if (isCancelled()) return;
      if (!firstEpisodeId) firstEpisodeId = synth.episode.id;
      totalDuration += synth.episode.durationSec;
      lastFileName = synth.episode.fileName;
    }

    await patchTask(task.id, {
      status: 'completed',
      stage: 'done',
      stageMessage: chapters.length > 1 ? `已完成 ${chapters.length} 章播客（最新：${lastFileName}）` : `已完成：${lastFileName}`,
      progressPct: 100,
      completedAt: Date.now(),
      episodeId: firstEpisodeId,
      durationSec: Number(totalDuration.toFixed(2)),
    });
  } catch (err) {
    if (isCancelled()) return;
    const msg = err instanceof Error ? err.message : '队列任务执行失败';
    await patchTask(task.id, { status: 'failed', stage: 'idle', stageMessage: '执行失败', errorMessage: msg });
    wsHub.emitError(task.id, { message: msg, code: 'QUEUE_TASK_FAILED', recoverable: true });
  }
}
