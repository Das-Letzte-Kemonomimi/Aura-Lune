import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StemMixerPanel } from './StemMixerPanel';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import { stemMixerState } from '../../test/stemMixer';
import { fmt } from '../../utils/fmt';

afterEach(cleanup);

const loc = getTranslations('en');

const startButton = () => screen.getByRole<HTMLButtonElement>('button', { name: loc.stems.startSeparation });

describe('StemMixerPanel', () => {
  it('explains that a streamed track has to be downloaded before it can be separated', () => {
    render(<StemMixerPanel currentLang="en" trackPath="auralune-provider://youtube/track/abc" />);

    expect(screen.getByText(loc.common.needsLocalFile)).toBeTruthy();
    expect(startButton().disabled).toBe(true);
  });

  it('explains that a file outside the library has to be added before it can be separated', () => {
    render(<StemMixerPanel currentLang="en" trackPath="/music/song.flac" />);

    expect(screen.getByText(loc.common.needsLocalFile)).toBeTruthy();
    expect(startButton().disabled).toBe(true);
  });

  it('offers separation for a song of the library', async () => {
    invokeMock.mockImplementation(async (command: string) => (command === 'get_stem_mixer_state' ? stemMixerState() : null));
    render(<StemMixerPanel currentLang="en" trackId={3} trackPath="/music/song.flac" />);

    expect(await screen.findByRole('button', { name: loc.stems.startSeparation })).toBeTruthy();
    expect(screen.queryByText(loc.common.needsLocalFile)).toBeNull();
    expect(startButton().disabled).toBe(false);
  });

  it('tells who waited that the separation is done', async () => {
    let finish: (stems: unknown) => void = () => {};
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'start_stem_separation') return new Promise((resolve) => { finish = resolve; });
      return command === 'get_stem_mixer_state' ? stemMixerState() : null;
    });
    render(<StemMixerPanel currentLang="en" trackId={3} trackPath="/music/song.flac" />);

    fireEvent.click(await screen.findByRole('button', { name: loc.stems.startSeparation }));
    expect(screen.getByRole('status').textContent).toBe(loc.stems.initSeparation);
    await act(async () => finish({ track_id: 3 }));
    expect(screen.getByRole('status').textContent).toBe(loc.stems.separationDone);
  });

  it('says when the original cannot be restored', async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'restore_original_track') throw new Error('no such file');
      if (command === 'get_stem_mixer_state') return { ...stemMixerState(), enabled: true };
      return command === 'get_track_stems' ? { track_id: 3 } : null;
    });
    render(<StemMixerPanel currentLang="en" trackId={3} trackPath="/music/song.flac" />);

    fireEvent.click(await screen.findByRole('button', { name: loc.stems.returnToTrackBtn }));
    expect((await screen.findByRole('alert')).textContent).toContain('no such file');
  });

  const renderLongSong = (stems: unknown, limitMs: number | null) => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'get_track_stems') return stems;
      if (command === 'get_stem_mixer_state') return stemMixerState();
      return command === 'get_stem_limit' ? limitMs : undefined;
    });
    render(<StemMixerPanel currentLang="en" trackId={3} trackPath="/music/song.flac" />);
  };
  const notice = fmt(loc.stems.limitNotice, '6');

  it('says before a separation that the stems will stop early', async () => {
    renderLongSong(null, 360_000);
    expect(await screen.findByText(notice)).toBeTruthy();
    expect(startButton()).toBeTruthy();
  });

  it('says it for stems made earlier too', async () => {
    renderLongSong({ track_id: 3 }, 360_000);
    expect(await screen.findByText(loc.stems.channelDrums)).toBeTruthy();
    expect(await screen.findByText(notice)).toBeTruthy();
  });

  it('says nothing when the stems cover the whole song', async () => {
    renderLongSong({ track_id: 3 }, null);
    expect(await screen.findByText(loc.stems.channelDrums)).toBeTruthy();
    expect(screen.queryByText(notice)).toBeNull();
  });
});
