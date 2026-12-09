import React, { useMemo } from 'react';
import { Headphones, ShieldCheck, Sparkles, Wand2 } from '../../ui/icons';
import type { Translations } from '../../../i18n';
import { EQUALIZER_BANDS } from '../../../types/equalizer';
import type { AutoEqProfile } from '../../../utils/autoEqDatabase';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { engineError, matchEngineToTarget } from '../../../utils/graphicEqMatch';
import { ToggleSwitch } from '../../common';
import { GraphicEqCurve } from '../../eq/GraphicEqCurve';
import { Badge, Button, Card, EmptyState, SettingRow } from '../../ui';
import type { AppliedSettings } from './autoEqPane';

/** A band at this gain fills its half of the bar. */
const FULL_BAR_DB = 12;

export interface AutoEqPreviewProps {
  loc: Translations;
  profile: AutoEqProfile | null;
  applyPreamp: boolean;
  onApplyPreampChange: (value: boolean) => void;
  matchEngine: boolean;
  onMatchEngineChange: (value: boolean) => void;
  onApply: (profile: AutoEqProfile, settings: AppliedSettings) => void;
}

const formLabel = (loc: Translations, form: AutoEqProfile['form']) =>
  form === 'over-ear' ? loc.autoEq.formOverEar : form === 'in-ear' ? loc.autoEq.formInEar : loc.autoEq.formEarbud;

/** The selected profile: what it does to the sound, who measured it, and the apply action. */
export const AutoEqPreview: React.FC<AutoEqPreviewProps> = ({
  loc,
  profile,
  applyPreamp,
  onApplyPreampChange,
  matchEngine,
  onMatchEngineChange,
  onApply,
}) => {
  // What would be applied: the profile's own gains, or gains fitted to the engine's real filters.
  const fit = useMemo(
    () => (profile && matchEngine ? matchEngineToTarget(profile.bands, profile.preampDb) : null),
    [profile, matchEngine],
  );
  const target = useMemo(() => (profile ? matchEngineToTarget(profile.bands, profile.preampDb).target : undefined), [profile]);

  if (!profile) {
    return (
      <div className="flex items-center justify-center overflow-y-auto bg-black/20 px-6 py-5">
        <EmptyState icon={<Headphones size={28} />} title={loc.autoEq.noModels} />
      </div>
    );
  }

  const bands = fit?.bands ?? profile.bands;
  const preampDb = fit?.preampDb ?? profile.preampDb;
  const deviation = fit ? fit.rmsErrorDb : engineError(profile.bands, profile.bands).rmsDb;
  const credit = profile.rig
    ? fmt(loc.autoEq.measuredByRig, profile.source, profile.rig)
    : fmt(loc.autoEq.measuredBy, profile.source);

  return (
    <div className="flex min-h-0 flex-col justify-between overflow-y-auto bg-black/20 px-6 py-5">
      <div>
        <Badge tone="pink" size="xs">
          {formLabel(loc, profile.form)} • {profile.source}
        </Badge>
        <h3 className="mt-1.5 mb-0.5 text-lg font-bold">{profile.name}</h3>
        <div className="text-ui text-fg-secondary">{credit}</div>

        <GraphicEqCurve className="mt-4" bands={bands} enabled targetCurve={target} label={loc.autoEq.curveLabel} />
        <p className="mt-1.5 text-xs text-fg-muted">{loc.autoEq.curveLegend}</p>

        <div className="mt-4">
          <div className="mb-2 text-xs font-semibold text-fg-secondary">{loc.autoEq.bandGain}</div>
          <Card variant="inset" padding="none" className="grid h-32 grid-cols-10 items-center gap-1.5 p-2">
            {bands.map((gain, idx) => {
              const isPositive = gain >= 0;
              const heightPercent = Math.min(100, (Math.abs(gain) / FULL_BAR_DB) * 100);
              return (
                <div key={EQUALIZER_BANDS[idx].freq} className="relative flex h-full flex-col items-center justify-end">
                  <span className={cn('mb-1 text-2xs font-bold', isPositive ? 'text-accent-pink' : 'text-accent-cyan')}>
                    {gain > 0 ? `+${gain.toFixed(1)}` : gain.toFixed(1)}
                  </span>
                  <div className="relative h-14 w-3 overflow-hidden rounded-sm bg-white/5">
                    <div className="absolute top-1/2 right-0 left-0 h-px bg-white/25" />
                    <div
                      className={cn('absolute right-0 left-0 rounded-xs', isPositive ? 'bottom-1/2 bg-accent-pink' : 'top-1/2 bg-accent-cyan')}
                      style={{ height: `${heightPercent / 2}%` }}
                    />
                  </div>
                  <span className="mt-1.5 text-2xs whitespace-nowrap text-fg-secondary">{EQUALIZER_BANDS[idx].short}</span>
                </div>
              );
            })}
          </Card>
        </div>

        <Card padding="none" className="mt-4 px-3.5">
          <SettingRow
            icon={<Wand2 size={16} className="text-accent-cyan" />}
            title={loc.autoEq.matchEngine}
            description={`${loc.autoEq.matchEngineDesc} ${fmt(loc.autoEq.matchDeviation, deviation.toFixed(1))}`}
            control={<ToggleSwitch checked={matchEngine} onChange={onMatchEngineChange} label={loc.autoEq.matchEngine} />}
          />
          <SettingRow
            className="border-t border-line"
            icon={<ShieldCheck size={16} className="text-accent-green" />}
            title={`${loc.autoEq.preampCompensation} (${preampDb.toFixed(1)} dB)`}
            description={loc.autoEq.preampDesc}
            control={<ToggleSwitch checked={applyPreamp} onChange={onApplyPreampChange} label={loc.autoEq.preampCompensation} />}
          />
        </Card>
      </div>

      <div className="mt-5">
        <Button variant="primary" size="lg" onClick={() => onApply(profile, { bands: [...bands], preampDb })} className="w-full">
          <Sparkles /> {`${loc.autoEq.applyBtn} ${profile.name}`}
        </Button>
        <p className="mt-3 text-center text-xs text-fg-muted">{loc.autoEq.attribution}</p>
      </div>
    </div>
  );
};
