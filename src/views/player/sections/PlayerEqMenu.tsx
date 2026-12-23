import React, { useCallback, useState } from 'react';
import { ChevronDown, Sliders } from '../../../components/ui/icons';
import type { PlaybackStatus } from '../../../types/player';
import type { PlayerViewProps } from '../PlayerView';
import { ToggleSwitch } from '../../../components/common/ToggleSwitch';
import { Badge, Button, Chip, Popover, SliderRow } from '../../../components/ui';
import { formatSignedDb, PREAMP_MAX_DB, PREAMP_MIN_DB } from '../../../utils/preamp';
import { fmt } from '../../../utils/fmt';
import { GraphicEqFaders } from '../../dsp/sections/graphic-eq/GraphicEqFaders';
import { KitButton } from './kit';

export type PlayerEqMenuProps = Pick<
  PlayerViewProps,
  | 'loc'
  | 'handleEqToggle'
  | 'handleEqBandChange'
  | 'preampDb'
  | 'preampAuto'
  | 'autoPreampValue'
  | 'handlePreampChange'
  | 'handleTogglePreampAuto'
  | 'seekFadeEnabled'
  | 'handleToggleSeekFade'
  | 'setActiveTab'
> & {
  status: PlaybackStatus;
};

const FLAT_BANDS: readonly number[] = Array.from({ length: 10 }, () => 0);

/** Short names of the other sound processors that are on. */
function activeProcessors(status: PlaybackStatus): { key: string; label: string; title: string }[] {
  const mode = status.replaygain_config?.mode;
  return [
    status.parametric_eq_enabled && { key: 'peq', label: 'PEQ', title: 'Parametric EQ' },
    status.compressor_enabled && { key: 'comp', label: 'Comp', title: 'Compressor' },
    status.saturator_enabled && { key: 'sat', label: 'Sat', title: 'Saturator' },
    mode && mode !== 'Off' && { key: 'rg', label: `RG:${mode}`, title: 'ReplayGain' },
  ].filter((stage) => typeof stage === 'object');
}

/** The equalizer without leaving the player: ten bands, preamp and the seek fade. */
export const PlayerEqMenu: React.FC<PlayerEqMenuProps> = ({
  autoPreampValue,
  handleEqBandChange,
  handleEqToggle,
  handlePreampChange,
  handleTogglePreampAuto,
  handleToggleSeekFade,
  loc,
  preampAuto,
  preampDb,
  seekFadeEnabled,
  setActiveTab,
  status,
}) => {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const enabled = Boolean(status.equalizer_enabled);
  const processors = activeProcessors(status);

  return (
    <Popover
      open={open}
      onClose={close}
      fixed
      maxHeightPx={520}
      role="dialog"
      align="end"
      label={loc.dsp.equalizer}
      className="w-108 max-w-[calc(100vw-2rem)] gap-3.5 p-4"
      trigger={
        // Lit while anything shapes the sound, so an active processor never hides behind the menu.
        <KitButton
          icon={<Sliders />}
          pressed={enabled || processors.length > 0}
          title={[loc.dsp.equalizer, ...processors.map((p) => p.title)].join(', ')}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {[enabled || processors.length === 0 ? 'EQ' : null, ...processors.map((p) => p.label)].filter(Boolean).join(' + ')}
          <ChevronDown className="size-3" />
        </KitButton>
      }
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-ui font-bold text-fg">{loc.dsp.equalizer}</h2>
        <ToggleSwitch checked={enabled} onChange={() => void handleEqToggle()} label={loc.dsp.equalizer} />
      </div>
      <GraphicEqFaders
        bands={status.equalizer_bands ?? FLAT_BANDS}
        onBandChange={handleEqBandChange}
        className="gap-1 sm:gap-1"
      />
      <div className="flex items-end gap-3">
        <SliderRow
          label={loc.dsp.preamp}
          min={PREAMP_MIN_DB}
          max={PREAMP_MAX_DB}
          step={0.1}
          value={preampDb}
          format={formatSignedDb}
          onChange={(db) => void handlePreampChange(db)}
          className="min-w-0 flex-1"
        />
        <Chip size="xs" tone="cyan" pressed={preampAuto} title={loc.dsp.preampAutoTooltip} onClick={() => void handleTogglePreampAuto()}>
          {preampAuto ? fmt(loc.dsp.preampAutoReadout, formatSignedDb(autoPreampValue)) : loc.dsp.preampAuto}
        </Chip>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 text-ui text-fg" title={loc.player.seekFadeDesc}>{loc.player.seekFadeTitle}</span>
        <ToggleSwitch checked={seekFadeEnabled} onChange={handleToggleSeekFade} label={loc.player.seekFadeTitle} />
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="flex flex-wrap gap-1.5">
          {processors.map((p) => (
            <Badge key={p.key} tone="cyan" size="xs" title={p.title}>{p.label}</Badge>
          ))}
        </span>
        <Button size="sm" onClick={() => setActiveTab('dsp')}>
          {loc.nav.dsp}
        </Button>
      </div>
    </Popover>
  );
};
