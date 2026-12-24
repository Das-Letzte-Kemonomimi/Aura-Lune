// Turns captures into small WebP files and refuses broken ones.

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';

const run = promisify(execFile);

export const STILL = { maxBytes: 300_000, steps: [90, 84, 76, 68].map((quality) => ({ quality })) };
export const ANIMATION = {
  maxBytes: 1_500_000,
  width: 900,
  steps: [
    { quality: 65, fps: 15 },
    { quality: 50, fps: 15 },
    { quality: 40, fps: 15 },
    { quality: 40, fps: 12 },
    { quality: 30, fps: 12 },
  ],
};

/** The first, and so best, step whose result fits. */
export async function firstThatFits(steps, maxBytes, encode) {
  let size = 0;
  for (const step of steps) {
    size = await encode(step);
    if (size <= maxBytes) return { step, size };
  }
  throw new Error(`Still ${Math.round(size / 1000)} kB at the lowest quality; the limit is ${maxBytes / 1000} kB`);
}

/** Width, height and whether it is animated, from the header of a WebP file. */
export function readWebp(file) {
  const data = fs.readFileSync(file);
  if (data.toString('latin1', 0, 4) !== 'RIFF' || data.toString('latin1', 8, 12) !== 'WEBP') throw new Error(`${file} is not a WebP file`);
  const kind = data.toString('latin1', 12, 16);
  if (kind === 'VP8X') {
    return { width: data.readUIntLE(24, 3) + 1, height: data.readUIntLE(27, 3) + 1, animated: (data[20] & 2) !== 0 };
  }
  if (kind === 'VP8 ') return { width: data.readUInt16LE(26) & 0x3fff, height: data.readUInt16LE(28) & 0x3fff, animated: false };
  const bits = data.readUInt32LE(21);
  return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1, animated: false };
}

/** Throws when a capture is one flat colour, as when the app had not drawn yet. */
async function assertNotBlank(input, filter) {
  const chain = [filter, 'signalstats', 'metadata=print:file=-'].filter(Boolean).join(',');
  const { stdout } = await run('ffmpeg', ['-v', 'error', '-i', input, '-vf', chain, '-frames:v', '1', '-f', 'null', '-']);
  const read = (name) => Number(stdout.match(new RegExp(`signalstats\\.${name}=([\\d.]+)`))?.[1]);
  if (!(read('YMAX') - read('YMIN') > 40)) throw new Error('The capture is blank');
}

const cropFilter = (crop) => (crop ? `crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}` : null);

export async function encodeStill(input, output, crop) {
  const filter = cropFilter(crop);
  await assertNotBlank(input, filter);
  const result = await firstThatFits(STILL.steps, STILL.maxBytes, async ({ quality }) => {
    const filters = filter ? ['-vf', filter] : [];
    await run('ffmpeg', ['-v', 'error', '-y', '-i', input, ...filters, '-c:v', 'libwebp', '-quality', `${quality}`, '-compression_level', '6', output]);
    return fs.statSync(output).size;
  });
  const { width, height } = readWebp(output);
  if (crop && (width !== crop.width || height !== crop.height)) throw new Error(`Got ${width}×${height} instead of ${crop.width}×${crop.height}`);
  return { ...result, width, height };
}

export async function encodeAnimation(input, output) {
  await assertNotBlank(input);
  const result = await firstThatFits(ANIMATION.steps, ANIMATION.maxBytes, async ({ quality, fps }) => {
    const filter = `fps=${fps},scale=${ANIMATION.width}:-2:flags=lanczos`;
    const codec = ['-c:v', 'libwebp_anim', '-quality', `${quality}`, '-compression_level', '4', '-loop', '0', '-an'];
    await run('ffmpeg', ['-v', 'error', '-y', '-i', input, '-vf', filter, ...codec, output]);
    return fs.statSync(output).size;
  });
  const { width, height, animated } = readWebp(output);
  if (!animated || width !== ANIMATION.width) throw new Error('The animation did not encode as expected');
  return { ...result, width, height };
}

/** Records the whole display without loss, so that quality is decided only once, above. */
export async function recordDisplay(display, { width, height, seconds }, output) {
  const input = ['-f', 'x11grab', '-draw_mouse', '0', '-framerate', '30', '-video_size', `${width}x${height}`, '-i', display];
  await run('ffmpeg', ['-v', 'error', '-y', ...input, '-t', `${seconds}`, '-c:v', 'libx264rgb', '-preset', 'ultrafast', '-qp', '0', output]);
}
