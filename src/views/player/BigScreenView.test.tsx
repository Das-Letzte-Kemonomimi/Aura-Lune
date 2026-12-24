import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, fireEvent, cleanup, screen, within } from '@testing-library/react';
import { BigScreenView, type BigScreenViewProps } from './BigScreenView';
import { installCanvasMock } from '../../test/canvasMock';
import { invokeMock } from '../../test/ipcMock';
import { resetLyricsStoreForTests } from '../../components/player/lyricsStore';
import { DEFAULT_PLAYBACK_STATUS, type PlaybackStatus } from '../../types/player';
import type { PlaybackQueue } from '../../types/queue';

const makeStatus = (overrides: Partial<PlaybackStatus> = {}): PlaybackStatus => ({
  ...DEFAULT_PLAYBACK_STATUS,
  state: 'Playing',
  position_ms: 12_750,
  duration_ms: 180_000,
  volume: 0.8,
  current_track: {
    id: 'q-1',
    track_id: 7,
    uri: '/music/song.flac',
    title: 'Test Track',
    artist: 'Test Artist',
    album: 'Test Album',
    duration_ms: 180_000,
  },
  ...overrides,
});

const EMPTY_QUEUE: PlaybackQueue = {
  items: [],
  current_index: null,
  loop_mode: 'None',
  shuffle: false,
  shuffle_order: [],
  shuffle_cursor: 0,
};

const makeProps = (overrides: Partial<BigScreenViewProps> = {}): BigScreenViewProps => ({
  title: 'Test Track',
  artist: 'Test Artist',
  album: 'Test Album',
  trackPath: '/music/song.flac',
  status: makeStatus(),
  currentPlayingTrack: null,
  currentAlbum: null,
  activeTrackKeyBpm: null,
  dspCombination: {
    pitchSt: 0,
    tempoRatio: 1,
    rateRatio: 1,
    rateSemitones: 0,
    totalPitchSemitones: 0,
    totalSpeedRatio: 1,
    totalKey: null,
    totalBpm: null,
    hasPitch: false,
    hasTempo: false,
    hasRate: false,
    isCombined: false,
    engine: 'Bypass',
  },
  queue: EMPTY_QUEUE,
  visualMode: 'cover',
  onVisualModeChange: () => {},
  vinylRpm: 33,
  onVinylRpmChange: () => {},
  tapeType: 'TYPE_II',
  onTapeTypeChange: () => {},
  tapeSpeed: '7.5',
  onTapeSpeedChange: () => {},
  sleepTimerRemainingSec: null,
  sleepTimerTargetMode: null,
  setIsAudioPathModalOpen: () => {},
  setIsLoopEditorOpen: () => {},
  handleToggleStopAfterCurrent: () => {},
  handleCancelSleepTimer: () => {},
  handleOpenAlbumInLibrary: () => {},
  showMessage: () => {},
  onToggleVolumeUnit: () => {},
  onToggleShuffle: () => {},
  onCycleLoopMode: () => {},
  onOpenLoFiModal: () => {},
  onPlayPause: () => {},
  onPrev: () => {},
  onNext: () => {},
  onSeek: () => {},
  onVolumeChange: () => {},
  onToggleMute: () => {},
  formatVolumeValue: (g: number) => `${Math.round(g * 100)}%`,
  onClose: () => {},
  ...overrides,
});

