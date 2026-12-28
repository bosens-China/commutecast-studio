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
    const isShortScript = episode.segments.length <= 4;
    const containerCls = isShortScript
      ? mobile
        ? 'min-h-full flex flex-col justify-center gap-4 py-6'
        : 'min-h-full flex flex-col justify-center gap-5 py-8'
      : mobile
        ? 'flex flex-col gap-3.5 py-[10vh]'
        : 'flex flex-col gap-4 py-[18vh]';

    return (
      <div className={containerCls}>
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
              className="group/line flex flex-col gap-0.5 w-full text-left py-1 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors duration-200"
            >
              <div className="flex items-center gap-2">
                <span
                  className={`text-xs font-medium transition-colors duration-200 ${
                    isActive
                      ? 'text-foreground/70'
                      : 'text-foreground/35 group-hover/line:text-foreground/60'
                  }`}
                >
                  {seg.speaker}
                </span>
                {timing && (
                  <span
                    className={`text-xs tabular-nums transition-opacity duration-200 text-foreground ${
                      isActive ? 'opacity-55' : 'opacity-0 group-hover/line:opacity-45'
                    }`}
                  >
                    {formatTimestamp(timing.startSec)}
                  </span>
                )}
              </div>
              <p
                className={`break-words transition-colors duration-200 ${
                  mobile
                    ? isActive
                      ? 'text-[15px] font-medium leading-[1.75] text-foreground'
                      : 'text-[13px] leading-[1.7] text-foreground/45 group-hover/line:text-foreground/80'
                    : isActive
                      ? 'text-[17px] xl:text-lg font-medium leading-[1.8] max-w-[60ch] text-foreground'
                      : 'text-sm xl:text-[15px] leading-[1.75] max-w-[60ch] text-foreground/45 group-hover/line:text-foreground/80'
                }`}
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
    <div className={mobile ? 'py-6 flex flex-col gap-4' : 'py-8 flex flex-col gap-5 max-w-[60ch]'}>
      {episode.outline.length > 0 ? (
        <ol className="flex flex-col gap-3.5">
          {episode.outline.map((item, idx) => (
            <li
              key={idx}
              className={`flex items-baseline gap-3 text-foreground/85 ${
                mobile ? 'text-sm leading-relaxed' : 'text-sm xl:text-[15px] leading-[1.75]'
              }`}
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
      <div className="pt-4 border-t border-foreground/10 flex flex-col gap-2 text-xs text-foreground/55">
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
