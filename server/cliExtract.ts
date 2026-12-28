import fs from 'node:fs/promises';
import path from 'node:path';
import { processAudioExtract } from './audio.ts';
import { getJobDir } from './config.ts';
import { buildSkillExportMarkdown } from './skillExport.ts';
import type { CookiesBrowser } from './types.ts';
import { extractYouTubeVideoId } from './windowing.ts';
import { extractYouTubeTranscript } from './youtube.ts';

const COOKIES_BROWSERS = new Set<CookiesBrowser>([
  'none',
  'chrome',
  'safari',
  'edge',
  'firefox',
  'arc',
]);

export function getStringFlag(
  flags: Record<string, string | boolean>,
  key: string
): string | undefined {
  const val = flags[key];
  return typeof val === 'string' ? val : undefined;
}

export function parseIntFlag(
  raw: string | undefined,
  name: string,
  min: number,
  max: number,
  fallback: number
): number {
  if (raw === undefined) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    console.error(`Error: invalid --${name} value "${raw}" (expected integer ${min}-${max}).`);
    process.exit(1);
  }
  return parsed;
}

export async function runExtractCommand(
  target: string,
  flags: Record<string, string | boolean>,
  jsonMode: boolean
): Promise<void> {
  if (!target) {
    console.error('Error: missing <url-or-file> argument.');
    process.exit(1);
  }

  const windowMinutes = parseIntFlag(getStringFlag(flags, 'window'), 'window', 10, 120, 45);
  const rawCookies = getStringFlag(flags, 'cookies') as CookiesBrowser | undefined;
  const cookiesBrowser: CookiesBrowser =
    rawCookies && COOKIES_BROWSERS.has(rawCookies) ? rawCookies : 'none';
  const outPath = getStringFlag(flags, 'out');
  const splitOnly = flags['split-only'] === true || flags['split-only'] === 'true';

  const isYouTube = extractYouTubeVideoId(target) !== null;

  if (isYouTube) {
    const result = await extractYouTubeTranscript({
      url: target,
      windowMinutes,
      cookiesBrowser,
    });

    if (!result.hasCaptions || !result.jobId) {
      if (jsonMode) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.error(`Extraction failed: ${result.reason || 'No captions available'}`);
      }
      process.exit(1);
    }

    const jobDir = getJobDir(result.jobId);
    const skillMarkdown = await buildSkillExportMarkdown({
      meta: result.meta,
      timestampedText: result.timestampedText || result.rawText || '',
      durationSec: result.meta.durationSec,
      mode: 'auto',
    });
    const exportPath = outPath ? path.resolve(outPath) : path.join(jobDir, 'skill-bundle.md');
    await fs.writeFile(exportPath, skillMarkdown, 'utf8');

    if (jsonMode) {
      console.log(
        JSON.stringify(
          {
            ok: true,
            jobId: result.jobId,
            jobDir,
            exportMarkdownPath: exportPath,
            exportMarkdownBytes: Buffer.byteLength(skillMarkdown, 'utf8'),
            sourceEngine: result.sourceEngine,
            elapsedMs: result.elapsedMs,
            meta: result.meta,
            charCount: result.charCount,
            lineCount: result.lineCount,
            language: result.language,
            selectedTrackName: result.selectedTrackName,
            windowMinutes,
            windowCount: result.windows?.length ?? 0,
            windows: (result.windows ?? []).map((w) => ({
              index: w.index,
              label: w.label,
              startSec: w.startSec,
              endSec: w.endSec,
              charCount: w.charCount,
            })),
          },
          null,
          2
        )
      );
      return;
    }

    console.log(`Extracted: ${result.meta.title}`);
    console.log(`Job ID:    ${result.jobId}`);
    console.log(`Engine:    ${result.sourceEngine}`);
    console.log(`Chars:     ${result.charCount} (${result.lineCount} lines)`);
    console.log(`Windows:   ${result.windows?.length ?? 0} (${windowMinutes} min each)`);
    console.log(`Elapsed:   ${result.elapsedMs} ms`);
    console.log(`Bundle:    ${exportPath}`);
    return;
  }

  // Local audio/video file path
  const resolvedFile = path.resolve(target);
  const audioResult = await processAudioExtract({
    filePath: resolvedFile,
    windowMinutes,
    splitOnly,
  });
  const jobDir = getJobDir(audioResult.jobId);
  const skillMarkdown = await buildSkillExportMarkdown({
    meta: {
      url: '',
      videoId: audioResult.jobId,
      title: path.basename(resolvedFile),
      author: audioResult.engineLabel,
      durationSec: Math.ceil(audioResult.durationSec),
    },
    timestampedText: audioResult.timestampedText || audioResult.rawText,
    durationSec: audioResult.durationSec,
    mode: 'auto',
  });
  const exportPath = outPath ? path.resolve(outPath) : path.join(jobDir, 'skill-bundle.md');
  await fs.writeFile(exportPath, skillMarkdown, 'utf8');

  if (jsonMode) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          jobId: audioResult.jobId,
          jobDir,
          exportMarkdownPath: exportPath,
          durationSec: audioResult.durationSec,
          silencesCount: audioResult.silences.length,
          chunksCount: audioResult.chunks.length,
          charCount: audioResult.charCount,
          windowCount: audioResult.windows.length,
          elapsedMs: audioResult.elapsedMs,
          splitOnly: Boolean(audioResult.splitOnly),
        },
        null,
        2
      )
    );
    return;
  }

  console.log(`Processed audio: ${resolvedFile}`);
  console.log(`Job ID:   ${audioResult.jobId}`);
  console.log(`Chunks:   ${audioResult.chunks.length} (${audioResult.silences.length} silences)`);
  console.log(`Chars:    ${audioResult.charCount}`);
  console.log(`Bundle:   ${exportPath}`);
}
