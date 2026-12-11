import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { HIDDEN_NAV_TABS_KEY } from '../../hooks/useNavTabs';
import { AppNavbar, type AppNavbarProps } from './AppNavbar';

const loc = getTranslations('en');

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const props: AppNavbarProps = {
  activeTab: 'player',
  onSelectTab: vi.fn(),
  trackCount: 10,
  playlistCount: 2,
  language: 'en',
  loc,
};

describe('AppNavbar', () => {
  it('leaves out a hidden view, except while it is open', () => {
    localStorage.setItem(HIDDEN_NAV_TABS_KEY, 'radio');
    const radio = () => screen.queryByRole('button', { name: loc.nav.radio });
    const { rerender } = render(<AppNavbar {...props} />);
    expect(radio()).toBeNull();

    rerender(<AppNavbar {...props} activeTab="radio" />);
    expect(radio()?.getAttribute('aria-current')).toBe('page');
  });

  it('shows Search in a pill of its own', () => {
    const onSelectTab = vi.fn();
    render(<AppNavbar {...props} onSelectTab={onSelectTab} />);
    const pill = screen.getByTestId('nav-detached');
    expect(within(pill).getAllByRole('button')).toHaveLength(1);

    fireEvent.click(within(pill).getByRole('button', { name: loc.nav.search }));
    expect(onSelectTab).toHaveBeenCalledWith('search');
  });

  it('drops the whole Search pill when Search is hidden', () => {
    localStorage.setItem(HIDDEN_NAV_TABS_KEY, 'search');
    render(<AppNavbar {...props} />);
    expect(screen.queryByTestId('nav-detached')).toBeNull();
  });
});
