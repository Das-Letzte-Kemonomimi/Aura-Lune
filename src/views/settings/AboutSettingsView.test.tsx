import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { AboutSettingsView } from './AboutSettingsView';
import { getTranslations } from '../../i18n';
import { HEALTHY } from '../../components/modals/health-check/healthFixture';
import { invokeMock } from '../../test/ipcMock';
import { renderInSettings } from '../../test/settingsWindow';
import { fmt } from '../../utils/fmt';

vi.mock('../../types/diagnostics', () => ({
  getLogStatus: () =>
    Promise.resolve({
      log_dir: '/tmp/logs',
      total_bytes: 0,
      max_total_bytes: 7_602_176,
      session_file_count: 1,
      crash_file_count: 0,
      has_recent_crash: false,
      verbose_enabled: false,
      dropped_count: 0,
    }),
  setVerboseLogging: vi.fn(),
  getDiagnosticReport: vi.fn(),
  exportDiagnosticLogs: vi.fn(),
  openLogsFolder: vi.fn(),
  clearDiagnosticLogs: vi.fn(),
}));

const loc = getTranslations('en');

const renderAbout = (showMessage = vi.fn()) =>
  renderInSettings(
    <AboutSettingsView
      appIconStyle="classic"
      appVersion="1.2.3"
      buildInfo={null}
      loc={loc}
      showMessage={showMessage}
    />,
    'about',
  );

describe('AboutSettingsView', () => {
  afterEach(cleanup);

  it('runs the health check in place of the page, not in a second dialog', async () => {
    invokeMock.mockResolvedValue(HEALTHY);
    renderAbout();
    fireEvent.click(screen.getByRole('button', { name: loc.settings.runHealthCheck }));

    const step = await screen.findByRole('region', { name: loc.healthCheck.title });
    expect(await screen.findByText(loc.healthCheck.verdictOk)).toBeTruthy();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);

    fireEvent.keyDown(step, { key: 'Escape' });
    expect(screen.queryByText(loc.healthCheck.verdictOk)).toBeNull();
  });

  it('says so when a link does not open', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'open_external_url') throw new Error('no browser');
    });
    const showMessage = vi.fn();
    renderAbout(showMessage);
    fireEvent.click(screen.getByRole('button', { name: loc.settings.aboutBandcampBtn }));
    await waitFor(() =>
      expect(showMessage).toHaveBeenCalledWith(fmt(loc.notifications.openLinkError, 'no browser'), true),
    );
  });
});
