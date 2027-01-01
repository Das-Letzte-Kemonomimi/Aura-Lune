import { Checkbox } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import type { BackupPart } from '../../../types/backup';

export interface BackupPartListProps {
  loc: Translations;
  parts: readonly BackupPart[];
  selected: ReadonlySet<BackupPart>;
  onChange: (selected: ReadonlySet<BackupPart>) => void;
  /** Parts that are listed but cannot be chosen. */
  unavailable?: ReadonlySet<BackupPart>;
  /** How many things a part holds. */
  counts?: ReadonlyMap<BackupPart, number>;
  disabled?: boolean;
}

/** The parts of a backup to choose from. */
export function BackupPartList({ loc, parts, selected, onChange, unavailable, counts, disabled }: BackupPartListProps) {
  const toggle = (part: BackupPart) => {
    const next = new Set(selected);
    if (!next.delete(part)) next.add(part);
    onChange(next);
  };

  return (
    <div className="flex flex-col gap-1">
      {parts.map((part) => {
        const { title, desc } = loc.backup.parts[part];
        const count = counts?.get(part);
        return (
          <Checkbox
            key={part}
            checked={selected.has(part)}
            onChange={() => toggle(part)}
            disabled={disabled || unavailable?.has(part)}
            className="has-disabled:opacity-60"
            label={
              <span className="block whitespace-normal">
                <span className="flex items-center gap-2 font-semibold text-fg">
                  {title}
                  {count !== undefined && <span className="text-xs text-fg-muted tabular-nums">{count}</span>}
                </span>
                <span className="block text-xs text-fg-muted">{desc}</span>
              </span>
            }
          />
        );
      })}
    </div>
  );
}
