import type React from 'react';
import { Badge, IconTile, type Tone } from '../../../components/ui';

interface CatalogSectionHeaderProps {
  icon: React.ReactNode;
  tone: Tone;
  title: string;
  /** Number of items in the section, shown as a pill. */
  count?: number;
  actions?: React.ReactNode;
}

/** Heading of a block of streaming results: tinted icon, large title and a rule fading out. */
export function CatalogSectionHeader({ icon, tone, title, count, actions }: CatalogSectionHeaderProps) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <IconTile tone={tone} outlined>
        {icon}
      </IconTile>
      <h3 className="min-w-0 truncate text-lg font-extrabold tracking-tight text-fg">{title}</h3>
      {count !== undefined && (
        <Badge tone={tone} shape="pill" mono>
          {count}
        </Badge>
      )}
      <span aria-hidden="true" className="h-px min-w-6 flex-1 bg-linear-to-r from-line-accent to-transparent" />
      {actions}
    </div>
  );
}
