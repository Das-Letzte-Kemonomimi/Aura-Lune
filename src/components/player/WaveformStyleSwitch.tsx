import React from 'react';
import type { Translations } from '../../i18n';
import { cn } from '../../utils/cn';
import { fmt } from '../../utils/fmt';
import { Chip } from '../ui';
import { Activity, BarChart2, Sliders, Waves } from '../ui/icons';
import { useWaveformStyle, WAVEFORM_STYLE_NAMES, WAVEFORM_STYLES, type WaveformStyle } from './waveformStyle';
import { useWaveformZoom, WAVEFORM_ZOOMS } from './waveformZoom';

const STYLE_ICONS: Record<WaveformStyle, React.ReactNode> = {
  mirror: <Sliders />,
  smooth: <Waves />,
  bars: <BarChart2 />,
  scrolling: <Activity />,
};

export interface WaveformStyleSwitchProps {
  loc: Translations;
  initialStyle?: WaveformStyle;
  /** Classes for the names of the styles that are not selected (hidden by default). */
  unselectedNameClassName?: string;
  className?: string;
}

const PILL_CLASS = 'flex shrink-0 items-center gap-0.5 rounded-full border border-line bg-black/30 p-0.5';
const PILL_CHIP_CLASS = 'gap-1 rounded-full border-transparent bg-transparent px-2 py-1';

/** How much of the track the DJ wave shows at once: a few seconds, or all of it. */
function WaveformZoomPicker({ loc }: Pick<WaveformStyleSwitchProps, 'loc'>) {
  const [zoom, setZoom] = useWaveformZoom();
  return (
    <div role="group" aria-label={loc.waveform.zoomGroupLabel} title={loc.waveform.zoomShortcut} className={PILL_CLASS}>
      {WAVEFORM_ZOOMS.map((value) => (
        <Chip
          key={value}
          size="xs"
          pressed={zoom === value}
          onClick={(e) => {
            e.stopPropagation();
            setZoom(value);
          }}
          className={PILL_CHIP_CLASS}
        >
          {value === 'full' ? loc.waveform.zoomFull : fmt(loc.waveform.zoomSpan, value)}
        </Chip>
      ))}
    </div>
  );
}

/** The four waveform styles. The selected one shows its name; the others at least their icon and tooltip. The DJ wave adds its zoom. */
export function WaveformStyleSwitch({ loc, initialStyle, unselectedNameClassName = 'hidden', className }: WaveformStyleSwitchProps) {
  const [style, setStyle] = useWaveformStyle(initialStyle);
  return (
    <div className={cn('flex shrink-0 items-center gap-1.5', className)}>
      {style === 'scrolling' && <WaveformZoomPicker loc={loc} />}
      <div
        role="group"
        aria-label={loc.waveform.styleGroupLabel}
        className={PILL_CLASS}
      >
        {WAVEFORM_STYLES.map((id) => {
          const name = WAVEFORM_STYLE_NAMES[id];
          const selected = style === id;
          return (
            <Chip
              key={id}
              size="xs"
              pressed={selected}
              onClick={(e) => {
                e.stopPropagation();
                setStyle(id);
              }}
              aria-label={name(loc)}
              title={name(loc)}
              className={PILL_CHIP_CLASS}
            >
              {STYLE_ICONS[id]}
              <span className={cn(!selected && unselectedNameClassName)}>{name(loc)}</span>
            </Chip>
          );
        })}
      </div>
    </div>
  );
}
