import React, { useState } from 'react';
import { Disc, Heart, MoreVertical, Plus, Star } from '../../../components/ui/icons';
import type { TrackRecord } from '../../../types/library';
import { Badge, CoverImage, IconButton, MenuItem, Popover, type ToneOrNeutral } from '../../../components/ui';
import { textTones } from '../../../components/ui/tones';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import type { Translations } from '../../../i18n';
import { formatReplayGain, isHiRes } from './trackModel';

/** Format pill of a track row: cyan for hi-res files, grey otherwise. */
export function TrackFormatBadge({ track, suffix }: { track: TrackRecord; suffix?: string }) {
  return (
    <Badge tone={isHiRes(track) ? 'cyan' : 'neutral'} mono>
      {track.format}
      {suffix}
    </Badge>
  );
}

/** Dims a row button until the row is hovered or focused. */
export const ROW_ACTION_DIM = 'opacity-45 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100';

interface TrackActionProps extends Omit<React.ComponentProps<typeof IconButton>, 'size'> {
  tone: ToneOrNeutral;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
}

/** Small coloured icon action in a track row. Stops the click so the row does not start playing. */
export function TrackAction({ tone, onClick, className, ...props }: TrackActionProps) {
  return (
    <IconButton
      size="sm"
      onClick={(e) => {
        e.stopPropagation();
        onClick(e);
      }}
      className={cn(textTones[tone], className)}
      {...props}
    />
  );
}

interface SongActionProps {
  track: TrackRecord;
  loc: Translations;
  className?: string;
}

/** Heart of a track row. A set one stays bright, whatever `className` does to the others. */
export function FavoriteAction({
  track,
  loc,
  onToggle,
  className,
}: SongActionProps & { onToggle: (trackId: number, e: React.MouseEvent) => void }) {
  const favorite = track.is_favorite ?? false;
  return (
    <TrackAction
      label={favorite ? loc.library.removeFromFavorites : loc.library.addToFavorites}
      tone={favorite ? 'pink' : 'neutral'}
      onClick={(e) => onToggle(track.id, e)}
      className={favorite ? undefined : className}
    >
      <Heart fill={favorite ? 'currentColor' : 'none'} />
    </TrackAction>
  );
}

/** "Add to queue" button of a track row. */
export function AddToQueueAction({
  track,
  loc,
  onAdd,
  className,
}: SongActionProps & { onAdd: (track: TrackRecord, e: React.MouseEvent) => void }) {
  return (
    <TrackAction label={loc.library.addToQueue} tone="neutral" onClick={(e) => onAdd(track, e)} className={className}>
      <Plus />
    </TrackAction>
  );
}

/** Five-star rating; clicking the current rating clears it. */
export function StarRating({
  rating,
  onRate,
  loc,
}: {
  rating: number | null | undefined;
  onRate: (stars: number) => void;
  loc: Translations;
}) {
  return (
    <div className="inline-flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
      {[1, 2, 3, 4, 5].map((star) => {
        const active = (rating ?? 0) >= star;
        return (
          <IconButton
            key={star}
            size="sm"
            label={fmt(loc.library.ratingTooltip, String(star))}
            onClick={() => onRate(rating === star ? 0 : star)}
            className={cn('size-4 rounded-sm', active ? 'text-accent-amber' : 'text-fg-muted/40')}
          >
            <Star className="size-3" fill={active ? 'currentColor' : 'none'} />
          </IconButton>
        );
      })}
    </div>
  );
}

const COVER_SIZE = { sm: 'size-7', md: 'size-9', lg: 'size-12' } as const;

/**
 * Square album cover of a track row, or a disc glyph on a tinted gradient when the album has none.
 */
export const TrackCover = React.memo(function TrackCover({
  src,
  size = 'md',
}: {
  src: string | null | undefined;
  size?: keyof typeof COVER_SIZE;
}) {
  return (
    <div
      className={cn(
        'relative flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-cover-placeholder',
        COVER_SIZE[size],
      )}
    >
      <CoverImage
        src={src}
        fallback={<Disc size={size === 'sm' ? 14 : 16} className="text-fg-muted/50" aria-hidden="true" />}
        loading="lazy"
        decoding="async"
        draggable={false}
        className="absolute inset-0 size-full object-cover"
      />
    </div>
  );
});

