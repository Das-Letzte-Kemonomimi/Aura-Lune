// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DspEngineSelector } from './DspEngineSelector';
import { getTranslations } from '../../../i18n';
import { DEFAULT_PLAYBACK_STATUS } from '../../../types/player';

afterEach(cleanup);

const loc = getTranslations('en');

it('offers both Rubber Band engines and marks the one that runs', () => {
  const handleEngineChange = vi.fn();
  render(
    <DspEngineSelector
      loc={loc}
      status={{ ...DEFAULT_PLAYBACK_STATUS, engine: 'RubberBandR3' }}
      handleEngineChange={handleEngineChange}
      dspBlockSize={2048}
      handleSetDspBlockSize={vi.fn()}
    />,
  );
  const card = (title: string) => screen.getByText(title).closest('button')!;

  expect(card(loc.dsp.rubberbandR3).getAttribute('aria-pressed')).toBe('true');
  expect(card(loc.dsp.rubberband).getAttribute('aria-pressed')).toBe('false');

  fireEvent.click(card(loc.dsp.rubberband));
  expect(handleEngineChange).toHaveBeenLastCalledWith('RubberBand');
  fireEvent.click(card(loc.dsp.rubberbandR3));
  expect(handleEngineChange).toHaveBeenLastCalledWith('RubberBandR3');
});
