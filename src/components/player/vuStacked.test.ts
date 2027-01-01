import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installCanvasMock, type CanvasMock } from '../../test/canvasMock';
import { drawVuNeedles, renderVuFace } from './vuFace';
import { VU_THEMES } from './vuMeterMath';
import { isStacked } from './vuStacked';

let mock: CanvasMock;
beforeEach(() => {
  mock = installCanvasMock();
});
afterEach(() => mock.restore());

const channel = { level: 0.5, peak: 0.9 };

describe('stacked VU dials', () => {
  it('stacks the dials only when the space is squarish or tall', () => {
    expect(isStacked(330, 330)).toBe(true);
    expect(isStacked(300, 480)).toBe(true);
    expect(isStacked(640, 240)).toBe(false);
  });

  it.each([[330, 330], [280, 460], [640, 240], [20, 20]])('draws a face and needles at %ix%i', (w, h) => {
    const canvas = document.createElement('canvas');
    canvas.width = w * 2;
    canvas.height = h * 2;
    expect(renderVuFace(canvas, w, h, VU_THEMES.sakura).width).toBe(w * 2);
    expect(mock.calls).toContain('fillText');
    mock.calls.length = 0;
    drawVuNeedles(canvas.getContext('2d')!, w, h, [channel, channel], VU_THEMES.sakura);
    expect(mock.calls.filter((c) => c === 'save').length).toBe(mock.calls.filter((c) => c === 'restore').length);
    expect(mock.calls).toContain('stroke');
  });
});
