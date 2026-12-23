import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  X,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Lock,
  Unlock,
  Languages,
  GripHorizontal,
  ChevronDown,
  ChevronUp,
  Sliders,
  Music,
} from '../ui/icons';
import type { Language } from '../../i18n';
import { getTranslations } from '../../i18n';
import { parseBoolean, parseOneOf, usePersistedState } from '../../hooks/usePersistedState';
import { buildLyricsTrackKey, fetchLyrics, loadTrackLyrics, useTrackLyrics, type LyricLineDto } from './lyricsStore';
import { useJapaneseLyrics } from './lyricReadings';
import { LyricText } from './LyricText';
import { useActiveLineIndex } from './useActiveLineIndex';
import {
  DEFAULT_ROMAJI_MODE,
  defaultOverlayPosition,
  nextRomajiMode,
  OVERLAY_POSITION_STORAGE_KEY,
  parseOverlayPosition,
  parseRomajiMode,
  romajiModeLabels,
  ROMAJI_MODE_STORAGE_KEY,
  type OverlayPosition,
  type RomajiMode,
} from './lyricsModel';
import { useLivePositionMs } from '../../state/livePlayback';
import { cn } from '../../utils/cn';
import { cssVars } from '../../utils/cssVars';
import { Chip, IconButton, SegmentedControl, Spinner } from '../ui';

const FONT_SIZES = ['sm', 'md', 'lg'] as const;
const OPACITY_LEVELS = ['low', 'med', 'high'] as const;

