// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PlayerProgressSection, type PlayerProgressSectionProps } from './PlayerProgressSection';
import { getTranslations } from '../../../i18n';
import { DEFAULT_PLAYBACK_STATUS } from '../../../types/player';

const loc = getTranslations('en');

function makeProps(overrides: Partial<PlayerProgressSectionProps> = {}): PlayerProgressSectionProps {
  return {
    loc,
    language: 'en',
    status: {
      ...DEFAULT_PLAYBACK_STATUS,
      state: 'Paused',
      position_ms: 83000,
      duration_ms: 124000,
    },
    loopPointA: null,
    loopPointB: null,
    trackWaveformPeaks: [20, 50, 80, 40],
    trackWaveformBands: null,
    isWaveformLoading: false,
    currentBookmark: null,
    currentTrackBookmarks: [],
    formatTime: (ms) => {
      const totalSec = Math.floor(ms / 1000);
      const min = Math.floor(totalSec / 60);
      const sec = totalSec % 60;
      return `${min}:${sec < 10 ? '0' : ''}${sec}`;
    },
    formatTimeMs: (ms) => `${ms}ms`,
    setIsLoopEditorOpen: vi.fn(),
    handleSeek: vi.fn(),
    showMessage: vi.fn(),
    ...overrides,
  };
}

describe('PlayerProgressSection', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('previews while the seek bar is dragged and seeks once on release', () => {
    const handleSeekPreview = vi.fn();
    const handleSeekCommit = vi.fn();
    render(<PlayerProgressSection {...makeProps({ handleSeekPreview, handleSeekCommit })} />);
    const bar = screen.getByRole('slider', { name: loc.bottomDock.seekLabel });

    fireEvent.change(bar, { target: { value: '90000' } });
    expect(handleSeekPreview).toHaveBeenCalledWith(90000);
    expect(handleSeekCommit).not.toHaveBeenCalled();

    fireEvent.mouseUp(bar);
    expect(handleSeekCommit).toHaveBeenCalledTimes(1);
  });

  it('does not commit duplicate seeks when pointerUp is followed by mouseUp', () => {
    const handleSeekCommit = vi.fn();
    render(<PlayerProgressSection {...makeProps({ handleSeekCommit })} />);
    const bar = screen.getByRole('slider', { name: loc.bottomDock.seekLabel });

    fireEvent.pointerUp(bar);
    fireEvent.mouseUp(bar);
    expect(handleSeekCommit).toHaveBeenCalledTimes(1);
  });

  it('jumps to loop points and bookmarks from their markers', () => {
    const handleSeek = vi.fn();
    const setIsLoopEditorOpen = vi.fn();
    render(
      <PlayerProgressSection
        {...makeProps({
          handleSeek,
          setIsLoopEditorOpen,
          loopPointA: 1000,
          loopPointB: 5000,
          currentTrackBookmarks: [{ id: 1, track_id: 1, name: 'Solo', position_ms: 60000, created_at: 0 }],
        })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'B' }));
    expect(handleSeek).toHaveBeenLastCalledWith(5000);
    fireEvent.click(screen.getByRole('button', { name: 'Solo 60000ms' }));
    expect(handleSeek).toHaveBeenLastCalledWith(60000);
    fireEvent.doubleClick(screen.getByRole('button', { name: 'A' }));
    expect(setIsLoopEditorOpen).toHaveBeenCalledWith(true);
  });
});
