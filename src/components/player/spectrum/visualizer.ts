/** What every visualizer mode draws on and what it is told for each frame. */
import { currentVisualizerFrame, type ScopeTrace } from '../../../state/visualizerFeed';
import { BAND_COUNT, foldBands, updateBands, type BandState } from '../../../utils/spectrumBands';

/** The frame a mode draws in. A mode is built anew when any of this changes, so it can prepare its scenery once. */
export interface VisualizerStage {
  ctx: CanvasRenderingContext2D;
  /** Size in CSS pixels. */
  width: number;
  height: number;
  /** Device pixels per CSS pixel, for offscreen layers at full resolution. */
  dpr: number;
  /** Room (CSS px) around the frame above it and on each side, for modes that paint outside it. */
  spillTop: number;
  spillX: number;
}

export interface SpectrumFrame {
  /** Seconds since the previous frame. */
  dt: number;
  /** `BAND_COUNT` smoothed mono bands 0..1 (mean power of L and R). */
  bands: readonly number[];
  /** Smoothed bands of each channel. */
  left: readonly number[];
  right: readonly number[];
  /** Sample peak of the left and the right channel; 1 = 0 dBFS. */
  peakLevels: ArrayLike<number>;
  /** Momentary (400 ms) and short-term (3 s) loudness in LUFS; `-Infinity` in silence. */
  loudness: ArrayLike<number>;
  /** The waveform being heard. */
  scope: ScopeTrace;
  isPlaying: boolean;
  /** Seconds of playing time (frozen while paused). */
  time: number;
}

/**
 * Draws one frame in CSS pixels. It balances `save`/`restore` and leaves `globalCompositeOperation`
 * and `globalAlpha` as it found them. Returns whether it has to draw again while paused (e.g. sparks
 * still falling).
 */
export type Drawer = (frame: SpectrumFrame) => boolean;
export type CreateDrawer = (stage: VisualizerStage) => Drawer;

const freshBands = (): BandState => ({ smoothed: [], peaks: [] });

/** The heard spectrum, smoothed for drawing. Keeps its state between frames. */
export class SpectrumSignal {
  /** Whether a band still moves, also after playback stopped. */
  moving = false;
  private readonly mono = freshBands();
  private readonly left = freshBands();
  private readonly right = freshBands();
  private readonly folded: number[] = [];
  private time = 0;

  next(isPlaying: boolean, dt: number): SpectrumFrame {
    const live = currentVisualizerFrame();
    foldBands(live.left, live.right, this.folded);
    const isMonoMoving = updateBands(this.mono, this.folded, BAND_COUNT, isPlaying, dt);
    const isLeftMoving = updateBands(this.left, live.left, BAND_COUNT, isPlaying, dt);
    const isRightMoving = updateBands(this.right, live.right, BAND_COUNT, isPlaying, dt);
    this.moving = isMonoMoving || isLeftMoving || isRightMoving;
    if (isPlaying) this.time += dt;
    return {
      dt,
      bands: this.mono.smoothed,
      left: this.left.smoothed,
      right: this.right.smoothed,
      peakLevels: live.peak,
      loudness: live.loudness,
      scope: live.scope,
      isPlaying,
      time: this.time,
    };
  }
}