describe('BigScreenView HUD visibility timer & guards', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    installCanvasMock();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('hides the HUD after 3.5 s while playing even when parent re-renders continuously with fresh callbacks', () => {
    const onClose = vi.fn();
    const onPlayPause = vi.fn();

    const makeTickProps = (posMs: number) =>
      makeProps({
        status: makeStatus({ position_ms: posMs }),
        onPlayPause: () => onPlayPause(),
        onClose: () => onClose(),
      });

    const { container, rerender } = render(<BigScreenView {...makeTickProps(0)} />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain('cursor-default');

    // Simulate parent re-renders every 250 ms over 3.25 s with inline callback identities
    for (let elapsed = 250; elapsed < 3500; elapsed += 250) {
      act(() => {
        vi.advanceTimersByTime(250);
        rerender(<BigScreenView {...makeTickProps(elapsed)} />);
      });
      expect(root.className).toContain('cursor-default');
    }

    // Completing 3.5 s hides the HUD
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(root.className).toContain('cursor-none');

    // Moving the mouse reveals the HUD again
    act(() => {
      fireEvent.mouseMove(window);
    });
    expect(root.className).toContain('cursor-default');

    // Window key handlers invoke the latest callbacks
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps HUD visible when pinned with H or pointer is hovering chrome', () => {
    const { container } = render(<BigScreenView {...makeProps()} />);
    const root = container.firstElementChild as HTMLElement;

    // Pin via H shortcut
    act(() => {
      fireEvent.keyDown(window, { key: 'h' });
      vi.advanceTimersByTime(4000);
    });
    expect(root.className).toContain('cursor-default');

    // Unpin via H, hover the top HUD (Close button container), and confirm HUD stays visible
    act(() => {
      fireEvent.keyDown(window, { key: 'h' });
    });
    const hudBar = screen.getByRole('toolbar', { name: 'Full screen' });
    act(() => {
      fireEvent.pointerEnter(hudBar);
      vi.advanceTimersByTime(4000);
    });
    expect(root.className).toContain('cursor-default');

    act(() => {
      fireEvent.pointerLeave(hudBar);
      vi.advanceTimersByTime(3600);
    });
    expect(root.className).toContain('cursor-none');
  });

  it('does not close BigScreen on Escape while a modal [role="dialog"] is open above it', () => {
    const onClose = vi.fn();
    render(
      <>
        <BigScreenView {...makeProps({ onClose })} />
        <div role="dialog" aria-label="Cover Picker" />
      </>,
    );

    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
      fireEvent.keyDown(window, { key: 'v' });
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('cancels a waveform drag on Escape without closing Full Screen, then closes on the next Escape', () => {
    const onClose = vi.fn();
    const onSeek = vi.fn();
    const onSeekCommit = vi.fn();
    render(
      <BigScreenView
        {...makeProps({
          onClose,
          onSeek,
          onSeekCommit,
          waveformPeaks: [0.2, 0.5, 0.8, 0.4, 0.6],
        })}
      />,
    );

    const slider = within(screen.getByRole('region', { name: 'Now Playing' })).getByRole('slider');
    vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      width: 200,
      top: 0,
      bottom: 64,
      right: 200,
      height: 64,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    act(() => {
      fireEvent.pointerDown(slider, { button: 0, clientX: 40, pointerId: 1 });
    });
    act(() => {
      fireEvent.pointerMove(window, { clientX: 120, pointerId: 1 });
      fireEvent.keyDown(window, { key: 'Escape' });
    });

    expect(onClose).not.toHaveBeenCalled();
    expect(onSeek).not.toHaveBeenCalled();
    expect(onSeekCommit).not.toHaveBeenCalled();

    act(() => {
      fireEvent.pointerUp(slider, { clientX: 120, pointerId: 1 });
    });
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSeek).not.toHaveBeenCalled();
    expect(onSeekCommit).not.toHaveBeenCalled();
  });
});

describe('BigScreenView showcase, queue & shortcuts', () => {
  beforeEach(() => {
    localStorage.clear();
    installCanvasMock();
    resetLyricsStoreForTests();
  });
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('cycles all 4 visual showcase modes (Cover, Vinyl, Tape, VU Meter) and invokes controlled handler', () => {
    const onVisualModeChange = vi.fn();
    render(<BigScreenView {...makeProps({ visualMode: 'cover', onVisualModeChange })} />);

    fireEvent.click(screen.getByRole('tab', { name: 'Vinyl' }));
    expect(onVisualModeChange).toHaveBeenCalledWith('turntable');

    fireEvent.click(screen.getByRole('tab', { name: 'Tape' }));
    expect(onVisualModeChange).toHaveBeenCalledWith('tape');

    fireEvent.click(screen.getByRole('tab', { name: 'VU' }));
    expect(onVisualModeChange).toHaveBeenCalledWith('vumeter');

    fireEvent.keyDown(window, { key: 'v' });
    expect(onVisualModeChange).toHaveBeenCalledWith('turntable');
  });

  it('keeps the song, its time and the seek bar on the display while the controls are hidden', () => {
    vi.useFakeTimers();
    const { container } = render(<BigScreenView {...makeProps()} />);
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    vi.useRealTimers();

    expect((container.firstElementChild as HTMLElement).className).toContain('cursor-none');
    const display = within(screen.getByRole('region', { name: 'Now Playing' }));
    expect(display.getByRole('heading', { name: 'Test Track' }).closest('.opacity-0')).toBeNull();
    expect(display.getByRole('img', { name: '00:12' }).closest('.opacity-0')).toBeNull();
    expect(display.getByRole('slider').closest('.opacity-0')).toBeNull();
  });

  it('opens the audio path from the lamp that names what changes the sound', () => {
    const setIsAudioPathModalOpen = vi.fn();
    render(<BigScreenView {...makeProps({ setIsAudioPathModalOpen, status: makeStatus({ processing_stages: ['limiter'] }) })} />);
    fireEvent.click(screen.getByRole('button', { name: 'DSP' }));
    expect(setIsAudioPathModalOpen).toHaveBeenCalledWith(true);
  });

  it('offers cover actions in the More menu, but not for radio', () => {
    const onMatchCover = vi.fn();
    const props = makeProps({ onMatchCover, onUploadCover: vi.fn(), onCreateStemProject: vi.fn() });
    const { rerender } = render(<BigScreenView {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Match Cover' }));
    expect(onMatchCover).toHaveBeenCalledTimes(1);

    rerender(<BigScreenView {...props} isRadioStream />);
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Create Stem Project (Moises Studio)']);
  });

  it('shows an open panel instead of the deck when there is no room for both', () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600);
    localStorage.setItem('auralune_bigscreen_side_panel', 'none');

    render(<BigScreenView {...makeProps({ visualMode: 'turntable' })} />);
    expect(screen.getByRole('button', { name: '33⅓' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'q' });
    expect(screen.getByText('Up Next Queue')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '33⅓' })).toBeNull();

    width.mockRestore();
    vi.unstubAllGlobals();
  });

  it('opens the Up Next queue panel (button or Q key) and plays a clicked upcoming track', () => {
    const onPlayQueueIndex = vi.fn();
    const queue: PlaybackQueue = {
      items: [
        { id: '1', track_id: 1, uri: '/a.flac', title: 'First Song', artist: 'Artist A', album: null, duration_ms: 150_000 },
        { id: '2', track_id: 2, uri: '/b.flac', title: 'Second Song', artist: 'Artist B', album: null, duration_ms: 210_000 },
      ],
      current_index: 0,
      loop_mode: 'None',
      shuffle: false,
      shuffle_order: [],
      shuffle_cursor: 0,
    };

    render(<BigScreenView {...makeProps({ queue, onPlayQueueIndex })} />);

    fireEvent.keyDown(window, { key: 'q' });
    expect(screen.getByText('Up Next Queue')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Second Song/i }));
    expect(onPlayQueueIndex).toHaveBeenCalledWith(1, queue.items[1]);
  });
});

