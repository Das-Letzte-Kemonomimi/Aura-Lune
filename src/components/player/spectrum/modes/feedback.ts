/**
 * Warp Tunnel: a feedback visualizer in the spirit of the late-90s/2000s plug-in era. Every frame
 * redraws the previous one slightly zoomed and turned, faded, into a half-resolution ping-pong
 * buffer, then paints a mirrored spectrum lens on top in a colour that keeps cycling, so the
 * trails smear into rainbow tunnels. The bass drives the zoom and beats kick it.
 */
import { OnsetDetector } from '../../../../utils/onsetDetector';
import { createLayer } from '../../canvasArt';
import { NEON, buildColorLut } from '../palette';
import type { CreateDrawer, SpectrumFrame } from '../visualizer';
import { Columns, columnsFor } from './columns';
import { bassOf, mean } from './shared';

/** The feedback buffers run at this fraction of device resolution. */
const BUFFER_SCALE = 0.5;
/** Zoom per frame at silence, extra with the bass, extra on a beat. */
const ZOOM_BASE = 1.02;
const ZOOM_BASS = 0.05;
const ZOOM_BEAT = 0.05;
/** The vertical axis zooms a little more, so the strip feels like a tunnel, not a flat smear. */
const ZOOM_Y_BIAS = 1.05;
/** How much of the previous frame survives (trail length); louder music keeps longer trails. */
const KEEP_BASE = 0.84;
const KEEP_ENERGY = 0.08;
const WOBBLE_RAD = 0.012;
const BEAT_DECAY_SEC = 0.3;
const HUE_SPEED_BASE = 90;
const HUE_SPEED_ENERGY = 220;
const HUE_STEPS = 256;

export const createFeedbackWarp: CreateDrawer = ({ ctx, width, height, dpr }) => {
  const w = Math.max(1, Math.round(width * dpr * BUFFER_SCALE));
  const h = Math.max(1, Math.round(height * dpr * BUFFER_SCALE));
  const clear = (g: CanvasRenderingContext2D) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    return g;
  };
  let shown = clear(createLayer(w, h));
  let spare = clear(createLayer(w, h));
  const hues = buildColorLut([NEON.cyan, NEON.purple, NEON.pink, NEON.amber, NEON.cyan], HUE_STEPS);
  const half = columnsFor(width / 2, 6, 12, 96);
  const cols = new Columns(half);
  const onset = new OnsetDetector();
  let beat = 0;
  let hue = 0;

  /** Starts a path with the mirrored lens (bass in the middle, highs at the edges) for `lensW` × `lensH`. */
  const traceLens = (g: CanvasRenderingContext2D, lensW: number, lensH: number) => {
    const stepX = lensW / (half * 2);
    g.beginPath();
    for (let direction = -1; direction <= 1; direction += 2) {
      for (let p = 0; p <= half * 2; p++) {
        const level = cols.levels[Math.min(half - 1, Math.abs(p - half))];
        const y = lensH / 2 + direction * (1 + level * lensH * 0.45);
        if (p === 0) g.moveTo(0, y);
        else g.lineTo(p * stepX, y);
      }
    }
  };

  const feedBack = ({ bands, time, dt }: SpectrumFrame) => {
    const energy = mean(bands);
    if (onset.update(bands, bands.length, dt) > 0) beat = 1;
    hue = (hue + dt * (HUE_SPEED_BASE + HUE_SPEED_ENERGY * energy)) % HUE_STEPS;

    const zoom = ZOOM_BASE + ZOOM_BASS * bassOf(bands) + ZOOM_BEAT * beat;
    clear(spare);
    spare.save();
    spare.globalAlpha = Math.min(0.97, KEEP_BASE + KEEP_ENERGY * energy);
    spare.translate(w / 2, h / 2);
    spare.rotate(WOBBLE_RAD * Math.sin(time * 0.7) + WOBBLE_RAD * beat * Math.sin(time * 5.3));
    spare.scale(zoom, zoom * ZOOM_Y_BIAS);
    spare.translate(-w / 2, -h / 2);
    spare.drawImage(shown.canvas, 0, 0);
    spare.restore();

    spare.strokeStyle = hues[Math.floor(hue)];
    spare.lineWidth = Math.max(1, (1.5 + 2 * beat) * dpr * BUFFER_SCALE);
    traceLens(spare, w, h);
    spare.stroke();
    [shown, spare] = [spare, shown];
  };

  return (frame) => {
    cols.follow(frame.bands, frame.dt);
    if (frame.isPlaying) feedBack(frame);
    beat = Math.max(0, beat - frame.dt / BEAT_DECAY_SEC);
    ctx.drawImage(shown.canvas, 0, 0, width, height);

    // A crisp core line at full resolution on top of the soft trails
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
    ctx.lineWidth = 1;
    traceLens(ctx, width, height);
    ctx.stroke();
    return beat > 0 || cols.moving;
  };
};
