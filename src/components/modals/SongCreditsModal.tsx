import React, { useId, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Play, RefreshCw, Users } from '../ui/icons';
import type { Translations } from '../../i18n';
import type { TrackRecord } from '../../types/library';
import type { CreditedPerson, SongConnection } from '../../types/credits';
import { useSongCredits } from '../../hooks/useSongCredits';
import { useTracksById } from '../../hooks/useTracksById';
import { fmt } from '../../utils/fmt';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  IconButton,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalShell,
  Spinner,
} from '../ui';
import { connectionLabel, connectionsByKind, peopleByRole, roleLabel } from './songCreditsModel';

export interface SongCreditsModalProps {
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
            {fmt(loc.credits.inLibraryCount, String(linked.length))}
            {open ? <ChevronUp /> : <ChevronDown />}
          </Button>
        )}
      </div>
      {open && (
        <ul className="flex flex-col gap-0.5 border-l border-line pl-3">
          {linked.map((track) => (
            <li key={track.id} className="flex items-center justify-between gap-2">
              <span className="truncate text-xs text-fg-secondary" title={`${track.title} — ${track.artist}`}>
                {track.title} <span className="text-fg-muted">— {track.artist}</span>
              </span>
              <IconButton size="sm" label={fmt(loc.credits.playTitle, track.title)} onClick={() => onPlay(track)}>
                <Play />
              </IconButton>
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
    <li className="flex items-center justify-between gap-2">
      <span className="min-w-0 truncate text-sm text-fg" title={`${connection.title} — ${connection.artist}`}>
        {connection.title} <span className="text-fg-muted">— {connection.artist}</span>
      </span>
      {owned && (
        <span className="flex shrink-0 items-center gap-1.5">
          <Badge tone="green">{loc.credits.inLibrary}</Badge>
          <IconButton size="sm" label={fmt(loc.credits.playTitle, owned.title)} onClick={() => onPlay(owned)}>
            <Play />
          </IconButton>
        </span>
      )}
    </li>
  );
}

export const SongCreditsModal: React.FC<SongCreditsModalProps> = ({ track, loc, onPlay, onClose }) => {
  const titleId = useId();
  const { loading, credits, error, lookUpAgain } = useSongCredits(track.id);
  // The library tracks of the people and connected songs, to name and play them.
  const linkedIds = useMemo(
    () => [...(credits?.people ?? []), ...(credits?.connections ?? [])].flatMap((entry) => entry.track_ids),
    [credits],
  );
  const byId = useTracksById(linkedIds);
  const rowProps = { byId, loc, onPlay };
  const empty = credits !== null && credits.people.length === 0 && credits.connections.length === 0;

  return (
    <ModalShell onClose={onClose} layer="studio" size="lg" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.credits.title}
        subtitle={`${track.title} — ${track.artist}`}
        icon={<Users size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody className="flex flex-col gap-4">
        {loading && (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-fg-muted" role="status">
            <Spinner />
            {loc.credits.loading}
          </div>
        )}
        {error !== null && <EmptyState title={loc.credits.loadError} description={error} />}
        {credits && !credits.found && <EmptyState title={loc.credits.notFound} description={loc.credits.notFoundHint} />}
        {credits?.found && empty && <EmptyState title={loc.credits.empty} />}

        {credits?.is_cover && (
          <div>
            <Badge tone="purple">{loc.credits.coverBadge}</Badge>
          </div>
        )}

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
      </ModalBody>

      <ModalFooter className="justify-between">
        <Button variant="ghost" size="sm" disabled={loading} onClick={lookUpAgain}>
          <RefreshCw />
          {loc.credits.lookUpAgain}
        </Button>
        <span className="text-xs text-fg-muted">{loc.credits.source}</span>
        <Button onClick={onClose}>{loc.common.close}</Button>
      </ModalFooter>
    </ModalShell>
  );
};
