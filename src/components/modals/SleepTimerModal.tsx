import React, { useEffect, useId, useState } from 'react';
import { Moon, Clock, VolumeX, Check, BellOff, Sliders } from '../ui/icons';
import type { Language } from '../../i18n';
import { getTranslations } from '../../i18n';
import { cn } from '../../utils/cn';
import { fmt } from '../../utils/fmt';
import { ToggleSwitch } from '../common';
import {
  Button,
  Callout,
  Card,
  Chip,
  FieldLabel,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalShell,
  NudgeButtons,
  RangeSlider,
  SettingRow,
  TextField,
} from '../ui';

interface SleepTimerModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentLang?: Language;
  remainingSec: number | null;
  targetMode: 'time' | 'end_of_track' | null;
  fadeOut: boolean;
  onSetTimer: (minutes: number | 'end_of_track', fadeOut: boolean) => void;
  onCancelTimer: () => void;
}

const PRESET_MINUTES = [15, 30, 45, 60, 90];
const MIN_MINUTES = 1;
const MAX_MINUTES = 720;
const SLIDER_MAX = 180;
const NUDGE_STEPS = [-15, -5, -1, 1, 5, 15] as const;

const formatCountdown = (secs: number) => {
  const mins = Math.floor(secs / 60);
  const s = secs % 60;
  return `${mins}:${s < 10 ? '0' : ''}${s}`;
};

