import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AppSettingsHost } from './AppSettingsHost';
import { getTranslations } from '../../i18n';
import { TestAppContexts } from '../../test/appContexts';

const loc = getTranslations('en');

/** The values of the update manager that the window itself reads. */
const updateManager = { hasUpdate: false, buildInfo: null } as never;

function host(desktopNotificationsEnabled: boolean, setDesktopNotificationsEnabled = vi.fn()) {
  return (
    <TestAppContexts
      preferences={{
        updateManager,
        appVersion: '1.2.3',
        albumPlaybackMode: 'replace',
        restoreSessionOnStartup: true,
        closeToTray: false,
        listeningHistoryEnabled: false,
        desktopNotificationsEnabled,
        setDesktopNotificationsEnabled,
      }}
      modals={{ settingsTab: 'general' }}
    >
      <AppSettingsHost />
    </TestAppContexts>
  );
}

describe('AppSettingsHost', () => {
  afterEach(cleanup);

  it('shows and toggles the system playback notifications switch on the General page', () => {
    const setEnabled = vi.fn();
    const { rerender } = render(host(false, setEnabled));
    const toggle = () =>
      screen.getByRole<HTMLInputElement>('switch', { name: loc.settings.desktopNotificationsTitle });
    expect(toggle().checked).toBe(false);

    fireEvent.click(toggle());
    expect(setEnabled).toHaveBeenCalledExactlyOnceWith(true);

    rerender(host(true));
    expect(toggle().checked).toBe(true);
  });
});
