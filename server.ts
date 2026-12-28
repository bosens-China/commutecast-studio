import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import {
  BUILTIN_PROMPT_PRESETS,
  DEFAULT_VOICE_SPEAKER,
  extractShortDescriptionFromHtml,
  extractYouTubeVideoId,
  formatScriptAsTaggedText,
  formatTranscriptLines,
  parseYouTubeCaptionXml,
} from './src/utils/podcastPipeline.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

// Shared Gemini client for text & structured JSON generation
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta Gemini client required for gemini-3.5-transcribe & gemini-3.8-*-tts
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/ogg',
  'audio/flac',
  'audio/aac',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-matroska',
  'video/mpeg',
  'video/ogg',
]);

const ALLOWED_CLOUD_VOICES = new Set(['Puck', 'Kore', 'Charon', 'Fenrir', 'Zephyr']);

const ALLOWED_CAPTION_HOSTS = new Set([
  'www.youtube.com',
  'youtube.com',
  'm.youtube.com',
  'video.google.com',
]);

function normalizeMimeType(mime: string): string {
  const lower = mime.toLowerCase().split(';')[0].trim();
  if (lower === 'audio/m4a' || lower === 'audio/x-m4a') return 'audio/mp4';
  if (lower === 'audio/x-wav') return 'audio/wav';
  if (lower === 'audio/mpeg') return 'audio/mp3';
  return lower;
}

function estimateSpeakerCount(text: string): number {
  const matches = new Set<string>();
  const regex =
    /^(?:说话人\s*\d+|Speaker\s*\d+|主播|主持人|搭档|嘉宾[A-Za-z0-9\u4e00-\u9fa5]?)\s*[:：]/gm;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    matches.add(m[0].replace(/[:：\s]+$/g, ''));
  }
  return Math.max(1, matches.size);
}

interface RawCaptionTrack {
  baseUrl?: string;
  languageCode?: string;
  kind?: string;
  name?: { simpleText?: string; runs?: Array<{ text?: string }> };
}

function getTrackDisplayName(track: RawCaptionTrack): string {
  if (track.name?.simpleText) return track.name.simpleText;
  if (Array.isArray(track.name?.runs)) {
    return track.name.runs
      .map((r) => r.text ?? '')
      .join('')
      .trim();
  }
  return track.languageCode || '未知语言';
}

function selectPreferredTrack(
  tracks: RawCaptionTrack[],
  preferredLang?: string
): RawCaptionTrack | null {
  if (tracks.length === 0) return null;
  const score = (t: RawCaptionTrack): number => {
    let s = 0;
    const lang = (t.languageCode || '').toLowerCase();
    const isManual = t.kind !== 'asr';
    if (isManual) s += 20;
    if (preferredLang && lang.startsWith(preferredLang.toLowerCase())) s += 50;
    if (lang.startsWith('zh')) s += 30;
    else if (lang.startsWith('en')) s += 20;
    return s;
  };
  return [...tracks].sort((a, b) => score(b) - score(a))[0] ?? null;
}

function isSafeCaptionUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && ALLOWED_CAPTION_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

