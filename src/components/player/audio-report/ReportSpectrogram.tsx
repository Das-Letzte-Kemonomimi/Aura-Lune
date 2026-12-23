import type React from 'react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Translations } from '../../../i18n';
import type { ReportSpectrogramData, TimedLevel } from '../../../types/audioReport';
import { clientPointToLocal } from '../../../utils/canvasDraw';
import { fmt } from '../../../utils/fmt';
import { Card, SegmentedControl } from '../../ui';
import { buildRgbLut, INFERNO_STOPS } from '../spectrum/palette';
import { decodePlane, formatHz, formatMoment, frequencyTicks, paintPlane, readPoint, timeTicks } from './audioReportModel';

type Side = 'all' | 'left' | 'right';

const LUT = buildRgbLut(INFERNO_STOPS, 256);
const LEGEND = `linear-gradient(to top, ${INFERNO_STOPS.join(', ')})`;
const LEVEL_TICKS = [0, 0.25, 0.5, 0.75, 1];

const percent = (share: number) => `${share * 100}%`;

export interface ReportSpectrogramProps {
  data: ReportSpectrogramData;
  truePeak: TimedLevel | null;
  t: Translations['audioReport'];
}

/** The whole track as a picture: time to the right, frequency upwards, level as brightness. */
export function ReportSpectrogram({ data, truePeak, t }: ReportSpectrogramProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const readoutRef = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState<Side>('all');
  const { columns, rows, front } = data;
  const hasSides = front.length === 2;
  const source = side === 'all' || !hasSides ? data.all : front[side === 'left' ? 0 : 1];
  const plane = useMemo(() => decodePlane(source), [source]);
  const durationMs = columns * data.column_ms;

  // The canvas has one pixel per value and CSS stretches it, so resizing needs no redraw.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.width = columns;
    canvas.height = rows;
    const image = ctx.createImageData(columns, rows);
    paintPlane(image.data, plane, columns, rows, LUT);
    ctx.putImageData(image, 0, 0);
  }, [plane, columns, rows]);

  // Written straight to the DOM: a state update per pointer move would render the whole picture.
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const readout = readoutRef.current;
    if (!readout) return;
    const { x, y, width, height } = clientPointToLocal(e.currentTarget, e.clientX, e.clientY);
    readout.textContent = readPoint(data, plane, x / width, y / height);
    readout.style.left = percent(x / width);
    readout.style.top = percent(y / height);
    // Beside the pointer, on the side with more room.
    readout.style.translate = `${x > width / 2 ? 'calc(-100% - 0.75rem)' : '0.75rem'} ${y > height / 2 ? '-120%' : '20%'}`;
    readout.hidden = false;
  };
  const onPointerLeave = () => {
    if (readoutRef.current) readoutRef.current.hidden = true;
  };

  return (
    <Card padding="sm">
      <div className="mb-3 flex min-h-8 flex-wrap items-center justify-between gap-2">
        <h3 className="text-ui font-bold text-fg">{t.spectrogram}</h3>
        {hasSides && (
          <SegmentedControl<Side>
            label={t.channels}
            size="sm"
            value={side}
            onChange={setSide}
            items={[
              { value: 'all', label: t.allChannels },
              { value: 'left', label: t.left },
              { value: 'right', label: t.right },
            ]}
          />
        )}
      </div>
      <div className="grid grid-cols-[2.5rem_minmax(0,1fr)_3.5rem] gap-x-2 font-mono text-2xs text-fg-muted tabular-nums">
        <div className="relative" aria-hidden="true">
          {frequencyTicks(data).map(({ label, at }) => (
            <span key={label} className="absolute right-0 translate-y-1/2" style={{ bottom: percent(at) }}>
              {label}
            </span>
          ))}
        </div>
        <div className="relative h-55 @3xl:h-80">
          <canvas
            ref={canvasRef}
            role="img"
            aria-label={fmt(t.spectrogramLabel, formatHz(data.min_hz), formatHz(data.max_hz))}
            className="size-full rounded-md"
            onPointerMove={onPointerMove}
            onPointerLeave={onPointerLeave}
          />
          <div
            ref={readoutRef}
            hidden
            className="tooltip-surface pointer-events-none absolute z-1 w-max rounded-md px-2 py-1 text-xxs text-fg"
          />
        </div>
        <div className="relative" aria-hidden="true">
          <div className="absolute inset-y-0 left-0 w-2 rounded-sm" style={{ background: LEGEND }} />
          {LEVEL_TICKS.map((at) => (
            <span key={at} className="absolute left-3.5 translate-y-1/2" style={{ bottom: percent(at) }}>
              {Math.round(data.floor_db * (1 - at))}
            </span>
          ))}
        </div>
        <div className="relative col-start-2 mt-1 h-8" aria-hidden="true">
          {timeTicks(durationMs).map(({ label, at }) => (
            <span key={label} className="absolute top-3.5 -translate-x-1/2 first:translate-x-0" style={{ left: percent(at) }}>
              {label}
            </span>
          ))}
          {truePeak && (
            <span
              className="absolute top-0 size-2.5 -translate-x-1/2 bg-accent-amber [clip-path:polygon(50%_0,100%_100%,0_100%)]"
              style={{ left: percent(Math.min(1, truePeak.at_ms / durationMs)) }}
              title={`${t.truePeak} ${fmt(t.atTime, formatMoment(truePeak.at_ms))}`}
            />
          )}
        </div>
      </div>
    </Card>
  );
}
