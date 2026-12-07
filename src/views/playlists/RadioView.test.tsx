import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { RadioView, CURATED_RADIO_COVERS_COMMIT, type RadioStation } from './RadioView';
import { clearPreloadedCoverCache } from '../../hooks/usePreloadedCover';
import { invokeMock } from '../../test/ipcMock';
import { getTranslations } from '../../i18n';

describe('RadioView', () => {
  beforeEach(() => {
    clearPreloadedCoverCache();
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(null);
  });

  afterEach(() => {
    cleanup();
  });

  it('uses a 3-card grid and opens featured station websites via open_external_url', () => {
    const onPlayStation = vi.fn();
    const { container } = render(
      <RadioView
        currentLang="en"
        currentStation={null}
        isPlaying={false}
        customStations={[]}
        onPlayStation={onPlayStation}
        onStop={vi.fn()}
        onOpenAddModal={vi.fn()}
        onDeleteCustomStation={vi.fn()}
      />,
    );

    const featuredGrid = container.querySelector('.lg\\:grid-cols-3');
    expect(featuredGrid).toBeTruthy();

    const gensokyoImg = screen.getByRole('img', { name: 'Gensokyo Radio' }) as HTMLImageElement;
    expect(gensokyoImg.getAttribute('src')).toBe('/radio-covers/gensokyo-radio.jpg');

    const websiteButtons = screen.getAllByRole('button', { name: 'Website' });
    expect(websiteButtons.length).toBe(6);
    fireEvent.click(websiteButtons[0]);

    expect(invokeMock).toHaveBeenCalledWith('open_external_url', {
      url: 'https://listen.moe',
    });

    const playButtons = screen.getAllByRole('button', { name: 'Play' });
    fireEvent.click(playButtons[1]);
    expect(onPlayStation).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'gensokyo-radio',
        coverUrl: '/radio-covers/gensokyo-radio.jpg',
        discordCoverUrl: `https://cdn.jsdelivr.net/gh/Das-Letzte-Kemonomimi/Aura-Lune@${CURATED_RADIO_COVERS_COMMIT}/public/radio-covers/gensokyo-radio.jpg`,
      }),
    );
  });

  it('shows song cover in hero card after preloading, keeping station cover and loading indicator meanwhile', async () => {
    const station: RadioStation = {
      id: 'nightwave-plaza',
      name: 'Nightwave Plaza',
      url: 'https://radio.plaza.one/mp3',
      genre: 'Vaporwave',
      coverUrl: '/radio-covers/nightwave-plaza.jpg',
    };

    const originalImage = globalThis.Image;
    const loadedImages: Array<{ src: string; onload: null | (() => void) }> = [];
    class MockImage {
      src = '';
      onload: null | (() => void) = null;
      onerror: null | (() => void) = null;
      constructor() {
        loadedImages.push(this);
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image;

    try {
      const { rerender } = render(
        <RadioView
          currentLang="en"
          currentStation={station}
          isPlaying
          liveStreamTitle="Artist - Track"
          liveStreamCoverUrl={null}
          customStations={[]}
          onPlayStation={vi.fn()}
          onStop={vi.fn()}
          onOpenAddModal={vi.fn()}
          onDeleteCustomStation={vi.fn()}
        />,
      );

      const imgsFallback = screen.getAllByRole('img', { name: 'Nightwave Plaza' });
      expect(imgsFallback[0].getAttribute('src')).toBe('/radio-covers/nightwave-plaza.jpg');
      expect(screen.queryByRole('status', { name: 'Loading cover...' })).toBeNull();

      rerender(
        <RadioView
          currentLang="en"
          currentStation={station}
          isPlaying
          liveStreamTitle="Artist - Track"
          liveStreamCoverUrl="https://i.plaza.one/live-song.jpg"
          customStations={[]}
          onPlayStation={vi.fn()}
          onStop={vi.fn()}
          onOpenAddModal={vi.fn()}
          onDeleteCustomStation={vi.fn()}
        />,
      );

      // Still shows fallback station cover with loading indicator while remote URL fetches
      expect(screen.getAllByRole('img', { name: 'Nightwave Plaza' })[0].getAttribute('src')).toBe(
        '/radio-covers/nightwave-plaza.jpg',
      );
      expect(screen.getByRole('status', { name: 'Loading cover...' })).toBeTruthy();

      await act(async () => {
        loadedImages[0].onload?.();
      });

      await waitFor(() => {
        expect(screen.getAllByRole('img', { name: 'Nightwave Plaza' })[0].getAttribute('src')).toBe(
          'https://i.plaza.one/live-song.jpg',
        );
        expect(screen.queryByRole('status', { name: 'Loading cover...' })).toBeNull();
      });
    } finally {
      globalThis.Image = originalImage;
    }
  });

  it('renders custom stations with their local coverUrl in a 3-card grid', () => {
    const customStations: RadioStation[] = [
      {
        id: 'custom_1',
        name: 'My Stream',
        url: 'https://example.org/live.mp3',
        genre: 'Doujin',
        coverUrl: 'auralune-media://localhost/radio-cover/abcd1234.png',
      },
    ];

    const { container } = render(
      <RadioView
        currentLang="en"
        currentStation={null}
        isPlaying={false}
        customStations={customStations}
        onPlayStation={vi.fn()}
        onStop={vi.fn()}
        onOpenAddModal={vi.fn()}
        onDeleteCustomStation={vi.fn()}
      />,
    );

    const grids = container.querySelectorAll('.lg\\:grid-cols-3');
    expect(grids.length).toBe(2);
    const customImg = screen.getByRole('img', { name: 'My Stream' });
    expect(customImg.getAttribute('src')).toBe('auralune-media://localhost/radio-cover/abcd1234.png');
  });

  it('keeps opaque card backgrounds while playing and wraps Featured Stations heading in a panel card', () => {
    const playingStation: RadioStation = {
      id: 'listen-moe-jpop',
      name: 'LISTEN.moe J-Pop',
      url: 'https://listen.moe/stream',
      genre: 'J-Pop / Anime',
      coverUrl: '/radio-covers/radio-moe-jpop.png',
    };

    render(
      <RadioView
        currentLang="en"
        currentStation={playingStation}
        isPlaying
        liveStreamTitle="YOASOBI - Idol"
        customStations={[]}
        onPlayStation={vi.fn()}
        onStop={vi.fn()}
        onOpenAddModal={vi.fn()}
        onDeleteCustomStation={vi.fn()}
      />,
    );

    const curatedHeading = screen.getByRole('heading', { name: /Curated Stations/i });
    const headingCard = curatedHeading.closest('.bg-surface');
    expect(headingCard).toBeTruthy();

    const heroHeading = screen.getByRole('heading', { name: 'LISTEN.moe J-Pop', level: 3 });
    const heroCard = heroHeading.closest('.bg-surface');
    expect(heroCard).toBeTruthy();
    expect(heroCard?.className).not.toContain('bg-accent-pink/5');

    const stationCardHeading = screen.getByRole('heading', { name: 'LISTEN.moe J-Pop', level: 4 });
    const stationCard = stationCardHeading.closest('.bg-card');
    expect(stationCard).toBeTruthy();
    expect(stationCard?.className).not.toContain('bg-accent-pink/5');
  });

  it('opens a non-blocking ConfirmDialog before deleting a custom station', () => {
    const loc = getTranslations('en');
    const onDeleteCustomStation = vi.fn();
    const customStations: RadioStation[] = [
      {
        id: 'custom_1',
        name: 'Nightride',
        url: 'https://example.org/nightride.mp3',
        genre: 'Synthwave',
      },
    ];

    render(
      <RadioView
        currentLang="en"
        currentStation={null}
        isPlaying={false}
        customStations={customStations}
        onPlayStation={vi.fn()}
        onStop={vi.fn()}
        onOpenAddModal={vi.fn()}
        onDeleteCustomStation={onDeleteCustomStation}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: loc.radio.deleteStation }));
    expect(onDeleteCustomStation).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: loc.common.remove }));
    expect(onDeleteCustomStation).toHaveBeenCalledWith('custom_1');
  });
});
