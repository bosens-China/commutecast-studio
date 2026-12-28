export interface SegmentPacing {
  speed: number;
  pauseAfterMs: number;
}

const CALM_STYLE_REGEX = /放缓|温和|舒缓|沉稳|温柔|低沉|抒情/;
const BRISK_STYLE_REGEX = /明快|兴奋|紧凑|活力|算一笔账|节奏感|干练|幽默|调侃/;
const TRANSITION_STYLE_REGEX =
  /抛出悬念|转折过渡|小节收束|引出核心矛盾|承上启下|转场|温和收尾|理性拉回现实/;

/**
 * Resolves off-screen friendly TTS speech speed and trailing ffmpeg silence pause.
 * Tuned slower and breathier for driving, chores, and workouts so listeners can digest effortlessly.
 */
export function resolveSegmentPacing(
  style: string | undefined,
  isSpeakerChange: boolean
): SegmentPacing {
  const tag = (style || '').trim();

  let speed = 0.92;
  if (tag && CALM_STYLE_REGEX.test(tag)) {
    speed = 0.86;
  } else if (tag && BRISK_STYLE_REGEX.test(tag)) {
    speed = 0.98;
  }

  let pauseAfterMs = isSpeakerChange ? 420 : 280;
  if (tag && TRANSITION_STYLE_REGEX.test(tag)) {
    pauseAfterMs = 580;
  }

  return { speed, pauseAfterMs };
}
