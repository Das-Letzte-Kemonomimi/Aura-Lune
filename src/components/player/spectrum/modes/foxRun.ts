/**
 * Fox Run: a pixel fox sprints across the tops of the spectrum bars and leaps on beats, leaving
 * fox fire behind. The dancing-sprite idea of early-2000s players, on a working analyzer.
 */
import { mulberry32 } from '../../../../utils/seededRandom';
import { NEON, buildColorLut } from '../palette';
import { ParticlePool } from '../particlePool';
import type { CreateDrawer, SpectrumFrame } from '../visualizer';
import { Columns, columnsFor } from './columns';
import { FOX_COLS, FOX_GROUND, FOX_ROWS, rasterizeFox } from './foxSprite';
import { Beat, RNG_SEED, clamp, createBackdrop, mean } from './shared';

/** Coat, shaded coat and outline, in the order of `FOX_INK`. */
const COAT = ['#d3c7bf', '#94889a', '#0b0812'];
const FOX_FIRE = ['#67e8f9', '#ff8ab8', '#ffffff'];
/** Two rows of hills sliding by at different speeds. */
const HILLS = [
  { speed: 0.1, color: '#4a1a63', base: 0.6, amp: 0.1 },
  { speed: 0.22, color: '#2a0f47', base: 0.72, amp: 0.13 },
] as const;
/** Steps per gallop: enough to look fluid, few enough to keep the snap of pixel animation. */
const STRIDE_STEPS = 24;
const MOON_RADIUS = 7;

function paintNight(g: CanvasRenderingContext2D, width: number, height: number, px: number): void {
  const snap = (value: number) => Math.round(value / px) * px;
  buildColorLut(['#0a0722', '#2b0f55', '#8a2a78', '#ff8a7a'], 9).forEach((color, i) => {
    g.fillStyle = color;
    g.fillRect(0, (height * i) / 9, width, height / 9 + 1);
  });
  const rng = mulberry32(12);
  g.fillStyle = '#ffffff';
  for (let i = 0; i < width / 14; i++) {
    g.globalAlpha = 0.25 + rng() * 0.6;
    g.fillRect(snap(rng() * width), snap(rng() * height * 0.45), px * 0.7, px * 0.7);
  }
  g.globalAlpha = 1;
  // Blocky moon, a disc with another one cut out of it
  g.fillStyle = '#ffe9c2';
  const moonX = Math.round(width * 0.82);
  const moonY = Math.round(height * 0.3);
  for (let y = -MOON_RADIUS; y <= MOON_RADIUS; y++) {
    for (let x = -MOON_RADIUS; x <= MOON_RADIUS; x++) {
      const isLit = x * x + y * y <= MOON_RADIUS ** 2 + 2 && (x - 3) ** 2 + (y + 2) ** 2 >= 26;
      if (isLit) g.fillRect(moonX + x * px, moonY + y * px, px, px);
    }
  }
}

