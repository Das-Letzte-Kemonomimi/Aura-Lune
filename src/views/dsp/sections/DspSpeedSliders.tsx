import type React from 'react';
import type { DspStudioViewProps } from '../DspStudioView';
import { Target, Zap } from '../../../components/ui/icons';
import { SpeedSliderCard } from './SpeedSliderCard';
import { formatRatioStep, ratioPreset } from './speedSliderModel';

/** Two decimals with an explicit sign: `+2.00`, `-0.50`, `0.00`. */
const signed = (v: number) => (v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2));
const ratio = (v: number) => v.toFixed(2);

const SEMITONE_PRESETS = [-12, -7, -2, 0, 2, 7, 12] as const;
const TEMPO_PRESETS = [0.75, 1.0, 1.25, 1.5, 1.75].map(ratioPreset);
const RATE_PRESETS = [0.8, 0.9, 1.0, 1.1, 1.25].map(ratioPreset);

interface ReadoutProps extends Pick<DspStudioViewProps, 'loc' | 'dspCombination'> {
  /** After the key or tempo that comes out. */
  known?: React.ReactNode;
  /** After the plain change, when the song's own key or tempo is not known. */
  unknown?: React.ReactNode;
}

function KeyReadout({ loc, dspCombination, known, unknown }: ReadoutProps) {
  const { totalKey, totalPitchSemitones } = dspCombination;
  return (
    <span className={totalKey ? undefined : 'text-fg-muted'}>
      <Target size={16} className="icon-inline mr-1" />
      {loc.dsp.keyLabel}:{' '}
      {totalKey ? (
        <>
          <strong className="text-fg">{totalKey.camelot}</strong> ({totalKey.keyName})
          {totalKey.centsOffset !== 0 && ` ${totalKey.centsOffset > 0 ? '+' : ''}${totalKey.centsOffset}¢`}
          {known}
        </>
      ) : (
        <>
          {signed(totalPitchSemitones)} st{unknown}
        </>
      )}
    </span>
  );
}

function TempoReadout({ loc, dspCombination, known, unknown }: ReadoutProps) {
  const { totalBpm, totalSpeedRatio } = dspCombination;
  return (
    <span className={totalBpm ? undefined : 'text-fg-muted'}>
      <Zap size={16} className="icon-inline mr-1" />
      {loc.dsp.tempoShort}:{' '}
      {totalBpm ? (
        <>
          <strong className="text-fg">{totalBpm.toFixed(1)} BPM</strong>
          {known}
        </>
      ) : (
        <>
          {ratio(totalSpeedRatio)}x{unknown}
        </>
      )}
    </span>
  );
}

const Sum = ({ children }: { children: React.ReactNode }) => <span className="ml-1 text-xxs text-accent-amber">(Σ {children})</span>;

type DspSpeedSlidersProps = Pick<
  DspStudioViewProps,
  'loc' | 'status' | 'dspCombination' | 'activeTrackKeyBpm' | 'handlePitchChange' | 'handleTempoChange' | 'handleRateChange'
>;

/**
 * Pitch (the key without the speed), tempo (the speed without the key) and rate (both, like a
 * turntable), each with the key or tempo that comes out.
 */
export function DspSpeedSliders({
  loc,
  status,
  dspCombination,
  activeTrackKeyBpm,
  handlePitchChange,
  handleTempoChange,
  handleRateChange,
}: DspSpeedSlidersProps) {
  const { pitch_semitones: pitch, tempo_ratio: tempo, rate_ratio: rate, capabilities } = status;
  const { hasRate, rateSemitones, totalPitchSemitones, totalSpeedRatio } = dspCombination;

  return (
    <>
      <SpeedSliderCard
        label={loc.dsp.pitch}
        value={pitch}
        neutral={0}
        onChange={handlePitchChange}
        min={capabilities.min_pitch_semitones}
        max={capabilities.max_pitch_semitones}
        formatEntry={signed}
        placeholder="0.00"
        entryTitle={loc.dsp.enterValuePitch}
        unit={`${loc.dsp.semitones} (${Math.round(pitch * 100)} ${loc.dsp.cents}) · ${(2 ** (pitch / 12)).toFixed(3)}x`}
        presets={SEMITONE_PRESETS.map((st) => ({
          value: st,
          label: st === 0 ? `0 ${loc.dsp.semitones}` : st > 0 ? `+${st}` : String(st),
        }))}
        info={
          <KeyReadout
            loc={loc}
            dspCombination={dspCombination}
            known={hasRate && <Sum>{signed(totalPitchSemitones)} st</Sum>}
            unknown={`${hasRate ? ` (${ratio(pitch)} st + ${loc.dsp.rateShort} ${signed(rateSemitones)} st)` : ''}${loc.dsp.noBaseKey}`}
          />
        }
      />
      <SpeedSliderCard
        label={loc.dsp.tempo}
        value={tempo}
        neutral={1}
        onChange={handleTempoChange}
        min={capabilities.min_tempo_ratio}
        max={capabilities.max_tempo_ratio}
        formatStep={formatRatioStep}
        formatEntry={ratio}
        placeholder="1.00"
        entryTitle={loc.dsp.enterValueTempo}
        unit={`x (${Math.round(tempo * 100)}%)`}
        presets={TEMPO_PRESETS}
        info={
          <TempoReadout
            loc={loc}
            dspCombination={dspCombination}
            known={
              <>
                {activeTrackKeyBpm?.bpm ? ` (${loc.dsp.fromBpm} ${activeTrackKeyBpm.bpm.toFixed(1)})` : ''}
                {hasRate && <Sum>{ratio(totalSpeedRatio)}x</Sum>}
              </>
            }
            unknown={`${hasRate ? ` (${ratio(tempo)}x × ${loc.dsp.rateShort} ${ratio(rate)}x)` : ''}${loc.dsp.noBaseBpm}`}
          />
        }
      />
      <SpeedSliderCard
        label={loc.dsp.speed}
        value={rate}
        neutral={1}
        onChange={handleRateChange}
        sliderMin={0.5}
        sliderMax={2.0}
        min={0.1}
        max={3.0}
        formatStep={formatRatioStep}
        formatEntry={ratio}
        placeholder="1.00"
        entryTitle={loc.dsp.enterValueSpeed}
        unit={`x (${Math.round(rate * 100)}%)`}
        presets={RATE_PRESETS}
        info={
          <>
            <KeyReadout loc={loc} dspCombination={dspCombination} />
            <span aria-hidden="true">·</span>
            <TempoReadout loc={loc} dspCombination={dspCombination} />
          </>
        }
      />
    </>
  );
}
