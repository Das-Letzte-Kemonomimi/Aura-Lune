/**
 * Neon City: a rainy night skyline. Every tower is a band and its windows light up floor by floor,
 * a train crosses on the viaduct, roof signs flare on beats, and the wet street mirrors it all.
 */
import { NEON, beat, clamp, glow, mean, mulberry32, stamp, stepColumns, type Drawer } from './shared';

const LIGHTS = [NEON.pink, NEON.cyan, NEON.purple, NEON.amber] as const;
const RGB = ['255, 77, 148', '6, 182, 212', '168, 85, 247', '251, 191, 36'];
const SIGNS = ['音', '夜', '狐', '月', '酒', '夢'];

interface Tower { x: number; w: number; h: number; color: number; cols: number; rows: number; skip: number }

export const drawNeonCity: Drawer = (s) => {
  const { ctx, width, height, dpr, dt, bands, count, isPlaying, time, rt } = s;
  const street = Math.round(height * 0.8);
  const cell = clamp(height / 26, 3.2, 8);
  const b = beat(s, 0.3);
  const { towers, signs } = rt.cached<{ towers: Tower[]; signs: number[] }>('city:towers', () => {
    const rng = mulberry32(41), list: Tower[] = [];
    for (let x = cell * 0.4, i = 0; x < width - cell * 2; i++) {
      const cols = 3 + Math.floor(rng() * 4);
      const rows = Math.floor((street * (0.42 + 0.5 * rng())) / cell);
      list.push({ x, w: (cols + 0.6) * cell, h: (rows + 0.8) * cell, color: Math.floor(rng() * 4), cols, rows, skip: 2 + Math.floor(rng() * 5) });
      x += (cols + 1.1) * cell;
    }
    const signIndices = list.map((_, i) => i).filter((i) => i % 4 === 1 && list[i].h < street * 0.72);
    return { towers: list, signs: signIndices };
  });

  const back = rt.layer('city:back', width * dpr, height * dpr, (g) => {
    g.scale(dpr, dpr);
    const sky = g.createLinearGradient(0, 0, 0, street);
    sky.addColorStop(0, '#070818');
    sky.addColorStop(0.65, '#2a1152');
    sky.addColorStop(1, '#7a1f62');
    g.fillStyle = sky;
    g.fillRect(0, 0, width, street);
    const mx = width * 0.78, my = street * 0.36, mr = street * 0.24;
    const halo = g.createRadialGradient(mx, my, mr * 0.6, mx, my, mr * 2.4);
    halo.addColorStop(0, 'rgba(255, 190, 220, 0.4)');
    halo.addColorStop(1, 'rgba(255, 120, 190, 0)');
    g.fillStyle = halo;
    g.fillRect(0, 0, width, street);
    g.fillStyle = '#ffd9e6';
    g.beginPath();
    g.arc(mx, my, mr, 0, Math.PI * 2);
    g.fill();
    const rng = mulberry32(5);
    g.fillStyle = '#2b1450';
    for (let x = 0; x < width;) {
      const w = cell * (2 + rng() * 5), h = street * (0.3 + rng() * 0.4);
      g.fillRect(x, street - h, w + 1, h);
      x += w;
    }
    for (const t of towers) {
      g.fillStyle = '#0b0819';
      g.fillRect(t.x, street - t.h, t.w, t.h);
      g.fillStyle = `rgba(${RGB[t.color]}, 0.35)`;
      g.fillRect(t.x, street - t.h, t.w, 1);
      g.fillStyle = 'rgba(190, 170, 255, 0.075)';
      for (let r = 0; r < t.rows; r++) for (let c = 0; c < t.cols; c++) g.fillRect(t.x + (c + 0.5) * cell, street - (r + 1) * cell, cell * 0.62, cell * 0.55);
      if (t.rows % 3 === 0) { g.fillStyle = '#0b0819'; g.fillRect(t.x + t.w / 2, street - t.h - cell * 2, 1, cell * 2); }
    }
    const road = g.createLinearGradient(0, street, 0, height);
    road.addColorStop(0, '#120a26');
    road.addColorStop(1, '#040309');
    g.fillStyle = road;
    g.fillRect(0, street, width, height - street);
  });
  if (back) ctx.drawImage(back, 0, 0, width, height);

  const cols = stepColumns(rt, 'city', bands, count, towers.length, dt);
  const windows = (color: number) => {
    ctx.beginPath();
    for (let i = 0; i < towers.length; i++) {
      const t = towers[i];
      if (t.color !== color) continue;
      const lit = Math.round(cols.levels[i] * 1.12 * t.rows);
      for (let r = 0; r < Math.min(t.rows, lit); r++) for (let c = 0; c < t.cols; c++) {
        // A few people are out: these windows stay dark
        if ((r * 7 + c * 3 + i) % (t.skip + 4) === 0) continue;
        ctx.rect(t.x + (c + 0.5) * cell, street - (r + 1) * cell, cell * 0.62, cell * 0.55);
      }
    }
    ctx.fillStyle = LIGHTS[color];
    ctx.fill();
  };
  for (let c = 0; c < LIGHTS.length; c++) windows(c);

  // Roof signs
  const size = cell * 2.7;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${size * 0.78}px "Noto Sans JP", "Noto Sans CJK JP", "Yu Gothic", "Hiragino Sans", "IPAexGothic", sans-serif`;
  signs.forEach((i, k) => {
    const t = towers[i], x = t.x + t.w / 2, y = street - t.h - size * 0.72;
    const buzz = Math.sin(time * 31 + k * 9) > 0.96 ? 0.35 : 1;
    const on = (0.55 + 0.45 * b.pulse) * (isPlaying ? buzz : 0.7);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = on * 0.6;
    stamp(ctx, glow(s, `city:${t.color}`, RGB[t.color]), x, y, size * (1.5 + 0.7 * b.pulse));
    ctx.globalCompositeOperation = 'source-over';
    ctx.restore();
    ctx.globalAlpha = on;
    ctx.fillStyle = '#0b0819';
    ctx.fillRect(x - size / 2, y - size / 2, size, size);
    ctx.strokeStyle = LIGHTS[t.color];
    ctx.lineWidth = 1.2;
    ctx.strokeRect(x - size / 2, y - size / 2, size, size);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(SIGNS[k % SIGNS.length], x, y + size * 0.04);
    ctx.globalAlpha = 1;
  });

  // Night train on the viaduct
  const railY = street - cell * 2.2, car = cell * 6, cars = 6;
  ctx.fillStyle = '#05040d';
  ctx.fillRect(0, railY, width, cell * 0.45);
  ctx.beginPath();
  for (let x = cell * 4; x < width; x += cell * 13) ctx.rect(x, railY, cell * 0.7, street - railY);
  ctx.fill();
  const trip = width * 1.7 + cars * car;
  const tx = width + car - ((time * width * 0.16) % trip);
  ctx.fillStyle = '#1c1636';
  for (let k = 0; k < cars; k++) ctx.fillRect(tx + k * car, railY - cell * 1.5, car - 1.5, cell * 1.5);
  ctx.fillStyle = '#ffe9a8';
  ctx.beginPath();
  for (let k = 0; k < cars; k++) for (let w = 0; w < 4; w++) ctx.rect(tx + k * car + cell * (0.55 + w * 1.35), railY - cell * 1.15, cell * 0.9, cell * 0.6);
  ctx.fill();

  // Wet street: the same picture upside down, broken up by ripples
  const m = ctx.getTransform();
  const deep = height - street, strips = Math.max(4, Math.round(deep / 2.5));
  // One copy of the lower skyline per frame; the ripple strips are cut from that copy
  const mw = Math.round(width * dpr * 0.5), mh = Math.round(deep * 2.1 * dpr * 0.5);
  const mirror = rt.layer('city:mirror', mw, mh);
  mirror?.getContext('2d')?.drawImage(ctx.canvas, m.e, m.f + (street - deep * 2.1) * m.d, width * m.a, deep * 2.1 * m.d, 0, 0, mw, mh);
  ctx.globalAlpha = 0.42;
  for (let k = 0; mirror && k < strips; k++) {
    const h = deep / strips, y = street + k * h;
    const wob = Math.sin(time * 2.4 + k * 1.1) * (0.4 + k * 0.32);
    ctx.drawImage(mirror, 0, (mh * (strips - k - 1)) / strips, mw, mh / strips, wob, y, width, h + 0.5);
  }
  ctx.globalAlpha = 1;

  // Rain
  const energy = mean(bands, 0, count);
  ctx.strokeStyle = 'rgba(200, 220, 255, 0.2)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  const drops = Math.round(width / 11);
  for (let i = 0; i < drops; i++) {
    const seed = (i * 0.6180339) % 1, sp = 1.5 + ((i * 7) % 5) * 0.22;
    const y = ((seed * 7 + time * sp) % 1.2) * height, x = ((i * 0.7548776) % 1) * (width + height * 0.3) - y * 0.16;
    const len = height * (0.07 + 0.07 * energy);
    ctx.moveTo(x, y);
    ctx.lineTo(x + len * 0.16, y - len);
  }
  ctx.stroke();
  return cols.moving || b.pulse > 0;
};
