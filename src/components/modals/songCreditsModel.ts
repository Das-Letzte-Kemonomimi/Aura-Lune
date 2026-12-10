import type { Translations } from '../../i18n';
import type { ConnectionKind, CreditedPerson, SongConnection, SongRole } from '../../types/credits';

export interface Group<K, T> {
  key: K;
  items: T[];
}

/** Groups items by a key, keeping the order they arrive in (the backend already sorts them). */
function groupBy<K, T>(items: readonly T[], keyOf: (item: T) => K): Group<K, T>[] {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return Array.from(groups, ([key, grouped]) => ({ key, items: grouped }));
}

export const peopleByRole = (people: readonly CreditedPerson[]) => groupBy(people, (p) => p.role);

export const connectionsByKind = (connections: readonly SongConnection[]) => groupBy(connections, (c) => c.kind);

export function roleLabel(role: SongRole, loc: Translations): string {
  const labels: Record<SongRole, string> = {
    writer: loc.credits.roleWriter,
    composer: loc.credits.roleComposer,
    lyricist: loc.credits.roleLyricist,
    producer: loc.credits.roleProducer,
    arranger: loc.credits.roleArranger,
    remixer: loc.credits.roleRemixer,
    performer: loc.credits.rolePerformer,
    mixer: loc.credits.roleMixer,
    engineer: loc.credits.roleEngineer,
  };
  return labels[role];
}

export function connectionLabel(kind: ConnectionKind, loc: Translations): string {
  const labels: Record<ConnectionKind, string> = {
    samples: loc.credits.kindSamples,
    sampled_by: loc.credits.kindSampledBy,
    remix_of: loc.credits.kindRemixOf,
    remixed_by: loc.credits.kindRemixedBy,
    other_version: loc.credits.kindOtherVersion,
  };
  return labels[kind];
}
