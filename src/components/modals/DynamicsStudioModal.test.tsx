// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import type { DynamicsState } from '../../types/dynamics';
import { DynamicsStudioModal } from './DynamicsStudioModal';

const loc = getTranslations('en');
const withLimiter = (enabled: boolean): DynamicsState => ({
  compressor: { enabled: false, threshold_db: -18, ratio: 3, soft_knee: true, makeup_gain_db: 0 },
  saturator: { enabled: false, mode: 'Off', drive: 1, warmth: 0, mix: 0 },
  limiter: { enabled, ceiling_db: -0.2 },
});
const presets = [
  { id: 'with-limiter', name: 'With limiter', description: '', state: withLimiter(true) },
  { id: 'without-limiter', name: 'Without limiter', description: '', state: withLimiter(false) },
];

beforeEach(() => {
  invokeMock.mockImplementation(async (command: string) => {
    if (command === 'get_dynamics_state') return withLimiter(false);
    return command === 'get_dynamics_presets' ? presets : undefined;
  });
});
afterEach(cleanup);

function renderStudio() {
  const applyLimiter = vi.fn(async () => {});
  render(
    <DynamicsStudioModal onClose={() => {}} currentLang="en" limiterEnabled={false} applyLimiter={applyLimiter} />,
  );
  return applyLimiter;
}

describe('DynamicsStudioModal', () => {
  it('a preset that turns the limiter on also moves its saved switch', async () => {
    const applyLimiter = renderStudio();
    fireEvent.click(await screen.findByRole('button', { name: 'With limiter' }));
    await waitFor(() => expect(applyLimiter).toHaveBeenCalledExactlyOnceWith(true));
  });

  it('Bypass moves the switch too, because it turns the limiter on', async () => {
    const applyLimiter = renderStudio();
    fireEvent.click(screen.getByTitle(loc.dynamicsStudio.resetToBypass));
    await waitFor(() => expect(applyLimiter).toHaveBeenCalledExactlyOnceWith(true));
  });

  it('leaves the switch alone when it already matches or the engine refused the change', async () => {
    const applyLimiter = renderStudio();
    fireEvent.click(await screen.findByRole('button', { name: 'Without limiter' }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('set_dynamics_state', expect.anything()));

    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    invokeMock.mockRejectedValueOnce(new Error('engine down'));
    fireEvent.click(screen.getByRole('button', { name: 'With limiter' }));
    await waitFor(() => expect(console.error).toHaveBeenCalled());
    expect(applyLimiter).not.toHaveBeenCalled();
  });

  it('no longer marks a preset once the sound was changed by hand', async () => {
    renderStudio();
    const chip = await screen.findByRole('button', { name: 'With limiter' });
    fireEvent.click(chip);
    expect(chip.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getAllByRole('switch')[0]);
    expect(chip.getAttribute('aria-pressed')).toBe('false');
  });
});
