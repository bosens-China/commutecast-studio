import { Headphones } from 'lucide-react';

interface SpinningVinylDiscProps {
  coverSrc: string | null;
  showCover: boolean;
  title: string;
  isPlaying: boolean;
  onCoverError: () => void;
  sizeClassName: string;
  compact?: boolean;
}

export function SpinningVinylDisc({
  coverSrc,
  showCover,
  title,
  isPlaying,
  onCoverError,
  sizeClassName,
  compact = false,
}: SpinningVinylDiscProps) {
  return (
    <div className={`relative rounded-full shrink-0 ${sizeClassName}`} aria-hidden="true">
      <div className="absolute inset-4 rounded-full bg-gradient-to-tr from-sky-400/25 via-violet-400/20 to-rose-300/25 dark:from-indigo-500/25 dark:via-sky-500/15 dark:to-emerald-500/20 blur-2xl" />
      <div
        className={`relative h-full w-full rounded-full border border-white/70 dark:border-white/15 bg-white/45 dark:bg-white/[0.06] backdrop-blur-md shadow-[0_24px_70px_-14px_rgba(15,23,42,0.16)] dark:shadow-[0_28px_80px_-14px_rgba(0,0,0,0.65)] animate-vinyl-spin ${isPlaying ? '' : '[animation-play-state:paused]'}`}
      >
        <div className="vinyl-grooves absolute inset-2 rounded-full opacity-90" />
        <div className="absolute inset-[7%] rounded-full border border-zinc-900/[0.06] dark:border-white/[0.08]" />
        <div className="absolute inset-[12%] rounded-full border border-zinc-900/[0.04] dark:border-white/[0.06]" />
        <div className="absolute inset-[16%] rounded-full overflow-hidden ring-1 ring-black/10 dark:ring-white/15 shadow-lg">
          {showCover && coverSrc ? (
            <img
              src={coverSrc}
              alt={title}
              onError={onCoverError}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="relative h-full w-full bg-gradient-to-br from-sky-500/85 via-indigo-500/85 to-rose-400/80 dark:from-indigo-600/85 dark:via-slate-800 dark:to-emerald-700/80 flex flex-col items-center justify-center gap-3 text-white/95">
              <div className="pointer-events-none absolute inset-[9%] rounded-full border border-white/20" />
              <div
                className={`relative flex items-center justify-center rounded-full bg-white/15 ring-1 ring-white/25 backdrop-blur-xs shadow-sm ${
                  compact ? 'h-12 w-12' : 'h-24 w-24'
                }`}
              >
                <Headphones className={compact ? 'h-5 w-5' : 'h-10 w-10'} />
              </div>
              {!compact && (
                <div className="flex items-end gap-1.5 h-5">
                  <span className="w-1 h-2.5 rounded-full bg-white/60" />
                  <span className="w-1 h-5 rounded-full bg-white/90" />
                  <span className="w-1 h-3.5 rounded-full bg-white/75" />
                  <span className="w-1 h-4.5 rounded-full bg-white/85" />
                  <span className="w-1 h-2 rounded-full bg-white/60" />
                </div>
              )}
            </div>
          )}
        </div>
        {showCover && coverSrc && (
          <div
            className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/75 dark:border-white/25 bg-white/65 dark:bg-zinc-950/75 backdrop-blur-sm shadow-inner ${compact ? 'h-3.5 w-3.5' : 'h-7 w-7'}`}
          />
        )}
      </div>
    </div>
  );
}
