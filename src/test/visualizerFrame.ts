import { BAND_COUNT } from '../utils/spectrumBands';

interface FrameValues {
  /** Every band of both channels, `0..1`. */
  bands?: number;
  peak?: [number, number];
  rms?: [number, number];
}

/** A visualizer frame as the backend sends it (`VisualFrame::to_bytes`). */
export function visualizerFrameBytes({ bands = 0, peak = [0, 0], rms = [0, 0] }: FrameValues = {}): ArrayBuffer {
  const bytes = new Uint8Array(8 + 2 * BAND_COUNT).fill(Math.round(bands * 255), 8);
  const levels = new DataView(bytes.buffer);
  [...peak, ...rms].forEach((amplitude, i) => levels.setUint16(i * 2, Math.round((amplitude / 2) * 65535), true));
  return bytes.buffer;
}
