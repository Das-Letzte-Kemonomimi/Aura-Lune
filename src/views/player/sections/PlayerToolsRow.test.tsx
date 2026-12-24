// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PlayerToolsRow, type PlayerToolsRowProps } from './PlayerToolsRow';
import { getTranslations } from '../../../i18n';
import { DEFAULT_PLAYBACK_STATUS } from '../../../types/player';

afterEach(cleanup);

const loc = getTranslations('en');

function makeProps(overrides: Partial<PlayerToolsRowProps> = {}): PlayerToolsRowProps {
  return {
    loc,
    status: { ...DEFAULT_PLAYBACK_STATUS, state: 'Paused', position_ms: 5000 },
    activeTrackId: 1,
    currentBookmark: null,
    currentTrackBookmarks: [],
    formatTime: (ms) => `${Math.floor(ms / 1000)}s`,
    formatTimeMs: (ms) => `${ms}ms`,
    handleDeleteBookmark: vi.fn(),
    handleEngineChange: vi.fn(),
    handleOpenCreateStemProject: vi.fn(),
    handleRestoreOriginalTrack: vi.fn(),
    handleSaveBookmark: vi.fn(),
    loopPointA: null,
    loopPointB: null,
    practiceSession: { phase: 'idle', pass: 0, tempoPercent: 100, bpm: null },
    setIsAnalysisModalOpen: vi.fn(),
    setIsAudioPathModalOpen: vi.fn(),
    setIsBookmarksModalOpen: vi.fn(),
    setIsExportOpen: vi.fn(),
    setIsHarmonicSuggesterOpen: vi.fn(),
    setIsKeyBpmModalOpen: vi.fn(),
    setIsLoopEditorOpen: vi.fn(),
    setIsPracticeModeOpen: vi.fn(),
    setLoopPointA: vi.fn(),
    setLoopPointB: vi.fn(),
    showMessage: vi.fn(),
    ...overrides,
  };
}

const button = (name: string) => screen.getByRole('button', { name });

describe('PlayerToolsRow loop', () => {
  it('sets a loop point at the current position', () => {
    const props = makeProps();
    render(<PlayerToolsRow {...props} />);
    fireEvent.click(button('A'));
    expect(props.setLoopPointA).toHaveBeenCalledWith(5000);
    expect(props.showMessage).toHaveBeenCalledWith(loc.player.pointAUpdatedMsg.replace('{0}', '5000ms'));
  });

  it('marks the points that are set and clears both', () => {
    const props = makeProps({ loopPointA: 1000 });
    render(<PlayerToolsRow {...props} />);
    expect(button('A').getAttribute('aria-pressed')).toBe('true');
    expect(button('B').getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(button(loc.player.clearLoop));
    expect(props.setLoopPointA).toHaveBeenCalledWith(null);
    expect(props.setLoopPointB).toHaveBeenCalledWith(null);
  });
});

describe('PlayerToolsRow bookmarks', () => {
  const point = { id: 1, track_id: 1, name: 'P', position_ms: 1000, created_at: 0 };

  it('saves a bookmark on click and opens the points from the button beside it or a right-click', () => {
    const props = makeProps();
    render(<PlayerToolsRow {...props} />);
    const save = button(loc.player.bookmark);

    fireEvent.click(save);
    expect(props.handleSaveBookmark).toHaveBeenCalledTimes(1);
    expect(props.setIsBookmarksModalOpen).not.toHaveBeenCalled();

    fireEvent.click(button(loc.player.bookmarkOptions));
    fireEvent.contextMenu(save);
    expect(props.setIsBookmarksModalOpen).toHaveBeenCalledTimes(2);
  });

  it('shows how many points the song has', () => {
    render(<PlayerToolsRow {...makeProps({ currentTrackBookmarks: [point, { ...point, id: 2 }] })} />);
    expect(button(loc.player.bookmarksModalTitle.replace('{0}', '2')).textContent).toBe('2');
  });

  it('deletes the saved position', () => {
    const props = makeProps({ currentBookmark: 9000 });
    render(<PlayerToolsRow {...props} />);
    fireEvent.click(button(loc.player.bookmarkDelete));
    expect(props.handleDeleteBookmark).toHaveBeenCalledTimes(1);
  });

  it('explains that a song is needed instead of opening an empty list', () => {
    const props = makeProps({ activeTrackId: null });
    render(<PlayerToolsRow {...props} />);
    fireEvent.click(button(loc.player.bookmarkOptions));
    expect(props.setIsBookmarksModalOpen).not.toHaveBeenCalled();
    expect(props.showMessage).toHaveBeenCalledWith(loc.player.loadTrackToManageBookmarks, true);
  });
});

describe('PlayerToolsRow tools', () => {
  it('switches the engine and opens the export dialog', () => {
    const props = makeProps();
    render(<PlayerToolsRow {...props} />);
    fireEvent.click(screen.getByRole('tab', { name: 'SoundTouch' }));
    expect(props.handleEngineChange).toHaveBeenLastCalledWith('SoundTouch');
    fireEvent.click(screen.getByRole('tab', { name: 'RB R2' }));
    expect(props.handleEngineChange).toHaveBeenLastCalledWith('RubberBand');
    fireEvent.click(screen.getByRole('tab', { name: 'RB R3' }));
    expect(props.handleEngineChange).toHaveBeenLastCalledWith('RubberBandR3');
    fireEvent.click(button(loc.nav.export));
    expect(props.setIsExportOpen).toHaveBeenCalledWith(true);
  });

  it('shows the progress of a running practice session', () => {
    render(<PlayerToolsRow {...makeProps({ practiceSession: { phase: 'running', pass: 3, tempoPercent: 80, bpm: 120 } })} />);
    const practice = button(loc.practice.progress.replace('{0}', '3').replace('{1}', '80'));
    expect(practice.getAttribute('aria-pressed')).toBe('true');
  });

  it('offers the way back to the original song while a stem mix plays', () => {
    const props = makeProps({ status: { ...DEFAULT_PLAYBACK_STATUS, is_stems_active: true } });
    render(<PlayerToolsRow {...props} />);
    fireEvent.click(screen.getByTitle(loc.player.returnToOriginalTooltip));
    expect(props.handleRestoreOriginalTrack).toHaveBeenCalledTimes(1);
  });

  it('opens the Key & BPM, Analysis and Harmonic DJ dialogs from the analysis menu', () => {
    const props = makeProps();
    render(<PlayerToolsRow {...props} />);
    const pick = (name: string) => {
      fireEvent.click(button(loc.nav.analysisBtn));
      fireEvent.click(screen.getByRole('menuitem', { name }));
    };
    pick(loc.nav.keyBpmBtn);
    expect(props.setIsKeyBpmModalOpen).toHaveBeenCalledWith(true);
    pick(loc.nav.analysisBtn);
    expect(props.setIsAnalysisModalOpen).toHaveBeenCalledWith(true);
    pick(loc.nav.harmonicDj);
    expect(props.setIsHarmonicSuggesterOpen).toHaveBeenCalledWith(true);
  });
});

describe('PlayerToolsRow audio path', () => {
  it('opens the inspector', () => {
    const props = makeProps();
    render(<PlayerToolsRow {...props} />);
    fireEvent.click(button(loc.player.audioPath));
    expect(props.setIsAudioPathModalOpen).toHaveBeenCalledWith(true);
  });
});
