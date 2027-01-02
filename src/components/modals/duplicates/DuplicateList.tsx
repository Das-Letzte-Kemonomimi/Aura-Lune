import type React from 'react';
import { useEffect, useMemo, useRef } from 'react';
import { useFontDelta } from '../../../hooks/useTypography';
import { useVirtualScroll } from '../../../hooks/useVirtualScroll';
import type { Translations } from '../../../i18n';
import type { DuplicateFile, DuplicateGroup } from '../../../types/library';
import { cn } from '../../../utils/cn';
import { formatBytes } from '../../../utils/fileSizeFormat';
import { fmt } from '../../../utils/fmt';
import { formatDuration } from '../../../utils/timeFormat';
import { growRowHeight } from '../../../utils/typography';
import { Badge, Button, Checkbox, IconButton } from '../../ui';
import { FolderOpen, Play } from '../../ui/icons';
import { type DuplicateChoices, isTicked, keptFile, rowOffsets, rowsOf } from './duplicatesModel';

const SONG_HEIGHT_PX = 44;
const FILE_HEIGHT_PX = 50;
const SONG_GAP_PX = 10;

export interface DuplicateActions {
  onTick: (group: DuplicateGroup, on: boolean) => void;
  onKeep: (group: DuplicateGroup, file: DuplicateFile) => void;
  onPlay: (path: string) => void;
  onShowInFolder: (path: string) => void;
}

interface DuplicateListProps extends Omit<React.ComponentProps<'div'>, 'ref' | 'children'> {
  loc: Translations;
  groups: readonly DuplicateGroup[];
  choices: DuplicateChoices;
  actions: DuplicateActions;
  /** A merge is running: nothing can be changed. */
  disabled: boolean;
  /** Changing this scrolls the list back to the top. */
  resetKey: string;
}

/** The songs of a tab with their files. Only the lines in view are rendered. */
export function DuplicateList({ loc, groups, choices, actions, disabled, resetKey, className, ...props }: DuplicateListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const fontDelta = useFontDelta();
  const songHeight = growRowHeight(SONG_HEIGHT_PX, fontDelta, 1);
  const fileHeight = growRowHeight(FILE_HEIGHT_PX, fontDelta, 2);
  const rows = useMemo(() => rowsOf(groups), [groups]);
  const offsets = useMemo(
    () => rowOffsets(rows, { song: songHeight, file: fileHeight, gap: SONG_GAP_PX }),
    [rows, songHeight, fileHeight],
  );
  const { startIndex, endIndex, topSpacerHeight, bottomSpacerHeight } = useVirtualScroll({
    itemCount: rows.length,
    itemHeight: fileHeight,
    offsets,
    containerRef: scrollRef,
    overscan: 10,
  });

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [resetKey]);

  return (
    <div ref={scrollRef} className={cn('min-h-0 flex-1 overflow-y-scroll pr-4.5 pl-6', className)} {...props}>
      <div aria-hidden="true" style={{ height: topSpacerHeight }} />
      {rows.slice(startIndex, endIndex).map((row) =>
        row.type === 'song' ? (
          <SongRow
            key={`song-${row.group.files[0].id}`}
            loc={loc}
            group={row.group}
            ticked={isTicked(choices, row.group)}
            disabled={disabled}
            onTick={actions.onTick}
            style={{ height: songHeight }}
          />
        ) : (
          <FileRow
            key={row.file.id}
            loc={loc}
            group={row.group}
            file={row.file}
            kept={keptFile(choices, row.group) === row.file}
            disabled={disabled}
            actions={actions}
            className={row.isLast ? 'rounded-b-xl' : undefined}
            style={{ height: fileHeight, marginBottom: row.isLast ? SONG_GAP_PX : 0 }}
          />
        ),
      )}
      <div aria-hidden="true" style={{ height: bottomSpacerHeight }} />
    </div>
  );
}

interface SongRowProps {
  loc: Translations;
  group: DuplicateGroup;
  ticked: boolean;
  disabled: boolean;
  onTick: DuplicateActions['onTick'];
  style: React.CSSProperties;
}

function SongRow({ loc, group, ticked, disabled, onTick, style }: SongRowProps) {
  const t = loc.duplicateFinder;
  const bytes = group.files.reduce((total, file) => total + file.file_size, 0);
  return (
    <label className="flex cursor-pointer items-center gap-3 rounded-t-xl bg-card px-4" style={style}>
      <Checkbox
        aria-label={fmt(t.selectSong, group.title, group.artist)}
        checked={ticked}
        disabled={disabled}
        onChange={(e) => onTick(group, e.target.checked)}
      />
      <span className="min-w-0 flex-1 truncate text-sm" title={`${group.title} · ${group.artist}`}>
        <span className="font-semibold text-fg">{group.title}</span>
        <span className="text-fg-muted"> · {group.artist}</span>
      </span>
      <span className="shrink-0 text-xs text-fg-muted tabular-nums">
        {fmt(t.filesAndSize, group.files.length, formatBytes(bytes))}
      </span>
    </label>
  );
}

interface FileRowProps {
  loc: Translations;
  group: DuplicateGroup;
  file: DuplicateFile;
  kept: boolean;
  disabled: boolean;
  actions: DuplicateActions;
  className?: string;
  style: React.CSSProperties;
}

const qualityOf = ({ format, bit_depth, sample_rate }: DuplicateFile) =>
  `${format.toUpperCase()} ${bit_depth ? `${bit_depth}/` : ''}${parseFloat((sample_rate / 1000).toFixed(1))}`;

function FileRow({ loc, group, file, kept, disabled, actions, className, style }: FileRowProps) {
  const t = loc.duplicateFinder;
  return (
    <div className={cn('flex items-center gap-3 bg-card pr-3 pl-10.5', className)} style={style}>
      <span className="w-20 shrink-0 truncate text-xs text-fg-muted">
        {kept ? <Badge tone="purple">{t.kept}</Badge> : t.extra}
      </span>
      <span className="w-28 shrink-0 truncate font-mono text-xs text-fg-secondary">{qualityOf(file)}</span>
      <div className="min-w-0 flex-1 text-xs">
        <div className="truncate text-fg-secondary tabular-nums">
          {file.album ?? loc.library.unknownAlbum} · {formatDuration(file.duration_ms)} · {formatBytes(file.file_size)}
        </div>
        <div className="truncate text-fg-muted" title={file.path}>
          {file.path}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {!kept && (
          <Button size="sm" variant="ghost" disabled={disabled} onClick={() => actions.onKeep(group, file)}>
            {t.keepThis}
          </Button>
        )}
        <IconButton size="sm" label={t.playFile} onClick={() => actions.onPlay(file.path)}>
          <Play />
        </IconButton>
        <IconButton size="sm" label={t.showInFolder} onClick={() => actions.onShowInFolder(file.path)}>
          <FolderOpen />
        </IconButton>
      </div>
    </div>
  );
}
