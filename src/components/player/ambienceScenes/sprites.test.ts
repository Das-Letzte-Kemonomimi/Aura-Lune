import { describe, expect, it } from 'vitest';
import { installCanvasMock } from '../../../test/canvasMock';
import { bakeSprite, blurPixels } from './sprites';

const WIDTH = 40;
const HEIGHT = 30;

/** A solid pink 8×6 block in the middle of an empty picture. */
function pinkBlock(): Uint8ClampedArray {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let y = 12; y < 18; y += 1) for (let x = 16; x < 24; x += 1) data.set([240, 110, 180, 255], (y * WIDTH + x) * 4);
  return data;
}
const pixel = (data: Uint8ClampedArray, x: number, y: number) => [...data.slice((y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 4)];
const alphaSum = (data: Uint8ClampedArray) => data.reduce((sum, value, i) => (i % 4 === 3 ? sum + value : sum), 0);

describe('blurPixels', () => {
  it('softens the edge without changing the colour or the amount of light', () => {
    const data = pinkBlock();
    const before = alphaSum(data);
    blurPixels(data, WIDTH, HEIGHT, 2);

    const [red, green, blue, alpha] = pixel(data, 15, 15);
    expect([red, green, blue]).toEqual([240, 110, 180]);
    expect(alpha).toBeGreaterThan(40);
    expect(alpha).toBeLessThan(200);
    expect(Math.abs(alphaSum(data) - before) / before).toBeLessThan(0.02);
  });

  it('spreads the same way to every side and leaves the far corners empty', () => {
    const data = pinkBlock();
    blurPixels(data, WIDTH, HEIGHT, 2);
    expect(pixel(data, 14, 15)).toEqual(pixel(data, 25, 15));
    expect(pixel(data, 19, 10)).toEqual(pixel(data, 19, 19));
    expect(pixel(data, 0, 0)[3]).toBe(0);
    expect(pixel(data, 39, 29)[3]).toBe(0);
  });
});

describe('bakeSprite', () => {
  it('bakes a soft sprite smaller, because blurring many pixels takes long', () => {
    const canvas = installCanvasMock();
    const seen: number[] = [];
    const sharp = bakeSprite(100, 50, 2, (_, resolution) => seen.push(resolution));
    const soft = bakeSprite(100, 50, 2, (_, resolution) => seen.push(resolution), { blur: 2 });
    expect([sharp?.width, sharp?.height]).toEqual([200, 100]);
    expect([soft?.width, soft?.height]).toEqual([100, 50]);
    expect(seen).toEqual([2, 1]);
    canvas.restore();
  });
});
