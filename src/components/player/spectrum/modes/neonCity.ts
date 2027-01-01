/**
 * Neon City: a rainy night skyline. Every tower is a band and its windows light up floor by floor,
 * a train crosses on the viaduct, roof signs flare on beats, and the wet street mirrors it all.
 */
import { mulberry32 } from '../../../../utils/seededRandom';
import { TAU, createLayer, rgba, stamp, withColors, withStops, type Rgb } from '../../canvasArt';
import { NEON } from '../palette';
import type { CreateDrawer } from '../visualizer';
import { Columns } from './columns';
import { Beat, clamp, createBackdrop, mean } from './shared';

const LIGHTS: ReadonlyArray<{ color: string; rgb: Rgb }> = [
  { color: NEON.pink, rgb: [255, 77, 148] },
  { color: NEON.cyan, rgb: [6, 182, 212] },
  { color: NEON.purple, rgb: [168, 85, 247] },
  { color: NEON.amber, rgb: [251, 191, 36] },
];
const SIGNS = ['音', '夜', '狐', '月', '酒', '夢'];
const SIGN_FONTS = '"Noto Sans JP", "Noto Sans CJK JP", "Yu Gothic", "Hiragino Sans", "IPAexGothic", sans-serif';
const CARS = 6;
const WALL = '#0b0819';

interface Tower {
  x: number;
  w: number;
  h: number;
  /** Index in `LIGHTS`. */
  light: number;
  cols: number;
  rows: number;
  /** A few people are out: one window in this many stays dark. */
  skip: number;
}

function buildTowers(width: number, street: number, cell: number): Tower[] {
  const rng = mulberry32(41);
  const towers: Tower[] = [];
  for (let x = cell * 0.4; x < width - cell * 2;) {
    const cols = 3 + Math.floor(rng() * 4);
    const rows = Math.floor((street * (0.42 + 0.5 * rng())) / cell);
    const light = Math.floor(rng() * LIGHTS.length);
    towers.push({ x, w: (cols + 0.6) * cell, h: (rows + 0.8) * cell, light, cols, rows, skip: 6 + Math.floor(rng() * 5) });
    x += (cols + 1.1) * cell;
  }
  return towers;
}

/** A soft round glow, drawn once and then stamped wherever light is needed (no per-frame shadowBlur). */
function bakeGlow(rgb: Rgb): HTMLCanvasElement {
  const g = createLayer(64, 64);
  g.fillStyle = withStops(g.createRadialGradient(32, 32, 0, 32, 32, 32), [
    [0, rgba(rgb, 0.9)], [0.35, rgba(rgb, 0.32)], [1, rgba(rgb, 0)],
  ]);
  g.fillRect(0, 0, 64, 64);
  return g.canvas;
}

