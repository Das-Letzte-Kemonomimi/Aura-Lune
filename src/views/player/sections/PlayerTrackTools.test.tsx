// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PlayerTrackTools, type PlayerTrackToolsProps } from './PlayerTrackTools';
import { getTranslations } from '../../../i18n';

afterEach(cleanup);

const loc = getTranslations('en');

function makeProps(overrides: Partial<PlayerTrackToolsProps> = {}): PlayerTrackToolsProps {
  return {
    loc,
    setIsKeyBpmModalOpen: vi.fn(),
    setIsAnalysisModalOpen: vi.fn(),
    setIsHarmonicSuggesterOpen: vi.fn(),
    showLyrics: false,
    setShowLyrics: vi.fn(),
    showDesktopLyrics: false,
    onToggleDesktopLyrics: vi.fn(),
    nowPlayingPlaylist: null,
    handleRemoveNowPlayingFromPlaylist: vi.fn(),
    canAddNowPlayingToPlaylist: false,
    handleAddNowPlayingToPlaylist: vi.fn(),
    ...overrides,
  };
}

describe('PlayerTrackTools', () => {
  it('offers "Add to playlist" for a library song and opens the playlist picker', () => {
    const props = makeProps({ canAddNowPlayingToPlaylist: true });
    render(<PlayerTrackTools {...props} />);

    fireEvent.click(screen.getByRole('button', { name: loc.library.addToPlaylist }));

    expect(props.handleAddNowPlayingToPlaylist).toHaveBeenCalledTimes(1);
  });

  it('hides "Add to playlist" for a song that is not in the library', () => {
    render(<PlayerTrackTools {...makeProps({ canAddNowPlayingToPlaylist: false })} />);
    expect(screen.queryByRole('button', { name: loc.library.addToPlaylist })).toBeNull();
  });

  it('opens the Key & BPM, Analysis and Harmonic DJ dialogs from the analysis popover', () => {
    const props = makeProps();
    render(<PlayerTrackTools {...props} />);

    const openMenu = () => fireEvent.click(screen.getByRole('button', { name: loc.nav.analysisBtn }));

    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: loc.nav.keyBpmBtn }));
    expect(props.setIsKeyBpmModalOpen).toHaveBeenCalledWith(true);

    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: loc.nav.analysisBtn }));
    expect(props.setIsAnalysisModalOpen).toHaveBeenCalledWith(true);

    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: loc.nav.harmonicDj }));
    expect(props.setIsHarmonicSuggesterOpen).toHaveBeenCalledWith(true);
  });

  it('toggles the lyrics panel and reflects its state', () => {
    const props = makeProps();
    const { rerender } = render(<PlayerTrackTools {...props} />);
    const toggle = screen.getByRole('button', { name: loc.nav.lyrics });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(toggle);
    expect(props.setShowLyrics).toHaveBeenCalledWith(true);

    rerender(<PlayerTrackTools {...props} showLyrics />);
    const open = screen.getByRole('button', { name: loc.nav.lyrics });
    expect(open.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(open);
    expect(props.setShowLyrics).toHaveBeenLastCalledWith(false);
  });

  it('toggles the desktop lyrics overlay and reflects its state', () => {
    const props = makeProps();
    const { rerender } = render(<PlayerTrackTools {...props} />);
    const toggle = screen.getByRole('button', { name: loc.nav.desktopLrc });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(toggle);
    expect(props.onToggleDesktopLyrics).toHaveBeenCalledTimes(1);

    rerender(<PlayerTrackTools {...props} showDesktopLyrics />);
    expect(screen.getByRole('button', { name: loc.nav.desktopLrc }).getAttribute('aria-pressed')).toBe('true');
  });

  it('offers to remove the playing song from the playlist it came from', () => {
    const props = makeProps({ nowPlayingPlaylist: { playlistId: 3, playlistName: 'Road trip', trackId: 9, playlistIndex: 0 } });
    render(<PlayerTrackTools {...props} />);

    const button = screen.getByRole('button', { name: loc.playlists.removeCurrent });
    expect(button.getAttribute('title')).toBe('Remove this track from the playlist "Road trip"');
    fireEvent.click(button);
    expect(props.handleRemoveNowPlayingFromPlaylist).toHaveBeenCalledTimes(1);
  });

  it('hides the remove-from-playlist button when no playlist is playing', () => {
    render(<PlayerTrackTools {...makeProps()} />);
    expect(screen.queryByRole('button', { name: loc.playlists.removeCurrent })).toBeNull();
  });
});
