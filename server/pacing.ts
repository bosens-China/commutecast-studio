import { resolveSpeechPacingProfile } from './longVideo/durationBudget.ts';

export interface SegmentPacing {
  speed: number;
  pauseAfterMs: number;
  isTransition: boolean;
}

const CALM_STYLE_REGEX = /放缓|温和|舒缓|沉稳|温柔|低沉|抒情/;
const BRISK_STYLE_REGEX = /明快|兴奋|紧凑|活力|算一笔账|节奏感|干练|幽默|调侃/;
const TRANSITION_STYLE_REGEX =
  /抛出悬念|转折过渡|小节收束|引出核心矛盾|承上启下|转场|温和收尾|理性拉回现实/;

/**
 * Resolves off-screen friendly TTS speech speed and trailing ffmpeg silence pause
 * directly from the built-in golden pacing profile (310 chars/min).
 */
export function resolveSegmentPacing(
  style: string | undefined,
  isSpeakerChange: boolean
): SegmentPacing {
  const profile = resolveSpeechPacingProfile();
  const tag = (style || '').trim();

  let speed = profile.localTempoFactor;
  if (tag && CALM_STYLE_REGEX.test(tag)) {
    speed = Math.max(0.82, Number((profile.localTempoFactor - 0.04).toFixed(2)));
  } else if (tag && BRISK_STYLE_REGEX.test(tag)) {
    speed = Math.min(1.14, Number((profile.localTempoFactor + 0.04).toFixed(2)));
  }

  const isTransition = Boolean(tag && TRANSITION_STYLE_REGEX.test(tag));
  const pauseAfterMs = isTransition
    ? profile.pausesMs.transition
    : isSpeakerChange
      ? profile.pausesMs.turnChange
      : profile.pausesMs.sameSpeaker;

  return { speed, pauseAfterMs, isTransition };
}
