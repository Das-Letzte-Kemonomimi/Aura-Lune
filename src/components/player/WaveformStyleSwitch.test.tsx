import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getTranslations } from '../../i18n';
import { WaveformStyleSwitch } from './WaveformStyleSwitch';

const loc = getTranslations('en');
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

describe('WaveformStyleSwitch', () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it('zooms the DJ wave in steps and remembers the zoom', () => {
    const { unmount } = render(<WaveformStyleSwitch loc={loc} />);
    fireEvent.click(button(loc.waveform.styleScrolling));
    expect(screen.getByText('16 s')).toBeTruthy();

    fireEvent.click(button(loc.waveform.zoomIn));
    expect(screen.getByText('8 s')).toBeTruthy();
    expect(button(loc.waveform.zoomIn).disabled).toBe(true);

    unmount();
    render(<WaveformStyleSwitch loc={loc} />);
    fireEvent.click(button(loc.waveform.zoomOut));
    fireEvent.click(button(loc.waveform.zoomOut));
    expect(screen.getByText('32 s')).toBeTruthy();
    expect(button(loc.waveform.zoomOut).disabled).toBe(true);
  });
});
