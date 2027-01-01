import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import { HarmonicSuggesterModal, type HarmonicTrack } from './HarmonicSuggesterModal';

const loc = getTranslations('en').harmonicSuggester;
const library: HarmonicTrack[] = Array.from({ length: 150 }, (_, index) => ({
  id: index + 1,
  uri: null,
  title: `Song ${index + 1}`,
  artist: 'Artist',
  album: null,
  bpm: 120,
  initial_key: '8A',
}));

afterEach(cleanup);

it('finds a base track of a big library by its name', () => {
  render(
    <HarmonicSuggesterModal
      onClose={vi.fn()}
      currentTrack={null}
      libraryTracks={library}
      onPlayTrack={vi.fn()}
      onTrackKeyBpmUpdated={vi.fn()}
      onEnqueueNext={vi.fn()}
      onSyncTempo={vi.fn()}
      crossfadeDurationMs={0}
      onSetCrossfadeDuration={vi.fn()}
      currentLang="en"
    />,
  );
  fireEvent.change(screen.getByRole('textbox', { name: new RegExp(loc.selectBaseTrack) }), { target: { value: 'song 149' } });
  fireEvent.click(screen.getByLabelText(loc.selectBaseTrack));
  fireEvent.click(screen.getByRole('option', { name: /Song 149/ }));
  expect(screen.getByLabelText(loc.selectBaseTrack).textContent).toContain('Song 149');
});

describe('a track change during the analysis', () => {
  const song = (id: number, values: Partial<HarmonicTrack> = {}): HarmonicTrack => ({
    id, uri: `/music/${id}.flac`, title: `Playing ${id}`, artist: 'Artist', album: null, bpm: null, initial_key: null, ...values,
  });
  const oneBarMs = (bpm: number) => Math.round((60_000 / bpm) * 4);

  function setup() {
    const pending: Record<string, (value: unknown) => void> = {};
    invokeMock.mockImplementation((cmd: string, args?: { path: string }) =>
      cmd === 'detect_track_key_bpm' ? new Promise((resolve) => { pending[args!.path] = resolve; }) : Promise.resolve(null));
    const onSetCrossfadeDuration = vi.fn();
    const onTrackKeyBpmUpdated = vi.fn();
    const modal = (currentTrack: HarmonicTrack) => (
      <HarmonicSuggesterModal
        onClose={vi.fn()}
        currentTrack={currentTrack}
        libraryTracks={library}
        onPlayTrack={vi.fn()}
        onEnqueueNext={vi.fn()}
        onSyncTempo={vi.fn()}
        crossfadeDurationMs={0}
        onSetCrossfadeDuration={onSetCrossfadeDuration}
        onTrackKeyBpmUpdated={onTrackKeyBpmUpdated}
        currentLang="en"
      />
    );
    const { rerender } = render(modal(song(201)));
    return { pending, onSetCrossfadeDuration, onTrackKeyBpmUpdated, playNext: (track: HarmonicTrack) => rerender(modal(track)) };
  }

  it('keeps the tempo of the new track and reports the result for the old one', async () => {
    const { pending, onSetCrossfadeDuration, onTrackKeyBpmUpdated, playNext } = setup();
    playNext(song(202, { bpm: 100, initial_key: '8A' }));

    await act(async () => pending['/music/201.flac']({ bpm: 150, key_name: 'D Maj', camelot: '10B' }));

    fireEvent.click(screen.getByRole('button', { name: /1 Bar/ }));
    expect(onSetCrossfadeDuration).toHaveBeenCalledWith(oneBarMs(100));
    expect(onTrackKeyBpmUpdated).toHaveBeenCalledExactlyOnceWith(201, 150, '10B');
  });

  it('analyses the new track once the old analysis ends', async () => {
    const { pending, playNext } = setup();
    playNext(song(202));

    await act(async () => pending['/music/201.flac']({ bpm: 150, key_name: 'D Maj', camelot: '10B' }));

    expect(invokeMock).toHaveBeenCalledWith('detect_track_key_bpm', expect.objectContaining({ trackId: 202 }));
  });
});
