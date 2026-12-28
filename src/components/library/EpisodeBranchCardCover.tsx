import { ChevronLeft, ChevronRight, Headphones } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { PodcastEpisode } from '../../types';
import { formatTimestamp } from '../../utils/podcastPipeline';

const COVER_GRADIENTS = [
  'from-slate-800 via-zinc-900 to-indigo-950',
  'from-zinc-800 via-neutral-900 to-emerald-950',
  'from-stone-800 via-zinc-900 to-amber-950',
  'from-slate-900 via-indigo-950 to-sky-950',
];

function pickGradient(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return COVER_GRADIENTS[Math.abs(hash) % COVER_GRADIENTS.length];
}

function compactEngineLabel(label: string): string {
  const lower = label.toLowerCase();
  if (lower.includes('mimo')) return 'MiMo';
  if (lower.includes('gemini')) return 'Gemini TTS';
  if (lower.includes('mlx') || lower.includes('本地') || lower.includes('local')) return '本地 TTS';
  return label.split(/[（(]/)[0]?.trim() || label;
}

interface EpisodeBranchCardCoverProps {
  episode: PodcastEpisode;
  coverSrc: string | null;
  showCover: boolean;
  safeIdx: number;
  branchCount: number;
  isCurrentActive: boolean;
  isCurrentPlaying: boolean;
  onCoverError: () => void;
  onStepBranch: (delta: number) => void;
}

export function EpisodeBranchCardCover({
  episode,
  coverSrc,
  showCover,
  safeIdx,
  branchCount,
  isCurrentActive,
  isCurrentPlaying,
  onCoverError,
  onStepBranch,
}: EpisodeBranchCardCoverProps) {
  const hasMultipleBranches = branchCount > 1;
  const rawBadgeText = episode.branchLabel || episode.engineLabel;
  const badgeText = episode.branchLabel || compactEngineLabel(episode.engineLabel);
  const gradientClass = pickGradient(episode.groupId || episode.id);

  return (
    <div
      className={`relative aspect-video w-full overflow-hidden bg-gradient-to-br ${gradientClass}`}
    >
      {showCover ? (
        <img
          src={coverSrc!}
          alt={episode.title}
          loading="lazy"
          onError={onCoverError}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="relative h-full w-full flex flex-col items-center justify-center gap-2.5 text-zinc-100/90 px-4">
          <div className="pointer-events-none absolute h-28 w-28 rounded-full border border-white/[0.08] bg-white/[0.03]" />
          <div className="relative flex h-12 w-12 items-center justify-center rounded-full bg-white/10 ring-1 ring-white/15 backdrop-blur-xs">
            <Headphones className="h-5 w-5 opacity-90" aria-hidden="true" />
          </div>
          <span className="relative text-xs font-medium tracking-wide text-zinc-200/85 truncate max-w-[85%]">
            {episode.speakers.join(' · ') || '中文播客'}
          </span>
        </div>
      )}

      <div className="pointer-events-none absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-black/55 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/55 to-transparent" />

      {/* Top-left branch switcher pill */}
      {hasMultipleBranches && (
        <div className="absolute top-2.5 left-2.5 z-10 inline-flex items-center gap-0.5 rounded-full bg-black/65 backdrop-blur-sm border border-white/15 px-1 py-0.5 text-xs text-white">
          <button
            type="button"
            onClick={() => onStepBranch(-1)}
            aria-label="上一分支版本"
            className="p-0.5 rounded-full hover:bg-white/20 transition-colors"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="tabular-nums px-1">
            {safeIdx + 1} / {branchCount}
          </span>
          <button
            type="button"
            onClick={() => onStepBranch(1)}
            aria-label="下一分支版本"
            className="p-0.5 rounded-full hover:bg-white/20 transition-colors"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Top-right voice / branch badge */}
      <Badge
        variant="secondary"
        title={rawBadgeText}
        className="absolute top-2.5 right-2.5 z-10 min-w-0 shrink max-w-[60%] border-white/15 bg-black/65 text-white backdrop-blur-sm text-xs"
      >
        <span className="truncate">{badgeText}</span>
      </Badge>

      {/* Bottom-left active status indicator */}
      {isCurrentActive && (
        <Badge
          variant="default"
          className="absolute bottom-2.5 left-2.5 z-10 bg-emerald-500/95 text-white border-transparent gap-1.5 text-xs"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-white" />
          {isCurrentPlaying ? '播放中' : '已暂停'}
        </Badge>
      )}

      {/* Bottom-right duration label */}
      <span className="absolute bottom-2.5 right-2.5 z-10 rounded bg-black/65 backdrop-blur-sm px-1.5 py-0.5 tabular-nums text-xs text-white">
        {formatTimestamp(episode.durationSec)}
      </span>
    </div>
  );
}
