import React from 'react';
import { VISUALIZER_MODES } from '../../../components/player/spectrum/modeRegistry';
import { useWaveformStyle, WAVEFORM_STYLE_NAMES, WAVEFORM_STYLES } from '../../../components/player/waveformStyle';
import { useWaveformZoom, WAVEFORM_ZOOMS } from '../../../components/player/waveformZoom';
import { SegmentedControl, Select, SettingRow, SettingsGroup } from '../../../components/ui';
import { useLargeVisualizer } from '../../../hooks/useLargeVisualizer';
import { useVisualizerMode } from '../../../hooks/useVisualizerMode';
import type { Translations } from '../../../i18n';
import { fmt } from '../../../utils/fmt';
import { ToggleRow } from '../ToggleRow';

/** The visualizer and the waveform. */
export const VisualsSection: React.FC<{ loc: Translations }> = ({ loc }) => {
  const { mode, setMode } = useVisualizerMode();
  const [large, setLarge] = useLargeVisualizer();
  const [waveStyle, setWaveStyle] = useWaveformStyle();
  const [zoom, setZoom] = useWaveformZoom();

  return (
    <SettingsGroup label={loc.settings.player.visualsGroup}>
      <SettingRow
        compact
        title={loc.dsp.visualizerMenu}
        control={
          <Select
            aria-label={loc.dsp.visualizerMenu}
            value={mode}
            options={VISUALIZER_MODES.map((value) => ({ value, label: loc.dsp.visualizerModes[value] }))}
            onChange={setMode}
            align="end"
            className="w-56"
          />
        }
      />
      <ToggleRow title={loc.settings.player.largeVisualizer} checked={large} onChange={setLarge} />
      <SettingRow compact title={loc.waveform.styleGroupLabel}>
        <SegmentedControl
          size="sm"
          label={loc.waveform.styleGroupLabel}
          items={WAVEFORM_STYLES.map((value) => ({ value, label: WAVEFORM_STYLE_NAMES[value](loc) }))}
          value={waveStyle}
          onChange={setWaveStyle}
          className="flex-wrap"
        />
      </SettingRow>
      {waveStyle === 'scrolling' && (
        <SettingRow compact title={loc.waveform.zoomGroupLabel}>
          <SegmentedControl
            size="sm"
            label={loc.waveform.zoomGroupLabel}
            items={WAVEFORM_ZOOMS.map((value) => ({
              value: String(value),
              label: value === 'full' ? loc.waveform.zoomFull : fmt(loc.waveform.zoomSpan, value),
            }))}
            value={String(zoom)}
            onChange={(next) => setZoom(WAVEFORM_ZOOMS.find((value) => String(value) === next) ?? zoom)}
          />
        </SettingRow>
      )}
    </SettingsGroup>
  );
};
