import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { getTranslations } from '../../i18n';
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
      isOpen
      onClose={vi.fn()}
      currentTrack={null}
      libraryTracks={library}
      onPlayTrack={vi.fn()}
      onEnqueueTrack={vi.fn()}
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
