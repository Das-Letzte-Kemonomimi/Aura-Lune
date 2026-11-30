import React from 'react';
import { BarList, Donut } from '../../../components/charts';
import { ProgressBar } from '../../../components/ui';
import { Headphones } from '../../../components/ui/icons';
import { fmt } from '../../../utils/fmt';
import { PanelHint, SectionFrame } from './SectionFrame';
import type { SectionProps } from './sectionProps';

const ChartTitle = ({ children }: { children: React.ReactNode }) => (
  <h4 className="mb-2 text-xs font-bold tracking-wide text-fg-muted uppercase">{children}</h4>
);

export const AudiophileSection = React.memo(function AudiophileSection({ recap, loc, format }: SectionProps) {
  const { audiophile, totals } = recap;
  if (totals.listened_ms <= 0) {
    return (
      <SectionFrame icon={<Headphones size={16} />} tone="cyan" title={loc.stats.audioTitle}>
        <PanelHint>{loc.stats.topEmpty}</PanelHint>
      </SectionFrame>
    );
  }

  const dsp = [
    { key: 'tempo', label: loc.stats.dspTempo, ms: audiophile.dsp.tempo_ms },
    { key: 'pitch', label: loc.stats.dspPitch, ms: audiophile.dsp.pitch_ms },
    { key: 'eq', label: loc.stats.dspEq, ms: audiophile.dsp.eq_ms },
    { key: 'stems', label: loc.stats.dspStems, ms: audiophile.dsp.stems_ms },
  ];

  return (
    <SectionFrame icon={<Headphones size={16} />} tone="cyan" title={loc.stats.audioTitle}>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(56),1fr))] gap-6">
        <div>
          <ChartTitle>{loc.stats.formatsLabel}</ChartTitle>
          <Donut
            label={loc.stats.formatsLabel}
            tableHeaders={[loc.stats.tableCategory, loc.stats.tableListening]}
            data={audiophile.by_format.map((f) => ({ label: f.label, value: f.ms }))}
            formatValue={format.time}
            centerLabel={audiophile.by_format[0]?.label}
            otherLabel={loc.stats.otherLabel}
          />
        </div>
        <div className="flex flex-col gap-5">
          <div>
            <div className="mb-1 flex justify-between gap-2 text-ui">
              <span className="font-semibold text-fg">{loc.stats.hiresShare}</span>
              <span className="font-bold text-accent-cyan tabular-nums">{format.percent(audiophile.hires_share)}</span>
            </div>
            <ProgressBar value={audiophile.hires_share * 100} tone="cyan" label={loc.stats.hiresShare} />
            <p className="mt-1 text-xxs text-fg-muted">{loc.stats.hiresDesc}</p>
          </div>
          <div>
            <ChartTitle>{loc.stats.sampleRatesLabel}</ChartTitle>
            <BarList
              label={loc.stats.sampleRatesLabel}
              tone="cyan"
              items={audiophile.sample_rates.map((r) => ({
                key: r.label,
                label: fmt(loc.stats.khzUnit, format.number(Number(r.label) / 1000)),
                value: r.ms,
                display: format.time(r.ms),
              }))}
            />
          </div>
        </div>
        <div>
          <ChartTitle>{loc.stats.dspTitle}</ChartTitle>
          <BarList
            label={loc.stats.dspTitle}
            tone="purple"
            items={dsp.map((d) => ({ key: d.key, label: d.label, value: d.ms, display: format.time(d.ms) }))}
          />
        </div>
      </div>
    </SectionFrame>
  );
});
