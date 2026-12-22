import React, { useCallback, useEffect, useState } from 'react';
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
import { ToggleRow } from './ToggleRow';

export interface DiagnosticsSectionProps {
  loc: Translations;
  showMessage?: (msg: string, isError?: boolean) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

function formatUsage(tpl: string, used: string, max: string): string {
  return tpl.replace('{{used}}', used).replace('{{max}}', max);
}

/** Crash & diagnostic log controls mounted under Settings → About. */
export const DiagnosticsSection: React.FC<DiagnosticsSectionProps> = ({ loc, showMessage }) => {
  const t = loc.settings.diagnostics;
  const [status, setStatus] = useState<LogStatus | null>(null);
  const [busyAction, setBusyAction] = useState<'export' | 'copy' | 'open' | 'clear' | 'verbose' | null>(null);
  const [copied, setCopied] = useState(false);

  const refreshStatus = useCallback(async () => {
    try {
      const next = await getLogStatus();
      setStatus(next);
    } catch {
      // Ignore outside Tauri or if unavailable.
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(id);
  }, [copied]);

  const handleExport = async () => {
    setBusyAction('export');
    try {
      const savedPath = await exportDiagnosticLogs();
      if (savedPath) {
        showMessage?.(t.exportSuccess.replace('{{path}}', savedPath), false);
      }
      await refreshStatus();
    } catch (e: unknown) {
      showMessage?.(`${t.exportError}: ${errorMessage(e)}`, true);
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopy = async () => {
    setBusyAction('copy');
    try {
      const report = await getDiagnosticReport(true);
      await navigator.clipboard.writeText(report);
      setCopied(true);
      showMessage?.(t.copySuccess, false);
    } catch (e: unknown) {
      showMessage?.(`${t.copyError}: ${errorMessage(e)}`, true);
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenFolder = async () => {
    setBusyAction('open');
    try {
      await openLogsFolder();
    } catch (e: unknown) {
      showMessage?.(`${t.openFolderError}: ${errorMessage(e)}`, true);
    } finally {
      setBusyAction(null);
    }
  };

  const handleClear = async () => {
    setBusyAction('clear');
    try {
      const next = await clearDiagnosticLogs();
      setStatus(next);
      showMessage?.(t.clearSuccess, false);
    } catch (e: unknown) {
      showMessage?.(`${t.clearError}: ${errorMessage(e)}`, true);
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleVerbose = async (enabled: boolean) => {
    setBusyAction('verbose');
    try {
      const nextEnabled = await setVerboseLogging(enabled);
      setStatus((prev) => (prev ? { ...prev, verbose_enabled: nextEnabled } : prev));
      showMessage?.(nextEnabled ? t.verboseEnabled : t.verboseDisabled, false);
    } catch (e: unknown) {
      showMessage?.(`${t.exportError}: ${errorMessage(e)}`, true);
    } finally {
      setBusyAction(null);
    }
  };

  const usageLabel = status
    ? formatUsage(t.usage, formatBytes(status.total_bytes), formatBytes(status.max_total_bytes))
    : null;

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
            {usageLabel && <Badge mono>{usageLabel}</Badge>}
          </span>
        }
        description={
          <>
            {t.description}
            <span className="mt-1 block text-xs text-fg-muted">{t.privacyNote}</span>
          </>
        }
        control={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button size="sm" variant="primary" disabled={busyAction !== null} onClick={() => void handleExport()}>
              <Download />
              {t.exportBtn}
            </Button>
            <Button size="sm" disabled={busyAction !== null} onClick={() => void handleCopy()}>
              {copied ? <Check /> : <Copy />}
              {copied ? t.copiedBtn : t.copyBtn}
            </Button>
            <Button size="sm" variant="ghost" disabled={busyAction !== null} onClick={() => void handleOpenFolder()}>
              <FolderOpen />
              {t.openFolderBtn}
            </Button>
            <Button size="sm" variant="ghost" disabled={busyAction !== null} onClick={() => void handleClear()}>
              <Trash2 />
              {t.clearBtn}
            </Button>
          </div>
        }
      />

      <ToggleRow
        icon={<Terminal size={18} />}
        title={t.verboseTitle}
        description={t.verboseDesc}
        checked={status?.verbose_enabled ?? false}
        disabled={busyAction !== null || status === null}
        onChange={(checked) => void handleToggleVerbose(checked)}
      />
    </SettingsGroup>
  );
};
