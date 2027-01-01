import React, { useState } from 'react';
import {
  X,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Lock,
  Unlock,
  GripHorizontal,
  ChevronDown,
  ChevronUp,
  Sliders,
  Music,
} from '../ui/icons';
import type { Language, Translations } from '../../i18n';
import { getTranslations } from '../../i18n';
import { parseBoolean, usePersistedState } from '../../hooks/usePersistedState';
import {
  DESKTOP_LYRICS_FONT_SIZES,
  DESKTOP_LYRICS_OPACITIES,
  desktopLyricsFontSizeName,
  desktopLyricsOpacityName,
  useDesktopLyricsLook,
} from './useDesktopLyricsLook';
import { InterludeDots } from './InterludeDots';
import { LyricLine } from './LyricLine';
import { useOverlayPosition } from './useOverlayPosition';
import { useSongLyrics, type SongLyrics } from './useSongLyrics';
import { RomajiChip } from './RomajiChip';
import { useLivePositionMs } from '../../state/livePlayback';
import { cn } from '../../utils/cn';
import { cssVars } from '../../utils/cssVars';
import { Chip, IconButton, SegmentedControl, Spinner } from '../ui';

interface DesktopLyricsOverlayProps {
  onClose: () => void;
  trackTitle: string;
  trackArtist: string;
  trackAlbum?: string | null;
  trackPath?: string | null;
  coverUrl?: string | null;
  isCoverLoading?: boolean;
  durationMs?: number | null;
  positionMs: number;
  isPlaying: boolean;
  currentLang?: Language;
  onPlayPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (positionMs: number) => void;
}

type Look = ReturnType<typeof useDesktopLyricsLook>;

const FONT_SIZES = { sm: '1.1rem', md: '1.4rem', lg: '1.85rem' };
const PANELS = {
  low: { alpha: '45%', blur: '12px' },
  med: { alpha: '78%', blur: '20px' },
  high: { alpha: '94%', blur: '20px' },
};

/** The thin seek bar along the top of the widget: the only part that follows the position. */
const OverlayProgressBar: React.FC<{
  fallbackPositionMs: number;
  durationMs: number;
  title: string;
  onSeek: (positionMs: number) => void;
}> = ({ fallbackPositionMs, durationMs, title, onSeek }) => {
  const positionMs = useLivePositionMs(fallbackPositionMs);
  const progress = durationMs > 0 ? (positionMs / durationMs) * 100 : 0;
  return (
    <div
      onClick={(e) => {
        if (durationMs <= 0) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const share = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        onSeek(Math.floor(share * durationMs));
      }}
      className="relative h-1 w-full cursor-pointer bg-white/10"
      title={title}
    >
      <div
        className="h-full bg-linear-to-r from-accent-pink to-accent-cyan shadow-halo-sm shadow-accent-cyan transition-[width] duration-150"
        style={{ width: `${progress}%` }}
      />
    </div>
  );
};

const OverlayCover: React.FC<{ url?: string | null; isLoading: boolean; loadingLabel: string }> = ({
  url,
  isLoading,
  loadingLabel,
}) => {
  if (isLoading) return <Spinner size="sm" label={loadingLabel} />;
  if (!url) return <Music size={14} className="shrink-0" />;
  return <img src={url} alt="" className="size-4.5 shrink-0 rounded-sm object-cover" />;
};

const AppearancePanel: React.FC<{ loc: Translations; look: Look }> = ({ loc, look }) => (
  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line bg-black/40 px-4 py-2 text-xs">
    <div className="flex items-center gap-1.5">
      <span className="text-fg-muted">{loc.desktopOverlay.fontSize}:</span>
      <SegmentedControl
        label={loc.desktopOverlay.fontSize}
        size="sm"
        value={look.fontSize}
        onChange={look.setFontSize}
        items={DESKTOP_LYRICS_FONT_SIZES.map((sz) => ({ value: sz, label: desktopLyricsFontSizeName(loc, sz) }))}
      />
    </div>
    <div className="flex items-center gap-1.5">
      <span className="text-fg-muted">{loc.desktopOverlay.opacity}:</span>
      <SegmentedControl
        label={loc.desktopOverlay.opacity}
        size="sm"
        value={look.opacityLevel}
        onChange={look.setOpacityLevel}
        items={DESKTOP_LYRICS_OPACITIES.map((op) => ({ value: op, label: desktopLyricsOpacityName(loc, op) }))}
      />
    </div>
  </div>
);

/** The line being sung, or the pause before the next one; in the expanded mode also what comes next. */
const OverlayLines: React.FC<{ loc: Translations; song: SongLyrics; fontSize: string; showNext: boolean }> = ({
  loc,
  song,
  fontSize,
  showNext,
}) => {
  const currentLine = song.activeIndex >= 0 ? song.lines.at(song.activeIndex) : undefined;
  const nextIndex = Math.floor(song.spot) + 1;
  const nextLine = song.lines.at(nextIndex);
  const interlude = Number.isInteger(song.spot) ? undefined : song.interludes.get(nextIndex);

  if (song.loading) return <div className="text-sm text-fg-muted">{loc.lyricsView.searching}</div>;
  if (!currentLine && !interlude) {
    return (
      <div className="text-sm font-medium text-fg-muted italic">
        {song.lyrics?.plain_lyrics ? song.lyrics.plain_lyrics.split('\n')[0] : loc.desktopOverlay.noLyrics}
      </div>
    );
  }
  return (
    <div lang={song.lang} className="flex w-full flex-col items-center gap-1">
      <div className="leading-snug font-extrabold tracking-tight" style={{ fontSize }}>
        {currentLine && (
          <LyricLine
            line={currentLine}
            mode={song.mode}
            words={song.readings.get(currentLine.text)}
            romaji={song.romaji.get(currentLine.text) ?? null}
            timed={song.timed[song.activeIndex]}
            timing={song.timing}
          />
        )}
        {interlude && <InterludeDots interlude={interlude} active timing={song.timing} />}
      </div>

      {showNext && nextLine && (
        <div className="mt-1.5 max-w-9/10 truncate text-ui font-medium text-fg-muted opacity-60">
          <span className="mr-1.5 text-xs text-accent-pink uppercase">{loc.desktopOverlay.upcoming}</span>
          {(song.mode === 'romaji' && song.romaji.get(nextLine.text)) || nextLine.text}
        </div>
      )}
    </div>
  );
};

