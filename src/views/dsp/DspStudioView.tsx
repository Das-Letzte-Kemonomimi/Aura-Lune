import React, { useState } from 'react';
import { Activity, ChevronDown, Gauge, Power, RotateCcw, Save, Sliders, Sparkles } from '../../components/ui/icons';
import { SpectrumVisualizer } from '../../components/player/SpectrumVisualizer';
import { type EqualizerPreset } from '../../types/equalizer';
import type { DspEngineType, DspPresetRecord, PlaybackStatus } from '../../types/player';
import { type Language, getTranslations } from '../../i18n';
import { DspGraphicEqRack } from './sections/DspGraphicEqRack';
import { DspPreampRack } from './sections/DspPreampRack';
import { DspMasteringRack } from './sections/DspMasteringRack';
import { DspPresetManager } from './sections/DspPresetManager';
import { DspReverbPanel } from './sections/DspReverbPanel';
import { DspRateSlider } from './sections/DspRateSlider';
import { DspTempoSlider } from './sections/DspTempoSlider';
import { DspPitchSlider } from './sections/DspPitchSlider';
import { DspEngineSelector } from './sections/DspEngineSelector';
import { Badge, Button, Card, Chip, PageHeader, Popover, SectionHeader, ViewPage } from '../../components/ui';
import { cn } from '../../utils/cn';
import { DSP_ENGINE_NAMES } from '../../utils/dspEngines';

export interface DspCombinationInfo {
  pitchSt: number;
  tempoRatio: number;
  rateRatio: number;
  rateSemitones: number;
  totalPitchSemitones: number;
  totalSpeedRatio: number;
  totalKey: { camelot: string; keyName: string; centsOffset: number } | null;
  totalBpm: number | null;
  hasPitch: boolean;
  hasTempo: boolean;
  hasRate: boolean;
  isCombined: boolean;
  engine: string;
}

export interface DspStudioViewProps {
  uiScale: number;
  loc: ReturnType<typeof getTranslations>;
  language: Language;
  currentLang?: Language;
  status: PlaybackStatus;
  activeTrackKeyBpm?: { key?: string | null; bpm?: number | null; camelot?: string | null } | null;
  dspAutoStartup: boolean;
  dspDefaultEngine: DspEngineType;
  dspBlockSize: number;
  dspCombination: DspCombinationInfo;
  bassBoost: number;
  lastBassBoostRef?: React.RefObject<number>;
  stereoWidenerActive: boolean;
  stereoWidenerAmount: number;
  limiterEnabled: boolean;
  crossfeedEnabled: boolean;
  crossfeedPreset: "Default" | "ChuMoy" | "JanMeier" | "Custom";
  crossfeedFcut: number;
  crossfeedFeed: number;
  reverbEnabled: boolean;
  reverbRoomSize: number;
  reverbDamping: number;
  reverbWidth: number;
  reverbLevel: number;
  presets: DspPresetRecord[];
  eqAutoStartup: boolean;
  selectedEqPreset: string;
  eqPresets: EqualizerPreset[];
  newPresetName: string;
  setNewPresetName: (name: string) => void;

