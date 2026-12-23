import type React from 'react';
import { useCallback, useState } from 'react';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { Card, IconButton, Popover } from '../../ui';
import { Info } from '../../ui/icons';
import type { ReportGroup, ReportRow } from './audioReportModel';

type Texts = Translations['audioReport'];

/** The info button of a value and the explanation it opens. */
export function InfoTip({ label, text, t }: { label: string; text: string; t: Texts }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const name = fmt(t.explain, label);
  return (
    <Popover
      open={open}
      onClose={close}
      role="dialog"
      label={label}
      fixed
      className="w-72 max-w-[80vw] p-3"
      rootClassName="align-middle"
      trigger={
        <IconButton size="xs" label={name} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <Info />
        </IconButton>
      }
    >
      <p className="font-sans text-ui font-normal text-fg-secondary">{text}</p>
    </Popover>
  );
}

/** One measured value: its name, an explanation on request, and the number. */
export function ReportValue({ label, value, detail, info, warn, t }: ReportRow & { t: Texts }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="flex min-h-6 min-w-0 items-center gap-1 text-ui text-fg-secondary">
        <span>{label}</span>
        {info && <InfoTip label={label} text={info} t={t} />}
      </dt>
      <dd className={cn('text-right font-mono text-xs leading-6 tabular-nums', warn ? 'text-accent-amber' : 'text-fg')}>
        <span className="whitespace-nowrap">{value}</span>
        {detail && <span className="block text-xxs leading-snug text-fg-muted">{detail}</span>}
      </dd>
    </div>
  );
}

/** A titled list of values. */
export function ReportGroupCard({ group, t, children }: { group: ReportGroup; t: Texts; children?: React.ReactNode }) {
  return (
    <Card padding="sm">
      <h3 className="mb-2 text-ui font-bold text-fg">{group.title}</h3>
      <dl className="flex flex-col gap-1">
        {group.rows.map((row) => (
          <ReportValue key={row.label} {...row} t={t} />
        ))}
      </dl>
      {children}
    </Card>
  );
}
