/**
 * Fox Run: a pixel fox sprints across the tops of the spectrum bars and leaps on beats, leaving
 * fox fire behind. The dancing-sprite idea of early-2000s players, on a working analyzer.
 */
import { beat, buildColorLut, clamp, columnsFor, mean, mulberry32, stepColumns, type Drawer } from './shared';

const BODY = [
  '................K.K..',
  '................WWK..',
  '.TT............WWWWW.',
  'TTTTT.........WWWEWWN',
  'PPTTTT..WWWWWWWWWWWW.',
  '.PPTTWWWWWWWWWWWCC...',
  '...TWWWWWWWWWWWWC....',
  '....WWWWWWWWWWWW.....',
];
const LEGS = [
  ['...WW.WW.....WWWW....', '..WW...W.......WWW...', '.KK.....K........KK..'],
  ['....WWWW....WWWW.....', '......WW....WW.......', '.....KK......KK......'],
];
const INK: Record<string, string> = { W: '#fff4ea', T: '#ffd2b0', P: '#ff4d94', K: '#ff7a45', C: '#ffffff', E: '#1b0d24', N: '#1b0d24' };
const COLS = 21, ROWS = 11;

interface Runner { x: number; y: number; vy: number; air: boolean; stride: number; far: number }

export const drawFoxRun: Drawer = (s) => {
  const { ctx, width, height, dpr, dt, bands, count, isPlaying, rt } = s;
  const px = Math.max(1.5, Math.round(height / 48));
  const fw = COLS * px, fh = ROWS * px;
  const b = beat(s, 0.3);

  const back = rt.layer('run:back', width * dpr, height * dpr, (g) => {
    g.scale(dpr, dpr);
    const lut = buildColorLut(['#0a0722', '#2b0f55', '#8a2a78', '#ff8a7a'], 9);
    for (let i = 0; i < 9; i++) { g.fillStyle = lut[i]; g.fillRect(0, (height * i) / 9, width, height / 9 + 1); }
    const rng = mulberry32(12);
    g.fillStyle = '#ffffff';
    for (let i = 0; i < width / 14; i++) { g.globalAlpha = 0.25 + rng() * 0.6; g.fillRect(Math.round((rng() * width) / px) * px, Math.round((rng() * height * 0.45) / px) * px, px * 0.7, px * 0.7); }
    g.globalAlpha = 1;
    // Blocky moon
    g.fillStyle = '#ffe9c2';
    const r = 7, mx = width * 0.82, my = height * 0.3;
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r + 2 && !((x - 3) ** 2 + (y + 2) ** 2 < 26)) g.fillRect(mx + x * px, my + y * px, px, px);
  });
  if (back) ctx.drawImage(back, 0, 0, width, height);

  // Two rows of hills sliding by at different speeds
  const r = rt.cached<Runner>('run:fox', () => ({ x: width * 0.2, y: height * 0.5, vy: 0, air: false, stride: 0, far: 0 }));
  const energy = mean(bands, 0, count);
  const speed = height * (0.75 + 2.2 * energy);
  if (isPlaying) r.far += speed * dt;
  for (const [k, color, base, amp] of [[0.1, '#4a1a63', 0.6, 0.1], [0.22, '#2a0f47', 0.72, 0.13]] as const) {
    ctx.fillStyle = color;
    ctx.beginPath();
    const step = px * 3;
    for (let x = 0; x < width; x += step) {
      const u = (Math.floor(x / step) * step + Math.floor((r.far * k) / step) * step) / height;
      const h = Math.round((height * (1 - base + amp * (Math.sin(u * 2.1) + 0.6 * Math.sin(u * 4.7 + 1)))) / px) * px;
      ctx.rect(x, height - h, step + 0.5, h);
    }
    ctx.fill();
  }

  // Bars built from blocks, with a bright top edge to run on
  const n = columnsFor(width, 17, 8, 90);
  const cols = stepColumns(rt, 'run', bands, count, n, dt);
  const pitch = width / n, block = px * 2.5;
  const barTop = (i: number) => height - Math.max(1, Math.round((cols.levels[i] * height * 0.62) / block)) * block;
  const lut = rt.cached('run:lut', () => buildColorLut(['#06b6d4', '#7c5cf0', '#ff4d94'], 16));
  const levels = Math.ceil(height / block);
  for (let row = 0; row < levels; row++) {
    ctx.beginPath();
    let any = false;
    const y = height - (row + 1) * block;
    for (let i = 0; i < n; i++) if (y >= barTop(i) - 0.01) { ctx.rect(i * pitch + 1, y + 0.8, pitch - 2, block - 0.8); any = true; }
    if (!any) break;
    ctx.fillStyle = lut[Math.min(15, Math.floor((row / (levels * 0.62)) * 15))];
    ctx.fill();
  }
  ctx.fillStyle = '#fff1f6';
  ctx.beginPath();
  for (let i = 0; i < n; i++) ctx.rect(i * pitch + 1, barTop(i), pitch - 2, px * 0.8);
  ctx.fill();

  // Physics: run on the highest bar under the paws, fall when it drops, jump on a beat
  const groundAt = (x: number) => {
    let top = height;
    for (let i = clamp(Math.floor((x + fw * 0.15) / pitch), 0, n - 1); i <= clamp(Math.floor((x + fw * 0.8) / pitch), 0, n - 1); i++) top = Math.min(top, barTop(i));
    return top;
  };
  if (isPlaying) {
    r.x += speed * dt;
    if (r.x > width + fw * 0.3) r.x = -fw;
    r.stride += dt * (7 + 12 * energy);
    const ground = groundAt(r.x);
    if (b.hit > 0 && !r.air) { r.vy = -height * (1.5 + 0.8 * b.hit); r.air = true; }
    r.vy += height * 6.5 * dt;
    r.y += r.vy * dt;
    if (r.y < fh * 0.95) { r.y = fh * 0.95; r.vy = Math.max(0, r.vy); }
    if (r.y >= ground) { r.y += (ground - r.y) * Math.min(1, dt * 26); r.vy = Math.min(0, r.vy); r.air = false; } else if (ground - r.y > px * 3) r.air = true;
    const every = 1 - Math.exp(-dt * (22 + 40 * energy));
    if (rt.rng() < every) rt.particles.spawn(r.x + px * 2, r.y - fh * 0.55 + rt.rng() * px * 3, -speed * 0.15, -height * 0.12, 0.45 + rt.rng() * 0.4, Math.floor(rt.rng() * 3));
  }
  const alive = rt.particles.step(isPlaying ? dt : 0, -height * 0.25, 1, height);
  const p = rt.particles, sparks = ['#67e8f9', '#ff8ab8', '#ffffff'];
  for (let c = 0; c < 3; c++) {
    ctx.beginPath();
    for (let i = 0; i < p.capacity; i++) {
      if (p.life[i] <= 0 || p.color[i] !== c) continue;
      const size = px * (0.6 + 1.6 * (p.life[i] / p.maxLife[i]));
      ctx.rect(Math.round(p.x[i] / px) * px, Math.round(p.y[i] / px) * px, size, size);
    }
    ctx.fillStyle = sparks[c];
    ctx.fill();
  }

  const frame = r.air ? 0 : Math.floor(r.stride) % 2;
  const sprite = rt.layer(`run:sprite:${frame}`, fw * dpr, fh * dpr, (g) => {
    g.scale(px * dpr, px * dpr);
    [...BODY, ...LEGS[frame]].forEach((line, y) => { for (let x = 0; x < line.length; x++) if (INK[line[x]]) { g.fillStyle = INK[line[x]]; g.fillRect(x, y, 1.04, 1.04); } });
  });
  if (sprite) {
    ctx.save();
    ctx.translate(r.x + fw / 2, r.y - fh / 2 - (r.air ? 0 : Math.abs(Math.sin(r.stride * Math.PI)) * px * 0.6));
    ctx.rotate(r.air ? clamp(r.vy / (height * 6), -0.3, 0.35) : 0);
    ctx.drawImage(sprite, -fw / 2, -fh / 2, fw, fh);
    ctx.restore();
  }
  return (isPlaying && alive > 0) || cols.moving || b.pulse > 0;
};
