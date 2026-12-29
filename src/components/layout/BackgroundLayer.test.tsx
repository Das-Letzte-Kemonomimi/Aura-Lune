import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { setHostActivity } from '../../state/windowActivity';
import { BackgroundLayer } from './BackgroundLayer';

const play = vi.fn(() => Promise.resolve());
const pause = vi.fn();
beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(pause);
  play.mockClear();
  pause.mockClear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('BackgroundLayer', () => {
  it('holds the video while the window is not in use, also a newly chosen one', () => {
    const layer = (name: string) => (
      <BackgroundLayer themeBgImage={`auralune-media://localhost/bg/${name}.mp4`} themeBlur={0} themeOverlay={0} />
    );
    const { rerender } = render(layer('first'));
    act(() => setHostActivity('background'));
    expect(pause).toHaveBeenCalledTimes(1);
    rerender(layer('second'));
    expect(pause).toHaveBeenCalledTimes(2);
    play.mockClear();
    act(() => setHostActivity('hidden'));
    expect(play).not.toHaveBeenCalled();
    act(() => setHostActivity('active'));
    expect(play).toHaveBeenCalledTimes(1);
  });

  // WebKitGTK cannot loop a streamed WebM properly by itself, so the app restarts it.
  it('restarts a WebM from the media protocol when it ends', () => {
    const { container } = render(
      <BackgroundLayer themeBgImage="auralune-media://localhost/bg/clip.webm" themeBlur={0} themeOverlay={0} />,
    );
    const video = container.querySelector('video')!;
    expect(video.loop).toBe(false);
    video.currentTime = 3;
    play.mockClear();
    fireEvent.ended(video);
    expect(video.currentTime).toBe(0);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('does not restart a WebM that ends while the window is not in use', () => {
    const { container } = render(
      <BackgroundLayer themeBgImage="auralune-media://localhost/bg/clip.webm" themeBlur={0} themeOverlay={0} />,
    );
    act(() => setHostActivity('hidden'));
    play.mockClear();
    fireEvent.ended(container.querySelector('video')!);
    expect(play).not.toHaveBeenCalled();
    act(() => setHostActivity('active'));
    expect(play).toHaveBeenCalledTimes(1);
  });

  it.each([
    'auralune-media://localhost/bg/clip.mp4',
    'https://auralune-media.localhost/bg/clip.webm',
    'data:video/webm;base64,AAAA',
  ])('leaves looping to the video element for %s', (url) => {
    const { container } = render(<BackgroundLayer themeBgImage={url} themeBlur={0} themeOverlay={0} />);
    expect(container.querySelector('video')!.loop).toBe(true);
  });

  it('hides background and overlay layers when themeBgImage is null', () => {
    const { container } = render(
      <BackgroundLayer themeBgImage={null} themeBlur={8} themeOverlay={0.4} />,
    );

    const bg = container.querySelector('.anime-bg-layer');
    const overlay = container.querySelector('.anime-overlay-layer');
    expect(bg).not.toBeNull();
    expect(overlay).not.toBeNull();
    expect(bg?.className).toContain('hidden');
    expect(overlay?.className).toContain('hidden');
  });

  it('renders video background at z-0 for video URLs', () => {
    const url = 'auralune-media://localhost/bg/loop.mp4';
    const { container } = render(
      <BackgroundLayer themeBgImage={url} themeBlur={4} themeOverlay={0.3} />,
    );

    const video = container.querySelector('video');
    expect(video).not.toBeNull();
    expect(video?.getAttribute('src')).toBe(url);
    expect(video?.className).toContain('z-0');
    expect(video?.className).not.toContain('-z-2');
    expect(video?.style.getPropertyValue('--bg-blur')).toBe('4px');
    expect(video?.className).toContain('[filter:blur(var(--bg-blur))]');
  });

  it('disables the CSS filter completely when themeBlur is 0', () => {
    const url = 'auralune-media://localhost/bg/abc123.png';
    const { container } = render(
      <BackgroundLayer themeBgImage={url} themeBlur={0} themeOverlay={0.4} />,
    );

    const image = container.querySelector('.anime-bg-image') as HTMLElement | null;
    expect(image?.style.backgroundImage).toContain(url);
    expect(image?.className).toContain('filter-none');
  });
});
