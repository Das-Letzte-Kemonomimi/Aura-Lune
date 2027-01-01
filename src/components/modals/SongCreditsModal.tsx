import { useId, useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, Play, RefreshCw, Search, Users } from '../ui/icons';
import type { Translations } from '../../i18n';
import type { TrackRecord } from '../../types/library';
import type { CreditedPerson, SongConnection } from '../../types/credits';
import { useSongCredits } from '../../hooks/useSongCredits';
import { useTracksById } from '../../hooks/useTracksById';
import { cn } from '../../utils/cn';
import { fmt } from '../../utils/fmt';
import {
  Badge,
  Button,
  Callout,
  Card,
  CardOpenButton,
  EmptyState,
  LoadingBlock,
  ModalBody,
  ModalHeader,
  ModalShell,
} from '../ui';
import { connectionLabel, connectionsByKind, peopleByRole, roleLabel } from './songCreditsModel';

interface SongCreditsModalProps {
  track: TrackRecord;
  loc: Translations;
  onPlay: (track: TrackRecord) => void;
  onClose: () => void;
}

interface RowProps {
  loc: Translations;
  byId: ReadonlyMap<number, TrackRecord>;
  onPlay: (track: TrackRecord) => void;
}

/** A row that plays a library track wherever it is clicked; its parent holds the text. */
const PLAY_ROW = 'relative -mx-2 flex items-center justify-between gap-2 rounded-lg px-2 py-1 hover:bg-surface-hover';

const PlayMark = () => <Play size={14} aria-hidden="true" className="shrink-0 text-fg-muted" />;

/** A person, with the other library tracks they are on folded underneath. */
function PersonRow({ person, byId, loc, onPlay }: RowProps & { person: CreditedPerson }) {
  const [open, setOpen] = useState(false);
  const linked = person.track_ids.flatMap((id) => byId.get(id) ?? []);
  return (
    <li className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-fg">
          {person.name}
          {person.details.length > 0 && <span className="text-fg-muted"> · {person.details.join(', ')}</span>}
        </span>
        {linked.length > 0 && (
          <Button variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen((prev) => !prev)}>
            {fmt(loc.credits.inLibraryCount, linked.length)}
            {open ? <ChevronUp /> : <ChevronDown />}
          </Button>
        )}
      </div>
      {open && (
        <ul className="flex flex-col gap-0.5 border-l border-line pl-3">
          {linked.map((track) => (
            <li key={track.id} data-stationary className={cn(PLAY_ROW, 'mx-0')}>
              <CardOpenButton label={fmt(loc.credits.playTitle, track.title)} onClick={() => onPlay(track)} />
              <span className="truncate text-xs text-fg-secondary">
                {track.title} <span className="text-fg-muted">— {track.artist}</span>
              </span>
              <PlayMark />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function ConnectionRow({ connection, byId, loc, onPlay }: RowProps & { connection: SongConnection }) {
  const owned = connection.track_ids.map((id) => byId.get(id)).find((track) => track !== undefined);
  return (
    <li data-stationary={owned ? true : undefined} className={owned && PLAY_ROW}>
      {owned && <CardOpenButton label={fmt(loc.credits.playTitle, owned.title)} onClick={() => onPlay(owned)} />}
      <span className="block min-w-0 truncate text-sm text-fg" title={`${connection.title} — ${connection.artist}`}>
        {connection.title} <span className="text-fg-muted">— {connection.artist}</span>
      </span>
      {owned && <PlayMark />}
    </li>
  );
}

export function SongCreditsModal({ track, loc, onPlay, onClose }: SongCreditsModalProps) {
  const titleId = useId();
  const { loading, credits, error, lookUpAgain } = useSongCredits(track.id);
  // The library tracks of the people and connected songs, to name and play them.
  const linkedIds = useMemo(
    () => [...(credits?.people ?? []), ...(credits?.connections ?? [])].flatMap((entry) => entry.track_ids),
    [credits],
  );
  const byId = useTracksById(linkedIds);
  const rowProps = { byId, loc, onPlay };
  const empty = credits?.people.length === 0 && credits.connections.length === 0;

  return (
    <ModalShell onClose={onClose} layer="studio" size="lg" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.credits.title}
        subtitle={`${track.title} — ${track.artist}`}
        icon={<Users size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
        actions={
          <Button size="sm" busy={loading} onClick={lookUpAgain}>
            <RefreshCw />
            {loc.credits.lookUpAgain}
          </Button>
        }
      />

      <ModalBody>
        {loading && <LoadingBlock label={loc.credits.loading} />}
        {error !== null && (
          <Callout tone="danger" icon={<AlertTriangle />} title={loc.credits.loadError}>
            {error}
          </Callout>
        )}
        {credits?.found === false && (
          <EmptyState icon={<Search />} title={loc.credits.notFound} description={loc.credits.notFoundHint} />
        )}
        {credits?.found && empty && <EmptyState icon={<Users />} title={loc.credits.empty} />}

        {credits?.is_cover && <Badge className="self-start">{loc.credits.coverBadge}</Badge>}

        {credits && credits.people.length > 0 && (
          <Card padding="sm" className="flex flex-col gap-3">
            {peopleByRole(credits.people).map((group) => (
              <section key={group.key} className="flex flex-col gap-1">
                <h3 className="label-caps">{roleLabel(group.key, loc)}</h3>
                <ul className="flex flex-col gap-1">
                  {group.items.map((person) => (
                    <PersonRow key={person.name} person={person} {...rowProps} />
                  ))}
                </ul>
              </section>
            ))}
          </Card>
        )}

        {credits && credits.connections.length > 0 && (
          <Card padding="sm" className="flex flex-col gap-3">
            {connectionsByKind(credits.connections).map((group) => (
              <section key={group.key} className="flex flex-col gap-1">
                <h3 className="label-caps">{connectionLabel(group.key, loc)}</h3>
                <ul className="flex flex-col gap-1">
                  {group.items.map((connection) => (
                    <ConnectionRow
                      key={`${connection.title}\u0000${connection.artist}`}
                      connection={connection}
                      {...rowProps}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </Card>
        )}
        {credits && <p className="text-xs text-fg-muted">{loc.credits.source}</p>}
      </ModalBody>
    </ModalShell>
  );
}
