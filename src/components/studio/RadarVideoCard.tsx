import { useState } from 'react';
import { Check, ExternalLink } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { RadarVideoItem } from '../../types';
import { formatTimestamp } from '../../utils/podcastPipeline';

export function formatRadarRelativeTime(ts: number): string {
  const diffMs = Math.max(0, Date.now() - ts);
  const hours = Math.floor(diffMs / 3_600_000);
  if (hours < 1) return '刚刚';
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

interface RadarVideoCardProps {
  item: RadarVideoItem;
  selected: boolean;
  onToggle: (videoId: string) => void;
}

export function RadarVideoCard({ item, selected, onToggle }: RadarVideoCardProps) {
  const displayTitle = item.translatedTitle || item.title;
  const hasTranslation = Boolean(item.translatedTitle && item.translatedTitle !== item.title);
  const summaryText = item.translatedDescription || item.descriptionSnippet;

  // Prefer crisp 1280x720 16:9 HD thumbnail; gracefully fall back if unavailable
  const thumbCandidates = [
    `https://i.ytimg.com/vi/${item.videoId}/hq720.jpg`,
    `https://i.ytimg.com/vi/${item.videoId}/mqdefault.jpg`,
    item.thumbnailUrl,
  ];
  const [thumbState, setThumbState] = useState({ videoId: item.videoId, tier: 0 });
  const effectiveTier = thumbState.videoId === item.videoId ? thumbState.tier : 0;
  const activeThumb = thumbCandidates[Math.min(effectiveTier, thumbCandidates.length - 1)];

  const fallbackThumb = () => {
    setThumbState((prev) => {
      const current = prev.videoId === item.videoId ? prev.tier : 0;
      return {
        videoId: item.videoId,
        tier: current < thumbCandidates.length - 1 ? current + 1 : current,
      };
    });
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={() => onToggle(item.videoId)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onToggle(item.videoId);
        }
      }}
      className={`group rounded-lg border overflow-hidden flex flex-row sm:flex-col cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        selected
          ? 'border-primary bg-primary/[0.04] dark:bg-primary/[0.08]'
          : 'border-border/80 bg-card hover:border-foreground/25'
      }`}
    >
      {/* Balanced horizontal thumbnail on H5 (< sm); full-bleed top cover on sm+ */}
      <div className="relative w-36 shrink-0 aspect-video self-center ml-2.5 my-2.5 rounded-md sm:w-full sm:m-0 sm:rounded-none sm:self-auto overflow-hidden bg-muted">
        <img
          src={activeThumb}
          alt={displayTitle}
          loading="lazy"
          onError={fallbackThumb}
          onLoad={(e) => {
            if (e.currentTarget.naturalWidth <= 120) fallbackThumb();
          }}
          className="h-full w-full object-cover"
        />
        <div className="pointer-events-none hidden sm:block absolute inset-x-0 top-0 h-10 bg-gradient-to-b from-black/55 to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-8 sm:h-9 bg-gradient-to-t from-black/60 to-transparent" />

        <span
          className={`absolute top-1 left-1 sm:top-1.5 sm:left-1.5 flex h-4 w-4 sm:h-5 sm:w-5 items-center justify-center rounded-full border text-xs transition-colors ${
            selected
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-white/75 bg-black/45 text-transparent group-hover:border-white'
          }`}
          aria-hidden="true"
        >
          <Check className="h-2.5 w-2.5 sm:h-3 sm:w-3" />
        </span>

        <Badge
          variant="secondary"
          className="hidden sm:inline-flex absolute top-1.5 right-1.5 max-w-[68%] min-w-0 shrink border-white/15 bg-black/65 text-white backdrop-blur-sm text-xs px-1.5 py-0"
        >
          <span className="truncate">{item.sourceName}</span>
        </Badge>

        {typeof item.durationSec === 'number' && item.durationSec > 0 && (
          <span className="absolute bottom-1 right-1 sm:bottom-1.5 sm:right-1.5 rounded bg-black/75 px-1 sm:px-1.5 py-0.5 tabular-nums text-xs leading-none text-white">
            {formatTimestamp(item.durationSec)}
          </span>
        )}
      </div>

      <div className="py-2.5 pr-3 pl-2.5 sm:p-3 flex-1 flex flex-col gap-1 min-w-0">
        <h3
          className="text-sm font-medium leading-snug text-foreground line-clamp-2 break-words"
          title={hasTranslation ? `${displayTitle}\n${item.title}` : displayTitle}
        >
          {displayTitle}
        </h3>
        {summaryText && (
          <p
            className="text-xs text-muted-foreground leading-relaxed line-clamp-2 break-words"
            title={summaryText}
          >
            {summaryText}
          </p>
        )}
        <div className="mt-auto pt-1 flex items-center justify-between gap-1.5 text-xs text-muted-foreground min-w-0">
          <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
            <span className="sm:hidden truncate text-foreground/75 max-w-[105px]">
              {item.sourceName}
            </span>
            <span className="sm:hidden shrink-0" aria-hidden="true">
              ·
            </span>
            <span className="tabular-nums shrink-0">
              {formatRadarRelativeTime(item.publishedAt)}
            </span>
            {item.inLibrary && (
              <Badge variant="secondary" className="min-w-0 shrink text-xs px-1.5 py-0">
                已入库
              </Badge>
            )}
            {!item.inLibrary && item.inQueue && (
              <Badge variant="outline" className="min-w-0 shrink text-xs px-1.5 py-0">
                排队中
              </Badge>
            )}
          </div>
          <a
            href={item.url}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            aria-label={`在 YouTube 打开 ${displayTitle}`}
            title="在 YouTube 查看原视频"
            className="p-0.5 rounded hover:bg-muted hover:text-foreground shrink-0"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>
      </div>
    </div>
  );
}
