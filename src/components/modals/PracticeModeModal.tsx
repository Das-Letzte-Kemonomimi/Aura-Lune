import React, { useId } from 'react';
import type { Translations } from '../../i18n';
import type { PracticeMode } from '../../hooks/usePracticeMode';
import {
  COUNT_IN_BARS,
  PRACTICE_MAX_PERCENT,
  PRACTICE_MAX_STEP,
  PRACTICE_MIN_PERCENT,
  PRACTICE_MIN_STEP,
  passesToTarget,
  type CountInBars,
} from '../../utils/practiceMode';
import { fmt } from '../../utils/fmt';
import { formatTimeMs } from '../../utils/timeFormat';
import {
  Button,
  Callout,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalShell,
  SegmentedControl,
  SettingRow,
  SettingsGroup,
  SliderRow,
} from '../ui';
import { Metronome, Pause, Play, Repeat } from '../ui/icons';
import { ToggleSwitch } from '../common/ToggleSwitch';

export interface PracticeModeModalProps {
  onClose: () => void;
  practice: PracticeMode;
  loopPointA: number | null;
  loopPointB: number | null;
  onEditLoop: () => void;
  loc: Translations;
}

const percent = (value: number) => `${value}%`;

export const PracticeModeModal: React.FC<PracticeModeModalProps> = ({
  onClose,
  practice,
  loopPointA,
  loopPointB,
  onEditLoop,
  loc,
}) => {
  const titleId = useId();
  const { session, settings, setSettings, isActive } = practice;
  const t = loc.practice;
  const hasLoop = loopPointA !== null && loopPointB !== null && loopPointB > loopPointA;
  const countInLabels: Record<CountInBars, string> = { 0: t.countInOff, 1: t.countInOneBar, 2: t.countInTwoBars };

  const progress =
    session.phase === 'preparing'
      ? t.analyzing
      : session.phase === 'countIn'
        ? t.countingIn
        : fmt(t.progress, String(session.pass), String(session.tempoPercent));
  const missingTempo =
    session.phase !== 'idle' &&
    session.phase !== 'preparing' &&
    session.bpm === null &&
    (settings.metronome || settings.countInBars > 0);

  return (
    <ModalShell onClose={onClose} layer="studio" size="md" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={t.title}
        subtitle={t.subtitle}
        icon={<Metronome size={20} />}
        tone="cyan"
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody className="flex flex-col gap-4">
        {hasLoop ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-ui text-fg-muted">
            <span className="inline-flex items-center gap-1.5 font-mono">
              <Repeat size={14} />
              {formatTimeMs(loopPointA)} → {formatTimeMs(loopPointB)}
            </span>
            <Button size="sm" onClick={onEditLoop}>
              {t.editLoop}
            </Button>
          </div>
        ) : (
          <Callout tone="amber" className="flex flex-wrap items-center justify-between gap-2">
            <span>{t.needLoop}</span>
            <Button variant="tinted" tone="amber" size="sm" onClick={onEditLoop}>
              {t.editLoop}
            </Button>
          </Callout>
        )}

        {isActive && (
          <Callout tone="cyan" role="status" icon={<Metronome size={16} />}>
            <span className="font-semibold">{progress}</span>
            {session.bpm !== null && <span className="ml-2 text-fg-muted">{fmt(t.songTempo, String(session.bpm))}</span>}
          </Callout>
        )}
        {missingTempo && <Callout tone="amber">{t.noTempo}</Callout>}

        <div className="flex flex-col gap-3">
          <SliderRow
            label={t.startTempo}
            value={settings.startPercent}
            min={PRACTICE_MIN_PERCENT}
            max={PRACTICE_MAX_PERCENT}
            step={5}
            format={percent}
            tone="cyan"
            disabled={isActive}
            onChange={(startPercent) => setSettings((s) => ({ ...s, startPercent }))}
          />
          <SliderRow
            label={t.targetTempo}
            value={settings.targetPercent}
            min={PRACTICE_MIN_PERCENT}
            max={PRACTICE_MAX_PERCENT}
            step={5}
            format={percent}
            tone="pink"
            onChange={(targetPercent) => setSettings((s) => ({ ...s, targetPercent }))}
          />
          <SliderRow
            label={t.step}
            value={settings.stepPercent}
            min={PRACTICE_MIN_STEP}
            max={PRACTICE_MAX_STEP}
            format={percent}
            tone="amber"
            onChange={(stepPercent) => setSettings((s) => ({ ...s, stepPercent }))}
          />
          <p className="text-xs text-fg-muted">
            {fmt(t.repeatsToTarget, String(passesToTarget(settings)), String(settings.targetPercent))}
          </p>
        </div>

        <SettingsGroup label={t.rhythm}>
          <SettingRow
            compact
            title={t.countIn}
            control={
              <SegmentedControl
                label={t.countIn}
                size="sm"
                tone="cyan"
                value={String(settings.countInBars)}
                items={COUNT_IN_BARS.map((bars) => ({ value: String(bars), label: countInLabels[bars] }))}
                onChange={(value) =>
                  setSettings((s) => ({ ...s, countInBars: COUNT_IN_BARS.find((b) => String(b) === value) ?? 0 }))
                }
              />
            }
          />
          {settings.countInBars > 0 && (
            <SettingRow
              compact
              title={t.countInEveryPass}
              control={
                <ToggleSwitch
                  label={t.countInEveryPass}
                  checked={settings.countInEveryPass}
                  onChange={(countInEveryPass) => setSettings((s) => ({ ...s, countInEveryPass }))}
                />
              }
            />
          )}
          <SettingRow
            compact
            title={t.metronome}
            description={t.metronomeDesc}
            control={
              <ToggleSwitch
                label={t.metronome}
                checked={settings.metronome}
                onChange={(metronome) => setSettings((s) => ({ ...s, metronome }))}
              />
            }
          />
        </SettingsGroup>

        <p className="text-xs text-fg-muted">{t.processingNote}</p>
      </ModalBody>

      <ModalFooter>
        <Button onClick={onClose}>{loc.common.close}</Button>
        {isActive ? (
          <Button variant="danger" onClick={() => practice.stop()}>
            <Pause /> {t.stop}
          </Button>
        ) : (
          <Button variant="primary" disabled={!hasLoop} onClick={() => void practice.start()}>
            <Play fill="currentColor" /> {t.start}
          </Button>
        )}
      </ModalFooter>
    </ModalShell>
  );
};
