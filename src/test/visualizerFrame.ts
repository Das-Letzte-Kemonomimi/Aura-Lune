import { SCOPE_POINTS } from '../state/visualizerFeed';
import { BAND_COUNT } from '../utils/spectrumBands';

interface FrameValues {
  /** Every band of both channels, `0..1`. */
  bands?: number;
  peak?: [number, number];
  rms?: [number, number];
  /** Momentary and short-term LUFS. */
  loudness?: [number, number];
  /** Every scope point, left and right. */
  scope?: [number, number];
}

/** A visualizer frame as the backend sends it (`VisualFrame::to_bytes`). */
export function visualizerFrameBytes({
  bands = 0,
  peak = [0, 0],
  rms = [0, 0],
  loudness = [-Infinity, -Infinity],
  scope = [0, 0],
}: FrameValues = {}): ArrayBuffer {
  const scopeOffset = 18 + 2 * BAND_COUNT;
  const bytes = new Uint8Array(scopeOffset + 2 * SCOPE_POINTS).fill(Math.round(bands * 255), 18, scopeOffset);
  const levels = new DataView(bytes.buffer);
  const range = Math.max(...scope.map(Math.abs));
  [...peak, ...rms, range].forEach((amplitude, i) => levels.setUint16(i * 2, Math.round((amplitude / 2) * 65535), true));
  loudness.forEach((lufs, i) => levels.setFloat32(10 + i * 4, lufs, true));
  scope.forEach((amplitude, i) => {
    new Int8Array(bytes.buffer, scopeOffset + i * SCOPE_POINTS, SCOPE_POINTS).fill(range > 0 ? Math.round((amplitude / range) * 127) : 0);
  });
  return bytes.buffer;
}
