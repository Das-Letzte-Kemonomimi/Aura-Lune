import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../../i18n';
import { audioReport } from '../../test/audioReport';
import { installCanvasMock, type CanvasMock } from '../../test/canvasMock';
import { invokeMock } from '../../test/ipcMock';
import { stemMixerState } from '../../test/stemMixer';
import { MusicAnalysisModal, type MusicAnalysisModalProps } from './MusicAnalysisModal';

const t = getTranslations('en').audioReport;

const DEFAULTS = {
  currentTimeMs: 0,
  durationMs: 180_000,
  isPlaying: false,
  playbackSpeed: 1,
  pitchSemitones: 0,
  initialTab: 'audio',
  onNotify: vi.fn(),
  onSeek: vi.fn(),
  onSetLoop: vi.fn(),
  onOpenStemProject: vi.fn(),
  onOpenCreateProject: vi.fn(),
  currentLang: 'en',
} as const satisfies Partial<MusicAnalysisModalProps>;

function open(props: Partial<MusicAnalysisModalProps> = {}) {
  render(
    <MusicAnalysisModal
      onClose={vi.fn()}
      trackPath={'C:\\Music\\Album\\02 - Song.flac'}
      trackTitle="Song"
      trackArtist="Artist"
      {...DEFAULTS}
      {...props}
    />,
  );
}

describe('MusicAnalysisModal: the audio report', () => {
  let canvas: CanvasMock;
  beforeEach(() => {
    canvas = installCanvasMock();
    invokeMock.mockImplementation(async (cmd) => (cmd === 'analyze_audio_file' ? audioReport() : null));
  });
  afterEach(() => {
    cleanup();
    canvas.restore();
  });

  it('ends the measuring when the window closes, not when another tab is opened', async () => {
    const path = 'C:\\Music\\Album\\02 - Song.flac';
    open();
    await screen.findByText('-13.48 LUFS');

    fireEvent.click(screen.getByRole('tab', { name: getTranslations('en').analysis.tabProjects }));
    expect(invokeMock).not.toHaveBeenCalledWith('cancel_audio_report', expect.anything());

    cleanup();
    expect(invokeMock).toHaveBeenCalledWith('cancel_audio_report', { path });
  });

  it('opens on the report of the file', async () => {
    open();
    expect(screen.getByRole('tab', { name: t.tab }).getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByText('-13.48 LUFS')).toBeTruthy();
    expect(screen.getByText('02 - Song.flac')).toBeTruthy();
    expect(screen.getByText('FLAC, Lossless')).toBeTruthy();
    expect(screen.getByRole('img', { name: /Spectrogram/ })).toBeTruthy();
  });

  it('explains a value on request and closes with Escape', async () => {
    open();
    const button = await screen.findByRole('button', { name: `Explain: ${t.dynamicRange}` });
    fireEvent.click(button);
    const tip = screen.getByRole('dialog', { name: t.dynamicRange });
    expect(within(tip).getByText(t.info.dynamicRange)).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: t.dynamicRange })).toBeNull();
  });

  it('draws one channel alone', async () => {
    open();
    await screen.findByRole('tab', { name: t.left });
    const drawn = () => canvas.calls.filter((call) => call === 'putImageData').length;
    const before = drawn();
    fireEvent.click(screen.getByRole('tab', { name: t.left }));
    expect(screen.getByRole('tab', { name: t.left }).getAttribute('aria-selected')).toBe('true');
    expect(drawn()).toBe(before + 1);
  });

  it('shows the title of a streamed track, not an address', async () => {
    open({ trackPath: 'auralune-provider://youtube/track/abc' });
    expect(await screen.findByText(t.streamedHint)).toBeTruthy();
    expect(screen.queryByText(/auralune-provider/)).toBeNull();
  });

  it('explains why live radio has no report', () => {
    open({ trackPath: 'https://radio.example/stream' });
    expect(screen.getByText(t.radioTitle)).toBeTruthy();
    expect(invokeMock).not.toHaveBeenCalledWith('analyze_audio_file', expect.anything());
  });

  it('says when a file cannot be measured', async () => {
    invokeMock.mockRejectedValue({ code: 'engine', message: 'The file holds no audio' });
    open();
    expect((await screen.findByRole('alert')).textContent).toContain('The file holds no audio');
  });
});

