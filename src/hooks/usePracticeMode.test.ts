import { createRef } from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePracticeMode, type UsePracticeModeOptions } from './usePracticeMode';
import { DEFAULT_PRACTICE_SETTINGS, type PracticeSettings } from '../utils/practiceMode';
import { getTranslations } from '../i18n';
import { invokeMock } from '../test/ipcMock';
import type { PlaybackStatus } from '../types/playback';

const status = {
  state: 'Playing',
  engine: 'Bypass',
  tempo_ratio: 1,
  pitch_semitones: 2,
  rate_ratio: 1,
} as PlaybackStatus;

/** What the app shows once practice has switched Bypass to its time-stretch engine. */
const practising = { ...status, engine: 'RubberBand', tempo_ratio: 0.7, pitch_semitones: 0 } as PlaybackStatus;

function render(settings: Partial<PracticeSettings> = {}, overrides: Partial<UsePracticeModeOptions> = {}) {
  localStorage.setItem(
    'auralune_practice_settings',
    JSON.stringify({ ...DEFAULT_PRACTICE_SETTINGS, countInBars: 0, metronome: false, ...settings }),
  );
  const loopRestartRef = createRef<((ms: number) => boolean) | null>() as UsePracticeModeOptions['loopRestartRef'];
  const initialProps: UsePracticeModeOptions = {
    status,
    setStatus: vi.fn(),
    loopPointA: 10_000,
    loopPointB: 20_000,
    loopRestartRef,
    ownDspRef: { current: null },
    handleSeekCommit: vi.fn(async () => {}),
    trackId: 7,
    trackUri: '/music/song.flac',
    trackBpm: null,
    showMessage: vi.fn(),
    loc: getTranslations('en'),
    ...overrides,
  };
  const view = renderHook((props: UsePracticeModeOptions) => usePracticeMode(props), { initialProps });
  /** The A-B loop reaching point B. */
  const reachB = () => {
    let handled = false;
    act(() => {
      handled = loopRestartRef.current?.(10_000) ?? false;
    });
    return handled;
  };
  return { ...view, props: initialProps, reachB };
}

const calls = (command: string) => invokeMock.mock.calls.filter(([name]) => name === command).map(([, args]) => args);

