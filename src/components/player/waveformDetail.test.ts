import { describe, expect, it } from 'vitest';
import { overviewAsDetail, parseWaveformDetail } from './waveformDetail';

function encode(frameRate: number, count: number, frames: number[]): ArrayBuffer {
  const buffer = new ArrayBuffer(8 + frames.length);
  const view = new DataView(buffer);
  view.setFloat32(0, frameRate, true);
  view.setUint32(4, count, true);
  new Uint8Array(buffer, 8).set(frames);
  return buffer;
}

describe('parseWaveformDetail', () => {
  it('reads the little-endian header and the frames', () => {
    const detail = parseWaveformDetail(encode(43.06640625, 2, [255, 1, 2, 3, 13, 4, 5, 6]));
    expect(detail).toMatchObject({ frameRate: 43.06640625, frameCount: 2 });
    expect([...detail!.frames]).toEqual([255, 1, 2, 3, 13, 4, 5, 6]);
  });

  it.each([
    ['too short', new ArrayBuffer(4)],
    ['no frames', encode(43, 0, [])],
    ['fewer frames than announced', encode(43, 3, [1, 2, 3, 4])],
    ['no frame rate', encode(0, 1, [1, 2, 3, 4])],
    ['a rate that is no number', encode(Number.NaN, 1, [1, 2, 3, 4])],
  ])('refuses a buffer with %s', (_, buffer) => {
    expect(parseWaveformDetail(buffer)).toBeNull();
  });
});

describe('overviewAsDetail', () => {
  it('spreads the overview over the whole track', () => {
    const detail = overviewAsDetail([100, 20], [[1, 0.2, 0], [0, 0, 1]], 4000);
    expect(detail).toMatchObject({ frameRate: 0.5, frameCount: 2 });
    expect([...detail!.frames]).toEqual([255, 255, 51, 0, 51, 0, 0, 255]);
  });

  it('has nothing to show without peaks or a length', () => {
    expect(overviewAsDetail([], [], 4000)).toBeNull();
    expect(overviewAsDetail([50], [], 0)).toBeNull();
  });
});
