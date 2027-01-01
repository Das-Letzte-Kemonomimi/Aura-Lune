import { useId, useMemo, useState } from 'react';
import { ChevronDown, Sparkles, Tag } from '../../components/ui/icons';
import { Badge, PageHeader } from '../../components/ui';
import { type Language, type Translations, getTranslations } from '../../i18n';
import { cn } from '../../utils/cn';
import { fmt } from '../../utils/fmt';
import { releaseEntries } from './changelogData';
import { groupByMajor, visibleEntries, type MajorGroup, type ReleaseEntry } from './changelogModel';
import { ReleaseRow } from './ReleaseRow';

export interface ChangelogViewProps {
  currentLang: Language;
  /** Build channel (`"dev"` or `"stable"`). Defaults from `__APP_VERSION__`. */
  channel?: string;
}

interface MajorSectionProps {
  group: MajorGroup;
  defaultOpen: boolean;
  loc: Translations['changelog'];
  renderRow: (entry: ReleaseEntry) => React.ReactNode;
}

/** The releases of an earlier major version under a heading that folds them away. */
function MajorSection({ group, defaultOpen, loc, renderRow }: MajorSectionProps) {
  const listId = useId();
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="flex flex-col gap-2" data-stationary>
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((prev) => !prev)}
          className="flex w-full items-center gap-3 rounded-xl px-4 py-2 text-left text-sm font-bold text-fg-secondary hover:bg-white/8"
        >
          <ChevronDown
            className={cn('size-4 shrink-0 text-fg-muted transition-transform', !open && '-rotate-90')}
          />
          {fmt(loc.majorVersion, group.major)}
          <span className="text-xs font-normal text-fg-muted">{group.entries.length}</span>
        </button>
      </h3>
      <div id={listId} hidden={!open} className={cn(open && 'flex flex-col gap-2')}>
        {open && group.entries.map(renderRow)}
      </div>
    </section>
  );
}

/** Release history: the newest entry open, earlier ones as single lines grouped by major version. */
export const ChangelogView: React.FC<ChangelogViewProps> = ({ currentLang, channel }) => {
  const loc = getTranslations(currentLang).changelog;
  const effectiveChannel = channel ?? (__APP_VERSION__.includes('-dev') ? 'dev' : 'stable');
  const entries = useMemo(() => visibleEntries(releaseEntries, effectiveChannel), [effectiveChannel]);
  const groups = useMemo(() => groupByMajor(entries), [entries]);
  const newest = entries.at(0);
  const latest = entries.find((entry) => !entry.unreleased);

  const renderRow = (entry: ReleaseEntry) => (
    <ReleaseRow
      key={entry.version}
      entry={entry}
      latest={entry === latest}
      defaultOpen={entry === newest}
      language={currentLang}
      loc={loc}
    />
  );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        icon={<Sparkles />}
        title={loc.title}
        description={loc.subtitle}
        actions={
          newest && (
            <Badge tone={newest.unreleased ? 'cyan' : 'purple'} mono className="font-bold">
              <Tag size={12} /> v{newest.version}
            </Badge>
          )
        }
      />
      <div className="flex flex-col gap-2">{groups.at(0)?.entries.map(renderRow)}</div>
      {groups.slice(1).map((group, idx) => (
        <MajorSection key={group.major} group={group} defaultOpen={idx === 0} loc={loc} renderRow={renderRow} />
      ))}
    </div>
  );
};
