import React, { useEffect, useId, useState } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { Activity, RotateCcw, Flame, Shield, Sparkles, Sliders } from '../ui/icons';
import { getTranslations, type Language } from '../../i18n';
import {
  Badge,
  Button,
  Chip,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalShell,
  OptionCard,
  SliderRow,
  ToggleCard,
} from '../ui';
import { CompressorCurve, SaturatorCurve } from './dynamics/DynamicsCurves';
import type { CompressorConfig, DynamicsPreset, DynamicsState, SaturatorConfig, SaturatorMode } from '../../types/dynamics';
import { applyDynamicsState, flushDynamicsSave } from '../../utils/dynamicsPersistence';
import { presetDescription, presetLabel } from '../../utils/dspPresetLabels';

interface DynamicsStudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentLang?: Language;
  /** The saved limiter switch, also shown in the DSP view. */
  limiterEnabled: boolean;
  /** Sets and saves that switch. Rejects when that fails. */
  applyLimiter: (enabled: boolean) => Promise<void>;
}

const RATIO_PRESETS = [1.5, 2, 3, 4, 8, 20] as const;

const DEFAULT_STATE: DynamicsState = {
  compressor: {
    enabled: false,
    threshold_db: -18.0,
    ratio: 3.0,
    soft_knee: true,
    makeup_gain_db: 3.0,
  },
  saturator: {
    enabled: false,
    mode: 'TubeWarmth',
    drive: 1.5,
    warmth: 0.5,
    mix: 0.75,
  },
  limiter: {
    enabled: true,
    ceiling_db: -0.2,
  },
};

