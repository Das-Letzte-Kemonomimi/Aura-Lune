// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { NO_ZOOM_DATA } from '../../../components/player/waveformDetail';
import { PlayerProgressSection, type PlayerProgressSectionProps } from './PlayerProgressSection';
import { getTranslations } from '../../../i18n';
import { DEFAULT_PLAYBACK_STATUS } from '../../../types/player';

const loc = getTranslations('en');

function makeProps(overrides: Partial<PlayerProgressSectionProps> = {}): PlayerProgressSectionProps {
  return {
    loc,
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
    setIsLoopEditorOpen: vi.fn(),
    handleSeek: vi.fn(),
    handleSeekPreview: vi.fn(),
    handleSeekCommit: vi.fn(),
    handleSeekCancel: vi.fn(),
    trackWaveformZoom: NO_ZOOM_DATA,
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

  it('previews while the wave is dragged and seeks once on release', () => {
    const handleSeekPreview = vi.fn();
    const handleSeekCommit = vi.fn();
    render(<PlayerProgressSection {...makeProps({ handleSeekPreview, handleSeekCommit })} />);
    const bar = screen.getByRole('slider', { name: loc.bottomDock.seekLabel });
    vi.spyOn(bar.querySelector('canvas')!, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width: 400, height: 64, right: 400, bottom: 64, x: 0, y: 0, toJSON: () => {},
    });

    fireEvent.pointerDown(bar, { clientX: 100, button: 0, pointerId: 1 });
    fireEvent.pointerMove(bar, { clientX: 200, pointerId: 1 });
    expect(handleSeekPreview).toHaveBeenLastCalledWith(62000);
    expect(handleSeekCommit).not.toHaveBeenCalled();

    fireEvent.pointerUp(bar, { clientX: 200, pointerId: 1 });
    expect(handleSeekCommit).toHaveBeenCalledTimes(1);
    expect(handleSeekCommit).toHaveBeenCalledWith(62000);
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
    fireEvent.click(screen.getByRole('button', { name: 'Solo 1:00.000' }));
    expect(handleSeek).toHaveBeenLastCalledWith(60000);
    fireEvent.doubleClick(screen.getByRole('button', { name: 'A' }));
    expect(setIsLoopEditorOpen).toHaveBeenCalledWith(true);
  });
});
