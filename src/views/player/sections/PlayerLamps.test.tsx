// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PlayerLamps, type PlayerLampsProps } from './PlayerLamps';
import { getTranslations } from '../../../i18n';
import { DEFAULT_PLAYBACK_STATUS } from '../../../types/player';

afterEach(cleanup);

const loc = getTranslations('en');

const dsp: PlayerLampsProps['dspCombination'] = {
  pitchSt: 0,
  tempoRatio: 1,
  rateRatio: 1,
  rateSemitones: 0,
  totalPitchSemitones: 0,
  totalSpeedRatio: 1,
  totalKey: null,
  totalBpm: null,
  hasPitch: false,
  hasTempo: false,
  hasRate: false,
  isCombined: false,
  engine: 'Bypass',
};

function makeProps(overrides: Partial<PlayerLampsProps> = {}): PlayerLampsProps {
  return {
    loc,
    status: { ...DEFAULT_PLAYBACK_STATUS, engine: 'Bypass', processing_stages: [] },
    currentPlayingTrack: null,
    activeTrackKeyBpm: null,
    dspCombination: dsp,
    loopPointA: null,
    loopPointB: null,
    formatTimeMs: (ms) => `${ms}ms`,
    setIsAudioPathModalOpen: vi.fn(),
    setIsLoopEditorOpen: vi.fn(),
    handleToggleStopAfterCurrent: vi.fn(),
    handleCancelSleepTimer: vi.fn(),
    sleepTimerRemainingSec: null,
    sleepTimerTargetMode: null,
    ...overrides,
  };
}

describe('PlayerLamps', () => {
  it('says bit-perfect only while nothing changes the audio, and opens the audio path', () => {
    const props = makeProps();
    const { rerender } = render(<PlayerLamps {...props} />);
    fireEvent.click(screen.getByRole('button', { name: loc.player.bitPerfect }));
    expect(props.setIsAudioPathModalOpen).toHaveBeenCalledWith(true);

    rerender(
      <PlayerLamps {...props} status={{ ...DEFAULT_PLAYBACK_STATUS, engine: 'Bypass', processing_stages: ['replay_gain', 'limiter'] }} />,
    );
    expect(screen.getByRole('button', { name: 'DSP' }).title).toContain(
      `${loc.audioPath.stages.replay_gain}, ${loc.audioPath.stages.limiter}`,
    );
  });

  it('puts changed speed and pitch on the DSP lamp', () => {
    render(
      <PlayerLamps
        {...makeProps({
          status: { ...DEFAULT_PLAYBACK_STATUS, engine: 'RubberBand', processing_stages: ['limiter'] },
          dspCombination: { ...dsp, totalSpeedRatio: 1.25, totalPitchSemitones: 3.9 },
        })}
      />,
    );
    expect(screen.getByRole('button', { name: 'DSP 1.25x +3.9 st' })).toBeTruthy();
  });

  it('turns the sleep timer and stop-after off from their lamps', () => {
    const props = makeProps({
      sleepTimerRemainingSec: 125,
      sleepTimerTargetMode: 'time',
      status: { ...DEFAULT_PLAYBACK_STATUS, stop_after_current: true },
    });
    render(<PlayerLamps {...props} />);
    fireEvent.click(screen.getByRole('button', { name: `${loc.player.lampSleep} 2:05` }));
    expect(props.handleCancelSleepTimer).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: loc.player.lampStopAfter }));
    expect(props.handleToggleStopAfterCurrent).toHaveBeenCalledTimes(1);
  });

  it('opens the loop editor from the A-B lamp once a point is set', () => {
    const props = makeProps({ loopPointA: 1000 });
    render(<PlayerLamps {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'A-B' }));
    expect(props.setIsLoopEditorOpen).toHaveBeenCalledWith(true);
  });

  it('shows the key and tempo that are heard, not those of the file', () => {
    const file = { key: '8A', bpm: 120 };
    const { rerender } = render(<PlayerLamps {...makeProps({ activeTrackKeyBpm: file })} />);
    expect(screen.getByText('120 BPM 8A')).toBeTruthy();
    rerender(<PlayerLamps {...makeProps({ activeTrackKeyBpm: file, dspCombination: { ...dsp, totalBpm: 150 } })} />);
    expect(screen.getByText('150 BPM 8A')).toBeTruthy();
  });
});
