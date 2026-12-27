import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { StemMixerModal } from './StemMixerModal';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import { fmt } from '../../utils/fmt';

afterEach(cleanup);

const loc = getTranslations('en');

const startButton = () => screen.getByRole('button', { name: loc.stems.startSeparation }) as HTMLButtonElement;

describe('StemMixerModal', () => {
  it('explains that a streamed track has to be downloaded before it can be separated', () => {
    render(<StemMixerModal isOpen embedded onClose={() => {}} trackPath="auralune-provider://youtube/track/abc" />);

    expect(screen.getByText(loc.common.needsLocalFile)).toBeTruthy();
    expect(startButton().disabled).toBe(true);
  });

  it('offers separation for a file on disk', () => {
    render(<StemMixerModal isOpen embedded onClose={() => {}} trackPath="/music/song.flac" />);

    expect(screen.queryByText(loc.common.needsLocalFile)).toBeNull();
    expect(startButton().disabled).toBe(false);
  });

  const renderLongSong = (stems: unknown, limitMs: number | null) => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'get_track_stems') return stems;
      return command === 'get_stem_limit' ? limitMs : undefined;
    });
    render(<StemMixerModal isOpen embedded onClose={() => {}} trackId={3} trackPath="/music/song.flac" />);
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
