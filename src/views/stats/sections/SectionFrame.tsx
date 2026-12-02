import React from 'react';
import { Card, SectionHeader, type Tone } from '../../../components/ui';
import { cn } from '../../../utils/cn';

export interface SectionFrameProps {
  icon: React.ReactNode;
  tone: Tone;
  title: string;
  /** Controls or a note on the right of the heading. */
  aside?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

/** A dashboard panel: tinted heading with an optional right-hand note, then the content. */
export function SectionFrame({ icon, tone, title, aside, className, children }: SectionFrameProps) {
  return (
    <Card variant="panel" padding="none" className={cn('px-5.5 py-5', className)}>
      <SectionHeader as="h3" className="mb-3.5" icon={icon} tone={tone} title={title} actions={aside} />
      {children}
    </Card>
  );
}

/** A quiet line for a panel whose data is missing. */
export const PanelHint = ({ children }: { children: React.ReactNode }) => (
  <p className="py-4 text-center text-ui text-fg-muted">{children}</p>
);

/** A labelled figure inside a panel. */
export function Figure({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="min-w-0">
      <span className="block truncate text-xs font-semibold text-fg-muted">{label}</span>
      <span className="block text-lg font-extrabold text-fg wrap-break-word">{value}</span>
      {hint && <span className="block truncate text-xxs text-fg-muted">{hint}</span>}
    </div>
  );
}
