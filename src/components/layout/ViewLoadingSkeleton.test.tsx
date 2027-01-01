import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { TestAppContexts } from '../../test/appContexts';
import { ViewLoadingSkeleton } from './ViewLoadingSkeleton';
import type { MainTabType } from '../../types/navigation';

const loc = getTranslations('en');

afterEach(cleanup);

describe('ViewLoadingSkeleton', () => {
  const cases: Array<{ tab: MainTabType; navLabel: string }> = [
    { tab: 'search', navLabel: loc.nav.search },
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
      render(
        <TestAppContexts>
          <ViewLoadingSkeleton tab={tab} />
        </TestAppContexts>,
      );

      const expectedLabel = `Loading ${navLabel}…`;
      const status = screen.getByRole('status', { name: expectedLabel });
      expect(status.getAttribute('aria-busy'), tab).toBe('true');
      expect(screen.getByText(expectedLabel), tab).toBeTruthy();
      cleanup();
    }
  });
});