  handleToggleDspAutoStartup: () => void | Promise<unknown>;
  handleSaveDspStartupDefault: () => void | Promise<unknown>;
  handleResetDsp: () => void | Promise<unknown>;
  handleEngineChange: (engine: DspEngineType) => void | Promise<unknown>;
  handleSetDspBlockSize: (size: number) => void | Promise<unknown>;
  handlePitchChange: (semitones: number) => void;
  handleTempoChange: (tempoRatio: number) => void;
  handleRateChange: (rateRatio: number) => void;
  handleBassBoostChange: (boostDb: number) => void | Promise<unknown>;
  handleToggleStereoWidener: (active: boolean) => void | Promise<unknown>;
  handleStereoWidenerAmountChange: (amount: number) => void | Promise<unknown>;
  handleToggleLimiter: (enabled: boolean) => void | Promise<unknown>;
  handleSetCrossfeed: (
    enabled: boolean,
    preset: "Default" | "ChuMoy" | "JanMeier" | "Custom",
    fcut?: number,
    feed?: number
  ) => void | Promise<unknown>;
  handleUpdateReverb: (
    enabled: boolean,
    roomSize?: number,
    damping?: number,
    width?: number,
    level?: number
  ) => void | Promise<unknown>;
  handleLoadPreset: (preset: DspPresetRecord) => void | Promise<unknown>;
  handleSavePreset: () => void | Promise<unknown>;
  handleApplySignatureProfile: (profileId: string) => void | Promise<unknown>;
  handleToggleEqAutoStartup: () => void | Promise<unknown>;
  handleApplyEqPreset: (presetId: string) => void | Promise<unknown>;
  handleResetEq: () => void | Promise<unknown>;
  handleEqToggle: () => void | Promise<unknown>;
  handleEqBandChange: (bandIndex: number, gainDb: number) => void | Promise<void>;
  /** Always-on preamp (dB, ±15) and the graphic EQ Auto preamp. */
  preampDb: number;
  preampAuto: boolean;
  autoPreampValue: number;
  handlePreampChange: (db: number) => void | Promise<unknown>;
  handleTogglePreampAuto: () => void | Promise<unknown>;
  /** Clears the clip LED latch. */
  handleResetClipIndicator: () => void | Promise<unknown>;
  setIsParametricEqOpen: (open: boolean) => void;
  setIsAutoEqOpen: (open: boolean) => void;
  setIsDynamicsStudioOpen: (open: boolean) => void;
  showMessage: (msg: string, isError?: boolean) => void;
}

