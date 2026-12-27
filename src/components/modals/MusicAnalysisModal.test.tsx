import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../../i18n';
import { audioReport } from '../../test/audioReport';
import { installCanvasMock, type CanvasMock } from '../../test/canvasMock';
import { invokeMock } from '../../test/ipcMock';
import { MusicAnalysisModal, type MusicAnalysisModalProps } from './MusicAnalysisModal';

const t = getTranslations('en').audioReport;

function open(props: Partial<MusicAnalysisModalProps> = {}) {
  render(
    <MusicAnalysisModal
      isOpen
      onClose={vi.fn()}
      trackPath={'C:\\Music\\Album\\02 - Song.flac'}
      trackTitle="Song"
      trackArtist="Artist"
      currentTimeMs={0}
      onSeek={vi.fn()}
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
      isOpen
      onClose={vi.fn()}
      trackId={trackId}
      trackPath={`/music/${trackId}.flac`}
      currentTimeMs={0}
      onSeek={vi.fn()}
      initialTab={initialTab}
    />
  );
  const chordsOf = (trackId: number, chord: string) => ({
    track_id: trackId, bpm: 120, key: 'C', camelot: '8B',
    chords: [{ start_ms: 0, end_ms: 2000, chord, root: chord, quality: 'maj', confidence: 1 }],
  });
  afterEach(cleanup);

  // jsdom has no scrollTo, which the chord chart calls.
  beforeEach(() => {
    HTMLElement.prototype.scrollTo = vi.fn() as unknown as typeof HTMLElement.prototype.scrollTo;
  });

  it('ignores chords recalculated for the previous track', async () => {
    let finish: (value: unknown) => void = () => {};
    invokeMock.mockImplementation(async (cmd: string, args?: { trackId: number }) => {
      if (cmd === 'get_cached_chords') return chordsOf(args!.trackId, args!.trackId === 1 ? 'C' : 'G');
      if (cmd === 'detect_track_chords') return new Promise((resolve) => { finish = resolve; });
      return null;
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

  it('offers to separate a track without stems after one that has them', async () => {
    invokeMock.mockImplementation(async (cmd: string, args?: { trackId: number }) =>
      cmd === 'get_track_stems' && args!.trackId === 1 ? { track_id: 1, model_name: 'htdemucs' } : null);
    const { rerender } = render(modal(1, 'stems'));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('get_stem_mixer_state'));
    expect(screen.queryByRole('button', { name: getTranslations('en').stems.startSeparation })).toBeNull();

    rerender(modal(2, 'stems'));

    expect(await screen.findByRole('button', { name: getTranslations('en').stems.startSeparation })).toBeTruthy();
  });
});