async function fetchYouTubeOEmbed(videoId: string): Promise<{
  title: string;
  author: string;
  thumbnailUrl: string;
}> {
  const canonical = `https://www.youtube.com/watch?v=${videoId}`;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonical)}&format=json`;
  const res = await fetch(oembedUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CommuteCastStudio/1.0)' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    return {
      title: `YouTube 视频 (${videoId})`,
      author: 'YouTube 频道',
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    };
  }
  const data = (await res.json()) as {
    title?: string;
    author_name?: string;
    thumbnail_url?: string;
  };
  return {
    title: data.title?.trim() || `YouTube 视频 (${videoId})`,
    author: data.author_name?.trim() || 'YouTube 频道',
    thumbnailUrl: data.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  };
}

async function fetchCaptionTracksFromYouTube(videoId: string): Promise<{
  tracks: RawCaptionTrack[];
  durationSec?: number;
  title?: string;
  author?: string;
  description?: string;
}> {
  let fallbackDetails: {
    durationSec?: number;
    title?: string;
    author?: string;
    description?: string;
  } = {};

  // Method 1: YouTube Innertube Android client (most reliable for caption tracks & video description)
  try {
    const playerRes = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'com.google.android.youtube/19.29.37 (Linux; U; Android 14)',
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'ANDROID',
            clientVersion: '19.29.37',
            hl: 'zh-CN',
            gl: 'US',
          },
        },
        videoId,
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (playerRes.ok) {
      const json = (await playerRes.json()) as {
        videoDetails?: {
          title?: string;
          author?: string;
          lengthSeconds?: string;
          shortDescription?: string;
        };
        captions?: {
          playerCaptionsTracklistRenderer?: {
            captionTracks?: RawCaptionTrack[];
          };
        };
      };
      fallbackDetails = {
        durationSec: json.videoDetails?.lengthSeconds
          ? Number.parseInt(json.videoDetails.lengthSeconds, 10)
          : undefined,
        title: json.videoDetails?.title,
        author: json.videoDetails?.author,
        description: json.videoDetails?.shortDescription?.trim() || undefined,
      };
      const tracks = json.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
      if (tracks.length > 0) {
        return {
          tracks,
          ...fallbackDetails,
        };
      }
    }
  } catch {
    // Fallback to watch HTML extraction below
  }

  // Method 2: Watch page HTML ytInitialPlayerResponse fallback
  const watchRes = await fetch(`https://www.youtube.com/watch?v=${videoId}&hl=en`, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
    signal: AbortSignal.timeout(10000),
  });

  if (!watchRes.ok) {
    return { tracks: [], ...fallbackDetails };
  }

  const html = await watchRes.text();
  const htmlDescription = fallbackDetails.description || extractShortDescriptionFromHtml(html);

  const marker = '"captionTracks":';
  const idx = html.indexOf(marker);
  if (idx === -1) {
    return { tracks: [], ...fallbackDetails, description: htmlDescription };
  }

  const arrayStart = html.indexOf('[', idx);
  if (arrayStart === -1) {
    return { tracks: [], ...fallbackDetails, description: htmlDescription };
  }

  let depth = 0;
  let inString = false;
  let escaped = false;
  let arrayEnd = -1;
  for (let i = arrayStart; i < html.length; i++) {
    const ch = html[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (!inString) {
      if (ch === '[') depth++;
      else if (ch === ']') {
        depth--;
        if (depth === 0) {
          arrayEnd = i + 1;
          break;
        }
      }
    }
  }

  if (arrayEnd === -1) {
    return { tracks: [], ...fallbackDetails, description: htmlDescription };
  }

  try {
    const parsedTracks = JSON.parse(html.slice(arrayStart, arrayEnd)) as RawCaptionTrack[];
    return { tracks: parsedTracks, ...fallbackDetails, description: htmlDescription };
  } catch {
    return { tracks: [], ...fallbackDetails, description: htmlDescription };
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '26mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Experiment (a): Direct YouTube caption extraction
  app.post('/api/youtube/captions', async (req, res) => {
    const started = Date.now();
    try {
      const { url, preferredLang } = (req.body ?? {}) as {
        url?: string;
        preferredLang?: string;
      };

      if (!url || typeof url !== 'string') {
        res.status(400).json({ error: '请输入有效的 YouTube 视频链接。' });
        return;
      }

      const videoId = extractYouTubeVideoId(url);
      if (!videoId) {
        res.status(400).json({
          error: '链接格式不正确，仅支持官方 youtube.com 或 youtu.be 视频地址。',
        });
        return;
      }

      const [oembed, playerInfo] = await Promise.all([
        fetchYouTubeOEmbed(videoId),
        fetchCaptionTracksFromYouTube(videoId),
      ]);

      const meta = {
        url: `https://www.youtube.com/watch?v=${videoId}`,
        videoId,
        title: playerInfo.title || oembed.title,
        author: playerInfo.author || oembed.author,
        durationSec: playerInfo.durationSec,
        thumbnailUrl: oembed.thumbnailUrl,
        description: playerInfo.description,
      };

      const tracks = playerInfo.tracks.filter(
        (t) => typeof t.baseUrl === 'string' && isSafeCaptionUrl(t.baseUrl)
      );

      if (tracks.length === 0) {
        res.json({
          hasCaptions: false,
          meta,
          elapsedMs: Date.now() - started,
          reason:
            '该视频未提供公开字幕轨道，或当前云端节点触发了 YouTube 字幕接口风控。建议直接切换下方「实验 (b) 音频转写」上传音轨，或先用本机 yt-dlp 下载音频后转写。',
        });
        return;
      }

      const chosen = selectPreferredTrack(tracks, preferredLang);
      if (!chosen?.baseUrl || !isSafeCaptionUrl(chosen.baseUrl)) {
        res.json({
          hasCaptions: false,
          meta,
          elapsedMs: Date.now() - started,
          reason: '未能匹配到可读取的字幕轨道，请改用实验 (b) 音频转写。',
        });
        return;
      }

      const capRes = await fetch(chosen.baseUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CommuteCastStudio/1.0)' },
        signal: AbortSignal.timeout(10000),
      });

      if (!capRes.ok) {
        res.json({
          hasCaptions: false,
          meta,
          elapsedMs: Date.now() - started,
          reason: `字幕轨下载失败（HTTP ${capRes.status}），请改用实验 (b) 音频转写。`,
        });
        return;
      }

      const xml = await capRes.text();
      const lines = parseYouTubeCaptionXml(xml);
      if (lines.length === 0) {
        res.json({
          hasCaptions: false,
          meta,
          elapsedMs: Date.now() - started,
          reason: '字幕文件为空或格式受限，请改用实验 (b) 音频转写。',
        });
        return;
      }

      const { cleanText, timestampedText } = formatTranscriptLines(lines);

      res.json({
        hasCaptions: true,
        meta,
        elapsedMs: Date.now() - started,
        rawText: cleanText,
        timestampedText,
        charCount: cleanText.length,
        detectedSpeakers: estimateSpeakerCount(cleanText),
        language: chosen.languageCode || 'unknown',
        selectedTrackName: getTrackDisplayName(chosen),
        isAutoGenerated: chosen.kind === 'asr',
        tracks: tracks.map((t) => ({
          languageCode: t.languageCode || 'und',
          name: getTrackDisplayName(t),
          isAutoGenerated: t.kind === 'asr',
        })),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '字幕提取失败';
      res.status(500).json({ error: `字幕提取过程中出现异常：${msg}` });
    }
  });

  // Experiment (b): Cloud audio transcription with multi-speaker diarization
  app.post('/api/asr/transcribe', async (req, res) => {
    const started = Date.now();
    try {
      const { audioBase64, mimeType, fileName } = (req.body ?? {}) as {
        audioBase64?: string;
        mimeType?: string;
        fileName?: string;
      };

      if (!audioBase64 || typeof audioBase64 !== 'string') {
        res.status(400).json({ error: '请先上传有效的音频或视频文件。' });
        return;
      }

      const rawMime = (mimeType || 'audio/mp3').toLowerCase().split(';')[0].trim();
      if (!ALLOWED_AUDIO_MIMES.has(rawMime)) {
        res.status(400).json({
          error: `不支持的音视频格式（${rawMime}），请上传 MP3、M4A、WAV、MP4、MOV、WebM 或 OGG 文件。`,
        });
        return;
      }

      const estimatedBytes = Math.floor((audioBase64.length * 3) / 4);
      if (estimatedBytes > 18 * 1024 * 1024) {
        res.status(413).json({
          error:
            '单次云端转写文件请控制在 18MB 以内（超长视频建议先用本地 yt-dlp 导出低码率 MP3，或切换至本地 Qwen3-ASR 引擎）。',
        });
        return;
      }

      const normalizedMime = normalizeMimeType(rawMime);
      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          {
            type: 'audio',
            data: audioBase64,
            mime_type: normalizedMime,
          },
          {
            type: 'text',
            text: '请完整、准确地将这段音频转写为文字，并加上合理的标点与自然分段。如果音频中存在多位说话人（如访谈、圆桌、多人播客），请务必在每段发言前标注「说话人1:」「说话人2:」以区分不同发言人；若为单人讲述则直接输出自然分段文字。不要添加任何额外总结或开场白。',
          },
        ],
        store: false,
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: '语音识别未返回有效文字，请确认音频中包含清晰人声。' });
        return;
      }

      res.json({
        rawText,
        elapsedMs: Date.now() - started,
        charCount: rawText.length,
        detectedSpeakers: estimateSpeakerCount(rawText),
        engineLabel: '云端 Gemini 3.5 Transcribe',
        sourceNote: fileName ? `音频文件：${fileName}` : '上传音频转写完成',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '音频转写失败';
      res.status(500).json({ error: `云端 ASR 转写失败：${msg}` });
    }
  });

  // Stage 2: Road-friendly podcast script restructuring via Gemini Helium
  app.post('/api/script/optimize', async (req, res) => {
    try {
      const { transcript, presetId, customNote, videoTitle, videoDescription } = (req.body ??
        {}) as {
        transcript?: string;
        presetId?: string;
        customNote?: string;
        videoTitle?: string;
        videoDescription?: string;
      };

      if (!transcript || typeof transcript !== 'string' || transcript.trim().length < 20) {
        res.status(400).json({ error: '原始素材文本过短，请先在第一步提取或输入至少 20 字内容。' });
        return;
      }

      const preset =
        BUILTIN_PROMPT_PRESETS.find((p) => p.id === presetId) ?? BUILTIN_PROMPT_PRESETS[0];

      const clippedTranscript = transcript.trim().slice(0, 55000);
      const clippedDescription =
        typeof videoDescription === 'string' && videoDescription.trim()
          ? videoDescription.trim().slice(0, 6000)
          : '';

      const promptParts = [
        preset.instruction,
        customNote?.trim() ? `用户额外偏好：${customNote.trim()}` : '',
        videoTitle?.trim() ? `素材 / 视频标题：${videoTitle.trim()}` : '',
        clippedDescription
          ? `视频简介 / 描述（包含背景信息、章节、嘉宾名字或专有名词，请结合参考整理素材）：\n---\n${clippedDescription}\n---`
          : '',
        `原始字幕 / 转写 / 输入正文如下：\n---\n${clippedTranscript}\n---`,
      ].filter(Boolean);

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          '你是一位资深通勤播客总编，擅长把视频字幕、音视频转写稿或文章素材，重构为纯听觉友好、逻辑清晰、适合早上开车收听的中文播客脚本。请严格返回符合 JSON Schema 的结构化结果。控制总分段在 8 到 18 段之间，单段字数在 60 到 180 字之间。每一段必须显式标记清晰的 speaker 角色名（如 主播、搭档、嘉宾、小明、小李，绝不可留空）；若为多人模式请将角色控制在 2 到 3 位清晰角色内，若为单人模式统一使用 主播，便于后续「〔角色名〕 台词」多音色合成。',
        input: promptParts.join('\n\n'),
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              title: {
                type: 'string',
                description: '吸引人且简明扼要的通勤播客单期标题（25字以内）',
              },
              outline: {
                type: 'array',
                items: { type: 'string' },
                description: '3 到 5 条供开车前快速扫一眼的听觉核心要点',
              },
              segments: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    speaker: {
                      type: 'string',
                      description: '必填角色名称，如 主播、搭档、小明、小李（不含〔〕括号）',
                    },
                    style: {
                      type: 'string',
                      description: '简短语气指导，如 沉稳开场、好奇追问、干货拆解',
                    },
                    text: {
                      type: 'string',
                      description: '去除了画面指代词、适合朗读收听的自然口语台词，不含角色名前缀',
                    },
                  },
                  required: ['speaker', 'style', 'text'],
                },
              },
            },
            required: ['title', 'outline', 'segments'],
          },
        },
      });

      const rawJson = interaction.output_text?.trim();
      if (!rawJson) {
        res.status(502).json({ error: 'AI 改写未返回结果，请重试。' });
        return;
      }

      const parsed = JSON.parse(rawJson) as {
        title?: string;
        outline?: string[];
        segments?: Array<{ speaker?: string; style?: string; text?: string }>;
      };

      const segments = (parsed.segments ?? [])
        .map((seg, i) => ({
          id: `seg-${i + 1}`,
          speaker:
            (seg.speaker || DEFAULT_VOICE_SPEAKER).replace(/^[〔【[<]+|[〕】\]>]+$/g, '').trim() ||
            DEFAULT_VOICE_SPEAKER,
          style: (seg.style || '自然清晰的播客讲述').trim(),
          text: (seg.text || '').trim(),
        }))
        .filter((s) => s.text.length > 0);

      if (segments.length === 0) {
        res.status(502).json({ error: 'AI 返回的播客脚本为空，请重试。' });
        return;
      }

      res.json({
        title: parsed.title?.trim() || videoTitle?.trim() || '晨途精选播客',
        outline: (parsed.outline ?? []).filter((x) => typeof x === 'string' && x.trim().length > 0),
        segments,
        taggedText: formatScriptAsTaggedText(segments),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '播客改写失败';
      res.status(500).json({ error: `站内 AI 改写失败：${msg}` });
    }
  });

  // Stage 3: Single-speaker & Multi-speaker Cloud TTS via Gemini 3.8 TTS
  app.post('/api/tts/synthesize', async (req, res) => {
    try {
      const { segments, speakerVoices } = (req.body ?? {}) as {
        segments?: Array<{ speaker: string; style?: string; text: string }>;
        speakerVoices?: Array<{ speaker: string; cloudVoice: string; style?: string }>;
      };

      if (!Array.isArray(segments) || segments.length === 0) {
        res.status(400).json({ error: '缺少待合成的播客台词片段。' });
        return;
      }

      const cleanSegments = segments
        .map((s) => ({
          speaker: (s.speaker || '主播').trim(),
          style: (s.style || '自然流畅的播客主播').trim(),
          text: (s.text || '').trim(),
        }))
        .filter((s) => s.text.length > 0);

      if (cleanSegments.length === 0) {
        res.status(400).json({ error: '当前分段文本为空。' });
        return;
      }

      const voiceMap = new Map<string, { voice: string; style: string }>();
      for (const cfg of speakerVoices ?? []) {
        const safeVoice = ALLOWED_CLOUD_VOICES.has(cfg.cloudVoice) ? cfg.cloudVoice : 'Kore';
        voiceMap.set(cfg.speaker, {
          voice: safeVoice,
          style: cfg.style || '自然清晰的播客讲述',
        });
      }

      const uniqueSpeakers: string[] = [];
      for (const seg of cleanSegments) {
        if (!uniqueSpeakers.includes(seg.speaker)) {
          uniqueSpeakers.push(seg.speaker);
        }
      }

      const fallbackVoices = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'];

      // Single-speaker chunk -> fast high-clarity gemini-3.8-flash-lite-tts
      if (uniqueSpeakers.length === 1) {
        const spk = uniqueSpeakers[0];
        const cfg = voiceMap.get(spk) ?? { voice: 'Kore', style: cleanSegments[0].style };
        const combinedText = cleanSegments.map((s) => s.text).join('\n');

        const interaction = await audioAi.interactions.create({
          model: 'gemini-3.8-flash-lite-tts',
          input: [
            {
              type: 'text',
              text: combinedText,
              annotations: [
                {
                  type: 'speech_metadata',
                  style: cfg.style || '清晰自然、适合驾驶收听的中文播客主播',
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [
              {
                voice: cfg.voice,
              },
            ],
          },
          store: false,
        });

        const audio = interaction.output_audio;
        if (!audio?.data) {
          res.status(502).json({ error: '云端语音合成未返回音频数据。' });
          return;
        }

        res.json({
          audioBase64: audio.data,
          mimeType: audio.mime_type || 'audio/wav',
          engineLabel: 'Gemini 3.8 Flash Lite TTS',
        });
        return;
      }

      // Multi-speaker chunk (2 speakers native dialogue via gemini-3.8-flash-tts;
      // if >2 speakers appear in one chunk, map extras cleanly to the 2 primary dialogue roles or separate calls on client)
      const activeSpeakers = uniqueSpeakers.slice(0, 2);
      const speakerConfigs = activeSpeakers.map((spk, idx) => {
        const cfg = voiceMap.get(spk);
        return {
          speaker: spk,
          voice: cfg?.voice ?? fallbackVoices[idx % fallbackVoices.length],
        };
      });

      const inputBlocks = cleanSegments.map((seg) => {
        const mappedSpeaker = activeSpeakers.includes(seg.speaker)
          ? seg.speaker
          : activeSpeakers[1];
        const cfg = voiceMap.get(seg.speaker);
        return {
          type: 'text' as const,
          text: `${mappedSpeaker}: ${seg.text}`,
          annotations: [
            {
              type: 'speech_metadata' as const,
              speaker: mappedSpeaker,
              style: seg.style || cfg?.style || '自然生动的播客对谈语气',
            },
          ],
        };
      });

      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.8-flash-tts',
        input: inputBlocks,
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: {
            speakers: speakerConfigs,
          },
        },
        store: false,
      });

      const audio = interaction.output_audio;
      if (!audio?.data) {
        res.status(502).json({ error: '云端多人播客合成未返回音频数据。' });
        return;
      }

      res.json({
        audioBase64: audio.data,
        mimeType: audio.mime_type || 'audio/wav',
        engineLabel: 'Gemini 3.8 Flash TTS（多人播客）',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '语音合成失败';
      res.status(500).json({ error: `云端 TTS 合成失败：${msg}` });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CommuteCast Studio server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