export const createFoxRun: CreateDrawer = (stage) => {
  const { ctx, width, height, dpr } = stage;
  /** Size of one scenery pixel. */
  const px = Math.max(1.5, Math.round(height / 48));
  const drawNight = createBackdrop(stage, (g) => paintNight(g, width, height, px));
  const beat = new Beat(0.3);

  const drawHills = (distance: number) => {
    const step = px * 3;
    for (const { speed, color, base, amp } of HILLS) {
      const scrolled = Math.floor((distance * speed) / step);
      ctx.fillStyle = color;
      ctx.beginPath();
      for (let i = 0; i * step < width; i++) {
        const u = ((i + scrolled) * step) / height;
        const top = 1 - base + amp * (Math.sin(u * 2.1) + 0.6 * Math.sin(u * 4.7 + 1));
        const h = Math.round((height * top) / px) * px;
        ctx.rect(i * step, height - h, step + 0.5, h);
      }
      ctx.fill();
    }
  };

  // Bars built from blocks, with a bright top edge to run on
  const n = columnsFor(width, 17, 8, 90);
  const cols = new Columns(n);
  const pitch = width / n;
  const block = px * 2.5;
  const blockRows = Math.ceil(height / block);
  const blockColors = buildColorLut([NEON.cyan, '#7c5cf0', NEON.pink], 16);
  const barTop = (i: number) => height - Math.max(1, Math.round((cols.levels[i] * height * 0.62) / block)) * block;
  const drawBars = () => {
    for (let row = 0; row < blockRows; row++) {
      const y = height - (row + 1) * block;
      ctx.beginPath();
      for (let i = 0; i < n; i++) if (y >= barTop(i) - 0.01) ctx.rect(i * pitch + 1, y + 0.8, pitch - 2, block - 0.8);
      ctx.fillStyle = blockColors[Math.min(15, Math.floor((row / (blockRows * 0.62)) * 15))];
      ctx.fill();
    }
    ctx.fillStyle = '#fff1f6';
    ctx.beginPath();
    for (let i = 0; i < n; i++) ctx.rect(i * pitch + 1, barTop(i), pitch - 2, px * 0.8);
    ctx.fill();
  };

  // The fox is drawn finer than the scenery, on whole device pixels so its edges stay sharp
  const cell = Math.max(1, Math.round(px * 0.52 * dpr)) / dpr;
  const foxW = FOX_COLS * cell;
  const foxH = FOX_ROWS * cell;
  const grid = new Uint8Array(FOX_COLS * FOX_ROWS);
  const fox = {
    x: width * 0.2,
    y: height * 0.5,
    vy: 0,
    isInAir: false,
    /** Eased version of `isInAir`, so the gallop flows into the leap and back. */
    leap: 0,
    /** Eased direction of the leap: 1 rising, -1 falling. */
    rise: 0,
    /** Gallops run so far; the fraction is the position in the current one. */
    stride: 0,
    distance: 0,
  };

  /** Top of the highest bar under the paws. */
  const groundUnderFox = () => {
    const first = clamp(Math.floor((fox.x + foxW * 0.35) / pitch), 0, n - 1);
    const last = clamp(Math.floor((fox.x + foxW * 0.8) / pitch), 0, n - 1);
    let top = height;
    for (let i = first; i <= last; i++) top = Math.min(top, barTop(i));
    return top;
  };
  /** Runs on the bars, falls when they drop, jumps on a beat. */
  const runFox = (dt: number, speed: number, energy: number) => {
    fox.x += speed * dt;
    if (fox.x > width + foxW * 0.3) fox.x = -foxW;
    fox.stride += dt * (2.7 + 3.1 * energy) * (1 - 0.4 * fox.leap);
    const ground = groundUnderFox();
    if (beat.hit > 0 && !fox.isInAir) {
      fox.vy = -height * (1.5 + 0.8 * beat.hit);
      fox.isInAir = true;
    }
    fox.vy += height * 6.5 * dt;
    fox.y += fox.vy * dt;
    if (fox.y < foxH * 0.95) {
      fox.y = foxH * 0.95;
      fox.vy = Math.max(0, fox.vy);
    }
    if (fox.y >= ground) {
      fox.y += (ground - fox.y) * Math.min(1, dt * 22);
      fox.vy = Math.min(0, fox.vy);
      fox.isInAir = false;
    } else if (ground - fox.y > px * 5) {
      fox.isInAir = true;
    }
    fox.leap += ((fox.isInAir ? 1 : 0) - fox.leap) * Math.min(1, dt * (fox.isInAir ? 16 : 11));
    fox.rise += (clamp(-fox.vy / (height * 1.4), -1, 1) - fox.rise) * Math.min(1, dt * 14);
  };

  const fire = new ParticlePool();
  const rng = mulberry32(RNG_SEED);
  const throwFire = (dt: number, speed: number, energy: number) => {
    if (rng() >= 1 - Math.exp(-dt * (22 + 40 * energy))) return;
    const y = fox.y - foxH * 0.42 + rng() * px * 3;
    fire.spawn(fox.x + foxW * 0.12, y, -speed * 0.15, -height * 0.12, 0.45 + rng() * 0.4, Math.floor(rng() * FOX_FIRE.length));
  };
  const drawFire = () => {
    FOX_FIRE.forEach((color, ink) => {
      ctx.beginPath();
      for (let i = 0; i < fire.capacity; i++) {
        if (fire.life[i] <= 0 || fire.color[i] !== ink) continue;
        const size = px * (0.6 + 1.6 * (fire.life[i] / fire.maxLife[i]));
        ctx.rect(Math.round(fire.x[i] / px) * px, Math.round(fire.y[i] / px) * px, size, size);
      }
      ctx.fillStyle = color;
      ctx.fill();
    });
  };

  const drawFox = () => {
    const stride = (Math.floor(fox.stride * STRIDE_STEPS) % STRIDE_STEPS) / STRIDE_STEPS;
    rasterizeFox({ stride, air: fox.leap, rise: fox.rise }, grid);
    const left = Math.round(fox.x * dpr) / dpr;
    const top = Math.round((fox.y - (FOX_GROUND + 1) * cell) * dpr) / dpr;
    COAT.forEach((color, i) => {
      const ink = i + 1;
      ctx.beginPath();
      for (let y = 0; y < FOX_ROWS; y++) {
        for (let x = 0; x < FOX_COLS; x++) {
          if (grid[y * FOX_COLS + x] !== ink) continue;
          // One rectangle for a run of equal pixels, so that no seams show between them
          const from = x;
          while (x + 1 < FOX_COLS && grid[y * FOX_COLS + x + 1] === ink) x++;
          ctx.rect(left + from * cell, top + y * cell, (x - from + 1) * cell, cell);
        }
      }
      ctx.fillStyle = color;
      ctx.fill();
    });
  };

  return (frame: SpectrumFrame) => {
    const { bands, dt, isPlaying } = frame;
    const energy = mean(bands);
    const speed = height * (0.75 + 2.2 * energy);
    beat.follow(frame);
    cols.follow(bands, dt);
    if (isPlaying) {
      fox.distance += speed * dt;
      runFox(dt, speed, energy);
      throwFire(dt, speed, energy);
    }
    const alive = fire.step(isPlaying ? dt : 0, -height * 0.25, 1, height);

    drawNight();
    drawHills(fox.distance);
    drawBars();
    drawFire();
    drawFox();
    return (isPlaying && alive > 0) || cols.moving || beat.pulse > 0;
  };
};
