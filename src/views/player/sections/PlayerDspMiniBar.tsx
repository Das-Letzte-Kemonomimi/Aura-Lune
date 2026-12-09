import React from 'react';
import { FileAudio, Minus, Plus, RotateCcw, Sliders, Square } from '../../../components/ui/icons';
import type { DspEngineType, PlaybackStatus } from '../../../types/player';
import type { PlayerViewProps } from '../PlayerView';
import { cn } from '../../../utils/cn';
import { Badge, Button, Card, Chip, IconButton, SegmentedControl, ToolGroup, type Tone } from '../../../components/ui';

export type PlayerDspMiniBarProps = Pick<
  PlayerViewProps,
  'handleEngineChange' | 'handleToggleStopAfterCurrent' | 'loc' | 'handleRestoreOriginalTrack' | 'handlePitchChange' | 'handleTempoChange' | 'setActiveTab' | 'setIsExportOpen'
> & {
  status: PlaybackStatus;
};

interface DspStagePill {
  key: string;
  label: string;
  title: string;
  tone: Tone;
}

const PITCH_STEP = 0.5;
const TEMPO_STEP = 0.05;

function roundTenths(n: number): number {
  return Math.round(n * 10) / 10;
}

function roundHundredths(n: number): number {
  return Math.round(n * 100) / 100;
}

