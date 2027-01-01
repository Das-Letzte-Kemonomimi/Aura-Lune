import type { Translations } from '../../../i18n';
import { RotateCcw } from '../../ui/icons';
import { sliderToDb } from '../../../types/analysis';
import { cn } from '../../../utils/cn';
import { cssVars } from '../../../utils/cssVars';
import { fmt } from '../../../utils/fmt';
import { Button, Card, Chip, RangeSlider, SectionHeader, SliderRow, VerticalFader } from '../../ui';
import { STEM_PRESETS, applyStemPreset } from './stemPresets';
import type { StemProjectStudio } from './useStemProjectStudio';

/** Pan readout: `C`, `40L` or `25R`. */
const formatPan = (pan: number) =>
  pan === 0 ? 'C' : pan < 0 ? `${Math.round(Math.abs(pan) * 100)}L` : `${Math.round(pan * 100)}R`;

interface StemStudioWorkspaceProps {
  studio: StemProjectStudio;
  /** Tracks the strip under the pointer for the M / S / 0 hotkeys. */
  onHoverChannel: (channelId: string | null) => void;
  t: Translations;
}

/** The channel strips, the master volume and the quick presets. */
export function StemStudioWorkspace({ studio, onHoverChannel, t }: StemStudioWorkspaceProps) {
  const { channels, master_volume: masterVolume } = studio.mix;
  const anySoloActive = channels.some((ch) => ch.solo);
  return (
    <div className="flex min-h-0 flex-1 gap-3.5">
      {/* Channel strips (scroll sideways when they do not fit) */}
      {/* The padding leaves room for the hover glow, which `overflow-x-auto` would otherwise clip. */}
      <div className="-m-2 flex min-h-0 flex-1 gap-3 overflow-x-auto p-2">
        {channels.map((ch) => {
          const isMuted = ch.mute || (anySoloActive && !ch.solo);
          const dbVal = sliderToDb(ch.volume);

          return (
            <Card
              key={ch.id}
              padding="none"
              onMouseEnter={() => onHoverChannel(ch.id)}
              onMouseLeave={() => onHoverChannel(null)}
              className="flex w-32.5 min-w-32.5 flex-col px-2.5 py-3 transition-[border-color,box-shadow] duration-200 hover:border-(color:--channel) hover:shadow-halo-lg hover:shadow-(color:--channel)/20"
              // The channel colour comes from the project data, so it reaches the hover classes as a variable.
              style={cssVars({ '--channel': ch.color_hex })}
            >
              {/* Channel header */}
              <div className="mb-2 text-center">
                <div
                  aria-hidden="true"
                  className="mx-auto mb-1 size-2.5 rounded-full"
                  style={{ background: ch.color_hex, boxShadow: `0 0 8px ${ch.color_hex}` }}
                />
                <span className={cn('block truncate text-ui font-bold', isMuted ? 'text-fg-muted' : 'text-fg')} title={ch.name}>
                  {ch.name}
                </span>
                <span className="text-xxs font-semibold text-fg-secondary uppercase">{ch.quality_tier}</span>
              </div>

              {/* Solo and mute */}
              <div className="mb-2.5 flex gap-1.5">
                <Chip
                  size="xs"
                  tone="amber"
                  pressed={ch.solo}
                  onClick={() => studio.changeChannel(ch.id, ({ solo }) => ({ solo: !solo }))}
                  title={t.stems.soloTooltip}
                  className="flex-1 justify-center font-extrabold"
                >
                  S
                </Chip>
                <Chip
                  size="xs"
                  tone="red"
                  pressed={ch.mute}
                  onClick={() => studio.changeChannel(ch.id, ({ mute }) => ({ mute: !mute }))}
                  title={t.stems.muteTooltip}
                  className="flex-1 justify-center font-extrabold"
                >
                  M
                </Chip>
              </div>

              {/* Pan */}
              <div className="mb-2.5">
                <div className="mb-0.5 flex items-center justify-between text-xxs text-fg-secondary">
                  <span aria-hidden="true">L</span>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => studio.changeChannel(ch.id, () => ({ pan: 0 }))}
                    title={t.stems.panResetTooltip}
                    className="px-1 py-0 font-mono"
                  >
                    {formatPan(ch.pan)}
                  </Button>
                  <span aria-hidden="true">R</span>
                </div>
                <RangeSlider
                  aria-label={fmt(t.stems.panLabel, ch.name)}
                  min={-1}
                  max={1}
                  step={0.05}
                  value={ch.pan}
                  onChange={(pan) => studio.changeChannel(ch.id, () => ({ pan }))}
                  onDoubleClick={() => studio.changeChannel(ch.id, () => ({ pan: 0 }))}
                  fillColor={ch.color_hex}
                />
              </div>

              {/* Volume fader (0 to 100 %, 75 % = 0 dB) */}
              <div className="relative flex flex-1 flex-col items-center justify-center">
                <VerticalFader
                  label={fmt(t.stems.faderLabel, ch.name)}
                  min={0}
                  max={1}
                  step={0.01}
                  value={ch.volume}
                  valueText={(v) => `${Math.round(v * 100)}%`}
                  onChange={(volume) => studio.changeChannel(ch.id, () => ({ volume }))}
                  resetValue={0.75}
                  className="h-45"
                  color={ch.color_hex}
                  title={t.stems.volumeResetTooltip}
                />
              </div>

              {/* Decibel / percent readout */}
              <div className="mt-2 text-center">
                <span
                  className={cn('font-mono text-xs font-extrabold', isMuted ? 'text-fg-muted' : 'text-fg-secondary')}
                  style={!isMuted && ch.volume >= 0.75 ? { color: ch.color_hex } : undefined}
                >
                  {isMuted || ch.volume <= 0.001 ? '-INF dB' : `${dbVal >= 0 ? '+' : ''}${dbVal.toFixed(1)} dB`}
                </span>
                <div className="text-xxs text-fg-muted">{Math.round(ch.volume * 100)}%</div>
              </div>
            </Card>
          );
        })}
      </div>

      {/* Master and presets */}
      <Card padding="sm" className="flex w-65 flex-col gap-3.5">
        <SectionHeader title={t.stems.masterAndPresets} className="border-b border-line pb-2" />

        <SliderRow
          label={t.stems.masterVolume}
          min={0}
          max={1.5}
          step={0.05}
          value={masterVolume}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(master_volume) => studio.changeMix((mix) => ({ ...mix, master_volume }))}
        />

        <Button size="sm" onClick={studio.resetToUnity}>
          <RotateCcw />
          {t.stems.resetAllUnity}
        </Button>

        {/* Quick presets */}
        <div className="flex flex-col gap-1.5">
          <span className="label-caps">{t.stems.quickModes}</span>
          <div className="grid grid-cols-2 gap-1.5">
            {STEM_PRESETS.map((preset) => (
              <Button
                key={preset.label}
                variant="secondary"
                size="sm"
                onClick={() => studio.changeChannels((channel) => applyStemPreset(channel, preset))}
                className="px-1.5 text-xxs whitespace-normal"
              >
                {t.stems[preset.label]}
              </Button>
            ))}
          </div>
        </div>
      </Card>
    </div>
  );
}
