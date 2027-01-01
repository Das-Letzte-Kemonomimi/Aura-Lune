import type React from 'react';
import { cn } from '../../../utils/cn';
import { Card, Skeleton } from '../../ui';
import { TRACK_ROW_WIDTHS } from './constants';

/**
 * The frame of a loading outline. Its label tells a screen reader what is loading; without one the
 * outline is a part of another that already says so.
 */
export function LoadingStatus({ label, className, children, ...props }: React.ComponentProps<'div'> & { label?: string }) {
  return (
    <div
      {...(label && { role: 'status', 'aria-busy': true, 'aria-label': label })}
      className={cn('flex flex-col gap-5', label && 'motion-safe:animate-fade-in', className)}
      {...props}
    >
      {label && <span className="sr-only">{label}</span>}
      {children}
    </div>
  );
}

/** One placeholder for each class string. */
export function Blocks({ of }: { of: readonly string[] }) {
  return of.map((className, index) => <Skeleton key={index} className={className} />);
}

interface RowSkeletonProps {
  /** Before the lines: a number, a cover. */
  lead?: readonly string[];
  /** The lines of text, one below the other. */
  lines: readonly string[];
  /** After the lines: a length, a button. */
  tail?: readonly string[];
  className?: string;
}

export function RowSkeleton({ lead = [], lines, tail = [], className }: RowSkeletonProps) {
  return (
    <div className={cn('flex items-center gap-3', className)}>
      <Blocks of={lead} />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <Blocks of={lines} />
      </div>
      <Blocks of={tail} />
    </div>
  );
}

/** A panel with its parts in a column. */
export function PanelSkeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return <Card variant="panel" className={cn('flex flex-col gap-4', className)} {...props} />;
}

/** `SectionHeader` while it loads, with any controls at its right end. */
export function SectionHeaderSkeleton({ actions }: { actions?: readonly string[] }) {
  return <RowSkeleton lead={['size-9 shrink-0 rounded-lg']} lines={['h-4.5 w-40 rounded-md']} tail={actions} />;
}

interface ViewSkeletonProps {
  label: string;
  /** The buttons of the page header. */
  actions?: readonly string[];
  /** What the header panel holds below the heading: a toolbar, tabs. */
  toolbar?: React.ReactNode;
  children?: React.ReactNode;
}

/** A whole view, spaced like `ViewPage`: the panel with its heading and buttons, then the rest. */
export function ViewSkeleton({ label, actions, toolbar, children }: ViewSkeletonProps) {
  return (
    <LoadingStatus label={label} className="pb-6">
      <PanelSkeleton className="gap-3">
        <RowSkeleton
          lead={['size-10 shrink-0 rounded-xl']}
          lines={['h-5 w-44 rounded-md', 'h-3.5 w-64 max-w-full rounded-md']}
          tail={actions}
        />
        {toolbar}
      </PanelSkeleton>
      {children}
    </LoadingStatus>
  );
}

/** The shared track table (`components/track-table`) while it loads: header band and borderless rows. */
export function TrackTableSkeleton({ rows = TRACK_ROW_WIDTHS.length }: { rows?: number }) {
  return (
    <div className="track-table">
      <div className="track-band flex h-9 items-center gap-3 border-y border-line">
        <Blocks of={['size-4 rounded-md', 'h-3 w-16 rounded-md']} />
      </div>
      <div className="flex flex-col pt-1.5">
        {TRACK_ROW_WIDTHS.slice(0, rows).map((row, index) => (
          <RowSkeleton
            key={index}
            className="h-11.5 px-1.5"
            lead={['h-4 w-6 rounded-md', 'size-9 shrink-0 rounded-lg']}
            lines={[`h-3.5 rounded-md ${row.title}`, `h-3 rounded-md ${row.artist}`]}
            tail={[
              `hidden h-3.5 rounded-md md:block ${row.album}`,
              'hidden h-5 w-14 rounded-md sm:block',
              'h-4 w-11 rounded-md',
            ]}
          />
        ))}
      </div>
    </div>
  );
}