export const createNeonCity: CreateDrawer = (stage) => {
  const { ctx, width, height, dpr } = stage;
  const street = Math.round(height * 0.8);
  const cell = clamp(height / 26, 3.2, 8);
  const towers = buildTowers(width, street, cell);
  const signs = towers.filter((tower, i) => i % 4 === 1 && tower.h < street * 0.72);
  const glows = LIGHTS.map(({ rgb }) => bakeGlow(rgb));
  const beat = new Beat(0.3);
  const cols = new Columns(towers.length);

  const addWindow = (target: CanvasRenderingContext2D, tower: Tower, column: number, row: number) =>
    target.rect(tower.x + (column + 0.5) * cell, street - (row + 1) * cell, cell * 0.62, cell * 0.55);

  const paintSky = (g: CanvasRenderingContext2D) => {
    g.fillStyle = withStops(g.createLinearGradient(0, 0, 0, street), [[0, '#070818'], [0.65, '#2a1152'], [1, '#7a1f62']]);
    g.fillRect(0, 0, width, street);
    const moonX = width * 0.78;
    const moonY = street * 0.36;
    const moonR = street * 0.24;
    g.fillStyle = withColors(g.createRadialGradient(moonX, moonY, moonR * 0.6, moonX, moonY, moonR * 2.4), [
      'rgba(255, 190, 220, 0.4)', 'rgba(255, 120, 190, 0)',
    ]);
    g.fillRect(0, 0, width, street);
    g.fillStyle = '#ffd9e6';
    g.beginPath();
    g.arc(moonX, moonY, moonR, 0, TAU);
    g.fill();
    // Distant houses
    const rng = mulberry32(5);
    g.fillStyle = '#2b1450';
    for (let x = 0; x < width;) {
      const w = cell * (2 + rng() * 5);
      const h = street * (0.3 + rng() * 0.4);
      g.fillRect(x, street - h, w + 1, h);
      x += w;
    }
  };
  const paintTower = (g: CanvasRenderingContext2D, tower: Tower) => {
    const top = street - tower.h;
    g.fillStyle = WALL;
    g.fillRect(tower.x, top, tower.w, tower.h);
    if (tower.rows % 3 === 0) g.fillRect(tower.x + tower.w / 2, top - cell * 2, 1, cell * 2);
    g.fillStyle = rgba(LIGHTS[tower.light].rgb, 0.35);
    g.fillRect(tower.x, top, tower.w, 1);
    g.fillStyle = 'rgba(190, 170, 255, 0.075)';
    g.beginPath();
    for (let row = 0; row < tower.rows; row++) for (let c = 0; c < tower.cols; c++) addWindow(g, tower, c, row);
    g.fill();
  };
  const drawBack = createBackdrop(stage, (g) => {
    paintSky(g);
    for (const tower of towers) paintTower(g, tower);
    g.fillStyle = withColors(g.createLinearGradient(0, street, 0, height), ['#120a26', '#040309']);
    g.fillRect(0, street, width, height - street);
  });

  const lightWindows = (light: number) => {
    ctx.beginPath();
    towers.forEach((tower, i) => {
      if (tower.light !== light) return;
      const lit = Math.min(tower.rows, Math.round(cols.levels[i] * 1.12 * tower.rows));
      for (let row = 0; row < lit; row++) {
        for (let c = 0; c < tower.cols; c++) if ((row * 7 + c * 3 + i) % tower.skip !== 0) addWindow(ctx, tower, c, row);
      }
    });
    ctx.fillStyle = LIGHTS[light].color;
    ctx.fill();
  };

  const signSize = cell * 2.7;
  const drawSign = (tower: Tower, k: number, brightness: number) => {
    const x = tower.x + tower.w / 2;
    const y = street - tower.h - signSize * 0.72;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = brightness * 0.6;
    stamp(ctx, glows[tower.light], x, y, signSize * (1.5 + 0.7 * beat.pulse));
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = brightness;
    ctx.fillStyle = WALL;
    ctx.fillRect(x - signSize / 2, y - signSize / 2, signSize, signSize);
    ctx.strokeStyle = LIGHTS[tower.light].color;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(x - signSize / 2, y - signSize / 2, signSize, signSize);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(SIGNS[k % SIGNS.length], x, y + signSize * 0.04);
    ctx.globalAlpha = 1;
  };
  const drawSigns = (time: number, isPlaying: boolean) => {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${signSize * 0.78}px ${SIGN_FONTS}`;
    signs.forEach((tower, k) => {
      const buzz = Math.sin(time * 31 + k * 9) > 0.96 ? 0.35 : 1;
      drawSign(tower, k, (0.55 + 0.45 * beat.pulse) * (isPlaying ? buzz : 0.7));
    });
  };

  /** The night train on the viaduct. */
  const drawTrain = (time: number) => {
    const railY = street - cell * 2.2;
    const car = cell * 6;
    ctx.fillStyle = '#05040d';
    ctx.fillRect(0, railY, width, cell * 0.45);
    ctx.beginPath();
    for (let x = cell * 4; x < width; x += cell * 13) ctx.rect(x, railY, cell * 0.7, street - railY);
    ctx.fill();
    const front = width + car - ((time * width * 0.16) % (width * 1.7 + CARS * car));
    ctx.fillStyle = '#1c1636';
    for (let k = 0; k < CARS; k++) ctx.fillRect(front + k * car, railY - cell * 1.5, car - 1.5, cell * 1.5);
    ctx.fillStyle = '#ffe9a8';
    ctx.beginPath();
    for (let k = 0; k < CARS; k++) {
      for (let w = 0; w < 4; w++) ctx.rect(front + k * car + cell * (0.55 + w * 1.35), railY - cell * 1.15, cell * 0.9, cell * 0.6);
    }
    ctx.fill();
  };

  const deep = height - street;
  const strips = Math.max(4, Math.round(deep / 2.5));
  const mirrorW = Math.max(1, Math.round(width * dpr * 0.5));
  const mirrorH = Math.max(1, Math.round(deep * 2.1 * dpr * 0.5));
  const mirror = createLayer(mirrorW, mirrorH);
  /** Wet street: the same picture upside down, broken up by ripples. */
  const drawReflection = (time: number) => {
    // One copy of the lower skyline per frame; the ripple strips are cut from that copy
    const { a, d, e, f } = ctx.getTransform();
    mirror.drawImage(ctx.canvas, e, f + (street - deep * 2.1) * d, width * a, deep * 2.1 * d, 0, 0, mirrorW, mirrorH);
    ctx.globalAlpha = 0.42;
    const stripH = deep / strips;
    for (let k = 0; k < strips; k++) {
      const ripple = Math.sin(time * 2.4 + k * 1.1) * (0.4 + k * 0.32);
      const from = (mirrorH * (strips - k - 1)) / strips;
      ctx.drawImage(mirror.canvas, 0, from, mirrorW, mirrorH / strips, ripple, street + k * stripH, width, stripH + 0.5);
    }
    ctx.globalAlpha = 1;
  };

  const drawRain = (time: number, energy: number) => {
    ctx.strokeStyle = 'rgba(200, 220, 255, 0.2)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    const len = height * (0.07 + 0.07 * energy);
    const drops = Math.round(width / 11);
    for (let i = 0; i < drops; i++) {
      const seed = (i * 0.6180339) % 1;
      const speed = 1.5 + ((i * 7) % 5) * 0.22;
      const y = ((seed * 7 + time * speed) % 1.2) * height;
      const x = ((i * 0.7548776) % 1) * (width + height * 0.3) - y * 0.16;
      ctx.moveTo(x, y);
      ctx.lineTo(x + len * 0.16, y - len);
    }
    ctx.stroke();
  };

  return (frame) => {
    const { bands, dt, time, isPlaying } = frame;
    beat.follow(frame);
    cols.follow(bands, dt);
    drawBack();
    for (let light = 0; light < LIGHTS.length; light++) lightWindows(light);
    drawSigns(time, isPlaying);
    drawTrain(time);
    drawReflection(time);
    drawRain(time, mean(bands));
    return cols.moving || beat.pulse > 0;
  };
};
