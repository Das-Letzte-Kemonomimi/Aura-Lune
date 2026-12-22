import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AboutSettingsView } from './AboutSettingsView';
import { getTranslations } from '../../i18n';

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

const renderAbout = (onOpenHealthCheck = vi.fn()) =>
  render(
    <AboutSettingsView
      appIconStyle="classic"
      appVersion="1.2.3"
      buildInfo={null}
      language="en"
      loc={loc}
      onOpenHealthCheck={onOpenHealthCheck}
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
});
