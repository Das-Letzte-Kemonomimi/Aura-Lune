import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PlayerBarSettingsView } from './PlayerBarSettingsView';
import { PLAYER_BAR_LAYOUT_KEY } from '../../hooks/usePlayerBarLayout';
import { getTranslations } from '../../i18n';

describe('PlayerBarSettingsView', () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  const loc = getTranslations('en');

  it('selects and saves a layout', () => {
    render(<PlayerBarSettingsView loc={loc} />);
    const classic = screen.getByRole('button', { name: loc.settings.playerBarClassic });
    const compact = screen.getByRole('button', { name: loc.settings.playerBarCompact });
    expect(classic.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(compact);
    expect(compact.getAttribute('aria-pressed')).toBe('true');
    expect(localStorage.getItem(PLAYER_BAR_LAYOUT_KEY)).toBe('compact');
  });
});
