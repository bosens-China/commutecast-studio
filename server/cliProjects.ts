import { getProjectById, listProjects } from './db/projectsRepo.ts';
import {
  ensureYouTubeProject,
  generateSingleChapterSync,
  planProjectById,
} from './longVideo/projectService.ts';
import type {
  ChapterTargetMinutes,
  CookiesBrowser,
  GeminiRewriteModel,
  PodcastMode,
  ProjectChapter,
  TtsEngine,
} from './types.ts';
import { extractYouTubeVideoId, formatTimestamp } from './windowing.ts';

const ALLOWED_COOKIES = new Set<CookiesBrowser>([
  'none',
  'chrome',
  'safari',
  'edge',
  'firefox',
  'arc',
]);

function failCli(msg: string, jsonMode: boolean): never {
  if (jsonMode) console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
  else console.error(`Error: ${msg}`);
  process.exit(1);
}

function readStringFlag(
  flags: Record<string, string | boolean>,
  key: string,
  jsonMode: boolean
): string | undefined {
  const val = flags[key];
  if (val === undefined) return undefined;
  if (typeof val !== 'string' || !val.trim()) {
    failCli(`Flag --${key} requires a non-empty value.`, jsonMode);
  }
  return val.trim();
}

function parseForceFlag(flags: Record<string, string | boolean>, jsonMode: boolean): boolean {
  const val = flags.force;
  if (val === undefined || val === false || val === 'false') return false;
  if (val === true || val === 'true') return true;
  failCli(`Invalid --force "${String(val)}" (expected true or false).`, jsonMode);
}

function parseTargetFlag(
  raw: string | undefined,
  jsonMode: boolean
): ChapterTargetMinutes | undefined {
  if (!raw) return undefined;
  const n = Number.parseInt(raw, 10);
  if (n === 10 || n === 20 || n === 30 || n === 45 || n === 60) return n;
  failCli(`Invalid --target "${raw}" (expected 10, 20, 30, 45, or 60).`, jsonMode);
}

function parseModelFlag(
  raw: string | undefined,
  jsonMode: boolean
): GeminiRewriteModel | undefined {
  if (!raw) return undefined;
  if (
    raw === 'helium' ||
    raw === 'gemini-4-helium' ||
    raw === 'flash' ||
    raw === 'flash-lite' ||
    raw === 'gemini-3.8-flash' ||
    raw === 'gemini-3.5-flash-lite'
  ) {
    return 'gemini-4-helium';
  }
  failCli(`Invalid --model "${raw}" (expected gemini-4-helium or helium).`, jsonMode);
}

function parseModeFlag(raw: string | undefined, jsonMode: boolean): PodcastMode | undefined {
  if (!raw) return undefined;
  if (raw === 'auto' || raw === 'solo' || raw === 'dual' || raw === 'multi') return raw;
  failCli(`Invalid --mode "${raw}" (expected auto, solo, dual, or multi).`, jsonMode);
}

function parseEngineFlag(raw: string | undefined, jsonMode: boolean): TtsEngine | undefined {
  if (!raw) return undefined;
  if (raw === 'local' || raw === 'gemini') return raw;
  failCli(`Invalid --engine "${raw}" (expected gemini or local).`, jsonMode);
}

function parseCookiesFlag(raw: string | undefined, jsonMode: boolean): CookiesBrowser | undefined {
  if (!raw) return undefined;
  if (ALLOWED_COOKIES.has(raw as CookiesBrowser)) return raw as CookiesBrowser;
  failCli(
    `Invalid --cookies "${raw}" (expected none, chrome, safari, edge, firefox, or arc).`,
    jsonMode
  );
}

function resolveRequestedChapters(
  chapters: ProjectChapter[],
  rawSpec: string,
  jsonMode: boolean
): ProjectChapter[] {
  const tokens = rawSpec
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (tokens.length === 0) {
    failCli('Missing chapter list in --chapters (e.g. --chapters 1,3).', jsonMode);
  }
  const byIndex = new Map(chapters.map((ch) => [ch.chapterIndex, ch]));
  const byId = new Map(chapters.map((ch) => [ch.id, ch]));
  const seen = new Set<string>();
  const resolved: ProjectChapter[] = [];

  for (const token of tokens) {
    let found = byId.get(token);
    if (!found && /^\d+$/.test(token)) {
      found = byIndex.get(Number.parseInt(token, 10));
    }
    if (!found) {
      failCli(
        `Chapter "${token}" not found in project (available: 1..${chapters.length}).`,
        jsonMode
      );
    }
    if (!seen.has(found.id)) {
      seen.add(found.id);
      resolved.push(found);
    }
  }
  return resolved;
}