// Memo: the section does not depend on the playback position, so it does not render on every status frame.
export const PlayerDspMiniBar: React.FC<PlayerDspMiniBarProps> = React.memo(({
  handleEngineChange,
  handlePitchChange,
  handleRestoreOriginalTrack,
  handleTempoChange,
  handleToggleStopAfterCurrent,
  loc,
  setActiveTab,
  setIsExportOpen,
  status,
}) => {
  const bypass = status.engine === 'Bypass';
  const pitch = status.pitch_semitones ?? 0;
  const tempo = status.tempo_ratio ?? 1.0;

  const minPitch = status.capabilities.min_pitch_semitones < 0 ? status.capabilities.min_pitch_semitones : -12;
  const maxPitch = status.capabilities.max_pitch_semitones > 0 ? status.capabilities.max_pitch_semitones : 12;
  const minTempo = status.capabilities.min_tempo_ratio > 0 && status.capabilities.min_tempo_ratio < 1 ? status.capabilities.min_tempo_ratio : 0.25;
  const maxTempo = status.capabilities.max_tempo_ratio > 1 ? status.capabilities.max_tempo_ratio : 3.0;

  const clampPitch = (next: number) => Math.max(minPitch, Math.min(maxPitch, roundTenths(next)));
  const clampTempo = (next: number) => Math.max(minTempo, Math.min(maxTempo, roundHundredths(next)));

  const activeStages: DspStagePill[] = [];
  if (status.equalizer_enabled) activeStages.push({ key: 'eq', label: 'EQ', title: loc.dsp.equalizer, tone: 'purple' });
  if (status.parametric_eq_enabled) activeStages.push({ key: 'peq', label: 'PEQ', title: 'Parametric EQ', tone: 'purple' });
  if (status.compressor_enabled) activeStages.push({ key: 'comp', label: 'Comp', title: 'Compressor', tone: 'cyan' });
  if (status.saturator_enabled) activeStages.push({ key: 'sat', label: 'Sat', title: 'Saturator', tone: 'amber' });
  if (status.replaygain_config && status.replaygain_config.mode !== 'Off') {
    activeStages.push({ key: 'rg', label: `RG:${status.replaygain_config.mode}`, title: 'ReplayGain', tone: 'green' });
  }

  const isModified = Math.abs(pitch) > 0.001 || Math.abs(tempo - 1.0) > 0.001;

  return (
    <Card
      variant="inset"
      padding="none"
      className="grid grid-cols-1 items-center gap-2.5 px-3 py-2 @4xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]"
    >
      {/* Left: Direct 3-way engine switcher + stem mix return action */}
      <div className="flex flex-wrap items-center justify-center gap-2 @4xl:justify-start">
        <SegmentedControl<DspEngineType>
          label={loc.dsp.engine}
          size="sm"
          tone={bypass ? 'green' : 'pink'}
          value={status.engine}
          onChange={(engine) => handleEngineChange(engine)}
          items={[
            { value: 'Bypass', label: 'Bypass', title: loc.dsp.bypassDesc, tone: 'green' },
            { value: 'RubberBand', label: 'Rubber Band', title: loc.dsp.rubberbandDesc, tone: 'pink' },
            { value: 'SoundTouch', label: 'SoundTouch', title: loc.dsp.soundtouchDesc, tone: 'cyan' },
          ]}
        />

        {/* Framed like the engine switcher, but a separate on/off toggle rather than a fourth engine */}
        <div className="inline-flex rounded-xl border border-line bg-black/30 p-1">
          <Chip
            tone="amber"
            pressed={Boolean(status.stop_after_current)}
            onClick={handleToggleStopAfterCurrent}
            title={loc.player.stopAfterCurrentTooltip}
            className="border-transparent bg-transparent text-fg-muted"
          >
            <Square fill={status.stop_after_current ? 'currentColor' : 'none'} />
            {loc.queue.stopAfterTrack}
          </Chip>
        </div>

        {status.is_stems_active && (
          <Badge tone="pink" className="gap-1.5 py-1">
            <Sliders size={12} />
            {loc.player.stemMix}
            <Button size="xs" onClick={handleRestoreOriginalTrack} title={loc.player.returnToOriginalTooltip}>
              <RotateCcw />
              {loc.player.restoreOriginal}
            </Button>
          </Badge>
        )}
      </div>

      {/* Center: Tactile Pitch & Tempo micro-steppers (always centered in the middle grid track) */}
      <div className="flex flex-wrap items-center justify-center gap-2 @4xl:justify-self-center">
        <ToolGroup size="sm" label={loc.dsp.pitch} className={cn('flex items-center gap-0.5 py-0.5 px-1', bypass && 'opacity-60')}>
          <IconButton
            size="xs"
            label={`${loc.dsp.pitch} -${PITCH_STEP} st`}
            disabled={pitch <= minPitch}
            onClick={() => handlePitchChange(clampPitch(pitch - PITCH_STEP))}
          >
            <Minus />
          </IconButton>
          <button
            type="button"
            onClick={() => pitch !== 0 && handlePitchChange(0)}
            disabled={pitch === 0}
            title={pitch !== 0 ? loc.dsp.resetPitchTooltip : loc.dsp.pitch}
            className={cn(
              'inline-flex min-w-29 items-center justify-center gap-1 rounded-md px-1.5 py-0.5 text-xs whitespace-nowrap',
              pitch !== 0 ? 'text-accent-pink hover:bg-white/5' : 'text-fg-secondary',
            )}
          >
            <span className="text-fg-muted">{loc.dsp.pitchShort}</span>
            <span className="font-mono font-bold tabular-nums">
              {pitch > 0 ? `+${pitch.toFixed(1)}` : pitch.toFixed(1)} st
            </span>
            {pitch !== 0 && <RotateCcw size={10} className="opacity-80" />}
          </button>
          <IconButton
            size="xs"
            label={`${loc.dsp.pitch} +${PITCH_STEP} st`}
            disabled={pitch >= maxPitch}
            onClick={() => handlePitchChange(clampPitch(pitch + PITCH_STEP))}
          >
            <Plus />
          </IconButton>
        </ToolGroup>

        <ToolGroup size="sm" label={loc.dsp.tempo} className={cn('flex items-center gap-0.5 py-0.5 px-1', bypass && 'opacity-60')}>
          <IconButton
            size="xs"
            label={`${loc.dsp.tempo} -${TEMPO_STEP.toFixed(2)}x`}
            disabled={tempo <= minTempo}
            onClick={() => handleTempoChange(clampTempo(tempo - TEMPO_STEP))}
          >
            <Minus />
          </IconButton>
          <button
            type="button"
            onClick={() => tempo !== 1 && handleTempoChange(1.0)}
            disabled={tempo === 1}
            title={tempo !== 1 ? loc.dsp.resetTempoTooltip : loc.dsp.tempo}
            className={cn(
              'inline-flex min-w-27 items-center justify-center gap-1 rounded-md px-1.5 py-0.5 text-xs whitespace-nowrap',
              tempo !== 1 ? 'text-accent-cyan hover:bg-white/5' : 'text-fg-secondary',
            )}
          >
            <span className="text-fg-muted">{loc.dsp.tempoShort}</span>
            <span className="font-mono font-bold tabular-nums">{tempo.toFixed(2)}x</span>
            {tempo !== 1 && <RotateCcw size={10} className="opacity-80" />}
          </button>
          <IconButton
            size="xs"
            label={`${loc.dsp.tempo} +${TEMPO_STEP.toFixed(2)}x`}
            disabled={tempo >= maxTempo}
            onClick={() => handleTempoChange(clampTempo(tempo + TEMPO_STEP))}
          >
            <Plus />
          </IconButton>
        </ToolGroup>
      </div>

      {/* Right: Optional active stage indicators + quick reset + studio jump */}
      <div className="flex flex-wrap items-center justify-center gap-1.5 @4xl:justify-end">
        {activeStages.map((stage) => (
          <Button
            key={stage.key}
            variant="tinted"
            tone={stage.tone}
            size="sm"
            onClick={() => setActiveTab('dsp')}
            title={stage.title}
            className="h-6.5 rounded-full px-2 py-0 text-2xs font-bold tracking-wide"
          >
            {stage.label}
          </Button>
        ))}
        {isModified && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (pitch !== 0) handlePitchChange(0);
              if (tempo !== 1) handleTempoChange(1.0);
            }}
            title={loc.dsp.resetAll}
            className="h-7 px-2 text-xs text-fg-muted hover:text-fg"
          >
            <RotateCcw />
            {loc.dsp.reset}
          </Button>
        )}
        <Button variant="tinted" tone="purple" size="sm" onClick={() => setActiveTab('dsp')}>
          <Sliders />
          {loc.nav.dsp}
        </Button>
        <Button variant="tinted" tone="cyan" size="sm" onClick={() => setIsExportOpen(true)} title={loc.settings.exportOpus}>
          <FileAudio />
          {loc.nav.export}
        </Button>
      </div>
    </Card>
  );
});
