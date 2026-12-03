import { useCallback, useState } from 'react';
import { errorMessage, invoke } from '../../../api/ipc';
import { renderShareCardPng, shareCardFileName, type ShareCard } from './shareCard';
import type { SlidePalette } from './stage/themes';

export type ShareCardSaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved'; path: string }
  | { kind: 'error'; message: string };

/** Draws the share card, asks where to save it and writes it through the host. */
export function useRecapShareCard() {
  const [state, setState] = useState<ShareCardSaveState>({ kind: 'idle' });

  const save = useCallback(async (card: ShareCard, palette: SlidePalette) => {
    try {
      const path = await invoke<string | null>('pick_save_destination', {
        defaultName: shareCardFileName(card.title),
        extension: 'png',
      });
      if (!path) return;
      setState({ kind: 'saving' });
      const dataBase64 = await renderShareCardPng(card, palette);
      await invoke('save_recap_image', { path, dataBase64 });
      setState({ kind: 'saved', path });
    } catch (e: unknown) {
      setState({ kind: 'error', message: errorMessage(e) });
    }
  }, []);

  return { state, save };
}
