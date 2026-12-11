import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { StemMixerModal } from './StemMixerModal';
import { getTranslations } from '../../i18n';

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
});
