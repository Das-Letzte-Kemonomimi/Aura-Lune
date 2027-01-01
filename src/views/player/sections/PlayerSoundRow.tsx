import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, Minus, Plus, RotateCcw, Sparkles } from '../../../components/ui/icons';
import type { PlayerViewProps } from '../PlayerView';
import { IconButton, MenuItem, Popover } from '../../../components/ui';
import { useTrimToFit } from '../../../hooks/useTrimToFit';
import { cn } from '../../../utils/cn';
import { KitButton, KitGroup } from './kit';
import { vibeItems } from './playerDisplayModel';
import { PlayerEqMenu, type PlayerEqMenuProps } from './PlayerEqMenu';

export type PlayerSoundRowProps = PlayerEqMenuProps &
  Pick<PlayerViewProps, 'activeDspVibe' | 'handleApplyDspVibe' | 'handlePitchChange' | 'handleTempoChange'>;

const PITCH_STEP = 0.5;
const TEMPO_STEP = 0.05;

/** What the row gives up to stay on one line: the vibes fold into one menu, then it wraps. */
const TRIM_STEPS = ['', 'vibes', 'vibes wrap'] as const;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

interface StepperProps {
  /** Full name for the group and its buttons. */
  name: string;
  /** Short name in front of the value. */
  shortName: string;
  value: string;
  changed: boolean;
  resetLabel: string;
  /** Size of one step as shown in the button names, e.g. `0.5 st`. */
  stepText: string;
  canDecrease: boolean;
  canIncrease: boolean;
  onDecrease: () => void;
  onIncrease: () => void;
  onReset: () => void;
}

/** Minus, value, plus. A click on a changed value resets it. */
function Stepper({ name, shortName, value, changed, resetLabel, stepText, canDecrease, canIncrease, onDecrease, onIncrease, onReset }: StepperProps) {
  return (
    <div role="group" aria-label={name} className="flex h-7 shrink-0 items-center rounded-md bg-black/30">
      <IconButton size="xs" label={`${name} -${stepText}`} disabled={!canDecrease} onClick={onDecrease}>
        <Minus />
      </IconButton>
      <button
        type="button"
        data-stationary
        onClick={onReset}
        disabled={!changed}
        title={changed ? resetLabel : name}
        className={cn(
          'inline-flex min-w-26 items-center justify-center gap-1.5 rounded-md px-1 text-xs whitespace-nowrap not-disabled:hover:text-fg disabled:opacity-100',
          changed ? 'text-lit-cyan' : 'text-fg-secondary',
        )}
      >
        {shortName}
        <span className="font-mono font-semibold tabular-nums">{value}</span>
        {changed && <RotateCcw size={12} />}
      </button>
      <IconButton size="xs" label={`${name} +${stepText}`} disabled={!canIncrease} onClick={onIncrease}>
        <Plus />
      </IconButton>
    </div>
  );
}

