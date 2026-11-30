import React from 'react';
import { Fact, Headline, SlideLayout } from './SlideLayout';
import type { SlideProps } from './slideProps';

export const AudioSlide = React.memo(function AudioSlide({ recap, loc, format }: SlideProps) {
  const { audiophile } = recap;
  const dsp: Array<[string, number]> = [
    [loc.stats.dspTempo, audiophile.dsp.tempo_ms],
    [loc.stats.dspPitch, audiophile.dsp.pitch_ms],
    [loc.stats.dspEq, audiophile.dsp.eq_ms],
    [loc.stats.dspStems, audiophile.dsp.stems_ms],
  ];
  const topFormat = audiophile.by_format[0]?.label;

  return (
    <SlideLayout lead={loc.recapModal.audioLead} tone="cyan">
      <Headline className="text-6xl tabular-nums">{format.percent(audiophile.hires_share)}</Headline>
      <p className="text-md text-fg-secondary">
        {loc.stats.hiresShare} · {loc.stats.hiresDesc}
      </p>
      <div className="grid w-full max-w-md grid-cols-2 gap-3">
        {topFormat && <Fact label={loc.recapModal.topFormat} value={topFormat} />}
        {dsp
          .filter(([, ms]) => ms > 0)
          .map(([label, ms]) => (
            <Fact key={label} label={label} value={format.time(ms)} />
          ))}
      </div>
    </SlideLayout>
  );
});
