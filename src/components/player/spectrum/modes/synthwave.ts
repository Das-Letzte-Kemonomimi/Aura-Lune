/** Synthwave: an outrun horizon whose sun, mountains and grid speed follow the music. */
import { OnsetDetector } from '../../../../utils/onsetDetector';
import { withColors } from '../../canvasArt';
import { NEON } from '../palette';
import type { CreateDrawer } from '../visualizer';
import { Columns, columnsFor } from './columns';
import { bassOf, createBackdrop, mean } from './shared';

const GRID_LINES_V = 14;
const GRID_LINES_H = 8;
/** Grid scroll speed (depth units per second) at silence and the extra at full energy. */
const GRID_BASE_SPEED = 0.35;
const GRID_ENERGY_SPEED = 1.4;
/** A beat brightens the grid for this long (s). */
const PULSE_DECAY_SEC = 0.2;
const SUN_STRIPES = 4;

export const createSynthwave: CreateDrawer = (stage) => {
  const { ctx, width, height } = stage;
  const horizon = height * 0.58;
  const cx = width / 2;
  const drawSky = createBackdrop(stage, (g) => {
    g.fillStyle = withColors(g.createLinearGradient(0, 0, 0, horizon), ['#0b0420', '#2a0b4a', NEON.pink]);
    g.fillRect(0, 0, width, horizon);
    g.fillStyle = '#07020f';
    g.fillRect(0, horizon, width, height - horizon);
  });

  const sunRadius = Math.max(4, Math.min(height * 0.5, width * 0.11));
  const sunRamp = withColors(ctx.createLinearGradient(0, horizon - sunRadius * 1.07, 0, horizon), [NEON.amber, NEON.pink]);
  /** An upper half-disc pumping with the bass, with widening gaps towards the horizon (even-odd holes). */
  const drawSun = (bass: number) => {
    const r = sunRadius * (1 + 0.07 * bass);
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, horizon, r, Math.PI, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    ctx.beginPath();
    ctx.rect(cx - r, horizon - r, r * 2, r);
    for (let k = 0; k < SUN_STRIPES; k++) {
      ctx.rect(cx - r, horizon - r * 0.5 + (k * r * 0.5) / SUN_STRIPES, r * 2, 1 + k * 0.9);
    }
    ctx.fillStyle = sunRamp;
    ctx.fill('evenodd');
    ctx.restore();
  };

  const half = columnsFor(width / 2, 6, 16, 96);
  const cols = new Columns(half);
  /** Mirrored columns, bass at the edges and highs in the middle, so the sun stays visible. */
  const drawMountains = () => {
    const stepX = width / (half * 2);
    ctx.beginPath();
    ctx.moveTo(0, horizon);
    for (let p = 0; p <= half * 2; p++) {
      const level = cols.levels[half - 1 - Math.min(half - 1, Math.abs(p - half))];
      ctx.lineTo(p * stepX, horizon - height * 0.03 - level * horizon * 0.55);
    }
    ctx.lineTo(width, horizon);
    ctx.closePath();
    ctx.fillStyle = '#0d0520';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 77, 148, 0.25)';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.strokeStyle = NEON.pink;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  };

  const gridRamp = withColors(ctx.createLinearGradient(0, horizon, 0, height), ['rgba(6, 182, 212, 0)', 'rgba(6, 182, 212, 0.75)']);
  /** Converging verticals and horizontals scrolling towards the viewer, faded into the horizon. */
  const drawGrid = (phase: number, alpha: number) => {
    ctx.strokeStyle = gridRamp;
    ctx.lineWidth = 1;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    for (let k = 0; k < GRID_LINES_V; k++) {
      const t = k / (GRID_LINES_V - 1) - 0.5;
      ctx.moveTo(cx + t * width * 0.3, horizon);
      ctx.lineTo(cx + t * width * 2.4, height);
    }
    ctx.stroke();
    ctx.beginPath();
    for (let k = 0; k < GRID_LINES_H; k++) {
      const z = (k / GRID_LINES_H + phase) % 1;
      const y = horizon + (height - horizon) * z * z;
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  };

  const onset = new OnsetDetector();
  let phase = 0;
  let pulse = 0;
  return ({ bands, isPlaying, dt }) => {
    if (isPlaying) {
      phase = (phase + dt * (GRID_BASE_SPEED + GRID_ENERGY_SPEED * mean(bands))) % 1;
      pulse = Math.max(pulse, onset.update(bands, bands.length, dt));
    }
    pulse = Math.max(0, pulse - dt / PULSE_DECAY_SEC);
    cols.follow(bands, dt);

    drawSky();
    drawSun(bassOf(bands));
    drawMountains();
    drawGrid(phase, 0.6 + 0.4 * pulse);
    return pulse > 0 || cols.moving;
  };
};
