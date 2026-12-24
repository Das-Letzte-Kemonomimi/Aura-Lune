// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { arePlayerDeckPropsEqual } from './playerDeckMemo';
import { DEFAULT_PLAYBACK_STATUS } from '../../../types/player';
import type { PlayerDeckProps } from './PlayerDeck';

const base = (overrides: Record<string, unknown> = {}) =>
  ({
    status: { ...DEFAULT_PLAYBACK_STATUS, state: 'Playing', position_ms: 12_300 },
    currentPlayingTrack: { id: 1 },
    loc: {},
    language: 'en',
    handlePlayPause: () => {},
    ...overrides,
  }) as unknown as PlayerDeckProps;

describe('arePlayerDeckPropsEqual', () => {
  it('ignores ~20 Hz position churn within the same second', () => {
    const a = base();
    const b = base({ status: { ...a.status, position_ms: 12_900 }, currentPlayingTrack: a.currentPlayingTrack, loc: a.loc, handlePlayPause: a.handlePlayPause });
    expect(arePlayerDeckPropsEqual(a, b)).toBe(true);
  });

  it('re-renders when the whole second changes (tape counter / reel radii)', () => {
    const a = base();
    const b = base({ status: { ...a.status, position_ms: 13_050 }, currentPlayingTrack: a.currentPlayingTrack, loc: a.loc, handlePlayPause: a.handlePlayPause });
    expect(arePlayerDeckPropsEqual(a, b)).toBe(false);
  });

  it('re-renders on playback state, DSP and volume changes', () => {
    const a = base();
    const same = { currentPlayingTrack: a.currentPlayingTrack, loc: a.loc, handlePlayPause: a.handlePlayPause };
    expect(arePlayerDeckPropsEqual(a, base({ ...same, status: { ...a.status, state: 'Paused' } }))).toBe(false);
    expect(arePlayerDeckPropsEqual(a, base({ ...same, status: { ...a.status, tempo_ratio: 1.2 } }))).toBe(false);
    expect(arePlayerDeckPropsEqual(a, base({ ...same, status: { ...a.status, volume: 0.3 } }))).toBe(false);
    expect(arePlayerDeckPropsEqual(a, base({ ...same, status: { ...a.status, duration_ms: 95_000 } }))).toBe(false);
  });

  it('re-renders when any other prop changes identity', () => {
    const a = base();
    expect(arePlayerDeckPropsEqual(a, base({ status: a.status, currentPlayingTrack: a.currentPlayingTrack, loc: a.loc }))).toBe(false); // new handler
    expect(arePlayerDeckPropsEqual(a, base({ status: a.status, currentPlayingTrack: { id: 1 }, loc: a.loc, handlePlayPause: a.handlePlayPause }))).toBe(false);
  });
});
