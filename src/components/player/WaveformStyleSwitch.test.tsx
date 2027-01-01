import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getTranslations } from '../../i18n';
import { WaveformStyleSwitch } from './WaveformStyleSwitch';

const loc = getTranslations('en');
const tab = (name: string) => screen.getByRole('tab', { name });

describe('WaveformStyleSwitch', () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it('picks how much of the track the DJ wave shows, and remembers it', () => {
    const { unmount } = render(<WaveformStyleSwitch loc={loc} />);
    fireEvent.click(tab(loc.waveform.styleScrolling));
    const selected = () =>
      within(screen.getByRole('tablist', { name: loc.waveform.zoomGroupLabel }))
        .getAllByRole('tab', { selected: true })
        .map((b) => b.textContent);
    expect(selected()).toEqual(['16 s']);

    fireEvent.click(tab('Full'));
    expect(selected()).toEqual(['Full']);
    unmount();
    render(<WaveformStyleSwitch loc={loc} />);
    expect(selected()).toEqual(['Full']);
    fireEvent.click(tab('8 s'));
    expect(selected()).toEqual(['8 s']);
  });
});
