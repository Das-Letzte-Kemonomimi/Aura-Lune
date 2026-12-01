import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { AppHeader, type AppHeaderProps } from './AppHeader';
import { getTranslations } from '../../i18n';

afterEach(cleanup);

const loc = getTranslations('en');

function makeProps(overrides: Partial<AppHeaderProps> = {}): AppHeaderProps {
  return {
    appVersion: '2.2.1-dev',
    updateAvailable: false,
    updateTitle: 'Update available: v2.3.0',
    onOpenUpdates: vi.fn(),
    appIconStyle: 'classic',
    activeTab: 'player',
    onSelectTab: vi.fn(),
    trackCount: 10,
    playlistCount: 2,
    queueCount: 3,
    language: 'en',
    loc,
    onOpenRecap: vi.fn(),
    onOpenKeyBpm: vi.fn(),
    onOpenAnalysis: vi.fn(),
    onOpenSleepTimer: vi.fn(),
    sleepTimerRemainingSec: null,
    sleepTimerTargetMode: null,
    showLyrics: false,
    onToggleLyrics: vi.fn(),
    showDesktopLyrics: false,
    onToggleDesktopLyrics: vi.fn(),
    ambienceMode: 'off',
    onCycleAmbience: vi.fn(),
    isSoundscapeActive: false,
    onOpenSoundscape: vi.fn(),
    onOpenHarmonicSuggester: vi.fn(),
    onOpenCommandPalette: vi.fn(),
    onOpenBigScreen: vi.fn(),
    uiScale: 1,
    onIncreaseScale: vi.fn(),
    onDecreaseScale: vi.fn(),
    onToggleMiniPlayer: vi.fn(),
    isQueueOpen: false,
    onToggleQueue: vi.fn(),
    isSettingsOpen: false,
    onOpenSettings: vi.fn(),
    onLanguageChange: vi.fn(),
    ...overrides,
  };
}

describe('AppHeader', () => {
  it('shows the update cloud inside the Settings button only when an update is available', () => {
    const { rerender } = render(<AppHeader {...makeProps()} />);
    const settingsButton = screen.getByRole('button', { name: loc.settings.title });
    expect(screen.queryByTestId('settings-update-cloud')).toBeNull();
    expect(settingsButton.getAttribute('title')).toBe(loc.settings.title);

    rerender(<AppHeader {...makeProps({ updateAvailable: true })} />);
    const cloud = screen.getByTestId('settings-update-cloud');
    expect(settingsButton.contains(cloud)).toBe(true);
    expect(cloud.querySelector('svg')).toBeTruthy();
    expect(cloud.textContent).toBe(loc.updates.badge);
    expect(settingsButton.getAttribute('title')).toBe(`${loc.settings.title} — Update available: v2.3.0`);
  });
});