describe('MusicAnalysisModal: a track change', () => {
  const modal = (trackId: number, initialTab: 'chords' | 'stems') => (
    <MusicAnalysisModal
      onClose={vi.fn()}
      trackId={trackId}
      trackPath={`/music/${trackId}.flac`}
      {...DEFAULTS}
      initialTab={initialTab}
    />
  );
  const chordsOf = (trackId: number, chord: string) => ({
    track_id: trackId, bpm: 120, key: 'C', camelot: '8B',
    chords: [{ start_ms: 0, end_ms: 2000, chord, root: chord, quality: 'maj', bar: 1, beat: 1, confidence: 1 }],
  });
  afterEach(cleanup);

  // jsdom has no scrollTo, which the chord chart calls.
  beforeEach(() => {
    HTMLElement.prototype.scrollTo = vi.fn();
  });

  it('ignores chords recalculated for the previous track', async () => {
    let finish: (value: unknown) => void = () => {};
    invokeMock.mockImplementation(async (cmd: string, args?: { trackId: number; forceRecompute: boolean }) => {
      if (cmd !== 'detect_track_chords') return null;
      if (args!.forceRecompute) return new Promise((resolve) => { finish = resolve; });
      return chordsOf(args!.trackId, args!.trackId === 1 ? 'C' : 'G');
    });
    const { rerender } = render(modal(1, 'chords'));
    await screen.findAllByText('C');
    fireEvent.click(screen.getByRole('button', { name: getTranslations('en').player.recomputeChordsTooltip }));
    rerender(modal(2, 'chords'));
    await screen.findAllByText('G');

    await act(async () => finish(chordsOf(1, 'F')));

    expect(screen.queryAllByText('F')).toHaveLength(0);
    expect(screen.queryAllByText('G').length).toBeGreaterThan(0);
  });

  it('copies the chords and says so', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'export_chords_file' ? 'C | G' : chordsOf(1, 'C')));
    render(modal(1, 'chords'));

    fireEvent.click(await screen.findByRole('button', { name: getTranslations('en').player.copyChords }));
    expect(await screen.findByRole('button', { name: getTranslations('en').common.copied })).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith('C | G');
    vi.unstubAllGlobals();
  });

  it('shows a renamed chord with the quality the backend gives it', async () => {
    let chord = 'C';
    invokeMock.mockImplementation(async (cmd: string, args?: { overridesJson: string }) => {
      if (cmd === 'save_chord_overrides') chord = (JSON.parse(args!.overridesJson) as { chord: string }[])[0].chord;
      if (cmd === 'detect_track_chords') return chordsOf(1, chord);
      const stored = chordsOf(1, chord);
      return cmd === 'get_cached_chords' ? { ...stored, chords: [{ ...stored.chords[0], quality: 'min', confidence: 0.4 }] } : null;
    });
    render(modal(1, 'chords'));
    await screen.findAllByText('C');
    fireEvent.click(screen.getByRole('button', { name: getTranslations('en').common.edit }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Cm' } });
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });

    expect(await screen.findByText('40%')).toBeTruthy();
    expect(screen.getAllByText('Cm').length).toBeGreaterThan(0);
  });

  it('offers to separate a track without stems after one that has them', async () => {
    invokeMock.mockImplementation(async (cmd: string, args?: { trackId: number }) => {
      if (cmd === 'get_stem_mixer_state') return stemMixerState();
      return cmd === 'get_track_stems' && args!.trackId === 1 ? { track_id: 1, model_name: 'htdemucs' } : null;
    });
    const { rerender } = render(modal(1, 'stems'));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('get_stem_mixer_state'));
    expect(screen.queryByRole('button', { name: getTranslations('en').stems.startSeparation })).toBeNull();

    rerender(modal(2, 'stems'));

    expect(await screen.findByRole('button', { name: getTranslations('en').stems.startSeparation })).toBeTruthy();
  });
});