describe('BigScreenView karaoke', () => {
  beforeEach(() => {
    localStorage.clear();
    installCanvasMock();
    resetLyricsStoreForTests();
  });
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  const serveLyrics = (lines: unknown[]) =>
    invokeMock.mockImplementation((cmd: string) =>
      Promise.resolve(
        {
          get_lyrics: { is_synced: true, lines, plain_lyrics: null, source: 'local_lrc' },
          get_status: { is_stems_active: false },
          list_stem_projects: [],
        }[cmd],
      ),
    );

  it('lets a text field opened over Big Screen have its spaces and ignores cinema letter keys', () => {
    const onVisualModeChange = vi.fn();
    render(
      <>
        <BigScreenView {...makeProps({ visualMode: 'cover', onVisualModeChange })} />
        <input aria-label="search" />
      </>,
    );

    const input = screen.getByLabelText('search');
    // `true`: nobody cancelled the key, so the space and letter are typed cleanly.
    expect(fireEvent.keyDown(input, { code: 'Space', key: ' ' })).toBe(true);
    expect(fireEvent.keyDown(input, { code: 'KeyV', key: 'v' })).toBe(true);
    expect(onVisualModeChange).not.toHaveBeenCalled();
  });

  it('fills the current line word by word and says when there are no stems', async () => {
    serveLyrics([
      {
        time_ms: 12_000,
        text: 'When the night',
        words: [
          { time_ms: 12_000, end_ms: 12_500, text: 'When ' },
          { time_ms: 12_500, end_ms: 13_000, text: 'the ' },
          { time_ms: 13_000, end_ms: 13_500, text: 'night' },
        ],
      },
    ]);
    const { container } = render(<BigScreenView {...makeProps()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Karaoke' }));

    expect(await screen.findByText(/no separated vocals/)).toBeTruthy();
    const sung = [...container.querySelectorAll<HTMLElement>('[data-piece]')].map((el) => el.style.getPropertyValue('--sung'));
    expect(sung).toEqual(['100.0%', '50.0%', '0.0%']);
  });

  it('estimates how far a line without word times has been sung', async () => {
    serveLyrics([{ time_ms: 12_000, text: 'When the night' }]);
    const { container } = render(<BigScreenView {...makeProps()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Karaoke' }));

    await screen.findByText(/no separated vocals/);
    expect(container.querySelector('[aria-current]')?.textContent).toBe('When the night');
    const sung = [...container.querySelectorAll<HTMLElement>('[data-piece]')].map((el) => el.style.getPropertyValue('--sung'));
    expect(sung).toEqual(['100.0%', '100.0%', expect.stringMatching(/^14\./)]);
  });

  it('jumps to bookmarks and loop points from the waveform', () => {
    const onSeek = vi.fn();
    render(
      <BigScreenView
        {...makeProps({
          onSeek,
          loopPointA: 30_000,
          trackBookmarks: [{ id: 1, track_id: 7, name: 'Solo', position_ms: 90_000, created_at: 0 }],
        })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Solo 1:30.000' }));
    expect(onSeek).toHaveBeenLastCalledWith(90_000);
    fireEvent.click(screen.getByRole('button', { name: 'A' }));
    expect(onSeek).toHaveBeenLastCalledWith(30_000);
  });

});
