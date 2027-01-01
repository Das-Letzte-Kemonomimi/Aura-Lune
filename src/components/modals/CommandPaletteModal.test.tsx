// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CommandPaletteModal } from './CommandPaletteModal';
import { getTranslations } from '../../i18n';
import { SHORTCUTS_STORAGE_KEY } from '../../hooks/useShortcutBindings';
import { invokeMock } from '../../test/ipcMock';
import type { AlbumRecord, TrackRecord } from '../../types/library';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const loc = getTranslations('en');

const sampleTrack: TrackRecord = {
  id: 1,
  title: 'Astral Resonance',
  artist: 'Aura',
  album_artist: 'Aura',
  album_id: 10,
  disc_no: 1,
  track_no: 1,
  bit_depth: 24,
  file_size: 2048,
  modified_time: 1,
  path: '/music/astral-resonance.flac',
  duration_ms: 180000,
  format: 'FLAC',
  sample_rate: 96000,
  channels: 2,
  play_count: 1,
  last_played_at: null,
};

const sampleAlbum: AlbumRecord = {
  id: 10,
  title: 'Astral Resonance EP',
  album_artist: 'Aura',
  year: 2025,
  cover_path: null,
};

function makeProps(overrides: Partial<React.ComponentProps<typeof CommandPaletteModal>> = {}) {
  return {
    albums: [sampleAlbum],
    isPlaying: false,
    onClose: vi.fn(),
    onPlayTrack: vi.fn(),
    onAddToQueue: vi.fn(),
    onTogglePlay: vi.fn(),
    onNext: vi.fn(),
    onPrevious: vi.fn(),
    onToggleShuffle: vi.fn(),
    onShuffleAll: vi.fn(),
    stopAfterCurrent: false,
    onToggleStopAfterCurrent: vi.fn(),
    onOpenSoundscape: vi.fn(),
    onOpenHarmonicSuggester: vi.fn(),
    onOpenAutoEq: vi.fn(),
    onOpenParametricEq: vi.fn(),
    onOpenDynamicsStudio: vi.fn(),
    onOpenHealthCheck: vi.fn(),
    onSetAmbience: vi.fn(),
    onSetDspEngine: vi.fn(),
    onResetDsp: vi.fn(),
    onOpenBigScreen: vi.fn(),
    onOpenReplayGainScanner: vi.fn(),
    onOpenAudioPath: vi.fn(),
    onSelectTab: vi.fn(),
    ...overrides,
  };
}

