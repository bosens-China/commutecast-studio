import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from '@tanstack/react-router';
import type { SettingsTab, WorkflowStep } from '../types';
import type { AudioPlayerController } from './useAudioPlayer';

type ReturnRoute =
  | { to: '/studio'; search?: { fineTune?: boolean; step?: WorkflowStep } }
  | { to: '/projects/$projectId'; params: { projectId: string } }
  | { to: '/radar' }
  | { to: '/library' }
  | { to: '/voices' }
  | { to: '/settings'; search?: { tab?: SettingsTab } };

export function useRouteSyncedPlayer(
  rawPlayer: AudioPlayerController,
  pathname: string,
  rawSearch: Record<string, unknown>,
  settingsTab: SettingsTab
): AudioPlayerController {
  const navigate = useNavigate();
  const returnRouteRef = useRef<ReturnRoute | null>(null);
  const prevPathnameRef = useRef(pathname);

  const {
    playingEpisode,
    immersiveOpen,
    playEpisode: rawPlayEpisode,
    switchEpisodeKeepingTime: rawSwitchEpisodeKeepingTime,
    openImmersive: rawOpenImmersive,
    closeImmersive: rawCloseImmersive,
    closePlayer: rawClosePlayer,
  } = rawPlayer;
  const prevPlayingIdRef = useRef<string | null>(playingEpisode?.id ?? null);

  useEffect(() => {
    const prev = prevPathnameRef.current;
    prevPathnameRef.current = pathname;
    if (prev.startsWith('/listen/') && !pathname.startsWith('/listen/') && immersiveOpen) {
      rawCloseImmersive();
    }
  }, [pathname, immersiveOpen, rawCloseImmersive]);

  useEffect(() => {
    const nextId = playingEpisode?.id ?? null;
    const prevId = prevPlayingIdRef.current;
    prevPlayingIdRef.current = nextId;
    if (!immersiveOpen || !nextId || nextId === prevId || !pathname.startsWith('/listen/')) {
      return;
    }
    const expected = `/listen/${encodeURIComponent(nextId)}`;
    if (pathname !== expected) {
      void navigate({
        to: '/listen/$episodeId',
        params: { episodeId: nextId },
        replace: true,
      });
    }
  }, [immersiveOpen, playingEpisode?.id, pathname, navigate]);

  const captureReturnRoute = useCallback(() => {
    if (pathname.startsWith('/listen/')) return;
    if (pathname.startsWith('/projects/')) {
      const projectId = decodeURIComponent(pathname.slice('/projects/'.length).split('/')[0] || '');
      returnRouteRef.current = projectId
        ? { to: '/projects/$projectId', params: { projectId } }
        : { to: '/studio' };
    } else if (pathname.startsWith('/studio')) {
      const search: { fineTune?: boolean; step?: WorkflowStep } = {};
      if (rawSearch?.fineTune) search.fineTune = true;
      const step = Number(rawSearch?.step);
      if (step === 1 || step === 2 || step === 3) search.step = step;
      returnRouteRef.current = { to: '/studio', search };
    } else if (pathname.startsWith('/radar')) {
      returnRouteRef.current = { to: '/radar' };
    } else if (pathname.startsWith('/voices')) {
      returnRouteRef.current = { to: '/voices' };
    } else if (pathname.startsWith('/settings')) {
      returnRouteRef.current = {
        to: '/settings',
        search: settingsTab === 'general' ? {} : { tab: settingsTab },
      };
    } else {
      returnRouteRef.current = { to: '/library' };
    }
  }, [pathname, rawSearch, settingsTab]);

  const leaveListenRoute = useCallback(() => {
    if (!pathname.startsWith('/listen/')) return;
    const target = returnRouteRef.current ?? { to: '/library' as const };
    returnRouteRef.current = null;
    void navigate({ ...target, replace: true });
  }, [pathname, navigate]);

  return useMemo<AudioPlayerController>(
    () => ({
      ...rawPlayer,
      playEpisode: (ep, options) => {
        rawPlayEpisode(ep, options);
        if (options?.openImmersive) {
          captureReturnRoute();
          const listenPath = `/listen/${encodeURIComponent(ep.id)}`;
          if (pathname !== listenPath) {
            void navigate({
              to: '/listen/$episodeId',
              params: { episodeId: ep.id },
              replace: pathname.startsWith('/listen/'),
            });
          }
        }
      },
      openImmersive: () => {
        if (!playingEpisode) return;
        captureReturnRoute();
        rawOpenImmersive();
        const listenPath = `/listen/${encodeURIComponent(playingEpisode.id)}`;
        if (pathname !== listenPath) {
          void navigate({
            to: '/listen/$episodeId',
            params: { episodeId: playingEpisode.id },
            replace: pathname.startsWith('/listen/'),
          });
        }
      },
      switchEpisodeKeepingTime: (ep) => {
        rawSwitchEpisodeKeepingTime(ep);
        if (pathname.startsWith('/listen/')) {
          void navigate({
            to: '/listen/$episodeId',
            params: { episodeId: ep.id },
            replace: true,
          });
        }
      },
      closeImmersive: () => {
        rawCloseImmersive();
        leaveListenRoute();
      },
      closePlayer: () => {
        rawClosePlayer();
        leaveListenRoute();
      },
    }),
    [
      rawPlayer,
      rawPlayEpisode,
      rawOpenImmersive,
      rawSwitchEpisodeKeepingTime,
      rawCloseImmersive,
      rawClosePlayer,
      playingEpisode,
      pathname,
      navigate,
      captureReturnRoute,
      leaveListenRoute,
    ]
  );
}
