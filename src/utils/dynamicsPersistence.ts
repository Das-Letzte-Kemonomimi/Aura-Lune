/**
 * Sends the Dynamics Studio state to the engine and remembers the compressor and saturator (the
 * `dynamics_state` setting), which the host restores at start-up. The limiter is left out: it has
 * the setting `limiter_enabled` of its own.
 */
import { errorMessage, invoke } from '../api/ipc';
import { setSetting } from '../api/settings';
import type { DynamicsState } from '../types/dynamics';

export const DYNAMICS_SAVE_DEBOUNCE_MS = 400;

let timer: ReturnType<typeof setTimeout> | null = null;
let pending: string | null = null;

/** Writes a change that is still waiting. */
export async function flushDynamicsSave(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  const value = pending;
  pending = null;
  if (value === null) return;
  try {
    await setSetting('dynamics_state', value);
  } catch (e: unknown) {
    console.warn('Failed to save the dynamics state:', errorMessage(e));
  }
}

/** Applies the state and saves it shortly after, so dragging a slider writes only the last value. */
export async function applyDynamicsState(state: DynamicsState): Promise<void> {
  await invoke('set_dynamics_state', { dynamicsState: state });
  pending = JSON.stringify({ compressor: state.compressor, saturator: state.saturator });
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void flushDynamicsSave(), DYNAMICS_SAVE_DEBOUNCE_MS);
}
