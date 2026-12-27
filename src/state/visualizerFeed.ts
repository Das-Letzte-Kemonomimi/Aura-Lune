/**
 * The newest visualizer frame (band levels, meter readings and waveform of what is being heard).
 *
 * Frames arrive 60×/s (15×/s in the background) on their own channel and overwrite one object.
 * Drawing loops read it on every frame they draw, so nothing here renders React. The backend
 * analyses only while a component holds a lease (`useVisualizerFeed`) and the window can be seen.
 */
import { useEffect } from 'react';
import { errorMessage } from '../api/ipc';
import { startVisualizer, stopVisualizer } from '../api/visualizer';
import { BAND_COUNT } from '../utils/spectrumBands';
import { currentWindowActivity, subscribeWindowActivity } from './windowActivity';

/** Points per channel of the oscilloscope trace (`SCOPE_POINTS` in `audio-engine`). */
export const SCOPE_POINTS = 400;

/** 25 ms of sound around the heard position, held still by a trigger in the middle. */
export interface ScopeTrace {
  /** Sample amplitudes; ±1 = 0 dBFS. */
  readonly left: Float32Array;
  readonly right: Float32Array;
}

export interface VisualizerFrame {
  /** Band levels per channel, `0..1` (see `LEVEL_RANGE_DB`). */
  readonly left: Float32Array;
  readonly right: Float32Array;
  /** Highest sample amplitude of the last two frames, left and right; 1 = 0 dBFS. */
  readonly peak: Float32Array;
  /** RMS amplitude, left and right; a full-scale sine is 0.707. */
  readonly rms: Float32Array;
  /** Loudness in LUFS over the last 400 ms and the last 3 s; `-Infinity` in silence. */
  readonly loudness: Float32Array;
  readonly scope: ScopeTrace;
}

/**
 * Before the bands, little-endian: five `u16` levels (peak, RMS, scope range; 65535 =
 * `LEVEL_FULL_RANGE`) and two `f32` loudness readings. The layout is `VisualFrame::to_bytes`.
 */
const LOUDNESS_OFFSET = 10;
const HEADER_BYTES = 18;
const LEVEL_FULL_RANGE = 2;
const SCOPE_OFFSET = HEADER_BYTES + 2 * BAND_COUNT;
const FRAME_BYTES = SCOPE_OFFSET + 2 * SCOPE_POINTS;

const frame: VisualizerFrame = {
  left: new Float32Array(BAND_COUNT),
  right: new Float32Array(BAND_COUNT),
  peak: new Float32Array(2),
  rms: new Float32Array(2),
  loudness: new Float32Array(2).fill(-Infinity),
  scope: { left: new Float32Array(SCOPE_POINTS), right: new Float32Array(SCOPE_POINTS) },
};
const previousPeak = new Float32Array(2);

/** The newest frame. Always the same object; it is silent while nothing plays. */
export const currentVisualizerFrame = (): VisualizerFrame => frame;

/** Stores one frame from the backend. A frame of another size (a mismatched build) is ignored. */
export function receiveVisualizerFrame(bytes: ArrayBuffer): void {
  if (bytes.byteLength !== FRAME_BYTES) return;
  const levels = new DataView(bytes);
  const level = (index: number) => (levels.getUint16(index * 2, true) / 65535) * LEVEL_FULL_RANGE;
  for (let channel = 0; channel < 2; channel++) {
    const peak = level(channel);
    // Slower loops skip frames: two frames together keep a short peak from going unseen
    frame.peak[channel] = Math.max(peak, previousPeak[channel]);
    previousPeak[channel] = peak;
    frame.rms[channel] = level(2 + channel);
    frame.loudness[channel] = levels.getFloat32(LOUDNESS_OFFSET + channel * 4, true);
  }
  const bands = new Uint8Array(bytes, HEADER_BYTES);
  for (let i = 0; i < BAND_COUNT; i++) {
    frame.left[i] = bands[i] / 255;
    frame.right[i] = bands[i + BAND_COUNT] / 255;
  }
  const points = new Int8Array(bytes, SCOPE_OFFSET);
  const pointAmplitude = level(4) / 127;
  for (let i = 0; i < SCOPE_POINTS; i++) {
    frame.scope.left[i] = points[i] * pointAmplitude;
    frame.scope.right[i] = points[i + SCOPE_POINTS] * pointAmplitude;
  }
}

function clearFrame(): void {
  const { left, right, peak, rms, loudness, scope } = frame;
  for (const values of [left, right, peak, rms, scope.left, scope.right, previousPeak]) values.fill(0);
  loudness.fill(-Infinity);
}

let consumers = 0;
let unsubscribe: (() => void) | null = null;
/** Identifies the running stream, so a late frame of a stopped one is dropped. */
let stream: object | null = null;

function reportFailure(e: unknown): void {
  console.warn('Failed to switch the visualizer stream:', errorMessage(e));
}

function sync(): void {
  const activity = currentWindowActivity();
  const isWanted = consumers > 0 && activity !== 'hidden' && activity !== 'frozen';
  if (isWanted === (stream !== null)) return;
  if (isWanted) {
    const started = {};
    stream = started;
    startVisualizer((bytes) => {
      if (stream === started) receiveVisualizerFrame(bytes);
    }).catch((e: unknown) => {
      if (stream === started) stream = null;
      reportFailure(e);
    });
  } else {
    stream = null;
    // A frozen picture keeps its levels, in case a resized canvas has to draw it again.
    if (activity !== 'frozen') clearFrame();
    stopVisualizer().catch(reportFailure);
  }
}

/** Ends a stream that the page left running in the backend when it was reloaded. */
export function stopStaleVisualizer(): void {
  if (stream === null) stopVisualizer().catch(reportFailure);
}

function acquire(): () => void {
  unsubscribe ??= subscribeWindowActivity(sync);
  consumers += 1;
  sync();
  return () => {
    consumers -= 1;
    if (consumers === 0) {
      unsubscribe?.();
      unsubscribe = null;
    }
    sync();
  };
}

/** Keeps the frames coming while the component is mounted. */
export function useVisualizerFeed(): void {
  useEffect(acquire, []);
}

/** Tests only: restores the initial state. */
export function resetVisualizerFeed(): void {
  unsubscribe?.();
  unsubscribe = null;
  consumers = 0;
  stream = null;
  clearFrame();
}
