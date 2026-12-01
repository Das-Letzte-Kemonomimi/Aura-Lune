import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { clearPreloadedCoverCache, isRemoteCoverUrl, usePreloadedCover } from './usePreloadedCover';

interface FakeImageInstance {
  src: string;
  onload: null | (() => void);
  onerror: null | (() => void);
  decode: () => Promise<void>;
}

describe('usePreloadedCover', () => {
  const originalImage = globalThis.Image;
  const createdImages: FakeImageInstance[] = [];

  beforeEach(() => {
    clearPreloadedCoverCache();
    createdImages.length = 0;
    class MockImage implements FakeImageInstance {
      src = '';
      onload: null | (() => void) = null;
      onerror: null | (() => void) = null;
      decode = vi.fn().mockResolvedValue(undefined);
      constructor() {
        createdImages.push(this);
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image;
  });

  afterEach(() => {
    globalThis.Image = originalImage;
    clearPreloadedCoverCache();
  });

  it('identifies remote HTTP/HTTPS URLs vs local covers', () => {
    expect(isRemoteCoverUrl('https://cdn.example.com/cover.jpg')).toBe(true);
    expect(isRemoteCoverUrl('http://cdn.example.com/cover.jpg')).toBe(true);
    expect(isRemoteCoverUrl('/radio-covers/nightwave-plaza.jpg')).toBe(false);
    expect(isRemoteCoverUrl('auralune-media://localhost/radio-cover/abc.png')).toBe(false);
    expect(isRemoteCoverUrl('data:image/png;base64,AAA')).toBe(false);
    expect(isRemoteCoverUrl(null)).toBe(false);
  });

  it('switches immediately without loading indicator for local covers', () => {
    const { result } = renderHook(() =>
      usePreloadedCover({
        targetUrl: '/radio-covers/nightwave-plaza.jpg',
        fallbackUrl: '/radio-covers/nightwave-plaza.jpg',
        contextKey: 'https://radio.plaza.one/mp3',
      }),
    );

    expect(result.current.coverUrl).toBe('/radio-covers/nightwave-plaza.jpg');
    expect(result.current.isLoading).toBe(false);
    expect(createdImages).toHaveLength(0);
  });

  it('holds the previous cover and signals loading until a remote cover finishes loading', async () => {
    const { result, rerender } = renderHook(
      ({ targetUrl, contextKey }: { targetUrl: string | null; contextKey: string }) =>
        usePreloadedCover({
          targetUrl,
          fallbackUrl: '/radio-covers/nightwave-plaza.jpg',
          contextKey,
        }),
      {
        initialProps: {
          targetUrl: '/radio-covers/nightwave-plaza.jpg',
          contextKey: 'https://radio.plaza.one/mp3',
        },
      },
    );

    expect(result.current.coverUrl).toBe('/radio-covers/nightwave-plaza.jpg');
    expect(result.current.isLoading).toBe(false);

    rerender({
      targetUrl: 'https://i.plaza.one/song-1.jpg',
      contextKey: 'https://radio.plaza.one/mp3',
    });

    expect(result.current.coverUrl).toBe('/radio-covers/nightwave-plaza.jpg');
    expect(result.current.isLoading).toBe(true);
    expect(createdImages).toHaveLength(1);
    expect(createdImages[0].src).toBe('https://i.plaza.one/song-1.jpg');

    await act(async () => {
      createdImages[0].onload?.();
    });

    await waitFor(() => {
      expect(result.current.coverUrl).toBe('https://i.plaza.one/song-1.jpg');
      expect(result.current.isLoading).toBe(false);
    });

    // While loading the next song cover, keep displaying song-1.jpg until song-2.jpg is ready
    rerender({
      targetUrl: 'https://i.plaza.one/song-2.jpg',
      contextKey: 'https://radio.plaza.one/mp3',
    });

    expect(result.current.coverUrl).toBe('https://i.plaza.one/song-1.jpg');
    expect(result.current.isLoading).toBe(true);
    expect(createdImages).toHaveLength(2);

    await act(async () => {
      createdImages[1].onload?.();
    });

    await waitFor(() => {
      expect(result.current.coverUrl).toBe('https://i.plaza.one/song-2.jpg');
      expect(result.current.isLoading).toBe(false);
    });

    // Cached cover switches immediately without re-loading
    rerender({
      targetUrl: 'https://i.plaza.one/song-1.jpg',
      contextKey: 'https://radio.plaza.one/mp3',
    });
    expect(result.current.coverUrl).toBe('https://i.plaza.one/song-1.jpg');
    expect(result.current.isLoading).toBe(false);
    expect(createdImages).toHaveLength(2);
  });

  it('falls back to fallbackUrl and clears loading when a remote cover fails', async () => {
    const { result, rerender } = renderHook(
      ({ targetUrl }: { targetUrl: string | null }) =>
        usePreloadedCover({
          targetUrl,
          fallbackUrl: '/radio-covers/gensokyo-radio.jpg',
          contextKey: 'https://gensokyoradio.net/stream',
        }),
      { initialProps: { targetUrl: '/radio-covers/gensokyo-radio.jpg' } },
    );

    rerender({ targetUrl: 'https://cdn.gensokyoradio.net/broken.jpg' });
    expect(result.current.isLoading).toBe(true);
    expect(result.current.coverUrl).toBe('/radio-covers/gensokyo-radio.jpg');

    await act(async () => {
      createdImages[0].onerror?.();
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
      expect(result.current.coverUrl).toBe('/radio-covers/gensokyo-radio.jpg');
    });
  });

  it('resets stale remote song art when switching stations', () => {
    const { result, rerender } = renderHook(
      ({ targetUrl, fallbackUrl, contextKey }: { targetUrl: string; fallbackUrl: string; contextKey: string }) =>
        usePreloadedCover({ targetUrl, fallbackUrl, contextKey }),
      {
        initialProps: {
          targetUrl: '/radio-covers/nightwave-plaza.jpg',
          fallbackUrl: '/radio-covers/nightwave-plaza.jpg',
          contextKey: 'https://radio.plaza.one/mp3',
        },
      },
    );

    rerender({
      targetUrl: 'https://i.plaza.one/song-1.jpg',
      fallbackUrl: '/radio-covers/nightwave-plaza.jpg',
      contextKey: 'https://radio.plaza.one/mp3',
    });
    expect(result.current.coverUrl).toBe('/radio-covers/nightwave-plaza.jpg');
    expect(result.current.isLoading).toBe(true);

    // Switching to another station immediately clears any prior cover to the new station's fallback
    rerender({
      targetUrl: 'https://cdn.gensokyoradio.net/song-b.jpg',
      fallbackUrl: '/radio-covers/gensokyo-radio.jpg',
      contextKey: 'https://gensokyoradio.net/stream',
    });
    expect(result.current.coverUrl).toBe('/radio-covers/gensokyo-radio.jpg');
    expect(result.current.isLoading).toBe(true);
  });
});
