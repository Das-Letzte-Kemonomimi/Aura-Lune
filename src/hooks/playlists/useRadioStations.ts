import { useState, useCallback } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import type { RadioStation } from '../../utils/radioStation.ts';
import { usePersistedState } from '../usePersistedState';

import type { UsePlaylistManagerProps } from '../usePlaylistManager';

type Options = Pick<UsePlaylistManagerProps, 'loc' | 't' | 'showMessage' | 'setTrackDirectCover' | 'setActiveTrackId'>;

/** The user's own radio stations and the one that plays now. */
export function useRadioStations({ loc, t, showMessage, setTrackDirectCover, setActiveTrackId }: Options) {
  const [customRadioStations, setCustomRadioStations] = usePersistedState<RadioStation[]>(
    'auralune_custom_radio_stations',
    [],
    {
      parse: (raw) => {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? (parsed as RadioStation[]) : undefined;
      },
      serialize: JSON.stringify,
    },
  );
  const [currentRadioStation, setCurrentRadioStation] = useState<RadioStation | null>(null);

  const handlePlayRadioStation = useCallback(async (station: RadioStation) => {
    try {
      setCurrentRadioStation(station);
      if (setTrackDirectCover) setTrackDirectCover(null);
      if (setActiveTrackId) setActiveTrackId(null);
      await invoke('load_radio_stream', {
        url: station.url,
        stationName: station.name,
        stationId: station.id,
        defaultCoverUrl: station.coverUrl ?? null,
        defaultDiscordCoverUrl: station.discordCoverUrl ?? null,
      });
      showMessage(`${station.name} • ${loc.radio.buffering}`);
    } catch (err: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(err)}`, true);
    }
  }, [setTrackDirectCover, setActiveTrackId, showMessage, loc.radio.buffering, t.common.errorPrefix]);

  const handleSaveCustomStation = useCallback((stationData: { name: string; url: string; genre: string; coverUrl?: string }) => {
    const newStation: RadioStation = {
      id: `custom_${Date.now()}`,
      name: stationData.name,
      url: stationData.url,
      genre: stationData.genre || 'Internet Stream',
      ...(stationData.coverUrl ? { coverUrl: stationData.coverUrl } : {}),
    };
    const updated = [...customRadioStations, newStation];
    setCustomRadioStations(updated);
    showMessage(`${loc.radio.saveStation}: ${newStation.name}`);
  }, [customRadioStations, setCustomRadioStations, showMessage, loc.radio.saveStation]);

  const handleDeleteCustomStation = useCallback((id: string) => {
    const deleted = customRadioStations.find((s) => s.id === id);
    const updated = customRadioStations.filter((s) => s.id !== id);
    setCustomRadioStations(updated);
    if (currentRadioStation?.id === id) {
      setCurrentRadioStation(null);
    }
    if (deleted?.coverUrl && !updated.some((s) => s.coverUrl === deleted.coverUrl)) {
      invoke('delete_radio_cover', { coverUrl: deleted.coverUrl }).catch((e: unknown) =>
        console.warn('Failed to delete radio cover:', errorMessage(e))
      );
    }
  }, [customRadioStations, currentRadioStation, setCustomRadioStations]);

  return {
    customRadioStations,
    setCustomRadioStations,
    currentRadioStation,
    setCurrentRadioStation,
    handlePlayRadioStation,
    handleSaveCustomStation,
    handleDeleteCustomStation,
  };
}
