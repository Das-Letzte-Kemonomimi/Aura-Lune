// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PlayerProgressSection, type PlayerProgressSectionProps } from './PlayerProgressSection';
import { getTranslations } from '../../../i18n';
import { DEFAULT_PLAYBACK_STATUS } from '../../../types/player';

function makeProps(overrides: Partial<PlayerProgressSectionProps> = {}): PlayerProgressSectionProps {
  return {
    loc: getTranslations('en'),
    language: 'en',
    status: {
      ...DEFAULT_PLAYBACK_STATUS,
      state: 'Paused',
      position_ms: 83000,
      duration_ms: 124000,
    },
    dspCombination: {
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
      engine: 'RubberBand',
    },
    loopPointA: null,
    loopPointB: null,
    seekFadeEnabled: false,
    trackWaveformPeaks: [20, 50, 80, 40],
    trackWaveformBands: null,
    isWaveformLoading: false,
    currentBookmark: null,
    currentTrackBookmarks: [],
    formatTime: (ms) => {
      const totalSec = Math.floor(ms / 1000);
      const min = Math.floor(totalSec / 60);
      const sec = totalSec % 60;
      return `${min}:${sec < 10 ? '0' : ''}${sec}`;
    },
    formatTimeMs: (ms) => `${ms}ms`,
    setIsLoopEditorOpen: vi.fn(),
    setIsPracticeModeOpen: vi.fn(),
    practiceSession: { phase: 'idle', pass: 0, tempoPercent: 100, bpm: null },
    setLoopPointA: vi.fn(),
    setLoopPointB: vi.fn(),
    handleToggleSeekFade: vi.fn(),
    handleSeek: vi.fn(),
    showMessage: vi.fn(),
    ...overrides,
  };
}

describe('PlayerProgressSection', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('places current time, Seek Fade, waveform style selector and total time on one row', () => {
    const loc = getTranslations('en');
    const handleToggleSeekFade = vi.fn();

    render(<PlayerProgressSection {...makeProps({ handleToggleSeekFade })} />);

    const currentTime = screen.getByText('1:23');
    const totalTime = screen.getByText('2:04');
    const seekFadeBtn = screen.getByRole('button', { name: loc.player.seekFadeShort });
    const styleGroup = screen.getByRole('group', { name: 'Waveform style' });

    // All three controls (Seek Fade -> style buttons -> total time) live in the same trailing wrapper
    const trailingGroup = styleGroup.parentElement as HTMLElement;
    expect(trailingGroup.contains(seekFadeBtn)).toBe(true);
    expect(trailingGroup.contains(totalTime)).toBe(true);

    // Seek Fade appears to the left of the style selector and total time to its right
    expect(Boolean(seekFadeBtn.compareDocumentPosition(styleGroup) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(styleGroup.compareDocumentPosition(totalTime) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    // Current time sits on the same toolbar row on the leading side
    expect(trailingGroup.parentElement?.contains(currentTime)).toBe(true);

    fireEvent.click(seekFadeBtn);
    expect(handleToggleSeekFade).toHaveBeenCalledTimes(1);
  });
});