interface DesktopLyricsOverlayProps {
  isOpen: boolean;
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

type FontSize = 'sm' | 'md' | 'lg';
type OpacityLevel = 'low' | 'med' | 'high';

const NO_LINES: LyricLineDto[] = [];

/** The thin seek bar along the top of the widget: the only part that follows the position. */
const OverlayProgressBar: React.FC<{
  fallbackPositionMs: number;
  durationMs?: number | null;
  title: string;
  onSeek: (positionMs: number) => void;
}> = ({ fallbackPositionMs, durationMs, title, onSeek }) => {
  const positionMs = useLivePositionMs(fallbackPositionMs);
  const progress = durationMs && durationMs > 0 ? (positionMs / durationMs) * 100 : 0;
  return (
    <div
      onClick={(e) => {
        if (!durationMs || durationMs <= 0) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        onSeek(Math.floor(pct * durationMs));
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

export const DesktopLyricsOverlay: React.FC<DesktopLyricsOverlayProps> = (props) => {
  if (!props.isOpen) return null;
  return <DesktopLyricsOverlayInner {...props} />;
};

const DesktopLyricsOverlayInner: React.FC<DesktopLyricsOverlayProps> = ({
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

  // Widget position on the screen. While dragging, the live position stays in local state and is saved on release.
  const [savedPos, setSavedPos] = usePersistedState<OverlayPosition>(
    OVERLAY_POSITION_STORAGE_KEY,
    defaultOverlayPosition(window.innerWidth, window.innerHeight),
    { parse: parseOverlayPosition, serialize: JSON.stringify },
  );
  const [dragPos, setDragPos] = useState<OverlayPosition | null>(null);
  const pos = dragPos ?? savedPos;

  const [isLocked, setIsLocked] = usePersistedState('auralune_desktop_lyrics_locked', false, { parse: parseBoolean });
  const [isCollapsed, setIsCollapsed] = usePersistedState('auralune_desktop_lyrics_collapsed', false, {
    parse: parseBoolean,
  });

  const [showSettings, setShowSettings] = useState<boolean>(false);

  const [fontSize, setFontSize] = usePersistedState<FontSize>('auralune_desktop_lyrics_font_size', 'md', {
    parse: parseOneOf(FONT_SIZES),
  });
  const [opacityLevel, setOpacityLevel] = usePersistedState<OpacityLevel>('auralune_desktop_lyrics_opacity', 'med', {
    parse: parseOneOf(OPACITY_LEVELS),
  });

  // Shared with the lyrics panel in the player: cycling it there changes it here at once.
  const [romajiMode, setRomajiMode] = usePersistedState<RomajiMode>(ROMAJI_MODE_STORAGE_KEY, DEFAULT_ROMAJI_MODE, {
    parse: parseRomajiMode,
  });

  // Shared with the other lyrics views, including the offset set there.
  const trackKey = useMemo(
    () => buildLyricsTrackKey({ trackPath, trackTitle, trackArtist, trackAlbum }),
    [trackPath, trackTitle, trackArtist, trackAlbum],
  );
  const { lyrics, offsetMs, loading } = useTrackLyrics(trackKey);
  const durationSec = durationMs ? Math.floor(durationMs / 1000) : null;
  useEffect(() => {
    void loadTrackLyrics(trackKey, () =>
      fetchLyrics({ trackPath, trackTitle, trackArtist, trackAlbum, durationSec }),
    );
  }, [trackKey, trackPath, trackTitle, trackArtist, trackAlbum, durationSec]);

  // Mouse dragging (drag & drop)
  const isDraggingRef = useRef<boolean>(false);
  const lastDragPosRef = useRef<OverlayPosition | null>(null);
  const dragStartRef = useRef<{ mouseX: number; mouseY: number; initialX: number; initialY: number }>({
    mouseX: 0,
    mouseY: 0,
    initialX: 0,
    initialY: 0,
  });

  const lines = lyrics?.is_synced && lyrics.lines ? lyrics.lines : NO_LINES;
  const activeIndex = useActiveLineIndex(lines, offsetMs, fallbackPositionMs);
  const currentLine = activeIndex >= 0 && activeIndex < lines.length ? lines[activeIndex] : null;
  const nextLine = activeIndex + 1 < lines.length ? lines[activeIndex + 1] : null;
  const currentText = currentLine?.text ?? '';
  const nextText = nextLine?.text ?? '';
  const { japanese, lang, readings, romaji } = useJapaneseLyrics(lyrics, romajiMode);
  const currentRomaji = romaji.get(currentText) ?? null;
  const nextShown = romajiMode === 'romaji' ? (romaji.get(nextText) ?? nextText) : nextText;
  const words = japanese && romajiMode === 'furigana' ? readings.get(currentText) : undefined;
  const modeLabels = romajiModeLabels(romajiMode, loc);

  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  // Drag handling
  const handleMouseDown = (e: React.MouseEvent) => {
    if (isLocked) return;
    if ((e.target as HTMLElement).closest('button, input, a')) return;

    dragCleanupRef.current?.();
    isDraggingRef.current = true;
    dragStartRef.current = {
      mouseX: e.clientX,
      mouseY: e.clientY,
      initialX: pos.x,
      initialY: pos.y,
    };

    const handleMouseMove = (ev: MouseEvent) => {
      if (!isDraggingRef.current) return;
      const dx = ev.clientX - dragStartRef.current.mouseX;
      const dy = ev.clientY - dragStartRef.current.mouseY;

      const maxX = Math.max(0, window.innerWidth - 300);
      const maxY = Math.max(0, window.innerHeight - 80);

      const newX = Math.max(10, Math.min(maxX, dragStartRef.current.initialX + dx));
      const newY = Math.max(10, Math.min(maxY, dragStartRef.current.initialY + dy));

      lastDragPosRef.current = { x: newX, y: newY };
      setDragPos(lastDragPosRef.current);
    };

    const cleanupDrag = () => {
      isDraggingRef.current = false;
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      if (dragCleanupRef.current === cleanupDrag) {
        dragCleanupRef.current = null;
      }
    };

    const handleMouseUp = () => {
      if (isDraggingRef.current) {
        // Save where the widget was dropped (a moved-by-nothing click saves nothing).
        if (lastDragPosRef.current) setSavedPos(lastDragPosRef.current);
        lastDragPosRef.current = null;
        setDragPos(null);
      }
      cleanupDrag();
    };

    dragCleanupRef.current = cleanupDrag;
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  const handleToggleLock = () => setIsLocked(!isLocked);

  const handleToggleCollapse = () => setIsCollapsed(!isCollapsed);

  const handleCycleRomaji = () => setRomajiMode(nextRomajiMode(romajiMode));

  const handleSelectFontSize = (size: FontSize) => setFontSize(size);

  const handleSelectOpacity = (op: OpacityLevel) => setOpacityLevel(op);

  // Compute the background and styles
  const panelAlpha = opacityLevel === 'low' ? '45%' : opacityLevel === 'med' ? '78%' : '94%';
  const blurPx = opacityLevel === 'low' ? '12px' : '20px';
  const fontSizeMain = fontSize === 'sm' ? '1.1rem' : fontSize === 'md' ? '1.4rem' : '1.85rem';
  const fontSizeRomaji = fontSize === 'sm' ? '0.78rem' : fontSize === 'md' ? '0.92rem' : '1.15rem';

  return (
    <div
      onMouseDown={handleMouseDown}
      className={cn(
        'fixed z-115 max-w-[92vw] overflow-hidden rounded-3xl border border-accent-purple/40 bg-ink/(--panel-alpha) text-fg shadow-modal motion-safe:transition-[width,box-shadow] motion-safe:duration-300',
        isCollapsed ? 'w-95' : 'w-155',
        isLocked ? 'cursor-default' : 'cursor-grab',
      )}
      style={{
        left: `${pos.x}px`,
        top: `${pos.y}px`,
        ...cssVars({ '--panel-alpha': panelAlpha }),
        backdropFilter: `blur(${blurPx}) saturate(180%)`,
        WebkitBackdropFilter: `blur(${blurPx}) saturate(180%)`,
      }}
    >
      <OverlayProgressBar
        fallbackPositionMs={fallbackPositionMs}
        durationMs={durationMs}
        title={loc.waveform.hint}
        onSeek={onSeek}
      />

      {/* Header bar (drag handle + mini controls) */}
      <div className="flex items-center justify-between border-b border-line bg-black/25 px-3.5 py-2 text-xs">
        <div className="flex min-w-0 flex-auto items-center gap-2 overflow-hidden">
          {!isLocked && <GripHorizontal size={14} className="shrink-0 text-fg-muted opacity-70" />}
          {isCoverLoading ? (
            <Spinner size="sm" label={loc.radio.loadingCover} />
          ) : coverUrl ? (
            <img
              src={coverUrl}
              alt=""
              className="size-4.5 shrink-0 rounded-sm object-cover"
            />
          ) : (
            <Music size={14} className="shrink-0" />
          )}
          <span className="shrink truncate font-bold text-fg">
            {trackTitle || 'Auralune'}
          </span>
          <span className="shrink-2 truncate text-fg-muted">
            • {trackArtist}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {/* How Japanese is shown */}
          {japanese && (
            <Chip
              size="xs"
              pressed={romajiMode !== 'original'}
              onClick={handleCycleRomaji}
              title={`${loc.lyricsView.romajiModeTooltip}: ${modeLabels.name}`}
            >
              <Languages />
              {modeLabels.short}
            </Chip>
          )}

          {/* Appearance options */}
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

          {/* Position lock */}
          <Chip
            size="xs"
            pressed={isLocked}
            onClick={handleToggleLock}
            aria-label={isLocked ? loc.desktopOverlay.unlockPosition : loc.desktopOverlay.lockPosition}
            title={isLocked ? loc.desktopOverlay.unlockPosition : loc.desktopOverlay.lockPosition}
            className="size-6 p-0"
          >
            {isLocked ? <Lock /> : <Unlock />}
          </Chip>

          <IconButton
            size="xs"
            label={isCollapsed ? loc.desktopOverlay.expand : loc.desktopOverlay.collapse}
            onClick={handleToggleCollapse}
          >
            {isCollapsed ? <ChevronDown /> : <ChevronUp />}
          </IconButton>
          <IconButton size="xs" label={loc.desktopOverlay.closeTooltip} onClick={onClose}>
            <X />
          </IconButton>
        </div>
      </div>

      {/* Appearance settings panel (font and opacity) */}
      {showSettings && (
        <div className="flex items-center justify-between gap-3 border-b border-line bg-black/40 px-4 py-2 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="text-fg-muted">{loc.desktopOverlay.fontSize}:</span>
            <SegmentedControl
              label={loc.desktopOverlay.fontSize}
              size="sm"
              value={fontSize}
              onChange={handleSelectFontSize}
              items={FONT_SIZES.map((sz) => ({ value: sz, label: sz.toUpperCase() }))}
            />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-fg-muted">{loc.desktopOverlay.opacity}:</span>
            <SegmentedControl
              label={loc.desktopOverlay.opacity}
              size="sm"
              value={opacityLevel}
              onChange={handleSelectOpacity}
              items={OPACITY_LEVELS.map((op) => ({ value: op, label: op.toUpperCase() }))}
            />
          </div>
        </div>
      )}

      {/* Main lyric line area */}
      <div
        className={cn(
          'flex flex-col items-center gap-1.5 text-center',
          isCollapsed ? 'px-4.5 py-2.5' : 'px-6 py-4',
        )}
      >
        {loading && (
          <div className="text-sm text-fg-muted">
            {loc.lyricsView.searching}
          </div>
        )}

        {!loading && !currentLine && (
          <div className="text-sm font-medium text-fg-muted italic">
            {lyrics?.plain_lyrics ? lyrics.plain_lyrics.split('\n')[0] : loc.desktopOverlay.noLyrics}
          </div>
        )}

        {!loading && currentLine && (
          <div lang={lang} className="flex w-full flex-col items-center gap-1">
            {/* Main line with a neon karaoke gradient; furigana would disappear in it */}
            <div
              className={cn('leading-snug font-extrabold tracking-tight', words ? 'text-fg' : 'bg-karaoke-text')}
              style={{ fontSize: fontSizeMain }}
            >
              {romajiMode === 'romaji' && currentRomaji !== null ? (
                currentRomaji
              ) : (
                <LyricText text={currentText} words={words} />
              )}
            </div>

            {/* Romaji transliteration in two-line mode */}
            {romajiMode === 'dual' && currentRomaji !== null && (
              <div
                className="font-semibold tracking-wide text-accent-cyan italic text-shadow-[0_0_0.75rem] text-shadow-accent-cyan/50"
                style={{ fontSize: fontSizeRomaji }}
              >
                {currentRomaji}
              </div>
            )}

            {currentLine.translation && (
              <div className="text-sm font-medium whitespace-pre-line text-fg-secondary">{currentLine.translation}</div>
            )}

            {/* Upcoming line preview in the expanded mode */}
            {!isCollapsed && nextLine && (
              <div className="mt-1.5 max-w-9/10 truncate text-ui font-medium text-fg-muted opacity-60">
                <span className="mr-1.5 text-xs text-accent-pink uppercase">
                  {loc.desktopOverlay.upcoming}
                </span>
                {nextShown}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom micro control bar (in the expanded mode) */}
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
