import React, { useEffect, useState } from 'react';
import { errorMessage } from '../../api/ipc';
import { AlertTriangle, Check, Copy, Download, FileText, FolderOpen, Terminal, Trash2 } from '../../components/ui/icons';
import { Badge, Button, Callout, SettingRow, SettingsGroup } from '../../components/ui';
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

/** Crash & diagnostic log controls mounted under Settings → About. */
export const DiagnosticsSection: React.FC<DiagnosticsSectionProps> = ({ loc, showMessage }) => {
  const t = loc.settings.diagnostics;
  const [status, setStatus] = useState<LogStatus | null>(null);
  const [isBusy, setIsBusy] = useState(false);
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
  const run = async (errorText: string, action: () => Promise<string | null>) => {
    setIsBusy(true);
    try {
      const message = await action();
      if (message) showMessage?.(message, false);
    } catch (e: unknown) {
      showMessage?.(`${errorText}: ${errorMessage(e)}`, true);
    } finally {
      setIsBusy(false);
    }
  };

  const exportLogs = () =>
    run(t.exportError, async () => {
      const savedPath = await exportDiagnosticLogs();
      getLogStatus().then(setStatus, () => {});
      return savedPath ? t.exportSuccess.replace('{{path}}', () => savedPath) : null;
    });

  const copyReport = () =>
    run(t.copyError, async () => {
      await navigator.clipboard.writeText(await getDiagnosticReport(true));
      setCopied(true);
      return t.copySuccess;
    });

  const openFolder = () =>
    run(t.openFolderError, async () => {
      await openLogsFolder();
      return null;
    });

  const clearLogs = () =>
    run(t.clearError, async () => {
      setStatus(await clearDiagnosticLogs());
      return t.clearSuccess;
    });

  const toggleVerbose = (enabled: boolean) =>
    run(t.verboseTitle, async () => {
      const isVerbose = await setVerboseLogging(enabled);
      setStatus((prev) => prev && { ...prev, verbose_enabled: isVerbose });
      return isVerbose ? t.verboseEnabled : t.verboseDisabled;
    });

  return (
    <SettingsGroup label={t.groupTitle}>
      {status?.has_recent_crash && (
        <Callout tone="amber" icon={<AlertTriangle size={18} />}>
          <h4 className="mb-0.5 text-sm font-extrabold text-accent-amber">{t.recentCrashTitle}</h4>
          <p className="text-xs leading-normal text-fg-muted">{t.recentCrashDesc}</p>
        </Callout>
      )}

      <SettingRow
        compact
        icon={<FileText size={18} />}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {t.groupTitle}
            {status && (
              <Badge mono>
                {t.usage
                  .replace('{{used}}', formatBytes(status.total_bytes))
                  .replace('{{max}}', formatBytes(status.max_total_bytes))}
              </Badge>
            )}
          </span>
        }
        description={
          <>
            {t.description}
            <span className="mt-1 block text-xs text-fg-muted">{t.privacyNote}</span>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={isBusy} onClick={() => void exportLogs()}>
            <Download />
            {t.exportBtn}
          </Button>
          <Button size="sm" disabled={isBusy} onClick={() => void copyReport()}>
            {copied ? <Check /> : <Copy />}
            {copied ? t.copiedBtn : t.copyBtn}
          </Button>
          <Button size="sm" variant="ghost" disabled={isBusy} onClick={() => void openFolder()}>
            <FolderOpen />
            {t.openFolderBtn}
          </Button>
          <Button size="sm" variant="ghost" disabled={isBusy} onClick={() => void clearLogs()}>
            <Trash2 />
            {t.clearBtn}
          </Button>
        </div>
      </SettingRow>

      <ToggleRow
        icon={<Terminal size={18} />}
        title={t.verboseTitle}
        description={t.verboseDesc}
        checked={status?.verbose_enabled ?? false}
        disabled={isBusy || status === null}
        onChange={(checked) => void toggleVerbose(checked)}
      />
    </SettingsGroup>
  );
};
