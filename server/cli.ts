#!/usr/bin/env tsx
import 'dotenv/config';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getStringFlag, parseIntFlag, runExtractCommand } from './cliExtract.ts';
import { runProjectsCliCommand } from './cliProjects.ts';
import { runRadarCliCommand } from './cliRadar.ts';
import { loadConfig } from './config.ts';
import { runDoctor } from './doctor.ts';
import { getEpisodesListing } from './episodes.ts';
import { startStudioServer } from './index.ts';
import type { UsageRange } from './types.ts';
import { getUsageSummary } from './usage.ts';
import { getVoicesPayload } from './voiceCapabilities.ts';

interface ParsedArgs {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

const BOOLEAN_FLAGS = new Set(['help', 'prod', 'split-only', 'no-translate', 'force']);

export function parseCliArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=');
      if (eqIdx !== -1) {
        flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
      } else {
        const key = arg.slice(2);
        if (BOOLEAN_FLAGS.has(key)) {
          flags[key] = true;
        } else {
          const next = argv[i + 1];
          if (next && !next.startsWith('--')) {
            flags[key] = next;
            i += 1;
          } else {
            flags[key] = true;
          }
        }
      }
    } else {
      positionals.push(arg);
    }
  }

  return {
    command: positionals[0] || 'help',
    positionals: positionals.slice(1),
    flags,
  };
}

function printHelp(): void {
  console.log(`CommuteCast Studio CLI

Usage:
  commutecast serve [--port 3000] [--host 127.0.0.1] [--prod]
  commutecast doctor [--format json]
  commutecast extract <url-or-file> [--window 45] [--cookies <browser>] [--out <file.md>] [--format json]
  commutecast voices [--format json]
  commutecast episodes [--format json]
  commutecast usage [--range today|month|all] [--format json]
  commutecast radar [list|refresh|translate|add|remove] [--format json]
  commutecast projects list [--format json]
  commutecast projects plan <url-or-projectId> [--target 10|20|30|45] [--model flash-lite|helium] [--force] [--format json]
  commutecast projects generate <projectId> --chapters 1,3 [--mode auto|solo|dual|multi] [--target 10|20|30|45] [--format json]

Examples:
  commutecast serve --port 3000
  commutecast doctor --format json
  commutecast voices --format json
  commutecast episodes --format json
  commutecast usage --range month --format json
  commutecast extract "https://www.youtube.com/watch?v=PfyIEgLzNYI" --window 45 --format json`);
}

async function runDoctorCommand(jsonMode: boolean): Promise<void> {
  const report = await runDoctor();
  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`CommuteCast Pre-flight Doctor (${report.platform})`);
  console.log(`Status: ${report.ok ? 'OK' : 'ACTION REQUIRED'}`);
  console.log(`Jobs dir: ${report.jobsDir}`);
  console.log(`Output dir: ${report.outputDir}\n`);
  for (const check of report.checks) {
    const badge = check.status.toUpperCase().padEnd(7);
    console.log(`[${badge}] ${check.label}`);
    console.log(`          ${check.detail}`);
    if (check.status !== 'ok' && check.installCommands) {
      const cmd =
        report.platform === 'darwin'
          ? check.installCommands.macos
          : report.platform === 'win32'
            ? check.installCommands.windows
            : check.installCommands.linux;
      if (cmd) {
        console.log(`          Install: ${cmd}`);
      }
    }
  }
}

async function runVoicesCommand(jsonMode: boolean): Promise<void> {
  const payload = await getVoicesPayload();
  if (jsonMode) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }
  console.log(`CommuteCast Voice Library (${payload.voices.length} custom voices)`);
  console.log(`Local TTS fallback level: ${payload.localCapabilities.fallbackLevel}`);
  console.log(`Hint: ${payload.localCapabilities.hint}\n`);
  for (const v of payload.voices) {
    console.log(`- [${v.id}] ${v.name} (${v.source}, ${v.durationSec ?? '?'}s) ${v.persona}`);
  }
}

async function runEpisodesCommand(jsonMode: boolean): Promise<void> {
  const listing = await getEpisodesListing();
  if (jsonMode) {
    console.log(JSON.stringify(listing, null, 2));
    return;
  }
  console.log(
    `CommuteCast Episodes (${listing.episodes.length} total, dir: ${listing.outputDir})\n`
  );
  for (const ep of listing.episodes) {
    console.log(
      `- [${ep.id}] ${ep.title} (${ep.durationSec}s · ${ep.ttsEngine}) -> ${ep.filePath}`
    );
  }
}

async function runUsageCommand(
  flags: Record<string, string | boolean>,
  jsonMode: boolean
): Promise<void> {
  const rawRange = getStringFlag(flags, 'range') || 'month';
  const range: UsageRange =
    rawRange === 'today' || rawRange === 'month' || rawRange === 'all' ? rawRange : 'month';
  const summary = await getUsageSummary(range);
  if (jsonMode) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }
  console.log(`CommuteCast Usage Summary (${summary.range})`);
  console.log(
    `Calls: ${summary.totalCalls} (free: ${summary.freeCalls}, paid: ${summary.paidCalls}, local: ${summary.localCalls}, failovers: ${summary.failoverCount})`
  );
  console.log(
    `Estimated Paid Cost: ¥${summary.estimatedCostCny.toFixed(4)} ($${summary.estimatedCostUsd.toFixed(4)})`
  );
  console.log(`Saved via Free/Local: ¥${summary.savedCostCny.toFixed(4)}`);
  if (summary.monthlyBudgetCny > 0) {
    console.log(
      `Monthly Budget: ¥${summary.monthCostCny.toFixed(2)} / ¥${summary.monthlyBudgetCny.toFixed(2)}${summary.budgetExceeded ? ' [EXCEEDED]' : ''}`
    );
  }
}

async function main(): Promise<void> {
  const { command, positionals, flags } = parseCliArgs(process.argv.slice(2));
  const jsonMode = getStringFlag(flags, 'format') === 'json';

  if (flags.help || command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    return;
  }

  if (command === 'doctor') {
    await runDoctorCommand(jsonMode);
    return;
  }
  if (command === 'voices') {
    await runVoicesCommand(jsonMode);
    return;
  }
  if (command === 'episodes') {
    await runEpisodesCommand(jsonMode);
    return;
  }
  if (command === 'usage') {
    await runUsageCommand(flags, jsonMode);
    return;
  }
  if (command === 'radar') {
    await runRadarCliCommand(positionals, flags, jsonMode);
    return;
  }
  if (command === 'projects') {
    await runProjectsCliCommand(positionals, flags, jsonMode);
    return;
  }
  if (command === 'extract') {
    await runExtractCommand(positionals[0] || '', flags, jsonMode);
    return;
  }

  if (command === 'serve') {
    const cfg = await loadConfig();
    const host = getStringFlag(flags, 'host') || cfg.host;
    const port = parseIntFlag(getStringFlag(flags, 'port'), 'port', 1, 65535, cfg.port);
    const prod = flags.prod === true || process.env.NODE_ENV === 'production';
    await startStudioServer({ host, port, prod, runPreflightDoctor: true });
    return;
  }

  console.error(`Unknown command: ${command}`);
  printHelp();
  process.exit(1);
}

function isExecutedDirectly(): boolean {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  try {
    return realpathSync(argv1) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(argv1) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isExecutedDirectly()) {
  main().catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(msg);
    process.exit(1);
  });
}
