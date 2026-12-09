import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { invokeMock } from '../../../test/ipcMock';
import { emptyRecap, listenedRecap, richRecap } from '../../../test/recapFixture';
import { installFakeRaf } from '../../../test/canvasMock';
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
  // Motion allowed, so slides run on a timer; jsdom never ends a CSS animation, so tests end it by hand.
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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
    expect(pips()).toHaveLength(10);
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
    expect(screen.getByRole('button', { name: 'Save image' })).toBeTruthy();
    // The last slide is the end: another key press stays on it.
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(currentPip()).toBe(2);
  });

  it('does not drop an arrow key pressed the moment the slides appear', async () => {
    // A MutationObserver runs right after React updates the DOM, before any passive effect.
    let pressed = false;
    const observer = new MutationObserver(() => {
      if (pressed || screen.queryAllByRole('button', { name: /^Slide \d+ of \d+$/ }).length === 0) return;
      pressed = true;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    });
    observer.observe(document.body, { childList: true, subtree: true });

    setup();
    await waitFor(() => expect(currentPip()).toBe(1));
    observer.disconnect();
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
    fireEvent.click(pips()[4]);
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

  it('offers to pause and resume the story', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Last 30 days' });
    fireEvent.click(screen.getByRole('button', { name: 'Pause the story' }));
    expect(screen.getByRole('button', { name: 'Resume the story' })).toBeTruthy();
  });

  it('has no timer under reduced motion', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query }));
    setup();
    await screen.findByRole('heading', { name: 'Last 30 days' });
    expect(screen.queryByRole('button', { name: 'Pause the story' })).toBeNull();
    fireEvent.click(pips()[1]);
    expect(document.querySelector('[data-progress="running"]')).toBeNull();
  });

  it('turns the page when the progress bar of a timed slide fills up, and waits on the intro', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Last 30 days' });
    expect(document.querySelector('[data-progress="running"]')).toBeNull();
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    const bar = document.querySelector<HTMLElement>('[data-progress="running"]');
    expect(bar?.style.animationPlayState).toBe('running');
    fireEvent.keyDown(document, { key: ' ' });
    expect(bar?.style.animationPlayState).toBe('paused');
    // jsdom has no `AnimationEvent`, so React listens for the WebKit-prefixed name instead.
    fireEvent(bar as HTMLElement, new Event('webkitAnimationEnd', { bubbles: true }));
    expect(currentPip()).toBe(2);
  });

  function soundtrackSetup(engineState: 'Playing' | 'Paused') {
    installFakeRaf();
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'get_recap') return richRecap();
      if (command === 'get_status') return { state: engineState };
      return undefined;
    });
    render(<AuraluneRecapModal isOpen onClose={vi.fn()} currentLang="en" />);
    return { play };
  }

  it('pauses the main player for the soundtrack and resumes it afterwards', async () => {
    const { play } = soundtrackSetup('Playing');
    await screen.findByRole('heading', { name: 'Last 30 days' });

    fireEvent.click(screen.getByRole('button', { name: 'Play your top songs in the background' }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('pause'));
    expect(play).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Mute the soundtrack' }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('play'));
  });

  it('leaves a paused player alone when the soundtrack goes on and off', async () => {
    soundtrackSetup('Paused');
    await screen.findByRole('heading', { name: 'Last 30 days' });
    fireEvent.click(screen.getByRole('button', { name: 'Play your top songs in the background' }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('get_status'));
    fireEvent.click(screen.getByRole('button', { name: 'Mute the soundtrack' }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(invokeMock).not.toHaveBeenCalledWith('pause');
    expect(invokeMock).not.toHaveBeenCalledWith('play');
  });

  it('asks where to save the share card and saves nothing when cancelled', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Last 30 days' });
    fireEvent.click(pips()[pips().length - 1]);
    invokeMock.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByRole('button', { name: 'Save image' }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('pick_save_destination', {
        defaultName: 'auralune-recap-last-30-days.png',
        extension: 'png',
      }),
    );
    expect(invokeMock).not.toHaveBeenCalledWith('save_recap_image', expect.anything());
  });
});