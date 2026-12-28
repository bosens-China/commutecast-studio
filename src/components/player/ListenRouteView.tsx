import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import type { AudioPlayerController } from '../../hooks/useAudioPlayer';
import type { PodcastEpisode } from '../../types';

interface ListenRouteViewProps {
  episodeId: string;
  episodes: PodcastEpisode[];
  episodesLoaded: boolean;
  player: AudioPlayerController;
  onBackToLibrary: () => void;
}

export function ListenRouteView({
  episodeId,
  episodes,
  episodesLoaded,
  player,
  onBackToLibrary,
}: ListenRouteViewProps) {
  const episode = episodes.find((e) => e.id === episodeId) ?? null;
  const triggeredIdRef = useRef<string | null>(null);
  const { playingEpisode, immersiveOpen, openImmersive, playEpisode } = player;

  useEffect(() => {
    if (!episode) return;
    if (triggeredIdRef.current === episode.id) return;
    triggeredIdRef.current = episode.id;
    if (playingEpisode?.id === episode.id) {
      if (!immersiveOpen) openImmersive();
      return;
    }
    playEpisode(episode, { openImmersive: true });
  }, [episode, playingEpisode?.id, immersiveOpen, openImmersive, playEpisode]);

  if (!episodesLoaded && !episode) {
    return (
      <div className="py-20 text-center space-y-2">
        <p className="text-sm font-medium text-foreground">正在加载播客单集…</p>
        <p className="text-xs text-muted-foreground">即将进入沉浸播放页</p>
      </div>
    );
  }

  if (!episode) {
    return (
      <div className="py-20 text-center space-y-3">
        <h1 className="text-lg font-semibold text-foreground">找不到这期播客</h1>
        <p className="text-sm text-muted-foreground">该单集可能已被删除，或分享链接已失效。</p>
        <Button type="button" onClick={onBackToLibrary}>
          返回播客库
        </Button>
      </div>
    );
  }

  return <h1 className="sr-only">{episode.title}</h1>;
}
