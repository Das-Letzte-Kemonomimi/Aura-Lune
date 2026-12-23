import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getTranslations } from '../../i18n';
import { WaveformStyleSwitch } from './WaveformStyleSwitch';

const loc = getTranslations('en');
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

describe('WaveformStyleSwitch', () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it('picks how much of the track the DJ wave shows, and remembers it', () => {
    const { unmount } = render(<WaveformStyleSwitch loc={loc} />);
    fireEvent.click(button(loc.waveform.styleScrolling));
    const pressed = () =>
      within(screen.getByRole('group', { name: loc.waveform.zoomGroupLabel }))
        .getAllByRole('button', { pressed: true })
        .map((b) => b.textContent);
    expect(pressed()).toEqual(['16 s']);

    fireEvent.click(button('Full'));
    expect(pressed()).toEqual(['Full']);
    unmount();
    render(<WaveformStyleSwitch loc={loc} />);
    expect(pressed()).toEqual(['Full']);
    fireEvent.click(button('8 s'));
    expect(pressed()).toEqual(['8 s']);
  });
});
