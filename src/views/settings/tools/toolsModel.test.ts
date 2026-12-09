// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { toolStatus, toolsStatus } from '../../../test/toolsFixtures';
import { jsRuntimeLabel, toolPrimaryAction, toolSourceTone, youtubeNeedsTools } from './toolsModel';

describe('toolPrimaryAction', () => {
  it('asks to install when the tool is missing', () => {
    expect(toolPrimaryAction(toolStatus('yt_dlp', 'missing'))).toEqual({ kind: 'install', emphasis: true });
  });

  it('offers a quieter install next to a working system copy', () => {
    expect(toolPrimaryAction(toolStatus('deno', 'system'))).toEqual({ kind: 'install', emphasis: false });
  });

  it('asks to install over a system Deno that is too old', () => {
    const old = toolStatus('deno', 'system', { version: '1.46.0', meets_min_version: false });
    expect(toolPrimaryAction(old)).toEqual({ kind: 'install', emphasis: true });
  });

  it('offers an update only when the managed copy is behind', () => {
    expect(toolPrimaryAction(toolStatus('yt_dlp', 'managed'))).toBeNull();
    expect(toolPrimaryAction(toolStatus('yt_dlp', 'managed', { update_available: true }))).toEqual({
      kind: 'update',
    });
  });
});

describe('tool labels', () => {
  it('colours each source distinctly', () => {
    expect(new Set(['managed', 'system', 'missing'].map((s) => toolSourceTone(s as 'managed')))).toHaveProperty(
      'size',
      3,
    );
  });

  it('names the JS runtimes yt-dlp can use', () => {
    expect(jsRuntimeLabel('deno')).toBe('Deno');
    expect(jsRuntimeLabel('node')).toBe('Node.js');
    expect(jsRuntimeLabel('bun')).toBe('bun');
  });
});

describe('youtubeNeedsTools', () => {
  it('flags a missing yt-dlp or a missing JavaScript runtime', () => {
    expect(youtubeNeedsTools(toolsStatus('managed', 'managed'))).toBe(false);
    expect(youtubeNeedsTools(toolsStatus('missing', 'managed'))).toBe(true);
    expect(youtubeNeedsTools(toolsStatus('managed', 'missing'))).toBe(true);
    expect(youtubeNeedsTools(null)).toBe(false);
  });
});
