import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AboutSettingsView } from './AboutSettingsView';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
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

const renderAbout = (onOpenHealthCheck = vi.fn(), showMessage = vi.fn()) =>
  render(
    <AboutSettingsView
      appIconStyle="classic"
      appVersion="1.2.3"
      buildInfo={null}
      language="en"
      loc={loc}
      onOpenHealthCheck={onOpenHealthCheck}
      showMessage={showMessage}
    />,
  );

describe('AboutSettingsView', () => {
  afterEach(cleanup);

  it('keeps the Health Check button', () => {
    const onOpenHealthCheck = vi.fn();
    renderAbout(onOpenHealthCheck);
    fireEvent.click(screen.getByRole('button', { name: loc.healthCheck.title }));
    expect(onOpenHealthCheck).toHaveBeenCalledTimes(1);
  });

  it('says so when a link does not open', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'open_external_url') throw new Error('no browser');
    });
    const showMessage = vi.fn();
    renderAbout(vi.fn(), showMessage);
    fireEvent.click(screen.getByRole('button', { name: loc.settings.aboutBandcampBtn }));
    await waitFor(() =>
      expect(showMessage).toHaveBeenCalledWith(fmt(loc.notifications.openLinkError, 'no browser'), true),
    );
  });
});