/** First tool row: how the song sounds. Vibes, pitch, tempo and the equalizer. */
export const PlayerSoundRow: React.FC<PlayerSoundRowProps> = React.memo(({
  activeDspVibe,
  handleApplyDspVibe,
  handlePitchChange,
  handleTempoChange,
  ...eqProps
}) => {
  const { loc, status } = eqProps;
  const rowRef = useRef<HTMLDivElement>(null);
  useTrimToFit(rowRef, rowRef, TRIM_STEPS);
  const [vibesOpen, setVibesOpen] = useState(false);
  const closeVibes = useCallback(() => setVibesOpen(false), []);

  // Close the folded Vibes popover if the row widens and hides its trigger via `data-trim`.
  useEffect(() => {
    const el = rowRef.current;
    if (!vibesOpen || !el) return;
    const observer = new MutationObserver(() => {
      const trim = el.dataset.trim ?? '';
      if (!trim.split(' ').includes('vibes')) setVibesOpen(false);
    });
    observer.observe(el, { attributes: true, attributeFilter: ['data-trim'] });
    return () => observer.disconnect();
  }, [vibesOpen]);

  const { min_pitch_semitones: lowPitch, max_pitch_semitones: highPitch, min_tempo_ratio: lowTempo, max_tempo_ratio: highTempo } = status.capabilities;
  const minPitch = lowPitch < 0 ? lowPitch : -12;
  const maxPitch = highPitch > 0 ? highPitch : 12;
  const minTempo = lowTempo > 0 && lowTempo < 1 ? lowTempo : 0.25;
  const maxTempo = highTempo > 1 ? highTempo : 3;
  const pitch = status.pitch_semitones;
  const tempo = status.tempo_ratio;
  const stepPitch = (delta: number) => handlePitchChange(clamp(Math.round((pitch + delta) * 10) / 10, minPitch, maxPitch));
  const stepTempo = (delta: number) => handleTempoChange(clamp(Math.round((tempo + delta) * 100) / 100, minTempo, maxTempo));
  const vibes = vibeItems(loc);
  const activeVibe = vibes.find((v) => v.id === activeDspVibe);
  const VibeIcon = activeVibe?.icon ?? Sparkles;

  return (
    <div ref={rowRef} className="group/sound flex min-w-0 items-center gap-2 px-3 py-1 data-[trim~=wrap]:flex-wrap">
      <KitGroup label={loc.player.vibes} className="group-data-[trim~=vibes]/sound:hidden">
        {vibes.map((v) => (
          <KitButton
            key={v.id}
            icon={<v.icon />}
            pressed={activeDspVibe === v.id}
            title={v.desc}
            onClick={() => void handleApplyDspVibe(v.id)}
          >
            {v.label}
          </KitButton>
        ))}
      </KitGroup>
      <div className="hidden shrink-0 group-data-[trim~=vibes]/sound:block">
        <Popover
          open={vibesOpen}
          onClose={closeVibes}
          closeOnSelect
          fixed
          role="listbox"
          label={loc.player.vibes}
          trigger={
            <KitButton
              icon={<VibeIcon />}
              pressed={Boolean(activeVibe)}
              aria-haspopup="listbox"
              aria-expanded={vibesOpen}
              onClick={() => setVibesOpen((v) => !v)}
            >
              {activeVibe ? activeVibe.label : loc.player.vibes}
              <ChevronDown className="size-3" />
            </KitButton>
          }
        >
          {vibes.map((v) => (
            <MenuItem
              key={v.id}
              option
              icon={<v.icon />}
              selected={activeDspVibe === v.id}
              title={v.desc}
              onClick={() => void handleApplyDspVibe(v.id)}
            >
              {v.label}
            </MenuItem>
          ))}
        </Popover>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-2 group-data-[trim~=wrap]/sound:ml-0 group-data-[trim~=wrap]/sound:flex-wrap">
        <Stepper
          name={loc.dsp.pitch}
          shortName={loc.dsp.pitchShort}
          value={`${pitch > 0 ? '+' : ''}${pitch.toFixed(1)} st`}
          changed={pitch !== 0}
          resetLabel={loc.dsp.resetPitchTooltip}
          stepText={`${PITCH_STEP} st`}
          canDecrease={pitch > minPitch}
          canIncrease={pitch < maxPitch}
          onDecrease={() => stepPitch(-PITCH_STEP)}
          onIncrease={() => stepPitch(PITCH_STEP)}
          onReset={() => handlePitchChange(0)}
        />
        <Stepper
          name={loc.dsp.tempo}
          shortName={loc.dsp.tempoShort}
          value={`${tempo.toFixed(2)}x`}
          changed={tempo !== 1}
          resetLabel={loc.dsp.resetTempoTooltip}
          stepText={`${TEMPO_STEP.toFixed(2)}x`}
          canDecrease={tempo > minTempo}
          canIncrease={tempo < maxTempo}
          onDecrease={() => stepTempo(-TEMPO_STEP)}
          onIncrease={() => stepTempo(TEMPO_STEP)}
          onReset={() => handleTempoChange(1)}
        />
        <PlayerEqMenu {...eqProps} />
      </div>
    </div>
  );
});