export const DesktopLyricsOverlay: React.FC<DesktopLyricsOverlayProps> = ({
  onClose,
  trackTitle,
  trackArtist,
  trackAlbum,
  trackPath,
  coverUrl,
  isCoverLoading = false,
  durationMs,
  positionMs: fallbackPositionMs,
  isPlaying,
  currentLang = 'en',
  onPlayPause,
  onPrev,
  onNext,
  onSeek,
}) => {
  const loc = getTranslations(currentLang);
  const { position, startDrag } = useOverlayPosition();
  const look = useDesktopLyricsLook();
  const { isLocked, setIsLocked } = look;
  const [isCollapsed, setIsCollapsed] = usePersistedState('auralune_desktop_lyrics_collapsed', false, {
    parse: parseBoolean,
  });
  const [showSettings, setShowSettings] = useState(false);
  const durationSec = durationMs ? Math.floor(durationMs / 1000) : null;
  const song = useSongLyrics({ trackPath, trackTitle, trackArtist, trackAlbum, durationSec }, fallbackPositionMs);

  const panel = PANELS[look.opacityLevel];
  const backdropFilter = `blur(${panel.blur}) saturate(180%)`;
  const lockLabel = isLocked ? loc.desktopOverlay.unlockPosition : loc.desktopOverlay.lockPosition;

  return (
    <div
      onMouseDown={isLocked ? undefined : startDrag}
      className={cn(
        'fixed z-115 max-w-[92vw] overflow-hidden rounded-3xl border border-accent-purple/40 bg-ink/(--panel-alpha) text-fg shadow-modal motion-safe:transition-[width,box-shadow] motion-safe:duration-300',
        isCollapsed ? 'w-95' : 'w-155',
        isLocked ? 'cursor-default' : 'cursor-grab',
      )}
      style={{
        left: `${position.x}px`,
        top: `${position.y}px`,
        ...cssVars({ '--panel-alpha': panel.alpha }),
        backdropFilter,
        WebkitBackdropFilter: backdropFilter,
      }}
    >
      <OverlayProgressBar
        fallbackPositionMs={fallbackPositionMs}
        durationMs={durationMs ?? 0}
        title={loc.waveform.hint}
        onSeek={onSeek}
      />

      {/* Header bar (drag handle + mini controls) */}
      <div className="flex items-center justify-between border-b border-line bg-black/25 px-3.5 py-2 text-xs">
        <div className="flex min-w-0 flex-auto items-center gap-2 overflow-hidden">
          {!isLocked && <GripHorizontal size={14} className="shrink-0 text-fg-muted opacity-70" />}
          <OverlayCover url={coverUrl} isLoading={isCoverLoading} loadingLabel={loc.radio.loadingCover} />
          <span className="shrink truncate font-bold text-fg">{trackTitle || 'Auralune'}</span>
          <span className="shrink-2 truncate text-fg-muted">• {trackArtist}</span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {song.japanese && <RomajiChip loc={loc} size="xs" />}
          <Chip
            size="xs"
            pressed={showSettings}
            onClick={() => setShowSettings(!showSettings)}
            aria-label={loc.desktopOverlay.title}
            title={loc.desktopOverlay.title}
            className="size-6 p-0"
          >
            <Sliders />
          </Chip>
          <Chip
            size="xs"
            pressed={isLocked}
            onClick={() => setIsLocked(!isLocked)}
            aria-label={lockLabel}
            title={lockLabel}
            className="size-6 p-0"
          >
            {isLocked ? <Lock /> : <Unlock />}
          </Chip>
          <IconButton
            size="xs"
            label={isCollapsed ? loc.desktopOverlay.expand : loc.desktopOverlay.collapse}
            onClick={() => setIsCollapsed(!isCollapsed)}
          >
            {isCollapsed ? <ChevronDown /> : <ChevronUp />}
          </IconButton>
          <IconButton size="xs" label={loc.desktopOverlay.closeTooltip} onClick={onClose}>
            <X />
          </IconButton>
        </div>
      </div>

      {showSettings && <AppearancePanel loc={loc} look={look} />}

      <div className={cn('flex flex-col items-center gap-1.5 text-center', isCollapsed ? 'px-4.5 py-2.5' : 'px-6 py-4')}>
        <OverlayLines loc={loc} song={song} fontSize={FONT_SIZES[look.fontSize]} showNext={!isCollapsed} />
      </div>

      {!isCollapsed && (
        <div className="flex items-center justify-center gap-4 px-4 pt-1.5 pb-2.5">
          <IconButton size="sm" label={loc.player.previous} onClick={onPrev}>
            <SkipBack />
          </IconButton>
          <IconButton
            variant="primary"
            size="sm"
            onClick={onPlayPause}
            label={isPlaying ? loc.player.pause : loc.player.play}
          >
            {isPlaying ? <Pause /> : <Play />}
          </IconButton>
          <IconButton size="sm" label={loc.player.next} onClick={onNext}>
            <SkipForward />
          </IconButton>
        </div>
      )}
    </div>
  );
};
