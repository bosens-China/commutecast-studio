import {
  addRadarSource,
  getRadarPayload,
  refreshRadar,
  removeRadarSource,
  translateCachedRadarItems,
} from './radar.ts';
import type { RadarGroupId } from './radarTypes.ts';

const VALID_GROUPS = new Set<RadarGroupId>([
  'frontend-build',
  'systems-langs',
  'ai-frontier',
  'econ-world',
  'custom',
]);

function getFlagStr(flags: Record<string, string | boolean>, key: string): string | undefined {
  const val = flags[key];
  return typeof val === 'string' ? val : undefined;
}

function getFlagInt(
  flags: Record<string, string | boolean>,
  key: string,
  fallback: number,
  min: number,
  max: number,
  jsonMode: boolean
): number {
  const raw = getFlagStr(flags, key);
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    const msg = `Invalid --${key} value "${raw}" (expected integer ${min}-${max}).`;
    if (jsonMode) console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
    else console.error(`Error: ${msg}`);
    process.exit(1);
  }
  return parsed;
}

export async function runRadarCliCommand(
  positionals: string[],
  flags: Record<string, string | boolean>,
  jsonMode: boolean
): Promise<void> {
  const sub = positionals[0] || 'list';

  if (sub === 'refresh') {
    const translate = flags['no-translate'] !== true;
    const summary = await refreshRadar({ translate });
    if (jsonMode) {
      console.log(JSON.stringify(summary, null, 2));
      return;
    }
    console.log(
      `Refreshed ${summary.fetchedSources} sources (${summary.fetchedItems} entries, ${summary.translatedCount} translated, ${summary.errors.length} errors).`
    );
    return;
  }

  if (sub === 'translate') {
    const days = getFlagInt(flags, 'days', 30, 1, 365, jsonMode);
    const month = getFlagStr(flags, 'month');
    const result = await translateCachedRadarItems({ days, month });
    if (jsonMode) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    console.log(
      result.skippedNoKey
        ? 'Skipped: Gemini API key is not configured.'
        : `Translated ${result.translatedCount} radar video titles.`
    );
    return;
  }

  if (sub === 'add') {
    const input = positionals[1];
    if (!input) {
      console.error('Error: missing <handle-or-url> argument for `radar add`.');
      process.exit(1);
    }
    const rawGroup = getFlagStr(flags, 'group') as RadarGroupId | undefined;
    const group: RadarGroupId = rawGroup && VALID_GROUPS.has(rawGroup) ? rawGroup : 'custom';
    const result = await addRadarSource(input, { group, name: getFlagStr(flags, 'name') });
    if (jsonMode) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    console.log(
      `${result.added ? 'Added' : 'Exists'}: ${result.source.name} (${result.source.id})`
    );
    return;
  }

  if (sub === 'remove') {
    const id = positionals[1];
    if (!id) {
      console.error('Error: missing <source-id> argument for `radar remove`.');
      process.exit(1);
    }
    const ok = await removeRadarSource(id);
    if (jsonMode) {
      console.log(JSON.stringify({ ok, id }, null, 2));
      return;
    }
    console.log(ok ? `Removed source ${id}.` : `Source ${id} not found.`);
    return;
  }

  if (sub !== 'list') {
    const msg = `Unknown radar subcommand "${sub}". Expected one of: list, refresh, translate, add, remove.`;
    if (jsonMode) console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
    else console.error(`Error: ${msg}`);
    process.exit(1);
  }

  const days = getFlagInt(flags, 'days', 30, 1, 365, jsonMode);
  const month = getFlagStr(flags, 'month');
  const minMinutes = getFlagInt(flags, 'min-minutes', 10, 0, 120, jsonMode);
  const rawGroup = getFlagStr(flags, 'group');
  const group: RadarGroupId | 'all' =
    rawGroup && VALID_GROUPS.has(rawGroup as RadarGroupId) ? (rawGroup as RadarGroupId) : 'all';
  const payload = await getRadarPayload({ days, month, group, minMinutes });

  if (jsonMode) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }
  const rangeLabel = month ? `month ${month}` : `last ${days}d`;
  console.log(
    `CommuteCast Radar (${payload.items.length} videos in ${rangeLabel}, min ${minMinutes}m):`
  );
  for (const item of payload.items.slice(0, 20)) {
    const dur = item.durationSec ? `${Math.round(item.durationSec / 60)}m` : '?m';
    console.log(`- [${item.sourceName} · ${dur}] ${item.translatedTitle || item.title}`);
    console.log(`  ${item.url}`);
  }
}
