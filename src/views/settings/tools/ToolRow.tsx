import React from 'react';
import { AlertCircle, Download, RefreshCw, Trash2 } from '../../../components/ui/icons';
import { Badge, Button, Callout, IconTile, ProgressBar } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import type { ToolStatus } from '../../../types/tools';
import { fmt } from '../../../utils/fmt';
import { TOOL_MIN_VERSIONS, toolAction, toolSourceLabel } from './toolsModel';

export interface ToolRowProps {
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
export const ToolRow: React.FC<ToolRowProps> = ({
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
  const action = toolAction(tool);
  const tooOld = tool.available && !tool.meets_min_version;
  const facts = tool.available && [toolSourceLabel(tool.source, loc), tool.version && fmt(t.versionLine, tool.version)];

  return (
    <div className="flex flex-col gap-3 px-4 py-3" data-testid={`tool-${tool.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <IconTile size="sm" tone="neutral">
            {icon}
          </IconTile>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-ui font-semibold text-fg">{name}</span>
              {!tool.available && <Badge tone="amber">{t.sourceMissing}</Badge>}
              {tool.update_available && <Badge tone="green">{t.updateAvailable}</Badge>}
            </div>
            <p className="mt-0.5 text-xs text-fg-secondary">{description}</p>
            <p className="mt-0.5 text-xs text-fg-muted">{fmt(t.usedBy, usedBy)}</p>
            {facts && <p className="mt-0.5 text-xs text-fg-muted">{facts.filter(Boolean).join(' · ')}</p>}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {tool.has_managed_copy && (
            <Button variant="ghost" size="sm" disabled={busy || locked} onClick={onRemove}>
              <Trash2 />
              {t.remove}
            </Button>
          )}
          {action && (
            <Button size="sm" busy={busy} disabled={locked} onClick={onInstall}>
              {action === 'update' ? <RefreshCw /> : <Download />}
              {action === 'update' ? t.update : t.install}
            </Button>
          )}
        </div>
      </div>

      {busy && (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-fg-muted tabular-nums">
            {percent === null ? t.installing : fmt(t.downloading, percent)}
          </span>
          <ProgressBar value={percent} size="sm" label={t.installing} />
        </div>
      )}

      {tooOld && (
        <Callout tone="amber" icon={<AlertCircle />}>
          {fmt(t.tooOld, TOOL_MIN_VERSIONS[tool.id])}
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
    </div>
  );
};
