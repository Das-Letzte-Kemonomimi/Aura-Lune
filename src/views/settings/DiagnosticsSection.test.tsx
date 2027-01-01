import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DiagnosticsSection } from './DiagnosticsSection';
import { getTranslations } from '../../i18n';
import type { LogStatus } from '../../types/diagnostics';

const loc = getTranslations('en');

const mockGetLogStatus = vi.fn<() => Promise<LogStatus>>();
const mockSetVerboseLogging = vi.fn<(enabled: boolean) => Promise<boolean>>();
const mockGetDiagnosticReport = vi.fn<(compact?: boolean) => Promise<string>>();
const mockExportDiagnosticLogs = vi.fn<(path?: string) => Promise<string | null>>();
const mockOpenLogsFolder = vi.fn<() => Promise<string>>();
const mockClearDiagnosticLogs = vi.fn<() => Promise<LogStatus>>();

vi.mock('../../types/diagnostics', () => ({
  getLogStatus: () => mockGetLogStatus(),
  setVerboseLogging: (enabled: boolean) => mockSetVerboseLogging(enabled),
  getDiagnosticReport: (compact?: boolean) => mockGetDiagnosticReport(compact),
  exportDiagnosticLogs: (path?: string) => mockExportDiagnosticLogs(path),
  openLogsFolder: () => mockOpenLogsFolder(),
  clearDiagnosticLogs: () => mockClearDiagnosticLogs(),
}));

const baseStatus: LogStatus = {
  log_dir: '/home/user/.local/share/com.auralune.player/logs',
  total_bytes: 128 * 1024,
  max_total_bytes: 7_602_176,
  session_file_count: 1,
  crash_file_count: 0,
  has_recent_crash: false,
  verbose_enabled: false,
  dropped_count: 0,
};

describe('DiagnosticsSection', () => {
  const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());

  beforeEach(() => {
    mockGetLogStatus.mockResolvedValue(baseStatus);
    mockSetVerboseLogging.mockResolvedValue(true);
    mockGetDiagnosticReport.mockResolvedValue('=== Aura-Lune Diagnostic Report ===');
    mockExportDiagnosticLogs.mockResolvedValue('/home/user/auralune-diagnostics.txt');
    mockOpenLogsFolder.mockResolvedValue('/home/user/.local/share/com.auralune.player/logs');
    mockClearDiagnosticLogs.mockResolvedValue({ ...baseStatus, total_bytes: 0, has_recent_crash: false });
    writeText.mockReset();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('displays usage badge and recent crash notice when present', async () => {
    mockGetLogStatus.mockResolvedValueOnce({ ...baseStatus, has_recent_crash: true, crash_file_count: 1 });
    render(<DiagnosticsSection loc={loc} />);

    expect(await screen.findByText('128 KB / 7.3 MB')).toBeTruthy();
    expect(screen.getByText(loc.settings.diagnostics.recentCrashTitle)).toBeTruthy();
  });

  it('exports, copies summary, opens folder, clears logs, and toggles verbose mode', async () => {
    const showMessage = vi.fn();
    render(<DiagnosticsSection loc={loc} showMessage={showMessage} />);
    await screen.findByText('128 KB / 7.3 MB');

    fireEvent.click(screen.getByRole('button', { name: loc.settings.diagnostics.exportBtn }));
    await waitFor(() => expect(mockExportDiagnosticLogs).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: loc.settings.diagnostics.copyBtn }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('=== Aura-Lune Diagnostic Report ==='));

    fireEvent.click(screen.getByRole('button', { name: loc.settings.diagnostics.openFolderBtn }));
    await waitFor(() => expect(mockOpenLogsFolder).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: loc.settings.diagnostics.clearBtn }));
    await waitFor(() => expect(mockClearDiagnosticLogs).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('switch', { name: loc.settings.diagnostics.verboseTitle }));
    await waitFor(() => expect(mockSetVerboseLogging).toHaveBeenCalledWith(true));
  });

  it('names the switch that failed, not the export', async () => {
    mockSetVerboseLogging.mockRejectedValueOnce(new Error('denied'));
    const showMessage = vi.fn();
    render(<DiagnosticsSection loc={loc} showMessage={showMessage} />);
    await screen.findByText('128 KB / 7.3 MB');
    fireEvent.click(screen.getByRole('switch', { name: loc.settings.diagnostics.verboseTitle }));
    await waitFor(() =>
      expect(showMessage).toHaveBeenCalledWith(`${loc.settings.diagnostics.verboseTitle}: denied`, true),
    );
  });
});
