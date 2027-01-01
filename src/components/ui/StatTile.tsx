import type React from 'react';
import { Card } from './Card';
import { IconTile } from './IconTile';

interface StatTileProps {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  /** A smaller line under the value. */
  hint?: string;
}

/** One key figure inside a dialog: an icon tile, a label, the value and an optional hint. */
export function StatTile({ icon, label, value, hint }: StatTileProps) {
  return (
    <Card padding="none" className="flex items-center gap-3 px-3.5 py-3">
      <IconTile tone="neutral" size="sm">
        {icon}
      </IconTile>
      <div className="min-w-0 flex-1">
        <span className="block truncate text-xs font-semibold text-fg-muted">{label}</span>
        <div className="mt-0.5 text-md font-extrabold text-fg wrap-break-word tabular-nums">{value}</div>
        {hint && <span className="mt-0.5 block text-xxs text-fg-muted">{hint}</span>}
      </div>
    </Card>
  );
}