export const SleepTimerModal: React.FC<SleepTimerModalProps> = ({
  isOpen,
  onClose,
  currentLang = 'pl',
  remainingSec,
  targetMode,
  fadeOut,
  onSetTimer,
  onCancelTimer,
}) => {
  const [selectedMinutes, setSelectedMinutes] = useState<number>(30);
  const [isEndOfTrack, setIsEndOfTrack] = useState<boolean>(false);
  const [enableFadeOut, setEnableFadeOut] = useState<boolean>(fadeOut);
  const id = useId();

  useEffect(() => {
    if (isOpen) {
      if (targetMode === 'end_of_track') {
        setIsEndOfTrack(true);
      } else if (remainingSec && remainingSec > 0) {
        setIsEndOfTrack(false);
        setSelectedMinutes(Math.max(1, Math.ceil(remainingSec / 60)));
      } else {
        setIsEndOfTrack(false);
        setSelectedMinutes(30);
      }
      setEnableFadeOut(fadeOut);
    }
  }, [isOpen, targetMode, remainingSec, fadeOut]);

  if (!isOpen) return null;

  const loc = getTranslations(currentLang);

  const setMinutes = (mins: number) => {
    setIsEndOfTrack(false);
    setSelectedMinutes(Math.max(MIN_MINUTES, Math.min(MAX_MINUTES, mins)));
  };

  const handleNumberChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseInt(e.target.value, 10);
    setIsEndOfTrack(false);
    if (!isNaN(val)) setMinutes(val);
  };

  const cancelAndClose = () => {
    onCancelTimer();
    onClose();
  };

  const custom = !isEndOfTrack;

  return (
    <ModalShell onClose={onClose} layer="nested" size="sm" labelledBy={`${id}-title`}>
      <ModalHeader
        titleId={`${id}-title`}
        title={loc.sleepTimerModal.title}
        subtitle={loc.sleepTimerModal.subtitle}
        icon={<Moon size={20} />}
        tone="purple"
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody className="flex flex-col gap-4">
        {/* Active countdown (while the timer runs) */}
        {remainingSec !== null && remainingSec > 0 && (
          <Callout tone="purple" className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Clock size={18} className="text-accent-cyan" />
              <div>
                <span className="block text-xs text-fg-muted">{loc.sleepTimerModal.activeTimer}</span>
                <span className="font-mono text-lg font-bold text-accent-cyan">{formatCountdown(remainingSec)}</span>
              </div>
            </div>
            <Button variant="danger" size="sm" onClick={cancelAndClose}>
              <BellOff /> {loc.sleepTimerModal.cancel}
            </Button>
          </Callout>
        )}

        {targetMode === 'end_of_track' && (
          <Callout tone="cyan" className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-ui font-semibold text-accent-cyan">
              <Clock size={16} />
              {loc.sleepTimerModal.stopAfterCurrent}
            </div>
            <Button variant="danger" size="sm" onClick={cancelAndClose}>
              {loc.sleepTimerModal.cancel}
            </Button>
          </Callout>
        )}

        {/* Time choice: quick presets */}
        <div>
          <FieldLabel>{loc.sleepTimerModal.chooseTime}</FieldLabel>
          <div className="grid grid-cols-3 gap-2">
            {PRESET_MINUTES.map((mins) => (
              <Chip
                key={mins}
                pressed={!isEndOfTrack && selectedMinutes === mins}
                onClick={() => setMinutes(mins)}
                size="md"
              >
                {mins} {loc.stats.minsUnit}
              </Chip>
            ))}
            <Chip size="md" pressed={isEndOfTrack} onClick={() => setIsEndOfTrack(true)}>
              {loc.sleepTimerModal.endOfTrack}
            </Chip>
          </div>
        </div>

        {/* Manual adjustment (any number of minutes, stepper and slider) */}
        <Card variant="inset" padding="sm" className={cn('border', custom ? 'border-accent-pink/30' : 'border-line')}>
          <div className="mb-3 flex items-center justify-between">
            <label
              htmlFor={`${id}-minutes`}
              className={cn('label-caps flex items-center gap-1.5', custom && 'text-accent-pink')}
            >
              <Sliders size={14} />
              {loc.sleepTimerModal.customDuration}
            </label>
            <div className="flex items-center gap-1.5">
              <TextField
                id={`${id}-minutes`}
                type="number"
                mono
                min={MIN_MINUTES}
                max={MAX_MINUTES}
                value={selectedMinutes}
                onChange={handleNumberChange}
                onFocus={() => setIsEndOfTrack(false)}
                className={cn('w-17 px-2 py-1 text-center text-base font-bold', !custom && 'text-fg-muted')}
              />
              <span className={cn('text-ui font-semibold', custom ? 'text-accent-pink' : 'text-fg-muted')}>
                {loc.stats.minsUnit}
              </span>
            </div>
          </div>

          <NudgeButtons
            value={selectedMinutes}
            onChange={setMinutes}
            steps={NUDGE_STEPS}
            min={MIN_MINUTES}
            max={MAX_MINUTES}
            className="mb-3 *:flex-1 *:py-1"
          />

          <RangeSlider
            aria-label={loc.sleepTimerModal.customDuration}
            min={MIN_MINUTES}
            max={SLIDER_MAX}
            value={Math.min(SLIDER_MAX, selectedMinutes)}
            onChange={setMinutes}
            // Greyed while "end of track" is chosen instead of a custom duration.
            fillColor={custom ? undefined : 'var(--text-muted)'}
          />
          <div className="mt-1 flex justify-between font-mono text-2xs text-fg-muted">
            <span>{fmt(loc.sleepTimerModal.minutesShort, '1')}</span>
            <span>{fmt(loc.sleepTimerModal.minutesShort, '45')}</span>
            <span>{fmt(loc.sleepTimerModal.minutesShort, '90')} (1.5h)</span>
            <span>{fmt(loc.sleepTimerModal.minutesShort, '180')} (3h)</span>
          </div>
        </Card>

        {/* Fade-out option */}
        <SettingRow
          icon={<VolumeX size={14} className="text-accent-pink" />}
          title={loc.sleepTimerModal.gentleFade}
          description={loc.sleepTimerModal.gentleFadeDesc}
          control={
            <ToggleSwitch checked={enableFadeOut} onChange={setEnableFadeOut} label={loc.sleepTimerModal.gentleFade} />
          }
          className="py-0"
        />
      </ModalBody>

      <ModalFooter>
        <Button onClick={onClose}>{loc.common.close}</Button>
        <Button
          variant="primary"
          onClick={() => {
            onSetTimer(isEndOfTrack ? 'end_of_track' : selectedMinutes, enableFadeOut);
            onClose();
          }}
        >
          <Check /> {loc.sleepTimerModal.startTimer}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
};
