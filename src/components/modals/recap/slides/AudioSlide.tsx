import React from 'react';
import { Fact, SlideLayout } from './SlideLayout';
import { Reveal } from '../stage/Kinetic';
import type { SlideProps } from './slideProps';

/** A ring that fills to the hi-res share, with the formats and DSP time around it. */
export const AudioSlide = React.memo(function AudioSlide({ recap, loc, format }: SlideProps) {
  const { audiophile } = recap;
  const dsp: Array<[string, number]> = [
    [loc.stats.dspTempo, audiophile.dsp.tempo_ms],
    [loc.stats.dspPitch, audiophile.dsp.pitch_ms],
    [loc.stats.dspEq, audiophile.dsp.eq_ms],
    [loc.stats.dspStems, audiophile.dsp.stems_ms],
  ];
  const topFormat = audiophile.by_format[0]?.label;
  const percent = Math.round(Math.max(0, Math.min(1, audiophile.hires_share)) * 100);

  return (
    <SlideLayout lead={loc.recapModal.audioLead}>
      <Reveal effect="pop" step={1} className="relative grid size-56 place-items-center">
        <svg viewBox="0 0 120 120" className="absolute inset-0 -rotate-90" aria-hidden="true">
          <circle cx="60" cy="60" r="52" fill="none" stroke="rgb(255 255 255 / 0.15)" strokeWidth="12" />
          <circle
            cx="60"
            cy="60"
            r="52"
            fill="none"
            stroke="white"
            strokeWidth="12"
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={`${percent} 100`}
            className="motion-safe:animate-recap-gauge"
          />
        </svg>
        <span className="text-6xl font-black tabular-nums text-shadow-deep">{format.percent(audiophile.hires_share)}</span>
      </Reveal>
      <Reveal step={4}>
        <p className="text-lg font-bold text-white/85">
          {loc.stats.hiresShare} · {loc.stats.hiresDesc}
        </p>
      </Reveal>
      <div className="grid w-full max-w-md grid-cols-2 gap-3">
        {topFormat && <Fact label={loc.recapModal.topFormat} value={topFormat} step={6} />}
        {dsp
          .filter(([, ms]) => ms > 0)
          .map(([label, ms], i) => (
            <Fact key={label} label={label} value={format.time(ms)} step={7 + i} />
          ))}
      </div>
    </SlideLayout>
  );
});
