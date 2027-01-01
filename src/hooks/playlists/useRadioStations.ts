import { useState } from 'react';
import { invoke, logFailure } from '../../api/ipc';
import type { RadioStation } from '../../utils/radioStation';
import { useAttempt } from '../useAttempt';
import { usePersistedState } from '../usePersistedState';
import type { UsePlaylistManagerOptions } from '../usePlaylistManager';
import { useStableCallback } from '../useStableCallback';

/** The user's own radio stations and the one that plays now. */
export function useRadioStations({ loc, showMessage }: UsePlaylistManagerOptions) {
  const attempt = useAttempt({ showMessage, loc });
  const [customRadioStations, setCustomRadioStations] = usePersistedState<RadioStation[]>(
    'auralune_custom_radio_stations',
    [],
    {
      parse: (raw) => {
        const saved: unknown = JSON.parse(raw);
        return Array.isArray(saved) ? saved : undefined;
      },
      serialize: JSON.stringify,
    },
  );
  const [currentRadioStation, setCurrentRadioStation] = useState<RadioStation | null>(null);

  const handlePlayRadioStation = useStableCallback(async (station: RadioStation) => {
    const previous = currentRadioStation;
    setCurrentRadioStation(station);
    const isLoaded = await attempt(async () => {
      await invoke('load_radio_stream', {
        url: station.url,
        stationName: station.name,
        stationId: station.id,
        defaultCoverUrl: station.coverUrl ?? null,
        defaultDiscordCoverUrl: station.discordCoverUrl ?? null,
      });
      showMessage(`${station.name} · ${loc.radio.buffering}`);
    });
    // What played before plays on, unless another station was chosen meanwhile.
    if (!isLoaded) setCurrentRadioStation((current) => (current === station ? previous : current));
  });

  const handleSaveCustomStation = useStableCallback(
    ({ name, url, genre, coverUrl }: Pick<RadioStation, 'name' | 'url' | 'genre' | 'coverUrl'>) => {
      const station = { id: `custom_${Date.now()}`, name, url, genre: genre || 'Internet Stream' };
      setCustomRadioStations((saved) => [...saved, coverUrl ? { ...station, coverUrl } : station]);
      showMessage(`${loc.radio.saveStation}: ${name}`);
    },
  );

  const handleDeleteCustomStation = useStableCallback((id: string) => {
    const coverUrl = customRadioStations.find((station) => station.id === id)?.coverUrl;
    const kept = customRadioStations.filter((station) => station.id !== id);
    setCustomRadioStations(kept);
    setCurrentRadioStation((current) => (current?.id === id ? null : current));
    if (coverUrl && !kept.some((station) => station.coverUrl === coverUrl)) {
      invoke('delete_radio_cover', { coverUrl }).catch(logFailure('Failed to delete radio cover'));
    }
  });

  return {
    customRadioStations,
    currentRadioStation,
    handlePlayRadioStation,
    handleSaveCustomStation,
    handleDeleteCustomStation,
  };
}
