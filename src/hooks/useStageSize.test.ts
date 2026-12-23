import { describe, expect, it } from 'vitest';
import { stageSizeOf } from './useStageSize';

describe('stageSizeOf', () => {
  it.each([
    [0, 'wide'],
    [600, 'stack'],
    [860, 'narrow'],
    [1050, 'mid'],
    [1168, 'wide'],
  ] as const)('a stage %i px wide is %s', (width, size) => {
    expect(stageSizeOf(width)).toBe(size);
  });
});
