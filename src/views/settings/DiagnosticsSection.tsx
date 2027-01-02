import React, { useEffect, useState } from 'react';
import { errorMessage } from '../../api/ipc';
import { AlertTriangle, Check, Copy, Download, FileText, FolderOpen, Terminal, Trash2 } from '../../components/ui/icons';
import { Button, Callout, SettingRow, SettingsGroup } from '../../components/ui';
import { useRunningAction } from '../../hooks/useRunningAction';
import type { Translations } from '../../i18n';
import {
  clearDiagnosticLogs,
  exportDiagnosticLogs,
  getDiagnosticReport,
  getLogStatus,
  openLogsFolder,
  setVerboseLogging,
  type LogStatus,
} from '../../types/diagnostics';
import { formatBytes } from '../../utils/fileSizeFormat';
import { ToggleRow } from './ToggleRow';

export interface DiagnosticsSectionProps {
  loc: Translations;
  showMessage?: (msg: string, isError?: boolean) => void;
}

type DiagnosticsAction = 'export' | 'copy' | 'folder' | 'clear' | 'verbose';

/** Crash & diagnostic log controls mounted under Settings → About. */
export const DiagnosticsSection: React.FC<DiagnosticsSectionProps> = ({ loc, showMessage }) => {
  const t = loc.settings.diagnostics;
  const [status, setStatus] = useState<LogStatus | null>(null);
  const { run, buttonState } = useRunningAction<DiagnosticsAction>();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    // The status stays empty outside Tauri.
    getLogStatus().then(setStatus, () => {});
  }, []);

  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(id);
  }, [copied]);

  /** Runs one action at a time; `action` returns the message to show. */
  const attempt = (name: DiagnosticsAction, errorText: string, action: () => Promise<string | null>) =>
    run(name, async () => {
      try {
        const message = await action();
        if (message) showMessage?.(message, false);
      } catch (e: unknown) {
        showMessage?.(`${errorText}: ${errorMessage(e)}`, true);
      }
    });

  const exportLogs = () =>
    attempt('export', t.exportError, async () => {
      const savedPath = await exportDiagnosticLogs();
      getLogStatus().then(setStatus, () => {});
      return savedPath ? t.exportSuccess.replace('{{path}}', () => savedPath) : null;
    });

  const copyReport = () =>
    attempt('copy', t.copyError, async () => {
      await navigator.clipboard.writeText(await getDiagnosticReport(true));
      setCopied(true);
      return t.copySuccess;
    });

  const openFolder = () =>
    attempt('folder', t.openFolderError, async () => {
      await openLogsFolder();
      return null;
    });

  const clearLogs = () =>
    attempt('clear', t.clearError, async () => {
      setStatus(await clearDiagnosticLogs());
      return t.clearSuccess;
    });

  const toggleVerbose = (enabled: boolean) =>
    attempt('verbose', t.verboseTitle, async () => {
      const isVerbose = await setVerboseLogging(enabled);
      setStatus((prev) => prev && { ...prev, verbose_enabled: isVerbose });
      return isVerbose ? t.verboseEnabled : t.verboseDisabled;
    });

  return (
    <SettingsGroup label={t.groupTitle}>
      {status?.has_recent_crash && (
        <Callout tone="amber" icon={<AlertTriangle />} title={t.recentCrashTitle} className="m-3">
          <p className="text-xs leading-normal text-fg-muted">{t.recentCrashDesc}</p>
        </Callout>
      )}

      <SettingRow
        compact
        icon={<FileText size={20} />}
        title={t.reportTitle}
        control={
          status && (
            <span className="font-mono text-xs text-fg-muted">
              {t.usage
                .replace('{{used}}', formatBytes(status.total_bytes))
                .replace('{{max}}', formatBytes(status.max_total_bytes))}
            </span>
          )
        }
        description={
          <>
            {t.description}
            <span className="mt-1 block">{t.privacyNote}</span>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => void exportLogs()} {...buttonState('export')}>
            <Download />
            {t.exportBtn}
          </Button>
          <Button
            size="sm"
            variant={copied ? 'tinted' : 'secondary'}
            tone="green"
            onClick={() => void copyReport()}
            {...buttonState('copy')}
          >
            {copied ? <Check /> : <Copy />}
            {t.copyBtn}
          </Button>
          <span role="status" className="sr-only">
            {copied && t.copiedBtn}
          </span>
          <Button size="sm" variant="ghost" onClick={() => void openFolder()} {...buttonState('folder')}>
            <FolderOpen />
            {t.openFolderBtn}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void clearLogs()} {...buttonState('clear')}>
            <Trash2 />
            {t.clearBtn}
          </Button>
        </div>
      </SettingRow>

      <ToggleRow
        icon={<Terminal size={20} />}
        title={t.verboseTitle}
        description={t.verboseDesc}
        checked={status?.verbose_enabled ?? false}
        disabled={status === null || buttonState('verbose').disabled}
        onChange={(checked) => void toggleVerbose(checked)}
      />
    </SettingsGroup>
  );
};
