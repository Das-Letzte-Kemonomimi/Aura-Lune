import type { PlaybackStatus } from '../types/playback';
import { shallowEqual } from '../utils/shallowEqual';

/** Read from `livePlayback`: a change of these never forces a commit. */
const LIVE_FIELDS: Partial<PlaybackStatus> = { position_ms: 0, volume: 0 };

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null;

/** Every frame brings new objects: their contents count. They hold nothing but primitive values. */
const sameValue = (a: unknown, b: unknown): boolean =>
  isObject(a) && isObject(b) ? shallowEqual(a, b) : Object.is(a, b);

/**
 * Whether a new status frame should update the React state.
 *
 * `true` only when something other than the "live" fields (`position_ms`, `volume`)
 * changed (state, track, DSP, EQ…). While playing uninterrupted, `App` stays idle.
 */
export function shouldCommitStatus(prev: PlaybackStatus, next: PlaybackStatus): boolean {
  const held = { ...prev, ...LIVE_FIELDS };
  return Object.entries({ ...held, ...next, ...LIVE_FIELDS }).some(
    ([field, value]) => !sameValue(Reflect.get(held, field), value),
  );
}