interface TrackTitleCellProps {
  title: string;
  /** Parts of the second line (artist and album when their columns are hidden); omitted in compact rows. */
  subline: readonly (string | null)[];
  coverSrc: string | null | undefined;
  showCover: boolean;
  compact: boolean;
  isCurrent: boolean;
  favorite?: boolean | null;
  source?: string | null;
}

/** Title cell of a track table: optional cover, title with a favourite heart, and a subline. */
export function TrackTitleCell({ title, subline, coverSrc, showCover, compact, isCurrent, favorite, source }: TrackTitleCellProps) {
  const secondLine = subline.filter(Boolean).join(' • ');
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      {showCover && <TrackCover src={coverSrc} size={compact ? 'sm' : 'md'} />}
      <div className="min-w-0">
        <div className={cn('flex items-center gap-1.5 text-sm', isCurrent ? 'font-bold text-accent-pink' : 'font-semibold text-fg')}>
          {favorite && <Heart size={12} fill="currentColor" className="shrink-0 text-accent-pink" />}
          <span className="truncate" title={title}>
            {title}
          </span>
          {source === 'ytdlp' && (
            <Badge tone="purple" size="xs" mono className="shrink-0">
              yt-dlp
            </Badge>
          )}
        </div>
        {secondLine && !compact && (
          <div className={cn('truncate text-xs', isCurrent ? 'text-fg-secondary' : 'text-fg-muted')} title={secondLine}>
            {secondLine}
          </div>
        )}
      </div>
    </div>
  );
}

interface TrackQualityCellProps {
  /** Library song, for its ReplayGain; `undefined` for a stream or a file outside the library. */
  track: TrackRecord | undefined;
  format: string;
  hiRes: boolean;
  /** Sample rate and bit depth line. */
  detail: string;
  /** Smaller type for a long format label (streaming providers). */
  longLabel?: boolean;
  /** Compact row density. */
  compact: boolean;
}

/** Quality cell of a track table: format pill, optional ReplayGain pill and a sample rate / bit depth line. */
export function TrackQualityCell({ track, format, hiRes, detail, longLabel = false, compact }: TrackQualityCellProps) {
  const allowWrap = longLabel && !detail;
  const label = track && hiRes ? `${format} Hi-Res` : format;
  const gain = formatReplayGain(track?.replaygain_track_gain);
  return (
    <div className="w-full min-w-0">
      <div className="flex min-w-0 flex-nowrap items-center gap-1">
        {/* Streaming labels without a detail line below ("YT - OPUS 256kbps · Premium") can wrap up to two lines;
            otherwise keep the badge row strictly single-line so it never overflows the fixed-height row card. */}
        <Badge
          tone={hiRes ? 'cyan' : 'neutral'}
          size={compact || longLabel ? 'xs' : 'sm'}
          mono
          title={label}
          className={cn(
            'min-w-0 max-w-full',
            allowWrap ? 'text-left leading-tight wrap-break-word whitespace-normal' : 'overflow-hidden',
          )}
        >
          <span className={allowWrap ? 'line-clamp-2' : 'truncate'}>{label}</span>
        </Badge>
        {gain && (
          <Badge
            tone="purple"
            size="xs"
            mono
            title={`ReplayGain: ${gain} (Peak: ${track?.replaygain_track_peak?.toFixed(3) ?? '1.0'})`}
            className="shrink-0"
          >
            RG
          </Badge>
        )}
      </div>
      {detail && (
        <div
          title={detail}
          className={cn('truncate font-mono leading-tight text-fg-muted', compact ? 'text-2xs' : 'mt-0.5 text-xxs')}
        >
          {detail}
        </div>
      )}
    </div>
  );
}

export interface TrackMenuEntry {
  label: string;
  icon: React.ReactNode;
  danger?: boolean;
  onSelect: (e: React.MouseEvent) => void;
}

/** "More" button of a track row: a menu with the less frequent actions. Stops clicks from playing the row. */
export function TrackRowMenu({ label, entries, className }: { label: string; entries: readonly TrackMenuEntry[]; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span onClick={(e) => e.stopPropagation()} className={cn(className, open && 'opacity-100')}>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        closeOnSelect
        align="end"
        fixed
        label={label}
        trigger={
          <IconButton size="sm" label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((prev) => !prev)} className="text-fg-muted">
            <MoreVertical />
          </IconButton>
        }
      >
        {entries.map((entry) => (
          <MenuItem key={entry.label} icon={entry.icon} danger={entry.danger} onClick={entry.onSelect}>
            {entry.label}
          </MenuItem>
        ))}
      </Popover>
    </span>
  );
}
