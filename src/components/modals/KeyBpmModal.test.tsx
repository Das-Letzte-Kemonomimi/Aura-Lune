import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { KeyBpmModal } from './KeyBpmModal';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';

const CACHE_KEY = 'auralune_track_key_bpm_7';

const baseProps = {
  onClose: vi.fn(),
  currentTrackId: 7,
  currentTrackPath: '/music/a.flac',
  pitchSemitones: 0,
  tempoRatio: 1,
  rateRatio: 1,
  onPitchChange: vi.fn(),
  onTempoChange: vi.fn(),
  currentLang: 'en' as const,
};

function bpmInput(): HTMLInputElement {
  return screen.getByLabelText<HTMLInputElement>(/bpm/i, { selector: 'input' });
}

function tap(times: number, gapMs: number) {
  const btn = screen.getByRole('button', { name: /tap/i });
  for (let i = 0; i < times; i++) {
    fireEvent.click(btn);
    act(() => {
      vi.advanceTimersByTime(gapMs);
    });
  }
}

describe('KeyBpmModal tap tempo', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ baseKeyIndex: 0, isMinor: false, baseBpm: 100, source: 'acoustic' })
    );
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('applies the tapped tempo and keeps it when the parent re-renders with new callbacks', () => {
    const { rerender } = render(
      <KeyBpmModal {...baseProps} onTrackKeyBpmUpdated={vi.fn()} />
    );
    expect(bpmInput().value).toBe('100');

    tap(4, 500); // 500 ms between taps = 120 BPM
    expect(bpmInput().value).toBe('120');

    // Playback status ticks re-render the parent, which passes a fresh inline callback
    rerender(<KeyBpmModal {...baseProps} onTrackKeyBpmUpdated={vi.fn()} />);
    rerender(<KeyBpmModal {...baseProps} onTrackKeyBpmUpdated={vi.fn()} />);
    expect(bpmInput().value).toBe('120');
  });

  it('stores the tapped tempo as a manual override for the track', () => {
    render(<KeyBpmModal {...baseProps} />);
    tap(3, 400); // 150 BPM

    const stored = JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}');
    expect(stored.baseBpm).toBe(150);
    expect(stored.source).toBe('manual');
  });

  it('ignores a single tap and out-of-range intervals', () => {
    render(<KeyBpmModal {...baseProps} />);
    tap(1, 5000); // the lone tap expires from the 3 s window
    expect(bpmInput().value).toBe('100');

    // 2.5 s between taps = 24 BPM, below the accepted range
    tap(2, 2500);
    expect(bpmInput().value).toBe('100');
  });
});

describe('KeyBpmModal save', () => {
  afterEach(cleanup);

  it('stays open with the reason when the library refuses the values', async () => {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ baseKeyIndex: 0, isMinor: false, baseBpm: 100, source: 'acoustic' }));
    invokeMock.mockRejectedValue({ code: 'storage', message: 'database is locked' });
    const onClose = vi.fn();
    const onUpdated = vi.fn();
    render(<KeyBpmModal {...baseProps} onClose={onClose} onTrackKeyBpmUpdated={onUpdated} />);

    fireEvent.click(screen.getByRole('button', { name: getTranslations('en').keyBpm.saveKeyTempo }));
    expect(await screen.findByText(/database is locked/)).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(onUpdated).not.toHaveBeenCalled();

    invokeMock.mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole('button', { name: getTranslations('en').keyBpm.saveKeyTempo }));
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });
});

describe('KeyBpmModal track change during detection', () => {
  const loc = getTranslations('en').keyBpm;
  const NEXT = { currentTrackId: 8, currentTrackPath: '/music/b.flac' };
  const detected = (bpm: number) => ({
    bpm, key_name: 'D Maj', camelot: '10B', base_key_index: 2, is_minor: false, source: 'acoustic',
  });
  const saveButton = () => screen.getByRole<HTMLButtonElement>('button', { name: loc.saveKeyTempo });
  let pending: Record<string, { resolve: (value: unknown) => void; reject: (reason: unknown) => void }>;

  beforeEach(() => {
    localStorage.clear();
    pending = {};
    invokeMock.mockImplementation((cmd: string, args?: { path: string }) =>
      cmd === 'detect_track_key_bpm'
        ? new Promise((resolve, reject) => { pending[args!.path] = { resolve, reject }; })
        : Promise.resolve(undefined));
  });
  afterEach(cleanup);

  it('keeps a late result for its own track and shows the values of the new one', async () => {
    localStorage.setItem('auralune_track_key_bpm_8', JSON.stringify({ baseKeyIndex: 5, isMinor: true, baseBpm: 90, source: 'manual' }));
    const onUpdated = vi.fn();
    const { rerender } = render(<KeyBpmModal {...baseProps} onTrackKeyBpmUpdated={onUpdated} />);
    rerender(<KeyBpmModal {...baseProps} {...NEXT} onTrackKeyBpmUpdated={onUpdated} />);

    await act(async () => pending['/music/a.flac'].resolve(detected(150)));

    expect(bpmInput().value).toBe('90');
    expect(JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}').baseBpm).toBe(150);
    expect(onUpdated).toHaveBeenCalledExactlyOnceWith(7, 150, '10B');
    fireEvent.click(saveButton());
    expect(invokeMock).toHaveBeenCalledWith('save_track_key_bpm', { trackId: 8, bpm: 90, keyName: 'F m' });
  });

  it('cannot save until the detection of the shown track ends', async () => {
    const { rerender } = render(<KeyBpmModal {...baseProps} />);
    expect(saveButton().disabled).toBe(true);
    rerender(<KeyBpmModal {...baseProps} {...NEXT} />);

    await act(async () => pending['/music/a.flac'].reject(new Error('no audio')));
    expect(saveButton().disabled).toBe(true);
    expect(screen.queryByText(/no audio/)).toBeNull();

    await act(async () => pending['/music/b.flac'].resolve(detected(75)));
    expect(saveButton().disabled).toBe(false);
    expect(bpmInput().value).toBe('75');
  });

  it('drops the previous values when the detection of the new track fails', async () => {
    const { rerender } = render(<KeyBpmModal {...baseProps} />);
    await act(async () => pending['/music/a.flac'].resolve(detected(150)));
    rerender(<KeyBpmModal {...baseProps} {...NEXT} />);

    await act(async () => pending['/music/b.flac'].reject(new Error('no audio')));

    expect(bpmInput().value).toBe('128');
    expect(screen.getByText(/no audio/)).toBeTruthy();
  });
});
