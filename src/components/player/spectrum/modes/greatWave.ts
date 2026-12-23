/**
 * Great Wave: a woodblock-print sea. Four layers of leaning waves carry the bass at the back and the
 * highs in front, with foam on the crests, a red sun, Mount Fuji and a small boat riding it out.
 */
import { roundRectPath } from '../../../../utils/canvasDraw';
import { TAU, beat, clamp, mean, resample, stepColumns, type Drawer } from './shared';

const LAYERS = [
  { base: 0.62, amp: 0.3, len: 1.75, speed: 0.32, lean: 0.42, fill: ['#5b7fb0', '#2c4c86'], foam: 'rgba(253, 244, 227, 0.75)' },
  { base: 0.72, amp: 0.36, len: 1.3, speed: -0.42, lean: 0.55, fill: ['#2f5fa3', '#17356f'], foam: 'rgba(253, 244, 227, 0.85)' },
  { base: 0.86, amp: 0.36, len: 1.05, speed: 0.55, lean: 0.62, fill: ['#1f4a93', '#0e2559'], foam: 'rgba(255, 248, 234, 0.95)' },
  { base: 1, amp: 0.3, len: 0.8, speed: -0.7, lean: 0.5, fill: ['#173a7d', '#081638'], foam: '#fff8ea' },
] as const;
const POINTS = 160;

