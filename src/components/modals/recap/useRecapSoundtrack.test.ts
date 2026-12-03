import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { invokeMock } from '../../../test/ipcMock';
import { installFakeRaf } from '../../../test/canvasMock';
import { soundtrackUrl, useRecapSoundtrack, type RecapSoundtrackOptions } from './useRecapSoundtrack';

let play: ReturnType<typeof vi.spyOn>;
let pause: ReturnType<typeof vi.spyOn>;
const sources: string[] = [];

beforeEach(() => {
  installFakeRaf();
  sources.length = 0;
  play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    sources.push(this.src);
    return Promise.resolve();
  });
  pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  invokeMock.mockResolvedValue({ state: 'Paused' });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const levelTarget = { current: null };
const base: RecapSoundtrackOptions = { enabled: true, trackId: 1, paused: false, levelTarget };

describe('useRecapSoundtrack', () => {
  it('serves tracks by id through the media protocol', () => {
    expect(soundtrackUrl(42)).toBe('auralune-media://localhost/audio/track/42');
  });

  it('plays nothing while it is off', () => {
    renderHook(() => useRecapSoundtrack({ ...base, enabled: false }));
    expect(play).not.toHaveBeenCalled();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('starts the slide track and switches to a new element when the track changes', () => {
    const { rerender } = renderHook((props: RecapSoundtrackOptions) => useRecapSoundtrack(props), { initialProps: base });
    expect(sources).toEqual([soundtrackUrl(1)]);
    rerender({ ...base, trackId: 2 });
    expect(sources).toEqual([soundtrackUrl(1), soundtrackUrl(2)]);
    // The same track on the next slide keeps playing instead of restarting.
    rerender({ ...base, trackId: 2 });
    expect(sources).toHaveLength(2);
  });

  it('waits while the story is held or paused', () => {
    const { rerender } = renderHook((props: RecapSoundtrackOptions) => useRecapSoundtrack(props), { initialProps: base });
    rerender({ ...base, paused: true });
    expect(pause).toHaveBeenCalled();
    rerender({ ...base, paused: false });
    expect(play).toHaveBeenCalledTimes(2);
  });

  it('resumes the main player on unmount only if it paused it', async () => {
    invokeMock.mockResolvedValue({ state: 'Playing' });
    const { unmount } = renderHook(() => useRecapSoundtrack(base));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('pause'));
    unmount();
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('play'));
  });
});