export const DynamicsStudioModal: React.FC<DynamicsStudioModalProps> = ({
  isOpen,
  onClose,
  currentLang = 'pl',
  limiterEnabled,
  applyLimiter,
}) => {
  const loc = getTranslations(currentLang);
  const t = loc;

  const titleId = useId();
  const [state, setState] = useState<DynamicsState>(DEFAULT_STATE);
  const [presets, setPresets] = useState<DynamicsPreset[]>([]);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);

  // Fetch the initial state and the presets on open
  useEffect(() => {
    if (!isOpen) return;

    invoke<DynamicsState>('get_dynamics_state')
      .then((loaded) => {
        if (loaded) setState(loaded);
      })
      .catch((err: unknown) => {
        console.error('get_dynamics_state failed:', errorMessage(err));
      });

    invoke<DynamicsPreset[]>('get_dynamics_presets')
      .then((list) => {
        setPresets(list ?? []);
      })
      .catch((err: unknown) => {
        console.error('get_dynamics_presets failed:', errorMessage(err));
      });
  }, [isOpen]);

  // Closing the dialog saves the last change at once.
  useEffect(() => () => void flushDynamicsSave(), []);

  // Apply the state to the audio engine in real time
  const applyState = async (newState: DynamicsState) => {
    setState(newState);
    try {
      await applyDynamicsState(newState);
      if (newState.limiter.enabled !== limiterEnabled) await applyLimiter(newState.limiter.enabled);
    } catch (err: unknown) {
      console.error('Failed to apply the dynamics:', errorMessage(err));
    }
  };

  // Preset change
  const handleSelectPreset = (preset: DynamicsPreset) => {
    setActivePresetId(preset.id);
    void applyState(preset.state);
  };

  // Reset to a neutral bit-perfect bypass
  const handleReset = () => {
    setActivePresetId('bypass');
    void applyState({
      compressor: {
        enabled: false,
        threshold_db: -18.0,
        ratio: 3.0,
        soft_knee: true,
        makeup_gain_db: 0.0,
      },
      saturator: {
        enabled: false,
        mode: 'Off',
        drive: 1.0,
        warmth: 0.0,
        mix: 0.0,
      },
      limiter: {
        enabled: true,
        ceiling_db: -0.2,
      },
    });
  };

  if (!isOpen) return null;

  const setCompressor = (patch: Partial<CompressorConfig>) =>
    applyState({ ...state, compressor: { ...state.compressor, ...patch } });
  const setSaturator = (patch: Partial<SaturatorConfig>) =>
    applyState({ ...state, saturator: { ...state.saturator, ...patch } });
  const saturatorOn = state.saturator.enabled && state.saturator.mode !== 'Off';
  const saturatorModes = [
    { id: 'TubeWarmth', label: loc.dynamicsStudio.modeTube, desc: loc.dynamicsStudio.modeTubeDesc },
    { id: 'TapeSaturation', label: loc.dynamicsStudio.modeTape, desc: loc.dynamicsStudio.modeTapeDesc },
    { id: 'Overdrive', label: loc.dynamicsStudio.modeOverdrive, desc: loc.dynamicsStudio.modeOverdriveDesc },
  ] as const satisfies readonly { id: SaturatorMode; label: string; desc: string }[];

  return (
    <ModalShell onClose={onClose} layer="tool" size="2xl" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={t.nav.dynamicsStudio}
        subtitle={loc.dynamicsStudio.subtitle}
        icon={<Activity size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
        actions={
          <Button size="sm" onClick={handleReset} title={loc.dynamicsStudio.resetToBypass}>
            <RotateCcw /> {loc.dynamicsStudio.bypass}
          </Button>
        }
      />

      {/* Presets */}
      <div
        role="group"
        aria-labelledby={`${titleId}-presets`}
        className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-line bg-black/25 px-6 py-2.5"
      >
        <span id={`${titleId}-presets`} className="flex shrink-0 items-center gap-1 text-xs font-bold text-fg-secondary">
          <Sparkles size={14} />
          {loc.dynamicsStudio.presets}
        </span>
        {presets.map((p) => (
          <Chip
            key={p.id}
            pressed={activePresetId === p.id}
            onClick={() => handleSelectPreset(p)}
            title={presetDescription(loc, 'dynamics', p.id, p.description)}
            className="shrink-0 rounded-full"
          >
            {presetLabel(loc, 'dynamics', p.id, p.name)}
          </Chip>
        ))}
      </div>

      <ModalBody className="flex flex-col gap-5">
        {/* Dynamic range compressor */}
        <ToggleCard
          icon={<Sliders size={18} />}
          tone="cyan"
          title={loc.dynamicsStudio.drcTitle}
          badges={<Badge tone={state.compressor.enabled ? 'cyan' : 'neutral'} size="xs" className="uppercase">{state.compressor.enabled ? loc.dynamicsStudio.active : loc.dynamicsStudio.bypass}</Badge>}
          checked={state.compressor.enabled}
          onChange={(on) => setCompressor({ enabled: on })}
        >
          <div className="grid grid-cols-1 items-center gap-5 md:grid-cols-[1fr_--spacing(70)]">
            <div className="flex flex-col gap-3">
              <SliderRow
                label={loc.dynamicsStudio.threshold}
                min={-60}
                max={0}
                step={0.5}
                value={state.compressor.threshold_db}
                format={(v) => `${v.toFixed(1)} dBFS`}
                onChange={(v) => setCompressor({ threshold_db: v })}
              />
              <div>
                <SliderRow
                  label={loc.dynamicsStudio.ratio}
                  min={1}
                  max={20}
                  step={0.1}
                  value={state.compressor.ratio}
                  format={(v) => `${v.toFixed(1)} : 1`}
                  onChange={(v) => setCompressor({ ratio: v })}
                />
                <div className="mt-1.5 flex gap-1.5">
                  {RATIO_PRESETS.map((r) => (
                    <Chip
                      key={r}
                      size="xs"
                      pressed={Math.abs(state.compressor.ratio - r) < 0.1}
                      onClick={() => setCompressor({ ratio: r })}
                      className="flex-1 justify-center"
                    >
                      {r === 20 ? loc.dynamicsStudio.limit : `${r}:1`}
                    </Chip>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-[--spacing(30)_1fr]">
                <div>
                  <span id={`${titleId}-knee`} className="mb-1 block text-xs font-semibold text-fg-secondary">
                    {loc.dynamicsStudio.knee}
                  </span>
                  <Chip
                    aria-describedby={`${titleId}-knee`}
                    pressed={state.compressor.soft_knee}
                    onClick={() => setCompressor({ soft_knee: !state.compressor.soft_knee })}
                    className="w-full justify-center"
                  >
                    {state.compressor.soft_knee ? loc.dynamicsStudio.softKnee : loc.dynamicsStudio.hardKnee}
                  </Chip>
                </div>
                <SliderRow
                  label={loc.dynamicsStudio.makeup}
                  min={0}
                  max={24}
                  step={0.5}
                  value={state.compressor.makeup_gain_db}
                  format={(v) => `+${v.toFixed(1)} dB`}
                  onChange={(v) => setCompressor({ makeup_gain_db: v })}
                />
              </div>
            </div>

            <CompressorCurve title={loc.dynamicsStudio.inputOutputCurve} compressor={state.compressor} />
          </div>
        </ToggleCard>

        {/* Analog saturator. Switching it on without a mode picks tube warmth. */}
        <ToggleCard
          icon={<Flame size={18} />}
          tone="cyan"
          title={loc.dynamicsStudio.saturatorTitle}
          badges={<Badge tone={saturatorOn ? 'cyan' : 'neutral'} size="xs" className="uppercase">{saturatorOn ? state.saturator.mode : loc.dynamicsStudio.bypass}</Badge>}
          checked={state.saturator.enabled}
          onChange={(on) =>
            setSaturator({ enabled: on, mode: on && state.saturator.mode === 'Off' ? 'TubeWarmth' : state.saturator.mode })
          }
        >
          <div className="mb-4 flex flex-wrap gap-2">
            {saturatorModes.map((m) => (
              <OptionCard
                key={m.id}
                pressed={state.saturator.enabled && state.saturator.mode === m.id}
                onClick={() => setSaturator({ mode: m.id, enabled: true })}
                className="flex-1 gap-0.5 rounded-lg px-3 py-2"
              >
                <span className="text-ui font-bold">{m.label}</span>
                <span className="text-xxs text-fg-muted">{m.desc}</span>
              </OptionCard>
            ))}
          </div>

          <div className="grid grid-cols-1 items-center gap-5 md:grid-cols-[1fr_--spacing(70)]">
            <div className="flex flex-col gap-3">
              <SliderRow
                label={loc.dynamicsStudio.drive}
                min={1}
                max={5}
                step={0.05}
                value={state.saturator.drive}
                format={(v) => `${v.toFixed(2)}x`}
                onChange={(v) => setSaturator({ drive: v })}
              />
              {state.saturator.mode === 'TubeWarmth' && (
                <SliderRow
                  label={loc.dynamicsStudio.evenHarmonics}
                  min={0}
                  max={1}
                  step={0.01}
                  value={state.saturator.warmth}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) => setSaturator({ warmth: v })}
                />
              )}
              <SliderRow
                label={loc.dynamicsStudio.dryWet}
                min={0}
                max={1}
                step={0.01}
                value={state.saturator.mix}
                format={(v) => `${Math.round(v * 100)}% Wet`}
                onChange={(v) => setSaturator({ mix: v })}
              />
            </div>

            <SaturatorCurve title={loc.dynamicsStudio.waveshaperCurve} saturator={state.saturator} />
          </div>
        </ToggleCard>

        {/* Headphone master limiter */}
        <ToggleCard
          icon={<Shield size={18} />}
          tone="cyan"
          title={loc.dynamicsStudio.limiterTitle}
          description={loc.dynamicsStudio.limiterDesc}
          badges={
            <Badge tone={state.limiter.enabled ? 'cyan' : 'neutral'} size="xs" mono>
              Ceiling: {state.limiter.ceiling_db.toFixed(1)} dBFS
            </Badge>
          }
          checked={state.limiter.enabled}
          onChange={(on) => applyState({ ...state, limiter: { ...state.limiter, enabled: on } })}
        />
      </ModalBody>

      <ModalFooter className="justify-between">
        <span className="text-xs text-fg-muted">{loc.dynamicsStudio.realTimeTip}</span>
        <Button onClick={onClose}>
          {loc.common.close}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
};