export async function runProjectsCliCommand(
  positionals: string[],
  flags: Record<string, string | boolean>,
  jsonMode: boolean
): Promise<void> {
  const sub = positionals[0] || 'list';

  if (sub === 'list') {
    const projects = listProjects();
    if (jsonMode) {
      console.log(JSON.stringify({ projects }, null, 2));
      return;
    }
    console.log(`EarFlow Long-Video Projects (${projects.length} total)\n`);
    for (const p of projects) {
      console.log(
        `- [${p.id}] ${p.title} (${formatTimestamp(p.durationSec)} · ${p.completedChapterCount}/${p.chapterCount} chapters · ${p.status})`
      );
      console.log(`  ${p.sourceUrl}`);
    }
    return;
  }

  if (sub === 'plan') {
    const target = positionals[1];
    if (!target) {
      failCli('Missing <url-or-projectId> argument for `projects plan`.', jsonMode);
    }
    const targetChapterMinutes = parseTargetFlag(
      readStringFlag(flags, 'target', jsonMode),
      jsonMode
    );
    const model = parseModelFlag(readStringFlag(flags, 'model', jsonMode), jsonMode);
    const force = parseForceFlag(flags, jsonMode);
    const cookiesBrowser = parseCookiesFlag(readStringFlag(flags, 'cookies', jsonMode), jsonMode);

    let result: { project: Awaited<ReturnType<typeof planProjectById>>; reused: boolean };
    try {
      const isUrl = Boolean(extractYouTubeVideoId(target));
      result = isUrl
        ? await ensureYouTubeProject({
            url: target,
            autoPlan: true,
            targetChapterMinutes,
            model,
            cookiesBrowser,
            forceReplan: force,
          })
        : {
            project: await planProjectById(target, {
              targetChapterMinutes,
              model,
              force,
            }),
            reused: true,
          };
    } catch (err) {
      failCli(err instanceof Error ? err.message : String(err), jsonMode);
    }

    if (jsonMode) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    const { project } = result;
    console.log(
      `Project [${project.id}] ${project.title} (${formatTimestamp(project.durationSec)}, ${project.chapters.length} chapters${result.reused ? ', reused' : ''})\n`
    );
    for (const ch of project.chapters) {
      console.log(
        `  ${String(ch.chapterIndex).padStart(2, '0')}. [${ch.timeRange}] ${ch.title} (${ch.suggestedMode || 'dual'} · ${ch.status})`
      );
    }
    return;
  }

  if (sub === 'generate') {
    const projectId = positionals[1];
    if (!projectId) {
      failCli('Missing <projectId> argument for `projects generate`.', jsonMode);
    }
    const rawChapters = readStringFlag(flags, 'chapters', jsonMode);
    if (!rawChapters) {
      failCli('Missing required --chapters flag (e.g. --chapters 1,3).', jsonMode);
    }
    const project = getProjectById(projectId);
    if (!project) {
      failCli(`Project "${projectId}" not found.`, jsonMode);
    }
    if (project.chapters.length === 0) {
      failCli(
        `Project "${projectId}" has no planned chapters yet. Run \`projects plan\` first.`,
        jsonMode
      );
    }

    const mode = parseModeFlag(readStringFlag(flags, 'mode', jsonMode), jsonMode);
    const targetChapterMinutes = parseTargetFlag(
      readStringFlag(flags, 'target', jsonMode),
      jsonMode
    );
    const model = parseModelFlag(readStringFlag(flags, 'model', jsonMode), jsonMode);
    const ttsEngine = parseEngineFlag(readStringFlag(flags, 'engine', jsonMode), jsonMode);
    const customNote = readStringFlag(flags, 'note', jsonMode);
    const selected = resolveRequestedChapters(project.chapters, rawChapters, jsonMode);

    const generated: Array<{
      chapterId: string;
      chapterIndex: number;
      title: string;
      episodeId: string;
      filePath: string;
      durationSec: number;
    }> = [];
    const failed: Array<{ chapterId: string; chapterIndex: number; error: string }> = [];

    for (const ch of selected) {
      if (!jsonMode) {
        console.log(
          `Generating chapter ${ch.chapterIndex}/${project.chapters.length}: [${ch.timeRange}] ${ch.title}...`
        );
      }
      try {
        const res = await generateSingleChapterSync({
          projectId: project.id,
          chapterId: ch.id,
          mode,
          targetChapterMinutes,
          model,
          customNote,
          ttsEngine,
        });
        generated.push({
          chapterId: res.chapter.id,
          chapterIndex: res.chapter.chapterIndex,
          title: res.episode.title,
          episodeId: res.episode.id,
          filePath: res.episode.filePath,
          durationSec: res.episode.durationSec,
        });
      } catch (err) {
        failed.push({
          chapterId: ch.id,
          chapterIndex: ch.chapterIndex,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const updatedProject = getProjectById(project.id) ?? project;
    if (jsonMode) {
      console.log(
        JSON.stringify(
          { ok: failed.length === 0, project: updatedProject, generated, failed },
          null,
          2
        )
      );
      if (failed.length > 0 && generated.length === 0) process.exit(1);
      return;
    }

    for (const g of generated) {
      console.log(
        `- [OK] Ch ${g.chapterIndex} (${g.durationSec}s): ${g.episodeId} -> ${g.filePath}`
      );
    }
    for (const f of failed) {
      console.error(`- [FAILED] Ch ${f.chapterIndex}: ${f.error}`);
    }
    if (failed.length > 0 && generated.length === 0) process.exit(1);
    return;
  }

  failCli(`Unknown projects subcommand "${sub}". Expected one of: list, plan, generate.`, jsonMode);
}
