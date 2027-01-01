import type { ComponentProps } from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { SettingsModal } from './SettingsModal';
import { getTranslations } from '../../i18n';

afterEach(cleanup);

describe('SettingsModal', () => {
  const loc = getTranslations('en');

  const modal = (props: Partial<ComponentProps<typeof SettingsModal>> = {}) => (
    <SettingsModal
      onClose={vi.fn()}
      activeTab="general"
      onSelectTab={vi.fn()}
      loc={loc}
      updateAvailable={false}
      appVersion="1.2.3"
      {...props}
    >
      page
    </SettingsModal>
  );

  it('lists every settings tab in the navigation and marks the active one', () => {
    render(modal({ activeTab: 'library' }));
    const tabs = within(screen.getByRole('tablist', { name: loc.settings.title })).getAllByRole('tab');
    expect(tabs).toHaveLength(14);
    expect(screen.getByRole('tab', { name: loc.settings.nav.library }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('settings-tab-library');
  });

  it('selects a tab from the navigation', () => {
    const onSelectTab = vi.fn();
    render(modal({ onSelectTab }));
    fireEvent.click(screen.getByRole('tab', { name: loc.settings.nav.integrations }));
    expect(onSelectTab).toHaveBeenCalledWith('integrations');
  });

  it('shows the Update pill on the Updates tab and in the rail footer only when an update is available', () => {
    const onSelectTab = vi.fn();
    const { rerender } = render(modal({ onSelectTab }));
    expect(screen.getByText('v1.2.3')).toBeTruthy();
    expect(screen.queryByTestId('updates-tab-pill')).toBeNull();
    expect(screen.queryByTestId('settings-rail-update-btn')).toBeNull();
    rerender(modal({ onSelectTab, updateAvailable: true }));
    expect(screen.getByTestId('updates-tab-pill').textContent).toBe(loc.updates.badge);
    fireEvent.click(screen.getByTestId('settings-rail-update-btn'));
    expect(onSelectTab).toHaveBeenCalledWith('updates');
  });

  it('filters settings tabs by keyword and jumps to the first match on Enter', () => {
    const onSelectTab = vi.fn();
    render(modal({ onSelectTab }));

    const search = screen.getByRole('textbox', { name: loc.facetsFilter.search });
    fireEvent.change(search, { target: { value: 'pipewire' } });

    const navList = screen.getByRole('tablist', { name: loc.settings.title });
    const tabs = within(navList).getAllByRole('tab');
    expect(tabs).toHaveLength(1);
    expect(tabs[0].textContent).toContain(loc.settings.nav.audio);

    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onSelectTab).toHaveBeenCalledWith('audio');

    fireEvent.change(search, { target: { value: 'nonexistent-setting-xyz' } });
    expect(screen.queryByRole('tablist', { name: loc.settings.title })).toBeNull();
    expect(screen.getByText(loc.commandPalette.noResults)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: loc.library.clearSearch }));
    expect(within(screen.getByRole('tablist', { name: loc.settings.title })).getAllByRole('tab')).toHaveLength(14);
  });
});
