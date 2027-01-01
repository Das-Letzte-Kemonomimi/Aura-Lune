import React from 'react';
import { Activity, Zap, ShieldCheck } from '../../../components/ui/icons';
import { Badge, Button, SettingRow, SettingsGroup, SliderRow, Spinner } from '../../../components/ui';
import { SegmentedRow } from '../ChoiceRow';
import { ToggleRow } from '../ToggleRow';
import type { Translations } from '../../../i18n';
import { formatSignedDb } from '../../../utils/preamp';

type ReplayGainMode = 'Off' | 'Track' | 'Album' | 'Auto';

export interface ReplayGainOptionProps {
  loc: Translations;
  replaygainMode: ReplayGainMode;
  replaygainPreAmp: number;
  replaygainFallbackGain: number;
  replaygainPreventClipping: boolean;
  onSetReplayGain: (mode: ReplayGainMode, preAmp: number, fallback: number, preventClipping: boolean) => void;
  replaygainStatus: [number, number, boolean];
  replaygainScanWriteTags: boolean;
  onToggleReplaygainScanWriteTags: () => void;
  onScanLibraryReplayGain: () => void;
  isReplaygainScanning: boolean;
}

/** Mirrors `domain::replaygain::{TAGGED,UNTAGGED}_PREAMP_*`. */
const TAGGED_PREAMP_MIN_DB = -12;
const TAGGED_PREAMP_MAX_DB = 12;
const UNTAGGED_PREAMP_MIN_DB = -15;
const UNTAGGED_PREAMP_MAX_DB = 15;

export const ReplayGainOption: React.FC<ReplayGainOptionProps> = ({
  isReplaygainScanning,
  loc,
  onScanLibraryReplayGain,
  onSetReplayGain,
  onToggleReplaygainScanWriteTags,
  replaygainFallbackGain,
  replaygainMode,
  replaygainPreAmp,
  replaygainPreventClipping,
  replaygainScanWriteTags,
  replaygainStatus,
}) => {
  const modes: { value: ReplayGainMode; label: string }[] = [
    { value: 'Off', label: loc.settings.replaygainModeOff },
    { value: 'Track', label: loc.settings.replaygainModeTrack },
    { value: 'Album', label: loc.settings.replaygainModeAlbum },
    { value: 'Auto', label: loc.settings.replaygainModeAuto },
  ];
  const active = replaygainMode !== 'Off';

  return (
    <SettingsGroup
      label={loc.settings.replaygainTitle}
      description={loc.settings.replaygainDesc}
      actions={
        active && (
          <Badge tone="purple">
            <Zap size={12} /> {modes.find((mode) => mode.value === replaygainMode)?.label}
          </Badge>
        )
      }
    >
      <SegmentedRow
        title={loc.settings.replaygainTitle}
        items={modes}
        value={replaygainMode}
        onChange={(mode) =>
          onSetReplayGain(mode, replaygainPreAmp, replaygainFallbackGain, replaygainPreventClipping)
        }
      />

      {/* Pre-amps, clipping guard and live status: only while normalisation is on */}
      {active && (
        <>
          <div className="flex flex-col gap-3 px-4 py-3">
            <SliderRow
              label={loc.settings.replaygainPreampTagged}
              min={TAGGED_PREAMP_MIN_DB}
              max={TAGGED_PREAMP_MAX_DB}
              step={0.5}
              value={replaygainPreAmp}
              format={formatSignedDb}
              onChange={(preAmp) =>
                onSetReplayGain(replaygainMode, preAmp, replaygainFallbackGain, replaygainPreventClipping)
              }
            />
            <SliderRow
              label={loc.settings.replaygainPreampUntagged}
              min={UNTAGGED_PREAMP_MIN_DB}
              max={UNTAGGED_PREAMP_MAX_DB}
              step={0.5}
              value={replaygainFallbackGain}
              format={formatSignedDb}
              onChange={(fallback) =>
                onSetReplayGain(replaygainMode, replaygainPreAmp, fallback, replaygainPreventClipping)
              }
            />
          </div>
          <ToggleRow
            icon={<ShieldCheck size={16} className="text-accent-green" />}
            title={loc.settings.replaygainPreventClipping}
            checked={replaygainPreventClipping}
            onChange={(on) => onSetReplayGain(replaygainMode, replaygainPreAmp, replaygainFallbackGain, on)}
          />
          <div className="flex items-center justify-between px-4 py-2.5 text-xs">
            <div className="flex items-center gap-1.5 text-fg-muted">
              <span>{loc.settings.replaygainTargetAdjustment}:</span>
              <strong className="font-mono text-fg">{formatSignedDb(replaygainStatus[0])}</strong>
            </div>
            {replaygainStatus[2] ? (
              <div className="flex items-center gap-1 font-semibold text-accent-green">
                <ShieldCheck size={14} /> {loc.settings.replaygainLimiterActive}
              </div>
            ) : (
              <div className="flex items-center gap-1 text-fg-muted">{loc.settings.replaygainLimiterOff}</div>
            )}
          </div>
        </>
      )}

      {/* EBU R128 loudness scanner */}
      <ToggleRow
        title={loc.settings.scanReplayGainWriteTags}
        checked={replaygainScanWriteTags}
        onChange={onToggleReplaygainScanWriteTags}
      />
      <SettingRow
        compact
        title={loc.settings.scanReplayGainLibrary}
        control={
          <Button variant="secondary" onClick={onScanLibraryReplayGain} disabled={isReplaygainScanning}>
            {isReplaygainScanning ? <Spinner size="sm" /> : <Activity />}
            {isReplaygainScanning ? loc.settings.scanReplayGainScanning : loc.settings.scanReplayGainLibrary}
          </Button>
        }
      />
    </SettingsGroup>
  );
};
