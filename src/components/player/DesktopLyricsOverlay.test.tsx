import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DesktopLyricsOverlay } from './DesktopLyricsOverlay';
import { OVERLAY_POSITION_STORAGE_KEY } from './lyricsModel';

const originalSize = { width: window.innerWidth, height: window.innerHeight };

function resizeWindow(width: number, height: number) {
  Object.assign(window, { innerWidth: width, innerHeight: height });
  fireEvent(window, new Event('resize'));
}

function renderOverlay() {
  const { container } = render(
    <DesktopLyricsOverlay
      isOpen
      onClose={vi.fn()}
      trackTitle="Song"
      trackArtist="Artist"
      positionMs={0}
      isPlaying={false}
      onPlayPause={vi.fn()}
      onPrev={vi.fn()}
      onNext={vi.fn()}
      onSeek={vi.fn()}
    />,
  );
  return container.firstElementChild as HTMLElement;
}

const place = (overlay: HTMLElement) => ({ x: overlay.style.left, y: overlay.style.top });
const saved = () => JSON.parse(localStorage.getItem(OVERLAY_POSITION_STORAGE_KEY) ?? 'null');

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(OVERLAY_POSITION_STORAGE_KEY, '{"x":1500,"y":900}');
});

afterEach(() => {
  cleanup();
  document.documentElement.style.zoom = '';
  resizeWindow(originalSize.width, originalSize.height);
});

it('stays reachable in a smaller window and returns to its place in a large one', async () => {
  resizeWindow(1000, 600);
  const overlay = renderOverlay();
  await act(async () => {});
  expect(place(overlay)).toEqual({ x: '700px', y: '520px' });

  // Smaller than the overlay itself: its corner stays in view.
  act(() => resizeWindow(200, 60));
  expect(place(overlay)).toEqual({ x: '10px', y: '10px' });

  act(() => resizeWindow(1920, 1080));
  expect(place(overlay)).toEqual({ x: '1500px', y: '900px' });
  expect(saved()).toEqual({ x: 1500, y: 900 });
});

it('is dragged from where it is drawn, and a click does not move it', async () => {
  resizeWindow(1000, 600);
  const overlay = renderOverlay();
  await act(async () => {});
  const title = screen.getByText('Song');

  fireEvent.mouseDown(title, { clientX: 750, clientY: 530 });
  fireEvent.mouseMove(window, { clientX: 750, clientY: 530 });
  fireEvent.mouseUp(window);
  expect(saved()).toEqual({ x: 1500, y: 900 });

  fireEvent.mouseDown(title, { clientX: 750, clientY: 530 });
  fireEvent.mouseMove(window, { clientX: 650, clientY: 430 });
  fireEvent.mouseUp(window);
  expect(place(overlay)).toEqual({ x: '600px', y: '420px' });
  expect(saved()).toEqual({ x: 600, y: 420 });
});

it('counts the UI scale in its limits and when it is dragged', async () => {
  resizeWindow(1000, 600);
  const overlay = renderOverlay();
  await act(async () => {});
  await act(async () => {
    document.documentElement.style.zoom = '1.25';
  });
  // The window is 800 x 480 in the units of the scaled page.
  expect(place(overlay)).toEqual({ x: '500px', y: '400px' });

  fireEvent.mouseDown(screen.getByText('Song'), { clientX: 700, clientY: 520 });
  fireEvent.mouseMove(window, { clientX: 575, clientY: 395 });
  fireEvent.mouseUp(window);
  expect(saved()).toEqual({ x: 400, y: 300 });
});