export const DspStudioView: React.FC<DspStudioViewProps> = (props) => {
  const {
    loc,
    status,
    dspAutoStartup,
    dspDefaultEngine,
    handleToggleDspAutoStartup,
    handleSaveDspStartupDefault,
    handleResetDsp,
  } = props;
  const [startupOpen, setStartupOpen] = useState(false);

  const jumpSections = [
    { id: 'dsp-engine', label: loc.dsp.engine },
    { id: 'dsp-time-pitch', label: loc.dsp.timePitchTitle },
    { id: 'dsp-presets', label: loc.dsp.eqPresets },
    { id: 'dsp-eq', label: loc.dsp.equalizer },
    { id: 'dsp-mastering', label: loc.dsp.spatialMasteringTitle },
  ] as const;

  const scrollToSection = (id: string) => {
    document.getElementById(id)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };

  return (
    <ViewPage>
      <Card variant="panel" padding="md" className="flex flex-col gap-3">
        <PageHeader
          title={loc.dsp.title}
          description={loc.dsp.subtitle}
          icon={<Sliders />}
          actions={
            <>
              <Popover
                open={startupOpen}
                onClose={() => setStartupOpen(false)}
                role="dialog"
                label={loc.dsp.defaultEngineStartup}
                align="end"
                className="w-76 max-w-[calc(100vw-2rem)] gap-2.5 p-3"
                trigger={
                  <Chip
                    size="md"
                    pressed={dspAutoStartup}
                    onClick={() => setStartupOpen((open) => !open)}
                    title={loc.dsp.defaultEngineStartup}
                    aria-haspopup="dialog"
                    aria-expanded={startupOpen}
                  >
                    <Power />
                    <span>
                      {loc.dsp.startupShort}:{' '}
                      <strong className={dspDefaultEngine === 'Bypass' ? 'text-accent-green' : 'text-accent-cyan'}>
                        {DSP_ENGINE_NAMES[dspDefaultEngine]}
                      </strong>
                    </span>
                    <ChevronDown className={cn('size-3.5 text-fg-muted transition-transform', startupOpen && 'rotate-180')} />
                  </Chip>
                }
              >
                <div className="flex items-center justify-between gap-2 px-1 py-0.5 text-xs text-fg-secondary">
                  <span className="truncate">{loc.dsp.defaultEngineStartup}</span>
                  <Badge tone={dspDefaultEngine === 'Bypass' ? 'green' : 'cyan'}>{DSP_ENGINE_NAMES[dspDefaultEngine]}</Badge>
                </div>
                <Chip
                  size="md"
                  pressed={dspAutoStartup}
                  onClick={handleToggleDspAutoStartup}
                  title={loc.dsp.dspAutostart}
                  className="w-full justify-start"
                >
                  <Power /> {loc.dsp.dspAutostartShort}
                </Chip>
                <Button
                  variant="secondary"
                  onClick={() => {
                    void handleSaveDspStartupDefault();
                    setStartupOpen(false);
                  }}
                  className="w-full justify-start"
                >
                  <Save /> {loc.dsp.dspSaveStartupBtn}
                </Button>
              </Popover>

              <Button onClick={handleResetDsp}>
                <RotateCcw /> {loc.dsp.reset}
              </Button>
            </>
          }
        />

        {/* In-view jump navigation */}
        <nav
          aria-label={loc.dsp.title}
          className="flex items-center gap-1.5 overflow-x-auto border-t border-line/60 pt-3 scrollbar-none"
        >
          {jumpSections.map((sec) => (
            <Button
              key={sec.id}
              variant="ghost"
              size="sm"
              onClick={() => scrollToSection(sec.id)}
              className="h-7 shrink-0 rounded-full px-2.5 text-xs text-fg-secondary hover:bg-white/8 hover:text-fg"
            >
              {sec.label}
            </Button>
          ))}
        </nav>
      </Card>

      {/* Engine choice (Bypass / Rubber Band / SoundTouch), block size and the Bypass notice */}
      <div id="dsp-engine" className="scroll-mt-4">
        <DspEngineSelector {...props} status={status} />
      </div>

      {/* Dedicated pitch, tempo and linked playback speed category */}
      <Card id="dsp-time-pitch" variant="panel" padding="md" className="scroll-mt-4">
        <SectionHeader
          icon={<Gauge />}
          title={loc.dsp.timePitchTitle}
        />
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2 lg:max-xl:[&>:last-child]:col-span-2 xl:grid-cols-3">
          <DspPitchSlider {...props} status={status} />
          <DspTempoSlider {...props} status={status} />
          <DspRateSlider {...props} status={status} />
        </div>
      </Card>

      {/* DSP presets (SQLite) and the signature profiles */}
      <div id="dsp-presets" className="scroll-mt-4">
        <DspPresetManager {...props} />
      </div>

      {/* Live FFT spectrum analyser paired directly with Preamp & 10-band graphic EQ */}
      <div id="dsp-eq" className="flex scroll-mt-4 flex-col gap-4">
        <Card variant="panel" padding="sm">
          <SectionHeader
            icon={<Activity />}
            title={loc.dsp.spectrumTitle}
            actions={<span className="font-mono text-xs text-fg-muted">{loc.dsp.spectrumMeta}</span>}
          />
          <SpectrumVisualizer
            isPlaying={status.state === 'Playing'}
            currentLang={props.currentLang ?? props.language}
            className="mt-2.5 h-22 w-full"
          />
        </Card>

        <div className="flex flex-col gap-4 md:flex-row md:items-stretch" data-testid="dsp-preamp-eq-row">
          <DspPreampRack {...props} status={status} />
          <DspGraphicEqRack {...props} status={status} />
        </div>
      </div>

      {/* Spatial acoustics & mastering effects (Bass boost, widener, limiter, crossfeed & Freeverb) */}
      <Card id="dsp-mastering" variant="panel" padding="md" className="flex scroll-mt-4 flex-col gap-4">
        <SectionHeader
          icon={<Sparkles />}
          title={loc.dsp.spatialMasteringTitle}
        />
        <DspMasteringRack {...props} />
        <DspReverbPanel {...props} />
      </Card>
    </ViewPage>
  );
};
