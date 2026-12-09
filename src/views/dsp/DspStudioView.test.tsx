import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { DspStudioView, type DspStudioViewProps } from './DspStudioView';
import { getTranslations } from '../../i18n';
import type { PlaybackStatus } from '../../types/player';

vi.mock('../../components/player/SpectrumVisualizer', () => ({
  SpectrumVisualizer: () => <div data-testid="spectrum-visualizer" />,
}));

afterEach(cleanup);

function makeStatus(): PlaybackStatus {
  return {
    state: 'Stopped',
    current_track: null,
    position_ms: 0,
    duration_ms: 0,
    volume: 1,
    muted: false,
    dsp_engine: 'Bypass',
    pitch_semitones: 0,
    tempo_ratio: 1,
    playback_rate: 1,
    equalizer_enabled: false,
    equalizer_bands: Array(10).fill(0),
    parametric_eq_enabled: false,
    compressor_enabled: false,
    saturator_enabled: false,
    reverb_enabled: false,
    bass_boost_db: 0,
    preamp_db: 0,
    clip_detected: false,
    spectrum: [],
  } as unknown as PlaybackStatus;
}

function makeProps(): DspStudioViewProps {
  const loc = getTranslations('en');
  return {
    uiScale: 1,
    loc,
    language: 'en',
    status: makeStatus(),
    dspAutoStartup: false,
    dspDefaultEngine: 'Bypass',
    dspBlockSize: 2048,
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
      engine: 'Bypass',
    },
    bassBoost: 0,
    stereoWidenerActive: false,
    stereoWidenerAmount: 0,
    limiterEnabled: false,
    crossfeedEnabled: false,
    crossfeedPreset: 'Default',
    crossfeedFcut: 700,
    crossfeedFeed: 4.5,
    reverbEnabled: false,
    reverbRoomSize: 0.4,
    reverbDamping: 0.5,
    reverbWidth: 0.8,
    reverbLevel: 0.25,
    presets: [],
    eqAutoStartup: false,
    selectedEqPreset: 'flat',
    eqPresets: [{ id: 'flat', name: 'Flat', category: 'basic', bands: Array(10).fill(0) }],
    newPresetName: '',
    setNewPresetName: vi.fn(),
    handleToggleDspAutoStartup: vi.fn(),
    handleSaveDspStartupDefault: vi.fn(),
    handleResetDsp: vi.fn(),
    handleEngineChange: vi.fn(),
    handleSetDspBlockSize: vi.fn(),
    handlePitchChange: vi.fn(),
    handleTempoChange: vi.fn(),
    handleRateChange: vi.fn(),
    handleBassBoostChange: vi.fn(),
    handleToggleStereoWidener: vi.fn(),
    handleStereoWidenerAmountChange: vi.fn(),
    handleToggleLimiter: vi.fn(),
    handleSetCrossfeed: vi.fn(),
    handleUpdateReverb: vi.fn(),
    handleLoadPreset: vi.fn(),
    handleSavePreset: vi.fn(),
    handleApplySignatureProfile: vi.fn(),
    handleToggleEqAutoStartup: vi.fn(),
    handleApplyEqPreset: vi.fn(),
    handleResetEq: vi.fn(),
    handleEqToggle: vi.fn(),
    handleEqBandChange: vi.fn(),
    preampDb: 0,
    preampAuto: false,
    autoPreampValue: 0,
    handlePreampChange: vi.fn(),
    handleTogglePreampAuto: vi.fn(),
    handleResetClipIndicator: vi.fn(),
    setIsParametricEqOpen: vi.fn(),
    setIsAutoEqOpen: vi.fn(),
    setIsDynamicsStudioOpen: vi.fn(),
    showMessage: vi.fn(),
  };
}

describe('DspStudioView', () => {
  it('places Preamp (auto width) and 10-band Graphic Equalizer in the same row', () => {
    render(<DspStudioView {...makeProps()} />);

    const row = screen.getByTestId('dsp-preamp-eq-row');
    const preampCard = screen.getByTestId('dsp-preamp-card');
    const eqCard = screen.getByTestId('dsp-eq-card');

    expect(row.contains(preampCard)).toBe(true);
    expect(row.contains(eqCard)).toBe(true);
    expect(row.className).toContain('md:flex-row');
    expect(preampCard.className).toContain('md:w-auto');
    expect(preampCard.className).toContain('md:shrink-0');
    expect(eqCard.className).toContain('flex-1');
    expect(eqCard.className).toContain('min-w-0');
  });

  it('shows the live response curve above ten band faders inside the equalizer card', () => {
    render(<DspStudioView {...makeProps()} />);
    const eqCard = screen.getByTestId('dsp-eq-card');
    const curve = screen.getByTestId('graphic-eq-curve');
    const faders = screen.getByTestId('graphic-eq-faders');

    expect(eqCard.contains(curve)).toBe(true);
    expect(eqCard.contains(faders)).toBe(true);
    expect(curve.compareDocumentPosition(faders) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
