import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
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

  it('offers separation for a song of the library', () => {
    render(<StemMixerPanel currentLang="en" trackId={3} trackPath="/music/song.flac" />);

    expect(screen.queryByText(loc.common.needsLocalFile)).toBeNull();
    expect(startButton().disabled).toBe(false);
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
