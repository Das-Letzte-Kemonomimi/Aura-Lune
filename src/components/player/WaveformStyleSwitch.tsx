import React from 'react';
import type { Translations } from '../../i18n';
import { cn } from '../../utils/cn';
import { fmt } from '../../utils/fmt';
import { SegmentedControl } from '../ui';
import { Activity, BarChart2, Sliders, Waves } from '../ui/icons';
import { useWaveformStyle, WAVEFORM_STYLE_NAMES, WAVEFORM_STYLES, type WaveformStyle } from './waveformStyle';
import { useWaveformZoom, WAVEFORM_ZOOMS } from './waveformZoom';

const STYLE_ICONS: Record<WaveformStyle, React.ReactNode> = {
  mirror: <Sliders size={16} />,
  smooth: <Waves size={16} />,
  bars: <BarChart2 size={16} />,
  scrolling: <Activity size={16} />,
};

interface WaveformStyleSwitchProps {
  loc: Translations;
  /** Classes for the names of the styles that are not selected (hidden by default). */
  unselectedNameClassName?: string;
  className?: string;
}

/** How much of the track the DJ wave shows at once: a few seconds, or all of it. */
function WaveformZoomPicker({ loc }: Pick<WaveformStyleSwitchProps, 'loc'>) {
  const [zoom, setZoom] = useWaveformZoom();
  return (
    <SegmentedControl
      label={loc.waveform.zoomGroupLabel}
      size="sm"
      value={String(zoom)}
      onChange={(next) => setZoom((prev) => WAVEFORM_ZOOMS.find((value) => String(value) === next) ?? prev)}
      items={WAVEFORM_ZOOMS.map((value) => ({
        value: String(value),
        label: value === 'full' ? loc.waveform.zoomFull : fmt(loc.waveform.zoomSpan, value),
        title: loc.waveform.zoomShortcut,
      }))}
      className="flex-nowrap"
    />
  );
}

/** The four waveform styles. The selected one shows its name; the others at least their icon and tooltip. The DJ wave adds its zoom. */
export function WaveformStyleSwitch({ loc, unselectedNameClassName = 'hidden', className }: WaveformStyleSwitchProps) {
  const [style, setStyle] = useWaveformStyle();
  return (
    <div className={cn('flex shrink-0 items-center gap-1.5', className)}>
      {style === 'scrolling' && <WaveformZoomPicker loc={loc} />}
      <SegmentedControl
        label={loc.waveform.styleGroupLabel}
        size="sm"
        value={style}
        onChange={setStyle}
        items={WAVEFORM_STYLES.map((id) => {
          const name = WAVEFORM_STYLE_NAMES[id](loc);
          return {
            value: id,
            icon: STYLE_ICONS[id],
            label: <span className={cn(style !== id && unselectedNameClassName)}>{name}</span>,
            ariaLabel: name,
            title: name,
          };
        })}
        className="flex-nowrap"
      />
    </div>
  );
}
