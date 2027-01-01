import React, { useMemo, useState } from 'react';
import { Check, ShieldCheck, Wand2 } from '../../ui/icons';
import { EQUALIZER_BANDS } from '../../../types/equalizer';
import type { AutoEqProfile } from '../../../utils/autoEqDatabase';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { engineError, matchEngineToTarget } from '../../../utils/graphicEqMatch';
import { ToggleSwitch } from '../../common/ToggleSwitch';
import { GraphicEqCurve } from '../../eq/GraphicEqCurve';
import { Button, Card, SectionHeader, SettingRow } from '../../ui';
import type { AutoEqPaneProps } from './autoEqPane';

/** A band at this gain fills its half of the bar. */
const FULL_BAR_DB = 12;

type AutoEqPreviewProps = Omit<AutoEqPaneProps, 'onResetFlat'> & { profile: AutoEqProfile };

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
  const [applying, setApplying] = useState(false);
  const apply = async () => {
    setApplying(true);
    await onApply(profile, { bands, preampDb });
    setApplying(false);
  };

  // What would be applied: gains fitted to the engine's real filters, or the profile's own.
  const fit = useMemo(() => matchEngineToTarget(profile.bands, profile.preampDb), [profile]);
  const { bands, preampDb } = matchEngine ? fit : profile;
  const deviation = matchEngine ? fit.rmsErrorDb : engineError(profile.bands, profile.bands).rmsDb;
  const formLabel = { 'over-ear': loc.autoEq.formOverEar, 'in-ear': loc.autoEq.formInEar, earbud: loc.autoEq.formEarbud };
  const credit = profile.rig
    ? fmt(loc.autoEq.measuredByRig, profile.source, profile.rig)
    : fmt(loc.autoEq.measuredBy, profile.source);

  return (
    <div className="flex min-h-0 flex-col justify-between overflow-y-auto bg-ink/20 px-6 py-5">
      <div>
        <SectionHeader
          title={profile.name}
          description={
            <>
              {formLabel[profile.form]} · <span>{credit}</span>
            </>
          }
        />

        <GraphicEqCurve bands={bands} enabled targetCurve={fit.target} label={loc.autoEq.curveLabel} />
        <p className="mt-1.5 text-xs text-fg-muted">{loc.autoEq.curveLegend}</p>

        <div className="mt-4">
          <h4 className="label-caps mb-2">{loc.autoEq.bandGain}</h4>
          <Card variant="inset" padding="none" className="grid h-32 grid-cols-10 items-center gap-1.5 p-2">
            {bands.map((gain, idx) => {
              const isPositive = gain >= 0;
              const heightPercent = Math.min(100, (Math.abs(gain) / FULL_BAR_DB) * 100);
              return (
                <div key={EQUALIZER_BANDS[idx].freq} className="relative flex h-full flex-col items-center justify-end">
                  <span className={cn('mb-1 text-2xs font-bold tabular-nums', isPositive ? 'text-accent-pink' : 'text-accent-cyan')}>
                    {gain > 0 ? `+${gain.toFixed(1)}` : gain.toFixed(1)}
                  </span>
                  <div className="relative h-14 w-3 overflow-hidden rounded-sm bg-fg/5">
                    <div className="absolute top-1/2 right-0 left-0 h-px bg-fg/25" />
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
            icon={<Wand2 size={16} />}
            title={loc.autoEq.matchEngine}
            description={`${loc.autoEq.matchEngineDesc} ${fmt(loc.autoEq.matchDeviation, deviation.toFixed(1))}`}
            control={<ToggleSwitch checked={matchEngine} onChange={onMatchEngineChange} label={loc.autoEq.matchEngine} />}
          />
          <SettingRow
            className="border-t border-line"
            icon={<ShieldCheck size={16} />}
            title={`${loc.autoEq.preampCompensation} (${preampDb.toFixed(1)} dB)`}
            description={loc.autoEq.preampDesc}
            control={<ToggleSwitch checked={applyPreamp} onChange={onApplyPreampChange} label={loc.autoEq.preampCompensation} />}
          />
        </Card>
      </div>

      <div className="mt-5">
        <Button variant="primary" size="lg" busy={applying} onClick={() => void apply()} className="w-full">
          <Check /> {`${loc.autoEq.applyBtn} ${profile.name}`}
        </Button>
        <p className="mt-3 text-center text-xs text-fg-muted">{loc.autoEq.attribution}</p>
      </div>
    </div>
  );
};
