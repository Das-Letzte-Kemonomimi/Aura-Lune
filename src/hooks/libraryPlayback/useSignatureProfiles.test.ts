// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useSignatureProfiles } from './useSignatureProfiles';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import type { DspEngineType } from '../../types/playback';

const loc = getTranslations('en');

it.each<[DspEngineType, DspEngineType]>([
  ['RubberBandR3', 'RubberBandR3'],
  ['RubberBand', 'RubberBand'],
  ['Bypass', 'RubberBand'],
  ['SoundTouch', 'RubberBand'],
])('a Rubber Band profile applied while %s runs uses %s', async (current, expected) => {
  const { result } = renderHook(() =>
    useSignatureProfiles({ engine: current, setStatus: vi.fn(), showMessage: vi.fn(), loc }),
  );

  await act(() => result.current.handleApplySignatureProfile('nightcore'));

  expect(invokeMock).toHaveBeenCalledWith('set_dsp_params', expect.objectContaining({ engine: expected }));
});
