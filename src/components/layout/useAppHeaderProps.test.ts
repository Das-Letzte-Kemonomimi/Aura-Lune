import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { useAppHeaderProps } from './useAppHeaderProps';

const loc = getTranslations('en');

function makeOptions(overrides: Partial<Parameters<typeof useAppHeaderProps>[0]> = {}): Parameters<typeof useAppHeaderProps>[0] {
  return {
    appVersion: '1.0.0',
    updateAvailable: false,
    updateTitle: '',
    onOpenUpdates: vi.fn(),
    themeManager: { appIconStyle: 'default' } as never,
    modalManager: {
      isSettingsOpen: false,
      setIsSettingsOpen: vi.fn(),
      setIsCommandPaletteOpen: vi.fn(),
    } as never,
    activeTab: 'player',
    setActiveTab: vi.fn(),
    tracks: [],
    playlists: [],
    language: 'en',
    loc,
    ...overrides,
  };
}

describe('useAppHeaderProps', () => {
  it('uses librarySummary.total_tracks when tracks are not yet loaded', () => {
    const { result } = renderHook(() =>
      useAppHeaderProps(
        makeOptions({
          tracks: [],
          librarySummary: { total_tracks: 142, total_albums: 12, total_duration_ms: 900_000 },
        }),
      ),
    );
    expect(result.current.trackCount).toBe(142);
  });

  it('uses tracks.length when tracks are loaded', () => {
    const { result } = renderHook(() =>
      useAppHeaderProps(
        makeOptions({
          tracks: [{ id: 1 } as never, { id: 2 } as never],
          librarySummary: { total_tracks: 142, total_albums: 12, total_duration_ms: 900_000 },
        }),
      ),
    );
    expect(result.current.trackCount).toBe(2);
  });
});
