// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { toolStatus, toolsStatus } from '../../../test/toolsFixtures';
import { jsRuntimeLabel, toolAction, youtubeNeedsTools } from './toolsModel';

describe('toolAction', () => {
  it('offers to install a missing tool, and an own copy next to one of the system', () => {
    expect(toolAction(toolStatus('yt_dlp', 'missing'))).toBe('install');
    expect(toolAction(toolStatus('deno', 'system'))).toBe('install');
  });

  it('offers an update only when the managed copy is behind', () => {
    expect(toolAction(toolStatus('yt_dlp', 'managed'))).toBeNull();
    expect(toolAction(toolStatus('yt_dlp', 'managed', { update_available: true }))).toBe('update');
  });
});

describe('tool labels', () => {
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