describe('usePracticeMode', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.useRealTimers());

  it('asks for a loop before starting', async () => {
    const { result, props } = render({}, { loopPointB: null });
    await act(() => result.current.start());
    expect(result.current.isActive).toBe(false);
    expect(props.showMessage).toHaveBeenCalledWith(props.loc.practice.needLoop, true);
    expect(calls('set_dsp_params')).toEqual([]);
  });

  it('starts at point A at the start tempo, with a time-stretch engine instead of Bypass', async () => {
    const { result, props } = render();
    await act(() => result.current.start());
    // The pitch stored while bypassed was not audible, so it is not switched on.
    expect(calls('set_dsp_params')).toEqual([
      { engine: 'RubberBand', pitchSemitones: 0, tempoRatio: 0.7, rateRatio: 1 },
    ]);
    expect(props.handleSeekCommit).toHaveBeenCalledWith(10_000, false);
    expect(calls('play')).toHaveLength(1);
    expect(result.current.session).toMatchObject({ phase: 'running', pass: 1, tempoPercent: 70 });
  });

  it('raises the tempo by one step on each pass until the target', async () => {
    const { result, reachB } = render({ startPercent: 90, targetPercent: 100, stepPercent: 5 });
    await act(() => result.current.start());
    // The loop does its own jump back to A.
    expect(reachB()).toBe(false);
    reachB();
    reachB();
    expect(calls('set_tempo')).toEqual([{ tempoRatio: 0.95 }, { tempoRatio: 1 }]);
    expect(result.current.session).toMatchObject({ pass: 4, tempoPercent: 100 });
  });

  it('puts the previous sound settings back when stopped', async () => {
    const { result, rerender, props } = render();
    await act(() => result.current.start());
    await act(async () => rerender({ ...props, status: practising }));
    await act(async () => result.current.stop());
    expect(calls('set_dsp_params').at(-1)).toEqual({
      engine: 'Bypass',
      pitchSemitones: 2,
      tempoRatio: 1,
      rateRatio: 1,
    });
    expect(result.current.isActive).toBe(false);
  });

  it('keeps what the user changed during practice when stopped', async () => {
    const { result, rerender, props } = render();
    await act(() => result.current.start());
    await act(async () => rerender({ ...props, status: { ...practising, pitch_semitones: -3 } }));
    await act(async () => result.current.stop());
    expect(calls('set_dsp_params').at(-1)).toEqual({
      engine: 'Bypass',
      pitchSemitones: -3,
      tempoRatio: 1,
      rateRatio: 1,
    });
  });

  it('tells what the sound is without its changes, for saving', async () => {
    const { result, props } = render();
    await act(() => result.current.start());
    const playing = { engine: 'RubberBand', pitchSemitones: -3, tempoRatio: 0.7, rateRatio: 1 } as const;
    expect(props.ownDspRef.current?.(playing)).toEqual({
      engine: 'Bypass',
      pitchSemitones: -3,
      tempoRatio: 1,
      rateRatio: 1,
    });
    await act(async () => result.current.stop());
    expect(props.ownDspRef.current).toBeNull();
  });

  it('ends when processing is switched off during the count-in', async () => {
    vi.useFakeTimers();
    invokeMock.mockImplementation(async (command: string) =>
      command === 'get_cached_chords' ? { bpm: 120, beat_grid: [] } : undefined,
    );
    const { result, rerender, props } = render({ countInBars: 1 });
    await act(() => result.current.start());
    await act(async () => rerender({ ...props, status: { ...practising, state: 'Paused' } }));
    await act(async () => rerender({ ...props, status: { ...practising, state: 'Paused', engine: 'Bypass' } }));
    expect(result.current.isActive).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(calls('play')).toHaveLength(0);
    // The user's Bypass stays, with the sliders back where they were.
    expect(calls('set_dsp_params').at(-1)).toMatchObject({ engine: 'Bypass', pitchSemitones: 2, tempoRatio: 1 });
  });

  it('ends when the loop is cleared', async () => {
    const { result, rerender, props } = render();
    await act(() => result.current.start());
    await act(async () => rerender({ ...props, loopPointA: null, loopPointB: null }));
    expect(result.current.isActive).toBe(false);
    expect(calls('set_dsp_params')).toHaveLength(2);
  });

  it('counts in at the playing tempo before starting', async () => {
    vi.useFakeTimers();
    invokeMock.mockImplementation(async (command: string) =>
      command === 'get_cached_chords' ? { bpm: 120, beat_grid: [] } : undefined,
    );
    const { result } = render({ countInBars: 1, startPercent: 50 });
    await act(() => result.current.start());
    expect(result.current.session).toMatchObject({ phase: 'countIn', bpm: 120 });
    expect(calls('pause')).toHaveLength(1);

    // Four beats of 120 BPM at half speed last four seconds.
    await act(() => vi.advanceTimersByTimeAsync(3_999));
    expect(calls('play')).toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(calls('play')).toHaveLength(1);
    expect(result.current.session.phase).toBe('running');
  });

  it('takes over the jump back to A when every pass has a count-in', async () => {
    vi.useFakeTimers();
    invokeMock.mockImplementation(async (command: string) =>
      command === 'get_cached_chords' ? { bpm: 120, beat_grid: [] } : undefined,
    );
    const { result, reachB } = render({ countInBars: 1, countInEveryPass: true });
    await act(() => result.current.start());
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(reachB()).toBe(true);
    expect(result.current.session).toMatchObject({ phase: 'countIn', pass: 2 });
  });

  it('analyses the track when no beats are cached and still ramps without a tempo', async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'detect_track_chords') throw new Error('cannot decode');
      return command === 'get_cached_chords' ? null : undefined;
    });
    const { result } = render({ metronome: true });
    await act(() => result.current.start());
    expect(calls('detect_track_chords')).toEqual([{ path: '/music/song.flac', trackId: 7 }]);
    expect(result.current.session).toMatchObject({ phase: 'running', bpm: null });
  });

  it('keeps a newer practice when the start of a stopped one fails late', async () => {
    const failures: ((e: Error) => void)[] = [];
    invokeMock.mockImplementation((command: string) =>
      command === 'set_dsp_params' && failures.length === 0
        ? new Promise((_, reject) => failures.push(reject))
        : Promise.resolve(practising),
    );
    const { result } = render();
    act(() => void result.current.start());
    act(() => result.current.stop());
    await act(() => result.current.start());
    await act(async () => failures[0](new Error('engine busy')));
    expect(result.current.session.phase).toBe('running');
  });
});
