import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import {
  ViewLoadingSkeleton,
} from './ViewLoadingSkeleton';
import { getTranslations } from '../../i18n';
import type { MainTabType } from '../../types/navigation';

const loc = getTranslations('en');

afterEach(cleanup);

describe('ViewLoadingSkeleton', () => {
  const cases: Array<{ tab: MainTabType; navLabel: string }> = [
    { tab: 'player', navLabel: loc.nav.nowPlaying },
    { tab: 'library', navLabel: loc.nav.library },
    { tab: 'playlists', navLabel: loc.nav.playlists },
    { tab: 'stem-projects', navLabel: loc.nav.stemProjects },
    { tab: 'radio', navLabel: loc.nav.radio },
    { tab: 'dsp', navLabel: loc.nav.dsp },
    { tab: 'stats', navLabel: loc.nav.stats },
    { tab: 'downloads', navLabel: loc.nav.downloads },
  ];

  it('announces a busy, named loading state for every tab', () => {
    for (const { tab, navLabel } of cases) {
      render(<ViewLoadingSkeleton tab={tab} layoutMaxWidth="1200px" loc={loc} />);

      const expectedLabel = `Loading ${navLabel}…`;
      const status = screen.getByRole('status', { name: expectedLabel });
      expect(status.getAttribute('aria-busy'), tab).toBe('true');
      expect(screen.getByText(expectedLabel), tab).toBeTruthy();
      cleanup();
    }
  });

  it('falls back to English Now Playing label for redirect tabs or missing loc', () => {
    render(<ViewLoadingSkeleton tab="themes" layoutMaxWidth="1200px" />);

    const status = screen.getByRole('status', { name: `Loading ${loc.nav.nowPlaying}…` });
    expect(status.getAttribute('aria-busy')).toBe('true');
  });
});
