import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildMediaPositionState, setAudioSessionType } from '../hooks/useMediaSessionSync';

describe('useMediaSessionSync helpers', () => {
  it('clamps position into [0, duration] and normalizes invalid playbackRate', () => {
    assert.deepEqual(
      buildMediaPositionState({
        duration: 180,
        position: 195.4,
        playbackRate: 1.5,
      }),
      { duration: 180, position: 180, playbackRate: 1.5 }
    );

    assert.deepEqual(
      buildMediaPositionState({
        duration: 120,
        position: -5,
        playbackRate: 0,
      }),
      { duration: 120, position: 0, playbackRate: 1 }
    );
  });

  it('falls back to episode durationSec when audio duration is not finite yet and returns null when unknown', () => {
    assert.deepEqual(
      buildMediaPositionState({
        duration: Number.NaN,
        fallbackDuration: 240,
        position: 30,
        playbackRate: 1.25,
      }),
      { duration: 240, position: 30, playbackRate: 1.25 }
    );

    assert.equal(
      buildMediaPositionState({
        duration: Number.POSITIVE_INFINITY,
        fallbackDuration: 0,
        position: 10,
        playbackRate: 1,
      }),
      null
    );
  });

  it('updates navigator.audioSession.type safely and ignores missing or read-only sessions', () => {
    const nav = { audioSession: { type: 'auto' } };
    assert.equal(setAudioSessionType(nav, 'playback'), true);
    assert.equal(nav.audioSession.type, 'playback');
    assert.equal(setAudioSessionType(nav, 'auto'), true);
    assert.equal(nav.audioSession.type, 'auto');

    assert.equal(setAudioSessionType({}, 'playback'), false);
    assert.equal(setAudioSessionType(undefined, 'playback'), false);

    const readOnlyNav = {
      audioSession: Object.defineProperty({}, 'type', {
        get: () => 'ambient',
        set: () => {
          throw new TypeError('read-only');
        },
      }) as { type?: string },
    };
    assert.equal(setAudioSessionType(readOnlyNav, 'playback'), false);
  });
});
