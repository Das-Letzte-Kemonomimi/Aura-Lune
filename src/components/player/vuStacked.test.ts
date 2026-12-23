import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installCanvasMock, type CanvasMock } from '../../test/canvasMock';
import { drawVuDynamic, renderVuFaceLayer } from './vuFace';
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
    const layer = renderVuFaceLayer(w * 2, h * 2, w, h, VU_THEMES.sakura);
    expect(layer?.width).toBe(w * 2);
    expect(mock.calls).toContain('fillText');
    mock.calls.length = 0;
    const ctx = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
    drawVuDynamic(ctx, w, h, channel, channel, VU_THEMES.sakura);
    expect(mock.calls.filter((c) => c === 'save').length).toBe(mock.calls.filter((c) => c === 'restore').length);
    expect(mock.calls).toContain('stroke');
  });
});
