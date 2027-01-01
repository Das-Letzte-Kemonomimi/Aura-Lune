import React, { useEffect, useId, useState } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { Activity, RotateCcw, Flame, Shield, Sliders } from '../ui/icons';
import { getTranslations, type Language } from '../../i18n';
import {
  Badge,
  Button,
  Callout,
  Chip,
  ModalBody,
  ModalHeader,
  ModalShell,
  OptionCard,
  ScrollRow,
  SliderRow,
  ToggleCard,
} from '../ui';
import { CompressorCurve, SaturatorCurve } from './dynamics/DynamicsCurves';
import type { CompressorConfig, DynamicsPreset, DynamicsState, SaturatorConfig, SaturatorMode } from '../../types/dynamics';
import { applyDynamicsState, flushDynamicsSave } from '../../utils/dynamicsPersistence';
import { presetDescription, presetLabel } from '../../utils/dspPresetLabels';

interface DynamicsStudioModalProps {
  onClose: () => void;
  currentLang?: Language;
  /** The saved limiter switch, also shown in the DSP view. */
  limiterEnabled: boolean;
  /** Sets and saves that switch. Rejects when that fails. */
  applyLimiter: (enabled: boolean) => Promise<void>;
}

const RATIO_PRESETS = [1.5, 2, 3, 4, 8, 20] as const;

/** Everything off but the limiter: bit-perfect below the ceiling. */
const BYPASS: DynamicsState = {
  compressor: { enabled: false, threshold_db: -18, ratio: 3, soft_knee: true, makeup_gain_db: 0 },
  saturator: { enabled: false, mode: 'Off', drive: 1, warmth: 0, mix: 0 },
  limiter: { enabled: true, ceiling_db: -0.2 },
};

export const DynamicsStudioModal: React.FC<DynamicsStudioModalProps> = ({
  onClose,
  currentLang = 'pl',
  limiterEnabled,
  applyLimiter,
}) => {
  const loc = getTranslations(currentLang);
  const titleId = useId();
  const [state, setState] = useState(BYPASS);
  const [presets, setPresets] = useState<DynamicsPreset[]>([]);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Fetch the initial state and the presets on open
  useEffect(() => {
    invoke<DynamicsState>('get_dynamics_state')
      .then(setState)
      .catch((err: unknown) => setError(errorMessage(err)));

    invoke<DynamicsPreset[]>('get_dynamics_presets')
      .then(setPresets)
      .catch((err: unknown) => setError(errorMessage(err)));
  }, []);

  // Closing the dialog saves the last change at once.
  useEffect(() => () => void flushDynamicsSave(), []);

  /** Applies the state to the engine. `presetId` is the preset it is, until the next change by hand. */
  const applyState = async (newState: DynamicsState, presetId: string | null = null) => {
    setActivePresetId(presetId);
    setState(newState);
    setError(null);
    try {
      await applyDynamicsState(newState);
      if (newState.limiter.enabled !== limiterEnabled) await applyLimiter(newState.limiter.enabled);
    } catch (err: unknown) {
      setError(errorMessage(err));
    }
  };

  const setCompressor = (patch: Partial<CompressorConfig>) =>
    applyState({ ...state, compressor: { ...state.compressor, ...patch } });
  const setSaturator = (patch: Partial<SaturatorConfig>) =>
    applyState({ ...state, saturator: { ...state.saturator, ...patch } });
  const saturatorModes = [
    { id: 'TubeWarmth', label: loc.dynamicsStudio.modeTube, desc: loc.dynamicsStudio.modeTubeDesc },
    { id: 'TapeSaturation', label: loc.dynamicsStudio.modeTape, desc: loc.dynamicsStudio.modeTapeDesc },
    { id: 'Overdrive', label: loc.dynamicsStudio.modeOverdrive, desc: loc.dynamicsStudio.modeOverdriveDesc },
  ] as const satisfies readonly { id: SaturatorMode; label: string; desc: string }[];

  return (
    <ModalShell onClose={onClose} layer="tool" size="2xl" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.nav.dynamicsStudio}
        subtitle={loc.dynamicsStudio.subtitle}
        icon={<Activity size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
        actions={
          <Button size="sm" onClick={() => void applyState(BYPASS, 'bypass')} title={loc.dynamicsStudio.resetToBypass}>
            <RotateCcw /> {loc.dynamicsStudio.bypass}
          </Button>
        }
      />

      {/* Presets */}
      <ScrollRow
        role="group"
        aria-labelledby={`${titleId}-presets`}
        currentKey={activePresetId}
        className="shrink-0 border-b border-line bg-black/25 px-6 py-2.5"
      >
        <h3 id={`${titleId}-presets`} className="label-caps shrink-0">
          {loc.dynamicsStudio.presets}
        </h3>
        {presets.map((p) => (
          <Chip
            key={p.id}
            pressed={activePresetId === p.id}
            onClick={() => void applyState(p.state, p.id)}
            title={presetDescription(loc, 'dynamics', p.id, p.description)}
            className="shrink-0"
          >
            {presetLabel(loc, 'dynamics', p.id, p.name)}
          </Chip>
        ))}
      </ScrollRow>

      <ModalBody>
        {error && <Callout tone="danger">{error}</Callout>}

        {/* Dynamic range compressor */}
        <ToggleCard
          icon={<Sliders />}
          tone="cyan"
          title={loc.dynamicsStudio.drcTitle}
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
          icon={<Flame />}
          tone="cyan"
          title={loc.dynamicsStudio.saturatorTitle}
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
                className="flex-1 gap-0.5 px-3 py-2"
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
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(v) => setSaturator({ mix: v })}
              />
            </div>

            <SaturatorCurve title={loc.dynamicsStudio.waveshaperCurve} saturator={state.saturator} />
          </div>
        </ToggleCard>

        {/* Headphone master limiter */}
        <ToggleCard
          icon={<Shield />}
          tone="cyan"
          title={loc.dynamicsStudio.limiterTitle}
          description={loc.dynamicsStudio.limiterDesc}
          badges={<Badge mono>{state.limiter.ceiling_db.toFixed(1)} dBFS</Badge>}
          checked={state.limiter.enabled}
          onChange={(on) => applyState({ ...state, limiter: { ...state.limiter, enabled: on } })}
        />
      </ModalBody>
    </ModalShell>
  );
};
