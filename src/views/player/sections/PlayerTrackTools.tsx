import React from 'react';
import { Activity, BarChart2, Disc3, ListPlus, ListX, Mic2, Tv } from '../../../components/ui/icons';
import type { PlayerViewProps } from '../PlayerView';
import { Button, Chip, ToolGroup, type Tone } from '../../../components/ui';
import { textTones } from '../../../components/ui/tones';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { useShortcutTitle } from '../../../hooks/useShortcutBindings';

export type PlayerTrackToolsProps = Pick<
  PlayerViewProps,
  | 'loc'
  | 'setIsKeyBpmModalOpen'
  | 'setIsAnalysisModalOpen'
  | 'setIsHarmonicSuggesterOpen'
  | 'showLyrics'
  | 'setShowLyrics'
  | 'showDesktopLyrics'
  | 'onToggleDesktopLyrics'
  | 'nowPlayingPlaylist'
  | 'handleRemoveNowPlayingFromPlaylist'
  | 'canAddNowPlayingToPlaylist'
  | 'handleAddNowPlayingToPlaylist'
>;

interface ToolButtonProps {
  icon: React.ReactNode;
  tone: Tone;
  title: string;
  onClick: () => void;
  children: React.ReactNode;
}

/** Quiet text button with a coloured icon, for actions that open a dialog. */
function ToolButton({ icon, tone, title, onClick, children }: ToolButtonProps) {
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={onClick}
      title={title}
      className="h-8 rounded-xl px-2.5 text-fg-secondary hover:bg-white/8 hover:text-fg"
    >
      <span className={cn('inline-flex', textTones[tone])}>{icon}</span>
      {children}
    </Button>
  );
}

/** Toggle in the lyrics group: quiet until on, then lit in its tone. */
function LyricsToggle({ icon, tone, pressed, title, onClick, children }: ToolButtonProps & { pressed: boolean }) {
  return (
    <Chip
      tone={tone}
      pressed={pressed}
      onClick={onClick}
      title={title}
      className="h-8 rounded-xl border-transparent bg-transparent px-2.5"
    >
      <span className={cn('inline-flex', !pressed && textTones[tone])}>{icon}</span>
      {children}
    </Chip>
  );
}

// Memo: the section only depends on stable handlers and the lyrics flags, so it skips status frames.
export const PlayerTrackTools: React.FC<PlayerTrackToolsProps> = React.memo(({
  canAddNowPlayingToPlaylist,
  handleAddNowPlayingToPlaylist,
  handleRemoveNowPlayingFromPlaylist,
  loc,
  nowPlayingPlaylist,
  onToggleDesktopLyrics,
  setIsAnalysisModalOpen,
  setIsHarmonicSuggesterOpen,
  setIsKeyBpmModalOpen,
  setShowLyrics,
  showDesktopLyrics,
  showLyrics,
}) => {
  const titled = useShortcutTitle(loc);
  return (
  <div className="flex flex-wrap items-center gap-2">
    <ToolGroup label={loc.nav.analysisBtn} className="flex items-center gap-0.5">
      <ToolButton icon={<Activity />} tone="cyan" title={loc.nav.keyBpmTitle} onClick={() => setIsKeyBpmModalOpen(true)}>
        {loc.nav.keyBpmBtn}
      </ToolButton>
      <ToolButton icon={<BarChart2 />} tone="pink" title={loc.nav.analysisTitle} onClick={() => setIsAnalysisModalOpen(true)}>
        {loc.nav.analysisBtn}
      </ToolButton>
      <ToolButton
        icon={<Disc3 />}
        tone="pink"
        title={`${loc.nav.harmonicSuggester} (Camelot & BPM)`}
        onClick={() => setIsHarmonicSuggesterOpen(true)}
      >
        {loc.nav.harmonicDj}
      </ToolButton>
    </ToolGroup>

    <ToolGroup label={loc.nav.lyrics} className="flex items-center gap-0.5">
      <LyricsToggle
        icon={<Mic2 />}
        tone="cyan"
        pressed={showLyrics}
        title={titled('lyrics', loc.shortcuts.lyrics)}
        onClick={() => setShowLyrics(!showLyrics)}
      >
        {loc.nav.lyrics}
      </LyricsToggle>
      <LyricsToggle
        icon={<Tv />}
        tone="purple"
        pressed={showDesktopLyrics}
        title={loc.lyricsView.desktopLyricsToggle}
        onClick={onToggleDesktopLyrics}
      >
        {loc.nav.desktopLrc}
      </LyricsToggle>
    </ToolGroup>

    {(canAddNowPlayingToPlaylist || nowPlayingPlaylist) && (
      <ToolGroup label={loc.playlists.title} className="flex items-center gap-0.5">
        {canAddNowPlayingToPlaylist && (
          <ToolButton
            icon={<ListPlus />}
            tone="cyan"
            title={loc.library.addToPlaylist}
            onClick={handleAddNowPlayingToPlaylist}
          >
            {loc.library.addToPlaylist}
          </ToolButton>
        )}
        {nowPlayingPlaylist && (
          <ToolButton
            icon={<ListX />}
            tone="red"
            title={fmt(loc.playlists.removeCurrentTitle, nowPlayingPlaylist.playlistName)}
            onClick={handleRemoveNowPlayingFromPlaylist}
          >
            {loc.playlists.removeCurrent}
          </ToolButton>
        )}
      </ToolGroup>
    )}
  </div>
  );
});
