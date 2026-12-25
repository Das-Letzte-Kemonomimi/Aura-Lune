/**
 * Ferrofluid: a pool of black liquid metal pulled into spikes by the music, like the magnetic
 * speaker toys. Rows further back show the spectrum a moment ago, so peaks roll away like ripples.
 */
import { NEON, TAU, beat, clamp, columnsFor, mulberry32, resample, stepColumns, type Drawer } from './shared';

const ROWS = 4;

export const drawFerrofluid: Drawer = (s) => {
  const { ctx, width, height, dpr, dt, bands, count, isPlaying, time, gradients, rt } = s;
  const b = beat(s, 0.35);
  const back = rt.layer('ferro:back', width * dpr, height * dpr, (g) => {
    g.scale(dpr, dpr);
    const bg = g.createLinearGradient(0, 0, width, 0);
    bg.addColorStop(0, '#0c2a3d');
    bg.addColorStop(0.5, '#33155c');
    bg.addColorStop(1, '#5a1640');
    g.fillStyle = bg;
    g.fillRect(0, 0, width, height);
    const shade = g.createLinearGradient(0, 0, 0, height);
    shade.addColorStop(0, 'rgba(4, 3, 12, 0.82)');
    shade.addColorStop(0.7, 'rgba(4, 3, 12, 0)');
    shade.addColorStop(1, 'rgba(4, 3, 12, 0.6)');
    g.fillStyle = shade;
    g.fillRect(0, 0, width, height);
  });
  if (back) ctx.drawImage(back, 0, 0, width, height);

  const n = columnsFor(width, 32, 7, 56);
  const cols = stepColumns(rt, 'ferro', bands, count, n, dt);
  const src = rt.scratch('ferro:src', rt.history.bands);
  const lv = rt.scratch('ferro:lv', n + 2);
  const xs = rt.scratch('ferro:x', n), hs = rt.scratch('ferro:h', n);
  const jitter = rt.cached('ferro:jitter', () => { const rng = mulberry32(77); return Float32Array.from({ length: 256 }, () => rng()); });
  const rim = (alpha: number) => gradients.get(`ferro:rim:${width}:${alpha}`, () => {
    const g = ctx.createLinearGradient(0, 0, width, 0);
    [NEON.cyan, '#8b5cf6', NEON.pink, NEON.amber].forEach((c, i) => g.addColorStop(i / 3, c));
    return g;
  });

  for (let row = ROWS - 1; row >= 0; row--) {
    const near = 1 - row / ROWS;
    const base = height * (0.56 + 0.4 * near ** 1.25);
    const inset = width * 0.035 * row;
    const pitch = (width - inset * 2) / n;
    const got = row === 0 ? 0 : rt.history.row(row * 2 - 1, src);
    if (row > 0 && got > 0) resample(src, got, n, lv); else for (let i = 0; i < n; i++) lv[i] = row === 0 ? cols.levels[i] : 0;
    const amp = height * (0.4 + 0.2 * near) * (1 + 0.12 * b.pulse);
    const shift = row % 2 ? pitch / 2 : 0;
    const skin = base - height * 0.02;
    // The buffers may be longer than `n` after a wider frame: every loop stops at `n`.
    for (let i = 0; i < n; i++) {
      const j = jitter[(i * 7 + row * 31) & 255];
      xs[i] = inset + (i + 0.5) * pitch + shift + (j - 0.5) * pitch * 0.35 + Math.sin(time * 1.4 + j * 6) * pitch * 0.08;
      hs[i] = Math.max(height * 0.012, lv[i] ** 1.15 * amp * (0.7 + 0.45 * j));
    }
    ctx.beginPath();
    ctx.moveTo(inset - pitch, height + 4);
    ctx.lineTo(inset - pitch * 0.4, skin);
    for (let i = 0; i < n; i++) {
      const x = xs[i], h = hs[i], half = pitch * 0.5;
      // Concave flanks and a rounded point: the shape surface tension gives a magnet spike
      const r = Math.min(half * 0.16, h * 0.2);
      ctx.bezierCurveTo(x - half * 0.7, skin, x - half * 0.42, skin - h * 0.3, x - r, skin - h + r);
      ctx.quadraticCurveTo(x, skin - h - r * 0.7, x + r, skin - h + r);
      ctx.bezierCurveTo(x + half * 0.42, skin - h * 0.3, x + half * 0.7, skin, x + half, skin);
    }
    ctx.lineTo(width - inset + pitch, height + 4);
    ctx.closePath();
    ctx.fillStyle = gradients.get(`ferro:body:${row}:${height}`, () => {
      const g = ctx.createLinearGradient(0, base - height * 0.55, 0, base + height * 0.1);
      g.addColorStop(0, '#453a78');
      g.addColorStop(0.5, '#150f2c');
      g.addColorStop(1, '#020106');
      return g;
    });
    ctx.fill();
    // The side facing the light: coloured, fading into the black pool
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = xs[i], h = hs[i], half = pitch * 0.5;
      ctx.moveTo(x - half, skin);
      ctx.bezierCurveTo(x - half * 0.7, skin, x - half * 0.42, skin - h * 0.3, x - Math.min(half * 0.16, h * 0.2), skin - h * 0.96);
      ctx.quadraticCurveTo(x + half * 0.02, skin - h, x + half * 0.05, skin - h * 0.94);
      ctx.quadraticCurveTo(x - half * 0.16, skin - h * 0.4, x - half * 0.2, skin);
    }
    ctx.globalAlpha = 0.12 + 0.55 * near ** 1.5;
    ctx.fillStyle = rim(1);
    ctx.fill();
    ctx.globalAlpha = 0.1 + 0.45 * near ** 2;
    ctx.strokeStyle = rim(1);
    ctx.lineWidth = Math.max(0.8, height * 0.011 * near);
    ctx.stroke();
    // Specular light down the left flank of each spike
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
    ctx.lineWidth = Math.max(0.7, height * 0.009 * near);
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = xs[i], h = hs[i];
      if (h < height * 0.07) continue;
      ctx.moveTo(x - pitch * 0.03, skin - h * 0.86);
      ctx.quadraticCurveTo(x - pitch * 0.07, skin - h * 0.6, x - pitch * 0.13, skin - h * 0.36);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Beats tear off droplets that fall back in
  const p = rt.particles;
  if (b.hit > 0) for (let k = 0; k < 5 + b.hit * 7; k++) {
    const i = Math.floor(rt.rng() * n);
    p.spawn((i + 0.5) * (width / n), height * 0.9 - cols.levels[i] * height * 0.5, (rt.rng() - 0.5) * height * 0.7, -height * (0.6 + rt.rng() * 0.9), 1.4, 0);
  }
  const alive = p.step(isPlaying ? dt : 0, height * 2.6, 0.4, height * 0.93);
  ctx.beginPath();
  for (let i = 0; i < p.capacity; i++) if (p.life[i] > 0) { const r = height * (0.014 + 0.013 * jitter[i & 255]); ctx.moveTo(p.x[i] + r, p.y[i]); ctx.arc(p.x[i], p.y[i], r, 0, TAU); }
  ctx.fillStyle = '#221a45';
  ctx.fill();
  ctx.strokeStyle = rim(1);
  ctx.lineWidth = clamp(height * 0.005, 0.5, 1.2);
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  for (let i = 0; i < p.capacity; i++) if (p.life[i] > 0) ctx.rect(p.x[i] - height * 0.008, p.y[i] - height * 0.01, height * 0.007, height * 0.007);
  ctx.fill();
  return (isPlaying && alive > 0) || cols.moving || b.pulse > 0;
};
