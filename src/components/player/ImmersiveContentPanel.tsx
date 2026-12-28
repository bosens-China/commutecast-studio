import { ExternalLink } from 'lucide-react';
import type { PodcastEpisode } from '../../types';
import type { AudioPlayerController } from '../../hooks/useAudioPlayer';
import { formatFileSize, formatTimestamp } from '../../utils/podcastPipeline';

interface ImmersiveContentPanelProps {
  episode: PodcastEpisode;
  rightTab: 'lyrics' | 'outline';
  activeSegmentIndex: number;
  segmentTimings: AudioPlayerController['segmentTimings'];
  mobile: boolean;
  onSeekTo: (timeSec: number) => void;
}

export function ImmersiveContentPanel({
  episode,
  rightTab,
  activeSegmentIndex,
  segmentTimings,
  mobile,
  onSeekTo,
}: ImmersiveContentPanelProps) {
  if (rightTab === 'lyrics') {
    if (episode.segments.length === 0) {
      return <p className="text-sm text-foreground/50 py-16">该单集暂无可同步的台词记录。</p>;
    }
    return (
      <div className={mobile ? 'space-y-3.5 py-[14vh]' : 'space-y-4 py-[22vh]'}>
        {episode.segments.map((seg, idx) => {
          const isActive = idx === activeSegmentIndex;
          const timing = segmentTimings[idx];
          return (
            <button
              key={seg.id || idx}
              data-lyric-idx={idx}
              type="button"
              onClick={() => {
                if (timing) onSeekTo(timing.startSec);
              }}
              className="group/line block w-full text-left py-1 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors duration-200"
            >
              <div className="flex items-center gap-2 mb-0.5">
                <span
                  className={`text-xs font-medium transition-colors duration-200 ${isActive ? 'text-foreground/70' : 'text-foreground/35 group-hover/line:text-foreground/60'}`}
                >
                  {seg.speaker}
                </span>
                {timing && (
                  <span
                    className={`text-xs tabular-nums transition-opacity duration-200 text-foreground ${isActive ? 'opacity-55' : 'opacity-0 group-hover/line:opacity-45'}`}
                  >
                    {formatTimestamp(timing.startSec)}
                  </span>
                )}
              </div>
              <p
                className={`leading-relaxed break-words transition-colors duration-200 ${mobile ? (isActive ? 'text-base font-semibold text-foreground' : 'text-sm text-foreground/45 group-hover/line:text-foreground/80') : isActive ? 'text-xl xl:text-[22px] font-semibold text-foreground' : 'text-base xl:text-lg text-foreground/45 group-hover/line:text-foreground/80'}`}
              >
                {seg.text}
              </p>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className={mobile ? 'py-6 space-y-4' : 'py-8 space-y-5 max-w-[65ch]'}>
      {episode.outline.length > 0 ? (
        <ol className="space-y-4">
          {episode.outline.map((item, idx) => (
            <li
              key={idx}
              className={`flex items-baseline gap-3 leading-relaxed text-foreground/85 ${mobile ? 'text-sm' : 'text-base xl:text-lg'}`}
            >
              <span className="tabular-nums text-xs font-medium text-foreground/40 shrink-0 w-5">
                {idx + 1}.
              </span>
              <span className="break-words">{item}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-foreground/50">该单集暂无提纲摘要。</p>
      )}
      <div className="pt-4 border-t border-foreground/10 space-y-2 text-xs text-foreground/55">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>{episode.speakers.join(' / ')}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{formatFileSize(episode.byteSize)}</span>
        </div>
        {episode.sourceUrl && (
          <a
            href={episode.sourceUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-foreground/75 hover:text-foreground underline underline-offset-4 max-w-full"
          >
            <span className="truncate">{episode.sourceUrl}</span>
            <ExternalLink className="h-3 w-3 shrink-0" />
          </a>
        )}
      </div>
    </div>
  );
}
