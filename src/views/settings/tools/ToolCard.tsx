import React from 'react';
import { AlertCircle, Download, RefreshCw, Trash2 } from '../../../components/ui/icons';
import { Badge, Button, Callout, Card, ProgressBar } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import type { ToolStatus } from '../../../types/tools';
import { fmt } from '../../../utils/fmt';
import { DENO_MIN_VERSION_LABEL, toolPrimaryAction, toolSourceLabel, toolSourceTone } from './toolsModel';

export interface ToolCardProps {
  loc: Translations;
  tool: ToolStatus;
  name: string;
  icon: React.ReactNode;
  description: string;
  usedBy: string;
  /** This tool is installing or being removed right now. */
  busy: boolean;
  /** Another tool is busy: actions wait for it. */
  locked: boolean;
  /** Download percentage while installing, `null` before the size is known. */
  percent: number | null;
  onInstall: () => void;
  onRemove: () => void;
}

/** One external tool in Settings → External tools: where it comes from, its version and actions. */
export const ToolCard: React.FC<ToolCardProps> = ({
  loc,
  tool,
  name,
  icon,
  description,
  usedBy,
  busy,
  locked,
  percent,
  onInstall,
  onRemove,
}) => {
  const t = loc.tools;
  const action = toolPrimaryAction(tool);
  const disabled = busy || locked;
  // Only Deno has a minimum version; for yt-dlp this flag means the version was unreadable.
  const tooOld = tool.id === 'deno' && tool.available && !tool.meets_min_version;

  return (
    <Card padding="md" className="flex flex-col gap-3 rounded-2xl" data-testid={`tool-card-${tool.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-line bg-black/35 text-fg">
            {icon}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-fg">{name}</span>
              <Badge tone={toolSourceTone(tool.source)} size="sm">
                {toolSourceLabel(tool.source, loc)}
              </Badge>
              {tool.version && (
                <Badge size="sm" mono>
                  {fmt(t.versionLine, tool.version)}
                </Badge>
              )}
              {tool.update_available && (
                <Badge tone="green" size="sm">
                  {t.updateAvailable}
                </Badge>
              )}
            </div>
            <p className="mt-0.5 text-xs text-fg-secondary">{description}</p>
            <p className="mt-0.5 text-xs text-fg-muted">{fmt(t.usedBy, usedBy)}</p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {tool.has_managed_copy && (
            <Button variant="ghost" size="sm" disabled={disabled} onClick={onRemove}>
              <Trash2 />
              {t.remove}
            </Button>
          )}
          {action && (
            <Button
              variant={action.kind === 'install' && !action.emphasis ? 'tinted' : 'primary'}
              tone="cyan"
              size="sm"
              disabled={disabled}
              onClick={onInstall}
            >
              {action.kind === 'update' ? <RefreshCw /> : <Download />}
              {busy ? t.installing : action.kind === 'update' ? t.update : t.install}
            </Button>
          )}
        </div>
      </div>

      {busy && (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-fg-muted">
            {percent === null ? t.installing : fmt(t.downloading, percent)}
          </span>
          <ProgressBar value={percent ?? 0} size="sm" label={t.installing} />
        </div>
      )}

      {tooOld && (
        <Callout tone="amber" icon={<AlertCircle size={15} />}>
          {fmt(t.tooOld, DENO_MIN_VERSION_LABEL)}
        </Callout>
      )}

      {!tooOld && tool.source === 'system' && !tool.has_managed_copy && (
        <p className="text-xs text-fg-muted">{t.systemHint}</p>
      )}

      {tool.executable_path && (
        <p className="truncate text-xs text-fg-muted" title={tool.executable_path}>
          {t.pathLabel}: <span className="font-mono">{tool.executable_path}</span>
        </p>
      )}
    </Card>
  );
};
