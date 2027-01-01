import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useDesktopLyricsLook } from '../../components/player/useDesktopLyricsLook';
import { WaveformStyleSwitch } from '../../components/player/WaveformStyleSwitch';
import { getTranslations } from '../../i18n';
import { TestAppContexts } from '../../test/appContexts';
import type { NowPlayingVisualMode } from '../../types/navigation';
import { DEFAULT_PLAYBACK_STATUS } from '../../types/player';
import { PlayerCounter } from '../player/sections/PlayerCounter';
import { PlayerSettingsView, type PlayerSettingsViewProps } from './PlayerSettingsView';
import { AppSettingsHost } from './AppSettingsHost';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const loc = getTranslations('en');

/** The page with the display choice held the way the preferences context holds it. */
function Page(props: Partial<PlayerSettingsViewProps>) {
  const [visualMode, setVisualMode] = useState<NowPlayingVisualMode>('cover');
  return (
    <PlayerSettingsView
      loc={loc}
      visualMode={visualMode}
      onSelectVisualMode={setVisualMode}
      vinylRpm={33}
      onSelectVinylRpm={vi.fn()}
      tapeSpeed="7.5"
      onSelectTapeSpeed={vi.fn()}
      tapeType="TYPE_II"
      onSelectTapeType={vi.fn()}
      ambienceMode="off"
      onSelectAmbienceMode={vi.fn()}
      onOpenAppearance={vi.fn()}
      {...props}
    />
  );
}

describe('PlayerSettingsView', () => {
  it('keeps the Full Screen choices where Full Screen reads them', () => {
    localStorage.setItem('auralune_bigscreen_side_panel', 'queue');
    render(<Page />);
    const panels = within(screen.getByRole('tablist', { name: loc.settings.player.sidePanel }));
    expect(panels.getByRole('tab', { name: loc.bigScreen.upNext }).getAttribute('aria-selected')).toBe('true');

    fireEvent.click(panels.getByRole('tab', { name: loc.karaoke.button }));
    expect(localStorage.getItem('auralune_bigscreen_side_panel')).toBe('karaoke');
  });

  it('cannot switch the Full Screen ambience while there is no particle effect', () => {
    const { rerender } = render(<Page ambienceMode="off" />);
    const ambience = () => screen.getByRole<HTMLInputElement>('switch', { name: loc.bigScreen.ambienceFx });
    expect(ambience().disabled).toBe(true);

    rerender(<Page ambienceMode="snow" />);
    expect(ambience().disabled).toBe(false);
  });

  it('shares the desktop lyrics look with the overlay', () => {
    const Overlay = () => {
      const look = useDesktopLyricsLook();
      return <button onClick={() => look.setFontSize('lg')}>{look.fontSize}</button>;
    };
    render(
      <>
        <Page />
        <Overlay />
      </>,
    );

    fireEvent.click(screen.getByRole('tab', { name: loc.desktopOverlay.sizeSmall }));
    expect(screen.getByRole('button', { name: 'sm' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'sm' }));
    expect(screen.getByRole('tab', { name: loc.desktopOverlay.sizeLarge }).getAttribute('aria-selected')).toBe('true');
  });

  it('saves the detail of the particle effect and whether it moves with the music', () => {
    render(<Page />);
    const detail = (name: string) => screen.getByRole('tab', { name });
    const music = screen.getByRole<HTMLInputElement>('switch', { name: loc.settings.player.moveWithMusic });
    expect(detail(loc.settings.player.detailBalanced).getAttribute('aria-selected')).toBe('true');
    expect(music.checked).toBe(false);

    fireEvent.click(detail(loc.settings.player.detailRich));
    fireEvent.click(music);
    expect(localStorage.getItem('auralune_ambience_detail')).toBe('rich');
    expect(localStorage.getItem('auralune_ambience_reactive')).toBe('true');
  });

  it('offers only the options of the chosen display', () => {
    render(<Page />);
    const optionsShown = () =>
      [loc.settings.player.vinylSpeed, loc.settings.player.tapeSpeed, loc.settings.player.tapeType, loc.settings.player.vuColour]
        .filter((name) => screen.queryByText(name));
    expect(optionsShown()).toEqual([]);

    fireEvent.click(screen.getByRole('tab', { name: loc.player.displayVinyl }));
    expect(optionsShown()).toEqual([loc.settings.player.vinylSpeed]);

    fireEvent.click(screen.getByRole('tab', { name: loc.player.displayTape }));
    expect(optionsShown()).toEqual([loc.settings.player.tapeSpeed, loc.settings.player.tapeType]);

    fireEvent.click(screen.getByRole('tab', { name: 'VU' }));
    expect(optionsShown()).toEqual([loc.settings.player.vuColour]);
  });

  it('shares the waveform style with the switch on the waveform, and shows the zoom only for the DJ wave', () => {
    render(
      <>
        <div data-testid="page">
          <Page />
        </div>
        <div data-testid="stage">
          <WaveformStyleSwitch loc={loc} />
        </div>
      </>,
    );
    const page = within(screen.getByTestId('page'));
    const stage = within(screen.getByTestId('stage'));
    const zoomRows = () => page.queryAllByRole('tablist', { name: loc.waveform.zoomGroupLabel });
    expect(zoomRows()).toEqual([]);

    fireEvent.click(stage.getByRole('tab', { name: loc.waveform.styleScrolling }));
    expect(page.getByRole('tab', { name: loc.waveform.styleScrolling }).getAttribute('aria-selected')).toBe('true');
    expect(zoomRows()).toHaveLength(1);

    fireEvent.click(page.getByRole('tab', { name: loc.waveform.styleBars }));
    expect(stage.getByRole('tab', { name: loc.waveform.styleBars }).getAttribute('aria-selected')).toBe('true');
    expect(zoomRows()).toEqual([]);
  });

  it('shares the clock choice with the song clock', () => {
    render(
      <>
        <Page />
        <PlayerCounter loc={loc} status={{ ...DEFAULT_PLAYBACK_STATUS, position_ms: 5000, duration_ms: 60000 }} />
      </>,
    );
    const toggle = screen.getByRole('switch', { name: loc.settings.player.clockRemaining });

    fireEvent.click(screen.getByTitle(loc.player.showRemaining));
    expect((toggle as HTMLInputElement).checked).toBe(true);

    fireEvent.click(toggle);
    expect(screen.getByTitle(loc.player.showRemaining)).toBeTruthy();
  });

  it('changes the particle effect in a way that also switches its sounds', () => {
    const selectAmbienceMode = vi.fn();
    render(
      <TestAppContexts
        preferences={{ updateManager: {} as never, ambienceMode: 'off', selectAmbienceMode }}
        modals={{ settingsTab: 'player' }}
      >
        <AppSettingsHost />
      </TestAppContexts>,
    );

    fireEvent.click(screen.getByRole('combobox', { name: loc.settings.player.particles }));
    fireEvent.click(screen.getByRole('option', { name: loc.player.ambienceSnow }));

    expect(selectAmbienceMode).toHaveBeenCalledWith('snow');
  });
});