export const drawGreatWave: Drawer = (s) => {
  const { ctx, width, height, dpr, dt, bands, count, isPlaying, gradients, rt } = s;
  const b = beat(s, 0.45);
  const back = rt.layer('sea:back', width * dpr, height * dpr, (g) => {
    g.scale(dpr, dpr);
    const sky = g.createLinearGradient(0, 0, 0, height * 0.75);
    sky.addColorStop(0, '#1c1440');
    sky.addColorStop(0.5, '#a5416f');
    sky.addColorStop(1, '#f6b98f');
    g.fillStyle = sky;
    g.fillRect(0, 0, width, height);
    g.fillStyle = '#e5304c';
    g.beginPath();
    g.arc(width * 0.3, height * 0.42, height * 0.27, 0, TAU);
    g.fill();
    // Flat print clouds
    g.fillStyle = 'rgba(255, 236, 214, 0.28)';
    for (const [x, y, w] of [[0.12, 0.2, 0.9], [0.46, 0.13, 1.3], [0.88, 0.26, 1]] as const) {
      g.beginPath();
      roundRectPath(g, width * x - height * w * 0.5, height * y, height * w, height * 0.05, height * 0.03);
      g.fill();
      g.beginPath();
      roundRectPath(g, width * x - height * w * 0.28, height * (y + 0.06), height * w * 0.8, height * 0.04, height * 0.02);
      g.fill();
    }
    const fx = width * 0.68, fy = height * 0.7, fh = height * 0.46, fw = height * 0.95;
    g.fillStyle = '#3b3268';
    g.beginPath();
    g.moveTo(fx - fw, fy);
    g.quadraticCurveTo(fx - fw * 0.3, fy - fh * 0.35, fx - fw * 0.1, fy - fh);
    g.lineTo(fx + fw * 0.1, fy - fh);
    g.quadraticCurveTo(fx + fw * 0.3, fy - fh * 0.35, fx + fw, fy);
    g.fill();
    g.fillStyle = '#fff4e2';
    g.beginPath();
    g.moveTo(fx - fw * 0.1, fy - fh);
    g.lineTo(fx + fw * 0.1, fy - fh);
    g.lineTo(fx + fw * 0.24, fy - fh * 0.62);
    g.lineTo(fx + fw * 0.13, fy - fh * 0.7);
    g.lineTo(fx + fw * 0.05, fy - fh * 0.55);
    g.lineTo(fx - fw * 0.04, fy - fh * 0.7);
    g.lineTo(fx - fw * 0.13, fy - fh * 0.56);
    g.lineTo(fx - fw * 0.24, fy - fh * 0.62);
    g.fill();
  });
  if (back) ctx.drawImage(back, 0, 0, width, height);

  const cols = stepColumns(rt, 'sea', bands, count, 32, dt);
  const n = clamp(Math.round(width / 5), 48, POINTS * 2);
  const xs = rt.scratch('sea:x', n + 1), ys = rt.scratch('sea:y', n + 1), lift = rt.scratch('sea:lift', n + 1);
  const slice = rt.scratch('sea:slice', 8);
  const bass = mean(cols.levels, 0, 6);
  const phase = rt.cached('sea:phase', () => ({ t: 0 }));
  if (isPlaying) phase.t += dt * (0.8 + 1.6 * bass);
  let boat: { x: number; y: number; a: number } | null = null;

  LAYERS.forEach((l, k) => {
    // Each layer listens to its own quarter of the spectrum, spread over the full width
    for (let i = 0; i < 8; i++) slice[i] = cols.levels[k * 8 + i];
    resample(slice, 8, n + 1, lift);
    const wl = height * l.len * 1.5;
    for (let i = 0; i <= n; i++) {
      const u = i / n, x = u * (width + height) - height / 2;
      const ph = (x / wl) * TAU + phase.t * l.speed * 4 + k * 2;
      const crest = ((1 + Math.sin(ph)) / 2) ** 2.2;
      const swell = 0.5 + 0.5 * Math.sin((x / wl) * 0.37 * TAU - phase.t * l.speed + k);
      const h = height * l.amp * (0.16 + (0.45 + 0.55 * swell) * (0.18 + 1.05 * lift[i])) * (1 + 0.18 * b.pulse) * crest;
      // Leaning forward by height squared makes tall crests curl over
      xs[i] = x + Math.sign(-l.speed) * l.lean * h * (h / (height * 0.3));
      ys[i] = height * l.base - h;
    }
    if (k === 2) {
      const i = clamp(Math.round(n * (0.5 + 0.06 * Math.sin(phase.t * 0.4))), 2, n - 2);
      boat = { x: xs[i], y: ys[i], a: Math.atan2(ys[i + 2] - ys[i - 2], xs[i + 2] - xs[i - 2]) };
    }
    if (k === 3 && boat) {
      const v = boat as { x: number; y: number; a: number }, w = height * 0.16;
      ctx.save();
      ctx.translate(v.x, v.y);
      ctx.rotate(clamp(v.a, -0.5, 0.5));
      ctx.fillStyle = '#3a1d1a';
      ctx.beginPath();
      ctx.moveTo(-w, -w * 0.3);
      ctx.quadraticCurveTo(0, w * 0.35, w * 1.15, -w * 0.42);
      ctx.quadraticCurveTo(0, 0, -w, -w * 0.3);
      ctx.fill();
      ctx.fillStyle = '#fff1d8';
      ctx.beginPath();
      ctx.moveTo(-w * 0.05, -w * 1.3);
      ctx.quadraticCurveTo(w * 0.75, -w * 0.8, w * 0.55, -w * 0.18);
      ctx.lineTo(-w * 0.05, -w * 0.12);
      ctx.fill();
      ctx.fillStyle = '#e5304c';
      ctx.beginPath();
      ctx.arc(w * 0.26, -w * 0.6, w * 0.15, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.moveTo(xs[0], height + 2);
    for (let i = 0; i <= n; i++) ctx.lineTo(xs[i], ys[i]);
    ctx.lineTo(xs[n], height + 2);
    ctx.closePath();
    ctx.fillStyle = gradients.get(`sea:${k}:${height}`, () => {
      const top = height * (l.base - l.amp);
      const g = ctx.createLinearGradient(0, top, 0, height);
      g.addColorStop(0, l.fill[0]);
      g.addColorStop(1, l.fill[1]);
      return g;
    });
    ctx.fill();
    // Print lines that follow the surface
    ctx.strokeStyle = 'rgba(214, 230, 255, 0.2)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let d = 1; d <= 3; d++) for (let i = 0; i <= n; i++) {
      const y = ys[i] + d * height * 0.045 + (height * l.base - ys[i]) * 0.1 * d;
      if (i === 0) ctx.moveTo(xs[i], y); else ctx.lineTo(xs[i], y);
    }
    ctx.stroke();
    // Foam: thicker towards each crest, with claw-like drops on the tall ones
    ctx.fillStyle = l.foam;
    ctx.beginPath();
    for (let i = 1; i < n; i++) {
      const h = (height * l.base - ys[i]) / (height * l.amp);
      const r = height * 0.03 * clamp(h * 1.5 - 0.14, 0, 1);
      if (r < 0.35) continue;
      ctx.moveTo(xs[i] + r, ys[i]);
      ctx.arc(xs[i], ys[i], r * (0.75 + 0.35 * ((i * 7) % 3)), 0, TAU);
      if (h > 0.55 && i % 3 === 0) {
        const f = height * (0.03 + 0.05 * (h - 0.55)), side = Math.sign(-l.speed);
        const dx = xs[i] + side * f * (1 + (i % 2)), dy = ys[i] - f * (0.4 + (i % 4) * 0.35);
        ctx.moveTo(dx + r * 0.45, dy);
        ctx.arc(dx, dy, r * 0.45, 0, TAU);
      }
    }
    ctx.fill();
  });
  return cols.moving || b.pulse > 0;
};
