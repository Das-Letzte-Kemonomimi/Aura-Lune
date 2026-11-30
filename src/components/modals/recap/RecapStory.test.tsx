import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { invokeMock } from '../../../test/ipcMock';
import { emptyRecap, listenedRecap, richRecap } from '../../../test/recapFixture';
import { AuraluneRecapModal } from './AuraluneRecapModal';

function setup(recap = richRecap()) {
  invokeMock.mockResolvedValue(recap);
  const props = { isOpen: true, onClose: vi.fn(), onPlayTrackId: vi.fn(), currentLang: 'en' as const };
  render(<AuraluneRecapModal {...props} />);
  return props;
}

const pips = () => screen.getAllByRole('button', { name: /^Slide \d+ of \d+$/ });
const currentPip = () => pips().findIndex((pip) => pip.getAttribute('aria-current') === 'step');

beforeEach(() => {
  // Motion allowed, so the controls for automatic advance exist; the 7 s timer never fires in a test.
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('RecapStory', () => {
  it('shows a loading status, then the intro with the chosen range', async () => {
    setup();
    expect(screen.getByRole('status')).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Last 30 days' })).toBeTruthy();
    expect(screen.getByRole('tablist', { name: 'Time range' })).toBeTruthy();
    expect(invokeMock).toHaveBeenCalledWith('get_recap', {
      range: { kind: 'last_30_days' },
      utcOffsetMin: -new Date().getTimezoneOffset(),
    });
  });

  it('walks through the slides with the arrow keys', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Last 30 days' });
    expect(pips()).toHaveLength(9);
    expect(currentPip()).toBe(0);

    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(currentPip()).toBe(1);
    expect(screen.getByText('You listened for')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(screen.getByText('Your top artist')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'ArrowLeft' });
    expect(currentPip()).toBe(1);
  });

  it('only builds slides that have data', async () => {
    setup(listenedRecap());
    await screen.findByRole('heading', { name: 'Last 30 days' });
    expect(pips()).toHaveLength(3);
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(screen.getByText('Your Recap in numbers')).toBeTruthy();
    // The last slide is the end: another key press stays on it.
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(currentPip()).toBe(2);
  });

  it('turns pages with the tap zones and a pip', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Last 30 days' });
    const prev = screen.getByRole('button', { name: 'Previous slide' }) as HTMLButtonElement;
    expect(prev.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }));
    expect(currentPip()).toBe(1);
    fireEvent.click(pips()[4]);
    expect(currentPip()).toBe(4);
    expect(prev.disabled).toBe(false);
    fireEvent.click(prev);
    expect(currentPip()).toBe(3);
  });

  it('lets the range picker keep its arrow keys and reloads for a new range on the first slide', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Last 30 days' });
    const tab = screen.getByRole('tab', { name: '30 days' });
    fireEvent.keyDown(tab, { key: 'ArrowRight' });
    expect(currentPip()).toBe(0);

    fireEvent.click(screen.getByRole('tab', { name: 'Year' }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenLastCalledWith(
        'get_recap',
        expect.objectContaining({ range: expect.objectContaining({ kind: 'year' }) }),
      ),
    );
    expect(await screen.findByRole('heading', { name: /^Your \d{4}$/ })).toBeTruthy();
    expect(currentPip()).toBe(0);
  });

  it('plays the top track from its slide', async () => {
    const props = setup();
    await screen.findByRole('heading', { name: 'Last 30 days' });
    fireEvent.click(pips()[3]);
    expect(screen.getByText('Neon Rain')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Play it again' }));
    expect(props.onPlayTrackId).toHaveBeenCalledWith(1);
    expect(screen.getByText(/On 2024-03-05 you played it 8 times in a single day\./)).toBeTruthy();
  });

  it('shows the minutes with the change against the previous period', async () => {
    // Reduced motion shows the final figure at once instead of counting up.
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query }));
    setup();
    await screen.findByRole('heading', { name: 'Last 30 days' });
    fireEvent.click(pips()[1]);
    expect(screen.getByText('600')).toBeTruthy();
    expect(screen.getByText('100% more than the previous period')).toBeTruthy();
  });

  it('shows a tip and a range picker when the range has no listening', async () => {
    setup(emptyRecap());
    expect(await screen.findByText('No listening history yet')).toBeTruthy();
    expect(screen.getByText(/Tip: play a few tracks/)).toBeTruthy();
    expect(screen.getByRole('tablist', { name: 'Time range' })).toBeTruthy();
    expect(screen.queryAllByRole('button', { name: /^Slide \d+ of \d+$/ })).toHaveLength(0);
  });

  it('shows the failure and retries', async () => {
    invokeMock.mockRejectedValueOnce(new Error('db locked')).mockResolvedValueOnce(richRecap());
    render(<AuraluneRecapModal isOpen onClose={vi.fn()} currentLang="en" />);
    expect(await screen.findByText('Could not load statistics')).toBeTruthy();
    expect(screen.getByText(/db locked/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('heading', { name: 'Last 30 days' })).toBeTruthy();
  });

  it('closes from the close button and with Escape', async () => {
    const props = setup();
    await screen.findByRole('heading', { name: 'Last 30 days' });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });

  it('offers to pause the automatic advance', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Last 30 days' });
    fireEvent.click(screen.getByRole('button', { name: 'Pause automatic advance' }));
    expect(screen.getByRole('button', { name: 'Start automatic advance' })).toBeTruthy();
  });

  it('has no automatic advance under reduced motion', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query }));
    setup();
    await screen.findByRole('heading', { name: 'Last 30 days' });
    expect(screen.queryByRole('button', { name: /automatic advance/ })).toBeNull();
  });
});
