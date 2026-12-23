import type { BeatPoint, SpectralBandTriple } from '../../types/analysis';

/** The waveform at full resolution (about 43 frames a second), as the zoomed DJ wave draws it. */
export interface WaveformDetail {
  /** Frames per second. */
  frameRate: number;
  frameCount: number;
  /** Level, low, mid and high of every frame, one after the other, `0..255` each. */
  frames: Uint8Array;
}

/** What the zoomed DJ wave shows of the playing track. */
export interface WaveformZoomData {
  /** Null while it loads, and for good when the track has none. */
  detail: WaveformDetail | null;
  isLoading: boolean;
  /** The analysed beats, in order. Empty when the track's chords were never analysed. */
  beats: readonly BeatPoint[];
}

export const NO_ZOOM_DATA: WaveformZoomData = { detail: null, isLoading: false, beats: [] };

const HEADER_BYTES = 8;
export const BYTES_PER_FRAME = 4;

/**
 * The seek bar's overview (peaks `0..100`, bands `0..1`) in the form of a detail: enough for the whole track
 * on one screen, without decoding the file.
 */
export function overviewAsDetail(
  peaks: readonly number[],
  bands: readonly SpectralBandTriple[],
  durationMs: number,
): WaveformDetail | null {
  if (peaks.length === 0 || !(durationMs > 0)) return null;
  const frames = new Uint8Array(peaks.length * BYTES_PER_FRAME);
  peaks.forEach((peak, i) => {
    const values = [peak / 100, ...(bands[i] ?? [0, 0, 0])];
    frames.set(values.map((v) => Math.round(v * 255)), i * BYTES_PER_FRAME);
  });
  return { frameRate: (peaks.length * 1000) / durationMs, frameCount: peaks.length, frames };
}

/** Reads the answer of `get_track_waveform_detail` (layout: `encode_detail` in Rust); null if it makes no sense. */
export function parseWaveformDetail(buffer: ArrayBuffer): WaveformDetail | null {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < HEADER_BYTES) return null;
  const header = new DataView(buffer);
  const frameRate = header.getFloat32(0, true);
  const frameCount = header.getUint32(4, true);
  if (!(frameRate > 0) || frameCount === 0) return null;
  if (buffer.byteLength !== HEADER_BYTES + frameCount * BYTES_PER_FRAME) return null;
  return { frameRate, frameCount, frames: new Uint8Array(buffer, HEADER_BYTES) };
}
