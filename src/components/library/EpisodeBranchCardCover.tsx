import { Headphones } from 'lucide-react';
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

interface EpisodeBranchCardCoverProps {
  episode: PodcastEpisode;
  coverSrc: string | null;
  showCover: boolean;
  onCoverError: () => void;
}

export function EpisodeBranchCardCover({
  episode,
  coverSrc,
  showCover,
  onCoverError,
}: EpisodeBranchCardCoverProps) {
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

      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/55 to-transparent" />

      <span className="absolute bottom-2.5 right-2.5 z-10 rounded-md bg-black/65 backdrop-blur-sm px-1.5 py-0.5 tabular-nums text-xs text-white">
        {formatTimestamp(episode.durationSec)}
      </span>
    </div>
  );
}
