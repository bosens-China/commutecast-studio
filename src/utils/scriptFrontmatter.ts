import type { PodcastCastMember, PodcastMode } from '../types';

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\'/g, "'").trim();
  }
  return trimmed;
}

function applyCastField(target: Partial<PodcastCastMember>, key: string, value: string): void {
  if (key === 'role') target.role = value;
  else if (key === 'voice_id' || key === 'voiceId') target.voiceId = value;
  else if (key === 'persona') target.persona = value;
  else if (key === 'voice_design_prompt' || key === 'voiceDesignPrompt') {
    target.voiceDesignPrompt = value;
  }
}

export interface ParsedFrontmatter {
  protocol?: string;
  title?: string;
  mode?: Exclude<PodcastMode, 'auto'>;
  modeReason?: string;
  engineHint?: string;
  targetMinutes?: number;
  cast: PodcastCastMember[];
  body: string;
}

export function parseSkillFrontmatter(text: string): ParsedFrontmatter {
  const match = /^---\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/.exec(text);
  if (!match) {
    return { cast: [], body: text };
  }

  const yamlLines = match[1].split('\n');
  const out: ParsedFrontmatter = { cast: [], body: match[2] };
  let inCast = false;
  let currentCast: Partial<PodcastCastMember> | null = null;

  const flushCast = () => {
    if (currentCast && currentCast.role?.trim()) {
      out.cast.push({
        role: currentCast.role.trim(),
        voiceId: currentCast.voiceId?.trim() || '',
        persona: currentCast.persona?.trim() || '',
        voiceDesignPrompt: currentCast.voiceDesignPrompt?.trim() || undefined,
      });
    }
    currentCast = null;
  };

  for (const line of yamlLines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (inCast) {
      if (/^-\s+/.test(trimmed)) {
        flushCast();
        currentCast = {};
        const afterDash = trimmed.replace(/^-\s+/, '');
        const kv = /^([a-zA-Z_]+)\s*:\s*(.*)$/.exec(afterDash);
        if (kv) applyCastField(currentCast, kv[1], unquoteYamlScalar(kv[2]));
        continue;
      }
      if (/^\s+/.test(line) && currentCast) {
        const kv = /^([a-zA-Z_]+)\s*:\s*(.*)$/.exec(trimmed);
        if (kv) applyCastField(currentCast, kv[1], unquoteYamlScalar(kv[2]));
        continue;
      }
      flushCast();
      inCast = false;
    }

    if (/^cast\s*:\s*$/.test(trimmed)) {
      inCast = true;
      continue;
    }

    const kv = /^([a-zA-Z_]+)\s*:\s*(.*)$/.exec(trimmed);
    if (!kv) continue;
    const key = kv[1];
    const value = unquoteYamlScalar(kv[2]);
    if (key === 'protocol') out.protocol = value;
    else if (key === 'title') out.title = value;
    else if (key === 'mode' && (value === 'solo' || value === 'dual' || value === 'multi')) {
      out.mode = value;
    } else if (key === 'mode_reason') out.modeReason = value;
    else if (key === 'engine_hint') out.engineHint = value;
    else if (key === 'target_minutes') {
      const n = Number.parseInt(value, 10);
      if (Number.isFinite(n) && n > 0) out.targetMinutes = n;
    }
  }
  flushCast();
  return out;
}
