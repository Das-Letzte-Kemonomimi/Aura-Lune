import type React from 'react';
import { Badge, IconTile } from '../../../components/ui';

interface CatalogSectionHeaderProps {
  icon: React.ReactNode;
  title: string;
  /** Number of items in the section, shown as a pill; "54+" while more follow. */
  count?: number | string;
  actions?: React.ReactNode;
}

/** Heading of a block of streaming results: icon tile, title, count and actions. */
export function CatalogSectionHeader({ icon, title, count, actions }: CatalogSectionHeaderProps) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <IconTile size="sm" tone="neutral">
        {icon}
      </IconTile>
      <h3 className="min-w-0 truncate text-md font-bold text-fg">{title}</h3>
      {count !== undefined && (
        <Badge shape="pill" mono>
          {count}
        </Badge>
      )}
      {actions && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}
