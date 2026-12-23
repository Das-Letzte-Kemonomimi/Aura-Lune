import React from 'react';
import type { Translations } from '../../i18n';
import { cn } from '../../utils/cn';
import { fmt } from '../../utils/fmt';
import { Chip, IconButton } from '../ui';
import { Activity, BarChart2, Sliders, Waves, ZoomIn, ZoomOut } from '../ui/icons';
import { useWaveformStyle, WAVEFORM_STYLES, type WaveformStyle } from './waveformStyle';
import { nextZoom, useWaveformZoom } from './waveformZoom';

const STYLE_META: Record<WaveformStyle, { icon: React.ReactNode; name: (loc: Translations) => string }> = {
  mirror: { icon: <Sliders />, name: (loc) => loc.waveform.styleMirror },
  smooth: { icon: <Waves />, name: (loc) => loc.waveform.styleSmooth },
  bars: { icon: <BarChart2 />, name: (loc) => loc.waveform.styleBars },
  scrolling: { icon: <Activity />, name: (loc) => loc.waveform.styleScrolling },
};

export interface WaveformStyleSwitchProps {
  loc: Translations;
  initialStyle?: WaveformStyle;
  /** Classes for the names of the styles that are not selected (hidden by default). */
  unselectedNameClassName?: string;
  className?: string;
}

/** How much of the track the DJ wave shows at once. */
function WaveformZoomControl({ loc }: Pick<WaveformStyleSwitchProps, 'loc'>) {
  const [zoom, setZoom] = useWaveformZoom();
  const button = (direction: 'in' | 'out', label: string, icon: React.ReactNode) => {
    const next = nextZoom(zoom, direction);
    return (
      <IconButton
        size="xs"
        label={label}
        title={`${label} (${loc.waveform.zoomShortcut})`}
        disabled={next === null}
        onClick={(e) => {
          e.stopPropagation();
          if (next !== null) setZoom(next);
        }}
        className="rounded-full"
      >
        {icon}
      </IconButton>
    );
  };
  return (
    <div
      role="group"
      aria-label={loc.waveform.zoomGroupLabel}
      className="flex shrink-0 items-center gap-0.5 rounded-full border border-line bg-black/30 p-0.5"
    >
      {button('out', loc.waveform.zoomOut, <ZoomOut />)}
      <span className="min-w-8 text-center font-mono text-xxs text-fg-muted tabular-nums">{fmt(loc.waveform.zoomSpan, zoom)}</span>
      {button('in', loc.waveform.zoomIn, <ZoomIn />)}
    </div>
  );
}

/** The four waveform styles. The selected one shows its name; the others at least their icon and tooltip. The DJ wave adds its zoom. */
export function WaveformStyleSwitch({ loc, initialStyle, unselectedNameClassName = 'hidden', className }: WaveformStyleSwitchProps) {
  const [style, setStyle] = useWaveformStyle(initialStyle);
  return (
    <div className={cn('flex shrink-0 items-center gap-1.5', className)}>
      {style === 'scrolling' && <WaveformZoomControl loc={loc} />}
      <div
        role="group"
        aria-label={loc.waveform.styleGroupLabel}
        className="flex shrink-0 items-center gap-0.5 rounded-full border border-line bg-black/30 p-0.5"
      >
        {WAVEFORM_STYLES.map((id) => {
          const { icon, name } = STYLE_META[id];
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
              className="gap-1 rounded-full border-transparent bg-transparent px-2 py-1"
            >
              {icon}
              <span className={cn(!selected && unselectedNameClassName)}>{name(loc)}</span>
            </Chip>
          );
        })}
      </div>
    </div>
  );
}