describe('CommandPaletteModal', () => {
  beforeEach(() => {
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'query_library_tracks' ? { tracks: [sampleTrack] } : undefined));
  });

  it('defaults currentLang to English and renders Actions header on empty query', () => {
    render(<CommandPaletteModal {...makeProps()} />);

    expect(screen.getByPlaceholderText(loc.commandPalette.placeholder)).toBeTruthy();
    expect(screen.getByText(loc.library.actions)).toBeTruthy();
    expect(screen.getByText(loc.library.addToQueue)).toBeTruthy();
  });

  it('groups filtered results under Tracks and Albums headers', async () => {
    render(<CommandPaletteModal {...makeProps()} />);

    const input = screen.getByRole('textbox', { name: loc.commandPalette.placeholder });
    fireEvent.change(input, { target: { value: 'Astral' } });

    expect(await screen.findByText(loc.library.tracks)).toBeTruthy();
    expect(screen.getByText(loc.library.albums)).toBeTruthy();
    expect(screen.getByText('Astral Resonance')).toBeTruthy();
    expect(screen.getByText('Astral Resonance EP')).toBeTruthy();
  });

  it('runs onPlayTrack on Enter and onAddToQueue on Shift+Enter', async () => {
    const onPlayTrack = vi.fn();
    const onAddToQueue = vi.fn();
    const onClose = vi.fn();
    render(<CommandPaletteModal {...makeProps({ onPlayTrack, onAddToQueue, onClose })} />);

    const input = screen.getByRole('textbox', { name: loc.commandPalette.placeholder });
    fireEvent.change(input, { target: { value: 'Astral' } });
    await screen.findByText('Astral Resonance');

    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(onAddToQueue).toHaveBeenCalledWith(sampleTrack);
    expect(onPlayTrack).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onPlayTrack).toHaveBeenCalledWith(sampleTrack);
  });

  it('offers both Rubber Band engines', () => {
    const props = makeProps();
    render(<CommandPaletteModal {...props} />);
    const input = screen.getByRole('textbox', { name: loc.commandPalette.placeholder });

    fireEvent.change(input, { target: { value: 'Rubber Band R2' } });
    fireEvent.click(screen.getByText(loc.commandPalette.actionDspRubberBand));
    expect(props.onSetDspEngine).toHaveBeenLastCalledWith('RubberBand');

    fireEvent.change(input, { target: { value: 'Rubber Band R3' } });
    fireEvent.click(screen.getByText(loc.commandPalette.actionDspRubberBandR3));
    expect(props.onSetDspEngine).toHaveBeenLastCalledWith('RubberBandR3');
  });

  it('finds a particle effect by its name and by what it looks like', () => {
    const props = makeProps();
    render(<CommandPaletteModal {...props} />);
    const input = screen.getByRole('textbox', { name: loc.commandPalette.placeholder });

    fireEvent.change(input, { target: { value: 'effect: aurora' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(props.onSetAmbience).toHaveBeenLastCalledWith('aurora');

    fireEvent.change(input, { target: { value: 'cherry blossom' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(props.onSetAmbience).toHaveBeenLastCalledWith('sakura');

    fireEvent.change(input, { target: { value: 'ambience' } });
    expect(screen.getAllByText(/^Particle effect: /)).toHaveLength(16);
  });

  it('finds the audio path inspector and opens it', () => {
    const props = makeProps();
    render(<CommandPaletteModal {...props} />);

    const input = screen.getByRole('textbox', { name: loc.commandPalette.placeholder });
    fireEvent.change(input, { target: { value: 'audio path' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(props.onOpenAudioPath).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('shows the keys the user chose for a command', () => {
    localStorage.setItem(SHORTCUTS_STORAGE_KEY, JSON.stringify({ nextTrack: 'KeyJ' }));
    render(<CommandPaletteModal {...makeProps()} />);
    const input = screen.getByRole('textbox', { name: loc.commandPalette.placeholder });

    fireEvent.change(input, { target: { value: loc.commandPalette.actionNext } });
    expect(screen.getByText('J')).toBeTruthy();
    fireEvent.change(input, { target: { value: loc.commandPalette.actionNavDsp } });
    expect(screen.getByText('4')).toBeTruthy();
  });

  it('keeps the command picked with the arrow keys in view, around both ends', () => {
    const scrolledTo: (string | null)[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolledTo.push(this.textContent);
    };
    render(<CommandPaletteModal {...makeProps()} />);
    const input = screen.getByRole('textbox', { name: loc.commandPalette.placeholder });

    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(scrolledTo).toEqual([
      expect.stringContaining(loc.commandPalette.actionNavDsp),
      expect.stringContaining(loc.commandPalette.actionPlay),
    ]);
  });

  it('keeps the command picked with the arrow keys while the rows scroll under a resting pointer', () => {
    Element.prototype.scrollIntoView = vi.fn();
    const props = makeProps();
    render(<CommandPaletteModal {...props} />);
    const input = screen.getByRole('textbox', { name: loc.commandPalette.placeholder });
    const row = screen.getByText(loc.commandPalette.actionNavDsp);

    fireEvent.mouseMove(row, { clientX: 50, clientY: 80 });
    fireEvent.mouseMove(row, { clientX: 50, clientY: 80 });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(props.onTogglePlay).toHaveBeenCalledOnce();

    fireEvent.mouseMove(row, { clientX: 51, clientY: 80 });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(props.onSelectTab).toHaveBeenCalledExactlyOnceWith('dsp');
  });
});
