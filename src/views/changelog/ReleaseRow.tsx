import { useEffect, useId, useState } from 'react';
import { ChevronDown } from '../../components/ui/icons';
import { Badge, Callout, Card } from '../../components/ui';
import type { Language, Translations } from '../../i18n';
import { cn } from '../../utils/cn';
import { intlLocale } from '../stats/statsFormat';
import { loadReleaseNotes } from './changelogData';
import { NOTE_SECTIONS, type ReleaseEntry, type ReleaseNotes } from './changelogModel';

function formatDate(date: string, language: Language): string {
  return new Intl.DateTimeFormat(intlLocale(language), { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  );
}

export interface ReleaseRowProps {
  entry: ReleaseEntry;
  /** Marks the newest shipped release. */
  latest: boolean;
  defaultOpen: boolean;
  language: Language;
  loc: Translations['changelog'];
}

/** One release: a single line that opens to its notes, which load the first time. */
export function ReleaseRow({ entry, latest, defaultOpen, language, loc }: ReleaseRowProps) {
  const panelId = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [notes, setNotes] = useState<ReleaseNotes | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open || notes) return;
    let active = true;
    loadReleaseNotes(entry).then(
      (loaded) => active && setNotes(loaded),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [open, notes, entry]);

  const toggle = () => {
    // Opening again after a failure tries once more.
    setFailed(false);
    setOpen((prev) => !prev);
  };

  const counts = NOTE_SECTIONS.filter((section) => entry.counts[section] > 0)
    .map((section) => `${loc[section]} ${entry.counts[section]}`)
    .join(' · ');

  return (
    <Card padding="none" highlight={entry.unreleased && 'cyan'} data-stationary>
      <h4>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={toggle}
          className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left hover:bg-white/8"
        >
          <ChevronDown
            className={cn('size-4 shrink-0 text-fg-muted transition-transform', !open && '-rotate-90')}
          />
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono text-sm font-bold text-fg">v{entry.version}</span>
            {entry.codename && <span className="text-sm font-semibold text-fg">{entry.codename}</span>}
            {entry.unreleased && <Badge tone="cyan" size="xs">{loc.devBadge}</Badge>}
            {latest && <Badge tone="green" size="xs">{loc.latestBadge}</Badge>}
            <span className="text-xs text-fg-muted">{counts}</span>
          </span>
          {entry.date && (
            <time dateTime={entry.date} className="shrink-0 text-xs text-fg-muted">
              {formatDate(entry.date, language)}
            </time>
          )}
        </button>
      </h4>

      <div id={panelId} hidden={!open} className="px-4 pt-2 pb-4 pl-11">
        {failed && <Callout tone="danger">{loc.loadError}</Callout>}
        {notes && (
          <div className="flex flex-col gap-4">
            {NOTE_SECTIONS.map((section) => {
              const items = notes[section];
              if (!items || items.length === 0) return null;
              return (
                <section key={section}>
                  <h5 className="mb-2 text-ui font-bold text-fg-secondary">{loc[section]}</h5>
                  <ul className="flex list-disc flex-col gap-2 pl-4.5 text-ui leading-normal text-fg">
                    {items.map((note) => (
                      // Notes exist in Polish and English only; every other language reads English.
                      <li key={note.en}>{language === 'pl' ? note.pl : note.en}</li>
                    ))}
                  </ul>
                </section>
              );
            })}
            {entry.author && <p className="text-xs text-fg-muted">{entry.author}</p>}
          </div>
        )}
      </div>
    </Card>
  );
}
